// 算力与模型接口按季度汇成四条 API 充值行（中心负责人 2026-12-09 定；migration 0312，web/src/pages/Account.tsx、Issue.tsx、BudgetYear.tsx）。只用虚构数据。核对：
// 一、迁移前已有的算力行放法：没有使用的挪到 API 充值行（同项目、卡、科目，按各季度金额），有兑换的不动；再跑一遍不变；
// 二、api.api_recharge：应充值 = 没驳回的算力行这一季度的合计，驳回的不算；本季度兑换总数；
// 三、place_api_rows：季度、项目、科目、重复、每季合计不超过应充值；原来挂了卡的留着；
// 四、place_lines、allocate_line、suggest_allocation 拒绝算力行，auto_allocate 跳过，suggest_placement 给 API 充值行推荐；
// 五、核算完成不看算力行的放法，驳回的算力行照样挡；兑换照常，算力行不能提支出申请；
// 六、登记学校已下达：API 充值行没放满、或算力预算超过本季度兑换总数时挡住，改好后通过；
// 七、页面：04 有「按季度 API 充值」一组，算力行只读；05 按项目·科目合计含 API 充值行；不用请假、缺席、补看。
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


// ---------- 数据库：迁移到 0311，造好「迁移前」的数据，再跑 0312 及以后 ----------
const db = new PGlite();
const files = readdirSync('supabase/migrations').sort();
const at = files.indexOf('0312_api_recharge_rows.sql');
for (const f of files.slice(0, at)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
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

await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')");
const S = {};
for (const [k, code, name, sort] of [['equip', 'E', '设备费', 1], ['api', 'A', '虚构接口费', 2]]) S[k] = await ins('insert into template_subject (template_id, code, name, sort) values ($1,$2,$3,$4)', [T, code, name, sort]);
const FA = await ins("insert into fund_project (name, template_id, status) values ('虚构项目甲', $1, 'active')", [T]);
const FB = await ins("insert into fund_project (name, template_id, status) values ('虚构项目乙', $1, 'active')", [T]);
const FX = await ins("insert into fund_project (name, template_id, status) values ('虚构已结束项目', $1, 'closed')", [T]);
const KA = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule) values ('KA', '虚构经费卡KA', $1, $2, 2027, '2026-11-01', '2027-12-31', 'carry')", [T, FA]);
for (const s of [S.equip, S.api]) await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,500000)', [KA, s]);
const CE = await ins("insert into budget_category (code, name) values ('ZE', '虚构设备')");
const CC = await ins("insert into budget_category (code, name, coin) values ('ZC', '虚构算力', true)");
await q('insert into category_subject (category_id, subject_id) values ($1,$2), ($3,$4)', [CE, S.equip, CC, S.api]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 100000), (2027, $2, 50000)', [FA, FB]);
await q("insert into coin_quarter (q_start, total, rate, api_rate, gpu_price) values ('2026-11-01', 100000, 1, 1, 1)");
const topic = (code, name) => ins("insert into project (code, name, owner_id, layer) values ($1, $2, $3, 'big')", [code, name, O]);
const P1 = await topic('ZP1', '虚构课题一'), P2 = await topic('ZP2', '虚构课题二'), P3 = await topic('ZP3', '虚构课题三');
const U1 = await ins("insert into project (code, name, owner_id, layer, parent_id, recruiting) values ('ZP1-1', '虚构研究单元', $1, 'paper', $2, false)", [O, P1]);
const U3 = await ins("insert into project (code, name, owner_id, layer, parent_id, recruiting) values ('ZP3-1', '虚构研究单元三', $1, 'paper', $2, false)", [O, P3]);
const budget = (p) => ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [p]);
const B1 = await budget(P1), B2 = await budget(P2), B3 = await budget(P3);
const line = (b, c, purpose, qs) => ins('insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values ($1,$2,$3,$4,$5,$6,$7,$8)', [b, c, purpose, ...qs, qs.reduce((a, x) => a + x, 0)]);
const L1 = await line(B1, CE, '虚构服务器', [10000, 0, 0, 0]);
const C1 = await line(B1, CC, '虚构接口一', [2500, 2500, 2000, 2000]);   // 同 P-07：9,000
const C2 = await line(B2, CC, '虚构接口二', [1000, 1000, 1500, 1500]);   // 同 P-13：5,000
const L2 = await line(B2, CE, '虚构存储', [3000, 0, 0, 0]);
const C3 = await line(B3, CC, '虚构接口三', [1000, 1000, 1000, 1000]);   // 有兑换：不动
// 迁移前的放法：C1 挂卡 KA；C2 拆在两个项目上，没挂卡；C3 没挂卡、已兑换过
const alloc = (l, fp, card, sub, amt) => q('insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount) values ($1,$2,$3,$4,$5)', [l, fp, card, sub, amt]);
await alloc(C1, FA, KA, S.api, 9000); await alloc(C2, FB, null, S.api, 3000); await alloc(C2, FA, null, S.api, 2000); await alloc(C3, FA, null, S.api, 4000);
await q("insert into budget_coin_exchange (q_start, line_id, topic_id, unit_id, amount, coins, rate, by_user) values ('2026-11-01', $1, $2, $3, 500, 500, 1, $4)", [C3, P3, U3, O]);
const ET = await ins("insert into expense_type (name) values ('虚构类型')");
await db.exec('set session_replication_role = origin');
for (const f of files.slice(at)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));

