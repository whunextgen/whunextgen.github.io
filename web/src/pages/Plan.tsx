import { useState } from 'react';
import { saveEdit, saveForm } from '../finedit';
import { Cell } from '../native/finance/legacyCell';
import { rpc, useViews, type BudgetCategory, type BudgetModule, type BudgetPlan, type BudgetSource, type BudgetTier, type BudgetYear, type Card, type FundProject, type Me, type Project, type TierPick, type User } from '../api';
import { ActionDialog, Badge, Empty, END_RULE, Loading, can, cardTotal, day, money, num, pct, today, type Field } from '../ui';
import { ObjHead, Track, type Seg } from '../tree';
import { BudgetFlow } from './BudgetFlow';
import type { TierToken } from '../token';
import { t, tn, LOCALE } from '../i18n';
import { topicHref, yearHref } from '../nav';
import { usePrimaryInToolbar } from './budgetChrome';

interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

// 总预算与档次：财务岗按明年各项目可用的经费测算总预算，先给中心公共开支这样的课题直接确定金额，余下的编成档次。
// 没有单独的一类东西叫模块：中心公共开支就是一个课题，只是金额由方案直接确定，不参加档次评定；
// 中心负责人批准后，各课题带着明细申请档次（在「立项与延续申请」页办）；评定由中心负责人决定；确认评定完成后，档次即课题上限、明细即预算行，转入下达。
// 这一页只办方案和评定。评定只评课题；立项与延续申请在课题之下自成一页，研究单元申请在同一页下方，研究单元不参加评定，全年随时可以申请。
// part：嵌在「财务 › 年度预算」一页里时只出其中一块——plan 是第 01 步（测算、直接确定金额、档次、批准方案），decide 是第 03 步的评定
// （评定中是评定表；评定完成后只出只读的结果摘要和中心负责人的「撤回评定完成」，定上限和核算在第 04 步）。
// 不传 part 是原来的整页，已不再有路由（#/plan 跳到课题页「预算」一栏或年度预算；中心助理在年度预算第 03 步录入评定结果）。
export function PlanPage({ me, start, part }: { me: Me; start: string; part?: 'plan' | 'decide' }) {
  const { data, error, reload } = useViews<{ years: BudgetYear[]; plans: BudgetPlan[]; sources: BudgetSource[]; modules: BudgetModule[]; tiers: BudgetTier[]; picks: TierPick[];
    funds: FundProject[]; cards: Card[]; projects: Project[]; cats: BudgetCategory[]; users: User[]; ttok: TierToken[] }>({
    ttok: ['tier_token'],
    years: ['budget_year'], plans: ['budget_plan'], sources: ['budget_source'], modules: ['budget_module'], tiers: ['budget_tier'], picks: ['tier_pick'],
    funds: ['fund_project'], cards: ['card'], projects: ['project'], cats: ['budget_category'], users: ['users'],
  });
  const inToolbar = usePrimaryInToolbar();   // 改版后的预算页：「批准方案」「评定完成」在工具栏上，这里不再画
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const finance = can(me, 'budget.setup'), director = can(me, 'budget.approve'), staff = finance || director || can(me, 'read.finance');
  const recorder = can(me, 'budget.evaluate');   // 看得到评定；定档只由中心负责人办
  const years = [...data.years].sort((a, b) => b.year - a.year);
  const y = years.find((x) => x.year === Number(start)) ?? years.find((x) => x.stage === 'declare') ?? years[0];
  if (!y) return <>{!part && <div className="top"><h2>{t('总预算与档次')}</h2></div>}<Empty>{t('尚未启动任何年度的预算。')}{finance && <>{tn('请先在「{0}」中启动年度预算。', { 0: <a href={yearHref('', 'settings')}>{t('年度预算 › 设置')}</a> })}</>}</Empty></>;
  const year = y.year, plan = data.plans.find((p) => p.year === year);
  const published = !!plan?.published, editable = finance && y.stage === 'declare' && !published;
  const sources = data.sources.filter((s) => s.year === year), modules = data.modules.filter((m) => m.year === year).sort((a, b) => num(b.amount) - num(a.amount));
  const tiers = data.tiers.filter((tv) => tv.year === year).sort((a, b) => a.sort - b.sort);
  const picks = data.picks.filter((k) => k.year === year).sort((a, b) => a.project_name.localeCompare(b.project_name, 'zh'));
  const total = num(plan?.total ?? 0), modSum = modules.reduce((tv, m) => tv + num(m.amount), 0), tierSum = tiers.reduce((tv, x) => tv + num(x.amount) * x.slots, 0), room = total - modSum - tierSum;
  const tierOf = (id: string | null) => tiers.find((tv) => tv.id === id);
  const tok = (id: string) => data.ttok.find((x) => x.tier_id === id)?.token_amount ?? null;
  const catName = new Map(data.cats.map((c) => [c.id, c.name]));
  const limitText = (tv: BudgetTier) => [tv.labor_ratio != null && t('劳务类不超过 {0}', { 0: pct(num(tv.labor_ratio), 1) }), ...(tv.limits ?? []).map((l) => t('{0}不超过 {1}', { 0: catName.get(l.category_id) ?? t('类别'), 1: pct(num(l.ratio), 1) }))].filter(Boolean).join(t('；')) || t('无');
  const undecided = picks.filter((k) => !k.decided_tier_id && !k.rejected).length;
  const KIND: Record<string, string> = { new: t('立项'), renew: t('延续') };

  // ---------- 财务岗：测算、直接确定金额的课题、档次 ----------
  const funds = data.funds.filter((p) => !p.auto && p.status === 'active').sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const liveLeft = (p: FundProject) => data.cards.filter((c) => c.project_id === p.id && c.status === 'active').reduce((tv, c) => tv + Math.max(cardTotal(c) - num(c.actual) - num(c.commit), 0), 0);
  const sourceAct = (p: FundProject): Act => { const s = sources.find((x) => x.fund_project_id === p.id); return {
    title: t('计入 {year} 年度总预算：{name}', { year, name: p.name }), label: t('保存'),
    hint: t('该项目额度剩余 {0}，在用经费卡预计结余 {1}，经费卡到期处理为{2}。按预计明年可用于中心的数填写；不计入的留空。', { 0: p.quota != null ? money(Math.max(num(p.quota) - num(p.granted), 0)) : t('未填额度'), 1: money(liveLeft(p)), 2: END_RULE[p.end_rule] }),
    fields: [{ name: 'amount', label: t('计入金额（元）'), type: 'number', required: false, value: s ? String(num(s.amount)) : '' }, { name: 'note', label: t('说明（选填）'), required: false, value: s?.note ?? '' }],
    run: (v) => saveEdit('budget_source', `${year}|${p.id}`, { amount: s ? String(num(s.amount)) : '', note: s?.note }, v) }; };
  // 可由方案直接确定金额的课题：已立项、本年度没有申请档次、方案里还没有的
  const fixable = data.projects.filter((p) => p.layer !== 'paper' && p.active && !picks.some((k) => k.project_id === p.id) && !modules.some((m) => m.project_id === p.id)).sort((a, b) => a.code.localeCompare(b.code));
  // 课题可以从已有的里选，也可以就在这里新立（如中心公共开支），不必先去研究目录
  const moduleAct = (m?: BudgetModule): Act => ({
    title: m ? t('修改金额：{name}', { name: m.name }) : t('直接确定课题的金额'), label: t('保存'),
    hint: m ? t('该课题的金额由本方案直接确定，从总预算中先行扣除，不参加档次评定。') : t('中心公共开支这样的课题，金额由本方案直接确定，从总预算中先行扣除，不参加档次评定；课题的明细合计不得超过这个金额。{0}', { 0: fixable.length > 0 ? t('课题可以从已有的里选，也可以在下面填名称直接新立，编号自动生成。') : t('现有课题都已在本方案里或已申请档次，没有可选的，请在下面填名称新立，编号自动生成。') }),
    fields: [...(m ? [] : [
      ...(fixable.length > 0 ? [{ name: 'project', label: t('已有课题'), required: false, options: fixable.map((p): [string, string] => [p.id, `${p.code} ${p.name}`]) } as Field] : []),
      { name: 'new_name', label: fixable.length > 0 ? t('或新立课题：名称') : t('新立课题：名称'), required: fixable.length === 0 } as Field,
      { name: 'new_kind', label: t('新立课题的类型'), options: [['public', t('中心公共开支')], ['project', t('课题')]] as [string, string][], value: 'public' } as Field,
      { name: 'new_owner', label: t('新立课题的负责人（中心公共开支可留空）'), required: false, options: data.users.filter((u) => u.active).map((u): [string, string] => [u.id, u.name]) } as Field]),
      { name: 'amount', label: t('金额（元）'), type: 'number' as const, value: m ? String(num(m.amount)) : '' },
      { name: 'note', label: t('说明（选填）'), required: false, value: m?.note ?? '' }],
    run: async (v) => {
      let project = m?.project_id ?? v.project ?? '';
      const name = (v.new_name ?? '').trim();
      if (!m && project && name) throw new Error(t('已选了已有课题，就不要再填新立课题的名称'));
      if (!m && !project && !name) throw new Error(t('请选择已有课题，或填写新立课题的名称'));
      if (!m && !project) project = await rpc('save_project', { id: null, code: null, name, kind: v.new_kind || 'public', owner_id: v.new_owner || null, active: true, parent_id: null }) as string;
      return m ? saveEdit('budget_module', m.id, { amount: String(num(m.amount)), note: m.note }, { amount: v.amount, note: v.note }) : rpc('save_budget_module', { id: null, year, project, amount: v.amount, note: v.note || null });
    } });
  const cats: [string, string][] = data.cats.filter((c) => c.active && !c.labor).sort((a, b) => a.sort - b.sort).map((c) => [c.id, c.name]);
  const tierVals = (v: Record<string, string>) => ({ name: v.name, amount: v.amount, slots: v.slots ? Math.round(Number(v.slots)) : null, labor_ratio: v.labor ? Number(v.labor) / 100 : null,
    limits: [[v.cat1, v.r1], [v.cat2, v.r2]].filter(([c, r]) => c && r).map(([c, r]) => ({ category_id: c, ratio: Number(r) / 100 })) });
  const tierAct = (tv?: BudgetTier): Act => { const a: Act = {
    title: tv ? t('修改档次：{name}', { name: tv.name }) : t('新增档次'), label: t('保存'),
    hint: t('扣除直接确定金额的课题后，可按档次分配 {0}，现有档次合计 {1}。各档「金额 × 名额」合计不得超过可按档次分配的数。限制按该档金额的比例计，课题的明细须符合。', { 0: money(total - modSum), 1: money(tierSum) }),
    fields: [{ name: 'name', label: t('档次名称'), value: tv?.name }, { name: 'amount', label: t('每个课题的金额（元）'), type: 'number', value: tv ? String(num(tv.amount)) : '' },
      { name: 'slots', label: t('名额'), type: 'number', value: tv ? String(tv.slots) : '' },
      { name: 'labor', label: t('劳务类比例上限（%，选填）'), type: 'number', required: false, value: tv?.labor_ratio != null ? String(num(tv.labor_ratio) * 100) : '' },
      { name: 'cat1', label: t('其他限制一：类别（选填）'), options: cats, required: false, value: tv?.limits?.[0]?.category_id ?? '' },
      { name: 'r1', label: t('其他限制一：比例上限（%）'), type: 'number', required: false, value: tv?.limits?.[0] ? String(num(tv.limits[0].ratio) * 100) : '' },
      { name: 'cat2', label: t('其他限制二：类别（选填）'), options: cats, required: false, value: tv?.limits?.[1]?.category_id ?? '' },
      { name: 'r2', label: t('其他限制二：比例上限（%）'), type: 'number', required: false, value: tv?.limits?.[1] ? String(num(tv.limits[1].ratio) * 100) : '' }],
    run: (v) => (tv ? saveForm('budget_tier', tv.id, a.fields, v, tierVals) : rpc('save_budget_tier', { id: null, year, ...tierVals(v) })) }; return a; };
  // 数字格点开就改：f 是原表单里的那一格，只存这一格
  const cell = (col: string, name: string, text: React.ReactNode, f: Field, on: boolean, save: (v: Record<string, string>) => Promise<unknown>, hint?: string) =>
    <Cell right={f.type === 'number'} col={`plan-${col}`} name={name} label={f.label} text={text} hint={hint} fields={on ? () => [f] : undefined} save={(v) => save(v).then(reload)} />;
  const srcCell = (p: FundProject, k: 'amount' | 'note', text: React.ReactNode) => { const s = sources.find((x) => x.fund_project_id === p.id), a = sourceAct(p); if (k === 'note' && !s) return text;   // 没计入的先填金额
    return cell(`src-${k}`, p.name, text, a.fields.find((f) => f.name === k)!, editable, (v) => saveEdit('budget_source', `${year}|${p.id}`, { amount: s ? String(num(s.amount)) : '', note: s?.note }, { amount: s ? String(num(s.amount)) : '', note: s?.note, ...v }), k === 'amount' ? a.hint : undefined); };
  const modCell = (m: BudgetModule, k: 'amount' | 'note', text: React.ReactNode) => cell(`mod-${k}`, m.name, text, moduleAct(m).fields.find((f) => f.name === k)!, editable, (v) => saveEdit('budget_module', m.id, { amount: String(num(m.amount)), note: m.note }, { amount: String(num(m.amount)), note: m.note, ...v }));
  const tierCell = (tv: BudgetTier, k: 'name' | 'amount' | 'slots', text: React.ReactNode) => cell(`tier-${k}`, tv.name, text, tierAct(tv).fields.find((f) => f.name === k)!, editable, (v) => saveEdit('budget_tier', tv.id, { [k]: k === 'name' ? tv.name : String(num(tv[k])) }, { [k]: k === 'slots' ? String(Math.round(Number(v[k]))) : v[k] }), k === 'name' ? undefined : tierAct(tv).hint);
  const del = (title: string, run: () => Promise<unknown>): Act => ({ title, label: t('删除'), danger: true, fields: [], hint: t('删除后不可恢复。'), run });

  const decideAct = (k: TierPick): Act => ({
    title: t('定档：{project_name}', { project_name: k.project_name }), label: t('定档'),
    hint: t('申请「{0}」，已提交明细合计 {1}{2}。申请理由：{3}。所定档次的名额未满、明细符合该档的金额和限制方可定档；需调整明细的，由财务岗退回该课题的明细。', { 0: tierOf(k.tier_id)?.name ?? '', 1: money(k.total), 2: k.drafts > 0 ? t('，另有 {drafts} 份预算尚未提交', { drafts: k.drafts }) : '', 3: k.reason ?? t('未填写') }),
    fields: [{ name: 'tier', label: t('评定的档次'), value: k.decided_tier_id ?? k.tier_id, options: tiers.map((tv): [string, string] => [tv.id, t('{name}：{0}，名额 {slots}，已评 {decided}', { name: tv.name, 0: money(tv.amount), slots: tv.slots, decided: tv.decided })]) },
      { name: 'note', label: t('说明（选填）'), type: 'area', required: false, value: k.decide_note ?? '' }],
    run: (v) => rpc('decide_tier', { year, project: k.project_id, tier: v.tier, note: v.note || null }) });

  const segs: Seg[] = [...modules.map((m, i): Seg => ({ cls: `${i % 2 ? 'sy1' : 'sy0'} big`, value: num(m.amount), text: m.name, tip: t('课题「{name}」由方案直接确定 {0}，占总预算 {1}', { name: m.name, 0: money(m.amount), 1: pct(num(m.amount), total) }) })),
    ...tiers.map((tv, i): Seg => ({ cls: `u${i % 3} big`, value: num(tv.amount) * tv.slots, text: t('{name} {slots} 个', { name: tv.name, slots: tv.slots }), tip: t('「{name}」每个课题 {0} × {slots} 个名额，合计 {1}', { name: tv.name, 0: money(tv.amount), slots: tv.slots, 1: money(num(tv.amount) * tv.slots) }) })),
    ...(room > 0 ? [{ cls: 'hatch big', value: room, text: t('未分配'), tip: t('未分配 {0}', { 0: money(room) }) }] : [])];
  const rejectAct = (k: TierPick): Act => ({
    title: t('不予通过：{project_name}', { project_name: k.project_name }), label: t('不予通过'), danger: true,
    hint: t('{0}申请，申请「{1}」。{2}', { 0: KIND[k.kind], 1: tierOf(k.tier_id)?.name ?? '', 2: k.kind === 'new' ? t('立项不予通过的，评定完成后课题不成立。') : t('延续不予通过的，课题保留，本年度没有预算。') }),
    fields: [{ name: 'note', label: t('不予通过的原因'), type: 'area', value: k.rejected ? k.decide_note ?? '' : '' }],
    run: (v) => rpc('reject_tier', { year, project: k.project_id, note: v.note }) });
  const btn = (label: string, a: Act, cls = 'sm ghost') => <button className={a.danger ? `${cls} danger` : cls} onClick={() => setAct(a)}>{label}</button>;

  const dialog = act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
    onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />;
  if (part === 'decide') return <>{y.stage === 'declare' ? decideCard() : resultCard()}{dialog}</>;
  // 03 评定完成后：只读的结果摘要。几个立项、延续，各定什么档，几个不予通过，由中心负责人确认评定完成；撤回的条件不变
  function resultCard() {
    if (!(staff || recorder)) return null;
    const rejected = picks.filter((k) => k.rejected);
    const byTier = tiers.map((tv) => ({ tv, ks: picks.filter((k) => !k.rejected && k.decided_tier_id === tv.id) })).filter((x) => x.ks.length > 0);
    return (
      <section className="card" id="decide-result">
        <h3>{t('评定结果')} <Badge tone="ok">{t('评定完成')}</Badge></h3>
        {picks.length === 0 ? <Empty>{t('{year} 年度没有课题申请档次。', { year })}</Empty> : <>
          <ul>
            <li>{t('{0} 个立项申请、{1} 个延续申请，共 {2} 个课题。', { 0: picks.filter((k) => k.kind === 'new').length, 1: picks.filter((k) => k.kind === 'renew').length, 2: picks.length })}</li>
            {byTier.map(({ tv, ks }) => <li key={tv.id}>{t('定为「{name}」（{0}）{1} 个：{2}', { name: tv.name, 0: money(tv.amount), 1: ks.length, 2: ks.map((k) => k.project_name).join(t('、')) })}</li>)}
            <li>{rejected.length > 0 ? t('不予通过 {0} 个：{1}', { 0: rejected.length, 1: rejected.map((k) => k.project_name).join(t('、')) }) : t('没有不予通过的课题。')}</li>
            <li>{tn('中心负责人已确认评定完成。定上限、核算在「{0}」办。', { 0: <a href={yearHref(year, '04')}>{t('第 04 步 · 核算')}</a> })}</li>
          </ul>
          <div className="scroll"><table className="tight">
            <thead><tr><th>{t('课题')}</th><th>{t('类别')}</th><th>{t('负责人')}</th><th>{t('评定结果')}</th><th>{t('评定人')}</th></tr></thead>
            <tbody>{picks.map((k) => { const d = tierOf(k.decided_tier_id); return (
              <tr key={k.project_id}><td><a href={topicHref(k.project_id, 'budget', year)}>{k.project_name}</a></td><td>{KIND[k.kind] ?? '—'}</td><td>{k.owner_name ?? '—'}</td>
                <td>{k.rejected ? <Badge tone="bad">{t('不予通过')}</Badge> : d ? <>{d.name}<span className="sub2">{money(d.amount)}</span></> : '—'}</td>
                <td>{k.decided_by_name ?? '—'}</td></tr>); })}</tbody>
          </table></div>
        </>}
        {director && y.stage === 'fixed' && <div className="actions" style={{ justifyContent: 'flex-start' }}>
          <button className="sm ghost" onClick={() => setAct({ title: t('撤回评定完成'), label: t('撤回'), danger: true, fields: [], hint: t('回到评定阶段，各课题的上限和核定数一并撤销。已有预算行下达到经费卡的不得撤回。'), run: () => rpc('unsettle_tiers', { year }) })}>{t('撤回评定完成')}</button></div>}
      </section>
    );
  }
  function decideCard() { return (staff || recorder) && published && (
        <section className="card">
          <h3>{t('评定')} <span className="h3sub">{picks.filter((k) => k.kind === 'new').length} {tn('个立项申请、{length} 个延续申请，{0} 个已录入结果', { length: picks.filter((k) => k.kind === 'renew').length, 0: picks.length - undecided })}</span></h3>
          <p className="hint">{t('评定只评课题，由中心负责人决定；全部定完后确认评定完成，转入下达。研究单元不参加评定。')}</p>
          {picks.length === 0 ? <Empty>{t('尚无课题申请档次。')}</Empty> : (
            <div className="scroll"><table>
              <thead><tr><th>{t('课题')}</th><th>{t('类别')}</th><th>{t('负责人')}</th><th>{t('申请的档次')}</th><th className="r">{t('明细合计')}</th><th>{t('限制')}</th><th>{t('评定结果')}</th>{director && y.stage === 'declare' && <th />}</tr></thead>
              <tbody>{picks.map((k) => { const tv = tierOf(k.tier_id), d = tierOf(k.decided_tier_id); return (
                <tr key={k.project_id}><td className="wrap" style={{ minWidth: 260 }}><a href={topicHref(k.project_id, 'budget', year)}>{k.project_name}</a>{k.reason && <div className="sub2" style={{ marginLeft: 0, whiteSpace: 'pre-wrap' }}>{k.reason}</div>}</td><td>{k.kind === 'new' ? <Badge tone="pri">{t('立项')}</Badge> : <Badge>{t('延续')}</Badge>}{k.kind === 'new' && k.units > 0 && <div className="sub2" style={{ marginLeft: 0 }}>{k.units} {t('个研究单元')}</div>}</td><td>{k.owner_name ?? '—'}</td>
                  <td>{tv?.name}<span className="sub2">{tv ? money(tv.amount) : ''}</span></td><td className="r">{money(k.total)}{k.drafts > 0 && <div className="sub2" style={{ marginLeft: 0 }}>{tn('另有 {drafts} 份未提交', { drafts: k.drafts })}</div>}</td>
                  <td className="wrap">{k.violation ? <Badge tone="bad">{k.violation}</Badge> : <Badge tone="ok">{t('符合')}</Badge>}</td>
                  <td className="wrap" style={{ minWidth: 220 }}>{k.rejected ? <><Badge tone="bad">{t('不予通过')}</Badge><div className="sub2" style={{ marginLeft: 0 }}>{[k.decided_by_name, k.decide_note].filter(Boolean).join(' · ')}</div></> : d ? <><Badge tone="ok">{d.name}</Badge><div className="sub2" style={{ marginLeft: 0 }}>{[k.decided_by_name, k.decide_note].filter(Boolean).join(' · ')}</div></> : <Badge tone="warn">{t('待评定')}</Badge>}</td>
                  {director && y.stage === 'declare' && <td className="r"><div className="acts">{btn(d || k.rejected ? t('改为定档') : t('定档'), decideAct(k), d || k.rejected ? 'sm ghost' : 'sm')}{!k.rejected && btn(t('不予通过'), rejectAct(k))}
                    {(d || k.rejected) && btn(t('撤销'), { title: t('撤销已录入的评定结果：{project_name}', { project_name: k.project_name }), label: t('撤销'), danger: true, fields: [], run: () => rpc('decide_tier', { year, project: k.project_id, tier: null, note: null }) })}</div></td>}</tr>); })}</tbody>
            </table></div>
          )}
          {director && y.stage === 'declare' && picks.length > 0 && <div className="actions" style={{ justifyContent: 'flex-start' }}>
            {!inToolbar && <button className="sm" disabled={undecided > 0} title={undecided > 0 ? t('全部课题的评定结果录入后方可办理') : undefined} onClick={() => setAct({ title: t('{year} 年度评定完成，转入核算', { year }), label: t('确认'),
              hint: t('{length} 个课题的评定结果已全部录入。确认后：定档的课题档次金额成为年度上限，已提交的明细成为核定的预算行；立项通过的课题正式成立，立项未通过的不成立；延续未通过的课题保留，本年度没有预算；财务岗随后在第 04 步逐个课题核算到经费卡。尚未提交的预算不带入。', { length: picks.length }), fields: [], run: () => rpc('settle_tiers', { year }) })}>{t('评定完成，转入核算')}</button>}
            {undecided > 0 && <span className="sub2">{tn('尚有 {undecided} 个课题的评定结果未录入。', { undecided })}</span>}</div>}
          {director && y.stage === 'fixed' && <div className="actions" style={{ justifyContent: 'flex-start' }}>
            <button className="sm ghost" onClick={() => setAct({ title: t('撤回评定完成'), label: t('撤回'), danger: true, fields: [], hint: t('回到评定阶段，各课题的上限和核定数一并撤销。已有预算行下达到经费卡的不得撤回。'), run: () => rpc('unsettle_tiers', { year }) })}>{t('撤回评定完成')}</button>
            {!part && <a className="btn sm" href={yearHref(year, '04')}>{t('前往核算')}</a>}</div>}
        </section>
      ); }

  return (
    <div className="wb obj">
      <ObjHead crumb={part ? <>{t('第 01 步 · 方案')}</> : <>{staff ? t('财务 › 年度预算 › 方案') : t('课题 › 年度档次')}{years.length > 1 && <> · {years.map((n) => <a key={n.year} href={yearHref(n.year, '01')} style={{ marginLeft: 8, fontWeight: n.year === year ? 600 : 400 }}>{n.year}</a>)}</>}</>}
        eyebrow={t('年度预算 · {year} 年度 · {0}', { year, 0: published ? t('方案已批准{0}', { 0: plan?.plan_by_name ? t('（{plan_by_name}）', { plan_by_name: plan.plan_by_name }) : '' }) : t('方案编制中') })} title={t('{year} 年度预算', { year })}
        badge={y.stage === 'declare' ? <Badge tone={published ? 'pri' : 'warn'}>{published ? t('课题申请与评定中') : t('方案编制中')}</Badge> : <Badge tone="ok">{y.stage === 'closed' ? t('已决算') : y.stage === 'issued' ? t('已下达，执行中') : t('评定完成，待下达')}</Badge>}
        label={staff ? t('年度总预算') : t('档次合计')} value={staff ? total : tierSum}
        chart={staff ? (segs.length > 0 ? <Track cap={t('总预算的去向 · 直接确定金额的课题、各档次与未分配')} segs={segs} /> : <Empty>{t('尚未测算总预算。')}</Empty>)
          : tiers.length > 0 ? <Track cap={t('各档次 · 金额 × 名额')} segs={tiers.map((tv, i): Seg => ({ cls: `u${i % 3} big`, value: num(tv.amount) * tv.slots, text: t('{name} {slots} 个', { name: tv.name, slots: tv.slots }), tip: t('「{name}」每个课题 {0}，名额 {slots}', { name: tv.name, 0: money(tv.amount), slots: tv.slots }) }))} legend /> : <Empty>{t('档次方案尚未批准公布。')}</Empty>}
        facts={staff ? [[t('直接确定金额的课题'), money(modSum)], [t('可按档次分配'), money(total - modSum)], [t('档次合计'), money(tierSum)], [t('未分配'), money(room), room < 0], [t('已申请课题'), t('{length} 个', { length: picks.length })]]
          : [[t('档次'), t('{length} 档', { length: tiers.length })], [t('名额'), t('{0} 个', { 0: tiers.reduce((tv, x) => tv + x.slots, 0) })], [t('申报截止'), day(y.due_date)]]}
        actions={director && y.stage === 'declare' ? (published
          ? <button className="sm ghost" onClick={() => setAct({ title: t('撤回批准'), label: t('撤回'), danger: true, fields: [], hint: t('撤回后财务岗可继续修改总预算、直接确定金额的课题和档次。已有课题申请档次的不得撤回。'), run: () => rpc('publish_budget_plan', { year, on: false }) })}>{t('撤回批准')}</button>
          : inToolbar ? undefined : <button className="sm" onClick={() => setAct({ title: t('批准 {year} 年度预算方案', { year }), label: t('批准'), fields: [], hint: t('总预算 {0}，直接确定金额的课题合计 {1}，档次合计 {2}，未分配 {3}。批准后向各课题公布档次，课题即可申请。', { 0: money(total), 1: money(modSum), 2: money(tierSum), 3: money(room) }), run: () => rpc('publish_budget_plan', { year, on: true }) })}>{t('批准方案')}</button>) : undefined} />
      {!part && <BudgetFlow y={y} staff={staff} plan={plan} sources={sources} modules={modules} tiers={tiers} picks={picks} />}

      {staff && (
        <section className="card">
          <h3>{t('测算依据')} <span className="h3sub">{t('明年各项目可用的经费；财务岗填「计入总预算」一栏')}</span></h3>
          {funds.length === 0 ? <Empty>{tn('暂无在执行的项目。请先在「{0}」中建立项目。', { 0: <a href="#/funds">{t('项目管理')}</a> })}</Empty> : (
            <div className="scroll"><table>
              <thead><tr><th>{t('项目')}</th><th className="r">{t('额度剩余（可申请下达）')}</th><th className="r">{t('在用经费卡预计结余')}</th><th>{t('经费卡到期处理')}</th><th className="r">{t('计入总预算')}</th><th>{t('说明')}</th></tr></thead>
              <tbody>{funds.map((p) => { const s = sources.find((x) => x.fund_project_id === p.id); return (
                <tr key={p.id}><td><a href={`#/fund/${p.id}`}>{p.name}</a></td><td className="r">{p.quota != null ? money(Math.max(num(p.quota) - num(p.granted), 0)) : <span className="sub2">{t('未填额度')}</span>}</td>
                  <td className="r">{money(liveLeft(p))}</td><td>{END_RULE[p.end_rule]}</td><td className="r">{srcCell(p, 'amount', s ? <b>{money(s.amount)}</b> : editable ? '' : '—')}</td><td className="wrap">{srcCell(p, 'note', s?.note || (s && editable ? '' : '—'))}</td></tr>); })}</tbody>
              <tfoot><tr><th scope="row">{t('年度总预算')}</th><td /><td /><td /><td className="r">{money(total)}</td><td /></tr></tfoot>
            </table></div>
          )}
        </section>
      )}

      {staff && (
        <section className="card">
          <h3>{t('直接确定金额的课题')} <span className="h3sub">{t('中心公共开支这样的课题，金额由方案直接确定，从总预算中先行扣除，不参加档次评定')}</span></h3>
          {modules.length === 0 ? <Empty>{t('尚未给任何课题直接确定金额。')}</Empty> : (
            <table><thead><tr><th>{t('课题')}</th><th>{t('负责人')}</th><th className="r">{t('金额')}</th><th className="r">{t('已提交明细')}</th><th>{t('说明')}</th>{editable && <th />}</tr></thead>
              <tbody>{modules.map((m) => <tr key={m.id}><td><a href={topicHref(m.project_id, 'budget', year)}>{m.name}</a><div className="sub2">{m.code}</div></td><td>{m.owner_name ?? <span className="sub2">{t('未指定')}</span>}</td><td className="r">{modCell(m, 'amount', money(m.amount))}</td><td className="r">{num(m.used) > 0 ? money(m.used) : '—'}</td><td className="wrap">{modCell(m, 'note', m.note || (editable ? '' : '—'))}</td>
                {editable && <td className="r"><div className="acts">{btn(t('移出'), del(t('移出方案：{name}', { name: m.name }), () => rpc('save_budget_module', { id: m.id, year, project: m.project_id, amount: null, note: null })))}</div></td>}</tr>)}</tbody>
              <tfoot><tr><th scope="row">{t('扣除后可按档次分配')}</th><td /><td className="r">{money(total - modSum)}</td><td /><td />{editable && <td />}</tr></tfoot></table>
          )}
          {editable && <div className="actions" style={{ justifyContent: 'flex-start' }}>{btn(t('直接确定课题的金额'), moduleAct(), 'sm')}</div>}
        </section>
      )}

      <section className="card">
        <h3>{t('档次')} <span className="h3sub">{staff ? t('各档「金额 × 名额」合计不得超过可分给课题的数') : t('每个课题申请一个档次')}</span></h3>
        {tiers.length === 0 ? <Empty>{staff ? t('尚未编制档次。') : t('档次方案尚未批准公布。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('档次')}</th><th className="r">{t('每个课题')}</th><th className="r">{t('名额')}</th><th className="r">{t('小计')}</th><th>{t('限制')}</th><th className="r">{t('每个课题的实际币')}</th><th className="r">{t('已申请')}</th><th className="r">{t('已评定')}</th>{editable && <th />}</tr></thead>
            <tbody>{tiers.map((tv) => <tr key={tv.id}><td>{tierCell(tv, 'name', tv.name)}</td><td className="r">{tierCell(tv, 'amount', money(tv.amount))}</td><td className="r">{tierCell(tv, 'slots', tv.slots)}</td><td className="r">{money(num(tv.amount) * tv.slots)}</td><td className="wrap">{limitText(tv)}</td>
              <td className="r">{cell('tier-token', tv.name, tok(tv.id) != null ? num(tok(tv.id)).toLocaleString(LOCALE) : finance || director ? '' : <span className="sub2">{t('未定')}</span>,
                { name: 'amount', label: t('每个课题的实际币'), type: 'number', required: false, value: tok(tv.id) != null ? String(num(tok(tv.id))) : '' }, finance || director,
                (v) => saveEdit('budget_tier', tv.id, { token_amount: tok(tv.id) != null ? String(num(tok(tv.id))) : '' }, { token_amount: v.amount }), t('实际币按课题、按档次发，代表资源使用权（算力、设备、授权），与金额分开记，不是钱。目前是试行期，只记数量；资源标价和扣减待存量资源盘清后启用。'))}</td>
              <td className="r">{tv.picked}</td><td className="r">{tv.decided}{tv.decided >= tv.slots && <> <Badge>{t('已评满')}</Badge></>}</td>
              {editable && <td className="r"><div className="acts">{btn(t('改限制'), tierAct(tv))}{btn(t('删除'), del(t('删除档次：{name}', { name: tv.name }), () => rpc('save_budget_tier', { id: tv.id, year, name: tv.name, amount: null, slots: null })))}</div></td>}</tr>)}</tbody>
            <tfoot><tr><th scope="row">{t('合计')}</th><td /><td className="r">{tiers.reduce((s, tv) => s + tv.slots, 0)}</td><td className="r">{money(tierSum)}</td><td /><td className="r">{tiers.some((tv) => tok(tv.id) != null) ? tiers.reduce((s, tv) => s + num(tok(tv.id) ?? 0) * tv.slots, 0).toLocaleString(LOCALE) : ''}</td><td /><td />{editable && <td />}</tr></tfoot>
          </table></div>
        )}
        {editable && <div className="actions" style={{ justifyContent: 'flex-start' }}>{btn(t('新增档次'), tierAct(), 'sm')}</div>}
        {finance && y.stage === 'declare' && published && <p className="hint">{t('方案已批准。如需修改总预算、直接确定金额的课题或档次，请中心负责人先撤回批准。')}</p>}
        {published && y.stage === 'declare' && <p className="hint">{tn('立项与延续申请在「{0}」中提交。评定只评课题；研究单元不参加评定，全年随时可以在「{1}」中申请。', { 0: <a href="#/apply">{t('研究 › 立项')}</a>, 1: <a href="#/research/apply">{t('研究单元申请')}</a> })}</p>}
      </section>

      {!part && decideCard()}

      {!published && !staff && <section className="card"><Empty>{year} {tn('年度的预算方案正在编制，批准后在此公布档次，届时可在「立项与延续申请」中为本人负责的课题申请立项或延续。今日 {0}。', { 0: today() })}</Empty></section>}

      {dialog}
    </div>
  );
}
