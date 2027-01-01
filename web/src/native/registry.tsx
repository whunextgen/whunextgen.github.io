// 按地址选页：研究单元主页和首页有自己的路由（routes/），其余都在这里；对不上的写「没有权限查看此页」。
// 地址规则、权限与改版前相同（main.tsx routeInfo、nav.ts）
import type { ReactNode } from 'react';
import type { ShellState } from '../main';
import { routeInfo } from '../main';
import { researchRoute, type Item } from '../nav';
import { page } from './page';
import { Button, Empty } from './kit';
import { t } from '../i18n';
import { isCandPane, isPersonPane } from './people/panes';
import { finTab } from './finance/tabs';
import { yearRoute } from './year/route';

// 每页用到才载入（12-25）：原来全部静态引入，打开任何一页都要先下完全站的页面。指到链接时先取代码，见 app/Shell.tsx
const NativeTasks = page(() => import('./tasks/TasksPage').then((m) => m.NativeTasks));
const NativePeople = page(() => import('./people/PeoplePage').then((m) => m.NativePeople));
const NativePerson = page(() => import('./people/PersonPage').then((m) => m.NativePerson));
const NativeRecruit = page(() => import('./people/RecruitPage').then((m) => m.NativeRecruit));
const NativeCandidate = page(() => import('./people/CandidatePage').then((m) => m.NativeCandidate));
const NativeDecide = page(() => import('./decide/DecidePage').then((m) => m.NativeDecide));
const NativeSeminar = page(() => import('./seminar/SeminarPage').then((m) => m.NativeSeminar));
const ResearchHome = page(() => import('./overview/ResearchHome').then((m) => m.ResearchHome));
const PeopleHome = page(() => import('./overview/PeopleHome').then((m) => m.PeopleHome));
const CenterHome = page(() => import('./overview/CenterHome').then((m) => m.CenterHome));
const NativeResearch = page(() => import('./research/ResearchPage').then((m) => m.NativeResearch));
const NativeTopic = page(() => import('./topic/TopicPage').then((m) => m.NativeTopic));
const NativeToken = page(() => import('./token/TokenPage').then((m) => m.NativeToken));
const FinItemPage = page(() => import('./finance/ItemPage').then((m) => m.FinItemPage));
const FinOverview = page(() => import('./finance/Overview').then((m) => m.FinOverview));
const FinBudget = page(() => import('./finance/Budget').then((m) => m.FinBudget));
const NativeMine = page(() => import('./mine/MinePage').then((m) => m.NativeMine));
const NativeIterate = page(() => import('./iterate/IteratePage').then((m) => m.NativeIterate));
const NativeOutcome = page(() => import('./outcome/OutcomePage').then((m) => m.NativeOutcome));
const NativeFeedback = page(() => import('./feedback/FeedbackPage').then((m) => m.NativeFeedback));
const NativeAgent = page(() => import('./agent/AgentPage').then((m) => m.NativeAgent));
const NativeFinMeet = page(() => import('./finance/FinMeetPage').then((m) => m.NativeFinMeet));
const NativeMeetings = page(() => import('./meet/MeetingsPage').then((m) => m.NativeMeetings));
const NativeMeeting = page(() => import('./meet/MeetingPage').then((m) => m.NativeMeeting));
const NativeSettings = page(() => import('./admin/SettingsPage').then((m) => m.NativeSettings));
const NativePath = page(() => import('./path/PathPage').then((m) => m.NativePath));
const NativeThesis = page(() => import('./apply/ThesisPage').then((m) => m.NativeThesis));
const NativeApply = page(() => import('./apply/ApplyPage').then((m) => m.NativeApply));
const NativePaper = page(() => import('./paper/PaperPage').then((m) => m.NativePaper));
const NativePromotion = page(() => import('./promotion/PromotionPage').then((m) => m.NativePromotion));
const NativeGuide = page(() => import('../guide').then((m) => m.GuidePage));
const NativeMembers = page(() => import('../members').then((m) => m.MembersPage));
const NativeMotion = page(() => import('../motion').then((m) => m.MotionPage));
const NativeYearReport = page(() => import('./year/YearReport').then((m) => m.NativeYearReport));
// 组件在 native 以外、已改用部件的几页
const LivePage = page(() => import('../live').then((m) => m.LivePage));
const RehearsalPage = page(() => import('../live').then((m) => m.RehearsalPage));
const SnapshotPage = page(() => import('../objects').then((m) => m.SnapshotPage));
const QueryPage = page(() => import('../objects').then((m) => m.QueryPage));
const AssessmentPage = page(() => import('../objects').then((m) => m.AssessmentPage));
const GroupPages = page(() => import('../overview').then((m) => m.GroupPages));
const SystemOverview = page(() => import('../overview').then((m) => m.SystemOverview));
const TrackPage = page(() => import('../pages/Petty').then((m) => m.TrackPage));
const ParallelReportPage = page(() => import('../pages/ParallelReport').then((m) => m.ParallelReportPage));
// 部件一览：只在开发时有，正式构建里这一行是空的
const Gallery = import.meta.env.DEV ? page(() => import('./Gallery').then((m) => m.Gallery)) : null;
const FIN_ITEMS: Item[] = ['requests', 'resource', 'funds', 'staff'];

