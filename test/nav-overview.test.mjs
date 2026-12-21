// 边栏六组与纵览页（第二轮整理第 1 步；web/src/nav.ts、web/src/overview.tsx、web/src/main.tsx）。只用虚构数据。核对：
// 一、六组的顺序、名字和组标题进的纵览页；名字里没有「与」「管理」（人事一组也按一词起名，见 test/hr-merge.test.mjs）；
// 二、各角色（成员、课题负责人、财务岗、中心负责人、人事岗）边栏上看到的项，权限取自数据库（api.me、api.hr_navigation）；
// 三、没有页丢入口：逐一对照改版前的边栏（下面 OLD 是改版前 main.tsx 的 groups 原样搬来），改版前每个角色看得到的页，
//     改版后都在对应一组的边栏或纵览页「本组的页」里，或者旧地址跳到新地址；
// 四、旧地址跳转（movedRoute，location.replace）；站内链接、通知卡片不再指向旧地址；
// 五、纵览页在 main.tsx 有路由、页尾列本组的页；改名的页面大标题；英文词典里有新名字。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 nav.ts（用 web 的 TypeScript 转成 CommonJS；t() 原样返回中文） ----------
const ts = createRequire(new URL('../web/package.json', import.meta.url))('typescript');
const load = (file, mods) => {
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', js)((m) => mods[m], module, module.exports);
  return module.exports;
};
const t = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const { navGroups, navSide } = load('web/src/nav.ts', { './i18n': { t } });

// ---------- 改版前的边栏（v1.18.9 main.tsx 的 groups，原样） ----------
const can = (me, ...c) => c.some((x) => me.perms?.includes(x));
const keep = (...p) => p.filter(Boolean);
function OLD(me, inTopic, hrNav) {
  const seesCards = can(me, 'read.finance') || me.scoped?.includes('card.read');
  const seesStaff = can(me, 'read.finance');
  const seesPeople = can(me, 'read.people'), seesRes = can(me, 'read.resource');
  const seesDesk = can(me, 'budget.setup', 'ledger.post');
  const seesToken = can(me, 'budget.issue', 'budget.approve');
  const seesAdmin = can(me, 'read.admin', 'rbac.manage', 'user.manage', 'rule.manage', 'card.manage');
  const seesCaps = can(me, 'budget.approve', 'budget.setup'), seesReview = can(me, 'budget.review'), seesLegacy = can(me, 'read.legacy') || seesAdmin;
  const canUse = seesStaff || can(me, 'request.process') || inTopic;
  return [
    { label: '', home: '', pages: keep(['/', '我的待办'], ['/guide', '使用指南'], ['/path', '成长主线'], ['/members', '加入与考核'], ['/courses', '训练课程'], ['/council', '联席会议'], ['/tasks', '任务管理'], ['/group-notice', '群通知记录'], !can(me, 'salary.read') && !!me.has_salary && ['/salary', '我的工资'], seesCards && ['/center', '中心总览']) },
    { label: '研究', home: '/s-research', pages: keep(['/research', '课题与研究单元'], ['/iterate', '阶段稿与质疑'], ['/biweekly', '双周表'], ['/select', '双选'], ['/milestones', '里程碑与成果'], ['/apply', '立项与延续申请'], ['/promotion', '组内宣传'], ['/paper-post', '论文支持'], ['/parallel-report', '平行投稿报备']) },
    { label: '经费使用', home: '/s-spend', pages: keep(!seesStaff && ['/plan', '年度档次'], !seesStaff && ['/budget', '预算编制'], canUse && ['/requests', '支出申请'], canUse && ['/petty', '备用金管理'], canUse && ['/resource', '资源申领'], ['/ask', '报销咨询']) },
    { label: '年度预算', home: '', pages: keep(seesStaff && ['/plan', '总预算与档次'], seesStaff && ['/budget', '预算编制'], seesCaps && ['/caps', '预算控制'], seesReview && ['/review', '年度决算'], seesDesk && ['/desk', '预算参数']) },
    { label: '项目', home: seesCards ? '/s-fund' : '', pages: keep(seesCards && ['/funds', '项目管理'], seesCards && ['/cards', '经费卡管理'], seesCards && ['/procure', '采购'], seesCards && ['/school', '报销与入账'], seesPeople && ['/staff', '人员经费'], can(me, 'salary.read') && ['/salary', '工资'], seesCards && ['/ledger', '明细账校准'], seesCards && ['/settle', '经费结清']) },
    { label: '资源', home: '/s-res', pages: keep(seesRes && ['/cluster', '集群管理'], seesRes && ['/api', 'API 管理'], seesRes && ['/pool', '资源调配'], seesRes && ['/stock', '资产盘点']) },
    { label: '人事', home: '/hr/summary', pages: keep(['/hr/summary', '人事汇总'], hrNav.manage && ['/hr/talent', '人才库与邮件库'], hrNav.recruit && ['/hr/recruit', '招录管理'], hrNav.calendar && ['/hr/calendar', '面试日历'], hrNav.onboarding && ['/hr/onboarding', '入职办理'], hrNav.personnel && ['/hr/people', '人员考核'], hrNav.exits && ['/hr/exit', '离职登记']) },
    { label: '代币', home: '', pages: keep(seesToken && ['/token', '代币系统']) },
    { label: '系统', home: '', pages: keep(seesPeople && ['/people', '人员档案'], can(me, 'recruit.manage') && ['/recruit', '招聘'], seesAdmin && ['/admin', '权限管理'], seesCards && ['/rules', '采购与报销要求'], seesLegacy && ['/history', '历史数据'], ['/agent', '智能体接入'], ['/feedback', '反馈'], ['/routes', '反馈分工'], ['/palette', '配色投票'], ['/naming', '中台征名']) },
  ].filter((g) => g.pages.length > 0);
}
// 改版前各页归到改版后的哪一组
const HOME_OF = { '': null, '研究': 'research', '经费使用': 'finance', '年度预算': 'finance', '项目': 'finance', '资源': 'finance', '代币': 'finance', '人事': 'hr', '系统': 'system' };
const MINE = ['/', '/guide', '/path', '/salary'], CENTER = ['/members', '/courses', '/council', '/tasks', '/group-notice'];
const groupOf = (oldLabel, path) => HOME_OF[oldLabel] ?? (MINE.includes(path) ? 'mine' : CENTER.includes(path) ? 'center' : path === '/center' ? 'finance' : null);

