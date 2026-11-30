// 飞书云空间（0267）：文件名、分片、上传表单、缓存键、Range、下载链接签名、经本站取文件（缓存与分段）、分片上传流程。飞书接口全部用假的
import { driveFileName, safeName, periodKey, periodFolderName, planChunks, uploadAllForm, uploadPartForm, driveCacheKey, parseRange, fileSign, fileVerify, fileRef, parseFileRef,
  serveDriveFile, driveUpload, tinyPdf, ByteLru, fileMemory, streamBytes, shareMemberBody, shareFolderToGroup, shortId, driveSaveFail, driveReadFail, DriveError, RATE_LIMITED, exportPermDenied, UPLOAD_ALL_MAX } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const eq = (a: unknown, b: unknown, name: string) => ok(JSON.stringify(a) === JSON.stringify(b), name, JSON.stringify(a));

// 文件名与文件夹
eq(driveFileName({ label: '虚构研究单元', title: null, seq: 2 }, '草稿', 'pdf'), '虚构研究单元-第2次快照-草稿.pdf', '研究单元的快照：没有题目');
eq(driveFileName({ label: '虚构报告人', title: '开题稿：长程推理/评测?', seq: 1 }, '报告材料', 'pptx'), '虚构报告人-开题稿：长程推理 评测-第1次快照-报告材料.pptx', '本人主线草稿：去掉不能用的字符（全角的留着）');
eq(driveFileName({ label: '', title: null, seq: null }, '草稿', 'pdf'), '未命名-草稿.pdf', '缺名字的');
ok(safeName('甲'.repeat(80)).length === 60, '名字截到 60 字');
eq([periodKey('2026-11-23T00:00:00Z'), periodFolderName('2026-11-23')], ['drive_folder:2026-11-23', '2026-11-23 起一期'], '每期一个文件夹');

// 分片
eq(planChunks(10, 4), [{ seq: 0, start: 0, end: 4 }, { seq: 1, start: 4, end: 8 }, { seq: 2, start: 8, end: 10 }], '按块切，最后一块短');
eq(planChunks(8, 4).length, 2, '整除');
const big = 21 * 1024 * 1024, block = 4 * 1024 * 1024, ch = planChunks(big, block);
ok(ch.length === 6 && ch[5].end === big && ch.every((c, i) => i === 0 || c.start === ch[i - 1].end), '21MB 切 6 块，首尾相接');
eq(planChunks(0, 4), [], '空文件不切');

// 上传表单
const f = uploadAllForm('报告.pdf', 'DemoFolderTok', new Uint8Array([1, 2, 3]), 'application/pdf');
eq([f.get('file_name'), f.get('parent_type'), f.get('parent_node'), f.get('size')], ['报告.pdf', 'explorer', 'DemoFolderTok', '3'], '一次上传的字段');
const fb = f.get('file') as File;
ok(fb && fb.size === 3 && fb.type === 'application/pdf' && fb.name === '报告.pdf', '一次上传的文件', String(fb?.name));
const pf = uploadPartForm('up-1', 2, new Uint8Array(5));
eq([pf.get('upload_id'), pf.get('seq'), pf.get('size'), (pf.get('file') as File).size], ['up-1', '2', '5', 5], '分片的字段');

// 缓存键：同一文件同一个键；换密钥、换文件都变；放在 /api/ 下
const k1 = await driveCacheKey('https://demo.example', 's1', 'TokA12345'), k2 = await driveCacheKey('https://demo.example', 's1', 'TokA12345');
ok(k1 === k2 && k1.startsWith('https://demo.example/api/__drive_cache/') && !k1.includes('TokA12345'), '缓存键稳定、看不出文件 token', k1);
ok(k1 !== await driveCacheKey('https://demo.example', 's2', 'TokA12345') && k1 !== await driveCacheKey('https://demo.example', 's1', 'TokB12345'), '换密钥、换文件键不同');

// Range
eq([parseRange(null, 100), parseRange('bytes=0-9', 100), parseRange('bytes=90-', 100), parseRange('bytes=-10', 100), parseRange('bytes=50-500', 100)],
  [null, { start: 0, end: 9 }, { start: 90, end: 99 }, { start: 90, end: 99 }, { start: 50, end: 99 }], 'Range 的几种写法');
eq([parseRange('bytes=100-', 100), parseRange('bytes=9-1', 100), parseRange('items=0-1', 100), parseRange('bytes=-', 100)], ['bad', 'bad', 'bad', 'bad'], '不合法的 Range');

// 下载链接：签「文件 token.类型」，五分钟
const t = await fileSign('demo-secret', fileRef('DemoFileTok01', 'pptx'), 1_000_000);
eq(parseFileRef(await fileVerify('demo-secret', t, 1_000_000 + 299_000)), { token: 'DemoFileTok01', kind: 'pptx' }, '签名取回文件与类型');
ok(await fileVerify('demo-secret', t, 1_000_000 + 301_000) === null && parseFileRef('material/x/y.pdf') === null && parseFileRef('DemoFileTok01.exe') === null, '过期、旧的存放位置、别的类型都不认');

