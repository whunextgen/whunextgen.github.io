import { useState, type ReactNode } from 'react';
import { grantTestCreate, grantTestDelete, rpc, useViews, type PeoplePick } from './api';
import { ActionDialog, Badge, Empty, Loading, type Field } from './ui';

// 会议排期（0252）：研讨会由组织者、讲座由人事岗排期；到点中台自动开会、超时自动散会，征稿、预告、签到通知自动发到飞书群。
// 时间一律按北京时间显示和填写
export interface Session { id: string; kind: 'lecture' | 'seminar' | 'council'; seminar: string | null; seminar_name: string | null; label: string; held_on: string; starts_at: string | null; minutes: number;
  cfp_until: string | null; theme: string | null; note: string | null; status: 'scheduled' | 'open' | 'done' | 'cancelled' | 'missed'; event_id: string | null; series_id: string | null;
  source: 'zhengze' | 'series' | 'calendar'; can_run: boolean; scheduled_by_name: string | null; on_calendar: boolean; meet_url: string | null; cfp_sent: boolean;
  agenda: { pitch_id: string; label: string; fmt: string; minutes: number | null; status: string }[] | null; calendar_note: string | null }
export interface Series { id: string; kind: 'lecture' | 'council'; anchor: string; weekday: number; start_time: string | null; minutes: number; title: string | null; active: boolean; can_run: boolean; updated_by_name: string | null; next_on: string | null }
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const bj = (ts: string) => new Date(Date.parse(ts) + 8 * 3600e3);
// 北京时间的日期、时刻
export const bjDay = (ts: string) => bj(ts).toISOString().slice(0, 10);
export const bjTime = (ts: string) => bj(ts).toISOString().slice(11, 16);
export const bjAt = (ts: string | null, day?: string) => ts ? `${bjDay(ts).slice(5).replace('-', '月')}日（${WEEK[bj(ts).getUTCDay()]}）${bjTime(ts)}` : day ? `${day.slice(5).replace('-', '月')}日 · 时间未定` : '时间未定';
const STATUS: Record<Session['status'], [string, string]> = { scheduled: ['', '已排期'], open: ['warn', '开会中'], done: ['ok', '已开'], cancelled: ['', '已取消'], missed: ['', '未开'] };
const SOURCE: Record<Session['source'], string> = { zhengze: '', series: '按规则排', calendar: '来自中心日历' };

// 排期表单：开始时间、时长、报告截止（研讨会）、主题、说明
const sessionFields = (kind: Session['kind'], s?: Session): Field[] => [
  { name: 'on', label: '日期（北京时间）', type: 'date', value: s ? (s.starts_at ? bjDay(s.starts_at) : s.held_on.slice(0, 10)) : '' },
  { name: 'time', label: '开始时间（北京时间）', type: 'time', value: s?.starts_at ? bjTime(s.starts_at) : '', required: kind !== 'lecture' || !s },
  { name: 'minutes', label: '时长（分钟）', type: 'number', value: String(s?.minutes ?? (kind === 'seminar' ? 90 : kind === 'council' ? 60 : 120)) },
  ...(kind === 'seminar' ? [
    { name: 'cfp_on', label: '报告截止日期（空着即开会前 2 小时）', type: 'date', value: s?.cfp_until ? bjDay(s.cfp_until) : '', required: false } as Field,
    { name: 'cfp_time', label: '报告截止时刻（北京时间，填了日期、时刻空着即 23:59）', type: 'time', value: s?.cfp_until ? bjTime(s.cfp_until) : '', required: false } as Field] : []),
  { name: 'theme', label: kind === 'lecture' ? '题目（选填）' : '主题（选填）', value: s?.theme ?? '', required: false },
  { name: 'note', label: '说明（选填，写进征稿通知）', type: 'area', value: s?.note ?? '', required: false },
];
const sessionArgs = (v: Record<string, string>) => ({ on: v.on, time: v.time || null, minutes: v.minutes, cfp_on: v.cfp_on || null, cfp_time: v.cfp_time || null, theme: v.theme || null, note: v.note || null });

