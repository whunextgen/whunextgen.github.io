// 一个人的离开：生效前写等谁、哪天办；下面是还没收的和已收的两张表，再下面是以前的记录。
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
interface Item { title: string; href?: string | null; kind?: 'action' | 'aldine' | 'handover'; id?: string; can?: boolean; by?: string; who?: string; who_id?: string }
interface Row9 { key: string; label: string; state: 'now' | 'open' | 'done' | 'none'; text: string | null; end_on: string | null; items: Item[] }
interface Check { left: boolean | null; open: number | null; rows: Row9[] }
interface Rest { id: string; person_id: string; person_name: string; title: string; status: string; note: string | null; can_do: boolean }
// 这一件找谁办：写现在有权办的人的姓名；一个都没有的由中心负责人收回；程序自己办的写明
const byWhom = (by: string | undefined, key: string) => (by ? t('由{0}办', { 0: by }) : by === '' ? t('现在没有人能办，由中心负责人收回') : key === 'account' && t('由系统自动办'));
const act2 = (id: string | null, action: string, payload: unknown) => rpc('hr_action', { kind: 'handover', id, action, payload, revision: 0 });
const line = 'flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0';

// 生效之前等谁、哪天办；生效之后不再写，看「还没收的」还差几样
function next(x: Leave, talkDone: boolean): string {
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
      {on && (p.status !== 'left' || on.problem) && <Note className="mb-3" title={p.status === 'left' ? '' : next(on, can('decide_center'))}>{me.role === 'director' && card.decision && <a className="text-brand hover:underline" href={`#/decide/${card.decision.id}`}>{why('decide_center') && !can('decide_center') ? t('去登记 1v1') : t('去决定')}</a>}{on.problem && t('到期没有办成：{0}', { 0: on.problem })}</Note>}
      <Facts rows={[[t('情形'), LEAVE_KIND[last.kind] ?? t('其他')], [t('离开日期'), day(last.on)], [t('原因'), last.reason], [t('内部说明'), hr && ex?.internal_note], [t('经办'), last.owner],
        [t('消息接手人'), (hr || ex?.handover_to_name) && <span className="flex flex-wrap items-center gap-2">{ex?.handover_to_name ?? t('没有指定')}{hr && <button type="button" className="text-brand hover:underline" onClick={() => setAct(heir)}>{ex?.handover_to ? t('换人') : t('指定')}</button>}</span>], [t('办结说明'), last.done_note && t(last.done_note)]]} />
      {chk.data && <Wrap me={me} data={chk.data} leave={last} hr={hr} rest={rest} users={users} setAct={setAct} reload={all}
        close={hr && ex && last.state === 'approved' && chk.data.left && !chk.data.open && last.handover.every((h) => h.done) ? () => rpc('hr_action', { kind: 'exit', id: last.id, action: 'verify', payload: {}, revision: ex.revision }).then(() => { all(); notify.ok(t('已办结')); }).catch(notify.err) : undefined} />}</>}
    {old.filter((x) => x !== last).length > 0 && <><SectionHead>{t('以前的记录')}</SectionHead><Group>{old.filter((x) => x !== last).map((x) => <NavRow key={x.id} title={t('{0} 离开', { 0: day(x.on) })} sub={[LEAVE_KIND[x.kind], x.reason].filter(Boolean).join(' · ')} value={t(x.label)} />)}</Group></>}
  </>;
}

