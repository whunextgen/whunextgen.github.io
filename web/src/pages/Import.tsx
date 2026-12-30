import { useMemo, useState } from 'react';
import { ApiError, rpc, subjectsOf, useViews, type Card, type CardPick, type ExpenseType, type LinePick, type Req, type Subject } from '../api';
import { day, money, num, today } from '../base';
import { Button, Empty, Input, Labeled, Loading, Note, SectionHead, Segmented, SelectBox, Status, TableBox, Textarea } from '../native/kit';
import { Checkbox } from '../components/ui/checkbox';
import { t, tn } from '../i18n';

// 从学校系统导入：财务岗在学校财务系统里导出，在这里上传、粘贴，或者对着学校系统逐项填写；系统只列出和现有数据的差异，财务岗勾选确认后才写入。
// 中台不连学校系统，也不保存学校系统的密码。文件只在浏览器里读，不上传保存。

type Kind = 'balance' | 'post';
interface Col { key: string; label: string; guess: RegExp; not?: RegExp; required: boolean }
const COLS: Record<Kind, Col[]> = {
  balance: [
    { key: 'no', label: t('经费卡号'), guess: /卡号|经费号|项目编号|项目代码|项目号|账号/, required: true },
    { key: 'balance', label: t('余额'), guess: /余额|结余/, not: /可用|冻结/, required: true },
    { key: 'frozen', label: t('冻结'), guess: /冻结/, required: false },
    { key: 'available', label: t('可用'), guess: /可用/, required: false },
  ],
  post: [
    { key: 'amount', label: t('入账金额'), guess: /金额|借方|支出/, not: /余额|贷方/, required: true },
    { key: 'date', label: t('入账日期'), guess: /日期|时间/, required: true },
    { key: 'voucher', label: t('凭证号'), guess: /凭证/, required: false },
    { key: 'no', label: t('经费卡号'), guess: /卡号|经费号|项目编号|项目代码|项目号/, required: false },
    { key: 'memo', label: t('摘要'), guess: /摘要|说明|用途|事由/, required: false },
  ],
};
const KIND_TEXT: Record<Kind, [string, string]> = {
  balance: [t('经费卡余额'), t('学校系统中各经费卡的余额、冻结和可用。导入后更新学校余额对账，用于发现未登记的单据和未回写的入账。')],
  post: [t('入账明细'), t('学校系统中已入账的支出明细。按金额（有卡号时一并按卡号）匹配学校审核中的单据，匹配成功的回写入账日期、金额和凭证号。')],
};

