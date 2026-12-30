// 人员一组（12-23；web/src/nav.ts、main.tsx、native/registry.tsx、使用指南与人事岗手册）。只用虚构数据。核对：
// 一、只有名单、招聘两项，按权限看得到；普通成员没有这一组，本人的在「我的档案」；
// 二、地址：名单、一个人、招聘、一个申请人都有地址；旧地址（#/hr/*、#/hire、#/onboard、#/assess、#/exit、#/arrange、#/profile、带 case 的通知链接）都换得到；
// 三、招聘、人员的配置在「设置」的两栏，按原权限；
// 四、旧页的文件删了，站内链接、指南不再指向旧地址；
// 五、数据库里的角色看到的一致；英文词典有新名字。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块：TypeScript 转成 CommonJS（与 test/merge-rest.test.mjs 同一做法） ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const ts = wreq('typescript');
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
    if (m.startsWith('@/')) m = path.resolve('web/src', m.slice(2));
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
const HR0 = { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false };
const HR1 = { manage: true, recruit: true, calendar: true, onboarding: true, personnel: true, exits: true };
const MEMBER = { perms: [], scoped: [] }, HR = { perms: ['hr.manage', 'recruit.manage', 'read.people', 'people.manage'], scoped: [] }, CAND = { perms: ['recruit.manage'], scoped: [] }, FIN = { perms: ['read.people'], scoped: [] };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }, ok = (c, m) => { assert.ok(c, m); n++; };

// ---------- 一、两项 ----------
const pages = (me, hr = HR0) => nav.navGroups(me, false, hr).find((g) => g.key === 'hr').pages;
eq(pages(HR, HR1), [['/people', '名单'], ['/recruit', '招聘']], '管人员和招聘的：两项');
eq(pages(FIN).map(([, l]) => l), ['名单'], '只有查看人员权限的：只有名单');
eq(pages(CAND).map(([, l]) => l), ['招聘'], '只有招聘权限的：只有招聘');
eq(pages(MEMBER), [], '普通成员没有');
ok(nav.navSide(MEMBER, false).some(([p]) => p === '/people/me'), '本人的档案人人能打开');
for (const [, l] of pages(HR, HR1)) ok(!/与|管理/.test(l), `「${l}」不出现「与」「管理」`);