// ---------- 一、迁移：没用过的挪到 API 充值行，用过的不动 ----------
const places = () => q('select q, fund_project_id, card_id, subject_id, amount::float8 as amount from budget_api_place where year = 2027 order by q, amount desc, fund_project_id');
const byQ = (rows) => [1, 2, 3, 4].map((k) => rows.filter((r) => r.q === k).reduce((s, r) => s + r.amount, 0));
const pl0 = await places();
assert.deepEqual(byQ(pl0), [3500, 3500, 3500, 3500], '各季度 = C1 的季度金额 + C2 的季度金额（C3 用过的不挪）'); n++;
assert.deepEqual(byQ(pl0.filter((r) => r.card_id === KA)), [2500, 2500, 2000, 2000], 'C1 挂卡 KA 的放法按季度挪过去，卡留着（项目甲 9,000）'); n++;
assert.ok(pl0.filter((r) => r.card_id === KA).every((r) => r.fund_project_id === FA && r.subject_id === S.api), '同项目、科目'); n++;
const sumBy = (fp) => pl0.filter((r) => r.fund_project_id === fp && r.card_id === null).reduce((s, r) => s + r.amount, 0);
assert.deepEqual([sumBy(FA), sumBy(FB)], [2000, 3000], 'C2 的两份按原项目挪过去，合计不变（项目乙 5,000 的季度 1000/1000/1500/1500）'); n++;
assert.equal((await q('select 1 from budget_allocation where line_id in ($1, $2)', [C1, C2])).length, 0, '挪过去的行放法删掉'); n++;
assert.deepEqual(await q('select fund_project_id, card_id, amount::float8 as amount from budget_allocation where line_id = $1', [C3]), [{ fund_project_id: FA, card_id: null, amount: 4000 }], '有兑换的 C3 不动'); n++;
// 再跑一遍迁移的数据部分：不变
const mig = readFileSync('supabase/migrations/0312_api_recharge_rows.sql', 'utf8');
await db.exec(mig.slice(mig.lastIndexOf('do $mig$')));
assert.deepEqual(await places(), pl0, '迁移再跑一遍不变'); n++;

// ---------- 二、api.api_recharge ----------
const rc = async () => (await as(F, () => q('select q, label, due::float8 as due, placed::float8 as placed, coin_total::float8 as coin_total, over from api.api_recharge where year = 2027 order by q')));
const r0 = await rc();
assert.deepEqual(r0.map((r) => [r.q, r.due, r.placed]), [[1, 4500, 3500], [2, 4500, 3500], [3, 4500, 3500], [4, 4500, 3500]], '应充值 = 各算力行季度合计；已放'); n++;
assert.equal(r0[0].label, 'API 充值 · 第1季度（11–1 月）', '标签写中心季度的月份'); n++;
assert.deepEqual([r0[0].coin_total, r0[0].over, r0[1].coin_total], [100000, false, null], '第1季度兑换总数已公布，第2季度没公布'); n++;
await as(F, () => q('select reject_line($1, $2)', [C2, '虚构']));
assert.deepEqual((await rc()).map((r) => r.due), [3500, 3500, 3000, 3000], '驳回的算力行不算进应充值'); n++;
await as(F, () => q('select unreject_line($1)', [C2]));
assert.equal((await as(O, () => q('select 1 from api.api_recharge'))).length, 0, '课题负责人看不到 API 充值行'); n++;

