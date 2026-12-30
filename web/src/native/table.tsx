// 分列的表（12-23 第二次审）：多个属性的数据在电脑上用表，点列名排序，再点一次反过来；能进入下一级的行末尾有箭头，整行可点。
// 行里的按钮菜单画在别处（portal），点它不算点这一行。
// 手机上换成列表，一行一项；列宽不够时，标了 wide 的列先收起；格子默认不折行，长文字的列标 main 或 wrap。
import { useEffect, useMemo, useRef, type HTMLAttributes, type ReactNode, type RefObject } from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { go } from '../bridge';
import { t } from '../i18n';
import { useEntry } from './entry';
import { SearchBox } from './field';
import { Group, ListRow } from './group';
import { NextIcon, SortDownIcon, SortUpIcon } from './icons';
import { useCut } from './more';

type Key = string | number | null | undefined;
export interface Col<T> { key: string; label: string; cell: (r: T, group?: string) => ReactNode; sort?: (r: T) => Key; right?: boolean; wide?: boolean; main?: boolean; below?: (r: T) => ReactNode; wrap?: boolean; width?: string }   // below：主列里、行链接下面另放的链接（稿子），点它不进这一行   // width：写了列宽（w-28）的表按给的宽排，几张同样的表上下对得齐；没写的列分剩下的宽
type Order = [string, 'asc' | 'desc'];

// 共用一个比较器：localeCompare 每比一次都要重新准备，行多时明显慢
const zh = new Intl.Collator('zh');
const cmp = (a: Key, b: Key) => (typeof a === 'number' && typeof b === 'number' ? a - b : zh.compare(String(a), String(b)));
export function sortRows<T>(rows: T[], cols: Col<T>[], order?: Order) {
  const get = order && cols.find((c) => c.key === order[0])?.sort;
  if (!get) return rows;
  const none = (v: Key) => v == null || v === '';
  // 空值总在最后，不随方向翻转
  return [...rows].sort((a, b) => { const x = get(a), y = get(b); return none(x) || none(y) ? Number(none(x)) - Number(none(y)) : (order[1] === 'asc' ? 1 : -1) * cmp(x, y); });
}

