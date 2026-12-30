// 研究单元页（12-23 第二次审，对照苹果《人机界面指南》的分栏、列表与表格、弹层各章）：/unit/<编号>[/<一项>[/<下一层>]]。
// 标题就是单元名，下面一行是课题、负责人、状态；主操作只有「交阶段稿」，在工具栏末端。
// 左边是目录：稿子、投稿和成果、资源、成员、基本信息，每项一行小字说现在怎样；右边直接是内容，默认稿子。
// 手机先是目录（上面放本期阶段稿），点一行进入一页，左上返回。看内容都不弹层，只有填写和确认才弹，一次一个。
// 数据、权限、接口调用与改版前相同。旧地址照旧能打开：now、history、biweekly → 稿子，outcome、badges → 投稿和成果，roster → 成员。
import { useCallback, useEffect, useRef, useState, type ComponentProps, type MutableRefObject } from 'react';
import { useViews, rpc, type ApiGrant, type BiweeklyReport, type Achievement, type Me, type Milestone, type Project, type ProjectAllocation, type ProjectAsset, type ProjectMember, type Req, type ResearchUnit, type ResourceRequest, type Submission, type UnitExec, type UnitNameIssue } from '../../api';
import { UnitNameBanner, UnitNameHint } from '../../unitName';
import { day, num, today } from '../../base';
import { unitHref, type UnitTab } from '../../unitBasics';
import { periodOf, toldOf, type Pitch, type Query, type SnapPdf, type Snapshot } from '../../iterate';
import { SnapshotDialog } from '../../aldine';
import { aldineProjectPath } from '../../aldine-core';
import { useAldineDoor } from './door';
import type { UnitProgress } from '../../unitProgress';
import type { UnitShare } from '../../token';
import { researchHref, topicHref } from '../../nav';
import { readSide } from '../../app/side';
import type { ArrCycle } from '../../arr';
import { draftBy, freePools, liveIn, subFirst, unitAct } from '../outcome/applyCore';
import { StepButton, StepHost, type StepOpen } from '../outcome/Apply';
import { applyLine, FILL_FORM, poolWhen } from '../outcome/ArrForm';
import type { ArrReg } from '../outcome/arrText';
import { roundText, stageText } from '../research/stage';
import { go as navTo } from '../../bridge';
import { LOCALE, t } from '../../i18n';
import { useToolbar } from '../../app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { onPost } from '../../lens';
import { articlesOf, articlesText } from '../outcome/articles';
import { CurrentDraft, DraftPane, type DraftData, type ReviewNote } from './DraftPane';
import { OutcomePane } from './OutcomePane';
import { ResourcePane, type ComputeGrant } from './ResourcePane';
import { MembersPane } from './MembersPane';
import { BasicsPane, bindAct, type Act } from './parts';
import { ActHost, Button, Empty, Loading, MenuButton, type PageInfo, PageScope, type PaneItem, SplitView } from '../kit';
import { OpenIcon } from '../icons';

type Pane = 'history' | 'outcome' | 'resource' | 'roster' | 'basics';
// 地址里的一项落到目录的哪一项；now（不带一项的地址）在电脑上是稿子，在手机上停在目录
const FROM: Record<string, Pane> = { now: 'history', history: 'history', biweekly: 'history', outcome: 'outcome', badges: 'outcome', resource: 'resource', roster: 'roster', basics: 'basics' };

