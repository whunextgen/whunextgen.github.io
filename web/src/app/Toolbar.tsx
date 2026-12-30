// 工具栏（改版 12-16）：左边是标题加一行状态，右边依次是分组按钮、搜索、主操作、反馈、头像。不再有面包屑。
// 分组按钮和主操作由页面经 useToolbar 放进来（每个屏幕只有一个主操作，放在末端）；页面没给的不显示。
// 窄屏（手机）：上面一排玻璃圆钮，下面是大标题和状态，随内容滚动。
// 头像菜单：本人的页、外观（浅色 / 深色 / 跟随系统）、文字大小四档、键盘快捷键、使用指南、语言、退出。
// 快捷键：⌘K 搜索、J/K 在列表里上下、↩ 打开、⌘↩ 主操作、⌘[ 返回、⌘/ 快捷键一览。
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Award, BookOpen, Bot, PanelBottom, CircleUser, GraduationCap, Keyboard, Languages, LogOut, MessageSquare, Route, UserRound, Wallet } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useQuery } from '@tanstack/react-query';
import { logout, queryClient, rpc, viewKey, viewQuery, type Me } from '../api';
import type { ArrCycle } from '../arr';
import { openPools } from '../native/outcome/applyCore';
import { ROLE } from '../base';
import { lang, setLang, t } from '../i18n';
import { autoBack, backTo, go, goBack, nameStep, stepBack, stepUp } from '../bridge';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { openFeedback } from '../feedback';
import { useTheme, type Theme } from '@/lib/theme';
import { TEXT_SIZES, useTextSize, type TextSize } from '@/lib/textSize';
import type { Page, Side } from '../nav';
import { ActDialog, Button, Segmented, Face } from '@/native/kit';
import { BackIcon, NextIcon, SearchIcon } from '@/native/icons';

// 手机：头像菜单「标签栏」发这个事件，打开标签栏的自选（app/TabBar.tsx）
export const TABS_EDIT = 'zz-tabs-edit';

declare const __APP_VERSION__: string;

// ---------- 页面放进工具栏的东西 ----------
// title：页面自己的标题（单元名、稿件名），不给的用导航里的页名；back：手机左上角的返回，到上一层
export interface Tools { status?: ReactNode; group?: ReactNode; primary?: ReactNode; title?: string; beside?: ReactNode; back?: { label: string; href: string } }   // beside：紧跟在标题后面的小按钮，如「修改名称」
// 搜索开没开也放在这里：工具栏的搜索框、手机标签栏末端的搜索钮、⌘K 开的是同一个
const ToolsCtx = createContext<{ tools: Tools; setTools: (t: Tools) => void; search: boolean; setSearch: (o: boolean) => void } | null>(null);
export function ToolsProvider({ children }: { children: ReactNode }) {
  const [tools, setTools] = useState<Tools>({});
  const [search, setSearch] = useState(false);
  const v = useMemo(() => ({ tools, setTools, search, setSearch }), [tools, search]);
  return <ToolsCtx.Provider value={v}>{children}</ToolsCtx.Provider>;
}
// 页面调用：useToolbar({ status: '4 件事等你', primary: <Button data-primary-action …/> })。离开页面时清掉。主操作的按钮加 data-primary-action，⌘↩ 就点它
export function useToolbar(tools: Tools, deps: unknown[] = []) {
  const ctx = useContext(ToolsCtx);
  useEffect(() => {
    ctx?.setTools(tools);
    return () => ctx?.setTools({});
  }, deps);   // eslint-disable-line react-hooks/exhaustive-deps
}
const useTools = () => useContext(ToolsCtx)?.tools ?? {};
export const useSearch = () => { const c = useContext(ToolsCtx); return [c?.search ?? false, c?.setSearch ?? (() => {})] as const; };

// 默认的状态行：北京时间的今天
const todayLine = () => new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', weekday: 'short' }).format(new Date());

// 玻璃圆钮（控件层）
const glassBtn = 'glass rounded-full hover:bg-fill-2';

