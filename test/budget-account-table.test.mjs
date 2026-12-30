// 年度预算第 04 步核算改成一张表（中心负责人 2026-12-09 定；migration 0309，web/src/pages/Account.tsx、Issue.tsx、BudgetYear.tsx）。只用虚构数据。核对：
// 一、核算时不要经费卡：place_lines 把一行放到「项目 · 科目 · 金额」上，card_id 为空；
// 二、科目：项目下有经费卡自己编了任务书科目的用最近那张卡的，否则用项目模板的（fund_project_subjects，与页面 projectSubjectsOf 一致）；
// 三、每行放的合计不超过核定数；一行可拆成两份；原来同一项目·科目上挂了卡的，保存后卡留着（allocate_line 的老路照常可用）；
// 四、suggest_placement 按各项目本年度可用（budget_source）减去已放的推荐，没有对应科目的行不给推荐；
// 五、reject_line 清掉放法、通知课题负责人，驳回的行不能支出；unreject_line 撤销；
//     0311：驳回且核定数大于 0 的行挡「核算完成」和「登记学校已下达」，撤销驳回放好、或调整核定数到 0 后不再挡（驳回记录留着）；
// 六、can_issue / issue_topic：没驳回的各行都放完才行；核算完成后（fixed）不能再改，撤回核算后放法留着；
// 七、已结束的经费卡（2026-11-04 收回的两张双一流卡）不再推荐、不再自动分配、不能再分配；
// 八、05 申请按 budget_allocation.fund_project_id 合计；调减核定数先收没挂卡的；
// 九、页面：核算表的分组、本年度可用/已放/剩余、驳回理由；只读用户没有保存；不用请假、缺席、补看。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块（同 test/budget-eight-steps.test.mjs）：视图数据用 FIX 代替 ----------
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
const { projectSubjectsOf } = load(path.join(SRC, 'pages/Account.tsx'));
const page = (me, step) => renderToStaticMarkup(React.createElement(FinBudget, { me, year: '2027', step, query: '' }));

// ---------- 数据库：全部迁移 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (what, re, uid, sql, p = []) => {
  let err = null;
  try { await (uid ? as(uid, () => q(sql, p)) : q(sql, p)); } catch (e) { err = e; }
  assert.ok(err, `${what}：应当报错`); assert.match(err.message, re, `${what}：${err.message}`); n++;
};
const user = async (name, role = 'member', oid = null) => { const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, oid]))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
await q("select set_config('app.today', '2026-12-09', false)");
const F = await user('虚构财务', 'finance', 'ou_fin'), O = await user('虚构课题负责人', 'member', 'ou_owner');

// 造数据：不经触发器
await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')");
const S = {};
for (const [k, code, name, sort] of [['equip', 'E', '设备费', 1], ['labor', 'L', '劳务费', 2], ['travel', 'T', '差旅费', 3]]) S[k] = await ins('insert into template_subject (template_id, code, name, sort) values ($1,$2,$3,$4)', [T, code, name, sort]);
const fp = (name, status = 'active') => ins("insert into fund_project (name, template_id, status) values ($1, $2, $3)", [name, T, status]);
const FA = await fp('虚构项目甲'), FB = await fp('虚构项目乙'), FO = await fp('虚构任务书项目'), FX = await fp('虚构双一流');
const card = (no, proj, year, start, cutoff, settle, rule = 'carry') => ins('insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, settle_date, end_rule) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
  [no, `虚构经费卡${no}`, T, proj, year, start, cutoff, settle, rule]);
const KA = await card('KA', FA, 2027, '2026-11-01', '2027-12-31', null);
// 任务书项目：旧卡（2026）和新卡（2027）各自编了任务书科目，用最近的一张（2027）
const KO6 = await card('KO6', FO, 2026, '2026-01-01', '2026-12-31', null), KO7 = await card('KO7', FO, 2027, '2026-11-01', '2027-12-31', null);
const OWN6 = await ins("insert into template_subject (template_id, code, name, sort, card_id) values ($1, 'O6', '旧任务书设备费', 1, $2)", [T, KO6]);
const OWN = { equip: await ins("insert into template_subject (template_id, code, name, sort, card_id) values ($1, 'OE', '任务书设备费', 1, $2)", [T, KO7]),
  labor: await ins("insert into template_subject (template_id, code, name, sort, card_id) values ($1, 'OL', '任务书劳务费', 2, $2)", [T, KO7]) };
