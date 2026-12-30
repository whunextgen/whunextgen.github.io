// 分栏页（native/finance/Sections）里的一节，和手机上改成一项一项的表。
//   Pane       一节：在分栏里时，名字和一句说明由分栏写在标题上，这里只画按钮和内容；不在分栏里时照常带小标题
//   PlainTable 只看不排序的表，按列写：就是 Table stack，另管不折行的列、按钮列和「再看几条」
import { createContext, useContext, type ReactNode } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { SectionHead } from './group';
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
  const cell = (c: PlainCol<T>, r: T) => { const v = c.cell(r);
    if (c.act) return none(v) ? null : <div data-act="" className={cn('flex flex-wrap items-center gap-2', !mobile && 'justify-end whitespace-nowrap')}>{v}</div>;
    if (none(v)) return mobile ? null : '—';
    return mobile ? v : c.nw || c.r ? <div className="whitespace-nowrap">{v}</div> : c.wide ? <div className="min-w-28">{v}</div> : v; };
  return <><Table stack label={label} align={xs.map((c) => (c.r || c.act ? 'r' : 'l'))} head={xs.map((c) => (c.act ? '' : c.label))} foot={foot} ids={list.map(id)} rows={list.map((r) => xs.map((c) => cell(c, r)))} />{more}</>;
}
/** 列多的表里的时间：日期一行，时刻一行，都不折 */
export const When = ({ v }: { v: string | null | undefined }) => { const [d, h] = v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16).split(' ') : ['—'];
  return <span className="inline-flex gap-1 whitespace-nowrap md:block">{d}{h && <span className="text-muted-foreground md:mt-1 md:block md:text-small">{h}</span>}</span>; };
