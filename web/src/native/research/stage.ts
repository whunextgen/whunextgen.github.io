// 一个研究单元的投稿走到哪了：目录的「投稿和成果」一列、我的研究单元那一行、研究总览和总览上的数，用的都是这一份，所以数和列表对得上。
import type { Achievement, Milestone, ResearchUnit, Submission } from '../../api';
import { day } from '../../base';
import { t } from '../../i18n';
import { articlesOf, type Article } from '../outcome/articles';
import { stateOf, type ArrReg } from '../outcome/arrText';

export interface Stage {
  text: string;            // 一句：在办的申请走到哪，没有的写最近一篇稿子的状态；都没有的是空
  sub: boolean;            // 在投：有稿子在审，或在这一轮的投稿池里已经通过
  venues: string[];        // 在投的是哪几个会
  accepted: boolean;       // 有录用或发表的（撤销的不算）
  years: number[];         // 哪几年录用的
}
const NONE: Stage = { text: '', sub: false, venues: [], accepted: false, years: [] };
const short = (a: Article) => (a.done ? t('录用 · {0}', { 0: a.venue }) : `${a.state} · ${a.venue}`);
// ARR 以前的几轮登记成「ACL ARR」，数的时候算一个会
const venueOf = (v: string) => (/\barr\b/i.test(v) ? 'ARR' : v);
const year = (a: Achievement) => Number(day(a.accept_on ?? a.publish_on ?? '').slice(0, 4)) || a.year || 0;

export function stagesOf(x: { subs: Submission[]; achs: Achievement[]; ms: Milestone[]; regs: ArrReg[] }): (unit: string) => Stage {
  const by = new Map<string, Article[]>(), regs = new Map<string, ArrReg[]>();
  for (const a of articlesOf(x.subs, x.achs, x.ms).articles) if (a.rel === 'self') by.set(a.unit, [...(by.get(a.unit) ?? []), a]);
  for (const r of x.regs) if (r.project_id && r.live && ['pending', 'approved', 'returned'].includes(r.status)) regs.set(r.project_id, [...(regs.get(r.project_id) ?? []), r]);
  return (unit) => {
    const xs = [...(by.get(unit) ?? [])].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')), rs = (regs.get(unit) ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (!xs.length && !rs.length) return NONE;
    const open = xs.filter((a) => a.open), going = rs.filter((r) => r.status === 'approved'), done = xs.flatMap((a) => a.achs).filter((a) => a.status !== 'withdrawn');
    return { text: rs[0] ? `${rs[0].pool_title} · ${stateOf(rs[0])}` : short(xs[0]), sub: open.length + going.length > 0,
      venues: [...new Set([...going.map((r) => r.venue), ...open.map((a) => a.subs[a.subs.length - 1].venue)].map(venueOf))], accepted: done.length > 0, years: [...new Set(done.map(year).filter(Boolean))] };
  };
}

// 目录的筛选：前四个常驻，后几个只从总览点进来时出现
export type DirFilter = 'active' | 'missing' | 'sub' | 'accepted' | 'in' | 'unbound' | 'year';
export const DIR_FILTERS: [DirFilter, string][] = [['active', t('进行中')], ['missing', t('本期未交')], ['sub', t('在投')], ['accepted', t('已录用')], ['in', t('本期已交')], ['unbound', t('没有绑定 Aldine')], ['year', t('今年录用')]];
export const dirFilter = (v: string): DirFilter => (DIR_FILTERS.some(([k]) => k === v) ? v as DirFilter : 'active');
export function dirMatch(f: DirFilter, u: ResearchUnit, s: Stage, thisYear: number): boolean {
  const live = u.unit_status === 'active';
  switch (f) {
    case 'missing': return live && !u.snapshot_in;
    case 'in': return live && !!u.snapshot_in;
    case 'unbound': return live && !u.aldine_main;
    case 'sub': return s.sub;
    case 'accepted': return s.accepted;
    case 'year': return s.years.includes(thisYear);
    default: return live;
  }
}
/** 每个筛选有几个；总览上的数从这里取 */
export const dirCount = (f: DirFilter, units: ResearchUnit[], stage: (id: string) => Stage, thisYear: number) => units.filter((u) => dirMatch(f, u, stage(u.id), thisYear)).length;
