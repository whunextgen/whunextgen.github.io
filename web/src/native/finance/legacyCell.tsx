// 旧页面（Legacy 里）用的「点格子就改」：就是 native/finance/cell.tsx 的 EditCell，按需载入。没到之前先按同样的大小写出文字，到了不跳动。
import { lazy, Suspense, type ComponentProps } from 'react';
import type { EditCell } from './cell';

const Real = lazy(() => import('./cell').then((m) => ({ default: m.EditCell })));
// 旧样式给 button 的底色、边框在这里去掉，看着仍是表里的字
const PLAIN = 'border-0 bg-transparent [font:inherit] [color:inherit] shadow-none hover:[color:inherit] active:scale-100 !h-auto !whitespace-normal [overflow-wrap:anywhere] max-md:mx-0 max-md:my-0 max-md:inline-block max-md:w-auto max-md:px-1.5';
export function Cell(p: ComponentProps<typeof EditCell>) {
  if (!p.fields || !p.save) return <span className={p.className}>{p.text}{p.note}</span>;
  const cls = `${PLAIN} ${p.className ?? ''}`;
  return <Suspense fallback={<span className={`-mx-2 -my-1 block min-h-7 px-2 py-1 max-md:mx-0 max-md:my-0 max-md:inline-block max-md:min-h-11 max-md:px-1.5 ${p.right ? 'text-right tabular-nums' : 'text-left'}`}>{p.text || p.empty}{p.note}</span>}><Real {...p} className={cls} /></Suspense>;
}
