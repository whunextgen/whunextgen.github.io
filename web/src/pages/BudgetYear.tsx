import { useEffect, useState } from 'react';
import { useViews, type BudgetModule, type BudgetPlan, type BudgetShift, type BudgetTier, type BudgetYear, type CapRequest, type LineExec, type Me, type Project, type ProjectBudget, type ProjectCap, type TierPick } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, day, money, num, pct, scrollToAnchor, today } from '../ui';
import { Stages } from '../tree';
import { BUDGET_STEPS, navSees, topicHref, yearHref, type BudgetStep } from '../nav';
import { t, tn } from '../i18n';
import { PlanPage } from './Plan';
import { BudgetPage, STAGE_TEXT } from './Budget';
import { CapsPage, capTotals, type Act } from './Caps';
import { Review, ShiftReqTable } from './Review';
import { Desk } from './Desk';
import { TopicApply } from './Apply';

// 「财务 › 年度预算」一页（第二轮整理第 2 步，12-08 定）：页头选年度，下面按五步排，走到哪步亮哪步；已完成的步可以点回去看，权限允许的照常操作。
// 各步放的是原来几页的组件，业务逻辑不动：
//   01 方案   原「总预算与档次」（Plan.tsx）的测算、直接确定金额的课题、档次、批准方案
//   02 申档   各课题申档的只读汇总（Apply.tsx 的 TopicApply）和原「预算编制」（Budget.tsx）的全局部分与各课题明细
//   03 评定   评定结果、确认评定完成（Plan.tsx）、定上限（Caps.tsx）、下达和逐个课题审核下达（Budget.tsx → Issue.tsx）
//   04 执行   各课题一行：档次、上限、核定、已承诺、已入账、待办；机动；提高上限审批（Caps.tsx）、调剂审批（Review.tsx）
//   05 复盘   原「年度决算」（Review.tsx）
//   设置      原「预算参数」（Desk.tsx），在页头
// 给财务岗和中心负责人（read.finance）。中心助理（budget.evaluate，录入联席会议的评定结果）也能进，但只看第 03 步评定，其余步不出（第 3 步）。
// 课题负责人的年度预算动作在课题页「预算」一栏（#/topic/<课题>/budget），不在这里。
export const STEP_NAMES: Record<BudgetStep, string> = { '01': t('方案'), '02': t('申档'), '03': t('评定'), '04': t('执行'), '05': t('复盘'), settings: t('设置') };

// 年度走到第几步
export function yearAt(y: BudgetYear, plan: BudgetPlan | undefined, picks: TierPick[], now = today()): number {
  if (y.stage === 'closed') return 5;
  if (y.stage === 'issued') return 4;
  if (y.stage === 'fixed') return 3;
  if (y.stage !== 'declare') return 2;   // 旧流程里报学校的几步，只为已有的年度保留，在预算编制里办
  if (!plan?.published) return 1;
  return picks.some((k) => k.decided_tier_id || k.rejected) || now > day(y.due_date) ? 3 : 2;
}

