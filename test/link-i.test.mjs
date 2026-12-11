// i 线待办（0450）：考核各环节、任务到期与逾期、质疑挂着与入队申请、资料链接过期、收信进程停了、
// 预算执行落后、结余上缴链到项目页、岗位授权到期、学校驳回或少给。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, TODAY = '2027-03-15';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.today',$2,false)", [uid || '', TODAY]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
await q("select set_config('app.today',$1,false)", [TODAY]);
let seq = 0;
const user = async (name, role = 'member', rank = 'assistant') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testlinki${String(++seq).padStart(4, '0')}`]))[0].id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const D = await user('虚构中心负责人', 'director', 'director'), F = await user('虚构财务', 'finance');
const R1 = await user('虚构研究员甲', 'member', 'researcher'), R2 = await user('虚构研究员乙', 'member', 'researcher'), R3 = await user('虚构研究员丙', 'member', 'researcher');
const I = await user('虚构实习生', 'member', 'intern'), M = await user('虚构成员'), O = await user('虚构课题负责人', 'member', 'researcher');
const todo = async (u, kind) => q('select * from my_todo_all where user_id = $1 and kind = $2', [u, kind]);
const dm = async (u, re) => (await q("select payload->>'text' t from feishu_outbox where user_id = $1", [u])).some((r) => re.test(r.t ?? ''));
const tick = async () => { await q("select set_config('app.uid','',false), set_config('app.today',$1,false)", [TODAY]); return Number((await one('select i_tick() v')).v); };

// ---------- 一、RA 考核各环节 ----------
const PI = (await one('select id from person where user_id = $1', [I])).id;
await db.exec('set session_replication_role = replica');
const A = (await one("insert into assessment (person_id, kind, period_start, status) values ($1, 'ra', '2027-03-01', 'applied') returning id", [PI])).id;
await db.exec('set session_replication_role = origin');
for (const r of [R1, R2, R3]) assert.equal((await todo(r, 'i_assess_claim')).length, 1, '可认领的 Researcher 都有待办'), n++;
assert.equal((await todo(I, 'i_assess_claim')).length, 0, '本人不在认领名单'); n++;
await call(R1, 'select join_examiner($1, true)', [A]);
assert.equal((await todo(R1, 'i_assess_claim')).length, 0, '认领后不再列认领'); n++;
await call(R2, 'select join_examiner($1, true)', [A]);
assert.equal((await todo(R3, 'i_assess_claim')).length, 0, '考核人齐了，旁人的认领待办消掉'); n++;
assert.equal((await todo(R1, 'i_assess_set_task')).length + (await todo(R2, 'i_assess_set_task')).length, 2, '两名考核人都有「布置小任务」'); n++;
await call(R1, "select set_small_task($1, '虚构小任务', '虚构内容')", [A]);
const due = (await one('select task_due::text d from assessment where id = $1', [A])).d;
assert.equal((await todo(I, 'i_assess_do_task'))[0]?.due?.toISOString().slice(0, 10), due, '本人待办带小任务期限'); n++;
assert.equal((await todo(R2, 'i_assess_judge')).length, 1, '考核人待认定'); n++;
// 到期前提醒本人，过期提醒还没认定的考核人
TODAY = '2027-03-27';
assert.ok(await tick() >= 1); n++;
assert.ok(await dm(I, /小任务「虚构小任务」.*到期/), '到期前私信本人'); n++;
assert.equal(await tick(), 0, '同一期限不重复提醒'); n++;
await call(R1, 'select judge_small_task($1, true, null)', [A]);
TODAY = '2027-04-01';
await tick();
assert.ok(await dm(R2, /已于 .* 到期，请认定/), '过期提醒还没认定的考核人'); n++;
assert.ok(!(await dm(R1, /已于 .* 到期，请认定/)), '已认定的考核人不提醒'); n++;
TODAY = '2027-03-15';
// 联席会议推荐：中心负责人待办
const PM = (await one('select id from person where user_id = $1', [M])).id;
await db.exec('set session_replication_role = replica');
const A2 = (await one("insert into assessment (person_id, kind, period_start, status, council_on) values ($1, 'researcher', '2027-03-01', 'recommended', '2027-03-10') returning id", [PM])).id;
await db.exec('set session_replication_role = origin');
assert.match((await todo(D, 'i_assess_decide'))[0]?.title ?? '', /考核待决定：联席会议推荐 虚构成员/, '联席会议推荐进中心负责人待办'); n++;
await call(D, 'select decide_assessment($1, false, null)', [A2]);
assert.equal((await todo(D, 'i_assess_decide')).length, 0, '决定后消掉'); n++;

// ---------- 二、任务到期前、逾期 ----------
const T = (await call(D, "select create_task('虚构：整理材料', $1, '2027-03-16', null, null, null) id", [M]))[0].id;
await tick();
assert.ok(await dm(M, /任务「虚构：整理材料」2027-03-16 到期/), '到期前私信办理人'); n++;
assert.equal(Number((await one("select count(*) v from object_event where obj_kind = 'task' and obj_id = $1 and event = 'due_soon'", [T])).v), 1, '写 due_soon 事件'); n++;
TODAY = '2027-03-18';
await tick();
assert.ok(await dm(D, /你交办的任务「虚构：整理材料」已过期限/), '逾期私信指派人'); n++;
assert.match((await todo(D, 'i_task_overdue'))[0]?.title ?? '', /任务已逾期 2 天/, '逾期进指派人待办'); n++;
await call(M, "select finish_task($1, '办完')", [T]);
assert.equal((await todo(D, 'i_task_overdue')).length, 0, '办完了逾期待办消掉'); n++;
await raises(/当前角色/, () => call(M, 'select i_tick()'));
TODAY = '2027-03-15';

// ---------- 三、质疑 ----------
const UT = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-I-T','虚构上级课题',$1,'big',true,false,'project') returning id", [O])).id;
const U = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-I-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [O, UT])).id;
await db.exec('set session_replication_role = replica');
const Q = (await one("insert into query (project_id, pitch_id, period_start, axis, body, raised_by, recorded_by, status, recorded_at) values ($1, gen_random_uuid(), '2027-02-01', 'li', '虚构质疑：创新点不清楚', $2, $2, 'open', now() - interval '20 days') returning id", [U, R3])).id;
await q("insert into query_member (query_id, user_id, from_period) values ($1, $2, '2027-03-01')", [Q, R1]);
await db.exec('set session_replication_role = origin');
assert.equal((await todo(O, 'i_query_open')).length, 1, '未回应的质疑进单元负责人待办'); n++;
assert.equal((await todo(R1, 'i_query_open')).length, 1, '也进队员待办'); n++;
await call(M, "select ask_join_query($1, '虚构：想一起做')", [Q]);
assert.ok(await dm(O, /入队申请：虚构成员 申请加入/), '申请入队私信负责人'); n++;
assert.equal((await todo(O, 'i_query_join')).length, 1, '入队申请进负责人待办'); n++;
await raises(/已申请/, () => call(M, 'select ask_join_query($1, null)', [Q]));
assert.equal((await call(M, 'select * from api.query_join_ask where query_id = $1', [Q])).length, 1, '申请人看得到自己的申请'); n++;
assert.equal((await call(R2, 'select * from api.query_join_ask where query_id = $1', [Q])).length, 0, '旁人看不到'); n++;
await raises(/负责人/, () => call(R2, 'select decline_query_join($1, $2, null)', [Q, M]));
await call(O, "select decline_query_join($1, $2, '虚构：人够了')", [Q, M]);
assert.ok(await dm(M, /这次没有加你/), '不加：私信申请人'); n++;
assert.equal((await todo(O, 'i_query_join')).length, 0, '不加后待办消掉'); n++;
await call(I, 'select ask_join_query($1, null)', [Q]);
await call(O, 'select add_query_member($1, $2)', [Q, I]);
assert.equal((await todo(O, 'i_query_join')).length, 0, '加人后申请了结'); n++;
assert.equal((await one('select outcome from query_join_ask where query_id = $1 and user_id = $2', [Q, I])).outcome, 'added'); n++;

// ---------- 四、资料收集链接过期 ----------
const HR = await user('虚构人事');
await q("insert into rbac_grant (user_id, role_id, granted_by, from_date) select $1, id, $2, '2026-01-01' from rbac_role where code = 'hr'", [HR, D]);
await q("insert into hr_personal_link (token_hash, person_id, created_by, created_at, expires_at) values (repeat('a', 64), $1, $2, now() - interval '8 days', now() - interval '1 day')", [PM, HR]);
assert.match((await todo(HR, 'i_personal_relink'))[0]?.title ?? '', /重发链接：虚构成员/, '过期未提交：生成链接的人重发'); n++;
await q("update hr_personal_link set revoked = true where person_id = $1", [PM]);
assert.equal((await todo(HR, 'i_personal_relink')).length, 0, '重发（旧链接作废）后消掉'); n++;

// ---------- 五、收信进程停了 ----------
await q("insert into path_param (key, value) values ('hr_mail_owner', to_jsonb($1::text)) on conflict (key) do update set value = excluded.value", [HR]).catch(() => {});
await q("insert into hr_mail_runner_state values (true, true, true, now() - interval '30 hours')");
const holder = (await one("select hr_mail_owner() v")).v;
assert.equal(holder, HR, '人事岗是收信负责人'); n++;
{
  assert.equal((await todo(holder, 'i_mail_runner_stale')).length, 1, '收信进程超过 24 小时没心跳：人事岗待办'); n++;
  await q("update hr_mail_runner_state set seen_at = now()");
  assert.equal((await todo(holder, 'i_mail_runner_stale')).length, 0, '有心跳了消掉'); n++;
}

// ---------- 六、预算执行落后；九、学校驳回 ----------
await db.exec('set session_replication_role = replica');
const T1 = (await one("insert into project (code, name, owner_id, layer, active, kind) values ('ZI1', '虚构课题', $1, 'big', true, 'project') returning id", [O])).id;
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-10-15', 'issued')");
const B = (await one("insert into project_budget (year, project_id, status, issued_at) values (2027, $1, 'submitted', now()) returning id", [T1])).id;
const CAT = (await one("insert into budget_category (code, name) values ('ZI', '虚构类') returning id")).id;
const L = (await one("insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values ($1, $2, '虚构', 4000, 0, 0, 0, 4000) returning id", [B, CAT])).id;
const TPL = (await one("insert into card_template (code, name) values ('ZIT', '虚构模板') returning id")).id;
const FP = (await one("insert into fund_project (name, template_id, status, end_rule) values ('虚构项目', $1, 'active', 'carry') returning id", [TPL])).id;
const SUB = (await one("insert into template_subject (template_id, code, name, sort) values ($1, 'ZS', '虚构科目', 1) returning id", [TPL])).id;
await q('insert into budget_allocation (line_id, fund_project_id, subject_id, amount) values ($1, $2, $3, 4000)', [L, FP, SUB]);
const SR = (await one("insert into school_apply_reject (year, fund_project_id, kind, note, registered_by) values (2027, $1, 'rejected', '虚构原因', $2) returning id", [FP, F])).id;
await db.exec('set session_replication_role = origin');
assert.match((await todo(O, 'i_review_behind'))[0]?.title ?? '', /预算执行落后：虚构课题 截至 2027 年第 1 期末计划 4,000\.00 元，已入账 0\.00 元/, '落后进课题负责人待办'); n++;
await q("insert into path_param (key, value) values ('review_behind_ratio', to_jsonb(0)) on conflict (key) do update set value = excluded.value");
assert.equal((await todo(O, 'i_review_behind')).length, 0, '比例从参数读'); n++;
assert.equal((await todo(O, 'i_school_reject')).length, 1, '学校驳回：涉及的课题负责人待办'); n++;
assert.equal((await todo(F, 'i_school_reject_redo')).length, 1, '学校驳回：财务岗待办重报'); n++;
await q('update school_apply_reject set resolved_at = now() where id = $1', [SR]);
assert.equal((await todo(O, 'i_school_reject')).length + (await todo(F, 'i_school_reject_redo')).length, 0, '了结后消掉'); n++;

// ---------- 七、结余上缴链到项目页 ----------
await db.exec('set session_replication_role = replica');
await q("update fund_project set status = 'closed', returned = 1200 where id = $1", [FP]);
await db.exec('set session_replication_role = origin');
const fr = await q("select link from my_todo_all where kind = 'fund_return' and obj_id = $1", [FP]);
assert.ok(fr.length >= 1 && fr.every((r) => r.link === '#/fund/' + FP), '结余上缴待办链到项目页'); n++;

// ---------- 八、岗位授权到期 ----------
const role = (await one("select id from rbac_role order by sort, code limit 1")).id;
const G = (await one("insert into rbac_grant (user_id, role_id, from_date, to_date, granted_by) values ($1, $2, '2027-01-01', '2027-03-20', $3) returning id", [M, role, D])).id;
assert.equal((await todo(M, 'i_grant_expiring')).length, 1, '到期前进本人待办'); n++;
assert.equal((await todo(D, 'i_grant_expiring')).length, 1, '也进授权人待办'); n++;
await tick();
assert.ok(await dm(M, /岗位授权.*2027-03-20 到期/) && await dm(D, /你给 虚构成员 的岗位授权/), '到期前私信本人和授权人'); n++;
TODAY = '2027-03-21';
await tick();
assert.equal(Number((await one("select count(*) v from object_event where obj_kind = 'rbac_grant' and obj_id = $1 and event = 'expired'", [G])).v), 1, '到期记事件'); n++;
assert.ok(await dm(M, /已于 2027-03-20 到期/), '到期私信本人'); n++;
assert.equal((await todo(M, 'i_grant_expiring')).length, 0, '到期后待办消掉'); n++;
await tick();
assert.equal(Number((await one("select count(*) v from object_event where obj_kind = 'rbac_grant' and obj_id = $1 and event = 'expired'", [G])).v), 1, '只记一次'); n++;

// ---------- 十、研究单元名义币快作废 ----------
await db.exec('set session_replication_role = replica');
await q("insert into unit_coin (project_id, kind, amount, user_id, remain, expires_on) values ($1, 'invest', 30, $2, 30, '2027-03-25')", [U, O]);
await db.exec('set session_replication_role = origin');
await q("select set_config('app.today','2027-03-01',false)");
assert.equal((await todo(O, 'i_coin_expiry')).length, 0, '离作废还远：不列'); n++;
TODAY = '2027-03-21';
await q("select set_config('app.today',$1,false)", [TODAY]);
assert.match((await todo(O, 'i_coin_expiry'))[0]?.title ?? '', /有 30 名义币 2027-03-25 作废/, '作废前 7 天进单元负责人待办'); n++;

// ---------- 用语 ----------
for (const f of ['supabase/migrations/0450_i_todo.sql']) { assert.ok(!/请假|缺席|补看/.test(readFileSync(f, 'utf8'))); n++; }
console.log(`link-i: ${n} 项通过`);
