import { useEffect, useRef, useState } from 'react';
import { UPLOAD_PDF_HINT, feishuExportable, rpc, uploadSnapshotPdf, useViews, type Me, type PeoplePick, type Project, type ProjectMember, type ProjectTag } from './api';
import { ActionDialog, Badge, Empty, Loading, can, day, num, scrollToAnchor, today, type Field } from './ui';
import { OpenMeeting, type Meeting } from './live';
import { DirectorGrant, LectureSeries, SessionList } from './schedule';
import { GLOSSARY_LINK, act as actName, explain, word, wordLower } from './terms-ui';
import { ApplyDialog, applyRoute } from './apply';
import { t, tn } from './i18n';
export interface ApplyOpen { session_id: string; seminar: string; seminar_name: string; starts_at: string; cfp_until: string; applied: boolean; eligible: boolean; url: string }

// 阶段稿与质疑：《The Path of an Independent Researcher》草案第五十三版第五、六节。
// 研究单元每期交一次阶段稿，提交给主题研讨会；组织者接收、在会上记入质疑、结束讨论；
// 未回应的质疑全中心公开，负责人组队；下一期无人再提的即为已回应，发 16 名义币由队员平分。
export interface Seminar { code: string; name: string; seq: number; organizer_id: string | null; organizer_name: string | null; mine: boolean; can_set: boolean;
  organizers?: { id: string; name: string }[]; oral_minutes?: number; poster_minutes?: number; oral_target?: number; poster_target?: number; chat_id?: string | null; chat_name?: string | null; has_chat?: boolean; on_calendar?: boolean }
export interface Snapshot { id: string; project_id: string; project_code: string; project_name: string; owner_id: string | null; owner_name: string | null; period_start: string; seq: number;
  link: string; note: string | null; submitted_by_name: string | null; submitted_at: string; authors: { id: string; name: string }[]; can_edit: boolean; person_id?: string | null; person_name?: string | null; title?: string | null }
export interface Pitch { id: string; snapshot_id: string; project_id: string; project_code: string; project_name: string; seq: number; period_start: string; link: string;
  seminar: string; seminar_name: string; status: 'pending' | 'accepted' | 'declined' | 'closed'; note: string | null; decided_by_name: string | null; decided_at: string | null; closed_at: string | null;
  can_run: boolean; new_queries: number; again_queries: number; resolved: number; format?: 'oral' | 'poster' | null; minutes?: number | null;
  card_round?: boolean; pending_drafts?: number; card_authors?: number;
  target_period?: string | null; meet_period?: string }   // 提前申请（0276）：按本场那一期算
export interface Query { id: string; project_id: string; project_code: string; project_name: string; owner_id: string | null; owner_name: string | null; pitch_id: string; seminar: string; seminar_name: string;
  snapshot_seq: number; period_start: string; axis: Axis; axis_label: string; body: string; raised_by_name: string | null; parent_id: string | null; status: 'open' | 'resolved' | 'again';
  resolved_period: string | null; recorded_at: string; again: number; team: { id: string; name: string; from: string }[]; in_team: boolean; can_team: boolean; can_remove: boolean }
export interface AttendEvent { id: string; kind: 'lecture' | 'seminar' | 'council'; seminar: string | null; seminar_name: string | null; held_on: string; title: string | null; recorded_by_name: string | null;
  present: number; leave: number; absent: number; my_status: string | null }
type Axis = 'li' | 'ju' | 'ti' | 'yong';
interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>, files?: Record<string, File | undefined>) => Promise<unknown> }
export interface SnapPdf { snapshot_id: string; status: string; error: string | null; perm_denied: boolean; ready: boolean; source?: 'export' | 'upload' }

export const AXES: [Axis, string, string][] = [['li', t('理'), t('为什么读者要关注这个问题')], ['ju', t('据'), t('为什么别人没有解决')], ['ti', t('体'), t('为什么你能解决')], ['yong', t('用'), t('为什么别人要关注你的解决和发现')]];
const PITCH: Record<Pitch['status'], [string, string]> = { pending: ['warn', t('报告申请待定')], accepted: ['ok', t('已接收')], declined: ['', t('未接收')], closed: ['', t('讨论结束')] };
const ATT: Record<AttendEvent['kind'], string> = { lecture: t('周日讲座'), seminar: t('主题研讨会'), council: t('联席会议') };
// 出勤表里显示用：还有训练课程和自建会议（#77）
const EVENT_KIND: Record<string, string> = { ...ATT, training: t('训练课程'), other: t('自建会议') };
// 两周一期，自 2026-11-23 起
const periodOf = (d: string) => { const b = Date.parse('2026-11-23T00:00:00Z'), x = Date.parse(`${day(d)}T00:00:00Z`); return new Date(b + Math.floor((x - b) / 864e5 / 14) * 14 * 864e5).toISOString().slice(0, 10); };
const ids = (v: string) => v.split(',').filter(Boolean);
const axisOf = (a: Axis) => AXES.find(([k]) => k === a)!;

