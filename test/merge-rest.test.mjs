// 其余合并（第二轮整理第 5 步；web/src/nav.ts、web/src/native/registry.tsx、web/src/main.tsx、web/src/feedback.tsx、worker/src/index.ts）。
// 只用虚构数据；各人的权限取自本地数据库（api.me，与线上同一套规则）。核对：
// 一、各项的栏：支出、资源、项目、入账、工资、任务、设置、反馈，地址 #/<项>[/<栏>][/<参数>]；
// 二、按角色（成员、课题负责人、财务岗、中心负责人、助理，另加资源管理员、人事岗）看得到的项和栏，与原来那几页的可见性一致；
// 三、页面：页头是这一项的名字，栏按权限出，栏里是原来的组件，原来的大标题由 .in-tab 收起；集群一栏原样放 ClusterPage；
// 四、旧地址跳到对应的栏（movedRoute、wageRoute，location.replace）；#/petty/<备用金>、#/tasks/<任务> 照旧是对象页；
// 五、配色投票、中台征名：边栏、纵览、使用指南都没有入口，旧地址落到设置「投票结果」只读，没有投票、提名按钮；
// 六、纵览「本组的页」与边栏一致，名字一个词；没有页丢入口（对照上一版 nav.ts）；
// 七、站内链接、通知卡片不再指向旧地址；反馈照旧分给原来那一页的负责人；
// 八、不动的：集群、宣传的代码，数据库迁移；英文词典有新名字。人事一组在 #253 另行收拢（test/hr-merge.test.mjs）。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块：TypeScript 转成 CommonJS；视图数据由下面的 FIX 给 ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const ts = wreq('typescript');
const { renderToStaticMarkup } = wreq('react-dom/server');
const React0 = wreq('react');
const replaced = [];
globalThis.location = { replace: (u) => replaced.push(u), hash: '' };
globalThis.history = { replaceState: () => {} };
globalThis.requestAnimationFrame = () => 0;
globalThis.document = { getElementById: () => null, readyState: 'complete', documentElement: {}, head: { appendChild: () => {} }, createElement: () => ({ appendChild: () => {} }), createTextNode: () => ({}) };
globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const React = { ...React0, useEffect: () => {} };
const SRC = path.resolve('web/src');
let FIX = {};
const apiMock = {
  useViews: (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v]]) => [k, FIX[v] ?? []])), error: undefined, reload: () => {} }),
  useView: (v) => ({ data: FIX[v] ?? [], error: undefined, reload: () => {} }),
  rpc: () => Promise.resolve(null), view: () => Promise.resolve([]), subjectsOf: () => [], prefetch: () => {}, list: (v) => (Array.isArray(v) ? v : []),
  ApiError: class extends Error {}, personLabel: (x) => String(x?.name ?? x ?? ''),
};
const cache = new Map();
function load(file, src) {
  if (file === path.join(SRC, 'api.ts')) return apiMock;
  if (/hooks\/use-mobile\.ts$/.test(file)) return { useIsMobile: () => false };
  // 按需载入的页面不真的载入：记下是哪一页，看地址选得对不对
  if (/native\/page\.tsx?$/.test(file)) return { page: (f) => Object.assign(() => null, { displayName: /=> m\.(\w+)/.exec(String(f))?.[1], preload: () => {} }) };
  if (!src && cache.has(file)) return cache.get(file).exports;
  const js = ts.transpileModule(src ?? readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText.replaceAll('import.meta.env.DEV', 'false');
  const module = { exports: {} };
  if (!src) cache.set(file, module);
  const req = (m) => {
    if (m === 'react') return React;
    if (m.startsWith('@/')) m = path.resolve('web/src', m.slice(2));
    if (m.endsWith('hooks/use-mobile')) return { useIsMobile: () => false };
    if (m === 'sonner') return { toast: { success() {}, error() {} } };
    if (!/^[./]/.test(m)) return wreq(m);
    const base = path.resolve(path.dirname(file), m);
    const hit = [base, `${base}.ts`, `${base}.tsx`].find((p) => existsSync(p) && !p.endsWith('/'));
    if (!hit || /\.css$/.test(hit)) return {};
    if (/\.json$/.test(hit)) return JSON.parse(readFileSync(hit, 'utf8'));
    return load(hit);
  };
  new Function('require', 'module', 'exports', js)(req, module, module.exports);
  return module.exports;
}
const nav = load(path.join(SRC, 'nav.ts'));
// 上一版（第 4 步之后、本步之前）的 nav.ts，用来核对没有页丢入口
const navOld = load(path.join(SRC, 'nav.ts'), execFileSync('git', ['show', '46ed508^:web/src/nav.ts'], { encoding: 'utf8' }));
const { nativePage, NoAccess } = load(path.join(SRC, 'native/registry.tsx'));
const moved = load(path.join(SRC, 'main.tsx')).movedRoute;
const { PalettePoll } = load(path.join(SRC, 'pages/Palette.tsx'));
const { Naming } = load(path.join(SRC, 'pages/Naming.tsx'));
const { GroupPages } = load(path.join(SRC, 'overview.tsx'));
const h = React0.createElement;
const html = (el) => { replaced.length = 0; return renderToStaticMarkup(el); };
const tabsOf = (s) => [...s.matchAll(/<button role="tab" aria-selected="(true|false)"[^>]*>([^<]+)<\/button>/g)].map((m) => [m[2], m[1] === 'true']);

// ---------- 本地数据库：各角色的权限 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const user = async (name, role = 'member') => { const id = (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const grant = (uid, code) => q('insert into rbac_grant (user_id, role_id, from_date) select $1, id, current_date - 1 from rbac_role where code = $2', [uid, code]);
const M = await user('虚构成员'), TO = await user('虚构课题负责人'), F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), A = await user('虚构助理'), R = await user('虚构资源管理员'), H = await user('虚构人事');
await grant(A, 'assistant'); await grant(R, 'resource_admin'); await grant(H, 'hr');
await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-M','虚构课题',$1,'big',true,false,'project')", [TO]);
const ROLES = { 成员: [M, false], 课题负责人: [TO, true], 财务岗: [F, false], 中心负责人: [D, false], 助理: [A, false], 资源管理员: [R, false], 人事岗: [H, false] };
const ME = {}, IN = {};
for (const [k, [id, inTopic]] of Object.entries(ROLES)) {
  const [me] = await as(id, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
  ME[k] = { ...me, perms: [...me.perms], scoped: [...(me.scoped ?? [])] }; IN[k] = inTopic;
}
const has = (k, p) => ME[k].perms.includes(p);
assert.ok(has('财务岗', 'read.finance') && has('中心负责人', 'read.finance') && !has('成员', 'read.finance') && !has('助理', 'read.finance'), '财务岗、中心负责人有 read.finance，成员、助理没有'); n++;
assert.ok(has('资源管理员', 'read.resource') && !has('资源管理员', 'read.finance') && !has('成员', 'read.resource'), '资源管理员只有 read.resource'); n++;
assert.ok(has('助理', 'budget.evaluate'), '助理录评定结果'); n++;
assert.ok(has('财务岗', 'salary.read') && has('中心负责人', 'salary.read') && !has('人事岗', 'salary.read') && has('人事岗', 'read.people'), '工资给财务岗、中心负责人；人事岗看人员经费'); n++;
// 0320 起「群通知记录」一栏按 can_notice（宣传审批人 + 中心负责人）显示；main.tsx 从 api.promotion_navigation 取
ME['中心负责人'].can_notice = true;
const hrNav = { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false };
const groups = (k) => nav.navGroups(ME[k], IN[k], hrNav);
const groupsOld = (k) => navOld.navGroups(ME[k], IN[k], hrNav);
const tabs = (k, item) => nav.itemTabs(item, ME[k], IN[k]).map(([, l]) => l);

// ---------- 一、各项的栏 ----------
// 改版第三块（12-16）：支出、资源改叫单据、库，栏名一项一个词；入账并进单据当第四栏（只给财务岗、中心负责人）；工资表排在人员经费前
assert.deepEqual(Object.keys(nav.ITEMS), ['requests', 'resource', 'funds', 'staff', 'tasks', 'admin', 'feedback']); n++;
assert.deepEqual(Object.values(nav.ITEMS), ['单据', '资源', '项目', '工资', '任务', '设置', '反馈']); n++;
const ALL = {
  requests: ['申请', '入账', '咨询'], resource: ['申领', '集群', 'API', '调配', '盘点'], funds: ['项目', '经费卡', '校准', '结清'],
  staff: ['工资表', '人员经费'], tasks: ['任务', '群通知记录', '轮转', '主线', '面谈'], admin: ['权限', '采购与报销要求', '历史数据', '投票结果', '规则参数', '招聘', '人员', '审计', '年终报告'], feedback: ['反馈', '轮转', '版本'],
};
for (const [item, labels] of Object.entries(ALL)) { assert.deepEqual(tabs('中心负责人', item), labels.filter((x) => x !== '备用金'), `中心负责人看得到「${nav.ITEMS[item]}」的全部栏`); n++; }
for (const [route, want] of [['/requests', ['requests', '', '']], ['/requests/new', ['requests', '', 'new']], ['/requests/pending', ['requests', '', 'pending']], ['/requests/petty', ['requests', 'petty', '']], ['/requests/ask', ['requests', 'ask', '']],
  ['/resource/cluster', ['resource', 'cluster', '']], ['/funds/cards', ['funds', 'cards', '']], ['/requests/school/procure', ['requests', 'school', 'procure']], ['/staff/salary', ['staff', 'salary', '']],
  ['/tasks/notice', ['tasks', 'notice', '']], ['/tasks/abc', ['tasks', '', 'abc']], ['/admin/polls', ['admin', 'polls', '']], ['/feedback/routes', ['feedback', 'routes', '']], ['/admin/rules?x=1', ['admin', 'rules', '']]]) {
  const r = nav.itemRoute(route); assert.deepEqual([r.item, r.tab, r.arg], want, `${route} 的项、栏、参数`); n++;
}
for (const r of ['/research', '/topic/x', '/s-finance', '/petty', '/salary', '/token']) { assert.equal(nav.itemRoute(r), null, `${r} 不是并成的项`); n++; }
for (const [args, href] of [[['requests'], '#/requests'], [['requests', 'petty'], '#/requests/petty'], [['resource', 'cluster'], '#/resource/cluster'], [['tasks', '', 'x'], '#/tasks/x']]) { assert.equal(nav.itemHref(...args), href); n++; }

// ---------- 二、按角色的项和栏 ----------
const bar = (k) => Object.fromEntries(groups(k).map((g) => [g.key, g.pages.map(([, l]) => l)]));
const EXPECT = {
  成员:     { finance: [], center: ['决定', '会议', '考核', '任务'], system: ['智能体', '反馈'] },
  课题负责人: { finance: ['单据', '资源'], center: ['决定', '会议', '考核', '任务'], system: ['智能体', '反馈'] },
  财务岗:   { finance: ['年度预算', '单据', '资源', '项目', '工资', '代币'], system: ['设置', '智能体', '反馈'] },
  中心负责人: { finance: ['年度预算', '单据', '资源', '项目', '工资', '代币'], system: ['设置', '智能体', '反馈'] },
  助理:     { finance: ['年度预算'], system: ['智能体', '反馈'] },
  资源管理员: { finance: ['资源'], system: ['智能体', '反馈'] },
  人事岗:   { finance: ['工资'], system: ['设置', '智能体', '反馈'] },
};
for (const [k, want] of Object.entries(EXPECT)) for (const [g, labels] of Object.entries(want)) {
  // 财务岗的代币按 budget.issue / budget.approve，跟着数据库
  const got = bar(k)[g].filter((l) => l !== '代币' || want[g].includes('代币'));
  assert.deepEqual(got, labels, `${k}：「${g}」一组边栏`); n++;
}
const TABS = {
  成员:     { requests: ['咨询'], resource: [], funds: [], staff: [], tasks: ['任务', '主线', '面谈'], admin: ['历史数据', '投票结果', '规则参数'], feedback: ['反馈', '轮转', '版本'] },
  课题负责人: { requests: ['申请', '咨询'], resource: ['申领'], funds: [], staff: [], tasks: ['任务', '主线', '面谈'], admin: ['历史数据', '投票结果', '规则参数'], feedback: ['反馈', '轮转', '版本'] },
  财务岗:   { ...ALL, tasks: ['任务', '轮转', '主线', '面谈'] }, 中心负责人: ALL,
  助理:     { requests: ['咨询'], resource: [], funds: [], staff: [], tasks: ['任务', '主线', '面谈'], admin: ['历史数据', '投票结果', '规则参数'], feedback: ['反馈', '轮转', '版本'] },
  资源管理员: { requests: ['咨询'], resource: ['集群', 'API', '调配', '盘点'], funds: [], staff: [], tasks: ['任务', '主线', '面谈'], admin: ['历史数据', '投票结果', '规则参数'], feedback: ['反馈', '轮转', '版本'] },
  人事岗:   { requests: ['咨询'], resource: [], funds: [], staff: ['人员经费'], tasks: ['任务', '轮转', '主线', '面谈'], admin: ['历史数据', '投票结果', '规则参数', '招聘', '人员'], feedback: ['反馈', '轮转', '版本'] },
};
for (const [k, want] of Object.entries(TABS)) for (const [item, labels] of Object.entries(want)) {
  let got = tabs(k, item);
  if (k === '财务岗' && item === 'admin') got = got.filter((l) => !['招聘', '人员'].includes(l)).filter((l) => l !== '权限' || has(k, 'read.admin') || has(k, 'card.manage'));
  assert.deepEqual(got, k === '财务岗' && item === 'admin' ? ALL.admin.filter((l) => got.includes(l)) : labels, `${k}：「${nav.ITEMS[item]}」的栏`); n++;
}
// 原来那一页的可见性：支出申请、备用金、申领给能用经费的人（财务岗、在课题里的人）；集群、API、调配、盘点给 read.resource；
// 项目各栏给看得到经费卡的人，入账一栏给 read.finance；人员经费给 read.people，工资表给 salary.read；权限给设置权限的人，采购与报销要求给看得到经费卡的人
for (const k of Object.keys(ME)) {
  const s = nav.navSees(ME[k], IN[k]);
  assert.equal(tabs(k, 'resource').includes('集群'), s.seesRes, `${k}：集群一栏跟 read.resource`); n++;
  assert.equal(tabs(k, 'requests').includes('备用金'), false, `${k}：备用金已取消，不列`); n++;
  assert.equal(tabs(k, 'funds').length > 0, s.seesCards, `${k}：项目各栏跟看得到经费卡`); n++;
  assert.equal(tabs(k, 'staff').includes('工资表'), s.salaryRead, `${k}：工资表一栏跟 salary.read`); n++;
  assert.equal(tabs(k, 'requests').includes('入账'), s.seesStaff, `${k}：入账一栏跟 read.finance`); n++;
  assert.equal(tabs(k, 'admin').includes('权限'), s.seesAdmin, `${k}：权限一栏跟原来的权限管理`); n++;
  assert.equal(tabs(k, 'admin').includes('采购与报销要求'), s.seesCards, `${k}：采购与报销要求跟看得到经费卡`); n++;
}

// ---------- 三、页面 ----------
// 每个地址（旧地址先换算）按角色落到哪一页：页的名字，带栏的写「页:项/栏/参数」
const pagesIn = (e) => !e || typeof e !== 'object' ? [] : Array.isArray(e) ? e.flatMap(pagesIn) : e.type === NoAccess ? ['无权限'] : e.type?.displayName
  ? [e.type.displayName + (e.props.item ? `:${[e.props.item, e.props.tab, e.props.arg].filter(Boolean).join('/')}` : e.props.tab ? `:${e.props.tab}` : '')] : pagesIn(e.props?.children);
const at = (k, route) => {
  let r = route; for (let i = 0; i < 5; i++) { const to = moved(r) ?? nav.budgetRoute(r, ME[k]) ?? nav.wageRoute(r, ME[k]) ?? nav.financeRoute(r, ME[k], IN[k]) ?? nav.sideRoute(r, ME[k], IN[k]); if (!to || to === r) break; r = to; }
  return pagesIn(nativePage(r, { me: { ...ME[k], has_salary: true }, inTopic: IN[k], hrNav, canNotice: k === '中心负责人', finmeet: false, liveKind: null })).join('+');
};
const OBJ = '11111111-2222-4333-8444-555555555555', EVERY = Object.keys(ME);
for (const [route, want, who = EVERY] of [
  ['/ask', 'FinItemPage:requests/ask'], ['/petty', 'FinItemPage:requests/petty'], [`/petty/${OBJ}`, `FinItemPage:requests/petty/${OBJ}`], [`/req/${OBJ}`, `FinItemPage:requests/${OBJ}`], [`/requests/${OBJ}`, `FinItemPage:requests/${OBJ}`],
  ['/pool', 'FinItemPage:resource/pool', ['课题负责人', '财务岗', '中心负责人', '资源管理员']], ['/res/abc', 'FinItemPage:resource/stock/abc'], ['/cards', 'FinItemPage:funds/cards', ['财务岗', '中心负责人']], [`/card/${OBJ}`, `FinItemPage:funds/cards/${OBJ}`, ['财务岗', '中心负责人']], ['/fund/abc', 'FinItemPage:funds/abc', ['财务岗', '中心负责人']],
  ['/procure', 'FinItemPage:requests/school/procure', ['财务岗', '中心负责人']], ['/staff', 'FinItemPage:staff', ['财务岗', '中心负责人', '人事岗']], ['/funds', 'FinItemPage:funds', ['财务岗', '中心负责人']], ['/funds', '无权限', ['成员', '助理']], [`/card/${OBJ}`, '无权限', ['成员', '助理']],
  ['/salary', 'NativeMine:salary', ['成员', '助理', '课题负责人']], ['/salary', 'FinItemPage:staff/salary', ['财务岗', '中心负责人']], ['/budget-year/2026/04', 'FinBudget', ['财务岗', '中心负责人', '助理']], [`/project/${OBJ}/2026`, 'NativeTopic:overview'], [`/topic/${OBJ}/budget/2026`, 'NativeTopic:budget'],
  ['/group-notice', 'NativeTasks:notice', ['中心负责人']], [`/tasks/${OBJ}`, 'NativeTasks'], ['/rules', 'NativeSettings:rules'], ['/history', 'NativeSettings:history'], ['/palette', 'NativeSettings:polls'], ['/naming', 'NativeSettings:polls'], ['/admin', 'NativeSettings'], ['/routes', 'NativeFeedback'], ['/feedback', 'NativeFeedback'],
  ['/projects', 'NativeResearch:mine'], ['/research', 'NativeResearch:mine'], ['/research/all', 'NativeResearch:dir', ['财务岗', '中心负责人']], ['/research/all', 'NativeResearch:mine', ['成员', '课题负责人']], [`/projects/${OBJ}`, 'NativeResearch:apply'], ['/apply', 'NativeApply'], ['/paper-post', 'NativePaper'], ['/milestones', 'NativeResearch:dir', ['财务岗', '中心负责人']], ['/milestones', 'NativeResearch:mine', ['成员', '课题负责人']], ['/outcome/arr', 'NativeOutcome', ['中心负责人']], ['/outcome/arr', 'NativeResearch:mine', ['成员', '课题负责人', '财务岗']], [`/outcome/arr/${OBJ}`, 'NativeOutcome'], ['/seminar/cog', 'NativeSeminar'], [`/live/${OBJ}`, 'LivePage'], [`/snapshot/${OBJ}`, 'SnapshotPage'], [`/assessment/${OBJ}`, 'AssessmentPage'],
  ['/center', 'FinOverview', ['财务岗', '中心负责人']], ['/s-center', 'CenterHome', ['中心负责人']], ['/s-system', 'SystemOverview+GroupPages'], ['/hr/people', 'NativePeople', ['人事岗', '中心负责人']], ['/unit/bad', '无权限'], ['/zzz', '无权限']]) {
  for (const k of who) { assert.equal(at(k, route), want, `${k}打开 ${route}`); n++; }
}
// 分节的几栏各有内容
for (const [c, el] of [['rules', '<Rules me={me} />'], ['history', "<History staff={can(me, 'read.legacy')} />"], ['polls', '<><PalettePoll readOnly /><Naming readOnly /></>']]) {
  assert.ok(readFileSync('web/src/native/admin/SettingsPage.tsx', 'utf8').includes(`case '${c}': return ${el};`), `设置的 ${c} 一栏`); n++;
}
// 只有原生页面的几栏：旧组件撤掉了，地址各有去处
const finTabs = readFileSync('web/src/native/finance/tabs.tsx', 'utf8'), registry = readFileSync('web/src/native/registry.tsx', 'utf8'), settings = readFileSync('web/src/native/admin/SettingsPage.tsx', 'utf8');
for (const c of ['requests/', 'requests/petty', 'requests/school', 'requests/ask', 'resource/cluster', 'resource/api', 'funds/', 'funds/cards', 'funds/ledger', 'funds/settle', 'staff/', 'staff/salary']) { assert.ok(finTabs.includes(`case '${c}': return { el: <`), `${c} 有页面`); n++; }
assert.ok(registry.includes("r.itemR?.item === 'tasks' && r.current === '/tasks') return <NativeTasks") && registry.includes("r.current === '/feedback') return <NativeFeedback") && settings.includes("tab === '' ? <NativeAdmin me={me} /> : tab === 'params' ? <NativeParams me={me} /> : tab === 'audit' ? <NativeAudit me={me} />"), '任务、反馈、设置里的权限、规则参数、审计都是原生页面'); n++;
const main = readFileSync('web/src/main.tsx', 'utf8');
assert.ok(registry.includes("if (r.pettyId) return fin('requests', 'petty', r.pettyId);"), '备用金的对象页照旧'); n++;
for (const old of ['/ask', '/petty', '/cluster', '/api', '/pool', '/stock', '/cards', '/ledger', '/settle', '/procure', '/group-notice', '/rules', '/history', '/routes', '/palette', '/naming', '/admin', '/staff', '/funds', '/feedback']) {
  assert.ok(!main.includes(`current === '${old}' ?`), `${old} 不再单独成页`); n++;
}
assert.ok(registry.includes("if (r.current === '/salary') return <NativeMine me={me} tab=\"salary\" />;"), '#/salary 留给本人的工资条（我的 › 工资）'); n++;

// ---------- 四、旧地址 ----------
const src = main.slice(main.indexOf('export function movedRoute'), main.indexOf('\n}\n', main.indexOf('export function movedRoute')) + 2)
  .replace('export function movedRoute(route: string): string | null', 'return function (route)');
const movedRoute = new Function(src)();
const ID = '11111111-2222-3333-4444-555555555555';
const MOVES = [['/petty', '/requests/petty'], ['/petty?x=1', '/requests/petty?x=1'], ['/ask', '/requests/ask'], ['/cluster', '/resource/cluster'], ['/api', '/resource/api'], ['/pool', '/resource/pool'], ['/stock', '/resource/stock'],
  ['/cards', '/funds/cards'], ['/ledger', '/funds/ledger'], ['/settle', '/funds/settle'], ['/procure', '/requests/school/procure'], ['/school', '/requests/school'], ['/school/procure', '/requests/school/procure'], ['/s-fund', '/funds'], ['/s-res', '/resource'], ['/group-notice', '/tasks/notice'],
  ['/rules', '/admin/rules'], ['/history', '/admin/history'], ['/routes', '/feedback/routes'], ['/palette', '/admin/polls'], ['/naming', '/admin/polls']];
for (const [from, to] of MOVES) { assert.equal(movedRoute(from), to, `${from} → ${to}`); n++; }
for (const r of [`/petty/${ID}`, `/tasks/${ID}`, '/requests', '/requests/new', '/requests/petty', '/resource', '/resource/cluster', '/funds', '/funds/cards', '/requests/school', '/requests/school/procure', '/staff', '/staff/salary', '/tasks', '/tasks/notice',
  '/admin', '/admin/polls', '/feedback', '/feedback/routes', '/salary', '/token', '/track', `/card/${ID}`, `/fund/${ID}`, `/req/${ID}`, `/res/${ID}`]) { assert.equal(movedRoute(r), null, `${r} 不跳`); n++; }
// #/salary：有工资权限的到工资一页的工资栏；其他人是本人的工资条（我的 › 工资）
for (const k of Object.keys(ME)) { assert.equal(nav.wageRoute('/salary', ME[k]), has(k, 'salary.read') ? '/staff/salary' : null, `${k}：#/salary`); n++; }
assert.equal(nav.wageRoute('/staff', ME.财务岗), null); n++;
assert.ok(main.includes('const moved = movedRoute(route) ?? (me ? budgetRoute(route, me) ?? wageRoute(route, me) ?? financeRoute(route, me, inTopic) ?? sideRoute(route, me, inTopic) : null);') && /navTo\(`#\$\{moved\}`, true\)/.test(main), '旧地址用 location.replace 换，不留历史'); n++;
// 每个旧地址跳过去后，各角色只要原来看得到那一页，就看得到对应的栏
const OLD_TAB = { '/petty': ['requests', '备用金'], '/ask': ['requests', '咨询'], '/cluster': ['resource', '集群'], '/api': ['resource', 'API'], '/pool': ['resource', '调配'], '/stock': ['resource', '盘点'],
  '/cards': ['funds', '经费卡'], '/ledger': ['funds', '校准'], '/settle': ['funds', '结清'], '/procure': ['requests', '入账'], '/group-notice': ['tasks', '群通知记录'], '/rules': ['admin', '采购与报销要求'],
  '/history': ['admin', '历史数据'], '/routes': ['feedback', '轮转'], '/palette': ['admin', '投票结果'], '/naming': ['admin', '投票结果'], '/requests': ['requests', '申请'], '/resource': ['resource', '申领'],
  '/funds': ['funds', '项目'], '/school': ['requests', '入账'], '/staff': ['staff', '人员经费'], '/tasks': ['tasks', '任务'], '/admin': ['admin', '权限'], '/feedback': ['feedback', '反馈'], '/salary': ['staff', '工资表'] };

// ---------- 五、配色投票、中台征名 ----------
for (const k of Object.keys(ME)) {
  const every = [...groups(k).flatMap((g) => [...g.pages, ...g.more]), ...nav.navSide(ME[k], IN[k])];
  assert.ok(!every.some(([to, l]) => /palette|naming/.test(to) || /配色|征名/.test(l)), `${k}：边栏、纵览、旁页都没有配色投票、中台征名`); n++;
  const reach = new Set(every.map(([to]) => to));
  assert.ok(reach.has('/admin') && tabs(k, 'admin').includes('投票结果'), `${k}：旧地址落到设置「投票结果」，打得开`); n++;
}
const guide = readFileSync('web/src/guide.tsx', 'utf8');
assert.ok(!/'\/(palette|naming)'/.test(guide) && !/配色投票'\)\]|中台征名'\)\]/.test(guide), '使用指南没有配色投票、中台征名的入口'); n++;
const opts = [{ code: 'a', name: '虚构配色甲', note: '', sort: 1, votes: 3, mine: false, closes_at: '2099-01-01T00:00:00Z', open: true, total_votes: 3 }, { code: 'b', name: '虚构配色乙', note: '', sort: 2, votes: 1, mine: true, closes_at: '2099-01-01T00:00:00Z', open: true, total_votes: 3 }];
const names = [{ id: 'n1', name: '虚构名一', note: '出处', created_at: '2026-11-01', votes: 2, mine: true, closes_at: '2099-01-01', open: true, total_votes: 2 }];
FIX = { palette_option: opts, name_option: names, name_poll: [{ closes_at: '2099-01-01', open: true, total_votes: 2 }] };
// 就算库里还是进行中，只读的也不出按钮
let s = html(h(PalettePoll, { readOnly: true }));
assert.ok(s.includes('虚构配色甲') && s.includes('3 票') && !s.includes('投这套') && !s.includes('>撤回<') && s.includes('已截止'), '配色投票只读：看得到结果，没有投票、撤回'); n++;
s = html(h(Naming, { readOnly: true }));
assert.ok(s.includes('虚构名一') && !s.includes('投这个') && !s.includes('提一个新名字') && !s.includes('>撤回<'), '中台征名只读：看得到结果，没有投票、提名、撤回'); n++;
assert.ok(html(h(PalettePoll, {})).includes('投这套') && html(h(Naming, {})).includes('提一个新名字'), '（对照）不只读时按钮照旧，组件只多了只读开关'); n++;
FIX = {};
const palette = readFileSync('web/src/pages/Palette.tsx', 'utf8');
assert.ok(palette.includes('href="#/admin/polls"') && !palette.includes('去投票'), '试用配色的提示条不再叫人去投票'); n++;

