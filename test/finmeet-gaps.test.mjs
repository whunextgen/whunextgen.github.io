// 财务人事会议议程补缺（0327）。只用虚构课题、虚构经费卡、虚构人员。核对：
// 一、二、财务 第一行是年度预算走到第几步；评定完成的年度写核算进度（已提交、核算完成、待核算、最久几天和最久的课题、没放完和驳回的行），
//     另一行写申请与下达；核算都完成了、报学校前后，步数跟着变；已登记学校下达的年度是第 07 步；
// 二、待核算超过 finmeet_issue_days 天的课题逐个自动列入；阈值改 path_param 即变；
// 三、学校账超过 finmeet_sync_days 天没同步：二、财务里标出，四里自动列入；同步了就不再列；
// 四、预算待批、到期未结清的经费卡、平行投稿报备、过期没办的到期提醒，都有数字行，超过阈值的自动列入；
// 五、finmeet_agenda_parts 接上了：议程里能看到这些行，原有各行照旧在。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const TODAY = '2026-12-10';
await q("select set_config('app.today',$1,false), set_config('app.now',$2,false)", [TODAY, '2026-12-10T10:00:00+08:00']);
const lines = async (fn) => (await one(`select ${fn} j`)).j;
const fin = () => lines(`finmeet_budget('${TODAY}')`);
const more = () => lines(`finmeet_finance_more('2026-12-03T10:00:00+08', '2026-12-10T10:00:00+08')`);
const hr = () => lines(`finmeet_hr_more('2026-12-03T10:00:00+08', '2026-12-10T10:00:00+08')`);
const auto = async () => (await lines(`finmeet_auto_more('${TODAY}')`)).map((x) => x.line);
const byKey = (arr, k) => arr.filter((x) => x.key === k).map((x) => x.line);

const user = async (name, role = 'member') => (await one('insert into app_user(name,role) values($1,$2) returning id', [name, role])).id;
const D = await user('虚构主任', 'director');
const P = await user('虚构负责人');

// ---------- 年度与课题 ----------
await q("insert into budget_year(year, due_date, stage, plan_at, fixed_at) values (2027, '2026-11-15', 'fixed', '2026-11-01T10:00:00+08', '2026-11-20T10:00:00+08')");
await q("insert into budget_year(year, due_date, stage, issued_at) values (2026, '2025-11-15', 'issued', '2026-01-08T10:00:00+08')");
const cat = (await one("insert into budget_category(code,name) values('DEMO-C','虚构科目') returning id")).id;
const topic = async (code, name) => (await one("insert into project(code,name,owner_id) values($1,$2,$3) returning id", [code, name, P])).id;
const A = await topic('DEMO-A', '虚构课题甲'), B = await topic('DEMO-B', '虚构课题乙'), C = await topic('DEMO-C', '虚构课题丙');
const budget = async (pid, submitted, issued = null) => (await one(
  "insert into project_budget(year, project_id, status, submitted_by, submitted_at, issued_at) values (2027, $1, 'submitted', $2, $3, $4) returning id", [pid, P, submitted, issued])).id;
const bA = await budget(A, '2026-11-23T09:00:00+08');
await budget(B, '2026-12-05T09:00:00+08');
await budget(C, '2026-11-25T09:00:00+08', '2026-12-01T09:00:00+08');
// 甲有一行核定 1000、没放，被驳回待调整
const lA = (await one("insert into project_budget_line(budget_id, category_id, purpose, q1, fixed, rejected_at, rejected_by, reject_note) values ($1,$2,'虚构用途',1000,1000,now(),$3,'虚构原因') returning id", [bA, cat, D])).id;

// ---------- 一、核算进度 ----------
let f = await fin();
assert.deepEqual(byKey(f, 'budget'), [
  '2027 年度预算：第 04 步 · 核算。已提交 3 个课题，核算完成 1 个，待核算 2 个，最久 17 天（「虚构课题甲」17 天、「虚构课题乙」5 天）；没放完 1 行，其中驳回待调整 1 行',
  '2026 年度预算：第 07 步 · 执行（学校下达 01-08 已登记）']); n++;
assert.deepEqual(byKey(f, 'issue'), ['2027 年度申请与下达：还没报学校；学校下达已登记 0 个项目']); n++;
assert.equal(f[0].year, 2027); n++;                                                 // 新的年度在前

