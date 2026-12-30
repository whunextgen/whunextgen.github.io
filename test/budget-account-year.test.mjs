// 第 04 步核算整年一轮（0640，济民 2026-12-16 定）：当年所有课题的预算行和四个季度的 API 充值都放好，财务岗一次核算完成；撤回也按整年。只用虚构数据。核对：
// 一、api.budget_account_year：还差几个课题、几行没放好，哪个季度的 API 充值不对，待核算、已核算几个，能不能完成、能不能撤回；
// 二、放好一部分时 account_year_complete 报错，写清还差几个课题、几行；API 充值没放满也报错；
// 三、全部放好后一次把所有课题标为核算完成，课题负责人收到通知；再点一次报「已核算完成」；课题负责人不能办；
// 四、account_year_reopen 整年撤回，撤回后可以再完成一次；有支出或在办的申请后不能撤回；
// 五、界面：工具栏「核算完成」调 account_year_complete，「…」里「撤回核算」调 account_year_reopen；正文不再调 issue_topic、unissue_topic；Worker 登记了视图和两个函数。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (what, re, uid, sql, p = []) => {
  let err = null;
  try { await as(uid, () => q(sql, p)); } catch (e) { err = e; }
  assert.ok(err, `${what}：应当报错`); assert.match(err.message, re, `${what}：${err.message}`); n++;
};
const user = async (name, role = 'member', oid = null) => { const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, oid]))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
await q("select set_config('app.today', '2026-12-09', false)");
const F = await user('虚构财务', 'finance', 'ou_fin'), O = await user('虚构课题负责人', 'member', 'ou_owner');

// ---------- 虚构数据：2027 年度评定完成（fixed），两个课题，一行算力 ----------
await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')");
const S = await ins("insert into template_subject (template_id, code, name, sort) values ($1, 'E', '虚构业务费', 1)", [T]);
const FA = await ins("insert into fund_project (name, template_id, status) values ('虚构项目甲', $1, 'active')", [T]);
const CE = await ins("insert into budget_category (code, name) values ('ZE', '虚构材料')");
const CC = await ins("insert into budget_category (code, name, coin) values ('ZC', '虚构算力', true)");
await q('insert into category_subject (category_id, subject_id) values ($1,$3), ($2,$3)', [CE, CC, S]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 500000)', [FA]);
const P1 = await ins("insert into project (code, name, owner_id, layer) values ('ZP1', '虚构课题一', $1, 'big')", [O]);
const P2 = await ins("insert into project (code, name, owner_id, layer) values ('ZP2', '虚构课题二', $1, 'big')", [O]);
const B1 = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P1]);
const B2 = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P2]);
const line = (b, c, purpose, fixed) => ins('insert into project_budget_line (budget_id, category_id, purpose, q1, fixed) values ($1,$2,$3,$4,$4)', [b, c, purpose, fixed]);
const L1 = await line(B1, CE, '虚构数据', 50000), L2 = await line(B2, CE, '虚构耗材', 30000);
await line(B1, CC, '虚构算力', 1000);
await db.exec('set session_replication_role = origin');
const place = (l, amount) => as(F, () => q(`select place_lines(2027, $1::jsonb)`, [JSON.stringify([{ line_id: l, fund_project_id: FA, subject_id: S, amount }])]));
const state = () => as(F, () => one('select * from api.budget_account_year where year = 2027'));
const issued = async () => (await q('select count(*)::int c from project_budget where year = 2027 and issued_at is not null'))[0].c;

// ---------- 一、二：放好一部分 ----------
let s = await state();
assert.ok(s.topics === 2 && s.lines === 2 && s.todo === 2 && s.done === 0 && !s.can_complete && !s.can_reopen, `开始时两个课题两行没放：${JSON.stringify(s)}`); n++;
assert.deepEqual(s.api, ['第1季度 API 充值还差 1,000.00 没放'], '算力行按季度汇成 API 充值，没放的写出来'); n++;
assert.equal((await as(O, () => q('select * from api.budget_account_year'))).length, 0, '课题负责人读不到整年核算情况'); n++;
await place(L1, 50000);
s = await state();
assert.ok(s.topics === 1 && s.lines === 1 && !s.can_complete, '放好一个课题后还差一个课题一行'); n++;
await raises('放好一部分时整年完成报错', /2027 年度还不能核算完成：还差 1 个课题、1 行没放好；第1季度 API 充值还差 1,000.00 没放/, F, 'select account_year_complete(2027, null)');
assert.equal(await issued(), 0, '报错时一个课题都不标'); n++;
await place(L2, 30000);
await raises('API 充值没放满也不行', /第1季度 API 充值还差 1,000.00 没放/, F, 'select account_year_complete(2027, null)');
await as(F, () => q(`select place_api_rows(2027, $1::jsonb)`, [JSON.stringify([{ q: 1, fund_project_id: FA, subject_id: S, amount: 1000 }])]));
s = await state();
assert.ok(s.topics === 0 && s.lines === 0 && s.api.length === 0 && s.can_complete, `全部放好可以核算完成：${JSON.stringify(s)}`); n++;

