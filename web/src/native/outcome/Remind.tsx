// 不能通过的投稿申请：私信提醒申请人，不退回。「决定」页、申请页和投稿池共用
import { queryClient, rpc, useViews } from '../../api';
import { day } from '../../base';
import { t } from '../../i18n';
import { bjAt } from '../../mainTask';
import { type Act, Button, notify } from '../kit';
import { type ArrReg, issueText } from './arrText';

/** 要发的话由数据库写好（和页面上列的是同一份）；no 是发不了的原因；at 是最近一次提醒 */
export interface Remind { reg_id: string; text: string | null; no: string | null; to_name: string | null; at: string | null; by_name: string | null }
const NONE: Remind[] = [];
export const useReminds = () => useViews<{ m: Remind[] }>({ m: ['arr_remind'] }).data?.m ?? NONE;
export const blocked = (r?: ArrReg) => !!r && r.status === 'pending' && r.issues.some((x) => x.block);
export const reminded = (m?: Remind) => (m?.at ? t('已提醒 {0}', { 0: `${day(m.at).slice(5)} ${bjAt(m.at).slice(-5)}` }) : '');

export const remindAct = (m: Remind): Act => ({ title: t('私信提醒 {0}', { 0: m.to_name ?? '' }), submitLabel: t('发送'), hint: reminded(m) || undefined,
  fields: [
    { name: 'text', label: '', required: false, render: () => <p data-remind="" className="rounded-xl bg-muted px-4 py-3 text-body break-words">{m.text}</p> },
    { name: 'note', label: t('再补一句'), required: false, type: 'area' }],
  run: async (v) => { const x = await rpc('remind_arr', { id: m.reg_id, note: v.note?.trim() || null }) as { sent: boolean; message: string }; if (!x.sent) throw new Error(x.message); notify.ok(x.message); void queryClient.refetchQueries({ queryKey: ['view', 'arr_remind'] }); } });

/** 不能通过的：「通过」按不动，主按钮是「私信提醒」；发不了的写原因 */
export function BlockedButtons({ r, m, onAct, glass, only }: { r: ArrReg; m?: Remind; onAct: (a: Act) => void; glass?: boolean; only?: 'pass' | 'remind' }) {
  const why = r.issues.filter((x) => x.block).map(issueText).join(t('；'));
  return <>{only !== 'remind' && <Button className={glass ? 'glass' : undefined} disabled title={why}>{t('通过')}</Button>}
    {only !== 'pass' && m?.text && <Button main disabled={!!m.no} title={m.no ?? undefined} onClick={() => onAct(remindAct(m))}>{t('私信提醒')}</Button>}</>;
}
