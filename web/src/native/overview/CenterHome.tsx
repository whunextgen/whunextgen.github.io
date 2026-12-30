// 后台 › 总览（/s-center，中心负责人）：先是等你决定的前三件，再是三个板块各几个数，每个数连到正好是那几条的列表。
import { useViews, type Card, type LineExec, type Me, type Req } from '../../api';
import { day, money, pct, today } from '../../base';
import { t } from '../../i18n';
import { researchHref, yearHref } from '../../nav';
import { qFY } from '../../token';
import { useToolbar } from '@/app/Toolbar';
import { Empty, Group, ListRow, Loading, Page, SectionHead } from '../kit';
import { byAge, blockOf, BLOCKS } from '../decide/blocks';
import { ALL_PEOPLE } from '../people/reads';
import { useRead, type CandList, type PeopleList } from '../people/data';
import { atFinance, availOf, soonCards, validCards, yearUse } from '../finance/numbers';
import { ALL_CANDS, peopleNumbers } from './PeopleHome';
import { RESEARCH_VIEWS, researchNumbers, type ResearchViews } from './ResearchHome';

interface Dec { id: string; kind: string; kind_label: string; title: string; proposer_name: string | null; status: string; created_at: string; can_decide: boolean; can_check: boolean }
type Views = ResearchViews & { dec: Dec[]; cards: Card[]; exec: LineExec[]; reqs: Req[] };
export function CenterHome({ me }: { me: Me }) {
  const { data, error } = useViews<Views>({ ...RESEARCH_VIEWS, dec: ['center_decision'], cards: ['card'], exec: ['line_exec'], reqs: ['request'] } as unknown as { [K in keyof Views]: [string] });
  const p = useRead<PeopleList>('people_list', ALL_PEOPLE), c = useRead<CandList>('candidate_list', ALL_CANDS);
  const wait = (data?.dec ?? []).filter((d) => d.can_check || (d.can_decide && d.status === 'open')).sort(byAge);
  useToolbar({ status: data ? (wait.length ? t('{0} 件等你决定', { 0: wait.length }) : t('没有等你决定的事')) : undefined }, [!!data, wait.length, me.id]);
  if (!data) return <Loading error={error} rows={5} />;
  const r = researchNumbers(data), now = today(), fy = qFY(now), use = yearUse(data.exec, fy), h = p.data && peopleNumbers(p.data, c.data), label = (k: string) => BLOCKS.find(([b]) => b === blockOf(k))![1];
  const dash = p.error ? '—' : '…';
  return <Page wide>
    <SectionHead note={wait.length ? t('{0} 件', { 0: wait.length }) : undefined}>{t('等你决定')}</SectionHead>
    {wait.length ? <Group>{wait.slice(0, 3).map((d) => <ListRow key={d.id} title={d.title} sub={[label(d.kind), d.kind_label, d.proposer_name].filter(Boolean).join(' · ')} value={day(d.created_at).slice(5)} href={`#/decide/${d.id}`} />)}
      {wait.length > 3 && <ListRow title={t('看全部 {0} 件', { 0: wait.length })} href="#/decide" />}</Group> : <Empty>{t('没有等你决定的事。')}</Empty>}
    <div className="mt-8 grid gap-x-6 gap-y-8 lg:grid-cols-3">
      <section className="min-w-0"><SectionHead><a className="hover:text-brand" href="#/s-research">{t('研究')}</a></SectionHead><Group>
        <ListRow title={t('在做的研究单元')} value={r.active} href={researchHref('dir')} />
        <ListRow title={t('本期已交阶段稿')} value={`${r.given}/${r.active}`} href={researchHref('dir', 'in')} />
        <ListRow title={t('在审')} value={r.review} href={researchHref('dir', 'review')} />
        <ListRow title={t('今年录用')} value={r.year} href={researchHref('dir', 'year')} /></Group></section>
      <section className="min-w-0"><SectionHead><a className="hover:text-brand" href="#/s-people">{t('人事')}</a></SectionHead><Group>
        <ListRow title={t('在岗')} value={h ? h.on : dash} href="#/people" />
        <ListRow title={t('还没进研究单元')} value={h ? h.none : dash} href="#/people?show=none" />
        <ListRow title={t('待入职')} value={h ? h.joining : dash} href="#/people?show=joining" />
        <ListRow title={t('申请人待处理')} value={h?.cands ?? (c.error ? '—' : dash)} href="#/recruit" /></Group></section>
      <section className="min-w-0"><SectionHead><a className="hover:text-brand" href="#/s-finance">{t('财务')}</a></SectionHead><Group>
        <ListRow title={t('有效期内可用')} value={money(availOf(validCards(data.cards, now)))} href="#/funds/cards?f=valid" />
        <ListRow title={t('年度预算已用')} value={use.fixed > 0 ? pct(use.used, use.fixed) : '—'} href={yearHref(fy, '07')} />
        <ListRow title={t('单据等财务办')} value={data.reqs.filter(atFinance).length} href="#/requests?f=finance" />
        <ListRow title={t('60 天内到期的卡')} value={soonCards(data.cards, now).length} href="#/funds/cards?f=soon" /></Group></section>
    </div>
  </Page>;
}
