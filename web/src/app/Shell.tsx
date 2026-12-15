// 外壳：登录、边栏六组、顶栏、窄屏抽屉与底部入口、反馈按钮、全站名称与配色、登录即签到、新人信息收集的跳转。
// 与原来 main.tsx 的 PortalApp 一样的行为和样式类（styles.css），只是地址在路径上、数据经 TanStack Query 取。
import { Component, Suspense, createContext, lazy, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { ApiError, logout, markPresence, queryClient, rpc, viewKey, viewQuery, type Me, type Project, type ProjectTag } from '../api';
import { ActionDialog, ROLE, today } from '../ui';
import { routeInfo, useMoved, type ShellState } from '../main';
import type { HrNav } from '../nav';
import { applySitePalette } from '../palettes';
import { PaletteTrialBar } from '../pages/Palette';
import { FeedbackButton } from '../feedback';
import { LangSwitch, t, tn } from '../i18n';
import { go } from '../bridge';

declare const __APP_VERSION__: string;
const TabBar = lazy(() => import('../pages/MyHome').then((m) => ({ default: m.TabBar })));

// 标志：甲骨文「正」，上为囗（城邑），下为止（脚）
export const Mark = () => (
  <svg viewBox="0 0 160 160" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round">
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
export class PageGuard extends Component<{ children: ReactNode }, { err: Error | null }> {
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

// 各页从这里拿登录信息和导航状态
const ShellCtx = createContext<ShellState | null>(null);
export const useShell = () => { const s = useContext(ShellCtx); if (!s) throw new Error('useShell 须在外壳里用'); return s; };

const NO_HR: HrNav = { manage: false, recruit: false, calendar: false, onboarding: false, personnel: false, exits: false };
const ME_FRESH = 60_000;   // 本人信息和人事入口：切换页面、回到窗口时刷新，但一分钟内刷过的不再取（0612，减轻数据库负担）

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

  const [open, setOpen] = useState(false);   // 窄屏上的导航抽屉
  const [scholar, setScholar] = useState(false);   // 填写本人的谷歌学术主页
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
  // 换页：收起抽屉、回到页首（研究单元主页里切换标签不算换页）
  const pageKey = route.replace(/^(\/unit\/[^/?]+)\/[a-z]+$/, '$1');
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [pageKey]);

  const moved = useMoved(route, me);
  if (me === undefined || moved) return <p className="empty">{t('加载中…')}</p>;
  const waiting = new URLSearchParams(location.search).has('wait');
  if (me === null) {
    const e = meQ.error as ApiError | null;
    return <Login reason={waiting ? t('账号尚未启用：没有对应的人员档案，或者账号已停用。已通知人事岗，确认后即可登录。') : e && e.status !== 401 ? e.message : undefined} />;
  }

  const shell: ShellState = { me, inTopic, hrNav: hrQ.data?.[0] ?? NO_HR, canNotice: !!noticeQ.data?.[0]?.can_notice, finmeet: !!finmeetQ.data?.[0]?.member, liveKind };
  const { groups, current, inGroup, group, title, canUse } = routeInfo(route, shell);
  const link = ([to, label]: [string, string]) => <a key={to} href={to} className={current === to ? 'on' : ''} aria-current={current === to ? 'page' : undefined}>{label}</a>;
  const setMe = (m: Me) => queryClient.setQueryData(viewKey('me'), [m]);
  return (
    <ShellCtx.Provider value={shell}>
      <div className={`shell${open ? ' nav-open' : ''}`}>
        <aside className="sb" ref={sbRef}>
          <a className="brand" href="/"><i aria-hidden="true"><Mark /></i><span><b>{siteName && siteName !== '正则' ? siteName : t('正则')}</b><span>{t('CLAIN 中台')}</span></span></a>
          <nav aria-label={t('导航')}>
            {groups.map((g) => (
              <div className={`sg${inGroup(g) ? ' cur' : ''}`} key={g.key}>
                <a className={`sg-h${g.home === current ? ' on' : ''}`} href={g.home} aria-current={g.home === current ? 'page' : undefined}><b>{g.label}</b><i>{t('纵览')}</i></a>
                {g.note && <div className="sg-n">{g.note}</div>}
                {g.pages.map(link)}
              </div>
            ))}
          </nav>
          <div className="who">
            {me.avatar_url && <img className="avatar" src={me.avatar_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
            <span><b>{me.name}</b><span>{me.rank_label ?? ROLE[me.role]}</span></span>
            <button className="ghost sm" onClick={() => setScholar(true)} title={me.scholar_url ?? t('填写本人的谷歌学术主页')}>{t('学术主页')}</button>
            <button className="ghost sm" onClick={() => go('/profile/self')} title={t('补充本人资料并同步人员档案')}>{t('信息收集')}</button>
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
          <main key={pageKey}><PageGuard key={pageKey}><Suspense fallback={<p className="empty">{t('加载中…')}</p>}>{children}</Suspense></PageGuard></main>
          <FeedbackButton me={me} title={title} />
          {/* 窄屏底部五个入口（0619 任务面板）：面板、任务、提交、单元、我的 */}
          <Suspense fallback={null}><TabBar current={current} route={route} canUse={canUse} /></Suspense>
          <footer className="ft"><span>{t('项目 · 经费卡 · 课题 · 研究单元')}</span><span>{t('决算数以学校正式入账为准')}</span></footer>
        </div>
      </div>
    </ShellCtx.Provider>
  );
}
