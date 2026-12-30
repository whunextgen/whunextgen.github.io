// 研究的三页（12-30 分两边）：/research 本人的（科研，MyResearch.tsx）；/research/all[/<筛选>] 全中心的目录（后台）；/research/apply 立项，两边都有。
// 目录按课题列出全部研究单元（投稿走到哪、本期阶段稿），不列预算；筛选和数用 stage.ts，总览上点进来的数和这里对得上。
// 研究单元申请（UnitApplySeg）12-23 起按列表页重做，表单、权限和接口与旧组件共用。
import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useViews, type Achievement, type Me, type Project, type ProjectTag, type ResearchUnit, type Submission, type UnitApply } from '../../api';
import { hostsUnits } from '../../hosts';
import { can } from '../../base';
import { unitHref } from '../../unitBasics';
import { ProjectEditDialog } from '../../pages/Projects';
import { day, today } from '../../base';
import { t, tn } from '../../i18n';
import { researchHref, topicHref, type ResearchTab } from '../../nav';
import { useToolbar } from '@/app/Toolbar';
import { DraftOpen, useLatest } from '../outcome/latest';
import { MyResearch } from './MyResearch';
import { DIR_FILTERS, dirFilter, dirMatch, noDraft, stageText, stageTone, yearsOf, type DirFilter } from './stage';
import { UnitApplySeg } from './UnitApplySeg';
import { Button, CheckLine, DataTable, Empty, Foot, Group, ListRow, Loading, Note, Page, SectionHead, Segmented, Status, Tag } from '../kit';

const UUID = /^[0-9a-f-]{36}$/;
const ORDER: Record<string, number> = { active: 0, applying: 1, ended: 2 };
const path = (href: string) => href.replace(/^#/, '');

export const Dash = () => <span className="text-muted-foreground">—</span>;
export const Hint = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn('max-w-[96ch] text-small text-muted-foreground', className)}>{children}</p>;

export function NativeResearch({ me, tab = 'mine', arg = '', query = '' }: { me: Me; tab?: ResearchTab; arg?: string; query?: string }) {
  if (tab === 'mine') { const start = new URLSearchParams(query).get('apply'); return <MyResearch key={start ?? ''} me={me} start={start} />; }
  return tab === 'apply' ? <ApplyPage key={arg} me={me} arg={arg} /> : <DirList key={arg} me={me} arg={arg} />;
}
function ApplyPage({ me, arg }: { me: Me; arg: string }) {
  const [focus, setFocus] = useState(arg), go = (a: string) => { setFocus(a); history.replaceState(history.state, '', path(researchHref('apply', a))); };
  useToolbar({ group: <Button kind="quiet" size="sm" href="#/apply">{t('课题立项')}</Button>, primary: <Button main onClick={() => go('new')}>{t('申请研究单元')}</Button> }, []);
  return <UnitApplySeg me={me} focus={focus || undefined} onFormClose={() => go('')} />;
}

