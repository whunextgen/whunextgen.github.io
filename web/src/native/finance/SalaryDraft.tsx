// 工资表草稿的几样部件（Salary.tsx 用）：还缺什么、一次加几个人、提交前的缺项单子。
// 后台提交时只挡一种：没有基本工资、也没有奖金的，要有大于 0 的金额和原因。没挂劳务行、没写校内外的只写明，不挡。
import { useState } from 'react';
import { cn } from 'cn';
import { rpc } from '../../api';
import { saveEdit } from '../../finedit';
import { money, num } from '../../ui';
import { t } from '../../i18n';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Panel } from '../kit';
import { eachOf, type BatchDone } from './cell';

export interface DraftLine { id: string; person_id: string; person_name: string; base: string; amount: string; adjust_note: string | null; campus: string | null; charge_line_id?: string | null; bonuses?: unknown[] }
export type Gap = 'pay' | 'campus' | 'charge';
export const lacksPay = (l: DraftLine) => (num(l.base) === 0 || num(l.amount) <= 0) && !(l.bonuses ?? []).length && (num(l.amount) <= 0 || !l.adjust_note?.trim());
export const gapsOf = (lines: DraftLine[]): Record<Gap, DraftLine[]> => ({ pay: lines.filter(lacksPay), campus: lines.filter((l) => !l.campus), charge: lines.filter((l) => !l.charge_line_id && num(l.amount) > 0) });
export const cellId = (l: { id: string }, g: Gap) => `sal-${l.id}-${g}`;
/** 跳到这个人的这一格并点开 */
export function jump(l: DraftLine, g: Gap) {
  setTimeout(() => { const b = document.getElementById(cellId(l, g))?.querySelector<HTMLElement>('button'); b?.scrollIntoView({ block: 'center' }); b?.focus({ preventScroll: true }); b?.click(); }, 60);
}
const names = (xs: DraftLine[]) => xs.map((l) => l.person_name).join(t('、'));

/** 名单上面一直写着的一行：几个人、多少钱、还缺什么；点了跳到缺的那一格，再点跳下一个 */
export function DraftHead({ lines, total }: { lines: DraftLine[]; total: number }) {
  const g = gapsOf(lines), [at, setAt] = useState<Partial<Record<Gap, string>>>({});
  const next = (k: Gap) => { const xs = g[k], i = xs.findIndex((l) => l.id === at[k]), l = xs[(i + 1) % xs.length]; setAt({ ...at, [k]: l.id }); jump(l, k); };
  const chip = (k: Gap, text: string, must?: boolean) => g[k].length > 0 && <Button type="button" variant="secondary" size="sm" className={cn('max-md:h-11', must && 'text-bad')} title={names(g[k])} onClick={() => next(k)}>{text}</Button>;
  return <div role="status" data-draft-head="" className="sticky top-15 z-10 mb-3 flex min-h-11 flex-wrap items-center gap-2 rounded-xl bg-[var(--zz-surface)] px-3.5 max-md:flex-nowrap max-md:overflow-x-auto max-md:*:shrink-0 py-1.5 text-sub ring-1 ring-[var(--zz-sep)]">
    <span className="mr-auto tabular-nums"><b className="font-semibold">{t('共 {0} 人，合计 {1}', { 0: lines.length, 1: money(total) })}</b>{g.pay.length === 0 && lines.length > 0 && <span className="text-muted-foreground">{t('；金额都填好了')}</span>}</span>
    {chip('pay', t('{0} 人还缺金额或原因', { 0: g.pay.length }), true)}{chip('campus', t('{0} 人没写校内外', { 0: g.campus.length }))}{chip('charge', t('{0} 人没挂劳务行', { 0: g.charge.length }))}</div>;
}

