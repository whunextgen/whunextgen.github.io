// 预算（/budget-year，改版第三块，12-16）：一个年度的预算走八步，这一页办当前这一步。
// 外框是原生的：工具栏里选年度，旁边是「设置」（截止日、预算科目与学校科目、导入学校系统文件）、「撤回核算」「年度决算」，主操作随当前这一步变：
//   01 批准方案 · 03 评定完成 · 04 核算完成（整年一轮，0640；撤回在旁边）· 05 登记已报学校 · 06 登记学校下达 · 07 公布第 N 季价目（12-16 决定 7：价目只在这里公布）
// 下面是八步条（做完的朱红勾，当前一步朱红圈）和一行「这一步 · 谁办 · 还差」；学校驳回后重新核算的，04 这一行先写「第 N 版核算 · 还差 M 行待重放」（0641）。中心助理只开第 03 步，其余步灰显。
// 各步的正文仍是原来几页的组件（pages/BudgetYear.tsx 的 body，放在 Legacy 容器里），业务逻辑不动。年度按中心年度、按结束那年命名。
import { useEffect, useRef, useState } from 'react';
import { rpc, useViews, type BudgetAccountYear, type CoinQuarter, type Me, type Project, type SchoolApply, type SchoolProject } from '../../api';
import { BudgetYearPage, STEP_NAMES, type BudgetChromeProps } from '../../pages/BudgetYear';
import { schoolApplyAct, schoolRegisterAct } from '../../pages/SchoolIssue';
import { coinQuarterAct, qNo } from '../../token';
import { BUDGET_STEPS, navSees, yearHref } from '../../nav';
import { can, money, num, today } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useToolbar } from '../../app/Toolbar';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { ConfirmDialog } from '../kit';
import { StackTables } from '../stack';
import { BarBtn, PrimaryBtn, RunAct, StepStrip, type FinAct } from './kit';
import { warmStep } from './warm';

export function FinBudget({ me, year, step, query }: { me: Me; year: string; step: string; query: string }) {
  return <BudgetYearPage me={me} year={year} step={step} query={query} Chrome={Chrome} />;
}

// 每步谁办
const WHO: Record<string, string> = { '01': t('财务岗编、中心负责人批准'), '02': t('课题负责人申档'), '03': t('中心负责人评定'), '04': t('财务岗'), '05': t('财务岗'), '06': t('财务岗'), '07': t('财务岗、中心负责人'), '08': t('财务岗、中心负责人') };

