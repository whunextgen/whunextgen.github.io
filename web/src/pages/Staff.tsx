import { useMemo, useRef, useState, type ReactNode } from 'react';
import { guarded, saveEdit } from '../finedit';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { EditCell } from '../native/finance/cell';
import { useFinBar } from '../native/finance/kit';
import { type Act, ActHost, Acts, Button, Empty, Fold, Foot, Group, ListRow, Loading, Note, Status, TableBox, Tag, toneOf } from '../native/kit';
import { Pane, PlainTable } from '../native/pane';
import './tables.css';
import { rpc, useViews, type CardPick, type Me, type PayType, type Person, type Sheet, type Staff, type Subject } from '../api';
import { can, day, money, num, today, type Field } from '../base';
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
// 页名旁边的两个按钮放进工具栏
function Top({ actions, primary, on }: { actions?: ReactNode; primary?: ReactNode; on: unknown }) { useFinBar({ actions, primary }, [on]); return null; }
const Sub = ({ children }: { children: ReactNode }) => <span className="mt-1 block text-small text-muted-foreground">{children}</span>;

export function StaffPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ people: Person[]; types: PayType[]; staff: Staff[]; sheets: Sheet[]; cards: CardPick[]; subjects: Subject[]; checks: PayrollCheck[] }>({
    people: ['person'], types: ['pay_type'], staff: ['staff'], sheets: ['payroll_sheet'], cards: ['card_pick'], subjects: ['subject'], checks: ['payroll_check'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const mobile = useIsMobile(), [who1, setWho1] = useState('');   // 手机上点开了哪一个人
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

  const reassign = can(me, 'payroll.reassign') && data.staff.length > 0, run = can(me, 'payroll.run');
  // 一个人一个月的一格
  const cellOf = (r: (typeof list)[number], m: string) => {
    const c = r.cells.get(m) as (Staff & { salary_month?: string | null }) | undefined, sh = c?.sheet_id ? maps.sheet.get(c.sheet_id) : undefined, nm = maps.person.get(r.person) ?? '—';
    const lock = !!c && (!!c.sheet_id || !!c.salary_month);
    const text = c && <span className="block"><b className="font-semibold">{money(c.amount)}</b><Sub>{maps.card.get(c.card_id)?.card_no ?? '—'}{c.gap ? ` · ${c.gap}` : sh ? ` · ${sh.status === 'posted' ? t('已入账') : t('已列入发放表')}` : c.salary_month ? ` · ${t('工资表排的')}` : ''}</Sub></span>;
    return <EditCell right col={`staff-${m}`} name={`${nm} ${m}`} label={maps.type.get(r.type)?.name ?? t('发放')} text={text} empty="—" fields={lock ? undefined : () => cellFields(r, m)}
      hint={c ? undefined : t('先带上了最近一个月的卡和金额，是建议，核对后再存。')} blank={!c} save={(v) => setStaff(r.person, r.type, m, v.to || m, v.card_id, v.amount).then(() => reload())} />;
  };
  const sheetActs = (s: Sheet) => [
    run && s.status === 'draft' && { label: t('送出'), onClick: () => setAct(submitSheet(s)) }, run && s.status !== 'posted' && { label: t('入账'), onClick: () => setAct(post(s)) },
    run && s.status === 'draft' && { label: t('删除'), onClick: () => setAct(dropSheet(s)) }, run && s.status === 'submitted' && { label: t('退回草稿'), onClick: () => setAct(returnSheet(s)) },
    run && s.status === 'posted' && { label: t('撤回入账'), onClick: () => setAct(unpost(s)) }, run && { label: t('收款信息'), onClick: () => void showPayout(s) }];

  return (
    <>
      <Top on={data} actions={reassign && <Button kind="quiet" onClick={() => setAct(move)}>{t('变更经费卡')}</Button>} primary={ready && <Button main onClick={() => setAct(plan)}>{t('排布')}</Button>} />

      <Pane title={t('人员 × 月份')}>
        {list.length === 0 ? <Empty>{ready ? t('暂无排布。点击右上角「排布」，将每人每月的发放额列支到经费卡。') : t('请先确认人员档案里有要排布的人，并在下方新增发放类型，再进行排布。')}</Empty>
          : mobile ? <Group>{list.map((r) => { const k = `${r.person}|${r.type}`, c = r.cells.get(now); return <Fold key={k} title={maps.person.get(r.person) ?? '—'} sub={maps.type.get(r.type)?.name ?? '—'} value={c ? money(c.amount) : '—'} open={who1 === k} onToggle={() => setWho1(who1 === k ? '' : k)}>
              <dl className="border-t border-sep">{months.map((m) => <div key={m} className={cn('flex min-h-11 items-center gap-4 border-b border-sep px-4 py-2 text-sub last:border-b-0', r.cells.get(m)?.gap && 'bg-bad/10')}><dt className="w-20 shrink-0 text-muted-foreground tabular-nums">{m}</dt><dd className="min-w-0 flex-1 text-right">{cellOf(r, m)}</dd></div>)}</dl></Fold>; })}</Group>
            : <div ref={(el) => { if (!el || seen0.current) return; seen0.current = true; setTimeout(() => { const box = el.querySelector<HTMLElement>('[data-table-box]'), c = el.querySelector<HTMLElement>(`thead th[data-m="${now}"]`), a = el.querySelector<HTMLElement>('thead th'); if (box && c && a) box.scrollLeft = Math.max(0, c.offsetLeft - a.offsetWidth - 120); }, 0); }}>
              <TableBox tight scroll label={t('人员 × 月份')} table="staff">
                <thead><tr><th scope="col" className="sticky left-0 z-[1] bg-card">{t('人员')}</th>{months.map((m) => <th key={m} scope="col" className="r" data-m={m}>{m.slice(2)}</th>)}</tr></thead>
                <tbody>{list.map((r) => <tr key={`${r.person}|${r.type}`}><th scope="row" className="sticky left-0 z-[1] bg-card">{maps.person.get(r.person) ?? '—'}<Sub>{maps.type.get(r.type)?.name ?? '—'}</Sub></th>
                  {months.map((m) => <td key={m} className={cn('r', r.cells.get(m)?.gap && 'gap bg-bad/10')} data-m={m}>{cellOf(r, m)}</td>)}</tr>)}</tbody>
              </TableBox></div>}
        <Foot>{t('每格为当月发放额及列支的经费卡。红格表示发放日（当月 20 日）不在该经费卡有效期内，该笔款项无法发放，需变更经费卡。')}{t('点格子改当月的金额和经费卡；工资表排的、已列入发放表的在那边改。')}</Foot>
      </Pane>

      <Pane title={t('检查')}>
        <Group>
          <ListRow title={t('列支于已回收、已结题或未下达的经费卡')} sub={gaps.length ? t('合计 {0}', { 0: money(gaps.reduce((s, g) => s + num(g.amount), 0)) }) : undefined} value={<Status tone={gaps.length ? 'alert' : 'done'}>{gaps.length ? t('{length} 个人月', { length: gaps.length }) : t('无')}</Status>} />
          <ListRow title={t('本月（{now}）的排布尚未列入发放表', { now })} sub={unsheeted.length ? t('合计 {0}', { 0: money(unsheeted.reduce((s, g) => s + num(g.amount), 0)) }) : undefined} value={<Status tone={unsheeted.length ? 'wait' : 'done'}>{unsheeted.length ? t('{length} 笔', { length: unsheeted.length }) : t('无')}</Status>} />
        </Group>
      </Pane>

      <Pane title={t('发放表')} actions={run && data.staff.length > 0 && <Button onClick={() => setAct(build)}>{t('生成发放表')}</Button>}>
        {sheets.length === 0 ? <Empty>{t('暂无发放表。由财务岗按月根据排布生成。')}</Empty> : <PlainTable label={t('发放表')} rows={sheets} id={(s) => s.id} cols={[
          { label: t('发放类型'), cell: (s) => maps.type.get(s.pay_type_id)?.name ?? '—' }, { label: t('月份'), nw: true, cell: (s) => ym(s.month) },
          { label: t('经费卡'), cell: (s) => <a className="hover:text-brand hover:underline" href={`#/card/${s.card_id}`}>{maps.card.get(s.card_id)?.name ?? '—'}</a> }, { label: t('合计'), r: true, cell: (s) => money(s.total) },
          { label: t('状态'), cell: (s) => <><Status tone={toneOf(SHEET[s.status][1])}>{SHEET[s.status][0]}</Status>{s.posted_on && <Sub>{day(s.posted_on)}</Sub>}{s.note && <Sub>{s.note}</Sub>}</> },
          { label: '', act: true, cell: (s) => <Acts max={3} menu={t('更多')} items={sheetActs(s)} /> }]} />}
      </Pane>

      {payout && <Pane title={t('收款信息')} note={`${ym(payout.sheet.month)} ${maps.type.get(payout.sheet.pay_type_id)?.name ?? ''} · ${t('页面只显示后四位，每次查看和导出都留记录')}`} actions={<>
        {payout.rows && !payout.error && <Button kind="primary" onClick={() => void exportPayout(payout.sheet).catch((e) => setPayout({ ...payout, error: (e as Error).message }))}>{t('导出发放表')}</Button>}<Button onClick={() => setPayout(null)}>{t('收起')}</Button></>}>
        {payout.error ? <Note tone="bad">{payout.error}</Note> : !payout.rows ? <Loading /> : <PlainTable label={t('收款信息')} rows={payout.rows.map((r, i) => ({ ...r, i }))} id={(r) => String(r.i)} cols={[
          { label: t('姓名'), nw: true, cell: (r) => r.name }, { label: t('金额'), r: true, cell: (r) => money(r.amount) }, { label: t('身份证号'), nw: true, cell: (r) => (r.missing ? <Status tone="wait">{t('本人还没提交个人信息')}</Status> : r.identity) },
          { label: t('开户银行'), cell: (r) => (r.missing ? null : r.bank) }, { label: t('银行卡号'), nw: true, cell: (r) => (r.missing ? null : r.bank_number) }]} />}
      </Pane>}

      {run && openChecks.length > 0 && <Pane title={t('待核对')} note={t('入职办理完成、在岗与非编互改、学校身份变动后，核对是否要排布')}>
        <PlainTable label={t('待核对')} rows={openChecks} id={(c) => c.id} cols={[{ label: t('姓名'), nw: true, cell: (c) => c.person_name }, { label: t('变动'), cell: (c) => c.detail ?? '' }, { label: t('日期'), nw: true, cell: (c) => day(c.since) },
          { label: '', act: true, cell: (c) => <Button size="sm" onClick={() => setAct(checkDone(c))}>{t('不需要')}</Button> }]} />
      </Pane>}

      <Pane title={t('人员')} note={`${data.people.length} ${t('人，取自人员档案')}`}>
        {/* 人员经费只从已有人员档案中选人；新人和改名由人事在人员档案页办（#79） */}
        <div className="flex flex-wrap gap-2">{data.people.map((p) => <Tag key={p.id}>{p.name}</Tag>)}</div>
        <Foot>{tn('排布时从人员档案中选人。名单里没有的新人，请人事先在「{0}」中登记；姓名有误的也在那里修改。', { 0: <a className="text-brand hover:underline" href="#/people">{t('人员档案')}</a> })}</Foot>
      </Pane>

      <Pane title={t('发放类型')} actions={<Button onClick={() => setAct(payType())}>{t('新增发放类型')}</Button>}>
        {data.types.length > 0 && <Group>{data.types.map((x) => <ListRow key={x.id} title={x.name} sub={x.monthly_cap ? t('每月上限 {0}', { 0: money(x.monthly_cap) }) : undefined}><Button size="sm" onClick={() => setAct(payType(x))}>{t('修改')}</Button></ListRow>)}</Group>}
      </Pane>

      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </>
  );
}
