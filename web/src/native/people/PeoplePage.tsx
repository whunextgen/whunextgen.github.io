// 人员档案（12-23 重做）：一人一条，独立于账号。类别和状态以档案为准，账号的身份和启停跟着档案走。
// 分段（工具栏里，地址 ?f=）：在岗（含非编）、已离开、待处理、已忽略、担保。在岗、已离开是可排序的表，点一行进这个人的页（/people/<编号>）；待处理、已忽略在行内办。主操作是登记人员。
import { useEffect, useState, type ReactNode } from 'react';
import { useRoute } from '@/app/Shell';
import { Legacy } from '@/components/legacy';
import { rpc, useViews, type Me, type Person, type User } from '../../api';
import { AldineManual } from '../../aldineManual';
import { ArrAdmin } from '../../arr';
import { PERSON, can, day, type Field } from '../../ui';
import { t } from '../../i18n';
import { go as goTo } from '../../bridge';
import { topicHref } from '../../nav';
import { ActDialog, Loading } from '../kit';
import type { SheetAct } from '../list';
import { Blank, Btn, type Fact } from '../split';
import { DataTable } from '../table';
import { StackTables } from '../stack';
import { FinTabs, PrimaryBtn, useFinBar } from '../finance/kit';
import { ActBtns, ObjPage, UUID, Wide, pick } from '../hr/bits';

const KIND: Record<string, string> = { ...PERSON, external: t('外部人员') };
const KINDS = Object.entries(KIND);
const STATUS: Record<Person['status'], string> = { active: t('在岗'), offroll: t('非编'), left: t('已离开'), pending: t('待确认'), ignored: t('已忽略') };
const SETTABLE: [string, string][] = [['active', t('在岗')], ['offroll', t('非编')], ['left', t('已离开')]];
const WORK_MODES: [string, string][] = [['online', t('线上')], ['offline', t('线下')]];
const WORK_MODE: Record<string, string> = Object.fromEntries(WORK_MODES);
const AWAY = t('长期请假');
interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
type Seg = 'on' | 'left' | 'todo' | 'ignored' | 'arr';

// 分段在工具栏里；有几件待处理、有没有已忽略和担保，由里面读到后报上来
export function NativePeople({ me }: { me: Me }) {
  const [path, query = ''] = useRoute().split('?'), id = path.split('/')[2] ?? '', want = new URLSearchParams(query).get('f') as Seg | null;
  const [segs, setSegs] = useState<[Seg, string][]>([['on', t('在岗')], ['left', t('已离开')], ['todo', t('待处理')]]), [at, setAt] = useState<Seg | null>(null);
  const seg = UUID.test(id) ? at ?? 'on' : want && segs.some(([k]) => k === want) ? want : 'on';
  return <FinTabs tabs={segs} value={seg} onChange={(k) => goTo(k === 'on' ? '#/people' : `#/people?f=${k}`, true)} label={t('档案的分段')}>
    <PeopleBody me={me} seg={seg} id={UUID.test(id) ? id : ''} onSegs={(x) => setSegs((o) => (JSON.stringify(o) === JSON.stringify(x) ? o : x))} onAt={setAt} /></FinTabs>;
}

