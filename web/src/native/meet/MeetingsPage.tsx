// 会议（/meetings）：人人可见。一张表按时间分今天、接下来、以往，类别筛选；点一行进那一场。
import { useState } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { rpc, useViews, type Me } from '../../api';
import { go } from '../../bridge';
import { bjDay, bjTime } from '../../schedule';
import { can, day, today } from '../../base';
import type { Seminar } from '../../iterate';
import type { OfficeState } from '../tasks/OfficeHour';
import { t } from '../../i18n';
import { groupMeets, type Filter, type MeetRow } from './model';
import { type Act, ActHost, Button, Empty, Group, Loading, notify, Page, PageSegs, SectionHead, ListRow } from '../kit';

const WEEK = [t('周日'), t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六')];
const weekday = (d: string) => WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()];
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
export const KIND: Record<MeetRow['kind'], string> = { seminar: t('研讨会'), lecture: t('讲座'), dmeet: t('面谈'), finance: t('财务人事'), interview: t('面试') };
const PAST = 8;   // 以往先列这么多场

function Row({ m, now }: { m: MeetRow; now: string }) {
  const d = bjDay(m.starts_at), near = m.state !== 'past' && d === now, n = m.reports ?? 0;
  const sub = m.state === 'past' ? [m.kind === 'seminar' && t('{0} 份报告', { 0: n }), m.signed != null && t('{0} 人签到', { 0: m.signed })]
    : [m.host && (m.kind === 'lecture' ? t('讲者 {0}', { 0: m.host }) : t('主持 {0}', { 0: m.host })), m.kind === 'seminar' && (n ? t('{0} 份报告', { 0: n }) : t('还没有报告，照常开'))];
  const value = m.state === 'live' ? <span className="font-medium text-brand">{t('正在开')}</span> : m.state === 'cancelled' ? t('已取消')
    : m.state === 'past' ? (m.minutes_ready ? t('纪要已出') : m.recording ? t('正在整理录音') : null) : m.minutes ? t('{0} 分钟', { 0: m.minutes }) : null;
  return <ListRow href={m.href || `#/meeting/${m.id}`} data-meet={m.kind} strong title={m.title} sub={sub.filter(Boolean).join(' · ')} value={value}
    icon={<span className="w-20 shrink-0"><b className="block text-body font-semibold tabular-nums">{near ? bjTime(m.starts_at) : md(d)}</b>{!near && <span className="mt-1 block text-small text-muted-foreground tabular-nums">{weekday(d)} {bjTime(m.starts_at)}</span>}</span>} />;

}

export function NativeMeetings({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ ms: MeetRow[]; sems: Seminar[]; office: OfficeState[] }>({ ms: ['meeting_list'], sems: ['seminar'], office: ['office_state'] });
  const [only, setOnly] = useState<Filter>('all'), [all, setAll] = useState(false), [act, setAct] = useState<Act | null>(null);
  const now = day(today()), g = data && groupMeets(data.ms, now, only);
  const n = data ? groupMeets(data.ms, now).today.filter((x) => x.state !== 'cancelled').length : 0;
  // 能排的：本人组织的研讨会；讲座由人事岗和中心负责人排
  const kinds: [string, string][] = [...(data?.sems ?? []).filter((s) => s.mine).map((s): [string, string] => [`seminar:${s.code}`, t('{0}研讨会', { 0: s.name })]),
    ...(me.role === 'director' || can(me, 'people.manage') ? [['lecture:', t('讲座')] as [string, string]] : [])];
  const plan = (): Act => ({ title: t('排会'), label: t('排会'), hint: t('排好后写到中心日历上。时间按北京时间。'),
    fields: [{ name: 'what', label: t('哪种会'), options: kinds, value: kinds[0]?.[0] }, { name: 'on', label: t('日期'), type: 'date' }, { name: 'time', label: t('开始时间'), type: 'time' }, { name: 'theme', label: t('题目（选填）'), required: false }],
    run: (v) => { const [kind, seminar] = v.what.split(':');
      return rpc('schedule_session', { kind, seminar: seminar || null, on: v.on, time: v.time, minutes: kind === 'seminar' ? 90 : 120, cfp_on: null, cfp_time: null, theme: v.theme || null, note: null }); } });
  useToolbar({ status: data ? (n ? t('今天 {0} 场', { 0: n }) : t('今天没有会')) : undefined,
    primary: kinds.length ? <Button main onClick={() => setAct(plan())}>{t('排会')}</Button> : data?.office[0]?.can_book ? <Button main onClick={() => go('#/tasks/meet')}>{t('约面谈')}</Button> : undefined }, [data]);
  if (!data || !g) return <Loading error={error} />;
  const seen = new Set(data.ms.map((x) => x.kind));
  const opts: [Filter, string][] = [['all', t('全部')], ['seminar', KIND.seminar], ['lecture', KIND.lecture], ['dmeet', KIND.dmeet], ...(['finance', 'interview'] as const).filter((k) => seen.has(k)).map((k): [Filter, string] => [k, KIND[k]])];
  const past = all ? g.past : g.past.slice(0, PAST);
  const list = (rows: MeetRow[]) => <Group>{rows.map((m) => <Row key={m.id} m={m} now={now} />)}</Group>;
  return <Page>
    <PageSegs value={only} onChange={(v) => { setOnly(v); setAll(false); }} options={opts} label={t('哪种会')} />
    {g.today.length > 0 && <><SectionHead note={`${md(now)} ${weekday(now)}`}>{t('今天')}</SectionHead>{list(g.today)}</>}
    {g.next.length > 0 && <><SectionHead>{t('接下来')}</SectionHead>{list(g.next)}</>}
    {past.length > 0 && <><SectionHead actions={g.past.length > PAST ? <Button onClick={() => setAll(!all)}>{all ? t('收起') : t('全部 {0} 场', { 0: g.past.length })}</Button> : undefined}>{t('以往')}</SectionHead>{list(past)}</>}
    {g.today.length + g.next.length + g.past.length === 0 && <div className="mt-6"><Empty action={only === 'all' ? undefined : <Button onClick={() => setOnly('all')}>{t('看全部')}</Button>}>{t('没有这类会。')}</Empty></div>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={() => { notify.ok(t('已排')); reload(); }} />
  </Page>;
}
