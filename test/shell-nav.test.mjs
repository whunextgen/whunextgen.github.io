// 改版外壳的侧栏（web/src/nav.ts sideNav、sideOwner、searchPages、menuPages）。只用虚构的权限组合，不连数据库。核对：
// 一、一级只有六项：首页、研究、成果、会议、人员、财务，顺序固定；财务的二级按权限是总览、预算、单据、项目、库、工资、设置里的几项（改版第三块，12-16）；
// 二、名字一项一个词：不出现「与」「管理」，二级项不超过四个字；最多两级；
// 三、没有页丢入口：navGroups（六组、纵览页）和 navSide 里本人看得到的每一页，都在侧栏、头像菜单或搜索里，路由许可照旧；
// 四、侧栏上的每一项打开时高亮在自己身上（sideOwner）；挂在别的项下的页高亮在那一项上。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
let n = 0;

const ts = createRequire(new URL('../web/package.json', import.meta.url))('typescript');
const load = (file, mods) => {
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', js)((m) => mods[m], module, module.exports);
  return module.exports;
};
const t = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const { navGroups, navSide, sideNav, sideOwner, searchPages, menuPages } = load('web/src/nav.ts', { './i18n': { t } });

const HR0 = { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false };
const HR1 = { manage: true, recruit: true, calendar: true, onboarding: true, personnel: true, exits: true };
const ALL = ['audit.read', 'budget.approve', 'budget.evaluate', 'budget.issue', 'budget.review', 'budget.setup', 'card.manage', 'ledger.post', 'rbac.manage', 'read.admin', 'read.finance',
  'read.legacy', 'read.people', 'read.resource', 'recruit.manage', 'request.process', 'rule.manage', 'salary.read', 'user.manage'];
// 虚构的几种人：[名字, me, inTopic, hrNav]
const WHO = [
  ['成员（不在课题里）', { perms: [], scoped: [], has_salary: false }, false, HR0],
  ['成员（在课题里，有工资条）', { perms: [], scoped: [], has_salary: true }, true, HR0],
  ['课题负责人', { perms: ['request.process'], scoped: [], has_salary: true, finmeet: false }, true, HR0],
  ['单张卡授权', { perms: [], scoped: ['card.read'] }, true, HR0],
  ['中心助理', { perms: ['budget.evaluate'], scoped: [] }, false, { ...HR0, personnel: true }],
  ['人事岗', { perms: ['read.people', 'recruit.manage'], scoped: [] }, false, HR1],
  ['资源岗', { perms: ['read.resource'], scoped: [] }, false, HR0],
  ['财务岗', { perms: ['read.finance', 'budget.setup', 'ledger.post', 'card.manage', 'salary.read', 'request.process'], scoped: [], finmeet: true }, false, HR0],
  ['中心负责人', { perms: ALL, scoped: [], finmeet: true, can_notice: true }, true, HR1],
];
const TOP = ['首页', '智能体', '研究', '成果', '会议', '人员', '财务'];   // 没有人事权限的人不列「人员」，「会议」人人都有（课程 12-23 取消）
const FIN = ['单据', '预算', '项目', '工资', '设置'];