// ---------- 二、待核算超过阈值的逐个列入 ----------
let a = await auto();
assert.ok(a.includes('自动列入：课题「虚构课题甲」2027 年度预算待核算 17 天，未核算完成前不能支出')); n++;
assert.ok(!a.some((x) => x.includes('虚构课题乙'))); n++;                               // 5 天，不到 7 天
assert.ok(!a.some((x) => x.includes('虚构课题丙'))); n++;                               // 已核算完成
await q("update path_param set value = to_jsonb(3) where key = 'finmeet_issue_days'");
a = await auto();
assert.ok(a.includes('自动列入：课题「虚构课题乙」2027 年度预算待核算 5 天，未核算完成前不能支出')); n++;
assert.ok(a.indexOf('自动列入：课题「虚构课题甲」2027 年度预算待核算 17 天，未核算完成前不能支出') < a.indexOf('自动列入：课题「虚构课题乙」2027 年度预算待核算 5 天，未核算完成前不能支出')); n++;
await q("update path_param set value = to_jsonb(7) where key = 'finmeet_issue_days'");
// 评定完成晚于提交的，从评定完成算起
await q("update budget_year set fixed_at = '2026-11-30T10:00:00+08' where year = 2027");
assert.match(byKey(await fin(), 'budget')[0], /最久 10 天（「虚构课题甲」10 天、「虚构课题乙」5 天）/); n++;
await q("update budget_year set fixed_at = '2026-11-20T10:00:00+08' where year = 2027");

// 核算都完成：第 05 步；报了学校：第 06 步
await q("update project_budget set issued_at = '2026-12-09T09:00:00+08' where year = 2027 and issued_at is null");
assert.match(byKey(await fin(), 'budget')[0], /^2027 年度预算：第 05 步 · 申请。已提交 3 个课题，核算完成 3 个，待核算 0 个$/); n++;
assert.ok(!(await auto()).some((x) => x.includes('待核算'))); n++;
await q("update budget_year set applied_on = '2026-12-09' where year = 2027");
f = await fin();
assert.match(byKey(f, 'budget')[0], /第 06 步 · 下达/); n++;
assert.deepEqual(byKey(f, 'issue'), ['2027 年度申请与下达：12-09 已报学校；学校下达已登记 0 个项目']); n++;
await q("update project_budget set issued_at = null where project_id in ($1, $2)", [A, B]);
await q("update budget_year set applied_on = null where year = 2027");

// 评定中的年度
await q("insert into budget_year(year, due_date, stage) values (2028, '2027-11-15', 'declare')");
assert.equal(byKey(await fin(), 'budget')[0], '2028 年度预算：第 01 步 · 方案，方案还没批准'); n++;
await q('delete from budget_year where year = 2028');

// ---------- 三、学校账同步 ----------
const fp = (await one("insert into fund_project(name, template_id) select '虚构项目', id from card_template limit 1 returning id")) ??
  (await one("with t as (insert into card_template(code,name) values('DEMO-T','虚构模板') returning id) insert into fund_project(name, template_id) select '虚构项目', id from t returning id"));
const tpl = (await one('select template_id from fund_project where id = $1', [fp.id])).template_id;
assert.deepEqual(byKey(await more(), 'sync'), ['学校账同步：无在用的经费卡']); n++;
const card = (await one(`insert into fund_card(card_no, name, template_id, start_date, cutoff_date, end_rule, project_id, year, school_balance, school_synced_at)
  values ('DEMO-0001', '虚构经费卡', $1, '2026-01-01', '2027-10-31', 'recall', $2, 2027, 5000, '2026-11-26T15:00:00+08') returning id`, [tpl, fp.id])).id;
let m = await more();
assert.deepEqual(byKey(m, 'sync'), ['学校账同步：最近一次 11-26，已 14 天没同步，余额和入账可能不准']); n++;
assert.equal(m.find((x) => x.key === 'sync').stale, true); n++;
assert.ok((await auto()).includes('自动列入：学校账已 14 天没同步（最近一次 11-26），请导入学校明细账')); n++;
await q("update fund_card set school_synced_at = '2026-12-08T15:00:00+08' where id = $1", [card]);
assert.deepEqual(byKey(await more(), 'sync'), ['学校账同步：最近一次 12-08（2 天前）']); n++;
assert.ok(!(await auto()).some((x) => x.includes('学校账'))); n++;
await q("update path_param set value = to_jsonb(1) where key = 'finmeet_sync_days'");
assert.ok((await auto()).includes('自动列入：学校账已 2 天没同步（最近一次 12-08），请导入学校明细账')); n++;
await q("update path_param set value = to_jsonb(7) where key = 'finmeet_sync_days'");

