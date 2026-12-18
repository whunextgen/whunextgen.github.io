import { MyHome, TabBar } from './pages/MyHome';
import {Profile} from './pages/hr/Profile';
import {PersonalForm} from './pages/hr/PersonalForm';
import { Collection } from './pages/hr/Collection';
import { HrSummary } from './pages/hr/Summary';
import { Component, StrictMode, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, logout, markPresence, rpc, view, type Me, type Project, type ProjectTag } from './api';
import { ActionDialog, ROLE, can, today } from './ui';
import { Funds } from './pages/Funds';
import { RequestPage } from './pages/Request';
import { ResourceOne } from './pages/ResourceOne';
import { Home } from './pages/Home';
import { AccountPage } from './pages/MyAccount';
import { CardPage } from './pages/Card';
import { SalaryPage } from './pages/Salary';
import { PettyPage, TrackPage } from './pages/Petty';
import { MilestonesPage, ResearchDir, ResearchSummary } from './pages/Research';
import { ApplyPage } from './pages/Apply';
import { Agent } from './pages/Agent';
import { TokenSystem } from './token';
import { PaletteTrialBar } from './pages/Palette';
import { PromotionPage } from './pages/Promotion';
import { PaperPostPage } from './pages/PaperPost';
import { ParallelReportPage } from './pages/ParallelReport';
import { ThesisOverviewPage } from './thesisOverview';
import { applySitePalette, restorePalette } from './palettes';
import { People } from './pages/People';
import { PathPage } from './path';
import { IteratePage } from './iterate';
import { AssessmentPage, CoursesPage, QueryPage, SeminarPage, SnapshotPage } from './objects';
import { LivePage } from './live';
import { CouncilPage, MotionPage } from './council';
import { FinMeetPage } from './finmeet';
import { GuidePage } from './guide';
import { FeedbackButton } from './feedback';
import { MembersPage } from './members';
import { BudgetYearPage } from './pages/BudgetYear';
import { TopicPage } from './pages/Project';
import { UnitMine, UnitPage } from './pages/Unit';
import { Tasks } from './pages/Tasks';
import { ItemPage, HrItemPage } from './merged';
import { CenterOverview, GroupPages, SystemOverview } from './overview';
import { budgetRoute, hrRoute, itemRoute, navGroups, navSees, navSide, researchRoute, topicRoute, wageRoute, type NavGroup } from './nav';
import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import './styles.css';
import { LangSwitch, t, tn } from './i18n';

declare const __APP_VERSION__: string;

const useRoute = () => {
  const [hash, setHash] = useState(location.hash.slice(1) || '/');
  useEffect(() => {
    const on = () => { setHash(location.hash.slice(1) || '/'); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return hash;
};

// 标志：甲骨文「正」，上为囗（城邑），下为止（脚）
const Mark = () => (
  <svg viewBox="0 0 160 160" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round">
    <rect x="55" y="28" width="50" height="36" rx="3" /><path d="M48 82C46 108 58 124 80 128" /><path d="M80 80V128" /><path d="M112 82C114 104 102 122 80 128" /><path d="M80 128C96 132 110 131 122 124" />
  </svg>
);

// 登录后回到原来要打开的页面
const loginHref = () => `/auth/feishu/login?to=${encodeURIComponent(location.hash.slice(1) || '/')}`;
// 在飞书客户端里打开的，不停在登录页，直接走授权（飞书对本单位应用不再询问）。一分钟内试过一次就不再自动跳，避免来回跳转
const autoLogin = () => {
  if (!/Lark|Feishu/i.test(navigator.userAgent)) return false;
  try {
    if (sessionStorage.getItem('fp_out')) return false;
    const last = Number(sessionStorage.getItem('fp_auto') ?? 0);
    if (Date.now() - last < 60000) return false;
    sessionStorage.setItem('fp_auto', String(Date.now()));
  } catch { return false; }
  return true;
};

function Login({ reason }: { reason?: string }) {
  const [auto] = useState(() => !reason && autoLogin());
  useEffect(() => { if (auto) location.replace(loginHref()); }, [auto]);
  if (auto) return <p className="empty">{t('正在登录…')}</p>;
  return (
    <div className="login">
      <div className="login-in">
        <span className="eyebrow">{t('CLAIN 中心')}</span>
        <h1>{t('正则')}</h1>
        <p>{t('按课题和研究单元编制年度预算，按当年经费卡执行，按学校入账决算。请使用中心飞书账号登录。')}</p>
        {reason && <div className="msg bad" role="alert">{reason}</div>}
        <a className="btn" href={loginHref()}>{t('飞书登录 →')}</a> <LangSwitch />
      </div>
      <div className="login-word" aria-hidden="true">{tn('预算{0}{1}决算', { 0: <i>{t('与')}</i>, 1: <br /> })}</div>
    </div>
  );
}

// 一个页面出错只影响这个页面，导航还在，可以去别的页面
class PageGuard extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <section className="card">
        <h3>{t('页面加载异常')}</h3>
        <p className="hint">{t('其他页面不受影响。可重新加载后重试；仍无法恢复的，请将以下信息发送管理员。')}</p>
        <p className="sub2" style={{ wordBreak: 'break-all' }}>{this.state.err.message}</p>
        <button onClick={() => location.reload()}>{t('重新加载')}</button>
      </section>
    );
  }
}

