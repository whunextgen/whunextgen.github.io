// 研究三项（第二轮整理第 4 步；web/src/nav.ts、web/src/main.tsx、web/src/pages/Research.tsx、web/src/pages/Unit.tsx、web/src/pages/Home.tsx、worker/src/index.ts）。
// 只用虚构数据；页面用的视图数据取自本地数据库（各人以自己的身份读 api.*，权限与线上同一套规则）。核对：
// 一、边栏「研究」一组只有三项：研究目录、迭代、成果；名字一个词；双周表、双选不再单列；
// 二、研究目录三栏：目录、双选、研究单元申请，地址 #/research[/select|/apply][/<参数>]；
// 三、双选、研究单元申请在新栏照原来的组件办，按钮按权限出现；#/apply 只办立项；
// 四、研究单元主页登双周表：负责人和名单里的人只在登记日出登记表，不补登；旁人只看；
// 五、首页待办的双周表链到对应单元主页的双周表一节；#/unit/mine 按本人的研究单元再定去处；
// 六、旧地址跳转（movedRoute，location.replace）；站内链接、通知卡片不再指向旧地址；
// 七、成果页有宣传、论文支持、平行投稿报备的入口，宣传的代码不动；
// 八、没有页丢入口；英文词典有新名字。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块：TypeScript 转成 CommonJS；视图数据取自下面的本地数据库 ----------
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
const React = { ...React0, useEffect: (f) => { f(); } };
const SRC = path.resolve('web/src');
let FIX = {};
const match = (r, f) => !f || Object.entries(f).every(([k, v]) => String(r[k]) === String(v));
const apiMock = {
  useViews: (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v, f]]) => [k, (FIX[v] ?? []).filter((r) => match(r, f))])), error: undefined, reload: () => {} }),
  rpc: () => Promise.resolve(null),
  subjectsOf: () => [], prefetch: () => {}, view: () => Promise.resolve([]), list: (v) => (Array.isArray(v) ? v : []), readPresence: () => null,
  ApiError: class extends Error {}, personLabel: (x) => String(x?.name ?? x ?? ''),
};
const cache = new Map();
function load(file) {
  if (file === path.join(SRC, 'api.ts')) return apiMock;
  if (cache.has(file)) return cache.get(file).exports;
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  cache.set(file, module);
  const req = (m) => {
    if (m === 'react') return React;
    if (!m.startsWith('.')) return wreq(m);
    const base = path.resolve(path.dirname(file), m);
    const hit = [base, `${base}.ts`, `${base}.tsx`].find((p) => existsSync(p) && !p.endsWith('/'));
    if (!hit || /\.css$/.test(hit)) return {};
    return load(hit);
  };
  new Function('require', 'module', 'exports', js)(req, module, module.exports);
  return module.exports;
}
const nav = load(path.join(SRC, 'nav.ts'));
const { ResearchDir, RESEARCH_TAB_NAMES } = load(path.join(SRC, 'pages/Research.tsx'));
const { UnitPage, UnitMine } = load(path.join(SRC, 'pages/Unit.tsx'));
const { ApplyPage } = load(path.join(SRC, 'pages/Apply.tsx'));
const { MyHome } = load(path.join(SRC, 'pages/MyHome.tsx'));
const { AccountPage } = load(path.join(SRC, 'pages/MyAccount.tsx'));   // 0620 起首页就是任务面板（原「我的 › 卡片」撤下）
const html = (el) => { replaced.length = 0; return renderToStaticMarkup(el); };
const h = React0.createElement;
const tabsOf = (s) => [...s.matchAll(/<button role="tab" aria-selected="(true|false)"[^>]*>([^<]+)<\/button>/g)].map((m) => [m[2], m[1] === 'true']);

