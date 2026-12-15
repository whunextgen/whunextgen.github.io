// 外壳（shadcn/ui）：登录、边栏六组、顶栏、窄屏抽屉与底部五个入口、反馈按钮、全站名称与配色、登录即签到、新人信息收集的跳转。
// 数据和行为与改版前相同（登录信息经 TanStack Query 取，导航按 nav.ts），只是界面换成 shadcn 的 Sidebar、Sheet、DropdownMenu、Dialog、Sonner。
import { Component, Suspense, createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { BookOpen, ChevronsUpDown, CircleUser, Languages, GraduationCap, Home, LayoutGrid, ListTodo, LogOut, Monitor, Moon, Plus, Sun, UserRound } from 'lucide-react';
import { cn } from 'cn';
import { ApiError, logout, markPresence, queryClient, rpc, viewKey, viewQuery, type Me, type Project, type ProjectTag } from '../api';
import { ROLE, today } from '../ui';
import { routeInfo, useMoved, type ShellState } from '../main';
import type { HrNav } from '../nav';
import { applySitePalette } from '../palettes';
import { PaletteTrialBar } from '../pages/Palette';
import { FeedbackButton } from '../feedback';
import { lang, setLang, t, tn } from '../i18n';
import { go } from '../bridge';
import { Legacy } from '@/components/legacy';
import { Button, buttonVariants } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ActDialog, Panel } from '@/native/kit';
import { useTheme, type Theme } from '@/lib/theme';

declare const __APP_VERSION__: string;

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
const initial = (name: string) => name.trim().slice(-2);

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
  const info = routeInfo(route, shell);
  const { group, title, canUse, current } = info;
  return (
    <ShellCtx.Provider value={shell}>
      <TooltipProvider delayDuration={300}>
        <SidebarProvider>
          <AppSidebar info={info} me={me} siteName={siteName} pageKey={pageKey} />
          <SidebarInset className="min-w-0">
            <Legacy><PaletteTrialBar /></Legacy>
            <header className="sticky top-0 z-20 flex h-13 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur-md md:px-6">
              <SidebarTrigger className="-ml-1" />
              <span aria-hidden className="mr-1 h-4 w-px bg-border" />
              <Breadcrumb className="min-w-0 flex-1">
                <BreadcrumbList className="flex-nowrap">
                  {group && <><BreadcrumbItem className="hidden shrink-0 sm:inline-flex"><a href={group.home} className="hover:text-foreground">{group.label}</a></BreadcrumbItem><BreadcrumbSeparator className="hidden sm:block" /></>}
                  <BreadcrumbItem className="min-w-0"><BreadcrumbPage className="truncate font-semibold">{title}</BreadcrumbPage></BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
              <time className="hidden font-mono text-xs text-muted-foreground tabular-nums sm:inline" title={t('北京时间')}>{today()}</time>
              <LangButton className="hidden md:inline-flex" />
              <UserMenu me={me} compact />
            </header>
            <div className="mx-auto w-full min-w-0 max-w-[1480px] flex-1 px-4 pb-24 md:px-8 md:pb-12">
              <PageGuard key={pageKey}><Suspense fallback={<Wait />}>{children}</Suspense></PageGuard>
            </div>
            <Legacy><FeedbackButton me={me} title={title} /></Legacy>
            <TabBar current={current} route={route} canUse={canUse} />
            <footer className="hidden flex-wrap justify-between gap-3 border-t px-8 py-3.5 text-xs text-muted-foreground md:flex">
              <span>{t('项目 · 经费卡 · 课题 · 研究单元')}</span><span>{t('决算数以学校正式入账为准')}</span>
            </footer>
          </SidebarInset>
        </SidebarProvider>
        <Toaster position="top-center" richColors closeButton />
      </TooltipProvider>
    </ShellCtx.Provider>
  );
}

type Info = ReturnType<typeof routeInfo>;

