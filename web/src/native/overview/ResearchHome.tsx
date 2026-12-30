// 后台 › 研究 的总览（/s-research）：四个数、两张图、两个短列表。数和目录（/research/all）用同一份算法（research/stage.ts），点一个数到的列表正好是那几行。
import { useViews, type Achievement, type Me, type Project, type ResearchUnit, type Submission } from '../../api';
import { day, today } from '../../base';
import { t } from '../../i18n';
import { bjAt } from '../../mainTask';
import { hostsUnits } from '../../hosts';
import { researchHref, topicHref } from '../../nav';
import type { ArrCycle } from '../../arr';
import { useToolbar } from '@/app/Toolbar';
import { Columns, Empty, Group, ListRow, Loading, Page, Rows, SectionHead, Stats } from '../kit';
import { isAuthor, poolAt, type ArrReg } from '../outcome/arrText';
import { dirCount, dirMatch, yearsOf, type DirFilter } from '../research/stage';
import { daysTo, Half, lastPeriods, md, periodEnd, Two } from './parts';

export type ResearchViews = { units: ResearchUnit[]; subs: Submission[]; achs: Achievement[]; regs: ArrReg[] };
export const RESEARCH_VIEWS = { units: ['research_unit'], subs: ['submission'], achs: ['achievement'], regs: ['arr_registration'] } as { [K in keyof ResearchViews]: [string] };
/** 总览和研究总览的四个数 */
export function researchNumbers(d: ResearchViews) {
  const years = yearsOf(d), year = Number(today().slice(0, 4)), n = (f: DirFilter, y = year) => dirCount(f, d.units, years, y);
  // 每个会几篇：ARR 各轮算一个会
  const venues = new Map<string, number>(); for (const u of d.units.filter((x) => dirMatch('review', x, [], year))) { const v = /\barr\b/i.test(u.stage_venue ?? '') ? 'ARR' : (u.stage_venue ?? '').replace(/ \d{4}(-\d\d)?$/, ''); venues.set(v, (venues.get(v) ?? 0) + 1); }
  return { active: n('all'), given: n('in'), review: n('review'), year: n('year'), lastYear: n('year', year - 1), unbound: n('unbound'), venues: [...venues].sort((a, b) => b[1] - a[1]) };
}
/** 等中心负责人定审稿人的申请，一个投稿池一行 */
export const waitReviewer = (regs: ArrReg[], pool: string) => regs.filter((r) => r.cycle === pool && r.steps.state === 'sponsor' && !isAuthor(r.reviewer_mode)).length;

type Views = ResearchViews & { cycles: ArrCycle[]; projects: Project[]; periods: { period_start: string; n: number }[] };
export function ResearchHome({ me }: { me: Me }) {
  const all = me.role === 'director';   // 只有中心负责人读得到全部申请；别人只读得到自己的，篇数不写
  const { data, error } = useViews<Views>({ ...RESEARCH_VIEWS, cycles: ['arr_cycle'], projects: ['project'], periods: ['draft_period'] } as unknown as { [K in keyof Views]: [string] });
  const start = data?.units[0] ? day(data.units[0].period_start) : '';
  useToolbar({ status: start ? t('本期 {0} 到 {1}', { 0: md(start), 1: md(periodEnd(start)) }) : undefined }, [start]);
  if (!data) return <Loading error={error} rows={5} />;
  const n = researchNumbers(data), now = today(), live = data.units.filter((u) => u.unit_status === 'active'), topics = new Set(live.map((u) => u.topic_id));
  const per = new Map(data.periods.map((p) => [day(p.period_start), p.n]));
  const byTopic = data.projects.filter((p) => p.layer !== 'paper' && p.active && hostsUnits(p)).map((p) => { const us = live.filter((u) => u.topic_id === p.id); return { key: p.id, label: p.name, code: p.code, max: us.length, value: us.filter((u) => u.snapshot_in).length, href: topicHref(p.id, 'units') }; })
    .filter((x) => x.max > 0).sort((a, b) => b.max - a.max || a.code.localeCompare(b.code)).slice(0, 6);
  const pools = data.cycles.filter((c) => !c.over && c.deadline && Date.parse(c.deadline) > Date.now()).sort((a, b) => a.deadline!.localeCompare(b.deadline!)).slice(0, 5);
  const waits = data.cycles.filter((c) => c.live).map((c) => ({ c, n: waitReviewer(data.regs, c.name) })).filter((x) => x.n > 0);
  const to = (f: DirFilter) => researchHref('dir', f === 'all' ? '' : f);
  return <Page wide>
    <Stats items={[
      { label: t('在做的研究单元'), value: n.active, sub: t('{0} 个课题', { 0: topics.size }), href: to('all') },
      { label: t('本期已交阶段稿'), value: `${n.given}/${n.active}`, bar: [n.given, n.active], sub: start && t('到 {0} 截止', { 0: md(periodEnd(start)) }), href: to('in') },
      { label: t('在审'), value: n.review, sub: n.venues.map(([v, k]) => `${v} ${k}`).join(' · ') || undefined, href: to('review') },
      { label: t('今年录用'), value: n.year, sub: t('去年 {0}', { 0: n.lastYear }), href: to('year') }]} />
    <Two>
      <Half><SectionHead note={t('近 6 期')}>{t('每期交了多少份')}</SectionHead>
        <Columns label={t('每期交了多少份')} empty={t('还没有交过阶段稿。')} items={start ? lastPeriods(start).map((p) => ({ key: p, label: md(p), value: p === start ? n.given : per.get(p) ?? 0, now: p === start, href: p === start ? to('in') : undefined })) : []} /></Half>
      <Half><SectionHead note={byTopic.length === 6 ? t('研究单元最多的 6 个') : undefined}>{t('各课题本期已交')}</SectionHead><Rows label={t('各课题本期已交')} items={byTopic} /></Half>
      <Half><SectionHead note={t('北京时间')}>{t('近期截稿')}</SectionHead>
        {pools.length ? <Group>{pools.map((c) => <ListRow key={c.name} title={c.title} sub={[bjAt(c.deadline!), all && t('{0} 篇', { 0: data.regs.filter((r) => r.cycle === c.name && r.live && ['pending', 'approved', 'returned'].includes(r.status)).length })].filter(Boolean).join(' · ')} value={t('还有 {0} 天', { 0: Math.max(0, daysTo(bjDate(c.deadline!), now)) })} href={`#${poolAt(c.name)}`} />)}</Group> : <Empty>{t('现在没有开着的投稿池。')}</Empty>}</Half>
      <Half><SectionHead>{t('要看一下的')}</SectionHead>
        {n.unbound > 0 || waits.length > 0 ? <Group>{n.unbound > 0 && <ListRow title={t('没有绑定 Aldine 的研究单元')} value={n.unbound} href={to('unbound')} />}
          {waits.map(({ c, n: k }) => <ListRow key={c.name} title={t('等分配审稿人的投稿')} sub={c.title} value={k} href={`#${poolAt(c.name)}?step=2`} />)}</Group> : <Empty>{t('没有。')}</Empty>}</Half>
    </Two>
  </Page>;
}
const bjDate = (v: string) => new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
