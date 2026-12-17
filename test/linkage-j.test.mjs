// 联动修补第二轮 j 线（0460–0461）：负责人到底。离开时排期人、提案人、组内宣传审批人、资料保管人、视频会议主持人、
// 招录与入职经办都列进交接单，指定接手人即改派；交接完成告诉经办人；质疑队员离开移出队伍；工资草稿剔除离开的人；
// 人员经费排布待办；收款信息只在导出发放表时读并记录。只用虚构人员和数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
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
const user = async (name, role = 'member') => (await one("insert into app_user(name,role,active,feishu_open_id) values($1,$2,true,$3) returning id", [name, role, `ou_testjline${String(++k).padStart(2, '0')}`])).id;
const person = async (u, name) => (await one("insert into person(name,user_id,status,joined_on) values($1,$2,'active','2026-01-01') returning id", [name, u])).id;
const sent = async (u, like) => (await one("select count(*)::int c from feishu_outbox where user_id=$1 and payload->>'text' like $2", [u, like])).c;

const D = await user('虚构主任', 'director'), H = await user('虚构人事'), H2 = await user('虚构人事二'), F = await user('虚构财务', 'finance');
for (const u of [H, H2]) await q("insert into rbac_grant(user_id,role_id,from_date,granted_by) select $1, id, '2026-01-01', $2 from rbac_role where code='hr'", [u, D]);
const A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙');
const pA = await person(A, '虚构甲'), pB = await person(B, '虚构乙'), pC = await person(C, '虚构丙');
await person(D, '虚构主任'); await person(H, '虚构人事'); await person(H2, '虚构人事二'); await person(F, '虚构财务');

// ---------- 一、甲名下的各种负责人身份 ----------
const sess = (await one("insert into meeting_session(kind,held_on,starts_at,minutes,status,scheduled_by) values('lecture','2027-03-01','2027-03-01T10:00:00+08',60,'scheduled',$1) returning id", [A])).id;
const mot = (await one("insert into motion(category,title,body,proposer_id,threshold,ballot,status) values('research','虚构议题','x',$1,'majority','open','proposed') returning id", [A])).id;
await q('update promotion_setting set approver_id=$1', [A]);
await q("insert into hr_private_settings(id,custodian_id) values(true,$1) on conflict(id) do update set custodian_id=excluded.custodian_id", [A]);
await q("update path_param set value=to_jsonb($1::text) where key='calendar_vc_owner'", [A]);
const app = (await one("insert into hr_application(candidate_name,kind,owner_id,second_manager_id,approver_id,judge1_id,state) values('虚构候选人','ra',$1,$2,$2,$3,'judge1') returning id", [A, H, C])).id;
await q("insert into hr_work_item(text,assignee_id,object_kind,object_id) values('虚构招录事项',$1,'application',$2)", [A, app]);
await q("insert into feedback_route(page,label,owner_id) values('j-page','虚构页面',$1) on conflict (page) do update set owner_id=excluded.owner_id", [A]);
const owned = (await call(H, 'select obj_kind from api.owned_by where person_id=$1', [pA])).map((r) => r.obj_kind);
for (const kd of ['session_scheduler', 'motion_proposer', 'promotion_approver', 'hr_custodian', 'vc_owner', 'hr_application_owner', 'feedback_route'])
  ok(owned.includes(kd), `名下对象列出 ${kd}`);
eq((await call(H, "select count(*)::int c from api.owned_by where person_id=$1 and obj_kind='hr_interviewer'", [pC]))[0].c, 1, '面试官也列出');

// 质疑队伍：甲在乙负责的研究单元的一条质疑队伍里
const topic = (await one("insert into project(code,name,kind,owner_id,layer) values('T-J1','虚构课题','project',$1,'big') returning id", [D])).id;
const unit = (await one("insert into project(code,name,kind,owner_id,layer,parent_id,recruiting) values('U-J1','虚构单元','project',$1,'paper',$2,false) returning id", [B, topic])).id;
const snap = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2026-11-09',1,'https://demo.feishu.cn/docx/DemoJLine',$2) returning id", [unit, B])).id;
const pit = (await one("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'cog','closed') returning id", [snap])).id;
const qy = (await one("insert into query(project_id,pitch_id,period_start,axis,body,raised_by,status,recorded_by) values($1,$2,'2026-11-09','ju','虚构质疑',$3,'open',$3) returning id", [unit, pit, D])).id;
await q("insert into query_member(query_id,user_id,from_period) values($1,$2,'2026-11-09'),($1,$3,'2026-11-09')", [qy, A, C]);

