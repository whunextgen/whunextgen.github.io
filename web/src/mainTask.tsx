import { useState } from 'react';
import { rpc, useViews, type Me, type PersonPick, type Project } from './api';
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
// 0645：逾期按学期计，第几次、怎么办的
const downNote = (r: Row) => !r.late_action ? null
  : r.late_action === 'post' ? t('岗位职责 · 本学期第 {0} 次', { 0: r.late_seq })
  : t('本学期第 {0} 次 · {1}', { 0: r.late_seq, 1: r.late_action === 'down' ? t('身份已下调为 {0}', { 0: RANK_NAME[r.late_to] ?? r.late_to }) : r.late_action === 'leave' ? t('已转办理离开') : t('与中心负责人面谈') });
const bjDay = (x: string) => new Date(x).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(5);
// 助理岗的「登记 GitHub 账号，进入议题轮转」（0651，code assist_github，post = assist）同样是岗位职责
const isDuty = (r: Row) => String(r.task_code ?? '').startsWith('duty_') || r.task_code === 'assist_github';
const ghTitle = (r: Row) => (r.task_code === 'assist_github' ? <a href="#/tasks/rotation">{r.title}</a> : r.title);
const DUTY_WHO: Record<string, string> = { intern: t('全体成员'), assistant: t('Assistant 起'), researcher: t('Researcher 起'), rising_star: t('Rising Star 起'), pi: t('PI 起') };
// 本学期逾期的次数（0645）：一行正式说明
export function TermLate({ n, downed, termLabel, on }: { n: number; downed: boolean; termLabel: string; on: boolean }) {
  if (!on) return null;
  const text = downed ? t('{0}已逾期 {1} 次，身份已下调一级；本学期此后逾期只安排面谈。', { 0: termLabel, 1: n })
    : n >= 1 ? t('{0}已逾期 {1} 次，再逾期一次将下调一级。', { 0: termLabel, 1: n })
    : t('{0}尚无逾期。同一学期第一次逾期与中心负责人面谈，第二次身份下调一级。', { 0: termLabel });
  return <p className="term-late" data-n={n} role="status">{text}</p>;
}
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
  const { data, error, reload } = useViews<{ tasks: Row[]; items: Row[]; units: Project[]; th: ThesisUnit[]; term: Row[]; people: PersonPick[]; all: Project[] }>({
    people: director ? ['person_pick'] : ['person_pick', { user_id: me.id }], all: director ? ['project'] : ['project', { owner_id: me.id }], tasks: ['director_task'], items: ['director_task_item'], units: ['project', { owner_id: me.id }], th: ['thesis_unit', { owner_id: me.id }], term: ['dtask_term', { user_id: me.id }] });
  const [edit, setEdit] = useState<Row | null>(null);
  const [act, setAct] = useState<{ title: string; label: string; hint?: string; danger?: boolean; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> } | null>(null);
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
  const myTerm = data.term.find((x) => x.user_id === me.id);
  const DOWN = t('按培养路径第二十四条，主线任务和职责的逾期按人按学期合计：第一次与中心负责人面谈，第二次身份下调一级，不经联席会议表决；Intern 不再下调，改为办理离开。同一学期已下调的，此后逾期只安排面谈。岗位职责不计入身份。已登记的成果、名义币、实际币和属性不受影响。');
  const plain = data.tasks.filter((x) => !String(x.code ?? '').startsWith('duty_'));
  const duties = data.tasks.filter((x) => String(x.code ?? '').startsWith('duty_'));
  const confirm = (r: Row, v: boolean) => rpc('dtask_confirm', { item: r.id, done: v }).then(reload, (e) => setMsg((e as Error).message));

  const editFields = (x?: Row): Field[] => [
    { name: 'title', label: t('任务标题'), value: x?.title ?? '' },
    { name: 'detail', label: t('说明（成员在任务页看到）'), type: 'area', required: false, value: x?.detail ?? '' },
    { name: 'kinds', label: t('对象（按身份类别）'), type: 'multi', value: (x?.kinds ?? ['phd', 'master']).join(','), options: Object.entries(KIND) },
    { name: 'cond', label: t('完成条件（正则自动判定）'), value: x?.cond ?? 'thesis_unit', options: x?.cond === 'manual' ? [['manual', t('由中心负责人确认完成（单独下达）')]] : COND },
    { name: 'due', label: t('截止时间（一次性任务；北京时间，如 2026-12-17 15:00）'), required: false, value: x?.due_at ? new Date(x.due_at).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 16) : '' },
    { name: 'starts', label: t('起始日期（按期任务从哪一期开始，选填）'), type: 'date', required: false, value: x?.starts_on ? String(x.starts_on).slice(0, 10) : '' },
    { name: 'coin', label: t('名义币规则（任务发币规则里的代码，按期完成时发）'), required: false, value: x?.coin_code ?? '' },
    { name: 'overdue', label: t('逾期处理'), value: x?.overdue ?? 'meet', options: [['meet', t('与布置人面谈')], ['none', t('不处理')]] },
    { name: 'active', label: t('启用'), type: 'check', value: x ? String(!!x.active) : 'false' },
  ];
  const save = (x: Row | null) => (v: Record<string, string>) => rpc('director_task_save', {
    id: x?.id ?? null, title: v.title, detail: v.detail || null, kinds: v.kinds, cond: v.cond,
    due: v.due ? `${v.due.replace(' ', 'T')}${v.due.length <= 16 ? ':00' : ''}+08:00` : null, starts: v.starts || null, coin: v.coin || null, overdue: v.overdue, active: v.active === 'true' }).then(reload);

  // 单独下达（0672）：选任务、选人，私信早 9 点发；新建的任务只单独下达，不按身份类别批量下
  const assignable = data.tasks.filter((x) => x.can_assign);
  const assign = () => setAct({ title: t('下达给一个人'), label: t('下达'), hint: t('正则在下一个早 9 点（北京时间）私信本人；截止比早 9 点还早的即刻发。挂研究单元的，须是本人负责或参与的。'),
    fields: [{ name: 'task', label: t('任务'), options: assignable.map((x): [string, string] => [x.id, x.title]) },
      { name: 'person', label: t('成员'), options: data.people.filter((p) => p.linked).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]) },
      { name: 'project', label: t('研究单元（选填）'), required: false, options: [['', t('不挂研究单元')], ...data.all.filter((p) => p.layer === 'paper' && p.active).sort((a, b) => a.code.localeCompare(b.code)).map((p): [string, string] => [p.id, `${p.code} ${p.name}`])] },
      { name: 'due', label: t('截止时间（北京时间，如 2026-12-28 18:00）') }, { name: 'note', label: t('说明（选填，写进私信）'), type: 'area', required: false }],
    run: (v) => rpc('director_task_assign', { task: v.task, person: v.person, user: null, project: v.project || null, due_at: v.due, note: v.note || null }) });
  const create = () => setAct({ title: t('新建单独下达的任务'), label: t('保存'), hint: t('这种任务不按身份类别批量下达，建好后点「下达给一个人」逐个下；完成与否由中心负责人在「各人的条目」里确认。'),
    fields: [{ name: 'code', label: t('代码（小写字母、数字、下划线，如 year_summary）') }, { name: 'title', label: t('任务标题') }, { name: 'detail', label: t('说明（成员在任务页看到）'), type: 'area', required: false },
      { name: 'overdue', label: t('逾期处理'), value: 'meet', options: [['meet', t('与布置人面谈（计入本学期逾期次数）')], ['none', t('不处理')]] }],
    run: (v) => rpc('director_task_create', { code: v.code, title: v.title, detail: v.detail || null, manual: true, overdue: v.overdue, cond: null }) });
  const people = director ? [...new Map(data.items.map((r) => [r.user_id, r.user_name])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'zh')) : [];
  const shown = director ? data.items.filter((r) => !who || r.user_id === who).sort((a, b) => String(b.due_at).localeCompare(String(a.due_at)) || String(a.user_name).localeCompare(String(b.user_name), 'zh')) : [];

  return <>
    <section className="card">
      <h3>{t('本人的主线任务与职责')}</h3>
      <p className="hint">{t('主线任务由中心负责人布置，依据培养路径第八、九条：毕业要求对应主线，本人的主线稿件挂在一个课题之下，由该课题的负责人指导，每两周一次快照。完成与否由正则自动判定，按期完成的计名义币。')}</p>
      {myTerm && <TermLate n={Number(myTerm.n)} downed={!!myTerm.downed} termLabel={myTerm.term_label} on={!!myTerm.on} />}
      <p className="hint">{downOn ? DOWN : t('逾期的，由布置人约一次面谈跟进，不计入考勤，不扣名义币。')}</p>
      {mine.some((r) => r.task_code === 'assist_github') && <p className="hint">{t('助理岗的「登记 GitHub 账号，进入议题轮转」是岗位职责：在「轮转」一栏填写账号，确认即完成；逾期不计入身份，由正则向联席会议提出免去助理岗位。')}</p>}
      {mine.length === 0 ? <Empty>{switchOn ? t('本人目前没有主线任务。') : t('主线任务尚未开始下达。')}</Empty> : <>
      <ul className="mt-rows">{mine.map((r) => <li key={r.id}>
        <div className="mt-row1"><span className="mt-title">{isDuty(r) && <Badge>{r.post ? t('岗位职责') : t('职责')}</Badge>} {ghTitle(r)}</span>
          <Badge tone={ITEM_STATUS[r.status]?.[1]}>{ITEM_STATUS[r.status]?.[0] ?? r.status}</Badge></div>
        <div className="mt-row2">{r.project_id ? <a href={unitHref(r.project_id, 'biweekly')}>{r.project_name}</a> : null}{r.project_id ? ' · ' : ''}{t('{0} 截止', { 0: bjDay(r.due_at) })}{r.coins != null ? ' · ' + t('{0} 名义币', { 0: Number(r.coins) }) : ''}</div>
        {(r.manual || r.note || downNote(r)) && <div className="mt-row2">{[r.note, r.manual ? t('由中心负责人确认完成') : null, downNote(r)].filter(Boolean).join(' · ')}</div>}
      </li>)}</ul>
      <div className="scroll mt-desk"><table>
        <thead><tr><th>{t('任务')}</th><th>{t('研究单元')}</th><th>{t('截止')}</th><th>{t('状态')}</th><th className="r">{t('名义币')}</th></tr></thead>
        <tbody>{mine.map((r) => <tr key={r.id}><td>{isDuty(r) && <Badge>{r.post ? t('岗位职责') : t('职责')}</Badge>} {ghTitle(r)}{r.manual ? <span className="sub2">{t('由中心负责人确认完成')}</span> : null}{r.note ? <span className="sub2">{r.note}</span> : null}{r.period_start ? <span className="sub2">{String(r.period_start).slice(5, 10)} {t('一期')}</span> : null}</td>
          <td>{r.project_id ? <a href={unitHref(r.project_id, 'biweekly')}>{r.project_name}</a> : '—'}</td><td>{bjAt(r.due_at)}</td>
          <td><Badge tone={ITEM_STATUS[r.status]?.[1]}>{ITEM_STATUS[r.status]?.[0] ?? r.status}</Badge>{r.done_at ? <span className="sub2">{bjAt(r.done_at)}</span> : null}{downNote(r) && <span className="sub2">{downNote(r)}</span>}</td>
          <td className="r">{r.coins != null ? Number(r.coins) : '—'}</td></tr>)}</tbody></table></div></>}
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
      {plain.length === 0 ? <Empty>{t('还没有布置主线任务。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('任务')}</th><th>{t('对象')}</th><th>{t('截止')}</th><th>{t('完成条件')}</th><th className="r">{t('名义币')}</th><th>{t('下达 · 完成 · 逾期')}</th><th /></tr></thead>
        <tbody>{plain.map((x) => <tr key={x.id}><td>{x.title} {!x.active && <Badge>{t('未启用')}</Badge>}</td><td>{x.recur === 'assign' ? t('单独下达') : (x.kinds ?? []).map((k: string) => KIND[k] ?? k).join(t('、'))}</td>
          <td>{x.recur === 'assign' ? t('下达时定') : x.recur === 'post' ? t('加入助理岗名单起计时') : x.recur === 'period' ? t('每期登记日 24:00') + (x.starts_on ? t('（{0} 起）', { 0: String(x.starts_on).slice(5, 10) }) : '') : bjAt(x.due_at)}</td><td className="wrap">{x.cond_label}</td><td className="r">{Number(x.coins)}</td>
          <td>{x.n_items} · {x.n_done} · {x.n_late}</td><td className="r">{x.recur !== 'post' && <button className="sm ghost" onClick={() => setEdit(x)}>{t('修改')}</button>}</td></tr>)}</tbody></table></div>}
      <div className="ir-acts"><button className="sm" onClick={() => setEdit({})}>{t('布置主线任务')}</button> <button className="sm" disabled={!switchOn || assignable.length === 0} onClick={assign}>{t('下达给一个人')}</button> <button className="sm ghost" onClick={create}>{t('新建单独下达的任务')}</button></div>
      <p className="hint">{downOn ? DOWN : t('「设置 › 规则参数」的「主线任务逾期按学期计（总开关）」打开后，此后逾期的条目按人按学期合计：第一次与中心负责人面谈，第二次下调本人身份一级（Intern 改为办理离开）；打开之前已逾期的不追溯。人员档案上标了长期不在岗的成员，不下达、不计次数、不排面谈。')}</p>
      <h4 style={{ marginTop: 16 }}>{t('职责（联席会议第 16 号决议）')}</h4>
      <p className="hint">{t('每种职责在「设置 › 规则参数」的「职责」一组各有开关，默认关，逐项打开后由正则下达。能按正则的记录判定的自动判定；其余由中心负责人在下方条目里确认完成；到期还没确认的不算本人逾期，条目留在「职责待确认」，标「未完成」后才记逾期。秘书岗的职责不计入身份，同一学期逾期满规定次数的，正则提出免去岗位的议题。')}</p>
      <div className="scroll"><table>
        <thead><tr><th>{t('职责')}</th><th>{t('对象')}</th><th>{t('完成的判定')}</th><th>{t('开关')}</th><th>{t('下达 · 完成 · 逾期')}</th></tr></thead>
        <tbody>{duties.map((x) => <tr key={x.id}><td className="wrap">{x.title}</td><td>{x.post === 'secretary' ? t('秘书岗') : DUTY_WHO[x.min_rank] ?? x.min_rank}</td>
          <td className="wrap">{x.manual ? t('中心负责人确认') : x.auto_src}</td><td><Badge tone={x.duty_on ? 'pri' : undefined}>{x.duty_on ? t('已打开') : t('关')}</Badge></td>
          <td>{x.n_items} · {x.n_done} · {x.n_late}</td></tr>)}</tbody></table></div>
      <h4 style={{ marginTop: 16 }}>{t('各人的条目')}</h4>
      <label>{t('只看')} <select value={who} onChange={(e) => setWho(e.target.value)}><option value="">{t('全部')}</option>{people.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
      {shown.length === 0 ? <Empty>{t('还没有下达的条目。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('成员')}</th><th>{t('任务')}</th><th>{t('研究单元')}</th><th>{t('截止')}</th><th>{t('状态')}</th><th /></tr></thead>
        <tbody>{shown.map((r) => <tr key={r.id}><td>{r.user_name}<span className="sub2">{KIND[r.user_kind] ?? ''}</span></td><td>{r.title}{r.period_start ? <span className="sub2">{String(r.period_start).slice(5, 10)}</span> : null}{r.note ? <span className="sub2">{r.note}</span> : null}</td>
          <td>{r.project_id ? <a href={unitHref(r.project_id)}>{r.project_name}</a> : '—'}</td><td>{bjAt(r.due_at)}</td>
          <td><Badge tone={ITEM_STATUS[r.status]?.[1]}>{ITEM_STATUS[r.status]?.[0] ?? r.status}</Badge>{downNote(r) && <span className="sub2">{downNote(r)}</span>}</td>
          <td className="r nowrap">{r.manual && (r.status === 'open' || r.status === 'overdue') && (r.not_done_at ? <span className="sub2">{t('已标未完成，下次判定时记逾期')}</span> : <>
            <button className="sm" onClick={() => confirm(r, true)}>{t('确认完成')}</button>{' '}
            {new Date(r.due_at) < new Date() && <button className="sm ghost" onClick={() => confirm(r, false)}>{t('未完成')}</button>}</>)}
            {r.assigned && r.status === 'open' && <> <button className="sm ghost" onClick={() => setAct({ title: t('撤销：{0}', { 0: r.title }), label: t('撤销'), danger: true, hint: t('撤销后本人的任务列表里不再列出；还没发出的私信一并取消。'), fields: [], run: () => rpc('director_task_unassign', { item: r.id }) })}>{t('撤销')}</button></>}</td></tr>)}</tbody></table></div>}
    </section>}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    {edit && <ActionDialog title={edit.id ? t('修改主线任务：{title}', { title: edit.title }) : t('布置主线任务')} submitLabel={t('保存')}
      hint={t('完成条件只能从正则能自动判定的几种里选；一次性的任务填截止时间，按期的任务在每期登记日下达、当天 24:00 截止。名义币按任务发币规则里这一条的数额，按期完成时发。逾期处理为与布置人面谈：只是跟进，不计入考勤，不扣名义币。')}
      fields={editFields(edit.id ? edit : undefined)} onSubmit={save(edit.id ? edit : null)} onClose={() => setEdit(null)} />}
  </>;
}
