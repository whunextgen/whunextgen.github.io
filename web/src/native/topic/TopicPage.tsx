// 课题页（原生页面，shadcn/ui）：/topic/<编号或 id>[/budget|spend|units|people][/<年度>]，五段，概况为默认；公共课题只有概况、预算、支出。
// 改版（12-16，Apple HIG 方向）：页头写名称、负责人和经费概况（预算、已用、可用，金额中性色）；分段控件代替标签；
// 概况里是下属研究单元（每行状态和本期推进小环，手机上左滑）、里程碑时间线（奖金和津贴的入口照现有的劳务提报）和徽章占位。
// 课题管钱和里程碑，研究单元管迭代。工具栏标题保持「课题」，状态行写编号和负责人；兑币、发奖金是工具栏上的分组按钮，到「预算」里对应的一节。
// 数据、地址、权限与旧页面（pages/Project.tsx 的 TopicPage）相同：同一组视图（useViews）、同一套 rpc。
// 页头、概况、支出（合计）、研究单元、成员名单是原生的；预算一栏（上限、申请延续、预算行、明细填报、设备与劳务、调剂、按研究单元分列、兑币、复盘）
// 以及支出明细表、设备 / 接口额度 / 资源申领 / 卡时几节沿用原来的组件，放在 Legacy 容器里，业务逻辑不变。
import { useEffect, useState, type ReactNode } from 'react';
import type { UnitProgress } from '../../unitProgress';
import { useToolbar } from '../../app/Toolbar';
import { cn } from 'cn';
import { ChevronRight, Gift, Pencil, Repeat, UserPlus } from 'lucide-react';
import { personLabel, rpc, useViews, type BudgetAlloc, type BudgetCoinExchange, type LineAdjust, type BudgetTier, type CoinQuarter, type ModuleTopic, type ProjectTag, type ResearchUnit, type TierPick, type TopicUnitExec, type Req, type ResourceRequest, type BudgetCategory, type BudgetLine, type BudgetShift, type BudgetYear, type CapRequest, type LineExec, type Me, type PeoplePick, type PersonPick, type Project, type ProjectAllocation, type ProjectAsset, type ProjectCap, type ProjectMember, type TopicMemberEffective, type ProjectBudget, type UnitApply } from '../../api';
import { Badge as LBadge, Empty as LEmpty, can, day, money, num, pct, scrollToAnchor, today } from '../../ui';
import { onPost } from '../../lens';
import { Track, execSegs } from '../../tree';
import { unitStage, TopicApply } from '../../pages/Apply';
import { BudgetPage, STAGE_TEXT } from '../../pages/Budget';
import { CapReqTable, askAct, capAct, capped, type Act } from '../../pages/Caps';
import { RequestTable } from '../../pages/Requests';
import { Review } from '../../pages/Review';
import { myTopics, typeText, topicTabs, ProjectAssets, ProjectAllocs, ResReqList } from '../../pages/Project';
import { useShiftRatio, pctText } from '../../finparam';
import { topicHref, yearHref, type TopicTab } from '../../nav';
import { TopicHours, qFY, qLabel, type UnitShare } from '../../token';
import { t, tn, LOCALE } from '../../i18n';
import { unitHref, type UnitTab } from '../../unitBasics';
import { NasPath } from '../../nasPath';
import { ProjectStaffActs } from '../../pages/Projects';
import { EquipPlan } from '../../pages/EquipPlan';
import { LaborPanel } from '../../pages/Labor';
import { ObjectEvents } from '../../objectEvents';
import { go as navigate } from '../../bridge';
import { Legacy } from '@/components/legacy';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ActDialog, Empty, Loading, PageHeader, Segmented, Stat, StatusBadge } from '../kit';
import { Dash, Hint } from '../research/ResearchPage';
import { Group, GroupHead, GroupRow } from '../group';
import { TopicBadgesSlot } from '../slots';
import { FundSummary, MilestoneTimeline, TopicUnitList } from './parts';

