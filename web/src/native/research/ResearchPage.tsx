// 研究 › 研究目录（原生页面，shadcn/ui）。两栏：目录（默认）、研究单元申请；地址 /research[/apply][/<参数>]，切栏只换地址不重载整页。
// 目录一栏按课题列出全部研究单元（状态、本期阶段稿、最近里程碑），不列预算；数据取 api.research_unit 等，与旧页面（pages/Research.tsx）相同。
// 研究单元申请（UnitApplySeg）12-23 起按列表页重做，表单、权限和接口与旧组件共用。
import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useViews, type Me, type Project, type ProjectTag, type ResearchUnit, type UnitApply } from '../../api';
import { hostsUnits } from '../../hosts';
import { can, day } from '../../base';
import { UNIT_STATUS, unitHref } from '../../unitBasics';
import { ProjectEditDialog } from '../../pages/Projects';
import { milestone, RESEARCH_TAB_NAMES } from '../../pages/Research';
import { t, tn } from '../../i18n';
import { onPost } from '../../lens';
import { RESEARCH_TABS, researchHref, topicHref, type ResearchTab } from '../../nav';
import { useToolbar } from '@/app/Toolbar';
import { UnitApplySeg } from './UnitApplySeg';
import { Button, CheckLine, DataTable, Empty, Foot, Group, ListRow, Loading, Note, PageSegs, SectionHead, Segmented, Status, Tag, toneOf } from '../kit';

type DirFilter = 'active' | 'mine' | 'missing';
const FILTERS: [DirFilter, string][] = [['active', t('进行中')], ['mine', t('我参与的')], ['missing', t('本期未交')]];
const UUID = /^[0-9a-f-]{36}$/;
const ORDER: Record<string, number> = { active: 0, applying: 1, ended: 2 };
const TONE: Record<string, string> = { applying: 'warn', active: 'pri', ended: '' };
const path = (href: string) => href.replace(/^#/, '');

// 研究单元的状态徽标（进行中是「在走」，不打勾）
export const UnitStatus = ({ s }: { s: ResearchUnit['unit_status'] | null | undefined }) => (s ? <Status tone={toneOf(TONE[s])}>{UNIT_STATUS[s]}</Status> : null);
export const Dash = () => <span className="text-muted-foreground">—</span>;
export const Hint = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn('max-w-[96ch] text-small text-muted-foreground', className)}>{children}</p>;

export function NativeResearch({ me, tab: tab0 = 'dir', arg = '' }: { me: Me; tab?: ResearchTab; arg?: string }) {
  const [tab, setTab] = useState<ResearchTab>(tab0);
  const [sub, setSub] = useState(arg);
  const go = (k: ResearchTab, a = '') => { setTab(k); setSub(a); history.replaceState(history.state, '', path(researchHref(k, a))); };
  useToolbar({ primary: <Button main onClick={() => go('apply', 'new')}>{t('申请研究单元')}</Button> }, []);
  return (
    <>
      <div className="pt-4"><PageSegs value={tab} onChange={(k) => go(k)} options={RESEARCH_TABS.map((k): [ResearchTab, string] => [k, RESEARCH_TAB_NAMES[k]])} label={t('研究目录的分段')} /></div>
      {tab === 'apply' ? <UnitApplySeg me={me} focus={sub || undefined} onFormClose={() => go('apply')} /> : <DirList key={sub} me={me} arg={sub} />}
    </>
  );
}

