// 迭代（12-23 铺开）：左边是我的研究单元、四个研讨会、质疑、讲座、出勤，右边是选中的那一项；看内容不弹层，填写和确认才弹。
// 地址：/iterate/u-<研究单元>、/s-<研讨会>、/p-<报告>、/query、/lecture、/a-<讲座>、/attend；/iterate/submit（交阶段稿）和 /iterate/apply/<研讨会>/<场次>（报告申请）照旧。
// 办的事和参数与原来相同；组队在质疑页办，这里不重复列按钮。
import { useEffect, useState } from 'react';
import { Legacy } from '@/components/legacy';
import { useIsMobile } from '@/hooks/use-mobile';
import { personLabel, rpc, useViews, type Me, type PeoplePick, type PersonPick, type Project, type ProjectMember, type ProjectTag } from '../../api';
import { can, day, today, type Field } from '../../ui';
import { go } from '../../bridge';
import { onPost } from '../../lens';
import { t } from '../../i18n';
import { unitHref } from '../../unitBasics';
import { ATT, AXES, AttendSummary, EVENT_KIND, PITCH, ids, periodOf, type ApplyOpen, type AttendEvent, type Pitch, type Query, type Seminar, type SnapPdf, type Snapshot } from '../../iterate';
import { ApplyDialog, applyRoute } from '../../apply';
import { SnapshotDialog } from '../../aldine';
import { type Meeting } from '../../live';
import { DirectorGrant, LectureSeries, SessionList } from '../../schedule';
import { act as actName, word } from '../../terms-ui';
import { Loading, Segmented, notify } from '../kit';
import { FormSheet } from '../controls';
import { Group } from '../group';
import { ActHost, NavRow } from '../list';
import { DataTable } from '../table';
import { Blank, Btn, Facts, MenuButton, PaneHead, SectionHead, type MenuAct } from '../split';
import { ActRow, DirPage, Main, Mini, type DirGroup } from '../dir';

interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
interface LectureAsk { id: string; held_on: string; title: string | null; can_record: boolean; questions: number }
interface LectureQuestion { id: string; event_id: string; user_name: string; body: string; can_remove: boolean }
// 散会时讨论自动结束，会后 7 天内组织者还可以补记（口径同库里 add_query）
const late = (x: Pitch) => x.can_run && x.status === 'closed' && !!x.closed_at && Date.now() - Date.parse(x.closed_at) < 7 * 864e5;
const end = (per: string) => new Date(Date.parse(`${per}T00:00:00Z`) + 13 * 864e5).toISOString().slice(0, 10);