// ---------- 二、地址 ----------
const ID = '11111111-2222-3333-4444-555555555555';
for (const [r, want] of [['/people', ['people', '', '']], [`/people/${ID}`, ['people', ID, '']], [`/people/${ID}/leave`, ['people', ID, 'leave']], ['/people/me/form', ['people', 'me', 'form']],
  ['/recruit?show=interview', ['recruit', '', '']], [`/recruit/${ID}/mail`, ['recruit', ID, 'mail']], ['/recruit/calendar', ['recruit', 'calendar', '']]]) {
  const x = nav.peopleRoute(r); eq([x.page, x.id, x.tab], want, r);
}
for (const r of ['/hire', '/research', '/peoplex']) eq(nav.peopleRoute(r), null, `${r} 不是人员的页`);
const main = readFileSync('web/src/main.tsx', 'utf8');
const cut = main.slice(main.indexOf('export function movedRoute'), main.indexOf('\n}\n', main.indexOf('export function movedRoute')) + 2);
const movedRoute = new Function(ts.transpileModule(cut.replace('export function', 'function'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + '\nreturn movedRoute;')();
for (const [from, to] of [['/hr/talent', '/recruit'], [`/hr/talent?case=${ID}`, `/recruit/${ID}`], [`/hr/talent?case=${ID}&tab=mail`, `/recruit/${ID}`], ['/hr/talent?tab=mail', '/admin/recruit'],
  ['/hire', '/recruit'], [`/hire/${ID}`, `/recruit/${ID}`], ['/hr/recruit', '/recruit?show=interview'], [`/hr/recruit?case=${ID}`, `/recruit/${ID}/interview`], [`/hire/interview?case=${ID}`, `/recruit/${ID}/interview`],
  ['/hr/calendar', '/recruit/calendar'], ['/hire/calendar', '/recruit/calendar'], ['/hire/candidate', '/recruit'], [`/recruit?case=${ID}`, `/recruit/${ID}`], [`/hire/candidate?case=${ID}`, `/recruit/${ID}`],
  ['/onboard', '/people?show=joining&pane=onboarding'], [`/hr/onboarding?case=${ID}`, `/people/${ID}/onboarding`], ['/assess', '/people?pane=assess'], [`/hr/people?case=${ID}`, `/people/${ID}/assess`],
  ['/exit', '/people?show=left&pane=leave'], [`/hr/exit?case=${ID}`, `/people/${ID}/leave`], ['/hr/summary', '/people?pane=events'], ['/arrange', '/people?show=none'], [`/arrange/${ID}`, `/people/${ID}/units`],
  ['/profile', '/people/me/form'], ['/profile/self', '/people/me/form'], [`/profile/${ID}`, `/people/${ID}`]]) eq(movedRoute(from), to, `${from} → ${to}`);
for (const r of ['/people', '/people?show=none', `/people/${ID}`, '/people/me', '/recruit', '/recruit?show=interview', '/recruit/calendar', `/recruit/${ID}`, '/members']) eq(movedRoute(r), null, `${r} 不跳`);
ok(/navTo\(`#\$\{moved\}`, true\)/.test(main), '旧地址用 location.replace 换，不留历史');

// ---------- 三、设置的两栏 ----------
const admin = (me) => nav.itemTabs('admin', me, false).map(([, l]) => l).filter((l) => ['招聘', '人员'].includes(l));
eq([admin(HR), admin(CAND), admin(FIN), admin(MEMBER)], [['招聘', '人员'], ['招聘', '人员'], [], []], '按原权限可见');
const settings = readFileSync('web/src/native/admin/SettingsPage.tsx', 'utf8');
ok(settings.includes("case 'recruit': return <RecruitSettings") && settings.includes("case 'people': return <PeopleSettings"), '两栏各有内容');

// ---------- 四、旧页删掉，链接不再指向旧地址 ----------
for (const f of ['pages/People.tsx', 'pages/Recruit.tsx', 'pages/hr/Summary.tsx', 'pages/hr/Exit.tsx', 'pages/hr/Personnel.tsx', 'pages/hr/Profile.tsx', 'pages/hr/Talent.tsx', 'native/arrange/ArrangePage.tsx']) ok(!existsSync(path.join(SRC, f)), `${f} 已删`);
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []);
const OLD = /["'`]#\/(hr\/(?:talent|recruit|calendar|onboarding|people|exit|summary)|hire|onboard|assess|exit|arrange|profile)\b/;
for (const f of [...walk('web/src'), 'worker/src/index.ts']) ok(!OLD.test(readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')), `${f} 还有指向旧地址的链接`);
const tasks = readFileSync('web/src/native/tasks/TasksPage.tsx', 'utf8');
ok(tasks.includes('#/hr/') && tasks.includes('办理此事项'), '以前的任务里写的旧链接照旧认，跳到新页');
const guide = readFileSync('web/src/guide.tsx', 'utf8');
for (const to of ['/people', '/recruit', '/people/me', '/admin/recruit']) ok(guide.includes(`['${to}'`), `使用指南的入口 ${to}`);
ok(!/\['\/(hr\/|hire|onboard|assess|exit|arrange|profile)/.test(guide) && !/(人事|人员) › (档案|招录|入职|考核|离职|汇总|加入)|人事汇总/.test(guide), '使用指南不再写旧入口');
const manual = readFileSync('docs/manual/hr.md', 'utf8');
ok(manual.includes('人事 › 名单') && manual.includes('人事 › 招聘') && !/(人事|人员) › (档案|招录|入职|考核|离职|汇总|加入)/.test(manual), '人事岗手册按两项写');

// ---------- 五、数据库里的角色，英文词典 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const user = async (name) => { const id = (await q('insert into app_user(name,role) values($1,$2) returning id', [name, 'member']))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const M = await user('虚构成员'), H = await user('虚构人事');
await q("insert into rbac_grant (user_id, role_id, from_date) select $1, id, current_date - 1 from rbac_role where code = 'hr'", [H]);
const seen = async (u) => { const [me] = await as(u, () => q('select perms, scoped from api.me')), [hr] = await as(u, () => q('select * from api.hr_navigation')); return pages(me, hr).map(([, l]) => l); };
eq(await seen(H), ['名单', '招聘'], '数据库里的人事岗看到两项'); eq(await seen(M), [], '数据库里的普通成员没有');
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['名单', '招聘', '人员', '我的档案', '登记人员', '登记申请人', '安排到研究单元', '待确认的登录账号']) ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里少了「${l}」`);

console.log(`hr-merge：${n} 项断言全部通过`);
process.exit(0);