// ---------- 本地数据库：人、课题、研究单元、研究单元申请、双选 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let TODAY = '2026-12-07';   // 2026-12-07 是一期的第一天（登记日）；12-09 不是
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.today',$2,false)", [uid ?? '', TODAY]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const user = async (name, role = 'member', rank = 'intern') => { const id = (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id; await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]); return id; };
const M = await user('虚构成员', 'member', 'assistant'), TO = await user('虚构课题负责人'), P = await user('虚构单元负责人'), P2 = await user('虚构两单元成员'), X = await user('虚构旁人'), F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), A = await user('虚构助理');
await q("insert into rbac_grant (user_id, role_id, from_date) select $1, id, date '2026-01-01' from rbac_role where code = 'assistant'", [A]);
const T1 = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T1','虚构课题甲',$1,'big',true,false,'project') returning id", [TO]))[0].id;
const unit = async (code, name) => (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,recruiting) values($1,$2,$3,'paper',$4,true,false,'project','2026-11-20',true) returning id", [code, name, P, T1]))[0].id;
const U1 = await unit('DEMO-T1-01', '虚构单元一'), U2 = await unit('DEMO-T1-02', '虚构单元二');
await q("insert into project_member(project_id,user_id,joined_on) values($1,$3,'2026-11-01'), ($2,$3,'2026-11-01')", [U1, U2, P2]);
// 成员提一份研究单元申请，挂在课题甲下面，待课题负责人同意
const UA = (await as(M, () => q("select propose_unit(null,$1,'虚构申请的单元',null,null,'虚构说明',null) v", [T1])))[0].v;
// 双选：成员对单元一表达意向
await as(M, () => q("select express_interest($1,'虚构意向',null)", [U1])).catch(() => null);

// 以某人的身份读页面要用的视图，日期换成文本，与接口返回的一样
const VIEWS = ['me', 'project', 'project_tag', 'research_unit', 'unit_apply', 'users', 'recruit', 'recruit_interest', 'trial', 'people_pick', 'person_pick',
  'my_todo', 'biweekly_status', 'biweekly_report', 'snapshot', 'snapshot_pdf', 'snapshot_pitch', 'query', 'project_member', 'milestone', 'achievement', 'submission', 'submission_review'];
const fixFor = async (uid) => {
  const out = {};
  for (const v of VIEWS) { try { out[v] = JSON.parse(JSON.stringify(await as(uid, () => q(`select * from api.${v}`)), (k, x) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/.test(x) ? x.slice(0, 10) : x))); } catch { out[v] = []; } }
  return out;
};
const meOf = async (uid) => { const [me] = await as(uid, () => q('select id, name, role, perms, scoped, has_salary from api.me')); return { ...me, perms: [...me.perms], scoped: [...(me.scoped ?? [])] }; };
const ME = {}; for (const [k, id] of Object.entries({ 成员: M, 课题负责人: TO, 单元负责人: P, 两单元成员: P2, 旁人: X, 财务岗: F, 中心负责人: D, 中心助理: A })) ME[k] = await meOf(id);
assert.ok(ME.中心助理.perms.includes('budget.evaluate') && !ME.成员.perms.includes('budget.evaluate'), '中心助理核对研究单元申请（budget.evaluate）'); n++;

// ---------- 一、研究组三项 ----------
const hrNav = { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false };
for (const [k, me] of Object.entries(ME)) {
  const g = nav.navGroups(me, k === '课题负责人' || k === '单元负责人', hrNav).find((x) => x.key === 'research');
  const seesThesis = me.perms.includes('people.manage');
  const pages = seesThesis
    ? [['/research', '研究目录'], ['/iterate', '迭代'], ['/outcome', '成果'], ['/thesis-overview', '毕业论文总览']]
    : [['/research', '研究目录'], ['/iterate', '迭代'], ['/outcome', '成果']];
  assert.deepEqual(g.pages, pages, `${k}：研究组边栏${seesThesis ? '四项（毕业论文总览只给中心负责人和有人员维护权限的人）' : '三项'}`); n++;
  for (const [to, l] of g.pages) { if (to !== '/thesis-overview') { assert.ok(l.length <= 4 && !/与|管理/.test(l), `${k}：「${l}」一个词`); n++; } }
  const all = [...g.pages, ...g.more].map(([to]) => to);
  for (const old of ['/biweekly', '/select', '/milestones']) { assert.ok(!all.includes(old), `${k}：研究组不再单列 ${old}`); n++; }
  assert.deepEqual(g.more.map(([to]) => to), ['/apply', '/promotion', '/paper-post', '/parallel-report'], `${k}：研究纵览「本组的页」另列立项和成果页进的三页`); n++;
  const every = nav.navGroups(me, false, hrNav).flatMap((x) => [...x.pages, ...x.more]).map(([, l]) => l);
  assert.ok(!every.includes('双周表') && !every.includes('双选'), `${k}：边栏和各纵览页都没有双周表、双选的单独入口`); n++;
}

