// 中心 › 任务（原生页面）：任务列表（「任务」一项的第一栏，页头和栏由 native/ItemPage.tsx 给）与单个任务页（/tasks/<编号>）。
// 视图、动作与改版前的 pages/Tasks.tsx 相同：task、task_step、people_pick、card_pick、task_type；
// create_typed_task、edit_task、tick_task_step、claim_task、accept_task、finish_task、task_progress、finmeet_item_update、add_task_steps、cancel_task、reopen_task
import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, Plus, StickyNote } from 'lucide-react';
import { cn } from 'cn';
import { rpc, useViews, type CardPick, type Me, type PeoplePick, type Task, type TaskStep, type TaskType } from '../../api';
import { can, day, today } from '../../ui';
import type { Act } from '../../pages/Caps';
import { taskDue, TASK_LIVE } from '../../pages/Tasks';
import { itemUpdateAct } from '../../finmeet';
import { t, tn } from '../../i18n';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ActDialog, Empty, Loading, PageHeader, SectionTitle, StatusBadge, notify } from '../kit';
import { PrBountyCard } from './Bounty';

const STEPS_HINT = t('每行一步，办理人逐步勾选完成。');
const STATUS: Record<Task['status'], [string, string]> = { unclaimed: [t('待领取'), 'warn'], open: [t('办理中'), ''], review: [t('待验收'), 'warn'], returned: [t('退回'), 'bad'], done: [t('已办结'), 'ok'], cancelled: [t('已撤销'), ''] };

