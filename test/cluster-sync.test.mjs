// 0809：GPU 集群的自动同步。数据库是内存里的 PGlite（应用全部迁移），走 Worker 的公开入口；同步程序由这里假扮，不连任何集群。只用虚构数据。
// 程序本身的测试在 deploy/cluster/test_cluster_sync.py
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { serveWire } from './fixtures/pglite-wire.mjs';

const W = await import('../worker/src/index.ts');
const worker = W.default, SITE = W.DEFAULT_SITE, SECRET = 'fake-session-secret';
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; }, eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }, like = (a, re, m) => { assert.match(String(a), re, m); n++; };

const db = new PGlite(), files = readdirSync('supabase/migrations').sort(), sql = (f) => readFileSync(`supabase/migrations/${f}`, 'utf8');
for (const f of files) await db.exec(sql(f));
await db.exec(sql('0809_cluster_sync.sql')); n++;   // 可重复执行
const wire = await serveWire(db);
const q = (s, p = []) => wire.admin(async (d) => (await d.query(s, p)).rows), one = async (s, p) => (await q(s, p))[0];
const env = { PG_POOL_URL: wire.url, PG_POOL_MAX: '4', SESSION_SECRET: SECRET, VAULT_KEY: 'fake', FEISHU_APP_ID: '', FEISHU_APP_SECRET: '' };
const user = async (key, name, { role = 'member', rbac } = {}) => {
  const { id } = await one('insert into app_user(name, role, email, feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, `${key}@example.com`, `test_${key}`]);
  if (rbac) await q("insert into rbac_grant(user_id, role_id, from_date) select $1, id, '2026-01-01' from rbac_role where code = $2", [id, rbac]);
  await q("insert into person(name, user_id, status) values($1,$2,'active')", [name, id]);
  return { id, name };
};
const dir = await user('dir', '虚构主任', { role: 'director' }), staff = await user('staff', '虚构资源岗', { rbac: 'resource_admin' }), bot = await user('bot', '虚构旧同步', { rbac: 'cluster' }),
  own = await user('own', '虚构负责人'), mem = await user('mem', '虚构成员'), ask = await user('ask', '虚构申请人'), ask2 = await user('ask2', '虚构申请人二'), gone = await user('gone', '虚构离开的人');
const session = async (m) => { const u = await one('select session_version v from app_user where id = $1', [m.id]); return `fp_session=${await W.sign(SECRET, 'uid', W.sessionValue(m.id, u.v), 3600)}`; };
const http = async (method, path, headers, body) => { const r = await worker.fetch(new Request(new URL(path, SITE), { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), env, { waitUntil: () => {} });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ } return { status: r.status, json, text }; };
const web = async (m, method, path, body) => http(method, path, { origin: SITE, cookie: await session(m) }, body);
const rpc = (m, fn, body) => web(m, 'POST', `/api/rpc/${fn}`, body);
const view = async (m) => (await web(m, 'GET', '/api/v/cluster_sync')).json;
const make = (m, scope, more = {}) => web(m, 'POST', '/api/token/create', { name: '测试', write: true, days: 30, scope, ...more });
const bearer = (t) => ({ authorization: `Bearer ${t}` });
const take = (t, body = { write: true }) => http('POST', '/api/cluster/take', bearer(t), body);
const report = (t, body) => http('POST', '/api/cluster/report', bearer(t), body);
let rid = 0;
const mcp = async (t, name, args, method = 'tools/call') => http('POST', '/mcp', bearer(t), { jsonrpc: '2.0', id: ++rid, method, params: { name, arguments: args } });
const act = async (t, action, args) => (await mcp(t, 'call_action', { action, args })).text;

// ---------- 数据 ----------
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-C','虚构课题',$1,'big',true,false,'project') returning id", [own.id])).id;
const unit = async (code) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$2,$3,'paper',$4,true,false,'project') returning id", [code, `虚构单元 ${code}`, own.id, topic])).id;
const u1 = await unit('DEMO-C-1'), u2 = await unit('DEMO-C-2');
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [u1, mem.id]);
await q("insert into cluster_account(user_id, username, status) values($1,'demo_own','ok'),($2,'demo_mem','ok'),($3,'demo_wait','pending'),($4,'demo_gone','bad')", [own.id, mem.id, staff.id, gone.id]);
await q("insert into compute_grant(project_id,hours,coins,bought_by) values($1,100.5,100,$2)", [u1, own.id]);
const KEY = `ssh-ed25519 ${'A'.repeat(64)}`;
const asUser = (m, s, p = []) => wire.admin(async (d) => { await d.query("select set_config('app.uid', $1, false)", [m.id]); try { return (await d.query(s, p)).rows; } finally { await d.query("select set_config('app.uid', '', false)"); } });
const period = (await one('select token_period(app_today())::text p')).p;