// ---------- 二、研究目录三栏 ----------
assert.deepEqual(nav.RESEARCH_TABS, ['dir', 'select', 'apply']); n++;
assert.deepEqual(Object.values(RESEARCH_TAB_NAMES), ['目录', '双选', '研究单元申请']); n++;
for (const [route, want] of [['/research', { tab: 'dir', arg: '' }], ['/research/mine', { tab: 'dir', arg: 'mine' }], [`/research/${U1}`, { tab: 'dir', arg: U1 }], ['/research/select', { tab: 'select', arg: '' }],
  ['/research/apply', { tab: 'apply', arg: '' }], ['/research/apply/new', { tab: 'apply', arg: 'new' }], [`/research/apply/${UA}`, { tab: 'apply', arg: UA }], ['/topic/x', null]]) {
  assert.deepEqual(nav.researchRoute(route), want, `${route} 的栏和参数`); n++;
}
for (const [args, href] of [[[], '#/research'], [['dir', 'mine'], '#/research/mine'], [['select'], '#/research/select'], [['apply', 'new'], '#/research/apply/new']]) { assert.equal(nav.researchHref(...args), href); n++; }
const main = readFileSync('web/src/main.tsx', 'utf8');
assert.ok(main.includes("current === '/research' ? <ResearchDir me={me} {...(researchRoute(route) ?? { tab: 'dir', arg: '' })} />"), '研究目录按地址选栏'); n++;
const dir = async (who, tab, arg = '') => { FIX = await fixFor(ME[who].id); return html(h(ResearchDir, { me: ME[who], tab, arg })); };
let s = await dir('成员', 'dir');
assert.deepEqual(tabsOf(s), [['目录', true], ['双选', false], ['研究单元申请', false]], '默认在目录一栏'); n++;
assert.ok(s.includes('<h2>研究目录</h2>') && s.includes('虚构单元一') && s.includes('本期双周表') && s.includes('href="#/research/apply/new"'), '目录一栏：按课题列研究单元、本期双周表一列；页首申请研究单元'); n++;
assert.ok(!s.includes('新立课题'), '新立课题只给财务岗'); n++;
assert.ok((await dir('财务岗', 'dir')).includes('新立课题'), '财务岗在目录一栏新立课题'); n++;
assert.deepEqual(tabsOf(await dir('成员', 'select')), [['目录', false], ['双选', true], ['研究单元申请', false]]); n++;
assert.deepEqual(tabsOf(await dir('成员', 'apply')), [['目录', false], ['双选', false], ['研究单元申请', true]]); n++;

