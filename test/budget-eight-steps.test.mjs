// 年度预算由六步改成八步、预算行季度按中心季度（中心负责人 2026-12-09 定；web/src/pages/BudgetYear.tsx、Issue.tsx、base.ts，migration 0308）。只用虚构数据。核对：
// 一、八步：01 方案、02 申档、03 评定、04 核算、05 申请、06 下达、07 执行、08 复盘；名字一个词；
// 二、按 stage 自动落步：declare 照原来 01/02/03，fixed → 04 核算，issued → 07 执行，closed → 08 复盘；
// 三、04 核算：按课题「核算完成」「撤回核算」（函数照旧 issue_topic / unissue_topic），状态叫已核算、已分完待核算完成，说明里写清核算完成即可提支出申请、
//     放不到项目·科目的驳回给课题负责人；没有年度一级的下达；
// 四、05 申请：按项目（0309 起按 budget_allocation.fund_project_id）、科目合计已放的预算，只读；
// 五、06 下达：「登记学校已下达」在这一步，调的是 advance_budget_year('issue')；行没放完不能点；登记后只写登记日期；
// 六、通知卡片：评定完成转入核算（旧消息转入下达）到第 04 步，标题「年度核算」；核算完成的通知到课题页；
// 七、预算行季度：页面上写「第1季度（11–1月）」等；2026 年度及以前照自然季度；
// 八、数据库（0308）：日期 2026-11-15 属 2027 年度第 1 季度，2027-10-31 属 2027 年度第 4 季度，2027-11-01 属 2028 年度第 1 季度；
//     年度预算在当年度可用（line_live）、经费卡有效期、决算、资源申领月份按中心年度；成员看得到的话改成核算。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块（同 test/budget-issue-step.test.mjs）：视图数据用下面的虚构数据代替 ----------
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
const ui = load(path.join(SRC, 'base.ts'));
const { FinBudget } = load(path.join(SRC, 'native/finance/Budget.tsx'));
const { yearAt, STEP_NAMES, ISSUE_STATE, issueNext } = load(path.join(SRC, 'pages/BudgetYear.tsx'));
const { Review } = load(path.join(SRC, 'pages/Review.tsx'));
const page = (me, year, step = '', query = '') => renderToStaticMarkup(React.createElement(FinBudget, { me, year: String(year), step, query }));

// ---------- 数据库：全部迁移；各角色的权限取自数据库 ----------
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
for (const l of Object.values(STEP_NAMES)) { assert.ok(l.length <= 2 && !/与|管理|请假|缺席|补看/.test(l), `「${l}」一个词`); n++; }
const main = readFileSync('web/src/main.tsx', 'utf8');
const byRe = new RegExp(main.match(/const byR = route\.match\(\/(.+)\/\);/)[1]);
for (const s of ['04', '05', '06', '07', '08']) { assert.equal(`/budget-year/2027/${s}`.match(byRe)?.[2], s, `路由认得第 ${s} 步`); n++; }
assert.equal('/budget-year/2027/09'.match(byRe), null, '没有第 09 步'); n++;
assert.equal(nav.budgetYearRoute('/review/2027'), '/budget-year/2027/08', '旧「年度决算」到 08 复盘'); n++;
// 本次改到的文件里不出现不用的词
for (const f of ['web/src/pages/BudgetYear.tsx', 'web/src/pages/Issue.tsx', 'web/src/base.ts', 'supabase/migrations/0308_budget_eight_steps.sql']) { assert.ok(!/请假|缺席|补看/.test(readFileSync(f, 'utf8')), `${f} 不用请假、缺席、补看`); n++; }

