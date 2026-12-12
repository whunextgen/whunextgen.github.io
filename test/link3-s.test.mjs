// 联动修补第三轮 s 线（0560）：人事与学期考核。新面孔登录记事件、同名唯一的原档案照旧对上；确认在岗通知本人并发起入职；
// 加入记身份变化；待定规则的两个参数默认维持现状；结果信正文由人事岗或中心负责人确认；面试官、经费项目可交接；
// 名单移出私信负责人；离开作废合同提醒；到期提醒派入职经办；出勤只记签到；嘉许可撤回；个人信息链接私信本人；
// 改进目标未达成的后续。只用虚构人员和数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
let k = 0;
const user = async (name, role = 'member') => (await one("insert into app_user(name,role,active,feishu_open_id) values($1,$2,true,$3) returning id", [name, role, `ou_testsline${String(++k).padStart(2, '0')}`])).id;
const person = async (u, name, kind = null) => (await one("insert into person(name,user_id,status,joined_on,kind) values($1,$2,'active','2026-01-01',$3) returning id", [name, u, kind])).id;
const sent = async (u, like) => (await one("select count(*)::int c from feishu_outbox where user_id=$1 and payload->>'text' like $2", [u, like])).c;
const events = async (kind, id, ev) => (await one('select count(*)::int c from object_event where obj_kind=$1 and obj_id=$2 and event=$3', [kind, id, ev])).c;

const D = await user('虚构主任', 'director'), H = await user('虚构人事'), H2 = await user('虚构人事二');
for (const u of [H, H2]) await q("insert into rbac_grant(user_id,role_id,from_date,granted_by) select $1, id, '2026-01-01', $2 from rbac_role where code='hr'", [u, D]);
await person(D, '虚构主任'); await person(H, '虚构人事'); await person(H2, '虚构人事二');
// 改为已离开须经老师审批（0591）
const TCH = await user('虚构审批老师'); await person(TCH, '虚构审批老师', 'teacher');
const pendingAp = async (pid) => one("select a.id, a.revision from hr_approval a join hr_exit x on x.id=a.object_id where a.object_kind='exit' and a.state='pending' and x.person_id=$1", [pid]);
const decide = async (pid, decision, note = null) => { const ap = await pendingAp(pid);
  await call(TCH, "select hr_action('approval',$1,'decide',$2::jsonb,$3)", [ap.id, JSON.stringify({ decision, note }), ap.revision]); };
const leaveByRecord = async (pid, name) => {
  await call(H, "select save_person_record($1,null,$2,null,'left','2026-01-01',null,null,null,null,null,null,$3)", [pid, name, TCH]);
  await decide(pid, 'approved'); };

