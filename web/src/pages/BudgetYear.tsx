import { useEffect, useState } from 'react';
import { queryClient, useViews, type ApiRecharge, type BudgetAlloc, type BudgetCategory, type BudgetModule, type BudgetPlan, type BudgetShift, type BudgetTier, type BudgetYear, type CapRequest, type Card, type FundProject, type LineExec, type Me, type Project, type ProjectBudget, type ProjectCap, type SchoolProject, type TierPick } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, day, money, num, pct, scrollToAnchor, today } from '../ui';
import { Stages } from '../tree';
import { BUDGET_STEPS, navSees, topicHref, yearHref, type BudgetStep } from '../nav';
import { useShiftRatio, pctText } from '../finparam';
import { t, tn } from '../i18n';

// 中心年度：11 月起算，按结束那年命名（与 token.tsx 的 qFY 同一算法；这里不引 token.tsx，免得年度预算页多载一份代币页）
const centerFY = (d: string) => { const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)); return m >= 11 ? y + 1 : y; };
import { PlanPage } from './Plan';
import { BudgetPage, STAGE_TEXT } from './Budget';
import { CapsPage, capTotals, type Act } from './Caps';
import { TopicChange, sourceOptions, type ChangeOpen, type FixedChangeRow } from './LineChange';
import { Review, ShiftReqTable } from './Review';
import { SchoolApplyTable } from './SchoolIssue';
import { Desk } from './Desk';
import './account.css';
import { PrimaryInToolbar } from './budgetChrome';
import { TopicApply } from './Apply';

// 「财务 › 年度预算」一页（第二轮整理第 2 步，12-08 定）：页头选年度，下面按八步排，走到哪步亮哪步；已完成的步可以点回去看，权限允许的照常操作。
// 各步放的是原来几页的组件，业务逻辑不动（12-08 原第 03 步拆成评定、下达两步；12-09 下达再拆成核算、申请、下达三步，执行、复盘顺延成 07、08）：
//   01 方案   原「总预算与档次」（Plan.tsx）的测算、直接确定金额的课题、档次、批准方案
//   02 申档   各课题申档的只读汇总（Apply.tsx 的 TopicApply）和原「预算编制」（Budget.tsx）的全局部分与各课题明细
//   03 评定   只有评定（Plan.tsx 的 decide）：评定中是评定表和确认评定完成；评定完成后是只读的结果摘要和撤回评定完成
//   04 核算   各课题核算情况（本页 IssueStatus）、定上限（Caps.tsx）、核算表：各行放到项目·科目上、驳回（Budget.tsx → Issue.tsx、Account.tsx；0309）；整年核算完成、撤回在工具栏（0640）
//   05 申请   财务岗报学校：按项目（budget_allocation.fund_project_id）、科目合计已放的预算（本页 ApplyStep）；按项目点「已报学校」记快照（0314）
//   06 下达   学校下达后登记「学校已下达」（advance_budget_year('issue')，fixed → issued；Issue.tsx 的 school 一节）
//   07 执行   各课题一行：档次、上限、核定、已承诺、已入账、待办；机动；提高上限审批（Caps.tsx）、调剂审批（Review.tsx）
//   08 复盘   原「年度决算」（Review.tsx）
//   设置      原「预算参数」（Desk.tsx），在页头
// 给财务岗和中心负责人（read.finance）。中心助理（budget.evaluate）也能进，但只看第 03 步评定，其余步不出（第 3 步）。
// 课题负责人的年度预算动作在课题页「预算」一栏（#/topic/<课题>/budget），不在这里。
export const STEP_NAMES: Record<BudgetStep, string> = { '01': t('方案'), '02': t('申档'), '03': t('评定'), '04': t('核算'), '05': t('申请'), '06': t('下达'), '07': t('执行'), '08': t('复盘'), settings: t('设置') };

// 年度走到第几步：评定中 01–03（照原来），评定完成 04 核算，登记学校下达后 07 执行，决算后 08 复盘
export function yearAt(y: BudgetYear, plan: BudgetPlan | undefined, picks: TierPick[], now = today()): number {
  if (y.stage === 'closed') return 8;
  if (y.stage === 'issued') return 7;
  if (y.stage === 'fixed') return 4;
  if (y.stage !== 'declare') return 2;   // 旧流程里报学校的几步，只为已有的年度保留，在预算编制里办
  if (!plan?.published) return 1;
  return picks.some((k) => k.decided_tier_id || k.rejected) || now > day(y.due_date) ? 3 : 2;
}

// 改版后的外框（native/finance/Budget.tsx）：页头、步骤条和工具栏由它画，各步正文照旧
export interface BudgetChromeProps { me: Me; y: BudgetYear; years: BudgetYear[]; step: BudgetStep; at: number; evalOnly: boolean; plan?: BudgetPlan; picks: TierPick[]; budgets: ProjectBudget[];
  issues: TopicIssue[]; items: { nm: string; ds: string; v: string; f: string; href: string }[]; pending: number; reload: () => void; children: React.ReactNode }
