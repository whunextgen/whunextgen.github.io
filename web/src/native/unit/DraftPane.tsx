// 稿子（12-23 第二次审）：研究单元页的主角。最上面是本期阶段稿和本期推进，下面依次是历次阶段稿、质疑、审阅意见。
// 质疑只列内容：不组队，也没有回应流程；以前组过队、已有结果的，点进去还能看当时的记录。
import type { ReactNode } from 'react';
import { rpc, type BiweeklyReport, type BiweeklyStatus, type Me, type Project } from '../../api';
import { day } from '../../ui';
import { t } from '../../i18n';
import { PITCH, periodOf, sessionOf, type Pitch, type Query, type Snapshot } from '../../iterate';
import type { UnitProgress } from '../../unitProgress';
import { viewsInZhengze } from '../../pdfview';
import { addDays } from '../../token';
import { bwStage } from '../../pages/Biweekly';
import { today } from '../../ui';
import { ExternalLink } from 'lucide-react';
import { cn } from 'cn';
import { buttonVariants } from '@/components/ui/button';
import { CheckCircle } from '../kit';
import { Group, GroupRow } from '../group';
import { DataTable } from '../table';
import { Blank, Btn, Facts, PaneHead, SectionHead } from '../split';
import { ClaimNames, type Act, type Stall } from './parts';

export interface ReviewNote { id: string; snapshot_id: string; project_id: string; seq: number; author_id: string; author_name: string; day: string; body: string; adopted_at: string | null; can_adopt: boolean }
// 期次两周一期，自 2026-11-23 起为第 1 期
export const periodNo = (p: string) => Math.round((Date.parse(`${day(p)}T00:00:00Z`) - Date.parse('2026-11-23T00:00:00Z')) / (14 * 864e5)) + 1;
const md = (d: string) => day(d).slice(5);
const span = (p: string) => t('第 {n} 期 · {0} 至 {1}', { n: periodNo(p), 0: md(p), 1: md(addDays(day(p), 13)) });
// 双周表登记到 2026-12-21 那一期为止（12-23 定）。库里还没有截止的口径，这里先按期次收起
export const BIWEEKLY_END = '2027-01-04';

export interface DraftData { r: Project; me: Me; live: boolean; onRoster: boolean; snaps: Snapshot[]; cur?: Snapshot; canEditCur: boolean; pitches: Pitch[]; bw?: BiweeklyStatus; prog?: UnitProgress; stall: Stall; onSnap: (s?: Snapshot) => void; onReport: () => void; reload: () => void }

// 本期阶段稿：手机的目录上面也放这一块
export function CurrentDraft({ r, live, onRoster, cur, canEditCur, pitches, prog, onSnap, reload }: DraftData) {
  const mine = cur ? pitches.filter((x) => x.snapshot_id === cur.id) : [];
  return <section>
    <SectionHead note={span(periodOf(today()))}>{t('本期阶段稿')}</SectionHead>
    <Group>
      {!cur ? <p className="px-4 py-5 text-body text-muted-foreground">{!live ? t('只有进行中的研究单元交阶段稿。') : t('本期未交。')}</p> : <div className="space-y-3 px-4 py-4">
        <div>
          <div className="text-title font-semibold">{t('第 {seq} 次阶段稿', { seq: cur.seq })}</div>
          <p className="text-sub text-muted-foreground tabular-nums">{[t('{0} 提交', { 0: md(cur.submitted_at) }), cur.authors.map((a) => a.name).join(t('、')), cur.aldine_commit && t('Aldine 版本 {0}', { 0: cur.aldine_commit.slice(0, 7) })].filter(Boolean).join(' · ')}</p>
        </div>
        {cur.note && <p className="whitespace-pre-wrap">{cur.note}</p>}
        <p className="text-sub text-muted-foreground">{mine.length === 0 ? t('还没有申请在专题会上报告。') : mine.map((x) => t('{0}专题会：{1}', { 0: x.seminar_name, 1: [sessionOf(x), PITCH[x.status][1]].filter(Boolean).join(' · ') })).join(t('；'))}</p>
        <div className="flex flex-wrap gap-2">
          <Btn href={`#/snapshot/${cur.id}`}>{t('看稿子和批注')}</Btn>
          {!viewsInZhengze(cur) && <a className={buttonVariants({ variant: 'secondary' })} href={cur.link} target="_blank" rel="noreferrer">{t('打开原稿')}<ExternalLink aria-hidden /></a>}
          {live && onRoster && canEditCur && <Btn onClick={() => onSnap(cur)}>{t('改阶段稿')}</Btn>}
          {live && onRoster && <Btn href="#/iterate">{t('申请报告')}</Btn>}
        </div>
      </div>}
      {onRoster && prog && <ClaimNames unit={r.id} names={prog.unclaimed} onDone={reload} />}
    </Group>
  </section>;
}