// ---------- 一、令牌：只有中心负责人在网页上能建 ----------
for (const m of [staff, bot, mem]) ok((await make(m, 'cluster')).status >= 400, `${m.name}不能建集群同步令牌`);
ok((await make(dir, 'cluster', { write: false })).status === 400, '要可写'); ok((await make(dir, 'cluster', { days: 400 })).status === 400, '有效期照现有规矩');
const tDirFull = (await make(dir, 'full')).json.result, tBot = (await make(bot, 'full')).json.result;
like((await rpc(dir, 'set_cluster_sync_mode', { mode: 'shadow' })).text, /先建集群同步令牌/);
const tok = (await make(dir, 'cluster')).json.result;
eq((await one("select count(*)::int c from api_token where scope = 'cluster' and can_write")).c, 1);

// ---------- 二、令牌的范围：只有取单和报回 ----------
for (const [name, args, method] of [['whoami', {}], ['read_view', { view: 'me' }], ['read_view', { view: 'cluster_quota' }], ['list_views', {}], ['call_action', { action: 'report_cluster_nodes', args: { nodes: [] } }], ['aldine_projects', {}], ['', {}, 'tools/list'], ['', {}, 'initialize']]) {
  const r = await mcp(tok, name, args, method); eq(r.status, 403, `${method ?? name} 不能用`); ok(!/"result"/.test(r.text)); }
for (const [m, p] of [['GET', '/api/v/me'], ['GET', '/api/v/cluster_sync'], ['POST', '/api/rpc/report_cluster_nodes'], ['POST', '/api/snapshot-upload?project=x'], ['GET', '/api/meta'], ['POST', '/api/token/create']]) ok((await http(m, p, bearer(tok), m === 'POST' ? {} : undefined)).status >= 401, `${p} 不能用`);
for (const t of [tDirFull, tBot]) { eq((await take(t)).status, 403, '别的令牌不能取单'); eq((await report(t, { mode: 'on', write: true })).status, 403); }
eq((await http('POST', '/api/cluster/take', { cookie: await session(dir), origin: SITE }, {})).status, 401, '会话也不行');
eq((await take('clain_' + 'x'.repeat(43))).status, 401); eq((await http('GET', '/api/cluster/take', bearer(tok))).status, 405); eq((await http('POST', '/api/cluster/other', bearer(tok), {})).status, 404); eq((await http('POST', '/api/cluster/take', bearer(tok), '[1]')).status, 400);
await assert.rejects(asUser(dir, 'select cluster_sync_take((select id from api_token where scope = $1), true)', ['cluster']), /专用令牌/, '库里另核一遍通道'); n++;

// ---------- 三、关着：没有单子，旧程序照常 ----------
eq((await take(tok)).json.result, { mode: 'off' }); eq((await report(tok, { mode: 'on', write: true, nodes: [{ name: 'demo01', gpus: 8, state: 'IDLE' }] })).json.result.applied, 0);
eq((await one('select count(*)::int c from cluster_node')).c, 0, '关着时报回不算数');
const NODES = [{ name: 'demo01', partitions: ['gpu'], gpu_model: 'A800', gpus: 8, state: 'IDLE' }];
ok(!/自己的同步程序/.test(await act(tBot, 'report_cluster_nodes', { nodes: NODES }))); eq((await one('select count(*)::int c from cluster_node')).c, 1);

