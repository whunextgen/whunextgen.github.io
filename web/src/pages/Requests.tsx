import { useMemo, useState, type FormEvent } from 'react';
import { rpc, subjectsOf, type ProjectTag, useViews, type CardPick, type ExpenseType, type LinePick, type Me, type Project, type Req, type ReqStatus, type Subject, type User, type BudgetYear } from '../api';
import { STAGE_TEXT } from './Budget';
import { ActionDialog, Badge, Empty, Flow, Loading, can, REQ, reqBadge, day, money, num, today, type Field } from '../ui';
import { t, tn } from '../i18n';

// submit_line_request 的返回（0351）：被拦时不报错，说明原因和办理人
interface LineSubmit { ok: boolean; id?: string; ids?: string[]; split?: boolean; code?: string; label?: string; reason?: string; holders: { id: string; name: string }[]; task_ids?: string[] }

export const PATHS = ['直采', '集采', '分散采购'];
const OPEN: ReqStatus[] = ['pending', 'committed', 'at_school', 'returned'];

interface Action { label: string; title: string; hint?: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

// 每个状态下，当前角色能做什么。权限最终由数据库函数判定，这里只决定显示哪些按钮。
export function actionsFor(me: Me, r: Req, targets: [string, string][], lines: [string, string][] = []): Action[] {
  const what = t('{title}，{0}', { title: r.title, 0: money(r.amount) });
  const out: Action[] = [];
  const over = num(r.over_amount);
  if (r.status === 'pending' && r.can_confirm) {
    out.push({ label: t('确认'), title: t('确认支出申请'), hint: t('{what}。{0}', { what, 0: over > 0 ? t('该笔超出预算行 {0}，确认后提交中心负责人审批。', { 0: money(over) }) : t('确认后提交财务岗核对。') }), fields: [], run: () => rpc('confirm_request', { id: r.id, ok: true, note: null }) });
    out.push({ label: t('不同意'), title: t('不同意支出申请'), hint: what, danger: true, fields: [{ name: 'note', label: t('原因') }], run: (v) => rpc('confirm_request', { id: r.id, ok: false, note: v.note }) });
  }
  if (can(me, 'request.process') && r.status === 'pending' && r.step === 'check') {
    out.push({ label: t('核对通过'), title: t('支出申请核对通过'), hint: t('{what}。核对通过后占用额度，开始办理。', { what }), fields: [], run: () => rpc('check_request', { id: r.id, ok: true, note: null }) });
    out.push({ label: t('退回'), title: t('退回支出申请'), hint: t('{what}。退回后该笔申请终止，申请人可查看退回原因，修改后重新提交。', { what }), danger: true, fields: [{ name: 'note', label: t('退回原因') }], run: (v) => rpc('check_request', { id: r.id, ok: false, note: v.note }) });
  }
  if (can(me, 'request.approve') && r.status === 'pending') {
    if (!r.step) out.push({ label: t('批准'), title: t('批准支出申请'), hint: t('{what}。批准后计入承诺。', { what }), fields: [], run: () => rpc('approve_request', { id: r.id }) });
    if (r.step === 'director') out.push({ label: t('批准'), title: over > 0 ? t('批准超预算支出申请') : t('批准支出申请'),
      hint: t('{what}。{0}批准后提交财务岗核对。', { what, 0: over > 0 ? t('该笔超出预算行 {0}，批准后该预算行核定数相应调增，各研究单元核定数合计不得超过年度总预算。', { 0: money(over) }) : '' }), fields: [], run: () => rpc('approve_request', { id: r.id }) });
    out.push({ label: t('驳回'), title: t('驳回支出申请'), hint: what, danger: true, fields: [{ name: 'note', label: t('驳回原因') }],
      run: (v) => rpc('reject_request', { id: r.id, note: v.note }) });
  }
  if (can(me, 'request.process') && r.status === 'committed')
    out.push({ label: t('提交学校'), title: t('单据已提交学校'), hint: what, fields: [{ name: 'reimb_no', label: t('学校报销单号（选填）'), required: false }],
      run: (v) => rpc('send_to_school', { id: r.id, reimb_no: v.reimb_no || null }) });
  if (can(me, 'ledger.post', 'request.process') && r.status === 'at_school') {
    out.push({ label: t('入账'), title: t('回写学校入账'), hint: t('{what}。决算数以学校正式入账为准。', { what }),
      fields: [{ name: 'posted_on', label: t('入账日期'), type: 'date', value: today() }, { name: 'amount', label: t('入账金额'), type: 'number', value: String(num(r.amount)) },
        { name: 'voucher_no', label: t('凭证号（选填）'), required: false }],
      run: (v) => rpc('post_voucher', { id: r.id, ...v }) });
    out.push({ label: t('退回'), title: t('学校退回单据'), hint: t('{what}。退回原因记在这笔申请上，申请人会收到通知；这类支出以后能不能报，由财务岗在「采购与报销要求」里另行答复。', { what }), danger: true,
      fields: [{ name: 'reason', label: t('退回原因') }], run: (v) => rpc('school_return', { id: r.id, reason: v.reason }) });
  }
  if (can(me, 'request.process') && r.status === 'committed' && r.path && r.stage != null && r.stages != null && r.stage < r.stages) {
    out.push({ label: t('推进采购'), title: t('采购进入下一阶段'), hint: t('{what}。{path}，当前为第 {stage} 阶段，共 {stages} 阶段；最后一个阶段为验收贴码，完成后方可提交学校。', { what, path: r.path, stage: r.stage, stages: r.stages }),
      fields: [], run: () => rpc('procurement_advance', { id: r.id }) });
    out.push({ label: t('废标/流标'), title: t('记录废标或流标'), hint: t('{what}。采购退回挂网阶段，预计入账日顺延。', { what }), danger: true,
      fields: [{ name: 'kind', label: t('类型'), options: [['废标', t('废标')], ['流标', t('流标')]] }, { name: 'reason', label: t('原因') },
        { name: 'delay_days', label: t('预计入账顺延天数'), type: 'number', value: '30' }],
      run: (v) => rpc('procurement_fail', { id: r.id, kind: v.kind, reason: v.reason, delay_days: Math.round(Number(v.delay_days)) }) });
  }
  if (can(me, 'request.process') && r.status === 'returned' && targets.length > 0)
    out.push({ label: t('变更经费卡'), title: t('变更经费卡'), hint: t('{what}。目标经费卡须允许该类支出、可用额度充足，且预计入账日不晚于其单据截止日。', { what }),
      fields: [{ name: 'target', label: t('目标经费卡和科目'), options: targets }],
      run: (v) => { const [card_id, subject_id] = v.target.split('|'); return rpc('move_request', { id: r.id, card_id, subject_id }); } });
  if (can(me, 'request.adjust') && (r.status === 'committed' || r.status === 'returned'))
    out.push({ label: t('释放'), title: t('释放承诺'), hint: t('{what}。释放后额度恢复为可用，该笔申请作废。', { what }), danger: true, fields: [],
      run: () => rpc('release_request', { id: r.id }) });
  if (can(me, 'request.adjust') && can(me, 'ledger.post') && !r.budget_line_id && lines.length > 0 && r.status !== 'rejected' && r.status !== 'released')
    out.push({ label: t('关联预算行'), title: t('将支出关联至预算行'), hint: t('{what}。下达前按经费卡提交的支出，关联后计入对应研究单元的预算执行。关联后该预算行不得超过核定数。', { what }),
      fields: [{ name: 'line', label: t('研究单元 · 预算行'), options: lines }], run: (v) => rpc('set_request_line', { id: r.id, line_id: v.line }) });
  return out;
}

export function RequestTable({ me, rows, subjectName, cardName, userName, cards, subjects, projectName, lines, tagged, onChange }: {
  tagged?: Set<string>;
  me: Me; rows: Req[]; projectName?: Map<string, string>; lines?: [string, string][]; cards?: CardPick[]; subjects?: Subject[]; subjectName?: Map<string, string>; cardName?: Map<string, string>; userName?: Map<string, string>; onChange: () => void;
}) {
  const [act, setAct] = useState<Action | null>(null);
  return (
    <div className="scroll">
      <table>
        <thead><tr><th>{t('事项')}</th>{cardName && <th>{t('经费卡')}</th>}<th>{t('研究单元 · 预算行')}</th><th className="r">{t('金额')}</th><th>{t('预计入账')}</th><th>{t('状态')}</th><th /></tr></thead>
        <tbody>{rows.map((r) => {
          const targets = r.status === 'returned' && can(me, 'request.process') ? (cards ?? []).filter((c) => c.status === 'active' && c.id !== r.card_id)
            .flatMap((c) => subjectsOf(subjects ?? [], c)
              .map((s): [string, string] => [`${c.id}|${s.id}`, `${c.name} · ${s.name}`])) : [];
          const acts = actionsFor(me, r, targets, lines);
          return (
            <tr key={r.id}>
              <td className="wrap"><a href={`#/req/${r.id}`}>{r.title}</a>
                <div className="sub2">{[r.code, r.requester_name ?? userName?.get(r.requested_by ?? ''), r.requested_by === me.id ? t('本人提交') : '',
                  r.path && `${r.path} ${r.stage}/${r.stages}`, r.split_group && t('分摊'), r.project_id && tagged?.has(r.project_id) && t('晨星'), r.emergency && t('紧急通道')].filter(Boolean).join(' · ')}</div>
                {r.status === 'rejected' && r.return_note && <div className="sub2 neg">{t('原因：')}{r.return_note}</div>}</td>
              {cardName && <td>{cardName.get(r.card_id ?? '') ?? (!r.card_id && r.fund_project_name ? t('还没有经费卡（{0}）', { 0: r.fund_project_name }) : '—')}</td>}
              <td className="wrap">{r.project_name ?? projectName?.get(r.project_id ?? '') ?? '—'}<div className="sub2">{r.line_purpose ?? subjectName?.get(r.subject_id) ?? ''}</div></td>
              <td className="r">{money(r.amount)}{num(r.over_amount) > 0 && <div className="sub2 neg">{t('超预算')} {money(r.over_amount)}</div>}</td>
              <td>{r.status === 'posted' ? <>{day(r.posted_on)}<div className="sub2">{t('已入账')}{r.voucher_no ? ` ${r.voucher_no}` : ''}</div></> : day(r.eta_date)}</td>
              <td><Badge tone={reqBadge(r)[1]}>{reqBadge(r)[0]}</Badge><Flow status={r.status} />
                {r.step && (r.confirmed_by_name || r.checked_by_name) && <div className="sub2">{[r.confirmed_by_name && (r.self_confirmed ? t('负责人本人提交') : t('{confirmed_by_name} 已确认', { confirmed_by_name: r.confirmed_by_name })), r.checked_by_name && t('{checked_by_name} 已核对', { checked_by_name: r.checked_by_name })].filter(Boolean).join(' · ')}</div>}</td>
              <td><div className="acts">{acts.map((a) => <button key={a.label} className={`sm ghost ${a.danger ? 'danger' : ''}`} onClick={() => setAct(a)}>{a.label}</button>)}</div></td>
            </tr>
          );
        })}</tbody>
      </table>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
        onSubmit={async (v) => { await act.run(v); onChange(); }} onClose={() => setAct(null)} />}
    </div>
  );
}

