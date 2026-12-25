// 研究单元页（12-23 第二次审，对照苹果《人机界面指南》的分栏、列表与表格、弹层各章）：/unit/<编号>[/<一项>[/<下一层>]]。
// 标题就是单元名，下面一行是课题、负责人、状态；主操作只有「交阶段稿」，在工具栏末端。
// 左边是目录：稿子、投稿和成果、资源、成员、基本信息，每项一行小字说现在怎样；右边直接是内容，默认稿子。
// 手机先是目录（上面放本期阶段稿），点一行进入一页，左上返回。看内容都不弹层，只有填写和确认才弹，一次一个。
// 数据、权限、接口调用与改版前相同。旧地址照旧能打开：now、history、biweekly → 稿子，outcome、badges → 投稿和成果，roster → 成员。
import { useCallback, useEffect, useRef, useState, type ComponentProps, type MutableRefObject } from 'react';
import { useViews, rpc, type ApiGrant, type BiweeklyReport, type BiweeklyStatus, type Achievement, type Me, type Milestone, type Project, type ProjectAllocation, type ProjectAsset, type ProjectMember, type Req, type ResourceRequest, type Submission, type UnitExec, type UnitNameIssue } from '../../api';
import { UnitNameBanner, UnitNameHint } from '../../unitName';
import { day, num, today } from '../../ui';
import { UNIT_STATUS, unitHref, type UnitTab } from '../../unitBasics';
import { periodOf, type Pitch, type Query, type SnapPdf, type Snapshot } from '../../iterate';
import { SnapshotDialog } from '../../aldine';
import type { UnitProgress } from '../../unitProgress';
import type { UnitShare } from '../../token';
import { ReportForm, aldineLinkOf } from '../../pages/Biweekly';
import { researchHref, topicHref } from '../../nav';
import { go as navTo } from '../../bridge';
import { LOCALE, t } from '../../i18n';
import { useToolbar } from '../../app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { Empty, FormSheet, Loading } from '../kit';
import { onPost } from '../../lens';
import { ActHost, Primary } from '../list';
import { PageScope, SplitView, type PageInfo, type PaneItem } from '../split';
import { articlesOf, articlesText } from '../outcome/articles';
import { CurrentDraft, DraftPane, type DraftData, type ReviewNote } from './DraftPane';
import { OutcomePane } from './OutcomePane';
import { ResourcePane, type ComputeGrant } from './ResourcePane';
import { MembersPane } from './MembersPane';
import { BasicsPane, type Act, type Stall } from './parts';

type Pane = 'history' | 'outcome' | 'resource' | 'roster' | 'basics';
// 地址里的一项落到目录的哪一项；now（不带一项的地址）在电脑上是稿子，在手机上停在目录
const FROM: Record<string, Pane> = { now: 'history', history: 'history', biweekly: 'history', outcome: 'outcome', badges: 'outcome', resource: 'resource', roster: 'roster', basics: 'basics' };

