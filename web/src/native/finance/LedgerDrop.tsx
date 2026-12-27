// 校准：把几份学校明细账一起拖上来（或选文件），按文件里的卡号认出是哪张卡，一份一行先列差异，再一起确认。
// 文件只在浏览器里读；写入仍走 import_ledger（pages/Ledger.tsx 的 importLedger），规则和在卡页导入一份一样。文件里写了卡号的，后台不许导到别的卡号上，所以只在没写卡号、或同一卡号有几张卡时让人选。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { view, type Card, type Req } from '../../api';
import { diffLedger, ledgerGap } from '../../finpaste';
import { pickCard } from '../../pages/Import';
import { LEDGER_TYPES, importLedger, loadLedger, type Ledger, type LedgerDone, type LedgerOpts } from '../../pages/Ledger';
import { money } from '../../ui';
import { t } from '../../i18n';
import { Button } from '@/components/ui/button';
import { Group } from '../group';
import { State, pickCls } from './kit';

interface Item { key: string; file: string; led?: Ledger; err?: string; card: string; choices: Card[]; opts: LedgerOpts; done?: LedgerDone; fail?: string }
const nameOf = (c: Card) => `${c.name} ${c.card_no} · ${c.year}`;
const LINE = 8;   // 展开后先列几笔

async function readOne(f: File, cards: Card[], key: string): Promise<Item> {
  const base: Item = { key, file: f.name, card: '', choices: [], opts: { pooled: false, setIncome: true, setBalance: true } };
  try {
    const led = await loadLedger(f), live = cards.filter((c) => c.status === 'active'), no = led.cardNo;
    const it: Item = { ...base, led, opts: { ...base.opts, pooled: led.noCtrl, setBalance: led.ending != null } };
    if (!no) return { ...it, choices: live };
    const same = live.filter((c) => c.card_no.trim() === no.trim());
    if (!same.length) return { ...it, err: cards.some((c) => c.card_no.trim() === no.trim()) ? t('卡号 {0} 的经费卡已结清，不能再导入。学校还有出账的，先请中心负责人在「结清」改回未结清。', { 0: no }) : t('没有卡号 {0} 的经费卡：还没开的先开卡；卡号登记错的，在卡页点「经费卡号」改。', { 0: no }) };
    const hit = pickCard(same, no, led.rows[led.rows.length - 1]?.on).card;
    return { ...it, choices: same, card: hit?.card_id ?? '' };
  } catch (e) { return { ...base, err: (e as Error).message }; }
}

