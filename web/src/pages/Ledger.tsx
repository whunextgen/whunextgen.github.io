import { useMemo, useState, type DragEvent } from 'react';
import { type ApiError, rpc, type Card, type Req } from '../api';
import { money } from '../base';
import { Pane } from '../native/pane';
import { Button, CheckLine, Labeled, Note, Status, TableBox } from '../native/kit';
import { amt, parse } from './Import';
import { readXls } from '../xls';
import { t, tn } from '../i18n';
import { diffLedger, ledgerGap } from '../finpaste';

// 在经费卡上导入学校财务系统导出的「项目收支明细账」：收入行更新下达数和已到账，支出行记为已入账，期末余额更新学校余额。
// 文件只在浏览器里读；先列出与中台现有记录的差异，确认后才写入。重复导入不重复写入。

interface Row { line: number; on: string; voucher: string; reimb: string; title: string; code: string; name: string; income: number; expense: number; balance: number | null }
export interface Ledger { project: string; cardNo: string | null; opening: number; hasOpening: boolean; rows: Row[]; ending: number | null; skipped: { line: number; text: string; why: string }[]; noCtrl: boolean }

// 学校报销单号（0354）：有这一列的，导入时按单号先对学校审核中的申请
const COL: [keyof typeof IDX, RegExp][] = [['ctrl', /额度控制/], ['on', /凭证日期|日期/], ['voucher', /凭证编号|凭证号/], ['reimb', /报销单号|报销单编号|报销单据号/], ['title', /摘要/], ['code', /科目编号|科目代码/], ['name', /科目名称/], ['income', /收入/], ['expense', /支出/], ['balance', /余额/]];
const IDX = { on: -1, voucher: -1, reimb: -1, title: -1, code: -1, name: -1, income: -1, expense: -1, balance: -1, ctrl: -1 };
const decode = (buf: ArrayBuffer) => { const u = new TextDecoder('utf-8').decode(buf); return u.includes('�') ? new TextDecoder('gb18030').decode(buf) : u; };

export function readLedger(tv: string[][]): Ledger {
  const h = tv.findIndex((r) => r.some((x) => /凭证日期/.test(x)) && r.some((x) => /摘要/.test(x)));
  if (h < 0) throw new Error(t('未找到表头。须为学校财务系统导出的项目收支明细账，表头含凭证日期、凭证编号、摘要、科目名称、项目收入、项目支出、项目余额。'));
  const idx = { ...IDX }; for (const [k, re] of COL) idx[k] = tv[h].findIndex((x) => re.test(x));
  const miss = (['on', 'title', 'expense'] as const).filter((k) => idx[k] < 0);
  if (miss.length > 0) throw new Error(t('表头缺少必要的列：凭证日期、摘要、项目支出。'));
  const head = tv.slice(0, h).flat().find((x) => /项目[：:]/.test(x)) ?? '';
  const project = (head.split(/项目[：:]/)[1] ?? '').trim();
  const at = (r: string[], k: keyof typeof IDX) => (idx[k] >= 0 ? (r[idx[k]] ?? '').trim() : '');
  // 表头「项目：」后面打头的编号就是经费卡号（0354 起导入时和所选的卡对照）
  const cardNo = (project.match(/^([A-Za-z0-9][A-Za-z0-9-]{3,})/) ?? [])[1] ?? null;
  const out: Ledger = { project, cardNo, opening: 0, hasOpening: false, rows: [], ending: null, skipped: [], noCtrl: true };
  tv.slice(h + 1).forEach((r, i) => {
    const line = h + 2 + i, on = (at(r, 'on').match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/) ?? []).slice(1), title = at(r, 'title'), bal = amt(at(r, 'balance'));
    if (on.length < 3) { if (/年初余额/.test(title) && bal != null) { out.opening = bal; out.hasOpening = true; } return; }
    const income = amt(at(r, 'income')) ?? 0, expense = amt(at(r, 'expense')) ?? 0;
    const row: Row = { line, on: `${on[0]}-${on[1].padStart(2, '0')}-${on[2].padStart(2, '0')}`, voucher: at(r, 'voucher'), reimb: at(r, 'reimb'), title, code: at(r, 'code'), name: at(r, 'name'), income, expense, balance: bal };
    if (bal != null) out.ending = bal;
    if (at(r, 'ctrl')) out.noCtrl = false;
    if (expense < 0 || income < 0) out.skipped.push({ line, text: `${row.on} ${row.voucher} ${title} ${money(income || expense)}`, why: t('红字（负数）行，未导入，请在中台手工处理') });
    else if (income > 0 || expense > 0) out.rows.push(row);
  });
  return out;
}