// 两张双一流卡 2026-11-04 收回（与 2027 年度 2026-11-01 起有交集，但已结束）
const KX1 = await card('KX1', FX, 2026, '2026-01-01', '2026-11-04', '2026-11-04', 'recall');
const KX2 = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, settle_date, end_rule) values ('KX2', '虚构经费卡KX2', $1, $2, 2025, '2025-06-01', '2026-11-04', '2026-11-04', 'recall')", [T, FX]);
for (const k of [KA, KX1, KX2]) for (const s of [S.equip, S.labor]) await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,500000)', [k, s]);
const CE = await ins("insert into budget_category (code, name) values ('ZE', '虚构设备')"), CL = await ins("insert into budget_category (code, name) values ('ZL', '虚构劳务')"), CN = await ins("insert into budget_category (code, name) values ('ZN', '虚构无对应')");
await q('insert into category_subject (category_id, subject_id) values ($1,$2), ($3,$4), ($1,$5), ($3,$6)', [CE, S.equip, CL, S.labor, OWN.equip, OWN.labor]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 100000), (2027, $2, 30000), (2027, $3, 999999)', [FA, FB, FX]);
const P1 = await ins("insert into project (code, name, owner_id, layer) values ('ZP1', '虚构课题一', $1, 'big')", [O]);
const P2 = await ins("insert into project (code, name, owner_id, layer) values ('ZP2', '虚构课题二', $1, 'big')", [O]);
const B1 = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P1]);
const B2 = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P2]);
const line = (b, c, purpose, fixed) => ins('insert into project_budget_line (budget_id, category_id, purpose, q1, fixed) values ($1,$2,$3,$4,$4)', [b, c, purpose, fixed]);
const L1 = await line(B1, CE, '虚构服务器', 50000), L2 = await line(B1, CL, '虚构劳务', 20000), L3 = await line(B1, CE, '虚构显卡', 10000);
const L4 = await line(B2, CE, '虚构存储', 40000), L5 = await line(B2, CN, '虚构无处可放', 5000);
await db.exec('set session_replication_role = origin');
const place = (parts) => `select place_lines(2027, '${JSON.stringify(parts)}'::jsonb) v`;
const allocs = (l) => q('select fund_project_id, card_id, subject_id, amount::float8 as amount from budget_allocation where line_id = $1 order by amount desc', [l]);

// ---------- 一、放到项目·科目上，不要卡 ----------
assert.equal((await as(F, () => one(place([{ line_id: L1, fund_project_id: FA, subject_id: S.equip, amount: 50000 }])))).v, 1, '保存了一行'); n++;
assert.deepEqual(await allocs(L1), [{ fund_project_id: FA, card_id: null, subject_id: S.equip, amount: 50000 }], '放到项目甲·设备费，没挂卡'); n++;
await raises('课题负责人不能核算', /./, O, place([{ line_id: L2, fund_project_id: FA, subject_id: S.labor, amount: 1 }]));
await raises('挂的卡须属于这个项目（触发器，直接写表）', /经费卡不属于这个项目/, null, `insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount) values ('${L2}', '${FB}', '${KA}', '${S.labor}', 1)`);

// ---------- 二、科目：任务书科目与模板科目 ----------
const subs = async (p) => (await q('select id from fund_project_subjects($1) order by sort', [p])).map((r) => r.id);
assert.deepEqual(await subs(FA), [S.equip, S.labor, S.travel], '没有任务书科目的项目：模板科目'); n++;
assert.deepEqual(await subs(FO), [OWN.equip, OWN.labor], '有任务书科目的项目：最近一张卡（2027）的任务书科目'); n++;
await raises('任务书项目不能放模板科目', /没有科目「劳务费」/, F, place([{ line_id: L2, fund_project_id: FO, subject_id: S.labor, amount: 1000 }]));
await raises('旧卡的任务书科目也不行', /没有科目/, F, place([{ line_id: L2, fund_project_id: FO, subject_id: OWN6, amount: 1000 }]));
await raises('任务书科目不能放到别的项目上', /没有科目「任务书劳务费」/, F, place([{ line_id: L2, fund_project_id: FA, subject_id: OWN.labor, amount: 1000 }]));
// 页面的 projectSubjectsOf 与数据库一致
const SUBJ = (await q('select id, template_id, code, name, sort, card_id from template_subject where template_id = $1', [T]));
const CARDS = (await q('select id as card_id, project_id, year, start_date::text, card_no from fund_card'));
for (const p of [FA, FO]) { assert.deepEqual(projectSubjectsOf(SUBJ, CARDS, { id: p, template_id: T }).map((s) => s.id), await subs(p), `页面与数据库的可放科目一致（${p === FA ? '模板' : '任务书'}）`); n++; }

