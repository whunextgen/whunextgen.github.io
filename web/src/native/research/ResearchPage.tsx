// 研究 › 研究目录（原生页面，shadcn/ui）。三栏：目录（默认）、双选、研究单元申请；地址 /research[/select|/apply][/<参数>]，切栏只换地址不重载整页。
// 目录一栏按课题列出全部研究单元（状态、本期阶段稿、本期双周表、最近里程碑），不列预算；数据取 api.research_unit 等，与旧页面（pages/Research.tsx）相同。
// 双选（select.tsx）和研究单元申请（Apply.tsx 的 UnitApplyCard）沿用原来的组件，放在 Legacy 容器里，流程、权限、数据不变。
import { useEffect, useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { ChevronRight, Plus } from 'lucide-react';
import { useViews, type Me, type Project, type ProjectTag, type ResearchUnit, type UnitApply } from '../../api';
import { can, day } from '../../ui';
import { UNIT_STATUS, unitHref } from '../../unitBasics';
import { ProjectEditDialog } from '../../pages/Projects';
import { SelectPage } from '../../select';
import { UnitApplyCard } from '../../pages/Apply';
import { milestone, RESEARCH_TAB_NAMES } from '../../pages/Research';
import { t, tn } from '../../i18n';
import { go as navigate } from '../../bridge';
import { RESEARCH_TABS, researchHref, topicHref, type ResearchTab } from '../../nav';
import { Legacy } from '@/components/legacy';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Empty, Loading, PageHeader, StatusBadge } from '../kit';

type DirFilter = 'active' | 'recruiting' | 'mine' | 'missing' | 'thesis';
const FILTERS: [DirFilter, string][] = [['active', t('进行中')], ['recruiting', t('在招募')], ['mine', t('我参与的')], ['missing', t('本期未交')], ['thesis', t('毕业论文')]];
// 毕业论文研究单元（api.thesis_unit，0681）：是否绑定 Aldine、最近一次阶段稿
interface Thesis { id: string; aldine_bound: boolean; last_snapshot_at: string | null }
const UUID = /^[0-9a-f-]{36}$/;
const ORDER: Record<string, number> = { active: 0, applying: 1, ended: 2 };
const TONE: Record<string, string> = { applying: 'warn', active: 'ok', ended: '' };
const path = (href: string) => href.replace(/^#/, '');

// 研究单元的状态徽标（与 unitBasics 的 UnitStatusBadge 同样的字和颜色）
export const UnitStatus = ({ s }: { s: ResearchUnit['unit_status'] | null | undefined }) => (s ? <StatusBadge tone={TONE[s]}>{UNIT_STATUS[s]}</StatusBadge> : null);
export const Dash = () => <span className="text-muted-foreground">—</span>;
export const Hint = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn('max-w-[96ch] text-xs leading-relaxed text-muted-foreground', className)}>{children}</p>;

// 一个研究单元本期的三项：阶段稿、双周表、停滞（窄屏卡片用）
export function UnitWeek({ u, stalled }: { u: ResearchUnit; stalled?: boolean }) {
  if (u.unit_status !== 'active') return null;
  return <>
    {u.snapshot_in ? <a href={`/snapshot/${u.snapshot_id}`}><StatusBadge tone="ok">{t('阶段稿已交')}</StatusBadge></a> : <StatusBadge>{t('阶段稿未交')}</StatusBadge>}
    {u.biweekly_in ? <StatusBadge tone="ok">{t('双周表已登')}</StatusBadge> : <StatusBadge>{t('双周表未登')}</StatusBadge>}
    {(stalled ?? (u.stall ?? 'active') !== 'active') && <StatusBadge tone="bad">{t('停滞')}</StatusBadge>}
  </>;
}

