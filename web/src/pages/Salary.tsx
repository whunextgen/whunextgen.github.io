import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, money, type Field } from '../ui';
import { t, tn, LOCALE } from '../i18n';

// 工资（0187）：只发基本工资。职级 × 序列定基本工资；每月一张工资表，名单由财务岗手动选定；
// 金额默认取职级，改了要写原因；确认后锁定。财务岗、中心负责人看全部，本人只看自己已确认的工资条。
interface Grade { id: string; track: string; grade: string; label: string; base: string; active: boolean; people: number; updated_by_name: string | null; updated_at: string }
interface Month { month: string; status: 'draft' | 'confirmed'; legacy: boolean; note: string | null; people: number; total: string; created_by_name: string | null; confirmed_by_name: string | null; confirmed_at: string | null }
interface Line { id: string; month: string; person_id: string; person_name: string; grade_label: string | null; base: string; amount: string; adjust_note: string | null; campus: 'in' | 'out' | null; status: string; legacy: boolean; mine: boolean }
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
      <p className="hint">{t('财务岗确认后的各月工资条。工资只发基本工资，金额按职级定；与基本工资不同的，写有原因。有疑问请在本页点「遇到问题？」。')}</p>
      {rows.length === 0 ? <Empty>{t('你目前没有工资记录。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('月份')}</th><th>{t('职级')}</th><th className="num">{t('基本工资')}</th><th className="num">{t('实发')}</th><th>{t('说明')}</th></tr></thead>
        <tbody>{rows.map((l) => <tr key={l.id}><td>{ym(l.month)}</td><td>{l.grade_label ?? '—'}</td><td className="num">{money(l.base)}</td><td className="num"><b>{money(l.amount)}</b></td>
          <td className="sub2">{l.adjust_note ?? (l.legacy ? t('自飞书导入的历史记录') : '')}</td></tr>)}</tbody>
      </table></div>}
    </div>
  );
}

