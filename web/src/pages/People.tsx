import { useState } from 'react';
import { rpc, useViews, type Me, type Person, type User } from '../api';
import { ArrAdmin } from '../arr';
import { ActionDialog, Badge, Empty, Loading, PERSON, Tile, can, day, type Field } from '../ui';
import { t } from '../i18n';
import { personHref, topicHref } from '../nav';
import { unitHref } from '../unitBasics';
import { AldineManual } from '../aldineManual';
import { SiteDrift } from '../siteDrift';

const KIND: Record<string, string> = { ...PERSON, external: t('外部人员') };
const KINDS = Object.entries(KIND);
const STATUS: Record<Person['status'], [string, string]> = { active: [t('在岗'), 'ok'], offroll: [t('非编'), ''], left: [t('已离开'), ''], pending: [t('待确认'), 'warn'], ignored: [t('已忽略'), ''] };
const SETTABLE: [string, string][] = [['active', t('在岗')], ['offroll', t('非编')], ['left', t('已离开')]];
const WORK_MODE: Record<string, string> = { online: t('线上'), offline: t('线下') };
const WORK_MODES: [string, string][] = [['online', t('线上')], ['offline', t('线下')]];
// 毕业论文进度（#397，api.thesis_overview 0660）：在读硕士、博士一人一条，只有中心负责人和有人员维护权限的人看得到
interface Thesis { user_id: string; unit_id: string | null; unit_code: string | null; last_snapshot_at: string | null; status: keyof typeof THESIS }
const THESIS = { none: [t('未建'), ''], applying: [t('申请中'), 'warn'], built: [t('已建未绑 Aldine'), 'bad'], bound: [t('已绑未交阶段稿'), 'warn'], draft: [t('已交阶段稿'), 'ok'] } as const;
interface Act { title: string; hint?: string; label: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> }

