// 年度预算第 03 步拆成「评定」「下达」两步（12-08，中心负责人定「拆成两步」）；12-09 下达再拆成 04 核算、05 申请、06 下达，执行、复盘顺延成 07、08
// （八步的新内容另见 test/budget-eight-steps.test.mjs）。只用虚构数据，只改页面，流程、权限、数据不动。核对：
// 一、八步：01 方案、02 申档、03 评定、04 核算、05 申请、06 下达、07 执行、08 复盘（设置不变）；名字一个词；
// 二、年度自动落在哪一步按 stage：declare 照原来 01/02/03，fixed → 04 核算，issued → 07 执行，closed → 08 复盘；
// 三、03 评定：评定中是评定表；评定完成后只读的结果摘要（立项/延续、各定什么档、不予通过、中心负责人确认），
//     「撤回评定完成」只给中心负责人、只在 fixed（原条件不变）；
// 四、04 核算：页首「各课题核算情况」，七种状态各一例（已核算、还没放、放了一部分、已放完待核算完成、没有明细、不予通过、本年度无预算）
//     和「下一步谁办」；核算的先后说明；定上限、核算表（放到项目·科目上，0309）也在这一步，登记学校下达不在这一步（在 06）；
// 五、中心助理只看 03；
// 六、站内链接与通知卡片：执行指向 07、复盘指向 08；手册、指南用新编号。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块（同 test/budget-year.test.mjs）：视图数据用下面的虚构数据代替 ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const ts = wreq('typescript');
const { renderToStaticMarkup } = wreq('react-dom/server');
const React = wreq('react');
const SRC = path.resolve('web/src');
let FIX = {}, BAR = {};
const apiMock = {
  useViews: (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v, f]]) => [k, (FIX[v] ?? []).filter((r) => !f?.year || String(r.year) === f.year)])), error: undefined, reload: () => {} }),
  rpc: () => Promise.resolve(null), subjectsOf: () => [], prefetch: () => {}, view: () => Promise.resolve([]), list: (v) => (Array.isArray(v) ? v : []),
  ApiError: class extends Error {}, personLabel: (x) => String(x ?? ''),
};
const cache = new Map();
function load(file) {
  if (file === path.join(SRC, 'api.ts')) return apiMock;
  if (/hooks\/use-mobile\.tsx?$/.test(file)) return { useIsMobile: () => false };   // 照电脑上的样子画
  if (/app\/Toolbar\.tsx$/.test(file)) return { useToolbar: (x) => { BAR = x; } };   // 主操作和年度在工具栏上，记下来一起看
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
const nav = load(path.join(SRC, 'nav.ts'));
const { FinBudget } = load(path.join(SRC, 'native/finance/Budget.tsx'));
const { yearAt, STEP_NAMES, issueState, issueNext, ISSUE_STATE } = load(path.join(SRC, 'pages/BudgetYear.tsx'));
const page = (me, year, step = '', query = '') => renderToStaticMarkup(React.createElement(FinBudget, { me, year: String(year), step, query }));

// ---------- 各角色的权限：取自数据库 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const user = async (name, role = 'member') => { const id = (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), A = await user('虚构助理');
await q("insert into rbac_grant (user_id, role_id, from_date) select $1, id, current_date - 1 from rbac_role where code = 'assistant'", [A]);
const ME = {};
for (const [k, id] of Object.entries({ 财务岗: F, 中心负责人: D, 中心助理: A })) {
  const [me] = await as(id, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
  ME[k] = { ...me, perms: [...me.perms], scoped: [...(me.scoped ?? [])] };
}

// ---------- 一、八步与名字 ----------
assert.deepEqual([...nav.BUDGET_STEPS], ['01', '02', '03', '04', '05', '06', '07', '08'], '八步编号'); n++;
assert.deepEqual(STEP_NAMES, { '01': '方案', '02': '申档', '03': '评定', '04': '核算', '05': '申请', '06': '下达', '07': '执行', '08': '复盘', settings: '设置' }, '八步和设置的名字'); n++;
for (const l of Object.values(STEP_NAMES)) { assert.ok(l.length <= 2 && !/与|管理/.test(l), `「${l}」一个词`); n++; }
assert.equal(nav.yearHref(2027, '04'), '#/budget-year/2027/04'); n++;
assert.equal(nav.budgetYearRoute('/review/2026'), '/budget-year/2026/08', '旧「年度决算」地址到 08 复盘'); n++;
const main = readFileSync('web/src/main.tsx', 'utf8');
const byRe = new RegExp(main.match(/const byR = route\.match\(\/(.+)\/\);/)[1]);
for (const s of ['01', '02', '03', '04', '05', '06', '07', '08', 'settings']) { assert.equal(`/budget-year/2027/${s}`.match(byRe)?.[2], s, `路由认得第 ${s} 步`); n++; }
assert.equal('/budget-year/2027/09'.match(byRe), null, '没有第 09 步'); n++;

// ---------- 虚构数据：2027 年度评定完成（fixed），16 个课题的各种情况 ----------
const id = (k) => `00000000-0000-0000-0000-${String(k).padStart(12, '0')}`;
const TA = id(901), TB = id(902), TV = id(903);
const year = (y, stage, extra = {}) => ({ year: y, due_date: '2026-11-15', stage, applied_on: null, granted_on: null, approved_at: null, approved_by_name: null, granted_amount: null, fixed_total: '1000000', issued_at: null, closed_at: null, ...extra });
const proj = (k, code, extra = {}) => ({ id: id(k), code, name: `虚构课题${code}`, kind: 'project', owner_id: null, owner_name: '虚构负责人', active: true, mine: false, layer: 'big', parent_id: null, labor_cap_ratio: null, proposed: false, ...extra });
const pick = (k, extra = {}) => ({ year: 2027, project_id: id(k), project_name: `虚构课题${k}`, owner_name: '虚构负责人', tier_id: TA, reason: null, picked_at: '2026-11-01', decided_tier_id: TA, decide_note: null, decided_at: '2026-11-20',
  total: '0', drafts: 0, violation: null, meeting_on: '2026-11-20', decided_by_name: '虚构助理', kind: 'new', rejected: false, units: 0, ...extra });
const cap = (k, amount) => ({ year: 2027, project_id: id(k), amount: String(amount), used: '0' });
const ti = (k, fixed, allocated, extra = {}) => ({ year: 2027, project_id: id(k), code: `C${k}`, name: `虚构课题${k}`, status: 'submitted', issued_at: null, issued_by_name: null, issue_note: null, fixed: String(fixed), allocated: String(allocated), can_issue: true, can_unissue: false, ...extra });
// 课题 1 已核算；2 还没放；3 放了一部分；4 已放完待核算完成；5 没有明细（已定档，草稿）；6 没有明细（公共课题，方案直接确定）；7 不予通过；8 本年度无预算（有课题、没档次没上限）
const BASE = {
  budget_year: [year(2027, 'fixed')],
  budget_plan: [{ year: 2027, published: true, plan_at: '2026-10-20', plan_by_name: '虚构中心负责人', total: '1000000', modules: null, tiers: '' }],
  budget_tier: [{ id: TA, year: 2027, name: '甲档', amount: '30000', slots: 9, labor_ratio: null, limits: [], sort: 1, picked: 5, decided: 4 },
    { id: TB, year: 2027, name: '乙档', amount: '10000', slots: 9, labor_ratio: null, limits: [], sort: 2, picked: 1, decided: 1 }],
  tier_pick: [pick(1, { meeting_on: '2026-11-19' }), pick(2, { kind: 'renew' }), pick(3, { decided_tier_id: TB, tier_id: TB }), pick(4), pick(5), pick(7, { decided_tier_id: null, rejected: true, decide_note: '虚构原因' })],
  budget_module: [{ id: 'm6', year: 2027, name: '虚构公共开支', code: 'C6', amount: '50000', note: null, project_id: id(6), used: '0', owner_name: null }],
  project: [proj(1, 'C1'), proj(2, 'C2'), proj(3, 'C3'), proj(4, 'C4'), proj(5, 'C5'), proj(6, 'C6', { kind: 'public', owner_name: null }), proj(7, 'C7'), proj(8, 'C8'),
    proj(9, 'U9', { layer: 'paper', parent_id: id(1) })],
  project_cap: [cap(1, 30000), cap(2, 30000), cap(3, 10000), cap(4, 30000), cap(5, 30000), cap(6, 50000)],
  project_budget: [1, 2, 3, 4].map((k) => ({ id: `pb${k}`, year: 2027, project_id: id(k), status: 'submitted', return_note: null, submitted_at: '2026-11-10', submitted_by_name: '虚构负责人', issued_at: k === 1 ? '2026-11-25' : null }))
    .concat([{ id: 'pb5', year: 2027, project_id: id(5), status: 'draft', return_note: null, submitted_at: null, submitted_by_name: null, issued_at: null }]),
  topic_issue: [ti(1, 30000, 30000, { issued_at: '2026-11-25', issued_by_name: '虚构财务', can_issue: false, can_unissue: true }), ti(2, 30000, 0), ti(3, 10000, 4000), ti(4, 20000, 20000), ti(5, 0, 0, { status: 'draft', can_issue: false })],
  budget_category: [{ id: TV, code: 'C1', name: '虚构科目', labor: false, sort: 1, active: true }],
};
FIX = BASE;
const plan = BASE.budget_plan[0];

// ---------- 二、按 stage 自动落步 ----------
const before = { ...plan }, picksOpen = [pick(1, { decided_tier_id: null, meeting_on: null })];
assert.equal(yearAt(year(2027, 'declare'), { ...before, published: false }, [], '2026-11-01'), 1, 'declare：方案未批准 → 01'); n++;
assert.equal(yearAt(year(2027, 'declare'), before, picksOpen, '2026-11-01'), 2, 'declare：申档中 → 02'); n++;
assert.equal(yearAt(year(2027, 'declare'), before, picksOpen, '2026-11-16'), 3, 'declare：截止后 → 03'); n++;
assert.equal(yearAt(year(2027, 'declare'), before, BASE.tier_pick, '2026-11-01'), 3, 'declare：已录入评定结果 → 03'); n++;
for (const [stage, at] of [['fixed', 4], ['issued', 7], ['closed', 8], ['summary', 2]]) { assert.equal(yearAt(year(2027, stage), plan, BASE.tier_pick, '2026-12-08'), at, `${stage} → 第 0${at} 步`); n++; }
// 步骤条（native/progress.tsx 的 StepStrip）：sel 正在看，on 当前这一步，done 已完成
const stageCls = (h, i) => { const m = h.match(new RegExp(`<a href="#/budget-year/\\d{4}/0${i}"([^>]*)>(.*?)</a>`)); return m ? [/aria-current="step"/.test(m[1]) && 'sel', />当前</.test(m[2]) && 'on', />已完成</.test(m[2]) && 'done'].filter(Boolean).join(' ') : ''; };
const sel = (h) => [1, 2, 3, 4, 5, 6, 7, 8].find((i) => /\bsel\b/.test(stageCls(h, i)));
const on = (h) => [1, 2, 3, 4, 5, 6, 7, 8].find((i) => /\bon\b/.test(stageCls(h, i)));
for (const [stage, at] of [['fixed', 4], ['issued', 7], ['closed', 8]]) {
  FIX = { ...BASE, budget_year: [year(2027, stage, stage === 'fixed' ? {} : { issued_at: '2026-12-01', closed_at: stage === 'closed' ? '2027-12-31' : null })] };
  const h = page(ME.财务岗, 2027);
  assert.equal(on(h), stage === 'closed' ? undefined : at, `${stage}：步骤条的当前一步（决算后八步都是已完成）`); n++;
  assert.equal(sel(h), at, `${stage}：不指定步时落在第 0${at} 步`); n++;
  for (let i = 1; i <= 8; i++) { assert.ok(h.includes(`href="#/budget-year/2027/0${i}"`), `${stage}：流程条第 0${i} 步可以点`); n++; }
  assert.ok(h.includes('aria-label="2027 年度预算八步"'), `${stage}：步骤条八步`); n++;
}
FIX = BASE;
assert.equal(sel(page(ME.财务岗, 2027, '', 'from=budget')), 4, '数据库通知「去核算」的 #/budget/<年度>：fixed 落在 04 核算'); n++;
assert.equal(sel(page(ME.中心负责人, 2027, '', 'from=caps')), 4, '#/caps 没有待批：04 核算（定上限）'); n++;

// ---------- 三、03 评定 ----------
// 评定完成后：只读摘要
for (const k of ['财务岗', '中心负责人', '中心助理']) {
  const h = page(ME[k], 2027, '03');
  assert.ok(h.includes('评定结果') && h.includes('评定完成'), `${k}：03 是评定结果`); n++;
  assert.ok(h.includes('5 个立项申请、1 个延续申请，共 6 个课题。'), `${k}：几个立项、延续`); n++;
  assert.ok(h.includes('定为「甲档」（30,000.00）4 个') && h.includes('定为「乙档」（10,000.00）1 个'), `${k}：各定什么档`); n++;
  assert.ok(h.includes('不予通过 1 个：虚构课题7'), `${k}：几个不予通过`); n++;
  assert.ok(!h.includes('联席会议'), `${k}：不再写联席会议日期`); n++;
  assert.ok(h.includes('中心负责人已确认评定完成') && h.includes('href="#/budget-year/2027/04"'), `${k}：谁确认评定完成，下一步到 04`); n++;
  for (const s of ['评定只评课题，由中心负责人决定', '>定档<', '>改为定档<', '>撤销<', '>评定完成，转入核算<', '各课题上限合计', '核算到经费卡', '各课题核算情况']) { assert.ok(!h.includes(s), `${k}：评定完成后 03 没有「${s}」`); n++; }
  assert.equal(h.includes('>撤回评定完成<'), k === '中心负责人', `${k}：撤回评定完成只有中心负责人有`); n++;
}
FIX = { ...BASE, budget_year: [year(2027, 'issued', { issued_at: '2026-12-01' })] };
assert.ok(!page(ME.中心负责人, 2027, '03').includes('>撤回评定完成<'), '年度已整体下达：没有撤回评定完成（原条件 stage = fixed）'); n++;
// 评定中：照旧是评定表，中心负责人有「评定完成，转入核算」
FIX = { ...BASE, budget_year: [year(2027, 'declare')], tier_pick: BASE.tier_pick.map((k) => ({ ...k, decided_tier_id: null, rejected: false, meeting_on: null })), project_cap: [], topic_issue: [] };
for (const k of ['中心负责人', '中心助理']) {
  const h = page(ME[k], 2027, '03');
  assert.ok(h.includes('评定只评课题，由中心负责人决定') && !h.includes('中心负责人已确认评定完成'), `${k}：评定中 03 是评定表`); n++;
  assert.equal(renderToStaticMarkup(React.createElement(React.Fragment, null, BAR.primary)).includes('>评定完成</button>'), k === '中心负责人', `${k}：确认评定完成只有中心负责人有`); n++;
  assert.equal(h.includes('>定档<'), k === '中心负责人', `${k}：定档只有中心负责人办`); n++;
}
const hd = page(ME.中心负责人, 2027, '04');
assert.ok(hd.includes('评定完成后在这里定上限、核算') && hd.includes('各课题上限合计') && !hd.includes('各课题核算情况'), '评定中：04 只提示，定上限照常'); n++;
FIX = BASE;

// ---------- 四、04 核算：各课题核算情况 ----------
const cases = [
  [{ issued: true, rejected: false, cap: 30000, fixed: 30000, allocated: 30000 }, 'issued', '已核算'],
  [{ issued: false, rejected: false, cap: 30000, fixed: 30000, allocated: 0 }, 'unalloc', '还没放'],
  [{ issued: false, rejected: false, cap: 10000, fixed: 10000, allocated: 4000 }, 'partial', '放了一部分'],
  [{ issued: false, rejected: false, cap: 30000, fixed: 20000, allocated: 20000 }, 'ready', '已放完待核算完成'],
  [{ issued: false, rejected: false, cap: 30000, fixed: 20000, allocated: 15000, rejectedOpen: 1 }, 'blocked', '有驳回'],   // 0311：核定数大于 0 的驳回行挡着
  [{ issued: false, rejected: false, cap: 30000, fixed: 0, allocated: 0 }, 'nodetail', '没有明细'],
  [{ issued: false, rejected: true, cap: 0, fixed: 0, allocated: 0 }, 'rejected', '不予通过'],
  [{ issued: false, rejected: false, cap: 0, fixed: 0, allocated: 0 }, 'none', '本年度无预算'],
];
for (const [r, st, nm] of cases) { assert.equal(issueState(r), st, `判定：${nm}`); n++; assert.equal(ISSUE_STATE[st][0], nm); n++; }
assert.equal(issueNext('unalloc', 'fixed', false), '财务岗把核定数逐行放到项目·科目上，放不下的驳回'); n++;
assert.equal(issueNext('partial', 'fixed', false), '财务岗把余下的核定数放到项目·科目上，放不下的驳回'); n++;
assert.equal(issueNext('blocked', 'fixed', false), '课题负责人调整驳回的行，财务岗审核通过后再放'); n++;
assert.equal(issueNext('ready', 'fixed', false), '各课题都放好后财务岗整年点「核算完成」'); n++;
assert.equal(issueNext('nodetail', 'fixed', false), '课题负责人在课题页「预算」一栏补填明细并提交，提交即核定', '没有明细（已定档）：负责人补交（special_budget_open）'); n++;
assert.equal(issueNext('nodetail', 'fixed', true), '财务岗补填明细并提交，提交即核定', '没有明细（公共课题）：财务岗补填'); n++;
assert.equal(issueNext('nodetail', 'issued', false), '学校已下达，不能再补交明细', '登记学校下达后不能再补交'); n++;
for (const st of ['issued', 'rejected', 'none']) { assert.equal(issueNext(st, 'fixed', false), '—'); n++; }
// 渲染出来的表：每个课题一行，七种状态各一例
const rowOf = (h, k) => h.match(new RegExp(`<tr id="p-${id(k)}" data-state="([a-z]+)">([\\s\\S]*?)</tr>`));
for (const who of ['财务岗', '中心负责人']) {
  const h = page(ME[who], 2027, '04');
  assert.ok(h.includes('各课题核算情况') && h.includes('8 个课题，1 个已核算，1 个已放完待核算完成，1 个放了一部分，1 个还没放，2 个没有明细，1 个不予通过，1 个本年度无预算'), `${who}：04 页首有各课题核算情况和各状态个数`); n++;
  for (const th of ['<th>档次</th>', '<th class="r">上限</th>', '<th class="r">核定数</th>', '<th class="r">已放</th>', '<th>状态</th>', '<th>下一步谁办</th>']) { assert.ok(h.includes(th), `${who}：表头有 ${th}`); n++; }
  for (const [k, st, must] of [
    [1, 'issued', ['已核算', '虚构财务 2026-11-25', '甲档']], [2, 'unalloc', ['还没放', '财务岗把核定数逐行放到项目·科目上，放不下的驳回', '30,000.00']],
    [3, 'partial', ['放了一部分', '4,000.00', '乙档', '财务岗把余下的核定数放到项目·科目上，放不下的驳回']], [4, 'ready', ['已放完待核算完成', '各课题都放好后财务岗整年点「核算完成」']],
    [5, 'nodetail', ['没有明细', '明细已填、未提交', '课题负责人在课题页「预算」一栏补填明细并提交']], [6, 'nodetail', ['没有明细', '方案直接确定', '50,000.00', '财务岗补填明细并提交']],
    [7, 'rejected', ['不予通过', '本年度没有预算']], [8, 'none', ['本年度无预算']],
  ]) {
    const m = rowOf(h, k);
    assert.ok(m, `${who}：课题 ${k} 有一行`); n++;
    assert.equal(m[1], st, `${who}：课题 ${k} 的状态`); n++;
    for (const s of must) { assert.ok(m[2].includes(s), `${who}：课题 ${k} 一行有「${s}」`); n++; }
  }
  assert.ok(!h.includes(`id="p-${id(9)}"`), `${who}：研究单元不单列`); n++;
  assert.ok(h.includes('核算的先后：财务岗把当年所有课题的核定数逐行放到项目·科目上') && h.includes('学校下达后在「') && h.includes('年度进入第 07 步执行'), `${who}：说明核算、报学校、学校下达的先后`); n++;
  assert.ok(h.indexOf('id="issue-status"') < h.indexOf('各课题上限合计') && h.indexOf('各课题上限合计') < h.indexOf('id="issue"'), `${who}：04 依次是核算情况、定上限、核算到经费卡`); n++;
  assert.ok(h.includes('各课题核算') && !/<button[^>]*>核算完成</.test(h), `${who}：各课题核算情况在 04，核算完成整年办（在工具栏）`); n++;
  assert.ok(!h.includes('>登记学校已下达<') && !h.includes('>年度整体下达<') && !h.includes('id="school-issue"'), `${who}：年度一级的下达不在 04（在 06）`); n++;
  assert.equal(h.includes('>设定上限<') || h.includes('>修改上限<'), who === '中心负责人', `${who}：定上限只有中心负责人能办`); n++;
}
FIX = { ...BASE, budget_year: [year(2027, 'issued', { issued_at: '2026-12-01' })] };
assert.ok(rowOf(page(ME.财务岗, 2027, '04'), 5)[2].includes('学校已下达，不能再补交明细'), '登记学校下达后：没有明细的写清不能再补交'); n++;
FIX = BASE;
// 07 执行、08 复盘还是原来的内容
assert.ok(page(ME.财务岗, 2027, '07').includes('待审批的预算调剂'), '07 是执行'); n++;
assert.ok(page(ME.财务岗, 2027, '08').includes('2027 年度预算学校尚未下达'), '08 是复盘（学校未下达只提示）'); n++;
// #256：06 只列 04 有放法的项目，提示别的项目到哪里开卡、全部经费卡在哪里
{ const h6 = page(ME.财务岗, 2027, '06');
  assert.ok(h6.includes('id="school-cards-hint"') && h6.includes('<a href="#/funds">项目 › 项目</a>') && h6.includes('<a href="#/funds/cards">项目 › 经费卡</a>') && h6.includes('「开经费卡」'), '06 下达：提示到项目页开卡、到经费卡一栏看全部卡'); n++; }

// ---------- 五、中心助理只看 03 ----------
for (const step of ['', '01', '02', '04', '05', '06', '07', '08', 'settings']) {
  const h = page(ME.中心助理, 2027, step);
  assert.ok(h.includes('中心负责人已确认评定完成') && h.includes('第 03 步 · 评定'), `中心助理（step=${step || '无'}）：只看 03`); n++;
  for (const s of ['各课题核算情况', '各课题上限合计', '核算到经费卡', '按项目报学校', '登记学校已下达', '待审批的预算调剂', '测算依据', '启动新年度预算', '>撤回评定完成<']) { assert.ok(!h.includes(s), `中心助理（step=${step || '无'}）：没有「${s}」`); n++; }
}

// ---------- 六、站内链接与通知卡片 ----------
// web/src 里所有带步号的 yearHref：执行指向 07、复盘指向 08，评定 03、核算 04、申请 05、下达 06
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []);
const hrefs = walk('web/src').flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/yearHref\(([^()]*(?:\([^()]*\))?[^()]*)\)/g)].map((m) => [path.basename(f), m[1].replace(/\s+/g, ' ')]))
  .filter(([, a]) => /'0[1-8]'/.test(a)).map(([f, a]) => `${f}: ${a}`).sort();
