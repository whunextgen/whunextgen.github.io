import { useEffect, useState, type ReactNode } from 'react';
import { useViews, type Me, type Project, type ProjectTag, type ResearchUnit, type UnitApply } from '../api';
import { Badge, Empty, Loading, can, day } from '../ui';
import { ReviewSummary, SUB_STATUS } from '../review';
import { AchievementList, KIND, MilestoneFeed } from '../milestones';
import { UNIT_STATUS, UnitStatusBadge, unitHref } from '../unitBasics';
import { ProjectEditDialog } from './Projects';
import { SelectPage } from '../select';
import { UnitApplyCard } from './Apply';
import { t, tn } from '../i18n';
import { RESEARCH_TABS, researchHref, topicHref, type ResearchTab } from '../nav';

// 「研究」一组：研究目录（#/research，三栏：目录、双选、研究单元申请）、研究纵览（#/s-research）、成果（#/outcome，原里程碑与成果 #/milestones）。
// 课题管钱，研究单元管迭代：这几页只看迭代（状态、本期阶段稿和双周表、投稿），不列任何预算数字；钱在课题页和「经费使用」。
// 数据取 api.research_unit（0301），与 MCP 的 research_units 同一张视图、同一套可见性。

// 筛选：进行中（默认，申请中的也列出）、在招募、我参与的、本期未交（进行中而本期阶段稿还没交）。地址 #/research/<筛选>，或 #/research/<研究单元> 定位到那一行
export type DirFilter = 'active' | 'recruiting' | 'mine' | 'missing';
const FILTERS: [DirFilter, string][] = [['active', t('进行中')], ['recruiting', t('在招募')], ['mine', t('我参与的')], ['missing', t('本期未交')]];
const UUID = /^[0-9a-f-]{36}$/;
const ORDER: Record<string, number> = { active: 0, applying: 1, ended: 2 };
// 最近里程碑（0303 起取里程碑表）：本稿最近的一个点——类型、日期，投稿和评审结果再带会议、轮次与那一轮的状态
export const milestone = (u: ResearchUnit) => {
  if (!u.milestone_kind) return '';
  const k = u.milestone_kind === 'reject' && u.milestone_status === 'desk_reject' ? t('被拒（桌拒）') : KIND[u.milestone_kind];
  const where = [u.milestone_venue, u.milestone_cycle ? String(u.milestone_cycle).slice(0, 7) : null].filter(Boolean).join(' ');
  const st = (u.milestone_kind === 'submit' || u.milestone_kind === 'review') && u.milestone_status ? SUB_STATUS[u.milestone_status] ?? u.milestone_status : '';
  return [k, where, st, u.milestone_on ? day(u.milestone_on) : ''].filter(Boolean).join(' · ');
};
const statusText = (u: ResearchUnit) => `${UNIT_STATUS[u.unit_status]}${u.unit_status === 'active' && u.recruiting ? t(' · 招募') : ''}`;

// 研究目录分三栏（第二轮整理第 4 步）：目录（课题与研究单元，默认）、双选（原 #/select）、研究单元申请（原 #/apply 的下半页）。
// 双选和研究单元申请用原来的组件，流程、权限、数据不变；地址 #/research[/select|/apply][/<参数>]，切栏只换地址不重载整页
export const RESEARCH_TAB_NAMES: Record<ResearchTab, string> = { dir: t('目录'), select: t('双选'), apply: t('研究单元申请') };
export function ResearchDir({ me, tab: tab0 = 'dir', arg = '' }: { me: Me; tab?: ResearchTab; arg?: string }) {
  const [tab, setTab] = useState<ResearchTab>(tab0);
  const [sub, setSub] = useState(arg);
  const go = (k: ResearchTab) => { setTab(k); setSub(''); history.replaceState(null, '', researchHref(k)); };
  return (
    <>
      <div className="top"><h2>{t('研究目录')}</h2>
        <div className="acts"><a className="btn" href={researchHref('apply', 'new')}>{t('申请研究单元')}</a></div></div>
      <div className="tabs" role="tablist" style={{ marginBottom: 16 }}>{RESEARCH_TABS.map((k) => <button key={k} role="tab" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => go(k)}>{RESEARCH_TAB_NAMES[k]}</button>)}</div>
      {tab === 'select' ? <SelectPage me={me} inDir />
        : tab === 'apply' ? <UnitApplyCard me={me} focus={sub || undefined} />
        : <DirList key={sub} me={me} arg={sub} />}
    </>
  );
}