// ---------- 一、新面孔登录：记事件；姓名只作提示 ----------
{
  const u1 = await one("select * from login_feishu('ou_testsnew0001','虚构新面孔',null,'on_testsnew0001')");
  const p1 = await one('select * from person where user_id=$1', [u1.id]);
  ok(!u1.active && p1.status === 'pending', '新面孔：待确认档案，账号停用');
  eq(await events('person', p1.id, 'pending'), 1, '新面孔登录记 person.pending 事件');

  // 有同名、没有账号的原档案的，按姓名唯一对上，照旧启用，不建待确认档案
  const old0 = await one("insert into person(name,status,joined_on,kind) values('虚构原档案','active','2026-01-01','ri') returning id");
  const u0 = await one("select * from login_feishu('ou_testsnew0003','虚构原档案',null,'on_testsnew0003')");
  ok(u0.active && (await one('select user_id from person where id=$1', [old0.id])).user_id === u0.id, '同名唯一的原档案照旧按姓名对上');
  eq((await one("select count(*)::int c from object_event where obj_kind='person' and event='pending' and data->>'user_id'=$1", [u0.id])).c, 0, '对上原档案的不记 pending');

  // 飞书名与档案不同：待确认，人事并入已有档案
  const old = await one("insert into person(name,status,joined_on,kind) values('虚构旧档案','active','2026-01-01','ri') returning id");
  const u2 = await one("select * from login_feishu('ou_testsnew0002','虚构旧档案飞书名',null,'on_testsnew0002')");
  ok(!u2.active, '对不上的新登录账号不启用');
  ok(!!(await one("select 1 x from person where user_id=$1 and status='pending'", [u2.id])), '留一条待确认档案');
  // 并入已有档案 → confirmed：私信本人，没有入职办理的发起一条
  await call(H, 'select link_person($1,$2)', [old.id, u2.id]);
  ok((await one('select active from app_user where id=$1', [u2.id])).active, '并入后账号启用');
  eq(await events('person', old.id, 'confirmed'), 1, '并入记 person.confirmed');
  ok(await sent(u2.id, '你的人员档案已由人事确认%') === 1, '私信本人账号已启用');
  const ob = await one('select * from hr_onboarding where person_id=$1', [old.id]);
  ok(ob && ob.stage === 'profile' && ob.owner_id === H, '发起入职办理，经办人是确认的人事岗，直接进完善资料');
  eq((await one("select count(*)::int c from hr_work_item where object_kind='onboarding' and object_id=$1 and assignee_id=$2 and text='完善入职个人资料' and state='open'", [ob.id, u2.id])).c, 1, '本人待办「完善入职个人资料」');

  // 确认在岗（save_person_record）也一样
  await call(H, "select save_person_record($1,null,'虚构新面孔','ri','active','2026-12-01',null,null,null,null,null,null)", [p1.id]);
  eq(await events('person', p1.id, 'confirmed'), 1, '确认在岗记 person.confirmed');
  ok(await sent(u1.id, '你的人员档案已由人事确认%') === 1, '确认在岗私信本人');
  eq((await one('select count(*)::int c from hr_onboarding where person_id=$1', [p1.id])).c, 1, '确认在岗发起入职办理');
  // 再确认一次不重复发起
  await call(H, "select save_person_record($1,null,'虚构新面孔','ri','offroll','2026-12-01',null,null,null,null,null,null)", [p1.id]);
  eq((await one('select count(*)::int c from hr_onboarding where person_id=$1', [p1.id])).c, 1, '已有入职办理的不再发起');
}

// ---------- 二、加入记身份变化；待定规则的参数 ----------
{
  await q("insert into admission(year,name,kind,intro,recommender,status) values(2026,'虚构博士后','postdoc','虚构介绍',$1,'recommended'),(2026,'虚构助理','ra','虚构介绍',$1,'recommended')", [D]);
  await q("select set_config('app.uid',$1,false)", [H]);
  const pa = (await one("select admission_person(a) id from admission a where name='虚构博士后'")).id;
  const rc = await one('select * from rank_change where person_id=$1', [pa]);
  ok(rc && rc.to_rank === 'intern' && /加入中心/.test(rc.basis) && rc.pay_checked_at, '加入记一条身份变化，默认 Intern，不进核对工资职级待办');
  eq((await one('select rank from person where id=$1', [pa])).rank, 'intern', '博士后加入默认 Intern（待定规则维持现状）');
  await q(`update path_param set value='{"postdoc":"intern","ra":"assistant"}' where key='join_rank_by_kind'`);
  const pr = (await one("select admission_person(a) id from admission a where name='虚构助理'")).id;
  eq((await one('select rank from person where id=$1', [pr])).rank, 'assistant', '参数改了即按参数定身份');
  await q(`update path_param set value='{"postdoc":"intern","ra":"intern"}' where key='join_rank_by_kind'`);
  await q("select set_config('app.uid','',false)");

  // 身份变化与联席会议名单：参数默认关，不动名单
  const X = await user('虚构研究者'); const pX = await person(X, '虚构研究者');
  await q("insert into council_member(user_id,add_reason) values($1,'虚构原因')", [D]);
  await q("update path_param set value='true' where key='council_roster_on'"); // 0593：名单先录入再启用，启用后才按名单
  await call(D, "select set_rank($1,'researcher','虚构依据')", [pX]);
  eq((await one('select count(*)::int c from council_member where user_id=$1', [X])).c, 0, '参数关着：身份变化不改联席会议名单');
  await q("update path_param set value='true' where key='council_roster_follows_rank'");
  await call(D, "select set_rank($1,'rising_star','虚构依据二')", [pX]);
  eq((await one('select count(*)::int c from council_member where user_id=$1 and removed_at is null', [X])).c, 0, '升到另一个有表决权的身份，不重复加');
  await call(D, "select set_rank($1,'assistant','虚构依据三')", [pX]);
  eq((await one('select count(*)::int c from council_member where user_id=$1', [X])).c, 0, '原来不在名单里的降级不用移出');
  await call(D, "select set_rank($1,'pi','虚构依据四')", [pX]);
  eq((await one('select count(*)::int c from council_member where user_id=$1 and removed_at is null', [X])).c, 1, '参数开着：升为有表决权的身份即加入名单');
  await call(D, "select set_rank($1,'assistant','虚构依据五')", [pX]);
  eq((await one('select count(*)::int c from council_member where user_id=$1 and removed_at is null', [X])).c, 0, '降为没有表决权的身份即移出名单');
  await q("update path_param set value='false' where key='council_roster_follows_rank'");
  await q("update path_param set value='false' where key='council_roster_on'");
}

