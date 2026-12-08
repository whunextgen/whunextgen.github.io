import { t } from './i18n';

// 边栏六组（12-08 定）：我的、研究、财务、中心、人事、系统。每组标题进本组的纵览页（home）。
// pages 是边栏上的项；more 只列在纵览页「本组的页」里（还没合并进主页面的页、不常用的页）。纵览页列出 pages 和 more 的全部入口。
// 起名一项一个词，用平时说的词；名字里不出现「与」「管理」。人事一组的项原样沿用人事岗的定义。
export type Page = [string, string];
export interface NavGroup { key: 'mine' | 'research' | 'finance' | 'center' | 'hr' | 'system'; label: string; home: string; title: string; note: string; pages: Page[]; more: Page[] }
export interface NavMe { perms?: string[]; scoped?: string[]; has_salary?: boolean }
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
    seesPeople: has(me, 'read.people'), seesRes: has(me, 'read.resource'),
    seesDesk: has(me, 'budget.setup', 'ledger.post'),
    seesToken: has(me, 'budget.issue', 'budget.approve'),
    seesAdmin, seesCaps: has(me, 'budget.approve', 'budget.setup'), seesReview: has(me, 'budget.review'),
    // 中心助理录入联席会议的评定结果（budget.evaluate），不是财务岗：能进年度预算，但只看第 03 步评定
    seesEvaluate: has(me, 'budget.evaluate'),
    seesLegacy: has(me, 'read.legacy') || seesAdmin,
    salaryRead: has(me, 'salary.read'),
    canUse: seesStaff || has(me, 'request.process') || inTopic,   // 能用支出申请、备用金、资源申领
  };
}

export function navGroups(me: NavMe, inTopic: boolean, hrNav: HrNav): NavGroup[] {
  const s = navSees(me, inTopic);
  // 工资：财务岗、中心负责人进人员经费；只有工资权限的进工资表；本人的工资条在「我的」
  const wage: Page | false = s.seesPeople ? ['/staff', t('工资')] : s.salaryRead && ['/salary', t('工资')];
  return [
    { key: 'mine', label: t('我的'), home: '/', title: t('我的待办'), note: '',
      pages: keep(['/path', t('成长主线')], !s.salaryRead && !!me.has_salary && ['/salary', t('工资')], ['/guide', t('使用指南')]), more: [] },
    { key: 'research', label: t('研究'), home: '/s-research', title: t('研究纵览'), note: '',
      // 研究三项（第二轮整理第 4 步）：研究目录分三栏（目录、双选、研究单元申请）；双周表在研究单元主页登，不单列；
      // 成果 = 投稿、录用、发表，宣传、论文支持、平行投稿报备从成果页进（这里也照列，纵览页「本组的页」不丢入口）
      pages: keep(['/research', t('研究目录')], ['/iterate', t('迭代')], ['/outcome', t('成果')]),
      more: keep(['/apply', t('立项')], ['/promotion', t('组内宣传')], ['/paper-post', t('论文支持')], ['/parallel-report', t('平行投稿报备')]) },
    { key: 'finance', label: t('财务'), home: '/s-finance', title: t('财务纵览'), note: '',
      pages: keep((s.seesStaff || s.seesEvaluate) && ['/budget-year', t('年度预算')], s.canUse && ['/requests', t('支出')], s.canUse && ['/resource', t('资源')], s.seesCards && ['/funds', t('项目')], s.seesCards && ['/school', t('入账')], wage, s.seesToken && ['/token', t('代币')]),
      // 年度预算一页（第二轮整理第 2 步）：原预算编制、预算控制、年度决算、预算参数都在页内。
      // 课题负责人的年度预算动作（申请延续、明细、预算期预算、调剂、提高上限）在课题页「预算」一栏办（第 3 步），原来成员看的年度档次、预算编制不再单独列
      more: keep(s.canUse && ['/petty', t('备用金')], ['/ask', t('报销咨询')],
        s.seesCards && ['/s-fund', t('项目汇总')], s.seesCards && ['/cards', t('经费卡')], s.seesCards && ['/procure', t('采购')], s.seesPeople && s.salaryRead && ['/salary', t('工资表')],
        s.seesCards && ['/ledger', t('明细账校准')], s.seesCards && ['/settle', t('经费结清')], ['/track', t('在途事项')],
        ['/s-res', t('资源汇总')], s.seesRes && ['/cluster', t('集群')], s.seesRes && ['/api', t('API')], s.seesRes && ['/pool', t('资源调配')], s.seesRes && ['/stock', t('资产盘点')]) },
    { key: 'center', label: t('中心'), home: '/s-center', title: t('中心纵览'), note: '',
      pages: keep(['/council', t('联席会议')], ['/members', t('考核')], ['/courses', t('课程')], ['/tasks', t('任务')]),
      more: keep(['/group-notice', t('群通知记录')]) },
    // 人事：组内各项照人事岗的定义，不改
    { key: 'hr', label: t('人事'), home: '/hr/summary', title: t('人事汇总'), note: hrNav.manage?t('招录、入职、人员记录、离职交接'):t('查看本人人事汇总及个人在办事项'),
      pages: keep(['/hr/summary',t('人事汇总')], hrNav.manage&&['/hr/talent',t('人才库与邮件库')], hrNav.recruit&&['/hr/recruit',hrNav.manage?t('招录管理'):t('我的面试与审批')], hrNav.calendar&&['/hr/calendar',t('面试日历')], hrNav.onboarding&&['/hr/onboarding',hrNav.manage?t('入职办理'):t('我的入职事项')], hrNav.personnel&&['/hr/people',hrNav.manage?t('人员考核'):t('我的人员事项')], hrNav.exits&&['/hr/exit',hrNav.manage?t('离职登记'):t('我的离职事项')]),
      more: [] },
    // 配色投票、中台征名不上边栏，只在系统纵览里列
    { key: 'system', label: t('系统'), home: '/s-system', title: t('系统纵览'), note: '',
      pages: keep(s.seesPeople && ['/people', t('人员档案')], s.seesAdmin && ['/admin', t('设置')], ['/agent', t('智能体接入')], ['/feedback', t('反馈')]),
      more: keep(has(me, 'recruit.manage') && ['/recruit', t('招聘')], s.seesCards && ['/rules', t('采购与报销要求')], s.seesLegacy && ['/history', t('历史数据')], ['/routes', t('反馈分工')], ['/palette', t('配色投票')], ['/naming', t('中台征名')]) },
  ];
}

