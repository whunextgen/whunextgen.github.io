// 0807：研究单元的 key 由正则自己对账。数据库是内存里的 PGlite（应用全部迁移），走 Worker 的公开入口和 apiSync；
// 平台是假的（只在内存里），不出网。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { serveWire } from './fixtures/pglite-wire.mjs';

const W = await import('../worker/src/index.ts'), S = await import('../worker/src/api-sync.ts');
const worker = W.default, SITE = W.DEFAULT_SITE, SECRET = 'fake-session-secret', VAULT = 'fake-vault-key', HOST = 'https://www.greatrouter.com';
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; }, eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }, like = (a, re, m) => { assert.match(String(a), re, m); n++; };
const logs = [], say = console.log.bind(console);
for (const k of ['log', 'info', 'warn', 'error', 'debug']) console[k] = (...a) => logs.push(a.map((x) => (x instanceof Error ? `${x.stack} ${JSON.stringify(x)}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' '));

// ---------- 假平台 ----------
const gr = { keys: [], writes: [], calls: [], ops: new Map(), refresh: 'ref0000000', access: 'acc0000000', i: 0, secrets: [], revoked: [], balance: 12_345_678, down: null, slow: 0, dead: false, lastVerifier: null };
const res = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const rotate = () => { gr.i++; gr.access = `accFAKEFAKE${gr.i}`; gr.refresh = `refFAKEFAKE${gr.i}`; gr.secrets.push(gr.access, gr.refresh); return { access_token: gr.access, refresh_token: gr.refresh, expires_in: 3600 }; };
async function platform(url, init = {}) {
  const u = new URL(url), m = init.method ?? 'GET', p = u.pathname, tag = `${m} ${p}`;
  assert.equal(u.origin, HOST, '只连平台'); gr.calls.push(tag);
  if (gr.down?.(tag)) throw new TypeError('fetch failed');
  if (p === '/api/mcp/oauth/register') { gr.reg = JSON.parse(init.body); return res({ client_id: 'client-1' }, 201); }
  if (p === '/api/mcp/oauth/token') {
    const b = new URLSearchParams(init.body);
    if (gr.slow) await new Promise((r) => setTimeout(r, gr.slow));
    if (b.get('grant_type') === 'authorization_code') { gr.lastVerifier = b.get('code_verifier'); return b.get('code') === 'good' ? res(rotate()) : res({ error: 'invalid_grant' }, 400); }
    if (gr.dead || b.get('refresh_token') !== gr.refresh) return res({ error: 'invalid_grant' }, 400);
    return res(rotate());
  }
  if (p === '/api/mcp/oauth/revoke') { gr.revoked.push(new URLSearchParams(init.body).get('token')); return res({}); }
  if (init.headers?.authorization !== `Bearer ${gr.access}`) return res({ error: 'unauthorized' }, 401);
  if (m !== 'GET') gr.writes.push(tag);
  if (tag === 'GET /api/v1/keys') return res({ keys: gr.keys.map(({ full, ...k }) => k) });
  if (tag === 'GET /api/v1/balance') return res({ balance_milli_cents: gr.balance });
  if (tag === 'POST /api/v1/keys') {
    const b = JSON.parse(init.body); assert.match(b.operation_id, /^[A-Za-z0-9_-]{16,80}$/);
    if (gr.refuse) return res({ error: { message: `no such plan sk-${'z'.repeat(30)}` } }, 422);
    let k = gr.ops.get(b.operation_id);
    if (!k) {
      const full = `sk-FAKEFAKEFAKEFAKE${String(gr.keys.length + 1).padStart(4, '0')}`; gr.secrets.push(full);
      k = { id: `gk${gr.keys.length + 1}`, name: b.name, key_tail: full.slice(-4), max_cost_milli_cents: b.max_cost_dollars * 100_000, total_cost_milli_cents: 0, budget_period: 'lifetime', full };
      gr.keys.push(k); gr.ops.set(b.operation_id, k);
    }
    if (gr.lose) { gr.lose = false; throw new TypeError('reset'); }
    return res({ id: k.id, api_key: k.full }, 201);
  }
  const put = tag.match(/^PUT \/api\/v1\/keys\/([^/]+)\/limit$/);
  if (put) { const b = JSON.parse(init.body); assert.equal(b.budget_period, 'lifetime'); gr.keys.find((k) => k.id === put[1]).max_cost_milli_cents = Math.round(b.max_cost_dollars * 100_000); return res({ ok: true }); }
  return res({}, 404);
}
globalThis.fetch = (u, i) => platform(typeof u === 'string' ? u : u.url, i);
const limit = (id) => gr.keys.find((k) => k.id === id)?.max_cost_milli_cents / 100_000;

// ---------- 库、人、令牌 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'));
const wire = await serveWire(db);
const q = (sql, p = []) => wire.admin(async (d) => (await d.query(sql, p)).rows), one = async (sql, p) => (await q(sql, p))[0];
const env = { PG_POOL_URL: wire.url, PG_POOL_MAX: '6', SESSION_SECRET: SECRET, VAULT_KEY: VAULT, FEISHU_APP_ID: '', FEISHU_APP_SECRET: '' };
const user = async (key, name, { role = 'member', rbac } = {}) => {
  const { id } = await one('insert into app_user(name, role, email, feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, `${key}@example.com`, `test_${key}`]);
  if (rbac) await q("insert into rbac_grant(user_id, role_id, from_date) select $1, id, '2026-01-01' from rbac_role where code = $2", [id, rbac]);
  await q("insert into person(name, user_id, status) values($1,$2,'active')", [name, id]);
  return { id, name };
};
const dir = await user('dir', '虚构主任', { role: 'director' }), fin = await user('fin', '虚构财务', { role: 'finance' }), staff = await user('staff', '虚构资源岗', { rbac: 'resource_admin' }),
  owner = await user('own', '虚构负责人'), mem = await user('mem', '虚构成员');
const token = async (m) => { const t = W.newToken(), h = await W.sha256hex(t); await wire.admin(async (d) => {
  await d.query("select set_config('app.uid', $1, false)", [m.id]); await d.query("select create_api_token('测试', $1, $2, true, 30)", [h, t.slice(-4)]); await d.query("select set_config('app.uid', '', false)"); }); return t; };
const session = async (m) => { const u = await one('select session_version v from app_user where id = $1', [m.id]); return `fp_session=${await W.sign(SECRET, 'uid', W.sessionValue(m.id, u.v), 3600)}`; };
const replies = [];
const web = async (m, method, path, { body, cookies = [], headers = {} } = {}) => {
  const r = await worker.fetch(new Request(new URL(path, SITE), { method, redirect: 'manual', body: body && JSON.stringify(body),
    headers: { origin: SITE, 'content-type': 'application/json', ...(m ? { cookie: [await session(m), ...cookies].join('; ') } : {}), ...headers } }), env, { waitUntil: () => {} });
  const text = await r.text(); replies.push(text + JSON.stringify([...r.headers])); let json = null; try { json = JSON.parse(text); } catch { /* 跳转 */ }
  return { status: r.status, json, text, loc: r.headers.get('location'), cookies: (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]) };
};
const rpc = (m, fn, body) => web(m, 'POST', `/api/rpc/${fn}`, { body });
const view = async (m) => (await web(m, 'GET', '/api/v/api_sync')).json;
let rid = 0;
const mcp = async (t, name, args) => { const r = await worker.fetch(new Request(`${SITE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } }) }), env, { waitUntil: () => {} }); const x = await r.text(); replies.push(x); return x; };