// ---------- 各角色的权限：取自数据库 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const user = async (name, role = 'member') => { const id = (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const M = await user('虚构成员'), TO = await user('虚构课题负责人'), F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), H = await user('虚构人事');
await q("insert into rbac_grant (user_id, role_id, from_date) select $1, id, current_date - 1 from rbac_role where code = 'hr'", [H]);
await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-N','虚构课题',$1,'big',true,false,'project')", [TO]);
const ROLES = { 成员: [M, false], 课题负责人: [TO, true], 财务岗: [F, false], 中心负责人: [D, false], 人事岗: [H, false] };
const who = {};
for (const [k, [id, inTopic]] of Object.entries(ROLES)) {
  const [me] = await as(id, () => q('select perms, scoped, has_salary from api.me'));
  const [hr] = await as(id, () => q('select * from api.hr_navigation'));
  who[k] = { me, inTopic, hr };
}
assert.ok(who.财务岗.me.perms.includes('read.finance') && who.中心负责人.me.perms.includes('read.finance') && !who.成员.me.perms.includes('read.finance'), '财务岗、中心负责人有 read.finance'); n++;
assert.ok(who.人事岗.me.perms.includes('read.people') && !who.人事岗.me.perms.includes('read.finance'), '人事岗看得到人员档案、看不到财务'); n++;

// ---------- 一、六组 ----------
for (const [k, w] of Object.entries(who)) {
  const g = navGroups(w.me, w.inTopic, w.hr);
  assert.deepEqual(g.map((x) => x.label), ['我的', '研究', '财务', '中心', '人事', '系统'], `${k}：六组的顺序和名字`); n++;
  assert.deepEqual(g.map((x) => x.home), ['/', '/s-research', '/s-finance', '/s-center', '/hr/summary', '/s-system'], `${k}：组标题进纵览页`); n++;
  for (const x of g) for (const [to, label] of [[x.home, x.label], ...x.pages]) { assert.ok(!/与|管理/.test(label), `${k}：边栏名字「${label}」（${to}）不出现「与」「管理」`); n++; }
  for (const x of g) { const all = [...x.pages, ...x.more].map(([to]) => to); assert.equal(new Set(all).size, all.length, `${k}：「${x.label}」一组没有重复的页`); n++; assert.ok(!all.includes(x.home), `${k}：纵览页本身不在列表里`); n++; }
}

