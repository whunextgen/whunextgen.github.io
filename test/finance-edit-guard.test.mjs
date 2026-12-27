// 0759 多人同时改财务的同一项：不同的格都留下，同一格不悄悄盖掉；额度、状态、权限的规矩一条不变；原来的保存函数照旧能用。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite(), dir = new URL('../supabase/migrations/', import.meta.url), FILE = '0759_finance_edit_guard.sql';
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) await db.exec(read(f));
await db.exec(read(FILE));   // 重跑不出错
eq(read(FILE).split('\n').filter((l) => /^\s*(begin;|commit;|rollback;|end;|start transaction;|\\)/i.test(l)), [], '迁移里没有事务语句和反斜杠命令');
const q = async (s, a) => (await db.query(s, a)).rows, one = async (s, a) => (await q(s, a))[0];
const as = async (u, s, a) => { await q(`select set_config('app.uid', $1, false), set_config('app.role_cache', '', false), set_config('app.perm_cache', '', false)`, [u]); await db.exec('set role app_api'); try { return await q(s, a); } finally { await db.exec('reset role'); } };
const no = async (re, m, ...x) => { let e; try { await as(...x); } catch (v) { e = v; } assert.ok(e, `${m}：应当不让`); assert.match(e.message, re, m); n++; };
await q("select set_config('app.today', '2026-12-27', false)");
const user = async (name, role) => (await one('insert into app_user(name, role) values ($1, $2) returning id', [name, role])).id;
const F = await user('虚构财务甲', 'finance'), G = await user('虚构财务乙', 'finance'), D = await user('虚构中心负责人', 'director'), E = await user('虚构负责人二', 'director'), O = await user('虚构课题负责人', 'member'), M = await user('虚构成员', 'member');

// ---------- 摆数据 ----------
await db.exec('set session_replication_role = replica');
const ins = async (t, o) => { const k = Object.keys(o); return (await one(`insert into ${t} (${k.join()}) values (${k.map((_, i) => `$${i + 1}`).join()}) returning *`, Object.values(o))).id; };
const T = await ins('card_template', { code: 'ZT', name: '虚构模板' }), S = await ins('template_subject', { template_id: T, code: 'E', name: '虚构业务费', sort: 1 }), S2 = await ins('template_subject', { template_id: T, code: 'H', name: '虚构材料费', sort: 2 });
const P = await ins('fund_project', { name: '虚构项目甲', template_id: T, quota: 100000, source: 'school', end_rule: 'recall', status: 'active' }), P2 = await ins('fund_project', { name: '虚构项目乙', template_id: T, status: 'active' });
const C = await ins('fund_card', { card_no: 'ZC-1', name: '虚构卡', template_id: T, project_id: P, year: 2026, start_date: '2026-01-01', cutoff_date: '2027-06-30', end_rule: 'recall', status: 'active' });
const CE = await ins('budget_category', { code: 'ZE', name: '虚构材料', sort: 1 }), CQ = await ins('budget_category', { code: 'ZQ', name: '虚构设备', sort: 2, asset: true });
await q('insert into category_subject (category_id, subject_id) values ($1, $2)', [CE, S]);
await q("insert into budget_year (year, due_date, stage, plan_at, fixed_total) values (2027, '2026-11-15', 'fixed', now(), 200000)");
await q("insert into budget_year (year, due_date, stage) values (2028, '2027-11-15', 'declare'), (2029, '2028-11-15', 'declare')");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 100000), (2027, $2, 100000), (2028, $1, 90000), (2029, $1, 90000)', [P, P2]);
const K = await ins('project', { code: 'ZP1', name: '虚构课题', owner_id: O, layer: 'big' });
await q('insert into project_cap (year, project_id, amount) values (2027, $1, 90000), (2029, $1, 50000)', [K]);
const B = await ins('project_budget', { year: 2027, project_id: K, status: 'submitted' }), B9 = await ins('project_budget', { year: 2029, project_id: K, status: 'draft' });
const ln = (b, c, p, f) => ins('project_budget_line', { budget_id: b, category_id: c, purpose: p, q1: f, applied: f, fixed: f });
const L1 = await ln(B, CE, '虚构耗材', 10000), L2 = await ln(B, CE, '虚构差旅', 20000), LQ = await ln(B, CQ, '虚构设备行', 30000);
const LD = await ins('project_budget_line', { budget_id: B9, category_id: CE, purpose: '虚构草稿行', q1: 1000, q2: 2000 });
const MO = await ins('budget_module', { year: 2028, project_id: K, amount: 5000 }), TI = await ins('budget_tier', { year: 2028, name: '虚构一档', amount: 20000, slots: 2, limits: JSON.stringify([{ category_id: CE, ratio: 0.3 }]) });
const PER = await ins('person', { name: '虚构人员', status: 'active' }), PT = await ins('pay_type', { name: '虚构劳务', subject_code: 'E', monthly_cap: 5000 }), PG = await ins('pay_grade', { track: 'research', grade: '虚构九级', base: 1000 });
const R = await ins('resource', { kind: 'asset', name: '虚构显示器', total: 10 }), AL = await ins('resource_allocation', { resource_id: R, user_id: M, quota: 2, from_date: '2026-10-01' });
const API = await ins('resource', { kind: 'api', name: '虚构接口', total: 1000 }), AA = await ins('resource_allocation', { resource_id: API, user_id: M, quota: 200, from_date: '2026-10-01', used: 10, used_on: '2026-11-01' });
await db.exec('set session_replication_role = origin');

