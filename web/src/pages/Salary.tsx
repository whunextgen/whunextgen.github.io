import { useState } from 'react';
import { rpc, useViews, type LaborEntry, type LaborLine, type Me } from '../api';
import { LABOR_STATUS } from './Labor';
import { ActionDialog, Badge, Empty, Loading, can, money, num, type Field } from '../ui';
import { t, tn, LOCALE } from '../i18n';

// 工资（0187 / 0696）：基本工资 + 奖金两条线。基本工资按职级自动算，没职级记 0；
// 奖金由财务岗逐项设置（每项写明原因和金额，不受劳务行余额限制，由中心负责人审核把关）。
// 每月一张工资表，名单由财务岗手动选定，照旧走「提交确认 → 中心负责人确认或退回 → 支出确认」三步。
interface Grade { id: string; track: string; grade: string; label: string; base: string; active: boolean; people: number; updated_by_name: string | null; updated_at: string }
interface Month { month: string; status: 'draft' | 'submitted' | 'approved' | 'confirmed'; legacy: boolean; note: string | null; people: number; total: string; labor_n?: number; labor_total?: string; labor_pending?: number; created_by_name: string | null; confirmed_by_name: string | null; confirmed_at: string | null;
  submitted_by_name: string | null; submitted_at: string | null; director_by_name: string | null; director_at: string | null; return_note: string | null;
  can_submit: boolean; can_director_decide: boolean; can_confirm_pay: boolean }
interface Bonus { id: string; reason: string; amount: string }
interface Line { id: string; month: string; person_id: string; person_name: string; grade_label: string | null; base: string; amount: string; adjust_note: string | null; campus: 'in' | 'out' | null; campus_due?: 'in' | 'out' | null; status: string; legacy: boolean; mine: boolean; charge_line_id?: string | null; charge_label?: string | null; bonus_total?: string; bonuses?: Bonus[] }
interface P { id: string; name: string; kind: string | null; status: string; pay_grade_id: string | null; grade_label: string | null; base: string | null }
type Act = { title: string; hint?: string; fields: Field[]; submit?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> };

const TRACK: [string, string][] = [['admin', t('行政')], ['research', t('研究')], ['professor', t('教授')]];
const CAMPUS: Record<string, string> = { in: t('校内'), out: t('校外') };
const ym = (d: string) => t('{0} 年 {1} 月', { 0: d.slice(0, 4), 1: Number(d.slice(5, 7)) });
const bj = (v: string | null) => (v ? new Date(v).toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const thisMonth = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7);

export function SalaryPage({ me }: { me: Me }) {
  return can(me, 'salary.read') ? <Manage me={me} /> : <Mine />;
}

