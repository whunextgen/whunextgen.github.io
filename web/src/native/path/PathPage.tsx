// 成长主线（12-23 重做）：只有两段。平时：每两周做什么；晋升：凭什么成果。交成果申请，中心负责人认定即晋升。
// 有人员查看权限的人和中心负责人多一段「全中心」：待认定的申请、各级的人，点进去看平时、晋升和以前的记录，在那里认定身份。
import { useState } from 'react';
import { rpc, useViews, type Me, type PeoplePick } from '../../api';
import { day, today, type Field } from '../../ui';
import { t } from '../../i18n';
import { useToolbar } from '../../app/Toolbar';
import type { PathPerson, PathTask, RankChange } from '../../path';
import type { Assessment, Merit, PathAlert } from '../../growth';
import { unitHref } from '../../unitBasics';
import { ActDialog, FormSheet, Loading } from '../kit';
import { Group, GroupHead, GroupNone, GroupRow } from '../group';
import { ListPage, NavRow, PageSegs, Primary } from '../list';
import { RoutineNow, itemsOf, lacks, newest, span, type Ready, type Routine } from './parts';

interface Past { person_id: string; mine: boolean; code: string; rank_label: string; title: string; done_on: string; note: string | null; confirmed_by_name: string | null }
interface Act { title: string; hint?: string; label: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> }
interface Log { at: string; title: string; sub: string; href?: string }
const RANKS: [PathPerson['rank'], string][] = [['director', 'Director'], ['pi', 'PI'], ['rising_star', 'Rising Star'], ['researcher', 'Researcher'], ['assistant', 'Assistant'], ['intern', 'Intern']];
// 不按期判定的职责，只写明
const DUTY: Partial<Record<PathPerson['rank'], string>> = {
  assistant: t('负责一个研究单元，每两周稿子有推进并上研讨会讨论'),
  researcher: t('负责一个课题，带 Intern 和 Assistant'),
  rising_star: t('负责一个课题，带 Intern 和 Assistant；确保名下成果登记、经费按预算使用'),
  pi: t('每学年引入新学生、引入新项目，并带人') };
const WHAT: Record<Ready['kind'], string> = { ra: t('综述的链接'), researcher: t('研究论文的链接'), rising_star: t('毕业论文的链接'), pi: t('立项文件、批准文件或合同的链接') };
const ASSESS_ST: Record<Assessment['status'], string> = { applied: t('待认定'), examining: t('待认定'), recommended: t('待认定'), passed: t('已通过'), failed: t('未通过'), withdrawn: t('已撤回') };

