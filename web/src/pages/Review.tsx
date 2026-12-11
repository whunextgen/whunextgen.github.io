import { useState } from 'react';
import { rpc, useViews, type BudgetAlloc, type BudgetCategory, type BudgetReview, type BudgetRevision, type BudgetShift, type BudgetYear, type LineExec, type Me, type Project, type YearCheck } from '../api';
import { ActionDialog, Badge, Empty, Loading, budgetYearEnd, can, Tile, day, lineQM, lineQNow, money, num, pct, today, type Field } from '../ui';
import { useShiftRatio, pctText } from '../finparam';
import { t, tn } from '../i18n';
import { topicHref, yearHref } from '../nav';

export interface Act { title: string; hint?: string; fields: Field[]; submitLabel?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
const Q = ['q1', 'q2', 'q3', 'q4'] as const, A = ['a1', 'a2', 'a3', 'a4'] as const;

// 待审批的预算调剂（全年累计超过课题年度预算一定比例的由中心负责人审批，比例见规则参数 shift_free_ratio）：本页和年度预算第 07 步执行共用
export function ShiftReqTable({ rows, director, setAct, reload }: { rows: BudgetShift[]; director: boolean; setAct: (a: Act) => void; reload: () => void }) {
  return (
    <div className="scroll"><table>
      <thead><tr><th>{t('提交日期')}</th><th>{t('课题')}</th><th>{t('调出')}</th><th>{t('调入')}</th><th className="r">{t('金额')}</th><th>{t('原因')}</th><th /></tr></thead>
      <tbody>{rows.map((s) => (
        <tr key={s.id}><td>{day(s.created_at)}<span className="sub2">{s.requester_name ?? ''}</span></td><td>{s.project_name}</td><td className="wrap">{s.from_purpose}</td><td className="wrap">{s.to_purpose}</td>
          <td className="r">{money(s.amount)}</td><td className="wrap">{s.note}</td>
          <td><div className="acts">{director ? <>
            <button className="sm" onClick={() => setAct({ title: t('同意调剂：{project_name}', { project_name: s.project_name }), submitLabel: t('同意'), hint: t('从「{from_purpose}」调剂 {0} 至「{to_purpose}」。原因：{note}。同意后两条预算行的核定数即时调整。', { from_purpose: s.from_purpose, 0: money(s.amount), to_purpose: s.to_purpose, note: s.note }),
              fields: [{ name: 'note', label: t('批示（选填）'), required: false }], run: (v) => rpc('decide_budget_shift', { id: s.id, ok: true, note: v.note || null }).then(reload) })}>{t('同意')}</button>
            <button className="sm ghost danger" onClick={() => setAct({ title: t('不同意调剂：{project_name}', { project_name: s.project_name }), submitLabel: t('不同意'), danger: true, hint: t('从「{from_purpose}」调剂 {0} 至「{to_purpose}」。原因：{note}', { from_purpose: s.from_purpose, 0: money(s.amount), to_purpose: s.to_purpose, note: s.note }),
              fields: [{ name: 'note', label: t('原因') }], run: (v) => rpc('decide_budget_shift', { id: s.id, ok: false, note: v.note }).then(reload) })}>{t('不同意')}</button></>
            : <Badge tone="warn">{t('待中心负责人审批')}</Badge>}</div></td></tr>
      ))}</tbody>
    </table></div>
  );
}

// 07 复盘与决算：每三个月按课题对一次计划和实际，复盘时可以调整核定数；年末做年度决算，未用的预算不结转。
// embed：嵌在「财务 › 年度预算」第 08 步复盘里，不出页头和年度切换；待审批的调剂在第 07 步执行办，这里不再列。
// only：课题页「预算」一栏（第二轮整理第 3 步）只出这个课题的复盘一行和各预算行（展开），课题负责人在这里提交预算期预算、申请调整核定数；按钮和权限与原来一样。
// 不传的是原来的整页（#/review）；现在只有财务岗、中心负责人会从旧地址经过，随即转到年度预算第 08 步
// 核定数调整申请（api.fixed_change）：办理中的在预算行上标出，申请人或课题负责人可以撤回（撤下联席议题，0581）
interface FixedChangeRow { id: string; line_id: string; year: number; amount_from: string; amount_to: string; reason: string; status: string; requested_by_name: string | null; can_withdraw?: boolean }

export function Review({ me, start, embed, only }: { me: Me; start: string; embed?: boolean; only?: string }) {
  const staff = can(me, 'budget.review'), director = can(me, 'budget.approve'), seesCards = can(me, 'read.finance');
  const ratio = useShiftRatio();
  const { data, error, reload } = useViews<{ years: BudgetYear[]; projects: Project[]; cats: BudgetCategory[]; exec: LineExec[]; allocs: BudgetAlloc[]; revisions: BudgetRevision[]; reviews: BudgetReview[]; shifts: BudgetShift[]; checks: YearCheck[]; changes: FixedChangeRow[] }>({
    years: ['budget_year'], projects: ['project'], cats: ['budget_category'], exec: ['line_exec'], allocs: ['budget_alloc'], revisions: ['budget_revision'], reviews: ['budget_review'], shifts: ['budget_shift'], checks: ['year_check'], changes: ['fixed_change'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const [open, setOpen] = useState(only ?? '');
  if (!data) return <Loading error={error} />;
  const years = data.years.filter((x) => x.stage === 'issued' || x.stage === 'closed').sort((a, b) => b.year - a.year);
  if (only && !years.some((x) => x.year === Number(start))) return null;
  if (years.length === 0) return (
    <>
      <div className="top"><h2>{t('年度决算')}</h2></div>
      <Empty>{t('尚未下达年度预算。预算下达后，在此按课题查看执行情况，每三个月复盘一次，年末办理年度决算。')}</Empty>
    </>
  );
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
  // 课题负责人：预算期预算与复盘、追加或调减核定数，都提交联席会议表决
  const periodAct = (p: Project): Act => { const q = Math.max(quarter, 1); return {
    title: t('提交预算期预算：{name}', { name: p.name }), submitLabel: t('提交'),
    hint: t('每个预算期提交一次本期预算，并附上一期复盘。提交后正则列入联席会议议程（免附议）；表决通过、否决期满后记为这一期的复盘结论。表决前可以修改。'),
    fields: [{ name: 'quarter', label: t('预算期'), options: QN.map((n, i): [string, string] => [String(i + 1), t('第 {0} 期（{n}）', { 0: i + 1, n })]), value: String(q) },
      { name: 'review', label: t('上一期复盘：计划和实际的偏差、原因和措施'), type: 'area' }, { name: 'plan', label: t('本期预算：本期要做的事和要用的钱'), type: 'area' }],
    run: (v) => rpc('submit_period_report', { year, quarter: Number(v.quarter), project: p.id, review: v.review, plan: v.plan }).then(reload) }; };
  const changeAct = (p: Project, l: LineExec): Act => ({
    title: t('申请调整核定数：{name} · {purpose}', { name: p.name, purpose: l.purpose }), submitLabel: t('提交'),
    hint: t('当前核定 {0}，已用 {1}（含在途）。追加或调减须经联席会议表决：提交后正则列入议程（免附议），决议生效后由中心负责人按决议调整。', { 0: money(l.fixed), 1: money(l.used) }),
    fields: [{ name: 'amount', label: t('申请的核定数（元）'), type: 'number', value: String(num(l.fixed)) }, { name: 'reason', label: t('原因'), type: 'area' }],
    run: (v) => rpc('submit_fixed_change', { line: l.id, amount: v.amount, reason: v.reason }).then(reload) });
  const pendingChange = (lineId: string) => (data.changes ?? []).find((c) => c.line_id === lineId && c.status === 'pending');
  const withdrawAct = (l: LineExec, c: FixedChangeRow): Act => ({
    title: t('撤回调整申请：{purpose}', { purpose: l.purpose }), submitLabel: t('撤回'), danger: true, fields: [],
    hint: t('申请把核定数从 {0} 调为 {1}。撤回后联席会议议程里的这一项随之撤下，要调整需重新申请。', { 0: money(c.amount_from), 1: money(c.amount_to) }),
    run: () => rpc('withdraw_fixed_change', { id: c.id }).then(reload) });
  const pendingShifts = data.shifts.filter((s) => s.year === year && s.status === 'pending');
  const checked = data.checks.filter((k) => k.year === year && k.actual != null), off = checked.filter((k) => num(k.diff) !== 0);

  return (
    <>
      {!embed && !only && <><div className="top">
        <div className="crumb">{y.stage === 'closed' ? t('{0} 已决算', { 0: day(y.closed_at) }) : quarter > 0 ? t('执行中 · 当前为第 {quarter} 期（{0}）', { quarter, 0: QN[quarter - 1] }) : t('已下达，尚未开始执行')}</div>
        <h2>{year} {t('年度决算')}</h2>
      </div>
      {years.length > 1 && <div className="tabs" style={{ marginBottom: 16 }}>{years.map((n) => <a key={n.year} className="btn sm" aria-current={n.year === year ? 'page' : undefined} href={yearHref(n.year, '08')}>{n.year}</a>)}</div>}</>}

      {projects.length === 0 ? (only ? null : <Empty>{tn('本人名下暂无 {year} 年度有预算的课题。课题的执行和复盘情况仅课题负责人、财务岗和中心负责人可查看。', { year })}</Empty>) : (
        <>
          {!only && <div className="tiles">
            <Tile k={staff ? t('核定数合计') : t('本人课题核定数')} v={money(fixed)} f={t('{length} 个课题，{0} 行', { length: projects.length, 0: lines.length })} />
            <Tile k={t('已用（含在途）')} v={money(used)} f={t('占核定数 {0}{1}', { 0: pct(used, fixed), 1: pending > 0 ? t(' · 待审批 {0}', { 0: money(pending) }) : '' })} />
            <Tile k={t('已入账')} v={money(actual)} f={t('执行率 {0}', { 0: pct(actual, fixed) })} />
            <Tile k={y.stage === 'closed' ? t('未用（不结转）') : t('未使用')} v={money(fixed - used)} f={y.stage === 'closed' ? t('年度决算时作废') : t('年末未用完部分不结转')} />
          </div>}

          <section className="card">
            <h3>{only ? t('复盘') : t('按课题复盘')}</h3>
            {only ? <p className="hint">{t('每三个月核对一次：截至本期末的计划支出与学校实际入账，入账不足计划 70% 的标为落后。课题负责人每个预算期提交一次本期预算，并附上一期复盘，提交后列入联席会议议程；追加或调减某一行的核定数，在下面该行点「申请调整」，同样经联席会议表决。')}</p> : <p className="hint">{t('每三个月核对一次：截至本期末的计划支出与学校实际入账。各期计划按申报时的分期比例分摊至核定数。入账不足计划 70% 的标为落后。复盘结论由财务岗和中心负责人记录，课题负责人可查看。预算行之间的调剂在课题页「预算」一栏办理，点击课题名称进入。')}</p>}
            <div className="scroll"><table>
              <thead><tr><th>{t('课题')}</th><th className="r">{t('核定数')}</th><th className="r">{t('已入账')}</th><th>{t('进度')}</th><th>{t('本期复盘')}</th><th /></tr></thead>
              <tbody>{projects.map(({ p, rows }) => { const pl = plan(rows, Math.max(quarter, 1)), ac = sum(rows, 'actual'), rv = reviewOf(p.id, Math.max(quarter, 1)); return (
                <tr key={p.id}><td><a href={topicHref(p.id, 'budget', year)}>{p.name}</a><span className="sub2">{p.code}{p.owner_name ? ` · ${p.owner_name}` : ''}</span></td>
                  <td className="r">{money(sum(rows, 'fixed'))}</td><td className="r">{money(ac)}<div className="sub2">{t('在途')} {money(sum(rows, 'used') - ac)}</div></td>
                  <td>{quarter === 0 || pl === 0 ? '—' : ac < pl * 0.7 ? <Badge tone="bad">{t('落后，差额')} {money(pl - ac)}</Badge> : <Badge tone="ok">{t('正常')}</Badge>}{quarter > 0 && pl > 0 && <div className="sub2">{tn('截至第 {quarter} 期末计划', { quarter })} {money(pl)}</div>}</td>
                  <td className="wrap">{rv ? <><Badge tone="ok">{t('已复盘')}</Badge><span className="sub2">{rv.reviewed_by_name ?? ''} {day(rv.reviewed_at)}</span></> : quarter === 0 ? '—' : <Badge tone="warn">{t('尚未复盘')}</Badge>}</td>
                  <td><div className="acts"><button className="sm ghost" aria-pressed={open === p.id} onClick={() => setOpen(open === p.id ? '' : p.id)}>{t('明细')}</button>
                    {staff && editable && quarter > 0 && <button className="sm ghost" onClick={() => setAct(reviewAct(p, rows))}>{rv ? t('修改复盘') : t('填写复盘')}</button>}
                    {editable && p.kind !== 'public' && p.owner_id === me.id && <button className="sm ghost" onClick={() => setAct(periodAct(p))}>{t('提交预算期预算')}</button>}</div></td></tr>); })}</tbody>
            </table></div>
          </section>

          {!embed && !only && pendingShifts.length > 0 && (
            <section className="card">
              <h3>{t('待审批的预算调剂')} <span className="h3sub">{t('全年累计超过课题年度预算 {pct} 的，由中心负责人审批', { pct: pctText(ratio) })}</span></h3>
              <ShiftReqTable rows={pendingShifts} director={director} setAct={setAct} reload={reload} />
            </section>
          )}

          {projects.filter(({ p }) => p.id === open).map(({ p, rows }) => {
            const revs = data.revisions.filter((r) => r.year === year && r.project_id === p.id).sort((a, b) => b.revised_at.localeCompare(a.revised_at));
            const notes = data.reviews.filter((r) => r.year === year && r.project_id === p.id).sort((a, b) => a.quarter - b.quarter);
            const shifts = data.shifts.filter((s) => s.year === year && s.project_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
            return (
              <section className="card" key={p.id}>
                <h3>{p.name}{t('：各预算行执行情况')}</h3>
                <div className="scroll"><table className="tight">
                  <thead><tr><th>{t('预算行')}</th>{QN.map((n) => <th key={n} className="r">{n}<span className="sub2">{t('计划 / 入账')}</span></th>)}<th className="r">{t('核定数')}</th><th className="r">{t('剩余')}</th>{seesCards && <th>{t('经费卡')}</th>}<th /></tr></thead>
                  <tbody>{rows.map((l) => { const left = num(l.fixed) - num(l.used); const al = data.allocs.filter((a) => a.line_id === l.id); return (
                    <tr key={l.id}><td className="wrap">{l.purpose}<div className="sub2">{cat.get(l.category_id) ?? '—'}</div></td>
                      {Q.map((k, i) => <td key={k} className="r">{qp(l, i) > 0 ? money(qp(l, i)) : '—'}<div className="sub2">{num(l[A[i]]) > 0 ? money(l[A[i]]) : '—'}</div></td>)}
                      <td className="r">{money(l.fixed)}{num(l.fixed) > num(l.allocated) && <span className="sub2 neg">{money(num(l.fixed) - num(l.allocated))} {t('待下达')}</span>}</td>
                      <td className={`r ${left < 0 ? 'neg' : ''}`}>{money(left)}<div className="sub2">{t('已用')} {money(l.used)}</div></td>
                      {seesCards && <td className="wrap">{al.length === 0 ? '—' : al.map((a) => <div key={a.id}>{a.card_name ?? `${a.fund_project_name} · ${a.subject_name}`}<span className="sub2">{money(a.amount)}{t('，已用')} {money(a.used)}</span></div>)}</td>}
                      <td className="r">{(() => { const pc = pendingChange(l.id); return pc
                        ? <><Badge tone="warn">{t('调整待表决')}</Badge><span className="sub2">{money(pc.amount_from)} → {money(pc.amount_to)}</span>
                            {pc.can_withdraw && <button className="ghost sm" onClick={() => setAct(withdrawAct(l, pc))}>{t('撤回')}</button>}</>
                        : editable && p.kind !== 'public' && p.owner_id === me.id && <button className="ghost sm" onClick={() => setAct(changeAct(p, l))}>{t('申请调整')}</button>; })()}</td></tr>); })}</tbody>
                </table></div>
                <h4>{t('复盘记录')}</h4>
                {notes.length === 0 ? <Empty>{t('暂无复盘记录。')}</Empty> : (
                  <div className="scroll"><table><thead><tr><th>{t('预算期')}</th><th>{t('结论')}</th><th>{t('记录人')}</th><th>{t('日期')}</th></tr></thead>
                    <tbody>{notes.map((r) => <tr key={r.id}><td>{tn('第 {quarter} 期', { quarter: r.quarter })}<span className="sub2">{QN[r.quarter - 1]}</span></td><td className="wrap">{r.note}</td><td>{r.reviewed_by_name ?? '—'}</td><td>{day(r.reviewed_at)}</td></tr>)}</tbody></table></div>)}
                {shifts.length > 0 && !only && <>
                  <h4>{t('预算调剂记录')}</h4>
                  <div className="scroll"><table><thead><tr><th>{t('日期')}</th><th>{t('调出')}</th><th>{t('调入')}</th><th className="r">{t('金额')}</th><th>{t('原因')}</th><th>{t('状态')}</th></tr></thead>
                    <tbody>{shifts.map((s) => <tr key={s.id}><td>{day(s.created_at)}<span className="sub2">{s.requester_name ?? ''}</span></td><td className="wrap">{s.from_purpose}</td><td className="wrap">{s.to_purpose}</td><td className="r">{money(s.amount)}</td>
                      <td className="wrap">{s.note}{s.decide_note && <div className="sub2">{t('批示：')}{s.decide_note}</div>}</td>
                      <td>{s.status === 'pending' ? <Badge tone="warn">{t('待中心负责人审批')}</Badge> : s.status === 'rejected' ? <Badge tone="bad">{t('未同意')}</Badge> : <Badge tone="ok">{s.decided_by_name ? t('{decided_by_name} 已同意', { decided_by_name: s.decided_by_name }) : t('已生效')}</Badge>}</td></tr>)}</tbody></table></div></>}
                {revs.length > 0 && <>
                  <h4>{t('核定数调整记录')}</h4>
                  <div className="scroll"><table><thead><tr><th>{t('日期')}</th><th>{t('预算行')}</th><th className="r">{t('原核定数')}</th><th className="r">{t('新核定数')}</th><th>{t('原因')}</th><th>{t('调整人')}</th></tr></thead>
                    <tbody>{revs.map((r) => <tr key={r.id}><td>{day(r.revised_at)}</td><td className="wrap">{r.purpose}</td><td className="r">{money(r.old_amount)}</td><td className="r chg">{money(r.new_amount)}</td><td className="wrap">{r.note}</td><td>{r.revised_by_name ?? '—'}</td></tr>)}</tbody></table></div></>}
              </section>
            ); })}

          {!only && <section className="card">
            <h3>{t('年度决算')}</h3>
            <p className="hint">{y.stage === 'closed' ? t('{year} 年度已于 {0} 决算。决算数仅以学校正式入账为准；未用完的预算作废，不结转至下一年度。', { year, 0: day(y.closed_at) })
              : t('年度结束且全部支出申请审批完毕后，由中心负责人办理年度决算。决算后 {year} 年度预算不可再支出，未用完部分不结转；年末尚未入账的在途支出照常在经费卡上办结。', { year })}</p>
            <div className="scroll"><table>
              <thead><tr><th>{t('课题')}</th><th className="r">{t('核定数')}</th><th className="r">{t('决算数（已入账）')}</th><th className="r">{t('在途')}</th><th className="r">{t('未用')}</th><th className="r">{t('执行率')}</th></tr></thead>
              <tbody>{projects.map(({ p, rows }) => { const f = sum(rows, 'fixed'), a = sum(rows, 'actual'), u = sum(rows, 'used'); return (
                <tr key={p.id}><td>{p.name}</td><td className="r">{money(f)}</td><td className="r">{money(a)}</td><td className="r">{money(u - a)}</td><td className="r">{money(f - u)}</td><td className="r">{pct(a, f)}</td></tr>); })}</tbody>
              <tfoot><tr><th scope="row">{t('合计')}</th><td className="r">{money(fixed)}</td><td className="r">{money(actual)}</td><td className="r">{money(used - actual)}</td><td className="r">{money(fixed - used)}</td><td className="r">{pct(actual, fixed)}</td></tr></tfoot>
            </table></div>
            {editable && staff && <div className="actions" style={{ justifyContent: 'flex-start' }}>
              {now <= budgetYearEnd(year) ? <span className="sub2">{t('{year} 年度到 {0} 结束，结束后方可办理年度决算。', { year, 0: budgetYearEnd(year) })}</span>
                : pending > 0 ? <span className="sub2">{tn('尚有 {0} 的支出申请未审批，审批完毕后方可决算。', { 0: money(pending) })}</span>
                : director ? <button className="danger" onClick={() => setAct({ title: t('{year} 年度决算', { year }), danger: true, submitLabel: t('确认决算'), fields: [],
                    hint: t('核定 {0}，已入账 {1}，在途 {2}，未用 {3} 不结转。决算后不可撤回。', { 0: money(fixed), 1: money(actual), 2: money(used - actual), 3: money(fixed - used) }),
                    run: () => rpc('advance_budget_year', { year, action: 'final', amount: null, on_date: null }).then(reload) })}>{t('办理年度决算')}</button>
                : <span className="sub2">{t('已具备决算条件，请中心负责人确认。')}</span>}
            </div>}
          </section>}

          {!only && can(me, 'read.resource') && (
            <section className="card">
              <h3>{t('年末盘点差异')} <span className="h3sub">{checked.length === 0 ? t('尚未盘点') : t('已盘 {length} 项，{0} 项不一致', { length: checked.length, 0: off.length })}</span><a className="more" href="#/resource/stock">{t('资源 › 盘点 →')}</a></h3>
              <p className="hint">{t('年末对接口额度和设备进行实盘，与账面不一致的列示于此，决算前须有说明。盘点在「资源 › 盘点」中登记。')}</p>
              {checked.length === 0 ? <Empty>{year} {t('年末盘点尚未登记。')}</Empty> : off.length === 0 ? <Empty>{tn('已盘的 {length} 项与账面均一致。', { length: checked.length })}</Empty> : (
                <div className="scroll"><table>
                  <thead><tr><th>{t('资源')}</th><th>{t('类型')}</th><th className="r">{t('账面')}</th><th className="r">{t('实盘')}</th><th className="r">{t('差异')}</th><th>{t('说明')}</th><th>{t('盘点')}</th></tr></thead>
                  <tbody>{off.map((k) => (
                    <tr key={k.resource_id}><td>{k.resource_name}</td><td>{k.kind === 'api' ? t('接口额度') : t('设备')}</td>
                      <td className="r">{num(k.book)}{k.unit ? ` ${k.unit}` : ''}</td><td className="r">{num(k.actual)}{k.unit ? ` ${k.unit}` : ''}</td>
                      <td className="r neg">{num(k.diff) > 0 ? '+' : ''}{num(k.diff)}</td><td className="wrap">{k.note ?? <Badge tone="warn">{t('尚未填写说明')}</Badge>}</td>
                      <td>{k.checked_by_name ?? '—'}<span className="sub2">{k.checked_at ? day(k.checked_at) : ''}</span></td></tr>
                  ))}</tbody>
                </table></div>
              )}
            </section>
          )}
        </>
      )}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={act.run} onClose={() => setAct(null)} />}
    </>
  );
}
