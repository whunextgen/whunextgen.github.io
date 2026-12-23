// 试做和双选取消、成员由中心负责人安排（0714）：各函数拒绝；进行中的试做就地结束，不改身份、不动名单、不发消息、不发币；
// 意向关闭；加入和移出只有中心负责人能办；一次安排几个人、调动要么全成要么全不成。只用虚构人员和虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0; const TODAY = '2027-03-15';
const ok = (v, why) => { assert.ok(v, why); n++; };
const eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const as = async (uid, sql, p = []) => {
  await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.today',$2,false)", [uid || '', TODAY]);
  await db.exec('set role app_api');
  try { return await q(sql, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false), set_config('app.role_cache','',false)"); }
};
const no = async (re, uid, sql, p = []) => { let e; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `应当拒绝：${sql}`); assert.match(e.message, re); n++; };
const user = async (name, role = 'member', rank = 'intern', o = {}) => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testar${String(++seq).padStart(4, '0')}`])).id;
  await q("insert into person(name,user_id,status,rank,kind,school,direction,away_since) values($1,$2,'active',$3,$4,'虚构大学','虚构方向',$5)", [name, id, rank, o.kind ?? 'phd', o.away ?? null]);
  if (o.grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, o.grant]);
  return id;
};
const pid = async (u) => (await one('select id from person where user_id=$1', [u])).id;
const quiet = async (fn) => { await db.exec('set session_replication_role = replica'); try { return await fn(); } finally { await db.exec('set session_replication_role = origin'); } };
const box = async () => (await one('select count(*)::int c from feishu_outbox')).c;

// ---------- 一、上线前的库 ----------
const files = readdirSync('supabase/migrations').sort(), at = files.findIndex((f) => f.startsWith('0714'));
for (const f of files.slice(0, at)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await q("select set_config('app.today',$1,false)", [TODAY]);
const D = await user('虚构主任', 'director', 'director'), SEC = await user('虚构秘书', 'member', 'assistant', { grant: 'assistant' }), FIN = await user('虚构财务', 'finance'),
  OWN = await user('虚构课题负责人', 'member', 'pi'), LEAD = await user('虚构单元负责人', 'member', 'researcher'), A = await user('虚构成员甲'), B = await user('虚构成员乙'), C = await user('虚构成员丙'),
  E = await user('虚构成员丁'), AWAY = await user('虚构长期不在岗', 'member', 'intern', { away: '2027-01-01' }), T = await user('虚构教师', 'member', 'pi', { kind: 'teacher' });
const [a, b, c, e, away] = [await pid(A), await pid(B), await pid(C), await pid(E), await pid(AWAY)];
const proj = async (code, name, o = {}) => quiet(async () => (await one(`insert into project(code,name,kind,owner_id,active,layer,parent_id,proposed,recruiting)
  values($1,$2,'project',$3,$4,$5,$6,$7,case when $6::uuid is not null then true end) returning id`,
  [code, name, o.owner ?? OWN, o.active ?? true, o.parent ? 'paper' : 'big', o.parent ?? null, !!o.proposed])).id);
const T1 = await proj('YT1', '虚构课题甲'), U1 = await proj('YT1-01', '虚构单元一', { parent: T1, owner: LEAD }), U2 = await proj('YT1-02', '虚构单元二', { parent: T1, owner: LEAD }),
  U3 = await proj('YT1-03', '虚构单元未立项', { parent: T1, owner: LEAD, proposed: true }), U4 = await proj('YT1-04', '虚构单元已结束', { parent: T1, owner: LEAD, active: false });
const put = (p, x) => quiet(() => q('insert into project_member(project_id,person_id,user_id,joined_on) select $1,id,user_id,\'2027-02-01\' from person where id=$2', [p, x]));
await put(U1, a); await put(T1, b);   // 甲在单元里试做；乙挂在课题上试做，没有研究单元
const trial = (p, x, u, o = {}) => quiet(async () => (await one(`insert into trial(project_id,person_id,user_id,mentor_id,start_on,end_on,task_title,task_detail,task_due,status,conclusion,concluded_at,mid_at,started_by,created_at)
  values($1,$2,$3,$4,'2027-02-20',$5,'虚构小任务','虚构说明','2027-03-01',$6,$7,$8,$9,$4,'2027-02-20') returning id`, [p, x, u, LEAD, o.end ?? '2027-03-30', o.done ? 'done' : 'running', o.done ?? null, o.done ? '2027-03-14' : null, o.mid ?? null])).id);
const t1 = await trial(U1, a, A), t2 = await trial(T1, b, B, { end: '2027-03-10', mid: '2027-03-05' }), t3 = await trial(U1, c, C, { done: 'end' });
await quiet(() => q("insert into recruit_interest(project_id,person_id,user_id,note,status) values($1,$2,$3,'虚构意向','open'),($1,$4,$5,'虚构旧意向','declined')", [U2, e, E, c, C]));
await quiet(() => q("insert into center_decision(kind,ref_id,title,body,proposer_id) values('trial_appeal',$1,'虚构申诉','虚构正文',$2)", [t3, C]));
// 上线前就有的「新成员」任务：丁还没进研究单元，甲已经进了
for (const [x, nm] of [[e, '虚构成员丁'], [a, '虚构成员甲']]) await quiet(async () => {
  const k = (await one("insert into task(title,assignee,created_by) values($1,$2,$3) returning id", [`新成员 ${nm}：开始试做或加入名单`, LEAD, D])).id;
  await q("insert into admission(year,name,kind,status,person_id,unit_id,unit_task_id,recommender,intro) values(2027,$1,'phd','admitted',$2,$3,$4,$5,'虚构介绍')", [nm, x, U1, k, LEAD]);
});
const roster = () => q('select project_id,person_id,left_on from project_member order by project_id,person_id'), ranks = () => q('select id,rank,status from person order by id');
const before = { box: await box(), roster: await roster(), ranks: await ranks(), ev: (await one('select count(*)::int c from object_event')).c };
await db.exec(readFileSync('supabase/migrations/' + files[at], 'utf8'));
for (const f of files.slice(at + 1)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));

// ---------- 二、转办 ----------
eq(await q("select id,status,conclusion,trial_label(conclusion) as l from trial where id in ($1,$2) order by end_on", [t1, t2]), [{ id: t2, status: 'done', conclusion: 'cancelled', l: '试做取消' }, { id: t1, status: 'done', conclusion: 'cancelled', l: '试做取消' }]);
eq((await one('select conclusion from trial where id=$1', [t3])).conclusion, 'end', '以前办结的结论不改');
eq((await q("select 1 from trial_log where conclusion='cancelled'")).length, 2);
eq(await roster(), before.roster, '名单不变'); eq(await ranks(), before.ranks, '身份和状态不变');
eq(await q('select status from recruit_interest order by status'), [{ status: 'closed' }, { status: 'declined' }]);
eq(await one("select status,note from center_decision where kind='trial_appeal'"), { status: 'withdrawn', note: '试做已取消' });
eq(await box(), before.box, '没有新增消息'); eq((await one('select count(*)::int c from object_event')).c, before.ev, '没有新增事件');
eq(await q("select t.title,t.status,t.assignee from task t where t.title like '新成员%' order by t.title"), [{ title: '新成员 虚构成员丁：安排到研究单元', status: 'open', assignee: D }, { title: '新成员 虚构成员甲：开始试做或加入名单', status: 'done', assignee: LEAD }]);
await q("select set_config('app.today',$1,false)", [TODAY]); await q("update coin_task_setting set since='2027-01-01'"); await q('select coin_task_tick()');
eq((await q("select source_key from coin_task_award where code='trial_file'")).map((x) => x.source_key), [t3], '取消的试做不发备案币，以前办结的照发');

// ---------- 三、停办 ----------
const stop = /试做已取消，成员由中心负责人安排/, stop2 = /双选已取消，成员由中心负责人安排/;
for (const u of [D, LEAD, A]) {
  await no(stop, u, "select start_trial($1,$2,$3,'2027-04-10','虚构','虚构','2027-03-20',true)", [U1, e, LEAD]);
  await no(stop, u, "select submit_trial($1,'mid','虚构',null)", [t1]); await no(stop, u, "select trial_feedback($1,'虚构')", [t1]);
  await no(stop, u, "select conclude_trial($1,'continue','虚构')", [t1]); await no(stop, u, 'select set_trial_mentor($1,$2)', [t1, LEAD]); await no(stop, u, "select appeal_trial($1,'虚构')", [t3]);
  await no(stop2, u, "select express_interest($1,'虚构')", [U1]); await no(stop2, u, 'select withdraw_interest($1)', [U1]); await no(stop2, u, 'select decline_interest($1)', [U1]);
  await no(stop2, u, 'select set_unit_recruiting($1,true)', [U1]); await no(stop2, u, 'select preview_selection_reminders()'); await no(stop2, u, 'select send_selection_reminders()');
}
ok(!(await one('select cron_sql_steps() s')).s.includes('trial_tick')); eq((await q("select 1 from cron_slot where name='trial_tick'")).length, 0); eq((await q("select 1 from pg_proc where proname in ('trial_tick','selection_reminder_targets')")).length, 0);
eq((await q("select 1 from todo_kind where kind like 'trial%' or kind in ('interest_open','recruit_interest')")).length, 0);
eq((await q("select 1 from my_todo_all where kind like 'trial%' or obj_kind in ('trial','interest') or kind='recruit_interest'")).length, 0);
eq((await as(A, 'select conclusion_label,can_appeal from api.trial')), [{ conclusion_label: '试做取消', can_appeal: false }], '本人仍看得到自己的旧记录');

// ---------- 四、只有中心负责人能动名单 ----------
const only = /成员由中心负责人安排/;
for (const u of [LEAD, OWN, SEC, FIN, A]) {
  await no(only, u, 'select add_project_member($1,$2)', [U1, e]); await no(only, u, 'select remove_project_member($1,$2)', [U1, a]);
  await no(only, u, 'select arrange_members($1,$2)', [U1, [e]]); await no(only, u, 'select move_member($1,$2,$3)', [a, U1, U2]);
  eq((await as(u, 'select 1 from api.arrange_person')).length + (await as(u, 'select 1 from api.arrange_unit')).length, 0, '安排页的数据只有中心负责人读得到');
}
eq((await as(LEAD, 'select can_roster,can_recall from api.project where id=$1', [U1])), [{ can_roster: false, can_recall: true }]);
eq((await as(D, 'select can_roster,can_recall from api.project where id=$1', [U1])), [{ can_roster: true, can_recall: true }]);
const P = async () => Object.fromEntries((await as(D, 'select * from api.arrange_person')).map((x) => [x.name, x]));
let p = await P();
ok(!p['虚构教师'] && !p['虚构主任'], '教师和中心负责人不列'); eq(p['虚构成员乙'].units, []); eq(p['虚构成员乙'].topics.map((x) => x.name), ['虚构课题甲'], '只挂在课题上的算未安排'); eq(p['虚构成员甲'].topics.map((x) => x.name), ['虚构课题甲'], '经研究单元进入的课题也列出');
eq(p['虚构成员甲'].units.map((x) => [x.name, x.member, x.owner]), [['虚构单元一', true, false]]); eq(p['虚构单元负责人'].units.map((x) => x.owner), [true, true], '负责研究单元的算已安排');
ok(p['虚构长期不在岗'].away_since); eq(p['虚构成员丁'].wish_unit, '虚构单元一');
eq((await as(D, 'select name,topic_name,owner_name,members from api.arrange_unit order by code')), [{ name: '虚构单元一', topic_name: '虚构课题甲', owner_name: '虚构单元负责人', members: 2 }, { name: '虚构单元二', topic_name: '虚构课题甲', owner_name: '虚构单元负责人', members: 1 }], '未立项和已结束的不列');

// ---------- 五、安排、调动、移出 ----------
const on = async (u) => (await q('select person_id from project_member where project_id=$1 and left_on is null', [u])).map((x) => x.person_id).sort();
await no(/请选择人员/, D, 'select arrange_members($1,$2)', [U1, []]); await no(/还没有立项/, D, 'select arrange_members($1,$2)', [U3, [b]]); await no(/已结束/, D, 'select arrange_members($1,$2)', [U4, [b]]); await no(/请选择研究单元/, D, 'select arrange_members($1,$2)', [T1, [b]]);
await no(/虚构成员甲已在研究单元「虚构单元一」的名单里/, D, 'select arrange_members($1,$2)', [U1, [b, c, a]]); eq(await on(U1), [a], '有一个不成，一个都不加');
await no(/是研究单元「虚构单元一」的负责人/, D, 'select arrange_members($1,$2)', [U1, [b, await pid(LEAD)]]); eq(await on(U1), [a]);
eq((await as(D, 'select arrange_members($1,$2) as k', [U1, [b, c, b]]))[0].k, 2, '重复的只算一次'); eq(await on(U1), [a, b, c].sort());
eq((await one('select added_by from project_member where project_id=$1 and person_id=$2', [U1, b])).added_by, D);
await as(D, 'select arrange_members($1,$2)', [U2, [e]]); eq((await one("select status from task where title='新成员 虚构成员丁：安排到研究单元'")).status, 'done', '安排到别的研究单元也办结');
await as(D, 'select move_member($1,$2,$3)', [b, U1, U2]); eq(await on(U1), [a, c].sort()); eq(await on(U2), [b, e].sort());
ok((await one('select left_on from project_member where project_id=$1 and person_id=$2', [U1, b])).left_on);
await no(/虚构成员乙已在研究单元/, D, 'select arrange_members($1,$2)', [U2, [b]]);
await as(D, 'select arrange_members($1,$2)', [U1, [e]]);
await no(/已在研究单元「虚构单元二」/, D, 'select move_member($1,$2,$3)', [e, U1, U2]); ok((await on(U1)).includes(e), '调不进去的，原来的名单不动');
await no(/还没有立项/, D, 'select move_member($1,$2,$3)', [e, U1, U3]); ok((await on(U1)).includes(e)); await no(/请选另一个/, D, 'select move_member($1,$2,$3)', [e, U1, U1]);
await no(/不在名单内/, D, 'select move_member($1,$2,$3)', [b, U1, U2]);
// 名下还有没收回的接口额度，不能移出，也调不走
await quiet(async () => {
  const r = (await one("insert into resource(name,kind) values('虚构接口','api') returning id")).id, k = (await one("insert into resource_request(project_id,requested_by,resource_id,kind,budget_line_id,amount,period,purpose) values($1,$2,$3,'api',gen_random_uuid(),1,'2027-03-01','虚构用途') returning id", [U1, A, r])).id;
  await q("insert into resource_allocation(resource_id,request_id,user_id,from_date) values($1,$2,$3,'2027-03-01')", [r, k, A]);
});
await no(/尚有 1 项接口额度未收回/, D, 'select move_member($1,$2,$3)', [a, U1, U2]); ok((await on(U1)).includes(a) && !(await on(U2)).includes(a), '全不成');
eq((await P())['虚构成员甲'].units[0].holding, 1);
await as(D, 'select remove_project_member($1,$2)', [U2, e]); ok(!(await on(U2)).includes(e));
await no(/不在岗/, D, 'select arrange_members($1,$2)', [U1, [(await one("insert into person(name,status,kind,rank) values('虚构离开','left','phd','intern') returning id")).id]]);

// ---------- 六、别的流程 ----------
// 新成员加入中心：任务派给中心负责人
const adm = (await one("insert into admission(year,name,kind,status,unit_id,recommender,intro) values(2027,'虚构新人','phd','admitted',$1,$2,'虚构介绍') returning id", [U1, LEAD])).id;
await q("select set_config('app.uid',$1,false)", [D]); const np = (await one('select admission_person(a) as id from admission a where id=$1', [adm])).id; await q("update admission set person_id=$1 where id=$2", [np, adm]); await q("select set_config('app.uid','',false)");
const nt = await one("select assignee,status,detail from task where title='新成员 虚构新人：安排到研究单元'"); eq([nt.assignee, nt.status], [D, 'open']); ok(nt.detail.includes('#/arrange/' + np));
await as(D, 'select arrange_members($1,$2)', [U2, [np]]); eq((await one("select status from task where title='新成员 虚构新人：安排到研究单元'")).status, 'done');
// 质疑小队加人只进小队
const qy = await quiet(async () => (await one("insert into query(pitch_id,project_id,raised_by,recorded_by,axis,body,status,period_start) values(gen_random_uuid(),$1,$2,$2,'li','虚构质疑','open','2027-03-15') returning id", [U1, OWN])).id);
await as(LEAD, 'select add_query_member($1,$2)', [qy, D]);
ok(!(await q("select 1 from path_param where key='query_team_joins_roster'")).length); eq((await q('select 1 from query_member where query_id=$1', [qy])).length, 1);
eq((await on(U1)).includes(await pid(D)), false, '入队不进名单');
console.log(`arrange: ${n} passed`);
process.exit(0);