// ---------- 三、双选、研究单元申请在新栏办 ----------
s = await dir('成员', 'select');
assert.ok(s.includes('可以参与的研究') && s.includes('虚构单元一') && s.includes('我的试做'), '双选一栏是原来的双选页'); n++;
assert.ok(!s.includes('<h2>双选</h2>'), '双选一栏不另出大标题'); n++;
assert.ok(!s.includes('我负责的招募与成员'), '成员不负责招募'); n++;
s = await dir('单元负责人', 'select');
assert.ok(s.includes('我负责的招募与成员') && s.includes('加入并开始试做'), '单元负责人在双选一栏接收成员、开试做'); n++;
s = await dir('旁人', 'select');
assert.ok(s.includes('表达意向'), '不在名单里的人可以表达意向'); n++;
// 研究单元申请：原来的 UnitApplyCard（id="unit-apply"），同意、确认成立、撤回按权限出
const row = (s) => s.slice(s.indexOf(`id="unit-apply-${UA}"`), s.indexOf('</tr>', s.indexOf(`id="unit-apply-${UA}"`)));
s = await dir('课题负责人', 'apply');
assert.ok(s.includes('id="unit-apply"') && s.includes('虚构申请的单元') && s.includes('待课题负责人同意'), '研究单元申请一栏列出挂在本人课题下的申请'); n++;
assert.ok(/>同意</.test(row(s)) && /退回/.test(row(s)) && !/确认成立/.test(row(s)), '所挂课题的负责人：同意、退回'); n++;
s = await dir('成员', 'apply');
assert.ok(/>修改</.test(row(s)) && /撤回/.test(row(s)) && !/>同意</.test(row(s)), '申请人：修改、撤回，不能同意'); n++;
s = await dir('中心助理', 'apply');
assert.ok(/确认成立/.test(row(s)) && !/>同意</.test(row(s)), '中心助理：确认成立（对照纪要核对）'); n++;
s = await dir('旁人', 'apply');
assert.ok(s.includes('id="unit-apply"') && !s.includes(`id="unit-apply-${UA}"`) && s.includes('申请成立研究单元'), '旁人看不到别人的申请，可以自己申请'); n++;
s = await dir('课题负责人', 'apply', UA);
assert.ok(s.includes(`id="unit-apply-${UA}" class="hl"`), '#/research/apply/<申请> 定位到那一笔'); n++;
FIX = await fixFor(M);
s = html(h(ApplyPage, { me: ME.成员 }));
assert.ok(s.includes('<h2>立项</h2>') && !s.includes('id="unit-apply"') && s.includes('href="#/research/apply"'), '#/apply 只办立项，研究单元申请链到研究目录'); n++;

// ---------- 四、研究单元主页登双周表 ----------
const unitPage = async (who, id = U1, tab = 'now') => { FIX = await fixFor(ME[who].id); return html(h(UnitPage, { me: ME[who], id, tab })); };
const bwSec = (s) => s.slice(s.indexOf('id="sec-biweekly"'), s.indexOf('</section>', s.indexOf('id="sec-biweekly"')));
const bw0 = (await as(P, () => q('select open, can_fill, filled, period_start::text p from api.biweekly_status where project_id = $1', [U1])))[0];
assert.deepEqual([bw0.open, bw0.can_fill, bw0.filled, bw0.p], [true, true, false, '2026-12-07'], '登记日：单元负责人可以登记、尚未登记'); n++;
s = await unitPage('单元负责人');
assert.ok(bwSec(s).includes('<form') && bwSec(s).includes('写作进度') && bwSec(s).includes('>登记</button>'), '登记日：单元负责人在主页本期一栏登记'); n++;
assert.ok(s.includes(`href="#/unit/${U1}/biweekly"`) && s.includes('登双周表'), '页首「登双周表」滚到本页双周表一节'); n++;
assert.ok(!s.includes('href="#/biweekly"'), '主页不再链到双周表页'); n++;
assert.ok(bwSec(await unitPage('两单元成员')).includes('<form'), '名单里的人也能登'); n++;
assert.ok(!bwSec(await unitPage('旁人')).includes('<form'), '旁人只看，不出登记表'); n++;
assert.ok(!bwSec(await unitPage('财务岗')).includes('<form'), '财务岗只看'); n++;
assert.deepEqual(tabsOf(await unitPage('单元负责人', U1, 'biweekly')).find(([, on]) => on), ['本期', true], '#/unit/<编号>/biweekly 打开本期一栏'); n++;
const ui = readFileSync('web/src/pages/Unit.tsx', 'utf8');
assert.ok(/toBw\) scrollToAnchor\('sec-biweekly'\)/.test(ui), '并滚到双周表一节'); n++;
// 登记日规矩照旧：不是登记日的不出登记表、不补登；登记照旧走 save_biweekly_report，数据库也拒绝
TODAY = '2026-12-09';
s = await unitPage('单元负责人');
assert.ok(!bwSec(s).includes('<form') && bwSec(s).includes('不能补登') && bwSec(s).includes('下一个登记日'), '过了登记日：不出登记表，提示不能补登和下一个登记日'); n++;
await assert.rejects(() => as(P, () => q("select save_biweekly_report($1,'2026-12-07','idea','问','做','变',null,'分','下')", [U1])), '登记日以外数据库也不收'); n++;
TODAY = '2026-12-07';
await as(P, () => q("select save_biweekly_report($1,'2026-12-07','idea','虚构问题','做','变',null,'分','下')", [U1]));
s = await unitPage('单元负责人');
assert.ok(bwSec(s).includes('本期已登记') && bwSec(s).includes('更新登记'), '登记日当天登了的可以更新'); n++;
assert.ok(readFileSync('web/src/pages/Biweekly.tsx', 'utf8').includes("rpc('save_biweekly_report'"), '登记用原来的接口'); n++;

