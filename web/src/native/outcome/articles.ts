// 稿件：同一篇的各轮投稿、里程碑和成果归成一条，研究单元页「投稿和成果」、目录和总览共用。
// 归法：同一研究单元、同一类（本稿 / 前作）里，题目相同、投同一会议或写明是上一轮重投的，算同一篇；成果和里程碑按挂的投稿归进去，没有投稿的（如期刊录用）自成一篇。
import type { Achievement, Milestone, Submission } from '../../api';
import { day } from '../../base';
import { t } from '../../i18n';
import { SUB_STATUS } from '../../review';
import { cycleText, sortDesc } from '../../milestones';

export interface Article { key: string; unit: string; rel: 'self' | 'prior'; title: string; subs: Submission[]; achs: Achievement[]; ms: Milestone[]; venue: string; state: string; date: string | null; score: Submission | undefined; open: boolean; done: boolean }
const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
const last = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).map((x) => day(x)).sort().pop() ?? null;

export function articlesOf(subs: Submission[], achs: Achievement[], ms: Milestone[]): { articles: Article[]; loose: Milestone[] } {
  const groups: Submission[][] = [];
  for (const s of [...subs].sort((a, b) => a.cycle.localeCompare(b.cycle) || a.id.localeCompare(b.id))) {
    const hit = groups.filter((g) => g[0].project_id === s.project_id && g[0].relation === s.relation
      && g.some((x) => x.id === s.prev_id || x.prev_id === s.id || x.venue === s.venue || norm(x.title) === norm(s.title)));
    if (!hit.length) { groups.push([s]); continue; }
    hit[0].push(s);
    for (const g of hit.slice(1)) { hit[0].push(...g); groups.splice(groups.indexOf(g), 1); }
  }
  type Draft = { subs: Submission[]; achs: Achievement[]; ms: Milestone[] };
  const out: Draft[] = groups.map((g) => ({ subs: g.sort((a, b) => a.cycle.localeCompare(b.cycle)), achs: [], ms: [] }));
  for (const a of achs) {
    const d = out.find((x) => x.subs.some((s) => s.id === a.submission_id))
      ?? out.find((x) => x.subs.some((s) => s.project_id === a.project_id && s.relation === 'self' && norm(s.title) === norm(a.title)));
    if (d) d.achs.push(a); else out.push({ subs: [], achs: [a], ms: [] });
  }
  const loose: Milestone[] = [];
  for (const m of ms) {
    const d = out.find((x) => (!!m.submission_id && x.subs.some((s) => s.id === m.submission_id)) || x.achs.some((a) => a.id === m.achievement_id || a.accept_id === m.id || a.publish_id === m.id));
    (d ? d.ms : loose).push(m);
  }
  const articles = out.map((d): Article => {
    const s: Submission | undefined = d.subs[d.subs.length - 1];
    const live = d.achs.filter((a) => a.status !== 'withdrawn').sort((a, b) => a.created_at.localeCompare(b.created_at)).pop(), a: Achievement | undefined = live ?? d.achs[0];
    return { ...d, ms: d.ms.sort(sortDesc), key: d.subs[0]?.id ?? d.achs[0].id, unit: s?.project_id ?? a!.project_id, rel: s?.relation ?? 'self', title: live?.title ?? s?.title ?? a!.title,
      venue: live ? [live.venue, live.year].filter(Boolean).join(' ') : s ? cycleText(s) : a?.venue ?? '',
      state: live ? (live.status === 'published' ? t('已发表') : t('已录用')) : s ? SUB_STATUS[s.status] ?? s.status : t('录用已撤销'),
      date: last([...d.ms.map((m) => m.on_date), ...d.subs.map((x) => x.submitted_on), a?.accept_on, a?.publish_on]) ?? (s ? day(s.cycle) : null),
      score: [...d.subs].reverse().find((x) => x.mean_overall != null), open: !live && s?.status === 'review', done: !!live };
  });
  return { articles: articles.sort((x, y) => Number(x.rel === 'prior') - Number(y.rel === 'prior') || (y.date ?? '').localeCompare(x.date ?? '')), loose: loose.sort(sortDesc) };
}
export const scoreText = (a: Article) => (a.score ? `${Number(a.score.mean_overall)} / ${Number(a.score.scale)}` : a.open ? t('未出分') : '—');
// 目录里的一句：在审几篇、录用几篇
export function articlesText(xs: Article[]) {
  const self = xs.filter((x) => x.rel === 'self'), open = self.filter((x) => x.open).length, done = self.filter((x) => x.done).length;
  if (self.length === 0) return xs.length > 0 ? t('前作 {n} 篇', { n: xs.length }) : t('没有稿件');
  return [open > 0 && t('在审 {n} 篇', { n: open }), done > 0 && t('录用 {n} 篇', { n: done })].filter(Boolean).join(' · ') || t('{n} 篇稿件', { n: self.length });
}
