// 通知里的按钮在科研和后台两边都打得开（1.20.35；worker/src/index.ts 的 NOTICE_RULES、数据库函数里拼的 #/…、web/src/nav.ts 的 sideRoute）。
// 只用虚构数据。把数据库函数和 worker 里写着的站内地址全部取出来，逐个按收到的人的权限走一遍跳转，核对：
// 一、每个地址都在下面的表里，新加的地址要在这里写明给谁、打开哪一页；
// 二、收到的人都打得开，打开的正是那一页，没有「没有权限」；
// 三、成员始终在科研一边；中心负责人打开时在对的一边。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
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
const { nativePage, NoAccess } = load(path.join(SRC, 'native/registry.tsx'));
const moved = load(path.join(SRC, 'main.tsx')).movedRoute;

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

// ---------- 一、各项的栏 ----------
ME['中心负责人'].can_notice = true;
const all = { manage: true, recruit: true, calendar: true, onboarding: true, personnel: true, exits: true }, none = Object.fromEntries(Object.keys(all).map((k) => [k, false]));

const X = '11111111-2222-4333-8444-555555555555';
const pagesIn = (e) => !e || typeof e !== 'object' ? [] : Array.isArray(e) ? e.flatMap(pagesIn) : e.type === NoAccess ? ['无权限'] : e.type?.displayName
  ? [e.type.displayName + (e.props.item ? `:${[e.props.item, e.props.tab].filter(Boolean).join('/')}` : e.props.tab ? `:${e.props.tab}` : '')] : pagesIn(e.props?.children);
const { routeInfo } = load(path.join(SRC, 'main.tsx'));
const open = (k, route) => {
  let r = route;
  for (let i = 0; i < 6; i++) { const to = moved(r) ?? nav.budgetRoute(r, ME[k]) ?? nav.wageRoute(r, ME[k]) ?? nav.financeRoute(r, ME[k], IN[k]) ?? nav.sideRoute(r, ME[k], IN[k]); if (!to || to === r) break; r = to; }
  const shell = { me: { ...ME[k], has_salary: true }, inTopic: IN[k], hrNav: ['人事岗', '中心负责人'].includes(k) ? all : none, canNotice: k === '中心负责人', finmeet: true, liveKind: null };
  // 首页、研究单元、我的有自己的路由文件，不经过 nativePage
  const own = r === '/' ? '首页' : r.startsWith('/unit/') ? '研究单元' : r.startsWith('/mine') ? '我的' : null;
  const navMe = { ...shell.me, can_notice: shell.canNotice, finmeet: true }, front = nav.sideNav(navMe), back = nav.backNav(navMe, IN[k]), at = routeInfo(r, shell).nav;
  const [a, b] = ['front', 'back'].map((last) => nav.sideOf(at, front, back, last));
  return { r, page: own ?? pagesIn(nativePage(r, shell)).join('+'), side: a === b ? a : 'last' };
};

