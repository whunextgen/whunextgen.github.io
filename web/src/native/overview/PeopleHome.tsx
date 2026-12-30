// 后台 › 人事 的总览（/s-people）：四个数、两张图、两个短列表。都从名单和招聘的两份数据算（people_list、candidate_list），点一个数到的是同样筛选的名单。
import { can, day, today } from '../../base';
import { type Me } from '../../api';
import { t } from '../../i18n';
import { useToolbar } from '@/app/Toolbar';
import { Columns, Empty, Group, ListRow, Loading, Page, SectionHead, Stats } from '../kit';
import { ALL_PEOPLE } from '../people/reads';
import { personHref, useRead, type CandList, type PeopleList, type PersonRow } from '../people/data';
import { lastMonths } from '../finance/numbers';
import { daysTo, Half, md, Two } from './parts';

export const ALL_CANDS = { filter: { status: 'all', limit: 500 } };
export const onRoll = (p: PersonRow) => p.status === 'active' || p.status === 'offroll';
/** 哪个月加入的：在岗的和后来离开的都算，还没入职的不算。名单的 ?joined=2026-12 用同一条 */
export const joinedIn = (p: PersonRow, month: string) => (onRoll(p) || p.status === 'left') && !!p.joined_on && day(p.joined_on).slice(0, 7) === month;
export const seesCands = (me: Me) => me.role === 'director' || can(me, 'recruit.manage', 'hr.manage');
export function peopleNumbers(p: PeopleList, c?: CandList) {
  return { on: p.rows.filter(onRoll).length, none: p.rows.filter((x) => x.unassigned).length, joining: p.rows.filter((x) => x.status === 'onboarding').length, cands: c?.scope === 'all' ? c.rows.filter((x) => x.status === 'new').length : null };
}
export function PeopleHome({ me }: { me: Me }) {
  const p = useRead<PeopleList>('people_list', ALL_PEOPLE), hire = seesCands(me), c = useRead<CandList>('candidate_list', ALL_CANDS, hire);
  const now = today(), month = now.slice(0, 7);
  useToolbar({ status: t('{0} 月', { 0: Number(month.slice(5)) }) }, [month]);
  if (!p.data || (hire && !c.data && !c.error)) return <Loading error={p.error} rows={5} />;
  const rows = p.data.rows, n = peopleNumbers(p.data, c.data), on = rows.filter(onRoll), none = rows.filter((x) => x.unassigned), joining = rows.filter((x) => x.status === 'onboarding');
  const left = rows.filter((x) => x.status === 'left' && x.left_on && day(x.left_on).slice(0, 7) === month).length, first = joining.map((x) => x.joined_on).filter((x): x is string => !!x).map(day).sort()[0], ra = none.filter((x) => x.rank === 'assistant').length;
  const fresh = c.data?.scope === 'all' ? c.data.rows.filter((x) => x.status === 'new' && daysTo(x.entered_on, now) > -7).length : 0, missing = rows.filter((x) => x.missing?.length).length;
  const ranks = RANKS.map((k) => ({ k, xs: on.filter((x) => x.rank === k) })).filter((x) => x.xs.length > 0), blank = on.filter((x) => !x.rank).length;
  const moves = rows.flatMap((x) => [...(x.joined_on && (onRoll(x) || x.status === 'left') ? [{ id: `${x.id}:in`, p: x, on: day(x.joined_on), what: t('加入') }] : []), ...(x.status === 'left' && x.left_on ? [{ id: `${x.id}:out`, p: x, on: day(x.left_on), what: t('离开') }] : [])])
    .filter((x) => x.on <= now).sort((a, b) => b.on.localeCompare(a.on)).slice(0, 5);
  return <Page wide>
    <Stats items={[
      { label: t('在岗'), value: n.on, sub: t('本月加入 {0}，离开 {1}', { 0: rows.filter((x) => joinedIn(x, month)).length, 1: left }), href: '#/people' },
      { label: t('还没进研究单元'), value: n.none, sub: ra > 0 ? t('其中 RA {0}', { 0: ra }) : undefined, href: '#/people?show=none' },
      { label: t('待入职'), value: n.joining, sub: first ? t('最早 {0}', { 0: md(first) }) : undefined, href: '#/people?show=joining' },
      ...(n.cands == null ? [] : [{ label: t('申请人待处理'), value: n.cands, sub: t('本周新来 {0}', { 0: fresh }), href: '#/recruit' }])]} />
    <Two>
      <Half><SectionHead note={t('近 6 个月')}>{t('每月加入')}</SectionHead>
        <Columns label={t('每月加入')} items={lastMonths(now).map((m) => ({ key: m, label: t('{0} 月', { 0: Number(m.slice(5)) }), value: rows.filter((x) => joinedIn(x, m)).length, now: m === month, href: `#/people?joined=${m}` }))} /></Half>
      <Half><SectionHead note={t('在岗')}>{t('各级别人数')}</SectionHead>
        <Columns label={t('各级别人数')} items={[...ranks.map(({ k, xs }) => ({ key: k, label: short(xs[0].rank_label ?? k), value: xs.length, href: `#/people?rank=${k}` })), ...(blank ? [{ key: 'none', label: t('没填'), value: blank, href: '#/people?rank=none' }] : [])]} /></Half>
      <Half><SectionHead>{t('最近的变动')}</SectionHead>
        {moves.length ? <Group>{moves.map((x) => <ListRow key={x.id} title={x.p.name} sub={[x.what, x.p.rank_label, x.p.units[0]?.name].filter(Boolean).join(' · ')} value={md(x.on)} href={personHref(x.p.id)} />)}</Group> : <Empty>{t('没有。')}</Empty>}</Half>
      <Half><SectionHead>{t('要看一下的')}</SectionHead>
        {missing > 0 ? <Group><ListRow title={t('资料没填全的人')} value={missing} href="#/people?show=missing" /></Group> : <Empty>{t('没有。')}</Empty>}</Half>
    </Two>
  </Page>;
}
// 图上每根条只有几十像素宽：有英文简称的写简称（PI、RA、RI），名单上照写全称
const short = (l: string) => /[（(]([A-Z]+)[）)]/.exec(l)?.[1] ?? l;
const RANKS = ['pi', 'rising_star', 'researcher', 'assistant', 'intern', 'director', 'admin_6', 'admin_7', 'admin_8', 'admin_9', 'admin_10'];