await q("insert into coin_quarter(q_start,total,rate,api_rate,gpu_price) values ('2026-11-01',1000,1,1,1)");
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-Z','虚构课题',$1,'big',true,false,'project') returning id", [owner.id])).id;
const plat = (await one("insert into resource(kind,name,unit,unit_key,active) values('api','虚构接口平台','美元',true,true) returning id")).id;
const unit = async (code, quota = 0) => { const { id } = await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$2,$3,'paper',$4,true,false,'project') returning id", [code, `虚构单元 ${code}`, owner.id, topic]);
  if (quota) await grant(id, quota); return id; };
const grant = (id, quota) => q("insert into api_grant(project_id, resource_id, quota, coins, bought_by, q_start, rate, fx_rate) values($1,$2,$3,1,$4,'2026-11-01',1,1)", [id, plat, quota, dir.id]);
const op = (id, kind) => one('select * from unit_key_op where project_id = $1 and op = $2 order by created_at desc limit 1', [id, kind]);
const ext = async (id) => (await one('select key_id from unit_key_ext where project_id = $1', [id]))?.key_id ?? null;
const open = async (id, kind, by = null) => (await one('insert into unit_key_op(project_id, op, created_by) values($1,$2,$3) returning id', [id, kind, by])).id;
const due = () => q("update api_sync_try set next_at = now() - interval '1 minute'").then(() => q("update api_sync_create set next_at = now() - interval '1 minute' where next_at is not null"));
const round = (more = {}) => S.apiSync({ ...W.apiDeps(env), fetch: platform, sleep: async () => {}, ...more });
const state = () => one('select * from api_sync_state'), item = async (id) => (await state()).items.find((x) => x.project_id === id);

