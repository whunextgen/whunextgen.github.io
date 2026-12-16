// 窄屏是一行一张的列表，宽屏是表格：列定义一份，两种排法共用（联席会议、研讨会两页用）
import type { ReactNode } from 'react';
import { cn } from 'cn';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export interface Col<T> { head: ReactNode; cell: (r: T) => ReactNode; className?: string; right?: boolean; main?: boolean; hideEmpty?: boolean }

export function RowTable<T>({ rows, cols, rowKey }: { rows: T[]; cols: Col<T>[]; rowKey: (r: T) => string }) {
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card md:hidden">
        {rows.map((r) => (
          <li key={rowKey(r)} className="space-y-1.5 px-3.5 py-3">
            {cols.map((c, i) => {
              const v = c.cell(r);
              if (v === null || v === undefined || v === false || v === '') return null;
              return c.main
                ? <div key={i} className="text-sm font-medium">{v}</div>
                : <div key={i} className="flex items-baseline gap-3 text-sm"><span className="w-16 shrink-0 text-xs text-muted-foreground">{c.head}</span><span className="min-w-0 flex-1">{v}</span></div>;
            })}
          </li>
        ))}
      </ul>
      <div className="hidden rounded-xl border bg-card md:block">
        <Table>
          <TableHeader><TableRow>{cols.map((c, i) => <TableHead key={i} className={cn('h-9 px-3 text-xs', c.right && 'text-right', c.className)}>{c.head}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{rows.map((r) => (
            <TableRow key={rowKey(r)}>{cols.map((c, i) => <TableCell key={i} className={cn('px-3 py-2.5 align-top whitespace-normal', c.right && 'text-right tabular-nums', c.className)}>{c.cell(r)}</TableCell>)}</TableRow>
          ))}</TableBody>
        </Table>
      </div>
    </>
  );
}

export const Sub = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn('block text-xs text-muted-foreground', className)}>{children}</span>;
