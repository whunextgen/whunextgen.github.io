// 任务 › 主线（0614、0645）：本人的主线任务与职责；中心负责人另有布置（/tasks/main/set）和各人的条目（/tasks/main/people）。
// 数据、判定、接口调用与 mainTask.tsx 相同；完成与否由正则自动判定，时间按北京时间。
import { useState } from 'react';
import { rpc, useViews, type Me, type Project } from '../../api';
import { go } from '../../bridge';
import { t } from '../../i18n';
import { ITEM_STATUS, bjAt, type ThesisUnit } from '../../mainTask';
import { researchHref } from '../../nav';
import { UNIT_STATUS, unitHref } from '../../unitBasics';
import type { Field } from '../../ui';
import { Loading, SearchPick, Segmented, notify } from '../kit';
import { Group } from '../group';
import { ActHost, type ListAct } from '../list';
import { DataTable } from '../table';
import { Blank, Btn, PaneHead, SectionHead } from '../split';
import { ActRow, Mini } from '../dir';

type Row = Record<string, any>;
const KIND: Record<string, string> = { phd: t('博士研究生'), master: t('硕士研究生'), postdoc: t('博士后'), ra: t('RA'), ri: t('RI'), teacher: t('教师') };
const COND: [string, string][] = [['thesis_unit', t('建立毕业论文研究单元（一次性）')], ['thesis_biweekly', t('毕业论文研究单元按期登记双周表（每期一条）')]];
const RANK_NAME: Record<string, string> = { intern: 'Intern', assistant: 'Assistant', researcher: 'Researcher', rising_star: 'Rising Star', pi: 'PI', director: 'Director' };
const DUTY_WHO: Record<string, string> = { intern: t('全体成员'), assistant: t('Assistant 起'), researcher: t('Researcher 起'), rising_star: t('Rising Star 起'), pi: t('PI 起') };
// 0645：逾期按学期计，第几次、怎么办的
const downNote = (r: Row) => !r.late_action ? null
  : r.late_action === 'post' ? t('岗位职责 · 本学期第 {0} 次', { 0: r.late_seq })
  : t('本学期第 {0} 次 · {1}', { 0: r.late_seq, 1: r.late_action === 'down' ? t('身份已下调为 {0}', { 0: RANK_NAME[r.late_to] ?? r.late_to }) : r.late_action === 'leave' ? t('已转办理离开') : t('与中心负责人面谈') });
const isDuty = (r: Row) => String(r.task_code ?? '').startsWith('duty_') || r.task_code === 'assist_github';
const kindOf = (r: Row) => (isDuty(r) ? (r.post ? t('岗位职责') : t('职责')) : t('主线'));
const state = (r: Row) => ITEM_STATUS[r.status]?.[0] ?? r.status;
const counts = (x: Row) => `${x.n_items} · ${x.n_done} · ${x.n_late}`;

