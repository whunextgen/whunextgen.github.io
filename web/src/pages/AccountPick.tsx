// 核算表里选「项目 · 科目」的一格：点开直接打字找，上下键选、回车定。建议的在最前面并写明，右边写这个项目还剩多少。
import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';

export interface Place { fp: string; sub: string; name: string; tag?: string; right?: string; low?: boolean; rest?: boolean }   // rest：不打字时排在后面
const List = lazy(() => import('../native/finance/PlaceList'));
const warm = () => void import('../native/finance/PlaceList');

export function PlacePick({ text, blank, title, options, onPick, disabled, small, id }: { text: ReactNode; blank?: boolean; title: string; options: () => Place[]; onPick: (p: Place) => void; disabled?: boolean; small?: boolean; id?: string }) {
  const [open, setOpen] = useState(false), at = useRef<HTMLButtonElement>(null);
  if (disabled) return <span className="acct-put">{text}</span>;
  return <>
    <button ref={at} id={id} type="button" className={`acct-pick ${blank ? 'blank' : ''} ${small ? 'sm ghost' : ''}`} data-pick="" aria-haspopup="dialog" aria-expanded={open} aria-label={title}
      onPointerEnter={warm} onFocus={warm} onClick={() => setOpen(true)}>{text}</button>
    {open && <Suspense fallback={null}><List at={at} title={title} options={options()} onPick={onPick} onClose={(back) => { setOpen(false); if (back) at.current?.focus(); }} /></Suspense>}
  </>;
}
