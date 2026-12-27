// 财务的「点格子就改」：表里一格点开一张小单子，改完就地存，不离开这一页（和人员名单同一种做法）。单据、经费卡、核算、工资几处共用这一份。
// 存用调用方给的 save（多半是 finedit 的 saveEdit：只传改了的格，同一格刚被别人改过的不存）。额度、状态、权限都由后台判断，这里只照写原因。
// 键盘：上下键在同一列里走，回车打开；存好后落到下一行的同一格，接着回车就能一路改下去；Esc 不存，回到原来那一格。
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { cn } from 'cn';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { FormSheet, notify, type Field } from '../kit';

type Vals = Record<string, string>;
const openAs = (fields: Field[]): Vals => Object.fromEntries(fields.map((f) => [f.name, f.value ?? '']));
const boxCls = 'w-full rounded-lg border border-input bg-transparent px-2.5 text-sub';

/** 一张小单子。选项不超过 6 个、只有这一格的，点一下就存；其余的填好按回车或「保存」。hint 可以跟着填的内容变（如还剩多少）。
 * blank：先填好的是建议值，不改也能存；ask：只有几个选项也要再点一次「保存」（一次改几条时用） */
export function MiniForm({ fields, save, hint, submit = t('保存'), blank, ask }: { fields: Field[]; save: (v: Vals) => Promise<unknown>; hint?: ReactNode | ((v: Vals) => ReactNode); submit?: string; blank?: boolean; ask?: boolean }) {
  const [first] = useState(() => openAs(fields)), [v, setV] = useState(first), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const chips = (f: Field) => !!f.options && f.options.length <= 6, quick = !ask && fields.length === 1 && chips(fields[0]);
  const run = async (x: Vals) => {
    if (busy) return;
    if (!blank && fields.every((f) => x[f.name].trim() === first[f.name].trim())) { setErr(t('没有改动。')); return; }
    const miss = fields.find((f) => (f.required ?? true) && f.type !== 'check' && !x[f.name].trim());
    if (miss) { setErr(t('请填写{0}', { 0: miss.label })); return; }
    setBusy(true); setErr('');
    try { await save(x); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const set = (f: Field, x: string) => { const n = { ...v, [f.name]: x }; setV(n); setErr(''); if (quick && x !== first[f.name]) void run(n); };
  return (
    <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); void run(v); }}>
      {err && <p role="alert" className="rounded-lg bg-[var(--zz-fill)] px-3 py-2 text-sub">{err}</p>}
      {fields.map((f, i) => { const id = `fc-${f.name}`, on = i === 0; return (
        <div key={f.name} className="space-y-1.5">
          {fields.length > 1 && <label htmlFor={chips(f) ? undefined : id} className="block text-small font-medium text-muted-foreground">{f.label}</label>}
          {chips(f) ? <div role="group" aria-label={f.label} className="flex flex-wrap gap-1.5">{f.options!.map(([k, name], j) => <button key={k} type="button" disabled={busy} autoFocus={on && j === 0} aria-pressed={v[f.name] === k} onClick={() => set(f, k)}
              className={cn('min-h-8 rounded-lg bg-[var(--zz-fill)] px-2.5 py-1 text-left text-sub hover:bg-[var(--zz-fill-2)] max-md:min-h-11', v[f.name] === k && 'bg-primary font-medium text-primary-foreground hover:bg-primary')}>{name}</button>)}</div>
            : f.options ? <PickOne id={id} f={f} v={v[f.name]} auto={on} busy={busy} set={(x) => set(f, x)} />
              : f.type === 'area' ? <textarea id={id} aria-label={f.label} autoFocus={on} rows={3} className={cn(boxCls, 'py-1.5')} value={v[f.name]} onChange={(e) => set(f, e.target.value)} />
                : <Input id={id} aria-label={f.label} autoFocus={on} type={f.type === 'date' || f.type === 'month' ? f.type : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined} className={cn('h-8 max-md:h-11', f.type === 'number' && 'text-right tabular-nums')}
                    value={v[f.name]} onFocus={(e) => { if (f.type === 'number') e.currentTarget.select(); }} onChange={(e) => set(f, f.type === 'number' ? e.target.value.replace(/[,，\s¥]/g, '') : e.target.value)} />}
        </div>); })}
      {hint && <div className="text-small text-muted-foreground">{typeof hint === 'function' ? hint(v) : hint}</div>}
      {!quick && <Button type="submit" disabled={busy} className="w-full max-md:h-11">{busy ? t('保存中…') : submit}</Button>}
    </form>
  );
}