// ---------- 三、一次完成 ----------
await raises('课题负责人不能整年核算', /无权执行|不能执行/, O, 'select account_year_complete(2027, null)');
const before = (await one('select count(*)::int c from feishu_outbox where user_id = $1', [O])).c;
const done = await as(F, () => one("select account_year_complete(2027, '虚构说明') v"));
assert.equal(done.v, 2, '全部放好后一次核算完成两个课题'); n++;
assert.equal(await issued(), 2, '两个课题都标为核算完成'); n++;
assert.equal((await one('select count(*)::int c from feishu_outbox where user_id = $1', [O])).c, before + 2, '课题负责人每个课题收到一条通知'); n++;
assert.equal((await q('select count(*)::int c from project_budget where year = 2027 and issue_note = $1', ['虚构说明']))[0].c, 2, '说明记在各课题上'); n++;
for (const l of [L1, L2]) { assert.equal((await one('select line_live($1) v', [l])).v, true, '核算完成后各课题的行都可以提支出申请'); n++; }
s = await state();
assert.ok(s.todo === 0 && s.done === 2 && !s.can_complete && s.can_reopen, `完成后可撤回：${JSON.stringify(s)}`); n++;
await raises('再点一次', /2027 年度各课题已核算完成/, F, 'select account_year_complete(2027, null)');

// ---------- 四、撤回、再完成、有支出后不能撤回 ----------
await raises('课题负责人不能撤回', /无权执行|不能执行/, O, 'select account_year_reopen(2027)');
assert.equal((await as(F, () => one('select account_year_reopen(2027) v'))).v, 2, '整年撤回两个课题'); n++;
assert.equal(await issued(), 0, '撤回后都回到待核算'); n++;
assert.equal((await one('select line_live($1) v', [L1])).v, false, '撤回后暂不能支出'); n++;
await raises('没有核算完成时撤回', /还没有核算完成/, F, 'select account_year_reopen(2027)');
assert.equal((await as(F, () => one('select account_year_complete(2027, null) v'))).v, 2, '撤回后再完成一次'); n++;
await db.exec('set session_replication_role = replica');
await q("insert into expense_request (code, fund_project_id, subject_id, expense_type_id, title, amount, eta_date, status, budget_line_id, requested_by) values ('ZR1', $4, $3, gen_random_uuid(), '虚构支出', 100, '2026-12-20', 'pending', $1, $2)", [L1, O, S, FA]);
await db.exec('set session_replication_role = origin');
s = await state();
assert.ok(s.used && !s.can_reopen, '有在办的申请后不能撤回'); n++;
await raises('有支出后不能撤回', /2027 年度已有支出或在办的申请，不能撤回核算/, F, 'select account_year_reopen(2027)');
assert.equal(await issued(), 2, '撤回失败不改动'); n++;
await q("update budget_year set stage = 'issued' where year = 2027");
await raises('登记学校下达后不能撤回', /已登记学校下达/, F, 'select account_year_reopen(2027)');

// 提醒和提示改成整年的说法
const def = async (sig) => (await one('select pg_get_functiondef($1::regprocedure) d', [sig])).d;
assert.ok((await def('public.notify_year_fixed_review()')).includes('全部放到项目·科目上后整年核算完成'), '评定完成提醒财务岗整年核算'); n++;
assert.ok((await def('public.notify_topic_review()')).includes('请核算：把各预算行放到项目·科目上'), '课题提交提醒财务岗放到项目·科目'); n++;
assert.ok((await def('public.adjust_fixed(uuid, numeric, text)')).includes('撤回核算（整年撤回）'), '调整核定数的提示说整年撤回'); n++;

// ---------- 五、界面与 Worker ----------
const chrome = readFileSync('web/src/native/finance/Budget.tsx', 'utf8');
assert.ok(chrome.includes("rpc('account_year_complete'") && chrome.includes("rpc('account_year_reopen'"), '工具栏核算完成、「…」撤回核算调整年函数'); n++;
assert.ok(chrome.includes("t('还差 {0} 个课题、{1} 行没放好'") && chrome.includes("t('全部放好，可以核算完成')"), '状态行写还差几个课题几行，或全部放好'); n++;
for (const f of ['web/src/native/finance/Budget.tsx', 'web/src/pages/Issue.tsx', 'web/src/pages/Account.tsx', 'web/src/pages/BudgetYear.tsx']) {
  const src = readFileSync(f, 'utf8');
  assert.ok(!src.includes("rpc('issue_topic'") && !src.includes("rpc('unissue_topic'"), `${f} 不再按课题核算`); n++;
}
const worker = readFileSync('worker/src/index.ts', 'utf8');
assert.ok(worker.includes("'budget_account_year'") && /account_year_complete: \[\['year', 'int'\], \['note', 'text'\]\]/.test(worker) && /account_year_reopen: \[\['year', 'int'\]\]/.test(worker), 'Worker 登记了视图和两个函数'); n++;

console.log(`budget-account-year：${n} 项断言全部通过`);
