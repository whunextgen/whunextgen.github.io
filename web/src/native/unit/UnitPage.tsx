// 研究单元主页（改版 12-16，Apple HIG 方向）：/unit/<编号>[/<分段>]。课题管钱（预算行只在课题上），研究单元管迭代：稿子、币、资源。
// 页面从上到下：页头（名称、状态、所属课题、负责人和名单）→ 停滞提示（停滞时）→ 本期推进（三项勾选圈加朱红进度环）→ 分段控件。
// 分段：概况（基本项、名单、招募、最近）、迭代（阶段稿、双周表、Aldine、迭代历史）、里程碑、资源（卡时、API、兑换、用了课题多少元）、徽章（占位）。
// 工具栏标题保持「研究单元」，状态行写「进行中 · 第 N 期」，主操作（交阶段稿，或登记日的登双周表）放在工具栏末端。
// 数据、权限、接口调用与改版前相同；较大的旧组件（双周表登记、阶段稿、迭代、里程碑、评审、ARR、招募、代币、集群、设备、申领）原样放在 Legacy 容器里。
// 旧地址照旧能打开：/roster 打开概况并滚到名单，/biweekly 打开迭代并滚到双周表
import { useEffect, useState } from 'react';
import { PenLine } from 'lucide-react';
import { cn } from 'cn';
import { useViews, rpc, type ApiGrant, type BiweeklyReport, type BiweeklyStatus, type Me, type PeoplePick, type PersonPick, type Project, type ProjectAllocation, type ProjectAsset, type ProjectMember, type Req, type ResourceRequest, type UnitExec, type UnitNameIssue } from '../../api';
import { UnitNameBanner, UnitNameHint } from '../../unitName';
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
import { t } from '../../i18n';
import { useToolbar } from '../../app/Toolbar';
import { Legacy } from '@/components/legacy';
import { Button, buttonVariants } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ActDialog, Empty, Loading, Segmented } from '../kit';
import { onPost } from '../../lens';
import { UnitAsk } from '../../pages/Resource';
import { Group, GroupHead, GroupNone, GroupRow } from '../group';
import { UnitBadgesSlot } from '../slots';
import { BasicsCard, ClaimNames, Members, PeriodProgress, Spend, StallNote, UnitHead, type Act, type ProgressItem, type Stall } from './parts';

type Seg = 'now' | 'history' | 'outcome' | 'resource' | 'badges';
const SEGS: [Seg, string][] = [['now', t('概况')], ['history', t('迭代')], ['outcome', t('里程碑')], ['resource', t('资源')], ['badges', t('徽章')]];
// 改版前的标签地址落到哪一段、滚到哪一节
const FROM: Record<string, [Seg, string?]> = { now: ['now'], history: ['history'], outcome: ['outcome'], resource: ['resource'], badges: ['badges'], roster: ['now', 'sec-members'], biweekly: ['history', 'sec-biweekly'] };
// 期次两周一期，自 2026-11-23 起为第 1 期
const periodNo = (p: string) => Math.round((Date.parse(`${day(p)}T00:00:00Z`) - Date.parse('2026-11-23T00:00:00Z')) / (14 * 864e5)) + 1;
const md = (d: string) => day(d).slice(5);