const path = (href: string) => href.replace(/^#/, '');
// 打开的是研究单元时，换到研究单元主页最接近的一栏
const UNIT_TAB: Record<TopicTab, UnitTab | undefined> = { overview: undefined, budget: 'resource', spend: 'resource', units: undefined, people: 'roster' };
type Seg = ReturnType<typeof execSegs>[number];
// 执行条：已入账（朱红）、已承诺（浅朱红）、可用（浅灰）；金色只给实际币，这里不用；与旧页面的 Track 同一组数
const SEG: Record<string, string> = { sa: 'bg-brand', sc: 'bg-brand/35', sr: 'bg-secondary' };
export function ExecBar({ segs, cap, className }: { segs: Seg[]; cap?: string; className?: string }) {
  const shown = segs.filter((s) => s.value > 0);
  return (
    <div className={className}>
      {cap && <div className="mb-1.5 text-xs text-muted-foreground">{cap}</div>}
      <div className="flex h-2.5 overflow-hidden rounded-full bg-secondary" role="img" aria-label={shown.map((s) => s.tip).join(t('；'))}>
        {shown.map((s, i) => <i key={i} className={cn('block h-full', SEG[s.cls.split(' ')[0]] ?? 'bg-muted-foreground/40')} style={{ flex: `${s.value} ${s.value} 0` }} title={s.tip} />)}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
        {shown.map((s, i) => <span key={i} className="inline-flex items-center gap-1"><i className={cn('inline-block size-2 rounded-[2px]', SEG[s.cls.split(' ')[0]] ?? 'bg-muted-foreground/40')} />{s.tip.split('，')[0]}</span>)}
      </div>
    </div>
  );
}

export function NativeTopic({ me, id: idArg, tab: tabArg, start }: { me: Me; id: string; tab: TopicTab; start: string }) {
  const director = can(me, 'budget.approve'), staff = can(me, 'read.finance');
  const ratio = useShiftRatio();
  const { data, error, reload } = useViews<{ projects: Project[]; years: BudgetYear[]; lines: BudgetLine[]; exec: LineExec[]; cats: BudgetCategory[]; shifts: BudgetShift[];
    members: ProjectMember[]; eff: TopicMemberEffective[]; people: PeoplePick[]; persons: PersonPick[]; shares: UnitShare[]; ustatus: { project_id: string; status: 'active' | 'stalled' | 'terminate' }[]; caps: ProjectCap[]; capreqs: CapRequest[]; assets: ProjectAsset[]; pallocs: ProjectAllocation[]; tags: ProjectTag[]; ue: TopicUnitExec[]; budgets: ProjectBudget[]; reqs: Req[]; resreqs: ResourceRequest[]; uapps: UnitApply[]; cqs: CoinQuarter[]; cxs: BudgetCoinExchange[];
    runits: ResearchUnit[]; uprog: UnitProgress[]; picks: TierPick[]; tiers: BudgetTier[]; mods: ModuleTopic[]; allocs: BudgetAlloc[]; adjusts: LineAdjust[] }>({
    reqs: ['request'], resreqs: ['resource_request'], uapps: ['unit_apply'], cqs: ['coin_quarter'], cxs: ['budget_coin_exchange'],
    tags: ['project_tag'], ue: ['topic_unit_exec'], budgets: ['project_budget'],
    projects: ['project'], years: ['budget_year'], lines: ['budget_line'], exec: ['line_exec'], cats: ['budget_category'], shifts: ['budget_shift'],
    members: ['project_member'], eff: ['topic_member_effective'], people: ['people_pick'], persons: ['person_pick'], shares: ['unit_share'], ustatus: ['unit_status'], caps: ['project_cap'], capreqs: ['cap_request'], assets: ['topic_asset'], pallocs: ['project_allocation'],
    runits: ['research_unit'], uprog: ['unit_progress'], picks: ['tier_pick'], tiers: ['budget_tier'], mods: ['module_topic'], allocs: ['budget_alloc'], adjusts: ['line_adjust'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const [showPosted, setShowPosted] = useState(false);
  const [tab, setTab] = useState<TopicTab>(tabArg);
  const found = data?.projects.find((x) => x.id === idArg || x.code === idArg);
  const mineList = data && idArg === 'mine' ? myTopics(me, data.projects) : null;
  // 工具栏：状态行写编号和负责人；课题负责人和中心负责人另有「兑币」「发奖金」两个分组按钮，到「预算」里对应的一节（兑换在算力行上，奖金和津贴照现有的劳务提报）
  const toBudget = (sec: string) => { setTab('budget'); if (found) history.replaceState(null, '', path(topicHref(found.id, 'budget', start))); setTimeout(() => scrollToAnchor(sec), 60); };
  const tbStatus = found && found.layer !== 'paper' ? [found.code, found.kind === 'public' ? t('公共课题') : '', found.owner_name ? t('负责人 {0}', { 0: found.owner_name }) : ''].filter(Boolean).join(' · ') : undefined;
  // 只给课题负责人和中心负责人；财务岗能看能改预算，但不在工具栏上出这两个按钮
  const tbOwner = !!found && found.layer !== 'paper' && found.seen && (found.owner_id === me.id || me.role === 'director') && found.active && found.kind !== 'public';
  useToolbar({ status: tbStatus, group: tbOwner ? <>
    <Button variant="ghost" size="sm" className="h-7 rounded-full px-2.5 text-sub" onClick={() => toBudget('sec-budget')}><Repeat className="size-3.5" />{t('兑币')}</Button>
    <i aria-hidden className="h-4 w-px bg-[var(--zz-sep-2)]" />
    <Button variant="ghost" size="sm" className="h-7 rounded-full px-2.5 text-sub" onClick={() => toBudget('sec-labor')}><Gift className="size-3.5" />{t('发奖金')}</Button>
  </> : undefined }, [tbStatus, tbOwner, found?.id, start]);
  // 换地址（location.replace，不留历史）：研究单元到研究单元主页；mine 只有一个课题的直接进，一个都没有的到年度预算（财务岗、中心负责人）或财务纵览
  const target = !data ? null : found?.layer === 'paper' ? unitHref(found.id, UNIT_TAB[tabArg])
    : mineList?.length === 1 ? topicHref(mineList[0].id, tabArg, start)
    : mineList?.length === 0 ? (staff ? yearHref(start, '') : '#/s-finance') : null;
  useEffect(() => { if (target) navigate(target, true); }, [target]);
  if (!data || target) return <Loading error={error} />;
  if (mineList) return <MineTopics rows={mineList} tab={tabArg} year={start} />;
  const r = found;
  if (!r) return <><PageHeader title={t('课题')} /><Empty>{t('课题不存在或无权查看。')}<a className="ml-1 text-brand underline underline-offset-2" href="/research">{t('返回研究目录')}</a></Empty></>;
  const un = typeText(r);   // 本页是课题还是中心公共开支
  const isPublic = r.kind === 'public';
  // 预算、支出只列给负责人、有岗位的人，以及在这个课题或它名下研究单元里的人；能不能看到数照旧由接口判断
  const inside = r.mine || r.member || r.owner_id === me.id || onPost(me) || data.projects.some((x) => x.parent_id === r.id && (x.member || x.owner_id === me.id));
  const tabs = topicTabs(r).filter(([k]) => inside || (k !== 'budget' && k !== 'spend'));
  const cur: TopicTab = tabs.some(([k]) => k === tab) ? tab : 'overview';
  const renameAct = (): Act => ({ title: t('修改名称：{name}', { name: r.name }), submitLabel: t('保存'),
    hint: t('只改名称，编号 {code}、负责人和{0}不变。{1}', { code: r.code, 0: t('名下的研究单元'), 1: t('改名后通知中心负责人。') }),
    fields: [{ name: 'name', label: t('名称'), value: r.name }], run: (v) => rpc('rename_project', { id: r.id, name: v.name }) });
  if (!r.seen) return <>
    <PageHeader crumb={<><a className="hover:text-foreground" href="/research">{t('研究目录')}</a> · {r.code} · {un}{r.owner_name ? t(' · 负责人 {owner_name}', { owner_name: r.owner_name }) : ''}{r.active ? '' : t(' · 已停用')}</>} title={r.name} />
    <Empty>{tn('该{un}的预算和执行情况仅负责人、财务岗和中心负责人可查看。', { un })}{r.member ? t('本人在成员名单中，可在「支出申请」中从该{un}的预算行提交支出申请。', { un }) : ''}</Empty></>;
  const years = data.years.slice().sort((a, b) => b.year - a.year);
  const cat = new Map(data.cats.map((c) => [c.id, c.name]));
  const kids = data.projects.filter((x) => x.parent_id === r.id).sort((a, c) => Number(c.active) - Number(a.active) || a.code.localeCompare(c.code));
  const has = (pid: string, yr: number) => data.lines.some((l) => l.project_id === pid && l.year === yr) || data.exec.some((l) => l.project_id === pid && l.year === yr);
  // 地址没带年度时取本中心年度（按结束那年命名，11 月起算下一年）：原来取「最晚一个有数的年度」，库里有往后几年的年度时页首就跳到很远的年份
  const fy = qFY(today()), near = years.filter((x) => x.year <= fy + 1), hasAny = (yr: number) => has(r.id, yr) || kids.some((k) => has(k.id, yr));
  const y = years.find((x) => x.year === Number(start)) ?? near.find((x) => x.year === fy && x.stage !== 'closed' && hasAny(x.year))
    ?? near.find((x) => x.stage !== 'closed' && hasAny(x.year)) ?? near.find((x) => x.year === fy) ?? near.find((x) => x.stage !== 'closed') ?? near[0] ?? years[years.length - 1];
  // 分课题下达（0129）：年度还在「已核定」时，本课题已由财务岗审核下达的，也按执行中显示（预算执行、支出、兑换名义币）
  const topicIssued = !!y && y.stage === 'fixed' && data.budgets.some((b) => b.project_id === r.id && b.year === y.year && !!b.issued_at);
  const year = y?.year ?? 0, run = y?.stage === 'issued' || y?.stage === 'closed' || topicIssued;
  // 切换标签、年度只换地址不重载整页，复制下来的链接直接到这一栏；年度只在地址里带了的才写
  const go = (k: TopicTab) => { setTab(k); history.replaceState(null, '', path(topicHref(r.id, k, start))); };
  const execOf = (pid: string) => data.exec.filter((l) => l.project_id === pid && l.year === year);
  const linesOf = (pid: string) => data.lines.filter((l) => l.project_id === pid && l.year === year);
  const best = (l: BudgetLine) => num(l.fixed ?? l.applied ?? l.declared);
  // 一个研究单元这一年的预算、已用、已入账；下达之前只有预算
  const tot = (pid: string) => { const ex = execOf(pid), ls = linesOf(pid);
    return run && ex.length ? { budget: ex.reduce((s, l) => s + num(l.fixed), 0), used: ex.reduce((s, l) => s + num(l.used), 0), actual: ex.reduce((s, l) => s + num(l.actual), 0), n: ex.length }
      : { budget: ls.reduce((s, l) => s + best(l), 0), used: 0, actual: 0, n: ls.length }; };
  const own = tot(r.id), kt = kids.filter((k) => k.active || tot(k.id).n > 0).map((k) => ({ k, tv: tot(k.id) }));
  const all = kt.reduce((s, x) => ({ budget: s.budget + x.tv.budget, used: s.used + x.tv.used, actual: s.actual + x.tv.actual }), { budget: own.budget, used: own.used, actual: own.actual });
  const capOf = (yr: number) => data.caps.find((c) => c.project_id === r.id && c.year === yr);
  const cap = capped(r) ? capOf(year) : undefined;
  const rows = execOf(r.id), draft = linesOf(r.id);
  const stageWord = (l: BudgetLine) => l.fixed != null ? t('核定数') : l.applied != null ? t('申请数') : t('申报数');
  const proposed = data.tags.some((tv) => tv.id === r.id && tv.proposed);

  // 调剂：课题内各预算行之间挪，全年累计不超过年度预算的一定比例（规则参数 shift_free_ratio，默认 10%）负责人自己定，超过的交中心负责人批
  const fam = new Set([r.id, ...kids.map((k) => k.id)]);
  const shifts = data.shifts.filter((s) => s.year === year && (s.project_id === r.id || s.to_project_id === r.id || (!!s.to_project_id && fam.has(s.project_id)))).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const canShift = r.mine && !isPublic && y?.stage === 'issued' && rows.length > 1 && !shifts.some((s) => s.status === 'pending');
  const shiftAct = (): Act => { const total = rows.reduce((s, l) => s + num(l.fixed), 0);
    const done = shifts.filter((s) => s.status === 'applied' && !s.decided_by_name && !s.to_project_id).reduce((tv, s) => tv + num(s.amount), 0);
    return { title: t('预算调剂：{name}', { name: r.name }), submitLabel: t('调剂'),
      hint: t('在本{un} {year} 年度的预算行之间调剂，核定数合计不变。调出预算行只能调出尚未使用的部分。本年度已自行调剂 {0}，累计不超过年度预算的 {pct}（{1}）直接生效；超过的报中心负责人审批，审批前不生效。', { un, year, 0: money(done), 1: money(total * ratio), pct: pctText(ratio) }),
      fields: [{ name: 'from_line', label: t('调出预算行'), options: rows.filter((l) => num(l.fixed) - num(l.used) > 0).map((l): [string, string] => [l.id, t('{purpose}，剩余 {0}', { purpose: l.purpose, 0: money(num(l.fixed) - num(l.used)) })]) },
        { name: 'to_line', label: t('调入预算行'), options: rows.map((l): [string, string] => [l.id, t('{purpose}，核定 {0}', { purpose: l.purpose, 0: money(l.fixed) })]) },
        { name: 'amount', label: t('金额（元）'), type: 'number' }, { name: 'note', label: t('原因') }],
      run: (v) => rpc('shift_budget', { from_line: v.from_line, to_line: v.to_line, amount: v.amount, note: v.note }) }; };
  // 每行调剂进出的净额（已生效的；核定数已含）
  const shiftNet = (lid: string) => data.shifts.filter((s) => s.status === 'applied' && s.year === year).reduce((tv, s) => tv + (s.to_line === lid ? num(s.amount) : 0) - (s.from_line === lid ? num(s.amount) : 0), 0);

  const capreqs = data.capreqs.filter((x) => x.project_id === r.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const assets = data.assets.filter((a) => a.project_id === r.id).sort((a, b) => b.received_on.localeCompare(a.received_on));
  const allocs = data.pallocs.filter((a) => a.project_id === r.id).sort((a, b) => Number(b.current) - Number(a.current) || b.from_date.localeCompare(a.from_date));

  // 流程：申报 → 核定下达 → 支出申请 → 学校入账 → 年度决算
  const stepNo = !y ? 1 : y.stage === 'closed' ? 7 : run ? (all.actual > 0 ? 5 : 3) : y.stage === 'declare' ? 1 : 2;
  const pendingAmt = Math.max(all.used - all.actual, 0);
  // 本课题连同研究单元的支出申请：从申请到学校入账
  const mineReqs = data.reqs.filter((x) => x.project_id != null && fam.has(x.project_id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const rq = (st: Req['status']) => mineReqs.filter((x) => x.status === st);
  const rsum = (list: Req[]) => list.reduce((tv, x) => tv + num(x.status === 'posted' ? x.posted_amount ?? x.amount : x.amount), 0);
  const openReqs = mineReqs.filter((x) => ['pending', 'committed', 'at_school', 'returned'].includes(x.status));
  const resReqs = data.resreqs.filter((x) => x.project_id != null && fam.has(x.project_id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  // 课题预算兑换名义币（0164、0180）：「算力与模型接口」科目由课题负责人按季度兑成研究单元的名义币，当季作废，兑满即止
  const coinCats = new Set(data.cats.filter((c) => c.coin).map((c) => c.id));
  const cq = data.cqs.find((x) => x.current);
  const cqLeft = cq ? num(cq.total) - num(cq.exchanged) : 0;
  const coinUnits = kids.filter((k) => k.active && !data.tags.some((tv) => tv.id === k.id && tv.proposed));
  const myX = data.cxs.filter((x) => x.topic_id === r.id || x.unit_id === r.id).sort((a, b) => b.at.localeCompare(a.at));
  const canX = (l: LineExec) => r.mine && run && !!y && y.stage !== 'closed' && (!cq || y.year === qFY(cq.q_start)) && coinCats.has(l.category_id) && num(l.fixed) - num(l.used) > 0 && coinUnits.length > 0;
  const xAct = (l: LineExec): Act => ({ title: t('兑换名义币：{purpose}', { purpose: l.purpose }), submitLabel: t('兑换'),
    hint: !cq ? t('本季度的兑换总额和比例尚未公布，请等财务岗公布。')
      : t('本季度是 {0}，兑的是 {1} 年度预算。1 元预算兑 {2} 名义币，全中心还可兑 {3}，兑满即止。这一行还可兑 {4}。兑得的名义币记入所选研究单元的账上，由研究单元负责人换 API 额度或 GPU 卡时；只能单向兑换，不能兑回预算。', { 0: qLabel(cq.q_start), 1: qFY(cq.q_start), 2: num(cq.rate), 3: money(cqLeft), 4: money(num(l.fixed) - num(l.used)) }),
    fields: [{ name: 'unit_id', label: t('记入研究单元'), options: coinUnits.map((k): [string, string] => [k.id, `${k.code} ${k.name}`]) }, { name: 'amount', label: t('兑掉的预算（元）'), type: 'number' }],
    run: (v) => rpc('exchange_budget', { line_id: l.id, unit_id: v.unit_id, amount: v.amount }) });

  // 本年度的档次：评定的档次，没评定的是申请的档次；方案直接确定金额的课题、公共课题不评档次
  const pick = data.picks.find((k) => k.year === year && k.project_id === r.id);
  const tierName = (id: string | null) => data.tiers.find((tv) => tv.id === id)?.name;
  const direct = data.mods.find((m) => m.year === year && m.project_id === r.id);
  const tierText = !y ? '—' : direct ? t('方案直接确定 {0}', { 0: money(direct.amount) }) : pick ? (pick.rejected ? t('不予通过') : pick.decided_tier_id ? tierName(pick.decided_tier_id) ?? '—' : t('申请「{0}」，待评定', { 0: tierName(pick.tier_id) ?? '—' }))
    : isPublic ? t('不评档次') : y.stage === 'declare' ? t('尚未申请') : '—';
  // 研究单元：本期进度、最近里程碑（取研究目录同一张视图，不带预算数字）
  const runits = data.runits.filter((u) => u.topic_id === r.id);
  const live = runits.filter((u) => u.unit_status === 'active');
  const progMap = new Map(data.uprog.map((p) => [p.project_id, p]));
  // 停滞与研究单元页、0637 同一口径：看 unit_progress.stall，读不到（无权看推进）时看 unit_status
  const stalled = live.filter((u) => (progMap.get(u.id)?.stall ?? data.ustatus.find((x) => x.project_id === u.id)?.status ?? 'active') !== 'active');
  const stalledIds = new Set(stalled.map((u) => u.id));
  const order = { active: 0, applying: 1, ended: 2 } as Record<string, number>;

  const yearTabs = (k: TopicTab) => years.length > 1 && (
    <div className="mb-3 flex flex-wrap gap-1.5" role="navigation" aria-label={t('年度')}>
      {years.map((n) => <a key={n.year} className={buttonVariants({ variant: n.year === year ? 'default' : 'outline', size: 'sm' })} aria-current={n.year === year ? 'page' : undefined} href={path(topicHref(r.id, k, n.year))}>{n.year}</a>)}
    </div>);
  const head = <>
    <header className="pt-4 pb-1">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <h1 className="min-w-0 flex-1 text-[22px] leading-tight font-semibold tracking-tight md:text-2xl">{r.name}</h1>
        {r.mine && r.active && !isPublic && !proposed && <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setAct(renameAct())}><Pencil />{t('修改名称')}</Button>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sub text-muted-foreground">
        <span className="font-mono text-small">{r.code}</span><span aria-hidden>·</span><span>{un}</span>
        {r.owner_name && <><span aria-hidden>·</span><span>{t('负责人')} <b className="font-medium text-foreground">{r.owner_name}</b></span></>}
        {[proposed && t('待立项'), data.tags.some((tv) => tv.id === r.id && tv.morningstar) && t('晨星'), r.active === false && t('已停用')].filter(Boolean).map((x) =>
          <span key={String(x)} className="inline-flex h-6 items-center rounded-full bg-[var(--zz-fill)] px-2.5 text-small font-medium text-foreground/80">{x}</span>)}
      </div>
    </header>
    <div className="mt-4">
      <FundSummary year={y?.year ?? null} run={run} budget={own.n || kt.length ? all.budget : 0} used={all.used} actual={all.actual} cap={cap ? num(cap.amount) : undefined}
        empty={!y ? t('暂无已启动的年度预算。') : t('预算下达后显示执行情况。')} />
    </div>
    <div className="mt-3"><Legacy><ProjectStaffActs me={me} r={r} onChange={reload} /></Legacy></div>
    <div className="mt-5 mb-4 flex justify-center">
      <Segmented value={cur} onChange={(k) => go(k)} options={tabs.map(([k, label]) => [k, k === 'units' ? t('单元') : label] as [TopicTab, string])} label={t('课题的分段')} className="md:min-w-[24rem]" />
    </div>
  </>;

  // ---------- 概况 ----------
  const steps = y ? [
    { nm: t('立项或延续申请'), ds: t('每年申请档次并提交明细'), v: own.n || kt.length ? t('{0} 行', { 0: own.n + kt.reduce((tv, x) => tv + x.tv.n, 0) }) : t('未填报'), f: run ? t('已申请') : STAGE_TEXT[y.stage] },
    { nm: t('评定下达'), ds: t('联席会议评定后下达到经费卡'), v: run ? money(all.budget) : '—', f: run ? t('核定数') : t('尚未下达') },
    { nm: t('支出申请'), ds: t('从预算行提交，批准后占用预算'), v: run ? t('{0} 笔', { 0: rq('pending').length + rq('committed').length }) : '—', f: run ? t('待确认 {length} 笔 · 已承诺 {0}', { length: rq('pending').length, 0: money(pendingAmt) }) : t('下达后方可申请') },
    { nm: t('提交报销'), ds: t('财务岗将报销材料交学校'), v: run ? t('{length} 笔审核中', { length: rq('at_school').length }) : '—', f: run ? t('{length} 笔待提交{0}', { length: rq('committed').length, 0: rq('returned').length ? t(' · {length} 笔退回', { length: rq('returned').length }) : '' }) : '' },
    { nm: t('学校入账'), ds: t('以学校明细账的入账为准'), v: run ? money(all.actual) : '—', f: run ? t('{length} 笔 · 执行率 {0}', { length: rq('posted').length, 0: pct(all.actual, all.budget) }) : '' },
    { nm: t('年度决算'), ds: t('年末未使用的不结转'), v: y.stage === 'closed' ? t('已决算') : t('未决算'), f: run ? t('未使用 {0}', { 0: money(all.budget - all.used) }) : '' },
  ] : [];
  const kv = (k: ReactNode, v: ReactNode, f?: ReactNode) => <GroupRow><span className="w-20 shrink-0 text-muted-foreground">{k}</span><span className="min-w-0 flex-1 font-medium tabular-nums">{v}</span>{f && <span className="shrink-0 text-small text-muted-foreground">{f}</span>}</GroupRow>;
  const overview = <div>
    {!isPublic && <section id="sec-progress" className="scroll-mt-28">
      <GroupHead right={live.length ? t('进行中 {0} · 停滞 {1}', { 0: live.length, 1: stalled.length }) : undefined}>{t('研究单元')}</GroupHead>
      <TopicUnitList rows={[...runits].sort((a, b) => order[a.unit_status] - order[b.unit_status] || a.code.localeCompare(b.code))} prog={progMap} stalled={stalledIds} empty={t('本课题下还没有研究单元。')} />
      <p className="mt-1.5 px-1 text-small text-muted-foreground">{runits[0] ? t('本期 {0} 起。小环是本期推进（双周表、Aldine 提交、专题会讨论），单元名单里的人、课题负责人和中心负责人看得到。', { 0: day(runits[0].period_start) }) : ''}</p>
    </section>}
    {!isPublic && <section id="sec-milestones" className="scroll-mt-28">
      <GroupHead right={tbOwner && run ? <Button size="xs" variant="ghost" className="h-6 text-sub text-brand" onClick={() => toBudget('sec-labor')}>{t('发奖金和津贴')}</Button> : undefined}>{t('里程碑')}</GroupHead>
      <MilestoneTimeline topicId={r.id} />
      <p className="mt-1.5 px-1 text-small text-muted-foreground">{t('投稿、评审、录用、发表是研究单元迭代时间线上的点，不是状态。奖金和津贴从本课题的劳务行出，在「预算 › 劳务」提报，随当月工资表发放。')}</p>
    </section>}
    <section id="sec-overview" className="scroll-mt-28">
      <GroupHead right={y ? t('{year} 年度 · {0}', { year, 0: STAGE_TEXT[y.stage] }) : t('暂无已启动的年度预算')}>{t('概况')}</GroupHead>
      <Group>
        {kv(t('负责人'), r.owner_name ?? '—', isPublic ? t('公共课题 · 只有预算和支出') : t('直属 {0} 人 · 连同单元 {1} 人', { 0: r.direct_members, 1: r.members }))}
        {kv(t('档次'), tierText, pick?.meeting_on ? t('{0} 联席会议', { 0: day(pick.meeting_on) }) : undefined)}
        {kv(t('上限'), cap ? money(cap.amount) : isPublic ? t('不设上限') : '—', cap ? t('剩余可排 {0}', { 0: money(num(cap.amount) - num(cap.used)) }) : capped(r) ? t('评定后档次金额即上限') : undefined)}
        {kv(t('已承诺'), run ? money(pendingAmt) : '—', run ? t('已批准、尚未入账') : t('下达后开始执行'))}
        {kv(t('已入账'), run ? money(all.actual) : '—', run ? t('执行率 {0}', { 0: pct(all.actual, all.budget) }) : undefined)}
      </Group>
      <div className="mt-2"><Legacy><NasPath project={r.id} kv={false} /></Legacy></div>
      <div className="mt-3"><Button variant="secondary" size="sm" onClick={() => go('budget')}>{t('看预算')}</Button></div>
    </section>
    {y && <section className="scroll-mt-28">
      <GroupHead right={t('{0} / 6', { 0: Math.min(stepNo, 6) })}>{t('流程')}</GroupHead>
      <Group>
        {steps.map((g, i) => { const on = i + 1 === stepNo, done = i + 1 < stepNo; return (
          <GroupRow key={g.nm} aria-current={on ? 'step' : undefined} className={cn(!on && !done && 'text-muted-foreground')}>
            <span className={cn('w-6 shrink-0 font-mono text-small', on ? 'font-semibold text-brand' : 'text-muted-foreground')}>0{i + 1}</span>
            <span className="min-w-0 flex-1"><b className={cn('block font-medium', on && 'text-foreground')}>{g.nm}</b><span className="block truncate text-small text-muted-foreground">{g.f || g.ds}</span></span>
            <span className="shrink-0 font-medium tabular-nums text-foreground">{g.v}</span>
          </GroupRow>); })}
      </Group>
    </section>}
    {!isPublic && <><GroupHead>{t('徽章')}</GroupHead><TopicBadgesSlot topicId={r.id} /></>}
    <a className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'mt-3')} href="/outcome">{t('全中心的成果')}</a>
  </div>;
  // ---------- 预算 ----------
  const lineCards = (l: LineExec) => data.allocs.filter((a) => a.line_id === l.id);
  const rejectedLines = data.lines.filter((l) => l.year === year && l.rejected_at && (l.project_id === r.id || data.projects.some((u) => u.id === l.project_id && u.parent_id === r.id)));
  // 学校驳回或少给后待重放的行（0641）：暂停提新支出，写明原因
  const heldLines = data.lines.filter((l) => l.year === year && l.school_hold && (l.project_id === r.id || data.projects.some((u) => u.id === l.project_id && u.parent_id === r.id)));
  // 驳回的行由课题负责人（研究单元的行还有所属课题的负责人）调整，财务岗审核（0311）
  const canAdjust = (l: BudgetLine) => { const lp = data.projects.find((p) => p.id === l.project_id); return !!lp && (lp.owner_id === me.id || data.projects.find((p) => p.id === lp.parent_id)?.owner_id === me.id); };
  const pendingAdj = (l: BudgetLine) => data.adjusts.find((a) => a.line_id === l.id && a.status === 'pending');
  const returnedAdj = (l: BudgetLine) => data.adjusts.filter((a) => a.line_id === l.id && a.status === 'returned').sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))[0];
  const adjustAct = (l: BudgetLine): Act => ({ title: t('调整：{0}', { 0: l.purpose }), submitLabel: t('提交调整'),
    fields: [{ name: 'category', label: t('类别'), value: l.category_id, required: true, options: data.cats.map((c): [string, string] => [c.id, c.name]) },
      { name: 'purpose', label: t('用途'), value: l.purpose, required: true },
      { name: 'q1', label: t('第一季度'), type: 'number', value: String(num(l.q1)) }, { name: 'q2', label: t('第二季度'), type: 'number', value: String(num(l.q2)) },
      { name: 'q3', label: t('第三季度'), type: 'number', value: String(num(l.q3)) }, { name: 'q4', label: t('第四季度'), type: 'number', value: String(num(l.q4)) },
      { name: 'note', label: t('调整理由'), type: 'area', required: true }],
    hint: t('驳回理由：{0}。可改类别、用途和各季度金额，核定数为各季度合计；四个季度都填 0 即撤掉这一行。调整后课题核定数合计不得超过档次金额。提交后由财务岗审核，通过后这一行由财务岗重新核算。', { 0: l.reject_note ?? '' }),
    run: (v) => rpc('submit_line_adjust', { line: l.id, category: v.category || null, purpose: v.purpose, q1: num(v.q1), q2: num(v.q2), q3: num(v.q3), q4: num(v.q4), note: v.note }) });
  const budgetTab = <>
    {staff && y && <div className="actions" style={{ justifyContent: 'flex-start', margin: '0 0 12px' }}>
      {/* 财务岗、中心负责人：到「财务 › 年度预算」，申档一步定位到本课题 */}
      <a className="btn ghost sm" href={yearHref(year, run ? '07' : y.stage === 'declare' ? '02' : '04', `p=${r.id}`)}>{t('到年度预算')}</a>
    </div>}
    {!y ? <section className="card" id="sec-budget"><h3>{t('预算')}</h3><LEmpty>{t('暂无已启动的年度预算。')}</LEmpty></section> : <>
      {capped(r) && (() => { const c = cap; const left = c ? num(c.amount) - num(c.used) : null; const asking = capreqs.some((x) => x.year === year && x.status === 'pending'); return (
        <section className="card" id="sec-cap">
          <h3>{t('上限')} <span className="h3sub">{t('{year} 年度 · 评定后等于档次金额', { year })}</span></h3>
          <div className="scroll"><table>
            <thead><tr><th>{t('年度')}</th><th className="r">{t('上限')}</th><th className="r">{t('已编入预算')}</th><th className="r">{t('剩余可排')}</th><th /></tr></thead>
            <tbody><tr><td>{year}<span className="sub2">{STAGE_TEXT[y.stage]}</span></td>
              <td className="r">{c ? money(c.amount) : <span className="sub2">{t('未设定')}</span>}</td><td className="r">{c ? money(c.used) : '—'}</td>
              <td className={`r ${left != null && left <= 0 ? 'neg' : ''}`}>{left != null ? money(left) : '—'}</td>
              <td className="r"><div className="acts">
                {director && y.stage !== 'closed' && <button className="ghost sm" onClick={() => setAct(capAct(r, year, c))}>{c ? t('修改上限') : t('设定上限')}</button>}
                {r.mine && !director && c && y.stage !== 'closed' && !asking && <button className="sm" onClick={() => setAct(askAct(r, year, c))}>{t('申请提高上限')}</button>}
                {asking && <LBadge tone="warn">{t('提高上限待批')}</LBadge>}</div></td></tr></tbody>
          </table></div>
          <p className="hint">{t('上限约束本课题连同下属研究单元的年度预算合计。上限不足的，负责人写明理由申请提高，中心负责人审批，从机动里出。')}</p>
          {capreqs.length > 0 && <CapReqTable rows={capreqs} director={director} setAct={setAct} />}
        </section>); })()}

      <TopicApply me={me} only={{ id: r.id, year }} onChange={reload} />

      <section className="card" id="sec-budget">
        <h3>{t('预算行')} <span className="h3sub">{t('{year} 年度 · {0}', { year, 0: STAGE_TEXT[y.stage] })}</span></h3>
        {/* 第 04 步核算时放不下、驳回的行（0309）：写清理由；放好或调整核定数之前课题不能核算完成（0311） */}
        {heldLines.length > 0 && <div className="msg bad" id="sec-held">
          <b>{t('暂停提新支出的预算行')}</b>
          <ul>{heldLines.map((l) => <li key={l.id} data-hold="1">{l.purpose}<span className="sub2">{cat.get(l.category_id) ?? '—'} · {t('核定数')} {money(l.fixed)}</span>{t('：')}{l.hold_note}</li>)}</ul>
          <div className="sub2">{t('只这几行暂停，其余预算行照常；已经发生的支出不受影响。需要减额的，财务岗会驳回给你调整。')}</div>
        </div>}
        {rejectedLines.length > 0 && <div className="msg bad" id="sec-rejected">
          <b>{t('核算时驳回的预算行')}</b>
          <ul>{rejectedLines.map((l) => { const pa = pendingAdj(l), ra = returnedAdj(l); return <li key={l.id}>{l.purpose}<span className="sub2">{cat.get(l.category_id) ?? '—'} · {t('核定数')} {money(l.fixed)}</span>{t('：')}{l.reject_note}<span className="sub2">{l.rejected_by_name ?? ''} {day(l.rejected_at)}</span>
            {pa ? <> <LBadge tone="warn">{t('调整待审')}</LBadge><span className="sub2">{num(pa.amount) > 0 ? t('{0} · {1} · 核定数 {2}', { 0: pa.category_name, 1: pa.purpose, 2: money(pa.amount) }) : t('撤掉这一行（核定数 0）')}</span></>
              : <>{ra && <span className="sub2">{t('上次调整已退回：{0}', { 0: ra.decide_note ?? '' })}</span>}
                {y?.stage === 'fixed' && canAdjust(l) && <button className="sm" style={{ marginLeft: 8 }} onClick={() => setAct(adjustAct(l))}>{t('调整')}</button>}</>}</li>; })}</ul>
          <div className="sub2">{t('驳回的行不能支出。课题负责人对这一行点「调整」，财务岗审核通过后重新核算；在此之前课题不能核算完成。')}</div>
        </div>}
        {run && rows.length > 0 ? (
          <div className="scroll"><table>
            <thead><tr><th>{t('预算行')}</th><th className="r">{t('核定数')}</th><th className="r">{t('调剂')}</th><th style={{ minWidth: 160 }}>{t('执行')}</th><th className="r">{t('已承诺')}</th><th className="r">{t('已入账')}</th><th className="r">{t('剩余')}</th>{staff && <th>{t('经费卡')}</th>}</tr></thead>
            <tbody>{rows.map((l) => { const left = num(l.fixed) - num(l.used), sh = shiftNet(l.id); return (
              <tr key={l.id}><td className="wrap">{l.purpose}<div className="sub2">{cat.get(l.category_id) ?? '—'}{coinCats.has(l.category_id) && t(' · 兑换名义币')}</div>{canX(l) && <button className="sm ghost" disabled={!cq || cqLeft <= 0} title={!cq ? t('本季度尚未公布') : cqLeft <= 0 ? t('本季度全中心已兑满') : undefined} onClick={() => setAct(xAct(l))}>{t('兑换名义币')}</button>}</td>
                <td className="r">{money(l.fixed)}</td><td className="r">{sh === 0 ? '—' : `${sh > 0 ? '+' : ''}${money(sh)}`}</td>
                <td>{num(l.fixed) > 0 && <Track segs={execSegs(num(l.fixed), num(l.actual), Math.max(num(l.used) - num(l.actual), 0), t('核定数'))} scale={Math.max(...rows.map((x) => num(x.fixed)))} />}</td>
                <td className="r">{money(Math.max(num(l.used) - num(l.actual), 0))}{num(l.pending) > 0 && <div className="sub2">{t('其中待确认')} {money(l.pending)}</div>}</td>
                <td className="r">{money(l.actual)}</td><td className={`r ${left < 0 ? 'neg' : ''}`}>{money(left)}</td>
                {staff && <td className="wrap">{lineCards(l).length === 0 ? '—' : lineCards(l).map((a) => <div key={a.id}>{a.card_id ? <a href={`#/card/${a.card_id}`}>{a.card_name ?? a.card_no ?? '—'}</a> : a.card_name ?? `${a.fund_project_name} · ${a.subject_name}`}<span className="sub2">{money(a.amount)}</span></div>)}</td>}</tr>); })}</tbody>
            <tfoot><tr><th scope="row">{t('合计')}</th><td className="r">{money(own.budget)}</td><td /><td /><td className="r">{money(Math.max(own.used - own.actual, 0))}</td><td className="r">{money(own.actual)}</td><td className="r">{money(own.budget - own.used)}</td>{staff && <td />}</tr></tfoot>
          </table></div>
        ) : !r.mine && draft.length > 0 ? (
          <div className="scroll"><table>
            <thead><tr><th>{t('预算行')}</th><th className="r">{t('金额')}</th><th>{t('统计口径')}</th></tr></thead>
            <tbody>{draft.map((l) => <tr key={l.id}><td className="wrap">{l.purpose}<div className="sub2">{cat.get(l.category_id) ?? '—'}</div></td><td className="r">{money(best(l))}</td><td>{stageWord(l)}</td></tr>)}</tbody>
            <tfoot><tr><th scope="row">{t('合计')}</th><td className="r">{money(own.budget)}</td><td /></tr></tfoot>
          </table></div>
        ) : !r.mine ? <LEmpty>{year} {tn('年度本{un}自身暂无预算行。', { un })}</LEmpty>
          : <p className="hint">{run ? t('本年度本课题自身没有核定的预算行。') : t('预算下达前，明细在下面填写和提交；下达后这里按预算行显示核定数、调剂和执行。')}</p>}
        <p className="hint">{t('核定数已含生效的调剂；「调剂」一列是本年度调进（+）调出（−）的净额。已承诺是已批准、尚未入账的支出（含待确认的）；已入账以学校明细账为准。')}{myX.length > 0 ? t('本课题已把 {0} 预算兑成名义币，见下方「兑给研究单元的币」。', { 0: money(myX.reduce((tv, x) => tv + num(x.amount), 0)) }) : ''}</p>
      </section>

      {/* 设备行的资源计划（0313）：买什么、几件、谁用；状态计划 / 已到货 */}
      <EquipPlan me={me} topic={r} year={year} stage={y.stage} lines={data.lines} cats={data.cats} units={kids.filter((k) => k.layer === 'paper')} canOwn={canAdjust} setAct={setAct} reload={reload} />
      {/* 劳务行经工资表发放（0315）：提报劳务；只有课题负责人和财务岗看得到 */}
      <LaborPanel me={me} topic={r} year={year} units={kids.filter((k) => k.layer === 'paper')} persons={data.persons} setAct={setAct} reload={reload} />

      {/* 明细的填报、修改、提交（原「预算编制」里本课题的一块）；下达后收起，只看分期 */}
      {r.mine && (run ? <details className="card"><summary>{t('申报明细（按三个月一期）')}</summary><BudgetPage me={me} start={String(year)} only={r.id} /></details>
        : <BudgetPage me={me} start={String(year)} only={r.id} />)}

      {!isPublic && <section className="card" id="sec-shift">
        <h3>{t('调剂')} <span className="h3sub">{year} {t('年度')}</span></h3>
        <p className="hint">{tn('预算下达后，负责人可在本{un}的预算行之间调剂，核定数合计不变。全年累计不超过年度预算 {pct} 的直接生效，超过的报中心负责人审批。', { un, pct: pctText(ratio) })}</p>
        {shifts.length === 0 ? <LEmpty>{year} {t('年度暂无调剂记录。')}</LEmpty> : (
          <div className="scroll"><table><thead><tr><th>{t('日期')}</th><th>{t('调出')}</th><th>{t('调入')}</th><th className="r">{t('金额')}</th><th>{t('原因')}</th><th>{t('状态')}</th></tr></thead>
            <tbody>{shifts.map((s) => <tr key={s.id}><td>{day(s.created_at)}<span className="sub2">{s.requester_name ?? ''}</span></td><td className="wrap">{s.to_project_id ? `${s.project_name} · ` : ''}{s.from_purpose}</td><td className="wrap">{s.to_project_id ? `${s.to_project_name} · ` : ''}{s.to_purpose}</td><td className="r">{money(s.amount)}</td>
              <td className="wrap">{s.note}{s.decide_note && <div className="sub2">{t('批示：')}{s.decide_note}</div>}</td>
              <td>{s.status === 'pending' ? <LBadge tone="warn">{t('待中心负责人审批')}</LBadge> : s.status === 'rejected' ? <LBadge tone="bad">{t('未同意')}</LBadge> : <LBadge tone="ok">{s.decided_by_name ? t('{decided_by_name} 已同意', { decided_by_name: s.decided_by_name }) : t('已生效')}</LBadge>}</td></tr>)}</tbody></table></div>)}
        <div className="actions" style={{ justifyContent: 'flex-start' }}>
          {canShift ? <button className="sm" onClick={() => setAct(shiftAct())}>{t('在预算行之间调剂')}</button>
            : r.mine && <span className="sub2">{y.stage !== 'issued' ? t('预算下达后、决算前方可调剂。') : rows.length < 2 ? t('仅有一行预算，无可调剂的预算行。') : t('有一笔调剂待中心负责人审批，审批完成后方可提交下一笔。')}</span>}
        </div>
      </section>}

      {kids.length > 0 && (() => {
        // 执行按研究单元分列（0302）：每个研究单元一行，外加课题自身一行（不指定研究单元的支出）。取 topic_unit_exec，与上面的预算执行同一口径：
        // 支出申请加兑成名义币的预算（兑换即算已入账，记在兑给的研究单元名下），所以合计等于本课题的已用、已入账。只列合计，逐笔在「支出」
        const ue = data.ue.filter((x) => x.topic_id === r.id && x.year === year);
        type Cell = { n: number; used: number; actual: number; committed: number; coin: number };
        const zero: Cell = { n: 0, used: 0, actual: 0, committed: 0, coin: 0 };
        const cell = (x?: TopicUnitExec): Cell => x ? { n: x.n, used: num(x.used), actual: num(x.actual), committed: num(x.committed), coin: num(x.coin) } : zero;
        const of = (uid: string | null) => cell(ue.find((e) => e.unit_id === uid));
        const sum = ue.reduce((tv, x) => { const c = cell(x); return { n: tv.n + c.n, used: tv.used + c.used, actual: tv.actual + c.actual, committed: tv.committed + c.committed, coin: tv.coin + c.coin }; }, zero);
        // 旁人看不到已结束的研究单元本身，但它用过的钱仍在合计里：按视图带出的编号、名称补一行
        const unseen = ue.filter((x) => x.unit_id && !kids.some((k) => k.id === x.unit_id));
        const cells = (tv: Cell) => <>
          <td className="r">{run ? tv.n : '—'}</td>
          <td>{run && sum.used > 0 && tv.used > 0 ? <Track segs={execSegs(sum.used, tv.actual, tv.committed, t('课题已用'))} scale={sum.used} /> : null}</td>
          <td className="r">{run ? money(tv.committed) : '—'}</td>
          <td className="r">{run ? money(tv.actual) : '—'}{run && tv.coin > 0 && <div className="sub2">{t('其中兑成名义币 {0}', { 0: money(tv.coin) })}</div>}</td>
          <td className="r">{run ? money(tv.used) : '—'}</td>
          <td className="r">{run && sum.used > 0 ? pct(tv.used, sum.used) : '—'}</td></>;
        return (
        <section className="card" id="sec-papers">
          <h3>{t('按研究单元分列')} <span className="h3sub">{tn('{year} 年度执行 · 含课题自身', { year })}</span></h3>
          <p className="hint">{t('研究单元不单独编预算，钱都从本课题的预算行出。支出申请写明哪个研究单元在用的，记在那个研究单元一行，由研究单元负责人确认；没写的是课题自身的开销，由课题负责人确认。兑成名义币的预算算已入账，记在兑给的研究单元一行。合计就是本课题的执行数（已承诺含待确认）。这里只列合计，逐笔在「支出」。')}{run ? '' : t('预算下达后开始有执行数。')}</p>
          <div className="scroll"><table>
            <thead><tr><th>{t('研究单元')}</th><th>{t('负责人')}</th><th className="r">{t('支出申请')}</th><th style={{ minWidth: 160 }}>{t('执行')}</th><th className="r">{t('已承诺')}</th><th className="r">{t('已入账')}</th><th className="r">{t('合计')}</th><th className="r">{t('占课题已用')}</th></tr></thead>
            <tbody>
              {kids.map((k) => (
                <tr key={k.id} style={k.active ? undefined : { opacity: .55 }}><td><a href={unitHref(k.id)}>{k.name}</a><span className="sub2">{k.code}{k.active ? '' : t(' · 已结束')}</span></td>
                  <td>{k.owner_name ?? '—'}</td>{cells(of(k.id))}</tr>))}
              {unseen.map((x) => <tr key={x.unit_id!} style={{ opacity: .55 }}><td>{x.unit_name}<span className="sub2">{x.unit_code}{t(' · 已结束')}</span></td><td>—</td>{cells(cell(x))}</tr>)}
              <tr><td>{t('课题自身')}<span className="sub2">{t('未指定研究单元')}</span></td><td>{r.owner_name ?? '—'}</td>{cells(of(null))}</tr>
            </tbody>
            <tfoot><tr><th scope="row">{t('合计')}</th><td /><td className="r">{run ? sum.n : '—'}</td><td /><td className="r">{run ? money(sum.committed) : '—'}</td><td className="r">{run ? money(sum.actual) : '—'}</td><td className="r">{run ? money(sum.used) : '—'}</td><td /></tr>
              {cap && <tr><th scope="row">{t('距上限')}</th><td /><td /><td /><td /><td /><td className={`r ${num(cap.amount) - num(cap.used) <= 0 ? 'neg' : ''}`}>{money(num(cap.amount) - num(cap.used))}</td><td /></tr>}</tfoot>
          </table></div>
        </section>); })()}

      {!isPublic && (() => {
        // 兑给各研究单元的币（budget_coin_exchange）：按季度、研究单元合计。兑换由课题负责人在上面「预算行」的「算力与模型接口」一行上办，规则不变
        const g = new Map<string, { q: string; unit: string; n: number; amount: number; coins: number }>();
        for (const x of myX) {
          const k = `${x.q_start}|${x.unit_id}`, o = g.get(k) ?? { q: x.q_start, unit: `${x.unit_code} ${x.unit_name}`, n: 0, amount: 0, coins: 0 };
          g.set(k, { ...o, n: o.n + 1, amount: o.amount + num(x.amount), coins: o.coins + num(x.coins) });
        }
        const groups = [...g.values()].sort((a, b) => b.q.localeCompare(a.q) || a.unit.localeCompare(b.unit));
        const sumX = groups.reduce((tv, x) => ({ amount: tv.amount + x.amount, coins: tv.coins + x.coins }), { amount: 0, coins: 0 });
        return (
        <section className="card" id="sec-coins">
          <h3>{t('兑给研究单元的币')} <span className="h3sub">{t('课题的元兑成研究单元的名义币')}</span></h3>
          <p className="hint">{t('「算力与模型接口」科目的预算不走支出申请，由课题负责人按季度兑成名义币，记入指定研究单元的账上，研究单元用来换 API 额度或 GPU 卡时。全中心每季度的兑换总额兑满即止，只能单向兑换。兑掉的预算算作该预算行已入账。')}</p>
          {groups.length === 0 ? <LEmpty>{t('本课题还没有兑过名义币。')}</LEmpty> : <>
            <div className="scroll"><table>
              <thead><tr><th>{t('季度')}</th><th>{t('研究单元')}</th><th className="r">{t('兑了多少元')}</th><th className="r">{t('兑成名义币')}</th><th className="r">{t('笔数')}</th></tr></thead>
              <tbody>{groups.map((x) => <tr key={`${x.q}|${x.unit}`}><td>{qLabel(x.q)}</td><td>{x.unit}</td><td className="r">{money(x.amount)}</td><td className="r">{x.coins.toLocaleString(LOCALE)}</td><td className="r">{x.n}</td></tr>)}</tbody>
              <tfoot><tr><th scope="row">{t('合计')}</th><td /><td className="r">{money(sumX.amount)}</td><td className="r">{sumX.coins.toLocaleString(LOCALE)}</td><td className="r">{myX.length}</td></tr></tfoot>
            </table></div>
            <details><summary className="sub2">{t('逐笔兑换记录')}</summary><div className="scroll"><table>
              <thead><tr><th>{t('兑换日期')}</th><th>{t('预算行')}</th><th>{t('记入研究单元')}</th><th className="r">{t('兑掉的预算')}</th><th className="r">{t('名义币')}</th><th>{t('经办')}</th></tr></thead>
              <tbody>{myX.map((x) => <tr key={x.id}><td>{day(x.at)}</td><td>{x.line_purpose}</td><td>{x.unit_code} {x.unit_name}</td><td className="r">{money(x.amount)}</td><td className="r">{num(x.coins)}</td><td>{x.by_name ?? '—'}</td></tr>)}</tbody>
            </table></div></details>
          </>}
        </section>); })()}

      {/* 复盘和预算期预算（原「年度决算」里本课题的一行），下达后才有 */}
      {run && <Review me={me} start={String(year)} only={r.id} />}
    </>}
  </>;

  // ---------- 支出 ----------
  const spendTab = (
    <Card id="sec-spend">
      <CardHeader><CardTitle>{t('支出')}</CardTitle><CardDescription>{tn('本{un}{0}的支出申请，从申请到学校入账', { un, 0: kids.length ? t('连同研究单元') : '' })}</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat k={t('待确认、核对')} v={t('{length} 笔', { length: rq('pending').length })} f={money(rsum(rq('pending')))} />
          <Stat k={t('待提交学校')} v={t('{length} 笔', { length: rq('committed').length })} f={t('已批准 {0}', { 0: money(rsum(rq('committed'))) })} />
          <Stat k={t('学校审核中')} v={t('{length} 笔', { length: rq('at_school').length })} f={rq('returned').length ? t('另有 {length} 笔被退回', { length: rq('returned').length }) : money(rsum(rq('at_school')))} />
          <Stat k={t('已入账')} v={t('{length} 笔', { length: rq('posted').length })} f={money(rsum(rq('posted')))} />
        </div>
        {openReqs.length === 0 ? <Empty>{t('暂无在途的支出申请。')}</Empty>
          : <Legacy><RequestTable me={me} rows={openReqs} onChange={reload} /></Legacy>}
        {rq('posted').length > 0 && <Button variant="ghost" size="sm" onClick={() => setShowPosted(!showPosted)}>{showPosted ? t('收起已入账的') : t('显示已入账的 {length} 笔', { length: rq('posted').length })}</Button>}
        {showPosted && <Legacy><RequestTable me={me} rows={rq('posted')} onChange={reload} /></Legacy>}
        <Hint>{t('逐笔明细只有申请人、研究单元负责人、课题负责人和财务岗看得到；其他人只看到合计。')}</Hint>
        <div className="flex flex-wrap gap-2"><a className={buttonVariants({ size: 'sm' })} href="/requests/new">{t('提交支出申请')}</a><a className={buttonVariants({ variant: 'outline', size: 'sm' })} href="/requests">{t('全部支出申请')}</a></div>
      </CardContent>
    </Card>
  );

  // ---------- 研究单元 ----------
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const unitsTab = (
    <section id="sec-units" className="scroll-mt-28">
      <GroupHead right={r.active && !proposed ? <a className="text-sub font-medium text-brand hover:underline" href="/research/apply/new">{t('申请研究单元')}</a> : t('{n} 个', { n: runits.length })}>
        {t('研究单元')} <span className="font-normal">{t('{n} 个', { n: runits.length })}{runits[0] ? t(' · 本期 {0} 起', { 0: day(runits[0].period_start) }) : ''}</span></GroupHead>
      <TopicUnitList rows={[...runits].sort((a, b) => order[a.unit_status] - order[b.unit_status] || a.code.localeCompare(b.code))} prog={progMap} stalled={stalledIds} empty={t('本课题下还没有研究单元。')}
        extra={(u) => waiting.has(u.id) ? (() => { const ua = data.uapps.find((x) => x.id === u.id); const [lb] = ua ? unitStage(ua) : [t('待立项')]; return <span className="rounded-full bg-[var(--zz-fill)] px-2 py-0.5 text-small">{lb}</span>; })() : null} />
      <Hint className="mt-1.5 px-1">{t('研究单元挂在课题下面，管迭代：阶段稿、双周表、投稿。点名称进研究单元主页。研究单元不单独编预算，钱从本课题的预算行出，在「预算」一栏按研究单元分列。')}</Hint>
      <div className="mt-3"><a className={buttonVariants({ variant: 'secondary', size: 'sm' })} href="/research">{t('研究目录')}</a></div>
    </section>
  );

  // ---------- 成员 ----------
  const peopleTab = <div className="space-y-4">
    <NativeMembers r={r} me={me} all={data.members} via={data.eff} persons={data.persons} shares={data.shares} setAct={setAct} />
    <Legacy>
      <ProjectAssets r={r} rows={assets} units={kids.filter((k) => k.active && !waiting.has(k.id))} setAct={setAct} />
      <ProjectAllocs r={r} rows={allocs} setAct={setAct} />
      <ResReqList rows={resReqs} sub={tn('本{un}{0}的申领记录', { un, 0: kids.length ? t('连同研究单元') : '' })} />
      <TopicHours topic={r} />
    </Legacy>
  </div>;

  return (
    <div className={cn('pb-4', cur !== 'budget' && 'mx-auto max-w-[880px]')}>
      {head}
      {cur === 'overview' ? overview : cur === 'budget' ? <>{yearTabs('budget')}<Legacy><div className="wb obj topic-home">{budgetTab}</div></Legacy></> : cur === 'spend' ? spendTab : cur === 'units' ? unitsTab : peopleTab}
      {cur === 'overview' && <><GroupHead>{t('最近')}</GroupHead><Legacy><ObjectEvents kind="topic" id={r.id} /></Legacy></>}
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// 本人负责多个课题时（/topic/mine/…，或成员打开 /budget、/plan、/review），先选课题
function MineTopics({ rows, tab, year }: { rows: Project[]; tab: TopicTab; year: string }) {
  return (
    <>
      <PageHeader title={t('选课题')} description={t('本人负责（或协助负责）{n} 个课题。年度预算的申请延续、明细、预算期预算、调剂和提高上限，都在各课题页的「预算」一栏办。', { n: rows.length })} />
      <Card className="gap-0 py-0">
        <ul className="divide-y">{rows.map((p) => (
          <li key={p.id}><a href={path(topicHref(p.id, tab, year))} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50">
            <span className="font-mono text-xs text-muted-foreground">{p.code}</span><span className="min-w-0 flex-1"><b className="font-medium">{p.name}</b>{p.kind === 'public' && <span className="ml-2 text-xs text-muted-foreground">{t('公共课题')}</span>}</span>
            <span className="text-xs text-muted-foreground">{p.owner_name ?? '—'}</span><ChevronRight className="size-4 text-muted-foreground" /></a></li>))}</ul>
      </Card>
      <Hint className="mt-3">{tn('也可以在「{0}」里筛「我参与的」。', { 0: <a className="underline underline-offset-2" href="/research/mine">{t('研究目录')}</a> })}</Hint>
    </>
  );
}

// 成员名单（与 pages/Project.tsx 的 ProjectMembers 同一套数据和操作）：负责人和副手可加人、移人；研究单元另列池子份额
export function NativeMembers({ r, me, all, via = [], persons, shares, setAct }: { r: Project; me: Me; all: ProjectMember[]; via?: TopicMemberEffective[]; persons: PersonPick[]; shares: UnitShare[]; setAct: (a: Act) => void }) {
  const un = typeText(r), isUnit = r.layer === 'paper';
  const members = all.filter((m) => m.project_id === r.id && !m.left_on).sort((a, b) => a.joined_on.localeCompare(b.joined_on));
  const gone = all.filter((m) => m.project_id === r.id && m.left_on);
  // 课题：下属有效研究单元的成员和负责人自动算作本课题成员（0652），不在直属名单里的另列
  const viaUnits = isUnit ? [] : via.filter((v) => v.topic_id === r.id && !v.direct).sort((a, b) => (a.units[0]?.code ?? '').localeCompare(b.units[0]?.code ?? '') || a.person_name.localeCompare(b.person_name));
  const unitsOf = (v: TopicMemberEffective) => v.units.map((u) => u.owner ? t('{code} 负责人', { code: u.code }) : u.code).join(t('、'));
  const inList = new Set(members.map((m) => m.person_id));
  const addAct: Act = { title: t('新增成员：{name}', { name: r.name }), submitLabel: t('加入名单'),
    hint: t('从人员档案里选，还没登录过正则的在岗人员也可以加（标「未登录」），本人登录后即在名单里。加入名单的人员即可从本{un}的预算行提交支出申请、申领本{un}的接口额度，无需本人确认。', { un }),
    fields: [{ name: 'person_id', label: t('成员'), options: persons.filter((u) => !inList.has(u.id)).map((u): [string, string] => [u.id, personLabel(u)]) }],
    run: (v) => rpc('add_project_member', { project_id: r.id, person_id: v.person_id }) };
  const removeAct = (m: ProjectMember): Act => ({ title: t('把 {user_name} 移出名单？', { user_name: m.user_name }), submitLabel: t('移出名单'), danger: true,
    hint: t('移出后 {user_name} 不能再从「{name}」提交支出申请和申领接口额度；已提交的申请照常办理。{0}', { user_name: m.user_name, name: r.name, 0: m.holding > 0 ? t('{user_name} 名下尚有 {holding} 条本{un}的接口额度，须先在下方收回。', { user_name: m.user_name, holding: m.holding, un }) : '' }),
    fields: [], run: () => rpc('remove_project_member', { project_id: r.id, person_id: m.person_id }) });
  const share = (m: ProjectMember) => shares.find((x) => x.project_id === r.id && x.user_id === m.user_id);
  const who = (m: ProjectMember): ReactNode => <>
    <b className="font-medium">{m.user_name}</b>
    {m.user_id === me.id && <StatusBadge className="ml-1.5">{t('本人')}</StatusBadge>}
    {!m.linked && <StatusBadge className="ml-1.5">{t('未登录')}</StatusBadge>}
    <span className="ml-1.5 text-xs text-muted-foreground">{[m.user_id === r.owner_id ? t('负责人') : '', m.rank_label ?? ''].filter(Boolean).join(' · ')}</span>
    {m.scholar_url && <a className="ml-1.5 text-xs text-muted-foreground underline underline-offset-2" href={m.scholar_url} target="_blank" rel="noreferrer">{t('学术主页')}</a>}
  </>;
  const remove = (m: ProjectMember) => r.can_roster && <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setAct(removeAct(m))}>{t('移出')}</Button>;
  return (
    <Card id="sec-members" className="gap-0 pb-0">
      <CardHeader className="pb-3"><CardTitle>{isUnit ? t('成员') : t('直属成员（过渡）')}</CardTitle><CardDescription>{members.length} {t('人')}</CardDescription>
        {r.can_roster && isUnit && <CardAction><Button size="sm" onClick={() => setAct(addAct)}><UserPlus />{t('新增成员')}</Button></CardAction>}</CardHeader>
      <CardContent className="space-y-1.5 px-0">
        {!isUnit && <Hint className="px-4">{t('课题不直接加人，人经研究单元进入课题。这里是原有的直属名单，保留待清理，不再新增；新成员请加进下属研究单元。下属有效研究单元的成员和负责人列在下方「经研究单元」；总人数按人员档案去重。')}</Hint>}
        {isUnit && <Hint className="px-4 pb-2">{tn('仅名单内人员可从本{un}的预算行提交支出申请、申领本{un}的接口额度。负责人可直接新增和移出成员，无需本人确认；负责人和副手默认在名单内。', { un })}</Hint>}
        {members.length === 0 ? <Empty className="border-t px-4 py-3">{t('名单暂无成员。')}{r.can_roster && isUnit ? t('请先将参与本{un}的人员加入名单，加入后方可提交支出申请。', { un }) : ''}</Empty> : <>
          <ul className="divide-y border-t md:hidden">{members.map((m) => (
            <li key={m.id} className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center">{who(m)}</div>
                <div className="mt-1 text-xs text-muted-foreground">{t('加入日期')} {day(m.joined_on)} · {m.added_by_name ?? '—'}{m.holding > 0 ? ` · ${t('名下接口额度')} ${t('{holding} 条', { holding: m.holding })}` : ''}
                  {isUnit && share(m) ? ` · ${t('池子份额')} ${num(share(m)!.coins).toLocaleString(LOCALE)}` : ''}</div></div>
              {remove(m)}
            </li>))}</ul>
          <Table className="hidden border-t md:table">
            <TableHeader><TableRow><TableHead className="pl-4">{t('成员')}</TableHead><TableHead>{t('加入日期')}</TableHead><TableHead>{t('加入人')}</TableHead>
              {isUnit && <><TableHead className="text-right">{t('池子份额')}</TableHead><TableHead className="text-right">{t('占比')}</TableHead></>}<TableHead className="text-right">{t('名下接口额度')}</TableHead><TableHead className="pr-4" /></TableRow></TableHeader>
            <TableBody>{members.map((m) => { const sh = share(m); return (
              <TableRow key={m.id}><TableCell className="pl-4 whitespace-normal">{who(m)}</TableCell><TableCell className="tabular-nums">{day(m.joined_on)}</TableCell><TableCell>{m.added_by_name ?? <Dash />}</TableCell>
                {isUnit && <><TableCell className="text-right tabular-nums">{sh ? num(sh.coins).toLocaleString(LOCALE) : <Dash />}</TableCell><TableCell className="text-right tabular-nums">{sh?.share ? `${Math.round(num(sh.share) * 100)}%` : <Dash />}</TableCell></>}
                <TableCell className="text-right tabular-nums">{m.holding > 0 ? t('{holding} 条', { holding: m.holding }) : <Dash />}</TableCell>
                <TableCell className="pr-4 text-right">{remove(m)}</TableCell></TableRow>); })}</TableBody>
          </Table>
        </>}
        {viaUnits.length > 0 && <>
          <div className="flex items-baseline justify-between border-t px-4 pt-3 pb-1.5"><span className="text-sm font-medium">{t('经研究单元')}</span><span className="text-xs text-muted-foreground">{viaUnits.length} {t('人')}</span></div>
          <ul className="divide-y border-t">{viaUnits.map((v) => (
            <li key={v.key} className="flex flex-wrap items-center gap-x-1.5 px-4 py-2.5">
              <b className="font-medium">{v.person_name}</b>
              {v.user_id === me.id && <StatusBadge>{t('本人')}</StatusBadge>}
              {!v.linked && <StatusBadge>{t('未登录')}</StatusBadge>}
              {v.rank_label && <span className="text-xs text-muted-foreground">{v.rank_label}</span>}
              <span className="ml-auto text-xs text-muted-foreground">{unitsOf(v)}</span>
            </li>))}</ul>
        </>}
        {gone.length > 0 && <p className="border-t px-4 py-3 text-xs text-muted-foreground">{t('已移出：')}{gone.map((m) => t('{user_name}（{0}）', { user_name: m.user_name, 0: day(m.left_on) })).join(t('、'))}</p>}
      </CardContent>
    </Card>
  );
}