export function BudgetYearPage({ me, year: yearArg, step: stepArg, query, Chrome }: { me: Me; year: string; step: string; query: string; Chrome?: React.ComponentType<BudgetChromeProps> }) {
  const { data, error, reload } = useViews<{ years: BudgetYear[]; plans: BudgetPlan[]; tiers: BudgetTier[]; picks: TierPick[]; budgets: ProjectBudget[]; modules: BudgetModule[];
    projects: Project[]; caps: ProjectCap[]; capreqs: CapRequest[]; shifts: BudgetShift[]; exec: LineExec[]; issues: TopicIssue[] }>({
    years: ['budget_year'], plans: ['budget_plan'], tiers: ['budget_tier'], picks: ['tier_pick'], budgets: ['project_budget'], modules: ['budget_module'],
    projects: ['project'], caps: ['project_cap'], capreqs: ['cap_request'], shifts: ['budget_shift'], exec: ['line_exec'], issues: ['topic_issue'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const q = new URLSearchParams(query);
  const focus = q.get('p');
  // 带 ?p=<课题> 的（课题页「在预算编制中查看」等）：明细出来后滚到该课题
  useEffect(() => {
    if (!focus) return;
    let n = 0;
    const id = setInterval(() => { if (document.getElementById(`p-${focus}`) || ++n > 40) { clearInterval(id); if (n <= 40) scrollToAnchor(`p-${focus}`); } }, 200);
    return () => clearInterval(id);
  }, [focus]);
  // 正文是几个旧组件，各自取数，办完一件事只重取自己的几张视图；步骤条、各课题核算情况和改版后的工具栏用的是本页的视图，
  // 正文里放了预算行、核算完成、撤回核算之后也要跟着变（反过来工具栏办完，正文也要变）。写操作已把相关视图标成过期（api.ts 的 invalidate），
  // 这里把页面上正在用、已标过期的视图重取一次；同一份正在取的不重复取
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = queryClient.getQueryCache().subscribe((e) => {
      if (e.type !== 'updated' || e.action.type !== 'invalidate') return;
      clearTimeout(timer);
      timer = setTimeout(() => { void queryClient.refetchQueries({ type: 'active', predicate: (x) => x.queryKey[0] === 'view' && x.state.isInvalidated }, { cancelRefetch: false }); }, 0);
    });
    return () => { off(); clearTimeout(timer); };
  }, []);
  if (!data) return <Loading error={error} />;
  const sees = navSees(me, false);
  const evalOnly = !sees.seesStaff && sees.seesEvaluate;   // 中心助理：只看第 03 步评定
  const years = [...data.years].sort((a, b) => b.year - a.year);
  const head = (title: string, badge?: React.ReactNode, tabs?: React.ReactNode) => (
    <div className="by-head">
      <h2>{title}</h2>{badge}{tabs}
      {sees.seesDesk && <div className="acts"><a className="btn sm ghost" href={yearHref(yearArg, 'settings')} aria-current={stepArg === 'settings' ? 'page' : undefined}>{t('设置')}</a></div>}
    </div>
  );
  if (years.length === 0) return (
    <>
      {head(t('年度预算'))}
      <Empty>{t('尚未启动任何年度的预算。')}{sees.seesDesk ? t('在下面的设置里启动新年度预算。') : t('由财务岗启动。')}</Empty>
      {sees.seesDesk && <Desk me={me} embed />}
    </>
  );
  // 改版后的预算页没写年度时落在当年度（中心年度，11 月起算），没有再取最新的
  const y = years.find((x) => x.year === Number(yearArg)) ?? (Chrome ? years.find((x) => x.year === centerFY(today())) : undefined) ?? years[0];
  const year = y.year, plan = data.plans.find((p) => p.year === year);
  const picks = data.picks.filter((k) => k.year === year), tiers = data.tiers.filter((tv) => tv.year === year);
  const budgets = data.budgets.filter((b) => b.year === year);
  const at = yearAt(y, plan, picks);
  // 没指定哪一步的：从旧地址 #/budget、#/caps 来的按要办的事定，其余到年度当前这一步。
  // 数据库通知里「去核算」（原「去审核下达」）的 #/budget/<年度> 落在 04 核算；#/caps 有提高上限待批的到 07 执行，没有的到 04 核算（定上限）
  const from = q.get('from');
  const waitIssue = budgets.some((b) => b.status === 'submitted' && !b.issued_at) && can(me, 'budget.issue');
  const capWait = data.capreqs.some((c) => c.status === 'pending' && c.year === year);
  const auto = from === 'budget' ? (y.stage === 'fixed' || (y.stage === 'issued' && waitIssue) ? 4 : 2)
    : from === 'caps' ? (capWait ? 7 : 4) : at;
  const step: BudgetStep = evalOnly ? '03' : (BUDGET_STEPS as readonly string[]).includes(stepArg) || stepArg === 'settings' ? stepArg as BudgetStep : BUDGET_STEPS[auto - 1];
  const sel = step === 'settings' ? 0 : Number(step);

  // ---------- 步骤条上每步的一个数 ----------
  const wan = (x: number) => t('{0} 万', { 0: (x / 1e4).toFixed(Math.abs(x) >= 1e6 || x % 1e4 === 0 ? 0 : 1) });
  const decided = picks.filter((k) => k.decided_tier_id || k.rejected).length;
  const exec = data.exec.filter((l) => l.year === year);
  const actual = exec.reduce((s, l) => s + num(l.actual), 0), fixed = exec.reduce((s, l) => s + num(l.fixed), 0);
  const pendShifts = data.shifts.filter((s) => s.year === year && s.status === 'pending');
  const pendCaps = data.capreqs.filter((c) => c.year === year && c.status === 'pending');
  const issues = data.issues.filter((x) => x.year === year), placed = issues.reduce((s, x) => s + num(x.allocated), 0);   // 已放到项目·科目上的合计
  const items = [
    { nm: t('方案'), ds: t('测算总预算、直接定金额、编档次、批准'), v: plan?.total ? wan(num(plan.total)) : '—', f: plan?.published ? t('已批准 · {length} 档', { length: tiers.length }) : t('{length} 档 · 未批准', { length: tiers.length }) },
    { nm: t('申档'), ds: t('课题申请档次、提交明细'), v: t('{length} 个课题', { length: picks.length }), f: t('{0} 个已提交明细', { 0: budgets.filter((b) => b.status === 'submitted').length }) },
    { nm: t('评定'), ds: t('中心负责人评定'), v: picks.length ? `${decided} / ${picks.length}` : '—', f: y.stage === 'declare' ? t('{0} 个待评定', { 0: picks.length - decided }) : t('评定完成') },
    { nm: t('核算'), ds: t('定上限、放到项目·科目、整年核算'), v: y.stage === 'declare' ? '—' : t('{0} 个课题已核算', { 0: budgets.filter((b) => b.issued_at).length }), f: y.stage === 'declare' ? '' : t('已放 {0}', { 0: wan(placed) }) },
    { nm: t('申请'), ds: t('按项目合计，到学校系统填预算'), v: y.stage === 'declare' ? '—' : wan(placed), f: y.stage === 'declare' ? '' : t('{0} 个课题有预算行', { 0: issues.filter((x) => num(x.fixed) > 0).length }) },
    { nm: t('下达'), ds: t('学校下达后登记'), v: y.issued_at ? day(y.issued_at) : '—', f: y.stage === 'fixed' ? t('学校下达未登记') : y.issued_at ? t('已登记学校下达') : '' },
    { nm: t('执行'), ds: t('上限、承诺、入账、调剂'), v: y.stage === 'issued' || y.stage === 'closed' ? wan(actual) : '—', f: pendShifts.length + pendCaps.length > 0 ? t('{0} 条待批', { 0: pendShifts.length + pendCaps.length }) : fixed > 0 ? t('入账 {0}', { 0: pct(actual, fixed) }) : '' },
    { nm: t('复盘'), ds: t('每三个月复盘，年末决算'), v: y.stage === 'closed' ? t('已决算') : y.stage === 'issued' ? t('执行中') : '—', f: y.closed_at ? day(y.closed_at) : '' },
  ].map((x, i) => ({ ...x, href: yearHref(year, BUDGET_STEPS[i]) }));

  const tabs = years.length > 1 && <span className="tabs">{years.map((n) => <a key={n.year} className="btn sm" aria-current={n.year === year ? 'page' : undefined} href={yearHref(n.year, stepArg || evalOnly ? step : '')}>{n.year}</a>)}</span>;
  const start = String(year);
  const body = evalOnly ? <>{!plan?.published && <section className="card"><Empty>{t('{year} 年度的方案批准、课题申档后，在这里录入评定结果。', { year })}</Empty></section>}<PlanPage me={me} start={start} part="decide" /></>
    : step === '01' ? <PlanPage me={me} start={start} part="plan" />
    : step === '02' ? <><TopicApply me={me} summary={{ year }} /><BudgetPage me={me} start={start} part="detail" /></>
    : step === '03' ? <>
      {!plan?.published && y.stage === 'declare' && <section className="card"><Empty>{tn('方案批准、课题申档后在这里评定。现在先办「{0}」。', { 0: <a href={yearHref(year, '01')}>{t('第 01 步 · 方案')}</a> })}</Empty></section>}
      <PlanPage me={me} start={start} part="decide" />
    </>
    : step === '04' ? <>
      {y.stage === 'declare' ? <section className="card"><Empty>{tn('评定完成后在这里定上限、核算。现在先办「{0}」。', { 0: <a href={yearHref(year, '03')}>{t('第 03 步 · 评定')}</a> })}</Empty></section>
        : <IssueStatus me={me} y={y} data={data} setAct={setAct} reload={reload} />}
      {sees.seesCaps && <CapsPage me={me} start={start} part="caps" />}
      <BudgetPage me={me} start={start} part="issue" />
    </>
    : step === '05' ? (y.stage === 'declare' ? <section className="card"><Empty>{tn('评定完成、各课题核算后，在这里按项目合计报学校。现在先办「{0}」。', { 0: <a href={yearHref(year, '03')}>{t('第 03 步 · 评定')}</a> })}</Empty></section>
      : <ApplyStep me={me} y={y} setAct={setAct} />)
    : step === '06' ? (y.stage === 'declare' ? <section className="card"><Empty>{tn('评定完成、核算并报学校后，学校下达了在这里登记。现在先办「{0}」。', { 0: <a href={yearHref(year, '03')}>{t('第 03 步 · 评定')}</a> })}</Empty></section>
      : <BudgetPage me={me} start={start} part="school" />)
    : step === '07' ? <ExecStep me={me} y={y} data={data} setAct={setAct} reload={reload} />
    : step === '08' ? (y.stage === 'issued' || y.stage === 'closed' ? <Review me={me} start={start} embed />
      : <section className="card"><Empty>{t('{year} 年度预算学校尚未下达。登记学校下达后在这里按课题复盘，年末办理决算。', { year })}</Empty></section>)
    : sees.seesDesk ? <Desk me={me} embed /> : <Empty>{t('设置由财务岗办理。')}</Empty>;
  const dialog = act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />;
  if (Chrome) return (
    <Chrome me={me} y={y} years={years} step={step} at={at} evalOnly={evalOnly} plan={plan} picks={picks} budgets={budgets} issues={issues} items={items}
      pending={pendShifts.length + pendCaps.length} reload={reload}>
      <PrimaryInToolbar.Provider value={true}>{body}</PrimaryInToolbar.Provider>
      {dialog}
    </Chrome>
  );
  return (
    <>
      {head(t('{year} 年度预算', { year }), <Badge tone={y.stage === 'closed' ? 'ok' : y.stage === 'declare' ? 'warn' : 'pri'}>{STAGE_TEXT[y.stage]}</Badge>, tabs)}
      {evalOnly ? <p className="hint">{t('第 03 步 · 评定：各课题的档次由中心负责人评定，这里只看结果。其余几步由财务岗和中心负责人办理。')}</p>
        : <Stages path={t('八步：方案 › 申档 › 评定 › 核算 › 申请 › 下达 › 执行 › 复盘')} head={false} items={items} at={at} sel={sel} />}
      {step === 'settings' && <p className="hint">{t('设置：年度预算的截止日、预算科目和对应的学校科目，以及学校系统导出文件的导入。')}</p>}
      {step === '04' && !evalOnly && <p className="hint">{t('第 04 步 · 核算：财务岗把当年所有课题的预算行逐行放到项目·科目上（不用卡号，经费卡到第 06 步下达时再挂），算力行按季度放好四条 API 充值；全部放好后点「核算完成」，整年一轮定完，各课题一起即可提支出申请，批不批由财务岗定。放不到任何项目·科目上的预算行，驳回给课题负责人。')}</p>}
      {body}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </>
  );
}

// ---------- 04 核算：各课题核算情况 ----------
// 每个课题一行：档次、上限、核定数、已放、状态、下一步谁办。状态只按现有数据判断，不改流程（驳回的行也要放好，0311）：
//   有驳回           有核定数大于 0 的驳回行（还挡着核算完成）：等课题负责人调整、审核通过后再放
//   已核算           课题已核算完成（issue_topic，project_budget.issued_at；或已登记学校下达）
//   不予通过         中心负责人不予通过，本年度没有预算
//   还没放           有核定数，还没放到项目·科目上
//   放了一部分       已放的大于 0、小于核定数
//   已放完待核算完成 已放的不少于核定数，还没点「核算完成」
//   没有明细         有上限，核定数为 0（明细没提交）。登记学校下达前，已定档的课题由负责人、公共课题由财务岗补填明细并提交，
//                    提交即核定（special_budget_open，0134、0141）；登记学校下达后不能再补交
//   本年度无预算     以上都不是：没有上限，也没有核定数
export type IssueState = 'issued' | 'rejected' | 'blocked' | 'unalloc' | 'partial' | 'ready' | 'nodetail' | 'none';
export interface TopicIssue { year: number; project_id: string; code?: string; name?: string; status: string; issued_at: string | null; issued_by_name: string | null; fixed: string; allocated: string; rejected?: string; rejected_n?: number; coin_fixed?: string; can_issue?: boolean; can_unissue?: boolean }
export function issueState(r: { issued: boolean; rejected: boolean; cap: number; fixed: number; allocated: number; rejectedOpen?: number }): IssueState {
  if (r.issued) return 'issued';
  if (r.rejected) return 'rejected';
  if ((r.rejectedOpen ?? 0) > 0) return 'blocked';
  if (r.fixed > 0) return r.allocated <= 0 ? 'unalloc' : r.allocated < r.fixed ? 'partial' : 'ready';
  return r.cap > 0 ? 'nodetail' : 'none';
}
export const ISSUE_STATE: Record<IssueState, [string, string]> = {
  issued: [t('已核算'), 'ok'], rejected: [t('不予通过'), ''], blocked: [t('有驳回'), 'bad'], unalloc: [t('还没放'), 'warn'], partial: [t('放了一部分'), 'warn'],
  ready: [t('已放完待核算完成'), 'pri'], nodetail: [t('没有明细'), 'bad'], none: [t('本年度无预算'), ''],
};
// 下一步谁办
export function issueNext(st: IssueState, stage: string, isPublic: boolean): string {
  if (st === 'unalloc') return t('财务岗把核定数逐行放到项目·科目上，放不下的驳回');
  if (st === 'partial') return t('财务岗把余下的核定数放到项目·科目上，放不下的驳回');
  if (st === 'blocked') return t('课题负责人调整驳回的行，财务岗审核通过后再放');
  if (st === 'ready') return t('各课题都放好后财务岗整年点「核算完成」');
  if (st === 'nodetail') return stage !== 'fixed' ? t('学校已下达，不能再补交明细')
    : isPublic ? t('财务岗补填明细并提交，提交即核定') : t('课题负责人在课题页「预算」一栏补填明细并提交，提交即核定');
  return '—';
}
type IssueData = { picks: TierPick[]; tiers: BudgetTier[]; modules: BudgetModule[]; projects: Project[]; caps: ProjectCap[]; budgets: ProjectBudget[]; issues: TopicIssue[] };
function IssueStatus({ me, y, data, setAct, reload }: { me: Me; y: BudgetYear; data: IssueData & { exec: LineExec[] }; setAct: (a: Act) => void; reload: () => void }) {
  const year = y.year;
  // 核算完成以后最常办的「加一行」「调整」放在每个课题这一行上（0754），不用翻到下面的核算表；能不能提看 budget_change_open，没到核算完成的不出。与核算表用的是同一份缓存
  const { data: more } = useViews<{ changes: FixedChangeRow[]; open: ChangeOpen[]; cards: Card[]; funds: FundProject[]; cats: BudgetCategory[] }>({
    changes: ['fixed_change', { year: String(year) }], open: ['budget_change_open', { year: String(year) }], cards: ['card'], funds: ['fund_project'], cats: ['budget_category'] }, String(year));
  const editable = (y.stage === 'fixed' || y.stage === 'issued') && can(me, 'budget.issue'), asks = editable && !!more && more.open.length > 0, col = asks || (editable && !more);   // 按钮那一列在读回前先占住位置，次序也不等它，免得行跳动
  const srcs = asks ? sourceOptions(more.cards, more.funds) : [];
  const liveTopics = new Set(editable ? data.exec.filter((l) => l.year === year && !l.rejected_at && num(l.fixed) > 0).map((l) => l.project_id) : []);
  const tierOf = new Map(data.tiers.filter((tv) => tv.year === year).map((tv) => [tv.id, tv]));
  const rows = data.projects.filter((p) => p.layer !== 'paper').map((p) => {
    const k = data.picks.find((x) => x.year === year && x.project_id === p.id);
    const m = data.modules.find((x) => x.year === year && x.project_id === p.id);
    const c = data.caps.find((x) => x.year === year && x.project_id === p.id);
    const ti = data.issues.find((x) => x.year === year && x.project_id === p.id);
    const b = data.budgets.find((x) => x.year === year && x.project_id === p.id);
    const cap = c ? num(c.amount) : m ? num(m.amount) : 0, fixed = num(ti?.fixed), allocated = num(ti?.allocated), coin = num(ti?.coin_fixed), onlyCoin = fixed > 0 && fixed - coin <= 0;
    // 驳回的行也要放好：核定数大于 0 的驳回行挡着，状态「有驳回」
    const st = issueState({ issued: !!(ti?.issued_at ?? b?.issued_at), rejected: !!k?.rejected, cap, fixed: onlyCoin ? fixed : fixed - coin, allocated: onlyCoin ? fixed : allocated, rejectedOpen: ti?.rejected_n ?? 0 });   // 算力行按季度汇成 API 充值行放，不逐行放（0312）
    return { p, k, m, c, ti, b, cap, fixed, allocated, st };
  }).filter((r) => r.p.active || r.k || r.m || r.c || r.ti)   // 在用的课题都列；停用的只列本年度有申请、上限或预算的
    .sort((a, b) => Number(liveTopics.has(b.p.id)) - Number(liveTopics.has(a.p.id)) || a.p.code.localeCompare(b.p.code));   // 能调整的课题排在前面，手机上第一屏就有
  const count = (s: IssueState) => rows.filter((r) => r.st === s).length;
  const order: IssueState[] = ['issued', 'ready', 'partial', 'unalloc', 'blocked', 'nodetail', 'rejected', 'none'];
  const sum = (k: 'cap' | 'fixed' | 'allocated') => rows.reduce((s, r) => s + r[k], 0);
  const BST: Record<string, string> = { draft: t('明细已填、未提交'), returned: t('明细已退回') };
  return (
    <section className="card" id="issue-status">
      <h3>{t('各课题核算情况')} <span className="h3sub">{t('{length} 个课题', { length: rows.length })}{order.filter((s) => count(s) > 0).map((s) => t('，{0} 个{1}', { 0: count(s), 1: ISSUE_STATE[s][0] })).join('')}</span></h3>
      {rows.length === 0 ? <Empty>{t('暂无评定完成、有上限或核定数的课题。')}</Empty> : (
        <div className="scroll issue-box"><table className="issue-tb">
          <thead><tr><th>{t('课题')}</th><th>{t('档次')}</th><th className="r">{t('上限')}</th><th className="r">{t('核定数')}</th><th className="r">{t('已放')}</th><th>{t('状态')}</th><th>{t('下一步谁办')}</th>{col && <th />}</tr></thead>
          <tbody>{rows.map((r) => { const d = r.k?.decided_tier_id ? tierOf.get(r.k.decided_tier_id) : undefined; const [nm, tone] = ISSUE_STATE[r.st]; return (
            <tr key={r.p.id} id={`p-${r.p.id}`} data-state={r.st}>
              <td><a href={topicHref(r.p.id, 'budget', year)}>{r.p.name}</a><span className="sub2">{r.p.code}{r.p.owner_name ? ` · ${r.p.owner_name}` : ''}</span></td>
              <td>{r.m ? <span className="sub2" style={{ marginLeft: 0 }}>{t('方案直接确定')}</span> : r.k?.rejected ? '—' : d ? d.name : '—'}</td>
              <td className="r">{r.cap > 0 ? money(r.cap) : '—'}</td>
              <td className="r">{money(r.fixed)}{num(r.ti?.rejected) > 0 && <span className="sub2">{t('其中驳回')} {money(r.ti?.rejected)}</span>}</td>
              <td className="r">{money(r.allocated)}</td>
              <td><Badge tone={tone}>{nm}</Badge>{r.st === 'issued' && r.ti?.issued_at && <span className="sub2">{r.ti.issued_by_name ?? ''} {day(r.ti.issued_at)}</span>}
                {r.st === 'nodetail' && r.b && BST[r.b.status] && <span className="sub2">{BST[r.b.status]}</span>}
                {r.st === 'rejected' && <span className="sub2">{t('本年度没有预算')}</span>}
                {issueNext(r.st, y.stage, r.p.kind === 'public') !== '—' && <span className="sub2 issue-next">{t('下一步：')}{issueNext(r.st, y.stage, r.p.kind === 'public')}</span>}</td>
              <td className="wrap">{issueNext(r.st, y.stage, r.p.kind === 'public')}</td>
              {!asks && col && <td className="r">{r.st === 'issued' && <span className="acts" aria-hidden="true" style={{ visibility: 'hidden' }}><button className="ghost sm" tabIndex={-1} disabled>{t('加一行')}</button>{liveTopics.has(r.p.id) && <button className="ghost sm" tabIndex={-1} disabled>{t('调整')}</button>}</span>}</td>}
              {asks && <td className="r"><TopicChange topic={r.p.id} name={r.p.name} year={year} lines={data.exec} cats={more.cats} changes={more.changes} open={more.open} sources={srcs} setAct={setAct} reload={reload} /></td>}</tr>); })}</tbody>
          <tfoot><tr><th scope="row">{t('合计')}</th><td /><td className="r">{money(sum('cap'))}</td><td className="r">{money(sum('fixed'))}</td><td className="r">{money(sum('allocated'))}</td><td /><td />{col && <td />}</tr></tfoot>
        </table></div>
      )}
      <details className="fold-note"><summary>{t('核算的先后和补交')}</summary>
      <p className="hint">{tn('核算的先后：财务岗把当年所有课题的核定数逐行放到项目·科目上（下面的核算表，不用卡号；放不下的驳回给课题负责人），全部放好后点「核算完成」，整年一轮定完，各课题一起开始支出；撤回也按整年，在工具栏里，当年还没有支出时才能撤回。经费卡到第 06 步下达时再挂。核算完成后，在「{0}」按项目合计报学校；学校下达后在「{1}」登记，年度进入第 07 步执行。', { 0: <a href={yearHref(year, '05')}>{t('第 05 步 · 申请')}</a>, 1: <a href={yearHref(year, '06')}>{t('第 06 步 · 下达')}</a> })}</p>
      <p className="hint">{t('没有明细的课题，在登记学校下达前可以补交：已定档的课题由课题负责人在课题页「预算」一栏补填明细并提交，公共课题由财务岗补填并提交，提交即按明细核定，再放到项目·科目上、核算完成。登记学校下达后就不能再补交。')}</p></details>
    </section>
  );
}

// ---------- 05 申请：按项目合计报学校 ----------
// 已放的预算（budget_alloc，本年度），按第 04 步放到的项目（budget_allocation.fund_project_id，0309 起核算时不挂卡）和科目合计。只读：
// 财务岗照此到学校系统填预算，学校下达后在第 06 步登记。已挂了卡的列出卡名
function ApplyStep({ me, y, setAct }: { me: Me; y: BudgetYear; setAct: (a: Act) => void }) {
  const year = y.year;
  const { data, error, reload } = useViews<{ allocs: BudgetAlloc[]; api: ApiRecharge[]; school: SchoolProject[] }>({ allocs: ['budget_alloc', { year: String(year) }], api: ['api_recharge', { year: String(year) }], school: ['school_project', { year: String(year) }] }, String(year));
  if (!data) return <Loading error={error} />;
  type Row = { subject: string; amount: number; cards: Set<string> };
  const by = new Map<string, { name: string; rows: Map<string, Row> }>();
  for (const a of data.allocs.filter((x) => x.year === year && num(x.amount) > 0)) {
    const key = a.fund_project_id ?? '', g = by.get(key) ?? { name: a.fund_project_name ?? t('（未对上项目）'), rows: new Map<string, Row>() };
    const r = g.rows.get(a.subject_id) ?? { subject: a.subject_name, amount: 0, cards: new Set<string>() };
    r.amount += num(a.amount); if (a.card_name) r.cards.add(a.card_name);
    g.rows.set(a.subject_id, r); by.set(key, g);
  }
  // 算力与模型接口按季度的 API 充值行（0312）也按项目·科目合计
  for (const a of data.api.filter((x) => x.year === year).flatMap((x) => x.parts ?? []).filter((p) => num(p.amount) > 0)) {
    const g = by.get(a.fund_project_id) ?? { name: a.fund_project_name, rows: new Map<string, Row>() };
    const r = g.rows.get(a.subject_id) ?? { subject: a.subject_name, amount: 0, cards: new Set<string>() };
    r.amount += num(a.amount); if (a.card_no) r.cards.add(a.card_no);
    g.rows.set(a.subject_id, r); by.set(a.fund_project_id, g);
  }
  const groups = [...by.entries()].map(([id, g]) => ({ id, name: g.name, rows: [...g.rows.values()].sort((a, b) => a.subject.localeCompare(b.subject)) }))
    .sort((a, b) => Number(a.id === '') - Number(b.id === '') || a.name.localeCompare(b.name));
  const total = groups.reduce((s, g) => s + g.rows.reduce((x, r) => x + r.amount, 0), 0);
  return (<>
    {/* 按项目记下报学校的快照（0314）：已报学校、有变动 */}
    <SchoolApplyTable me={me} y={y} rows={data.school} setAct={setAct} reload={reload} />
    <section className="card" id="apply-school">
      <h3>{t('按项目报学校')} <span className="h3sub">{t('{year} 年度 · {0} 个项目', { year, 0: groups.length })}</span></h3>
      <p className="hint">{t('财务岗按各项目的科目合计到学校系统填预算；学校下达后在 06 登记。')}</p>
      {groups.length === 0 ? <Empty>{t('还没有预算行放到项目上。先在第 04 步核算。')}</Empty> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('项目')}</th><th>{t('科目')}</th><th>{t('已挂的经费卡')}</th><th className="r">{t('已放')}</th></tr></thead>
          <tbody>{groups.flatMap((g) => [...g.rows.map((r, i) => (
            <tr key={`${g.id}|${r.subject}`} data-fund={g.id}>{i === 0 && <td rowSpan={g.rows.length + 1}>{g.name}</td>}
              <td>{r.subject}</td><td className="wrap">{r.cards.size ? [...r.cards].join(t('、')) : '—'}</td><td className="r">{money(r.amount)}</td></tr>)),
            <tr key={`${g.id}|sum`} className="sub"><td colSpan={2}>{t('小计')}</td><td className="r">{money(g.rows.reduce((x, r) => x + r.amount, 0))}</td></tr>])}</tbody>
          <tfoot><tr><th scope="row">{t('合计')}</th><td /><td /><td className="r">{money(total)}</td></tr></tfoot>
        </table></div>
      )}
    </section>
  </>);
}