// ---------- 一、没连接、没打开：什么都不做 ----------
eq((await state()).mode, 'off', '缺省是关');
const a = await unit('DEMO-Z-1', 20); await open(a, 'create');
eq(await round(), 'off'); eq(gr.calls, [], '关着时不连平台');
ok(!(await q("select 1 from due_job where kind = 'apiSync'")).length, '关着时有单子也不叫醒');
eq(await view(mem), [], '成员看不到');
eq((await view(staff)).length, 1, '有保存和更换密钥权限的能看'); eq((await view(staff))[0].can_act, false); eq((await view(dir))[0].can_act, true);
for (const m of [mem, fin, staff]) {
  ok((await rpc(m, 'set_api_sync_mode', { mode: 'shadow' })).status >= 400, `${m.name}不能改方式`);
  ok((await rpc(m, 'bind_unit_key', { project: a, key_id: 'x' })).status >= 400, `${m.name}不能指定 key`);
  eq((await web(m, 'GET', '/auth/greatrouter/connect')).status, 403, `${m.name}不能连接`);
  ok((await web(m, 'POST', '/api/greatrouter/disconnect')).status >= 400, `${m.name}不能断开`);
}
const tDir = await token(dir), tBot = await token(staff);
like(await mcp(tDir, 'call_action', { action: 'set_api_sync_mode', args: { mode: 'shadow' } }), /error|不能|网页|本人/, '中心负责人的令牌也改不了方式'); eq((await state()).mode, 'off');
like((await rpc(dir, 'set_api_sync_mode', { mode: 'shadow' })).text, /先连接 GreatRouter/, '没连接不能试看');
like((await web(null, 'GET', '/auth/greatrouter/connect')).loc, /feishu\/login/, '没登录的先登录');

// ---------- 二、连接 ----------
const begin = async () => { const r = await web(dir, 'GET', '/auth/greatrouter/connect'); return { u: new URL(r.loc), cookies: r.cookies }; };
const back = (b, qs, m = dir) => web(m, 'GET', `/auth/greatrouter/callback?${new URLSearchParams(qs)}`, { cookies: b.cookies });
let b = await begin();
eq(b.u.origin + b.u.pathname, `${HOST}/api/mcp/oauth/authorize`); eq(b.u.searchParams.get('redirect_uri'), `${SITE}/auth/greatrouter/callback`); eq(b.u.searchParams.get('code_challenge_method'), 'S256');
eq(b.u.searchParams.get('resource'), `${HOST}/api/mcp`); eq(gr.reg.token_endpoint_auth_method, 'none');
const st = b.u.searchParams.get('state');
like((await back(b, { code: 'good', state: 'other' })).loc, /gr=state/, 'state 不对不换令牌');
like((await back({ cookies: [] }, { code: 'good', state: st })).loc, /gr=state/, '没有发起时的 Cookie 不换');
like((await back(b, { error: 'access_denied', state: st })).loc, /gr=denied/);
like((await back(b, { code: 'good', state: st, iss: 'https://evil.example' })).loc, /gr=issuer/);
ok(!gr.calls.includes('POST /api/mcp/oauth/token'), '以上都没有去换令牌');
like((await back(b, { code: 'good', state: st })).loc, /\/resource\/api\?gr=ok$/, '连上');
eq(S.GR_TTL, 600);
eq(b.u.searchParams.get('code_challenge'), Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(gr.lastVerifier))).toString('base64url'), 'PKCE 原文与挑战对得上');
like((await back(b, { code: 'good', state: st })).loc, /gr=used/, '同一次连接不能用两回');
const conn = await one('select * from api_sync_conn');
ok(conn.access_cipher.startsWith('v1.') && conn.refresh_cipher.startsWith('v1.'), '令牌存的是密文');
const v0 = (await view(dir))[0]; eq([v0.state, v0.connected_by_name], ['active', '虚构主任']);
ok(!/cipher|client_id/.test(Object.keys(v0).join()), '视图里没有令牌一类的列');
await assert.rejects(wire.admin(async (d) => { await d.exec('set role app_api'); try { await d.query('select * from api_sync_conn'); } finally { await d.exec('reset role'); } }), /permission denied/); n++;

