// 外壳（shadcn/ui）：登录、侧栏（app/Sidebar.tsx）、工具栏和头像菜单、搜索与快捷键（app/Toolbar.tsx）、窄屏底部入口、反馈按钮、全站名称与配色、登录即签到、新人信息收集的跳转。
// 改版（12-16）：侧栏一级六项加「我的」，去掉面包屑；工具栏左边标题加一行状态，右边分组按钮、搜索、主操作、头像。路由和权限照旧（nav.ts navGroups），侧栏只是换了摆法（nav.ts sideNav）。
import { Component, Suspense, createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { Home, LayoutGrid, ListTodo, Plus, UserRound } from 'lucide-react';
import { cn } from 'cn';
import { ApiError, markPresence, queryClient, viewKey, viewQuery, type Me, type Project, type ProjectTag } from '../api';
import { today } from '../ui';
import { routeInfo, useMoved, type ShellState } from '../main';
import { menuPages, searchPages, sideNav, sideOwner, type HrNav } from '../nav';
import { applySitePalette } from '../palettes';
import { PaletteTrialBar } from '../pages/Palette';
import { FeedbackButton } from '../feedback';
import { lang, setLang, t, tn } from '../i18n';
import { go } from '../bridge';
import { Legacy } from '@/components/legacy';
import { Button, buttonVariants } from '@/components/ui/button';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Panel } from '@/native/kit';
import { useIsMobile } from '@/hooks/use-mobile';
import { AppSidebar, type MineItem } from './Sidebar';
import { SearchProvider, ToolsProvider, Toolbar } from './Toolbar';

// 标志：甲骨文「正」，上为囗（城邑），下为止（脚）
export const Mark = ({ size = 26 }: { size?: number }) => (
  <svg viewBox="0 0 160 160" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="55" y="28" width="50" height="36" rx="3" /><path d="M48 82C46 108 58 124 80 128" /><path d="M80 80V128" /><path d="M112 82C114 104 102 122 80 128" /><path d="M80 128C96 132 110 131 122 124" />
  </svg>
);

// 当前页面的地址（路径 + 参数），写法与原来 # 后面那一段相同
export const useRoute = () => useRouterState({ select: (s) => `${s.location.pathname}${s.location.searchStr}` });

// 登录后回到原来要打开的页面（接口层只认站内路径，不带参数）
const loginHref = () => `/auth/feishu/login?to=${encodeURIComponent(location.pathname.match(/^\/[A-Za-z0-9_\-/]{0,120}$/) ? location.pathname : '/')}`;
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

const Wait = () => <p className="p-6 text-sm text-muted-foreground">{t('加载中…')}</p>;

function LangButton({ className }: { className?: string }) {
  return <Button variant="ghost" size="sm" className={className} lang={lang === 'en' ? 'zh' : 'en'} title={lang === 'en' ? '切换到中文' : 'Switch to English'} onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}>{lang === 'en' ? '中文' : 'EN'}</Button>;
}

function Login({ reason }: { reason?: string }) {
  const [auto] = useState(() => !reason && autoLogin());
  useEffect(() => { if (auto) location.replace(loginHref()); }, [auto]);
  if (auto) return <p className="p-6 text-sm text-muted-foreground">{t('正在登录…')}</p>;
  return (
    <div className="grid min-h-dvh bg-background md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col justify-center gap-5 px-6 py-12 md:px-16">
        <div className="flex size-11 items-center justify-center rounded-xl bg-brand text-white"><Mark size={28} /></div>
        <span className="font-mono text-[11px] tracking-wider text-muted-foreground">{t('CLAIN 中心')}</span>
        <h1 className="text-4xl font-semibold tracking-tight">{t('正则')}</h1>
        <p className="max-w-md text-sm text-muted-foreground">{t('按课题和研究单元编制年度预算，按当年经费卡执行，按学校入账决算。请使用中心飞书账号登录。')}</p>
        {reason && <Alert variant="destructive" role="alert" className="max-w-md"><AlertDescription>{reason}</AlertDescription></Alert>}
        <div className="flex items-center gap-2">
          <a className={buttonVariants({ size: 'lg' })} href={loginHref()}>{t('飞书登录 →')}</a>
          <LangButton />
        </div>
      </div>
      <div aria-hidden="true" className="hidden items-center justify-center bg-brand-soft font-serif text-[clamp(56px,7vw,112px)] leading-[1.05] text-brand md:flex">
        <div>{tn('预算{0}{1}决算', { 0: <i>{t('与')}</i>, 1: <br /> })}</div>
      </div>
    </div>
  );
}

