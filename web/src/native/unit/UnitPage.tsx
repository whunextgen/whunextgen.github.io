// 研究单元主页（原生页面，shadcn/ui）：/unit/<编号>[/<标签>]。课题管钱（预算行只在课题上），研究单元管迭代：稿子、币、资源。
// 数据、权限、接口调用与旧页面（pages/Unit.tsx）相同：页头、状态、基本项、本期推进、名单、迭代历史、标签切换都是原生的；
// 较大的旧组件（双周表登记、阶段稿、迭代、里程碑、评审、ARR、招募、代币、集群、设备、申领）原样放在 Legacy 容器里。
// 双周表（第二轮整理第 4 步）在「本期」一栏登记；/unit/<编号>/biweekly 打开「本期」并滚到这一节
import { useEffect, useState, type ReactNode } from 'react';
import { FileText, PenLine, ClipboardList } from 'lucide-react';
import { cn } from 'cn';
import { useViews, rpc, type ApiGrant, type BiweeklyReport, type BiweeklyStatus, type Me, type PeoplePick, type PersonPick, type Project, type ProjectAllocation, type ProjectAsset, type ProjectMember, type Req, type ResourceRequest, type UnitExec } from '../../api';
import { day, num, scrollToAnchor, today } from '../../ui';
import { unitHref, type UnitTab } from '../../unitBasics';
import { PITCH, UnitIterate, periodOf, type Pitch, type Query, type SnapPdf, type Snapshot } from '../../iterate';
import { SnapshotDialog } from '../../aldine';
import type { UnitProgress } from '../../unitProgress';
import { SnapshotOpen } from '../../pdfview';
import { UnitReviews } from '../../review';
import { UnitArr } from '../../arr';
import { UnitMilestones } from '../../milestones';
import { UnitRecruit } from '../../select';
import { UnitCluster, UnitToken, addDays, type UnitShare } from '../../token';
import { BiweeklyHistory, ReportForm, aldineLinkOf, bwMissed, bwStage } from '../../pages/Biweekly';
import { ProjectAllocs, ProjectAssets, ResReqList } from '../../pages/Project';
import { ProjectStaffActs } from '../../pages/Projects';
import { ObjectEvents } from '../../objectEvents';
import { researchHref, topicHref } from '../../nav';
import { go as navTo } from '../../bridge';
import { t, tn } from '../../i18n';
import { Legacy } from '@/components/legacy';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ActDialog, Empty, Loading, StatusBadge } from '../kit';
import { BasicsCard, ClaimNames, Members, Progress, Spend, StatusSteps, UnitStatusBadge, type Act } from './parts';

const TABS: [UnitTab, string][] = [['now', t('本期')], ['history', t('迭代历史')], ['outcome', t('里程碑与成果')], ['roster', t('名单与招募')], ['resource', t('资源与代币')]];
// 期次两周一期，自 2026-11-23 起为第 1 期
const periodNo = (p: string) => Math.round((Date.parse(`${day(p)}T00:00:00Z`) - Date.parse('2026-11-23T00:00:00Z')) / (14 * 864e5)) + 1;

