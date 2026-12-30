// 结清还缺什么：每一条后面直接是能办的地方。未结的支出点开就地列出是哪几笔（点了才取），没填的结清日就地填，别的指到那一节。
import { useState } from 'react';
import { useViews, type Card, type CardSettleState, type Req, type SettleCheck } from '../../api';
import { REQ, day, money, today } from '../../ui';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { FormSheet, Loading } from '../kit';
import { CardCell } from './fields';

const OPEN = ['pending', 'committed', 'at_school', 'returned'];
const link = 'text-brand hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center';
function ReqList({ c }: { c: Card }) {
  const { data, error } = useViews<{ reqs: Req[] }>({ reqs: ['request', { card_id: c.card_id }] });
  if (!data) return <Loading error={error} rows={2} />;
  const xs = data.reqs.filter((r) => OPEN.includes(r.status)).sort((a, b) => a.created_at.localeCompare(b.created_at));
  return <ul className="-mx-1 max-h-72 overflow-y-auto">{xs.length === 0 ? <li className="px-1 py-2 text-sub text-muted-foreground">{t('都办完了，刷新这一页就看得到。')}</li> : xs.map((r) => <li key={r.id}><a href={`#/requests/${r.id}`} className="flex items-start gap-3 rounded-lg px-1.5 py-2 text-sub hover:bg-[var(--zz-fill)]">
    <span className="min-w-0 flex-1"><span className="block break-words">{r.title}</span><span className="block text-small text-muted-foreground">{[REQ[r.status][0], r.requester_name, t('预计 {0} 入账', { 0: day(r.eta_date) })].filter(Boolean).join(' · ')}</span></span><span className="shrink-0 tabular-nums">{money(r.amount)}</span></a></li>)}</ul>;
}
function OpenReqs({ c, text }: { c: Card; text: string }) {
  const mobile = useIsMobile(), [open, setOpen] = useState(false), title = t('{0} 未结的支出', { 0: c.name }), face = 'text-left text-brand underline-offset-2 hover:underline max-md:min-h-11';
  if (mobile) return <><button type="button" className={face} aria-haspopup="dialog" onClick={() => setOpen(true)}>{text}</button><FormSheet open={open} onClose={() => setOpen(false)} title={title}>{open && <ReqList c={c} />}</FormSheet></>;
  return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><button type="button" className={face}>{text}</button></PopoverTrigger>
    {open && <PopoverContent align="start" aria-label={title} className="w-96 gap-2 rounded-xl p-3.5"><p className="text-sub font-semibold">{title}</p><ReqList c={c} /></PopoverContent>}</Popover>;
}

/** st 是库里算好的缺哪些条件（财务岗、中心负责人才有）；没有的按 check 里的几个数写 */
export function SettleNeeds({ c, st, check, may, done, inline }: { c: Card; st?: CardSettleState; check?: SettleCheck; may: boolean; done: () => void; inline?: boolean }) {
  const n = (k: 'open_requests' | 'open_changes' | 'open_staff') => check?.[k] ?? 0;
  const miss = st ? st.missing : [!c.settle_date && '没有填结清日', c.settle_date && day(c.settle_date) > today() && `未到结清日 ${day(c.settle_date)}`, n('open_requests') && `尚有 ${n('open_requests')} 笔支出未结`, n('open_changes') && `尚有 ${n('open_changes')} 笔预算变更在途`, n('open_staff') && `尚有 ${n('open_staff')} 笔人员经费未入账`].filter(Boolean) as string[];
  const page = `#/funds/cards/${c.card_id}`, count = (m: string) => m.match(/(\d+) 笔/)?.[1] ?? '';
  const one = (m: string) => /填结清日/.test(m) ? (inline ? <span className="inline-block min-w-24"><CardCell c={c} k="settle_date" may={may} done={done} col="need" /></span> : t('没设结清日'))
    : /^未到结清日/.test(m) ? t('未到结清日') + (inline ? ` ${day(c.settle_date)}` : '')
    : /支出未结/.test(m) ? <OpenReqs c={c} text={t('{open_requests} 笔支出未结', { open_requests: count(m) })} />
    : /预算变更/.test(m) ? <a className={link} href={`${page}?s=${encodeURIComponent(t('预算变更'))}`}>{t('{open_changes} 笔调整办理中', { open_changes: count(m) })}</a>
    : /人员经费/.test(m) ? <a className={link} href="#/staff">{t('{open_staff} 条人员费未入账', { open_staff: count(m) })}</a> : m;
  // 正则到结清日自动提交；提交不了的写明卡在哪里（表里没到日子的先不写去处）
  const wait = miss.some((m) => /^未到结清日/.test(m)), auto = st?.auto === 'auto' && !st.decision_id, more = [auto && (inline || !wait) && st.nowhere, inline && auto && !st.nowhere && (wait ? t('到这一天自动提交结清') : miss.length > 0 && t('办完以后自动提交结清')), inline && st?.auto === 'before' && !wait && !st.decision_id && t('上线自动提交以前到期的，请手动提交')].filter(Boolean) as string[];
  const extra = more.map((m) => <span key={m} className={m === st?.nowhere ? undefined : 'text-muted-foreground'}>{m}</span>);
  if (miss.length) return <span className="flex flex-col items-start gap-1">{miss.map((m) => <span key={m}>{one(m)}</span>)}{extra}</span>;
  if (auto && st.nowhere) return <span className="flex flex-col items-start gap-1">{extra}</span>;
  return <>{st?.decision_id ? <>{st.by_system ? t('正则已自动提交，等中心负责人确认') : t('已提交，等中心负责人确认')}<a className={`ml-2 ${link}`} href={`#/decide/${st.decision_id}`}>{t('去看')}</a></> : st?.returned_note ? t('中心负责人已退回：{0}', { 0: st.returned_note }) : auto && inline ? t('可结清，下一个早上 9 点自动提交') : t('可结清')}{extra.length > 0 && <span className="mt-1 block">{extra}</span>}</>;
}