for (const [k, me, inTopic, hr] of WHO) {
  const items = sideNav(me, inTopic, hr);
  // 一、六项
  assert.deepEqual(items.map((i) => i.label), TOP.filter((x) => x !== '人员' || items.some((i) => i.label === x)), `${k}：一级的项和顺序`); n++;
  const fin = items.find((i) => i.key === 'finance').children.map((c) => c.label);
  assert.deepEqual(fin, FIN.filter((x) => fin.includes(x)), `${k}：财务二级按「单据、预算、项目、工资、设置」的顺序`); n++;
  assert.ok(fin.every((x) => FIN.includes(x)), `${k}：财务二级只有这五种（${fin.join('、')}）`); n++;
  // 二、起名
  for (const it of items) {
    for (const c of it.children) {
      assert.ok(!/与|管理/.test(c.label), `${k}：「${c.label}」不用「与」「管理」`); n++;
      assert.ok(c.label.length <= 4, `${k}：「${c.label}」一项一个词`); n++;
      assert.ok(!('children' in c), `${k}：最多两级`); n++;
    }
    const hrefs = it.children.map((c) => c.href);
    assert.equal(new Set(hrefs).size, hrefs.length, `${k}：「${it.label}」下没有重复的项`); n++;
  }
  // 三、没有页丢入口
  const allowed = [...navGroups(me, inTopic, hr).flatMap((g) => [[g.home, g.title], ...g.pages, ...g.more]), ...navSide(me, inTopic)].map(([to]) => to);
  const reach = new Set([...items.flatMap((i) => [i.href, ...i.children.map((c) => c.href)]), ...menuPages(me).map(([to]) => to), ...searchPages(me, inTopic, hr).flatMap((g) => g.pages.map(([to]) => to))]);
  for (const to of allowed) { assert.ok(reach.has(to), `${k}：${to} 在侧栏、头像菜单或搜索里`); n++; }
  // 侧栏、搜索里的页都是许可的地址（不多出看不到的页）
  // 并成一项的页的栏（如工资的 /staff/salary）按所在一项算
  for (const to of reach) { assert.ok(allowed.includes(to) || allowed.includes(`/${to.split('/')[1]}`), `${k}：${to} 是本人看得到的页`); n++; }
  // 四、高亮
  for (const it of items) for (const c of it.children) {
    const o = sideOwner(c.href, items);
    assert.equal(o.top, it.key, `${k}：打开「${it.label} › ${c.label}」高亮在${it.label}`); n++;
    assert.equal(o.child, c.href, `${k}：打开「${it.label} › ${c.label}」高亮在${c.label}`); n++;
  }
}

// 权限：财务二级
const fin = (k) => sideNav(...WHO.find(([x]) => x === k).slice(1)).find((i) => i.key === 'finance').children.map((c) => c.label);
assert.deepEqual(fin('财务岗'), FIN, '财务岗：财务下七项全有'); n++;
// 改版第三块（12-16）：总览只给中心负责人和财务岗；工资只给能看工资的人
assert.deepEqual(fin('成员（不在课题里）'), ['单据'], '不在课题里的成员：只有单据（只有咨询一栏）'); n++;
assert.deepEqual(fin('成员（在课题里，有工资条）'), ['单据'], '课题里的成员：只有单据，库在研究单元页'); n++;
assert.deepEqual(fin('中心助理'), ['单据', '预算'], '中心助理：预算只看第 03 步评定'); n++;
const finHref = (k) => sideNav(...WHO.find(([x]) => x === k).slice(1)).find((i) => i.key === 'finance').href;
assert.equal(finHref('财务岗'), '/s-finance', '财务岗：财务一项进总览'); n++;
assert.equal(finHref('成员（在课题里，有工资条）'), '/requests', '成员：财务一项进单据'); n++;
assert.equal(finHref('中心助理'), '/requests', '中心助理：财务一项进第一项（单据），预算在下面'); n++;
// 人员：管人员、管招聘的看名单和招聘；其他人没有这一项，本人的在「我的档案」
const ppl = (k) => sideNav(...WHO.find(([x]) => x === k).slice(1)).find((i) => i.key === 'people');
assert.equal(ppl('人事岗').href, '/people', '人事岗：人员进名单'); n++;
assert.equal(ppl('成员（不在课题里）'), undefined, '成员：侧栏不列人员，本人的从头像菜单「我的档案」进'); n++;
assert.deepEqual(ppl('人事岗').children.map((c) => c.label), ['名单', '招聘'], '人事岗：人员下的项'); n++;
// 挂在别的项下的页
const dir = WHO.find(([x]) => x === '中心负责人');
const items = sideNav(...dir.slice(1));
for (const [to, top, child] of [['/token', 'finance', null], ['/resource', 'research', null], ['/s-finance', 'finance', null], ['/agent', 'agent', null], ['/staff', 'finance', '/staff/salary'], ['/salary', 'finance', '/staff/salary'], ['/track', 'finance', '/requests'],
  ['/s-system', 'finance', '/admin'], ['/s-center', 'home', null], ['/decide', 'home', '/decide'], ['/people', 'people', '/people'], ['/recruit', 'people', '/recruit'], ['/tasks', 'home', '/tasks'], ['/', 'home', null]]) {
  assert.deepEqual(sideOwner(to, items), { top, child }, `${to} 高亮在 ${top}${child ? ' › ' + child : ''}`); n++;
}
for (const to of ['/mine', '/path', '/account', '/feedback', '/guide']) { assert.deepEqual(sideOwner(to, items), { top: null, child: null }, `${to} 在头像菜单，侧栏不高亮`); n++; }
// 头像菜单
assert.deepEqual(menuPages({ perms: [], has_salary: true }).map(([, l]) => l), ['我的', '成长主线', '账号', '工资条', '使用指南'], '头像菜单：本人的页（「我的」在最前）'); n++;
assert.ok(!menuPages({ perms: ['salary.read'], has_salary: true }).some(([to]) => to === '/salary'), '有工资权限的人工资在财务「工资」一项，不在头像菜单'); n++;

