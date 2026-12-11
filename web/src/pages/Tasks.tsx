import React, { useState } from 'react';
import { ObjHead, Stages, Track } from '../tree';
import { rpc, useViews, type CardPick, type Me, type PeoplePick, type Task, type TaskStep, type TaskStatus, type TaskType } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, day, today } from '../ui';
import type { Act } from './Caps';
import { t, tn } from '../i18n';
import { itemUpdateAct } from '../finmeet';

// 期限离今天多远：过期、七天内、其他
export const taskDue = (tv: Task, now: string): [string, string] => {
  if (!tv.due_date) return [t('不限期'), ''];
  const left = Math.round((Date.parse(day(tv.due_date)) - Date.parse(now)) / 864e5);
  return left < 0 ? [t('逾期 {0} 天', { 0: -left }), 'bad'] : left === 0 ? [t('今日到期'), 'warn'] : left <= 7 ? [t('剩余 {left} 天', { left }), 'warn'] : [t('{0} 前', { 0: day(tv.due_date) }), ''];
};
const STEPS_HINT = t('每行一步，办理人逐步勾选完成。');
// 任务的状态（0402）：待领取、办理中、待验收、退回还在办；已办结、已撤销是办完了
export const TASK_LIVE: TaskStatus[] = ['unclaimed', 'open', 'review', 'returned'];
const STATUS: Record<TaskStatus, [string, string]> = { unclaimed: [t('待领取'), 'warn'], open: [t('办理中'), ''], review: [t('待验收'), 'warn'], returned: [t('退回'), 'bad'], done: [t('已办结'), 'ok'], cancelled: [t('已撤销'), ''] };