// ---------- 二、各角色边栏上的项 ----------
const bar = (k) => Object.fromEntries(navGroups(who[k].me, who[k].inTopic, who[k].hr).map((g) => [g.label, g.pages.map(([, l]) => l)]));
const SAME = { 我的: ['成长主线', '账号', '使用指南'], 研究: ['研究目录', '迭代', '成果'], 中心: ['联席会议', '考核', '课程', '任务'] };
assert.deepEqual(bar('成员'), { ...SAME, 财务: [], 人事: [], 系统: ['智能体接入', '反馈'] }); n++;
assert.deepEqual(bar('课题负责人'), { ...SAME, 财务: ['单据', '库'], 人事: [], 系统: ['智能体接入', '反馈'] }); n++;
const staffFin = (k) => bar(k).财务;
// 改版第三块（12-16）：支出、资源改叫单据、库；入账并进单据的一栏，不再单列
assert.deepEqual(staffFin('财务岗').slice(0, 5), ['年度预算', '单据', '库', '项目', '工资'], '财务岗：年度预算排第一'); n++;
assert.deepEqual(staffFin('中心负责人').slice(0, 5), ['年度预算', '单据', '库', '项目', '工资'], '中心负责人：年度预算排第一'); n++;
assert.deepEqual(staffFin('中心负责人'), ['年度预算', '单据', '库', '项目', '工资', '代币']); n++;
for (const k of ['成员', '课题负责人', '人事岗']) { assert.ok(!staffFin(k).includes('年度预算'), `${k}看不到年度预算`); n++; }
for (const k of ['财务岗', '中心负责人']) { const g = navGroups(who[k].me, false, who[k].hr).find((x) => x.key === 'finance'); assert.deepEqual(g.pages.find(([, l]) => l === '年度预算'), ['/budget-year', '年度预算'], '年度预算进年度预算一页（第 2 步）'); n++; assert.deepEqual(g.pages.find(([, l]) => l === '工资'), ['/staff', '工资'], '工资先进人员经费页'); n++; }
assert.ok(bar('中心负责人').系统.includes('设置') && !bar('成员').系统.includes('设置'), '设置只给原来看得到权限管理的人'); n++;
assert.deepEqual(bar('人事岗').系统, ['人员档案', '智能体接入', '反馈']); n++;
assert.deepEqual(bar('人事岗').人事, ['招录', '入职', '考核', '离职'], '人事岗：组内四项，一项一个词'); n++;
for (const k of Object.keys(who)) { for (const l of ['配色投票', '中台征名']) { assert.ok(!Object.values(bar(k)).flat().includes(l), `${k}：${l}不上边栏`); n++; } }
for (const k of Object.keys(who)) {
  // 第 5 步：反馈分工并进反馈一页的「分工」一栏；配色投票、中台征名下线，纵览页也不再列（见 test/merge-rest.test.mjs）
  const sys = navGroups(who[k].me, who[k].inTopic, who[k].hr).find((x) => x.key === 'system').more.map(([, l]) => l);
  for (const l of ['反馈分工', '配色投票', '中台征名']) { assert.ok(!sys.includes(l), `${k}：系统纵览不再列${l}`); n++; }
  assert.ok(navGroups(who[k].me, who[k].inTopic, who[k].hr).find((x) => x.key === 'finance').more.some(([to]) => to === '/track'), `${k}：在途事项列在财务纵览`); n++;
}
// #256：经费卡在财务纵览「本组的页」另列一项，直达项目页的经费卡一栏；看不到经费卡的人不列
for (const k of Object.keys(who)) {
  const fin = navGroups(who[k].me, who[k].inTopic, who[k].hr).find((x) => x.key === 'finance');
  const card = fin.more.find(([to]) => to === '/funds/cards');
  const sees = fin.pages.some(([to]) => to === '/funds');
  assert.equal(!!card, sees, `${k}：财务纵览列不列经费卡，跟看不看得到项目页一致`); n++;
  if (card) { assert.equal(card[1], '经费卡'); n++; }
}
assert.ok(navGroups(who['财务岗'].me, false, who['财务岗'].hr).find((x) => x.key === 'finance').more.some(([to]) => to === '/funds/cards'), '财务岗的财务纵览列出经费卡'); n++;