// ---------- 四、方式只能由中心负责人在网页上换 ----------
for (const m of [staff, bot, mem]) for (const [f, b] of [['set_cluster_sync_mode', { mode: 'shadow' }], ['set_cluster_auto_open', { on: true }]]) ok((await rpc(m, f, b)).status >= 400, `${m.name}不能 ${f}`);
like(await act(tDirFull, 'set_cluster_sync_mode', { mode: 'shadow' }), /请在网页/, '中心负责人的令牌也不行'); like(await act(tDirFull, 'set_cluster_auto_open', { on: true }), /请在网页/);
eq(await view(mem), [], '成员看不到这一栏'); eq((await view(staff))[0].can_act, false); eq((await view(staff))[0].can_open, true); eq((await view(dir))[0].can_act, true); eq((await view(dir))[0].tokens.length, 1);
ok(!JSON.stringify(await view(dir)).includes(tok.slice(6)), '视图里没有令牌');
like((await rpc(dir, 'set_cluster_sync_mode', { mode: 'on' })).text, /24 小时/, '没试看过不能直接开');

// ---------- 五、试看：不写业务数据 ----------
eq((await rpc(dir, 'set_cluster_sync_mode', { mode: 'shadow' })).status, 200);
const o = (await take(tok, { write: false })).json.result;
eq([o.mode, o.period, o.units.length], ['shadow', period, 2]); eq(Object.keys(o.units[0]).sort(), ['active', 'cap', 'id', 'minutes', 'qos', 'used', 'used_cur', 'used_prev', 'users']);
const first = o.units.find((u) => u.id === u1); eq([first.qos, first.minutes, first.cap, first.users, first.used], ['unit_demo_c_1', 6030, 16, ['demo_mem', 'demo_own'], 0], '额度按分钟取整；负责人在名单里');
eq(o.keep, [{ user: 'demo_mem', ok: true }, { user: 'demo_own', ok: true }, { user: 'demo_wait', ok: false }]);
for (const w of ['虚构', 'example.com', 'DEMO-C']) ok(!JSON.stringify(o).includes(w), `单子里没有「${w}」`);
eq((await one('select local_write from cluster_sync_state')).local_write, false);
await q('delete from sync_heartbeat');
const snap = () => one(`select (select jsonb_agg(to_jsonb(x) order by name) from cluster_node x) a, (select jsonb_agg(to_jsonb(x)) from cluster_usage x) b, (select jsonb_agg(to_jsonb(x)) from cluster_ack x) c, (select jsonb_agg(to_jsonb(x) order by username) from cluster_account x) d,
  (select jsonb_agg(to_jsonb(x)) from cluster_user_seen x) e, (select jsonb_agg(to_jsonb(x)) from cluster_request x) f, (select count(*) from feishu_outbox) g, (select count(*) from sync_heartbeat) h`);
const before = await snap();
const full = { nodes: [{ ...NODES[0], name: 'demo02' }], users: [{ username: 'demo_own', assoc: true }, { username: 'demo_mem', assoc: true }], usage: [{ project: u1, period, hours: 5 }], acks: [{ project: u1, hours: 100.5, ok: true, changed: false }], counts: { nodes: 1, units: 2, users: 2 }, errors: [] };
const trial = { ...full, mode: 'shadow', write: false, full: true, plan: [{ kind: 'quota', project: u1, a: 0, b: 100.5 }, { kind: 'join', project: u1, user: 'demo_mem' }, { kind: 'bad kind!', user: 'x' }, { kind: 'join', user: 'x; rm', note: 'z'.repeat(999), extra: 'secret' }],
  items: [{ kind: 'count', project: u1, a: 20, b: 10 }, { kind: 'busy', user: 'demo_mem' }] };