// 给成员看的原因不带配置项名字
ok(driveSaveFail(new DriveError('上传：飞书返回 1061002：params error')).startsWith('正则暂时存不进飞书云空间：') && !/SUPABASE|ENV|KEY/.test(driveSaveFail(new Error('x'))), '存不进的原因');
ok(driveReadFail('x').startsWith('正则暂时取不到飞书云空间里的文件'), '取不到的原因');
ok(RATE_LIMITED({ code: 99991400 }) && !RATE_LIMITED({ code: 0 }) && !exportPermDenied({ code: 1061045 }), '限流再试，不当成读不到');

// 自检用的小 PDF
const pdf = tinyPdf('zhengze check');
ok(new TextDecoder().decode(pdf.slice(0, 8)) === '%PDF-1.4' && new TextDecoder().decode(pdf).trimEnd().endsWith('%%EOF'), '自检 PDF 的头尾');
ok(tinyPdf('x', 1000).byteLength > 1000, '可以填充到指定大小');

// 经本站取文件：第一次从飞书取、放进缓存；第二次命中缓存，不再找飞书；Range 给 206
const calls: string[] = [];
const store = new Map<string, Response>();
(globalThis as any).caches = { default: { match: async (r: Request) => store.get(r.url)?.clone(), put: async (r: Request, res: Response) => { store.set(r.url, new Response(await res.arrayBuffer(), { headers: res.headers })); } } };
const body = new TextEncoder().encode('%PDF-1.4 demo file body');
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = String(input instanceof Request ? input.url : input);
  calls.push(u.replace('https://open.feishu.cn/open-apis', ''));
  if (u.endsWith('/auth/v3/tenant_access_token/internal')) return new Response(JSON.stringify({ code: 0, tenant_access_token: 't-demo' }), { headers: { 'content-type': 'application/json' } });
  if (u.includes('/drive/v1/files/CrowdTok0001/download')) return new Response(body);
  if (u.includes('/drive/v1/files/DemoFileTok01/download')) { ok((init?.headers as Record<string, string>)?.authorization === 'Bearer t-demo', '用应用身份取'); return new Response(body, { headers: { 'content-type': 'application/octet-stream' } }); }
  if (u.includes('/drive/v1/files/GoneFileTok1/download')) return new Response(JSON.stringify({ code: 1061007, msg: 'file not exist' }), { status: 404, headers: { 'content-type': 'application/json' } });
  if (u.endsWith('/drive/v1/files/upload_prepare')) return new Response(JSON.stringify({ code: 0, data: { upload_id: 'up-9', block_size: 4 * 1024 * 1024, block_num: 6 } }));
  if (u.endsWith('/drive/v1/files/upload_part')) { const fd = init?.body as FormData; return new Response(JSON.stringify(fd.get('upload_id') === 'up-9' ? { code: 0 } : { code: 1 })); }
  if (u.endsWith('/drive/v1/files/upload_finish')) return new Response(JSON.stringify({ code: 0, data: { file_token: 'BigFileTok99' } }));
  if (u.endsWith('/drive/v1/files/upload_all')) return new Response(JSON.stringify({ code: 0, data: { file_token: 'SmallFileTok1' } }));
  return new Response(JSON.stringify({ code: 404, msg: 'unexpected ' + u }));
}) as typeof fetch;
const env = { SESSION_SECRET: 'demo-secret', FEISHU_APP_ID: 'demo', FEISHU_APP_SECRET: 'demo' } as any;
const r1 = await serveDriveFile(env, undefined, 'https://demo.example', 'DemoFileTok01', 'pdf', null);
ok(r1.status === 200 && r1.headers.get('content-type') === 'application/pdf' && r1.headers.get('x-zhengze-cache') === 'miss' && new TextDecoder().decode(await r1.arrayBuffer()) === '%PDF-1.4 demo file body', '第一次从飞书取');
const before = calls.length;
const r2 = await serveDriveFile(env, undefined, 'https://demo.example', 'DemoFileTok01', 'pdf', null);
ok(r2.headers.get('x-zhengze-cache') === 'memory' && calls.length === before && (await r2.arrayBuffer()).byteLength === body.byteLength, '第二次来自内存，不找飞书');
// 内存里没有、Cloudflare 缓存里有的（换到自己的域名后）：用缓存，不找飞书
store.set(await driveCacheKey('https://demo.example', 'demo-secret', 'CachedTok001'), new Response(body));
const rc = await serveDriveFile(env, undefined, 'https://demo.example', 'CachedTok001', 'pdf', null);
ok(rc.headers.get('x-zhengze-cache') === 'cache' && calls.length === before, 'Cloudflare 缓存命中');
// 30 个人同时翻同一份：飞书只取一次
const n0 = calls.filter((c) => c.includes('/download')).length;
const many = await Promise.all(Array.from({ length: 30 }, () => serveDriveFile(env, undefined, 'https://demo.example', 'CrowdTok0001', 'pdf', null).then((r) => r.arrayBuffer())));
ok(many.every((b) => b.byteLength === body.byteLength) && calls.filter((c) => c.includes('/download')).length - n0 === 1, '30 人同时取，飞书只取一次', String(calls.filter((c) => c.includes('/download')).length - n0));
const r3 = await serveDriveFile(env, undefined, 'https://demo.example', 'DemoFileTok01', 'pdf', 'bytes=0-7');
ok(r3.status === 206 && r3.headers.get('content-range') === `bytes 0-7/${body.byteLength}` && new TextDecoder().decode(await r3.arrayBuffer()) === '%PDF-1.4', 'Range 给 206');
const r4 = await serveDriveFile(env, undefined, 'https://demo.example', 'DemoFileTok01', 'pdf', 'bytes=999-');
ok(r4.status === 416, '超出范围给 416');
let err = '';
try { await serveDriveFile(env, undefined, 'https://demo.example', 'GoneFileTok1', 'pdf', null); } catch (e) { err = (e as Error).message; }
ok(err.includes('1061007'), '飞书上没了的给出原因', err);

