// 原生页面（shadcn/ui）的选页：地址对上已改写的页面就用原生页面，否则返回 null，由兜底路由按原来的规则放旧页面（main.tsx LegacyPage，在 Legacy 容器里）。
// 地址规则、权限与改版前相同（main.tsx routeInfo、nav.ts）
import type { ReactNode } from 'react';
import type { ShellState } from '../main';
import { routeInfo } from '../main';
import { researchRoute } from '../nav';
import { NativeTasks } from './tasks/TasksPage';
import { NativePeople } from './people/PeoplePage';
import { NativePerson, isPersonPane } from './people/PersonPage';
import { NativeRecruit } from './people/RecruitPage';
import { NativeCandidate, isCandPane } from './people/CandidatePage';
import { NativeDecide } from './decide/DecidePage';
import { NativeSeminar } from './seminar/SeminarPage';
import { NativeResearch } from './research/ResearchPage';
import { NativeTopic } from './topic/TopicPage';
import { NativeToken } from './token/TokenPage';
import { FIN_ITEMS, FinItemPage } from './finance/ItemPage';
import { FinOverview } from './finance/Overview';
import { FinBudget } from './finance/Budget';
import { NativeMine } from './mine/MinePage';
import { NativeIterate } from './iterate/IteratePage';
import { NativeOutcome } from './outcome/OutcomePage';
import { NativeFeedback } from './feedback/FeedbackPage';
import { NativeAgent } from './agent/AgentPage';
import { NativeFinMeet } from './finance/FinMeetPage';
import { NativeSettings } from './admin/SettingsPage';
import { NativePath } from './path/PathPage';
import { NativeThesis } from './apply/ThesisPage';
import { NativeApply } from './apply/ApplyPage';
import { NativePaper } from './paper/PaperPage';
import { NativePromotion } from './promotion/PromotionPage';

// 已改写成原生页面的地址（列在这里，供测试和说明）
export const NATIVE_PAGES = ['/', '/unit/<编号>', '/account', '/tasks', '/tasks/<任务>', '/requests', '/requests/petty', '/requests/ask', '/req/<申请>', '/petty/<备用金>',
  '/research', '/topic/<课题>', '/token', '/decide', '/people', '/people/<人>/<段>', '/recruit', '/recruit/<申请人>/<段>', '/seminar/<组>',
  '/s-finance', '/budget-year', '/requests/school', '/funds', '/funds/<项目>', '/funds/cards', '/funds/cards/<卡>', '/funds/ledger', '/funds/settle', '/card/<卡>', '/fund/<项目>', '/res/<资源>', '/resource', '/resource/pool', '/resource/stock', '/resource/cluster', '/resource/api', '/staff', '/staff/salary', '/salary', '/iterate', '/outcome', '/agent', '/path', '/apply', '/thesis-overview', '/paper-post', '/promotion', '/feedback', '/finmeet', '/admin', '/admin/params', '/admin/people', '/admin/recruit', '/admin/audit'] as const;

export function nativePage(route: string, shell: ShellState): ReactNode | null {
  const { me, inTopic, hrNav } = shell;
  const r = routeInfo(route, shell);
  if (r.liveId || r.motionId || r.snapId || r.queryId || r.asmId) return null;
  if (r.semCode) return <NativeSeminar code={r.semCode} />;
  // 单据、备用金、资源、经费卡、项目的旧地址：同一项里的那一页
  const fin = (item: 'requests' | 'resource' | 'funds', tab: string, arg: string) => <FinItemPage me={me} inTopic={inTopic} item={item} tab={tab} arg={arg} />;
  if (r.reqId) return fin('requests', '', r.reqId);
  if (r.resId) return fin('resource', 'stock', r.resId);
  if (r.cardId) return fin('funds', 'cards', r.cardId);
  if (r.fundId) return fin('funds', '', r.fundId);
  if (r.current === '/budget-year') return <FinBudget me={me} year={r.byR?.[1] ?? ''} step={r.byR?.[2] ?? ''} query={r.byR?.[3] ?? ''} />;
  if (r.topicR) return <NativeTopic me={me} id={r.topicR.id} tab={r.topicR.tab} start={r.topicR.year} />;
  if (r.unitR) return null;
  if (r.current === '/finmeet') return <NativeFinMeet me={me} id={r.arg.split('?')[0]} />;
  if (r.pettyId) return fin('requests', 'petty', r.pettyId);
  if (r.itemR?.item === 'tasks' && r.current === '/tasks') return <NativeTasks me={me} inTopic={inTopic} tab={r.itemR.tab} arg={r.itemR.arg} />;
  if (r.current === '/feedback') return <NativeFeedback me={me} route={route} />;
  if (r.itemR && r.current === `/${r.itemR.item}` && FIN_ITEMS.includes(r.itemR.item)) return <FinItemPage me={me} inTopic={inTopic} {...r.itemR} />;
  if (r.itemR?.item === 'admin' && r.current === '/admin') return <NativeSettings me={me} inTopic={inTopic} tab={r.itemR.tab} arg={r.itemR.arg} />;
  if (r.current === '/research') return <NativeResearch me={me} {...(researchRoute(route) ?? { tab: 'dir', arg: '' })} />;
  if (r.pplR) {
    const { page, id, tab, query } = r.pplR;
    if (page === 'people') return id ? <NativePerson key={id} me={me} id={id} pane={isPersonPane(tab) ? tab : ''} /> : <NativePeople me={me} query={query} />;
    if (id && !['calendar', 'check', 'mine'].includes(id)) return <NativeCandidate key={id} me={me} hrNav={hrNav} id={id} pane={isCandPane(tab) ? tab : ''} />;
    return <NativeRecruit me={me} hrNav={hrNav} view={id as '' | 'calendar' | 'check' | 'mine'} query={query} />;
  }
  if (r.current === '/decide') return <NativeDecide me={me} arg={route.split('?')[0].replace(/^\/decide\/?/, '')} />;
  if (r.current === '/token') return <NativeToken me={me} route={route} />;
  if (r.current === '/s-finance') return <FinOverview me={me} />;
  if (r.current === '/iterate') return <NativeIterate me={me} route={route} />;
  if (r.current === '/outcome') return <NativeOutcome me={me} route={route} />;
  if (r.current === '/agent') return <NativeAgent me={me} route={route} />;
  if (r.current === '/path') return <NativePath me={me} route={route} />;
  if (r.current === '/salary') return <NativeMine me={me} tab="salary" />;
  if (r.current === '/thesis-overview') return <NativeThesis />;
  if (r.current === '/apply') return <NativeApply me={me} />;
  if (r.current === '/paper-post') return <NativePaper me={me} route={route} />;
  if (r.current === '/promotion') return <NativePromotion me={me} route={route} />;
  return null;
}
