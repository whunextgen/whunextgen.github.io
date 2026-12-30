// 办到哪一步：一排步骤（StepStrip）、一列先后（Timeline）、一步的记号（StepMark）。进度条 Bar 在 group.tsx，进度环和勾选圈在 controls.tsx。
// 做完的朱红勾，当前一步朱红圈，没到的空圈
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { t } from '../i18n';
import { DoneIcon } from './icons';

// 点得开的给 href 或 onClick；办不了的 disabled，灰显
export interface Step { no?: string; name: string; sub?: ReactNode; state: 'done' | 'now' | 'todo'; href?: string; onClick?: () => void; disabled?: boolean; selected?: boolean }
export function StepMark({ state }: { state: Step['state'] }) {
  if (state === 'done') return <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-full bg-brand text-white"><DoneIcon className="size-3" strokeWidth={3} /></span>;
  if (state === 'now') return <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-full border-2 border-brand"><span className="size-1 rounded-full bg-brand" /></span>;
  return <span aria-hidden className="size-4 shrink-0 rounded-full border-2 border-label-3" />;
}
const STATE_TEXT = { done: t('已完成'), now: t('当前'), todo: t('未开始') };
export function StepStrip({ steps, label, className }: { steps: Step[]; label: string; className?: string }) {
  const mobile = useIsMobile();
  if (mobile) {
    // 手机：横向滚动的胶囊，默认滚到选中（或当前）的一步
    return (
      <nav aria-label={label} className={cn('-mx-4 flex gap-2 overflow-x-auto px-4 py-1', className)}
        ref={(el) => { const on = el?.querySelector<HTMLElement>('[aria-current]'); if (el && on) el.scrollLeft = on.offsetLeft - 16; }}>
        {steps.map((s) => {
          const inner = <><StepMark state={s.state} /><span className="whitespace-nowrap">{s.no ? `${s.no} ` : ''}{s.name}</span></>;
          const cls = cn('flex h-11 shrink-0 items-center gap-2 rounded-full bg-card px-4 text-sub ring-1 ring-sep', (s.selected ?? s.state === 'now') && 'font-semibold text-brand ring-2 ring-brand', s.disabled && 'opacity-50');
          return s.href && !s.disabled ? <a key={s.name} href={s.href} onClick={s.onClick} aria-current={s.selected ? 'step' : undefined} className={cls}>{inner}</a>
            : <span key={s.name} aria-current={s.selected ? 'step' : undefined} aria-disabled={s.disabled} className={cls}>{inner}</span>;
        })}
      </nav>
    );
  }
  return (
    <nav aria-label={label} className={cn('grid overflow-hidden rounded-xl bg-card ring-1 ring-sep', className)} style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((s, i) => {
        const on = s.selected ?? s.state === 'now';
        const inner = (
          <>
            <span className="flex items-center gap-2"><StepMark state={s.state} />
              {s.no && <span className="text-small text-muted-foreground tabular-nums">{s.no}</span>}
              <b className={cn('truncate text-sub font-semibold', on && 'text-brand')}>{s.name}</b></span>
            {s.sub != null && <span className={cn('mt-1 block truncate text-small', on ? 'text-brand' : 'text-muted-foreground')}>{s.sub}</span>}
            <span className="sr-only">{STATE_TEXT[s.state]}</span>
          </>
        );
        const cls = cn('min-w-0 px-3 py-3 text-left', i > 0 && 'border-l border-sep', on && 'shadow-[inset_0_-2px_0_var(--brand)]', s.disabled ? 'cursor-default opacity-50' : (s.href || s.onClick) && 'hover:bg-fill');
        if (s.disabled) return <span key={s.name} className={cls} aria-disabled>{inner}</span>;
        if (s.href) return <a key={s.name} href={s.href} onClick={s.onClick} className={cls} aria-current={on ? 'step' : undefined}>{inner}</a>;
        if (s.onClick) return <button key={s.name} type="button" onClick={s.onClick} className={cls} aria-current={on ? 'step' : undefined}>{inner}</button>;
        return <span key={s.name} className={cls} aria-current={on ? 'step' : undefined}>{inner}</span>;
      })}
    </nav>
  );
}

// 一件事的先后（提交、确认、核对……），竖着排；at 是办好的时间
export function Timeline({ items, className }: { items: { label: ReactNode; at?: ReactNode; state: Step['state'] }[]; className?: string }) {
  return (
    <ol className={cn('space-y-3', className)}>
      {items.map((x, i) => (
        <li key={i} className="flex items-start gap-3 text-sub">
          <span className="flex h-[1lh] items-center"><StepMark state={x.state} /></span>
          <span className={cn('min-w-0 flex-1', x.state === 'now' && 'font-semibold text-brand', x.state === 'todo' && 'text-muted-foreground')}>{x.label}</span>
          {x.at != null && <span className="shrink-0 text-small text-muted-foreground tabular-nums">{x.at}</span>}
        </li>
      ))}
    </ol>
  );
}