// 工资草稿：下个月里有甲
const grade = (await one("insert into pay_grade(track,grade,base) values('research','虚构九级',1000) returning id")).id;
{
  await q('update person set pay_grade_id=$1 where id in ($2,$3)', [grade, pA, pC]);
  await q("insert into salary_month(month) values('2027-01-01'),('2026-12-01')");
  await call(F, "select add_salary_line('2027-01-01',$1,null), add_salary_line('2027-01-01',$2,null), add_salary_line('2026-12-01',$1,null)", [pA, pC]);
}

// ---------- 二、甲离开：交接单列全 ----------
// 改为已离开须经老师审批（0591）：人事提交，老师批准后才离开
const TCH = (await one("insert into app_user(name,role,active,feishu_open_id) values('虚构审批老师','member',true,'ou_testteacher0591') returning id")).id;
await q("insert into person(name,user_id,status,joined_on,kind) values('虚构审批老师',$1,'active','2026-01-01','teacher')", [TCH]);
const leaveByRecord = async (by, pid, name, date) => {
  await call(by, "select save_person_record($1,null,$2,null,'left','2026-01-01',$3,null,null,null,null,null,$4)", [pid, name, date, TCH]);
  const ap = await one("select a.id, a.revision from hr_approval a join hr_exit x on x.id=a.object_id where a.object_kind='exit' and a.state='pending' and x.person_id=$1", [pid]);
  await call(TCH, `select hr_action('approval',$1,'decide','{"decision":"approved"}'::jsonb,$2)`, [ap.id, ap.revision]);
};
await leaveByRecord(H, pA, '虚构甲', '2026-12-10');
const ex = await one('select * from hr_exit where person_id=$1', [pA]);
const hv = await q('select id, obj_kind, obj_key from hr_handover where exit_id=$1', [ex.id]);
const item = (kd) => hv.find((h) => h.obj_kind === kd);
for (const kd of ['session_scheduler', 'motion_proposer', 'promotion_approver', 'hr_custodian', 'vc_owner', 'hr_application_owner', 'feedback_route'])
  ok(item(kd), `交接单列出 ${kd}`);

// 质疑队伍移出，份额按剩下的人算
eq((await q('select user_id from query_member where query_id=$1', [qy])).map((r) => r.user_id), [C], '离开的人移出质疑队伍');
eq(await sent(B, '质疑队伍变动：虚构甲%剩下的 1 人%'), 1, '告诉研究单元负责人');

// 工资草稿：离开当月照发，之后的删掉
{
  eq((await q("select month::text m from salary_line where person_id=$1 order by month", [pA])).map((r) => r.m), ['2026-12-01'], '离开以后月份的草稿工资条移出');
  ok(await sent(F, '人员离开：虚构甲%已从 2027-01 的工资草稿里移出%') >= 1, '告诉编工资表的人');
}

// ---------- 三、指定接手人即改派 ----------
const assign = (h, who) => call(H, "select hr_action('handover',$1,'assign',$2::jsonb,0)", [h.id, JSON.stringify({ assignee_id: who })]);
for (const kd of ['session_scheduler', 'motion_proposer', 'promotion_approver', 'vc_owner', 'hr_application_owner', 'feedback_route']) await assign(item(kd), B);
eq((await one('select scheduled_by from meeting_session where id=$1', [sess])).scheduled_by, B, '排期人改派');
eq((await one('select proposer_id from motion where id=$1', [mot])).proposer_id, B, '提案人改派');
eq((await one('select approver_id from promotion_setting')).approver_id, B, '组内宣传审批人改派');
eq((await one("select value #>> '{}' v from path_param where key='calendar_vc_owner'")).v, B, '视频会议主持人改派');
eq((await one('select owner_id from hr_application where id=$1', [app])).owner_id, B, '招录经办改派');
eq((await one("select count(*)::int c from hr_work_item where object_kind='application' and object_id=$1 and assignee_id=$2 and text='虚构招录事项' and state='open'", [app, B])).c, 1, '未办的人事事项一并转来');
eq((await one("select owner_id from feedback_route where page='j-page'")).owner_id, B, '反馈分工改派');
ok(await sent(B, '交接：虚构甲%（组内宣传改由你审批）%') === 1, '私信接手人写明改了什么');
// 资料保管人须是人事岗
await raises(/人事岗/, () => assign(item('hr_custodian'), C));
await assign(item('hr_custodian'), H2);
eq((await one('select custodian_id from hr_private_settings')).custodian_id, H2, '资料保管人改派');
// 再次改派：从上一位接手人转出
await assign(item('motion_proposer'), C);
eq((await one('select proposer_id from motion where id=$1', [mot])).proposer_id, C, '再次改派从上一位接手人转出');
await raises(/有效交接人|本人/, () => assign(item('feedback_route'), A));

