// 外壳（shadcn/ui）：登录、侧栏（app/Sidebar.tsx）、工具栏和头像菜单、搜索与快捷键（app/Toolbar.tsx）、手机标签栏（app/TabBar.tsx）、反馈按钮、全站名称与配色、登录即签到、新人信息收集的跳转。
// 科研和后台（1.20.35）：两份侧栏，工具栏上的切换只给有后台页的人；上次在哪边记在这台设备上，打开只属于一边的地址就换到那一边。
// 改版（12-16）：侧栏加「我的」，去掉面包屑；工具栏左边标题加一行状态，右边分组按钮、搜索、主操作、头像。路由和权限照旧（nav.ts navGroups），侧栏只是换了摆法（nav.ts sideNav）。
import { Component, Suspense, createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { ApiError, markPresence, queryClient, viewKey, viewQuery, type Me, type Project, type ProjectTag } from '../api';
import { today } from '../base';
import { routeInfo, useMoved, type ShellState } from '../main';
import { backNav, landing, menuPages, searchPages, sideNav, sideOf, sideOwner, yearName, type HrNav, type Page, type Side } from '../nav';
import { applySitePalette } from '../palettes';
import { PaletteTrialBar } from '../pages/Palette';
import { FeedbackHost } from '../feedback';
import { lang, setLang, t, tn } from '../i18n';
import { go } from '../bridge';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useIsMobile } from '@/hooks/use-mobile';
import { preloadFirst } from '../native/registry';
import { usePreload } from './preload';
import { AppSidebar, type MineItem } from './Sidebar';
import { SearchProvider, ToolsProvider, Toolbar } from './Toolbar';
import { readSide, saveSide } from './side';
import { TabBar } from './TabBar';
import { Button, Note } from '@/native/kit';
import { NextIcon } from '@/native/icons';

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

// 本人信息还没回来：接着显示 index.html 里提前画好的框架（web/scripts/first-load.mjs），不闪一下文字
const Boot = () => (document.documentElement.dataset.boot ? <div id="zz-boot" role="status" aria-label={t('加载中…')}><aside>{Array.from({ length: 7 }, (_, i) => <i key={i} />)}</aside><main>{Array.from({ length: 10 }, (_, i) => <i key={i} />)}</main></div> : <Wait />);
const Wait = () => <p className="p-6 text-body text-muted-foreground">{t('加载中…')}</p>;

function LangButton({ className }: { className?: string }) {
  return <Button kind="quiet" size="sm" className={className} lang={lang === 'en' ? 'zh' : 'en'} title={lang === 'en' ? '切换到中文' : 'Switch to English'} onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}>{lang === 'en' ? '中文' : 'EN'}</Button>;
}

function Login({ reason }: { reason?: string }) {
  const [auto] = useState(() => !reason && autoLogin());
  useEffect(() => { if (auto) location.replace(loginHref()); }, [auto]);
  if (auto) return <p className="p-6 text-body text-muted-foreground">{t('正在登录…')}</p>;
  return (
    <div className="grid min-h-dvh bg-background md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col justify-center gap-4 px-6 py-12 md:px-12">
        <div className="flex size-11 items-center justify-center rounded-xl bg-brand text-white"><Mark size={28} /></div>
        <span className="text-small tracking-wider text-muted-foreground">{t('CLAIN 中心')}</span>
        <h1 className="text-large font-bold tracking-tight">{t('正则')}</h1>
        <p className="max-w-md text-body text-muted-foreground">{t('按课题和研究单元编制年度预算，按当年经费卡执行，按学校入账决算。请使用中心飞书账号登录。')}</p>
        {reason && <Note tone="bad" className="max-w-md">{reason}</Note>}
        <div className="flex items-center gap-2">
          <Button kind="primary" href={loginHref()}>{t('飞书登录')}<NextIcon aria-hidden /></Button>
          <LangButton />
        </div>
      </div>
      <div aria-hidden="true" className="hidden items-center justify-center bg-brand-soft font-serif text-stage text-brand md:flex">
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
      <Note tone="bad" title={t('页面加载异常')} className="my-6">
        <p>{t('其他页面不受影响。可重新加载后重试；仍无法恢复的，请将以下信息发送管理员。')}</p>
        <p className="mt-1 text-small break-all">{this.state.err.message}</p>
        <Button className="mt-3" onClick={() => location.reload()}>{t('重新加载')}</Button>
      </Note>
    );
  }
}

// 各页从这里拿登录信息和导航状态
const ShellCtx = createContext<ShellState | null>(null);
export const useShell = () => { const s = useContext(ShellCtx); if (!s) throw new Error('useShell 须在外壳里用'); return s; };

