// 任务（12-23 铺开）：左边是本人要办的任务，右边是选中的那一项；主线、面谈、轮转、群通知记录是同一列里的几项。看内容不弹层，只有填写和确认才弹。
// 地址：/tasks/<任务>；/tasks/others 他人办理中；/tasks/closed 已办结；/tasks/main、/meet、/rotation、/notice 照旧。
// 视图、动作与改版前的 pages/Tasks.tsx 相同：task、task_step、people_pick、card_pick、task_type；
// create_typed_task、edit_task、tick_task_step、claim_task、accept_task、finish_task、task_progress、finmeet_item_update、add_task_steps、cancel_task、reopen_task
import { useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { rpc, useViews, type CardPick, type Me, type PeoplePick, type Task, type TaskStep, type TaskType } from '../../api';
import { can, day, today } from '../../ui';
import { itemHref, itemTabs } from '../../nav';
import { taskDue, TASK_LIVE } from '../../pages/Tasks';
import { itemUpdateAct } from '../../finmeet';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { CheckCircle, Loading, notify } from '../kit';
import { Group } from '../group';
import { ActHost, type ListAct } from '../list';
import { DataTable } from '../table';
import { Blank, Btn, Facts, MenuButton, PaneHead, SectionHead, type Fact, type MenuAct } from '../split';
import { DirPage, Main, Side, type DirGroup, type DirItem } from '../dir';
import { MainPane } from './MainPane';
import { MeetPane } from './MeetPane';
import { NoticePane } from './NoticePane';
import { RotationPane } from './RotationPane';

type Act = ListAct & { name?: string; blocked?: boolean };
const STEPS_HINT = t('每行一步，办理人逐步勾选完成。');
const STATUS: Record<Task['status'], string> = { unclaimed: t('待领取'), open: t('办理中'), review: t('待验收'), returned: t('退回'), done: t('已办结'), cancelled: t('已撤销') };
const TABS = ['main', 'meet', 'rotation', 'notice'];

// 说明里的站内链接（人事事项、双选、决议）换成链接文字
function Detail({ text }: { text: string }) {
  return <>{text.split(/(#[/](?:hr[/][a-z]+[?](?:case|mail)|selection[?]case)=[a-f0-9-]+(?:&tab=mail)?|#[/]motion[/][a-f0-9-]{36})/).map((part, i) =>
    part.startsWith('#/hr/') || part.startsWith('#/selection?') ? <a key={i} className="text-brand hover:underline" href={part}>{t('办理此事项')}</a>
      : part.startsWith('#/motion/') ? <a key={i} className="text-brand hover:underline" href={part}>{t('查看决议')}</a> : part)}</>;
}

export function NativeTasks({ me, inTopic = false, tab = '', arg = '' }: { me: Me; inTopic?: boolean; tab?: string; arg?: string }) {
  const assign = can(me, 'task.assign');
  const seesCards = can(me, 'read.finance') || me.scoped?.includes('card.read');
  const { data, error, reload } = useViews<{ tasks: Task[]; steps: TaskStep[]; people: PeoplePick[]; cards: CardPick[]; types: TaskType[] }>({
    tasks: ['task'], steps: ['task_step'], people: ['people_pick'], cards: ['card_pick'], types: ['task_type'] });
  const [act, setAct] = useState<Act | null>(null);
  const [busy, setBusy] = useState('');
  const mobile = useIsMobile();
  const tasks = data?.tasks ?? [], now = today();
  const byDue = (a: Task, b: Task) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.created_at.localeCompare(b.created_at);
  const open = tasks.filter((tv) => TASK_LIVE.includes(tv.status)).sort(byDue);
  const pool = open.filter((tv) => tv.status === 'unclaimed' && !tv.assignee_id);
  const review = open.filter((tv) => tv.can_accept);
  const mine = open.filter((tv) => tv.mine && !tv.can_accept), others = open.filter((tv) => !tv.mine && !tv.can_accept && !pool.includes(tv));
  const closed = tasks.filter((tv) => !TASK_LIVE.includes(tv.status));
  const people: [string, string][] = (data?.people ?? []).map((p) => [p.id, p.id === me.id ? t('{name}（本人）', { name: p.name }) : p.name]);
  const types = [...(data?.types ?? [])].sort((a, b) => a.sort - b.sort);
  const typeOf = (tv: Task) => types.find((x) => x.code === (tv.type ?? 'general'));
  const stateOf = (tv: Task) => (tv.status === 'open' ? taskDue(tv, now)[0] : STATUS[tv.status]);

  const createAct = (): Act => ({ title: t('新建任务'), submitLabel: t('创建'),
    hint: assign ? t('选定办理人即指派给该人员，对方可在「任务」中查看。要领取的类型可以不选办理人，谁都能领。{STEPS_HINT}', { STEPS_HINT }) : t('为本人创建的任务仅本人和中心负责人可见。{STEPS_HINT}', { STEPS_HINT }),
    fields: [{ name: 'title', label: t('任务名称') },
      ...(assign && types.length > 1 ? [{ name: 'type', label: t('类型'), options: types.filter((x) => x.code !== 'gh_issue').map((x): [string, string] => [x.code, `${x.label}${x.need_claim ? t(' · 要领取') : ''}${x.need_accept ? t(' · 要验收') : ''}`]), value: 'general' }] : []),
      ...(assign ? [{ name: 'assignee', label: t('办理人（要领取的类型可不选）'), options: people, value: me.id, required: false }] : []),
      ...(assign ? [{ name: 'coin', label: t('名义币（选填；办结发币的规矩定下来之前不发）'), type: 'number' as const, required: false }] : []),
      { name: 'due', label: t('期限（选填）'), type: 'date' as const, required: false },
      ...(seesCards && data && data.cards.length > 0 ? [{ name: 'card', label: t('关联经费卡（选填）'), options: data.cards.map((c): [string, string] => [c.id, `${c.name} · ${c.card_no}`]), required: false }] : []),
      { name: 'detail', label: t('说明（选填）'), type: 'area' as const, required: false },
      { name: 'steps', label: t('步骤（每行一步，选填）'), type: 'area' as const, required: false }],
    run: (v) => rpc('create_typed_task', { type: v.type || 'general', title: v.title, assignee: v.assignee || (assign ? null : me.id), due: v.due || null, card_id: v.card || null,
      detail: v.detail || null, steps: v.steps || null, coin: v.coin || null }) });
  const editAct = (tv: Task): Act => ({ title: t('修改任务：{title}', { title: tv.title }), submitLabel: t('保存'), hint: t('变更办理人、期限，对方将收到通知。步骤在任务上直接新增。'),
    fields: [{ name: 'title', label: t('任务名称'), value: tv.title },
      { name: 'assignee', label: t('办理人'), options: assign ? people : people.filter(([id]) => id === me.id || id === tv.assignee_id), value: tv.assignee_id ?? '', required: tv.status !== 'unclaimed' },
      { name: 'due', label: t('期限（选填）'), type: 'date', required: false, value: tv.due_date ? day(tv.due_date) : '' },
      { name: 'detail', label: t('说明（选填）'), type: 'area', required: false, value: tv.detail ?? '' }],
    run: (v) => rpc('edit_task', { id: tv.id, title: v.title, assignee: v.assignee || null, due: v.due || null, detail: v.detail || null }) });

  // ---------- 目录 ----------
  const href = (k: string) => `#/tasks/${k}`;
  const item = (tv: Task): DirItem => ({ key: tv.id, label: tv.title, href: href(tv.id), sub: [stateOf(tv), tv.steps > 0 && t('{steps_done} / {steps} 步', { steps_done: tv.steps_done, steps: tv.steps })].filter(Boolean).join(' · ') });
  const tabs = itemTabs('tasks', me, inTopic, tab).filter(([k]) => k);
  const more: DirItem[] = [
    ...(assign && others.length > 0 ? [{ key: 'others', label: t('他人办理中'), value: String(others.length), href: href('others') }] : []),
    ...(closed.length > 0 ? [{ key: 'closed', label: t('已办结'), value: String(closed.length), href: href('closed') }] : []),
  ];
  const groups: DirGroup[] = [
    { label: t('待我验收'), items: review.map(item) }, { label: t('待领取'), items: pool.map(item) }, { label: t('我要办的'), items: mine.map(item) },
    ...(assign ? [] : [{ label: t('我指派的'), items: others.map(item) }]),
    { label: t('其他'), items: [...tabs.map(([k, label]) => ({ key: k, label, href: itemHref('tasks', k) })), ...more] },
  ];
  const cur = tasks.find((x) => x.id === arg), inList = !!cur && groups.some((g) => g.items.some((x) => x.key === cur.id));
  // 任务不在目录里单列的（他人办理中、已办结），高亮所在的那一张表
  const value = TABS.includes(tab) ? tab : !arg ? null : cur && !inList ? (TASK_LIVE.includes(cur.status) ? 'others' : 'closed') : arg;
  const canTab = tabs.some(([k]) => k === tab);
  const live1 = review[0] ?? pool[0] ?? mine[0] ?? (assign ? undefined : others[0]);

  // ---------- 一项任务 ----------
  const tick = async (s: TaskStep) => {
    setBusy(s.id);
    try { await rpc('tick_task_step', { step: s.id, done: !s.done, note: null }); reload(); } catch (e) { notify.err(e); }
    setBusy('');
  };
  // 能办的事：第一件是主操作（工具栏末端），其余在标题旁
  const actsOf = (tv: Task): { main?: Act; rest: Act[]; canDo: boolean } => {
    const live = TASK_LIVE.includes(tv.status), ty = typeOf(tv), rest: Act[] = [];
    // GitHub 议题类任务随议题办结或撤销（u 线 0570），正则里不手动办
    const linkedHr = tv.title.startsWith('人事 · ') || tv.title.startsWith('课题双选 · ') || tv.type === 'gh_issue';
    const canDo = (tv.status === 'open' || tv.status === 'returned') && !linkedHr && (tv.mine || tv.can_manage);
    let main: Act | undefined;
    if (tv.can_claim) main = { title: t('领取：{title}', { title: tv.title }), submitLabel: t('领取'), hint: t('领取后由本人办理，指派人会收到通知。'), fields: [], run: () => rpc('claim_task', { id: tv.id }) };
    if (tv.can_accept) {
      main = { title: t('验收：{title}', { title: tv.title }), submitLabel: t('验收通过'), hint: t('验收通过即办结，办理人会收到通知。'), fields: [{ name: 'note', label: t('说明（选填）'), required: false }], run: (v) => rpc('accept_task', { id: tv.id, ok: true, note: v.note || null }) };
      rest.push({ title: t('退回：{title}', { title: tv.title }), submitLabel: t('退回'), hint: t('退回给办理人重办，写明要改的地方。'), fields: [{ name: 'note', label: t('要改的地方') }], run: (v) => rpc('accept_task', { id: tv.id, ok: false, note: v.note }) });
    }
    if (canDo) {
      const accept = !!ty?.need_accept && tv.created_by !== me.id;
      if (!main) main = { title: t('办结：{title}', { title: tv.title }), submitLabel: accept ? t('交验收') : t('办结'), blocked: tv.steps_done < tv.steps,
        hint: `${tv.steps > 0 ? t('{steps} 个步骤均已勾选。', { steps: tv.steps }) : t('该任务未分步骤，办理完成后直接办结。')}${accept ? t('这类任务要指派人验收，验收通过才算办结。') : ''}`,
        fields: [{ name: 'note', label: t('办结说明（选填）'), required: false }], run: (v) => rpc('finish_task', { id: tv.id, note: v.note || null }) };
      rest.push(tv.session_id ? { ...itemUpdateAct({ id: tv.id, title: tv.title, progress: tv.progress ?? null }), name: t('更新进度') }
        : { title: t('更新进度：{title}', { title: tv.title }), name: t('更新进度'), submitLabel: t('保存'), hint: t('写明办到哪一步、下一步做什么；指派人会收到通知。'),
          fields: [{ name: 'note', label: t('进度'), type: 'area', value: tv.progress ?? '' }], run: (v) => rpc('task_progress', { task: tv.id, note: v.note }) });
      rest.push({ title: t('新增步骤：{title}', { title: tv.title }), name: t('新增步骤'), submitLabel: t('新增'), hint: t('追加在现有步骤之后。{STEPS_HINT}', { STEPS_HINT }),
        fields: [{ name: 'steps', label: t('新增步骤'), type: 'area' }], run: (v) => rpc('add_task_steps', { id: tv.id, steps: v.steps }) });
    }
    if (live && !linkedHr && tv.can_manage) {
      rest.push({ ...editAct(tv), name: t('修改') });
      rest.push({ title: t('撤销：{title}', { title: tv.title }), submitLabel: t('撤销'), danger: true, hint: t('撤销后办理人无需继续办理，记录保留。'), fields: [{ name: 'note', label: t('撤销原因') }], run: (v) => rpc('cancel_task', { id: tv.id, note: v.note }) });
    }
    if (!live && !linkedHr && tv.can_manage && tv.assignee_id) rest.push({ title: t('退回重办：{title}', { title: tv.title }), submitLabel: t('退回重办'), hint: t('任务重新开启，已勾选的步骤不变，办理人将收到通知。'),
      fields: [{ name: 'note', label: t('需重新办理的事项') }], run: (v) => rpc('reopen_task', { id: tv.id, note: v.note }) });
    return { main, rest, canDo };
  };
  const onTask = cur ?? (!arg && !tab && !mobile ? live1 : undefined), sel = onTask ? actsOf(onTask) : null;

  const pane = (tv: Task) => {
    const listed = groups.some((g) => g.items.some((x) => x.key === tv.id));
    const steps = data!.steps.filter((s) => s.task_id === tv.id).sort((a, b) => a.sort - b.sort), live = TASK_LIVE.includes(tv.status), ty = typeOf(tv), { main, rest, canDo } = actsOf(tv);
    const link = (h: string, x: ReactNode) => <a className="text-brand hover:underline" href={h}>{x}</a>;
    const facts: Fact[] = [
      [t('说明'), tv.detail && <Detail text={tv.detail} />],
      [t('进度'), live && tv.progress && t('{0}（{1}）', { 0: tv.progress, 1: day(tv.progress_at ?? null) })],
      [t('退回原因'), tv.status === 'returned' && tv.return_note],
      [t('办理情况'), tv.status === 'review' && t('办理人已办完，等指派人验收{0}', { 0: tv.close_note ? t('：{0}', { 0: tv.close_note }) : '' })],
      [t('办理人'), tv.assignee_id ? `${tv.mine ? t('本人') : tv.assignee_name ?? '—'}${tv.claimed_at ? t('，{0} 领取', { 0: day(tv.claimed_at) }) : ''}` : t('待领取')],
      [t('指派人'), `${tv.created_by === me.id ? t('本人') : tv.creator_name ?? '—'} · ${day(tv.created_at)}`],
      [t('期限'), tv.due_date ? day(tv.due_date) : t('未设')],
      [t('类型'), ty && ty.code !== 'general' && ty.label],
      [t('名义币'), Number(tv.coin ?? 0) > 0 && Number(tv.coin)],
      [t('经费卡'), tv.card_id && link(`#/card/${tv.card_id}`, tv.card_name)],
      [t('来源'), tv.session_id ? link('#/finmeet', t('财务人事会议交办')) : tv.type === 'gh_issue' && <>{t('GitHub 议题，关闭后自动办结；计时见')} {link('#/tasks/rotation', t('轮转'))}</>],
      [t('验收'), tv.accepted_at && day(tv.accepted_at)],
      [tv.status === 'cancelled' ? t('撤销') : t('办结'), !live && [`${tv.closed_by_name ?? ''} ${day(tv.closed_at)}`.trim(), tv.close_note].filter(Boolean).join(' · ')],
    ];
    const menu: MenuAct[] = rest.slice(2).map((a) => ({ label: a.name ?? a.submitLabel!, onClick: () => setAct(a) }));
    return <div key={tv.id}>
      <PaneHead title={tv.title} sub={stateOf(tv)} back={listed ? undefined : { label: live ? t('他人办理中') : t('已办结'), href: href(live ? 'others' : 'closed') }}
        actions={rest.length > 0 ? <>{rest.slice(0, 2).map((a) => <Btn key={a.title} onClick={() => setAct(a)}>{a.name ?? a.submitLabel}</Btn>)}{menu.length > 0 && (menu.length > 1 ? <MenuButton label={t('改动')} acts={menu} /> : <Btn onClick={menu[0].onClick}>{menu[0].label}</Btn>)}</> : undefined} />
      {steps.length > 0 && <>
        <SectionHead note={main?.blocked ? t('{steps_done} / {steps} 步，勾完才能办结', { steps_done: tv.steps_done, steps: tv.steps }) : t('{steps_done} / {steps} 步', { steps_done: tv.steps_done, steps: tv.steps })}>{t('步骤')}</SectionHead>
        <Progress className="mb-2.5" value={tv.steps ? (tv.steps_done / tv.steps) * 100 : 0} aria-label={t('步骤进度')} />
        <Group>{steps.map((s) => <div key={s.id} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--zz-sep)] px-3.5 py-2 last:border-b-0">
          <CheckCircle checked={s.done} label={s.text} disabled={busy === s.id} onChange={canDo ? () => tick(s) : undefined} />
          <span className="min-w-0 flex-1"><span className={cn('block text-body', s.done && 'text-muted-foreground')}>{s.text}</span>
            {(s.done || s.note) && <span className="block text-small text-muted-foreground">{[s.done && `${s.done_by_name ?? ''} ${day(s.done_at)}`.trim(), s.note].filter(Boolean).join(' · ')}</span>}</span>
          {canDo && <Button size="sm" variant="secondary" onClick={() => setAct({ title: t('备注：{text}', { text: s.text }), submitLabel: t('保存'), hint: t('填写办理进度、单号、移交对象。'),
            fields: [{ name: 'note', label: t('备注'), value: s.note ?? '' }], run: (v) => rpc('tick_task_step', { step: s.id, done: null, note: v.note }) })}>{t('备注')}</Button>}
        </div>)}</Group></>}
      <Facts className={steps.length > 0 ? 'mt-6' : undefined} rows={facts} />
    </div>;
  };

  // ---------- 他人办理中、已办结：一张表 ----------
  const table = (rows: Task[], label: string, done: boolean) => <><PaneHead title={label} sub={t('{0} 件', { 0: rows.length })} />
    <DataTable label={label} rows={rows} id={(x) => x.id} href={(x) => href(x.id)} initial={done ? ['on', 'desc'] : ['due', 'asc']} cols={[
      { key: 'title', label: t('任务'), main: true, cell: (x) => x.title, sort: (x) => x.title },
      { key: 'who', label: t('办理人'), cell: (x) => x.assignee_name ?? '—', sort: (x) => x.assignee_name },
      { key: 'by', label: t('指派人'), wide: true, cell: (x) => x.creator_name ?? '—', sort: (x) => x.creator_name },
      { key: 'steps', label: t('步骤'), right: true, wide: true, cell: (x) => (x.steps ? `${x.steps_done} / ${x.steps}` : '—'), sort: (x) => (x.steps ? x.steps_done / x.steps : null) },
      { key: 'st', label: t('状态'), cell: (x) => <span className="text-foreground">{stateOf(x)}</span>, sort: (x) => x.status },
      done ? { key: 'on', label: t('日期'), right: true, cell: (x) => day(x.closed_at), sort: (x) => x.closed_at } : { key: 'due', label: t('期限'), right: true, cell: (x) => (x.due_date ? day(x.due_date) : '—'), sort: (x) => x.due_date },
    ]} phone={(x) => ({ title: x.title, sub: [x.assignee_name, done ? day(x.closed_at) : null].filter(Boolean).join(' · '), value: stateOf(x) })} /></>;

  if (!data) return <Loading error={error} rows={3} />;
  const newTask = <Btn onClick={() => setAct(createAct())}>{t('新建任务')}</Btn>;
  const n = mine.length + review.length + pool.length, main = sel?.main;
  return <>
    <DirPage title={t('任务')} home="#/tasks" groups={groups} value={value} first={live1?.id ?? 'none'} at={arg} deps={[n, tab, main?.title, main?.blocked, main?.submitLabel, busy]}
      status={n > 0 ? t('{0} 件要办', { 0: n }) : t('没有要办的任务')}
      group={main ? <Side onClick={() => setAct(createAct())}>{t('新建')}</Side> : undefined}
      primary={TABS.includes(tab) ? undefined : main ? <Main disabled={main.blocked} onClick={() => setAct(main)}>{main.submitLabel}</Main> : <Main onClick={() => setAct(createAct())}>{t('新建任务')}</Main>}>
      {(k) => (TABS.includes(k) ? canTab || k === 'main' || k === 'meet' ? k === 'main' ? <MainPane me={me} view={arg} /> : k === 'meet' ? <MeetPane me={me} /> : k === 'rotation' ? <RotationPane me={me} /> : <NoticePane me={me} id={arg} /> : <Blank action={<Btn href="#/tasks">{t('看任务')}</Btn>}>{t('没有权限查看此页。')}</Blank>
        : k === 'none' ? <Blank action={newTask}>{t('现在没有要办的任务。')}</Blank>
          : onTask ? pane(onTask) : k === 'others' ? table(others, t('他人办理中'), false) : k === 'closed' ? table(closed, t('已办结'), true)
            : <Blank action={<Btn href="#/tasks">{t('看任务')}</Btn>}>{t('该任务不存在或无权查看。')}</Blank>)}
    </DirPage>
    <ActHost act={act} onClose={() => setAct(null)} onDone={() => { notify.ok(t('已办：{0}', { 0: act!.title })); reload(); }} />
  </>;
}
