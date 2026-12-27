// 财务流程表（docs：财务流程表 2026-12-27）的检查：每个没到头的状态，至少有一条往前的路、一条往回的路，而且办的人真的持有权限。
// 新加一个状态、收走一项权限、删掉一个函数或忘了在 Worker 登记，这里都会不过。只用虚构账号，不含真实数据。
// 还没补的缺口列在 GAPS，带流程表里的序号：补好了这里会提醒把它划掉，不会悄悄留着。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { RPC } from '../worker/src/index.ts';
let n = 0;
const ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
const user = async (name, role) => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, 'ou_' + name])).id;
const UID = { 中心负责人: await user('虚构中心负责人', 'director'), 财务: await user('虚构财务', 'finance'), 成员: await user('虚构成员', 'member') };

// 一条路：[谁, 办事函数, 要的权限]。权限写 null 的，看的是这件事是不是本人的（申请人、课题负责人、单元负责人），由函数自己判
const D = (fn, perm) => ['中心负责人', fn, perm], F = (fn, perm) => ['财务', fn, perm], O = (fn) => ['成员', fn, null];
// 状态: { go: 往前, back: 往回, self: 在等别人决定时，提交的人自己怎么撤回 }；写数字的是流程表里的缺口序号；end 是到头了，写明为什么不用再动
const FLOW = {
  'budget_year.stage 年度预算': { of: ['budget_year', 'stage'], states: {
    declare: { go: [O('set_project_budget'), D('advance_budget_year', 'budget.approve')], back: [O('set_project_budget'), F('set_project_budget', 'budget.compile')] },
    fixed: { go: [F('place_lines', 'budget.issue'), F('account_year_complete', 'role')], back: [F('adjust_fixed', 'budget.issue'), F('account_year_reopen', 'role'), O('submit_fixed_change'), F('submit_fixed_change', 'budget.compile'), F('submit_line_add', 'budget.compile')] },
    issued: { go: [O('submit_line_request'), O('shift_budget')], back: [O('submit_fixed_change'), F('submit_fixed_change', 'budget.compile'), F('submit_line_add', 'budget.compile'), F('place_lines', 'budget.issue')] },
    closed: { end: '年度已决算' }, summary: { end: '旧流程，已不再进入' }, approved: { end: '旧流程，已不再进入' }, applied: { end: '旧流程，已不再进入' }, granted: { end: '旧流程，已不再进入' } } },
  'fixed_change.status 调整申请': { of: ['fixed_change', 'status'], states: {
    pending: { go: [F('check_fixed_change', 'budget.compile'), D('decide_center', null)], back: [F('check_fixed_change', 'budget.compile'), D('decide_center', null)], self: [O('withdraw_fixed_change')] },
    approved: { end: '旧的中间状态，同意即执行' }, done: { end: '已执行，再改就再提一份' }, rejected: { end: '已退回，再提一份' }, withdrawn: { end: '已撤回，再提一份' } } },
  'budget_shift.status 调剂': { of: ['budget_shift', 'status'], states: {
    pending: { go: [D('decide_budget_shift', 'budget.approve')], back: [D('decide_budget_shift', 'budget.approve')], self: 9 }, applied: { end: '已执行，反方向再调一笔' }, rejected: { end: '已退回，再提一笔' } } },
  'cap_request.status 提高上限': { of: ['cap_request', 'status'], states: {
    pending: { go: [D('decide_cap_request', 'budget.approve')], back: [D('decide_cap_request', 'budget.approve')], self: 9 }, approved: { end: '已生效' }, rejected: { end: '已退回，再提一份' } } },
  'fund_card.status 经费卡': { of: ['fund_card', 'status'], states: {
    active: { go: [F('submit_card_settle', 'card.manage'), D('settle_card', 'card.settle')], back: [F('save_card', 'card.manage'), F('delete_card', 'card.manage'), F('withdraw_card_settle', 'card.manage')] },
    settled: { go: [F('close_fund_project', 'card.manage')], back: [D('reopen_card', 'card.settle')] } } },
  'center_decision.status 等中心负责人决定（含结清）': { of: ['center_decision', 'status'], states: {
    open: { go: [D('decide_center', null)], back: [D('decide_center', null)], self: [F('withdraw_card_settle', 'card.manage'), O('withdraw_fixed_change')] },
    approved: { end: '已决定' }, returned: { end: '已退回，可以再提' }, withdrawn: { end: '已撤回，可以再提' } } },
  'fund_project.status 经费项目': { of: ['fund_project', 'status'], states: { active: { go: [F('close_fund_project', 'card.manage')], back: [F('save_fund_project', 'card.manage'), F('delete_fund_project', 'card.manage')] }, closed: { go: [F('confirm_project_return', 'card.manage')], back: 8 } } },
  'expense_request.status 支出申请': { of: ['expense_request', 'status'], states: {
    pending: { go: [O('confirm_request'), F('check_request', 'request.process'), D('approve_request', 'request.approve')], back: [O('confirm_request'), F('check_request', 'request.process'), D('reject_request', 'request.approve')], self: 4 },
    committed: { go: [F('send_to_school', 'request.process')], back: [F('release_request', 'request.adjust')] },
    at_school: { go: [F('post_voucher', 'ledger.post')], back: [F('school_return', 'request.process')] },
    returned: { go: [F('send_to_school', 'request.process'), F('move_request', 'request.process')], back: [F('release_request', 'request.adjust')] },
    posted: { go: [], back: [F('edit_posted', 'ledger.post')], last: true }, released: { end: '已作废' }, rejected: { end: 4 } } },
  'salary_month.status 工资表': { of: ['salary_month', 'status'], states: {
    draft: { go: [F('submit_salary_month', 'salary.manage')], back: [F('delete_salary_month', 'salary.manage')] },
    submitted: { go: [D('director_decide_salary_month', 'salary.confirm')], back: [D('director_decide_salary_month', 'salary.confirm')] },
    approved: { go: [F('confirm_salary_month', 'salary.manage')], back: [F('unconfirm_salary_month', 'salary.manage')] },
    confirmed: { go: [F('build_payroll', 'payroll.run')], back: [F('unconfirm_salary_month', 'salary.manage')] } } },
  'labor_entry.status 课题提报的劳务': { of: ['labor_entry', 'status'], states: {
    pending: { go: [F('decide_labor', 'salary.manage')], back: [F('decide_labor', 'salary.manage')], self: [O('withdraw_labor')] },
    returned: { go: [O('resubmit_labor')], back: [O('withdraw_labor')] }, confirmed: { go: [F('submit_salary_month', 'salary.manage')], back: 7 } } },
  'payroll_sheet.status 发放表': { of: ['payroll_sheet', 'status'], states: {
    draft: { go: [F('submit_payroll', 'role'), F('post_payroll', 'payroll.run')], back: [F('delete_payroll', 'payroll.run')] },
    submitted: { go: [F('post_payroll', 'payroll.run')], back: [F('return_payroll', 'payroll.run')] },
    posted: { go: [], back: [F('unpost_payroll', 'payroll.run')], last: true } } },
  'petty_cash.status 备用金': { of: ['petty_cash', 'status'], states: {
    pending: { go: [D('decide_petty_cash', 'petty.approve')], back: [D('decide_petty_cash', 'petty.approve')], self: [O('decide_petty_cash')] },
    approved: { go: [F('settle_petty_cash', 'petty.settle')], back: [F('settle_petty_cash', 'petty.settle')] }, settled: { go: [], back: 8, last: true }, rejected: { end: '已驳回，再提一份' }, withdrawn: { end: '已撤回' } } },
};
// 已知还没补的（流程表 4 到 10），这里明写；5、6、10 不是某个状态的事，另外查
const GAPS = { 4: '支出申请：申请人撤不回，退回要重填一张', 5: '没有票据', 6: '工资没挂劳务行不提醒', 7: '劳务确认后退不回', 8: '备用金核销、项目结题和上缴登记错了改不回', 9: '调剂、提高上限提交后申请人撤不回', 10: '方案批准后加不了新的经费来源' };