function Manage({ me }: { me: Me }) {
  const edit = can(me, 'salary.manage');
  const { data, error, reload } = useViews<{ grades: Grade[]; months: Month[]; lines: Line[]; people: P[] }>({ grades: ['pay_grade'], months: ['salary_month'], lines: ['salary_line'], people: ['salary_people'] });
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
  const active = new Set(grades.filter((g) => g.active).map((g) => g.id));
  const graded = (p: P) => !!p.pay_grade_id && active.has(p.pay_grade_id);
  const noGrade = data.people.filter((p) => !graded(p));
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const addable = people.filter((p) => graded(p) && !inSheet.has(p.id));
  // 草稿里「加人」为什么点不了：说清楚卡在哪一步（#251）
  const blocked = addable.length > 0 ? '' : active.size === 0 ? t('还没有在用的职级：先在「职级」新增职级，再在下面「人员与职级」给人员定职级，就能加人。')
    : noGrade.length > 0 ? t('可加的人员都在这张表里了；其余人员还没有定职级（或职级已停用），先在下面「人员与职级」给他们定职级。')
    : people.length === 0 ? t('没有在岗或非编的人员档案。') : t('在岗和非编的人员都已列入这张工资表。');
  const personGradeAct = (p: P): Act => ({
    title: p.pay_grade_id ? t('改 {name} 的职级', { name: p.name }) : t('给 {name} 定职级', { name: p.name }), hint: t('只影响以后新加的工资条，已经列入工资表的金额不变。'),
    fields: [{ name: 'grade', label: t('职级'), options: gradeOpts, value: gradeOpts.some(([id]) => id === p.pay_grade_id) ? p.pay_grade_id! : gradeOpts[0]?.[0] }],
    run: (v) => rpc('set_person_grade', { person: p.id, grade: v.grade }),
  });
  return (
    <div className="wb">
      <div className="top"><h2>{t('工资')}</h2>{edit && <button onClick={() => setAct({
        title: t('新建工资表'), hint: t('名单由你手动选定。勾选「沿用上一张工资表的名单」会把上一张里仍在岗、已定职级的人带过来，金额按各人当前职级重新取。'),
        fields: [{ name: 'month', label: t('月份'), type: 'month', value: thisMonth() }, { name: 'copy', label: t('沿用上一张工资表的名单'), type: 'check', value: 'false', required: false }],
        run: async (v) => { await rpc('open_salary_month', { month: `${v.month}-01`, copy: v.copy === 'true' }); setSel(`${v.month}-01`); },
      })}>{t('新建工资表')}</button>}</div>
      <p className="hint">{t('工资只发基本工资：职级 × 序列定一个基本工资，项目津贴、补贴、全勤奖、加班费和成果奖励都已取消（成果改为铸造实际币）。每月一张工资表，名单由财务岗手动选定；金额默认取职级，改了须写原因；确认后锁定，本人在「我的工资」看到自己的工资条。只有财务岗和中心负责人能看本页。')}</p>
      {err && <div className="msg bad" role="alert">{err}</div>}

      <div className="wb-sh"><span className="no">01</span><h2>{t('职级')}</h2>{edit && <span className="path"><button className="sm ghost" onClick={() => setAct(gradeAct())}>{t('新增职级')}</button></span>}</div>
      {grades.length === 0 ? <Empty>{t('还没有职级。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('职级')}</th><th className="num">{t('每月基本工资')}</th><th className="num">{t('在岗人数')}</th><th>{t('最近修改')}</th>{edit && <th></th>}</tr></thead>
        <tbody>{grades.map((g) => <tr key={g.id} className={g.active ? '' : 'sub2'}><td>{g.label}{!g.active && <> <Badge tone="muted">{t('停用')}</Badge></>}</td><td className="num">{money(g.base)}</td><td className="num">{g.people}</td>
          <td className="sub2">{g.updated_by_name ? `${g.updated_by_name} ${bj(g.updated_at)}` : '—'}</td>
          {edit && <td><button className="sm ghost" onClick={() => setAct(gradeAct(g))}>{t('修改')}</button></td>}</tr>)}</tbody>
      </table></div>}

      <div className="wb-sh"><span className="no">02</span><h2>{t('工资表')}</h2></div>
      {months.length === 0 ? <Empty>{t('还没有工资表。')}</Empty> : <>
        <div className="tabs" style={{ marginBottom: 12 }}>{months.map((m) => <button key={m.month} aria-pressed={m.month === cur?.month} onClick={() => setSel(m.month)}>
          {ym(m.month)} {m.status === 'draft' ? t('（草稿）') : ''}</button>)}</div>
        {cur && <>
          <p>{ym(cur.month)}{tn('：{people} 人，合计 {0} 元。', { people: cur.people, 0: <b>{money(cur.total)}</b> })}{cur.status === 'confirmed'
            ? <><Badge tone="ok">{t('已确认')}</Badge> {cur.legacy ? t('自飞书「工资绩效表」导入，金额为当时实发（含当时的补贴和津贴）。') : `${cur.confirmed_by_name ?? ''} ${bj(cur.confirmed_at)}`}</>
            : <Badge tone="warn">{t('草稿')}</Badge>}{cur.note && <span className="sub2"> {cur.note}</span>}</p>
          {edit && <div className="acts">
            {draft && <button className="sm" disabled={addable.length === 0} onClick={() => setAct({ title: t('列入 {0} 工资表', { 0: ym(cur.month) }), hint: t('可一次勾选多人，金额取各人当前职级的基本工资。只列出已定职级、还没列入本月的人员。'), fields: [
              { name: 'people', label: t('人员'), type: 'multi', options: addable.map((p) => [p.id, t('{name}（{grade_label}）', { name: p.name, grade_label: p.grade_label })]) }, { name: 'campus', label: t('校内或校外'), options: [['in', t('校内')], ['out', t('校外')]], value: 'in' }],
              run: async (v) => { const ids = v.people.split(',').filter(Boolean); if (ids.length === 0) throw new Error(t('请至少勾选一人'));
                try { for (const id of ids) await rpc('add_salary_line', { month: cur.month, person: id, campus: v.campus }); } finally { reload(); } } })}>{t('加人')}</button>}
            {draft && <button className="sm" disabled={lines.length === 0} onClick={() => setAct({ title: t('确认 {0} 工资表', { 0: ym(cur.month) }), hint: t('{people} 人，合计 {0} 元。确认后锁定，本人即可看到自己的工资条。', { people: cur.people, 0: money(cur.total) }), fields: [], submit: t('确认工资表'),
              run: () => rpc('confirm_salary_month', { month: cur.month }) })}>{t('确认工资表')}</button>}
            {draft && <button className="sm ghost danger" onClick={() => setAct({ title: t('删除 {0} 工资表', { 0: ym(cur.month) }), hint: t('草稿连同名单一起删除。'), fields: [], danger: true, submit: t('删除'),
              run: async () => { await rpc('delete_salary_month', { month: cur.month }); setSel(null); } })}>{t('删除草稿')}</button>}
            {cur.status === 'confirmed' && !cur.legacy && <button className="sm ghost" onClick={() => setAct({ title: t('撤回确认 {0} 工资表', { 0: ym(cur.month) }), hint: t('撤回后本人暂时看不到这个月的工资条，改完再确认。原因会记在工资表上。'),
              fields: [{ name: 'note', label: t('撤回原因'), type: 'area' }], run: (v) => rpc('unconfirm_salary_month', { month: cur.month, note: v.note }) })}>{t('撤回确认')}</button>}
          </div>}
          {draft && blocked && <p className="hint">{blocked}</p>}
          {lines.length === 0 ? <Empty>{t('这张工资表还没有人。点「加人」从已定职级的人员里勾选。')}</Empty> : <div className="scroll"><table>
            <thead><tr><th>{t('姓名')}</th><th>{t('职级')}</th><th>{t('校内/校外')}</th><th className="num">{t('基本工资')}</th><th className="num">{t('实发')}</th><th>{t('原因')}</th>{draft && <th></th>}</tr></thead>
            <tbody>{lines.map((l) => <tr key={l.id}><td>{l.person_name}</td><td>{l.grade_label ?? '—'}</td><td>{l.campus ? CAMPUS[l.campus] : '—'}</td>
              <td className="num">{money(l.base)}</td><td className="num"><b>{money(l.amount)}</b></td><td className="sub2">{l.adjust_note ?? ''}</td>
              {draft && <td><div className="acts">
                <button className="sm ghost" onClick={() => setAct({ title: t('改 {person_name} 的实发', { person_name: l.person_name }), hint: t('基本工资 {0} 元。与基本工资不同的须写原因；填回基本工资即清掉原因。', { 0: money(l.base) }), fields: [
                  { name: 'amount', label: t('实发（元）'), type: 'number', value: l.amount }, { name: 'note', label: t('原因'), type: 'area', value: l.adjust_note ?? '', required: false }],
                  run: (v) => rpc('set_salary_amount', { line: l.id, amount: Number(v.amount), note: v.note || null }) })}>{t('改金额')}</button>
                <button className="sm ghost danger" onClick={() => go(() => rpc('remove_salary_line', { line: l.id }))}>{t('移出')}</button></div></td>}</tr>)}</tbody>
          </table></div>}
        </>}
      </>}

      <div className="wb-sh"><span className="no">03</span><h2>{t('人员与职级')}</h2></div>
      <p className="hint">{t('在岗和非编的人员档案都列在这里，定了职级才能列入工资表。')}{noGrade.length > 0 && <> {t('{0} 位还没有定职级或职级已停用。', { 0: noGrade.length })}</>}
        {edit && gradeOpts.length === 0 && <> {t('先在上面「新增职级」，再给人员定职级。')}</>}</p>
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