// ---------- 三、合计不超过核定数；拆成两份；挂了卡的留着 ----------
await raises('每行放的合计不超过核定数', /超过核定数 20000/, F, place([{ line_id: L2, fund_project_id: FA, subject_id: S.labor, amount: 15000 }, { line_id: L2, fund_project_id: FB, subject_id: S.labor, amount: 10000 }]));
await raises('同一项目·科目不重复', /重复/, F, place([{ line_id: L2, fund_project_id: FA, subject_id: S.labor, amount: 1000 }, { line_id: L2, fund_project_id: FA, subject_id: S.labor, amount: 1000 }]));
await as(F, () => q(place([{ line_id: L2, fund_project_id: FA, subject_id: S.labor, amount: 12000 }, { line_id: L2, fund_project_id: FB, subject_id: S.labor, amount: 8000 }])));
assert.deepEqual((await allocs(L2)).map((a) => [a.fund_project_id, a.amount]), [[FA, 12000], [FB, 8000]], '一行拆成两份'); n++;
// 老路：allocate_line 放到经费卡 KA 上，budget_allocation 自动记上项目甲
await as(F, () => q('select allocate_line($1, $2)', [L3, JSON.stringify([{ card_id: KA, subject_id: S.equip, amount: 10000 }])]));
assert.deepEqual(await allocs(L3), [{ fund_project_id: FA, card_id: KA, subject_id: S.equip, amount: 10000 }], '老路照常：挂卡的一份记上卡所属的项目'); n++;
const ba = await as(F, () => one('select card_no, fund_project_id, fund_project_name from api.budget_alloc where line_id = $1', [L3]));
assert.deepEqual(ba, { card_no: 'KA', fund_project_id: FA, fund_project_name: '虚构项目甲' }, 'api.budget_alloc 带项目'); n++;
await as(F, () => q(place([{ line_id: L3, fund_project_id: FA, subject_id: S.equip, amount: 6000 }, { line_id: L3, fund_project_id: FB, subject_id: S.equip, amount: 4000 }])));
assert.deepEqual(await allocs(L3), [{ fund_project_id: FA, card_id: KA, subject_id: S.equip, amount: 6000 }, { fund_project_id: FB, card_id: null, subject_id: S.equip, amount: 4000 }], '同一项目·科目上原来挂的卡留着，新的一份不挂卡'); n++;
// 没挂卡的不占经费卡格子：KA 设备费上只算挂了卡的 6000
assert.equal(Number((await one("select coalesce(sum(amount), 0) v from v_alloc where card_id = $1 and subject_id = $2", [KA, S.equip])).v), 6000, '没挂卡的不算进经费卡格子'); n++;
assert.equal(Number((await one('select allocated v from v_line where id = $1', [L1])).v), 50000, 'v_line.allocated 含没挂卡的'); n++;

// ---------- 四、推荐：按各项目本年度可用减去已放 ----------
// 项目甲 100000 − 50000 − 12000 − 6000 = 32000；项目乙 30000 − 8000 − 4000 = 18000；双一流项目的钱多，但 L4 的科目（设备费）它也有——推荐按剩得多的先放
await q("update fund_project set status = 'closed' where id = $1", [FX]);   // 已结束的项目不推荐，也不能放
await raises('已结束的项目不能放', /项目不存在或已结束/, F, place([{ line_id: L4, fund_project_id: FX, subject_id: S.equip, amount: 1 }]));
const sug = await as(F, () => one('select suggest_placement(2027) v')).then((r) => r.v);
const forL4 = sug.filter((x) => x.line_id === L4).map((x) => [x.fund_project_id, x.subject_id, Number(x.amount)]);
assert.deepEqual(forL4, [[FA, S.equip, 32000], [FB, S.equip, 8000]], '推荐先放剩得多的项目甲 32000，余下 8000 放项目乙'); n++;
assert.ok(!sug.some((x) => x.line_id === L5), '没有对应科目的行不给推荐'); n++;
assert.ok(!sug.some((x) => [L1, L2, L3].includes(x.line_id)), '已放完的行不推荐'); n++;
assert.equal((await q('select 1 from budget_allocation where line_id = $1', [L4])).length, 0, '推荐只算不写'); n++;
await raises('课题负责人取不到推荐', /./, O, 'select suggest_placement(2027)');

// ---------- 五、驳回 ----------
await as(F, () => q(place([{ line_id: L5, fund_project_id: FB, subject_id: S.travel, amount: 1000 }])));
await raises('驳回要写理由', /请填写驳回理由/, F, 'select reject_line($1, $2)', [L5, '  ']);
await raises('课题负责人不能驳回', /./, O, 'select reject_line($1, $2)', [L5, '理由']);
const before = Number((await one('select count(*) v from feishu_outbox where user_id = $1', [O])).v);
await as(F, () => q('select reject_line($1, $2)', [L5, '没有可列支的项目']));
assert.equal((await allocs(L5)).length, 0, '驳回清掉这一行的放法'); n++;
const msg = await one('select payload->>\'text\' t from feishu_outbox where user_id = $1 order by id desc limit 1', [O]);
assert.equal(Number((await one('select count(*) v from feishu_outbox where user_id = $1', [O])).v), before + 1, '通知课题负责人'); n++;
assert.equal(msg.t, '课题「虚构课题二」2027 年度的预算行「虚构无处可放」核算时放不下，已驳回：没有可列支的项目。请在课题页对这一行点「调整」，调整通过后由财务岗重新核算；在此之前课题不能核算完成。', '通知的话'); n++;
assert.equal(Number((await one('select fixed v from project_budget_line where id = $1', [L5])).v), 5000, '核定数不变'); n++;
const rl = await as(O, () => one('select reject_note, rejected_by_name from api.budget_line where id = $1', [L5]));
assert.deepEqual(rl, { reject_note: '没有可列支的项目', rejected_by_name: '虚构财务' }, '课题负责人在课题页看得到驳回理由'); n++;
await raises('驳回的行不能再放', /已驳回，先撤销驳回/, F, place([{ line_id: L5, fund_project_id: FB, subject_id: S.travel, amount: 1000 }]));
await raises('已驳回的不能重复驳回', /该行已驳回/, F, 'select reject_line($1, $2)', [L5, '再驳']);
await as(F, () => q('select unreject_line($1)', [L5]));
assert.equal((await one('select rejected_at from project_budget_line where id = $1', [L5])).rejected_at, null, '撤销驳回'); n++;
await as(F, () => q('select reject_line($1, $2)', [L5, '没有可列支的项目']));

