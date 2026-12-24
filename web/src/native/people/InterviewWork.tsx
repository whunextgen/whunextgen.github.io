// 一场面试的办理：先写等谁，这一步能办的都是按钮；时间定好以前改时间的在「各人选的时间」，定好以后收成一个「改时间」；退回和关闭在「每一步的记录」。
// 申请人页「面试」一段、面试官从待办进来的单独一页（alone）共用；「我的面试」是名单。动作、条件和权限与原来相同，都由服务端再判一次。
import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Me } from '../../api';
import { can } from '../../ui';
import { t } from '../../i18n';
import { useToolbar } from '@/app/Toolbar';
import { Legacy } from '@/components/legacy';
import { CollectionLinkDialog } from '../../pages/hr/CollectionLinkDialog';
import { ScheduleDialog } from '../../pages/hr/ScheduleDialog';
import { STAGES, stageDone } from '../../pages/hr/RecruitTimeline';
import { KIND, STATE, call, f, label, options, type Row } from '../../pages/hr/shared';
import { Loading, notify } from '../kit';
import { Group, GroupRow, Note } from '../group';
import { ActHost, NavRow, Primary, type ListAct } from '../list';
import { Blank, Btn, Facts, MenuButton, SectionHead } from '../split';
import { when } from './RecruitPage';
import { bothTimes, localTimes, type Place } from '../../localTime';
import { candHref, personHref } from './data';

interface Data extends Record<string, unknown[]> { apps: Row[]; users: Row[]; scores: Row[]; approvals: Row[]; templates: Row[]; inbox: Row[]; timeline: Row[]; settings: Row[]; replacement: Row[]; refusals: Row[] }
interface Do { label: string; act?: ListAct; run?: () => Promise<unknown>; open?: () => void; ghost?: boolean; at?: 'time' | 'step'; disabled?: boolean }
const DIMS = ['准备程度', '专业基础', '研究思路', '沟通表达'];
const bj = (v: string | number) => new Date(+new Date(v) + 8 * 3600e3).toISOString().slice(0, 16);
// 北京时间的起止；places 里有钟点不同的城市，把当地时间接在后面
const span = (a: string | null, b: string | null, places?: Place[], sep?: string) => (a ? bothTimes(a, places, `${when(a)}${b ? `–${bj(b).slice(11)}` : ''}`, b, sep) : '');
const placesOf = (a: Row, round: 'first' | 'second') => (a.places?.[round] ?? []) as Place[];

// 现在停在哪一步、等谁
const waitText = (s: string): string => ({
  new: t('还没有发邀约。'), collecting: t('等本人选时间。'), direction_pending: t('本人已填好时间，等分派面试官。'), judge1: t('等第一位面试官选时间。'), judge2: t('等第二位面试官选时间。'),
  hr_confirm: t('两位面试官的时间都有了，等确认一面时间。'), scheduled: t('一面已经定好，等面试官交评分。'), scoring: t('等面试官交评分。'), first_approval: t('评分齐了，等确认进不进二面。'),
  second: t('在办二面。'), result_pending: t('没有通过，等通知本人结果。'), onboarding: t('二面通过，可以送中心负责人决定。'), replacement_pending: t('面试官没有合适的时间，要换一位。'), completed: t('已经办完。'), rejected: t('没有通过。') } as Record<string, string>)[s] ?? '';