export function MainPane({ me, view }: { me: Me; view: string }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ tasks: Row[]; items: Row[]; units: Project[]; th: ThesisUnit[]; term: Row[] }>({
    tasks: ['director_task'], items: ['director_task_item'], units: ['project', { owner_id: me.id }], th: ['thesis_unit', { owner_id: me.id }], term: ['dtask_term', { user_id: me.id }] });
  const [act, setAct] = useState<ListAct | null>(null);
  const [who, setWho] = useState('');
  if (!data) return <Loading error={error} />;
  const at = director && (view === 'set' || view === 'people') ? view : '';
  const mine = data.items.filter((r) => r.user_id === me.id), myThesis = data.th.find((x) => x.owner_id === me.id);
  const myUnits = data.units.filter((u) => u.layer === 'paper' && u.owner_id === me.id && u.unit_status !== 'ended').sort((a, b) => a.code.localeCompare(b.code));
  const needA = mine.some((r) => r.cond === 'thesis_unit' && (r.status === 'open' || r.status === 'overdue')) || (!myThesis && ['phd', 'master'].includes(me.school_role ?? ''));
  const switchOn = data.tasks.some((x) => x.switch_on), downOn = data.tasks.some((x) => x.down_on), term = data.term.find((x) => x.user_id === me.id && x.on);
  const run = (p: Promise<unknown>) => p.then((m) => { notify.ok(typeof m === 'string' && m ? m : t('已办')); reload(); }, notify.err);
  const plain = data.tasks.filter((x) => !String(x.code ?? '').startsWith('duty_')), duties = data.tasks.filter((x) => String(x.code ?? '').startsWith('duty_'));

  const editFields = (x?: Row): Field[] => [
    { name: 'title', label: t('任务标题'), value: x?.title ?? '' },
    { name: 'detail', label: t('说明（成员在任务页看到）'), type: 'area', required: false, value: x?.detail ?? '' },
    { name: 'kinds', label: t('对象（按身份类别）'), type: 'multi', value: (x?.kinds ?? ['phd', 'master']).join(','), options: Object.entries(KIND) },
    { name: 'cond', label: t('完成条件（正则自动判定）'), value: x?.cond ?? 'thesis_unit', options: COND },
    { name: 'due', label: t('截止时间（一次性任务；北京时间，如 2026-12-17 15:00）'), required: false, value: x?.due_at ? new Date(x.due_at).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 16) : '' },
    { name: 'starts', label: t('起始日期（按期任务从哪一期开始，选填）'), type: 'date', required: false, value: x?.starts_on ? String(x.starts_on).slice(0, 10) : '' },
    { name: 'coin', label: t('名义币规则（任务发币规则里的代码，按期完成时发）'), required: false, value: x?.coin_code ?? '' },
    { name: 'overdue', label: t('逾期处理'), value: x?.overdue ?? 'meet', options: [['meet', t('与布置人面谈')], ['none', t('不处理')]] },
    { name: 'active', label: t('启用'), type: 'check', value: x ? String(!!x.active) : 'false' },
  ];
  const edit = (x?: Row) => setAct({ title: x ? t('修改主线任务：{title}', { title: x.title }) : t('布置主线任务'), submitLabel: t('保存'),
    hint: t('一次性的任务填截止时间；按期的任务在每期登记日下达、当天 24:00 截止。'), fields: editFields(x),
    run: (v) => rpc('director_task_save', { id: x?.id ?? null, title: v.title, detail: v.detail || null, kinds: v.kinds, cond: v.cond,
      due: v.due ? `${v.due.replace(' ', 'T')}${v.due.length <= 16 ? ':00' : ''}+08:00` : null, starts: v.starts || null, coin: v.coin || null, overdue: v.overdue, active: v.active === 'true' }) });
  const dueOf = (x: Row) => (x.recur === 'post' ? t('加入助理岗名单起计时') : x.recur === 'period' ? t('每期登记日 24:00') + (x.starts_on ? t('（{0} 起）', { 0: String(x.starts_on).slice(5, 10) }) : '') : bjAt(x.due_at));
  const kinds = (x: Row) => (x.kinds ?? []).map((k: string) => KIND[k] ?? k).join(t('、'));
  // 本人的一条：有研究单元的进研究单元，登记账号的进轮转
  const hrefOf = (r: Row) => (r.task_code === 'assist_github' ? '#/tasks/rotation' : r.project_id ? unitHref(r.project_id, 'biweekly') : undefined);
  const notes = (r: Row) => [kindOf(r), r.period_start ? `${String(r.period_start).slice(5, 10)} ${t('一期')}` : null, r.manual ? t('由中心负责人确认完成') : null, downNote(r)].filter(Boolean).join(' · ');
  const confirmActs = (r: Row) => !(r.manual && (r.status === 'open' || r.status === 'overdue')) ? null : r.not_done_at ? t('已标未完成，下次判定时记逾期') : <span className="inline-flex gap-2">
    <Mini onClick={() => run(rpc('dtask_confirm', { item: r.id, done: true }))}>{t('确认完成')}</Mini>
    {new Date(r.due_at) < new Date() && <Mini onClick={() => run(rpc('dtask_confirm', { item: r.id, done: false }))}>{t('未完成')}</Mini>}</span>;
  const people = [...new Map(data.items.map((r) => [r.user_id, r.user_name])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'zh')) as [string, string][];
  const shown = data.items.filter((r) => !who || r.user_id === who);

  return <div>
    <PaneHead title={t('主线')} sub={term ? (term.downed ? t('{0}已逾期 {1} 次，身份已下调一级；本学期此后逾期只安排面谈。', { 0: term.term_label, 1: Number(term.n) })
      : Number(term.n) >= 1 ? t('{0}已逾期 {1} 次，再逾期一次将下调一级。', { 0: term.term_label, 1: Number(term.n) }) : t('{0}尚无逾期', { 0: term.term_label })) : undefined}
      actions={at === 'set' ? <Btn onClick={() => edit()}>{t('布置主线任务')}</Btn> : undefined} />
    {director && <Segmented className="mb-4 max-md:w-full" value={at} onChange={(k) => go(k ? `#/tasks/main/${k}` : '#/tasks/main', true)} options={[['', t('本人')], ['set', t('布置')], ['people', t('各人')]]} label={t('主线的分段')} />}

    {at === '' && <>
      {mine.length === 0 ? <Blank action={<Btn href="#/path">{t('看成长主线')}</Btn>}>{switchOn ? t('本人目前没有主线任务。') : t('主线任务尚未开始下达。')}</Blank>
        : <DataTable label={t('本人的主线任务与职责')} rows={mine} id={(r) => r.id} href={hrefOf} initial={['due', 'desc']} cols={[
          { key: 'title', label: t('任务'), main: true, cell: (r) => <>{r.title}<span className="block text-small text-muted-foreground">{notes(r)}</span></>, sort: (r) => r.title },
          { key: 'unit', label: t('研究单元'), wrap: true, wide: true, cell: (r) => r.project_name ?? '—', sort: (r) => r.project_name },
          { key: 'st', label: t('状态'), cell: (r) => <span className="text-foreground">{state(r)}</span>, sort: (r) => state(r) },
          { key: 'due', label: t('截止'), right: true, cell: (r) => bjAt(r.due_at), sort: (r) => r.due_at },
          { key: 'done', label: t('完成'), right: true, wide: true, cell: (r) => (r.done_at ? bjAt(r.done_at) : '—'), sort: (r) => r.done_at },
          { key: 'coin', label: t('名义币'), right: true, cell: (r) => (r.coins != null ? Number(r.coins) : '—'), sort: (r) => (r.coins != null ? Number(r.coins) : null) },
        ]} phone={(r) => ({ title: r.title, sub: [r.project_name, notes(r), t('{0} 截止', { 0: bjAt(r.due_at) }), r.coins != null && t('{0} 名义币', { 0: Number(r.coins) })].filter(Boolean).join(' · '), value: state(r) })} />}
      {downOn && <p className="mt-2 px-1 text-small text-muted-foreground">{t('主线任务和职责的逾期按学期合计：第一次与中心负责人面谈，第二次身份下调一级；Intern 不再下调，改为办理离开。岗位职责不计入身份。')}</p>}
      {needA && <><SectionHead note={myThesis ? undefined : t('每人标记一个')}>{t('毕业论文研究单元')}</SectionHead>
        {myThesis ? <Group><ActRow title={<a className="hover:underline" href={unitHref(myThesis.id)}>{myThesis.name}</a>} sub={myThesis.need_senior ? t('名单中须有一位博士研究生或博士后，请在「成员」中加入') : myThesis.code} value={UNIT_STATUS[myThesis.unit_status as 'active'] ?? myThesis.unit_status} /></Group>
          : myUnits.length === 0 ? <Blank action={<Btn href={researchHref('apply', 'new')}>{t('申请研究单元')}</Btn>}>{t('还没有研究单元。申请时勾选「作为本人的毕业论文研究单元」。')}</Blank>
            : <Group>{myUnits.map((u) => <ActRow key={u.id} title={<a className="hover:underline" href={unitHref(u.id)}>{u.name}</a>} sub={[u.code, u.parent_name, u.unit_status ? UNIT_STATUS[u.unit_status] : ''].filter(Boolean).join(' · ')}>
              <Mini onClick={() => run(rpc('set_unit_thesis', { unit: u.id, on: true }))}>{t('标记')}</Mini></ActRow>)}</Group>}</>}
    </>}

    {at === 'set' && <>
      {!switchOn && <p className="mb-3 px-1 text-sub text-muted-foreground">{t('还没有开始下达，')}<a className="text-brand hover:underline" href="#/admin/params">{t('到规则参数打开')}</a></p>}
      {plain.length === 0 ? <Blank action={<Btn onClick={() => edit()}>{t('布置主线任务')}</Btn>}>{t('还没有布置主线任务。')}</Blank>
        : <DataTable label={t('布置的主线任务')} rows={plain} id={(x) => x.id} cols={[
          { key: 'title', label: t('任务'), main: true, cell: (x) => <>{x.title}<span className="block text-small text-muted-foreground">{[kinds(x), x.cond_label].filter(Boolean).join(' · ')}</span></>, sort: (x) => x.title },
          { key: 'due', label: t('截止'), wrap: true, cell: dueOf, sort: (x) => x.due_at },
          { key: 'coin', label: t('名义币'), right: true, wide: true, cell: (x) => Number(x.coins), sort: (x) => Number(x.coins) },
          { key: 'n', label: t('下达 · 完成 · 逾期'), right: true, cell: counts, sort: (x) => Number(x.n_items) },
          { key: 'on', label: t('启用'), cell: (x) => (x.active ? t('已启用') : t('未启用')), sort: (x) => String(x.active) },
          { key: 'act', label: '', right: true, cell: (x) => x.recur !== 'post' && <Mini onClick={() => edit(x)}>{t('修改')}</Mini> },
        ]} phoneRow={(x) => <ActRow title={x.title} sub={[kinds(x), dueOf(x), x.cond_label, t('{0} 名义币', { 0: Number(x.coins) }), t('下达 {0}、完成 {1}、逾期 {2}', { 0: x.n_items, 1: x.n_done, 2: x.n_late })].filter(Boolean).join(' · ')} value={x.active ? undefined : t('未启用')}>{x.recur !== 'post' && <Mini onClick={() => edit(x)}>{t('修改')}</Mini>}</ActRow>} />}
      <SectionHead actions={<Btn href="#/admin/params">{t('改开关')}</Btn>}>{t('职责')}</SectionHead>
      <DataTable label={t('职责')} rows={duties} id={(x) => x.id} cols={[
        { key: 'title', label: t('职责'), main: true, cell: (x) => <>{x.title}<span className="block text-small text-muted-foreground">{x.manual ? t('中心负责人确认') : x.auto_src}</span></>, sort: (x) => x.title },
        { key: 'who', label: t('对象'), cell: (x) => (x.post === 'secretary' ? t('秘书岗') : DUTY_WHO[x.min_rank] ?? x.min_rank), sort: (x) => x.min_rank },
        { key: 'n', label: t('下达 · 完成 · 逾期'), right: true, cell: counts, sort: (x) => Number(x.n_items) },
        { key: 'on', label: t('开关'), cell: (x) => <span className={x.duty_on ? 'text-foreground' : undefined}>{x.duty_on ? t('已打开') : t('关')}</span>, sort: (x) => String(x.duty_on) },
      ]} phone={(x) => ({ title: x.title, sub: [x.post === 'secretary' ? t('秘书岗') : DUTY_WHO[x.min_rank] ?? x.min_rank, x.manual ? t('中心负责人确认') : x.auto_src, t('下达 {0}、完成 {1}、逾期 {2}', { 0: x.n_items, 1: x.n_done, 2: x.n_late })].join(' · '), value: x.duty_on ? t('已打开') : t('关') })} />
    </>}

    {at === 'people' && <>
      <div className="mb-3 flex max-w-72 items-center gap-2"><SearchPick required label={t('只看')} value={who} onChange={setWho} options={[['', t('全部')], ...people]} /></div>
      {shown.length === 0 ? <Blank action={<Btn href="#/tasks/main/set">{t('去布置')}</Btn>}>{t('还没有下达的条目。')}</Blank>
        : <DataTable label={t('各人的条目')} rows={shown} id={(r) => r.id} initial={['due', 'desc']} cols={[
          { key: 'who', label: t('成员'), cell: (r) => <span className="text-foreground">{r.user_name}<span className="block text-small text-muted-foreground">{KIND[r.user_kind] ?? ''}</span></span>, sort: (r) => r.user_name },
          { key: 'title', label: t('任务'), main: true, cell: (r) => <>{r.title}<span className="block text-small text-muted-foreground">{[r.period_start && `${String(r.period_start).slice(5, 10)} ${t('一期')}`, downNote(r)].filter(Boolean).join(' · ')}</span></>, sort: (r) => r.title },
          { key: 'unit', label: t('研究单元'), wrap: true, wide: true, cell: (r) => (r.project_id ? <a className="hover:underline" href={unitHref(r.project_id)}>{r.project_name}</a> : '—'), sort: (r) => r.project_name },
          { key: 'due', label: t('截止'), right: true, cell: (r) => bjAt(r.due_at), sort: (r) => r.due_at },
          { key: 'st', label: t('状态'), cell: (r) => <span className="text-foreground">{state(r)}</span>, sort: (r) => state(r) },
          { key: 'act', label: '', right: true, cell: confirmActs },
        ]} phoneRow={(r) => <ActRow title={`${r.user_name} · ${r.title}`} sub={[r.project_name, t('{0} 截止', { 0: bjAt(r.due_at) }), downNote(r)].filter(Boolean).join(' · ')} value={state(r)}>{confirmActs(r)}</ActRow>} />}
    </>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </div>;
}
