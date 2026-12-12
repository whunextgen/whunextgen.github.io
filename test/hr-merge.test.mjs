// 人事一组收拢（议题 #253；web/src/nav.ts、web/src/merged.tsx、web/src/main.tsx、使用指南与人事岗手册）。只用虚构数据。核对：
// 一、组内四项：招录、入职、考核、离职，一项一个词；纵览是 #/hr/summary，页尾「本组的页」与边栏一致、不再重复列人事汇总；
// 二、各角色看得到的项和栏：人事经办看全部；面试官只看面试、面试日历；本人只看本人的入职、考核、离职；名字不随角色变；
// 三、招聘从系统组并进「招录」，系统组不再列；
// 四、地址 #/<项>[/<栏>]；旧 #/hr/*、#/recruit 跳到新栏（movedRoute，location.replace），#/hr/summary 不跳；
// 五、页面：页头是项的名字，栏里放原来的组件，原来的大标题由 .in-tab 收起；
// 六、站内链接、使用指南不再指向旧地址；任务里的 #/selection 死链去掉；
// 七、英文词典有新名字。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块：TypeScript 转成 CommonJS（与 test/merge-rest.test.mjs 同一做法） ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const ts = wreq('typescript');
const { renderToStaticMarkup } = wreq('react-dom/server');
const React0 = wreq('react');
const replaced = [];
globalThis.location = { replace: (u) => replaced.push(u), hash: '' };
globalThis.history = { replaceState: () => {} };
globalThis.requestAnimationFrame = () => 0;
globalThis.document = { getElementById: () => null, readyState: 'complete', documentElement: {} };
globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const React = { ...React0, useEffect: () => {} };
const SRC = path.resolve('web/src');
const apiMock = {
  useViews: (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v]]) => [k, []])), error: undefined, reload: () => {} }),
  useView: () => ({ data: [], error: undefined, reload: () => {} }),
  rpc: () => Promise.resolve(null), view: () => Promise.resolve([]), subjectsOf: () => [], prefetch: () => {}, list: (v) => (Array.isArray(v) ? v : []),
  ApiError: class extends Error {}, personLabel: (x) => String(x?.name ?? x ?? ''),
};
const cache = new Map();
function load(file, src) {
  if (file === path.join(SRC, 'api.ts')) return apiMock;
  if (!src && cache.has(file)) return cache.get(file).exports;
  const js = ts.transpileModule(src ?? readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  if (!src) cache.set(file, module);
  const req = (m) => {
    if (m === 'react') return React;
    if (!m.startsWith('.')) return wreq(m);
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
const { HrItemPage } = load(path.join(SRC, 'merged.tsx'));
const { GroupPages } = load(path.join(SRC, 'overview.tsx'));
const h = React0.createElement;
const html = (el) => { replaced.length = 0; return renderToStaticMarkup(el); };
const tabsOf = (s) => [...s.matchAll(/<button role="tab" aria-selected="(true|false)"[^>]*>([^<]+)<\/button>/g)].map((m) => [m[2], m[1] === 'true']);
const tabNames = (item, me, hr) => nav.hrTabs(item, me, hr).map(([, l]) => l);

// ---------- 一、四项、名字、地址 ----------
assert.deepEqual(Object.keys(nav.HR_ITEMS), ['hire', 'onboard', 'assess', 'exit']); n++;
assert.deepEqual(Object.values(nav.HR_ITEMS), ['招录', '入职', '考核', '离职'], '一项一个词'); n++;
for (const l of Object.values(nav.HR_ITEMS)) { assert.ok(!/与|管理/.test(l), `「${l}」不出现「与」「管理」`); n++; }
for (const [route, want] of [['/hire', ['hire', '', '']], ['/hire/interview', ['hire', 'interview', '']], ['/hire/interview?case=1', ['hire', 'interview', '']],
  ['/hire/case-1', ['hire', '', 'case-1']], ['/onboard', ['onboard', '', '']], ['/assess', ['assess', '', '']], ['/exit', ['exit', '', '']]]) {
  const r = nav.hrRoute(route);
  assert.deepEqual([r.item, r.tab, r.arg], want, `${route} 的项、栏、参数`); n++;
}
for (const r of ['/hr/summary', '/research', '/requests', '/hirex', '/recruit']) { assert.equal(nav.hrRoute(r), null, `${r} 不是人事的一项`); n++; }
assert.equal(nav.hrHref('hire'), '#/hire'); n++;
assert.equal(nav.hrHref('hire', 'interview'), '#/hire/interview'); n++;

// ---------- 二、各角色的项和栏（名字不随角色变） ----------
const NONE = { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false };
const MGR = { manage: true, recruit: true, calendar: true, onboarding: true, personnel: true, exits: true };
const IV = { ...NONE, recruit: true, calendar: true };        // 面试官：被指派的面试与日历
const SELF = { ...NONE, onboarding: true, personnel: true, exits: true };   // 本人的入职、考核、离职事项
const MEMBER = { perms: [], scoped: [] }, HR = { perms: ['hr.manage', 'recruit.manage', 'read.people'], scoped: [] }, CAND = { perms: ['recruit.manage'], scoped: [] };
assert.deepEqual(tabNames('hire', HR, MGR), ['人才库', '面试', '面试日历', '招聘'], '人事经办：招录四栏'); n++;
assert.deepEqual(tabNames('onboard', HR, MGR), ['入职']); n++;
assert.deepEqual(tabNames('assess', HR, MGR), ['考核']); n++;
assert.deepEqual(tabNames('exit', HR, MGR), ['离职']); n++;
assert.deepEqual(tabNames('hire', MEMBER, IV), ['面试', '面试日历'], '面试官没有人才库、招聘'); n++;
assert.deepEqual(tabNames('hire', MEMBER, NONE), [], '本人看不到招录'); n++;
assert.deepEqual(tabNames('onboard', MEMBER, SELF), ['入职'], '本人的入职事项仍在「入职」一项'); n++;
assert.deepEqual(tabNames('assess', MEMBER, SELF), ['考核']); n++;
assert.deepEqual(tabNames('exit', MEMBER, SELF), ['离职']); n++;
assert.deepEqual(tabNames('hire', CAND, NONE), ['招聘'], '只有 recruit.manage 的人只看招聘一栏'); n++;
// 栏里的名字不随角色变（经办和本人都是同一项、同一栏名）
for (const item of Object.keys(nav.HR_ITEMS)) for (const l of tabNames(item, MEMBER, SELF)) { assert.ok(!/我的/.test(l), `「${l}」不随角色改成「我的…」`); n++; }

// ---------- 三、边栏：人事组四项；招聘不再在系统组 ----------
const groups = (me, hr) => nav.navGroups(me, false, hr);
const bar = (me, hr) => Object.fromEntries(groups(me, hr).map((g) => [g.key, g.pages.map(([, l]) => l)]));
assert.deepEqual(bar(HR, MGR).hr, ['招录', '入职', '考核', '离职'], '人事组四项'); n++;
assert.deepEqual(bar(MEMBER, NONE).hr, [], '本人人事组只留组标题（纵览）'); n++;
assert.deepEqual(bar(MEMBER, SELF).hr, ['入职', '考核', '离职'], '本人有在办事项时看到对应项'); n++;
assert.deepEqual(bar(HR, MGR).system, ['人员档案', '智能体接入', '反馈'], '招聘不再在系统组'); n++;
for (const g of groups(HR, MGR)) { const all = [...g.pages, ...g.more].map(([to]) => to); assert.ok(!all.includes('/recruit'), '没有一组还列 /recruit'); n++; }
const hrGroup = groups(HR, MGR).find((g) => g.key === 'hr');
assert.equal(hrGroup.home, '/hr/summary'); n++;
assert.equal(hrGroup.title, '人事汇总'); n++;
assert.ok(!hrGroup.pages.some(([to]) => to === '/hr/summary'), '纵览本身不重复列在边栏'); n++;
for (const to of ['/hr/summary', '/hire', '/onboard', '/assess', '/exit']) { assert.ok(nav.navSide(MEMBER, false).some(([p]) => p === to), `旁页认得 ${to}`); n++; }

// ---------- 四、页尾「本组的页」与边栏一致，不含纵览自己 ----------
const ov = html(h(GroupPages, { group: hrGroup }));
for (const [to, l] of hrGroup.pages) { assert.ok(ov.includes(`<a href="#${to}">${l}</a>`), `页尾列出「${l}」`); n++; }
assert.ok(!ov.includes('<a href="#/hr/summary">'), '页尾不再重复列人事汇总'); n++;
assert.ok(!html(h(GroupPages, { group: groups(MEMBER, NONE).find((g) => g.key === 'hr') })).includes('本组的页'), '本人没有可列的项时页尾不出现空列表'); n++;

// ---------- 五、页面：页头是项名，栏里放原来的组件 ----------
const page = (me, hr, item, tab = '') => html(h(HrItemPage, { me, hr, item, tab }));
let s = page(HR, MGR, 'hire');
assert.ok(s.includes('<h2>招录</h2>') && s.includes('role="tabpanel" class="in-tab"'), '页头是「招录」，栏里收起原来的大标题'); n++;
assert.deepEqual(tabsOf(s), [['人才库', true], ['面试', false], ['面试日历', false], ['招聘', false]], '默认第一栏人才库'); n++;
assert.deepEqual(tabsOf(page(HR, MGR, 'hire', 'interview')).find(([, on]) => on), ['面试', true]); n++;
assert.deepEqual(tabsOf(page(HR, MGR, 'hire', 'calendar')).find(([, on]) => on), ['面试日历', true]); n++;
assert.deepEqual(tabsOf(page(HR, MGR, 'hire', 'candidate')).find(([, on]) => on), ['招聘', true]); n++;
s = page(MEMBER, IV, 'hire');
assert.deepEqual(tabsOf(s), [['面试', true], ['面试日历', false]], '面试官打开招录，进第一个看得到的面试'); n++;
s = page(MEMBER, SELF, 'onboard');
assert.ok(s.includes('<h2>入职</h2>') && tabsOf(s).length === 0, '只有一栏时不出栏名'); n++;
assert.ok(!s.includes('没有可看的栏'), '本人的入职事项打得开'); n++;
assert.ok(page(MEMBER, NONE, 'hire').includes('没有可看的栏'), '一栏都看不到的，说明没有可看的栏'); n++;
for (const [item, el] of [['hire/', '<Talent me={me} />'], ['hire/interview', '<Recruit me={me} />'], ['hire/calendar', '<InterviewCalendar />'], ['hire/candidate', '<RecruitPage me={me} />'],
  ['onboard/', '<Onboarding me={me} />'], ['assess/', '<Personnel me={me} />'], ['exit/', '<Exit me={me} />']]) {
  assert.ok(readFileSync('web/src/merged.tsx', 'utf8').includes(`case '${item}': return ${el};`), `${item} 放原来的组件`); n++;
}
const css = readFileSync('web/src/styles.css', 'utf8');
assert.ok(css.includes('.in-tab>div:first-child>h2:first-child'), '栏里原来的大标题收起'); n++;

// ---------- 六、旧地址跳转 ----------
const main = readFileSync('web/src/main.tsx', 'utf8');
const src = main.slice(main.indexOf('export function movedRoute'), main.indexOf('\n}\n', main.indexOf('export function movedRoute')) + 2)
  .replace('export function movedRoute(route: string): string | null', 'return function (route)');
const movedRoute = new Function(src)();
const ID = '11111111-2222-3333-4444-555555555555';
for (const [from, to] of [['/hr/talent', '/hire'], ['/hr/talent?case=1', '/hire?case=1'], ['/hr/talent?case=1&tab=mail', '/hire?case=1&tab=mail'],
  ['/hr/recruit', '/hire/interview'], ['/hr/recruit?case=1', '/hire/interview?case=1'], ['/hr/calendar', '/hire/calendar'],
  ['/recruit', '/hire/candidate'], [`/recruit?case=${ID}`, `/hire/candidate?case=${ID}`],
  ['/hr/onboarding', '/onboard'], ['/hr/onboarding?case=1', '/onboard?case=1'], ['/hr/people', '/assess'], ['/hr/exit', '/exit']]) {
  assert.equal(movedRoute(from), to, `${from} → ${to}`); n++;
}
for (const r of ['/hr/summary', '/hire', '/hire/interview', '/onboard', '/assess', '/exit', '/hire/candidate']) { assert.equal(movedRoute(r), null, `${r} 不跳`); n++; }
assert.ok(/location\.replace\(`#\$\{moved\}`\)/.test(main), '旧地址用 location.replace 换，不留历史'); n++;
for (const old of ['/hr/talent', '/hr/recruit', '/hr/calendar', '/hr/onboarding', '/hr/people', '/hr/exit']) { assert.ok(!main.includes(`current === '${old}' ?`), `${old} 不再单独成页`); n++; }
assert.ok(!main.includes("current === '/recruit' ?"), '/recruit 不再单独成页'); n++;
assert.ok(main.includes(': hrR ? <HrItemPage me={me} hr={hrNav} {...hrR} />'), '人事四项有路由'); n++;

// ---------- 七、站内链接、任务、指南、手册 ----------
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []);
const OLD_HR_LINK = /["'`]#\/(hr\/(?:talent|recruit|calendar|onboarding|people|exit)|recruit)\b/;
for (const f of [...walk('web/src'), 'worker/src/index.ts']) {
  assert.ok(!OLD_HR_LINK.test(readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')), `${f} 还有指向旧地址的链接`); n++;
}
const tasks = readFileSync('web/src/pages/Tasks.tsx', 'utf8');
assert.ok(tasks.includes("type === 'gh_issue'") && tasks.includes('#/motion/') && tasks.includes('selection[?]case'), '任务保留 gh_issue、决议链接和历史 selection 匹配'); n++;
assert.ok(tasks.includes('#/hr/') && tasks.includes('办理此事项'), '任务里人事的旧办理链接照旧认，跳到新栏'); n++;
const guide = readFileSync('web/src/guide.tsx', 'utf8');
for (const to of ['/hire', '/hire/interview', '/hire/candidate', '/hr/summary']) { assert.ok(guide.includes(`['${to}'`), `使用指南的入口 ${to}`); n++; }
for (const to of ['/hr/talent', '/hr/recruit']) { assert.ok(!guide.includes(`['${to}'`), `使用指南不再指向 ${to}`); n++; }
assert.ok(guide.includes('「人事 › 招录」') && guide.includes('「人事 › 入职」') && guide.includes('「人事 › 离职」'), '使用指南按新分组写步骤'); n++;
const manual = readFileSync('docs/manual/hr.md', 'utf8');
assert.ok(manual.includes('招录') && manual.includes('一项一个词') && manual.includes('人事 › 招录'), '人事岗手册写了四项与入口'); n++;
assert.ok(!manual.includes('「系统 → 招聘」'), '人事岗手册不再写系统 › 招聘'); n++;

// ---------- 八、数据库里的权限，英文词典 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const user = async (name) => { const id = (await q('insert into app_user(name,role) values($1,$2) returning id', [name, 'member']))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const M = await user('虚构成员'), H = await user('虚构人事');
await q("insert into rbac_grant (user_id, role_id, from_date) select $1, id, current_date - 1 from rbac_role where code = 'hr'", [H]);
const [meH] = await as(H, () => q('select perms, scoped from api.me'));
const [hrH] = await as(H, () => q('select * from api.hr_navigation'));
const [meM] = await as(M, () => q('select perms, scoped from api.me'));
const [hrM] = await as(M, () => q('select * from api.hr_navigation'));
assert.ok(meH.perms.includes('hr.manage') && meH.perms.includes('recruit.manage'), '人事岗有 hr.manage、recruit.manage'); n++;
assert.deepEqual(nav.navGroups(meH, false, hrH).find((g) => g.key === 'hr').pages.map(([, l]) => l), ['招录', '入职', '考核', '离职'], '数据库里的人事岗看到四项'); n++;
assert.deepEqual(nav.navGroups(meM, false, hrM).find((g) => g.key === 'hr').pages, [], '数据库里的普通成员人事组只留纵览'); n++;
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of [...Object.values(nav.HR_ITEMS), '人才库', '面试', '面试日历', '招聘', '人事汇总', '招录、入职、考核、离职']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里少了「${l}」`); n++; }

console.log(`hr-merge：${n} 项断言全部通过`);
