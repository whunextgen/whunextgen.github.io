// 联动修补 r 线第三轮（0550–0551）：课题评定与填明细的待办、撤回评定只回退课题、研究单元成立后待建 key、停滞待办、
// 双周表飞书任务没建成的待办、试做各方待办、散会后待结束讨论、场次取消改挂下一场、办结后挂回记事件、双选提醒带对象、
// 关上在招募关闭意向、成果等级挂到论文、录用后待交录用稿、ARR 担保挂投稿、主线按成果自动认定、离开时考核撤回。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) {
  const rest = async () => (await db.query("select pg_get_viewdef('todo_src_r_unit'::regclass, true) as def")).rows[0].def.split('UNION ALL').slice(1);
  const before = f.endsWith('_funded_key_todos.sql') ? await rest() : null;
  await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
  if (before) assert.deepEqual(await rest(), before, 'Keep existing stall and biweekly policies intact');
}
await db.exec("update path_param set value = to_jsonb('2099-01-05'::text) where key = 'biweekly_until'");   // 本文件测的是还登双周表的各期（2027-01-04 起取消，见 biweekly-end.test.mjs）
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
// 停滞按原口径（只看双周表）核对待办；0621 的三项推进见 test/unit-progress.test.mjs，这里把起算日挪到很晚
await q("update path_param set value = to_jsonb('2099-01-04'::date) where key = 'progress_dual_from'");
let n = 0, seq = 0;
const TODAY = '2027-01-04';   // 登记日
await q("select set_config('app.today',$1,false)", [TODAY]);
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', TODAY]);
  await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const ok = (v, why) => { assert.ok(v, why); n++; };
const eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, { role = null, appRole = 'member', rank = 'researcher' } = {}) => {
  const id = (await one('insert into app_user(name,feishu_open_id,role) values($1,$2,$3) returning id', [name, `demo-open-r${++seq}`, appRole])).id;
  if (role) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, role]);
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const pid = async (uid) => (await one('select id from person where user_id=$1', [uid])).id;
const said = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id=$1", [uid])).some((r) => re.test(r.t || ''));
const todos = async (uid, kind) => q('select * from my_todo_all where user_id=$1 and kind=$2', [uid, kind]);
const events = async (kind, id, ev) => Number((await one('select count(*) c from object_event where obj_kind=$1 and obj_id=$2 and event=$3', [kind, id, ev])).c);

const D = await user('虚构中心负责人', { appRole: 'director', rank: 'director' });
const EV = await user('虚构助理', { role: 'assistant' });
const RES = await user('虚构资源岗', { role: 'resource_admin' });
const HR = await user('虚构人事', { role: 'hr' });
const P = await user('虚构负责人');
const MT = await user('虚构指导人');
const ORG = await user('虚构组织者');
const SP = await user('虚构担保人');
const IN = await user('虚构实习', { rank: 'intern' });
const IN2 = await user('虚构实习二', { rank: 'intern' });
const X = await user('虚构旁人');
await q("update path_param set value = '\"2026-11-23\"' where key = 'daily_from'");

const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-R','虚构课题',$1,'big',true,false,'project') returning id", [P])).id;
const mkUnit = async (code, owner = P, parent = topic, checked = '2026-11-20') => (await one(
  "insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at) values($1,$1,$2,'paper',$3,true,false,'project',$4) returning id", [code, owner, parent, checked])).id;

// ---------- 一、课题申档：待评定 → 填明细；撤回评定只回退课题 ----------
await q("insert into budget_year(year, stage, plan_at, due_date) values(2027,'declare',now(),'2027-01-20')");
const tier = (await one("insert into budget_tier(year,name,amount,slots) values(2027,'虚构档',100000,3) returning id")).id;
const NT = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('P-90','虚构新课题',$1,'big',true,true,'project') returning id", [P])).id;
await q("insert into tier_pick(year,project_id,tier_id,reason,picked_by,kind) values(2027,$1,$2,'虚构理由',$3,'new')", [NT, tier, P]);
let t = await todos(EV, 'tier_decide');
ok(t.length === 1 && /待评定：课题「虚构新课题」申请「虚构档」/.test(t[0].title) && t[0].link === '#/budget-year/2027/03', '评定人有「待评定」');
eq((await todos(P, 'tier_decide')).length, 0, '申请人没有');
await q("update tier_pick set decided_tier_id=$1, decided_at=now() where project_id=$2", [tier, NT]);
eq((await todos(EV, 'tier_decide')).length, 0, '评了就不再列');
await q("update budget_year set stage='fixed', fixed_at=now() where year=2027");
t = await todos(P, 'tier_detail');
ok(t.length === 1 && /评为「虚构档」，上限 100,000.00 元/.test(t[0].title) && t[0].link === `#/topic/${NT}/budget/2027`, '评定后负责人有「填明细」');
await q("insert into project_budget(year,project_id,status,submitted_at) values(2027,$1,'submitted',now())", [NT]);
eq((await todos(P, 'tier_detail')).length, 0, '提交明细后消失');
await q("update project set proposed=false where id=$1", [NT]);
const NU = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('P-90-1','虚构新单元',$1,'paper',$2,true,false,'project') returning id", [P, NT])).id;
await call(D, 'select unsettle_tiers(2027)');
eq((await one('select proposed from project where id=$1', [NT])).proposed, true, '课题回到待评定');
eq((await one('select proposed, active from project where id=$1', [NU])), { proposed: false, active: true }, '下属研究单元不跟着改');

