// 课题页（原生页面）：/topic/<编号或 id>[/budget|spend|units|people][/<年度>]；公共课题只有概况、预算、支出。
// 12-23 铺开：分栏，左边概况、预算、支出、研究单元、成员，右边是选中的一项；手机上点一项进一页。每一项都是地址，前进后退可用。
// 课题管钱和里程碑，研究单元管迭代。数据、权限与旧页面（pages/Project.tsx 的 TopicPage）相同：同一组视图（useViews）、同一套 rpc。
// 预算、支出、研究单元三段在 panes.tsx。
import { useEffect, useState, type ReactNode } from 'react';
import type { UnitProgress } from '../../unitProgress';
import { UserPlus } from 'lucide-react';
import { personLabel, rpc, useViews, type BudgetAlloc, type BudgetCoinExchange, type LineAdjust, type BudgetTier, type CoinQuarter, type ModuleTopic, type ProjectTag, type ResearchUnit, type TierPick, type TopicUnitExec, type Req, type ResourceRequest, type BudgetCategory, type BudgetLine, type BudgetShift, type BudgetYear, type CapRequest, type LineExec, type Me, type PeoplePick, type PersonPick, type Project, type ProjectAllocation, type ProjectAsset, type ProjectCap, type ProjectMember, type TopicMemberEffective, type ProjectBudget, type UnitApply } from '../../api';
import { can, day, money, num, pct, scrollToAnchor, today } from '../../ui';
import { onPost } from '../../lens';
import { unitStage } from '../../pages/Apply';
import { STAGE_TEXT } from '../../pages/Budget';
import { capped, type Act } from '../../pages/Caps';
import { myTopics, typeText, topicTabs, ProjectAssets, ProjectAllocs, ResReqList } from '../../pages/Project';
import { useShiftRatio, pctText } from '../../finparam';
import { researchHref, topicHref, yearHref, type TopicTab } from '../../nav';
import { TopicHours, qFY, qLabel, type UnitShare } from '../../token';
import { t, tn, LOCALE } from '../../i18n';
import { unitHref, type UnitTab } from '../../unitBasics';
import { NasPath } from '../../nasPath';
import { ProjectStaffActs } from '../../pages/Projects';
import { go as navigate } from '../../bridge';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Empty, Loading, PageHeader, StatusBadge } from '../kit';
import { Dash, Hint } from '../research/ResearchPage';
import { Group } from '../group';
import { TopicBadgesSlot } from '../slots';
import { FundSummary, MilestoneTimeline } from './parts';
import { BudgetPane, SpendPane, Stack, UnitsPane } from './panes';
import { DirPage, Main, OnePage, type DirItem } from '../dir';
import { ActHost, NavRow } from '../list';
import { Btn, Facts, PaneHead, SectionHead } from '../split';

