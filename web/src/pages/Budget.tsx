import { useRef, useState, type ReactNode } from 'react';
import { saveEdit, saveForm } from '../finedit';
import { Cell } from '../native/finance/legacyCell';
import { NewLineRow } from './BudgetLineRow';
import { useSteady } from './steady';
import './account.css';
import { rpc, useViews, type BudgetCategory, type BudgetLine, type BudgetModule, type BudgetPlan, type BudgetSource, type BudgetStage, type BudgetTier, type BudgetYear, type Card, type Me, type ModuleTopic, type Project, type ProjectBudget, type ResourcePick, type TierPick } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, Tile, budgetYearStart, day, lineQN, money, num, today, type Field } from '../ui';
import { IssuePanel } from './Issue';
import { BudgetFlow, flowState } from './BudgetFlow';
import { amt, parse } from './Import';
import { t, tn, LOCALE } from '../i18n';
import { topicHref, yearHref } from '../nav';

interface Act { title: string; hint?: ReactNode; fields: Field[]; submitLabel?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

// 整表导入：一行一条预算行，列依次是 科目、用途、四期金额（和下载的模板同一个格式）。
// 从 Excel 复制来的是制表符分隔、模板是逗号分隔，两种都读。表头行、四期金额都空（或都写 0）的行不导入。
// 要求和报错的文字由 pasteRules / pasteRows 出，页面照它们显示，test/budget-paste.test.mjs 照它们核对。
export interface PasteRow { line: number; cat: string; name: string; purpose: string; q: number[] }
export interface PasteBad { line: number; why: string }
export function pasteRows(text: string, cats: { id: string; name: string; active: boolean }[]): { rows: PasteRow[]; bad: PasteBad[] } {
  const byName = new Map(cats.filter((c) => c.active).map((c) => [c.name.trim(), c.id]));
  const head = t('科目');   // 模板第一列的表头，中文、英文界面的模板都认
  const rows: PasteRow[] = [], bad: PasteBad[] = [];
  parse(text).forEach((r, i) => {
    const line = i + 1;     // 粘贴内容里的第几行，表头也算一行，和 Excel 里看到的行号对得上
    const name = (r[0] ?? '').trim(), purpose = (r[1] ?? '').trim();
    if (name === head || name === '科目') return;                 // 表头行
    const q = [2, 3, 4, 5].map((k) => ((r[k] ?? '').trim() ? amt(r[k]) : 0));
    if (q.every((x) => x === 0)) return;                          // 四期金额都没填：不导入
    const cat = byName.get(name), notNum = q.findIndex((x) => x == null);
    const why = !cat ? t('预算科目「{name}」不在预算科目中，须与中台的科目同名', { name })
      : notNum >= 0 ? t('金额「{0}」不是数字', { 0: (r[notNum + 2] ?? '').trim() })
      : q.some((x) => Number(x) < 0) ? t('金额不能为负')
      : !purpose ? t('未填写用途') : '';
    if (why) bad.push({ line, why }); else rows.push({ line, cat: cat!, name, purpose, q: q as number[] });
  });
  return { rows, bad };
}
export function pasteRules(qn: string[], cats: { name: string; active: boolean; sort: number }[]): string[] {
  const names = cats.filter((c) => c.active).sort((a, b) => a.sort - b.sort).map((c) => c.name);
  return [
    t('一行一条预算行，每行依次填六格：科目、用途、{0}。例：{1}　买服务器　0　12000　0　0（不用的季度填 0 或留空）。', { 0: qn.join(t('、')), 1: names[0] ?? t('科目') }),
    t('科目须与中台的预算科目一字不差：{0}。用途必填；金额按元填，可带千分位，不能为负。', { 0: names.join(t('、')) }),
    t('在 Excel 里连表头一起选中复制；表头行、四期金额都空或都是 0 的行不导入。导入只往后追加，不改已填的行；导入的行没有资源计划，要买设备或接口额度的，导入后点这一行的「修改」补填。'),
  ];
}

// 年度预算走到第几步：1 编方案、课题申请和评定，3 评定完成待下达，4 以后是执行和决算（2 是旧流程里报学校的几步，现已不用）
export const STEP_OF: Record<BudgetStage, number> = { declare: 1, summary: 2, approved: 2, applied: 2, granted: 3, fixed: 3, issued: 4, closed: 7 };
export const STAGE_TEXT: Record<BudgetStage, string> = {
  declare: t('方案编制与课题申请中'), summary: t('财务岗汇总中'), approved: t('已批准，待报学校'), applied: t('已报学校，待批复'),
  granted: t('学校已批复，核定中'), fixed: t('评定完成，核算中'), issued: t('已下达，执行中'), closed: t('已决算'),
};
export const KIND: Record<Project['kind'], string> = { project: t('课题'), public: t('中心公共开支') };
const PB: Record<ProjectBudget['status'] | 'none', [string, string]> = { none: [t('未填报'), ''], draft: [t('填报中'), 'warn'], submitted: [t('已提交'), 'ok'], returned: [t('已退回'), 'bad'] };
const Q = ['q1', 'q2', 'q3', 'q4'] as const;
const opt = (v: string | null) => (v == null ? '—' : money(v));

// 预算编制：各课题、研究单元在这里填年度预算的明细。流程是：财务岗测算总预算、编档次，中心负责人批准方案；
// 课题申请档次并提交明细（明细须符合所选档次的金额和限制）；中心负责人定档；定完后档次即上限、明细即核定的预算行，再下达到经费卡。
// 方案和评定在「总预算与档次」办，这一页办明细和下达。
// part：嵌在「财务 › 年度预算」一页里时只出其中一块——detail 是第 02 步（本阶段工作、核对、按科目汇总、各课题的明细），issue 是第 04 步的核算，school 是第 06 步登记学校下达。
// only：课题页「预算」一栏（第二轮整理第 3 步）只出这个课题（连同下面单独编过预算的研究单元）的明细，课题负责人在这里填、改、提交；按钮和权限与原来一样。
// 不传 part、only 的是原来的整页（#/budget）；现在只有财务岗、中心负责人会从旧地址经过，随即转到年度预算，其他人转到课题页。
export function BudgetPage({ me, start, part, only }: { me: Me; start: string; part?: 'detail' | 'issue' | 'school'; only?: string }) {
  const staff = can(me, 'budget.compile');
  const director = can(me, 'budget.approve');
  const { data, error, reload } = useViews<{ years: BudgetYear[]; projects: Project[]; cats: BudgetCategory[]; budgets: ProjectBudget[]; lines: BudgetLine[]; cards: Card[]; picks: ResourcePick[]; sopen: { year: number; project_id: string; can_withdraw: boolean }[];
    plans: BudgetPlan[]; sources: BudgetSource[]; modules: BudgetModule[]; tiers: BudgetTier[]; tpicks: TierPick[]; mtopics: ModuleTopic[] }>({
    plans: ['budget_plan'], sources: ['budget_source'], modules: ['budget_module'], tiers: ['budget_tier'], tpicks: ['tier_pick'], mtopics: ['module_topic'],
    years: ['budget_year'], projects: ['project'], cats: ['budget_category'], budgets: ['project_budget'], lines: ['budget_line'], cards: ['card'], picks: ['resource_pick'],
    sopen: ['special_budget_open'],
  });
  const steady = useSteady();
  const tail = useRef<Record<string, boolean>>({});   // 表尾填了还没加上的课题
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const D = data;   // 下面 card() 里用
  const years = data.years.map((y) => y.year).sort((a, b) => b - a);
  const next = Number(today().slice(0, 4)) + 1;
  const openAct = (y?: BudgetYear): Act => ({
    title: y ? t('修改 {year} 年度预算申报截止日', { year: y.year }) : t('启动新年度预算'), submitLabel: y ? t('保存') : t('启动'), hint: t('启动后，财务岗在「总预算与档次」中测算总预算、编档次，中心负责人批准方案；截止日前各课题申请档次并提交明细，由中心负责人评定。'),
    fields: [...(y ? [] : [{ name: 'year', label: t('年度'), type: 'number', value: String(next) } as Field]), { name: 'due', label: t('申报截止日'), type: 'date', value: y ? day(y.due_date) : '' }],
    run: (v) => rpc('open_budget_year', { year: y?.year ?? Math.round(Number(v.year)), due_date: v.due }).then(reload),
  });
  const dialog = act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={act.run} onClose={() => setAct(null)} />;
  if (years.length === 0) return only ? null : (
    <>
      {part ? null : <div className="top"><h2>{t('预算编制')}</h2>{staff && <button onClick={() => setAct(openAct())}>{tn('启动 {next} 年度预算', { next })}</button>}</div>}
      <Empty>{t('暂无已启动的年度预算。')}{staff ? t('启动后先在「总预算与档次」中编制预算方案，方案批准后各课题申请档次并在此填报明细。') : t('财务岗启动后，在此填报明细。')}</Empty>
      {dialog}
    </>
  );
  const year = years.includes(Number(start)) ? Number(start) : years[0];
  const y = data.years.find((x) => x.year === year)!;
  const QN = lineQN(year);   // 预算行四个季度的名字，2027 年度起按中心季度（11–1 月为第1季度）
  const step = STEP_OF[y.stage];
  const cat = new Map(data.cats.map((c) => [c.id, c]));
  const lines = steady(data.lines.filter((l) => l.year === year));
  const budget = new Map(data.budgets.filter((b) => b.year === year).map((b) => [b.project_id, b]));
  // 本人负责的研究单元：研究单元不设预算行，在页上指明由所属课题的负责人填报
  const myUnits = data.projects.filter((p) => p.layer === 'paper' && p.active && p.owner_id === me.id && !budget.has(p.id));
  const projects = data.projects.filter((p) => (p.layer !== 'paper' || budget.has(p.id)) && (p.active || budget.has(p.id)))
    .sort((a, b) => Number(a.kind === 'public') - Number(b.kind === 'public') || a.code.localeCompare(b.code));
  const inSum = (l: BudgetLine) => budget.get(l.project_id)?.status === 'submitted';
  const tot = (rows: BudgetLine[], k: 'declared' | 'applied' | 'fixed' | typeof Q[number]) => rows.reduce((s, l) => s + num(l[k]), 0);
  const summed = lines.filter(inSum);
  const submitted = projects.filter((p) => budget.get(p.id)?.status === 'submitted').length;
  // 新流程：方案、档次、申请和评定
  const plan = data.plans.find((x) => x.year === year);
  const tiers = data.tiers.filter((tv) => tv.year === year), tpicks = data.tpicks.filter((k) => k.year === year);
  const modules = data.modules.filter((m) => m.year === year), sources = data.sources.filter((x) => x.year === year);
  const flow = flowState(y, plan, modules, tiers, tpicks);
  const legacy = ['summary', 'approved', 'applied', 'granted'].includes(y.stage);   // 旧流程里报学校的几步，只为已有的年度保留
  const tierOf = (id: string | null) => tiers.find((tv) => tv.id === id);
  // 某个课题或研究单元所属课题的档次情况
  const topicInfo = (p: Project) => {
    const big = p.parent_id ?? p.id;
    const filled = tot(lines.filter((l) => { const q = data.projects.find((x) => x.id === l.project_id); return l.project_id === big || q?.parent_id === big; }), 'declared');
    const direct = data.mtopics.find((m) => m.year === year && m.project_id === big);
    const k = tpicks.find((x) => x.project_id === big);
    return { big, filled, direct, k };
  };
  const go = (action: string, extra: Record<string, unknown> = {}) => rpc('advance_budget_year', { year, action, amount: null, on_date: null, ...extra }).then(reload);

  const resOpts = (p: Project) => data.picks.filter((r) => p.kind !== 'public' || r.kind === 'asset').map((r): [string, string] => [r.id, `${r.kind === 'api' ? t('接口额度') : t('资产')} · ${r.name}${r.unit ? t('（{unit}）', { unit: r.unit }) : ''}`]);
  const planText = (l: BudgetLine) => `${l.resource_name} ${num(l.plan_qty).toLocaleString(LOCALE)}${l.resource_unit ? ` ${l.resource_unit}` : ''}`;
  // 一行现在的各格：没选资源的，数量不算
  const planVals = (v: Record<string, string>) => ({ resource_id: v.resource, plan_qty: v.resource ? v.plan_qty : '' });
  const lineVals = (v: Record<string, string>) => ({ category_id: v.category, purpose: v.purpose, q1: v.q1 || '0', q2: v.q2 || '0', q3: v.q3 || '0', q4: v.q4 || '0', ...planVals(v) });
  const planFields = (p: Project, l?: BudgetLine): Field[] => [
    { name: 'resource', label: p.kind === 'public' ? t('该预算行拟配置的公共设备（线下的人领用；不涉及的留空）') : t('该预算行拟使用的资源（接口额度、设备；不涉及的留空）'), options: resOpts(p), required: false, value: l?.resource_id ?? '' },
    { name: 'plan_qty', label: t('全年计划数量（已选资源时必填）'), type: 'number', required: false, value: l?.plan_qty != null ? String(num(l.plan_qty)) : '' }];
  const planAct = (p: Project, l: BudgetLine): Act => ({
    title: t('资源计划：{name} · {purpose}', { name: p.name, purpose: l.purpose }), submitLabel: t('保存'),
    hint: t('预算提交后，资源计划仅财务岗可调整，一般在季度复盘时修改。数量不得低于已申请数量；已有申请的计划不得取消或更换资源。'),
    fields: planFields(p, l), run: async (v) => { await saveForm('budget_line', l.id, planFields(p, l), v, planVals); reload(); },
  });
  const lineAct = (p: Project, l?: BudgetLine): Act => { const a: Act = {
    title: l ? t('修改预算行：{name}', { name: p.name }) : t('新增预算行：{name}', { name: p.name }), hint: t('按三个月一期填报。金额填入实际使用的期次，不使用的期次留空。该预算行用于购置接口额度、设备或耗材的，须同时填写资源和全年计划数量：此后的资源申请只能关联到有资源计划的预算行，数量不得超过计划。'),
    fields: [{ name: 'category', label: t('科目'), options: data.cats.filter((c) => c.active || c.id === l?.category_id).sort((a, b) => a.sort - b.sort).map((c) => [c.id, c.name]), value: l?.category_id },
      { name: 'purpose', label: t('用途'), value: l?.purpose },
      ...Q.map((k, i): Field => ({ name: k, label: t('{0}（元）', { 0: QN[i] }), type: 'number', required: false, value: l && num(l[k]) > 0 ? String(num(l[k])) : '' })),
      ...planFields(p, l)],
    submitLabel: t('保存'),
    run: async (v) => {
      if (v.resource && !(Number(v.plan_qty) > 0)) throw new Error(t('已选资源时须填写全年计划数量。'));
      if (l) { await saveForm('budget_line', l.id, a.fields, v, lineVals); reload(); return; }
      const id = await rpc('save_budget_line', { id: null, year, project_id: p.id, category_id: v.category, purpose: v.purpose, q1: v.q1 || 0, q2: v.q2 || 0, q3: v.q3 || 0, q4: v.q4 || 0 });
      try { if (v.resource) await rpc('set_line_resource', { line_id: id, resource_id: v.resource, qty: v.plan_qty }); } finally { reload(); }
    },
  }; return a; };
  // 整表粘贴：一行一条预算，列依次是 科目、做什么用、四期金额；和下载的模板同一个格式。
  // 模板的表头用 t('科目')、t('用途') 拼，导入时照同一套名字认表头，中英文界面的模板都对得上。
  // 用 Blob 下载：data: 链接在部分浏览器（含飞书内置浏览器）里会被拦截而下不来
  const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const downloadTemplate = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    const text = `\uFEFF${[t('科目'), t('用途'), ...QN].join(',')}\n${[...data.cats].filter((c) => c.active).sort((a, b) => a.sort - b.sort).map((c) => `${csvCell(c.name)},,,,,`).join('\n')}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = t('年度预算模板-{year}.csv', { year });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const pasteAct = (p: Project): Act => ({
    title: t('整表导入：{name}', { name: p.name }), submitLabel: t('导入'),
    hint: <>{pasteRules(QN, data.cats).map((s) => <div key={s}>{s}</div>)}
      <div>{t('也可以先下载模板：')}<a href="#" onClick={downloadTemplate}>{t('年度预算模板-{year}.csv', { year })}</a></div></>,
    fields: [{ name: 'text', label: t('粘贴内容'), type: 'area' }],
    run: async (v) => {
      const { rows, bad } = pasteRows(v.text, data.cats);
      if (bad.length > 0) throw new Error(t('有 {n} 行不能导入，全部未导入：{0}', { n: bad.length, 0: bad.slice(0, 5).map((b) => t('粘贴内容第 {line} 行：{why}', { line: b.line, why: b.why })).join(t('；')) }));
      if (rows.length === 0) throw new Error(t('未读取到含金额的行。一行填一条预算：科目、用途、四期金额；四期金额都空的行不导入。'));
      let n = 0;
      try { for (const r of rows) { await rpc('save_budget_line', { id: null, year, project_id: p.id, category_id: r.cat, purpose: r.purpose, q1: r.q[0], q2: r.q[1], q3: r.q[2], q4: r.q[3] }); n++; } }
      catch (e) { reload(); throw new Error(t('第 {line} 行：{message}{0}', { line: rows[n].line, message: (e as Error).message, 0: n ? t('（前 {n} 行已导入）', { n }) : '' })); }
      reload();
    },
  });
  const adjustAct = (p: Project, l: BudgetLine): Act => {
    const fixing = y.stage === 'granted';
    return { title: t('{0}：{name} · {purpose}', { 0: fixing ? t('核定数') : t('申请数'), name: p.name, purpose: l.purpose }),
      hint: fixing ? t('申报 {0}，申请 {1}。核定数按中心负责人的决定填写。', { 0: money(l.declared), 1: opt(l.applied) }) : t('申报 {0}。申请数与申报数不一致时须填写原因，研究单元负责人可见。', { 0: money(l.declared) }),
      fields: [{ name: 'amount', label: t('{0}（元）', { 0: fixing ? t('核定数') : t('申请数') }), type: 'number', value: String(num(fixing ? l.fixed ?? l.applied : l.applied ?? l.declared)) },
        ...(fixing ? [] : [{ name: 'note', label: t('调整原因'), required: false, value: l.adjust_note ?? '' } as Field])],
      submitLabel: t('保存'), run: (v) => rpc('adjust_budget_line', { id: l.id, amount: v.amount, note: v.note ?? null }).then(reload) };
  };
  // 核定之后、整体下达之前：财务岗调整未下达课题的核定数（#111）
  const fixAct = (p: Project, l: BudgetLine): Act => ({ title: t('调整核定数：{name} · {purpose}', { name: p.name, purpose: l.purpose }),
    hint: t('申报 {0}，当前核定 {1}。调整后课题连同研究单元的核定数合计不得超过档次金额；调减到低于已分配到经费卡的数额时，自动收回多出的分配。调整记入预算调剂记录，课题负责人可见。', { 0: money(l.declared), 1: opt(l.fixed) }),
    fields: [{ name: 'amount', label: t('核定数（元）'), type: 'number', value: String(num(l.fixed ?? l.declared)) }, { name: 'note', label: t('调整原因') }],
    submitLabel: t('保存'), run: (v) => saveEdit('line_fixed', l.id, { fixed: l.fixed != null ? String(num(l.fixed)) : '' }, { fixed: v.amount }, { reason: v.note }).then(reload) });
  // 明细里的一格：点开就改（只传这一格，打开后被别人改过的不存）
  const cell = (p: Project, l: BudgetLine, k: 'category' | 'purpose' | typeof Q[number], text: string, on: boolean) => {
    const money4 = k.startsWith('q'), f = lineAct(p, l).fields.find((x) => x.name === k)!, field: Field = money4 ? { ...f, value: num(l[k as typeof Q[number]]) > 0 ? f.value : '' } : f;
    return <Cell col={`bl-${p.id}-${k}`} name={l.purpose} label={money4 ? QN[Q.indexOf(k as typeof Q[number])] : k === 'category' ? t('科目') : t('用途')} text={text} right={money4} fields={on ? () => [field] : undefined}
      save={async (v) => { await saveEdit('budget_line', l.id, { [k === 'category' ? 'category_id' : k]: money4 ? String(num(l[k as typeof Q[number]])) : k === 'category' ? l.category_id : l.purpose }, { [k === 'category' ? 'category_id' : k]: money4 ? v[k] || '0' : v[k] }); reload(); }} />;
  };
  const setBudget = (p: Project, action: string, note: string | null = null) => rpc('set_project_budget', { year, project_id: p.id, action, note }).then(reload);

  // 经费来源核对：到期回收的卡必须花完；学校 4 月才批复，之前只能用可结转的卡（年度起点 2027 年度起是上一年 11 月 1 日）
  const live = data.cards.filter((c) => c.status === 'active');
  const recall = live.filter((c) => c.end_rule === 'recall' && day(c.settle_date ?? c.cutoff_date) >= budgetYearStart(year)).sort((a, b) => day(a.cutoff_date).localeCompare(day(b.cutoff_date)));
  const carry = live.filter((c) => c.end_rule !== 'recall' && day(c.cutoff_date) >= budgetYearStart(year));
  const base = step >= 3 ? 'fixed' : step === 2 ? 'applied' : 'declared';
  const baseName = { declared: t('明细合计'), applied: t('申请数'), fixed: t('核定数') }[base];
  const planned = tot(step === 1 ? lines : summed, base);
  const mustSpend = recall.reduce((s, c) => s + num(c.avail), 0);
  const early = tot(step === 1 ? lines : summed, 'q1');
  const carryAvail = carry.reduce((s, c) => s + num(c.avail), 0);
  const planHref = yearHref(year, '01'), planName = part ? t('第 01 步 · 方案') : t('总预算与档次');
  const reviewHref = yearHref(year, '08');
  // 课题页：只出本课题的明细
  if (only) {
    const mineHere = projects.filter((p) => p.mine && (p.id === only || p.parent_id === only));
    return mineHere.length === 0 ? null : <>{mineHere.map(card)}{dialog}</>;
  }
  if (part === 'issue' || part === 'school') return <>{staff && step >= 3 && y.stage !== 'granted' ? <IssuePanel me={me} y={y} projects={projects} cats={data.cats} onStage={reload} part={part === 'issue' ? 'account' : 'school'} /> : null}{dialog}</>;

  return (
    <>
      {!part && <>
        <div className="top">
          <div className="crumb">{legacy ? STAGE_TEXT[y.stage] : flow.text}</div>
          <h2>{year} {t('年度预算')}</h2>
          {staff && <button className="ghost" onClick={() => setAct(openAct())}>{t('启动新年度预算')}</button>}
        </div>
        {years.length > 1 && <div className="tabs" style={{ marginBottom: 16 }}>{years.map((n) => <a key={n} className="btn sm" aria-current={n === year ? 'page' : undefined} href={yearHref(n, '02')}>{n}</a>)}</div>}

        <BudgetFlow y={y} staff={staff} plan={plan} sources={sources} modules={modules} tiers={tiers} picks={tpicks} />
      </>}

      {staff && (
        <section className="card">
          <h3>{t('本阶段工作')}</h3>
          {y.stage === 'declare' && !flow.published && <p className="hint">{tn('预算方案尚未批准。请先在「{0}」中测算总预算、给中心公共开支这样的课题直接确定金额、编好档次，由中心负责人批准后公布；批准后各课题才能申请档次。明细可以先填。', { 0: <a href={planHref}>{planName}</a> })}</p>}
          {y.stage === 'declare' && flow.published && <p className="hint">{tn('方案已批准，申报截止日 {0}。各课题负责人在课题页的「预算」一栏选档次、填明细并提交；提交时按所选档次的金额和限制校验，填报有误的可退回重新填报。中心负责人评定各课题，在「总预算与档次」中确认评定完成后，档次金额即课题的年度上限、提交的明细即核定的预算行，转入下达。已有 {length} 个课题申请，{undecided} 个待评定；{submitted} / {2} 个课题和研究单元已提交明细。', { 0: day(y.due_date), length: tpicks.length, undecided: flow.undecided, submitted, 2: projects.length })}</p>}
          {legacy && <p className="hint">{t('这一年度停在旧的报批步骤上，这些步骤已停用。')}{director ? t('请退回申报阶段，改按方案、档次和评定办理。') : t('请中心负责人退回申报阶段，改按方案、档次和评定办理。')}</p>}
          {y.stage === 'fixed' && <p className="hint">{tn('评定已完成，年度总预算 {0}。财务岗在第 04 步核算：把当年各课题的核定数放到项目·科目上，全部放好后整年点「核算完成」；学校下达后在第 06 步登记。', { 0: opt(y.fixed_total) })}</p>}
          {y.stage === 'issued' && <p className="hint">{tn('预算已于 {0} 下达，各研究单元按预算提交支出申请。每三个月复盘一次，年末办理年度决算。', { 0: day(y.issued_at) })}<a href={reviewHref}>{t('前往年度决算')}</a></p>}
          {y.stage === 'closed' && <p className="hint">{year} {tn('年度已于 {0} 决算，未使用的预算不结转。', { 0: day(y.closed_at) })}<a href={reviewHref}>{t('查看决算')}</a></p>}
          <div className="actions" style={{ justifyContent: 'flex-start' }}>
            {y.stage === 'declare' && <>
              <a className="btn" href={planHref}>{part ? t('前往第 01 步 · 方案') : t('前往总预算与档次')}</a>
              <button className="ghost" onClick={() => setAct(openAct(y))}>{t('修改截止日')}</button></>}
            {legacy && director && <button className="ghost" onClick={() => setAct({ title: t('退回申报阶段'), hint: t('旧的报批步骤已停用。退回后各课题重新提交，按方案、档次和评定办理；已填的申请数和核定数清空。'), fields: [], danger: true, submitLabel: t('退回'), run: () => go('reopen') })}>{t('退回申报阶段')}</button>}
          </div>
        </section>
      )}

      {staff && (
        <>
          <div className="tiles">
            {legacy ? <>
              <Tile k={t('申报数')} v={money(tot(summed, 'declared'))} f={t('{submitted} 个研究单元', { submitted })} />
              <Tile k={t('申请数')} v={money(tot(summed, 'applied'))} f={t('报学校数')} />
              <Tile k={t('学校批复')} v={opt(y.granted_amount)} f={y.granted_on ? day(y.granted_on) : '—'} />
              <Tile k={t('核定数')} v={step >= 3 ? money(tot(summed, 'fixed')) : '—'} f={y.fixed_total ? t('年度总预算 {0}', { 0: money(y.fixed_total) }) : t('批复后确定')} />
            </> : <>
              <Tile k={t('年度总预算')} v={flow.total > 0 ? money(flow.total) : '—'} f={flow.published ? t('方案已批准') : t('方案编制中')} />
              <Tile k={t('明细合计')} v={money(tot(step === 1 ? lines : summed, 'declared'))} f={step === 1 ? t('含填报中的；已提交 {0}', { 0: money(tot(summed, 'declared')) }) : t('{submitted} 个课题和研究单元', { submitted })}
                tone={flow.total > 0 && tot(summed, 'declared') > flow.total ? 'bad' : ''} />
              <Tile k={t('申请档次')} v={t('{length} 个课题', { length: tpicks.length })} f={tpicks.length > 0 ? t('已评定 {0}，待评定 {undecided}', { 0: tpicks.length - flow.undecided, undecided: flow.undecided }) : flow.published ? t('尚无课题申请') : t('方案批准后开始')} />
              <Tile k={t('核定数')} v={step >= 3 ? money(tot(summed, 'fixed')) : '—'} f={y.fixed_total ? t('年度总预算 {0}', { 0: money(y.fixed_total) }) : t('评定完成后确定')} />
            </>}
          </div>
          <section className="card">
            <h3>{t('经费来源核对')}</h3>
            <p className="hint">{tn('编制预算时须核对两项：到期回收的经费卡须在节点前使用完毕；学校年度经费 4 月批复，此前的支出只能由可结转的经费卡列支。以下按{baseName}比较。', { baseName })}</p>
            <div className="scroll"><table>
              <thead><tr><th>{t('核对项')}</th><th className="r">{t('要求')}</th><th className="r">{t('预算安排')}</th><th className="r">{t('差额')}</th><th>{t('说明')}</th></tr></thead>
              <tbody>
                <tr><td>{t('到期回收的经费卡须使用完毕')}<span className="sub2">{recall.length === 0 ? t('无跨入本年度的回收经费卡') : recall.map((c) => t('{name}（{0}）', { name: c.name, 0: day(c.settle_date ?? c.cutoff_date) })).join(t('、'))}</span></td>
                  <td className="r">{money(mustSpend)}</td><td className="r">{money(planned)}</td>
                  <td className={`r ${planned < mustSpend ? 'neg' : ''}`}>{money(planned - mustSpend)}</td>
                  <td>{recall.length === 0 ? '—' : planned < mustSpend ? <Badge tone="bad">{t('预算不足以用完回收经费卡')}</Badge> : <Badge tone="ok">{t('充足')}</Badge>}</td></tr>
                <tr><td>{t('{0}的支出', { 0: QN[0] })}<span className="sub2">{t('只能由可结转的经费卡列支：')}{carry.length === 0 ? t('无可结转的经费卡') : carry.map((c) => c.name).join(t('、'))}</span></td>
                  <td className="r">{money(early)}</td><td className="r">{money(carryAvail)}</td>
                  <td className={`r ${carryAvail < early ? 'neg' : ''}`}>{money(carryAvail - early)}</td>
                  <td>{early === 0 ? '—' : carryAvail < early ? <Badge tone="bad">{t('可结转资金不足以垫付')}</Badge> : <Badge tone="ok">{t('充足')}</Badge>}</td></tr>
              </tbody>
            </table></div>
            <p className="hint">{t('回收经费卡的要求取各卡当前可用额；{0}的预算安排取可结转经费卡当前可用额。差额的处理由中心负责人决定。', { 0: QN[0] })}</p>
          </section>
          <section className="card">
            <h3>{t('按科目汇总')}</h3>
            {summed.length + (step === 1 ? lines.length : 0) === 0 ? <Empty>{t('暂无预算行。')}</Empty> : (
              <div className="scroll"><table>
                <thead><tr><th>{t('科目')}</th>{QN.map((n) => <th key={n} className="r">{n}</th>)}<th className="r">{t('明细')}</th>{legacy && <th className="r">{t('申请数')}</th>}<th className="r">{t('核定数')}</th></tr></thead>
                <tbody>{data.cats.slice().sort((a, b) => a.sort - b.sort).map((c) => {
                  const rows = (step === 1 ? lines : summed).filter((l) => l.category_id === c.id); if (rows.length === 0) return null;
                  return <tr key={c.id}><td>{c.name}{c.labor && <span className="sub2">{t('劳务类')}</span>}</td>{Q.map((k) => <td key={k} className="r">{money(tot(rows, k))}</td>)}
                    <td className="r">{money(tot(rows, 'declared'))}</td>{legacy && <td className="r">{money(tot(rows, 'applied'))}</td>}<td className="r">{step >= 3 ? money(tot(rows, 'fixed')) : '—'}</td></tr>; })}</tbody>
              </table></div>
            )}
          </section>
        </>
      )}

      {!part && staff && step >= 3 && y.stage !== 'granted' && <IssuePanel me={me} y={y} projects={projects} cats={data.cats} onStage={reload} />}

      {myUnits.length > 0 && <section className="card"><h3>{t('本人负责的研究单元')}</h3>
        <p className="hint">{t('年度预算只编在课题上，研究单元不单独填报。请把研究单元的预算交给所属课题的负责人，由其在课题的年度预算中填报。')}</p>
        <ul>{myUnits.map((u) => <li key={u.id}>{u.code} {tn('{name}：所属课题', { name: u.name })} <a href={topicHref(u.parent_id ?? '', 'budget', year)}>{u.parent_code} {u.parent_name}</a>
          {(() => { const tv = data.projects.find((x) => x.id === u.parent_id); return tv?.owner_name ? t('，负责人 {owner_name}', { owner_name: tv.owner_name }) : ''; })()}
          {(() => { const st = budget.get(u.parent_id ?? '')?.status; return st ? <> <Badge tone={PB[st][1]}>{PB[st][0]}</Badge></> : null; })()}</li>)}</ul>
      </section>}

      {!staff && myUnits.length === 0 && projects.filter((p) => p.mine).length === 0 && <Empty>{tn('本人名下暂无课题。年度预算只编在课题上，由课题负责人填报，研究单元使用所属课题的预算；新课题请在「{0}」中申请立项。', { 0: <a href="#/apply">{t('立项')}</a> })}</Empty>}

      {projects.filter((p) => p.mine).map(card)}
      {dialog}
    </>
  );

  // 一个课题的明细：填报、修改、提交、撤回；财务岗的退回、调整、资源计划
  function card(p: Project) {
        const b = budget.get(p.id); const rows = lines.filter((l) => l.project_id === p.id);
        // 已评定档次或特批的课题：年度核定后、下达前仍可补填明细，提交即核定（#92）
        const so = D.sopen.find((x) => x.year === y.year && x.project_id === p.id);
        const special = !!so && (b?.status !== 'submitted' || so.can_withdraw);
        const editable = (y.stage === 'declare' || special) && b?.status !== 'submitted';
        const adjustable = staff && b?.status === 'submitted' && (y.stage === 'summary' || y.stage === 'granted');
        const refixable = staff && y.stage === 'fixed' && b?.status === 'submitted' && !b.issued_at;
        const isPublic = p.kind === 'public', showFixed = !editable || rows.some((l) => l.fixed != null);   // 填报中还没有核定数，这一列先不占地方
        const [st, tone] = PB[b?.status ?? 'none'];
        const ti = topicInfo(p), kt = tierOf(ti.k?.tier_id ?? null), dt = tierOf(ti.k?.decided_tier_id ?? null);
        return (
          <section className="card" key={p.id} id={`p-${p.id}`}>
            <h3>{p.name} <Badge tone={tone}>{st}</Badge></h3>
            <p className="hint">{p.code} · {KIND[p.kind]}{p.owner_name ? t(' · 负责人 {owner_name}', { owner_name: p.owner_name }) : ''}{b?.submitted_at ? ` · ${b.submitted_by_name ?? ''} ${day(b.submitted_at)} ${b.status === 'submitted' ? t('提交') : t('提交过，已撤回或退回')}` : ''}</p>
            {!legacy && (ti.direct
              ? <p className="hint">{tn('金额由预算方案直接确定：{0}，不参加档次评定。课题连同研究单元已填明细 {1}，合计不得超过这个金额。', { 0: money(ti.direct.amount), 1: money(ti.filled) })}</p>
              : ti.k ? <p className="hint">{ti.k.kind === 'new' ? t('立项') : t('延续')}{tn('申请「{0}」{1}，{2} 课题连同研究单元已填明细 {3}；提交时按{4}档次的金额和限制校验。', { 0: kt?.name ?? '—', 1: kt ? money(kt.amount) : '', 2: ti.k.rejected ? <Badge tone="bad">{t('不予通过')}</Badge> : dt ? <Badge tone="ok">{tn('已评定为「{name}」', { name: dt.name })}{money(dt.amount)}</Badge> : <Badge tone="warn">{t('待评定')}</Badge>, 3: money(ti.filled), 4: dt ? t('评定') : t('所选') })}</p>
              : y.stage === 'declare' && p.kind !== 'public' ? <div className="msg warn" role="status">{flow.published
                  ? <>{only ? t('该课题尚未申请档次。请先在上方「申请延续」中选择档次，再提交明细。') : tn('该课题尚未申请档次。请先在「{0}」中选择档次，再提交明细。', { 0: <a href={topicHref(p.id, 'budget', year)}>{t('课题页 › 预算')}</a> })}</>
                  : t('预算方案尚未批准公布，批准后才能申请档次。明细可以先填，申请档次后再提交。')}</div> : null)}
            {b?.status === 'returned' && <div className="msg bad">{t('财务岗退回：')}{b.return_note}</div>}
            {special && (isPublic
              ? <div className="msg warn" role="status">{t('公共课题不评档次，申报截止后由财务岗补填明细；提交即按明细核定，下达前可以撤回修改。')}</div>
              : <div className="msg warn" role="status">{t('本课题的档次已评定（或由中心负责人特批），年度预算下达前可以补填明细；提交时按档次的金额和限制校验，通过即核定，再由财务岗放到项目·科目上。')}</div>)}
            {staff && y.stage === 'fixed' && b?.issued_at && <p className="hint">{part ? tn('本课题已核算完成。如需调整核定数，请先在「{0}」工具栏里撤回核算（整年撤回，当年尚无支出时可以撤回），调整后再点「核算完成」。', { 0: <a href={yearHref(year, '04')}>{t('第 04 步 · 核算')}</a> }) : t('本课题已核算完成。如需调整核定数，请先在年度预算第 04 步工具栏里撤回核算（整年撤回，当年尚无支出时可以撤回），调整后再点「核算完成」。')}</p>}
            {rows.length === 0 && <Empty>{y.stage === 'declare' ? t('尚未填报明细。') : t('未填报明细。')}</Empty>}
            {editable && rows.length > 0 && <p className="hint">{t('点格子就改，回车存好到下一行。')}</p>}
            {(rows.length > 0 || editable) && (
              <div className="scroll"><table className="tight detail">
                <thead><tr><th>{t('科目')}</th><th>{t('用途')}</th>{QN.map((n) => <th key={n} className="r">{n}</th>)}<th className="r">{t('明细')}</th>{legacy && <th className="r">{t('申请数')}</th>}{showFixed && <th className="r">{t('核定数')}</th>}<th /></tr></thead>
                <tbody>{rows.map((l) => (
                  <tr key={l.id}><td>{cell(p, l, 'category', cat.get(l.category_id)?.name ?? '—', editable)}</td>
                    <td className="wrap">{cell(p, l, 'purpose', l.purpose, editable)}{l.resource_id && <span className="sub2 blk">{t('资源计划：')}{planText(l)}</span>}{l.adjust_note && <span className="sub2">{t('调整：')}{l.adjust_note}</span>}</td>
                    {Q.map((k) => <td key={k} className="r">{cell(p, l, k, num(l[k]) > 0 ? money(l[k]) : '—', editable)}</td>)}
                    <td className="r">{money(l.declared)}</td>
                    {legacy && <td className={`r ${l.applied != null && num(l.applied) !== num(l.declared) ? 'chg' : ''}`}>{opt(l.applied)}</td>}
                    {showFixed && <td className={`r ${l.fixed != null && num(l.fixed) !== num(l.declared) ? 'chg' : ''}`}><Cell right col={`fx-${p.id}`} name={l.purpose} label={t('核定数')} text={opt(l.fixed)} hint={fixAct(p, l).hint} fields={refixable ? () => fixAct(p, l).fields : undefined} save={fixAct(p, l).run} /></td>}
                    <td className="r nowrap">
                      {editable && <><button className="ghost sm" onClick={() => setAct(lineAct(p, l))}>{t('修改')}</button>{' '}
                        <button className="ghost sm" onClick={() => setAct({ title: t('删除预算行：{purpose}', { purpose: l.purpose }), fields: [], danger: true, submitLabel: t('删除'), run: () => rpc('delete_budget_line', { id: l.id }).then(reload) })}>{t('删除')}</button></>}
                      {adjustable && <button className="ghost sm" onClick={() => setAct(adjustAct(p, l))}>{y.stage === 'granted' ? t('核定') : t('调整')}</button>}
                      {staff && !editable && b?.status === 'submitted' && y.stage !== 'closed' && <>{' '}<button className="ghost sm" onClick={() => setAct(planAct(p, l))}>{t('资源计划')}</button></>}
                    </td></tr>
                ))}</tbody>
                {editable && <NewLineRow id={`new-${p.id}`} cats={data!.cats.filter((c) => c.active).sort((a, b) => a.sort - b.sort)} QN={QN} extra={Number(legacy) + Number(showFixed)} more={() => setAct(lineAct(p))} onDirty={(d) => { tail.current[p.id] = d; }}
                  add={(v) => rpc('save_budget_line', { id: null, year, project_id: p.id, category_id: v.category, purpose: v.purpose, q1: v.q[0] || 0, q2: v.q[1] || 0, q3: v.q[2] || 0, q4: v.q[3] || 0 }).then(() => reload())} />}
                <tfoot><tr><td colSpan={2}>{t('合计')}</td>{Q.map((k) => <td key={k} className="r">{money(tot(rows, k))}</td>)}
                  <td className="r">{money(tot(rows, 'declared'))}</td>{legacy && <td className="r">{rows.some((l) => l.applied != null) ? money(tot(rows, 'applied')) : '—'}</td>}
                  {showFixed && <td className="r">{rows.some((l) => l.fixed != null) ? money(tot(rows, 'fixed')) : '—'}</td>}<td /></tr></tfoot>
              </table></div>
            )}
            <div className="actions" style={{ justifyContent: 'flex-start' }}>
              {editable && <button className="ghost" onClick={() => { const r = document.getElementById(`new-${p.id}`); r?.scrollIntoView({ block: 'center' }); r?.querySelector<HTMLElement>('select')?.focus(); }}>{t('新增预算行')}</button>}
              {editable && <><button className="ghost" onClick={() => setAct(pasteAct(p))}>{t('整表导入')}</button><a className="btn ghost" href="#" onClick={downloadTemplate}>{t('下载模板')}</a></>}
              {editable && rows.length > 0 && <button onClick={() => setAct({ title: t('提交 {name} 的 {year} 年度预算', { name: p.name, year }), hint: t('明细合计 {0}。提交时按所申请档次的金额和限制校验；提交后不可修改，评定完成前可撤回。', { 0: money(tot(rows, 'declared')) }) + (tail.current[p.id] ? t('注意：表尾填了一行还没加上，不会一起提交。') : ''), fields: [], submitLabel: t('提交'), run: () => setBudget(p, 'submit') })}>{t('提交')}</button>}
              {(y.stage === 'declare' || !!so?.can_withdraw) && b?.status === 'submitted' && <button className="ghost" onClick={() => setAct({ title: t('撤回修改'), hint: t('撤回后可修改，修改后须重新提交。'), fields: [], submitLabel: t('撤回'), run: () => setBudget(p, 'withdraw') })}>{t('撤回修改')}</button>}
              {staff && y.stage === 'declare' && b?.status === 'submitted' &&
                <button className="ghost" onClick={() => setAct({ title: t('退回 {name} 的预算', { name: p.name }), fields: [{ name: 'note', label: t('退回原因') }], danger: true, submitLabel: t('退回'), run: (v) => setBudget(p, 'return', v.note) })}>{t('退回重新填报')}</button>}
            </div>
          </section>
        );
  }
}
