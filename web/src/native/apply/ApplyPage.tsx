// 立项（12-23 铺开）：一页两张表——课题和档次；主操作申请立项（申请阶段才有）。点一个课题到它的「预算」一栏办延续、填明细。
// 数据、权限、表单和接口调用与旧组件共用（pages/Apply.tsx 的 topicActs）。
import { useState } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { useViews, type BudgetCategory, type BudgetPlan, type BudgetTier, type BudgetYear, type Me, type ModuleTopic, type Project, type TierPick } from '../../api';
import { can, day, money, num } from '../../ui';
import { t } from '../../i18n';
import { topicHref, yearHref } from '../../nav';
import { limitTextOf, topicActs } from '../../pages/Apply';
import { Loading } from '../kit';
import { ActHost, type ListAct } from '../list';
import { DataTable } from '../table';
import { Blank, Btn, SectionHead } from '../split';
import { ActRow, Main, Mini, OnePage } from '../dir';

export function NativeApply({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ years: BudgetYear[]; plans: BudgetPlan[]; tiers: BudgetTier[]; picks: TierPick[]; projects: Project[]; cats: BudgetCategory[]; mtopics: ModuleTopic[] }>({
    years: ['budget_year'], plans: ['budget_plan'], tiers: ['budget_tier'], picks: ['tier_pick'], projects: ['project'], cats: ['budget_category'], mtopics: ['module_topic'] });
  const [act, setAct] = useState<ListAct | null>(null);
  const y = data && [...data.years].sort((a, b) => b.year - a.year).find((x) => x.stage === 'declare');
  const open = !!y && !!data?.plans.find((p) => p.year === y.year)?.published;
  const tiers = data && y ? data.tiers.filter((x) => x.year === y.year).sort((a, b) => a.sort - b.sort) : [], picks = data && y ? data.picks.filter((k) => k.year === y.year) : [];
  const A = data && y ? topicActs(y.year, tiers, picks, data.cats) : null;
  useToolbar({ status: !data ? undefined : open ? t('{0} 年度 · 申报截止 {1}', { 0: y!.year, 1: day(y!.due_date) }) : y ? t('{0} 年度方案编制中', { 0: y.year }) : t('未到申请阶段'),
    primary: open && A ? <Main onClick={() => setAct(A.propose())}>{t('申请立项')}</Main> : undefined }, [data, open, y?.year]);
  if (!data) return <Loading error={error} />;
  const finance = can(me, 'budget.setup');
  const moduleIds = new Set(data.mtopics.filter((m) => m.year === y?.year).map((m) => m.project_id));   // 方案直接确定金额的课题不申请档次
  const mine = open ? data.projects.filter((p) => p.layer !== 'paper' && p.kind !== 'public' && p.active && !moduleIds.has(p.id) && (p.mine || finance)) : [];
  const pickOf = (p: Project) => picks.find((k) => k.project_id === p.id), tierOf = (id?: string | null) => tiers.find((x) => x.id === id), limit = limitTextOf(data.cats);
  const state = (p: Project) => { const k = pickOf(p); return !k ? t('尚未申请延续') : k.rejected ? t('不予通过') : k.decided_tier_id ? t('已评定：{0}', { 0: tierOf(k.decided_tier_id)?.name ?? '' }) : k.violation ? k.violation
    : num(k.total) === 0 ? t('尚未提交明细') : k.drafts > 0 ? t('另有 {0} 份未提交', { 0: k.drafts }) : t('待评定'); };
  const fresh = (p: Project) => pickOf(p)?.kind === 'new', kind = (p: Project) => (fresh(p) ? t('立项') : t('延续'));
  const why = (p: Project) => { const k = pickOf(p); return k?.rejected ? k.decide_note : null; };
  const tierText = (p: Project) => { const x = tierOf(pickOf(p)?.tier_id); return x ? t('{name}（{0}）', { name: x.name, 0: money(x.amount) }) : t('尚未申请'); };
  // 还没评定的新课题在这里改申请、撤回；延续在课题页办
  const acts = (p: Project) => { const k = pickOf(p); return A && k?.kind === 'new' && !k.decided_tier_id && !k.rejected ? <span className="inline-flex gap-2"><Mini onClick={() => setAct(A.pick(p))}>{t('改申请')}</Mini><Mini onClick={() => setAct(A.withdraw(p))}>{t('撤回')}</Mini></span> : null; };
  const to = (p: Project) => topicHref(p.id, 'budget', y!.year);
  return <OnePage>
    {!open ? <Blank action={<Btn href="#/research/apply">{t('申请研究单元')}</Btn>}>{y ? t('{0} 年度的预算方案还在编制，公布档次后开放立项。研究单元全年随时可以申请。', { 0: y.year }) : t('立项每年一次，新一年度的预算方案批准后开放。研究单元全年随时可以申请。')}</Blank> : <>
      <SectionHead actions={<>{can(me, 'read.finance') && <Btn href={yearHref(y!.year, '01')}>{t('年度预算方案')}</Btn>}<Btn href="#/research/apply">{t('申请研究单元')}</Btn></>}>{finance ? t('各课题') : t('我的课题')}</SectionHead>
      {mine.length === 0 ? <Blank action={<Btn onClick={() => setAct(A!.propose())}>{t('申请立项')}</Btn>}>{t('本人名下还没有课题。任何成员都可以申请立项，通过后即为负责人。')}</Blank>
        : <DataTable label={t('课题')} rows={mine} id={(p) => p.id} href={to} cols={[
          { key: 'name', label: t('课题'), main: true, cell: (p) => <>{p.name}{(why(p) || pickOf(p)?.reason) && <span className="line-clamp-2 text-small text-muted-foreground">{why(p) || pickOf(p)?.reason}</span>}</>, sort: (p) => p.name },
          { key: 'kind', label: t('类别'), cell: kind, sort: kind }, { key: 'tier', label: t('申请的档次'), wide: true, cell: tierText, sort: (p) => num(tierOf(pickOf(p)?.tier_id)?.amount ?? 0) },
          { key: 'sum', label: t('已提交明细'), right: true, cell: (p) => (pickOf(p) ? money(pickOf(p)!.total) : '—'), sort: (p) => num(pickOf(p)?.total ?? 0) },
          { key: 'st', label: t('情况'), wrap: true, cell: (p) => <span className="text-foreground">{state(p)}</span>, sort: state },
          ...(mine.some((p) => acts(p)) ? [{ key: 'act', label: '', right: true, cell: acts }] : []),
        ]} phoneRow={(p) => <ActRow className="border-0" title={<a className="block" href={to(p)}>{p.name}</a>} sub={[kind(p), tierText(p), pickOf(p) && t('明细 {0}', { 0: money(pickOf(p)!.total) }), why(p)].filter(Boolean).join(' · ')} value={state(p)}>{acts(p)}<Btn href={to(p)}>{t('去办理')}</Btn></ActRow>} />}
      {tiers.length > 0 && <><SectionHead>{t('档次')}</SectionHead>
        <DataTable label={t('档次')} rows={tiers} id={(x) => x.id} cols={[
          { key: 'name', label: t('档次'), main: true, cell: (x) => <>{x.name}<span className="block text-small text-muted-foreground">{limit(x)}</span></>, sort: (x) => x.sort },
          { key: 'amt', label: t('每个课题'), right: true, cell: (x) => money(x.amount), sort: (x) => num(x.amount) }, { key: 'n', label: t('已申请 / 名额'), right: true, cell: (x) => `${x.picked} / ${x.slots}`, sort: (x) => Number(x.slots) },
        ]} phone={(x) => ({ title: x.name, sub: limit(x), value: `${money(x.amount)} · ${x.picked} / ${x.slots}` })} /></>}
    </>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </OnePage>;
}
