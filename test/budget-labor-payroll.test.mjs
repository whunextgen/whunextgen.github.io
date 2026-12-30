// 劳务行经工资表发放（年度预算推行第 6 步，12-09 定；migration 0315，web/src/pages/Labor.tsx、Salary.tsx、Project.tsx、Account.tsx）。只用虚构人员和金额。核对：
// 一、课题负责人提报劳务、编工资表的人确认或退回，各自的权限和通知；
// 二、超出劳务行剩余、课题没核算完成的行、非劳务行、年度外的月份都拒绝；
// 三、劳务计入这一行的已用（line_exec、v_alloc、topic_unit_exec），工资表确认后算已入账；
// 四、劳务行不能提支出申请，别的行不受影响；
// 五、中心固定工资：工资条计入劳务行（逐条、全部计入），改金额跟着改、超出拒绝，有待确认的提报不能确认工资表；
// 六、可见性：课题的普通成员、人事岗看不到金额；第 06 步登记学校下达时劳务一起挂卡；
// 七、页面；不用请假、缺席、补看。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块（同 test/budget-api-recharge.test.mjs）：视图数据用 FIX 代替 ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const ts = wreq('typescript');
const { renderToStaticMarkup } = wreq('react-dom/server');
const React = wreq('react');
const SRC = path.resolve('web/src');
let FIX = {};
const apiMock = {
  useViews: (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v, f]]) => [k, (FIX[v] ?? []).filter((r) => !f?.year || String(r.year) === f.year)])), error: undefined, reload: () => {} }),
  rpc: () => Promise.resolve(null), subjectsOf: () => [], prefetch: () => {}, view: () => Promise.resolve([]), list: (v) => (Array.isArray(v) ? v : []),
  ApiError: class extends Error {}, personLabel: (x) => String(x ?? ''),
};
const cache = new Map();
function load(file) {
  if (file === path.join(SRC, 'api.ts')) return apiMock;
  if (/hooks\/use-mobile\.tsx?$/.test(file)) return { useIsMobile: () => false };   // 照电脑上的样子画
  if (cache.has(file)) return cache.get(file).exports;
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  cache.set(file, module);
  const req = (m) => {
    if (m.startsWith('@/')) m = path.resolve('web/src', m.slice(2));
    if (!/^[./]/.test(m)) return wreq(m);
    const base = path.resolve(path.dirname(file), m);
    const hit = [base, `${base}.ts`, `${base}.tsx`].find((p) => existsSync(p) && !p.endsWith('/'));
    if (!hit || /\.css$/.test(hit)) return {};
    return load(hit);
  };
  new Function('require', 'module', 'exports', js)(req, module, module.exports);
  return module.exports;
}
const { BudgetYearPage } = load(path.join(SRC, 'pages/BudgetYear.tsx'));
const { LaborPanel } = load(path.join(SRC, 'pages/Labor.tsx'));
const { SalaryPage } = load(path.join(SRC, 'pages/Salary.tsx'));
const page = (me, step) => renderToStaticMarkup(React.createElement(BudgetYearPage, { me, year: '2027', step, query: '' }));

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid ?? '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (what, re, uid, sql, p = []) => {
  let err = null;
  try { await (uid ? as(uid, () => q(sql, p)) : q(sql, p)); } catch (e) { err = e; }
  assert.ok(err, `${what}：应当报错`); assert.match(err.message, re, `${what}：${err.message}`); n++;
};
let seq = 0;
const user = async (name, role = 'member', grant = null) => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_demo_${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  if (grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, grant]);
  return id;
};
const outbox = async (uid) => Number((await one('select count(*) v from feishu_outbox where user_id = $1', [uid])).v);
const lastMsg = async (uid) => (await one("select payload->>'text' t from feishu_outbox where user_id = $1 order by id desc limit 1", [uid]))?.t ?? '';
await q("select set_config('app.today', '2026-12-09', false)");
const F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), O = await user('虚构课题负责人'), M = await user('虚构成员');
const O2 = await user('虚构另一课题负责人'), H = await user('虚构人事', 'member', 'hr');
const X = (await one("insert into person(name,status) values('虚构助理','active') returning id")).id;
const Y = (await one("insert into person(name,status) values('虚构博士','active') returning id")).id;