// ---------- 六、核算完成：没驳回的各行都放完 ----------
const ti = (p) => as(F, () => one('select can_issue, fixed::float8, allocated::float8, rejected::float8, open_n from api.topic_issue where year = 2027 and project_id = $1', [p]));
assert.deepEqual(await ti(P1), { can_issue: true, fixed: 80000, allocated: 80000, rejected: 0, open_n: 0 }, '课题一各行放完：可以核算完成（不看卡）'); n++;
assert.deepEqual(await ti(P2), { can_issue: false, fixed: 45000, allocated: 0, rejected: 5000, open_n: 2 }, '课题二还有一行没放、一行驳回：不能核算完成（驳回的也算没放完）'); n++;
await raises('没放完不能核算完成', /尚未放完：虚构设备「虚构存储」还差 40,000\.00 元/, F, 'select issue_topic(2027, $1)', [P2]);
await as(F, () => q(place(sug.filter((x) => x.line_id === L4))));
// 0311：必须把预算放好才算核算完成，驳回的行挡着
assert.deepEqual(await ti(P2), { can_issue: false, fixed: 45000, allocated: 40000, rejected: 5000, open_n: 1 }, '没驳回的放完了，驳回的一行（5000）挡着核算完成'); n++;
assert.equal((await as(F, () => one('select rejected_n from api.topic_issue where year = 2027 and project_id = $1', [P2]))).rejected_n, 1, 'topic_issue.rejected_n：挡着的驳回行 1 行'); n++;
await raises('驳回的行挡核算完成，列出并标已驳回', /虚构无对应「虚构无处可放」还差 5,000\.00 元（已驳回）[\s\S]*驳回的行要等课题负责人调整、审核通过后再放/, F, 'select issue_topic(2027, $1)', [P2]);
await raises('驳回的行挡登记学校下达，单独说驳回几行', /尚有 1 行核定数未放到项目·科目上（其中驳回 1 行），合计 5000/, F, "select advance_budget_year(2027, 'issue')");
// 驳回不算，要等课题负责人调整、审核通过：财务岗不能自己调核定数了结
await raises('财务岗不能用调整核定数了结驳回的行', /该行已驳回，等课题负责人调整、审核通过/, F, "select adjust_fixed($1, 0, '虚构')", [L5]);
const adj = (line, cat, purpose, q1, note) => `select submit_line_adjust('${line}', ${cat ? `'${cat}'` : 'null'}, ${purpose ? `'${purpose}'` : 'null'}, ${q1}, 0, 0, 0, '${note}') v`;
await raises('只有课题负责人能调整', /仅课题负责人可调整/, F, adj(L5, null, null, 3000, '虚构'));
await raises('没驳回的行不用调整', /该行没有驳回/, O, adj(L4, null, null, 3000, '虚构'));
await raises('调整要写理由', /请填写调整理由/, O, adj(L5, null, null, 3000, ' '));
// 档次金额：课题二设方案直接确定 46000（现核定 45000），调到 7000 合计 47000 超出
const MOD = await ins("insert into budget_module (year, amount, project_id) values (2027, 46000, $1)", [P2]);
await raises('调整后不超过档次金额', /调整后本课题核定数合计 47000(\.00)? 超过档次金额 46000/, O, adj(L5, null, null, 7000, '虚构加钱'));
await q('delete from budget_module where id = $1', [MOD]);
const finBefore = Number((await one('select count(*) v from feishu_outbox where user_id = $1', [F])).v);
const A1 = (await as(O, () => one(adj(L5, CE, null, 3000, '改到设备类，减到 3000')))).v;
assert.equal(Number((await one('select count(*) v from feishu_outbox where user_id = $1', [F])).v), finBefore + 1, '提交调整通知财务岗（有 budget.issue 的）'); n++;
await raises('每行同时只有一条待审', /已有调整待审/, O, adj(L5, null, null, 2000, '再来'));
await raises('有调整待审不能撤销驳回', /调整待审/, F, 'select unreject_line($1)', [L5]);
const la = await as(O, () => one('select status, amount::float8, old_fixed::float8, reject_note, category_name, can_decide from api.line_adjust where id = $1', [A1]));
assert.deepEqual(la, { status: 'pending', amount: 3000, old_fixed: 5000, reject_note: '没有可列支的项目', category_name: '虚构设备', can_decide: false }, '课题负责人看得到调整待审，不能审'); n++;
assert.equal((await as(F, () => one('select can_decide from api.line_adjust where id = $1', [A1]))).can_decide, true, '财务岗可以审'); n++;
await raises('课题负责人不能审', /./, O, 'select decide_line_adjust($1, true)', [A1]);
await raises('退回要写原因', /退回须填写原因/, F, 'select decide_line_adjust($1, false)', [A1]);
const ownBefore = Number((await one('select count(*) v from feishu_outbox where user_id = $1', [O])).v);
await as(F, () => q("select decide_line_adjust($1, false, '虚构：设备类也放不下')", [A1]));
assert.equal(Number((await one('select count(*) v from feishu_outbox where user_id = $1', [O])).v), ownBefore + 1, '退回通知课题负责人'); n++;
assert.deepEqual(await ti(P2), { can_issue: false, fixed: 45000, allocated: 40000, rejected: 5000, open_n: 1 }, '退回后仍是驳回，挡着'); n++;
// 负责人再调整，财务岗通过：按调整改行、撤掉驳回，回到还没放
const A2 = (await as(O, () => one(adj(L5, CE, null, 4000, '改到设备类，减到 4000')))).v;
await as(F, () => q('select decide_line_adjust($1, true)', [A2]));
assert.deepEqual(await one('select rejected_at, reject_note, category_id, purpose, fixed::float8 as fixed, q1::float8 as q1 from project_budget_line where id = $1', [L5]),
  { rejected_at: null, reject_note: null, category_id: CE, purpose: '虚构无处可放', fixed: 4000, q1: 4000 }, '通过：类别、季度金额、核定数按调整改，撤掉驳回'); n++;