// 上传：不超过 20MB 一次传；超过的分片传（6 块），完成后拿到文件 token
const auth = { authorization: 'Bearer t-demo' };
eq(await driveUpload(auth, 'DemoFolderTok', '小.pdf', new Uint8Array(10), 'application/pdf'), 'SmallFileTok1', '小文件一次传');
calls.length = 0;
eq(await driveUpload(auth, 'DemoFolderTok', '大.pdf', new Uint8Array(UPLOAD_ALL_MAX + 1024 * 1024), 'application/pdf'), 'BigFileTok99', '大文件分片传');
eq(calls.filter((c) => c.endsWith('upload_part')).length, 6, '传了 6 块');
ok(calls[0].endsWith('upload_prepare') && calls[calls.length - 1].endsWith('upload_finish'), '先准备、最后完成');

// 内存缓存：单个不超过上限，合计超了丢最久没看的
const lru = new ByteLru(10, 6);
ok(lru.set('a', new ArrayBuffer(4)) && lru.set('b', new ArrayBuffer(4)) && !lru.set('big', new ArrayBuffer(7)), '单个超过上限的不留');
lru.get('a'); lru.set('c', new ArrayBuffer(4));
ok(lru.get('a') && !lru.get('b') && lru.get('c') && lru.total === 8, '丢最久没看的', String(lru.total));
ok(fileMemory.maxItem === 25 * 1024 * 1024 && fileMemory.maxTotal === 48 * 1024 * 1024, '25MB 以内的留，合计 48MB');
// 分段拷出去
const sb = new Uint8Array(3 * 1024 * 1024 + 5).map((_, i) => i % 251);
const back = new Uint8Array(await new Response(streamBytes(sb.buffer, 10, 2 * 1024 * 1024 + 20)).arrayBuffer());
ok(back.byteLength === 2 * 1024 * 1024 + 10 && back[0] === 10 % 251 && back[back.byteLength - 1] === (2 * 1024 * 1024 + 19) % 251 && sb.byteLength === 3 * 1024 * 1024 + 5, '按段拷出，原缓存不动');
// 根文件夹：把全员大群加为可阅读的协作者（公开权限不收文件夹）
eq(shareMemberBody('oc_democogchatxx'), { member_type: 'openchat', member_id: 'oc_democogchatxx', perm: 'view' }, '协作者：群、可阅读');
const seen: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = String(input); seen.push(`${init?.method ?? 'GET'} ${u.replace('https://open.feishu.cn/open-apis', '')}`);
  if (init?.method === 'POST') return new Response(JSON.stringify({ code: 1063001, msg: 'member already exists' }));
  return new Response(JSON.stringify({ code: 0, data: { items: [{ member_type: 'openchat', member_id: 'oc_democogchatxx', perm: 'view' }] } }));
}) as typeof fetch;
eq(await shareFolderToGroup({ NOTICE_CHAT_ID: 'oc_democogchatxx' } as any, auth, 'DemoFolderTok'), '全员大群已是可阅读的协作者', '已加过的查名单认');
ok(seen[0] === 'POST /drive/v1/permissions/DemoFolderTok/members?type=folder&need_notification=false', '加协作者的接口', seen[0]);
ok((await shareFolderToGroup({} as any, auth, 'DemoFolderTok')).includes('没有配置全员大群'), '没配大群的说明');
// 自检里只给短编号
const sid = await shortId('DemoFolderTok');
ok(/^#[0-9a-f]{6}$/.test(sid) && !sid.includes('Demo'), '短编号看不出 token');

console.log(bad ? `${bad} failed` : `drive: all passed (${n})`); process.exit(bad ? 1 : 0);
