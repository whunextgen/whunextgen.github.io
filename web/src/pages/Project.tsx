import { useEffect, useState, type ReactNode } from 'react';
import { ObjHead, Stages, Track, execSegs } from '../tree';
import { unitStage } from './Apply';
import { personLabel, rpc, useViews, type BudgetAlloc, type BudgetCoinExchange, type LineAdjust, type BudgetTier, type CoinQuarter, type ModuleTopic, type ProjectTag, type ResearchUnit, type TierPick, type TopicUnitExec, type Req, type ResourceRequest, type BudgetCategory, type BudgetLine, type BudgetShift, type BudgetYear, type CapRequest, type LineExec, type Me, type PeoplePick, type PersonPick, type Project, type ProjectAllocation, type ProjectAsset, type ProjectCap, type ProjectMember, type ProjectBudget, type UnitApply } from '../api';
import { ActionDialog, Badge, Empty, Loading, Scholar, Tile, can, day, money, num, pct, today } from '../ui';
import { BudgetPage, KIND, STAGE_TEXT } from './Budget';
import { CapReqTable, askAct, capAct, capped, type Act } from './Caps';
import { RequestTable } from './Requests';
import { TopicApply } from './Apply';
import { Review } from './Review';
import { milestone } from './Research';
import { useShiftRatio, pctText } from '../finparam';
import { topicHref, yearHref, type TopicTab } from '../nav';
import { TopicHours, qFY, qLabel, type UnitShare } from '../token';
import { KIND as RES_KIND, RES_REQ, qty } from './Resource';
import { t, tn, LOCALE } from '../i18n';
import { UnitStatusBadge, unitHref, type UnitTab } from '../unitBasics';
import { NasPath } from '../nasPath';
import { ProjectStaffActs } from './Projects';
import { EquipPlan } from './EquipPlan';
import { LaborPanel } from './Labor';
import { ObjectEvents } from '../objectEvents';

const q = (n: string | number | null | undefined, unit?: string | null) => (n == null ? '—' : `${num(n).toLocaleString(LOCALE, { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ''}`);
export const typeText = (r: Project) => r.layer === 'paper' ? t('研究单元') : r.kind === 'project' ? t('课题') : KIND[r.kind];

// 课题页（第二轮整理第 3 步，12-08 定）：#/topic/<编号或 id>[/budget|spend|units|people][/<年度>]，五个标签，概况为默认。公共课题只有概况、预算、支出。
//   概况     负责人、档次、本年的上限和执行；研究单元本期进度；最近里程碑
//   预算     按年度切换：上限（申请提高上限）、申请延续（Apply.tsx 的 TopicApply）、预算行（核定、调剂、已承诺、已入账、剩余；财务岗多一列经费卡）、
//            明细的填报和提交（Budget.tsx 的 BudgetPage）、调剂、按研究单元分列的执行、兑给研究单元的币、复盘和预算期预算（Review.tsx 的 Review）
//   支出     逐笔支出与报销
//   研究单元 本课题下的研究单元，申请研究单元
//   成员     直属成员、设备、接口额度、资源申领、GPU 卡时
// 课题负责人的年度预算动作都在「预算」一栏办；各块放的是原来的组件，按本课题过滤，业务逻辑和权限不变。
// 课题管钱（元），研究单元管迭代（币）：预算行只在课题上，支出申请记两头——钱从哪条预算行出（必填）、哪个研究单元在用（选填）。
// 旧地址 #/project/<课题>[/<年度>][#sec-<节>] 由 main.tsx 的 movedRoute 换到这里；研究单元有自己的主页（Unit.tsx），打开的是研究单元的换到研究单元主页。
export const TOPIC_TAB_NAMES: [TopicTab, string][] = [['overview', t('概况')], ['budget', t('预算')], ['spend', t('支出')], ['units', t('研究单元')], ['people', t('成员')]];
export const topicTabs = (r: Pick<Project, 'kind'>): [TopicTab, string][] => r.kind === 'public' ? TOPIC_TAB_NAMES.slice(0, 3) : TOPIC_TAB_NAMES;
// 打开的是研究单元时，换到研究单元主页最接近的一栏
const UNIT_TAB: Record<TopicTab, UnitTab | undefined> = { overview: undefined, budget: 'resource', spend: 'resource', units: undefined, people: 'roster' };
// 本人负责（或副手）的课题：#/topic/mine/… 和成员打开 #/budget、#/plan、#/review 时用。财务岗、中心负责人的 mine 对所有课题都为真，只算本人是负责人的
export const myTopics = (me: Me, projects: Project[]) => projects.filter((p) => p.layer !== 'paper' && p.active
  && (can(me, 'read.finance') ? p.owner_id === me.id : p.mine || p.can_roster)).sort((a, b) => a.code.localeCompare(b.code));