// pick：行首有勾选框，选中的编号由调用方保存；can 说明哪几行能选（全选也只选这些）；phone 为真时手机上也能选，不给就没有勾选框。
// 选了几行后，表上方那一行换成 PickBar。全站只有这一种勾选列
export interface Pick { on: Set<string>; set: (v: Set<string>) => void; can?: (id: string) => boolean; name?: (id: string) => string; phone?: boolean }
export function PickBar({ n, children, onClear }: { n: number; children?: ReactNode; onClear?: () => void }) {
  return <div role="toolbar" aria-label={t('批量操作')} className="sticky top-15 z-10 flex min-h-11 flex-wrap items-center gap-2 rounded-xl bg-fill py-2 pr-2 pl-4 text-sub backdrop-blur-xl">
    <b className="font-semibold">{t('已选 {0} 项', { 0: n })}</b><span className="ml-auto flex flex-wrap items-center gap-2">{children}<Button onClick={onClear}>{t('取消选择')}</Button></span></div>;
}
// 分组：一行可以同时在几组里（一个人在两个单元）；组按给的顺序排，组内仍按列排序，first 的在最前。top 是上一层的标题，mark 写在这一组里主列的后面
export interface GroupOf<T> { key: string; title: string; href?: string; note?: ReactNode; act?: ReactNode; top?: boolean; first?: (r: T) => boolean; mark?: (r: T) => string; rows: T[] }
export function DataTable<T>({ rows, cols, id, href, label, initial, phone, phoneRow, pick, groups, page, onOrder, focus }: {
  focus?: string;   // 从别处点过来要指给人看的那一行，底色深一点；滚到它由调用方做（[data-id]）
  page?: number;   // 先列这么多行，下面「再显示」；排序仍按全部。不给就全列
  groups?: GroupOf<T>[]; onOrder?: (ids: string[]) => void;   // 排好的先后（全部行）变了就告诉调用方
  rows: T[]; cols: Col<T>[]; id: (r: T) => string; href?: (r: T) => string | undefined; label: string; initial?: Order;
  phone?: (r: T, group?: string) => { title: ReactNode; sub?: ReactNode; value?: ReactNode }; phoneRow?: (r: T) => ReactNode; pick?: Pick;
}) {
  const mobile = useIsMobile();
  const [order, setOrder] = useEntry<Order | undefined>(`order|${label.replace(/\d+/g, '')}`, initial);
  const sorted = useMemo(() => sortRows(rows, cols, order), [rows, cols, order]), cut = useCut();
  const ids = onOrder ? sorted.map(id).join() : '';
  useEffect(() => onOrder?.(ids ? ids.split(',') : []), [ids]);   // eslint-disable-line react-hooks/exhaustive-deps
  const { list, more } = page && !groups ? cut(sorted, label, page) : { list: sorted, more: null };
  const toggle = (k: string, v: boolean) => { const n = new Set(pick!.on); if (v) n.add(k); else n.delete(k); pick!.set(n); };
  // 全选只选列出来的（able）；没列出来的（rest）要另点「选全部」，选中了的也在表上方写明，不会选了没看到
  const can = (r: T) => pick!.can?.(id(r)) ?? true;
  const able = pick ? list.filter(can).map(id) : [], picked = able.filter((k) => pick!.on.has(k)).length;
  const rest = pick && more ? sorted.slice(list.length).filter(can).map(id) : [], hidden = rest.filter((k) => pick!.on.has(k)).length;
  const parts = groups?.map((g) => { const has = new Set(g.rows.map(id)); const xs = list.filter((r) => has.has(id(r))); return { ...g, rows: g.first ? [...xs.filter(g.first), ...xs.filter((r) => !g.first!(r))] : xs }; });
  if (mobile && pick?.phone) return <><Group aria-label={label}>{list.map((r) => { const k = id(r), ok = able.includes(k), x = phone!(r); return (
    <label key={k} className={cn('flex min-h-12 items-center gap-3 border-b border-sep px-4 py-3 last:border-b-0', pick.on.has(k) && 'bg-fill', !ok && 'opacity-50')}>
      <Checkbox disabled={!ok} checked={pick.on.has(k)} onCheckedChange={(v) => toggle(k, v === true)} />
      <span className="min-w-0 flex-1"><span className="block text-body">{x.title}</span>{x.sub && <span className="block text-small text-muted-foreground">{x.sub}</span>}</span></label>); })}</Group>{more}</>;
  const face = (g: GroupOf<T>) => <>{g.href ? <a href={g.href} className="hover:text-brand hover:underline">{g.title}</a> : g.title}<span className="ml-2 text-small font-normal text-muted-foreground">{g.note}</span>{g.act && <span className="ml-3 font-normal">{g.act}</span>}</>;
  const marked = (g: GroupOf<T> | undefined, r: T, v: ReactNode) => (g?.mark?.(r) ? <span className="flex flex-wrap items-baseline gap-x-2">{v}<span className="text-small whitespace-nowrap text-muted-foreground">{g.mark(r)}</span></span> : v);
  if (mobile && parts) return <div className="space-y-4">{parts.map((g) => <section key={g.key} className={cn(g.top && 'pt-3 first:pt-0')}>{g.top ? <h2 className="px-1 text-body font-semibold">{face(g)}</h2> : <h3 className="mb-2 px-1 text-sub font-medium">{face(g)}</h3>}
    {g.rows.length > 0 && <Group className={cn(g.top && 'mt-2')}>{g.rows.map((r) => { const x = phone!(r, g.key); return <ListRow key={id(r)} {...x} title={marked(g, r, x.title)} href={href?.(r)} />; })}</Group>}</section>)}</div>;
  if (mobile) return <><Group aria-label={label}>{list.map((r) => (phoneRow ? <div key={id(r)} className="border-b border-sep last:border-b-0">{phoneRow(r)}</div> : <ListRow key={id(r)} data-id={id(r)} {...phone!(r)} href={href?.(r)} selected={focus === id(r) || undefined} />))}</Group>{more}</>;
  const arrows = !!href && rows.some((r) => href(r));
  const line = (r: T, g?: GroupOf<T>) => { const to = href?.(r); return (
          <tr key={id(r)} data-id={id(r)} className={cn('scroll-mt-20 border-b border-sep align-top last:border-b-0', (pick?.on.has(id(r)) || focus === id(r)) && 'bg-fill', to && 'cursor-pointer hover:bg-fill')}
            onClick={to ? (e) => { if (e.defaultPrevented || !e.currentTarget.contains(e.target as Node) || (e.target as Element).closest('a, button, [data-pick]')) return; go(to); } : undefined}>
            {pick && <td data-pick="" className="w-10 py-3 pl-4">{(pick.can?.(id(r)) ?? true) && <Checkbox aria-label={pick.name ? t('选中{0}', { 0: pick.name(id(r)) }) : t('选中这一行')} className="align-middle after:absolute after:-inset-2 after:content-['']" checked={pick.on.has(id(r))} onCheckedChange={(v) => toggle(id(r), v === true)} />}</td>}
            {cols.map((c, i) => { const v = c.cell(r, g?.key); return (
              <td key={c.key} className={cn('px-3 py-3 first:pl-4', c.main ? 'min-w-40 text-body' : 'text-muted-foreground', !c.main && !c.wrap && 'whitespace-nowrap', c.right && 'text-right tabular-nums', c.wide && 'hidden @2xl:table-cell')}>
                {to && i === cols.findIndex((x) => x.main) ? <><a href={to} className="-my-1 block py-1">{marked(g, r, v)}</a>{c.below?.(r)}</> : c.main ? marked(g, r, v) : v}</td>); })}
            {arrows && <td className="w-8 pr-3 align-middle">{to && <NextIcon aria-hidden className="ml-auto size-4 text-label-3" />}</td>}
          </tr>); };
  return (
    <div className="@container">
    {rest.length > 0 && picked > 0 && (hidden > 0 || picked === able.length) && <p role="status" data-pick-note="" className="mb-2 flex flex-wrap items-center gap-2 px-1 text-sub">
      {hidden === 0 ? t('选中的是列出来的 {0} 条，还有 {1} 条没列出来、没有选。', { 0: picked, 1: rest.length }) : t('共选中 {0} 条，其中 {1} 条没列出来。', { 0: picked + hidden, 1: hidden })}
      {hidden < rest.length && picked === able.length && <Button size="sm" onClick={() => pick!.set(new Set([...able, ...rest]))}>{t('选全部 {0} 条', { 0: able.length + rest.length })}</Button>}
      {hidden > 0 && <Button size="sm" onClick={() => pick!.set(new Set(able.filter((k) => pick!.on.has(k))))}>{t('只留列出来的')}</Button>}</p>}
    {rest.length > 0 && picked === 0 && hidden > 0 && <p role="status" className="mb-2 px-1 text-sub">{t('选中的 {0} 条都没列出来。', { 0: hidden })}</p>}
    <div className="overflow-hidden rounded-xl bg-card ring-1 ring-sep">
      <table className={cn('w-full border-collapse text-left text-sub', cols.some((c) => c.width) && 'table-fixed')} aria-label={label}>
        <thead><tr className="border-b border-sep">
          {pick && <th scope="col" className="w-10 py-2 pl-4"><Checkbox aria-label={rest.length > 0 ? t('全选列出来的 {0} 条', { 0: able.length }) : t('全选')} title={rest.length > 0 ? t('全选列出来的 {0} 条', { 0: able.length }) : undefined} className="align-middle after:absolute after:-inset-2 after:content-['']" checked={picked > 0 && picked === able.length ? true : picked > 0 ? 'indeterminate' : false} onCheckedChange={(v) => pick.set(new Set(v === true ? [...pick.on, ...able] : []))} /></th>}
          {cols.map((c) => { const on = order?.[0] === c.key; return (
            <th key={c.key} scope="col" aria-sort={on ? (order![1] === 'asc' ? 'ascending' : 'descending') : undefined}
              className={cn('text-small font-medium whitespace-nowrap text-muted-foreground', !c.sort && 'px-3 py-2 first:pl-4', c.sort && '[&:first-child>button]:pl-4', c.right && 'text-right', c.wide && 'hidden @2xl:table-cell', c.width && 'truncate', !c.label && !c.width && 'w-px', c.width)}>
              {c.sort ? <button type="button" onClick={() => setOrder([c.key, on && order![1] === 'asc' ? 'desc' : 'asc'])}
                className={cn('flex w-full items-center gap-1 rounded px-3 py-2 hover:text-foreground', c.right && 'justify-end', on && 'text-foreground')}>
                {c.label}{on && (order![1] === 'asc' ? <SortUpIcon aria-hidden className="size-4" /> : <SortDownIcon aria-hidden className="size-4" />)}</button> : c.label}
            </th>); })}
          {arrows && <th className="w-8"><span className="sr-only">{t('打开')}</span></th>}
        </tr></thead>
        {parts ? parts.map((g) => <tbody key={g.key} className="border-b border-sep last:border-b-0">
          <tr className={cn(g.rows.length > 0 && 'border-b border-sep', g.top && 'bg-fill')}><th scope="rowgroup" colSpan={cols.length + Number(!!pick) + Number(arrows)} className={cn('px-4 text-left', g.top ? 'py-3 text-body font-semibold' : 'pt-4 pb-2 text-sub font-medium')}>{face(g)}</th></tr>
          {g.rows.map((r) => line(r, g))}</tbody>) : <tbody>{list.map((r) => line(r))}</tbody>}
      </table>
    </div>{more}</div>
  );
}

