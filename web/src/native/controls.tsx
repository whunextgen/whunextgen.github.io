// 改版（12-16）的控件：分段控件、带抓手的表单（半屏 / 全屏，下滑关闭）、确认框、列表行左滑操作、进度环、勾选圈。
// 规矩：朱红只用于主操作、选中、完成和进度；只读的表单只放关闭键，要提交的左边取消、右边完成；
// 破坏性操作先确认：标题是问句，正文写后果，按钮写完整动作，默认按钮是取消，红色不用来表示危险。
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Dialog as Primitive } from 'radix-ui';
import { Check, X } from 'lucide-react';
import { cn } from 'cn';
import { t } from '../i18n';
import { holdBack } from '../bridge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useIsMobile } from '@/hooks/use-mobile';

// ---------- 分段控件 ----------
// 切换同一内容的几种范围（本季 / 全年、等我办 / 在途）。手机上最多 5 段，多了改成下拉
export const SEGMENTS_MAX_PHONE = 5;
export function Segmented<V extends string>({ value, onChange, options, label, className, size = 'md' }: {
  value: V; onChange: (v: V) => void; options: [V, ReactNode][]; label: string; className?: string; size?: 'sm' | 'md';
}) {
  const mobile = useIsMobile();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  if (mobile && options.length > SEGMENTS_MAX_PHONE) {
    return (
      <Select value={value} onValueChange={(v) => onChange(v as V)}>
        <SelectTrigger aria-label={label} className={cn('h-11 w-full rounded-xl', className)}><SelectValue /></SelectTrigger>
        <SelectContent>{options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
      </Select>
    );
  }
  const i = options.findIndex(([v]) => v === value);
  const move = (d: number) => { const n = (i + d + options.length) % options.length; onChange(options[n][0]); refs.current[n]?.focus(); };
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex rounded-[9px] bg-[var(--zz-fill)] p-0.5', mobile ? 'h-9 w-full' : size === 'sm' ? 'h-6' : 'h-7', className)}
      onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(1); } if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(-1); } }}>
      {options.map(([v, l], k) => {
        const on = v === value;
        return (
          <button key={v} ref={(el) => { refs.current[k] = el; }} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} onClick={() => onChange(v)}
            className={cn('flex-1 rounded-[7px] px-3 text-sub whitespace-nowrap transition-colors', mobile && 'min-w-0 truncate px-1.5 text-[13px]',
              on ? 'bg-[var(--ctl)] font-medium shadow-[var(--ctl-sh)]' : 'text-foreground/80 hover:text-foreground')}>{l}</button>
        );
      })}
    </div>
  );
}

// 开着时按后退只关掉它
function useHoldBack(open: boolean, onClose: () => void) {
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => (open ? holdBack(() => close.current()) : undefined), [open]);
}

