// 立项（12-23 重做）：状态行写年度和截止日，一个课题一行，主操作申请立项（申请阶段才有）。
// 数据、权限、表单和接口调用与旧组件共用（pages/Apply.tsx 的 topicActs）。已有课题的延续在课题页「预算」办，点那一行过去。
import { useState, type ReactNode } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { useViews, type BudgetCategory, type BudgetPlan, type BudgetTier, type BudgetYear, type Me, type ModuleTopic, type Project, type TierPick } from '../../api';
import { can, day, money, num } from '../../ui';
import { t } from '../../i18n';
import { topicHref, yearHref } from '../../nav';
import { limitTextOf, topicActs } from '../../pages/Apply';
import { Loading } from '../kit';
import { Group, GroupHead, GroupNone } from '../group';
import { ActHost, DetailSheet, ListPage, NavRow, Primary, type ListAct, type SheetAct } from '../list';

export function NativeApply({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ years: BudgetYear[]; plans: BudgetPlan[]; tiers: BudgetTier[]; picks: TierPick[]; projects: Project[]; cats: BudgetCategory[]; mtopics: ModuleTopic[] }>({
    years: ['budget_year'], plans: ['budget_plan'], tiers: ['budget_tier'], picks: ['tier_pick'], projects: ['project'], cats: ['budget_category'], mtopics: ['module_topic'] });
  const [act, setAct] = useState<ListAct | null>(null);
  const [tap, setTap] = useState<string | null>(null);
  const y = data && [...data.years].sort((a, b) => b.year - a.year).find((x) => x.stage === 'declare');
  const open = !!y && !!data?.plans.find((p) => p.year === y.year)?.published;
  const tiers = data && y ? data.tiers.filter((x) => x.year === y.year).sort((a, b) => a.sort - b.sort) : [], picks = data && y ? data.picks.filter((k) => k.year === y.year) : [];
  const A = data && y ? topicActs(y.year, tiers, picks, data.cats) : null;
  useToolbar({ status: !data ? undefined : open ? t('{0} 年度 · 申报截止 {1}', { 0: y!.year, 1: day(y!.due_date) }) : y ? t('{0} 年度方案编制中', { 0: y.year }) : t('未到申请阶段'),
    primary: open && A ? <Primary onClick={() => setAct(A.propose())}>{t('申请立项')}</Primary> : undefined }, [data, open, y?.year]);
  if (!data) return <Loading error={error} />;
  const finance = can(me, 'budget.setup');
  const moduleIds = new Set(data.mtopics.filter((m) => m.year === y?.year).map((m) => m.project_id));   // 方案直接确定金额的课题不申请档次
  const mine = open ? data.projects.filter((p) => p.layer !== 'paper' && p.kind !== 'public' && p.active && !moduleIds.has(p.id) && (p.mine || finance)) : [];
  const pickOf = (p: Project) => picks.find((k) => k.project_id === p.id), tierOf = (id?: string | null) => tiers.find((x) => x.id === id);
  const state = (k?: TierPick) => !k ? t('尚未申请延续') : k.rejected ? t('不予通过') : k.decided_tier_id ? t('已评定：{0}', { 0: tierOf(k.decided_tier_id)?.name ?? '' }) : k.violation ? k.violation
    : num(k.total) === 0 ? t('尚未提交明细') : k.drafts > 0 ? t('另有 {0} 份未提交', { 0: k.drafts }) : t('待评定');
  const p = mine.find((x) => x.id === tap), k = p && pickOf(p), tier = tierOf(k?.tier_id), limit = limitTextOf(data.cats);
  const facts: [string, ReactNode][] = p ? [[t('类别'), k?.kind === 'new' ? t('立项') : t('延续')], [t('情况'), state(k)], [t('原因'), k?.rejected && k.decide_note], [t('申请的档次'), tier ? t('{name}（{0}）', { name: tier.name, 0: money(tier.amount) }) : t('尚未申请')],
    [t('限制'), tier && limit(tier)], [t('已提交明细合计'), k && money(k.total)], [t('申请理由'), k?.reason]] : [];
  const edit = !!p && k?.kind === 'new' && !k.decided_tier_id && !k.rejected;
  const acts: SheetAct[] = p && A ? [{ label: k?.kind === 'new' ? t('到课题页填明细') : t('到课题页办理'), href: topicHref(p.id, 'budget', y!.year) },
    ...(edit ? [{ label: t('改申请'), onClick: () => setAct(A.pick(p)) }, { label: t('撤回申请'), onClick: () => setAct(A.withdraw(p)) }] : [])] : [];
  return <ListPage>
    <GroupHead right={open ? t('评定只评课题') : undefined}>{finance ? t('各课题') : t('我的课题')}</GroupHead>
    <Group>
      {!open && <GroupNone>{y ? t('{0} 年度的预算方案正在编制，公布档次后开放。', { 0: y.year }) : t('每年一次。新一年度的预算方案批准后开放。')}</GroupNone>}
      {open && mine.length === 0 && <GroupNone>{t('本人名下还没有课题。任何成员都可以申请立项，通过后即为负责人。')}</GroupNone>}
      {mine.map((x) => <NavRow key={x.id} title={x.name} sub={[pickOf(x)?.kind === 'new' ? t('立项') : t('延续'), tierOf(pickOf(x)?.tier_id)?.name].filter(Boolean).join(' · ')} value={state(pickOf(x))} onClick={() => setTap(x.id)} />)}
    </Group>
    {open && tiers.length > 0 && <><GroupHead>{t('档次')}</GroupHead><Group>{tiers.map((x) => <NavRow key={x.id} title={x.name} sub={limit(x)} value={`${money(x.amount)} · ${t('{0} / {1} 个', { 0: x.picked, 1: x.slots })}`} />)}</Group></>}
    <GroupHead>{t('相关')}</GroupHead>
    <Group>
      <NavRow title={t('研究单元申请')} sub={t('挂在已立项的课题下，全年随时可以申请')} href="#/research/apply" />
      {open && can(me, 'read.finance') && <NavRow title={t('年度预算方案')} href={yearHref(y!.year, '01')} />}
    </Group>
    {p && <DetailSheet title={p.name} facts={facts} acts={acts} onClose={() => setTap(null)} />}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </ListPage>;
}