export function BudgetYearPage({ me, year: yearArg, step: stepArg, query }: { me: Me; year: string; step: string; query: string }) {
  const { data, error, reload } = useViews<{ years: BudgetYear[]; plans: BudgetPlan[]; tiers: BudgetTier[]; picks: TierPick[]; budgets: ProjectBudget[]; modules: BudgetModule[];
    projects: Project[]; caps: ProjectCap[]; capreqs: CapRequest[]; shifts: BudgetShift[]; exec: LineExec[] }>({
    years: ['budget_year'], plans: ['budget_plan'], tiers: ['budget_tier'], picks: ['tier_pick'], budgets: ['project_budget'], modules: ['budget_module'],
    projects: ['project'], caps: ['project_cap'], capreqs: ['cap_request'], shifts: ['budget_shift'], exec: ['line_exec'],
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
  const y = years.find((x) => x.year === Number(yearArg)) ?? years[0];
  const year = y.year, plan = data.plans.find((p) => p.year === year);
  const picks = data.picks.filter((k) => k.year === year), tiers = data.tiers.filter((tv) => tv.year === year);
  const budgets = data.budgets.filter((b) => b.year === year);
  const at = yearAt(y, plan, picks);
  // 没指定哪一步的：从旧地址 #/budget、#/caps 来的按要办的事定，其余到年度当前这一步
  const from = q.get('from');
  const waitIssue = budgets.some((b) => b.status === 'submitted' && !b.issued_at) && can(me, 'budget.issue');
  const capWait = data.capreqs.some((c) => c.status === 'pending' && c.year === year);
  const auto = from === 'budget' ? (y.stage === 'fixed' || (y.stage === 'issued' && waitIssue) ? 3 : 2)
    : from === 'caps' ? (capWait ? 4 : 3) : at;
  const step: BudgetStep = evalOnly ? '03' : (BUDGET_STEPS as readonly string[]).includes(stepArg) || stepArg === 'settings' ? stepArg as BudgetStep : BUDGET_STEPS[auto - 1];
  const sel = step === 'settings' ? 0 : Number(step);

  // ---------- 步骤条上每步的一个数 ----------
  const wan = (x: number) => t('{0} 万', { 0: (x / 1e4).toFixed(Math.abs(x) >= 1e6 || x % 1e4 === 0 ? 0 : 1) });
  const decided = picks.filter((k) => k.decided_tier_id || k.rejected).length;
  const exec = data.exec.filter((l) => l.year === year);
  const actual = exec.reduce((s, l) => s + num(l.actual), 0), fixed = exec.reduce((s, l) => s + num(l.fixed), 0);
  const pendShifts = data.shifts.filter((s) => s.year === year && s.status === 'pending');
  const pendCaps = data.capreqs.filter((c) => c.year === year && c.status === 'pending');
  const items = [
    { nm: t('方案'), ds: t('测算总预算、直接定金额、编档次、批准'), v: plan?.total ? wan(num(plan.total)) : '—', f: plan?.published ? t('已批准 · {length} 档', { length: tiers.length }) : t('{length} 档 · 未批准', { length: tiers.length }) },
    { nm: t('申档'), ds: t('课题申请档次、提交明细'), v: t('{length} 个课题', { length: picks.length }), f: t('{0} 个已提交明细', { 0: budgets.filter((b) => b.status === 'submitted').length }) },
    { nm: t('评定'), ds: t('评定、定上限、审核下达'), v: picks.length ? `${decided} / ${picks.length}` : '—', f: y.stage === 'fixed' || y.stage === 'issued' ? t('{0} 个课题已下达', { 0: budgets.filter((b) => b.issued_at).length }) : y.stage === 'declare' ? t('{0} 个待评定', { 0: picks.length - decided }) : '' },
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
      {sees.seesCaps && <CapsPage me={me} start={start} part="caps" />}
      <BudgetPage me={me} start={start} part="issue" />
    </>
    : step === '04' ? <ExecStep me={me} y={y} data={data} setAct={setAct} reload={reload} />
    : step === '05' ? (y.stage === 'issued' || y.stage === 'closed' ? <Review me={me} start={start} embed />
      : <section className="card"><Empty>{t('{year} 年度预算尚未下达。下达后在这里按课题复盘，年末办理决算。', { year })}</Empty></section>)
    : sees.seesDesk ? <Desk me={me} embed /> : <Empty>{t('设置由财务岗办理。')}</Empty>;
  return (
    <>
      {head(t('{year} 年度预算', { year }), <Badge tone={y.stage === 'closed' ? 'ok' : y.stage === 'declare' ? 'warn' : 'pri'}>{STAGE_TEXT[y.stage]}</Badge>, tabs)}
      {evalOnly ? <p className="hint">{t('第 03 步 · 评定：联席会议对各课题档次的评定结果在这里录入。其余几步由财务岗和中心负责人办理。')}</p>
        : <Stages path={t('五步：方案 › 申档 › 评定 › 执行 › 复盘')} head={false} items={items} at={at} sel={sel} />}
      {step === 'settings' && <p className="hint">{t('设置：年度预算的截止日、预算科目和对应的学校科目，以及学校系统导出文件的导入。')}</p>}
      {body}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </>
  );
}

// ---------- 04 执行：各课题一行 ----------
type ExecData = { years: BudgetYear[]; picks: TierPick[]; tiers: BudgetTier[]; modules: BudgetModule[]; projects: Project[]; caps: ProjectCap[]; capreqs: CapRequest[]; shifts: BudgetShift[]; exec: LineExec[] };
function ExecStep({ me, y, data, setAct, reload }: { me: Me; y: BudgetYear; data: ExecData; setAct: (a: Act) => void; reload: () => void }) {
  const year = y.year, director = can(me, 'budget.approve');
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
        {y.stage !== 'issued' && y.stage !== 'closed' && <p className="hint">{t('年度预算整体下达前，只有已按课题审核下达的课题开始执行。')}</p>}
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
        <h3>{t('待审批的预算调剂')} <span className="h3sub">{t('全年累计超过课题年度预算 10% 的，由中心负责人审批')}</span></h3>
        {pendShifts.length === 0 ? <Empty>{t('暂无待审批的调剂。')}</Empty> : <ShiftReqTable rows={pendShifts} director={director} setAct={setAct} reload={reload} />}
      </section>
      <CapsPage me={me} start={String(year)} part="approve" />
    </>
  );
}