// ---------- 二、研究单元：待建 key、停滞、飞书任务没建成 ----------
const U1 = await mkUnit('DEMO-R-1');
t = (await todos(RES, 'unit_key_setup')).filter((r) => r.obj_id === U1);
eq(t.length, 0, 'No provisioning reminder before funding');
await q("insert into coin_quarter(q_start,total,rate,api_rate,gpu_price) values(center_quarter($1::date),1000,1,1,1)", [TODAY]);
const apiResource = (await one("insert into resource(kind,name,unit,active) values('api','Demo API','元',true) returning id")).id;
const keyTodos = async () => (await todos(RES, 'unit_key_setup')).filter(r => r.obj_id === U1);
await q("insert into api_grant(project_id,quota,coins,rate,q_start,bought_by,resource_id) select $1,10,10,1,center_quarter($2::date),$3,$4 from generate_series(1,2)", [U1,TODAY,P,apiResource]);
t = await keyTodos();
ok(t.length === 1 && /已有 API 额度/.test(t[0].title), 'Multiple grants produce one follow-up');
await q("insert into unit_key_op(project_id,op,created_by) values($1,'create',$2)", [U1,RES]);
eq((await keyTodos()).length, 0, 'Provisioning in progress suppresses manual action');
await q("update unit_key_op set status='failed',done_at=now() where project_id=$1", [U1]);
eq((await keyTodos()).length, 0, 'No duplicate setup task for a failed creation');
eq((await todos(RES, 'unit_key_failed')).length, 1, 'Keep the dedicated failure notice');
await q("insert into unit_key_op(project_id,op,created_by,created_at) values($1,'create',$2,now()+interval '1 second')", [U1,RES]);
eq((await todos(RES, 'unit_key_failed')).length, 0, 'Retry supersedes the failed attempt');
eq((await keyTodos()).length, 0, 'Retry in progress needs no manual setup');
await q("update unit_key_op set status='done',done_at=now() where project_id=$1 and status='open'", [U1]);
eq((await keyTodos()).length, 1, 'A claimed success without a stored key needs follow-up');
eq((await todos(P, 'unit_key_setup')).length, 0, '负责人没有');
await q("insert into secret(owner_kind,owner_id,cipher,hint) values('unit',$1,'x','abcd')", [U1]);
eq((await todos(RES, 'unit_key_setup')).filter((r) => r.obj_id === U1).length, 0, '建了 key 就消失');

t = (await todos(P, 'unit_stalled')).filter((r) => r.obj_id === U1);
ok(t.length === 1 && /有一期没有达到「有推进」，本期停滞/.test(t[0].title) && t[0].link === `#/unit/${U1}/biweekly`, '停滞的负责人有待办');
const U2 = await mkUnit('DEMO-R-2');
await q("insert into biweekly_report(project_id,period_start,question,done,changed_judgment,next_plan,submitted_by) values($1,'2026-12-21','虚构','虚构','虚构','虚构',$2)", [U2, P]);
eq((await todos(P, 'unit_stalled')).filter((r) => r.obj_id === U2).length, 0, '按期登记的不列');

await q("insert into biweekly_task(project_id,period_start,user_id,state,attempts) values($1,$2,$3,'failed',0)", [U1, TODAY, P]);
t = (await todos(P, 'biweekly_task_failed')).filter((r) => r.obj_id === U1);
ok(t.length === 1 && /飞书任务没建成.*请直接在正则登记/.test(t[0].title), '建任务连续没成的负责人有待办');
await q("insert into biweekly_report(project_id,period_start,question,done,changed_judgment,next_plan,submitted_by) values($1,$2,'虚构','虚构','虚构','虚构',$3)", [U1, TODAY, P]);
eq((await todos(P, 'biweekly_task_failed')).length, 0, '登记后消失');

