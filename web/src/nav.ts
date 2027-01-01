import { t } from './i18n';

// 边栏六组（12-08 定）：我的、研究、财务、中心、人事、系统。每组标题进本组的纵览页（home）。
// pages 是边栏上的项；more 只列在纵览页「本组的页」里（还没合并进主页面的页、不常用的页）。纵览页列出 pages 和 more 的全部入口。
// 起名一项一个词，用平时说的词；名字里不出现「与」「管理」。人事一组只有名单、招聘两项（12-23）。
export type Page = [string, string];
export interface NavGroup { key: 'mine' | 'research' | 'finance' | 'center' | 'hr' | 'system'; label: string; home: string; title: string; note: string; pages: Page[]; more: Page[] }
export interface NavMe { role?: string; perms?: string[]; scoped?: string[]; has_salary?: boolean; can_notice?: boolean; finmeet?: boolean; year_report?: number | null }
export interface HrNav { manage: boolean; recruit: boolean; calendar: boolean; onboarding: boolean; personnel: boolean; exits: boolean }

const has = (me: NavMe, ...codes: string[]) => codes.some((c) => me.perms?.includes(c));
const keep = (...p: (Page | false)[]) => p.filter(Boolean) as Page[];

// 各页的可见性，与改版前一致
export function navSees(me: NavMe, inTopic: boolean) {
  const seesStaff = has(me, 'read.finance');
  const seesAdmin = has(me, 'read.admin', 'rbac.manage', 'user.manage', 'rule.manage', 'card.manage');
  return {
    seesStaff,
    seesCards: seesStaff || !!me.scoped?.includes('card.read'),   // 经费卡：中心负责人、财务岗，以及单独授权了某张卡的人
    seesPeople: has(me, 'read.people'), seesRes: has(me, 'read.resource'), seesThesis: has(me, 'people.manage'),
    // 名单、招聘（12-23）：和库里 people_list、candidate_list 的范围一致
    seesList: has(me, 'read.people', 'hr.manage'), seesCands: has(me, 'recruit.manage', 'hr.manage'), seesHrSet: has(me, 'recruit.manage', 'hr.manage', 'people.manage'),
    seesDesk: has(me, 'budget.setup', 'ledger.post'),
    seesToken: has(me, 'budget.issue', 'budget.approve'),
    seesAdmin, seesAudit: has(me, 'audit.read'), seesCaps: has(me, 'budget.approve', 'budget.setup'), seesReview: has(me, 'budget.review'),
    // 秘书岗（budget.evaluate）不是财务岗：能进年度预算，但只看第 03 步评定的结果
    seesEvaluate: has(me, 'budget.evaluate'),
    // 后台（1.20.35）：研究目录给有岗位的人（同 lens.ts onPost）；决定给中心负责人和按岗位看得到其中几类的人（同库里 api.center_decision）
    director: me.role === 'director', seesDir: me.role === 'director' || has(me, 'read.finance', 'budget.evaluate', 'people.manage', 'user.manage'),
    seesDecide: me.role === 'director' || has(me, 'budget.compile', 'card.manage'), seesDuty: me.role === 'director' || has(me, 'budget.evaluate'),
    seesLegacy: has(me, 'read.legacy') || seesAdmin,
    salaryRead: has(me, 'salary.read'),
    // 群通知记录（#225-3）：按 0282 的 promotion_can_notice（宣传审批人 + 中心负责人）控制，由 0320 的 api.promotion_navigation 取
    canNotice: !!me.can_notice,
    canUse: seesStaff || has(me, 'request.process') || inTopic,   // 能用支出申请、备用金、资源申领
  };
}