function Section({ id, title, sub, children, className }: { id?: string; title: ReactNode; sub?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card id={id} className={cn('scroll-mt-28', className)}>
      <CardHeader><CardTitle className="flex flex-wrap items-center gap-2">{title}{sub && <span className="text-xs font-normal text-muted-foreground">{sub}</span>}</CardTitle></CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}

export function NativeUnitPage({ me, id, tab: tab0 }: { me: Me; id: string; tab: string }) {
  const f = { project_id: id };
  const { data, error, reload } = useViews<{ units: Project[]; members: ProjectMember[]; people: PeoplePick[]; persons: PersonPick[]; shares: UnitShare[]; snaps: Snapshot[]; pitches: Pitch[]; queries: Query[]; spdf: SnapPdf[];
    bw: BiweeklyStatus[]; reps: BiweeklyReport[]; assets: ProjectAsset[]; allocs: ProjectAllocation[]; resreqs: ResourceRequest[]; uexec: UnitExec[]; reqs: Req[]; agrants: ApiGrant[];
    cgrants: { id: string; project_id: string; hours: string; coins: string; bought_by_name: string | null; bought_at: string; expires_on: string | null }[]; uprog: UnitProgress[] }>({
    units: ['project', { id }], members: ['project_member', f], people: ['people_pick'], persons: ['person_pick'], shares: ['unit_share', f], snaps: ['snapshot', f], pitches: ['snapshot_pitch', f], queries: ['query', f], spdf: ['snapshot_pdf'],
    bw: ['biweekly_status', f], reps: ['biweekly_report', f], assets: ['topic_asset', { unit_id: id }], allocs: ['project_allocation', f], resreqs: ['resource_request', f],
    uexec: ['unit_exec', f], reqs: ['request', f], cgrants: ['compute_grant', f], agrants: ['api_grant', f], uprog: ['unit_progress', f],
  }, id);
  const [tab, setTab] = useState<UnitTab>(() => (TABS.some(([k]) => k === tab0) ? tab0 as UnitTab : 'now'));
  const toBw = tab0 === 'biweekly';
  useEffect(() => { if (data && toBw) scrollToAnchor('sec-biweekly'); }, [!!data, toBw]);
  const [act, setAct] = useState<Act | null>(null);
  const [snapFor, setSnapFor] = useState<{ s?: Snapshot } | null>(null);
  if (!data) return <Loading error={error} />;
  const r = data.units[0];
  if (!r) return <div className="py-6"><h1 className="text-xl font-semibold">{t('研究单元')}</h1><Empty>{t('研究单元不存在或无权查看。')}<a className="ml-2 text-brand hover:underline" href="#/research">{t('返回研究目录')}</a></Empty></div>;
  if (r.layer !== 'paper') { location.replace(topicHref(r.id)); return <Loading />; }
  // 切换标签只换地址不重载整页，复制下来的链接直接到这一栏
  const go = (k: UnitTab) => { setTab(k); navTo(unitHref(r.id, k), true); };

  const per = periodOf(today());
  const live = r.unit_status === 'active';
  const snaps = [...data.snaps].sort((a, b) => b.seq - a.seq);
  const cur = snaps.find((x) => day(x.period_start) === per && !x.title);
  const curPitches = cur ? data.pitches.filter((x) => x.snapshot_id === cur.id) : [];
  const onRoster = r.owner_id === me.id || r.member;
  const canSubmit = live && onRoster;
  const canEditCur = !!cur?.can_edit && !curPitches.some((x) => x.status === 'closed');
  const bw = data.bw[0];
  const reps = [...data.reps].sort((a, b) => b.period_start.localeCompare(a.period_start));
  const bwCur = bw ? reps.find((x) => day(x.period_start) === day(bw.period_start)) : undefined;
  const bwLast = bw ? reps.find((x) => day(x.period_start) < day(bw.period_start)) : undefined;
  const roster = (): [string, string][] => {
    const m = data.members.filter((x) => !x.left_on && x.user_id).map((x): [string, string] => [x.user_id!, x.user_name]);
    return r.owner_id && !m.some(([uid]) => uid === r.owner_id) ? [[r.owner_id, r.owner_name ?? t('负责人')], ...m] : m;
  };
  const uploaded = (s?: Snapshot) => !!s && data.spdf.some((x) => x.snapshot_id === s.id && x.source === 'upload' && x.ready);
  const memberCount = data.members.filter((m) => !m.left_on).length;
  const renameAct: Act = { title: t('修改名称：{name}', { name: r.name }), submitLabel: t('保存'),
    hint: t('只改名称，编号 {code}、负责人和{0}不变。{1}', { code: r.code, 0: t('所挂课题'), 1: t('改名后通知所挂课题的负责人。') }),
    fields: [{ name: 'name', label: t('名称'), value: r.name }], run: (v) => rpc('rename_project', { id: r.id, name: v.name }) };

  // ---------- 页头 ----------
  const head = <>
    <nav aria-label={t('位置')} className="pt-5 text-xs text-muted-foreground">
      <a className="hover:text-foreground" href="#/research">{t('研究')}</a> › {r.parent_id ? <a className="hover:text-foreground" href={topicHref(r.parent_id)}>{r.parent_name}</a> : t('未挂课题')} › <span className="font-mono">{r.code}</span>
    </nav>
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2 pb-1 pt-1.5">
      <h1 className="min-w-0 flex-1 text-xl font-semibold leading-snug tracking-tight md:text-2xl">{r.name}</h1>
      <div className="flex items-center gap-2 pt-1"><UnitStatusBadge s={r.unit_status} />{r.mine && live && <Button size="sm" variant="outline" onClick={() => setAct(renameAct)}>{t('修改名称')}</Button>}</div>
    </div>
    <p className="mb-4 text-[13px] text-muted-foreground">{t('研究单元')} · {r.code}{r.owner_name ? t(' · 负责人 {owner_name}', { owner_name: r.owner_name }) : ''}{r.parent_name ? t(' · 课题 {0}', { 0: r.parent_name }) : ''}</p>
    <div className="space-y-4">
      {r.unit_status && <StatusSteps status={r.unit_status} />}
      <BasicsCard unit={r} me={me} onChange={reload} members={memberCount} />
      <Legacy><ProjectStaffActs me={me} r={r} onChange={reload} /></Legacy>
      {(canSubmit || cur || bw?.can_fill) && (
        <div className="flex flex-wrap items-center gap-2">
          {canSubmit && !cur && <Button onClick={() => setSnapFor({})}><FileText />{t('交本期阶段稿')}</Button>}
          {cur && canSubmit && canEditCur && <Button variant="outline" onClick={() => setSnapFor({ s: cur })}><PenLine />{t('改本期阶段稿')}</Button>}
          {cur && <a className={buttonVariants({ variant: 'outline' })} href={`#/snapshot/${cur.id}`}>{t('看本期阶段稿')}</a>}
          {bw?.can_fill && <a className={buttonVariants({ variant: bw.open && !bw.filled ? 'default' : 'outline' })} href={unitHref(r.id, 'biweekly')}><ClipboardList />{bw.open ? t('登双周表') : t('双周表')}</a>}
          {bw?.can_fill && <span className="text-xs text-muted-foreground">{bw.filled ? t('本期双周表已登记') : bw.open ? t('今天是登记日，当天 24:00 截止') : t('下一个登记日 {0}', { 0: day(bw.register_day) })}</span>}
        </div>
      )}
    </div>
    <Tabs value={tab} onValueChange={(v) => go(v as UnitTab)} className="sticky top-13 z-10 -mx-4 mb-4 mt-5 bg-background/90 px-4 py-2 backdrop-blur md:mx-0 md:px-0">
      <div className="overflow-x-auto"><TabsList>{TABS.map(([k, label]) => <TabsTrigger key={k} value={k}>{label}</TabsTrigger>)}</TabsList></div>
    </Tabs>
  </>;

  // ---------- 本期 ----------
  const now = <div className="space-y-4">
    <Section id="sec-snap" title={t('本期阶段稿')} sub={tn('第 {n} 期 · {0} 至 {1}', { n: periodNo(per), 0: per, 1: addDays(per, 13) })}>
      {cur ? <>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <Legacy><SnapshotOpen snap={{ ...cur, title: r.name }} label={tn('第 {seq} 次阶段稿', { seq: cur.seq })} /></Legacy>
          {cur.aldine_commit && <span className="text-xs text-muted-foreground">{tn('Aldine 版本 {0}', { 0: cur.aldine_commit.slice(0, 7) })}</span>}
          <span className="text-xs text-muted-foreground">{t('{0} 提交', { 0: day(cur.submitted_at) })}</span>
        </div>
        <p className="text-[13px] text-muted-foreground">{t('本期有改动的成员：')}{cur.authors.map((a) => a.name).join(t('、')) || '—'}</p>
        {cur.note && <p className="whitespace-pre-wrap text-[13px] text-muted-foreground">{t('本期改了什么：')}{cur.note}</p>}
        <div className="flex flex-wrap gap-2 text-sm">{curPitches.length === 0 ? <span className="text-xs text-muted-foreground">{t('尚未提交报告申请。')}</span>
          : curPitches.map((x) => <span key={x.id} className="inline-flex items-center gap-1.5">{x.seminar_name}<StatusBadge tone={PITCH[x.status][0]}>{PITCH[x.status][1]}</StatusBadge></span>)}</div>
      </> : <Empty>{live ? t('本期尚未提交阶段稿。') : t('只有进行中的研究单元交阶段稿。')}</Empty>}
      <div className="flex flex-wrap gap-2">
        {canSubmit && !cur && <Button size="sm" onClick={() => setSnapFor({})}>{t('交本期阶段稿')}</Button>}
        <a className={buttonVariants({ size: 'sm', variant: 'outline' })} href="#/iterate">{t('到「迭代」提交报告申请')}</a>
      </div>
    </Section>
    <Section id="sec-biweekly" title={<>{t('双周表')}{bw ? bw.filled ? <StatusBadge tone="ok">{t('本期已登记')}</StatusBadge> : bw.open ? <StatusBadge tone="warn">{t('今天是登记日，尚未登记')}</StatusBadge> : <StatusBadge tone="bad">{t('本期逾期未登记')}</StatusBadge> : null}</>}
      sub={bw ? <Legacy>{bwMissed(bw)}</Legacy> : undefined}>
      {data.uprog[0] && <div className="space-y-2 rounded-xl bg-muted/60 p-3">
        <h4 className="text-[13px] font-semibold">{t('本期有推进')}</h4>
        <Progress p={data.uprog[0]} />
        <ClaimNames unit={r.id} names={data.uprog[0].unclaimed} onDone={reload} />
      </div>}
      {!bw ? <Empty>{t('只有进行中的研究单元登记双周表。')}</Empty> : <>
        <p className="text-[13px] text-muted-foreground">{t('双周表只在每期第一天（登记日）登记，当天 24:00 截止，不补登。一期算有推进须双周表、Aldine 提交、专题会讨论三项都满足，已结束的一期不满足即停滞。')}{bw.open ? t('今天是登记日，交上一期的结果和这一期的计划。') : tn('下一个登记日是 {0}。', { 0: day(bw.register_day) })}{bw.last_stage ? t('最近写作进度：{0}。', { 0: bwStage(bw.last_stage) }) : ''}</p>
        {/* 登记：负责人和名单里的人，只在登记日（或经特批的那一期）出登记表；其余日子只看 */}
        {bw.can_fill && bw.open ? <Legacy><ReportForm key={`${r.id}-${day(bw.period_start)}`} unit={bw} period={day(bw.period_start)} cur={bwCur} last={bwLast}
            link={aldineLinkOf(data.snaps, data.spdf, data.members, bw, day(bw.period_start), me.id, r.aldine_main)} onSaved={reload} /></Legacy>
          : bw.can_fill && !bw.filled ? <p className="text-[13px] text-muted-foreground">{t('本期的登记日已过，不能补登。')}</p> : null}
        {reps.length > 0 && !(bw.can_fill && bw.open) && <Legacy><BiweeklyHistory rows={reps.slice(0, 1)} /></Legacy>}
      </>}
      {reps.length > 1 && <Button size="sm" variant="outline" onClick={() => go('history')}>{t('历次登记')}</Button>}
    </Section>
    {live ? <Legacy><UnitIterate unit={r} me={me} /></Legacy> : null}
    <Legacy><ObjectEvents kind="unit" id={r.id} /></Legacy>
  </div>;

  // ---------- 迭代历史：每期一格，从第一份阶段稿那一期到本期 ----------
  const first = snaps.length ? day(snaps[snaps.length - 1].period_start) : null;
  const periods: string[] = [];
  if (first) for (let p = per; p >= first; p = addDays(p, -14)) periods.push(p);
  const history_ = <div className="space-y-4">
    <Section id="sec-history" title={t('迭代历史')} sub={tn('共 {n} 次阶段稿 · 每两周一期', { n: snaps.length })}>
      <p className="text-[13px] text-muted-foreground">{t('每一格是一期：第几次阶段稿、版本、会上记入的质疑数、是否从 Aldine 交。点格子进入那一期的阶段稿页；虚线格是那一期没有交。')}</p>
      {periods.length === 0 ? <Empty>{t('还没有交过阶段稿。')}</Empty> : <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">{periods.map((p) => {
        // 一期通常一份；原来的本人稿件并入时（0304）同一期可能多一份，各占一格
        const inP = snaps.filter((x) => day(x.period_start) === p).sort((x, y) => x.seq - y.seq);
        const label = <span className="text-xs text-muted-foreground">{tn('第 {n} 期 · {0}', { n: periodNo(p), 0: p.slice(5) })}</span>;
        if (inP.length === 0) return <div key={p} className="flex flex-col gap-0.5 rounded-xl border border-dashed p-3">{label}<b className="text-sm font-medium text-muted-foreground">{p === per ? t('本期尚未提交') : t('未交')}</b></div>;
        const bwr = data.reps.find((x) => day(x.period_start) === p);
        return inP.map((s) => {
          const qs = data.queries.filter((q) => q.snapshot_seq === s.seq);
          const ps = data.pitches.filter((x) => x.snapshot_id === s.id);
          const again = qs.filter((q) => q.parent_id).length;
          return <a key={s.id} id={`snap-${s.id}`} href={`#/snapshot/${s.id}`}
            className={cn('flex flex-col gap-1 rounded-xl border bg-card p-3 text-sm transition-colors hover:border-brand/40 hover:bg-brand-soft/40', p === per && 'border-brand/50 ring-1 ring-brand/20')}>
            {label}
            <b className="font-semibold">{tn('第 {seq} 次阶段稿', { seq: s.seq })}{s.title ? ` · ${s.title}` : ''}</b>
            <span className="text-xs">{s.aldine_commit ? <>{t('版本')} <code className="font-mono">{s.aldine_commit.slice(0, 7)}</code></> : <span className="text-muted-foreground">{t('贴链接交的')}</span>}</span>
            <span className="text-xs">{tn('质疑 {n} 条', { n: qs.filter((q) => !q.parent_id).length })}{again ? t('（再次提出 {n}）', { n: again }) : ''}</span>
            <span className="flex flex-wrap gap-1">{s.aldine_project ? <StatusBadge tone="ok">{t('从 Aldine')}</StatusBadge> : <StatusBadge>{t('链接')}</StatusBadge>}{ps.some((x) => x.status === 'closed' || x.status === 'accepted') && <StatusBadge>{t('上过研讨会')}</StatusBadge>}</span>
            {bwr && <span className="text-xs text-muted-foreground">{t('双周表 · {0}', { 0: bwStage(bwr.stage) })}</span>}
          </a>;
        });
      })}</div>}
    </Section>
    {reps.length > 0 && <Section title={t('历次双周表')} sub={`${reps.length} ${t('期')}`}><Legacy><BiweeklyHistory rows={reps} /></Legacy></Section>}
  </div>;

  // ---------- 里程碑与成果：迭代时间线、成果、逐轮的投稿与评审、ARR 担保（旧组件） ----------
  const outcome = <Legacy>
    <UnitMilestones unit={r} me={me} snaps={data.snaps} />
    <UnitReviews unit={r} me={me} showEmpty />
    {live && <UnitArr me={me} unit={r} />}
  </Legacy>;

  // ---------- 名单与招募 ----------
  const rosterTab = <div className="space-y-4">
    <Members r={r} me={me} all={data.members} persons={data.persons} shares={data.shares} setAct={setAct} />
    <Legacy><UnitRecruit unit={r} me={me} onChange={reload} /></Legacy>
  </div>;

  // ---------- 资源与代币 ----------
  const grants = [...data.cgrants.map((g) => ({ id: g.id, at: g.bought_at, what: t('GPU 卡时 {0}', { 0: num(g.hours).toLocaleString() }), coins: g.coins, by: g.bought_by_name, until: g.expires_on })),
    ...data.agrants.map((g) => ({ id: g.id, at: g.bought_at, what: t('API 额度 {0} {1}', { 0: num(g.quota).toLocaleString(), 1: g.unit ?? '' }).trim(), coins: g.coins, by: g.bought_by_name, until: null as string | null }))]
    .sort((a, b) => b.at.localeCompare(a.at));
  const resource = <div className="space-y-4">
    {live && <Legacy><UnitToken me={me} unit={r} /></Legacy>}
    <Card id="sec-grants">
      <CardHeader><CardTitle>{t('算力和接口额度')}</CardTitle><CardDescription>{t('用本研究单元的名义币换得的')}</CardDescription></CardHeader>
      <CardContent>
        {grants.length === 0 ? <Empty>{t('还没有用名义币换过 GPU 卡时或 API 额度。')}</Empty> : (
          <Table>
            <TableHeader><TableRow><TableHead>{t('日期')}</TableHead><TableHead>{t('换得')}</TableHead><TableHead className="text-right">{t('用去名义币')}</TableHead><TableHead>{t('经办')}</TableHead><TableHead>{t('到期')}</TableHead></TableRow></TableHeader>
            <TableBody>{grants.map((g) => <TableRow key={g.id}><TableCell>{day(g.at)}</TableCell><TableCell>{g.what}</TableCell><TableCell className="text-right tabular-nums">{num(g.coins).toLocaleString()}</TableCell><TableCell>{g.by ?? '—'}</TableCell><TableCell>{g.until ? day(g.until) : '—'}</TableCell></TableRow>)}</TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
    <Legacy>
      {live && <UnitCluster me={me} unit={r} />}
      <ProjectAllocs r={r} rows={data.allocs} setAct={setAct} hideEmpty />
      <ProjectAssets r={r} rows={data.assets} inUnit />
      {data.resreqs.length > 0 && <ResReqList rows={[...data.resreqs].sort((a, b) => b.created_at.localeCompare(a.created_at))} sub={t('本研究单元的申领记录')} />}
    </Legacy>
    <Spend r={r} me={me} exec={data.uexec} reqs={data.reqs} onChange={reload} />
  </div>;

  return (
    <div className="pb-6">
      {head}
      <div role="tabpanel">{tab === 'now' ? now : tab === 'history' ? history_ : tab === 'outcome' ? outcome : tab === 'roster' ? rosterTab : resource}</div>
      {snapFor && <Legacy><SnapshotDialog unit={r} cur={snapFor.s} uploaded={uploaded(snapFor.s)} history={snaps} roster={roster()} me={me} period={per} onClose={() => setSnapFor(null)} onDone={reload} /></Legacy>}
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// /unit/mine[/<标签>]：本人的研究单元。按本人能登记双周表的研究单元（负责人或名单里的人、进行中）：
// 一个的直接进它的主页（标签照带）；多个的到研究目录「我参与的」；一个也没有的到研究纵览
export function NativeUnitMine({ tab }: { me: Me; tab: string }) {
  const { data, error } = useViews<{ bw: BiweeklyStatus[] }>({ bw: ['biweekly_status'] });
  const mine = data ? data.bw.filter((s) => s.can_fill) : null;
  const to = !mine ? null : mine.length === 1 ? unitHref(mine[0].project_id, tab === 'biweekly' || TABS.some(([k]) => k === tab) ? tab as UnitTab : undefined)
    : mine.length > 1 ? researchHref('dir', 'mine') : '#/s-research';
  useEffect(() => { if (to) navTo(to, true); }, [to]);
  return <Loading error={error} />;
}
