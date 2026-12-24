import { useEffect, useState } from 'react';
import { rpc, useViews, type Me, type PeoplePick } from './api';
import { usePoll } from './poll';
import { ActionDialog, Badge, Empty, Loading, can, day } from './ui';
import type { Act } from './pages/Caps';
import { OpenMeeting } from './live';
import { FinanceSeries, bjAt } from './schedule';
import { t, tn } from './i18n';

// 财务人事会议（0324）：中心负责人、财务岗、秘书岗每周一次。议程四部分由正则按数据生成：
// 一、上次分工的执行情况；二、财务；三、人事；四、决策与分工（自动列入的、会前提交的、本次分工）。
// 交办事项会上或会后由秘书岗或中心负责人记录，负责人在「任务」里看到并更新进度。时间一律按北京时间。
export interface Line { line: string; kind?: string; task_id?: string; state?: string }
export interface FinParts { window: string; review: Line[]; finance: Line[]; hr: Line[]; decide: Line[] }
export interface FinSession { id: string; held_on: string; starts_at: string | null; minutes: number; status: 'scheduled' | 'open' | 'done' | 'cancelled' | 'missed'; event_id: string | null;
  meet_url: string | null; note: string | null; submit_until: string | null; can_submit: boolean; can_record: boolean; can_run: boolean; notice_sent: boolean; agenda_parts: FinParts | null }
export interface FinItem { id: string; session_id: string; session_on: string; title: string; detail: string | null; owner_id: string; owner_name: string | null; due_date: string | null;
  status: 'open' | 'done' | 'cancelled'; state: 'open' | 'overdue' | 'done' | 'cancelled'; line: string; progress: string | null; progress_at: string | null; close_note: string | null;
  closed_at: string | null; recorded_by_name: string | null; created_at: string; mine: boolean; can_update: boolean }
export interface FinTopic { id: string; session_id: string; title: string; body: string | null; by_name: string; at: string; withdrawn_at: string | null; mine: boolean; can_withdraw: boolean }

export const ST: Record<FinSession['status'], [string, string]> = { scheduled: ['', t('待开')], open: ['ok', t('开会中')], done: ['', t('已开')], cancelled: ['', t('已取消')], missed: ['warn', t('未开')] };
export const ITEM_ST: Record<FinItem['state'], [string, string]> = { open: ['', t('进行中')], overdue: ['bad', t('已逾期')], done: ['ok', t('已办结')], cancelled: ['', t('已撤销')] };

// 议程四部分：每部分一个小标题，逐条编号；空的写一行占位
export function FinAgenda({ p }: { p: FinParts }) {
  const parts: [string, Line[], string][] = [[t('一、上次分工的执行情况'), p.review, t('上次没有分工')], [t('二、财务'), p.finance, t('无')], [t('三、人事'), p.hr, t('无')],
    [t('四、决策与分工'), p.decide, t('暂无待决定的事项；参会人可在开会前 24 小时以前提交')]];
  return <div className="fin-agenda">
    <p className="sub2">{t('数据：')}{p.window}</p>
    {parts.map(([h, rows, empty]) => <div key={h} style={{ marginTop: 8 }}><b>{h}</b>
      {rows.length === 0 ? <span className="sub2" style={{ display: 'block' }}>{empty}</span>
        : <ol style={{ margin: '4px 0 0', paddingLeft: '1.6em' }}>{rows.map((x, i) => <li key={i}>{x.line}</li>)}</ol>}</div>)}
  </div>;
}

export const assignAct = (s: FinSession, people: PeoplePick[]): Act => ({ title: t('记交办事项'), submitLabel: t('记下'),
  hint: t('会上或会后记下每项决定：事项、负责人、完成日期。负责人收到正则私信，在「任务」里看到；下一次财务人事会议的第一部分列出执行情况。'),
  fields: [{ name: 'title', label: t('事项') }, { name: 'owner', label: t('负责人'), options: [...people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, x.name]) },
    { name: 'due', label: t('完成日期'), type: 'date' }, { name: 'note', label: t('说明（选填）'), type: 'area', required: false }],
  run: (v) => rpc('finmeet_assign', { session: s.id, title: v.title, owner: v.owner, due: v.due, note: v.note || null }) });
