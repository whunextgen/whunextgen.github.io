import { NameTitle } from './native/personTitle';
import { useState } from 'react';
import { rpc, useViews, type Me, type PeoplePick, type Project } from './api';
import { ActionDialog, Empty, day, today, type Field } from './ui';
import { t, tn } from './i18n';
export interface ApplyOpen { session_id: string; seminar: string; seminar_name: string; starts_at: string; cfp_until: string; applied: boolean; eligible: boolean; url: string }

// 阶段稿与质疑：《The Path of an Independent Researcher》草案第五十三版第五、六节。
// 研究单元每期交一次阶段稿，提交给主题研讨会；组织者接收、在会上记入质疑、结束讨论；
// 未回应的质疑全中心公开，负责人组队；下一期无人再提的即为已回应，发 16 名义币由队员平分。
export interface Seminar { code: string; name: string; seq: number; organizer_id: string | null; organizer_name: string | null; mine: boolean; can_set: boolean;
  organizers?: { id: string | null; name: string; person_id: string; linked: boolean }[]; oral_minutes?: number; poster_minutes?: number; oral_target?: number; poster_target?: number; chat_id?: string | null; chat_name?: string | null; has_chat?: boolean; on_calendar?: boolean }
export interface Snapshot { id: string; project_id: string; project_code: string; project_name: string; owner_id: string | null; owner_name: string | null; period_start: string; seq: number;
  link: string; note: string | null; submitted_by_name: string | null; submitted_at: string; authors: { id: string; name: string }[]; can_edit: boolean; title?: string | null;
  aldine_project?: string | null; aldine_commit?: string | null;   // 从 Aldine 提交的（0293）
  in_meeting?: boolean }   // 正在开的研讨会上用着，会后才能改（0785）
export interface Pitch { id: string; snapshot_id: string; project_id: string; project_code: string; project_name: string; seq: number; period_start: string; link: string;
  seminar: string; seminar_name: string; status: 'pending' | 'accepted' | 'declined' | 'closed'; note: string | null; decided_by_name: string | null; decided_at: string | null; closed_at: string | null;
  can_run: boolean; new_queries: number; again_queries: number; resolved: number; format?: 'oral' | 'poster' | null; minutes?: number | null;
  card_round?: boolean; pending_drafts?: number; card_authors?: number;
  target_period?: string | null; meet_period?: string;   // 提前申请（0276）：按本场那一期算
  session_on?: string | null;   // 开会那天（0777）：同一份阶段稿可以在几场上报告，靠它区分；还没挂场次的为空
  // 报告当时的稿子（0785）：报告以后阶段稿又改了才有
  kept?: Pick<Snapshot, 'link' | 'note' | 'submitted_at' | 'submitted_by_name' | 'authors' | 'aldine_project' | 'aldine_commit'> & { pdf: boolean; pdf_source: 'export' | 'upload' | null } | null }
// 一份报告用的稿子的地址：后来又改过的，指到报告当时的那一份
export const draftOf = (x: Pick<Pitch, 'id' | 'snapshot_id' | 'kept'>) => `/snapshot/${x.snapshot_id}${x.kept ? `?p=${x.id}` : ''}`;
// 这份阶段稿已经报告过：改的是下一场用的稿
export const toldOf = (ps: Pitch[], s?: Snapshot) => !!s && ps.some((x) => x.snapshot_id === s.id && x.status === 'closed');
export const IN_MEETING = t('正在研讨会上用，会后再改（最晚次日零点以后）');
// 报告只有 5 分钟、10 分钟两种（内部编码 poster、oral）；以前别的时长照当时记下的显示
export const talkMinutes = (x: Pick<Pitch, 'format' | 'minutes'>) => x.minutes ?? (x.format === 'poster' ? 5 : 10);
export const talkLen = (x: Pick<Pitch, 'format' | 'minutes'>) => x.format ? t('{minutes} 分钟', { minutes: talkMinutes(x) }) : '';
// 哪一场：「12-10 那一场」；还没挂场次的不写
export const sessionOf = (x: Pick<Pitch, 'session_on'>) => x.session_on ? t('{0} 那一场', { 0: x.session_on.slice(5, 10) }) : '';
export const TALK_OPTIONS: [string, string][] = [['oral', t('10 分钟')], ['poster', t('5 分钟')]];
export interface Query { id: string; project_id: string; project_code: string; project_name: string; owner_id: string | null; owner_name: string | null; pitch_id: string; seminar: string; seminar_name: string;
  snapshot_seq: number; period_start: string; axis: Axis; axis_label: string; body: string; raised_by_name: string | null; parent_id: string | null; status: 'open' | 'resolved' | 'again';
  resolved_period: string | null; recorded_at: string; again: number; team: { id: string; name: string; from: string }[]; in_team: boolean; can_team: boolean; can_remove: boolean }