// ---------- 三、试看：只读平台 ----------
const bUnit = await unit('DEMO-Z-2', 30), c = await unit('DEMO-Z-3', 10), e = await unit('DEMO-Z-4', 10);
const sec = (id, hint) => q("insert into secret(owner_kind, owner_id, cipher, hint) values('unit', $1, 'v1.x.y', $2)", [id, hint]);
const pkey = (id, name, tail, lim, more = {}) => gr.keys.push({ id, name, key_tail: tail, max_cost_milli_cents: lim === null ? null : lim * 100_000, total_cost_milli_cents: 100_000, budget_period: 'lifetime', ...more });
await sec(bUnit, 'sk-…bbbb'); await sec(c, 'sk-…cccc'); await sec(e, 'sk-…eeee');
pkey('kb', 'unit-DEMO-Z-2', 'bbbb', 5); pkey('kc', 'unit-DEMO-Z-3', 'cccc', 40); pkey('ke', 'legacy', 'zzzz', 10);
await q('delete from sync_heartbeat');
eq((await rpc(dir, 'set_api_sync_mode', { mode: 'shadow' })).status, 200);
ok((await q("select 1 from due_job where kind = 'apiSync'")).length === 1, '改成试看就叫醒');
await round(); let s = await state();
eq(gr.writes, [], '试看不写平台');
eq([s.last_ok, s.last_mode, s.shadow_open], [true, 'shadow', 2], '高于额度的、认不出的算对不上；会自动办的不算');
eq(['create', 'raise', 'higher', 'unmatched'], [(await item(a)).kind, (await item(bUnit)).kind, (await item(c)).kind, (await item(e)).kind]);
eq(s.keys.map((k) => k.id), ['ke'], '没有归属的 key 列出来');
eq((await op(a, 'create')).status, 'open', '试看不办结单子'); eq(await ext(bUnit), null, '试看不存编号');
eq((await one('select balance from resource where id = $1', [plat])).balance, null, '试看不写余额'); eq((await q("select 1 from sync_heartbeat where name = 'apikey'")).length, 0, '试看不报心跳');
ok(!(await mcp(tBot, 'call_action', { action: 'set_unit_key_id', args: { project: e, key_id: 'tmp' } })).includes('自己对账'), '试看时外部程序照常'); await q('delete from unit_key_ext where project_id = $1', [e]);

// ---------- 四、打开：要先理清或确认 ----------
like((await rpc(dir, 'set_api_sync_mode', { mode: 'on' })).text, /还有 2 个研究单元对不上/);
like((await rpc(dir, 'bind_unit_key', { project: e, key_id: 'kb9' })).text, /平台上没有这把 key/);
eq((await rpc(dir, 'bind_unit_key', { project: e, key_id: 'ke' })).status, 200, '指定是哪一把'); eq(await ext(e), 'ke');
await q("update api_sync_state set shadow_at = now() - interval '25 hours', shadow_open = 0");
like((await rpc(dir, 'set_api_sync_mode', { mode: 'on' })).text, /24 小时/);
eq((await rpc(dir, 'set_api_sync_mode', { mode: 'on', confirm: true })).status, 200);

// 外部程序的回写一律不收，网页照常
for (const [action, args] of [['set_unit_key_id', { project: bUnit, key_id: 'zz' }], ['finish_unit_key_op', { id: (await op(a, 'create')).id, ok: true }]]) like(await mcp(tBot, 'call_action', { action, args }), /自己对账/, `${action} 不收`);
like(await mcp(tBot, 'set_unit_key', { project: bUnit, key: 'sk-OUTSIDEOUTSIDE1111', key_id: 'zz' }), /自己对账/, 'set_unit_key 不收');
eq((await op(a, 'create')).status, 'open'); eq(await ext(bUnit), null);
eq((await rpc(staff, 'set_unit_key_id', { project: bUnit, key_id: 'kb' })).status, 200, '网页上照常能登记'); await q('delete from unit_key_ext where project_id = $1', [bUnit]);

