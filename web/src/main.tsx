import {Talent} from './pages/hr/Talent';
import {Profile} from './pages/hr/Profile';
import {PersonalForm} from './pages/hr/PersonalForm';
import {Onboarding} from './pages/hr/Onboarding';
import { Collection } from './pages/hr/Collection';
import { InterviewCalendar } from './pages/hr/InterviewCalendar';
import { Recruit } from './pages/hr/Recruit';
import { Personnel } from './pages/hr/Personnel';
import { Exit } from './pages/hr/Exit';
import { HrSummary } from './pages/hr/Summary';
import { Component, StrictMode, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, logout, rpc, view, type Me, type Project, type ProjectTag } from './api';
import { ActionDialog, ROLE, can, today } from './ui';
import { Overview } from './pages/Overview';
import { Funds } from './pages/Funds';
import { SyncPage } from './pages/Sync';
import { PlanPage } from './pages/Plan';
import { RequestPage } from './pages/Request';
import { ResourceOne } from './pages/ResourceOne';
import { Home } from './pages/Home';
import { History } from './pages/Legacy';
import { CardPage } from './pages/Card';
import { Requests } from './pages/Requests';
import { Rules } from './pages/Rules';
import { School } from './pages/School';
import { StaffPage } from './pages/Staff';
import { SalaryPage } from './pages/Salary';
import { RecruitPage } from './pages/Recruit';
import { Settle } from './pages/Settle';
import { Admin } from './pages/Admin';
import { Procure } from './pages/Procure';
import { PoolPage, ResourcePage, StockPage } from './pages/Resource';
import { ClusterPage } from './pages/Cluster';
import { ApiPage } from './pages/Api';
import { PettyPage, TrackPage } from './pages/Petty';
import { BudgetPage } from './pages/Budget';
import { MilestonesPage, ResearchDir, ResearchSummary } from './pages/Research';
import { ApplyPage } from './pages/Apply';
import { Agent } from './pages/Agent';
import { Naming } from './pages/Naming';
import { TokenSystem } from './token';
import { PalettePoll, PaletteTrialBar } from './pages/Palette';
import { FeedbackRoutePage } from './pages/FeedbackRoute';
import { PromotionPage } from './pages/Promotion';
import { GroupNoticePage } from './pages/GroupNotice';
import { PaperPostPage } from './pages/PaperPost';
import { ParallelReportPage } from './pages/ParallelReport';
import { restorePalette } from './palettes';
import { Biweekly } from './pages/Biweekly';
import { People } from './pages/People';
import { PathPage } from './path';
import { IteratePage } from './iterate';
import { AssessmentPage, CoursesPage, QueryPage, SeminarPage, SnapshotPage } from './objects';
import { LivePage } from './live';
import { CouncilPage, MotionPage } from './council';
import { SelectPage } from './select';
import { GuidePage } from './guide';
import { FeedbackButton, FeedbackPage } from './feedback';
import { MembersPage } from './members';
import { Desk } from './pages/Desk';
import { Review } from './pages/Review';
import { Ask } from './pages/Ask';
import { CapsPage } from './pages/Caps';
import { ProjectPage } from './pages/Project';
import { UnitPage } from './pages/Unit';
import { Tasks } from './pages/Tasks';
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

