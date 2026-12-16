// 预算（/budget-year，改版第三块，12-16）：一个年度的预算走八步，这一页办当前这一步。
// 外框是原生的：工具栏里选年度、「…」（截止日、预算科目与学校科目、导入学校系统文件、年度决算），主操作随当前这一步变：
//   01 批准方案 · 03 评定完成 · 04 核算完成（选一个已放完的课题）· 05 登记已报学校 · 06 登记学校下达 · 07 公布第 N 季价目（12-16 决定 7：价目只在这里公布）
// 下面是八步条（做完的朱红勾，当前一步朱红圈）和一行「这一步 · 谁办 · 还差」。中心助理只开第 03 步，其余步灰显。
// 各步的正文仍是原来几页的组件（pages/BudgetYear.tsx 的 body，放在 Legacy 容器里），业务逻辑不动。年度按中心年度、按结束那年命名。
import { useState } from 'react';
import { rpc, useViews, type CoinQuarter, type Me, type Project, type SchoolApply, type SchoolProject } from '../../api';
import { BudgetYearPage, STEP_NAMES, type BudgetChromeProps } from '../../pages/BudgetYear';
import { schoolApplyAct, schoolRegisterAct } from '../../pages/SchoolIssue';
import { coinQuarterAct, qNo } from '../../token';
import { BUDGET_STEPS, navSees, yearHref } from '../../nav';
import { can, money, num, today } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useToolbar } from '../../app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { ConfirmDialog } from '../kit';
import { MoreMenu, PrimaryBtn, RunAct, StepStrip, type FinAct } from './kit';

export function FinBudget({ me, year, step, query }: { me: Me; year: string; step: string; query: string }) {
  return <BudgetYearPage me={me} year={year} step={step} query={query} Chrome={Chrome} />;
}

// 每步谁办
const WHO: Record<string, string> = { '01': t('财务岗编、中心负责人批准'), '02': t('课题负责人申档'), '03': t('联席会议评定、中心负责人确认'), '04': t('财务岗'), '05': t('财务岗'), '06': t('财务岗'), '07': t('财务岗、中心负责人'), '08': t('财务岗、中心负责人') };

