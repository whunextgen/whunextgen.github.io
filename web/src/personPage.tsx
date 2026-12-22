import { useViews, type BwStage } from './api';
import { Badge, Empty, Loading, PERSON, Scholar, day } from './ui';
import { topicHref } from './nav';
import { UNIT_STATUS, unitHref } from './unitBasics';
import { BW_STAGE } from './pages/Biweekly';
import type { UnitStatus } from './api';
import { LOCALE, t } from './i18n';

// 个人页（#393）：在双选、名单、人事各页点姓名进来，看这个人目前在做什么。数取 api.person_page（0682）。
// 名义币只有本人看得到：只在自己的页上取 api.coin_mine，这个视图也只返回本人的数。
interface Unit { id: string; code: string; name: string; owner: boolean; unit_status: UnitStatus | null; topic_id: string | null; topic_code: string | null; topic_name: string | null; aldine_main: string | null;
  snapshot: { id: string; seq: number; period_start: string } | null; biweekly: { period_start: string; stage: BwStage; done: string; next_plan: string } | null }
export interface PersonCard { id: string; name: string; kind: string | null; status: string; user_id: string | null; mine: boolean; rank_label: string | null; scholar_url: string | null; github: string | null; aldine_linked: boolean;
  topics: { id: string; code: string; name: string }[]; units: Unit[] }

const stage = (s: BwStage) => BW_STAGE.find(([k]) => k === s)?.[1] ?? s;

function MyCoins() {
  const { data } = useViews<{ c: { nominal: number | string }[] }>({ c: ['coin_mine'] });
  if (!data?.c[0]) return null;
  return <div><dt>{t('名义币（仅本人可见）')}</dt><dd>{Number(data.c[0].nominal).toLocaleString(LOCALE)} · <a href="#/mine">{t('查看明细')}</a></dd></div>;
}

export function PersonPage({ id, children }: { id: string; children?: (p: PersonCard) => React.ReactNode }) {
  const { data, error } = useViews<{ p: PersonCard[] }>({ p: ['person_page', { id }] }, `person-${id}`);
  if (!data) return <Loading error={error} />;
  const p = data.p[0];
  if (!p) return <section className="card"><Empty>{t('没有这个人的个人页，或此人已不在中心。')}</Empty></section>;
  return <div className="pp">
    <section className="card">
      <h2>{p.name}</h2>
      <p className="pp-sub">{[p.kind ? PERSON[p.kind] ?? p.kind : '', p.rank_label ?? ''].filter(Boolean).join(' · ')}{p.mine && <> <Badge>{t('本人')}</Badge></>}</p>
      <dl className="pp-facts">
        <div><dt>GitHub</dt><dd>{p.github ? <a href={`https://github.com/${encodeURIComponent(p.github)}`} target="_blank" rel="noreferrer">{p.github}</a> : t('未登记')}</dd></div>
        <div><dt>Aldine</dt><dd>{p.aldine_linked ? t('已关联') : t('未关联')}</dd></div>
        {p.scholar_url && <div><dt>{t('谷歌学术')}</dt><dd><Scholar url={p.scholar_url} /></dd></div>}
        {p.mine && <MyCoins />}
      </dl>
    </section>
    {p.topics.length > 0 && <section className="card"><h3>{t('负责的课题')}</h3>
      <ul className="pp-list">{p.topics.map((x) => <li key={x.id}><a href={topicHref(x.id)}><b>{x.name}</b></a> <small>{x.code}</small></li>)}</ul></section>}
    <section className="card"><h3>{t('目前在做的研究')}</h3>
      {p.units.length === 0 ? <Empty>{t('目前不在任何研究单元的名单里。')}</Empty> : <ul className="pp-list">{p.units.map((u) => <li key={u.id}>
        <a href={unitHref(u.id)}><b>{u.name}</b></a> <small>{u.code}</small> {u.owner && <Badge>{t('负责人')}</Badge>} {u.unit_status && u.unit_status !== 'active' && <Badge>{UNIT_STATUS[u.unit_status]}</Badge>}
        <small className="pp-line">{u.topic_id ? <>{t('课题')} <a href={topicHref(u.topic_id)}>{u.topic_name}</a></> : t('未挂课题')}
          {' · '}{u.snapshot ? t('最近阶段稿：第 {seq} 次（{0} 起一期）', { seq: u.snapshot.seq, 0: day(u.snapshot.period_start) }) : t('还没交过阶段稿')}</small>
        {u.biweekly ? <dl className="pp-bw"><div><dt>{t('进展到')}</dt><dd>{stage(u.biweekly.stage)}{t('（{0} 起一期双周表）', { 0: day(u.biweekly.period_start) })}</dd></div>
          <div><dt>{t('已完成')}</dt><dd>{u.biweekly.done}</dd></div><div><dt>{t('下一步')}</dt><dd>{u.biweekly.next_plan}</dd></div></dl>
          : <small className="pp-line">{t('还没有双周表')}</small>}
      </li>)}</ul>}
    </section>
    {children?.(p)}
  </div>;
}
