// 发放表能往回走（0755，财务流程表缺口 2）。只用虚构数据。核对：
// 一、草稿可以删，表上的人放出来，工资表随之可以撤回确认；删了还能重新生成；
// 二、已送出的退回草稿、已入账的撤回入账都要写原因；撤回入账后经费卡的决算和承诺回到入账前；每一步只退一步；
// 三、经费卡结清后三样都不能办，提示去找中心负责人改回未结清，改回后可以办；
// 四、只有财务岗能办；看过收款信息的记录留着；表上的人收到更正。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); } };
const no = async (what, re, uid, sql, p = []) => { let e = null; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `${what}：应当报错`); assert.match(e.message, re, `${what}：${e.message}`); n++; };
await q("select set_config('app.today', '2026-12-27', false)");
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, 'ou_' + name])).id;
const D = await user('虚构中心负责人', 'director'), F = await user('虚构财务', 'finance'), M = await user('虚构成员');
const person = async (name, u = null) => (await one("insert into person(name,user_id,status) values($1,$2,'active') returning id", [name, u])).id;
const A = await person('虚构甲', M), B = await person('虚构乙');
await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')"), S = await ins("insert into template_subject (template_id, code, name, sort) values ($1, 'LW', '虚构劳务费', 1)", [T]);
const P = await ins("insert into fund_project (name, template_id, status) values ('虚构项目', $1, 'active')", [T]);
const C = await ins("insert into fund_card (card_no, name, template_id, start_date, cutoff_date, settle_date, end_rule, status, project_id, year) values ('ZK-1', '虚构卡', $1, '2026-01-01', '2026-12-31', '2026-12-25', 'recall', 'active', $2, 2026)", [T, P]);
await q('insert into budget_line (card_id, subject_id, amount) values ($1, $2, 10000)', [C, S]);
const PT = await ins("insert into pay_type (name, subject_code) values ('虚构劳务', 'LW')");
await q("insert into salary_month (month, status) values ('2026-12-01', 'confirmed')");
for (const [p, a] of [[A, 700], [B, 500]]) await q("insert into staff_assignment (person_id, pay_type_id, month, card_id, amount, salary_month) values ($1, $2, '2026-12-01', $3, $4, '2026-12-01')", [p, PT, C, a]);
await db.exec('set session_replication_role = origin');
const cell = () => one('select commit::float, actual::float from v_cell where card_id = $1 and subject_id = $2', [C, S]);
const sheet = () => one('select id, status, posted_on::text, note from payroll_sheet'), build = () => as(F, "select build_payroll('2026-12-01')");

// 一、草稿
await build(); let s = await sheet(); eq((await one('select count(*)::int c from staff_assignment where sheet_id = $1', [s.id])).c, 2, '两个人进了表');
await no('进了发放表的工资表撤不回，说清楚怎么办', /请先在「人员经费」删除这个月的发放表/, F, "select unconfirm_salary_month('2026-12-01', '虚构原因')");
await q("insert into hr_private_read (person_id, read_by, purpose, sheet_id) values ($1, $2, 'payout_view', $3)", [A, F, s.id]);
await no('成员不能删', /无权执行/, M, 'select delete_payroll($1)', [s.id]);
eq((await as(F, 'select delete_payroll($1) c', [s.id]))[0].c, 2, '删掉草稿，放出两个人'); eq(await sheet(), undefined, '表没有了');
eq(await one('select count(*)::int c, count(sheet_id)::int s, sum(amount)::float a from staff_assignment'), { c: 2, s: 0, a: 1200 }, '人和金额都还在'); eq((await one('select count(*)::int c from hr_private_read')).c, 1, '看过收款信息的记录留着');
ok((await one("select data from object_event where obj_kind = 'payroll_sheet' and event = 'deleted'")).data.total == 1200, '留下删除记录');
await db.exec('begin'); await as(F, "select unconfirm_salary_month('2026-12-01', '虚构原因')"); eq((await one('select status from salary_month')).status, 'draft', '删掉以后工资表可以撤回确认'); await db.exec('rollback');

// 二、送出、入账再一步一步退回
await build(); s = await sheet(); const before = await cell(); eq(before, { commit: 1200, actual: 0 }, '没入账时算承诺');
await no('草稿不用退回', /还是草稿/, F, "select return_payroll($1, '虚构原因')", [s.id]); await as(F, 'select submit_payroll($1)', [s.id]);
await no('送出的不能直接删', /先退回草稿/, F, 'select delete_payroll($1)', [s.id]); await no('退回要写原因', /请写明/, F, "select return_payroll($1, ' ')", [s.id]);
await as(F, "select return_payroll($1, '虚构：漏了一个人')", [s.id]); s = await sheet(); eq([s.status, s.note], ['draft', '退回草稿：虚构：漏了一个人'], '退回草稿并写着原因');
await as(F, 'select submit_payroll($1)', [s.id]); eq((await sheet()).note, null, '重新送出后不再显示旧原因');
await no('入账日期必填', /请填写学校入账日期/, F, 'select post_payroll($1, null)', [s.id]); await as(F, "select post_payroll($1, '2026-12-22')", [s.id]); eq(await cell(), { commit: 0, actual: 1200 }, '入账后算决算');
await no('已入账的不能直接退回', /先撤回入账/, F, "select return_payroll($1, '虚构')", [s.id]); await no('已入账的不能直接删', /先撤回入账/, F, 'select delete_payroll($1)', [s.id]);
await no('撤回入账要写原因', /请写明/, F, 'select unpost_payroll($1, null)', [s.id]); await no('成员不能撤回入账', /无权执行/, M, "select unpost_payroll($1, '虚构')", [s.id]);
const box = async () => (await one("select count(*)::int c from feishu_outbox where user_id = $1", [M])).c, b0 = await box();
await as(F, "select unpost_payroll($1, '虚构：入账日期登错')", [s.id]); s = await sheet(); eq([s.status, s.posted_on], ['submitted', null], '回到已送出'); eq(await cell(), before, '经费卡回到入账前'); eq(await box(), b0 + 1, '表上的人收到更正');
await as(F, "select post_payroll($1, '2026-12-23')", [s.id]); eq(await cell(), { commit: 0, actual: 1200 }, '改好再入账，不重复计');

// 三、经费卡已结清
await as(D, 'select settle_card($1)', [C]);
await no('卡结清后不能撤回入账', /ZK-1 已结清.*改回未结清/, F, "select unpost_payroll($1, '虚构')", [s.id]);
await as(D, "select reopen_card($1, '虚构原因')", [C]); await as(F, "select unpost_payroll($1, '虚构')", [s.id]); await as(F, "select return_payroll($1, '虚构')", [s.id]); await as(F, 'select delete_payroll($1)', [s.id]);
eq(await sheet(), undefined, '卡改回以后一路退到删除'); eq(await cell(), before, '账也回来了');

// 界面与 Worker
const w = readFileSync('worker/src/index.ts', 'utf8'), ui = readFileSync('web/src/pages/Staff.tsx', 'utf8');
for (const f of ['delete_payroll', 'return_payroll', 'unpost_payroll']) ok(w.includes(`  ${f}: [`) && ui.includes(`rpc('${f}'`), `${f} 登记了、页面有按钮`);
console.log(`payroll-sheet-back：${n} 项断言全部通过`);