export const submitAct = (s: FinSession): Act => ({ title: t('会前提交事项'), submitLabel: t('提交'),
  hint: s.submit_until ? t('{0}（北京时间）截止，列入议程第四部分。', { 0: bjAt(s.submit_until) }) : undefined,
  fields: [{ name: 'title', label: t('事项') }, { name: 'body', label: t('说明（选填）'), type: 'area', required: false }],
  run: (v) => rpc('finmeet_submit', { session: s.id, title: v.title, body: v.body || null }) });
export const itemUpdateAct = (x: { id: string; title: string; progress: string | null }): Act => ({ title: t('更新进度：{title}', { title: x.title }), submitLabel: t('保存'),
  hint: t('写明进度；办完的选「已办结」。下一次财务人事会议按这里的状态通报。'),
  fields: [{ name: 'done', label: t('状态'), options: [['false', t('进行中')], ['true', t('已办结')]], value: 'false' },
    { name: 'note', label: t('进度'), type: 'area', value: x.progress ?? '', required: false }],
  run: (v) => rpc('finmeet_item_update', { task: x.id, done: v.done === 'true', note: v.note || null }) });

export function FinMeetPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ ss: FinSession[]; items: FinItem[]; topics: FinTopic[]; roster: { user_id: string; name: string; post: string }[]; people: PeoplePick[] }>(
    { ss: ['finmeet'], items: ['finmeet_item'], topics: ['finmeet_topic'], roster: ['finmeet_roster'], people: ['people_pick'] });
  const [act, setAct] = useState<Act | null>(null);
  const [err, setErr] = useState('');
  if (!data) return <Loading error={error} />;
  const ss = [...data.ss].sort((a, b) => (a.starts_at ?? a.held_on).localeCompare(b.starts_at ?? b.held_on));
  const next = ss.find((s) => s.status === 'open') ?? ss.find((s) => s.status === 'scheduled');
  const past = ss.filter((s) => s !== next && s.status !== 'scheduled').reverse();
  const items = [...data.items].sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  const withdraw = (id: string) => { setErr(''); rpc('finmeet_withdraw', { topic: id }).then(reload).catch((e) => setErr((e as Error).message)); };
  const one = (s: FinSession, main: boolean) => {
    const topics = data.topics.filter((x) => x.session_id === s.id && !x.withdrawn_at);
    return <section className="wb-sec" key={s.id}>
      <h3>{bjAt(s.starts_at, s.held_on)} <Badge tone={ST[s.status][0]}>{ST[s.status][1]}</Badge>
        {s.event_id && <a className="h3sub" href={`#/live/${s.event_id}`}>{t('会议现场')}</a>}
        {s.meet_url && <a className="h3sub" href={s.meet_url} target="_blank" rel="noreferrer">{t('视频会议')}</a>}</h3>
      {main && <div className="actions" style={{ justifyContent: 'flex-start' }}>
        {s.can_submit && <button className="sm" onClick={() => setAct(submitAct(s))}>{t('提交事项')}</button>}
        {s.can_record && <button className="sm" onClick={() => setAct(assignAct(s, data.people))}>{t('记交办事项')}</button>}
        {s.can_run && s.status === 'scheduled' && <OpenMeeting kind="finance" label={t('开会')} />}</div>}
      {main && s.status === 'scheduled' && <p className="sub2">{s.can_submit ? t('会前提交 {0}（北京时间）截止。', { 0: bjAt(s.submit_until) }) : t('会前提交已截止，事项请在会上提出。')}
        {s.notice_sent ? t('会议通知已发。') : t('开会前 72 小时私信每位参会人，附议程。')}</p>}
      {topics.some((x) => x.mine && x.can_withdraw) && <p className="sub2">{topics.filter((x) => x.mine && x.can_withdraw).map((x) =>
        <span key={x.id} style={{ marginRight: 12 }}>{t('本人提交：{title}', { title: x.title })} <button className="ghost sm" onClick={() => withdraw(x.id)}>{t('撤回')}</button></span>)}</p>}
      {s.agenda_parts ? <FinAgenda p={s.agenda_parts} /> : <p className="sub2">{t('已取消')}</p>}
    </section>;
  };
  return (
    <div className="wb">
      <div className="top"><h2>{t('财务人事会议')}</h2></div>
      <p className="lede">{tn('每周四 18:00–19:00（北京时间），在中心日历上，附飞书视频会议。参会：{names}。议程由正则按数据生成；数据为上次会议以来的。签到照其他会计名义币。', {
        names: data.roster.map((r) => t('{name}（{post}）', { name: r.name, post: r.post })).join(t('、')) })}</p>
      <FinanceSeries canRun={me.role === 'director' || can(me, 'budget.evaluate')} />
      {err && <p className="err">{err}</p>}
      {next ? one(next, true) : <Empty>{t('往后还没有排期。设了排期规则的按规则排出；没设的，中心日历上标题含「财务人事会议」的日程下次同步时自动排进来。')}</Empty>}
      <section className="wb-sec">
        <h3>{t('交办事项')} <span className="h3sub">{tn('进行中 {0} 项', { 0: items.filter((x) => x.status === 'open').length })}</span></h3>
        {items.length === 0 ? <Empty>{t('还没有交办事项。')}</Empty> : <div className="scroll"><table className="wb-table">
          <thead><tr><th>{t('事项')}</th><th>{t('负责人')}</th><th>{t('完成日期')}</th><th>{t('状态')}</th><th>{t('进度')}</th><th /></tr></thead>
          <tbody>{items.map((x) => <tr key={x.id}><td><a href={`#/tasks/${x.id}`}>{x.title}</a><span className="sub2">{tn('{0} 会上交办', { 0: day(x.session_on) })}</span></td>
            <td>{x.owner_name}</td><td>{day(x.due_date)}</td><td><Badge tone={ITEM_ST[x.state][0]}>{ITEM_ST[x.state][1]}</Badge></td>
            <td className="wrap">{x.status === 'done' ? x.close_note ?? x.progress ?? '' : x.progress ?? ''}</td>
            <td>{x.can_update && <button className="ghost sm" onClick={() => setAct(itemUpdateAct(x))}>{t('更新')}</button>}</td></tr>)}</tbody></table></div>}
      </section>
      {past.length > 0 && <details className="wb-sec"><summary>{tn('以前的会（{0} 场）', { 0: past.length })}</summary>{past.map((s) => one(s, s.can_record))}</details>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// 会议现场页上的财务人事会议：四部分议程；秘书岗和中心负责人在这里记交办事项
export function FinMeetLive({ eventId }: { eventId: string }) {
  const { data, reload } = useViews<{ ss: FinSession[]; people: PeoplePick[] }>({ ss: ['finmeet', { event_id: eventId }], people: ['people_pick'] }, eventId);
  const [act, setAct] = useState<Act | null>(null);
  usePoll(() => reload(['ss']), 30000);   // 页面在后台不刷新，回到页面立即刷新（12-14）
  const s = data?.ss[0];
  if (!s || !s.agenda_parts) return null;
  return <section className="ir-t ir-full">
    <div className="ir-mono"><span>{t('议程')}</span>{s.can_record && <button className="sm" onClick={() => setAct(assignAct(s, data.people))}>{t('记交办事项')}</button>}</div>
    <FinAgenda p={s.agenda_parts} />
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </section>;
}