// 读一份文件：只在浏览器里读，读不了的说明原因
export async function loadLedger(f: File): Promise<Ledger> {
  if (/\.xlsx$/i.test(f.name)) throw new Error(t('暂不支持 .xlsx，请使用学校系统导出的 .xls，或另存为 CSV。'));
  const buf = await f.arrayBuffer();
  return readLedger(/\.xls$/i.test(f.name) ? readXls(buf) : parse(decode(buf)));
}
export interface LedgerOpts { pooled: boolean; setIncome: boolean; setBalance: boolean }
export interface LedgerDone { added: number; matched?: number; skipped: number; amount: number; incomes: number }
// 写入都走 import_ledger：卡页导一份、校准列表一次导几份，写法是同一处
export const importLedger = (card: Card, led: Ledger, d: ReturnType<typeof diffLedger<Row>>, o: LedgerOpts): Promise<LedgerDone> => rpc('import_ledger', { card_id: card.card_id,
  rows: d.fresh.map((x) => ({ posted_on: x.on, voucher_no: x.voucher, reimb_no: x.reimb || null, title: x.title, amount: x.expense, school_code: x.code, school_name: x.name })),
  incomes: o.setIncome ? d.income.map((x) => ({ posted_on: x.on, voucher_no: x.voucher, title: x.title, amount: x.income, school_code: x.code, school_name: x.name })) : null,
  opening: o.setIncome && led.hasOpening ? led.opening : null, balance: o.setBalance && led.ending != null ? led.ending : null, pooled: o.pooled, card_no: led.cardNo }) as Promise<LedgerDone>;
export const LEDGER_TYPES = '.xls,.csv,.tsv,.txt,application/vnd.ms-excel,text/csv,text/plain';