function Mine() {
  const { data, error } = useViews<{ lines: Line[] }>({ lines: ['salary_line'] });
  if (!data) return <Loading error={error} />;
  const rows = [...data.lines].sort((a, b) => b.month.localeCompare(a.month));
  return (
    <div className="wb">
      <h2>{t('我的工资')}</h2>
      <p className="hint">{t('中心负责人确认、财务岗支出确认后的各月工资条。工资条分列基本工资和每一项奖金的原因、金额，实发为两者合计；有疑问请在本页头像菜单「反馈」。')}</p>
      {rows.length === 0 ? <Empty>{t('你目前没有工资记录。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('月份')}</th><th>{t('职级')}</th><th className="num">{t('基本工资')}</th><th>{t('奖金（原因与金额）')}</th><th className="num">{t('实发')}</th><th>{t('说明')}</th></tr></thead>
        <tbody>{rows.map((l) => <tr key={l.id}><td>{ym(l.month)}</td><td>{l.grade_label ?? t('未定职级')}</td><td className="num">{money(l.base)}</td>
          <td className="sub2">{(l.bonuses ?? []).length === 0 ? '—' : (l.bonuses ?? []).map((b) => <div key={b.id}>{b.reason}：{money(b.amount)}</div>)}</td>
          <td className="num"><b>{money(l.amount)}</b></td>
          <td className="sub2">{l.adjust_note ?? (l.legacy ? t('自飞书导入的历史记录') : '')}</td></tr>)}</tbody>
      </table></div>}
    </div>
  );
}

function Manage({ me }: { me: Me }) {
  const edit = can(me, 'salary.manage');
  const { data, error, reload } = useViews<{ grades: Grade[]; months: Month[]; lines: Line[]; people: P[]; labor: LaborEntry[]; llines: LaborLine[] }>({ grades: ['pay_grade'], months: ['salary_month'], lines: ['salary_line'], people: ['salary_people'],
    labor: ['labor_entry'], llines: ['labor_line'] });
  const [sel, setSel] = useState<string | null>(null);
  const [act, setAct] = useState<Act | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const months = [...data.months].sort((a, b) => b.month.localeCompare(a.month));
  const cur = months.find((m) => m.month === sel) ?? months[0];
  const lines = data.lines.filter((l) => l.month === cur?.month).sort((a, b) => a.person_name.localeCompare(b.person_name, 'zh'));
  const draft = edit && cur?.status === 'draft';
  const inSheet = new Set(lines.map((l) => l.person_id));
  const grades = [...data.grades].sort((a, b) => a.track.localeCompare(b.track) || Number(a.base) - Number(b.base));
  const gradeOpts: [string, string][] = grades.filter((g) => g.active).map((g) => [g.id, t('{label}（{0} 元）', { label: g.label, 0: money(g.base) })]);
  const go = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); reload(); } catch (e) { setErr((e as Error).message); } };
  const gradeAct = (g?: Grade): Act => ({
    title: g ? t('修改职级「{label}」', { label: g.label }) : t('新增职级'), hint: t('改基本工资只影响以后新加的工资条，已经列入工资表的金额不变。'),
    fields: [{ name: 'track', label: t('序列'), options: TRACK, value: g?.track ?? 'research' }, { name: 'grade', label: t('职级（如「九级」）'), value: g?.grade ?? '' },
      { name: 'base', label: t('每月基本工资（元）'), type: 'number', value: g?.base ?? '' }, { name: 'active', label: t('在用'), type: 'check', value: g ? String(g.active) : 'true', required: false }],
    run: (v) => rpc('save_pay_grade', { id: g?.id ?? null, track: v.track, grade: v.grade, base: Number(v.base), active: v.active === 'true' }),
  });
  // 劳务行经工资表发放（0315）：课题提报的劳务待确认、已确认；工资条计入哪条劳务行
  const labor = data.labor.filter((e) => e.month === cur?.month && e.source === 'topic').sort((a, b) => a.status.localeCompare(b.status) || a.topic_code.localeCompare(b.topic_code));
  const lineOpts: [string, string][] = data.llines.filter((l) => l.live && num(l.rest) > 0).sort((a, b) => a.topic_code.localeCompare(b.topic_code))
    .map((l) => [l.id, t('{0} {1}（剩余 {2}）', { 0: l.topic_code, 1: l.purpose, 2: money(l.rest) })]);
  const restOf = new Map(data.llines.map((l) => [l.id, l.rest]));
  const campusAct = (l: Line): Act => ({ title: t('{person_name}是校内还是校外', { person_name: l.person_name }), submit: t('保存'), hint: l.campus_due ? t('按这个月的学校身份带出。') : t('还没有登记所在单位，先手选，只对这个月这一行有效。单位请人事在「人员」里登记。'),
    fields: [{ name: 'campus', label: t('校内或校外'), type: 'radio', options: l.campus_due ? [[l.campus_due, CAMPUS[l.campus_due]]] : [['in', t('校内')], ['out', t('校外')]], value: l.campus_due ?? l.campus ?? '' }],
    run: (v) => rpc('set_salary_campus', { line: l.id, campus: v.campus }) });
  const chargeAct = (l: Line): Act => ({ title: t('计入劳务行：{person_name}', { person_name: l.person_name }), submit: t('保存'),
    hint: t('按实发 {0} 元（基本工资加奖金）计入这一行，计入这一行的已用；超出剩余的计入不了。已计入的工资条不能再改奖金，要改请先选「不计入」撤掉。', { 0: money(l.amount) }),
    fields: [{ name: 'line', label: t('劳务行'), required: false, value: l.charge_line_id ?? '', options: [['', t('不计入')], ...lineOpts] }],
    run: (v) => rpc('charge_salary_line', { salary_line: l.id, line: v.line || null }) });
  const active = new Set(grades.filter((g) => g.active).map((g) => g.id));
  const noGrade = data.people.filter((p) => !p.pay_grade_id || !active.has(p.pay_grade_id));
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const addable = people.filter((p) => !inSheet.has(p.id));
  const blocked = addable.length > 0 ? '' : people.length === 0 ? t('没有在岗或非编的人员档案。') : t('在岗和非编的人员都已列入这张工资表。');
  const personGradeAct = (p: P): Act => ({
    title: p.pay_grade_id ? t('改 {name} 的职级', { name: p.name }) : t('给 {name} 定职级', { name: p.name }), hint: t('只影响以后新加的工资条，已经列入工资表的金额不变。'),
    fields: [{ name: 'grade', label: t('职级'), options: gradeOpts, value: gradeOpts.some(([id]) => id === p.pay_grade_id) ? p.pay_grade_id! : gradeOpts[0]?.[0] }],
    run: (v) => rpc('set_person_grade', { person: p.id, grade: v.grade }),
  });
  const bonusAct = (l: Line, b?: Bonus): Act => ({
    title: b ? t('改奖金：{person_name}', { person_name: l.person_name }) : t('加奖金：{person_name}', { person_name: l.person_name }),
    hint: t('基本工资 {0} 元，已有奖金 {1} 元。奖金可设多项，每项写明原因和金额，不受劳务行余额限制，由中心负责人审核把关；实发为基本工资加各项奖金。已计入劳务行的工资条不能再改奖金，请先选「不计入」撤掉。', { 0: money(l.base), 1: money(l.bonus_total ?? 0) }),
    fields: [{ name: 'reason', label: t('奖金原因'), type: 'area', value: b?.reason ?? '' }, { name: 'amount', label: t('奖金金额（元）'), type: 'number', value: b?.amount ?? '' }],
    submit: b ? t('保存') : t('添加'),
    run: (v) => b ? rpc('set_salary_bonus', { id: b.id, reason: v.reason, amount: Number(v.amount) }) : rpc('add_salary_bonus', { line: l.id, reason: v.reason, amount: Number(v.amount) }),
  });
  return (
    <div className="wb">
      <div className="top"><h2>{t('工资')}</h2>{edit && <button onClick={() => setAct({
        title: t('新建工资表'), hint: t('名单由你手动选定。勾选「沿用上一张工资表的名单」会把上一张里仍在岗的人带过来，基本工资按各人当前职级重新取；奖金不自动沿用。'),
        fields: [{ name: 'month', label: t('月份'), type: 'month', value: thisMonth() }, { name: 'copy', label: t('沿用上一张工资表的名单'), type: 'check', value: 'false', required: false }],
        run: async (v) => { await rpc('open_salary_month', { month: `${v.month}-01`, copy: v.copy === 'true' }); setSel(`${v.month}-01`); },
      })}>{t('新建工资表')}</button>}</div>
      <p className="hint">{t('工资分两条线：基本工资按职级 × 序列自动算，没定职级（或职级已停用）的人记 0；奖金由财务岗逐项设置，每项写明原因和金额，可设多项，不受劳务行余额限制，由中心负责人审核把关。实发为基本工资加各项奖金，无职级且无奖金的人须先设奖金或填大于 0 的实发与发放原因才能提交，不发 0 元工资条；已计入劳务行的工资条不能再改奖金，要先选「不计入」。每月一张工资表，名单由财务岗手动选定。确认分三步：财务岗编好后提交，中心负责人确认，财务岗再点支出确认；支出确认后锁定，本人在头像菜单「工资条」查看自己的工资条，分列基本工资和每项奖金的原因、金额。只有财务岗和中心负责人能看本页。')}</p>
      {err && <div className="msg bad" role="alert">{err}</div>}

      <div className="wb-sh"><span className="no">01</span><h2>{t('职级')}</h2>{edit && <span className="path"><button className="sm ghost" onClick={() => setAct(gradeAct())}>{t('新增职级')}</button></span>}</div>
      {grades.length === 0 ? <Empty>{t('还没有职级。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('职级')}</th><th className="num">{t('每月基本工资')}</th><th className="num">{t('在岗人数')}</th><th>{t('最近修改')}</th>{edit && <th></th>}</tr></thead>
        <tbody>{grades.map((g) => <tr key={g.id} className={g.active ? '' : 'sub2'}><td>{g.label}{!g.active && <> <Badge tone="muted">{t('停用')}</Badge></>}</td><td className="num">{money(g.base)}</td><td className="num">{g.people}</td>
          <td className="sub2">{g.updated_by_name ? `${g.updated_by_name} ${bj(g.updated_at)}` : '—'}</td>
          {edit && <td><button className="sm ghost" onClick={() => setAct(gradeAct(g))}>{t('修改')}</button></td>}</tr>)}</tbody>
      </table></div>}

      <div className="wb-sh"><span className="no">02</span><h2>{t('工资表')}</h2></div>
      {(() => { const have = new Set(data.months.map((m) => m.month)); const orphan = [...new Set(data.labor.filter((e) => e.status === 'pending' && !have.has(e.month)).map((e) => e.month))].sort();
        return orphan.length > 0 && <p className="hint" id="labor-no-sheet">{t('以下月份有课题提报的劳务待确认，还没有工资表，新建后在工资表下方确认：{0}', { 0: orphan.map(ym).join(t('、')) })}</p>; })()}
      {months.length === 0 ? <Empty>{t('还没有工资表。')}</Empty> : <>
        <div className="tabs" style={{ marginBottom: 12 }}>{months.map((m) => <button key={m.month} aria-pressed={m.month === cur?.month} onClick={() => setSel(m.month)}>
          {ym(m.month)} {m.status === 'draft' ? t('（草稿）') : ''}</button>)}</div>
        {cur && <>
          <p>{ym(cur.month)}{tn('：{people} 人，合计 {0} 元。', { people: cur.people, 0: <b>{money(cur.total)}</b> })}{(cur.labor_n ?? 0) > 0 && tn('另有课题提报的劳务 {0} 笔，合计 {1} 元。', { 0: cur.labor_n ?? 0, 1: <b>{money(cur.labor_total ?? 0)}</b> })}{
            cur.status === 'confirmed' ? <><Badge tone="ok">{t('已确认')}</Badge> {cur.legacy ? t('自飞书「工资绩效表」导入，金额为当时实发（含当时的补贴和津贴）。') : `${cur.confirmed_by_name ?? ''} ${bj(cur.confirmed_at)}`}</>
            : cur.status === 'approved' ? <><Badge tone="pri">{t('中心负责人已确认，待支出确认')}</Badge> {cur.director_by_name ?? ''} {bj(cur.director_at)}</>
            : cur.status === 'submitted' ? <><Badge tone="warn">{t('待中心负责人确认')}</Badge> {cur.submitted_by_name ?? ''} {bj(cur.submitted_at)}</>
            : <Badge tone="warn">{t('草稿')}</Badge>}{cur.note && <span className="sub2"> {cur.note}</span>}{cur.return_note && <span className="sub2"> {t('退回原因：{0}', { 0: cur.return_note })}</span>}</p>
          {edit && cur.status === 'draft' && <p className="hint">{t('编好后点「提交确认」：工资表转为待中心负责人确认，此后不能再改；中心负责人确认后，财务岗再点「支出确认」才计入支出。')}</p>}
          {/* 中心负责人的「确认」「退回」只看 can_director_decide（salary.confirm，服务端算），不挂在编表权限 salary.manage 上 */}
          {(edit || cur.can_director_decide) && <div className="acts">
            {draft && <button className="sm" disabled={addable.length === 0} onClick={() => setAct({ title: t('列入 {0} 工资表', { 0: ym(cur.month) }), hint: t('可一次勾选多人。基本工资取各人当前职级（没定职级的记 0），奖金在列入后逐项设置；没职级的人在提交前须设好奖金或填大于 0 的实发与发放原因。'), fields: [
              { name: 'people', label: t('人员'), type: 'multi', options: addable.map((p) => [p.id, t('{name}（{grade_label}）', { name: p.name, grade_label: p.grade_label ?? t('未定职级') })]) }],
              run: async (v) => { const ids = v.people.split(',').filter(Boolean); if (ids.length === 0) throw new Error(t('请至少勾选一人'));
                try { for (const id of ids) await rpc('add_salary_line', { month: cur.month, person: id, campus: null }); } finally { reload(); } } })}>{t('加人')}</button>}
            {draft && <button className="sm ghost" disabled={lines.length === 0 || lineOpts.length === 0} onClick={() => setAct({ title: t('全部计入劳务行'), submit: t('全部计入'),
              hint: t('本月还没计入劳务行的工资条，都计入所选的劳务行（按实发即基本工资加奖金计入，并校验这一行的剩余；计入后不能再改奖金，要先选「不计入」）。合计超出这一行剩余的整批计入不了。'),
              fields: [{ name: 'line', label: t('劳务行'), options: lineOpts }], run: (v) => rpc('charge_salary_month', { month: cur.month, line: v.line }) })}>{t('全部计入')}</button>}
            {draft && <button className="sm" disabled={lines.length === 0} onClick={() => setAct({ title: t('提交确认 {0} 工资表', { 0: ym(cur.month) }), hint: t('{people} 人，合计 {0} 元。提交后不能再改，等中心负责人确认。', { people: cur.people, 0: money(cur.total) }), fields: [], submit: t('提交确认'),
              run: () => rpc('submit_salary_month', { month: cur.month }) })}>{t('提交确认')}</button>}
            {cur.status === 'submitted' && cur.can_director_decide && <>
              <button className="sm" onClick={() => setAct({ title: t('确认 {0} 工资表', { 0: ym(cur.month) }), hint: t('{people} 人，合计 {0} 元。确认后等财务岗点「支出确认」，本人才看得到工资条。', { people: cur.people, 0: money(cur.total) }), fields: [], submit: t('确认'),
                run: () => rpc('director_decide_salary_month', { month: cur.month, ok: true, note: null }) })}>{t('确认')}</button>
              <button className="sm ghost danger" onClick={() => setAct({ title: t('退回 {0} 工资表', { 0: ym(cur.month) }), hint: t('退回后回到草稿，财务岗修改后可以再提交。退回原因会私信财务岗。'), fields: [{ name: 'note', label: t('退回原因'), type: 'area' }], submit: t('退回'), danger: true,
                run: (v) => rpc('director_decide_salary_month', { month: cur.month, ok: false, note: v.note }) })}>{t('退回')}</button>
            </>}
            {cur.status === 'approved' && cur.can_confirm_pay && <button className="sm" onClick={() => setAct({ title: t('支出确认 {0} 工资表', { 0: ym(cur.month) }), hint: t('{people} 人，合计 {0} 元。支出确认后计入支出，并私信每人工资条，本人即可看到自己的工资条。', { people: cur.people, 0: money(cur.total) }), fields: [], submit: t('支出确认'),
              run: () => rpc('confirm_salary_month', { month: cur.month }) })}>{t('支出确认')}</button>}
            {draft && <button className="sm ghost danger" onClick={() => setAct({ title: t('删除 {0} 工资表', { 0: ym(cur.month) }), hint: t('草稿连同名单一起删除。'), fields: [], danger: true, submit: t('删除'),
              run: async () => { await rpc('delete_salary_month', { month: cur.month }); setSel(null); } })}>{t('删除草稿')}</button>}
            {edit && (cur.status === 'confirmed' || cur.status === 'approved') && !cur.legacy && <button className="sm ghost" onClick={() => setAct({ title: t('撤回确认 {0} 工资表', { 0: ym(cur.month) }),
              hint: cur.status === 'approved' ? t('中心负责人已确认、还没支出确认：撤回后回到草稿，还没计入支出，不用先支出确认再冲回；改完要重新提交中心负责人确认。原因会记在工资表上，并私信确认的中心负责人。')
                : t('撤回后本人暂时看不到这个月的工资条，改完要重新提交中心负责人确认。原因会记在工资表上。'),
              fields: [{ name: 'note', label: t('撤回原因'), type: 'area' }], run: (v) => rpc('unconfirm_salary_month', { month: cur.month, note: v.note }) })}>{t('撤回确认')}</button>}
          </div>}
          {draft && blocked && <p className="hint">{blocked}</p>}
          {lines.length === 0 ? <Empty>{t('这张工资表还没有人。点「加人」从人员里勾选。')}</Empty> : <div className="scroll"><table>
            <thead><tr><th>{t('姓名')}</th><th>{t('职级')}</th><th>{t('校内/校外')}</th><th className="num">{t('基本工资')}</th><th>{t('奖金（原因与金额）')}</th><th className="num">{t('实发')}</th><th>{t('计入劳务行')}</th>{draft && <th></th>}</tr></thead>
            <tbody>{lines.map((l) => <tr key={l.id}><td>{l.person_name}</td><td>{l.grade_label ?? t('未定职级')}</td><td>{l.campus ? CAMPUS[l.campus] : draft ? <button className="sm ghost" onClick={() => setAct(campusAct(l))}>{t('待补')}</button> : '—'}</td>
              <td className="num">{money(l.base)}</td>
              <td className="sub2">{(l.bonuses ?? []).length === 0 ? '—' : (l.bonuses ?? []).map((b) => <div key={b.id}>{b.reason}：{money(b.amount)}</div>)}{l.adjust_note && <div>{l.adjust_note}</div>}</td>
              <td className="num"><b>{money(l.amount)}</b></td>
              <td className="wrap" data-charge={l.charge_line_id ?? ''}>{l.charge_label ?? <span className="sub2">{t('未计入')}</span>}{l.charge_line_id && restOf.has(l.charge_line_id) && <span className="sub2">{t('剩余 {0}', { 0: money(restOf.get(l.charge_line_id) ?? 0) })}</span>}</td>
              {draft && <td><div className="acts">
                {l.campus && l.campus !== l.campus_due && <button className="sm ghost" onClick={() => setAct(campusAct(l))}>{t('改校内或校外')}</button>}
                <button className="sm ghost" onClick={() => setAct(chargeAct(l))}>{t('计入')}</button>
                <button className="sm ghost" onClick={() => setAct(bonusAct(l))}>{t('加奖金')}</button>
                {(l.bonuses ?? []).map((b) => <span key={b.id} className="acts">
                  <button className="sm ghost" onClick={() => setAct(bonusAct(l, b))}>{t('改奖金')}</button>
                  <button className="sm ghost danger" onClick={() => go(() => rpc('remove_salary_bonus', { id: b.id }))}>{t('删奖金')}</button></span>)}
                <button className="sm ghost danger" onClick={() => go(() => rpc('remove_salary_line', { line: l.id }))}>{t('移出')}</button></div></td>}</tr>)}</tbody>
          </table></div>}
          <h3 id="salary-labor" style={{ marginTop: 16 }}>{t('课题提报的劳务')}{(cur.labor_pending ?? 0) > 0 && <> <Badge tone="warn">{t('{0} 笔待确认', { 0: cur.labor_pending ?? 0 })}</Badge></>}</h3>
          {labor.length === 0 ? <Empty>{t('这个月没有课题提报的劳务。')}</Empty> : <div className="scroll"><table>
            <thead><tr><th>{t('课题 · 劳务行')}</th><th>{t('姓名')}</th><th className="num">{t('金额')}</th><th>{t('状态')}</th><th>{t('说明')}</th><th className="num">{t('这一行剩余')}</th>{draft && <th></th>}</tr></thead>
            <tbody>{labor.map((e) => <tr key={e.id} data-labor={e.id}><td className="wrap">{e.topic_code} {e.line_purpose}<span className="sub2">{e.fund_project_name}{e.card_no ? ` · ${e.card_no}` : ''}</span></td><td>{e.person_name}</td>
              <td className="num"><b>{money(e.amount)}</b></td><td><Badge tone={LABOR_STATUS[e.status][1]}>{LABOR_STATUS[e.status][0]}</Badge><span className="sub2">{e.proposed_by_name ?? ''}</span></td>
              <td className="sub2">{e.note ?? ''}{e.decide_note ? ` ${e.decide_note}` : ''}</td><td className="num">{restOf.has(e.line_id) ? money(restOf.get(e.line_id) ?? 0) : '—'}</td>
              {draft && <td>{e.can_decide && <div className="acts">
                <button className="sm" onClick={() => setAct({ title: t('确认劳务：{0}', { 0: e.person_name }), hint: t('{0} {1}，{2} 元。确认后列入本月工资表。', { 0: e.topic_code, 1: e.line_purpose, 2: money(e.amount) }), fields: [], submit: t('确认'),
                  run: () => rpc('decide_labor', { id: e.id, ok: true, note: null }) })}>{t('确认')}</button>
                <button className="sm ghost danger" onClick={() => setAct({ title: t('退回劳务：{0}', { 0: e.person_name }), fields: [{ name: 'note', label: t('退回原因（提报人会看到）'), type: 'area' }], submit: t('退回'), danger: true,
                  run: (v) => rpc('decide_labor', { id: e.id, ok: false, note: v.note }) })}>{t('退回')}</button></div>}</td>}</tr>)}</tbody>
          </table></div>}
        </>}
      </>}

      <div className="wb-sh"><span className="no">03</span><h2>{t('人员与职级')}</h2></div>
      <p className="hint">{t('在岗和非编的人员档案都列在这里。定了职级的人按职级算基本工资；没定职级（或职级已停用）的人也能列入工资表，基本工资记 0，只发奖金。')}{noGrade.length > 0 && <> {t('{0} 位还没有定职级或职级已停用。', { 0: noGrade.length })}</>}
        {edit && gradeOpts.length === 0 && <> {t('可先在上面「新增职级」维护职级。')}</>}</p>
      {people.length === 0 ? <Empty>{t('没有在岗或非编的人员档案。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('姓名')}</th><th>{t('职级')}</th><th className="num">{t('每月基本工资')}</th>{draft && cur && <th>{t('{0} 工资表', { 0: ym(cur.month) })}</th>}{edit && <th></th>}</tr></thead>
        <tbody>{people.map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.grade_label ?? <Badge tone="warn">{t('未定职级')}</Badge>}{p.pay_grade_id && !active.has(p.pay_grade_id) && <> <Badge tone="warn">{t('职级已停用')}</Badge></>}</td><td className="num">{p.base == null ? '—' : money(p.base)}</td>
          {draft && <td className="sub2">{inSheet.has(p.id) ? t('已列入') : ''}</td>}
          {edit && <td><button className="sm ghost" disabled={gradeOpts.length === 0} onClick={() => setAct(personGradeAct(p))}>{p.pay_grade_id ? t('改职级') : t('定职级')}</button></td>}</tr>)}</tbody>
      </table></div>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submit} danger={act.danger}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </div>
  );
}
