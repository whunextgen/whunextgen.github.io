// 智能体经 MCP 从 Aldine 交阶段稿、上传文件，凭访问令牌调文件接口：内存数据库里应用全部迁移，Aldine 和飞书云空间用假的。
// 假的 Aldine 照真的走单点登录：要登录入口、拿正则签的授权码到 /oidc/token 换令牌并验身份令牌，再发登录 Cookie。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { mcp, oidc, sha256hex, newToken, tinyPdf, tokenFileRoutes, fileRoutes, isFileRoute, oidcMint, OIDC_ISSUER, OIDC_CLIENTS, MCP_TOOLS, type Run, type DriveOps, type FileDeps } from '../src/index.ts';
import { cookieFrom } from '../src/aldine-agent.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };

const db = new PGlite(); const mig = new URL('../../supabase/migrations/', import.meta.url);
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(new URL(f, mig), 'utf8'));
const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p as any[])).rows as any[];
const TODAY = '2026-11-30';
const userAccount = async (name: string) => (await q(`insert into app_user (name, role, feishu_open_id) values ($1, 'member', $2) returning id`, [name, `test_${name}`]))[0].id as string;
// 账号一律有人员档案（0305 起名单挂在档案上），与正式库一致
const user = async (name: string) => { const id = await userAccount(name); await q(`insert into person (name, user_id, status) values ($1, $2, 'active')`, [name, id]); return id; };
const P = await user('虚构负责人'), A = await user('虚构甲'), X = await user('虚构旁人');
const topic = (await q(`insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id`, [P]))[0].id as string;
const unit = (await q(`insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id`, [P, topic]))[0].id as string;
await q(`insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')`, [unit, A]);
const PERIOD = String((await q(`select token_period($1::date)::text d`, [TODAY]))[0].d);
const tok = async (uid: string, write: boolean) => {
  const t = newToken();
  await q(`select set_config('app.uid', $1, false)`, [uid]);
  await q(`select create_api_token('测试', $1, $2, $3, 30)`, [await sha256hex(t), t.slice(-4), write]);
  return t;
};
const rwA = await tok(A, true), roA = await tok(A, false), rwX = await tok(X, true);
await db.exec(`set role app_api`);
const run: Run = async (u, text, params) => { await db.query(`select set_config('app.uid', $1, false), set_config('app.today', $2, false)`, [u ?? '', TODAY]); return (await db.query(text, params as any[])).rows as any[]; };
const asAdmin = async <T>(fn: () => Promise<T>) => { await db.exec('reset role'); try { return await fn(); } finally { await db.exec('set role app_api'); } };

// ---------- 假的飞书云空间 ----------
const driveLog: string[] = [];
let tokN = 0;
const drive: DriveOps = {
  put: async (key, folder, name, b) => { const t = `DemoTok${String(++tokN).padStart(4, '0')}`; driveLog.push(`put ${folder} ${name} ${b.byteLength} ${t}`); return t; },
  retire: async (t) => { driveLog.push(`retire ${t}`); return 'ok'; },
  drop: async (t) => { driveLog.push(`drop ${t}`); return true; },
  share: async (t) => { driveLog.push(`share ${t}`); return 'ok'; },
  later: async (p) => { await p.catch(() => null); },
};