eq((await report(tok, trial)).status, 200); eq(await snap(), before, '试看不写任何业务数据，也不报心跳');
eq((await report(tok, { ...trial, mode: 'on', write: true })).status, 200); eq(await snap(), before, '方式是试看时，程序自称动了手也不写');
await report(tok, trial); let v = (await view(staff))[0];
eq([v.plan.length, v.plan[0].code, v.plan[2], v.shadow_open, v.last_mode], [3, 'DEMO-C-1', { kind: 'join', note: 'z'.repeat(200), code: null, name: null }, 1, 'shadow'], '只留认得的几项；有作业的不算对不上');
ok(!/自己的同步程序/.test(await act(tBot, 'sync_heartbeat', { name: 'cluster' })), '试看时旧程序照常');
like((await rpc(dir, 'set_cluster_sync_mode', { mode: 'on' })).text, /还有 1 处对不上/);
await report(tok, { ...trial, items: [], full: false }); eq((await one('select shadow_open from cluster_sync_state')).shadow_open, 1, '没看全的一轮不算试看过');
await report(tok, { ...trial, items: [] }); await q("update cluster_sync_state set shadow_at = now() - interval '25 hours'"); like((await rpc(dir, 'set_cluster_sync_mode', { mode: 'on' })).text, /24 小时/);
await report(tok, { ...trial, items: [] }); eq((await rpc(dir, 'set_cluster_sync_mode', { mode: 'on' })).status, 200, '试看都对得上就能开');

// ---------- 六、开着：旧程序的回写一律不收，网页照常 ----------
await q("insert into cluster_close(user_id, username, reason) values($1,'demo_gone','成员离开')", [gone.id]); const close = (await one('select id from cluster_close')).id;
const rq = (await asUser(ask, "select request_cluster_account('demo_ask', $1) id", [KEY]))[0].id;
for (const [a, args] of [['report_cluster_nodes', { nodes: NODES }], ['report_cluster_users', { users: full.users }], ['report_cluster_usage', { project: u1, period, hours: 1 }], ['ack_cluster_quota', { project: u1, hours: 1, ok: true }],
  ['finish_cluster_request', { id: rq, ok: true }], ['finish_cluster_close', { id: close, ok: true }], ['sync_heartbeat', { name: 'cluster' }]]) for (const t of [tBot, tDirFull]) like(await act(t, a, args), /自己的同步程序.*停掉外部同步程序/, `${a} 不收`);
ok((await rpc(bot, 'check_cluster_account', { user: staff.id, username: 'demo_wait', ok: true, note: null })).status === 200, '网页上照常核对'); ok((await rpc(bot, 'report_cluster_nodes', { nodes: NODES })).status === 200, '网页来的不拦');

// ---------- 七、开账号默认要人同意 ----------
const waitText = (await one("select payload->>'text' t from feishu_outbox where payload->>'text' like '%demo_ask%' limit 1"))?.t; if (waitText) like(waitText, /同意开通/);
eq((await take(tok)).json.result.requests, [], '没同意的不进取单');
ok((await rpc(mem, 'approve_cluster_request', { id: rq })).status >= 400, '没有资源发放权限的不能同意'); ok((await rpc(bot, 'approve_cluster_request', { id: rq })).status >= 400);
like(await act(tDirFull, 'approve_cluster_request', { id: rq }), /请在网页/, '令牌不能代点');
const told = (await one('select count(*)::int c from feishu_outbox')).c, todo = (await one('select count(*)::int c from my_todo_all')).c;
eq((await view(staff))[0].requests.map((r) => [r.username, r.user_name, r.approved_at]), [['demo_ask', '虚构申请人', null]]);
eq((await rpc(staff, 'approve_cluster_request', { id: rq })).status, 200); eq((await rpc(staff, 'approve_cluster_request', { id: rq })).status, 200, '点两次不报错');
eq([(await one('select count(*)::int c from feishu_outbox')).c, (await one('select count(*)::int c from my_todo_all')).c], [told, todo], '不进待办，不另发通知');
eq((await take(tok)).json.result.requests, [{ id: rq, user: 'demo_ask', key: KEY }]); eq((await view(staff))[0].requests[0].approved_by_name, '虚构资源岗');
const rq2 = (await asUser(ask2, "select request_cluster_account('demo_ask2', $1) id", [KEY]))[0].id;
eq((await take(tok)).json.result.requests.length, 1); await rpc(dir, 'set_cluster_auto_open', { on: true }); eq((await take(tok)).json.result.requests.length, 2, '改成自动的，不用同意'); await rpc(dir, 'set_cluster_auto_open', { on: false });
like((await rpc(staff, 'approve_cluster_request', { id: u1 })).text, /没有这份待开通的申请/);