export interface AttendEvent { id: string; kind: 'lecture' | 'seminar' | 'council'; seminar: string | null; seminar_name: string | null; held_on: string; title: string | null; recorded_by_name: string | null;
  present: number; leave: number; absent: number; my_status: string | null }
type Axis = 'li' | 'ju' | 'ti' | 'yong';
interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
export interface SnapPdf { snapshot_id: string; status: string; error: string | null; perm_denied: boolean; ready: boolean; source?: 'export' | 'upload' }

export const AXES: [Axis, string, string][] = [['li', t('理'), t('为什么读者要关注这个问题')], ['ju', t('据'), t('为什么别人没有解决')], ['ti', t('体'), t('为什么你能解决')], ['yong', t('用'), t('为什么别人要关注你的解决和发现')]];
export const PITCH: Record<Pitch['status'], [string, string]> = { pending: ['warn', t('报告申请待定')], accepted: ['ok', t('已接收')], declined: ['', t('未接收')], closed: ['', t('讨论结束')] };
export const ATT: Record<AttendEvent['kind'], string> = { lecture: t('周日讲座'), seminar: t('主题研讨会'), council: t('联席会议') };
// 出勤表里显示用：还有训练课程和自建会议（#77）
export const EVENT_KIND: Record<string, string> = { ...ATT, training: t('训练课程'), other: t('自建会议') };
// 两周一期，自 2026-11-23 起
export const periodOf = (d: string) => { const b = Date.parse('2026-11-23T00:00:00Z'), x = Date.parse(`${day(d)}T00:00:00Z`); return new Date(b + Math.floor((x - b) / 864e5 / 14) * 14 * 864e5).toISOString().slice(0, 10); };
export const ids = (v: string) => v.split(',').filter(Boolean);

// 按人按期的出勤（u 线 0571）：人事岗和中心负责人看，近 6 期每人各类会签到几次，补登的另计
interface AttendRow { user_id: string; name: string; period_start: string; lecture: number; lecture_held: number; seminar: number; council: number; training: number; finance: number; total: number; backfilled: number }
export function AttendSummary() {
  const { data } = useViews<{ rows: AttendRow[] }>({ rows: ['attend_summary'] }, 'attend-summary');
  const [per, setPer] = useState('');
  if (!data || data.rows.length === 0) return null;
  const pers = [...new Set(data.rows.map((r) => r.period_start))].sort().reverse();
  const cur = per || pers[0];
  const rows = data.rows.filter((r) => r.period_start === cur).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'zh'));
  return <details style={{ marginTop: 10 }}><summary>{t('按人按期的出勤')}</summary>
    <p className="sub2">{t('每期两周。数字是签到次数；补登的另列。')}{' '}
      <select value={cur} onChange={(e) => setPer(e.target.value)}>{pers.map((p) => <option key={p} value={p}>{t('{0} 起一期', { 0: day(p) })}</option>)}</select></p>
    <div className="scroll"><table className="wb-table">
      <thead><tr><th>{t('成员')}</th><th className="r">{t('周日讲座')}</th><th className="r">{t('研讨会')}</th><th className="r">{t('财务人事会议')}</th><th className="r">{t('合计')}</th><th className="r">{t('其中补登')}</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.user_id}><td>{r.name}</td><td className="r">{r.lecture}{r.lecture_held > 0 ? ` / ${r.lecture_held}` : ''}</td><td className="r">{r.seminar}</td>
        <td className="r">{r.finance}</td><td className="r">{r.total}</td><td className="r">{r.backfilled || ''}</td></tr>)}</tbody>
    </table></div></details>;
}

