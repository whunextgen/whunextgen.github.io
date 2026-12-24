// 分列的表（12-23 第二次审）：多个属性的数据在电脑上用表，点列名排序，再点一次反过来；能进入下一级的行末尾有箭头，整行可点。
// 手机上换成列表，一行一项；列宽不够时，标了 wide 的列先收起；格子默认不折行，长文字的列标 main 或 wrap。
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import { useIsMobile } from '@/hooks/use-mobile';
import { go } from '../bridge';
import { t } from '../i18n';
import { Group } from './group';
import { NavRow } from './list';

type Key = string | number | null | undefined;
export interface Col<T> { key: string; label: string; cell: (r: T) => ReactNode; sort?: (r: T) => Key; right?: boolean; wide?: boolean; main?: boolean; wrap?: boolean }
type Order = [string, 'asc' | 'desc'];

const cmp = (a: Key, b: Key) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'zh'));
export function sortRows<T>(rows: T[], cols: Col<T>[], order?: Order) {
  const get = order && cols.find((c) => c.key === order[0])?.sort;
  if (!get) return rows;
  const none = (v: Key) => v == null || v === '';
  // 空值总在最后，不随方向翻转
  return [...rows].sort((a, b) => { const x = get(a), y = get(b); return none(x) || none(y) ? Number(none(x)) - Number(none(y)) : (order[1] === 'asc' ? 1 : -1) * cmp(x, y); });
}

export function DataTable<T>({ rows, cols, id, href, label, initial, phone, phoneRow }: {
  rows: T[]; cols: Col<T>[]; id: (r: T) => string; href?: (r: T) => string | undefined; label: string; initial?: Order;
  phone?: (r: T) => { title: ReactNode; sub?: ReactNode; value?: ReactNode }; phoneRow?: (r: T) => ReactNode;
}) {
  const mobile = useIsMobile();
  const [order, setOrder] = useState<Order | undefined>(initial);
  const list = useMemo(() => sortRows(rows, cols, order), [rows, cols, order]);
  if (mobile) return <Group aria-label={label}>{list.map((r) => (phoneRow ? <div key={id(r)} className="border-b border-[var(--zz-sep)] last:border-b-0">{phoneRow(r)}</div> : <NavRow key={id(r)} {...phone!(r)} href={href?.(r)} />))}</Group>;
  const arrows = !!href && rows.some((r) => href(r));
  return (
    <div className="@container"><div className="overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]">
      <table className="w-full border-collapse text-left text-sub" aria-label={label}>
        <thead><tr className="border-b border-[var(--zz-sep)]">
          {cols.map((c) => { const on = order?.[0] === c.key; return (
            <th key={c.key} scope="col" aria-sort={on ? (order![1] === 'asc' ? 'ascending' : 'descending') : undefined}
              className={cn('px-3 py-2 text-small font-medium whitespace-nowrap text-muted-foreground first:pl-3.5', c.right && 'text-right', c.wide && 'hidden @2xl:table-cell', !c.label && 'w-px')}>
              {c.sort ? <button type="button" onClick={() => setOrder([c.key, on && order![1] === 'asc' ? 'desc' : 'asc'])}
                className={cn('inline-flex items-center gap-1 rounded hover:text-foreground', on && 'text-foreground')}>
                {c.label}{on && (order![1] === 'asc' ? <ArrowUp aria-hidden className="size-3" /> : <ArrowDown aria-hidden className="size-3" />)}</button> : c.label}
            </th>); })}
          {arrows && <th className="w-8"><span className="sr-only">{t('打开')}</span></th>}
        </tr></thead>
        <tbody>{list.map((r) => { const to = href?.(r); return (
          <tr key={id(r)} className={cn('border-b border-[var(--zz-sep)] align-top last:border-b-0', to && 'cursor-pointer hover:bg-[var(--zz-fill)]')}
            onClick={to ? (e) => { if (e.defaultPrevented || (e.target as Element).closest('a, button')) return; go(to); } : undefined}>
            {cols.map((c, i) => { const v = c.cell(r); return (
              <td key={c.key} className={cn('px-3 py-2.5 first:pl-3.5', c.main ? 'min-w-40 text-body' : 'text-muted-foreground', !c.main && !c.wrap && 'whitespace-nowrap', c.right && 'text-right tabular-nums', c.wide && 'hidden @2xl:table-cell')}>
                {to && i === cols.findIndex((x) => x.main) ? <a href={to} className="block">{v}</a> : v}</td>); })}
            {arrows && <td className="w-8 pr-3 align-middle">{to && <ChevronRight aria-hidden className="ml-auto size-4 text-[var(--zz-label-3)]" />}</td>}
          </tr>); })}</tbody>
      </table>
    </div></div>
  );
}