// 首屏：等本人信息的工夫先把这一页的代码装好。到时不再经过「加载中」（React 从占位换到内容至少要等 0.3 秒）
const FIRST: Record<string, { preload: () => void }> = { 's-finance': FinOverview, 'budget-year': FinBudget, finmeet: NativeFinMeet, topic: NativeTopic };
export function preloadFirst(path: string) {
  const [, top, id] = path.split('?')[0].split('/');
  const tab = finTab(path);   // 单据、库、项目、工资：外框和地址上的那一栏
  if (tab) { FinItemPage.preload(); tab.preload(); return; }
  (top === 'people' ? (id ? NativePerson : NativePeople) : top === 'recruit' ? (id ? NativeCandidate : NativeRecruit) : Object.hasOwn(FIRST, top) ? FIRST[top] : null)?.preload();
}

// 已改写成原生页面的地址（列在这里，供测试和说明）
export const NATIVE_PAGES = ['/', '/meetings', '/meeting/<排期>', '/unit/<编号>', '/account', '/tasks', '/tasks/<任务>', '/requests', '/requests/petty', '/requests/ask', '/req/<申请>', '/petty/<备用金>',
  '/research', '/research/all', '/research/apply', '/s-center', '/s-research', '/s-people', '/topic/<课题>', '/token', '/decide', '/people', '/people/<人>/<段>', '/recruit', '/recruit/<申请人>/<段>', '/seminar/<组>',
  '/s-finance', '/budget-year', '/requests/school', '/funds', '/funds/<项目>', '/funds/cards', '/funds/cards/<卡>', '/funds/ledger', '/funds/settle', '/card/<卡>', '/fund/<项目>', '/res/<资源>', '/resource', '/resource/pool', '/resource/stock', '/resource/cluster', '/resource/api', '/staff', '/staff/salary', '/salary', '/iterate', '/outcome', '/agent', '/path', '/apply', '/thesis-overview', '/paper-post', '/promotion', '/feedback', '/finmeet', '/admin', '/admin/params', '/admin/people', '/admin/recruit', '/admin/audit'] as const;

// 没有权限（或不存在）的地址：只说一句，给回首页的链接（验收 12-16 A5）
export const NoAccess = () => <Empty action={<Button href="#/">{t('回首页')}</Button>}>{t('没有权限查看此页。')}</Empty>;

