// 申请投稿的算法，不碰界面：哪些投稿池还收申请、一份申请现在差哪一步、一张新表先填什么、审稿资格上次怎么填的。
// 预填只用传进来的几张视图，都是本人本来就读得到的。
import type { ArrCycle } from '../../arr';

export interface Author { person_id: string | null; name: string; joint: boolean; eligible?: boolean | null }
interface Reg { id: string; cycle: string; project_id: string | null; status: string; venue: string; track: string | null; authors: Author[] | null; created_at: string; can_edit: boolean; live: boolean; issues: { code: string }[]; steps: { state: string; can_number: boolean; can_check: boolean }; can_reviewer?: boolean; reviewer?: unknown; stage?: string | null; can_send?: boolean }
type Pool = Pick<ArrCycle, 'name' | 'live' | 'over' | 'month' | 'closed' | 'closes_on' | 'abstract_at' | 'deadline' | 'title' | 'venue'>;
interface Sub { project_id: string; relation: string; title: string; cycle: string; submitted_on?: string | null }

const LIVE = ['pending', 'approved', 'returned'];
const ms = (v: string | null | undefined) => (v ? Date.parse(v) : Infinity);
/** 申请截止的时刻：申请截止日当天北京时间结束、摘要截止、截稿，取最早的 */
export const applyBy = (c: Pool) => Math.min(c.closes_on ? Date.parse(`${c.closes_on.slice(0, 10)}T23:59:59+08:00`) : Infinity, ms(c.abstract_at), ms(c.deadline));
/** 还在收申请的投稿池，先截止的在前。和库里 register_arr 的条件一致 */
export const openPools = <P extends Pool>(cs: P[], now = Date.now()): P[] => cs.filter((c) => c.live && !c.over && !!c.month && !!c.deadline && !c.closed && applyBy(c) > now).sort((a, b) => applyBy(a) - applyBy(b));
export const liveIn = <R extends Reg>(regs: R[], unit: string, cycle?: string): R[] => regs.filter((r) => r.project_id === unit && r.live && LIVE.includes(r.status) && (!cycle || r.cycle === cycle));
/** 这个研究单元还能申请的投稿池：还收申请、自己没有在办的申请 */
export const freePools = <P extends Pool>(cs: P[], regs: Reg[], unit: string, now = Date.now()): P[] => openPools(cs, now).filter((c) => !liveIn(regs, unit, c.name).length);

export type Next = 'number' | 'check' | 'fill' | 'reviewer' | 'edit' | 'sent';
/** 一份在办的申请，现在要申请人做的一件事；等中心办的返回空 */
export function nextOf(r: Reg): Next | null {
  const s = r.steps;
  if (r.stage === 'unsent') return r.can_send ? 'sent' : null;   // 都办完了，等申请人登记已投出
  if (r.stage === 'review') return null;
  if (r.can_edit && (r.status === 'returned' || (r.status === 'pending' && r.issues.some((x) => x.code === 'missing')))) return 'fill';
  if (s.state === 'sponsor' && r.can_reviewer && !r.reviewer) return 'reviewer';   // 互审人由申请人自己填（ICML），通过以后还没填的
  if (s.state === 'number' && s.can_number) return 'number';
  return ['todo', 'changed', 'check_fix'].includes(s.state) && s.can_check ? 'check' : null;
}
/** 这件事最晚什么时候做完 */
export const nextBy = (n: Next, c: Pool | undefined) => (!c || n === 'edit' ? Infinity : n === 'number' || n === 'reviewer' ? Math.min(ms(c.abstract_at), ms(c.deadline)) : ms(c.deadline));
/** 一个研究单元当前的投稿动作：先看在办的申请差哪一步；在等中心决定的是改申请；没有在办的才是申请投稿（再投别的池子在页头的「更多」里） */
export type UnitAct<R, P> = { kind: Next; reg: R; by: number } | { kind: 'apply'; pools: P[]; by: number } | null;
export function unitAct<R extends Reg, P extends Pool>(regs: R[], cs: P[], unit: string, now = Date.now()): UnitAct<R, P> {
  const on = liveIn(regs, unit), live = on.map((r) => ({ r, n: nextOf(r) ?? (r.status === 'pending' && r.can_edit ? 'edit' as const : null), c: cs.find((c) => c.name === r.cycle) })).filter((x) => x.n && (x.n === 'sent' || ms(x.c?.deadline) > now - 48 * 3600e3))
    .map((x) => ({ kind: x.n!, reg: x.r, by: nextBy(x.n!, x.c) })).sort((a, b) => a.by - b.by);
  if (live[0] || on.length) return live[0] ?? null;
  const free = freePools(cs, regs, unit, now);
  return free.length ? { kind: 'apply', pools: free, by: applyBy(free[0]) } : null;
}
/** 页头谁是主按钮：平时是交阶段稿；投稿这一步的截止更早，或者本期的阶段稿已经交了，就换成投稿这一步 */
/** 本期阶段稿截止：两周一期，最后一天北京时间结束。period 写年月日 */
export const draftBy = (period: string) => Date.parse(`${period}T00:00:00+08:00`) + 14 * 864e5 - 1000;
export const subFirst = (a: { by: number } | null, draftBy: number | null) => !!a && (draftBy == null || a.by < draftBy);