export function Toolbar({ me, title: pageTitle, menu, mobile, side, onSide }: { me: Me; title: string; menu: Page[]; mobile: boolean; side?: Side; onSide: (s: Side) => void }) {
  const tools = useTools();
  const title = tools.title ?? pageTitle;
  const own = tools.back && backTo(tools.back), auto = own ? undefined : autoBack(), back = own ?? (auto?.label ? auto : undefined), goUp = () => (tools.back ? goBack(tools.back.href) : stepUp());
  useEffect(() => { nameStep({ page: title }); });
  const [search, setSearch] = useSearch();
  const [keys, setKeys] = useState(false);
  useShortcuts(setSearch, setKeys);
  const status = tools.status ?? todayLine();
  // 工具栏里有分栏时，窄一点的电脑上搜索只留图标，不把标题和头像挤出去
  const narrow = tools.group ? 'w-8 justify-center min-[1440px]:w-52 min-[1440px]:px-3' : 'w-44 px-3 lg:w-52', hide = tools.group ? 'max-[1439px]:hidden' : '';
  // 科研 | 后台：只给有后台页的人（side 有值）。手机上在左上角，有返回时让给返回
  const swap = side && <Segmented label={t('科研或后台')} value={side} onChange={onSide} options={[['front', t('科研')], ['back', t('后台')]]} className="max-md:w-36" />;
  const right = (
    <div className="flex shrink-0 items-center gap-2">
      {tools.group && <div className="glass flex h-8 items-center gap-px rounded-full px-px max-md:h-11 [&_[data-slot=button]]:h-7 [&_[data-slot=button]]:rounded-full max-md:[&_[data-slot=button]]:h-11">{tools.group}</div>}
      {!mobile && swap}
      {/* 手机上搜索在标签栏末端的圆钮 */}
      {!mobile && <Button kind="quiet" onClick={() => setSearch(true)} className={cn('glass rounded-full font-normal text-muted-foreground', narrow)} aria-label={t('搜索')} aria-keyshortcuts="Meta+K">
            <SearchIcon aria-hidden /><span className={cn('flex-1 text-left', hide)}>{t('搜索')}</span><kbd className={cn('text-small', hide)}>⌘K</kbd>
        </Button>}
      {tools.primary && <div className="contents [&_[data-slot=button]]:rounded-full">{tools.primary}</div>}
      {/* 反馈：每一页都在，弹出表单并记下当前页面；表单里有到「反馈」页的链接 */}
      <Button kind="quiet" size="icon" onClick={() => openFeedback()} className={glassBtn} title={t('反馈')} aria-label={t('反馈')}><MessageSquare aria-hidden className={mobile ? 'size-5' : 'size-4'} /></Button>
      <UserMenu me={me} menu={menu} onKeys={() => setKeys(true)} mobile={mobile} />
    </div>
  );
  return (
    <>
      {mobile ? (
        <>
          <header className="sticky top-0 z-20 flex h-14 items-center justify-end gap-2 px-4 pt-[env(safe-area-inset-top)]">
            {back && <Button kind="quiet" data-auto-back={own ? undefined : ''} onClick={goUp} className={cn(glassBtn, 'mr-auto min-w-0 shrink gap-1 pr-4 pl-2 font-normal max-md:px-3')} aria-label={t('返回{0}', { 0: back.label })}>
              <BackIcon aria-hidden className="size-5" /><span className="truncate">{back.label}</span></Button>}
            {!back && swap && <div className="mr-auto">{swap}</div>}
            {right}</header>
          <div className="px-4 pb-2">
            <div className="flex items-start justify-between gap-2"><h1 className="min-w-0 text-large font-bold tracking-tight">{title}</h1>{tools.beside}</div>
            <p className="text-sub text-muted-foreground">{status}</p>
          </div>
        </>
      ) : (
        <header className="sticky top-0 z-20 flex h-13 shrink-0 items-center gap-3 bg-background/80 px-3 backdrop-blur-xl after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3.5 after:bg-gradient-to-b after:from-background/80 after:to-transparent md:px-4">
          <SidebarTrigger className="size-8 text-muted-foreground" aria-label={t('收起或展开侧栏')} />
          {back && <Button kind="quiet" data-back="" data-auto-back={own ? undefined : ''} onClick={goUp} className="-ml-1 max-w-48 gap-1 rounded-full pr-3 pl-1 font-normal text-muted-foreground hover:text-foreground" aria-label={t('返回{0}', { 0: back.label })} title="⌘[">
            <BackIcon aria-hidden /><span className="truncate">{back.label}</span></Button>}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="flex min-w-0 flex-col justify-center leading-tight">
              <b className="truncate text-title font-bold">{title}</b>
              <span className="truncate text-small text-muted-foreground">{status}</span>
            </div>
            {tools.beside}
          </div>
          {right}
        </header>
      )}
      <SearchDialog open={search} onOpenChange={setSearch} />
      <KeysDialog open={keys} onOpenChange={setKeys} />
    </>
  );
}

