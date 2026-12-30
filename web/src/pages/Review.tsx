import { useState, type ReactNode } from 'react';
import { rpc, useViews, type BudgetAlloc, type BudgetCategory, type BudgetReview, type BudgetRevision, type BudgetShift, type BudgetYear, type LineExec, type Me, type Project, type YearCheck } from '../api';
import { Legacy } from '@/components/legacy';
import { budgetYearEnd, can, day, lineQM, lineQNow, money, num, pct, today, type Field } from '../base';
import { NextIcon } from '../native/icons';
import { ActHost, Button, Empty, Loading, SectionHead, Stats, Status, Table } from '../native/kit';
import { t, tn } from '../i18n';
import { topicHref } from '../nav';
import { LineChange, type ChangeOpen, type FixedChangeRow } from './LineChange';

export interface Act { title: string; hint?: string; fields: Field[]; submitLabel?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
const Sub = ({ children }: { children: ReactNode }) => <span className="mt-1 block text-small font-normal text-muted-foreground">{children}</span>;
const Row = ({ children }: { children: ReactNode }) => <span className="flex flex-wrap items-center gap-2 md:ml-auto md:w-max md:max-w-44 md:justify-end">{children}</span>;
const Say = ({ children }: { children: ReactNode }) => <p className="mb-3 px-1 text-sub text-muted-foreground">{children}</p>;
const Day = ({ v }: { v: string | null | undefined }) => <span className="whitespace-nowrap">{day(v ?? null)}</span>;
const LINK = 'hover:text-brand hover:underline';
const Q = ['q1', 'q2', 'q3', 'q4'] as const, A = ['a1', 'a2', 'a3', 'a4'] as const;

// 待审批的预算调剂（全年累计超过课题年度预算一定比例的由中心负责人审批，比例见规则参数 shift_free_ratio）：本页和年度预算第 07 步执行共用
export function ShiftReqTable({ rows, director, setAct, reload }: { rows: BudgetShift[]; director: boolean; setAct: (a: Act) => void; reload: () => void }) {
  return <Table stack label={t('待审批的预算调剂')} align={['l', 'l', 'l', 'l', 'r', 'l', 'r']} head={[t('课题'), t('提交日期'), t('调出'), t('调入'), t('金额'), t('原因'), '']}
    rows={rows.map((s) => [s.project_name, <><Day v={s.created_at} /><Sub>{s.requester_name ?? ''}</Sub></>, s.from_purpose, s.to_purpose, money(s.amount), s.note,
      director ? <Row>
        <Button size="sm" onClick={() => setAct({ title: t('同意调剂：{project_name}', { project_name: s.project_name }), submitLabel: t('同意'), hint: t('从「{from_purpose}」调剂 {0} 至「{to_purpose}」。原因：{note}。同意后两条预算行的核定数即时调整。', { from_purpose: s.from_purpose, 0: money(s.amount), to_purpose: s.to_purpose, note: s.note }),
              fields: [{ name: 'note', label: t('批示（选填）'), required: false }], run: (v) => rpc('decide_budget_shift', { id: s.id, ok: true, note: v.note || null }).then(reload) })}>{t('同意')}</Button>
        <Button size="sm" kind="danger" onClick={() => setAct({ title: t('不同意调剂：{project_name}', { project_name: s.project_name }), submitLabel: t('不同意'), danger: true, hint: t('从「{from_purpose}」调剂 {0} 至「{to_purpose}」。原因：{note}', { from_purpose: s.from_purpose, 0: money(s.amount), to_purpose: s.to_purpose, note: s.note }),
              fields: [{ name: 'note', label: t('原因') }], run: (v) => rpc('decide_budget_shift', { id: s.id, ok: false, note: v.note }).then(reload) })}>{t('不同意')}</Button></Row>
        : <Status tone="wait">{t('待中心负责人审批')}</Status>])} />;
}

// 07 复盘与决算：每三个月按课题对一次计划和实际，复盘时可以调整核定数；年末做年度决算，未用的预算不结转。
// embed：嵌在「财务 › 年度预算」第 08 步复盘里，不出页头和年度切换；待审批的调剂在第 07 步执行办，这里不再列。
// only：课题页「预算」一栏（第二轮整理第 3 步）只出这个课题的复盘一行和各预算行（展开），课题负责人在这里提交预算期预算、申请调整核定数；按钮和权限与原来一样。
// 核定数调整申请、加一行（LineChange.tsx）：办理中的在预算行上标出，申请人或课题负责人可以撤回

export function Review({ me, start, only }: { me: Me; start: string; embed?: boolean; only?: string }) {
  const staff = can(me, 'budget.review'), director = can(me, 'budget.approve'), seesCards = can(me, 'read.finance');
  const { data, error, reload } = useViews<{ years: BudgetYear[]; projects: Project[]; cats: BudgetCategory[]; exec: LineExec[]; allocs: BudgetAlloc[]; revisions: BudgetRevision[]; reviews: BudgetReview[]; shifts: BudgetShift[]; checks: YearCheck[]; changes: FixedChangeRow[]; copen: ChangeOpen[] }>({
    years: ['budget_year'], projects: ['project'], cats: ['budget_category'], exec: ['line_exec'], allocs: ['budget_alloc'], revisions: ['budget_revision'], reviews: ['budget_review'], shifts: ['budget_shift'], checks: ['year_check'], changes: ['fixed_change'], copen: ['budget_change_open'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const [open, setOpen] = useState(only ?? '');
  if (!data) return <Loading error={error} />;
  const years = data.years.filter((x) => x.stage === 'issued' || x.stage === 'closed').sort((a, b) => b.year - a.year);
  if (only && !years.some((x) => x.year === Number(start))) return null;
  if (years.length === 0) return <Empty>{t('尚未下达年度预算。预算下达后，在此按课题查看执行情况，每三个月复盘一次，年末办理年度决算。')}</Empty>;
  const y = years.find((x) => x.year === Number(start)) ?? years[0];
  const year = y.year, now = today();
  // 预算期即预算行的季度：2027 年度起按中心季度（第 1 期 11–1 月 … 第 4 期 8–10 月），年度从上一年 11 月 1 日起
  const quarter = lineQNow(year, now), QN = lineQM(year);
  const cat = new Map(data.cats.map((c) => [c.id, c.name]));
  const lines = data.exec.filter((l) => l.year === year);
  const sum = (rows: LineExec[], k: 'fixed' | 'used' | 'actual' | 'pending' | 'allocated') => rows.reduce((s, l) => s + num(l[k]), 0);
  // 分期计划是申报时填的；核定数和申报数不一样时，按各期原来的比例摊到核定数上
  const qp = (l: LineExec, i: number) => { const d = Q.reduce((tv, k) => tv + num(l[k]), 0); return d > 0 ? Math.round(num(l.fixed) * num(l[Q[i]]) / d * 100) / 100 : num(l.fixed) / 4; };
  const plan = (rows: LineExec[], upto: number) => rows.reduce((s, l) => s + Q.slice(0, upto).reduce((tv, _, i) => tv + qp(l, i), 0), 0);
  const projects = data.projects.filter((p) => !only || p.id === only || p.parent_id === only).map((p) => ({ p, rows: lines.filter((l) => l.project_id === p.id) })).filter((x) => x.rows.length > 0)
    .sort((a, b) => Number(a.p.kind === 'public') - Number(b.p.kind === 'public') || a.p.code.localeCompare(b.p.code));
  const reviewOf = (pid: string, q: number) => data.reviews.find((r) => r.year === year && r.project_id === pid && r.quarter === q);
  const fixed = sum(lines, 'fixed'), used = sum(lines, 'used'), actual = sum(lines, 'actual'), pending = sum(lines, 'pending');
  const editable = y.stage === 'issued';

  const reviewAct = (p: Project, rows: LineExec[]): Act => { const q = Math.max(quarter, 1); const old = reviewOf(p.id, q); return {
    title: t('复盘：{name}', { name: p.name }), submitLabel: t('保存'),
    hint: t('截至本期末计划累计 {0}，已入账 {1}，在途 {2}。请写明偏差原因及下一期措施；需调整核定数的，另在预算行上调整。', { 0: money(plan(rows, q)), 1: money(sum(rows, 'actual')), 2: money(sum(rows, 'used') - sum(rows, 'actual')) }),
    fields: [{ name: 'quarter', label: t('预算期'), options: QN.map((n, i): [string, string] => [String(i + 1), t('第 {0} 期（{n}）', { 0: i + 1, n })]), value: String(q) }, { name: 'note', label: t('复盘结论'), value: old?.note ?? '' }],
    run: (v) => rpc('review_project', { year, quarter: Number(v.quarter), project_id: p.id, note: v.note }).then(reload) }; };
  // 课题负责人：预算期预算与复盘、追加或调减核定数，都由中心负责人决定
  const periodAct = (p: Project): Act => { const q = Math.max(quarter, 1); return {
    title: t('提交预算期预算：{name}', { name: p.name }), submitLabel: t('提交'),
    hint: t('每个预算期提交一次本期预算，并附上一期复盘。提交后由中心负责人决定，同意的记为这一期的复盘结论。决定前可以修改。'),
    fields: [{ name: 'quarter', label: t('预算期'), options: QN.map((n, i): [string, string] => [String(i + 1), t('第 {0} 期（{n}）', { 0: i + 1, n })]), value: String(q) },
      { name: 'review', label: t('上一期复盘：计划和实际的偏差、原因和措施'), type: 'area' }, { name: 'plan', label: t('本期预算：本期要做的事和要用的钱'), type: 'area' }],
    run: (v) => rpc('submit_period_report', { year, quarter: Number(v.quarter), project: p.id, review: v.review, plan: v.plan }).then(reload) }; };
  const checked = data.checks.filter((k) => k.year === year && k.actual != null), off = checked.filter((k) => num(k.diff) !== 0);

  const change = (topic: Project, line?: LineExec) => <Legacy><LineChange topic={topic} year={year} line={line} cats={data.cats} changes={data.changes} open={data.copen} setAct={setAct} reload={reload} /></Legacy>;

  return (
    <>
      {projects.length === 0 ? (only ? null : <Empty>{tn('本人名下暂无 {year} 年度有预算的课题。课题的执行和复盘情况仅课题负责人、财务岗和中心负责人可查看。', { year })}</Empty>) : (
        <>
          {!only && <Stats items={[
            { label: staff ? t('核定数合计') : t('本人课题核定数'), value: money(fixed), sub: t('{length} 个课题，{0} 行', { length: projects.length, 0: lines.length }) },
            { label: t('已用（含在途）'), value: money(used), sub: t('占核定数 {0}{1}', { 0: pct(used, fixed), 1: pending > 0 ? t(' · 待审批 {0}', { 0: money(pending) }) : '' }) },
            { label: t('已入账'), value: money(actual), sub: t('执行率 {0}', { 0: pct(actual, fixed) }) },
            { label: y.stage === 'closed' ? t('未用（不结转）') : t('未使用'), value: money(fixed - used), sub: y.stage === 'closed' ? t('年度决算时作废') : t('年末未用完部分不结转') }]} />}

          <section>
            <SectionHead>{only ? t('复盘') : t('按课题复盘')}</SectionHead>
            <Say>{only ? t('每三个月核对一次：截至本期末的计划支出与学校实际入账，入账不足计划 70% 的标为落后。课题负责人每个预算期提交一次本期预算，并附上一期复盘；追加或调减某一行的核定数，在下面该行点「申请调整」。两项都由中心负责人决定。') : t('每三个月核对一次：截至本期末的计划支出与学校实际入账。各期计划按申报时的分期比例分摊至核定数。入账不足计划 70% 的标为落后。复盘结论由财务岗和中心负责人记录，课题负责人可查看。预算行之间的调剂在课题页「预算」一栏办理，点击课题名称进入。')}</Say>
            <Table stack label={only ? t('复盘') : t('按课题复盘')} align={['l', 'r', 'r', 'l', 'l', 'r']} head={[t('课题'), t('核定数'), t('已入账'), t('进度'), t('本期复盘'), '']}
              rows={projects.map(({ p, rows }) => { const pl = plan(rows, Math.max(quarter, 1)), ac = sum(rows, 'actual'), rv = reviewOf(p.id, Math.max(quarter, 1)); return [
                <><a className={LINK} href={topicHref(p.id, 'budget', year)}>{p.name}</a><Sub>{p.code}{p.owner_name ? ` · ${p.owner_name}` : ''}</Sub></>,
                money(sum(rows, 'fixed')), <>{money(ac)}<Sub>{t('在途')} {money(sum(rows, 'used') - ac)}</Sub></>,
                quarter === 0 || pl === 0 ? '—' : <>{ac < pl * 0.7 ? <Status tone="alert">{t('落后，差额')} {money(pl - ac)}</Status> : <Status tone="done">{t('正常')}</Status>}<Sub>{tn('截至第 {quarter} 期末计划', { quarter })} {money(pl)}</Sub></>,
                rv ? <><Status tone="done">{t('已复盘')}</Status><Sub>{rv.reviewed_by_name ?? ''} {day(rv.reviewed_at)}</Sub></> : quarter === 0 ? '—' : <Status tone="wait">{t('尚未复盘')}</Status>,
                <Row><Button size="sm" aria-pressed={open === p.id} onClick={() => setOpen(open === p.id ? '' : p.id)}>{t('明细')}</Button>
                  {staff && editable && quarter > 0 && <Button size="sm" onClick={() => setAct(reviewAct(p, rows))}>{rv ? t('修改复盘') : t('填写复盘')}</Button>}
                  {editable && p.kind !== 'public' && p.owner_id === me.id && <Button size="sm" onClick={() => setAct(periodAct(p))}>{t('提交预算期预算')}</Button>}</Row>]; })} />
          </section>

          {projects.filter(({ p }) => p.id === open).map(({ p, rows }) => {
            const revs = data.revisions.filter((r) => r.year === year && r.project_id === p.id).sort((a, b) => b.revised_at.localeCompare(a.revised_at));
            const notes = data.reviews.filter((r) => r.year === year && r.project_id === p.id).sort((a, b) => a.quarter - b.quarter);
            const shifts = data.shifts.filter((s) => s.year === year && s.project_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
            return (
              <section key={p.id}>
                <SectionHead actions={p.kind !== 'public' && p.owner_id === me.id && change(p)}>{p.name}{t('：各预算行执行情况')}</SectionHead>
                <Table stack label={t('各预算行执行情况')} align={['l', 'r', 'r', 'r', 'r', 'r', 'r', ...(seesCards ? ['l'] : []) as 'l'[], 'r']}
                  head={[t('预算行'), ...QN.map((n) => <>{n}<Sub>{t('计划 / 入账')}</Sub></>), t('核定数'), t('剩余'), ...(seesCards ? [t('经费卡')] : []), '']}
                  rows={rows.map((l) => { const left = num(l.fixed) - num(l.used), al = data.allocs.filter((a) => a.line_id === l.id); return [
                    <>{l.purpose}<Sub>{cat.get(l.category_id) ?? '—'}</Sub></>,
                    ...Q.map((k, i) => <>{qp(l, i) > 0 ? money(qp(l, i)) : '—'}<Sub>{num(l[A[i]]) > 0 ? money(l[A[i]]) : '—'}</Sub></>),
                    <>{money(l.fixed)}{num(l.fixed) > num(l.allocated) && <span className="mt-1 block text-small text-bad">{money(num(l.fixed) - num(l.allocated))} {t('待下达')}</span>}</>,
                    <><span className={left < 0 ? 'text-bad' : undefined}>{money(left)}</span><Sub>{t('已用')} {money(l.used)}</Sub></>,
                    ...(seesCards ? [al.length === 0 ? '—' : al.map((a) => <span className="block not-first:mt-2" key={a.id}>{a.card_name ?? `${a.fund_project_name} · ${a.subject_name}`}<Sub>{money(a.amount)}{t('，已用')} {money(a.used)}</Sub></span>)] : []),
                    p.kind !== 'public' && (p.owner_id === me.id || data.changes.some((c) => c.line_id === l.id && c.status === 'pending')) && change(p, l)]; })} />
                <SectionHead>{t('复盘记录')}</SectionHead>
                {notes.length === 0 ? <Empty>{t('暂无复盘记录。')}</Empty> : <Table stack label={t('复盘记录')} head={[t('预算期'), t('结论'), t('记录人'), t('日期')]}
                  rows={notes.map((r) => [<>{tn('第 {quarter} 期', { quarter: r.quarter })}<Sub>{QN[r.quarter - 1]}</Sub></>, r.note, r.reviewed_by_name ?? '—', <Day v={r.reviewed_at} />])} />}
                {shifts.length > 0 && !only && <>
                  <SectionHead>{t('预算调剂记录')}</SectionHead>
                  <Table stack label={t('预算调剂记录')} align={['l', 'l', 'l', 'r']} head={[t('日期'), t('调出'), t('调入'), t('金额'), t('原因'), t('状态')]}
                    rows={shifts.map((s) => [<><Day v={s.created_at} /><Sub>{s.requester_name ?? ''}</Sub></>, s.from_purpose, s.to_purpose, money(s.amount), <>{s.note}{s.decide_note && <Sub>{t('批示：')}{s.decide_note}</Sub>}</>,
                      s.status === 'pending' ? <Status tone="wait">{t('待中心负责人审批')}</Status> : s.status === 'rejected' ? <Status tone="off">{t('未同意')}</Status> : <Status tone="done">{s.decided_by_name ? t('{decided_by_name} 已同意', { decided_by_name: s.decided_by_name }) : t('已生效')}</Status>])} /></>}
                {revs.length > 0 && <>
                  <SectionHead>{t('核定数调整记录')}</SectionHead>
                  <Table stack label={t('核定数调整记录')} align={['l', 'l', 'r', 'r']} head={[t('日期'), t('预算行'), t('原核定数'), t('新核定数'), t('原因'), t('调整人')]}
                    rows={revs.map((r) => [<Day v={r.revised_at} />, r.purpose, money(r.old_amount), <b className="font-semibold">{money(r.new_amount)}</b>, r.note, r.revised_by_name ?? '—'])} /></>}
              </section>
            ); })}

          {!only && <section>
            <SectionHead>{t('年度决算')}</SectionHead>
            <Say>{y.stage === 'closed' ? t('{year} 年度已于 {0} 决算。决算数仅以学校正式入账为准；未用完的预算作废，不结转至下一年度。', { year, 0: day(y.closed_at) })
              : t('年度结束且全部支出申请审批完毕后，由中心负责人办理年度决算。决算后 {year} 年度预算不可再支出，未用完部分不结转；年末尚未入账的在途支出照常在经费卡上办结。', { year })}</Say>
            <Table stack label={t('年度决算')} align={['l', 'r', 'r', 'r', 'r', 'r']} head={[t('课题'), t('核定数'), t('决算数（已入账）'), t('在途'), t('未用'), t('执行率')]}
              rows={projects.map(({ p, rows }) => { const f = sum(rows, 'fixed'), a = sum(rows, 'actual'), u = sum(rows, 'used'); return [p.name, money(f), money(a), money(u - a), money(f - u), pct(a, f)]; })}
              foot={[t('合计'), money(fixed), money(actual), money(used - actual), money(fixed - used), pct(actual, fixed)]} />
            {editable && staff && <div className="mt-3 px-1 text-sub text-muted-foreground">
              {now <= budgetYearEnd(year) ? t('{year} 年度到 {0} 结束，结束后方可办理年度决算。', { year, 0: budgetYearEnd(year) })
                : pending > 0 ? tn('尚有 {0} 的支出申请未审批，审批完毕后方可决算。', { 0: money(pending) })
                : director ? <Button kind="danger" onClick={() => setAct({ title: t('{year} 年度决算', { year }), danger: true, submitLabel: t('确认决算'), fields: [],
                    hint: t('核定 {0}，已入账 {1}，在途 {2}，未用 {3} 不结转。决算后不可撤回。', { 0: money(fixed), 1: money(actual), 2: money(used - actual), 3: money(fixed - used) }),
                    run: () => rpc('advance_budget_year', { year, action: 'final', amount: null, on_date: null }).then(reload) })}>{t('办理年度决算')}</Button>
                : t('已具备决算条件，请中心负责人确认。')}
            </div>}
          </section>}

          {!only && can(me, 'read.resource') && (
            <section>
              <SectionHead note={checked.length === 0 ? t('尚未盘点') : t('已盘 {length} 项，{0} 项不一致', { length: checked.length, 0: off.length })} actions={<Button kind="link" className="no-underline" href="#/resource/stock">{t('资源 › 盘点')}<NextIcon aria-hidden /></Button>}>{t('年末盘点差异')}</SectionHead>
              <Say>{t('年末对接口额度和设备进行实盘，与账面不一致的列示于此，决算前须有说明。盘点在「资源 › 盘点」中登记。')}</Say>
              {checked.length === 0 ? <Empty>{year} {t('年末盘点尚未登记。')}</Empty> : off.length === 0 ? <Empty>{tn('已盘的 {length} 项与账面均一致。', { length: checked.length })}</Empty> : (
                <Table stack label={t('年末盘点差异')} align={['l', 'l', 'r', 'r', 'r']} head={[t('资源'), t('类型'), t('账面'), t('实盘'), t('差异'), t('说明'), t('盘点')]}
                  rows={off.map((k) => [k.resource_name, k.kind === 'api' ? t('接口额度') : t('设备'), `${num(k.book)}${k.unit ? ` ${k.unit}` : ''}`, `${num(k.actual)}${k.unit ? ` ${k.unit}` : ''}`,
                    <span className="text-bad">{num(k.diff) > 0 ? '+' : ''}{num(k.diff)}</span>, k.note ?? <Status tone="wait">{t('尚未填写说明')}</Status>, <>{k.checked_by_name ?? '—'}<Sub>{k.checked_at ? day(k.checked_at) : ''}</Sub></>])} />
              )}
            </section>
          )}
        </>
      )}
      <ActHost act={act} onClose={() => setAct(null)} onDone={() => undefined} />
    </>
  );
}
