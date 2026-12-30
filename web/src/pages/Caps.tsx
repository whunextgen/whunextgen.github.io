import { useState } from 'react';
import { saveEdit } from '../finedit';
import { EditCell as Cell } from '../native/finance/cell';
import { rpc, useViews, type BudgetYear, type CapRequest, type Me, type Project, type ProjectCap } from '../api';
import { can, day, money, num, pct, type Field } from '../base';
import { ActHost, Button, Empty, Loading, SectionHead, Stats, Status, TableBox, toneOf } from '../native/kit';
import { t, tn } from '../i18n';
import { topicHref } from '../nav';

export interface Act { title: string; hint?: string; fields: Field[]; submitLabel?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
export const TIERS = t('1 千、5 千、2 万、5 万、20 万、50 万，50 万以上按实际数填写');
export const CAP_REQ: Record<string, [string, string]> = { pending: [t('待中心负责人审批'), 'warn'], approved: [t('已同意'), 'ok'], rejected: [t('未同意'), 'bad'] };
export const capped = (r: Project) => r.layer !== 'paper' && r.kind !== 'public';

// 定上限、申请提高上限：上限页和详情页共用
export const capAct = (r: Project, year: number, c?: ProjectCap): Act => ({ title: t('{year} 年度上限：{name}', { year, name: r.name }), submitLabel: t('保存'),
  hint: t('课题连同其下属研究单元，该年度预算合计不得超过上限。按档设定：{TIERS}。{0}各课题上限合计不得超过年度总预算。', { TIERS, 0: c ? t('当前上限 {0}，已编入预算 {1}，新上限不得低于该数。留空保存即取消上限。', { 0: money(c.amount), 1: money(c.used) }) : '' }),
  fields: [{ name: 'amount', label: t('上限（元）'), type: 'number', required: !c, value: c ? String(num(c.amount)) : '' }],
  run: (v) => saveEdit('project_cap', `${year}|${r.id}`, { amount: c ? String(num(c.amount)) : '' }, v) });
export const askAct = (r: Project, year: number, c: ProjectCap): Act => ({ title: t('申请提高 {year} 年度上限：{name}', { year, name: r.name }), submitLabel: t('提交申请'),
  hint: t('当前上限 {0}，已编入预算 {1}。新上限按档填写：{TIERS}。提交后由中心负责人审批，审批前上限不变。', { 0: money(c.amount), 1: money(c.used), TIERS }),
  fields: [{ name: 'amount', label: t('申请上限（元）'), type: 'number' }, { name: 'reason', label: t('申请理由（不足原因、超出部分的用途）'), type: 'area' }],
  run: (v) => rpc('request_cap', { year, project_id: r.id, amount: v.amount, reason: v.reason }) });

// 提高上限的申请：中心负责人在这里同意或不同意
export function CapReqTable({ rows, director, setAct, withProject }: { rows: CapRequest[]; director: boolean; setAct: (a: Act) => void; withProject?: boolean }) {
  return (
    <TableBox>
      <thead><tr><th>{t('提交')}</th>{withProject && <th>{t('课题')}</th>}<th>{t('年度')}</th><th className="r">{t('申请上限')}</th><th>{t('申请理由')}</th><th>{t('状态')}</th><th /></tr></thead>
      <tbody>{rows.map((x) => (
        <tr key={x.id}><td>{day(x.created_at)}<span className="ml-2 text-small text-muted-foreground">{x.requester_name ?? ''}</span></td>{withProject && <td><a href={topicHref(x.project_id, 'budget', x.year)}>{x.project_name}</a></td>}<td>{x.year}</td>
          <td className="r">{money(x.amount)}{x.status === 'pending' && <div className="mt-1 text-small text-muted-foreground">{t('当前')} {money(x.cap)}</div>}</td>
          <td className="wrap">{x.reason}{x.decide_note && <div className="mt-1 text-small text-muted-foreground">{t('批示：')}{x.decide_note}</div>}</td>
          <td><Status tone={toneOf(CAP_REQ[x.status][1])}>{CAP_REQ[x.status][0]}</Status></td>
          <td className="r"><div className="flex flex-wrap justify-end gap-2">{director && x.status === 'pending' && <>
            <Button size="sm" onClick={() => setAct({ title: t('同意提高上限：{project_name} {year} 年度', { project_name: x.project_name, year: x.year }), submitLabel: t('同意'),
              hint: t('{0} 申请从 {1} 提高至 {2}。申请理由：{reason}。可批准低于申请的数额，按档填写：{TIERS}。', { 0: x.requester_name ?? t('课题负责人'), 1: money(x.cap), 2: money(x.amount), reason: x.reason, TIERS }),
              fields: [{ name: 'amount', label: t('批准的上限（元）'), type: 'number', value: String(num(x.amount)) }, { name: 'note', label: t('批示（选填）'), required: false }],
              run: (v) => rpc('decide_cap_request', { id: x.id, ok: true, amount: v.amount, note: v.note || null }) })}>{t('同意')}</Button>
            <Button kind="danger" size="sm" onClick={() => setAct({ title: t('不同意提高上限：{project_name} {year} 年度', { project_name: x.project_name, year: x.year }), submitLabel: t('不同意'), danger: true,
              hint: t('{0} 申请从 {1} 提高至 {2}。申请理由：{reason}', { 0: x.requester_name ?? t('课题负责人'), 1: money(x.cap), 2: money(x.amount), reason: x.reason }),
              fields: [{ name: 'note', label: t('原因') }], run: (v) => rpc('decide_cap_request', { id: x.id, ok: false, amount: null, note: v.note }) })}>{t('不同意')}</Button></>}</div></td></tr>
      ))}</tbody>
    </TableBox>
  );
}

// 年度总预算、各课题上限合计和机动（总预算减上限合计）：本页和年度预算第 07 步执行共用一个算法
export function capTotals(y: BudgetYear, projects: Project[], caps: ProjectCap[]) {
  const bigs = projects.filter((p) => capped(p) && p.active).sort((a, b) => a.code.localeCompare(b.code));
  const capOf = (p: Project) => caps.find((c) => c.project_id === p.id && c.year === y.year);
  const total = y.fixed_total ?? y.granted_amount, sumCap = bigs.reduce((s, p) => s + num(capOf(p)?.amount), 0), sumUsed = bigs.reduce((s, p) => s + num(capOf(p)?.used), 0);
  const spare = total == null ? null : num(total) - sumCap;
  return { bigs, capOf, total, sumCap, sumUsed, spare, unset: bigs.filter((p) => !capOf(p)).length };
}

// 上限与机动：中心负责人给每个课题定一年的上限；各课题上限合计和年度总预算之间的差是机动，留在中心负责人手里。
// part：嵌在「财务 › 年度预算」一页里时只出其中一块——caps 是第 04 步核算里的定上限，approve 是第 07 步执行里的提高上限审批
export function CapsPage({ me, start, part }: { me: Me; start: string; part: 'caps' | 'approve' }) {
  const director = can(me, 'budget.approve');
  const { data, error, reload } = useViews<{ years: BudgetYear[]; projects: Project[]; caps: ProjectCap[]; reqs: CapRequest[] }>({
    years: ['budget_year'], projects: ['project'], caps: ['project_cap'], reqs: ['cap_request'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const years = data.years.slice().sort((a, b) => b.year - a.year);
  if (years.length === 0) return <Empty>{t('暂无已启动的年度预算。年度预算启动后，在此为各课题设定上限。')}</Empty>;
  const y = years.find((x) => x.year === Number(start)) ?? years.find((x) => x.stage !== 'closed') ?? years[0];
  const year = y.year, open = y.stage !== 'closed';
  const { bigs, capOf, total, sumCap, sumUsed, spare, unset } = capTotals(y, data.projects, data.caps);
  const pending = data.reqs.filter((x) => x.status === 'pending'), past = data.reqs.filter((x) => x.status !== 'pending' && x.year === year).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const dialog = act && <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />;
  const pendingCard = pending.length > 0 && (
    <section>
      <SectionHead note={<>{pending.length} {t('条')}</>}>{t('待审批的提高上限申请')}</SectionHead>
      <CapReqTable rows={pending} director={director} setAct={setAct} withProject />
    </section>
  );
  const pastCard = past.length > 0 && (
    <section>
      <SectionHead>{year} {t('年度已审批的申请')}</SectionHead>
      <CapReqTable rows={past} director={false} setAct={setAct} withProject />
    </section>
  );
  if (part === 'approve') return <>{pendingCard || <section><SectionHead>{t('待审批的提高上限申请')}</SectionHead><Empty>{t('暂无待审批的提高上限申请。')}</Empty></section>}{pastCard}{dialog}</>;
  return (
    <>
      <p className="mt-8 mb-4 px-1 text-sub text-muted-foreground">{t('各课题的年度预算额度由中心负责人按档设定上限；课题连同下属研究单元的预算合计不得超过上限。各课题上限合计低于年度总预算的部分为机动，用于年中提高上限和超预算支出。')}</p>
      <Stats className="mb-6" items={[
        { label: t('年度总预算'), value: total == null ? t('尚未确定') : money(total), sub: y.fixed_total != null ? t('核定数合计') : y.granted_amount != null ? t('学校批复数') : t('学校批复后确定') },
        { label: t('各课题上限合计'), value: money(sumCap), sub: t('{length} 个课题{0}', { length: bigs.length, 0: unset ? t('，{unset} 个尚未设定', { unset }) : '' }) },
        { label: t('机动'), value: spare == null ? '—' : money(spare), sub: spare == null ? t('总预算确定后计算') : spare < 0 ? t('上限合计已超过总预算') : t('占总预算 {0}', { 0: pct(spare, num(total)) }) },
        { label: t('已编入预算'), value: money(sumUsed), sub: t('占上限合计 {0}', { 0: pct(sumUsed, sumCap) }) }]} />

      <section>
        <SectionHead>{t('各课题')}</SectionHead>
        {bigs.length === 0 ? <Empty>{t('暂无在用的课题。')}</Empty> : (
          <TableBox>
            <thead><tr><th>{t('课题')}</th><th>{t('负责人')}</th><th className="r">{t('上限')}</th><th className="r">{t('已编入预算')}</th><th className="r">{t('剩余可排')}</th></tr></thead>
            <tbody>{bigs.map((p) => { const c = capOf(p); const left = c ? num(c.amount) - num(c.used) : null; return (
              <tr key={p.id}><td><a href={topicHref(p.id, 'budget', year)}>{p.name}</a><span className="ml-2 text-small text-muted-foreground">{p.code}</span></td><td>{p.owner_name ?? '—'}</td>
                <td className="r"><Cell right col="cap" name={p.name} label={t('上限')} text={c ? money(c.amount) : ''} empty={t('设定上限')} hint={capAct(p, year, c).hint} fields={director && open ? () => capAct(p, year, c).fields : undefined} save={(v) => capAct(p, year, c).run(v).then(reload)} />{!c && !(director && open) && <span className="ml-2 text-small text-muted-foreground">{t('未设定')}</span>}</td><td className="r">{c ? money(c.used) : '—'}</td>
                <td className={`r ${left != null && left <= 0 ? 'text-bad' : ''}`}>{left != null ? money(left) : '—'}</td></tr>); })}</tbody>
            <tfoot><tr><th scope="row">{t('合计')}</th><td /><td className="r">{money(sumCap)}</td><td className="r">{money(sumUsed)}</td><td className="r">{money(sumCap - sumUsed)}</td></tr>
              {spare != null && <tr><th scope="row">{t('机动（总预算减上限合计）')}</th><td /><td className={`r ${spare < 0 ? 'text-bad' : ''}`}>{money(spare)}</td><td /><td /></tr>}</tfoot>
          </TableBox>
        )}
        <p className="mt-3 px-1 text-sub text-muted-foreground">{tn('上限按档设定：{TIERS}。研究单元不单独设定上限，计入所属课题；中心公共开支不设上限。', { TIERS })}{director ? '' : t('上限由中心负责人设定。')}</p>
      </section>

      {dialog}
    </>
  );
}