// ---------- 五、打开后的一轮（经定时入口） ----------
await worker.scheduled({}, env); s = await state();
eq([s.last_ok, s.last_mode], [true, 'on'], s.last_result);
const made = gr.keys.find((k) => k.name === 'unit-DEMO-Z-1'), stored = await one("select * from secret where owner_kind = 'unit' and owner_id = $1", [a]);
ok(made && limit(made.id) === 20, '按额度建好 key'); eq(await ext(a), made.id, '编号存下');
eq(await W.unseal(VAULT, `unit:${a}`, stored.cipher), made.full, '存的是加密后的 key，取用的口令解得开');
eq((await op(a, 'create')).status, 'done'); eq((await q('select 1 from api_sync_create')).length, 0, '占位清掉');
eq(limit('kb'), 30, '低于额度的自动调高'); eq(await ext(bUnit), 'kb', '按尾号认出来的存下编号');
eq(limit('kc'), 40, '高于额度的不自动调低'); eq((await item(c)).kind, 'higher'); eq(s.items.length, 1, '其余都对得上');
const bal = await one('select balance::float8 b, balance_on = app_today() today from resource where id = $1', [plat]); eq([bal.b, bal.today], [123.46, true], '余额折成美元写进资源');
eq((await q("select 1 from sync_heartbeat where name = 'apikey'")).length, 1, '报心跳');
const w0 = gr.writes.length, c0 = gr.calls.filter((x) => x.includes('balance')).length;
await round(); eq(gr.writes.length, w0, '再跑一轮没有多余的写'); eq(gr.calls.filter((x) => x.includes('balance')).length, c0, '余额一天一次');
eq((await Promise.all([round(), round()])).filter((x) => x === 'busy').length, 1, '两轮不会同时跑'); await q("delete from due_job where kind = 'apiSync'");
const idle = gr.calls.length; await worker.scheduled({}, env); eq(gr.calls.length, idle, '没叫醒的时候不连平台');
await q("update api_sync_state set last_ok_at = now() - interval '9 days'"); eq((await one('select api_sync_tick() r')).r, 0, '没有单子就不连平台，隔多久都一样');
await worker.scheduled({}, env); eq(gr.calls.length, idle, '平时不连平台');
ok((await rpc(staff, 'check_api_sync', {})).status >= 400, '资源岗不能点核对'); like(await mcp(tDir, 'call_action', { action: 'check_api_sync', args: {} }), /网页/, '令牌不能点核对');
eq((await rpc(dir, 'check_api_sync', {})).status, 200); await worker.scheduled({}, env); ok(gr.calls.length > idle, '点了就核对一遍'); eq(gr.writes.length, w0, '没有单子，只读不写');

// ---------- 六、调上限：自动只往上，往下要有人点 ----------
await open(c, 'quota'); await round(); eq(limit('kc'), 40, '自动登记的单子不往下调'); eq((await op(c, 'quota')).status, 'done'); like((await op(c, 'quota')).result, /没有自动调低/);
like(await mcp(tBot, 'call_action', { action: 'request_unit_key_op', args: { project: c, op: 'quota' } }), /网页/, '令牌不能点调低');
const byStaff = await rpc(staff, 'request_unit_key_op', { project: c, op: 'quota' }); ok(byStaff.status >= 400 && /中心负责人/.test(JSON.stringify(byStaff.body ?? byStaff)), '资源岗不能点调低');
eq((await rpc(dir, 'request_unit_key_op', { project: c, op: 'quota' })).status, 200); await round();
eq(limit('kc'), 10, '有人点了才往下调'); eq((await op(c, 'quota')).status, 'done'); eq((await state()).items, []);
await grant(c, 5); await open(c, 'quota'); await round(); eq(limit('kc'), 15, '又换了额度的调到累计额度');

