// 设备行的资源计划，到货记成课题的资产（年度预算推行第 4 步，12-09 定；migration 0313，web/src/pages/EquipPlan.tsx、Account.tsx、Project.tsx）。只用虚构数据。核对：
// 一、迁移：设备类别标上 asset；原来设备行上的 resource_id / plan_qty 迁移成一项计划，非设备行不迁，再跑不重复；
// 二、save_line_items：谁能改（课题负责人、研究单元行的上级课题负责人、财务岗、资源管理岗）、年度阶段、整行替换、整数、研究单元须属于该课题、超过核定数只提示；
// 三、equipment_plan_ok 只显示，不挡核算完成；
// 四、支出申请：设备行须选资源计划里的一项，非设备行不受影响、也不能选；
// 五、登记到货：须有批准的支出申请，写 resource_stock（课题、预算行、在用研究单元），这一项已到货、不能再改；stock_in 一样记上；
// 六、api.topic_asset、api.line_item 的可见性；
// 七、页面：04 核算表写资源计划未填 / 资源计划 N 项；课题页的资源计划；不用请假、缺席、补看。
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
const { EquipPlan } = load(path.join(SRC, 'pages/EquipPlan.tsx'));
const page = (me, step) => renderToStaticMarkup(React.createElement(BudgetYearPage, { me, year: '2027', step, query: '' }));

// ---------- 数据库：迁移到 0312，造好「迁移前」的数据，再跑 0313 及以后 ----------
const db = new PGlite();
const files = readdirSync('supabase/migrations').sort();
const at = files.indexOf('0313_equipment_plan.sql');
for (const f of files.slice(0, at)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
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
await q("select set_config('app.today', '2026-12-09', false)");
const F = await user('虚构财务', 'finance'), O = await user('虚构课题负责人'), UO = await user('虚构研究单元负责人'), M = await user('虚构成员');
const O2 = await user('虚构另一课题负责人'), RA = await user('虚构资源岗', 'member', 'resource_admin');

await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')");
const S = {};
for (const [k, code, name, sort] of [['equip', 'E', '设备费', 1], ['mat', 'M', '虚构材料费', 2]]) S[k] = await ins('insert into template_subject (template_id, code, name, sort) values ($1,$2,$3,$4)', [T, code, name, sort]);
const FA = await ins("insert into fund_project (name, template_id, status) values ('虚构项目甲', $1, 'active')", [T]);
const CE = (await one("select id from budget_category where code = 'EQUIP'")).id;   // 种子里的「设备」
const CM = (await one("select id from budget_category where code = 'MATERIAL'")).id;
await q('insert into category_subject (category_id, subject_id) values ($1,$2), ($3,$4) on conflict do nothing', [CE, S.equip, CM, S.mat]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 500000)', [FA]);
const topic = (code, name, owner) => ins("insert into project (code, name, owner_id, layer) values ($1, $2, $3, 'big')", [code, name, owner]);
const P1 = await topic('ZP1', '虚构课题一', O), P2 = await topic('ZP2', '虚构课题二', O2);
const U1 = await ins("insert into project (code, name, owner_id, layer, parent_id, recruiting) values ('ZP1-1', '虚构研究单元', $1, 'paper', $2, false)", [UO, P1]);
const U9 = await ins("insert into project (code, name, owner_id, layer, parent_id, recruiting) values ('ZP2-1', '虚构别的研究单元', $1, 'paper', $2, false)", [O2, P2]);
await q("insert into project_member(project_id,user_id,person_id,joined_on) select x, $2, (select id from person where user_id = $2), '2026-11-01' from unnest(array[$1, $3]::uuid[]) x", [P1, M, U1]);
const budget = (p) => ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [p]);
const B1 = await budget(P1), B2 = await budget(P2), BU = await budget(U1);
const line = (b, c, purpose, amt, res = null, qty = null) => ins('insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed, resource_id, plan_qty) values ($1,$2,$3,$4,0,0,0,$4,$5,$6)', [b, c, purpose, amt, res, qty]);
const RES = await ins("insert into resource (kind, name, spec, unit_price, total, unit) values ('asset', '虚构旧服务器', '虚构规格', 2000, 0, '台')");
const L1 = await line(B1, CE, '虚构服务器', 10000);
const L3 = await line(B1, CE, '虚构显示器', 3000);          // 不填资源计划
const LM = await line(B1, CM, '虚构材料', 5000);
const LL = await line(B2, CE, '虚构旧设备行', 6000, RES, 3); // 原来填了资源计划
const LM2 = await line(B2, CM, '虚构旧材料行', 1000, RES, 1); // 非设备行：不迁
const LU = await line(BU, CE, '虚构研究单元上的设备行', 2000); // 研究单元上的行
const ET = await ins("insert into expense_type (name) values ('虚构类型')");
await db.exec('set session_replication_role = origin');
for (const f of files.slice(at)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));

