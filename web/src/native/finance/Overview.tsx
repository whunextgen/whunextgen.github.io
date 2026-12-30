// 总览（/s-finance，改版第三块，12-16）：中心负责人、财务岗一眼看全中心的钱。只给 read.finance；成员从这个地址转到财务的第一页。
// 四个数、两张图（每月入账、各课题已用）、等本人办的事（统一待办 my_todo）和要看一下的；下面是当年度预算走到八步的哪一步（名字同预算页，下一年度只一行字）、
// 课题的已用 / 核定、项目的额度剩余。数的算法在 numbers.ts，和点进去的列表同一份。没有主操作，工具栏只有状态行。
import { useState } from 'react';
import { useViews, type BudgetPlan, type BudgetYear, type Card, type FundProject, type LineExec, type Me, type MyTodo, type Project, type Req, type TierPick } from '../../api';
import { STEP_NAMES, yearAt } from '../../pages/BudgetYear';
import { STAGE_TEXT } from '../../pages/Budget';
import { BUDGET_STEPS, yearHref, topicHref } from '../../nav';
import { qFY } from '../../token';
import { day, money, num, pct, today } from '../../base';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useToolbar } from '../../app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { TodoRows, groupTodos } from '../requests/todos';
import { fundSpent } from './Funds';
import { atFinance, availOf, daysLeft, lastMonths, noVoucher, paidOf, postedIn, soonCards, validCards, yearUse } from './numbers';
import { Bar, Button, Columns, DataTable, Empty, Foot, Group, GroupRow, ListRow, Loading, Rows, Stats, PAGE, SectionHead, StepStrip } from '../kit';

// 已用占核定。超出核定的：整条是已用，朱红到核定为止，后面深色一段是超出的，下面写明超了多少
function UsedBar({ used, fixed }: { used: number; fixed: number }) {
  if (used - fixed < 0.005) return <Bar value={used} max={fixed} className="mt-2 ml-auto w-20" label={t('已用占核定')} />;
  const at = (fixed / used) * 100;
  return <><span role="progressbar" aria-label={t('已用占核定')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((used / fixed) * 100)} aria-valuetext={pct(used, fixed)} data-over="" className="mt-2 ml-auto flex h-1 w-20 gap-px overflow-hidden rounded-full">
    <span className="h-full bg-brand" style={{ width: `${at}%` }} /><span className="h-full flex-1 bg-foreground" /></span>
    <span className="mt-1 block text-small font-semibold text-foreground">{t('超 {0}（{1}）', { 0: money(used - fixed), 1: pct(used, fixed) })}</span></>;
}