function DirList({ me, arg = '' }: { me: Me; arg?: string }) {
  const { data, error, reload } = useViews<{ units: ResearchUnit[]; projects: Project[]; tags: ProjectTag[]; uapps: UnitApply[] }>({
    units: ['research_unit'], projects: ['project'], tags: ['project_tag'], uapps: ['unit_apply'] });
  const focus = UUID.test(arg) ? arg : '';
  const [f, setF] = useState<DirFilter>(() => (FILTERS.some(([k]) => k === arg) ? arg as DirFilter : 'active'));
  const [showEnded, setShowEnded] = useState(false);
  const [newTopic, setNewTopic] = useState(false);
  const focusEnded = !!focus && !!data?.units.some((u) => u.id === focus && u.unit_status === 'ended');
  useEffect(() => { if (focusEnded) setShowEnded(true); }, [focusEnded]);
  useEffect(() => {
    if (!data || !focus) return;
    document.querySelector<HTMLElement>(`[data-id="${focus}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [data, focus, showEnded]);
  if (!data) return <Loading error={error} />;
  const staff = can(me, 'budget.setup'), recorder = can(me, 'budget.evaluate');
  const pick = (k: DirFilter) => { setF(k); history.replaceState(history.state, '', path(researchHref('dir', k === 'active' ? '' : k))); };
  const ended = data.units.filter((u) => u.unit_status === 'ended').length;
  const match = (u: ResearchUnit) => (u.unit_status !== 'ended' || showEnded) && (
    f === 'mine' ? u.mine
    : f === 'missing' ? u.unit_status === 'active' && !u.snapshot_in
    : true);
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const star = new Set(data.tags.filter((tv) => tv.morningstar).map((tv) => tv.id));
  // 课题：在用的在前，按编号；看不到的课题（已停用而本人不是财务岗）按研究单元带出的编号和名称成组
  const bigs = data.projects.filter((p) => p.layer !== 'paper');
  const topics = bigs.filter(hostsUnits).sort((a, b) => Number(b.active) - Number(a.active) || a.code.localeCompare(b.code));
  const extra = [...new Map(data.units.filter((u) => !topics.some((p) => p.id === u.topic_id)).map((u) => [u.topic_id ?? '', u])).values()];
  const groups: { id: string; code: string; name: string; p?: Project }[] = [
    ...topics.map((p) => ({ id: p.id, code: p.code, name: p.name, p })),
    ...extra.map((u) => ({ id: u.topic_id ?? '', code: u.topic_code ?? '', name: u.topic_name ?? t('未挂课题') }))];
  const publics = bigs.filter((p) => !hostsUnits(p) && p.active).sort((a, b) => a.code.localeCompare(b.code));
  const unitsOf = (gid: string) => data.units.filter((u) => (u.topic_id ?? '') === gid);
  // 研究单元申请待本人办理的（中心负责人决定）：办理在本页「研究单元申请」一栏
  const todo = data.uapps.filter((u) => u.proposed && !u.return_note && me.role === 'director' && !!u.parent_ok_at).length;
  const shown = groups.map((g) => ({ g, all: unitsOf(g.id), rows: unitsOf(g.id).filter(match).sort((a, b) => ORDER[a.unit_status] - ORDER[b.unit_status] || a.code.localeCompare(b.code)) }))
    .filter(({ g, rows }) => rows.length > 0 || (f === 'active' && (g.p?.active ?? false)) || (f === 'mine' && g.p?.owner_id === me.id));
  const none = f === 'mine' ? t('本人不在任何研究单元里。去哪个研究单元由中心负责人安排，也可以申请成立研究单元。') : f === 'missing' ? t('进行中的研究单元本期都交了阶段稿。') : t('暂无研究单元。');
  return (
    <>
      <p className="mb-4 max-w-[80ch] text-sub text-muted-foreground">{tn('课题管钱，研究单元管迭代。这里按课题列出全部研究单元：状态、本期阶段稿交了没有、最近里程碑。阶段稿、质疑和投稿全中心公开，这一页不列预算；预算和支出在课题页和「{0}」。点一行进入研究单元主页，点课题名称进入课题页。', { 0: <a className="text-foreground underline underline-offset-2" href="/s-finance">{t('财务')}</a> })}</p>
      {todo > 0 && <Note className="mb-4">{tn('有 {n} 份研究单元申请等你办理，在「{0}」一栏里同意、退回或核对。', { n: todo, 0: <a className="font-medium text-brand underline underline-offset-2" href={path(researchHref('apply'))}>{t('研究单元申请')}</a> })}</Note>}
      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented label={t('筛选')} value={f} onChange={pick}
          options={FILTERS.filter(([k]) => k === f || (k === 'missing' ? onPost(me) || data.projects.some((p) => p.layer === 'big' && p.owner_id === me.id) : k !== 'mine' || data.units.some((u) => u.mine)))} />
        {ended > 0 && <CheckLine checked={showEnded} onChange={setShowEnded}><span className="text-sub text-muted-foreground">{t('显示已结束（{n} 个）', { n: ended })}</span></CheckLine>}
        {staff && <Button className="ml-auto" onClick={() => setNewTopic(true)}>{t('新立课题')}</Button>}
      </div>
      {shown.length === 0 && publics.length === 0 ? <Empty>{none}</Empty> : (
        <>
          {shown.length === 0 && <Empty>{f === 'active' ? t('没有符合的研究单元。') : none}</Empty>}
          {shown.map(({ g, all, rows }) => {
            const live = all.filter((u) => u.unit_status === 'active'), inN = live.filter((u) => u.snapshot_in).length;
            return (
              <section key={g.id || 'none'}>
                <SectionHead note={<>{tn('{n} 个单元 · 本期已交 {x}/{n}', { n: live.length, x: inN })}{g.p?.owner_name ? t(' · 课题负责人 {0}', { 0: g.p.owner_name }) : ''}{g.p ? t(' · 成员 {n} 人', { n: g.p.members }) : ''}</>}>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-small font-normal text-muted-foreground tabular-nums">{g.code}</span>
                    {g.p?.seen ? <a className="hover:text-brand" href={path(topicHref(g.id))}>{g.name}</a> : <span>{g.name}</span>}
                    {waiting.has(g.id) && <Status tone="wait" className="text-small font-normal">{t('待立项')}</Status>}{star.has(g.id) && <Tag>{t('晨星')}</Tag>}{g.p && !g.p.active && <Tag>{t('已停用')}</Tag>}
                  </span>
                </SectionHead>
                {rows.length === 0 ? <Empty>{t('暂无研究单元')}</Empty> : <UnitRows label={g.name} rows={rows} focus={focus} />}
              </section>);
          })}
          {publics.length > 0 && <section><SectionHead>{t('公共课题')}</SectionHead>
            <Group>{publics.map((p) => <ListRow key={p.id} title={<><span className="mr-2 text-small text-muted-foreground tabular-nums">{p.code}</span>{p.name}</>} sub={t('公共 · 只有预算和支出，无单元')} href={path(topicHref(p.id))} />)}</Group></section>}
          <Foot className="mt-4 max-w-[96ch]">{tn('本期是 {0} 起的两周。「本期已交」数的是进行中的研究单元本期交了阶段稿的个数。最近里程碑是本稿时间线上最近的一个点（投稿、评审结果、被拒、录用、发表等），全部的点和成果在「{1}」。已结束的研究单元只有负责人、名单里的人、财务岗和中心负责人看得到。', { 0: data.units[0] ? day(data.units[0].period_start) : '—', 1: <a className="underline underline-offset-2" href="/outcome">{t('成果')}</a> })}</Foot>
        </>
      )}
      {newTopic && <ProjectEditDialog target="new" onClose={() => setNewTopic(false)} onDone={reload} />}
    </>
  );
}

// 一组研究单元。阶段稿那一格点进这一期的稿子，其余点进研究单元主页
export function UnitRows({ rows, focus, label }: { rows: ResearchUnit[]; focus?: string; label: string }) {
  const draft = (u: ResearchUnit) => (u.unit_status !== 'active' ? <Dash /> : u.snapshot_in ? <a href={`/snapshot/${u.snapshot_id}`}><Status tone="done">{t('已交')}</Status></a> : t('未交'));
  const own = (u: ResearchUnit) => <>{u.owner_name ?? '—'}{u.mine ? t(' · 本人参与') : ''}</>;
  return <DataTable label={label} rows={rows} id={(u) => u.id} href={(u) => path(unitHref(u.id))} focus={focus}
    cols={[
      { key: 'code', label: t('编号'), width: 'w-28', cell: (u) => u.code },
      { key: 'name', label: t('研究单元 · 负责人'), main: true, cell: (u) => <span className={cn('flex flex-wrap items-baseline gap-x-2', u.unit_status === 'ended' && 'text-muted-foreground')}><span className="min-w-0">{u.name}</span><span className="text-small text-muted-foreground">{own(u)}</span></span> },
      { key: 'state', label: t('状态'), width: 'w-28', cell: (u) => <UnitStatus s={u.unit_status} /> },
      { key: 'draft', label: t('本期阶段稿'), width: 'w-28', cell: draft },
      { key: 'mile', label: t('最近里程碑'), width: 'w-3/10', wrap: true, wide: true, cell: (u) => milestone(u) || <Dash /> }]}
    phone={(u) => ({ title: u.name, value: u.unit_status === 'active' ? (u.snapshot_in ? t('阶段稿已交') : t('阶段稿未交')) : UNIT_STATUS[u.unit_status],
      sub: <>{u.code} · {own(u)}{milestone(u) && <span className="mt-1 block">{milestone(u)}</span>}</> })} />;
}