// ---------- 虚构数据：2027 年度评定完成（fixed） ----------
const id = (k) => `00000000-0000-0000-0000-${String(k).padStart(12, '0')}`;
const TA = id(901), FP1 = id(801), FP2 = id(802), K1 = id(811), K2 = id(812), K3 = id(813), CAT = id(903);
const year = (y, stage, extra = {}) => ({ year: y, due_date: '2026-11-15', stage, applied_on: null, granted_on: null, approved_at: null, approved_by_name: null, granted_amount: null, fixed_total: '1000000', issued_at: null, closed_at: null, ...extra });
const proj = (k, code, extra = {}) => ({ id: id(k), code, name: `虚构课题${code}`, kind: 'project', owner_id: null, owner_name: '虚构负责人', active: true, mine: false, layer: 'big', parent_id: null, labor_cap_ratio: null, proposed: false, ...extra });
const pick = (k, extra = {}) => ({ year: 2027, project_id: id(k), project_name: `虚构课题${k}`, owner_name: '虚构负责人', tier_id: TA, reason: null, picked_at: '2026-11-01', decided_tier_id: TA, decide_note: null, decided_at: '2026-11-20',
  total: '0', drafts: 0, violation: null, meeting_on: '2026-11-20', decided_by_name: '虚构助理', kind: 'new', rejected: false, units: 0, ...extra });
const ti = (k, fixed, allocated, extra = {}) => ({ year: 2027, project_id: id(k), code: `C${k}`, name: `虚构课题C${k}`, status: 'submitted', issued_at: null, issued_by_name: null, issue_note: null, fixed: String(fixed), allocated: String(allocated), can_issue: true, can_unissue: false, ...extra });
const line = (k, p, fixed, allocated, extra = {}) => ({ id: id(k), year: 2027, project_id: id(p), category_id: CAT, purpose: `虚构用途${k}`, q1: '0', q2: '0', q3: '0', q4: '0', fixed: String(fixed), allocated: String(allocated), used: '0', actual: '0', pending: '0', a1: '0', a2: '0', a3: '0', a4: '0', ...extra });
const card = (cid, no, fp, extra = {}) => ({ card_id: cid, card_no: no, name: `虚构经费卡${no}`, status: 'active', start_date: '2026-11-01', cutoff_date: '2027-12-31', settle_date: null, end_rule: 'carry', avail: '500000', project_id: fp, year: 2027, priority: null, template_id: id(990), ...extra });
// 0309：05 申请按 budget_alloc.fund_project_id 分组（核算时不挂卡；这里的几份已挂了卡，卡名照列）
const FP_OF = { [K1]: [FP1, '虚构项目甲'], [K2]: [FP1, '虚构项目甲'], [K3]: [FP2, '虚构项目乙'] };
const alloc = (k, lineK, p, cid, no, subject, amount) => ({ id: id(k), line_id: id(lineK), year: 2027, project_id: id(p), card_id: cid, card_no: no, card_name: `虚构经费卡${no}`, end_rule: 'carry', card_end: '2027-12-31', subject_id: id(subject === '设备费' ? 950 : 951), subject_name: subject, amount: String(amount), used: '0', actual: '0', fund_project_id: FP_OF[cid][0], fund_project_name: FP_OF[cid][1] });
const BASE = {
  budget_year: [year(2027, 'fixed')],
  budget_plan: [{ year: 2027, published: true, plan_at: '2026-10-20', plan_by_name: '虚构中心负责人', total: '1000000', modules: null, tiers: '' }],
  budget_tier: [{ id: TA, year: 2027, name: '甲档', amount: '30000', slots: 9, labor_ratio: null, limits: [], sort: 1, picked: 2, decided: 2 }],
  tier_pick: [pick(1), pick(2)],
  project: [proj(1, 'C1'), proj(2, 'C2')],
  project_cap: [{ year: 2027, project_id: id(1), amount: '30000', used: '0' }, { year: 2027, project_id: id(2), amount: '30000', used: '0' }],
  project_budget: [1, 2].map((k) => ({ id: `pb${k}`, year: 2027, project_id: id(k), status: 'submitted', return_note: null, submitted_at: '2026-11-10', submitted_by_name: '虚构负责人', issued_at: k === 1 ? '2026-11-25' : null })),
  // 课题 1 已核算完成（可撤回）；课题 2 已分完、待核算完成
  topic_issue: [ti(1, 30000, 30000, { issued_at: '2026-11-25', issued_by_name: '虚构财务', can_issue: false, can_unissue: true }), ti(2, 20000, 20000)],
  line_exec: [line(1, 1, 30000, 30000), line(2, 2, 20000, 20000)],
  budget_category: [{ id: CAT, code: 'C1', name: '虚构科目', labor: false, sort: 1, active: true }],
  fund_project: [{ id: FP1, name: '虚构项目甲' }, { id: FP2, name: '虚构项目乙' }],
  card: [card(K1, 'K1', FP1), card(K2, 'K2', FP1), card(K3, 'K3', FP2)],
  // 课题 1：项目甲的两张卡上设备费 12000 + 8000、劳务费 10000；课题 2：项目乙一张卡设备费 20000；还有一条 2026 年度的不算
  budget_alloc: [alloc(21, 1, 1, K1, 'K1', '设备费', 12000), alloc(22, 1, 1, K2, 'K2', '设备费', 8000), alloc(23, 1, 1, K1, 'K1', '劳务费', 10000), alloc(24, 2, 2, K3, 'K3', '设备费', 20000),
    { ...alloc(25, 9, 1, K1, 'K1', '设备费', 99999), year: 2026 }],
};
FIX = BASE;