assert.equal((await one('select reject_note from budget_line_adjust where id = $1', [A2])).reject_note, '没有可列支的项目', '驳回理由留在调整记录里'); n++;
assert.deepEqual(await ti(P2), { can_issue: false, fixed: 44000, allocated: 40000, rejected: 0, open_n: 1 }, '通过后回到还没放，还挡着，等财务岗放'); n++;
await as(F, () => q(place([{ line_id: L5, fund_project_id: FA, subject_id: S.equip, amount: 4000 }])));
assert.equal((await ti(P2)).can_issue, true, '放好后可以核算完成'); n++;
// 撤掉这一行：负责人调到 0，通过后不再挡
await as(F, () => q('select reject_line($1, $2)', [L5, '没有可列支的项目']));
assert.equal((await ti(P2)).can_issue, false, '再驳回：又挡着'); n++;
const A3 = (await as(O, () => one(adj(L5, null, null, 0, '这一行撤掉')))).v;
await as(F, () => q('select decide_line_adjust($1, true)', [A3]));
assert.deepEqual(await ti(P2), { can_issue: true, fixed: 40000, allocated: 40000, rejected: 0, open_n: 0 }, '调到 0 通过后不再挡'); n++;
assert.equal(Number((await one("select count(*) v from budget_line_adjust where line_id = $1", [L5])).v), 3, '三次调整都留着'); n++;
await as(F, () => q('select issue_topic(2027, $1)', [P2]));
assert.ok((await one('select issued_at from project_budget where id = $1', [B2])).issued_at, '课题二核算完成'); n++;
assert.equal((await one('select line_live($1) v', [L4])).v, true, '核算完成的行可以支出'); n++;
await raises('核算完成后不能再改', /已核算完成，请先撤回核算/, F, place([{ line_id: L4, fund_project_id: FA, subject_id: S.equip, amount: 1 }]));
await raises('核算完成后不能驳回', /请先撤回核算/, F, 'select reject_line($1, $2)', [L4, '理由']);
await as(F, () => q('select unissue_topic(2027, $1)', [P2]));
assert.equal((await allocs(L4)).length, 2, '撤回核算：放法留着'); n++;
await as(F, () => q(place([{ line_id: L4, fund_project_id: FA, subject_id: S.equip, amount: 40000 }])));
assert.deepEqual((await allocs(L4)).map((a) => [a.fund_project_id, a.amount]), [[FA, 40000]], '撤回核算后可以改'); n++;