export function navGroups(me: NavMe, inTopic: boolean, hrNav: HrNav): NavGroup[] {
  const s = navSees(me, inTopic);
  // 工资一页（#/staff）：人员经费、工资两栏，各按原来的权限出；本人的工资条在「我的」（#/salary）
  const wage: Page | false = (s.seesPeople || s.salaryRead) && ['/staff', t('工资')];
  return [
    // 首页是任务面板（0619）。原来的个人卡片（#/me）撤下（0620）：当日三项、本回合日历、代币在首页，各期记录在成长主线，集群账号、每日卡片在「账号」
    { key: 'mine', label: t('我的'), home: '/', title: t('任务面板'), note: '',
      // 「我的」（改版 12-16）：本期五项、声望、称号、培养路径。从头像菜单进，不上边栏
      pages: keep(['/path', t('成长主线')], ['/account', t('账号')], !s.salaryRead && !!me.has_salary && ['/salary', t('工资')], ['/guide', t('使用指南')]), more: [['/mine', t('我的')]] },
    { key: 'research', label: t('研究'), home: '/s-research', title: t('研究总览'), note: '',
      // 科研和后台分开（1.20.35）：/research 是本人的；全中心的目录在后台 /research/all；成果并进研究单元，/outcome 只剩投稿池，1.20.37 起池子只在后台
      pages: keep(['/research', t('研究')], s.seesDir && ['/research/all', t('研究目录')], ['/iterate', t('迭代')], s.seesDuty && ['/outcome/arr', t('投稿')], s.seesThesis && ['/thesis-overview', t('毕业论文总览')]),
      more: keep(['/research/apply', t('立项')], ['/apply', t('课题立项')], ['/promotion', t('组内宣传')], ['/paper-post', t('论文支持')], ['/parallel-report', t('平行投稿报备')]) },
    { key: 'finance', label: t('财务'), home: '/s-finance', title: t('财务总览'), note: '',
      // 第 5 步其余合并：支出（支出申请、备用金、报销咨询）、资源（申领、集群、API、调配、盘点）、项目（项目、经费卡、明细账校准、结清）、
      // 入账（报销与入账、采购）、工资（人员经费、工资）各是一页，原来的页是页里的栏，见下面 ITEM_TABS
      // 改版第三块（12-16）：支出、资源改叫单据、库（与侧栏、页名一致）；入账并进单据的「入账」栏，/school 跳过去，不再单列
      pages: keep((s.seesStaff || s.seesEvaluate) && ['/budget-year', t('年度预算')], s.canUse && ['/requests', t('单据')], (s.canUse || s.seesRes) && ['/resource', t('资源')], s.seesCards && ['/funds', t('项目')], wage, s.seesToken && ['/token', t('代币')]),
      // 年度预算一页（第二轮整理第 2 步）：原预算编制、预算控制、年度决算、预算参数都在页内。
      // 课题负责人的年度预算动作（申请延续、明细、预算期预算、调剂、提高上限）在课题页「预算」一栏办（第 3 步），原来成员看的年度档次、预算编制不再单独列。
      // 不在课题里的人边栏上没有「支出」，从这里进（只有「报销咨询」一栏）
      // 经费卡和结清都在「项目」页内，纵览里另列直达（#256：财务岗找不到经费卡；#388：结清通道不好找）
      // 改版第三块（12-16）：项目汇总（/s-fund）、资源汇总（/s-res）撤掉，旧地址跳到项目页、库页（movedRoute）
      more: keep(!s.canUse && ['/requests', t('单据')], s.seesCards && ['/funds/cards', t('经费卡')], s.seesCards && ['/funds/settle', t('结清')], ['/track', t('在途事项')]) },
    { key: 'center', label: t('中心'), home: '/s-center', title: t('总览'), note: '',
      // 任务一页两栏：任务、群通知记录（第 5 步）。财务人事会议（0324）只给参会人（中心负责人、财务岗、秘书岗），按 api.finmeet_navigation
      pages: keep(['/decide', t('决定')], ['/meetings', t('会议')], !!me.finmeet && ['/finmeet', t('财务人事会议')], ['/members', t('考核')], ['/tasks', t('任务')]),
      more: [] },
    // 人员（12-23）：名单和招聘两项。一个人的入职、考核、离开、经历都在他自己的页里；普通成员没有这一组，本人的从「我的档案」进
    { key: 'hr', label: t('人员'), home: s.seesList ? '/s-people' : '/recruit', title: s.seesList ? t('人事总览') : t('招聘'), note: '', pages: keep(s.seesList && ['/people', t('名单')], s.seesCands && ['/recruit', t('招聘')]), more: [] },
    // 设置一页：权限、采购与报销要求、历史数据、投票结果几栏；反馈一页：反馈、分工两栏（第 5 步）。配色投票、中台征名已结束，
    // 不再有入口，结果只读放在设置「投票结果」一栏
    { key: 'system', label: t('系统'), home: '/s-system', title: t('系统总览'), note: '',
      pages: keep((s.seesAdmin || s.seesCards || s.seesLegacy || s.seesHrSet) && ['/admin', t('设置')], ['/agent', t('智能体')], ['/feedback', t('反馈')]),
      more: [] },
  ];
}

