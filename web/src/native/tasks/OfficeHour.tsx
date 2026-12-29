// 任务 › 面谈里的 Office Hour（0775）：约中心负责人。约多久按级别由库里定。
// 时段是库里算好的空闲（已去掉约出去的和飞书日历上忙的），打开时先请接口现读一次日历；读不到的不给时段。时间按北京时间，所在城市钟点不同的两边都写
import { useEffect, useState, type FormEvent } from 'react';
import { rpc, rpcRead, useViews } from '../../api';
import { t } from '../../i18n';
import { bjAt } from '../../mainTask';
import { bothTimes, localTimes, type Place } from '../../localTime';
import { FieldInput, notify } from '../kit';
import { type ListAct } from '../list';
import { Mini } from '../dir';
import { Blank, Btn, Facts, PaneHead, SectionHead } from '../split';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

type Row = Record<string, any>;
export interface OfficeState { can_book: boolean; is_host: boolean; host_name: string | null; host_place: Place | null; my_place: Place | null; ready: boolean; minutes: number | null; lead_hours: number; window_days: number;
  minutes_ra: number; minutes_senior: number; mine: string | null; cal_ok_at: string | null; cal_error: string | null }
const WEEK = [t('周日'), t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六')];
const bj = (v: string) => new Date(+new Date(v) + 8 * 36e5);
const dayOf = (v: string) => bj(v).toISOString().slice(0, 10), hmOf = (v: string) => bj(v).toISOString().slice(11, 16);

// 打开时读一次对方的飞书日历，读完再取空闲时段。checking 为真时页面不给时段
export function useOffice() {
  const { data, error, reload } = useViews<{ st: OfficeState[]; free: { starts_at: string }[]; unit: Row[] }>({ st: ['office_state'], free: ['office_free'], unit: ['office_unit'] });
  const [checking, setChecking] = useState(true);
  const st = data?.st[0], live = !!st && (st.can_book || st.is_host);
  const check = () => { setChecking(true); return rpcRead('office_refresh', {}).catch(() => null).then(() => { reload(); setChecking(false); }); };
  useEffect(() => { if (st) { if (live) check(); else setChecking(false); } }, [!!st, live]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, reload, st, free: data?.free ?? [], units: data?.unit ?? [], checking, check };
}

// 选时间：按日子分组，一天一行，手机上自动换行
function SlotPick({ free, value, onPick, place }: { free: { starts_at: string }[]; value: string; onPick: (v: string) => void; place: Place | null }) {
  const days = [...new Set(free.map((x) => dayOf(x.starts_at)))];
  return <div role="radiogroup" aria-label={t('时间')} className="grid gap-4">{days.map((d) => <div key={d}>
    <p className="mb-1.5 px-1 text-sub font-medium">{Number(d.slice(5, 7))}-{d.slice(8)} {WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()]}</p>
    <div className="flex flex-wrap gap-2">{free.filter((x) => dayOf(x.starts_at) === d).map((x) => { const on = x.starts_at === value, far = localTimes(x.starts_at, [place]);
      return <button key={x.starts_at} type="button" role="radio" aria-checked={on} onClick={() => onPick(x.starts_at)}
        className={cn('min-h-10 min-w-20 rounded-lg px-3 py-1.5 text-body tabular-nums ring-1 ring-[var(--zz-sep)]', on ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-[var(--zz-fill)]')}>
        {hmOf(x.starts_at)}{far.map((f) => <span key={f} className="block text-small opacity-80">{f}</span>)}</button>; })}</div>
  </div>)}</div>;
}

// 预约或改时间：整栏换成这一屏。move 给了就是改时间，只选时间
export function OfficeForm({ office, move, onDone, onBack }: { office: ReturnType<typeof useOffice>; move?: Row; onDone: () => void; onBack: () => void }) {
  const { st, free, units, checking, check } = office;
  const [at, setAt] = useState(''), [v, setV] = useState<Record<string, string>>({ unit: units.length === 1 ? units[0].id : '', topic: '', draft: '' });
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  if (!st) return null;
  const minutes = move?.minutes ?? st.minutes, list = move ? free.filter((x) => +new Date(x.starts_at) !== +new Date(move.starts_at)) : free;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!at) { setErr(t('请选一个时间')); return; }
    if (!move && units.length > 0 && !v.unit) { setErr(t('请选研究单元')); return; }
    setBusy(true); setErr('');
    (move ? rpc('office_move', { meet: move.id, start: at }) : rpc('office_book', { start: at, unit: v.unit || null, topic: v.topic, draft: v.draft || null }))
      .then(() => { notify.ok(move ? t('已改时间') : t('已约好')); onDone(); }, (x: Error) => { setErr(x.message); setBusy(false); setAt(''); office.reload(); });
  };
  return <form onSubmit={submit}>
    <PaneHead title={move ? t('改时间') : t('预约 Office Hour')} sub={t('与{0}，{1} 分钟 · 北京时间', { 0: st.host_name ?? '—', 1: minutes ?? '—' })} actions={<Btn onClick={onBack}>{t('返回')}</Btn>} />
    {checking ? <Blank>{t('正在看{0}的日历…', { 0: st.host_name ?? '' })}</Blank>
      : !st.ready ? <Blank action={<Btn onClick={check}>{t('再试一次')}</Btn>}>{t('现在读不到{0}的日历，暂时不能预约。', { 0: st.host_name ?? t('中心负责人') })}</Blank>
        : list.length === 0 ? <Blank action={<Btn onClick={check}>{t('再看一次')}</Btn>}>{t('{0} 天内没有 {1} 分钟的空闲时间。', { 0: st.window_days, 1: minutes ?? '—' })}</Blank>
          : <SlotPick free={list} value={at} onPick={(x) => { setAt(x); setErr(''); }} place={st.my_place} />}
    {!checking && st.ready && list.length > 0 && <div className="mt-6 grid max-w-xl gap-4">
      {!move && <>
        {units.length > 0 && <FieldInput f={{ name: 'unit', label: t('研究单元'), options: units.map((u): [string, string] => [u.id, `${u.code} ${u.name}`]) }} value={v.unit} set={(x) => setV((o) => ({ ...o, unit: x }))} />}
        <FieldInput f={{ name: 'topic', label: t('讨论什么') }} value={v.topic} set={(x) => setV((o) => ({ ...o, topic: x }))} />
        <FieldInput f={{ name: 'draft', label: t('稿子链接'), required: false }} value={v.draft} set={(x) => setV((o) => ({ ...o, draft: x }))} />
      </>}
      {err && <p role="alert" className="text-sub text-destructive">{err}</p>}
      <div><Button type="submit" data-primary-action="" className="h-9 rounded-full px-5" disabled={busy}>{busy ? t('正在提交…') : move ? t('改到这个时间') : t('约这个时间')}</Button></div>
    </div>}
    {(checking || !st.ready || list.length === 0) && err && <p role="alert" className="mt-4 text-sub text-destructive">{err}</p>}
  </form>;
}

