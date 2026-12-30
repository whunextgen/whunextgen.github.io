// 年度预算一页（第二轮整理第 2 步；web/src/pages/BudgetYear.tsx、web/src/nav.ts、web/src/main.tsx）。只用虚构数据。核对：
// 一、八步各放原来的哪个组件（12-08 原第 03 步拆成 03 评定、04 下达；12-09 下达再拆成 04 核算、05 申请、06 下达，执行、复盘顺延成 07、08）：把页面连同 Plan、Budget、Caps、Review、Desk、Apply 这些原组件真的渲染一遍（视图数据用虚构的固定数据代替），
//     看每一步出来的是原组件的哪一块、按钮按权限出不出；走到哪步亮哪步，看的那步另标；
// 二、谁能进：财务岗、中心负责人能进，中心助理只看第 03 步；成员、课题负责人进不了，#/budget、#/plan、#/review 跳到本人课题页「预算」一栏（第 3 步）；
// 三、旧地址：财务岗、中心负责人打开 #/plan、#/budget、#/caps、#/review、#/desk 换到对应一步，年度和参数（定位到课题的 ?p=）照带；
//     #/budget、#/caps 按年度走到哪步、有没有待核算和提高上限待批定到哪步；数据库通知里的 #/budget/<年度>（去核算）落在第 04 步核算；
// 四、边栏和财务纵览「本组的页」：年度预算指向新页；预算编制、预算控制、年度决算、预算参数不再列；成员的年度档次、预算编制也已收进课题页；
// 五、站内链接：给财务岗的链接改到新地址，成员的链接进课题页；通知卡片进课题页「预算」一栏或年度预算第 03 步评定、第 04 步核算。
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
const React = wreq('react');
const SRC = path.resolve('web/src');
let FIX = {}, BAR = {};   // 视图名 → 行
const rpcCalls = [];
const apiMock = {
  useViews: (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v, f]]) => [k, (FIX[v] ?? []).filter((r) => !f?.year || String(r.year) === f.year)])), error: undefined, reload: () => {} }),
  rpc: (fn, args) => { rpcCalls.push([fn, args]); return Promise.resolve(null); },
  subjectsOf: () => [], prefetch: () => {}, view: () => Promise.resolve([]), list: (v) => (Array.isArray(v) ? v : []),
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
const { yearAt } = load(path.join(SRC, 'pages/BudgetYear.tsx'));
const { PlanPage } = load(path.join(SRC, 'pages/Plan.tsx'));
const { BudgetPage } = load(path.join(SRC, 'pages/Budget.tsx'));
const { Review } = load(path.join(SRC, 'pages/Review.tsx'));
const html = (el) => renderToStaticMarkup(el);
const page = (me, year, step = '', query = '') => html(React.createElement(FinBudget, { me, year: String(year), step, query })) + html(React.createElement(React.Fragment, null, BAR.group, BAR.primary));