// 选项多的（预算行、经费卡、人）：打几个字就能找到，点一下选中
function PickOne({ id, f, v, set, auto, busy }: { id: string; f: Field; v: string; set: (x: string) => void; auto: boolean; busy: boolean }) {
  const [q, setQ] = useState(''), ws = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = f.required === false ? [['', t('不填')] as [string, string], ...f.options!.filter(([k]) => k !== '')] : f.options!;
  const xs = all.filter(([, n]) => ws.every((w) => n.toLowerCase().includes(w)));
  const shown = ws.length ? xs : [...xs.filter(([k]) => k === v), ...xs.filter(([k]) => k !== v)];
  return <div className="space-y-1.5">
    <Input id={id} type="search" autoFocus={auto} className="h-8 max-md:h-11" aria-label={f.label} placeholder={t('打几个字找')} value={q} onChange={(e) => setQ(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && ws.length && shown[0]) { e.preventDefault(); set(shown[0][0]); setQ(''); } }} />
    <div role="group" aria-label={f.label} className="-mx-1 max-h-56 overflow-y-auto">{shown.length === 0 ? <p className="px-2 py-2 text-sub text-muted-foreground">{t('没有匹配的。')}</p>
      : shown.slice(0, 60).map(([k, n]) => <button key={k} type="button" disabled={busy} aria-pressed={v === k} onClick={() => set(k)} className={cn('block w-full rounded-lg px-2 py-1.5 text-left text-sub hover:bg-[var(--zz-fill)] max-md:py-3', v === k && 'bg-[var(--zz-fill-2)] font-medium')}>{n}</button>)}
      {shown.length > 60 && <p className="px-2 py-1.5 text-small text-muted-foreground">{t('还有 {0} 个，再打几个字。', { 0: shown.length - 60 })}</p>}</div></div>;
}

/** 表里的一格。fields 不给就是不能改，只显示文字；fields 用函数，点开才算（选项多时省事）。done：存好后提示的一句话 */
export function EditCell({ col, name, label, text, note, fields, save, hint, submit, done, empty = t('填'), right, className, blank }: {
  col: string; name: string; label: string; text: ReactNode; note?: ReactNode; fields?: () => Field[]; save?: (v: Vals) => Promise<unknown>; hint?: ReactNode | ((v: Vals) => ReactNode);
  submit?: string; done?: (v: Vals) => string; empty?: string; right?: boolean; className?: string; blank?: boolean;   // blank：先填好的是建议，原样保存也算
}) {
  const mobile = useIsMobile(), [open, setOpen] = useState(false), at = useRef<HTMLButtonElement>(null), next = useRef(false);
  const live = useRef(true); useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  if (!fields || !save) return <span className={className}>{text}{note}</span>;
  const title = t('{0}的{1}', { 0: name, 1: label });
  const go = (step: number) => { const xs = [...document.querySelectorAll<HTMLElement>(`[data-fin-cell="${col}"]`)], i = at.current ? xs.indexOf(at.current) : -1; (xs[i + step] ?? xs[i])?.focus(); };
  const face = <button ref={at} type="button" data-fin-cell={col} aria-label={t('改{0}', { 0: title })} aria-haspopup="dialog" aria-expanded={open} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
    onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); go(e.key === 'ArrowDown' ? 1 : -1); } }}
    className={cn('-mx-2 -my-1 block min-h-7 w-[calc(100%+1rem)] rounded-md px-2 py-1 hover:bg-[var(--zz-fill-2)] focus-visible:bg-[var(--zz-fill-2)] max-md:min-h-11', right ? 'text-right tabular-nums' : 'text-left', open && 'bg-[var(--zz-fill-2)]', className)}>
    {text || <span className="text-[var(--zz-label-3)]">{empty}</span>}{note}</button>;
  const body = open && <MiniForm fields={fields()} blank={blank} hint={hint} submit={submit} save={async (v) => { await save(v); next.current = true; if (live.current) setOpen(false); notify.ok(done?.(v) ?? t('已保存：{0}', { 0: title })); }} />;
  if (mobile) return <>{face}<FormSheet open={open} onClose={() => setOpen(false)} title={title}><div className="pt-1 pb-2">{body}</div></FormSheet></>;
  return <Popover open={open} onOpenChange={setOpen}><PopoverAnchor asChild>{face}</PopoverAnchor>
    {open && <PopoverContent align={right ? 'end' : 'start'} aria-label={title} className="w-80 gap-3 rounded-xl p-3.5" onClick={(e) => e.stopPropagation()} onCloseAutoFocus={(e) => { e.preventDefault(); if (next.current) go(1); else at.current?.focus(); next.current = false; }}>
      <p className="text-sub font-semibold">{title}</p>{body}</PopoverContent>}</Popover>;
}

export interface BatchDone { ok: number; bad: { name: string; why: string }[] }
/** 几条一起办：一条一条照单条的办法存，没办成的写明是哪条、为什么；办成的照常生效 */
export async function eachOf<T>(rows: T[], name: (r: T) => string, run: (r: T) => Promise<unknown>): Promise<BatchDone> {
  const r: BatchDone = { ok: 0, bad: [] };
  for (const x of rows) { try { await run(x); r.ok++; } catch (e) { r.bad.push({ name: name(x), why: (e as Error).message }); } }
  return r;
}
export function BatchLine({ r, onClose }: { r: BatchDone; onClose: () => void }) {
  return <div role="status" className="mb-3 flex items-start gap-3 rounded-xl bg-[var(--zz-fill)] py-1.5 pr-1.5 pl-3.5 text-sub"><span className="min-w-0 flex-1 py-1">{t('办好 {0} 条', { 0: r.ok })}{r.bad.length > 0 && <>{t('，{0} 条没办成：', { 0: r.bad.length })}
    {r.bad.map((x, i) => <span key={i} className="block">{x.name}{t('：')}{x.why}</span>)}</>}</span><Button type="button" variant="secondary" onClick={onClose}>{t('知道了')}</Button></div>;
}