type DirViews = { units: ResearchUnit[]; projects: Project[]; tags: ProjectTag[]; uapps: UnitApply[]; subs: Submission[]; achs: Achievement[] };
function DirList({ me, arg = '' }: { me: Me; arg?: string }) {
  const { data, error, reload } = useViews<DirViews>({ units: ['research_unit'], projects: ['project'], tags: ['project_tag'], uapps: ['unit_apply'], subs: ['submission'], achs: ['achievement'] });
  const focus = UUID.test(arg) ? arg : '';
  const [f, setF] = useState<DirFilter>(() => dirFilter(arg));
  const [showEnded, setShowEnded] = useState(false), [miss, setMiss] = useState(arg === 'missing');
  const [newTopic, setNewTopic] = useState(false);
  const focusEnded = !!focus && !!data?.units.some((u) => u.id === focus && u.unit_status === 'ended');
  useEffect(() => { if (focusEnded) setShowEnded(true); }, [focusEnded]);
  useEffect(() => {
    if (!data || !focus) return;
    document.querySelector<HTMLElement>(`[data-id="${focus}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [data, focus, showEnded]);
  const staff = can(me, 'budget.setup');
  useToolbar({ primary: staff ? <Button main onClick={() => setNewTopic(true)}>{t('新立课题')}</Button> : undefined }, [staff]);
  if (!data) return <Loading error={error} />;
  const at = (k: DirFilter, m: boolean) => { setF(k); setMiss(m); history.replaceState(history.state, '', path(researchHref('dir', k !== 'all' ? k : m ? 'missing' : ''))); }, pick = (k: DirFilter) => at(k, miss);
  const years = yearsOf(data), year = Number(today().slice(0, 4)), ended = data.units.filter((u) => u.unit_status === 'ended').length;
  // 勾了「本期未交」，几个筛选上的数也只数没交的，和下面的行一致
  const hit = (k: DirFilter, m: boolean) => (u: ResearchUnit) => (dirMatch(k, u, years(u.id), year) && (!m || noDraft(u))) || (k === 'all' && !m && showEnded && u.unit_status === 'ended');
  const match = hit(f, miss), count = (k: DirFilter) => data.units.filter(hit(k, miss)).length, lack = data.units.filter(hit(f, true)).length;
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const star = new Set(data.tags.filter((tv) => tv.morningstar).map((tv) => tv.id));
  // 课题：在用的在前，按编号；看不到的课题（已停用而本人不是财务岗）按研究单元带出的编号和名称成组
  const bigs = data.projects.filter((p) => p.layer !== 'paper');
  const topics = bigs.filter(hostsUnits).sort((a, b) => Number(b.active) - Number(a.active) || a.code.localeCompare(b.code));
  const extra = [...new Map(data.units.filter((u) => !topics.some((p) => p.id === u.topic_id)).map((u) => [u.topic_id ?? '', u])).values()];
  const groups: { id: string; code: string; name: string; p?: Project }[] = [
    ...topics.map((p) => ({ id: p.id, code: p.code, name: p.name, p })),
    ...extra.map((u) => ({ id: u.topic_id ?? '', code: u.topic_code ?? '', name: u.topic_name ?? t('未挂课题') }))];
  const publics = f === 'all' && !miss ? bigs.filter((p) => !hostsUnits(p) && p.active).sort((a, b) => a.code.localeCompare(b.code)) : [];
  const unitsOf = (gid: string) => data.units.filter((u) => (u.topic_id ?? '') === gid);
  // 研究单元申请待本人办理的（中心负责人决定）：在「立项」里办
  const todo = data.uapps.filter((u) => u.proposed && !u.return_note && me.role === 'director' && !!u.parent_ok_at).length;
  const shown = groups.map((g) => ({ g, all: unitsOf(g.id), rows: unitsOf(g.id).filter(match).sort((a, b) => ORDER[a.unit_status] - ORDER[b.unit_status] || a.code.localeCompare(b.code)) }))
    .filter(({ g, rows }) => rows.length > 0 || (f === 'all' && !miss && (g.p?.active ?? false)));
  return (
    <Page wide>
      {todo > 0 && <Note className="mb-4">{tn('有 {n} 份研究单元申请等你办理，在「{0}」里。', { n: todo, 0: <a className="font-medium text-brand underline underline-offset-2" href={path(researchHref('apply'))}>{t('立项')}</a> })}</Note>}
      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="max-w-full max-md:w-full"><Segmented label={t('筛选')} value={f} onChange={pick} options={DIR_FILTERS.filter(([k], i) => i < 6 || k === f).map(([k, label]): [DirFilter, string] => [k, `${label} ${count(k)}`])} /></div>
        {(lack > 0 || miss) && <CheckLine checked={miss} onChange={(v) => at(f, v)}><span className="text-sub text-muted-foreground">{t('本期未交（{n} 个）', { n: lack })}</span></CheckLine>}
        {ended > 0 && f === 'all' && !miss && <CheckLine checked={showEnded} onChange={setShowEnded}><span className="text-sub text-muted-foreground">{t('显示已结束（{n} 个）', { n: ended })}</span></CheckLine>}
      </div>
      {shown.length === 0 && <Empty>{miss ? t('进行中的研究单元本期都交了阶段稿。') : t('没有符合的研究单元。')}</Empty>}
      {shown.map(({ g, all, rows }) => {
        const live = all.filter((u) => u.unit_status === 'active'), inN = live.filter((u) => u.snapshot_in).length;
        return (
          <section key={g.id || 'none'}>
            <SectionHead note={[g.code, t('{n} 个单元', { n: live.length }), live.length > 0 && t('本期已交 {0}/{1}', { 0: inN, 1: live.length }), g.p?.owner_name].filter(Boolean).join(' · ')}>
              <span className="flex flex-wrap items-center gap-2">
                {g.p?.seen ? <a className="hover:text-brand" href={path(topicHref(g.id))}>{g.name}</a> : <span>{g.name}</span>}
                {waiting.has(g.id) && <Status tone="wait" className="text-small font-normal">{t('待立项')}</Status>}{star.has(g.id) && <Tag>{t('晨星')}</Tag>}{g.p && !g.p.active && <Tag>{t('已停用')}</Tag>}
              </span>
            </SectionHead>
            {rows.length === 0 ? <Empty>{t('暂无研究单元')}</Empty> : <UnitRows label={g.name} rows={rows} focus={focus} />}
          </section>);
      })}
      {publics.length > 0 && <section><SectionHead>{t('公共课题')}</SectionHead>
        <Group>{publics.map((p) => <ListRow key={p.id} title={<><span className="mr-2 text-small text-muted-foreground tabular-nums">{p.code}</span>{p.name}</>} href={path(topicHref(p.id))} />)}</Group></section>}
      <Foot className="mt-4">{t('本期从 {0} 起，两周一期。', { 0: data.units[0] ? day(data.units[0].period_start) : '—' })}</Foot>
      {newTopic && <ProjectEditDialog target="new" onClose={() => setNewTopic(false)} onDone={reload} />}
    </Page>
  );
}

// 一组研究单元。状态点进研究单元的「投稿和成果」，「看稿」就地打开最近交的一份（本期没交的是上一份），其余点进研究单元主页
export function UnitRows({ rows, focus, label }: { rows: ResearchUnit[]; focus?: string; label: string }) {
  const latest = useLatest();
  const draft = (u: ResearchUnit) => (u.unit_status !== 'active' ? <Dash /> : <span className="flex flex-wrap items-center gap-x-3">{u.snapshot_in ? <Status tone="done">{t('已交')}</Status> : t('未交')}{latest?.get(u.id) && <DraftOpen s={latest.get(u.id)!} />}</span>);
  const own = (u: ResearchUnit) => <>{u.owner_name ?? '—'}{u.mine ? t(' · 本人参与') : ''}</>;
  const state = (u: ResearchUnit) => <Status tone={stageTone(u)}>{t(u.stage_name)}{(u.stage_venue || u.stage_note) && <span className="ml-2 text-small text-muted-foreground">{u.stage_venue ?? u.stage_note}</span>}</Status>;
  return <DataTable label={label} rows={rows} id={(u) => u.id} href={(u) => path(unitHref(u.id))} focus={focus}
    cols={[
      { key: 'code', label: t('编号'), width: 'w-28', cell: (u) => u.code },
      { key: 'name', label: t('研究单元 · 负责人'), main: true, cell: (u) => <span className={cn('flex flex-wrap items-baseline gap-x-2', u.unit_status === 'ended' && 'text-muted-foreground')}><span className="min-w-0">{u.name}</span><span className="text-small text-muted-foreground">{own(u)}</span></span> },
      { key: 'state', label: t('状态'), width: 'w-1/4', wrap: true, cell: (u) => <a className="hover:text-brand" href={path(unitHref(u.id, 'outcome'))}>{state(u)}</a> },
      { key: 'draft', label: t('本期阶段稿'), width: 'w-44', cell: draft }]}
    phone={(u) => ({ title: u.name, value: u.unit_status === 'active' ? (u.snapshot_in ? t('阶段稿已交') : t('阶段稿未交')) : undefined,
      sub: <>{u.code} · {own(u)}<span className="mt-1 block">{state(u)}</span></> })} />;
}