// ---------- 三、试做 ----------
const mk = async (start, end, due) => (await one(
  "insert into trial(project_id,user_id,person_id,mentor_id,start_on,end_on,task_title,task_detail,task_due) values($1,$2,$3,$4,$5,$6,'虚构小任务','虚构交付',$7) returning id",
  [U2, IN, await pid(IN), MT, start, end, due])).id;
const TR1 = await mk('2026-12-30', '2027-01-29', '2027-01-08');
t = (await todos(IN, 'trial_member')).filter((r) => r.obj_id === TR1);
ok(t.length === 1 && /试做首个小任务：「DEMO-R-2」的「虚构小任务」/.test(t[0].title), '本人：首个小任务');
ok((await todos(MT, 'trial_guide')).some((r) => r.obj_id === TR1), '指导人：跟进');
await q("update trial set mid_at=now(), mid_note='虚构进展' where id=$1", [TR1]);
eq((await todos(IN, 'trial_member')).filter((r) => r.obj_id === TR1).length, 0, '交了进展、未到三周的，本人暂无待办');
ok((await todos(MT, 'trial_feedback')).some((r) => r.obj_id === TR1) && !(await todos(MT, 'trial_guide')).some((r) => r.obj_id === TR1), '指导人：待反馈');
await q('update trial set status=$2 where id=$1', [TR1, 'done']);
const TR2 = await mk('2026-12-10', '2027-01-09', '2026-12-20');
t = (await todos(IN, 'trial_member')).filter((r) => r.obj_id === TR2);
ok(t.length === 1 && /试做期满交付/.test(t[0].title), '满三周：本人交期满交付');
await q("update trial set final_at=now(), final_note='虚构交付' where id=$1", [TR2]);
ok((await todos(MT, 'trial_conclude')).some((r) => r.obj_id === TR2) && (await todos(IN, 'trial_member')).length === 0, '交了就转指导人给结论');
eq((await one("select tag from todo_kind where kind='trial_conclude'")).tag, '待结论', '试做期满待结论也上每日卡片');

// ---------- 四、阶段稿报告：散会后待结束讨论；结束、挂回记事件；场次取消改挂下一场 ----------
const SEM = (await one('select code from seminar order by code limit 1')).code;
await q('insert into seminar_organizer(seminar,user_id) values($1,$2)', [SEM, ORG]);
const ev = (await one("insert into attend_event(kind,seminar,held_on,ended_at,recorded_by) values('seminar',$1,$2,now(),$3) returning id", [SEM, TODAY, ORG])).id;
const sn = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,$2,1,'https://example.com/s',$3) returning id", [U2, TODAY, IN])).id;
const px = (await one("insert into snapshot_pitch(snapshot_id,seminar,status,meeting_id,decided_at) values($1,$2,'accepted',$3,now()) returning id", [sn, SEM, ev])).id;
t = await todos(ORG, 'pitch_close');
ok(t.length === 1 && t[0].obj_id === px && /散会后待结束讨论：研究单元「DEMO-R-2」第 1 次阶段稿/.test(t[0].title), '组织者有「待结束讨论」');
await call(ORG, 'select close_pitch($1)', [px]);
ok((await todos(ORG, 'pitch_close')).length === 0 && await events('pitch', px, 'closed') === 1, '结束讨论记事件，待办消失');
await call(ORG, 'select pitch_to_meeting($1,$2)', [px, ev]);
eq((await one('select status from snapshot_pitch where id=$1', [px])).status, 'accepted');
ok(await events('pitch', px, 'reopened') === 1 && await said(IN, /报告重新挂上场次.*第 1 次阶段稿已由组织者挂回/), '办结后挂回：记事件并告诉提交人');
ok(await said(P, /报告重新挂上场次/), '负责人也知道');