await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')");
const S = {};
for (const [k, code, name, sort] of [['labor', 'L', '劳务费', 1], ['mat', 'M', '虚构材料费', 2]]) S[k] = await ins('insert into template_subject (template_id, code, name, sort) values ($1,$2,$3,$4)', [T, code, name, sort]);
const FA = await ins("insert into fund_project (name, template_id, status) values ('虚构项目甲', $1, 'active')", [T]);
const KA = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule) values ('KA', '虚构经费卡KA', $1, $2, 2027, '2026-11-01', '2027-12-31', 'carry')", [T, FA]);
for (const s of [S.labor, S.mat]) await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,500000)', [KA, s]);
const CL = (await one("select id from budget_category where code = 'LABOR'")).id;
const CM = (await one("select id from budget_category where code = 'MATERIAL'")).id;
await q('insert into category_subject (category_id, subject_id) values ($1,$2), ($3,$4) on conflict do nothing', [CL, S.labor, CM, S.mat]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 500000)', [FA]);
const P1 = await ins("insert into project (code, name, owner_id, layer) values ('ZP1', '虚构课题一', $1, 'big')", [O]);
const P2 = await ins("insert into project (code, name, owner_id, layer) values ('ZP2', '虚构课题二', $1, 'big')", [O2]);
const P0 = await ins("insert into project (code, name, owner_id, layer, kind) values ('ZP0', '虚构中心公共开支', $1, 'big', 'public')", [D]);
await q("insert into project_member(project_id,user_id,person_id,joined_on) values ($1,$2,(select id from person where user_id = $2),'2026-11-01')", [P1, M]);
const budget = (p) => ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [p]);
const B1 = await budget(P1), B2 = await budget(P2), B0 = await budget(P0);
const line = (b, c, purpose, amt) => ins('insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values ($1,$2,$3,$4,0,0,0,$4)', [b, c, purpose, amt]);
const LL = await line(B1, CL, '虚构劳务', 10000), LM = await line(B1, CM, '虚构材料', 5000), LL2 = await line(B2, CL, '虚构没核算的劳务', 3000), LC = await line(B0, CL, '虚构中心固定工资', 20000);
const alloc = (l, card, sub, amt) => q('insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount) values ($1,$2,$3,$4,$5)', [l, FA, card, sub, amt]);
await alloc(LL, null, S.labor, 10000); await alloc(LM, null, S.mat, 5000); await alloc(LL2, null, S.labor, 3000); await alloc(LC, KA, S.labor, 20000);
const ET = await ins("insert into expense_type (name) values ('虚构类型')");
await db.exec('set session_replication_role = origin');
await as(F, () => q('select issue_topic(2027, $1)', [P1]));
await as(F, () => q('select issue_topic(2027, $1)', [P0]));

// ---------- 一、二、提报 ----------
const prop = (l, person, month, amt) => `select propose_labor('${l}', '${person}', '${month}', ${amt}, '虚构说明') v`;
await raises('课题成员不能提报', /劳务由这一行的课题负责人提报/, M, prop(LL, X, '2026-12-01', 1000));
await raises('别的课题负责人不能提报', /劳务由这一行的课题负责人提报/, O2, prop(LL, X, '2026-12-01', 1000));
await raises('课题没核算完成的行不能发放', /劳务行「虚构没核算的劳务」还不能发放：课题还没有核算完成，或这一行已驳回/, O2, prop(LL2, X, '2026-12-01', 1000));
await raises('非劳务行不走工资表', /只有劳务行经工资表发放/, O, prop(LM, X, '2026-12-01', 1000));
await raises('月份须在年度内', /月份须在 2027 年度内/, O, prop(LL, X, '2027-11-01', 1000));
const f0 = await outbox(F);
const E1 = (await as(O, () => one(prop(LL, X, '2026-12-01', 3000)))).v;
assert.deepEqual(await one('select status, source, fund_project_id, subject_id, card_id, amount::float8 a from labor_entry where id = $1', [E1]), { status: 'pending', source: 'topic', fund_project_id: FA, subject_id: S.labor, card_id: null, a: 3000 }, '提报：待确认，记在这一行没挂卡的放法上'); n++;
assert.ok(await outbox(F) === f0 + 1 && /待确认：ZP1「虚构劳务」提报 2026-12 劳务，虚构助理 3,000\.00 元/.test(await lastMsg(F)), '通知编工资表的人'); n++;
await raises('超出劳务行剩余', /超出劳务行「虚构劳务」的剩余：核定 10000(\.00)?，已用 3000(\.00)?，剩余 7000(\.00)?，不足 8000/, O, prop(LL, Y, '2027-01-01', 8000));