/** open：外面（工具栏的「导入明细账」）点一下就选文件 */
export function LedgerDrop({ cards, onDone, open }: { cards: Card[]; onDone: () => void; open: { current: (() => void) | null } }) {
  const input = useRef<HTMLInputElement>(null), [items, setItems] = useState<Item[]>([]), [reqs, setReqs] = useState<Record<string, Req[]>>({}), [over, setOver] = useState(false), [busy, setBusy] = useState(false), seq = useRef(0);
  const live = useRef(cards); live.current = cards;
  const need = (id: string) => { if (id) void view<Req>('request', { card_id: id }).then((rs) => setReqs((o) => ({ ...o, [id]: rs })), (e) => setItems((xs) => xs.map((x) => (x.card === id ? { ...x, fail: (e as Error).message } : x)))); };
  const add = async (fs: File[]) => {
    const got = await Promise.all(fs.map((f) => readOne(f, live.current, `f${++seq.current}`)));
    setItems((xs) => [...xs.filter((x) => !x.done), ...got]); [...new Set(got.map((x) => x.card))].forEach(need);
  };
  const addRef = useRef(add); addRef.current = add;
  open.current = () => input.current?.click();
  // 整页都能放：拖着文件进来时，放文件的地方亮起来
  useEffect(() => {
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files'); let depth = 0;
    const on: [string, (e: DragEvent) => void][] = [['dragenter', (e) => { if (files(e)) { depth++; setOver(true); } }], ['dragleave', (e) => { if (files(e) && --depth <= 0) { depth = 0; setOver(false); } }], ['dragover', (e) => { if (files(e)) e.preventDefault(); }],
      ['drop', (e) => { if (!files(e)) return; e.preventDefault(); depth = 0; setOver(false); void addRef.current([...e.dataTransfer!.files]); }]];
    on.forEach(([k, f]) => window.addEventListener(k, f as EventListener)); return () => on.forEach(([k, f]) => window.removeEventListener(k, f as EventListener));
  }, []);
  const patch = (key: string, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const cardOf = (x: Item) => x.choices.find((c) => c.card_id === x.card);
  const ready = items.filter((x) => x.led && !x.err && !x.done && x.card && reqs[x.card]);
  const run = async () => {
    setBusy(true);
    // 一份一份写：写之前按这张卡最新的记录重新比一遍，同一张卡有两份的不会重复
    for (const x of ready) {
      const c = cardOf(x)!;
      try { const now = await view<Req>('request', { card_id: c.card_id }, { fresh: true }); patch(x.key, { done: await importLedger(c, x.led!, diffLedger(x.led!.rows, now), { ...x.opts, pooled: c.pooled || x.opts.pooled }), fail: undefined }); }
      catch (e) { patch(x.key, { fail: (e as Error).message }); }
    }
    setBusy(false); onDone();
  };
  return <div className="mb-4">
    <input ref={input} type="file" multiple hidden accept={LEDGER_TYPES} aria-label={t('选择明细账文件')} onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) void add(fs); }} />
    <button type="button" onClick={() => input.current?.click()} className={cn('block min-h-11 w-full rounded-xl border border-dashed border-[var(--zz-sep-2)] px-3.5 py-2.5 text-left text-sub text-muted-foreground hover:bg-[var(--zz-fill)]', over && 'border-brand bg-[var(--zz-fill)] text-foreground')}>
      {over ? t('松手就读这几份') : <><span className="text-foreground">{t('把学校明细账拖到这里，或点这里选文件')}</span> {t('一次可以几份，.xls 或 CSV；先列差异，确认后才写入。')}</>}</button>
    {items.length > 0 && <section aria-label={t('要导入的明细账')} className="mt-3 space-y-2">
      <Group>{items.map((x) => <Line key={x.key} x={x} c={cardOf(x)} reqs={reqs[x.card]} twice={items.some((y) => y !== x && !y.done && !!x.card && y.card === x.card)} pick={(id) => { patch(x.key, { card: id, fail: undefined }); need(id); }} set={(o) => patch(x.key, { opts: { ...x.opts, ...o } })} drop={() => setItems((xs) => xs.filter((y) => y.key !== x.key))} busy={busy} />)}</Group>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {items.some((x) => !x.done && !ready.includes(x)) && <span className="mr-auto px-1 text-small text-muted-foreground">{t('还没选卡、读不了的几份不会导入。')}</span>}
        <Button type="button" variant="secondary" className="max-md:h-11" disabled={busy} onClick={() => setItems([])}>{items.every((x) => x.done) ? t('知道了') : t('都不导了')}</Button>
        {ready.length > 0 && <Button type="button" className="max-md:h-11" disabled={busy} onClick={() => void run()}>{busy ? t('写入中…') : t('导入这 {0} 份', { 0: ready.length })}</Button>}
      </div></section>}
  </div>;
}