type Views = {
  units: Project[]; members: ProjectMember[]; shares: UnitShare[]; snaps: Snapshot[]; pitches: Pitch[]; queries: Query[]; notes: ReviewNote[]; spdf: SnapPdf[];
  reps: BiweeklyReport[];
  uprog: UnitProgress[]; names: UnitNameIssue[]; th: { id: string }[]; subs: Submission[]; achs: Achievement[]; ms: Milestone[]; ubal: { balance: string }[]; regs: ArrReg[]; cycles: ArrCycle[]; stage: ResearchUnit[];
};
export function NativeUnitPage({ me, id, tab, item }: { me: Me; id: string; tab: string; item?: string }) {
  const f = { project_id: id };
  const { data, error, reload: reloadPage } = useViews<Views>({
    units: ['project', { id }], members: ['project_member', f], shares: ['unit_share', f], snaps: ['snapshot', f], pitches: ['snapshot_pitch', f], queries: ['query', f], notes: ['review_note', f], spdf: ['snapshot_pdf'],
    reps: ['biweekly_report', f],
    uprog: ['unit_progress', f], names: ['unit_name_check', { unit_id: id }], th: ['thesis_unit', { id }], subs: ['submission', f], achs: ['achievement', f], ms: ['milestone', f], ubal: ['unit_coin_balance', f], regs: ['arr_registration'], cycles: ['arr_cycle'], stage: ['research_unit', { id }],
  }, id);
  // 「资源」一栏的数据点开才取；办完事两边一起重取
  const resReload = useRef<(() => void) | null>(null);
  const reload = useCallback(() => { reloadPage(); resReload.current?.(); }, [reloadPage]);
  const mobile = useIsMobile();
  const [act, setAct] = useState<Act | null>(null);
  const [step, setStep] = useState<StepOpen | null>(null);
  const [snapFor, setSnapFor] = useState<{ s?: Snapshot } | null>(null);
  const [page, setPage] = useState<PageInfo | null>(null);
  useEffect(() => { window.scrollTo(0, 0); }, [tab, item]);

  const r = data?.units[0], per = periodOf(today());
  const live = r?.unit_status === 'active', onRoster = !!r && (r.owner_id === me.id || r.member), canSubmit = live && onRoster;
  // 资源只给本单元的人、所挂课题的负责人和有岗位的人看；其他人来看研究单元，目录里没有这一项
  const lead = !!r && (r.owner_id === me.id || r.mine), seesRes = onRoster || lead || onPost(me);
  const snaps = data ? [...data.snaps].sort((a, b) => b.seq - a.seq) : [], cur = snaps.find((x) => day(x.period_start) === per && !x.title);
  const prog = data?.uprog[0];
  const at: Pane = FROM[tab] === 'resource' && !seesRes ? 'history' : FROM[tab] ?? 'history', atDir = mobile && tab === 'now';
  // 标题、返回：电脑上标题一直是单元名；手机进入一项后写那一项的名字，左上返回上一层
  const inner = mobile && !atDir ? page : null;
  // 改名（0654）：负责人、所挂课题的负责人、中心负责人都能改；按钮在页头标题旁，后面是「打开 Aldine」（没绑定的，能管单元的人在这里绑定）
  const canRename = !!r && live && (r.mine || r.owner_id === me.id || r.parent_owner_id === me.id || me.role === 'director'), renaming = useRef<Act | undefined>(undefined);
  const small = 'rounded-full max-md:h-11 max-md:px-4';
  const stage = data?.stage[0];
  // 地方不够时先收课题和负责人，投稿走到哪一步总看得到
  const status = !r ? undefined : inner ? r.name : <span className="flex min-w-0"><span className="truncate">{r.parent_id && <><a className="hover:underline" href={topicHref(r.parent_id)}>{r.parent_name}</a>{' · '}</>}{r.owner_name ?? '—'}</span>{stage && <span className="shrink-0 whitespace-pre">{` · ${stageText(stage)}`}</span>}</span>;
  const back = !r ? undefined : !mobile || atDir ? readSide() === 'back' ? { label: t('目录'), href: researchHref('dir') } : { label: t('研究'), href: researchHref() } : inner?.back ?? { label: r.name, href: unitHref(r.id) };
  // 投稿这一步（12-30）：只给负责人，有投稿池在收申请或有在办的申请时出现。有在办的申请，它现在的一步就是主按钮；还没申请的，投稿先截止、或本期已经交了稿，才换它做主按钮
  // 等中心决定的没有要办的，不出主按钮；要补齐的，填的地方就在「投稿和成果」里，那里的主按钮是「提交」
  const sub0 = r?.owner_id === me.id ? unitAct(data!.regs, live ? data!.cycles : data!.cycles.filter((c) => data!.regs.some((x) => x.project_id === r!.id && x.stage && x.cycle === c.name)), r!.id) : null, sub = sub0?.kind === 'edit' ? null : sub0, filling = sub?.kind === 'fill' && at === 'outcome' && !atDir && (!item || item === `a-${sub.reg.id}`), canDraft = canSubmit && !cur && (atDir || at === 'history'), first = !!sub && (sub.kind !== 'apply' || subFirst(sub, canSubmit && !cur ? draftBy(per) : null));
  const stepBtn = r && filling ? <Button main type="submit" form={FILL_FORM}>{t('提交')}</Button> : r && sub && !inner ? <StepButton act={sub} unit={r} onOpen={setStep} main={first} /> : undefined;
  // 已经有在办的申请，再投别的池子放进「更多」
  const others = live && r.owner_id === me.id && !inner && liveIn(data!.regs, r.id).length ? freePools(data!.cycles, data!.regs, r.id) : [];
  const spare = mobile && !!sub && first && canDraft;   // 手机上只放得下一个主按钮，另一个也进「更多」
  const moreBtn = others.length || spare ? <MenuButton label={t('更多')} acts={[...(spare ? [{ label: t('交阶段稿'), onClick: () => setSnapFor({}) }] : []), ...others.map((c) => ({ label: t('申请投 {0}', { 0: c.venue }), sub: poolWhen(c), onClick: () => setStep({ kind: 'apply', unit: r!, pool: c.name }) }))]} /> : undefined;
  const draftBtn = canDraft ? <Button main={!(stepBtn && first)} onClick={() => setSnapFor({})}>{t('交阶段稿')}</Button> : undefined, two = !!stepBtn && !!draftBtn;
  const door = useAldineDoor(r?.aldine_main, onRoster);
  useToolbar({ status, title: inner?.title ?? r?.name, back,
    beside: r && !inner ? <div className="flex shrink-0 items-center gap-2 max-md:flex-col max-md:items-end">
      {canRename && <Button size="sm" className={small} onClick={() => renaming.current && setAct(renaming.current)}>{t('修改名称')}</Button>}
      {r.aldine_main && atDir ? <Button size="sm" className={small} href={unitHref(r.id, 'history')}>{t('看稿子')}</Button> : r.aldine_main ? door && <Button asChild size="sm" className={small}><a href={aldineProjectPath(r.aldine_main)} target="_blank" rel="noreferrer">{t('打开 Aldine')}<OpenIcon aria-hidden /></a></Button>
        : r.can_manage_unit && r.unit_status !== 'ended' ? <Button size="sm" className={small} onClick={() => setAct(bindAct(r))}>{t('绑定 Aldine')}</Button>
          : <span className="text-small whitespace-nowrap text-muted-foreground">{t('未绑定 Aldine')}</span>}</div> : undefined,
    primary: mobile && two ? <>{moreBtn}{first ? stepBtn : draftBtn}</> : first ? <>{moreBtn}{draftBtn}{stepBtn}</> : stepBtn || draftBtn || moreBtn ? <>{moreBtn}{stepBtn}{draftBtn}</> : undefined },
    [r?.id, r?.name, r?.owner_name, stage && stageText(stage), canSubmit, canRename, r?.aldine_main, door, r?.can_manage_unit, !!cur, atDir, at, mobile, inner?.title, back?.href, sub?.kind, sub?.kind === 'apply' ? sub.pools.length : sub?.reg.id, filling, first, others.length]);

  if (!data) return <Loading error={error} />;
  if (!r) return <div className="py-6"><Empty>{t('研究单元不存在或无权查看。')}<a className="ml-2 text-brand hover:underline" href="#/research">{t('返回研究')}</a></Empty></div>;
  if (r.layer !== 'paper') { navTo(topicHref(r.id), true); return <Loading />; }

  const members = data.members.filter((m) => !m.left_on), papers = articlesOf(data.subs, data.achs, data.ms).articles;
  const href = (k: Pane) => unitHref(r.id, k);
  const items: PaneItem[] = [
    { key: 'history', label: t('稿子'), sub: !live ? t('{n} 次阶段稿', { n: snaps.length }) : cur ? t('本期已交') : t('本期未交'), href: href('history') },
    { key: 'outcome', label: t('投稿和成果'), sub: (stage?.rounds[0] && roundText(stage.rounds[0])) || (sub?.kind === 'apply' ? applyLine(sub.pools[0]) : articlesText(papers)), href: href('outcome') },
    ...(seesRes ? [{ key: 'resource', label: t('资源'), sub: t('{0} 名义币', { 0: num(data.ubal[0]?.balance ?? 0).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) }), href: href('resource') }] : []),
    { key: 'roster', label: t('成员'), sub: t('{n} 人', { n: members.length }), href: href('roster') },
    { key: 'basics', label: t('基本信息'), sub: r.target_venue ? t('目标 {0}', { 0: r.target_venue }) : r.code, href: href('basics') },
  ];

  // 报告过的也能改（0787）；只有正在开的会上用着的不能换，与数据库同一条件
  const canEditCur = !!cur?.can_edit && !cur.in_meeting;
  const reps = [...data.reps].sort((a, b) => b.period_start.localeCompare(a.period_start));
  const draft: DraftData = { r, me, live, onRoster, door, snaps, cur, canEditCur, pitches: data.pitches, prog, ready: new Set(data.spdf.filter((x) => x.ready).map((x) => x.snapshot_id)), onSnap: (s) => setSnapFor({ s }), reload };
  const roster = (): [string, string][] => {
    const m = members.filter((x) => x.user_id).map((x): [string, string] => [x.user_id!, x.user_name]);
    return r.owner_id && !m.some(([uid]) => uid === r.owner_id) ? [[r.owner_id, r.owner_name ?? t('负责人')], ...m] : m;
  };
  const uploaded = (s?: Snapshot) => !!s && data.spdf.some((x) => x.snapshot_id === s.id && x.source === 'upload' && x.ready);
  // 名字按命名规矩查，填写时就提示
  const thesis = data.th.some((x) => x.id === r.id);
  renaming.current = canRename ? { title: t('修改名称：{name}', { name: r.name }), submitLabel: t('保存'),
    hint: t('只改名称，编号 {code}、负责人和{0}不变。{1}', { code: r.code, 0: t('所挂课题'), 1: t('名字写研究的问题或贡献，不写体裁、人名，不中英混写；毕业论文研究单元用论文题目。改名记入动态，并通知负责人和所挂课题的负责人。') }),
    fields: [{ name: 'name', label: t('名称'), value: r.name }], run: (v) => rpc('rename_project', { id: r.id, name: v.name }),
    extra: (v) => <UnitNameHint name={v.name ?? ''} thesis={thesis} /> } : undefined;
  const issue = data.names.find((x) => x.unit_id === r.id && x.owner_id === me.id), banner = issue && <UnitNameBanner problems={issue.problems} due={issue.due} />;

  return (
    <PageScope value={setPage}>
      <SplitView items={items} value={atDir ? null : at} label={t('研究单元的目录')} top={<>{banner}<div className="[&>section>div:first-child]:mt-0"><CurrentDraft {...draft} /></div>{mobile && two && <div className="mt-3 px-1">{first ? draftBtn : stepBtn}</div>}</>}>
        {at === 'history' && <DraftPane d={draft} base={href('history')} item={item} reps={reps} queries={data.queries} notes={data.notes} act={setAct} />}
        {at === 'outcome' && <OutcomePane me={me} unit={r} snaps={data.snaps} arr={live} base={href('outcome')} item={item} setAct={setAct} />}
        {at === 'resource' && <UnitResource me={me} unit={r} live={live} base={href('resource')} item={item} spends={lead || onPost(me)} setAct={setAct} onChange={reload} reloadRef={resReload} />}
        {at === 'roster' && <MembersPane r={r} me={me} all={data.members} shares={data.shares} />}
        {at === 'basics' && <BasicsPane unit={r} me={me} door={door} onChange={reload} setAct={setAct} banner={banner} rounds={stage?.rounds ?? []} />}
      </SplitView>
      {snapFor && <SnapshotDialog unit={r} cur={snapFor.s} uploaded={uploaded(snapFor.s)} told={toldOf(data.pitches, snapFor.s)} history={snaps} roster={roster()} me={me} period={per} onClose={() => setSnapFor(null)} onDone={reload} />}
      <StepHost open={step} cycles={data.cycles} onClose={() => setStep(null)} onDone={reload} />
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </PageScope>
  );
}