// ---------- 三、已用 ----------
const ex = async (l) => as(F, () => one('select used::float8 used, actual::float8 actual, pending::float8 pending from api.line_exec where id = $1', [l]));
assert.deepEqual(await ex(LL), { used: 3000, actual: 0, pending: 3000 }, '待确认的劳务计入已用（待确认）'); n++;
assert.equal(Number((await one('select used v from v_alloc where line_id = $1', [LL])).v), 3000, '放法的已用含劳务'); n++;
const tue = await as(O, () => one('select used::float8 used, n from api.topic_unit_exec where year = 2027 and topic_id = $1 and unit_id is null', [P1]));
assert.deepEqual(tue, { used: 3000, n: 0 }, 'topic_unit_exec：劳务记在课题自身，不算支出申请笔数'); n++;

// ---------- 一、确认、退回 ----------
await raises('课题负责人不能确认', /需要权限|当前角色|salary\.manage/, O, 'select decide_labor($1, true)', [E1]);
await raises('退回要写原因', /退回须写明原因/, F, 'select decide_labor($1, false)', [E1]);
const o0 = await outbox(O);
await as(F, () => q("select decide_labor($1, false, '虚构：金额不对')", [E1]));
assert.ok(await outbox(O) === o0 + 1 && /已退回：虚构：金额不对/.test(await lastMsg(O)), '退回私信提报人'); n++;
assert.equal((await ex(LL)).used, 0, '退回的不计入已用'); n++;
const E2 = (await as(O, () => one(prop(LL, X, '2026-12-01', 2500)))).v;
await as(F, () => q('select decide_labor($1, true)', [E2]));
assert.ok(/已确认，列入当月工资表/.test(await lastMsg(O)), '确认私信提报人'); n++;
assert.deepEqual(await ex(LL), { used: 2500, actual: 0, pending: 0 }, '确认后计入已用，工资表没确认前不算已入账'); n++;
await raises('确认过的不能再确认', /不在待确认状态/, F, 'select decide_labor($1, true)', [E2]);

// ---------- 四、支出申请 ----------
await raises('劳务行不能提支出申请', /劳务费通过工资表发放，请在课题页提报劳务/, O, `select submit_project_request('${LL}', '${ET}', '虚构劳务费', 100, '2027-06-30')`);
const RM = (await as(O, () => one(`select submit_project_request('${LM}', '${ET}', '虚构材料', 100, '2027-06-30') v`))).v;
assert.ok(RM, '别的行照常提支出申请'); n++;

