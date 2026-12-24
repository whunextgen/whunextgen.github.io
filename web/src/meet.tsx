import { useState } from 'react';
import { rpc, useViews, type Me } from './api';
import { ActionDialog, Badge, Empty, Loading, day } from './ui';
import { t } from './i18n';
import { SlotGrid, type Slot } from './pages/hr/SlotGrid';
import { bjAt } from './mainTask';
import { bothTimes } from './localTime';

// 主线任务逾期后的面谈（0615）：「中心 › 任务 › 面谈」。面谈只是布置人跟进逾期的任务：不计入考勤，不扣名义币。
// 中心负责人设每周可预约时段（沿用招聘「选择可用时段」的方格，按周显示）；逾期时正则排最早的空闲时段。本人可在期限内改约一次。
// 可选时段由页面按每周时段和已排的面谈算出，提交时库里再核对。时间一律按北京时间
type Row = Record<string, any>;
interface Setting { on: boolean; window_days: number; minutes: number; rebook_days: number }
interface WeekSlot { id: string; host_id: string; dow: number; start_min: number; end_min: number }
// 方格按这一周（周一起）显示，只取星期几和时刻
export const WEEK0 = '2026-12-14';
export const MEET_STATUS: Record<string, [string, string]> = { booked: [t('已排定'), 'pri'], done: [t('已面谈'), 'ok'], cancelled: [t('已取消'), ''] };
const bjParts = (d: Date) => { const s = d.toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }); return { date: s.slice(0, 10), min: Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)) }; };
const dowOf = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const atBj = (date: string, min: number) => new Date(`${date}T${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00+08:00`);
const addDay = (date: string, k: number) => new Date(Date.parse(`${date}T00:00:00Z`) + k * 864e5).toISOString().slice(0, 10);

export const toGrid = (rows: WeekSlot[]): Slot[] => rows.map((s) => { const d = addDay(WEEK0, s.dow - 1); return { start: atBj(d, s.start_min).toISOString(), end: atBj(d, s.end_min).toISOString() }; });
export const fromGrid = (slots: Slot[]) => slots.map((s) => { const a = bjParts(new Date(s.start)), b = bjParts(new Date(s.end)); return { dow: dowOf(a.date), start: a.min, end: b.date === a.date ? b.min : 1440 }; });

// 布置人窗口内的空闲时段：次日 0 时起 window_days 天，按每周时段切成 minutes 一段，去掉已排的（skip 为本人这一场）
export function freeStarts(slots: WeekSlot[], busy: Row[], set: Setting, skip?: Row): Date[] {
  const today = bjParts(new Date()).date, out: Date[] = [];
  const to = atBj(addDay(today, 1 + set.window_days), 0);
  for (let k = 1; k <= set.window_days; k++) {
    const d = addDay(today, k);
    for (const s of slots.filter((x) => x.dow === dowOf(d))) {
      for (let m = s.start_min; m + set.minutes <= s.end_min; m += set.minutes) {
        const st = atBj(d, m), en = new Date(+st + set.minutes * 6e4);
        if (en > to) continue;
        const clash = busy.some((b) => !(skip && b.starts_at === skip.starts_at && b.host_id === skip.host_id) && +new Date(b.starts_at) < +en && +st < +new Date(b.starts_at) + b.minutes * 6e4);
        if (!clash && !out.some((x) => +x === +st)) out.push(st);
      }
    }
  }
  return out.sort((a, b) => +a - +b);
}