assert.deepEqual(hrefs, [
  "Apply.tsx: year, '01'",
  "ApplyPage.tsx: y!.year, '01'",   // 立项页的原生版（native/apply）与 Apply.tsx 同一条
  "Budget.tsx: v, step === 'settings' ? 'settings' : evalOnly ? '03' : ''",   // 改版后的预算页（native/finance）切年度：中心助理只到 03
  "Budget.tsx: year, '01'",
  "Budget.tsx: year, '04'",                                       // 已核算完成的撤回核算在 04
  "Budget.tsx: year, '08'",                                       // reviewHref：年度决算在 08
  "BudgetYear.tsx: year, '01'",
  "BudgetYear.tsx: year, '03'",
  "BudgetYear.tsx: year, '03'",                                   // 05 申请、06 下达在评定中只提示先办 03
  "BudgetYear.tsx: year, '03'",
  "BudgetYear.tsx: year, '05'",                                   // 04 核算的说明指向 05 申请、06 下达
  "BudgetYear.tsx: year, '06'",
  "DecidePage.tsx: x.ref_year, '03'",                              // 决定页（native/decide）：改定其他档次去 03 评定
  "Issue.tsx: year, '04'",                                        // 06 下达：还有行没放到经费卡的，先回 04 核算
  "Overview.tsx: fy, '07'",                                       // 总览「年度核定 · 已用」进 07 执行
  "Plan.tsx: year, '04'",
  "Project.tsx: year, run ? '07' : y.stage === 'declare' ? '02' : '04', `p=${r.id}`",
  "Review.tsx: n.year, '08'",                                     // 复盘的年度切换在 08
  "nav.ts: year, '03'",                                           // 中心助理的旧 #/plan 到 03 评定
  "panes.tsx: year, run ? '07' : y.stage === 'declare' ? '02' : '04', `p=${r.id}`",   // 课题页的原生版（native/topic/panes.tsx）与 Project.tsx 同一条
], 'web/src 里带步号的年度预算链接都用新编号'); n++;
// 首页待办在库里算（0342 todo_t1_home 等 todo_src_* → my_todo_all → api.my_todo），首页不再拼年度预算链接。
// 用库里的虚构数据把会出年度预算待办的情形都摆出来，看各人待办里带步号的链接：提高上限、调剂审批在 07 执行，待核算、驳回行调整在 04 核算，申报进度在 02 申档
{
  const TO = await user('虚构课题负责人');
  const [{ id: P1 }] = await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-S1','虚构课题甲',$1,'big',true,false,'project') returning id", [TO]);
  const [{ id: P2 }] = await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-S2','虚构课题乙',$1,'big',true,false,'project') returning id", [TO]);
  const [{ id: cat }] = await q('select id from budget_category order by id limit 1');
  const line = async (b, purpose, extra = {}) => (await q(`insert into project_budget_line(budget_id, category_id, purpose, applied, fixed${extra.rejected ? ', rejected_at, reject_note' : ''}) values ($1, $2, $3, 100000, 100000${extra.rejected ? ", now(), '虚构驳回'" : ''}) returning id`, [b, cat, purpose]))[0].id;
  // 2031 执行中：提高上限、调剂待审批
  await q("insert into budget_year(year, due_date, stage, issued_at) values (2031, '2031-01-15', 'issued', '2031-03-01')");
  const [{ id: b31 }] = await q("insert into project_budget(year, project_id, status, submitted_at, issued_at) values (2031, $1, 'submitted', '2031-01-10', '2031-02-01') returning id", [P1]);
  const l1 = await line(b31, '虚构用途一'), l2 = await line(b31, '虚构用途二');
  await q("insert into cap_request(year, project_id, amount, reason, status, requested_by) values (2031, $1, 300000, '虚构理由', 'pending', $2)", [P1, TO]);
  await q("insert into budget_shift(year, project_id, from_line, to_line, amount, note, status, requested_by) values (2031, $1, $2, $3, 50000, '虚构说明', 'pending', $4)", [P1, l1, l2, TO]);
  // 2032 评定完成：一个课题已提交未核算，一个课题有被驳回的行、调整待审
  await q("insert into budget_year(year, due_date, stage) values (2032, '2032-01-15', 'fixed')");
  await q("insert into project_budget(year, project_id, status, submitted_at) values (2032, $1, 'submitted', '2032-01-10')", [P1]);
  const [{ id: b32 }] = await q("insert into project_budget(year, project_id, status, submitted_at, issued_at) values (2032, $1, 'submitted', '2032-01-10', '2032-01-20') returning id", [P2]);
  const lr = await line(b32, '虚构被驳回的行', { rejected: true });
  await q("insert into budget_line_adjust(line_id, category_id, purpose, note, status, submitted_by) values ($1, $2, '虚构调整', '虚构理由', 'pending', $3)", [lr, cat, TO]);
  // 2033 申报中
  await q("insert into budget_year(year, due_date, stage) values (2033, '2033-01-15', 'declare')");
  const steps = async (who) => (await as(who, () => q("select kind, substring(link from '^#/budget-year/\\d{4}/(\\d\\d)') step from api.my_todo where link ~ '^#/budget-year/\\d{4}/\\d\\d' order by kind, link"))).map((r) => `${r.kind}: ${r.step}`);
  assert.deepEqual(await steps(F), ['budget_issue_wait: 04', 'budget_progress: 02', 'line_adjust: 04'], '财务岗的待办：待核算、驳回行调整进 04 核算，申报进度进 02 申档'); n++;
  assert.deepEqual(await steps(D), ['budget_issue_wait: 04', 'budget_shift: 07', 'cap_request: 07', 'line_adjust: 04'], '中心负责人的待办：提高上限、调剂审批进 07 执行，待核算、驳回行调整进 04 核算'); n++;
  assert.deepEqual(await steps(TO), [], '课题负责人的待办不进年度预算（进课题页「预算」一栏）'); n++;
}
const home = readFileSync('web/src/pages/Home.tsx', 'utf8');
assert.ok(home.includes("href: budgetHref(y?.year, '04'), on: at === 3") && home.includes("href: budgetHref(y?.year, '08'), on: at === 5"), '财务纵览：核定下达到 04，年度决算到 08'); n++;
assert.ok(!/budgetHref\([^)]*'0[567]'\)/.test(home), '财务纵览不再把 05、06 当复盘'); n++;
assert.ok(readFileSync('web/src/nav.ts', 'utf8').includes("review: '08'"), '旧 #/review 到 08'); n++;
// 通知卡片
const worker = readFileSync('worker/src/index.ts', 'utf8');
const rules = worker.slice(worker.indexOf('const NOTICE_RULES'), worker.indexOf('\n];', worker.indexOf('const NOTICE_RULES')));
const byYear = [...rules.matchAll(/\[(\/[^\n]*?\/), '([^']*)', '\/budget-year\/\{year\}\/(\d\d)'\]/g)].map((m) => [m[1], m[3]]);
assert.deepEqual(byYear, [['/定档待处理/', '03'], ['/评定完成，转入(核算|下达)/', '04']], '通知卡片里指向年度预算的只有定档待处理（03）和评定完成转入核算（04）'); n++;
assert.ok(!/budget-year[^'\n]*\/0[5-8]/.test(worker), 'Worker 里没有指向 05–08 的链接（执行、复盘的通知去课题页）'); n++;
// 手册、指南：新编号；seminar-host.md 不在此列
const manuals = readdirSync('docs/manual').filter((f) => f.endsWith('.md') && f !== 'seminar-host.md');
for (const f of manuals) {
  const s = readFileSync(`docs/manual/${f}`, 'utf8');
  assert.ok(!/「04 执行」|「05 复盘」|「05 执行」|「06 复盘」|「04 下达」|一页五步|下面五步|一页六步|下面六步/.test(s), `docs/manual/${f} 用新编号`); n++;
}
const guide = readFileSync('web/src/guide.tsx', 'utf8');
assert.ok(guide.includes("t('年度预算：一页八步')") && guide.includes("t('04 核算：") && guide.includes("t('05 申请：") && guide.includes("t('06 下达：") && guide.includes("t('07 执行：") && guide.includes("t('08 复盘：") && !guide.includes('一页六步'), '使用指南写八步'); n++;
for (const s of [readFileSync('docs/manual/finance.md', 'utf8'), readFileSync('docs/manual/director.md', 'utf8')]) { assert.ok(s.includes('04 核算') && s.includes('06 下达') && s.includes('07 执行') && s.includes('08 复盘'), '财务岗、中心负责人手册写 04 核算、06 下达、07 执行、08 复盘'); n++; }
// 英文词典
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['核算', '下达', '各课题核算情况', '还没放', '放了一部分', '已放完待核算完成', '没有明细', '本年度无预算', '下一步谁办', '登记学校已下达', '八步：方案 › 申档 › 评定 › 核算 › 申请 › 下达 › 执行 › 复盘']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }

console.log(`budget-issue-step：${n} 项断言全部通过`);
