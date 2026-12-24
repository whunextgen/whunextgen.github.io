// 一个人的离开：在办的写到了哪一步、下一步等谁；下面是交接清单、离开后要收回的东西，再下面是以前的记录。
// 决定（同意或退回、登记 1v1）只在「首页 › 决定」办，这里只给入口。
import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Me } from '../../api';
import { can as has, day } from '../../ui';
import { t } from '../../i18n';
import { useToolbar } from '@/app/Toolbar';
import { Loading, notify } from '../kit';
import { Group, Note } from '../group';
import { ActHost, NavRow, type ListAct } from '../list';
import { Blank, Btn, Facts, PaneHead, SectionHead } from '../split';
import { Records } from './AssessPane';
import { LEAVE_KIND, askLeaveAct, cancelLeaveAct, registerAct, runLeaveAct } from './personActs';
import { tj, useRead, type Handover, type Leave, type PersonCard } from './data';

interface Exit { id: string; person_id: string; person_name: string; effective_on: string; state: string; handover_to: string | null; handover_to_name: string | null; internal_note: string | null; revision: number }
interface Item { title: string; href?: string | null }
interface Row9 { key: string; label: string; state: 'now' | 'open' | 'done' | 'none'; text: string | null; end_on: string | null; items: Item[] }
interface Check { left: boolean | null; open: number | null; rows: Row9[] }
interface Rest { id: string; person_id: string; person_name: string; title: string; status: string; note: string | null; can_do: boolean }
const act2 = (id: string | null, action: string, payload: unknown) => rpc('hr_action', { kind: 'handover', id, action, payload, revision: 0 });
const REST: Record<string, string> = { pending: t('待办'), done: t('已办结'), skipped: t('不必办') };
const line = 'flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0';

function next(x: Leave, talkDone: boolean, left: boolean): string {
  if (left) return t('人已离开，账号已停用。下面九样收干净、交接办完就办结。');
  if (x.state === 'draft') return t('已提出，等秘书登记。');
  if (x.state === 'pending') return x.kind === 'voluntary' ? t('等中心负责人确认。本人提出的，不需要 1v1。') : talkDone ? t('等中心负责人决定。') : t('等中心负责人和本人谈一次 1v1 后决定。');
  return t('已同意，{0} 自动办理。交接可以先办。', { 0: day(x.on) });
}

export function LeavePane({ me, card, can, why, setAct, reload, back }: { me: Me; card: PersonCard; can: (k: string) => boolean; why: (k: string) => string | null; setAct: (a: ListAct) => void; reload: () => void; back?: { label: string; href: string } }) {
  const p = card.person!, hr = has(me, 'hr.manage');
  const { data, reload: again } = useViews<{ exits: Exit[]; users: { id: string; name: string }[]; rest: Rest[] }>({ exits: ['hr_exit'], users: ['hr_option'], rest: ['leave_action'] });
  const chk = useRead<Check>('leave_check', { person: p.id });
  const all = () => { again(); reload(); chk.reload(); };
  const on = card.leave.find((x) => ['draft', 'pending', 'approved'].includes(x.state)), old = card.leave.filter((x) => x !== on);
  const last = on ?? (p.status === 'left' ? old[0] : undefined), ex = data?.exits.find((x) => x.id === last?.id), rest = (data?.rest ?? []).filter((x) => x.person_id === p.id);
  const users = (data?.users ?? []).map((u): [string, string] => [u.id, u.name]);
  const start = can('register_leave') ? <Btn onClick={() => setAct(registerAct(p, on))}>{on ? t('登记，送中心负责人确认') : t('登记离开')}</Btn> : can('request_leave') ? <Btn onClick={() => setAct(askLeaveAct)}>{t('提出离开')}</Btn> : undefined;
  const heir: ListAct = { title: t('指定{0}的消息接手人', { 0: p.name }), submitLabel: t('指定'), hint: t('账号停用后，发给本人的消息转给接手人。'), fields: [{ name: 'user', label: t('接手人'), options: users, value: ex?.handover_to ?? '' }], run: (v) => rpc('set_handover_receiver', { person: p.id, user: v.user }).then(all) };
  return <>
    <PaneHead title={t('离开')} back={back} actions={on && <>{can('hr_execute_person_exit') && <Btn onClick={() => setAct(runLeaveAct(p, on))}>{t('办理离开')}</Btn>}{on.state === 'draft' && start}{can('hr_cancel_exit') && <Btn onClick={() => setAct(cancelLeaveAct(p, on))}>{t('撤销登记')}</Btn>}</>} />
    {!last ? <Blank action={start}>{p.status === 'left' ? t('没有离开记录，是直接补录的。') : t('没有在办的离开。')}</Blank> : <>
      {on && <Note className="mb-3" title={next(on, can('decide_center'), p.status === 'left')}>{me.role === 'director' && card.decision && <a className="text-brand hover:underline" href={`#/decide/${card.decision.id}`}>{why('decide_center') && !can('decide_center') ? t('去登记 1v1') : t('去决定')}</a>}{on.problem && t('到期没有办成：{0}', { 0: on.problem })}</Note>}
      <Facts rows={[[t('进度'), p.status === 'left' && last.state === 'approved' ? t('还没办结') : t(last.label)], [t('情形'), LEAVE_KIND[last.kind] ?? t('其他')], [t('离开日期'), day(last.on)], [t('原因'), last.reason], [t('内部说明'), hr && ex?.internal_note], [t('经办'), last.owner],
        [t('消息接手人'), (hr || ex?.handover_to_name) && <span className="flex flex-wrap items-center gap-2">{ex?.handover_to_name ?? t('没有指定')}{hr && <button type="button" className="text-brand hover:underline" onClick={() => setAct(heir)}>{ex?.handover_to ? t('换人') : t('指定')}</button>}</span>], [t('办结说明'), last.done_note && t(last.done_note)]]} />
      {['pending', 'approved', 'completed'].includes(last.state) && chk.data && chk.data.rows.length > 0 && <Nine data={chk.data} on={last.on} act={hr && ex && last.state === 'approved' && chk.data.left ? <Btn onClick={() => rpc('hr_action', { kind: 'exit', id: last.id, action: 'verify', payload: {}, revision: ex.revision }).then(() => { all(); notify.ok(t('已办结')); }).catch(notify.err)}>{t('核对并办结')}</Btn> : undefined} />}
      {['pending', 'approved', 'completed'].includes(last.state) && <Handovers me={me} rows={last.handover} exit={last.id} hr={hr && last.state !== 'completed'} users={users} setAct={setAct} reload={all} />}
      {rest.length > 0 && <RestList rows={rest} setAct={setAct} reload={all} />}</>}
    {old.filter((x) => x !== last).length > 0 && <><SectionHead>{t('以前的记录')}</SectionHead><Group>{old.filter((x) => x !== last).map((x) => <NavRow key={x.id} title={t('{0} 离开', { 0: day(x.on) })} sub={[LEAVE_KIND[x.kind], x.reason].filter(Boolean).join(' · ')} value={t(x.label)} />)}</Group></>}
  </>;
}