// 一类会（某个研讨会、周日讲座）的排期：往后的各场，近一个月开过的；排期的岗位可以排、改、取消
export function SessionList({ kind, seminar, canSchedule, title = '排期' }: { kind: Session['kind']; seminar?: string; canSchedule: boolean; title?: string }) {
  const { data, error, reload } = useViews<{ ss: Session[] }>({ ss: ['meeting_session', seminar ? { kind, seminar } : { kind }] }, `${kind}-${seminar ?? ''}`);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const now = new Date().toISOString();
  const up = data.ss.filter((s) => s.status === 'scheduled' || s.status === 'open').sort((a, b) => (a.starts_at ?? a.held_on).localeCompare(b.starts_at ?? b.held_on));
  const past = data.ss.filter((s) => !up.includes(s) && s.status !== 'cancelled' && (s.starts_at ?? s.held_on) < now).sort((a, b) => (b.starts_at ?? b.held_on).localeCompare(a.starts_at ?? a.held_on)).slice(0, 4);
  const name = kind === 'seminar' ? '这一场研讨会' : kind === 'lecture' ? '这一场讲座' : '这一场会';
  return (
    <section className="wb-sec">
      <h3>{title} <span className="h3sub">北京时间；到开始时间中台自动开会，开始后时长加 60 分钟仍未散会的自动散会</span></h3>
      {canSchedule && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct({ title: kind === 'seminar' ? '排下一次研讨会' : kind === 'council' ? '排一场联席会议' : '排一场讲座', label: '排期',
        hint: kind === 'seminar' ? '排期后写到中心日历上，附飞书视频会议。开会前 72 小时，中台向本研讨会的飞书群和全员大群发征稿通知；征稿到报告截止超过 24 小时的，截止前约 24 小时再提醒一次。'
          : kind === 'council' ? '排期后写到中心日历上，附飞书视频会议。开会前 72 小时向全员大群发联席会议通知，附议程（已附议、待会上表决的议题）。'
          : '排期后写到中心日历上；讲座前一天上午十点向全员大群发预告。',
        fields: sessionFields(kind), run: (v) => rpc('schedule_session', { kind, seminar: seminar ?? null, ...sessionArgs(v) }) })}>{kind === 'seminar' ? '排下一次' : '排一场'}</button></div>}
      {up.length === 0 ? <Empty>{kind === 'seminar' ? '还没有排下一次。组织者排期后，这里列出时间、报告截止和议程。' : '往后还没有排期。'}</Empty> : (
        <div className="scroll"><table className="wb-table">
          <thead><tr><th>时间</th><th>{kind === 'seminar' ? '报告截止' : '时长'}</th><th>主题与议程</th><th>状态</th>{up.some((s) => s.can_run) && <th />}</tr></thead>
          <tbody>{up.map((s) => <tr key={s.id}>
            <td className="wrap">{bjAt(s.starts_at, s.held_on)}<span className="sub2">{s.minutes} 分钟{SOURCE[s.source] ? ` · ${SOURCE[s.source]}` : ''}{s.meet_url && <> · <a href={s.meet_url} target="_blank" rel="noreferrer">会议链接</a></>}</span></td>
            <td className="wrap">{kind === 'seminar' ? <>{s.cfp_until ? bjAt(s.cfp_until) : '—'}<span className="sub2">{s.cfp_sent ? '征稿已发' : '征稿待发'}</span></> : `${s.minutes} 分钟`}</td>
            <td className="wrap">{s.theme ?? <span className="sub2">—</span>}{s.note && <span className="sub2">{s.note}</span>}
              {kind !== 'lecture' && <span className="sub2">议程：{(s.agenda ?? []).length ? (s.agenda ?? []).map((a) => `${a.label}${a.fmt ? `（${a.fmt}）` : ''}`).join('、') : kind === 'seminar' ? '还没有接收的阶段稿' : '还没有已附议待表决的议题'}</span>}
              {s.can_run && s.calendar_note && <span className="sub2" style={{ color: 'var(--bad)' }}>中心日历：{s.calendar_note}</span>}</td>
            <td>{s.status === 'open' && s.event_id ? <a className="btn sm" href={`#/live/${s.event_id}`}>进入现场</a> : <Badge tone={STATUS[s.status][0]}>{STATUS[s.status][1]}</Badge>}</td>
            {up.some((x) => x.can_run) && <td className="r">{s.can_run && s.status === 'scheduled' && <div className="acts">
              <button className="ghost sm" onClick={() => setAct({ title: `改期：${s.label}`, label: '保存', hint: '开会前 72 小时内改时间或报告截止的，向同样的群发更改通知；更远的不发，到时的通知写的就是新的时间。中心日历上的日程一并改。', fields: sessionFields(kind, s), run: (v) => rpc('edit_session', { id: s.id, ...sessionArgs(v) }) })}>改</button>
              <button className="ghost sm danger" onClick={() => setAct({ title: `取消：${s.label} · ${bjAt(s.starts_at, s.held_on)}`, label: '取消这一场', danger: true, hint: `取消${name}；开会前 72 小时内、已发过通知的，向同样的群发取消通知。中心日历上的那一次一并删掉。`,
                fields: [{ name: 'reason', label: '原因（选填，写进通知）', required: false }], run: (v) => rpc('cancel_session', { id: s.id, reason: v.reason || null }) })}>取消</button></div>}</td>}
          </tr>)}</tbody>
        </table></div>)}
      {past.length > 0 && <ul className="path-hist">{past.map((s) => <li key={s.id}>{bjAt(s.starts_at, s.held_on)} · <Badge tone={STATUS[s.status][0]}>{STATUS[s.status][1]}</Badge>{s.event_id && <> · <a href={`#/live/${s.event_id}`}>会议现场</a></>}</li>)}</ul>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}

// 研讨会的飞书群：组织者或中心负责人从正则所在的群里选；没选的征稿、签到通知只发全员大群
export function SeminarChat({ code, chatName, hasChat, mine, onCalendar = true }: { code: string; chatName: string | null; hasChat: boolean; mine: boolean; onCalendar?: boolean }) {
  const { data } = useViews<{ chats: { id: string; name: string }[] }>({ chats: ['feishu_chat'] }, `chat-${code}-${mine}`);
  const [act, setAct] = useState<Act | null>(null);
  return <>
    {!onCalendar && <p className="msg warn">本研讨会的例会不在中心日历上，请{mine ? '在这里' : '由组织者在本页'}排期，正则会写到中心日历。</p>}
    {!hasChat && <p className="msg warn">还没有选本研讨会的飞书群：征稿、签到通知只发全员大群，现场卡片和散会小结不发。{mine ? '请在下面选群。' : '请组织者在本页选群。'}</p>}
    {hasChat && <p className="sub2">飞书群：{chatName ?? '已选'}。征稿、截止提醒、签到通知发到这个群和全员大群；开会期间这个群里有一张现场卡片。</p>}
    {mine && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="ghost sm" onClick={() => setAct({ title: '本研讨会的飞书群', label: '保存',
      hint: '列出的是正则（飞书应用）所在的群，每小时更新一次。要选的群不在列表里的，先在群设置里把正则加进群。',
      fields: [{ name: 'chat', label: '飞书群', required: false, options: [['', '不选（只发全员大群）'], ...(data?.chats ?? []).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((c): [string, string] => [c.id, c.name || '（未命名的群）'])] }],
      run: (v) => rpc('set_seminar_chat', { seminar: code, chat: v.chat || null }) })}>{hasChat ? '换飞书群' : '选飞书群'}</button></div>}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(() => location.reload())} onClose={() => setAct(null)} />}
  </>;
}