// ---------- 三、结果信正文：人事岗或中心负责人确认后才发 ----------
{
  const A0 = await user('虚构普通成员');
  const queue = async (uid) => { await q("select set_config('app.uid',$1,false)", [uid]); try { return await q("select k_queue_mail('result','hr_mail_tpl_decline','cand.one@example.com','虚构候选人',null,null,null,'decline:s-test') id"); } finally { await q("select set_config('app.uid','',false)"); } };
  eq((await queue(H))[0].id, null, '正文没确认前不发');
  const rows = await call(H, 'select * from api.hr_mail_tpl order by sort');
  ok(rows.length === 3 && rows.every((r) => !r.enabled && r.draft), '人事岗看得到三种信未启用及建议正文');
  await raises(/人事岗（招聘）或中心负责人/, () => call(A0, "select set_hr_mail_tpl('hr_mail_tpl_decline','申请结果通知','虚构正文')"));
  await call(H, "select set_hr_mail_tpl('hr_mail_tpl_decline','申请结果通知',$1)", [(rows[0].draft)]);
  ok((await call(H, "select enabled from api.hr_mail_tpl where key='hr_mail_tpl_decline'"))[0].enabled, '确认后启用');
  ok((await queue(H))[0].id, '确认后排得进结果信');
  ok((await one("select body from hr_invitation where ref='decline:s-test'")).body.includes('虚构候选人'), '正文换上候选人姓名');
}

