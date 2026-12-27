// 工资 › 工资表（/staff/salary/<年-月>）和本人的工资条（/salary，头像菜单进）。
// 每月一张工资表，走完三步：财务岗提交 → 中心负责人确认 → 财务岗支出确认，之后本人看到工资条。左边是月份（按中心年度分组，11 月起算、按结束那年命名），下面是「级别」「发放办法」两项：基本工资由级别带出，发放办法定这个人按不按它发；右边是选中的那一项。
// 主操作按岗位和状态：财务岗没有当月表时「新建工资表」、草稿时「提交确认」、中心负责人确认后「支出确认」；中心负责人等他时是「确认」。其余的（退回、加人、删除草稿……）是标题右边的按钮。
// 视图、rpc 与 pages/Salary.tsx 相同。
import { useState, type ReactNode } from 'react';
import { saveEdit } from '../../finedit';
import { rpc, useViews, type LaborEntry, type LaborLine, type Me } from '../../api';
import { LABOR_STATUS } from '../../pages/Labor';
import { can, money, num } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { qFY } from '../../token';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Loading } from '../kit';
import { DataTable, PickBar, type Col } from '../table';
import { BatchLine, EditCell, eachOf, type BatchDone } from './cell';
import { AddPeople, DraftHead, LackPanel, SoftGaps, cellId, lacksPay } from './SalaryDraft';
import { PAY_WAYS, RANKS } from '../people/data';
import { Group, GroupHead, GroupRow } from '../group';
import { Blank, Btn, MenuButton, SectionHead } from '../split';
import { Acts, ListGroup, ListRow, ObjTitle, PrimaryBtn, RowBtn, RunAct, Split, StepStrip, Timeline, md, useFinBar, type FinAct, type ObjAct } from './kit';

// 级别对应的旧写法（序列、几级），存的时候用
const GRADE: Record<string, [string, string]> = { intern: ['research', '九级'], assistant: ['research', '八级'], researcher: ['research', '七级'], rising_star: ['research', '六级'], pi: ['research', '五级'], director: ['research', '四级'],
  admin_10: ['admin', '十级'], admin_9: ['admin', '九级'], admin_8: ['admin', '八级'], admin_7: ['admin', '七级'], admin_6: ['admin', '六级'] };
interface Grade { id: string; track: string; grade: string; label: string; base: string; active: boolean; people: number; rank: string | null; rank_label: string | null; updated_by_name: string | null; updated_at: string }
interface Month { month: string; status: 'draft' | 'submitted' | 'approved' | 'confirmed'; legacy: boolean; note: string | null; people: number; total: string; labor_n?: number; labor_total?: string; labor_pending?: number; created_by_name: string | null; confirmed_by_name: string | null; confirmed_at: string | null;
  submitted_by_name: string | null; submitted_at: string | null; director_by_name: string | null; director_at: string | null; return_note: string | null;
  can_submit: boolean; can_director_decide: boolean; can_confirm_pay: boolean }
interface Bonus { id: string; reason: string; amount: string }
interface Line { id: string; month: string; person_id: string; person_name: string; grade_label: string | null; base: string; amount: string; adjust_note: string | null; campus: 'in' | 'out' | null; campus_due?: 'in' | 'out' | null; status: string; legacy: boolean; mine: boolean; charge_line_id?: string | null; charge_label?: string | null; bonus_total?: string; bonuses?: Bonus[] }
interface P { id: string; name: string; kind: string | null; status: string; pay_grade_id: string | null; grade_label: string | null; base: string | null; way: string; way_label: string }

const TRACK: [string, string][] = [['admin', t('行政')], ['research', t('研究')], ['professor', t('教授')]];
const CAMPUS: Record<string, string> = { in: t('校内'), out: t('校外') };
const ym = (d: string) => t('{0} 年 {1} 月', { 0: d.slice(0, 4), 1: Number(d.slice(5, 7)) });
const mo = (d: string) => t('{0} 月', { 0: Number(d.slice(5, 7)) });
const thisMonth = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7);
const STATUS: Record<Month['status'], string> = { draft: t('草稿'), submitted: t('等中心负责人确认'), approved: t('等支出确认'), confirmed: t('已确认') };

const monthHref = (m: string) => `#/staff/salary/${m.slice(0, 7)}`;

