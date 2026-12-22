import { useState, type ReactNode } from 'react';
import { useViews, type ProjectMember } from './api';
import { Badge, day } from './ui';
import { personHref, topicHref } from './nav';
import { unitHref } from './unitBasics';
import { t, tn } from './i18n';
import { SnapshotOpen } from './pdfview';

// 双选「可以参与的研究」（#393）：课题是一张可折叠的卡片，下属研究单元列在卡片里面，一个一行。
// 介绍、阶段稿和质疑默认收起，点一行才展开；点「成员」列出这个研究单元的名单，点姓名进个人页。
export interface Recruit { id: string; code: string; name: string; layer: 'big' | 'paper'; parent_id: string | null; parent_name: string | null; owner_id: string | null; owner_name: string | null; owner_scholar_url: string | null;
  intro: string | null; snapshot: { id: string; seq: number; link: string; period_start: string } | null; open_queries: number; queries: { id: string; axis: string; body: string }[];
  members: number; direct_members: number; can_manage: boolean; am_member: boolean; my_interest: boolean; recruiting: boolean }

const Intro = ({ text }: { text: string }) => <div className="st-intro">{text}</div>;

function Members({ unit, owner }: { unit: string; owner: string | null }) {
  const { data, error } = useViews<{ ms: ProjectMember[] }>({ ms: ['project_member', { project_id: unit }] }, `st-m-${unit}`);
  if (!data) return <p className="st-hint">{error ? String((error as Error).message ?? error) : t('加载中…')}</p>;
  const ms = data.ms.filter((m) => !m.left_on).sort((a, b) => Number(b.user_id === owner) - Number(a.user_id === owner) || a.person_name.localeCompare(b.person_name, 'zh'));
  if (ms.length === 0) return <p className="st-hint">{t('名单暂无成员。')}</p>;
  return <ul className="st-people">{ms.map((m) => <li key={m.id}><a href={personHref(m.person_id)}>{m.person_name}</a>
    <small>{[m.user_id && m.user_id === owner ? t('负责人') : '', m.rank_label ?? '', m.linked ? '' : t('未登录')].filter(Boolean).join(' · ')}</small></li>)}</ul>;
}

function UnitCard({ r, interest }: { r: Recruit; interest: (r: Recruit) => void }) {
  const [open, setOpen] = useState(false), [who, setWho] = useState(false);
  return <li className="st-unit">
    <div className="st-row">
      <button type="button" className="st-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <i aria-hidden="true" /><span><b>{r.name}</b><small>{r.code} · {t('负责人')} {r.owner_name ?? '—'}{r.open_queries > 0 ? ` · ${t('待回应质疑 {n} 条', { n: r.open_queries })}` : ''}</small></span></button>
      <span className="st-acts">
        <button type="button" className="sm ghost" aria-expanded={who} onClick={() => setWho(!who)}>{t('成员 {n} 人', { n: r.members })}</button>
        {r.am_member ? <Badge>{t('已在名单里')}</Badge> : r.my_interest ? <Badge tone="ok">{t('已表达意向')}</Badge> : <button type="button" className="sm" onClick={() => interest(r)}>{t('表达意向')}</button>}
      </span>
    </div>
    {who && <Members unit={r.id} owner={r.owner_id} />}
    {open && <div className="st-body">
      {open && r.intro ? <Intro text={r.intro} /> : <p className="st-hint">{t('还没有介绍。')}</p>}
      {r.snapshot && <p>{t('最新阶段稿：')}<SnapshotOpen snap={{ id: r.snapshot.id, link: r.snapshot.link, title: r.name, seq: r.snapshot.seq }} label={tn('第 {seq} 次（{0} 起一期）', { seq: r.snapshot.seq, 0: day(r.snapshot.period_start) })} /></p>}
      {r.queries.length > 0 && <div>{tn('还没回应的质疑 {open_queries} 条，回应它们可以加入质疑小队：', { open_queries: r.open_queries })}
        <ul className="path-hist">{r.queries.map((x) => <li key={x.id}><a href={`#/query/${x.id}`}>{x.axis}{t('：')}{x.body}</a></li>)}</ul></div>}
      <p><a href={unitHref(r.id)}>{t('进入研究单元主页')}</a>{r.owner_scholar_url && <> · <a href={r.owner_scholar_url} target="_blank" rel="noreferrer">{t('负责人学术主页')}</a></>}</p>
    </div>}
  </li>;
}

function TopicCard({ r, units, open, toggle, interest }: { r: Recruit; units: Recruit[]; open: boolean; toggle: () => void; interest: (r: Recruit) => void }) {
  const [intro, setIntro] = useState(false);
  return <section className="card st-topic">
    <button type="button" className="st-head" aria-expanded={open} onClick={toggle}>
      <i aria-hidden="true" /><span><em>{t('课题')} {r.code}</em><b>{r.name}</b><small>{t('负责人')} {r.owner_name ?? '—'} · {t('在招募的研究单元 {n} 个', { n: units.length })} · {t('成员 {n} 人', { n: r.members })}</small></span></button>
    {open && <>
      <div className="st-acts">
        {r.intro && <button type="button" className="sm ghost" aria-expanded={intro} onClick={() => setIntro(!intro)}>{intro ? t('收起课题介绍') : t('课题介绍')}</button>}
        <a className="btn ghost sm" href={topicHref(r.id)}>{t('课题页')}</a>
      </div>
      {intro && r.intro && <Intro text={r.intro} />}
      {units.length > 0 ? <ul className="st-units" aria-label={t('{name} 下属的研究单元', { name: r.name })}>{units.map((u) => <UnitCard key={u.id} r={u} interest={interest} />)}</ul>
        : <p className="st-hint">{t('这个课题现在没有在招募的研究单元。')}<a href="#/research/apply/new">{t('申请研究单元')}</a></p>}
    </>}
  </section>;
}

// 有在招募研究单元的课题默认展开，没有的默认收起、排在后面
export function SelectTree({ topics, unitsOf, interest, empty }: { topics: Recruit[]; unitsOf: (id: string) => Recruit[]; interest: (r: Recruit) => void; empty: ReactNode }) {
  const [set, setSet] = useState<Record<string, boolean>>({});
  const list = topics.map((r) => ({ r, units: unitsOf(r.id) })).sort((a, b) => Number(b.units.length > 0) - Number(a.units.length > 0));
  const isOpen = (x: { r: Recruit; units: Recruit[] }) => set[x.r.id] ?? x.units.length > 0;
  if (list.length === 0) return <>{empty}</>;
  const any = list.some(isOpen);
  return <div className="st">
    <div className="st-top"><button type="button" className="sm ghost" onClick={() => setSet(Object.fromEntries(list.map((x) => [x.r.id, !any])))}>{any ? t('全部收起') : t('全部展开')}</button></div>
    {list.map((x) => <TopicCard key={x.r.id} r={x.r} units={x.units} open={isOpen(x)} toggle={() => setSet({ ...set, [x.r.id]: !isOpen(x) })} interest={interest} />)}
  </div>;
}