// ---------- 四、交接：面试官、经费项目 ----------
const A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构博士丙'), E = await user('虚构博士戊');
const pA = await person(A, '虚构甲'), pB = await person(B, '虚构乙'), pC = await person(C, '虚构博士丙', 'phd'); await person(E, '虚构博士戊', 'phd');
{
  const app = (await one("insert into hr_application(candidate_name,kind,owner_id,second_manager_id,approver_id,judge1_id,judge2_id,state) values('虚构候选人二','ra',$1,$1,$1,$2,$3,'judge1') returning id", [H, C, E])).id;
  await q("insert into hr_work_item(text,assignee_id,object_kind,object_id) values('第一位面试官选择可用时段',$1,'application',$2)", [C, app]);
  eq((await one("select title from v_owned_by where person_id=$1 and obj_kind='hr_interviewer'", [pC])).title, '面试官：虚构候选人二', '面试官列进名下对象');
  await raises(/在岗博士/, () => q("select handover_reassign('hr_interviewer',$1,$2,$3)", [app, C, A]));
  await raises(/另一位面试官/, () => q("select handover_reassign('hr_interviewer',$1,$2,$3)", [app, C, E]));
  const F = await user('虚构博士己'); await person(F, '虚构博士己', 'phd');
  ok(/面试官已改为你/.test((await one("select handover_reassign('hr_interviewer',$1,$2,$3) r", [app, C, F])).r), '指定在岗博士接手面试官');
  const a2 = await one('select judge1_id, judge2_id from hr_application where id=$1', [app]);
  ok(a2.judge1_id === F && a2.judge2_id === E, '面试官改到接手人');
  eq((await one("select count(*)::int c from hr_work_item where object_kind='application' and object_id=$1 and assignee_id=$2 and state='open'", [app, F])).c, 1, '未办的选时事项转给接手人');
  eq((await one("select count(*)::int c from hr_work_item where object_kind='application' and object_id=$1 and assignee_id=$2 and state='open'", [app, C])).c, 0, '原面试官的事项办结');

  const tpl = (await one('select id from card_template limit 1'))?.id ?? (await one("insert into card_template(code,name) values('ZS','虚构模板') returning id")).id;
  const fp = (await one("insert into fund_project(name,template_id,owner_id) values('虚构经费项目',$1,$2) returning id", [tpl, A])).id;
  ok(!!(await one("select 1 x from v_owned_by where person_id=$1 and obj_kind='fund_project' and obj_id=$2", [pA, fp])), '经费项目列进名下对象');
  ok(/经费项目/.test((await one("select handover_reassign('fund_project',$1,$2,$3) r", [fp, A, B])).r), '指定接手人');
  eq((await one('select owner_id from fund_project where id=$1', [fp])).owner_id, B, '经费项目负责人改为接手人');
}

// ---------- 五、名单移出私信负责人 ----------
{
  const topic = (await one("insert into project(code,name,kind,owner_id,layer) values('T-S1','虚构课题','project',$1,'big') returning id", [D])).id;
  const unit = (await one("insert into project(code,name,kind,owner_id,layer,parent_id,recruiting) values('U-S1','虚构单元','project',$1,'paper',$2,false) returning id", [B, topic])).id;
  const m = (await one("insert into project_member(project_id,user_id,person_id,joined_on,added_by) values($1,$2,$3,'2026-01-01',$4) returning id", [unit, A, pA, B])).id;
  await q("select set_config('app.uid',$1,false)", [H]);
  await q("update project_member set left_on='2026-12-10' where id=$1", [m]);
  await q("select set_config('app.uid','',false)");
  ok(await sent(B, '名单变动：虚构甲 已移出研究单元「虚构单元」的名单%') === 1, '不是负责人移出的，私信负责人');
  const m2 = (await one("insert into project_member(project_id,user_id,person_id,joined_on,added_by) values($1,$2,$3,'2026-12-11',$4) returning id", [unit, A, pA, B])).id;
  await q("select set_config('app.uid',$1,false)", [B]);
  await q("update project_member set left_on='2026-12-11' where id=$1", [m2]);
  await q("select set_config('app.uid','',false)");
  ok(await sent(B, '名单变动：%') === 1, '负责人自己移出的不再私信');
}

// ---------- 六、合同提醒：派入职经办；离开作废 ----------
{
  const G = await user('虚构庚'); const pG = await person(G, '虚构庚');
  await q("insert into hr_onboarding(person_id,owner_id,stage) values($1,$2,'contract')", [pG, H2]);
  const rec = (await one("insert into hr_record(person_id,kind,data) values($1,'contract','{}') returning id", [pG])).id;
  await q("insert into hr_reminder(record_id,person_id,kind,due_on) values($1,$2,'join_month',app_today())", [rec, pG]);
  const recA = (await one("insert into hr_record(person_id,kind,data) values($1,'contract','{}') returning id", [pB])).id;
  await q("insert into hr_reminder(record_id,person_id,kind,due_on) values($1,$2,'end_month',app_today() + 30)", [recA, pB]);
  await q('select hr_process_due_v3()');
  eq((await one("select assignee_id from hr_work_item where object_kind='record' and object_id=$1", [rec])).assignee_id, H2, '到期提醒派给此人的入职经办');
  // 乙离开：没到期的提醒作废
  await leaveByRecord(pB, '虚构乙');
  eq((await one('select state from hr_reminder where record_id=$1', [recA])).state, 'cancelled', '离开时没到期的合同提醒作废');
  // 庚离开：已派的提醒事项办结
  await leaveByRecord(pG, '虚构庚');
  eq((await one("select state from hr_work_item where object_kind='record' and object_id=$1", [rec])).state, 'done', '离开时已派的提醒事项办结');
}