export function FinSalary({ me, arg = '' }: { me: Me; arg?: string }) {
  const mobile = useIsMobile();
  const edit = can(me, 'salary.manage');
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ grades: Grade[]; months: Month[]; lines: Line[]; people: P[]; labor: LaborEntry[]; llines: LaborLine[] }>({ grades: ['pay_grade'], months: ['salary_month'], lines: ['salary_line'], people: ['salary_people'],
    labor: ['labor_entry'], llines: ['labor_line'] });
  const [act, setAct] = useState<FinAct | null>(null);
  const [adding, setAdding] = useState<string[] | null>(null), [lack, setLack] = useState(false), [picked, setPicked] = useState<Set<string>>(new Set()), [batch, setBatch] = useState<BatchDone | null>(null);
  const side = edit && (arg === 'grades' || arg === 'people') ? arg : null;
  const months = [...(data?.months ?? [])].sort((a, b) => b.month.localeCompare(a.month));
  // 等本人办的那张排在前面选中：中心负责人等确认的、财务岗的草稿和等支出确认的
  const waiting = months.find((m) => (m.status === 'submitted' && m.can_director_decide) || (m.status === 'approved' && m.can_confirm_pay) || (edit && !director && m.status === 'draft'));
  const cur = months.find((m) => m.month.slice(0, 7) === arg) ?? (mobile || side ? undefined : waiting ?? months[0]);
  const lines = (data?.lines ?? []).filter((l) => l.month === cur?.month).sort((a, b) => num(b.base) - num(a.base) || a.person_name.localeCompare(b.person_name, 'zh'));
  const draft = edit && cur?.status === 'draft';
  const grades = [...(data?.grades ?? [])].sort((a, b) => a.track.localeCompare(b.track) || Number(a.base) - Number(b.base));
  const activeG = new Set(grades.filter((g) => g.active).map((g) => g.id));
  const people = [...(data?.people ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const inSheet = new Set(lines.map((l) => l.person_id));
  const addable = people.filter((p) => !inSheet.has(p.id));
  const unset = people.filter((p) => p.way === 'undecided');
  const gradeName = (g: Grade) => t(g.rank_label ?? g.label);
  const lineOpts: [string, string][] = (data?.llines ?? []).filter((l) => l.live && num(l.rest) > 0).sort((a, b) => a.topic_code.localeCompare(b.topic_code))
    .map((l) => [l.id, t('{0} {1}（剩余 {2}）', { 0: l.topic_code, 1: l.purpose, 2: money(l.rest) })]);

  // 上一张：这个人上次的金额、原因、劳务行，草稿里拿来做建议；上一张有、这张没有的人单独写明，免得以为都带过来了
  const prevMonth = cur && months.find((x) => x.month < cur.month && !x.legacy)?.month;
  const prevOf = new Map((data?.lines ?? []).filter((l) => l.month === prevMonth).map((l) => [l.person_id, l]));
  const gone = draft ? [...prevOf.values()].filter((l) => !inSheet.has(l.person_id)) : [], canBack = gone.filter((l) => addable.some((p) => p.id === l.person_id));
  const chosen = draft ? lines.filter((l) => picked.has(l.id)) : [];
  const batchRun = async (xs: Line[], run: (l: Line) => Promise<unknown>) => { setBatch(await eachOf(xs, (l) => l.person_name, run)); setPicked(new Set()); };
  // ---------- 办理（与 pages/Salary.tsx 同一组 rpc） ----------
  const newAct: FinAct = { title: t('新建工资表'), label: t('新建'),
    hint: t('名单由你手动选定。勾选「沿用上一张工资表的名单」会把上一张里仍在岗的人带过来，基本工资按各人现在的级别和发放办法重新取，校内外按这个月的学校身份带出。'),
    fields: [{ name: 'month', label: t('月份'), type: 'month', value: thisMonth() }, { name: 'copy', label: t('沿用上一张工资表的名单'), type: 'check', value: 'true', required: false }],
    run: async (v) => { await rpc('open_salary_month', { month: `${v.month}-01`, copy: v.copy === 'true' }); go(monthHref(v.month)); } };
  const gradeAct = (g?: Grade): FinAct => ({ title: g ? t('改「{0}」的基本工资', { 0: gradeName(g) }) : t('新增级别的基本工资'), label: t('保存'), hint: t('改基本工资只影响以后新加的工资条，已经列入工资表的金额不变。'),
    fields: [...(g ? [] : [{ name: 'rank', label: t('级别'), options: RANKS.filter(([k]) => !grades.some((x) => x.rank === k)) }]),
      { name: 'base', label: t('每月基本工资（元）'), type: 'number', value: g?.base ?? '' }, { name: 'active', label: t('在用'), type: 'check', value: g ? String(g.active) : 'true', required: false }],
    run: (v) => (g ? saveEdit('pay_grade', g.id, { base: g.base, active: String(g.active) }, v) : rpc('save_pay_grade', { id: null, track: GRADE[v.rank][0], grade: GRADE[v.rank][1], base: Number(v.base), active: v.active === 'true' })) });
  const personWayAct = (p: P): FinAct => ({ title: t('{0}的发放办法', { 0: p.name }), label: t('保存'), hint: t('只影响以后新加的工资条，已经列入工资表的金额不变。'),
    fields: [{ name: 'way', label: t('发放办法'), type: 'radio', options: PAY_WAYS, value: p.way }],
    run: (v) => saveEdit('person_pay', p.id, { way: p.way }, v) });
  const m = cur;
  const acts = !m ? null : {
    chargeAll: { title: t('全部计入劳务行'), label: t('全部计入'), hint: t('本月还没计入劳务行的工资条，都计入所选的劳务行（如中心公共开支的固定工资行）。合计超出这一行剩余的整批计入不了。'),
      fields: [{ name: 'line', label: t('劳务行'), options: lineOpts }], run: (v) => rpc('charge_salary_month', { month: m.month, line: v.line }) } as FinAct,
    submit: { title: t('提交确认 {0} 工资表', { 0: ym(m.month) }), label: t('提交确认'), hint: <>{t('{people} 人，合计 {0} 元。提交后不能再改，等中心负责人确认。', { people: m.people, 0: money(m.total) })}<SoftGaps lines={lines} /></>, fields: [], run: () => rpc('submit_salary_month', { month: m.month }) } as FinAct,
    ok: { title: t('确认 {0} 工资表', { 0: ym(m.month) }), label: t('确认'), hint: t('{people} 人，合计 {0} 元。确认后等财务岗点「支出确认」，本人才看得到工资条。', { people: m.people, 0: money(m.total) }), fields: [], run: () => rpc('director_decide_salary_month', { month: m.month, ok: true, note: null }) } as FinAct,
    back: { title: t('退回 {0} 工资表', { 0: ym(m.month) }), question: t('退回 {0} 工资表？', { 0: ym(m.month) }), label: t('退回给财务岗'), danger: true, hint: t('退回后回到草稿，财务岗修改后可以再提交。退回原因会私信财务岗。'),
      fields: [{ name: 'note', label: t('退回原因'), type: 'area' }], run: (v) => rpc('director_decide_salary_month', { month: m.month, ok: false, note: v.note }) } as FinAct,
    pay: { title: t('支出确认 {0} 工资表', { 0: ym(m.month) }), label: t('支出确认'), hint: t('{people} 人，合计 {0} 元。支出确认后计入支出，并私信每人工资条，本人即可看到自己的工资条。', { people: m.people, 0: money(m.total) }), fields: [], run: () => rpc('confirm_salary_month', { month: m.month }) } as FinAct,
    del: { title: t('删除 {0} 工资表', { 0: ym(m.month) }), question: t('删除 {0} 的工资表草稿？', { 0: ym(m.month) }), label: t('删除草稿'), danger: true, hint: t('草稿连同名单一起删除。'), fields: [], run: async () => { await rpc('delete_salary_month', { month: m.month }); go('#/staff/salary', true); } } as FinAct,
    undo: { title: t('撤回确认 {0} 工资表', { 0: ym(m.month) }), question: t('撤回 {0} 工资表的确认？', { 0: ym(m.month) }), label: t('撤回确认'), danger: true,
      hint: m.status === 'approved' ? t('中心负责人已确认、还没支出确认：撤回后回到草稿，还没计入支出；改完要重新提交中心负责人确认。原因会记在工资表上，并私信确认的中心负责人。') : t('撤回后本人暂时看不到这个月的工资条，改完要重新提交中心负责人确认。原因会记在工资表上。'),
      fields: [{ name: 'note', label: t('撤回原因'), type: 'area' }], run: (v) => rpc('unconfirm_salary_month', { month: m.month, note: v.note }) } as FinAct,
  };
  // 缺必填的先列出来是谁，不等后台一次报一个
  const waitLabor = (data?.labor ?? []).filter((e) => e.month === cur?.month && e.source === 'topic' && e.status === 'pending').length;
  const trySubmit = () => { if (!acts) return; if (lines.some(lacksPay) || waitLabor > 0) setLack(true); else setAct(acts.submit); };
  const hasThis = months.some((x) => x.month.slice(0, 7) === thisMonth());
  // 主操作：中心负责人只有「确认」；财务岗按状态
  const primary: FinAct | null = !acts || !m ? (edit && !director && !hasThis ? newAct : null)
    : m.status === 'submitted' && m.can_director_decide ? acts.ok
    : director ? null
    : m.status === 'approved' && m.can_confirm_pay ? acts.pay
    : draft ? acts.submit
    : edit && !hasThis ? newAct : null;
  // 其余的办理：标题右边的按钮
  const more: (ObjAct | false)[] = !acts || !m ? [] : [
    m.status === 'submitted' && m.can_director_decide && { label: t('退回'), onClick: () => setAct(acts.back) },
    draft && { label: t('加人'), onClick: () => setAdding([]), disabled: addable.length === 0 },
    draft && { label: t('全部计入劳务行'), onClick: () => setAct(acts.chargeAll), disabled: lines.length === 0 || lineOpts.length === 0 },
    director && draft && { label: t('提交确认'), onClick: () => trySubmit() },
    director && m.status === 'approved' && m.can_confirm_pay && { label: t('支出确认'), onClick: () => setAct(acts.pay) },
    draft && { label: t('删除草稿'), onClick: () => setAct(acts.del) },
    edit && (m.status === 'confirmed' || m.status === 'approved') && !m.legacy && { label: t('撤回确认'), onClick: () => setAct(acts.undo) },
  ];
  const status = !data ? undefined : waiting && waiting.status === 'submitted' && waiting.can_director_decide ? t('{0}工资表等你确认', { 0: mo(waiting.month) })
    : waiting?.status === 'approved' && waiting.can_confirm_pay ? t('{0}工资表等支出确认', { 0: mo(waiting.month) }) : cur ? `${ym(cur.month)} · ${STATUS[cur.status]}` : undefined;
  useFinBar({
    status,
    primary: side === 'grades' ? <PrimaryBtn onClick={() => setAct(gradeAct())}>{t('新增级别的基本工资')}</PrimaryBtn> : side ? undefined
      : primary ? <PrimaryBtn onClick={() => (primary === acts?.submit ? trySubmit() : setAct(primary))}>{primary.label === t('新建') ? t('新建工资表') : primary.label}</PrimaryBtn> : undefined,
  }, [status, m?.month, m?.status, primary?.title, side, draft ? data?.lines : null, waitLabor]);
  if (!data) return <Loading error={error} />;

  // 劳务（课题提报、经工资表发）：按人合计已确认的
  const labor = data.labor.filter((e) => e.month === cur?.month && e.source === 'topic');
  const laborOf = (pid: string) => labor.filter((e) => e.person_id === pid && e.status === 'confirmed');
  const laborSum = (pid: string) => laborOf(pid).reduce((s, e) => s + num(e.amount), 0);
  const pending = labor.filter((e) => e.status === 'pending');

  // ---------- 左边：月份，按中心年度分组 ----------
  const byYear = new Map<number, Month[]>();
  for (const x of months) byYear.set(qFY(x.month.slice(0, 10)), [...(byYear.get(qFY(x.month.slice(0, 10))) ?? []), x]);
  const list = <>
    {months.length > 0 && edit && primary !== newAct && <div className="mb-3 px-1"><Btn onClick={() => setAct(newAct)}>{t('新建工资表')}</Btn></div>}
    {months.length === 0 && <p className="mb-3 px-2.5 text-sub text-muted-foreground">{t('还没有工资表。')}</p>}
    {[...byYear.entries()].map(([y, ms]) => <ListGroup key={y} title={t('{0} 年度', { 0: y })}>
      {ms.map((x) => <ListRow key={x.month} title={mo(x.month)} sub={`${t('{0} 人', { 0: x.people })} · ${x === waiting && x.status === 'submitted' && x.can_director_decide ? t('等你确认') : STATUS[x.status]}`}
        value={money(num(x.total) + num(x.labor_total ?? 0))} valueSub={md(x.confirmed_at ?? x.director_at ?? x.submitted_at ?? x.month)} selected={cur?.month === x.month} href={monthHref(x.month)} />)}
    </ListGroup>)}
    {edit && <ListGroup title={t('基本工资')}>
      <ListRow title={t('级别')} sub={t('{0} 个在用', { 0: activeG.size })} selected={side === 'grades'} href="#/staff/salary/grades" />
      <ListRow title={t('发放办法')} sub={unset.length ? t('{0} 位未定', { 0: unset.length }) : t('都已定')} selected={side === 'people'} href="#/staff/salary/people" />
    </ListGroup>}
  </>;

  // ---------- 右边：选中的工资表 ----------
  const stepState = (i: number): 'done' | 'now' | 'todo' => { const at = { draft: 1, submitted: 2, approved: 3, confirmed: 5 }[cur?.status ?? 'draft']; return i < at ? 'done' : i === at ? 'now' : 'todo'; };
  const when = (v: string | null) => (v ? md(v) : '');
  const steps = cur ? [
    { name: t('财务岗提交'), sub: cur.submitted_at ? `${when(cur.submitted_at)} ${cur.submitted_by_name ?? ''}` : cur.status === 'draft' ? t('编表中') : '', state: stepState(1) },
    { name: t('中心负责人确认'), sub: cur.director_at ? `${when(cur.director_at)} ${cur.director_by_name ?? ''}` : stepState(2) === 'now' ? t('现在') : '', state: stepState(2) },
    { name: t('财务岗支出确认'), sub: cur.confirmed_at ? `${when(cur.confirmed_at)} ${cur.confirmed_by_name ?? ''}` : stepState(3) === 'now' ? t('现在') : t('确认后锁定'), state: stepState(3) },
    { name: t('本人看到工资条'), sub: cur.status === 'confirmed' ? t('已私信') : t('头像菜单'), state: stepState(4) },
  ] : [];
  // 奖金（0696）：可设多项，每项写原因和金额；计入劳务行以后不能再改
  const bonusAct = (l: Line, b?: Bonus): FinAct => ({ title: b ? t('改奖金：{person_name}', { person_name: l.person_name }) : t('加奖金：{person_name}', { person_name: l.person_name }), label: b ? t('保存') : t('添加'),
    hint: t('基本工资 {0} 元，已有奖金 {1} 元。实发为两者合计。', { 0: money(l.base), 1: money(l.bonus_total ?? 0) }),
    fields: [{ name: 'reason', label: t('奖金原因'), type: 'area', value: b?.reason ?? '' }, { name: 'amount', label: t('奖金金额（元）'), type: 'number', value: b?.amount ?? '' }],
    run: (v) => (b ? saveEdit('salary_bonus', b.id, { reason: b.reason, amount: b.amount }, v) : rpc('add_salary_bonus', { line: l.id, reason: v.reason, amount: Number(v.amount) })) });
  // 校内外按这个月的学校身份带出；单位没登记的才手选
  const campusAct = (l: Line): FinAct => ({ title: t('{person_name}是校内还是校外', { person_name: l.person_name }), label: t('保存'), hint: l.campus_due ? t('按这个月的学校身份带出。') : t('还没有登记所在单位，先手选，只对这个月这一行有效。单位请人事在「人员」里登记。'),
    fields: [{ name: 'campus', label: t('校内或校外'), type: 'radio', options: l.campus_due ? [[l.campus_due, CAMPUS[l.campus_due]]] : [['in', t('校内')], ['out', t('校外')]], value: l.campus_due ?? l.campus ?? '' }],
    run: (v) => saveEdit('salary_line', l.id, { campus: l.campus }, v) });
  // 草稿里点格子就改，存好落到下一行的同一格；缺的那几样用 id 找得到（表头点了跳过来）
  const campusCell = (l: Line) => (!draft ? (l.campus ? CAMPUS[l.campus] : '—') : <span id={cellId(l, 'campus')}><EditCell col="sal-campus" name={l.person_name} label={t('校内或校外')} text={l.campus ? CAMPUS[l.campus] : ''} empty={t('待补')}
    fields={l.campus && l.campus === l.campus_due ? undefined : () => campusAct(l).fields} hint={campusAct(l).hint} save={(v) => saveEdit('salary_line', l.id, { campus: l.campus }, v).then(() => reload())} /></span>);
  const payCell = (l: Line) => { const old = prevOf.get(l.person_id), sug = lacksPay(l) && old && num(old.amount) > 0 && old.adjust_note && !(old.bonuses ?? []).length ? old : null, due = num(l.base) + num(l.bonus_total ?? 0);
    return <span id={cellId(l, 'pay')}><EditCell right col="sal-pay" name={l.person_name} label={t('实发')} blank={!!sug} text={num(l.amount) > 0 ? <span className="text-foreground">{short(l.amount)}</span> : ''} empty={t('填金额')}
      note={num(l.amount) > 0 && (l.adjust_note ? <span className="block text-small whitespace-normal">{l.adjust_note}</span> : lacksPay(l) ? <span className="block text-small text-bad">{t('还缺原因')}</span> : null)}
      fields={() => [{ name: 'amount', label: t('实发（元）'), type: 'number', value: num(l.amount) > 0 ? String(num(l.amount)) : sug ? String(num(sug.amount)) : '' }, { name: 'note', label: t('原因'), value: l.adjust_note ?? sug?.adjust_note ?? '', required: lacksPay(l) }]}
      hint={<>{due > 0 ? t('基本工资加奖金是 {0}。不一样的写原因；改回这个数就清掉原因。', { 0: money(due) }) : t('没有基本工资，也没有奖金：写金额和原因。')}{sug && <span className="block">{t('建议：先带上了上一张的金额和原因，可以改。')}</span>}</>}
      save={(v) => saveEdit('salary_line', l.id, { amount: l.amount, note: l.adjust_note }, v).then(() => reload())} /></span>; };
  // 上一张用的劳务行还有剩余的排最前，写明是建议
  const chargeOpts = (l: Line): [string, string][] => { const last = prevOf.get(l.person_id)?.charge_line_id, own = l.charge_line_id && !lineOpts.some(([k]) => k === l.charge_line_id) ? [[l.charge_line_id, l.charge_label ?? ''] as [string, string]] : [];
    const xs = [...own, ...lineOpts]; return [...xs.filter(([k]) => k === last).map(([k, n]): [string, string] => [k, t('{0} · 建议，上一张用的', { 0: n })]), ...xs.filter(([k]) => k !== last), ['', t('不计入')]]; };
  const chargeCell = (l: Line) => { const can = num(l.amount) > 0 && lineOpts.length + Number(!!l.charge_line_id) > 0;
    return <span id={cellId(l, 'charge')}>{can ? <EditCell col="sal-charge" name={l.person_name} label={t('劳务行')} text={l.charge_line_id ? <span className="text-small whitespace-normal">{l.charge_label}</span> : ''} empty={t('没挂')}
      fields={() => [{ name: 'charge', label: t('劳务行'), required: false, value: l.charge_line_id ?? '', options: chargeOpts(l) }]} hint={t('实发 {0} 元从这一行出，超出剩余的计入不了。', { 0: money(l.amount) })}
      save={(v) => saveEdit('salary_line', l.id, { charge: l.charge_line_id }, v).then(() => reload())} /> : <span className="text-small">{num(l.amount) <= 0 ? t('先填金额') : t('没有可用的劳务行')}</span>}</span>; };
  const bonusText = (l: Line) => { const bs = l.bonuses ?? []; return bs.length ? <>{short(l.bonus_total ?? 0)}<span className="block text-small whitespace-normal">{bs.map((b) => b.reason).join(t('、'))}</span></> : ''; };
  const bonusCell = (l: Line) => { const bs = l.bonuses ?? []; if (!draft || l.charge_line_id || bs.length > 1) return bonusText(l) || '—';
    return <EditCell right col="sal-bonus" name={l.person_name} label={t('奖金')} text={bonusText(l)} empty="—" fields={() => bonusAct(l, bs[0]).fields} hint={bonusAct(l, bs[0]).hint} save={(v) => bonusAct(l, bs[0]).run(v).then(() => reload())} />; };
  const rowMenu = (l: Line) => <MenuButton label={t('办理')} acts={[
    { label: t('加奖金'), sub: l.charge_line_id ? t('已计入劳务行，先选「不计入」') : undefined, disabled: !!l.charge_line_id, onClick: () => setAct(bonusAct(l)) },
    ...(l.bonuses ?? []).flatMap((b) => [{ label: t('改奖金：{0}', { 0: b.reason }), disabled: !!l.charge_line_id, onClick: () => setAct(bonusAct(l, b)) },
      { label: t('删奖金：{0}', { 0: b.reason }), disabled: !!l.charge_line_id, onClick: () => setAct({ title: t('删除奖金：{0}', { 0: b.reason }), question: t('删除{0}的这项奖金？', { 0: l.person_name }), label: t('删除'), danger: true, fields: [], run: () => rpc('remove_salary_bonus', { id: b.id }) }) }]),
    { label: t('移出'), onClick: () => setAct({ title: t('移出 {0}', { 0: l.person_name }), question: t('把 {0} 移出这张工资表？', { 0: l.person_name }), label: t('移出'), danger: true, fields: [], run: () => rpc('remove_salary_line', { line: l.id }) }) },
  ]} />;
  const total = { base: lines.reduce((s, l) => s + num(l.base), 0), labor: lines.reduce((s, l) => s + laborSum(l.person_id), 0), pay: lines.reduce((s, l) => s + num(l.amount) + laborSum(l.person_id), 0) };
  const short = (v: number | string) => money(v).replace(/\.00$/, ''), payOf = (l: Line) => num(l.amount) + laborSum(l.person_id);
  const laborCell = (l: Line) => { const xs = laborOf(l.person_id); return xs.length ? <>{short(laborSum(l.person_id))}<span className="block text-small">{xs.map((e) => e.topic_name).join(t('、'))}</span></> : '—'; };
  const anyLabor = labor.some((e) => e.status === 'confirmed');
  // 草稿：几样都在表里填，级别和基本工资写在姓名下面，省出地方
  const draftCols: Col<Line>[] = [
    { key: 'name', label: t('姓名'), main: true, cell: (l) => <>{l.person_name}<span className="block text-small text-muted-foreground">{l.grade_label ?? t('没有级别')} · {num(l.base) > 0 ? t('基本 {0}', { 0: short(l.base) }) : t('没有基本工资')}</span></>, sort: (l) => l.person_name },
    { key: 'campus', label: t('校内外'), cell: campusCell, sort: (l) => l.campus }, { key: 'bonus', label: t('奖金'), right: true, wide: true, wrap: true, cell: bonusCell, sort: (l) => num(l.bonus_total ?? 0) },
    ...(anyLabor ? [{ key: 'labor', label: t('劳务（课题）'), right: true, wide: true, cell: laborCell, sort: (l: Line) => laborSum(l.person_id) }] : []),
    { key: 'pay', label: t('实发'), right: true, wrap: true, cell: payCell, sort: (l) => num(l.amount) }, { key: 'charge', label: t('劳务行'), wrap: true, cell: chargeCell, sort: (l) => l.charge_label },
    { key: 'do', label: '', right: true, cell: rowMenu },
  ];
  const lineCols: Col<Line>[] = draft ? draftCols : [
    { key: 'name', label: t('姓名'), main: true, cell: (l) => <>{l.person_name}{l.adjust_note && <span className="block text-small text-muted-foreground">{l.adjust_note}</span>}</>, sort: (l) => l.person_name },
    { key: 'grade', label: t('级别'), cell: (l) => l.grade_label ?? '—', sort: (l) => l.grade_label }, { key: 'campus', label: t('校内/校外'), cell: campusCell, sort: (l) => l.campus },
    { key: 'base', label: t('基本工资'), right: true, cell: (l) => short(l.base), sort: (l) => num(l.base) },
    { key: 'bonus', label: t('奖金'), right: true, wrap: true, cell: bonusCell, sort: (l) => num(l.bonus_total ?? 0) },
    { key: 'labor', label: t('劳务（课题）'), right: true, wide: true, cell: laborCell, sort: (l) => laborSum(l.person_id) }, { key: 'pay', label: t('实发'), right: true, cell: (l) => <span className="text-foreground">{short(payOf(l))}</span>, sort: payOf },
  ];
  const back = { label: t('工资表'), href: '#/staff/salary' };
  const gradesPage = <>
    <ObjTitle title={t('级别')} back={back} sub={t('改基本工资只影响以后新加的工资条')} />
    {grades.length === 0 ? <Blank action={<Btn onClick={() => setAct(gradeAct())}>{t('新增级别的基本工资')}</Btn>}>{t('还没有填过基本工资。')}</Blank> : <DataTable label={t('级别')} rows={grades} id={(g) => g.id} cols={[
      { key: 'label', label: t('级别'), main: true, cell: (g) => <>{gradeName(g)}{!g.active && t('（停用）')}</>, sort: (g) => g.label }, { key: 'track', label: t('序列'), cell: (g) => TRACK.find(([k]) => k === g.track)?.[1] ?? g.track, sort: (g) => g.track },
      { key: 'base', label: t('每月基本工资'), right: true, cell: (g) => <EditCell right col="grade-base" name={gradeName(g)} label={t('每月基本工资')} text={money(g.base)} fields={() => gradeAct(g).fields.slice(0, 1)} hint={gradeAct(g).hint} save={(v) => saveEdit('pay_grade', g.id, { base: g.base }, v).then(() => reload())} />, sort: (g) => num(g.base) }, { key: 'n', label: t('在岗人数'), right: true, cell: (g) => g.people, sort: (g) => g.people },
      { key: 'do', label: '', right: true, cell: (g) => <Button size="sm" variant="secondary" onClick={() => setAct(gradeAct(g))}>{t('修改')}</Button> },
    ]} phoneRow={(g) => <RowBtn title={<>{gradeName(g)}{!g.active && t('（停用）')}</>} sub={t('{0} 人在岗', { 0: g.people })} value={money(g.base)} label={t('修改')} onClick={() => setAct(gradeAct(g))} />} />}
  </>;
  const wayText = (p: P) => t(p.way_label);
  const peoplePage = <>
    <ObjTitle title={t('发放办法')} back={back} sub={t('基本工资由级别带出，级别由中心负责人改；发放办法不是「基本工资」的记 0。')} />
    {people.length === 0 ? <Blank action={<Btn href="#/people">{t('去人员档案')}</Btn>}>{t('没有在岗或非编的人员档案。')}</Blank> : <DataTable label={t('发放办法')} rows={people} id={(p) => p.id} cols={[
      { key: 'name', label: t('姓名'), main: true, cell: (p) => p.name, sort: (p) => p.name }, { key: 'grade', label: t('级别'), cell: (p) => p.grade_label && t(p.grade_label), sort: (p) => p.grade_label }, { key: 'way', label: t('发放办法'), wrap: true, cell: (p) => <EditCell col="pay-way" name={p.name} label={t('发放办法')} text={wayText(p)} fields={() => personWayAct(p).fields} hint={personWayAct(p).hint} save={(v) => personWayAct(p).run(v).then(() => reload())} />, sort: (p) => p.way },
      { key: 'base', label: t('基本工资'), right: true, cell: (p) => (p.base == null ? '—' : money(p.base)), sort: (p) => (p.base == null ? null : num(p.base)) },
    ]} phoneRow={(p) => <RowBtn title={p.name} sub={<>{p.grade_label && t(p.grade_label)} · {wayText(p)}</>} value={p.base == null ? '—' : money(p.base)} label={t('修改')} onClick={() => setAct(personWayAct(p))} />} />}
  </>;
  const detail = side === 'grades' ? gradesPage : side === 'people' ? peoplePage : !cur ? <Blank action={edit ? <Btn onClick={() => setAct(newAct)}>{t('新建工资表')}</Btn> : <Btn href="#/salary">{t('看我的工资条')}</Btn>}>{t('还没有工资表。')}</Blank> : (
    <div className="max-md:[&_[data-slot=button]]:min-h-11 max-md:[&_[data-slot=dropdown-menu-trigger]]:min-h-11">
      <ObjTitle title={ym(cur.month)} back={back} value={money(num(cur.total) + num(cur.labor_total ?? 0))} actions={<Acts items={more} max={5} />}
        sub={[t('{0} 人', { 0: cur.people }), cur.submitted_by_name && cur.submitted_at ? t('{0} {1} 提交', { 0: cur.submitted_by_name, 1: md(cur.submitted_at) }) : cur.created_by_name ? t('{0} 编', { 0: cur.created_by_name }) : '',
          cur.legacy ? t('自飞书「工资绩效表」导入，金额为当时实发') : '', cur.return_note ? t('退回原因：{0}', { 0: cur.return_note }) : '', cur.note ?? ''].filter(Boolean).join(' · ')} />
      {mobile ? <Timeline className="mb-5 px-1" items={steps.slice(0, 3).map((s) => ({ label: s.name, at: s.sub, state: s.state }))} /> : <StepStrip className="mb-5" label={t('工资表三步')} steps={steps} />}
      <SectionHead note={draft ? t('点格子就改，回车存好到下一个人') : t('{0} 人', { 0: lines.length })}>{t('名单')}</SectionHead>
      {draft && (chosen.length > 0 ? <div className="sticky top-15 z-10 mb-3 rounded-xl bg-[var(--zz-surface)]"><PickBar n={chosen.length} onClear={() => setPicked(new Set())}>
        <Btn disabled={lineOpts.length === 0} onClick={() => setAct({ title: t('{0} 人计入劳务行', { 0: chosen.length }), label: t('计入'), hint: t('{0}。实发合计 {1}，一个一个计入，超出剩余的那几个会写明。', { 0: chosen.map((l) => l.person_name).join(t('、')), 1: money(chosen.reduce((x, l) => x + num(l.amount), 0)) }),
          fields: [{ name: 'line', label: t('劳务行'), options: lineOpts }], run: (v) => batchRun(chosen, (l) => saveEdit('salary_line', l.id, { charge: l.charge_line_id }, { charge: v.line })) })}>{t('计入劳务行')}</Btn>
        <Btn onClick={() => setAct({ title: t('移出 {0} 人', { 0: chosen.length }), question: t('把这 {0} 人移出工资表？', { 0: chosen.length }), hint: chosen.map((l) => l.person_name).join(t('、')), label: t('移出'), danger: true, fields: [], run: () => batchRun(chosen, (l) => rpc('remove_salary_line', { line: l.id })) })}>{t('移出')}</Btn></PickBar></div>
        : lines.length > 0 && <DraftHead lines={lines} total={num(cur.total)} />)}
      {batch && <BatchLine r={batch} onClose={() => setBatch(null)} />}
      {gone.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-2 px-1 text-sub text-muted-foreground"><span className="min-w-0">{t('上一张有、这张没有的 {0} 人：{1}', { 0: gone.length, 1: gone.map((l) => l.person_name).join(t('、')) })}{canBack.length < gone.length && t('（其中 {0} 人已不在岗，不能列入）', { 0: gone.length - canBack.length })}</span>{canBack.length > 0 && <Btn onClick={() => setAdding(canBack.map((l) => l.person_id))}>{t('加回来')}</Btn>}</div>}
      {lines.length === 0 ? <Blank action={draft ? addable.length ? <Btn onClick={() => setAdding([])}>{t('加人')}</Btn> : <Btn href="#/people">{t('去人员档案')}</Btn> : undefined}>{t('这张工资表还没有人。')}</Blank> : <>
        <DataTable label={t('名单')} rows={lines} id={(l) => l.id} cols={lineCols} initial={draft ? undefined : ['base', 'desc']} pick={draft ? { on: picked, set: setPicked, name: (k) => lines.find((l) => l.id === k)?.person_name ?? '' } : undefined}
          phoneRow={(l) => draft ? <div className="px-3.5 py-2.5"><div className="flex items-center gap-3"><span className="min-w-0 flex-1"><span className="block text-body">{l.person_name}</span><span className="block text-small text-muted-foreground">{l.grade_label ?? t('没有级别')} · {num(l.base) > 0 ? t('基本 {0}', { 0: short(l.base) }) : t('没有基本工资')}{num(l.bonus_total ?? 0) > 0 ? t(' · 奖金 {0}', { 0: short(l.bonus_total ?? 0) }) : ''}{laborSum(l.person_id) ? t(' · 含劳务 {0}', { 0: short(laborSum(l.person_id)) }) : ''}</span></span>{rowMenu(l)}</div>
              <div className="mt-1 grid grid-cols-[1fr_1.6fr_1fr] gap-4 text-sub text-muted-foreground"><span><span className="block text-small">{t('校内外')}</span>{campusCell(l)}</span><span><span className="block text-small">{t('劳务行')}</span>{chargeCell(l)}</span><span className="text-right"><span className="block text-small">{t('实发')}</span>{payCell(l)}</span></div></div> : <div className="flex min-h-14 items-center gap-3 px-3.5 py-2.5"><span className="min-w-0 flex-1"><span className="block text-body">{l.person_name}</span><span className="block text-small text-muted-foreground">{l.grade_label ?? '—'}{l.campus && ` · ${CAMPUS[l.campus]}`}{laborSum(l.person_id) ? t(' · 含劳务 {0}', { 0: short(laborSum(l.person_id)) }) : ''}{l.adjust_note && ` · ${l.adjust_note}`}</span></span><span className="shrink-0 tabular-nums">{short(payOf(l))}</span></div>} />
        <p className="mt-2 px-1 text-small text-muted-foreground tabular-nums">{t('合计：基本工资 {0}，劳务 {1}，实发 {2}', { 0: short(total.base), 1: short(total.labor), 2: short(total.pay) })}</p></>}
      {pending.length > 0 && <>
        <SectionHead note={t('{0} 笔待确认', { 0: pending.length })}>{t('课题提报的劳务')}</SectionHead>
        <Group>{pending.map((e) => (
          <GroupRow key={e.id} className="flex-wrap">
            <span className="min-w-0 flex-1"><span className="block">{e.person_name} · {money(e.amount)}</span><span className="block text-small text-muted-foreground">{e.topic_code} {e.line_purpose} · {LABOR_STATUS[e.status][0]}{e.proposed_by_name ? ` · ${e.proposed_by_name}` : ''}</span></span>
            {draft && e.can_decide && <span className="flex gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => setAct({ title: t('退回劳务：{0}', { 0: e.person_name }), question: t('退回 {0} 的劳务？', { 0: e.person_name }), label: t('退回'), danger: true, fields: [{ name: 'note', label: t('退回原因（提报人会看到）'), type: 'area' }], run: (v) => rpc('decide_labor', { id: e.id, ok: false, note: v.note }) })}>{t('退回')}</Button>
              <Button size="sm" onClick={() => setAct({ title: t('确认劳务：{0}', { 0: e.person_name }), label: t('确认'), hint: t('{0} {1}，{2} 元。确认后列入本月工资表。', { 0: e.topic_code, 1: e.line_purpose, 2: money(e.amount) }), fields: [], run: () => rpc('decide_labor', { id: e.id, ok: true, note: null }) })}>{t('确认')}</Button>
            </span>}
          </GroupRow>))}</Group>
      </>}
    </div>
  );

  return (
    <div className="pb-6">
      <Split list={list} detail={detail} open={!!side || months.some((x) => x.month.slice(0, 7) === arg)} />
      <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
      {draft && adding && <AddPeople open month={cur!.month} people={addable} last={new Map(gone.map((l) => [l.person_id, l]))} first={adding} onClose={() => setAdding(null)} onDone={(r) => { setAdding(null); setBatch(r); reload(); }} />}
      {draft && <LackPanel open={lack} lines={lines} pending={waitLabor} onClose={() => setLack(false)} />}
    </div>
  );
}

// ---------- 本人的工资条（/salary，头像菜单「工资条」）：最近一月展开，往月一行一个 ----------
export function FinPayslip() {
  const { data, error } = useViews<{ lines: Line[] }>({ lines: ['salary_line'] });
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const rows = [...data.lines].sort((a, b) => b.month.localeCompare(a.month));
  if (rows.length === 0) return <div className="max-w-2xl py-4"><Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{t('你目前没有工资条。工资表经中心负责人确认、财务岗支出确认后，在这里显示。')}</Blank></div>;
  const [last, ...past] = rows;
  const slip = (l: Line) => (
    <Group>
      <GroupRow><span className="flex-1">{t('基本工资')}</span><span className="text-muted-foreground">{l.grade_label ?? ''}</span><span className="w-28 text-right tabular-nums">{money(l.base)}</span></GroupRow>
      {(l.bonuses ?? []).map((b) => <GroupRow key={b.id}><span className="flex-1">{t('奖金')}</span><span className="min-w-0 truncate text-muted-foreground">{b.reason}</span><span className="w-28 text-right tabular-nums">{money(b.amount)}</span></GroupRow>)}
      {num(l.amount) !== num(l.base) + num(l.bonus_total ?? 0) && <GroupRow><span className="flex-1">{t('调整')}</span><span className="min-w-0 truncate text-muted-foreground">{l.adjust_note ?? ''}</span><span className="w-28 text-right tabular-nums">{money(num(l.amount) - num(l.base) - num(l.bonus_total ?? 0))}</span></GroupRow>}
      <GroupRow className="font-semibold"><span className="flex-1">{t('实发')}</span><span className="w-28 text-right tabular-nums">{money(l.amount)}</span></GroupRow>
    </Group>
  );
  return (
    <div className="max-w-2xl pt-1 pb-6">
      <GroupHead>{t('{0} · {1}', { 0: ym(last.month), 1: last.legacy ? t('自飞书导入') : t('已确认') })}</GroupHead>
      {slip(last)}
      {past.length > 0 && <>
        <GroupHead>{t('往月')}</GroupHead>
        <Group>{past.map((l) => (
          <div key={l.id}>
            <GroupRow role="button" tabIndex={0} className="cursor-pointer hover:bg-[var(--zz-fill)]" onClick={() => setOpen(open === l.id ? null : l.id)}>
              <span className="flex-1">{ym(l.month)}</span><span className="tabular-nums">{money(l.amount)}</span>
            </GroupRow>
            {open === l.id && <div className="px-3 pb-3">{slip(l)}</div>}
          </div>))}</Group>
      </>}
      <p className="mt-2 px-1 text-small text-muted-foreground">{t('有疑问，点右上角头像选「反馈」。')}</p>
    </div>
  );
}
