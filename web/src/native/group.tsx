// 内容层的几块：分组、行、小标题、空状态、说明条、要点、大数、状态、标签、头像。
// 平实：白底圆角加一条细线，不用阴影和渐变；朱红只给进度、勾和主操作。留白由这里定，页面不再自己写内外边距。
import type { HTMLAttributes, MouseEvent, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { AlertIcon, DownIcon, NextIcon, OffIcon, OkIcon, TodoIcon, WaitIcon } from './icons';

type Div = { children?: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>;

// ---------- 分组 ----------
export const Group = ({ children, className, ...p }: Div) => <div className={cn('overflow-hidden rounded-xl bg-card ring-1 ring-sep', className)} {...p}>{children}</div>;
// 不是一行一行的内容（图、表单、一段话）放在 Card 里，四边各留 16
export const Card = ({ children, className, ...p }: Div) => <Group className={cn('p-4', className)} {...p}>{children}</Group>;

// 行的外框；内容特别的自己往里放，一般用下面的 ListRow
const LINE = 'flex min-h-12 w-full items-center gap-3 border-b border-sep px-4 py-3 text-left last:border-b-0';
export const GroupRow = ({ children, className, ...p }: Div) => <div className={cn(LINE, className)} {...p}>{children}</div>;

// ---------- 一行 ----------
// 左边名称和一行说明，右边一个值。能点的（href、onClick）带箭头；children 是这一行能办的按钮，有按钮的行本身不能点（href 只在名称上）。
// nav：分栏左边的目录，电脑上没有分隔线、选中的一行保持高亮，手机上与普通行一样。foot 画在说明下面（进度条）
export interface ListRowProps {
  title: ReactNode; sub?: ReactNode; value?: ReactNode; valueSub?: ReactNode; foot?: ReactNode; icon?: ReactNode; href?: string; onClick?: (e: MouseEvent<HTMLElement>) => void;
  strong?: boolean; dim?: boolean; selected?: boolean; nav?: boolean; children?: ReactNode; className?: string;
}
const has = (v: ReactNode) => v != null && v !== '' && v !== false;
export function ListRow({ title, sub, value, valueSub, foot, icon, href, onClick, strong, dim, selected, nav, children, className, ...rest }: ListRowProps & Omit<HTMLAttributes<HTMLElement>, 'title' | 'onClick'>) {
  const mobile = useIsMobile(), side = nav && !mobile, acts = has(children), press = !acts && !!(href || onClick);
  const body = <>
    {icon}
    <span className={cn('min-w-0 flex-1', acts && 'basis-40')}>
      <span className={cn('block text-body break-words', (strong || (side && selected)) && 'font-medium', dim && 'text-muted-foreground')}>{acts && href ? <a href={href} className="hover:text-brand">{title}</a> : title}</span>
      {has(sub) && <span className="mt-1 block text-small text-muted-foreground">{sub}</span>}
      {foot}
    </span>
    {(has(value) || has(valueSub)) && <span className="max-w-1/2 shrink-0 text-right text-sub text-muted-foreground tabular-nums">
      {has(value) && <span className="block">{value}</span>}{has(valueSub) && <span className="mt-1 block text-small">{valueSub}</span>}</span>}
    {acts && <span className="flex shrink-0 flex-wrap items-center gap-2">{children}</span>}
    {press && !side && <NextIcon aria-hidden className="size-4 shrink-0 text-label-3" />}
  </>;
  const cls = side
    ? cn('flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition-colors', selected ? 'bg-fill-2' : 'hover:bg-fill', className)
    : cn(LINE, acts && 'flex-wrap', press && 'transition-colors hover:bg-fill', selected && !nav && 'bg-fill', className);
  const p = { ...rest, ...(press ? { 'data-row': '' } : {}), 'aria-current': selected ? (href ? 'page' : 'true') : rest['aria-current'] } as object;
  if (press && href) return <a {...p} href={href} onClick={onClick} {...(/^https?:/.test(href) ? { target: '_blank', rel: 'noreferrer' } : {})} className={cls}>{body}</a>;
  if (press) return <button {...p} type="button" onClick={onClick} className={cls}>{body}</button>;
  return <div {...p} className={cls}>{body}</div>;
}

// 点开在下面展开的一行：放在 Group 里，展开的内容跟在这一行下面。lead 是标题左边的一小格（来信、去信）
export function Fold({ title, sub, value, lead, open, onToggle, children, ...rest }: { title: ReactNode; sub?: ReactNode; value?: ReactNode; lead?: ReactNode; open: boolean; onToggle: () => void; children?: ReactNode } & Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'onToggle'>) {
  const I = open ? DownIcon : NextIcon;
  return <div {...rest} className="border-b border-sep last:border-b-0">
    <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-fill">
      {has(lead) && <span className="w-10 shrink-0 self-start text-small leading-6 text-muted-foreground">{lead}</span>}
      <span className="min-w-0 flex-1"><span className="block text-body break-words">{title}</span>{has(sub) && <span className="mt-1 block text-small text-muted-foreground">{sub}</span>}</span>
      {has(value) && <span className="shrink-0 text-right text-sub text-muted-foreground tabular-nums">{value}</span>}
      <I aria-hidden className="size-4 shrink-0 text-label-3" /></button>
    {open && children}</div>;
}
// 分组最后一行：展开其余、收起
export const MoreRow = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button type="button" onClick={onClick} className="min-h-11 w-full px-4 py-3 text-sub text-muted-foreground transition-colors hover:bg-fill">{children}</button>;

// 分栏左边目录里的一组：上面一行小字，下面一行一项；手机上是一个分组
export function NavGroup({ title, note, actions, children, className }: { title?: ReactNode; note?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  const mobile = useIsMobile();
  return (
    <section className={cn('mb-4 last:mb-0', className)}>
      {has(title) && <div className={cn('mb-2 flex min-h-6 flex-wrap items-center gap-2', mobile ? 'px-1' : 'px-3')}>
        <h2 className="text-sub font-semibold text-muted-foreground">{title}</h2>
        {has(note) && <span className="text-small text-muted-foreground tabular-nums">{note}</span>}
        {actions && <span className="ml-auto flex gap-2">{actions}</span>}</div>}
      {mobile ? <Group>{children}</Group> : <div className="space-y-1">{children}</div>}
    </section>
  );
}

// ---------- 一节的小标题 ----------
// 右边放这一节的按钮；note 是紧跟标题的一句（计数、日期）。上面离开前一节 32，下面离内容 12；自己包一层 section 的也一样，并排放在网格里的由网格定
export const SectionHead = ({ children, note, actions, id, className }: { children: ReactNode; note?: ReactNode; actions?: ReactNode; id?: string; className?: string }) => (
  <div id={id} data-section-head="" className={cn('mt-8 mb-3 flex min-h-8 scroll-mt-20 flex-wrap items-center gap-x-3 gap-y-2 px-1 first:mt-0 [:not(.grid,.contents,[class*=space-y-])>section:not(:first-child)>&]:mt-8', className)}>
    <h3 className="text-body font-semibold">{children}</h3>
    {has(note) && <span className="text-small text-muted-foreground tabular-nums">{note}</span>}
    {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);
// 表、分组下面的一行灰字
export const Foot = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn('mt-2 px-1 text-small text-muted-foreground', className)}>{children}</p>;

// ---------- 空状态 ----------
// 一句话，有能做的就加一个按钮。plain：已经在分组、卡片里的，不再套一层框
export const Empty = ({ children, action, plain, className }: { children: ReactNode; action?: ReactNode; plain?: boolean; className?: string }) => (
  <div className={cn('flex flex-col items-start gap-3 px-4 py-4 text-sub text-muted-foreground', !plain && 'rounded-xl bg-card ring-1 ring-sep', className)}><div>{children}</div>{action}</div>
);

// ---------- 说明条、出错条 ----------
// 灰底，不用红黄；tone="bad" 是出错或要留意，加一个三角图标，读屏会念
export const Note = ({ children, title, className, icon, tone }: { children?: ReactNode; title?: ReactNode; className?: string; icon?: ReactNode; tone?: 'bad' }) => {
  const mark = icon ?? (tone === 'bad' ? <AlertIcon className="size-4" /> : null);
  return (
    <div role={tone === 'bad' ? 'alert' : 'note'} className={cn('flex gap-3 rounded-xl bg-fill px-4 py-3 text-sub', className)}>
      {mark && <span aria-hidden className={cn('flex h-[1lh] shrink-0 items-center', tone === 'bad' ? 'text-foreground' : 'text-muted-foreground')}>{mark}</span>}
      <div className="min-w-0 flex-1 space-y-1">{title && <b className="block font-semibold">{title}</b>}{children && <div className={cn('break-words', title && 'text-muted-foreground')}>{children}</div>}</div>
    </div>
  );
};

// ---------- 要点：一组「名称：值」，没有值的不列 ----------
export type Fact = [string, ReactNode];
export function Facts({ rows, className }: { rows: Fact[]; className?: string }) {
  const shown = rows.filter(([, v]) => has(v));
  if (!shown.length) return null;
  return <Group className={className}>{shown.map(([k, v]) => <GroupRow key={k} className="items-start gap-4 text-body">
    <span className="w-24 shrink-0 text-muted-foreground">{k}</span><span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{v}</span></GroupRow>)}</Group>;
}

// ---------- 大数 ----------
// 一排几个数。bar 在数下面画一条占比（朱红，只给进度）；能点的带箭头
export interface StatItem { label: ReactNode; value: ReactNode; sub?: ReactNode; href?: string; onClick?: () => void; bar?: [number, number]; key?: string }
export function Stats({ items, className }: { items: StatItem[]; className?: string }) {
  return <div className={cn('grid grid-cols-2 gap-4 max-md:gap-3', items.length > 3 ? 'lg:grid-cols-4' : 'lg:grid-cols-3', className)}>{items.map((x, i) => {
    const press = !!(x.href || x.onClick);
    const body = <>
      <span className="flex items-center gap-2 text-small text-muted-foreground">{x.label}{press && <NextIcon aria-hidden className="ml-auto size-4 shrink-0 text-label-3" />}</span>
      <b className="mt-1 block text-title font-semibold tracking-tight break-words tabular-nums md:text-large">{x.value}</b>
      {x.bar && <Bar value={x.bar[0]} max={x.bar[1]} className="mt-2" />}
      {has(x.sub) && <span className="mt-1 block text-small text-muted-foreground tabular-nums">{x.sub}</span>}
    </>;
    const cls = cn('block w-full min-w-0 rounded-xl bg-card p-4 text-left ring-1 ring-sep', press && 'transition-colors hover:bg-fill'), k = x.key ?? i;
    return x.href ? <a key={k} href={x.href} className={cls}>{body}</a> : x.onClick ? <button key={k} type="button" onClick={x.onClick} className={cls}>{body}</button> : <div key={k} className={cls}>{body}</div>;
  })}</div>;
}

// ---------- 进度条 ----------
// also：接在后面、颜色浅的第二段（已承诺、还没入账的）
export function Bar({ value, also, max, className, label }: { value: number; also?: number; max: number; className?: string; label?: string }) {
  const part = (x: number) => (max > 0 ? Math.max(0, Math.min(1, x / max)) : 0), p = part(value), q = Math.min(part(also ?? 0), 1 - p);
  return (
    <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p * 100)} className={cn('block h-1 overflow-hidden rounded-full bg-fill-2', q > 0 && 'flex', className)}>
      <span className="block h-full rounded-full bg-brand" style={{ width: `${p * 100}%` }} />
      {q > 0 && <span className="block h-full bg-label-3" style={{ width: `${q * 100}%` }} />}
    </span>
  );
}

// ---------- 状态：形状加文字，不靠颜色分 ----------
// 等人办：圆心点；在走：钟；办完：勾；要留意（退回、超预算、到期）：三角；不再办（驳回、释放、停用）：横线。朱红只给「等人办」。
// 旧页面 Badge 的 tone（warn、pri、ok、bad、空）先过 toneOf
export type Tone = 'wait' | 'doing' | 'done' | 'alert' | 'off';
export const toneOf = (k: string): Tone => (({ warn: 'wait', pri: 'doing', ok: 'done', bad: 'alert' }) as Record<string, Tone>)[k] ?? 'off';
const SHAPE = { wait: TodoIcon, doing: WaitIcon, done: OkIcon, alert: AlertIcon, off: OffIcon };
export function Status({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  const I = SHAPE[tone];
  return <span data-status={tone} className={cn('inline-flex max-w-full items-start gap-1 align-top', tone === 'off' ? 'text-muted-foreground' : 'text-foreground', tone === 'alert' && 'font-semibold', className)}>
    <span aria-hidden className="flex h-[1lh] items-center"><I className={cn('size-4 shrink-0', tone === 'wait' ? 'text-brand' : tone === 'alert' ? 'text-foreground' : 'text-label-2')} /></span><span className="min-w-0">{children}</span></span>;
}
// 标签：只是归类，没有「办到哪了」的意思（晨星、公共、已停用）
export const Tag = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn('inline-flex h-6 max-w-full items-center rounded-full bg-fill px-2 text-small whitespace-nowrap text-muted-foreground', className)}>{children}</span>;

// ---------- 头像 ----------
// 与右上角本人头像同一个来源；没有照片或取不到的显示姓名后两个字
export const initial = (name: string) => name.trim().slice(-2);
export const Face = ({ who, className }: { who: { name: string; avatar?: string | null }; className?: string }) => <Avatar className={cn('text-small', className)}>
  {who.avatar && <AvatarImage src={who.avatar} alt="" referrerPolicy="no-referrer" />}
  <AvatarFallback className="font-semibold text-foreground [font-size:inherit]">{initial(who.name)}</AvatarFallback></Avatar>;