function AppSidebar({ info, me, siteName, pageKey }: { info: Info; me: Me; siteName: string | null; pageKey: string }) {
  const { groups, current, inGroup } = info;
  const { setOpenMobile, isMobile } = useSidebar();
  useEffect(() => { setOpenMobile(false); }, [pageKey, setOpenMobile]);
  return (
    <Sidebar>
      <SidebarHeader>
        <a href="/" className="flex items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-sidebar-accent/60">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-brand text-white"><Mark size={22} /></span>
          <span className="min-w-0 leading-tight"><b className="block text-sm font-semibold">{siteName && siteName !== '正则' ? siteName : t('正则')}</b><span className="block text-[11px] text-muted-foreground">{t('CLAIN 中台')}</span></span>
        </a>
      </SidebarHeader>
      <SidebarContent className="gap-0">
        <nav aria-label={t('导航')}>
          {groups.map((g) => (
            <SidebarGroup key={g.key} className="py-1.5">
              <SidebarGroupLabel asChild className="h-7 justify-between text-[12.5px] text-sidebar-foreground">
                <a href={g.home} aria-current={g.home === current ? 'page' : undefined} className={cn('hover:bg-sidebar-accent/60', g.home === current && 'bg-sidebar-accent text-sidebar-accent-foreground')}>
                  <b className="font-semibold tracking-wide">{g.label}</b><i className={cn('font-mono text-[11px] not-italic text-muted-foreground', inGroup(g) && 'text-brand')}>{t('纵览')}</i>
                </a>
              </SidebarGroupLabel>
              {g.note && <p className="px-2 pb-1 text-xs leading-snug text-muted-foreground">{g.note}</p>}
              <SidebarMenu>
                {g.pages.map(([to, label]) => (
                  <SidebarMenuItem key={to}>
                    <SidebarMenuButton asChild isActive={current === to} className="h-8 data-[active=true]:bg-sidebar-accent data-[active=true]:font-semibold data-[active=true]:text-sidebar-accent-foreground">
                      <a href={to} aria-current={current === to ? 'page' : undefined}>{label}</a>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
      <SidebarFooter className="border-t">
        <UserMenu me={me} />
        <div className="flex items-center justify-between px-2 text-[11px] text-muted-foreground tabular-nums">
          <span>{t('正则 v')}{__APP_VERSION__}</span>
          {isMobile && <LangButton className="h-6" />}
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}

// 本人：头像、身份；菜单里有账号、学术主页、信息收集、使用指南、显示（浅色 / 深色 / 跟随系统）、语言、退出
function UserMenu({ me, compact }: { me: Me; compact?: boolean }) {
  const [scholar, setScholar] = useState(false);
  const { theme, setTheme } = useTheme();
  const setMe = (m: Me) => queryClient.setQueryData(viewKey('me'), [m]);
  const avatar = (
    <Avatar className="size-8 rounded-lg">
      {me.avatar_url && <AvatarImage src={me.avatar_url} alt="" referrerPolicy="no-referrer" />}
      <AvatarFallback className="rounded-lg bg-brand-soft text-xs text-brand">{initial(me.name)}</AvatarFallback>
    </Avatar>
  );
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {compact ? (
            <Button variant="ghost" size="icon" className="size-9 rounded-lg md:hidden" aria-label={t('本人')}>{avatar}</Button>
          ) : (
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
              {avatar}
              <span className="grid min-w-0 flex-1 text-left leading-tight"><b className="truncate text-sm font-semibold">{me.name}</b><span className="truncate text-[11px] text-muted-foreground">{me.rank_label ?? ROLE[me.role]}</span></span>
              <ChevronsUpDown className="ml-auto size-4 opacity-60" />
            </SidebarMenuButton>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent className="min-w-56 rounded-lg" side={compact ? 'bottom' : 'top'} align="end">
          <DropdownMenuLabel className="font-normal"><b className="block text-sm">{me.name}</b><span className="text-xs text-muted-foreground">{me.rank_label ?? ROLE[me.role]}</span></DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem asChild><a href="/account"><CircleUser />{t('账号')}</a></DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setScholar(true)} title={me.scholar_url ?? t('填写本人的谷歌学术主页')}><GraduationCap />{t('学术主页')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => go('/profile/self')} title={t('补充本人资料并同步人员档案')}><UserRound />{t('信息收集')}</DropdownMenuItem>
            <DropdownMenuItem asChild><a href="/guide"><BookOpen />{t('使用指南')}</a></DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{theme === 'dark' ? <Moon /> : theme === 'system' ? <Monitor /> : <Sun />}{t('显示')}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
                <DropdownMenuRadioItem value="light">{t('浅色')}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dark">{t('深色')}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="system">{t('跟随系统')}</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onSelect={() => setLang(lang === 'en' ? 'zh' : 'en')}><Languages />{lang === 'en' ? '中文' : 'English'}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => logout().finally(() => location.reload())}><LogOut />{t('退出')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {scholar && <ActDialog title={t('谷歌学术主页')} submitLabel={t('保存')}
        hint={t('填写本人谷歌学术个人主页的链接，课题列表和成员名单里随姓名显示。参与双选的博士须填写。留空即清除。')}
        fields={[{ name: 'url', label: t('链接，形如 https://scholar.google.com/citations?user=…'), value: me.scholar_url ?? '', required: false }]}
        onSubmit={(v) => rpc('set_scholar_url', { url: v.url }).then(() => setMe({ ...me, scholar_url: v.url.trim() || null }))}
        onClose={() => setScholar(false)} />}
    </>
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