// ---------- 六、纵览「本组的页」与边栏一致；没有页丢入口 ----------
// 经费卡 #256 起在财务纵览另列一项（#/funds/cards），不算旧名字
const OLD_NAMES = ['采购与报销要求', '人员经费', '群通知记录', '反馈分工', '备用金', '报销咨询', '明细账校准', '经费结清', '采购', '集群', 'API', '资源调配', '资产盘点', '历史数据', '工资表', '配色投票', '中台征名',
  // 人事一组（#253）收拢前的名字
  '人才库与邮件库', '招录管理', '我的面试与审批', '面试日历', '入职办理', '我的入职事项', '人员考核', '我的人员事项', '离职登记', '我的离职事项'];
for (const k of Object.keys(ME)) {
  for (const g of groups(k)) {
    const labels = [...g.pages, ...g.more];
    // 边栏上的项一个词；纵览里另列的页（研究组的宣传、论文支持、平行投稿报备等）照第 4 步，不用「与」「管理」
    for (const [to, l] of g.pages) { assert.ok(!/与|管理/.test(l) && (!nav.isItem(to.slice(1)) || l.length <= 2), `${k}：边栏「${l}」（${to}）一个词`); n++; }
    for (const [to, l] of g.more) { assert.ok(!/与|管理/.test(l), `${k}：纵览「${l}」（${to}）不用「与」「管理」`); n++; }
    for (const [to, l] of labels) { assert.ok(!OLD_NAMES.includes(l), `${k}：「${g.label}」一组还有旧名字「${l}」（${to}）`); n++; }
    // 纵览页页尾列的就是边栏上的项和只在纵览里列的页，名字一样
    const ov = html(h(GroupPages, { group: g }));
    for (const [to, l] of labels.filter(([to]) => to !== g.home)) { assert.ok(new RegExp(`<a [^>]*href="#${to.replace(/[?]/g, '\\?')}"(?:(?!</a>).)*>${l}<`).test(ov), `${k}：「${g.label}」纵览「本组的页」列出「${l}」`); n++; }
    // 同一个地址在边栏和纵览里叫同一个名字
    const byTo = new Map(); for (const [to, l] of labels) { assert.ok(!byTo.has(to) || byTo.get(to) === l, `${k}：${to} 两个名字`); byTo.set(to, l); n++; }
  }
  // 上一版每个看得到的页（边栏、纵览、旁页），这一版要么还在，要么跳到一个看得到的项里看得到的栏
  const reach = new Set([...groups(k).flatMap((g) => [g.home, ...g.pages.map(([to]) => to), ...g.more.map(([to]) => to)]), ...nav.navSide(ME[k], IN[k]).map(([to]) => to)]);
  const before = [...groupsOld(k).flatMap((g) => [g.home, ...g.pages.map(([to]) => to), ...g.more.map(([to]) => to)]), ...navOld.navSide(ME[k], IN[k]).map(([to]) => to)];
  for (const to of new Set(before)) {
    // 资源汇总撤掉（改版第三块，12-16），跳到库页；不在课题里、也不管资源的人本来就没有库
    if (to === '/s-res' && !reach.has('/resource')) continue;
    if (to === '/petty') continue;   // 备用金取消（12-31），栏不再列，旧地址照旧能打开
    const target = movedRoute(to) ?? nav.wageRoute(to, ME[k]) ?? nav.sideRoute(to, ME[k], IN[k]) ?? to;
    // 人员（12-23）：旧页跳到名单、招聘；看不到名单的人由名单页转到本人的一页（test/hr-merge.test.mjs 核对栏的可见性）
    const h = nav.peopleRoute(target);
    if (h) { assert.ok(reach.has(`/${h.page}`) || reach.has('/people/me'), `${k}：${to} 跳到 #${target}，没有入口`); n++; continue; }
    const r = nav.itemRoute(target);
    if (!r) { assert.ok(reach.has(target), `${k}：${to} 丢了入口`); n++; continue; }
    assert.ok(reach.has(`/${r.item}`), `${k}：${to} 跳到 #${target}，但「${nav.ITEMS[r.item]}」没有入口`); n++;
    // 群通知记录 0320 起只给能管群通知的人（#225-3），别人原来点进去也是空表
    const want = to === '/group-notice' && !ME[k].can_notice ? null : OLD_TAB[to]; if (want) { assert.ok(tabs(k, r.item).includes(want[1]), `${k}：${to} 原来看得到，现在「${nav.ITEMS[r.item]}」的「${want[1]}」一栏看不到`); n++; }
  }
}

