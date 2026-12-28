import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { saveEdit } from '../finedit';
import { useCut } from '../native/more';
import { ObjHead, Stages, Track, execSegs } from '../tree';
import { rpc, useViews, type Cap, type Card, type CardIncome, type CardSchoolSubject, type CardSubjectMap, type Cell, type Change, type Me, type Node, type Req, type SettleLine, type Template, type User } from '../api';
import { ActionDialog, Badge, Bar, CHANGE, Empty, END_RULE, Loading, REQ, can, cardGap, cardGranted, cardTotal, ROLE, Tile, day, money, num, pct, today, type Field } from '../ui';
import { cardFields, saveCard } from './Admin';
import { LedgerImport } from './Ledger';
import { nodeState } from './Overview';
import { RequestTable } from './Requests';
import { LegacyAdjustList } from './Legacy';
import { t, tn } from '../i18n';
import { readBudgetPaste, sameName } from '../finpaste';
import { EditCell } from '../native/finance/cell';
import { ObjectEvents } from '../objectEvents';

interface Act { label: string; title: string; hint?: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

// 预算变更：调出与调入相等才能提交；可用额度和比例上限由数据库函数检查
function NewChange({ cardId, cells, onDone, onCancel }: { cardId: string; cells: Cell[]; onDone: () => void; onCancel: () => void }) {
  const [delta, setDelta] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lines = Object.entries(delta).map(([subject_id, v]) => ({ subject_id, delta: Math.round(Number(v) * 100) / 100 })).filter((l) => l.delta);
  const net = lines.reduce((s, l) => s + l.delta, 0);
  const out = lines.reduce((s, l) => s + Math.max(0, -l.delta), 0);
  const ready = lines.length >= 2 && Math.abs(net) < 0.005;
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await rpc('create_change', { card_id: cardId, reason, lines }); onDone(); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="change">
      <p className="hint">{t('调出填负数，调入填正数，合计为零。提交后由中心负责人确认并报发规办，批复录入后生效。')}</p>
      <div className="scroll"><table>
        <thead><tr><th>{t('科目')}</th><th className="r">{t('现行预算')}</th><th className="r">{t('可用')}</th><th className="r">{t('调整（元）')}</th><th className="r">{t('调整后')}</th></tr></thead>
        <tbody>{cells.map((x) => { const d = Number(delta[x.subject_id] || 0); return (
          <tr key={x.subject_id}><td>{x.subject_name}</td><td className="r">{money(x.cur)}</td><td className="r">{money(x.avail)}</td>
            <td className="r"><input type="number" step="0.01" aria-label={t('{subject_name} 调整金额', { subject_name: x.subject_name })} value={delta[x.subject_id] ?? ''}
              onChange={(e) => setDelta({ ...delta, [x.subject_id]: e.target.value })} /></td>
            <td className={`r ${num(x.cur) + d < 0 || -d > num(x.avail) ? 'neg' : ''}`}>{d ? money(num(x.cur) + d) : '—'}</td></tr>); })}</tbody>
      </table></div>
      <p className="sub2">{tn('调出 {0}，调入', { 0: money(out) })} {money(out + net)}{Math.abs(net) >= 0.005 && t('，尚有 {0} 未配平', { 0: money(-net) })}</p>
      <label className="field"><span>{t('变更原因')}</span><input required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {error && <div className="msg bad" role="alert">{error}</div>}
      <div className="actions"><button type="button" className="ghost" onClick={onCancel}>{t('取消')}</button>
        <button type="submit" disabled={busy || !ready}>{busy ? t('提交中…') : t('提交预算变更')}</button></div>
    </form>
  );
}

// 接连改几笔的，修改原因先填上一次写的
let lastReason = '';