export function TopicPage({ me, id: idArg, tab: tabArg, start }: { me: Me; id: string; tab: TopicTab; start: string }) {
  const director = can(me, 'budget.approve'), staff = can(me, 'read.finance');
  const ratio = useShiftRatio();
  const { data, error, reload } = useViews<{ projects: Project[]; years: BudgetYear[]; lines: BudgetLine[]; exec: LineExec[]; cats: BudgetCategory[]; shifts: BudgetShift[];
    members: ProjectMember[]; people: PeoplePick[]; persons: PersonPick[]; shares: UnitShare[]; ustatus: { project_id: string; status: 'active' | 'stalled' | 'terminate' }[]; caps: ProjectCap[]; capreqs: CapRequest[]; assets: ProjectAsset[]; pallocs: ProjectAllocation[]; tags: ProjectTag[]; ue: TopicUnitExec[]; budgets: ProjectBudget[]; reqs: Req[]; resreqs: ResourceRequest[]; uapps: UnitApply[]; cqs: CoinQuarter[]; cxs: BudgetCoinExchange[];
    runits: ResearchUnit[]; picks: TierPick[]; tiers: BudgetTier[]; mods: ModuleTopic[]; allocs: BudgetAlloc[]; adjusts: LineAdjust[] }>({
    reqs: ['request'], resreqs: ['resource_request'], uapps: ['unit_apply'], cqs: ['coin_quarter'], cxs: ['budget_coin_exchange'],
    tags: ['project_tag'], ue: ['topic_unit_exec'], budgets: ['project_budget'],
    projects: ['project'], years: ['budget_year'], lines: ['budget_line'], exec: ['line_exec'], cats: ['budget_category'], shifts: ['budget_shift'],
    members: ['project_member'], people: ['people_pick'], persons: ['person_pick'], shares: ['unit_share'], ustatus: ['unit_status'], caps: ['project_cap'], capreqs: ['cap_request'], assets: ['topic_asset'], pallocs: ['project_allocation'],
    runits: ['research_unit'], picks: ['tier_pick'], tiers: ['budget_tier'], mods: ['module_topic'], allocs: ['budget_alloc'], adjusts: ['line_adjust'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const [showPosted, setShowPosted] = useState(false);
  const [tab, setTab] = useState<TopicTab>(tabArg);
  const found = data?.projects.find((x) => x.id === idArg || x.code === idArg);
  const mineList = data && idArg === 'mine' ? myTopics(me, data.projects) : null;
  // 换地址（location.replace，不留历史）：研究单元到研究单元主页；mine 只有一个课题的直接进，一个都没有的到年度预算（财务岗、中心负责人）或财务纵览
  const target = !data ? null : found?.layer === 'paper' ? unitHref(found.id, UNIT_TAB[tabArg])
    : mineList?.length === 1 ? topicHref(mineList[0].id, tabArg, start)
    : mineList?.length === 0 ? (staff ? yearHref(start, '') : '#/s-finance') : null;
  useEffect(() => { if (target) location.replace(target); }, [target]);
  if (!data || target) return <Loading error={error} />;
  if (mineList) return <MineTopics rows={mineList} tab={tabArg} year={start} />;
  const r = found;
  if (!r) return <><div className="top"><h2>{t('课题')}</h2></div><Empty>{t('课题不存在或无权查看。')}<a href="#/research">{t('返回研究目录')}</a></Empty></>;
  const un = typeText(r);   // 本页是课题还是中心公共开支
  const isPublic = r.kind === 'public';
  const tabs = topicTabs(r);
  const cur: TopicTab = tabs.some(([k]) => k === tab) ? tab : 'overview';
  const renameAct = (): Act => ({ title: t('修改名称：{name}', { name: r.name }), submitLabel: t('保存'),
    hint: t('只改名称，编号 {code}、负责人和{0}不变。{1}', { code: r.code, 0: t('名下的研究单元'), 1: t('改名后通知中心负责人。') }),
    fields: [{ name: 'name', label: t('名称'), value: r.name }], run: (v) => rpc('rename_project', { id: r.id, name: v.name }) });
  if (!r.seen) return <>
    <div className="top">
      <div className="crumb"><a href="#/research">{t('研究目录')}</a> · {r.code} · {un}{r.owner_name ? t(' · 负责人 {owner_name}', { owner_name: r.owner_name }) : ''}{r.active ? '' : t(' · 已停用')}</div>
      <h2>{r.name}</h2>
    </div>
    <Empty>{tn('该{un}的预算和执行情况仅负责人、财务岗和中心负责人可查看。', { un })}{r.member ? t('本人在成员名单中，可在「支出申请」中从该{un}的预算行提交支出申请。', { un }) : ''}</Empty></>;

  const years = data.years.slice().sort((a, b) => b.year - a.year);
  const cat = new Map(data.cats.map((c) => [c.id, c.name]));
  const kids = data.projects.filter((x) => x.parent_id === r.id).sort((a, c) => Number(c.active) - Number(a.active) || a.code.localeCompare(c.code));
  const has = (pid: string, yr: number) => data.lines.some((l) => l.project_id === pid && l.year === yr) || data.exec.some((l) => l.project_id === pid && l.year === yr);
  const y = years.find((x) => x.year === Number(start)) ?? years.find((x) => x.stage !== 'closed' && (has(r.id, x.year) || kids.some((k) => has(k.id, x.year)))) ?? years.find((x) => x.stage !== 'closed') ?? years[0];
  // 分课题下达（0129）：年度还在「已核定」时，本课题已由财务岗审核下达的，也按执行中显示（预算执行、支出、兑换名义币）
  const topicIssued = !!y && y.stage === 'fixed' && data.budgets.some((b) => b.project_id === r.id && b.year === y.year && !!b.issued_at);
  const year = y?.year ?? 0, run = y?.stage === 'issued' || y?.stage === 'closed' || topicIssued;
  // 切换标签、年度只换地址不重载整页，复制下来的链接直接到这一栏；年度只在地址里带了的才写
  const go = (k: TopicTab) => { setTab(k); history.replaceState(null, '', topicHref(r.id, k, start)); };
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
  const stalled = live.filter((u) => (u.stall ?? 'active') !== 'active' || data.ustatus.some((x) => x.project_id === u.id && x.status !== 'active'));
  const recent = runits.filter((u) => u.milestone_kind).sort((a, b) => (b.milestone_on ?? '').localeCompare(a.milestone_on ?? '')).slice(0, 5);

  const yearTabs = (k: TopicTab) => years.length > 1 && <div className="tabs" style={{ marginBottom: 12 }}>{years.map((n) => <a key={n.year} className="btn sm" aria-current={n.year === year ? 'page' : undefined} href={topicHref(r.id, k, n.year)}>{n.year}</a>)}</div>;
  const head = <>
    <ObjHead crumb={<><a href="#/research">{t('研究目录')}</a> › {r.name}</>}
      eyebrow={`${un} · ${r.code}${r.owner_name ? t(' · 负责人 {owner_name}', { owner_name: r.owner_name }) : ''}${y ? t(' · {year} 年度', { year }) : ''}`} title={r.name} actions={r.mine && r.active && !isPublic && !proposed ? <button className="ghost sm" onClick={() => setAct(renameAct())}>{t('修改名称')}</button> : undefined}
      badge={<>{proposed && <Badge tone="warn">{t('待立项')}</Badge>}{data.tags.some((tv) => tv.id === r.id && tv.morningstar) && <> <Badge>{t('晨星')}</Badge></>}{r.active === false && <> <Badge>{t('已停用')}</Badge></>}</>}
      label={run ? t('可用') : t('{0} 年度预算', { 0: year || '' }).trim()} value={!y ? t('未启动') : run ? all.budget - all.used : own.n || kt.length ? all.budget : t('未填报')} neg={run && all.budget - all.used < 0}
      chart={run && all.budget > 0 ? <Track cap={t('执行 · 已入账、已承诺、可用')} segs={execSegs(all.budget, all.actual, pendingAmt, t('核定数')).map((g) => ({ ...g, cls: `${g.cls} big` }))} />
        : kt.length > 0 && all.budget > 0 ? <Track cap={t('预算构成 · 各研究单元与课题自身')} segs={[...kt.map(({ k, tv }, i) => ({ cls: `u${i % 3} big`, value: tv.budget, text: k.name, tip: t('研究单元「{name}」预算 {0}，占 {1}', { name: k.name, 0: money(tv.budget), 1: pct(tv.budget, all.budget) }) })), { cls: 'sy0 big', value: own.budget, text: t('课题自身'), tip: t('课题自身的预算行 {0}', { 0: money(own.budget) }) }]} />
        : <Empty>{y ? t('预算下达后显示执行情况。') : t('暂无已启动的年度预算。')}</Empty>}
      facts={[[t('{0} 年度预算', { 0: year || '' }).trim(), own.n || kt.length ? money(all.budget) : t('未填报')], [t('已入账'), run ? money(all.actual) : '—'], [t('已承诺'), run ? money(pendingAmt) : '—'],
        ...(cap ? [[t('上限'), money(cap.amount)] as [string, string]] : [])]} />
    <ProjectStaffActs me={me} r={r} onChange={reload} />
    <div className="tabs" role="tablist" style={{ marginBottom: 16 }}>{tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={cur === k} aria-pressed={cur === k} onClick={() => go(k)}>{label}</button>)}</div>
  </>;

  // ---------- 概况 ----------
  const overview = <>
    <section className="card" id="sec-overview">
      <h3>{t('概况')} <span className="h3sub">{y ? t('{year} 年度 · {0}', { year, 0: STAGE_TEXT[y.stage] }) : t('暂无已启动的年度预算')}</span></h3>
      <div className="tiles">
        <Tile k={t('负责人')} v={r.owner_name ?? '—'} f={isPublic ? t('公共课题 · 只有预算和支出') : t('直属成员 {0} 人 · 连同研究单元 {1} 人', { 0: r.direct_members, 1: r.members })} />
        <Tile k={t('档次')} v={tierText} f={pick?.meeting_on ? t('{0} 联席会议', { 0: day(pick.meeting_on) }) : y ? t('{year} 年度', { year }) : ''} tone={pick?.rejected ? 'bad' : ''} />
        <Tile k={t('上限')} v={cap ? money(cap.amount) : isPublic ? t('不设上限') : '—'} f={cap ? t('上限内剩余可排 {0}', { 0: money(num(cap.amount) - num(cap.used)) }) : capped(r) ? t('评定后档次金额即上限') : ''} />
        <Tile k={t('已承诺')} v={run ? money(pendingAmt) : '—'} f={run ? t('已批准、尚未入账') : t('下达后开始执行')} />
        <Tile k={t('已入账')} v={run ? money(all.actual) : '—'} f={run ? t('执行率 {0}', { 0: pct(all.actual, all.budget) }) : ''} />
      </div>
      <NasPath project={r.id} kv={false} />
      <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="ghost sm" onClick={() => go('budget')}>{t('看预算')}</button></div>
    </section>
    {y && <Stages path={t('立项或延续申请 › 评定下达 › 支出申请 › 提交报销 › 学校入账 › 年度决算')} at={stepNo} items={[
      { nm: t('立项或延续申请'), ds: t('每年申请档次并提交明细'), v: own.n || kt.length ? t('{0} 行', { 0: own.n + kt.reduce((tv, x) => tv + x.tv.n, 0) }) : t('未填报'), f: run ? t('已申请') : STAGE_TEXT[y.stage] },
      { nm: t('评定下达'), ds: t('联席会议评定后下达到经费卡'), v: run ? money(all.budget) : '—', f: run ? t('核定数') : t('尚未下达') },
      { nm: t('支出申请'), ds: t('从预算行提交，批准后占用预算'), v: run ? t('{0} 笔', { 0: rq('pending').length + rq('committed').length }) : '—', f: run ? t('待确认 {length} 笔 · 已承诺 {0}', { length: rq('pending').length, 0: money(pendingAmt) }) : t('下达后方可申请') },
      { nm: t('提交报销'), ds: t('财务岗将报销材料交学校'), v: run ? t('{length} 笔审核中', { length: rq('at_school').length }) : '—', f: run ? t('{length} 笔待提交{0}', { length: rq('committed').length, 0: rq('returned').length ? t(' · {length} 笔退回', { length: rq('returned').length }) : '' }) : '' },
      { nm: t('学校入账'), ds: t('以学校明细账的入账为准'), v: run ? money(all.actual) : '—', f: run ? t('{length} 笔 · 执行率 {0}', { length: rq('posted').length, 0: pct(all.actual, all.budget) }) : '' },
      { nm: t('年度决算'), ds: t('年末未使用的不结转'), v: y.stage === 'closed' ? t('已决算') : t('未决算'), f: run ? t('未使用 {0}', { 0: money(all.budget - all.used) }) : '' },
    ]} />}
    {!isPublic && <section className="card" id="sec-progress">
      <h3>{t('研究单元本期进度')} <span className="h3sub">{runits[0] ? t('本期 {0} 起', { 0: day(runits[0].period_start) }) : ''}</span></h3>
      {live.length === 0 ? <Empty>{t('本课题下还没有进行中的研究单元。')}</Empty> : <div className="tiles">
        <Tile k={t('进行中')} v={t('{n} 个', { n: live.length })} f={runits.length > live.length ? t('另有 {n} 个申请中或已结束', { n: runits.length - live.length }) : ''} />
        <Tile k={t('阶段稿已交')} v={`${live.filter((u) => u.snapshot_in).length} / ${live.length}`} f={t('本期')} />
        {!live[0].biweekly_ended && <Tile k={t('双周表已登')} v={`${live.filter((u) => u.biweekly_in).length} / ${live.length}`} f={t('本期')} />}
        <Tile k={t('停滞')} v={t('{n} 个', { n: stalled.length })} f={stalled.map((u) => u.name).join(t('、'))} tone={stalled.length ? 'bad' : ''} />
      </div>}
      <h4>{t('最近里程碑')}</h4>
      {recent.length === 0 ? <Empty>{t('本课题的研究单元还没有里程碑。')}</Empty>
        : <ul className="ov-list">{recent.map((u) => <li key={u.id}><a href={unitHref(u.id, 'outcome')}>{u.name}</a><span className="sub2">{milestone(u)}</span></li>)}</ul>}
      <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="ghost sm" onClick={() => go('units')}>{t('看研究单元')}</button><a className="btn ghost sm" href="#/outcome">{t('全中心的成果')}</a></div>
    </section>}
  </>;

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
    {yearTabs('budget')}
    {staff && y && <div className="actions" style={{ justifyContent: 'flex-start', margin: '0 0 12px' }}>
      {/* 财务岗、中心负责人：到「财务 › 年度预算」，申档一步定位到本课题 */}
      <a className="btn ghost sm" href={yearHref(year, run ? '07' : y.stage === 'declare' ? '02' : '04', `p=${r.id}`)}>{t('到年度预算')}</a>
    </div>}
    {!y ? <section className="card" id="sec-budget"><h3>{t('预算')}</h3><Empty>{t('暂无已启动的年度预算。')}</Empty></section> : <>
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
                {asking && <Badge tone="warn">{t('提高上限待批')}</Badge>}</div></td></tr></tbody>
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
            {pa ? <> <Badge tone="warn">{t('调整待审')}</Badge><span className="sub2">{num(pa.amount) > 0 ? t('{0} · {1} · 核定数 {2}', { 0: pa.category_name, 1: pa.purpose, 2: money(pa.amount) }) : t('撤掉这一行（核定数 0）')}</span></>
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
        ) : !r.mine ? <Empty>{year} {tn('年度本{un}自身暂无预算行。', { un })}</Empty>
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
        {shifts.length === 0 ? <Empty>{year} {t('年度暂无调剂记录。')}</Empty> : (
          <div className="scroll"><table><thead><tr><th>{t('日期')}</th><th>{t('调出')}</th><th>{t('调入')}</th><th className="r">{t('金额')}</th><th>{t('原因')}</th><th>{t('状态')}</th></tr></thead>
            <tbody>{shifts.map((s) => <tr key={s.id}><td>{day(s.created_at)}<span className="sub2">{s.requester_name ?? ''}</span></td><td className="wrap">{s.to_project_id ? `${s.project_name} · ` : ''}{s.from_purpose}</td><td className="wrap">{s.to_project_id ? `${s.to_project_name} · ` : ''}{s.to_purpose}</td><td className="r">{money(s.amount)}</td>
              <td className="wrap">{s.note}{s.decide_note && <div className="sub2">{t('批示：')}{s.decide_note}</div>}</td>
              <td>{s.status === 'pending' ? <Badge tone="warn">{t('待中心负责人审批')}</Badge> : s.status === 'rejected' ? <Badge tone="bad">{t('未同意')}</Badge> : <Badge tone="ok">{s.decided_by_name ? t('{decided_by_name} 已同意', { decided_by_name: s.decided_by_name }) : t('已生效')}</Badge>}</td></tr>)}</tbody></table></div>)}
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
          {groups.length === 0 ? <Empty>{t('本课题还没有兑过名义币。')}</Empty> : <>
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
    <section className="card" id="sec-spend">
      <h3>{t('支出')} <span className="h3sub">{tn('本{un}{0}的支出申请，从申请到学校入账', { un, 0: kids.length ? t('连同研究单元') : '' })}</span></h3>
      <div className="tiles">
        <Tile k={t('待确认、核对')} v={t('{length} 笔', { length: rq('pending').length })} f={money(rsum(rq('pending')))} tone={rq('pending').length ? 'warn' : ''} />
        <Tile k={t('待提交学校')} v={t('{length} 笔', { length: rq('committed').length })} f={t('已批准 {0}', { 0: money(rsum(rq('committed'))) })} />
        <Tile k={t('学校审核中')} v={t('{length} 笔', { length: rq('at_school').length })} f={rq('returned').length ? t('另有 {length} 笔被退回', { length: rq('returned').length }) : money(rsum(rq('at_school')))} tone={rq('returned').length ? 'bad' : ''} />
        <Tile k={t('已入账')} v={t('{length} 笔', { length: rq('posted').length })} f={money(rsum(rq('posted')))} />
      </div>
      {openReqs.length === 0 ? <Empty>{t('暂无在途的支出申请。')}</Empty>
        : <RequestTable me={me} rows={openReqs} onChange={reload} />}
      {rq('posted').length > 0 && <p className="hint"><button className="sm ghost" onClick={() => setShowPosted(!showPosted)}>{showPosted ? t('收起已入账的') : t('显示已入账的 {length} 笔', { length: rq('posted').length })}</button></p>}
      {showPosted && <RequestTable me={me} rows={rq('posted')} onChange={reload} />}
      <p className="hint">{t('逐笔明细只有申请人、研究单元负责人、课题负责人和财务岗看得到；其他人只看到合计。')}</p>
      <div className="actions" style={{ justifyContent: 'flex-start' }}><a className="btn ghost sm" href="#/requests/new">{t('提交支出申请')}</a><a className="btn ghost sm" href="#/requests">{t('全部支出申请')}</a></div>
    </section>
  );

  // ---------- 研究单元 ----------
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const unitsTab = (
    <section className="card" id="sec-units">
      <h3>{t('研究单元')} <span className="h3sub">{t('{n} 个', { n: runits.length })}{runits[0] ? t(' · 本期 {0} 起', { 0: day(runits[0].period_start) }) : ''}</span></h3>
      <p className="hint">{t('研究单元挂在课题下面，管迭代：阶段稿、里程碑、投稿。点名称进研究单元主页。研究单元不单独编预算，钱从本课题的预算行出，在「预算」一栏按研究单元分列。')}</p>
      {runits.length === 0 ? <Empty>{t('本课题下还没有研究单元。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('编号')}</th><th>{t('研究单元 · 负责人')}</th><th>{t('状态')}</th><th>{t('本期阶段稿')}</th><th>{runits[0]?.biweekly_ended ? t('停滞') : t('本期双周表')}</th><th>{t('最近里程碑')}</th></tr></thead>
        <tbody>{[...runits].sort((a, b) => ({ active: 0, applying: 1, ended: 2 }[a.unit_status] - { active: 0, applying: 1, ended: 2 }[b.unit_status]) || a.code.localeCompare(b.code)).map((u) => (
          <tr key={u.id} style={u.unit_status === 'ended' ? { opacity: .6 } : undefined}>
            <td className="mono">{u.code}</td>
            <td><a href={unitHref(u.id)}>{u.name}</a><span className="sub2">{u.owner_name ?? '—'}</span>
              {waiting.has(u.id) && (() => { const ua = data.uapps.find((x) => x.id === u.id); const [lb, tone] = ua ? unitStage(ua) : [t('待立项'), 'warn'] as const; return <> <Badge tone={tone}><a href={`#/research/apply/${u.id}`}>{lb}</a></Badge></>; })()}</td>
            <td><UnitStatusBadge s={u.unit_status} />{u.unit_status === 'active' && u.recruiting && <span className="sub2">{t('在招募')}</span>}</td>
            <td>{u.unit_status !== 'active' ? '—' : u.snapshot_in ? <a href={`#/snapshot/${u.snapshot_id}`}><Badge tone="ok">{t('已交')}</Badge></a> : <span className="sub2" style={{ marginLeft: 0 }}>{t('未交')}</span>}</td>
            <td>{u.unit_status !== 'active' ? '—' : u.biweekly_ended ? (stalled.some((x) => x.id === u.id) ? null : '—') : u.biweekly_in ? <Badge tone="ok">{t('已登')}</Badge> : <span className="sub2" style={{ marginLeft: 0 }}>{t('未登')}</span>}
              {stalled.some((x) => x.id === u.id) && <> <Badge tone="bad">{t('停滞')}</Badge></>}</td>
            <td className="wrap">{milestone(u) || '—'}</td></tr>))}</tbody>
      </table></div>}
      <div className="actions" style={{ justifyContent: 'flex-start' }}>
        {r.active && !proposed && <a className="btn sm" href="#/research/apply/new">{t('申请研究单元')}</a>}
        <a className="btn ghost sm" href={`#/research`}>{t('研究目录')}</a>
      </div>
    </section>
  );

  // ---------- 成员 ----------
  const peopleTab = <>
    <ProjectMembers r={r} me={me} all={data.members} persons={data.persons} shares={data.shares} setAct={setAct} />
    <ProjectAssets r={r} rows={assets} units={kids.filter((k) => k.active && !waiting.has(k.id))} setAct={setAct} />
    <ProjectAllocs r={r} rows={allocs} setAct={setAct} />
    <ResReqList rows={resReqs} sub={tn('本{un}{0}的申领记录', { un, 0: kids.length ? t('连同研究单元') : '' })} />
    <TopicHours topic={r} />
  </>;

  return (
    <div className="wb obj topic-home">
      {head}
      {cur === 'overview' ? overview : cur === 'budget' ? budgetTab : cur === 'spend' ? spendTab : cur === 'units' ? unitsTab : peopleTab}
      {cur === 'overview' && <ObjectEvents kind="topic" id={r.id} />}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// 本人负责多个课题时（#/topic/mine/…，或成员打开 #/budget、#/plan、#/review），先选课题
function MineTopics({ rows, tab, year }: { rows: Project[]; tab: TopicTab; year: string }) {
  return (
    <>
      <div className="top"><h2>{t('选课题')}</h2></div>
      <p className="lede">{t('本人负责（或协助负责）{n} 个课题。年度预算的申请延续、明细、预算期预算、调剂和提高上限，都在各课题页的「预算」一栏办。', { n: rows.length })}</p>
      <section className="card">
        <div className="scroll"><table>
          <thead><tr><th>{t('编号')}</th><th>{t('课题')}</th><th>{t('负责人')}</th></tr></thead>
          <tbody>{rows.map((p) => <tr key={p.id}><td className="mono">{p.code}</td><td><a href={topicHref(p.id, tab, year)}>{p.name}</a>{p.kind === 'public' && <span className="sub2">{t('公共课题')}</span>}</td><td>{p.owner_name ?? '—'}</td></tr>)}</tbody>
        </table></div>
        <p className="hint">{tn('也可以在「{0}」里筛「我参与的」。', { 0: <a href="#/research/mine">{t('研究目录')}</a> })}</p>
      </section>
    </>
  );
}

// ---------- 课题页和研究单元主页共用的几节 ----------
// 成员名单：负责人和副手可加人、移人；研究单元另列池子份额
export function ProjectMembers({ r, me, all, persons, shares, setAct }: { r: Project; me: Me; all: ProjectMember[]; persons: PersonPick[]; shares: UnitShare[]; setAct: (a: Act) => void }) {
  const un = typeText(r), isUnit = r.layer === 'paper';
  const members = all.filter((m) => m.project_id === r.id && !m.left_on).sort((a, b) => a.joined_on.localeCompare(b.joined_on));
  const gone = all.filter((m) => m.project_id === r.id && m.left_on);
  const inList = new Set(members.map((m) => m.person_id));
  const addAct: Act = { title: t('新增成员：{name}', { name: r.name }), submitLabel: t('加入名单'),
    hint: t('从人员档案里选，还没登录过正则的在岗人员也可以加（标「未登录」），本人登录后即在名单里。加入名单的人员即可从本{un}的预算行提交支出申请、申领本{un}的接口额度，无需本人确认。', { un }),
    fields: [{ name: 'person_id', label: t('成员'), options: persons.filter((u) => !inList.has(u.id)).map((u): [string, string] => [u.id, personLabel(u)]) }],
    run: (v) => rpc('add_project_member', { project_id: r.id, person_id: v.person_id }) };
  const removeAct = (m: ProjectMember): Act => ({ title: t('移出名单：{user_name}', { user_name: m.user_name }), submitLabel: t('移出'), danger: true,
    hint: t('移出后 {user_name} 不能再从「{name}」提交支出申请和申领接口额度；已提交的申请照常办理。{0}', { user_name: m.user_name, name: r.name, 0: m.holding > 0 ? t('{user_name} 名下尚有 {holding} 条本{un}的接口额度，须先在下方收回。', { user_name: m.user_name, holding: m.holding, un }) : '' }),
    fields: [], run: () => rpc('remove_project_member', { project_id: r.id, person_id: m.person_id }) });
  return (
  <section className="card" id="sec-members">
    <h3>{isUnit ? t('成员') : t('直属成员（过渡）')} <span className="h3sub">{members.length} {t('人')}</span></h3>
    {!isUnit && <p className="hint">{t('课题不直接加人，人经研究单元进入课题。这里是原有的直属名单，保留待清理，不再新增；新成员请加进下属研究单元。')}</p>}
    {isUnit && <p className="hint">{tn('仅名单内人员可从本{un}的预算行提交支出申请、申领本{un}的接口额度。负责人可直接新增和移出成员，无需本人确认；负责人和副手默认在名单内。', { un })}</p>}
    {members.length === 0 ? <Empty>{t('名单暂无成员。')}{r.can_roster && isUnit ? t('请先将参与本{un}的人员加入名单，加入后方可提交支出申请。', { un }) : ''}</Empty> : (
      <div className="scroll"><table>
        <thead><tr><th>{t('成员')}</th><th>{t('加入日期')}</th><th>{t('加入人')}</th>{isUnit && <><th className="r">{t('池子份额')}</th><th className="r">{t('占比')}</th></>}<th className="r">{t('名下接口额度')}</th><th /></tr></thead>
        <tbody>{members.map((m) => (
          <tr key={m.id}><td>{m.user_name}{m.user_id === me.id && <span className="sub2">{t('本人')}</span>}{!m.linked && <span className="sub2">{t('未登录')}</span>}<span className="sub2">{[m.user_id === r.owner_id ? t('负责人') : '', m.rank_label ?? ''].filter(Boolean).join(' · ')}</span><Scholar url={m.scholar_url} /></td><td>{day(m.joined_on)}</td><td>{m.added_by_name ?? '—'}</td>
            {isUnit && (() => { const sh = shares.find((x) => x.project_id === r.id && x.user_id === m.user_id); return <><td className="r">{sh ? num(sh.coins).toLocaleString(LOCALE) : '—'}</td><td className="r">{sh?.share ? `${Math.round(num(sh.share) * 100)}%` : '—'}</td></>; })()}
            <td className="r">{m.holding > 0 ? t('{holding} 条', { holding: m.holding }) : '—'}</td>
            <td className="r">{r.can_roster && <button className="ghost sm danger" onClick={() => setAct(removeAct(m))}>{t('移出')}</button>}</td></tr>
        ))}</tbody>
      </table></div>
    )}
    {gone.length > 0 && <p className="sub2">{t('已移出：')}{gone.map((m) => t('{user_name}（{0}）', { user_name: m.user_name, 0: day(m.left_on) })).join(t('、'))}</p>}
    {r.can_roster && isUnit && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct(addAct)}>{t('新增成员')}</button></div>}
  </section>
  );
}

// 出资购置的设备：用课题的元买，记在课题的资产上，注明哪个研究单元在用（0302），不进研究单元的池子。
// 课题页列本课题的全部设备，课题负责人、财务岗可改在用的研究单元；研究单元主页（inUnit）列课题出资、在本单元用的设备
export function ProjectAssets({ r, rows: assets, hideEmpty, inUnit, units = [], setAct }: { r: Project; rows: ProjectAsset[]; hideEmpty?: boolean; inUnit?: boolean; units?: Project[]; setAct?: (a: Act) => void }) {
  const un = typeText(r);
  if (hideEmpty && assets.length === 0) return null;
  const unitAct = (a: ProjectAsset): Act => ({ title: t('在用的研究单元：{resource_name}', { resource_name: a.resource_name }), submitLabel: t('保存'),
    hint: t('设备记在课题的资产上，这里注明哪个研究单元在用；只能选本课题下的研究单元，空着即课题自身在用。在用研究单元名单里的人申领时优先。'),
    fields: [{ name: 'unit', label: t('在用的研究单元'), required: false, value: a.unit_id ?? '', options: units.map((k): [string, string] => [k.id, `${k.code} ${k.name}`]) }],
    run: (v) => rpc('set_asset_unit', { stock: a.id, unit: v.unit || null }) });
  return (
  <section className="card" id="sec-assets">
    <h3>{t('资产')} <span className="h3sub">{inUnit ? t('课题出资的设备、在本研究单元用') : tn('本{un}出资购置的设备', { un })}</span></h3>
    <p className="hint">{inUnit ? t('设备用课题的钱买，记在课题的资产上，由课题负责人或财务岗注明在本研究单元用；不进研究单元的池子。验收入库后为中心公共设备，本研究单元名单里的人申领时优先。')
      : tn('设备用{un}的钱买，记在{un}的资产上，并注明哪个研究单元在用（课题负责人、财务岗可改）；不进研究单元的池子。验收入库后为中心公共设备，记入公共设备台账，使用人按身份申领；在用研究单元名单里的人申领时优先，没注明研究单元的，{un}名单里的人优先。', { un })}</p>
    {assets.length === 0 ? <Empty>{inUnit ? t('课题还没有注明在本研究单元用的设备。') : tn('本{un}暂无出资购置的设备。', { un })}</Empty> : (
      <div className="scroll"><table>
        <thead><tr><th>{t('验收日')}</th><th>{t('设备')}</th><th className="r">{t('数量')}</th><th className="r">{t('单价')}</th><th>{t('预算行')}</th><th>{t('供应商')}</th><th>{inUnit ? t('出资课题') : t('在用的研究单元')}</th><th>{t('当前使用人')}</th></tr></thead>
        <tbody>{assets.map((a) => (
          <tr key={a.id}><td>{day(a.received_on)}</td><td>{a.resource_name}{a.spec && <span className="sub2">{a.spec}</span>}</td><td className="r">{q(a.qty, a.unit)}</td><td className="r">{a.unit_price != null ? money(a.unit_price) : '—'}</td>
            <td className="wrap">{a.line_purpose ?? '—'}</td><td className="wrap">{a.supplier ?? '—'}</td>
            <td className="wrap">{inUnit ? (r.parent_id ? <a href={topicHref(r.parent_id, 'people')}>{r.parent_name}</a> : '—')
              : <>{a.unit_id ? <a href={unitHref(a.unit_id)}>{a.unit_code} {a.unit_name}</a> : <span className="sub2" style={{ marginLeft: 0 }}>{t('课题自身')}</span>}
                {a.can_set_unit && setAct && r.active && <button className="ghost sm" style={{ marginLeft: 8 }} onClick={() => setAct(unitAct(a))}>{t('修改')}</button>}</>}</td>
            <td className="wrap">{a.holders ?? t('在库')}</td></tr>
        ))}</tbody>
      </table></div>
    )}
  </section>
  );
}

// 发给名单内成员的接口额度，负责人可收回
export function ProjectAllocs({ r, rows: allocs, setAct, hideEmpty }: { r: Project; rows: ProjectAllocation[]; setAct: (a: Act) => void; hideEmpty?: boolean }) {
  const un = typeText(r);
  if (hideEmpty && allocs.length === 0) return null;
  return (
  <section className="card" id="sec-api">
    <h3>{t('接口额度')} <span className="h3sub">{t('已发放给成员')}</span></h3>
    <p className="hint">{tn('接口额度记在{un}名下，仅发放给名单内人员。成员离开或不再需要额度时，由负责人在此收回；收回后发放给该成员的密钥同时从中台删除。', { un })}</p>
    {allocs.length === 0 ? <Empty>{tn('本{un}暂无已发放的接口额度。', { un })}</Empty> : (
      <div className="scroll"><table>
        <thead><tr><th>{t('接口')}</th><th>{t('使用人')}</th><th className="r">{t('额度')}</th><th className="r">{t('已用')}</th><th>{t('起始')}</th><th>{t('到期')}</th><th>{t('状态')}</th><th /></tr></thead>
        <tbody>{allocs.map((a) => (
          <tr key={a.id}><td>{a.resource_name}</td><td>{a.user_name}</td><td className="r">{q(a.quota, a.unit)}</td>
            <td className="r">{a.used == null ? t('未回写') : q(a.used, a.unit)}{a.used_on && <div className="sub2">{t('截至')} {day(a.used_on)}</div>}</td>
            <td>{day(a.from_date)}</td><td>{a.to_date ? day(a.to_date) : t('长期')}</td>
            <td>{a.returned_on ? <Badge>{day(a.returned_on)} {t('收回')}</Badge> : a.current ? <Badge tone="ok">{t('在用')}</Badge> : <Badge tone="warn">{t('已到期')}</Badge>}</td>
            <td className="r">{r.can_roster && !a.returned_on && <button className="ghost sm danger" onClick={() => setAct({ title: t('收回：{user_name} · {resource_name}', { user_name: a.user_name, resource_name: a.resource_name }), submitLabel: t('收回'), danger: true,
              hint: t('收回日记为当日（{0}）。发放给 {user_name} 的密钥同时从中台删除；服务商侧的密钥须请财务岗另行停用或轮换。', { 0: today(), user_name: a.user_name }), fields: [], run: () => rpc('recall_project_allocation', { id: a.id }) })}>{t('收回')}</button>}</td></tr>
        ))}</tbody>
      </table></div>
    )}
  </section>
  );
}

// 资源申领记录
export function ResReqList({ rows: resReqs, sub }: { rows: ResourceRequest[]; sub: ReactNode }) {
  return (
      <section className="card" id="sec-resreq">
        <h3>{t('资源申领')} <span className="h3sub">{sub}</span></h3>
        {resReqs.length === 0 ? <Empty>{t('暂无资源申领记录。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('提交日期')}</th><th>{t('申请人')}</th><th>{t('资源')}</th><th className="r">{t('申领')}</th><th>{t('用途')}</th><th>{t('状态')}</th></tr></thead>
            <tbody>{resReqs.map((q) => <tr key={q.id}><td>{day(q.created_at)}</td><td>{q.requester_name}</td>
              <td>{q.resource_id ? <a href={`#/res/${q.resource_id}`}>{q.resource_name}</a> : t('{0}（未指定）', { 0: RES_KIND[q.kind] })}</td><td className="r">{qty(q.amount, q.unit)}</td>
              <td className="wrap">{q.purpose}</td><td><Badge tone={RES_REQ[q.status][1]}>{RES_REQ[q.status][0]}</Badge></td></tr>)}</tbody>
          </table></div>
        )}
        <div className="actions" style={{ justifyContent: 'flex-start' }}><a className="btn ghost sm" href="#/resource">{t('申领资源')}</a><a className="btn ghost sm" href="#/s-res">{t('资源汇总')}</a></div>
      </section>
  );
}