// ---------- 各角色的权限：取自数据库 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const user = async (name, role = 'member') => { const id = (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const M = await user('虚构成员'), TO = await user('虚构课题负责人'), F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), A = await user('虚构助理');
await q("insert into rbac_grant (user_id, role_id, from_date) select $1, id, current_date - 1 from rbac_role where code = 'assistant'", [A]);
const P1 = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-B1','虚构课题甲',$1,'big',true,false,'project') returning id", [TO]))[0].id;
const ME = {};
for (const [k, id] of Object.entries({ 成员: M, 课题负责人: TO, 财务岗: F, 中心负责人: D, 中心助理: A })) {
  const [me] = await as(id, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
  ME[k] = { ...me, perms: [...me.perms], scoped: [...(me.scoped ?? [])] };
}
const staff = (k) => nav.navSees(ME[k], false).seesStaff;
assert.ok(staff('财务岗') && staff('中心负责人') && !staff('成员') && !staff('课题负责人') && !staff('中心助理'), '年度预算按 read.finance 给：财务岗、中心负责人'); n++;
assert.ok(ME.中心助理.perms.includes('budget.evaluate') && !ME.中心助理.perms.includes('read.finance'), '中心助理看得到评定，但不是财务岗'); n++;

// ---------- 虚构的视图数据 ----------
// 2027 年度：方案已批准，课题申档中（尚未评定、截止日未到）→ 当前第 02 步；2026 年度：已下达，执行中 → 当前第 05 步
const T1 = '00000000-0000-0000-0000-0000000000a1', T2 = '00000000-0000-0000-0000-0000000000a2', PUB = '00000000-0000-0000-0000-0000000000a3', U1 = '00000000-0000-0000-0000-0000000000b1';
const CAT = '00000000-0000-0000-0000-0000000000c1', TIER = '00000000-0000-0000-0000-0000000000d1';
const proj = (id, code, name, extra = {}) => ({ id, code, name, kind: 'project', owner_id: TO, owner_name: '虚构课题负责人', active: true, mine: true, layer: 'big', parent_id: null, labor_cap_ratio: null, proposed: false, ...extra });
const year = (y, stage, extra = {}) => ({ year: y, due_date: '2027-01-15', stage, applied_on: null, granted_on: null, approved_at: null, approved_by_name: null, granted_amount: null, fixed_total: null, issued_at: null, closed_at: null, ...extra });
const line = (id, y, pid, fixed, used, actual, extra = {}) => ({ id, year: y, project_id: pid, category_id: CAT, purpose: `虚构用途${id.slice(-2)}`, q1: '0', q2: String(fixed), q3: '0', q4: '0', fixed: String(fixed), allocated: String(fixed), used: String(used), actual: String(actual), pending: '0', a1: '0', a2: '0', a3: '0', a4: '0', declared: String(fixed), applied: null, adjust_note: null, budget_id: 'b', resource_id: null, resource_name: null, resource_kind: null, resource_unit: null, plan_qty: null, ...extra });
const BASE = {
  budget_year: [year(2027, 'declare'), year(2026, 'issued', { fixed_total: '1000000', issued_at: '2026-03-01', due_date: '2026-01-15' })],
  budget_plan: [{ year: 2027, published: true, plan_at: '2026-11-20', plan_by_name: '虚构中心负责人', total: '1200000', modules: null, tiers: '' }, { year: 2026, published: true, plan_at: '2025-11-20', plan_by_name: null, total: '1000000', modules: null, tiers: '' }],
  budget_tier: [{ id: TIER, year: 2027, name: '甲档', amount: '300000', slots: 3, labor_ratio: null, limits: [], sort: 1, picked: 1, decided: 0 }, { id: 'tier26', year: 2026, name: '乙档', amount: '400000', slots: 2, labor_ratio: null, limits: [], sort: 1, picked: 1, decided: 1 }],
  tier_pick: [{ year: 2027, project_id: T1, project_name: '虚构课题甲', owner_name: '虚构课题负责人', tier_id: TIER, reason: '虚构理由', picked_at: '2026-11-25', decided_tier_id: null, decide_note: null, decided_at: null, total: '280000', drafts: 0, violation: null, meeting_on: null, decided_by_name: null, kind: 'renew', rejected: false, units: 0 },
    { year: 2026, project_id: T1, project_name: '虚构课题甲', owner_name: '虚构课题负责人', tier_id: 'tier26', reason: null, picked_at: '2025-11-25', decided_tier_id: 'tier26', decide_note: null, decided_at: '2025-12-20', total: '380000', drafts: 0, violation: null, meeting_on: '2025-12-20', decided_by_name: '虚构助理', kind: 'renew', rejected: false, units: 0 }],
  project_budget: [{ id: 'pb1', year: 2027, project_id: T1, status: 'submitted', return_note: null, submitted_at: '2026-12-01', submitted_by_name: '虚构课题负责人', issued_at: null },
    { id: 'pb2', year: 2026, project_id: T1, status: 'submitted', return_note: null, submitted_at: '2025-12-01', submitted_by_name: '虚构课题负责人', issued_at: '2026-03-01' }],
  budget_module: [{ id: 'm1', year: 2026, name: '虚构公共开支', code: 'PUB', amount: '100000', note: null, project_id: PUB, used: '0', owner_name: null }],
  module_topic: [{ year: 2026, project_id: PUB, name: '虚构公共开支', amount: '100000' }],
  project: [proj(T1, 'DEMO-T1', '虚构课题甲'), proj(T2, 'DEMO-T2', '虚构课题乙', { owner_name: '另一位' }), proj(PUB, 'PUB', '虚构公共开支', { kind: 'public', owner_id: null, owner_name: null }),
    proj(U1, 'DEMO-U1', '虚构研究单元', { layer: 'paper', parent_id: T1, parent_code: 'DEMO-T1', parent_name: '虚构课题甲' })],
  project_cap: [{ year: 2026, project_id: T1, amount: '400000', used: '380000' }, { year: 2026, project_id: T2, amount: '300000', used: '0' }],
  cap_request: [{ id: 'cr1', year: 2026, project_id: T1, project_name: '虚构课题甲', amount: '500000', reason: '虚构：要多买算力', status: 'pending', requester_name: '虚构课题负责人', decide_note: null, created_at: '2026-11-30', decided_at: null, cap: '400000', used: '380000' }],
  budget_shift: [{ id: 'sh1', year: 2026, project_id: U1, project_name: '虚构研究单元', from_line: 'l1', from_purpose: '虚构用途甲', to_line: 'l2', to_purpose: '虚构用途乙', amount: '50000', note: '虚构原因', status: 'pending', requester_name: '虚构课题负责人', decided_by_name: null, decide_note: null, created_at: '2026-12-01', decided_at: null, to_project_id: null, to_project_name: null }],
  line_exec: [line('00000000-0000-0000-0000-0000000000e1', 2026, T1, 200000, 150000, 100000), line('00000000-0000-0000-0000-0000000000e2', 2026, U1, 180000, 60000, 60000), line('00000000-0000-0000-0000-0000000000e3', 2026, PUB, 100000, 0, 0)],
  budget_line: [line('00000000-0000-0000-0000-0000000000f1', 2027, T1, 280000, 0, 0, { fixed: null })],
  budget_category: [{ id: CAT, code: 'C1', name: '虚构科目', labor: false, sort: 1, active: true }],
  topic_issue: [{ year: 2026, project_id: T1, code: 'DEMO-T1', name: '虚构课题甲', status: 'submitted', issued_at: '2026-03-01', issued_by_name: '虚构财务', issue_note: null, fixed: '380000', allocated: '380000', can_issue: false, can_unissue: false }],
};
FIX = BASE;
const now = '2026-12-08';
const y27 = BASE.budget_year[0], y26 = BASE.budget_year[1];
assert.equal(yearAt(y27, BASE.budget_plan[0], BASE.tier_pick.filter((k) => k.year === 2027), now), 2, '2027：方案已批准、课题申档中 → 第 02 步'); n++;
assert.equal(yearAt(y27, { ...BASE.budget_plan[0], published: false }, [], now), 1, '方案未批准 → 第 01 步'); n++;
assert.equal(yearAt(y27, BASE.budget_plan[0], BASE.tier_pick.filter((k) => k.year === 2027), '2027-01-16'), 3, '申报截止后 → 第 03 步'); n++;
for (const [stage, at] of [['fixed', 4], ['issued', 7], ['closed', 8], ['summary', 2]]) { assert.equal(yearAt(year(2027, stage), BASE.budget_plan[0], [], now), at, `${stage} → 第 0${at} 步`); n++; }

// ---------- 一、八步的内容 ----------
// 步骤条（native/progress.tsx 的 StepStrip）：sel 正在看，on 当前这一步，done 已完成
const stageCls = (h, i) => { const m = h.match(new RegExp(`<a href="#/budget-year/\\d{4}/0${i}"([^>]*)>(.*?)</a>`)); return m ? [/aria-current="step"/.test(m[1]) && 'sel', />当前</.test(m[2]) && 'on', />已完成</.test(m[2]) && 'done'].filter(Boolean).join(' ') : ''; };
for (const k of ['财务岗', '中心负责人']) {
  const me = ME[k], dir = k === '中心负责人';
  // 步骤条：八步都能点，2027 当前在第 02 步；没指定步的到当前这一步
  const h0 = page(me, 2027);
  for (let i = 1; i <= 8; i++) { assert.ok(h0.includes(`href="#/budget-year/2027/0${i}"`), `${k}：步骤条第 0${i} 步可以点`); n++; }
  assert.match(stageCls(h0, 2), /\bon\b/, `${k}：2027 走到第 02 步，亮第 02 步`); n++;
  assert.match(stageCls(h0, 2), /\bsel\b/, `${k}：没指定步的看当前这一步`); n++;
  assert.match(stageCls(h0, 1), /\bdone\b/, `${k}：已完成的第 01 步可以点回去`); n++;
  assert.ok(h0.includes('2027 年度预算') && h0.includes('<option value="2026">') , `${k}：页头选年度`); n++;
  assert.ok(h0.includes('>设置</button>'), `${k}：页头有设置`); n++;
  // 01 方案：原「总预算与档次」的测算、直接确定金额、档次；中心负责人有批准（已批准的是撤回）
  const h1 = page(me, 2027, '01');
  assert.match(stageCls(h1, 1), /\bsel\b/); n++;
  for (const s of ['测算依据', '直接确定金额的课题', '每个课题的实际币', '第 01 步 · 方案']) { assert.ok(h1.includes(s), `${k}：第 01 步有「${s}」`); n++; }
  assert.ok(!h1.includes('评定只评课题，由中心负责人决定'), `${k}：第 01 步不出评定`); n++;
  assert.equal(h1.includes('>撤回批准<'), dir, `${k}：撤回批准只有中心负责人有`); n++;
  // 02 申档：各课题申档（只读汇总，没有申请按钮）+ 原「预算编制」的全局部分和各课题明细
  const h2 = page(me, 2027, '02');
  for (const s of ['各课题申档', '本阶段工作', '经费来源核对', '按科目汇总', 'id="p-' + T1 + '"', '虚构课题甲']) { assert.ok(h2.includes(s), `${k}：第 02 步有「${s}」`); n++; }
  for (const s of ['申请立项', '申请延续', '改申请', '撤回申请']) { assert.ok(!h2.includes(`>${s}<`), `${k}：申档汇总只读，没有「${s}」`); n++; }
  assert.ok(h2.includes('退回重新填报'), `${k}：明细退回照旧在第 02 步`); n++;
  assert.ok(!h2.includes('下达至经费卡'), `${k}：下达不在第 02 步`); n++;
  // 03 评定：只有评定（评定中是评定表和确认评定完成）；定上限、下达不在这一步
  const h3 = page(me, 2027, '03');
  assert.ok(h3.includes('评定只评课题，由中心负责人决定'), `${k}：第 03 步有评定`); n++;
  assert.equal(h3.includes('>评定完成</button>'), dir, `${k}：确认评定完成只有中心负责人有`); n++;
  assert.ok(!h3.includes('各课题上限合计') && !h3.includes('下达至经费卡'), `${k}：第 03 步不再有定上限、下达`); n++;
  const h3b = page(me, 2026, '03');
  assert.ok(h3b.includes('评定结果') && h3b.includes('中心负责人已确认评定完成') && !h3b.includes('下达至经费卡'), `${k}：评定完成后第 03 步是只读摘要`); n++;
  // 04 核算：定上限、各课题核算情况、核算表（放到项目·科目上，0309；2026 年度学校已下达）
  const h4d = page(me, 2027, '04');
  assert.ok(h4d.includes('各课题上限合计') && h4d.includes('评定完成后在这里定上限、核算'), `${k}：评定中的年度，第 04 步有定上限和提示`); n++;
  assert.equal(h4d.includes('>设定上限<'), dir, `${k}：设定上限只有中心负责人有`); n++;
  const h4b = page(me, 2026, '04');
  assert.ok(h4b.includes('id="account-table"') && h4b.includes('各课题核算情况'), `${k}：第 04 步有核算表和各课题核算情况`); n++;
  assert.ok(!h4b.includes('>登记学校已下达<') && !h4b.includes('>年度整体下达<'), `${k}：第 04 步没有年度一级的下达`); n++;
  // 07 执行：各课题一行（档次、上限、核定、已承诺、已入账、待办），机动，提高上限和调剂的审批
  const h4 = page(me, 2026, '07');
  assert.match(stageCls(h4, 7), /\bon\b.*\bsel\b|\bsel\b.*\bon\b/, `${k}：2026 当前第 07 步`); n++;
  for (const s of ['<th>档次</th>', '<th class="r">上限</th>', '<th class="r">已承诺</th>', '<th class="r">已入账</th>', '<th>待办</th>', '乙档', '方案直接确定', '不设上限', '调剂待批 1 条', '提高上限待批：500,000.00', '机动（总预算减上限合计）', '待审批的预算调剂', '待审批的提高上限申请']) {
    assert.ok(h4.includes(s), `${k}：第 07 步有「${s}」`); n++;
  }
  // 课题甲连同研究单元：核定 380000，已用 210000、入账 160000 → 已承诺 50000；机动 = 总预算 1000000 − 上限合计 700000
  assert.ok(/虚构课题甲[\s\S]*?400,000\.00[\s\S]*?380,000\.00[\s\S]*?50,000\.00[\s\S]*?160,000\.00/.test(h4), `${k}：课题甲一行：上限、核定、已承诺、已入账（连同研究单元）`); n++;
  assert.ok(/机动（总预算减上限合计）[\s\S]*?300,000\.00/.test(h4), `${k}：机动 = 总预算 − 各课题上限合计`); n++;
  assert.equal((h4.match(/>同意</g) ?? []).length, dir ? 2 : 0, `${k}：调剂、提高上限的同意按钮只有中心负责人有`); n++;
  // 08 复盘：原「年度决算」，不再列待审批的调剂（在第 07 步）
  const h5 = page(me, 2026, '08');
  for (const s of ['按课题复盘', '年度决算', '核定数合计']) { assert.ok(h5.includes(s), `${k}：第 08 步有「${s}」`); n++; }
  assert.ok(!h5.includes('待审批的预算调剂'), `${k}：第 08 步不重复列调剂审批`); n++;
  assert.ok(page(me, 2027, '08').includes('2027 年度预算学校尚未下达'), `${k}：学校未下达的年度第 08 步只提示`); n++;
  // 设置：原「预算参数」
  const hs = page(me, 2027, 'settings');
  for (const s of ['预算科目', '启动新年度预算', '对应学校科目']) { assert.ok(hs.includes(s), `${k}：设置里有「${s}」`); n++; }
}
// 旧地址 #/budget、#/caps 来的按要办的事定步
const sel = (h) => [1, 2, 3, 4, 5, 6, 7, 8].find((i) => /\bsel\b/.test(stageCls(h, i)));
assert.equal(sel(page(ME.财务岗, 2027, '', 'from=budget')), 2, '#/budget/2027（申档中）→ 第 02 步'); n++;
FIX = { ...BASE, budget_year: [year(2027, 'fixed'), y26] };
assert.equal(sel(page(ME.财务岗, 2027, '', 'from=budget')), 4, '#/budget/2027（评定完成待核算，通知「去核算」）→ 第 04 步核算'); n++;
FIX = BASE;
assert.equal(sel(page(ME.财务岗, 2026, '', 'from=budget')), 2, '#/budget/2026（已下达、没有待核算的）→ 第 02 步'); n++;
assert.equal(sel(page(ME.中心负责人, 2026, '', 'from=caps')), 7, '#/caps/2026（有提高上限待批）→ 第 07 步执行'); n++;
assert.equal(sel(page(ME.中心负责人, 2027, '', 'from=caps')), 4, '#/caps/2027（没有待批）→ 第 04 步核算（定上限）'); n++;
assert.equal(sel(page(ME.财务岗, '', '')), 2, '不带年度的进最近的年度、当前这一步'); n++;
FIX = { ...BASE, budget_year: [] };
assert.ok(page(ME.财务岗, '', '').includes('启动新年度预算'), '还没有年度的，直接在页上启动'); n++;
FIX = BASE;

// ---------- 二、谁能进 ----------
const allowed = (k, inTopic = false) => new Set([...nav.navGroups(ME[k], inTopic, { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false }).flatMap((g) => [g.home, ...g.pages.map(([to]) => to), ...g.more.map(([to]) => to)]), ...nav.navSide(ME[k], inTopic).map(([to]) => to)]);
for (const k of ['财务岗', '中心负责人']) { assert.ok(allowed(k).has('/budget-year'), `${k}能进年度预算`); n++; }
for (const [k, inTopic] of [['成员', false], ['课题负责人', true]]) {
  const a = allowed(k, inTopic);
  assert.ok(!a.has('/budget-year'), `${k}进不了年度预算（main.tsx 不在 allowed 里的落回首页）`); n++;
  for (const to of ['/plan', '/budget', '/review']) { assert.ok(!a.has(to), `${k}：${to} 的成员视图已收进课题页「预算」一栏（第 3 步）`); n++; }
}
assert.ok(allowed('中心助理').has('/budget-year'), '中心助理能进年度预算（只看第 03 步，见 test/topic-page.test.mjs）'); n++;
const main = readFileSync('web/src/main.tsx', 'utf8');
// main.tsx 里换地址的那一句原样拿来算：movedRoute 照 nav-overview 的办法从 main.tsx 取出
const movedSrc = main.slice(main.indexOf('export function movedRoute'), main.indexOf('\n}\n', main.indexOf('export function movedRoute')) + 2).replace('export function movedRoute(route: string): string | null', 'return function (route)');
const movedRoute = new Function(movedSrc)();
const movedFor = (me, route) => movedRoute(route) ?? (me ? nav.budgetRoute(route, me) : null);
for (const k of ['成员', '课题负责人']) for (const to of ['/plan', '/budget', '/review', '/plan/2027', '/budget/2027', '/review/2026', '/caps']) { assert.ok(movedFor(ME[k], to)?.startsWith('/topic/mine/budget'), `${k}：${to} 跳到本人课题的「预算」一栏`); n++; }
for (const k of ['财务岗', '中心负责人']) for (const to of ['/plan', '/budget/2027', '/caps', '/review/2026', '/desk']) { assert.ok(movedFor(ME[k], to)?.startsWith('/budget-year'), `${k}：${to} 跳到年度预算`); n++; }
assert.ok(main.includes("const moved = movedRoute(route) ?? (me ? budgetRoute(route, me) ?? wageRoute(route, me) ?? financeRoute(route, me, inTopic) ?? sideRoute(route, me, inTopic) : null);"), '财务岗、中心负责人换到年度预算，其他人换到课题页'); n++;
assert.ok(readFileSync('web/src/native/registry.tsx', 'utf8').includes("if (r.current === '/budget-year') return <FinBudget me={me} year={r.byR?.[1] ?? ''} step={r.byR?.[2] ?? ''} query={r.byR?.[3] ?? ''} />;"), '年度预算有路由'); n++;
for (const r of ["current === '/budget' ?", "current === '/plan' ?", "current === '/review' ?"]) { assert.ok(!main.includes(r), `成员视图的路由已收掉：${r}`); n++; }
// 原组件照常能渲染（课题页「预算」一栏按本课题筛着用，见 test/topic-page.test.mjs）
FIX = { ...BASE, project: BASE.project.map((p) => ({ ...p, mine: p.id === T1 })), project_budget: [{ ...BASE.project_budget[0], status: 'draft' }, BASE.project_budget[1]] };
const ob = html(React.createElement(BudgetPage, { me: ME.课题负责人, start: '2027', only: T1 }));
for (const s of ['新增预算行', '整表导入', '>提交<']) { assert.ok(ob.includes(s), `课题页用的预算明细：有「${s}」`); n++; }
assert.ok(!ob.includes('本阶段工作') && !ob.includes('虚构课题乙'), '课题页用的预算明细：只看本课题，不出财务岗的部分'); n++;
const oa = html(React.createElement(PlanPage, { me: ME.中心助理, start: '2027', part: 'decide' }));
assert.ok(oa.includes('评定只评课题，由中心负责人决定') && !oa.includes('>定档<'), '中心助理：第 03 步只看，定档由中心负责人办（0713）'); n++;
FIX = { ...BASE, project: BASE.project.map((p) => ({ ...p, mine: p.id === T1 })), line_exec: BASE.line_exec.filter((l) => l.project_id === T1) };
const orv = html(React.createElement(Review, { me: { ...ME.课题负责人, id: TO }, start: '2026', only: T1 }));
assert.ok(orv.includes('提交预算期预算'), '课题页用的复盘：提交预算期预算照常'); n++;
FIX = BASE;

// ---------- 三、旧地址 ----------
const ID = '11111111-2222-3333-4444-555555555555';
for (const [from, to] of [
  ['/plan', '/budget-year/01'], ['/plan/2027', '/budget-year/2027/01'],
  ['/budget', '/budget-year?from=budget'], ['/budget/2027', '/budget-year/2027?from=budget'], [`/budget/2027?p=${ID}`, `/budget-year/2027?from=budget&p=${ID}`],
  ['/caps', '/budget-year?from=caps'], ['/caps/2026', '/budget-year/2026?from=caps'],
  ['/review', '/budget-year/08'], ['/review/2026', '/budget-year/2026/08'], ['/desk', '/budget-year/settings'],
]) { assert.equal(nav.budgetYearRoute(from), to, `${from} → ${to}`); n++; }
for (const r of ['/', '/budget-year', '/budget-year/2027/02', '/apply', '/project/x', '/s-finance', '/planx']) { assert.equal(nav.budgetYearRoute(r), null, `${r} 不跳`); n++; }
// 跳过去的地址 main.tsx 认得：年度、步、参数
const byRe = new RegExp(main.match(/const byR = route\.match\(\/(.+)\/\);/)[1]);
for (const [r, y, s, qq] of [['/budget-year/2027/03', '2027', '03', undefined], ['/budget-year?from=caps', undefined, undefined, 'from=caps'], [`/budget-year/2027?from=budget&p=${ID}`, '2027', undefined, `from=budget&p=${ID}`], ['/budget-year/settings', undefined, 'settings', undefined], ['/budget-year/2026/05', '2026', '05', undefined], ['/budget-year/2026/06', '2026', '06', undefined]]) {
  const m = r.match(byRe); assert.ok(m, `${r} 能解析`); assert.deepEqual([m[1], m[2], m[3]], [y, s, qq], `${r} 的年度、步、参数`); n++;
}
assert.ok(main.includes("const seg = seg0.split('?')[0];"), '#/budget-year?… 不带年度也认得'); n++;
// 数据库通知里的链接：#/budget/<年度> 不改，跳过去落在第 04 步核算（上面已核对 fixed 阶段 from=budget → 04）；按钮字 0308 改成「去核算」
const mig = readdirSync('supabase/migrations').map((f) => readFileSync('supabase/migrations/' + f, 'utf8')).join('\n');
assert.ok(/'#\/budget\/' \|\| new\.year, '去审核下达'/.test(mig) && mig.includes("$a$'去审核下达'$a$, $a$'去核算'$a$"), '数据库函数里的链接不改，靠跳转；按钮字改成去核算'); n++;

// ---------- 四、边栏、财务纵览「本组的页」 ----------
const fin = (k, inTopic = false) => nav.navGroups(ME[k], inTopic, { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false }).find((g) => g.key === 'finance');
for (const k of ['财务岗', '中心负责人']) {
  const g = fin(k);
  assert.deepEqual(g.pages[0], ['/budget-year', '年度预算'], `${k}：边栏「年度预算」指向新页`); n++;
  for (const to of ['/plan', '/budget', '/caps', '/review', '/desk']) { assert.ok(![...g.pages, ...g.more].some(([x]) => x === to), `${k}：本组的页不再列 ${to}（已在年度预算页内）`); n++; }
}
for (const [k, inTopic] of [['成员', false], ['课题负责人', true]]) {
  const more = fin(k, inTopic).more;
  assert.ok(!more.some(([to]) => to === '/plan' || to === '/budget'), `${k}：本组的页不再列年度档次、预算编制（第 3 步挪进课题页「预算」一栏）`); n++;
  assert.ok(!fin(k, inTopic).pages.some(([to]) => to === '/budget-year'), `${k}：边栏没有年度预算`); n++;
}
assert.deepEqual(fin('中心助理').pages.find(([to]) => to === '/budget-year'), ['/budget-year', '年度预算'], '中心助理：边栏有年度预算（只看第 03 步）'); n++;
for (const l of ['年度预算', '方案', '申档', '评定', '核算', '申请', '下达', '执行', '复盘', '设置']) { assert.ok(!/与|管理/.test(l), `「${l}」一项一个词`); n++; }
const by = readFileSync('web/src/pages/BudgetYear.tsx', 'utf8');
assert.ok(by.includes("export const STEP_NAMES: Record<BudgetStep, string> = { '01': t('方案'), '02': t('申档'), '03': t('评定'), '04': t('核算'), '05': t('申请'), '06': t('下达'), '07': t('执行'), '08': t('复盘'), settings: t('设置') };"), '八步和设置的名字'); n++;
// 页面用的视图都在 Worker 的白名单里
const worker = readFileSync('worker/src/index.ts', 'utf8');
const whitelist = worker.slice(worker.indexOf('export const VIEWS'), worker.indexOf(']);', worker.indexOf('export const VIEWS')));
for (const v of new Set([...by.matchAll(/\[\s*'([a-z_]+)'\s*\]/g)].map((m) => m[1]))) { assert.ok(whitelist.includes(`'${v}'`), `${v} 在 Worker 的 VIEWS 里`); n++; }
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['年度预算', '方案', '申档', '评定', '核算', '申请', '下达', '执行', '复盘', '设置', '各课题申档', '各课题核算情况']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }

