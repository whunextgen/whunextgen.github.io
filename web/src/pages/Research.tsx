import { useViews, type Me, type Project, type ResearchUnit } from '../api';
import { day } from '../base';
import { Empty, Foot, Loading, Page, PageHeader, SectionHead, Stats, Table } from '../native/kit';
import { ReviewSummary, SUB_STATUS } from '../review';
import { KIND, MilestoneFeed } from '../milestones';
import { t, tn } from '../i18n';
import { topicHref, type ResearchTab } from '../nav';

// 「研究」一组：研究目录（#/research，两栏：目录、研究单元申请）、研究纵览（#/s-research）、成果（#/outcome，原里程碑与成果 #/milestones）。
// 课题管钱，研究单元管迭代：这几页只看迭代（状态、本期阶段稿、投稿），不列任何预算数字；钱在课题页和「经费使用」。
// 数据取 api.research_unit（0301），与 MCP 的 research_units 同一张视图、同一套可见性。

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
  const per = data.units[0]?.period_start;
  const mineUnits = data.projects.filter((p) => p.layer === 'paper' && p.unit_status === 'active' && (me.role === 'director' || p.member || p.owner_id === me.id));
  return (
    <Page wide>
      <PageHeader title={t('研究')} />
      <Stats items={[{ label: t('本期阶段稿已交'), value: `${snapIn} / ${live.length}`, bar: [snapIn, live.length] },
        { label: t('进行中的研究单元'), value: live.length, sub: applying ? t('{n} 个申请中', { n: applying }) : undefined }, { label: t('本期'), value: per ? day(per) : '—' }]} />
      <section>
        <SectionHead note={t('进行中的研究单元 · 按课题')}>{t('本期进度')}</SectionHead>
        {byTopic.length === 0 ? <Empty>{t('暂无进行中的研究单元。')}</Empty> : <Table label={t('本期进度')} align={['l', 'r', 'r']} head={[t('课题'), t('进行中'), t('阶段稿已交')]}
          rows={byTopic.map((r) => [r.x.topic_id ? <a className={LINK} href={topicHref(r.x.topic_id, 'units')}>{r.x.topic_code} {r.x.topic_name}</a> : t('未挂课题'), r.n, `${r.snap} / ${r.n}`])}
          foot={[t('合计'), live.length, `${snapIn} / ${live.length}`]} />}
        <Foot className="[&_a]:text-brand">{tn('逐个研究单元看在「{0}」；只看本期还没交阶段稿的，点「{1}」。', { 0: <a className={LINK} href="#/research">{t('研究目录')}</a>, 1: <a className={LINK} href="#/research/missing">{t('本期未交')}</a> })}</Foot>
      </section>
      <section>
        <SectionHead note={t('全中心的投稿、评审结果、录用、发表 · 点研究单元看它的时间线')}>{t('最近里程碑')}</SectionHead>
        <MilestoneFeed limit={12} filters={false} />
      </section>
      <section>
        <SectionHead note={t('每条投稿线一行 · 分数和质疑取最近一轮有评审的')}>{t('投稿与评审')}</SectionHead>
        <ReviewSummary units={mineUnits} />
      </section>
    </Page>
  );
}
const LINK = 'hover:text-brand hover:underline';