export function InterviewWork({ me, id, onDone, alone, facts }: { me: Me; id: string; onDone?: () => void; alone?: boolean; facts?: ReactNode }) {
  const { data, error, reload: again } = useViews<Data>({ apps: ['hr_application'], users: ['hr_option'], scores: ['hr_score'], approvals: ['hr_approval'], templates: ['hr_template'], inbox: ['hr_inbox'], timeline: ['hr_timeline'],
    settings: ['hr_recruit_settings'], replacement: ['hr_replacement_option'], refusals: ['hr_interview_refusal_balance'] });
  const reload = () => { again(); onDone?.(); };
  const [act, setAct] = useState<ListAct | null>(null), [slot, setSlot] = useState<'collect' | 'first_slots' | 'second_slots' | null>(null), [link, setLink] = useState(''), [log, setLog] = useState(false);
  const app = data?.apps.find((x) => x.id === id), mine = data?.scores.find((s) => s.application_id === id && s.judge_id === me.id);
  const acts = app && data ? doable() : [], main = acts.filter((x) => !x.ghost), rest = acts.filter((x) => x.ghost && !x.at), placed = (k: Do['at']) => acts.filter((x) => x.ghost && x.at === k).map((x) => <Btn key={x.label} disabled={x.disabled} onClick={() => fire(x)}>{x.label}</Btn>);
  const fire = (x: Do) => (x.open ? x.open() : x.act ? setAct(x.act) : x.run!().then(reload).catch(notify.err));
  if (!data) return <Loading error={error} />;
  if (!app) return <Blank action={<Btn href="#/recruit/mine">{t('我的面试')}</Btn>}>{t('没有这场面试，或你不是这一场的面试官。')}</Blank>;

  function doable(): Do[] {
    const a = app!, d = data!, mgr = can(me, 'hr.manage'), s: string = a.state, at = (...xs: string[]) => xs.includes(s), judge = (s === 'judge1' && a.judge1_id === me.id) || (s === 'judge2' && a.judge2_id === me.id);
    const send = (title: string, action: string, submitLabel: string, fields: ListAct['fields'] = [], hint?: string): ListAct => ({ title, submitLabel, hint, fields, run: (v) => call('application', a.id, action, v, a.revision) });
    const now = (action: string) => () => call('application', a.id, action, {}, a.revision);
    const time2 = (second: boolean): ListAct => {
      const free = (a.second_slots ?? []) as Row[], first = second ? a.second_start : free[0]?.start, st = first ? bj(first) : bj(Date.now() + 24 * 3600e3).slice(0, 10) + 'T14:00';
      const end = second && a.second_end ? bj(a.second_end).slice(11) : bj(+new Date(`${st}:00+08:00`) + (a.duration ?? 30) * 60e3).slice(11);
      return { title: second ? t('安排二面时间') : t('确认一面时间'), submitLabel: t('确认时间'), hint: second ? t('线上面试，北京时间。') : t('线上面试，北京时间，{n} 分钟。两位面试官都有空的时间：{0}', { n: a.duration, 0: free.map((x) => span(x.start, x.end, placesOf(a, 'first'))).join(t('；')) || t('没有') }),
        fields: [f('date', t('日期'), { type: 'date', value: st.slice(0, 10) }), f('start', t('开始时间'), { type: 'time', value: st.slice(11) }), ...(second ? [f('end', t('结束时间'), { type: 'time', value: end }), f('note', t('线上会议安排（选填）'), { value: a.second_meeting_note ?? '', required: false })] : [])],
        extra: (v) => { const far = localTimes(v.date && v.start ? `${v.date}T${v.start}:00+08:00` : null, placesOf(a, second ? 'second' : 'first'), second && v.end ? `${v.date}T${v.end}:00+08:00` : null); return far.length > 0 && <p className="mt-3 text-sub text-muted-foreground" role="status">{t('当地时间：{0}', { 0: far.join(t('；')) })}</p>; },
        run: (v) => { const x = new Date(`${v.date}T${v.start}:00+08:00`), y = second ? new Date(`${v.date}T${v.end}:00+08:00`) : new Date(+x + a.duration * 60e3);
          if (!second && !free.some((z) => +new Date(z.start) <= +x && +new Date(z.end) >= +y)) throw new Error(t('这个时间不在两位面试官都有空的范围里'));
          return call('application', a.id, second ? 'second_schedule' : 'confirm', { start: x.toISOString(), end: y.toISOString(), note: v.note ?? '' }, a.revision); } };
    };
    const score = (): ListAct => ({ title: mine ? t('修改我的评分') : t('交评分'), submitLabel: t('提交'), hint: t('两位的评分收齐以前互相看不到；进入二面以前都可以改。'),
      fields: [...DIMS.map((k) => f(k, t('{k}（1–5）', { k: t(k) }), { type: 'number', value: String(mine?.dimensions?.[k] ?? '') })), f('overall', t('综合分（1–5）'), { type: 'number', value: String(mine?.overall ?? '') }),
        ...(['master', 'intern'].includes(a.kind) ? [f('bonus', t('加分（0–5）'), { type: 'number', value: String(mine?.bonus ?? 0) })] : []), f('reason', t('评价依据'), { type: 'area', value: mine?.reason ?? '' })],
      run: (v) => call('score', null, 'submit', { application_id: a.id, overall: Number(v.overall), bonus: Number(v.bonus || 0), dimensions: Object.fromEntries(DIMS.map((k) => [k, Number(v[k])])), reason: v.reason }) });
    const left = d.refusals[0]?.remaining ?? 0, out: (Do | false)[] = [
      // 进不进二面
      ...d.approvals.filter((x) => x.object_id === a.id && x.state === 'pending' && (x.approver_id === me.id || (mgr && x.stage === 'first'))).flatMap((x): Do[] => ([['approved', x.stage === 'first' ? t('进入二面') : t('批准')], ['rejected', x.stage === 'first' ? t('不进二面') : t('拒绝')], ['returned', t('退回补充')]] as const)
        .filter(([k]) => x.approver_id === me.id || k === 'approved').map(([k, l]) => ({ label: l, ghost: k !== 'approved', act: { title: `${l} · ${a.candidate_name}`, submitLabel: l, fields: [f('note', t('备注（选填）'), { type: 'area', required: false })], run: (v) => call('approval', x.id, 'decide', { decision: k, note: v.note }, x.revision) } }))),
      mgr && at('replacement_pending') && { label: t('换面试官'), act: send(t('换面试官'), 'replace_interviewer', t('换成这位'), [f('judge_id', t('这个方向的面试官'), { options: options(d.replacement.filter((r) => r.application_id === a.id).sort((x, y) => x.priority - y.priority || Number(y.volunteered) - Number(x.volunteered) || x.name.localeCompare(y.name, 'zh-CN'))) })]) },
      judge && { label: t('选我有空的时间'), open: () => setSlot(s === 'judge1' ? 'first_slots' : 'second_slots') },
      mgr && at('direction_pending') && { label: t('分派面试官'), run: () => rpc('hr_dispatch_direction', { id: a.id }) },
      mgr && a.pause_invite && at('new', 'collecting') && { label: t('解除暂停'), act: send(t('解除这一份的邀约暂停'), 'resume', t('解除'), [f('note', t('原因'))]) },
      mgr && !a.pause_invite && at('new', 'collecting', 'judge1', 'judge2', 'hr_confirm', 'scheduled', 'direction_pending') && { label: at('new', 'collecting') ? t('生成选时间的链接') : t('重新收集：生成新链接'), ghost: !at('new', 'collecting'), at: 'time',
        act: { title: t('生成选时间的链接？'), submitLabel: t('生成链接'), hint: t('链接由你转给本人，不用登录就能选方向和时间，用一次就关闭；原来的链接马上失效。'), fields: [], run: async () => { const b = await rpc('hr_create_collection', { id: a.id }) as { token: string }; setLink(`${location.origin}/#/hr-form/${b.token}`); } } },
      mgr && at('hr_confirm') && { label: t('确认一面时间'), act: time2(false) },
      at('scheduled', 'scoring', 'first_approval') && [a.judge1_id, a.judge2_id].includes(me.id) && { label: mine ? t('修改我的评分') : t('交评分'), ghost: !!mine, act: score() },
      s === 'second' && !a.second_finished_at && a.second_manager_id === me.id && { label: a.second_start ? t('改二面时间') : t('安排二面时间'), ghost: !!a.second_start, act: time2(true) },
      s === 'second' && !!a.second_start && !a.second_finished_at && [a.owner_id, a.second_manager_id, a.approver_id].includes(me.id) && { label: t('二面已结束'), act: send(t('二面已经结束？'), 'second_finish', t('已结束'), [], t('确认后由老师或二面协调人写结果。')) },
      s === 'second' && !!a.second_finished_at && [a.second_manager_id, a.approver_id].includes(me.id) && { label: t('写二面结果'), act: send(t('二面结果'), 'second_conclusion', t('提交结果'), [f('result', t('结果'), { type: 'radio', options: [['pass', t('通过')], ['fail', t('不通过')]] })], t('通过的自动送中心负责人决定录用；不通过的由经办人通知本人。')) },
      s === 'result_pending' && a.owner_id === me.id && { label: t('已通知本人'), act: send(t('已经把结果告诉本人？'), 'announce_result', t('已通知'), [], t('登记后这场面试结束，申请人转为不录用。')) },
      s === 'second' && a.owner_id === me.id && !a.second_finished_at && { label: t('二面已准备好'), ghost: true, run: now('prepare_second') },
      d.inbox.some((w) => w.object_id === a.id && w.text === '初面开始提醒' && w.assignee_id === me.id && w.state === 'open') && { label: t('知道了（面试提醒）'), ghost: true, run: now('ack_reminder') },
      !!a.interview_intent && judge && { label: t('不面这一场'), ghost: true, disabled: !left, act: send(t('不面这一场？'), 'refuse_interview', t('用一张拒绝卡'), [], t('换另一位面试官。拒绝卡还剩 {0} 张。', { 0: left })) },
      !!a.interview_intent && judge && { label: t('因私人关系回避'), ghost: true, act: send(t('因私人关系回避？'), 'recuse_interview', t('申请回避'), [], t('不用拒绝卡，换另一位面试官。')) },
      mgr && at('scheduled', 'scoring', 'first_approval') && { label: t('催没交的评分'), ghost: true, run: () => now('urge_scores')().then(() => notify.ok(t('已催'))) },
      mgr && !a.pause_invite && at('new', 'collecting') && { label: t('登记已自己发过邀约'), ghost: true, at: 'time', act: send(t('登记已自己发过邀约'), 'invite', t('登记'), [f('template_id', t('用的模板'), { options: options(d.templates) }), f('note', t('什么时候、怎么发的'), { type: 'area' })]) },
      mgr && !a.pause_invite && at('new', 'collecting', 'judge1', 'judge2', 'hr_confirm', 'scheduled', 'direction_pending') && { label: t('替本人填时间'), ghost: true, at: 'time', open: () => setSlot('collect') },
      mgr && !a.pause_invite && at('new', 'collecting', 'judge1', 'judge2', 'hr_confirm', 'scheduled', 'direction_pending') && { label: t('作废选时间的链接'), ghost: true, at: 'time', act: { title: t('作废选时间的链接？'), submitLabel: t('作废'), hint: t('本人手里的链接马上打不开。'), fields: [], run: () => rpc('hr_revoke_collection', { id: a.id }) } },
      mgr && !a.closed_at && !at('new', 'completed') && { label: t('退回到前面一步'), ghost: true, at: 'step', act: send(t('退回到前面一步'), 'rollback', t('退回'), [f('target', t('退到'), { options: [['collecting', t('重新收集时间')], ['judge1', t('第一位面试官选时间')], ['judge2', t('第二位面试官选时间')], ['hr_confirm', t('确认一面时间')], ['scoring', t('重新评分')], ['second', t('重新办二面')]] }), f('note', t('备注（选填）'), { required: false })]) },
      mgr && !!a.interview_intent && at('direction_pending', 'replacement_pending') && { label: t('凑不齐面试官，不录用'), ghost: true, act: send(t('凑不齐面试官，不录用？'), 'insufficient_interviewers', t('不录用'), [], t('这场面试结束。')) },
      mgr && !a.closed_at && !at('rejected', 'completed') && { label: t('关闭这场面试'), ghost: true, at: 'step', act: { title: t('关闭这场面试？'), submitLabel: t('关闭'), danger: true, hint: t('选时间的链接失效，待办和还没发出的邀约取消；已经发出的邮件收不回。评分和记录都留着。'), fields: [f('note', t('原因（选填）'), { type: 'area', required: false })], run: (v) => rpc('hr_close_interview', { id: a.id, revision: a.revision, note: v.note }) } },
    ];
    return out.filter((x): x is Do => !!x);
  }

  const notes = [[t('本人'), app.candidate_note], [t('第一位面试官'), app.first_note], [t('第二位面试官'), app.second_note], [t('要换面试官'), app.replacement_stage && (app.replacement_note || t('没有合适的时间'))]] as [string, string][];
  const slots = [[t('本人'), app.slots], [t('第一位面试官'), app.first_slots], [t('第二位面试官'), app.second_slots]] as [string, Row[] | null][];
  const buttons = <>{main.slice(alone ? 1 : 0).map((x) => <Btn key={x.label} disabled={x.disabled} onClick={() => fire(x)}>{x.label}</Btn>)}
    {rest.map((x) => <Btn key={x.label} disabled={x.disabled} onClick={() => fire(x)}>{x.label}</Btn>)}</>;
  const steps = placed('step'), fixed = !!app.confirmed_start, times = fixed ? [] : placed('time'), change = fixed ? acts.filter((x) => x.at === 'time') : [];
  return <>
    {alone && <AloneBar name={app.candidate_name} label={main[0]?.label} onClick={() => fire(main[0])} />}
    <Note title={app.closed_at ? t('这场面试已经关闭。') : waitText(app.state)}>{(alone ? main.length > 1 : main.length > 0) || rest.length > 0 || change.length > 0 ? <span className="mt-2 flex flex-wrap gap-2">{buttons}<MenuButton label={t('改时间')} acts={change.map((x) => ({ label: x.label, onClick: () => fire(x) }))} /></span> : undefined}</Note>
    {facts}
    {alone && <><Facts className="mt-4" rows={[[t('申请岗位'), KIND[app.kind]], [t('方向'), app.direction], [t('进组目标'), app.interview_intent === 'lead' ? t('独立牵头项目') : app.interview_intent === 'learn' ? t('先跟随项目学习') : ''], [t('邮箱'), app.email], [t('材料'), /^人才库档案/.test(app.material_ref ?? '') ? '' : app.material_ref],
      [t('面试官'), [app.judge1_id, app.judge2_id].filter(Boolean).map((x: string) => label(data.users, x)).join(t('、'))], [t('一面'), span(app.confirmed_start, app.confirmed_end, placesOf(app, 'first'), '\n')], [t('二面'), span(app.second_start, app.second_end, placesOf(app, 'second'), '\n')], [t('二面老师'), app.approver_id && label(data.users, app.approver_id)], [t('二面安排'), app.second_meeting_note]]} />
      {data.scores.some((s) => s.application_id === id) && <><SectionHead note={t('{n} 份', { n: data.scores.filter((s) => s.application_id === id).length })}>{t('一面评分')}</SectionHead><Group>{data.scores.filter((s) => s.application_id === id).map((s) => <GroupRow key={s.id} className="items-start">
        <span className="min-w-0 flex-1"><span className="block text-body">{label(data.users, s.judge_id)}</span><span className="block text-small text-muted-foreground">{Object.entries(s.dimensions ?? {}).map(([k, v]) => `${t(k)} ${v}`).join(' · ')}{Number(s.bonus) > 0 && ` · ${t('加分 {0}', { 0: s.bonus })}`}</span>{s.reason && <span className="block text-sub whitespace-pre-wrap text-muted-foreground">{s.reason}</span>}</span>
        <b className="text-title font-semibold tabular-nums">{Number(s.overall)}</b></GroupRow>)}</Group></>}</>}
    <Waiting key={`${app.id}:${app.revision}`} id={app.id} me={me} />
    {notes.some(([, x]) => x) && <><SectionHead>{t('备注')}</SectionHead><Facts rows={notes} /></>}
    {(slots.some(([, x]) => x?.length) || times.length > 0) && <><SectionHead actions={times.length > 0 && times}>{t('各人选的时间')}</SectionHead>{slots.some(([, x]) => x?.length) ? <Facts rows={slots.map(([k, x]) => [k, x?.map((s) => span(s.start, s.end, placesOf(app, 'first'))).join('\n')])} /> : <Blank>{t('还没有人选时间。')}</Blank>}</>}
    <SectionHead actions={<>{steps}<Btn onClick={() => setLog(!log)}>{log ? t('收起') : t('展开')}</Btn></>}>{t('每一步的记录')}</SectionHead>
    {log && <Group>{STAGES.map((n) => { const xs = data.timeline.filter((e) => e.application_id === app.id && n.actions.includes(e.action)).sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)));
        return <GroupRow key={n.label} className="items-start"><span className={xs.length ? 'min-w-0 flex-1' : 'min-w-0 flex-1 text-muted-foreground'}><span className="block">{n.label}</span>{xs.map((e) => <span key={e.id} className="block text-small text-muted-foreground">{when(e.created_at)} {stageDone(e)}</span>)}</span>
          <span className="shrink-0 text-small text-muted-foreground">{n.states.includes(app.state) && !app.closed_at ? t('现在') : xs.length ? t('办过') : ''}</span></GroupRow>; })}</Group>}
    {app.state === 'completed' && app.person_id && <div className="mt-3"><Btn href={personHref(app.person_id, 'onboarding')}>{t('看入职办理')}</Btn></div>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    {link && <Legacy><CollectionLinkDialog link={link} onClose={() => setLink('')} /></Legacy>}
    {slot && <Legacy><ScheduleDialog app={app} trial={!!data.settings[0]?.intent_trial} stage={slot} onClose={() => setSlot(null)} onSaved={reload} /></Legacy>}
  </>;
}