const decode = (buf: ArrayBuffer) => { const u = new TextDecoder('utf-8').decode(buf); return u.includes('�') ? new TextDecoder('gb18030').decode(buf) : u; };
export function parse(raw: string): string[][] {
  const text = raw.replace(/^﻿/, ''), delim = text.includes('\t') ? '\t' : ',';
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  const end = () => { row.push(cell.trim()); cell = ''; if (row.some(Boolean)) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) { const ch = text[i];
    if (q) { if (ch !== '"') cell += ch; else if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; end(); }
    else cell += ch; }
  end();
  return rows;
}
export const amt = (s: string | undefined) => { const tv = (s ?? '').replace(/[,，¥￥\s]/g, ''); return /^-?\d+(\.\d+)?$/.test(tv) ? Number(tv) : null; };
const date = (s: string | undefined) => { const m = (s ?? '').match(/^(\d{4})[-/.年]?(\d{1,2})[-/.月]?(\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null; };
// 文件里的卡号对到中台的哪一张卡（0354）：卡号各年相同，不能按卡号文本直接对；按日期落在哪张卡的起止内取那一张，
// 没给日期或落不进任何一张的，取唯一一张在用的卡；仍有几张的，返回 ambiguous，交人工处理
export function pickCard<C extends { card_no: string; status: string; year: number; start_date: string; cutoff_date: string; settle_date?: string | null }>(cards: C[], no: string, on?: string | null): { card?: C; ambiguous?: number } {
  const cs = cards.filter((c) => c.card_no.trim() === no.trim());
  if (cs.length <= 1) return { card: cs[0] };
  if (on) { const hit = cs.filter((c) => c.start_date <= on && on <= (c.settle_date ?? c.cutoff_date));
    if (hit.length === 1) return { card: hit[0] }; }
  const act = cs.filter((c) => c.status === 'active');
  if (act.length === 1) return { card: act[0] };
  return { ambiguous: cs.length };
}
const same = (a: number | null, b: string | null) => (a == null ? b == null : b != null && Math.abs(a - num(b)) < 0.005);

export function SchoolImport({ finance }: { finance: boolean }) {
  const { data, error, reload } = useViews<{ cards: Card[]; reqs: Req[] }>({ cards: ['card'], reqs: ['request'] });
  const [kind, setKind] = useState<Kind>('balance');
  const [paste, setPaste] = useState('');
  const [table, setTable] = useState<string[][] | null>(null);
  const [head, setHead] = useState(0);
  const [cols, setCols] = useState<Record<string, number>>({});
  const [off, setOff] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<[string, string] | null>(null);
  const [mode, setMode] = useState<'file' | 'form'>('file');
  const [manual, setManual] = useState(false);
  const [form, setForm] = useState<Record<string, Record<string, string>>>({});
  const put = (id: string, k: string, v: string) => setForm((f) => ({ ...f, [id]: { ...f[id], [k]: v } }));

  const load = (text: string, k = kind) => {
    const tv = parse(text); setMsg(null); setOff({}); setManual(false);
    if (tv.length < 2) { setTable(null); setMsg(['bad', t('未读取到数据。请导出为 CSV，或在 Excel 中选中表头和数据，复制后粘贴至此处。')]); return; }
    // 表头不一定在第一行：取前 10 行里能认出列名最多的一行
    const score = (r: string[]) => COLS[k].filter((c) => r.some((h) => c.guess.test(h) && !c.not?.test(h))).length;
    const h = tv.slice(0, 10).reduce((best, r, i) => (score(r) > score(tv[best]) ? i : best), 0);
    setTable(tv); setHead(h);
    setCols(Object.fromEntries(COLS[k].map((c) => [c.key, tv[h].findIndex((x) => c.guess.test(x) && !c.not?.test(x))])));
  };
  const reset = (k: Kind) => { setKind(k); setTable(null); setPaste(''); setMsg(null); if (k !== kind) setForm({}); };
  // 表单填写：把填的内容拼成同样的表，走同一套差异和确认
  const loadForm = () => {
    if (!data) return;
    const keys = [...COLS[kind].map((c) => c.key), 'rid'];
    const rows = kind === 'balance'
      ? data.cards.filter((c) => form[c.card_id]?.balance?.trim()).map((c) => [c.card_no.trim(), form[c.card_id].balance, form[c.card_id].frozen ?? '', form[c.card_id].available ?? '', ''])
      : data.reqs.filter((r) => r.status === 'at_school' && form[r.id]?.date).map((r) => [form[r.id].amount?.trim() || String(r.amount), form[r.id].date, form[r.id].voucher ?? '', '', '', r.id]);
    setMsg(null); setOff({});
    if (rows.length === 0) { setMsg(['bad', kind === 'balance' ? t('尚未填写任何经费卡的余额。') : t('尚未填写任何单据的入账日期。')]); return; }
    setTable([[...COLS[kind].map((c) => c.label), ''], ...rows]); setHead(0); setManual(true);
    setCols(Object.fromEntries(keys.map((k, i) => [k, i])));
  };

  const diff = useMemo(() => {
    if (!data || !table) return null;
    const body = table.slice(head + 1), at = (r: string[], k: string) => (cols[k] >= 0 ? r[cols[k]] : undefined);
    if (kind === 'balance') {
      // 卡号各年相同的项目：学校余额只与在用的那张卡核对；同一卡号有几张在用的，不自动回写
      return body.map((r, i) => { const no = (at(r, 'no') ?? '').trim(), pk = pickCard(data.cards, no), card = pk.card, balance = amt(at(r, 'balance')), frozen = amt(at(r, 'frozen')) ?? 0, available = amt(at(r, 'available'));
        const why = !no ? t('缺少卡号') : /^(合计|小计|总计)/.test(no) ? t('合计行，非经费卡') : pk.ambiguous ? t('卡号 {no} 对应 {0} 张经费卡，请在经费卡页逐张回写', { no, 0: pk.ambiguous }) : !card ? t('中台无该经费卡') : balance == null ? t('余额非数字') : '';
        const changed = !!card && !why && !(same(balance, card.school_balance) && same(frozen, card.school_frozen ?? '0') && same(available ?? balance! - frozen, card.school_available));
        return { i, no, card, balance, frozen, available: available ?? (balance == null ? null : balance - frozen), why, changed, ok: !why && changed }; });
    }
    const open = data.reqs.filter((r) => r.status === 'at_school');
    const posted = new Set(data.reqs.filter((r) => r.status === 'posted' && r.voucher_no).map((r) => r.voucher_no));
    const taken = new Set<string>();
    return body.map((r, i) => { const amount = amt(at(r, 'amount')), on = date(at(r, 'date')), voucher = (at(r, 'voucher') ?? '').trim(), no = (at(r, 'no') ?? '').trim(), memo = at(r, 'memo') ?? '';
      const rid = manual ? at(r, 'rid') : undefined;
      // 有卡号的，先按卡号和日期对到一张卡，再按卡的 id 找单据（0354）
      const pk = no ? pickCard(data.cards, no, on) : {}, cid = pk.card?.card_id;
      const cand = amount == null || pk.ambiguous ? [] : rid ? open.filter((q) => q.id === rid) : open.filter((q) => !taken.has(q.id) && Math.abs(num(q.amount) - amount) < 0.005 && (!no || (!!cid && q.card_id === cid)));
      const why = amount == null || amount <= 0 ? t('金额非正数') : voucher && posted.has(voucher) ? t('该凭证号已入账') : pk.ambiguous ? t('卡号 {no} 对应 {0} 张经费卡，请在入账跟踪中手工入账', { no, 0: pk.ambiguous }) : cand.length === 0 ? t('未匹配到审核中的单据') : cand.length > 1 ? t('有 {length} 笔金额相同，请在入账跟踪中手工入账', { length: cand.length }) : !on ? t('缺少入账日期') : '';
      const req = !why ? cand[0] : undefined; if (req) taken.add(req.id);
      return { i, amount, on, voucher, no, memo, req, why, ok: !why }; });
  }, [data, table, head, cols, kind, manual]);

  if (!data) return <Loading error={error} />;
  const cardName = new Map(data.cards.map((c) => [c.card_id, c.name]));
  const missing = table ? COLS[kind].filter((c) => c.required && (cols[c.key] ?? -1) < 0) : [];
  const picked = (diff ?? []).filter((d) => d.ok && !off[d.i]);
  const skipped = (diff ?? []).filter((d) => d.why);

  const confirm = async () => {
    setBusy(true); setMsg(null); let n = 0;
    try {
      if (kind === 'balance') for (const d of picked as { card: Card; balance: number; frozen: number; available: number }[]) {
        await rpc('set_school_balance', { card_id: d.card.card_id, balance: d.balance, frozen: d.frozen, available: d.available }); n++; }
      else { await rpc('post_vouchers', { rows: (picked as { req: Req; on: string; amount: number; voucher: string }[]).map((d) => ({ id: d.req.id, posted_on: d.on, amount: d.amount, voucher_no: d.voucher })) }); n = picked.length; }
      setMsg(['ok', kind === 'balance' ? t('已更新 {n} 张经费卡的学校余额。', { n }) : t('已入账 {n} 笔。', { n })]); setTable(null); setPaste(''); setForm({});
    } catch (e) { setMsg(['bad', `${(e as ApiError).message}${kind === 'balance' && n > 0 ? t('（前 {n} 张已更新）', { n }) : ''}`]); }
    setBusy(false); reload();
  };

  const ways = <Segmented className="my-3" label={KIND_TEXT[kind][0]} value={mode} onChange={setMode} options={[['file', t('上传或粘贴')], ['form', t('逐项填写')]]} />;

  return (
    <section>
      <SectionHead>{t('从学校系统导入')}</SectionHead>
      <p className="mb-3 px-1 text-sub text-muted-foreground">{t('财务岗在学校财务系统中导出后，在此上传、粘贴，或对照学校系统逐项填写。系统先列出与现有数据的差异，勾选确认后写入；中台不直接连接学校系统，不保存学校系统的密码，文件仅在浏览器中读取。')}</p>
      <Segmented label={t('从学校系统导入')} value={kind} onChange={reset} options={(Object.keys(KIND_TEXT) as Kind[]).map((k): [Kind, string] => [k, KIND_TEXT[k][0]])} />
      <p className="my-2 px-1 text-small text-muted-foreground">{KIND_TEXT[kind][1]}</p>
      {msg && <Note className="my-3" tone={msg[0] === 'bad' ? 'bad' : undefined}>{msg[1]}</Note>}
      {!finance ? <Empty>{t('导入由财务岗操作。')}</Empty> : !table && mode === 'form' ? (
        <>
          {ways}
          {kind === 'balance' ? (data.cards.length === 0 ? <Empty>{t('暂无经费卡。')}</Empty> : (
            <TableBox tight>
              <thead><tr><th>{t('经费卡')}</th><th className="r">{t('中台记录的学校余额')}</th><th className="r">{t('余额')}</th><th className="r">{t('冻结（选填）')}</th><th className="r">{t('可用（留空按余额减冻结）')}</th></tr></thead>
              <tbody>{data.cards.map((c) => <tr key={c.card_id}><td>{c.name}<span className="ml-2 text-small text-muted-foreground">{c.card_no}</span></td><td className="r">{c.school_balance != null ? money(c.school_balance) : '—'}</td>
                {['balance', 'frozen', 'available'].map((k) => <td key={k} className="r"><Input inputMode="decimal" aria-label={`${c.name} ${k === 'balance' ? t('余额') : k === 'frozen' ? t('冻结') : t('可用')}`} className="ml-auto w-32 text-right tabular-nums" value={form[c.card_id]?.[k] ?? ''} onChange={(e) => put(c.card_id, k, e.target.value)} /></td>)}</tr>)}</tbody>
            </TableBox>)) : (data.reqs.filter((r) => r.status === 'at_school').length === 0 ? <Empty>{t('暂无学校审核中的单据。')}</Empty> : (
            <TableBox tight>
              <thead><tr><th>{t('单据')}</th><th>{t('经费卡')}</th><th className="r">{t('申请金额')}</th><th className="r">{t('入账金额（留空按申请金额）')}</th><th>{t('入账日期')}</th><th>{t('凭证号')}</th></tr></thead>
              <tbody>{data.reqs.filter((r) => r.status === 'at_school').map((r) => <tr key={r.id}><td className="wrap">{r.title}<span className="ml-2 text-small text-muted-foreground">{r.code}</span></td><td>{cardName.get(r.card_id ?? '') ?? '—'}</td><td className="r">{money(r.amount)}</td>
                <td className="r"><Input inputMode="decimal" aria-label={t('{title} 入账金额', { title: r.title })} className="ml-auto w-32 text-right tabular-nums" placeholder={String(r.amount)} value={form[r.id]?.amount ?? ''} onChange={(e) => put(r.id, 'amount', e.target.value)} /></td>
                <td><Input type="date" aria-label={t('{title} 入账日期', { title: r.title })} value={form[r.id]?.date ?? ''} onChange={(e) => put(r.id, 'date', e.target.value)} /></td>
                <td><Input aria-label={t('{title} 凭证号', { title: r.title })} className="w-32" value={form[r.id]?.voucher ?? ''} onChange={(e) => put(r.id, 'voucher', e.target.value)} /></td></tr>)}</tbody>
            </TableBox>))}
          <p className="my-2 px-1 text-small text-muted-foreground">{kind === 'balance' ? t('仅填写需更新的经费卡，未填余额的不作变更。') : t('仅填写已入账的单据，未填入账日期的不作变更。')}{t('填写后先查看差异，确认后写入。')}</p>
          <div className="my-3 flex flex-wrap items-center gap-2"><Button size="sm" onClick={loadForm}>{t('查看差异')}</Button></div>
        </>
      ) : !table ? (
        <>
          {ways}
          <Labeled id="imp-1" label={t('上传导出的文件（CSV 或制表符分隔的文本；Excel 文件请先另存为 CSV）')}>
              <input id="imp-1" type="file" className="block w-full text-sub max-md:min-h-11" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={(e) => { const f = e.target.files?.[0]; if (f) f.arrayBuffer().then((b) => load(decode(b))); e.target.value = ''; }} /></Labeled>
          <Labeled className="mt-4" id="imp-2" label={t('或在 Excel 中选中表头和数据，复制后粘贴至此处')}>
              <Textarea id="imp-2" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={COLS[kind].map((c) => c.label).join('\t')} /></Labeled>
          <div className="my-3 flex flex-wrap items-center gap-2"><Button size="sm" disabled={!paste.trim()} onClick={() => load(paste)}>{t('读取')}</Button></div>
        </>
      ) : (
        <>
          {!manual && <><h4 className="mt-6 mb-2 px-1 text-body font-semibold">{t('列对应')}</h4>
          <p className="my-2 px-1 text-small text-muted-foreground">{tn('读取到 {0} 行，表头在第 {1} 行。系统已按列名推定对应关系，有误的可在此调整。', { 0: table.length - head - 1, 1: head + 1 })}</p></>}
          <div className={manual ? 'hidden' : 'my-4 grid gap-4 sm:grid-cols-2'}>{COLS[kind].map((c) => (
            <Labeled key={c.key} id={`imp-${c.key}`} label={<>{c.label}{c.required ? '' : t('（选填）')}</>}>
              <SelectBox id={`imp-${c.key}`} value={String(cols[c.key] ?? -1)} onChange={(x) => { setCols({ ...cols, [c.key]: Number(x) }); setOff({}); }} options={[['-1', t('无此列')], ...table[head].map((h, i): [string, string] => [String(i), h || t('第 {0} 列', { 0: i + 1 })])]} /></Labeled>))}</div>
          {missing.length > 0 ? <Note tone="bad" className="my-3">{tn('尚未指定：{0}。', { 0: missing.map((c) => c.label).join(t('、')) })}</Note> : kind === 'balance' ? (
            <>
              <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{t('与现有数据的差异')}</h4>
              {(diff ?? []).filter((d) => d.ok).length === 0 ? <Empty>{t('暂无需要更新的经费卡：导入数据与中台记录的学校余额一致。')}</Empty> : (
                <TableBox>
                  <thead><tr><th /><th>{t('经费卡')}</th><th className="r">{t('学校余额')}<span className="ml-2 text-small text-muted-foreground">{t('当前 → 导入')}</span></th><th className="r">{t('冻结')}</th><th className="r">{t('学校可用')}</th><th className="r">{t('本系统可用')}</th><th className="r">{t('相差')}</th></tr></thead>
                  <tbody>{(diff as { i: number; ok: boolean; card: Card; balance: number; frozen: number; available: number }[]).filter((d) => d.ok).map((d) => { const gap = num(d.card.avail) - d.available; return (
                    <tr key={d.i}><td><Checkbox aria-label={t('更新 {name}', { name: d.card.name })} checked={!off[d.i]} onCheckedChange={(c) => setOff({ ...off, [d.i]: c !== true })} /></td>
                      <td>{d.card.name}<span className="ml-2 text-small text-muted-foreground">{d.card.card_no}{d.card.school_synced_at ? t(' · 上次回写 {0}', { 0: day(d.card.school_synced_at) }) : t(' · 尚未回写')}</span></td>
                      <td className="r">{d.card.school_balance != null ? money(d.card.school_balance) : '—'} → <b className="text-brand">{money(d.balance)}</b></td>
                      <td className="r">{money(d.frozen)}</td><td className="r">{money(d.available)}</td><td className="r">{money(d.card.avail)}</td>
                      <td className="r">{Math.abs(gap) < 0.005 ? <Status tone="done">{t('一致')}</Status> : <span className="text-bad">{money(gap)}</span>}</td></tr>); })}</tbody>
                </TableBox>)}
            </>
          ) : (
            <>
              <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{t('已匹配的单据')}</h4>
              {(diff ?? []).filter((d) => d.ok).length === 0 ? <Empty>{t('暂无匹配到的学校审核中单据。')}</Empty> : (
                <TableBox>
                  <thead><tr><th /><th>{t('单据')}</th><th>{t('经费卡')}</th><th className="r">{t('申请金额')}</th><th className="r">{t('入账金额')}</th><th>{t('入账日期')}</th><th>{t('凭证号')}</th></tr></thead>
                  <tbody>{(diff as { i: number; ok: boolean; req: Req; amount: number; on: string; voucher: string }[]).filter((d) => d.ok).map((d) => (
                    <tr key={d.i}><td><Checkbox aria-label={t('入账：{title}', { title: d.req.title })} checked={!off[d.i]} onCheckedChange={(c) => setOff({ ...off, [d.i]: c !== true })} /></td>
                      <td className="wrap">{d.req.title}<span className="ml-2 text-small text-muted-foreground">{d.req.code}</span></td><td>{cardName.get(d.req.card_id ?? '') ?? '—'}</td>
                      <td className="r">{money(d.req.amount)}</td><td className="r text-brand font-semibold">{money(d.amount)}</td><td>{d.on}</td><td>{d.voucher || '—'}</td></tr>))}</tbody>
                </TableBox>)}
            </>
          )}
          {missing.length === 0 && skipped.length > 0 && (
            <>
              <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{tn('未处理的 {length} 行', { length: skipped.length })}</h4>
              <TableBox tight>
                <thead><tr><th>{manual ? t('行号') : t('文件行号')}</th><th>{t('内容')}</th><th>{t('原因')}</th></tr></thead>
                <tbody>{skipped.slice(0, 50).map((d) => <tr key={d.i}><td>{manual ? d.i + 1 : head + 2 + d.i}</td><td className="wrap">{table[head + 1 + d.i].filter(Boolean).slice(0, 6).join(' · ')}</td><td>{d.why}</td></tr>)}</tbody>
              </TableBox>
              {skipped.length > 50 && <p className="my-2 px-1 text-small text-muted-foreground">{t('仅列出前 50 行。')}</p>}
            </>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2"><Button onClick={() => reset(kind)}>{manual ? t('返回修改') : t('取消')}</Button>
            <Button kind="primary" disabled={busy || picked.length === 0 || missing.length > 0} onClick={confirm}>{busy ? t('写入中…') : kind === 'balance' ? t('确认更新 {length} 张经费卡', { length: picked.length }) : t('确认入账 {length} 笔', { length: picked.length })}</Button></div>
        </>
      )}
    </section>
  );
}

// 批量补登时认的列
const BF_COLS: Col[] = [
  { key: 'no', label: t('经费卡号'), guess: /卡号|经费号|项目编号|项目代码|项目号/, required: true },
  { key: 'subject', label: t('学校科目'), guess: /科目/, required: true },
  { key: 'title', label: t('事项'), guess: /事项|摘要|说明|用途|事由|内容/, required: true },
  { key: 'amount', label: t('入账金额'), guess: /金额|借方|支出/, not: /余额|贷方|类型|类别/, required: true },
  { key: 'date', label: t('入账日期'), guess: /日期|时间/, required: true },
  { key: 'type', label: t('支出类型'), guess: /类型|类别/, not: /科目/, required: false },
  { key: 'voucher', label: t('凭证号'), guess: /凭证/, required: false },
];

// 补登支出：学校已经入账、但没在中台走过申请的支出（中台启用前的、学校直接扣的），由财务岗直接记成已入账，计入决算数
export function Backfill() {
  const { data, error, reload } = useViews<{ cards: CardPick[]; subjects: Subject[]; types: ExpenseType[]; lines: LinePick[] }>({
    cards: ['card_pick'], subjects: ['subject'], types: ['expense_type'], lines: ['line_pick'],
  });
  const blank = { card_id: '', subject_id: '', expense_type_id: '', title: '', amount: '', posted_on: today(), voucher_no: '', line_id: '' };
  const [v, setV] = useState(blank);
  const [rows, setRows] = useState<(typeof blank)[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<[string, string] | null>(null);
  const [paste, setPaste] = useState('');
  const [defType, setDefType] = useState('');
  const [bad, setBad] = useState<{ line: number; text: string; why: string }[]>([]);
  if (!data) return <Loading error={error} />;
  const cards = data.cards.filter((c) => c.status === 'active');
  const card = cards.find((c) => c.id === v.card_id);
  // 批量读入：从 Excel 复制或上传 CSV。按列名认列，按卡号、科目名称、支出类型名称对到中台里的记录；认不出的行列在下面，不读入
  const readTable = (text: string) => {
    const tv = parse(text); setMsg(null); setBad([]);
    if (tv.length < 2) { setMsg(['bad', t('未读取到数据。请在 Excel 中选中表头和数据，复制后粘贴至此处，或上传 CSV 文件。')]); return; }
    const score = (r: string[]) => BF_COLS.filter((c) => r.some((h) => c.guess.test(h) && !c.not?.test(h))).length;
    const h = tv.slice(0, 10).reduce((best, r, i) => (score(r) > score(tv[best]) ? i : best), 0);
    const col = Object.fromEntries(BF_COLS.map((c) => [c.key, tv[h].findIndex((x) => c.guess.test(x) && !c.not?.test(x))]));
    const miss = BF_COLS.filter((c) => c.required && col[c.key] < 0);
    if (miss.length > 0) { setMsg(['bad', t('表头中未找到：{0}。表头须包含这些列名。', { 0: miss.map((c) => c.label).join(t('、')) })]); return; }
    const at = (r: string[], k: string) => (col[k] >= 0 ? (r[col[k]] ?? '').trim() : '');
    const one = <T,>(xs: T[]) => (xs.length === 1 ? xs[0] : undefined);
    const good: (typeof blank)[] = [], skipped: typeof bad = [];
    tv.slice(h + 1).forEach((r, i) => {
      const no = at(r, 'no'), amount = amt(at(r, 'amount')), on = date(at(r, 'date')), sj = at(r, 'subject'), ty = at(r, 'type'), title = at(r, 'title');
      const fail = (why: string) => skipped.push({ line: h + 2 + i, text: r.filter(Boolean).slice(0, 6).join(' · '), why });
      if (/^(合计|小计|总计)/.test(no) || /^(合计|小计|总计)/.test(title)) return fail(t('合计行'));
      if (amount == null || amount <= 0) return fail(t('金额非正数'));
      if (!on) return fail(t('缺少入账日期'));
      // 卡号各年相同的项目：取入账日期落在其起止内的那张卡
      const pk = pickCard(cards, no, on), c = pk.card;
      if (pk.ambiguous) return fail(t('卡号 {no} 对应 {0} 张经费卡，入账日期 {on} 落不进其中一张，请分开录入', { no, 0: pk.ambiguous, on }));
      if (!c) return fail(no ? t('中台无卡号为「{no}」的在用经费卡', { no }) : t('缺少经费卡号'));
      const subs = subjectsOf(data.subjects, c);
      const sb = subs.find((x) => x.name === sj || x.school_name === sj || x.code === sj) ?? (sj ? one(subs.filter((x) => x.name.includes(sj) || sj.includes(x.name))) : undefined);
      if (!sb) return fail(sj ? t('该经费卡无学校科目「{sj}」', { sj }) : t('缺少学校科目'));
      const tp = data.types.find((x) => x.name === ty) ?? (ty ? one(data.types.filter((x) => x.name.includes(ty) || ty.includes(x.name))) : undefined);
      const tid = tp?.id ?? defType;
      if (!tid) return fail(ty ? t('未识别支出类型「{ty}」，请先选择默认支出类型', { ty }) : t('缺少支出类型，请先选择默认支出类型'));
      if (!title) return fail(t('缺少事项'));
      good.push({ card_id: c.id, subject_id: sb.id, expense_type_id: tid, title: title.slice(0, 200), amount: String(amount), posted_on: on, voucher_no: at(r, 'voucher'), line_id: '' });
    });
    setRows([...rows, ...good]); setBad(skipped); setPaste('');
    setMsg(good.length > 0 ? ['ok', t('已读入 {length} 行，加入下方待写入清单{0}。核对后确认补登。', { length: good.length, 0: skipped.length > 0 ? t('；{length} 行未读入，原因见下', { length: skipped.length }) : '' })] : ['bad', t('未读入任何行，{length} 行的原因见下。', { length: skipped.length })]);
  };
  const subjects = subjectsOf(data.subjects, card);
  const set = (p: Partial<typeof blank>) => setV({ ...v, ...p });
  const name = { card: new Map(cards.map((c) => [c.id, c.name])), subject: new Map(data.subjects.map((s) => [s.id, s.name])), type: new Map(data.types.map((tv) => [tv.id, tv.name])) };
  const add = (e: React.FormEvent) => { e.preventDefault(); setMsg(null);
    if (amt(v.amount) == null || amt(v.amount)! <= 0) { setMsg(['bad', t('金额须为大于 0 的数字。')]); return; }
    setRows([...rows, v]); setV({ ...blank, card_id: v.card_id, posted_on: v.posted_on }); };
  const save = async () => {
    setBusy(true); setMsg(null); let done = 0;
    // 后台一次最多收 200 笔，超过的分批写入；某一批出错时，之前各批已写入，其余留在清单里
    try {
      while (done < rows.length) { const part = rows.slice(done, done + 200); await rpc('record_expenses', { rows: part.map((r) => ({ ...r, amount: amt(r.amount) })) }); done += part.length; }
      setMsg(['ok', t('已补登 {done} 笔，计入各经费卡的决算数。', { done })]); setRows([]); setBad([]); reload();
    } catch (e) { setRows(rows.slice(done)); setMsg(['bad', `${(e as ApiError).message}${done > 0 ? t('（前 {done} 笔已补登，其余仍在清单中）', { done }) : ''}`]); if (done > 0) reload(); }
    setBusy(false);
  };
  return (
    <section>
      <SectionHead note={t('学校已入账、未经中台申请的支出')}>{t('补登支出')}</SectionHead>
      <p className="mb-3 px-1 text-sub text-muted-foreground">{t('中台启用前的支出、学校直接扣划的款项，在此批量读入或逐笔填写，先加入下方清单，核对后一次写入。写入后直接计为已入账，计入决算数，不经申请和批准；仅财务岗可补登，每笔均留存记录。正常支出仍按支出申请办理。')}</p>
      {msg && <Note className="my-3" tone={msg[0] === 'bad' ? 'bad' : undefined}>{msg[1]}</Note>}
      <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{t('批量读入')}</h4>
      <p className="my-2 px-1 text-small text-muted-foreground">{t('在 Excel 中选中表头和数据，复制后粘贴至此处，或上传 CSV 文件。表头须包含：经费卡号、学校科目、事项、入账金额、入账日期；支出类型、凭证号选填。读入的行先进入下方待写入清单，确认后才写入。')}</p>
      <div className="my-4 grid gap-4 sm:grid-cols-2">
        <Labeled id="imp-4" label={t('默认支出类型（表中未注明或未识别类型的行按此处理）')}>
              <SelectBox id="imp-4" value={defType} onChange={(x) => setDefType(x)} blank={t('不设默认')} options={data.types.map((tv): [string, string] => [tv.id, tv.name])} /></Labeled>
        <Labeled id="imp-5" label={t('上传 CSV 文件（Excel 文件请先另存为 CSV）')}>
              <input id="imp-5" type="file" className="block w-full text-sub max-md:min-h-11" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={(e) => { const f = e.target.files?.[0]; if (f) f.arrayBuffer().then((b) => readTable(decode(b))); e.target.value = ''; }} /></Labeled>
      </div>
      <Labeled className="mt-4" id="imp-6" label={t('或粘贴表格')}>
              <Textarea id="imp-6" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={BF_COLS.map((c) => c.label).join('\t')} /></Labeled>
      <div className="my-3 flex flex-wrap items-center gap-2"><Button size="sm" disabled={!paste.trim()} onClick={() => readTable(paste)}>{t('读取')}</Button></div>
      {bad.length > 0 && (
        <>
          <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{tn('未读入的 {length} 行', { length: bad.length })}</h4>
          <TableBox tight>
            <thead><tr><th>{t('行号')}</th><th>{t('内容')}</th><th>{t('原因')}</th></tr></thead>
            <tbody>{bad.slice(0, 50).map((b) => <tr key={b.line}><td>{b.line}</td><td className="wrap">{b.text}</td><td>{b.why}</td></tr>)}</tbody>
          </TableBox>
          {bad.length > 50 && <p className="my-2 px-1 text-small text-muted-foreground">{t('仅列出前 50 行。')}</p>}
        </>
      )}
      <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{t('逐笔填写')}</h4>
      <form onSubmit={add}>
        <div className="my-4 grid gap-4 sm:grid-cols-2">
          <Labeled id="imp-7" label={t('经费卡')}>
              <SelectBox id="imp-7" required value={v.card_id} onChange={(x) => set({ card_id: x, subject_id: '' })} placeholder={t('请选择')} options={cards.map((c): [string, string] => [c.id, `${c.name}${t('（{card_no}）', { card_no: c.card_no })}`])} /></Labeled>
          <Labeled id="imp-8" label={t('学校科目')}>
              <SelectBox id="imp-8" required value={v.subject_id} onChange={(x) => set({ subject_id: x })} disabled={!card} placeholder={card ? t('请选择') : t('请先选择经费卡')} options={subjects.map((s): [string, string] => [s.id, s.name])} /></Labeled>
          <Labeled id="imp-9" label={t('支出类型')}>
              <SelectBox id="imp-9" required value={v.expense_type_id} onChange={(x) => set({ expense_type_id: x })} placeholder={t('请选择')} options={data.types.map((tv): [string, string] => [tv.id, tv.name])} /></Labeled>
          <Labeled id="imp-10" label={t('关联研究单元预算行（选填）')}>
              <SelectBox id="imp-10" value={v.line_id} onChange={(x) => set({ line_id: x })} blank={t('不关联')} options={data.lines.map((l): [string, string] => [l.id, `${l.project_code} · ${l.category_name} · ${l.purpose}`])} /></Labeled>
        </div>
        <div className="my-4 grid gap-4 sm:grid-cols-2">
          <Labeled id="imp-11" label={t('事项')}>
              <Input id="imp-11" required value={v.title} onChange={(e) => set({ title: e.target.value })} /></Labeled>
          <Labeled id="imp-12" label={t('入账金额（元）')}>
              <Input id="imp-12" required inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} /></Labeled>
          <Labeled id="imp-13" label={t('入账日期')}>
              <Input id="imp-13" required type="date" max={today()} value={v.posted_on} onChange={(e) => set({ posted_on: e.target.value })} /></Labeled>
          <Labeled id="imp-14" label={t('凭证号（选填）')}>
              <Input id="imp-14" value={v.voucher_no} onChange={(e) => set({ voucher_no: e.target.value })} /></Labeled>
        </div>
        <div className="my-3 flex flex-wrap items-center gap-2"><Button type="submit">{t('加入清单')}</Button></div>
      </form>
      {rows.length > 0 && (
        <>
          <h4 className="mt-6 mb-2 px-1 text-body font-semibold">{tn('待写入 {length} 笔，合计', { length: rows.length })} {money(rows.reduce((s, r) => s + (amt(r.amount) ?? 0), 0))}</h4>
          <TableBox tight>
            <thead><tr><th>{t('入账日期')}</th><th>{t('经费卡')}</th><th>{t('科目')}</th><th>{t('类型')}</th><th>{t('事项')}</th><th className="r">{t('金额')}</th><th>{t('凭证号')}</th><th /></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i}><td>{r.posted_on}</td><td>{name.card.get(r.card_id ?? '')}</td><td>{name.subject.get(r.subject_id)}</td><td>{name.type.get(r.expense_type_id)}</td><td className="wrap">{r.title}</td>
                <td className="r">{money(amt(r.amount) ?? 0)}</td><td>{r.voucher_no || '—'}</td>
                <td><Button kind="danger" size="sm" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{t('移除')}</Button></td></tr>
            ))}</tbody>
          </TableBox>
          <div className="mt-4 flex flex-wrap justify-end gap-2"><Button onClick={() => setRows([])}>{t('清空')}</Button><Button kind="primary" disabled={busy} onClick={save}>{busy ? t('写入中…') : t('确认补登 {length} 笔', { length: rows.length })}</Button></div>
        </>
      )}
    </section>
  );
}