// 不在边栏、也不在纵览页列表里，从别的页面点进去的页面
export function navSide(me: NavMe, inTopic: boolean): Page[] {
  const s = navSees(me, inTopic);
  return keep(['/hr/summary',t('人事汇总')],['/hr/talent',t('人才库与邮件库')],['/hr/recruit',t('人事办理')],['/hr/onboarding',t('入职事项')],['/hr/people',t('人员事项')],['/hr/exit',t('离职事项')],
    !s.seesLegacy && ['/history', t('历史数据')]);
}

// ---------- 年度预算一页（#/budget-year/<年度>/<步>）----------
// 五步：01 方案、02 申档、03 评定、04 执行、05 复盘；页头另有设置（原预算参数）。给财务岗和中心负责人（read.finance）；
// 中心助理（budget.evaluate）也能进，但只看第 03 步评定
export const BUDGET_STEPS = ['01', '02', '03', '04', '05'] as const;
export type BudgetStep = typeof BUDGET_STEPS[number] | 'settings';
export const yearHref = (year?: number | string | null, step?: BudgetStep | '', query = '') =>
  `#/budget-year${year ? `/${year}` : ''}${step ? `/${step}` : ''}${query ? `?${query}` : ''}`;
// 财务岗、中心负责人打开旧地址时换到年度预算的对应一步；年度、其余参数照带。成员和课题负责人不换，照旧用原来的页。
// #/budget、#/caps 要看年度走到哪一步才知道去哪步（审核下达、提高上限待批），交给页面按 from 判断
export function budgetYearRoute(route: string): string | null {
  const [path, query = ''] = route.split('?');
  const [, seg = '', arg = ''] = path.split('/');
  const to: Record<string, BudgetStep | ''> = { plan: '01', budget: '', caps: '', review: '05', desk: 'settings' };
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

// ---------- 研究目录（#/research[/<栏>][/<参数>]）----------
// 三栏：目录（默认，地址里不写；参数是筛选或研究单元，定位到那一行）、双选（原 #/select）、研究单元申请（原 #/apply 的下半页；参数是 new 或某一份申请）
export const RESEARCH_TABS = ['dir', 'select', 'apply'] as const;
export type ResearchTab = typeof RESEARCH_TABS[number];
export const researchHref = (tab: ResearchTab | '' = '', arg = '') =>
  `#/research${tab && tab !== 'dir' ? `/${tab}` : ''}${arg ? `/${arg}` : ''}`;
export const researchRoute = (route: string): { tab: ResearchTab; arg: string } | null => {
  const m = route.split('?')[0].match(/^\/research(?:\/([^/]+))?(?:\/([^/]+))?\/?$/);
  if (!m) return null;
  return m[1] === 'select' || m[1] === 'apply' ? { tab: m[1], arg: m[2] ?? '' } : { tab: 'dir', arg: m[1] ?? '' };
};