/** 提交前还缺的：挡着提交的逐个列出，点名字就去补 */
export function LackPanel({ open, lines, pending, onClose }: { open: boolean; lines: DraftLine[]; pending: number; onClose: () => void }) {
  const g = gapsOf(lines);
  return <Panel open={open} onClose={onClose} title={t('还不能提交')} description={t('这张表共 {0} 人，下面的补好再提交。', { 0: lines.length })}>
    {g.pay.length > 0 && <><p className="mb-2 text-sub">{t('{0} 人没有基本工资也没有奖金，要填大于 0 的金额和原因：', { 0: g.pay.length })}</p>
      <div className="mb-4 flex flex-wrap gap-2">{g.pay.map((l) => <Button key={l.id} type="button" variant="secondary" className="max-md:h-11" onClick={() => { onClose(); setTimeout(() => jump(l, 'pay'), 250); }}>{l.person_name}</Button>)}</div></>}
    {pending > 0 && <p className="mb-4 text-sub">{t('还有 {0} 笔课题提报的劳务待确认，在名单下面确认或退回。', { 0: pending })}</p>}
    <SoftGaps lines={lines} /></Panel>;
}
/** 只写明、不挡提交的 */
export function SoftGaps({ lines }: { lines: DraftLine[] }) {
  const g = gapsOf(lines), row = (xs: DraftLine[], text: string) => xs.length > 0 && <span className="block text-small text-muted-foreground">{text}{names(xs)}</span>;
  return <>{row(g.charge, t('没挂劳务行（不挡提交）{0} 人：', { 0: g.charge.length }))}{row(g.campus, t('没写校内外（不挡提交）{0} 人：', { 0: g.campus.length }))}</>;
}

