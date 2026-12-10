import React, { useState } from 'react';
import { ObjHead, Stages, Track } from '../tree';
import { rpc, useViews, type CardPick, type Me, type PeoplePick, type Task, type TaskStep } from '../api';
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

// 任务列表：派给我的、我派出去的；有派任务权限的人看得到全部
// only 给出时是单个任务的页面（#/tasks/<id>）
export function Tasks({ me, only }: { me: Me; only?: string }) {
  const assign = can(me, 'task.assign');
  const seesCards = can(me, 'read.finance') || me.scoped?.includes('card.read');
  const { data, error, reload } = useViews<{ tasks: Task[]; steps: TaskStep[]; people: PeoplePick[]; cards: CardPick[] }>({
    tasks: ['task'], steps: ['task_step'], people: ['people_pick'], cards: ['card_pick'] });
  const [act, setAct] = useState<Act | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [showDone, setShowDone] = useState(false);
  if (!data) return <Loading error={error} />;
  const now = today();
  const people: [string, string][] = data.people.map((p) => [p.id, p.id === me.id ? t('{name}（本人）', { name: p.name }) : p.name]);
  const stepsOf = (id: string) => data.steps.filter((s) => s.task_id === id).sort((a, b) => a.sort - b.sort);
  const byDue = (a: Task, b: Task) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.created_at.localeCompare(b.created_at);
  const open = data.tasks.filter((tv) => tv.status === 'open').sort(byDue);
  const mine = open.filter((tv) => tv.mine), others = open.filter((tv) => !tv.mine);
  const closed = data.tasks.filter((tv) => tv.status !== 'open').sort((a, b) => (b.closed_at ?? '').localeCompare(a.closed_at ?? ''));

  const tick = async (s: TaskStep) => {
    setBusy(s.id); setErr('');
    try { await rpc('tick_task_step', { step: s.id, done: !s.done, note: null }); reload(); } catch (e) { setErr((e as Error).message); }
    setBusy('');
  };
  const createAct = (): Act => ({ title: t('新建任务'), submitLabel: t('创建'),
    hint: assign ? t('选定办理人即指派给该人员，对方可在「任务」中查看。{STEPS_HINT}', { STEPS_HINT }) : t('为本人创建的任务仅本人和中心负责人可见。{STEPS_HINT}', { STEPS_HINT }),
    fields: [{ name: 'title', label: t('任务名称') },
      ...(assign ? [{ name: 'assignee', label: t('办理人'), options: people, value: me.id }] : []),
      { name: 'due', label: t('期限（选填）'), type: 'date' as const, required: false },
      ...(seesCards && data.cards.length > 0 ? [{ name: 'card', label: t('关联经费卡（选填）'), options: data.cards.map((c): [string, string] => [c.id, `${c.name} · ${c.card_no}`]), required: false }] : []),
      { name: 'detail', label: t('说明（选填）'), type: 'area' as const, required: false },
      { name: 'steps', label: t('步骤（每行一步，选填）'), type: 'area' as const, required: false }],
    run: (v) => rpc('create_task', { title: v.title, assignee: v.assignee || null, due: v.due || null, card_id: v.card || null, detail: v.detail || null, steps: v.steps || null }) });
  const editAct = (tv: Task): Act => ({ title: t('修改任务：{title}', { title: tv.title }), submitLabel: t('保存'), hint: t('变更办理人、期限，对方将收到通知。步骤在任务上直接新增。'),
    fields: [{ name: 'title', label: t('任务名称'), value: tv.title },
      { name: 'assignee', label: t('办理人'), options: assign ? people : people.filter(([id]) => id === me.id || id === tv.assignee_id), value: tv.assignee_id },
      { name: 'due', label: t('期限（选填）'), type: 'date', required: false, value: tv.due_date ? day(tv.due_date) : '' },
      { name: 'detail', label: t('说明（选填）'), type: 'area', required: false, value: tv.detail ?? '' }],
    run: (v) => rpc('edit_task', { id: tv.id, title: v.title, assignee: v.assignee, due: v.due || null, detail: v.detail || null }) });

  const card = (tv: Task) => {
    const steps = stepsOf(tv.id), [dueText, dueTone] = taskDue(tv, now), live = tv.status === 'open';
    const linkedHr = tv.title.startsWith('人事 · ') || tv.title.startsWith('课题双选 · ');
    const canDo = live && !linkedHr && (tv.mine || tv.can_manage);
    return (
      <section className="card task" key={tv.id}>
        <h3>{only ? t('步骤与办理') : <a href={`#/tasks/${tv.id}`}>{tv.title}</a>}
          {live ? <Badge tone={dueTone}>{dueText}</Badge> : <Badge tone={tv.status === 'done' ? 'ok' : ''}>{tv.status === 'done' ? t('已办结') : t('已撤销')}</Badge>}
          {steps.length > 0 && <span className="h3sub">{tv.steps_done} {tn('/ {steps} 步', { steps: tv.steps })}</span>}
        </h3>
        <p className="hint">
          {tv.mine ? t('办理人：本人') : t('办理人：{0}', { 0: tv.assignee_name ?? '—' })} · {tv.created_by === me.id ? t('本人创建') : t('{0} 指派', { 0: tv.creator_name ?? '—' })} · {day(tv.created_at)}
          {tv.due_date && <> {t('· 期限')} {day(tv.due_date)}</>}
          {tv.card_id && <> · <a href={`#/card/${tv.card_id}`}>{tv.card_name}</a></>}
          {tv.session_id && <> · <a href="#/finmeet">{t('财务人事会议交办')}</a></>}
        </p>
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
          {canDo && <button className="sm" disabled={tv.steps_done < tv.steps} title={tv.steps_done < tv.steps ? t('全部步骤勾选后方可办结') : undefined}
            onClick={() => setAct({ title: t('办结：{title}', { title: tv.title }), submitLabel: t('办结'), hint: tv.steps > 0 ? t('{steps} 个步骤均已勾选。', { steps: tv.steps }) : t('该任务未分步骤，办理完成后直接办结。'),
              fields: [{ name: 'note', label: t('办结说明（选填）'), required: false }], run: (v) => rpc('finish_task', { id: tv.id, note: v.note || null }) })}>{t('办结')}</button>}
          {canDo && tv.session_id && <button className="sm ghost" onClick={() => setAct(itemUpdateAct({ id: tv.id, title: tv.title, progress: tv.progress ?? null }))}>{t('更新进度')}</button>}
          {canDo && !tv.session_id && <button className="sm ghost" onClick={() => setAct({ title: t('更新进度：{title}', { title: tv.title }), submitLabel: t('保存'),
            hint: t('写明办到哪一步、下一步做什么；指派人会收到通知。联席会议决议的执行任务，进度同步到议题页，会上按这里汇报。'),
            fields: [{ name: 'note', label: t('进度'), type: 'area', value: tv.progress ?? '' }], run: (v) => rpc('task_progress', { task: tv.id, note: v.note }) })}>{t('更新进度')}</button>}
          {canDo && <button className="sm ghost" onClick={() => setAct({ title: t('新增步骤：{title}', { title: tv.title }), submitLabel: t('新增'), hint: t('追加在现有步骤之后。{STEPS_HINT}', { STEPS_HINT }),
            fields: [{ name: 'steps', label: t('新增步骤'), type: 'area' }], run: (v) => rpc('add_task_steps', { id: tv.id, steps: v.steps }) })}>{t('新增步骤')}</button>}
          {live && !linkedHr && tv.can_manage && <button className="sm ghost" onClick={() => setAct(editAct(tv))}>{t('修改')}</button>}
          {live && !linkedHr && tv.can_manage && <button className="sm ghost danger" onClick={() => setAct({ title: t('撤销：{title}', { title: tv.title }), submitLabel: t('撤销'), danger: true, hint: t('撤销后办理人无需继续办理，记录保留。'),
            fields: [{ name: 'note', label: t('撤销原因') }], run: (v) => rpc('cancel_task', { id: tv.id, note: v.note }) })}>{t('撤销')}</button>}
          {!live && !linkedHr && tv.can_manage && <button className="sm ghost" onClick={() => setAct({ title: t('退回重办：{title}', { title: tv.title }), submitLabel: t('退回重办'), hint: t('任务重新开启，已勾选的步骤不变，办理人将收到通知。'),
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
    const steps = stepsOf(tv.id), [dueText, dueTone] = taskDue(tv, now), live = tv.status === 'open';
    const at = tv.status === 'cancelled' ? 0 : tv.status === 'done' ? 4 : 2;
    return (
      <div className="wb obj">
        <ObjHead crumb={<><a href="#/tasks">{t('任务')}</a> › {tv.title}</>}
          eyebrow={[t('任务'), tv.mine ? t('办理人：本人') : t('办理人：{0}', { 0: tv.assignee_name ?? '—' }), tv.created_by === me.id ? t('本人创建') : t('{0} 指派', { 0: tv.creator_name ?? '—' })].join(' · ')} title={tv.title}
          badge={live ? <Badge tone={dueTone}>{dueText}</Badge> : <Badge tone={tv.status === 'done' ? 'ok' : ''}>{tv.status === 'done' ? t('已办结') : t('已撤销')}</Badge>}
          label={t('步骤进度')} value={tv.steps > 0 ? t('{steps_done} / {steps} 步', { steps_done: tv.steps_done, steps: tv.steps }) : live ? t('未分步骤') : t('已办结')}
          chart={steps.length > 0 ? <Track cap={t('各步骤 · 已完成与未完成')} segs={steps.map((x, i) => ({ cls: `${x.done ? 'sa' : 'sr'} big`, value: 1, text: `${i + 1}`, tip: t('第 {0} 步：{text}，{1}', { 0: i + 1, text: x.text, 1: x.done ? t('已完成{0}', { 0: x.done_by_name ? t('（{done_by_name} {0}）', { done_by_name: x.done_by_name, 0: day(x.done_at) }) : '' }) : t('未完成') }) }))} />
            : <Empty>{t('该任务未分步骤，办理完成后直接办结。')}</Empty>}
          facts={[[t('创建日期'), day(tv.created_at)], [t('期限'), tv.due_date ? day(tv.due_date) : t('未设')], ...(tv.card_id ? [[t('关联经费卡'), <a href={`#/card/${tv.card_id}`}>{tv.card_name}</a>] as [string, React.ReactNode]] : []),
            ...(tv.closed_at ? [[tv.status === 'done' ? t('办结日期') : t('撤销日期'), day(tv.closed_at)] as [string, string]] : [])]} />
        {tv.status !== 'cancelled' && <Stages path={t('指派 › 办理 › 办结')} at={at} items={[
          { nm: t('指派'), ds: t('指定办理人和期限'), v: day(tv.created_at), f: tv.created_by === me.id ? t('本人创建') : t('{0} 指派', { 0: tv.creator_name ?? '—' }) },
          { nm: t('办理'), ds: t('逐步勾选，可加备注'), v: tv.steps > 0 ? t('{steps_done} / {steps} 步', { steps_done: tv.steps_done, steps: tv.steps }) : t('未分步骤'), f: live ? dueText : '' },
          { nm: t('办结'), ds: t('全部步骤完成后办结'), v: tv.status === 'done' ? t('已办结') : t('未办结'), f: tv.closed_at ? `${tv.closed_by_name ?? ''} ${day(tv.closed_at)}` : '' },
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