// 研究单元页：按设计稿 ir-unit-card。本回合、历次阶段稿、四问上的质疑、待回应质疑和队伍、审阅意见
interface ReviewNote { id: string; snapshot_id: string; project_id: string; project_name: string; seq: number; author_id: string; author_name: string; day: string; body: string; adopted_at: string | null; can_adopt: boolean }
export function UnitIterate({ unit, me }: { unit: Project; me: Me }) {
  const { data, reload } = useViews<{ snaps: Snapshot[]; queries: Query[]; reviews: ReviewNote[]; people: PeoplePick[] }>({ snaps: ['snapshot', { project_id: unit.id }], queries: ['query', { project_id: unit.id }],
    reviews: ['review_note', { project_id: unit.id }], people: ['people_pick'] }, unit.id);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const per = periodOf(today());
  const snaps = [...data.snaps].sort((a, b) => a.seq - b.seq);
  const curSnap = snaps.find((x) => x.period_start === per);
  const open = data.queries.filter((q) => q.status === 'open').sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));
  // 连续有阶段稿的期数，从上一期往回数
  let run = 0; for (let d = curSnap ? per : new Date(Date.parse(`${per}T00:00:00Z`) - 14 * 864e5).toISOString().slice(0, 10); snaps.some((x) => x.period_start === d); d = new Date(Date.parse(`${d}T00:00:00Z`) - 14 * 864e5).toISOString().slice(0, 10)) run++;
  const lead = unit.owner_id === me.id || me.role === 'director';
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const teamAct = (q: Query): Act => ({ title: t('组队：{axis_label} · {0}', { axis_label: q.axis_label, 0: q.body.slice(0, 24) }), label: t('加入队伍'),
    hint: t('本研究单元的人和其他研究单元的人都可以入队，由负责人加人。新入队的自下一期起参与分配，并同时进入本研究单元的成员名单（已在名单里的不重复加）。'),
    fields: [{ name: 'user', label: t('成员'), options: people.filter(([id]) => !q.team.some((m) => m.id === id)) }], run: (v) => rpc('add_query_member', { query: q.id, user: v.user }) });
  const pending = data.reviews.filter((r) => !r.adopted_at);
  return (
    <>
      <section className="card" id="sec-iterate">
        <h3>{t('待回应质疑')} <span className="h3sub">{tn('每条是一个小副本，下一期无人再提即为已回应 · 共 {length} 条，{0} 条待组队', { length: open.length, 0: open.filter((q) => q.team.length === 0).length })}</span></h3>
        {open.length === 0 ? <Empty>{t('没有未回应的质疑。')}{curSnap ? '' : t('本期阶段稿还没有提交，在「迭代」提交并交给主题研讨会。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>#</th><th>{t('一问')}</th><th>{t('质疑')}</th><th>{t('提出')}</th><th>{t('队伍')}</th><th /></tr></thead>
            <tbody>{open.map((q, i) => <tr key={q.id}><td className="mono">{String(i + 1).padStart(2, '0')}</td><td><b>{q.axis_label}</b></td>
              <td className="wrap">{q.body}{q.again > 0 && <span className="sub2">{tn('再次提出 {again} 次', { again: q.again })}</span>}</td>
              <td>{q.raised_by_name ?? '—'}<span className="sub2">{tn('第 {snapshot_seq} 次阶段稿 ·', { snapshot_seq: q.snapshot_seq })} {q.seminar_name}</span></td>
              <td className="wrap">{q.team.length ? `${q.team.map((m) => m.name).join(t('、'))}` : <span className="sub2">{t('待组队')}</span>}{q.team.length > 0 && <span className="sub2">{tn('队伍 {length} 人', { length: q.team.length })}</span>}</td>
              <td className="r">{q.can_team ? <button className="ghost sm" onClick={() => setAct(teamAct(q))}>{t('加人')}</button>
                : !q.in_team && <button className="ghost sm" onClick={() => setAct({ title: t('申请入队：{0}', { 0: q.body.slice(0, 24) }), label: t('申请'), hint: t('入队由负责人 {0} 加人。', { 0: q.owner_name ?? '' }), fields: [{ name: 'note', label: t('说明（选填）'), type: 'area', required: false }], run: (v) => rpc('ask_join_query', { query: q.id, note: v.note || null }) })}>{t('申请入队')}</button>}</td></tr>)}</tbody>
          </table></div>)}
        {data.reviews.length > 0 && <>
          <h3 style={{ marginTop: 18 }}>{t('审阅意见')} <span className="h3sub">{tn('其他研究单元的人当日审阅本单元阶段稿提的意见 · {length} 条待采纳', { length: pending.length })}</span></h3>
          <ul className="path-hist">{[...data.reviews].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 8).map((r) => <li key={r.id}>{day(r.day)} {r.author_name}<NameTitle userId={r.author_id} />{tn(' · 第 {seq} 次阶段稿：', { seq: r.seq })}{r.body}
            {r.adopted_at ? t('（已采纳）') : r.can_adopt && <> <button className="ghost sm" onClick={() => setAct({ title: t('采纳审阅意见'), label: t('采纳'), hint: t('采纳后记入审阅人的「利」；可在下一次研讨会上作为质疑提出。'), fields: [], run: () => rpc('adopt_review', { id: r.id }) })}>{t('采纳')}</button></>}</li>)}</ul></>}
        {lead && <p className="hint">{t('质疑由研讨会组织者在会上记入；负责人为质疑组队、把各人写的收成一篇。')}</p>}
      </section>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </>
  );
}
