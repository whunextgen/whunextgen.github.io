// 路由表与旧页面（NAS 版前端）。外壳、登录、导航在 app/（TanStack Router），首页任务面板、研究单元主页、账号三页是路由里的原生页面（routes/）；
// 其余页面经这里的 LegacyPage 按原来的地址规则选页（路由的兜底路径 $ 渲染它），每页单独打包、用到才载入。
// 本文件不再挂载页面（原来的 createRoot 在 app/entry.tsx）。地址从 # 后面挪到了路径上：route 是「路径 + 参数」，写法与原来 # 后面那一段相同。
import { go as navTo } from './bridge';
import { lazy, useEffect, type ComponentType, type ReactNode } from 'react';
import type { Me } from './api';
import { budgetRoute, financeRoute, itemRoute, navAt, navGroups, navSees, navSide, peopleRoute, researchRoute, sideRoute, topicRoute, wageRoute, type HrNav, type NavGroup, type Side } from './nav';
import { t } from './i18n';

// 页面按需载入：lz(() => import('./pages/X'), 'X')
function lz<M extends Record<string, unknown>, K extends keyof M & string>(f: () => Promise<M>, k: K) {
  return lazy(() => f().then((m) => ({ default: m[k] as ComponentType<any> }))) as unknown as M[K];
}
const Funds = lz(() => import('./pages/Funds'), 'Funds');
const RequestPage = lz(() => import('./pages/Request'), 'RequestPage');
const ResourceOne = lz(() => import('./pages/ResourceOne'), 'ResourceOne');
const Home = lz(() => import('./pages/Home'), 'Home');
const AccountPage = lz(() => import('./pages/MyAccount'), 'AccountPage');
const CardPage = lz(() => import('./pages/Card'), 'CardPage');
const SalaryPage = lz(() => import('./pages/Salary'), 'SalaryPage');
const PettyPage = lz(() => import('./pages/Petty'), 'PettyPage');
const TrackPage = lz(() => import('./pages/Petty'), 'TrackPage');
const ResearchDir = lz(() => import('./pages/Research'), 'ResearchDir');
const ResearchSummary = lz(() => import('./pages/Research'), 'ResearchSummary');
const ApplyPage = lz(() => import('./pages/Apply'), 'ApplyPage');
const TokenSystem = lz(() => import('./token'), 'TokenSystem');
const PromotionPage = lz(() => import('./pages/Promotion'), 'PromotionPage');
const PaperPostPage = lz(() => import('./pages/PaperPost'), 'PaperPostPage');
const ParallelReportPage = lz(() => import('./pages/ParallelReport'), 'ParallelReportPage');
const ThesisOverviewPage = lz(() => import('./thesisOverview'), 'ThesisOverviewPage');
const AssessmentPage = lz(() => import('./objects'), 'AssessmentPage');
const QueryPage = lz(() => import('./objects'), 'QueryPage');
const SeminarPage = lz(() => import('./objects'), 'SeminarPage');
const SnapshotPage = lz(() => import('./objects'), 'SnapshotPage');
const LivePage = lz(() => import('./live'), 'LivePage');
const RehearsalPage = lz(() => import('./live'), 'RehearsalPage');
const MotionPage = lz(() => import('./motion'), 'MotionPage');
const FinMeetPage = lz(() => import('./finmeet'), 'FinMeetPage');
const GuidePage = lz(() => import('./guide'), 'GuidePage');
const MembersPage = lz(() => import('./members'), 'MembersPage');
const BudgetYearPage = lz(() => import('./pages/BudgetYear'), 'BudgetYearPage');
const TopicPage = lz(() => import('./pages/Project'), 'TopicPage');
const UnitMine = lz(() => import('./pages/Unit'), 'UnitMine');
const UnitPage = lz(() => import('./pages/Unit'), 'UnitPage');
const Tasks = lz(() => import('./pages/Tasks'), 'Tasks');
const ItemPage = lz(() => import('./merged'), 'ItemPage');
const CenterOverview = lz(() => import('./overview'), 'CenterOverview');
const GroupPages = lz(() => import('./overview'), 'GroupPages');
const SystemOverview = lz(() => import('./overview'), 'SystemOverview');

