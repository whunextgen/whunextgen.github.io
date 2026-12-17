import { useState } from 'react';
import { rpc, useViews, type Me, type Project } from './api';
import { ActionDialog, Badge, Empty, Loading, type Field } from './ui';
import { t } from './i18n';
import { unitHref, UNIT_STATUS } from './unitBasics';
import { researchHref } from './nav';

// 主线任务（0614）：「中心 › 任务 › 主线」。中心负责人布置，正则按完成条件自动判定，按期完成的发名义币；逾期的由布置人约面谈跟进（不计入考勤、不扣币）。
// 成员看本人的条目，可一键把本人负责的研究单元标记为毕业论文研究单元；中心负责人看全部、布置和修改。时间一律按北京时间，筛选、排序都在页面里做
type Row = Record<string, any>;
export interface ThesisUnit { id: string; code: string; name: string; owner_id: string; owner_name: string; owner_kind: string | null; parent_id: string | null; topic_owner_id: string | null; unit_status: string; thesis_at: string | null; need_senior: boolean }
export const bjAt = (v?: string | null) => (v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const KIND: Record<string, string> = { phd: t('博士研究生'), master: t('硕士研究生'), postdoc: t('博士后'), ra: t('RA'), ri: t('RI'), teacher: t('教师') };
const COND: [string, string][] = [['thesis_unit', t('建立毕业论文研究单元（一次性）')], ['thesis_biweekly', t('毕业论文研究单元按期登记双周表（每期一条）')]];
const RANK_NAME: Record<string, string> = { intern: 'Intern', assistant: 'Assistant', researcher: 'Researcher', rising_star: 'Rising Star', pi: 'PI', director: 'Director' };
// 0645：逾期后办理的结果（身份下调一级，Intern 改为办理离开）
const downNote = (r: Row) => r.down_action === 'down' ? t('身份已下调为 {0}', { 0: RANK_NAME[r.down_to] ?? r.down_to }) : r.down_action === 'leave' ? t('已转办理离开') : null;
export const ITEM_STATUS: Record<string, [string, string]> = {
  open: [t('待完成'), 'warn'], done: [t('已完成'), 'ok'], overdue: [t('已逾期'), 'bad'], missed: [t('逾期未完成'), 'bad'], cancelled: [t('已撤销'), ''],
};

// 毕业论文研究单元的标记：基本项里一行，负责人本人可标记、取消；硕士负责的、名单里还没有博士研究生或博士后的，提示须有一位加入
export function UnitThesis({ unit, me, onChange }: { unit: Project; me: Me; onChange: () => void }) {
  const { data, reload } = useViews<{ th: ThesisUnit[] }>({ th: ['thesis_unit', { owner_id: unit.owner_id ?? '' }] }, unit.id);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!data || unit.layer !== 'paper') return null;
  const mineThesis = data.th.find((x) => x.owner_id === unit.owner_id);
  const on = mineThesis?.id === unit.id;
  const own = unit.owner_id === me.id && unit.unit_status !== 'ended';
  if (!on && !own) return null;
  const flip = (v: boolean) => rpc('set_unit_thesis', { unit: unit.id, on: v }).then((m) => { setMsg(String(m ?? '')); setErr(null); reload(); onChange(); }, (e) => setErr((e as Error).message));
  return <div><dt>{t('毕业论文')}</dt><dd>
    {on ? <Badge tone="pri">{t('本人的毕业论文研究单元')}</Badge> : <span className="sub2" style={{ marginLeft: 0 }}>{mineThesis ? t('本人已将「{name}」标记为毕业论文研究单元', { name: mineThesis.name }) : t('未标记')}</span>}
    {own && (on ? <button className="sm ghost" onClick={() => flip(false)}>{t('取消标记')}</button> : !mineThesis && <button className="sm ghost" onClick={() => flip(true)}>{t('标记为毕业论文研究单元')}</button>)}
    {on && mineThesis?.need_senior && <p className="msg warn">{t('按章程第二十九条，硕士研究生负责的研究单元，名单中须有一位博士研究生或博士后。请在「名单与招募」中加入。')}</p>}
    {msg && <p className="msg ok">{msg}</p>}{err && <p className="msg bad" role="alert">{err}</p>}
  </dd></div>;
}