// ---------- 三、place_api_rows ----------
const papi = (parts) => `select place_api_rows(2027, '${JSON.stringify(parts)}'::jsonb) v`;
await raises('季度 1–4', /季度须为 1 到 4/, F, papi([{ q: 5, fund_project_id: FA, subject_id: S.api, amount: 1 }]));
await raises('每季合计不超过应充值', /第1季度[\s\S]*超过应充值 4500/, F, papi([{ q: 1, fund_project_id: FA, subject_id: S.api, amount: 4000 }, { q: 1, fund_project_id: FB, subject_id: S.api, amount: 501 }]));
await raises('已结束的项目不能放', /项目不存在或已结束/, F, papi([{ q: 1, fund_project_id: FX, subject_id: S.api, amount: 1 }]));
await raises('同一季度同一项目·科目不重复', /重复/, F, papi([{ q: 1, fund_project_id: FA, subject_id: S.api, amount: 1 }, { q: 1, fund_project_id: FA, subject_id: S.api, amount: 2 }]));
await raises('课题负责人不能放', /./, O, papi([{ q: 1, fund_project_id: FA, subject_id: S.api, amount: 1 }]));
assert.equal((await as(F, () => one(papi([{ q: 1, fund_project_id: FA, subject_id: S.api, amount: 2500 }, { q: 1, fund_project_id: FB, subject_id: S.api, amount: 2000 }])))).v, 1, '整季替换'); n++;
assert.deepEqual((await places()).filter((r) => r.q === 1).map((r) => [r.fund_project_id, r.card_id, r.amount]), [[FA, KA, 2500], [FB, null, 2000]], '第1季度：项目甲上原来挂的卡留着'); n++;

// ---------- 四、算力行不逐行放 ----------
const place = (parts) => `select place_lines(2027, '${JSON.stringify(parts)}'::jsonb) v`;
await raises('place_lines 拒绝算力行', /算力与模型接口按季度汇成 API 充值行放，不逐行放/, F, place([{ line_id: C1, fund_project_id: FA, subject_id: S.api, amount: 100 }]));
await raises('allocate_line 拒绝算力行', /算力与模型接口按季度汇成 API 充值行放/, F, 'select allocate_line($1, $2)', [C1, JSON.stringify([{ card_id: KA, subject_id: S.api, amount: 100 }])]);
await raises('suggest_allocation 拒绝算力行', /算力与模型接口按季度汇成 API 充值行放/, F, 'select suggest_allocation($1)', [C1]);
const sug = await as(F, () => one('select suggest_placement(2027) v')).then((r) => r.v);
assert.ok(!sug.some((x) => [C1, C2, C3].includes(x.line_id)), '推荐不给算力行'); n++;
assert.deepEqual(sug.filter((x) => x.q).map((x) => [x.q, Number(x.amount), x.subject_id]).sort(), [[2, 1000, S.api], [3, 1000, S.api], [4, 1000, S.api]], '推荐给 API 充值行还差的部分，科目取算力类别对应的'); n++;
assert.ok(sug.some((x) => x.line_id === L1) && sug.some((x) => x.line_id === L2), '一般的行照常推荐'); n++;

// ---------- 五、核算完成；兑换；支出 ----------
const ti = (p) => as(F, () => one('select can_issue, open_n, coin_fixed::float8 as coin_fixed from api.topic_issue where year = 2027 and project_id = $1', [p]));
assert.deepEqual(await ti(P1), { can_issue: false, open_n: 1, coin_fixed: 9000 }, '课题一：一般的行没放（算力行不算）'); n++;
await as(F, () => q(place([{ line_id: L1, fund_project_id: FA, subject_id: S.equip, amount: 10000 }, { line_id: L2, fund_project_id: FB, subject_id: S.equip, amount: 3000 }])));
assert.deepEqual(await ti(P1), { can_issue: true, open_n: 0, coin_fixed: 9000 }, '一般的行放好就能核算完成，算力行不用自己的放法'); n++;
await as(F, () => q('select reject_line($1, $2)', [C1, '虚构：超出兑换总数']));
assert.equal((await ti(P1)).can_issue, false, '驳回的算力行照样挡核算完成'); n++;
await raises('核算完成列出驳回的算力行', /虚构算力「虚构接口一」还差 9,000\.00 元（已驳回）/, F, 'select issue_topic(2027, $1)', [P1]);
await as(F, () => q('select unreject_line($1)', [C1]));
await as(F, () => q('select issue_topic(2027, $1)', [P1]));
const coins = (await as(O, () => one('select exchange_budget($1, $2, 300) v', [C1, U1]))).v;
assert.equal(Number(coins), 300, '核算完成的课题，算力行照常兑换'); n++;
await raises('算力行不能提支出申请', /用于兑换名义币，不走支出申请/, O, `select submit_project_request('${C1}', '${ET}', '虚构', 100, '2027-06-30')`);
// auto_allocate 跳过算力行
await as(F, () => q('select auto_allocate(2027)'));
assert.equal((await q('select 1 from budget_allocation where line_id in ($1, $2)', [C1, C2])).length, 0, '自动分配跳过算力行'); n++;