// 明细：按任务书的预算科目编。预算科目是本卡自己的，名称照任务书写，可以自己新增。
// 首次录入由财务岗做；录入后要更正金额只能由中心负责人做，日常调整走预算变更。
// 就在表里那一列填：上下键、回车一路往下，最后一行回车添一行；从 Excel 粘一列（金额）或两列（科目名、金额）先填进表里看过，点「保存」才存。首次录入一次存完（后台只收一次）。
interface BRow { key: string; id?: string; name: string; was: string; amount: string; fixed: boolean; orig: number; pasted?: boolean }
const cents = (v: string) => Math.round(Number(v || 0) * 100) / 100;
function useBudgetFill({ card: at, cells, first, onDone }: { card?: Card; cells: Cell[]; first: boolean; onDone: () => void }) {
  const card = at!;   // 数据没到时 rows 是空的，下面都走不到
  const [rows, setRows] = useState<BRow[] | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [pasted, setPasted] = useState('');
  const box = useRef<HTMLDivElement>(null), want = useRef(''), seq = useRef(0);
  const blank = (p: Partial<BRow> = {}): BRow => ({ key: `new-${++seq.current}`, name: '', was: '', amount: '', fixed: false, orig: 0, ...p });
  const start = (): BRow[] => cells.map((x) => ({ key: x.subject_id, id: x.subject_id, name: x.subject_name, was: x.subject_name, amount: num(x.orig) ? String(num(x.orig)) : '', fixed: !x.subject_code.startsWith('item-'), orig: num(x.orig) }));
  const focus = (key: string, part: 'a' | 'n' = 'a') => { want.current = `${part}:${key}`; };
  useEffect(() => { if (!want.current) return; const el = box.current?.querySelector<HTMLInputElement>(`[data-fill="${want.current}"]`); if (el) { want.current = ''; el.focus(); el.select(); } });
  const open = (key?: string) => { const xs = start(); if (!xs.length) xs.push(blank()); setRows(xs); setError(''); setPasted(''); focus(key ?? xs[0].key, key || xs[0].id ? 'a' : 'n'); };
  const set = (key: string, p: Partial<BRow>) => { setError(''); setRows((rs) => rs!.map((r) => (r.key === key ? { ...r, ...p } : r))); };
  const add = () => { const r = blank(); setRows((rs) => [...rs!, r]); focus(r.key, 'n'); };
  const onKey = (e: KeyboardEvent, i: number, part: 'a' | 'n') => {
    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' || e.key === 'Enter' ? 1 : 0;
    if (e.key === 'Escape') { e.preventDefault(); setRows(null); return; }
    if (!step) return;
    e.preventDefault();
    if (e.key === 'Enter' && part === 'n') { focus(rows![i].key); setRows([...rows!]); return; }
    const to = rows![i + step];
    if (to) { focus(to.key, part === 'n' && !to.fixed ? 'n' : 'a'); setRows([...rows!]); } else if (e.key === 'Enter' && (rows![i].name.trim() || rows![i].amount)) add();
  };
  const onPaste = (e: ClipboardEvent, i: number) => {
    const text = e.clipboardData.getData('text/plain'); if (!/[\t\n]/.test(text.trim())) return;   // 粘一个数照常进这一格
    e.preventDefault();
    const p = readBudgetPaste(text), next = rows!.map((r) => ({ ...r })); let hit = 0, fresh = 0;
    if (!p.rows.length) { setPasted(t('粘来的内容里没有认出金额。要一列金额，或两列：科目名、金额。')); return; }
    p.rows.forEach((x, k) => {
      const at = p.named ? next.find((r) => r.name.trim() && sameName(r.name, x.name)) : next[i + k], empty = p.named ? next.find((r) => !r.id && !r.name.trim() && !r.amount) : undefined;
      if (at) { at.amount = String(x.amount); at.pasted = true; hit++; } else if (empty) { Object.assign(empty, { name: x.name, amount: String(x.amount), pasted: true }); fresh++; } else { next.push(blank({ name: x.name, amount: String(x.amount), pasted: true })); fresh++; }
    });
    setRows(next); setError('');
    setPasted([t('粘贴了 {0} 行，还没存：填进已有的 {1} 行', { 0: p.rows.length, 1: hit }), fresh > 0 && (p.named ? t('新增科目 {0} 个', { 0: fresh }) : t('多出 {0} 行，要补科目名', { 0: fresh })), p.bad.length > 0 && t('没认出的 {0} 行没填：{1}', { 0: p.bad.length, 1: p.bad.slice(0, 5).map((b) => b.text).join(t('、')) })].filter(Boolean).join(t('，')) + t('。看过再点保存。'));
  };
  const total = (rows ?? []).reduce((x, r) => x + cents(r.amount), 0), limit = at && at.granted != null ? num(card.granted) + num(card.carried_in) : null, rest = limit != null ? Math.round((limit - total) * 100) / 100 : null;
  const touched = (rows ?? []).filter((r) => (r.id ? cents(r.amount) !== r.orig || r.name.trim() !== r.was : r.name.trim() || r.amount));
  const save = async (e: FormEvent) => {
    e.preventDefault(); if (busy || !rows) return;
    const lost = rows.find((r) => !r.name.trim() && (r.id || cents(r.amount) > 0)); if (lost) { setError(t('有金额的行还没写科目名。')); focus(lost.key, 'n'); setRows([...rows]); return; }
    const odd = rows.find((r) => r.amount && !(Number(r.amount) >= 0)); if (odd) { setError(t('「{0}」的金额不对。', { 0: odd.name })); return; }
    const names = rows.map((r) => r.name.trim()).filter(Boolean), twice = names.find((x, i) => names.indexOf(x) !== i); if (twice) { setError(t('「{0}」写了两行，合成一行再存。', { 0: twice })); return; }
    setBusy(true); setError('');
    const next = rows.map((r) => ({ ...r }));
    try {
      // 先把新增、改名的预算科目存好，再存金额；中途出错时已存好的科目保留，改正后再保存即可
      for (const r of next) {
        const name = r.name.trim();
        if (!r.id && name) { r.id = await rpc('save_card_subject', { id: null, card_id: card.card_id, name }) as string; r.was = name; }
        else if (r.id && !r.fixed && name && name !== r.was) { await saveEdit('card_subject', r.id, { name: r.was }, { name }); r.was = name; }
      }
      // 改的只传改了的几项；首次录入全部传
      const lines = next.filter((r) => r.id);
      if (lines.length > 0 && (total > 0 || !first)) await saveEdit('card_budget', card.card_id, Object.fromEntries(lines.map((r) => [r.id!, r.orig])), Object.fromEntries(lines.map((r) => [r.id!, cents(r.amount)])), { along: first ? lines.map((r) => r.id!) : [] });
      setRows(null); onDone();
    } catch (err) { setRows(next); setError((err as Error).message); }
    setBusy(false);
  };
  return { rows, open, box, on: !!rows,
    amount: (r: BRow, i: number) => <span style={{ display: 'grid', gap: 2 }}><input data-fill={`a:${r.key}`} inputMode="decimal" className="fill-num" aria-label={t('{0} 年初预算', { 0: r.name || t('预算科目') })} value={r.amount} onChange={(e) => set(r.key, { amount: e.target.value.replace(/[,，\s¥]/g, ''), pasted: false })} onKeyDown={(e) => onKey(e, i, 'a')} onPaste={(e) => onPaste(e, i)} />
      {r.id && cents(r.amount) !== r.orig && <span className="sub2" style={{ marginLeft: 0 }}>{t('原来 {0}', { 0: money(r.orig) })}</span>}</span>,
    name: (r: BRow, i: number) => (r.fixed ? r.name : <span className="fill-name" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input data-fill={`n:${r.key}`} aria-label={t('预算科目名称')} maxLength={40} placeholder={t('科目名，照任务书写')} value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} onKeyDown={(e) => onKey(e, i, 'n')} onPaste={(e) => onPaste(e, i)} />
      {!r.id && rows!.length > 1 && <button type="button" className="sm ghost" onClick={() => setRows(rows!.filter((x) => x.key !== r.key))}>{t('去掉')}</button>}</span>),
    // 表下面一直看得到：已分多少、下达多少、还差多少
    bar: rows && <form onSubmit={save} className="fill-bar">
      {pasted && <p className="hint" role="status" style={{ margin: 0 }}>{pasted}</p>}
      {error && <div className="msg bad" role="alert" style={{ margin: 0 }}>{error}</div>}
      <div className="fill-line"><span role="status" className="fill-sum">{t('已分')} <b>{money(total)}</b>{limit != null ? <> · {num(card.carried_in) > 0 ? t('下达连上年结转') : t('下达')} <b>{money(limit)}</b> · {rest! >= 0 ? t('还差') : t('超出')} <b className={rest! < 0 ? 'neg' : undefined}>{money(Math.abs(rest!))}</b></> : <span className="sub2">{' · '}{t('下达数还没填，按各科目合计算')}</span>}</span>
        <button type="button" className="ghost sm" onClick={add}>{t('添一行科目')}</button><button type="button" className="ghost sm" disabled={busy} onClick={() => setRows(null)}>{t('放弃')}</button>
        <button type="submit" className="sm" disabled={busy || touched.length === 0}>{busy ? t('保存中…') : t('保存 {0} 行', { 0: touched.length })}</button></div>
      <p className="sub2 fill-tip" style={{ margin: 0 }}>{t('回车或上下键到下一行；可以从 Excel 粘一列金额，或两列「科目名、金额」。')}{!first && t('更正后各科目不得低于已承诺和已入账的合计；办过的预算变更照旧叠加。')}</p>
    </form> };
}

function changeActs(me: Me, ch: Change): Act[] {
  const out: Act[] = [];
  if (can(me, 'change.confirm') && ch.status === 'pending')
    out.push({ label: t('确认'), title: t('确认预算变更'), hint: t('{reason}。确认后报发规办，批复录入前不改变现行预算。', { reason: ch.reason }),
      fields: [{ name: 'file_no', label: t('发规办报送单号（报送后也可补记）'), required: false }], run: (v) => rpc('confirm_change', { id: ch.id, file_no: v.file_no || null }) });
  if ((can(me, 'change.record') || can(me, 'change.confirm')) && ch.status === 'filed')
    out.push({ label: ch.file_no ? t('改报送单号') : t('记报送单号'), title: t('发规办报送单号'), hint: ch.reason,
      fields: [{ name: 'file_no', label: t('报送单号'), value: ch.file_no ?? '' }], run: (v) => rpc('set_change_file_no', { id: ch.id, file_no: v.file_no }) });
  if (can(me, 'change.record') && ch.status === 'filed')
    out.push({ label: t('录入批复'), title: t('发规办已批复'), hint: t('{reason}。录入后现行预算立即按该笔变更调整。', { reason: ch.reason }),
      fields: [{ name: 'approved_on', label: t('批复日期'), type: 'date', value: today() }], run: (v) => rpc('approve_change', { id: ch.id, approved_on: v.approved_on }) });
  // 待确认的由中心负责人驳回；已报发规办的，学校驳回由登记批复的人登记（0581）
  if (can(me, 'change.confirm') && ch.status === 'pending')
    out.push({ label: t('驳回'), title: t('驳回预算变更'), hint: ch.reason, danger: true, fields: [{ name: 'note', label: t('驳回原因（发起人会看到）'), type: 'area' }],
      run: (v) => rpc('reject_change', { id: ch.id, note: v.note }) });
  if ((can(me, 'change.record') || can(me, 'change.confirm')) && ch.status === 'filed')
    out.push({ label: t('学校驳回'), title: t('登记学校驳回'), hint: t('{reason}。发规办没有批准这笔变更时登记，现行预算不变，发起人和中心负责人会收到通知。', { reason: ch.reason }), danger: true,
      fields: [{ name: 'note', label: t('学校驳回的原因'), type: 'area' }], run: (v) => rpc('reject_change', { id: ch.id, note: v.note }) });
  return out;
}