export function LedgerImport({ card, reqs, onDone }: { card: Card; reqs: Req[]; onDone: () => void }) {
  const [led, setLed] = useState<Ledger | null>(null);
  const [file, setFile] = useState('');
  const [pooled, setPooled] = useState(card.pooled);
  const [setIncome, setSetIncome] = useState(true);
  const [setBalance, setSetBalance] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<[string, string] | null>(null);

  const load = async (f: File) => {
    setMsg(null); setLed(null); setFile(f.name);
    try { const l = await loadLedger(f); setLed(l); setPooled(card.pooled || l.noCtrl); } catch (e) { setMsg(['bad', (e as Error).message]); }
  };

  // 中台里这张卡已入账的支出，按凭证编号、金额、日期、摘要对；文件里多出来的才写入
  const view = useMemo(() => (led ? diffLedger(led.rows, reqs) : null), [led, reqs]), off = led && view ? ledgerGap(led, view) : null;
  const drop = (e: DragEvent) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void load(f); };

  const confirm = async () => {
    if (!led || !view) return;
    setBusy(true); setMsg(null);
    try {
      const r = await importLedger(card, led, view, { pooled, setIncome, setBalance });
      setMsg(['ok', t('已导入：新增已入账支出 {added} 笔{0}，合计 {1}{2}{3}{4}。', { added: r.added, 0: r.matched ? t('，另有 {matched} 笔与在途的支出申请对应、已转为已入账', { matched: r.matched }) : '', 1: money(r.amount), 2: r.skipped ? t('；{skipped} 笔中台已有，未重复写入', { skipped: r.skipped }) : '', 3: setIncome ? t('；收入明细新增 {incomes} 笔，下达数和已到账按收入明细合计更新{0}', { incomes: r.incomes, 0: led.hasOpening ? t('，上年结转更新为 {0}', { 0: money(led.opening) }) : '' }) : '', 4: setBalance && led.ending != null ? t('；学校余额更新为 {0}', { 0: money(led.ending) }) : '' })]);
      setLed(null); setFile(''); onDone();
    } catch (e) { setMsg(['bad', (e as ApiError).message]); }
    setBusy(false);
  };

  return (
    <Pane title={t('导入明细账')} note={t('学校财务系统导出的项目收支明细账')}><div onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      <p className="mb-3 px-1 text-sub text-muted-foreground">{t('上传学校财务系统导出的该经费卡的明细账（.xls 或 CSV）。收入行逐笔保存并据此更新下达数和已到账，年初余额记为上年结转，支出行记为已入账的支出，期末余额用于更新学校余额；学校余额按这些明细核对。系统先列出与中台现有记录的差异，确认后写入；已导入过的行不会重复写入。文件仅在浏览器中读取。')}</p>
      {msg && <Note className="my-3" tone={msg[0] === 'bad' ? 'bad' : undefined}>{msg[1]}</Note>}
      <Labeled id="led-1" label={t('选择明细账文件，或直接拖到这里')}>
              <input id="led-1" type="file" className="block w-full text-sub max-md:min-h-11" accept={LEDGER_TYPES} onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = ''; }} /></Labeled>
      {led && view && (
        <>
          <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{t('文件内容')} <span className="ml-2 text-small text-muted-foreground">{file}</span></h4>
          <TableBox><tbody>
            <tr><th scope="row">{t('文件所属项目')}</th><td className="wrap">{led.project || t('未注明')} {led.cardNo && led.cardNo !== (card.card_no ?? '').trim()
              ? <Status tone="alert">{t('文件里的卡号 {0} 和本经费卡 {1} 不一致，导入会被拒绝', { 0: led.cardNo, 1: card.card_no ?? '' })}</Status>
              : <Status tone="wait">{tn('请确认与本经费卡「{name} · {year} 年」一致', { name: card.name, year: card.year })}</Status>}</td></tr>
            <tr><th scope="row">{t('年初余额')}</th><td className="wrap">{led.hasOpening ? money(led.opening) : t('未注明')}<span className="ml-2 text-small text-muted-foreground"> {t('记为上年结转')}</span></td></tr>
            <tr><th scope="row">{t('收入')}</th><td className="wrap">{view.income.length} {t('行，合计')} {money(view.incomeSum)}</td></tr>
            <tr><th scope="row">{t('支出')}</th><td className="wrap">{view.spend.length} {tn('行，合计 {0}；其中 {1} 行中台已有，{2}，合计', { 0: money(view.spendSum), 1: view.spend.length - view.fresh.length, 2: <b>{view.fresh.length} {t('行将新增')}</b> })} {money(view.freshSum)}</td></tr>
            <tr><th scope="row">{t('期末余额')}</th><td className="wrap">{led.ending != null ? money(led.ending) : t('未注明')}{led.ending != null && <span className="ml-2 text-small text-muted-foreground"> {tn('按明细核对：年初余额 {0} + 收入 {1} − 支出 {2} =', { 0: money(led.opening), 1: money(view.incomeSum), 2: money(view.spendSum) })} {money(led.opening + view.incomeSum - view.spendSum)}{off === 0 ? t('，与期末余额相符') : t('，与期末余额相差 {0}', { 0: money(off) })}</span>}</td></tr>
          </tbody></TableBox>
          <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{t('写入内容')}</h4>
          <p className="my-2 px-1 text-small text-muted-foreground">{t('每笔支出记在学校的科目上，科目编号和名称照学校明细账；学校有而中台尚无的科目自动新增，无需逐笔指定。')}</p>
          <CheckLine checked={pooled} onChange={(c) => setPooled(c)}>{tn('该经费卡只控总额，不按科目控制{0}。勾选后，支出只与整张卡的可用额核对。', { 0: led.noCtrl ? t('（明细账中「额度控制分类」为空，学校未按科目控制）') : '' })}</CheckLine>
          <CheckLine checked={setIncome} onChange={(c) => setSetIncome(c)}>{tn('保存收入明细，并据此更新下达数和已到账（收入合计 {0}；当前下达数 {1}）；年初余额记为上年结转', { 0: money(view.incomeSum), 1: card.granted != null ? money(card.granted) : t('未填写') })}</CheckLine>
          <CheckLine checked={setBalance} disabled={led.ending == null} onChange={(c) => setSetBalance(c)}>{tn('将学校余额更新为期末余额 {0}（当前 {1}）', { 0: led.ending != null ? money(led.ending) : '—', 1: card.school_balance != null ? money(card.school_balance) : t('未回写') })}</CheckLine>
          {view.fresh.length > 0 && (
            <>
              <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{tn('将新增的 {length} 笔已入账支出', { length: view.fresh.length })}</h4>
              <TableBox tight>
                <thead><tr><th>{t('凭证日期')}</th><th>{t('凭证编号')}</th>{view.fresh.some((r) => r.reimb) && <th>{t('学校报销单号')}</th>}<th>{t('摘要')}</th><th>{t('学校科目')}</th><th className="r">{t('金额')}</th></tr></thead>
                <tbody>{view.fresh.slice(0, 100).map((r) => <tr key={r.line}><td>{r.on}</td><td className="text-small">{r.voucher || '—'}</td>{view.fresh.some((x) => x.reimb) && <td className="text-small">{r.reimb || '—'}</td>}<td className="wrap">{r.title}</td><td>{r.name}<span className="ml-2 text-small text-muted-foreground">{r.code}</span></td><td className="r">{money(r.expense)}</td></tr>)}</tbody>
              </TableBox>
              {view.fresh.length > 100 && <p className="my-2 px-1 text-small text-muted-foreground">{t('仅列出前 100 笔，确认后全部写入。')}</p>}
            </>
          )}
          {led.skipped.length > 0 && (
            <>
              <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{tn('未处理的 {length} 行', { length: led.skipped.length })}</h4>
              <TableBox tight><thead><tr><th>{t('行号')}</th><th>{t('内容')}</th><th>{t('原因')}</th></tr></thead>
                <tbody>{led.skipped.map((s) => <tr key={s.line}><td>{s.line}</td><td className="wrap">{s.text}</td><td>{s.why}</td></tr>)}</tbody></TableBox>
            </>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2"><Button onClick={() => { setLed(null); setFile(''); }}>{t('取消')}</Button>
            <Button kind="primary" disabled={busy || (view.fresh.length === 0 && !setIncome && !(setBalance && led.ending != null) && pooled === card.pooled)} onClick={confirm}>{busy ? t('写入中…') : t('确认导入')}</Button></div>
        </>
      )}
    </div></Pane>
  );
}