// ---------- 七、页面（登记下达前） ----------
const [meF] = await as(F, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
const me = { ...meF, perms: [...meF.perms], scoped: [...(meF.scoped ?? [])] };
const views = async (uid) => {
  const out = {};
  for (const v of ['budget_alloc', 'line_exec', 'fund_project', 'budget_source', 'subject', 'card', 'category_subject', 'topic_issue', 'project', 'budget_category', 'budget_year', 'project_budget', 'line_adjust', 'api_recharge'])
    out[v] = await as(uid, () => q(`select * from api.${v}`)).then((rs) => rs.map((r) => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x instanceof Date ? x.toISOString().slice(0, 10) : typeof x === 'number' && !['year', 'sort', 'open_n', 'cards', 'q', 'rejected_n'].includes(k) ? String(x) : x]))));
  out.budget_plan = [{ year: 2027, published: true, plan_at: '2026-10-20', plan_by_name: '虚构中心负责人', total: '1000000', modules: null, tiers: '' }];
  return out;
};
FIX = await views(F);
const h4 = page(me, '04');
const apiG = h4.match(/<tbody id="acct-api">([\s\S]*?)<\/tbody>/)?.[1] ?? '';
assert.ok(apiG.includes('算力与模型接口 · 按季度 API 充值') && apiG.includes('API 充值 · 第1季度（11–1 月）') && apiG.includes('API 充值 · 第4季度（8–10 月）'), '04：按季度 API 充值一组，四条'); n++;
assert.ok(apiG.includes('本季度兑换总数 100,000.00') && apiG.includes('本季度兑换总数未公布'), '04：写本季度兑换总数'); n++;
assert.ok(new RegExp(`data-line="${C1}" data-coin="1"`).test(apiG) && apiG.includes('按季度 API 充值') && apiG.includes('已兑换'), '04：算力行只读列出，写已兑换'); n++;
assert.ok(!new RegExp(`<tr[^>]*data-line="${C1}"(?! data-coin)`).test(h4), '04：算力行没有放的输入'); n++;
const fa = h4.match(new RegExp(`<tbody data-fund="${FA}">([\\s\\S]*?)</tbody>`))?.[1] ?? '';
const faApi = (await places()).filter((r) => r.fund_project_id === FA).reduce((s, r) => s + r.amount, 0);
assert.ok(fa.includes('API 充值 · 第1季度') && fa.includes(`已放 ${(10000 + 4000 + faApi).toLocaleString('en-US', { minimumFractionDigits: 2 })}`), '04：项目组头的已放含 API 充值行'); n++;
const h5 = page(me, '05');
const rowFA = [...h5.matchAll(new RegExp(`<tr data-fund="${FA}">([\\s\\S]*?)</tr>`, 'g'))].map((m) => m[1]).find((r) => r.includes('虚构接口费')) ?? '';
assert.ok(rowFA.includes((4000 + faApi).toLocaleString('en-US', { minimumFractionDigits: 2 })) && rowFA.includes('KA'), '05：项目甲接口费 = C3 的放法 + API 充值行，写挂的卡'); n++;

