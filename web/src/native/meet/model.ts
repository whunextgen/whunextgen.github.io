// 会议（/meetings、/meeting/<编号>）的数据形状和纯逻辑：分组、页序、翻页、倒计时。视图 meeting_list、meeting_page
import { bjDate } from '../../bjdate';
import { cleanView, topOf, type View } from './zoom';

export type Kind = 'seminar' | 'lecture' | 'finance' | 'dmeet' | 'interview';
export type State = 'next' | 'live' | 'past' | 'cancelled';
export interface Speaker { id: string; name: string; avatar?: string | null; spoke?: boolean }
export interface Report { pitch_id: string; snapshot_id: string; version_at?: string; unit_code: string; title: string; reporter: string; talk: number; status: 'pending' | 'accepted' | 'declined' | 'closed'; speakers: Speaker[] | null; discuss: number | null }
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
// 会前能不能把报告的稿子换成新的：null 是与本人无关，ok 能换，busy 正在开的会上用着，slides 放的是另传的幻灯，old 是以前一期的稿（交新稿会另成一份，这一份不变）
type Draft = { can_edit: boolean; in_meeting?: boolean; period_start: string; owner_id: string | null; authors: { id: string }[] };
export function updateState(s: Draft | undefined, o: { me: string; period: string; slides: boolean }): 'ok' | 'busy' | 'slides' | 'old' | null {
  if (!s) return null;
  if (!s.can_edit) return s.period_start.slice(0, 10) < o.period && (s.owner_id === o.me || s.authors.some((a) => a.id === o.me)) ? 'old' : null;
  return s.in_meeting ? 'busy' : o.slides ? 'slides' : 'ok';
}
// 本人发言的那一份
export function mySpeak(m: Pick<Meet, 'agenda' | 'my_speak'>, me: string) {
  const id = typeof m.my_speak === 'string' ? m.my_speak : m.my_speak?.pitch_id, xs = reportsOf(m);
  return xs.find((x) => x.pitch_id === id) ?? xs.find((x) => x.speakers?.some((s) => s.id === me));
}