const NO_HR: HrNav = { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false };
const ME_FRESH = 60_000;   // 本人信息和人事入口：切换页面、回到窗口时刷新，但一分钟内刷过的不再取（0612，减轻数据库负担）
// 上次在科研还是后台，记在这台设备上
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
  // 年终报告（0809）：开放期内、有自己那一份的，侧栏多一项。这里只问有没有，内容点进去、授权以后才取
  const yearQ = useQuery({ ...viewQuery<{ year: number; open: boolean }>('year_report_entry'), enabled: on, staleTime: ME_FRESH, refetchOnWindowFocus: true });
  const yearReport = yearQ.data?.filter((x) => x.open).reduce((a, x) => Math.max(a, x.year), 0) || null;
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
  // 新人登录后先到个人资料表（入职流程里本人填资料的一步）
  const onboarded = useRef(false);
  useEffect(() => {
    if (!uid || onboarded.current) return;
    onboarded.current = true;
    if (location.pathname !== '/' || location.hash.startsWith('#/')) return;
    queryClient.fetchQuery(viewQuery<Record<string, any>>('hr_onboarding')).then((items) => {
      const own = items.find((o) => o.user_id === uid && o.stage === 'profile');
      if (own) go('/people/me/form');
    }).catch(() => {});
  }, [uid]);
  // 登录即签到（0619）：当天第一次打开正则记一条在线标记，结果给首页顶上的提示；当天再打开不再调（见 api.ts markPresence）
  useEffect(() => { if (uid) markPresence(uid, today()).then((p) => window.dispatchEvent(new CustomEvent('fp-presence', { detail: p })), () => {}); }, [uid]);

  // 会议现场页按会议类别高亮侧栏（#78）：现场页读到会议后发出 live-kind 事件
  const [liveKind, setLiveKind] = useState<string | null>(null);
  useEffect(() => { const f = (e: Event) => setLiveKind(String((e as CustomEvent).detail ?? '')); window.addEventListener('live-kind', f); return () => window.removeEventListener('live-kind', f); }, []);
  // 换页：回到页首（研究单元主页、成果里换一项不算换页，由页面自己处理）
  // 表单整页（地址多一个 form=1）与原来那一页是同一页
  const pageKey = route.replace(/^(\/(?:unit|topic|people|recruit)\/[^/?]+|\/(?:outcome|decide|tasks|iterate|paper-post|promotion|agent|path|mine|feedback|token))([/?].*)?$/, '$1').replace(/[?&](?:form|batch)=1$/, '')
    .replace(/^(\/(?:staff|admin\/history))\?s=.*$/, '$1');   // 这两页换一节不重装：点开的「收款信息」「原始记录」是当场读的，重装就没了
  useEffect(() => { window.scrollTo(0, 0); }, [pageKey]);

  const moved = useMoved(route, me, inTopic);
  // 上次在后台的，打开首页地址时直接到后台；之后在站内点「首页」、切到科研，照常到首页
  const cold = useRef(route === '/' && readSide() === 'back');
  const hop = cold.current && me && route === '/' ? landing(me, backNav(me, inTopic)) : null;
  useEffect(() => { if (me) cold.current = false; if (hop && hop !== '/') go(hop, true); }, [hop, !!me]);   // eslint-disable-line react-hooks/exhaustive-deps
  const shellNow = useRef<ShellState | null>(null);
  usePreload(shellNow);
  useState(() => preloadFirst(route));   // 只在头一次
  if (me === undefined || moved || (hop && hop !== '/')) return <Boot />;
  const waiting = new URLSearchParams(location.search).has('wait');
  if (me === null) {
    const e = meQ.error as ApiError | null;
    return <Login reason={waiting ? t('账号尚未启用：没有对应的人员档案，或者账号已停用。已通知人事岗，确认后即可登录。') : e && e.status !== 401 ? e.message : undefined} />;
  }

  const shell: ShellState = { me, inTopic, hrNav: hrQ.data?.[0] ?? NO_HR, canNotice: !!noticeQ.data?.[0]?.can_notice, finmeet: !!finmeetQ.data?.[0]?.member, yearReport, liveKind };
  const navMe = { ...me, can_notice: shell.canNotice, finmeet: shell.finmeet, year_report: yearReport }, front = sideNav(navMe), back = backNav(navMe, inTopic);
  shell.side = sideOf(routeInfo(route, shell).nav, front, back, readSide());
  shellNow.current = shell;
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

// 工具栏的页名跟侧栏走；总览的页名是板块的名字
const NAV_TITLE: Record<string, string> = { '/s-center': t('总览'), '/s-research': t('研究'), '/s-people': t('人事'), '/s-finance': t('财务'), '/research': t('研究'), '/research/all': t('研究目录'), '/research/apply': t('立项'), '/apply': t('课题立项'), '/outcome/arr': t('投稿'), '/promotion': t('宣传'),
  '/budget-year': t('预算'), '/requests': t('单据'), '/funds': t('项目'), '/resource': t('资源'), '/staff': t('工资') };