// ---------- 简单的表 ----------
// 不排序、行不能点的（汇总、核对、批量填写）：表头灰字，数字列右对齐。列多的在手机上横着滑
// stack：行里有按钮或列多的。电脑上格子顶端对齐，数和状态不折行；手机上一行一叠：第一格是名称，其余各格带上列名，没有列名的（按钮）另起一行
export function Table({ head, rows, foot, className, align, label, on, stack, ids }: { head: ReactNode[]; rows: ReactNode[][]; foot?: ReactNode[]; className?: string; align?: ('l' | 'r')[]; label?: string; on?: (row: number) => boolean; stack?: boolean; ids?: string[] }) {
  const box = useRef<HTMLDivElement>(null), mobile = useIsMobile(), none = (v: ReactNode) => v == null || v === false || v === '' || v === '—';
  useFit(box, !!stack);
  if (stack && mobile) return <Group role="list" aria-label={label}>{[...rows, ...(foot ? [foot] : [])].map((r, j) => <div key={ids?.[j] ?? j} role="listitem" className={cn('space-y-2 border-b border-sep px-4 py-3 last:border-b-0', on?.(j) && 'bg-fill', j >= rows.length && 'font-semibold')}>
    <div className="text-body break-words">{r[0]}</div>
    <div className="flex flex-wrap gap-x-4 gap-y-2 text-sub empty:hidden">{r.map((c, i) => i > 0 && head[i] && !none(c) && <div key={i} className="flex max-w-full min-w-0 items-baseline gap-2"><span className="shrink-0 text-muted-foreground">{head[i]}</span><div className="min-w-0 break-words tabular-nums">{c}</div></div>)}</div>
    {r.map((c, i) => i > 0 && !head[i] && !none(c) && <div key={i}>{c}</div>)}</div>)}</Group>;
  const a = (i: number) => (align?.[i] === 'r' ? 'text-right tabular-nums' : 'text-left');
  return (
    <div ref={box} className={cn('overflow-x-auto rounded-xl bg-card ring-1 ring-sep', stack && '[&_[data-status]]:whitespace-nowrap [&_td]:align-top [&_td.text-right]:whitespace-nowrap', className)}>
      <table aria-label={label} className="w-full border-collapse text-sub">
        <thead><tr className="border-b border-sep text-small text-muted-foreground">{head.map((h, i) => <th key={i} scope="col" className={cn('px-3 py-2 font-medium whitespace-nowrap first:pl-4 last:pr-4', a(i))}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, j) => <tr key={ids?.[j] ?? j} className={cn('border-b border-sep last:border-b-0', on?.(j) && 'bg-fill')}>{r.map((c, i) => <td key={i} className={cn('px-3 py-3 align-middle first:pl-4 last:pr-4', a(i))}>{c}</td>)}</tr>)}</tbody>
        {foot && <tfoot><tr className="border-t border-sep-2 font-semibold">{foot.map((c, i) => <td key={i} className={cn('px-3 py-3 first:pl-4 last:pr-4', a(i))}>{c}</td>)}</tr></tfoot>}
      </table>
    </div>
  );
}