// #388：结清在财务纵览「本组的页」另列一项，直达项目页的结清一栏；看不到项目页的人不列
for (const k of Object.keys(who)) {
  const fin = navGroups(who[k].me, who[k].inTopic, who[k].hr).find((x) => x.key === 'finance');
  const settle = fin.more.find(([to]) => to === '/funds/settle');
  const sees = fin.pages.some(([to]) => to === '/funds');
  assert.equal(!!settle, sees, `${k}：财务纵览列不列结清，跟看不看得到项目页一致`); n++;
  if (settle) { assert.equal(settle[1], '结清'); n++; }
}
assert.ok(navGroups(who['财务岗'].me, false, who['财务岗'].hr).find((x) => x.key === 'finance').more.some(([to]) => to === '/funds/settle'), '财务岗的财务纵览列出结清'); n++;

// ---------- 三、没有页丢入口 ----------
// 第 4 步研究三项：双选并进研究目录（#/research/select）；双周表在研究单元主页登（从研究目录进，旧地址跳 #/unit/mine/biweekly）；里程碑与成果改为成果（#/outcome）。
// 详细核对在 test/research-three.test.mjs
const REDIRECT = { '/center': '/s-finance', '/s-spend': '/s-finance', '/select': '/research', '/biweekly': '/research', '/milestones': '/outcome' };
// 第 2 步：财务岗、中心负责人的原年度预算几页并进年度预算一页（旧地址跳过去，见 test/budget-year.test.mjs）
const BUDGET_YEAR = { '/plan': '/budget-year', '/budget': '/budget-year', '/caps': '/budget-year', '/review': '/budget-year', '/desk': '/budget-year' };
// 第 3 步：成员的年度档次、预算编制、复盘并进课题页「预算」一栏（旧地址跳到自己课题的预算栏，见 test/topic-page.test.mjs）；课题页从研究目录进
const TOPIC_PAGE = { '/plan': '/research', '/budget': '/research', '/review': '/research', '/caps': '/research' };
// 第 5 步其余合并：原来的页成了支出、资源、项目、入账、任务、设置、反馈里的栏；有工资权限的 #/salary 到「工资」一页（详细核对在 test/merge-rest.test.mjs）
const MERGED = { '/petty': '/requests', '/ask': '/requests', '/cluster': '/resource', '/api': '/resource', '/pool': '/resource', '/stock': '/resource',
  '/cards': '/funds', '/ledger': '/funds', '/settle': '/funds', '/procure': '/requests', '/group-notice': '/tasks', '/rules': '/admin', '/history': '/admin', '/routes': '/feedback' };
