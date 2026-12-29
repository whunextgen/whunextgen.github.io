// 会议（/meetings、/meeting/<编号>）的数据形状和纯逻辑：分组、页序、翻页、倒计时。视图 meeting_list、meeting_page
import { bjDate } from '../../bjdate';

export type Kind = 'seminar' | 'lecture' | 'finance' | 'dmeet' | 'interview';
export type State = 'next' | 'live' | 'past' | 'cancelled';
export interface Speaker { id: string; name: string }
export interface Report { pitch_id: string; snapshot_id: string; unit_code: string; title: string; reporter: string; talk: number; status: 'pending' | 'accepted' | 'declined' | 'closed'; speakers: Speaker[] | null; discuss: number | null }
export interface MeetRow { id: string; kind: Kind; title: string; starts_at: string; minutes: number | null; state: State; host: string | null; reports: number | null; signed: number | null;
  minutes_ready: boolean; recording: string | null; href: string | null; can_run: boolean }
export interface MeetNote { pitch_id: string; body: string; speaker: string | null }
export interface Meet extends MeetRow { event_id: string | null; meet_url: string | null; code: string | null; my_signed: boolean; agenda: Report[] | null; my_speak: string | { pitch_id: string } | null;
  notes: MeetNote[] | null; roll: (string | { name: string })[] | null }

// ---------- 列表 ----------
export type Filter = 'all' | Kind;
export function groupMeets(rows: MeetRow[], today: string, only: Filter = 'all') {
  const xs = rows.filter((r) => only === 'all' || r.kind === only).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const day = (r: MeetRow) => bjDate(r.starts_at), open = (r: MeetRow) => r.state !== 'past' && !(r.state === 'cancelled' && day(r) < today);
  return {
    today: xs.filter((r) => open(r) && (r.state === 'live' || day(r) <= today)),
    next: xs.filter((r) => open(r) && r.state !== 'live' && day(r) > today),
    past: xs.filter((r) => r.state === 'past').reverse(),
  };
}

// ---------- 一场会 ----------
export const reportsOf = (m: Pick<Meet, 'agenda'>) => (m.agenda ?? []).filter((x) => x.status === 'accepted' || x.status === 'closed');
export const pendingOf = (m: Pick<Meet, 'agenda'>) => (m.agenda ?? []).filter((x) => x.status === 'pending');
export const names = (roll: Meet['roll']) => (roll ?? []).map((x) => (typeof x === 'string' ? x : x.name));
// 本人发言的那一份
export function mySpeak(m: Pick<Meet, 'agenda' | 'my_speak'>, me: string) {
  const id = typeof m.my_speak === 'string' ? m.my_speak : m.my_speak?.pitch_id, xs = reportsOf(m);
  return xs.find((x) => x.pitch_id === id) ?? xs.find((x) => x.speakers?.some((s) => s.id === me));
}

// ---------- 共享翻页 ----------
// 位置存在服务端（meeting_deck）：签到页 signin，稿子 pages:<报告>（带页码），讨论 queries:<报告>（沿用原来的键）
export interface Timer { pitch: string; at: number; talk?: number }
export interface Pos { key: string; page?: number; timer?: Timer | null }
export const slidesOf = (reports: Pick<Report, 'pitch_id'>[]) => ['signin', ...reports.flatMap((r) => [`pages:${r.pitch_id}`, `queries:${r.pitch_id}`])];
// 发版时正开着的会，位置可能还停在旧幻灯的页上
export function normPos(p: Pos): Pos {
  const [k, id] = p.key.split(':');
  if (k === 'signin' || k === 'pages' || k === 'queries') return p;
  return { ...p, key: !id ? 'signin' : k === 'title' || k === 'prior' ? `pages:${id}` : `queries:${id}` };
}
// 上一页、下一页：稿子没翻完在稿子里翻，翻完到讨论，再到下一份。pages 是稿子的页数，没有文件的为 null；到头了返回原来的位置
export function turn(keys: string[], pos: Pos, d: 1 | -1, pages: number | null, last: Record<string, number> = {}): Pos {
  if (pos.key.startsWith('pages:') && pages) {
    const to = (pos.page ?? 1) + d;
    if (to >= 1 && to <= pages) return { key: pos.key, page: to };
  }
  const key = keys[Math.max(0, Math.min(keys.length - 1, keys.indexOf(pos.key) + d))];
  if (key === pos.key) return pos;
  return key.startsWith('pages:') ? { key, page: d === 1 ? 1 : last[key.slice(6)] ?? 1 } : { key };
}
// 翻到一份的稿子开始算报告，翻到讨论开始算讨论；回头看同一份不重算
export function timerAt(old: Timer | null | undefined, key: string, now: number): Timer | null {
  const [k, id] = key.split(':'), same = old?.pitch === id ? old : null;
  if (k === 'pages') return same ?? { pitch: id, at: now };
  if (k === 'queries') return same?.talk ? same : { pitch: id, at: same?.at ?? now, talk: now };
  return old ?? null;
}
// 还剩多少毫秒，负数是超出。只用来显示：到点不翻页
export function leftMs(timer: Timer | null | undefined, key: string, r: Pick<Report, 'pitch_id' | 'talk' | 'discuss'> | undefined, now: number) {
  if (!r || timer?.pitch !== r.pitch_id) return null;
  const talk = key.startsWith('queries:'), from = talk ? timer.talk : timer.at, min = talk ? r.discuss : r.talk;
  return from && min ? min * 60000 - Math.max(0, now - from) : null;
}
export const clock = (ms: number) => { const s = Math.ceil(Math.abs(ms) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