const Out = ({ href, children }: { href: string; children: string }) => <a href={href} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">{children}</a>;
export const officeWhat = (m: Row) => <>{m.topic}<span className="block text-small text-muted-foreground">{m.unit_code ? `${m.unit_code} ${m.unit_name}` : t('没有研究单元')}</span>
  {(m.draft_url || (m.meeting_url && m.status === 'booked')) && <span className="mt-0.5 flex gap-3 text-small">{m.draft_url && <Out href={m.draft_url}>{t('稿子')}</Out>}{m.meeting_url && m.status === 'booked' && <Out href={m.meeting_url}>{t('视频会议')}</Out>}</span>}</>;
// 日历写没写进去；原因只有中心负责人读得到
export const calText = (m: Row) => (m.status !== 'booked' || !m.cal_state ? null : m.cal_state === 'ok' ? t('已写入日历') : m.cal_error ? t('日历没写成：{0}', { 0: m.cal_error }) : t('还没写入日历，会自动再试'));

// 本人这一节：没约的给一个「预约」，约了的写明时间、内容，可以改时间、取消
export function OfficeMine({ office, meet, onBook, onMove, setAct }: { office: ReturnType<typeof useOffice>; meet?: Row; onBook: () => void; onMove: (m: Row) => void; setAct: (a: ListAct) => void }) {
  const st = office.st!;
  return <>
    <SectionHead note={t('每次 {0} 分钟', { 0: meet?.minutes ?? st.minutes ?? '—' })} actions={meet?.can_move ? <><Mini onClick={() => onMove(meet)}>{t('改时间')}</Mini>
      <Mini onClick={() => setAct({ title: t('取消这次 Office Hour'), submitLabel: t('取消预约'), danger: true, hint: bjAt(meet.starts_at), fields: [], run: () => rpc('office_cancel', { meet: meet.id }) })}>{t('取消')}</Mini></> : undefined}>Office Hour</SectionHead>
    {meet ? <Facts rows={[[t('时间'), bothTimes(meet.starts_at, [meet.host_place, meet.guest_place])], [t('与'), meet.host_name], [t('讨论什么'), officeWhat(meet)], [t('日历'), calText(meet)]]} />
      : <Blank action={<Btn onClick={onBook}>{t('预约时间')}</Btn>}>{t('约{0}谈稿子，提前 {1} 小时以上，最远 {2} 天。', { 0: st.host_name ?? t('中心负责人'), 1: st.lead_hours, 2: st.window_days })}</Blank>}
  </>;
}