// ---------- 七、已结束的经费卡 ----------
await q("update fund_project set status = 'active' where id = $1", [FX]);
await db.exec('set session_replication_role = replica');
const L6 = await ins('insert into project_budget_line (budget_id, category_id, purpose, q1, fixed) values ($1,$2,$3,$4,$4)', [B1, CE, '虚构耗材', 3000]);
await db.exec('set session_replication_role = origin');
const sa = await as(F, () => one('select suggest_allocation($1) v', [L6])).then((r) => r.v.parts.map((x) => x.card_id));
assert.ok(sa.length > 0 && !sa.includes(KX1) && !sa.includes(KX2), '2026-11-04 收回的两张双一流卡不再推荐'); n++;
await raises('已结束的卡不能再分配上去', /KX1 已结束/, F, 'select allocate_line($1, $2)', [L6, JSON.stringify([{ card_id: KX1, subject_id: S.equip, amount: 100 }])]);
await as(F, () => q('select auto_allocate(2027)'));
assert.equal((await q('select 1 from budget_allocation where card_id in ($1, $2)', [KX1, KX2])).length, 0, '自动分配不用已结束的卡'); n++;
assert.deepEqual((await allocs(L6)).map((a) => a.card_id), [KA], '自动分配用还在用的卡'); n++;
// 驳回的行自动分配也不碰
assert.equal((await allocs(L5)).length, 0, '自动分配不碰驳回的行'); n++;

// ---------- 八、调减核定数先收没挂卡的；05 申请按项目合计 ----------
await as(F, () => q(place([{ line_id: L3, fund_project_id: FA, subject_id: S.equip, amount: 6000 }, { line_id: L3, fund_project_id: FB, subject_id: S.equip, amount: 4000 }])));
await as(F, () => q("select adjust_fixed($1, 7000, '虚构调减')", [L3]));
assert.deepEqual((await allocs(L3)).map((a) => [a.card_id, a.amount]), [[KA, 6000], [null, 1000]], '调减 3000：先收没挂卡的那份'); n++;
// 登记学校下达：核定数大于 0 的各行（驳回的也算）都放完了；驳回的那行核定数已调到 0
assert.equal((await one("select count(*) v from v_line where year = 2027 and coalesce(fixed, 0) > allocated")).v, 0, '各行都放完了'); n++;

