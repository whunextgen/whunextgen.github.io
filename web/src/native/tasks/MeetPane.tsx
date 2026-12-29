// 任务 › 面谈（0615）：主线任务逾期后的跟进面谈。本人看自己的、可改约一次；中心负责人设每周可预约时段，标记已面谈或取消。
// Office Hour（0775）也在这里：RA 等约中心负责人，时段与逾期面谈共用，见 OfficeHour.tsx
// 数据、时段换算和接口调用与 meet.tsx 相同；时间按北京时间，哪一方所在城市的钟点不同，两边都写
import { useState } from 'react';
import { rpc, useViews, type Me } from '../../api';
import { t } from '../../i18n';
import { bjAt } from '../../mainTask';
import { bothTimes, localTimes } from '../../localTime';
import { MEET_STATUS, WEEK0, freeStarts, fromGrid, toGrid } from '../../meet';
import { SlotGrid, type Slot } from '../../pages/hr/SlotGrid';
import { Legacy } from '@/components/legacy';
import { Loading, notify } from '../kit';
import { ActHost, type ListAct } from '../list';
import { DataTable, type Col } from '../table';
import { Blank, Btn, Facts, PaneHead, SectionHead } from '../split';
import { ActRow, Mini } from '../dir';
import { OfficeForm, OfficeMine, calText, officeWhat, useOffice } from './OfficeHour';