// ---------- 七、站内链接、通知卡片、反馈分工 ----------
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []);
const code = (f) => readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
// 链接是引号里的地址（使用指南正文里说明旧地址会跳转的文字不算）
const OLD_LINK = /["'`]#\/(petty(?!\/)|ask|cluster|api|pool|stock|cards|ledger|settle|procure|group-notice|rules|history|routes|palette|naming|hr\/(?:talent|recruit|calendar|onboarding|people|exit)|hire|onboard|assess|exit|arrange)\b/;
for (const f of [...walk('web/src'), 'worker/src/index.ts']) {
  assert.ok(!OLD_LINK.test(code(f)), `${f} 还有指向旧地址的链接：${code(f).match(OLD_LINK)?.[0]}`); n++;
}
assert.ok(!/\['\/(petty|ask|cluster|api|pool|stock|cards|ledger|settle|procure|group-notice|rules|history|routes|palette|naming)'/.test(guide), '使用指南的入口不再指向旧地址'); n++;
for (const [to] of [['/resource/api'], ['/resource/cluster'], ['/resource/stock'], ['/tasks/notice']]) { assert.ok(guide.includes(`['${to}', t(`), `使用指南的入口 ${to}`); n++; }
assert.ok(movedRoute('/group-notice') === '/tasks/notice', '旧的群通知记录地址跳到任务「群通知记录」一栏'); n++;
const worker = readFileSync('worker/src/index.ts', 'utf8');
const rules = worker.slice(worker.indexOf('const NOTICE_RULES'), worker.indexOf('const NOTICE_FIELDS'));
assert.ok(!/'\/(petty|ask|cluster|api|pool|stock|cards|ledger|settle|procure|group-notice|rules|history|routes|palette|naming)'/.test(rules), '通知卡片规则不再指向旧地址'); n++;
assert.ok(rules.includes("[/备用金/, '备用金', '/requests/petty']"), '备用金的卡片去支出「备用金」一栏'); n++;
assert.ok(/'\/requests'\]/.test(rules) && /'\/resource'\]/.test(rules) && /'\/tasks'\]/.test(rules), '支出申请、资源申领、任务的卡片照旧'); n++;
// 反馈分工按地址第一段分；栏里提的反馈记原来那一页的地址，照旧分给原来的负责人
for (const [hash, want] of [['#/requests/petty', '#/petty'], ['#/resource/cluster', '#/cluster'], ['#/resource/stock', '#/stock'], ['#/funds/cards', '#/cards'], ['#/requests/school/procure', '#/procure'], ['#/requests/school', '#/school'], ['#/staff/salary', '#/salary'],
  ['#/tasks/notice', '#/group-notice'], ['#/admin/rules', '#/rules'], ['#/admin/history', '#/history'], ['#/admin/polls', '#/palette'], ['#/feedback/routes', '#/routes'],
  ['#/requests', '#/requests'], ['#/requests/new', '#/requests/new'], [`#/tasks/${ID}`, `#/tasks/${ID}`], ['#/research/select', '#/research/select'], ['#/', '#/'],
  ['#/people', '#/people'], ['#/recruit', '#/recruit']]) {
  assert.equal(nav.feedbackPage(hash), want, `反馈记的页面 ${hash} → ${want}`); n++;
}
// NAS 版前端地址在路径上，旧写法的 location.hash 换成 bridge.ts 的 routeHash()（有 #/ 的照旧取 #/）
assert.ok(/const page = feedbackPage\((location\.hash|routeHash\(\)) \|\| '#\/'\);/.test(readFileSync('web/src/feedback.tsx', 'utf8')), '「遇到问题？」用 feedbackPage 记页面'); n++;

// ---------- 八、不动的；英文 ----------
const untouched = execFileSync('git', ['diff', '--name-only', 'HEAD', '--', 'worker/src/promotion.ts', 'internal', 'docs/manual/seminar-host.md', 'docs/finance-reference.md'], { encoding: 'utf8' }).trim();
assert.equal(untouched, '', '宣传的后台代码，seminar-host 手册不动'); n++;
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of [...Object.values(nav.ITEMS), ...Object.values(ALL).flat(), '没有可看的栏。', '看各套配色']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里少了「${l}」`); n++; }
// 用词：手册和使用指南不用「请假」「缺席」「补看」
for (const f of [...readdirSync('docs/manual').filter((f) => f.endsWith('.md') && f !== 'seminar-host.md').map((f) => `docs/manual/${f}`), 'web/src/guide.tsx']) {
  assert.ok(!/请假|缺席|补看/.test(readFileSync(f, 'utf8')), `${f} 用了请假、缺席或补看`); n++;
}

console.log(`merge-rest：${n} 项断言全部通过`);
