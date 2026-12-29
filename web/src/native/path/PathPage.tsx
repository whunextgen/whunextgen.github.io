// 成长主线（12-23 铺开）：平时每两周做什么，晋升凭什么成果；交成果申请，中心负责人认定即晋升。
// 有人员查看权限的人和中心负责人：左边是全中心和各级的人，右边是选中的那个人的主线，在那里认定级别。地址 /path、/path/me、/path/<人员档案>。
import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type PeoplePick } from '../../api';
import { day, today, type Field } from '../../ui';
import { t } from '../../i18n';
import { useToolbar } from '../../app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import type { PathPerson, PathTask, RankChange } from '../../path';
import type { Assessment, Merit, PathAlert } from '../../growth';
import { unitHref } from '../../unitBasics';
import { ActDialog, Loading } from '../kit';
import { Group, GroupNone, GroupRow } from '../group';
import { NavRow } from '../list';
import { Blank, Btn, PaneHead, SectionHead } from '../split';
import { DataTable } from '../table';
import { ActRow, DirPage, Main, Mini, OnePage, type DirGroup } from '../dir';
import { RoutineNow, itemsOf, newest, span, type Ready, type Routine } from './parts';

interface Past { person_id: string; mine: boolean; code: string; rank_label: string; title: string; done_on: string; note: string | null; confirmed_by_name: string | null }
interface Act { title: string; hint?: string; label: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> }
interface Log { at: string; title: string; sub: string; href?: string }
const RANKS: [PathPerson['rank'], string][] = [['director', 'Director'], ['pi', 'PI'], ['rising_star', 'Rising Star'], ['researcher', 'Researcher'], ['assistant', 'Assistant'], ['intern', 'Intern']];
// 不按期判定的职责，只写明
const DUTY: Partial<Record<PathPerson['rank'], string>> = {
  assistant: t('负责一个研究单元，每两周稿子有修订并在研讨会上汇报'),
  researcher: t('负责一个课题，带 Intern 和 Assistant'),
  rising_star: t('负责一个课题，带 Intern 和 Assistant；确保名下成果登记、经费按预算使用'),
  pi: t('每学年引入新学生、引入新项目，并带人') };
const WHAT: Record<Ready['kind'], string> = { ra: t('综述的链接'), researcher: t('研究论文的链接'), rising_star: t('毕业论文的链接'), pi: t('立项文件、批准文件或合同的链接') };
const ASSESS_ST: Record<Assessment['status'], string> = { applied: t('待认定'), examining: t('待认定'), recommended: t('待认定'), passed: t('已通过'), failed: t('未通过'), withdrawn: t('已撤回') };

