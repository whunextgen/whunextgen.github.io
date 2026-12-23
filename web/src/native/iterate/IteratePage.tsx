// 迭代（12-23 重做）：阶段稿、研讨会、质疑、讲座、出勤各一段，一行一项，点进去再办。
// 办的事和参数与原来相同；组队在质疑页办，这里不重复列按钮。
import { useEffect, useRef, useState } from 'react';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { useToolbar } from '@/app/Toolbar';
import { personLabel, rpc, useViews, type Me, type PeoplePick, type PersonPick, type Project, type ProjectMember, type ProjectTag } from '../../api';
import { can, day, today, type Field } from '../../ui';
import { routeHash, go } from '../../bridge';
import { onPost } from '../../lens';
import { t } from '../../i18n';
import { ATT, AXES, AttendSummary, EVENT_KIND, PITCH, ids, periodOf, type ApplyOpen, type AttendEvent, type Pitch, type Query, type Seminar, type SnapPdf, type Snapshot } from '../../iterate';
import { ApplyDialog, applyRoute } from '../../apply';
import { SnapshotDialog } from '../../aldine';
import { OpenMeeting, type Meeting } from '../../live';
import { DirectorGrant, LectureSeries, SessionList } from '../../schedule';
import { act as actName, word } from '../../terms-ui';
import { ActDialog, Loading } from '../kit';
import { FormSheet } from '../controls';
import { Group, GroupHead, GroupNone } from '../group';
import { DetailSheet, ListPage, NavRow, PageSegs, Primary, type SheetAct } from '../list';

type Seg = 'draft' | 'seminar' | 'query' | 'lecture' | 'attend';
interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
interface LectureAsk { id: string; held_on: string; title: string | null; can_record: boolean; questions: number }
interface LectureQuestion { id: string; event_id: string; user_name: string; body: string; can_remove: boolean }
// 散会时讨论自动结束，会后 7 天内组织者还可以补记（口径同库里 add_query）
const late = (x: Pitch) => x.can_run && x.status === 'closed' && !!x.closed_at && Date.now() - Date.parse(x.closed_at) < 7 * 864e5;
const end = (per: string) => new Date(Date.parse(`${per}T00:00:00Z`) + 13 * 864e5).toISOString().slice(0, 10);

