#!/usr/bin/env node
// 收紧飞书云空间里已有文件的权限（联动计划 0-8）：「正则会议材料」根文件夹下（含各期子文件夹）的文件，
// 原来设成了「组织内获得链接的人可阅读」，这里逐个改成关闭链接分享。根文件夹本身加了全员大群为可阅读的协作者，中心成员照常能看；
// 页面上经本站的签名链接看文件，不受影响。新上传的文件接口层已经直接关闭链接分享，不需要再跑。
//
// 用法（由主线程在有凭据的机器上跑，凭据从环境变量取，不打印）：
//   FEISHU_APP_ID=… FEISHU_APP_SECRET=… node scripts/drive-tighten.mjs <根文件夹 token>            # 只列出要改的，不改
//   FEISHU_APP_ID=… FEISHU_APP_SECRET=… node scripts/drive-tighten.mjs <根文件夹 token> --apply    # 实际改
// 根文件夹 token 在数据库 drive_folder 表 key = 'drive_root' 那一行（select public.drive_folder_get('drive_root')）。
const API = 'https://open.feishu.cn/open-apis';
const [root, flag] = process.argv.slice(2);
const apply = flag === '--apply';
if (!root || !/^[A-Za-z0-9_-]{8,100}$/.test(root)) {
  console.error('用法：node scripts/drive-tighten.mjs <根文件夹 token> [--apply]');
  process.exit(2);
}
const { FEISHU_APP_ID: id, FEISHU_APP_SECRET: secret } = process.env;
if (!id || !secret) { console.error('请在环境变量里给 FEISHU_APP_ID、FEISHU_APP_SECRET'); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fj(path, init = {}) {
  for (let i = 0; i < 5; i++) {
    const r = await fetch(API + path, init).then((x) => x.json()).catch(() => ({ code: -1, msg: '连不上飞书' }));
    if (r?.code === 99991400 || r?.code === -1) { await sleep(1000 * (i + 1)); continue; }   // 限流、网络：稍等再试
    return r;
  }
  return { code: -1, msg: '多次重试仍失败' };
}
const tok = await fj('/auth/v3/tenant_access_token/internal', { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ app_id: id, app_secret: secret }) });
if (!tok?.tenant_access_token) { console.error('取不到应用凭证：', tok?.msg ?? tok?.code); process.exit(1); }
const auth = { authorization: `Bearer ${tok.tenant_access_token}` };
const jsonH = { ...auth, 'content-type': 'application/json; charset=utf-8' };
const short = (t) => `${t.slice(0, 4)}…${t.slice(-4)}`;

// 文件夹里的全部条目（分页），子文件夹递归
async function* walk(folder, path) {
  let page = '';
  do {
    const r = await fj(`/drive/v1/files?folder_token=${encodeURIComponent(folder)}&page_size=200${page ? `&page_token=${encodeURIComponent(page)}` : ''}`, { headers: auth });
    if (r?.code !== 0) { console.error(`读不了文件夹 ${path}（${short(folder)}）：${r?.msg ?? r?.code}`); return; }
    for (const f of r.data?.files ?? []) {
      if (f.type === 'folder') yield* walk(f.token, `${path}/${f.name}`);
      else yield { ...f, path: `${path}/${f.name}` };
    }
    page = r.data?.has_more ? r.data.next_page_token : '';
  } while (page);
}

const OPEN = /^(tenant_|anyone_|partner_tenant_)/;
let seen = 0, open = 0, fixed = 0, failed = 0;
for await (const f of walk(root, '')) {
  seen++;
  const type = f.type === 'file' ? 'file' : f.type;
  const cur = await fj(`/drive/v2/permissions/${encodeURIComponent(f.token)}/public?type=${type}`, { headers: auth });
  const share = cur?.data?.permission_public?.link_share_entity ?? cur?.data?.link_share_entity;
  if (cur?.code !== 0) { failed++; console.log(`读不到权限  ${f.path}（${short(f.token)}）：${cur?.msg ?? cur?.code}`); continue; }
  if (!OPEN.test(String(share ?? ''))) continue;
  open++;
  if (!apply) { console.log(`待关闭  ${f.path}（${short(f.token)}，现为 ${share}）`); continue; }
  const r = await fj(`/drive/v2/permissions/${encodeURIComponent(f.token)}/public?type=${type}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ link_share_entity: 'closed' }) });
  if (r?.code === 0) { fixed++; console.log(`已关闭  ${f.path}`); }
  else { failed++; console.log(`没改成  ${f.path}（${short(f.token)}）：${r?.msg ?? r?.code}`); }
}
console.log(`共 ${seen} 个文件，链接分享开着的 ${open} 个${apply ? `，已关闭 ${fixed} 个` : '（加 --apply 才实际改）'}${failed ? `，失败 ${failed} 个` : ''}`);
process.exit(failed ? 1 : 0);