// 单独一页时才有自己的工具栏；申请人页里的由那一页写
function AloneBar({ name, label: l, onClick }: { name: string; label?: string; onClick: () => void }) {
  useToolbar({ title: name, back: { label: t('我的面试'), href: '#/recruit/mine' }, primary: l ? <Primary onClick={onClick}>{l}</Primary> : undefined }, [name, l]);
  return null;
}

// 在等谁：催一下由正则私信，同一件事 10 分钟内只能催一次
function Waiting({ id, me }: { id: string; me: Me }) {
  const { data, reload } = useViews<{ items: Row[] }>({ items: ['hr_pending_work', { object_kind: 'application', object_id: id }] }, id), [busy, setBusy] = useState('');
  const rows = (data?.items ?? []).filter((x) => x.assignee_id !== me.id);
  if (!can(me, 'hr.manage') || !rows.length) return null;
  return <><SectionHead>{t('在等谁')}</SectionHead><Group>{rows.map((w) => <GroupRow key={w.id}><span className="min-w-0 flex-1"><span className="block">{w.assignee_name}</span><span className="block text-small text-muted-foreground">{t(w.text)}</span></span>
    <Btn disabled={!!busy} onClick={() => { setBusy(w.id); rpc('hr_urge_work', { id: w.id }).then((r) => { notify.ok(t('已催{assignee}', { assignee: (r as Row).assignee })); reload(); }).catch(notify.err).finally(() => setBusy('')); }}>{t('催一下')}</Btn></GroupRow>)}</Group></>;
}