// ---------- 共享翻页 ----------
// 位置存在服务端（meeting_deck）：签到页 signin，稿子 pages:<报告>（带页码），讨论 queries:<报告>（沿用原来的键）
// 讨论页一次一个人：speaker 记是谁（不记第几个），名单变了不会换人；n 是当时排第几，只在这个人已经不在名单里时用来接着往下
export interface Timer { pitch: string; at: number; talk?: number; who?: string }
export interface At { id: string; name: string; n: number }
export interface Pos { key: string; page?: number; speaker?: At | null; timer?: Timer | null; view?: View }   // view：稿子放大着看哪一块，整页时没有
export const slidesOf = (reports: Pick<Report, 'pitch_id'>[]) => ['signin', ...reports.flatMap((r) => [`pages:${r.pitch_id}`, `queries:${r.pitch_id}`])];
// 发版时正开着的会，位置可能还停在旧幻灯的页上
export function normPos({ view, ...p }: Pos): Pos {
  const [k, id] = p.key.split(':'), v = k === 'pages' ? cleanView(view) : undefined;
  if (v) return { ...p, view: v };
  if (k === 'signin' || k === 'pages' || k === 'queries' || k === 'fin') return p;   // fin：财务人事会的页（finSlides.ts）
  return { ...p, key: !id ? 'signin' : k === 'title' || k === 'prior' ? `pages:${id}` : `queries:${id}` };
}
// 讨论页到第 n 个人；没有人的只占一页
const speakAt = (key: string, xs: Speaker[], n: number): Pos => (xs[n] ? { key, speaker: { id: xs[n].id, name: xs[n].name, n } } : { key });
// 上一页、下一页：稿子没翻完在稿子里翻，翻完到讨论，讨论一个人一个人来，再到下一份。pages 是稿子的页数，没有文件的为 null；到头了返回原来的位置
export function turn(reports: Pick<Report, 'pitch_id' | 'speakers'>[], pos: Pos, d: 1 | -1, pages: number | null, last: Record<string, number> = {}): Pos {
  const keys = slidesOf(reports), queue = (key: string) => (key.startsWith('queries:') && reports.find((r) => r.pitch_id === key.slice(8))?.speakers) || [];
  if (pos.key.startsWith('pages:') && pages) {
    const to = (pos.page ?? 1) + d;
    if (to >= 1 && to <= pages) return { key: pos.key, page: to };
  }
  const xs = queue(pos.key), at = pos.speaker;
  if (xs.length) {
    const i = at ? xs.findIndex((x) => x.id === at.id) : -1;
    // 还没请人的，下一个是第一位；在讲的人已经不在名单里的，他后面那位顶到了他的位置
    const to = !at ? (d === 1 ? 0 : -1) : i >= 0 ? i + d : d === 1 ? at.n : at.n - 1;
    if (to >= 0 && to < xs.length) return speakAt(pos.key, xs, to);
  }
  const key = keys[Math.max(0, Math.min(keys.length - 1, keys.indexOf(pos.key) + d))];
  if (key === pos.key) return pos;
  return key.startsWith('pages:') ? { key, page: d === 1 ? 1 : last[key.slice(6)] ?? 1 } : speakAt(key, queue(key), d === 1 ? 0 : queue(key).length - 1);
}
// 同一份稿子里翻页，放大的倍数留着，从页首看起；换了一份就回到整页
export const keepZoom = (from: Pos, to: Pos): Pos => (to.key === from.key && from.view && to.key.startsWith('pages:') ? { ...to, view: topOf(from.view) } : to);
// 翻到一份的稿子开始算报告，讨论换一个人重新算；回头看同一份的稿子不重算
export function timerAt(old: Timer | null | undefined, to: Pos, now: number): Timer | null {
  const [k, id] = to.key.split(':'), same = old?.pitch === id ? old : null, who = to.speaker?.id;
  if (k === 'pages') return same ?? { pitch: id, at: now };
  if (k === 'queries') return same?.talk && same.who === who ? same : { pitch: id, at: same?.at ?? now, talk: now, ...(who && { who }) };
  return old ?? null;
}
// 正在进行的一份：停在签到页的，按最近翻过的那一份（和库里 session_pitch_now 同一个口径）
export const pitchNow = (pos: Pos | null | undefined) => pos?.key.split(':')[1] ?? pos?.timer?.pitch;
// 翻过去了、还有人没发言的：这几位
export const missed = (reports: Pick<Report, 'pitch_id' | 'speakers'>[], now: string | undefined, id: string, said: Set<string>): Speaker[] => {
  const i = reports.findIndex((r) => r.pitch_id === id);
  return i < reports.findIndex((r) => r.pitch_id === now) ? (reports[i]?.speakers ?? []).filter((s) => !s.spoke && !said.has(s.id)) : [];
};
// 每人几分钟：库里给的是这一份合计
export const perSpeaker = (r: Pick<Report, 'speakers' | 'discuss'>) => (r.speakers?.length && r.discuss ? r.discuss / r.speakers.length : 0);
// 还剩多少毫秒，负数是超出。只用来显示：到点不翻页、不换人
export function leftMs(timer: Timer | null | undefined, pos: Pos, r: Pick<Report, 'pitch_id' | 'talk' | 'discuss' | 'speakers'> | undefined, now: number) {
  if (!r || timer?.pitch !== r.pitch_id) return null;
  const talk = pos.key.startsWith('queries:');
  if (talk && (!pos.speaker || pos.speaker.id !== timer.who)) return null;
  const from = talk ? timer.talk : timer.at, min = talk ? perSpeaker(r) : r.talk;
  return from && min ? min * 60000 - Math.max(0, now - from) : null;
}
export const clock = (ms: number) => { const s = Math.ceil(Math.abs(ms) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
