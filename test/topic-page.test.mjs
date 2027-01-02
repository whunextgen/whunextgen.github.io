// 课题页五个标签（第二轮整理第 3 步；web/src/pages/Project.tsx、web/src/nav.ts、web/src/main.tsx）。只用虚构数据。核对：
// 一、五个标签：概况、预算、支出、研究单元、成员；公共课题只有概况、预算、支出；地址 #/topic/<编号或 id>[/<标签>][/<年度>]，链接都由 topicHref 生成；
// 二、课题负责人在「预算」一栏办年度预算的事：申请延续（选档次）、填明细、提交、调剂、申请提高上限、预算期预算——按钮按权限出，用的是原来的组件；
//     旁人只读；财务岗、中心负责人多看到预算行对应的经费卡和「到年度预算」；
// 三、旧地址：#/project/<课题>[/<年度>][#sec-<节>] 换到对应标签，研究单元的换到研究单元主页；
//     成员打开 #/budget、#/plan、#/review 换到本人课题「预算」一栏（一个课题直接进、多个先选、没有的到财务纵览），年度和 ?p= 照带；
//     中心助理进年度预算只看第 03 步；#/apply 不再办延续；通知卡片的链接；
// 四、没有页丢入口（边栏、纵览的核对在 test/nav-overview.test.mjs、test/budget-year.test.mjs，这里核对课题页从哪里进）。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块：TypeScript 转成 CommonJS，视图数据用下面的虚构数据代替 ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const ts = wreq('typescript');
const { renderToStaticMarkup } = wreq('react-dom/server');
const React0 = wreq('react');
// 渲染时让 useEffect 立即执行，换地址（location.replace）记下来看
const replaced = [];
globalThis.location = { replace: (u) => replaced.push(u), hash: '' };
globalThis.history = { replaceState: () => {} };
const React = { ...React0, useEffect: (f) => { if (EFFECTS) f(); } };
let EFFECTS = true;   // 原生页（分栏、年度预算）不靠它，关掉，免得一直重画
const SRC = path.resolve('web/src');
let FIX = {};
const apiMock = {
  useViews: (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v, f]]) => [k, (FIX[v] ?? []).filter((r) => !f?.year || String(r.year) === f.year)])), error: undefined, reload: () => {} }),
  rpc: () => Promise.resolve(null),
  subjectsOf: () => [], prefetch: () => {}, view: () => Promise.resolve([]), list: (v) => (Array.isArray(v) ? v : []),
  ApiError: class extends Error {}, personLabel: (x) => String(x?.name ?? x ?? ''),
  // 新前端用 react-query 的 queryClient 订阅缓存变化（api.ts）；测试里只需一个什么都不做的替身
  queryClient: { getQueryCache: () => ({ subscribe: () => () => {}, findAll: () => [] }), invalidateQueries: () => Promise.resolve() },
};
const cache = new Map();
function load(file) {
  if (file === path.join(SRC, 'api.ts')) return apiMock;
  if (/hooks\/use-mobile\.tsx?$/.test(file)) return { useIsMobile: () => false };   // 照电脑上的样子画
  if (/native\/finance\/warm\.ts$/.test(file)) return { useTopicRest: () => true };   // 预先载入别的页，这里用不着
  if (cache.has(file)) return cache.get(file).exports;
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText.replaceAll('import.meta.env.DEV', 'false');
  const module = { exports: {} };
  cache.set(file, module);
  const req = (m) => {
    if (m === 'react') return React;
    if (m === 'sonner') return { toast: {} };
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
const { NativeTopic } = load(path.join(SRC, 'native/topic/TopicPage.tsx'));
const { topicTabs, TOPIC_TAB_NAMES } = load(path.join(SRC, 'pages/Project.tsx'));
const { TopicApply } = load(path.join(SRC, 'pages/Apply.tsx'));
const { FinBudget } = load(path.join(SRC, 'native/finance/Budget.tsx'));
const html = (el) => renderToStaticMarkup(el);
const topic = (me, id, tab = 'overview', start = '', go = false) => { replaced.length = 0; EFFECTS = go;   // go：看它换到哪个地址
  try { return html(React.createElement(NativeTopic, { me, id, tab, start })); } finally { EFFECTS = true; } };

// ---------- 各角色的权限：取自数据库 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const user = async (name, role = 'member') => { const id = (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const M = await user('虚构成员'), TO = await user('虚构课题负责人'), F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), A = await user('虚构助理');
await q("insert into rbac_grant (user_id, role_id, from_date) select $1, id, current_date - 1 from rbac_role where code = 'assistant'", [A]);
await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-P1','虚构课题甲',$1,'big',true,false,'project')", [TO]);
const ME = {};
for (const [k, id] of Object.entries({ 成员: M, 课题负责人: TO, 财务岗: F, 中心负责人: D, 中心助理: A })) {
  const [me] = await as(id, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
  ME[k] = { ...me, perms: [...me.perms], scoped: [...(me.scoped ?? [])] };
}
assert.ok(ME.中心助理.perms.includes('budget.evaluate') && !ME.中心助理.perms.includes('read.finance'), '中心助理录入评定，不是财务岗'); n++;
assert.ok(ME.中心负责人.perms.includes('budget.approve') && !ME.课题负责人.perms.includes('read.finance'), '中心负责人批上限；课题负责人不是财务岗'); n++;

// ---------- 虚构的视图数据 ----------
// 2027 年度申档中（方案已批准）；2026 年度已下达、执行中
const T1 = '00000000-0000-0000-0000-0000000000a1', T2 = '00000000-0000-0000-0000-0000000000a2', PUB = '00000000-0000-0000-0000-0000000000a3', U1 = '00000000-0000-0000-0000-0000000000b1';
const CAT = '00000000-0000-0000-0000-0000000000c1', TIER = '00000000-0000-0000-0000-0000000000d1';
const L1 = '00000000-0000-0000-0000-0000000000e1', L2 = '00000000-0000-0000-0000-0000000000e2';
const proj = (id, code, name, extra = {}) => ({ id, code, name, kind: 'project', owner_id: TO, owner_name: '虚构课题负责人', active: true, mine: true, seen: true, can_roster: true, member: true, layer: 'big', parent_id: null, labor_cap_ratio: null, proposed: false, direct_members: 2, members: 3, ...extra });
const year = (y, stage, extra = {}) => ({ year: y, due_date: '2027-01-15', stage, applied_on: null, granted_on: null, approved_at: null, approved_by_name: null, granted_amount: null, fixed_total: null, issued_at: null, closed_at: null, ...extra });
const line = (id, y, pid, fixed, used, actual, extra = {}) => ({ id, year: y, project_id: pid, category_id: CAT, purpose: `虚构用途${id.slice(-2)}`, q1: '0', q2: String(fixed), q3: '0', q4: '0', fixed: String(fixed), allocated: String(fixed), used: String(used), actual: String(actual), pending: '0', a1: '0', a2: '0', a3: '0', a4: '0', declared: String(fixed), applied: null, adjust_note: null, budget_id: 'b', resource_id: null, resource_name: null, resource_kind: null, resource_unit: null, plan_qty: null, ...extra });
const runit = (id, name, extra = {}) => ({ id, code: `DEMO-${name}`, name, topic_id: T1, owner_name: '虚构研究单元负责人', unit_status: 'active', recruiting: true, period_start: '2026-11-30', snapshot_in: false, snapshot_id: null, biweekly_in: false, biweekly_missed: 0, milestone_kind: null, milestone_on: null, milestone_status: null, milestone_venue: null, milestone_cycle: null, ...extra });
const BASE = {
  budget_year: [year(2027, 'declare'), year(2026, 'issued', { fixed_total: '1000000', issued_at: '2026-03-01', due_date: '2026-01-15' })],
  budget_plan: [{ year: 2027, published: true, plan_at: '2026-11-20', plan_by_name: '虚构中心负责人', total: '1200000', modules: null, tiers: '' }, { year: 2026, published: true, plan_at: '2025-11-20', plan_by_name: null, total: '1000000', modules: null, tiers: '' }],
  budget_tier: [{ id: TIER, year: 2027, name: '甲档', amount: '300000', slots: 3, labor_ratio: null, limits: [], sort: 1, picked: 0, decided: 0 }, { id: 'tier26', year: 2026, name: '乙档', amount: '400000', slots: 2, labor_ratio: null, limits: [], sort: 1, picked: 1, decided: 1 }],
  tier_pick: [{ year: 2026, project_id: T1, project_name: '虚构课题甲', owner_name: '虚构课题负责人', tier_id: 'tier26', reason: null, picked_at: '2025-11-25', decided_tier_id: 'tier26', decide_note: null, decided_at: '2025-12-20', total: '380000', drafts: 0, violation: null, meeting_on: '2025-12-20', decided_by_name: '虚构助理', kind: 'renew', rejected: false, units: 0 }],
  project_budget: [{ id: 'pb1', year: 2027, project_id: T1, status: 'draft', return_note: null, submitted_at: null, submitted_by_name: null, issued_at: null },
    { id: 'pb2', year: 2026, project_id: T1, status: 'submitted', return_note: null, submitted_at: '2025-12-01', submitted_by_name: '虚构课题负责人', issued_at: '2026-03-01' }],
  budget_module: [], module_topic: [],
  project: [proj(T1, 'DEMO-T1', '虚构课题甲'), proj(T2, 'DEMO-T2', '虚构课题乙', { owner_id: 'other', owner_name: '另一位', mine: false, can_roster: false }),
    proj(PUB, 'PUB', '虚构公共开支', { kind: 'public', owner_id: null, owner_name: null }),
    proj(U1, 'DEMO-U1', '虚构研究单元', { layer: 'paper', parent_id: T1, parent_code: 'DEMO-T1', parent_name: '虚构课题甲' })],
  project_cap: [{ year: 2026, project_id: T1, amount: '400000', used: '380000' }],
  cap_request: [],
  budget_shift: [{ id: 'sh1', year: 2026, project_id: T1, project_name: '虚构课题甲', from_line: L1, from_purpose: '虚构用途e1', to_line: L2, to_purpose: '虚构用途e2', amount: '10000', note: '虚构原因', status: 'applied', requester_name: '虚构课题负责人', decided_by_name: null, decide_note: null, created_at: '2026-06-01', decided_at: null, to_project_id: null, to_project_name: null }],
  line_exec: [line(L1, 2026, T1, 190000, 150000, 100000), line(L2, 2026, T1, 190000, 60000, 60000)],
  budget_line: [line('00000000-0000-0000-0000-0000000000f1', 2027, T1, 280000, 0, 0, { fixed: null })],
  budget_category: [{ id: CAT, code: 'C1', name: '虚构科目', labor: false, sort: 1, active: true, coin: false }],
  budget_alloc: [{ id: 'al1', line_id: L1, card_id: 'card1', card_name: '虚构经费卡一号', card_no: 'K-001', amount: '190000' }],
  topic_unit_exec: [{ topic_id: T1, year: 2026, unit_id: U1, n: 2, used: '60000', actual: '60000', committed: '0', coin: '0' }, { topic_id: T1, year: 2026, unit_id: null, n: 3, used: '150000', actual: '100000', committed: '50000', coin: '0' }],
  research_unit: [runit(U1, '虚构研究单元', { snapshot_in: true, biweekly_in: true, milestone_kind: 'submit', milestone_on: '2026-11-01', milestone_venue: 'DEMO-VENUE' }), runit('u2', '虚构研究单元乙')],
  project_tag: [], unit_status: [{ project_id: 'u2', status: 'stalled' }],   // 就算接口给了旧值，页面也不写停滞（0783） request: [], resource_request: [], unit_apply: [], coin_quarter: [], budget_coin_exchange: [], project_member: [], people_pick: [], person_pick: [], unit_share: [], project_asset: [], project_allocation: [],
  topic_issue: [{ year: 2026, project_id: T1, code: 'DEMO-T1', name: '虚构课题甲', status: 'submitted', issued_at: '2026-03-01', issued_by_name: '虚构财务', issue_note: null, fixed: '380000', allocated: '380000', can_issue: false, can_unissue: false }],
};
FIX = BASE;
// 旁人：同一张视图，课题对其 mine、can_roster 为假
const BYSTANDER = { ...BASE, project: BASE.project.map((p) => ({ ...p, mine: false, can_roster: false, member: false })) };
// 财务岗、中心负责人：mine 对所有课题为真（is_staff）
// 左边的一列：每项一个链接，选中的带 aria-current
const tabsOf = (h) => [...h.matchAll(/<a data-row=""([^>]*)>.*?<\/a>/g)].map((m) => [TOPIC_TAB_NAMES.map(([, l]) => l).find((l) => m[0].includes(`>${l}<`)), m[1].includes('aria-current="page"')]);

// ---------- 一、五个标签 ----------
assert.deepEqual(TOPIC_TAB_NAMES.map(([k, l]) => [k, l]), [['overview', '概况'], ['budget', '预算'], ['spend', '支出'], ['units', '研究单元'], ['people', '成员']], '五个标签'); n++;
for (const [, l] of TOPIC_TAB_NAMES) { assert.ok(!/与|管理/.test(l), `标签「${l}」一个词`); n++; }
assert.deepEqual(topicTabs({ kind: 'public' }).map(([, l]) => l), ['概况', '预算', '支出'], '公共课题只有三个标签'); n++;
assert.equal(topicTabs({ kind: 'public', layer: 'big', hosts_units: true }).length, 5, '可以挂研究单元的公共课题：五个标签（0776）'); n++;
const h0 = topic(ME.课题负责人, T1);
assert.deepEqual(tabsOf(h0), [['概况', true], ['预算', false], ['支出', false], ['研究单元', false], ['成员', false]], '课题：五个标签，默认概况'); n++;
assert.deepEqual(tabsOf(topic(ME.课题负责人, 'DEMO-T1', 'spend')), [['概况', false], ['预算', false], ['支出', true], ['研究单元', false], ['成员', false]], '按编号也能打开，地址里的标签选中'); n++;
assert.deepEqual(tabsOf(topic(ME.财务岗, PUB)).map(([l]) => l), ['概况', '预算', '支出'], '公共课题：三个标签'); n++;
assert.deepEqual(tabsOf(topic(ME.财务岗, PUB, 'people')), [['概况', true], ['预算', false], ['支出', false]], '公共课题打开 people 落到概况'); n++;
// 概况：负责人、档次、上限、已承诺、已入账；研究单元本期进度；最近里程碑
const ov = topic(ME.课题负责人, T1, 'overview', '2026');
for (const s of ['负责人', '虚构课题负责人', '档次', '乙档', '上限', '400,000.00', '已承诺', '已入账', '里程碑']) { assert.ok(ov.includes(s), `概况有「${s}」`); n++; }
assert.ok(!/停滞|双周表/.test(ov), '概况没有停滞和双周表'); n++;
// 各标签的内容
const bt = topic(ME.课题负责人, T1, 'budget', '2026');
for (const s of ['id="sec-cap"', 'id="sec-budget"', 'id="sec-shift"', 'id="sec-papers"', '>核定数<', '>调剂 +10,000.00<', '>已承诺<', '>已入账<', '>剩余<', '按研究单元分列', '课题自身']) { assert.ok(bt.includes(s), `预算有「${s}」`); n++; }
assert.ok(bt.includes('+10,000.00') && bt.includes('-10,000.00'), '调剂一列是每行调进调出的净额'); n++;
assert.ok(/<button[^>]*aria-haspopup="menu"[^>]*>2026 年度/.test(bt), '预算按年度切换'); n++;
const sp = topic(ME.课题负责人, T1, 'spend');
assert.ok(sp.includes('id="sec-spend"') && sp.includes('全部支出申请') && !sp.includes('id="sec-budget"'), '支出：逐笔支出与报销'); n++;
const un = topic(ME.课题负责人, T1, 'units');
assert.ok(un.includes('id="sec-units"') && un.includes(`href="#/unit/${U1}"`) && !un.includes('在招募') && un.includes('href="#/research"'), '研究单元：列表、主页链接、研究目录；招募已取消（0714）'); n++;
const pe = topic(ME.课题负责人, T1, 'people');
for (const s of ['id="sec-members"', 'id="sec-assets"', '直属成员', '设备']) { assert.ok(pe.includes(s), `成员有「${s}」`); n++; }
// 人只经研究单元进入课题（12-17）：课题页的成员一栏不再直接加人
assert.ok(!pe.includes('>新增成员<'), '课题页不直接加成员，加人走研究单元'); n++;
// 课题链接都由 topicHref 生成
assert.equal(nav.topicHref(T1), `#/topic/${T1}`); n++;
assert.equal(nav.topicHref(T1, 'overview', 2026), `#/topic/${T1}/2026`); n++;
assert.equal(nav.topicHref(T1, 'budget', 2027), `#/topic/${T1}/budget/2027`); n++;
for (const [r, v] of [[`/topic/${T1}`, { id: T1, tab: 'overview', year: '' }], [`/topic/DEMO-T1/people`, { id: 'DEMO-T1', tab: 'people', year: '' }], [`/topic/${T1}/budget/2027`, { id: T1, tab: 'budget', year: '2027' }], ['/topic/mine/budget', { id: 'mine', tab: 'budget', year: '' }], [`/topic/${T1}/2026`, { id: T1, tab: 'overview', year: '2026' }]]) { assert.deepEqual(nav.topicRoute(r), v, `${r} 能解析`); n++; }
assert.equal(nav.topicRoute('/topic/x/bogus'), null); n++;
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []);
for (const f of walk('web/src')) {
  const s = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
  assert.ok(!/#\/project\/|#\/(plan|budget|review)\b(?!-)/.test(s), `${f} 不再有指向 #/project、#/plan、#/budget、#/review 的链接`); n++;
  if (!f.endsWith('nav.ts')) { assert.ok(!/[`'"]#\/topic\//.test(s), `${f} 的课题链接由 topicHref 生成`); n++; }
}

// ---------- 二、预算一栏：课题负责人的动作 ----------
const pj = readFileSync('web/src/native/topic/panes.tsx', 'utf8');
for (const [imp, from] of [['TopicApply', '../../pages/Apply'], ['BudgetPage', '../../pages/Budget'], ['Review', '../../pages/Review'], ['askAct', '../../pages/Caps'], ['capAct', '../../pages/Caps']]) { assert.ok(new RegExp(`import \\{[^}]*\\b${imp}\\b[^}]*\\} from '${from}'`).test(pj), `预算一栏用原组件 ${imp}（${from}）`); n++; }
assert.ok(pj.includes('<TopicApply me={me} only={{ id: r.id, year }}') && pj.includes('<BudgetPage me={me} start={String(year)} only={r.id} />') && pj.includes('<Review me={me} start={String(year)} only={r.id} />'), '按本课题过滤着放'); n++;
// 2027 申档中：没申请的出「申请延续」，档次列表；明细的填报和提交（BudgetPage）
const b27 = topic(ME.课题负责人, T1, 'budget', '2027');
assert.ok(b27.includes('>申请延续<') && b27.includes('甲档') && b27.includes('300,000.00'), '课题负责人：申请延续、选档次'); n++;
for (const s of ['新增预算行', '整表导入', '>提交<']) { assert.ok(b27.includes(s), `课题负责人：明细有「${s}」（原「预算编制」）`); n++; }
assert.ok(!b27.includes('>申请立项<'), '课题页不出申请立项'); n++;
FIX = { ...BASE, tier_pick: [...BASE.tier_pick, { ...BASE.tier_pick[0], year: 2027, tier_id: TIER, decided_tier_id: null, meeting_on: null, decided_at: null, decided_by_name: null, total: '280000' }] };
assert.ok(topic(ME.课题负责人, T1, 'budget', '2027').includes('>改申请<'), '已申请、未评定的可改申请'); n++;
FIX = BASE;
// 2026 执行中：申请提高上限、在预算行之间调剂、提交预算期预算
const b26 = bt;
for (const s of ['>申请提高上限<', '>在预算行之间调剂<', '提交预算期预算', '复盘']) { assert.ok(b26.includes(s), `课题负责人：2026 有「${s}」`); n++; }
assert.ok(!b26.includes('>设定上限<') && !b26.includes('>修改上限<'), '课题负责人不能设上限'); n++;
assert.ok(!b26.includes('<th>经费卡</th>') && !b26.includes('到年度预算'), '课题负责人看不到经费卡和「到年度预算」'); n++;
FIX = { ...BASE, cap_request: [{ id: 'cr1', year: 2026, project_id: T1, project_name: '虚构课题甲', amount: '500000', reason: '虚构理由', status: 'pending', requester_name: '虚构课题负责人', decide_note: null, created_at: '2026-11-30', decided_at: null, cap: '400000', used: '380000' }],
  budget_shift: [...BASE.budget_shift, { ...BASE.budget_shift[0], id: 'sh2', status: 'pending', created_at: '2026-12-01' }] };
const b26p = topic(ME.课题负责人, T1, 'budget', '2026');
assert.ok(!b26p.includes('>申请提高上限<') && b26p.includes('提高上限待批'), '有待批的提高上限，不再出申请按钮'); n++;
assert.ok(!b26p.includes('>在预算行之间调剂<') && b26p.includes('有一笔调剂待中心负责人审批'), '有待批的调剂，不再出调剂按钮'); n++;
FIX = BASE;
// 旁人只读：看得到预算，不出任何动作
FIX = BYSTANDER;
for (const yy of ['2027', '2026']) {
  const h = topic(ME.成员, T1, 'budget', yy);
  for (const s of ['>申请提高上限<', '>在预算行之间调剂<', '>改申请<', '新增预算行', '>提交<', '提交预算期预算', '>修改名称<', '兑换名义币', '<th>经费卡</th>', '到年度预算']) { assert.ok(!h.includes(s), `旁人 ${yy}：没有「${s}」`); n++; }
  assert.ok(!/<button[^>]*>申请延续</.test(h), `旁人 ${yy}：没有申请延续的按钮`); n++;
}
assert.deepEqual(tabsOf(topic(ME.成员, T1, 'budget', '2026')).find(([, on]) => on), ['概况', true], '旁人打开预算：落到概况'); n++;
assert.ok(!topic(ME.成员, T1, 'people').includes('>新增成员<'), '旁人不能加成员'); n++;
FIX = { ...BYSTANDER, project: BYSTANDER.project.map((p) => ({ ...p, seen: false })) };
assert.ok(topic(ME.成员, T1, 'budget', '2026').includes('仅负责人、财务岗和中心负责人可查看'), '看不到预算的只出提示'); n++;
FIX = BASE;
// 财务岗、中心负责人：经费卡一列和「到年度预算」
for (const k of ['财务岗', '中心负责人']) {
  const h = topic(ME[k], T1, 'budget', '2026');
  assert.ok(h.includes('>经费卡<') && h.includes('href="#/card/card1"') && h.includes('虚构经费卡一号'), `${k}：预算行对应的经费卡`); n++;
  assert.ok(h.includes(`href="#/budget-year/2026/07?p=${T1}"`) && h.includes('>到年度预算<'), `${k}：到年度预算（执行中进第 07 步，定位到本课题）`); n++;
  assert.ok(topic(ME[k], T1, 'budget', '2027').includes(`href="#/budget-year/2027/02?p=${T1}"`), `${k}：申档中进第 02 步`); n++;
  assert.equal(h.includes('>设定上限<') || h.includes('>修改上限<'), k === '中心负责人', `${k}：设定上限只有中心负责人有`); n++;
  assert.equal(h.includes('>申请提高上限<'), k === '财务岗', `${k}：申请提高上限照原来的权限（可编辑课题的、不是中心负责人的才有）`); n++;
}

// ---------- 三、旧地址 ----------
const main = readFileSync('web/src/main.tsx', 'utf8');
const movedSrc = main.slice(main.indexOf('export function movedRoute'), main.indexOf('\n}\n', main.indexOf('export function movedRoute')) + 2).replace('export function movedRoute(route: string): string | null', 'return function (route)');
const movedRoute = new Function(movedSrc)();
for (const [from, to] of [
  [`/project/${T1}`, `/topic/${T1}`], [`/project/${T1}/2026`, `/topic/${T1}/2026`],
  [`/project/${T1}#sec-budget`, `/topic/${T1}/budget`], [`/project/${T1}/2026#sec-budget`, `/topic/${T1}/budget/2026`],
  [`/project/${T1}#sec-shift`, `/topic/${T1}/budget`], [`/project/${T1}#sec-cap`, `/topic/${T1}/budget`], [`/project/${T1}#sec-coins`, `/topic/${T1}/budget`],
  [`/project/${T1}#sec-spend`, `/topic/${T1}/spend`], [`/project/${T1}/2025#sec-spend`, `/topic/${T1}/spend/2025`],
  [`/project/${T1}#sec-papers`, `/topic/${T1}/units`], [`/project/${T1}#sec-members`, `/topic/${T1}/people`], [`/project/${T1}#sec-assets`, `/topic/${T1}/people`], [`/project/${T1}#sec-resreq`, `/topic/${T1}/people`],
  [`/project/DEMO-T1`, `/topic/DEMO-T1`], [`/project/${U1}`, `/topic/${U1}`],
]) { assert.equal(movedRoute(from), to, `${from} → ${to}`); n++; }
for (const r of [`/topic/${T1}`, `/topic/${T1}/budget/2026`, '/research', `/unit/${U1}`]) { assert.equal(movedRoute(r), null, `${r} 不跳`); n++; }
assert.ok(main.includes("const moved = movedRoute(route) ?? (me ? budgetRoute(route, me) ?? wageRoute(route, me) ?? financeRoute(route, me, inTopic) ?? sideRoute(route, me, inTopic) : null);") && /navTo\(`#\$\{moved\}`, true\)/.test(main), '换地址用 location.replace'); n++;
assert.ok(readFileSync('web/src/native/registry.tsx', 'utf8').includes('<NativeTopic me={me} id={r.topicR.id} tab={r.topicR.tab} start={r.topicR.year} />'), '#/topic 有路由'); n++;
// 打开的是研究单元：换到研究单元主页（最接近的一栏）
topic(ME.课题负责人, U1, 'overview', '', true);
assert.deepEqual(replaced, [`#/unit/${U1}`], '#/project/<研究单元> 最终到 #/unit'); n++;
topic(ME.课题负责人, U1, 'people', '', true);
assert.deepEqual(replaced, [`#/unit/${U1}/roster`], '研究单元的成员一栏到研究单元主页的名单'); n++;
// 成员打开 #/budget、#/plan、#/review：到本人课题的「预算」一栏，年度、?p= 照带
const movedFor = (me, route) => movedRoute(route) ?? (me ? nav.budgetRoute(route, me) : null);
for (const k of ['成员', '课题负责人']) for (const [from, to] of [['/plan', '/topic/mine/budget'], ['/plan/2027', '/topic/mine/budget/2027'], ['/budget', '/topic/mine/budget'], ['/budget/2027', '/topic/mine/budget/2027'], [`/budget/2027?p=${T1}`, `/topic/${T1}/budget/2027`], ['/review/2026', '/topic/mine/budget/2026'], ['/caps/2026', '/topic/mine/budget/2026']]) {
  assert.equal(movedFor(ME[k], from), to, `${k}：${from} → ${to}`); n++;
}
for (const k of ['成员', '课题负责人', '中心助理']) for (const r of ['/', '/budget-year', '/research', '/apply', '/planx']) { assert.equal(nav.budgetRoute(r, ME[k]), null, `${k}：${r} 不跳`); n++; }
for (const k of ['财务岗', '中心负责人']) { assert.equal(movedFor(ME[k], '/budget/2027'), '/budget-year/2027?from=budget', `${k}：仍到年度预算`); n++; }
// #/topic/mine：一个课题直接进，多个先选，没有的到单据（财务岗、中心负责人到年度预算）
const onlyT1 = { ...BASE, project: BASE.project.map((p) => (p.id === T2 ? { ...p, mine: false, can_roster: false } : p)).filter((p) => p.kind !== 'public') };
FIX = onlyT1;
topic(ME.课题负责人, 'mine', 'budget', '2027', true);
assert.deepEqual(replaced, [`#/topic/${T1}/budget/2027`], '一个课题：直接到该课题的预算一栏'); n++;
FIX = { ...onlyT1, project: [...onlyT1.project, proj(T2, 'DEMO-T2', '虚构课题乙')] };
const pick = topic(ME.课题负责人, 'mine', 'budget', '2027');
assert.ok(replaced.length === 0 && pick.includes('选课题') && pick.includes(`href="#/topic/${T1}/budget/2027"`) && pick.includes(`href="#/topic/${T2}/budget/2027"`), '多个课题：先选课题，链接带着标签和年度'); n++;
FIX = { ...onlyT1, project: [proj(T2, 'DEMO-T2', '虚构课题乙', { mine: false, can_roster: true })] };
topic(ME.成员, 'mine', 'budget', '', true);
assert.deepEqual(replaced, ['#/requests'], '只能改名单（0714 起只有中心负责人）的不算本人的课题'); n++;
FIX = BYSTANDER;
topic(ME.成员, 'mine', 'budget', '2026', true);
assert.deepEqual(replaced, ['#/requests'], '没有课题：到单据'); n++;
FIX = BASE;
topic(ME.财务岗, 'mine', 'budget', '2026', true);
assert.deepEqual(replaced, ['#/budget-year/2026'], '财务岗本人不是负责人：到年度预算'); n++;
// 中心助理：#/plan 到年度预算第 03 步，年度预算只看第 03 步
assert.equal(movedFor(ME.中心助理, '/plan/2027'), '/budget-year/2027/03'); n++;
assert.equal(movedFor(ME.中心助理, '/plan'), '/budget-year/03'); n++;
const allowed = (k) => new Set([...nav.navGroups(ME[k], false, { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false }).flatMap((g) => [g.home, ...g.pages.map(([to]) => to), ...g.more.map(([to]) => to)]), ...nav.navSide(ME[k], false).map(([to]) => to)]);
assert.ok(allowed('中心助理').has('/budget-year') && !allowed('成员').has('/budget-year'), '中心助理能进年度预算，成员不能'); n++;
FIX = { ...BASE, tier_pick: [...BASE.tier_pick, { ...BASE.tier_pick[0], year: 2027, tier_id: TIER, decided_tier_id: null, meeting_on: null, decided_at: null, decided_by_name: null, total: '280000' }] };
for (const step of ['', '01', '02', '04', '05', '06', '07', '08', 'settings']) {
  EFFECTS = false;
  const h = html(React.createElement(FinBudget, { me: ME.中心助理, year: '2027', step, query: '' }));
  EFFECTS = true;
  assert.ok(h.includes('评定只评课题，由中心负责人决定') && h.includes('待评定') && !h.includes('>定档<'), `中心助理（step=${step || '无'}）：看到第 03 步的评定，定档只有中心负责人能办`); n++;
  for (const s of ['测算依据', '各课题申档', '核算到经费卡', '各课题核算情况', '按项目报学校', '学校下达', '各课题上限合计', '启动新年度预算', '按课题复盘', '>评定完成，转入核算<']) { assert.ok(!h.includes(s), `中心助理（step=${step || '无'}）：看不到「${s}」`); n++; }
}
FIX = BASE;
// #/apply：只办申请立项和研究单元申请；已有课题的延续进课题页
const ap = html(React.createElement(TopicApply, { me: ME.课题负责人 }));
assert.ok(ap.includes('>申请立项<') && ap.includes(`href="#/topic/${T1}/budget/2027"`) && ap.includes('>到课题页办理<'), '#/apply：申请立项；已有课题到课题页办理'); n++;
assert.ok(!ap.includes('>申请延续<') && !ap.includes('>改申请<'), '#/apply：不再办延续'); n++;
const apply = readFileSync('web/src/pages/Apply.tsx', 'utf8');
assert.ok(readFileSync('web/src/native/registry.tsx', 'utf8').includes("r.current === '/apply') return <NativeApply me={me} />"), '#/apply 有路由'); n++;
// 通知卡片的链接：评定、预算类到本人课题的预算一栏，定档待处理到年度预算第 03 步，评定完成转入核算（旧消息是转入下达）到第 04 步核算
const worker = readFileSync('worker/src/index.ts', 'utf8');
const rulesSrc = worker.slice(worker.indexOf('const NOTICE_RULES'), worker.indexOf('\n];', worker.indexOf('const NOTICE_RULES')) + 3).replace(/^const NOTICE_RULES: \[RegExp, string, string\]\[\] =/, 'return');
const RULES = new Function(rulesSrc)();
const ruleHref = new Function(`return ${worker.match(/export const ruleHref = (\(path: string, text: string\) => \{[^\n]+\});/)[1].replace('(path: string, text: string)', '(path, text)')}`)();
const linkOf = (text) => { const r = RULES.find(([re]) => re.test(text)); return r ? ruleHref(r[2], text) : null; };
for (const [text, to] of [
  ['2027 年度评定结果：虚构课题甲评为甲档', '/topic/mine/budget/2027'],
  ['虚构课题甲的 2027 年度预算已由财务岗审核下达', '/topic/mine/budget/2027'],
  ['课题「虚构课题甲」2027 年度预算已由财务岗核算完成，课题及其研究单元现在可以提交支出申请', '/topic/mine/budget/2027'],
  ['虚构课题甲提高 2026 年度上限的申请已同意', '/topic/mine/budget/2026'],
  ['2027 年度预算方案已公布，请申请延续', '/topic/mine/budget/2027'],
  ['2027 年度定档待处理：3 个课题', '/budget-year/2027/03'],
  ['2027 年度评定完成，转入下达', '/budget-year/2027/04'],
  ['2027 年度评定完成，转入核算', '/budget-year/2027/04'],
  ['虚构课题甲的预算已退回', '/topic/mine/budget'],
]) { assert.equal(linkOf(text), to, `通知「${text}」→ ${to}`); n++; }
assert.ok(!/'\/(plan|budget|review|caps|desk)(\/\{year\})?'\]/.test(rulesSrc), '通知卡片不再指向 #/plan、#/budget、#/review'); n++;
// 待办：课题负责人的待申报、已退回进课题页预算一栏。待办在库里算（0342 todo_t1_home → api.my_todo），按库里的数据查
{
  const [{ id: P1 }] = await q("select id from project where code = 'DEMO-P1'");
  await q("insert into budget_year(year, due_date, stage) values (2031, '2031-01-15', 'declare')");
  const todo = async (who) => (await as(ME[who].id, () => q("select kind, obj_id, link from api.my_todo where kind in ('budget_declare', 'budget_returned')")));
  assert.deepEqual((await todo('课题负责人')).map((r) => [r.kind, r.obj_id, r.link]), [['budget_declare', P1, `#/topic/${P1}/budget/2031`]], '待办进课题页预算一栏：待申报'); n++;
  await q("insert into project_budget(year, project_id, status, return_note) values (2031, $1, 'returned', '虚构退回原因')", [P1]);
  assert.deepEqual((await todo('课题负责人')).map((r) => [r.kind, r.link]), [['budget_returned', `#/topic/${P1}/budget/2031`]], '待办进课题页预算一栏：已退回'); n++;
  for (const k of ['成员', '财务岗']) { assert.deepEqual(await todo(k), [], `${k}不是课题负责人，没有待申报`); n++; }
  await q('delete from project_budget where year = 2031'); await q('delete from budget_year where year = 2031');
}

// ---------- 四、没有页丢入口 ----------
// 课题页从研究目录、研究单元主页、首页的课题树、立项页进；年度预算的事从财务纵览（成员）进本人课题
const research = readFileSync('web/src/native/research/ResearchPage.tsx', 'utf8'), unit = readFileSync('web/src/native/unit/ResourcePane.tsx', 'utf8');
assert.ok(research.includes('topicHref('), '研究目录链到课题页'); n++;
assert.ok(unit.includes("topicHref(") && unit.includes("'budget'"), '研究单元主页链到课题页的预算一栏'); n++;
for (const k of ['成员', '课题负责人']) { assert.ok(allowed(k).has('/research') && allowed(k).has('/apply'), `${k}：研究目录、立项都有入口`); n++; }
// 页面用的视图都在 Worker 的白名单里
const whitelist = worker.slice(worker.indexOf('export const VIEWS'), worker.indexOf(']);', worker.indexOf('export const VIEWS')));
for (const v of new Set([...pj.matchAll(/:\s*\[\s*'([a-z_]+)'\s*[\],]/g)].map((m) => m[1]))) { assert.ok(whitelist.includes(`'${v}'`), `${v} 在 Worker 的 VIEWS 里`); n++; }
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['概况', '预算', '支出', '研究单元', '成员', '立项', '选课题', '到年度预算', '到课题页办理', '申请延续', '申请提高上限', '复盘']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }

// 0813：年度评定完、本课题已提交但没核算完成：算力行就能兑，别的照旧没开始执行；驳回、没提交的没有按钮
{
  const COIN = '00000000-0000-0000-0000-0000000000c9', LX = '00000000-0000-0000-0000-0000000000f9';
  const early = (b = {}, l = {}) => ({ ...BASE, budget_year: [year(2027, 'fixed')], budget_category: [...BASE.budget_category, { id: COIN, code: 'C9', name: '虚构算力', labor: false, sort: 9, active: true, coin: true }],
    project_budget: [{ id: 'pb9', year: 2027, project_id: T1, status: 'submitted', return_note: null, submitted_at: '2026-12-20', submitted_by_name: '虚构课题负责人', issued_at: null, ...b }],
    line_exec: [line(LX, 2027, T1, 30000, 5000, 5000, { category_id: COIN, ...l }), line(L2, 2027, T1, 1000, 0, 0)], budget_line: [line(LX, 2027, T1, 30000, 0, 0, { category_id: COIN })],
    coin_quarter: [{ q_start: '2026-11-01', total: '50000', rate: '1', api_rate: '1', gpu_price: '1', exchanged: '9500', current: true }] });
  const see = (f, tab = 'budget') => { FIX = f; const h = topic(ME.课题负责人, T1, tab, '2027'); FIX = BASE; return h; };
  const h = see(early());
  assert.ok(h.includes('data-early') && h.includes('兑换名义币') && h.includes('25,000.00') && !h.includes('>发奖金<'), '没核算完成：算力行能兑，写剩余'); n++;
  const o = see(early(), 'overview');
  assert.ok(o.includes('兑币') && !o.includes('发奖金'), '概况：有兑币，发奖金照旧要等核算完成'); n++;
  assert.ok(!see(early({}, { rejected_at: '2026-12-21', reject_note: '虚构' })).includes('data-early'), '驳回的行没有兑换'); n++;
  assert.ok(!see(early({ status: 'draft' })).includes('data-early'), '没提交的没有兑换'); n++;
}
console.log(`topic-page：${n} 项断言全部通过`);