// 周日讲座的规则：每两周一次（与第一次同一个星期几），中台排出往后八周；单次可以改期或取消
export function LectureSeries({ canRun, people, director, vcOwner }: { canRun: boolean; people: PeoplePick[]; director: boolean; vcOwner: { id: string | null; name: string | null } }) {
  const { data, reload } = useViews<{ sr: Series[]; titles: { pattern: string; kind: string; seminar: string | null; seminar_name: string | null }[] }>({ sr: ['meeting_series'], titles: ['calendar_title'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const lec = data.sr.find((x) => x.kind === 'lecture');
  const KIND: Record<string, string> = { lecture: '周日讲座', seminar: '研讨会', council: '联席会议' };
  return <>
    <p className="sub2">周日讲座的规则：{lec ? `${lec.active ? '' : '（已停用）'}每两周一次，${WEEK[lec.weekday]} ${lec.start_time ?? '时间未定'}，${lec.minutes} 分钟，自 ${lec.anchor.slice(0, 10)} 起${lec.next_on ? `，下一次 ${lec.next_on.slice(0, 10)}` : ''}` : '未设（以中心日历上的讲座为准）'}。
      中心日历上的日程按标题对应：{data.titles.map((t) => `「${t.pattern}」→${t.seminar_name ? `${t.seminar_name}研讨会` : KIND[t.kind]}`).join('，')}。</p>
    <div className="actions" style={{ justifyContent: 'flex-start' }}>
      {canRun && <button className="ghost sm" onClick={() => setAct({ title: '周日讲座的规则', label: '保存', hint: '中心日历上已有讲座的，以日历为准，不必设规则。日历上没有时：按规则每两周排一场，往后八周自动排出；改时间的，没单独改过的各场跟着改。节假日在排期表里单独取消或改期。',
        fields: [{ name: 'anchor', label: '某一次讲座的日期（定节奏和星期几）', type: 'date', value: lec?.anchor.slice(0, 10) ?? '2026-03-15' }, { name: 'time', label: '开始时间（北京时间，未定可空着）', type: 'time', required: false, value: lec?.start_time ?? '' },
          { name: 'minutes', label: '时长（分钟）', type: 'number', value: String(lec?.minutes ?? 120) }, { name: 'title', label: '题目（选填）', required: false, value: lec?.title ?? '' },
          { name: 'active', label: '按规则排期', type: 'check', value: String(lec?.active ?? true) }],
        run: (v) => rpc('save_meeting_series', { kind: 'lecture', anchor: v.anchor, time: v.time || null, minutes: v.minutes, title: v.title || null, active: v.active === 'true' }) })}>讲座规则</button>}
      {director && <button className="ghost sm" onClick={() => setAct({ title: '日历日程对应哪个会', label: '保存', hint: '日程标题里含这一段（不计空格和大小写）即对应这个会。中心日历上新加、改、删的这些日程，下一轮同步时进正则。',
        fields: [{ name: 'pattern', label: '标题里的一段' }, { name: 'kind', label: '对应', options: [['seminar:cog', '认知基础研讨会'], ['seminar:med', '医疗研讨会'], ['seminar:fin', '金融研讨会'], ['seminar:hum', '人文社会研讨会'], ['lecture:', '周日讲座'], ['council:', '联席会议']] }],
        run: (v) => { const [k, sem] = v.kind.split(':'); return rpc('save_calendar_title', { pattern: v.pattern, kind: k, seminar: sem || null }); } })}>日历标题对照</button>}
      {director && <button className="ghost sm" onClick={() => setAct({ title: '日历上视频会议的主持人', label: '保存', hint: '正则在中心日历上建日程时附飞书视频会议并开自动录制，主持人用这里指定的人；不指定的用排期的人。',
        fields: [{ name: 'user', label: '主持人', required: false, value: vcOwner.id ?? '', options: [['', '不指定（用排期的人）'], ...people.map((p): [string, string] => [p.id, p.name])] }], run: (v) => rpc('set_calendar_vc_owner', { user: v.user || null }) })}>视频会议主持人{vcOwner.name ? `（${vcOwner.name}）` : ''}</button>}
    </div>
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </>;
}

// 联席会议的飞书群：中心负责人从正则所在的群里选；选了的，开会期间现场卡片和散会小结发到这个群。联席会议通知和签到通知发全员大群
export function CouncilChat({ director }: { director: boolean }) {
  const { data, reload } = useViews<{ cal: { council_chat_id: string | null; council_chat_name: string | null }[]; chats: { id: string; name: string }[] }>({ cal: ['center_calendar'], chats: ['feishu_chat'] }, `council-chat-${director}`);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const c = data.cal[0];
  return <>
    <p className="sub2">联席会议通知（开会前 72 小时，附议程）和签到通知发全员大群；{c?.council_chat_name ? `开会期间的现场卡片和散会小结发到「${c.council_chat_name}」。` : '还没有选联席会议的飞书群，开会期间不发现场卡片。'}</p>
    {director && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="ghost sm" onClick={() => setAct({ title: '联席会议的飞书群', label: '保存',
      hint: '列出的是正则（飞书应用）所在的群，每小时更新一次。要选的群不在列表里的，先在群设置里把正则加进群。',
      fields: [{ name: 'chat', label: '飞书群', required: false, value: c?.council_chat_id ?? '', options: [['', '不选（不发现场卡片）'], ...data.chats.sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, x.name || '（未命名的群）'])] }],
      run: (v) => rpc('set_council_chat', { chat: v.chat || null }) })}>{c?.council_chat_name ? '换联席会议的群' : '选联席会议的群'}</button></div>}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </>;
}

// 中心负责人授权正则以其身份管理中心日历和会议妙记（0255）：中心日历归中心负责人，正则自己的身份写不进去
interface Grant { feishu_name: string | null; user_name: string | null; scopes: string | null; status: 'active' | 'error' | 'revoked'; granted_at: string; refreshed_at: string | null;
  access_expires_at: string | null; refresh_expires_at: string | null; last_error: string | null }
const bjFull = (ts: string | null) => (ts ? `${bjDay(ts)} ${bjTime(ts)}` : '—');
export function DirectorGrant() {
  const { data, reload } = useViews<{ g: Grant[]; ids: { open_id_only: number; open_id_only_names: string[]; cross_app_failed: number }[] }>({ g: ['director_grant'], ids: ['feishu_id_health'] });
  const [msg] = useState(() => { const m = new URLSearchParams(location.search).get('grant'); if (m) history.replaceState(null, '', location.pathname + location.hash); return m; });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const g = data.g[0];
  const on = g?.status === 'active';
  return <>
    <p className="sub2">中心日历归中心负责人，正则自己的身份只能读、写不进去。授权一次后，正则以你的身份：写中心日历（新建、改、删日程，含重复日程的某一次，不发飞书自己的日程通知）；
      建会时由你做视频会议的主持人并开自动录制；读你名下会议的妙记逐字稿。授权随时可以撤销。</p>
    {msg && <p className={`msg ${msg === 'ok' ? 'ok' : 'bad'}`}>{msg === 'ok' ? '已授权。' : msg}</p>}
    {g && <p className="sub2">{on ? '已授权' : g.status === 'error' ? '授权已失效，请重新授权' : '已撤销'}：飞书账号 {g.feishu_name ?? g.user_name ?? '—'}，授权于 {bjFull(g.granted_at)}（北京时间），
      上次续期 {bjFull(g.refreshed_at)}，访问令牌 {bjFull(g.access_expires_at)} 到期{g.refresh_expires_at ? `，续期令牌 ${bjFull(g.refresh_expires_at)} 到期（每次续期都换新）` : ''}。
      {g.last_error && <><br />上次出错：{g.last_error}</>}{g.scopes && <><br />权限：{g.scopes}</>}</p>}
    <div className="actions" style={{ justifyContent: 'flex-start' }}>
      <a className="btn sm" href="/auth/feishu/grant">{on ? '重新授权' : '授权正则以你的身份管理中心日历和会议妙记'}</a>
      {on && <button className="ghost sm danger" onClick={() => setAct({ title: '撤销授权', label: '撤销', danger: true, hint: '撤销后正则不再以你的身份办事：中心日历写不进去，你名下的妙记读不到。',
        fields: [], run: () => rpc('director_grant_revoke', {}) })}>撤销授权</button>}
    </div>
    {(data.ids?.[0]?.open_id_only ?? 0) > 0 && <p className="msg warn">有 {data.ids[0].open_id_only} 位在岗成员的飞书编号只来自别的应用（{data.ids[0].open_id_only_names.slice(0, 12).join('、')}{data.ids[0].open_id_only > 12 ? ' 等' : ''}），正则的私信发不到；请他们重新登录一次正则即可补上。{data.ids[0].cross_app_failed ? `近七天因此发不出去的有 ${data.ids[0].cross_app_failed} 人。` : ''}</p>}
    {on && <GrantTest />}
    {on && <CalendarRename />}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </>;
}

// 测试会（0256）：不建研讨会、讲座、联席会议（那些会发通知），以你的身份建一场「正则测试会（可忽略）」，试自动录制和妙记读取
interface GrantTest { id: string; created_at: string; starts_at: string; ends_at: string; meeting_url: string | null; status: 'failed' | 'created' | 'done' | 'gave_up' | 'deleted';
  on_calendar: boolean; minutes_owner: string | null; transcript_ok: boolean | null; transcript_len: number | null; transcript_head: string | null; steps: Record<string, string>; tries: number; checked_at: string | null }
const GT: Record<GrantTest['status'], string> = { failed: '没建成', created: '已建，会后每 5 分钟查一次录制和妙记', done: '已取到逐字稿', gave_up: '开始后 3 小时没取到，不再查', deleted: '日程已删除' };
const STEP: [string, string][] = [['auth', '授权'], ['create', '建日程'], ['host', '主持人与参会人'], ['list', '找会议'], ['recording', '录制'], ['meta', '妙记'], ['transcript', '逐字稿'], ['delete', '删日程'], ['end', '结束']];
function GrantTest() {
  const { data, reload } = useViews<{ t: GrantTest[] }>({ t: ['grant_test_meeting'] }, 'grant-test');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = (f: () => Promise<unknown>) => { setBusy(true); setErr(''); f().then(reload).catch((e) => setErr((e as Error).message)).finally(() => setBusy(false)); };
  const t = data ? [...data.t].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] : undefined;
  return <div style={{ marginTop: 10 }}>
    <p className="sub2">测试会：以你的身份在中心日历上建一场 30 分钟、五分钟后开始的「正则测试会（可忽略）」，附飞书视频会议并开自动录制；不进排期、不发任何通知。
      你进会、说几句话（一两分钟即可）、结束会议；会后中台每 5 分钟查一次录制和妙记，以你的身份读逐字稿，开始后 3 小时为止。</p>
    <div className="actions" style={{ justifyContent: 'flex-start' }}>
      <button className="sm ghost" disabled={busy} onClick={() => go(grantTestCreate)}>建一场测试会</button>
      {t?.meeting_url && t.status !== 'deleted' && <a className="btn sm" href={t.meeting_url} target="_blank" rel="noreferrer">加入测试会</a>}
      {t && t.on_calendar && t.status !== 'deleted' && <button className="sm ghost danger" disabled={busy} onClick={() => go(() => grantTestDelete(t.id))}>删除测试会日程</button>}
      <button className="sm ghost" onClick={reload}>刷新</button>
    </div>
    {err && <p className="msg bad">{err}</p>}
    {t && <p className="sub2">{bjFull(t.starts_at)} 开始（北京时间）· {GT[t.status]}{t.tries ? ` · 已查 ${t.tries} 次，上次 ${bjFull(t.checked_at)}` : ''}
      {t.minutes_owner && <><br />妙记归：{t.minutes_owner}</>}
      {t.transcript_ok && <><br />逐字稿 {t.transcript_len} 字：{t.transcript_head}</>}
      {STEP.filter(([k]) => t.steps?.[k]).map(([k, n]) => <span key={k}><br />{n}：{t.steps[k]}</span>)}</p>}
  </div>;
}