// 九样：离开当天一起写止日、收回。生效前写现在的情形，生效后写哪一样还没有收干净；没有这一样的不列
function Nine({ data, on, act }: { data: Check; on: string; act?: ReactNode }) {
  const rows = data.rows.filter((r) => r.state !== 'none');
  const note = data.left ? (data.open ? t('还有 {n} 样没有收干净', { n: data.open }) : t('都收干净了')) : t('{0} 办理时一起止', { 0: day(on) });
  return <><SectionHead note={note} actions={act}>{t('收回情况')}</SectionHead><Group>{rows.map((r) => <div key={r.key} className="flex min-h-12 items-start gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0">
    <span className="w-20 shrink-0 text-sub text-muted-foreground">{t(r.label)}</span>
    <span className="flex min-w-0 flex-1 flex-col gap-x-3 sm:flex-row"><span className="min-w-0 flex-1 text-body">{r.text && <span className="block break-words">{tj(r.text)}</span>}{r.items.map((x, i) => (x.href ? <a key={i} className="block break-words hover:text-brand" href={x.href}>{x.title}</a> : <span key={i} className="block break-words">{x.title}</span>))}</span>
    <span className={r.state === 'open' ? 'shrink-0 text-sub font-medium' : 'shrink-0 text-sub text-muted-foreground'}>{r.state === 'open' ? t('还没收') : r.state === 'done' ? (r.end_on ? t('止于 {0}', { 0: day(r.end_on) }) : t('已收')) : ''}</span></span></div>)}</Group></>;
}