export function NativeIterate({ me, route }: { me: Me; route: string }) {
  const { data, error, reload } = useViews<{ seminars: Seminar[]; snaps: Snapshot[]; pitches: Pitch[]; queries: Query[]; projects: Project[]; tags: ProjectTag[]; members: ProjectMember[]; people: PeoplePick[]; persons: PersonPick[]; events: AttendEvent[]; meetings: Meeting[]; cal: { calendar_id: string | null; can_set: boolean; vc_owner_id?: string | null; vc_owner_name?: string | null }[]; applyOpen: ApplyOpen[]; spdf: SnapPdf[]; asks: LectureAsk[]; lq: LectureQuestion[] }>({
    seminars: ['seminar'], snaps: ['snapshot'], pitches: ['snapshot_pitch'], queries: ['query'], projects: ['project'], tags: ['project_tag'], members: ['project_member'], people: ['people_pick'], persons: ['person_pick'], events: ['attend_event'], meetings: ['meeting'], cal: ['center_calendar'], applyOpen: ['apply_open'], spdf: ['snapshot_pdf'], asks: ['lecture_ask'], lq: ['lecture_question'] });
  const [act, setAct] = useState<Act | null>(null);
  // 提交、修改阶段稿：从 Aldine 选项目或贴链接（0293）
  const [snapFor, setSnapFor] = useState<{ u: Project; s?: Snapshot } | null>(null);
  const [pick, setPick] = useState(false);
  const [allQ, setAllQ] = useState(false);
  const mobile = useIsMobile(), path = route.split('?')[0], item = path.split('/')[2] ?? '';
  // 提交报告申请一步办（0275）：/iterate/apply/<研讨会>/<场次>
  const apply = item === 'apply' ? applyRoute(`#${path}`) : null;
  const per = periodOf(today());
  const waiting = new Set((data?.tags ?? []).filter((tv) => tv.proposed).map((tv) => tv.id));
  const units = (data?.projects ?? []).filter((p) => p.layer === 'paper' && p.active && !waiting.has(p.id));
  const myUnits = units.filter((p) => p.owner_id === me.id || p.member).sort((a, b) => a.code.localeCompare(b.code));
  const snapOf = (u: Project) => data?.snaps.find((x) => x.project_id === u.id && x.period_start === per && !x.title);
  const todo = myUnits.filter((u) => u.unit_status === 'active' && !snapOf(u));
  // 交阶段稿：只有一个研究单元本期还没交的，直接打开它的对话框；几个的先选
  const submit = (u?: Project) => { const x = u ?? (todo.length === 1 ? todo[0] : undefined); if (x) setSnapFor({ u: x }); else setPick(true); };
  // 从首页「交阶段稿」、群里的链接进来（/iterate/submit）：直接打开
  useEffect(() => { if (!data || item !== 'submit') return; submit(); go('#/iterate', true); }, [!!data, item]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading error={error} />;
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  // 组织者由 Researcher、Rising Star、PI 担任，Director 不参与组织（#76）
  // 组织者从人员档案里选：还没登录过正则的 Researcher 也可以设（标「未登录」），本人登录后即是组织者
  const organizerPick = [...data.persons].filter((p) => ['researcher', 'rising_star', 'pi'].includes(p.rank ?? '')).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, personLabel(p)]);
  const roster = (u: Project): [string, string][] => {
    const m = data.members.filter((x) => x.project_id === u.id && !x.left_on && x.user_id).map((x): [string, string] => [x.user_id!, x.user_name]);
    return u.owner_id && !m.some(([id]) => id === u.owner_id) ? [[u.owner_id, u.owner_name ?? t('负责人')], ...m] : m;
  };
  const semOpts = data.seminars.map((s): [string, string] => [s.code, `${s.name}${s.organizer_name ? t('（组织者 {organizer_name}）', { organizer_name: s.organizer_name }) : t('（尚未指定组织者）')}`]);
  const organizer = data.seminars.some((s) => s.mine);
  const open = data.queries.filter((x) => x.status === 'open');
  // 贴的链接不是飞书文档的，本期已上传过 PDF（0296）：修改时可以不再传
  const uploaded = (s?: Snapshot) => !!s && data.spdf.some((x) => x.snapshot_id === s.id && x.source === 'upload' && x.ready);

  const pitchAct = (s: Snapshot): Act => ({ title: t('{0}：第 {seq} 次{1}', { 0: word('pitch'), seq: s.seq, 1: word('snapshot') }), label: word('submit'),
    hint: t('四个研讨会都可以提交，同一期也可以交给不止一个，由所提交报告申请的组织者决定是否接收讨论。未接收的，可在下一期重新提交。'),
    fields: [{ name: 'seminars', label: t('研讨会'), type: 'multi', options: semOpts, value: '' }], run: (v) => rpc('pitch_snapshot', { snapshot: s.id, seminars: ids(v.seminars) }) });
  // 撤回阶段稿（#204）：本期的、还没被研讨会接收、也没人审阅过的；待定的报告申请一并撤回
  const withdrawAct = (s: Snapshot, name: string): Act => ({ title: t('{0}：{name} 第 {seq} 次', { 0: actName('withdraw', 'snapshot'), name, seq: s.seq }), label: word('withdraw'), danger: true,
    hint: t('撤回后本期就像没交过，可以重新{0}。已被研讨会接收、或已有人审阅的不能撤回，可以{1}；待定的{2}一并撤回，组织者会收到通知。', { 0: actName('submit', 'snapshot'), 1: actName('edit', 'snapshot'), 2: word('pitch') }),
    fields: [], run: () => rpc('withdraw_snapshot', { snapshot: s.id }) });
  const canWithdraw = (s: Snapshot) => s.can_edit && !data.pitches.some((x) => x.snapshot_id === s.id && (x.status === 'accepted' || x.status === 'closed'));
  const queryAct = (x: Pitch, parent?: Query): Act => ({ title: parent ? t('再次提出：{0}', { 0: parent.body.slice(0, 20) }) : t('记入质疑：{project_name}', { project_name: x.project_name }), label: t('记入'),
    hint: parent ? t('与会者再次提出了相同或类似的质疑，挂在原来那一条下面，这一条继续留着，本期不结算。') : t('与会者提出的问题和质疑逐条记入，每条指明针对理、据、体、用中的哪一问。选了提出的人，才计入他这一期的平时要求。'),
    fields: [...(parent ? [] : [{ name: 'axis', label: t('针对哪一问'), options: AXES.map(([k, n, d]): [string, string] => [k, t('{n}：{d}', { n, d })]) } as Field]),
      { name: 'body', label: t('质疑'), type: 'area', value: parent?.body ?? '' },
      { name: 'raised_by', label: t('提出的人（不在中台的与会者可不选）'), options: people, required: false }],
    run: (v) => rpc('add_query', { pitch: x.id, axis: parent ? null : v.axis, body: v.body, raised_by: v.raised_by || null, parent: parent?.id ?? null }) });
  const closeAct = (x: Pitch): Act => { const earlier = open.filter((q) => q.project_id === x.project_id && q.period_start < x.period_start);
    const again = new Set(data.queries.filter((q) => q.status === 'again' && q.pitch_id === x.id).map((q) => q.parent_id));
    const settle = earlier.filter((q) => !again.has(q.id) && q.team.some((m) => m.from <= x.period_start));
    return { title: t('{0}：{project_name} 第 {seq} 次阶段稿', { 0: word('closeAct'), project_name: x.project_name, seq: x.seq }), label: word('close'),
      hint: t('办结后不能再记入。此前提出的 {length} 条未回应质疑里，本次无人再提、且有可参与分配队员的 {0} 条即为已回应，每条 16 名义币由队员平分。{1}', { length: earlier.length, 0: settle.length, 1: earlier.length - settle.length > 0 ? t('其余 {0} 条继续留着。', { 0: earlier.length - settle.length }) : '' }),
      fields: [], run: () => rpc('close_pitch', { pitch: x.id }) }; };
  // 决定点错了可以撤回（#168）：改回报告申请待定再重新决定；已接收的只在还没开始讨论时可以撤回
  const undoAct = (x: Pitch): Act => ({ title: t('{0}：{project_name} 第 {seq} 次阶段稿', { 0: x.status === 'accepted' ? t('撤回接收') : t('撤回不接收'), project_name: x.project_name, seq: x.seq }), label: t('撤回'),
    hint: t('改回报告申请待定，再重新决定接收为口头报告、海报或不接收。只限本期；已接收的，记入过质疑、有人交了质疑或点过名后不能撤回。报告申请人会收到通知。'),
    fields: [], run: () => rpc('undo_pitch_decision', { pitch: x.id }) });
  const attendAct = (kind: AttendEvent['kind']): Act => ({ title: t('登记出勤：{0}', { 0: ATT[kind] }), label: t('登记'),
    hint: t('名单里勾选签到了的人。出勤只记签到，签到即得到场的名义币。'),
    fields: [...(kind === 'seminar' ? [{ name: 'seminar', label: t('研讨会'), options: data.seminars.filter((s) => s.mine).map((s): [string, string] => [s.code, s.name]) } as Field] : []),
      { name: 'on', label: t('日期'), type: 'date', value: today() }, { name: 'title', label: t('题目（选填）'), required: false },
      ...(kind === 'lecture' ? [{ name: 'speaker', label: t('讲者（选填）'), options: people, required: false, value: '' } as Field] : []),
      { name: 'present', label: t('签到了的人'), type: 'multi', options: people, value: '' }],
    run: (v) => rpc('record_attendance', { kind, seminar: v.seminar || null, on: v.on, title: v.title || null, present: ids(v.present), leave: null, absent: [], speaker: v.speaker || null }) });


  // ---------- 目录 ----------
  const href = (k: string) => `#/iterate/${k}`;
  // 本期的报告申请，加上用本期阶段稿提前申请下一期场次的（0276）
  const meetOf = (x: Pitch) => day(x.meet_period ?? x.period_start);
  const order: Record<Pitch['status'], number> = { pending: 0, accepted: 1, closed: 2, declined: 3 };
  const cur = data.pitches.filter((x) => meetOf(x) >= per || late(x)).sort((a, b) => order[a.status] - order[b.status] || a.project_code.localeCompare(b.project_code));
  const canAttend = { lecture: can(me, 'people.manage') || me.role === 'director', seminar: organizer }, cal = data.cal[0];
  const pitchesOf = (s?: Snapshot) => (s ? data.pitches.filter((x) => x.snapshot_id === s.id) : []);
  const openOf = (id: string) => open.filter((q) => q.project_id === id);
  const wide = onPost(me) || organizer, myQ = open.filter((q) => q.in_team || myUnits.some((u) => u.id === q.project_id));
  const liveOf = (s: Seminar) => data.meetings.find((x) => x.open && x.kind === 'seminar' && x.seminar === s.code);
  const groups: DirGroup[] = [
    { label: t('我的研究单元'), items: myUnits.map((u) => { const s = snapOf(u), n = openOf(u.id).length;
      return { key: `u-${u.id}`, label: u.name, sub: [s ? t('已交第 {seq} 次', { seq: s.seq }) : u.unit_status === 'active' ? t('本期未交') : null, n > 0 && t('{n} 条质疑未回应', { n })].filter(Boolean).join(' · '), href: href(`u-${u.id}`) }; }) },
    { label: t('研讨会'), items: data.seminars.map((s) => ({ key: `s-${s.code}`, label: s.name, href: href(`s-${s.code}`),
      sub: liveOf(s) ? <span className="text-brand">{t('正在开')}</span> : t('本期 {n} 份报告', { n: cur.filter((x) => x.seminar === s.code && x.status !== 'declined').length }) })) },
    { label: t('全中心'), items: [{ key: 'query', label: t('质疑'), value: open.length ? String(open.length) : undefined, href: href('query') }, { key: 'lecture', label: t('讲座'), href: href('lecture') },
      ...(canAttend.lecture || canAttend.seminar ? [{ key: 'attend', label: t('出勤'), href: href('attend') }] : [])] },
  ];
  const known = item === 'submit' || item === 'apply' ? '' : item;
  const pitch = known.startsWith('p-') ? data.pitches.find((x) => `p-${x.id}` === known) : undefined, ask = known.startsWith('a-') ? data.asks.find((x) => `a-${x.id}` === known) : undefined;
  const value = !known ? null : pitch ? `s-${pitch.seminar}` : ask ? 'lecture' : known;
  const on = value ?? (mobile ? null : groups.find((g) => g.items.length)!.items[0].key);
  const unit = myUnits.find((u) => `u-${u.id}` === on) ?? units.find((u) => `u-${u.id}` === on), sem = data.seminars.find((s) => `s-${s.code}` === on), ao = sem && data.applyOpen.find((x) => x.seminar === sem.code), om = sem && liveOf(sem);
  const startMeeting = (kind: 'lecture' | 'seminar', seminar?: string) => rpc('open_meeting', { kind, seminar: seminar ?? null, title: null }).then((id) => go(`#/live/${id}`), notify.err);
  const recordAsk = (e: LectureAsk): Act => ({ title: t('记入提问'), label: t('记入'), hint: t('讲座上谁问了什么，会后记一条，计入他这一期的平时要求。'),
    fields: [{ name: 'user', label: t('提问的人'), options: people }, { name: 'body', label: t('问了什么'), type: 'area' }], run: (v) => rpc('add_lecture_question', { event: e.id, user: v.user, body: v.body }) });
  const accept = (x: Pitch): Act => ({ title: t('接收：{project_name}', { project_name: x.project_name }), label: t('接收'), fields: [{ name: 'format', label: t('形式'), options: [['oral', t('口头报告')], ['poster', t('海报')]], value: 'oral' }],
    run: (v) => rpc('decide_pitch', { pitch: x.id, accept: true, note: null, format: v.format }) });

  // 这一页的主操作：研究单元是交阶段稿，报告是接收或记质疑，研讨会是进现场或提交报告申请
  const mine = !!unit && myUnits.includes(unit) && unit.unit_status === 'active';
  const primary = pitch ? (pitch.can_run && pitch.status === 'pending' ? <Main onClick={() => setAct(accept(pitch))}>{t('接收')}</Main> : pitch.can_run && (pitch.status === 'accepted' || late(pitch)) ? <Main onClick={() => setAct(queryAct(pitch))}>{late(pitch) ? t('补记质疑') : t('记入质疑')}</Main> : undefined)
    : ask ? (ask.can_record ? <Main onClick={() => setAct(recordAsk(ask))}>{t('记入提问')}</Main> : undefined)
    : unit ? (mine && !snapOf(unit) ? <Main onClick={() => submit(unit)}>{t('交阶段稿')}</Main> : undefined)
    : sem ? (om ? <Main onClick={() => go(`#/live/${om.id}`)}>{t('进入现场')}</Main> : ao ? <Main onClick={() => go(ao.url)}>{word('pitchSubmit')}</Main> : undefined)
    : on === null && todo.length > 0 ? <Main onClick={() => submit()}>{t('交阶段稿')}</Main>
    : on === 'attend' && canAttend.lecture && !data.meetings.some((x) => x.open && x.kind === 'lecture') ? <Main onClick={() => startMeeting('lecture')}>{t('开讲座签到')}</Main> : undefined;

  // ---------- 研究单元 ----------
  const unitPane = (u: Project) => {
    const s = snapOf(u), ps = pitchesOf(s), qs = openOf(u.id), before = data.snaps.filter((x) => x.project_id === u.id && x.id !== s?.id).sort((a, b) => b.seq - a.seq).slice(0, 5), menu: MenuAct[] = [];
    if (s?.can_edit && !ps.some((x) => x.status === 'closed')) menu.push({ label: actName('edit', 'snapshot'), onClick: () => setSnapFor({ u, s }) });
    if (s && canWithdraw(s)) menu.push({ label: actName('withdraw', 'snapshot'), onClick: () => setAct(withdrawAct(s, u.name)) });
    return <div>
      <PaneHead title={u.name} sub={u.code} actions={<>{s?.can_edit && <Btn onClick={() => setAct(pitchAct(s))}>{word('pitchSubmit')}</Btn>}{menu.length > 0 && <MenuButton label={t('改稿')} acts={menu} />}<Btn href={unitHref(u.id)}>{t('打开研究单元')}</Btn></>} />
      <SectionHead note={t('{0} 至 {1}', { 0: per.slice(5), 1: end(per).slice(5) })}>{t('本期阶段稿')}</SectionHead>
      {!s ? <Blank action={mine ? <Btn onClick={() => submit(u)}>{t('交阶段稿')}</Btn> : undefined}>{t('本期还没有交。')}</Blank> : <>
        <Group><NavRow strong title={t('第 {seq} 次阶段稿', { seq: s.seq })} sub={s.note ?? undefined} value={day(s.submitted_at)} href={`#/snapshot/${s.id}`} /></Group>
        <Facts className="mt-3" rows={[[t('有改动的'), s.authors.map((a) => a.name).join(t('、'))]]} /></>}
      {ps.length > 0 && <><SectionHead>{t('报告申请')}</SectionHead><Group>{ps.map((x) => <NavRow key={x.id} title={x.seminar_name} value={PITCH[x.status][1]} href={href(`p-${x.id}`)} />)}</Group></>}
      {qs.length > 0 && <><SectionHead note={t('{n} 条', { n: qs.length })}>{t('未回应的质疑')}</SectionHead><Group>{qs.map((q) => <NavRow key={q.id} title={q.body} sub={[q.axis_label, q.raised_by_name].filter(Boolean).join(' · ')} value={q.team.map((m) => m.name).join(t('、')) || t('待组队')} href={`#/query/${q.id}`} />)}</Group></>}
      {before.length > 0 && <><SectionHead actions={<Btn href={unitHref(u.id, 'history')}>{t('看全部')}</Btn>}>{t('以前的阶段稿')}</SectionHead><Group>{before.map((x) => <NavRow key={x.id} title={x.title || t('第 {seq} 次阶段稿', { seq: x.seq })} sub={x.note ?? undefined} value={day(x.submitted_at)} href={`#/snapshot/${x.id}`} />)}</Group></>}
    </div>;
  };

  // ---------- 研讨会、一份报告 ----------
  const semPane = (s: Seminar) => {
    const rows = cur.filter((x) => x.seminar === s.code), menu: MenuAct[] = [];
    if (s.mine) menu.push({ label: t('形式与目标'), onClick: () => setAct({ title: t('形式与目标：{name}', { name: s.name }), label: t('保存'), hint: t('口头报告和海报的讨论时长，以及每份希望收获的质疑条数。'),
      fields: [{ name: 'om', label: t('口头报告（分钟）'), type: 'number', value: String(s.oral_minutes ?? 10) }, { name: 'pm', label: t('海报（分钟）'), type: 'number', value: String(s.poster_minutes ?? 5) },
        { name: 'ot', label: t('口头报告的质疑目标（条）'), type: 'number', value: String(s.oral_target ?? 3) }, { name: 'pt', label: t('海报的质疑目标（条）'), type: 'number', value: String(s.poster_target ?? 1) }],
      run: async (v) => { await rpc('set_seminar_minutes', { seminar: s.code, oral: Math.round(Number(v.om)), poster: Math.round(Number(v.pm)) }); await rpc('set_seminar_targets', { seminar: s.code, oral: Math.round(Number(v.ot)), poster: Math.round(Number(v.pt)) }); } }) });
    if (s.can_set) menu.push({ label: t('指定组织者'), onClick: () => setAct({ title: t('指定组织者：{name}', { name: s.name }), label: t('保存'), hint: t('至少两位，由 Researcher、Rising Star 和 PI 担任。还没登录过正则的也可以设，本人登录后收到通知。'),
      fields: [{ name: 'users', label: t('组织者（至少两位）'), type: 'multi', options: organizerPick, value: (s.organizers ?? []).map((o) => o.person_id).join(',') }], run: (v) => rpc('set_seminar_organizers', { seminar: s.code, persons: ids(v.users) }) }) });
    return <div>
      <PaneHead title={s.name} sub={t('组织者 {0}', { 0: s.organizer_name ?? t('尚未指定') })} actions={<><Btn href={`#/seminar/${s.code}`}>{t('主页')}</Btn>{s.mine && !om && <Btn onClick={() => startMeeting('seminar', s.code)}>{t('开会')}</Btn>}{menu.length > 0 && <MenuButton label={t('设置')} acts={menu} />}</>} />
      {ao && <Facts rows={[[t('下一场'), ao.starts_at], [t('报告申请'), `${t('{cfp_until} 截止', { cfp_until: ao.cfp_until })}${ao.applied ? ` · ${t('已申请')}` : ''}`]]} />}
      <SectionHead>{t('本期报告')}</SectionHead>
      {rows.length === 0 ? <Blank action={ao ? <Btn href={ao.url}>{word('pitchSubmit')}</Btn> : <Btn href={`#/seminar/${s.code}`}>{t('看以前的场次')}</Btn>}>{t('本期还没有阶段稿提交给研讨会。')}</Blank>
        : <DataTable label={t('本期报告')} rows={rows} id={(x) => x.id} href={(x) => href(`p-${x.id}`)} cols={[
          { key: 'unit', label: t('研究单元'), main: true, cell: (x) => x.project_name, sort: (x) => x.project_name }, { key: 'seq', label: t('阶段稿'), cell: (x) => t('第 {seq} 次', { seq: x.seq }), sort: (x) => x.seq },
          { key: 'fmt', label: t('形式'), wide: true, cell: (x) => (x.format ? (x.format === 'oral' ? t('口头报告') : t('海报')) : '—'), sort: (x) => x.format }, { key: 'q', label: t('本次质疑'), right: true, wide: true, cell: (x) => x.new_queries + x.again_queries, sort: (x) => x.new_queries + x.again_queries },
          { key: 'st', label: t('状态'), cell: (x) => <span className="text-foreground">{PITCH[x.status][1]}</span>, sort: (x) => order[x.status] },
        ]} phone={(x) => ({ title: x.project_name, sub: t('第 {seq} 次阶段稿', { seq: x.seq }), value: PITCH[x.status][1] })} />}
    </div>;
  };
  const pitchPane = (x: Pitch) => {
    const qs = data.queries.filter((q) => q.pitch_id === x.id), prev = open.filter((q) => q.project_id === x.project_id && q.period_start < x.period_start), run = x.can_run && x.status === 'accepted', edits = run || late(x);
    const again: Act = { title: t('再次提出：{project_name}', { project_name: x.project_name }), label: t('下一步'), hint: t('选出被再次提出的那一条。'),
      fields: [{ name: 'q', label: t('原来那一条'), options: prev.map((q): [string, string] => [q.id, `${q.axis_label} · ${q.body.slice(0, 40)}`]) }],
      run: async (v) => { const p = open.find((q) => q.id === v.q); if (p) setTimeout(() => setAct(queryAct(x, p)), 0); } };
    const decline: Act = { title: t('不接收：{project_name}', { project_name: x.project_name }), label: t('不接收'), hint: t('未接收的，当期不展示，可在下一期重新提交。'), fields: [{ name: 'note', label: t('说明（选填）'), required: false }], run: (v) => rpc('decide_pitch', { pitch: x.id, accept: false, note: v.note || null }) };
    const undo = (run && x.new_queries + x.again_queries === 0 && !x.card_round) || (x.can_run && x.status === 'declined');
    return <div>
      <PaneHead title={x.project_name} sub={`${x.seminar_name} · ${PITCH[x.status][1]}`} back={{ label: x.seminar_name, href: href(`s-${x.seminar}`) }} actions={<>
        <Btn href={`#/snapshot/${x.snapshot_id}`}>{t('看阶段稿')}</Btn>
        {x.can_run && x.status === 'pending' && <Btn onClick={() => setAct(decline)}>{t('不接收')}</Btn>}
        {run && prev.length > 0 && <Btn onClick={() => setAct(again)}>{t('再次提出')}</Btn>}
        {run && <Btn onClick={() => setAct(closeAct(x))}>{word('closeAct')}</Btn>}
        {undo && <Btn onClick={() => setAct(undoAct(x))}>{x.status === 'accepted' ? t('撤回接收') : t('撤回不接收')}</Btn>}</>} />
      <Facts rows={[[t('阶段稿'), t('第 {seq} 次', { seq: x.seq })], [t('形式'), x.format && [x.format === 'oral' ? t('口头报告') : t('海报'), x.minutes && t('{minutes} 分钟', { minutes: x.minutes })].filter(Boolean).join(' · ')],
        [t('提前申请'), x.target_period && t('{0} 起一期那一场', { 0: day(x.target_period) })], [t('说明'), x.note], [t('已回应'), x.status === 'closed' && t('{n} 条', { n: x.resolved })]]} />
      {(qs.length > 0 || edits || x.status === 'closed') && <><SectionHead note={t('{n} 条', { n: qs.length })}>{t('本次质疑')}</SectionHead>
        {qs.length === 0 ? <Blank action={edits ? <Btn onClick={() => setAct(queryAct(x))}>{t('记入质疑')}</Btn> : undefined}>{t('没有记入质疑。')}</Blank>
          : <Group>{qs.map((q) => <ActRow key={q.id} title={<a className="hover:underline" href={`#/query/${q.id}`}>{q.body}</a>} sub={[q.axis_label, q.raised_by_name, q.status === 'again' && t('再次提出')].filter(Boolean).join(' · ')}>
            {edits && q.can_remove && q.status !== 'again' && <Mini onClick={() => setAct({ title: t('删除这条质疑'), hint: q.body, label: t('删除'), danger: true, fields: [], run: () => rpc('remove_query', { query: q.id }) })}>{t('删除')}</Mini>}</ActRow>)}</Group>}</>}
    </div>;
  };

  // ---------- 质疑、讲座、出勤 ----------
  const queryPane = () => { const rows = wide || allQ ? open : myQ; return <div>
    <PaneHead title={t('质疑')} sub={t('还没有回应的 {n} 条', { n: open.length })} />
    {!wide && <Segmented className="mb-3 max-md:w-full" value={allQ ? 'all' : 'mine'} onChange={(k) => setAllQ(k === 'all')} options={[['mine', t('和我有关')], ['all', t('全中心')]]} label={t('只看')} />}
    {rows.length === 0 ? <Blank action={!wide && !allQ && open.length > 0 ? <Btn onClick={() => setAllQ(true)}>{t('看全中心')}</Btn> : undefined}>{t('没有未回应的质疑。')}</Blank>
      : <DataTable label={t('未回应的质疑')} rows={rows} id={(q) => q.id} href={(q) => `#/query/${q.id}`} initial={['unit', 'asc']} cols={[
        { key: 'body', label: t('质疑'), main: true, cell: (q) => q.body, sort: (q) => q.body }, { key: 'axis', label: t('问'), cell: (q) => q.axis_label, sort: (q) => q.axis_label },
        { key: 'unit', label: t('研究单元'), wrap: true, cell: (q) => q.project_name, sort: (q) => q.project_code }, { key: 'again', label: t('再次提出'), right: true, wide: true, cell: (q) => q.again || '—', sort: (q) => q.again },
        { key: 'team', label: t('队员'), wrap: true, cell: (q) => q.team.map((m) => m.name).join(t('、')) || <span className="whitespace-nowrap">{t('待组队')}</span>, sort: (q) => q.team.length }, { key: 'at', label: t('日期'), right: true, wide: true, cell: (q) => day(q.recorded_at), sort: (q) => q.recorded_at },
      ]} phone={(q) => ({ title: q.body, sub: [q.axis_label, q.project_name, q.again > 0 && t('再次提出 {again} 次', { again: q.again })].filter(Boolean).join(' · '), value: q.team.map((m) => m.name).join(t('、')) || t('待组队') })} />}
  </div>; };
  const asks = [...data.asks].sort((a, b) => b.held_on.localeCompare(a.held_on));
  const lecturePane = () => <div>
    <PaneHead title={t('讲座')} />
    <Legacy><SessionList kind="lecture" canSchedule={canAttend.lecture} title={t('排期')} /></Legacy>
    <SectionHead note={t('近 12 周')}>{t('讲座提问')}</SectionHead>
    {asks.length === 0 ? <Blank>{t('近 12 周没有开过讲座。')}</Blank>
      : <Group>{asks.map((e) => <NavRow key={e.id} title={e.title || t('周日讲座')} sub={day(e.held_on)} value={t('{n} 条提问', { n: e.questions })} href={href(`a-${e.id}`)} />)}</Group>}
    {(canAttend.lecture || cal?.can_set) && <div className="mt-7"><Legacy><section className="wb-sec">
      <LectureSeries canRun={canAttend.lecture} director={!!cal?.can_set} people={[...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh'))} vcOwner={{ id: cal?.vc_owner_id ?? null, name: cal?.vc_owner_name ?? null }} />
      {cal?.can_set && <DirectorGrant />}</section></Legacy></div>}
  </div>;
  const askPane = (e: LectureAsk) => { const qs = data.lq.filter((q) => q.event_id === e.id); return <div>
    <PaneHead title={e.title || t('周日讲座')} sub={day(e.held_on)} back={{ label: t('讲座'), href: href('lecture') }} />
    {qs.length === 0 ? <Blank action={e.can_record ? <Btn onClick={() => setAct(recordAsk(e))}>{t('记入提问')}</Btn> : undefined}>{t('还没有记入提问。')}</Blank>
      : <Group>{qs.map((q) => <ActRow key={q.id} title={q.body} sub={q.user_name}>{q.can_remove && <Mini onClick={() => setAct({ title: t('删除这条提问'), hint: `${q.user_name} · ${q.body}`, label: t('删除'), danger: true, fields: [], run: () => rpc('remove_lecture_question', { id: q.id }) })}>{t('删除')}</Mini>}</ActRow>)}</Group>}
  </div>; };
  const attendPane = () => <div>
    <PaneHead title={t('出勤')} actions={<>{(['lecture', 'seminar'] as const).filter((k) => canAttend[k]).map((k) => <Btn key={k} onClick={() => setAct(attendAct(k))}>{k === 'lecture' ? t('补登讲座') : t('补登研讨会')}</Btn>)}
      {cal?.can_set && <Btn onClick={() => setAct({ title: t('中心日历'), label: t('保存'), hint: t('飞书会议都加到中心日历上，正则每 5 分钟同步一次；空着即不同步。'),
        fields: [{ name: 'id', label: t('日历编号（日历设置里的日历 ID，形如 …@group.calendar.feishu.cn）'), required: false, value: cal.calendar_id ?? '' }], run: (v) => rpc('set_center_calendar', { id: v.id || null }) })}>{cal.calendar_id ? t('中心日历') : t('设中心日历')}</Btn>}</>} />
    {data.events.length === 0 ? <Blank>{t('还没有登记过。')}</Blank> : <DataTable label={t('最近的会')} rows={[...data.events].sort((a, b) => b.held_on.localeCompare(a.held_on)).slice(0, 30)} id={(e) => e.id} href={(e) => `#/live/${e.id}`} initial={['on', 'desc']} cols={[
      { key: 'title', label: t('会'), main: true, cell: (e) => e.title || e.seminar_name || EVENT_KIND[e.kind] || t('会议'), sort: (e) => e.title || e.seminar_name }, { key: 'kind', label: t('类别'), cell: (e) => EVENT_KIND[e.kind] ?? t('会议'), sort: (e) => e.kind },
      { key: 'n', label: t('签到'), right: true, cell: (e) => t('{n} 人', { n: e.present }), sort: (e) => Number(e.present) }, { key: 'on', label: t('日期'), right: true, cell: (e) => day(e.held_on), sort: (e) => e.held_on },
    ]} phone={(e) => ({ title: e.title || e.seminar_name || EVENT_KIND[e.kind] || t('会议'), sub: `${day(e.held_on)} · ${EVENT_KIND[e.kind] ?? t('会议')}`, value: t('签到 {n} 人', { n: e.present }) })} />}
    {canAttend.lecture && <div className="mt-7"><Legacy><AttendSummary /></Legacy></div>}
  </div>;

  return <>
    <DirPage title={t('迭代')} home="#/iterate" groups={groups} value={value} at={known} status={t('本期 {0} 至 {1}', { 0: per.slice(5), 1: end(per).slice(5) })} primary={primary}
      deps={[known, on, todo.length, pitch?.status, !!om, ao?.url, !!unit && !!snapOf(unit), data]}>
      {() => (pitch ? pitchPane(pitch) : ask ? askPane(ask) : unit ? unitPane(unit) : sem ? semPane(sem) : on === 'query' ? queryPane() : on === 'lecture' ? lecturePane() : on === 'attend' && (canAttend.lecture || canAttend.seminar) ? attendPane()
        : <Blank action={<Btn href="#/iterate">{t('看迭代')}</Btn>}>{t('没有这一项，或无权查看。')}</Blank>)}
    </DirPage>
    {pick && <FormSheet open onClose={() => setPick(false)} title={todo.length ? t('给哪个研究单元交阶段稿？') : t('没有要交的阶段稿')}>
      <Group className="mt-1">{todo.length === 0 ? <NavRow title={myUnits.length ? t('本期都交过了') : t('加入或申请一个研究单元')} href={myUnits.length ? undefined : '#/research'} />
        : todo.map((u) => <NavRow key={u.id} title={u.name} sub={u.code} onClick={() => { setPick(false); setSnapFor({ u }); }} />)}</Group></FormSheet>}
    <ActHost key={act?.title} act={act} onClose={() => setAct(null)} onDone={reload} />
    {snapFor && <Legacy><SnapshotDialog unit={snapFor.u} cur={snapFor.s} uploaded={uploaded(snapFor.s)} history={data.snaps.filter((x) => x.project_id === snapFor.u.id)} roster={roster(snapFor.u)} me={me} period={per} onClose={() => setSnapFor(null)} onDone={reload} /></Legacy>}
    {apply && <Legacy><ApplyDialog seminar={apply.seminar} session={apply.session} me={me.id} period={per} onClose={(done) => { go(`#/iterate/s-${apply.seminar}`, true); if (done) reload(); }} /></Legacy>}
  </>;
}