function DirList({ me, arg = '' }: { me: Me; arg?: string }) {
  const { data, error, reload } = useViews<{ units: ResearchUnit[]; projects: Project[]; tags: ProjectTag[]; uapps: UnitApply[] }>({
    units: ['research_unit'], projects: ['project'], tags: ['project_tag'], uapps: ['unit_apply'] });
  const focus = UUID.test(arg) ? arg : '';
  const [f, setF] = useState<DirFilter>(() => (FILTERS.some(([k]) => k === arg) ? arg as DirFilter : 'active'));
  const [showEnded, setShowEnded] = useState(false);
  const [newTopic, setNewTopic] = useState(false);
  const focusEnded = !!focus && !!data?.units.some((u) => u.id === focus && u.unit_status === 'ended');
  useEffect(() => { if (focusEnded) setShowEnded(true); }, [focusEnded]);
  useEffect(() => { if (!data || !focus) return; document.getElementById(`ru-${focus}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [data, focus, showEnded]);
  if (!data) return <Loading error={error} />;
  const staff = can(me, 'budget.setup'), recorder = can(me, 'budget.evaluate');
  const pick = (k: DirFilter) => { setF(k); history.replaceState(null, '', researchHref('dir', k === 'active' ? '' : k)); };
  const ended = data.units.filter((u) => u.unit_status === 'ended').length;
  const match = (u: ResearchUnit) => (u.unit_status !== 'ended' || showEnded) && (
    f === 'recruiting' ? u.unit_status === 'active' && u.recruiting
    : f === 'mine' ? u.mine
    : f === 'missing' ? u.unit_status === 'active' && !u.snapshot_in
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
  const go = (id: string) => { location.hash = unitHref(id).slice(1); };
  return (
    <>
      <p className="lede">{tn('课题管钱，研究单元管迭代。这里按课题列出全部研究单元：状态、本期阶段稿交了没有、有没有停滞、最近里程碑。阶段稿、质疑和投稿全中心公开，这一页不列预算；预算和支出在课题页和「{0}」。点一行进入研究单元主页，点课题名称进入课题页。', { 0: <a href="#/s-finance">{t('财务')}</a> })}</p>
      {todo > 0 && <p className="msg warn">{tn('有 {n} 份研究单元申请等你办理，在「{0}」一栏里同意、退回或核对。', { n: todo, 0: <a href={researchHref('apply')}>{t('研究单元申请')}</a> })}</p>}
      <div className="tabs" style={{ marginBottom: 12, alignItems: 'center' }}>
        {FILTERS.map(([k, label]) => <button key={k} className="sm" aria-pressed={f === k} onClick={() => pick(k)}>{label}</button>)}
        {ended > 0 && <label className="sub2"><input type="checkbox" checked={showEnded} onChange={(e) => setShowEnded(e.target.checked)} /> {t('显示已结束（{n} 个）', { n: ended })}</label>}
        {staff && <button className="ghost sm" style={{ marginLeft: 'auto' }} onClick={() => setNewTopic(true)}>{t('新立课题')}</button>}
      </div>
      {shown.length === 0 && publics.length === 0 ? <Empty>{f === 'mine' ? t('本人不在任何研究单元里。可以在「双选」里找研究，或申请成立研究单元。') : f === 'missing' ? t('进行中的研究单元本期都交了阶段稿。') : t('暂无研究单元。')}</Empty> : (
        <section className="card research-dir">
          {shown.length === 0 && <Empty>{f === 'mine' ? t('本人不在任何研究单元里。可以在「双选」里找研究，或申请成立研究单元。') : f === 'missing' ? t('进行中的研究单元本期都交了阶段稿。') : t('没有符合的研究单元。')}</Empty>}
          {shown.length > 0 && <div className="scroll"><table>
            <thead><tr><th>{t('编号')}</th><th>{t('研究单元 · 负责人')}</th><th>{t('状态')}</th><th>{t('本期阶段稿')}</th><th>{data.units[0]?.biweekly_ended ? t('停滞') : t('本期双周表')}</th><th>{t('最近里程碑')}</th></tr></thead>
            {shown.map(({ g, all, rows }) => { const live = all.filter((u) => u.unit_status === 'active'), inN = live.filter((u) => u.snapshot_in).length;
              return <tbody key={g.id || 'none'}>
                <tr className="grp"><th colSpan={6}>
                  {g.p?.seen ? <a href={topicHref(g.id)}>{g.code} {g.name}</a> : <>{g.code} {g.name}</>}
                  {waiting.has(g.id) && <> <Badge tone="warn">{t('待立项')}</Badge></>}{star.has(g.id) && <> <Badge>{t('晨星')}</Badge></>}{g.p && !g.p.active && <> <Badge>{t('已停用')}</Badge></>}
                  <span className="sub2" style={{ marginLeft: 10 }}>{tn('{n} 个单元 · 本期已交 {x}/{n}', { n: live.length, x: inN })}{g.p?.owner_name ? t(' · 课题负责人 {0}', { 0: g.p.owner_name }) : ''}{g.p ? t(' · 成员 {n} 人', { n: g.p.members }) : ''}</span></th></tr>
                {rows.length === 0 && <tr><td colSpan={6}><span className="sub2" style={{ marginLeft: 0 }}>{t('暂无研究单元')}</span></td></tr>}
                {rows.map((u) => (
                  <tr key={u.id} id={`ru-${u.id}`} className={`click${focus === u.id ? ' hl' : ''}`} style={u.unit_status === 'ended' ? { opacity: .6 } : undefined} onClick={(e) => { if (!(e.target as HTMLElement).closest('a')) go(u.id); }}>
                    <td className="mono">{u.code}</td>
                    <td><a href={unitHref(u.id)}>{u.name}</a><span className="sub2">{u.owner_name ?? '—'}{u.mine ? t(' · 本人参与') : ''}</span></td>
                    <td><UnitStatusBadge s={u.unit_status} />{u.unit_status === 'active' && u.recruiting && <span className="sub2">{t('招募')}</span>}</td>
                    <td>{u.unit_status !== 'active' ? <span className="sub2" style={{ marginLeft: 0 }}>—</span> : u.snapshot_in ? <a href={`#/snapshot/${u.snapshot_id}`}><Badge tone="ok">{t('已交')}</Badge></a> : <span className="sub2" style={{ marginLeft: 0 }}>{t('未交')}</span>}</td>
                    <td>{u.unit_status !== 'active' ? <span className="sub2" style={{ marginLeft: 0 }}>—</span> : u.biweekly_ended ? ((u.stall ?? 'active') === 'active' ? <span className="sub2" style={{ marginLeft: 0 }}>—</span> : null) : u.biweekly_in ? <Badge tone="ok">{t('已登')}</Badge> : <span className="sub2" style={{ marginLeft: 0 }}>{t('未登')}</span>}
                      {u.unit_status === 'active' && (u.stall ?? 'active') !== 'active' && <> <Badge tone="bad">{t('停滞')}</Badge></>}</td>
                    <td className="wrap">{milestone(u) || <span className="sub2" style={{ marginLeft: 0 }}>—</span>}</td>
                  </tr>))}
              </tbody>; })}
          </table></div>}
          {publics.length > 0 && <div className="scroll"><table>
            <tbody><tr className="grp"><th colSpan={2}>{t('公共课题')}</th></tr>
              {publics.map((p) => <tr key={p.id} className="click" onClick={(e) => { if (!(e.target as HTMLElement).closest('a')) location.hash = topicHref(p.id).slice(1); }}>
                <td className="mono">{p.code}</td><td><a href={topicHref(p.id)}>{p.name}</a><span className="sub2">{t('公共 · 只有预算和支出，无单元')}</span></td></tr>)}</tbody>
          </table></div>}
          <p className="hint">{tn('本期是 {0} 起的两周。「本期已交」数的是进行中的研究单元本期交了阶段稿的个数；连续多期没有推进、已列入终止议题的标「停滞」。最近里程碑是本稿时间线上最近的一个点（投稿、评审结果、被拒、录用、发表等），全部的点和成果在「{1}」。已结束的研究单元只有负责人、名单里的人、财务岗和中心负责人看得到。', { 0: data.units[0] ? day(data.units[0].period_start) : '—', 1: <a href="#/outcome">{t('成果')}</a> })}</p>
        </section>
      )}
      {newTopic && <ProjectEditDialog target="new" onClose={() => setNewTopic(false)} onDone={reload} />}
    </>
  );
}