// 旧地址 → 新地址（v1.18.4 研究目录与导航；第二轮整理边栏六组：中心总览、经费使用并入财务纵览；
// 第 3 步：课题页分标签，#/project/<课题>[/<年度>][#sec-<节>] 换到 #/topic/<课题>/<标签>/<年度>，各节归到所在的标签；#/project/<研究单元> 由课题页再换到研究单元主页；
// 第 4 步：研究三项；第 5 步：其余合并，见下）
// 人员只剩名单和招聘（12-23）：原来的档案、安排、招录、入职、考核、离职、人事汇总、信息收集都换过来，通知里带的事项编号照认。
// 不带编号的，管人员的人进名单对应的一段，其他人进本人的那一段（pane，由名单页转）
export function movedRoute(route: string): string | null {
  const [path, query = ''] = route.split('?');
  const [, seg = '', arg = ''] = path.split('/');
  // 第 5 步其余合并：原来单独的页成了一项里的栏（#/<项>/<栏>），参数照带。#/petty/<备用金>、#/tasks/<任务> 是对象页，不换；
  // #/salary 要看权限（有工资权限的到「工资」一页，其他人是本人的工资条），见 nav.ts wageRoute。配色投票、中台征名已结束，到设置「投票结果」一栏只读看结果
  const q = query ? `?${query}` : '';
  const clean = path.replace(/\/$/, '');
  // 人员只剩名单和招聘（12-23），规则见上
  const people = () => {
    const p = new URLSearchParams(query), id = p.get('case') ?? '';
    const old = new Map([ ['/hr/talent', 'talent'], ['/hire', 'talent'], ['/hr/recruit', 'interview'], ['/hire/interview', 'interview'], ['/hr/calendar', 'calendar'], ['/hire/calendar', 'calendar'], ['/hire/candidate', 'candidate'],
    ['/hr/onboarding', 'onboarding'], ['/onboard', 'onboarding'], ['/hr/people', 'assess'], ['/assess', 'assess'], ['/hr/exit', 'leave'], ['/exit', 'leave'], ['/hr/summary', 'events'] ]);
    switch (old.get(clean) ?? (clean === '/recruit' && id ? 'candidate' : seg === 'hire' && arg ? 'talent' : seg)) {
      case 'talent': return ['mail', 'templates'].includes(p.get('tab') ?? '') && !id ? '/admin/recruit' : `/recruit${id || (seg === 'hire' && arg) ? `/${id || arg}` : ''}`;
      case 'candidate': return `/recruit${id ? `/${id}` : ''}`;
      case 'interview': return id ? `/recruit/${id}/interview` : '/recruit?show=interview';
      case 'calendar': return '/recruit/calendar';
      case 'onboarding': return id ? `/people/${id}/onboarding` : '/people?show=joining&pane=onboarding';
      case 'assess': return id ? `/people/${id}/assess` : '/people?pane=assess';
      case 'leave': return id ? `/people/${id}/leave` : '/people?show=left&pane=leave';
      case 'events': return '/people?pane=events';
      case 'arrange': return arg ? `/people/${arg}/units` : '/people?show=none';
      case 'profile': return `/people/${!arg || arg === 'self' ? 'me/form' : arg}`;
    }
    return null;
  };
  const hr = people();
  if (hr) return hr;
  switch (clean) {
    // 原来的个人卡片（#/me）撤下（0620）：当日三项、本回合日历、代币都在首页任务面板，集群账号、每日卡片在「我的 › 账号」
    case '/me': return '/';
    // 课程取消（12-23）：旧链接回首页
    case '/courses': return '/';
    // 改版第三块（12-16）：项目汇总、资源汇总撤掉，到项目页、库页；入账（报销与入账、采购）并进单据的「入账」栏
    case '/s-fund': return `/funds${q}`;
    case '/council': return '/';   // 联席会议取消（0713）
    case '/s-res': return `/resource${q}`;
    case '/school': return `/requests/school${q}`;
    case '/school/procure': return `/requests/school/procure${q}`;
  }
  const tab = new Map([['petty', '/requests/petty'], ['ask', '/requests/ask'], ['cluster', '/resource/cluster'], ['api', '/resource/api'], ['pool', '/resource/pool'], ['stock', '/resource/stock'],
    ['cards', '/funds/cards'], ['ledger', '/funds/ledger'], ['settle', '/funds/settle'], ['procure', '/requests/school/procure'], ['group-notice', '/tasks/notice'],
    ['rules', '/admin/rules'], ['history', '/admin/history'], ['palette', '/admin/polls'], ['naming', '/admin/polls'], ['routes', '/feedback/routes']]);
  if (tab.has(seg) && !(seg === 'petty' && arg)) return `${tab.get(seg)}${q}`;
  const pm = path.match(/^\/project\/([^/#]+)(?:\/(\d{4}))?\/?(?:#(?:sec-)?([a-z]+))?$/);
  if (pm) {
    const sec = pm[3] ?? '';
    const tab = /^(budget|coins|shift|cap)$/.test(sec) ? 'budget' : sec === 'spend' ? 'spend' : sec === 'papers' ? 'units' : /^(members|assets|api|resreq|gpu)$/.test(sec) ? 'people' : '';
    return `/topic/${pm[1]}${tab ? `/${tab}` : ''}${pm[2] ? `/${pm[2]}` : ''}`;
  }
  if (seg === 'projects') return /^[0-9a-f-]{36}$/.test(arg) ? `/research/apply/${arg}` : '/research';
  // 第 4 步：研究单元申请换到研究目录的栏（#/apply 本身留给立项）；旧的 #/biweekly 换到本人研究单元的「稿子」
  // （#/unit/mine/history，由页面按本人的研究单元再定）；里程碑与成果换到成果（#/outcome）
  // 双选取消（0714）：旧地址到研究目录
  if (seg === 'select' || clean === '/research/select' || clean === '/research/recruiting') return '/research';
  if (seg === 'biweekly') return '/unit/mine/history';
  if (seg === 'milestones') return `/outcome${query ? `?${query}` : ''}`;
  // 一个研究单元就是一篇论文：成果下的一篇稿件转到研究单元页的「投稿和成果」（各层编号照旧）
  const om = path.match(/^\/outcome\/([0-9a-f-]{36})(?:\/([a-z0-9-]+))?\/?$/);
  if (om) return `/unit/${om[1]}/outcome${om[2] ? `/${om[2]}` : ''}`;
  if (seg === 'apply' && arg) return arg === 'unit' ? '/research/apply' : `/research/apply/${arg}`;
  if (seg === 's-topic' || seg === 's-spend') return `/s-finance${query ? `?${query}` : ''}`;
  if (seg === 'center') return '/s-finance';
  return null;
}

// 外壳和各页共用的登录信息与导航（由 app/Shell.tsx 算好传下来）
export interface ShellState { me: Me; inTopic: boolean; hrNav: HrNav; canNotice: boolean; finmeet: boolean; liveKind: string | null; side?: Side }   // side：现在在科研还是后台（1.20.35）
type Page = [string, string];

// 由地址算出：边栏高亮哪一项、所在的组、页名、纵览页。外壳和 LegacyPage 共用
export function routeInfo(route: string, s: ShellState) {
  const { me, inTopic, hrNav, liveKind } = s;
  // 边栏六组和各页的可见性见 nav.ts
  const navMe = { ...me, can_notice: s.canNotice, finmeet: s.finmeet };
  const { seesCards, canUse } = navSees(navMe, inTopic);
  const groups = navGroups(navMe, inTopic, hrNav);
  const side = navSide(navMe, inTopic);
  const path = route.split('?')[0];   // 一条的地址可以带参数（分节 ?s=、整页表单 ?form=1）
  const reqId = path.match(/^\/req\/([^/]+)$/)?.[1];
  const resId = path.match(/^\/res\/([^/]+)$/)?.[1];
  const cardId = seesCards ? path.match(/^\/card\/([0-9a-f-]{36})$/)?.[1] : undefined;
  const fundId = seesCards ? path.match(/^\/fund\/([^/]+)$/)?.[1] : undefined;
  // 课题页（/topic/<课题>/<标签>/<年度>）；旧的 #/project/<课题> 由 movedRoute 换成这个地址
  const topicR = topicRoute(route);
  // 研究单元主页（/unit/<编号>/<标签>）；旧的 #/project/<研究单元> 经课题页换成这个地址。
  // 编号写 mine 的（旧 #/biweekly 换来，通知卡片也用）由页面换成本人的研究单元：一个的直接进，多个的到研究目录「我参与的」
  const unitR = route.match(/^\/unit\/([0-9a-f-]{36}|mine)(?:\/([a-z]+)(?:\/[a-z0-9-]+)?)?$/);
  const snapId = path.match(/^\/snapshot\/([0-9a-f-]{36})$/)?.[1];
  const queryId = route.match(/^\/query\/([0-9a-f-]{36})$/)?.[1];
  const asmId = route.match(/^\/assessment\/([0-9a-f-]{36})$/)?.[1];
  const semCode = route.match(/^\/seminar\/(cog|med|fin|hum)$/)?.[1];
  const liveId = path.match(/^\/live\/([0-9a-f-]{36})$/)?.[1];
  const rehearseId = route.match(/^\/rehearse\/([0-9a-f-]{36})$/)?.[1];   // 主持人彩排，编号是排期的
  const meetId = path.match(/^\/meeting\/([0-9a-f-]{36})$/)?.[1];   // 一场会，编号是排期的
  // 年度预算：/budget-year/<年度>/<步>?<参数>，年度和步都可省
  const byR = route.match(/^\/budget-year(?:\/(\d{4}))?(?:\/(0[1-8]|settings))?\/?(?:\?(.*))?$/);
  const motionId = route.match(/^\/motion\/([0-9a-f-]{36})$/)?.[1];
  const [, seg0 = '', arg = ''] = route.split('/');
  // 并成一项的页（第 5 步）：/<项>[/<栏>][/<参数>]；/petty/<备用金>、/tasks/<任务> 是对象页，不在栏里
  const itemR = itemRoute(route);
  // 人员（12-23）：名单和一个人、招聘和一个申请人
  const pplR = peopleRoute(route);
  const pettyId = seg0 === 'petty' && arg ? arg.split('?')[0] : undefined;
  const taskId = itemR?.item === 'tasks' && !itemR.tab && itemR.arg ? itemR.arg : undefined;
  const seg = seg0.split('?')[0];   // /budget-year?from=… 不带年度时参数紧跟在后面
  const allowed = new Set([...groups.flatMap((g): Page[] => [[g.home, g.title], ...g.pages, ...g.more]), ...side].flatMap(([to]) => [to, `/${to.split('/')[1]}`]));   // /research/all、/outcome/arr 这样的，第一段也是许可的地址
  const LIVE_NAV: Record<string, string> = { council: '/decide', finance: '/finmeet', seminar: '/meetings', training: '/meetings', lecture: '/meetings', other: '/meetings' };
  const current = pplR ? `/${pplR.page}` : motionId ? '/decide' : meetId ? '/meetings' : liveId ? (LIVE_NAV[liveKind ?? ''] ?? '/meetings') : semCode || rehearseId ? '/meetings' : snapId || queryId ? '/iterate' : asmId ? '/path' : reqId || pettyId ? '/requests' : resId ? '/resource' : cardId || fundId ? '/funds' : topicR || unitR ? '/research' : allowed.has(`/${seg}`) ? `/${seg}` : '/';
  const nav = navAt(route, current);   // 侧栏上的位置，比 current 细一层
  const inGroup = (g: NavGroup) => g.home === nav || [...g.pages, ...g.more].some(([to]) => to === nav);
  const group = groups.find(inGroup);
  const title = current === '/people' ? t('名单') : current === '/recruit' ? t('招聘') : [...groups.flatMap((g): Page[] => [...g.pages, ...g.more, [g.home, g.title]]), ...side].find(([to]) => to === nav)?.[1] ?? t('首页');
  // 纵览页（组标题进的页）在页尾列出本组全部页的入口，按权限显示
  // 首页（任务面板）不另列「我的」一组的页：边栏上都有
  const home = current === '/' ? undefined : groups.find((g) => g.home === current);
  return { navMe, canUse, groups, side, current, nav, inGroup, group, title, home, reqId, resId, cardId, fundId, topicR, unitR, snapId, queryId, asmId, semCode, liveId, rehearseId, meetId, byR, motionId, arg, itemR, pplR, pettyId, taskId, seg };
}

// 旧地址（群通知、私信卡片、收藏里的）换成新地址，不留历史记录：课题管理 → 研究目录，其中 #/projects/<申请> 是研究单元申请定位，到研究目录「研究单元申请」一栏；里程碑与成果见 movedRoute（第 4 步）；
// 课题汇总、经费使用、中心总览 → 财务纵览（原课题汇总的投稿与评审在「研究 › 成果」）
// 年度预算一页（第二轮整理第 2 步）：财务岗、中心负责人打开 #/plan、#/budget、#/caps、#/review、#/desk 时换到年度预算的对应一步；
// 第 3 步收掉成员视图：其他人打开 #/plan、#/budget、#/review、#/caps 换到本人负责的课题页「预算」一栏，中心助理的 #/plan 换到年度预算第 03 步（见 nav.ts budgetRoute）；
// 第 5 步其余合并：原来单独的页换到所在一项的栏（movedRoute），有工资权限的人打开 #/salary 换到「工资」一页的工资栏（nav.ts wageRoute）
// 换地址走 bridge.ts 的 go(…, true)：不留历史，也不冲掉「返回」的记录
export function useMoved(route: string, me: Me | null | undefined, inTopic = false) {
  const moved = movedRoute(route) ?? (me ? budgetRoute(route, me) ?? wageRoute(route, me) ?? financeRoute(route, me, inTopic) ?? sideRoute(route, me, inTopic) : null);
  useEffect(() => { if (moved) navTo(`#${moved}`, true); }, [moved]);
  return moved;
}

// 没有权限（或不存在）的地址：不再回落到改版前的旧首页，只说一句并给回首页的链接（验收 12-16 A5）
function NoAccess() {
  return <div className="card"><p>{t('没有权限查看此页。')}</p><p><a href="/">{t('回首页')}</a></p></div>;
}

// 兜底：原生页面以外的地址都到这里，按原来的规则选页
export function LegacyPage({ route, shell }: { route: string; shell: ShellState }) {
  const { me, inTopic } = shell;
  // 旧地址的换算在外壳里（useMoved），到这里的都是现行地址
  const { canUse, current, home, reqId, resId, cardId, fundId, topicR, unitR, snapId, queryId, asmId, semCode, liveId, rehearseId, byR, motionId, arg, itemR, pplR, pettyId, taskId } = routeInfo(route, shell);
  const page: ReactNode = liveId ? <LivePage id={liveId} me={me} set={route.endsWith('?set=1')} />
    : rehearseId ? <RehearsalPage id={rehearseId} />
    : motionId ? <MotionPage id={motionId} me={me} />
    : snapId ? <SnapshotPage id={snapId} pitch={new URLSearchParams(route.split('?')[1] ?? '').get('p') ?? undefined} />
    : queryId ? <QueryPage id={queryId} />
    : asmId ? <AssessmentPage id={asmId} />
    : semCode ? <SeminarPage code={semCode} />
    : reqId ? <RequestPage me={me} id={reqId} />
    : resId ? <ResourceOne me={me} id={resId} />
    : cardId ? <CardPage me={me} id={cardId} />
    : fundId ? <Funds me={me} only={fundId} />
    : topicR ? <TopicPage me={me} id={topicR.id} tab={topicR.tab} start={topicR.year} />
    : unitR ? unitR[1] === 'mine' ? <UnitMine me={me} tab={unitR[2] ?? ''} /> : <UnitPage me={me} id={unitR[1]} tab={unitR[2] ?? 'now'} />
    : current === '/budget-year' ? <BudgetYearPage me={me} year={byR?.[1] ?? ''} step={byR?.[2] ?? ''} query={byR?.[3] ?? ''} />
    : pettyId ? <PettyPage me={me} only={pettyId} />
    : taskId ? <Tasks me={me} only={taskId} />
    : itemR && current === `/${itemR.item}` ? <ItemPage me={me} inTopic={inTopic} {...itemR} />
    : current === '/promotion' ? <PromotionPage me={me} />
    : current === '/paper-post' ? <PaperPostPage me={me} seq={arg || undefined} />
    : current === '/parallel-report' ? <ParallelReportPage me={me} />
    : current === '/thesis-overview' ? <ThesisOverviewPage />
    : current === '/research' ? <ResearchDir me={me} {...(researchRoute(route) ?? { tab: 'mine', arg: '' })} />
    : current === '/s-research' ? <ResearchSummary me={me} />
    : current === '/apply' ? <ApplyPage me={me} />
    : current === '/finmeet' ? <FinMeetPage me={me} />
    : current === '/guide' ? <GuidePage />
    : current === '/members' ? <MembersPage me={me} />
    : current === '/token' ? <TokenSystem me={me} />
    : current === '/s-finance' ? <Home me={me} view="finance" canUse={canUse} />
    : current === '/s-center' ? <CenterOverview me={me} />
    : current === '/s-system' ? <SystemOverview me={me} />
    : current === '/salary' ? <SalaryPage me={me} />
    : current === '/track' ? <TrackPage me={me} />
    : current === '/account' ? <AccountPage me={me} />
    : <NoAccess />;
  return <>{page}{home && <GroupPages group={home} />}</>;
}