// ---------- 九、页面 ----------
// 驳回的行（核定数已调到 0）再驳回一次，负责人提交调整待审：04 表末写调整待审和提的调整，财务岗有通过、退回
await as(F, () => q('select reject_line($1, $2)', [L5, '没有可列支的项目']));
assert.equal((await one('select line_live($1) v', [L5])).v, false, '驳回的行不能支出'); n++;
await as(O, () => q(adj(L5, null, null, 2000, '虚构：换个用法')));
const [meF] = await as(F, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
const [meO] = await as(O, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
const views = async (uid) => {
  const out = {};
  for (const v of ['budget_alloc', 'line_exec', 'fund_project', 'budget_source', 'subject', 'card', 'category_subject', 'topic_issue', 'project', 'budget_category', 'budget_year', 'project_budget', 'line_adjust'])
    out[v] = await as(uid, () => q(`select * from api.${v}`)).then((rs) => rs.map((r) => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x instanceof Date ? x.toISOString().slice(0, 10) : typeof x === 'number' && !['year', 'sort', 'open_n', 'cards'].includes(k) ? String(x) : x]))));
  out.budget_plan = [{ year: 2027, published: true, plan_at: '2026-10-20', plan_by_name: '虚构中心负责人', total: '1000000', modules: null, tiers: '' }];
  return out;
};
FIX = await views(F);
const me = { ...meF, perms: [...meF.perms], scoped: [...(meF.scoped ?? [])] };
// 05 申请：按 fund_project_id 合计（没挂卡的也算），项目甲设备费 = 50000 + 6000(KA) + 40000 + 3000(KA)，劳务费 12000
const h5 = page(me, '05');
const rows = (fp) => [...h5.matchAll(new RegExp(`<tr data-fund="${fp}">([\\s\\S]*?)</tr>`, 'g'))].map((m) => m[1]);
assert.ok(rows(FA).some((r) => r.includes('设备费') && r.includes('99,000.00') && r.includes('虚构经费卡KA')), '05：项目甲设备费 99000（含挂了卡 KA 的）'); n++;
assert.ok(rows(FA).some((r) => r.includes('劳务费') && r.includes('12,000.00')), '05：项目甲劳务费 12000（没挂卡）'); n++;
assert.ok(rows(FB).some((r) => r.includes('劳务费') && r.includes('8,000.00')) && rows(FB).some((r) => r.includes('设备费') && r.includes('1,000.00')), '05：项目乙按科目合计'); n++;
// 04 核算表：按项目·科目分组，项目头上写本年度可用、已放、剩余；驳回的行写理由
const h4 = page(me, '04');
assert.ok(h4.includes('id="account-table"') && h4.includes('按项目·科目') && h4.includes('按课题') && h4.includes('>按建议填<') && h4.includes('>保存<'), '04：核算表，可切换分组，有按建议填、保存'); n++;
assert.ok(h4.includes('放到：项目 · 科目') && h4.includes('data-amt=""') && h4.includes('<th>用途 · 类别</th>'), '04：表头'); n++;
const grp = (fp) => h4.match(new RegExp(`<tbody data-fund="${fp}">([\\s\\S]*?)</tbody>`))?.[1] ?? '';
assert.ok(/虚构项目甲[\s\S]*本年度可用 100,000\.00 · 已放 111,000\.00 · 剩余 <b[^>]*>-11,000\.00/.test(grp(FA)), '04：项目甲可用 100000、已放 111000、剩余为负标红'); n++;
assert.ok(grp(FA).includes('设备费') && grp(FA).includes('虚构服务器') && grp(FA).includes('已挂卡 KA'), '04：项目下按科目，挂了卡的写卡号'); n++;
assert.ok(!h4.includes('id="acct-open"'), '04：都放完了，没有「还没放」一组'); n++;
const rej = h4.match(/<tbody id="acct-rejected">([\s\S]*?)<\/tbody>/)?.[1] ?? '';
assert.ok(rej.includes('虚构无处可放') && rej.includes('没有可列支的项目'), '04：驳回的行写理由'); n++;
assert.ok(rej.includes('调整待审') && rej.includes('2,000.00') && rej.includes('虚构：换个用法') && rej.includes('>通过<') && rej.includes('>退回<') && !rej.includes('>撤销驳回<'), '04：调整待审写提的调整，财务岗可通过、退回；待审时不能撤销驳回'); n++;
assert.ok(!h4.includes('各预算行分配情况') && !h4.includes('到期回收的经费卡须使用完毕'), '04：逐行分到经费卡的旧表撤掉'); n++;
assert.ok(h4.includes('不用卡号') && h4.includes('第 06 步下达时再挂') && h4.includes('驳回给课题负责人'), '04：说明写清不用卡号、06 再挂卡、放不下的驳回'); n++;
// 还没放的一组：L4 改回没放
await as(F, () => q(place([{ line_id: L4 }])));
FIX = await views(F);
const h4b = page(me, '04');
const open = h4b.match(/<tbody id="acct-open">([\s\S]*?)<\/tbody>/)?.[1] ?? '';
assert.ok(open.includes('还没放') && open.includes('虚构存储') && open.includes('还差') && open.includes('40,000.00') && !open.includes('虚构无处可放'), '04：还没放的一组在最前，驳回的列在表末'); n++;
assert.ok(h4b.indexOf('id="acct-open"') < h4b.indexOf(`data-fund="${FA}"`), '04：还没放排在各项目前'); n++;
// 只读：没有 budget.issue 的看不到保存
const ro = { ...me, perms: me.perms.filter((p) => p !== 'budget.issue') };
const h4r = page(ro, '04');
assert.ok(h4r.includes('id="account-table"') && !h4r.includes('>保存<') && !h4r.includes('>按建议填<') && !h4r.includes('>拆分<') && !h4r.includes('>驳回<'), '04：没有核算权限的只读'); n++;
// 课题页的预算行：驳回理由（native/topic/panes.tsx 用 api.budget_line 的 reject_note）
const proj = readFileSync('web/src/native/topic/panes.tsx', 'utf8');
assert.ok(proj.includes("t('核算时驳回的预算行，") && proj.includes('l.reject_note'), '课题页写驳回理由'); n++;
assert.ok(proj.includes("rpc('submit_line_adjust'") && proj.includes("t('调整待审')"), '课题页：驳回的行有「调整」，待审时写调整待审'); n++;
// Worker：新函数在 RPC 白名单里
const worker = readFileSync('worker/src/index.ts', 'utf8');
for (const fn of ['place_lines', 'suggest_placement', 'reject_line', 'unreject_line', 'submit_line_adjust', 'decide_line_adjust']) { assert.ok(new RegExp(`\\n  ${fn}: \\[`).test(worker), `${fn} 在 Worker 的 RPC 里`); n++; }
// 英文词典
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['还没放', '已放', '按项目·科目', '按课题', '按建议填', '拆分', '批量放到', '撤销驳回', '放到：项目 · 科目', '核算时驳回的预算行']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }
// ---------- 十、没挂卡的预算行照样提交支出（0310），批准要卡 ----------
const D = await user('虚构中心负责人', 'director', 'ou_dir');
const ET = (await one("insert into expense_type (name) values ('虚构耗材类') returning id")).id;
assert.equal((await ti(P1)).can_issue, true, '课题一各行放完'); n++;
await as(F, () => q('select issue_topic(2027, $1)', [P1]));
// 议题 #344：核算完成的课题，核算表里各行灰着、没有「拆分」，行尾写明先在工具栏里撤回核算（核算按整年，0640，行上不另给按钮）
FIX = await views(F);
const h4i = page(me, '04');
const lineRows = (id) => [...h4i.matchAll(new RegExp(`<tr[^>]*data-line="${id}"[^>]*>([\\s\\S]*?)</tr>`, 'g'))].map((m) => m[1]);
assert.ok(lineRows(L1).length > 0 && lineRows(L1).every((r) => !r.includes('>拆分<')), '#344：核算完成的行不能拆分'); n++;
assert.ok(lineRows(L1).some((r) => r.includes('data-issued-lock="1"') && r.includes('已核算完成，改项目·科目或拆分先在工具栏里撤回核算（整年）')), '#344：核算完成的行写明先撤回核算'); n++;
assert.ok(lineRows(L4).every((r) => !r.includes('data-issued-lock')), '#344：没核算完成的课题不提示'); n++;
assert.ok(!page(ro, '04').includes('data-issued-lock'), '#344：没有核算权限的不给撤回核算'); n++;
const avKA = async () => Number((await one('select avail($1, $2) v', [KA, S.equip])).v);
const spKA = async () => Number((await one('select card_spent($1) v', [KA])).v);
const [av0, sp0] = [await avKA(), await spKA()];
const spr = (line, amt, emergency = false) => `select submit_project_request('${line}', '${ET}', '虚构采购', ${amt}, '2027-06-30', ${emergency}) v`;
const R1 = (await as(O, () => one(spr(L1, 30000)))).v;
const r1 = await one('select card_id, fund_project_id, subject_id, status, step, amount::float8 from expense_request where id = $1', [R1]);
assert.deepEqual({ ...r1, step: undefined }, { card_id: null, fund_project_id: FA, subject_id: S.equip, status: 'pending', step: undefined, amount: 30000 }, '没挂卡的行：按放法的项目·科目提交，card_id 为空'); n++;
assert.ok(['check', 'director'].includes(r1.step), '走财务岗核对（或中心负责人）'); n++;
assert.equal(Number((await one('select used v from v_alloc where line_id = $1 and card_id is null', [L1])).v), 30000, '已用记在没挂卡的那一份上'); n++;
assert.deepEqual([await avKA(), await spKA()], [av0, sp0], '没挂卡的申请不占任何经费卡'); n++;
await raises('没挂卡的那份剩余不足', /剩余不足 25000/, O, spr(L1, 25000));
await raises('没挂卡的不走紧急通道', /还没有经费卡，不能走紧急通道/, O, spr(L1, 1000, true));
const R3 = (await as(O, () => one(spr(L3, 2000)))).v;
assert.equal((await one('select card_id from expense_request where id = $1', [R3])).card_id, KA, '挂了卡的份照旧先用卡'); n++;
const vr = await as(F, () => one('select card_id, fund_project_id, fund_project_name from api.request where id = $1', [R1]));
assert.deepEqual(vr, { card_id: null, fund_project_id: FA, fund_project_name: '虚构项目甲' }, '财务岗看得到，带项目'); n++;
if (r1.step === 'director') await as(D, () => q('select approve_request($1)', [R1]));
assert.equal((await one('select step from expense_request where id = $1', [R1])).step, 'check', '到财务岗核对'); n++;
await raises('没挂卡的核对不能通过', /该预算行还没有经费卡，学校下达登记卡号后再批/, F, 'select check_request($1, true)', [R1]);
await q("update expense_request set step = null where id = $1", [R1]);
await raises('直接承诺的批准也要卡', /该预算行还没有经费卡，学校下达登记卡号后再批/, D, 'select approve_request($1)', [R1]);
await q("update expense_request set step = 'check' where id = $1", [R1]);
await as(F, () => q("select check_request($1, false, '虚构：等学校下达')", [R1]));
assert.equal((await one('select status from expense_request where id = $1', [R1])).status, 'rejected', '财务岗可以驳回'); n++;
assert.equal(Number((await one('select used v from v_alloc where line_id = $1 and card_id is null', [L1])).v), 0, '驳回后不再占那一份'); n++;
const en2 = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['还没有经费卡（{0}）']) { assert.ok(worker.includes("'line_adjust'"), 'line_adjust 在 Worker 的 VIEWS 里'); n++;
assert.ok(en2.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }

// 不用的词
for (const f of ['web/src/pages/Account.tsx', 'web/src/pages/Issue.tsx', 'web/src/pages/BudgetYear.tsx', 'supabase/migrations/0309_account_table.sql', 'supabase/migrations/0310_cardless_request.sql', 'supabase/migrations/0311_reject_blocks_issue.sql', 'web/src/native/requests/NewRequest.tsx', 'web/src/pages/Project.tsx']) { assert.ok(!/请假|缺席|补看/.test(readFileSync(f, 'utf8')), `${f} 不用请假、缺席、补看`); n++; }

console.log(`budget-account-table：${n} 项断言全部通过`);