// 我的面试：要我面的几场，和可以主动申请的
export function MyInterviews({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ apps: Row[]; open: Row[] }>({ apps: ['hr_application'], open: ['hr_interview_opportunity'] });
  if (!data) return <Loading error={error} />;
  const mine = data.apps.filter((x) => [x.judge1_id, x.judge2_id, x.second_manager_id, x.approver_id, x.owner_id].includes(me.id)).sort((a, b) => Number(!!a.closed_at) - Number(!!b.closed_at) || String(b.created_at).localeCompare(String(a.created_at)));
  const apply = (x: Row) => rpc('hr_volunteer_interview', { id: x.application_id }).then(() => { reload(); notify.ok(t('已申请')); }).catch(notify.err);
  return <>
    {mine.length ? <Group>{mine.map((x) => <NavRow key={x.id} strong title={x.candidate_name} sub={[KIND[x.kind], x.direction, x.confirmed_start && !x.second_start ? t('一面 {0}', { 0: bothTimes(x.confirmed_start, placesOf(x, 'first'), when(x.confirmed_start)) }) : x.second_start && t('二面 {0}', { 0: bothTimes(x.second_start, placesOf(x, 'second'), when(x.second_start)) })].filter(Boolean).join(' · ')} value={x.closed_at ? t('已关闭') : STATE[x.state]} href={candHref(x.id, 'interview')} />)}</Group>
      : <Blank action={<Btn href="#/recruit/calendar">{t('看面试日历')}</Btn>}>{t('没有要你面的。')}</Blank>}
    {data.open.length > 0 && <><SectionHead>{t('可以主动申请的')}</SectionHead><Group>{data.open.map((x) => <GroupRow key={x.application_id}><span className="min-w-0 flex-1"><span className="block">{x.direction}</span><span className="block text-small text-muted-foreground">{x.interview_intent === 'lead' ? t('独立牵头项目') : t('先跟随项目学习')}</span></span>
      <Btn disabled={x.volunteered} onClick={() => apply(x)}>{x.volunteered ? t('已申请') : t('申请当面试官')}</Btn></GroupRow>)}</Group></>}
  </>;
}
