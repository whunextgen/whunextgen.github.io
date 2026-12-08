// 会议的主持人与参会人（0257）：研讨会是组织者，联席会议是中心助理，讲座是人事岗；没有 open_id 的、中心负责人不算；研讨会和联席会议的群；
// 组织者或群变了，往后正则建的日程重新排队写一遍。只用虚构人员和虚构群编号
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-30',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const userAccount = async (name, oid, role = 'member') => (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, oid]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const grant = (u, role) => q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [u, role]);
const D = await user('虚构主任', 'ou_directordemo1', 'director');
const O1 = await user('虚构组织甲', 'ou_organizerdemo1'), O2 = await user('虚构组织乙', 'demo-open-no'), O3 = await user('虚构组织丙', 'ou_organizerdemo3');
const A = await user('虚构助理', 'ou_assistantdemo1'), H = await user('虚构人事', 'ou_hrdemouser01');
await grant(A, 'budget_officer'); await grant(H, 'hr');
const hasEval = (await q("select exists (select 1 from rbac_role r join rbac_role_perm p on p.role_id = r.id where r.code = 'budget_officer' and p.perm = 'budget.evaluate') x"))[0].x;
if (!hasEval) await q("insert into rbac_role_perm(role_id, perm) select id, 'budget.evaluate' from rbac_role where code = 'budget_officer'");
await q("insert into seminar_organizer(seminar,user_id) values ('cog',$1),('cog',$2),('cog',$3)", [O1, O2, D]);
await q("insert into feishu_chat(id,name) values ('oc_seminargroupdemo','虚构认知群'),('oc_councilgroupdemo','虚构联席群')");
await q("update seminar set chat_id = 'oc_seminargroupdemo' where code = 'cog'");
await q("update path_param set value = to_jsonb('oc_councilgroupdemo'::text) where key = 'council_chat'");
const sess = async (kind, seminar, own = true) => (await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,own_event,cal_event_id) values($1,$2,'2026-12-10','2026-12-10T19:00:00+08',60,case when $1='seminar' then timestamptz '2026-12-09T19:00:00+08' end,$3,$4) returning id",
  [kind, seminar, own, `demo_evt_${Math.random().toString(36).slice(2, 8)}`]))[0].id;
const S = await sess('seminar', 'cog'), C = await sess('council', null), L = await sess('lecture', null), X = await sess('seminar', 'cog', false);
const att = async (id) => (await call(null, 'select session_attendees($1) a', [id]))[0].a;

await assert.rejects(() => call(O1, 'select session_attendees($1)', [S]), /当前角色/); n++;
let a = await att(S);
assert.deepEqual(a.users, ['ou_organizerdemo1']); assert.equal(a.chat, 'oc_seminargroupdemo'); n++;   // 没有 open_id 的、中心负责人不算
a = await att(C);
assert.deepEqual(a.users, ['ou_assistantdemo1']); assert.equal(a.chat, 'oc_councilgroupdemo'); n++;
a = await att(L);
assert.deepEqual(a.users, ['ou_hrdemouser01']); assert.equal(a.chat, null); n++;

// 组织者或群变了：往后、正则建的那几场重新排队；日历上原有的例会不动
await q("update path_param set value = to_jsonb('demo-cal@group.calendar.feishu.cn'::text) where key='calendar_id'");
await q('insert into seminar_organizer(seminar,user_id) values ($1,$2)', ['cog', O3]);
const jobs = async () => (await q("select session_id, act from calendar_job where status = 'queued'")).map((x) => [x.session_id, x.act]);
assert.deepEqual(await jobs(), [[S, 'upsert']]); n++;
assert.deepEqual((await att(S)).users.sort(), ['ou_organizerdemo1', 'ou_organizerdemo3']); n++;
await q('delete from calendar_job');
await q("update seminar set chat_id = null where code = 'cog'");
assert.deepEqual(await jobs(), [[S, 'upsert']]); n++;
await q('delete from calendar_job');
await q("update seminar set name = name where code = 'cog'");
assert.deepEqual(await jobs(), []); n++;   // 没改群的不排
console.log(`session-hosts: ${n} assertions passed`);
