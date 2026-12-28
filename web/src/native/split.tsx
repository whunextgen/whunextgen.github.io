// 分栏页的共用部件（12-23 第二次审）：电脑上左边是目录、右边直接是内容，选中的一行保持高亮；
// 手机上先是目录，点一行进入一页，左上返回，不弹层。每一项、每一层都有自己的地址，浏览器的返回键照常可用。
//   SplitView  目录加内容；value 为空表示停在目录这一层（只有手机会停在这里，电脑显示默认那一项）
//   PaneHead   内容的标题和按钮；back 是上一层（电脑上写在标题上方，手机上由工具栏左上角的返回承担）
//   Facts      一组「名称：值」；Stats 几个数；MenuButton 一个按钮里的几种办法
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button, buttonVariants } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { backTo, goBack, nameStep } from '../bridge';
import { Group, GroupRow } from './group';
import { NavRow } from './list';

// 手机上每一层都写自己的标题、左上角返回：内容页经 PaneHead 报上来，页面（研究单元、成果）放进工具栏
export interface PageInfo { title: string; back?: Back }
const PageCtx = createContext<(p: PageInfo | null) => void>(() => {});
export const PageScope = PageCtx.Provider;

export interface PaneItem { key: string; label: string; sub?: ReactNode; href: string }
// 目录分段（安排页的名单）：每段一个小标题、一个数，右边可放一个按钮；head 放在最上面（搜索框）
export interface PaneSection { label: string; note?: ReactNode; action?: ReactNode; items: PaneItem[]; empty: ReactNode }
export interface Back { label: string; href: string }

export function SplitView({ items, sections, value, label, top, head, children }: { items: PaneItem[]; sections?: PaneSection[]; value: string | null; label: string; top?: ReactNode; head?: ReactNode; children: ReactNode }) {
  const mobile = useIsMobile();
  const title = (s: PaneSection) => <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 px-1"><h2 className="text-sub font-semibold text-muted-foreground">{s.label}</h2>
    {s.note && <span className="text-small text-muted-foreground tabular-nums">{s.note}</span>}{s.action && <span className="ml-auto">{s.action}</span>}</div>;
  if (mobile) {
    if (value !== null) return <div className="pb-6">{children}</div>;
    const list = (xs: PaneItem[]) => <Group>{xs.map((x) => <NavRow key={x.key} title={x.label} sub={x.sub} href={x.href} strong />)}</Group>;
    return <div className="space-y-5 pt-2 pb-6">{top}{head}
      <nav aria-label={label} className="space-y-5">{sections ? sections.map((s) => <section key={s.label} className="space-y-1.5">{title(s)}{s.items.length ? list(s.items) : <p className="px-1 text-sub text-muted-foreground">{s.empty}</p>}</section>) : list(items)}</nav>
    </div>;
  }
  const line = (x: PaneItem) => <a key={x.key} href={x.href} data-row="" aria-current={x.key === value ? 'page' : undefined}
    className={cn('block rounded-xl px-3.5 py-2.5 transition-colors', x.key === value ? 'bg-[var(--zz-fill-2)]' : 'hover:bg-[var(--zz-fill)]')}>
    <span className={cn('block text-body', x.key === value ? 'font-semibold' : 'font-medium')}>{x.label}</span>
    {x.sub && <span className="block text-small text-muted-foreground">{x.sub}</span>}
  </a>;
  return (
    <div className="mx-auto grid max-w-[1320px] grid-cols-[minmax(210px,3fr)_minmax(0,8fr)] items-start gap-6 pt-4 pb-8 xl:gap-8">
      {/* 名单长的（分段的）自己滚动，选中的人始终在右边 */}
      <nav aria-label={label} className={cn('sticky top-17 space-y-0.5', sections && 'max-h-[calc(100dvh-5.5rem-var(--split-above,0rem))] space-y-4 overflow-y-auto p-1 pr-2')}>
        {head}
        {sections ? sections.map((s) => <section key={s.label} className="space-y-0.5">{title(s)}{s.items.length ? s.items.map(line) : <p className="px-3.5 py-2 text-sub text-muted-foreground">{s.empty}</p>}</section>) : items.map(line)}
      </nav>
      <section aria-label={(sections ? sections.flatMap((s) => s.items) : items).find((x) => x.key === value)?.label} className="min-w-0">{children}</section>
    </div>
  );
}

// 返回：从哪一页来就写哪一页的名字，回去还是原样（见 bridge.ts）；直接打开的回上一层
const BackLink = ({ back }: { back: Back }) => {
  const [to] = useState(() => backTo(back));
  return <a href={to.href} data-back="" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); goBack(back.href); }}
    className="-ml-1 mb-2 inline-flex items-center gap-0.5 text-sub text-muted-foreground hover:text-foreground"><ChevronLeft aria-hidden className="size-4" />{to.label}</a>;
};