// ---------- 带抓手的表单 ----------
// 手机：从底部升起，顶上有抓手；half 半屏、full 全屏，拖抓手可在两档间切换，往下拖过一段就关闭。
// 宽屏：居中的对话框；要提交的按钮在右下（取消、完成），只读的只有右上角关闭键。
// 要提交的：给 onDone（或 form，用表单自己的 submit），doneLabel 写动作（发放、核对通过……）。只读的：两个都不给
export type Detent = 'half' | 'full';
// leading：只读表单里一层层点进去时，左上角的返回键（「我的 › 声望」）；要提交的表单左边仍是取消
export function FormSheet({ open, onClose, title, description, children, detent = 'half', onDone, form, doneLabel = t('完成'), busy, doneDisabled, wide, footer, leading }: {
  open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children: ReactNode; detent?: Detent;
  onDone?: () => void; form?: string; doneLabel?: string; busy?: boolean; doneDisabled?: boolean; wide?: boolean; footer?: ReactNode; leading?: ReactNode;
}) {
  const mobile = useIsMobile();
  const edit = !!(onDone || form);
  const [at, setAt] = useState<Detent>(detent);
  const [dy, setDy] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ y: number; id: number } | null>(null);
  useEffect(() => { if (open) { setAt(detent); setDy(0); } }, [open, detent]);
  useHoldBack(open, onClose);
  // 字号写成长度：写 text-body 会被类名合并当成颜色，把白字去掉
  const done = (
    <Button type={form ? 'submit' : 'button'} form={form} onClick={form ? undefined : onDone} disabled={busy || doneDisabled} data-primary-action=""
      className={cn(mobile && 'h-11 rounded-full px-4 text-(length:--zz-body)')}>{busy ? t('处理中…') : doneLabel}</Button>
  );
  const cancel = <Button type="button" variant={mobile ? 'ghost' : 'outline'} onClick={onClose} className={cn(mobile && 'glass h-11 rounded-full px-4 text-body')}>{t('取消')}</Button>;
  const close = (
    <Primitive.Close asChild>
      <Button type="button" variant="ghost" size="icon" aria-label={t('关闭')} className={cn(mobile ? 'glass size-11 rounded-full' : 'size-8 rounded-full')}><X className={mobile ? 'size-5' : 'size-4'} /></Button>
    </Primitive.Close>
  );
  const head = (
    <>
      <Primitive.Title className={cn('min-w-0 truncate text-center text-title font-semibold', !mobile && 'text-left whitespace-normal')}>{title}</Primitive.Title>
      {description ? <Primitive.Description asChild><div className="text-sub text-muted-foreground">{description}</div></Primitive.Description>
        : <Primitive.Description className="sr-only">{typeof title === 'string' ? title : ''}</Primitive.Description>}
    </>
  );
  if (!mobile) {
    return (
      <Primitive.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
        <Primitive.Portal>
          <Primitive.Overlay className="fixed inset-0 z-50 bg-black/20 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
          <Primitive.Content onOpenAutoFocus={(e) => { e.preventDefault(); const el = e.currentTarget as HTMLElement; (el.querySelector<HTMLElement>('[data-sheet-body] :is(input, textarea, select, [role=combobox])') ?? el).focus(); }} className={cn('fixed top-[12vh] left-1/2 z-50 flex max-h-[80dvh] w-[calc(100%-2rem)] -translate-x-1/2 flex-col gap-3 rounded-xl bg-popover p-5 text-body text-popover-foreground shadow-2xl ring-1 ring-[var(--zz-sep-2)] outline-none data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-top-2',
            wide ? 'sm:max-w-2xl' : 'sm:max-w-md')}>
            <div className="flex items-start gap-2">{!edit && leading}<div className="min-w-0 flex-1 space-y-1">{head}</div>{!edit && close}</div>
            <div data-sheet-body="" className="-mx-5 min-h-0 flex-1 overflow-y-auto px-5">{children}</div>
            {(edit || footer) && <div className="flex items-center justify-end gap-2 pt-1">{footer}{edit && <>{cancel}{done}</>}</div>}
          </Primitive.Content>
        </Primitive.Portal>
      </Primitive.Root>
    );
  }
  // 手机：拖抓手或标题栏
  const onDown = (e: React.PointerEvent) => { if ((e.target as HTMLElement).closest('button')) return; drag.current = { y: e.clientY, id: e.pointerId }; setDragging(true); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); };
  const onMove = (e: React.PointerEvent) => { if (drag.current) setDy(e.clientY - drag.current.y); };
  const onUp = () => {
    if (!drag.current) return;
    drag.current = null; setDragging(false);
    if (dy > 120) { if (at === 'full' && detent === 'half') setAt('half'); else onClose(); }
    else if (dy < -60 && at === 'half') setAt('full');
    setDy(0);
  };
  return (
    <Primitive.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-50 bg-black/25 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
        <Primitive.Content onOpenAutoFocus={(e) => { e.preventDefault(); const el = e.currentTarget as HTMLElement; el.focus(); }}
          style={{ transform: dy > 0 ? `translateY(${dy}px)` : undefined, height: at === 'full' ? 'calc(100dvh - 12px - env(safe-area-inset-top))' : dy < 0 ? `calc(55dvh + ${-dy}px)` : undefined }}
          className={cn('fixed inset-x-0 bottom-0 z-50 flex flex-col rounded-t-[28px] bg-background text-body shadow-2xl outline-none data-open:animate-in data-open:slide-in-from-bottom data-closed:animate-out data-closed:slide-out-to-bottom',
            at === 'half' && 'max-h-[92dvh] min-h-[40dvh]', !dragging && 'transition-[height,transform] duration-200')}>
          <div className="shrink-0 touch-none select-none" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
            <button type="button" aria-label={at === 'half' ? t('展开到全屏') : t('收回半屏')} onClick={() => setAt(at === 'half' ? 'full' : 'half')} className="mx-auto mt-1.5 flex h-4 w-12 items-center justify-center">
              <span aria-hidden className="h-[5px] w-9 rounded-full bg-[var(--zz-label-3)]" />
            </button>
            <div className="grid grid-cols-[minmax(44px,auto)_1fr_minmax(44px,auto)] items-center gap-2 px-4 pt-1 pb-2">
              <div>{edit ? cancel : leading}</div>
              <Primitive.Title className="min-w-0 truncate text-center text-title font-semibold">{title}</Primitive.Title>
              <div className="flex justify-end">{edit ? done : close}</div>
            </div>
            {description ? <Primitive.Description asChild><div className="px-5 pb-2 text-sub text-muted-foreground">{description}</div></Primitive.Description>
              : <Primitive.Description className="sr-only">{typeof title === 'string' ? title : ''}</Primitive.Description>}
          </div>
          <div data-sheet-body="" className="min-h-0 flex-1 overflow-y-auto px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
            {children}
            {footer && <div className="mt-4 flex flex-col gap-2">{footer}</div>}
          </div>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

// ---------- 确认框 ----------
// 标题是问句（「退回『ACL 注册费』？」），正文写后果，按钮写完整动作（「退回给成员甲」），默认按钮是取消；红色不表示危险。
// 可带一个输入项（退回原因），required 时没填不能确认。手机上是底部的操作表，宽屏是居中的提示框
export function ConfirmDialog({ open, title, body, action, onConfirm, onClose, input, busy, error }: {
  open: boolean; title: string; body?: ReactNode; action: string; onConfirm: (value: string) => void | Promise<unknown>; onClose: () => void;
  input?: { label: string; required?: boolean; value?: string }; busy?: boolean; error?: string;
}) {
  const mobile = useIsMobile();
  const [v, setV] = useState(input?.value ?? '');
  const [running, setRunning] = useState(false);
  const id = useId();
  useEffect(() => { if (open) setV(input?.value ?? ''); }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cancelRef = useRef<HTMLButtonElement>(null);
  useHoldBack(open, onClose);
  const block = busy || running || (!!input?.required && !v.trim());
  const go = async () => { if (block) return; setRunning(true); try { await onConfirm(v); } finally { setRunning(false); } };
  return (
    <Primitive.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-50 bg-black/25 data-open:animate-in data-open:fade-in-0" />
        <Primitive.Content role="alertdialog" onOpenAutoFocus={(e) => { e.preventDefault(); (input ? document.getElementById(id) : cancelRef.current)?.focus(); }}
          className={cn('fixed z-50 flex flex-col gap-3 bg-popover p-5 text-center text-popover-foreground shadow-2xl ring-1 ring-[var(--zz-sep-2)] outline-none data-open:animate-in data-open:fade-in-0',
            mobile ? 'inset-x-2.5 bottom-[max(10px,env(safe-area-inset-bottom))] rounded-[28px] data-open:slide-in-from-bottom' : 'top-1/2 left-1/2 w-[min(20rem,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl data-open:zoom-in-95')}>
          {!mobile && <span aria-hidden className="mx-auto flex size-11 items-center justify-center rounded-xl bg-brand text-lg font-bold text-white">{t('正')}</span>}
          <Primitive.Title className="text-title font-semibold">{title}</Primitive.Title>
          {body ? <Primitive.Description asChild><div className="text-sub text-muted-foreground">{body}</div></Primitive.Description> : <Primitive.Description className="sr-only">{title}</Primitive.Description>}
          {input && <Input id={id} aria-label={input.label} placeholder={input.required ? t('{label}（必填）', { label: input.label }) : input.label} value={v} onChange={(e) => setV(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }} className={cn(mobile && 'h-11 rounded-xl text-body')} />}
          {error && <p role="alert" className="text-sub text-destructive">{error}</p>}
          <div className={cn('mt-1 flex gap-2', mobile ? 'flex-col-reverse' : 'flex-row')}>
            {/* 默认按钮是取消：打开时焦点在它上面，回车即取消 */}
            <Button ref={cancelRef} type="button" variant={mobile ? 'ghost' : 'secondary'} onClick={onClose} className={cn('flex-1', mobile ? 'h-12 rounded-full text-body font-semibold' : 'font-semibold')}>{t('取消')}</Button>
            <Button type="button" variant="secondary" onClick={go} disabled={block} className={cn('flex-1', mobile && 'h-12 rounded-full text-body')}>{running || busy ? t('处理中…') : action}</Button>
          </div>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

// ---------- 列表行左滑操作 ----------
// 手机上往左滑露出右侧的操作（最多三个，最右的是主操作，朱红）；宽屏和键盘：行获得焦点或鼠标移上去时显示同样的按钮。
export interface SwipeAction { label: string; onClick: () => void; primary?: boolean }
export function SwipeRow({ children, actions, className }: { children: ReactNode; actions: SwipeAction[]; className?: string }) {
  const mobile = useIsMobile();
  const W = 76 * actions.length;
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number; base: number; lock?: 'h' | 'v' } | null>(null);
  const swiped = useRef(false);   // 刚滑过：松手后紧跟的那次点击不算点行
  if (!mobile) {
    return (
      <div className={cn('group relative flex items-center', className)} data-row="">
        <div className="min-w-0 flex-1">{children}</div>
        <div className="flex shrink-0 gap-1.5 pl-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          {actions.map((a) => <Button key={a.label} size="sm" variant={a.primary ? 'default' : 'secondary'} onClick={a.onClick}>{a.label}</Button>)}
        </div>
      </div>
    );
  }
  const down = (e: React.PointerEvent) => { start.current = { x: e.clientX, y: e.clientY, base: x }; };
  const move = (e: React.PointerEvent) => {
    const s = start.current; if (!s) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!s.lock) { if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return; s.lock = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v'; if (s.lock === 'h') { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setDragging(true); } }
    if (s.lock === 'h') setX(Math.max(-W - 24, Math.min(0, s.base + dx)));
  };
  const up = () => { if (start.current?.lock === 'h') { swiped.current = true; setX(x < -W / 2 ? -W : 0); } start.current = null; setDragging(false); };
  return (
    <div className={cn('relative overflow-hidden', className)} data-row="">
      <div className="absolute inset-y-0 right-0 flex" style={{ width: W }} aria-hidden={x === 0}>
        {actions.map((a) => (
          <button key={a.label} type="button" tabIndex={x === 0 ? -1 : 0} onClick={() => { setX(0); a.onClick(); }}
            className={cn('flex flex-1 items-center justify-center text-body text-white', a.primary ? 'bg-brand' : 'bg-[color-mix(in_srgb,var(--zz-label)_45%,var(--zz-surface))]')}>{a.label}</button>
        ))}
      </div>
      <div className={cn('relative touch-pan-y bg-card', !dragging && 'transition-transform duration-200')} style={{ transform: `translateX(${x}px)` }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onClickCapture={(e) => { if (swiped.current) { swiped.current = false; e.preventDefault(); e.stopPropagation(); return; } if (x !== 0) { e.preventDefault(); e.stopPropagation(); setX(0); } }}>
        {children}
      </div>
    </div>
  );
}

// ---------- 进度环 ----------
// value 0–1；朱红弧在灰色轨道上。label 给读屏（「三项推进做了 2 项」），children 放在环中间
export function ProgressRing({ value, size = 40, stroke = 4, label, children, className }: { value: number; size?: number; stroke?: number; label: string; children?: ReactNode; className?: string }) {
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} className={cn('relative inline-flex shrink-0 items-center justify-center', className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--zz-fill-2)" strokeWidth={stroke} />
        {v > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--brand)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v)} className="transition-[stroke-dashoffset] duration-500" />}
      </svg>
      {children != null && <span className="absolute inset-0 flex items-center justify-center text-small font-semibold tabular-nums">{children}</span>}
    </span>
  );
}

// ---------- 勾选圈 ----------
// 做完的事打勾：空心圆 → 朱红实心加白勾。只显示（不可点）的不给 onChange
export function CheckCircle({ checked, onChange, label, size = 22, disabled }: { checked: boolean; onChange?: (v: boolean) => void; label: string; size?: number; disabled?: boolean }) {
  const mark = (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors', checked ? 'border-brand bg-brand text-white' : 'border-[var(--zz-label-3)]')} style={{ width: size, height: size }}>
      {checked && <Check style={{ width: size * 0.62, height: size * 0.62 }} strokeWidth={3} />}
    </span>
  );
  if (!onChange) return <span role="img" aria-label={`${label}：${checked ? t('已完成') : t('未完成')}`} className="inline-flex">{mark}</span>;
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full disabled:opacity-40 md:min-h-0 md:min-w-0">{mark}</button>
  );
}
