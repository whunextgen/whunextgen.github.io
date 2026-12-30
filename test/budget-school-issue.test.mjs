// 05 申请、06 下达按项目登记卡号（年度预算推行第 5 步，12-09 定；migration 0314，web/src/pages/SchoolIssue.tsx、BudgetYear.tsx、Issue.tsx、Account.tsx）。只用虚构数据。核对：
// 一、05 已报学校：按项目·科目存快照，已放有变动标「有变动」，再报一次替换；
// 二、06 登记：选已有的卡、新开一张卡；下达数加到卡的科目预算上；
// 三、挂卡：没挂卡的放法、API 充值行、等着的支出申请挂上，并进已挂卡的一份；科目对不上的不挂、列出来；已放多于下达的标超出；
// 四、等着的申请登记后照常审批，私信申请人；
// 五、年度登记要求各项目都登记；撤销只摘这次挂上的，有承诺的支出后不能撤；
// 页面：05、06、04；不用请假、缺席、补看。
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
const { FinBudget } = load(path.join(SRC, 'native/finance/Budget.tsx'));
const page = (me, step) => renderToStaticMarkup(React.createElement(FinBudget, { me, year: '2027', step, query: '' }));

// ---------- 数据库：全部迁移，造数据 ----------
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
const user = async (name, role = 'member') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_demo_${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};
await q("select set_config('app.today', '2026-12-09', false)");
const F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), O = await user('虚构课题负责人');

await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')");
const S = {};
for (const [k, code, name, sort] of [['equip', 'E', '设备费', 1], ['mat', 'M', '虚构材料费', 2], ['api', 'A', '虚构接口费', 3]]) S[k] = await ins('insert into template_subject (template_id, code, name, sort) values ($1,$2,$3,$4)', [T, code, name, sort]);
const fp = (name) => ins("insert into fund_project (name, template_id, status, end_rule) values ($1, $2, 'active', 'carry')", [name, T]);
const FA = await fp('虚构项目甲'), FB = await fp('虚构项目乙'), FC = await fp('虚构项目丙');
// 项目甲已有一张 2027 的卡；项目丙有一张往年的卡，带自己的任务书科目
const KA = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule) values ('KA', '虚构经费卡KA', $1, $2, 2027, '2026-11-01', '2027-12-31', 'carry')", [T, FA]);
for (const s of [S.equip, S.mat, S.api]) await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,0)', [KA, s]);
const KC0 = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule) values ('KC0', '虚构旧卡', $1, $2, 2025, '2025-01-01', '2025-12-31', 'carry')", [T, FC]);
const SC = await ins("insert into template_subject (template_id, code, name, sort, card_id) values ($1, 'C1', '虚构任务书科目', 9, $2)", [T, KC0]);
const CE = await ins("insert into budget_category (code, name) values ('ZE', '虚构设备类')");
const CM = await ins("insert into budget_category (code, name) values ('ZM', '虚构材料类')");
const CC = await ins("insert into budget_category (code, name, coin) values ('ZC', '虚构算力', true)");
await q('insert into category_subject (category_id, subject_id) values ($1,$2), ($3,$4), ($5,$6)', [CE, S.equip, CM, S.mat, CC, S.api]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 100000), (2027, $2, 100000), (2027, $3, 100000)', [FA, FB, FC]);
await q("insert into coin_quarter (q_start, total, rate, api_rate, gpu_price) values ('2026-11-01', 100000, 1, 1, 1)");
const P1 = await ins("insert into project (code, name, owner_id, layer) values ('ZP1', '虚构课题一', $1, 'big')", [O]);
const B1 = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P1]);
const line = (c, purpose, qs) => ins('insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values ($1,$2,$3,$4,$5,$6,$7,$8)', [B1, c, purpose, ...qs, qs.reduce((a, x) => a + x, 0)]);
const L1 = await line(CE, '虚构服务器', [10000, 0, 0, 0]);
const L2 = await line(CM, '虚构材料', [5000, 0, 0, 0]);
const L3 = await line(CE, '虚构存储', [2000, 0, 0, 0]);
const L4 = await line(CM, '虚构丙材料', [1000, 0, 0, 0]);
const C1 = await line(CC, '虚构接口', [500, 0, 0, 0]);
const alloc = (l, f, card, sub, amt) => ins('insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount) values ($1,$2,$3,$4,$5)', [l, f, card, sub, amt]);
await alloc(L1, FA, null, S.equip, 10000);
const A2 = await alloc(L2, FA, null, S.mat, 4000);
const A2K = await alloc(L2, FA, KA, S.mat, 1000);   // 原来已挂卡的一份：不动，没挂卡的并进去
await alloc(L3, FB, null, S.equip, 2000);
const A4 = await alloc(L4, FC, null, SC, 1000);     // 项目丙往年卡上的任务书科目：新卡上没有，对不上
await q('insert into budget_api_place (year, q, fund_project_id, card_id, subject_id, amount) values (2027, 1, $1, null, $2, 500)', [FA, S.api]);
const ET = await ins("insert into expense_type (name) values ('虚构类型')");
await db.exec('set session_replication_role = origin');
await as(F, () => q('select issue_topic(2027, $1)', [P1]));

