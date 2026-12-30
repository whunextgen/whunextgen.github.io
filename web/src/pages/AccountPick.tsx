// 核算表里选「项目 · 科目」的一格：点开直接打字找，上下键选、回车定。建议的在最前面并写明，右边写这个项目还剩多少。
import { Button } from '../native/kit';
import { cn } from '@/lib/utils';
import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';

export interface Place { fp: string; sub: string; name: string; tag?: string; right?: string; low?: boolean; rest?: boolean }   // rest：不打字时排在后面
const List = lazy(() => import('../native/finance/PlaceList'));
const warm = () => void import('../native/finance/PlaceList');

export function PlacePick({ text, blank, title, options, onPick, disabled, small, id }: { text: ReactNode; blank?: boolean; title: string; options: () => Place[]; onPick: (p: Place) => void; disabled?: boolean; small?: boolean; id?: string }) {
  const [open, setOpen] = useState(false), at = useRef<HTMLButtonElement>(null);
  if (disabled) return <span className="block text-left whitespace-normal">{text}</span>;
  return <>
    <Button ref={at} id={id} size="sm" kind={small ? 'normal' : 'bare'} data-pick="" data-blank={blank ? '' : undefined} aria-haspopup="dialog" aria-expanded={open} aria-label={title}
      className={small ? undefined : cn('flex h-auto min-h-9 w-full items-center justify-start rounded-lg bg-card px-3 py-2 text-left text-sub whitespace-normal ring-1 ring-input transition-colors hover:bg-fill max-md:min-h-11', blank && 'text-muted-foreground')}
      onPointerEnter={warm} onFocus={warm} onClick={() => setOpen(true)}>{text}</Button>
    {open && <Suspense fallback={null}><List at={at} title={title} options={options()} onPick={onPick} onClose={(back) => { setOpen(false); if (back) at.current?.focus(); }} /></Suspense>}
  </>;
}