export function IteratePage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ seminars: Seminar[]; snaps: Snapshot[]; pitches: Pitch[]; queries: Query[]; projects: Project[]; tags: ProjectTag[]; members: ProjectMember[]; people: PeoplePick[]; events: AttendEvent[]; meetings: Meeting[]; cal: { calendar_id: string | null; can_set: boolean; vc_owner_id?: string | null; vc_owner_name?: string | null }[]; applyOpen: ApplyOpen[]; spdf: SnapPdf[] }>({
    seminars: ['seminar'], snaps: ['snapshot'], pitches: ['snapshot_pitch'], queries: ['query'], projects: ['project'], tags: ['project_tag'], members: ['project_member'], people: ['people_pick'], events: ['attend_event'], meetings: ['meeting'], cal: ['center_calendar'], applyOpen: ['apply_open'], spdf: ['snapshot_pdf'] });
  const [act, setAct] = useState<Act | null>(null);
  // 提交报告申请一步办（0275）：#/iterate/apply/<研讨会>/<场次>
  const [apply, setApply] = useState(() => applyRoute(location.hash));
  useEffect(() => { const on = () => { const r = applyRoute(location.hash); if (r) setApply(r); }; addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  const [axis, setAxis] = useState('');
  const [unit, setUnit] = useState('');
  const [deep, setDeep] = useState(() => location.hash === '#/iterate/submit');
  const deepRun = useRef<() => void>(undefined);
  useEffect(() => { if (data && deep) { setDeep(false); deepRun.current?.(); } }, [data, deep]);
  // 已经在本页时再点「提交阶段稿」（hash 换成 #/iterate/submit）也要办
  useEffect(() => { const on = () => { if (location.hash === '#/iterate/submit') setDeep(true); }; addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  if (!data) return <Loading error={error} />;
  const per = periodOf(today());
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const units = data.projects.filter((p) => p.layer === 'paper' && p.active && !waiting.has(p.id));
  const myUnits = units.filter((p) => p.owner_id === me.id || p.member).sort((a, b) => a.code.localeCompare(b.code));
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  // 组织者由 Researcher、Rising Star、PI 担任，Director 不参与组织（#76）
  const organizerPick = [...data.people].filter((p) => ['researcher', 'rising_star', 'pi'].includes(p.rank ?? '')).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const roster = (u: Project): [string, string][] => {
    const m = data.members.filter((x) => x.project_id === u.id && !x.left_on).map((x): [string, string] => [x.user_id, x.user_name]);
    return u.owner_id && !m.some(([id]) => id === u.owner_id) ? [[u.owner_id, u.owner_name ?? t('负责人')], ...m] : m;
  };
  const semOpts = data.seminars.map((s): [string, string] => [s.code, `${s.name}${s.organizer_name ? t('（组织者 {organizer_name}）', { organizer_name: s.organizer_name }) : t('（尚未指定组织者）')}`]);
  const organizer = data.seminars.some((s) => s.mine);
  const open = data.queries.filter((x) => x.status === 'open');

  // 稿件不是飞书文档的（例如 Overleaf）：上传本期的 PDF，正则存档、会上翻页用（0293）。本期已上传过的可以不再传，再传即替换
  const hasUpload = (s?: Snapshot) => !!s && data.spdf.some((x) => x.snapshot_id === s.id && x.source === 'upload' && x.ready);
  const pdfField = (s?: Snapshot): Field => ({ name: 'pdf', label: hasUpload(s) ? t('本期的 PDF（已上传过，可重新上传替换）') : t('本期的 PDF'), type: 'file', accept: '.pdf,application/pdf',
    required: !hasUpload(s), when: (v) => !!v.link?.trim() && !feishuExportable(v.link), help: UPLOAD_PDF_HINT });
  const pdfOf = async (project: string, title: string | null, v: Record<string, string>, files: Record<string, File | undefined> = {}, s?: Snapshot) => {
    if (feishuExportable(v.link)) return null;
    if (files.pdf) return uploadSnapshotPdf(project, title, files.pdf);
    if (hasUpload(s)) return null;
    throw new Error(UPLOAD_PDF_HINT);
  };
  const snapAct = (u: Project, s?: Snapshot): Act => ({ title: t('{0}：{name}', { 0: actName(s ? 'edit' : 'submit', 'snapshot'), name: u.name }), label: s ? word('edit') : word('submit'),
    hint: t('{0}。整篇都在，理、据、体、用四问都有回答。填写可以打开的链接，并勾选本期在稿件里有改动的成员（日常任务按此判定）。{1}不打分。', { 0: explain('snapshot'), 1: word('snapshot') }) + t('稿件不是飞书文档的（例如 Overleaf），另上传本期的 PDF。'),
    fields: [{ name: 'link', label: t('{0}的链接', { 0: word('draft') }), value: s?.link ?? '' }, pdfField(s), { name: 'note', label: t('本期改了什么（选填）'), type: 'area', required: false, value: s?.note ?? '' },
      { name: 'authors', label: t('本期有改动的成员'), type: 'multi', options: roster(u), value: (s?.authors.map((a) => a.id) ?? [me.id]).join(',') }, { name: 'shared', label: t('已把这份文档的分享设为「组织内获得链接的人可阅读」（否则别人打不开，没法读稿提质疑）'), type: 'check', value: 'false' }],
    run: async (v, files) => { if (v.shared !== 'true') throw new Error(t('请先在飞书里把稿件文档的分享设为「组织内获得链接的人可阅读」，再勾选确认'));
      const pdf = await pdfOf(u.id, null, v, files, s);
      return rpc('save_snapshot', { project: u.id, link: v.link, note: v.note || null, authors: ids(v.authors), pdf }); } });
  const pitchAct = (s: Snapshot): Act => ({ title: t('{0}：第 {seq} 次{1}', { 0: word('pitch'), seq: s.seq, 1: word('snapshot') }), label: word('submit'),
    hint: t('四个研讨会都可以提交，同一期也可以交给不止一个，由所提交报告申请的组织者决定是否接收讨论。未接收的，可在下一期重新提交。'),
    fields: [{ name: 'seminars', label: t('研讨会'), type: 'multi', options: semOpts, value: '' }], run: (v) => rpc('pitch_snapshot', { snapshot: s.id, seminars: ids(v.seminars) }) });
  // 撤回阶段稿（#204）：本期的、还没被研讨会接收、也没人审阅过的；待定的报告申请一并撤回
  const withdrawAct = (s: Snapshot, name: string): Act => ({ title: t('{0}：{name} 第 {seq} 次', { 0: actName('withdraw', 'snapshot'), name, seq: s.seq }), label: word('withdraw'), danger: true,
    hint: t('撤回后本期就像没交过，可以重新{0}。已被研讨会接收、或已有人审阅的不能撤回，可以{1}；待定的{2}一并撤回，组织者会收到通知。', { 0: actName('submit', 'snapshot'), 1: actName('edit', 'snapshot'), 2: word('pitch') }),
    fields: [], run: () => rpc('withdraw_snapshot', { snapshot: s.id }) });
  const canWithdraw = (s: Snapshot) => s.can_edit && !data.pitches.some((x) => x.snapshot_id === s.id && (x.status === 'accepted' || x.status === 'closed'));
  const topics = data.projects.filter((p) => p.layer !== 'paper' && p.kind !== 'public' && p.active && !waiting.has(p.id)).sort((a, b) => a.code.localeCompare(b.code));
  const personalAct = (x?: Snapshot): Act => { const curP = data.snaps.filter((y) => y.person_id === me.id && y.period_start === per);
    return { title: x ? t('{0}：「{title}」', { 0: actName('edit', 'snapshot'), title: x.title }) : t('{0}（本人{1}）', { 0: actName('submit', 'snapshot'), 1: word('draft') }), label: x ? word('edit') : word('submit'),
      hint: t('本期每个课题之下一份，再交即{0}{1}。回应这份稿件上的{2}同样记{3}。', { 0: word('edit'), 1: curP.length ? t('；本期已交 {0}', { 0: curP.map((y) => t('「{title}」', { title: y.title })).join('') }) : '', 2: word('query'), 3: word('nominal') }),
      fields: [{ name: 'topic', label: t('挂在哪个课题之下'), options: topics.map((p): [string, string] => [p.id, `${p.code} ${p.name}`]), value: x?.project_id ?? '' }, { name: 'title', label: t('哪一项成果（如开题稿、综述、方案报告、立场论文）'), value: x?.title ?? '' },
        { name: 'link', label: t('{0}的链接', { 0: word('draft') }), value: x?.link ?? '' }, pdfField(x), { name: 'note', label: t('本期改了什么（选填）'), type: 'area', required: false, value: x?.note ?? '' }, { name: 'shared', label: t('已把这份文档的分享设为「组织内获得链接的人可阅读」（否则别人打不开，没法读稿提质疑）'), type: 'check', value: 'false' }],
      run: async (v, files) => { if (v.shared !== 'true') throw new Error(t('请先在飞书里把稿件文档的分享设为「组织内获得链接的人可阅读」，再勾选确认'));
        const pdf = await pdfOf(v.topic, v.title, v, files, x && x.project_id === v.topic ? x : undefined);
        return rpc('save_personal_snapshot', { topic: v.topic, title: v.title, link: v.link, note: v.note || null, pdf }); } }; };
  // 从「我的待办」点「提交阶段稿」进来（#/iterate/submit）：只有一个研究单元本期还没交的，直接打开它的对话框；没有研究单元的，打开本人稿件的；其余滚到本期阶段稿一节
  deepRun.current = () => {
    const todo = myUnits.filter((u) => !data.snaps.some((x) => x.project_id === u.id && x.period_start === per));
    if (todo.length === 1) setAct(snapAct(todo[0]));
    else if (myUnits.length === 0) setAct(personalAct());
    else scrollToAnchor('snap-units');
    history.replaceState(null, '', '#/iterate');
  };
  const queryAct = (x: Pitch, parent?: Query): Act => ({ title: parent ? t('再次提出：{0}', { 0: parent.body.slice(0, 20) }) : t('记入质疑：{project_name}', { project_name: x.project_name }), label: t('记入'),
    hint: parent ? t('与会者再次提出了相同或类似的质疑，挂在原来那一条下面，这一条继续留着，本期不结算。') : t('与会者当场提出的问题和质疑逐条记入，每条指明针对理、据、体、用中的哪一问。'),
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
  const teamAct = (q: Query): Act => ({ title: t('组队：{axis_label} · {0}', { axis_label: q.axis_label, 0: q.body.slice(0, 24) }), label: t('加入队伍'),
    hint: t('本研究单元的人和其他研究单元的人都可以入队，由负责人加人。新入队的自下一期起参与分配，入队当期的名义币仍由原有成员平分。'),
    fields: [{ name: 'user', label: t('成员'), options: people.filter(([id]) => !q.team.some((m) => m.id === id)) }], run: (v) => rpc('add_query_member', { query: q.id, user: v.user }) });
  const attendAct = (kind: AttendEvent['kind']): Act => ({ title: t('登记出勤：{0}', { 0: ATT[kind] }), label: t('登记'),
    hint: t('名单里勾选签到了的人。出勤只记签到，签到即得到场的名义币。'),
    fields: [...(kind === 'seminar' ? [{ name: 'seminar', label: t('研讨会'), options: data.seminars.filter((s) => s.mine).map((s): [string, string] => [s.code, s.name]) } as Field] : []),
      { name: 'on', label: t('日期'), type: 'date', value: today() }, { name: 'title', label: t('题目（选填）'), required: false },
      { name: 'present', label: t('签到了的人'), type: 'multi', options: people, value: '' }],
    run: (v) => rpc('record_attendance', { kind, seminar: v.seminar || null, on: v.on, title: v.title || null, present: ids(v.present), leave: null, absent: [] }) });

  // 本期的报告申请，加上用本期阶段稿提前申请下一期场次的（0276）
  const meetOf = (x: Pitch) => day(x.meet_period ?? x.period_start);
  const cur = data.pitches.filter((x) => meetOf(x) >= per);
  const rows = open.filter((q) => (!axis || q.axis === axis) && (!unit || q.project_id === unit)).sort((a, b) => a.project_code.localeCompare(b.project_code) || a.recorded_at.localeCompare(b.recorded_at));
  const againOf = (id: string) => data.queries.filter((q) => q.parent_id === id);
  const unitsWithOpen = [...new Set(open.map((q) => q.project_id))].map((id) => open.find((q) => q.project_id === id)!).sort((a, b) => a.project_code.localeCompare(b.project_code));
  const canAttend = { lecture: can(me, 'people.manage') || me.role === 'director', seminar: organizer, council: can(me, 'budget.evaluate') || me.role === 'director' };

  // 本期待办清单（#209）：每次征集阶段稿、质疑时把这一期要做的事逐条列出，
  // 免得只交一份新版 paper 就以为完成了。清单全部由现有视图推导，不新增迁移。
  type Todo = { key: string; done: boolean; text: string; sub?: string; go?: () => void; label?: string };
  const todos: Todo[] = [];
  for (const u of myUnits) {
    const s = data.snaps.find((x) => x.project_id === u.id && x.period_start === per);
    const ps = s ? data.pitches.filter((x) => x.snapshot_id === s.id) : [];
    const nq = open.filter((q) => q.project_id === u.id).length;
    todos.push({ key: `snap-${u.id}`, done: !!s, text: t('{0}（{name}）', { 0: actName('submit', 'snapshot'), name: u.name }),
      sub: s ? t('本期已交第 {seq} 次；本期有改动：{0}', { seq: s.seq, 0: s.authors.map((a) => a.name).join(t('、')) || '—' })
        : t('不是另写一份新版 paper：在原来那份稿件上改出这一期的进展，并在「本期改了什么」里写清楚'),
      go: s ? undefined : () => setAct(snapAct(u)), label: s ? undefined : word('submit') });
    todos.push({ key: `pitch-${u.id}`, done: ps.length > 0, text: t('{0}（{name}）', { 0: word('pitch'), name: u.name }),
      sub: ps.length === 0 ? (s ? t('交给哪个主题研讨会的组织者，由他决定是否上会讨论；不交就没有会上提出的质疑') : t('先交本期阶段稿，才能交报告申请'))
        : ps.map((x) => t('{seminar_name}（{0}）', { seminar_name: x.seminar_name, 0: PITCH[x.status][1] })).join(t('、')),
      go: s && ps.length === 0 ? () => setAct(pitchAct(s)) : undefined, label: s && ps.length === 0 ? word('pitch') : undefined });
    todos.push({ key: `query-${u.id}`, done: nq === 0, text: t('逐条回应挂着的{0}（{name}）', { 0: word('query'), name: u.name }),
      sub: nq === 0 ? t('本期没有挂着的质疑') : t('还有 {nq} 条没有回应：写进稿件，在会上逐条答复；下一期会上没有人再提，才算已回应', { nq }),
      go: nq > 0 ? () => scrollToAnchor('open-queries') : undefined, label: nq > 0 ? t('去看') : undefined });
  }
  // 不在任何研究单元里的，按本人稿件走（开题稿、综述、方案报告、立场论文）
  if (myUnits.length === 0) {
    const minePer = data.snaps.filter((x) => x.person_id === me.id && x.period_start === per);
    todos.push({ key: 'personal', done: minePer.length > 0, text: t('交本人稿件的本期{0}', { 0: word('snapshot') }),
      sub: minePer.length ? t('本期已交：{0}', { 0: minePer.map((x) => t('「{title}」', { title: x.title })).join('') }) : t('开题稿、综述、方案报告、立场论文，每一项成果都按同样的办法每两周取一次阶段稿'),
      go: minePer.length ? undefined : () => setAct(personalAct()), label: minePer.length ? undefined : word('submit') });
  }
  // 组织者：本期报告申请要接收或退回；会上记入质疑一条一议；质疑没回应不办结
  if (organizer) {
    const mineCur = cur.filter((x) => x.can_run);
    const pend = mineCur.filter((x) => x.status === 'pending');
    const live = mineCur.filter((x) => x.status === 'accepted');
    if (pend.length > 0) todos.push({ key: 'decide', done: false, text: t('接收或退回 {length} 份待定的{0}', { length: pend.length, 0: word('pitch') }),
      sub: t('接收为口头报告或海报，或不接收；不接收的可在下一期重新提交'), go: () => scrollToAnchor('sem-cur'), label: t('去看') });
    if (live.length > 0) todos.push({ key: 'record', done: false, text: t('{length} 场本期讨论：会上{0}一条一议，逐条记入', { length: live.length, 0: word('query') }),
      sub: t('每条指明针对理、据、体、用中的哪一问；挂着的质疑没有人回应之前不办结，办结后不能再记入'), go: () => scrollToAnchor('sem-cur'), label: t('去看') });
  }
  const todoLeft = todos.filter((x) => !x.done).length;

  return (
    <div className="wb">
      <div className="top"><h2>{word('snapshot')}{t('与')}{word('query')}</h2><a className="btn sm ghost" href={GLOSSARY_LINK}>{t('术语表')}</a></div>
      <p className="lede"><b>{explain('snapshot')}{t('。')}</b>{tn('研究单元把当期的稿件提交给主题研讨会，会上提出的质疑逐条记入，每条指明针对理、据、体、用中的哪一问。 任务就是还没有回应的质疑：几个人组队去回应，把回应写进稿件，随下一次阶段稿展示；下一期的会上没有人再提的，即为已回应，发 16 名义币，由队员平分。本期 {per} 至 {0}。', { per, 0: day(new Date(Date.parse(`${per}T00:00:00Z`) + 13 * 864e5).toISOString()) })}</p>

      {/* #209：每次征集阶段稿、质疑时先给清单，免得以为交一份新版 paper 就完成了 */}
      <section className="wb-sec" id="todo-list">
        <h3>{t('本期要做的事')} <span className="h3sub">{tn('第 {per} 起一期 · {0} · 只交一份新版 paper 不算完成，要交阶段稿、写清本期改了什么、逐条回应上一轮挂着的质疑', { per, 0: todoLeft > 0 ? t('还有 {todoLeft} 项没办完', { todoLeft }) : t('都已办完') })}</span></h3>
        <ul className="todo-list">{todos.map((x) => <li key={x.key} className={x.done ? 'done' : undefined}>
          <b>{x.done ? '✓' : '○'}</b>
          <div>{x.text}
            {x.sub && <div className="sub2">{x.sub}</div>}
            {x.go && <div><button className="ghost sm" onClick={x.go}>{x.label}</button></div>}
          </div>
        </li>)}</ul>
      </section>

      <section className="wb-sec">
        <h3 id="snap-units">{tn('本期{0}', { 0: word('snapshot') })} <span className="h3sub">{tn('本人负责或在名单里的{0}；{1}、{2}、{3}、{4}都在各自那一行', { 0: word('unit'), 1: actName('submit', 'snapshot'), 2: actName('view', 'snapshot'), 3: actName('edit', 'snapshot'), 4: actName('withdraw', 'snapshot') })}</span></h3>
        {myUnits.length === 0 ? <Empty>{t('本人尚不在任何已成立的研究单元里。回应某个研究单元的一条质疑、经负责人同意，即进入该研究单元。')}</Empty> : (
          <div className="scroll"><table className="wb-table">
            <thead><tr><th>{t('研究单元')}</th><th>{t('本期阶段稿')}</th><th>{t('研讨会')}</th><th>{t('未回应的质疑')}</th><th /></tr></thead>
            <tbody>{myUnits.map((u) => { const s = data.snaps.find((x) => x.project_id === u.id && x.period_start === per); const ps = s ? data.pitches.filter((x) => x.snapshot_id === s.id) : [];
              return (<tr key={u.id}>
                <td><a href={`#/project/${u.id}`}>{u.name}</a><span className="sub2">{u.code}{u.owner_id === me.id ? t(' · 本人负责') : ''}</span></td>
                <td className="wrap">{s ? <><a href={s.link} target="_blank" rel="noreferrer">{tn('第 {seq} 次阶段稿', { seq: s.seq })}</a><span className="sub2">{t('有改动：')}{s.authors.map((a) => a.name).join(t('、')) || '—'}</span></> : <span className="sub2">{t('本期尚未提交')}</span>}</td>
                <td className="wrap">{ps.length === 0 ? <span className="sub2">—</span> : ps.map((x) => <div key={x.id}>{x.seminar_name} <Badge tone={PITCH[x.status][0]}>{PITCH[x.status][1]}</Badge></div>)}</td>
                <td className="r">{open.filter((q) => q.project_id === u.id).length}</td>
                <td className="r"><div className="acts">
                  {!s && <button className="sm" onClick={() => setAct(snapAct(u))}>{actName('submit', 'snapshot')}</button>}
                  {s && <a className="btn ghost sm" href={`#/snapshot/${s.id}`}>{actName('view', 'snapshot')}</a>}
                  {s?.can_edit && !ps.some((x) => x.status === 'closed') && <button className="ghost sm" onClick={() => setAct(snapAct(u, s))}>{actName('edit', 'snapshot')}</button>}
                  {s && canWithdraw(s) && <button className="ghost sm" onClick={() => setAct(withdrawAct(s, u.name))}>{actName('withdraw', 'snapshot')}</button>}
                  {s?.can_edit && <button className="ghost sm" onClick={() => setAct(pitchAct(s))}>{word('pitch')}</button>}
                </div></td></tr>); })}</tbody>
          </table></div>)}
      </section>

      <section className="wb-sec">
        <h3>{t('本人的稿件')} <span className="h3sub">{t('开题稿、综述、方案报告、立场论文等，挂在一个课题之下，由该课题的负责人指导')}</span></h3>
        {(() => { const mine = data.snaps.filter((x) => x.person_id === me.id).sort((a, b) => b.period_start.localeCompare(a.period_start) || b.seq - a.seq);
          return <>
            {mine.length === 0 ? <Empty>{t('还没有交过本人稿件的阶段稿。主线上的每一项成果都按同样的办法做：有自己的稿件，每两周取阶段稿，在会上展示并接受质疑。')}</Empty> : (
              <ul className="path-hist">{mine.slice(0, 8).map((x) => <li key={x.id}>{day(x.period_start)} {tn('起一期 · 「{title}」第 {seq} 次{0} · 课题', { title: x.title, seq: x.seq, 0: wordLower('snapshot') })} {x.project_name}
                {' '}<a className="btn ghost sm" href={`#/snapshot/${x.id}`}>{actName('view', 'snapshot')}</a>
                {x.can_edit && !data.pitches.some((y) => y.snapshot_id === x.id && y.status === 'closed') && <> <button className="ghost sm" onClick={() => setAct(personalAct(x))}>{actName('edit', 'snapshot')}</button></>}
                {canWithdraw(x) && <> <button className="ghost sm" onClick={() => setAct(withdrawAct(x, t('「{title}」', { title: x.title })))}>{actName('withdraw', 'snapshot')}</button></>}
                {x.can_edit && <> <button className="ghost sm" onClick={() => setAct(pitchAct(x))}>{word('pitch')}</button></>}</li>)}</ul>)}
            <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm ghost" onClick={() => setAct(personalAct())}>{actName('submit', 'snapshot')}{tn('（本人{0}）', { 0: word('draft') })}</button></div>
          </>; })()}
      </section>

      <section className="wb-sec" id="sem-cur">
        <h3>{t('主题研讨会')} <span className="h3sub">{t('认知基础、医疗、金融、人文社会；研究单元不固定归入某一个')}</span></h3>
        <div className="tiles">{data.seminars.map((s) => { const n = cur.filter((x) => x.seminar === s.code); return (
          <div className="tile" key={s.code}><div className="k"><a href={`#/seminar/${s.code}`}>{s.name}</a></div>
            <div className="v" style={{ fontSize: 15 }}>{n.filter((x) => x.status !== 'declined').length} {t('份')}</div>
            <div className="f">{t('组织者')} {s.organizer_name ?? t('尚未指定')}{n.some((x) => x.status === 'pending') && t(' · 待接收 {length}', { length: n.filter((x) => x.status === 'pending').length })}</div>
            {(() => { const ao = data.applyOpen.find((x) => x.seminar === s.code); return ao && <div className="acts" style={{ justifyContent: 'flex-start', marginTop: 6 }}>
              <a className={`btn sm${ao.applied ? ' ghost' : ''}`} href={ao.url}>{word('pitchSubmit')}</a><span className="sub2">{ao.applied ? t('本人已提交 · ') : ''}{ao.starts_at} {tn('开会，{cfp_until} 截止', { cfp_until: ao.cfp_until })}</span></div>; })()}
            {(() => { const om = data.meetings.find((x) => x.open && x.kind === 'seminar' && x.seminar === s.code); return om
              ? <div className="acts" style={{ justifyContent: 'flex-start', marginTop: 6 }}><a className="btn sm" href={`#/live/${om.id}`}>{t('进入现场 · 签到')} {om.present}</a></div>
              : s.mine && <div className="acts" style={{ justifyContent: 'flex-start', marginTop: 6 }}><OpenMeeting kind="seminar" seminar={s.code} label={t('开会')} /></div>; })()}
            {s.can_set && <div className="acts" style={{ justifyContent: 'flex-start', marginTop: 6 }}><button className="ghost sm" onClick={() => setAct({ title: t('指定组织者：{name}', { name: s.name }), label: t('保存'),
              hint: t('每个研讨会至少两位组织者，由 Researcher、Rising Star 和 PI 担任（Director 不参与组织），一起接收报告申请、决定口头报告或海报、开会并记入质疑，记入各自的「亨」。'), fields: [{ name: 'users', label: t('组织者（至少两位）'), type: 'multi', options: organizerPick, value: (s.organizers ?? []).map((o) => o.id).join(',') }],
              run: (v) => rpc('set_seminar_organizers', { seminar: s.code, users: ids(v.users) }) })}>{t('指定组织者')}</button></div>}
            {s.mine && <div className="acts" style={{ justifyContent: 'flex-start', marginTop: 6 }}><button className="ghost sm" onClick={() => setAct({ title: t('形式与目标：{name}', { name: s.name }), label: t('保存'),
              hint: t('口头报告和海报的讨论时长，以及每份希望收获的质疑条数。'), fields: [{ name: 'om', label: t('口头报告（分钟）'), type: 'number', value: String(s.oral_minutes ?? 10) }, { name: 'pm', label: t('海报（分钟）'), type: 'number', value: String(s.poster_minutes ?? 5) },
                { name: 'ot', label: t('口头报告的质疑目标（条）'), type: 'number', value: String(s.oral_target ?? 3) }, { name: 'pt', label: t('海报的质疑目标（条）'), type: 'number', value: String(s.poster_target ?? 1) }],
              run: async (v) => { await rpc('set_seminar_minutes', { seminar: s.code, oral: Math.round(Number(v.om)), poster: Math.round(Number(v.pm)) }); await rpc('set_seminar_targets', { seminar: s.code, oral: Math.round(Number(v.ot)), poster: Math.round(Number(v.pt)) }); } })}>{t('形式与目标')}</button></div>}
          </div>); })}</div>
        {cur.length === 0 ? <Empty>{t('本期还没有阶段稿提交给研讨会。')}</Empty> : (
          <div className="scroll" style={{ marginTop: 12 }}><table className="wb-table">
            <thead><tr><th>{t('研讨会')}</th><th>{t('研究单元')}</th><th>{t('阶段稿')}</th><th>{t('状态')}</th><th className="r">{t('本次质疑')}</th><th /></tr></thead>
            <tbody>{cur.sort((a, b) => a.seminar.localeCompare(b.seminar) || a.project_code.localeCompare(b.project_code)).map((x) => (
              <tr key={x.id}>
                <td><a href={`#/seminar/${x.seminar}`}>{x.seminar_name}</a></td><td>{(x as Pitch & { person_name?: string | null; title?: string | null }).person_name ? `${(x as Pitch & { person_name?: string | null }).person_name} · ${(x as Pitch & { title?: string | null }).title ?? t('稿件')}` : x.project_name}<span className="sub2">{x.project_code}</span></td>
                <td><a href={`#/snapshot/${x.snapshot_id}`}>{tn('第 {seq} 次', { seq: x.seq })}</a></td>
                <td className="wrap"><Badge tone={PITCH[x.status][0]}>{PITCH[x.status][1]}</Badge>{x.target_period && <span className="sub2">{tn('提前申请：{0} 起一期那一场', { 0: day(x.target_period) })}</span>}{x.format && <span className="sub2">{x.format === 'oral' ? t('口头报告') : t('海报')} {tn('· {minutes} 分钟', { minutes: x.minutes })}</span>}{x.note && <span className="sub2">{x.note}</span>}
                  {x.status === 'closed' && <span className="sub2">{tn('已回应 {resolved} 条', { resolved: x.resolved })}</span>}</td>
                <td className="r">{x.new_queries}{x.again_queries > 0 && <span className="sub2">{t('再次提出')} {x.again_queries}</span>}</td>
                <td className="r">{x.can_run && <div className="acts">
                  {x.status === 'pending' && <><button className="sm" onClick={() => rpc('decide_pitch', { pitch: x.id, accept: true, note: null, format: 'oral' }).then(reload)}>{t('口头报告')}</button>
                    <button className="sm" onClick={() => rpc('decide_pitch', { pitch: x.id, accept: true, note: null, format: 'poster' }).then(reload)}>{t('海报')}</button>
                    <button className="ghost sm" onClick={() => setAct({ title: t('不接收：{project_name}', { project_name: x.project_name }), label: t('不接收'), hint: t('未接收的，当期不展示，可在下一期重新提交。'), fields: [{ name: 'note', label: t('说明（选填）'), required: false }], run: (v) => rpc('decide_pitch', { pitch: x.id, accept: false, note: v.note || null }) })}>{t('不接收')}</button></>}
                  {x.status === 'accepted' && <><button className="sm" onClick={() => setAct(queryAct(x))}>{t('记入质疑')}</button>
                    <button className="ghost sm" onClick={() => setAct({ title: t('再次提出：{project_name}', { project_name: x.project_name }), label: t('下一步'), hint: t('选出被再次提出的那一条。'), fields: [{ name: 'q', label: t('原来那一条'), options: open.filter((q) => q.project_id === x.project_id && q.period_start < x.period_start).map((q): [string, string] => [q.id, t('{axis_label}：{0}', { axis_label: q.axis_label, 0: q.body.slice(0, 40) })]) }],
                      run: async (v) => { const p = open.find((q) => q.id === v.q); if (p) setTimeout(() => setAct(queryAct(x, p)), 0); } })}>{t('再次提出')}</button>
                    <button className="ghost sm" onClick={() => setAct(closeAct(x))}>{word('closeAct')}</button>
                    {x.new_queries + x.again_queries === 0 && !x.card_round && <button className="ghost sm" onClick={() => setAct(undoAct(x))}>{t('撤回接收')}</button>}</>}
                  {x.status === 'declined' && <button className="ghost sm" onClick={() => setAct(undoAct(x))}>{t('撤回不接收')}</button>}
                </div>}</td>
              </tr>))}</tbody>
          </table></div>)}
        {cur.filter((x) => x.can_run && x.status === 'accepted').map((x) => { const qs = data.queries.filter((q) => q.pitch_id === x.id); return qs.length === 0 ? null : (
          <div key={x.id} className="path-sel"><h3>{x.seminar_name} · {x.project_name} <span className="h3sub">{tn('本次已记入 {length} 条', { length: qs.length })}</span></h3>
            <ul className="path-hist">{qs.map((q) => <li key={q.id}><b>{q.axis_label}</b> {q.body}{q.status === 'again' && t('（再次提出）')}{q.raised_by_name && ` · ${q.raised_by_name}`}
              {q.can_remove && q.status !== 'again' && <> <button className="ghost sm danger" onClick={() => setAct({ title: t('删除这条质疑'), label: t('删除'), danger: true, fields: [], run: () => rpc('remove_query', { query: q.id }) })}>{t('删除')}</button></>}</li>)}</ul></div>); })}
      </section>

      <section className="wb-sec" id="open-queries">
        <h3>{t('未回应的质疑')} <span className="h3sub">{tn('共 {length} 条，全中心公开', { length: open.length })}</span></h3>
        <div className="tabs" style={{ marginBottom: 12 }}>
          <button aria-pressed={axis === ''} onClick={() => setAxis('')}>{t('全部')}</button>
          {AXES.map(([k, n]) => <button key={k} aria-pressed={axis === k} onClick={() => setAxis(k)}>{n} {open.filter((q) => q.axis === k).length}</button>)}
          <select value={unit} onChange={(e) => setUnit(e.target.value)} aria-label={t('研究单元')} style={{ marginLeft: 8 }}>
            <option value="">{t('全部研究单元')}</option>{unitsWithOpen.map((q) => <option key={q.project_id} value={q.project_id}>{q.project_code} {q.project_name}</option>)}
          </select>
        </div>
        {rows.length === 0 ? <Empty>{t('没有未回应的质疑。')}</Empty> : (
          <div className="scroll"><table className="wb-table">
            <thead><tr><th>{t('研究单元')}</th><th>{t('一问')}</th><th>{t('质疑')}</th><th>{t('提出')}</th><th>{t('队伍')}</th><th /></tr></thead>
            <tbody>{rows.map((q) => { const ag = againOf(q.id); return (
              <tr key={q.id}>
                <td>{q.project_name}<span className="sub2">{q.project_code} {t('· 负责人')} {q.owner_name ?? '—'}</span></td>
                <td title={axisOf(q.axis)[2]}><b>{q.axis_label}</b></td>
                <td className="wrap"><a href={`#/query/${q.id}`}>{q.body}</a>{ag.length > 0 && <span className="sub2">{tn('再次提出 {length} 次：', { length: ag.length })}{ag.map((a) => `${day(a.period_start)} ${a.body.slice(0, 30)}`).join(t('；'))}</span>}</td>
                <td>{day(q.period_start)} {t('起一期')}<span className="sub2">{q.seminar_name} {tn('· 第 {snapshot_seq} 次阶段稿', { snapshot_seq: q.snapshot_seq })}</span></td>
                <td className="wrap">{q.team.length === 0 ? <span className="sub2">{t('尚无队员')}</span> : q.team.map((m) => <span key={m.id} className="sub2" style={{ display: 'block' }}>{m.name}{m.from > per ? t('（{from} 起参与分配）', { from: m.from }) : ''}
                  {q.can_team && <> <button className="ghost sm danger" onClick={() => setAct({ title: t('移出队伍：{name}', { name: m.name }), label: t('移出'), danger: true, fields: [], run: () => rpc('remove_query_member', { query: q.id, user: m.id }) })}>{t('移出')}</button></>}</span>)}</td>
                <td className="r"><div className="acts">
                  {q.can_team && <button className="sm" onClick={() => setAct(teamAct(q))}>{t('加人')}</button>}
                  {!q.can_team && !q.in_team && <button className="ghost sm" onClick={() => setAct({ title: t('申请入队：{0}', { 0: q.body.slice(0, 24) }), label: t('申请'), hint: t('入队由研究单元的负责人 {0} 加人，本人不能自行加入。提交后通知负责人。', { 0: q.owner_name ?? '' }),
                    fields: [{ name: 'note', label: t('说明（选填）'), type: 'area', required: false }], run: (v) => rpc('ask_join_query', { query: q.id, note: v.note || null }) })}>{t('申请入队')}</button>}
                  {q.in_team && !q.can_team && <Badge tone="ok">{t('已在队里')}</Badge>}
                </div></td>
              </tr>); })}</tbody>
          </table></div>)}
      </section>

      <SessionList kind="lecture" canSchedule={canAttend.lecture} title={t('周日讲座排期')} />
      {(canAttend.lecture || data.cal[0]?.can_set) && <section className="wb-sec" style={{ marginTop: -8 }}>
        <LectureSeries canRun={canAttend.lecture} director={!!data.cal[0]?.can_set} people={[...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh'))} vcOwner={{ id: data.cal[0]?.vc_owner_id ?? null, name: data.cal[0]?.vc_owner_name ?? null }} />
        {data.cal[0]?.can_set && <div style={{ marginTop: 10 }}><DirectorGrant /></div>}
      </section>}

      {(canAttend.lecture || canAttend.seminar || canAttend.council) && (
        <section className="wb-sec">
          <h3>{t('出勤登记')} <span className="h3sub">{t('日常任务按此判定')}</span></h3>
          <div className="actions" style={{ justifyContent: 'flex-start' }}>
            {canAttend.lecture && (data.meetings.some((x) => x.open && x.kind === 'lecture') ? <a className="btn sm" href={`#/live/${data.meetings.find((x) => x.open && x.kind === 'lecture')!.id}`}>{t('进入讲座现场')}</a> : <OpenMeeting kind="lecture" label={t('开周日讲座签到')} />)}
            {canAttend.council && (data.meetings.some((x) => x.open && x.kind === 'council') ? <a className="btn sm" href={`#/live/${data.meetings.find((x) => x.open && x.kind === 'council')!.id}`}>{t('进入联席会议现场')}</a> : <OpenMeeting kind="council" label={t('开联席会议签到')} />)}
            {(['lecture', 'seminar', 'council'] as const).filter((k) => canAttend[k]).map((k) => <button key={k} className="sm ghost" onClick={() => setAct(attendAct(k))}>{tn('补登{0}出勤', { 0: ATT[k] })}</button>)}
            {data.cal[0]?.can_set && <button className="sm ghost" onClick={() => setAct({ title: t('中心日历'), label: t('保存'), hint: t('飞书会议都加到中心日历上。中台每 5 分钟与中心日历同步一次：正则里排的研讨会和讲座写到日历上（附飞书视频会议），日历上按标题对照表对得上的例会读进正则排期；开会时把其中的飞书会议自动挂上。填中心日历的名称（如 CLAIN日历）或日历编号。'),
              fields: [{ name: 'id', label: t('日历名称或编号'), required: false, value: data.cal[0]?.calendar_id ?? '' }], run: (v) => rpc('set_center_calendar', { id: v.id || null }) })}>{t('中心日历')}{data.cal[0]?.calendar_id ? t('（已设）') : t('（未设）')}</button>}
          </div>
          {data.events.length > 0 && <div className="scroll"><table className="wb-table">
            <thead><tr><th>{t('日期')}</th><th>{t('会议')}</th><th className="r">{t('签到')}</th><th>{t('登记人')}</th></tr></thead>
            <tbody>{[...data.events].sort((a, b) => b.held_on.localeCompare(a.held_on)).slice(0, 12).map((e) => <tr key={e.id}><td>{day(e.held_on)}</td><td><a href={`#/live/${e.id}`}>{e.seminar_name ?? EVENT_KIND[e.kind] ?? t('会议')}</a>{e.title && <span className="sub2">{e.title}</span>}</td>
              <td className="r">{e.present}</td><td>{e.recorded_by_name}</td></tr>)}</tbody>
          </table></div>}
        </section>)}

      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v, files) => act.run(v, files).then(reload)} onClose={() => setAct(null)} />}
      {apply && <ApplyDialog seminar={apply.seminar} session={apply.session} me={me.id} onClose={(done) => { setApply(null); if (location.hash.startsWith('#/iterate/apply/')) history.replaceState(null, '', '#/iterate'); if (done) reload(); }} />}
    </div>
  );
}

// 研究单元页：按设计稿 ir-unit-card。本回合、历次阶段稿、四问上的质疑、待回应质疑和队伍、审阅意见
interface ReviewNote { id: string; snapshot_id: string; project_id: string; project_name: string; seq: number; author_id: string; author_name: string; day: string; body: string; adopted_at: string | null; can_adopt: boolean }
export function UnitIterate({ unit, me }: { unit: Project; me: Me }) {
  const { data, reload } = useViews<{ snaps: Snapshot[]; queries: Query[]; reviews: ReviewNote[]; people: PeoplePick[] }>({ snaps: ['snapshot', { project_id: unit.id }], queries: ['query', { project_id: unit.id }],
    reviews: ['review_note', { project_id: unit.id }], people: ['people_pick'] }, unit.id);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const per = periodOf(today());
  const left = Math.max(0, Math.round((Date.parse(`${per}T00:00:00Z`) + 13 * 864e5 - Date.parse(`${today()}T00:00:00Z`)) / 864e5) + 1);
  const snaps = [...data.snaps].sort((a, b) => a.seq - b.seq);
  const curSnap = snaps.find((x) => x.period_start === per);
  const open = data.queries.filter((q) => q.status === 'open').sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));
  const all = data.queries.filter((q) => q.status !== 'again');
  // 连续有阶段稿的期数，从上一期往回数
  let run = 0; for (let d = curSnap ? per : new Date(Date.parse(`${per}T00:00:00Z`) - 14 * 864e5).toISOString().slice(0, 10); snaps.some((x) => x.period_start === d); d = new Date(Date.parse(`${d}T00:00:00Z`) - 14 * 864e5).toISOString().slice(0, 10)) run++;
  const lead = unit.owner_id === me.id || me.role === 'director';
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const teamAct = (q: Query): Act => ({ title: t('组队：{axis_label} · {0}', { axis_label: q.axis_label, 0: q.body.slice(0, 24) }), label: t('加入队伍'),
    hint: t('本研究单元的人和其他研究单元的人都可以入队，由负责人加人。新入队的自下一期起参与分配，并同时进入本研究单元的成员名单（已在名单里的不重复加）。'),
    fields: [{ name: 'user', label: t('成员'), options: people.filter(([id]) => !q.team.some((m) => m.id === id)) }], run: (v) => rpc('add_query_member', { query: q.id, user: v.user }) });
  const pending = data.reviews.filter((r) => !r.adopted_at);
  return (
    <>
      <div className="ir" style={{ marginBottom: 18 }}>
        <div className="ir-bento">
          <section className="ir-t ir-hero">
            <div className="ir-mono"><span>{t('阶段稿 · 每两周一次，依次编号')}</span><a href="#/iterate">{t('阶段稿与质疑 →')}</a></div>
            <div className="ir-snaps">{snaps.map((x) => <a key={x.id} href={x.link} target="_blank" rel="noreferrer" className={x.period_start === per ? 'cur' : ''}>{md2(x.period_start)}<b>{t('阶段稿')} {x.seq}</b></a>)}
              {!curSnap && <span className="cur">{t('本回合')}<b>{t('阶段稿')} {snaps.length + 1}</b></span>}</div>
            <p className="ir-hint">{t('每一次迭代把整篇再做一轮。研究单元的进度看相邻两次阶段稿之间变了什么，以及理、据、体、用四问上还有哪些质疑没有回应。')}</p>
          </section>
          <section className="ir-t ir-turn">
            <div className="ir-mono"><span>{tn('本回合 · 第 {0} 次阶段稿', { 0: curSnap ? curSnap.seq : snaps.length + 1 })}</span><span>{md2(per)} — {md2(new Date(Date.parse(`${per}T00:00:00Z`) + 13 * 864e5).toISOString().slice(0, 10))}</span></div>
            <div className="ir-big">{left}<small>{t('天')}</small></div>
            <dl><div><dt>{t('待回应质疑')}</dt><dd>{open.length} {t('条')}</dd></div><div><dt>{t('连续有阶段稿')}</dt><dd>{run} {t('期')}</dd></div></dl>
          </section>
          <section className="ir-q4" style={{ gridColumn: '1 / -1' }}>{AXES.map(([k, n, d], i) => { const o = open.filter((q) => q.axis === k), tv = all.filter((q) => q.axis === k), done = tv.filter((q) => q.status === 'resolved').length; const top = o[0];
            return <div key={k}><span className="ir-mono" style={{ margin: 0 }}><span>{tn('0{0} / 质疑', { 0: i + 1 })}</span><span className="val">{o.length}</span></span><b>{n}</b><small>{d}</small>
              <p>{top ? t('「{0}」', { 0: top.body.slice(0, 40) }) : ''}</p><small>{tn('未回应 {length} 条 · 累计 {0} 条，已回应 {done} 条', { length: o.length, 0: tv.length, done })}{top ? t(' · 队伍：{0}', { 0: top.team.map((m) => m.name).join(t('、')) || t('待组队') }) : ''}</small></div>; })}</section>
        </div>
      </div>
      <section className="card" id="sec-iterate">
        <h3>{t('待回应质疑')} <span className="h3sub">{tn('每条是一个小副本，下一期无人再提即为已回应 · 共 {length} 条，{0} 条待组队', { length: open.length, 0: open.filter((q) => q.team.length === 0).length })}</span></h3>
        {open.length === 0 ? <Empty>{t('没有未回应的质疑。')}{curSnap ? '' : t('本期阶段稿还没有提交，在「阶段稿与质疑」提交并交给主题研讨会。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>#</th><th>{t('一问')}</th><th>{t('质疑')}</th><th>{t('提出')}</th><th>{t('队伍')}</th><th /></tr></thead>
            <tbody>{open.map((q, i) => <tr key={q.id}><td className="mono">{String(i + 1).padStart(2, '0')}</td><td><b>{q.axis_label}</b></td>
              <td className="wrap">{q.body}{q.again > 0 && <span className="sub2">{tn('再次提出 {again} 次', { again: q.again })}</span>}</td>
              <td>{q.raised_by_name ?? '—'}<span className="sub2">{tn('第 {snapshot_seq} 次阶段稿 ·', { snapshot_seq: q.snapshot_seq })} {q.seminar_name}</span></td>
              <td className="wrap">{q.team.length ? `${q.team.map((m) => m.name).join(t('、'))}` : <span className="sub2">{t('待组队')}</span>}{q.team.length > 0 && <span className="sub2">{tn('队伍 {length} 人', { length: q.team.length })}</span>}</td>
              <td className="r">{q.can_team ? <button className="ghost sm" onClick={() => setAct(teamAct(q))}>{t('加人')}</button>
                : !q.in_team && <button className="ghost sm" onClick={() => setAct({ title: t('申请入队：{0}', { 0: q.body.slice(0, 24) }), label: t('申请'), hint: t('入队由负责人 {0} 加人。', { 0: q.owner_name ?? '' }), fields: [{ name: 'note', label: t('说明（选填）'), type: 'area', required: false }], run: (v) => rpc('ask_join_query', { query: q.id, note: v.note || null }) })}>{t('申请入队')}</button>}</td></tr>)}</tbody>
          </table></div>)}
        {data.reviews.length > 0 && <>
          <h3 style={{ marginTop: 18 }}>{t('审阅意见')} <span className="h3sub">{tn('其他研究单元的人当日审阅本单元阶段稿提的意见 · {length} 条待采纳', { length: pending.length })}</span></h3>
          <ul className="path-hist">{[...data.reviews].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 8).map((r) => <li key={r.id}>{day(r.day)} {tn('{author_name} · 第 {seq} 次阶段稿：', { author_name: r.author_name, seq: r.seq })}{r.body}
            {r.adopted_at ? t('（已采纳）') : r.can_adopt && <> <button className="ghost sm" onClick={() => setAct({ title: t('采纳审阅意见'), label: t('采纳'), hint: t('采纳后记入审阅人的「利」；可在下一次研讨会上作为质疑提出。'), fields: [], run: () => rpc('adopt_review', { id: r.id }) })}>{t('采纳')}</button></>}</li>)}</ul></>}
        {lead && <p className="hint">{t('质疑由研讨会组织者在会上记入；负责人为质疑组队、把各人写的收成一篇。')}</p>}
      </section>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </>
  );
}
const md2 = (d: string) => day(d).slice(5);