function Progress({ prog: p, bw, stall, pitches, cur, onReport }: DraftData & { prog: UnitProgress }) {
  const names = p.authors.length <= 3 ? p.authors.join(t('、')) : t('{0} 等 {1} 人', { 0: p.authors.slice(0, 3).join(t('、')), 1: p.authors.length });
  const seminar = cur ? [...new Set(pitches.filter((x) => x.snapshot_id === cur.id).map((x) => x.seminar_name))].join(t('、')) : '';
  const fill = !!bw?.can_fill && !!bw.open;
  const rows: { k: string; label: string; on: boolean | null; sub?: string; right: ReactNode }[] = [
    ...(day(p.period_start) < BIWEEKLY_END ? [{ k: 'biweekly', label: t('双周表'), on: p.biweekly, sub: fill && !p.biweekly ? t('今天登记，24:00 截止') : undefined,
      right: fill ? <Btn onClick={onReport}>{p.biweekly ? t('改双周表') : t('登双周表')}</Btn> : p.biweekly ? t('已登记') : t('未登记') }] : []),
    { k: 'aldine', label: t('Aldine 提交'), on: p.bound && p.commits > 0, sub: p.commits > 0 ? names : p.bound ? undefined : t('先在「基本信息」绑定 Aldine 项目'), right: p.bound ? t('{n} 次', { n: p.commits }) : t('未绑定') },
    { k: 'seminar', label: t('专题会讨论'), on: p.seminars === 0 ? null : p.discussed, sub: p.seminars === 0 ? undefined : seminar || undefined, right: p.seminars === 0 ? t('本期没有研讨会，不计') : p.discussed ? t('已讨论') : t('未讨论') },
  ];
  const counted = rows.filter((x) => x.on !== null), done = counted.filter((x) => x.on).length;
  return <section id="sec-biweekly">
    <SectionHead note={`${done} / ${counted.length}`}>{t('本期推进')}</SectionHead>
    <Group>{rows.map((x) => <GroupRow key={x.k}>
      {x.on === null ? <span aria-hidden className="size-[22px] shrink-0 rounded-full border-[1.5px] border-dashed border-[var(--zz-label-3)]" /> : <CheckCircle checked={x.on} label={x.label} />}
      <span className={cn('min-w-0 flex-1', x.on === null && 'text-muted-foreground')}>{x.label}{x.sub && <span className="block text-small text-muted-foreground">{x.sub}</span>}</span>
      <span className="shrink-0 text-right text-sub text-muted-foreground tabular-nums">{x.right}</span>
    </GroupRow>)}</Group>
    {(stall !== 'active' || !p.ok) && <p className="mt-1.5 px-1 text-small text-muted-foreground">{stall === 'terminate' ? t('连续停滞已满规定期数，已送中心负责人决定是否终止；本期都做到即撤下。') : stall === 'stalled' ? t('本期停滞，不带到下一期。') : t('都做到才算本期有推进。')}</p>}
  </section>;
}

