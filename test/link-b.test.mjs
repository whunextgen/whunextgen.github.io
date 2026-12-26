// 人这条线（b，0360–0366）：候选人一步转加入申请；加入后自动入职、单元负责人任务、外部待办、person.joined；入职完成事件与通知；
// 资料保管人缺位兜底、经办人停用改派；级别变动核对基本工资；工资表确认生成经费卡排布、撤回删掉；退回劳务重交；set_staff 查档案状态；
// 发放表送出；面试日程排进日历待办；二面到点经办人待办；邮箱归属与附件保留期；档案统一校验；链接哈希兼容；离开登记撤销；
// join_tick 天数参数；待办来源。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid ?? '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (re, uid, sql, p = []) => { let e = null; try { await (uid === null ? q(sql, p) : as(uid, () => q(sql, p))); } catch (x) { e = x; } assert.ok(e, `应当报错：${sql}`); assert.match(e.message, re); n++; };
let seq = 0;
const user = async (name, role = 'member', grant = null) => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_demo_b_${++seq}`])).id;
  await q("insert into person(name,user_id,status,kind) values($1,$2,'active','phd')", [name, id]);
  if (grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, grant]);
  return id;
};
const msgs = async (uid) => (await q("select payload->>'text' t from feishu_outbox where user_id=$1 order by id", [uid])).map((r) => r.t);
await q("select set_config('app.today','2026-12-10',false)");

const D = await user('虚构中心负责人', 'director'), H = await user('虚构人事', 'member', 'hr'), H2 = await user('虚构人事二', 'member', 'hr');
const F = await user('虚构财务', 'finance'), U = await user('虚构单元负责人'), T = await user('虚构老师');
const topic0 = (await one("insert into project(code,name,owner_id,layer) values('ZT0','虚构课题零',$1,'big') returning id", [D])).id;
const unit = (await one("insert into project(code,name,owner_id,layer,parent_id) values('ZU1','虚构研究单元',$1,'paper',$2) returning id", [U, topic0])).id;

// ---------- 一、加入申请带拟加入的研究单元；建档自动入职、单元负责人任务、外部待办、person.joined ----------
const adm = (await as(H, () => one("select submit_admission('虚构新人甲','ri','虚构大学',null,'虚构推荐理由',null) v"))).v;
await raises(/在办的研究单元/, H, 'select set_admission_unit($1,$2)', [adm, '00000000-0000-0000-0000-000000000000']);
await as(H, () => q('select set_admission_unit($1,$2)', [adm, unit]));
assert.equal((await as(H, () => one('select unit_name from api.admission where id=$1', [adm]))).unit_name, '虚构研究单元'); n++;
assert.ok((await q("select 1 from center_decision where kind='admission' and ref_id=$1 and status='open'", [adm])).length === 1, '送中心负责人决定'); n++;
await as(D, () => q('select decide_admission($1,true,null)', [adm]));
const P = (await one('select person_id from candidate_join where id=$1', [adm])).person_id;
const ob = await one('select * from hr_onboarding where person_id=$1', [P]);
assert.ok(ob && ob.owner_id === H && ob.stage === 'notification', '建档后自动发起入职，经办人为送审的人事'); n++;
assert.ok(await one("select 1 from hr_work_item where object_kind='onboarding' and object_id=$1 and text='通知录用结果' and state='open'", [ob.id]), '入职首个经办事项'); n++;
await as(H, () => q('select confirm_onboard($1,null,null)', [P]));
const tk = await one('select t.* from candidate_join a join task t on t.id=a.unit_task_id where a.id=$1', [adm]);
assert.ok(tk && tk.assignee === D && tk.status === 'open' && /安排到研究单元/.test(tk.title), '中心负责人收到任务（0714）'); n++;
assert.ok((await msgs(D)).some((m) => /拟加入研究单元「虚构研究单元」/.test(m)), '中心负责人收到私信'); n++;
assert.deepEqual((await q("select system, action from person_ext_request where person_id=$1 and state='pending' order by system", [P])).map((r) => `${r.system}:${r.action}`), ['aldine:invite', 'website:add'], '排队 Aldine 邀请和网站人员条目'); n++;
const joined = await one("select * from object_event where obj_kind='person' and obj_id=$1 and event='joined'", [P]);
assert.ok(joined && joined.data.unit_id === unit && joined.data.onboarding_id === ob.id, 'person.joined 带拟加入的单元和入职办理'); n++;
assert.ok(await one("select 1 from object_event where obj_kind='onboarding' and obj_id=$1 and event='started'", [ob.id]), 'onboarding.started'); n++;
// 此人进名单：任务自动办结
const nu = (await one("insert into app_user(name,role,feishu_open_id) values('虚构新人甲','member','ou_demo_b_new') returning id")).id;
await q('update person set user_id=$1 where id=$2', [nu, P]);
await q("insert into project_member(project_id,user_id,person_id,joined_on) values($1,$2,$3,'2026-12-10')", [unit, nu, P]);
assert.equal((await one('select status from task where id=$1', [tk.id])).status, 'done', '进名单后任务自动办结'); n++;
await q("select person_ext_done(id,true,'虚构：已邀请') from person_ext_request where person_id=$1 and system='aldine'", [P]);
assert.equal((await one("select state from person_ext_request where person_id=$1 and system='aldine'", [P])).state, 'done', '外部同步回写'); n++;

// ---------- 入职完成：事件与通知；资料保管人缺位兜底 ----------
await q("update hr_onboarding set stage='contract', agreement_status='signed', confidentiality_status='signed', personnel_confirmed=true where id=$1", [ob.id]);
const rev = (await one('select revision from hr_onboarding where id=$1', [ob.id])).revision;
assert.equal((await as(H, () => one('select hr_material_access() v'))).v, true, '没设资料保管人时人事岗都能办合同'); n++;
await q('insert into hr_private_settings(id,custodian_id) values(true,$1)', [H2]);
assert.equal((await as(H, () => one('select hr_material_access() v'))).v, false, '设了且在用的保管人：只有他能办'); n++;
await q('update app_user set active=false where id=$1', [H2]);
assert.equal((await as(H, () => one('select hr_material_access() v'))).v, true, '保管人停用：兜底给人事岗'); n++;
await q('update app_user set active=true where id=$1', [H2]);
// 停用会撤销授权、改回启用不恢复（t0）：重新授权
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [H2]);
await q('delete from hr_private_settings');
await as(H, () => q("select hr_private_contract('upload',null,$1,$2)", [ob.id, JSON.stringify({ revision: rev, sealed: 'x', start: '2026-12-10', end: '2027-12-09', filename: 'c.pdf' })]));
assert.equal((await one('select stage from hr_onboarding where id=$1', [ob.id])).stage, 'completed'); n++;
assert.ok(await one("select 1 from object_event where obj_kind='onboarding' and obj_id=$1 and event='completed'", [ob.id]), 'onboarding.completed'); n++;
assert.ok((await msgs(nu)).some((m) => /入职办理已完成/.test(m)) && (await msgs(U)).some((m) => /入职办理已完成（拟加入研究单元「虚构研究单元」）/.test(m)), '入职完成通知本人和单元负责人'); n++;

// 经办人停用：hr_task 改派，入职经办人随之改
const adm2 = (await as(H, () => one("select submit_admission('虚构新人乙','ri',null,null,'虚构推荐理由',null) v"))).v;
await as(D, () => q('select decide_admission($1,true,null)', [adm2]));
const ob2 = await one('select o.* from hr_onboarding o join candidate_join a on a.person_id=o.person_id where a.id=$1', [adm2]);
await q('update app_user set active=false where id=$1', [H]);
await q("select set_config('app.uid',$1,false)", [D]);
await q("select hr_task($1,'onboarding',$2,'虚构：改派测试')", [H, ob2.id]);
const re = await one("select assignee_id from hr_work_item where object_id=$1 and text='虚构：改派测试'", [ob2.id]);
assert.ok(re.assignee_id !== H, '停用的经办人：事项改派'); n++;
assert.equal((await one('select owner_id from hr_onboarding where id=$1', [ob2.id])).owner_id, re.assignee_id, '入职经办人随之改'); n++;
await q('update app_user set active=true where id=$1', [H]);
// 停用会撤销授权、改回启用不恢复（t0）：重新授权
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [H]);

// ---------- 候选人一步转加入申请（按编号，不按邮箱） ----------
const other = (await one("insert into candidate(name,email,apply_kind,created_by) values('虚构别人','same@example.test','研究实习',$1) returning id", [H])).id;
const app = (await one("insert into hr_application(candidate_name,email,kind,owner_id,second_manager_id,approver_id,state,second_result,direction,second_start,second_end) values('虚构候选人丙','same@example.test','ri',$1,$2,$3,'onboarding','pass','人文',now()-interval '2 days',now()-interval '2 days'+interval '1 hour') returning id, revision", [H, H2, T]));
await raises(/经办人/, H2, 'select hr_admit_candidate($1,$2,null,null,null)', [app.id, app.revision]);
const adm3 = (await as(H, () => one('select hr_admit_candidate($1,$2,null,null,$3) v', [app.id, app.revision, unit]))).v;
const c3 = await one('select c.* from candidate c where c.id=$1', [adm3]);
assert.ok(c3 && c3.id !== other && c3.status === 'deciding', '新建候选人（同邮箱的别人不对上）'); n++;
assert.deepEqual(await one('select status, unit_id, kind from candidate_join where id=$1', [adm3]), { status: 'voting', unit_id: unit, kind: 'ri' }, '一步提交加入申请，带拟加入的研究单元'); n++;
const app2 = await one('select revision from hr_application where id=$1', [app.id]);
assert.equal((await as(H, () => one('select hr_admit_candidate($1,$2,null,null,null) v', [app.id, app2.revision]))).v, adm3, '重复办理返回同一份申请'); n++;
await as(D, () => q('select decide_admission($1,true,null)', [adm3]));
const a3 = await one('select * from hr_application where id=$1', [app.id]);
const ob3 = await one('select * from hr_onboarding where application_id=$1', [app.id]);
assert.ok(a3.state === 'completed' && ob3 && ob3.owner_id === H, '建档后招录申请办结、由原经办人入职'); n++;
assert.equal((await as(H, () => one("select hr_action('application',$1,'onboard','{}',0) v", [app.id]))).v, ob3.id, '旧的「办理入职」返回已发起的入职'); n++;

// ---------- 面试日程进日历待办；二面到点经办人待办 ----------
await q("update hr_application set second_start=now()+interval '1 day', second_end=now()+interval '1 day 1 hour', state='second', second_result=null, second_finished_at=null, second_reminded=false where id=$1", [app.id]);
const job = await one("select * from hr_calendar_job where application_id=$1 and round='second' and status='queued'", [app.id]);
assert.ok(job && job.act === 'upsert', '二面排期：排日历待办'); n++;
const todo = await as(null, () => q('select * from hr_calendar_todo()'));
const tj = todo.find((x) => x.application_id === app.id);
assert.ok(tj && /面试 · 虚构候选人丙（二面）/.test(tj.summary) && tj.attendees.length === 3 && tj.remind_minutes === 15, '日历待办：标题、参会人、提醒'); n++;
await as(null, () => q("select hr_calendar_done($1,true,null,'evt_demo_1')", [tj.job_id]));
assert.equal((await one('select second_cal_event_id v from hr_application where id=$1', [app.id])).v, 'evt_demo_1'); n++;
await q("update hr_application set second_start=now()-interval '5 minutes', second_end=now()+interval '55 minutes' where id=$1", [app.id]);
await as(null, () => q('select hr_process_due()'));
assert.ok(await one("select 1 from hr_work_item where object_id=$1 and assignee_id=$2 and text='二面时间已到' and state='open'", [app.id, H]), '二面到点：经办人待办'); n++;
await q('update hr_application set closed_at=now() where id=$1', [app.id]);
assert.ok(await one("select 1 from hr_calendar_job where application_id=$1 and round='second' and act='delete' and status='queued'", [app.id]), '关闭面试：删日程'); n++;

// ---------- 二、级别变动核对基本工资 ----------
const PX = (await one('select id from person where user_id=$1', [U])).id;
await as(D, () => q("select set_rank($1,'researcher','虚构考核结论')", [PX]));
assert.ok(await one("select 1 from object_event where obj_kind='person' and obj_id=$1 and event='rank_changed' and to_state='researcher'", [PX])); n++;
assert.ok((await msgs(F)).some((m) => /级别变动：虚构单元负责人.*基本工资随级别变，请核对/.test(m)), '私信编工资表的人'); n++;
assert.ok((await q("select 1 from my_todo_all where user_id=$1 and kind='rank_pay' and obj_id=$2", [F, PX])).length === 1, '待办：核对基本工资'); n++;
const g = (await as(F, () => one("select save_pay_grade(null,'research','九级',100,true) v"))).v;
await as(F, () => q("select person_pay_set(array[$1::uuid],'base')", [PX]));
assert.equal((await q("select 1 from my_todo_all where kind='rank_pay' and obj_id=$1", [PX])).length, 0, '定过发放办法即核对'); n++;

// ---------- 三、工资表确认生成经费卡排布 ----------
await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const TT = await ins("insert into card_template (code, name) values ('ZTB', '虚构模板')");
const SL = await ins("insert into template_subject (template_id, code, name, sort) values ($1,'LB','劳务费',1)", [TT]);
const FA = await ins("insert into fund_project (name, template_id, status) values ('虚构项目', $1, 'active')", [TT]);
const KA = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule) values ('KB', '虚构经费卡', $1, $2, 2027, '2026-11-01', '2027-12-31', 'carry')", [TT, FA]);
await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,500000)', [KA, SL]);
const CL = (await one("select id from budget_category where code = 'LABOR'")).id;
await q('insert into category_subject (category_id, subject_id) values ($1,$2) on conflict do nothing', [CL, SL]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed') on conflict do nothing");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 500000)', [FA]);
const TP = await ins("insert into project (code, name, owner_id, layer) values ('ZPB', '虚构课题', $1, 'big')", [U]);
const BB = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [TP]);
const LL = await ins("insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values ($1,$2,'虚构劳务',10000,0,0,0,10000)", [BB, CL]);
await q('insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount) values ($1,$2,$3,$4,10000)', [LL, FA, KA, SL]);
await db.exec('set session_replication_role = origin');
await as(F, () => q('select issue_topic(2027, $1)', [TP]));
const E1 = (await as(U, () => one("select propose_labor($1,$2,'2026-12-01',3000,'虚构') v", [LL, P]))).v;
await as(F, () => q("select decide_labor($1,false,'虚构：金额不对')", [E1]));
assert.ok((await q("select 1 from my_todo_all where user_id=$1 and kind='labor_returned'", [U])).length === 1, '退回的劳务进提报人待办'); n++;
await as(U, () => q("select resubmit_labor($1,2500,'虚构：改了')", [E1]));
assert.deepEqual(await one('select status, amount::float8 a from labor_entry where id=$1', [E1]), { status: 'pending', a: 2500 }, '退回的劳务改后重交'); n++;
assert.ok((await q("select 1 from my_todo_all where user_id=$1 and kind='labor_confirm'", [F])).length === 1, '劳务待确认进财务待办'); n++;
await as(F, () => q('select decide_labor($1,true)', [E1]));
await as(F, () => q("select open_salary_month('2026-12-01',false)"));
// 0634：支出确认前要有财务提交、中心负责人确认；工资表里先放一条编外的工资条（没有账号，不另发私信）
const P0 = await ins("insert into person(name, kind, status) values ('虚构编外甲','ra','active')");
await as(F, () => q('select set_person_grade($1,$2)', [P0, g]));
await as(F, () => q("select add_salary_line('2026-12-01',$1,'out')", [P0]));
await as(F, () => q("select submit_salary_month('2026-12-01')"));
await as(D, () => q("select director_decide_salary_month('2026-12-01',true,null)"));
const before = (await msgs(nu)).length;
await as(F, () => q("select confirm_salary_month('2026-12-01')"));
const sa = await one("select * from staff_assignment where salary_month='2026-12-01'");
assert.ok(sa && sa.card_id === KA && Number(sa.amount) === 2500 && sa.person_id === P, '确认工资表：生成经费卡排布'); n++;
assert.ok((await msgs(nu)).length === before + 1 && /2026-12 工资表已确认/.test((await msgs(nu)).at(-1)), '私信成员工资表已确认'); n++;
await as(F, () => q("select unconfirm_salary_month('2026-12-01','虚构：重算')"));
assert.equal((await q("select 1 from staff_assignment where salary_month='2026-12-01'")).length, 0, '撤回确认：删掉生成的排布'); n++;
await as(F, () => q("select submit_salary_month('2026-12-01')"));
await as(D, () => q("select director_decide_salary_month('2026-12-01',true,null)"));
await as(F, () => q("select confirm_salary_month('2026-12-01')"));
await as(F, () => q("select build_payroll('2026-12-01')"));
const sheet = (await one('select sheet_id from staff_assignment where salary_month=$1', ['2026-12-01'])).sheet_id;
assert.ok(sheet, '生成的排布进发放表'); n++;
await raises(/已进入发放表/, F, "select unconfirm_salary_month('2026-12-01','虚构')");
await as(F, () => q('select submit_payroll($1)', [sheet]));
assert.equal((await one('select status from payroll_sheet where id=$1', [sheet])).status, 'submitted', '发放表送出'); n++;
await as(F, () => q("select post_payroll($1,'2026-12-20')", [sheet]));
assert.equal((await one('select status from payroll_sheet where id=$1', [sheet])).status, 'posted'); n++;
// set_staff 查档案状态
const PL = (await one("insert into person(name,status,left_on) values('虚构已离开','left','2026-11-30') returning id")).id;
const pt = (await one('select pay_type_id from staff_assignment where sheet_id=$1', [sheet])).pay_type_id;
await raises(/不在岗/, F, "select set_staff($1,$2,'2027-01-01','2027-01-01',$3,100)", [PL, pt, KA]);

// ---------- 招聘邮箱归属、附件保留期 ----------
await q("insert into path_param(key,value) values('hr_mail_owner',to_jsonb($1::text)) on conflict (key) do update set value=excluded.value", [H2]);
const mid = (await as(H, () => one("select hr_import_mail('虚构-key-1','a@example.test','虚构主题','虚构正文') v"))).v;
assert.equal((await one('select owner_id from hr_mail where id=$1', [mid])).owner_id, H2, '新邮件挂给参数指定的招聘岗'); n++;
await q("insert into hr_attachment(mail_id,filename,mime,base64,bytes,created_by) values($1,'r.txt','text/plain','eA==',1,$2)", [mid, H]);
await q("update hr_mail set received_at=now()-interval '400 days' where id=$1", [mid]);
assert.equal((await one('select hr_attachment_purge() v')).v, 0, '默认一直保留'); n++;
await q("insert into path_param(key,value) values('hr_resume_retention_days','365'::jsonb)");
assert.equal((await one('select hr_attachment_purge() v')).v, 1, '设了保留期：到期删除'); n++;

// ---------- 档案统一校验 ----------
await raises(/姓名/, null, "insert into person(name,status) values('  ','active')");
await raises(/在册人员/, null, "insert into person(name,status) values('虚构人事','active')");
await q("insert into person(name,status) values('虚构人事','pending')"); n++;
await raises(/状态仅限/, null, "with c as materialized (select status_ctx('test')) update person set status='odd' where id=$1 and (select count(*) from c) = 1", [PL]);

// ---------- 链接哈希兼容 ----------
assert.equal((await one("select hr_token_hash('abc') v")).v, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'sha256 与 worker 一致'); n++;

// ---------- 离开登记撤销 ----------
const ex = (await one("insert into hr_exit(person_id,owner_id,approver_id,kind,effective_on,public_note) values($1,$2,$3,'voluntary','2027-01-01','虚构') returning id, revision", [PX, H, T]));
await raises(/撤销原因/, H, "select hr_action('exit',$1,'cancel','{}',$2)", [ex.id, ex.revision]);
await as(H, () => q("select hr_action('exit',$1,'cancel','{\"note\":\"虚构：不走了\"}',$2)", [ex.id, ex.revision]));
assert.equal((await one('select state from hr_exit where id=$1', [ex.id])).state, 'cancelled', '离开登记撤销'); n++;
await raises(/hr_exit_state_check/, null, "update hr_exit set state='odd' where id=$1", [ex.id]);

// ---------- 加入后未进研究单元：不再提醒、不再有待办（0712） ----------
assert.equal((await one('select hr_days_label(28) v')).v, '两期'); assert.equal((await one('select hr_days_label(30) v')).v, '30 天'); n += 2;
await q("update person set joined_on='2026-11-01', rank='intern' where id=$1", [P]);
await q('delete from project_member where person_id=$1', [P]);
await q("insert into path_param(key,value) values('hr_join_no_unit_days','30'::jsonb) on conflict (key) do update set value=excluded.value");
await as(null, () => q('select join_tick()'));
assert.ok(!(await msgs(nu)).some((m) => /你加入中心已满/.test(m)), '不再发未进研究单元的提醒'); n++;
assert.ok((await q("select 1 from my_todo_all where user_id=$1 and kind='join_no_unit_self'", [nu])).length === 0, '不再有未进研究单元的待办'); n++;

// ---------- Worker 登记、不用的词 ----------
const worker = readFileSync('worker/src/index.ts', 'utf8');
for (const fn of ['hr_admit_candidate', 'set_admission_unit', 'ack_rank_pay', 'resubmit_labor', 'submit_payroll', 'person_ext_done']) { assert.ok(new RegExp(`\\n  ${fn}: \\[`).test(worker), `${fn} 在 Worker 的 RPC 里`); n++; }
for (const f of readdirSync('supabase/migrations').filter((x) => /^036[0-6]_/.test(x))) { assert.ok(!/请假|缺席|补看/.test(readFileSync('supabase/migrations/' + f, 'utf8')), f); n++; }
console.log(`link-b：${n} 项断言全部通过`);
process.exit(0);