export function nativePage(route: string, shell: ShellState): ReactNode {
  const { me, inTopic, hrNav } = shell;
  if (Gallery && route.split('?')[0] === '/ui-gallery') return <Gallery />;
  const yr = yearRoute(route);   // 年终报告：没有自己那一份的、没开放的，页面里只说一句
  if (yr) return <NativeYearReport year={yr.year} />;
  const r = routeInfo(route, shell);
  if (r.motionId) return <NativeMotion me={me} id={r.motionId} />;
  if (r.liveId) return <LivePage id={r.liveId} me={me} set={route.endsWith('?set=1')} />;
  if (r.rehearseId) return <RehearsalPage id={r.rehearseId} />;
  if (r.snapId) return <SnapshotPage id={r.snapId} pitch={new URLSearchParams(route.split('?')[1] ?? '').get('p') ?? undefined} />;
  if (r.queryId) return <QueryPage id={r.queryId} />;
  if (r.asmId) return <AssessmentPage id={r.asmId} />;
  if (r.meetId) return <NativeMeeting key={r.meetId} me={me} id={r.meetId} />;
  if (r.current === '/meetings' && r.seg === 'meetings') return <NativeMeetings me={me} />;
  if (r.semCode) return <NativeSeminar code={r.semCode} />;
  // 单据、备用金、资源、经费卡、项目的旧地址：同一项里的那一页
  const fin = (item: 'requests' | 'resource' | 'funds', tab: string, arg: string) => <FinItemPage me={me} inTopic={inTopic} item={item} tab={tab} arg={arg} />;
  if (r.reqId) return fin('requests', '', r.reqId);
  if (r.resId) return fin('resource', 'stock', r.resId);
  if (r.cardId) return fin('funds', 'cards', r.cardId);
  if (r.fundId) return fin('funds', '', r.fundId);
  if (r.current === '/budget-year') return <FinBudget me={me} year={r.byR?.[1] ?? ''} step={r.byR?.[2] ?? ''} query={r.byR?.[3] ?? ''} />;
  if (r.topicR) return <NativeTopic me={me} id={r.topicR.id} tab={r.topicR.tab} start={r.topicR.year} />;
  if (r.current === '/finmeet') return <NativeFinMeet me={me} id={r.arg.split('?')[0]} />;
  if (r.pettyId) return fin('requests', 'petty', r.pettyId);
  if (r.itemR?.item === 'tasks' && r.current === '/tasks') return <NativeTasks me={me} inTopic={inTopic} tab={r.itemR.tab} arg={r.itemR.arg} />;
  if (r.current === '/feedback') return <NativeFeedback me={me} route={route} />;
  if (r.itemR && r.current === `/${r.itemR.item}` && FIN_ITEMS.includes(r.itemR.item)) return <FinItemPage me={me} inTopic={inTopic} {...r.itemR} />;
  if (r.itemR?.item === 'admin' && r.current === '/admin') return <NativeSettings me={me} inTopic={inTopic} tab={r.itemR.tab} arg={r.itemR.arg} />;
  if (r.current === '/research') return <NativeResearch me={me} {...(researchRoute(route) ?? { tab: 'mine' as const, arg: '' })} query={route.split('?')[1] ?? ''} />;
  if (r.pplR) {
    const { page, id, tab, query } = r.pplR;
    if (page === 'people') return id ? <NativePerson key={id} me={me} id={id} pane={isPersonPane(tab) ? tab : ''} /> : <NativePeople me={me} query={query} />;
    if (id && !['calendar', 'check', 'mine'].includes(id)) return <NativeCandidate key={id} me={me} hrNav={hrNav} id={id} pane={isCandPane(tab) ? tab : ''} />;
    return <NativeRecruit me={me} hrNav={hrNav} view={id as '' | 'calendar' | 'check' | 'mine'} query={query} />;
  }
  if (r.current === '/decide') return <NativeDecide me={me} arg={route.split('?')[0].replace(/^\/decide\/?/, '')} />;
  if (r.current === '/token') return <NativeToken me={me} route={route} />;
  if (r.current === '/s-center') return <CenterHome me={me} />;
  if (r.current === '/s-research') return <ResearchHome me={me} />;
  if (r.current === '/s-people') return <PeopleHome me={me} />;
  if (r.current === '/s-finance') return <FinOverview me={me} />;
  if (r.current === '/iterate') return <NativeIterate me={me} route={route} />;
  if (r.current === '/outcome') return <NativeOutcome me={me} route={route} />;
  if (r.current === '/agent') return <NativeAgent me={me} route={route} />;
  if (r.current === '/path') return <NativePath me={me} route={route} />;
  if (r.current === '/salary') return <NativeMine me={me} tab="salary" />;
  if (r.current === '/thesis-overview') return <NativeThesis />;
  if (r.current === '/apply') return <NativeApply me={me} />;
  if (r.current === '/paper-post') return <NativePaper me={me} route={route} />;
  if (r.current === '/guide') return <NativeGuide />;
  if (r.current === '/members') return <NativeMembers me={me} />;
  // 系统总览的页尾列本组的页
  if (r.current === '/s-system') return <><SystemOverview me={me} />{r.home && <GroupPages group={r.home} />}</>;
  if (r.current === '/track') return <TrackPage me={me} />;
  if (r.current === '/parallel-report') return <ParallelReportPage me={me} />;
  if (r.current === '/promotion') return <NativePromotion me={me} route={route} />;
  return <NoAccess />;
}
