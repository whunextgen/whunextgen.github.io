// 课题页右边的几段（12-23 铺开）：预算、支出、研究单元。概况和成员在 TopicPage.tsx。
// 预算：上限、预算行、调剂、按研究单元分列、兑给研究单元的币改成可排序的表；申请延续、资源计划、劳务、明细填报、复盘还是年度预算页共用的组件（Legacy），手机上由 Stack 把它们的表改成一行一块，不横向拖。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { rpc, useViews, type BudgetAlloc, type BudgetCategory, type BudgetCoinExchange, type BudgetLine, type BudgetShift, type BudgetYear, type CapRequest, type CoinQuarter, type LineAdjust, type LineExec, type Me, type PersonPick, type Project, type ProjectCap, type Req, type ResearchUnit, type TopicUnitExec } from '../../api';
import { Legacy } from '@/components/legacy';
import { useIsMobile } from '@/hooks/use-mobile';
import { t, LOCALE } from '../../i18n';
import { yearHref } from '../../nav';
import { STAGE_TEXT, BudgetPage } from '../../pages/Budget';
import { TopicApply } from '../../pages/Apply';
import { CAP_REQ, TIERS, askAct, capAct, capped, type Act } from '../../pages/Caps';
import { EquipPlan } from '../../pages/EquipPlan';
import { LaborPanel } from '../../pages/Labor';
import { LineChange, type ChangeOpen, type FixedChangeRow } from '../../pages/LineChange';
import { milestone } from '../../pages/Research';
import { Review } from '../../pages/Review';
import { pctText } from '../../finparam';
import { qLabel } from '../../token';
import { REQ, day, money, num, pct } from '../../ui';
import { UNIT_STATUS, unitHref } from '../../unitBasics';
import type { UnitProgress } from '../../unitProgress';
import { ActRow, Mini } from '../dir';
import { Group, Note } from '../group';
import { Loading, ProgressRing } from '../kit';
import { useTopicRest } from '../finance/warm';
import { Blank, Btn, MenuButton, PaneHead, SectionHead, Stats } from '../split';
import { DataTable } from '../table';
import { progressOf } from './parts';

// 旧组件里的宽表：手机上改成一行一块，每格左边写列名、右边写值；电脑上八列以上的改成一行一块、每块四格
const STACK = `[data-stack]:not(:has(section,details,.card)){display:none}@media (min-width:768px){[data-stack] [data-legacy] th,[data-stack] [data-legacy] td{white-space:normal;padding-left:5px;padding-right:5px;min-width:0}[data-stack] [data-legacy] .scroll table{min-width:0}[data-stack] [data-legacy] td button{white-space:nowrap}
[data-stack] [data-legacy] table[data-many] thead{display:none}[data-stack] [data-legacy] table[data-many] tr{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 12px;padding:10px 0;border-bottom:1px solid var(--zz-sep)}[data-stack] [data-legacy] table[data-many] td{display:block;border:0;padding:0;text-align:left}[data-stack] [data-legacy] table[data-many] td:empty{display:none}[data-stack] [data-legacy] table[data-many] td:not([data-l=""])::before{content:attr(data-l);display:block;color:var(--zz-label-2,#6b6b70);font-size:12px}[data-stack] [data-legacy] table[data-many] td .sub2{display:block;margin-left:0}}
@media (max-width:767px){[data-stack] [data-legacy] .scroll{overflow:visible}[data-stack] [data-legacy] table,[data-stack] [data-legacy] tbody,[data-stack] [data-legacy] tfoot,[data-stack] [data-legacy] tr{display:block;width:100%;min-width:0}[data-stack] [data-legacy] thead{display:none}
[data-stack] [data-legacy] tr{padding:6px 0;border-bottom:1px solid var(--zz-sep)}[data-stack] [data-legacy] td,[data-stack] [data-legacy] tfoot th{display:flex;gap:12px;flex-wrap:wrap;column-gap:8px;justify-content:flex-end;align-items:baseline;border:0;padding:3px 0;width:auto;min-width:0;text-align:right;white-space:normal}
[data-stack] [data-legacy] td:empty{display:none}[data-stack] [data-legacy] td[data-l]:not([data-l=""])::before{content:attr(data-l);flex:none;margin-right:auto;color:var(--zz-label-2,#6b6b70);font-size:12px}[data-stack] [data-legacy] td input,[data-stack] [data-legacy] td select,[data-stack] [data-legacy] td textarea{max-width:62%;min-width:0}}`;
export function Stack({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), mobile = useIsMobile();
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const mark = () => el.querySelectorAll('table').forEach((tb) => { const hs = [...tb.querySelectorAll('thead tr:last-child th')].map((h) => (h.textContent ?? '').trim());
      if (!mobile && hs.length < 8) { tb.removeAttribute('data-many'); return; } if (!mobile) tb.setAttribute('data-many', ''); else tb.removeAttribute('data-many');
      tb.querySelectorAll('tbody tr, tfoot tr').forEach((tr) => { let i = 0; for (const c of [...tr.children] as HTMLTableCellElement[]) { const l = c.colSpan > 1 ? '' : hs[i] ?? ''; if (c.getAttribute('data-l') !== l) c.setAttribute('data-l', l); i += c.colSpan || 1; } }); });
    mark(); const o = new MutationObserver(mark); o.observe(el, { childList: true, subtree: true }); return () => o.disconnect();
  }, [mobile]);
  return <div ref={ref} data-stack="" className="mt-4! [&_section]:scroll-mt-20"><style>{STACK}</style>{children}</div>;
}