// ---------- 八、报回：走原来的函数；重复报不重复记、不重复通知 ----------
const live = { ...full, mode: 'on', write: true, full: true, plan: [], items: [], done: [{ kind: 'quota', project: u1, a: 0, b: 100.5 }], users: [...full.users, { username: 'demo_wait', assoc: true }, { username: 'demo_ask', assoc: true }], requests: [{ id: rq, ok: true }, { id: rq2, ok: false, note: '用户名在集群上已被占用，请换一个' }], closes: [{ id: close, ok: true }] };
let r = (await report(tok, live)).json.result; eq([r.errors, r.applied], [[], 4]);
eq((await q('select name from cluster_node')).map((x) => x.name), ['demo02']); eq(Number((await one('select hours from cluster_usage')).hours), 5); eq((await q('select hours::float8 h, ok from cluster_ack')), [{ h: 100.5, ok: true }]);
eq([(await one('select status from cluster_request where id = $1', [rq])).status, (await one('select status from cluster_request where id = $1', [rq2])).status, (await one('select status from cluster_close')).status], ['done', 'failed', 'done']);
eq((await one("select status from cluster_account where username = 'demo_ask'")).status, 'ok'); eq((await one("select count(*)::int c from sync_heartbeat where name = 'cluster'")).c, 1);
eq((await one("select count(*)::int c from api_call where action = 'cluster_sync_report' and via = 'cluster'")).c, 1, '有改动的轮次留一条记录');
const counts = () => one('select (select count(*) from feishu_outbox)::int o, (select count(*) from cluster_ack)::int a, (select count(*) from audit_log)::int l, (select count(*) from api_call)::int c');
const c0 = await counts(); r = (await report(tok, { ...live, done: [] })).json.result; eq([r.errors, r.applied], [[], 0], '同样的内容再报，不算改动');
await q("delete from audit_log where entity = 'cluster_node'"); eq(await counts(), { ...c0, l: (await counts()).l }, '不重复记回执，不重复通知');
await report(tok, { ...live, done: [], acks: [{ project: u1, hours: 100.5, ok: true, changed: true }] }); eq((await counts()).a, c0.a + 1, '名单动了的另记一条');
const fail = { ...live, done: [], acks: [{ project: u1, hours: 100.5, ok: false, note: '集群计数和正则的已用对不上。没有动' }] };
await report(tok, fail); const c1 = await counts(); await report(tok, fail); await report(tok, { ...fail, acks: [{ ...fail.acks[0], note: '换了个说法' }] }); eq([(await counts()).a, (await counts()).o], [c1.a, c1.o], '同一件没办成的事只提醒一次');
// 一段不合格不牵连别的
r = (await report(tok, { ...live, done: [], nodes: [{ name: 'a b', gpus: 1, state: 'IDLE' }], usage: [{ project: 'x', period, hours: 1 }, { project: u1, period, hours: 7 }], acks: [] })).json.result;
eq(r.errors.length, 2); like(r.errors[0], /节点名有误/); like(r.errors[1], /数据不合法/); eq(Number((await one('select hours from cluster_usage')).hours), 7); eq((await q('select name from cluster_node')).length, 1, '不合格的那份整份不生效');
v = (await view(dir))[0]; eq([v.last_ok, v.errors.length, v.done[0].code, v.done[0].b], [false, 2, 'DEMO-C-1', 100.5]);
eq((await report(tok, { ...live, usage: [{ project: u2, period, hours: 0 }], acks: [] })).json.result.errors, []); eq((await one('select count(*)::int c from cluster_usage where project_id = $1', [u2])).c, 0, '一直是 0 的不建行');
eq((await report(tok, { mode: 'off' })).status, 400); eq((await report(tok, { mode: 'shadow', write: false, full: true, nodes: NODES })).status, 200); eq((await q('select name from cluster_node'))[0].name, 'demo02', '本机没允许改动时按试看报，不写');

// ---------- 九、停滞暂停不再撤名单；研究单元结束的把人撤下来 ----------
await q("insert into unit_pause(project_id, reason) values($1,'stalled')", [u1]); const order = async (id) => (await take(tok)).json.result.units.find((u) => u.id === id);
eq((await order(u1)).users, ['demo_mem', 'demo_own']); await q('delete from unit_pause');