function PeopleBody({ me, seg: cur, id, onSegs, onAt }: { me: Me; seg: Seg; id: string; onSegs: (x: [Seg, string][]) => void; onAt: (x: Seg | null) => void }) {
  const { data, error, reload } = useViews<{ people: Person[]; users: User[]; sponsors: { user_id: string }[] }>({ people: ['person'], users: ['users'], sponsors: ['arr_sponsor'] });
  const [act, setAct] = useState<Act | null>(null);
  const [kind, setKind] = useState('');
  const [workMode, setWorkMode] = useState('');
  const [q, setQ] = useState('');
  const edit = can(me, 'people.manage'), director = me.role === 'director';
  const all = data?.people ?? [];
  const count = (st: Person['status']) => all.filter((p) => p.status === st).length;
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
  const add: Act = { title: t('登记人员'), label: t('保存'), hint: t('先建档案，本人可以还没有登录过中台。补录早已离开的人，状态直接选「已离开」，不经审批。'), fields: fields(), run: (v) => rpc('save_person_record', body(null, v)) };
  useFinBar({ status: data ? t('在岗 {0} · 非编 {1} · 已离开 {2}', { 0: count('active'), 1: count('offroll'), 2: count('left') }) : undefined,
    primary: edit && data ? <PrimaryBtn onClick={() => setAct(add)}>{t('登记人员')}</PrimaryBtn> : undefined }, [!!data, edit, count('active'), count('offroll'), count('left')]);
  const linked = new Set(all.filter((p) => p.user_id).map((p) => p.user_id)), one = all.find((p) => p.id === id);
  const waits = count('pending') + (data?.users ?? []).filter((u) => u.active && !linked.has(u.id)).length;
  useEffect(() => {
    if (data) onSegs([['on', t('在岗')], ['left', t('已离开')], ['todo', waits ? t('待处理 {0}', { 0: waits }) : t('待处理')],
      ...(count('ignored') ? [['ignored', t('已忽略')] as [Seg, string]] : []), ...(edit || data.sponsors.length ? [['arr', t('担保')] as [Seg, string]] : [])]);
    onAt(one ? (one.status === 'left' ? 'left' : one.status === 'pending' ? 'todo' : one.status === 'ignored' ? 'ignored' : 'on') : null);
  }, [data, waits, one?.status]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading error={error} />;

  const pending = all.filter((p) => p.status === 'pending'), ignored = all.filter((p) => p.status === 'ignored');
  const orphans = data.users.filter((u) => u.active && !linked.has(u.id));   // 启用的账号，没有档案
  const free = all.filter((p) => !p.user_id && p.status !== 'pending' && p.status !== 'ignored');   // 还没有对应账号的档案
  const teachers = all.filter((p) => p.kind === 'teacher' && p.user_id && (p.status === 'active' || p.status === 'offroll')).map((p): [string, string] => [p.user_id as string, p.name]);

  const editAct = (p: Person): Act => ({ title: t('修改档案：{name}', { name: p.name }), label: t('保存'),
    hint: t('改为已离开须经老师审批：选好审批老师后保存，老师批准后才登记为离开、停用账号，不批准的档案保持原样；离开日期不能在以后，以后离开的请在「人事 › 离职登记」登记。改回在岗或非编，账号恢复启用。'),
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
  const unignoreAct = (p: Person): Act => ({ title: t('恢复：{name}', { name: p.name }), label: t('恢复'), fields: [],
    hint: t('把 {name} 恢复为待确认？恢复后在「待处理」里确认在岗或并入。', { name: p.name }), run: () => rpc('unignore_person', { person: p.id }) });
  const fillAct = (u: User): Act => ({ title: t('补档案：{name}', { name: u.name }), label: t('保存'),
    hint: t('这个账号在用，但没有人员档案。可以新建一条，也可以在下面选一条已有的档案对上（选了已有档案，其余各项不用填）。'),
    fields: [{ name: 'person', label: t('对到已有档案（可不选）'), options: free.map((x): [string, string] => [x.id, `${x.no ? x.no + ' ' : ''}${x.name}`]), required: false }, ...fields({ name: u.name, kind: u.kind ?? undefined })],
    run: async (v) => { const pid = v.person || (await rpc('save_person_record', body(null, v))) as string; await rpc('link_person', { person: pid, user: u.id }); } });
  // 长期不在岗标记（0645）：中心负责人设、撤；标着的不下达主线任务、逾期不下调身份、不排面谈
  const awayAct = (p: Person, on: boolean): Act => ({ title: on ? AWAY : t('撤销{0}', { 0: AWAY }), label: t('确认'), fields: [],
    hint: on ? t('将 {name} 标记为{0}？标记期间不下达主线任务，已有的主线任务逾期时不下调身份、不排面谈。', { name: p.name, 0: AWAY }) : t('撤销 {name} 的{0}标记？', { name: p.name, 0: AWAY }),
    run: () => rpc('set_person_away', { person: p.id, on }) });

  const go = (label: string, a: Act): SheetAct => ({ label, onClick: () => setAct(a) });
  const account = (p: Person) => p.user_id ? (p.account_active ? t('已启用') : t('已停用')) : p.has_feishu ? t('未登录，已记飞书身份') : t('未登录');
  const pendActs = (p: Person): SheetAct[] => (edit ? [go(t('确认在岗'), confirmAct(p)), ...(free.length > 0 ? [go(t('并入已有档案'), mergeAct(p))] : []), go(t('忽略'), ignoreAct(p))] : []);
  const ignActs = (p: Person): SheetAct[] => (edit ? [go(t('恢复'), unignoreAct(p))] : []);
  const factsOf = (p: Person): Fact[] => [
    [t('编号'), p.no], [t('类别'), p.kind ? KIND[p.kind] : t('未登记')], [t('状态'), STATUS[p.status]], [t('加入'), p.joined_on ? day(p.joined_on) : null], [t('离开'), p.status === 'left' && p.left_on ? day(p.left_on) : null],
    [AWAY, p.status !== 'left' && p.away_since ? `${day(p.away_since)} ${t('起')}` : null], [t('本学期逾期'), director && p.status !== 'left' && (p.term_late ?? 0) > 0 ? t('{0} 次', { 0: p.term_late }) : null],
    [t('工作方式'), p.work_mode ? WORK_MODE[p.work_mode] : null], [t('学历 · 学校'), [p.edu, p.school].filter(Boolean).join(' · ')], [t('研究方向'), p.direction], [t('导师'), p.mentor], [t('备注'), p.note],
    [t('名单'), (p.units ?? []).length > 0 ? (p.units ?? []).map((u, i) => <span key={u.id}>{i > 0 && t('、')}<a className="text-brand" href={u.layer === 'paper' ? `#/unit/${u.id}` : topicHref(u.id)}>{u.code}</a></span>) : null],
    [t('试做'), (p.trials ?? []).map((x) => t('{code} 试做至 {end}', { code: x.code, end: day(x.end_on) })).join(t('；'))], [t('组织研讨会'), (p.organizes ?? []).map((o) => o.name).join(t('、'))], [t('账号'), account(p)]];
  const actsOf = (p: Person): SheetAct[] => (p.status === 'pending' ? pendActs(p) : p.status === 'ignored' ? ignActs(p) : [...(edit ? [go(t('修改档案'), editAct(p))] : []), ...(director && p.user_id && (p.status === 'active' || p.status === 'offroll') ? [go(p.away_since ? t('撤销{0}', { 0: AWAY }) : AWAY, awayAct(p, !p.away_since))] : [])]);

  const want = q.trim().toLowerCase();
  const rows = all.filter((p) => (cur === 'left' ? p.status === 'left' : p.status === 'active' || p.status === 'offroll'))
    .filter((p) => !kind || (kind === 'none' ? !p.kind : p.kind === kind))
    .filter((p) => !workMode || (workMode === 'none' ? !p.work_mode : p.work_mode === workMode))
    .filter((p) => !want || [p.name, p.no, p.school, p.direction, p.mentor].some((x) => x?.toLowerCase().includes(want)))
    .sort((a, b) => (a.no ? 0 : 1) - (b.no ? 0 : 1) || (a.no ?? '').localeCompare(b.no ?? '', 'en', { numeric: true }) || a.name.localeCompare(b.name, 'zh'));
  const dialog = act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />;
  const back = { label: t('档案'), href: cur === 'on' ? '#/people' : `#/people?f=${cur}` };
  if (one) return <><ObjPage title={one.name} sub={[one.no, one.kind ? KIND[one.kind] : t('未登记类别'), STATUS[one.status]].filter(Boolean).join(' · ')} facts={factsOf(one)} acts={actsOf(one)} back={back} />{dialog}</>;
  if (id) return <Blank action={<Btn href="#/people">{t('返回档案')}</Btn>}>{t('这份档案不存在或无权查看。')}</Blank>;
  const state = (p: Person) => (p.status === 'left' ? (p.left_on ? day(p.left_on) : t('已离开')) : p.away_since ? AWAY : p.status === 'offroll' ? STATUS.offroll : !p.user_id ? t('未登录') : !p.account_active ? t('账号已停用') : '');
  type Todo = { id: string; name: string; what: string; st: string; acts: SheetAct[] };
  const todos: Todo[] = [...pending.map((p) => ({ id: p.id, name: p.name, what: t('已用飞书登录，没有对应的档案，账号未启用'), st: t('待确认'), acts: pendActs(p) })),
    ...orphans.map((u) => ({ id: u.id, name: u.name, what: `${t('账号在用，尚未建档')}${u.kind ? t('；账号上登记的身份是{0}', { 0: PERSON[u.kind] ?? u.kind }) : ''}`, st: t('无档案'), acts: edit ? [go(t('补档案'), fillAct(u))] : [] }))];
  const gone: Todo[] = ignored.map((p) => ({ id: p.id, name: p.name, what: p.ignore_note ?? '—', st: `${p.ignored_by_name ?? ''} ${p.ignored_at ? day(p.ignored_at) : ''}`.trim(), acts: ignActs(p) }));
  const todoTable = (rows: Todo[], label: string, head: string) => <DataTable label={label} rows={rows} id={(x) => x.id} cols={[
    { key: 'name', label: t('姓名'), main: true, cell: (x) => x.name, sort: (x) => x.name }, { key: 'what', label: head, wrap: true, cell: (x) => x.what, sort: (x) => x.what }, { key: 'st', label: t('状态'), cell: (x) => x.st, sort: (x) => x.st },
    { key: 'do', label: '', right: true, cell: (x) => <span className="inline-flex gap-1.5"><ActBtns acts={x.acts} /></span> },
  ]} phoneRow={(x) => <div className="space-y-2 px-3.5 py-2.5"><span className="block text-body">{x.name}</span><span className="block text-small text-muted-foreground">{x.what} · {x.st}</span>{x.acts.length > 0 && <span className="flex flex-wrap gap-2"><ActBtns acts={x.acts} /></span>}</div>} />;
  const filtered = !!(q || kind || workMode);
  return (
    <Wide>
      <Legacy><AldineManual kind="token" /></Legacy>
      {(cur === 'on' || cur === 'left') && <>
        <div className="mb-3 grid grid-cols-2 gap-2 md:flex">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('姓名、编号、学校、方向')} aria-label={t('搜索人员')} className={`${pick} col-span-2 md:flex-1`} />
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('按类别筛选')} className={pick}><option value="">{t('全部类别')}</option>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="none">{t('未登记类别')}</option></select>
          <select value={workMode} onChange={(e) => setWorkMode(e.target.value)} aria-label={t('按工作方式筛选')} className={pick}><option value="">{t('全部工作方式')}</option>{WORK_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="none">{t('未填')}</option></select>
        </div>
        {rows.length === 0 ? <Blank action={filtered ? <Btn onClick={() => { setQ(''); setKind(''); setWorkMode(''); }}>{t('清掉筛选')}</Btn> : edit ? <Btn onClick={() => setAct(add)}>{t('登记人员')}</Btn> : undefined}>{t('没有符合条件的档案。')}</Blank>
          : <DataTable label={t('人员档案')} rows={rows} id={(p) => p.id} href={(p) => '#/people/' + p.id} cols={[
            { key: 'name', label: t('姓名'), main: true, cell: (p) => p.name, sort: (p) => p.name }, { key: 'no', label: t('编号'), cell: (p) => p.no ?? '—', sort: (p) => p.no }, { key: 'kind', label: t('类别'), cell: (p) => (p.kind ? KIND[p.kind] : t('未登记')), sort: (p) => p.kind },
            { key: 'school', label: t('学校'), wrap: true, wide: true, cell: (p) => p.school ?? '—', sort: (p) => p.school }, { key: 'dir', label: t('研究方向'), wrap: true, wide: true, cell: (p) => p.direction ?? '—', sort: (p) => p.direction },
            { key: 'join', label: t('加入'), cell: (p) => (p.joined_on ? day(p.joined_on) : '—'), sort: (p) => p.joined_on }, { key: 'st', label: cur === 'left' ? t('离开') : t('状态'), cell: (p) => state(p) || t('在岗'), sort: (p) => state(p) || t('在岗') },
          ]} phone={(p) => ({ title: p.name, sub: [p.no, p.kind ? KIND[p.kind] : t('未登记类别'), [p.school, p.direction].filter(Boolean).join(' · ')].filter(Boolean).join(' · '), value: state(p) })} />}
      </>}
      {cur === 'todo' && (todos.length === 0 ? <Blank action={<Btn href="#/people">{t('看在岗的人')}</Btn>}>{t('没有待处理的。')}</Blank> : todoTable(todos, t('待处理'), t('情况')))}
      {cur === 'ignored' && todoTable(gone, t('已忽略'), t('理由'))}
      {cur === 'arr' && <Legacy><StackTables><ArrAdmin me={me} users={data.users} /></StackTables></Legacy>}
      {dialog}
    </Wide>
  );
}