export function NativeIterate({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ seminars: Seminar[]; snaps: Snapshot[]; pitches: Pitch[]; queries: Query[]; projects: Project[]; tags: ProjectTag[]; members: ProjectMember[]; people: PeoplePick[]; persons: PersonPick[]; events: AttendEvent[]; meetings: Meeting[]; cal: { calendar_id: string | null; can_set: boolean; vc_owner_id?: string | null; vc_owner_name?: string | null }[]; applyOpen: ApplyOpen[]; spdf: SnapPdf[]; asks: LectureAsk[]; lq: LectureQuestion[] }>({
    seminars: ['seminar'], snaps: ['snapshot'], pitches: ['snapshot_pitch'], queries: ['query'], projects: ['project'], tags: ['project_tag'], members: ['project_member'], people: ['people_pick'], persons: ['person_pick'], events: ['attend_event'], meetings: ['meeting'], cal: ['center_calendar'], applyOpen: ['apply_open'], spdf: ['snapshot_pdf'], asks: ['lecture_ask'], lq: ['lecture_question'] });
  const [act, setAct] = useState<Act | null>(null);
  // 提交、修改阶段稿：从 Aldine 选项目或贴链接（0293）
  const [snapFor, setSnapFor] = useState<{ u: Project; s?: Snapshot } | null>(null);
  // 提交报告申请一步办（0275）：#/iterate/apply/<研讨会>/<场次>
  const [apply, setApply] = useState(() => applyRoute(routeHash()));
  useEffect(() => { const on = () => { const r = applyRoute(routeHash()); if (r) setApply(r); }; addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  const [seg, setSeg] = useState<Seg | null>(null);
  const [tap, setTap] = useState<{ kind: 'unit' | 'pitch' | 'sem' | 'pick' | 'ask'; id: string } | null>(null);   // 点开的那一行
  const [allQ, setAllQ] = useState(false);
  const [deep, setDeep] = useState(() => routeHash() === '#/iterate/submit');
  const deepRun = useRef<() => void>(undefined);
  useEffect(() => { if (data && deep) { setDeep(false); deepRun.current?.(); } }, [data, deep]);
  // 已经在本页时再点「提交阶段稿」（hash 换成 #/iterate/submit）也要办
  useEffect(() => { const on = () => { if (routeHash() === '#/iterate/submit') setDeep(true); }; addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  const per0 = periodOf(today());
  const undone = (data?.projects ?? []).filter((p) => p.layer === 'paper' && p.active && p.unit_status === 'active' && (p.owner_id === me.id || p.member) && !data!.snaps.some((x) => x.project_id === p.id && x.period_start === per0)).length;
  useToolbar({ status: t('本期 {0} 至 {1}', { 0: per0.slice(5), 1: end(per0).slice(5) }), primary: undone > 0 ? <Primary onClick={() => deepRun.current?.()}>{t('交阶段稿')}</Primary> : undefined }, [per0, undone]);
  if (!data) return <Loading error={error} />;
  const per = periodOf(today());
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const units = data.projects.filter((p) => p.layer === 'paper' && p.active && !waiting.has(p.id));
  const myUnits = units.filter((p) => p.owner_id === me.id || p.member).sort((a, b) => a.code.localeCompare(b.code));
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
  // 从「我的待办」点「提交阶段稿」进来（#/iterate/submit）：只有一个研究单元本期还没交的，直接打开它的对话框；其余滚到本期阶段稿一节
  deepRun.current = () => {
    const todo = myUnits.filter((u) => !data.snaps.some((x) => x.project_id === u.id && x.period_start === per));
    if (todo.length === 1) setSnapFor({ u: todo[0] });
    else setTap({ kind: 'pick', id: '' });
    go('#/iterate', true);
  };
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

  // 本期的报告申请，加上用本期阶段稿提前申请下一期场次的（0276）
  const meetOf = (x: Pitch) => day(x.meet_period ?? x.period_start);
  const cur = data.pitches.filter((x) => meetOf(x) >= per || late(x));
  const canAttend = { lecture: can(me, 'people.manage') || me.role === 'director', seminar: organizer, council: can(me, 'budget.evaluate') || me.role === 'director' };

  const post = onPost(me), segs: [Seg, string][] = [];
  if (myUnits.length > 0 || !post) segs.push(['draft', t('阶段稿')]);
  segs.push(['seminar', t('研讨会')], ['query', t('质疑')], ['lecture', t('讲座')]);
  if (canAttend.lecture || canAttend.seminar || canAttend.council) segs.push(['attend', t('出勤')]);
  const at: Seg = seg ?? segs[0][0];
  const snapOf = (u: Project) => data.snaps.find((x) => x.project_id === u.id && x.period_start === per);
  const pitchesOf = (s?: Snapshot) => (s ? data.pitches.filter((x) => x.snapshot_id === s.id) : []);
  const openOf = (id: string) => open.filter((q) => q.project_id === id).length;
  const myQ = open.filter((q) => q.in_team || myUnits.some((u) => u.id === q.project_id)), wide = post || organizer;
  const rows = [...(wide || allQ ? open : myQ)].sort((a, b) => a.project_code.localeCompare(b.project_code) || a.recorded_at.localeCompare(b.recorded_at));
  const cal = data.cal[0];

  // ---------- 点一行打开的详情 ----------
  const close = () => setTap(null);
  const unitSheet = (u: Project) => {
    const s = snapOf(u), ps = pitchesOf(s), acts: SheetAct[] = [];
    if (s) acts.push({ label: actName('view', 'snapshot'), href: `#/snapshot/${s.id}` });
    if (s?.can_edit) acts.push({ label: word('pitch'), onClick: () => setAct(pitchAct(s)) });
    if (s?.can_edit && !ps.some((x) => x.status === 'closed')) acts.push({ label: actName('edit', 'snapshot'), onClick: () => setSnapFor({ u, s }) });
    if (s && canWithdraw(s)) acts.push({ label: actName('withdraw', 'snapshot'), onClick: () => setAct(withdrawAct(s, u.name)) });
    return <DetailSheet title={u.name} onClose={close} acts={acts} facts={[
      [t('本期'), s ? t('第 {seq} 次阶段稿', { seq: s.seq }) : t('未交')], [t('有改动的'), s?.authors.map((a) => a.name).join(t('、'))], [t('改了什么'), s?.note],
      [t('研讨会'), ps.map((x) => `${x.seminar_name} · ${PITCH[x.status][1]}`).join('\n')], [t('未回应的质疑'), openOf(u.id) || '']]} />;
  };
  const pitchSheet = (x: Pitch) => {
    const acts: SheetAct[] = [{ label: t('看阶段稿'), href: `#/snapshot/${x.snapshot_id}` }];
    const accept = (format: 'oral' | 'poster', name: string): SheetAct => ({ label: name, onClick: () => setAct({ title: `${name}：${x.project_name}`, label: t('接收'), fields: [], run: () => rpc('decide_pitch', { pitch: x.id, accept: true, note: null, format }) }) });
    if (x.can_run && x.status === 'pending') acts.push(accept('oral', t('接收为口头报告')), accept('poster', t('接收为海报')),
      { label: t('不接收'), onClick: () => setAct({ title: t('不接收：{project_name}', { project_name: x.project_name }), label: t('不接收'), hint: t('未接收的，当期不展示，可在下一期重新提交。'),
        fields: [{ name: 'note', label: t('说明（选填）'), required: false }], run: (v) => rpc('decide_pitch', { pitch: x.id, accept: false, note: v.note || null }) }) });
    if (x.can_run && x.status === 'accepted') {
      const prev = open.filter((q) => q.project_id === x.project_id && q.period_start < x.period_start);
      acts.push({ label: t('记入质疑'), onClick: () => setAct(queryAct(x)) });
      if (prev.length) acts.push({ label: t('再次提出'), onClick: () => setAct({ title: t('再次提出：{project_name}', { project_name: x.project_name }), label: t('下一步'), hint: t('选出被再次提出的那一条。'),
        fields: [{ name: 'q', label: t('原来那一条'), options: prev.map((q): [string, string] => [q.id, `${q.axis_label} · ${q.body.slice(0, 40)}`]) }],
        run: async (v) => { const p = open.find((q) => q.id === v.q); if (p) setTimeout(() => setAct(queryAct(x, p)), 0); } }) });
      acts.push({ label: word('closeAct'), onClick: () => setAct(closeAct(x)) });
      if (x.new_queries + x.again_queries === 0 && !x.card_round) acts.push({ label: t('撤回接收'), onClick: () => setAct(undoAct(x)) });
    }
    if (late(x)) acts.push({ label: t('补记质疑'), onClick: () => setAct(queryAct(x)) });
    if (x.can_run && x.status === 'declined') acts.push({ label: t('撤回不接收'), onClick: () => setAct(undoAct(x)) });
    const qs = data.queries.filter((q) => q.pitch_id === x.id);
    if ((x.can_run && x.status === 'accepted') || late(x)) for (const q of qs.filter((k) => k.can_remove && k.status !== 'again'))
      acts.push({ label: t('删除质疑：{0}', { 0: q.body.slice(0, 20) }), onClick: () => setAct({ title: t('删除这条质疑'), hint: q.body, label: t('删除'), danger: true, fields: [], run: () => rpc('remove_query', { query: q.id }) }) });
    return <DetailSheet title={x.project_name} onClose={close} acts={acts} facts={[[t('研讨会'), x.seminar_name], [t('状态'), PITCH[x.status][1]],
      [t('形式'), x.format && [x.format === 'oral' ? t('口头报告') : t('海报'), x.minutes && t('{minutes} 分钟', { minutes: x.minutes })].filter(Boolean).join(' · ')],
      [t('提前申请'), x.target_period && t('{0} 起一期那一场', { 0: day(x.target_period) })],
      [t('本次质疑'), qs.map((q) => `${q.axis_label}　${q.body}${q.raised_by_name ? ` · ${q.raised_by_name}` : ''}`).join('\n')], [t('已回应'), x.status === 'closed' && t('{n} 条', { n: x.resolved })]]} />;
  };
  const liveOf = (s: Seminar) => data.meetings.find((x) => x.open && x.kind === 'seminar' && x.seminar === s.code);
  const semSheet = (s: Seminar) => {
    const ao = data.applyOpen.find((x) => x.seminar === s.code), om = liveOf(s), acts: SheetAct[] = [];
    if (om) acts.push({ label: t('进入现场 · 签到'), href: `#/live/${om.id}` });
    if (ao) acts.push({ label: word('pitchSubmit'), href: ao.url });
    acts.push({ label: t('研讨会主页'), href: `#/seminar/${s.code}` });
    if (s.can_set) acts.push({ label: t('指定组织者'), onClick: () => setAct({ title: t('指定组织者：{name}', { name: s.name }), label: t('保存'), hint: t('每个研讨会至少两位组织者，由 Researcher、Rising Star 和 PI 担任（Director 不参与组织），一起接收报告申请、决定口头报告或海报、开会并记入质疑，记入各自的「亨」。从人员档案里选，还没登录过正则的也可以设（标「未登录」），本人登录后收到通知。'), fields: [{ name: 'users', label: t('组织者（至少两位）'), type: 'multi', options: organizerPick, value: (s.organizers ?? []).map((o) => o.person_id).join(',') }], run: (v) => rpc('set_seminar_organizers', { seminar: s.code, persons: ids(v.users) }) }) });
    if (s.mine) acts.push({ label: t('形式与目标'), onClick: () => setAct({ title: t('形式与目标：{name}', { name: s.name }), label: t('保存'), hint: t('口头报告和海报的讨论时长，以及每份希望收获的质疑条数。'),
      fields: [{ name: 'om', label: t('口头报告（分钟）'), type: 'number', value: String(s.oral_minutes ?? 10) }, { name: 'pm', label: t('海报（分钟）'), type: 'number', value: String(s.poster_minutes ?? 5) },
        { name: 'ot', label: t('口头报告的质疑目标（条）'), type: 'number', value: String(s.oral_target ?? 3) }, { name: 'pt', label: t('海报的质疑目标（条）'), type: 'number', value: String(s.poster_target ?? 1) }],
      run: async (v) => { await rpc('set_seminar_minutes', { seminar: s.code, oral: Math.round(Number(v.om)), poster: Math.round(Number(v.pm)) }); await rpc('set_seminar_targets', { seminar: s.code, oral: Math.round(Number(v.ot)), poster: Math.round(Number(v.pt)) }); } }) });
    return <DetailSheet title={s.name} onClose={close} acts={acts} facts={[[t('组织者'), s.organizer_name ?? t('尚未指定')], [t('下一场'), ao && `${ao.starts_at} · ${t('{cfp_until} 截止', { cfp_until: ao.cfp_until })}`]]} />;
  };
  const askSheet = (e: LectureAsk) => {
    const qs = data.lq.filter((q) => q.event_id === e.id), acts: SheetAct[] = [];
    if (e.can_record) acts.push({ label: t('记入提问'), onClick: () => setAct({ title: t('记入提问'), label: t('记入'), hint: t('讲座上谁问了什么，会后记一条，计入他这一期的平时要求。'),
      fields: [{ name: 'user', label: t('提问的人'), options: people }, { name: 'body', label: t('问了什么'), type: 'area' }], run: (v) => rpc('add_lecture_question', { event: e.id, user: v.user, body: v.body }) }) });
    for (const q of qs.filter((k) => k.can_remove)) acts.push({ label: t('删除提问：{0}', { 0: q.body.slice(0, 20) }), onClick: () => setAct({ title: t('删除这条提问'), hint: `${q.user_name} · ${q.body}`, label: t('删除'), danger: true, fields: [], run: () => rpc('remove_lecture_question', { id: q.id }) }) });
    return <DetailSheet title={e.title || t('周日讲座')} onClose={close} acts={acts} facts={[[t('日期'), day(e.held_on)], [t('提问'), qs.map((q) => `${q.user_name}　${q.body}`).join('\n') || t('还没有记入')]]} />;
  };
  // 一行一份报告，等接收的排前面
  const order: Record<Pitch['status'], number> = { pending: 0, accepted: 1, closed: 2, declined: 3 };
  const talks = [...cur].sort((a, b) => order[a.status] - order[b.status] || a.project_code.localeCompare(b.project_code));
  const toOpen = data.seminars.filter((s) => s.mine && !liveOf(s));
  const u1 = tap?.kind === 'unit' && myUnits.find((x) => x.id === tap.id), p1 = tap?.kind === 'pitch' && cur.find((x) => x.id === tap.id), s1 = tap?.kind === 'sem' && data.seminars.find((x) => x.code === tap.id), k1 = tap?.kind === 'ask' && data.asks.find((x) => x.id === tap.id);

  return (
    <ListPage>
      <PageSegs value={at} onChange={setSeg} options={segs} label={t('迭代的分段')} />

      {at === 'draft' && <>
        <GroupHead>{t('我的研究单元')}</GroupHead>
        <Group>{myUnits.length === 0 ? <NavRow title={t('加入或申请一个研究单元')} sub={t('阶段稿由研究单元交')} href="#/research" />
          : myUnits.map((u) => { const s = snapOf(u), n = openOf(u.id);
            return <NavRow key={u.id} strong title={u.name} sub={[u.code, u.owner_id === me.id && t('本人负责'), n > 0 && t('{n} 条质疑未回应', { n })].filter(Boolean).join(' · ')}
              value={s ? t('已交第 {seq} 次', { seq: s.seq }) : t('未交')} onClick={() => (s ? setTap({ kind: 'unit', id: u.id }) : setSnapFor({ u }))} />; })}</Group>
      </>}

      {at === 'seminar' && <>
        <GroupHead>{t('研讨会')}</GroupHead>
        <Group>{data.seminars.map((s) => <NavRow key={s.code} strong title={s.name} sub={t('组织者 {0}', { 0: s.organizer_name ?? t('尚未指定') })}
          value={liveOf(s) ? <span className="text-brand">{t('正在开')}</span> : t('{n} 份报告', { n: cur.filter((x) => x.seminar === s.code && x.status !== 'declined').length })} onClick={() => setTap({ kind: 'sem', id: s.code })} />)}</Group>
        <GroupHead>{t('本期报告')}</GroupHead>
        <Group>{talks.length === 0 ? <GroupNone>{t('本期还没有阶段稿提交给研讨会。')}</GroupNone>
          : talks.map((x) => <NavRow key={x.id} title={x.project_name} sub={`${x.seminar_name} · ${t('第 {seq} 次阶段稿', { seq: x.seq })}`} value={PITCH[x.status][1]} onClick={() => setTap({ kind: 'pitch', id: x.id })} />)}</Group>
        {toOpen.length > 0 && <div className="mt-4"><Legacy className="flex flex-wrap gap-2">{toOpen.map((s) => <OpenMeeting key={s.code} kind="seminar" seminar={s.code} label={t('开会：{name}', { name: s.name })} />)}</Legacy></div>}
      </>}

      {at === 'query' && <>
        <GroupHead right={wide ? t('{n} 条', { n: rows.length }) : <Button variant="ghost" size="xs" className="h-6 text-sub text-brand" onClick={() => setAllQ(!allQ)}>{allQ ? t('只看和我有关的') : t('看全中心')}</Button>}>{t('未回应的质疑')}</GroupHead>
        <Group>{rows.length === 0 ? <GroupNone>{t('没有未回应的质疑。')}</GroupNone>
          : rows.map((q) => <NavRow key={q.id} title={q.body} sub={[q.axis_label, q.project_name, q.again > 0 && t('再次提出 {again} 次', { again: q.again })].filter(Boolean).join(' · ')}
            value={q.team.map((m) => m.name).join(t('、')) || t('待组队')} href={`#/query/${q.id}`} />)}</Group>
      </>}

      {at === 'lecture' && <>
        <GroupHead>{t('讲座提问')}</GroupHead>
        <Group>{data.asks.length === 0 ? <GroupNone>{t('近 12 周没有开过讲座。')}</GroupNone>
          : [...data.asks].sort((a, b) => b.held_on.localeCompare(a.held_on)).slice(0, 6).map((e) => <NavRow key={e.id} title={e.title || t('周日讲座')} sub={day(e.held_on)} value={t('{n} 条提问', { n: e.questions })} onClick={() => setTap({ kind: 'ask', id: e.id })} />)}</Group>
        <div className="mt-6"><Legacy>
        <SessionList kind="lecture" canSchedule={canAttend.lecture} title={t('讲座')} />
        {(canAttend.lecture || cal?.can_set) && <section className="wb-sec">
          <LectureSeries canRun={canAttend.lecture} director={!!cal?.can_set} people={[...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh'))} vcOwner={{ id: cal?.vc_owner_id ?? null, name: cal?.vc_owner_name ?? null }} />
          {cal?.can_set && <DirectorGrant />}</section>}
        </Legacy></div>
      </>}

      {at === 'attend' && <>
        <GroupHead>{t('登记')}</GroupHead>
        <Group>{(['lecture', 'seminar', 'council'] as const).filter((k) => canAttend[k]).map((k) => <NavRow key={k} title={t('补登{0}出勤', { 0: ATT[k] })} onClick={() => setAct(attendAct(k))} />)}
          {cal?.can_set && <NavRow title={t('中心日历')} value={cal.calendar_id ? t('已设') : t('未设')} onClick={() => setAct({ title: t('中心日历'), label: t('保存'), hint: t('飞书会议都加到中心日历上，正则每 5 分钟同步一次；空着即不同步。'),
            fields: [{ name: 'id', label: t('日历编号（日历设置里的日历 ID，形如 …@group.calendar.feishu.cn）'), required: false, value: cal.calendar_id ?? '' }], run: (v) => rpc('set_center_calendar', { id: v.id || null }) })} />}</Group>
        <div className="mt-3"><Legacy className="flex flex-wrap gap-2">
          {canAttend.lecture && !data.meetings.some((x) => x.open && x.kind === 'lecture') && <OpenMeeting kind="lecture" label={t('开周日讲座签到')} />}
          {canAttend.council && !data.meetings.some((x) => x.open && x.kind === 'council') && <OpenMeeting kind="council" label={t('开联席会议签到')} />}</Legacy></div>
        <GroupHead>{t('最近的会')}</GroupHead>
        <Group>{data.events.length === 0 ? <GroupNone>{t('还没有登记过。')}</GroupNone>
          : [...data.events].sort((a, b) => b.held_on.localeCompare(a.held_on)).slice(0, 12).map((e) => <NavRow key={e.id} title={e.title || e.seminar_name || EVENT_KIND[e.kind] || t('会议')} sub={`${day(e.held_on)} · ${EVENT_KIND[e.kind] ?? t('会议')}`}
            value={t('签到 {n} 人', { n: e.present })} href={`#/live/${e.id}`} />)}</Group>
        {canAttend.lecture && <div className="mt-6"><Legacy><AttendSummary /></Legacy></div>}
      </>}

      {u1 && unitSheet(u1)}{p1 && pitchSheet(p1)}{s1 && semSheet(s1)}{k1 && askSheet(k1)}
      {tap?.kind === 'pick' && <FormSheet open onClose={close} title={t('给哪个研究单元交阶段稿？')}>
        <Group className="mt-1">{myUnits.filter((u) => !snapOf(u)).map((u) => <NavRow key={u.id} title={u.name} sub={u.code} onClick={() => { close(); setSnapFor({ u }); }} />)}</Group></FormSheet>}
      {act && <ActDialog key={act.title} title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
      {snapFor && <Legacy><SnapshotDialog unit={snapFor.u} cur={snapFor.s} uploaded={uploaded(snapFor.s)} history={data.snaps.filter((x) => x.project_id === snapFor.u.id)} roster={roster(snapFor.u)} me={me} period={per} onClose={() => setSnapFor(null)} onDone={reload} /></Legacy>}
      {apply && <Legacy><ApplyDialog seminar={apply.seminar} session={apply.session} me={me.id} period={per} onClose={(done) => { setApply(null); if (routeHash().startsWith('#/iterate/apply/')) go('#/iterate', true); if (done) reload(); }} /></Legacy>}
    </ListPage>
  );
}