// ---------- 自己写行的表 ----------
// Table 写不下的用它：合并的格子、几行合计、行上要留 id 和 data-*、表尾直接填一条。外框、字号、格距与 Table 一样（样式在 index.css 的 [data-table-box]），
// 里面照写 thead、tbody、tfoot：数字列 className="r"，成段的字 "wrap"，合计行 "sum"。tight 是列多的密表，格距小一档。
// scroll：本来就要横着拖的（人员 × 月份），不换行也不变成一块一块
export function TableBox({ children, tight, scroll, label, table, className, ...p }: { tight?: boolean; scroll?: boolean; label?: string; table?: string } & HTMLAttributes<HTMLDivElement>) {
  const box = useRef<HTMLDivElement>(null);
  useFit(box, !scroll);
  return <div {...p} ref={box} data-table-box={tight ? 'tight' : ''} className={cn('overflow-x-auto rounded-xl bg-card ring-1 ring-sep', className)}><table aria-label={label} className={table}>{children}</table></div>;
}
// 列名从表头取，写在每格的 data-l 上（算进 rowspan、colspan）；空的格子标 data-none，手机上不显示；字多的格子标 data-w，换行时留够宽度
function labelCells(table: HTMLTableElement) {
  const heads: string[] = [];
  const walk = (rows: Iterable<HTMLTableRowElement>, each: (cell: HTMLTableCellElement, col: number) => void) => {
    const busy: number[] = [];   // 每列还被上面的格子占着几行
    for (const tr of rows) {
      let col = 0;
      for (const cell of tr.cells) {
        while (busy[col] > 0) col++;
        each(cell, col);
        for (let i = 0; i < cell.colSpan; i++) busy[col + i] = cell.rowSpan;
        col += cell.colSpan;
      }
      for (let i = 0; i < busy.length; i++) if (busy[i] > 0) busy[i]--;
    }
  };
  if (table.tHead) walk(table.tHead.rows, (c, i) => { const s = c.textContent?.trim() ?? ''; for (let k = 0; k < c.colSpan; k++) if (s) heads[i + k] = s; });
  const flag = (cell: HTMLElement, k: string, v: string | null) => { if (v === null) delete cell.dataset[k]; else if (cell.dataset[k] !== v) cell.dataset[k] = v; };
  const set = (cell: HTMLTableCellElement, col: number) => {
    const s = cell.textContent?.trim() ?? '', one = cell.colSpan === 1;
    flag(cell, 'l', one && heads[col] ? heads[col] : null);
    flag(cell, 'none', (s === '' || s === '—') && !cell.querySelector('button,input,select,a,svg,i,[role]') ? '' : null);
    flag(cell, 'w', one && s.length > 5 && /[\u4e00-\u9fff]{4}/.test(s) && !cell.classList.contains('r') ? '' : null);
  };
  for (const body of table.tBodies) walk(body.rows, set);
  if (table.tFoot) walk(table.tFoot.rows, set);
}
function useFit(box: RefObject<HTMLDivElement | null>, on: boolean) {
  const mobile = useIsMobile();
  useEffect(() => {
    const el = box.current, table = el?.querySelector('table');
    if (!el || !table) return;
    const over = () => el.scrollWidth > el.clientWidth + 1;
    const fit = () => { delete el.dataset.fit; if (!on || innerWidth < 768 || !over()) return; el.dataset.fit = 'tight'; if (over()) el.dataset.fit = 'blocks'; };
    const run = () => { labelCells(table); fit(); };
    run();
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; fit(); } });
    ro.observe(el);
    const ob = new MutationObserver(run);   // 只看增删和文字，改 data-* 不会再触发
    ob.observe(table, { childList: true, subtree: true, characterData: true });
    return () => { ob.disconnect(); ro.disconnect(); };
  }, [box, on, mobile]);
}

