// 几笔一起入账：一行一张单据，日期、凭证号、金额逐格可填，填了哪一行就选上哪一行；也可以从 Excel 粘贴几列，先看清哪一行对到哪一张，再存。
// 存用 post_voucher_each（0760）：能办的照常入，没办成的留在表里、写明原因。金额够不够、状态对不对都由后台判断
import { useRef, useState } from 'react';
import { cn } from 'cn';
import { rpc, type Req } from '../../api';
import { money, num } from '../../ui';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { asDate, asMoney, matchPaste, readPaste, type PasteHit, type PasteLine, type PasteMiss } from './pastePost';
import { keepPostedOn, postedOn } from './acts';

interface Vals { posted_on: string; amount: string; voucher_no: string }
type Key = keyof Vals;
interface Snap { f: Record<string, Vals>; on: Set<string>; from: Record<string, PasteHit>; miss: PasteMiss[] }
const HOW: Record<PasteHit['how'], string> = { amount: t('金额对上'), title: t('事项对上'), same: t('金额相同的有几张，按先后对的，请核对'), order: t('没有金额，按先后对的，请核对') };
const WHY: Record<PasteMiss['why'], string> = { none: t('没有金额相同的单据'), many: t('金额相同的有几张，分不清是哪张'), rest: t('下面没有单据了') };