// 中心日历上的日程改名（0260）：以你的身份只改标题，不发飞书通知；重复日程改日程本身，单独改过的那一次各改各的
interface Rename { id: string; from_title: string; to_title: string; status: 'queued' | 'done' | 'failed'; tries: number; results: { event_id: string; kind: string; ok: boolean; error?: string }[]; note: string | null; created_at: string }
function CalendarRename() {
  const { data, reload } = useViews<{ r: Rename[] }>({ r: ['calendar_rename'] }, 'calendar-rename');
  const [act, setAct] = useState<Act | null>(null);
  const rows = data ? [...data.r].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 8) : [];
  const ST: Record<Rename['status'], string> = { queued: '排队中（每 5 分钟一轮）', done: '已改', failed: '改不成，不再试' };
  return <div style={{ marginTop: 10 }}>
    <p className="sub2">中心日历上的日程改名：以你的身份，把标题正好是原标题的日程改成新标题（重复日程改日程本身，单独改过的那一次各改各的），只改标题，不发飞书通知。</p>
    <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm ghost" onClick={() => setAct({ title: '中心日历上的日程改名', label: '排队', hint: '标题要与日历上的完全一样（含空格）。新标题须在「日历标题对照」里对得上，以后才按新标题读进来。',
      fields: [{ name: 'from', label: '原标题' }, { name: 'to', label: '新标题' }], run: (v) => rpc('calendar_rename', { from: v.from, to: v.to }) })}>日程改名</button></div>
    {rows.map((r) => <p key={r.id} className="sub2">「{r.from_title}」→「{r.to_title}」：{ST[r.status]}{r.note ? `，${r.note}` : ''}
      {r.results.filter((x) => x.event_id).map((x, i) => <span key={i}><br />{x.kind} {x.event_id}：{x.ok ? '已改' : x.error}</span>)}</p>)}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </div>;
}