// 外壳：去掉面包屑、侧栏和工具栏用新组件
const shell = readFileSync('web/src/app/Shell.tsx', 'utf8');
assert.ok(!/Breadcrumb/.test(shell), '外壳不再有面包屑'); n++;
assert.ok(shell.includes('<AppSidebar') && shell.includes('<Toolbar'), '外壳用新的侧栏和工具栏'); n++;
const bar = readFileSync('web/src/app/Toolbar.tsx', 'utf8');
for (const k of ['⌘K', 'J / K', '↩', '⌘↩', '⌘[', '⌘/']) { assert.ok(bar.includes(`'${k}'`), `快捷键一览有 ${k}`); n++; }
for (const k of ['外观', '文字大小', '键盘快捷键']) { assert.ok(bar.includes(`t('${k}')`), `头像菜单有「${k}」`); n++; }

// 手机标签栏：去掉「提交」，按岗位四项加搜索圆钮，长按自选、存在本机
const tab = readFileSync('web/src/app/TabBar.tsx', 'utf8');
assert.ok(!/t\('提交'\)/.test(tab) && !/t\('提交'\)/.test(shell), '标签栏和外壳里没有「提交」'); n++;
assert.ok(!shell.includes('/iterate/submit') && !shell.includes('/requests/new'), '外壳里不再有「提交」弹层的入口'); n++;
assert.ok(/TABS_MAX = 4/.test(tab) && tab.includes("['home', 'agent', 'research', 'meet']") && tab.includes("['home', 'agent', 'research', 'finance']") && tab.includes("['home', 'agent', 'research', 'people']"), '按岗位给 4 个入口'); n++;
assert.ok(tab.includes('localStorage') && tab.includes('onPointerDown') && tab.includes("aria-label={t('搜索')}"), '长按自选、存在本机、末端搜索圆钮'); n++;