interface Data { lines: BudgetLine[]; cats: BudgetCategory[]; allocs: BudgetAlloc[]; adjusts: LineAdjust[]; shifts: BudgetShift[]; ue: TopicUnitExec[]; projects: Project[]; persons: PersonPick[] }
export interface BudgetProps {
  me: Me; r: Project; y?: BudgetYear; years: BudgetYear[]; run: boolean; staff: boolean; director: boolean; isPublic: boolean; data: Data; kids: Project[]; cap?: ProjectCap; capreqs: CapRequest[];
  rows: LineExec[]; draft: BudgetLine[]; own: { budget: number; used: number; actual: number }; shifts: BudgetShift[]; shiftNet: (id: string) => number; canShift: boolean; shiftAct: () => Act; ratio: number;
  coinCats: Set<string>; cq?: CoinQuarter; cqLeft: number; canX: (l: LineExec) => boolean; xAct: (l: LineExec) => Act; myX: BudgetCoinExchange[]; setAct: (a: Act) => void; reload: () => void; goYear: (y: number) => void;
}
export function BudgetPane(p: BudgetProps) {
  const { me, r, y, run, staff, director, isPublic, data, kids, cap, capreqs, rows, draft, own, shifts, setAct, reload, myX, cq } = p, year = y?.year ?? 0, settled = useTopicRest(year);
  const cat = new Map(data.cats.map((c) => [c.id, c.name])), mineOrKid = (l: BudgetLine) => l.year === year && (l.project_id === r.id || data.projects.some((u) => u.id === l.project_id && u.parent_id === r.id));
  const yearMenu = p.years.length > 1 && <MenuButton label={y ? t('{year} 年度', { year }) : t('年度')} acts={p.years.map((n) => ({ label: t('{year} 年度', { year: n.year }), sub: STAGE_TEXT[n.stage], disabled: n.year === year, onClick: () => p.goYear(n.year) }))} />;
  const head = <PaneHead title={t('预算')} sub={y ? t('{year} 年度 · {0}', { year, 0: STAGE_TEXT[y.stage] }) : undefined} actions={(yearMenu || (staff && y)) && <>{yearMenu}
    {/* 财务岗、中心负责人：到「财务 › 年度预算」，申档一步定位到本课题 */}
    {staff && y && <Btn href={yearHref(year, run ? '07' : y.stage === 'declare' ? '02' : '04', `p=${r.id}`)}>{t('到年度预算')}</Btn>}</>} />;
  if (!y) return <div id="sec-budget">{head}<Blank action={<Btn href="#/research">{t('去研究目录')}</Btn>}>{t('暂无已启动的年度预算。')}</Blank></div>;
  if (!settled) return <div id="sec-budget">{head}<Loading /></div>;

  // 驳回的行由课题负责人（研究单元的行还有所属课题的负责人）调整，财务岗审核（0311）
  const canAdjust = (l: BudgetLine) => { const lp = data.projects.find((x) => x.id === l.project_id); return !!lp && (lp.owner_id === me.id || data.projects.find((x) => x.id === lp.parent_id)?.owner_id === me.id); };
  const adjustAct = (l: BudgetLine): Act => ({ title: t('调整：{0}', { 0: l.purpose }), submitLabel: t('提交调整'),
    fields: [{ name: 'category', label: t('类别'), value: l.category_id, required: true, options: data.cats.map((c): [string, string] => [c.id, c.name]) }, { name: 'purpose', label: t('用途'), value: l.purpose, required: true },
      { name: 'q1', label: t('第一季度'), type: 'number', value: String(num(l.q1)) }, { name: 'q2', label: t('第二季度'), type: 'number', value: String(num(l.q2)) }, { name: 'q3', label: t('第三季度'), type: 'number', value: String(num(l.q3)) }, { name: 'q4', label: t('第四季度'), type: 'number', value: String(num(l.q4)) },
      { name: 'note', label: t('调整理由'), type: 'area', required: true }],
    hint: t('驳回理由：{0}。可改类别、用途和各季度金额，核定数为各季度合计；四个季度都填 0 即撤掉这一行。调整后课题核定数合计不得超过档次金额。提交后由财务岗审核，通过后这一行由财务岗重新核算。', { 0: l.reject_note ?? '' }),
    run: (v) => rpc('submit_line_adjust', { line: l.id, category: v.category || null, purpose: v.purpose, q1: num(v.q1), q2: num(v.q2), q3: num(v.q3), q4: num(v.q4), note: v.note }) });
  // 核算时驳回的行（0309、0311）、学校驳回或少给后暂停提新支出的行（0641 hold_note）
  const rejected = data.lines.filter((l) => l.rejected_at && mineOrKid(l)), held = data.lines.filter((l) => l.school_hold && mineOrKid(l));
  const adj = (l: BudgetLine) => data.adjusts.filter((a) => a.line_id === l.id).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
  const asking = capreqs.some((x) => x.year === year && x.status === 'pending'), left = cap ? num(cap.amount) - num(cap.used) : null;
  const decide = (x: CapRequest, ok: boolean): Act => ({ title: ok ? t('同意提高上限：{project_name} {year} 年度', { project_name: x.project_name, year: x.year }) : t('不同意提高上限：{project_name} {year} 年度', { project_name: x.project_name, year: x.year }), submitLabel: ok ? t('同意') : t('不同意'), danger: !ok,
    hint: ok ? t('{0} 申请从 {1} 提高至 {2}。申请理由：{reason}。可批准低于申请的数额，按档填写：{TIERS}。', { 0: x.requester_name ?? t('课题负责人'), 1: money(x.cap), 2: money(x.amount), reason: x.reason, TIERS }) : t('{0} 申请从 {1} 提高至 {2}。申请理由：{reason}', { 0: x.requester_name ?? t('课题负责人'), 1: money(x.cap), 2: money(x.amount), reason: x.reason }),
    fields: ok ? [{ name: 'amount', label: t('批准的上限（元）'), type: 'number', value: String(num(x.amount)) }, { name: 'note', label: t('批示（选填）'), required: false }] : [{ name: 'note', label: t('原因') }],
    run: (v) => rpc('decide_cap_request', { id: x.id, ok, amount: ok ? v.amount : null, note: v.note || null }) });
  const best = (l: BudgetLine) => num(l.fixed ?? l.applied ?? l.declared), word = (l: BudgetLine) => (l.fixed != null ? t('核定数') : l.applied != null ? t('申请数') : t('申报数'));
  const committed = (l: LineExec) => Math.max(num(l.used) - num(l.actual), 0), rest = (l: LineExec) => num(l.fixed) - num(l.used), cards = (l: LineExec) => data.allocs.filter((a) => a.line_id === l.id);
  const cardText = (l: LineExec) => (cards(l).length === 0 ? '—' : cards(l).map((a) => <div key={a.id}>{a.card_id ? <a className="underline decoration-[var(--zz-label-3)] underline-offset-2 hover:decoration-current" href={`#/card/${a.card_id}`}>{a.card_name ?? a.card_no ?? '—'}</a> : a.card_name ?? `${a.fund_project_name} · ${a.subject_name}`} {money(a.amount)}</div>));
  const signed = (v: number) => (v === 0 ? '—' : `${v > 0 ? '+' : ''}${money(v)}`), xBtn = (l: LineExec) => p.canX(l) && <Mini disabled={!cq || p.cqLeft <= 0} onClick={() => setAct(p.xAct(l))}>{!cq ? t('本季度尚未公布') : p.cqLeft <= 0 ? t('本季度已兑满') : t('兑换名义币')}</Mini>;
  const units = kids.filter((k) => k.layer === 'paper');

  return <div className="space-y-1">
    {head}
    {capped(r) && <section id="sec-cap">
      {cap ? <Stats items={[{ label: t('上限'), value: money(cap.amount) }, { label: t('已编入预算'), value: money(cap.used) }, { label: t('剩余可排'), value: <span className={num(left) <= 0 ? 'text-bad' : undefined}>{money(left)}</span> }]} />
        : y.stage !== 'closed' && <p className="px-1 text-sub text-muted-foreground">{t('上限未设定，评定后等于档次金额。')}</p>}
      {y.stage !== 'closed' && (director || (r.mine && cap) || asking) && <div className="mt-3 flex flex-wrap items-center gap-2">
        {director && <Btn onClick={() => setAct(capAct(r, year, cap))}>{cap ? t('修改上限') : t('设定上限')}</Btn>}
        {r.mine && !director && cap && !asking && <Btn onClick={() => setAct(askAct(r, year, cap))}>{t('申请提高上限')}</Btn>}
        {asking && <span className="text-sub text-muted-foreground">{t('提高上限待批')}</span>}</div>}
      {capreqs.length > 0 && <Group className="mt-3">{capreqs.map((x) => <ActRow key={x.id} title={t('{year} 年度提高到 {0}', { year: x.year, 0: money(x.amount) })} sub={[x.requester_name, day(x.created_at), x.reason, x.decide_note && t('批示：{0}', { 0: x.decide_note })].filter(Boolean).join(' · ')} value={CAP_REQ[x.status][0]}>
        {director && x.status === 'pending' && <><Mini onClick={() => setAct(decide(x, false))}>{t('不同意')}</Mini><Mini onClick={() => setAct(decide(x, true))}>{t('同意')}</Mini></>}</ActRow>)}</Group>}
    </section>}

    <Stack><Legacy><div><TopicApply me={me} only={{ id: r.id, year }} onChange={reload} /></div></Legacy></Stack>

    <section id="sec-budget" className="scroll-mt-20">
      <SectionHead note={rows.length > 0 && run ? t('核定 {0} · 剩余 {1}', { 0: money(own.budget), 1: money(own.budget - own.used) }) : draft.length > 0 ? t('合计 {0}', { 0: money(own.budget) }) : undefined}>{t('预算行')}</SectionHead>
      {held.length > 0 && <Note className="mb-3" title={<span id="sec-held">{t('暂停提新支出的预算行')}</span>}>{held.map((l) => <div key={l.id} data-hold="1">{l.purpose} · {money(l.fixed)}{t('：')}{l.hold_note}</div>)}</Note>}
      {rejected.length > 0 && <div id="sec-rejected" className="mb-3"><p className="mb-1.5 px-1 text-sub text-bad">{t('核算时驳回的预算行，调整并经财务岗审核后才能支出')}</p>
        <Group>{rejected.map((l) => { const pa = adj(l).find((a) => a.status === 'pending'), ra = adj(l).find((a) => a.status === 'returned');
          return <ActRow key={l.id} title={l.purpose} sub={[cat.get(l.category_id), `${t('核定数')} ${money(l.fixed)}`, l.reject_note, l.rejected_by_name, day(l.rejected_at), pa ? (num(pa.amount) > 0 ? t('改为 {0} · {1} · 核定数 {2}', { 0: pa.category_name, 1: pa.purpose, 2: money(pa.amount) }) : t('撤掉这一行（核定数 0）')) : ra && t('上次调整已退回：{0}', { 0: ra.decide_note ?? '' })].filter(Boolean).join(' · ')} value={pa ? t('调整待审') : undefined}>
            {!pa && y.stage === 'fixed' && canAdjust(l) && <Mini onClick={() => setAct(adjustAct(l))}>{t('调整')}</Mini>}</ActRow>; })}</Group></div>}
      {run && rows.length > 0 ? <DataTable label={t('预算行')} rows={rows} id={(l) => l.id} cols={[
          { key: 'p', label: t('用途'), main: true, cell: (l) => <>{l.purpose}<span className="block text-small text-muted-foreground">{cat.get(l.category_id) ?? '—'}</span>{xBtn(l) && <span className="mt-1.5 block">{xBtn(l)}</span>}</>, sort: (l) => l.purpose },
          { key: 'f', label: t('核定数'), right: true, cell: (l) => <>{money(l.fixed)}{p.shiftNet(l.id) !== 0 && <span className="block text-small">{t('调剂 {0}', { 0: signed(p.shiftNet(l.id)) })}</span>}</>, sort: (l) => num(l.fixed) },
          { key: 'c', label: t('已承诺'), right: true, cell: (l) => <>{money(committed(l))}{num(l.pending) > 0 && <span className="block text-small">{t('待确认 {0}', { 0: money(l.pending) })}</span>}</>, sort: committed },
          { key: 'a', label: t('已入账'), right: true, cell: (l) => money(l.actual), sort: (l) => num(l.actual) }, { key: 'r', label: t('剩余'), right: true, cell: (l) => <span className={rest(l) < 0 ? 'text-bad' : 'text-foreground'}>{money(rest(l))}</span>, sort: rest },
          ...(staff ? [{ key: 'k', label: t('经费卡'), wrap: true, wide: true, cell: cardText }] : []),
        ]} phoneRow={(l) => <ActRow className="border-0" title={l.purpose} value={<span className={rest(l) < 0 ? 'text-bad' : undefined}>{t('剩 {0}', { 0: money(rest(l)) })}</span>} sub={<>{[cat.get(l.category_id), t('核定 {0}', { 0: money(l.fixed) }), p.shiftNet(l.id) !== 0 && t('调剂 {0}', { 0: signed(p.shiftNet(l.id)) }), t('已承诺 {0}', { 0: money(committed(l)) }), t('已入账 {0}', { 0: money(l.actual) })].filter(Boolean).join(' · ')}{staff && cards(l).length > 0 && cardText(l)}</>}>{xBtn(l)}</ActRow>} />
        : !r.mine && draft.length > 0 ? <DataTable label={t('预算行')} rows={draft} id={(l) => l.id} cols={[{ key: 'p', label: t('用途'), main: true, cell: (l) => <>{l.purpose}<span className="block text-small text-muted-foreground">{cat.get(l.category_id) ?? '—'}</span></>, sort: (l) => l.purpose }, { key: 'w', label: t('口径'), cell: word }, { key: 'a', label: t('金额'), right: true, cell: (l) => money(best(l)), sort: best }]}
            phone={(l) => ({ title: l.purpose, sub: `${cat.get(l.category_id) ?? '—'} · ${word(l)}`, value: money(best(l)) })} />
          : <p className="px-1 text-sub text-muted-foreground">{r.mine && !run ? t('明细在下面填写和提交，下达后这里按行显示执行。') : t('本年度课题自身没有预算行。')}</p>}
    </section>

    {y.stage === 'fixed' && r.mine && <TopicChange r={r} year={year} rows={rows} cats={data.cats} setAct={setAct} onDone={reload} />}

    <Stack><Legacy><div>
      {/* 设备行的资源计划（0313）；劳务行经工资表发放（0315），只有课题负责人和财务岗看得到；明细的填报、修改、提交，下达后收起 */}
      <EquipPlan me={me} topic={r} year={year} stage={y.stage} lines={data.lines} cats={data.cats} units={units} canOwn={canAdjust} setAct={setAct} reload={reload} />
      <LaborPanel me={me} topic={r} year={year} units={units} persons={data.persons} setAct={setAct} reload={reload} />
      {r.mine && (run ? <details className="card"><summary>{t('申报明细（按三个月一期）')}</summary><BudgetPage me={me} start={String(year)} only={r.id} /></details> : <BudgetPage me={me} start={String(year)} only={r.id} />)}
    </div></Legacy></Stack>

    {!isPublic && (shifts.length > 0 || r.mine) && <section id="sec-shift">
      <SectionHead note={t('全年累计 {0} 以内直接生效，超过的报中心负责人', { 0: pctText(p.ratio) })} actions={p.canShift && <Btn onClick={() => setAct(p.shiftAct())}>{t('在预算行之间调剂')}</Btn>}>{t('调剂')}</SectionHead>
      {shifts.length === 0 ? <p className="px-1 text-sub text-muted-foreground">{y.stage !== 'issued' ? t('预算下达后、决算前可以调剂。') : rows.length < 2 ? t('只有一行预算，没有可以调剂的行。') : t('还没有调剂过。')}</p>
        : <DataTable label={t('调剂')} rows={shifts} id={(s) => s.id} initial={['d', 'desc']} cols={[
          { key: 'd', label: t('日期'), cell: (s) => day(s.created_at), sort: (s) => s.created_at }, { key: 'w', label: t('从哪行到哪行'), main: true, cell: (s) => <>{shiftText(s)}<span className="block text-small text-muted-foreground">{[s.requester_name, s.note, s.decide_note && t('批示：{0}', { 0: s.decide_note })].filter(Boolean).join(' · ')}</span></> },
          { key: 'a', label: t('金额'), right: true, cell: (s) => money(s.amount), sort: (s) => num(s.amount) }, { key: 's', label: t('情况'), wrap: true, cell: shiftState, sort: (s) => s.status }]}
          phone={(s) => ({ title: shiftText(s), sub: [day(s.created_at), s.note, shiftState(s)].filter(Boolean).join(' · '), value: money(s.amount) })} />}
      {shifts.some((s) => s.status === 'pending') && r.mine && <p className="mt-1.5 px-1 text-small text-muted-foreground">{t('有一笔调剂待中心负责人审批，审批完成后方可提交下一笔。')}</p>}
    </section>}

    {kids.length > 0 && <UnitSplit {...p} year={year} />}
    {!isPublic && myX.length > 0 && <CoinSplit rows={myX} />}
    {/* 复盘和预算期预算（原「年度决算」里本课题的一行），下达后才有 */}
    {run && <Stack><Legacy><div><Review me={me} start={String(year)} only={r.id} /></div></Legacy></Stack>}
  </div>;
}
// 核算完成、学校下达还没登记完的这一段：申请改核定数、加一行（0754）。登记下达以后在下面「复盘」的各行上申请
function TopicChange({ r, year, rows, cats, setAct, onDone }: { r: Project; year: number; rows: LineExec[]; cats: BudgetCategory[]; setAct: (a: Act) => void; onDone: () => void }) {
  // 与下面「复盘」读同一份（不带筛选），少一次请求；只留本课题的
  const { data: all, reload } = useViews<{ changes: FixedChangeRow[]; open: ChangeOpen[] }>({ changes: ['fixed_change'], open: ['budget_change_open'] });
  const data = all && { changes: all.changes.filter((c) => c.project_id === r.id), open: all.open.filter((o) => o.project_id === r.id) };
  if (!data || (data.open.every((o) => o.year !== year) && !data.changes.some((c) => c.year === year && c.status === 'pending'))) return null;
  const p = { topic: r, year, cats, changes: data.changes, open: data.open, setAct: (a: Act) => setAct(a), reload: () => { reload(); onDone(); } };
  return <Stack><Legacy><section className="card" id="sec-change"><h3>{t('调整预算')}</h3><p className="hint">{t('核算完成以后要改某一行的核定数，或者多加一行，在这里申请。申请办理期间照常支出，不影响别的课题。')}</p>
    <div className="scroll"><table><thead><tr><th>{t('预算行')}</th><th className="r">{t('核定数')}</th><th className="r">{t('已用')}</th><th /></tr></thead><tbody>{rows.map((l) => <tr key={l.id}><td className="wrap">{l.purpose}</td><td className="r">{money(l.fixed)}</td><td className="r">{money(l.used)}</td><td className="r"><LineChange {...p} line={l} /></td></tr>)}</tbody></table></div>
    <div className="actions" style={{ justifyContent: 'flex-start' }}><LineChange {...p} /></div></section></Legacy></Stack>;
}
const shiftText = (s: BudgetShift) => `${s.to_project_id ? `${s.project_name} · ` : ''}${s.from_purpose} → ${s.to_project_id ? `${s.to_project_name} · ` : ''}${s.to_purpose}`;
const shiftState = (s: BudgetShift) => (s.status === 'pending' ? t('待中心负责人审批') : s.status === 'rejected' ? t('未同意') : s.decided_by_name ? t('{decided_by_name} 已同意', { decided_by_name: s.decided_by_name }) : t('已生效'));