// ---------- 十、卡时过期以后额度降下来，不被后面的用量顶回去 ----------
const day = (d) => q("select set_config('app.today', $1, false)", [d]);
const u3 = await unit('DEMO-C-3'); const split = async () => { const x = await one('select left_hours::float8 l, expired_hours::float8 e from unit_hours_split($1)', [u3]); return [x.l, x.e]; };
const use = (p, h) => q('insert into cluster_usage(project_id, period_start, hours, reported_by) values($1,$2,$3,$4) on conflict (project_id, period_start) do update set hours = excluded.hours', [u3, p, h, bot.id]);
const P0 = (await one("select token_period('2027-01-20')::text p")).p, P1 = (await one("select token_period('2027-02-02')::text p")).p; ok(P0 < '2027-01-23' && P1 > P0);
await q("insert into compute_grant(project_id,hours,coins,bought_by,bought_at,expires_on) values($1,100,1,$2,'2026-11-28','2027-01-23'),($1,50,1,$2,'2026-12-20','2027-02-14')", [u3, own.id]);
await day('2027-01-20'); await use(P0, 30); eq(await split(), [120, 0], '没到期：换得 150，已用 30');
await day('2027-01-23'); await use(P0, 40); eq(await split(), [110, 0], '到期日当天还能用');
await day('2027-01-24'); eq(await split(), [50, 60], '第二天：第一笔剩的 60 作废，总额度 150 − 60 = 90');
await use(P0, 55); eq(await split(), [35, 60], '过期以后用的 15 从第二笔扣，作废的数不变，总额度还是 90');
await day('2027-02-02'); await use(P0, 55); await use(P1, 5); eq(await split(), [30, 60]); await use(P1, 3); eq(await split(), [32, 60], '报少了改回来也对');
await use(P1, 45); eq(await split(), [0, 50], '用超了的先扣还有效的，换得 − 过期 = 已用 + 剩余 仍成立');
await day('2027-02-15'); await use(P1, 5); eq(await split(), [0, 90], '都到期：总额度 = 已用 60'); await day('');
await q("insert into compute_grant(project_id,hours,coins,bought_by,bought_at,expires_on) values($1,10,1,$2, now() - interval '60 days', app_today() - 1)", [u1, own.id]);
const o1 = await order(u1), h1 = await one('select (sum(hours) - unit_hours_expired($1))::float8 h from compute_grant where project_id = $1', [u1]); eq(o1.minutes, Math.floor(h1.h * 60), '取单的总额度就是换得减过期'); ok(o1.minutes < 6630);
await q("update project set active = false where id = $1", [u1]); await q('update compute_grant set expires_on = least(expires_on, app_today() - 1) where project_id = $1', [u1]);
const o2 = await order(u1); eq([o2.active, o2.users], [false, []], '结束不久的仍给，名单空着');

// ---------- 十一、停用令牌、换人 ----------
const tid = (await view(dir))[0].tokens[0].id; eq((await rpc(dir, 'revoke_api_token', { id: tid })).status, 200); eq((await take(tok)).status, 401, '停用即失效');
const tok2 = (await make(dir, 'cluster')).json.result; eq((await take(tok2)).status, 200); await q("update api_token set revoked_at = now() where scope = 'cluster'"); eq((await take(tok2)).status, 403, '接口层缓存里还认得的，库里也拦下');
const tok3 = (await make(dir, 'cluster')).json.result; await q("update app_user set role = 'member' where id = $1", [dir.id]); ok((await take(tok3)).status >= 401, '持有人不再是中心负责人的不收'); await q("update app_user set role = 'director' where id = $1", [dir.id]);
eq((await rpc(dir, 'set_cluster_sync_mode', { mode: 'off' })).status, 200); ok(!/自己的同步程序/.test(await act(tBot, 'report_cluster_nodes', { nodes: NODES })), '关掉后旧程序又能回写');
eq((await q("select detail->>'to' t from audit_log where entity = 'cluster_sync_state' and detail ? 'to' order by at")).map((x) => x.t), ['shadow', 'on', 'off'], '换方式留记录');

console.log(`cluster-sync：${n} 条断言通过`);
await wire.close(); process.exit(0);