const edit = 'select finance_edit($1, $2, $3, $4, $5) id', cell = async (what, id, k) => (await one('select v from finance_cells($1, $2) where k = $3', [what, id, k]))?.v ?? null;
const same = (a, b) => (a == null || b == null ? a === b : /^[\d.]+$/.test(a) && /^[\d.]+$/.test(String(b)) ? Number(a) === Number(b) : a === String(b));
// 两个人从同一页打开：甲改 x、乙改 y，两样都留下；乙再拿旧的 x 改，拒绝并写明；看过再改可以
const pair = async (what, id, [x, x0, x1, x2, label], y = null, [a, b] = [F, G], note = null) => {
  const w = (u, to, was) => as(u, edit, [what, id, to, was, note]), at = `${what}.${x}`;
  await w(a, { [x]: x1 }, { [x]: x0 });
  if (y) { await w(b, { [y[0]]: y[2] }, { [y[0]]: y[1] }); assert.ok(same(await cell(what, id, y[0]), y[2]), `${what}.${y[0]}`); }
  assert.ok(same(await cell(what, id, x), x1), `${at} 没被 ${y?.[0]} 盖掉`); n++;
  await no(new RegExp(`「${label}」刚被别人改成「.+」，没有保存。请关掉重新打开，看过再改`), at, b, edit, [what, id, { [x]: x2 }, { [x]: x0 }, note]);
  assert.ok(same(await cell(what, id, x), x1), `${at} 拒绝后不变`);
  await w(b, { [x]: x2 }, { [x]: x1 }); assert.ok(same(await cell(what, id, x), x2), `${at} 看过再改`); n++;
};
await pair('fund_project', P, ['quota', '100000', '120000', '130000', '额度'], ['note', '', '虚构备注']);
await pair('fund_project', P, ['close_rule', 'none', 'return', 'none', '项目结束处理'], ['school_no', null, 'ZX-9']);
await pair('fund_project', P, ['end_rule', 'recall', 'carry', 'recall', '经费卡到期处理'], ['name', '虚构项目甲', '虚构项目甲改']);
await pair('card', C, ['granted', '', '50000', '60000', '下达数'], ['priority', '', '3']);
await pair('card', C, ['cutoff_date', '2027-06-30', '2027-07-31', '2027-08-31', '单据截止日'], ['applied', '', '70000']);
await pair('card', C, ['pooled', 'false', 'true', 'false', '控制方式'], ['received', '', '1000']);
await pair('card_budget', C, [S, 0, 1000, 1500, '虚构业务费的预算'], [S2, 0, 800], [D, E]);
const NODE = `${C}|2027-03-31`;
await as(F, edit, ['card_node', NODE, { ratio: 0.5, consequence: '虚构通报' }, { ratio: null, consequence: null }, null]);
await no(/「要求比例」刚被别人改成「50%」/, '两人各自新增同一天的节点', G, edit, ['card_node', NODE, { ratio: 0.8, consequence: '虚构回收' }, { ratio: null, consequence: null }, null]);
await pair('card_node', NODE, ['ratio', 0.5, 0.6, 0.7, '要求比例'], ['consequence', '虚构通报', '虚构清零']);
const SU = (await as(F, 'select save_card_subject(null, $1, $2) id', [C, '虚构子目']))[0].id;
await pair('card_subject', SU, ['name', '虚构子目', '虚构子目甲', '虚构子目乙', '预算科目的名称']);
await as(F, 'select delete_card_subject($1)', [SU]);   // 卡上有自己的科目时，核算只认这些科目
await pair('budget_line', LD, ['q1', '1000', '1100', '1200', '第一季度'], ['purpose', '虚构草稿行', '虚构草稿行改'], [O, F]);
await pair('line_fixed', L1, ['fixed', 10000, 11000, 12000, '核定数'], null, [F, G], '虚构原因');
await pair('budget_source', `2028|${P}`, ['amount', 90000, 95000, 96000, '计入金额'], ['note', '', '虚构说明']);
await pair('budget_module', MO, ['amount', 5000, 5500, 6000, '金额'], ['note', '', '虚构说明']);
await pair('budget_tier', TI, ['amount', 20000, 21000, 22000, '每个课题的金额'], ['token_amount', '', 30]);
await pair('budget_tier', TI, ['name', '虚构一档', '虚构甲档', '虚构乙档', '档次名称'], ['slots', 2, 3]);
eq(JSON.parse(await cell('budget_tier', TI, 'limits')).length, 1, '没碰的限制还在');
await pair('project_cap', `2029|${K}`, ['amount', 50000, 20000, 5000, '上限'], null, [D, E]);
await pair('budget_category', CE, ['name', '虚构材料', '虚构材料甲', '虚构材料乙', '名称'], ['sort', 1, 5]);
await as(F, edit, ['budget_category', CE, { subjects: [S2, S] }, { subjects: [S] }, null]);
await no(/「对应的学校科目」刚被别人改成/, '对应科目整组比', G, edit, ['budget_category', CE, { subjects: [S2] }, { subjects: [S] }, null]);
await as(G, edit, ['budget_category', CE, { subjects: [S] }, { subjects: [S, S2] }, null]); eq(JSON.parse(await cell('budget_category', CE, 'subjects')), [S], '不分先后，看过再改可以');
await pair('pay_type', PT, ['monthly_cap', 5000, 6000, 7000, '每人每月上限'], ['name', '虚构劳务', '虚构劳务改'], [F, D]);
await pair('pay_grade', PG, ['base', 1000, 1100, 1200, '每月基本工资'], ['active', 'true', 'false'], [F, D]);
await pair('resource', R, ['total', 10, 12, 13, '库存数量'], ['location', '', '虚构柜子'], [D, E]);
await pair('resource', R, ['spec', '', '虚构规格甲', '虚构规格乙', '规格型号'], ['name', '虚构显示器', '虚构显示器改'], [D, E]);
await pair('allocation', AL, ['asset_no', '', 'Z-1', 'Z-2', '资产编号'], ['location', '', '虚构柜子'], [D, E]);
await pair('allocation', AA, ['used', 10, 20, 30, '已用'], ['quota', 200, 250], [D, E]);
await pair('template', T, ['name', '虚构模板', '虚构模板甲', '虚构模板乙', '模板名称'], ['code', 'ZT', 'ZT2']);
await pair('subject', S, ['name', '虚构业务费', '虚构业务费甲', '虚构业务费乙', '科目名称'], ['school_name', '', '虚构学校名']);
const TC = (await as(F, 'select save_cap(null, $1, $2, 0.9, $3) id', [T, '虚构上限', JSON.stringify([S])]))[0].id;
await pair('template_cap', TC, ['max_ratio', 0.9, 0.95, 0.96, '上限'], ['name', '虚构上限', '虚构上限改']);
const ET = (await as(F, 'select save_expense_type(null, $1) id', ['虚构类型']))[0].id;
await pair('expense_type', ET, ['name', '虚构类型', '虚构类型甲', '虚构类型乙', '名称'], ['finance_only', 'false', 'true']);
await as(D, edit, ['emergency_limit', '2031', { per_request: 100, per_year: 500 }, { per_request: null, per_year: null }, null]);
await pair('emergency_limit', '2031', ['per_request', 100, 150, 200, '单笔上限'], ['per_year', 500, 600], [D, E]);