// 研究汇总（「研究」组标题）：本期进度按课题一行，最近里程碑（投稿与评审）
export function ResearchSummary({ me }: { me: Me }) {
  const { data, error } = useViews<{ units: ResearchUnit[]; projects: Project[] }>({ units: ['research_unit'], projects: ['project'] });
  if (!data) return <Loading error={error} />;
  const live = data.units.filter((u) => u.unit_status === 'active');
  const byTopic = [...new Map(live.map((u) => [u.topic_id ?? '', u])).values()].sort((a, b) => (a.topic_code ?? '').localeCompare(b.topic_code ?? ''))
    .map((x) => { const us = live.filter((u) => (u.topic_id ?? '') === (x.topic_id ?? '')); return { x, n: us.length, snap: us.filter((u) => u.snapshot_in).length, bw: us.filter((u) => u.biweekly_in).length, stall: us.filter((u) => (u.stall ?? 'active') !== 'active').length }; });
  const sum = (k: 'snap' | 'bw') => byTopic.reduce((s, r) => s + r[k], 0);
  const applying = data.units.filter((u) => u.unit_status === 'applying').length;
  const head = (no: string, title: string, path?: ReactNode) => <div className="wb-sh"><span className="no">{no}</span><h2>{title}</h2>{path && <span className="path">{path}</span>}</div>;
  const per = data.units[0]?.period_start;
  const noBw = !!data.units[0]?.biweekly_ended;   // 0698：取消双周表登记以后不列这一栏
  const mineUnits = data.projects.filter((p) => p.layer === 'paper' && p.unit_status === 'active' && (me.role === 'director' || p.member || p.owner_id === me.id));
  return (
    <div className="wb">
      <div className="wb-hero">
        <div>
          <div className="eyebrow">{tn('研究 · 汇总 · {n} 个进行中的研究单元', { n: live.length })}{applying ? t(' · {n} 个申请中', { n: applying }) : ''}</div>
          <h1><small>{t('本期阶段稿已交')}</small><em>{sum('snap')}</em> / {live.length}</h1>
        </div>
        <div className="wb-facts">
          <span>{t('本期')}<b>{per ? day(per) : '—'}</b></span>
          {!noBw && <span>{t('双周表已登')}<b>{sum('bw')} / {live.length}</b></span>}
          <span>{t('停滞')}<b>{byTopic.reduce((s, r) => s + r.stall, 0)}</b></span>
        </div>
      </div>
      <section className="wb-sec">
        {head('01', t('本期进度'), t('进行中的研究单元 · 按课题'))}
        {byTopic.length === 0 ? <Empty>{t('暂无进行中的研究单元。')}</Empty> : <div className="scroll"><table className="wb-table">
          <thead><tr><th>{t('课题')}</th><th className="r">{t('进行中')}</th><th className="r">{t('阶段稿已交')}</th>{!noBw && <th className="r">{t('双周表已登')}</th>}<th className="r">{t('停滞')}</th></tr></thead>
          <tbody>{byTopic.map((r) => <tr key={r.x.topic_id ?? ''}>
            <td>{r.x.topic_id ? <a href={topicHref(r.x.topic_id, 'units')}>{r.x.topic_code} {r.x.topic_name}</a> : t('未挂课题')}</td>
            <td className="r">{r.n}</td><td className="r">{r.snap} / {r.n}</td>{!noBw && <td className="r">{r.bw} / {r.n}</td>}<td className="r">{r.stall || '·'}</td></tr>)}
            <tr><th>{t('合计')}</th><th className="r">{live.length}</th><th className="r">{sum('snap')} / {live.length}</th>{!noBw && <th className="r">{sum('bw')} / {live.length}</th>}<th className="r">{byTopic.reduce((s, r) => s + r.stall, 0) || '·'}</th></tr></tbody>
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

// 成果（#/outcome，原 #/milestones「里程碑与成果」，0303）：全中心最近的投稿、评审结果、录用、发表一页看，可按类型、课题筛；成果一栏；逐轮评分在最后。
// 页首「从这里办」三个入口：组内宣传、论文支持、平行投稿报备，链到各自原有的页面（那几页不改）
export const OUTCOME_LINKS: [string, string, string][] = [
  ['#/promotion', t('组内宣传'), t('要宣传的内容在这里提交，审批通过后发全员群通知、网站等')],
  ['#/paper-post', t('论文支持'), t('新论文上了 arXiv 的，登记 Hugging Face 论文页，正则发卡片请大家支持')],
  ['#/parallel-report', t('平行投稿报备'), t('有平行投稿或其他合作的，在这里报备')],
];
export function MilestonesPage({ me }: { me: Me }) {
  const { data, error } = useViews<{ projects: Project[] }>({ projects: ['project'] });
  if (!data) return <Loading error={error} />;
  const mineUnits = data.projects.filter((p) => p.layer === 'paper' && p.unit_status === 'active' && (me.role === 'director' || p.member || p.owner_id === me.id));
  return (
    <>
      <div className="top"><h2>{t('成果')}</h2></div>
      <p className="lede">{t('投稿、评审结果、被拒、录用、发表都是研究单元迭代时间线上的点，可以重复。打点在研究单元主页「里程碑与成果」标签，负责人、名单里的人和中心负责人可以打；录用、发表自动生成成果。平行投稿报备挂在投稿点下，论文支持挂在成果下。')}</p>
      <section className="card" id="sec-outcome-links"><h3>{t('从这里办')} <span className="h3sub">{t('宣传、论文支持、平行投稿报备')}</span></h3>
        <ul className="ov-list">{OUTCOME_LINKS.map(([href, label, note]) => <li key={href}><a href={href}>{label}</a><span className="sub2">{note}</span></li>)}</ul></section>
      <section className="card"><h3>{t('最近的里程碑')}</h3><MilestoneFeed /></section>
      <section className="card"><h3>{t('成果')} <span className="h3sub">{t('由录用、发表生成，一篇一条')}</span></h3><AchievementList /></section>
      <section className="card"><h3>{t('投稿与评审')} <span className="h3sub">{t('每条投稿线一行，分数和质疑取最近一轮有评审的那一轮')}</span></h3><ReviewSummary units={mineUnits} /></section>
    </>
  );
}
