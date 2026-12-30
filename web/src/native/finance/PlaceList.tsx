// PlacePick 点开的那张单子（pages/AccountPick.tsx 按需载入）：电脑上贴着格子，手机上从下面出来
import { useEffect, useRef, useState, type RefObject } from 'react';
import { cn } from '@/lib/utils';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import type { Place } from '../../pages/AccountPick';
import { FormSheet, Option, SearchBox } from '../kit';

export default function PlaceList({ at, title, options, onPick, onClose }: { at: RefObject<HTMLButtonElement | null>; title: string; options: Place[]; onPick: (p: Place) => void; onClose: (back: boolean) => void }) {
  const mobile = useIsMobile(), [q, setQ] = useState(''), [i, setI] = useState(0), box = useRef<HTMLDivElement>(null), done = useRef(false);
  const ws = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const xs = options.filter((o) => (ws.length ? ws.every((w) => o.name.toLowerCase().includes(w)) : !o.rest)).slice(0, 80);
  useEffect(() => { box.current?.children[i]?.scrollIntoView({ block: 'nearest' }); }, [i]);
  const choose = (o: Place) => { done.current = true; onClose(false); onPick(o); };
  const body = <div className="space-y-2">
    <SearchBox autoFocus={!mobile} label={title} placeholder={t('打字找项目或科目，如「自然 设备」')} value={q} onChange={(v) => { setQ(v); setI(0); }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setI((n) => Math.max(0, Math.min(xs.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1)))); }
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (xs[i]) choose(xs[i]); }
      }} />
    <div ref={box} role="listbox" aria-label={title} className="-mx-1 max-h-72 overflow-y-auto max-md:max-h-[55dvh]">
      {xs.map((o, k) => <Option key={`${o.fp}|${o.sub}|${k}`} aria-pressed={undefined} on={k === i} role="option" aria-selected={k === i} onPointerMove={() => setI(k)} onClick={() => choose(o)}>
        <span className="flex items-baseline gap-3 font-normal">
        <span className="min-w-0 flex-1">{o.name}{o.tag && <span className="block text-small text-muted-foreground">{o.tag}</span>}</span>
        {o.right && <span className={cn('shrink-0 text-small tabular-nums text-muted-foreground', o.low && 'text-bad')}>{o.right}</span>}</span></Option>)}
      {xs.length === 0 && <p className="px-3 py-2 text-sub text-muted-foreground">{t('没有匹配的。')}</p>}
    </div>
    {!ws.length && options.some((o) => o.rest) && <p className="text-small text-muted-foreground">{t('这里只列对应的科目，其他科目打字找。')}</p>}
  </div>;
  if (mobile) return <FormSheet open onClose={() => onClose(true)} title={title}><div className="pt-1 pb-2">{body}</div></FormSheet>;
  return <Popover open onOpenChange={(o) => { if (!o) onClose(true); }}><PopoverAnchor virtualRef={at as RefObject<HTMLButtonElement>} />
    <PopoverContent align="start" aria-label={title} className="w-[26rem] gap-2 rounded-xl p-3" onCloseAutoFocus={(e) => e.preventDefault()}>{body}</PopoverContent></Popover>;
}