export interface Addable { id: string; name: string; base: string | null; grade_label: string | null; way_label: string }
type Fill = { amount: string; note: string };
/** 加人：打字找、一次勾几个；没有基本工资的当场写金额和原因。last 是上一张工资表里这个人的金额和原因 */
export function AddPeople({ open, month, people, last, first, onClose, onDone }: { open: boolean; month: string; people: Addable[]; last: Map<string, { amount: string; adjust_note: string | null; bonuses?: unknown[] }>; first: string[]; onClose: () => void; onDone: (r: BatchDone) => void }) {
  const [on, setOn] = useState<Set<string>>(new Set(first)), [q, setQ] = useState(''), [fill, setFill] = useState<Record<string, Fill>>({}), [busy, setBusy] = useState(0), [err, setErr] = useState('');
  const none = (p: Addable) => num(p.base) === 0;
  // 上一张手填过金额和原因的，先带上，是建议
  const hint = (p: Addable): Fill | null => { const l = last.get(p.id); return none(p) && l && num(l.amount) > 0 && l.adjust_note && !(l.bonuses ?? []).length ? { amount: String(num(l.amount)), note: l.adjust_note } : null; };
  const val = (p: Addable): Fill => fill[p.id] ?? hint(p) ?? { amount: '', note: '' };
  const w = q.trim().toLowerCase(), shown = people.filter((p) => !w || p.name.toLowerCase().includes(w));
  const groups: [string, Addable[]][] = [[t('上一张有、这张没有'), shown.filter((p) => last.has(p.id))], [t('有基本工资'), shown.filter((p) => !last.has(p.id) && !none(p))], [t('没有基本工资，勾选后写金额和原因'), shown.filter((p) => !last.has(p.id) && none(p))]];
  const toggle = (ids: string[], v: boolean) => { const n = new Set(on); ids.forEach((i) => (v ? n.add(i) : n.delete(i))); setOn(n); setErr(''); };
  const chosen = people.filter((p) => on.has(p.id)), sum = chosen.reduce((s, p) => s + (none(p) ? num(val(p).amount) : num(p.base)), 0);
  const miss = chosen.filter((p) => none(p) && !(num(val(p).amount) > 0 && val(p).note.trim()));
  const run = async () => {
    if (chosen.length === 0) { setErr(t('请至少勾选一人')); return; }
    if (miss.length) { setErr(t('还没写金额或原因：{0}', { 0: miss.map((p) => p.name).join(t('、')) })); const p = miss[0]; setQ(''); setTimeout(() => document.getElementById(`add-${num(val(p).amount) > 0 ? 'note' : 'amount'}-${p.id}`)?.focus(), 30); return; }
    let i = 0;
    const r = await eachOf(chosen, (p) => p.name, async (p) => {
      setBusy(++i);
      const id = await rpc('add_salary_line', { month, person: p.id, campus: null }) as string;
      if (none(p)) { try { await saveEdit('salary_line', id, { amount: '0', note: null }, { amount: val(p).amount, note: val(p).note.trim() }); } catch (e) { throw new Error(t('已列入，但金额没存上：{0}', { 0: (e as Error).message })); } }
    });
    setBusy(0); onDone(r);
  };
  return <Panel open={open} onClose={onClose} title={t('加人')} description={t('可以一次勾几个。基本工资由级别带出。')}>
    <div className="sticky top-0 z-10 -mx-1 bg-popover px-1 pb-2"><Input type="search" autoFocus aria-label={t('找人')} placeholder={t('打名字找')} className="h-9 max-md:h-11" value={q} onChange={(e) => setQ(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && w && shown[0]) { e.preventDefault(); toggle([shown[0].id], !on.has(shown[0].id)); setQ(''); } }} /></div>
    {shown.length === 0 && <p className="py-3 text-sub text-muted-foreground">{t('没有匹配的。')}</p>}
    {groups.map(([title, xs]) => xs.length > 0 && <section key={title} className="mb-3">
      <div className="flex items-center gap-2 py-1"><h3 className="flex-1 text-small font-medium text-muted-foreground">{title}</h3><Button type="button" size="sm" variant="secondary" className="max-md:h-11" onClick={() => toggle(xs.map((p) => p.id), !xs.every((p) => on.has(p.id)))}>{xs.every((p) => on.has(p.id)) ? t('都不勾') : t('都勾上（{0} 人）', { 0: xs.length })}</Button></div>
      {xs.map((p) => { const v = val(p), sel = on.has(p.id); return <div key={p.id} className="border-b border-[var(--zz-sep)] last:border-b-0">
        <label className="flex min-h-10 items-center gap-3 py-1 text-sub max-md:min-h-12"><Checkbox checked={sel} onCheckedChange={(x) => toggle([p.id], x === true)} /><span className="min-w-0 flex-1">{p.name}<span className="ml-2 text-small text-muted-foreground">{[p.grade_label && t(p.grade_label), t(p.way_label)].filter(Boolean).join(' · ')}</span></span><span className="tabular-nums text-muted-foreground">{none(p) ? t('没有基本工资') : money(p.base)}</span></label>
        {sel && none(p) && <div className="flex gap-2 pb-2 pl-7">
          <Input id={`add-amount-${p.id}`} aria-label={t('{0}的金额', { 0: p.name })} placeholder={t('金额')} inputMode="decimal" className="h-8 w-28 text-right tabular-nums max-md:h-11" value={v.amount} onFocus={(e) => e.currentTarget.select()} onChange={(e) => { setErr(''); setFill({ ...fill, [p.id]: { ...v, amount: e.target.value.replace(/[^\d.]/g, '') } }); }} />
          <Input id={`add-note-${p.id}`} aria-label={t('{0}的原因', { 0: p.name })} placeholder={t('原因')} className="h-8 flex-1 max-md:h-11" value={v.note} onChange={(e) => { setErr(''); setFill({ ...fill, [p.id]: { ...v, note: e.target.value } }); }} /></div>}
        {sel && !fill[p.id] && hint(p) && <p className="pb-2 pl-7 text-small text-muted-foreground">{t('建议：先带上了上一张的金额和原因，可以改。')}</p>}
      </div>; })}
    </section>)}
    <div className="sticky bottom-0 -mx-4 border-t border-[var(--zz-sep)] bg-popover px-4 pt-3 pb-1">{err && <p role="alert" className="mb-2 text-sub text-bad">{err}</p>}
      <Button type="button" className="w-full max-md:h-11" disabled={busy > 0} onClick={() => void run()}>{busy > 0 ? t('正在加第 {0} 人，共 {1} 人', { 0: busy, 1: chosen.length }) : chosen.length ? t('加 {0} 人，合计 {1}', { 0: chosen.length, 1: money(sum) }) : t('先勾选要加的人')}</Button></div>
  </Panel>;
}