type Row = { id: string; period: string; s?: Snapshot };
export function DraftPane({ d, base, item, reps, queries, notes, act }: { d: DraftData; base: string; item?: string; reps: BiweeklyReport[]; queries: Query[]; notes: ReviewNote[]; act: (a: Act) => void }) {
  const per = periodOf(today()), first = d.snaps.length ? day(d.snaps[d.snaps.length - 1].period_start) : null, rows: Row[] = [];
  // 每期一行，没交的也占一行；本期还没交的上面已经写了。同一期有两份的（并入的本人稿件）各占一行
  if (first) for (let p = per; p >= first; p = addDays(p, -14)) {
    const inP = d.snaps.filter((x) => day(x.period_start) === p);
    if (inP.length) rows.push(...inP.map((s) => ({ id: s.id, period: p, s }))); else if (p !== per) rows.push({ id: p, period: p });
  }
  const asked = (s: Snapshot) => queries.filter((q) => q.snapshot_seq === s.seq && !q.parent_id).length, again = (s: Snapshot) => queries.filter((q) => q.snapshot_seq === s.seq && q.parent_id).length;
  const met = (s: Snapshot) => { const ps = d.pitches.filter((x) => x.snapshot_id === s.id); return ps.some((x) => x.status === 'closed') ? t('讨论过') : ps.some((x) => x.status === 'accepted') ? t('已排上') : ''; };
  const name = (x: Row) => (x.s ? `${t('第 {seq} 次阶段稿', { seq: x.s.seq })}${x.s.title ? ` · ${x.s.title}` : ''}` : t('未交'));
  const qs = [...queries].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at)), kept = (q: Query) => q.status === 'resolved' || q.team.length > 0;
  const count = (s: Snapshot) => `${t('{n} 条', { n: asked(s) })}${again(s) ? t('（再次提出 {n}）', { n: again(s) }) : ''}`;
  // 一份双周表：地址 w-<编号>
  const w = item?.startsWith('w-') ? reps.find((x) => x.id === item.slice(2)) : undefined;
  if (w) return <div key={item}>
    <PaneHead title={t('第 {n} 期双周表', { n: periodNo(w.period_start) })} sub={[`${day(w.period_start)} – ${day(w.period_end)}`, w.updated_by_name ?? w.submitted_by_name].filter(Boolean).join(' · ')} back={{ label: t('稿子'), href: base }} />
    <Facts rows={[[t('写作进度'), bwStage(w.stage)], [t('问题'), w.question], [t('结果'), w.done], [t('改变的判断'), w.changed_judgment], [t('遇到的问题'), w.issues], [t('分工'), w.division], [t('下一轮'), w.next_plan]]} />
  </div>;
  return <div>
    <PaneHead title={t('稿子')} />
    <div className="[&>section:first-child>div:first-child]:mt-0"><CurrentDraft {...d} /></div>
    {d.live && d.prog && <Progress {...d} prog={d.prog} />}

    <SectionHead note={d.snaps.length ? t('{n} 次', { n: d.snaps.length }) : undefined}>{t('历次阶段稿')}</SectionHead>
    {rows.length === 0 ? <Blank action={d.live && d.onRoster && !d.cur ? <Btn onClick={() => d.onSnap()}>{t('交第一次阶段稿')}</Btn> : undefined}>{t('还没有交过阶段稿。')}</Blank>
      : <DataTable label={t('历次阶段稿')} rows={rows} id={(x) => x.id} href={(x) => (x.s ? `#/snapshot/${x.s.id}` : undefined)} initial={['period', 'desc']} cols={[
        { key: 'name', label: t('阶段稿'), main: true, cell: (x) => (x.s ? name(x) : <span className="text-muted-foreground">{name(x)}</span>), sort: (x) => x.s?.seq },
        { key: 'period', label: t('期次'), cell: (x) => t('第 {n} 期 · {0}', { n: periodNo(x.period), 0: md(x.period) }), sort: (x) => x.period },
        { key: 'ver', label: t('版本'), wide: true, cell: (x) => (x.s ? x.s.aldine_commit ? <code className="font-mono text-small">{x.s.aldine_commit.slice(0, 7)}</code> : t('链接') : '') },
        { key: 'met', label: t('研讨会'), cell: (x) => (x.s ? met(x.s) || '—' : ''), sort: (x) => (x.s ? met(x.s) : null) },
        { key: 'q', label: t('质疑'), right: true, cell: (x) => (x.s ? count(x.s) : ''), sort: (x) => (x.s ? asked(x.s) : null) },
      ]} phone={(x) => ({ title: name(x), sub: [t('第 {n} 期 · {0}', { n: periodNo(x.period), 0: md(x.period) }), x.s && met(x.s)].filter(Boolean).join(' · '), value: x.s && asked(x.s) ? t('质疑 {n} 条', { n: asked(x.s) }) : '' })} />}

    <SectionHead note={qs.length ? t('{n} 条', { n: qs.length }) : undefined}>{t('质疑')}</SectionHead>
    {qs.length === 0 ? <Blank>{t('还没有质疑。阶段稿在专题会上讨论后，质疑列在这里。')}</Blank>
      : <DataTable label={t('质疑')} rows={qs} id={(q) => q.id} href={(q) => (kept(q) ? `#/query/${q.id}` : undefined)} initial={['on', 'desc']} cols={[
        { key: 'body', label: t('质疑'), main: true, cell: (q) => <>{q.body}{q.again > 0 && <span className="block text-small text-muted-foreground">{t('再次提出 {again} 次', { again: q.again })}</span>}</> },
        { key: 'axis', label: t('理据体用'), cell: (q) => <span className="whitespace-nowrap">{q.axis_label}</span>, sort: (q) => q.axis_label },
        { key: 'who', label: t('提出'), wide: true, cell: (q) => <>{q.raised_by_name ?? '—'}{q.seminar_name && <span className="block text-small">{q.seminar_name}</span>}</>, sort: (q) => q.raised_by_name },
        { key: 'snap', label: t('阶段稿'), cell: (q) => <span className="whitespace-nowrap">{t('第 {seq} 次', { seq: q.snapshot_seq })}</span>, sort: (q) => q.snapshot_seq },
        { key: 'on', label: t('日期'), right: true, cell: (q) => md(q.recorded_at), sort: (q) => q.recorded_at },
      ]} phone={(q) => ({ title: q.body, sub: [q.axis_label, q.raised_by_name, t('第 {seq} 次阶段稿', { seq: q.snapshot_seq })].filter(Boolean).join(' · ') })} />}

    {notes.length > 0 && <><SectionHead note={t('{n} 条', { n: notes.length })}>{t('审阅意见')}</SectionHead>
      <Group>{[...notes].sort((a, b) => b.day.localeCompare(a.day)).map((n) => <GroupRow key={n.id} className="items-start py-2.5">
        <span className="min-w-0 flex-1"><span className="block whitespace-pre-wrap">{n.body}</span><span className="block text-small text-muted-foreground">{[n.author_name, day(n.day), t('第 {seq} 次阶段稿', { seq: n.seq })].join(' · ')}</span></span>
        {n.adopted_at ? <span className="shrink-0 text-sub text-muted-foreground">{t('已采纳')}</span> : n.can_adopt && <Btn onClick={() => act({ title: t('采纳审阅意见'), submitLabel: t('采纳'), hint: t('采纳后记入审阅人的「利」；可在下一次研讨会上作为质疑提出。'), fields: [], run: () => rpc('adopt_review', { id: n.id }) })}>{t('采纳')}</Btn>}
      </GroupRow>)}</Group></>}

    {reps.length > 0 && <><SectionHead note={t('登到 {0} 那一期为止', { 0: addDays(BIWEEKLY_END, -14) })}>{t('双周表')}</SectionHead>
      <DataTable label={t('双周表')} rows={reps} id={(x) => x.id} href={(x) => `${base}/w-${x.id}`} initial={['period', 'desc']} cols={[
        { key: 'period', label: t('期次'), main: true, cell: (x) => t('第 {n} 期 · {0}', { n: periodNo(x.period_start), 0: md(x.period_start) }), sort: (x) => day(x.period_start) },
        { key: 'stage', label: t('写作进度'), cell: (x) => bwStage(x.stage), sort: (x) => x.stage }, { key: 'who', label: t('登记人'), right: true, cell: (x) => x.updated_by_name ?? x.submitted_by_name ?? '—' },
      ]} phone={(x) => ({ title: t('第 {n} 期 · {0}', { n: periodNo(x.period_start), 0: md(x.period_start) }), sub: x.updated_by_name ?? x.submitted_by_name ?? undefined, value: bwStage(x.stage) })} /></>}
  </div>;
}