// ---------- 五、中心固定工资 ----------
const g = (await as(F, () => one("select save_pay_grade(null, 'admin', '九级', 8000, true) v"))).v;
await q("update person set rank = 'admin_9' where id in ($1, $2)", [X, Y]);
await as(F, () => q('select set_person_grade($1, $2)', [X, g]));
await as(F, () => q('select set_person_grade($1, $2)', [Y, g]));
await as(F, () => q("select open_salary_month('2026-12-01', false)"));
const SX = (await as(F, () => one("select add_salary_line('2026-12-01', $1, 'in') v", [X]))).v;
const SY = (await as(F, () => one("select add_salary_line('2026-12-01', $1, 'in') v", [Y]))).v;
await raises('课题负责人不能计入', /./, O, 'select charge_salary_line($1, $2)', [SX, LC]);
await raises('计入没核算完成的行', /还不能发放/, F, 'select charge_salary_line($1, $2)', [SX, LL2]);
await raises('计入超出剩余的行', /超出劳务行「虚构劳务」的剩余/, F, "select charge_salary_month('2026-12-01', $1)", [LL]);
assert.equal((await q('select 1 from labor_entry where salary_line_id is not null')).length, 0, '整批超出的一条也不计入'); n++;
assert.equal((await as(F, () => one("select charge_salary_month('2026-12-01', $1) v", [LC]))).v, 2, '全部计入中心固定工资行'); n++;
assert.deepEqual(await one('select card_id, status, source, amount::float8 a from labor_entry where salary_line_id = $1', [SX]), { card_id: KA, status: 'confirmed', source: 'salary', a: 8000 }, '工资条计入：已确认，记在这一行挂了卡的放法上'); n++;
assert.equal((await ex(LC)).used, 16000, '中心固定工资行的已用含工资条'); n++;
await raises('改金额超出剩余', /超出劳务行「虚构中心固定工资」的剩余/, F, "select set_salary_amount($1, 13000, '虚构补发')", [SY]);
await as(F, () => q("select set_salary_amount($1, 9000, '虚构补发')", [SY]));
assert.equal((await ex(LC)).used, 17000, '改金额计入的跟着改'); n++;
await as(F, () => q('select charge_salary_line($1, null)', [SY]));
assert.equal((await ex(LC)).used, 8000, '不计入即撤掉'); n++;
const sl = await as(F, () => one('select charge_line_id, charge_label from api.salary_line where id = $1', [SX]));
assert.deepEqual(sl, { charge_line_id: LC, charge_label: 'ZP0 虚构中心固定工资' }, '工资条写计入的劳务行'); n++;
const E3 = (await as(O, () => one(prop(LL, Y, '2026-12-01', 1000)))).v;
await raises('有待确认的提报不能提交确认', /本月还有 1 笔课题提报的劳务待确认，先确认或退回/, F, "select submit_salary_month('2026-12-01')");
await as(F, () => q('select decide_labor($1, true)', [E3]));
const sm = await as(F, () => one("select labor_n, labor_total::float8 t, labor_pending from api.salary_month where month = '2026-12-01'"));
assert.deepEqual(sm, { labor_n: 2, t: 3500, labor_pending: 0 }, '工资表带课题提报的劳务笔数、合计'); n++;

// ---------- 七、页面（确认工资表前） ----------
const NUMS = ['year', 'sort', 'open_n', 'cards', 'q', 'rejected_n', 'people', 'labor_n', 'labor_pending'];
const views = async (uid, list) => {
  const out = {};
  for (const v of list)
    out[v] = await as(uid, () => q(`select * from api.${v}`)).then((rs) => rs.map((x) => Object.fromEntries(Object.entries(x).map(([k, y]) => [k, y instanceof Date ? y.toISOString().slice(0, 10) : typeof y === 'number' && !NUMS.includes(k) ? String(y) : y]))));
  out.budget_plan = [{ year: 2027, published: true, plan_at: '2026-10-20', plan_by_name: '虚构中心负责人', total: '1000000', modules: null, tiers: '' }];
  return out;
};
const meOf = async (uid) => { const [m] = await as(uid, () => q('select id, name, role, perms, scoped, has_salary from api.me')); return { ...m, perms: [...m.perms], scoped: [...(m.scoped ?? [])] }; };
const E4 = (await as(O, () => one(prop(LL, Y, '2027-01-01', 500)))).v;
FIX = await views(F, ['pay_grade', 'salary_month', 'salary_line', 'salary_people', 'labor_entry', 'labor_line']);
const sal = renderToStaticMarkup(React.createElement(SalaryPage, { me: await meOf(F) }));
assert.ok(sal.includes('计入劳务行') && sal.includes('ZP0 虚构中心固定工资') && sal.includes('全部计入'), '工资页：工资条写计入的劳务行，有全部计入'); n++;
assert.ok(sal.includes('课题提报的劳务') && sal.includes('ZP1 虚构劳务') && sal.includes('已确认'), '工资页：课题提报的劳务'); n++;
assert.ok(sal.includes('以下月份有课题提报的劳务待确认，还没有工资表'), '工资页：没有工资表的月份的提报也提示'); n++;
FIX = await views(O, ['labor_entry', 'labor_line']);
const projs = await as(O, () => q('select * from api.project'));
const lp = renderToStaticMarkup(React.createElement(LaborPanel, { me: await meOf(O), topic: projs.find((p) => p.id === P1), year: 2027, units: [], persons: [], setAct: () => {}, reload: () => {} }));
assert.ok(lp.includes('id="sec-labor"') && lp.includes('提报劳务') && lp.includes('虚构助理') && lp.includes('待确认') && lp.includes('撤回'), '课题页：劳务行、提报劳务、各笔状态'); n++;
FIX = await views(M, ['labor_entry', 'labor_line']);
assert.equal(renderToStaticMarkup(React.createElement(LaborPanel, { me: await meOf(M), topic: projs.find((p) => p.id === P1), year: 2027, units: [], persons: [], setAct: () => {}, reload: () => {} })), '', '课题页：普通成员看不到劳务一栏'); n++;
FIX = await views(F, ['budget_alloc', 'line_exec', 'fund_project', 'budget_source', 'subject', 'card', 'category_subject', 'topic_issue', 'project', 'budget_category', 'budget_year', 'project_budget', 'line_adjust', 'api_recharge', 'line_item', 'school_project', 'school_apply']);
const h4 = page(await meOf(F), '04');
assert.ok(new RegExp(`data-line="${LL}"[^>]*>[\\s\\S]*?经工资表发放`).test(h4) && !new RegExp(`data-line="${LM}"[^>]*>(?:(?!</tr>)[\\s\\S])*经工资表发放`).test(h4), '04：劳务行写经工资表发放'); n++;
await as(O, () => q('select withdraw_labor($1)', [E4]));

