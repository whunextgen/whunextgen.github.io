// 原生页面（shadcn/ui）的选页：地址对上已改写的页面就用原生页面，否则返回 null，由兜底路由按原来的规则放旧页面（main.tsx LegacyPage，在 Legacy 容器里）。
// 地址规则、权限与改版前相同（main.tsx routeInfo、nav.ts）
import type { ReactNode } from 'react';
import type { ShellState } from '../main';
import { routeInfo } from '../main';
import { researchRoute } from '../nav';
import { NativeItemPage } from './ItemPage';
import { NativeTasks } from './tasks/TasksPage';
import { NativeDecide } from './decide/DecidePage';
import { NativeSeminar } from './seminar/SeminarPage';
import { NativeResearch } from './research/ResearchPage';
import { NativeTopic } from './topic/TopicPage';
import { NativeToken } from './token/TokenPage';
import { FIN_ITEMS, FinItemPage } from './finance/ItemPage';
import { FinOverview } from './finance/Overview';
import { FinBudget } from './finance/Budget';
import { FinPayslip } from './finance/Salary';
import { NativeIterate } from './iterate/IteratePage';
import { NativeOutcome } from './outcome/OutcomePage';
import { NativeAgent } from './agent/AgentPage';
import { NativePeople } from './people/PeoplePage';
import { NativeHr } from './hr/HrPage';
import { NativeSummary } from './hr/SummaryPage';
import { NativeFinMeet } from './hr/FinMeetPage';
import { NativeSettings } from './admin/SettingsPage';
import { NativePath } from './path/PathPage';
import { NativeApply } from './apply/ApplyPage';
import { NativePaper } from './paper/PaperPage';
import { NativePromotion } from './promotion/PromotionPage';

// 已改写成原生页面的地址（列在这里，供测试和说明）
export const NATIVE_PAGES = ['/', '/unit/<编号>', '/account', '/tasks', '/tasks/<任务>', '/requests', '/requests/petty', '/requests/ask', '/req/<申请>', '/petty/<备用金>',
  '/research', '/topic/<课题>', '/token', '/decide', '/seminar/<组>',
  '/s-finance', '/budget-year', '/requests/school', '/funds', '/funds/<项目>', '/funds/cards', '/funds/cards/<卡>', '/funds/ledger', '/funds/settle', '/card/<卡>', '/fund/<项目>', '/res/<资源>', '/resource', '/resource/pool', '/resource/stock', '/resource/cluster', '/resource/api', '/staff', '/staff/salary', '/salary', '/iterate', '/outcome', '/agent', '/path', '/apply', '/paper-post', '/promotion', '/people', '/hire', '/onboard', '/assess', '/exit', '/hr/summary', '/finmeet', '/finmeet/<会>', '/admin'] as const;

export function nativePage(route: string, shell: ShellState): ReactNode | null {
  const { me, inTopic } = shell;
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
  if (r.unitR || r.current === '/profile') return null;
  if (r.current === '/hr/summary') return <NativeSummary me={me} />;
  if (r.current === '/finmeet') return <NativeFinMeet me={me} id={r.arg.split('?')[0]} />;
  if (r.pettyId) return fin('requests', 'petty', r.pettyId);
  if (r.taskId) return <NativeTasks me={me} only={r.taskId} />;
  if (r.itemR && r.current === `/${r.itemR.item}` && FIN_ITEMS.includes(r.itemR.item)) return <FinItemPage me={me} inTopic={inTopic} {...r.itemR} />;
  if (r.itemR?.item === 'admin' && r.current === '/admin') return <NativeSettings me={me} inTopic={inTopic} tab={r.itemR.tab} arg={r.itemR.arg} />;
  if (r.itemR && r.current === `/${r.itemR.item}`) return <NativeItemPage me={me} inTopic={inTopic} {...r.itemR} />;
  if (r.current === '/research') return <NativeResearch me={me} {...(researchRoute(route) ?? { tab: 'dir', arg: '' })} />;
  if (r.current === '/decide') return <NativeDecide key={r.arg} me={me} arg={r.arg} />;
  if (r.current === '/token') return <NativeToken me={me} />;
  if (r.current === '/s-finance') return <FinOverview me={me} />;
  if (r.current === '/iterate') return <NativeIterate me={me} />;
  if (r.current === '/outcome') return <NativeOutcome me={me} route={route} />;
  if (r.current === '/agent') return <NativeAgent me={me} />;
  if (r.current === '/path') return <NativePath me={me} start={r.arg || undefined} />;
  if (r.current === '/salary') return <FinPayslip />;
  if (r.hrR) return <NativeHr me={me} hr={shell.hrNav} {...r.hrR} />;
  if (r.current === '/people') return <NativePeople me={me} />;
  if (r.current === '/apply') return <NativeApply me={me} />;
  if (r.current === '/paper-post') return <NativePaper me={me} seq={r.arg || undefined} />;
  if (r.current === '/promotion') return <NativePromotion me={me} />;
  return null;
}