// ---------- 一、取地址 ----------
const found = new Map();   // 地址（编号换成 X、年度换成 2026）→ 在哪里写的
const add = (raw, from) => { const r = raw.replace(/^#/, '').replace(/\?.*$/, (s) => (s.includes('case=') ? `?case=${X}` : '')); (found.get(r) ?? found.set(r, new Set()).get(r)).add(from); };
for (const { n: fn, d } of await q("select p.proname n, pg_get_functiondef(p.oid) d from pg_proc p where p.pronamespace = 'public'::regnamespace and prokind = 'f'")) {
  if (fn === 'outbox_obj_of_url') continue;   // 反过来认地址的，不是写地址的
  const src = d.replace(/--.*$/gm, '');
  // '#/unit/' || p.id || '/outcome'：接上的变量当编号，接上的文字照写；%s 按位置当编号或年度
  for (const m of src.matchAll(/(#\/[^'"\s）)，。]*)'?((?:\s*\|\|\s*(?:'[^']*'|\([^)]*(?:\([^)]*\)[^)]*)*\)|[a-z_][\w.]*))*)/g)) {
    if (/[[($^]/.test(m[1]) || m[1] === '#/hr-form/') continue;   // 正则、只拼了一半的
    let s = m[1].replace(/budget-year\/%s/, 'budget-year/2026').replace(/budget\/%s/, 'budget/2026').replaceAll('%s', X);
    for (const [, lit, v] of m[2].matchAll(/\|\|\s*(?:'([^']*)'|(\([^)]*(?:\([^)]*\)[^)]*)*\)|[a-z_][\w.]*))/g)) s += lit ?? (/\/(budget|budget-year)\/$/.test(s) ? '2026' : /seminar\/$|iterate\/apply\/$/.test(s) ? 'cog' : /paper-post\/$/.test(s) ? '12' : v ? X : '');
    add(s.split('\n')[0], fn);
  }
}
const worker = readFileSync('worker/src/index.ts', 'utf8'), rules = worker.slice(worker.indexOf('const NOTICE_RULES'), worker.indexOf('const NOTICE_FIELDS'));
for (const m of rules.matchAll(/, '(\/[^']*)'\],/g)) for (const y of m[1].includes('{year}') ? ['/2026', ''] : ['']) add(m[1].replace('/{year}', y), 'worker');
for (const m of readFileSync('worker/src/office.ts', 'utf8').matchAll(/origin\}\/(#\/[\w/-]+)/g)) add(m[1], 'office');
add(`/research/apply/${X}`, 'worker');
if (process.env.SHOW) console.log([...found].map(([r, s]) => `${r}  ${[...s].slice(0, 4).join(' ')}`).sort().join('\n'));
assert.ok(found.size > 75, `取到 ${found.size} 个地址`); n++;

// ---------- 二、给谁、打开哪一页、中心负责人在哪一边 ----------
const EVERY = Object.keys(ME), FIN = ['财务岗', '中心负责人'], RES = ['资源管理员', '财务岗', '中心负责人'], HR = ['人事岗', '中心负责人'], USE = ['课题负责人', ...FIN];
const id = '[0-9a-f-]{36}';
const TABLE = [
  ['/', EVERY, '首页', 'front'], ['/council|/courses', EVERY, '首页', 'front'],
  [`/decide/${id}`, EVERY, 'NativeDecide', 'back'], [`/motion/${id}`, EVERY, 'MotionPage', 'back'],
  [`/tasks(/${id})?`, EVERY, 'NativeTasks', 'front'], ['/tasks/main', EVERY, 'NativeTasks:main', 'front'], ['/tasks/meet', EVERY, 'NativeTasks:meet', 'front'], ['/tasks/rotation', EVERY, 'NativeTasks:rotation', 'front'], ['/tasks/notice', ['中心负责人'], 'NativeTasks:notice', 'front'],
  [`/unit/${id}(/outcome(/a-${id})?)?`, EVERY, '研究单元', 'last'], [`/(topic|project)/${id}`, EVERY, 'NativeTopic:overview', 'last'], [`/topic/(mine|${id})/budget(/2026)?`, ['课题负责人', ...FIN], 'NativeTopic:budget', 'last'],
  ['/research', EVERY, 'NativeResearch:mine', 'front'], [`/research/apply(/${id})?`, EVERY, 'NativeResearch:apply', 'last'], ['/apply', EVERY, 'NativeApply', 'last'],
  ['/iterate(/apply/cog/.*)?', EVERY, 'NativeIterate', 'front'], [`/snapshot/${id}`, EVERY, 'SnapshotPage', 'front'], [`/query/${id}`, EVERY, 'QueryPage', 'front'], ['/seminar/cog', EVERY, 'NativeSeminar', 'front'],
  [`/meeting/${id}`, EVERY, 'NativeMeeting', 'front'], [`/live/${id}`, EVERY, 'LivePage', 'front'], ['/finmeet', EVERY, 'NativeFinMeet', 'front'],
  ['/outcome/arr', ['中心负责人', '助理'], 'NativeOutcome', 'back'], ['/outcome/arr', EVERY.filter((k) => !['中心负责人', '助理'].includes(k)), 'NativeResearch:mine', 'front'], [`/outcome/arr/${id}`, EVERY, 'NativeOutcome', 'back'], ['/parallel-report', EVERY, 'ParallelReportPage', 'back'], ['/promotion', EVERY, 'NativePromotion', 'back'], ['/paper-post/12(/support)?', EVERY, 'NativePaper', 'back'],
  [`/requests(/${id}|/committed|/mine|/returned)?|/req/${id}`, USE, 'FinItemPage:requests', 'last'], [`/requests/petty|/petty/${id}`, USE, 'FinItemPage:requests/petty', 'last'], ['/ask', EVERY, 'FinItemPage:requests/ask', 'last'], ['/school(/procure)?', FIN, 'FinItemPage:requests/school', 'last'],
  ['/budget-year(/2026)?(/0[1-8])?|/budget/2026', FIN, 'FinBudget', 'back'], [`/card/${id}|/funds/cards/${id}`, FIN, 'FinItemPage:funds/cards', 'back'], ['/staff/salary', FIN, 'FinItemPage:staff/salary', 'back'],
  ['/salary', FIN, 'FinItemPage:staff/salary', 'back'], ['/salary', EVERY.filter((k) => !FIN.includes(k)), 'NativeMine:salary', null],
  ['/token', FIN, 'NativeToken', 'back'], ['/token', EVERY.filter((k) => !FIN.includes(k)), '我的', null],
  ['/resource', [...new Set([...USE, ...RES])], 'FinItemPage:resource', 'back'], ['/resource', ['成员'], '研究单元', null],
  ['/resource/cluster', RES, 'FinItemPage:resource/cluster', 'back'], ['/resource/api', RES, 'FinItemPage:resource/api', 'back'], ['/resource/(cluster|api)', ['成员', '课题负责人'], '研究单元', null], ['/resource/pool', RES, 'FinItemPage:resource/pool', 'back'], ['/resource/stock', RES, 'FinItemPage:resource/stock', 'back'],
  [`/people/${id}/units|/hr/(exit|onboarding)\\?case=${id}`, HR, 'NativePerson', 'back'], ['/people', HR, 'NativePeople', 'back'], [`/hr/(recruit|talent)\\?case=${id}`, HR, 'NativeCandidate', 'back'], ['/recruit', HR, 'NativeRecruit', 'back'],
  ['/members', EVERY, 'MembersPage', 'back'], ['/path', EVERY, 'NativePath', null], [`/assessment/${id}`, EVERY, 'AssessmentPage', null],
  ['/admin', EVERY, 'NativeSettings', 'back'], ['/feedback(/releases|/routes)?', EVERY, 'NativeFeedback', null], ['/agent', EVERY, 'NativeAgent', 'front'],
];
// 不在站内打开的：给申请人、新成员的公开表单
const OUTSIDE = /^\/hr-(form|personal)\//;
const bad = [];
for (const [r, from] of found) {
  if (OUTSIDE.test(r)) continue;
  const rows = TABLE.filter(([re]) => new RegExp(`^(${re})$`).test(r)), where = [...from].slice(0, 3).join('、');
  if (!rows.length) bad.push(`${r}（${where}）：通知里的新地址，请在本文件的表里写明给谁、打开哪一页`);
  for (const [, who, page, side] of rows) for (const k of who) {
    const got = open(k, r); n++;
    if (got.page !== page) bad.push(`${k}点 ${r}（${where}）→ ${got.r}：打开的是 ${got.page}，应是 ${page}`);
    if (['成员', '课题负责人'].includes(k) && got.side === 'back') bad.push(`${k}打开 ${r} 不在科研一边`);
    if (k === '中心负责人' && side && got.side !== side) bad.push(`中心负责人打开 ${r}：在 ${got.side}，应是 ${side}`);
  }
}
assert.deepEqual(bad, [], bad.join('\n')); n++;
console.log(`notice-links：${found.size} 个地址，${n} 项断言全部通过`);
process.exit(0);