// ---------- 07 执行：各课题一行 ----------
type ExecData = { years: BudgetYear[]; picks: TierPick[]; tiers: BudgetTier[]; modules: BudgetModule[]; projects: Project[]; caps: ProjectCap[]; capreqs: CapRequest[]; shifts: BudgetShift[]; exec: LineExec[] };
function ExecStep({ me, y, data, setAct, reload }: { me: Me; y: BudgetYear; data: ExecData; setAct: (a: Act) => void; reload: () => void }) {
  const year = y.year, director = can(me, 'budget.approve');
  const ratio = useShiftRatio();
  const { total, sumCap, spare } = capTotals(y, data.projects, data.caps);
  const tierName = new Map(data.tiers.filter((tv) => tv.year === year).map((tv) => [tv.id, tv.name]));
  const exec = data.exec.filter((l) => l.year === year);
  const unitsOf = (p: Project) => new Set([p.id, ...data.projects.filter((u) => u.parent_id === p.id).map((u) => u.id)]);
  const pendShifts = data.shifts.filter((s) => s.year === year && s.status === 'pending');
  const rows = data.projects.filter((p) => p.layer !== 'paper').map((p) => {
    const ids = unitsOf(p), lines = exec.filter((l) => ids.has(l.project_id));
    const k = data.picks.find((x) => x.year === year && x.project_id === p.id);
    const m = data.modules.find((x) => x.year === year && x.project_id === p.id);
    const cap = data.caps.find((c) => c.year === year && c.project_id === p.id);
    return { p, k, m, cap, fixed: lines.reduce((s, l) => s + num(l.fixed), 0), used: lines.reduce((s, l) => s + num(l.used), 0), actual: lines.reduce((s, l) => s + num(l.actual), 0),
      shifts: pendShifts.filter((s) => ids.has(s.project_id)), asks: data.capreqs.filter((c) => c.year === year && c.status === 'pending' && c.project_id === p.id) };
  }).filter((r) => r.fixed > 0 || r.cap || r.k?.decided_tier_id || r.m)
    .sort((a, b) => Number(a.p.kind === 'public') - Number(b.p.kind === 'public') || a.p.code.localeCompare(b.p.code));
  const sum = (k: 'fixed' | 'used' | 'actual') => rows.reduce((s, r) => s + r[k], 0);
  return (
    <>
      <section className="card">
        <h3>{t('各课题')} <span className="h3sub">{t('{year} 年度 · 课题连同研究单元', { year })}</span></h3>
        {y.stage !== 'issued' && y.stage !== 'closed' && <p className="hint">{t('登记学校下达前，只有核算完成的课题开始执行。')}</p>}
        {rows.length === 0 ? <Empty>{t('暂无评定完成、有上限或核定数的课题。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('课题')}</th><th>{t('档次')}</th><th className="r">{t('上限')}</th><th className="r">{t('核定数')}</th><th className="r">{t('已承诺')}</th><th className="r">{t('已入账')}</th><th>{t('待办')}</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.p.id}><td><a href={topicHref(r.p.id, 'budget', year)}>{r.p.name}</a><span className="sub2">{r.p.code}{r.p.owner_name ? ` · ${r.p.owner_name}` : ''}</span></td>
                <td>{r.m ? <span className="sub2" style={{ marginLeft: 0 }}>{t('方案直接确定')}</span> : r.k?.decided_tier_id ? tierName.get(r.k.decided_tier_id) ?? '—' : '—'}</td>
                <td className="r">{r.cap ? money(r.cap.amount) : <span className="sub2">{r.p.kind === 'public' ? t('不设上限') : t('未设定')}</span>}</td>
                <td className="r">{money(r.fixed)}</td>
                <td className="r">{money(Math.max(r.used - r.actual, 0))}</td>
                <td className="r">{money(r.actual)}<div className="sub2">{pct(r.actual, r.fixed)}</div></td>
                <td className="wrap">{r.shifts.length === 0 && r.asks.length === 0 ? '—' : <>
                  {r.shifts.length > 0 && <Badge tone="warn">{t('调剂待批 {0} 条', { 0: r.shifts.length })}</Badge>}{' '}
                  {r.asks.map((c) => <Badge key={c.id} tone="warn">{t('提高上限待批：{0}', { 0: money(c.amount) })}</Badge>)}</>}</td></tr>
            ))}</tbody>
            <tfoot>
              <tr><th scope="row">{t('合计')}</th><td /><td className="r">{money(sumCap)}</td><td className="r">{money(sum('fixed'))}</td><td className="r">{money(Math.max(sum('used') - sum('actual'), 0))}</td><td className="r">{money(sum('actual'))}</td><td /></tr>
              <tr><th scope="row">{t('机动（总预算减上限合计）')}</th><td className="sub2">{total == null ? t('总预算确定后计算') : t('总预算 {0}', { 0: money(total) })}</td><td className={`r ${spare != null && spare < 0 ? 'neg' : ''}`}>{spare == null ? '—' : money(spare)}</td><td /><td /><td /><td /></tr>
            </tfoot>
          </table></div>
        )}
        <p className="hint">{t('已承诺是已批准、尚未入账的支出；已入账以学校明细账为准。机动用于年中提高上限和超预算支出，由中心负责人掌握。课题负责人在课题页申请调剂和提高上限。')}</p>
      </section>
      <section className="card">
        <h3>{t('待审批的预算调剂')} <span className="h3sub">{t('全年累计超过课题年度预算 {pct} 的，由中心负责人审批', { pct: pctText(ratio) })}</span></h3>
        {pendShifts.length === 0 ? <Empty>{t('暂无待审批的调剂。')}</Empty> : <ShiftReqTable rows={pendShifts} director={director} setAct={setAct} reload={reload} />}
      </section>
      <CapsPage me={me} start={String(year)} part="approve" />
    </>
  );
}