const fns = new Map();
for (const r of await q("select p.proname, string_agg(p.prosrc, E'\\n') src, bool_or(has_function_privilege('app_api', p.oid, 'execute')) run from pg_proc p where p.pronamespace = 'public'::regnamespace group by 1")) fns.set(r.proname, r);
const holds = async (uid, perm) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid]); return (await one('select has_perm($1) v', [perm])).v; };
const usable = async (where, [who, fn, perm]) => {
  ok(fns.get(fn)?.run, `${where}：没有办事函数 ${fn}，或接口层不能执行`); ok(RPC[fn], `${where}：Worker 没有登记 ${fn}`);
  // role：函数直接看角色，没有对应到某项权限
  if (perm === 'role') ok(/need_role\([^)]*'finance'/.test(fns.get(fn).src), `${where}：${fn} 不让财务岗办`);
  else if (perm) { ok(await holds(UID[who], perm), `${where}：${who} 没有 ${perm}，${fn} 办不了`);
    ok(fns.get(fn).src.includes(`'${perm}'`) || (await one('select count(*)::int c from rbac_fn where fn = $1 and perm = $2', [fn, perm])).c > 0, `${where}：${fn} 看的不是 ${perm}`); }
};
const used = new Set(); let states = 0;
for (const [name, o] of Object.entries(FLOW)) {
  const def = (await q("select pg_get_constraintdef(oid) d from pg_constraint where conrelid = to_regclass($1) and contype = 'c'", [o.of[0]])).map((r) => r.d).find((d) => new RegExp(`\\(\\(?${o.of[1]} = ANY`).test(d));
  ok(def, `${name}：找不到状态约束`); assert.deepEqual(Object.keys(o.states).sort(), [...def.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort(), `${name}：状态有增减，流程表要跟着改`); n++;
  for (const [s, x] of Object.entries(o.states)) {
    const where = `${name} ${s}`; states++;
    if ('end' in x) { if (typeof x.end === 'number') { ok(GAPS[x.end], where); used.add(x.end); } continue; }
    ok(x.last || x.go.length > 0, `${where}：没有往前的路`); for (const p of x.go) await usable(where + ' 往前', p);
    for (const side of ['back', 'self']) { const v = x[side]; if (v === undefined) { ok(side === 'self', `${where}：没有往回的路`); continue; }
      if (typeof v === 'number') { ok(GAPS[v], `${where}：缺口 ${v} 没有写明`); used.add(v); } else { ok(v.length > 0, `${where}：没有往回的路`); for (const p of v) await usable(where + ' 往回', p); } }
  }
}
// 等别人决定的状态，都要写明提交的人怎么撤回（或是哪一条缺口）
for (const [t, s] of [['fixed_change.status 调整申请', 'pending'], ['budget_shift.status 调剂', 'pending'], ['cap_request.status 提高上限', 'pending'], ['center_decision.status 等中心负责人决定（含结清）', 'open'], ['expense_request.status 支出申请', 'pending'], ['petty_cash.status 备用金', 'pending'], ['labor_entry.status 课题提报的劳务', 'pending']]) ok('self' in FLOW[t].states[s], `${t} ${s} 要写提交人怎么撤回`);
// 缺口真的还在：补好了就要从 GAPS 里划掉，并把路写进上面的表
const has = (...names) => names.filter((f) => fns.has(f)), still = async (k, open, how) => { ok(open, `缺口 ${k}（${GAPS[k]}）看起来补好了：${how}。请从 GAPS 划掉并写进 FLOW`); used.add(k); };
await still(4, has('withdraw_request', 'resubmit_request').length === 0, '有了撤回或重交支出申请的函数');
await still(5, (await one("select count(*)::int c from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname ~ 'invoice|receipt'")).c === 0, '有了票据表');
await still(6, !/劳务行/.test(fns.get('submit_salary_month').src), '提交工资表时提到了劳务行');
await still(7, /不在待确认状态/.test(fns.get('decide_labor').src) && has('unconfirm_labor', 'return_labor').length === 0, '劳务确认后可以退回');
await still(8, has('unsettle_petty_cash', 'reopen_petty_cash', 'reopen_fund_project', 'undo_fund_surplus').length === 0, '有了改回的函数');
await still(9, has('withdraw_budget_shift', 'withdraw_cap_request').length === 0, '有了撤回的函数');
await still(10, /plan_open/.test(fns.get('save_budget_source').src) && has('submit_source_add').length === 0, '方案批准后可以加来源');
assert.deepEqual([...used].sort((a, b) => a - b), [4, 5, 6, 7, 8, 9, 10], '已知缺口正好是 4 到 10'); n++;
console.log(`finance-flow：${Object.keys(FLOW).length} 类对象 ${states} 个状态，${n} 项断言全部通过；已知缺口：${Object.entries(GAPS).map(([k, v]) => `${k} ${v}`).join('；')}`);