// 一个页面出错只影响这个页面，导航还在，可以去别的页面
export class PageGuard extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <Alert variant="destructive" className="my-6">
        <AlertDescription className="space-y-2">
          <p className="font-medium text-foreground">{t('页面加载异常')}</p>
          <p>{t('其他页面不受影响。可重新加载后重试；仍无法恢复的，请将以下信息发送管理员。')}</p>
          <p className="break-all text-xs">{this.state.err.message}</p>
          <Button size="sm" variant="outline" onClick={() => location.reload()}>{t('重新加载')}</Button>
        </AlertDescription>
      </Alert>
    );
  }
}

// 各页从这里拿登录信息和导航状态
const ShellCtx = createContext<ShellState | null>(null);
export const useShell = () => { const s = useContext(ShellCtx); if (!s) throw new Error('useShell 须在外壳里用'); return s; };

const NO_HR: HrNav = { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false };
const ME_FRESH = 60_000;   // 本人信息和人事入口：切换页面、回到窗口时刷新，但一分钟内刷过的不再取（0612，减轻数据库负担）
// iPad 宽度（768–1099）侧栏默认收起
const SIDE_OPEN_AT = 1100;

export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute();
  const meQ = useQuery({ ...viewQuery<Me>('me'), staleTime: ME_FRESH, refetchOnWindowFocus: true });
  const out = (meQ.error as ApiError | null)?.status === 401;   // 会话过期或被停用：回登录页
  const me = out ? null : meQ.data ? meQ.data[0] ?? null : meQ.error ? null : undefined;   // undefined 加载中，null 未登录
  const uid = me?.id;
  const on = !!uid;
  const hrQ = useQuery({ ...viewQuery<HrNav>('hr_navigation'), staleTime: ME_FRESH, refetchOnWindowFocus: true, enabled: on });
  // 全站名称和配色（0542）：投票结果由中心负责人采用后写进设置，这里按设置显示
  const siteQ = useQuery({ ...viewQuery<{ name: string | null; palette: string | null }>('site_setting'), enabled: on });
  useEffect(() => { if (siteQ.data) applySitePalette(siteQ.data[0]?.palette); }, [siteQ.data]);
  const siteName = siteQ.data?.[0]?.name ?? null;
  // 群通知记录一栏按 can_notice 显示（#225-3）；财务人事会议（0324）只有参会人边栏上有这一项。只随登录身份变
  const noticeQ = useQuery({ ...viewQuery<{ can_notice: boolean }>('promotion_navigation'), enabled: on, staleTime: Infinity });
  const finmeetQ = useQuery({ ...viewQuery<{ member: boolean }>('finmeet_navigation'), enabled: on, staleTime: Infinity });
  // 本人是否在已立项的课题或研究单元里（负责人或成员）：支出申请、备用金、资源申领的入口据此显示。待立项的不算
  const projQ = useQuery({ ...viewQuery<Project>('project'), enabled: on });
  const tagQ = useQuery({ ...viewQuery<ProjectTag>('project_tag'), enabled: on });
  const inTopic = (() => {
    if (!projQ.data || !tagQ.data) return false;
    const waiting = new Set(tagQ.data.filter((tv) => tv.proposed).map((tv) => tv.id));
    return projQ.data.some((p) => p.active && !waiting.has(p.id) && (p.mine || p.member));
  })();
  useEffect(() => { if (on && route.startsWith('/topic/')) { projQ.refetch(); tagQ.refetch(); } }, [on, route.startsWith('/topic/')]);
  // 切换页面时本人信息过了一分钟的重取
  useEffect(() => {
    if (!on) return;
    for (const k of [viewKey('me'), viewKey('hr_navigation')]) {
      const st = queryClient.getQueryState(k);
      if (st && Date.now() - st.dataUpdatedAt > ME_FRESH) queryClient.refetchQueries({ queryKey: k, exact: true });
    }
  }, [on, route]);
  // 新人登录后先到信息收集（入职流程里本人填资料的一步）
  const onboarded = useRef(false);
  useEffect(() => {
    if (!uid || onboarded.current) return;
    onboarded.current = true;
    if (location.pathname !== '/' || location.hash.startsWith('#/')) return;
    queryClient.fetchQuery(viewQuery<Record<string, any>>('hr_onboarding')).then((items) => {
      const own = items.find((o) => o.user_id === uid && o.stage === 'profile');
      if (own) go('/onboard?case=' + own.id);
    }).catch(() => {});
  }, [uid]);
  // 登录即签到（0619）：当天第一次打开正则记一条在线标记，结果给首页顶上的提示；当天再打开不再调（见 api.ts markPresence）
  useEffect(() => { if (uid) markPresence(uid, today()).then((p) => window.dispatchEvent(new CustomEvent('fp-presence', { detail: p })), () => {}); }, [uid]);

  // 会议现场页按会议类别高亮侧栏（#78）：现场页读到会议后发出 live-kind 事件
  const [liveKind, setLiveKind] = useState<string | null>(null);
  useEffect(() => { const f = (e: Event) => setLiveKind(String((e as CustomEvent).detail ?? '')); window.addEventListener('live-kind', f); return () => window.removeEventListener('live-kind', f); }, []);
  // 换页：回到页首（研究单元主页里切换标签不算换页）
  const pageKey = route.replace(/^(\/unit\/[^/?]+)\/[a-z]+$/, '$1');
  useEffect(() => { window.scrollTo(0, 0); }, [pageKey]);

  const moved = useMoved(route, me);
  if (me === undefined || moved) return <Wait />;
  const waiting = new URLSearchParams(location.search).has('wait');
  if (me === null) {
    const e = meQ.error as ApiError | null;
    return <Login reason={waiting ? t('账号尚未启用：没有对应的人员档案，或者账号已停用。已通知人事岗，确认后即可登录。') : e && e.status !== 401 ? e.message : undefined} />;
  }

  const shell: ShellState = { me, inTopic, hrNav: hrQ.data?.[0] ?? NO_HR, canNotice: !!noticeQ.data?.[0]?.can_notice, finmeet: !!finmeetQ.data?.[0]?.member, liveKind };
  return <ShellCtx.Provider value={shell}><Frame shell={shell} route={route} pageKey={pageKey} siteName={siteName} projects={projQ.data} tags={tagQ.data}>{children}</Frame></ShellCtx.Provider>;
}