// ---------- 搜索（⌘K）：页面、本人的课题和研究单元 ----------
// applies：本人负责着研究单元，搜得到「申请投稿」和正在收投稿的投稿池
export interface SearchSource { groups: { section: string; pages: Page[] }[]; applies?: boolean }
const SearchCtx = createContext<SearchSource>({ groups: [] });
export const SearchProvider = SearchCtx.Provider;
export const SearchContext = SearchCtx;

export function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { groups: base, applies } = useContext(SearchCtx);
  const pools = useQuery({ ...viewQuery<ArrCycle>('arr_cycle'), enabled: open && !!applies }).data, free = applies && pools ? openPools(pools) : [];
  const groups = free.length ? [{ section: t('投稿'), pages: [['/research?apply=1', t('申请投稿')], ...free.map((c): Page => [`/research?apply=${encodeURIComponent(c.name)}`, t('申请投 {0}', { 0: c.title })])] as Page[] }, ...base] : base;
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title={t('搜索')} description={t('输入页面、课题或研究单元的名字')}>
      <Command>
      <CommandInput placeholder={t('搜索页面、课题、研究单元…')} />
      <CommandList className="max-h-[60dvh]">
        <CommandEmpty>{t('没有找到')}</CommandEmpty>
        {groups.map((g) => (
          <CommandGroup key={g.section} heading={g.section}>
            {g.pages.map(([href, label]) => (
              <CommandItem key={href} value={`${g.section} ${label} ${href}`} onSelect={() => { onOpenChange(false); go(href); }}>
                {label}<span className="ml-auto truncate text-small text-muted-foreground">{href === '/' ? '' : href.split('?')[0]}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      </Command>
    </CommandDialog>
  );
}

// ---------- 快捷键 ----------
export const SHORTCUTS: [string, string][] = [
  ['⌘K', t('搜索')], ['J / K', t('在列表里下移、上移')], ['↩', t('打开选中的一行')], ['⌘↩', t('主操作（工具栏末端的按钮）')], ['⌘[', t('返回')], ['⌘/', t('快捷键一览')],
];
const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
// 列表里可以上下移的行：页面标了 data-row 的；没标的，取内容区里列表项、表格行里的第一个链接
const rows = () => {
  const marked = [...document.querySelectorAll<HTMLElement>('main [data-row]')];
  if (marked.length) return marked;
  return [...document.querySelectorAll<HTMLElement>('main li, main tr')].map((r) => r.querySelector<HTMLElement>('a[href]')).filter((a): a is HTMLElement => !!a && a.offsetParent !== null);
};
function useShortcuts(setSearch: (o: boolean) => void, setKeys: (o: boolean) => void) {
  const onSearch = () => setSearch(true), onKeys = () => setKeys(true);
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); onSearch(); return; }
      if (mod && e.key === '/') { e.preventDefault(); onKeys(); return; }
      if (document.querySelector('[role=dialog]')) return;   // 弹层开着时不抢键
      if (mod && e.key === '[') { e.preventDefault(); stepBack(); return; }
      if (mod && e.key === 'Enter') {
        const p = document.querySelector<HTMLElement>('[data-primary-action]');
        if (p && !typing(e.target)) { e.preventDefault(); p.click(); }
        return;
      }
      if (mod || e.altKey || typing(e.target)) return;
      if (e.key === 'j' || e.key === 'k') {
        const list = rows();
        if (!list.length) return;
        const i = list.findIndex((r) => r === document.activeElement || r.contains(document.activeElement));
        const next = list[Math.max(0, Math.min(list.length - 1, i < 0 ? 0 : i + (e.key === 'j' ? 1 : -1)))];
        if (!next.hasAttribute('tabindex') && !/^(A|BUTTON)$/.test(next.tagName)) next.tabIndex = -1;
        next.focus(); next.scrollIntoView({ block: 'nearest' });
        e.preventDefault();
      }
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, [setSearch, setKeys]);   // eslint-disable-line react-hooks/exhaustive-deps
}
function KeysDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>{t('键盘快捷键')}</DialogTitle><DialogDescription>{t('Windows 上 ⌘ 换成 Ctrl。在输入框里时 J、K 照常打字。')}</DialogDescription></DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-body">
          {SHORTCUTS.map(([k, v]) => <div key={k} className="contents"><dt><kbd className="rounded-md bg-muted px-2 py-1 text-sub">{k}</kbd></dt><dd>{v}</dd></div>)}
        </dl>
      </DialogContent>
    </Dialog>
  );
}

