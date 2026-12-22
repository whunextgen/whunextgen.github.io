import { useState, type ReactNode } from 'react';
import { grantTestCreate, grantTestDelete, rpc, useViews, type PeoplePick } from './api';
import { ActionDialog, Badge, Empty, Loading, type Field } from './ui';
import { t, tn } from './i18n';

// 会议排期（0252）：研讨会由组织者、讲座由人事岗排期；到点中台自动开会、超时自动散会，征稿、预告、签到通知自动发到飞书群。
// 时间一律按北京时间显示和填写
export interface Session { id: string; kind: 'lecture' | 'seminar' | 'council' | 'finance' | 'training'; seminar: string | null; course?: string | null; course_name?: string | null; speaker_id?: string | null; speaker?: string | null; seminar_name: string | null; label: string; held_on: string; starts_at: string | null; minutes: number;
  cfp_until: string | null; theme: string | null; note: string | null; status: 'scheduled' | 'open' | 'done' | 'cancelled' | 'missed'; event_id: string | null; series_id: string | null;
  source: 'zhengze' | 'series' | 'calendar' | 'adhoc'; can_run: boolean; scheduled_by_name: string | null; on_calendar: boolean; meet_url: string | null; cfp_sent: boolean;
  agenda: { pitch_id: string; label: string; fmt: string; minutes: number | null; status: string }[] | null; calendar_note: string | null;
  // 联席会议的议程三部分（0317）：决议执行汇报（秘书岗）、在线表决情况、其他议程；每条一行排好的文字
  agenda_parts?: { report: { line: string }[]; online: { line: string }[]; items: { line: string }[]; notice_title?: string; notice?: { line: string }[] } | null }
// 联席会议议程三部分：每部分一个小标题，逐条编号；空的写一行占位
const councilParts = (p: NonNullable<Session['agenda_parts']>) => ([[t('一、决议执行汇报（秘书岗）'), p.report, t('暂无已生效的决议')], [t('二、在线表决情况'), p.online, t('暂无在线表决')],
  [t('三、其他议程'), p.items, t('暂无待会上表决的议题，开会前附议的列入')]] as [string, { line: string }[], string][]).map(([h, rows, empty], k) => {
  // 第三部分：缺交通报（0318）作第 1 项，议题接着编号
  const notice = k === 2 ? p.notice ?? [] : [], off = notice.length ? 1 : 0;
  return <span className="sub2" key={h}><b>{h}</b>
    {notice.length > 0 && <span style={{ display: 'block' }}>1. {p.notice_title ?? t('双周表与阶段稿缺交通报（不表决）')}{notice.map((x, i) => <span key={i} style={{ display: 'block', paddingLeft: '1.5em' }}>· {x.line}</span>)}</span>}
    {rows.length ? rows.map((x, i) => <span key={i} style={{ display: 'block' }}>{i + 1 + off}. {x.line}</span>) : notice.length ? null : <span style={{ display: 'block' }}>{empty}</span>}</span>; });