// 一个人的两段和以前的记录
function Track({ p, tasks, routine, ready, past, changes, asm, onPosition }: { onPosition?: () => void; p: PathPerson; tasks: PathTask[]; routine: Routine[]; ready?: Ready; past: Past[]; changes: RankChange[]; asm: Assessment[] }) {
  const rows = newest(routine), now = rows.find((r) => r.current), ended = rows.filter((r) => !r.current), duty = DUTY[p.rank];
  const list = tasks.filter((x) => x.person_id === p.person_id).sort((a, b) => a.seq - b.seq);
  const isOpen = (a: Assessment) => ['applied', 'examining', 'recommended'].includes(a.status), open = asm.filter(isOpen), old = asm.filter((a) => !isOpen(a));
  const did = (v: boolean | null | undefined) => (v == null ? t('没有开') : v ? t('已做到') : t('没做到')), at = (r: Routine, i: number) => itemsOf(r)[i]?.[1];
  const log: Log[] = [
    ...changes.map((c): Log => ({ at: c.decided_at, title: t('{0} → {1}', { 0: c.from_label, 1: c.to_label }), sub: c.basis })),
    ...old.map((a): Log => ({ at: a.applied_at, title: t(a.kind_label), sub: ASSESS_ST[a.status], href: `#/assessment/${a.id}` })),
    ...past.map((x): Log => ({ at: x.done_on, title: x.title, sub: [x.rank_label, x.confirmed_by_name ? t('{0} 确认', { 0: x.confirmed_by_name }) : x.note].filter(Boolean).join(' · ') })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return <>
    <div className="@container"><div className="grid gap-x-6 @2xl:grid-cols-2">
      <section><SectionHead note={now ? t('本期 {0}', { 0: span(now) }) : undefined}>{t('平时')}</SectionHead>
        {now && <RoutineNow r={now} />}
        {duty && <Group className={now ? 'mt-2' : undefined}><GroupRow><span className="min-w-0 flex-1">{duty}</span></GroupRow></Group>}
        {!now && !duty && <Group><GroupNone>{t('这一级没有每两周的要求。')}</GroupNone></Group>}</section>
      <section><SectionHead note={ready ? t(ready.kind_label) : undefined}>{t('晋升')}</SectionHead>
        <Group>
          {list.length === 0 && <GroupNone>{t('这一级不再设晋升项。')}</GroupNone>}
          {list.map((x) => <ActRow key={x.code} title={t(x.title)} sub={x.detail && t(x.detail)} value={x.status === 'done' ? <span className="text-brand">{t('已认定')}</span> : x.progress && t('论文 {0}', { 0: x.progress })}>
            {x.code === 'st-position' && x.status !== 'done' && !open.some((a) => a.task_code === x.code) && onPosition && <Mini onClick={onPosition}>{t('申请认定')}</Mini>}</ActRow>)}
          {open.map((a) => <NavRow key={a.id} title={a.task_code ? t('已申请：{0}', { 0: t(a.kind_label) }) : t('已申请')} sub={day(a.applied_at)} value={ASSESS_ST[a.status]} href={`#/assessment/${a.id}`} />)}
        </Group></section>
    </div></div>
    {ready && ended.length > 0 && <>
      <SectionHead note={t('申请晋升时都要做到')}>{t('最近 {0} 期', { 0: ended.length })}</SectionHead>
      <DataTable label={t('最近各期')} rows={ended} id={(r) => r.period_start} initial={['at', 'desc']} cols={[
        { key: 'at', label: t('期'), main: true, cell: span, sort: (r) => r.period_start },
        ...itemsOf(ended[0]).map(([k], i) => ({ key: `i${i}`, label: k, cell: (r: Routine) => did(at(r, i)), sort: (r: Routine) => String(at(r, i)) })),
        { key: 'ok', label: t('结果'), cell: (r) => <span className={r.done ? 'text-brand' : 'text-foreground'}>{r.done ? t('已做到') : t('没做到')}</span>, sort: (r) => Number(r.done) },
      ]} phone={(r) => ({ title: span(r), sub: itemsOf(r).map(([k, v]) => `${k} ${did(v)}`).join(' · '), value: r.done ? t('已做到') : t('没做到') })} /></>}
    {log.length > 0 && <>
      <SectionHead>{t('以前的记录')}</SectionHead>
      <Group>{log.map((x, i) => (x.href ? <NavRow key={i} title={x.title} sub={x.sub} value={day(x.at)} href={x.href} /> : <ActRow key={i} title={x.title} sub={x.sub} value={day(x.at)} />))}</Group></>}
  </>;
}

// 全中心里选中的一个人
function PersonPane({ p, tasks, changes, asm, onRank }: { p: PathPerson; tasks: PathTask[]; changes: RankChange[]; asm: Assessment[]; onRank?: () => void }) {
  const { data, error } = useViews<{ routine: Routine[]; ready: Ready[]; past: Past[] }>({ routine: ['path_routine', { person_id: p.person_id }], ready: ['path_ready', { person_id: p.person_id }], past: ['path_history', { person_id: p.person_id }] }, p.person_id);
  return <div>
    <PaneHead title={p.person_name} sub={[p.rank_label, p.no, p.rank_since && t('{0} 认定', { 0: day(p.rank_since) }), !p.user_id && t('尚未登录')].filter(Boolean).join(' · ')} actions={onRank && <Btn onClick={onRank}>{t('认定级别')}</Btn>} />
    {!data ? <Loading error={error} rows={4} /> : <Track p={p} tasks={tasks} routine={data.routine} ready={data.ready[0]} past={data.past} changes={changes} asm={asm} />}
  </div>;
}

export function NativePath({ me, route }: { me: Me; route: string }) {
  const arg = route.split('?')[0].split('/')[2] ?? '', mobile = useIsMobile();
  const { data, error, reload } = useViews<{ people: PathPerson[]; tasks: PathTask[]; routine: Routine[]; ready: Ready[]; past: Past[]; changes: RankChange[]; asm: Assessment[]; alerts: PathAlert[]; merits: Merit[]; pick: PeoplePick[] }>({
    people: ['path_person'], tasks: ['path_tracker'], routine: ['path_routine', { mine: 'true' }], ready: ['path_ready', { mine: 'true' }], past: ['path_history', { mine: 'true' }], changes: ['rank_change'], asm: ['assessment'], alerts: ['path_alert'], merits: ['merit'], pick: ['people_pick'] });
  const [act, setAct] = useState<Act | null>(null);
  const mine = data?.people.find((p) => p.mine), ready = data?.ready[0];
  const seesAll = (data?.people ?? []).some((p) => !p.mine);
  // 看得到全中心的人：地址没写明时，自己有主线的先看自己，中心负责人先看全中心
  const first = mine && mine.rank !== 'director' ? 'me' : 'all', at = arg === 'me' || (!!mine && arg === mine.person_id) ? 'me' : arg || (seesAll ? (mobile ? '' : first) : 'me');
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
  const canApply = at === 'me' && !!ready?.can_apply;
  const waiting = (data?.asm ?? []).filter((a) => a.can_decide);
  const primary = canApply ? <Main onClick={() => setAct(apply(ready!))}>{t('申请晋升')}</Main> : undefined;
  if (!data) return <Loading error={error} />;
  const changesOf = (id: string) => data.changes.filter((c) => c.person_id === id), asmOf = (id: string) => data.asm.filter((a) => a.person_id === id);
  const people = [...data.pick].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const rankAct = (p: PathPerson): Act => ({ title: t('认定级别：{person_name}', { person_name: p.person_name }), label: t('认定'), hint: t('当前为 {rank_label}。升降都记一条，写明依据，并通知本人。', { rank_label: p.rank_label }),
    fields: [{ name: 'rank', label: t('级别'), options: [...RANKS].reverse().filter(([k]) => k !== p.rank) }, { name: 'basis', label: t('依据'), type: 'area', value: '' }],
    run: (v) => rpc('set_rank', { person: p.person_id, rank: v.rank, basis: v.basis }) });
  const merit: Act = { title: t('确认一项德行'), label: t('确认'), hint: t('组织和主持中心活动记亨，承担中心的公共事务记利'),
    fields: [{ name: 'user', label: t('成员'), options: people }, { name: 'virtue', label: t('记入'), options: [['heng', t('亨 · 组织和主持中心活动')], ['li', t('利 · 承担中心的公共事务')]] },
      { name: 'what', label: t('事项') }, { name: 'on', label: t('日期'), type: 'date', value: today() }],
    run: (v) => rpc('add_merit', { user: v.user, virtue: v.virtue, what: v.what, on: v.on }) };
  const byNo = (a: PathPerson, b: PathPerson) => (a.no ? 0 : 1) - (b.no ? 0 : 1) || (a.no ?? '').localeCompare(b.no ?? '', 'en', { numeric: true }) || a.person_name.localeCompare(b.person_name, 'zh');

  const own = mine ? <Track p={mine} tasks={data.tasks} routine={data.routine} ready={ready} past={data.past} changes={changesOf(mine.person_id)} asm={asmOf(mine.person_id)} onPosition={() => setAct(position)} />
    : <Blank action={<Btn href="#/account">{t('看我的账号')}</Btn>}>{t('本人的人员档案尚未对应正则账号，请联系中心负责人。')}</Blank>;
  const host = act && <ActDialog key={act.title} title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />;
  if (!seesAll) return <Solo status={mine?.rank_label} primary={primary} deps={[canApply]}>{own}{host}</Solo>;

  const director = me.role === 'director', merits = [...data.merits].sort((a, b) => b.done_on.localeCompare(a.done_on)).slice(0, 10);
  const all = <div><PaneHead title={t('全中心')} sub={RANKS.map(([k, label]) => [label, data.people.filter((p) => p.rank === k).length] as const).filter(([, n]) => n > 0).map(([label, n]) => `${label} ${n}`).join(' · ')} />
    <SectionHead note={waiting.length || undefined}>{t('待认定')}</SectionHead>
    <Group>{waiting.length === 0 && <GroupNone>{t('没有待认定的申请。')}</GroupNone>}{waiting.map((a) => <NavRow key={a.id} strong title={a.person_name} sub={t(a.kind_label)} value={day(a.applied_at)} href={`#/assessment/${a.id}`} />)}</Group>
    {data.alerts.length > 0 && <><SectionHead>{t('须过问的研究单元')}</SectionHead>
      <Group>{data.alerts.map((a, i) => (a.project_id ? <NavRow key={i} title={a.subject} sub={a.what} href={unitHref(a.project_id)} /> : <ActRow key={i} title={a.subject} sub={a.what} />))}</Group></>}
    {director && <><SectionHead actions={<Mini onClick={() => setAct(merit)}>{t('确认一项')}</Mini>}>{t('德行')}</SectionHead>
      <Group>{merits.length === 0 && <GroupNone>{t('还没有确认过。')}</GroupNone>}{merits.map((m) => <ActRow key={m.id} title={m.user_name} sub={m.what} value={`${m.virtue === 'heng' ? t('亨') : t('利')} · ${day(m.done_on)}`} />)}</Group></>}
  </div>;
  const groups: DirGroup[] = [{ items: [...(mine ? [{ key: 'me', label: t('本人'), value: mine.rank_label, href: '#/path/me' }] : []), { key: 'all', label: t('全中心'), value: waiting.length ? t('{n} 份待认定', { n: waiting.length }) : undefined, href: '#/path/all' }] },
    ...RANKS.map(([k, label]): DirGroup => { const rows = data.people.filter((p) => p.rank === k && !p.mine).sort(byNo); return { label, note: t('{n} 人', { n: rows.length }), items: rows.map((p) => ({ key: p.person_id, label: p.person_name, value: p.no ?? undefined, href: `#/path/${p.person_id}` })) }; })];
  return <>
    <DirPage title={t('成长主线')} home="#/path" groups={groups} value={arg ? at : null} first={first} primary={primary} deps={[data, canApply]} status={waiting.length > 0 ? t('{n} 份待认定', { n: waiting.length }) : undefined}>
      {(k) => { if (k === 'all') return all; if (k === 'me') return <div><PaneHead title={mine?.person_name ?? t('本人')} sub={mine?.rank_label} />{own}</div>;
        const p = data.people.find((x) => x.person_id === k);
        return p ? <PersonPane key={k} p={p} tasks={data.tasks} changes={changesOf(k)} asm={asmOf(k)} onRank={p.can_set_rank ? () => setAct(rankAct(p)) : undefined} /> : <Blank action={<Btn href="#/path/all">{t('看全中心')}</Btn>}>{t('没有这个人。')}</Blank>; }}
    </DirPage>
    {host}
  </>;
}

// 只有自己那一份的人：没有目录，直接是内容
function Solo({ status, primary, deps, children }: { status?: string; primary?: ReactNode; deps: unknown[]; children: ReactNode }) {
  useToolbar({ status, primary }, [status, ...deps]);
  return <OnePage>{children}</OnePage>;
}