// ---------- 五、待办链接、#/unit/mine ----------
// 待办在库里算（0342 todo_t1_home → my_todo_all → api.my_todo），首页照 api.my_todo 显示：先查库，再看首页
const todoOf = async (who) => (await as(ME[who].id, () => q("select kind, obj_id, link from api.my_todo where kind like 'biweekly%' order by link")));
assert.deepEqual((await todoOf('两单元成员')).map((r) => [r.kind, r.obj_id, r.link]), [['biweekly_open', U2, `#/unit/${U2}/biweekly`]], '库里的待办：该登的单元一条（已登的单元一不列），链到那个单元主页的双周表'); n++;
assert.deepEqual(await todoOf('旁人'), [], '库里的待办：不在研究单元里的没有双周表'); n++;
const home = async (who) => { FIX = await fixFor(ME[who].id); // 首页任务面板在 effect 里挂事件；只在渲染时给个 window 空壳（常驻会让 PGlite 当成浏览器）
  globalThis.window = { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, location: { hash: '' } };
  try { return html(h(MyHome, { me: ME[who], tab: 'turn' })); } finally { delete globalThis.window; } };
s = await home('两单元成员');
assert.ok(s.includes(`href="#/unit/${U2}/biweekly"`) && s.includes('双周表 · 虚构单元二'), '待办（任务 · 本期）：该登的单元一条，链到那个单元主页的双周表'); n++;
assert.ok(!s.includes(`href="#/unit/${U1}/biweekly">登记`) && !s.includes('href="#/biweekly"'), '已登的不再列；不再链到双周表页'); n++;
assert.ok(!/#\/unit\/[0-9a-f-]{36}\/biweekly/.test(await home('旁人')), '不在研究单元里的没有双周表待办'); n++;
// 六、「集群账号」一栏：不在研究单元里也能登记或申请（议题 #234）；0620 起在「我的 › 账号」
FIX = await fixFor(X); const outsider = html(h(AccountPage, { me: ME.旁人 }));
assert.ok(outsider.includes('集群账号') && outsider.includes('GPU 集群的登录用户名') && outsider.includes('登记本人的集群用户名'), '我的 › 账号有集群账号一栏，还没有研究单元也能登记'); n++;
assert.ok(outsider.includes('申请集群账号'), '还没有集群账号的可以申请'); n++;
const mine = async (who, tab = 'biweekly') => { FIX = await fixFor(ME[who].id); html(h(UnitMine, { me: ME[who], tab })); return replaced[0]; };
assert.equal(await mine('单元负责人'), '#/research/mine', '负责两个研究单元：到研究目录「我参与的」'); n++;
assert.equal(await mine('两单元成员'), '#/research/mine'); n++;
await q('update project_member set left_on = $2 where project_id = $1 and user_id = $3', [U2, '2026-12-01', P2]);
assert.equal(await mine('两单元成员'), `#/unit/${U1}/biweekly`, '只在一个研究单元里：直接到它主页的双周表一节'); n++;
assert.equal(await mine('两单元成员', 'roster'), `#/unit/${U1}/roster`, '其他标签照带'); n++;
assert.equal(await mine('旁人'), '#/s-research', '不在研究单元里：到研究纵览（全中心的双周表汇总）'); n++;
assert.equal(await mine('财务岗'), '#/s-research', '财务岗看汇总在研究纵览'); n++;
assert.ok(/const unitR = route\.match\(\/\^\\\/unit\\\/\(\[0-9a-f-\]\{36\}\|mine\)/.test(main) && main.includes("unitR[1] === 'mine' ? <UnitMine"), '#/unit/mine 有路由'); n++;
const panel = readFileSync('web/src/pages/MyHome.tsx', 'utf8');   // 0620：原个人卡片（card.tsx）撤下，入口在首页任务面板
assert.ok(panel.includes('href="#/unit/mine/biweekly"'), '首页任务面板的「双周表」到本人研究单元的双周表'); n++;

// ---------- 六、旧地址 ----------
const src = main.slice(main.indexOf('export function movedRoute'), main.indexOf('\n}\n', main.indexOf('export function movedRoute')) + 2)
  .replace('export function movedRoute(route: string): string | null', 'return function (route)');
const movedRoute = new Function(src)();
const ID = '11111111-2222-3333-4444-555555555555';
for (const [from, to] of [['/select', '/research/select'], ['/select/whatever', '/research/select'], ['/select?x=1', '/research/select'],
  ['/biweekly', '/unit/mine/biweekly'], ['/biweekly/x', '/unit/mine/biweekly'],
  ['/milestones', '/outcome'], ['/milestones?kind=accept', '/outcome?kind=accept'],
  ['/apply/unit', '/research/apply'], ['/apply/new', '/research/apply/new'], [`/apply/${ID}`, `/research/apply/${ID}`], [`/projects/${ID}`, `/research/apply/${ID}`]]) {
  assert.equal(movedRoute(from), to, `${from} → ${to}`); n++;
}
for (const r of ['/apply', '/apply?x=1', '/iterate', '/iterate/submit', `/iterate/apply/cog/${ID}`, '/outcome', '/research', '/research/select', '/research/apply/new', '/unit/mine/biweekly', `/unit/${ID}/biweekly`, '/promotion', '/paper-post', '/parallel-report']) {
  assert.equal(movedRoute(r), null, `${r} 不跳`); n++;
}
assert.ok(/location\.replace\(`#\$\{moved\}`\)/.test(main), '旧地址用 location.replace 换，不留历史'); n++;
assert.ok(readFileSync('web/src/native/registry.tsx', 'utf8').includes("r.current === '/outcome') return <NativeOutcome") && !main.includes("current === '/milestones'") && !main.includes("current === '/select'") && !main.includes("current === '/biweekly'"), '成果在 #/outcome；双选、双周表、里程碑不再单独成页'); n++;
// 站内链接不再指向旧地址（注释不算）
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []);
const code = (f) => readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
for (const f of [...walk('web/src'), 'worker/src/index.ts']) {
  const c = code(f);
  assert.ok(!/#\/(select|biweekly|milestones)\b/.test(c), `${f} 还有指向 #/select、#/biweekly、#/milestones 的链接`); n++;
  assert.ok(!/#\/apply\/(unit|new|\$\{)/.test(c), `${f} 还有指向 #/apply 研究单元申请的链接`); n++;
}
// 通知卡片：研究单元申请去研究目录的栏，双周表去本人研究单元或研究纵览，双周表的飞书任务直达那个单元；数据库函数里拼的链接不改，靠前端跳转
const worker = readFileSync('worker/src/index.ts', 'utf8');
const rules = worker.slice(worker.indexOf('const NOTICE_RULES'), worker.indexOf('const NOTICE_FIELDS'));
assert.ok(!/'\/(biweekly|select|milestones)'/.test(rules), '通知规则不再指向旧地址'); n++;
for (const r of [/研究单元申请待同意\/, '研究单元申请待同意', '\/research\/apply'/, /\/\^双周表\(登记情况\|本期结果\)\/, '双周表', '\/s-research'/, /\[\/双周表\/, '双周表', '\/unit\/mine\/biweekly'\]/, /\/年度立项申请\|延续申请\/, '立项与延续申请', '\/apply'/]) { assert.ok(r.test(rules), `通知规则 ${r}`); n++; }
assert.ok(worker.includes('`${origin}/#/research/apply/${body.act.unit}`') && worker.includes("#/unit/${row.project_id && /^[0-9a-f-]{36}$/.test(row.project_id) ? row.project_id : 'mine'}/biweekly"), '卡片直达申请那一笔；双周表任务直达单元'); n++;

// ---------- 七、成果页 ----------
// 12-23 第二次审：稿件一张可排序的表，里程碑是第二栏；成果、评审在点进去的那篇稿件里（OutcomePane，和研究单元页共用）
const outcome = readFileSync('web/src/native/outcome/OutcomePage.tsx', 'utf8');
for (const l of ['稿件', '里程碑', '登记投稿']) { assert.ok(outcome.includes(`t('${l}')`), `成果页有「${l}」`); n++; }
const inOne = readFileSync('web/src/native/unit/OutcomePane.tsx', 'utf8');
for (const l of ['评审', '各轮投稿', '成果等级', 'ARR 担保']) { assert.ok(inOne.includes(`t('${l}')`), `一篇稿件里有「${l}」`); n++; }
assert.ok(/rpc\('submission_save', \{ id: null/.test(outcome), '登记投稿走原来的办理'); n++;
assert.ok(!outcome.includes('从这里办'), '不再有「从这里办」'); n++;
assert.ok(readFileSync('web/src/milestones.tsx', 'utf8').includes('#/parallel-report'), '平行投稿报备从投稿点进'); n++;
assert.equal(execFileSync('git', ['diff', '--name-only', 'HEAD', '--', 'web/src/pages/Promotion.tsx', 'worker/src/promotion.ts', 'test/promotion.test.mjs'], { encoding: 'utf8' }).trim(), '', '组内宣传的代码不动'); n++;
for (const f of ['web/src/pages/PaperPost.tsx', 'web/src/pages/ParallelReport.tsx', 'web/src/milestones.tsx']) { assert.ok(readFileSync(f, 'utf8').includes('href="#/outcome"'), `${f} 链到成果`); n++; }

// ---------- 八、没有页丢入口；英文 ----------
// 改版前研究组的每一页，改版后在边栏、纵览页「本组的页」、研究目录的栏、成果页的入口或研究单元主页里找得到
const enter = { '/select': '研究目录「双选」一栏', '/biweekly': '研究单元主页（研究目录点研究单元）', '/milestones': '成果', '/apply': '立项（研究纵览「本组的页」）', '/promotion': '成果页、本组的页', '/paper-post': '成果页、本组的页', '/parallel-report': '成果页、本组的页' };
for (const [k, me] of Object.entries(ME)) {
  const g = nav.navGroups(me, false, hrNav).find((x) => x.key === 'research');
  const reach = new Set([g.home, ...g.pages.map(([to]) => to), ...g.more.map(([to]) => to)]);
  for (const old of ['/research', '/iterate', '/biweekly', '/select', '/milestones', '/apply', '/promotion', '/paper-post', '/parallel-report']) {
    const to = movedRoute(old) ?? old;
    const ok = reach.has(to) || (to.startsWith('/research/') && reach.has('/research')) || (to === '/unit/mine/biweekly' && reach.has('/research'));
    assert.ok(ok, `${k}：${old} 丢了入口（应在${enter[old] ?? '研究组'}）`); n++;
  }
}
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['目录', '双选', '研究单元申请', '研究目录', '迭代', '成果', '组内宣传', '论文支持', '平行投稿报备']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里少了「${l}」`); n++; }

console.log(`research-three：${n} 项断言全部通过`);