// ---------- 七、没连上：留着再试，5 次为止 ----------
await grant(c, 5); await open(c, 'quota'); gr.down = (x) => x.startsWith('PUT');
await round(); eq((await op(c, 'quota')).status, 'open', '一次没连上不算失败'); eq((await state()).last_ok, false);
const puts = () => gr.calls.filter((x) => x.startsWith('PUT')).length; let p0 = puts();
await round(); eq(puts(), p0, '没到再试的时候不试');
for (let i = 2; i <= 4; i++) { await due(); await round(); eq((await op(c, 'quota')).status, 'open', `第 ${i} 次`); }
eq(puts() - p0, 3, '写不当场重试，一轮一次');
await due(); await round(); eq((await op(c, 'quota')).status, 'failed', '第 5 次记失败'); like((await op(c, 'quota')).result, /连不上平台/);
gr.down = null; await round(); eq(limit('kc'), 20, '定时核对补上');
// 列表都读不到的，一样计次
const f = await unit('DEMO-Z-5', 8); await open(f, 'create'); gr.down = (x) => x === 'GET /api/v1/keys'; const g0 = gr.calls.length;
await round(); eq(gr.calls.slice(g0).filter((x) => x === 'GET /api/v1/keys').length, 3, '读可以当场再试两次'); eq((await op(f, 'create')).status, 'open'); gr.down = null;
// 空列表：停下
const keep = gr.keys; gr.keys = []; await due(); const w1 = gr.writes.length; await round(); eq(gr.writes.length, w1, '平台给空列表时什么都不办'); like((await state()).last_result, /空的/); eq((await op(f, 'create')).status, 'open'); gr.keys = keep;

// ---------- 八、建 key 中途断掉，不会建出两把 ----------
const named = (code) => gr.keys.filter((k) => k.name === `unit-${code}`).length;
gr.lose = true; await due(); await round(); eq([named('DEMO-Z-5'), (await op(f, 'create')).status], [1, 'open'], '平台建了、没收到回话：单子留着');
await due(); await round(); eq([named('DEMO-Z-5'), (await op(f, 'create')).status], [1, 'done'], '用原来的编号再问，拿到同一把');
// 建好、存库出错
const g = await unit('DEMO-Z-6', 9); await open(g, 'create'); const real = W.apiDeps(env).run;
await round({ run: (u, t, p, v) => { if (t.includes('api_sync_store(')) throw new Error('db'); return real(u, t, p, v); } });
const held = await one('select * from api_sync_create where project_id = $1', [g]); ok(held.state === 'made' && held.cipher.startsWith('v1.'), '没登记成的加密留着'); eq((await item(g)).kind, 'unsaved');
const posts = gr.writes.filter((x) => x.startsWith('POST')).length; await round();
eq([(await op(g, 'create')).status, gr.writes.filter((x) => x.startsWith('POST')).length], ['open', posts], '等着登记的这会儿不再找平台建');
ok((await one("select api_sync_next() > now() + interval '1 minute' ok")).ok, '也不是每分钟都叫醒'); await due(); await round();
eq([named('DEMO-Z-6'), (await op(g, 'create')).status, gr.writes.filter((x) => x.startsWith('POST')).length], [1, 'done', posts], '下一轮接着登记，不再建');
// 平台上已有同名
const h = await unit('DEMO-Z-7', 9); pkey('kh', 'unit-DEMO-Z-7', 'hhhh', 9); await open(h, 'create'); await round();
eq([(await op(h, 'create')).status, named('DEMO-Z-7')], ['failed', 1], '平台上已有这个单元的 key，不再建'); like((await op(h, 'create')).result, /hhhh/);
await round(); eq((await op(h, 'create')).status, 'failed', '没办成的不会自己又登记一张');
// 平台明确不收：原因里没有 key
const j = await unit('DEMO-Z-8', 9); await open(j, 'create'); gr.refuse = true; for (let i = 0; i < 5; i++) { await due(); await round(); }
eq((await op(j, 'create')).status, 'failed'); like((await op(j, 'create')).result, /422/); ok(!/z{10}/.test((await op(j, 'create')).result), '平台回的长串不记'); gr.refuse = false;
eq((await q('select 1 from api_sync_create')).length, 0);