// 资源计划：整份存，别人刚加过一项的不盖掉
const item = (name) => ({ name, qty: 1, unit_price: 100 });
await as(F, edit, ['line_items', LQ, { items: [item('虚构甲件')] }, { items: [] }, null]);
await no(/「资源计划」刚被别人改成「1 项，合计 100」/, '资源计划', G, edit, ['line_items', LQ, { items: [item('虚构乙件')] }, { items: [] }, null]);
const it = await q('select id, name, qty, unit_price from budget_line_item where line_id = $1', [LQ]); eq(it.map((x) => x.name), ['虚构甲件']);
await as(G, edit, ['line_items', LQ, { items: [...it, item('虚构乙件')] }, { items: it }, null]); eq((await q('select 1 from budget_line_item where line_id = $1', [LQ])).length, 2);

// 人员经费排布：按月比
await as(D, 'select set_card_pooled($1, true)', [C]);
const plan = (u, amount, was) => [u, edit, ['staff', `${PER}|${PT}`, { from_month: '2027-01-01', to_month: '2027-02-01', card_id: C, amount }, was, null]];
const saw = (v) => ({ '2027-01-01': v && `${C}|${v}`, '2027-02-01': v && `${C}|${v}` }), paid = async () => (await q('select amount::float a from staff_assignment where person_id = $1 order by month', [PER])).map((x) => x.a);
await as(...plan(F, 300, saw(null))); await no(/「2027-01 的排布」刚被别人改成「ZC-1 · 300」/, '排布', ...plan(D, 400, saw(null))); eq(await paid(), [300, 300]);
await as(...plan(D, 400, saw(300))); await no(/刚被别人改成「ZC-1 · 400」/, '撤销旧的排布', ...plan(F, null, saw(300))); await as(...plan(F, null, saw(400))); eq(await paid(), []);
await no(/「2027-01 的排布」刚被别人改成「空」/, '排布刚被撤掉', ...plan(D, 500, saw(400)));