// ---------- 一、05 报学校 ----------
const sp = (f) => as(F, () => one('select placed::float8 placed, cardless::float8 cardless, applied::float8 applied, applied_on, changed, issue_id, card_no, issued::float8 issued, over, unattached, cards, new_subjects, can_undo from api.school_project where year = 2027 and fund_project_id = $1', [f]));
assert.deepEqual([(await sp(FA)).placed, (await sp(FA)).cardless], [15500, 14500], '项目甲：已放（含已挂卡的一份和 API 充值行）、还没挂卡的'); n++;
await raises('课题负责人不能报学校', /./, O, 'select apply_school(2027, $1)', [FA]);
await raises('没放预算的项目不能报', /这个项目还没有放上预算/, F, 'select apply_school(2027, $1)', [(await one("insert into fund_project (name, template_id, status) values ('虚构空项目', $1, 'active') returning id", [T])).id]);
assert.equal((await as(F, () => one("select apply_school(2027, $1, '2026-12-01') v", [FA]))).v, 3, '已报学校：按科目存快照'); n++;
const snap = await q('select subject_id, amount::float8 amount, applied_on::text d from budget_apply where year = 2027 and fund_project_id = $1 order by amount', [FA]);
assert.deepEqual(snap.map((r) => [r.subject_id, r.amount, r.d]), [[S.api, 500, '2026-12-01'], [S.mat, 5000, '2026-12-01'], [S.equip, 10000, '2026-12-01']], '快照 = 各科目当前已放'); n++;
assert.equal((await one("select applied_on::text d from budget_year where year = 2027")).d, '2026-12-01', '年度记最近的报送日'); n++;
assert.equal((await sp(FA)).changed, false, '刚报完没有变动'); n++;
await q('update budget_allocation set amount = 9000 where line_id = $1', [L1]);
assert.equal((await sp(FA)).changed, true, '04 有变动的标「有变动」'); n++;
await q('update budget_allocation set amount = 10000 where line_id = $1', [L1]);
await as(F, () => q("select apply_school(2027, $1, '2026-12-02')", [FA]));
assert.deepEqual([(await sp(FA)).changed, (await q('select 1 from budget_apply where fund_project_id = $1', [FA])).length], [false, 3], '再报一次整项目替换'); n++;
await as(F, () => q("select apply_school(2027, $1, '2026-12-02')", [FB]));
await as(F, () => q("select apply_school(2027, $1, '2026-12-02')", [FC]));
assert.deepEqual((await sp(FA)).cards.map((c) => c.card_no), ['KA'], '可选的卡：项目甲在用、有效期与年度相交的'); n++;
assert.equal((await sp(FC)).cards.length, 0, '项目丙往年的卡不能选'); n++;

// 等着经费卡的支出申请
const R1 = (await as(O, () => one(`select submit_project_request('${L1}', '${ET}', '虚构采购', 3000, '2027-06-30') v`))).v;
let r1 = await one('select card_id, step from expense_request where id = $1', [R1]);
assert.equal(r1.card_id, null, '申请还没有卡'); n++;
if (r1.step === 'director') await as(D, () => q('select approve_request($1)', [R1]));
await raises('没卡的申请批不了', /该预算行还没有经费卡，学校下达登记卡号后再批/, F, 'select check_request($1, true)', [R1]);