// 旧地址 → 新地址（v1.18.4 研究目录与导航）
export function movedRoute(route: string): string | null {
  const [path, query = ''] = route.split('?');
  const [, seg = '', arg = ''] = path.split('/');
  if (seg === 'projects') return /^[0-9a-f-]{36}$/.test(arg) ? `/apply/${arg}` : '/research';
  if (seg === 's-topic') return `/s-spend${query ? `?${query}` : ''}`;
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
    view<Me>('me').then((rows) => {const user=rows[0]??null;setMe(user);if(user&&(!location.hash||location.hash==='#/'||location.hash==='#'))view<Record<string,any>>('hr_onboarding').then(items=>{const own=items.find(o=>o.user_id===user.id&&o.stage==='profile');if(own)location.hash='/hr/onboarding?case='+own.id;}).catch(()=>{});})
      .catch((e: ApiError) => { if (e.status !== 401) setError(e.message); setMe(null); });
  }, []);
  // 本人是否在已立项的课题或研究单元里（负责人或成员）：支出申请、备用金、资源申领的入口据此显示。待立项的不算
  const [inTopic, setInTopic] = useState(false);
  const [hrNav,setHrNav]=useState({manage:false,recruit:false,calendar:false,onboarding:false,personnel:false,exits:false});
  const [scholar, setScholar] = useState(false);   // 填写本人的谷歌学术主页
  // 是不是组内宣传的在用审批人：群通知记录只给审批人和中心负责人看，导航据此显示。
  // promotion_setting 对非审批人取会失败，单独请求并 catch，不进主取数批，免得整页报错
  const [promoApprover, setPromoApprover] = useState(false);
  const uid = me?.id;
  useEffect(() => {
    if (!uid) return;
    Promise.all([view<Project>('project'), view<ProjectTag>('project_tag')]).then(([ps, tags]) => {
      const waiting = new Set(tags.filter((tv) => tv.proposed).map((tv) => tv.id));
      setInTopic(ps.some((p) => p.active && !waiting.has(p.id) && (p.mine || p.member)));
    }).catch(() => setInTopic(false));
  }, [uid, route === '/plan']);
  useEffect(() => {
    if (!uid) return;
    let active = true;
    view<{ approver_id: string | null; approver_active: boolean }>('promotion_setting')
      .then((rows) => { if (active) setPromoApprover(!!rows[0] && rows[0].approver_active && rows[0].approver_id === uid); })
      .catch(() => { if (active) setPromoApprover(false); });
    return () => { active = false; };
  }, [uid, route]);
  useEffect(()=>{if(!uid)return;let active=true,version=0;
    const refresh=()=>{const request=++version;Promise.all([view<Me>('me'),view<typeof hrNav>('hr_navigation')]).then(([users,nav])=>{if(active&&request===version){setMe(users[0]??null);setHrNav(nav[0]??{manage:false,recruit:false,calendar:false,onboarding:false,personnel:false,exits:false});}}).catch((e:ApiError)=>{if(active&&request===version&&e.status===401)setMe(null);});};
    refresh();window.addEventListener('focus',refresh);return()=>{active=false;window.removeEventListener('focus',refresh);};
  },[uid,route]);
  // 旧地址（群通知、私信卡片、收藏里的）换成新地址，不留历史记录：课题管理 → 研究目录，其中 #/projects/<申请> 是研究单元申请定位，到立项与延续申请；
  // 课题汇总 → 经费使用（原课题汇总的投稿与评审在「研究 › 里程碑与成果」）
  const moved = movedRoute(route);
  useEffect(() => { if (moved) location.replace(`#${moved}`); }, [moved]);
  if (me === undefined || moved) return <p className="empty">{t('加载中…')}</p>;
  const waiting = new URLSearchParams(location.search).has('wait');
  if (me === null) return <Login reason={waiting ? t('账号尚未启用：没有对应的人员档案，或者账号已停用。已通知人事岗，确认后即可登录。') : error} />;

  // 经费卡只给中心负责人和财务岗看；单独授权了某张卡的人也看得到
  const seesCards = can(me, 'read.finance') || me.scoped?.includes('card.read');
  const seesStaff = can(me, 'read.finance');
  const seesPeople = can(me, 'read.people'), seesRes = can(me, 'read.resource');
  const seesDesk = can(me, 'budget.setup', 'ledger.post');
  const seesToken = can(me, 'budget.issue', 'budget.approve');   // 代币系统：发行、兑换、通胀监控
  const seesAdmin = can(me, 'read.admin', 'rbac.manage', 'user.manage', 'rule.manage', 'card.manage');
  const seesCaps = can(me, 'budget.approve', 'budget.setup'), seesReview = can(me, 'budget.review'), seesLegacy = can(me, 'read.legacy') || seesAdmin;
  // 群通知记录：审批人和中心负责人能看，别人不显示入口（视图本身也只给他们返回内容）
  const seesNotice = me.role === 'director' || promoApprover;
  // 导航按对象分组：项目（及其经费卡、入账、结清）、课题（及其研究单元、预算、决算）、支出、资源、系统。每组标题下一行说这一组管什么
  const canUse = seesStaff || can(me, 'request.process') || inTopic;   // 能用支出申请、备用金、资源申领
  type Page = [string, string];
  const keep = (...p: (Page | false)[]) => p.filter(Boolean) as Page[];
  const SUB = new Set(['/cards']);   // 缩进显示的下一级：经费卡在项目之下
  // 每个部分的标题可以点，进入该部分的汇总页（home）
  // top：上一级目录。财务之下并列项目和资源两组
  const groups = [
    // 按人：我的待办、使用指南、成长主线、加入与考核、训练课程、联席会议、任务管理、群通知记录；我的工资、中心总览按原样留在这一组
    { top: '', label: '', home: '', note: '', pages: keep(['/', t('我的待办')], ['/guide', t('使用指南')], ['/path', t('成长主线')], ['/members', t('加入与考核')], ['/courses', t('训练课程')], ['/council', t('联席会议')], ['/tasks', t('任务管理')], seesNotice && ['/group-notice', t('群通知记录')], !can(me, 'salary.read') && !!me.has_salary && ['/salary', t('我的工资')], seesCards && ['/center', t('中心总览')]) },
    // 研究：研究单元管迭代。组标题进研究汇总（本期进度、最近里程碑）。宣传、论文支持、平行投稿报备暂放这里，以后挂到里程碑与成果
    { top: '', label: t('研究'), home: '/s-research', note: t('课题与研究单元、阶段稿、双周表、双选、投稿与成果、立项'), pages: keep(['/research', t('课题与研究单元')], ['/iterate', t('阶段稿与质疑')], ['/biweekly', t('双周表')], ['/select', t('双选')], ['/milestones', t('里程碑与成果')], ['/apply', t('立项与延续申请')], ['/promotion', t('组内宣传')], ['/paper-post', t('论文支持')], ['/parallel-report', t('平行投稿报备')]) },
    // 经费使用：课题管钱。组标题进原课题汇总的预算流程部分
    { top: '', label: t('经费使用'), home: '/s-spend', note: t('年度档次、预算编制、支出申请、备用金、资源申领'), pages: keep(!seesStaff && ['/plan', t('年度档次')], !seesStaff && ['/budget', t('预算编制')], canUse && ['/requests', t('支出申请')], canUse && ['/petty', t('备用金管理')], canUse && ['/resource', t('资源申领')], ['/ask', t('报销咨询')]) },
    // 财务：并列三组。年度预算是每年申报、核定、下达、决算这一轮；项目是学校这一侧的经费；资源是中心的接口额度和资产
    { top: t('财务'), label: t('年度预算'), home: '', note: t('总预算、档次、下达、决算'), pages: keep(seesStaff && ['/plan', t('总预算与档次')], seesStaff && ['/budget', t('预算编制')], seesCaps && ['/caps', t('预算控制')], seesReview && ['/review', t('年度决算')], seesDesk && ['/desk', t('预算参数')]) },
    { top: t('财务'), label: t('项目'), home: seesCards ? '/s-fund' : '', note: t('经费卡、采购、报销入账、结清'), pages: keep(seesCards && ['/funds', t('项目管理')], seesCards && ['/cards', t('经费卡管理')], seesCards && ['/procure', t('采购')], seesCards && ['/school', t('报销与入账')], seesPeople && ['/staff', t('人员经费')], can(me, 'salary.read') && ['/salary', t('工资')], seesCards && ['/ledger', t('明细账校准')], seesCards && ['/settle', t('经费结清')]) },
    { top: t('财务'), label: t('资源'), home: '/s-res', note: t('集群、API、调配、盘点'), pages: keep(seesRes && ['/cluster', t('集群管理')], seesRes && ['/api', t('API 管理')], seesRes && ['/pool', t('资源调配')], seesRes && ['/stock', t('资产盘点')]) },
    { top: t('人事'), label: hrNav.manage?t('人员管理'):t('我的人事事项'), home: '/hr/summary', note: hrNav.manage?t('招录、入职、人员记录、离职交接'):t('查看本人人事汇总及个人在办事项'), pages: keep(['/hr/summary',t('人事汇总')], hrNav.manage&&['/hr/talent',t('人才库与邮件库')], hrNav.recruit&&['/hr/recruit',hrNav.manage?t('招录管理'):t('我的面试与审批')], hrNav.calendar&&['/hr/calendar',t('面试日历')], hrNav.onboarding&&['/hr/onboarding',hrNav.manage?t('入职办理'):t('我的入职事项')], hrNav.personnel&&['/hr/people',hrNav.manage?t('人员考核'):t('我的人员事项')], hrNav.exits&&['/hr/exit',hrNav.manage?t('离职登记'):t('我的离职事项')]) },
    { top: '', label: t('代币'), home: '', note: t('名义币与实际币的发行、兑换和通胀监控'), pages: keep(seesToken && ['/token', t('代币系统')]) },
    { top: '', label: t('系统'), home: '', note: '', pages: keep(seesPeople && ['/people', t('人员档案')], can(me, 'recruit.manage') && ['/recruit', t('招聘')], seesAdmin && ['/admin', t('权限管理')], seesCards && ['/rules', t('采购与报销要求')], seesLegacy && ['/history', t('历史数据')], ['/agent', t('智能体接入')], ['/feedback', t('反馈')], ['/routes', t('反馈分工')], ['/palette', t('配色投票')], ['/naming', t('中台征名')]) },
  ].filter((g) => g.pages.length > 0);
  // 不在导航里、从别的页面点进去的页面
  const side = keep(['/hr/summary',t('人事汇总')],['/hr/talent',t('人才库与邮件库')],['/hr/recruit',t('人事办理')],['/hr/onboarding',t('入职事项')],['/hr/people',t('人员事项')],['/hr/exit',t('离职事项')],['/track', t('在途事项')], ['/center', t('中心总览')], ['/s-res', t('资源汇总')], ...groups.filter((g) => g.home).map((g): Page => [g.home, t('{label}汇总', { label: g.label })]), !seesReview && ['/review', t('年度决算')], !seesLegacy && ['/history', t('历史数据')]);

  const reqId = route.match(/^\/req\/([^/]+)$/)?.[1];
  const resId = route.match(/^\/res\/([^/]+)$/)?.[1];
  const cardId = seesCards ? route.match(/^\/card\/([0-9a-f-]{36})$/)?.[1] : undefined;
  const fundId = seesCards ? route.match(/^\/fund\/([^/]+)$/)?.[1] : undefined;
  const proj = route.match(/^\/project\/([^/]+)(?:\/(\d{4}))?$/);
  // 研究单元主页（#/unit/<编号>/<标签>）；旧的 #/project/<研究单元> 由课题页换成这个地址
  const unitR = route.match(/^\/unit\/([0-9a-f-]{36})(?:\/([a-z]+))?$/);
  const snapId = route.match(/^\/snapshot\/([0-9a-f-]{36})$/)?.[1];
  const queryId = route.match(/^\/query\/([0-9a-f-]{36})$/)?.[1];
  const asmId = route.match(/^\/assessment\/([0-9a-f-]{36})$/)?.[1];
  const semCode = route.match(/^\/seminar\/(cog|med|fin|hum)$/)?.[1];
  const liveId = route.match(/^\/live\/([0-9a-f-]{36})$/)?.[1];
  const motionId = route.match(/^\/motion\/([0-9a-f-]{36})$/)?.[1];
  const [, seg0 = '', arg = ''] = route.split('/');
  // 采购并进学校侧进度，旧的 #/procure 链接照样能用
  const procure = seg0 === 'school' && arg === 'procure';
  const seg = seg0;
  const allowed = new Set([...groups.flatMap((g) => g.pages), ...side].map(([to]) => to));
  const LIVE_NAV: Record<string, string> = { council: '/council', seminar: '/iterate', training: '/courses', lecture: '/', other: '/' };
  const current = route.startsWith('/profile/') ? '/profile' : route.startsWith('/hr/') && allowed.has(route.split('?')[0]) ? route.split('?')[0] : motionId ? '/council' : liveId ? (LIVE_NAV[liveKind ?? ''] ?? '/iterate') : snapId || queryId || semCode ? '/iterate' : asmId ? '/path' : reqId ? '/requests' : resId ? '/s-res' : cardId ? '/cards' : fundId ? '/funds' : proj || unitR ? '/research' : allowed.has(`/${seg}`) ? `/${seg}` : '/';
  const group = groups.find((g) => g.home === current || g.pages.some(([to]) => to === current));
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
    : proj ? <ProjectPage me={me} id={proj[1]} start={proj[2] ?? ''} />
    : unitR ? <UnitPage me={me} id={unitR[1]} tab={unitR[2] ?? 'now'} />
    : current === '/profile' ? <Profile key={route} me={me} id={arg.split('?')[0]} />
    : current === '/hr/summary' ? <HrSummary me={me} />
    : current === '/hr/talent' ? <Talent me={me} />
    : current === '/hr/onboarding' ? <Onboarding key={route} me={me} />
    : current === '/hr/calendar' ? <InterviewCalendar />
    : current === '/hr/recruit' ? <Recruit me={me} />
    : current === '/hr/people' ? <Personnel key={route} me={me} />
    : current === '/hr/exit' ? <Exit me={me} />
    : current === '/budget' ? <BudgetPage me={me} start={arg} />
    : current === '/caps' ? <CapsPage me={me} start={arg} />
    : current === '/ask' ? <Ask me={me} />
    : current === '/tasks' ? <Tasks me={me} only={arg || undefined} />
    : current === '/promotion' ? <PromotionPage me={me} />
    : current === '/group-notice' ? <GroupNoticePage me={me} />
    : current === '/paper-post' ? <PaperPostPage me={me} seq={arg || undefined} />
    : current === '/parallel-report' ? <ParallelReportPage me={me} />
    : current === '/research' ? <ResearchDir me={me} arg={arg} />
    : current === '/s-research' ? <ResearchSummary me={me} />
    : current === '/milestones' ? <MilestonesPage me={me} />
    : current === '/apply' ? <ApplyPage me={me} focus={arg || undefined} />
    : current === '/biweekly' ? <Biweekly me={me} />
    : current === '/people' ? <People me={me} />
    : current === '/path' ? <PathPage me={me} start={arg || undefined} />
    : current === '/iterate' ? <IteratePage me={me} />
    : current === '/council' ? <CouncilPage me={me} />
    : current === '/select' ? <SelectPage me={me} />
    : current === '/guide' ? <GuidePage />
    : current === '/members' ? <MembersPage me={me} />
    : current === '/courses' ? <CoursesPage me={me} />
    : current === '/agent' ? <Agent me={me} />
    : current === '/routes' ? <FeedbackRoutePage me={me} />
    : current === '/feedback' ? <FeedbackPage me={me} />
    : current === '/palette' ? <PalettePoll />
    : current === '/naming' ? <Naming />
    : current === '/desk' ? <Desk me={me} />
    : current === '/token' ? <TokenSystem me={me} />
    : current === '/funds' ? <Funds me={me} />
    : current === '/center' ? <Home me={me} view="center" />
    : current === '/s-fund' ? <Home me={me} view="fund" />
    : current === '/s-spend' ? <Home me={me} view="topic" />
    : current === '/s-res' ? <Home me={me} view="res" />
    : current === '/ledger' ? <SyncPage />
    : current === '/plan' ? <PlanPage me={me} start={arg} />
    : current === '/procure' ? <Procure me={me} />
    : current === '/cards' ? <Overview me={me} />
    : current === '/rules' ? <Rules me={me} />
    : current === '/requests' ? <Requests me={me} start={arg} />
    : current === '/staff' ? <StaffPage me={me} />
    : current === '/salary' ? <SalaryPage me={me} />
    : current === '/recruit' ? <RecruitPage key={route} me={me} />
    : current === '/school' ? <>
      <div className="tabs" style={{ marginBottom: 16 }}>
        <a className="btn sm" aria-current={procure ? undefined : 'page'} href="#/school">{t('报销与入账')}</a>
        <a className="btn sm" aria-current={procure ? 'page' : undefined} href="#/school/procure">{t('采购')}</a>
      </div>
      {procure ? <Procure me={me} /> : <School me={me} />}</>
    : current === '/review' ? <Review me={me} start={arg} />
    : current === '/settle' ? <Settle me={me} />
    : current === '/resource' ? <ResourcePage me={me} />
    : current === '/pool' ? <PoolPage me={me} />
    : current === '/stock' ? <StockPage me={me} />
    : current === '/cluster' ? <ClusterPage me={me} />
    : current === '/api' ? <ApiPage me={me} />
    : current === '/petty' ? <PettyPage me={me} only={arg || undefined} />
    : current === '/track' ? <TrackPage me={me} />
    : current === '/history' ? <History staff={can(me, 'read.legacy')} />
    : current === '/admin' ? <Admin me={me} />
    : <Home me={me} canUse={canUse} />;
  const link = ([to, label]: Page) => <a key={to} href={`#${to}`} className={`${current === to ? 'on' : ''}${SUB.has(to) ? ' sub' : ''}`} aria-current={current === to ? 'page' : undefined}>{label}</a>;
  const title = current === '/profile' ? t('信息收集') : [...groups.flatMap((g) => g.pages), ...side].find(([to]) => to === current)?.[1] ?? t('首页');
  return (
    <div className={`shell${open ? ' nav-open' : ''}`}>
      <aside className="sb" ref={sbRef}>
        <a className="brand" href="#/"><i aria-hidden="true"><Mark /></i><span><b>{t('正则')}</b><span>{t('CLAIN 中台')}</span></span></a>
        <nav aria-label={t('导航')}>
          {groups.map((g, gi) => (
            <div className={`sg${g.top ? ' in' : ''}${g.home === current || g.pages.some(([to]) => to === current) ? ' cur' : ''}`} key={g.label}>
              {g.top && groups[gi - 1]?.top !== g.top && <div className="sg-top">{g.top}</div>}
              {g.label && (g.home ? <a className={`sg-h${g.home === current ? ' on' : ''}`} href={`#${g.home}`} aria-current={g.home === current ? 'page' : undefined}><b>{g.label}</b><i>{t('汇总')}</i></a> : <div className="sg-h"><b>{g.label}</b></div>)}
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
          <div className="bc">{group?.top && <>{group.top}<i>/</i></>}{group?.label && <>{group.label}<i>/</i></>}<b>{title}</b></div>
          <span>{today()}</span><LangSwitch />
        </header>
        <main key={route}><PageGuard key={route}>{page}</PageGuard></main>
        <FeedbackButton me={me} title={title} />
        <footer className="ft"><span>{t('项目 · 经费卡 · 课题 · 研究单元')}</span><span>{t('决算数以学校正式入账为准')}</span></footer>
      </div>
    </div>
  );
}

// 试用中的配色（配色投票）在渲染前恢复，避免先闪一下现行配色
restorePalette();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