// ---------- 头像菜单 ----------
const MENU_ICON: Record<string, typeof CircleUser> = { '/mine': Award, '/path': Route, '/account': CircleUser, '/salary': Wallet, '/agent': Bot, '/guide': BookOpen };
const THEMES: [Theme, string][] = [['light', t('浅色')], ['dark', t('深色')], ['system', t('跟随系统')]];
const SIZE_NAME: Record<TextSize, string> = { 1: t('小'), 2: t('标准'), 3: t('大'), 4: t('特大') };

function UserMenu({ me, menu, onKeys, mobile }: { me: Me; menu: Page[]; onKeys: () => void; mobile: boolean }) {
  const [scholar, setScholar] = useState(false);
  const { theme, setTheme } = useTheme();
  const { textSize, setTextSize } = useTextSize();
  const setMe = (m: Me) => queryClient.setQueryData(viewKey('me'), [m]);
  const role = me.rank_label ?? ROLE[me.role];
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button kind="quiet" size="icon" className={glassBtn} aria-label={t('本人：{name}', { name: me.name })}>
            <Face who={{ name: me.name, avatar: me.avatar_url }} className={cn('[&_[data-slot=avatar-fallback]]:bg-transparent', mobile ? 'size-10' : 'size-7')} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-72 rounded-xl p-2" align="end" sideOffset={8}>
          <DropdownMenuLabel className="font-normal"><b className="block text-body">{me.name}</b><span className="text-small text-muted-foreground">{role}</span></DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {menu.map(([href, label]) => { const I = MENU_ICON[href] ?? NextIcon; return <DropdownMenuItem key={href} asChild><a href={href}><I />{label}</a></DropdownMenuItem>; })}
            <DropdownMenuItem onSelect={() => setScholar(true)} title={me.scholar_url ?? t('填写本人的谷歌学术主页')}><GraduationCap />{t('学术主页')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => go('/people/me')} title={t('本人的资料、研究单元、考核和经历')}><UserRound />{t('我的档案')}</DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <div className="px-2 pt-1 pb-2" onKeyDown={(e) => e.stopPropagation()}>
            <div className="mb-2 text-small text-muted-foreground" aria-hidden>{t('外观')}</div>
            <Segmented label={t('外观')} value={theme} onChange={setTheme} options={THEMES} className="w-full" />
            <label className="mt-3 mb-1 block text-small text-muted-foreground" htmlFor="zz-text-size">{t('文字大小')} · {SIZE_NAME[textSize]}</label>
            <div className="flex items-center gap-2">
              <span aria-hidden className="text-small">A</span>
              <input id="zz-text-size" type="range" min={1} max={4} step={1} value={textSize} list="zz-text-ticks" className="h-1 flex-1 accent-brand"
                aria-valuetext={SIZE_NAME[textSize]} onChange={(e) => setTextSize(Number(e.target.value) as TextSize)} />
              <datalist id="zz-text-ticks">{TEXT_SIZES.map((v) => <option key={v} value={v} />)}</datalist>
              <span aria-hidden className="text-title">A</span>
            </div>
          </div>
          <DropdownMenuSeparator />
          {mobile && <DropdownMenuItem onSelect={() => dispatchEvent(new Event(TABS_EDIT))}><PanelBottom />{t('标签栏')}</DropdownMenuItem>}
          {!mobile && <DropdownMenuItem onSelect={onKeys}><Keyboard />{t('键盘快捷键')}<kbd className="ml-auto text-small text-muted-foreground">⌘/</kbd></DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => setLang(lang === 'en' ? 'zh' : 'en')}><Languages />{lang === 'en' ? '中文' : 'English'}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => logout().finally(() => location.reload())}><LogOut />{t('退出')}</DropdownMenuItem>
          <div className="px-2 pt-1 pb-1 text-small text-muted-foreground tabular-nums">{t('正则 v')}{__APP_VERSION__}</div>
        </DropdownMenuContent>
      </DropdownMenu>
      {scholar && <ActDialog title={t('谷歌学术主页')} submitLabel={t('保存')}
        hint={t('填写本人谷歌学术个人主页的链接，课题列表和成员名单里随姓名显示。留空即清除。')}
        fields={[{ name: 'url', label: t('链接，形如 https://scholar.google.com/citations?user=…'), value: me.scholar_url ?? '', required: false }]}
        onSubmit={(v) => rpc('set_scholar_url', { url: v.url }).then(() => setMe({ ...me, scholar_url: v.url.trim() || null }))}
        onClose={() => setScholar(false)} />}
    </>
  );
}