export function BatchPost({ rows: all, cardName, onDone, onCancel, picked: first }: { picked?: Set<string>; rows: Req[]; cardName: Map<string, string>; onDone: (n: number) => void; onCancel: () => void }) {
  const mobile = useIsMobile(), box = useRef<HTMLFormElement>(null);
  const [gone, setGone] = useState<Set<string>>(new Set()), rows = all.filter((r) => !gone.has(r.id));
  const [on, setOn] = useState<Set<string>>(() => new Set(first ?? []));
  const [f, setF] = useState<Record<string, Vals>>(() => Object.fromEntries(all.map((r) => [r.id, { posted_on: postedOn(), amount: String(num(r.amount)), voucher_no: '' }])));
  const [from, setFrom] = useState<Record<string, PasteHit>>({}), [miss, setMiss] = useState<PasteMiss[]>([]), [undo, setUndo] = useState<Snap | null>(null);
  const [bad, setBad] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [error, setError] = useState(''), [asked, setAsked] = useState(false), [day, setDay] = useState(postedOn());
  const val = (r: Req): Vals => f[r.id] ?? { posted_on: postedOn(), amount: String(num(r.amount)), voucher_no: '' };
  const picked = rows.filter((r) => on.has(r.id));
  const clear = (id: string) => setBad((b) => { const n = { ...b }; delete n[id]; return n; });
  const patch = (r: Req, p: Partial<Vals>) => { setF((o) => ({ ...o, [r.id]: { ...val(r), ...o[r.id], ...p } })); setOn((s) => new Set(s).add(r.id)); clear(r.id); setAsked(false); };
  const toggle = (id: string, v: boolean) => { setOn((s) => { const n = new Set(s); if (v) n.add(id); else n.delete(id); return n; }); clear(id); };

  // ---------- 粘贴 ----------
  const fill = (r: Req, l: PasteLine, old: Vals): Vals => ({ posted_on: l.date || old.posted_on, amount: l.amount || old.amount, voucher_no: l.voucher || old.voucher_no });
  const paste = (text: string, at = 0) => {
    const lines = readPaste(text, rows.map((r) => num(r.amount)));
    if (!lines.length) return;
    const { hits, misses } = matchPaste(lines, rows.map((r) => ({ id: r.id, title: r.title, amount: num(r.amount) })), at);
    setUndo({ f, on, from, miss });
    const nf = { ...f }, non = new Set(on), nfrom = { ...from };
    for (const h of hits) { const r = rows.find((x) => x.id === h.id)!; nf[h.id] = fill(r, h.line, val(r)); non.add(h.id); nfrom[h.id] = h; }
    setF(nf); setOn(non); setFrom(nfrom); setMiss(misses); setBad({}); setAsked(false); setError('');
  };
  const back = () => { if (!undo) return; setF(undo.f); setOn(undo.on); setFrom(undo.from); setMiss(undo.miss); setUndo(null); };
  // 没对上的一行由人指给一张单据
  const give = (m: PasteMiss, id: string) => { const r = rows.find((x) => x.id === id); if (!r) return; patch(r, fill(r, m.line, val(r))); setFrom((o) => ({ ...o, [id]: { id, line: m.line, how: 'amount' } })); setMiss((xs) => xs.filter((x) => x !== m)); };
  const onPaste = (e: React.ClipboardEvent, at = 0) => { const s = e.clipboardData.getData('text/plain'); if (/[\t\n]/.test(s.trim())) { e.preventDefault(); paste(s, at); } };

  // ---------- 键盘：上下键在同一列里走，回车到下一行，最后一行回车落到「入账」 ----------
  const move = (e: React.KeyboardEvent, i: number, k: Key) => {
    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' || e.key === 'Enter' ? 1 : 0;
    if (!step || e.nativeEvent.isComposing || (k === 'posted_on' && e.key !== 'Enter')) return;
    e.preventDefault();
    const to = box.current?.querySelector<HTMLInputElement>(`[data-at="${i + step}-${k}"]`);
    if (to) { to.focus(); to.select?.(); } else if (e.key === 'Enter') box.current?.querySelector<HTMLElement>('[data-save]')?.focus();
  };
  const save = async () => {
    if (busy || !picked.length) return;
    const wrong: Record<string, string> = {};
    for (const r of picked) { const x = val(r); if (!asDate(x.posted_on)) wrong[r.id] = t('没填入账日期'); else if (!asMoney(x.amount)) wrong[r.id] = t('入账金额没填对'); }
    if (Object.keys(wrong).length) { setBad(wrong); return; }
    const none = picked.filter((r) => !val(r).voucher_no.trim()).length;
    if (none && !asked) { setAsked(true); return; }
    setBusy(true); setError('');
    try {
      const x = await rpc('post_voucher_each', { rows: picked.map((r) => ({ id: r.id, ...val(r), amount: asMoney(val(r).amount) })) }) as { ok: string[]; bad: { id: string; why: string }[] };
      if (x.ok.length) keepPostedOn(val(picked[0]).posted_on);
      if (!x.bad.length) { onDone(gone.size + x.ok.length); return; }
      setGone(new Set([...gone, ...x.ok])); setOn(new Set(x.bad.map((b) => b.id))); setBad(Object.fromEntries(x.bad.map((b) => [b.id, b.why]))); setUndo(null);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  const box1 = (r: Req, i: number, k: Key) => { const x = val(r), label = { posted_on: t('入账日期'), amount: t('入账金额'), voucher_no: t('凭证号') }[k];
    return <Input aria-label={`${r.title}${t('：')}${label}`} data-at={`${i}-${k}`} type={k === 'posted_on' ? 'date' : 'text'} inputMode={k === 'amount' ? 'decimal' : undefined} maxLength={k === 'voucher_no' ? 60 : undefined} autoFocus={!mobile && i === 0 && k === 'voucher_no'}
      className={cn('h-8 bg-card max-md:h-11', k === 'amount' && 'text-right tabular-nums')} value={x[k]} onKeyDown={(e) => move(e, i, k)} onPaste={(e) => onPaste(e, i)} onFocus={(e) => { if (k === 'amount') e.currentTarget.select(); }}
      onChange={(e) => patch(r, { [k]: k === 'amount' ? e.target.value.replace(/[,，\s¥￥]/g, '') : e.target.value })} />; };
  const note = (r: Req) => { const h = from[r.id], d = num(val(r).amount) - num(r.amount); return <>
    {h && <span className="block text-small text-muted-foreground">{t('粘贴的第 {0} 行，{1}', { 0: h.line.no, 1: HOW[h.how] })}</span>}
    {on.has(r.id) && val(r).amount && Math.abs(d) >= 0.005 && <span className="block text-small font-medium">{d > 0 ? t('比申请多 {0}', { 0: money(d) }) : t('比申请少 {0}', { 0: money(-d) })}</span>}
    {bad[r.id] && <span role="alert" className="block text-small font-semibold">{t('没入：{0}', { 0: bad[r.id] })}</span>}</>; };
  const tick = (r: Req) => <Checkbox aria-label={t('入账：{title}', { title: r.title })} className="align-middle after:absolute after:-inset-1 after:content-['']" checked={on.has(r.id)} onCheckedChange={(v) => toggle(r.id, v === true)} />;
  const none = picked.filter((r) => !val(r).voucher_no.trim()).length, free = rows.filter((r) => !from[r.id]), okd = Object.keys(from).filter((id) => rows.some((r) => r.id === id)).length;

  return (
    <form ref={box} noValidate className="space-y-3 pb-20" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-60 flex-1 space-y-1"><span className="block text-small text-muted-foreground">{t('从 Excel 复制几列（凭证号、金额、日期，先后不限）粘到这里；粘到下面任一格也行')}</span>
          <textarea rows={mobile ? 2 : 1} aria-label={t('粘贴学校的入账清单')} value="" placeholder={t('在这里粘贴，先对给你看，不会直接入账')} className="block w-full resize-none rounded-lg border border-input bg-card px-2.5 py-1.5 text-sub" onChange={(e) => { if (e.target.value.trim()) paste(e.target.value); }} onPaste={(e) => { e.preventDefault(); paste(e.clipboardData.getData('text/plain')); }} /></label>
        <span className="flex items-end gap-2"><label className="space-y-1"><span className="block text-small text-muted-foreground">{t('日期一样的')}</span><Input type="date" className="h-8 bg-card max-md:h-11" value={day} onChange={(e) => setDay(e.target.value)} /></label>
          <Button type="button" variant="secondary" className="max-md:h-11" disabled={!day} onClick={() => { const xs = picked.length ? picked : rows; setF((o) => ({ ...o, ...Object.fromEntries(xs.map((r) => [r.id, { ...val(r), posted_on: day }])) })); }}>{picked.length ? t('填到选中的 {0} 笔', { 0: picked.length }) : t('填到每一笔')}</Button></span>
      </div>
      {(okd > 0 || miss.length > 0) && <div role="status" className="rounded-xl bg-[var(--zz-fill)] px-3.5 py-2.5 text-sub">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span>{t('粘贴的已对上 {0} 笔，填在下面，看过再入账。', { 0: okd })}</span>{undo && <Button type="button" variant="secondary" className="max-md:h-11" onClick={back}>{t('撤回这次粘贴')}</Button>}</span>
        {miss.length > 0 && <ul className="mt-1.5 space-y-1.5">{miss.map((m) => <li key={m.line.no} className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="min-w-0">{t('第 {0} 行没对上：{1}（{2}）', { 0: m.line.no, 1: m.line.raw, 2: WHY[m.why] })}</span>
          <select aria-label={t('第 {0} 行对到哪张单据', { 0: m.line.no })} className="h-8 max-w-full rounded-lg bg-card px-2 text-sub max-md:h-11" value="" onChange={(e) => give(m, e.target.value)}><option value="">{t('指给一张单据')}</option>
            {[...free].sort((a, b) => Math.abs(num(a.amount) - num(m.line.amount)) - Math.abs(num(b.amount) - num(m.line.amount))).map((r) => <option key={r.id} value={r.id}>{r.title} {money(r.amount)}</option>)}</select></li>)}</ul>}</div>}
      {gone.size > 0 && <p role="status" className="px-1 text-sub">{t('已入账 {0} 笔。下面是没办成的和还没填的。', { 0: gone.size })}</p>}

      {mobile ? <div className="overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]">{rows.map((r, i) => <div key={r.id} className={cn('space-y-2 border-b border-[var(--zz-sep)] px-3.5 py-3 last:border-b-0', on.has(r.id) && 'bg-[var(--zz-fill)]')}>
        <label className="flex min-h-11 items-center gap-3"><span className="relative">{tick(r)}</span><span className="min-w-0 flex-1"><span className="block text-body">{r.title}</span><span className="block text-small text-muted-foreground tabular-nums">{t('申请 {0}', { 0: money(r.amount) })} · {cardName.get(r.card_id ?? '') ?? '—'}</span></span></label>
        <div className="grid grid-cols-2 gap-2"><label className="col-span-2 space-y-1"><span className="block text-small text-muted-foreground">{t('凭证号')}</span>{box1(r, i, 'voucher_no')}</label>
          <label className="space-y-1"><span className="block text-small text-muted-foreground">{t('入账日期')}</span>{box1(r, i, 'posted_on')}</label><label className="space-y-1"><span className="block text-small text-muted-foreground">{t('入账金额')}</span>{box1(r, i, 'amount')}</label></div>{note(r)}</div>)}</div>
        : <div className="overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]"><table className="w-full border-collapse text-left text-sub" aria-label={t('一起入账')}>
          <thead><tr className="border-b border-[var(--zz-sep)] text-small text-muted-foreground [&>th]:px-2 [&>th]:py-2 [&>th]:font-medium">
            <th scope="col" className="w-9 pl-3.5!"><Checkbox aria-label={t('全选')} checked={picked.length === 0 ? false : picked.length === rows.length ? true : 'indeterminate'} onCheckedChange={(v) => setOn(new Set(v === true ? rows.map((r) => r.id) : []))} /></th>
            <th scope="col">{t('事项')}</th><th scope="col">{t('经费卡')}</th><th scope="col" className="text-right">{t('申请金额')}</th><th scope="col" className="w-52">{t('凭证号')}</th><th scope="col" className="w-40">{t('入账日期')}</th><th scope="col" className="w-36 pr-3.5! text-right">{t('入账金额')}</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={r.id} className={cn('border-b border-[var(--zz-sep)] align-top last:border-b-0 [&>td]:px-2 [&>td]:py-1.5', on.has(r.id) && 'bg-[var(--zz-fill)]')}>
            <td className="relative pt-3! pl-3.5!">{tick(r)}</td><td className="pt-2.5!"><a href={`#/requests/${r.id}`} className="text-body hover:underline">{r.title}</a>{note(r)}</td><td className="pt-3! text-muted-foreground">{cardName.get(r.card_id ?? '') ?? '—'}</td><td className="pt-3! text-right whitespace-nowrap text-muted-foreground tabular-nums">{money(r.amount)}</td>
            <td>{box1(r, i, 'voucher_no')}</td><td>{box1(r, i, 'posted_on')}</td><td className="pr-3.5!">{box1(r, i, 'amount')}</td></tr>)}</tbody></table></div>}

      <div className={cn('sticky z-10 flex flex-wrap items-center gap-2 rounded-xl bg-popover px-3.5 py-2.5 text-sub shadow-lg ring-1 ring-[var(--zz-sep-2)]', mobile ? 'bottom-[calc(5.5rem+env(safe-area-inset-bottom))]' : 'bottom-3')}>
        <span className="min-w-0 flex-1 tabular-nums">{picked.length ? t('选中 {0} 笔，合计 {1}', { 0: picked.length, 1: money(picked.reduce((s, r) => s + num(asMoney(val(r).amount)), 0)) }) : t('填哪一行就选上哪一行')}
          {asked && none > 0 && <b role="alert" className="block font-semibold">{t('有 {0} 笔没填凭证号。确实没有的，再按一次「入账」。', { 0: none })}</b>}
          {Object.keys(bad).length > 0 && <b role="alert" className="block font-semibold">{t('{0} 笔没入，原因写在那一行。', { 0: Object.keys(bad).length })}</b>}
          {error && <b role="alert" className="block font-semibold">{error}</b>}</span>
        <Button type="button" variant="secondary" className="max-md:h-11" onClick={() => (gone.size ? onDone(gone.size) : onCancel())}>{gone.size ? t('先到这里') : t('取消')}</Button>
        {picked.length > 0 && <Button type="submit" data-save="" className="max-md:h-11" disabled={busy}>{busy ? t('入账中…') : t('入账 {length} 笔', { length: picked.length })}</Button>}
      </div>
    </form>
  );
}