// 收了没有，只有两张表：还没收的（账号、设备、交接，一件一行，能办的就在这一行办）；已收的，默认收起。
// 生效之前，「还没收的」里先是可以提前办的，后面是到日子自动止的几样
function Wrap({ me, data, leave: x, hr, rest, users, setAct, reload, close }: { me: Me; data: Check; leave: Leave; hr: boolean; rest: Rest[]; users: [string, string][]; setAct: (a: ListAct) => void; reload: () => void; close?: () => void }) {
  const [show, setShow] = useState(false);
  const live = x.state !== 'completed' && x.state !== 'cancelled' && x.state !== 'rejected', rows = data.rows.filter((r) => r.state !== 'none');
  const items = rows.filter((r) => r.state === 'open' || (r.key === 'own' && r.state === 'now')).flatMap((r) => (r.items.length ? r.items : [{ title: t(r.text ?? r.label) }]).map((i) => ({ ...i, label: [t(r.label), i.kind !== 'handover' && !i.can && byWhom(i.by, r.key)].filter(Boolean).join(' · ') })));
  const auto = data.left ? [] : rows.filter((r) => r.key !== 'own');
  const done = data.left ? rows.filter((r) => r.state === 'done') : [], ends = rest.filter((r) => r.status !== 'pending'), hand = x.handover.filter((h) => h.done);
  const count = (data.left ? done.length : 0) + ends.length + hand.length;
  const add: ListAct = { title: t('加一项交接'), submitLabel: t('加上'), fields: [{ name: 'title', label: t('交接什么（工作、资产、账号……）') }, { name: 'assignee_id', label: t('谁接手'), options: users }], run: (v) => act2(null, 'create', { exit_id: x.id, ...v }).then(reload) };
  const plus = hr && live && ['pending', 'approved'].includes(x.state);
  return <>
    {(live || items.length > 0) && <><SectionHead note={data.left && items.length ? t('还差 {n} 样', { n: items.length }) : undefined} actions={plus && <Btn onClick={() => setAct(add)}>{t('加一项交接')}</Btn>}>{t('还没收的')}</SectionHead>
      {items.length + auto.length === 0 ? <Blank action={close && <Btn onClick={close}>{t('办结')}</Btn>}>{t('都收干净了。')}</Blank> : <Group>
        {items.map((i, k) => <Line key={i.id ?? k} item={i} label={i.label} me={me} hr={hr && live} users={users} setAct={setAct} reload={reload} />)}
        {auto.map((r) => <div key={r.key} className={line}><Text label={t(r.label)}>{r.text ? tj(r.text) : r.items.map((i) => i.title).join(t('、'))}</Text><span className="text-sub text-muted-foreground">{t('到日子自动办')}</span></div>)}</Group>}</>}
    {count > 0 && <><SectionHead note={t('{n} 项', { n: count })} actions={<Btn onClick={() => setShow(!show)}>{show ? t('收起') : t('展开')}</Btn>}>{t('已收的')}</SectionHead>
      {show && <Group>
        {done.map((r) => <div key={r.key} className={line}><Text label={t(r.label)}>{r.text && tj(r.text)}</Text>{r.end_on && <span className="text-sub text-muted-foreground">{t('止于 {0}', { 0: day(r.end_on) })}</span>}</div>)}
        {ends.map((r) => <div key={r.id} className={line}><Text label={[r.status === 'skipped' ? t('不必办') : t('已收回'), r.note].filter(Boolean).join(' · ')}>{r.title}</Text></div>)}
        {hand.map((h) => <div key={h.id} className={line}><Text label={[h.assignee && t('{0} 接手', { 0: h.assignee }), h.note].filter(Boolean).join(' · ')}>{h.title}</Text></div>)}</Group>}</>}
  </>;
}
const Text = ({ label, href, children }: { label?: string; href?: string | null; children: ReactNode }) => <span className="min-w-48 flex-1">{href ? <a className="block text-body break-words hover:text-brand" href={href}>{children}</a> : <span className="block text-body break-words">{children}</span>}{label && <span className="block text-small text-muted-foreground">{label}</span>}</span>;

// 还没收的一行：交接的指定接手人、完成；账号和资产的已收回、不必办
function Line({ item: i, label, me, hr, users, setAct, reload }: { item: Item; label?: string; me: Me; hr: boolean; users: [string, string][]; setAct: (a: ListAct) => void; reload: () => void }) {
  const end = (done: boolean): ListAct => ({ title: done ? t('已经收回？') : t('不必办'), submitLabel: done ? t('办结') : t('不必办'), hint: i.title, fields: [{ name: 'note', label: done ? t('说明') : t('原因'), required: !done }],
    run: (v) => rpc(i.kind === 'aldine' ? 'aldine_manual_done' : 'leave_action_done', { id: i.id, done, note: v.note }).then(reload) });
  const heir = (): ListAct => ({ title: i.who ? t('换接手人') : t('指定接手人'), submitLabel: t('保存'), hint: i.title, fields: [{ name: 'assignee_id', label: t('接手人'), options: users, value: i.who_id ?? '' }], run: (v) => act2(i.id!, 'assign', v).then(reload) });
  const finish = (): ListAct => ({ title: t('完成交接'), submitLabel: t('完成交接'), hint: i.title, fields: [{ name: 'note', label: t('完成情况'), type: 'area' }], run: (v) => act2(i.id!, 'complete', v).then(() => { reload(); notify.ok(t('已完成')); }) });
  return <div className={line}><Text label={i.kind === 'handover' ? (i.who ? t('等{0}接手', { 0: i.who }) : t('还没指定接手人')) : label} href={i.href}>{i.title}</Text>
    <span className="flex flex-wrap gap-2">{i.kind === 'handover' ? <>{i.who_id === me.id && <Btn onClick={() => setAct(finish())}>{t('完成交接')}</Btn>}{hr && <Btn onClick={() => setAct(heir())}>{i.who ? t('换人') : t('指定接手人')}</Btn>}</>
      : i.id && i.can && <><Btn onClick={() => setAct(end(true))}>{t('已收回')}</Btn><Btn onClick={() => setAct(end(false))}>{t('不必办')}</Btn></>}</span></div>;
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
    : (mine.some((h) => !h.done) || rest.some((x) => x.status === 'pending')) && <>{ex && <p className="px-1 text-sub text-muted-foreground">{t('{0} 离开。', { 0: day(ex.effective_on) })}</p>}<Group className="mt-3">{mine.filter((h) => !h.done).map((h) => <Line key={h.id} item={{ title: h.title, kind: 'handover', id: h.id, who: me.name, who_id: me.id }} me={me} hr={false} users={[]} setAct={setAct} reload={reload} />)}
      {rest.filter((x) => x.status === 'pending').map((x) => <Line key={x.id} item={{ title: x.title, kind: 'action', id: x.id, can: true }} me={me} hr={false} users={[]} setAct={setAct} reload={reload} />)}</Group></>;
  return <div className="mx-auto max-w-[880px] pt-4 pb-8">{body || <Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{t('这里没有等你办的事。你的账号看不到别人的档案。')}</Blank>}<ActHost act={act} onClose={() => setAct(null)} onDone={reload} /></div>;
}