export function FinOverview({ me }: { me: Me }) {
  const mobile = useIsMobile();
  const [all, setAll] = useState(false);
  const { data, error, reload } = useViews<{ cards: Card[]; funds: FundProject[]; exec: LineExec[]; projects: Project[]; years: BudgetYear[]; plans: BudgetPlan[]; picks: TierPick[]; todos: MyTodo[]; reqs: Req[] }>({
    cards: ['card'], funds: ['fund_project'], exec: ['line_exec'], projects: ['project'], years: ['budget_year'], plans: ['budget_plan'], picks: ['tier_pick'], todos: ['my_todo'], reqs: ['request'] });
  const now = today();
  const fy = qFY(now);   // 中心年度：11 月起算，按结束那年命名
  const todos = data?.todos ?? [];
  useToolbar({ status: data ? (todos.length ? t('{0} 年度 · {1} 件等你', { 0: fy, 1: todos.length }) : t('{0} 年度', { 0: fy })) : undefined }, [fy, todos.length, !!data]);
  if (!data) return <Loading error={error} />;

  // 有效期内经费卡（在用，今天不晚于单据截止日）的可用
  const live = validCards(data.cards, now);
  const commit = live.reduce((s, c) => s + num(c.commit), 0), avail = availOf(live), soon = soonCards(data.cards, now);
  // 当年度核定、已用（已承诺 + 已入账）
  const exec = data.exec.filter((l) => l.year === fy);
  const { fixed, used } = yearUse(exec, fy);
  // 项目额度剩余：额度减实际花掉
  const funds = data.funds.filter((p) => !p.auto && p.status === 'active');
  const quota = funds.reduce((s, p) => s + (p.quota != null ? num(p.quota) : 0), 0);
  const spent = funds.filter((p) => p.quota != null).reduce((s, p) => s + fundSpent(p, data.cards).spent, 0);

  // 当年度走到哪一步
  const y = data.years.find((x) => x.year === fy);
  const at = y ? yearAt(y, data.plans.find((p) => p.year === fy), data.picks.filter((k) => k.year === fy)) : 0;
  const next = data.years.find((x) => x.year === fy + 1);
  const steps = BUDGET_STEPS.map((k, i) => ({ no: k, name: STEP_NAMES[k], href: yearHref(fy, k), state: (!y ? 'todo' : y.stage === 'closed' || i + 1 < at ? 'done' : i + 1 === at ? 'now' : 'todo') as 'done' | 'now' | 'todo' }));

  // 课题的已用 / 核定（研究单元的预算行归到所在课题）
  const top = (id: string) => { const p = data.projects.find((x) => x.id === id); return p?.layer === 'paper' && p.parent_id ? p.parent_id : id; };
  const byTopic = new Map<string, { fixed: number; used: number }>();
  for (const l of exec) { const k = top(l.project_id); const v = byTopic.get(k) ?? { fixed: 0, used: 0 }; v.fixed += num(l.fixed); v.used += num(l.used); byTopic.set(k, v); }
  const topics = [...byTopic.entries()].filter(([, v]) => v.fixed > 0).sort((a, b) => b[1].fixed - a[1].fixed);
  const name = (id: string) => data.projects.find((p) => p.id === id)?.name ?? '—';

  // 同一类合成一行，点开就地办；件数照实写
  const groups = groupTodos(todos), many = (n: number) => groups.length > n;
  const todoRows = (n: number) => todos.length === 0 ? <Empty plain>{t('没有等你办的事。')}</Empty> : <TodoRows me={me} groups={groups.slice(0, n)} reload={() => reload()} />;

  const waits = data.reqs.filter(atFinance).sort((a, b) => a.created_at.localeCompare(b.created_at)), bare = data.reqs.filter(noVoucher), soonAvail = availOf(soon);
  const months = lastMonths(now), paid = months.map((m) => data.reqs.filter((r) => postedIn(r, m)).reduce((x, r) => x + paidOf(r), 0)), wan = (v: number) => (v / 1e4).toLocaleString('zh-CN', { maximumFractionDigits: 1 });
  const yearRow = <Group><GroupRow role="button" tabIndex={0} onClick={() => go(yearHref(fy, ''))}>
    <span className="flex-1">{y ? t('{0} 年度 · 第 {1} 步 {2}', { 0: fy, 1: BUDGET_STEPS[Math.min(at, 8) - 1], 2: STEP_NAMES[BUDGET_STEPS[Math.min(at, 8) - 1]] }) : t('{0} 年度预算尚未启动', { 0: fy })}</span>
    {fixed > 0 && <span className="text-muted-foreground tabular-nums">{t('已用 {0}', { 0: pct(used, fixed) })}</span>}
  </GroupRow></Group>;
  const cut = mobile ? 3 : 8;

  return (
    <div className="pt-4 pb-8">
      <Stats items={[
        { label: t('有效期内可用'), value: money(avail), href: '#/funds/cards?f=valid', sub: t('{0} 张经费卡 · 已承诺 {1}', { 0: live.length, 1: money(commit) }) },
        { label: t('{0} 年度预算已用', { 0: fy }), value: fixed > 0 ? pct(used, fixed) : '—', bar: fixed > 0 ? [used, fixed] : undefined,
          sub: fixed > 0 ? t('已用 {0}，核定 {1}', { 0: money(used), 1: money(fixed) }) : y ? STAGE_TEXT[y.stage] : t('尚未启动'), href: `#${yearHref(fy, '07').replace(/^#/, '')}` },
        { label: t('单据等财务办'), value: waits.length, sub: waits[0] ? t('最早 {0}', { 0: day(waits[0].created_at).slice(5) }) : undefined, href: '#/requests?f=finance' },
        { label: t('60 天内到期的卡'), value: soon.length, sub: soon.length ? t('余额 {0}', { 0: money(soonAvail) }) : undefined, href: '#/funds/cards?f=soon' },
      ]} />
      <div className="mt-8 grid gap-8 lg:grid-cols-2">
        <section className="min-w-0"><SectionHead note={t('近 6 个月，万元')}>{t('每月入账')}</SectionHead>
          <Columns label={t('每月入账，万元')} empty={t('近 6 个月没有入账。')} items={months.map((m, i) => ({ key: m, label: t('{0} 月', { 0: Number(m.slice(5)) }), value: Math.max(0, paid[i]), text: wan(paid[i]), now: i === months.length - 1, href: `#/requests?f=done&m=${m}` }))} /></section>
        <section className="min-w-0"><SectionHead note={t('已用 / 核定')}>{t('各课题已用')}</SectionHead>
          <Rows label={t('各课题已用')} empty={t('{0} 年度预算还没有核定到课题。', { 0: fy })} items={topics.slice(0, 6).map(([id, v]) => ({ key: id, label: name(id), value: v.used, max: v.fixed, text: `${money(v.used)} / ${money(v.fixed)}`, href: topicHref(id, 'spend') }))} /></section>
        <section className="min-w-0">
          <SectionHead note={todos.length || undefined} actions={many(cut) ? <Button onClick={() => setAll(!all)}>{all ? t('收起') : t('看全部')}</Button> : undefined}>{t('等你办')}</SectionHead>
          <Group>{todoRows(all ? groups.length : cut)}</Group>
        </section>
        <section className="min-w-0"><SectionHead>{t('要看一下的')}</SectionHead>
          {soon.length + bare.length > 0 ? <Group>{soon.slice(0, 4).map((c) => <ListRow key={c.card_id} title={c.name} sub={t('{0} 到期 · 余额 {1}', { 0: day(c.cutoff_date), 1: money(availOf([c])) })} value={t('还有 {0} 天', { 0: daysLeft(c, now) })} href={`#/funds/cards/${c.card_id}`} />)}
            {bare.length > 0 && <ListRow title={t('入账没有凭证号')} value={bare.length} href="#/requests?f=novoucher" />}</Group> : <Empty>{t('没有。')}</Empty>}</section>
      </div>

      <SectionHead actions={<Button href={`#${yearHref(fy, '').replace(/^#/, '')}`}>{t('去预算')}</Button>}>{t('{0} 年度预算', { 0: fy })}</SectionHead>
      {mobile ? yearRow : y ? <StepStrip steps={steps} label={t('{0} 年度预算八步', { 0: fy })} /> : <Empty>{t('{0} 年度预算尚未启动。', { 0: fy })}</Empty>}
      {next && <Foot>{t('{0} 年度：{1}{2}。', { 0: next.year, 1: STAGE_TEXT[next.stage], 2: next.stage === 'declare' ? t('，{0} 截止', { 0: day(next.due_date) }) : '' })}</Foot>}

      <SectionHead note={topics.length || undefined}>{t('课题')}</SectionHead>
      {topics.length === 0 ? <Empty action={<Button href="#/research/all">{t('看课题')}</Button>}>{t('{0} 年度预算还没有核定到课题。', { 0: fy })}</Empty> : <DataTable page={PAGE} label={t('课题')} rows={topics} id={([id]) => id} href={([id]) => topicHref(id, 'spend')} initial={['fixed', 'desc']} cols={[
        { key: 'name', label: t('课题'), main: true, cell: ([id]) => name(id), sort: ([id]) => name(id) },
        { key: 'used', label: t('已用'), right: true, cell: ([, v]) => <>{money(v.used)}<UsedBar used={v.used} fixed={v.fixed} /></>, sort: ([, v]) => v.used },
        { key: 'fixed', label: t('核定'), right: true, cell: ([, v]) => money(v.fixed), sort: ([, v]) => v.fixed }, { key: 'pct', label: t('执行率'), right: true, wide: true, cell: ([, v]) => pct(v.used, v.fixed), sort: ([, v]) => v.used / v.fixed },
      ]} phone={([id, v]) => ({ title: name(id), sub: v.used > v.fixed ? t('超 {0}（{1}）', { 0: money(v.used - v.fixed), 1: pct(v.used, v.fixed) }) : undefined, value: money(v.used) })} />}

      <SectionHead note={funds.length ? t('{0} 个 · 额度剩余 {1}', { 0: funds.length, 1: money(quota - spent) }) : undefined}>{t('项目')}</SectionHead>
      {funds.length === 0 ? <Empty action={<Button href="#/funds">{t('去项目')}</Button>}>{t('还没有项目。')}</Empty> : <DataTable page={PAGE} label={t('项目')} rows={funds} id={(p) => p.id} href={(p) => `#/funds/${p.id}`} initial={['end', 'asc']} cols={[
        { key: 'name', label: t('项目'), main: true, cell: (p) => p.name, sort: (p) => p.name }, { key: 'quota', label: t('额度'), right: true, cell: (p) => (p.quota != null ? money(p.quota) : '—'), sort: (p) => (p.quota != null ? num(p.quota) : null) },
        { key: 'spent', label: t('实际花掉'), right: true, cell: (p) => money(fundSpent(p, data.cards).spent), sort: (p) => fundSpent(p, data.cards).spent },
        { key: 'left', label: t('剩余'), right: true, cell: (p) => <span className="text-foreground">{p.quota != null ? money(num(p.quota) - fundSpent(p, data.cards).spent) : '—'}</span>, sort: (p) => (p.quota != null ? num(p.quota) - fundSpent(p, data.cards).spent : null) },
        { key: 'end', label: t('到期'), right: true, cell: (p) => (p.period_end ? day(p.period_end).slice(0, 7) : '—'), sort: (p) => p.period_end },
      ]} phone={(p) => ({ title: p.name, value: p.quota != null ? money(num(p.quota) - fundSpent(p, data.cards).spent) : '—' })} />}
    </div>
  );
}