export function NativeUnitPage({ me, id, tab: tab0 }: { me: Me; id: string; tab: string }) {
  const f = { project_id: id };
  const { data, error, reload } = useViews<{ units: Project[]; members: ProjectMember[]; people: PeoplePick[]; persons: PersonPick[]; shares: UnitShare[]; snaps: Snapshot[]; pitches: Pitch[]; queries: Query[]; spdf: SnapPdf[];
    bw: BiweeklyStatus[]; reps: BiweeklyReport[]; assets: ProjectAsset[]; allocs: ProjectAllocation[]; resreqs: ResourceRequest[]; uexec: UnitExec[]; reqs: Req[]; agrants: ApiGrant[];
    cgrants: { id: string; project_id: string; hours: string; coins: string; bought_by_name: string | null; bought_at: string; expires_on: string | null }[]; uprog: UnitProgress[]; ustatus: { project_id: string; status: Stall }[];
    names: UnitNameIssue[]; th: { id: string }[] }>({
    units: ['project', { id }], members: ['project_member', f], people: ['people_pick'], persons: ['person_pick'], shares: ['unit_share', f], snaps: ['snapshot', f], pitches: ['snapshot_pitch', f], queries: ['query', f], spdf: ['snapshot_pdf'],
    bw: ['biweekly_status', f], reps: ['biweekly_report', f], assets: ['topic_asset', { unit_id: id }], allocs: ['project_allocation', f], resreqs: ['resource_request', f],
    uexec: ['unit_exec', f], reqs: ['request', f], cgrants: ['compute_grant', f], agrants: ['api_grant', f], uprog: ['unit_progress', f], ustatus: ['unit_status', f],
    names: ['unit_name_check', { unit_id: id }], th: ['thesis_unit', { id }],
  }, id);
  const [seg, setSeg] = useState<Seg>(() => FROM[tab0]?.[0] ?? 'now');
  const [anchor, setAnchor] = useState<string | undefined>(() => FROM[tab0]?.[1]);
  useEffect(() => { if (data && anchor) { const a = anchor; setAnchor(undefined); setTimeout(() => scrollToAnchor(a), 30); } }, [!!data, anchor]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [act, setAct] = useState<Act | null>(null);
  const [snapFor, setSnapFor] = useState<{ s?: Snapshot } | null>(null);

  const r = data?.units[0];
  const per = periodOf(today());
  const live = r?.unit_status === 'active';
  const onRoster = !!r && (r.owner_id === me.id || r.member);
  const canSubmit = live && onRoster;
  // 资源只给本单元的人、所挂课题的负责人和有岗位的人看；其他人来看研究单元，没有这一段
  const lead = !!r && (r.owner_id === me.id || r.mine), seesRes = onRoster || lead || onPost(me);
  const snaps = data ? [...data.snaps].sort((a, b) => b.seq - a.seq) : [];
  const cur = snaps.find((x) => day(x.period_start) === per && !x.title);
  const bw = data?.bw[0];
  // 工具栏：状态行写状态和第几期；主操作只有一个——没交本期阶段稿的交阶段稿，交了的登记日登双周表
  const status = r?.unit_status ? `${{ applying: t('申请中'), active: t('进行中'), ended: t('已结束') }[r.unit_status]}${live ? t(' · 第 {n} 期', { n: periodNo(per) }) : ''}` : undefined;
  const primary = !r ? null : canSubmit && !cur ? <Button data-primary-action="" className="h-8 rounded-full px-4" onClick={() => setSnapFor({})}>{t('交阶段稿')}</Button>
    : bw?.can_fill && bw.open && !bw.filled ? <a data-primary-action="" className={cn(buttonVariants(), 'h-8 rounded-full px-4')} href={unitHref(r.id, 'biweekly')} onClick={(e) => { e.preventDefault(); open('history', 'sec-biweekly'); }}>{t('登双周表')}</a> : null;
  useToolbar({ status, primary }, [status, r?.id, canSubmit, !!cur, bw?.open, bw?.filled, bw?.can_fill]);

  if (!data) return <Loading error={error} />;
  if (!r) return <div className="py-6"><Empty>{t('研究单元不存在或无权查看。')}<a className="ml-2 text-brand hover:underline" href="#/research">{t('返回研究目录')}</a></Empty></div>;
  if (r.layer !== 'paper') { location.replace(topicHref(r.id)); return <Loading />; }
  // 切换分段只换地址不重载整页，复制下来的链接直接到这一段
  function open(k: Seg, a?: string) { setSeg(k); navTo(unitHref(r!.id, k as UnitTab), true); if (a) setAnchor(a); }

  const curPitches = cur ? data.pitches.filter((x) => x.snapshot_id === cur.id) : [];
  const canEditCur = !!cur?.can_edit && !curPitches.some((x) => x.status === 'closed');
  const reps = [...data.reps].sort((a, b) => b.period_start.localeCompare(a.period_start));
  const bwCur = bw ? reps.find((x) => day(x.period_start) === day(bw.period_start)) : undefined;
  const bwLast = bw ? reps.find((x) => day(x.period_start) < day(bw.period_start)) : undefined;
  const roster = (): [string, string][] => {
    const m = data.members.filter((x) => !x.left_on && x.user_id).map((x): [string, string] => [x.user_id!, x.user_name]);
    return r.owner_id && !m.some(([uid]) => uid === r.owner_id) ? [[r.owner_id, r.owner_name ?? t('负责人')], ...m] : m;
  };
  const uploaded = (s?: Snapshot) => !!s && data.spdf.some((x) => x.snapshot_id === s.id && x.source === 'upload' && x.ready);
  // 改名（0654）：负责人、所挂课题的负责人、中心负责人都能改；名字按命名规矩查，填写时就提示
  const canRename = live && (r.mine || r.owner_id === me.id || r.parent_owner_id === me.id || me.role === 'director');
  const thesis = data.th.some((x) => x.id === r.id);
  const nameIssue = data.names.find((x) => x.unit_id === r.id);
  const renameAct: Act = { title: t('修改名称：{name}', { name: r.name }), submitLabel: t('保存'),
    hint: t('只改名称，编号 {code}、负责人和{0}不变。{1}', { code: r.code, 0: t('所挂课题'), 1: t('名字写研究的问题或贡献，不写体裁、人名，不中英混写；毕业论文研究单元用论文题目。改名记入动态，并通知负责人和所挂课题的负责人。') }),
    fields: [{ name: 'name', label: t('名称'), value: r.name }], run: (v) => rpc('rename_project', { id: r.id, name: v.name }),
    extra: (v) => <UnitNameHint name={v.name ?? ''} thesis={thesis} /> };
  const prog = data.uprog[0];
  const stall: Stall = live ? prog?.stall ?? data.ustatus[0]?.status ?? 'active' : 'active';
  const openItem = (k: ProgressItem) => k === 'biweekly' ? open('history', 'sec-biweekly') : open('history', 'sec-snap');

  // ---------- 页头、停滞、本期推进、分段 ----------
  const head = <>
    <UnitHead r={r} members={data.members} me={me} onRoster={() => open('now', 'sec-members')}
      actions={canRename ? <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setAct(renameAct)}><PenLine />{t('修改名称')}</Button> : undefined} />
    <div className="mt-4 space-y-3">
      {nameIssue && nameIssue.owner_id === me.id && <UnitNameBanner problems={nameIssue.problems} due={nameIssue.due} />}
      <StallNote stall={stall} bound={!!r.aldine_main} />
      {live && prog && <PeriodProgress p={prog} period={[prog.period_start, addDays(day(prog.period_start), 13)]} periodNo={periodNo(prog.period_start)} bw={bw}
        seminar={curPitches.map((x) => x.seminar_name).join(t('、')) || undefined} onOpen={openItem}>
        {onRoster && <ClaimNames unit={r.id} names={prog.unclaimed} onDone={reload} />}
      </PeriodProgress>}
    </div>
    <div className="mt-5 mb-4 flex justify-center">
      <Segmented value={seg} onChange={(k) => open(k)} options={seesRes ? SEGS : SEGS.filter(([k]) => k !== 'resource')} label={t('研究单元的分段')} className="md:min-w-[26rem]" />
    </div>
  </>;

  // ---------- 概况：基本项、名单、招募、最近 ----------
  const overview = <div className="space-y-2">
    <BasicsCard unit={r} me={me} onChange={reload} onRoster={() => scrollToAnchor('sec-members')} />
    <Legacy><ProjectStaffActs me={me} r={r} onChange={reload} /></Legacy>
    <Members r={r} me={me} all={data.members} persons={data.persons} shares={data.shares} setAct={setAct} />
    <div className="pt-4"><Legacy><UnitRecruit unit={r} me={me} onChange={reload} /></Legacy></div>
    <GroupHead>{t('最近')}</GroupHead>
    <Legacy><ObjectEvents kind="unit" id={r.id} /></Legacy>
  </div>;

  // ---------- 迭代：本期阶段稿、双周表、Aldine、迭代历史 ----------
  const first = snaps.length ? day(snaps[snaps.length - 1].period_start) : null;
  const periods: string[] = [];
  if (first) for (let p = per; p >= first; p = addDays(p, -14)) periods.push(p);
  const iterate = <div>
    <section id="sec-snap" className="scroll-mt-28">
      <GroupHead right={t('第 {n} 期 · {0} 至 {1}', { n: periodNo(per), 0: md(per), 1: md(addDays(per, 13)) })}>{t('本期阶段稿')}</GroupHead>
      <Group>
        {cur ? <>
          <GroupRow className="flex-wrap">
            <span className="min-w-0 flex-1"><Legacy><SnapshotOpen snap={{ ...cur, title: r.name }} label={t('第 {seq} 次阶段稿', { seq: cur.seq })} /></Legacy></span>
            <span className="text-small text-muted-foreground tabular-nums">{cur.aldine_commit ? t('Aldine 版本 {0}', { 0: cur.aldine_commit.slice(0, 7) }) + ' · ' : ''}{t('{0} 提交', { 0: md(cur.submitted_at) })}</span>
          </GroupRow>
          <GroupRow><span className="w-24 shrink-0 text-muted-foreground">{t('有改动的')}</span><span className="min-w-0 flex-1">{cur.authors.map((a) => a.name).join(t('、')) || '—'}</span></GroupRow>
          {cur.note && <GroupRow><span className="w-24 shrink-0 self-start text-muted-foreground">{t('改了什么')}</span><span className="min-w-0 flex-1 whitespace-pre-wrap">{cur.note}</span></GroupRow>}
          <GroupRow><span className="w-24 shrink-0 text-muted-foreground">{t('专题会')}</span><span className="min-w-0 flex-1">{curPitches.length === 0 ? <span className="text-muted-foreground">{t('尚未提交报告申请。')}</span>
            : curPitches.map((x) => <span key={x.id} className="mr-3 inline-flex items-center gap-1.5">{x.seminar_name}<span className="text-small text-muted-foreground">{PITCH[x.status][1]}</span></span>)}</span></GroupRow>
        </> : <GroupNone>{live ? t('本期尚未提交阶段稿。') : t('只有进行中的研究单元交阶段稿。')}</GroupNone>}
      </Group>
      <div className="mt-3 flex flex-wrap gap-2">
        {cur && canSubmit && canEditCur && <Button size="sm" variant="secondary" onClick={() => setSnapFor({ s: cur })}>{t('改本期阶段稿')}</Button>}
        {cur && <a className={buttonVariants({ size: 'sm', variant: 'secondary' })} href={`#/snapshot/${cur.id}`}>{t('看本期阶段稿')}</a>}
        <a className={buttonVariants({ size: 'sm', variant: 'secondary' })} href="#/iterate">{t('到「迭代」提交报告申请')}</a>
      </div>
    </section>

    <section id="sec-biweekly" className="scroll-mt-28">
      <GroupHead right={bw ? bw.filled ? t('本期已登记') : bw.open ? t('今天是登记日，尚未登记') : t('本期未登记') : undefined}>{t('双周表')}</GroupHead>
      {!bw ? <Group><GroupNone>{t('只有进行中的研究单元登记双周表。')}</GroupNone></Group> : <>
        <p className="mb-2 px-1 text-small text-muted-foreground">{t('双周表只在每期第一天（登记日）登记，当天 24:00 截止，不补登。一期算有推进须双周表、Aldine 提交、专题会讨论三项都满足，已结束的一期不满足即停滞。')}{bw.open ? t('今天是登记日，交上一期的结果和这一期的计划。') : t('下一个登记日是 {0}。', { 0: day(bw.register_day) })}{bw.last_stage ? t('最近写作进度：{0}。', { 0: bwStage(bw.last_stage) }) : ''}<Legacy>{bwMissed(bw)}</Legacy></p>
        {/* 登记：负责人和名单里的人，只在登记日（或经特批的那一期）出登记表；其余日子只看 */}
        {bw.can_fill && bw.open ? <Legacy><ReportForm key={`${r.id}-${day(bw.period_start)}`} unit={bw} period={day(bw.period_start)} cur={bwCur} last={bwLast}
            link={aldineLinkOf(data.snaps, data.spdf, data.members, bw, day(bw.period_start), me.id, r.aldine_main)} onSaved={reload} /></Legacy>
          : bw.can_fill && !bw.filled ? <Group><GroupNone>{t('本期的登记日已过，不能补登。')}</GroupNone></Group> : null}
        {reps.length > 0 && !(bw.can_fill && bw.open) && <Legacy><BiweeklyHistory rows={reps.slice(0, 1)} /></Legacy>}
      </>}
    </section>

    {live ? <div className="pt-4"><Legacy><UnitIterate unit={r} me={me} /></Legacy></div> : null}

    <section id="sec-history" className="scroll-mt-28">
      <GroupHead right={t('共 {n} 次阶段稿 · 每两周一期', { n: snaps.length })}>{t('迭代历史')}</GroupHead>
      {periods.length === 0 ? <Group><GroupNone>{t('还没有交过阶段稿。')}</GroupNone></Group> : <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">{periods.map((p) => {
        // 一期通常一份；原来的本人稿件并入时（0304）同一期可能多一份，各占一格
        const inP = snaps.filter((x) => day(x.period_start) === p).sort((x, y) => x.seq - y.seq);
        const label = <span className="text-small text-muted-foreground tabular-nums">{t('第 {n} 期 · {0}', { n: periodNo(p), 0: p.slice(5) })}</span>;
        if (inP.length === 0) return <div key={p} className="flex flex-col gap-0.5 rounded-xl border border-dashed border-[var(--zz-sep-2)] p-3">{label}<b className="text-sub font-medium text-muted-foreground">{p === per ? t('本期尚未提交') : t('未交')}</b></div>;
        const bwr = data.reps.find((x) => day(x.period_start) === p);
        return inP.map((s) => {
          const qs = data.queries.filter((q) => q.snapshot_seq === s.seq);
          const ps = data.pitches.filter((x) => x.snapshot_id === s.id);
          const again = qs.filter((q) => q.parent_id).length;
          return <a key={s.id} id={`snap-${s.id}`} href={`#/snapshot/${s.id}`}
            className={cn('flex flex-col gap-1 rounded-xl bg-card p-3 text-sub ring-1 ring-[var(--zz-sep)] transition-colors hover:bg-[var(--zz-fill)]/60', p === per && 'ring-brand/50')}>
            {label}
            <b className="font-semibold">{t('第 {seq} 次阶段稿', { seq: s.seq })}{s.title ? ` · ${s.title}` : ''}</b>
            <span className="text-small">{s.aldine_commit ? <>{t('版本')} <code className="font-mono">{s.aldine_commit.slice(0, 7)}</code></> : <span className="text-muted-foreground">{t('贴链接交的')}</span>}</span>
            <span className="text-small">{t('质疑 {n} 条', { n: qs.filter((q) => !q.parent_id).length })}{again ? t('（再次提出 {n}）', { n: again }) : ''}</span>
            <span className="text-small text-muted-foreground">{s.aldine_project ? t('从 Aldine') : t('链接')}{ps.some((x) => x.status === 'closed' || x.status === 'accepted') ? ` · ${t('上过研讨会')}` : ''}{bwr ? ` · ${t('双周表 · {0}', { 0: bwStage(bwr.stage) })}` : ''}</span>
          </a>;
        });
      })}</div>}
    </section>
    {reps.length > 1 && <section className="scroll-mt-28">
      <GroupHead right={`${reps.length} ${t('期')}`}>{t('历次双周表')}</GroupHead>
      <Legacy><BiweeklyHistory rows={reps} /></Legacy>
    </section>}
  </div>;

  // ---------- 里程碑：迭代时间线、成果、逐轮的投稿与评审、ARR 担保（旧组件；投稿也是里程碑） ----------
  const outcome = <Legacy>
    <UnitMilestones unit={r} me={me} snaps={data.snaps} />
    <UnitReviews unit={r} me={me} showEmpty />
    {live && (lead || onPost(me)) && <UnitArr me={me} unit={r} />}
  </Legacy>;

  // ---------- 资源：卡时、API、兑换，用了课题多少元 ----------
  const grants = [...data.cgrants.map((g) => ({ id: g.id, at: g.bought_at, what: t('GPU 卡时 {0}', { 0: num(g.hours).toLocaleString() }), coins: g.coins, by: g.bought_by_name, until: g.expires_on })),
    ...data.agrants.map((g) => ({ id: g.id, at: g.bought_at, what: t('API 额度 {0} {1}', { 0: num(g.quota).toLocaleString(), 1: g.unit ?? '' }).trim(), coins: g.coins, by: g.bought_by_name, until: null as string | null }))]
    .sort((a, b) => b.at.localeCompare(a.at));
  const resource = <div>
    {live && <Legacy><UnitToken me={me} unit={r} /></Legacy>}
    <section id="sec-grants" className="scroll-mt-28">
      <GroupHead right={t('用本研究单元的名义币换得的')}>{t('卡时和 API 额度')}</GroupHead>
      <Group>
        {grants.length === 0 ? <GroupNone>{t('还没有用名义币换过 GPU 卡时或 API 额度。')}</GroupNone> : (
          <Table>
            <TableHeader><TableRow><TableHead className="pl-3.5">{t('日期')}</TableHead><TableHead>{t('换得')}</TableHead><TableHead className="text-right">{t('用去名义币')}</TableHead><TableHead>{t('经办')}</TableHead><TableHead className="pr-3.5">{t('到期')}</TableHead></TableRow></TableHeader>
            <TableBody>{grants.map((g) => <TableRow key={g.id}><TableCell className="pl-3.5 tabular-nums">{day(g.at)}</TableCell><TableCell>{g.what}</TableCell><TableCell className="text-right tabular-nums">{num(g.coins).toLocaleString()}</TableCell><TableCell>{g.by ?? '—'}</TableCell><TableCell className="pr-3.5 tabular-nums">{g.until ? day(g.until) : '—'}</TableCell></TableRow>)}</TableBody>
          </Table>
        )}
      </Group>
    </section>
    <div className="pt-4"><Legacy>
      {live && <UnitCluster me={me} unit={r} />}
      {live && (r.member || r.owner_id === me.id) && <UnitAsk me={me} unit={r} onDone={reload} />}
      <ProjectAllocs r={r} rows={data.allocs} setAct={setAct} hideEmpty />
      <ProjectAssets r={r} rows={data.assets} inUnit />
      {data.resreqs.length > 0 && <ResReqList rows={[...data.resreqs].sort((a, b) => b.created_at.localeCompare(a.created_at))} sub={t('本研究单元的申领记录')} />}
    </Legacy></div>
    {(lead || onPost(me)) && <Spend r={r} me={me} exec={data.uexec} reqs={data.reqs} onChange={reload} />}
  </div>;

  return (
    <div className="mx-auto max-w-[880px] pb-6">
      {head}
      <div role="tabpanel" aria-label={SEGS.find(([k]) => k === seg)?.[1]}>
        {seg === 'now' ? overview : seg === 'history' ? iterate : seg === 'outcome' ? outcome : seg === 'resource' ? (seesRes ? resource : overview) : <UnitBadgesSlot unitId={r.id} />}
      </div>
      {snapFor && <Legacy><SnapshotDialog unit={r} cur={snapFor.s} uploaded={uploaded(snapFor.s)} history={snaps} roster={roster()} me={me} period={per} onClose={() => setSnapFor(null)} onDone={reload} /></Legacy>}
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} extra={act.extra} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// /unit/mine[/<分段>]：本人的研究单元。按本人能登记双周表的研究单元（负责人或名单里的人、进行中）：
// 一个的直接进它的主页（分段照带）；多个的到研究目录「我参与的」；一个也没有的到研究纵览
export function NativeUnitMine({ tab }: { me: Me; tab: string }) {
  const { data, error } = useViews<{ bw: BiweeklyStatus[] }>({ bw: ['biweekly_status'] });
  const mine = data ? data.bw.filter((s) => s.can_fill) : null;
  const to = !mine ? null : mine.length === 1 ? unitHref(mine[0].project_id, tab in FROM ? tab as UnitTab | 'biweekly' : undefined)
    : mine.length > 1 ? researchHref('dir', 'mine') : '#/s-research';
  useEffect(() => { if (to) navTo(to, true); }, [to]);
  return <Loading error={error} />;
}