// 不在边栏、也不在纵览页列表里，从别的页面点进去的页面
export function navSide(me: NavMe, inTopic: boolean): Page[] {
  const s = navSees(me, inTopic);
  // 本人的档案（资料、入职、考核、离开）人人有；设置：边栏上没有的人也能从旧链接进「历史数据」「投票结果」两栏
  return keep(['/people/me', t('我的档案')], !!me.year_report && ['/year-report', yearName(me.year_report)],
    !(s.seesAdmin || s.seesCards || s.seesLegacy || s.seesHrSet) && ['/admin', t('设置')]);
}

// ---------- 年度预算一页（#/budget-year/<年度>/<步>）----------
// 八步：01 方案、02 申档、03 评定、04 核算、05 申请、06 下达、07 执行、08 复盘；页头另有设置（原预算参数）。给财务岗和中心负责人（read.finance）；
// 中心助理（budget.evaluate）也能进，但只看第 03 步评定。12-08 起原第 03 步拆成 03 评定、04 下达；12-09 原 04 下达拆成 04 核算、05 申请（报学校）、06 下达（学校下达），
// 原 05 执行、06 复盘顺延成 07、08（旧书签不跳：#/budget-year/<年度>/05、06 现在是申请、下达）
export const BUDGET_STEPS = ['01', '02', '03', '04', '05', '06', '07', '08'] as const;
export type BudgetStep = typeof BUDGET_STEPS[number] | 'settings';
export const yearHref = (year?: number | string | null, step?: BudgetStep | '', query = '') =>
  `#/budget-year${year ? `/${year}` : ''}${step ? `/${step}` : ''}${query ? `?${query}` : ''}`;
// 财务岗、中心负责人打开旧地址时换到年度预算的对应一步；年度、其余参数照带。成员和课题负责人不换，照旧用原来的页。
// #/budget、#/caps 要看年度走到哪一步才知道去哪步（核算、提高上限待批），交给页面按 from 判断
export function budgetYearRoute(route: string): string | null {
  const [path, query = ''] = route.split('?');
  const [, seg = '', arg = ''] = path.split('/');
  const to: Record<string, BudgetStep | ''> = { plan: '01', budget: '', caps: '', review: '08', desk: 'settings' };
  if (!Object.hasOwn(to, seg)) return null;
  const year = /^\d{4}$/.test(arg) ? arg : '';
  const q = [seg === 'budget' || seg === 'caps' ? `from=${seg}` : '', query].filter(Boolean).join('&');
  return yearHref(seg === 'desk' ? '' : year, to[seg], q).slice(1);
}

// 不是财务岗的人打开旧地址（第二轮整理第 3 步）：#/budget、#/plan、#/review、#/caps 换到本人负责的课题页「预算」一栏，年度照带；
// 带 ?p=<课题> 的直接到那个课题。#/topic/mine/… 由课题页按本人负责（或副手）的课题再定：一个的直接进，多个的给选课题的小页，没有的到财务纵览。
// 中心助理打开 #/plan（去录评定结果）换到年度预算第 03 步
export function budgetRoute(route: string, me: NavMe): string | null {
  const s = navSees(me, false);
  if (s.seesStaff) return budgetYearRoute(route);
  const [path, query = ''] = route.split('?');
  const [, seg = '', arg = ''] = path.split('/');
  if (!['plan', 'budget', 'review', 'caps'].includes(seg)) return null;
  const year = /^\d{4}$/.test(arg) ? arg : '';
  if (seg === 'plan' && s.seesEvaluate) return yearHref(year, '03').slice(1);
  const p = new URLSearchParams(query).get('p');
  return topicHref(p && /^[\w-]+$/.test(p) ? p : 'mine', 'budget', year).slice(1);
}

