// 课题页（改版 12-16）用到的几块：页头的经费概况、下属研究单元列表（每行状态和本期推进小环）、里程碑时间线。
// 课题管钱和里程碑，研究单元管迭代。金额一律中性色；朱红只给进度（执行条、推进小环）和选中。
// 数据都取已有的视图：line_exec / budget_line（经费）、research_unit、unit_progress、unit_status（单元）、milestone（里程碑）。
import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import { useViews, type Milestone, type ResearchUnit } from '../../api';
import { day, money } from '../../ui';
import { UNIT_STATUS, unitHref } from '../../unitBasics';
import { kindText } from '../../milestones';
import { milestone as lastMilestone } from '../../pages/Research';
import type { UnitProgress } from '../../unitProgress';
import { go as navigate } from '../../bridge';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { ProgressRing, SwipeRow } from '../kit';
import { Group, GroupNone, GroupRow } from '../group';

const path = (href: string) => href.replace(/^#/, '');

// ---------- 经费概况：预算、已用、可用，下面一条执行条（已入账、已承诺、可用） ----------
export function FundSummary({ year, run, budget, used, actual, cap, empty }: { year: number | null; run: boolean; budget: number; used: number; actual: number; cap?: number; empty?: ReactNode }) {
  const committed = Math.max(used - actual, 0), avail = budget - used;
  const cells: [string, ReactNode, string?][] = [
    [year ? t('{0} 年度预算', { 0: year }) : t('年度预算'), budget > 0 ? money(budget) : t('未填报')],
    [t('已用'), run ? money(used) : '—', run ? t('含已承诺 {0}', { 0: money(committed) }) : t('下达后开始执行')],
    [t('可用'), run ? money(avail) : '—', cap != null ? t('上限 {0}', { 0: money(cap) }) : undefined],
  ];
  return (
    <Group className="px-3.5 py-3">
      <dl className="grid grid-cols-3 gap-3">
        {cells.map(([k, v, f]) => (
          <div key={k} className="min-w-0">
            <dt className="truncate text-small text-muted-foreground">{k}</dt>
            <dd className="mt-0.5 truncate text-title font-semibold tabular-nums tracking-tight">{v}</dd>
            {f && <dd className="truncate text-small text-muted-foreground tabular-nums">{f}</dd>}
          </div>
        ))}
      </dl>
      {run && budget > 0 ? (
        <div className="mt-3">
          <div className="flex h-1.5 overflow-hidden rounded-full bg-[var(--zz-fill-2)]" role="img" aria-label={t('已入账 {0}，已承诺 {1}，可用 {2}', { 0: money(actual), 1: money(committed), 2: money(avail) })}>
            {actual > 0 && <i className="block h-full bg-brand" style={{ flex: `${actual} ${actual} 0` }} />}
            {committed > 0 && <i className="block h-full bg-brand/35" style={{ flex: `${committed} ${committed} 0` }} />}
            {avail > 0 && <i className="block h-full" style={{ flex: `${avail} ${avail} 0` }} />}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3 text-small text-muted-foreground tabular-nums">
            <span className="inline-flex items-center gap-1"><i aria-hidden className="inline-block size-2 rounded-full bg-brand" />{t('已入账 {0}', { 0: money(actual) })}</span>
            <span className="inline-flex items-center gap-1"><i aria-hidden className="inline-block size-2 rounded-full bg-brand/35" />{t('已承诺 {0}', { 0: money(committed) })}</span>
          </div>
        </div>
      ) : empty ? <p className="mt-2 text-small text-muted-foreground">{empty}</p> : null}
    </Group>
  );
}

// ---------- 下属研究单元：每行状态和本期推进小环；手机上左滑出「里程碑」「打开」 ----------
// 本期推进取 unit_progress：只有单元的负责人、名单里的人、所属课题的负责人和中心负责人读得到（0626）；读不到的那一行不画环，只写本期双周表登没登（research_unit；取消登记以后写阶段稿交没交）
export function progressOf(p: UnitProgress) {
  const counted = [...(p.biweekly_on ? [p.biweekly] : []), p.bound ? p.commits > 0 : false, ...(p.seminars === 0 ? [] : [p.discussed])];
  return { done: counted.filter(Boolean).length, n: counted.length };
}
export function TopicUnitList({ rows, prog, stalled, extra, empty }: {
  rows: ResearchUnit[]; prog: Map<string, UnitProgress>; stalled: Set<string>; extra?: (u: ResearchUnit) => ReactNode; empty: ReactNode;
}) {
  const mobile = useIsMobile();
  if (rows.length === 0) return <Group><GroupNone>{empty}</GroupNone></Group>;
  return (
    <Group>
      {rows.map((u) => {
        const p = prog.get(u.id), live = u.unit_status === 'active';
        const pg = p ? progressOf(p) : null;
        const ring = !live ? <span aria-hidden className="size-7 shrink-0" />
          : pg ? <ProgressRing value={pg.n ? pg.done / pg.n : 0} size={28} stroke={3} label={t('{0}：本期推进 {1} 项做了 {2} 项', { 0: u.name, 1: pg.n, 2: pg.done })} />
          : <span title={t('本期推进只有单元名单里的人、课题负责人和中心负责人看得到')} className="flex size-7 shrink-0 items-center justify-center rounded-full border-[1.5px] border-dashed border-[var(--zz-label-3)] text-[10px] text-muted-foreground">—</span>;
        const sub = [u.owner_name ?? '—', live ? (pg ? t('本期 {0}/{1}', { 0: pg.done, 1: pg.n }) : u.biweekly_ended ? (u.snapshot_in ? t('本期阶段稿已交') : t('本期阶段稿未交')) : u.biweekly_in ? t('本期双周表已登') : t('本期双周表未登')) : '', lastMilestone(u)].filter(Boolean).join(' · ');
        const body = (
          <a href={path(unitHref(u.id))} data-unit={u.id} className={cn('flex min-h-14 items-center gap-3 px-3.5 py-2.5 hover:bg-[var(--zz-fill)]/60', u.unit_status === 'ended' && 'opacity-60')}>
            {ring}
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2"><span className="shrink-0 font-mono text-small text-muted-foreground">{u.code}</span><b className="truncate font-medium">{u.name}</b></span>
              <span className="block truncate text-small text-muted-foreground">{sub}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {extra?.(u)}
              {live && stalled.has(u.id) && <span className="rounded-full bg-[var(--zz-fill)] px-2 py-0.5 text-small">{t('停滞')}</span>}
              {live && u.recruiting && <span className="hidden text-small text-muted-foreground sm:inline">{t('在招募')}</span>}
              <span className="text-small text-muted-foreground">{UNIT_STATUS[u.unit_status]}</span>
              <ChevronRight aria-hidden className="size-4 text-[var(--zz-label-3)]" />
            </span>
          </a>
        );
        return (
          <div key={u.id} className="border-b border-[var(--zz-sep)] last:border-b-0">
            {mobile ? <SwipeRow actions={[{ label: t('里程碑'), onClick: () => navigate(unitHref(u.id, 'outcome')) }, { label: t('打开'), primary: true, onClick: () => navigate(unitHref(u.id)) }]}>{body}</SwipeRow> : body}
          </div>
        );
      })}
    </Group>
  );
}

// ---------- 里程碑时间线：下属研究单元的开题、完整稿、投稿、评审、录用、发表，从近到远 ----------
const sortDesc = (a: Milestone, b: Milestone) => day(b.sort_on).localeCompare(day(a.sort_on)) || b.kind_ord - a.kind_ord || b.created_at.localeCompare(a.created_at);
// 到了的点（录用、发表）用朱红实心点，其余空心灰点
const REACHED = new Set<Milestone['kind']>(['accept', 'publish']);
export function MilestoneTimeline({ topicId, limit = 8 }: { topicId: string; limit?: number }) {
  const { data } = useViews<{ ms: Milestone[] }>({ ms: ['milestone', { topic_id: topicId }] }, topicId);
  const [all, setAll] = useState(false);
  if (!data) return <Group><GroupNone>{t('加载中…')}</GroupNone></Group>;
  const rows = data.ms;
  const sorted = [...rows].sort(sortDesc);
  const shown = all ? sorted : sorted.slice(0, limit);
  if (sorted.length === 0) return <Group><GroupNone>{t('本课题的研究单元还没有里程碑。投稿、评审、录用、发表都会打在这里。')}</GroupNone></Group>;
  return (
    <Group>
      <ol aria-label={t('里程碑时间线')} className="relative py-1">
        {shown.map((m, i) => (
          <li key={m.id} className="relative flex gap-3 px-3.5 py-2">
            <span aria-hidden className="relative flex w-3 shrink-0 justify-center">
              {i < shown.length - 1 && <i className="absolute top-3.5 -bottom-4 w-px bg-[var(--zz-sep-2)]" />}
              <i className={cn('mt-1.5 block size-2.5 rounded-full', REACHED.has(m.kind) ? 'bg-brand' : 'border-[1.5px] border-[var(--zz-label-3)] bg-card')} />
            </span>
            <a href={path(unitHref(m.project_id, 'outcome'))} className="min-w-0 flex-1 hover:underline-offset-2">
              <span className="flex items-baseline gap-2">
                <b className="font-medium">{kindText(m)}{m.venue ? ` · ${m.venue}` : ''}{m.cycle ? ` ${String(m.cycle).slice(0, 7)}` : ''}</b>
                <span className="ml-auto shrink-0 text-small text-muted-foreground tabular-nums">{m.on_date ? day(m.on_date) : t('日期未登')}</span>
              </span>
              <span className="block truncate text-small text-muted-foreground">{m.code} {m.name}{m.submission_title ? ` · ${m.submission_title}` : ''}</span>
            </a>
          </li>
        ))}
      </ol>
      {sorted.length > limit && <GroupRow className="justify-center py-1"><Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setAll(!all)}>{all ? t('收起') : t('全部 {n} 个', { n: sorted.length })}</Button></GroupRow>}
    </Group>
  );
}