// 一个人的两段和以前的记录
function Track({ p, tasks, routine, ready, past, changes, asm, onPosition }: { onPosition?: () => void; p: PathPerson; tasks: PathTask[]; routine: Routine[]; ready?: Ready; past: Past[]; changes: RankChange[]; asm: Assessment[] }) {
  const [per, setPer] = useState<string | null>(null);
  const rows = newest(routine), now = rows.find((r) => r.current), ended = rows.filter((r) => !r.current), duty = DUTY[p.rank];
  const list = tasks.filter((x) => x.person_id === p.person_id).sort((a, b) => a.seq - b.seq);
  const isOpen = (a: Assessment) => ['applied', 'examining', 'recommended'].includes(a.status), open = asm.filter(isOpen), old = asm.filter((a) => !isOpen(a));
  const sel = rows.find((r) => r.period_start === per);
  const log: Log[] = [
    ...changes.map((c): Log => ({ at: c.decided_at, title: t('{0} → {1}', { 0: c.from_label, 1: c.to_label }), sub: c.basis })),
    ...old.map((a): Log => ({ at: a.applied_at, title: t(a.kind_label), sub: ASSESS_ST[a.status], href: `#/assessment/${a.id}` })),
    ...past.map((x): Log => ({ at: x.done_on, title: x.title, sub: [x.rank_label, x.confirmed_by_name ? t('{0} 确认', { 0: x.confirmed_by_name }) : x.note].filter(Boolean).join(' · ') })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return <>
    <GroupHead right={now ? t('每两周 · 本期 {0}', { 0: span(now) }) : undefined}>{t('平时')}</GroupHead>
    {now && <RoutineNow r={now} />}
    {duty && <Group className={now ? 'mt-2' : undefined}><GroupRow><span className="min-w-0 flex-1">{duty}</span></GroupRow></Group>}
    {!now && !duty && <Group><GroupNone>{t('这一级没有每两周的要求。')}</GroupNone></Group>}

    <GroupHead right={ready ? t(ready.kind_label) : undefined}>{t('晋升')}</GroupHead>
    <Group>
      {list.length === 0 && <GroupNone>{t('这一级不再设晋升项。')}</GroupNone>}
      {list.map((x) => <NavRow key={x.code} strong title={t(x.title)} sub={x.detail && t(x.detail)} value={x.status === 'done' ? <span className="text-brand">{t('已认定')}</span> : x.progress && t('论文 {0}', { 0: x.progress })}
        onClick={x.code === 'st-position' && x.status !== 'done' && !open.some((a) => a.task_code === x.code) ? onPosition : undefined} />)}
      {open.map((a) => <NavRow key={a.id} title={a.task_code ? t('已申请：{0}', { 0: t(a.kind_label) }) : t('已申请')} sub={day(a.applied_at)} value={ASSESS_ST[a.status]} href={`#/assessment/${a.id}`} />)}
    </Group>
    {ready && ended.length > 0 && <>
      <GroupHead right={t('申请晋升时都要做到')}>{t('最近 {0} 期', { 0: ended.length })}</GroupHead>
      <Group>{ended.map((r) => { const no = lacks(r); return <NavRow key={r.period_start} title={span(r)} sub={no.length > 0 ? t('缺 {0}', { 0: no.join(t('、')) }) : undefined} value={r.done ? t('已做到') : t('没做到')} onClick={() => setPer(r.period_start)} />; })}</Group></>}
    {log.length > 0 && <>
      <GroupHead>{t('以前的记录')}</GroupHead>
      <Group>{log.map((x, i) => <NavRow key={i} title={x.title} sub={x.sub} value={day(x.at)} href={x.href} />)}</Group></>}
    {sel && <FormSheet open onClose={() => setPer(null)} title={span(sel)}><Group className="mt-1">{itemsOf(sel).map(([k, v]) => <GroupRow key={k}><span className="min-w-0 flex-1">{k}</span>
      <span className="shrink-0 text-sub text-muted-foreground">{v == null ? t('没有开，不计') : v ? t('已做到') : t('没做到')}</span></GroupRow>)}</Group></FormSheet>}
  </>;
}

// 全中心里点开的一个人
function PersonSheet({ p, tasks, changes, asm, onRank, onClose }: { p: PathPerson; tasks: PathTask[]; changes: RankChange[]; asm: Assessment[]; onRank?: () => void; onClose: () => void }) {
  const { data, error } = useViews<{ routine: Routine[]; ready: Ready[]; past: Past[] }>({ routine: ['path_routine', { person_id: p.person_id }], ready: ['path_ready', { person_id: p.person_id }], past: ['path_history', { person_id: p.person_id }] }, p.person_id);
  return <FormSheet open onClose={onClose} title={p.person_name}>
    {!data ? <Loading error={error} rows={4} /> : <div className="pb-2">
      <Group className="mt-1"><GroupRow><span className="min-w-0 flex-1">{t('身份')}</span><span className="shrink-0 text-sub text-muted-foreground">{p.rank_label}</span></GroupRow>
        {onRank && <NavRow title={t('认定身份')} onClick={onRank} />}</Group>
      <Track p={p} tasks={tasks} routine={data.routine} ready={data.ready[0]} past={data.past} changes={changes} asm={asm} />
    </div>}
  </FormSheet>;
}

export function NativePath({ me, start }: { me: Me; start?: string }) {
  const { data, error, reload } = useViews<{ people: PathPerson[]; tasks: PathTask[]; routine: Routine[]; ready: Ready[]; past: Past[]; changes: RankChange[]; asm: Assessment[]; alerts: PathAlert[]; merits: Merit[]; pick: PeoplePick[] }>({
    people: ['path_person'], tasks: ['path_tracker'], routine: ['path_routine', { mine: 'true' }], ready: ['path_ready', { mine: 'true' }], past: ['path_history', { mine: 'true' }], changes: ['rank_change'], asm: ['assessment'], alerts: ['path_alert'], merits: ['merit'], pick: ['people_pick'] });
  const [act, setAct] = useState<Act | null>(null);
  const [pick, setPick] = useState(start ?? '');
  const [seg, setSeg] = useState<'mine' | 'all' | null>(null);
  const mine = data?.people.find((p) => p.mine), ready = data?.ready[0];
  const seesAll = (data?.people ?? []).some((p) => !p.mine);
  const at = seg ?? (seesAll && (start || !mine || mine.rank === 'director') ? 'all' : 'mine');
  const note: Field = { name: 'note', label: t('说明'), type: 'area', required: false };
  const position: Act = { title: t('申请独立岗位认定'), label: t('申请'), hint: t('交聘任文件，由中心负责人认定。'), fields: [{ name: 'link', label: t('聘任文件的链接') }, note],
    run: (v) => rpc('apply_position', { link: v.link || null, note: v.note || null }) };
  const grant: Act = { title: t('申请 {0}', { 0: 'PI' }), label: t('申请'), hint: t('以中心名义申请或联合申请，并已获批的项目。国家级交立项或批准文件；100 万元以上的横向交签订的合同，金额按合同额。独立岗位也认定后即晋升。'),
    fields: [{ name: 'link', label: WHAT.pi }, { name: 'type', label: t('类别'), options: [['national', t('国家级')], ['horizontal', t('横向')]] }, { name: 'wan', label: t('金额（万元）'), type: 'number' },
      { name: 'role', label: t('牵头或联合'), options: [['lead', t('牵头')], ['joint', t('联合')]] }, note],
    run: (v) => rpc('apply_grant', { link: v.link || null, type: v.type || null, wan: v.wan || null, role: v.role || null, note: v.note || null }) };
  const apply = (r: Ready): Act => r.kind === 'pi' ? grant : ({ title: t('申请 {0}', { 0: t(r.kind_label) }), label: t('申请'), hint: t('成果上会讨论后提交。由中心负责人认定，认定通过即晋升。'),
    fields: [{ name: 'link', label: WHAT[r.kind] }, note],
    run: (v) => rpc('apply_assessment', { kind: r.kind, link: v.link || null, note: v.note || null }) });
  const canApply = at === 'mine' && !!ready?.can_apply;
  const waiting = (data?.asm ?? []).filter((a) => a.can_decide);
  useToolbar({ status: at === 'all' ? (waiting.length > 0 ? t('{n} 份待认定', { n: waiting.length }) : undefined) : mine?.rank_label,
    primary: canApply ? <Primary onClick={() => setAct(apply(ready!))}>{t('申请晋升')}</Primary> : undefined }, [at, waiting.length, mine?.rank_label, canApply]);
  if (!data) return <Loading error={error} />;
  const changesOf = (id: string) => data.changes.filter((c) => c.person_id === id), asmOf = (id: string) => data.asm.filter((a) => a.person_id === id);
  const sel = data.people.find((p) => p.person_id === pick);
  const people = [...data.pick].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const rankAct = (p: PathPerson): Act => ({ title: t('认定身份：{person_name}', { person_name: p.person_name }), label: t('认定'), hint: t('当前为 {rank_label}。升降都记一条，写明依据，并通知本人。', { rank_label: p.rank_label }),
    fields: [{ name: 'rank', label: t('身份'), options: [...RANKS].reverse().filter(([k]) => k !== p.rank) }, { name: 'basis', label: t('依据'), type: 'area', value: '' }],
    run: (v) => rpc('set_rank', { person: p.person_id, rank: v.rank, basis: v.basis }) });
  const merit: Act = { title: t('确认一项德行'), label: t('确认'), hint: t('组织和主持中心活动记亨，承担中心的公共事务记利'),
    fields: [{ name: 'user', label: t('成员'), options: people }, { name: 'virtue', label: t('记入'), options: [['heng', t('亨 · 组织和主持中心活动')], ['li', t('利 · 承担中心的公共事务')]] },
      { name: 'what', label: t('事项') }, { name: 'on', label: t('日期'), type: 'date', value: today() }],
    run: (v) => rpc('add_merit', { user: v.user, virtue: v.virtue, what: v.what, on: v.on }) };
  const byNo = (a: PathPerson, b: PathPerson) => (a.no ? 0 : 1) - (b.no ? 0 : 1) || (a.no ?? '').localeCompare(b.no ?? '', 'en', { numeric: true }) || a.person_name.localeCompare(b.person_name, 'zh');

  return (
    <ListPage>
      {seesAll && mine && <PageSegs value={at} onChange={setSeg} options={[['mine', t('本人')], ['all', t('全中心')]]} label={t('成长主线的分段')} />}

      {at === 'mine' && (mine ? <Track p={mine} tasks={data.tasks} routine={data.routine} ready={ready} past={data.past} changes={changesOf(mine.person_id)} asm={asmOf(mine.person_id)} onPosition={() => setAct(position)} />
        : <Group><GroupNone>{t('本人的人员档案尚未对应正则账号，请联系中心负责人。')}</GroupNone></Group>)}

      {at === 'all' && <>
        {waiting.length > 0 && <><GroupHead>{t('待认定')}</GroupHead>
          <Group>{waiting.map((a) => <NavRow key={a.id} strong title={a.person_name} sub={t(a.kind_label)} value={day(a.applied_at)} href={`#/assessment/${a.id}`} />)}</Group></>}
        {RANKS.map(([k, label]) => { const rows = data.people.filter((p) => p.rank === k).sort(byNo); return rows.length === 0 ? null : <div key={k}>
          <GroupHead right={t('{n} 人', { n: rows.length })}>{label}</GroupHead>
          <Group>{rows.map((p) => <NavRow key={p.person_id} title={p.person_name} sub={[p.no, !p.user_id && t('尚未登录')].filter(Boolean).join(' · ')} value={p.rank_since ? t('{0} 认定', { 0: day(p.rank_since) }) : ''} onClick={() => setPick(p.person_id)} />)}</Group></div>; })}
        {data.alerts.length > 0 && <><GroupHead>{t('须过问的研究单元')}</GroupHead>
          <Group>{data.alerts.map((a, i) => <NavRow key={i} title={a.subject} sub={a.what} href={a.project_id ? unitHref(a.project_id) : undefined} />)}</Group></>}
        {me.role === 'director' && <><GroupHead>{t('德行')}</GroupHead>
          <Group><NavRow title={t('确认一项德行')} onClick={() => setAct(merit)} />
            {[...data.merits].sort((a, b) => b.done_on.localeCompare(a.done_on)).slice(0, 10).map((m) => <NavRow key={m.id} title={m.user_name} sub={m.what} value={`${m.virtue === 'heng' ? t('亨') : t('利')} · ${day(m.done_on)}`} />)}</Group></>}
      </>}

      {sel && at === 'all' && <PersonSheet p={sel} tasks={data.tasks} changes={changesOf(sel.person_id)} asm={asmOf(sel.person_id)} onRank={sel.can_set_rank ? () => { setPick(''); setAct(rankAct(sel)); } : undefined} onClose={() => setPick('')} />}
      {act && <ActDialog key={act.title} title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </ListPage>
  );
}