// 核算表：一行的放法整份比；两行互不影响；一样不成都不存
const js = JSON.stringify, place = 'select place_edit(2027, $1, $2) n', pt = (l, amount, fp = P) => (amount ? { line_id: l, fund_project_id: fp, subject_id: S, amount } : { line_id: l });
const at = async (l) => (await q('select fund_project_id fp, amount::float a from budget_allocation where line_id = $1 order by amount', [l])).map((x) => [x.fp === P ? '甲' : '乙', x.a]);
await as(F, place, [js([pt(L1, 5000)]), js([pt(L1)])]); await as(G, place, [js([pt(L2, 7000)]), js([pt(L2)])]); eq([await at(L1), await at(L2)], [[['甲', 5000]], [['甲', 7000]]], '各放各的行');
await no(/「虚构耗材」的放法刚被别人改成「虚构项目甲改 · 虚构业务费乙 5000」，没有保存/, '同一行', G, place, [js([pt(L2, 8000), pt(L1, 6000, P2)]), js([pt(L2, 7000), pt(L1)])]);
eq([await at(L1), await at(L2)], [[['甲', 5000]], [['甲', 7000]]], '有一行冲突，别的行也不存');
await as(G, place, [js([pt(L1, 2000), pt(L1, 3000, P2)]), js([pt(L1, 5000)])]); eq(await at(L1), [['甲', 2000], ['乙', 3000]]);
await as(F, place, [js([pt(L1)]), js([pt(L1, 3000, P2), pt(L1, 2000)])]); eq(await at(L1), [], '先后次序不同不算改过；撤空');
await no(/超过/, '超过核定数仍拦住', F, place, [js([pt(L1, 999999)]), js([pt(L1)])]);
await no(/无权|权限/, '没有权限的放不了', M, place, [js([pt(L1, 1)]), '[]']); await no(/没有改动/, '空的', F, place, ['[]', '[]']);