// ---------- 预填 ----------
const norm = (s: string) => s.toLowerCase().replace(/[\s.,，、·・''’-]+/g, '');
export const authorKey = (a: { person_id: string | null; name: string }) => a.person_id ?? `n:${norm(a.name)}`;
const newest = <R extends { created_at: string }>(xs: R[]) => [...xs].sort((a, b) => b.created_at.localeCompare(a.created_at));
/** 审稿资格上次怎么填的：只看本人读得到的申请，同一个会、同一年，最近的一次为准 */
export function lastEligible(regs: Reg[], cs: Pool[], pool: Pool): Map<string, boolean> {
  const year = (name: string) => cs.find((c) => c.name === name)?.month?.slice(0, 4), out = new Map<string, boolean>();
  for (const r of newest(regs.filter((x) => x.venue === pool.venue && year(x.cycle) === pool.month?.slice(0, 4))))
    for (const a of r.authors ?? []) if (a.eligible != null && !out.has(authorKey(a))) out.set(authorKey(a), a.eligible);
  return out;
}
export interface Prefill { title: string; titleFrom: 'sub' | 'unit'; track: string; authors: Author[]; seen: string[] }   // seen：审稿资格是按上次填的那几位
export function prefill(x: { unit: { id: string; name: string; owner_id: string | null; owner_name?: string | null }; pool: Pool & { rules: { tracks: string[]; first_cap: number | null }; ask_eligible: boolean }; cycles: Pool[]; regs: Reg[]; subs: Sub[];
  members: { user_id: string | null; person_id?: string | null; person_name?: string | null; user_name: string | null; left_on: string | null; joined_on?: string | null }[]; people: { id: string; name: string; user_id?: string | null }[] }): Prefill {
  const own = newest(x.regs.filter((r) => r.project_id === x.unit.id));
  const sub = [...x.subs].filter((s) => s.project_id === x.unit.id && s.relation === 'self' && s.title.trim()).sort((a, b) => b.cycle.localeCompare(a.cycle) || (b.submitted_on ?? '').localeCompare(a.submitted_on ?? ''))[0];
  const track = own.find((r) => r.venue === x.pool.venue && r.track && (!x.pool.rules.tracks.length || x.pool.rules.tracks.includes(r.track)))?.track ?? '';
  const who = (person: string | null | undefined, name: string | null | undefined): Author | null => { const same = person ? [] : x.people.filter((y) => !!name && norm(y.name) === norm(name)), p = person ? x.people.find((y) => y.id === person) : same.length === 1 ? same[0] : undefined; return p ? { person_id: p.id, name: p.name, joint: false } : name ? { person_id: null, name, joint: false } : null; };
  let list: Author[] = (own.find((r) => r.authors?.length)?.authors ?? []).map((a) => ({ person_id: a.person_id, name: a.name, joint: x.pool.rules.first_cap != null && a.joint }));
  if (!list.length) {
    const lead = x.people.find((p) => p.user_id && p.user_id === x.unit.owner_id);
    const rest = x.members.filter((m) => !m.left_on && (!m.user_id || m.user_id !== x.unit.owner_id)).map((m) => who(m.person_id ?? x.people.find((p) => p.user_id && p.user_id === m.user_id)?.id, m.person_name ?? m.user_name));
    list = [lead ? who(lead.id, lead.name) : who(null, x.unit.owner_name), ...rest].filter((a): a is Author => !!a);
  }
  const has = new Set<string>(); list = list.filter((a) => !has.has(authorKey(a)) && !!has.add(authorKey(a)));
  const old = x.pool.ask_eligible ? lastEligible(x.regs, x.cycles, x.pool) : new Map<string, boolean>();
  return { title: sub?.title ?? x.unit.name, titleFrom: sub ? 'sub' : 'unit', track, authors: list.map((a) => ({ ...a, eligible: old.get(authorKey(a)) ?? null })), seen: list.map(authorKey).filter((k) => old.has(k)) };
}

/** 数据库退回来的话是说哪一项的，写在那一项旁边；认不出的写在表的上面 */
export function errorField(m: string): 'title' | 'track' | 'authors' | 'contact' | 'cycle' | 'score' | 'mean' | 'kr' | 'reviewer' | null {
  return /互审/.test(m) ? 'reviewer' : /联系人/.test(m) ? 'contact' : /题目/.test(m) ? 'title' : /方向/.test(m) ? 'track' : /审稿人均分/.test(m) ? 'mean' : /沿用还是更换/.test(m) ? 'kr' : /主审分|结果还没出/.test(m) ? 'score' : /上一轮(的年月|须早)/.test(m) ? 'cycle' : /作者|审稿资格|署名/.test(m) ? 'authors' : null;
}
