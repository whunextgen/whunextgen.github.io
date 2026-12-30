// 一个研究单元的投稿走到哪了：数据库算一次（api.research_unit 的 stage 几列，0802），这里只管写成字和筛选。
// 目录、「研究」、研究单元页、首页、研究总览和总览上的数用的都是这一份，所以数和列表对得上。
import type { Achievement, ResearchUnit, Submission, UnitRound } from '../../api';
import { day } from '../../base';
import { t } from '../../i18n';
import type { Tone } from '../kit';

type S = Pick<ResearchUnit, 'stage' | 'stage_name' | 'stage_who' | 'stage_venue' | 'stage_note'>;
/** 一句：ICML 2027 · 要补齐；没有在投的写「写稿」，上一轮没成的带上是哪个会 */
export const stageText = (u: S) => [u.stage_venue, t(u.stage_name), u.stage_note].filter(Boolean).join(' · ');
export const roundText = (r: UnitRound) => `${r.venue} · ${t(r.name)}`;
/** 要申请人办的是红点，等中心、等会议的是时钟，录用打勾，写稿和已结束是一道杠 */
export const stageTone = (u: S): Tone => (u.stage_who === 'applicant' ? 'wait' : u.stage_who ? 'doing' : u.stage === 'accepted' ? 'done' : u.stage === 'applying' ? 'doing' : 'off');

/** 哪几年录用的（撤销的、前作的不算） */
export function yearsOf(x: { subs: Submission[]; achs: Achievement[] }): (unit: string) => number[] {
  const prior = new Set(x.subs.filter((s) => s.relation === 'prior').map((s) => s.id)), by = new Map<string, Set<number>>();
  for (const a of x.achs) { const y = Number(day(a.accept_on ?? a.publish_on ?? '').slice(0, 4)) || a.year || 0;
    if (a.status !== 'withdrawn' && y && !(a.submission_id && prior.has(a.submission_id))) by.set(a.project_id, (by.get(a.project_id) ?? new Set()).add(y)); }
  return (unit) => [...(by.get(unit) ?? [])];
}

// 目录的筛选：前六个常驻，后几个只从总览点进来时出现。「本期未交」是旁边的勾选，地址里照旧认 missing
export type DirFilter = 'all' | 'todo' | 'wait' | 'review' | 'accepted' | 'writing' | 'in' | 'unbound' | 'year';
export const DIR_FILTERS: [DirFilter, string][] = [['all', t('全部')], ['todo', t('要办')], ['wait', t('等中心')], ['review', t('在审')], ['accepted', t('录用')], ['writing', t('写稿')], ['in', t('本期已交')], ['unbound', t('没有绑定 Aldine')], ['year', t('今年录用')]];
const OLD: Record<string, DirFilter> = { active: 'all', sub: 'review', missing: 'all' };
export const dirFilter = (v: string): DirFilter => OLD[v] ?? (DIR_FILTERS.some(([k]) => k === v) ? v as DirFilter : 'all');
export const noDraft = (u: ResearchUnit) => u.unit_status === 'active' && !u.snapshot_in;
/** 录用的不分结束没结束；别的只看进行中的 */
export function dirMatch(f: DirFilter, u: ResearchUnit, years: number[], thisYear: number): boolean {
  const live = u.unit_status === 'active';
  switch (f) {
    case 'todo': return live && u.stage_who === 'applicant';
    case 'wait': return live && u.stage_who === 'centre';
    case 'review': return live && u.stage === 'review';
    case 'writing': return live && u.stage === 'writing';
    case 'accepted': return u.stage === 'accepted';
    case 'in': return live && !!u.snapshot_in;
    case 'unbound': return live && !u.aldine_main;
    case 'year': return years.includes(thisYear);
    default: return live;
  }
}
/** 每个筛选有几个；总览上的数从这里取 */
export const dirCount = (f: DirFilter, units: ResearchUnit[], years: (id: string) => number[], thisYear: number) => units.filter((u) => dirMatch(f, u, years(u.id), thisYear)).length;