// 人员档案：一人一条，独立于账号。类别和状态以档案为准，账号的身份和启停跟着档案走。
export function People({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ people: Person[]; users: User[]; thesis?: Thesis[] }>(
    { people: ['person'], users: ['users'], ...(me.role === 'director' || can(me, 'people.manage') ? { thesis: ['thesis_overview'] } : {}) });
  const [act, setAct] = useState<Act | null>(null);
  const [show, setShow] = useState<'on' | 'left' | 'all'>('on');
  const [kind, setKind] = useState('');
  const [workMode, setWorkMode] = useState('');
  const [paper, setPaper] = useState('');
  if (!data) return <Loading error={error} />;
  const edit = can(me, 'people.manage');
  const all = data.people;
  const seesThesis = !!data.thesis;
  const thesis = new Map((data.thesis ?? []).map((x) => [x.user_id, x]));
  const thesisOf = (p: Person) => (p.user_id ? thesis.get(p.user_id) : undefined);
  const linked = new Set(all.filter((p) => p.user_id).map((p) => p.user_id));
  const pending = all.filter((p) => p.status === 'pending');
  const ignored = all.filter((p) => p.status === 'ignored');
  const orphans = data.users.filter((u) => u.active && !linked.has(u.id));           // 启用的账号，没有档案
  const free = all.filter((p) => !p.user_id && p.status !== 'pending' && p.status !== 'ignored');   // 还没有对应账号的档案
  const unlogged = free.filter((p) => p.status === 'active' || p.status === 'offroll');
  const on = all.filter((p) => p.status === 'active' || p.status === 'offroll');
  const rows = all.filter((p) => p.status !== 'pending' && p.status !== 'ignored')
    .filter((p) => (show === 'all' ? true : show === 'left' ? p.status === 'left' : p.status !== 'left'))
    .filter((p) => !kind || (kind === 'none' ? !p.kind : p.kind === kind))
    .filter((p) => !workMode || (workMode === 'none' ? !p.work_mode : p.work_mode === workMode))
    .filter((p) => !paper || thesisOf(p)?.status === paper)
    .sort((a, b) => (a.no ? 0 : 1) - (b.no ? 0 : 1) || (a.no ?? '').localeCompare(b.no ?? '', 'en', { numeric: true }) || a.name.localeCompare(b.name, 'zh'));

  const body = (id: string | null, v: Record<string, string>) => ({ id, no: v.no || null, name: v.name, kind: v.kind || null, status: v.status || 'active',
    joined: v.joined || null, left: v.left || null, edu: v.edu || null, school: v.school || null, direction: v.direction || null, mentor: v.mentor || null, note: v.note || null, work_mode: v.work_mode || null, approver: v.approver || null });
  const fields = (p?: Partial<Person>, status = 'active'): Field[] => [
    { name: 'name', label: t('姓名'), value: p?.name ?? '' },
    { name: 'no', label: t('编号（研究助理、研究实习生、硕士留空则自动顺延）'), value: p?.no ?? '', required: false },
    { name: 'kind', label: t('类别'), options: KINDS, value: p?.kind ?? '', required: false },
    { name: 'status', label: t('状态'), options: SETTABLE, value: p?.status && p.status !== 'pending' ? p.status : status },
    { name: 'joined', label: t('加入日期'), type: 'date', value: p?.joined_on ? day(p.joined_on) : '', required: false },
    { name: 'left', label: t('离开日期（登记为已离开时填，留空按当天）'), type: 'date', value: p?.left_on ? day(p.left_on) : '', required: false },
    { name: 'edu', label: t('学历'), value: p?.edu ?? '', required: false }, { name: 'school', label: t('学校'), value: p?.school ?? '', required: false },
    { name: 'direction', label: t('研究方向'), value: p?.direction ?? '', required: false }, { name: 'mentor', label: t('导师'), value: p?.mentor ?? '', required: false },
    { name: 'note', label: t('备注'), type: 'area', value: p?.note ?? '', required: false },
    { name: 'work_mode', label: t('工作方式'), options: WORK_MODES, value: p?.work_mode ?? '', required: false }];
  const LEAVE = t('改为已离开须经老师审批：选好审批老师后保存，老师批准后才登记为离开、停用账号，不批准的档案保持原样；离开日期不能在以后，以后离开的请在「人事 › 离职登记」登记。改回在岗或非编，账号恢复启用。');
  const teachers = all.filter((p) => p.kind === 'teacher' && p.user_id && (p.status === 'active' || p.status === 'offroll')).map((p): [string, string] => [p.user_id as string, p.name]);
  const add: Act = { title: t('登记人员'), label: t('保存'), hint: t('先建档案，本人可以还没有登录过中台。补录早已离开的人，状态直接选「已离开」，不经审批。'), fields: fields(), run: (v) => rpc('save_person_record', body(null, v)) };
  const editAct = (p: Person): Act => ({ title: t('修改档案：{name}', { name: p.name }), label: t('保存'), hint: LEAVE,
    fields: p.status === 'left' ? fields(p) : [...fields(p), { name: 'approver', label: t('审批老师（改为已离开时选）'), options: teachers, value: '', required: false }],
    run: (v) => rpc('save_person_record', body(p.id, v)) });
  const confirmAct = (p: Person): Act => ({ title: t('确认在岗：{name}', { name: p.name }), label: t('确认'),
    hint: t('此人已用飞书登录，但没有对应的人员档案，账号尚未启用。核实是本中心人员后补全档案并确认，账号即可使用。姓名取自飞书，可以改为本名。'),
    fields: fields(p), run: (v) => rpc('save_person_record', body(p.id, v)) });
  const mergeAct = (p: Person): Act => ({ title: t('并入已有档案：{name}', { name: p.name }), label: t('并入'),
    hint: t('此人已有档案（比如名单里登记过，但飞书上的名字不同）时，选出那条档案，这个账号就对到它上面，待确认的这一条删掉。'),
    fields: [{ name: 'person', label: t('已有档案（尚未对应账号的）'), options: free.map((x): [string, string] => [x.id, `${x.no ? x.no + ' ' : ''}${x.name}${x.kind ? t('（') + KIND[x.kind] + t('）') : ''}${x.status === 'left' ? t(' · 已离开') : ''}`]) }],
    run: (v) => rpc('link_person', { person: v.person, user: p.user_id }) });
  const ignoreAct = (p: Person): Act => ({ title: t('忽略：{name}', { name: p.name }), label: t('忽略'),
    hint: t('不是本中心人员、或不该开通账号的，可以忽略：账号保持停用，此人再登录也不会再提醒。忽略后列在本页「已忽略」里，可以恢复。'),
    fields: [{ name: 'note', label: t('理由（比如「不是本中心人员」「重复的飞书账号」）'), type: 'area', value: '' }],
    run: (v) => rpc('ignore_person', { person: p.id, note: v.note }) });
  const unignore = (p: Person) => { if (confirm(t('把 {name} 恢复为待确认？恢复后在「待处理」里确认在岗或并入。', { name: p.name }))) rpc('unignore_person', { person: p.id }).then(reload).catch((e) => alert(e?.message ?? String(e))); };
  const fillAct = (u: User): Act => ({ title: t('补档案：{name}', { name: u.name }), label: t('保存'),
    hint: t('这个账号在用，但没有人员档案。可以新建一条，也可以在下面选一条已有的档案对上（选了已有档案，其余各项不用填）。'),
    fields: [{ name: 'person', label: t('对到已有档案（可不选）'), options: free.map((x): [string, string] => [x.id, `${x.no ? x.no + ' ' : ''}${x.name}`]), required: false }, ...fields({ name: u.name, kind: u.kind ?? undefined })],
    run: async (v) => { const pid = v.person || (await rpc('save_person_record', body(null, v))) as string; await rpc('link_person', { person: pid, user: u.id }); } });
  // 长期不在岗标记（0645）：中心负责人设、撤；标着的不下达主线任务、逾期不下调身份、不排面谈
  const director = me.role === 'director';
  const AWAY = t('长期请假');
  const away = (p: Person, on: boolean) => { if (confirm(on ? t('将 {name} 标记为{0}？标记期间不下达主线任务，已有的主线任务逾期时不下调身份、不排面谈。', { name: p.name, 0: AWAY }) : t('撤销 {name} 的{0}标记？', { name: p.name, 0: AWAY })))
    rpc('set_person_away', { person: p.id, on }).then(reload).catch((e) => alert(e?.message ?? String(e))); };
  const btn = (a: Act, cls = 'sm') => <button className={cls} onClick={() => setAct(a)}>{a.label === t('保存') ? a.title.split(t('：'))[0] : a.label}</button>;

  return (
    <>
      <div className="top"><h2>{t('人员档案')}</h2>{edit && <div className="acts"><button onClick={() => setAct(add)}>{t('登记人员')}</button></div>}</div>
      <p className="lede">{t('每人一条档案，独立于账号：可以先登记、后登录。类别和状态以档案为准，账号上的身份跟着档案变；档案登记为已离开，账号随即停用。没有档案的人用飞书登录后不能直接进入，须在这里确认。')}</p>
      <p className="hint">{t('研究单元和课题的名单、试做、双选意向、研讨会组织者都挂在档案上：没登录过的在岗人员也可以被加进名单、设为组织者，本人登录后自动对上。档案登记为已离开时，名单里记为离开（不删），进行中的试做终止，未处理的意向撤回，组织者移除。')}</p>
      <SiteDrift scope="person" />
      <AldineManual kind="token" />
      <div className="tiles">
        <Tile k={t('在岗')} v={on.filter((p) => p.status === 'active').length} f={t('另有非编 {length} 人', { length: on.filter((p) => p.status === 'offroll').length })} />
        <Tile k={t('待人事确认')} v={pending.length} tone={pending.length ? 'warn' : undefined} f={t('已登录、没有档案')} />
        <Tile k={t('账号没有档案')} v={orphans.length} tone={orphans.length ? 'warn' : undefined} f={t('启用中的账号')} />
        <Tile k={t('尚未登录')} v={unlogged.length} f={t('在岗、还没有账号')} />
        <Tile k={t('已离开')} v={all.filter((p) => p.status === 'left').length} />
      </div>

      {(pending.length > 0 || orphans.length > 0) && (
        <section className="card">
          <h3>{t('待处理')} <span className="h3sub">{pending.length + orphans.length} {t('项')}</span></h3>
          <div className="scroll"><table>
            <thead><tr><th>{t('姓名')}</th><th>{t('情况')}</th><th /></tr></thead>
            <tbody>
              {pending.map((p) => (
                <tr key={p.id}><td><b>{p.name}</b></td><td><Badge tone="warn">{t('待确认')}</Badge><span className="sub2">{t('已用飞书登录，没有对应的档案，账号未启用')}</span></td>
                  <td className="r">{edit && <div className="acts">{btn(confirmAct(p))}{free.length > 0 && btn(mergeAct(p), 'sm ghost')}{btn(ignoreAct(p), 'sm ghost')}</div>}</td></tr>))}
              {orphans.map((u) => (
                <tr key={u.id}><td><b>{u.name}</b></td><td><Badge>{t('无档案')}</Badge><span className="sub2">{t('账号在用，尚未建档')}{u.kind ? t('；账号上登记的身份是{0}', { 0: PERSON[u.kind] ?? u.kind }) : ''}</span></td>
                  <td className="r">{edit && <div className="acts">{btn(fillAct(u))}</div>}</td></tr>))}
            </tbody>
          </table></div>
        </section>
      )}

      <section className="card">
        <h3>{t('全部档案')} <span className="h3sub">{rows.length} {t('人')}</span></h3>
        <div className="tabs" style={{ marginBottom: 12 }}>
          {([['on', t('在岗与非编')], ['left', t('已离开')], ['all', t('全部')]] as const).map(([k, tv]) => <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{tv}</button>)}
          <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ marginLeft: 12 }} aria-label={t('按类别筛选')}>
            <option value="">{t('全部类别')}</option>{KINDS.map(([k, tv]) => <option key={k} value={k}>{tv}</option>)}<option value="none">{t('未登记类别')}</option>
          </select>
          <select value={workMode} onChange={(e) => setWorkMode(e.target.value)} style={{ marginLeft: 12 }} aria-label={t('按工作方式筛选')}>
            <option value="">{t('全部工作方式')}</option>{WORK_MODES.map(([k, tv]) => <option key={k} value={k}>{tv}</option>)}<option value="none">{t('未填')}</option>
          </select>
          {seesThesis && <select value={paper} onChange={(e) => setPaper(e.target.value)} style={{ marginLeft: 12 }} aria-label={t('按毕业论文筛选')}>
            <option value="">{t('毕业论文：全部')}</option>{Object.entries(THESIS).map(([k, [tv]]) => <option key={k} value={k}>{tv}</option>)}
          </select>}
        </div>
        {rows.length === 0 ? <Empty>{t('没有符合条件的档案。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('编号')}</th><th>{t('姓名')}</th><th>{t('类别')}</th><th>{t('状态')}</th><th>{t('工作方式')}</th><th>{t('学历 · 学校')}</th><th>{t('研究方向')}</th><th>{t('研究单元 · 试做 · 组织')}</th>{seesThesis && <th>{t('毕业论文')}</th>}<th>{t('账号')}</th><th /></tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.id}>
                <td className="mono">{p.no ?? '—'}</td>
                <td><b><a href={personHref(p.id)}>{p.name}</a></b>{p.mentor && <div className="sub2" style={{ marginLeft: 0 }}>{t('导师')} {p.mentor}</div>}</td>
                <td>{p.kind ? KIND[p.kind] : <Badge tone="warn">{t('未登记')}</Badge>}</td>
                <td><Badge tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge>{p.status === 'left' && p.left_on && <div className="sub2" style={{ marginLeft: 0 }}>{day(p.left_on)} {t('离开')}</div>}
                  {p.status !== 'left' && p.joined_on && <div className="sub2" style={{ marginLeft: 0 }}>{day(p.joined_on)} {t('加入')}</div>}
                  {p.status !== 'left' && p.away_since && <div><Badge>{AWAY}</Badge><span className="sub2">{day(p.away_since)} {t('起')}</span></div>}
                  {director && p.status !== 'left' && (p.term_late ?? 0) > 0 && <div className="sub2" style={{ marginLeft: 0 }}>{t('本学期逾期 {0} 次', { 0: p.term_late })}</div>}</td>
                <td>{p.work_mode ? WORK_MODE[p.work_mode] : '—'}</td>
                <td className="wrap">{[p.edu, p.school].filter(Boolean).join(' · ') || '—'}</td>
                <td className="wrap">{p.direction ?? '—'}{p.note && <div className="sub2" style={{ marginLeft: 0 }}>{p.note}</div>}</td>
                <td className="wrap"><Involved p={p} /></td>
                {seesThesis && <td><ThesisCell x={thesisOf(p)} /></td>}
                <td>{p.user_id ? (p.account_active ? <Badge tone="ok">{t('已启用')}</Badge> : <Badge>{t('已停用')}</Badge>) : p.has_feishu ? <span className="sub2" style={{ marginLeft: 0 }}>{t('未登录，已记飞书身份')}</span> : <span className="sub2" style={{ marginLeft: 0 }}>{t('未登录')}</span>}</td>
                <td className="r"><div className="acts">{edit && btn(editAct(p), 'sm ghost')}
                  {director && p.user_id && (p.status === 'active' || p.status === 'offroll') && <button className="sm ghost" onClick={() => away(p, !p.away_since)}>{p.away_since ? t('撤销{0}', { 0: AWAY }) : AWAY}</button>}</div></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </section>
      {ignored.length > 0 && (
        <details className="card">
          <summary><h3 style={{ display: 'inline' }}>{t('已忽略')} <span className="h3sub">{ignored.length} {t('人')}</span></h3></summary>
          <p className="sub2" style={{ marginLeft: 0 }}>{t('用飞书登录过、经人事忽略的人，账号保持停用，再登录也不提醒。')}</p>
          <div className="scroll"><table>
            <thead><tr><th>{t('姓名')}</th><th>{t('理由')}</th><th>{t('忽略')}</th><th /></tr></thead>
            <tbody>{ignored.map((p) => (
              <tr key={p.id}><td><b>{p.name}</b></td><td className="wrap">{p.ignore_note ?? '—'}</td>
                <td>{p.ignored_by_name ?? '—'}{p.ignored_at && <div className="sub2" style={{ marginLeft: 0 }}>{day(p.ignored_at)}</div>}</td>
                <td className="r">{edit && <button className="sm ghost" onClick={() => unignore(p)}>{t('恢复')}</button>}</td></tr>))}</tbody>
          </table></div>
        </details>
      )}
      <ArrAdmin me={me} users={data.users} />
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </>
  );
}

// 毕业论文一列：状态点进对应研究单元；不是在读硕士、博士的空着
function ThesisCell({ x }: { x?: Thesis }) {
  if (!x) return <>—</>;
  const badge = <Badge tone={THESIS[x.status][1]}>{THESIS[x.status][0]}</Badge>;
  return <>{x.unit_id ? <a href={unitHref(x.unit_id)} title={x.unit_code ?? undefined}>{badge}</a> : badge}
    {x.last_snapshot_at && <div className="sub2" style={{ marginLeft: 0 }}>{day(x.last_snapshot_at)}</div>}</>;
}

// 此人所在的名单（课题直属或研究单元）、进行中的试做、组织的研讨会
function Involved({ p }: { p: Person }) {
  const units = p.units ?? [], trials = p.trials ?? [], orgs = p.organizes ?? [];
  if (!units.length && !trials.length && !orgs.length) return <>—</>;
  return <>
    {units.length > 0 && <div>{units.map((u, i) => <span key={u.id}>{i > 0 && t('、')}<a href={u.layer === 'paper' ? `#/unit/${u.id}` : topicHref(u.id)}>{u.code}</a></span>)}</div>}
    {trials.length > 0 && <div className="sub2" style={{ marginLeft: 0 }}>{trials.map((x) => t('{code} 试做至 {end}', { code: x.code, end: day(x.end_on) })).join(t('；'))}</div>}
    {orgs.length > 0 && <div className="sub2" style={{ marginLeft: 0 }}>{t('组织：{0}', { 0: orgs.map((o) => o.name).join(t('、')) })}</div>}
  </>;
}
