// 工资 › 工资表（/staff/salary）和本人的工资条（/salary，头像菜单进）（改版第三块，12-16）。
// 每月一张工资表，走完三步：财务岗提交 → 中心负责人确认 → 财务岗支出确认，之后本人看到工资条。月份是左边的列表（按中心年度分组，11 月起算、按结束那年命名），右边是选中那张表。
// 主操作按身份和状态：财务岗没有当月表时「新建工资表」、草稿时「提交确认」、中心负责人确认后「支出确认」；中心负责人等他时是「确认」，「退回」在旁边，要写原因。
// 中心负责人是管理员，权限不收，但「新建工资表」「新增职级」对他只放进「…」菜单（12-16 决定 6）。「职级」「人员与职级」两节从正文移进「…」，以表单打开。
// 有在用职级的自动取基本工资；没有职级的由财务岗填金额和发放原因（0690）。编了多少人就提交多少人：没列入的在名单下面、提交前和确认前都写明是谁、为什么。
import { useState, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { rpc, useViews, type LaborEntry, type LaborLine, type Me } from '../../api';
import { LABOR_STATUS } from '../../pages/Labor';
import { can, money, num } from '../../ui';
import { t } from '../../i18n';
import { qFY } from '../../token';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Empty, Loading, Panel } from '../kit';
import { Group, GroupHead, GroupNone, GroupRow } from '../group';
import { leftGroups, leftLines, leftOf, type LeftOut } from './salary-left';
import { BarBtn, DetailHead, Foot, Head, ListGroup, ListRow, MoreMenu, PrimaryBtn, RunAct, Split, StepStrip, Table, Timeline, md, useFinBar, type FinAct, type MoreItem } from './kit';

interface Grade { id: string; track: string; grade: string; label: string; base: string; active: boolean; people: number; updated_by_name: string | null; updated_at: string }
interface Month { month: string; status: 'draft' | 'submitted' | 'approved' | 'confirmed'; legacy: boolean; note: string | null; people: number; total: string; labor_n?: number; labor_total?: string; labor_pending?: number; created_by_name: string | null; confirmed_by_name: string | null; confirmed_at: string | null;
  submitted_by_name: string | null; submitted_at: string | null; director_by_name: string | null; director_at: string | null; return_note: string | null;
  can_submit: boolean; can_director_decide: boolean; can_confirm_pay: boolean }
interface Line { id: string; month: string; person_id: string; person_name: string; grade_label: string | null; base: string; amount: string; adjust_note: string | null; campus: 'in' | 'out' | null; status: string; legacy: boolean; mine: boolean; charge_line_id?: string | null; charge_label?: string | null }
interface P { id: string; name: string; kind: string | null; status: string; pay_grade_id: string | null; grade_label: string | null; base: string | null }

const campusField = (v?: string | null): FinAct['fields'][number] => ({ name: 'campus', label: t('校内或校外'), options: [['in', t('校内')], ['out', t('校外')]], value: v ?? 'in' });
const TRACK: [string, string][] = [['admin', t('行政')], ['research', t('研究')], ['professor', t('教授')]];
const ym = (d: string) => t('{0} 年 {1} 月', { 0: d.slice(0, 4), 1: Number(d.slice(5, 7)) });
const mo = (d: string) => t('{0} 月', { 0: Number(d.slice(5, 7)) });
const thisMonth = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7);
const STATUS: Record<Month['status'], string> = { draft: t('草稿'), submitted: t('等中心负责人确认'), approved: t('等支出确认'), confirmed: t('已确认') };

type ActKey = 'add' | 'addNoGrade' | 'chargeAll' | 'submit' | 'ok' | 'back' | 'pay' | 'del' | 'undo';
const isKey = (a: FinAct | ActKey | null): a is ActKey => typeof a === 'string';
// 没有职级的工资条：没有基本工资，金额和原因都是财务岗填的
const plain = (l: Line) => !l.legacy && !l.grade_label && num(l.base) === 0;