function Frame({ shell, route, pageKey, siteName, projects, tags, children }: { shell: ShellState; route: string; pageKey: string; siteName: string | null; projects?: Project[]; tags?: ProjectTag[]; children: ReactNode }) {
  const { me, inTopic, hrNav } = shell;
  const mobile = useIsMobile();
  const info = routeInfo(route, shell);
  const { title: pageTitle, current, nav, navMe, topicR, unitR } = info, side = shell.side ?? 'front';
  const mine = useMemo(() => mineItems(me.id, projects, tags), [me.id, projects, tags]);
  const [front, back] = useMemo(() => [sideNav(navMe), backNav(navMe, inTopic)], [navMe.perms, navMe.scoped, navMe.can_notice, navMe.finmeet, navMe.year_report, inTopic]);   // eslint-disable-line react-hooks/exhaustive-deps
  const items = side === 'back' ? back : front, owner = sideOwner(nav, items);
  useEffect(() => { if (back.length) saveSide(side); }, [side, back.length]);
  const flip = (to: Side) => go(to === 'back' ? landing(navMe, back) : '/');
  // 「决定」上的数：等本人决定和等本人核对的件数，只在后台、只有这一项有数
  const decQ = useQuery({ ...viewQuery<{ status: string; can_decide: boolean; can_check: boolean }>('center_decision'), enabled: side === 'back' && back.some((x) => x.key === 'decide') });
  const wait = (decQ.data ?? []).filter((d) => d.can_check || (d.can_decide && d.status === 'open')).length;
  // 手机上没有侧栏，年终报告放在头像菜单里
  const menu: Page[] = [...(mobile && navMe.year_report ? [['/year-report', yearName(navMe.year_report)] as Page] : []), ...menuPages(navMe)];
  const search = useMemo(() => {
    // 投稿池只在后台：人在科研一边时搜不到
    const groups = searchPages(navMe, inTopic, hrNav).map((g) => (side === 'back' ? g : { ...g, pages: g.pages.filter(([to]) => to !== '/outcome/arr') }));
    // 别的研究单元：本人今天就读得到的（没结束、已成立的），从搜索找得到（1.20.35 起科研一边不再列全中心的目录）
    const waiting = new Set((tags ?? []).filter((x) => x.proposed).map((x) => x.id)), own = new Set(mine.flatMap((m) => m.ids));
    const units = (projects ?? []).filter((p) => p.layer === 'paper' && p.active && p.unit_status !== 'ended' && !waiting.has(p.id) && !own.has(p.id)).map((p): [string, string] => [`/unit/${p.id}`, [p.name, p.owner_name].filter(Boolean).join(' · ')]);
    return { groups: [...(mine.length ? [{ section: t('我的'), pages: mine.map((m): [string, string] => [m.href, m.label]) }] : []), ...groups, ...(units.length ? [{ section: t('研究单元'), pages: units }] : [])],
      applies: (projects ?? []).some((p) => p.layer === 'paper' && p.active && p.owner_id === me.id && p.unit_status !== 'ended' && !waiting.has(p.id)) };
  }, [projects, tags, me.id, side, navMe.perms, navMe.scoped, navMe.has_salary, navMe.can_notice, navMe.finmeet, navMe.year_report, inTopic, hrNav, mine]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 课题页、研究单元主页：本人的那一项在「我的」里高亮，标题用它的名字
  const mineHit = topicR ? mine.find((m) => m.kind === 'topic' && m.ids.includes(topicR.id)) : unitR ? mine.find((m) => m.kind === 'unit' && m.ids.includes(unitR[1])) : undefined;
  // 课题、研究单元页的工具栏只写「课题」「研究单元」，对象名由页面自己的标题显示，不重复
  // 财务一组（改版第三块）：工具栏的页名跟侧栏走（单据、库、预算、工资）；本人的工资条叫「工资条」
  const finTitle = NAV_TITLE[nav] ?? (current === '/salary' ? t('工资条') : undefined);
  const title = current === '/' ? t('首页') : topicR ? t('课题') : unitR ? t('研究单元') : mineHit?.label ?? finTitle ?? pageTitle;
  const [defaultOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= SIDE_OPEN_AT);
  return (
    <TooltipProvider delayDuration={300}>
      <SearchProvider value={search}>
        <ToolsProvider>
          <SidebarProvider defaultOpen={defaultOpen} className="zz-shell">
            <AppSidebar items={items} owner={owner} mine={side === 'back' ? [] : mine} mineOn={side === 'back' ? null : mineHit?.href ?? null} home={side === 'back' ? landing(navMe, back) : '/'} count={{ decide: wait }} siteName={siteName} pageKey={pageKey} mark={<Mark size={18} />} />
            <SidebarInset className="min-w-0 bg-transparent">
              <PaletteTrialBar />
              <Toolbar me={me} title={title} menu={menu} mobile={mobile} side={back.length ? side : undefined} onSide={flip} />
              <main data-shell-title="" className="mx-auto w-full min-w-0 max-w-[1480px] flex-1 px-4 pb-[calc(96px+env(safe-area-inset-bottom))] md:px-8 md:pb-12">
                <PageGuard key={pageKey}><Suspense fallback={<Wait />}>{children}</Suspense></PageGuard>
              </main>
              <FeedbackHost me={me} title={pageTitle} />
              <TabBar key={side} side={side} items={items} mine={side === 'back' ? [] : mine} active={(side === 'back' ? undefined : mineHit?.href) ?? owner.top} />
            </SidebarInset>
          </SidebarProvider>
          <Toaster position="top-center" richColors closeButton />
        </ToolsProvider>
      </SearchProvider>
    </TooltipProvider>
  );
}