// 任务列表：派给我的、我派出去的；有派任务权限的人看得到全部
// only 给出时是单个任务的页面（#/tasks/<id>）
export function Tasks({ me, only }: { me: Me; only?: string }) {
  const assign = can(me, 'task.assign');
  const seesCards = can(me, 'read.finance') || me.scoped?.includes('card.read');
  const { data, error, reload } = useViews<{ tasks: Task[]; steps: TaskStep[]; people: PeoplePick[]; cards: CardPick[]; types: TaskType[] }>({
    tasks: ['task'], steps: ['task_step'], people: ['people_pick'], cards: ['card_pick'], types: ['task_type'] });
  const [act, setAct] = useState<Act | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [showDone, setShowDone] = useState(false);
  if (!data) return <Loading error={error} />;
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
    setBusy(s.id); setErr('');
    try { await rpc('tick_task_step', { step: s.id, done: !s.done, note: null }); reload(); } catch (e) { setErr((e as Error).message); }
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
  const badge = (tv: Task, dueText: string, dueTone: string) => tv.status === 'open' ? <Badge tone={dueTone}>{dueText}</Badge> : <Badge tone={STATUS[tv.status][1]}>{STATUS[tv.status][0]}</Badge>;

  const card = (tv: Task) => {
    const steps = stepsOf(tv.id), [dueText, dueTone] = taskDue(tv, now), live = TASK_LIVE.includes(tv.status);
    // GitHub 议题类任务随议题办结或撤销（u 线 0570），正则里不手动办
    const linkedHr = tv.title.startsWith('人事 · ') || tv.title.startsWith('课题双选 · ') || tv.type === 'gh_issue';
    const working = tv.status === 'open' || tv.status === 'returned';
    const canDo = working && !linkedHr && (tv.mine || tv.can_manage);
    const ty = typeOf(tv);
    return (
      <section className="card task" key={tv.id}>
        <h3>{only ? t('步骤与办理') : <a href={`#/tasks/${tv.id}`}>{tv.title}</a>}
          {badge(tv, dueText, dueTone)}
          {steps.length > 0 && <span className="h3sub">{tv.steps_done} {tn('/ {steps} 步', { steps: tv.steps })}</span>}
        </h3>
        <p className="hint">
          {tv.mine ? t('办理人：本人') : t('办理人：{0}', { 0: tv.assignee_name ?? t('待领取') })}{ty && ty.code !== 'general' ? ` · ${ty.label}` : ''}{Number(tv.coin ?? 0) > 0 ? t(' · {0} 名义币', { 0: Number(tv.coin) }) : ''} · {tv.created_by === me.id ? t('本人创建') : t('{0} 指派', { 0: tv.creator_name ?? '—' })} · {day(tv.created_at)}
          {tv.due_date && <> {t('· 期限')} {day(tv.due_date)}</>}
          {tv.card_id && <> · <a href={`#/card/${tv.card_id}`}>{tv.card_name}</a></>}
          {tv.session_id && <> · <a href="#/finmeet">{t('财务人事会议交办')}</a></>}
        </p>
        {tv.type === 'gh_issue' && live && <p className="sub2">{t('在 GitHub 上合并 PR 或以完成关闭议题后自动办结；计时和名义币见')} <a href="#/tasks/rotation">{t('轮转')}</a></p>}
        {tv.status === 'returned' && tv.return_note && <p className="sub2">{t('退回：{0}', { 0: tv.return_note })}</p>}
        {tv.status === 'review' && <p className="sub2">{t('办理人已办完，等指派人验收{0}', { 0: tv.close_note ? t('：{0}', { 0: tv.close_note }) : '' })}</p>}
        {live && tv.progress && <p className="sub2">{t('进度：{0}（{1}）', { 0: tv.progress, 1: day(tv.progress_at ?? null) })}</p>}
        {tv.detail && <p className="task-detail">{tv.detail.split(/(#[/](?:hr[/][a-z]+[?](?:case|mail)|selection[?]case)=[a-f0-9-]+(?:&tab=mail)?|#[/]motion[/][a-f0-9-]{36})/).map((part,i)=>part.startsWith('#/hr/')||part.startsWith('#/selection?')?<a className="hr-task-button" key={i} href={part}>{t('办理此事项 →')}</a>:part.startsWith('#/motion/')?<a key={i} href={part}>{t('查看决议 →')}</a>:part)}</p>}
        {steps.length > 0 && (
          <ul className="tsteps">{steps.map((s) => (
            <li key={s.id} className={s.done ? 'done' : ''}>
              <label><input type="checkbox" checked={s.done} disabled={!canDo || busy === s.id} onChange={() => tick(s)} /><span>{s.text}</span></label>
              <span className="sub2">{[s.done && `${s.done_by_name ?? ''} ${day(s.done_at)}`, s.note].filter(Boolean).join(' · ')}</span>
              {canDo && <button className="ghost sm" onClick={() => setAct({ title: t('备注：{text}', { text: s.text }), submitLabel: t('保存'), hint: t('填写办理进度、单号、移交对象。'),
                fields: [{ name: 'note', label: t('备注'), value: s.note ?? '' }], run: (v) => rpc('tick_task_step', { step: s.id, done: null, note: v.note }) })}>{t('备注')}</button>}
            </li>
          ))}</ul>
        )}
        {!live && tv.close_note && <p className="sub2">{tv.status === 'done' ? t('办结说明') : t('撤销原因')}{t('：')}{tv.close_note}{tv.closed_by_name ? t('（{closed_by_name} {0}）', { closed_by_name: tv.closed_by_name, 0: day(tv.closed_at) }) : ''}</p>}
        <div className="acts">
          {tv.can_claim && <button className="sm" onClick={() => setAct({ title: t('领取：{title}', { title: tv.title }), submitLabel: t('领取'), hint: t('领取后由本人办理，指派人会收到通知。'), fields: [],
            run: () => rpc('claim_task', { id: tv.id }) })}>{t('领取')}</button>}
          {tv.can_accept && <button className="sm" onClick={() => setAct({ title: t('验收：{title}', { title: tv.title }), submitLabel: t('验收通过'), hint: t('验收通过即办结，办理人会收到通知。'),
            fields: [{ name: 'note', label: t('说明（选填）'), required: false }], run: (v) => rpc('accept_task', { id: tv.id, ok: true, note: v.note || null }) })}>{t('验收通过')}</button>}
          {tv.can_accept && <button className="sm ghost" onClick={() => setAct({ title: t('退回：{title}', { title: tv.title }), submitLabel: t('退回'), hint: t('退回给办理人重办，写明要改的地方。'),
            fields: [{ name: 'note', label: t('要改的地方') }], run: (v) => rpc('accept_task', { id: tv.id, ok: false, note: v.note }) })}>{t('退回')}</button>}
          {canDo && <button className="sm" disabled={tv.steps_done < tv.steps} title={tv.steps_done < tv.steps ? t('全部步骤勾选后方可办结') : undefined}
            onClick={() => setAct({ title: t('办结：{title}', { title: tv.title }), submitLabel: ty?.need_accept && tv.created_by !== me.id ? t('交验收') : t('办结'),
              hint: `${tv.steps > 0 ? t('{steps} 个步骤均已勾选。', { steps: tv.steps }) : t('该任务未分步骤，办理完成后直接办结。')}${ty?.need_accept && tv.created_by !== me.id ? t('这类任务要指派人验收，验收通过才算办结。') : ''}`,
              fields: [{ name: 'note', label: t('办结说明（选填）'), required: false }], run: (v) => rpc('finish_task', { id: tv.id, note: v.note || null }) })}>{ty?.need_accept && tv.created_by !== me.id ? t('交验收') : t('办结')}</button>}
          {canDo && tv.session_id && <button className="sm ghost" onClick={() => setAct(itemUpdateAct({ id: tv.id, title: tv.title, progress: tv.progress ?? null }))}>{t('更新进度')}</button>}
          {canDo && !tv.session_id && <button className="sm ghost" onClick={() => setAct({ title: t('更新进度：{title}', { title: tv.title }), submitLabel: t('保存'),
            hint: t('写明办到哪一步、下一步做什么；指派人会收到通知。联席会议决议的执行任务，进度同步到议题页，会上按这里汇报。'),
            fields: [{ name: 'note', label: t('进度'), type: 'area', value: tv.progress ?? '' }], run: (v) => rpc('task_progress', { task: tv.id, note: v.note }) })}>{t('更新进度')}</button>}
          {canDo && <button className="sm ghost" onClick={() => setAct({ title: t('新增步骤：{title}', { title: tv.title }), submitLabel: t('新增'), hint: t('追加在现有步骤之后。{STEPS_HINT}', { STEPS_HINT }),
            fields: [{ name: 'steps', label: t('新增步骤'), type: 'area' }], run: (v) => rpc('add_task_steps', { id: tv.id, steps: v.steps }) })}>{t('新增步骤')}</button>}
          {live && !linkedHr && tv.can_manage && <button className="sm ghost" onClick={() => setAct(editAct(tv))}>{t('修改')}</button>}
          {live && !linkedHr && tv.can_manage && <button className="sm ghost danger" onClick={() => setAct({ title: t('撤销：{title}', { title: tv.title }), submitLabel: t('撤销'), danger: true, hint: t('撤销后办理人无需继续办理，记录保留。'),
            fields: [{ name: 'note', label: t('撤销原因') }], run: (v) => rpc('cancel_task', { id: tv.id, note: v.note }) })}>{t('撤销')}</button>}
          {!live && !linkedHr && tv.can_manage && tv.assignee_id && <button className="sm ghost" onClick={() => setAct({ title: t('退回重办：{title}', { title: tv.title }), submitLabel: t('退回重办'), hint: t('任务重新开启，已勾选的步骤不变，办理人将收到通知。'),
            fields: [{ name: 'note', label: t('需重新办理的事项') }], run: (v) => rpc('reopen_task', { id: tv.id, note: v.note }) })}>{t('退回重办')}</button>}
        </div>
      </section>
    );
  };

  if (only) {
    const tv = data.tasks.find((x) => x.id === only);
    const dialog = act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger}
      onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />;
    if (!tv) return <><div className="top"><h2>{t('任务')}</h2></div><Empty>{t('该任务不存在或无权查看。')}<a href="#/tasks">{t('返回任务')}</a></Empty></>;
    const steps = stepsOf(tv.id), [dueText, dueTone] = taskDue(tv, now), live = TASK_LIVE.includes(tv.status);
    const ty = typeOf(tv), acc = !!ty?.need_accept, clm = !!ty?.need_claim;
    const at = tv.status === 'cancelled' ? 0 : tv.status === 'done' ? 4 : tv.status === 'review' ? 3 : tv.status === 'unclaimed' ? 1 : 2;
    return (
      <div className="wb obj">
        <ObjHead crumb={<><a href="#/tasks">{t('任务')}</a> › {tv.title}</>}
          eyebrow={[t('任务'), tv.mine ? t('办理人：本人') : t('办理人：{0}', { 0: tv.assignee_name ?? '—' }), tv.created_by === me.id ? t('本人创建') : t('{0} 指派', { 0: tv.creator_name ?? '—' })].join(' · ')} title={tv.title}
          badge={badge(tv, dueText, dueTone)}
          label={t('步骤进度')} value={tv.steps > 0 ? t('{steps_done} / {steps} 步', { steps_done: tv.steps_done, steps: tv.steps }) : live ? t('未分步骤') : t('已办结')}
          chart={steps.length > 0 ? <Track cap={t('各步骤 · 已完成与未完成')} segs={steps.map((x, i) => ({ cls: `${x.done ? 'sa' : 'sr'} big`, value: 1, text: `${i + 1}`, tip: t('第 {0} 步：{text}，{1}', { 0: i + 1, text: x.text, 1: x.done ? t('已完成{0}', { 0: x.done_by_name ? t('（{done_by_name} {0}）', { done_by_name: x.done_by_name, 0: day(x.done_at) }) : '' }) : t('未完成') }) }))} />
            : <Empty>{t('该任务未分步骤，办理完成后直接办结。')}</Empty>}
          facts={[[t('创建日期'), day(tv.created_at)], [t('期限'), tv.due_date ? day(tv.due_date) : t('未设')], ...(tv.card_id ? [[t('关联经费卡'), <a href={`#/card/${tv.card_id}`}>{tv.card_name}</a>] as [string, React.ReactNode]] : []),
            ...(tv.closed_at ? [[tv.status === 'done' ? t('办结日期') : t('撤销日期'), day(tv.closed_at)] as [string, string]] : [])]} />
        {tv.status !== 'cancelled' && <Stages path={[t('指派'), ...(clm ? [t('领取')] : []), t('办理'), ...(acc ? [t('验收')] : []), t('办结')].join(' › ')} at={at} items={[
          { nm: t('指派'), ds: t('指定办理人和期限'), v: day(tv.created_at), f: tv.created_by === me.id ? t('本人创建') : t('{0} 指派', { 0: tv.creator_name ?? '—' }) },
          ...(clm ? [{ nm: t('领取'), ds: t('办理人领取后开始办理'), v: tv.status === 'unclaimed' ? t('待领取') : t('已领取'), f: tv.claimed_at ? day(tv.claimed_at) : '' }] : []),
          { nm: t('办理'), ds: t('逐步勾选，可加备注'), v: tv.steps > 0 ? t('{steps_done} / {steps} 步', { steps_done: tv.steps_done, steps: tv.steps }) : t('未分步骤'), f: live ? dueText : '' },
          ...(acc ? [{ nm: t('验收'), ds: t('指派人验收，不通过的退回'), v: tv.status === 'review' ? t('待验收') : tv.accepted_at ? t('已验收') : tv.status === 'returned' ? t('退回') : t('未交'), f: tv.accepted_at ? day(tv.accepted_at) : '' }] : []),
          { nm: t('办结'), ds: acc ? t('验收通过即办结') : t('全部步骤完成后办结'), v: tv.status === 'done' ? t('已办结') : t('未办结'), f: tv.closed_at ? `${tv.closed_by_name ?? ''} ${day(tv.closed_at)}` : '' },
        ]} />}
        {err && <div className="msg bad" role="alert">{err}</div>}
        {card(tv)}
        {dialog}
      </div>
    );
  }

  return (
    <>
      <div className="top">
        <h2>{t('任务')}</h2>
        <button onClick={() => setAct(createAct())}>{t('新建任务')}</button>
      </div>
      <p className="lede">{t('每项任务指派一名办理人，可分若干步骤，逐步勾选，全部完成后办结。')}{assign ? t('可指派给任何人员，并可查看全部任务。') : t('可为本人创建任务；指派给本人的任务也在此列示。')}</p>
      {err && <div className="msg bad" role="alert">{err}</div>}

      {review.length > 0 && <>
        <h3 className="sec">{t('待本人验收')} <span className="h3sub">{review.length} {t('件')}</span></h3>
        {review.map(card)}
      </>}
      {pool.length > 0 && <>
        <h3 className="sec">{t('待领取的任务')} <span className="h3sub">{pool.length} {t('件')}</span></h3>
        {pool.map(card)}
      </>}

      <h3 className="sec">{t('指派给本人的任务')} <span className="h3sub">{mine.length} {t('件')}</span></h3>
      {mine.length === 0 ? <section className="card"><Empty>{t('暂无指派给本人的任务。')}</Empty></section> : mine.map(card)}

      {(others.length > 0 || assign) && <>
        <h3 className="sec">{assign ? t('他人办理中的任务') : t('本人指派的任务')} <span className="h3sub">{others.length} {t('件')}</span></h3>
        {others.length === 0 ? <section className="card"><Empty>{t('暂无他人办理中的任务。')}</Empty></section> : others.map(card)}
      </>}

      {closed.length > 0 && <>
        <h3 className="sec">{t('已办结和已撤销')} <span className="h3sub">{closed.length} {t('件')}</span>
          <button className="ghost sm" style={{ marginLeft: 12 }} onClick={() => setShowDone(!showDone)}>{showDone ? t('收起') : t('展开')}</button></h3>
        {showDone && closed.map(card)}
      </>}

      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </>
  );
}