// ---------- 表里能改的一格 ----------
// 点了就地改（EditCell、InPlace、人员名单的格子都用它）；占满整格，悬停和打开时有底色
export const CellButton = ({ on, right, className, ...p }: { on?: boolean; right?: boolean } & ButtonProps) => <Button kind="bare" aria-haspopup="dialog" aria-expanded={on} {...p}
  className={cn('-mx-2 -my-1 block min-h-7 w-[calc(100%+1rem)] rounded-md px-2 py-1 hover:bg-fill-2 focus-visible:bg-fill-2 max-md:min-h-11', right && 'text-right whitespace-nowrap tabular-nums', on && 'bg-fill-2', className)} />;

// ---------- 表的上方：范围、搜索、筛选；选中几行后换成批量操作 ----------
export function TableBar({ seg, search, children, picked = 0, batch, onClear }: { seg?: ReactNode; search?: { value: string; onChange: (v: string) => void; label: string }; children?: ReactNode; picked?: number; batch?: ReactNode; onClear?: () => void }) {
  if (picked > 0) return <div className="mb-4"><PickBar n={picked} onClear={onClear}>{batch}</PickBar></div>;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {seg}
      {search && <SearchBox {...search} className="min-w-52 flex-1 max-md:basis-full" />}
      {children}
    </div>
  );
}
