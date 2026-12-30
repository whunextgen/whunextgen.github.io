import { useState } from 'react';
import { useViews } from './api';
import { day } from './base';
import { t } from './i18n';
import { Fold, Group, SelectBox, Table } from './native/kit';
export interface ApplyOpen { session_id: string; seminar: string; seminar_name: string; starts_at: string; cfp_until: string; applied: boolean; eligible: boolean; url: string }

// 阶段稿与质疑：《The Path of an Independent Researcher》草案第五十三版第五、六节。
// 研究单元每期交一次阶段稿，提交给主题研讨会；组织者接收、在会上记入质疑、结束讨论；
// 未回应的质疑全中心公开，负责人组队；下一期无人再提的即为已回应，发 16 名义币由队员平分。
export interface Seminar { code: string; name: string; seq: number; organizer_id: string | null; organizer_name: string | null; mine: boolean; can_set: boolean;
  organizers?: { id: string | null; name: string; person_id: string; linked: boolean }[]; oral_minutes?: number; poster_minutes?: number; oral_target?: number; poster_target?: number; chat_id?: string | null; chat_name?: string | null; has_chat?: boolean; on_calendar?: boolean }
export interface Snapshot { id: string; project_id: string; person_id?: string | null; project_code: string; project_name: string; owner_id: string | null; owner_name: string | null; period_start: string; seq: number;
  link: string; note: string | null; submitted_by_name: string | null; submitted_at: string; authors: { id: string; name: string }[]; can_edit: boolean; title?: string | null;
  aldine_project?: string | null; aldine_commit?: string | null;   // 从 Aldine 提交的（0293）
  in_meeting?: boolean }   // 正在开的研讨会上用着，会后才能改（0787）
export interface Pitch { id: string; snapshot_id: string; project_id: string; project_code: string; project_name: string; seq: number; period_start: string; link: string;
  seminar: string; seminar_name: string; status: 'pending' | 'accepted' | 'declined' | 'closed'; note: string | null; decided_by_name: string | null; decided_at: string | null; closed_at: string | null;
  can_run: boolean; new_queries: number; again_queries: number; resolved: number; format?: 'oral' | 'poster' | null; minutes?: number | null;
  card_round?: boolean; pending_drafts?: number; card_authors?: number;
  target_period?: string | null; meet_period?: string;   // 提前申请（0276）：按本场那一期算
  session_on?: string | null;   // 开会那天（0777）：同一份阶段稿可以在几场上报告，靠它区分；还没挂场次的为空
  // 报告当时的稿子（0787）：报告以后阶段稿又改了才有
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
export interface SnapPdf { snapshot_id: string; status: string; error: string | null; perm_denied: boolean; ready: boolean; source?: 'export' | 'upload' }

export const AXES: [Axis, string, string][] = [['li', t('理'), t('为什么读者要关注这个问题')], ['ju', t('据'), t('为什么别人没有解决')], ['ti', t('体'), t('为什么你能解决')], ['yong', t('用'), t('为什么别人要关注你的解决和发现')]];
export const PITCH: Record<Pitch['status'], [string, string]> = { pending: ['warn', t('报告申请待定')], accepted: ['pri', t('已接收')], declined: ['', t('未接收')], closed: ['ok', t('讨论结束')] };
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
  const [per, setPer] = useState(''), [open, setOpen] = useState(false);
  if (!data || data.rows.length === 0) return null;
  const pers = [...new Set(data.rows.map((r) => r.period_start))].sort().reverse();
  const cur = per || pers[0];
  const rows = data.rows.filter((r) => r.period_start === cur).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'zh'));
  return <Group><Fold title={t('按人按期的出勤')} open={open} onToggle={() => setOpen(!open)}>
    <div className="space-y-3 px-4 pb-4">
      <div className="flex flex-wrap items-center gap-2 text-sub text-muted-foreground"><span className="min-w-0 flex-1">{t('每期两周。数字是签到次数；补登的另列。')}</span>
        <SelectBox label={t('期')} value={cur} onChange={setPer} options={pers.map((p): [string, string] => [p, t('{0} 起一期', { 0: day(p) })])} /></div>
      <Table label={t('按人按期的出勤')} align={['l', 'r', 'r', 'r', 'r', 'r']} head={[t('成员'), t('周日讲座'), t('研讨会'), t('财务人事会议'), t('合计'), t('其中补登')]}
        rows={rows.map((r) => [r.name, `${r.lecture}${r.lecture_held > 0 ? ` / ${r.lecture_held}` : ''}`, r.seminar, r.finance, r.total, r.backfilled || ''])} />
    </div></Fold></Group>;
}