// parts：放进改版后的经费卡页（native/finance/Cards.tsx）时，页头和基本情况由那边写，这里只出其余各节
export function CardPage({ me, id, parts }: { me: Me; id: string; parts?: boolean }) {
  const f = { card_id: id };
  const [act, setAct] = useState<Act | null>(null);
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState<Set<string>>(new Set());   // 展开了逐笔明细的科目（#174）
  const cut = useCut();
  const { data, error, reload } = useViews<{ card: Card[]; cells: Cell[]; nodes: Node[]; caps: Cap[]; changes: Change[]; reqs: Req[]; settle: SettleLine[]; templates: Template[]; users: User[]; school: CardSchoolSubject[]; incomes: CardIncome[]; maps: CardSubjectMap[] }>({
    maps: ['card_subject_map', f], incomes: ['card_income', f], school: ['card_school_subject', f], templates: ['template'], users: ['users'], card: ['card', f], cells: ['cell', f], nodes: ['node', f], caps: ['cap', f], changes: ['budget_change', f], reqs: ['request', f], settle: ['settlement', f],
  }, id);
  // 预算科目是本卡自编的（按任务书），编号以 item- 开头；学校明细账的科目编号以数字开头
  const isOwn = (x: Cell) => x.subject_code.startsWith('item-');
  const cells = [...(data?.cells ?? [])].sort((a, b) => a.sort - b.sort || a.subject_code.localeCompare(b.subject_code));
  // 年初预算只有上年结转进来的那部分时，仍算尚未录入
  const noBudget = cells.reduce((s, x) => s + num(x.orig), 0) <= num(data?.card[0]?.carried_in);
  // 编明细时列出本卡的预算科目，以及此前在其他科目上录过金额的（便于更正为零）
  const budgetCells = cells.filter((x) => isOwn(x) || (x.subject_code !== 'school' && num(x.orig) > 0));
  const fill = useBudgetFill({ card: data?.card[0], cells: budgetCells, first: noBudget, onDone: reload });
  if (!data) return <Loading error={error} />;
  const c = data.card[0];
  if (!c) return <><div className="top"><h2>{t('经费卡')}</h2></div><Empty>{t('经费卡不存在或无权查看。')}<a href="#/funds/cards">{t('返回经费卡')}</a></Empty></>;
  const now = today();
  const own = cells.filter(isOwn);
  const used = cells.filter((x) => isOwn(x) || num(x.orig) || num(x.cur) || num(x.commit) || num(x.actual));
  const name = new Map(cells.map((x) => [x.subject_id, x.subject_name]));
  const open = data.reqs.filter((r) => !['posted', 'released', 'rejected'].includes(r.status));
  const staff = can(me, 'card.manage');
  const canChange = staff && c.status === 'active' && !c.locked;
  const canSettle = can(me, 'card.settle') && c.status === 'active' && !!c.settle_date && day(c.settle_date) <= now;
  const editable = staff && c.status === 'active';
  const canBudget = editable && (noBudget ? true : can(me, 'card.rebudget'));
  const nodeAct = (n?: Node): Act => ({
    label: n ? t('修改') : t('新增节点'), title: n ? t('修改 {0} 的考核节点', { 0: day(n.node_date) }) : t('新增考核节点'),
    hint: t('至节点日，决算数应达到现行预算的该比例。同一日期仅可设置一个节点。'),
    fields: [...(n ? [] : [{ name: 'node_date', label: t('节点日'), type: 'date' } as Field]),
      { name: 'ratio', label: t('要求比例（%）'), type: 'number', value: n ? String(num(n.ratio) * 100) : '' },
      { name: 'consequence', label: t('未达标的后果（如通报、回收、清零、结题）'), value: n?.consequence }],
    // 新增时那一天已经有节点的，同样算别人刚写过，不盖掉
    run: (v) => saveEdit('card_node', `${c.card_id}|${n ? day(n.node_date) : v.node_date}`, { ratio: n && num(n.ratio), consequence: n?.consequence }, { ratio: Number(v.ratio) / 100, consequence: v.consequence }),
  });
  const diff = c.school_available != null ? num(c.avail) - num(c.school_available) : null;
  const gap = cardGap(c);   // 下达了但还没分到科目的部分
  const isSchool = (x: Cell) => /^\d/.test(x.subject_code) || x.subject_code.startsWith('school-');
  const tail = (n: string) => n.replace(/^[^-]*-/, '');   // 学校科目名称的后半段
  const subjectActs = (x: Cell) => isOwn(x) ? <>
    <button className="sm ghost" onClick={() => setAct({ label: t('保存'), title: t('预算科目改名：{subject_name}', { subject_name: x.subject_name }), fields: [{ name: 'name', label: t('名称'), value: x.subject_name }], run: (v) => saveEdit('card_subject', x.subject_id, { name: x.subject_name }, v) })}>{t('改名')}</button>
    <button className="sm ghost danger" onClick={() => setAct({ label: t('删除'), title: t('删除预算科目：{subject_name}', { subject_name: x.subject_name }), danger: true, fields: [], hint: t('没有金额、没有支出、没有对应学校科目的预算科目才能删除。'), run: () => rpc('delete_card_subject', { id: x.subject_id }) })}>{t('删除')}</button></>
    : isSchool(x) && own.length > 0 ? <button className="sm ghost" onClick={() => setAct({ label: t('对应'), title: t('学校科目「{subject_name}」对应到预算科目', { subject_name: x.subject_name }),
      hint: t('对应后，该学校科目下已入账的支出记在所选预算科目下，之后导入明细账也照此归集。'), fields: [{ name: 'subject', label: t('预算科目'), options: own.map((o): [string, string] => [o.subject_id, o.subject_name]) }],
      run: (v) => rpc('map_school_subject', { card_id: c.card_id, ledger: x.subject_id, subject: v.subject }) })}>{t('对应到预算科目')}</button> : null;
  // 学校余额按明细核对：上年结转 + 收入明细合计 − 明细账里的支出合计
  const hasLedger = num(c.ledger_actual) > 0 || num(c.income) > 0;
  const byLedger = num(c.carried_in) + num(c.income) - num(c.ledger_actual) - num(c.school_recalled);
  // 只控总额的卡按学校科目列支出：同名的学校科目合并；没有学校科目的支出（在中台里申请的）按本卡科目列
  const bySchool = new Map<string, { school_name: string; school_code: string | null; n: number; amount: number }>();
  for (const r of data.school) { const o = bySchool.get(r.school_name) ?? { school_name: r.school_name, school_code: r.school_code, n: 0, amount: 0 }; o.n += r.n; o.amount += num(r.amount); bySchool.set(r.school_name, o); }
  const schoolRows = [...bySchool.values()].sort((a, b) => b.amount - a.amount);
  const otherRows = cells.map((x) => ({ ...x, rest: num(x.actual) - data.school.filter((r) => r.subject_id === x.subject_id).reduce((tv, r) => tv + num(r.amount), 0) })).filter((x) => x.rest >= 0.005 || num(x.commit) >= 0.005);
  // 逐笔明细（#174）：每个科目下列出每一笔支出；已入账的可以修改、冲销，冲销不删除、留痕（黄济民 2026-11-28 定的财务原则）
  const canPost = (can(me, 'ledger.post') || staff) && c.status === 'active';
  const when = (r: Req) => day(r.posted_on ?? r.created_at);
  const listed = (pred: (r: Req) => boolean) => data.reqs.filter((r) => r.status !== 'rejected' && pred(r)).sort((a, b) => when(b).localeCompare(when(a)) || b.created_at.localeCompare(a.created_at));
  const subIds = (x: Cell) => [x.subject_id, ...(isOwn(x) ? data.maps.filter((m) => m.subject_id === x.subject_id).map((m) => m.ledger_subject_id) : [])];
  const toggle = (k: string) => setShown((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const more = (k: string, n: number) => n > 0 ? <button className="sm ghost" style={{ marginLeft: 6 }} onClick={() => toggle(k)}>{shown.has(k) ? t('收起') : t('逐笔 {n}', { n })}</button> : null;
  // 已入账的：点摘要、点金额就地改（写原因，记进经办记录）；冲销单独一个按钮。没入账的在单据里办
  const fixPosted = (r: Req, part: 'title' | 'amount') => { const was = { title: r.title, amount: String(num(r.posted_amount ?? r.amount)) }; return {
    name: r.title, fields: () => [part === 'title' ? { name: 'title', label: t('摘要'), value: was.title } : { name: 'amount', label: t('金额（元）'), type: 'number' as const, value: was.amount }, { name: 'reason', label: t('修改原因'), value: lastReason }],
    hint: part === 'amount' ? t('以学校凭证为准。原来的数和原因记进经办记录。') : t('原来的摘要和原因记进经办记录。'),
    save: async ({ reason, ...v }: Record<string, string>) => { await saveEdit('posted', r.id, was, v, { reason }); lastReason = reason; reload(); } }; };
  const voidAct = (r: Req) => setAct({ label: t('冲销'), title: t('冲销：{title} {0}', { title: r.title, 0: money(r.posted_amount ?? r.amount) }), danger: true,
    hint: t('重复录入、录错卡等情况冲销这一笔：冲销后不再计入已入账和可用额，记录保留，并在经办记录里注明原因。不会真的删除。'),
    fields: [{ name: 'reason', label: t('冲销原因（如「与学校明细账某笔重复」）') }], run: (v) => rpc('void_posted', { id: r.id, reason: v.reason }) });
  const mine = (r: Req) => canPost && r.status === 'posted';
  const lineCell = (r: Req) => <td style={{ paddingLeft: 24 }} className="wrap"><div className="one-req"><span className="sub2" style={{ marginLeft: 0 }}>{when(r)}</span>
    {mine(r) ? <span className="grow"><EditCell col="req-title" label={t('摘要')} text={r.title} {...fixPosted(r, 'title')} /></span> : <a className="grow" href={`#/req/${r.id}`} style={r.status === 'released' ? { textDecoration: 'line-through' } : undefined}>{r.title}</a>}
    {r.school_name && <span className="sub2">{r.school_name}</span>}{r.status !== 'posted' && <Badge tone={r.status === 'released' ? undefined : REQ[r.status][1]}>{r.status === 'released' ? t('已冲销') : REQ[r.status][0]}</Badge>}
    <a className="btn sm ghost" href={`#/req/${r.id}`} aria-label={t('看单据：{0}', { 0: r.title })}>{r.status === 'posted' || r.status === 'released' ? t('看单据') : t('去单据办')}</a>{mine(r) && <button type="button" className="sm ghost danger" onClick={() => voidAct(r)}>{t('冲销')}</button>}</div></td>;
  // 长的先列 30 条：在途支出、收入明细、展开的逐笔支出
  const openCut = cut(open, '在途');
  const incomeCut = cut([...data.incomes].sort((a, b) => a.posted_on.localeCompare(b.posted_on)), '收入明细');
  const opened = (k: string, ls: Req[], span: number, row: (q: Req) => ReactNode) => { if (!shown.has(k)) return []; const c1 = cut(ls, k); return [...c1.list.map(row), ...(c1.more ? [<tr key={`more:${k}`}><td colSpan={span} style={{ paddingLeft: 24 }}>{c1.more}</td></tr>] : [])]; };
  const amt = (r: Req) => (mine(r) ? <EditCell col="req-amount" label={t('金额')} text={money(r.posted_amount ?? r.amount)} right {...fixPosted(r, 'amount')} /> : money(r.posted_amount ?? r.amount));

  // 流程：下达 → 支出申请 → 学校入账 → 到期 → 结清
  const total = cardTotal(c), expired = c.status === 'active' && day(c.cutoff_date) < now;
  const ledgerN = data.school.reduce((tv, r) => tv + r.n, 0);
  const daysLeft = Math.ceil((Date.parse(day(c.cutoff_date)) - Date.parse(now)) / 864e5);
  const at = c.status === 'settled' ? 6 : expired ? 4 : total <= 0 ? 1 : num(c.actual) > 0 ? 3 : 2;
  const span = Date.parse(day(c.cutoff_date)) - Date.parse(day(c.start_date));
  const mark = c.status === 'active' && span > 0 ? Math.min(1, Math.max(0, (Date.parse(now) - Date.parse(day(c.start_date))) / span)) : undefined;
  return (
    <div className={parts ? undefined : 'wb obj'}>
      {!parts && <><ObjHead crumb={<><a href="#/funds">{t('项目管理')}</a> {tn('› {0} › 经费卡', { 0: <a href={`#/fund/${c.project_id}`}>{t('所属项目')}</a> })} {c.card_no}</>}
        eyebrow={t('经费卡 · {card_no} · {year} 年下达', { card_no: c.card_no, year: c.year })} title={c.name}
        badge={c.status === 'settled' ? <Badge>{t('已结清')}</Badge> : <Badge tone={expired ? 'bad' : 'ok'}>{expired ? t('已过单据截止') : t('在用')}</Badge>}
        label={c.status === 'settled' ? (num(c.carried_out) > 0 ? t('结清时结转') : t('结清时回收')) : t('可用')} value={c.status === 'settled' ? num(num(c.carried_out) > 0 ? c.carried_out : c.recalled ?? 0) : num(c.avail)} neg={c.status !== 'settled' && num(c.avail) < 0}
        actions={(canSettle || editable) ? <>
        {canSettle && <button className="ghost" onClick={() => setAct({ label: t('结清'), title: t('结清经费卡'),
          hint: t('{name}。结清后按科目固定预算、决算和结余，该经费卡不得再提交支出。结清后学校仍有出账的，可在「经费结清」页改回未结清（须写明原因；结余已结转到后续经费卡或所属项目已结题的，不能改回）。存在在途支出、在途变更或未入账人员费时不得结清。', { name: c.name }),
          danger: true, fields: [], run: () => rpc('settle_card', { card_id: c.card_id }) })}>{t('结清')}</button>}
        {editable && <button className="ghost" onClick={() => setAct({ label: t('保存'), title: t('修改经费卡'), hint: t('负责人、经费性质和科目模板以所属项目为准，请在「项目管理」中修改。'),
          fields: cardFields(c), run: (v) => saveCard(c, v) })}>{t('修改')}</button>}
        </> : undefined}
        chart={total > 0 ? <Track cap={t('执行 · 已入账、已承诺、可用')} segs={execSegs(total, num(c.actual), num(c.commit), t('下达数')).map((g) => ({ ...g, cls: `${g.cls} big` }))} mark={mark} /> : <Empty>{t('尚未填写下达数。')}</Empty>}
        facts={[[t('下达数'), money(cardGranted(c))], ...(num(c.carried_in) > 0 ? [[t('结转转入'), money(c.carried_in)] as [string, string]] : []), [t('已入账'), money(c.actual)], [t('已承诺'), money(c.commit)],
          [t('有效期'), t('{0} 至 {1}', { 0: day(c.start_date), 1: day(c.cutoff_date) })], ...(c.school_balance != null ? [[t('学校余额'), money(c.school_balance)] as [string, string]] : [])]} />
      <Stages path={t('下达 › 支出申请 › 执行 › 到期 › 结清')} at={at} items={[
        { nm: t('下达'), ds: t('学校下达到这张经费卡'), v: total > 0 ? money(cardGranted(c)) : t('尚未填写'), f: t('{0} 下达{1}', { 0: day(c.start_date), 1: c.applied != null ? t('，申请 {0}', { 0: money(c.applied) }) : '' }) },
        { nm: t('支出申请'), ds: t('先申请、后支出，批准后占用额度'), v: t('{length} 笔在途', { length: open.length }), f: t('已承诺 {0}', { 0: money(c.commit) }) },
        { nm: t('执行'), ds: t('以学校明细账的入账为准'), v: money(c.actual), f: ledgerN > 0 ? t('学校明细账 {ledgerN} 笔', { ledgerN }) : t('尚未导入学校明细账') },
        { nm: t('到期'), ds: t('单据截止日后不得再提交支出'), v: day(c.cutoff_date), f: c.status === 'settled' ? '' : expired ? t('已到期，待结清') : t('剩余 {daysLeft} 天', { daysLeft }) },
        { nm: t('结清'), ds: t('到期处理：{0}', { 0: END_RULE[c.end_rule] ?? '—' }), v: c.status === 'settled' ? t('已结清') : t('未结清'), f: c.status === 'settled' ? (num(c.carried_out) > 0 ? t('结转 {0}', { 0: money(c.carried_out) }) : t('回收 {0}，回到项目额度剩余', { 0: money(c.recalled ?? 0) })) : c.settle_date ? t('结清日 {0}', { 0: day(c.settle_date) }) : t('尚未设结清日') },
      ]} />

      <section className="card">
        <h3>{t('基本情况')}</h3>
        <table><tbody>
          <tr><th scope="row">{t('下达年度')}</th><td>{c.year} {tn('年，有效期至 {0} ·', { 0: day(c.cutoff_date) })} <a href={`#/fund/${c.project_id}`}>{t('所属项目')}</a><span className="sub2"> {t('额度和期限见')}<a href="#/funds">{t('项目管理')}</a></span></td>
            <th scope="row">{t('申请数')}</th><td>{c.applied != null ? money(c.applied) : <span className="sub2">{t('尚未填写')}</span>}</td></tr>
          <tr><th scope="row">{t('下达数')}</th><td>{money(cardGranted(c))}{c.granted == null && <span className="sub2"> {t('未单独填写，按明细合计')}</span>}
            {gap >= 0.005 && <> <Badge tone="warn">{tn('尚有 {0} 未分到科目，暂不可支出', { 0: money(gap) })}</Badge></>}
            {editable && <> <button className="sm ghost" onClick={() => setAct({ label: t('保存'), title: t('下达数'), hint: t('按学校的下达通知填写下达到这张经费卡的金额，不含结转进来的部分。各科目的明细合计不得超过下达数；留空则按明细合计计算。'),
              fields: [{ name: 'granted', label: t('下达数（元）'), type: 'number', required: false, value: c.granted != null ? String(num(c.granted)) : '' }],
              run: (v) => saveEdit('card', c.card_id, { granted: c.granted != null ? String(num(c.granted)) : '' }, v) })}>{t('修改')}</button></>}</td>
            <th scope="row">{t('上年结转')}</th><td>{num(c.carried_in) > 0 ? money(c.carried_in) : t('无')}</td></tr>
          <tr><th scope="row">{t('控制方式')}</th><td colSpan={3}>{c.pooled ? t('只控总额：支出只与整张卡的可用额核对，不按科目控制') : t('按科目控制：支出与所在科目的可用额核对')}
            {editable && <> <button className="sm ghost" onClick={() => setAct({ label: t('保存'), title: t('控制方式'), hint: t('学校只管总额、不按科目控制的经费卡（明细账中「额度控制分类」为空），选只控总额；学校按科目下达并控制的，选按科目控制。'),
              fields: [{ name: 'pooled', label: t('控制方式'), options: [['false', t('按科目控制')], ['true', t('只控总额')]], value: String(c.pooled) }],
              run: (v) => saveEdit('card', c.card_id, { pooled: String(c.pooled) }, v) })}>{t('修改')}</button></>}</td></tr>
          <tr><th scope="row">{t('已到账')}</th><td colSpan={3}>{c.received != null ? money(c.received) : <span className="sub2">{t('尚未填写')}</span>}
            {c.fund_kind === 'horizontal' ? <> <Badge tone={num(c.received) < cardTotal(c) ? 'warn' : 'ok'}>{num(c.received) < cardTotal(c) ? t('已下达未到账 {0}，到账前不得支出', { 0: money(cardTotal(c) - num(c.received)) }) : t('已全部到账')}</Badge><span className="sub2"> {t('横向经费的支出不得超过已到账金额')}</span></>
              : <span className="sub2"> {t('仅作记录，不限制支出')}</span>}</td></tr>
          {c.status === 'settled' && <tr><th scope="row">{t('结余去向')}</th><td colSpan={3}>{num(c.carried_out) > 0 ? t('结转至下一年 {0}', { 0: money(c.carried_out) }) : num(c.recalled) > 0 ? t('回收 {0}', { 0: money(c.recalled) }) : t('无结余')}</td></tr>}
          <tr><th scope="row">{t('科目模板')}</th><td>{c.template_name}{c.locked && t('（科目锁定，不得变更预算）')}</td>
            <th scope="row">{t('下达日')}</th><td>{day(c.start_date)}</td></tr>
          <tr><th scope="row">{t('单据截止日')}</th><td>{day(c.cutoff_date)}</td>
            <th scope="row">{t('到期处理')}</th><td>{END_RULE[c.end_rule]}{c.settle_date ? t('，结清日 {0}', { 0: day(c.settle_date) }) : t('，尚未设结清日')}</td></tr>
          <tr><th scope="row">{t('学校余额核对')}</th>
            <td colSpan={3}>{c.school_synced_at == null ? t('尚未回写学校余额，无法核对。导入学校的明细账后按明细核对。')
              : hasLedger ? <>{tn('按明细核对：上年结转 {0} + 收入 {1} − 明细账支出 {2}{3} = {4}；学校余额 {5}（{6} 回写）', { 0: money(c.carried_in), 1: money(c.income), 2: money(c.ledger_actual), 3: num(c.school_recalled) > 0 && <> {t('− 学校已回收')} {money(c.school_recalled)}</>, 4: <b>{money(byLedger)}</b>, 5: <b>{money(c.school_balance)}</b>, 6: day(c.school_synced_at) })}
                  {' '}{Math.abs(byLedger - num(c.school_balance)) < 0.005 ? <Badge tone="ok">{t('相符')}</Badge> : <Badge tone="bad">{t('相差')} {money(byLedger - num(c.school_balance))}</Badge>}
                  {num(c.income) > 0 && Math.abs(byLedger - num(c.school_balance)) >= 0.005 && <div className="sub2" style={{ marginLeft: 0 }}>{t('学校中途回收过经费的，请在「报销与入账」页登记一笔回收，核对时即予扣除。回收的经费不计入支出，项目剩余仍按额度减去花销计算。')}</div>}
                  {num(c.income) <= 0 && <div className="sub2" style={{ marginLeft: 0 }}>{t('尚无收入明细：请重新导入一次明细账，收入行和年初余额会补上，已有的支出不会重复。')}</div>}</>
                : <>{tn('余额 {0}，冻结 {1}，可用 {2}（{3} 回写）', { 0: money(c.school_balance), 1: money(c.school_frozen), 2: money(c.school_available), 3: day(c.school_synced_at) })}
                  {diff != null && Math.abs(diff) >= 0.005 && <> <Badge tone="bad">{t('与本系统可用相差')} {money(diff)}</Badge></>}</>}
              {hasLedger && c.stray_n > 0 && <div className="msg warn" role="status" style={{ margin: '8px 0 0' }}>{tn('另有 {stray_n} 笔已入账支出不在学校明细账中，合计 {0}。这些记录计入了本卡的已入账，但学校账上没有对应的行，会使可用额比学校余额少。确属重复或旧记录的可以作废，作废后不再计入已入账，记录仍保留。', { stray_n: c.stray_n, 0: money(c.stray_amount) })}
                {editable && <button className="sm danger" style={{ marginLeft: 8 }} onClick={() => setAct({ label: t('确认作废'), title: t('作废明细账之外的已入账支出'), danger: true, fields: [],
                  hint: t('将该经费卡上不在学校明细账中的 {stray_n} 笔已入账支出（合计 {0}）作废。作废后不再计入已入账和可用额的计算，记录和留痕保留。', { stray_n: c.stray_n, 0: money(c.stray_amount) }),
                  run: () => rpc('void_stray_posted', { card_id: c.card_id }) })}>{tn('作废这 {stray_n} 笔', { stray_n: c.stray_n })}</button>}</div>}</td></tr>
          {c.rule_note && <tr><th scope="row">{t('备注')}</th><td colSpan={3} className="wrap">{c.rule_note}</td></tr>}
        </tbody></table>
      </section></>}

      <section className="card">
        <h3>{c.pooled ? t('执行') : t('明细与执行')} <span className="h3sub">{c.pooled ? t('只控总额；执行以学校明细账为准，按学校科目列出') : t('明细按任务书的预算科目编；执行以学校明细账为准，归到对应的预算科目下')}</span></h3>
        {c.pooled ? (
          <>
            <p className="hint">{tn('该经费卡只控总额：下达数连同上年结转 {0}，已入账 {1}，已承诺 {2}，可用 {3}。支出只与可用总额核对，下表按学校科目列出已入账的支出。', { 0: money(c.cur), 1: money(c.actual), 2: money(c.commit), 3: money(c.avail) })}</p>
            {schoolRows.length + otherRows.length === 0 ? <Empty>{t('暂无支出。可在下方导入学校的明细账。')}</Empty> : (
              <div className="scroll"><table>
                <thead><tr><th>{t('学校科目')}</th><th>{t('科目编号')}</th><th className="r">{t('笔数')}</th><th className="r">{t('已入账')}</th><th className="r">{t('已承诺')}</th></tr></thead>
                <tbody>
                  {schoolRows.flatMap((r) => { const k = `s:${r.school_name}`, ls = listed((q) => q.school_name === r.school_name); return [
                    <tr key={r.school_name}><td>{r.school_name}{more(k, ls.length)}</td><td className="code">{r.school_code ?? '—'}</td><td className="r">{r.n}</td><td className="r">{money(r.amount)}</td><td className="r">—</td></tr>,
                    ...opened(k, ls, 5, (q) => <tr key={q.id}>{lineCell(q)}<td /><td /><td className="r"><span className="sub2">{q.status === 'posted' || q.status === 'released' ? amt(q) : ''}</span></td><td className="r"><span className="sub2">{q.status !== 'posted' && q.status !== 'released' ? amt(q) : ''}</span></td></tr>)]; })}
                  {otherRows.flatMap((x) => { const k = `o:${x.subject_id}`, ls = listed((q) => !q.school_name && q.subject_id === x.subject_id); return [<tr key={x.subject_id}><td>{x.subject_name}<span className="sub2"> {t('未注明学校科目')}</span>{more(k, ls.length)}</td><td className="code">—</td><td className="r">—</td><td className="r">{money(x.rest)}</td><td className="r">{money(x.commit)}</td></tr>,
                    ...opened(k, ls, 5, (q) => <tr key={q.id}>{lineCell(q)}<td /><td /><td className="r"><span className="sub2">{q.status === 'posted' || q.status === 'released' ? amt(q) : ''}</span></td><td className="r"><span className="sub2">{q.status !== 'posted' && q.status !== 'released' ? amt(q) : ''}</span></td></tr>)]; })}
                  <tr className="sum"><td>{t('合计')}</td><td /><td className="r">{schoolRows.reduce((tv, r) => tv + r.n, 0) || '—'}</td><td className="r">{money(c.actual)}</td><td className="r">{money(c.commit)}</td></tr>
                </tbody>
              </table></div>
            )}
            {num(c.assigned ?? 0) > 0 && <p className="sub2">{tn('该卡此前按科目录入过预算（合计 {0}），只控总额时不作为支出依据。已不存在的预算可以更正为零。', { 0: money(c.assigned) })}
              {canBudget && !fill.on && <> <button className="sm ghost" onClick={() => fill.open()}>{t('更正明细')}</button></>}</p>}
            {fill.rows && <div ref={fill.box}><div className="scroll"><table><thead><tr><th>{t('预算科目')}</th><th className="r">{t('年初预算（元）')}</th></tr></thead><tbody>{fill.rows.map((r, i) => <tr key={r.key}><td>{fill.name(r, i)}</td><td className="r">{fill.amount(r, i)}</td></tr>)}</tbody></table></div>{fill.bar}</div>}
          </>
        ) : (
          <>
            {canBudget && !fill.on && <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start' }}>
              <button className={noBudget ? 'sm' : 'sm ghost'} onClick={() => fill.open()}>{noBudget ? t('录入明细') : t('更正明细')}</button><span className="sub2">{t('也可以直接点表里「下达数」那一列。')}</span></div>}
            {staff && c.status === 'settled' && <p className="hint">{t('已结清，不能再改')}</p>}
            {editable && !canBudget && <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
              <button className="sm ghost" onClick={() => setAct({ label: t('保存'), title: t('新增预算科目'), hint: t('名称照任务书的预算表写。金额的更正由中心负责人办理。'), fields: [{ name: 'name', label: t('名称') }], run: (v) => rpc('save_card_subject', { id: null, card_id: c.card_id, name: v.name }) })}>{t('新增预算科目')}</button>
              <span className="sub2">{c.locked ? t('年初预算录过了，填错的由中心负责人更正；这张卡的科目锁定，不能调整。') : <>{t('年初预算录过了，填错的由中心负责人更正；要在科目之间调的，')}<a href={`#/funds/cards/${c.card_id}?s=${encodeURIComponent(t('预算变更'))}`}>{t('去发起预算变更')}</a></>}</span></div>}
            {used.length === 0 && !fill.on ? (<Empty>{t('该经费卡尚未录入明细。')}{editable && !canBudget && t('明细由财务岗录入。')}</Empty>) : (<div ref={fill.box}>
              <div className="scroll"><table>
                <thead><tr><th>{t('预算科目')}</th><th className="r">{t('下达数')}</th><th className="r">{t('变更')}</th><th className="r">{t('现行预算')}</th><th className="r">{t('决算数')}</th>
                  <th className="r">{t('承诺')}</th><th className="r">{t('可用')}</th><th>{t('执行')}</th>{editable && <th />}</tr></thead>
                <tbody>
                  {used.flatMap((x) => {
                    const sch = data.school.filter((r) => r.subject_id === x.subject_id);
                    const ls = listed((q) => subIds(x).includes(q.subject_id));
                    const bi = fill.rows?.findIndex((r) => r.id === x.subject_id) ?? -1, br = bi >= 0 ? fill.rows![bi] : null;
                    return [
                      <tr key={x.subject_id}><td>{br ? fill.name(br, bi) : x.subject_name}{isSchool(x) && <span className="sub2"> {t('学校科目')} {x.subject_code}{own.length > 0 ? t('，尚未对应预算科目') : ''}</span>}{more(`c:${x.subject_id}`, ls.length)}</td><td className="r">{br ? fill.amount(br, bi) : canBudget && !fill.on && budgetCells.includes(x) ? <button type="button" className="fill-cell" style={{ textAlign: 'right' }} aria-label={t('改{0}的{1}', { 0: x.subject_name, 1: t('下达数') })} onClick={() => fill.open(x.subject_id)}>{money(x.orig)}</button> : money(x.orig)}</td><td className="r">{num(x.adj) ? money(x.adj) : '—'}</td>
                        <td className="r">{money(x.cur)}</td><td className="r">{money(x.actual)}</td><td className="r">{money(x.commit)}</td>
                        <td className={`r ${num(x.avail) < 0 ? 'neg' : ''}`}>{money(x.avail)}</td>
                        <td><Bar cur={num(x.cur)} actual={num(x.actual)} commit={num(x.commit)} /></td>
                        {editable && <td className="r"><div className="acts">{subjectActs(x)}</div></td>}</tr>,
                      // 预算科目下列出对应的学校科目和各自的入账
                      ...(isOwn(x) ? data.maps.filter((m) => m.subject_id === x.subject_id).map((m) => { const rs = sch.filter((r) => tail(r.school_name) === m.ledger_name); return (
                        <tr key={`${x.subject_id}-${m.ledger_subject_id}`}><td style={{ paddingLeft: 24 }}><span className="sub2">{tn('学校科目 {ledger_name}', { ledger_name: m.ledger_name })} {m.ledger_code}{rs.length > 0 ? t(' · {0} 笔', { 0: rs.reduce((tv, r) => tv + r.n, 0) }) : ''}</span></td><td /><td /><td />
                          <td className="r"><span className="sub2">{rs.length > 0 ? money(rs.reduce((tv, r) => tv + num(r.amount), 0)) : '—'}</span></td><td /><td /><td />
                          {editable && <td className="r"><button className="sm ghost" onClick={() => setAct({ label: t('取消对应'), title: t('取消对应：{ledger_name}', { ledger_name: m.ledger_name }), fields: [], hint: t('取消后，学校科目「{ledger_name}」下已入账的支出不再记在「{subject_name}」下，改回按学校科目单列。', { ledger_name: m.ledger_name, subject_name: x.subject_name }), run: () => rpc('map_school_subject', { card_id: c.card_id, ledger: m.ledger_subject_id, subject: null }) })}>{t('取消对应')}</button></td>}</tr>); }) : []),
                      // 逐笔明细
                      ...opened(`c:${x.subject_id}`, ls, editable ? 9 : 8, (q) => <tr key={q.id}>{lineCell(q)}<td /><td /><td />
                        <td className="r"><span className="sub2">{q.status === 'posted' || q.status === 'released' ? amt(q) : ''}</span></td><td className="r"><span className="sub2">{q.status !== 'posted' && q.status !== 'released' ? amt(q) : ''}</span></td><td /><td />{editable && <td />}</tr>),
                      ...(x.subject_code === 'school' ? [...sch].sort((a, b) => num(b.amount) - num(a.amount)).map((r) => (
                        <tr key={`${x.subject_id}-${r.school_name}`}><td style={{ paddingLeft: 24 }}><span className="sub2">{r.school_name} {tn('· {n} 笔', { n: r.n })}</span></td><td /><td /><td /><td className="r"><span className="sub2">{money(r.amount)}</span></td><td /><td /><td />{editable && <td />}</tr>)) : []),
                    ];
                  })}
                  {fill.rows?.map((r, i) => (r.id && used.some((x) => x.subject_id === r.id) ? null : <tr key={r.key}><td>{fill.name(r, i)}</td><td className="r">{fill.amount(r, i)}</td><td colSpan={editable ? 7 : 6} /></tr>))}
                  <tr className="sum"><td>{t('合计')}</td><td className="r">{fill.rows ? money(fill.rows.reduce((x, r) => x + cents(r.amount), 0)) : money(c.orig)}</td><td className="r">{num(c.adj) ? money(c.adj) : '—'}</td><td className="r">{money(c.assigned ?? c.cur)}</td>
                    <td className="r">{money(c.actual)}</td><td className="r">{money(c.commit)}</td><td className="r">{money(num(c.assigned ?? c.cur) - num(c.actual) - num(c.commit))}</td><td />{editable && <td />}</tr>
                </tbody>
              </table></div>{fill.bar}</div>
            )}
            {cells.length > used.length && <p className="sub2">{tn('另有 {0} 个学校科目无预算且无支出，未列出。', { 0: cells.length - used.length })}</p>}
            {gap >= 0.005 && <p className="sub2">{tn('下达数连同上年结转共 {0}，其中 {1} 尚未分到科目；本表合计为已分到科目的部分。', { 0: money(c.cur), 1: money(gap) })}</p>}
            {used.some((x) => num(x.avail) < 0) && editable && !fill.on && (
              <div className="msg warn" role="status">{tn('部分学校科目已有支出但没有预算，可用为负。需要按科目控制的，先由{0}按任务书编好预算科目，再把这些学校科目逐个对应到预算科目；学校对该卡只控总额、不按科目控制的，请改为只控总额，改后支出只与可用总额核对。', { 0: noBudget ? t('财务岗') : t('中心负责人') })}
                <button className="sm" style={{ marginLeft: 8 }} onClick={() => rpc('set_card_pooled', { card_id: c.card_id, pooled: true }).then(reload)}>{t('改为只控总额')}</button></div>
            )}
          </>
        )}
      </section>

      {data.incomes.length > 0 && (
        <section className="card">
          <h3>{t('收入明细')} <span className="h3sub">{t('来自学校的明细账，合计即下达数')}</span></h3>
          <div className="scroll"><table>
            <thead><tr><th>{t('凭证日期')}</th><th>{t('凭证编号')}</th><th>{t('摘要')}</th><th>{t('学校科目')}</th><th className="r">{t('金额')}</th></tr></thead>
            <tbody>{incomeCut.list.map((r) => <tr key={r.id}><td>{day(r.posted_on)}</td><td className="code">{r.voucher_no ?? '—'}</td><td className="wrap">{r.title}</td><td>{r.school_name ?? '—'}</td><td className="r">{money(r.amount)}</td></tr>)}
              <tr className="sum"><td>{t('合计')}</td><td /><td /><td /><td className="r">{money(c.income)}</td></tr></tbody>
          </table></div>{incomeCut.more}
        </section>
      )}

      {editable && <LedgerImport card={c} reqs={data.reqs} onDone={reload} />}


      <section className="card">
        <h3>{t('比例上限')}</h3>
        {data.caps.length === 0 ? <Empty>{t('该经费卡的模板未设置比例上限。')}</Empty> : (
          <table>
            <thead><tr><th>{t('规则')}</th><th className="r">{t('上限')}</th><th className="r">{t('上限金额')}</th><th className="r">{t('现行预算中')}</th><th>{t('状态')}</th></tr></thead>
            <tbody>{data.caps.map((k) => (
              <tr key={k.cap_id}><td>{k.name}</td><td className="r">{(num(k.max_ratio) * 100).toFixed(0)}%</td><td className="r">{money(k.max_amount)}</td>
                <td className="r">{money(k.used)}</td><td>{num(k.used) > num(k.max_amount) ? <Badge tone="bad">{t('超出')}</Badge> : <Badge tone="ok">{t('未超')}</Badge>}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h3>{t('考核节点')}</h3>
        {editable && <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct(nodeAct())}>{t('新增节点')}</button></div>}
        {data.nodes.length === 0 ? <Empty>{t('该经费卡暂无考核节点。')}</Empty> : (
          <table>
            <thead><tr><th>{t('节点日')}</th><th className="r">{t('要求比例')}</th><th className="r">{t('要求金额')}</th><th className="r">{t('预测')}</th><th>{t('状态')}</th><th>{t('后果')}</th><th /></tr></thead>
            <tbody>{[...data.nodes].sort((a, b) => a.node_date.localeCompare(b.node_date)).map((n) => { const s = nodeState(n, now); return (
              <tr key={n.node_id}><td>{day(n.node_date)}</td><td className="r">{(num(n.ratio) * 100).toFixed(0)}%</td><td className="r">{money(n.need)}</td>
                <td className="r">{money(n.forecast)}</td><td><Badge tone={s.tone}>{s.text}{s.gap > 0 ? t('，差 {0}', { 0: money(s.gap) }) : ''}</Badge></td><td>{n.consequence}</td>
                <td><div className="acts">{editable && <><button className="sm ghost" onClick={() => setAct(nodeAct(n))}>{t('修改')}</button>
                  <button className="sm ghost danger" onClick={() => setAct({ label: t('删除'), title: t('删除 {0} 的考核节点', { 0: day(n.node_date) }), danger: true, fields: [], run: () => rpc('delete_node', { id: n.node_id }) })}>{t('删除')}</button></>}</div></td></tr>); })}</tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h3>{t('预算变更')}</h3>
        {canChange && !adding && <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAdding(true)}>{t('发起预算变更')}</button></div>}
        {adding && <NewChange cardId={c.card_id} cells={cells} onDone={() => { setAdding(false); reload(); }} onCancel={() => setAdding(false)} />}
        {data.changes.length === 0 ? (!adding && <Empty>{t('暂无预算变更记录。')}{c.locked && t('该经费卡科目锁定，不得变更预算。')}</Empty>) : (
          <div className="scroll"><table>
            <thead><tr><th>{t('发起日')}</th><th>{t('原因')}</th><th>{t('调整')}</th><th>{t('状态')}</th><th>{t('批复日')}</th><th /></tr></thead>
            <tbody>{[...data.changes].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((ch) => (
              <tr key={ch.id}><td>{day(ch.created_at)}</td><td className="wrap">{ch.reason}</td>
                <td className="wrap">{(ch.lines ?? []).map((l) => `${name.get(l.subject_id) ?? t('科目')} ${l.delta > 0 ? '+' : ''}${money(l.delta)}`).join(t('；'))}</td>
                <td><Badge tone={CHANGE[ch.status][1]}>{ch.status === 'rejected' && ch.reject_kind === 'school' ? t('学校驳回') : CHANGE[ch.status][0]}</Badge>
                  {ch.file_no && <span className="sub2">{t('报送单号 {0}', { 0: ch.file_no })}</span>}{ch.reject_note && <span className="sub2">{ch.reject_note}</span>}</td><td>{day(ch.approved_on)}</td>
                <td><div className="acts">{changeActs(me, ch).map((a) => <button key={a.label} className={`sm ghost ${a.danger ? 'danger' : ''}`} onClick={() => setAct(a)}>{a.label}</button>)}</div></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card">
        <h3>{t('在途支出')}</h3>
        <p className="hint">{tn('已入账的历史支出可在 {0} 中按状态查看。', { 0: <a href="#/requests">{t('支出申请')}</a> })}</p>
        {open.length === 0 ? <Empty>{t('该经费卡暂无在途支出。')}</Empty>
          : <><RequestTable me={me} rows={openCut.list} subjectName={name} onChange={reload} />{openCut.more}</>}
      </section>

      {data.settle.length > 0 && (
        <section className="card">
          <h3>{t('结清')}</h3>
          <p className="hint">{day(data.settle[0].settled_on)} {t('结清，以下数据已固定。')}</p>
          <div className="scroll"><table>
            <thead><tr><th>{t('科目')}</th><th className="r">{t('预算')}</th><th className="r">{t('决算')}</th><th className="r">{t('结余')}</th></tr></thead>
            <tbody>{data.settle.filter((l) => num(l.budget) || num(l.actual)).map((l) => (
              <tr key={l.subject_id}><td>{name.get(l.subject_id) ?? t('科目')}</td><td className="r">{money(l.budget)}</td><td className="r">{money(l.actual)}</td><td className="r">{money(l.balance)}</td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}
      <LegacyAdjustList cardId={id} />
      <ObjectEvents kind="fund_card" id={id} />
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </div>
  );
}