// 「资源」一栏：打开这一栏才取它的七张视图
type ResViews = { assets: ProjectAsset[]; allocs: ProjectAllocation[]; resreqs: ResourceRequest[]; uexec: UnitExec[]; reqs: Req[]; agrants: ApiGrant[]; cgrants: ComputeGrant[] };
function UnitResource({ reloadRef, ...p }: Omit<ComponentProps<typeof ResourcePane>, 'cgrants' | 'agrants' | 'allocs' | 'assets' | 'resreqs' | 'exec' | 'reqs'> & { reloadRef: MutableRefObject<(() => void) | null> }) {
  const id = p.unit.id, f = { project_id: id };
  const { data, error, reload } = useViews<ResViews>({ assets: ['topic_asset', { unit_id: id }], allocs: ['project_allocation', f], resreqs: ['resource_request', f], uexec: ['unit_exec', f], reqs: ['request', f], agrants: ['api_grant', f], cgrants: ['compute_grant', f] }, id);
  useEffect(() => { reloadRef.current = () => reload(); return () => { reloadRef.current = null; }; }, [reload, reloadRef]);
  if (!data) return <Loading error={error} rows={5} />;
  return <ResourcePane {...p} cgrants={data.cgrants} agrants={data.agrants} allocs={data.allocs} assets={data.assets} resreqs={data.resreqs} exec={data.uexec} reqs={p.spends ? data.reqs : []} />;
}

// /unit/mine[/<一项>]：本人的研究单元。按本人在做的研究单元（负责人或名单里的人、进行中）：
// 一个的直接进它的主页（这一项照带）；别的都到「研究」
export function NativeUnitMine({ tab }: { me: Me; tab: string }) {
  const { data, error } = useViews<{ units: ResearchUnit[] }>({ units: ['research_unit', { mine: 'true' }] });
  const mine = data ? data.units.filter((u) => u.mine && u.unit_status === 'active') : null;
  const to = !mine ? null : mine.length === 1 ? unitHref(mine[0].id, tab === 'biweekly' ? 'history' : tab in FROM ? tab as UnitTab : undefined)
    : '#/research';
  useEffect(() => { if (to) navTo(to, true); }, [to]);
  return <Loading error={error} />;
}