// ---------- 九、停用 ----------
await rpc(staff, 'request_unit_key_op', { project: bUnit, op: 'delete', note: '测试' }); await round();
eq([limit('kb'), (await op(bUnit, 'delete')).status], [0.01, 'done'], '停用就是上限设成 0.01'); like((await op(bUnit, 'delete')).result, /已停用/);
await round(); eq(limit('kb'), 0.01, '暂停的单元不再动'); ok(!(await item(bUnit)), '暂停的不列');
const k = await unit('DEMO-Z-9', 9); await sec(k, 'sk-…kkkk'); await open(k, 'delete'); pkey('kk', 'x', 'kkkk', 9); await q("update unit_key_op set key_tail = 'kkkk' where project_id = $1", [k]);
await round(); eq([limit('kk'), (await op(k, 'delete')).status], [9, 'failed'], '不是有人发起的停用不办');
await q('update project set active = false where id = $1', [k]);
eq([(await op(k, 'delete')).status, (await op(k, 'delete')).created_by], ['open', null], '研究单元结束时中台自动登记停用'); await round(); eq([limit('kk'), (await op(k, 'delete')).status], [0.01, 'done'], '照办');
// 认不出的、不是美元的
const x = await unit('DEMO-Z-10', 9); await sec(x, 'sk-…kkk9'); await open(x, 'quota'); await round(); eq((await op(x, 'quota')).status, 'failed'); like((await op(x, 'quota')).result, /认不出/);
await q("update resource set unit = '元' where id = $1", [plat]); const y = await unit('DEMO-Z-11', 9); await open(y, 'create'); await round(); eq((await op(y, 'create')).status, 'failed'); like((await op(y, 'create')).result, /美元/); eq(named('DEMO-Z-11'), 0);
await q("update resource set unit = '美元' where id = $1", [plat]);

// ---------- 十、令牌换新 ----------
await q("update api_sync_conn set access_expires_at = now() - interval '1 minute'"); gr.slow = 50;
const tokensAt = () => gr.calls.filter((z) => z === 'POST /api/mcp/oauth/token').length; let t0 = tokensAt();
const two = await Promise.all([1, 2, 3].map(() => S.grToken({ ...W.apiDeps(env), fetch: platform, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 40))) })));
eq(tokensAt() - t0, 1, '几路同时要，只换一次'); eq(new Set(two.map((z) => z.token)).size, 1); gr.slow = 0;
eq(await W.unseal(VAULT, 'api_sync_conn', (await one('select refresh_cipher r from api_sync_conn')).r), gr.refresh, '换下来的新刷新令牌存下了');
gr.access = 'changed-on-platform'; t0 = tokensAt(); await round(); eq([tokensAt() - t0, (await state()).last_ok], [1, true], '平台退回 401 的换新一次再发');
gr.dead = true; gr.access = 'changed-again'; const told = (await one('select count(*)::int c from feishu_outbox')).c;
await round(); eq((await one('select status from api_sync_conn')).status, 'error', '刷新被拒就标成失效');
const v1 = (await view(dir))[0]; eq(v1.state, 'error'); like(v1.conn_error, /不再承认/); eq((await one('select count(*)::int c from feishu_outbox')).c, told, '不另发通知');
const c1 = gr.calls.length; eq(await round(), 'not_connected'); eq(gr.calls.length, c1, '失效后不再连平台'); gr.dead = false;

// ---------- 十一、断开 ----------
b = await begin(); await back(b, { code: 'good', state: b.u.searchParams.get('state') }); eq((await view(dir))[0].state, 'active', '重新连接');
const last = gr.refresh, off = await web(dir, 'POST', '/api/greatrouter/disconnect'); eq(off.json.result, { revoked: true }); ok(gr.revoked.includes(last), '到平台作废'); eq((await view(dir))[0].state, 'none'); eq((await state()).mode, 'off', '断开随之关掉');
ok(!(await mcp(tBot, 'call_action', { action: 'set_unit_key_id', args: { project: e, key_id: 'ke' } })).includes('自己对账'), '关掉后外部程序又能回写');
eq((await web(dir, 'POST', '/api/greatrouter/disconnect', { headers: { origin: 'https://evil.example' } })).status, 403, '别的网站不能代为断开');

// ---------- 十二、哪里都没有完整的 key 和令牌 ----------
const tables = (await q("select table_schema || '.' || quote_ident(table_name) t from information_schema.tables where table_schema in ('public','api') and table_type = 'BASE TABLE'")).map((z) => z.t);
let dump = ''; for (const t of tables) dump += (await one(`select coalesce(string_agg(to_jsonb(z)::text, ''), '') s from ${t} z`)).s;
ok(gr.secrets.length > 8, '有得查');
for (const z of gr.secrets) { ok(!dump.includes(z), '库里没有明文'); ok(!logs.join('\n').includes(z), '日志里没有'); ok(!replies.join('\n').includes(z), '返回里没有'); }

say(`api-sync：${n} 条断言通过`);
await wire.close(); process.exit(0);