// ---------- 四、其余在途 ----------
m = await more();
assert.deepEqual(byKey(m, 'budget_wait'), ['预算待批：无']); n++;
assert.deepEqual(byKey(m, 'resource'), ['资源申领：无']); n++;
assert.deepEqual(byKey(m, 'settle'), ['到期未结清的经费卡：无']); n++;
// 预算调剂待批
const l2 = (await one("insert into project_budget_line(budget_id, category_id, purpose, q1, fixed) values ($1,$2,'虚构用途二',500,500) returning id", [bA, cat])).id;
await q("insert into budget_shift(year, project_id, from_line, to_line, amount, note, status, requested_by, created_at) values (2027,$1,$2,$3,200,'虚构调剂','pending',$4,'2026-11-25T10:00:00+08')", [A, lA, l2, P]);
assert.deepEqual(byKey(await more(), 'budget_wait'), ['预算待批：调剂 1 条，最久 15 天']); n++;
assert.ok((await auto()).some((x) => /^自动列入：课题「虚构课题甲」预算调剂 .*200.* 待批 15 天$/.test(x))); n++;
// 到期没结清的经费卡
await q("insert into fund_card(card_no, name, template_id, start_date, cutoff_date, end_rule, project_id, year) values ('DEMO-0002', '虚构旧卡', $1, '2025-01-01', '2026-11-20', 'recall', $2, 2026)", [tpl, fp.id]);
assert.deepEqual(byKey(await more(), 'settle'), ['到期未结清的经费卡：1 张：「虚构旧卡」11-20 到期']); n++;
assert.ok((await auto()).includes('自动列入：经费卡「虚构旧卡」11-20 到期，已过 20 天还没结清')); n++;
// 人事：平行投稿报备、到期提醒
let h = await hr();
assert.deepEqual(byKey(h, 'parallel'), ['平行投稿报备：无']); n++;
assert.deepEqual(byKey(h, 'hr_reminder'), ['到期提醒：无']); n++;
assert.deepEqual(byKey(h, 'hr_approval'), ['人事审批：无']); n++;
assert.deepEqual(byKey(h, 'review'), ['考核与加入：无']); n++;
await q("insert into parallel_report(user_id, project_name, partner, uses_center, corr, authors, submitted_at) values ($1,'虚构合作项目','虚构单位',false,false,'虚构作者','2026-11-30T10:00:00+08')", [P]);
const per = (await one("insert into person(name, status) values ('虚构员工', 'active') returning id")).id;
const rec = (await one("insert into hr_record(person_id, kind, data) values ($1, 'contract', '{}') returning id", [per])).id;
await q("insert into hr_reminder(record_id, person_id, kind, due_on) values ($1, $2, 'contract', '2026-12-05')", [rec, per]);
h = await hr();
assert.deepEqual(byKey(h, 'parallel'), ['平行投稿报备：待受理 1 份，最久 10 天']); n++;
assert.deepEqual(byKey(h, 'hr_reminder'), ['到期提醒：已过期没办 1 项（虚构员工合同到期 12-05）']); n++;
a = await auto();
assert.ok(a.includes('自动列入：平行投稿报备「虚构合作项目」待受理 10 天')); n++;
assert.ok(a.includes('自动列入：虚构员工合同到期提醒 12-05 到期，已过 5 天没办')); n++;

// ---------- 五、议程接上 ----------
const sid = (await one("insert into meeting_session(kind, held_on, starts_at, minutes, status) values ('finance', '2026-12-10', '2026-12-10T18:00:00+08', 60, 'scheduled') returning id")).id;
const parts = (await one('select finmeet_agenda_parts($1) p', [sid])).p;
const keys = parts.finance.map((x) => x.key);
assert.deepEqual(keys.slice(0, 3), ['budget', 'issue', 'budget']); n++;                 // 年度预算在最前，新年度在前
for (const k of ['account', 'petty', 'pending', 'committed', 'at_school', 'returned', 'cards', 'expiry', 'salary', 'api', 'budget_wait', 'resource', 'settle', 'sync']) assert.ok(keys.includes(k), k);
n++;
assert.deepEqual(parts.hr.map((x) => x.key), ['join', 'exit', 'labor', 'recruit', 'assist', 'hr_approval', 'hr_reminder', 'review', 'parallel']); n++;
assert.ok(parts.decide.some((x) => x.ref === 'issue' && x.line.includes('虚构课题甲'))); n++;
const text = (await one('select finmeet_parts_text(finmeet_agenda_parts($1)) t', [sid])).t;
assert.match(text, /二、财务\n1\. 2027 年度预算：第 04 步 · 核算/); n++;
assert.ok(!/请假|缺席|补看/.test(text)); n++;
// 参会人在页面上看得到（api.finmeet 的 agenda_parts）
await q("insert into user_perm(user_id, perm) values ($1, 'budget.evaluate') on conflict do nothing", [D]).catch(() => {});
await q("select set_config('app.uid',$1,false)", [D]);
await db.exec('set role app_api');
const row = (await db.query('select agenda_parts from api.finmeet where id = $1', [sid])).rows[0];
await db.exec('reset role');
assert.ok(row.agenda_parts.finance.some((x) => x.key === 'sync')); n++;

console.log(`finmeet-gaps: ${n} 项通过`);