// 手机上标题已在工具栏里，这里只留说明和按钮
export function PaneHead({ title, sub, actions, back }: { title: string; sub?: ReactNode; actions?: ReactNode; back?: Back }) {
  const mobile = useIsMobile(), report = useContext(PageCtx);
  useEffect(() => { if (back) nameStep({ name: title }); report({ title, back }); return () => report(null); }, [title, back?.href]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (mobile && !sub && !actions) return null;
  return (
    <header className="mb-4">
      {!mobile && back && <BackLink key={back.href} back={back} />}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        {!mobile && <h2 className="min-w-0 flex-1 text-title font-semibold">{title}</h2>}
        {mobile && sub && <p className="w-full text-sub text-muted-foreground">{sub}</p>}
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {!mobile && sub && <p className="mt-0.5 text-sub text-muted-foreground">{sub}</p>}
    </header>
  );
}

// 一节的小标题，右边放这一节的按钮
export const SectionHead = ({ children, note, actions, id }: { children: ReactNode; note?: ReactNode; actions?: ReactNode; id?: string }) => (
  <div id={id} className="mt-7 mb-2 flex min-h-7 scroll-mt-20 flex-wrap items-center gap-x-3 gap-y-1.5 px-1">
    <h3 className="text-body font-semibold">{children}</h3>
    {note && <span className="text-small text-muted-foreground tabular-nums">{note}</span>}
    {actions && <div className="ml-auto flex flex-wrap gap-2">{actions}</div>}
  </div>
);

export type Fact = [string, ReactNode];
export function Facts({ rows, className }: { rows: Fact[]; className?: string }) {
  const shown = rows.filter(([, v]) => v != null && v !== false && v !== '');
  if (!shown.length) return null;
  return <Group className={className}>{shown.map(([k, v]) => <GroupRow key={k} className="items-start py-2.5"><span className="w-24 shrink-0 text-muted-foreground">{k}</span><span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{v}</span></GroupRow>)}</Group>;
}

export interface StatItem { label: string; value: ReactNode; sub?: ReactNode; href?: string }
export function Stats({ items }: { items: StatItem[] }) {
  return <div className={cn('grid grid-cols-2 gap-3', items.length > 3 ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>{items.map((x) => {
    const body = <>
      <span className="flex items-center text-small text-muted-foreground">{x.label}{x.href && <ChevronRight aria-hidden className="ml-auto size-4 text-[var(--zz-label-3)]" />}</span>
      <b className="mt-0.5 block text-[22px] leading-tight font-semibold tracking-tight break-words tabular-nums">{x.value}</b>
      {x.sub && <span className="mt-0.5 block text-small text-muted-foreground">{x.sub}</span>}
    </>;
    const cls = 'block min-w-0 rounded-xl bg-card px-3.5 py-3 ring-1 ring-[var(--zz-sep)]';
    return x.href ? <a key={x.label} href={x.href} className={cn(cls, 'transition-colors hover:bg-[var(--zz-fill)]')}>{body}</a> : <div key={x.label} className={cls}>{body}</div>;
  })}</div>;
}

// 操作一律是按钮，不带箭头
export const Btn = ({ children, onClick, href, disabled }: { children: ReactNode; onClick?: () => void; href?: string; disabled?: boolean }) => (href
  ? <a href={href} className={buttonVariants({ variant: 'secondary' })}>{children}</a>
  : <Button type="button" variant="secondary" onClick={onClick} disabled={disabled}>{children}</Button>);

// 同一件事有几种办法：一个按钮，按下去选；办不了的那一种写明原因
export interface MenuAct { label: string; sub?: ReactNode; onClick?: () => void; disabled?: boolean }
export function MenuButton({ label, acts, primary }: { label: string; acts: MenuAct[]; primary?: boolean }) {
  if (!acts.length) return null;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>{primary ? <Button type="button" data-primary-action="" className="h-8 rounded-full px-4">{label}<ChevronDown aria-hidden /></Button> : <Button type="button" variant="secondary">{label}<ChevronDown aria-hidden /></Button>}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto max-w-80 min-w-52">
        {acts.map((a) => <DropdownMenuItem key={a.label} disabled={a.disabled} onSelect={a.onClick} className="px-2.5 py-2">
          <span><span className="block text-body">{a.label}</span>{a.sub && <span className="block text-small text-muted-foreground">{a.sub}</span>}</span>
        </DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// 空的时候：一句话加一个能做的按钮
export const Blank = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-col items-start gap-3 rounded-xl bg-card px-4 py-5 text-sub text-muted-foreground ring-1 ring-[var(--zz-sep)]"><p>{children}</p>{action}</div>
);
