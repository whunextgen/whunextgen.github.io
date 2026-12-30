// 课题预算明细表尾的一行：直接在表里填一条新的，回车加上，接着填下一条。要带资源计划的点「带资源计划」走原来的表单。
import { useRef, useState, type KeyboardEvent } from 'react';
import type { BudgetCategory } from '../api';
import { t } from '../i18n';
import { money } from '../base';
import { Button, Input, SelectBox } from '../native/kit';

const clean = (s: string) => s.replace(/[^\d.]/g, '');
export interface NewLine { category: string; purpose: string; q: string[] }
export function NewLineRow({ id, cats, QN, extra, add, more, onDirty }: { id: string; cats: BudgetCategory[]; QN: string[]; extra: number; add: (v: NewLine) => Promise<unknown>; more: () => void; onDirty: (d: boolean) => void }) {
  const none = { category: '', purpose: '', q: ['', '', '', ''] };
  const [v, setV] = useState<NewLine>(none), [busy, setBusy] = useState(false), [err, setErr] = useState(''), at = useRef<HTMLTableRowElement>(null);
  const sum = v.q.reduce((s, x) => s + (Number(x) || 0), 0), dirty = !!v.purpose.trim() || sum > 0;
  const set = (x: Partial<NewLine>) => { const n = { ...v, ...x }; setV(n); setErr(''); onDirty(!!n.purpose.trim() || n.q.some((y) => Number(y) > 0)); };
  const run = async () => {
    if (busy) return;
    const miss = !v.category ? ['select', t('选科目')] : !v.purpose.trim() ? ['input', t('填用途')] : sum <= 0 ? ['input[data-q]', t('至少填一个季度的金额')] : null;
    if (miss) { setErr(miss[1]); at.current?.querySelector<HTMLElement>(miss[0])?.focus(); return; }
    setBusy(true); setErr('');
    try { await add(v); setV({ ...none, category: v.category }); onDirty(false); setTimeout(() => at.current?.querySelector<HTMLInputElement>('input')?.focus(), 0); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const enter = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); void run(); } };
  return <tbody className="newline"><tr ref={at} id={id} onKeyDown={enter}>
    <td><SelectBox value={v.category} label={t('新一行的科目')} blank={t('选科目')} onChange={(x) => set({ category: x })} options={cats.map((c): [string, string] => [c.id, c.name])} /></td>
    <td><Input value={v.purpose} placeholder={t('用途')} aria-label={t('新一行的用途')} onChange={(e) => set({ purpose: e.target.value })} />{err && <span role="alert" className="mt-1 block text-small text-bad">{err}</span>}</td>
    {v.q.map((x, i) => <td key={i} className="r"><Input data-q={i} type="text" inputMode="decimal" value={x} aria-label={t('新一行的{0}', { 0: QN[i] })} onChange={(e) => set({ q: v.q.map((y, k) => (k === i ? clean(e.target.value) : y)) })} /></td>)}
    <td className="r">{sum > 0 ? money(sum) : ''}</td>{Array.from({ length: extra }, (_, i) => <td key={i} />)}
    <td className="r"><div className="flex justify-end gap-2"><Button size="sm" disabled={busy} onClick={() => void run()}>{busy ? t('保存中…') : t('加上')}</Button><Button size="sm" onClick={more}>{t('带资源计划')}</Button></div></td></tr></tbody>;
}