// ---------- 工资表确认：已入账（0634：提交 → 中心负责人确认 → 支出确认） ----------
await as(F, () => q("select submit_salary_month('2026-12-01')"));
await as(D, () => q("select director_decide_salary_month('2026-12-01', true, null)"));
await as(F, () => q("select confirm_salary_month('2026-12-01')"));
assert.deepEqual(await ex(LL), { used: 3500, actual: 3500, pending: 0 }, '工资表确认后算已入账'); n++;
await raises('工资表确认后不能再提报那个月', /2026-12 的工资表已确认，不能再提报/, O, prop(LL, X, '2026-12-01', 100));

// ---------- 六、可见性 ----------
const cnt = async (uid, v) => (await as(uid, () => q(`select 1 from api.${v}`))).length;
assert.deepEqual([await cnt(M, 'labor_entry'), await cnt(M, 'labor_line')], [0, 0], '课题的普通成员看不到劳务金额'); n++;
assert.deepEqual([await cnt(H, 'labor_entry'), await cnt(H, 'labor_line')], [0, 0], '人事岗看不到劳务金额'); n++;
assert.deepEqual((await as(O, () => q('select distinct topic_id from api.labor_entry'))).map((r) => r.topic_id), [P1], '课题负责人只看本课题的'); n++;
assert.equal(await cnt(F, 'labor_entry'), 4, '财务岗看全部（课题提报、工资条计入，含退回的）'); n++;
assert.equal((await as(O2, () => q('select 1 from api.labor_line'))).length, 1, '课题负责人看自己的劳务行'); n++;

// 06 登记学校下达：没挂卡的劳务一起挂上
await as(F, () => q('select register_school_issue(2027, $1, $2)', [FA, KA]));
assert.deepEqual((await q("select distinct card_id from labor_entry where line_id = $1 and status <> 'returned'", [LL])).map((r) => r.card_id), [KA], '登记学校下达：劳务挂上卡'); n++;

// 英文词典、Worker、不用的词
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['提报劳务', '经工资表发放', '课题提报的劳务', '全部计入', '计入劳务行']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }
const worker = readFileSync('worker/src/index.ts', 'utf8');
for (const fn of ['propose_labor', 'decide_labor', 'withdraw_labor', 'charge_salary_line', 'charge_salary_month']) { assert.ok(new RegExp(`\\n  ${fn}: \\[`).test(worker), `${fn} 在 Worker 的 RPC 里`); n++; }
assert.ok(worker.includes("'labor_line'") && worker.includes("'labor_entry'"), 'Worker：labor_line、labor_entry'); n++;
for (const f of ['web/src/pages/Labor.tsx', 'web/src/pages/Salary.tsx', 'supabase/migrations/0315_labor_payroll.sql']) { assert.ok(!/请假|缺席|补看/.test(readFileSync(f, 'utf8')), `${f} 不用请假、缺席、补看`); n++; }

console.log(`budget-labor-payroll：${n} 项断言全部通过`);