// ---------- 五、站内链接与通知卡片 ----------
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []);
for (const f of walk('web/src')) {
  const s = readFileSync(f, 'utf8');
  assert.ok(!/#\/(caps|desk)\b/.test(s.replace(/\/\/.*$/gm, '')), `${f} 不再有指向 #/caps、#/desk 的链接`); n++;
}
// 待办在库里算（0342 todo_t1_home → my_todo_all → api.my_todo），首页照 api.my_todo 显示：用库里的虚构数据查各人的待办
{
  const todo = async (who, kinds) => (await as(ME[who].id, () => q('select kind, obj_id, link from api.my_todo where kind = any($1) order by kind, link', [kinds]))).map((r) => [r.kind, r.obj_id, r.link]);
  const [{ id: cat }] = await q('select id from budget_category order by id limit 1');
  // 2031 执行中：一条提高上限、一条调剂待审批
  await q("insert into budget_year(year, due_date, stage, issued_at) values (2031, '2031-01-15', 'issued', '2031-03-01')");
  const [{ id: b31 }] = await q("insert into project_budget(year, project_id, status, submitted_at, issued_at) values (2031, $1, 'submitted', '2031-01-10', '2031-02-01') returning id", [P1]);
  const [{ id: l1 }] = await q("insert into project_budget_line(budget_id, category_id, purpose, applied, fixed) values ($1, $2, '虚构用途一', 100000, 100000) returning id", [b31, cat]);
  const [{ id: l2 }] = await q("insert into project_budget_line(budget_id, category_id, purpose, applied, fixed) values ($1, $2, '虚构用途二', 100000, 100000) returning id", [b31, cat]);
  const [{ id: cr }] = await q("insert into cap_request(year, project_id, amount, reason, status, requested_by) values (2031, $1, 300000, '虚构理由', 'pending', $2) returning id", [P1, TO]);
  const [{ id: sh }] = await q("insert into budget_shift(year, project_id, from_line, to_line, amount, note, status, requested_by) values (2031, $1, $2, $3, 50000, '虚构说明', 'pending', $4) returning id", [P1, l1, l2, TO]);
  assert.deepEqual(await todo('中心负责人', ['cap_request', 'budget_shift']), [['budget_shift', sh, '#/budget-year/2031/07'], ['cap_request', cr, '#/budget-year/2031/07']], '待办：提高上限、调剂的审批进第 07 步执行'); n++;
  for (const k of ['财务岗', '课题负责人']) { assert.deepEqual(await todo(k, ['cap_request', 'budget_shift']), [], `待办：${k}没有提高上限、调剂的审批`); n++; }
  // 2032 评定完成：课题已提交、未核算
  await q("insert into budget_year(year, due_date, stage) values (2032, '2032-01-15', 'fixed')");
  const [{ id: b32 }] = await q("insert into project_budget(year, project_id, status, submitted_at) values (2032, $1, 'submitted', '2032-01-10') returning id", [P1]);
  assert.deepEqual(await todo('财务岗', ['budget_issue_wait']), [['budget_issue_wait', b32, '#/budget-year/2032/04']], '待办：待核算进第 04 步核算'); n++;
  assert.deepEqual(await todo('课题负责人', ['budget_issue_wait']), [], '待办：课题负责人没有待核算'); n++;
  // 2033 申报中：课题负责人的待申报；退回后是已退回，都进课题页「预算」一栏
  await q("insert into budget_year(year, due_date, stage) values (2033, '2033-01-15', 'declare')");
  assert.deepEqual(await todo('课题负责人', ['budget_declare', 'budget_returned']), [['budget_declare', P1, `#/topic/${P1}/budget/2033`]], '待办：课题负责人的待申报进课题页「预算」一栏'); n++;
  await q("insert into project_budget(year, project_id, status, return_note) values (2033, $1, 'returned', '虚构退回原因')", [P1]);
  assert.deepEqual(await todo('课题负责人', ['budget_declare', 'budget_returned']), [['budget_returned', P1, `#/topic/${P1}/budget/2033`]], '待办：已退回进课题页「预算」一栏'); n++;
}
assert.ok(readFileSync('web/src/main.tsx', 'utf8').includes('budgetRoute(route, me)') && readFileSync('web/src/nav.ts', 'utf8').includes("topicHref(p && /^[\\w-]+$/.test(p) ? p : 'mine', 'budget', year)"), '财务岗进年度预算，成员进本人课题的预算一栏'); n++;
const pj = ['TopicPage', 'panes'].map((f) => readFileSync(`web/src/native/topic/${f}.tsx`, 'utf8')).join('\n');
assert.ok(pj.includes("staff && y && <Button href={yearHref(year, run ? '07' : y.stage === 'declare' ? '02' : '04', `p=${r.id}`)}>{t('到年度预算')}"), '课题页：财务岗、中心负责人有「到年度预算」，定位到本课题'); n++;
assert.ok(pj.includes('askAct(r, year, cap)') && pj.includes('shift_budget'), '课题页：申请提高上限、调剂在课题页「预算」一栏'); n++;
const apply = readFileSync('web/src/pages/Apply.tsx', 'utf8');
assert.ok(apply.includes("href={topicHref(p.id, 'budget', year)}>{t('到课题页办理')}") && apply.includes("href={yearHref(year, '01')}"), '立项：已有课题的延续进课题页办理，财务岗的方案链接进年度预算'); n++;
// 通知卡片：评定、预算类通知按课题落到「预算」一栏（#/topic/mine 由课题页转到本人课题），定档待处理进第 03 步，评定完成转入核算进第 04 步
assert.ok(worker.includes("[/评定/, '年度评定', '/topic/mine/budget/{year}']") && worker.includes("[/预算/, '年度预算', '/topic/mine/budget/{year}']") && worker.includes("[/定档待处理/, '年度评定', '/budget-year/{year}/03']") && worker.includes("[/评定完成，转入(核算|下达)/, '年度核算', '/budget-year/{year}/04']"), '通知卡片指向课题页「预算」一栏和年度预算第 03、04 步'); n++;
assert.ok(!/'\/(caps|desk|plan|budget|review)'/.test(worker), '通知卡片不指向 #/caps、#/desk、#/plan、#/budget、#/review'); n++;

console.log(`budget-year：${n} 项断言全部通过`);
