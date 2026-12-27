// 备用金能办的事（批准、驳回、撤回、核销）：备用金一栏和总览「等财务办」共用。规则同原来，由后台判断
import { rpc, type Me, type PettyCash, type Req } from '../../api';
import { can, day, money, num, today } from '../../ui';
import { t } from '../../i18n';
import type { FinAct } from '../finance/kit';

export const decide = (r: PettyCash, action: 'approve' | 'reject' | 'withdraw'): FinAct => ({
  label: { approve: t('批准'), reject: t('驳回'), withdraw: t('撤回') }[action], danger: action !== 'approve',
  title: t('{0}备用金：{requester_name}，{1}', { 0: { approve: t('批准'), reject: t('驳回'), withdraw: t('撤回') }[action], requester_name: r.requester_name, 1: money(r.amount) }), hint: r.purpose,
  fields: action === 'withdraw' ? [] : [{ name: 'note', label: action === 'reject' ? t('驳回原因') : t('意见（选填）'), required: action === 'reject' }],
  run: (v) => rpc('decide_petty_cash', { id: r.id, action, note: v.note || null }),
});
export function settle(r: PettyCash, reqs: Req[]): FinAct {
  const xs = reqs.filter((q) => q.budget_line_id === r.budget_line_id && ['committed', 'at_school', 'posted'].includes(q.status)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 60);
  return {
    label: t('核销'), title: t('核销备用金：{requester_name}，领用 {0}', { requester_name: r.requester_name, 0: money(r.amount) }),
    hint: [t('预算行：{0} {1}。填写凭票据实际支出的金额，未使用部分视为退回。实际支出须对应同一预算行上一笔已批准的支出申请（先在「支出申请」中登记），全额退回的无需选择。', { 0: r.project_code ?? '', 1: r.line_purpose ?? '' }),
      xs.length === 0 ? t('这一行还没有已批准的支出申请：有实际支出的，先请申请人在「申请」里登记。') : xs.length === 1 ? t('这一行只有这一笔支出申请，已先选好。') : ''].join(''),
    fields: [{ name: 'spent', label: t('实际支出（元）'), type: 'number', value: String(num(r.amount)) }, { name: 'settled_on', label: t('核销日'), type: 'date', value: today() },
      ...(xs.length ? [{ name: 'request_id', label: t('对应支出申请（实际支出大于 0 时必选）'), required: false, value: xs.length === 1 ? xs[0].id : '', options: xs.map((q): [string, string] => [q.id, `${day(q.created_at)} ${q.title} ${money(q.amount)}`]) }] : []),
      { name: 'note', label: t('说明（选填）'), required: false }],
    // 全额退回的不带支出申请
    run: (v) => rpc('settle_petty_cash', { id: r.id, spent: v.spent, settled_on: v.settled_on, note: v.note, request_id: num(v.spent) > 0 ? v.request_id || null : null }),
  };
}
export const pettyDo = (me: Me, x: PettyCash, reqs: Req[]): { main: FinAct; turns: FinAct[] } | undefined => (x.status === 'pending' && can(me, 'petty.approve') ? { main: decide(x, 'approve'), turns: [decide(x, 'reject')] }
  : x.status === 'approved' && can(me, 'petty.settle') ? { main: settle(x, reqs), turns: [] } : undefined);