// ---------- 一、迁移 ----------
assert.deepEqual((await q("select code from budget_category where asset order by code")).map((r) => r.code), ['EQUIP'], '只有设备类别标上 asset'); n++;
const leg = await q('select line_id, resource_id, name, spec, qty::float8 as qty, unit_price::float8 as unit_price from budget_line_item where line_id in ($1, $2)', [LL, LM2]);
assert.deepEqual(leg, [{ line_id: LL, resource_id: RES, name: '虚构旧服务器', spec: '虚构规格', qty: 3, unit_price: 2000 }], '设备行原来的资源计划迁移成一项，非设备行不迁'); n++;
const mig = readFileSync('supabase/migrations/0313_equipment_plan.sql', 'utf8');
const legSql = mig.slice(mig.indexOf('insert into budget_line_item (line_id, resource_id, name, spec, qty, unit_price, sort)'));
await db.exec(legSql.slice(0, legSql.indexOf(';') + 1));
assert.equal((await q('select 1 from budget_line_item where line_id = $1', [LL])).length, 1, '迁移再跑一遍不重复'); n++;
assert.deepEqual(await one('select resource_id, plan_qty::float8 as plan_qty from project_budget_line where id = $1', [LL]), { resource_id: RES, plan_qty: 3 }, '原来的 resource_id / plan_qty 保留'); n++;
assert.equal((await as(M, () => one("select asset from api.budget_category where code = 'EQUIP'"))).asset, true, 'api.budget_category 带 asset'); n++;

// ---------- 二、save_line_items ----------
const save = (uid, l, items) => as(uid, () => one('select save_line_items($1, $2::jsonb) v', [l, JSON.stringify(items)])).then((r) => r.v);
const items = (l) => q('select id, name, qty::float8 as qty, unit_price::float8 as unit_price, unit_id, sort, received_at from budget_line_item where line_id = $1 order by sort', [l]);
const it1 = { name: '虚构服务器甲', spec: '虚构 8 卡', qty: 1, unit_price: 6000, unit_id: U1 };
await raises('成员不能改', /资源计划由课题负责人、财务岗或资源管理岗填写/, M, 'select save_line_items($1, $2::jsonb)', [L1, JSON.stringify([it1])]);
await raises('别的课题负责人不能改', /资源计划由课题负责人、财务岗或资源管理岗填写/, O2, 'select save_line_items($1, $2::jsonb)', [L1, JSON.stringify([it1])]);
await raises('研究单元负责人不能改课题上的行', /资源计划由课题负责人、财务岗或资源管理岗填写/, UO, 'select save_line_items($1, $2::jsonb)', [L1, JSON.stringify([it1])]);
await raises('非设备行不填资源计划', /只有设备行要填资源计划/, O, 'select save_line_items($1, $2::jsonb)', [LM, JSON.stringify([it1])]);
await raises('研究单元须属于该课题', /预计在用的研究单元须是该课题下的研究单元/, O, 'select save_line_items($1, $2::jsonb)', [L1, JSON.stringify([{ ...it1, unit_id: U9 }])]);
await raises('数量要整数', /数量要填大于 0 的整数/, O, 'select save_line_items($1, $2::jsonb)', [L1, JSON.stringify([{ ...it1, qty: 1.5 }])]);
await raises('要有名称或资源', /选一个已有资源，或写上名称/, O, 'select save_line_items($1, $2::jsonb)', [L1, JSON.stringify([{ qty: 1, unit_price: 1 }])]);
let r = await save(O, L1, [it1]);
assert.deepEqual([Number(r.total), Number(r.cap), r.over], [6000, 10000, false], '课题负责人能填；返回合计、核定数'); n++;
const [a1] = await items(L1);
r = await save(F, L1, [{ ...it1, id: a1.id, qty: 2 }, { name: '虚构交换机', qty: 1, unit_price: 500 }]);
assert.deepEqual([Number(r.total), r.over], [12500, true], '超过核定数只提示，不挡'); n++;
assert.deepEqual((await items(L1)).map((x) => [x.name, x.qty, x.sort]), [['虚构服务器甲', 2, 1], ['虚构交换机', 1, 2]], '财务岗能改；带 id 的改原来那一项、不带的新增，按顺序排'); n++;
await save(RA, L1, [{ ...it1, id: a1.id, qty: 1 }]);
assert.deepEqual((await items(L1)).map((x) => x.name), ['虚构服务器甲'], '资源管理岗能改；没列出的项删掉'); n++;
await save(RA, L1, [{ ...it1, id: a1.id, qty: 1 }, { resource_id: RES, qty: 1, unit_price: 1500 }]);
assert.deepEqual((await items(L1)).map((x) => x.name), ['虚构服务器甲', '虚构旧服务器'], '选资源目录里的资源，名称取资源的'); n++;
await save(UO, LU, [{ name: '虚构单元设备', qty: 1, unit_price: 100 }]);
await save(O, LU, [{ name: '虚构单元设备', qty: 2, unit_price: 100 }]);
assert.equal((await items(LU))[0].qty, 2, '研究单元上的行：研究单元负责人和上级课题负责人都能改'); n++;
await q("update budget_year set stage = 'declare' where year = 2027");
await save(O, LU, [{ name: '虚构单元设备', qty: 1, unit_price: 100 }]);
assert.equal((await items(LU))[0].qty, 1, '申报阶段就能填'); n++;
await q("update budget_year set stage = 'closed' where year = 2027");
await raises('决算后不能改', /2027 年度已决算，资源计划不能再改/, O, 'select save_line_items($1, $2::jsonb)', [L1, JSON.stringify([it1])]);
await q("update budget_year set stage = 'fixed' where year = 2027");