// ---------- 六、登记学校已下达 ----------
await raises('API 充值行没放满挡登记', /第2季度 API 充值还差 1000(\.00)? 没放/, F, "select advance_budget_year(2027, 'issue')");
await q("insert into coin_quarter (q_start, total, rate, api_rate, gpu_price) values ('2027-02-01', 3000, 1, 1, 1)");
await raises('超过本季度兑换总数挡登记', /第2季度算力预算 4500(\.00)? 超过本季度兑换总数 3000(\.00)?，请驳回部分算力行/, F, "select advance_budget_year(2027, 'issue')");
FIX = await views(F);
assert.ok(/本季度兑换总数 3,000\.00，算力预算超出 1,500\.00/.test(page(me, '04')), '04：超出的季度标红写超出多少'); n++;
await q("update coin_quarter set total = 5000 where q_start = '2027-02-01'");
for (const k of [2, 3, 4]) await as(F, () => q(papi([{ q: k, fund_project_id: FA, subject_id: S.api, amount: 4500 }])));
// 0314：还没挂卡的放法所在的项目先在 06 登记学校下达
await raises('项目没登记学校下达挡登记', /以下项目还没有登记学校下达：虚构项目乙、虚构项目甲/, F, "select advance_budget_year(2027, 'issue')");
await as(F, () => q('select register_school_issue(2027, $1, $2)', [FA, KA]));
await as(F, () => q("select register_school_issue(2027, $1, null, null, null, 'KB')", [FB]));
await as(F, () => q("select advance_budget_year(2027, 'issue')"));
assert.equal((await one('select stage from budget_year where year = 2027')).stage, 'issued', 'API 充值行放满、不超兑换总数后登记通过'); n++;

// 英文词典、Worker、不用的词
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['算力与模型接口 · 按季度 API 充值', '按季度 API 充值', '应充值', '本季度兑换总数 {0}', '本季度兑换总数未公布']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }
const worker = readFileSync('worker/src/index.ts', 'utf8');
assert.ok(/\n  place_api_rows: \[/.test(worker) && worker.includes("'api_recharge'"), 'Worker：place_api_rows、api_recharge'); n++;
for (const f of ['web/src/pages/Account.tsx', 'web/src/pages/Issue.tsx', 'web/src/pages/BudgetYear.tsx', 'supabase/migrations/0312_api_recharge_rows.sql']) { assert.ok(!/请假|缺席|补看/.test(readFileSync(f, 'utf8')), `${f} 不用请假、缺席、补看`); n++; }


// 0813：提交即可兑，不等核算完成；打回以后不能再兑，已兑的留着，不能减到已兑以下
await q("update budget_year set stage='fixed' where year=2027");
const TX = 'select exchange_budget($1, $2, $3) v', left = async (l) => Number((await one('select coalesce(sum(amount),0) v from budget_coin_exchange where line_id=$1', [l])).v);
assert.equal((await one('select issued_at from project_budget where id=$1', [B3])).issued_at, null, '课题三还没有核算完成'); n++;
assert.equal(Number((await as(O, () => one(TX, [C3, U3, 1000]))).v), 1000, '没核算完成也能兑'); n++;
await raises('不超过这一行的核定数', /最多还能兑 2500/, O, TX, [C3, U3, 2501]);
await q('update coin_quarter set total = 1900'); await raises('池子兑满即止', /兑满即止/, O, TX, [C3, U3, 200]); await q('update coin_quarter set total = 100000');
await raises('别的科目照旧要核算完成', /./, O, `select submit_project_request('${L2}', '${ET}', '虚构', 100, '2027-06-30')`);
await as(F, () => q('select reject_line($1, $2)', [C3, '虚构：放不下']));
await raises('打回以后不能再兑', /已被财务岗驳回/, O, TX, [C3, U3, 100]);
assert.equal(await left(C3), 1500, '已兑的照常留着'); n++;
const adjTo = async (x) => { await as(O, () => q('select submit_line_adjust($1, $2, $3, $4, 0, 0, 0, $5)', [C3, CC, '虚构接口三', x, '虚构'])); return (await one("select id from budget_line_adjust where line_id=$1 and status='pending'", [C3])).id; };
const a1 = await adjTo(1400); await raises('不能减到已兑换的数以下', /已兑换 1500[^]*不能减到/, F, 'select decide_line_adjust($1, true)', [a1]);
await as(F, () => q('select decide_line_adjust($1, false, $2)', [a1, '虚构']));
const a2 = await adjTo(1600); await as(F, () => q('select decide_line_adjust($1, true)', [a2]));
assert.equal(Number((await as(O, () => one(TX, [C3, U3, 100]))).v), 100, '调整通过后再兑剩下的'); n++;
await raises('兑过的行不能删', /不能删掉/, null, 'delete from project_budget_line where id=$1', [C3]);
await raises('兑过的行不能换科目', /不能换成别的科目/, null, 'update project_budget_line set category_id=$2 where id=$1', [C3, CE]);
await q("update project_budget set status='draft' where id=$1", [B2]); await raises('没提交的不能兑', /还没有提交/, O, TX, [C2, U1, 1]); await q("update project_budget set status='submitted' where id=$1", [B2]);
console.log(`budget-api-recharge：${n} 项断言全部通过`);