// ---------- 二、按 stage 自动落步 ----------
const plan = BASE.budget_plan[0];
for (const [stage, at] of [['fixed', 4], ['issued', 7], ['closed', 8], ['summary', 2]]) { assert.equal(yearAt(year(2027, stage), plan, BASE.tier_pick, '2026-12-09'), at, `${stage} → 第 0${at} 步`); n++; }
assert.equal(yearAt(year(2027, 'declare'), { ...plan, published: false }, [], '2026-11-01'), 1, 'declare：方案未批准 → 01（照原来）'); n++;
// 步骤条（native/progress.tsx 的 StepStrip）：sel 正在看，on 当前这一步，done 已完成
const stageCls = (h, i) => { const m = h.match(new RegExp(`<a href="#/budget-year/\\d{4}/0${i}"([^>]*)>(.*?)</a>`)); return m ? [/aria-current="step"/.test(m[1]) && 'sel', />当前</.test(m[2]) && 'on', />已完成</.test(m[2]) && 'done'].filter(Boolean).join(' ') : ''; };
const sel = (h) => [1, 2, 3, 4, 5, 6, 7, 8].find((i) => /\bsel\b/.test(stageCls(h, i)));
for (const [stage, at] of [['fixed', 4], ['issued', 7], ['closed', 8]]) {
  FIX = { ...BASE, budget_year: [year(2027, stage, stage === 'fixed' ? {} : { issued_at: '2026-12-20', closed_at: stage === 'closed' ? '2027-11-20' : null })] };
  const h = page(ME.财务岗, 2027);
  assert.equal(sel(h), at, `${stage}：不指定步时落在第 0${at} 步`); n++;
  assert.ok(h.includes('aria-label="2027 年度预算八步"'), `${stage}：步骤条八步`); n++;
  for (const nm of ['核算', '申请', '下达', '执行', '复盘']) { assert.ok(new RegExp(`<b [^>]*>${nm}</b>`).test(h), `${stage}：流程条有「${nm}」`); n++; }
}
FIX = { ...BASE, budget_year: [year(2027, 'issued', { issued_at: '2026-12-20' })], cap_request: [{ id: 'c1', year: 2027, project_id: id(1), project_name: '虚构课题C1', status: 'pending', amount: '40000', cap: '30000' }] };
assert.equal(sel(page(ME.中心负责人, 2027, '', 'from=caps')), 7, '#/caps 有提高上限待批：07 执行'); n++;
FIX = BASE;
assert.equal(sel(page(ME.财务岗, 2027, '', 'from=budget')), 4, '#/budget（通知「去核算」）：fixed 落在 04 核算'); n++;

