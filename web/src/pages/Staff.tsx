import { useMemo, useRef, useState } from 'react';
import { guarded, saveEdit } from '../finedit';
import { Cell } from '../native/finance/legacyCell';
import './account.css';
import { rpc, useViews, type CardPick, type Me, type PayType, type Person, type Sheet, type Staff, type Subject } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, day, money, num, today, type Field } from '../ui';
import { t, tn } from '../i18n';
import { hrRequest } from './hr/PersonalForm';

// 人员经费排布待核对（0461）：入职办理完成、在岗与非编互改、人员类别变动后开一条
interface PayrollCheck { id: string; person_id: string; person_name: string; reason: string; detail: string | null; since: string; done_at: string | null }
interface PayoutRow { name: string; amount: string | number; identity?: string; bank?: string; bank_branch?: string; bank_number?: string; missing?: boolean }
const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

const SHEET: Record<Sheet['status'], [string, string]> = { draft: [t('待发放'), 'warn'], submitted: [t('已提交'), 'pri'], posted: [t('已入账'), 'ok'] };
const ym = (d: string) => d.slice(0, 7);
const first = (m: string) => (m ? `${m}-01` : null);
function span(from: string, to: string) {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  while (out.length < 60) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    out.push(k);
    if (k >= to) break;
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}
interface Act { title: string; hint?: string; label: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> }