// 执行按研究单元分列（0302）：每个研究单元一行，外加课题自身一行（不指定研究单元的支出）。取 topic_unit_exec，与预算执行同一口径：
// 支出申请加兑成名义币的预算（兑换即算已入账，记在兑给的研究单元名下），所以合计等于本课题的已用、已入账。旁人看不到的已结束单元按视图带出的名称补一行
interface Cell { key: string; name: string; owner: string; href?: string; n: number; used: number; actual: number; committed: number; coin: number }
function UnitSplit({ r, run, data, kids, year, cap }: BudgetProps & { year: number }) {
  const ue = data.ue.filter((x) => x.topic_id === r.id && x.year === year);
  const cell = (uid: string | null) => { const x = ue.find((e) => e.unit_id === uid); return { n: x?.n ?? 0, used: num(x?.used), actual: num(x?.actual), committed: num(x?.committed), coin: num(x?.coin) }; };
  const rows: Cell[] = [...kids.map((k): Cell => ({ key: k.id, name: k.active ? k.name : `${k.name}${t('（已结束）')}`, owner: k.owner_name ?? '—', href: unitHref(k.id), ...cell(k.id) })),
    ...ue.filter((x) => x.unit_id && !kids.some((k) => k.id === x.unit_id)).map((x): Cell => ({ key: x.unit_id!, name: `${x.unit_name}${t('（已结束）')}`, owner: '—', ...cell(x.unit_id) })), { key: 'own', name: t('课题自身'), owner: r.owner_name ?? '—', ...cell(null) }];
  const used = rows.reduce((s, x) => s + x.used, 0), part = (x: Cell) => (used > 0 ? pct(x.used, used) : '—');
  if (!run) return null;
  return <section id="sec-papers"><SectionHead note={[t('合计 {0}', { 0: money(used) }), cap && t('距上限 {0}', { 0: money(num(cap.amount) - num(cap.used)) })].filter(Boolean).join(' · ')}>{t('按研究单元分列')}</SectionHead>
    <DataTable label={t('按研究单元分列')} rows={rows} id={(x) => x.key} href={(x) => x.href} initial={['u', 'desc']} cols={[
      { key: 'k', label: t('研究单元'), main: true, cell: (x) => <>{x.name}<span className="block text-small text-muted-foreground">{x.owner}</span></>, sort: (x) => x.name }, { key: 'n', label: t('申请'), right: true, wide: true, cell: (x) => x.n, sort: (x) => x.n }, { key: 'c', label: t('已承诺'), right: true, cell: (x) => money(x.committed), sort: (x) => x.committed },
      { key: 'a', label: t('已入账'), right: true, cell: (x) => <>{money(x.actual)}{x.coin > 0 && <span className="block text-small">{t('兑币 {0}', { 0: money(x.coin) })}</span>}</>, sort: (x) => x.actual }, { key: 'u', label: t('合计'), right: true, cell: (x) => <span className="text-foreground">{money(x.used)}</span>, sort: (x) => x.used }, { key: 'p', label: t('占比'), right: true, wide: true, cell: part, sort: (x) => x.used }]}
      phone={(x) => ({ title: x.name, sub: [x.owner, t('已承诺 {0}', { 0: money(x.committed) }), t('已入账 {0}', { 0: money(x.actual) }), x.coin > 0 && t('兑币 {0}', { 0: money(x.coin) })].filter(Boolean).join(' · '), value: `${money(x.used)} · ${part(x)}` })} /></section>;
}
// 兑给各研究单元的币（budget_coin_exchange），逐笔；兑换在「预算行」的「算力与模型接口」一行上办
function CoinSplit({ rows }: { rows: BudgetCoinExchange[] }) {
  return <section id="sec-coins"><SectionHead note={t('{0} 元兑成 {1} 名义币', { 0: money(rows.reduce((s, x) => s + num(x.amount), 0)), 1: rows.reduce((s, x) => s + num(x.coins), 0).toLocaleString(LOCALE) })}>{t('兑给研究单元的币')}</SectionHead>
    <DataTable label={t('兑给研究单元的币')} rows={rows} id={(x) => x.id} initial={['d', 'desc']} cols={[
      { key: 'd', label: t('日期'), cell: (x) => day(x.at), sort: (x) => x.at }, { key: 'q', label: t('季度'), wrap: true, wide: true, cell: (x) => qLabel(x.q_start), sort: (x) => x.q_start }, { key: 'u', label: t('研究单元'), main: true, cell: (x) => <>{x.unit_name}<span className="block text-small text-muted-foreground">{x.line_purpose}</span></>, sort: (x) => x.unit_name },
      { key: 'a', label: t('兑掉的预算'), right: true, cell: (x) => money(x.amount), sort: (x) => num(x.amount) }, { key: 'c', label: t('名义币'), right: true, cell: (x) => num(x.coins).toLocaleString(LOCALE), sort: (x) => num(x.coins) }, { key: 'b', label: t('经办'), cell: (x) => x.by_name ?? '—', sort: (x) => x.by_name }]}
      phone={(x) => ({ title: x.unit_name, sub: `${day(x.at)} · ${x.line_purpose} · ${x.by_name ?? '—'}`, value: `${money(x.amount)} → ${num(x.coins).toLocaleString(LOCALE)}` })} /></section>;
}