// ---------- 三、equipment_plan_ok 不挡核算完成 ----------
const okp = async (l) => (await one('select equipment_plan_ok($1) v', [l])).v;
assert.deepEqual([await okp(L1), await okp(L3), await okp(LM)], [true, false, true], 'equipment_plan_ok：填了的设备行、没填的设备行、非设备行'); n++;
const place = (parts) => `select place_lines(2027, '${JSON.stringify(parts)}'::jsonb) v`;
await as(F, () => q(place([{ line_id: L1, fund_project_id: FA, subject_id: S.equip, amount: 10000 }, { line_id: L3, fund_project_id: FA, subject_id: S.equip, amount: 3000 }, { line_id: LM, fund_project_id: FA, subject_id: S.mat, amount: 5000 }])));
assert.equal((await as(F, () => one('select can_issue from api.topic_issue where year = 2027 and project_id = $1', [P1]))).can_issue, true, '资源计划未填不挡核算完成'); n++;

// ---------- 七（上）、04 核算表 ----------
const [meF] = await as(F, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
const me = { ...meF, perms: [...meF.perms], scoped: [...(meF.scoped ?? [])] };
const NUMS = ['year', 'sort', 'open_n', 'cards', 'q', 'rejected_n'];
const views = async (uid, list) => {
  const out = {};
  for (const v of list)
    out[v] = await as(uid, () => q(`select * from api.${v}`)).then((rs) => rs.map((x) => Object.fromEntries(Object.entries(x).map(([k, y]) => [k, y instanceof Date ? y.toISOString().slice(0, 10) : typeof y === 'number' && !NUMS.includes(k) ? String(y) : y]))));
  out.budget_plan = [{ year: 2027, published: true, plan_at: '2026-10-20', plan_by_name: '虚构中心负责人', total: '1000000', modules: null, tiers: '' }];
  return out;
};
FIX = await views(F, ['budget_alloc', 'line_exec', 'fund_project', 'budget_source', 'subject', 'card', 'category_subject', 'topic_issue', 'project', 'budget_category', 'budget_year', 'project_budget', 'line_adjust', 'api_recharge', 'line_item']);
const h4 = page(me, '04');
const rowOf = (l) => h4.match(new RegExp(`<tr[^>]*data-line="${l}"[^>]*>([\\s\\S]*?)</tr>`))?.[1] ?? '';
assert.ok(rowOf(L3).includes('资源计划未填') && rowOf(L3).includes('data-plan="none"'), '04：没填资源计划的设备行标「资源计划未填」'); n++;
assert.ok(rowOf(L1).includes('资源计划 2 项，合计 7,500.00') && rowOf(L1).includes('data-plan="ok"'), '04：设备行写资源计划几项、合计'); n++;
assert.ok(!rowOf(LM).includes('资源计划'), '04：非设备行不写资源计划'); n++;
await as(F, () => q('select issue_topic(2027, $1)', [P1]));

// ---------- 四、支出申请 ----------
const [b1, b2] = await items(L1);
const sub = (l, item, title = '虚构采购') => item === undefined
  ? `select submit_project_request('${l}', '${ET}', '${title}', 1000, '2027-06-30') v`
  : `select submit_project_request('${l}', '${ET}', '${title}', 1000, '2027-06-30', false, null, null, ${item ? `'${item}'` : 'null'}) v`;
await raises('设备行要选资源计划', /设备行的支出申请要选资源计划里的一项/, O, sub(L1));
await raises('资源计划要属于这一行', /所选资源计划不属于这一预算行/, O, sub(L1, (await items(LU))[0].id));
await raises('非设备行不能选资源计划', /只有设备行的支出申请要选资源计划/, O, sub(LM, b1.id));
const RM = (await as(O, () => one(sub(LM, undefined, '虚构材料采购')))).v;
assert.equal((await one('select line_item_id from expense_request where id = $1', [RM])).line_item_id, null, '非设备行照旧（原来八个参数的调用不变）'); n++;
const R1 = (await as(O, () => one(sub(L1, b1.id, '虚构服务器采购')))).v;
assert.deepEqual(await one('select budget_line_id, line_item_id, amount::float8 as amount from expense_request where id = $1', [R1]), { budget_line_id: L1, line_item_id: b1.id, amount: 1000 }, '设备行的支出申请记上资源计划'); n++;
assert.equal((await as(O, () => one("select asset, jsonb_array_length(items) n from api.line_pick where id = $1", [L1]))).n, 2, 'api.line_pick 带设备标记和资源计划'); n++;
await raises('已有支出申请的项不能删', /「虚构服务器甲」已有支出申请，不能删掉/, O, 'select save_line_items($1, $2::jsonb)', [L1, JSON.stringify([{ id: b2.id, name: b2.name, qty: 1, unit_price: 1500 }])]);

// ---------- 五、登记到货 ----------
await raises('成员不能登记到货', /./, M, 'select receive_line_item($1)', [b1.id]);
await raises('没批准的支出申请不能登记', /还没有批准的支出申请/, RA, 'select receive_line_item($1)', [b1.id]);
await q("update expense_request set status = 'committed' where id = $1", [R1]);
await raises('在用研究单元须属于该课题', /在用的研究单元须是该设备所属课题下的研究单元/, RA, 'select receive_line_item($1, null, null, null, null, null, $2)', [b1.id, U9]);
const SID = (await as(RA, () => one("select receive_line_item($1, 1, 5800, '虚构供应商', '2027-01-15') v", [b1.id]))).v;
const st = await one('select s.resource_id, s.qty::float8 as qty, s.unit_price::float8 as unit_price, s.supplier, s.source, s.project_id, s.budget_line_id, s.unit_id, s.line_item_id, s.expense_request_id, r.name, r.kind from resource_stock s join resource r on r.id = s.resource_id where s.id = $1', [SID]);
assert.deepEqual({ ...st, resource_id: undefined }, { resource_id: undefined, qty: 1, unit_price: 5800, supplier: '虚构供应商', source: 'budget', project_id: P1, budget_line_id: L1, unit_id: U1, line_item_id: b1.id, expense_request_id: R1, name: '虚构服务器甲', kind: 'asset' },
  '到货写 resource_stock：课题、预算行、在用研究单元取计划上的、来源 budget；没选资源的新建一个资产'); n++;
const got = await one('select received_qty::float8 as received_qty, received_at is not null as received, resource_id from budget_line_item where id = $1', [b1.id]);
assert.deepEqual(got, { received_qty: 1, received: true, resource_id: st.resource_id }, '这一项已到货，记上资源'); n++;
await raises('已到货的项不能改', /「虚构服务器甲」已到货，不能再改/, O, 'select save_line_items($1, $2::jsonb)', [L1, JSON.stringify([{ ...it1, id: b1.id, qty: 3 }])]);
await raises('不能再登记', /「虚构服务器甲」已登记到货/, RA, 'select receive_line_item($1)', [b1.id]);
await save(O, L1, [{ id: b2.id, name: b2.name, resource_id: RES, qty: 1, unit_price: 1500 }]);
assert.deepEqual((await items(L1)).map((x) => [x.name, !!x.received_at]), [['虚构服务器甲', true], ['虚构旧服务器', false]], '整行替换不动已到货的项'); n++;
// 原来的入库 stock_in：对应支出申请选了资源计划的，同样记上、算到货；在用研究单元可在到货时改
const R2 = (await as(O, () => one(sub(L1, b2.id, '虚构旧服务器采购')))).v;
await q("update expense_request set status = 'committed', project_id = $2 where id = $1", [R2, U1]);
const SID2 = (await as(F, () => one("select stock_in($1, 1, 1500, '2027-02-01', null, null, $2) v", [RES, R2]))).v;
assert.deepEqual(await one('select project_id, unit_id, line_item_id from resource_stock where id = $1', [SID2]), { project_id: P1, unit_id: U1, line_item_id: b2.id }, 'stock_in 也记上资源计划、课题和在用研究单元'); n++;
assert.equal((await one('select received_at is not null as v from budget_line_item where id = $1', [b2.id])).v, true, 'stock_in 后这一项算到货'); n++;

// ---------- 六、可见性 ----------
const ta = (uid) => as(uid, () => q('select topic_id, unit_id, resource_name, spec, qty::float8 as qty, unit_price::float8 as unit_price, received_on, line_purpose, supplier from api.topic_asset where topic_id = $1 order by received_on', [P1]));
const seen = await ta(M);
assert.equal(seen.length, 2, '课题成员看得到课题的资产'); n++;
assert.deepEqual({ ...seen[0], received_on: undefined }, { topic_id: P1, unit_id: U1, resource_name: '虚构服务器甲', spec: '虚构 8 卡', qty: 1, unit_price: 5800, received_on: undefined, line_purpose: '虚构服务器', supplier: '虚构供应商' }, 'topic_asset 各列'); n++;
assert.equal((await ta(O2)).length, 2, '看得到课题就看得到它的资产'); n++;
assert.equal((await ta(null)).length, 0, '没登录看不到'); n++;
assert.equal((await as(M, () => q('select 1 from api.topic_asset where unit_id = $1', [U1]))).length, 2, '研究单元主页按在用研究单元筛'); n++;
const li = (uid) => as(uid, () => q('select name, status, can_edit from api.line_item where line_id = $1 order by sort', [L1]));
assert.deepEqual(await li(O), [{ name: '虚构服务器甲', status: 'received', can_edit: false }, { name: '虚构旧服务器', status: 'received', can_edit: false }], 'line_item：已到货的不能改'); n++;
assert.deepEqual((await as(O, () => q('select status, can_edit from api.line_item where line_id = $1', [LU]))), [{ status: 'plan', can_edit: true }], 'line_item：课题负责人能改没到货的'); n++;
assert.deepEqual((await as(M, () => q('select status, can_edit from api.line_item where line_id = $1', [LU]))), [{ status: 'plan', can_edit: false }], 'line_item：成员看得到、不能改'); n++;
const rs = await as(RA, () => one('select unit_id, unit_code, line_item_id from api.resource_stock where id = $1', [SID]));
assert.deepEqual(rs, { unit_id: U1, unit_code: 'ZP1-1', line_item_id: b1.id }, 'api.resource_stock 带在用研究单元和资源计划'); n++;

// ---------- 七（下）、课题页的资源计划 ----------
FIX = await views(O, ['line_item']);
const projs = await as(O, () => q('select * from api.project'));
const topicRow = projs.find((p) => p.id === P1), unitRows = projs.filter((p) => p.parent_id === P1);
const blines = (await as(O, () => q('select * from api.budget_line where year = 2027'))).map((x) => ({ ...x, fixed: x.fixed == null ? null : String(x.fixed) }));
const cats = await as(O, () => q('select * from api.budget_category'));
const [meO] = await as(O, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
const eq = renderToStaticMarkup(React.createElement(EquipPlan, { me: { ...meO, perms: [...meO.perms], scoped: [...(meO.scoped ?? [])] }, topic: topicRow, year: 2027, stage: 'fixed', lines: blines, cats, units: unitRows, canOwn: () => true, setAct: () => {}, reload: () => {} }));
const blk = (l) => eq.match(new RegExp(`data-equip-line="${l}"[^>]*>([\\s\\S]*?)(?=<div data-equip-line|</section>)`))?.[1] ?? '';
assert.ok(eq.includes('id="sec-equip"') && blk(L1).includes('已到货') && blk(LU).includes('>计划<'), '课题页：资源计划按行列出，状态计划 / 已到货'); n++;
assert.ok(blk(L3).includes('资源计划未填') && blk(L3).includes('添加一项'), '课题页：没填的设备行标资源计划未填，可以添加'); n++;
assert.ok(!eq.includes('虚构材料'), '课题页：非设备行不列'); n++;
assert.ok(!blk(L1).includes('登记到货'), '课题负责人看不到「登记到货」'); n++;

// 英文词典、Worker、页面接线、不用的词
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['资源计划未填', '资源计划 {0} 项，合计 {1}', '登记到货', '资源计划里的哪一项', '资产']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }
const worker = readFileSync('worker/src/index.ts', 'utf8');
assert.ok(/\n  save_line_items: \[/.test(worker) && /\n  receive_line_item: \[/.test(worker) && worker.includes("'topic_asset'") && worker.includes("'line_item'") && worker.includes("['unit_id', 'uuid'], ['item_id', 'uuid']]"), 'Worker：save_line_items、receive_line_item、topic_asset、line_item、支出申请的 item_id'); n++;
const proj = readFileSync('web/src/pages/Project.tsx', 'utf8'), unitPage = readFileSync('web/src/pages/Unit.tsx', 'utf8'), reqs = readFileSync('web/src/pages/Requests.tsx', 'utf8');
assert.ok(readFileSync('web/src/native/topic/TopicPage.tsx', 'utf8').includes("assets: ['topic_asset']") && readFileSync('web/src/native/topic/panes.tsx', 'utf8').includes('<EquipPlan ') && unitPage.includes("assets: ['topic_asset', { unit_id: id }]"), '课题页、研究单元主页用 topic_asset；课题页有资源计划'); n++;
assert.ok(reqs.includes('item_id: pickedLine?.asset'), '支出申请页：设备行选资源计划里的一项'); n++;
for (const f of ['web/src/pages/EquipPlan.tsx', 'web/src/pages/Account.tsx', 'web/src/pages/Project.tsx', 'web/src/pages/Requests.tsx', 'supabase/migrations/0313_equipment_plan.sql', 'docs/manual/resource.md']) { assert.ok(!/请假|缺席|补看/.test(readFileSync(f, 'utf8')), `${f} 不用请假、缺席、补看`); n++; }

// ---------- z 线：支出申请没挂课题时，到货按资源计划所在预算行补上课题，课题负责人收到到货通知；填了在用研究单元也不报错 ----------
{
  const b3 = await ins("insert into budget_line_item (line_id, name, qty, unit_price, unit_id, sort) values ($1, '虚构服务器丙', 1, 900, $2, 9)", [L1, U1]);
  await q('create temp table zr as select * from expense_request where id = $1', [R1]);
  await q("update zr set id = gen_random_uuid(), line_item_id = $1, project_id = null, status = 'committed'", [b3]);
  const R3 = (await one('insert into expense_request select * from zr returning id')).id;
  await q("delete from feishu_outbox");
  const SID3 = (await as(RA, () => one("select receive_line_item($1, 1, 900, null, '2027-02-02', null, $2) v", [b3, U1]))).v;
  assert.deepEqual(await one('select project_id, unit_id, budget_line_id, line_item_id, expense_request_id from resource_stock where id = $1', [SID3]),
    { project_id: P1, unit_id: U1, budget_line_id: L1, line_item_id: b3, expense_request_id: R3 }, '到货补上课题和预算行'); n++;
  assert.equal((await one("select count(*)::int c from feishu_outbox where user_id = $1 and payload::text like '%虚构服务器丙%已到货%'", [O])).c, 1, '课题负责人收到到货通知'); n++;
}

console.log(`budget-equipment-plan：${n} 项断言全部通过`);