// 工资、盘点、已入账
await pair('person_pay', PER, ['way', 'undecided', 'none', 'ra', '发放办法'], null, [F, D]);
await db.exec('set session_replication_role = replica');
await q("insert into salary_month (month) values ('2026-12-01')");
const SL = await ins('salary_line', { month: '2026-12-01', person_id: PER, base: 1000, amount: 1000, campus: 'in' }), SB = await ins('salary_bonus', { salary_line_id: SL, reason: '虚构奖励', amount: 100 });
const RQ = await ins('expense_request', { code: 'ZR1', card_id: C, subject_id: S, expense_type_id: ET, title: '虚构支出', amount: 800, eta_date: '2026-12-01', status: 'posted', requested_by: O });
await db.exec('set session_replication_role = origin');
await as(F, edit, ['salary_line', SL, { amount: 1500, note: '虚构原因' }, { amount: 1000, note: null }, null]);
await no(/「实发」刚被别人改成「1500」/, '实发', D, edit, ['salary_line', SL, { amount: 1600 }, { amount: 1000 }, null]);
await as(D, edit, ['salary_line', SL, { note: '虚构原因改' }, { note: '虚构原因' }, null]); eq([Number(await cell('salary_line', SL, 'amount')), await cell('salary_line', SL, 'note')], [1500, '虚构原因改']);
await pair('salary_bonus', SB, ['amount', 100, 200, 300, '奖金金额'], ['reason', '虚构奖励', '虚构奖励改'], [F, D]);
await as(D, edit, ['year_check', `2027|${R}`, { actual: 13, note: '' }, { actual: null, note: null }, null]);
await no(/「实盘」刚被别人改成「13」/, '盘点', E, edit, ['year_check', `2027|${R}`, { actual: 12, note: '虚构差异' }, { actual: null, note: null }, null]);
await as(F, edit, ['posted', RQ, { amount: 900 }, { amount: 800 }, '虚构更正']); await no(/「金额」刚被别人改成「900」/, '已入账', D, edit, ['posted', RQ, { amount: 700 }, { amount: 800 }, '虚构更正']);
await as(D, edit, ['posted', RQ, { title: '虚构支出改' }, { title: '虚构支出' }, '虚构更正']); eq([await cell('posted', RQ, 'title'), Number(await cell('posted', RQ, 'amount'))], ['虚构支出改', 900]);