// ---------- 支出：本课题连同研究单元的申请，从申请到学校入账；点一行进那一份申请，在那里办 ----------
export function SpendPane({ reqs, projects }: { reqs: Req[]; projects: Project[] }) {
  const [all, setAll] = useState(false);
  const of = (s: Req['status']) => reqs.filter((x) => x.status === s), amt = (x: Req) => num(x.status === 'posted' ? x.posted_amount ?? x.amount : x.amount), sum = (l: Req[]) => money(l.reduce((s, x) => s + amt(x), 0));
  const open = reqs.filter((x) => ['pending', 'committed', 'at_school', 'returned'].includes(x.status)), posted = of('posted'), rows = all ? [...open, ...posted] : open;
  const stat = (label: string, s: Req['status']) => ({ label, value: t('{length} 笔', { length: of(s).length }), sub: s === 'at_school' && of('returned').length ? t('另有 {length} 笔被退回', { length: of('returned').length }) : sum(of(s)) });
  const where = (x: Req) => projects.find((p) => p.id === x.project_id)?.name ?? x.project_name ?? '—', state = (x: Req) => REQ[x.status][0];
  return <div id="sec-spend"><PaneHead title={t('支出')} actions={<Btn href="#/requests">{t('全部支出申请')}</Btn>} />
    <Stats items={[stat(t('待确认、核对'), 'pending'), stat(t('待提交学校'), 'committed'), stat(t('学校审核中'), 'at_school'), stat(t('已入账'), 'posted')]} />
    <SectionHead note={t('{length} 笔', { length: rows.length })} actions={posted.length > 0 && <Btn onClick={() => setAll(!all)}>{all ? t('只看在途的') : t('连同已入账的 {0} 笔', { 0: posted.length })}</Btn>}>{all ? t('在途和已入账') : t('在途')}</SectionHead>
    {rows.length === 0 ? <Blank>{t('没有在途的支出申请。逐笔明细只有申请人、负责人和财务岗看得到。')}</Blank>
      : <DataTable label={t('支出申请')} rows={rows} id={(x) => x.id} href={(x) => `#/req/${x.id}`} initial={['d', 'desc']} cols={[
        { key: 't', label: t('事项'), main: true, cell: (x) => <>{x.title}<span className="block text-small text-muted-foreground">{[where(x), x.line_purpose].filter(Boolean).join(' · ')}</span></>, sort: (x) => x.title }, { key: 'u', label: t('申请人'), cell: (x) => x.requester_name ?? '—', sort: (x) => x.requester_name },
        { key: 's', label: t('情况'), cell: (x) => <span className="text-foreground">{state(x)}</span>, sort: state }, { key: 'a', label: t('金额'), right: true, cell: (x) => money(amt(x)), sort: amt }, { key: 'd', label: t('提交'), right: true, wide: true, cell: (x) => day(x.created_at), sort: (x) => x.created_at }]}
        phone={(x) => ({ title: x.title, sub: [where(x), x.requester_name, state(x)].filter(Boolean).join(' · '), value: money(amt(x)) })} />}
  </div>;
}