// ---------- 七、出勤只记签到 ----------
await raises(/签到为准/, () => q(`insert into hr_record(person_id,kind,data) values($1,'attendance','{"status":"leave","meeting":"虚构会","date":"2026-12-01"}')`, [pA]));
await raises(/签到为准/, () => q(`insert into hr_record(person_id,kind,data) values($1,'attendance','{"status":"absent","meeting":"虚构会","date":"2026-12-01"}')`, [pA]));
ok(!!(await one(`insert into hr_record(person_id,kind,data) values($1,'attendance','{"status":"not_signed","meeting":"虚构会","date":"2026-12-01"}') returning id`, [pA])), '未签到可以记');

// ---------- 八、嘉许撤回 ----------
{
  const P1 = await user('虚构嘉许甲'), P2 = await user('虚构嘉许乙'), P3 = await user('虚构嘉许丙');
  await call(P1, "select give_praise($1,'li','虚构原因')", [P2]);
  await call(P1, "select give_praise($1,'zhen',null)", [P3]);
  await raises(/至多给出两次/, () => call(P1, "select give_praise($1,'yuan',null)", [P2]));
  const pid = (await one('select id from praise where from_user=$1 and to_user=$2', [P1, P2])).id;
  await raises(/自己给出的/, () => call(P2, 'select withdraw_praise($1)', [pid]));
  await call(P1, 'select withdraw_praise($1)', [pid]);
  eq((await one('select count(*)::int c from praise where id=$1', [pid])).c, 0, '给出人撤回嘉许');
  eq(await events('praise', pid, 'withdrawn'), 1, '撤回记事件');
  await call(P1, "select give_praise($1,'yuan',null)", [P2]);
  eq((await one('select count(*)::int c from praise where from_user=$1', [P1])).c, 2, '撤回后本期可以再给一次');
}

// ---------- 九、个人信息链接私信本人 ----------
{
  const tok = 'a'.repeat(64), h = createHash('sha256').update(tok).digest('hex');
  await call(H, 'select hr_private_link($1,$2)', [pA, h]);
  await raises(/失效/, () => call(H, 'select hr_private_link_send($1,$2)', [pA, 'b'.repeat(64)]));
  eq((await call(H, 'select hr_private_link_send($1,$2) r', [pA, tok]))[0].r, true, '链接私信发给本人');
  const msg = await one("select payload from feishu_outbox where user_id=$1 and payload->>'text' like '请填写入职个人资料%' order by id desc limit 1", [A]);
  eq(msg.payload.url, '#/hr-personal/' + tok, '私信带上填写链接');
}