// ---------- 三、04 核算 ----------
assert.equal(ISSUE_STATE.issued[0], '已核算'); n++;
assert.equal(ISSUE_STATE.ready[0], '已放完待核算完成'); n++;
assert.equal(ISSUE_STATE.unalloc[0], '还没放', '0309：核算放到项目·科目上，不再叫待分经费卡'); n++;
assert.equal(issueNext('ready', 'fixed', false), '各课题都放好后财务岗整年点「核算完成」'); n++;
for (const who of ['财务岗', '中心负责人']) {
  const h = page(ME[who], 2027, '04');
  assert.ok(h.includes('整年一轮定完，各课题一起开始支出') && h.includes('放不下的驳回给课题负责人'), `${who}：04 的说明写清核算完成即可提支出申请、放不下的驳回`); n++;
  assert.ok(h.includes('各课题核算情况') && h.includes('1 个已核算') && h.includes('1 个已放完待核算完成'), `${who}：04 页首各课题核算情况`); n++;
  assert.ok(h.includes('各课题核算') && !/<button[^>]*>(核算完成|撤回核算)</.test(h), `${who}：0640 整年核算，正文不再有按课题的「核算完成」「撤回核算」按钮`); n++;
  for (const s of ['审核下达', '审核通过并下达', '撤销下达', '年度整体下达', '>登记学校已下达<', 'id="school-issue"', '按项目报学校']) { assert.ok(!h.includes(s), `${who}：04 没有「${s}」`); n++; }
}
const issueSrc = readFileSync('web/src/pages/Issue.tsx', 'utf8');
assert.ok(!issueSrc.includes("rpc('issue_topic'") && !issueSrc.includes("rpc('unissue_topic'"), '0640：正文不再按课题调 issue_topic、unissue_topic（整年核算在工具栏）'); n++;

// ---------- 四、05 申请：按项目报学校 ----------
for (const who of ['财务岗', '中心负责人']) {
  const h = page(ME[who], 2027, '05');
  assert.equal(sel(h), 5, `${who}：看的是 05`); n++;
  assert.ok(h.includes('按项目报学校') && h.includes('财务岗按各项目的科目合计到学校系统填预算；学校下达后在 06 登记。'), `${who}：05 有按项目报学校和说明`); n++;
  const rowsOf = (fp) => [...h.matchAll(new RegExp(`<tr data-fund="${fp}">([\\s\\S]*?)</tr>`, 'g'))].map((m) => m[1]);
  const a = rowsOf(FP1), b = rowsOf(FP2);
  assert.equal(a.length, 2, `${who}：项目甲两个科目`); n++;
  assert.ok(a[0].includes('虚构项目甲') && a.some((r) => r.includes('设备费') && r.includes('20,000.00') && r.includes('虚构经费卡K1、虚构经费卡K2')), `${who}：项目甲设备费两张卡合计 20000`); n++;
  assert.ok(a.some((r) => r.includes('劳务费') && r.includes('10,000.00')), `${who}：项目甲劳务费 10000`); n++;
  assert.ok(b.length === 1 && b[0].includes('虚构项目乙') && b[0].includes('20,000.00'), `${who}：项目乙设备费 20000`); n++;
  assert.ok(/合计<\/th><td><\/td><td><\/td><td class="r">50,000\.00</.test(h), `${who}：合计 50000，不算别的年度`); n++;
  assert.ok(!h.includes('>登记学校已下达<') && !h.includes('>核算完成<'), `${who}：05 只读`); n++;
}
FIX = { ...BASE, budget_year: [year(2027, 'declare')] };
assert.ok(page(ME.财务岗, 2027, '05').includes('评定完成、各课题核算后，在这里按项目合计报学校'), '评定中：05 只提示'); n++;
FIX = BASE;

// ---------- 五、06 下达：登记学校已下达 ----------
for (const who of ['财务岗', '中心负责人']) {
  const h = page(ME[who], 2027, '06');
  assert.ok(h.includes('id="school-issue"') && h.includes('学校下达'), `${who}：06 是学校下达`); n++;
  const btn = h.match(/<button[^>]*>登记学校已下达<\/button>/)?.[0];
  assert.ok(btn && !/ disabled=/.test(btn), `${who}：各行都放到经费卡后可以登记学校已下达`); n++;
  for (const s of ['各课题核算情况', 'id="issue-status"', 'id="issue"', '各预算行分配情况', '>核算完成<', '年度整体下达', '审核下达']) { assert.ok(!h.includes(s), `${who}：06 没有「${s}」`); n++; }
}
FIX = { ...BASE, line_exec: [line(1, 1, 30000, 30000), line(2, 2, 20000, 5000)] };
{ const h = page(ME.财务岗, 2027, '06');
  assert.ok(/<button[^>]*disabled[^>]*>登记学校已下达<\/button>/.test(h) && h.includes('尚有 1 行未放到项目·科目上') && h.includes('href="#/budget-year/2027/04"'), '还有行没放到项目·科目上：不能登记，提示回 04'); n++; }
