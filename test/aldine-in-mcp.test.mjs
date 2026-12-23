// 正则 MCP 并入 Aldine 的读写工具：只经公开入口测——Worker 的 fetch（/mcp 的 tools/list、tools/call，连接 Aldine 的几条路由）。
// 数据库是内存里的 PGlite（应用全部迁移），Aldine 是假的（fixtures/fake-aldine-mcp.mjs）。只用虚构数据，不出网。
//   node test/aldine-in-mcp.test.mjs                       测本仓库
//   ALDINE_TEST_ROOT=/别的/工作区 node test/…               测别处的实现（迁移和 Worker 都从那里取）
//   ALDINE_TEST_ONLY=编译 node test/…                       只跑名字里带这几个字的（清单、连接、准备几项总会跑）
//   ALDINE_TEST_LOGS=1                                      最后把 Worker 的日志打出来
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createFakeAldine } from './fixtures/fake-aldine-mcp.mjs';
import { serveWire } from './fixtures/pglite-wire.mjs';

// ---------- 与主程序约定的名字，都在这里改 ----------
const SWITCH = 'aldine_mcp_on';                       // 总开关（规则参数，布尔，默认开）
const TABLE = 'aldine_connection';                    // 令牌存库的表（密文）
const REVOKE_QUEUE = 'aldine_revoke';                 // 等着到 Aldine 作废的刷新令牌（密文），作废后即删
const ROUTES = { connect: '/auth/aldine/connect', callback: '/auth/aldine/callback', state: '/api/aldine/connection', disconnect: '/api/aldine/disconnect' };
const SAYS_CONNECT = /连接\s*Aldine|重新连接/;         // 没连接、已失效时，返回里说清去哪里连接（另查 https://<站点>/#/agent）
const SAYS_UNKNOWN = /不明|不确定|说不准|无法确定|可能已|result_unknown/;   // 写入超时：说明结果不明
const SAYS_OFF = /停用|关闭|已关|关掉/;                  // 总开关关着

const NEW_TOOLS = ['ping', 'project_structure', 'read_file', 'edit_file', 'write_file', 'batch_write', 'commit', 'compile', 'get_pdf_url', 'wordcount', 'list_citations', 'list_labels', 'references_add',
  'list_comments', 'add_comment', 'reply_comment', 'resolve_comment', 'edit_comment', 'assign_comment', 'accept_suggestion', 'list_people', 'create_project'].map((x) => `aldine_${x}`);
const NOT_MERGED = ['aldine_list_projects', 'aldine_delete_comment', 'aldine_trash_project'];
const OLD_TOOLS = ['whoami', 'list_views', 'read_view', 'list_actions', 'call_action', 'set_unit_key', 'research_units', 'milestones', 'assist_review', 'finance_meeting',
  'aldine_projects', 'aldine_snapshot', 'aldine_accepted', 'aldine_changes', 'upload_snapshot_pdf', 'upload_pitch_material', 'file_link'];

