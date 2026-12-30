// 分栏页（native/finance/Sections）里的一节，和手机上改成一项一项的表。
//   Pane       一节：在分栏里时，名字和一句说明由分栏写在标题上，这里只画按钮和内容；不在分栏里时照常带小标题
//   PlainTable 只看不排序的表：电脑上是 Table，手机上一行变成一段，每一列都写出名称和值，按钮在下面，一样不少
import { createContext, useContext, type ReactNode } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { Group, SectionHead } from './group';
import { useCut } from './more';
import { Table } from './table';

export const InPanes = createContext(false);
export function Pane({ title, note, actions, children }: { title: string; note?: string; actions?: ReactNode; children: ReactNode }) {
  const inside = useContext(InPanes);
  return <section data-pane={title} data-pane-note={note ?? ''}>
    {!inside ? <SectionHead note={note} actions={actions}>{title}</SectionHead> : actions && <div className="mb-3 flex flex-wrap gap-2">{actions}</div>}
    {children}</section>;
}

// r 数字列；act 按钮列；nw 不折行（日期、编号）；wide 字多的列，留够宽度；cell 给 null 的，手机上不列这一项。第一列是手机上的标题
export interface PlainCol<T> { label: string; cell: (r: T) => ReactNode; r?: boolean; act?: boolean; nw?: boolean; wide?: boolean }
const none = (v: ReactNode) => v == null || v === false || v === '';
export function PlainTable<T>({ label, rows, cols, id, foot, page }: { label: string; rows: T[]; cols: (PlainCol<T> | false | null | undefined)[]; id: (r: T) => string; foot?: ReactNode[]; page?: number }) {
  const mobile = useIsMobile(), cut = useCut(), xs = cols.filter(Boolean) as PlainCol<T>[];
  const { list, more } = page ? cut(rows, label, page) : { list: rows, more: null };
  if (!mobile) return <><Table label={label} align={xs.map((c) => (c.r || c.act ? 'r' : 'l'))} head={xs.map((c) => c.label)} foot={foot}
    rows={list.map((r) => xs.map((c) => { const v = c.cell(r); return c.act ? <div data-act="" className="flex flex-wrap items-center justify-end gap-2 whitespace-nowrap">{v}</div> : c.nw || c.r ? <div className="whitespace-nowrap">{none(v) ? '—' : v}</div> : c.wide ? <div className="min-w-28">{none(v) ? '—' : v}</div> : none(v) ? '—' : v; }))} />{more}</>;
  const [main, ...rest] = xs;
  const item = (k: string, head: ReactNode, pairs: [string, ReactNode][], acts: ReactNode[]) => (
    <div key={k} className="space-y-2 border-b border-sep px-4 py-3 last:border-b-0">
      <div className="text-body break-words">{head}</div>
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sub">{pairs.map(([n, v], i) => <div key={i} className="contents"><dt className="text-muted-foreground">{n}</dt><dd className={cn('min-w-0 break-words', 'text-right tabular-nums')}>{v}</dd></div>)}</dl>
      {acts.map((a, i) => <div key={i} className="flex flex-wrap items-center gap-2 empty:hidden">{a}</div>)}
    </div>);
  return <><Group aria-label={label}>
    {list.map((r) => item(id(r), main.cell(r), rest.filter((c) => !c.act).map((c): [string, ReactNode] => [c.label, c.cell(r)]).filter(([, v]) => !none(v)), rest.filter((c) => c.act).map((c) => c.cell(r))))}
    {foot && item('foot', <b className="font-semibold">{foot[0]}</b>, xs.map((c, i): [string, ReactNode] => [c.label, foot[i]]).slice(1).filter(([, v]) => !none(v)), [])}
  </Group>{more}</>;
}
/** 列多的表里的时间：日期一行，时刻一行，都不折 */
export const When = ({ v }: { v: string | null | undefined }) => { const [d, h] = v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16).split(' ') : ['—'];
  return <span className="inline-flex gap-1 whitespace-nowrap md:block">{d}{h && <span className="text-muted-foreground md:mt-1 md:block md:text-small">{h}</span>}</span>; };