interface Part { card_id: string; subject_id: string; amount: string }
const blank = (): Part => ({ card_id: '', subject_id: '', amount: '' });

const SYSTEM_TYPES = new Set(['在途补登', '学校明细账', '旧门户导入']);
function NewRequest({ cards, subjects, types, picks, units, canCard, onDone }: { cards: CardPick[]; subjects: Subject[]; types: ExpenseType[]; picks: LinePick[]; units: Project[]; canCard: boolean; onDone: (msg: string) => void }) {
  const usable = cards.filter((c) => c.status === 'active');
  const [v, setV] = useState({ card_id: '', subject_id: '', expense_type_id: '', title: '', amount: '', eta_date: '', path: '', emergency: false });
  const [split, setSplit] = useState(false);
  // 年度预算下达之后按研究单元提交：只选研究单元和预算行，经费卡由系统在这一行下达到的卡里挑
  const [byLine, setByLine] = useState(picks.length > 0);
  const [line, setLine] = useState({ project: '', id: '' });
  // 设备行（0313）：支出申请要选资源计划里的一项
  const [item, setItem] = useState('');
  const pickedLine = picks.find((x) => x.id === line.id);
  // 支出申请记两头（0302）：钱从课题哪条预算行出（必填），哪个研究单元在用（选填；不指定即课题自身的开销，由课题负责人确认）
  const [unit, setUnit] = useState('');
  const myUnits = units.filter((u) => u.parent_id === line.project);
  const projects = [...new Map(picks.map((x) => [x.project_id, x])).values()].sort((a, b) => a.project_code.localeCompare(b.project_code));
  const [parts, setParts] = useState<Part[]>([blank(), blank()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [block, setBlock] = useState<LineSubmit | null>(null);
  const card = usable.find((c) => c.id === v.card_id);
  const subsOf = (cardId: string) => { const c = usable.find((x) => x.id === cardId); return subjectsOf(subjects, c); };
  // 系统内部用的类型不给申请人选：在途补登、学校明细账、旧门户导入由财务岗在各自的页面上记
  const choosable = types.filter((tv) => !SYSTEM_TYPES.has(tv.name) && (canCard || !tv.finance_only));   // 仅财务岗办理的类型不给课题看
  const type = types.find((tv) => tv.id === v.expense_type_id);
  // 仅财务岗办理的支出类型（如 API 充值）：中心统一充值，课题不提交；使用接口额度走资源申领，计入课题预算、不动经费卡
  const financeOnly = !!type?.finance_only;
  const blocked = financeOnly && !canCard;
  const held = byLine && !!pickedLine?.hold_note;   // 学校驳回后待重放的行暂停提新支出（0641）
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch });
  const setPart = (i: number, patch: Partial<Part>) => setParts(parts.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const total = parts.reduce((s, p) => s + num(p.amount), 0);
  // 预计入账日不能晚于所涉及的卡里最早的单据截止日
  const cutoff = (split ? parts.map((p) => usable.find((c) => c.id === p.card_id)) : [card]).filter(Boolean).map((c) => day(c!.cutoff_date)).sort()[0];
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(''); setBlock(null);
    const path = v.path || type?.required_path || null;
    try {
      if (byLine) {
        const res = (await rpc('submit_line_request', { line_id: line.id, expense_type_id: v.expense_type_id, title: v.title, amount: v.amount, eta_date: v.eta_date, emergency: v.emergency, path, unit_id: unit || null, item_id: pickedLine?.asset ? item || null : null })) as LineSubmit | null;
        if (res && res.ok === false) { setBlock(res); setBusy(false); return; }
        onDone(t('已提交：{title}，{0}，计入「{1}」预算。先由{2}确认，再由财务岗核对；超出预算行的另由中心负责人审批。当前环节可在下方列表查看。', { title: v.title, 0: money(v.amount), 1: picks.find((x) => x.id === line.id)?.project_name ?? '', 2: unit ? t('研究单元负责人') : t('课题负责人') })
          + (res?.split ? t('这一行的预算分放在几张经费卡上，已按卡拆成 {0} 笔。', { 0: res.ids?.length ?? 2 }) : ''));
      } else if (split) {
        await rpc('submit_split', { expense_type_id: v.expense_type_id, title: v.title, eta_date: v.eta_date, path,
          parts: parts.map((p) => ({ card_id: p.card_id, subject_id: p.subject_id, amount: Math.round(num(p.amount) * 100) / 100 })) });
        onDone(t('已提交：{title}，分摊 {length} 项，合计 {0}。后续逐笔确认、核对。', { title: v.title, length: parts.length, 0: money(total) }));
      } else {
        await rpc('submit_request', { ...v, path });
        onDone(t('已提交：{title}，{0}。待研究单元负责人确认、财务岗核对。', { title: v.title, 0: money(v.amount) }));
      }
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <form className="card" onSubmit={submit}>
      <h3>{t('提交支出申请')}</h3>
      <p className="hint">{byLine ? t('先申请、后支出。钱都从课题的预算行出：选课题和预算行（必填），再选哪个研究单元在用（选填；不选就是课题自身的开销），经费来源由财务岗安排。仅可在本人所在名单的课题或研究单元内提交。选了研究单元的先由研究单元负责人确认，没选的先由课题负责人确认，再由财务岗核对；超出该预算行的不拦截，标明超出金额，另由中心负责人审批。')
        : t('先申请、后支出。提交时按可报销规则、可用额度、单据截止日和采购路径检查，不符合的将说明原因。')}</p>
      {picks.length > 0 && canCard && <div className="tabs" style={{ marginBottom: 12 }}>
        <button type="button" className="sm" aria-pressed={byLine} onClick={() => { setByLine(true); setSplit(false); }}>{t('按课题预算')}</button>
        <button type="button" className="sm" aria-pressed={!byLine} onClick={() => setByLine(false)}>{t('未列入年度预算，按经费卡')}</button></div>}
      <div className="grid">
        {byLine && <>
          <label className="field"><span>{t('课题')}</span>
            <select required value={line.project} onChange={(e) => { setLine({ project: e.target.value, id: '' }); setUnit(''); }}>
              <option value="">{t('请选择')}</option>{projects.map((x) => <option key={x.project_id} value={x.project_id}>{x.project_code} {x.project_name}</option>)}
            </select></label>
          <label className="field"><span>{t('预算行')}</span>
            <select required value={line.id} disabled={!line.project} onChange={(e) => { setLine({ ...line, id: e.target.value }); setItem(''); }}>
              <option value="">{line.project ? t('请选择') : t('请先选择课题')}</option>{picks.filter((x) => x.project_id === line.project).map((x) => <option key={x.id} value={x.id}>{x.category_name} · {x.purpose}{x.remaining != null ? t('（剩余 {0}）', { 0: money(x.remaining) }) : ''}{x.hold_note ? t('（暂停）') : ''}</option>)}
            </select>{pickedLine && (pickedLine.block || pickedLine.issued_at) && <span className="sub2" data-block={pickedLine.block ? '1' : undefined}>{[pickedLine.issued_at && t('{0} 核算完成', { 0: day(pickedLine.issued_at) }), pickedLine.block].filter(Boolean).join(t('；'))}</span>}</label>
          {pickedLine?.asset && <label className="field"><span>{t('资源计划里的哪一项')}</span>
            <select required value={item} onChange={(e) => setItem(e.target.value)}>
              <option value="">{(pickedLine.items ?? []).length > 0 ? t('请选择') : t('资源计划还没有填，请课题负责人先在课题页填上')}</option>
              {(pickedLine.items ?? []).map((i) => <option key={i.id} value={i.id}>{i.name}{i.spec ? `（${i.spec}）` : ''} × {num(i.qty)}{i.received ? t('（已到货）') : ''}</option>)}
            </select></label>}
          {myUnits.length > 0 && <label className="field"><span>{t('在用的研究单元（选填）')}</span>
            <select value={unit} onChange={(e) => setUnit(e.target.value)}>
              <option value="">{t('不指定（课题自身的开销）')}</option>{myUnits.map((u) => <option key={u.id} value={u.id}>{u.code} {u.name}</option>)}
            </select></label>}
        </>}
        {!byLine && !split && <>
          <label className="field"><span>{t('经费卡')}</span>
            <select required value={v.card_id} onChange={(e) => set({ card_id: e.target.value, subject_id: '' })}>
              <option value="">{t('请选择')}</option>{usable.map((c) => <option key={c.id} value={c.id}>{c.name}{t('（截止 {0}）', { 0: day(c.cutoff_date) })}</option>)}
            </select></label>
          <label className="field"><span>{t('科目')}</span>
            <select required value={v.subject_id} onChange={(e) => set({ subject_id: e.target.value })} disabled={!card}>
              <option value="">{card ? t('请选择') : t('请先选择经费卡')}</option>{subsOf(v.card_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
        </>}
        <label className="field"><span>{t('支出类型')}</span>
          <select required value={v.expense_type_id} onChange={(e) => set({ expense_type_id: e.target.value })}>
            <option value="">{t('请选择')}</option>{choosable.map((tv) => <option key={tv.id} value={tv.id}>{tv.name}</option>)}
          </select>{choosable.length === 0 && <span className="sub2">{t('财务岗还没有登记支出类型（如 API 充值、国内差旅），请联系财务岗在「采购与报销要求」中登记。')}</span>}</label>
        {financeOnly && <div className={`msg ${blocked ? 'warn' : ''}`} role="status" style={{ gridColumn: '1 / -1', margin: 0 }}>{blocked
          ? <>{tn('「{name}」由财务岗统一办理：中心的接口账户由财务岗充值，课题不提交这类支出。使用接口额度请到「资源申领」点「申请接口额度」，计入课题预算、不动经费卡。', { name: type!.name })} <a href="#/resource">{t('去资源申领')}</a></>
          : <>{tn('「{name}」仅由财务岗办理：从经费卡付款，到账后在资源页把这笔充值入库为额度。', { name: type!.name })}</>}</div>}
        <label className="field"><span>{t('事项')}</span><input required maxLength={200} value={v.title} onChange={(e) => set({ title: e.target.value })} /></label>
        {!split && <label className="field"><span>{t('金额（元）')}</span><input required type="number" min="0.01" step="0.01" value={v.amount} onChange={(e) => set({ amount: e.target.value })} /></label>}
        <label className="field"><span>{t('预计学校入账日')}</span><input required type="date" min={today()} max={byLine ? undefined : cutoff}
          value={v.eta_date} onChange={(e) => set({ eta_date: e.target.value })} /></label>
        <label className="field"><span>{t('采购路径')}</span>
          <select value={type?.required_path ?? v.path} disabled={!!type?.required_path} onChange={(e) => set({ path: e.target.value })}>
            <option value="">{t('不涉及采购')}</option>{PATHS.map((p) => <option key={p} value={p}>{t(p)}</option>)}
          </select></label>
        {!byLine && <label className="field check"><input type="checkbox" checked={split} onChange={(e) => { setSplit(e.target.checked); if (e.target.checked) set({ emergency: false }); }} /><span>{t('一笔支出分摊至多张经费卡或多个科目')}</span></label>}
        {!split && <label className="field check"><input type="checkbox" checked={v.emergency} onChange={(e) => set({ emergency: e.target.checked })} /><span>{t('使用紧急通道（事后补批，设单笔和全年上限）')}</span></label>}
      </div>
      {split && !byLine && (
        <div className="change parts" style={{ border: 0, padding: 0, margin: '6px 0 0' }}>
          <p className="hint">{t('各分摊项分别按对应经费卡的规则和可用额度检查，任一项不通过则整笔不予提交。涉及采购的，各项共用一条采购，直采 5 万上限按合计金额计算。')}</p>
          <div className="scroll"><table>
            <thead><tr><th>{t('经费卡')}</th><th>{t('科目')}</th><th className="r">{t('金额（元）')}</th><th /></tr></thead>
            <tbody>{parts.map((p, i) => (
              <tr key={i}>
                <td><select required aria-label={t('第 {0} 项经费卡', { 0: i + 1 })} value={p.card_id} onChange={(e) => setPart(i, { card_id: e.target.value, subject_id: '' })}>
                  <option value="">{t('请选择')}</option>{usable.map((c) => <option key={c.id} value={c.id}>{c.name}{t('（截止 {0}）', { 0: day(c.cutoff_date) })}</option>)}</select></td>
                <td><select required aria-label={t('第 {0} 项科目', { 0: i + 1 })} value={p.subject_id} disabled={!p.card_id} onChange={(e) => setPart(i, { subject_id: e.target.value })}>
                  <option value="">{p.card_id ? t('请选择') : t('请先选择经费卡')}</option>{subsOf(p.card_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></td>
                <td className="r"><input required type="number" min="0.01" step="0.01" aria-label={t('第 {0} 项金额', { 0: i + 1 })} value={p.amount} onChange={(e) => setPart(i, { amount: e.target.value })} /></td>
                <td><div className="acts">{parts.length > 2 && <button type="button" className="sm ghost danger" onClick={() => setParts(parts.filter((_, j) => j !== i))}>{t('移除')}</button>}</div></td>
              </tr>))}
              <tr className="sum"><td colSpan={2}>{t('合计')}</td><td className="r">{money(total)}</td><td /></tr></tbody>
          </table></div>
          {parts.length < 6 && <div className="actions" style={{ justifyContent: 'flex-start' }}><button type="button" className="sm ghost" onClick={() => setParts([...parts, blank()])}>{t('新增分摊项')}</button></div>}
        </div>
      )}
      {error && <div className="msg bad" role="alert">{error}</div>}
      {block && <div className="msg warn" role="alert" data-block-code={block.code}>
        <b>{t('没有提交：{0}', { 0: block.label })}</b> {block.reason}
        {block.holders.length > 0 && <div className="sub2">{(block.task_ids ?? []).length > 0
          ? t('已转给 {0} 办理（建了任务）。办好后再提交。', { 0: block.holders.map((h) => h.name).join(t('、')) })
          : t('办理人：{0}', { 0: block.holders.map((h) => h.name).join(t('、')) })}</div>}</div>}
      <div className="actions"><button type="submit" disabled={busy || blocked || held} title={blocked ? t('这类支出由财务岗统一办理；使用接口额度请到资源申领') : held ? t('这一行暂停提新支出：学校驳回，等财务岗重放') : undefined}>{busy ? t('提交中…') : t('提交申请')}</button></div>
    </form>
  );
}

// 没有可选的预算行时说明原因：当年没有已下达的年度预算，或本人不在已下达预算的研究单元名单里
function noLineReason(years: BudgetYear[]) {
  const now = Number(today().slice(0, 4));
  if (years.some((y) => y.year === now && y.stage === 'issued')) return t('本人当前不在任何已下达预算的课题或研究单元的成员名单内，无法提交支出申请。请课题负责人或研究单元负责人在「研究目录」里对应的课题页、研究单元页把本人加入名单；加入后即可选择预算行。');
  const next = [...years].sort((a, b) => a.year - b.year).find((y) => y.year >= now && y.stage !== 'closed');
  return t('本人所在的课题还没有已下达的年度预算，或本人不在已下达课题的研究单元成员名单内，暂不能按课题预算提交支出申请。{0}课题的额度在下达之前只是核定数。急需支出的，请联系财务岗。', { 0: next ? t('{year} 年度预算目前为「{0}」，按课题下达：课题负责人提交预算明细，财务岗审核通过即下达，之后就能提交；', { year: next.year, 0: STAGE_TEXT[next.stage] }) : '' });
}

export function Requests({ me, start = '' }: { me: Me; start?: string }) {
  const staff = can(me, 'read.finance'), adds = staff || can(me, 'request.process');
  const { data, error, reload } = useViews<{ reqs: Req[]; cards: CardPick[]; subjects: Subject[]; types: ExpenseType[]; users: User[]; tags: ProjectTag[]; picks: LinePick[]; projects: Project[]; years: BudgetYear[] }>({
    reqs: ['request'], cards: ['card_pick'], subjects: ['subject'], types: ['expense_type'], users: ['users'], tags: ['project_tag'], picks: ['line_pick'], projects: ['project'], years: ['budget_year'],
  });
  const [tab, setTab] = useState<'open' | 'mine' | 'self' | ReqStatus>(start in REQ || start === 'mine' ? (start as ReqStatus) : 'open');
  const [adding, setAdding] = useState(start === 'new');
  const [done, setDone] = useState('');
  const [reg, setReg] = useState(false);
  const maps = useMemo(() => ({
    card: new Map((data?.cards ?? []).map((c) => [c.id, c.name])),
    subject: new Map((data?.subjects ?? []).map((s) => [s.id, s.name])),
    user: new Map((data?.users ?? []).map((u) => [u.id, u.name])),
    project: new Map((data?.projects ?? []).map((p) => [p.id, p.name])),
    lines: (data?.picks ?? []).map((x): [string, string] => [x.id, `${x.project_name} · ${x.category_name} · ${x.purpose}`]),
  }), [data]);
  if (!data) return <Loading error={error} />;
  const count = (s: ReqStatus) => data.reqs.filter((r) => r.status === s).length;
  // 轮到我：等我确认的、等我批的、等我核对的
  const myTurn = (r: Req) => r.status === 'pending' && (r.can_confirm || (can(me, 'request.approve') && (!r.step || r.step === 'director')) || (can(me, 'request.process') && r.step === 'check'));
  const selfDone = (r: Req) => !!r.self_confirmed;
  const rows = data.reqs.filter((r) => (tab === 'open' ? OPEN.includes(r.status) : tab === 'mine' ? myTurn(r) : tab === 'self' ? selfDone(r) : r.status === tab))
    .sort((a, b) => (b.posted_on ?? b.created_at).localeCompare(a.posted_on ?? a.created_at));
  const total = rows.reduce((s, r) => s + num(r.amount), 0);
  const tabs: ['open' | 'mine' | 'self' | ReqStatus, string][] = [['open', t('进行中 {0}', { 0: OPEN.reduce((s, x) => s + count(x), 0) })],
    ...(data.reqs.some(myTurn) || tab === 'mine' ? [['mine', t('待我处理 {length}', { length: data.reqs.filter(myTurn).length })] as ['mine', string]] : []),
    ...(staff ? [['self', t('负责人本人提交 {length}', { length: data.reqs.filter(selfDone).length })] as ['self', string]] : []),
    ...(['pending', 'committed', 'at_school', 'returned', 'posted', 'rejected', 'released'] as ReqStatus[]).map((s) => [s, `${REQ[s][0]} ${count(s)}`] as [ReqStatus, string])];

  return (
    <>
      <div className="top"><h2>{t('支出申请')}</h2>
        <div className="acts">
          {can(me, 'request.process', 'ledger.post') && <button className="ghost" onClick={() => { setReg(true); setDone(''); }}>{t('补登在途支出')}</button>}
          <button onClick={() => { setAdding(!adding); setDone(''); }} className={adding ? 'ghost' : ''}>{adding ? t('收起') : t('提交支出申请')}</button></div></div>
      {reg && <ActionDialog title={t('补登在途支出')} submitLabel={t('补登')}
        hint={t('用于登记已经发生、学校尚未入账的支出。补登后计入该经费卡的在途金额；导入学校明细账时按金额对应，自动转为已入账。此后的支出仍须先提交支出申请。')}
        fields={[
          { name: 'card_id', label: t('经费卡'), options: data.cards.filter((c) => c.status === 'active').map((c): [string, string] => [c.id, c.name]) },
          { name: 'title', label: t('事项') },
          { name: 'amount', label: t('金额（元）'), type: 'number' },
          { name: 'spent_on', label: t('发生日期'), type: 'date', value: today() },
          { name: 'state', label: t('当前状态'), value: 'at_school', options: [['at_school', t('已提交学校，尚未入账')], ['committed', t('已批准，尚未提交学校')]] },
          { name: 'user_id', label: t('申请人（不选则记为本人）'), required: false, options: data.users.filter((u) => u.active).map((u): [string, string] => [u.id, u.name]) },
          { name: 'note', label: t('说明（选填）'), required: false },
        ]}
        onSubmit={async (v) => { await rpc('register_inflight', { card_id: v.card_id, title: v.title, amount: v.amount, spent_on: v.spent_on, state: v.state, subject_id: null, user_id: v.user_id || null, note: v.note || null });
          setDone(t('已补登：{title}，{0}，计入在途金额。', { title: v.title, 0: money(v.amount) })); setTab('open'); reload(); }}
        onClose={() => setReg(false)} />}
      {done && <div className="msg ok" role="status">{done}</div>}
      {adding && (data.picks.length === 0 && !adds
        ? <section className="card"><h3>{t('提交支出申请')}</h3><Empty>{noLineReason(data.years)}</Empty></section>
        : <NewRequest cards={data.cards} subjects={data.subjects} types={data.types} picks={data.picks} canCard={staff}
          units={data.projects.filter((p) => p.layer === 'paper' && p.active && (p.member || p.mine) && !data.tags.some((tv) => tv.id === p.id && tv.proposed))}
            onDone={(msg) => { setAdding(false); setDone(msg); setTab('open'); reload(); }} />)}
      <section className="card">
        <h3>{staff ? t('全部申请') : data.projects.some((p) => p.mine) ? t('我的申请及负责研究单元的申请') : t('我的申请')}</h3>
        <p className="hint">{t('每笔申请分四个环节：申请、确认、提交学校、入账。状态下方四格表示当前环节，金色为所在环节。确认环节分为研究单元负责人确认、财务岗核对两步；超出预算行的，中间增加中心负责人审批。')}{staff && t('负责人本人提交的申请无他人确认，单独列出备查。')}</p>
        <div className="tabs" style={{ marginBottom: 12 }}>
          {tabs.map(([k, label]) => <button key={k} className="sm" aria-pressed={tab === k} onClick={() => setTab(k)}>{label}</button>)}
        </div>
        {rows.length === 0 ? <Empty>{tab === 'open' ? t('暂无进行中的申请。') : tab === 'mine' ? t('暂无待办申请。') : t('该状态下暂无申请。')}</Empty> : (
          <>
            <RequestTable me={me} rows={rows} tagged={new Set(data.tags.filter((tv) => tv.morningstar).map((tv) => tv.id))} cards={data.cards} subjects={data.subjects} cardName={staff ? maps.card : undefined} subjectName={maps.subject} userName={maps.user} projectName={maps.project} lines={maps.lines} onChange={reload} />
            <p className="sub2">{rows.length} {t('笔，合计')} {money(total)}</p>
          </>
        )}
      </section>
    </>
  );
}