// ---------- 假的 Aldine ----------
const S = 'test-session-secret', SITE = 'https://clain-finance.pages.dev', CB = OIDC_CLIENTS.aldine.redirectUris[0];
const H = (c: string) => c.repeat(40);
const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as ArrayBuffer).toString('base64url');
const sessions = new Map<string, string>();   // Aldine 的会话 → OIDC sub
const seen: string[] = [];                      // Aldine 收到的请求（方法 路径）
const loggedOut: string[] = [];
const names: Record<string, string> = { [A]: '虚构甲', [P]: '虚构负责人', [X]: '虚构旁人' };
const aldine = {
  compile: 'ok' as 'ok' | 'fail' | 'slow' | 'quota',
  running: false, last: null as null | { result: any; finishedAt: number },
  compiles: 0,
  log: [
    { hash: H('c'), date: '2026-11-29T10:00:00+08:00', author: '虚构甲' },
    { hash: H('b'), date: '2026-11-28T10:00:00+08:00', author: 'Assistant', onBehalfOf: '虚构负责人' },
    { hash: H('a'), date: '2026-11-27T10:00:00+08:00', author: '外面的人' },
  ] as any[],
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jsonRes = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...h } });
const okResult = (id: string) => ({ ok: true, pdf: '.aldine-out/main.pdf', pdfUrl: `/nas/aldine/api/projects/${id}/output?branch=main&path=.aldine-out%2Fmain.pdf&t=1`, pages: 3, errors: [] });
const fake = {
  async fetch(req: Request): Promise<Response> {
    const u = new URL(req.url), p = u.pathname;
    seen.push(`${req.method} ${p}`);
    ok(u.protocol === 'http:' && u.host === 'clain-finance.pages.dev' && req.headers.get('x-forwarded-proto') === 'https' && req.headers.get('x-forwarded-host') === 'clain-finance.pages.dev', '发给 Aldine 的地址与对外地址一致', req.url);
    const ck = Object.fromEntries((req.headers.get('cookie') ?? '').split(/;\s*/).filter(Boolean).map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]));
    if (p === '/nas/aldine/api/auth/oauth/oidc') {
      const verifier = b64u(crypto.getRandomValues(new Uint8Array(32))), state = 'st' + Math.random().toString(16).slice(2, 10);
      const challenge = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))), nonce = 'n-' + verifier.slice(0, 8);
      const to = new URL(`${OIDC_ISSUER}/authorize`);
      for (const [k, v] of Object.entries({ response_type: 'code', client_id: 'aldine', redirect_uri: CB, scope: 'openid email profile', state, nonce, code_challenge: challenge, code_challenge_method: 'S256' })) to.searchParams.set(k, v);
      return new Response(null, { status: 302, headers: { location: to.toString(), 'set-cookie': `aldine_oauth_state=oidc.${state}.${verifier}; HttpOnly; SameSite=Lax; Path=/nas/aldine; Max-Age=600; Secure` } });
    }
    if (p === '/nas/aldine/api/auth/oauth/oidc/callback') {
      const [prov, state, verifier] = String(ck.aldine_oauth_state ?? '').split('.');
      if (prov !== 'oidc' || state !== u.searchParams.get('state') || u.searchParams.get('iss') !== OIDC_ISSUER) return jsonRes({ error: 'OAuth state mismatch — please try again' }, 400);
      // Aldine 到正则换令牌（这里直接调正则的 /oidc/token）
      const tr = await oidc(new Request(`${SITE}/oidc/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: u.searchParams.get('code') ?? '', redirect_uri: CB, code_verifier: verifier, client_id: 'aldine' }) }), S, run, undefined);
      const t = (await tr.json()) as any;
      if (!t.id_token) return jsonRes({ error: `Single sign-on failed: ${t.error_description}` }, 400);
      const claims = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString());
      if (claims.nonce !== 'n-' + verifier.slice(0, 8) || claims.aud !== 'aldine') return jsonRes({ error: 'nonce' }, 400);
      const sid = 'SECRETSID' + Math.random().toString(16).slice(2);
      sessions.set(sid, claims.sub);
      const h = new Headers({ location: '/nas/aldine/' });
      h.append('set-cookie', 'aldine_oauth_state=; HttpOnly; SameSite=Lax; Path=/nas/aldine; Max-Age=0');
      h.append('set-cookie', `aldine_session=${sid}; HttpOnly; SameSite=Lax; Path=/nas/aldine; Max-Age=2592000`);
      return new Response(null, { status: 302, headers: h });
    }
    const who = sessions.get(ck.aldine_session ?? '');
    if (!who) return jsonRes({ error: 'Sign in required' }, 401);
    if (p === '/nas/aldine/api/auth/logout') { sessions.delete(ck.aldine_session); loggedOut.push(who); return jsonRes({ ok: true }); }
    if (p === '/nas/aldine/api/auth/me') return jsonRes({ user: { name: names[who] } });
    if (p === '/nas/aldine/api/projects') return jsonRes([{ id: 'oldproj01', name: '旧稿', ownerName: '虚构甲', access: 'owner', createdAt: '2026-10-01T00:00:00Z' },
      { id: 'demoproj01', name: '虚构论文', ownerName: '虚构负责人', access: 'member', lastEdit: { at: '2026-11-29T02:00:00Z' }, createdAt: '2026-11-01T00:00:00Z' }]);
    const m = p.match(/^\/nas\/aldine\/api\/projects\/([a-z0-9]+)\/(compile|compile-status|output|log)$/);
    if (!m) return jsonRes({ error: 'not found' }, 404);
    const [, id, what] = m;
    if (what === 'compile' && req.method === 'POST') {
      aldine.compiles++;
      if (aldine.compile === 'quota') return jsonRes({ ok: false, pdf: null, pdfUrl: null, errors: [], error: 'Monthly typeset limit reached', quotaExceeded: true }, 402);
      if (aldine.compile === 'fail') return jsonRes({ ok: false, pdf: null, pdfUrl: null, error: 'LaTeX 报错', errors: [{ type: 'error', file: 'main.tex', line: 12, message: 'Undefined control sequence' }] });
      aldine.running = true;
      if (aldine.compile === 'slow') await sleep(150);
      aldine.running = false;
      aldine.last = { result: okResult(id), finishedAt: Date.now() };
      return jsonRes(okResult(id));
    }
    if (what === 'compile-status') return jsonRes({ running: aldine.running, result: aldine.last?.result ?? null, finishedAt: aldine.last?.finishedAt ?? null });
    if (what === 'output') return new Response(tinyPdf('demo draft'), { headers: { 'content-type': 'application/pdf' } });
    if (what === 'log') { const lim = Number(u.searchParams.get('limit') ?? 250), skip = Number(u.searchParams.get('skip') ?? 0); return jsonRes(aldine.log.slice(skip, skip + lim)); }
    return jsonRes({ error: 'not found' }, 404);
  },
};

let rid = 0;
const ext = { secret: S, aldine: fake, drive, compileWaitMs: 60 };
const tool = async (token: string, name: string, args: unknown = {}) => {
  const r = await mcp(new Request('https://x/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } }) }), run, 'vault', ext);
  const c = ((await r.json()) as any).result; const text = c?.content?.[0]?.text as string;
  let data: any = null; try { data = JSON.parse(text); } catch { /* 错误说明 */ }
  ok(!String(text).includes('SECRETSID'), `${name} 的结果里没有 Aldine 的会话`);
  return { isError: !!c?.isError, text, data };
};
const calls = async (uid: string) => asAdmin(() => q(`select action, ok, error from api_call where user_id = $1 and action not like 'read:%' order by at, id`, [uid]));

// ---------- 工具清单 ----------
for (const t of ['aldine_projects', 'aldine_snapshot', 'aldine_changes', 'upload_snapshot_pdf', 'upload_pitch_material', 'file_link'])
  ok(MCP_TOOLS.some((x) => x.name === t && x.inputSchema.type === 'object'), `工具 ${t}`);
ok(!MCP_TOOLS.some((x) => /secret|token/.test(x.name)), '密钥和令牌管理不经 MCP');

// ---------- 签授权码：只认正则的授权端点和登记的回调 ----------
{ const mint = oidcMint(S, run, A);
  let e1 = ''; try { await mint('https://evil.example/oidc/authorize?client_id=aldine'); } catch (e) { e1 = (e as Error).message; }
  ok(/不是正则/.test(e1), '别处的授权地址不签', e1);
  let e2 = ''; try { await mint(`${OIDC_ISSUER}/authorize?client_id=aldine&redirect_uri=${encodeURIComponent('https://evil.example/cb')}&response_type=code&scope=openid&code_challenge=${'x'.repeat(43)}&code_challenge_method=S256`); } catch (e) { e2 = (e as Error).message; }
  ok(/没有签发/.test(e2), '没登记的回调地址不签', e2); }

// ---------- 列项目：只读令牌也行，用完退出 ----------
{ const r = await tool(roA, 'aldine_projects');
  ok(!r.isError && r.data.aldine_user === '虚构甲' && r.data.projects.map((p: any) => p.id).join() === 'demoproj01,oldproj01', '列出 Aldine 项目，最近改过的在前', r.text);
  ok(r.data?.projects?.[0]?.link === `${SITE}/nas/aldine/p/demoproj01`, '带项目地址');
  ok(loggedOut.length === 1 && loggedOut[0] === A && sessions.size === 0, '以本人身份登录，用完退出', JSON.stringify(loggedOut)); }

// ---------- 交研究单元的阶段稿 ----------
{ const r = await tool(roA, 'aldine_snapshot', { project: unit, aldine: 'demoproj01' });
  ok(r.isError && /只读/.test(r.text) && aldine.compiles === 0, '只读令牌不能交，也不去编译', r.text); }
{ const before = aldine.compiles;
  const r = await tool(rwX, 'aldine_snapshot', { project: unit, aldine: 'demoproj01' });
  ok(r.isError && /名单里的人/.test(r.text) && aldine.compiles === before, '不在名单里的先被数据库拦下，不去编译', r.text);
  ok((await calls(X)).some((c) => c.action === 'aldine_snapshot' && !c.ok), '拦下的也记一条'); }
aldine.compile = 'fail';
{ const r = await tool(rwA, 'aldine_snapshot', { project: unit, aldine: 'demoproj01' });
  ok(r.isError && /编译失败/.test(r.text) && /main\.tex:12 Undefined control sequence/.test(r.text), '编译失败：说清原因和出错的行', r.text);
  ok(sessions.size === 0, '出错也退出 Aldine'); }
aldine.compile = 'quota';
{ const r = await tool(rwA, 'aldine_snapshot', { project: unit, aldine: 'demoproj01' }); ok(r.isError && /额度/.test(r.text), '编译额度用完', r.text);
  const [h] = await run(A, `select quota_hits_this_month n from api.aldine_watch where unit_id = $1`, [unit]);
  ok(h?.n === 1, '额度用完报给正则（0480），资源岗收到通知', JSON.stringify(h)); }
aldine.compile = 'ok';
driveLog.length = 0;
{ const r = await tool(rwA, 'aldine_snapshot', { project: unit, aldine: 'demoproj01', note: '虚构的本期改动' });
  ok(!r.isError && r.data.status === 'submitted' && r.data.commit === H('c'), '交上了，记下 main 的版本号', r.text);
  const [s] = await run(A, `select seq, link, note, aldine_project, aldine_commit, authors from api.snapshot where id = $1`, [r.data.snapshot]);
  ok(s?.aldine_project === 'demoproj01' && s.aldine_commit === H('c') && s.link === `${SITE}/nas/aldine/p/demoproj01` && s.note === '虚构的本期改动', '阶段稿记下 Aldine 项目和版本号', JSON.stringify(s));
  const au = (typeof s.authors === 'string' ? JSON.parse(s.authors) : s.authors).map((x: any) => x.name).sort();
  ok(JSON.stringify(au) === JSON.stringify(['虚构甲', '虚构负责人'].sort()), '有改动的成员按 Aldine 提交人对到名单（Assistant 代办的算请求人）', JSON.stringify(au));
  ok(JSON.stringify(r.data.author_match?.unmatched) === '["外面的人"]' && r.data.author_match.basis === 'time', '对不上的列出来；第一份按本期开始时间', JSON.stringify(r.data.author_match));
  ok(driveLog[0]?.startsWith(`put ${PERIOD} 起一期 虚构研究单元-第1次阶段稿-稿件.pdf`) && driveLog.includes('share DemoTok0001'), 'PDF 存进本期文件夹，同网页起名', JSON.stringify(driveLog));
  const [pdf] = await run(A, `select snapshot_pdf_file($1::text::uuid) t`, [r.data.snapshot]);
  ok(pdf?.t === 'DemoTok0001', 'PDF 记在阶段稿上');
  ok(sessions.size === 0 && seen.includes('POST /nas/aldine/api/auth/logout'), '交完退出 Aldine'); }
{ const c = await calls(A);
  ok(c.filter((x) => x.action === 'aldine_snapshot').map((x) => x.ok).join() === 'false,false,true', '经令牌交的成功失败都记下', JSON.stringify(c)); }
// 代登录留痕（0412）：正则替令牌持有人登录 Aldine 记为 agent，带令牌编号
{ const l = await asAdmin(() => q(`select origin, token_id, client from oidc_login where user_id = $1`, [A]));
  ok(l.length > 0 && l.every((x: any) => x.origin === 'agent' && x.token_id && x.client === 'aldine'), '代登录记为智能体登录', JSON.stringify(l)); }

// 手动给有改动的成员、再交一次（修改）：旧 PDF 挪到「已替换」
driveLog.length = 0;
{ const r = await tool(rwA, 'aldine_snapshot', { project: unit, aldine: 'demoproj01', authors: [A] });
  ok(!r.isError && r.data.status === 'submitted' && r.data.author_match === undefined, '给了成员的照用', r.text);
  const [s] = await run(A, `select authors from api.snapshot where id = $1`, [r.data.snapshot]);
  ok((typeof s.authors === 'string' ? JSON.parse(s.authors) : s.authors).map((x: any) => x.id).join() === A, '只记给的成员');
  ok(driveLog.includes('retire DemoTok0001'), '换下的旧 PDF 挪走', JSON.stringify(driveLog)); }

// 编得慢：先返回「还在编」和 since，再带 since 调一次就交上
aldine.compile = 'slow';
{ const r1 = await tool(rwA, 'aldine_snapshot', { project: unit, aldine: 'demoproj01', authors: [A] });
  ok(!r1.isError && r1.data.status === 'compiling' && typeof r1.data.since === 'number', '还在编：返回 since', r1.text);
  const nCalls = (await calls(A)).length;
  ok(nCalls === 4, '还在编的不记（还没有写）', String(nCalls));
  await sleep(200);
  const before = aldine.compiles;
  const r2 = await tool(rwA, 'aldine_snapshot', { project: unit, aldine: 'demoproj01', authors: [A], since: r1.data.since });
  ok(!r2.isError && r2.data.status === 'submitted' && aldine.compiles === before, '带 since 再调：用那次编出的结果，不重编', r2.text); }
aldine.compile = 'ok';

// 第一次从 Aldine 交阶段稿即绑定该项目（0370）：不给 aldine 的用绑定的项目；给了别的项目的拦下，不去编译
{ const [b] = await asAdmin(() => q(`select aldine_project_id a from project where id = $1`, [unit]));
  ok(b?.a === 'demoproj01', '交了即绑定', JSON.stringify(b)); }
{ const before = aldine.compiles;
  const r = await tool(rwA, 'aldine_snapshot', { project: unit, aldine: 'oldproj01', authors: [A] });
  ok(r.isError && /绑定的 Aldine 项目是 demoproj01/.test(r.text) && aldine.compiles === before, '给了别的项目的拦下，不去编译', r.text); }
{ const r = await tool(rwA, 'aldine_snapshot', { project: unit, authors: [A] });
  ok(!r.isError && r.data.status === 'submitted' && r.data.aldine === 'demoproj01', '不给 aldine 的用研究单元绑定的项目', r.text); }

// ---------- 本人稿件已并入研究单元（0304）：旧参数给清楚的报错，不去编译、不留下阶段稿 ----------
{ const before = aldine.compiles, nSnap = (await asAdmin(() => q(`select count(*)::int c from snapshot`)))[0].c;
  for (const args of [{ kind: 'person', project: topic, aldine: 'demoproj01', title: '虚构综述' }, { kind: 'person', project: topic, aldine: 'demoproj01' }, { project: unit, aldine: 'demoproj01', title: '虚构综述' }]) {
    const r = await tool(rwA, 'aldine_snapshot', args);
    ok(r.isError && r.text.includes('本人稿件已并入研究单元，请用研究单元编号'), `aldine_snapshot 的本人稿件参数报错：${JSON.stringify(args)}`, r.text); }
  ok(aldine.compiles === before && (await asAdmin(() => q(`select count(*)::int c from snapshot`)))[0].c === nSnap, '报错的不编译、不留下阶段稿');
  const sch = MCP_TOOLS.find((x) => x.name === 'aldine_snapshot')!.inputSchema as any;
  ok(!('kind' in sch.properties) && !('title' in sch.properties) && !/kind=person/.test(MCP_TOOLS.find((x) => x.name === 'aldine_snapshot')!.description.replace('不再有 kind=person', '')), 'aldine_snapshot 不再列本人稿件的参数');
  ok(!('title' in (MCP_TOOLS.find((x) => x.name === 'upload_snapshot_pdf')!.inputSchema as any).properties), 'upload_snapshot_pdf 不再有 title');
  const c = await tool(rwA, 'call_action', { action: 'save_personal_snapshot', args: { topic, title: '综述', link: 'https://demo.feishu.cn/docx/DemoMcpPer1' } });
  ok(c.isError && c.text.includes('本人稿件已并入研究单元，请用研究单元编号'), 'call_action save_personal_snapshot 报错说明去处', c.text);
  const la = await tool(roA, 'list_actions', { keyword: 'personal' });
  ok(!la.isError && !JSON.stringify(la.data).includes('save_personal_snapshot'), 'list_actions 不再列 save_personal_snapshot', la.text);
  const an = await tool(rwA, 'call_action', { action: 'apply_new', args: { session: unit, topic, title: '综述', link: 'https://demo.feishu.cn/docx/DemoMcpPer2', shared: true } });
  ok(an.isError && an.text.includes('本人稿件已并入研究单元，请用研究单元编号'), 'apply_new 给课题的报错说明去处', an.text);
  const up = await tool(rwA, 'upload_snapshot_pdf', { project: topic, title: '综述', name: 'draft.pdf', content_base64: Buffer.from(tinyPdf('x')).toString('base64') });
  ok(up.isError && up.text.includes('本人稿件已并入研究单元，请用研究单元编号'), 'upload_snapshot_pdf 带 title 的报错', up.text);
  const up2 = await tool(rwA, 'upload_snapshot_pdf', { project: topic, name: 'draft.pdf', content_base64: Buffer.from(tinyPdf('x')).toString('base64') });
  ok(up2.isError && up2.text.includes('本人稿件已并入研究单元，请用研究单元编号'), 'upload_snapshot_pdf 给课题的报错', up2.text); }
{ const r = await tool(rwA, 'aldine_snapshot', { project: unit, aldine: '../etc' }); ok(r.isError && /项目编号/.test(r.text), 'Aldine 项目编号要合法'); }

// ---------- 双周表：上一期的改动 ----------
{ const r = await tool(roA, 'aldine_changes', { aldine: 'demoproj01', from: '2026-11-28', to: '2026-12-01', unit });
  ok(!r.isError && r.data.commits === 2 && r.data.people.map((p: any) => p.name).sort().join() === ['虚构甲', '虚构负责人'].sort().join(), '按人汇总一段时间的提交', r.text); }

// ---------- 上传 PDF（base64）、取下载链接 ----------
const pdfB64 = Buffer.from(tinyPdf('uploaded draft')).toString('base64');
{ const r = await tool(roA, 'upload_snapshot_pdf', { project: unit, name: 'draft.pdf', content_base64: pdfB64 }); ok(r.isError && /只读/.test(r.text), '只读令牌不能上传'); }
{ const r = await tool(rwA, 'upload_snapshot_pdf', { project: unit, name: 'draft.docx', content_base64: pdfB64 }); ok(r.isError && /只收 PDF/.test(r.text), '只收 PDF', r.text); }
{ const r = await tool(rwA, 'upload_snapshot_pdf', { project: unit, name: 'draft.pdf', content_base64: '不是base64' }); ok(r.isError && /base64/.test(r.text), '不是 base64 的不收', r.text); }
{ const r = await tool(rwA, 'upload_snapshot_pdf', { project: unit, name: 'draft.pdf', content_base64: pdfB64 });
  ok(!r.isError && /^[0-9a-f-]{36}$/.test(r.data?.id), '上传 PDF 返回编号', r.text);
  ok((await calls(A)).some((c) => c.action === 'upload_snapshot_pdf' && c.ok), '上传记一条'); }
{ const [s] = await run(A, `select id from api.snapshot where project_id = $1 and person_id is null`, [unit]);
  const r = await tool(roA, 'file_link', { kind: 'snapshot_pdf', id: s.id });
  ok(!r.isError && r.data.url.startsWith(`${SITE}/api/file?t=`) && r.data.expires_in === 300, '取阶段稿 PDF 的下载链接', r.text); }
{ const r = await tool(rwA, 'upload_pitch_material', { pitch: unit, name: 'slides.pdf', content_base64: pdfB64 });
  ok(r.isError && /报告人/.test(r.text), '报告材料：不是报告人的不能传', r.text); }

// ---------- REST：凭访问令牌调文件接口 ----------
const deps: FileDeps = { run, drive, secret: S, serve: async (t, kind) => new Response(`file ${t}.${kind}`) };
const who = async (t: string) => { const [w] = await run(null, `select l.token_id, l.user_id, l.can_write, public.hr_token_scope(l.token_id) scope from public.api_token_login($1::text) l`, [await sha256hex(t)]); return w; };
ok(isFileRoute('/api/snapshot-aldine') && isFileRoute('/api/snapshot-upload') && isFileRoute('/api/file') && isFileRoute(`/api/material/${unit}`) && isFileRoute(`/api/snapshot-pdf/${unit}`), '文件接口接受令牌');
ok(!isFileRoute('/api/secret/get') && !isFileRoute('/api/token/create') && !isFileRoute('/api/rpc/save_snapshot'), '密钥、令牌和其余接口不接受令牌');
const form = (o: Record<string, string> = {}) => { const f = new FormData(); for (const [k, v] of Object.entries({ kind: 'unit', project: unit, aldine: 'demoproj01', commit: H('d'), authors: A, ...o })) f.append(k, v);
  f.append('file', new Blob([tinyPdf('rest draft')], { type: 'application/pdf' }), 'draft.pdf'); return f; };
const post = (path: string, body: FormData | Uint8Array) => new Request(`${SITE}${path}`, { method: 'POST', body });
{ const r = await tokenFileRoutes(post('/api/snapshot-aldine', form()), new URL(`${SITE}/api/snapshot-aldine`), deps, await who(roA), {});
  ok(r.status === 403, '只读令牌不能交', String(r.status)); }
{ const r = await tokenFileRoutes(post('/api/snapshot-aldine', form()), new URL(`${SITE}/api/snapshot-aldine`), deps, await who(rwA), {});
  const b = (await r.json()) as any;
  ok(r.status === 200 && /^[0-9a-f-]{36}$/.test(b.result), '凭令牌交 Aldine 阶段稿（PDF 自带）', JSON.stringify(b));
  const [s] = await run(A, `select aldine_commit from api.snapshot where id = $1`, [b.result]);
  ok(s?.aldine_commit === H('d'), '记下给的版本号');
  const c = await calls(A); ok(c[c.length - 1].action === 'snapshot_aldine' && c[c.length - 1].ok, '凭令牌交的记一条'); }
{ const r = await tokenFileRoutes(post('/api/snapshot-aldine', form({ commit: 'xyz' })), new URL(`${SITE}/api/snapshot-aldine`), deps, await who(rwA), {});
  const c = await calls(A); ok(r.status === 400 && c[c.length - 1].action === 'snapshot_aldine' && !c[c.length - 1].ok && /版本号/.test(c[c.length - 1].error), '凭令牌交失败的也记下原因', JSON.stringify(c[c.length - 1])); }
{ const r = await tokenFileRoutes(post(`/api/snapshot-upload?project=${unit}&name=draft.pdf`, tinyPdf('x')), new URL(`${SITE}/api/snapshot-upload?project=${unit}&name=draft.pdf`), deps, await who(rwA), {});
  ok(r.status === 200, '凭令牌上传阶段稿 PDF', String(r.status)); }
{ const r = await tokenFileRoutes(post(`/api/material/${unit}?name=s.pdf`, tinyPdf('x')), new URL(`${SITE}/api/material/${unit}?name=s.pdf`), deps, await who(rwA), {});
  const c = await calls(A); ok(r.status === 403 && c[c.length - 1].action === 'upload_material' && !c[c.length - 1].ok, '报告材料没有权限的拒绝并记下', String(r.status)); }
{ const [s] = await run(A, `select id from api.snapshot where project_id = $1 and person_id is null`, [unit]);
  const r = await tokenFileRoutes(new Request(`${SITE}/api/snapshot-pdf/${s.id}`), new URL(`${SITE}/api/snapshot-pdf/${s.id}`), deps, await who(roA), {});
  const link = ((await r.json()) as any).result.url as string;
  ok(link.startsWith('/api/file?t='), '只读令牌也能取下载链接');
  const f = await tokenFileRoutes(new Request(`${SITE}${link}`), new URL(`${SITE}${link}`), deps, await who(roA), {});
  ok(f.status === 200 && (await f.text()).startsWith('file DemoTok'), '凭令牌下载'); }
// 交稿时读到的提交当场记下（0676）：不等每日巡检，「本期推进」就不再是 0
{ const rows = await run(A, 'select commits from api.unit_progress where project_id = $1', [unit]); ok(Number(rows[0]?.commits) > 0, '交稿当场记下 Aldine 提交', JSON.stringify(rows)); }
// 浏览器那条路照旧：不是本站页面来的写请求拒绝
{ const r = await fileRoutes(post('/api/snapshot-aldine', form()), new URL(`${SITE}/api/snapshot-aldine`), deps, A, {}, false);
  ok(r?.status === 403, '浏览器的写请求仍须来自本站页面'); }

// 带 Cookie 的回调：只认名为 aldine_session、没清掉的
{ const h = new Headers(); h.append('set-cookie', 'aldine_session=; Max-Age=0'); h.append('set-cookie', 'aldine_session=abc; Path=/nas/aldine');
  ok(cookieFrom(new Response(null, { headers: h }), 'aldine_session') === 'abc', '取 Aldine 的登录 Cookie，跳过清掉的'); }

console.log(bad ? `aldine-mcp: ${bad}/${n} failed` : `aldine-mcp: ${n} ok`);
if (bad) process.exit(1);