export function MeetPage({ me }: { me: Me }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ set: Setting[]; slots: WeekSlot[]; busy: Row[]; meets: Row[] }>({ set: ['dmeet_setting'], slots: ['dmeet_slot'], busy: ['dmeet_busy'], meets: ['dmeet'] });
  const [grid, setGrid] = useState<Slot[] | null>(null);
  const [rebook, setRebook] = useState<Row | null>(null);
  const [close, setClose] = useState<{ m: Row; status: 'done' | 'cancelled' } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const set = data.set[0] ?? { on: false, window_days: 7, minutes: 30, rebook_days: 3 };
  const mine = data.meets.filter((m) => m.guest_id === me.id).sort((a, b) => String(b.starts_at).localeCompare(String(a.starts_at)));
  const hosting = data.meets.filter((m) => m.host_id === me.id || (director && m.guest_id !== me.id)).sort((a, b) => Number(b.status === 'booked') - Number(a.status === 'booked') || String(a.starts_at).localeCompare(String(b.starts_at)));
  const mySlots = data.slots.filter((s) => s.host_id === me.id);
  const options = (m: Row) => freeStarts(data.slots.filter((s) => s.host_id === m.host_id), data.busy, { ...set, minutes: m.minutes }, m).map((d): [string, string] => [d.toISOString(), bothTimes(d, [m.host_place, m.guest_place])]);
  const table = (rows: Row[], host: boolean) => rows.length === 0 ? <Empty>{host ? t('还没有排定的面谈。') : t('本人没有面谈。')}</Empty> : <div className="scroll"><table>
    <thead><tr><th>{t('时间')}</th><th>{host ? t('成员') : t('与')}</th><th>{t('主线任务')}</th><th>{t('状态')}</th><th /></tr></thead>
    <tbody>{rows.map((m) => <tr key={m.id}><td>{m.held_on ? day(m.held_on) : <>{bothTimes(m.starts_at, [m.host_place, m.guest_place])} <span className="sub2">{m.minutes} {t('分钟')}{m.rebooked_at ? t(' · 已改约') : ''}</span></>}</td>
      <td>{host ? m.guest_name : m.host_name}</td><td>{m.title ?? (m.held_on ? '1v1' : '—')}{m.task_due_at ? <span className="sub2">{t('{0} 截止', { 0: bjAt(m.task_due_at) })}</span> : null}</td>
      <td><Badge tone={MEET_STATUS[m.status]?.[1]}>{MEET_STATUS[m.status]?.[0]}</Badge>{m.close_note ? <span className="sub2">{m.close_note}</span> : null}</td>
      <td className="r">{!host && m.can_rebook && <button className="sm ghost" onClick={() => setRebook(m)}>{t('改约')}</button>}
        {host && m.status === 'booked' && <><button className="sm ghost" onClick={() => setClose({ m, status: 'done' })}>{t('已面谈')}</button> <button className="sm ghost" onClick={() => setClose({ m, status: 'cancelled' })}>{t('取消')}</button></>}</td></tr>)}</tbody></table></div>;
  return <>
    <section className="card">
      <h3>{t('本人的面谈')}</h3>
      <p className="hint">{t('主线任务逾期的，由正则在布置人的可预约时段中安排一次面谈，写入双方待办并私信告知。面谈仅为跟进，不计入考勤，不扣名义币。排定后 {0} 天内、面谈开始之前，本人可改约一次，只能改到空闲时段。', { 0: set.rebook_days })}</p>
      {table(mine, false)}
    </section>
    {director && <section className="card">
      <h3>{t('可预约时段')} <span className="h3sub">{set.on ? t('逾期面谈已打开') : t('逾期面谈尚未打开：在「设置 › 规则参数」打开「主线任务逾期面谈（总开关）」后才安排')}</span></h3>
      <p className="hint">{t('按周设定，北京时间。逾期时，正则从次日起 {0} 天内找最早的空闲时段，每次 {1} 分钟。', { 0: set.window_days, 1: set.minutes })}</p>
      {grid ? <>
        <SlotGrid startOn={WEEK0} days={7} weekly value={grid} onChange={setGrid} />
        <div className="ir-acts"><button className="sm" onClick={() => rpc('dmeet_set_slots', { slots: fromGrid(grid) }).then(() => { setGrid(null); setMsg(t('已保存可预约时段。')); reload(); }, (e) => setMsg((e as Error).message))}>{t('保存')}</button>
          <button className="sm ghost" onClick={() => setGrid(null)}>{t('取消')}</button></div>
      </> : <>
        {mySlots.length === 0 ? <Empty>{t('还没有设定可预约时段。')}</Empty> : <ul>{[...mySlots].sort((a, b) => a.dow - b.dow || a.start_min - b.start_min).map((s) => <li key={s.id}>
          {[t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六'), t('周日')][s.dow - 1]} {String(Math.floor(s.start_min / 60)).padStart(2, '0')}:{String(s.start_min % 60).padStart(2, '0')}–{String(Math.floor(s.end_min / 60)).padStart(2, '0')}:{String(s.end_min % 60).padStart(2, '0')}</li>)}</ul>}
        <div className="ir-acts"><button className="sm" onClick={() => setGrid(toGrid(mySlots))}>{t('设置可预约时段')}</button></div>
      </>}
      {msg && <p className="msg">{msg}</p>}
    </section>}
    {(director || hosting.some((m) => m.host_id === me.id)) && <section className="card"><h3>{t('布置人的面谈')}</h3>{table(hosting, true)}</section>}
    {rebook && <ActionDialog title={t('改约面谈')} submitLabel={t('改约')} hint={t('只能改约一次。可选时间为布置人的空闲时段（北京时间）。')}
      fields={[{ name: 'start', label: t('新的时间'), options: options(rebook) }]}
      onSubmit={(v) => rpc('dmeet_rebook', { meet: rebook.id, start: v.start }).then(reload)} onClose={() => setRebook(null)} />}
    {close && <ActionDialog title={close.status === 'done' ? t('标记已面谈') : t('取消面谈')} submitLabel={t('确认')} danger={close.status === 'cancelled'}
      fields={[{ name: 'note', label: close.status === 'done' ? t('备注（选填）') : t('取消原因（私信本人）'), type: 'area', required: close.status === 'cancelled' }]}
      onSubmit={(v) => rpc('dmeet_close', { meet: close.m.id, status: close.status, note: v.note || null }).then(reload)} onClose={() => setClose(null)} />}
  </>;
}