type Row = Record<string, any>;
interface Setting { on: boolean; window_days: number; minutes: number; rebook_days: number }
interface WeekSlot { id: string; host_id: string; dow: number; start_min: number; end_min: number }
const DOW = [t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六'), t('周日')];
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function MeetPane({ me }: { me: Me }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ set: Setting[]; slots: WeekSlot[]; busy: Row[]; meets: Row[] }>({ set: ['dmeet_setting'], slots: ['dmeet_slot'], busy: ['dmeet_busy'], meets: ['dmeet'] });
  const [grid, setGrid] = useState<Slot[] | null>(null);
  const [act, setAct] = useState<ListAct | null>(null);
  const office = useOffice(), st = office.st, [form, setForm] = useState<{ move?: Row } | null>(null);
  if (!data || !st) return <Loading error={error ?? office.error} />;
  const set = data.set[0] ?? { on: false, window_days: 7, minutes: 30, rebook_days: 3 };
  const next = data.meets.find((m) => m.id === st.mine), again = () => { reload(); office.reload(); };
  const mine = data.meets.filter((m) => m.guest_id === me.id && m !== next), hosting = data.meets.filter((m) => m.host_id === me.id || (director && m.guest_id !== me.id));
  const mySlots = data.slots.filter((s) => s.host_id === me.id).sort((a, b) => a.dow - b.dow || a.start_min - b.start_min);
  const rebook = (m: Row) => setAct({ title: t('改约面谈'), submitLabel: t('改约'), hint: t('只能改约一次，时间为对方的空闲时段。'),
    fields: [{ name: 'start', label: t('新的时间'), options: freeStarts(data.slots.filter((s) => s.host_id === m.host_id), data.busy, { ...set, minutes: m.minutes }, m).map((d): [string, string] => [d.toISOString(), bothTimes(d, [m.host_place, m.guest_place])]) }],
    run: (v) => rpc('dmeet_rebook', { meet: m.id, start: v.start }) });
  const close = (m: Row, status: 'done' | 'cancelled') => setAct({ title: status === 'done' ? t('标记已面谈') : m.office ? t('取消这次 Office Hour') : t('取消面谈'), submitLabel: t('确认'), danger: status === 'cancelled',
    fields: [{ name: 'note', label: status === 'done' ? t('备注（选填）') : m.office ? t('取消原因（对方看得到）') : t('取消原因（私信本人）'), type: 'area', required: status === 'cancelled' }], run: (v) => rpc('dmeet_close', { meet: m.id, status, note: v.note || null }) });
  const save = () => rpc('dmeet_set_slots', { slots: fromGrid(grid!) }).then(() => { setGrid(null); notify.ok(t('已保存可预约时段。')); again(); }, notify.err);

  const table = (rows: Row[], host: boolean, label: string) => {
    const acts = (m: Row) => (host ? m.status === 'booked' && <span className="inline-flex gap-2"><Mini onClick={() => close(m, 'done')}>{t('已面谈')}</Mini><Mini onClick={() => close(m, 'cancelled')}>{t('取消')}</Mini></span>
      : m.can_rebook && <Mini onClick={() => rebook(m)}>{t('改约')}</Mini>);
    const stat = (m: Row) => MEET_STATUS[m.status]?.[0] ?? m.status, when = (m: Row) => `${bothTimes(m.starts_at, [m.host_place, m.guest_place])} · ${m.minutes} ${t('分钟')}${m.rebooked_at ? t(' · 已改约') : ''}`;
    const cols: Col<Row>[] = [
      { key: 'at', label: t('时间'), cell: (m) => { const far = localTimes(m.starts_at, [m.host_place, m.guest_place]); return <span className="text-foreground">{far.length ? <>{t('北京 {0}', { 0: bjAt(m.starts_at) })}{far.map((x) => <span key={x} className="block">{x}</span>)}<span className="block text-small text-muted-foreground">{m.minutes} {t('分钟')}{m.rebooked_at ? t(' · 已改约') : ''}</span></> : when(m)}</span>; }, sort: (m) => m.starts_at },
      { key: 'who', label: host ? t('成员') : t('与'), cell: (m) => (host ? m.guest_name : m.host_name), sort: (m) => (host ? m.guest_name : m.host_name) },
      { key: 'title', label: t('事项'), main: true, cell: (m) => m.office ? officeWhat(m) : <>{m.title ?? '—'}{m.task_due_at && <span className="block text-small text-muted-foreground">{t('{0} 截止', { 0: bjAt(m.task_due_at) })}</span>}</>, sort: (m) => m.title ?? m.topic },
      { key: 'st', label: t('状态'), wrap: true, cell: (m) => <><span className="text-foreground">{stat(m)}</span>{m.office && calText(m) && <span className="block text-small">{calText(m)}</span>}{m.close_note && <span className="block text-small">{m.close_note}</span>}</>, sort: stat },
      { key: 'act', label: '', right: true, cell: acts },
    ];
    return <DataTable label={label} rows={rows} id={(m) => m.id} initial={['at', host ? 'asc' : 'desc']} cols={cols}
      phoneRow={(m) => <ActRow title={when(m)} sub={m.office ? <>{[host ? m.guest_name : m.host_name, calText(m), m.close_note].filter(Boolean).join(' · ')}<span className="block">{officeWhat(m)}</span></> : [host ? m.guest_name : m.host_name, m.title, m.close_note].filter(Boolean).join(' · ')} value={stat(m)}>{acts(m)}</ActRow>} />;
  };

  if (grid) return <div><PaneHead title={t('可预约时段')} sub={t('按周设定。Office Hour：RA {0} 分钟，Researcher 和 Rising Star {1} 分钟', { 0: st.minutes_ra, 1: st.minutes_senior })} actions={<><Btn onClick={() => setGrid(null)}>{t('取消')}</Btn><Btn onClick={save}>{t('保存')}</Btn></>} />
    <Legacy><SlotGrid startOn={WEEK0} days={7} weekly value={grid} onChange={setGrid} /></Legacy></div>;
  if (form) return <OfficeForm key={form.move?.id ?? 'new'} office={office} move={form.move} onBack={() => setForm(null)} onDone={() => { setForm(null); again(); }} />;
  const toSet = <Btn onClick={() => setGrid(toGrid(mySlots))}>{t('设置时段')}</Btn>;
  const coming = hosting.filter((m) => m.status === 'booked'), past = hosting.filter((m) => m.status !== 'booked');
  return <div>
    <PaneHead title={t('面谈')} />
    {st.can_book && <OfficeMine office={office} meet={next} setAct={setAct} onBook={() => { setForm({}); office.check(); }} onMove={(m) => { setForm({ move: m }); office.check(); }} />}
    {mine.length === 0 ? !st.can_book && !director && <Blank action={<Btn href="#/tasks/main">{t('看主线任务')}</Btn>}>{t('没有约好的面谈。主线任务逾期时，正则在布置人的空闲时段里排一次。')}</Blank>
      : <><SectionHead>{t('本人的面谈')}</SectionHead>{table(mine, false, t('本人的面谈'))}{mine.some((m) => m.can_rebook) && <p className="mt-2 px-1 text-small text-muted-foreground">{t('排定后 {0} 天内、面谈开始之前可改约一次。', { 0: set.rebook_days })}</p>}</>}
    {(coming.length > 0 || st.is_host) && <><SectionHead>{t('约好的')}</SectionHead>{coming.length ? table(coming, true, t('约好的')) : <Blank>{t('没有约好的面谈。')}</Blank>}</>}
    {director && <><SectionHead note={mySlots.length > 0 ? t('RA {0} 分钟，Researcher 和 Rising Star {1} 分钟', { 0: st.minutes_ra, 1: st.minutes_senior }) : undefined} actions={mySlots.length > 0 ? toSet : undefined}>{t('可预约时段')}</SectionHead>
      {mySlots.length === 0 ? <Blank action={toSet}>{t('还没有设定可预约时段。')}</Blank>
        : <Facts rows={[...DOW.map((d, i): [string, string] => [d, mySlots.filter((s) => s.dow === i + 1).map((s) => `${hm(s.start_min)}–${hm(s.end_min)}`).join(t('、'))]),
          [t('飞书日历'), office.checking ? t('正在读…') : st.cal_error ? <>{t('读不到，现在不能预约：{0}', { 0: st.cal_error })} <a className="text-primary underline" href="#/iterate/lecture">{t('看授权')}</a></> : st.cal_ok_at ? t('{0} 读过，忙的时间不给约', { 0: bjAt(st.cal_ok_at) }) : t('还没读过')],
          [t('逾期面谈'), set.on ? t('主线任务逾期时自动排') : t('没有打开')]]} />}</>}
    {past.length > 0 && <><SectionHead>{t('以前的')}</SectionHead>{table(past, true, t('以前的'))}</>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={again} />
  </div>;
}