function Line({ x, c, reqs, twice, pick, set, drop, busy }: { x: Item; c?: Card; reqs?: Req[]; twice: boolean; pick: (id: string) => void; set: (o: Partial<LedgerOpts>) => void; drop: () => void; busy: boolean }) {
  const [more, setMore] = useState(false), [all, setAll] = useState(false), led = x.led;
  const d = led && reqs ? diffLedger(led.rows, reqs) : null, gap = led && d ? ledgerGap(led, d) : null, own = led?.rows.filter((r) => r.expense > 0).length ?? 0;
  const bits: ReactNode[] = !d ? [] : [t('新增 {0} 笔', { 0: d.fresh.length - d.match }), t('对上 {0} 笔', { 0: d.match }), t('已有 {0} 笔', { 0: d.spend.length - d.fresh.length }), d.income.length > 0 && t('收入 {0} 笔 {1}', { 0: d.income.length, 1: money(d.incomeSum) })].filter(Boolean);
  const box = 'flex min-h-9 items-center gap-2 text-sub max-md:min-h-11';
  return <div className="border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0" data-ledger={x.file}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="min-w-0 flex-1 basis-48"><span className="block text-sub break-all text-muted-foreground">{x.file}</span>
        {c && x.choices.length === 1 ? <b className="block text-body font-medium">{nameOf(c)}</b>
          : led && !x.err && <select className={cn(pickCls, 'mt-1 w-full max-w-80 bg-[var(--zz-fill-2)]')} aria-label={t('{0} 是哪张卡的', { 0: x.file })} value={x.card} disabled={busy || !!x.done} onChange={(e) => pick(e.target.value)}><option value="">{led.cardNo ? t('这个卡号有几张卡，选一张') : t('文件里没有卡号，选一张卡')}</option>{x.choices.map((o) => <option key={o.card_id} value={o.card_id}>{nameOf(o)}</option>)}</select>}</span>
      {x.done ? <State tone="done">{[t('已导入：新增 {0} 笔', { 0: x.done.added }), t('对上 {0} 笔', { 0: x.done.matched ?? 0 }), x.done.skipped > 0 && t('{0} 笔已有没重复写', { 0: x.done.skipped }), x.done.incomes > 0 && t('收入 {0} 笔', { 0: x.done.incomes })].filter(Boolean).join(t('，'))}</State>
        : d && <span className="text-sub tabular-nums">{bits.map((b, i) => <span key={i} className="mr-3 inline-block">{b}</span>)}</span>}
      {!x.done && d && <State tone={gap === 0 ? 'done' : 'alert'}>{gap == null ? t('文件里没有期末余额') : gap === 0 ? t('余额相符') : t('余额差 {0}', { 0: money(gap) })}</State>}
      {!x.done && <span className="ml-auto flex gap-1">{d && <Button type="button" variant="ghost" className="max-md:h-11" aria-expanded={more} onClick={() => setMore(!more)}>{more ? t('收起') : t('看明细')}</Button>}<Button type="button" variant="ghost" className="max-md:h-11" disabled={busy} onClick={drop} aria-label={t('不导 {0}', { 0: x.file })}>{t('不导')}</Button></span>}
    </div>
    {x.err && <p role="alert" className="mt-1 text-sub"><State tone="alert">{x.err}</State></p>}
    {x.fail && <p role="alert" className="mt-1 text-sub"><State tone="alert">{t('没导成：{0}', { 0: x.fail })}</State></p>}
    {!x.done && d && c && led && (() => { const w = [x.opts.setIncome && d.income.length > 0 && t('下达数和已到账改为 {0}（现在 {1}、{2}）', { 0: money(d.incomeSum), 1: c.granted != null ? money(c.granted) : t('未填'), 2: c.received != null ? money(c.received) : t('未填') }), x.opts.setBalance && led.ending != null && t('学校余额改为 {0}', { 0: money(led.ending) })].filter(Boolean); return w.length > 0 && <p className="mt-1 text-small text-muted-foreground">{t('导入后')}{t('：')}{w.join(t('，'))}</p>; })()}
    {!x.done && twice && <p className="mt-1 text-small text-muted-foreground">{t('这张卡还有另一份，两份里相同的行只写一次。')}</p>}
    {!x.done && led && led.skipped.length > 0 && <p className="mt-1 text-small text-muted-foreground">{t('{0} 行红字（负数）不导入，要手工处理：', { 0: led.skipped.length })}{led.skipped.slice(0, 3).map((s) => s.text).join(t('；'))}</p>}
    {!x.done && c && led && !c.pooled && x.opts.pooled && <p className="mt-1 text-small">{t('文件里没按科目控制，导入后这张卡改为只控总额；不改的在「看明细」里去掉。')}</p>}
    {more && !x.done && d && led && c && <div className="mt-2 rounded-lg bg-[var(--zz-fill)] px-3 py-2">
      {!c.pooled && <label className={box}><input type="checkbox" className="size-4" checked={x.opts.pooled} onChange={(e) => set({ pooled: e.target.checked })} />{t('只控总额，不按科目控制')}</label>}
      <label className={box}><input type="checkbox" className="size-4" checked={x.opts.setIncome} onChange={(e) => set({ setIncome: e.target.checked })} />{t('存收入，下达数和已到账按收入合计 {0} 更新（现在下达数 {1}）', { 0: money(d.incomeSum), 1: c.granted != null ? money(c.granted) : t('未填') })}</label>
      <label className={box}><input type="checkbox" className="size-4" checked={x.opts.setBalance} disabled={led.ending == null} onChange={(e) => set({ setBalance: e.target.checked })} />{t('学校余额更新为 {0}（现在 {1}）', { 0: led.ending != null ? money(led.ending) : '—', 1: c.school_balance != null ? money(c.school_balance) : t('未填') })}</label>
      <p className="mt-1 text-small text-muted-foreground">{t('支出共 {0} 笔 {1}，要写入的 {2} 笔 {3}：', { 0: own, 1: money(d.spendSum), 2: d.fresh.length, 3: money(d.freshSum) })}</p>
      <ul className="text-sub">{(all ? d.fresh : d.fresh.slice(0, LINE)).map((r) => <li key={r.line} className="flex gap-3 border-t border-[var(--zz-sep)] py-1"><span className="shrink-0 tabular-nums">{r.on}</span><span className="min-w-0 flex-1 break-words">{r.title}<span className="ml-2 text-small text-muted-foreground">{[r.voucher, r.name].filter(Boolean).join(' · ')}</span></span><span className="shrink-0 tabular-nums">{money(r.expense)}</span></li>)}</ul>
      {d.fresh.length > LINE && !all && <Button type="button" variant="ghost" onClick={() => setAll(true)}>{t('全部列出 {0} 笔', { 0: d.fresh.length })}</Button>}
    </div>}
  </div>;
}