function Chrome({ me, y, years, step, at, evalOnly, plan, picks, items, pending, reload, children }: BudgetChromeProps) {
  const mobile = useIsMobile();
  const year = y.year;
  const director = me.role === 'director';
  const issuer = can(me, 'budget.issue');
  const sees = navSees(me, false);
  const { data } = useViews<{ school: SchoolProject[]; sapply: SchoolApply[]; qs: CoinQuarter[]; projects: Project[]; acct: BudgetAccountYear[] }>({
    acct: ['budget_account_year', { year: String(year) }], projects: ['project'], school: ['school_project', { year: String(year) }], sapply: ['school_apply', { year: String(year) }], qs: ['coin_quarter'] }, String(year));
  useEffect(() => warmStep(year, step), [year, step]);   // 这一步的正文分几批取的，一次取齐
  const [act, setAct] = useState<FinAct | null>(null);
  const [closing, setClosing] = useState(false);
  const [err, setErr] = useState('');
  const sel = step === 'settings' ? 0 : Number(step);
  const undecided = picks.filter((k) => !k.decided_tier_id && !k.rejected).length;
  // 04 核算整年一轮（0640）：还差几个课题、几行没放好，四个季度的 API 充值，待核算、已核算几个课题，都以库里的 budget_account_year 为准
  const acct = data?.acct.find((a) => a.year === year);
  const acctNow = useRef(acct);
  acctNow.current = acct;
  const gap = !acct ? '' : acct.lines > 0 ? [t('还差 {0} 个课题、{1} 行没放好', { 0: acct.topics, 1: acct.lines }), ...acct.api].join(t('；'))
    : acct.api.length > 0 ? acct.api.join(t('；')) : '';
  const acctWhy = !acct ? t('正在读取核算情况') : gap || (acct.can_complete ? undefined : acct.done > 0 ? t('各课题已核算完成') : t('没有核定了预算的课题'));
  // 学校驳回或少给后重新核算（0641）：核算按版次记；有待重放的行时写「第 N 版核算 · 还差 M 行待重放」，N 是正在办的这一版
  const held = acct?.held ?? 0, ver = acct?.version ?? 0;
  const verText = !acct ? '' : held > 0 ? ((acct.held_open ?? 0) > 0 ? t('第 {0} 版核算 · 还差 {1} 行待重放', { 0: ver + 1, 1: acct.held_open ?? 0 }) : t('第 {0} 版核算 · 待重放的 {1} 行都已放好', { 0: ver + 1, 1: held }))
    : ver > 0 ? t('第 {0} 版核算', { 0: ver }) : '';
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
    primary = { label: t('批准方案'), act: { title: t('批准 {year} 年度预算方案', { year }), label: t('批准'), fields: [], hint: plan ? t('总预算 {0}，直接确定金额的课题合计 {1}，档次合计 {2}，未分配 {3}。批准后向各课题公布档次，课题即可申请。', { 0: money(plan.total), 1: money(plan.modules), 2: money(plan.tiers), 3: money(num(plan.total) - num(plan.modules) - num(plan.tiers)) }) : t('批准后向各课题公布档次，课题即可申请。'),
      run: () => rpc('publish_budget_plan', { year, on: true }) } };
  } else if (step === '03' && director && y.stage === 'declare' && picks.length > 0) {
    primary = { label: t('评定完成'), why: undecided > 0 ? t('还有 {0} 个课题的评定结果没录入', { 0: undecided }) : undefined,
      act: { title: t('{year} 年度评定完成，转入核算', { year }), label: t('确认'), fields: [], hint: t('{length} 个课题的评定结果已全部录入。确认后：定档的课题档次金额成为年度上限，已提交的明细成为核定的预算行；立项通过的课题正式成立，立项未通过的不成立；延续未通过的课题保留，本年度没有预算；财务岗随后在第 04 步逐个课题核算到经费卡。尚未提交的预算不带入。', { length: picks.length }), run: () => rpc('settle_tiers', { year }) } };
  } else if (!evalOnly && step === '04' && issuer && later) {
    primary = { label: t('核算完成'), why: acctWhy,
      act: { title: t('{year} 年度核算完成', { year }), label: t('核算完成'), fields: [{ name: 'n', label: t('说明'), required: false }],
        hint: held > 0 && !(acct?.todo) ? t('第 {0} 版核算：学校驳回或少给后待重放的 {1} 行都已放好（{2}）。确认后记为第 {0} 版，这几行恢复可以提交支出申请，课题负责人收到通知；再到第 05 步重新报学校。', { 0: ver + 1, 1: held, 2: acct?.held_reason ?? '' })
          : t('当年 {0} 个课题的预算行和四个季度的 API 充值都已放好。确认后这 {0} 个课题一起核算完成，课题及其研究单元即可提交支出申请，批不批由财务岗定；课题负责人和成员会收到通知。', { 0: acct?.todo ?? 0 }) + (ver > 0 ? t('记为第 {0} 版核算。', { 0: ver + 1 }) : ''),
        run: (v) => rpc('account_year_complete', { year, note: v.n || null }) } };
  } else if (!evalOnly && step === '05' && issuer && later) {
    primary = { label: t('登记已报学校'), why: toApply.length === 0 ? t('各项目都已报学校，没有变动') : undefined,
      act: toApply.length === 1 ? fromSchool(schoolApplyAct(year, toApply[0], reload)) : pick(t('登记已报学校'), toApply, (r) => fromSchool(schoolApplyAct(year, r, reload))) };
  } else if (!evalOnly && step === '06' && issuer && later) {
    primary = { label: t('登记学校下达'), why: toIssue.length === 0 ? t('各项目都已登记学校下达') : undefined,
      act: toIssue.length === 1 ? fromSchool(schoolRegisterAct(year, toIssue[0], data?.sapply ?? [], reload)) : pick(t('登记学校下达'), toIssue, (r) => fromSchool(schoolRegisterAct(year, r, data?.sapply ?? [], reload))) };
  } else if (!evalOnly && step === '07' && issuer) {
    primary = { label: t('公布第 {0} 季价目', { 0: qNo(curQ?.q_start ?? today()) }), act: { ...coinQuarterAct(curQ) } };
  }

  // 工具栏只在名字、灰显原因变了时重画，点按钮时取最新的这一份（否则选课题、选项目的列表停在数据刚到之前那一刻）
  const primaryNow = useRef(primary);
  primaryNow.current = primary;

  // 工具栏里年度旁边的按钮：设置（截止日、科目、导入学校系统文件都在那一页）、撤回核算、年度决算
  const more: { label: string; onClick: () => void; disabled?: boolean; why?: string }[] = evalOnly ? [] : [
    ...(sees.seesDesk ? [step === 'settings' ? { label: t('回到八步'), onClick: () => go(yearHref(year)) } : { label: t('设置'), onClick: () => go(yearHref(year, 'settings')) }] : []),
    ...(issuer && step === '04' && y.stage === 'fixed' && (acct?.done ?? 0) > 0 ? [{ label: t('撤回核算'), why: acct?.can_reopen ? undefined : t('已有支出，不能撤回'), disabled: !acct?.can_reopen,
      onClick: () => setAct({ title: t('撤回 {year} 年度的核算', { year }), label: t('撤回核算'), danger: true, fields: [],
        hint: t('{0} 个课题一起撤回核算，回到待核算，改好后再点「核算完成」。只能在当年还没有任何支出或在办的申请时撤回；撤回后各课题暂不能提交支出申请，课题负责人和成员会收到通知。', { 0: acctNow.current?.done ?? 0 }),
        run: () => rpc('account_year_reopen', { year }) }) }] : []),
    ...(director && y.stage === 'issued' ? [{ label: t('年度决算'), onClick: () => { setErr(''); setClosing(true); } }] : []),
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
    group: yearPick || (!mobile && more.length) ? <>{yearPick}{!mobile && more.map((m) => <BarBtn key={m.label} onClick={m.onClick} disabled={m.disabled} title={m.why}>{m.label}</BarBtn>)}</> : undefined,
    primary: primary ? <PrimaryBtn disabled={!!primary.why || !primary.act} title={primary.why} onClick={() => { const p = primaryNow.current; if (p?.act && !p.why) setAct(p.act); }}>{primary.label}</PrimaryBtn> : undefined,
  }, [year, step, primary?.label, primary?.why, more.length, more.map((m) => m.label).join(), years.length, evalOnly, mobile]);

  // 这一步 · 谁办 · 还差
  const it = sel ? items[sel - 1] : null;
  const need = !sel ? t('截止日、预算科目和对应的学校科目，以及学校系统导出文件的导入')
    : step === '03' && y.stage === 'declare' ? (undecided > 0 ? t('还差 {0} 个课题的评定结果', { 0: undecided }) : t('评定结果已全部录入'))
    : step === '04' && later && acct ? [verText, gap || (acct.can_complete ? t('全部放好，可以核算完成') : acct.done > 0 ? t('{0} 个课题已核算完成', { 0: acct.done }) : it?.v)].filter(Boolean).join(' · ')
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
      {evalOnly ? <p className="mb-3 text-sub text-muted-foreground">{t('第 03 步 · 评定：各课题的档次由中心负责人评定，这里只看结果。其余几步由财务岗和中心负责人办理。')}</p>
        : <StepStrip steps={steps} label={t('{year} 年度预算八步', { year })} className="mb-3" />}
      <p className="mb-4 px-1 text-sub">
        <b className="font-semibold">{sel ? t('第 {0} 步 · {1}', { 0: step, 1: stepName }) : t('设置')}</b>
        <span className="text-muted-foreground">{sel ? ` · ${WHO[step]}` : ''}{need ? ` · ${need}` : ''}</span>
      </p>
      {mobile && more.length > 0 && <div className="mb-4 flex flex-wrap gap-2">{more.map((m) => <Button key={m.label} variant="secondary" size="sm" className="rounded-full" onClick={m.onClick} disabled={m.disabled} title={m.why}>{m.label}</Button>)}</div>}
      <div className="zz-budget"><Legacy className="in-tab"><StackTables>{children}</StackTables></Legacy></div>
      <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
      <ConfirmDialog open={closing} title={t('结束 {year} 年度的预算？', { year })} action={t('办理年度决算')} error={err}
        body={t('决算后本年度未用的预算不结转，不可撤回。年度结束、支出申请都审批完毕后才能办理。')}
        onConfirm={async () => { try { await rpc('advance_budget_year', { year, action: 'final', amount: null, on_date: null }); setClosing(false); reload(); } catch (e) { setErr((e as Error).message); } }}
        onClose={() => setClosing(false)} />
    </div>
  );
}