export function StaffPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ people: Person[]; types: PayType[]; staff: Staff[]; sheets: Sheet[]; cards: CardPick[]; subjects: Subject[]; checks: PayrollCheck[] }>({
    people: ['person'], types: ['pay_type'], staff: ['staff'], sheets: ['payroll_sheet'], cards: ['card_pick'], subjects: ['subject'], checks: ['payroll_check'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const seen0 = useRef(false);   // 月份多时一打开就滚到当月；人名列一直在左边
  const [payout, setPayout] = useState<{ sheet: Sheet; rows?: PayoutRow[]; error?: string } | null>(null);
  const maps = useMemo(() => ({
    person: new Map((data?.people ?? []).map((p) => [p.id, p.name])),
    type: new Map((data?.types ?? []).map((tv) => [tv.id, tv])),
    card: new Map((data?.cards ?? []).map((c) => [c.id, c])),
    sheet: new Map((data?.sheets ?? []).map((s) => [s.id, s])),
  }), [data]);
  if (!data) return <Loading error={error} />;

  const now = ym(today());
  const months = data.staff.length === 0 ? [] : span(
    data.staff.reduce((a, s) => (ym(s.month) < a ? ym(s.month) : a), now),
    data.staff.reduce((a, s) => (ym(s.month) > a ? ym(s.month) : a), now));
  const rows = new Map<string, { person: string; type: string; cells: Map<string, Staff> }>();
  for (const s of data.staff) {
    const k = `${s.person_id}|${s.pay_type_id}`;
    if (!rows.has(k)) rows.set(k, { person: s.person_id, type: s.pay_type_id, cells: new Map() });
    rows.get(k)!.cells.set(ym(s.month), s);
  }
  const list = [...rows.values()].sort((a, b) => (maps.person.get(a.person) ?? '').localeCompare(maps.person.get(b.person) ?? '', 'zh-CN'));
  const gaps = data.staff.filter((s) => s.gap);
  const unsheeted = data.staff.filter((s) => ym(s.month) === now && !s.sheet_id && !s.gap);
  const sheets = [...data.sheets].sort((a, b) => b.month.localeCompare(a.month));
  const openChecks = data.checks.filter((c) => !c.done_at);
  const checkDone = (c: PayrollCheck): Act => ({ title: t('不需要排布'), label: t('办结'),
    hint: t('{0}：{1}。核对后不需要排布劳务的，办结这条核对。排上劳务或列进工资表的会自动办结。', { 0: c.person_name, 1: c.detail ?? '' }),
    fields: [{ name: 'note', label: t('说明'), required: false, value: '' }],
    run: (v) => rpc('payroll_check_done', { id: c.id, note: v.note || null }) });
  const showPayout = async (s: Sheet) => {
    setPayout({ sheet: s });
    try { const b = await hrRequest(`/api/hr/payout?sheet=${s.id}`); setPayout({ sheet: s, rows: b.rows }); }
    catch (e) { setPayout({ sheet: s, error: (e as Error).message }); }
  };
  const exportPayout = async (s: Sheet) => {
    const b = await hrRequest(`/api/hr/payout?sheet=${s.id}&full=1`);
    const head = [t('姓名'), t('金额'), t('身份证号'), t('开户银行'), t('开户支行'), t('银行卡号')];
    const lines = [head, ...(b.rows as PayoutRow[]).map((r) => [r.name, r.amount, r.identity ?? '', r.bank ?? '', r.bank_branch ?? '', r.bank_number ?? ''])];
    const url = URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `${t('发放表')}-${ym(s.month)}-${maps.type.get(s.pay_type_id)?.name ?? ''}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const people: [string, string][] = data.people.map((p) => [p.id, p.name]);
  const types: [string, string][] = data.types.map((tv) => [tv.id, tv.name]);
  const cards: [string, string][] = data.cards.filter((c) => c.status === 'active').map((c) => [c.id, t('{card_no} {name}（{0} 至 {1}）', { card_no: c.card_no, name: c.name, 0: day(c.start_date), 1: day(c.cutoff_date) })]);
  const codes = [...new Map(data.subjects.filter((s) => !s.card_id).map((s) => [s.code, s.name])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN'));
  const who: Field[] = [{ name: 'person_id', label: t('人员'), options: people }, { name: 'pay_type_id', label: t('发放类型'), options: types }];
  const range: Field[] = [{ name: 'from', label: t('起始月份'), type: 'month', value: now }, { name: 'to', label: t('结束月份'), type: 'month', value: now }];

  const setStaff = (person: string, type: string, from: string, till: string, card: string, amount: string) => {
    // 打开时看到的这几个月的排布一起带上，中途被别人排过的不盖掉
    const seen = rows.get(`${person}|${type}`)?.cells, to = till || from;
    const was = Object.fromEntries((from <= to ? span(from, to) : []).map((m) => { const c = seen?.get(m); return [first(m), c ? `${c.card_id}|${num(c.amount)}` : null]; }));
    return guarded(() => rpc('finance_edit', { what: 'staff', id: `${person}|${type}`, to: { from_month: first(from), to_month: first(till), card_id: card || null, amount: amount || null }, was, note: null }));
  };
  // 表里一格：点开改这个月的金额和经费卡，也可以连着排到后面几个月。空格先带上这个人最近一个月的卡和金额（建议）
  const cellFields = (r: { cells: Map<string, Staff> }, m: string): Field[] => {
    const c = r.cells.get(m), near = c ?? [...r.cells.entries()].filter(([k]) => k < m).sort((a, b) => b[0].localeCompare(a[0]))[0]?.[1] ?? [...r.cells.values()][0];
    const own = c && !cards.some(([id]) => id === c.card_id) ? [[c.card_id, maps.card.get(c.card_id)?.card_no ?? t('原来的卡')] as [string, string]] : [];
    return [{ name: 'amount', label: t('每月金额（元），留空是撤掉'), type: 'number', required: false, value: near ? String(num(near.amount)) : '' },
      { name: 'card_id', label: t('经费卡'), options: [...own, ...cards], required: false, value: near?.card_id ?? '' },
      { name: 'to', label: t('连着排到'), type: 'month', value: m }];
  };
  const plan: Act = { title: t('排布人员费'), label: t('保存排布'),
    hint: t('将一名人员的一种发放在一段月份内列支于一张经费卡，每月金额相同。金额留空表示撤销该段排布。已列入发放表的月份不得修改。'),
    fields: [...who, ...range, { name: 'card_id', label: t('经费卡'), options: cards, required: false }, { name: 'amount', label: t('每月金额（元）'), type: 'number', required: false }],
    run: (v) => {
      return setStaff(v.person_id, v.pay_type_id, v.from, v.to, v.card_id, v.amount); } };
  const move: Act = { title: t('变更经费卡'), label: t('确认变更'),
    hint: t('将该段月份内尚未列入发放表的排布整体变更至目标经费卡，金额不变。发放日不在目标经费卡有效期内，或目标经费卡该科目不足时不予办理。'),
    fields: [...who, ...range, { name: 'card_id', label: t('目标经费卡'), options: cards }],
    run: (v) => rpc('reassign_staff', { person_id: v.person_id, pay_type_id: v.pay_type_id, from_month: first(v.from), to_month: first(v.to), card_id: v.card_id }) };
  const build: Act = { title: t('生成发放表'), label: t('生成'),
    hint: t('按发放类型和经费卡分表，仅纳入发放日（当月 20 日）在经费卡有效期内的排布。列入发放表后，相应月份的排布锁定。'),
    fields: [{ name: 'month', label: t('月份'), type: 'month', value: now }],
    run: (v) => rpc('build_payroll', { month: first(v.month) }) };
  const payType = (tv?: PayType): Act => ({ title: tv ? t('修改发放类型') : t('新增发放类型'), label: t('保存'),
    hint: t('发放类型决定该笔款项计入的科目。例如：外聘人员劳务费、学生三兼费、编外人员工资、专家咨询费。'),
    fields: [{ name: 'name', label: t('名称'), value: tv?.name ?? '' }, { name: 'subject_code', label: t('对应科目'), options: codes, value: tv?.subject_code ?? '' },
      { name: 'monthly_cap', label: t('每人每月上限（元，无上限的留空）'), type: 'number', required: false, value: tv?.monthly_cap ?? '' }],
    run: (v) => (tv ? saveEdit('pay_type', tv.id, { name: tv.name, subject_code: tv.subject_code, monthly_cap: tv.monthly_cap }, v) : rpc('save_pay_type', { id: null, name: v.name, subject_code: v.subject_code, monthly_cap: v.monthly_cap || null })) });
  const post = (s: Sheet): Act => ({ title: t('发放表入账'), label: t('确认入账'),
    hint: t('{0} {1} · {2}，合计 {3}。入账后计入决算数。', { 0: ym(s.month), 1: maps.type.get(s.pay_type_id)?.name ?? '', 2: maps.card.get(s.card_id)?.name ?? '', 3: money(s.total) }),
    fields: [{ name: 'posted_on', label: t('学校入账日期'), type: 'date', value: today() }],
    run: (v) => rpc('post_payroll', { id: s.id, posted_on: v.posted_on }) });
  const submitSheet = (s: Sheet): Act => ({ title: t('送出发放表'), label: t('送出'),
    hint: t('{0} {1} · {2}，合计 {3}。送出后等学校入账。', { 0: ym(s.month), 1: maps.type.get(s.pay_type_id)?.name ?? '', 2: maps.card.get(s.card_id)?.name ?? '', 3: money(s.total) }),
    fields: [], run: () => rpc('submit_payroll', { id: s.id }) });
  // 往回走（0755）：草稿可以删；已送出的退回草稿、已入账的撤回入账都写原因
  const sheetText = (s: Sheet) => t('{0} {1} · {2}，合计 {3}。', { 0: ym(s.month), 1: maps.type.get(s.pay_type_id)?.name ?? '', 2: maps.card.get(s.card_id)?.name ?? '', 3: money(s.total) });
  const dropSheet = (s: Sheet): Act => ({ title: t('删除发放表'), label: t('删除'), hint: `${sheetText(s)}${t('表上的人和金额放回排布，可以改好再生成；这个月的工资表也可以撤回确认。')}`, fields: [], run: () => rpc('delete_payroll', { id: s.id }) });
  const returnSheet = (s: Sheet): Act => ({ title: t('退回草稿'), label: t('退回'), hint: sheetText(s), fields: [{ name: 'note', label: t('原因'), type: 'area' }], run: (v) => rpc('return_payroll', { id: s.id, note: v.note }) });
  const unpost = (s: Sheet): Act => ({ title: t('撤回入账'), label: t('撤回入账'), hint: `${sheetText(s)}${t('撤回后回到已提交，这笔钱从决算数里退出来；表上的人会收到更正。')}`, fields: [{ name: 'note', label: t('原因'), type: 'area' }], run: (v) => rpc('unpost_payroll', { id: s.id, note: v.note }) });
  const ready = data.people.length > 0 && data.types.length > 0;

  return (
    <>
      <div className="top"><h2>{t('人员经费')}</h2>
        {can(me, 'payroll.reassign') && data.staff.length > 0 && <button className="ghost" onClick={() => setAct(move)}>{t('变更经费卡')}</button>}
        {ready && <button onClick={() => setAct(plan)}>{t('排布')}</button>}</div>

      <section className="card">
        <h3>{t('人员 × 月份')}</h3>
        <p className="hint">{t('每格为当月发放额及列支的经费卡。红格表示发放日（当月 20 日）不在该经费卡有效期内，该笔款项无法发放，需变更经费卡。')}{t('点格子改当月的金额和经费卡；工资表排的、已列入发放表的在那边改。')}</p>
        {list.length === 0 ? <Empty>{ready ? t('暂无排布。点击右上角「排布」，将每人每月的发放额列支到经费卡。') : t('请先确认人员档案里有要排布的人，并在下方新增发放类型，再进行排布。')}</Empty> : (
          <div className="scroll" ref={(el) => { if (!el || seen0.current) return; seen0.current = true; setTimeout(() => { const c = el.querySelector<HTMLElement>(`thead th[data-m="${now}"]`), a = el.querySelector<HTMLElement>('thead th'); if (c && a) el.scrollLeft = Math.max(0, c.offsetLeft - a.offsetWidth - 120); }, 0); }}><table className="staff">
            <thead><tr><th>{t('人员')}</th>{months.map((m) => <th key={m} className="r" data-m={m}>{m.slice(2)}</th>)}</tr></thead>
            <tbody>{list.map((r) => (
              <tr key={`${r.person}|${r.type}`}><th scope="row">{maps.person.get(r.person) ?? '—'}<span className="sub2 blk">{maps.type.get(r.type)?.name ?? '—'}</span></th>
                {months.map((m) => { const c = r.cells.get(m) as (Staff & { salary_month?: string | null }) | undefined; const sh = c?.sheet_id ? maps.sheet.get(c.sheet_id) : undefined, nm = maps.person.get(r.person) ?? '—';
                  const lock = !!c && (!!c.sheet_id || !!c.salary_month);
                  const text = c ? <><b>{money(c.amount)}</b><span className="sub2 blk">{maps.card.get(c.card_id)?.card_no ?? '—'}{c.gap ? ` · ${c.gap}` : sh ? ` · ${sh.status === 'posted' ? t('已入账') : t('已列入发放表')}` : c.salary_month ? ` · ${t('工资表排的')}` : ''}</span></> : lock ? <span className="sub2">—</span> : '';
                  return <td key={m} className={`r ${c?.gap ? 'gap' : ''}`} data-m={m}><Cell right col={`staff-${m}`} name={`${nm} ${m}`} label={maps.type.get(r.type)?.name ?? t('发放')} text={text} empty="—" fields={lock ? undefined : () => cellFields(r, m)}
                    hint={c ? undefined : t('先带上了最近一个月的卡和金额，是建议，核对后再存。')} blank={!c} save={(v) => setStaff(r.person, r.type, m, v.to || m, v.card_id, v.amount).then(() => reload())} /></td>; })}</tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card">
        <h3>{t('检查')}</h3>
        <ul className="todo">
          <li><a href="#/staff"><Badge tone={gaps.length ? 'bad' : 'ok'}>{gaps.length ? t('{length} 个人月', { length: gaps.length }) : t('无')}</Badge>
            <span>{t('列支于已回收、已结题或未下达的经费卡')}{gaps.length ? t('，合计 {0}', { 0: money(gaps.reduce((s, g) => s + num(g.amount), 0)) }) : ''}</span><span /></a></li>
          <li><a href="#/staff"><Badge tone={unsheeted.length ? 'warn' : 'ok'}>{unsheeted.length ? t('{length} 笔', { length: unsheeted.length }) : t('无')}</Badge>
            <span>{tn('本月（{now}）的排布尚未列入发放表', { now })}{unsheeted.length ? t('，合计 {0}', { 0: money(unsheeted.reduce((s, g) => s + num(g.amount), 0)) }) : ''}</span><span /></a></li>
        </ul>
      </section>

      <section className="card">
        <h3>{t('发放表')}</h3>
        {can(me, 'payroll.run') && data.staff.length > 0 && <div className="tabs" style={{ marginBottom: 12 }}><button className="sm" aria-pressed="true" onClick={() => setAct(build)}>{t('生成发放表')}</button></div>}
        {sheets.length === 0 ? <Empty>{t('暂无发放表。由财务岗按月根据排布生成。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('月份')}</th><th>{t('发放类型')}</th><th>{t('经费卡')}</th><th className="r">{t('合计')}</th><th>{t('状态')}</th><th /></tr></thead>
            <tbody>{sheets.map((s) => (
              <tr key={s.id}><td>{ym(s.month)}</td><td>{maps.type.get(s.pay_type_id)?.name ?? '—'}</td>
                <td><a href={`#/card/${s.card_id}`}>{maps.card.get(s.card_id)?.name ?? '—'}</a></td><td className="r">{money(s.total)}</td>
                <td><Badge tone={SHEET[s.status][1]}>{SHEET[s.status][0]}</Badge>{s.posted_on && <span className="sub2"> {day(s.posted_on)}</span>}{s.note && <span className="sub2 blk">{s.note}</span>}</td>
                <td><div className="acts">{can(me, 'payroll.run') && s.status === 'draft' && <button className="sm ghost" onClick={() => setAct(submitSheet(s))}>{t('送出')}</button>}{can(me, 'payroll.run') && s.status !== 'posted' && <button className="sm ghost" onClick={() => setAct(post(s))}>{t('入账')}</button>}{can(me, 'payroll.run') && s.status === 'draft' && <button className="sm ghost" onClick={() => setAct(dropSheet(s))}>{t('删除')}</button>}{can(me, 'payroll.run') && s.status === 'submitted' && <button className="sm ghost" onClick={() => setAct(returnSheet(s))}>{t('退回草稿')}</button>}{can(me, 'payroll.run') && s.status === 'posted' && <button className="sm ghost" onClick={() => setAct(unpost(s))}>{t('撤回入账')}</button>}{can(me, 'payroll.run') && <button className="sm ghost" onClick={() => showPayout(s)}>{t('收款信息')}</button>}</div></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      {payout && <section className="card">
        <h3>{t('收款信息')} <span className="h3sub">{ym(payout.sheet.month)} {maps.type.get(payout.sheet.pay_type_id)?.name ?? ''} · {t('页面只显示后四位，每次查看和导出都留记录')}</span></h3>
        {payout.error ? <p className="msg bad">{payout.error}</p> : !payout.rows ? <Loading /> : (<>
          <div className="scroll"><table>
            <thead><tr><th>{t('姓名')}</th><th className="r">{t('金额')}</th><th>{t('身份证号')}</th><th>{t('开户银行')}</th><th>{t('银行卡号')}</th></tr></thead>
            <tbody>{payout.rows.map((r, i) => <tr key={i}><td>{r.name}</td><td className="r">{money(r.amount)}</td>
              {r.missing ? <td colSpan={3}><Badge tone="warn">{t('本人还没提交个人信息')}</Badge></td> : <><td>{r.identity}</td><td>{r.bank}</td><td>{r.bank_number}</td></>}</tr>)}</tbody>
          </table></div>
          <div className="acts"><button className="sm" onClick={() => exportPayout(payout.sheet).catch((e) => setPayout({ ...payout, error: (e as Error).message }))}>{t('导出发放表')}</button>
            <button className="sm ghost" onClick={() => setPayout(null)}>{t('收起')}</button></div>
        </>)}
      </section>}

      {can(me, 'payroll.run') && openChecks.length > 0 && <section className="card">
        <h3>{t('待核对')} <span className="h3sub">{t('入职办理完成、在岗与非编互改、学校身份变动后，核对是否要排布')}</span></h3>
        <div className="scroll"><table>
          <thead><tr><th>{t('姓名')}</th><th>{t('变动')}</th><th>{t('日期')}</th><th /></tr></thead>
          <tbody>{openChecks.map((c) => <tr key={c.id}><td>{c.person_name}</td><td>{c.detail ?? ''}</td><td>{day(c.since)}</td>
            <td><div className="acts"><button className="sm ghost" onClick={() => setAct(checkDone(c))}>{t('不需要')}</button></div></td></tr>)}</tbody>
        </table></div>
      </section>}

      <section className="card">
        <h3>{t('人员')} <span className="h3sub">{data.people.length} {t('人，取自人员档案')}</span></h3>
        {/* 人员经费只从已有人员档案中选人；新人和改名由人事在人员档案页办（#79） */}
        <p className="hint">{tn('排布时从人员档案中选人。名单里没有的新人，请人事先在「{0}」中登记；姓名有误的也在那里修改。', { 0: <a href="#/people">{t('人员档案')}</a> })}</p>
        <div className="tabs">{data.people.map((p) => <span key={p.id} className="sm tag">{p.name}</span>)}</div>
      </section>

      <section className="card">
        <h3>{t('发放类型')}</h3>
        <div className="tabs">
          {data.types.map((tv) => <button key={tv.id} className="sm" title={t('修改')} onClick={() => setAct(payType(tv))}>{tv.name}{tv.monthly_cap ? t(' · 每月上限 {0}', { 0: money(tv.monthly_cap) }) : ''}</button>)}
          <button className="sm" aria-pressed="true" onClick={() => setAct(payType())}>{t('新增发放类型')}</button>
        </div>
      </section>

      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </>
  );
}