// 「中心 › 任务 › 主线」
export function MainTaskPage({ me }: { me: Me }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ tasks: Row[]; items: Row[]; units: Project[]; th: ThesisUnit[] }>({
    tasks: ['director_task'], items: ['director_task_item'], units: ['project', { owner_id: me.id }], th: ['thesis_unit', { owner_id: me.id }] });
  const [edit, setEdit] = useState<Row | null>(null);
  const [who, setWho] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const mine = data.items.filter((r) => r.user_id === me.id).sort((a, b) => String(b.due_at).localeCompare(String(a.due_at)));
  const myThesis = data.th.find((x) => x.owner_id === me.id);
  const myUnits = data.units.filter((u) => u.layer === 'paper' && u.owner_id === me.id && u.unit_status !== 'ended').sort((a, b) => a.code.localeCompare(b.code));
  const needA = mine.some((r) => r.cond === 'thesis_unit' && (r.status === 'open' || r.status === 'overdue')) || (!myThesis && ['phd', 'master'].includes(me.kind ?? ''));
  const mark = (u: Project) => rpc('set_unit_thesis', { unit: u.id, on: true }).then((m) => { setMsg(String(m ?? '')); reload(); }, (e) => setMsg((e as Error).message));
  const switchOn = data.tasks.some((x) => x.switch_on);
  const downOn = data.tasks.some((x) => x.down_on);
  const DOWN = t('按培养路径第二十四条，主线任务逾期的，本人身份下调一级，不经联席会议表决；Intern 不再下调，改为办理离开。已登记的成果、名义币、实际币和属性不受影响。');

  const editFields = (x?: Row): Field[] => [
    { name: 'title', label: t('任务标题'), value: x?.title ?? '' },
    { name: 'detail', label: t('说明（成员在任务页看到）'), type: 'area', required: false, value: x?.detail ?? '' },
    { name: 'kinds', label: t('对象（按身份类别）'), type: 'multi', value: (x?.kinds ?? ['phd', 'master']).join(','), options: Object.entries(KIND) },
    { name: 'cond', label: t('完成条件（正则自动判定）'), value: x?.cond ?? 'thesis_unit', options: COND },
    { name: 'due', label: t('截止时间（一次性任务；北京时间，如 2026-12-17 15:00）'), required: false, value: x?.due_at ? new Date(x.due_at).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 16) : '' },
    { name: 'starts', label: t('起始日期（按期任务从哪一期开始，选填）'), type: 'date', required: false, value: x?.starts_on ? String(x.starts_on).slice(0, 10) : '' },
    { name: 'coin', label: t('名义币规则（任务发币规则里的代码，按期完成时发）'), required: false, value: x?.coin_code ?? '' },
    { name: 'overdue', label: t('逾期处理'), value: x?.overdue ?? 'meet', options: [['meet', t('与布置人面谈')], ['none', t('不处理')]] },
    { name: 'active', label: t('启用'), type: 'check', value: x ? String(!!x.active) : 'false' },
  ];
  const save = (x: Row | null) => (v: Record<string, string>) => rpc('director_task_save', {
    id: x?.id ?? null, title: v.title, detail: v.detail || null, kinds: v.kinds, cond: v.cond,
    due: v.due ? `${v.due.replace(' ', 'T')}${v.due.length <= 16 ? ':00' : ''}+08:00` : null, starts: v.starts || null, coin: v.coin || null, overdue: v.overdue, active: v.active === 'true' }).then(reload);

  const people = director ? [...new Map(data.items.map((r) => [r.user_id, r.user_name])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'zh')) : [];
  const shown = director ? data.items.filter((r) => !who || r.user_id === who).sort((a, b) => String(b.due_at).localeCompare(String(a.due_at)) || String(a.user_name).localeCompare(String(b.user_name), 'zh')) : [];

  return <>
    <section className="card">
      <h3>{t('本人的主线任务')}</h3>
      <p className="hint">{t('主线任务由中心负责人布置，依据培养路径第八、九条：毕业要求对应主线，本人的主线稿件挂在一个课题之下，由该课题的负责人指导，每两周一次快照。完成与否由正则自动判定，按期完成的计名义币；逾期的，由布置人约一次面谈跟进，不计入考勤，不扣名义币。')}</p>
      {downOn && <p className="msg warn">{DOWN}</p>}
      {mine.length === 0 ? <Empty>{switchOn ? t('本人目前没有主线任务。') : t('主线任务尚未开始下达。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('任务')}</th><th>{t('研究单元')}</th><th>{t('截止')}</th><th>{t('状态')}</th><th className="r">{t('名义币')}</th></tr></thead>
        <tbody>{mine.map((r) => <tr key={r.id}><td>{r.title}{r.period_start ? <span className="sub2">{String(r.period_start).slice(5, 10)} {t('一期')}</span> : null}</td>
          <td>{r.project_id ? <a href={unitHref(r.project_id, 'biweekly')}>{r.project_name}</a> : '—'}</td><td>{bjAt(r.due_at)}</td>
          <td><Badge tone={ITEM_STATUS[r.status]?.[1]}>{ITEM_STATUS[r.status]?.[0] ?? r.status}</Badge>{r.done_at ? <span className="sub2">{bjAt(r.done_at)}</span> : null}{downNote(r) && <span className="sub2">{downNote(r)}</span>}</td>
          <td className="r">{r.coins != null ? Number(r.coins) : '—'}</td></tr>)}</tbody></table></div>}
      {needA && <div style={{ marginTop: 12 }}>
        <h4>{t('毕业论文研究单元')}</h4>
        {myThesis ? <p>{t('已标记：')}<a href={unitHref(myThesis.id)}>{myThesis.code} {myThesis.name}</a> <Badge tone="ok">{UNIT_STATUS[myThesis.unit_status as 'active'] ?? myThesis.unit_status}</Badge></p> : <>
          <p className="hint">{t('在本人负责的研究单元中选一个标记为毕业论文研究单元，每人只标记一个。还没有的，在研究目录「研究单元申请」一栏申请，申请表中勾选「作为本人的毕业论文研究单元」；所挂课题负责人同意、联席会议表决照常办理。硕士研究生标记后，所挂课题的负责人自动加入名单，作为默认合作者。')}</p>
          {myUnits.length > 0 ? <ul>{myUnits.map((u) => <li key={u.id}><a href={unitHref(u.id)}>{u.code} {u.name}</a> <span className="sub2">{u.parent_name} · {u.unit_status ? UNIT_STATUS[u.unit_status] : ''}</span> <button className="sm" onClick={() => mark(u)}>{t('标记为毕业论文研究单元')}</button></li>)}</ul>
            : <p><a className="btn sm" href={researchHref('apply', 'new')}>{t('申请研究单元')}</a></p>}
        </>}
        {myThesis?.need_senior && <p className="msg warn">{t('按章程第二十九条，硕士研究生负责的研究单元，名单中须有一位博士研究生或博士后。请在研究单元「名单与招募」中加入。')}</p>}
        {msg && <p className="msg">{msg}</p>}
      </div>}
    </section>
    {director && <section className="card">
      <h3>{t('布置的主线任务')} <span className="h3sub">{switchOn ? t('下达已打开') : t('下达尚未打开：在「设置 › 规则参数」打开「主线任务下达（总开关）」后才下达、判定')}</span></h3>
      {data.tasks.length === 0 ? <Empty>{t('还没有布置主线任务。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('任务')}</th><th>{t('对象')}</th><th>{t('截止')}</th><th>{t('完成条件')}</th><th className="r">{t('名义币')}</th><th>{t('下达 · 完成 · 逾期')}</th><th /></tr></thead>
        <tbody>{data.tasks.map((x) => <tr key={x.id}><td>{x.title} {!x.active && <Badge>{t('未启用')}</Badge>}</td><td>{(x.kinds ?? []).map((k: string) => KIND[k] ?? k).join(t('、'))}</td>
          <td>{x.recur === 'period' ? t('每期登记日 24:00') + (x.starts_on ? t('（{0} 起）', { 0: String(x.starts_on).slice(5, 10) }) : '') : bjAt(x.due_at)}</td><td className="wrap">{x.cond_label}</td><td className="r">{Number(x.coins)}</td>
          <td>{x.n_items} · {x.n_done} · {x.n_late}</td><td className="r"><button className="sm ghost" onClick={() => setEdit(x)}>{t('修改')}</button></td></tr>)}</tbody></table></div>}
      <div className="ir-acts"><button className="sm" onClick={() => setEdit({})}>{t('布置主线任务')}</button></div>
      <p className="hint">{downOn ? DOWN : t('「设置 › 规则参数」的「主线任务逾期下调身份（总开关）」打开后，此后逾期的条目按培养路径第二十四条下调本人身份一级（Intern 改为办理离开）；打开之前已逾期的不追溯。人员档案上标了长期不在岗的成员，不下达、不下调、不排面谈。')}</p>
      <h4 style={{ marginTop: 16 }}>{t('各人的条目')}</h4>
      <label>{t('只看')} <select value={who} onChange={(e) => setWho(e.target.value)}><option value="">{t('全部')}</option>{people.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
      {shown.length === 0 ? <Empty>{t('还没有下达的条目。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('成员')}</th><th>{t('任务')}</th><th>{t('研究单元')}</th><th>{t('截止')}</th><th>{t('状态')}</th></tr></thead>
        <tbody>{shown.map((r) => <tr key={r.id}><td>{r.user_name}<span className="sub2">{KIND[r.user_kind] ?? ''}</span></td><td>{r.title}{r.period_start ? <span className="sub2">{String(r.period_start).slice(5, 10)}</span> : null}</td>
          <td>{r.project_id ? <a href={unitHref(r.project_id)}>{r.project_name}</a> : '—'}</td><td>{bjAt(r.due_at)}</td>
          <td><Badge tone={ITEM_STATUS[r.status]?.[1]}>{ITEM_STATUS[r.status]?.[0] ?? r.status}</Badge>{downNote(r) && <span className="sub2">{downNote(r)}</span>}</td></tr>)}</tbody></table></div>}
    </section>}
    {edit && <ActionDialog title={edit.id ? t('修改主线任务：{title}', { title: edit.title }) : t('布置主线任务')} submitLabel={t('保存')}
      hint={t('完成条件只能从正则能自动判定的几种里选；一次性的任务填截止时间，按期的任务在每期登记日下达、当天 24:00 截止。名义币按任务发币规则里这一条的数额，按期完成时发。逾期处理为与布置人面谈：只是跟进，不计入考勤，不扣名义币。')}
      fields={editFields(edit.id ? edit : undefined)} onSubmit={save(edit.id ? edit : null)} onClose={() => setEdit(null)} />}
  </>;
}