// 规矩不变：额度、上限、状态仍由原来的函数拦
await no(/超过|超出/, '核定数超过课题上限', F, edit, ['line_fixed', L1, { fixed: 500000 }, { fixed: 12000 }, '虚构原因']);
await no(/调整原因/, '改核定数要写原因', F, edit, ['line_fixed', L1, { fixed: 12500 }, { fixed: 12000 }, null]);
await no(/明细/, '下达数不能低于明细', F, edit, ['card', C, { granted: 1 }, {}, null]);
await no(/已提交|提交|截止/, '已提交的预算行不能改', F, edit, ['budget_line', L1, { q1: 1 }, {}, null]);
await no(/请填写金额/, '方案金额空着不当作移出', F, edit, ['budget_module', MO, { amount: '' }, {}, null]); eq((await one('select count(*)::int c from budget_module where id = $1', [MO])).c, 1);
await no(/「额度」填的内容不对/, '不是数', F, edit, ['fund_project', P, { quota: '一百' }, {}, null]);
// 权限：无权的人也问不出现在是什么
for (const [what, id, k] of [['fund_project', P, 'quota'], ['card', C, 'granted'], ['pay_grade', PG, 'base'], ['budget_line', LD, 'q1'], ['budget_tier', TI, 'amount'], ['template', T, 'name'], ['resource', R, 'total'], ['staff', `${PER}|${PT}`, 'amount'], ['project_cap', `2029|${K}`, 'amount'], ['line_items', LQ, 'items'], ['posted', P, 'title']])
  await no(/无权|权限/, `${what} 权限`, M, edit, [what, id, { [k]: '1' }, { [k]: '0' }, null]);
await no(/permission denied/, '内部函数不开放', F, "select * from finance_cells('card', $1)", [C]);
await no(/没有「nope」这一格/, '格名写错', F, edit, ['card', C, { nope: 1 }, {}, null]); await no(/没有「nope」这一项/, '项写错', F, edit, ['nope', C, { a: 1 }, {}, null]); await no(/没有改动/, '空的', F, edit, ['card', C, {}, {}, null]);
await no(/已经不在了/, '刚被删掉', F, edit, ['budget_module', '00000000-0000-4000-8000-000000000009', { amount: 1 }, {}, null]);

// 新建项目一次存好；原来的保存函数（智能体在用）照旧，不带改之前的值就不核对
const NEW = (await as(F, edit, ['fund_project', null, { name: '虚构新项目', template_id: T, end_rule: 'recall', close_rule: 'return', quota: '', source: '', owner_id: '' }, {}, null]))[0].id;
eq(await one('select name, close_rule, quota from fund_project where id = $1', [NEW]), { name: '虚构新项目', close_rule: 'return', quota: null });
await as(G, "select save_fund_project($1, '虚构新项目', null, null, null, 5, null, null, $2, 'recall')", [NEW, T]); eq(Number(await cell('fund_project', NEW, 'quota')), 5);
await as(G, edit, ['fund_project', NEW, { quota: 6 }, {}, null]); eq(Number(await cell('fund_project', NEW, 'quota')), 6, '不带改之前的值，只改这一格');
await as(G, 'select place_lines(2027, $1)', [js([pt(L1, 1000)])]); eq(await at(L1), [['甲', 1000]]);
await as(G, 'select set_card_granted($1, 65000)', [C]); eq(Number(await cell('card', C, 'granted')), 65000);
eq(await q("select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('save_fund_project','save_card','save_budget_line','place_lines','place_api_rows','set_budget','save_pay_type','finance_edit','place_edit') group by 1 having count(*) > 1"), [], '没有重载');
const { RPC } = await import('../worker/src/index.ts');
eq([RPC.finance_edit?.map((x) => x[0]), RPC.place_edit?.map((x) => x[0]), RPC.save_fund_project?.length, RPC.place_lines?.length], [['what', 'id', 'to', 'was', 'note'], ['year', 'parts', 'was', 'api', 'api_was'], 11, 2]);
console.log(`finance-edit-guard: ${n} 项通过`); await db.close(); process.exit(0);
