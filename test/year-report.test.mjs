// 0808 年终报告：本人授权、只有本人读得到、两个开关、导入。数据库是内存里的 PGlite（应用全部迁移），网页和 MCP 都走 Worker 的公开入口。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { serveWire } from './fixtures/pglite-wire.mjs';

const W = await import('../worker/src/index.ts');
const worker = W.default, SITE = W.DEFAULT_SITE, SECRET = 'fake-session-secret';
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; }, eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
for (const k of ['error', 'warn', 'info']) console[k] = () => {};

const db = new PGlite(), FILE = 'supabase/migrations/0808_year_report.sql', sql = readFileSync(FILE, 'utf8');
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'));
await db.exec(sql);   // 可重复执行
ok(!/^\s*(begin|commit|rollback|end|start\s+transaction)\s*;|^\s*\\|concurrently/im.test(sql), '过得了上线前的检查');
const wire = await serveWire(db);
const q = (s, p = []) => wire.admin(async (d) => (await d.query(s, p)).rows), one = async (s, p) => (await q(s, p))[0];
const env = { PG_POOL_URL: wire.url, PG_POOL_MAX: '6', SESSION_SECRET: SECRET, VAULT_KEY: 'fake-vault-key', FEISHU_APP_ID: 'fake-app', FEISHU_APP_SECRET: '' };
const user = async (key, name, { role = 'member', rbac } = {}) => {
  const { id } = await one('insert into app_user(name, role, email, feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, `${key}@example.com`, `test_${key}`]);
  if (rbac) await q("insert into rbac_grant(user_id, role_id, from_date) select $1, id, '2026-01-01' from rbac_role where code = $2", [id, rbac]);
  return { id, name, person: (await one("insert into person(name, user_id, status) values($1,$2,'active') returning id", [name, id])).id };
};
const dir = await user('dir', '虚构主任', { role: 'director' }), dir2 = await user('dir2', '虚构主任乙', { role: 'director' }), fin = await user('fin', '虚构财务', { role: 'finance' }),
  hr = await user('hr', '虚构人事', { rbac: 'hr' }), a = await user('a', '虚构成员甲'), b = await user('b', '虚构成员乙'), none = await user('none', '虚构没有报告的');
const session = async (m) => { const u = await one('select session_version v from app_user where id = $1', [m.id]); return `fp_session=${await W.sign(SECRET, 'uid', W.sessionValue(m.id, u.v), 3600)}`; };
const web = async (m, method, path, body) => {
  const r = await worker.fetch(new Request(new URL(path, SITE), { method, redirect: 'manual', body: body && JSON.stringify(body), headers: { origin: SITE, 'content-type': 'application/json', ...(m ? { cookie: await session(m) } : {}) } }), env, { waitUntil: () => {} });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* 跳转 */ }
  return { status: r.status, json, text, headers: r.headers };
};
const view = async (m, v) => (await web(m, 'GET', `/api/v/${v}`)).json;
const rpc = async (m, fn, body) => { const r = await web(m, 'POST', `/api/rpc/${fn}`, body); return r.status < 400 ? 'ok' : r.text; };
const good = async (p, m) => eq(await p, 'ok', m), bad = async (p, re, m) => { const x = await p; assert.notEqual(x, 'ok', m); assert.match(x, re, m); n++; };
const token = async (m) => { const t = W.newToken(), h = await W.sha256hex(t); await wire.admin(async (d) => { await d.query("select set_config('app.uid', $1, false)", [m.id]); await d.query("select create_api_token('测试', $1, $2, true, 30)", [h, t.slice(-4)]); await d.query("select set_config('app.uid', '', false)"); }); return t; };
let rid = 0;
const mcp = async (t, name, args) => (await (await worker.fetch(new Request(`${SITE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } }) }), env, { waitUntil: () => {} })).text());

// ---------- 一、导入 ----------
const mine = (s) => ({ name: `报告里的${s}`, joined: '2025-03-09', day: 663, screens: [{ k: 'came', items: [{ n: 3, u: '场', t: `只属于${s}的一句` }] }], mine: ['虚构方向'] });
const letter = { ps: ['第一段。', { h: '小标题' }, '**重点**'], sign: 'data:image/png;base64,QUJD', name: '虚构老师', date: '2026 年 12 月 31 日', en: { ps: ['Hello.'], name: 'Prof. Fake' } };
const pack = { year: 2026, people: [dir, a, b].map((m) => ({ person_id: m.person, data: mine(m.name) })), center: { data: { items: [{ n: 9, u: '篇', t: '虚构中心的一句' }], map: { title: [], groups: [], next: [] } }, letter, closes_on: '2027-01-31' } };
const load = async (p) => { try { return (await one('select public.year_report_import($1::text::jsonb) r', [JSON.stringify(p)])).r; } catch (e) { return String(e.message); } };
ok(String(await load({ year: 2026, people: [pack.people[1], { person_id: '00000000-0000-4000-8000-000000000009', data: mine('x') }] })).includes('没有这些人员档案'), '没有档案的整次报错');
eq((await one('select count(*)::int c from year_report')).c, 0, '报错时一份也没有进');
eq(await load(pack), { year: 2026, people: 3, letter_changed: true });
eq(await load(pack), { year: 2026, people: 3, letter_changed: false }, '可以重复执行');
eq((await one('select count(*)::int c from year_report')).c, 3);
const one1 = (data) => ({ year: 2026, people: [{ person_id: a.person, data }] });
for (const [p, re] of [[{}, /缺 year/], [{ year: 2026, people: [pack.people[1], pack.people[1]] }, /写了两份/], [one1({ screens: [{ k: 'zzz' }] }), /不认得的一屏/], [one1({ screens: [{ k: 'came' }] }), /items 须是数组/],
  [one1({ lang: 'fr' }), /lang/], [one1({ joined: '三月' }), /joined/], [{ year: 2026, center: { letter: { ps: [1] } } }, /每一段/], [{ year: 2026, center: { letter: { ps: [], sign: 'https://example.com/x.png' } } }, /签名/]]) ok(re.test(String(await load(p))), `${re}：${await load(p)}`);

// ---------- 二、没有开放 ----------
const entry = (m) => view(m, 'year_report_entry'), report = (m) => view(m, 'year_report'), agree = (m, o = {}) => rpc(m, 'agree_year_report', { year: 2026, ...o }), withdraw = (m, o = {}) => rpc(m, 'withdraw_year_report', { year: 2026, ...o });
for (const m of [a, b, fin, hr, none, dir2]) { eq(await entry(m), [], `没有开放，${m.name}没有入口`); eq(await report(m), []); }
await bad(agree(a), /现在没有可以看/, '没有开放不能授权');
eq(await entry(dir), [{ year: 2026, open: false, agreed: false }], '中心负责人可以预览自己的'); eq(await report(dir), [], '预览也要先授权');
await good(agree(dir)); let r = await report(dir);
eq([r.length, r[0].open, r[0].data.name, r[0].letter.name, r[0].letter_ready], [1, false, '报告里的虚构主任', '虚构老师', false], '预览看得到信');

// ---------- 三、两个开关 ----------
const open = (m, o = {}) => rpc(m, 'set_year_report_open', { year: 2026, open: true, closes_on: '2099-01-31', ...o });
for (const m of [a, fin, hr]) { await bad(open(m), /由中心负责人办理/); await bad(rpc(m, 'set_year_letter_ready', { year: 2026, ready: true }), /由中心负责人办理/); eq(await view(m, 'year_report_admin'), []); }
await bad(open(dir, { closes_on: '2020-01-01' }), /不能早于今天/); await bad(open(dir, { closes_on: null }), /看到哪天/); await bad(open(dir, { year: 2030 }), /还没有导入/);
const before = (await one('select count(*)::int c from feishu_outbox')).c;
await good(open(dir));
eq((await one('select count(*)::int c from feishu_outbox')).c, before, '开放不发通知');
const at = (await one('select opened_at from year_report_center')).opened_at;
await good(open(dir, { closes_on: '2099-02-28' }), '改日期'); eq((await one('select opened_at from year_report_center')).opened_at, at, '改日期不改开放时间');

// ---------- 四、没有授权的只知道有 ----------
eq(await entry(a), [{ year: 2026, open: true, agreed: false }], '待授权，只有这三项'); eq(await report(a), [], '没有授权读不到');
eq(await entry(none), [], '没有自己那一份的没有入口'); await bad(agree(none), /现在没有可以看/);
eq(await entry(null), (await web(null, 'GET', '/api/v/year_report_entry')).json); ok((await web(null, 'GET', '/api/v/year_report')).status === 401, '没有登录');
ok((await web(null, 'POST', '/api/rpc/agree_year_report', { year: 2026 })).status === 401);

// ---------- 五、不能代办 ----------
for (const m of [b, dir, fin, hr]) await bad(agree(m, { person_id: a.person }), /不能代办/, `${m.name}不能替别人授权`);
await bad(withdraw(dir, { person_id: a.person }), /不能代办/); eq(await one('select count(*)::int c from year_report_consent where person_id = $1', [a.person]), { c: 0 });
const ta = await token(a), td = await token(dir);
for (const [t, fn, args] of [[ta, 'agree_year_report', { year: 2026 }], [td, 'set_year_report_open', { year: 2026, open: false }], [td, 'set_year_letter_ready', { year: 2026, ready: true }]]) ok((await mcp(t, 'call_action', { name: fn, args })).includes('没有这个操作'), `MCP 没有 ${fn}`);
// 就算以后有人把它们列进 MCP，库里也不收
await wire.admin(async (d) => { for (const [m, s, re] of [[a, 'select agree_year_report(2026)', /只能由本人在网页上办/], [a, 'select withdraw_year_report(2026)', /只能由本人在网页上办/], [dir, 'select set_year_report_open(2026, false)', /请在网页/], [dir, 'select set_year_letter_ready(2026, true)', /请在网页/]]) {
  await d.query('begin'); await d.query("select set_config('app.uid', $1, true), set_config('app.via', 'token:x', true)", [m.id]); await d.query('set local role app_api'); await assert.rejects(d.query(s), re, s); n++; await d.query('rollback'); } });
eq(await one('select count(*)::int c from year_report_consent where person_id = $1', [a.person]), { c: 0 }, 'MCP 没有授权成'); ok((await one('select opened_at, letter_ready from year_report_center')).opened_at);

// ---------- 六、授权以后只有本人看得到 ----------
await good(agree(a)); r = await report(a);
eq([r.length, r[0].data.name, r[0].center.items[0].t, r[0].letter, r[0].open], [1, '报告里的虚构成员甲', '虚构中心的一句', null, true], '信没有给成员看时不返回');
for (const m of [b, dir, dir2, fin, hr, none]) for (const v of ['year_report', 'year_report_entry', 'year_report_admin']) ok(!JSON.stringify(await view(m, v)).includes('虚构成员甲'), `${m.name}从 ${v} 看不到甲的`);
ok(!(await web(dir, 'GET', `/api/v/year_report?person_id=eq.${a.person}`)).text.includes('虚构成员甲')); ok(!(await mcp(ta, 'read_view', { name: 'year_report' })).includes('虚构成员甲的一句'), '经令牌读不到内容');
eq((await view(dir, 'year_report_admin')).map((x) => [x.reports, x.agreed, x.has_letter, Object.keys(x).length]), [[3, 2, true, 7]], '中心负责人只看到总数');
ok(!JSON.stringify(await q("select detail from audit_log where entity ilike '%consent%' or action ilike '%agree_year%'")).includes(a.person), '授权不进审计');
await good(rpc(dir, 'set_year_letter_ready', { year: 2026, ready: true })); eq((await report(a))[0].letter.ps, letter.ps, '信打开以后有');
// 接口角色直接读写表、执行导入都被拒
await wire.admin(async (d) => { for (const s of ['select * from year_report', 'select * from year_report_center', 'select * from year_report_consent', 'select * from v_year_report_mine', "insert into year_report_consent(person_id, year) values (gen_random_uuid(), 2026)", "select year_report_import('{}')"]) {
  await d.query('begin'); await d.query('set local role app_api'); await assert.rejects(d.query(s), /permission denied/, s); n++; await d.query('rollback'); } });

// ---------- 七、撤回、再授权 ----------
await good(withdraw(a)); eq(await report(a), [], '撤回后读不到'); eq(await entry(a), [{ year: 2026, open: true, agreed: false }]); eq((await view(dir, 'year_report_admin'))[0].agreed, 1);
await good(agree(a)); eq((await report(a)).length, 1, '可以再授权'); eq(await one('select withdrawn_at from year_report_consent where person_id = $1', [a.person]), { withdrawn_at: null });

// ---------- 八、信改了自动收起；停用、收回、到期 ----------
eq((await load({ year: 2026, center: { letter: { ...letter, ps: ['改过的一段。'] } } })).letter_changed, true); eq((await report(a))[0].letter, null, '改过的信要重新打开');
await load({ year: 2026, center: { closes_on: '2027-01-01' } }); eq(String((await one('select closes_on::text d from year_report_center')).d), '2099-02-28', '开放以后导入不改日期');
await good(rpc(dir, 'set_year_report_open', { year: 2026, open: false })); eq(await entry(a), [], '收回后没有入口'); eq(await report(a), []);
await good(open(dir)); eq((await report(a)).length, 1, '授权还在');
await q("update year_report_center set closes_on = app_today() - 1"); eq(await entry(a), [], '到期后入口消失'); eq(await report(a), []); eq(await entry(dir), []);
await q("update year_report_center set closes_on = app_today()"); eq((await entry(a)).length, 1, '最后一天还在');

// ---------- 九、从通知直达 ----------
r = await web(null, 'GET', '/auth/feishu/login?to=%2Fyear-report'); const to = r.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('fp_to=')).slice(6);
eq([r.status, await W.verify(SECRET, 'to', decodeURIComponent(to)), W.safeTo('/year-report')], [302, '/year-report', '/year-report'], '登录前记住要回的地址');

await wire.close?.();
console.log(`year-report：${n} 项通过`);
process.exit(0);