function Chrome({ me, y, years, step, at, evalOnly, plan, picks, issues, items, pending, reload, children }: BudgetChromeProps) {
  const mobile = useIsMobile();
  const year = y.year;
  const director = me.role === 'director';
  const issuer = can(me, 'budget.issue');
  const sees = navSees(me, false);
  const { data } = useViews<{ school: SchoolProject[]; sapply: SchoolApply[]; qs: CoinQuarter[]; projects: Project[] }>({
    projects: ['project'], school: ['school_project', { year: String(year) }], sapply: ['school_apply', { year: String(year) }], qs: ['coin_quarter'] }, String(year));
  const [act, setAct] = useState<FinAct | null>(null);
  const [closing, setClosing] = useState(false);
  const [err, setErr] = useState('');
  const sel = step === 'settings' ? 0 : Number(step);
  const undecided = picks.filter((k) => !k.decided_tier_id && !k.rejected).length;
  const ready = issues.filter((x) => num(x.fixed) > 0 && num(x.allocated) >= num(x.fixed) - num(x.coin_fixed) && !x.issued_at);
  const school = (data?.school ?? []).filter((r) => r.year === year);
  const toApply = school.filter((r) => num(r.placed) > 0 && (!r.applied_on || r.changed));
  const toIssue = school.filter((r) => num(r.placed) > 0 && !r.issue_id);
  const later = y.stage === 'fixed' || y.stage === 'issued';
  const curQ = data?.qs.find((q) => q.current);
  const fromSchool = (a: { title: string; hint?: string; submitLabel?: string; fields: FinAct['fields']; danger?: boolean; run: FinAct['run'] }): FinAct => ({ ...a, label: a.submitLabel ?? t('确定') });
  const pick = (title: string, rows: SchoolProject[], next: (r: SchoolProject) => FinAct): FinAct => ({
    title, label: t('下一步'), fields: [{ name: 'p', label: t('项目'), options: rows.map((r): [string, string] => [r.fund_project_id, `${r.fund_project_name} · ${money(r.placed)}`]) }],
    run: async (v) => { const r = rows.find((x) => x.fund_project_id === v.p); if (r) setTimeout(() => setAct(next(r)), 0); } });

  // 这一步的主操作；条件不够的灰显，鼠标停上去说还差什么
  let primary: { label: string; act?: FinAct; why?: string } | null = null;
  if (!evalOnly && step === '01' && director && y.stage === 'declare' && !plan?.published) {
    primary = { label: t('批准方案'), act: { title: t('批准 {year} 年度预算方案', { year }), label: t('批准'), fields: [], hint: t('批准后向各课题公布档次，课题即可申请。'), run: () => rpc('publish_budget_plan', { year, on: true }) } };
  } else if (step === '03' && director && y.stage === 'declare' && picks.length > 0) {
    primary = { label: t('评定完成'), why: undecided > 0 ? t('还有 {0} 个课题的评定结果没录入', { 0: undecided }) : undefined,
      act: { title: t('{year} 年度评定完成，转入核算', { year }), label: t('确认'), fields: [], hint: t('{0} 个课题的评定结果已全部录入。确认后定档的课题档次金额成为年度上限，已提交的明细成为核定的预算行。', { 0: picks.length }), run: () => rpc('settle_tiers', { year }) } };
  } else if (!evalOnly && step === '04' && issuer && later) {
    primary = { label: t('核算完成'), why: ready.length === 0 ? t('没有已放完、待核算完成的课题') : undefined,
      act: { title: t('核算完成'), label: t('核算完成'), hint: t('只列出预算行已全部放到项目·科目上的课题。核算完成后课题即可提支出申请。'),
        fields: [{ name: 'p', label: t('课题'), options: ready.map((x): [string, string] => [x.project_id, `${data?.projects.find((p) => p.id === x.project_id)?.name ?? x.project_id} · ${money(x.fixed)}`]) }, { name: 'n', label: t('说明（选填）'), required: false }],
        run: (v) => rpc('issue_topic', { year, project: v.p, note: v.n || null }) } };
  } else if (!evalOnly && step === '05' && issuer && later) {
    primary = { label: t('登记已报学校'), why: toApply.length === 0 ? t('各项目都已报学校，没有变动') : undefined,
      act: toApply.length === 1 ? fromSchool(schoolApplyAct(year, toApply[0], reload)) : pick(t('登记已报学校'), toApply, (r) => fromSchool(schoolApplyAct(year, r, reload))) };
  } else if (!evalOnly && step === '06' && issuer && later) {
    primary = { label: t('登记学校下达'), why: toIssue.length === 0 ? t('各项目都已登记学校下达') : undefined,
      act: toIssue.length === 1 ? fromSchool(schoolRegisterAct(year, toIssue[0], data?.sapply ?? [], reload)) : pick(t('登记学校下达'), toIssue, (r) => fromSchool(schoolRegisterAct(year, r, data?.sapply ?? [], reload))) };
  } else if (!evalOnly && step === '07' && issuer) {
    primary = { label: t('公布第 {0} 季价目', { 0: qNo(curQ?.q_start ?? today()) }), act: { ...coinQuarterAct(curQ) } };
  }

  // 「…」：设置的三项和年度决算
  const more = evalOnly ? [] : [
    ...(sees.seesDesk ? [
      { label: t('截止日'), group: t('设置'), onClick: () => go(yearHref(year, 'settings')) },
      { label: t('预算科目与学校科目'), group: t('设置'), onClick: () => go(yearHref(year, 'settings')) },
      { label: t('导入学校系统文件'), group: t('设置'), onClick: () => go(yearHref(year, 'settings')) },
    ] : []),
    ...(director && y.stage === 'issued' ? [{ label: t('年度决算…'), group: t('年度'), onClick: () => { setErr(''); setClosing(true); } }] : []),
  ];
  const yearPick = years.length > 1 && (
    <select aria-label={t('年度')} value={year} onChange={(e) => go(yearHref(e.target.value, step === 'settings' ? 'settings' : evalOnly ? '03' : ''))}
      className="h-7 rounded-full bg-transparent px-2 text-sub font-medium outline-none hover:bg-[var(--zz-fill)]">
      {years.map((n) => <option key={n.year} value={n.year}>{t('{0} 年度', { 0: n.year })}</option>)}
    </select>
  );
  const stepName = sel ? STEP_NAMES[step] : t('设置');
  useToolbar({
    status: sel ? t('{year} 年度 · 第 {0} 步 {1}', { year, 0: step, 1: stepName }) : t('{year} 年度 · 设置', { year }),
    group: yearPick || more.length ? <>{yearPick}{more.length > 0 && <MoreMenu items={more} />}</> : undefined,
    primary: primary ? <PrimaryBtn disabled={!!primary.why || !primary.act} title={primary.why} onClick={() => primary?.act && setAct(primary.act)}>{primary.label}</PrimaryBtn> : undefined,
  }, [year, step, primary?.label, primary?.why, more.length, years.length, evalOnly]);

  // 这一步 · 谁办 · 还差
  const it = sel ? items[sel - 1] : null;
  const need = !sel ? t('截止日、预算科目和对应的学校科目，以及学校系统导出文件的导入')
    : step === '03' && y.stage === 'declare' ? (undecided > 0 ? t('还差 {0} 个课题的评定结果', { 0: undecided }) : t('评定结果已全部录入'))
    : step === '04' && later ? (ready.length ? t('{0} 个课题已放完，待核算完成', { 0: ready.length }) : it?.v)
    : step === '05' && later ? (toApply.length ? t('还差 {0} 个项目报学校', { 0: toApply.length }) : t('各项目都已报学校'))
    : step === '06' && later ? (toIssue.length ? t('还差 {0} 个项目登记学校下达', { 0: toIssue.length }) : t('各项目都已登记学校下达'))
    : step === '07' && pending > 0 ? t('{0} 条调剂、提高上限待批', { 0: pending })
    : [it?.v, it?.f].filter((x) => x && x !== '—').join(' · ');
  const steps = BUDGET_STEPS.map((k, i) => ({
    no: k, name: STEP_NAMES[k], href: yearHref(year, k), selected: sel === i + 1, disabled: evalOnly && k !== '03',
    state: (y.stage === 'closed' || i + 1 < at ? 'done' : i + 1 === at ? 'now' : 'todo') as 'done' | 'now' | 'todo',
    sub: mobile ? undefined : items[i].v !== '—' ? items[i].v : undefined,
  }));
  return (
    <div className="pt-3 pb-6">
      {!mobile && <h1 className="sr-only">{t('{year} 年度预算', { year })}</h1>}
      {evalOnly ? <p className="mb-3 text-sub text-muted-foreground">{t('第 03 步 · 评定：联席会议对各课题档次的评定结果在这里录入。其余几步由财务岗和中心负责人办理。')}</p>
        : <StepStrip steps={steps} label={t('{year} 年度预算八步', { year })} className="mb-3" />}
      <p className="mb-4 px-1 text-sub">
        <b className="font-semibold">{sel ? t('第 {0} 步 · {1}', { 0: step, 1: stepName }) : t('设置')}</b>
        <span className="text-muted-foreground">{sel ? ` · ${WHO[step]}` : ''}{need ? ` · ${need}` : ''}</span>
      </p>
      <Legacy className="in-tab">{children}</Legacy>
      <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
      <ConfirmDialog open={closing} title={t('结束 {year} 年度的预算？', { year })} action={t('办理年度决算')} error={err}
        body={t('决算后本年度未用的预算不结转，不可撤回。年度结束、支出申请都审批完毕后才能办理。')}
        onConfirm={async () => { try { await rpc('advance_budget_year', { year, action: 'final', amount: null, on_date: null }); setClosing(false); reload(); } catch (e) { setErr((e as Error).message); } }}
        onClose={() => setClosing(false)} />
    </div>
  );
}