function Handovers({ me, rows, exit, hr, users, setAct, reload }: { me: Me; rows: Handover[]; exit: string; hr: boolean; users: [string, string][]; setAct: (a: ListAct) => void; reload: () => void }) {
  const add: ListAct = { title: t('加一项交接'), submitLabel: t('加上'), fields: [{ name: 'title', label: t('交接什么（工作、资产、账号……）') }, { name: 'assignee_id', label: t('谁接手'), options: users }], run: (v) => act2(null, 'create', { exit_id: exit, ...v }).then(reload) };
  return <><SectionHead note={rows.length ? t('办好 {n} 项，共 {m} 项', { n: rows.filter((h) => h.done).length, m: rows.length }) : undefined} actions={hr && <Btn onClick={() => setAct(add)}>{t('加一项')}</Btn>}>{t('交接清单')}</SectionHead>
    {rows.length === 0 ? <Blank>{t('没有要交接的事。')}</Blank> : <Group>{rows.map((h) => <div key={h.id} className={line}><span className="min-w-48 flex-1"><span className="block text-body">{h.title}</span><span className="block text-small text-muted-foreground">{[h.assignee ?? t('还没指定接手人'), h.done ? t('已完成') : t('待办'), h.note].filter(Boolean).join(' · ')}</span></span>
      {!h.done && <span className="flex gap-2">{hr && <Btn onClick={() => setAct({ title: h.assignee ? t('换接手人') : t('指定接手人'), submitLabel: t('保存'), hint: h.title, fields: [{ name: 'assignee_id', label: t('接手人'), options: users, value: h.assignee_id ?? '' }], run: (v) => act2(h.id, 'assign', v).then(reload) })}>{h.assignee ? t('换人') : t('指定接手人')}</Btn>}
        {h.assignee_id === me.id && <Btn onClick={() => setAct(finish(h, reload))}>{t('完成交接')}</Btn>}</span>}</div>)}</Group>}</>;
}
const finish = (h: { id: string; title: string }, reload: () => void): ListAct => ({ title: t('完成交接'), submitLabel: t('完成交接'), hint: h.title, fields: [{ name: 'note', label: t('完成情况'), type: 'area' }], run: (v) => act2(h.id, 'complete', v).then(() => { reload(); notify.ok(t('已完成')); }) });

function RestList({ rows, setAct, reload }: { rows: Rest[]; setAct: (a: ListAct) => void; reload: () => void }) {
  const end = (x: Rest, done: boolean): ListAct => ({ title: done ? t('已经收回？') : t('不必办'), submitLabel: done ? t('办结') : t('不必办'), hint: x.title, fields: [{ name: 'note', label: done ? t('说明') : t('原因'), required: !done }], run: (v) => rpc('leave_action_done', { id: x.id, done, note: v.note }).then(reload) });
  return <><SectionHead>{t('离开后要收回的')}</SectionHead><Group>{rows.map((x) => <div key={x.id} className={line}><span className="min-w-48 flex-1"><span className="block text-body">{x.title}</span><span className="block text-small text-muted-foreground">{[REST[x.status] ?? x.status, x.note].filter(Boolean).join(' · ')}</span></span>
    {x.status === 'pending' && x.can_do && <span className="flex gap-2"><Btn onClick={() => setAct(end(x, true))}>{t('已收回')}</Btn><Btn onClick={() => setAct(end(x, false))}>{t('不必办')}</Btn></span>}</div>)}</Group></>;
}

// 不看人员的人，手上有某个人的交接、收回或评价要办：只列自己要办的
export function MyShare({ id, pane, me }: { id: string; pane: 'leave' | 'assess'; me: Me }) {
  const { data, error, reload } = useViews<{ exits: Exit[]; hand: (Handover & { exit_id: string })[]; rest: Rest[]; rec: { id: string; person_id: string; person_name: string }[] }>({ exits: ['hr_exit'], hand: ['hr_handover'], rest: ['leave_action'], rec: ['hr_record'] });
  const [act, setAct] = useState<ListAct | null>(null);
  const ex = data?.exits.find((x) => x.id === id || x.person_id === id), pid = ex?.person_id ?? id, rec = data?.rec.find((x) => x.id === id || x.person_id === id);
  const mine = (data?.hand ?? []).filter((h) => h.exit_id === ex?.id && h.assignee_id === me.id), rest = (data?.rest ?? []).filter((x) => x.person_id === pid && x.can_do);
  const name = ex?.person_name ?? rest[0]?.person_name ?? rec?.person_name;
  useToolbar({ title: name ? (pane === 'leave' ? t('{0}的交接', { 0: name }) : t('{0}的评价', { 0: name })) : t('交接'), back: { label: t('首页'), href: '#/' } }, [name, pane]);
  if (!data) return <Loading error={error} />;
  const body = pane === 'assess' ? rec && <Records me={me} pid={rec.person_id} name={rec.person_name} hr={false} only={rec.id} setAct={setAct} reload={reload} />
    : (mine.length > 0 || rest.length > 0) && <>{ex && <p className="px-1 text-sub text-muted-foreground">{t('{0} 离开。', { 0: day(ex.effective_on) })}</p>}{mine.length > 0 && <Handovers me={me} rows={mine} exit={ex!.id} hr={false} users={[]} setAct={setAct} reload={reload} />}{rest.length > 0 && <RestList rows={rest} setAct={setAct} reload={reload} />}</>;
  return <div className="mx-auto max-w-[880px] pt-4 pb-8">{body || <Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{t('这里没有等你办的事。你的账号看不到别人的档案。')}</Blank>}<ActHost act={act} onClose={() => setAct(null)} onDone={reload} /></div>;
}