// ---------- 研究单元 ----------
// 本期推进取 unit_progress：只有单元的负责人、名单里的人、所属课题的负责人和中心负责人读得到（0626）；读不到的只写本期双周表登没登
export function UnitsPane({ rows, prog, stalled, stageOf }: { rows: ResearchUnit[]; prog: Map<string, UnitProgress>; stalled: Set<string>; stageOf: (u: ResearchUnit) => string | null }) {
  const pg = (u: ResearchUnit) => { const p = u.unit_status === 'active' ? prog.get(u.id) : undefined; return p ? progressOf(p) : null; };
  const now = (u: ResearchUnit) => { const x = pg(u); return u.unit_status !== 'active' ? '—' : x ? `${x.done} / ${x.n}` : u.biweekly_in ? t('双周表已登') : t('双周表未登'); };
  const state = (u: ResearchUnit) => stageOf(u) ?? (stalled.has(u.id) ? t('停滞') : UNIT_STATUS[u.unit_status]);
  return <div id="sec-units"><PaneHead title={t('研究单元')} sub={rows[0] ? t('本期 {0} 起', { 0: day(rows[0].period_start) }) : undefined} actions={<Btn href="#/research">{t('研究目录')}</Btn>} />
    {rows.length === 0 ? <Blank>{t('本课题下还没有研究单元。')}</Blank>
      : <DataTable label={t('研究单元')} rows={rows} id={(u) => u.id} href={(u) => unitHref(u.id)} cols={[
        { key: 'n', label: t('研究单元'), main: true, cell: (u) => <>{u.name}<span className="block text-small text-muted-foreground">{milestone(u)}</span></>, sort: (u) => u.name }, { key: 'o', label: t('负责人'), cell: (u) => u.owner_name ?? '—', sort: (u) => u.owner_name },
        { key: 'p', label: t('本期推进'), cell: (u) => { const x = pg(u); return x ? <span className="inline-flex items-center gap-2"><ProgressRing value={x.n ? x.done / x.n : 0} size={20} stroke={3} label={t('{0}：本期推进 {1} 项做了 {2} 项', { 0: u.name, 1: x.n, 2: x.done })} />{now(u)}</span> : now(u); }, sort: (u) => { const x = pg(u); return x ? x.done / Math.max(1, x.n) : null; } },
        { key: 's', label: t('状态'), cell: (u) => <span className="text-foreground">{state(u)}</span>, sort: state }]}
        phone={(u) => ({ title: u.name, sub: [u.owner_name, u.unit_status === 'active' && t('本期 {0}', { 0: now(u) }), milestone(u)].filter(Boolean).join(' · '), value: state(u) })} />}
  </div>;
}