// 说明里的站内链接（人事事项、双选、决议）换成按钮
function Detail({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
      {text.split(/(#[/](?:hr[/][a-z]+[?](?:case|mail)|selection[?]case)=[a-f0-9-]+(?:&tab=mail)?|#[/]motion[/][a-f0-9-]{36})/).map((part, i) =>
        part.startsWith('#/hr/') || part.startsWith('#/selection?') ? <a key={i} className={cn(buttonVariants({ size: 'sm', variant: 'outline' }), 'mx-1')} href={part}>{t('办理此事项 →')}</a>
          : part.startsWith('#/motion/') ? <a key={i} className="text-brand underline underline-offset-2" href={part}>{t('查看决议 →')}</a> : part)}
    </p>
  );
}

export function NativeTasks({ me, only }: { me: Me; only?: string }) {
  const assign = can(me, 'task.assign');
  const seesCards = can(me, 'read.finance') || me.scoped?.includes('card.read');
  const { data, error, reload } = useViews<{ tasks: Task[]; steps: TaskStep[]; people: PeoplePick[]; cards: CardPick[]; types: TaskType[] }>({
    tasks: ['task'], steps: ['task_step'], people: ['people_pick'], cards: ['card_pick'], types: ['task_type'] });
  const [act, setAct] = useState<Act | null>(null);
  const [busy, setBusy] = useState('');
  const [showDone, setShowDone] = useState(false);
  if (!data) return <Loading error={error} rows={3} />;
  const now = today();
  const people: [string, string][] = data.people.map((p) => [p.id, p.id === me.id ? t('{name}（本人）', { name: p.name }) : p.name]);
  const stepsOf = (id: string) => data.steps.filter((s) => s.task_id === id).sort((a, b) => a.sort - b.sort);
  const byDue = (a: Task, b: Task) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.created_at.localeCompare(b.created_at);
  const open = data.tasks.filter((tv) => TASK_LIVE.includes(tv.status)).sort(byDue);
  const pool = open.filter((tv) => tv.status === 'unclaimed' && !tv.assignee_id);
  const review = open.filter((tv) => tv.can_accept);
  const mine = open.filter((tv) => tv.mine && !tv.can_accept), others = open.filter((tv) => !tv.mine && !tv.can_accept && !pool.includes(tv));
  const closed = data.tasks.filter((tv) => !TASK_LIVE.includes(tv.status)).sort((a, b) => (b.closed_at ?? '').localeCompare(a.closed_at ?? ''));
  const types = [...data.types].sort((a, b) => a.sort - b.sort);
  const typeOf = (tv: Task) => types.find((x) => x.code === (tv.type ?? 'general'));

  const tick = async (s: TaskStep) => {
    setBusy(s.id);
    try { await rpc('tick_task_step', { step: s.id, done: !s.done, note: null }); reload(); } catch (e) { notify.err(e); }
    setBusy('');
  };
  const createAct = (): Act => ({ title: t('新建任务'), submitLabel: t('创建'),
    hint: assign ? t('选定办理人即指派给该人员，对方可在「任务」中查看。要领取的类型可以不选办理人，谁都能领。{STEPS_HINT}', { STEPS_HINT }) : t('为本人创建的任务仅本人和中心负责人可见。{STEPS_HINT}', { STEPS_HINT }),
    fields: [{ name: 'title', label: t('任务名称') },
      ...(assign && types.length > 1 ? [{ name: 'type', label: t('类型'), options: types.filter((x) => x.code !== 'gh_issue').map((x): [string, string] => [x.code, `${x.label}${x.need_claim ? t(' · 要领取') : ''}${x.need_accept ? t(' · 要验收') : ''}`]), value: 'general' }] : []),
      ...(assign ? [{ name: 'assignee', label: t('办理人（要领取的类型可不选）'), options: people, value: me.id, required: false }] : []),
      ...(assign ? [{ name: 'coin', label: t('名义币（选填；办结发币的规矩定下来之前不发）'), type: 'number' as const, required: false }] : []),
      { name: 'due', label: t('期限（选填）'), type: 'date' as const, required: false },
      ...(seesCards && data.cards.length > 0 ? [{ name: 'card', label: t('关联经费卡（选填）'), options: data.cards.map((c): [string, string] => [c.id, `${c.name} · ${c.card_no}`]), required: false }] : []),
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
  const badge = (tv: Task, dueText: string, dueTone: string) => tv.status === 'open' ? <StatusBadge tone={dueTone}>{dueText}</StatusBadge> : <StatusBadge tone={STATUS[tv.status][1]}>{STATUS[tv.status][0]}</StatusBadge>;

  // 一项任务：标题、办理人与期限、说明、步骤、可办的按钮
  const card = (tv: Task) => {
    const steps = stepsOf(tv.id), [dueText, dueTone] = taskDue(tv, now), live = TASK_LIVE.includes(tv.status);
    // GitHub 议题类任务随议题办结或撤销（u 线 0570），正则里不手动办
    const linkedHr = tv.title.startsWith('人事 · ') || tv.title.startsWith('课题双选 · ') || tv.type === 'gh_issue';
    const working = tv.status === 'open' || tv.status === 'returned';
    const canDo = working && !linkedHr && (tv.mine || tv.can_manage);
    const ty = typeOf(tv);
    const finishLabel = ty?.need_accept && tv.created_by !== me.id ? t('交验收') : t('办结');
    const btn = (label: string, a: Act, variant: 'default' | 'outline' | 'destructive' = 'outline') =>
      <Button size="sm" variant={variant} onClick={() => setAct(a)}>{label}</Button>;
    const acts: ReactNode[] = [];
    if (tv.can_claim) acts.push(btn(t('领取'), { title: t('领取：{title}', { title: tv.title }), submitLabel: t('领取'), hint: t('领取后由本人办理，指派人会收到通知。'), fields: [], run: () => rpc('claim_task', { id: tv.id }) }, 'default'));
    if (tv.can_accept) {
      acts.push(btn(t('验收通过'), { title: t('验收：{title}', { title: tv.title }), submitLabel: t('验收通过'), hint: t('验收通过即办结，办理人会收到通知。'),
        fields: [{ name: 'note', label: t('说明（选填）'), required: false }], run: (v) => rpc('accept_task', { id: tv.id, ok: true, note: v.note || null }) }, 'default'));
      acts.push(btn(t('退回'), { title: t('退回：{title}', { title: tv.title }), submitLabel: t('退回'), hint: t('退回给办理人重办，写明要改的地方。'),
        fields: [{ name: 'note', label: t('要改的地方') }], run: (v) => rpc('accept_task', { id: tv.id, ok: false, note: v.note }) }));
    }
    if (canDo) {
      const blocked = tv.steps_done < tv.steps;
      const finish = <Button size="sm" disabled={blocked} onClick={() => setAct({ title: t('办结：{title}', { title: tv.title }), submitLabel: finishLabel,
        hint: `${tv.steps > 0 ? t('{steps} 个步骤均已勾选。', { steps: tv.steps }) : t('该任务未分步骤，办理完成后直接办结。')}${ty?.need_accept && tv.created_by !== me.id ? t('这类任务要指派人验收，验收通过才算办结。') : ''}`,
        fields: [{ name: 'note', label: t('办结说明（选填）'), required: false }], run: (v) => rpc('finish_task', { id: tv.id, note: v.note || null }) })}>{finishLabel}</Button>;
      acts.push(blocked ? <Tooltip><TooltipTrigger asChild><span tabIndex={0}>{finish}</span></TooltipTrigger><TooltipContent>{t('全部步骤勾选后方可办结')}</TooltipContent></Tooltip> : finish);
      acts.push(tv.session_id ? btn(t('更新进度'), itemUpdateAct({ id: tv.id, title: tv.title, progress: tv.progress ?? null }))
        : btn(t('更新进度'), { title: t('更新进度：{title}', { title: tv.title }), submitLabel: t('保存'),
          hint: t('写明办到哪一步、下一步做什么；指派人会收到通知。联席会议决议的执行任务，进度同步到议题页，会上按这里汇报。'),
          fields: [{ name: 'note', label: t('进度'), type: 'area', value: tv.progress ?? '' }], run: (v) => rpc('task_progress', { task: tv.id, note: v.note }) }));
      acts.push(btn(t('新增步骤'), { title: t('新增步骤：{title}', { title: tv.title }), submitLabel: t('新增'), hint: t('追加在现有步骤之后。{STEPS_HINT}', { STEPS_HINT }),
        fields: [{ name: 'steps', label: t('新增步骤'), type: 'area' }], run: (v) => rpc('add_task_steps', { id: tv.id, steps: v.steps }) }));
    }
    if (live && !linkedHr && tv.can_manage) {
      acts.push(btn(t('修改'), editAct(tv)));
      acts.push(btn(t('撤销'), { title: t('撤销：{title}', { title: tv.title }), submitLabel: t('撤销'), danger: true, hint: t('撤销后办理人无需继续办理，记录保留。'),
        fields: [{ name: 'note', label: t('撤销原因') }], run: (v) => rpc('cancel_task', { id: tv.id, note: v.note }) }, 'destructive'));
    }
    if (!live && !linkedHr && tv.can_manage && tv.assignee_id) acts.push(btn(t('退回重办'), { title: t('退回重办：{title}', { title: tv.title }), submitLabel: t('退回重办'), hint: t('任务重新开启，已勾选的步骤不变，办理人将收到通知。'),
      fields: [{ name: 'note', label: t('需重新办理的事项') }], run: (v) => rpc('reopen_task', { id: tv.id, note: v.note }) }));

    const meta = [tv.mine ? t('办理人：本人') : t('办理人：{0}', { 0: tv.assignee_name ?? t('待领取') }),
      ty && ty.code !== 'general' ? ty.label : null, Number(tv.coin ?? 0) > 0 ? t('{0} 名义币', { 0: Number(tv.coin) }) : null,
      tv.created_by === me.id ? t('本人创建') : t('{0} 指派', { 0: tv.creator_name ?? '—' }), day(tv.created_at), tv.due_date ? `${t('期限')} ${day(tv.due_date)}` : null].filter(Boolean).join(' · ');
    return (
      <Card key={tv.id} size="sm" className="gap-3">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-[15px]">
            {only ? t('步骤与办理') : <a href={`/tasks/${tv.id}`} className="hover:text-brand">{tv.title}</a>}
            {badge(tv, dueText, dueTone)}
            {steps.length > 0 && <span className="text-xs font-normal text-muted-foreground tabular-nums">{tv.steps_done} {tn('/ {steps} 步', { steps: tv.steps })}</span>}
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            {meta}
            {tv.card_id && <> · <a className="underline underline-offset-2" href={`/card/${tv.card_id}`}>{tv.card_name}</a></>}
            {tv.session_id && <> · <a className="underline underline-offset-2" href="/finmeet">{t('财务人事会议交办')}</a></>}
          </p>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {tv.type === 'gh_issue' && live && <p className="text-xs text-muted-foreground">{t('在 GitHub 上合并 PR 或以完成关闭议题后自动办结；计时和名义币见')} <a className="underline" href="/tasks/rotation">{t('轮转')}</a></p>}
          {tv.status === 'returned' && tv.return_note && <p className="text-xs text-bad">{t('退回：{0}', { 0: tv.return_note })}</p>}
          {tv.status === 'review' && <p className="text-xs text-muted-foreground">{t('办理人已办完，等指派人验收{0}', { 0: tv.close_note ? t('：{0}', { 0: tv.close_note }) : '' })}</p>}
          {live && tv.progress && <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs">{t('进度：{0}（{1}）', { 0: tv.progress, 1: day(tv.progress_at ?? null) })}</p>}
          {tv.detail && <Detail text={tv.detail} />}
          {steps.length > 0 && (
            <ul className="divide-y rounded-lg border">{steps.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                <label className="flex min-w-0 flex-1 items-start gap-2.5 text-sm">
                  <Checkbox className="mt-0.5" checked={s.done} disabled={!canDo || busy === s.id} onCheckedChange={() => tick(s)} />
                  <span className={cn('min-w-0', s.done && 'text-muted-foreground line-through decoration-muted-foreground/50')}>{s.text}</span>
                </label>
                {(s.done || s.note) && <span className="text-xs text-muted-foreground">{[s.done && `${s.done_by_name ?? ''} ${day(s.done_at)}`, s.note].filter(Boolean).join(' · ')}</span>}
                {canDo && <Button size="xs" variant="ghost" onClick={() => setAct({ title: t('备注：{text}', { text: s.text }), submitLabel: t('保存'), hint: t('填写办理进度、单号、移交对象。'),
                  fields: [{ name: 'note', label: t('备注'), value: s.note ?? '' }], run: (v) => rpc('tick_task_step', { step: s.id, done: null, note: v.note }) })}><StickyNote />{t('备注')}</Button>}
              </li>
            ))}</ul>
          )}
          {!live && tv.close_note && <p className="text-xs text-muted-foreground">{tv.status === 'done' ? t('办结说明') : t('撤销原因')}{t('：')}{tv.close_note}{tv.closed_by_name ? t('（{closed_by_name} {0}）', { closed_by_name: tv.closed_by_name, 0: day(tv.closed_at) }) : ''}</p>}
          {acts.length > 0 && <div className="flex flex-wrap gap-2 pt-1">{acts.map((a, i) => <span key={i} className="contents">{a}</span>)}</div>}
        </CardContent>
      </Card>
    );
  };
  const dialog = act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger}
    onSubmit={async (v) => { await act.run(v); notify.ok(t('已办：{0}', { 0: act.title })); reload(); }} onClose={() => setAct(null)} />;

  // ---------- 单个任务页 ----------
  if (only) {
    const tv = data.tasks.find((x) => x.id === only);
    if (!tv) return <><PageHeader title={t('任务')} /><Empty>{t('该任务不存在或无权查看。')}<a className="ml-1 underline" href="/tasks">{t('返回任务')}</a></Empty></>;
    const steps = stepsOf(tv.id), [dueText, dueTone] = taskDue(tv, now), live = TASK_LIVE.includes(tv.status);
    const ty = typeOf(tv), acc = !!ty?.need_accept, clm = !!ty?.need_claim;
    // 走到哪一段：0 指派、1 领取、2 办理、3 验收、4 办结（与改版前相同；撤销的不画流程）
    const at = tv.status === 'cancelled' ? 0 : tv.status === 'done' ? 4 : tv.status === 'review' ? 3 : tv.status === 'unclaimed' ? 1 : 2;
    const stages: { n: number; nm: string; ds: string; v: string; f: string }[] = [
      { n: 0, nm: t('指派'), ds: t('指定办理人和期限'), v: day(tv.created_at), f: tv.created_by === me.id ? t('本人创建') : t('{0} 指派', { 0: tv.creator_name ?? '—' }) },
      ...(clm ? [{ n: 1, nm: t('领取'), ds: t('办理人领取后开始办理'), v: tv.status === 'unclaimed' ? t('待领取') : t('已领取'), f: tv.claimed_at ? day(tv.claimed_at) : '' }] : []),
      { n: 2, nm: t('办理'), ds: t('逐步勾选，可加备注'), v: tv.steps > 0 ? t('{steps_done} / {steps} 步', { steps_done: tv.steps_done, steps: tv.steps }) : t('未分步骤'), f: live ? dueText : '' },
      ...(acc ? [{ n: 3, nm: t('验收'), ds: t('指派人验收，不通过的退回'), v: tv.status === 'review' ? t('待验收') : tv.accepted_at ? t('已验收') : tv.status === 'returned' ? t('退回') : t('未交'), f: tv.accepted_at ? day(tv.accepted_at) : '' }] : []),
      { n: 4, nm: t('办结'), ds: acc ? t('验收通过即办结') : t('全部步骤完成后办结'), v: tv.status === 'done' ? t('已办结') : t('未办结'), f: tv.closed_at ? `${tv.closed_by_name ?? ''} ${day(tv.closed_at)}` : '' },
    ];
    const facts: [string, ReactNode][] = [[t('创建日期'), day(tv.created_at)], [t('期限'), tv.due_date ? day(tv.due_date) : t('未设')],
      ...(tv.card_id ? [[t('关联经费卡'), <a className="underline" href={`/card/${tv.card_id}`}>{tv.card_name}</a>] as [string, ReactNode]] : []),
      ...(tv.closed_at ? [[tv.status === 'done' ? t('办结日期') : t('撤销日期'), day(tv.closed_at)] as [string, ReactNode]] : [])];
    return (
      <div className="space-y-4 pb-4">
        <PageHeader crumb={<><a className="hover:text-foreground" href="/tasks">{t('任务')}</a> › {tv.title}</>} title={tv.title}
          description={[t('任务'), tv.mine ? t('办理人：本人') : t('办理人：{0}', { 0: tv.assignee_name ?? '—' }), tv.created_by === me.id ? t('本人创建') : t('{0} 指派', { 0: tv.creator_name ?? '—' })].join(' · ')}
          actions={badge(tv, dueText, dueTone)} className="pb-0" />
        <Card size="sm">
          <CardHeader>
            <CardTitle className="text-sm font-normal text-muted-foreground">{t('步骤进度')}</CardTitle>
            <CardAction className="text-lg font-semibold tabular-nums">{tv.steps > 0 ? t('{steps_done} / {steps} 步', { steps_done: tv.steps_done, steps: tv.steps }) : live ? t('未分步骤') : t('已办结')}</CardAction>
          </CardHeader>
          <CardContent className="space-y-3">
            {steps.length > 0 ? <>
              <Progress value={tv.steps ? (tv.steps_done / tv.steps) * 100 : 0} aria-label={t('各步骤 · 已完成与未完成')} />
              <div className="flex flex-wrap gap-1">{steps.map((x, i) => (
                <Tooltip key={x.id}><TooltipTrigger asChild>
                  <span tabIndex={0} className={cn('flex size-6 items-center justify-center rounded-md text-[11px] tabular-nums', x.done ? 'bg-brand text-white' : 'bg-muted text-muted-foreground')}>{i + 1}</span>
                </TooltipTrigger><TooltipContent>{t('第 {0} 步：{text}，{1}', { 0: i + 1, text: x.text, 1: x.done ? t('已完成{0}', { 0: x.done_by_name ? t('（{done_by_name} {0}）', { done_by_name: x.done_by_name, 0: day(x.done_at) }) : '' }) : t('未完成') })}</TooltipContent></Tooltip>
              ))}</div>
            </> : <Empty>{t('该任务未分步骤，办理完成后直接办结。')}</Empty>}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-3 text-sm sm:grid-cols-4">
              {facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="truncate">{v}</dd></div>)}
            </dl>
          </CardContent>
        </Card>
        {tv.status !== 'cancelled' && (
          <Card size="sm">
            <CardHeader><CardTitle className="text-sm">{t('流程')} <span className="ml-1 font-normal text-muted-foreground">{stages.map((s) => s.nm).join(' › ')}</span></CardTitle></CardHeader>
            <CardContent>
              <ol className="grid gap-2 sm:auto-cols-fr sm:grid-flow-col">
                {stages.map((s) => { const done = s.n < at || at === 4; const cur = s.n === at && at !== 4; return (
                  <li key={s.nm} aria-current={cur ? 'step' : undefined} className={cn('rounded-lg border px-3 py-2', cur && 'border-brand bg-brand-soft', done && 'bg-muted/60')}>
                    <div className="flex items-center gap-1.5 text-sm font-medium">{done ? <Check className="size-3.5 text-ok" /> : <span className={cn('size-2 rounded-full', cur ? 'bg-brand' : 'bg-border')} />}{s.nm}</div>
                    <div className="text-xs text-muted-foreground">{s.ds}</div>
                    <div className="mt-1 text-sm tabular-nums">{s.v}{s.f && <span className="ml-1 text-xs text-muted-foreground">{s.f}</span>}</div>
                  </li>); })}
              </ol>
            </CardContent>
          </Card>
        )}
        {card(tv)}
        {dialog}
      </div>
    );
  }

  // ---------- 任务列表 ----------
  const group = (title: string, rows: Task[], empty?: string, extra?: ReactNode) => (
    <section>
      <SectionTitle more={extra}>{title} <span className="ml-1 text-xs font-normal text-muted-foreground">{rows.length} {t('件')}</span></SectionTitle>
      {rows.length === 0 && empty ? <Card size="sm"><CardContent><Empty>{empty}</Empty></CardContent></Card> : <div className="grid gap-3">{rows.map(card)}</div>}
    </section>
  );
  return (
    <div className="pb-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-[72ch] text-[13px] text-muted-foreground">{t('每项任务指派一名办理人，可分若干步骤，逐步勾选，全部完成后办结。')}{assign ? t('可指派给任何人员，并可查看全部任务。') : t('可为本人创建任务；指派给本人的任务也在此列示。')}</p>
        <Button onClick={() => setAct(createAct())}><Plus />{t('新建任务')}</Button>
      </div>
      <PrBountyCard me={me} />
      {review.length > 0 && group(t('待本人验收'), review)}
      {pool.length > 0 && group(t('待领取的任务'), pool)}
      {group(t('指派给本人的任务'), mine, t('暂无指派给本人的任务。'))}
      {(others.length > 0 || assign) && group(assign ? t('他人办理中的任务') : t('本人指派的任务'), others, t('暂无他人办理中的任务。'))}
      {closed.length > 0 && (
        <section>
          <SectionTitle more={<Button size="xs" variant="ghost" onClick={() => setShowDone(!showDone)}>{showDone ? <><ChevronUp />{t('收起')}</> : <><ChevronDown />{t('展开')}</>}</Button>}>
            {t('已办结和已撤销')} <span className="ml-1 text-xs font-normal text-muted-foreground">{closed.length} {t('件')}</span>
          </SectionTitle>
          {showDone && <div className="grid gap-3">{closed.map(card)}</div>}
        </section>
      )}
      {dialog}
    </div>
  );
}