const m1 = (await one("insert into meeting_session(kind,seminar,held_on,status,starts_at,minutes,cfp_until) values('seminar',$1,'2027-01-06','scheduled','2027-01-06T20:00:00+08',60,'2027-01-06T18:00:00+08') returning id", [SEM])).id;
const m2 = (await one("insert into meeting_session(kind,seminar,held_on,status,starts_at,minutes,cfp_until) values('seminar',$1,'2027-01-13','scheduled','2027-01-13T20:00:00+08',60,'2027-01-13T18:00:00+08') returning id", [SEM])).id;
const sn2 = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,$2,1,'https://example.com/s2',$3) returning id", [U1, TODAY, IN2])).id;
const px2 = (await one("insert into snapshot_pitch(snapshot_id,seminar,status,session_id) values($1,$2,'pending',$3) returning id", [sn2, SEM, m1])).id;
await q("update meeting_session set status='cancelled' where id=$1", [m1]);
eq((await one('select session_id from snapshot_pitch where id=$1', [px2])).session_id, m2, '改挂到下一场');
ok(await events('pitch', px2, 'rescheduled') === 1 && await said(IN2, /已改挂到 01-13 那一场/), '记事件并告诉提交人');
await q("update meeting_session set status='cancelled' where id=$1", [m2]);
eq((await one('select session_id from snapshot_pitch where id=$1', [px2])).session_id, null, '没有下一场的先空着');
ok(await said(IN2, /还没有排出下一场/), '如实告诉');

// ---------- 五、双选提醒带对象；关上在招募关闭意向 ----------
const U3 = await mkUnit('DEMO-R-3');
const it = (await one("insert into recruit_interest(project_id,user_id,person_id,note) values($1,$2,$3,'虚构意向') returning id", [U3, IN2, await pid(IN2)])).id;
await call(HR, 'select send_selection_reminders()');
const ob = await one("select obj_kind, obj_id, payload from feishu_outbox where user_id=$1 and payload->>'selection_reminder'='contact'", [IN2]);
eq([ob.obj_kind, ob.obj_id], ['interest', it], '表达过意向的：卡片挂意向编号');
const obo = await one("select obj_kind, obj_id from feishu_outbox where user_id=$1 and payload->>'selection_reminder'='owner'", [P]);
eq([obo.obj_kind, obo.obj_id], ['interest', it], '负责人：挂收到的意向');
const obi = await one("select obj_kind, obj_id from feishu_outbox where user_id=$1 and payload->>'selection_reminder'='apply'", [IN]);
eq([obi.obj_kind, obi.obj_id], ['person', await pid(IN)], '还没有意向的：挂人员档案');
await call(P, 'select set_unit_recruiting($1,false)', [U3]);
eq((await one('select status from recruit_interest where id=$1', [it])).status, 'closed', '关上在招募，意向随之关闭');
ok(await said(IN2, /意向关闭：研究单元「DEMO-R-3」已关上招募/) && await events('unit', U3, 'recruiting_changed') === 1, '本人收到，记事件');
await call(P, 'select set_unit_recruiting($1,true)', [U3]);
const it2 = (await one("insert into recruit_interest(project_id,user_id,person_id,note) values($1,$2,$3,'虚构意向二') returning id", [U3, IN, await pid(IN)])).id;
await call(D, 'select set_unit_recruiting($1,false)', [U3]);
ok(await said(P, /在招募已由 虚构中心负责人 关上，开着的 1 条意向随之关闭/), '别人关上的，负责人知道');
eq((await one('select status from recruit_interest where id=$1', [it2])).status, 'closed');

// ---------- 六、ARR 担保挂投稿；录用后待交录用稿；成果等级挂到论文 ----------
await q("insert into arr_cycle(name) values('虚构轮')");
await q('insert into arr_sponsor(user_id,qualified,quota) values($1,true,2)', [SP]);
const claim = (await call(P, 'select ask_arr($1,$2) id', [U2, SP]))[0].id;
const sub = (await one("insert into submission(project_id,relation,venue,cycle,forum,title,status) values($1,'self','ACL ARR 2027 February','2027-01-01','demoForum01','虚构论文','review') returning id", [U2])).id;
eq((await one('select submission_id from arr_claim where id=$1', [claim])).submission_id, sub, '登记 ARR 投稿即挂上担保');
ok(await said(SP, /ARR 担保已对上投稿.*「虚构论文」/), '担保人知道用在哪篇');
ok((await call(P, 'select submission_title, can_link from api.arr_claim where id=$1', [claim]))[0].submission_title === '虚构论文', '页面看得到');
const subOther = (await one("insert into submission(project_id,relation,venue,cycle,forum,title) values($1,'self','虚构会','2027-01-01','demoForum02','别的') returning id", [U1])).id;
await raises(/只能挂本研究单元的投稿/, () => call(P, 'select link_arr_submission($1,$2)', [claim, subOther]));
await raises(/由研究单元负责人或人事岗/, () => call(X, 'select link_arr_submission($1,null)', [claim]));
await call(P, 'select link_arr_submission($1,null)', [claim]);
eq((await one('select submission_id from arr_claim where id=$1', [claim])).submission_id, null, '负责人可以解开');