// ---------- 四、交接完成告诉经办人 ----------
const done = (h, who) => call(who, "select hr_action('handover',$1,'complete',$2::jsonb,0)", [h.id, JSON.stringify({ note: '已办完' })]);
await done(item('promotion_approver'), B);
ok(await sent(ex.owner_id, '交接完成：虚构乙 已办完 虚构甲 的「组内宣传的审批人」，还有%') === 1, '交接完成私信经办人');
for (const h of await q('select h.id, h.assignee_id from hr_handover h where exit_id=$1 and not done', [ex.id])) {
  if (!h.assignee_id) await assign(h, B);
  await done(h, (await one('select assignee_id from hr_handover where id=$1', [h.id])).assignee_id);
}
ok(await sent(ex.owner_id, '交接完成：%已全部完成，可以办结离开') === 1, '全部完成时写明可办结');

// ---------- 五、负责人缺位进中心负责人待办 ----------
await q('update app_user set active=false where id=$1', [B]);
const gaps = (await q("select title from my_todo_all where user_id=$1 and kind='owner_gap'", [D])).map((r) => r.title);
ok(gaps.some((t) => t.startsWith('组内宣传没有在岗的审批人')), '审批人停用进待办');
ok(!gaps.some((t) => t.includes('「虚构页面」页面没有在岗的负责人')), '反馈分工不再用于定负责人，负责人停用不再进待办（0651）');
ok(gaps.some((t) => t.startsWith('中心日历视频会议的主持人账号已停用')), '视频会议主持人停用进待办');
await q('update app_user set active=true where id=$1', [B]);
eq((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='owner_gap'", [D])).c, 0, '恢复后待办消失');

// 免去助理岗位（0651）：移出助理岗名单，不再动反馈分工表，也不进待办
await q("insert into feedback_route(page,label,owner_id) values('j-page2','虚构页面二',$1) on conflict (page) do update set owner_id=excluded.owner_id", [C]);
await q("insert into assist_post(user_id,from_on,added_by) values($1,'2026-12-01',$2)", [C, D]);
const rm = (await one(`insert into motion(mtype,category,title,body,threshold,ballot,ref_kind,ref_id,status,proposer_id)
  values('main','removal','虚构免岗','x','majority','open','assist_removal',$1,'effective',$2) returning id`, [C, D])).id;
await call(D, 'select decide_assist_removal($1, true, null)', [rm]);
eq((await one("select owner_id from feedback_route where page='j-page2'")).owner_id, C, '免岗不再动反馈分工表');
eq((await one("select count(*)::int c from assist_post where user_id=$1 and ended_at is null", [C])).c, 0, '免岗后移出助理岗名单');
eq((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='owner_gap'", [D])).c, 0, '不进待办');

// ---------- 六、人员经费排布待办 ----------
await call(H, "select save_person_record($1,null,'虚构丙',null,'offroll','2026-01-01',null,null,null,null,null,null)", [pC]);
eq((await one("select reason, detail from payroll_check where person_id=$1 and done_at is null", [pC])), { reason: 'duty_changed', detail: '由在岗改为非编' }, '在岗改非编：开一条核对');
ok(await sent(C, '人员档案变动：你已由在岗改为非编%') === 1, '告诉本人');
ok((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='payroll_check' and obj_id=$2", [F, pC])).c === 1, '进能办劳务发放的人的待办');
eq((await call(B, 'select count(*)::int c from api.payroll_check'))[0].c, 0, '别人看不到');
const tpl = (await one("insert into card_template (code, name, locked) values ('JT','虚构模板',false) returning id")).id;
const card = (await one("insert into fund_card (card_no, name, template_id, start_date, cutoff_date, settle_date, end_rule, owner_id) values ('9-JLINE','虚构卡',$1,'2026-01-01','2027-12-31','2028-06-30','carry',$2) returning id", [tpl, D])).id;
const pt = (await one("insert into pay_type (name, subject_code) values ('虚构劳务','labor') returning id")).id;
await q('insert into staff_assignment (person_id, pay_type_id, month, card_id, amount) values ($1,$2,$3,$4,100)', [pC, pt, '2026-12-01', card]);
eq((await one("select done_note from payroll_check where person_id=$1", [pC])).done_note, '已排布劳务', '排上劳务自动办结');
await q("update person set kind='phd' where id=$1", [pB]);
await q("update person set kind='ra' where id=$1", [pB]);
const ck = await one("select id from payroll_check where person_id=$1 and done_at is null", [pB]);
ok(ck, '人员类别变动开一条核对');
await raises(/权限|无权/, () => call(B, 'select payroll_check_done($1, null)', [ck.id]));
await call(F, "select payroll_check_done($1, '不需要')", [ck.id]);
eq((await one('select done_note from payroll_check where id=$1', [ck.id])).done_note, '不需要', '点不需要办结');

// ---------- 七、D5：收款信息只在导出发放表时读，记一笔 ----------
await q("insert into hr_personal_private(person_id,sealed) values($1,'iv.tag.cipher')", [pC]);
await call(F, "select build_payroll('2026-12-01')");
const sheet = (await one("select sheet_id from staff_assignment where person_id=$1", [pC])).sheet_id;
await raises(/权限|无权/, () => call(B, 'select hr_private_payout($1, false)', [sheet]));
const po = (await call(F, 'select hr_private_payout($1, true) r', [sheet]))[0].r;
eq(po.rows.map((r) => [r.name, r.sealed, Number(r.amount)]), [['虚构丙', 'iv.tag.cipher', 100]], '发放表带上加密的收款信息');
eq((await q('select purpose from hr_private_read where person_id=$1', [pC])).map((r) => r.purpose), ['payout_export'], '每读一次记一行');
eq((await call(C, 'select count(*)::int c from api.hr_private_read'))[0].c, 1, '本人看得到谁读过');
eq((await call(B, 'select count(*)::int c from api.hr_private_read'))[0].c, 0, '别人看不到');
await call(F, "select post_payroll($1, '2026-12-20')", [sheet]);
ok(await sent(C, '2026-12 的虚构劳务已由学校入账发放') === 1, '入账告诉表上的人');

// ---------- 八、确认工资表剔除已离开的人 ----------
{
  await q("insert into salary_month(month) values('2027-02-01')");
  await q('update person set pay_grade_id=$1 where id=$2', [grade, pB]);
  await call(F, "select add_salary_line('2027-02-01',$1,null)", [pB]);
  await q("update person set status='left', left_on='2027-01-20' where id=$1", [pB]);
  ok((await one("select count(*)::int c from salary_line where person_id=$1 and month='2027-02-01'", [pB])).c === 0, '离开时已移出以后月份的草稿');
  await q("insert into salary_line (month, person_id, grade_id, grade_label, base, amount, created_by) select '2027-02-01', $1, $2, 'x', 1000, 1000, $3", [pB, grade, F]);
  await call(F, "select submit_salary_month('2027-02-01')");
  await call(D, "select director_decide_salary_month('2027-02-01', true, null)");
  await call(F, "select confirm_salary_month('2027-02-01')");
  eq((await one("select count(*)::int c from salary_line where person_id=$1 and month='2027-02-01'", [pB])).c, 0, '确认时剔除已离开的人');
  eq((await one("select data->>'removed_left' r from object_event where obj_kind='salary_month' and event='confirmed' order by id desc limit 1")).r, '虚构乙', '事件里写明剔除了谁');
}

console.log(`linkage-j: ${n} assertions passed`);