export interface Series { id: string; kind: 'lecture' | 'council' | 'finance'; rule?: 'biweekly' | 'weekly'; anchor: string; weekday: number; start_time: string | null; minutes: number; title: string | null; active: boolean; can_run: boolean; updated_by_name: string | null; next_on: string | null }
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const WEEK = [t('周日'), t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六')];
const bj = (ts: string) => new Date(Date.parse(ts) + 8 * 3600e3);
// 北京时间的日期、时刻
export const bjDay = (ts: string) => bj(ts).toISOString().slice(0, 10);
export const bjTime = (ts: string) => bj(ts).toISOString().slice(11, 16);
export const bjAt = (ts: string | null, day?: string) => ts ? t('{0}日（{1}）{2}', { 0: bjDay(ts).slice(5).replace('-', t('月')), 1: WEEK[bj(ts).getUTCDay()], 2: bjTime(ts) }) : day ? t('{0}日 · 时间未定', { 0: day.slice(5).replace('-', t('月')) }) : t('时间未定');
const STATUS: Record<Session['status'], [string, string]> = { scheduled: ['', t('已排期')], open: ['warn', t('开会中')], done: ['ok', t('已开')], cancelled: ['', t('已取消')], missed: ['', t('未开')] };
const SOURCE: Record<Session['source'], string> = { zhengze: '', series: t('按规则排'), calendar: t('来自中心日历，系统排期'), adhoc: t('临时开会') };

// 排期表单：开始时间、时长、报告截止（研讨会）、主题、说明
const sessionFields = (kind: Session['kind'], s?: Session): Field[] => [
  { name: 'on', label: t('日期（北京时间）'), type: 'date', value: s ? (s.starts_at ? bjDay(s.starts_at) : s.held_on.slice(0, 10)) : '' },
  { name: 'time', label: t('开始时间（北京时间）'), type: 'time', value: s?.starts_at ? bjTime(s.starts_at) : '', required: kind !== 'lecture' || !s },
  { name: 'minutes', label: t('时长（分钟）'), type: 'number', value: String(s?.minutes ?? (kind === 'seminar' ? 90 : kind === 'council' ? 60 : 120)) },
  ...(kind === 'seminar' ? [
    { name: 'cfp_on', label: t('报告截止日期（空着即开会前 2 小时）'), type: 'date', value: s?.cfp_until ? bjDay(s.cfp_until) : '', required: false } as Field,
    { name: 'cfp_time', label: t('报告截止时刻（北京时间，填了日期、时刻空着即 23:59）'), type: 'time', value: s?.cfp_until ? bjTime(s.cfp_until) : '', required: false } as Field] : []),
  { name: 'theme', label: kind === 'lecture' ? t('题目（选填）') : kind === 'training' ? t('本次内容（选填，空着即课程名）') : t('主题（选填）'), value: s?.theme ?? '', required: false },
  { name: 'note', label: t('说明（选填，写进征稿通知）'), type: 'area', value: s?.note ?? '', required: false },
];
const sessionArgs = (v: Record<string, string>) => ({ on: v.on, time: v.time || null, minutes: v.minutes, cfp_on: v.cfp_on || null, cfp_time: v.cfp_time || null, theme: v.theme || null, note: v.note || null });

// 一类会（某个研讨会、周日讲座）的排期：往后的各场，近一个月开过的；排期的岗位可以排、改、取消
// 训练课程（0381）：seminar 给的是课程编号；不给的列出所有课程的排期（排课在课程那一行）
export function SessionList({ kind, seminar, canSchedule, title = t('排期') }: { kind: Session['kind']; seminar?: string; canSchedule: boolean; title?: string }) {
  const talk = kind === 'lecture' || kind === 'training';
  // 讲座、课程要选讲者，带上人员名单；其他会只读一条不会有结果的名单
  const { data, error, reload } = useViews<{ ss: Session[]; people: { id: string; name: string }[]; failed: { session_id: string; last_error: string | null }[] }>({ failed: ['calendar_failed'], ss: ['meeting_session', seminar ? (kind === 'training' ? { kind, course: seminar } : { kind, seminar }) : { kind }],
    people: talk ? ['people_pick'] : ['people_pick', { id: '00000000-0000-0000-0000-000000000000' }] }, `${kind}-${seminar ?? ''}`);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const now = new Date().toISOString();
  const up = data.ss.filter((s) => s.status === 'scheduled' || s.status === 'open').sort((a, b) => (a.starts_at ?? a.held_on).localeCompare(b.starts_at ?? b.held_on));
  const past = data.ss.filter((s) => !up.includes(s) && s.status !== 'cancelled' && (s.starts_at ?? s.held_on) < now).sort((a, b) => (b.starts_at ?? b.held_on).localeCompare(a.starts_at ?? a.held_on)).slice(0, 4);
  const name = kind === 'seminar' ? t('这一场研讨会') : kind === 'lecture' ? t('这一场讲座') : kind === 'training' ? t('这一次课') : t('这一场会');
  const ppl = [...(data.people ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const retryAct = (s: Session): Act => ({ title: t('重试写日历：{label}', { label: s.label }), label: t('重试'), hint: t('几分钟内再写一次中心日历；仍写不进的，这里会写明原因。'), fields: [], run: () => rpc('retry_calendar', { session: s.id }) });
  const speakerAct = (s: Session): Act => ({ title: t('讲者：{label} · {0}', { label: s.label, 0: bjAt(s.starts_at, s.held_on) }), label: t('保存'),
    hint: kind === 'training' ? t('课程的授课币开完课后记给讲者；没写讲者的等写了再记。讲者收到私信。') : t('讲者收到私信。校外讲者在下面写名字。'),
    fields: [{ name: 'user', label: t('中心成员'), required: false, options: [['', t('不是中心成员')], ...ppl], value: s.speaker_id ?? '' },
      ...(kind === 'lecture' ? [{ name: 'name', label: t('校外讲者姓名（选填）'), required: false, value: s.speaker_id ? '' : s.speaker ?? '' } as Field] : [])],
    run: (v) => rpc('set_session_speaker', { session: s.id, user: v.user || null, name: v.name || null }) });
  return (
    <section className="wb-sec">
      <h3>{title} <span className="h3sub">{t('北京时间；到开始时间中台自动开会，开始后时长加 60 分钟仍未散会的自动散会')}</span></h3>
      {canSchedule && (kind !== 'training' || seminar) && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct({ title: kind === 'seminar' ? t('排下一次研讨会') : kind === 'council' ? t('排一场联席会议') : kind === 'training' ? t('排一次课') : t('排一场讲座'), label: t('排期'),
        hint: kind === 'seminar' ? t('排期后写到中心日历上，附飞书视频会议。开会前 72 小时，中台向本研讨会的飞书群和全员大群发征稿通知；征稿到报告截止超过 24 小时的，截止前约 24 小时再提醒一次。')
          : kind === 'council' ? t('排期后写到中心日历上，附飞书视频会议。开会前 72 小时向联席会议的飞书群发联席会议通知，附议程三部分：决议执行汇报（秘书岗）、在线表决情况、其他议程（已附议、待会上表决的议题）；同时私信秘书岗填写决议执行进度。没选群的私信有表决权的成员和中心负责人，不发全员大群。')
          : kind === 'training' ? t('排期后写到中心日历上；到点正则自动开课、发签到通知，签到即记课程出勤。')
          : t('排期后写到中心日历上；讲座前一天上午十点向全员大群发预告。'),
        fields: sessionFields(kind), run: (v) => rpc('schedule_session', { kind, seminar: seminar ?? null, ...sessionArgs(v) }) })}>{kind === 'seminar' ? t('排下一次') : t('排一场')}</button></div>}
      {up.length === 0 ? <Empty>{kind === 'seminar' ? t('还没有排下一次。组织者排期后，这里列出时间、报告截止和议程。') : t('往后还没有排期。')}</Empty> : (
        <div className="scroll"><table className="wb-table">
          <thead><tr><th>{t('时间')}</th><th>{kind === 'seminar' ? t('报告截止') : t('时长')}</th><th>{t('主题与议程')}</th><th>{t('状态')}</th>{up.some((s) => s.can_run) && <th />}</tr></thead>
          <tbody>{up.map((s) => <tr key={s.id}>
            <td className="wrap">{bjAt(s.starts_at, s.held_on)}<span className="sub2">{s.minutes} {t('分钟')}{SOURCE[s.source] ? ` · ${SOURCE[s.source]}` : ''}{s.meet_url && <> · <a href={s.meet_url} target="_blank" rel="noreferrer">{t('会议链接')}</a></>}</span></td>
            <td className="wrap">{kind === 'seminar' ? <>{s.cfp_until ? bjAt(s.cfp_until) : '—'}<span className="sub2">{s.cfp_sent ? t('征稿已发') : t('征稿待发')}</span></> : t('{minutes} 分钟', { minutes: s.minutes })}</td>
            <td className="wrap">{kind === 'training' && !seminar && <b>{s.course} </b>}{s.theme ?? <span className="sub2">—</span>}{s.note && <span className="sub2">{s.note}</span>}
              {talk && <span className="sub2">{t('讲者：')}{s.speaker ?? t('未写')}</span>}
              {kind === 'council' && s.agenda_parts ? councilParts(s.agenda_parts) : !talk && <span className="sub2">{t('议程：')}{(s.agenda ?? []).length ? (s.agenda ?? []).map((a) => `${a.label}${a.fmt ? t('（{fmt}）', { fmt: a.fmt }) : ''}`).join(t('、')) : kind === 'seminar' ? t('还没有接收的阶段稿') : t('还没有已附议待表决的议题')}</span>}
              {s.can_run && s.calendar_note && <span className="sub2" style={{ color: 'var(--bad)' }}>{t('中心日历：')}{s.calendar_note}</span>}</td>
            <td>{s.status === 'open' && s.event_id ? <a className="btn sm" href={`#/live/${s.event_id}`}>{t('进入现场')}</a> : <Badge tone={STATUS[s.status][0]}>{STATUS[s.status][1]}</Badge>}</td>
            {up.some((x) => x.can_run) && <td className="r">{s.can_run && s.status === 'scheduled' && <div className="acts">
              {data.failed.some((x) => x.session_id === s.id) && <button className="ghost sm" onClick={() => setAct(retryAct(s))}>{t('重试写日历')}</button>}
              {talk && <button className="ghost sm" onClick={() => setAct(speakerAct(s))}>{t('讲者')}</button>}
              <button className="ghost sm" onClick={() => setAct({ title: t('改期：{label}', { label: s.label }), label: t('保存'), hint: t('开会前 72 小时内改时间或报告截止的，向同样的群发更改通知；更远的不发，到时的通知写的就是新的时间。中心日历上的日程一并改。'), fields: sessionFields(kind, s), run: (v) => rpc('edit_session', { id: s.id, ...sessionArgs(v) }) })}>{t('改')}</button>
              <button className="ghost sm danger" onClick={() => setAct({ title: t('取消：{label} · {0}', { label: s.label, 0: bjAt(s.starts_at, s.held_on) }), label: t('取消这一场'), danger: true, hint: t('取消{name}；开会前 72 小时内、已发过通知的，向同样的群发取消通知。中心日历上的那一次一并删掉。', { name }),
                fields: [{ name: 'reason', label: t('原因（选填，写进通知）'), required: false }], run: (v) => rpc('cancel_session', { id: s.id, reason: v.reason || null }) })}>{t('取消')}</button></div>}</td>}
          </tr>)}</tbody>
        </table></div>)}
      {/* 取消了、但中心日历上那一次没删掉的：排期表里已经不列，单独写一行 */}
      {data.ss.filter((s) => s.status === 'cancelled').map((s) => { const f = data.failed.find((x) => x.session_id === s.id); return f && <p key={s.id} className="err">
        {t('已取消的 {0} 没能从中心日历删掉：{1}', { 0: bjAt(s.starts_at, s.held_on), 1: f.last_error ?? '—' })}{' '}
        <button className="ghost sm" onClick={() => setAct(retryAct(s))}>{t('重试写日历')}</button></p>; })}
      {past.length > 0 && <ul className="path-hist">{past.map((s) => <li key={s.id}>{bjAt(s.starts_at, s.held_on)} · <Badge tone={STATUS[s.status][0]}>{STATUS[s.status][1]}</Badge>{s.event_id && <> · <a href={`#/live/${s.event_id}`}>{t('会议现场')}</a></>}</li>)}</ul>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}

// 研讨会的飞书群：组织者或中心负责人从正则所在的群里选；没选的征稿、签到通知只发全员大群
export function SeminarChat({ code, chatName, hasChat, mine, onCalendar = true }: { code: string; chatName: string | null; hasChat: boolean; mine: boolean; onCalendar?: boolean }) {
  const { data } = useViews<{ chats: { id: string; name: string }[] }>({ chats: ['feishu_chat'] }, `chat-${code}-${mine}`);
  const [act, setAct] = useState<Act | null>(null);
  return <>
    {!onCalendar && <p className="msg warn">{tn('本研讨会的例会不在中心日历上，请{0}排期，正则会写到中心日历。', { 0: mine ? t('在这里') : t('由组织者在本页') })}</p>}
    {!hasChat && <p className="msg warn">{t('还没有选本研讨会的飞书群：征稿、签到通知只发全员大群，现场卡片和散会小结不发。')}{mine ? t('请在下面选群。') : t('请组织者在本页选群。')}</p>}
    {hasChat && <p className="sub2">{tn('飞书群：{0}。征稿、截止提醒、签到通知发到这个群和全员大群；开会期间这个群里有一张现场卡片。', { 0: chatName ?? t('已选') })}</p>}
    {mine && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="ghost sm" onClick={() => setAct({ title: t('本研讨会的飞书群'), label: t('保存'),
      hint: t('列出的是正则（飞书应用）所在的群，每小时更新一次。要选的群不在列表里的，先在群设置里把正则加进群。'),
      fields: [{ name: 'chat', label: t('飞书群'), required: false, options: [['', t('不选（只发全员大群）')], ...(data?.chats ?? []).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((c): [string, string] => [c.id, c.name || t('（未命名的群）')])] }],
      run: (v) => rpc('set_seminar_chat', { seminar: code, chat: v.chat || null }) })}>{hasChat ? t('换飞书群') : t('选飞书群')}</button></div>}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(() => location.reload())} onClose={() => setAct(null)} />}
  </>;
}

// 周日讲座的规则：每两周一次（与第一次同一个星期几），中台排出往后八周；单次可以改期或取消
export function LectureSeries({ canRun, people, director, vcOwner }: { canRun: boolean; people: PeoplePick[]; director: boolean; vcOwner: { id: string | null; name: string | null } }) {
  const { data, reload } = useViews<{ sr: Series[]; titles: { pattern: string; kind: string; seminar: string | null; seminar_name: string | null }[] }>({ sr: ['meeting_series'], titles: ['calendar_title'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const lec = data.sr.find((x) => x.kind === 'lecture');
  const KIND: Record<string, string> = { lecture: t('周日讲座'), seminar: t('研讨会'), council: t('联席会议'), finance: t('财务人事会议') };
  return <>
    <p className="sub2">{tn('周日讲座的规则：{0}。 中心日历上的日程按标题对应：{1}。', { 0: lec ? t('{0}每两周一次，{1} {2}，{minutes} 分钟，自 {3} 起{4}', { 0: lec.active ? '' : t('（已停用）'), 1: WEEK[lec.weekday], 2: lec.start_time ?? t('时间未定'), minutes: lec.minutes, 3: lec.anchor.slice(0, 10), 4: lec.next_on ? t('，下一次 {0}', { 0: lec.next_on.slice(0, 10) }) : '' }) : t('未设（以中心日历上的讲座为准）'), 1: data.titles.map((tv) => t('「{pattern}」→{0}', { pattern: tv.pattern, 0: tv.seminar_name ? t('{seminar_name}研讨会', { seminar_name: tv.seminar_name }) : KIND[tv.kind] })).join(t('，')) })}</p>
    <div className="actions" style={{ justifyContent: 'flex-start' }}>
      {canRun && <button className="ghost sm" onClick={() => setAct({ title: t('周日讲座的规则'), label: t('保存'), hint: t('中心日历上已有讲座的，以日历为准，不必设规则。日历上没有时：按规则每两周排一场，往后八周自动排出；改时间的，没单独改过的各场跟着改。节假日在排期表里单独取消或改期。'),
        fields: [{ name: 'anchor', label: t('某一次讲座的日期（定节奏和星期几）'), type: 'date', value: lec?.anchor.slice(0, 10) ?? '2026-03-15' }, { name: 'time', label: t('开始时间（北京时间，未定可空着）'), type: 'time', required: false, value: lec?.start_time ?? '' },
          { name: 'minutes', label: t('时长（分钟）'), type: 'number', value: String(lec?.minutes ?? 120) }, { name: 'title', label: t('题目（选填）'), required: false, value: lec?.title ?? '' },
          { name: 'active', label: t('按规则排期'), type: 'check', value: String(lec?.active ?? true) }],
        run: (v) => rpc('save_meeting_series', { kind: 'lecture', anchor: v.anchor, time: v.time || null, minutes: v.minutes, title: v.title || null, active: v.active === 'true' }) })}>{t('讲座规则')}</button>}
      {director && <button className="ghost sm" onClick={() => setAct({ title: t('日历日程对应哪个会'), label: t('保存'), hint: t('日程标题里含这一段（不计空格和大小写）即对应这个会。中心日历上新加、改、删的这些日程，下一轮同步时进正则。'),
        fields: [{ name: 'pattern', label: t('标题里的一段') }, { name: 'kind', label: t('对应'), options: [['seminar:cog', t('认知基础研讨会')], ['seminar:med', t('医疗研讨会')], ['seminar:fin', t('金融研讨会')], ['seminar:hum', t('人文社会研讨会')], ['lecture:', t('周日讲座')], ['council:', t('联席会议')], ['finance:', t('财务人事会议')]] }],
        run: (v) => { const [k, sem] = v.kind.split(':'); return rpc('save_calendar_title', { pattern: v.pattern, kind: k, seminar: sem || null }); } })}>{t('日历标题对照')}</button>}
      {director && <button className="ghost sm" onClick={() => setAct({ title: t('日历上视频会议的主持人'), label: t('保存'), hint: t('正则在中心日历上建日程时附飞书视频会议并开自动录制，主持人用这里指定的人；不指定的用排期的人。'),
        fields: [{ name: 'user', label: t('主持人'), required: false, value: vcOwner.id ?? '', options: [['', t('不指定（用排期的人）')], ...people.map((p): [string, string] => [p.id, p.name])] }], run: (v) => rpc('set_calendar_vc_owner', { user: v.user || null }) })}>{t('视频会议主持人')}{vcOwner.name ? t('（{name}）', { name: vcOwner.name }) : ''}</button>}
    </div>
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </>;
}

// 财务人事会议的排期规则（u 线 0572）：每周一次，与第一次同一个星期几；秘书岗和中心负责人设。
// 改日子后往后各场跟着改，不在新规则上的撤掉；日历上规则以外日子的旧重复日程不再读进来
export function FinanceSeries({ canRun }: { canRun: boolean }) {
  const { data, reload } = useViews<{ sr: Series[] }>({ sr: ['meeting_series'] }, 'finance-series');
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const r = data.sr.find((x) => x.kind === 'finance');
  return <>
    <p className="sub2">{r ? t('排期规则：{0}每周一次，{1} {2}，{minutes} 分钟，自 {3} 起{4}', { 0: r.active ? '' : t('（已停用）'), 1: WEEK[r.weekday], 2: r.start_time ?? t('时间未定'), minutes: r.minutes, 3: r.anchor.slice(0, 10), 4: r.next_on ? t('，下一次 {0}', { 0: r.next_on.slice(0, 10) }) : '' })
      : t('排期规则未设：以中心日历上标题含「财务人事会议」的日程为准。')}</p>
    {canRun && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="ghost sm" onClick={() => setAct({ title: t('财务人事会议的排期规则'), label: t('保存'),
      hint: t('按规则每周排一场，往后八周自动排出并写到中心日历。改了日子或时间的，往后没单独改过的各场跟着改，不在新规则上的撤掉并通知参会人；中心日历上规则以外日子的旧重复日程不再读进来，日历上别人建的日程请建的人自己删。节假日在排期表里单独取消或改期。'),
      fields: [{ name: 'anchor', label: t('某一次开会的日期（定星期几）'), type: 'date', value: r?.anchor.slice(0, 10) ?? '' }, { name: 'time', label: t('开始时间（北京时间）'), type: 'time', required: false, value: r?.start_time ?? '18:00' },
        { name: 'minutes', label: t('时长（分钟）'), type: 'number', value: String(r?.minutes ?? 60) }, { name: 'active', label: t('按规则排期'), type: 'check', value: String(r?.active ?? true) }],
      run: (v) => rpc('save_meeting_series', { kind: 'finance', anchor: v.anchor, time: v.time || null, minutes: v.minutes, title: null, active: v.active === 'true' }) })}>{t('排期规则')}</button></div>}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </>;
}

// 联席会议的飞书群：中心负责人从正则所在的群里选；联席会议的通知、签到卡片、现场卡片和散会小结只发这个群，不发全员大群（0287）。
// 没选群的，通知和签到卡片私信有表决权的成员和中心负责人，不发现场卡片
export function CouncilChat({ director }: { director: boolean }) {
  const { data, reload } = useViews<{ cal: { council_chat_id: string | null; council_chat_name: string | null }[]; chats: { id: string; name: string }[] }>({ cal: ['center_calendar'], chats: ['feishu_chat'] }, `council-chat-${director}`);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const c = data.cal[0];
  return <>
    <p className="sub2">{c?.council_chat_name ? t('联席会议通知（开会前 72 小时，附议程）、改期和取消通知、签到卡片、开会期间的现场卡片和散会小结只发到「{council_chat_name}」，不发全员大群。', { council_chat_name: c.council_chat_name })
      : t('还没有选联席会议的飞书群：联席会议通知、改期和取消通知、签到卡片改为私信有表决权的成员和中心负责人，不发全员大群；开会期间不发现场卡片。')}</p>
    {director && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="ghost sm" onClick={() => setAct({ title: t('联席会议的飞书群'), label: t('保存'),
      hint: t('列出的是正则（飞书应用）所在的群，每小时更新一次。要选的群不在列表里的，先在群设置里把正则加进群。'),
      fields: [{ name: 'chat', label: t('飞书群'), required: false, value: c?.council_chat_id ?? '', options: [['', t('不选（通知私信成员，不发现场卡片）')], ...data.chats.sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, x.name || t('（未命名的群）')])] }],
      run: (v) => rpc('set_council_chat', { chat: v.chat || null }) })}>{c?.council_chat_name ? t('换联席会议的群') : t('选联席会议的群')}</button></div>}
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
    <p className="sub2">{t('中心日历归中心负责人，正则自己的身份只能读、写不进去。授权一次后，正则以你的身份：写中心日历（新建、改、删日程，含重复日程的某一次，不发飞书自己的日程通知）； 建会时由你做视频会议的主持人并开自动录制；读你名下会议的妙记逐字稿。授权随时可以撤销。')}</p>
    {msg && <p className={`msg ${msg === 'ok' ? 'ok' : 'bad'}`}>{msg === 'ok' ? t('已授权。') : msg}</p>}
    {g && <p className="sub2">{on ? t('已授权') : g.status === 'error' ? t('授权已失效，请重新授权') : t('已撤销')}{tn('：飞书账号 {0}，授权于 {1}（北京时间）， 上次续期 {2}，访问令牌 {3} 到期{4}。', { 0: g.feishu_name ?? g.user_name ?? '—', 1: bjFull(g.granted_at), 2: bjFull(g.refreshed_at), 3: bjFull(g.access_expires_at), 4: g.refresh_expires_at ? t('，续期令牌 {0} 到期（每次续期都换新）', { 0: bjFull(g.refresh_expires_at) }) : '' })}
      {g.last_error && <><br />{t('上次出错：')}{g.last_error}</>}{g.scopes && <><br />{t('权限：')}{g.scopes}</>}</p>}
    <div className="actions" style={{ justifyContent: 'flex-start' }}>
      <a className="btn sm" href="/auth/feishu/grant">{on ? t('重新授权') : t('授权正则以你的身份管理中心日历和会议妙记')}</a>
      {on && <button className="ghost sm danger" onClick={() => setAct({ title: t('撤销授权'), label: t('撤销'), danger: true, hint: t('撤销后正则不再以你的身份办事：中心日历写不进去，你名下的妙记读不到。'),
        fields: [], run: () => rpc('director_grant_revoke', {}) })}>{t('撤销授权')}</button>}
    </div>
    {(data.ids?.[0]?.open_id_only ?? 0) > 0 && <p className="msg warn">{tn('有 {open_id_only} 位在岗成员的飞书编号只来自别的应用（{0}{1}），正则的私信发不到；请他们重新登录一次正则即可补上。', { open_id_only: data.ids[0].open_id_only, 0: data.ids[0].open_id_only_names.slice(0, 12).join(t('、')), 1: data.ids[0].open_id_only > 12 ? t(' 等') : '' })}{data.ids[0].cross_app_failed ? t('近七天因此发不出去的有 {cross_app_failed} 人。', { cross_app_failed: data.ids[0].cross_app_failed }) : ''}</p>}
    {on && <GrantTest />}
    {on && <CalendarRename />}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </>;
}

// 测试会（0256）：不建研讨会、讲座、联席会议（那些会发通知），以你的身份建一场「正则测试会（可忽略）」，试自动录制和妙记读取
interface GrantTest { id: string; created_at: string; starts_at: string; ends_at: string; meeting_url: string | null; status: 'failed' | 'created' | 'done' | 'gave_up' | 'deleted';
  on_calendar: boolean; minutes_owner: string | null; transcript_ok: boolean | null; transcript_len: number | null; transcript_head: string | null; steps: Record<string, string>; tries: number; checked_at: string | null }
const GT: Record<GrantTest['status'], string> = { failed: t('没建成'), created: t('已建，会后每 5 分钟查一次录制和妙记'), done: t('已取到逐字稿'), gave_up: t('开始后 3 小时没取到，不再查'), deleted: t('日程已删除') };
const STEP: [string, string][] = [['auth', t('授权')], ['create', t('建日程')], ['host', t('主持人与参会人')], ['list', t('找会议')], ['recording', t('录制')], ['meta', t('妙记')], ['transcript', t('逐字稿')], ['delete', t('删日程')], ['end', t('结束')]];
function GrantTest() {
  const { data, reload } = useViews<{ t: GrantTest[] }>({ t: ['grant_test_meeting'] }, 'grant-test');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = (f: () => Promise<unknown>) => { setBusy(true); setErr(''); f().then(reload).catch((e) => setErr((e as Error).message)).finally(() => setBusy(false)); };
  const tv = data ? [...data.t].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] : undefined;
  return <div style={{ marginTop: 10 }}>
    <p className="sub2">{t('测试会：以你的身份在中心日历上建一场 30 分钟、五分钟后开始的「正则测试会（可忽略）」，附飞书视频会议并开自动录制；不进排期、不发任何通知。 你进会、说几句话（一两分钟即可）、结束会议；会后中台每 5 分钟查一次录制和妙记，以你的身份读逐字稿，开始后 3 小时为止。')}</p>
    <div className="actions" style={{ justifyContent: 'flex-start' }}>
      <button className="sm ghost" disabled={busy} onClick={() => go(grantTestCreate)}>{t('建一场测试会')}</button>
      {tv?.meeting_url && tv.status !== 'deleted' && <a className="btn sm" href={tv.meeting_url} target="_blank" rel="noreferrer">{t('加入测试会')}</a>}
      {tv && tv.on_calendar && tv.status !== 'deleted' && <button className="sm ghost danger" disabled={busy} onClick={() => go(() => grantTestDelete(tv.id))}>{t('删除测试会日程')}</button>}
      <button className="sm ghost" onClick={reload}>{t('刷新')}</button>
    </div>
    {err && <p className="msg bad">{err}</p>}
    {tv && <p className="sub2">{bjFull(tv.starts_at)} {t('开始（北京时间）·')} {GT[tv.status]}{tv.tries ? t(' · 已查 {tries} 次，上次 {0}', { tries: tv.tries, 0: bjFull(tv.checked_at) }) : ''}
      {tv.minutes_owner && <><br />{t('妙记归：')}{tv.minutes_owner}</>}
      {tv.transcript_ok && <><br />{tn('逐字稿 {transcript_len} 字：', { transcript_len: tv.transcript_len })}{tv.transcript_head}</>}
      {STEP.filter(([k]) => tv.steps?.[k]).map(([k, n]) => <span key={k}><br />{n}{t('：')}{tv.steps[k]}</span>)}</p>}
  </div>;
}

// 中心日历上的日程改名（0260）：以你的身份只改标题，不发飞书通知；重复日程改日程本身，单独改过的那一次各改各的
interface Rename { id: string; from_title: string; to_title: string; status: 'queued' | 'done' | 'failed'; tries: number; results: { event_id: string; kind: string; ok: boolean; error?: string }[]; note: string | null; created_at: string }
function CalendarRename() {
  const { data, reload } = useViews<{ r: Rename[] }>({ r: ['calendar_rename'] }, 'calendar-rename');
  const [act, setAct] = useState<Act | null>(null);
  const rows = data ? [...data.r].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 8) : [];
  const ST: Record<Rename['status'], string> = { queued: t('排队中（每 5 分钟一轮）'), done: t('已改'), failed: t('改不成，不再试') };
  return <div style={{ marginTop: 10 }}>
    <p className="sub2">{t('中心日历上的日程改名：以你的身份，把标题正好是原标题的日程改成新标题（重复日程改日程本身，单独改过的那一次各改各的），只改标题，不发飞书通知。')}</p>
    <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm ghost" onClick={() => setAct({ title: t('中心日历上的日程改名'), label: t('排队'), hint: t('标题要与日历上的完全一样（含空格）。新标题须在「日历标题对照」里对得上，以后才按新标题读进来。'),
      fields: [{ name: 'from', label: t('原标题') }, { name: 'to', label: t('新标题') }], run: (v) => rpc('calendar_rename', { from: v.from, to: v.to }) })}>{t('日程改名')}</button></div>
    {rows.map((r) => <p key={r.id} className="sub2">{tn('「{from_title}」→「{to_title}」：', { from_title: r.from_title, to_title: r.to_title })}{ST[r.status]}{r.note ? t('，{note}', { note: r.note }) : ''}
      {r.results.filter((x) => x.event_id).map((x, i) => <span key={i}><br />{x.kind} {tn('{event_id}：', { event_id: x.event_id })}{x.ok ? t('已改') : x.error}</span>)}</p>)}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </div>;
}
