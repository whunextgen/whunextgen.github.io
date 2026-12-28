// 一个人的签到和使用情况（0761 person_activity，经 MCP）：场次怎么数、窗口从哪天起、谁看得到谁。只用虚构数据，不出网
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { serveWire } from './fixtures/pglite-wire.mjs';
const W = await import('../worker/src/index.ts');
const worker = W.default, SITE = W.DEFAULT_SITE, SECRET = 'fake-session-secret';
globalThis.fetch = async () => { throw new TypeError('测试里不许出网'); };
let n = 0;
const ok = (v, why = '不成立') => { assert.ok(v, why); n++; }, eq = (a, b, why = '结果不同') => { assert.deepEqual(a, b, why); n++; };
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const wire = await serveWire(db), q = (s, p = []) => wire.admin(async (d) => (await d.query(s, p)).rows);
const env = { PG_POOL_URL: wire.url, PG_POOL_MAX: '4', SESSION_SECRET: SECRET, VAULT_KEY: 'fake', FEISHU_APP_ID: '', FEISHU_APP_SECRET: '' };
const user = async (key, name, role = 'member', grant = null, kind = 'phd') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `test_pm_${key}`]))[0].id;
  const pid = (await q("insert into person(name,user_id,status,kind,rank,joined_on) values($1,$2,'active',$3,'intern','2026-09-01') returning id", [name, id, kind]))[0].id;
  if (grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, grant]);
  return { key, id, pid, name };
};
const D = await user('dir', '虚构主任', 'director', null, 'teacher'), HR = await user('hr', '虚构秘书', 'member', 'hr'), FIN = await user('fin', '虚构财务', 'finance'), LEAD = await user('lead', '虚构单元负责人'), M = await user('mem', '虚构成员');
const token = async (m, write) => { const t = W.newToken(), h = await W.sha256hex(t); await wire.admin(async (d) => { await d.query("select set_config('app.uid',$1,false)", [m.id]); await d.query('select create_api_token($1,$2,$3,$4,30)', ['虚构', h, t.slice(-4), write]); await d.query("select set_config('app.uid','',false)"); }); return t; };
for (const m of [D, HR, FIN, LEAD, M]) { m.tk = await token(m, true); const [u] = await q('select session_version v from app_user where id=$1', [m.id]); m.cookie = `fp_session=${await W.sign(SECRET, 'uid', W.sessionValue(m.id, u.v), 3600)}`; }
const RO = await token(HR, false);
const send = (path, init) => worker.fetch(new Request(SITE + path, init), env, { waitUntil: (p) => { Promise.resolve(p).catch(() => null); } });
let rid = 0;
const post = async (tk, method, params = {}) => (await send('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tk}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method, params }) })).json();
const mcp = async (tk, name, args = {}) => { const r = (await post(tk, 'tools/call', { name, arguments: args })).result, text = r.content[0].text; let data = null; try { data = JSON.parse(text); } catch { /* 一句话 */ } return { error: !!r.isError, text, data }; };
const good = async (...a) => { const r = await mcp(...a); assert.ok(!r.error, r.text); return r.data; };
const refused = async (re, tk, name, args) => { const r = await mcp(tk, name, args); assert.ok(r.error, '应当被拒：' + r.text.slice(0, 200)); assert.match(r.text, re); n++; };

// ---------- 数据：窗口外、空场次、重复场次、补签各一 ----------
const t0 = (await q('select app_today()::text d'))[0].d, day = (k) => new Date(Date.parse(t0) - k * 864e5).toISOString().slice(0, 10);
await q('update person set joined_on=$1', [day(60)]);
const ev = async (kind, sem, k, who, late = []) => { const id = (await q('insert into attend_event(kind,seminar,held_on,recorded_by) values($1,$2,$3,$4) returning id', [kind, sem, day(k), D.id]))[0].id;
  for (const m of who) await q("insert into attend(event_id,user_id,status,source) values($1,$2,'present',$3)", [id, m.id, late.includes(m) ? 'backfill' : 'code']); return id; };
const [cog, fin] = (await q("select code from seminar order by code")).map((x) => x.code);
const L1 = await ev('lecture', null, 10, [M, HR]); await ev('lecture', null, 24, [HR]); await ev('lecture', null, 80, [M]);
await ev('seminar', cog, 5, [M, HR], [M]); await ev('seminar', cog, 5, []); await ev('seminar', cog, 12, [HR]); await ev('seminar', cog, 12, [LEAD]); await ev('seminar', fin, 7, [HR]);
await q('insert into lecture_question(event_id,user_id,body,recorded_by) values($1,$2,$3,$4)', [L1, M.id, '虚构的问题', D.id]);
await q('delete from audit_log where actor in ($1,$2)', [M.id, LEAD.id]);
for (const k of [3, 3, 9, 70]) await q("insert into audit_log(at,actor,action,entity) values(($1||' 12:00+08')::timestamptz,$2,'INSERT','x')", [day(k), M.id]);
await q('delete from presence_day'); for (const [m, k] of [[M, 2], [M, 4], [HR, 20]]) await q('insert into presence_day(user_id,day) values($1,$2)', [m.id, day(k)]);
await q('insert into live_presence(event_id,user_id) values($1,$2),($1,$3)', [L1, M.id, LEAD.id]);

// ---------- 工具 ----------
const list = (await post(HR.tk, 'tools/list')).result.tools, tool = list.find((x) => x.name === 'person_activity');
ok(tool?.description.includes('只读')); ok(tool.description.includes('查不到')); ok(W.MCP_READ_TOOLS.has('person_activity'));
const r = await good(HR.tk, 'person_activity', { person: M.pid });
eq([r.scope, r.name, r.from, r.to], ['all', M.name, day(60), t0], '默认从加入那天算');
eq(r.lecture, { held: 2, came: 1 }, '加入以前的讲座不算');
eq(r.seminar.map((s) => [s.code, s.held, s.came]), [[cog, 2, 1], [fin, 1, 0]], '没人签到的场次不算，同一天重复建的只算一场');
eq(r.came.map((c) => [c.on, c.kind_label, c.backfilled]), [[day(5), '研讨会', true], [day(10), '讲座', false]]);
eq(r.questions, [{ on: day(10), body: '虚构的问题' }]);
eq(r.opened, { last_on: day(2), days: 2, since: day(20) }, '打开的日子，写明从哪天起有记录'); eq(r.page_only, [], '签到了的不算只开过页面');
eq(r.acted, { last_on: day(3), days: 2, actions: 3 });
eq((await good(HR.tk, 'person_activity', { person: M.pid, from: day(85) })).lecture, { held: 3, came: 2 }, '可以指定更早的起始日');
eq((await good(HR.tk, 'person_activity', { person: M.id })).person_id, M.pid, '账号编号也认');
eq((await good(D.tk, 'person_activity', { person: M.pid })).acted, r.acted);
const none = await good(HR.tk, 'person_activity', { person: LEAD.pid }); eq([none.acted.last_on, none.opened.last_on, none.opened.since], [null, null, day(20)]); eq(none.page_only.map((x) => x.on), [day(10)]); ok(none.note.includes('不等于没打开过'));

// ---------- 权限 ----------
const mine = await good(M.tk, 'person_activity'); eq([mine.scope, mine.name, mine.lecture.came], ['self', M.name, 1]);
const other = await good(M.tk, 'person_activity', { person: HR.pid }); eq(other.scope, 'none'); ok(!JSON.stringify(other).includes(HR.name)); ok(!('opened' in other));
ok(!(await mcp(RO, 'person_activity', { person: M.pid })).error, '只读令牌可用');
await refused(/YYYY-MM-DD/, HR.tk, 'person_activity', { person: M.pid, from: '昨天' });
await refused(/不能在今天以后/, HR.tk, 'person_activity', { person: M.pid, from: '2099-01-01' });
await refused(/查询，请直接调用/, HR.tk, 'call_action', { action: 'person_activity', args: {} });

console.log(`person-activity: ${n} 项通过`);
await wire.close?.(); process.exit(0);
