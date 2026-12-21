// 主题研讨会（原生页面，/seminar/<组>）：各期提交的阶段稿、写质疑、出勤。
// 视图、动作与改版前 objects.tsx 的 SeminarPage 相同（seminar、snapshot_pitch、attend_event；submit_query_draft）。
// 研讨会群（SeminarChat）和排期（SessionList）与迭代页、联席会议页共用，仍是旧组件（在 Legacy 容器里）
import { useState, type ReactNode } from 'react';
import { MessageSquarePlus } from 'lucide-react';
import { rpc, useViews } from '../../api';
import { day, type Field } from '../../ui';
import { AXES, type AttendEvent, type Pitch, type Seminar } from '../../iterate';
import { SeminarChat, SessionList } from '../../schedule';
import { t, tn } from '../../i18n';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ActDialog, Empty, Loading, PageHeader, StatusBadge, notify } from '../kit';
import { RowTable, Sub } from '../council/RowTable';

interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> }
const PITCH: Record<Pitch['status'], [string, string]> = { pending: ['warn', t('待接收')], accepted: ['ok', t('接收讨论')], declined: ['', t('未接收')], closed: ['', t('讨论结束')] };

export function NativeSeminar({ code }: { code: string }) {
  const { data, error, reload } = useViews<{ s: Seminar[]; pitches: Pitch[]; events: AttendEvent[] }>({ s: ['seminar', { code }], pitches: ['snapshot_pitch', { seminar: code }], events: ['attend_event', { seminar: code }] }, code);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const s = data.s[0];
  if (!s) return <><PageHeader title={t('主题研讨会')} /><Empty>{t('研讨会不存在。')}</Empty></>;
  const meetOf = (x: Pitch) => day(x.meet_period ?? x.period_start);   // 提前申请的按本场那一期（0276）
  const byPeriod = [...new Set(data.pitches.map(meetOf))].sort().reverse();
  const query = (x: Pitch) => setAct({ title: t('写质疑：{0}', { 0: x.project_name }), label: t('交卡'),
    hint: <>{tn('先读阶段稿：{0}。会前写的卡和会上写的一样，组织者整理后，结束讨论时记在你名下（记入「利」）。', { 0: <a className="text-brand underline" href={x.link} target="_blank" rel="noreferrer">{t('打开稿件')}</a> })}</>,
    fields: [{ name: 'axis', label: t('针对哪一问'), options: AXES.map(([k, n, d]): [string, string] => [k, t('{n}：{d}', { n, d })]) }, { name: 'body', label: t('质疑'), type: 'area' }],
    run: (v) => rpc('submit_query_draft', { pitch: x.id, axis: v.axis, body: v.body, parent: null }) });
  return (
    <div className="pb-4">
      <PageHeader crumb={<><a className="hover:text-foreground" href="/iterate">{t('迭代')}</a> {t('› 主题研讨会')}</>} title={t('{name}主题研讨会', { name: s.name })}
        description={t('组织者 {0} · 主题只是开会的名目，研究单元和课题不固定归入某一个', { 0: s.organizer_name ?? t('尚未指定') })} />
      <Legacy className="wb">
        <SeminarChat code={s.code} chatName={s.chat_name ?? null} hasChat={!!s.has_chat} mine={s.mine} onCalendar={s.on_calendar !== false} />
        <SessionList kind="seminar" seminar={s.code} canSchedule={s.mine} title={t('下一次与排期')} />
      </Legacy>
      {byPeriod.length === 0 ? <Empty className="mt-4">{t('还没有阶段稿提交给这个研讨会。')}</Empty> : byPeriod.map((p) => {
        const rows = data.pitches.filter((x) => meetOf(x) === p);
        return (
          <section key={p} className="mt-5">
            <h2 className="mb-2 text-[15px] font-semibold">{day(p)} {t('起一期')} <span className="ml-1 text-xs font-normal text-muted-foreground">{rows.length} {tn('份 · 接收 {length} 份', { length: rows.filter((x) => x.status === 'accepted' || x.status === 'closed').length })}</span></h2>
            <RowTable rows={rows} rowKey={(x) => x.id} cols={[
              { head: t('稿件'), main: true, cell: (x) => <>{x.project_name}<Sub>{x.project_code}</Sub></> },
              { head: t('阶段稿'), cell: (x) => <a className="text-brand underline-offset-2 hover:underline" href={`/snapshot/${x.snapshot_id}`}>{tn('第 {seq} 次', { seq: x.seq })}</a> },
              { head: t('状态'), cell: (x) => <StatusBadge tone={PITCH[x.status][0]}>{PITCH[x.status][1]}</StatusBadge> },
              { head: t('新记质疑'), right: true, cell: (x) => x.new_queries },
              { head: t('再次提出'), right: true, cell: (x) => x.again_queries },
              { head: t('已回应'), right: true, cell: (x) => x.resolved },
              { head: '', cell: (x) => x.status === 'accepted' && <Button size="sm" variant="outline" onClick={() => query(x)}><MessageSquarePlus />{t('写质疑')}</Button> },
            ]} />
          </section>
        );
      })}
      {data.events.length > 0 && (
        <Card size="sm" className="mt-5">
          <CardHeader><CardTitle className="text-[15px]">{t('出勤')} <span className="ml-1 text-xs font-normal text-muted-foreground">{data.events.length} {t('次会')}</span></CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">{[...data.events].sort((a, b) => b.held_on.localeCompare(a.held_on)).map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-x-3 py-1.5"><span>{day(e.held_on)}{e.title ? ` · ${e.title}` : ''}</span><span className="text-muted-foreground tabular-nums">{tn('签到 {present} 人', { present: e.present })}</span></li>
            ))}</ul>
          </CardContent>
        </Card>
      )}
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} wide onSubmit={(v) => act.run(v).then(() => { notify.ok(t('已交：{0}', { 0: act.title })); reload(); })} onClose={() => setAct(null)} />}
    </div>
  );
}