type Views = {
  units: Project[]; members: ProjectMember[]; shares: UnitShare[]; snaps: Snapshot[]; pitches: Pitch[]; queries: Query[]; notes: ReviewNote[]; spdf: SnapPdf[];
  bw: BiweeklyStatus[]; reps: BiweeklyReport[];
  uprog: UnitProgress[]; ustatus: { project_id: string; status: Stall }[]; names: UnitNameIssue[]; th: { id: string }[]; subs: Submission[]; achs: Achievement[]; ms: Milestone[]; ubal: { balance: string }[];
};
export function NativeUnitPage({ me, id, tab, item }: { me: Me; id: string; tab: string; item?: string }) {
  const f = { project_id: id };
  const { data, error, reload: reloadPage } = useViews<Views>({
    units: ['project', { id }], members: ['project_member', f], shares: ['unit_share', f], snaps: ['snapshot', f], pitches: ['snapshot_pitch', f], queries: ['query', f], notes: ['review_note', f], spdf: ['snapshot_pdf'],
    bw: ['biweekly_status', f], reps: ['biweekly_report', f],
    uprog: ['unit_progress', f], ustatus: ['unit_status', f], names: ['unit_name_check', { unit_id: id }], th: ['thesis_unit', { id }], subs: ['submission', f], achs: ['achievement', f], ms: ['milestone', f], ubal: ['unit_coin_balance', f],
  }, id);
  // 「资源」一栏的数据点开才取；办完事两边一起重取
  const resReload = useRef<(() => void) | null>(null);
  const reload = useCallback(() => { reloadPage(); resReload.current?.(); }, [reloadPage]);
  const mobile = useIsMobile();
  const [act, setAct] = useState<Act | null>(null);
  const [snapFor, setSnapFor] = useState<{ s?: Snapshot } | null>(null);
  const [report, setReport] = useState(tab === 'biweekly');
  const [page, setPage] = useState<PageInfo | null>(null);
  useEffect(() => { if (tab === 'biweekly') setReport(true); }, [tab]);
  useEffect(() => { window.scrollTo(0, 0); }, [tab, item]);

  const r = data?.units[0], per = periodOf(today());
  const live = r?.unit_status === 'active', onRoster = !!r && (r.owner_id === me.id || r.member), canSubmit = live && onRoster;
  // 资源只给本单元的人、所挂课题的负责人和有岗位的人看；其他人来看研究单元，目录里没有这一项
  const lead = !!r && (r.owner_id === me.id || r.mine), seesRes = onRoster || lead || onPost(me);
  const snaps = data ? [...data.snaps].sort((a, b) => b.seq - a.seq) : [], cur = snaps.find((x) => day(x.period_start) === per && !x.title);
  const prog = data?.uprog[0], stall: Stall = live ? prog?.stall ?? data?.ustatus[0]?.status ?? 'active' : 'active';
  const at: Pane = FROM[tab] === 'resource' && !seesRes ? 'history' : FROM[tab] ?? 'history', atDir = mobile && tab === 'now';
  // 标题、返回：电脑上标题一直是单元名；手机进入一项后写那一项的名字，左上返回上一层
  const inner = mobile && !atDir ? page : null;
  const status = !r ? undefined : inner ? r.name : <>{r.parent_id && <><a className="hover:underline" href={topicHref(r.parent_id)}>{r.parent_name}</a>{' · '}</>}{r.owner_name ?? '—'} · {r.unit_status ? UNIT_STATUS[r.unit_status] : ''}{stall !== 'active' && ` · ${t('已停滞')}`}</>;
  const back = !mobile || !r ? undefined : atDir ? { label: t('研究目录'), href: researchHref('dir') } : inner?.back ?? { label: r.name, href: unitHref(r.id) };
  useToolbar({ status, title: inner?.title ?? r?.name, back, primary: canSubmit && !cur && (atDir || at === 'history') ? <Primary onClick={() => setSnapFor({})}>{t('交阶段稿')}</Primary> : undefined },
    [r?.id, r?.name, r?.owner_name, r?.unit_status, stall, canSubmit, !!cur, atDir, at, mobile, inner?.title, back?.href]);

  if (!data) return <Loading error={error} />;
  if (!r) return <div className="py-6"><Empty>{t('研究单元不存在或无权查看。')}<a className="ml-2 text-brand hover:underline" href="#/research">{t('返回研究目录')}</a></Empty></div>;
  if (r.layer !== 'paper') { location.replace(topicHref(r.id)); return <Loading />; }

  const members = data.members.filter((m) => !m.left_on), papers = articlesOf(data.subs, data.achs, data.ms).articles;
  const href = (k: Pane) => unitHref(r.id, k);
  const items: PaneItem[] = [
    { key: 'history', label: t('稿子'), sub: !live ? t('{n} 次阶段稿', { n: snaps.length }) : cur ? t('本期已交') : t('本期未交'), href: href('history') },
    { key: 'outcome', label: t('投稿和成果'), sub: articlesText(papers), href: href('outcome') },
    ...(seesRes ? [{ key: 'resource', label: t('资源'), sub: t('{0} 名义币', { 0: num(data.ubal[0]?.balance ?? 0).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) }), href: href('resource') }] : []),
    { key: 'roster', label: t('成员'), sub: t('{n} 人', { n: members.length }), href: href('roster') },
    { key: 'basics', label: t('基本信息'), sub: !r.aldine_main ? t('未绑定 Aldine') : r.target_venue ? t('目标 {0}', { 0: r.target_venue }) : r.code, href: href('basics') },
  ];

  const canEditCur = !!cur?.can_edit && !data.pitches.some((x) => x.snapshot_id === cur.id && x.status === 'closed');
  const bw = data.bw[0], reps = [...data.reps].sort((a, b) => b.period_start.localeCompare(a.period_start));
  const draft: DraftData = { r, me, live, onRoster, snaps, cur, canEditCur, pitches: data.pitches, bw, prog, stall, onSnap: (s) => setSnapFor({ s }), onReport: () => setReport(true), reload };
  const roster = (): [string, string][] => {
    const m = members.filter((x) => x.user_id).map((x): [string, string] => [x.user_id!, x.user_name]);
    return r.owner_id && !m.some(([uid]) => uid === r.owner_id) ? [[r.owner_id, r.owner_name ?? t('负责人')], ...m] : m;
  };
  const uploaded = (s?: Snapshot) => !!s && data.spdf.some((x) => x.snapshot_id === s.id && x.source === 'upload' && x.ready);
  // 改名（0654）：负责人、所挂课题的负责人、中心负责人都能改；名字按命名规矩查，填写时就提示
  const canRename = live && (r.mine || r.owner_id === me.id || r.parent_owner_id === me.id || me.role === 'director'), thesis = data.th.some((x) => x.id === r.id);
  const rename: Act | undefined = canRename ? { title: t('修改名称：{name}', { name: r.name }), submitLabel: t('保存'),
    hint: t('只改名称，编号 {code}、负责人和{0}不变。{1}', { code: r.code, 0: t('所挂课题'), 1: t('名字写研究的问题或贡献，不写体裁、人名，不中英混写；毕业论文研究单元用论文题目。改名记入动态，并通知负责人和所挂课题的负责人。') }),
    fields: [{ name: 'name', label: t('名称'), value: r.name }], run: (v) => rpc('rename_project', { id: r.id, name: v.name }),
    extra: (v) => <UnitNameHint name={v.name ?? ''} thesis={thesis} /> } : undefined;
  const issue = data.names.find((x) => x.unit_id === r.id && x.owner_id === me.id), banner = issue && <UnitNameBanner problems={issue.problems} due={issue.due} />;

  // 双周表：登记日、本人能登时才有登记表；不能登的打开旧链接只到「稿子」
  const fill = report && !!bw?.can_fill && !!bw.open;
  const closeReport = () => { setReport(false); if (tab === 'biweekly') navTo(href('history'), true); };

  return (
    <PageScope value={setPage}>
      <SplitView items={items} value={atDir ? null : at} label={t('研究单元的目录')} top={<>{banner}<div className="[&>section>div:first-child]:mt-0"><CurrentDraft {...draft} /></div></>}>
        {at === 'history' && <DraftPane d={draft} base={href('history')} item={item} reps={reps} queries={data.queries} notes={data.notes} act={setAct} />}
        {at === 'outcome' && <OutcomePane me={me} unit={r} snaps={data.snaps} arr={live && (lead || onPost(me))} base={href('outcome')} item={item} setAct={setAct} listBack={{ label: t('投稿和成果'), href: href('outcome') }} />}
        {at === 'resource' && <UnitResource me={me} unit={r} live={live} base={href('resource')} item={item} spends={lead || onPost(me)} setAct={setAct} onChange={reload} reloadRef={resReload} />}
        {at === 'roster' && <MembersPane r={r} me={me} all={data.members} shares={data.shares} />}
        {at === 'basics' && <BasicsPane unit={r} me={me} onChange={reload} setAct={setAct} rename={rename} banner={banner} />}
      </SplitView>
      {snapFor && <Legacy><SnapshotDialog unit={r} cur={snapFor.s} uploaded={uploaded(snapFor.s)} history={snaps} roster={roster()} me={me} period={per} onClose={() => setSnapFor(null)} onDone={reload} /></Legacy>}
      {fill && <FormSheet open onClose={closeReport} title={t('双周表')} description={t('只在每期第一天登记，当天 24:00 截止，不补登。')} detent="full" wide>
        <Legacy><ReportForm key={`${r.id}-${day(bw.period_start)}`} unit={bw} period={day(bw.period_start)} cur={reps.find((x) => day(x.period_start) === day(bw.period_start))} last={reps.find((x) => day(x.period_start) < day(bw.period_start))}
          link={aldineLinkOf(data.snaps, data.spdf, data.members, bw, day(bw.period_start), me.id, r.aldine_main)} onSaved={() => { reload(); closeReport(); }} /></Legacy></FormSheet>}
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

// /unit/mine[/<一项>]：本人的研究单元。按本人能登记双周表的研究单元（负责人或名单里的人、进行中）：
// 一个的直接进它的主页（这一项照带）；多个的到研究目录「我参与的」；一个也没有的到研究纵览
export function NativeUnitMine({ tab }: { me: Me; tab: string }) {
  const { data, error } = useViews<{ bw: BiweeklyStatus[] }>({ bw: ['biweekly_status'] });
  const mine = data ? data.bw.filter((s) => s.can_fill) : null;
  const to = !mine ? null : mine.length === 1 ? unitHref(mine[0].project_id, tab in FROM ? tab as UnitTab | 'biweekly' : undefined)
    : mine.length > 1 ? researchHref('dir', 'mine') : '#/s-research';
  useEffect(() => { if (to) navTo(to, true); }, [to]);
  return <Loading error={error} />;
}