// 本人的课题（本人负责的；project.mine 是「能改」，财务岗全都能改，不用它）和研究单元（负责或在名单里、没结束的），列在侧栏「我的」和搜索里
function mineItems(uid: string, projects: Project[] | undefined, tags: ProjectTag[] | undefined): (MineItem & { ids: string[] })[] {
  if (!projects || !tags) return [];
  const waiting = new Set(tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const ok = projects.filter((p) => p.active && !waiting.has(p.id));
  const topics = ok.filter((p) => p.layer === 'big' && p.owner_id === uid).map((p) => ({ href: `/topic/${encodeURIComponent(p.code || p.id)}`, label: p.name, kind: 'topic' as const, ids: [p.id, p.code].filter(Boolean) }));
  const units = ok.filter((p) => p.layer === 'paper' && (p.owner_id === uid || p.member) && p.unit_status !== 'ended').map((p) => ({ href: `/unit/${p.id}`, label: p.name, kind: 'unit' as const, ids: [p.id] }));
  return [...topics, ...units];
}

function Frame({ shell, route, pageKey, siteName, projects, tags, children }: { shell: ShellState; route: string; pageKey: string; siteName: string | null; projects?: Project[]; tags?: ProjectTag[]; children: ReactNode }) {
  const { me, inTopic, hrNav } = shell;
  const mobile = useIsMobile();
  const info = routeInfo(route, shell);
  const { title: pageTitle, canUse, current, navMe, topicR, unitR } = info;
  const items = useMemo(() => sideNav(navMe, inTopic, hrNav), [navMe.perms, navMe.scoped, navMe.has_salary, navMe.can_notice, navMe.finmeet, inTopic, hrNav]);   // eslint-disable-line react-hooks/exhaustive-deps
  const owner = sideOwner(current, items);
  const mine = useMemo(() => mineItems(me.id, projects, tags), [me.id, projects, tags]);
  const menu = menuPages(navMe);
  const search = useMemo(() => {
    const groups = searchPages(navMe, inTopic, hrNav);
    return { groups: mine.length ? [{ section: t('我的'), pages: mine.map((m): [string, string] => [m.href, m.label]) }, ...groups] : groups };
  }, [navMe.perms, navMe.scoped, navMe.has_salary, navMe.can_notice, navMe.finmeet, inTopic, hrNav, mine]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 课题页、研究单元主页：本人的那一项在「我的」里高亮，标题用它的名字
  const mineHit = topicR ? mine.find((m) => m.kind === 'topic' && m.ids.includes(topicR.id)) : unitR ? mine.find((m) => m.kind === 'unit' && m.ids.includes(unitR[1])) : undefined;
  // 课题、研究单元页的工具栏只写「课题」「研究单元」，对象名由页面自己的标题显示，不重复
  const title = current === '/' ? t('首页') : topicR ? t('课题') : unitR ? t('研究单元') : mineHit?.label ?? pageTitle;
  const financeOpen = items.find((i) => i.key === 'finance')!.children.some((c) => c.href === '/funds');
  const [defaultOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= SIDE_OPEN_AT);
  return (
    <TooltipProvider delayDuration={300}>
      <SearchProvider value={search}>
        <ToolsProvider>
          <SidebarProvider defaultOpen={defaultOpen} className="zz-shell">
            <AppSidebar items={items} owner={owner} mine={mine} mineOn={mineHit?.href ?? null} siteName={siteName} pageKey={pageKey} financeOpen={financeOpen} mark={<Mark size={18} />} />
            <SidebarInset className="min-w-0 bg-transparent">
              <Legacy><PaletteTrialBar /></Legacy>
              <Toolbar me={me} title={title} menu={menu} mobile={mobile} />
              <main data-shell-title="" className="mx-auto w-full min-w-0 max-w-[1480px] flex-1 px-4 pb-24 md:px-8 md:pb-12">
                <PageGuard key={pageKey}><Suspense fallback={<Wait />}>{children}</Suspense></PageGuard>
              </main>
              <Legacy><FeedbackButton me={me} title={pageTitle} /></Legacy>
              <TabBar current={current} route={route} canUse={canUse} />
            </SidebarInset>
          </SidebarProvider>
          <Toaster position="top-center" richColors closeButton />
        </ToolsProvider>
      </SearchProvider>
    </TooltipProvider>
  );
}

// 窄屏底部五个入口（0619 任务面板）：面板、任务、提交、单元、我的。「提交」从底部弹出几种常用的提交入口
function TabBar({ current, route, canUse }: { current: string; route: string; canUse: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [route]);
  const item = (href: string, k: string, Icon: typeof Home, label: string) => (
    <a href={href} aria-current={current === k ? 'page' : undefined}
      className={cn('flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] text-muted-foreground', current === k && 'font-semibold text-brand')}>
      <Icon className="size-5" aria-hidden />{label}
    </a>
  );
  return <>
    <nav aria-label={t('常用入口')} className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(58px+env(safe-area-inset-bottom))] items-stretch border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden">
      {item('/', '/', Home, t('面板'))}
      {item('/tasks', '/tasks', ListTodo, t('任务'))}
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] text-muted-foreground">
        <span className="-mt-5 flex size-11 items-center justify-center rounded-full bg-brand text-white shadow-lg ring-4 ring-background"><Plus className="size-5" /></span>{t('提交')}
      </button>
      {item('/unit/mine', '/research', LayoutGrid, t('单元'))}
      {item('/path', '/path', UserRound, t('我的'))}
    </nav>
    <Panel title={t('提交')} open={open} onClose={() => setOpen(false)} side="bottom">
      <div className="grid grid-cols-2 gap-2 pt-1">
        {canUse && <a className={buttonVariants({ size: 'lg' })} href="/requests/new">{t('支出申请')}</a>}
        <a className={buttonVariants({ variant: 'outline', size: 'lg' })} href="/unit/mine/biweekly">{t('双周表')}</a>
        <a className={buttonVariants({ variant: 'outline', size: 'lg' })} href="/iterate/submit">{t('阶段稿')}</a>
        <a className={buttonVariants({ variant: 'outline', size: 'lg' })} href="/feedback">{t('反馈')}</a>
      </div>
    </Panel>
  </>;
}