// 人事一组（#253）：原来的 /hr/*、/recruit 换到招录、入职、考核、离职四项（详细核对在 test/hr-merge.test.mjs）
// 改版第三块（12-16）：入账并进单据；项目汇总、资源汇总撤掉，到项目页、库页（不在课题里、也不管资源的人本来就没有库）
const FIN3 = { '/school': '/requests', '/s-fund': '/funds', '/s-res': '/resource' };
const HRM = { '/hr/talent': '/hire', '/hr/recruit': '/hire', '/hr/calendar': '/hire', '/hr/onboarding': '/onboard', '/hr/people': '/assess', '/hr/exit': '/exit', '/recruit': '/hire' };
const GONE = ['/palette', '/naming'];
for (const [k, w] of Object.entries(who)) {
  const REDIRECT_K = { ...(w.me.perms.includes('read.finance') ? { ...REDIRECT, ...BUDGET_YEAR } : { ...REDIRECT, ...TOPIC_PAGE }), ...MERGED, ...FIN3, ...HRM, ...(w.me.perms.includes('salary.read') ? { '/salary': '/staff' } : {}) };
  const now = navGroups(w.me, w.inTopic, w.hr), byKey = Object.fromEntries(now.map((g) => [g.key, g]));
  const reach = (g) => new Set([g.home, ...g.pages.map(([to]) => to), ...g.more.map(([to]) => to)]);
  for (const og of OLD(w.me, w.inTopic, w.hr)) {
    for (const [to, label] of [...(og.home ? [[og.home, `${og.label}汇总`]] : []), ...og.pages]) {
      if (GONE.includes(to)) continue;   // 第 5 步下线，旧地址到设置「投票结果」只读看结果
      if (to === '/s-res' && !now.some((x) => reach(x).has('/resource'))) continue;   // 资源汇总撤掉；没有库的人不再有这一页
      const key = groupOf(og.label, to), g = byKey[key];
      assert.ok(g, `${k}：${label}（${to}）找不到改版后的组`);
      const target = REDIRECT_K[to] ?? to;
      // 招聘原在系统组，收到人事组；看的是跳过去的那一项有没有入口
      const inGroup = HRM[to] ? now.some((x) => reach(x).has(target)) : TOPIC_PAGE[to] === target && !w.me.perms.includes('read.finance') ? now.some((x) => reach(x).has(target)) : reach(g).has(target);
      assert.ok(inGroup, `${k}：改版前「${og.label || '首组'} › ${label}」（${to}）在改版后的「${g.label}」一组里找不到入口`); n++;
    }
  }
  // 改版后纵览页「本组的页」+ 边栏 + 组标题，合起来不少于改版前边栏的全部页
  const before = new Set(OLD(w.me, w.inTopic, w.hr).flatMap((g) => [g.home, ...g.pages.map(([to]) => to)]).filter((to) => to && !GONE.includes(to) && !(to === '/s-res' && !now.some((x) => reach(x).has('/resource')))).map((to) => REDIRECT_K[to] ?? to));
  const after = new Set(now.flatMap((g) => [...reach(g)]));
  for (const to of before) { assert.ok(after.has(to), `${k}：${to} 丢了入口`); n++; }
  assert.ok(after.size >= before.size, `${k}：改版后入口不少于改版前`); n++;
  // 从别的页点进去的页（navSide）照旧认得
  for (const to of ['/hr/summary']) { assert.ok(navSide(w.me, w.inTopic).some(([p]) => p === to), `${k}：${to} 照旧能打开`); n++; }
}
// 纵览页列出本组全部页：GroupPages 取 pages 和 more
const ov = readFileSync('web/src/overview.tsx', 'utf8');
assert.ok(/export function GroupPages[\s\S]*\[\.\.\.group\.pages, \.\.\.group\.more\]/.test(ov), '本组的页 = 边栏上的项 + 只在纵览页列的页'); n++;

// ---------- 四、旧地址 ----------
const main = readFileSync('web/src/main.tsx', 'utf8');
const src = main.slice(main.indexOf('export function movedRoute'), main.indexOf('\n}\n', main.indexOf('export function movedRoute')) + 2)
  .replace('export function movedRoute(route: string): string | null', 'return function (route)');