// ---------- 页面：05 ----------
const [meF] = await as(F, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
const me = { ...meF, perms: [...meF.perms], scoped: [...(meF.scoped ?? [])] };
const NUMS = ['year', 'sort', 'open_n', 'cards', 'q', 'rejected_n'];
const VIEWS = ['budget_alloc', 'line_exec', 'fund_project', 'budget_source', 'subject', 'card', 'category_subject', 'topic_issue', 'project', 'budget_category', 'budget_year', 'project_budget', 'line_adjust', 'api_recharge', 'line_item', 'school_project', 'school_apply'];
const views = async (uid) => {
  const out = {};
  for (const v of VIEWS)
    out[v] = await as(uid, () => q(`select * from api.${v}`)).then((rs) => rs.map((x) => Object.fromEntries(Object.entries(x).map(([k, y]) => [k, y instanceof Date ? y.toISOString().slice(0, 10) : typeof y === 'number' && !NUMS.includes(k) ? String(y) : y]))));
  out.budget_plan = [{ year: 2027, published: true, plan_at: '2026-10-20', plan_by_name: '虚构中心负责人', total: '1000000', modules: null, tiers: '' }];
  return out;
};
await q('update budget_allocation set amount = 9500 where line_id = $1', [L1]);
FIX = await views(F);
const h5 = page(me, '05');
const rowA = h5.match(new RegExp(`<tr data-apply="${FA}">([\\s\\S]*?)</tr>`))?.[1] ?? '';
assert.ok(rowA.includes('2026-12-02') && rowA.includes('有变动') && !rowA.includes('<button'), '05：已报学校的日期、有变动；有变动的由工具栏「登记已报学校」再报'); n++;
await q('update budget_allocation set amount = 10000 where line_id = $1', [L1]);

// ---------- 二、06 登记：已有的卡 ----------
await raises('成员不能登记', /./, O, 'select register_school_issue(2027, $1, $2)', [FA, KA]);
await raises('卡要属于这个项目', /所选经费卡不属于这个项目/, F, 'select register_school_issue(2027, $1, $2)', [FB, KA]);
await raises('下达的科目要在卡上', /科目「虚构任务书科目」不在经费卡 KA 上/, F, 'select register_school_issue(2027, $1, $2, $3::jsonb)', [FA, KA, JSON.stringify([{ subject_id: SC, amount: 1 }])]);
const before = Number((await one('select count(*) v from feishu_outbox where user_id = $1', [O])).v);
// 学校少给了材料费：已放 5,000，下达 4,500
const IA = (await as(F, () => one("select register_school_issue(2027, $1, $2, $3::jsonb, '2026-12-20') v", [FA, KA, JSON.stringify([{ subject_id: S.equip, amount: 10000 }, { subject_id: S.mat, amount: 4500 }, { subject_id: S.api, amount: 500 }])]))).v;
assert.ok(IA, '用已有的卡登记'); n++;
assert.deepEqual((await q('select subject_id, amount::float8 a from budget_line where card_id = $1 order by amount', [KA])).map((r) => [r.subject_id, r.a]), [[S.api, 500], [S.mat, 4500], [S.equip, 10000]], '下达数加到卡的科目预算上'); n++;
assert.deepEqual(await q('select card_id from budget_allocation where line_id = $1', [L1]), [{ card_id: KA }], '没挂卡的放法挂上'); n++;
assert.deepEqual((await q('select id, card_id, amount::float8 a from budget_allocation where line_id = $1', [L2])), [{ id: A2K, card_id: KA, a: 5000 }], '同项目·科目已有挂了这张卡的一份：并进去'); n++;
assert.equal((await one('select card_id from budget_api_place where fund_project_id = $1', [FA])).card_id, KA, 'API 充值行挂上'); n++;
assert.equal((await one('select card_id from expense_request where id = $1', [R1])).card_id, KA, '等着的支出申请挂上'); n++;
// 0355 起 06 下达登记另有一条私信给课题负责人（本课题的预算已挂上卡），这里只核对申请人那条
const msgs = await q("select payload->>'text' t from feishu_outbox where user_id = $1 order by id desc limit $2", [O, Number((await one('select count(*) v from feishu_outbox where user_id = $1', [O])).v) - before]);
assert.ok(msgs.filter((m) => /经费卡已由学校下达并登记（卡号 KA），支出申请「虚构采购」可以继续审批/.test(m.t)).length === 1, '私信申请人'); n++;
const sa = await sp(FA);
assert.deepEqual([sa.card_no, sa.issued, sa.cardless, sa.unattached], ['KA', 15000, 0, []], '06：卡号、下达合计，全部挂上'); n++;
assert.deepEqual(sa.over.map((o) => [o.subject_name, Number(o.placed), Number(o.issued)]), [['虚构材料费', 5000, 4500]], '已放多于下达的科目：超出学校下达'); n++;
await raises('同一项目一年只登记一次', /已登记学校下达，要改先撤销登记/, F, 'select register_school_issue(2027, $1, $2)', [FA, KA]);

// ---------- 四、挂上卡的申请照常审批 ----------
await as(F, () => q('select check_request($1, true)', [R1]));
assert.equal((await one('select status from expense_request where id = $1', [R1])).status, 'committed', '挂上卡后核对通过'); n++;
await raises('挂上的预算有承诺的支出后不能撤销', /这次挂上卡的预算上已有承诺的支出，不能撤销登记/, F, 'select undo_school_issue(2027, $1)', [FA]);
assert.equal((await sp(FA)).can_undo, false, '06：不能撤销'); n++;

// ---------- 二、06 登记：新开的卡；三、科目对不上 ----------
const IB = (await as(F, () => one("select register_school_issue(2027, $1, null, null, '2026-12-20', 'KB-NEW') v", [FB]))).v;
const kb = await one("select c.id, c.name, c.year, c.start_date::text s, c.cutoff_date::text e, c.end_rule, (select card_created from budget_issue where id = $1) created from fund_card c where card_no = 'KB-NEW'", [IB]);
assert.deepEqual({ ...kb, id: undefined }, { id: undefined, name: '虚构项目乙', year: 2027, s: '2026-11-01', e: '2027-10-31', end_rule: 'carry', created: true }, '新开的卡：名称默认项目名称、有效期默认预算年度、到期处理取项目的'); n++;
assert.deepEqual((await q('select subject_id, amount::float8 a from budget_line where card_id = $1 and amount > 0', [kb.id])).map((r) => [r.subject_id, r.a]), [[S.equip, 2000]], '下达数不填取报学校的数'); n++;
assert.equal((await one('select card_id from budget_allocation where line_id = $1', [L3])).card_id, kb.id, '挂上新卡'); n++;
await as(F, () => q("select register_school_issue(2027, $1, null, null, '2026-12-20', 'KC-NEW')", [FC]));
assert.equal((await one('select card_id from budget_allocation where id = $1', [A4])).card_id, null, '科目对不上的不挂'); n++;
const sc = await sp(FC);
assert.deepEqual(sc.unattached.map((u) => [u.kind, u.label, u.subject_name, Number(u.amount)]), [['line', 'ZP1 虚构丙材料', '虚构任务书科目', 1000]], '列为科目对不上'); n++;

// ---------- 页面：06、04 ----------
FIX = await views(F);
const h6 = page(me, '06');
const rowOf = (f) => h6.match(new RegExp(`<tr data-issue="${f}">([\\s\\S]*?)</tr>`))?.[1] ?? '';
assert.ok(rowOf(FA).includes('KA') && rowOf(FA).includes('超出学校下达：虚构材料费 已放 5,000.00，下达 4,500.00') && !rowOf(FA).includes('撤销登记'), '06：卡号、超出学校下达，有承诺的不能撤销'); n++;
assert.ok(rowOf(FC).includes('科目对不上，没挂卡（回 04 重放）：ZP1 虚构丙材料 · 虚构任务书科目 1,000.00') && rowOf(FC).includes('撤销登记'), '06：科目对不上的列出来，可撤销'); n++;
const h4 = page(me, '04');
assert.ok(new RegExp(`<tbody data-fund="${FA}">[\\s\\S]*?学校下达 KA[\\s\\S]*?超出学校下达：虚构材料费`).test(h4), '04：项目组头写卡号和超出学校下达'); n++;

// ---------- 五、年度登记、撤销 ----------
await raises('已登记的项目还有科目对不上的放法挡年度登记', /以下项目还有放法科目对不上、没挂上卡：虚构项目丙/, F, "select advance_budget_year(2027, 'issue')");
await as(F, () => q('select undo_school_issue(2027, $1)', [FC]));
assert.equal((await one("select count(*)::int v from fund_card where card_no = 'KC-NEW'")).v, 0, '撤销：这次新开、没用过的卡删掉'); n++;
await raises('年度登记要求各项目都登记', /以下项目还没有登记学校下达：虚构项目丙。请在第 06 步逐个项目登记经费卡和下达数/, F, "select advance_budget_year(2027, 'issue')");
FIX = await views(F);
assert.ok(page(me, '06').includes('以下项目还没有登记学校下达：虚构项目丙'), '06：列出还没登记的项目'); n++;
// 撤销项目乙：只摘这次挂上的
await q('insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount) values ($1, $2, $3, $4, 1)', [L3, FB, kb.id, S.mat]);   // 别的份
await as(F, () => q('select undo_school_issue(2027, $1)', [FB]));
assert.deepEqual((await q('select card_id, amount::float8 a from budget_allocation where line_id = $1 order by amount', [L3])).map((r) => [r.card_id, r.a]), [[kb.id, 1], [null, 2000]], '撤销只摘这次挂上的'); n++;
assert.equal((await one('select amount::float8 a from budget_line where card_id = $1 and subject_id = $2', [kb.id, S.equip])).a, 0, '科目下达数减回去'); n++;
assert.equal((await one("select count(*)::int v from fund_card where card_no = 'KB-NEW'")).v, 1, '新开的卡还在用：留着'); n++;
assert.equal((await q('select 1 from budget_issue where fund_project_id = $1', [FB])).length, 0, '登记删掉'); n++;
await q('delete from budget_allocation where line_id = $1 and card_id = $2', [L3, kb.id]);
// 撤销并进去的：拆回来（另起一个项目甲的情形：先撤 R1 的承诺）
await q("update expense_request set status = 'released' where id = $1", [R1]);
await as(F, () => q('select undo_school_issue(2027, $1)', [FA]));
assert.deepEqual((await q('select card_id, amount::float8 a from budget_allocation where line_id = $1 order by amount', [L2])).map((r) => [r.card_id, r.a]), [[KA, 1000], [null, 4000]], '并进去的拆回来，原来挂卡的一份不动'); n++;
assert.equal((await one('select card_id from budget_api_place where fund_project_id = $1', [FA])).card_id, null, 'API 充值行摘下'); n++;
assert.equal((await one("select count(*)::int v from fund_card where card_no = 'KA'")).v, 1, '已有的卡留着'); n++;
// 重新登记三个项目（项目丙改放到模板科目上再登记），年度登记通过
await as(F, () => q('select register_school_issue(2027, $1, $2)', [FA, KA]));
await as(F, () => q("select register_school_issue(2027, $1, $2)", [FB, kb.id]));
await q('update budget_allocation set subject_id = $2 where id = $1', [A4, S.mat]);
await as(F, () => q("select register_school_issue(2027, $1, null, null, null, 'KC-NEW')", [FC]));
assert.equal((await one('select card_id is not null v from budget_allocation where id = $1', [A4])).v, true, '回 04 重放到卡上有的科目后登记挂上'); n++;
await as(F, () => q("select advance_budget_year(2027, 'issue')"));
assert.equal((await one('select stage from budget_year where year = 2027')).stage, 'issued', '各项目都登记后年度登记通过'); n++;
await raises('年度登记后不能撤销项目的登记', /已登记学校已下达，不能再撤销/, F, 'select undo_school_issue(2027, $1)', [FC]);

// 英文词典、Worker、不用的词
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['已报学校', '有变动', '登记学校下达', '撤销登记', '科目对不上，没挂卡（回 04 重放）：', '超出学校下达：{0}']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }
const worker = readFileSync('worker/src/index.ts', 'utf8');
for (const fn of ['apply_school', 'register_school_issue', 'undo_school_issue']) { assert.ok(new RegExp(`\\n  ${fn}: \\[`).test(worker), `${fn} 在 Worker 的 RPC 里`); n++; }
assert.ok(worker.includes("'school_apply'") && worker.includes("'school_project'"), 'Worker：school_apply、school_project'); n++;
for (const f of ['web/src/pages/SchoolIssue.tsx', 'web/src/pages/Issue.tsx', 'web/src/pages/BudgetYear.tsx', 'supabase/migrations/0314_school_issue_cards.sql']) { assert.ok(!/请假|缺席|补看/.test(readFileSync(f, 'utf8')), `${f} 不用请假、缺席、补看`); n++; }

console.log(`budget-school-issue：${n} 项断言全部通过`);