FIX = { ...BASE, budget_year: [year(2027, 'issued', { issued_at: '2026-12-20T08:00:00Z' })] };
{ const h = page(ME.财务岗, 2027, '06');
  assert.ok(h.includes('2026-12-20 登记学校已下达，年度在执行中') && !h.includes('>登记学校已下达<'), '已登记：只写登记日期，没有按钮'); n++; }
FIX = { ...BASE, budget_year: [year(2027, 'declare')] };
assert.ok(page(ME.财务岗, 2027, '06').includes('学校下达了在这里登记'), '评定中：06 只提示'); n++;
FIX = BASE;
// 按钮调的是 advance_budget_year('issue')，确认的话写清登记后开放什么
const school = issueSrc.slice(issueSrc.indexOf('const school = ('), issueSrc.indexOf("if (part === 'school')"));
assert.ok(school.includes("run: () => go('issue')") && school.includes("t('登记学校已下达')"), '06 的按钮调 advance_budget_year(issue)'); n++;
assert.ok(school.includes('登记后年度进入执行：调剂、调整核定数、复盘开放；没有明细的课题不能再提交明细。'), '确认的话：调剂、调整核定数、复盘开放，没有明细的不能再提交'); n++;
assert.ok(/const go = \(action: string\) => rpc\('advance_budget_year', \{ year, action/.test(issueSrc), 'go 调 advance_budget_year'); n++;
// 07 执行、08 复盘照旧
assert.ok(page(ME.财务岗, 2027, '07').includes('待审批的预算调剂'), '07 是执行'); n++;
assert.ok(page(ME.财务岗, 2027, '08').includes('2027 年度预算学校尚未下达'), '08 是复盘'); n++;
// 中心助理只看 03
for (const step of ['04', '05', '06']) { const h = page(ME.中心助理, 2027, step); assert.ok(!h.includes('按项目报学校') && !h.includes('>登记学校已下达<') && !h.includes('各课题核算情况'), `中心助理（${step}）：只看 03`); n++; }

// ---------- 六、通知卡片 ----------
const worker = readFileSync('worker/src/index.ts', 'utf8');
const rulesSrc = worker.slice(worker.indexOf('const NOTICE_RULES'), worker.indexOf('\n];', worker.indexOf('const NOTICE_RULES')) + 3).replace(/^const NOTICE_RULES: \[RegExp, string, string\]\[\] =/, 'return');
const RULES = new Function(rulesSrc)();
const ruleHref = new Function(`return ${worker.match(/export const ruleHref = (\(path: string, text: string\) => \{[^\n]+\});/)[1].replace('(path: string, text: string)', '(path, text)')}`)();
const ruleOf = (text) => RULES.find(([re]) => re.test(text));
for (const [text, label, to] of [
  ['2027 年度评定完成，转入核算', '年度核算', '/budget-year/2027/04'],
  ['2027 年度评定完成，转入下达', '年度核算', '/budget-year/2027/04'],
  ['2027 年度定档待处理：3 个课题', '年度评定', '/budget-year/2027/03'],
  ['课题「虚构课题甲」2027 年度预算已由财务岗核算完成，课题及其研究单元现在可以提交支出申请', '年度预算', '/topic/mine/budget/2027'],
]) { const r = ruleOf(text); assert.ok(r && r[1] === label && ruleHref(r[2], text) === to, `通知「${text}」→ ${label} ${to}`); n++; }
assert.ok(!/budget-year[^'\n]*\/0[5-8]/.test(worker), 'Worker 里没有指向 05–08 的链接'); n++;

// ---------- 七、预算行季度 ----------
assert.deepEqual(ui.lineQN(2027), ['第1季度（11–1月）', '第2季度（2–4月）', '第3季度（5–7月）', '第4季度（8–10月）'], '2027 年度起按中心季度'); n++;
assert.deepEqual(ui.lineQN(2026), ['第1季度（1–3月）', '第2季度（4–6月）', '第3季度（7–9月）', '第4季度（10–12月）'], '2026 年度照自然季度'); n++;
assert.equal(ui.budgetYearStart(2027), '2026-11-01'); n++;
assert.equal(ui.budgetYearEnd(2027), '2027-10-31'); n++;
for (const [d, y, qq] of [['2026-10-31', 2027, 0], ['2026-11-15', 2027, 1], ['2027-01-31', 2027, 1], ['2027-02-01', 2027, 2], ['2027-07-31', 2027, 3], ['2027-10-31', 2027, 4], ['2027-11-01', 2028, 1], ['2026-11-15', 2026, 4]]) {
  assert.equal(ui.lineQNow(y, d), qq, `${d} 在 ${y} 年度第 ${qq} 季度`); n++;
}
// 页面上：复盘（课题页、年度预算 08 用的）各预算行的季度表头带月份
FIX = { ...BASE, budget_year: [year(2027, 'issued', { issued_at: '2026-12-20' }), year(2026, 'issued', { issued_at: '2026-03-01' })], line_exec: [...BASE.line_exec, { ...line(3, 1, 10000, 10000), year: 2026 }] };
const rv = (y) => renderToStaticMarkup(React.createElement(Review, { me: ME.财务岗, start: String(y), only: id(1) }));
{ const h = rv(2027); for (const m of ['11–1月', '2–4月', '5–7月', '8–10月']) { assert.ok(h.includes(`>${m}<`), `2027 复盘表头有「${m}」`); n++; } assert.ok(!h.includes('>1–3月<'), '2027 不再写 1–3 月'); n++; }
assert.ok(rv(2026).includes('>1–3月<'), '2026 年度照自然季度'); n++;
FIX = BASE;
// 源码里不再有写死的自然季度
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (e.name === 'hr' ? [] : walk(`${d}/${e.name}`)) : /\.tsx?$/.test(e.name) && e.name !== 'i18n-en.ts' ? [`${d}/${e.name}`] : []);
for (const f of walk('web/src')) { const s = readFileSync(f, 'utf8'); assert.ok(!/t\('1–3 月'\)|t\('10–12 月'\)|批复前（1–3 月）/.test(s), `${f} 不再写死自然季度`); n++; }
const budgetSrc = readFileSync('web/src/pages/Budget.tsx', 'utf8');
assert.ok(budgetSrc.includes('const QN = lineQN(year);') && readFileSync('web/src/pages/Review.tsx', 'utf8').includes('QN = lineQM(year)'), '预算编制、复盘按年度取季度名'); n++;
assert.ok(!issueSrc.includes("rpc('allocate_line'") && !issueSrc.includes("rpc('suggest_allocation'"), '0309：第 04 步不再逐行分到经费卡（对话框撤掉），改用核算表'); n++;
// 英文词典
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['核算', '核算完成', '撤回核算', '登记学校已下达', '按项目报学校', '已核算', '已放完待核算完成', '第{0}季度（{1}）', '11–1月', '八步：方案 › 申档 › 评定 › 核算 › 申请 › 下达 › 执行 › 复盘']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }

// ---------- 八、数据库（0308） ----------
for (const [d, fy, fq] of [['2026-10-31', 2026, 4], ['2026-11-15', 2027, 1], ['2027-01-31', 2027, 1], ['2027-02-01', 2027, 2], ['2027-10-31', 2027, 4], ['2027-11-01', 2028, 1]]) {
  const [r] = await q('select coin_fy($1::date) fy, coin_fq($1::date) fq, budget_q(2027, $1::date) b, budget_q($2::int, $1::date) own', [d, fy]);
  assert.ok(r.fy === fy && r.fq === fq && r.own === fq, `${d} 属 ${fy} 年度第 ${fq} 季度`, JSON.stringify(r)); n++;
}
assert.equal((await q("select budget_q(2026, '2026-11-15') v"))[0].v, 4, '2026 年度照自然季度：11 月是第 4 季度'); n++;
const [b27] = await q("select budget_year_start(2027)::text s, budget_year_end(2027)::text e, budget_year_start(2026)::text s6, budget_year_end(2026)::text e6");
assert.deepEqual(b27, { s: '2026-11-01', e: '2027-10-31', s6: '2026-01-01', e6: '2026-12-31' }, '2027 年度 2026-11-01 至 2027-10-31；2026 年度照自然年'); n++;
// line_live：已登记学校下达的年度，预算行在当年度可用
await db.exec("set session_replication_role = replica");   // 只为造数据，不经触发器
const P = (await q("insert into project (code, name) values ('Z1', '虚构课题Z') returning id"))[0].id;
const C = (await q("insert into budget_category (code, name) values ('ZC', '虚构科目Z') returning id"))[0].id;
const L = {};
for (const y of [2026, 2027]) {
  await q("insert into budget_year (year, due_date, stage) values ($1, $2, 'issued') on conflict (year) do update set stage = 'issued'", [y, `${y - 1}-11-30`]);
  const B = (await q("insert into project_budget (year, project_id, status) values ($1, $2, 'submitted') returning id", [y, P]))[0].id;
  L[y] = (await q("insert into project_budget_line (budget_id, category_id, purpose, fixed) values ($1, $2, '虚构', 100) returning id", [B, C]))[0].id;
}
await db.exec("set session_replication_role = origin");
const live = async (d, y) => (await q("select set_config('app.today', $1, false)", [d]), (await q('select line_live($1) v', [L[y]]))[0].v);
for (const [d, y, want] of [['2026-10-31', 2027, false], ['2026-11-01', 2027, true], ['2026-11-15', 2027, true], ['2027-10-31', 2027, true], ['2027-11-01', 2027, false],
  ['2026-12-31', 2026, true], ['2027-01-01', 2026, false]]) { assert.equal(await live(d, y), want, `${d}：${y} 年度预算行${want ? '' : '不'}可用`); n++; }
await q("select set_config('app.today', '', false)");
// 各函数换上了中心年度、叫法换成核算
const def = async (sig) => (await q('select pg_get_functiondef($1::regprocedure) d', [sig]))[0].d;
for (const sig of ['public.allocate_line(uuid, jsonb)', 'public.allocate_topic(int, uuid)', 'public.auto_allocate(int)', 'public.suggest_allocation(uuid)', 'public.advance_budget_year(int, text, numeric, date)', 'public.save_resource_request(uuid, text, uuid, uuid, numeric, date, text, text, boolean, uuid)', 'public.line_live(uuid)']) {
  const d = await def(sig);
  assert.ok(/budget_year_(start|end)\(/.test(d) && !/make_date\([a-z_.]*year, 12, 31\)|make_date\([a-z_.]*year, 1, 1\)|extract\(year from (app_today\(\)|p_period)\)/.test(d), `${sig} 按中心年度`); n++;
}
assert.ok((await q("select pg_get_viewdef('v_line'::regclass) d"))[0].d.includes('budget_q('), 'v_line 按季度的已入账按预算年度的季度算'); n++;
const left = await q("select p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.prosrc ~ '审核下达|整体下达|撤销下达|转入下达'");
assert.deepEqual(left.map((r) => r.proname), [], '数据库函数里不再有审核下达、整体下达、撤销下达、转入下达'); n++;
assert.ok((await def('public.issue_topic(int, uuid, text)')).includes('年度预算已由财务岗核算完成，课题及其研究单元现在可以提交支出申请'), '核算完成通知课题负责人和成员'); n++;
assert.ok((await def('public.trg_notify_year()')).includes("'%s 年度评定完成，转入核算'"), '评定完成通知财务岗转入核算'); n++;
assert.ok((await def('public.notify_topic_review()')).includes("'去核算'") && (await def('public.notify_year_fixed_review()')).includes('全部放到项目·科目上后整年核算完成'), '财务岗的核算提醒'); n++;
assert.ok((await def('public.unissue_topic(int, uuid)')).includes('不能撤回核算'), '撤回核算的提示'); n++;

console.log(`budget-eight-steps：${n} 项断言全部通过`);