const ROOT = path.resolve(process.env.ALDINE_TEST_ROOT ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const W = await import(pathToFileURL(path.join(ROOT, 'worker/src/index.ts')).href);
const worker = W.default, SITE = W.DEFAULT_SITE, SECRET = 'fake-session-secret', VAULT = 'fake-vault-key';

// ---------- 日志全收下来；不许出网；长计时缩短 ----------
const logs = [], say = console.log.bind(console);
for (const k of ['log', 'info', 'warn', 'error', 'debug']) console[k] = (...a) => logs.push(a.map((x) => x instanceof Error ? `${x.stack} ${JSON.stringify(x)}` : typeof x === 'string' ? x : JSON.stringify(x)).join(' '));
const outside = [];
globalThis.fetch = async (r) => { outside.push(new URL(typeof r === 'string' ? r : r.url ?? r).host); throw new TypeError('测试里不许出网'); };
// 编译要等约 50 秒、超时要等十几秒到一分钟。shorten 里 3 秒以上的计时一律按 0.3 秒走，不依赖实现给没给可调的参数
const realTimeout = globalThis.setTimeout, realSignal = AbortSignal.timeout.bind(AbortSignal);
let short = false;
globalThis.setTimeout = (f, ms, ...a) => realTimeout(f, short && ms >= 3000 ? 300 : ms, ...a);
AbortSignal.timeout = (ms) => realSignal(short && ms >= 3000 ? 300 : ms);
const shorten = async (fn) => { short = true; try { return await fn(); } finally { short = false; } };
const sleep = (ms) => new Promise((ok) => realTimeout(ok, ms));

// ---------- 数据库、人、令牌 ----------
const db = new PGlite(), mig = path.join(ROOT, 'supabase/migrations');
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(path.join(mig, f), 'utf8'));
const wire = await serveWire(db);
const q = (sql, p = []) => wire.admin(async (d) => (await d.query(sql, p)).rows);
const member = async (key, name, role = 'member') => {
  const [u] = await q('insert into app_user(name, role, email, feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, `${key}@example.com`, `test_${key}`]);
  await q("insert into person(name, user_id, status) values($1,$2,'active')", [name, u.id]);
  await q('update app_user set verified_email = lower(email) where id = $1', [u.id]);
  return { key, name, id: u.id, aldine: `acct_${key}`, email: `${key}@example.com` };
};
const A = await member('a', '虚构甲'), B = await member('b', '虚构乙'), C = await member('c', '虚构丙'), DIR = await member('dir', '虚构主任', 'director');
const token = async (m, write = true, scope = 'full') => {
  const t = W.newToken(), hash = await W.sha256hex(t);
  return wire.admin(async (d) => {
    await d.query("select set_config('app.uid', $1, false)", [m.id]);
    const { rows: [r] } = await d.query('select create_api_token($1,$2,$3,$4,30) id', [`测试 ${scope}`, hash, t.slice(-4), write]);
    await d.query("select set_config('app.uid', '', false)");
    if (scope !== 'full') await d.query('update api_token set scope = $2 where id = $1', [r.id, scope]);
    return { t, id: r.id };
  });
};
const rwA = await token(A), roA = await token(A, false), mailA = await token(A, true, 'mail_sync'), rwB = await token(B), rwC = await token(C), rwDir = await token(DIR);

// ---------- 假 Aldine ----------
const BODY = '虚构正文标记七三一', BODY_B = '乙的私密段落五五五';   // 稿件正文：只该出现在读文件的返回里
const NEWTEXT = '虚构改稿标记八四二';                               // 写进去的字：不该出现在返回、日志、调用记录里
const main = `\\documentclass{article}\n\\begin{document}\nThe opening paragraph stays here.\n${BODY}\nRepeated sentence.\nRepeated sentence.\n\\end{document}\n`;
const fake = createFakeAldine({ site: SITE, users: [A, B, C, DIR].map((m) => ({ id: m.aldine, name: m.name, email: m.email, sub: m.id })),
  projects: [
    { id: 'projaaaa', name: '虚构甲的论文', owner: A.aldine, files: { 'main.tex': main } },
    { id: 'projbbbb', name: '虚构乙的论文', owner: B.aldine, files: { 'main.tex': main.replace(BODY, BODY_B) } },
    { id: 'projview', name: '只给甲看的', owner: B.aldine, access: { [A.aldine]: 'view' }, files: { 'main.tex': main } },
    { id: 'projcccc', name: '虚构丙的论文', owner: C.aldine, files: { 'main.tex': main } },
  ], oidc: (r) => worker.fetch(r, env) });
const env = { PG_POOL_URL: wire.url, PG_POOL_MAX: '6', SESSION_SECRET: SECRET, VAULT_KEY: VAULT, ALDINE: fake, FEISHU_APP_ID: '', FEISHU_APP_SECRET: '' };

// ---------- 调正则 ----------
const replies = [];              // 正则回过的每一个应答（哪一个、全文、响应头），最后一起查有没有泄漏
const send = async (label, req) => {
  const r = await worker.fetch(req, env, { waitUntil: (p) => { Promise.resolve(p).catch(() => null); } }), text = await r.text();
  replies.push({ label, text, headers: JSON.stringify([...r.headers]) });
  return { status: r.status, headers: r.headers, text };
};
let rid = 0;
const rpc = async (tk, method, params = {}) => {
  const r = await send(params.name ?? method, new Request(`${SITE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tk.t}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method, params }) }));
  let body = null; try { body = JSON.parse(r.text); } catch { /* 下面按状态码判断 */ }
  return { status: r.status, body };
};
const list = async (tk) => { const r = await rpc(tk, 'tools/list'); assert.equal(r.status, 200); return r.body.result.tools; };
const call = async (tk, name, args = {}) => {
  const r = await rpc(tk, 'tools/call', { name, arguments: args }), c = r.body?.result;
  const text = (c?.content ?? []).filter((x) => x.type === 'text').map((x) => x.text).join('\n') || JSON.stringify(r.body?.error ?? r.body);
  let data = null; try { data = JSON.parse(text); } catch { /* 是一句话 */ }
  return { status: r.status, isError: r.status !== 200 || !!r.body?.error || !!c?.isError, text, data };
};
const good = (r, m = '') => { assert.ok(!r.isError, `${m} 没有办成：${r.text}`); return r.data; };
const refused = (r, re, m = '') => { assert.ok(r.isError, `${m} 应当被拒，却返回：${r.text.slice(0, 300)}`); if (re) assert.match(r.text, re, m); };
const P = { project: 'projaaaa', path: 'main.tex' };
const mark = () => fake.requests.length, since = (i) => fake.requests.slice(i);

// ---------- 连接 Aldine（成员的浏览器） ----------
const session = async (m) => { const [u] = await q('select session_version v from app_user where id = $1', [m.id]); return `fp_session=${await W.sign(SECRET, 'uid', W.sessionValue(m.id, u.v), 3600)}`; };
const SAME = { origin: SITE, 'sec-fetch-site': 'same-origin' }, CROSS = { origin: 'https://evil.example', referer: 'https://evil.example/', 'sec-fetch-site': 'cross-site' };
const page = async (m, method, to, { cookies = [], headers = {}, body } = {}) => send(new URL(to, SITE).pathname, new Request(new URL(to, SITE), { method, redirect: 'manual', body,
  headers: { ...(m || cookies.length ? { cookie: [...(m ? [await session(m)] : []), ...cookies].join('; ') } : {}), ...headers } }));
const setCookies = (r) => (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
const isAuthorize = (x) => !!x?.startsWith(`${fake.issuer}${fake.paths.authorize}?`);
async function begin(m, headers = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' }) {
  const r = await page(m, 'GET', ROUTES.connect, { headers }), loc = r.headers.get('location'), url = loc && new URL(loc, SITE).toString();
  assert.ok(isAuthorize(url), `${ROUTES.connect} 没有跳到 Aldine 的授权页：${r.status} ${loc ?? r.text.slice(0, 200)}`);
  return { url, cookies: setCookies(r) };
}
const back = (m, to, cookies = []) => page(m, 'GET', to, { cookies, headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' } });
const outcome = (r) => new URL(r.headers.get('location') ?? '/', SITE).searchParams.get('aldine');
async function connect(m, as = m) { const b = await begin(m), to = await fake.consent(b.url, as.aldine); return { to, cookies: b.cookies, res: await back(m, to, b.cookies) }; }
const tkOf = { a: rwA, b: rwB, c: rwC }, mine = { a: 'projaaaa', b: 'projbbbb', c: 'projcccc' };
const probe = (m) => call(tkOf[m.key], 'aldine_project_structure', { project: mine[m.key] });
const saysConnect = (r) => { refused(r, SAYS_CONNECT); assert.ok(r.text.includes(`${SITE}/#/agent`), `没有给出去哪里连接：${r.text}`); };
const connected = async (m) => { const r = await probe(m); if (r.isError) saysConnect(r); return !r.isError; };
const stateOf = async (m) => { const r = await page(m, 'GET', ROUTES.state, { headers: SAME }); assert.equal(r.status, 200, `${ROUTES.state} 返回 ${r.status} ${r.text.slice(0, 200)}`); return JSON.parse(r.text).result; };
const noTokens = async (m, what = '') => { assert.equal(await connected(m), false, `${what} 竟然连上了`); assert.equal((await stateOf(m)).state, 'none', what); };

// ---------- 全库查找 ----------
const tables = (await q("select format('%I.%I', schemaname, tablename) t from pg_tables where schemaname not in ('pg_catalog','information_schema')")).map((x) => x.t);
const like = (words) => words.map((w) => w.replace(/[\\.*+?^${}()|[\]]/g, '\\$&')).join('|');
async function findIn(words) {
  const re = like(words), hit = [];
  for (const t of tables) { const [r] = await q(`select count(*)::int c from ${t} x where x::text ~ $1`, [re]); if (r.c) hit.push(t); }
  return hit;
}
// 加密后的密文（seal 的写法 v1.iv.ct），全库找：令牌存在哪里、删没删，审计表里留没留
async function sealed() {
  const out = new Set();
  for (const t of tables) for (const r of await q(`select distinct m[1] s from ${t} x, regexp_matches(x::text, 'v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]+', 'g') m`)) out.add(`${t} ${r.s}`);
  return out;
}
const added = async (before) => [...(await sealed())].filter((x) => !before.has(x)).map((x) => x.split(' ')[0]);

// ---------- 跑 ----------
let pass = 0, fail = 0, skip = 0;
const only = process.env.ALDINE_TEST_ONLY;
async function T(name, fn) {
  if (only && !name.includes(only) && !/^(清单|连接|准备)/.test(name)) { skip++; return; }
  let timer;
  try { await Promise.race([fn(), new Promise((_, no) => { timer = realTimeout(() => no(new Error('30 秒没有跑完')), 30_000); })]); pass++; }
  catch (e) { fail++; say(`FAIL ${name}\n     ${String(e?.message ?? e).split('\n').slice(0, 8).join('\n     ')}`); }
  finally { clearTimeout(timer); Object.assign(fake, { down: false, hang: null, rpc: 'sse', huge: 0, editing: null, compile: 'ok', refreshDelay: 0, accessTtl: 86400 }); }
}

// ==================== 一、工具清单 ====================
await T('清单：新工具都在，原有工具名不变，不并入的不在；没连接也照样列出，且不去问 Aldine', async () => {
  const i = mark(), tools = await list(rwA), names = tools.map((t) => t.name);
  assert.deepEqual(OLD_TOOLS.filter((x) => !names.includes(x)), [], '原有工具少了');
  assert.deepEqual(NEW_TOOLS.filter((x) => !names.includes(x)), [], '新工具少了');
  assert.deepEqual(NOT_MERGED.filter((x) => names.includes(x)), [], '不并入的出现了');
  assert.equal(new Set(names).size, names.length, '有重名');
  const props = (n) => Object.keys(tools.find((t) => t.name === n).inputSchema.properties);
  for (const [n, want] of [['aldine_read_file', ['project', 'branch', 'path']], ['aldine_edit_file', ['project', 'branch', 'path', 'edits', 'base_version', 'message', 'force']],
    ['aldine_write_file', ['project', 'path', 'content', 'base_version', 'message']], ['aldine_batch_write', ['project', 'files', 'message', 'force']], ['aldine_compile', ['project', 'branch', 'since']]])
    assert.deepEqual(want.filter((x) => !props(n).includes(x)), [], `${n} 的参数名`);
  assert.equal(since(i).length, 0, 'tools/list 不该请求 Aldine');
});

// ==================== 二、连接 Aldine（用丙） ====================
await T('连接：没连接过的，调用时说明去哪里连接，不碰 Aldine 的 /mcp', async () => {
  const i = mark(); saysConnect(await call(rwC, 'aldine_read_file', { project: 'projcccc', path: 'main.tex' })); assert.equal(fake.calls(null, i).length, 0); assert.equal((await stateOf(C)).state, 'none');
});
await T('连接：没登录正则的打不开连接入口，也读不到、断不开', async () => {
  const r = await page(null, 'GET', ROUTES.connect), loc = r.headers.get('location'); assert.ok(r.status >= 300 && r.status < 500, String(r.status)); assert.ok(!loc || !isAuthorize(new URL(loc, SITE).toString()));
  assert.equal((await page(null, 'GET', ROUTES.state)).status, 401); assert.equal((await page(null, 'POST', ROUTES.disconnect, { headers: SAME })).status, 401);
});
await T('连接：没有同意就没有令牌——只点了连接、还没同意的，正则拿不到令牌', async () => {
  const before = await sealed(), i = mark(), b = await begin(C), u = new URL(b.url);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256'); assert.match(u.searchParams.get('code_challenge') ?? '', /^[A-Za-z0-9_-]{43}$/); assert.ok((u.searchParams.get('state') ?? '').length >= 16, 'state 太短');
  assert.equal(new URL(u.searchParams.get('redirect_uri')).pathname, ROUTES.callback);
  await noTokens(C); assert.equal(fake.exchanges, 0); assert.equal(fake.liveTokens(C.aldine), 0);
  assert.equal(since(i).filter((r) => r.via === 'server' && [fake.paths.consent, fake.paths.tokens].includes(r.path)).length, 0, '正则替成员点了同意或建了令牌');
  assert.deepEqual((await added(before)).filter((t) => t.endsWith(TABLE)), []);
});
await T('连接：别的网站诱导已登录的成员打开连接入口，本人没在 Aldine 点同意就什么也不存', async () => {
  const r = await page(C, 'GET', ROUTES.connect, { headers: { referer: CROSS.referer, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } }), loc = r.headers.get('location');
  // 拦下也行，跳到授权页也行；跳的必须是 Aldine 的同意页，不能直接跳到回调
  if (loc && r.status < 400 && isAuthorize(new URL(loc, SITE).toString())) {
    const u = new URL(loc, SITE); for (const code of ['', 'x'.repeat(24)]) await page(C, 'GET', `${ROUTES.callback}?state=${encodeURIComponent(u.searchParams.get('state'))}&code=${code}&iss=${encodeURIComponent(fake.issuer)}`, { cookies: setCookies(r), headers: { 'sec-fetch-site': 'cross-site' } });
  }
  await noTokens(C); assert.equal(fake.exchanges, 0);
});
await T('连接：成员点了拒绝，不保存、仍未连接', async () => {
  const b = await begin(C), r = await back(C, await fake.consent(b.url, C.aldine, 'deny'), b.cookies);
  assert.ok(outcome(r) && outcome(r) !== 'ok', `回到 ${r.headers.get('location')}`); assert.equal(fake.exchanges, 0); await noTokens(C);
});
await T('连接：state 不对或没有的、iss 不对的被拒，不去换令牌', async () => {
  for (const [what, change] of [['state 不对', (s) => s.set('state', 'x'.repeat(32))], ['没有 state', (s) => s.delete('state')], ['iss 不对', (s) => s.set('iss', 'https://evil.example')], ['没有 iss', (s) => s.delete('iss')]]) {
    const b = await begin(C), to = new URL(await fake.consent(b.url, C.aldine)); change(to.searchParams);
    assert.notEqual(outcome(await back(C, to.toString(), b.cookies)), 'ok', what); assert.equal(fake.exchanges, 0, what); await noTokens(C, what); }
});
await T('连接：没成的只带回代号；从别的入口点的先回到对外地址，登录 Cookie 和回调都在那里', async () => {
  const b = await begin(C), to = new URL(await fake.consent(b.url, C.aldine)); to.searchParams.set('state', 'x'.repeat(32));
  assert.match(outcome(await back(C, to.toString(), b.cookies)), /^[a-z_]{2,20}$/);
  const r = await worker.fetch(new Request('https://inner.example/auth/aldine/connect', { redirect: 'manual' }), env);
  assert.equal(r.status, 302); assert.ok(r.headers.get('location').startsWith(`${SITE}${ROUTES.connect}`)); assert.equal(r.headers.get('set-cookie'), null);
});
await T('连接：丙发起的授权拿到乙的登录里用，两边都不存', async () => {
  const b = await begin(C), to = await fake.consent(b.url, C.aldine);
  assert.notEqual(outcome(await back(B, to, b.cookies)), 'ok'); await noTokens(B, '乙'); await noTokens(C, '丙');
});
await T('连接：授权回来的是别人的 Aldine 账号，拒绝并且不保存', async () => {
  const before = await sealed(), c = await connect(C, B);
  assert.notEqual(outcome(c.res), 'ok'); await noTokens(C); assert.deepEqual((await added(before)).filter((t) => t.endsWith(TABLE)), [], '库里多了密文');
  const i = mark(); saysConnect(await call(rwC, 'aldine_read_file', { project: 'projbbbb', path: 'main.tex' })); assert.equal(fake.calls(null, i).length, 0);
});
await T('连接：同意后连上，回到智能体接入页；浏览器再开一次同一个回调被拒，不影响已有的连接', async () => {
  const c = await connect(C); assert.equal(outcome(c.res), 'ok', `${c.res.status} ${c.res.headers.get('location') ?? c.res.text.slice(0, 200)}`); assert.match(c.res.headers.get('location'), /#\/agent$/);
  assert.equal(await connected(C), true); const s = await stateOf(C); assert.equal(s.state, 'active'); assert.ok(s.connected_at && s.expires_at);
  // 回调的应答应当清掉放 state 的 Cookie，浏览器再开就不带它了
  const cleared = (c.res.headers.getSetCookie?.() ?? []).filter((x) => /^[^=]+=;/.test(x) || /max-age=0/i.test(x)).map((x) => x.split('=')[0]);
  const n = fake.exchanges, r = await back(C, c.to, c.cookies.filter((x) => !cleared.includes(x.split('=')[0]))); assert.notEqual(outcome(r), 'ok');
  assert.equal(fake.exchanges, n, '重复的回调又换了令牌'); assert.equal(await connected(C), true);
});
await T('连接：带着旧 Cookie 重放同一个回调（两次几乎同时到、Cookie 还没清掉），state 只认一次，已有的连接不受影响', async () => {
  const c = await connect(C), i = mark(); assert.notEqual(outcome(await back(C, c.to, c.cookies)), 'ok');
  assert.equal(since(i).filter((r) => r.path === fake.paths.token).length, 0, '拿用过的授权码又去换：Aldine 会把这次授权的令牌全部作废'); assert.equal(await connected(C), true);
});
await T('连接：令牌过期自动刷新，两个并发请求只刷新一次，刷新后的存下来', async () => {
  fake.accessTtl = 1; await connect(C); await sleep(1100); Object.assign(fake, { accessTtl: 86400, refreshDelay: 150 });
  const n = fake.refreshes; for (const r of await Promise.all([probe(C), probe(C)])) good(r, '过期后的调用');
  assert.equal(fake.refreshes - n, 1, '刷新次数'); good(await probe(C)); assert.equal(fake.refreshes - n, 1, '刷新过的没有存下来');
});
await T('连接：写入时令牌过期，刷新后只写一次', async () => {
  fake.accessTtl = 1; await connect(C); await sleep(1100); fake.accessTtl = 86400;
  const n = fake.project('projcccc').commits.length; good(await call(rwC, 'aldine_write_file', { project: 'projcccc', path: 'fresh.tex', content: 'fresh' })); assert.equal(fake.project('projcccc').commits.length, n + 1);
});
await T('连接：在 Aldine 那边作废后，提示重新连接；重连后能用', async () => {
  await connect(C); fake.revokeAll(C.aldine); saysConnect(await probe(C)); assert.notEqual((await stateOf(C)).state, 'active');
  await connect(C); assert.equal(await connected(C), true); assert.equal((await stateOf(C)).state, 'active');
});
await T('连接：断开接口防跨站——别的网站发来的、说不清来源的都不办', async () => {
  await connect(C);
  for (const [what, headers] of [['别的网站', CROSS], ['别的网站的表单', { ...CROSS, 'content-type': 'application/x-www-form-urlencoded' }], ['没有来源', {}]]) {
    const r = await page(C, 'POST', ROUTES.disconnect, { headers, body: '' }); assert.ok(r.status >= 400, `${what}：${r.status}`); assert.equal(await connected(C), true, what); }
  assert.ok((await page(C, 'GET', ROUTES.disconnect, { headers: SAME })).status >= 400, 'GET 也能断开'); assert.equal(await connected(C), true);
});
await T('连接：断开后立即不能用，库里不留密文', async () => {
  await connect(C); const [c0] = await q(`select count(*)::int c from ${TABLE} x where x::text ~ 'v1\\.'`); assert.ok(c0.c >= 1, `${TABLE} 里没有找到密文（应按 seal 的写法加密）`);
  const r = await page(C, 'POST', ROUTES.disconnect, { headers: { ...SAME, 'content-type': 'application/json' }, body: '{}' }); assert.equal(r.status, 200, r.text.slice(0, 200));
  const i = mark(); await noTokens(C); assert.equal(fake.calls(null, i).length, 0);
  const [c1] = await q(`select count(*)::int c from ${TABLE} x where x::text ~ 'v1\\.'`); assert.equal(c1.c, c0.c - 1);
});
await T('连接：账号停用后令牌删除；待作废的由定时任务到 Aldine 作废后也删掉，别处（含审计）不留密文', async () => {
  await connect(C); assert.equal(fake.liveTokens(C.aldine) > 0, true); const row = async (t) => (await q(`select count(*)::int c from ${t} x where x::text like $1`, [`%${C.id}%`]))[0].c;
  assert.equal(await row(TABLE), 1); const cipher = [...(await sealed())].filter((x) => x.startsWith(`public.${TABLE} `)).map((x) => x.split(' ')[1]); assert.ok(cipher.length);
  await q('update app_user set active = false where id = $1', [C.id]); assert.equal(await row(TABLE), 0, '停用后还在');
  await worker.scheduled({}, env);
  assert.equal(fake.liveTokens(C.aldine), 0, '停用的人在 Aldine 那边的令牌还能用'); assert.equal(await row(REVOKE_QUEUE), 0, '作废以后还留着');
  assert.deepEqual(await findIn(cipher), [], '停用后密文还在');
});
// 往下的用例都要甲、乙已连接
await T('准备：甲、乙各自连接', async () => { for (const m of [A, B]) { await connect(m); assert.equal(await connected(m), true); } });

// ==================== 三、读写 ====================
await T('读：SSE 和 JSON 两种回法都认，一次调用只发一个 /mcp 请求，不先握手', async () => {
  for (const kind of ['sse', 'json']) {
    fake.rpc = kind; const i = mark(), d = good(await call(roA, 'aldine_read_file', P), kind);
    assert.equal(d.content, main); assert.ok(d.contentVersion && d.fileVersion && d.head);
    assert.deepEqual(since(i).filter((r) => r.path === '/mcp').map((r) => `${r.rpc} ${r.tool} ${r.auth}`), ['tools/call read_file bearer']);
  }
  assert.equal(good(await call(roA, 'aldine_read_file', { ...P, from_line: 3, to_line: 3 })).content, 'The opening paragraph stays here.');
  assert.deepEqual(good(await call(roA, 'aldine_project_structure', { project: 'projaaaa' })).files, ['main.tex']);
  for (const n of ['ping', 'wordcount', 'list_citations', 'list_labels', 'list_people']) good(await call(roA, `aldine_${n}`, n === 'ping' ? {} : { project: 'projaaaa' }), n);
});
await T('aldine_projects：并进 list_projects，照旧列出本人的项目', async () => {
  const d = good(await call(roA, 'aldine_projects')); assert.deepEqual(d.projects.map((p) => p.id).sort(), ['projaaaa', 'projview']); assert.ok(d.projects.every((p) => p.name && p.link), '原有的字段不变');
});
await T('写：edit_file 改一处，参数原样到 Aldine，记一条调用', async () => {
  const v = good(await call(rwA, 'aldine_read_file', P)).contentVersion, i = mark();
  const args = { ...P, edits: [{ quote: 'The opening paragraph', replacement: `The ${NEWTEXT} paragraph` }], base_version: v, message: 'Reword the opening' };
  assert.ok(good(await call(rwA, 'aldine_edit_file', args)).commit); assert.deepEqual(fake.calls('edit_file', i).map((c) => c.args), [args]); assert.ok(fake.file('projaaaa', 'main.tex').includes(NEWTEXT));
  const rows = await q("select ok from api_call where user_id = $1 and action like '%aldine_edit_file%'", [A.id]); assert.ok(rows.some((r) => r.ok), '没有调用记录');
});
await T('写：write_file 新建，commit、references_add、create_project 照常', async () => {
  good(await call(rwA, 'aldine_write_file', { project: 'projaaaa', path: 'sections/new.tex', content: `${NEWTEXT}\n` })); assert.equal(fake.file('projaaaa', 'sections/new.tex'), `${NEWTEXT}\n`);
  assert.equal(good(await call(rwA, 'aldine_commit', { project: 'projaaaa', message: 'Checkpoint' })).committed, false);
  assert.equal(good(await call(rwA, 'aldine_references_add', { project: 'projaaaa', query: '10.0000/fake' })).key, 'fake2026');
  assert.ok(good(await call(rwA, 'aldine_create_project', { name: '虚构新项目' })).id);
});
await T('写：batch_write 几个文件合成一次；有一处不行全部不写', async () => {
  const i = mark(), n = fake.project('projaaaa').commits.length;
  good(await call(rwA, 'aldine_batch_write', { project: 'projaaaa', message: 'Two files', files: [{ path: 'b1.tex', content: 'one' }, { path: 'b2.tex', content: 'two' }] }));
  assert.equal(fake.project('projaaaa').commits.length, n + 1); assert.equal(fake.calls(null, i).length, 1);
  const r = await call(rwA, 'aldine_batch_write', { project: 'projaaaa', message: 'Half bad', files: [{ path: 'b3.tex', content: 'x' }, { path: 'b1.tex', edits: [{ quote: 'no such words', replacement: '' }] }] });
  assert.equal(r.data?.error, 'stale_anchor', r.text); assert.equal(fake.file('projaaaa', 'b3.tex'), undefined);
});
await T('批注：写、列、回复、指派、改、采纳、解决', async () => {
  const pr = { project: 'projaaaa' }; good(await call(rwA, 'aldine_write_file', { ...pr, path: 'c.tex', content: 'A sentence to discuss.\n' }));
  const add = async () => good(await call(rwA, 'aldine_add_comment', { ...pr, path: 'c.tex', quote: 'A sentence to', body: 'why', suggestion: 'One sentence to' })).id;
  const id = await add(); good(await call(rwA, 'aldine_reply_comment', { ...pr, comment_id: id, body: 'because' })); good(await call(rwA, 'aldine_assign_comment', { ...pr, comment_id: id, to: 'me' })); good(await call(rwA, 'aldine_edit_comment', { ...pr, comment_id: id, body: 'why so' }));
  const [c] = good(await call(roA, 'aldine_list_comments', pr)).comments; assert.equal(c.body, 'why so'); assert.equal(c.assignee, A.name); assert.equal(c.replies.length, 1);
  good(await call(rwA, 'aldine_accept_suggestion', { ...pr, comment_id: id })); assert.match(fake.file('projaaaa', 'c.tex'), /^One sentence/);
  good(await call(rwA, 'aldine_write_file', { ...pr, path: 'c.tex', content: 'A sentence to discuss.\n' })); good(await call(rwA, 'aldine_resolve_comment', { ...pr, comment_id: await add() }));
  assert.equal(good(await call(roA, 'aldine_list_comments', pr)).comments.length, 0);
});

// ==================== 四、权限 ====================
await T('只读令牌：写工具一律被拒，没有任何请求发到 Aldine', async () => {
  const i = mark(), pr = { project: 'projaaaa' }, quote = { quote: 'Repeated sentence.', occurrence: 1 };
  for (const [n, a] of [['edit_file', { ...P, edits: [{ ...quote, replacement: 'x' }] }], ['write_file', { ...P, content: 'x' }], ['batch_write', { ...pr, message: 'm', files: [{ path: 'x.tex', content: 'x' }] }], ['commit', { ...pr, message: 'm' }],
    ['add_comment', { ...P, ...quote, body: 'x' }], ['reply_comment', { ...pr, comment_id: 'c1', body: 'x' }], ['resolve_comment', { ...pr, comment_id: 'c1' }], ['edit_comment', { ...pr, comment_id: 'c1', body: 'x' }], ['assign_comment', { ...pr, comment_id: 'c1', to: 'me' }],
    ['accept_suggestion', { ...pr, comment_id: 'c1' }], ['references_add', { ...pr, query: '10.0000/fake' }], ['create_project', { name: 'x' }]]) refused(await call(roA, `aldine_${n}`, a), /只读/, n);
  assert.equal(since(i).length, 0);
});
await T('专用令牌（邮件同步）：读写都被拒，没有请求发到 Aldine', async () => {
  const i = mark(); refused(await call(mailA, 'aldine_read_file', P)); refused(await call(mailA, 'aldine_write_file', { ...P, content: 'x' })); assert.equal(since(i).length, 0);
});
await T('没有权限的项目：看不到、改不了；只能看的改不了；不说出里面写了什么', async () => {
  const before = fake.file('projbbbb', 'main.tex'), n0 = fake.compiles;
  for (const [n, a] of [['read_file', { path: 'main.tex' }], ['project_structure', {}], ['list_comments', {}], ['write_file', { path: 'main.tex', content: 'x' }], ['compile', {}], ['compile', { since: Date.now() }], ['edit_file', { path: 'main.tex', edits: [{ quote: 'The opening paragraph', replacement: 'x' }] }]]) {
    const r = await call(rwA, `aldine_${n}`, { project: 'projbbbb', ...a }); refused(r, null, n); assert.ok(!r.text.includes(BODY_B)); }
  assert.equal(fake.file('projbbbb', 'main.tex'), before); assert.equal(fake.compiles, n0);
  good(await call(rwA, 'aldine_read_file', { project: 'projview', path: 'main.tex' })); refused(await call(rwA, 'aldine_write_file', { project: 'projview', path: 'main.tex', content: 'x' })); assert.equal(fake.file('projview', 'main.tex'), main);
});
await T('两个成员同时调用，会话不串', async () => {
  const i = mark(); for (const r of await Promise.all(Array.from({ length: 6 }, (_, k) => probe(k % 2 ? B : A)))) good(r);
  const cs = fake.calls('project_structure', i); assert.equal(cs.length, 6); for (const c of cs) assert.equal(c.user, c.args.project === 'projaaaa' ? A.aldine : B.aldine);
  refused(await call(rwB, 'aldine_read_file', P)); refused(await call(rwA, 'aldine_read_file', { project: 'projbbbb', path: 'main.tex' }));
});

// ==================== 五、错误和故障 ====================
await T('四种结构化错误原样传回：stale_anchor、ambiguous_anchor、user_editing、version_conflict', async () => {
  const file = { project: 'projaaaa', path: 'err.tex' }, one = [{ quote: 'Repeated sentence.', occurrence: 1, replacement: 'x' }];
  const v = good(await call(rwA, 'aldine_project_structure', { project: 'projaaaa' })).contentVersion; good(await call(rwA, 'aldine_write_file', { ...file, content: 'Repeated sentence.\nRepeated sentence.\n' }));
  const same = async (code, args) => { const r = await call(rwA, 'aldine_edit_file', { ...file, ...args }); assert.equal(r.data?.error, code, r.text); assert.deepEqual(r.data, JSON.parse(JSON.stringify(fake.lastResult)), `${code} 与 Aldine 给的不一样`); };
  const before = fake.file('projaaaa', 'err.tex');
  const [{ c: n0 }] = await q("select count(*)::int c from api_call where user_id = $1 and action like 'aldine_edit_file%' and not ok", [A.id]);
  await same('stale_anchor', { edits: [{ quote: 'words that are not there', replacement: 'x' }] }); await same('ambiguous_anchor', { edits: [{ quote: 'Repeated sentence.', replacement: 'x' }] }); await same('version_conflict', { base_version: v, edits: one });
  fake.editing = { ...file, editors: ['虚构乙'] }; await same('user_editing', { edits: one }); assert.equal(fake.file('projaaaa', 'err.tex'), before);
  const bad = await q("select error from api_call where user_id = $1 and action like 'aldine_edit_file%' and not ok order by at desc, id desc", [A.id]);
  assert.equal(bad.length - n0, 4, '没改成的要记成没办成'); assert.deepEqual(bad.slice(0, 4).map((x) => x.error).sort(), ['ambiguous_anchor', 'stale_anchor', 'user_editing', 'version_conflict']);
});
await T('Aldine 不通：正则自己的工具和 tools/list 照常，Aldine 工具说明原因，恢复后能用', async () => {
  fake.down = true; assert.ok((await list(rwA)).some((t) => t.name === 'aldine_read_file')); assert.equal(good(await call(rwA, 'whoami')).name, A.name); good(await call(rwA, 'list_views', { keyword: 'project' }));
  const r = await shorten(() => call(rwA, 'aldine_read_file', P)); refused(r, /Aldine/); assert.doesNotMatch(r.text, /fetch failed/); assert.doesNotMatch(r.text, SAYS_CONNECT, '不通不等于没连接');
  fake.down = false; good(await call(rwA, 'aldine_read_file', P), '恢复后');
});
await T('写入超时：不自动重试，如实说明结果不明（没写进去的、写进去了没回话的都一样说）', async () => {
  for (const [tool, when, args] of [['write_file', 'before', { path: 'slow1.tex', content: NEWTEXT }], ['write_file', 'after', { path: 'slow2.tex', content: NEWTEXT }], ['batch_write', 'after', { message: 'm', files: [{ path: 'slow3.tex', content: NEWTEXT }] }]]) {
    fake.hang = { tool, when }; const i = mark(), r = await shorten(() => call(rwA, `aldine_${tool}`, { project: 'projaaaa', ...args })); fake.hang = null;
    refused(r, SAYS_UNKNOWN, `${tool} ${when}`); await sleep(50); assert.equal(fake.calls(tool, i).length, 1, '重试了'); }
  assert.equal(fake.file('projaaaa', 'slow1.tex'), undefined); assert.equal(fake.file('projaaaa', 'slow2.tex'), NEWTEXT);
});
await T('读取超时：说明 Aldine 没有响应', async () => { fake.hang = { tool: 'read_file', when: 'before' }; refused(await shorten(() => call(rwA, 'aldine_read_file', P)), /Aldine/); });

// ==================== 六、编译 ====================
await T('编译：当场编完的直接给结果', async () => { const n = fake.compiles, d = good(await call(rwA, 'aldine_compile', { project: 'projaaaa' })); assert.notEqual(d.status, 'compiling'); assert.match(d.pdfUrl, /sig=/); assert.equal(fake.compiles, n + 1); });
await T('编译：没编完返回 compiling 和 since，带 since 续调不重复触发，编完给 PDF 链接', async () => {
  fake.compile = 'slow'; const n = fake.compiles, a = { project: 'projaaaa' }, i = mark(), d1 = good(await shorten(() => call(rwA, 'aldine_compile', a))); assert.equal(d1.status, 'compiling'); assert.equal(typeof d1.since, 'number');
  for (let k = 0; k < 2; k++) { const d = good(await shorten(() => call(rwA, 'aldine_compile', { ...a, since: d1.since }))); assert.equal(d.status, 'compiling'); assert.equal(d.since, d1.since, 'since 变了'); }
  fake.finishCompile('projaaaa'); const d3 = good(await call(rwA, 'aldine_compile', { ...a, since: d1.since })); assert.notEqual(d3.status, 'compiling'); assert.match(d3.pdfUrl, /sig=/); assert.equal(d3.pages, 3);
  assert.equal(fake.compiles, n + 1, '编译触发了不止一次'); assert.equal(fake.calls('compile', i).length, 1, '续调又发了 compile');
});
await T('编译：编出错的，续调时把错误带回来', async () => {
  fake.compile = 'slow'; const d = good(await shorten(() => call(rwA, 'aldine_compile', { project: 'projaaaa' }))); fake.compile = 'fail'; fake.finishCompile('projaaaa');
  const r = await call(rwA, 'aldine_compile', { project: 'projaaaa', since: d.since }); assert.match(r.text, /Undefined control sequence/); assert.match(r.text, /main\.tex/);
});

// ==================== 七、上限、停用、总开关 ====================
await T('请求超限被拒，不发到 Aldine；返回超限不带回来', async () => {
  const i = mark(); refused(await call(rwA, 'aldine_write_file', { project: 'projaaaa', path: 'big.tex', content: 'y'.repeat(3 * 1024 * 1024) })); assert.equal(fake.calls(null, i).length + since(i).filter((r) => r.path === '/mcp').length, 0); assert.equal(fake.file('projaaaa', 'big.tex'), undefined);
  fake.huge = 12 * 1024 * 1024; const r = await call(rwA, 'aldine_read_file', P); assert.ok(r.text.length < 10_000, `带回了 ${r.text.length} 字`); refused(r);
});
await T('令牌停用后，同一个令牌（已复用的会话）立即失效', async () => {
  const t = await token(A); good(await call(t, 'aldine_read_file', P)); good(await call(t, 'call_action', { action: 'revoke_api_token', args: { id: t.id } }));
  const i = mark(), r = await call(t, 'aldine_read_file', P); assert.equal(r.status, 401); assert.equal(since(i).length, 0); good(await call(rwA, 'aldine_read_file', P), '本人的另一个令牌不受影响');
});
await T('写工具每次到库里核对令牌：停用、到期、改成只读的当即不能写', async () => {
  for (const [what, sql] of [['停用', 'update api_token set revoked_at = now() where id = $1'], ['到期', "update api_token set expires_at = now() - interval '1 minute' where id = $1"], ['改成只读', 'update api_token set can_write = false where id = $1']]) {
    const t = await token(A); good(await call(t, 'aldine_commit', { project: 'projaaaa', message: 'm' }), what); await q(sql, [t.id]);
    const i = mark(); refused(await call(t, 'aldine_write_file', { ...P, content: 'x' }), null, what); assert.equal(since(i).length, 0, what); }
});
await T('总开关关掉：新工具不列出，调用说明原因，原有工具照常；打开后恢复', async () => {
  const set = async (value) => good(await call(rwDir, 'call_action', { action: 'set_rule_param', args: { key: SWITCH, value } }), `设 ${SWITCH}`);
  await set(false);
  try {
    const names = (await list(rwA)).map((t) => t.name); assert.deepEqual(NEW_TOOLS.filter((x) => names.includes(x)), []); assert.deepEqual(OLD_TOOLS.filter((x) => !names.includes(x)), []);
    const i = mark(); refused(await call(rwA, 'aldine_read_file', P), SAYS_OFF); assert.equal(since(i).length, 0); good(await call(rwA, 'aldine_projects'));
  } finally { await set(true); }
  assert.ok((await list(rwA)).some((t) => t.name === 'aldine_read_file')); good(await call(rwA, 'aldine_read_file', P));
});

// ==================== 八、不泄漏（查以上全部用例留下的） ====================
const secrets = () => fake.secrets().filter((x) => !x.startsWith('code_'));
await T('Cookie、令牌不出现在任何返回、响应头、日志里', async () => {
  assert.ok(fake.exchanges > 0, '没有连接成功过，这一项等于没查');
  const re = new RegExp(like([...secrets(), rwA.t, roA.t, rwB.t, rwC.t]));
  for (const r of replies) assert.ok(!re.test(r.text) && !re.test(r.headers), `${r.label} 的返回里有令牌或 Cookie`);
  const leak = logs.find((l) => re.test(l)); assert.ok(!leak, `日志里有令牌或 Cookie：${leak?.replace(new RegExp(re, 'g'), '***').slice(0, 200)}`);
});
await T('稿件正文只在读文件的返回里；日志、数据库（含调用记录）都没有', async () => {
  assert.ok(replies.some((r) => r.label === 'aldine_read_file' && r.text.includes(BODY)), '没有读到过正文，这一项等于没查');
  const words = [BODY, NEWTEXT, BODY_B], re = new RegExp(like(words));
  for (const r of replies) if (r.label !== 'aldine_read_file') assert.ok(!re.test(r.text), `${r.label} 的返回里有稿件正文`);
  assert.ok(!logs.some((l) => re.test(l)), '日志里有稿件正文'); assert.deepEqual(await findIn(words), [], '库里有稿件正文');
});
await T('库里没有明文令牌；接口视图里连密文也没有，接口角色直接读不到存令牌的表', async () => {
  assert.ok(fake.exchanges > 0, '没有连接成功过，这一项等于没查');
  assert.deepEqual(await findIn([...secrets(), ...secrets().map((s) => Buffer.from(s).toString('base64url'))]), [], '有明文');
  const re = like([...secrets(), ...[...(await sealed())].map((x) => x.split(' ')[1])]), views = (await q("select viewname v from pg_views where schemaname = 'api'")).map((x) => x.v);
  for (const m of [A, B, DIR]) await wire.admin(async (d) => {
    await d.query("select set_config('app.uid', $1, false)", [m.id]); await d.exec('set role app_api');
    try {
      for (const v of views) { const c = await d.query(`select count(*)::int c from api."${v}" x where x::text ~ $1`, [re]).then((r) => r.rows[0].c, () => 0); assert.equal(c, 0, `${m.name} 在 api.${v} 里看得到令牌`); }
      assert.equal(await d.query(`select count(*)::int c from public.${TABLE}`).then((r) => r.rows[0].c, () => 0), 0, `${m.name} 直接读得到 ${TABLE}`);
    } finally { await d.exec('reset role'); await d.query("select set_config('app.uid', '', false)"); }
  });
});
await T('自始至终：正则没有替成员同意授权或建令牌，/mcp 没有收到登录 Cookie', async () => {
  assert.deepEqual(fake.requests.filter((r) => r.via === 'server' && ([fake.paths.consent, fake.paths.tokens].includes(r.path) || (r.path === fake.paths.mcp && r.auth !== 'bearer'))).map((r) => `${r.method} ${r.path} ${r.auth}`), []);
});

say(`aldine-in-mcp：通过 ${pass}，失败 ${fail}${skip ? `，跳过 ${skip}` : ''}${outside.length ? `；被拦下的外网请求：${[...new Set(outside)].join('、')}` : ''}`);
if (process.env.ALDINE_TEST_LOGS) for (const l of logs) say('  log:', l.slice(0, 400));
wire.close();
process.exit(fail ? 1 : 0);