// 改版控件：kit 一并导出；ActDialog、Panel 用 FormSheet / ConfirmDialog，接口不变；确认框默认按钮是取消，危险不用红色
const ctl = readFileSync('web/src/native/controls.tsx', 'utf8');
const kit = readFileSync('web/src/native/kit.tsx', 'utf8');
for (const name of ['Segmented', 'FormSheet', 'ConfirmDialog', 'SwipeRow', 'ProgressRing', 'CheckCircle']) {
  assert.ok(new RegExp(`export function ${name}\\b`).test(ctl), `controls 有 ${name}`); n++;
  assert.ok(kit.includes(name), `kit 导出 ${name}`); n++;
}
assert.ok(/SEGMENTS_MAX_PHONE = 5/.test(ctl), '手机分段最多 5 段'); n++;
assert.ok(ctl.includes('cancelRef') && /ref=\{cancelRef\}/.test(ctl), '确认框打开时焦点在取消上'); n++;
const confirmSrc = ctl.slice(ctl.indexOf('export function ConfirmDialog'), ctl.indexOf('export interface SwipeAction'));
assert.ok(!/destructive/.test(confirmSrc.replace(/text-destructive/g, '')), '确认框不用红色按钮表示危险'); n++;
assert.ok(/export function ActDialog\(\{ title, hint, fields, submitLabel = t\('确认'\), danger, onSubmit, onClose, wide, extra \}/.test(kit), 'ActDialog 参数不变'); n++;
assert.ok(/export function Panel\(\{ title, description, open, onClose, children, side \}/.test(kit), 'Panel 参数不变'); n++;
assert.ok(kit.includes('<FormSheet') && kit.includes('<ConfirmDialog') && !kit.includes("variant={danger ? 'destructive'"), 'ActDialog 用新控件'); n++;
assert.ok(tab.includes('<FormSheet') && tab.includes('<CheckCircle'), '自选标签用 FormSheet 和勾选圈'); n++;

// 页名只在工具栏显示一次：外壳给 main 打标记，页面自带的页名标题统一隐藏（有 crumb 的对象名、卡片里的小节照常显示）
{
  const css = readFileSync('web/src/index.css', 'utf8');
  const kitSrc = readFileSync('web/src/native/kit.tsx', 'utf8');
  assert.ok(shell.includes('<main data-shell-title=""'), 'main 打了 data-shell-title'); n++;
  assert.ok(kitSrc.includes("data-page-title={crumb ? undefined : ''}"), 'PageHeader 只把没有 crumb 的标题标成页名'); n++;
  assert.ok(css.includes('main[data-shell-title] [data-page-head] [data-page-title]'), '新页面的页名标题在外壳里隐藏'); n++;
  assert.ok(/main\[data-shell-title\] \[data-legacy\] \.top:not\(:has\(\.crumb\)\):not\(\.crumb \+ \.top\):not\(\.card \.top\)/.test(css), '旧页面只隐藏页首的页名，不碰对象页和卡片里的标题'); n++;
}

// 反馈：去掉右下角浮动按钮「遇到问题？」，入口是工具栏上的图标按钮（0786，原在头像菜单）；仍记下所在页面（feedbackPage）和页名
{
  const fb = readFileSync('web/src/feedback.tsx', 'utf8');
  assert.ok(!fb.includes('feedback-fab') && !fb.includes("t('遇到问题？')"), '没有浮动的「遇到问题？」按钮'); n++;
  assert.ok(/export function openFeedback/.test(fb) && /export function FeedbackHost/.test(fb), '反馈表单由外壳托管，菜单打开'); n++;
  assert.ok(fb.includes("rpc('submit_feedback', { body: v.body, page, title })"), '提交时照旧带上页面和页名'); n++;
  assert.ok(/<Button kind="quiet" size="icon" onClick=\{\(\) => openFeedback\(\)\}[^>]*title=\{t\('反馈'\)\} aria-label=\{t\('反馈'\)\}/.test(bar), '工具栏的反馈按钮有文字提示和无障碍名称'); n++;
  assert.ok(/icon: 'size-8 max-md:size-11'/.test(readFileSync('web/src/components/ui/button.tsx', 'utf8')), '手机上也有，够 44px'); n++;
  assert.ok(!bar.includes("href === '/feedback'") && !menuPages({ perms: [] }).some(([to]) => to === '/feedback'), '头像菜单不再重复'); n++;
  assert.ok(searchPages({ perms: [] }, false, {}).some((g) => g.pages.some(([to]) => to === '/feedback')), '搜索里仍找得到「反馈」页'); n++;
  assert.ok(shell.includes('<FeedbackHost me={me} title={pageTitle} />'), '外壳挂着反馈表单'); n++;
  for (const f of ['web/src/guide.tsx', 'docs/manual/member.md', 'docs/manual/index.md', 'docs/manual/director.md']) {
    assert.ok(!readFileSync(f, 'utf8').includes('右下角「遇到问题？」') || /已去掉/.test(readFileSync(f, 'utf8')), `${f} 不再让人点右下角「遇到问题？」`); n++;
  }
}

// 英文词典里有侧栏上的名字
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
const names = new Set(WHO.flatMap(([, me, inTopic, hr]) => sideNav(me, inTopic, hr).flatMap((i) => [i.label, ...i.children.map((c) => c.label)])));
for (const l of [...names, '我的', '外观', '文字大小', '键盘快捷键', '搜索']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里少了「${l}」`); n++; }

console.log(`shell-nav：${n} 项断言全部通过`);
