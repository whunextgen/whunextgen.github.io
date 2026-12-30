import { type ReactNode } from 'react';
import { useViews, type Me, type Project, type ResearchUnit } from '../api';
import { Empty, Loading, day } from '../ui';
import { ReviewSummary, SUB_STATUS } from '../review';
import { KIND, MilestoneFeed } from '../milestones';
import { t, tn } from '../i18n';
import { topicHref, type ResearchTab } from '../nav';
// 最近里程碑（0303 起取里程碑表）：本稿最近的一个点——类型、日期，投稿和评审结果再带会议、轮次与那一轮的状态
export const milestone = (u: ResearchUnit) => {
  if (!u.milestone_kind) return '';
  const k = u.milestone_kind === 'reject' && u.milestone_status === 'desk_reject' ? t('被拒（桌拒）') : KIND[u.milestone_kind];
  const where = [u.milestone_venue, u.milestone_cycle ? String(u.milestone_cycle).slice(0, 7) : null].filter(Boolean).join(' ');
  const st = (u.milestone_kind === 'submit' || u.milestone_kind === 'review') && u.milestone_status ? SUB_STATUS[u.milestone_status] ?? u.milestone_status : '';
  return [k, where, st, u.milestone_on ? day(u.milestone_on) : ''].filter(Boolean).join(' · ');
};

// 研究目录分两栏：目录（课题与研究单元，默认）、研究单元申请（原 #/apply 的下半页）。
// 研究单元申请用原来的组件，流程、权限、数据不变；地址 #/research[/apply][/<参数>]，切栏只换地址不重载整页
export const RESEARCH_TAB_NAMES: Record<ResearchTab, string> = { dir: t('目录'), apply: t('研究单元申请') };

// 研究汇总（「研究」组标题）：本期进度按课题一行，最近里程碑（投稿与评审）
export function ResearchSummary({ me }: { me: Me }) {
  const { data, error } = useViews<{ units: ResearchUnit[]; projects: Project[] }>({ units: ['research_unit'], projects: ['project'] });
  if (!data) return <Loading error={error} />;
  const live = data.units.filter((u) => u.unit_status === 'active');
  const byTopic = [...new Map(live.map((u) => [u.topic_id ?? '', u])).values()].sort((a, b) => (a.topic_code ?? '').localeCompare(b.topic_code ?? ''))
    .map((x) => { const us = live.filter((u) => (u.topic_id ?? '') === (x.topic_id ?? '')); return { x, n: us.length, snap: us.filter((u) => u.snapshot_in).length }; });
  const snapIn = byTopic.reduce((s, r) => s + r.snap, 0);
  const applying = data.units.filter((u) => u.unit_status === 'applying').length;
  const head = (no: string, title: string, path?: ReactNode) => <div className="wb-sh"><span className="no">{no}</span><h2>{title}</h2>{path && <span className="path">{path}</span>}</div>;
  const per = data.units[0]?.period_start;
  const mineUnits = data.projects.filter((p) => p.layer === 'paper' && p.unit_status === 'active' && (me.role === 'director' || p.member || p.owner_id === me.id));
  return (
    <div className="wb">
      <div className="wb-hero">
        <div>
          <div className="eyebrow">{tn('研究 · 汇总 · {n} 个进行中的研究单元', { n: live.length })}{applying ? t(' · {n} 个申请中', { n: applying }) : ''}</div>
          <h1><small>{t('本期阶段稿已交')}</small><em>{snapIn}</em> / {live.length}</h1>
        </div>
        <div className="wb-facts">
          <span>{t('本期')}<b>{per ? day(per) : '—'}</b></span>
        </div>
      </div>
      <section className="wb-sec">
        {head('01', t('本期进度'), t('进行中的研究单元 · 按课题'))}
        {byTopic.length === 0 ? <Empty>{t('暂无进行中的研究单元。')}</Empty> : <div className="scroll"><table className="wb-table">
          <thead><tr><th>{t('课题')}</th><th className="r">{t('进行中')}</th><th className="r">{t('阶段稿已交')}</th></tr></thead>
          <tbody>{byTopic.map((r) => <tr key={r.x.topic_id ?? ''}>
            <td>{r.x.topic_id ? <a href={topicHref(r.x.topic_id, 'units')}>{r.x.topic_code} {r.x.topic_name}</a> : t('未挂课题')}</td>
            <td className="r">{r.n}</td><td className="r">{r.snap} / {r.n}</td></tr>)}
            <tr><th>{t('合计')}</th><th className="r">{live.length}</th><th className="r">{snapIn} / {live.length}</th></tr></tbody>
        </table></div>}
        <p className="hint">{tn('逐个研究单元看在「{0}」；只看本期还没交阶段稿的，点「{1}」。', { 0: <a href="#/research">{t('研究目录')}</a>, 1: <a href="#/research/missing">{t('本期未交')}</a> })}</p>
      </section>
      <section className="wb-sec">
        {head('02', t('最近里程碑'), t('全中心的投稿、评审结果、录用、发表 · 点研究单元看它的时间线'))}
        <MilestoneFeed limit={12} filters={false} />
      </section>
      <section className="wb-sec">
        {head('03', t('投稿与评审'), t('每条投稿线一行 · 分数和质疑取最近一轮有评审的'))}
        <ReviewSummary units={mineUnits} />
      </section>
    </div>
  );
}