const movedRoute = new Function(src)();
const ID = '11111111-2222-3333-4444-555555555555';
for (const [from, to] of [['/center', '/s-finance'], ['/s-spend', '/s-finance'], ['/s-spend?year=2026', '/s-finance?year=2026'], ['/s-topic', '/s-finance'], ['/s-topic?a=1', '/s-finance?a=1'], ['/projects', '/research'], [`/projects/${ID}`, `/research/apply/${ID}`],
  ['/select', '/research/select'], ['/biweekly', '/unit/mine/biweekly'], ['/milestones', '/outcome'], ['/apply/unit', '/research/apply'], [`/apply/${ID}`, `/research/apply/${ID}`],
  ['/hr/talent', '/hire'], ['/hr/talent?case=1', '/hire?case=1'], ['/hr/recruit', '/hire/interview'], ['/hr/calendar', '/hire/calendar'], ['/recruit', '/hire/candidate'], ['/recruit?case=1', '/hire/candidate?case=1'],
  ['/s-fund', '/funds'], ['/s-res', '/resource'], ['/school', '/requests/school'], ['/school/procure', '/requests/school/procure'], ['/procure', '/requests/school/procure'],
  ['/me', '/'], ['/hr/onboarding', '/onboard'], ['/hr/onboarding?case=1', '/onboard?case=1'], ['/hr/people', '/assess'], ['/hr/exit', '/exit']]) {
  assert.equal(movedRoute(from), to, `${from} → ${to}`); n++;
}
for (const r of ['/', '/s-finance', '/s-center', '/s-system', '/s-research', '/plan', '/hr/summary', '/hire', '/hire/interview', '/onboard', '/assess', '/exit', '/research', '/research/select', '/outcome', '/apply', '/iterate', '/members']) { assert.equal(movedRoute(r), null, `${r} 不跳`); n++; }
assert.ok(/location\.replace\(`#\$\{moved\}`\)/.test(main), '旧地址用 location.replace 换，不留历史'); n++;
// 站内链接、通知卡片不再指向旧地址
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []);
for (const f of [...walk('web/src'), 'worker/src/index.ts']) {
  const s = readFileSync(f, 'utf8');
  assert.ok(!/#\/(center|s-spend|s-topic)\b/.test(s), `${f} 还有指向旧地址的链接`); n++;
}
const worker = readFileSync('worker/src/index.ts', 'utf8');
assert.ok(!/'\/(center|s-spend)'/.test(worker), '通知卡片不指向中心总览、经费使用'); n++;

// ---------- 五、纵览页路由、页名、英文 ----------
for (const [path, el] of [['/s-finance', '<Home me={me} view="finance"'], ['/s-center', '<CenterOverview'], ['/s-system', '<SystemOverview'], ['/s-research', '<ResearchSummary'], ['/hr/summary', '<HrSummary']]) {
  assert.ok(main.includes(`current === '${path}' ? ${el}`), `${path} 有路由`); n++;
}
assert.ok(main.includes('{home && <GroupPages group={home} />}'), '纵览页页尾列本组的页'); n++;
assert.ok(main.includes(': hrR ? <HrItemPage me={me} hr={hrNav} {...hrR} />'), '人事四项有路由（#253）'); n++;
assert.ok(!main.includes("view=\"center\"") && !main.includes("view=\"topic\""), '中心总览、经费使用汇总不再单独成页'); n++;
const home = readFileSync('web/src/pages/Home.tsx', 'utf8');
assert.ok(/view === 'finance'/.test(home) && /seesCards \? centerHero : topicHero/.test(home) && /reqBlock/.test(home.slice(home.indexOf("view === 'finance'"))), '财务纵览：财务岗、中心负责人看全中心，成员看本人名下的'); n++;
for (const [f, h] of [['web/src/pages/Research.tsx', '研究目录'], ['web/src/pages/Research.tsx', '成果'], ['web/src/iterate.tsx', '迭代'], ['web/src/pages/Tasks.tsx', '任务'], ['web/src/objects.tsx', '课程'], ['web/src/members.tsx', '考核'], ['web/src/token.tsx', '代币']]) {
  assert.ok(readFileSync(f, 'utf8').includes(`<h2>{t('${h}')}</h2>`), `${f} 大标题改为「${h}」`); n++;
}
for (const [f, old] of [['web/src/pages/Research.tsx', '课题与研究单元'], ['web/src/pages/Research.tsx', '里程碑与成果'], ['web/src/pages/Tasks.tsx', '任务管理'], ['web/src/objects.tsx', '训练课程'], ['web/src/members.tsx', '加入与考核'], ['web/src/token.tsx', '代币系统']]) {
  assert.ok(!readFileSync(f, 'utf8').includes(`<h2>{t('${old}')}</h2>`), `${f} 不再用旧标题「${old}」`); n++;
}
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
const labels = new Set(Object.values(who).flatMap((w) => navGroups(w.me, w.inTopic, w.hr).flatMap((g) => [g.label, g.title, ...g.pages.map(([, l]) => l), ...g.more.map(([, l]) => l)])));
for (const l of [...labels, '纵览', '本组的页'].filter((x) => /[一-鿿]/.test(x))) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里少了「${l}」`); n++; }

console.log(`nav-overview：${n} 项断言全部通过`);