export function NativeResearch({ me, tab: tab0 = 'dir', arg = '' }: { me: Me; tab?: ResearchTab; arg?: string }) {
  const [tab, setTab] = useState<ResearchTab>(tab0);
  const [sub, setSub] = useState(arg);
  const go = (k: ResearchTab) => { setTab(k); setSub(''); history.replaceState(null, '', path(researchHref(k))); };
  return (
    <>
      <PageHeader title={t('研究目录')} actions={<a className={buttonVariants({ size: 'sm' })} href={path(researchHref('apply', 'new'))}><Plus />{t('申请研究单元')}</a>} />
      <Tabs value={tab} onValueChange={(v) => go(v as ResearchTab)} className="mb-4">
        <TabsList>{RESEARCH_TABS.map((k) => <TabsTrigger key={k} value={k}>{RESEARCH_TAB_NAMES[k]}</TabsTrigger>)}</TabsList>
      </Tabs>
      {tab === 'select' ? <Legacy className="in-tab"><SelectPage me={me} inDir /></Legacy>
        : tab === 'apply' ? <Legacy className="in-tab"><UnitApplyCard me={me} focus={sub || undefined} /></Legacy>
        : <DirList key={sub} me={me} arg={sub} />}
    </>
  );
}

function DirList({ me, arg = '' }: { me: Me; arg?: string }) {
  const { data, error, reload } = useViews<{ units: ResearchUnit[]; projects: Project[]; tags: ProjectTag[]; uapps: UnitApply[]; thesis: Thesis[] }>({
    units: ['research_unit'], projects: ['project'], tags: ['project_tag'], uapps: ['unit_apply'], thesis: ['thesis_unit'] });
  const focus = UUID.test(arg) ? arg : '';
  const [f, setF] = useState<DirFilter>(() => (FILTERS.some(([k]) => k === arg) ? arg as DirFilter : 'active'));
  const [showEnded, setShowEnded] = useState(false);
  const [newTopic, setNewTopic] = useState(false);
  const focusEnded = !!focus && !!data?.units.some((u) => u.id === focus && u.unit_status === 'ended');
  useEffect(() => { if (focusEnded) setShowEnded(true); }, [focusEnded]);
  useEffect(() => {
    if (!data || !focus) return;
    // 窄屏和宽屏各有一份（卡片 / 表格），定位到看得见的那一个
    const el = [...document.querySelectorAll<HTMLElement>(`[data-unit="${focus}"]`)].find((x) => x.offsetParent !== null);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [data, focus, showEnded]);
  if (!data) return <Loading error={error} />;
  const staff = can(me, 'budget.setup'), recorder = can(me, 'budget.evaluate');
  const pick = (k: DirFilter) => { setF(k); history.replaceState(null, '', path(researchHref('dir', k === 'active' ? '' : k))); };
  const ended = data.units.filter((u) => u.unit_status === 'ended').length;
  const thesis = new Map(data.thesis.map((x) => [x.id, x]));
  const match = (u: ResearchUnit) => (u.unit_status !== 'ended' || showEnded) && (
    f === 'recruiting' ? u.unit_status === 'active' && u.recruiting
    : f === 'mine' ? u.mine
    : f === 'missing' ? u.unit_status === 'active' && !u.snapshot_in
    : f === 'thesis' ? thesis.has(u.id)
    : true);
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const star = new Set(data.tags.filter((tv) => tv.morningstar).map((tv) => tv.id));
  // 课题：在用的在前，按编号；看不到的课题（已停用而本人不是财务岗）按研究单元带出的编号和名称成组
  const bigs = data.projects.filter((p) => p.layer !== 'paper');
  const topics = bigs.filter((p) => p.kind !== 'public').sort((a, b) => Number(b.active) - Number(a.active) || a.code.localeCompare(b.code));
  const extra = [...new Map(data.units.filter((u) => !topics.some((p) => p.id === u.topic_id)).map((u) => [u.topic_id ?? '', u])).values()];
  const groups: { id: string; code: string; name: string; p?: Project }[] = [
    ...topics.map((p) => ({ id: p.id, code: p.code, name: p.name, p })),
    ...extra.map((u) => ({ id: u.topic_id ?? '', code: u.topic_code ?? '', name: u.topic_name ?? t('未挂课题') }))];
  const publics = bigs.filter((p) => p.kind === 'public' && p.active).sort((a, b) => a.code.localeCompare(b.code));
  const unitsOf = (gid: string) => data.units.filter((u) => (u.topic_id ?? '') === gid);
  // 研究单元申请待本人办理的（课题负责人同意、助理核对）：办理在本页「研究单元申请」一栏
  const todo = data.uapps.filter((u) => u.proposed && !u.return_note && ((u.can_ok && !u.parent_ok_at) || (recorder && !!u.parent_ok_at && !!u.meeting_on))).length;
  const shown = groups.map((g) => ({ g, all: unitsOf(g.id), rows: unitsOf(g.id).filter(match).sort((a, b) => ORDER[a.unit_status] - ORDER[b.unit_status] || a.code.localeCompare(b.code)) }))
    .filter(({ g, rows }) => rows.length > 0 || (f === 'active' && (g.p?.active ?? false)) || (f === 'mine' && g.p?.owner_id === me.id));
  const none = f === 'mine' ? t('本人不在任何研究单元里。可以在「双选」里找研究，或申请成立研究单元。') : f === 'missing' ? t('进行中的研究单元本期都交了阶段稿。') : f === 'thesis' ? t('还没有标记为毕业论文的研究单元。') : t('暂无研究单元。');
  return (
    <>
      <p className="mb-4 max-w-[80ch] text-[13px] text-muted-foreground">{tn('课题管钱，研究单元管迭代。这里按课题列出全部研究单元：状态、本期阶段稿交了没有、本期双周表登了没有、最近里程碑。阶段稿、质疑和投稿全中心公开，这一页不列预算；预算和支出在课题页和「{0}」。点一行进入研究单元主页，点课题名称进入课题页。', { 0: <a className="text-foreground underline underline-offset-2" href="/s-finance">{t('财务')}</a> })}</p>
      {todo > 0 && <Alert className="mb-4 border-warn/30 bg-warn/5"><AlertDescription className="text-foreground">{tn('有 {n} 份研究单元申请等你办理，在「{0}」一栏里同意、退回或核对。', { n: todo, 0: <a className="font-medium text-brand underline underline-offset-2" href={path(researchHref('apply'))}>{t('研究单元申请')}</a> })}</AlertDescription></Alert>}
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="-mx-4 max-w-[calc(100%+2rem)] overflow-x-auto px-4 md:mx-0 md:px-0">
          <ToggleGroup type="single" variant="outline" size="sm" value={f} onValueChange={(v) => v && pick(v as DirFilter)} aria-label={t('筛选')}>
            {FILTERS.map(([k, label]) => <ToggleGroupItem key={k} value={k} className="px-3 data-[state=on]:bg-brand-soft data-[state=on]:text-brand">{label}</ToggleGroupItem>)}
          </ToggleGroup>
        </div>
        {ended > 0 && <Label className="gap-2 text-xs font-normal text-muted-foreground"><Checkbox checked={showEnded} onCheckedChange={(c) => setShowEnded(c === true)} />{t('显示已结束（{n} 个）', { n: ended })}</Label>}
        {staff && <Button variant="outline" size="sm" className="ml-auto" onClick={() => setNewTopic(true)}>{t('新立课题')}</Button>}
      </div>
      {shown.length === 0 && (publics.length === 0 || f === 'thesis') ? <Empty>{none}</Empty> : (
        <div className="space-y-4">
          {shown.length === 0 && <Empty>{f === 'active' ? t('没有符合的研究单元。') : none}</Empty>}
          {shown.map(({ g, all, rows }) => {
            const live = all.filter((u) => u.unit_status === 'active'), inN = live.filter((u) => u.snapshot_in).length;
            return (
              <Card key={g.id || 'none'} className="gap-0 py-0">
                <CardHeader className="gap-1 border-b py-3">
                  <CardTitle className="flex flex-wrap items-center gap-2 text-[15px]">
                    <span className="font-mono text-xs text-muted-foreground">{g.code}</span>
                    {g.p?.seen ? <a className="hover:text-brand" href={path(topicHref(g.id))}>{g.name}</a> : <span>{g.name}</span>}
                    {waiting.has(g.id) && <StatusBadge tone="warn">{t('待立项')}</StatusBadge>}{star.has(g.id) && <StatusBadge>{t('晨星')}</StatusBadge>}{g.p && !g.p.active && <StatusBadge>{t('已停用')}</StatusBadge>}
                  </CardTitle>
                  <CardDescription className="text-xs">{tn('{n} 个单元 · 本期已交 {x}/{n}', { n: live.length, x: inN })}{g.p?.owner_name ? t(' · 课题负责人 {0}', { 0: g.p.owner_name }) : ''}{g.p ? t(' · 成员 {n} 人', { n: g.p.members }) : ''}</CardDescription>
                </CardHeader>
                <CardContent className="px-0">
                  {rows.length === 0 ? <Empty className="px-4 py-3">{t('暂无研究单元')}</Empty> : <UnitRows rows={rows} focus={focus} thesis={f === 'thesis' ? thesis : undefined} />}
                </CardContent>
              </Card>);
          })}
          {publics.length > 0 && f !== 'thesis' && (
            <Card className="gap-0 py-0">
              <CardHeader className="border-b py-3"><CardTitle className="text-[15px]">{t('公共课题')}</CardTitle></CardHeader>
              <CardContent className="px-0">
                <ul className="divide-y">{publics.map((p) => (
                  <li key={p.id}><a href={path(topicHref(p.id))} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50">
                    <span className="font-mono text-xs text-muted-foreground">{p.code}</span><b className="font-medium">{p.name}</b>
                    <span className="hidden text-xs text-muted-foreground sm:inline">{t('公共 · 只有预算和支出，无单元')}</span><ChevronRight className="ml-auto size-4 text-muted-foreground" /></a></li>))}</ul>
              </CardContent>
            </Card>)}
          <Hint>{tn('本期是 {0} 起的两周。「本期已交」数的是进行中的研究单元本期交了阶段稿的个数；双周表只在每期第一天登记；连续两期没登的标「停滞」。最近里程碑是本稿时间线上最近的一个点（投稿、评审结果、被拒、录用、发表等），全部的点和成果在「{1}」。已结束的研究单元只有负责人、名单里的人、财务岗和中心负责人看得到。', { 0: data.units[0] ? day(data.units[0].period_start) : '—', 1: <a className="underline underline-offset-2" href="/outcome">{t('成果')}</a> })}</Hint>
        </div>
      )}
      {newTopic && <Legacy><ProjectEditDialog target="new" onClose={() => setNewTopic(false)} onDone={reload} /></Legacy>}
    </>
  );
}

// 一组研究单元：窄屏一行一张卡片，宽屏表格（与课题页「研究单元」一栏共用）。stalledIds 给了的按它标「停滞」，否则按研究目录的 stall（与兑换拦截同一判断，0642）
// thesis 给了的（「毕业论文」筛选）：最后一列换成毕业论文的两项——Aldine 是否已绑、最近一次阶段稿
const ThesisState = ({ x }: { x?: Thesis }) => <span className="inline-flex flex-wrap items-center gap-1.5"><StatusBadge tone={x?.aldine_bound ? 'ok' : ''}>{x?.aldine_bound ? t('已绑 Aldine') : t('未绑 Aldine')}</StatusBadge><span className="text-xs text-muted-foreground">{x?.last_snapshot_at ? t('最近阶段稿 {0}', { 0: day(x.last_snapshot_at) }) : t('还没交过阶段稿')}</span></span>;
export function UnitRows({ rows, focus, stalledIds, extra, thesis }: { rows: ResearchUnit[]; thesis?: Map<string, Thesis>; focus?: string; stalledIds?: Set<string>; extra?: (u: ResearchUnit) => ReactNode }) {
  const isStalled = (u: ResearchUnit) => (stalledIds ? stalledIds.has(u.id) : (u.stall ?? 'active') !== 'active');
  return <>
    <ul className="divide-y md:hidden">
      {rows.map((u) => (
        <li key={u.id} id={`ru-${u.id}`} data-unit={u.id} className={cn('scroll-mt-20', focus === u.id && 'bg-brand-soft/60', u.unit_status === 'ended' && 'opacity-60')}>
          <div className="flex items-start gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <a href={path(unitHref(u.id))} className="flex items-baseline gap-2"><span className="shrink-0 font-mono text-[11px] text-muted-foreground">{u.code}</span><b className="min-w-0 font-medium">{u.name}</b></a>
              <div className="text-xs text-muted-foreground">{u.owner_name ?? '—'}{u.mine ? t(' · 本人参与') : ''}</div>
              <div className="flex flex-wrap items-center gap-1.5"><UnitStatus s={u.unit_status} />{u.unit_status === 'active' && u.recruiting && <StatusBadge tone="pri">{t('招募')}</StatusBadge>}<UnitWeek u={u} stalled={isStalled(u)} />{extra?.(u)}</div>
              {thesis ? <ThesisState x={thesis.get(u.id)} /> : milestone(u) && <div className="text-xs text-muted-foreground">{milestone(u)}</div>}
            </div>
            <a href={path(unitHref(u.id))} aria-label={u.name}><ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground" /></a>
          </div>
        </li>))}
    </ul>
    <Table className="hidden md:table">
      <TableHeader><TableRow>
        <TableHead className="w-24 pl-4">{t('编号')}</TableHead><TableHead>{t('研究单元 · 负责人')}</TableHead><TableHead>{t('状态')}</TableHead>
        <TableHead>{t('本期阶段稿')}</TableHead><TableHead>{t('本期双周表')}</TableHead><TableHead className="pr-4">{thesis ? t('毕业论文') : t('最近里程碑')}</TableHead>
      </TableRow></TableHeader>
      <TableBody>
        {rows.map((u) => (
          <TableRow key={u.id} id={`ru-${u.id}-w`} data-unit={u.id} data-state={focus === u.id ? 'selected' : undefined}
            className={cn('cursor-pointer scroll-mt-20 data-[state=selected]:bg-brand-soft/60', u.unit_status === 'ended' && 'opacity-60')}
            onClick={(e) => { if (!(e.target as HTMLElement).closest('a')) navigate(unitHref(u.id)); }}>
            <TableCell className="pl-4 font-mono text-xs">{u.code}</TableCell>
            <TableCell className="whitespace-normal"><a className="font-medium hover:text-brand" href={path(unitHref(u.id))}>{u.name}</a><span className="ml-2 text-xs text-muted-foreground">{u.owner_name ?? '—'}{u.mine ? t(' · 本人参与') : ''}</span>{extra && <span className="ml-2 inline-flex">{extra(u)}</span>}</TableCell>
            <TableCell><div className="flex items-center gap-1.5"><UnitStatus s={u.unit_status} />{u.unit_status === 'active' && u.recruiting && <span className="text-xs text-muted-foreground">{t('招募')}</span>}</div></TableCell>
            <TableCell>{u.unit_status !== 'active' ? <Dash /> : u.snapshot_in ? <a href={`/snapshot/${u.snapshot_id}`}><StatusBadge tone="ok">{t('已交')}</StatusBadge></a> : <span className="text-xs text-muted-foreground">{t('未交')}</span>}</TableCell>
            <TableCell><div className="flex items-center gap-1.5">{u.unit_status !== 'active' ? <Dash /> : u.biweekly_in ? <StatusBadge tone="ok">{t('已登')}</StatusBadge> : <span className="text-xs text-muted-foreground">{t('未登')}</span>}
              {u.unit_status === 'active' && isStalled(u) && <StatusBadge tone="bad">{t('停滞')}</StatusBadge>}</div></TableCell>
            <TableCell className="whitespace-normal pr-4 text-xs">{thesis ? <ThesisState x={thesis.get(u.id)} /> : milestone(u) || <Dash />}</TableCell>
          </TableRow>))}
      </TableBody>
    </Table>
  </>;
}
