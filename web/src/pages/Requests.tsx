import { useState } from 'react';
import { rpc, subjectsOf, type CardPick, type Me, type Req, type ReqStatus, type Subject } from '../api';
import { can, reqBadge, day, money, num, today, type Field } from '../base';
import { ActHost, Bar, Button, Status, TableBox, toneOf } from '../native/kit';
import { t } from '../i18n';

export const PATHS = ['直采', '集采', '分散采购'];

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

// 一笔申请走到哪一步：申请 → 确认 → 提交学校 → 入账。已驳回、已释放的不画
const FLOW = [t('申请'), t('确认'), t('提交学校'), t('入账')];
function Flow({ status }: { status: ReqStatus }) {
  const at = ({ pending: 1, committed: 2, returned: 2, at_school: 3, posted: 4, released: -1, rejected: -1 } as Record<ReqStatus, number>)[status];
  if (at < 0) return null;
  const label = at >= FLOW.length ? t('四个环节均已完成') : t('已完成 {at} 个环节，当前等待{0}', { at, 0: FLOW[at] });
  return <span title={label} className="block py-2"><Bar value={at} max={FLOW.length} label={label} className="w-20" /></span>;
}

export function RequestTable({ me, rows, subjectName, cardName, userName, cards, subjects, projectName, lines, tagged, onChange }: {
  tagged?: Set<string>;
  me: Me; rows: Req[]; projectName?: Map<string, string>; lines?: [string, string][]; cards?: CardPick[]; subjects?: Subject[]; subjectName?: Map<string, string>; cardName?: Map<string, string>; userName?: Map<string, string>; onChange: () => void;
}) {
  const [act, setAct] = useState<Action | null>(null);
  return (
    <><TableBox>
        <thead><tr><th>{t('事项')}</th>{cardName && <th>{t('经费卡')}</th>}<th>{t('研究单元 · 预算行')}</th><th className="r">{t('金额')}</th><th>{t('预计入账')}</th><th>{t('状态')}</th><th /></tr></thead>
        <tbody>{rows.map((r) => {
          const targets = r.status === 'returned' && can(me, 'request.process') ? (cards ?? []).filter((c) => c.status === 'active' && c.id !== r.card_id)
            .flatMap((c) => subjectsOf(subjects ?? [], c)
              .map((s): [string, string] => [`${c.id}|${s.id}`, `${c.name} · ${s.name}`])) : [];
          const acts = actionsFor(me, r, targets, lines);
          return (
            <tr key={r.id}>
              <td className="wrap"><a href={`#/req/${r.id}`}>{r.title}</a>
                <div className="mt-1 text-small text-muted-foreground">{[r.code, r.requester_name ?? userName?.get(r.requested_by ?? ''), r.requested_by === me.id ? t('本人提交') : '',
                  r.path && `${r.path} ${r.stage}/${r.stages}`, r.split_group && t('分摊'), r.project_id && tagged?.has(r.project_id) && t('晨星'), r.emergency && t('紧急通道')].filter(Boolean).join(' · ')}</div>
                {r.status === 'rejected' && r.return_note && <div className="mt-1 text-small text-bad">{t('原因：')}{r.return_note}</div>}</td>
              {cardName && <td>{cardName.get(r.card_id ?? '') ?? (!r.card_id && r.fund_project_name ? t('还没有经费卡（{0}）', { 0: r.fund_project_name }) : '—')}</td>}
              <td className="wrap">{r.project_name ?? projectName?.get(r.project_id ?? '') ?? '—'}<div className="mt-1 text-small text-muted-foreground">{r.line_purpose ?? subjectName?.get(r.subject_id) ?? ''}</div></td>
              <td className="r">{money(r.amount)}{num(r.over_amount) > 0 && <div className="mt-1 text-small text-bad">{t('超预算')} {money(r.over_amount)}</div>}</td>
              <td>{r.status === 'posted' ? <>{day(r.posted_on)}<div className="mt-1 text-small text-muted-foreground">{t('已入账')}{r.voucher_no ? ` ${r.voucher_no}` : ''}</div></> : <span className="whitespace-nowrap">{day(r.eta_date)}</span>}</td>
              <td><Status className="whitespace-nowrap" tone={toneOf(reqBadge(r)[1])}>{reqBadge(r)[0]}</Status><Flow status={r.status} />
                {r.step && (r.confirmed_by_name || r.checked_by_name) && <div className="mt-1 text-small text-muted-foreground">{[r.confirmed_by_name && (r.self_confirmed ? t('负责人本人提交') : t('{confirmed_by_name} 已确认', { confirmed_by_name: r.confirmed_by_name })), r.checked_by_name && t('{checked_by_name} 已核对', { checked_by_name: r.checked_by_name })].filter(Boolean).join(' · ')}</div>}</td>
              <td><div className="flex flex-wrap gap-2 md:justify-end">{acts.map((a) => <Button key={a.label} size="sm" kind={a.danger ? 'danger' : 'normal'} onClick={() => setAct(a)}>{a.label}</Button>)}</div></td>
            </tr>
          );
        })}</tbody>
    </TableBox>
      {act && <ActHost act={act} onClose={() => setAct(null)} onDone={onChange} />}
    </>
  );
}