// ---------- 课题页（#/topic/<编号或 id>/<标签>/<年度>）----------
// 五个标签：概况（默认，地址里不写）、预算、支出、研究单元、成员；公共课题只有概况、预算、支出。id 写 mine 的由页面换成本人负责的课题
export const TOPIC_TABS = ['overview', 'budget', 'spend', 'units', 'people'] as const;
export type TopicTab = typeof TOPIC_TABS[number];
export const topicHref = (id: string, tab: TopicTab | '' = '', year?: number | string | null) =>
  `#/topic/${id}${tab && tab !== 'overview' ? `/${tab}` : ''}${year ? `/${year}` : ''}`;
export const topicRoute = (route: string) => {
  const m = route.match(/^\/topic\/([^/?#]+)(?:\/(budget|spend|units|people))?(?:\/(\d{4}))?\/?$/);
  return m ? { id: decodeURIComponent(m[1]), tab: (m[2] ?? 'overview') as TopicTab, year: m[3] ?? '' } : null;
};

// ---------- 研究（1.20.35 起分两边）----------
// /research 是科研一边的「研究」：我负责的、我参与的、我申请的。/research/all[/<筛选或研究单元>] 是后台的研究目录（全中心）。
// /research/apply[/<参数>] 是立项（研究单元申请），参数是 new 或某一份申请；两边都有
export const RESEARCH_TABS = ['mine', 'dir', 'apply'] as const;
export type ResearchTab = typeof RESEARCH_TABS[number];
export const researchHref = (tab: ResearchTab | '' = '', arg = '') =>
  tab === 'apply' ? `#/research/apply${arg ? `/${arg}` : ''}` : tab === 'dir' && arg !== 'mine' ? `#/research/all${arg ? `/${arg}` : ''}` : '#/research';
export const researchRoute = (route: string): { tab: ResearchTab; arg: string } | null => {
  const m = route.split('?')[0].match(/^\/research(?:\/([^/]+))?(?:\/([^/]+))?\/?$/);
  if (!m) return null;
  return m[1] === 'apply' ? { tab: 'apply', arg: m[2] ?? '' } : m[1] === 'all' ? { tab: 'dir', arg: m[2] ?? '' } : { tab: 'mine', arg: '' };
};
const UUID = /^[0-9a-f-]{36}$/;
// 旧地址按看不看得到后台换：/outcome、/outcome/milestones[?kind=…]、/research/<筛选或研究单元>；总览页没有权限的换到自己看得到的地方
export function sideRoute(route: string, me: NavMe, inTopic: boolean): string | null {
  const [path, query = ''] = route.split('?'), clean = path.replace(/\/$/, ''), [, seg = '', a = '', b = ''] = path.split('/');
  const s = navSees(me, inTopic), dir = s.seesDir;
  if (seg === 'outcome' && a !== 'arr') {
    const kind = new URLSearchParams(query).get('kind') ?? '';
    return !dir ? '/research' : ['accept', 'publish'].includes(kind) ? '/research/all/accepted' : ['submit', 'review'].includes(kind) ? '/research/all/sub' : '/research/all';
  }
  // 投稿池只在后台（1.20.37）：别人打开池子的地址到「研究」；一份申请的地址照旧，由页面转到研究单元的「投稿和成果」
  if (seg === 'outcome' && (!b || b === 'p') && !s.seesDuty) return '/research';
  if (seg === 'research' && a && a !== 'apply') {
    if (a === 'all') return dir ? null : UUID.test(b) ? `/unit/${b}` : '/research';
    if (a === 'mine') return '/research';
    return dir ? `/research/all${a === 'active' ? '' : `/${a}`}` : UUID.test(a) ? `/unit/${a}` : '/research';
  }
  const land = () => { const b = backNav(me, inTopic); return b.length ? landing(me, b) : '/'; };
  if (clean === '/s-center' && !s.director) return land();
  if (clean === '/s-research' && !dir) return '/research';
  // 通知里的按钮按事情写地址，收到的人不一定有那一页的权限：代币到「我的 › 币」，换得的额度和申领到自己研究单元的「资源」
  if (clean === '/token' && !s.seesToken) return '/mine/coin';
  if (seg === 'resource' && !s.seesRes && (!s.canUse || a === 'cluster' || a === 'api')) return '/unit/mine/resource';
  if (clean === '/s-people' && !s.seesList) return s.seesCands ? '/recruit' : land();
  return null;
}

// ---------- 并成一项的页（第二轮整理第 5 步；#/<项>[/<栏>][/<参数>]）----------
// 原来的页成了这一项里的栏；第一栏是默认栏，地址里不写。各栏的可见性照原来那一页的；看不到默认栏的，打开时进第一个看得到的栏。
// old：这一栏原来的地址（第一段）。旧地址用 location.replace 跳到对应的栏（main.tsx movedRoute）；反馈按 old 分给原来的负责人（feedbackPage）
// 改版第三块（12-16）：页名跟侧栏走，支出叫「单据」、资源叫「库」；栏名一项一个词。入账（原 /school 一页）并进单据当第四栏，只给财务岗和中心负责人
export const ITEMS = { requests: t('单据'), resource: t('资源'), funds: t('项目'), staff: t('工资'), tasks: t('任务'), admin: t('设置'), feedback: t('反馈') } as const;
export type Item = keyof typeof ITEMS;
type S = ReturnType<typeof navSees>;
const ITEM_TABS: Record<Item, [key: string, label: string, old: string, sees: (s: S) => boolean][]> = {
  requests: [['', t('申请'), 'requests', (s) => s.canUse], ['petty', t('备用金'), 'petty', () => false], ['school', t('入账'), 'school', (s) => s.seesStaff], ['ask', t('咨询'), 'ask', () => true]],
  resource: [['', t('申领'), 'resource', (s) => s.canUse], ['cluster', t('集群'), 'cluster', (s) => s.seesRes], ['api', t('API'), 'api', (s) => s.seesRes], ['pool', t('调配'), 'pool', (s) => s.seesRes], ['stock', t('盘点'), 'stock', (s) => s.seesRes]],
  funds: [['', t('项目'), 'funds', (s) => s.seesCards], ['cards', t('经费卡'), 'cards', (s) => s.seesCards], ['ledger', t('校准'), 'ledger', (s) => s.seesCards], ['settle', t('结清'), 'settle', (s) => s.seesCards]],
  // 工资表在前（侧栏「工资」进 /staff/salary），人员经费在后；地址不变
  staff: [['salary', t('工资表'), 'salary', (s) => s.salaryRead], ['', t('人员经费'), 'staff', (s) => s.seesPeople]],
  // 主线（0614）：中心负责人布置的主线任务，成员看本人的，中心负责人看全部、布置
  // 轮转（0323）：助理的议题计时与按期完成率。栏只列给中心负责人和有人员维护权限的人；助理从首页的议题进，只看到自己
  tasks: [['', t('任务'), 'tasks', () => true], ['notice', t('群通知记录'), 'group-notice', (s) => s.canNotice], ['rotation', t('轮转'), 'rotation', (s) => s.seesAdmin || s.seesThesis], ['main', t('主线'), 'main', () => true], ['meet', t('面谈'), 'meet', () => true]],
  // 规则参数（0403）：人人可看，有 rule.param 的人能改
  admin: [['', t('权限'), 'admin', (s) => s.seesAdmin], ['rules', t('采购与报销要求'), 'rules', (s) => s.seesCards], ['history', t('历史数据'), 'history', () => true], ['polls', t('投票结果'), 'palette', () => true], ['params', t('规则参数'), 'params', () => true], ['recruit', t('招聘'), 'recruit', (s) => s.seesCands], ['people', t('人员'), 'people', (s) => s.seesHrSet], ['audit', t('审计'), 'audit', (s) => s.seesAudit], ['year', t('年终报告'), 'admin', (s) => s.director]],
  // 版本（0401）：正则每次上线的记录与更新说明
  feedback: [['', t('反馈'), 'feedback', () => true], ['routes', t('轮转'), 'routes', () => true], ['releases', t('版本'), 'releases', () => true]],
};
export const isItem = (x: string): x is Item => Object.hasOwn(ITEMS, x);
// 本人看得到的栏：[栏, 名字]
// at：地址直接指到的栏。轮转不列给没有相应权限的人，但助理从首页的议题点进来照常打开（只看到自己）
export function itemTabs(item: Item, me: NavMe, inTopic: boolean, at = ''): [string, string][] {
  const s = navSees(me, inTopic);
  return ITEM_TABS[item].filter(([k, , , sees]) => sees(s) || (item === 'tasks' && k === 'rotation' && at === k)).map(([k, l]) => [k, l]);
}
export const itemHref = (item: Item, tab = '', arg = '') => `#/${item}${tab ? `/${tab}` : ''}${arg ? `/${arg}` : ''}`;
// #/<项>/<栏>/<参数>；第二段不是栏名的，是默认栏的参数（如 #/requests/new、#/tasks/<任务>）
export function itemRoute(route: string): { item: Item; tab: string; arg: string } | null {
  const [, seg = '', a = '', b = ''] = route.split('?')[0].split('/');
  if (!isItem(seg)) return null;
  return ITEM_TABS[seg].some(([k]) => k && k === a) ? { item: seg, tab: a, arg: b } : { item: seg, tab: '', arg: a };
}
// 旧地址 → 栏（不看权限的部分在 main.tsx movedRoute 里）。#/salary：有工资权限的到「工资」一页的工资栏；其他人照旧是「我的 › 工资」（本人的工资条）
export function wageRoute(route: string, me: NavMe): string | null {
  return route.split('?')[0].replace(/\/$/, '') === '/salary' && navSees(me, false).salaryRead ? '/staff/salary' : null;
}
// ---------- 人员（12-23）----------
// 名单：/people[?show=…]、一个人 /people/<编号|me>[/<段>]；招聘：/recruit[?show=…]、日历 /recruit/calendar、要核对的 /recruit/check、面试官自己的 /recruit/mine、一个申请人 /recruit/<编号>[/<段>]。
// 旧地址（#/hr/*、#/hire、#/onboard、#/assess、#/exit、#/arrange、#/profile）由 main.tsx movedRoute 换过来
export const peopleRoute = (route: string): { page: 'people' | 'recruit'; id: string; tab: string; query: string } | null => {
  const [path, query = ''] = route.split('?');
  const [, page = '', id = '', tab = ''] = path.split('/');
  return page === 'people' || page === 'recruit' ? { page, id, tab, query } : null;
};

// 反馈（头像菜单「反馈」，原来的「遇到问题？」）记下的页面：栏换回原来的地址，反馈照旧分给原来那一页的负责人（反馈分工按地址第一段分，表里是原来的页）
const OLD_PROCURE = 'procure';
export function feedbackPage(hash: string): string {
  const route = hash.replace(/^#/, '');
  const r = itemRoute(route);
  if (r && r.tab) {
    // 入账栏里的采购（/requests/school/procure）：记原来采购页的地址，反馈照旧分给原来的负责人。这是分工用的页面名，不是站内链接
    if (r.item === 'requests' && r.tab === 'school' && r.arg === 'procure') return `#/${OLD_PROCURE}`;
    const old = ITEM_TABS[r.item].find(([k]) => k === r.tab)![2];
    return `#/${old}${r.arg ? `/${r.arg}` : ''}`;
  }
  return hash;
}

// ---------- 侧栏分两边（1.20.35；app/Sidebar.tsx）----------
// 一套数据、同一批地址，两份侧栏：科研（人人有）和后台（有岗位的人）。总览只在后台，每个板块各一个。
// 起名一项一个词，不用「X与Y」「管理」。上面的 navGroups（六组、路由许可）照旧：侧栏只是摆法，地址和权限不变。
// own：除 href 以外，打开时也算在这一项上的页；从搜索（⌘K）和各页里的链接进。
export const yearName = (year: number) => t('{0}年终报告', { 0: year });
export type Side = 'front' | 'back';
export type SideKey = 'home' | 'agent' | 'research' | 'meet' | 'docs' | 'overview' | 'decide' | 'people' | 'finance' | 'settings' | 'year';
export interface SideChild { href: string; label: string; own: string[] }
export interface SideItem { key: SideKey; label: string; href: string; own: string[]; children: SideChild[] }

const kid = (ok: unknown, href: string, label: string, ...own: string[]): SideChild | false => !!ok && { href, label, own };
const kids = (...k: (SideChild | false)[]) => k.filter(Boolean) as SideChild[];

// 科研：人人一样。本人的课题和研究单元在下面「我的」里（外壳按数据补上）
export function sideNav(me: NavMe): SideItem[] {
  return [
    { key: 'home', label: t('首页'), href: '/', own: ['/decide'], children: kids(kid(true, '/tasks', t('任务'))) },
    { key: 'agent', label: t('智能体'), href: '/agent', own: [], children: [] },
    { key: 'research', label: t('研究'), href: '/research', own: ['/unit', '/topic', '/outcome/arr', '/resource', '/promotion', '/paper-post', '/parallel-report'],
      children: kids(kid(true, '/iterate', t('迭代')), kid(true, '/research/apply', t('立项'), '/apply')) },
    { key: 'meet', label: t('会议'), href: '/meetings', own: [], children: me.finmeet ? kids(kid(true, '/meetings', t('全部')), kid(true, '/finmeet', t('财务人事'))) : [] },
    { key: 'docs', label: t('单据'), href: '/requests', own: ['/track'], children: [] },
    // 年终报告（0808）：只在开放期内、给有自己那一份的人，过期自动没有。一次性的例外，不是常设的一项
    ...(me.year_report ? [{ key: 'year' as const, label: yearName(me.year_report), href: '/year-report', own: [], children: [] }] : []),
  ];
}

// 后台：每一项只给现在就能用那一页的人。板块的名字点开是它的总览，没有总览的进第一项
export function backNav(me: NavMe, inTopic: boolean): SideItem[] {
  const s = navSees(me, inTopic);
  const listed = new Set(navGroups(me, inTopic, NO_HR).flatMap((g) => g.pages.map(([to]) => to)));
  const research = kids(kid(s.seesDir, '/research/all', t('目录'), '/unit', '/topic', '/parallel-report', '/thesis-overview'), kid(s.seesDuty, '/outcome/arr', t('投稿')), kid(s.seesDuty || s.seesDesk, '/research/apply', t('立项'), '/apply'),
    kid(s.seesRes, '/resource', t('资源')), kid(s.seesDuty || s.canNotice, '/promotion', t('宣传'), '/paper-post'));
  const people = kids(kid(s.seesList, '/people', t('名单'), '/members'), kid(s.seesCands, '/recruit', t('招聘')));
  const finance = kids(kid(s.seesStaff || has(me, 'request.process', 'ledger.post'), '/requests', t('单据'), '/track'), kid(listed.has('/budget-year'), '/budget-year', t('预算')), kid(s.seesCards, '/funds', t('项目')),
    s.salaryRead ? kid(true, '/staff/salary', t('工资'), '/staff', '/salary') : kid(s.seesPeople, '/staff', t('工资')));
  const block = (key: SideKey, label: string, home: string | false, children: SideChild[], ...own: string[]): SideItem | false => children.length > 0 && { key, label, href: home || children[0].href, own, children };
  const out: (SideItem | false)[] = [
    s.director && { key: 'overview', label: t('总览'), href: '/s-center', own: [], children: [] },
    s.seesDecide && { key: 'decide', label: t('决定'), href: '/decide', own: [], children: [] },
    block('research', t('研究'), s.seesDir && '/s-research', research),
    block('people', t('人事'), s.seesList && '/s-people', people),
    block('finance', t('财务'), s.seesStaff && '/s-finance', finance, ...(s.seesToken ? ['/token'] : [])),
    (s.seesAdmin || s.seesHrSet) && { key: 'settings', label: t('设置'), href: '/admin', own: ['/s-system'], children: [] },
  ];
  return out.filter(Boolean) as SideItem[];
}
const NO_HR: HrNav = { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false };

// 进后台先到哪：中心负责人到总览；秘书、财务、人事到自己那一块；其余的人到第一块
export function landing(me: NavMe, back: SideItem[]): string {
  const at = (k: SideKey) => back.find((x) => x.key === k)?.href;
  return at('overview') ?? (has(me, 'read.finance') ? at('finance') : has(me, 'budget.evaluate') ? at('research') : has(me, 'hr.manage', 'recruit.manage') ? at('people') : undefined) ?? back.find((x) => x.key !== 'decide' && x.key !== 'settings')?.href ?? back[0]?.href ?? '/';
}
// 一个地址属于哪边：两边都有的（单据、立项、研究单元、课题）照上次的；只在一边的就是那一边；都没有的（账号、我的）也照上次的
const BOTH = new Set(['/unit', '/topic', '/requests', '/research/apply', '/apply', '/track']);
export function sideOf(nav: string, front: SideItem[], back: SideItem[], last: Side): Side {
  if (!back.length) return 'front';
  const inBack = !!sideOwner(nav, back).top, inFront = !!sideOwner(nav, front).top;
  if (inBack && inFront && BOTH.has(nav)) return last;
  return inBack ? 'back' : inFront ? 'front' : last;
}
// 侧栏上用的位置：比 routeInfo 的 current 细一层，研究、投稿的几页各算各的
export function navAt(route: string, current: string): string {
  const path = route.split('?')[0];
  if (/^\/unit\//.test(path)) return '/unit';
  if (/^\/topic\//.test(path)) return '/topic';
  if (current === '/research') { const r = researchRoute(route); return r?.tab === 'dir' ? '/research/all' : r?.tab === 'apply' ? '/research/apply' : '/research'; }
  return current === '/outcome' ? '/outcome/arr' : current;
}

// 财务一项点进去的页：中心负责人、财务岗进总览，其他人进第一个看得到的页（单据、预算、项目、资源）
// 总览（/s-finance）只给中心负责人和财务岗（改版第三块）：其他人打开旧地址换到这里
export function financeRoute(route: string, me: NavMe, inTopic: boolean): string | null {
  if (route.split('?')[0].replace(/\/$/, '') !== '/s-finance' || navSees(me, inTopic).seesStaff) return null;
  const listed = new Set(navGroups(me, inTopic, NO_HR).flatMap((g) => [...g.pages.map(([to]) => to), ...g.more.map(([to]) => to)]));
  return ['/requests', '/budget-year', '/funds', '/resource'].find((x) => listed.has(x)) ?? '/requests';
}

// 当前页（navAt）落在侧栏哪一项、哪一个二级项上；都不在的（头像菜单里的页）返回空
export function sideOwner(current: string, items: SideItem[]): { top: SideKey | null; child: string | null } {
  for (const it of items) {
    const c = it.children.find((k) => k.href === current || k.own.includes(current));
    if (c) return { top: it.key, child: c.href };
  }
  for (const it of items) if (it.href === current || it.own.includes(current)) return { top: it.key, child: null };
  return { top: null, child: null };
}

// 头像菜单里的页（本人的事）：我的、成长主线、账号、工资条、使用指南。反馈是工具栏上的图标按钮（0786）。「我的」手机和网页同一个地址
export function menuPages(me: NavMe): Page[] {
  const s = navSees(me, false);
  return keep(['/mine', t('我的')], ['/path', t('成长主线')], ['/account', t('账号')], !s.salaryRead && !!me.has_salary && ['/salary', t('工资条')], ['/guide', t('使用指南')]);
}

// 搜索（⌘K）里列的页：侧栏、头像菜单和各组纵览页「本组的页」里本人看得到的全部页，按所在的侧栏项分组。旧的六组里每一页都在这里找得到
export function searchPages(me: NavMe, inTopic: boolean, hrNav: HrNav): { section: string; pages: Page[] }[] {
  const items = [...sideNav(me), ...backNav(me, inTopic)];
  const seen = new Set<string>();
  const out = items.map((it) => ({ section: it.label, pages: [] as Page[] }));
  items.forEach((it, i) => { const k = items.findIndex((x) => x.label === it.label); if (k < i) out[i] = out[k]; });   // 两边同名的合成一组
  const mine = { section: t('本人'), pages: [] as Page[] };
  const other = { section: t('其他'), pages: [] as Page[] };
  const add = (sec: { pages: Page[] }, p: Page) => { if (!seen.has(p[0])) { seen.add(p[0]); sec.pages.push(p); } };
  items.forEach((it, i) => { add(out[i], [it.href, it.label]); it.children.forEach((c) => add(out[i], [c.href, c.label])); });
  for (const p of [...menuPages(me), ['/feedback', t('反馈')] as Page]) add(mine, p);
  const groups = navGroups(me, inTopic, hrNav);
  // 总览只在后台：本人的后台里没有的不列进搜索
  const all: Page[] = [...groups.flatMap((g): Page[] => [...(g.home.startsWith('/s-') && !sideOwner(g.home, items).top ? [] : [[g.home, g.title] as Page]), ...g.pages, ...g.more]), ...navSide(me, inTopic)];
  for (const p of all) {
    if (seen.has(p[0])) continue;
    const i = items.findIndex((it) => sideOwner(p[0], [it]).top);
    add(i >= 0 ? out[i] : other, p);
  }
  return [...new Set([...out, mine, other])].filter((g) => g.pages.length > 0);
}