await q("update submission set status='accepted' where id=$1", [sub]);
const ach = (await one('select a.id from achievement a join milestone m on m.id=a.accept_id where m.submission_id=$1', [sub])).id;
t = (await todos(P, 'accept_final')).filter((r) => r.obj_id === ach);
ok(t.length === 1 && /论文已录用，待交录用稿：「虚构论文」/.test(t[0].title), '录用后负责人有「交录用稿」');
await q('update achievement set final_at=now() where id=$1', [ach]);
eq((await todos(P, 'accept_final')).length, 0, '交了就消失');

await q("insert into outcome(project_id,level,link,submitted_by,checked_at,checked_by) values($1,1,'https://arxiv.org/abs/0000.00001',$2,now(),$3)", [U2, P, EV]);
const oc = (await call(P, "select submit_outcome($1,3,'https://example.com/paper',null,null,$2) id", [U2, ach]))[0].id;
eq((await one('select achievement_id, level from outcome where id=$1', [oc])), { achievement_id: ach, level: 3 }, '成果等级挂到具体论文');
await raises(/不是本研究单元的成果/, () => call(P, "select submit_outcome($1,3,'https://example.com/p',null,null,$2)", [U1, ach]));
const oc0 = (await call(P, "select submit_outcome($1,4,'https://example.com/p4','虚构会',null) id", [U2]))[0].id;
eq((await one('select achievement_id from outcome where id=$1', [oc0])).achievement_id, null, '不挂论文的照旧');

// ---------- 七、主线：按成果记录自动认定 ----------
const pP = await pid(P);
const done = async (code) => !!(await one('select 1 x from path_done where person_id=$1 and task_code=$2', [pP, code]));
ok(!(await done('rs-units')), '一个研究单元有成果时还不够');
await q("insert into outcome(project_id,level,link,submitted_by,checked_at,checked_by) values($1,1,'https://arxiv.org/abs/0000.00002',$2,now(),$3)", [U1, P, EV]);
ok(await done('rs-units'), '课题之下两个研究单元有已核对成果：自动认定');
ok((await one("select note, confirmed_by from path_done where person_id=$1 and task_code='rs-units'", [pP])).note === '中台自动', '记为中台自动');
for (const [i, v] of [['1', '虚构会议一'], ['2', '虚构会议二']].entries()) {
  const a = (await one("insert into achievement(project_id,title,venue) values($1,$2,$3) returning id", [U2, '虚构会议论文' + i, v[1]])).id;
  await q('insert into achievement_author(achievement_id,user_id) values($1,$2)', [a, P]);
}
ok(!(await done('rs-conf')), '会议论文两篇不够');
await q('insert into achievement_author(achievement_id,user_id) values($1,$2)', [ach, P]);
ok(await done('rs-conf'), '第三篇署名后自动认定会议论文');
ok(!(await done('rs-journal')), '没有期刊论文');
const ja = (await one("insert into achievement(project_id,title,venue) values($1,'虚构期刊论文','IEEE Transactions on Demo') returning id", [U2])).id;
await q('insert into achievement_author(achievement_id,user_id) values($1,$2)', [ja, P]);
ok(await done('rs-journal'), '期刊论文按去向认定');
await raises(/已确认过/, () => call(D, "select confirm_path_task($1,'rs-units')", [pP]));

// ---------- 八、本人离开中心：考核撤回，考核人知道 ----------
const pIN = await pid(IN);
const asx = (await one("insert into assessment(person_id,kind,period_start,status) values($1,'ra','2026-12-21','examining') returning id", [pIN])).id;
await q('insert into assessment_examiner(assessment_id,user_id) values($1,$2)', [asx, MT]);
await q("select emit_event('person',$1,'left','active','left','{}'::jsonb)", [pIN]);
eq((await one('select status from assessment where id=$1', [asx])).status, 'withdrawn', '考核随之撤回');
ok(await said(MT, /虚构实习 已离开中心，RA 考核随之撤回，你不用再考核/), '考核人收到');

// ---------- 九、每类新待办都有标签，上每日卡片 ----------
for (const k of ['tier_decide', 'tier_detail', 'unit_key_setup', 'unit_stalled', 'biweekly_task_failed', 'trial_member', 'trial_feedback', 'pitch_close', 'accept_final'])
  ok((await one('select daily from todo_kind where kind=$1', [k]))?.daily, `${k} 有每日卡片写法`);

console.log(`link3-r: ${n} assertions passed`);
await db.close();