export function FinSalary({ me }: { me: Me; start?: string }) {
  const mobile = useIsMobile();
  const edit = can(me, 'salary.manage');
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ grades: Grade[]; months: Month[]; lines: Line[]; people: P[]; left: LeftOut[]; labor: LaborEntry[]; llines: LaborLine[] }>({ grades: ['pay_grade'], months: ['salary_month'], lines: ['salary_line'], people: ['salary_people'], left: ['salary_left_out'],
    labor: ['labor_entry'], llines: ['labor_line'] });
  const [sel, setSel] = useState<string | null>(null);
  // 整张表的办理只记名字，打开时按最新的数据算（人数、合计、可加的人）；某一个人的办理记整个对象
  const [act, setAct] = useState<FinAct | ActKey | null>(null);
  const [panel, setPanel] = useState<'grades' | 'people' | 'left' | null>(null);
  const [all, setAll] = useState(false);
  const months = [...(data?.months ?? [])].sort((a, b) => b.month.localeCompare(a.month));
  // 等本人办的那张排在前面选中：中心负责人等确认的、财务岗的草稿和等支出确认的
  const waiting = months.find((m) => (m.status === 'submitted' && m.can_director_decide) || (m.status === 'approved' && m.can_confirm_pay) || (edit && !director && m.status === 'draft'));
  const cur = months.find((m) => m.month === sel) ?? (mobile ? undefined : waiting ?? months[0]);
  const lines = (data?.lines ?? []).filter((l) => l.month === cur?.month).sort((a, b) => num(b.base) - num(a.base) || a.person_name.localeCompare(b.person_name, 'zh'));
  const draft = edit && cur?.status === 'draft';
  const grades = [...(data?.grades ?? [])].sort((a, b) => a.track.localeCompare(b.track) || Number(a.base) - Number(b.base));
  const gradeOpts: [string, string][] = grades.filter((g) => g.active).map((g) => [g.id, t('{label}（{0} 元）', { label: g.label, 0: money(g.base) })]);
  const activeG = new Set(grades.filter((g) => g.active).map((g) => g.id));
  const people = [...(data?.people ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const inSheet = new Set(lines.map((l) => l.person_id));
  const addable = people.filter((p) => !!p.pay_grade_id && activeG.has(p.pay_grade_id) && !inSheet.has(p.id));
  const noGrade = people.filter((p) => !p.pay_grade_id || !activeG.has(p.pay_grade_id));
  const left = leftOf(data?.left ?? [], cur?.month);
  const needAmount = left.filter((x) => x.why === 'no_grade' || x.why === 'grade_off');
  const lineOpts: [string, string][] = (data?.llines ?? []).filter((l) => l.live && num(l.rest) > 0).sort((a, b) => a.topic_code.localeCompare(b.topic_code))
    .map((l) => [l.id, t('{0} {1}（剩余 {2}）', { 0: l.topic_code, 1: l.purpose, 2: money(l.rest) })]);

  // 劳务（课题提报、经工资表发）：按人合计已确认的
  const labor = (data?.labor ?? []).filter((e) => e.month === cur?.month && e.source === 'topic');
  const laborOf = (pid: string) => labor.filter((e) => e.person_id === pid && e.status === 'confirmed');
  const laborSum = (pid: string) => laborOf(pid).reduce((s, e) => s + num(e.amount), 0);
  const pending = labor.filter((e) => e.status === 'pending');

  // 只有课题劳务、没有工资条的人：也从这张表发，列在名单里，不算进工资条的人数
  const laborOnly = [...new Map(labor.filter((e) => e.status === 'confirmed' && !inSheet.has(e.person_id)).map((e) => [e.person_id, e.person_name])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'zh'));
  // 提交、确认前的说明：表里多少人，另有多少笔劳务，谁没列入、为什么
  const summary = (first: string): ReactNode => (<>
    <span className="block">{first}</span>
    {(cur?.labor_n ?? 0) > 0 && <span className="mt-2 block">{t('另有课题提报的劳务 {0} 笔，合计 {1} 元', { 0: cur?.labor_n ?? 0, 1: money(cur?.labor_total ?? 0) })}{laborOnly.length > 0 && t('；其中 {0} 人只有劳务、没有工资条：{1}', { 0: laborOnly.length, 1: laborOnly.map(([, n]) => n).join(t('、')) })}</span>}
    {left.length > 0 ? <><span className="mt-2 block">{t('还有 {0} 人没列入这张表：', { 0: left.length })}</span>{leftLines(left).map((x) => <span key={x} className="mt-1 block">{x}</span>)}</>
      : <span className="mt-2 block">{t('在岗和非编的人员都已列入。')}</span>}
  </>);

  // ---------- 办理 ----------
  const newAct: FinAct = { title: t('新建工资表'), label: t('新建'),
    hint: t('名单由你手动选定。勾选「沿用上一张工资表的名单」会把上一张里仍在岗、已定职级的人带过来，金额按各人当前职级重新取。没有职级的不自动带，逐人填金额和发放原因；没带过来的人列在新表的名单下面。'),
    fields: [{ name: 'month', label: t('月份'), type: 'month', value: thisMonth() }, { name: 'copy', label: t('沿用上一张工资表的名单'), type: 'check', value: 'true', required: false }],
    run: async (v) => { await rpc('open_salary_month', { month: `${v.month}-01`, copy: v.copy === 'true' }); setSel(`${v.month}-01`); } };
  const gradeAct = (g?: Grade): FinAct => ({ title: g ? t('修改职级「{label}」', { label: g.label }) : t('新增职级'), label: t('保存'), hint: t('改基本工资只影响以后新加的工资条，已经列入工资表的金额不变。'),
    fields: [{ name: 'track', label: t('序列'), options: TRACK, value: g?.track ?? 'research' }, { name: 'grade', label: t('职级（如「九级」）'), value: g?.grade ?? '' },
      { name: 'base', label: t('每月基本工资（元）'), type: 'number', value: g?.base ?? '' }, { name: 'active', label: t('在用'), type: 'check', value: g ? String(g.active) : 'true', required: false }],
    run: (v) => rpc('save_pay_grade', { id: g?.id ?? null, track: v.track, grade: v.grade, base: Number(v.base), active: v.active === 'true' }) });
  // 有草稿时定职级，默认同时改这张草稿：不然只改了人员档案，表里的人数和金额都不变（反馈 #100110）
  const personGradeAct = (p: P): FinAct => ({ title: p.pay_grade_id ? t('改 {name} 的职级', { name: p.name }) : t('给 {name} 定职级', { name: p.name }), label: t('保存'),
    hint: !draft || !cur ? t('只影响以后新加的工资条，已经列入工资表的金额不变。')
      : inSheet.has(p.id) ? t('勾选后，{0} 草稿里的基本工资按新职级改；手工改过的实发和原因保留。', { 0: ym(cur.month) }) : t('勾选后，按这个职级列入 {0} 的草稿。', { 0: ym(cur.month) }),
    fields: [{ name: 'grade', label: t('职级'), options: gradeOpts, value: gradeOpts.some(([id]) => id === p.pay_grade_id) ? p.pay_grade_id! : gradeOpts[0]?.[0] },
      ...(draft && cur ? [{ name: 'sheet', label: inSheet.has(p.id) ? t('同时改 {0} 的草稿', { 0: ym(cur.month) }) : t('同时列入 {0} 的草稿', { 0: ym(cur.month) }), type: 'check' as const, value: 'true', required: false },
        ...(inSheet.has(p.id) ? [] : [campusField(left.find((x) => x.person_id === p.id)?.prev_campus)])] : [])],
    run: (v) => rpc('set_person_grade', { person: p.id, grade: v.grade, month: draft && cur && v.sheet === 'true' ? cur.month : null, campus: v.campus || null }) });
  const amountFields = (value = '', note = ''): FinAct['fields'] => [{ name: 'amount', label: t('发放金额（元）'), type: 'number', value }, { name: 'note', label: t('发放原因（本人在工资条上看到）'), type: 'area', value: note }];
  const noGradeAct = (x: LeftOut): FinAct => ({ title: t('列入 {0}', { 0: x.person_name }), label: t('列入'), hint: t('没有在用的职级，不自动取基本工资：填本月金额，并写明发放原因。'),
    fields: [...amountFields(), campusField(x.prev_campus)], run: (v) => rpc('add_salary_line', { month: x.month, person: x.person_id, campus: v.campus, amount: Number(v.amount), note: v.note }) });
  const m = cur;
  const acts = !m ? null : {
    add: { title: t('列入 {0} 工资表', { 0: ym(m.month) }), label: t('列入'), hint: t('可一次勾选多人，金额取各人当前职级的基本工资。只列出已定职级、还没列入本月的人员；没有职级的用「加没有职级的人」。'), fields: [
      { name: 'people', label: t('人员'), type: 'multi', options: addable.map((p) => [p.id, t('{name}（{grade_label}）', { name: p.name, grade_label: p.grade_label })]) }, campusField()],
      run: async (v) => { const ids = v.people.split(',').filter(Boolean); if (ids.length === 0) throw new Error(t('请至少勾选一人')); await rpc('add_salary_lines', { month: m.month, people: ids, campus: v.campus }); } } as FinAct,
    addNoGrade: { title: t('列入没有职级的人'), label: t('列入'), hint: t('没有在用的职级，不自动取基本工资：填本月金额，并写明发放原因。'), fields: [
      { name: 'person', label: t('人员'), options: needAmount.map((x) => [x.person_id, x.person_name]), value: '' }, ...amountFields(), campusField()],
      run: (v) => rpc('add_salary_line', { month: m.month, person: v.person, campus: v.campus, amount: Number(v.amount), note: v.note }) } as FinAct,
    chargeAll: { title: t('全部计入劳务行'), label: t('全部计入'), hint: t('本月还没计入劳务行的工资条，都计入所选的劳务行（如中心公共开支的固定工资行）。合计超出这一行剩余的整批计入不了。'),
      fields: [{ name: 'line', label: t('劳务行'), options: lineOpts }], run: (v) => rpc('charge_salary_month', { month: m.month, line: v.line }) } as FinAct,
    submit: { title: t('提交确认 {0} 工资表', { 0: ym(m.month) }), label: t('提交确认'), hint: summary(t('{people} 人，合计 {0} 元。提交后不能再改，等中心负责人确认。', { people: m.people, 0: money(m.total) })), fields: [], run: () => rpc('submit_salary_month', { month: m.month }) } as FinAct,
    ok: { title: t('确认 {0} 工资表', { 0: ym(m.month) }), label: t('确认'), hint: summary(t('{people} 人，合计 {0} 元。确认后等财务岗点「支出确认」，本人才看得到工资条。', { people: m.people, 0: money(m.total) })), fields: [], run: () => rpc('director_decide_salary_month', { month: m.month, ok: true, note: null }) } as FinAct,
    back: { title: t('退回 {0} 工资表', { 0: ym(m.month) }), question: t('退回 {0} 工资表？', { 0: ym(m.month) }), label: t('退回给财务岗'), danger: true, hint: t('退回后回到草稿，财务岗修改后可以再提交。退回原因会私信财务岗。'),
      fields: [{ name: 'note', label: t('退回原因'), type: 'area' }], run: (v) => rpc('director_decide_salary_month', { month: m.month, ok: false, note: v.note }) } as FinAct,
    pay: { title: t('支出确认 {0} 工资表', { 0: ym(m.month) }), label: t('支出确认'), hint: t('{people} 人，合计 {0} 元。支出确认后计入支出，并私信每人工资条，本人即可看到自己的工资条。', { people: m.people, 0: money(m.total) }), fields: [], run: () => rpc('confirm_salary_month', { month: m.month }) } as FinAct,
    del: { title: t('删除 {0} 工资表', { 0: ym(m.month) }), question: t('删除 {0} 的工资表草稿？', { 0: ym(m.month) }), label: t('删除草稿'), danger: true, hint: t('草稿连同名单一起删除。'), fields: [], run: async () => { await rpc('delete_salary_month', { month: m.month }); setSel(null); } } as FinAct,
    undo: { title: t('撤回确认 {0} 工资表', { 0: ym(m.month) }), question: t('撤回 {0} 工资表的确认？', { 0: ym(m.month) }), label: t('撤回确认'), danger: true,
      hint: m.status === 'approved' ? t('中心负责人已确认、还没支出确认：撤回后回到草稿，还没计入支出；改完要重新提交中心负责人确认。原因会记在工资表上，并私信确认的中心负责人。') : t('撤回后本人暂时看不到这个月的工资条，改完要重新提交中心负责人确认。原因会记在工资表上。'),
      fields: [{ name: 'note', label: t('撤回原因'), type: 'area' }], run: (v) => rpc('unconfirm_salary_month', { month: m.month, note: v.note }) } as FinAct,
  };
  const hasThis = months.some((x) => x.month.slice(0, 7) === thisMonth());
  // 主操作：中心负责人只有「确认」；财务岗按状态
  const primary: FinAct | null = !acts || !m ? (edit && !director && !hasThis ? newAct : null)
    : m.status === 'submitted' && m.can_director_decide ? acts.ok
    : director ? null
    : m.status === 'approved' && m.can_confirm_pay ? acts.pay
    : draft ? acts.submit
    : edit && !hasThis ? newAct : null;
  const more: MoreItem[] = [
    ...(draft && acts ? [{ label: t('加人…'), onClick: () => setAct('add'), disabled: addable.length === 0 }, { label: t('加没有职级的人…'), onClick: () => setAct('addNoGrade'), disabled: needAmount.length === 0 }, { label: t('全部计入劳务行…'), onClick: () => setAct('chargeAll'), disabled: lines.length === 0 || lineOpts.length === 0 }] : []),
    ...(director && draft && acts ? [{ label: t('提交确认…'), onClick: () => setAct('submit') }] : []),
    ...(director && m?.status === 'approved' && m.can_confirm_pay && acts ? [{ label: t('支出确认…'), onClick: () => setAct('pay') }] : []),
    ...(edit && (primary !== newAct) ? [{ label: t('新建工资表…'), onClick: () => setAct(newAct) }] : []),
    ...(edit ? [{ label: t('职级'), group: t('职级'), onClick: () => setPanel('grades') }, { label: t('人员与职级'), group: t('职级'), onClick: () => setPanel('people') }, { label: t('新增职级…'), group: t('职级'), onClick: () => setAct(gradeAct()) }] : []),
    ...(draft && acts ? [{ label: t('删除草稿…'), group: t('其他'), onClick: () => setAct('del') }] : []),
    ...(edit && m && (m.status === 'confirmed' || m.status === 'approved') && !m.legacy && acts ? [{ label: t('撤回确认…'), group: t('其他'), onClick: () => setAct('undo') }] : []),
  ];
  const status = !data ? undefined : waiting && waiting.status === 'submitted' && waiting.can_director_decide ? t('{0}工资表等你确认', { 0: mo(waiting.month) })
    : waiting?.status === 'approved' && waiting.can_confirm_pay ? t('{0}工资表等支出确认', { 0: mo(waiting.month) }) : cur ? `${ym(cur.month)} · ${STATUS[cur.status]}` : undefined;
  useFinBar({
    status,
    actions: (m?.status === 'submitted' && m.can_director_decide) || more.length ? <>{m?.status === 'submitted' && m.can_director_decide && acts && <BarBtn onClick={() => setAct('back')}>{t('退回')}</BarBtn>}{more.length > 0 && <MoreMenu items={more} />}</> : undefined,
    primary: primary ? <PrimaryBtn onClick={() => setAct((acts && (Object.keys(acts) as ActKey[]).find((k) => acts[k] === primary)) || primary)}>{primary.label === t('新建') ? t('新建工资表') : primary.label}</PrimaryBtn> : undefined,
    // data 也算进来：名单、人数一变，工具栏上的按钮和「…」就换成新的。原来没算，改完名单再点「提交确认」看到的还是改之前的人数
  }, [status, m?.month, m?.status, primary?.title, more.length, data]);
  if (!data) return <Loading error={error} />;

  // ---------- 左边：月份，按中心年度分组 ----------
  const byYear = new Map<number, Month[]>();
  for (const x of months) byYear.set(qFY(x.month.slice(0, 10)), [...(byYear.get(qFY(x.month.slice(0, 10))) ?? []), x]);
  const list = months.length === 0 ? <Empty className="px-2.5">{t('还没有工资表。')}</Empty> : (
    <>{[...byYear.entries()].map(([y, ms]) => {
      const vis = ms;
      return (
        <ListGroup key={y} title={t('{0} 年度', { 0: y })}>
          {vis.map((x) => <ListRow key={x.month} title={mo(x.month)} sub={`${t('{0} 人', { 0: x.people })} · ${x === waiting && x.status === 'submitted' && x.can_director_decide ? t('等你确认') : STATUS[x.status]}`}
            value={money(num(x.total) + num(x.labor_total ?? 0))} valueSub={md(x.confirmed_at ?? x.director_at ?? x.submitted_at ?? x.month)} selected={cur?.month === x.month} onClick={() => setSel(x.month)} />)}
        </ListGroup>
      );
    })}</>
  );

  // ---------- 右边：选中的工资表 ----------
  const stepState = (i: number): 'done' | 'now' | 'todo' => { const at = { draft: 1, submitted: 2, approved: 3, confirmed: 5 }[cur?.status ?? 'draft']; return i < at ? 'done' : i === at ? 'now' : 'todo'; };
  const when = (v: string | null) => (v ? md(v) : '');
  const steps = cur ? [
    { name: t('财务岗提交'), sub: cur.submitted_at ? `${when(cur.submitted_at)} ${cur.submitted_by_name ?? ''}` : cur.status === 'draft' ? t('编表中') : '', state: stepState(1) },
    { name: t('中心负责人确认'), sub: cur.director_at ? `${when(cur.director_at)} ${cur.director_by_name ?? ''}` : stepState(2) === 'now' ? t('现在') : '', state: stepState(2) },
    { name: t('财务岗支出确认'), sub: cur.confirmed_at ? `${when(cur.confirmed_at)} ${cur.confirmed_by_name ?? ''}` : stepState(3) === 'now' ? t('现在') : t('确认后锁定'), state: stepState(3) },
    { name: t('本人看到工资条'), sub: cur.status === 'confirmed' ? t('已私信') : t('头像菜单'), state: stepState(4) },
  ] : [];
  const rowMenu = (l: Line) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-7 rounded-full" aria-label={t('办理 {0}', { 0: l.person_name })}><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => setAct({ title: t('改 {person_name} 的实发', { person_name: l.person_name }), label: t('保存'), hint: plain(l) ? t('没有职级：金额要大于 0，并写明发放原因；这个月不发的，点「移出」。') : t('基本工资 {0} 元。与基本工资不同的须写原因；填回基本工资即清掉原因。', { 0: money(l.base) }),
          fields: plain(l) ? amountFields(l.amount, l.adjust_note ?? '') : [{ name: 'amount', label: t('实发（元）'), type: 'number', value: l.amount }, { name: 'note', label: t('原因'), type: 'area', value: l.adjust_note ?? '', required: false }],
          run: (v) => rpc('set_salary_amount', { line: l.id, amount: Number(v.amount), note: v.note || null }) })}>{t('改金额')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setAct({ title: t('计入劳务行：{person_name}', { person_name: l.person_name }), label: t('保存'), hint: t('实发 {0} 元从这条劳务行出，计入这一行的已用；超出剩余的计入不了。选「不计入」即撤掉。', { 0: money(l.amount) }),
          fields: [{ name: 'line', label: t('劳务行'), required: false, value: l.charge_line_id ?? '', options: [['', t('不计入')], ...lineOpts] }], run: (v) => rpc('charge_salary_line', { salary_line: l.id, line: v.line || null }) })}>{t('计入劳务行')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setAct({ title: t('移出 {0}', { 0: l.person_name }), question: t('把 {0} 移出这张工资表？', { 0: l.person_name }), label: t('移出'), danger: true, fields: [], run: () => rpc('remove_salary_line', { line: l.id }) })}>{t('移出')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  // 草稿整张列出，编了多少人就看到多少人；其余先列几位，点开看全部
  const shownLines = all || draft ? lines : lines.slice(0, mobile ? 3 : 8);
  const restLines = lines.slice(shownLines.length);
  const restSum = restLines.reduce((s, l) => s + num(l.amount) + laborSum(l.person_id), 0);
  const total = { base: lines.reduce((s, l) => s + num(l.base), 0), labor: lines.reduce((s, l) => s + laborSum(l.person_id), 0), pay: lines.reduce((s, l) => s + num(l.amount) + laborSum(l.person_id), 0) };
  const onlySum = laborOnly.reduce((s, [id]) => s + laborSum(id), 0);
  const gradeOf = (l: Line) => l.grade_label ?? (plain(l) ? t('没有职级') : '—');
  const laborCell = (pid: string) => { const xs = laborOf(pid); return xs.length ? `${money(laborSum(pid)).replace(/\.00$/, '')} · ${xs.map((e) => e.topic_name).join(t('、'))}` : '—'; };
  const detail = !cur ? <Empty className="pt-10 text-center">{t('选一个月看工资表。')}</Empty> : (
    <div>
      <DetailHead kind={[t('工资表'), cur.submitted_by_name && cur.submitted_at ? t('{0} {1} 提交', { 0: cur.submitted_by_name, 1: md(cur.submitted_at) }) : cur.created_by_name ? t('{0} 编', { 0: cur.created_by_name }) : ''].filter(Boolean).join(' · ')}
        title={ym(cur.month)} amount={`${money(num(cur.total) + num(cur.labor_total ?? 0))} · ${t('{0} 人', { 0: cur.people })}`}
        sub={[cur.legacy ? t('自飞书「工资绩效表」导入，金额为当时实发。') : '', cur.return_note ? t('退回原因：{0}', { 0: cur.return_note }) : '', cur.note ?? ''].filter(Boolean).join(' ') || undefined} />
      {mobile ? <Timeline className="mb-5" items={steps.slice(0, 3).map((s) => ({ label: s.name, at: s.sub, state: s.state }))} /> : <StepStrip className="mb-5" label={t('工资表三步')} steps={steps} />}
      <Head right={!mobile ? t('按实发') : t('实发')}>{t('名单')}</Head>
      {lines.length === 0 && laborOnly.length === 0 ? <Empty className="px-1">{t('这张工资表还没有人。点「…」→「加人」勾选已定职级的人；没有职级的点「加没有职级的人」，填金额和发放原因。')}</Empty> : mobile ? (
        <Group>
          {shownLines.map((l) => <GroupRow key={l.id}><span className="min-w-0 flex-1"><span className="block">{l.person_name}</span><span className="block text-small text-muted-foreground">{gradeOf(l)}{l.adjust_note ? ` · ${l.adjust_note}` : ''}{laborSum(l.person_id) ? t(' · 含劳务 {0}', { 0: money(laborSum(l.person_id)).replace(/\.00$/, '') }) : ''}</span></span><span className="tabular-nums">{money(num(l.amount) + laborSum(l.person_id)).replace(/\.00$/, '')}</span></GroupRow>)}
          {laborOnly.map(([id, name]) => <GroupRow key={id}><span className="min-w-0 flex-1"><span className="block">{name}</span><span className="block text-small text-muted-foreground">{t('只有课题劳务')}</span></span><span className="tabular-nums">{money(laborSum(id)).replace(/\.00$/, '')}</span></GroupRow>)}
          {restLines.length > 0 && <GroupRow role="button" tabIndex={0} className="cursor-pointer" onClick={() => setAll(true)}><span className="flex-1">{t('另外 {0} 人', { 0: restLines.length })}</span><span className="tabular-nums">{money(restSum).replace(/\.00$/, '')}</span></GroupRow>}
        </Group>
      ) : (
        <Table head={[t('姓名'), t('职级'), t('基本工资'), t('劳务（课题）'), t('实发'), ...(draft ? [''] : [])]} align={['l', 'l', 'r', 'r', 'r', 'r']}
          rows={[...shownLines.map((l) => [<span>{l.person_name}{l.adjust_note && <span className="block text-small text-muted-foreground">{l.adjust_note}</span>}</span>, gradeOf(l), plain(l) ? '—' : money(l.base).replace(/\.00$/, ''), laborCell(l.person_id), money(num(l.amount) + laborSum(l.person_id)).replace(/\.00$/, ''), ...(draft ? [rowMenu(l)] : [])] as ReactNode[]),
            ...(restLines.length ? [[<button type="button" className="text-muted-foreground hover:underline" onClick={() => setAll(true)}>{t('另外 {0} 人', { 0: restLines.length })}</button>, '', '', '', <span className="text-muted-foreground">{money(restSum).replace(/\.00$/, '')}</span>, ...(draft ? [''] : [])] as ReactNode[]] : []),
            ...laborOnly.map(([id, name]) => [name, <span className="text-muted-foreground">{t('只有课题劳务')}</span>, '—', laborCell(id), money(laborSum(id)).replace(/\.00$/, ''), ...(draft ? [''] : [])] as ReactNode[])]}
          foot={[laborOnly.length ? t('合计 {0} 人，另有 {1} 人只有劳务', { 0: lines.length, 1: laborOnly.length }) : t('合计 {0} 人', { 0: lines.length }), '', money(total.base).replace(/\.00$/, ''), money(total.labor + onlySum).replace(/\.00$/, ''), money(total.pay + onlySum).replace(/\.00$/, ''), ...(draft ? [''] : [])]} />
      )}
      {left.length > 0 && <>
        <Head right={t('{0} 人', { 0: left.length })}>{t('没列入这张表的人')}</Head>
        <Group>{leftGroups(left).map((g) => (
          <GroupRow key={g.why}>
            <span className="min-w-0 flex-1"><span className="block">{g.label} · {t('{0} 人', { 0: g.rows.length })}</span><span className="block text-small text-muted-foreground">{g.rows.map((x) => x.person_name).join(t('、'))}</span></span>
            {draft && g.why === 'ready' && <Button size="sm" variant="secondary" onClick={() => setAct('add')}>{t('加人')}</Button>}
            {draft && (g.why === 'no_grade' || g.why === 'grade_off') && <Button size="sm" variant="secondary" onClick={() => setPanel('left')}>{t('填金额')}</Button>}
          </GroupRow>))}</Group>
      </>}
      <Foot>{t('财务岗编表并提交，中心负责人确认，财务岗做支出确认后锁定；本人在头像菜单「工资条」看到自己的一条。退回要写原因，表回到草稿。')}</Foot>
      {pending.length > 0 && <>
        <Head right={t('{0} 笔待确认', { 0: pending.length })}>{t('课题提报的劳务')}</Head>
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
      <Split list={list} detail={detail} open={!!sel && !!cur} onBack={() => setSel(null)} backLabel={t('工资')} />
      <Panel title={t('职级')} open={panel === 'grades'} onClose={() => setPanel(null)}>
        <Group>{grades.length === 0 ? <GroupNone>{t('还没有职级。')}</GroupNone> : grades.map((g) => (
          <GroupRow key={g.id} className={g.active ? '' : 'text-muted-foreground'}>
            <span className="min-w-0 flex-1"><span className="block">{g.label}{!g.active && t('（停用）')}</span><span className="block text-small text-muted-foreground">{t('{0} 人在岗', { 0: g.people })}</span></span>
            <span className="tabular-nums">{money(g.base)}</span>
            {edit && <Button size="sm" variant="secondary" onClick={() => setAct(gradeAct(g))}>{t('修改')}</Button>}
          </GroupRow>))}</Group>
        {edit && <Button className="mt-3" variant="secondary" onClick={() => setAct(gradeAct())}>{t('新增职级')}</Button>}
      </Panel>
      <Panel title={t('人员与职级')} description={noGrade.length ? t('{0} 位还没有定职级或职级已停用：列入工资表时要填金额和发放原因，定了职级的自动取基本工资。', { 0: noGrade.length }) : t('在岗和非编的人员档案都列在这里，定了职级的自动取基本工资。')} open={panel === 'people'} onClose={() => setPanel(null)}>
        <Group>{people.length === 0 ? <GroupNone>{t('没有在岗或非编的人员档案。')}</GroupNone> : people.map((p) => (
          <GroupRow key={p.id}>
            <span className="min-w-0 flex-1"><span className="block">{p.name}</span><span className="block text-small text-muted-foreground">{p.grade_label ?? t('未定职级')}{p.pay_grade_id && !activeG.has(p.pay_grade_id) ? t('（职级已停用）') : ''}{cur && inSheet.has(p.id) ? t(' · 已列入 {0}', { 0: mo(cur.month) }) : ''}</span></span>
            <span className="tabular-nums text-muted-foreground">{p.base == null ? '—' : money(p.base)}</span>
            {edit && <Button size="sm" variant="secondary" disabled={gradeOpts.length === 0} onClick={() => setAct(personGradeAct(p))}>{p.pay_grade_id ? t('改职级') : t('定职级')}</Button>}
          </GroupRow>))}</Group>
      </Panel>
      <Panel title={t('没有职级的人')} description={t('逐人填本月金额和发放原因，填完就列入这张工资表。')} open={panel === 'left'} onClose={() => setPanel(null)}>
        <Group>{needAmount.length === 0 ? <GroupNone>{t('没有职级的人都已列入。')}</GroupNone> : needAmount.map((x) => (
          <GroupRow key={x.person_id}>
            <span className="min-w-0 flex-1"><span className="block">{x.person_name}</span><span className="block text-small text-muted-foreground">{x.why === 'grade_off' ? t('职级已停用') : t('没有职级')}{x.in_prev ? t(' · 上一张工资表里有') : ''}</span></span>
            {draft && <Button size="sm" variant="secondary" onClick={() => setAct(noGradeAct(x))}>{t('填金额')}</Button>}
          </GroupRow>))}</Group>
      </Panel>
      <RunAct act={isKey(act) ? acts?.[act] ?? null : act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}

// ---------- 本人的工资条（/salary，头像菜单「工资条」）：最近一月展开，往月一行一个 ----------
export function FinPayslip() {
  const { data, error } = useViews<{ lines: Line[] }>({ lines: ['salary_line'] });
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const rows = [...data.lines].sort((a, b) => b.month.localeCompare(a.month));
  if (rows.length === 0) return <div className="py-4"><Empty>{t('你目前没有工资条。工资表经中心负责人确认、财务岗支出确认后，在这里显示。')}</Empty></div>;
  const [last, ...past] = rows;
  const slip = (l: Line) => plain(l) ? (
    <Group>
      <GroupRow><span className="min-w-0 flex-1"><span className="block">{t('发放原因')}</span><span className="block text-small whitespace-pre-wrap text-muted-foreground">{l.adjust_note ?? ''}</span></span></GroupRow>
      <GroupRow className="font-semibold"><span className="flex-1">{t('实发')}</span><span className="w-28 text-right tabular-nums">{money(l.amount)}</span></GroupRow>
    </Group>
  ) : (
    <Group>
      <GroupRow><span className="flex-1">{t('基本工资')}</span><span className="text-muted-foreground">{l.grade_label ?? ''}</span><span className="w-28 text-right tabular-nums">{money(l.base)}</span></GroupRow>
      {num(l.amount) !== num(l.base) && <GroupRow><span className="min-w-0 flex-1"><span className="block">{t('调整')}</span><span className="block text-small whitespace-pre-wrap text-muted-foreground">{l.adjust_note ?? ''}</span></span><span className="w-28 text-right tabular-nums">{money(num(l.amount) - num(l.base))}</span></GroupRow>}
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