// ---------- 十、学期考核：改进目标未达成 ----------
{
  const R = await user('虚构考核人'); await person(R, '虚构考核人');
  const T = await user('虚构被考核'); const pT = await person(T, '虚构被考核');
  await q("insert into term_review(term,person_id,user_id,track,status,conclusion,goals,goals_due,goals_met,created_at,goals_at) values('2026春',$1,$2,'collab','done','improve','虚构目标','2026-06-01',false,'2026-03-01','2026-06-02')", [pT, T]);
  const tr = (await one("insert into term_review(term,person_id,user_id,track,status,conclusion,goals,goals_due,created_at) values('2026秋',$1,$2,'collab','done','improve','虚构目标二','2026-12-10','2026-09-01') returning id", [pT, T])).id;
  await q('insert into term_reviewer(review_id,user_id,signed_at) values($1,$2,now())', [tr, R]);
  await call(R, 'select check_term_goals($1,false,null)', [tr]);
  eq(await events('term_review', tr, 'goals_checked'), 1, '记录改进目标记事件');
  ok(await sent(D, '学期考核：虚构被考核 在 2026秋 学期考核中的改进目标未达成。已连续两次%') === 1, '主持人收到私信：连续两次');
  eq((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='s_term_goals_twice' and obj_id=$2", [D, tr])).c, 1, '主持人待办列出待议');
  await q("insert into motion(category,title,body,proposer_id,threshold,ballot,status,ref_kind,ref_id) values('removal','虚构退组建议','x',$1,'two_thirds','secret','proposed','removal',$2)", [D, pT]);
  eq((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='s_term_goals_twice'", [D])).c, 0, '提出建议退组后待办消失');
}

// ---------- 十一、档案改为已离开经老师审批（0591） ----------
{
  const K = await user('虚构辛'); const pK = await person(K, '虚构辛');
  await raises(/须经老师审批/, () => call(H, "select save_person_record($1,null,'虚构辛',null,'left','2026-01-01',null,null,null,null,null,null)", [pK]));
  await raises(/以后的/, () => call(H, "select save_person_record($1,null,'虚构辛',null,'left','2026-01-01',app_today()+5,null,null,null,null,null,$2)", [pK, TCH]));
  await call(H, "select save_person_record($1,null,'虚构辛',null,'left','2026-01-01',null,null,null,null,null,'虚构备注',$2)", [pK, TCH]);
  const p0 = await one('select status, note from person where id=$1', [pK]);
  ok(p0.status === 'active' && p0.note === '虚构备注', '提交审批后档案状态不变，其余改动照存');
  ok((await one('select active from app_user where id=$1', [K])).active, '批准前账号照常');
  const x0 = await one("select * from hr_exit where person_id=$1", [pK]);
  ok(x0.state === 'pending' && x0.via === 'record' && x0.approver_id === TCH && x0.owner_id === H, '建离开登记送老师审批');
  eq((await one("select count(*)::int c from hr_work_item where object_kind='exit' and object_id=$1 and assignee_id=$2 and state='open'", [x0.id, TCH])).c, 1, '老师待办「审批离职登记」');
  await raises(/办理中的离开登记/, () => call(H, "select save_person_record($1,null,'虚构辛',null,'left','2026-01-01',null,null,null,null,null,null,$2)", [pK, TCH]));
  // 不批准：档案照旧，人事收到私信
  await decide(pK, 'rejected', '虚构理由');
  ok((await one('select status from person where id=$1', [pK])).status === 'active' && (await one('select active from app_user where id=$1', [K])).active, '不批准：档案和账号照旧');
  ok(await sent(H, '离开登记未获老师批准：虚构辛 的人员档案保持原样%虚构理由%') === 1, '不批准时人事收到私信');
  // 再提交并批准：按离开日期离开，停账号
  await call(H, "select save_person_record($1,null,'虚构辛',null,'left','2026-01-01',null,null,null,null,null,null,$2)", [pK, TCH]);
  await decide(pK, 'approved');
  const p1 = await one('select status, left_on from person where id=$1', [pK]);
  ok(p1.status === 'left' && p1.left_on, '批准后登记为离开');
  ok(!(await one('select active from app_user where id=$1', [K])).active, '批准后账号停用');
  eq((await one("select data->>'via' v from object_event where obj_kind='person' and obj_id=$1 and event='left'", [pK])).v, 'record', 'person.left 记途径 record');
  ok(await sent(H, '离开登记已获老师批准：虚构辛%') === 1, '批准后人事收到私信');
}

console.log(`link3-s: ${n} passed`);