// 打开的是研究单元时，换到研究单元主页最接近的一栏
const UNIT_TAB: Record<TopicTab, UnitTab | undefined> = { overview: undefined, budget: 'resource', spend: 'resource', units: undefined, people: 'roster' };
export function NativeTopic({ me, id: idArg, tab: tabArg, start }: { me: Me; id: string; tab: TopicTab; start: string }) {
  const director = can(me, 'budget.approve'), staff = can(me, 'read.finance');
  const ratio = useShiftRatio(), mobile = useIsMobile();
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
  const found = data?.projects.find((x) => x.id === idArg || x.code === idArg);
  const mineList = data && idArg === 'mine' ? myTopics(me, data.projects) : null;
  // 换地址（location.replace，不留历史）：研究单元到研究单元主页；mine 只有一个课题的直接进，一个都没有的到年度预算（财务岗、中心负责人）或单据（成员的财务纵览本来就转到单据，两次连跳会报错）
  const target = !data ? null : found?.layer === 'paper' ? unitHref(found.id, UNIT_TAB[tabArg])
    : mineList?.length === 1 ? topicHref(mineList[0].id, tabArg, start)
    : mineList?.length === 0 ? (staff ? yearHref(start, '') : '#/requests') : null;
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
  const renameAct = (): Act => ({ title: t('修改名称：{name}', { name: r.name }), submitLabel: t('保存'),
    hint: t('只改名称，编号 {code}、负责人和{0}不变。{1}', { code: r.code, 0: t('名下的研究单元'), 1: t('改名后通知中心负责人。') }),
    fields: [{ name: 'name', label: t('名称'), value: r.name }], run: (v) => rpc('rename_project', { id: r.id, name: v.name }) });
  if (!r.seen) return <>
    <PageHeader crumb={<><a className="hover:text-foreground" href="/research">{t('研究目录')}</a> · {r.code} · {un}{r.owner_name ? t(' · 负责人 {owner_name}', { owner_name: r.owner_name }) : ''}{r.active ? '' : t(' · 已停用')}</>} title={r.name} />
    <Empty>{tn('该{un}的预算和执行情况仅负责人、财务岗和中心负责人可查看。', { un })}{r.member ? t('本人在成员名单中，可在「支出申请」中从该{un}的预算行提交支出申请。', { un }) : ''}</Empty></>;
  const years = data.years.slice().sort((a, b) => b.year - a.year);
  const kids = data.projects.filter((x) => x.parent_id === r.id).sort((a, c) => Number(c.active) - Number(a.active) || a.code.localeCompare(c.code));
  const has = (pid: string, yr: number) => data.lines.some((l) => l.project_id === pid && l.year === yr) || data.exec.some((l) => l.project_id === pid && l.year === yr);
  // 地址没带年度时取本中心年度（按结束那年命名，11 月起算下一年）：原来取「最晚一个有数的年度」，库里有往后几年的年度时页首就跳到很远的年份
  const fy = qFY(today()), near = years.filter((x) => x.year <= fy + 1), hasAny = (yr: number) => has(r.id, yr) || kids.some((k) => has(k.id, yr));
  const y = years.find((x) => x.year === Number(start)) ?? near.find((x) => x.year === fy && x.stage !== 'closed' && hasAny(x.year))
    ?? near.find((x) => x.stage !== 'closed' && hasAny(x.year)) ?? near.find((x) => x.year === fy) ?? near.find((x) => x.stage !== 'closed') ?? near[0] ?? years[years.length - 1];
  // 分课题下达（0129）：年度还在「已核定」时，本课题已由财务岗审核下达的，也按执行中显示（预算执行、支出、兑换名义币）
  const topicIssued = !!y && y.stage === 'fixed' && data.budgets.some((b) => b.project_id === r.id && b.year === y.year && !!b.issued_at);
  const year = y?.year ?? 0, run = y?.stage === 'issued' || y?.stage === 'closed' || topicIssued;
  // 年度只在地址里带了的才写；兑币、发奖金到「预算」里对应的一节（兑换在算力行上，奖金和津贴照现有的劳务提报）
  const hrefOf = (k: TopicTab) => topicHref(r.id, k, start);
  const toBudget = (sec: string) => { navigate(hrefOf('budget')); setTimeout(() => scrollToAnchor(sec), 120); };
  // 只给课题负责人和中心负责人；财务岗能看能改预算，但不出这两个按钮
  const tbOwner = (r.owner_id === me.id || me.role === 'director') && r.active && !isPublic;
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
  // 本课题连同研究单元的支出申请：从申请到学校入账
  const mineReqs = data.reqs.filter((x) => x.project_id != null && fam.has(x.project_id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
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

  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const stageOf = (u: ResearchUnit) => { if (!waiting.has(u.id)) return null; const ua = data.uapps.find((x) => x.id === u.id); return ua ? unitStage(ua)[0] : t('待立项'); };
  const chips = [proposed && t('待立项'), data.tags.some((tv) => tv.id === r.id && tv.morningstar) && t('晨星'), r.active === false && t('已停用')].filter(Boolean).join(' · ');

  // ---------- 概况 ----------
  // 手机上概况就是第一屏：经费在目录上面，其余在目录下面，不另占一行
  const acts = (tbOwner && run) || (r.mine && r.active && !isPublic && !proposed) ? <>
    {tbOwner && run && <><Btn onClick={() => toBudget('sec-budget')}>{t('兑币')}</Btn><Btn onClick={() => toBudget('sec-labor')}>{t('发奖金')}</Btn></>}
    {r.mine && r.active && !isPublic && !proposed && <Btn onClick={() => setAct(renameAct())}>{t('修改名称')}</Btn>}</> : undefined;
  const fund = <FundSummary year={y?.year ?? null} run={run} budget={own.n || kt.length ? all.budget : 0} used={all.used} actual={all.actual} cap={cap ? num(cap.amount) : undefined}
    empty={!y ? t('暂无已启动的年度预算。') : t('预算下达后显示执行情况。')} />;
  const rest = <>
    <Facts className="mt-3" rows={[
      [t('负责人'), r.owner_name ?? '—'], [t('编号'), `${r.code} · ${un}${chips ? ` · ${chips}` : ''}`], [t('人数'), !isPublic && t('直属 {0} 人 · 连同单元 {1} 人', { 0: r.direct_members, 1: r.members })],
      [t('档次'), !isPublic && tierText], [t('上限'), cap ? t('{0} · 剩余可排 {1}', { 0: money(cap.amount), 1: money(num(cap.amount) - num(cap.used)) }) : isPublic ? t('不设上限') : '—'],
      [t('执行率'), run && pct(all.actual, all.budget)]]} />
    <div className="mt-2"><Legacy><NasPath project={r.id} kv={false} /></Legacy></div>
    {!isPublic && <section id="sec-milestones"><SectionHead>{t('里程碑')}</SectionHead><MilestoneTimeline topicId={r.id} /></section>}
    {!isPublic && <><SectionHead>{t('徽章')}</SectionHead><TopicBadgesSlot topicId={r.id} /></>}
    <div className="mt-6"><Legacy><ProjectStaffActs me={me} r={r} onChange={reload} /></Legacy></div>
  </>;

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

  const sorted = [...runits].sort((a, b) => order[a.unit_status] - order[b.unit_status] || a.code.localeCompare(b.code));
  const side: Record<TopicTab, Pick<DirItem, 'sub' | 'value'>> = {
    overview: { sub: r.owner_name ?? undefined }, budget: { sub: y ? t('{year} 年度 · {0}', { year, 0: STAGE_TEXT[y.stage] }) : undefined, value: run && all.budget > 0 ? pct(all.used, all.budget) : undefined },
    spend: { sub: t('在途 {0} 笔', { 0: mineReqs.filter((x) => ['pending', 'committed', 'at_school', 'returned'].includes(x.status)).length }) },
    units: { sub: stalled.length ? t('{0} 个停滞', { 0: stalled.length }) : undefined, value: runits.length }, people: { value: r.members },
  };
  return <>
    <DirPage title={r.name} name={r.name} home={topicHref(r.id)} status={[r.code, un, chips].filter(Boolean).join(' · ')} value={tabArg !== 'overview' && tabs.some(([k]) => k === tabArg) ? tabArg : null} first="overview"
      groups={[{ items: tabs.filter(([k]) => !mobile || k !== 'overview').map(([k, label]): DirItem => ({ key: k, label, href: hrefOf(k), ...side[k] })) }]} back={{ label: t('研究目录'), href: researchHref('dir') }}
      top={<>{fund}{acts && <div className="mt-3 flex flex-wrap gap-2">{acts}</div>}</>} foot={rest}
      primary={tabArg === 'people' ? undefined : tabArg === 'units' ? r.active && !proposed && <Main onClick={() => navigate('#/research/apply/new')}>{t('申请研究单元')}</Main> : inside && r.active && tabArg !== 'budget' && <Main onClick={() => navigate('#/requests/new')}>{t('提交支出申请')}</Main>}
      deps={[tabArg, r.id, r.active, proposed, inside]}>
      {(k) => k === 'budget' ? <BudgetPane {...{ me, r, y, years, run, staff, director, isPublic, data, kids, cap, capreqs, rows, draft, own, shifts, shiftNet, canShift, shiftAct, ratio, coinCats, cq, cqLeft, canX, xAct, myX, setAct, reload }} goYear={(n) => navigate(topicHref(r.id, 'budget', n))} />
        : k === 'spend' ? <SpendPane reqs={mineReqs} projects={data.projects} /> : k === 'units' ? <UnitsPane rows={sorted} prog={progMap} stalled={stalledIds} stageOf={stageOf} canApply={r.active && !proposed} />
        : k === 'people' ? <><PaneHead title={t('成员')} />{mobile ? <Stack>{peopleTab}</Stack> : peopleTab}</> : <div id="sec-overview"><PaneHead title={t('概况')} actions={acts} />{fund}{rest}</div>}
    </DirPage>
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </>;
}

// 本人负责多个课题时（/topic/mine/…，或成员打开 /budget、/plan、/review），先选课题
function MineTopics({ rows, tab, year }: { rows: Project[]; tab: TopicTab; year: string }) {
  return <OnePage><PaneHead title={t('选课题')} actions={<Btn href="#/research/mine">{t('研究目录')}</Btn>} />
    <Group>{rows.map((p) => <NavRow key={p.id} title={p.name} sub={[p.code, p.kind === 'public' && t('公共课题'), p.owner_name].filter(Boolean).join(' · ')} href={topicHref(p.id, tab, year)} />)}</Group></OnePage>;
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
