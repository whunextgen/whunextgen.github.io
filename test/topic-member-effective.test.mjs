// 课题成员连同下属研究单元（0652）。全部为虚构账号。核对：
// 一、topic_member_effective = 直属名单 ∪ 有效研究单元的名单 ∪ 有效研究单元的负责人，source 标来源；
// 二、结束、申请中的研究单元，已离开、未到加入日期、停用账号都不算；
// 三、api.topic_member_effective 每人一行，direct 和 units 对；总人数与名单一致；
// 四、不复制、不放宽：project_member 不多行，is_on_project、has_perm('budget.project') 照旧只看直属名单；未登录看不到；
// 五、课题页「成员」（web/src/native/topic/TopicPage.tsx NativeMembers）在直属名单下另列「经研究单元」，标出研究单元；研究单元页不列。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (s, p = []) => (await db.query(s, p)).rows;
let n = 0;
const user = async (name) => {
  const id = (await q('insert into app_user(name) values($1) returning id', [name]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};
const tOwner = await user('虚构课题负责人'), uOwner1 = await user('虚构单元负责人一'), uOwner2 = await user('虚构单元负责人二');
const a = await user('虚构直属甲'), b = await user('虚构单元乙'), c = await user('虚构两单元丙'), gone = await user('虚构已离开丁'), later = await user('虚构未到戊');
const off = await user('虚构停用己'), endedM = await user('虚构结束单元庚'), draftM = await user('虚构申请中辛');
await q('update app_user set active=false where id=$1', [off]);
const project = async (code, owner, parent = null, active = true, proposed = false) =>
  (await q('insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$1,$2,$3,$4,$5,$6,$7) returning id',
    [code, owner, parent ? 'paper' : 'big', parent, active, proposed, 'project']))[0].id;
const T = await project('DEMO-P', tOwner), U1 = await project('DEMO-P-01', uOwner1, T), U2 = await project('DEMO-P-02', uOwner2, T);
const ENDED = await project('DEMO-P-03', uOwner2, T, false), DRAFT = await project('DEMO-P-04', draftM, T, true, true), OTHER = await project('DEMO-Q', tOwner);
for (const [pid, uid, start, end] of [[T, a, 0, null], [U1, a, 0, null], [U1, b, 0, null], [U1, c, 0, null], [U2, c, 0, null], [U2, gone, -5, -1],
  [U2, later, 2, null], [U1, off, 0, null], [ENDED, endedM, 0, null], [DRAFT, endedM, 0, null], [OTHER, b, 0, null]])
  await q('insert into project_member(project_id,user_id,joined_on,left_on) values($1,$2,app_today()+$3::int,case when $4::int is null then null else app_today()+$4::int end)', [pid, uid, start, end]);
const before = (await q('select count(*)::int n from project_member'))[0].n;

await q("select set_config('app.uid',$1,false)", [b]); await db.exec('set role app_api');
const raw = await q('select user_id, source, role from topic_member_effective($1) order by source, role', [T]);
const has = (uid, src, role) => raw.some((r) => r.user_id === uid && r.source === src && r.role === role);
assert.ok(has(a, 'topic', 'member') && has(a, 'DEMO-P-01', 'member'), '直属且在单元的，两个来源各一行'); n++;
assert.ok(has(b, 'DEMO-P-01', 'member') && has(c, 'DEMO-P-01', 'member') && has(c, 'DEMO-P-02', 'member'), '研究单元成员带单元编号'); n++;
assert.ok(has(uOwner1, 'DEMO-P-01', 'owner') && has(uOwner2, 'DEMO-P-02', 'owner'), '研究单元负责人算课题成员'); n++;
for (const x of [gone, later, off, endedM, draftM, tOwner]) assert.ok(!raw.some((r) => r.user_id === x), '离开、未到、停用、结束或申请中的单元、课题负责人本人不在推导里'); n++;
assert.equal(raw.length, 7, '共 7 行'); n++;

const rows = await q('select user_id, direct, units, joined_on from api.topic_member_effective where topic_id=$1', [T]);
assert.equal(rows.length, 5, '每人一行：甲、乙、丙、两位单元负责人'); n++;
const row = (uid) => rows.find((r) => r.user_id === uid);
assert.equal(row(a).direct, true); assert.equal(row(b).direct, false); n++;
assert.deepEqual(row(c).units.map((u) => u.code), ['DEMO-P-01', 'DEMO-P-02'], '在两个单元的，两个都列'); n++;
assert.deepEqual(row(uOwner2).units, [{ id: U2, code: 'DEMO-P-02', name: 'DEMO-P-02', owner: true }], '负责人标 owner'); n++;
assert.equal(row(b).joined_on, null, '只经研究单元的没有直属加入日期'); n++;
assert.equal((await q('select count(*)::int n from api.topic_member_effective where topic_id=$1', [OTHER]))[0].n, 1, '别的课题互不串'); n++;

const p = (await q('select members, direct_members, member from api.project where id=$1', [T]))[0];
assert.equal(p.members, 5, '总人数与名单一致'); n++;
assert.equal(p.direct_members, 1, '直属人数不变'); n++;
assert.equal((await q('select members from api.project where id=$1', [U1]))[0].members, 3, '研究单元人数不变（不含负责人）'); n++;
assert.equal(p.member, false, 'is_on_project 照旧只看直属名单'); n++;
assert.equal((await q("select has_perm('budget.project',$1) ok", [T]))[0].ok, false, '不放宽课题权限'); n++;

await db.exec('reset role');
assert.equal((await q('select count(*)::int n from project_member'))[0].n, before, '不往名单里写行'); n++;
await q("select set_config('app.uid','',false)"); await db.exec('set role app_api');
assert.equal((await q('select count(*)::int n from api.topic_member_effective'))[0].n, 0, '未登录看不到'); n++;
await db.exec('reset role');

// ---------- 页面：虚构数据渲染 NativeMembers ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const ts = wreq('typescript');
const { renderToStaticMarkup } = wreq('react-dom/server');
const React = wreq('react');
const SRC = path.resolve('web/src');
const apiMock = { useViews: () => ({ data: undefined, error: undefined, reload: () => {} }), rpc: () => Promise.resolve(null), subjectsOf: () => [], prefetch: () => {},
  view: () => Promise.resolve([]), list: (v) => (Array.isArray(v) ? v : []), ApiError: class extends Error {}, personLabel: (x) => String(x?.name ?? x ?? '') };
const cache = new Map();
function load(file) {
  if (file === path.join(SRC, 'api.ts')) return apiMock;
  if (cache.has(file)) return cache.get(file).exports;
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText.replaceAll('import.meta.env.DEV', 'false');
  const module = { exports: {} };
  cache.set(file, module);
  const req = (m) => {
    if (!m.startsWith('.') && !m.startsWith('@/')) return wreq(m);
    const base = m.startsWith('@/') ? path.join(SRC, m.slice(2)) : path.resolve(path.dirname(file), m);
    const hit = [base, `${base}.ts`, `${base}.tsx`].find((x) => existsSync(x) && !x.endsWith('/'));
    if (!hit || /\.css$/.test(hit)) return {};
    return load(hit);
  };
  new Function('require', 'module', 'exports', js)(req, module, module.exports);
  return module.exports;
}
const { NativeMembers } = load(path.join(SRC, 'native/topic/TopicPage.tsx'));
const TP = { id: 't1', code: 'DEMO-P', name: '虚构课题', kind: 'project', layer: 'big', owner_id: 'o', can_roster: false, active: true };
const ME = { id: 'm1', name: '虚构本人', perms: [], scoped: [] };
const direct = [{ id: 'pm1', project_id: 't1', user_id: 'a1', user_name: '虚构直属甲', joined_on: '2026-12-01', left_on: null, added_by_name: null, holding: 0, person_id: 'pa', person_name: '虚构直属甲', linked: true }];
const via = [
  { topic_id: 't1', key: 'pa', person_id: 'pa', user_id: 'a1', person_name: '虚构直属甲', rank_label: null, linked: true, direct: true, joined_on: '2026-12-01', units: [{ id: 'u1', code: 'DEMO-P-01', name: '单元一', owner: false }] },
  { topic_id: 't1', key: 'pc', person_id: 'pc', user_id: 'm1', person_name: '虚构两单元丙', rank_label: 'Intern', linked: true, direct: false, joined_on: null, units: [{ id: 'u1', code: 'DEMO-P-01', name: '单元一', owner: false }, { id: 'u2', code: 'DEMO-P-02', name: '单元二', owner: false }] },
  { topic_id: 't1', key: 'pd', person_id: 'pd', user_id: null, person_name: '虚构单元负责人', rank_label: null, linked: false, direct: false, joined_on: null, units: [{ id: 'u2', code: 'DEMO-P-02', name: '单元二', owner: true }] },
  { topic_id: 't2', key: 'px', person_id: 'px', user_id: 'x1', person_name: '虚构别的课题', rank_label: null, linked: true, direct: false, joined_on: null, units: [] },
];
globalThis.window ??= { matchMedia: () => ({ matches: false }) };   // 表按屏宽分两种画法，这里按电脑
const page = renderToStaticMarkup(React.createElement(NativeMembers, { r: TP, me: ME, all: direct, via, persons: [], shares: [], setAct: () => {} }));
for (const s of ['直属成员', '经研究单元', '虚构两单元丙', 'DEMO-P-01、DEMO-P-02', 'DEMO-P-02 负责人', '未登录']) { assert.ok(page.includes(s), `课题页成员有「${s}」`); n++; }
assert.ok(!page.includes('虚构别的课题'), '别的课题的人不列'); n++;
assert.ok(!page.slice(page.indexOf('>经研究单元<')).includes('虚构直属甲'), '直属的不在「经研究单元」里重复'); n++;
const unitPage = renderToStaticMarkup(React.createElement(NativeMembers, { r: { ...TP, layer: 'paper' }, me: ME, all: direct, via, persons: [], shares: [], setAct: () => {} }));
assert.ok(!unitPage.includes('经研究单元'), '研究单元页不列'); n++;
console.log(`topic member effective: ${n} assertions passed`); await db.close();