// 旧地址 → 新地址（v1.18.4 研究目录与导航；第二轮整理边栏六组：中心总览、经费使用并入财务纵览；
// 第 3 步：课题页分标签，#/project/<课题>[/<年度>][#sec-<节>] 换到 #/topic/<课题>/<标签>/<年度>，各节归到所在的标签；#/project/<研究单元> 由课题页再换到研究单元主页；
// 第 4 步：研究三项；第 5 步：其余合并，见下）
export function movedRoute(route: string): string | null {
  const [path, query = ''] = route.split('?');
  const [, seg = '', arg = ''] = path.split('/');
  // 第 5 步其余合并：原来单独的页成了一项里的栏（#/<项>/<栏>），参数照带。#/petty/<备用金>、#/tasks/<任务> 是对象页，不换；
  // #/salary 要看权限（有工资权限的到「工资」一页，其他人是本人的工资条），见 nav.ts wageRoute。配色投票、中台征名已结束，到设置「投票结果」一栏只读看结果
  const q = query ? `?${query}` : '';
  // 人事一组（#253）：原来的 /hr/*、/recruit 换到新的一项里的栏（招录、入职、考核、离职），参数照带；
  // 任务里「办理此事项」的旧地址也走这里。#/hr/summary 仍是人事纵览，不跳
  const clean = path.replace(/\/$/, '');
  switch (clean) {
    // 原来的个人卡片（#/me）撤下（0620）：当日三项、本回合日历、代币都在首页任务面板，集群账号、每日卡片在「我的 › 账号」
    case '/me': return '/';
    case '/hr/talent': return `/hire${q}`;
    case '/hr/recruit': return `/hire/interview${q}`;
    case '/hr/calendar': return `/hire/calendar${q}`;
    case '/recruit': return `/hire/candidate${q}`;
    case '/hr/onboarding': return `/onboard${q}`;
    case '/hr/people': return `/assess${q}`;
    case '/hr/exit': return `/exit${q}`;
  }
  const tab = new Map([['petty', '/requests/petty'], ['ask', '/requests/ask'], ['cluster', '/resource/cluster'], ['api', '/resource/api'], ['pool', '/resource/pool'], ['stock', '/resource/stock'],
    ['cards', '/funds/cards'], ['ledger', '/funds/ledger'], ['settle', '/funds/settle'], ['procure', '/school/procure'], ['group-notice', '/tasks/notice'],
    ['rules', '/admin/rules'], ['history', '/admin/history'], ['palette', '/admin/polls'], ['naming', '/admin/polls'], ['routes', '/feedback/routes']]);
  if (tab.has(seg) && !(seg === 'petty' && arg)) return `${tab.get(seg)}${q}`;
  const pm = path.match(/^\/project\/([^/#]+)(?:\/(\d{4}))?\/?(?:#(?:sec-)?([a-z]+))?$/);
  if (pm) {
    const sec = pm[3] ?? '';
    const tab = /^(budget|coins|shift|cap)$/.test(sec) ? 'budget' : sec === 'spend' ? 'spend' : sec === 'papers' ? 'units' : /^(members|assets|api|resreq|gpu)$/.test(sec) ? 'people' : '';
    return `/topic/${pm[1]}${tab ? `/${tab}` : ''}${pm[2] ? `/${pm[2]}` : ''}`;
  }
  if (seg === 'projects') return /^[0-9a-f-]{36}$/.test(arg) ? `/research/apply/${arg}` : '/research';
  // 第 4 步研究三项：双选、研究单元申请换到研究目录的栏（#/apply 本身留给立项）；双周表换到本人研究单元主页的双周表
  // （#/unit/mine/biweekly，由页面按本人的研究单元再定）；里程碑与成果换到成果（#/outcome）
  if (seg === 'select') return '/research/select';
  if (seg === 'biweekly') return '/unit/mine/biweekly';
  if (seg === 'milestones') return `/outcome${query ? `?${query}` : ''}`;
  if (seg === 'apply' && arg) return arg === 'unit' ? '/research/apply' : `/research/apply/${arg}`;
  if (seg === 's-topic' || seg === 's-spend') return `/s-finance${query ? `?${query}` : ''}`;
  if (seg === 'center') return '/s-finance';
  return null;
}

function App() {
  const route=useRoute();
  return route.startsWith('/hr-personal/') ? <PersonalForm /> : route.startsWith('/hr-form/') ? <Collection /> : <PortalApp />;
}

function PortalApp() {
  const route = useRoute();
  const [me, setMe] = useState<Me | null | undefined>(undefined);   // undefined 加载中，null 未登录
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);   // 窄屏上的导航抽屉
  // 全站名称和配色（0542）：投票结果由中心负责人采用后写进设置，这里按设置显示
  const [siteName, setSiteName] = useState<string | null>(null);
  useEffect(() => { if (!me) return; view<{ name: string | null; palette: string | null }>('site_setting').then((r) => { setSiteName(r[0]?.name ?? null); applySitePalette(r[0]?.palette); }, () => {}); }, [me]);
  // 窄屏抽屉的键盘焦点（#123）：收起时导航不可聚焦；展开时背景不可聚焦、焦点进导航；收起后回到「菜单」按钮；Esc 收起
  const sbRef = useRef<HTMLElement>(null), bodyRef = useRef<HTMLDivElement>(null), menuRef = useRef<HTMLButtonElement>(null), wasOpen = useRef(false);
  const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia('(max-width:960px)').matches);
  useEffect(() => { const m = matchMedia('(max-width:960px)'); const f = () => setNarrow(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  useEffect(() => {
    if (sbRef.current) sbRef.current.inert = narrow && !open;
    if (bodyRef.current) bodyRef.current.inert = narrow && open;
    if (narrow && open) sbRef.current?.querySelector<HTMLElement>('nav a, nav .sg-h')?.focus();
    else if (narrow && wasOpen.current) menuRef.current?.focus();
    wasOpen.current = open;
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    addEventListener('keydown', esc); return () => removeEventListener('keydown', esc);
  }, [narrow, open]);
  // 会议现场页按会议类别高亮侧栏（#78）：现场页读到会议后发出 live-kind 事件
  const [liveKind, setLiveKind] = useState<string | null>(null);
  useEffect(() => { const f = (e: Event) => setLiveKind(String((e as CustomEvent).detail ?? '')); window.addEventListener('live-kind', f); return () => window.removeEventListener('live-kind', f); }, []);
  useEffect(() => setOpen(false), [route]);
  useEffect(() => {
    view<Me>('me').then((rows) => {const user=rows[0]??null;setMe(user);if(user&&(!location.hash||location.hash==='#/'||location.hash==='#'))view<Record<string,any>>('hr_onboarding').then(items=>{const own=items.find(o=>o.user_id===user.id&&o.stage==='profile');if(own)location.hash='/onboard?case='+own.id;}).catch(()=>{});})
      .catch((e: ApiError) => { if (e.status !== 401) setError(e.message); setMe(null); });
  }, []);
  // 本人是否在已立项的课题或研究单元里（负责人或成员）：支出申请、备用金、资源申领的入口据此显示。待立项的不算
  const [inTopic, setInTopic] = useState(false);
  const [hrNav,setHrNav]=useState({manage:false,recruit:false,calendar:false,onboarding:false,personnel:false,exits:false});
  const [scholar, setScholar] = useState(false);   // 填写本人的谷歌学术主页
  // 群通知记录一栏按 can_notice 显示（#225-3）：照 hr_navigation 的做法，单独取一个小视图。
  // 0328：这两项只随登录身份变，登录后取一次即可，不再每次切换路由都重新取
  const [canNotice, setCanNotice] = useState(false);
  // 财务人事会议（0324）：只有参会人边栏上有这一项
  const [finmeet, setFinmeet] = useState(false);
  const uid = me?.id;
  // 登录即签到（0619）：当天第一次打开正则记一条在线标记，结果给首页顶上的提示；当天再打开不再调（见 api.ts markPresence）
  useEffect(() => { if (uid) markPresence(uid, today()).then((p) => window.dispatchEvent(new CustomEvent('fp-presence', { detail: p })), () => {}); }, [uid]);
  useEffect(() => {
    if (!uid) return;
    view<{ can_notice: boolean }>('promotion_navigation').then((rows) => setCanNotice(!!rows[0]?.can_notice)).catch(() => setCanNotice(false));
    view<{ member: boolean }>('finmeet_navigation').then((rows) => setFinmeet(!!rows[0]?.member)).catch(() => setFinmeet(false));
  }, [uid]);
  useEffect(() => {
    if (!uid) return;
    Promise.all([view<Project>('project'), view<ProjectTag>('project_tag')]).then(([ps, tags]) => {
      const waiting = new Set(tags.filter((tv) => tv.proposed).map((tv) => tv.id));
      setInTopic(ps.some((p) => p.active && !waiting.has(p.id) && (p.mine || p.member)));
    }).catch(() => setInTopic(false));
  }, [uid, route.startsWith('/topic/')]);
  // 本人信息和人事入口：切换页面、回到窗口时刷新，但一分钟内刷过的不再取（0612，减轻数据库负担：原来每切一次页面都取一遍）
  const meAt=useRef(0);
  useEffect(()=>{if(!uid)return;let active=true,version=0;
    const refresh=()=>{if(Date.now()-meAt.current<60000)return;meAt.current=Date.now();const request=++version;Promise.all([view<Me>('me'),view<typeof hrNav>('hr_navigation')]).then(([users,nav])=>{if(active&&request===version){setMe(users[0]??null);setHrNav(nav[0]??{manage:false,recruit:false,calendar:false,onboarding:false,personnel:false,exits:false});}}).catch((e:ApiError)=>{meAt.current=0;if(active&&request===version&&e.status===401)setMe(null);});};
    refresh();window.addEventListener('focus',refresh);return()=>{active=false;window.removeEventListener('focus',refresh);};
  },[uid,route]);
  // 旧地址（群通知、私信卡片、收藏里的）换成新地址，不留历史记录：课题管理 → 研究目录，其中 #/projects/<申请> 是研究单元申请定位，到研究目录「研究单元申请」一栏；双选、双周表、里程碑与成果见 movedRoute（第 4 步）；
  // 课题汇总、经费使用、中心总览 → 财务纵览（原课题汇总的投稿与评审在「研究 › 成果」）
  // 年度预算一页（第二轮整理第 2 步）：财务岗、中心负责人打开 #/plan、#/budget、#/caps、#/review、#/desk 时换到年度预算的对应一步；
  // 第 3 步收掉成员视图：其他人打开 #/plan、#/budget、#/review、#/caps 换到本人负责的课题页「预算」一栏，中心助理的 #/plan 换到年度预算第 03 步（见 nav.ts budgetRoute）；
  // 第 5 步其余合并：原来单独的页换到所在一项的栏（movedRoute），有工资权限的人打开 #/salary 换到「工资」一页的工资栏（nav.ts wageRoute）
  const moved = movedRoute(route) ?? (me ? budgetRoute(route, me) ?? wageRoute(route, me) : null);
  useEffect(() => { if (moved) location.replace(`#${moved}`); }, [moved]);
  if (me === undefined || moved) return <p className="empty">{t('加载中…')}</p>;
  const waiting = new URLSearchParams(location.search).has('wait');
  if (me === null) return <Login reason={waiting ? t('账号尚未启用：没有对应的人员档案，或者账号已停用。已通知人事岗，确认后即可登录。') : error} />;

  // 边栏六组和各页的可见性见 nav.ts
  const navMe = { ...me, can_notice: canNotice, finmeet };
  const { seesCards, canUse } = navSees(navMe, inTopic);
  const groups = navGroups(navMe, inTopic, hrNav);
  const side = navSide(navMe, inTopic);
  type Page = [string, string];

  const reqId = route.match(/^\/req\/([^/]+)$/)?.[1];
  const resId = route.match(/^\/res\/([^/]+)$/)?.[1];
  const cardId = seesCards ? route.match(/^\/card\/([0-9a-f-]{36})$/)?.[1] : undefined;
  const fundId = seesCards ? route.match(/^\/fund\/([^/]+)$/)?.[1] : undefined;
  // 课题页（#/topic/<课题>/<标签>/<年度>）；旧的 #/project/<课题> 由 movedRoute 换成这个地址
  const topicR = topicRoute(route);
  // 研究单元主页（#/unit/<编号>/<标签>）；旧的 #/project/<研究单元> 经课题页换成这个地址。
  // 编号写 mine 的（旧 #/biweekly 换来，通知卡片也用）由页面换成本人的研究单元：一个的直接进，多个的到研究目录「我参与的」
  const unitR = route.match(/^\/unit\/([0-9a-f-]{36}|mine)(?:\/([a-z]+))?$/);
  const snapId = route.match(/^\/snapshot\/([0-9a-f-]{36})$/)?.[1];
  const queryId = route.match(/^\/query\/([0-9a-f-]{36})$/)?.[1];
  const asmId = route.match(/^\/assessment\/([0-9a-f-]{36})$/)?.[1];
  const semCode = route.match(/^\/seminar\/(cog|med|fin|hum)$/)?.[1];
  const liveId = route.match(/^\/live\/([0-9a-f-]{36})$/)?.[1];
  // 年度预算：#/budget-year/<年度>/<步>?<参数>，年度和步都可省
  const byR = route.match(/^\/budget-year(?:\/(\d{4}))?(?:\/(0[1-8]|settings))?\/?(?:\?(.*))?$/);
  const motionId = route.match(/^\/motion\/([0-9a-f-]{36})$/)?.[1];
  const [, seg0 = '', arg = ''] = route.split('/');
  // 并成一项的页（第 5 步）：#/<项>[/<栏>][/<参数>]；#/petty/<备用金>、#/tasks/<任务> 是对象页，不在栏里
  const itemR = itemRoute(route);
  // 人事一组（#253）：#/<项>[/<栏>]（招录、入职、考核、离职），旧的 #/hr/*、#/recruit 由 movedRoute 换成这里
  const hrR = hrRoute(route);
  const pettyId = seg0 === 'petty' && arg ? arg : undefined;
  const taskId = itemR?.item === 'tasks' && !itemR.tab && itemR.arg ? itemR.arg : undefined;
  const seg = seg0.startsWith('budget-year?') ? 'budget-year' : seg0;   // #/budget-year?from=… 不带年度时参数紧跟在后面
  const allowed = new Set([...groups.flatMap((g): Page[] => [[g.home, g.title], ...g.pages, ...g.more]), ...side].map(([to]) => to));
  const LIVE_NAV: Record<string, string> = { council: '/council', finance: '/finmeet', seminar: '/iterate', training: '/courses', lecture: '/', other: '/' };
  const current = route.startsWith('/profile/') ? '/profile' : hrR ? `/${hrR.item}` : route.startsWith('/hr/') && allowed.has(route.split('?')[0]) ? route.split('?')[0] : motionId ? '/council' : liveId ? (LIVE_NAV[liveKind ?? ''] ?? '/iterate') : snapId || queryId || semCode ? '/iterate' : asmId ? '/path' : reqId || pettyId ? '/requests' : resId ? '/s-res' : cardId || fundId ? '/funds' : topicR || unitR ? '/research' : allowed.has(`/${seg}`) ? `/${seg}` : '/';
  const inGroup = (g: NavGroup) => g.home === current || [...g.pages, ...g.more].some(([to]) => to === current);
  const group = groups.find(inGroup);
  const page = liveId ? <LivePage id={liveId} me={me} />
    : motionId ? <MotionPage id={motionId} me={me} />
    : snapId ? <SnapshotPage id={snapId} />
    : queryId ? <QueryPage id={queryId} />
    : asmId ? <AssessmentPage id={asmId} />
    : semCode ? <SeminarPage code={semCode} />
    : reqId ? <RequestPage me={me} id={reqId} />
    : resId ? <ResourceOne me={me} id={resId} />
    : cardId ? <CardPage me={me} id={cardId} />
    : fundId ? <Funds me={me} only={fundId} />
    : topicR ? <TopicPage me={me} id={topicR.id} tab={topicR.tab} start={topicR.year} />
    : unitR ? unitR[1] === 'mine' ? <UnitMine me={me} tab={unitR[2] ?? ''} /> : <UnitPage me={me} id={unitR[1]} tab={unitR[2] ?? 'now'} />
    : current === '/profile' ? <Profile key={route} me={me} id={arg.split('?')[0]} />
    : current === '/hr/summary' ? <HrSummary me={me} />
    : hrR ? <HrItemPage me={me} hr={hrNav} {...hrR} />
    : current === '/budget-year' ? <BudgetYearPage me={me} year={byR?.[1] ?? ''} step={byR?.[2] ?? ''} query={byR?.[3] ?? ''} />
    : pettyId ? <PettyPage me={me} only={pettyId} />
    : taskId ? <Tasks me={me} only={taskId} />
    : itemR && current === `/${itemR.item}` ? <ItemPage me={me} inTopic={inTopic} {...itemR} />
    : current === '/promotion' ? <PromotionPage me={me} />
    : current === '/paper-post' ? <PaperPostPage me={me} seq={arg || undefined} />
    : current === '/parallel-report' ? <ParallelReportPage me={me} />
    : current === '/thesis-overview' ? <ThesisOverviewPage />
    : current === '/research' ? <ResearchDir me={me} {...(researchRoute(route) ?? { tab: 'dir', arg: '' })} />
    : current === '/s-research' ? <ResearchSummary me={me} />
    : current === '/outcome' ? <MilestonesPage me={me} />
    : current === '/apply' ? <ApplyPage me={me} />
    : current === '/people' ? <People me={me} />
    : current === '/path' ? <PathPage me={me} start={arg || undefined} />
    : current === '/iterate' ? <IteratePage me={me} />
    : current === '/council' ? <CouncilPage me={me} />
    : current === '/finmeet' ? <FinMeetPage me={me} />
    : current === '/guide' ? <GuidePage />
    : current === '/members' ? <MembersPage me={me} />
    : current === '/courses' ? <CoursesPage me={me} />
    : current === '/agent' ? <Agent me={me} />
    : current === '/token' ? <TokenSystem me={me} />
    : current === '/s-finance' ? <Home me={me} view="finance" canUse={canUse} />
    : current === '/s-center' ? <CenterOverview me={me} />
    : current === '/s-system' ? <SystemOverview me={me} />
    : current === '/s-fund' ? <Home me={me} view="fund" />
    : current === '/s-res' ? <Home me={me} view="res" />
    : current === '/salary' ? <SalaryPage me={me} />
    : current === '/track' ? <TrackPage me={me} />
    : current === '/account' ? <AccountPage me={me} />
    : <MyHome me={me} canUse={canUse} />;
  const link = ([to, label]: Page) => <a key={to} href={`#${to}`} className={current === to ? 'on' : ''} aria-current={current === to ? 'page' : undefined}>{label}</a>;
  const title = current === '/profile' ? t('信息收集') : [...groups.flatMap((g): Page[] => [...g.pages, ...g.more, [g.home, g.title]]), ...side].find(([to]) => to === current)?.[1] ?? t('首页');
  // 纵览页（组标题进的页）在页尾列出本组全部页的入口，按权限显示
  // 首页（任务面板）不另列「我的」一组的页：边栏上都有
  const home = current === '/' ? undefined : groups.find((g) => g.home === current);
  return (
    <div className={`shell${open ? ' nav-open' : ''}`}>
      <aside className="sb" ref={sbRef}>
        <a className="brand" href="#/"><i aria-hidden="true"><Mark /></i><span><b>{siteName && siteName !== '正则' ? siteName : t('正则')}</b><span>{t('CLAIN 中台')}</span></span></a>
        <nav aria-label={t('导航')}>
          {groups.map((g) => (
            <div className={`sg${inGroup(g) ? ' cur' : ''}`} key={g.key}>
              <a className={`sg-h${g.home === current ? ' on' : ''}`} href={`#${g.home}`} aria-current={g.home === current ? 'page' : undefined}><b>{g.label}</b><i>{t('纵览')}</i></a>
              {g.note && <div className="sg-n">{g.note}</div>}
              {g.pages.map(link)}
            </div>
          ))}
        </nav>
        <div className="who">
          {me.avatar_url && <img className="avatar" src={me.avatar_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
          <span><b>{me.name}</b><span>{me.rank_label ?? ROLE[me.role]}</span></span>
          <button className="ghost sm" onClick={() => setScholar(true)} title={me.scholar_url ?? t('填写本人的谷歌学术主页')}>{t('学术主页')}</button>
          <button className="ghost sm" onClick={() => {location.hash='/profile/self';}} title={t('补充本人资料并同步人员档案')}>{t('信息收集')}</button>
          <button className="ghost sm" onClick={() => logout().finally(() => location.reload())}>{t('退出')}</button>
        </div>
        <div className="ver">{t('正则 v')}{__APP_VERSION__}</div>
        {scholar && <ActionDialog title={t('谷歌学术主页')} submitLabel={t('保存')}
          hint={t('填写本人谷歌学术个人主页的链接，课题列表和成员名单里随姓名显示。参与双选的博士须填写。留空即清除。')}
          fields={[{ name: 'url', label: t('链接，形如 https://scholar.google.com/citations?user=…'), value: me.scholar_url ?? '', required: false }]}
          onSubmit={(v) => rpc('set_scholar_url', { url: v.url }).then(() => setMe({ ...me, scholar_url: v.url.trim() || null }))}
          onClose={() => setScholar(false)} />}
      </aside>
      <div className="scrim" onClick={() => setOpen(false)} />
      <div className="body" ref={bodyRef}>
        <PaletteTrialBar />
        <header className="tb">
          <button ref={menuRef} className="ghost sm menu" aria-expanded={open} onClick={() => setOpen(!open)}>{t('菜单')}</button>
          <div className="bc">{group && <>{group.label}<i>/</i></>}<b>{title}</b></div>
          <span>{today()}</span><LangSwitch />
        </header>
        <main key={route}><PageGuard key={route}>{page}{home && <GroupPages group={home} />}</PageGuard></main>
        <FeedbackButton me={me} title={title} />
        {/* 窄屏底部五个入口（0619 任务面板）：面板、任务、提交、单元、我的 */}
        <TabBar current={current} route={route} canUse={canUse} />
        <footer className="ft"><span>{t('项目 · 经费卡 · 课题 · 研究单元')}</span><span>{t('决算数以学校正式入账为准')}</span></footer>
      </div>
    </div>
  );
}

// 试用中的配色（配色投票）在渲染前恢复，避免先闪一下现行配色
restorePalette();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
