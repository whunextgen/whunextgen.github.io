import { useEffect, useState } from 'react';
import { rpc, useViews, type ApiGrant, type BiweeklyReport, type BiweeklyStatus, type ResearchUnit, type Me, type PeoplePick, type PersonPick, type Project, type ProjectAllocation, type ProjectAsset, type ProjectMember, type Req, type ResourceRequest, type UnitExec } from '../api';
import { ActionDialog, Badge, Empty, Loading, day, money, num, scrollToAnchor, today } from '../ui';
import { UnitBasics, UNIT_STATUS, unitHref, type UnitTab } from '../unitBasics';
import { PITCH, UnitIterate, periodOf, type Pitch, type Query, type SnapPdf, type Snapshot } from '../iterate';
import { SnapshotDialog } from '../aldine';
import { ClaimNames, ProgressParts, type UnitProgress } from '../unitProgress';
import { SnapshotOpen } from '../pdfview';
import { UnitReviews } from '../review';
import { UnitArr } from '../arr';
import { UnitMilestones } from '../milestones';
import { UnitRecruit } from '../select';
import { UnitCluster, UnitToken, addDays, type UnitShare } from '../token';
import { BiweeklyHistory, ReportForm, aldineLinkOf, bwMissed, bwStage } from './Biweekly';
import { ProjectAllocs, ProjectAssets, ProjectMembers, ResReqList } from './Project';
import { RequestTable } from './Requests';
import { ProjectStaffActs } from './Projects';
import type { Act } from './Caps';
import { t, tn } from '../i18n';
import { researchHref, topicHref } from '../nav';
import { ObjectEvents } from '../objectEvents';
import { UnitThesis } from '../mainTask';
import { go as navTo } from '../bridge';

// 研究单元主页（#/unit/<编号>/<标签>）。课题管钱（预算行只在课题上），研究单元管迭代：稿子、币、资源。
// 本页不显示课题的预算、上限、调剂，只留一栏只读的「用了课题多少元」；设备是课题出资的，列出注明在本单元用的（0302）。各节都取现有视图，数据可见性照各视图的规则。
const TABS: [UnitTab, string][] = [['now', t('本期')], ['history', t('迭代历史')], ['outcome', t('里程碑与成果')], ['roster', t('名单与招募')], ['resource', t('资源与代币')]];
const STEPS: ['applying' | 'active' | 'ended', string][] = [['applying', t('立项申请提交后、成立之前')], ['active', t('登记双周表、交阶段稿、招募')], ['ended', t('不再登记、交稿和招募')]];
// 期次两周一期，自 2026-11-23 起为第 1 期
const periodNo = (p: string) => Math.round((Date.parse(`${day(p)}T00:00:00Z`) - Date.parse('2026-11-23T00:00:00Z')) / (14 * 864e5)) + 1;

// 双周表（第二轮整理第 4 步）：不再单独成页，在「本期」一栏的双周表一节登记；#/unit/<编号>/biweekly 打开「本期」并滚到这一节（首页待办、通知卡片的链接）
export function UnitPage({ me, id, tab: tab0 }: { me: Me; id: string; tab: string }) {
  const f = { project_id: id };
  const { data, error, reload } = useViews<{ units: Project[]; members: ProjectMember[]; people: PeoplePick[]; persons: PersonPick[]; shares: UnitShare[]; snaps: Snapshot[]; pitches: Pitch[]; queries: Query[]; spdf: SnapPdf[];
    bw: BiweeklyStatus[]; reps: BiweeklyReport[]; assets: ProjectAsset[]; allocs: ProjectAllocation[]; resreqs: ResourceRequest[]; uexec: UnitExec[]; reqs: Req[]; agrants: ApiGrant[];
    cgrants: { id: string; project_id: string; hours: string; coins: string; bought_by_name: string | null; bought_at: string; expires_on: string | null }[]; uprog: UnitProgress[] }>({
    units: ['project', { id }], members: ['project_member', f], people: ['people_pick'], persons: ['person_pick'], shares: ['unit_share', f], snaps: ['snapshot', f], pitches: ['snapshot_pitch', f], queries: ['query', f], spdf: ['snapshot_pdf'],
    bw: ['biweekly_status', f], reps: ['biweekly_report', f], assets: ['topic_asset', { unit_id: id }], allocs: ['project_allocation', f], resreqs: ['resource_request', f],
    uexec: ['unit_exec', f], reqs: ['request', f], cgrants: ['compute_grant', f], agrants: ['api_grant', f], uprog: ['unit_progress', f],
  }, id);
  const [tab, setTab] = useState<UnitTab>(() => (TABS.some(([k]) => k === tab0) ? tab0 as UnitTab : 'now'));
  const toBw = tab0 === 'biweekly';
  useEffect(() => { if (data && toBw) scrollToAnchor('sec-biweekly'); }, [!!data, toBw]);
  const [act, setAct] = useState<Act | null>(null);
  const [snapFor, setSnapFor] = useState<{ s?: Snapshot } | null>(null);
  if (!data) return <Loading error={error} />;
  const r = data.units[0];
  if (!r) return <><div className="top"><h2>{t('研究单元')}</h2></div><Empty>{t('研究单元不存在或无权查看。')}<a href="#/research">{t('返回研究目录')}</a></Empty></>;
  if (r.layer !== 'paper') { location.replace(topicHref(r.id)); return <Loading />; }
  // 切换标签只换地址不重载整页，复制下来的链接直接到这一栏
  const go = (k: UnitTab) => { setTab(k); navTo(unitHref(r.id, k), true); };

  const per = periodOf(today());
  const live = r.unit_status === 'active';
  const snaps = [...data.snaps].sort((a, b) => b.seq - a.seq);
  const cur = snaps.find((x) => day(x.period_start) === per && !x.title);
  const curPitches = cur ? data.pitches.filter((x) => x.snapshot_id === cur.id) : [];
  const onRoster = r.owner_id === me.id || r.member;
  const canSubmit = live && onRoster;
  const canEditCur = !!cur?.can_edit && !curPitches.some((x) => x.status === 'closed');
  const bw = data.bw[0];
  const reps = [...data.reps].sort((a, b) => b.period_start.localeCompare(a.period_start));
  const bwCur = bw ? reps.find((x) => day(x.period_start) === day(bw.period_start)) : undefined;
  const bwLast = bw ? reps.find((x) => day(x.period_start) < day(bw.period_start)) : undefined;
  const roster = (): [string, string][] => {
    const m = data.members.filter((x) => !x.left_on && x.user_id).map((x): [string, string] => [x.user_id!, x.user_name]);
    return r.owner_id && !m.some(([uid]) => uid === r.owner_id) ? [[r.owner_id, r.owner_name ?? t('负责人')], ...m] : m;
  };
  const uploaded = (s?: Snapshot) => !!s && data.spdf.some((x) => x.snapshot_id === s.id && x.source === 'upload' && x.ready);
  const memberCount = data.members.filter((m) => !m.left_on).length;
  const renameAct: Act = { title: t('修改名称：{name}', { name: r.name }), submitLabel: t('保存'),
    hint: t('只改名称，编号 {code}、负责人和{0}不变。{1}', { code: r.code, 0: t('所挂课题'), 1: t('改名后通知所挂课题的负责人。') }),
    fields: [{ name: 'name', label: t('名称'), value: r.name }], run: (v) => rpc('rename_project', { id: r.id, name: v.name }) };

  const head = <>
    <p className="hint" style={{ margin: 0 }}><a href="#/research">{t('研究')}</a> › {r.parent_id ? <a href={topicHref(r.parent_id)}>{r.parent_name}</a> : t('未挂课题')} › {r.code}</p>
    <div className="top" style={{ marginTop: 6 }}>
      <h2>{r.name}{r.mine && live && <button className="ghost sm" style={{ marginLeft: 12, verticalAlign: 'middle' }} onClick={() => setAct(renameAct)}>{t('修改名称')}</button>}</h2>
    </div>
    <p className="lede">{t('研究单元')} · {r.code}{r.owner_name ? t(' · 负责人 {owner_name}', { owner_name: r.owner_name }) : ''}{r.parent_name ? t(' · 课题 {0}', { 0: r.parent_name }) : ''}</p>
    {r.unit_status && <ol className="unit-steps" aria-label={t('研究单元状态')}>{STEPS.map(([k, d]) => <li key={k} aria-current={k === r.unit_status ? 'step' : undefined}><b>{UNIT_STATUS[k]}</b><small>{d}</small></li>)}</ol>}
    <UnitBasics unit={r} director={me.role === 'director'} onChange={reload} members={memberCount} extra={<UnitThesis unit={r} me={me} onChange={reload} />} />
    <ProjectStaffActs me={me} r={r} onChange={reload} />
    {(canSubmit || cur || bw?.can_fill) && <div className="actions" style={{ justifyContent: 'flex-start', margin: '0 0 16px' }}>
      {canSubmit && !cur && <button className="primary" onClick={() => setSnapFor({})}>{t('交本期阶段稿')}</button>}
      {cur && canSubmit && canEditCur && <button className="ghost" onClick={() => setSnapFor({ s: cur })}>{t('改本期阶段稿')}</button>}
      {cur && <a className="btn ghost" href={`#/snapshot/${cur.id}`}>{t('看本期阶段稿')}</a>}
      {bw?.can_fill && <a className={`btn ${bw.open && !bw.filled ? 'primary' : 'ghost'}`} href={unitHref(r.id, 'biweekly')}>{bw.open ? t('登双周表') : t('双周表')}</a>}
      {bw?.can_fill && <span className="sub2">{bw.filled ? t('本期双周表已登记') : bw.open ? t('今天是登记日，当天 24:00 截止') : t('下一个登记日 {0}', { 0: day(bw.register_day) })}</span>}
    </div>}
    <div className="tabs" role="tablist" style={{ marginBottom: 16 }}>{TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => go(k)}>{label}</button>)}</div>
  </>;

  // ---------- 本期 ----------
  const now = <>
    <section className="card" id="sec-snap">
      <h3>{t('本期阶段稿')} <span className="h3sub">{tn('第 {n} 期 · {0} 至 {1}', { n: periodNo(per), 0: per, 1: addDays(per, 13) })}</span></h3>
      {cur ? <>
        <p><SnapshotOpen snap={{ ...cur, title: r.name }} label={tn('第 {seq} 次阶段稿', { seq: cur.seq })} />
          {cur.aldine_commit && <span className="sub2">{tn('Aldine 版本 {0}', { 0: cur.aldine_commit.slice(0, 7) })}</span>}
          <span className="sub2">{t('{0} 提交', { 0: day(cur.submitted_at) })}</span></p>
        <p className="hint">{t('本期有改动的成员：')}{cur.authors.map((a) => a.name).join(t('、')) || '—'}</p>
        {cur.note && <p className="hint" style={{ whiteSpace: 'pre-wrap' }}>{t('本期改了什么：')}{cur.note}</p>}
        <p>{curPitches.length === 0 ? <span className="sub2" style={{ marginLeft: 0 }}>{t('尚未提交报告申请。')}</span>
          : curPitches.map((x) => <span key={x.id} style={{ marginRight: 12 }}>{x.seminar_name} <Badge tone={PITCH[x.status][0]}>{PITCH[x.status][1]}</Badge></span>)}</p>
      </> : <Empty>{live ? t('本期尚未提交阶段稿。') : t('只有进行中的研究单元交阶段稿。')}</Empty>}
      <div className="actions" style={{ justifyContent: 'flex-start' }}>
        {canSubmit && !cur && <button className="sm" onClick={() => setSnapFor({})}>{t('交本期阶段稿')}</button>}
        <a className="btn ghost sm" href="#/iterate">{t('到「迭代」提交报告申请')}</a>
      </div>
    </section>
    <section className="card" id="sec-biweekly">
      <h3>{bw?.ended ? t('本期推进') : t('双周表')} {bw && !bw.ended ? bw.filled ? <Badge tone="ok">{t('本期已登记')}</Badge> : bw.open ? <Badge tone="warn">{t('今天是登记日，尚未登记')}</Badge> : <Badge tone="bad">{t('本期逾期未登记')}</Badge> : null} {bw && !bw.ended && bwMissed(bw)}</h3>
      {data.uprog[0] && <div className="up-unit"><h4>{t('本期有推进')}</h4><ProgressParts p={data.uprog[0]} />
        <ClaimNames unit={r.id} names={data.uprog[0].unclaimed} onDone={reload} /></div>}
      {bw?.ended ? <p className="hint">{t('双周表登记已取消，以前各期的登记只读可查。')}</p> : !bw ? <Empty>{t('只有进行中的研究单元登记双周表。')}</Empty> : <>
        <p className="hint">{t('双周表只在每期第一天（登记日）登记，当天 24:00 截止，不补登。一期算有推进须双周表、Aldine 提交、专题会讨论三项都满足，已结束的一期不满足即停滞。')}{bw.open ? t('今天是登记日，交上一期的结果和这一期的计划。') : tn('下一个登记日是 {0}。', { 0: day(bw.register_day) })}{bw.last_stage ? t('最近写作进度：{0}。', { 0: bwStage(bw.last_stage) }) : ''}</p>
        {/* 登记：负责人和名单里的人，只在登记日（或经特批的那一期）出登记表；其余日子只看 */}
        {bw.can_fill && bw.open ? <ReportForm key={`${r.id}-${day(bw.period_start)}`} unit={bw} period={day(bw.period_start)} cur={bwCur} last={bwLast}
            link={aldineLinkOf(data.snaps, data.spdf, data.members, bw, day(bw.period_start), me.id, r.aldine_main)} onSaved={reload} />
          : bw.can_fill && !bw.filled ? <p className="hint">{t('本期的登记日已过，不能补登。')}</p> : null}
        {reps.length > 0 && !(bw.can_fill && bw.open) && <BiweeklyHistory rows={reps.slice(0, 1)} />}
      </>}
      {reps.length > (bw?.ended ? 0 : 1) && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="ghost sm" onClick={() => go('history')}>{t('历次登记')}</button></div>}
    </section>
    {live ? <UnitIterate unit={r} me={me} /> : null}
  </>;

  // ---------- 迭代历史：每期一格，从第一份阶段稿那一期到本期 ----------
  const first = snaps.length ? day(snaps[snaps.length - 1].period_start) : null;
  const periods: string[] = [];
  if (first) for (let p = per; p >= first; p = addDays(p, -14)) periods.push(p);
  const history_ = <>
    <section className="card" id="sec-history">
      <h3>{t('迭代历史')} <span className="h3sub">{tn('共 {n} 次阶段稿 · 每两周一期', { n: snaps.length })}</span></h3>
      <p className="hint">{t('每一格是一期：第几次阶段稿、版本、会上记入的质疑数、是否从 Aldine 交。点格子进入那一期的阶段稿页；虚线格是那一期没有交。')}</p>
      {periods.length === 0 ? <Empty>{t('还没有交过阶段稿。')}</Empty> : <div className="unit-iters">{periods.map((p) => {
        // 一期通常一份；原来的本人稿件并入时（0304）同一期可能多一份，带着原来的说明（开题稿、综述），各占一格
        const inP = snaps.filter((x) => day(x.period_start) === p).sort((x, y) => x.seq - y.seq);
        if (inP.length === 0) return <div key={p} className="unit-iter miss"><span className="sub2">{tn('第 {n} 期 · {0}', { n: periodNo(p), 0: p.slice(5) })}</span><b>{p === per ? t('本期尚未提交') : t('未交')}</b></div>;
        const bwr = data.reps.find((x) => day(x.period_start) === p);
        return inP.map((s) => { const qs = data.queries.filter((q) => q.snapshot_seq === s.seq);
        const ps = data.pitches.filter((x) => x.snapshot_id === s.id);
        return <a key={s.id} id={`snap-${s.id}`} className={`unit-iter${p === per ? ' cur' : ''}`} href={`#/snapshot/${s.id}`}>
          <span className="sub2">{tn('第 {n} 期 · {0}', { n: periodNo(p), 0: p.slice(5) })}</span>
          <b>{tn('第 {seq} 次阶段稿', { seq: s.seq })}{s.title ? ` · ${s.title}` : ''}</b>
          <span>{s.aldine_commit ? <>{t('版本')} <code>{s.aldine_commit.slice(0, 7)}</code></> : <span className="sub2" style={{ marginLeft: 0 }}>{t('贴链接交的')}</span>}</span>
          <span>{tn('质疑 {n} 条', { n: qs.filter((q) => !q.parent_id).length })}{qs.some((q) => q.parent_id) ? t('（再次提出 {n}）', { n: qs.filter((q) => q.parent_id).length }) : ''}</span>
          <span>{s.aldine_project ? <Badge tone="ok">{t('从 Aldine')}</Badge> : <Badge>{t('链接')}</Badge>}{ps.some((x) => x.status === 'closed' || x.status === 'accepted') && <> <Badge>{t('上过研讨会')}</Badge></>}</span>
          {bwr && <span className="sub2" style={{ marginLeft: 0 }}>{t('双周表 · {0}', { 0: bwStage(bwr.stage) })}</span>}
        </a>; }); })}</div>}
    </section>
    {reps.length > 0 && <section className="card"><h3>{t('历次双周表')} <span className="h3sub">{reps.length} {t('期')}</span></h3><BiweeklyHistory rows={reps} /></section>}
  </>;

  // ---------- 里程碑与成果：迭代时间线（打点）、成果（0303），逐轮的投稿与评审，ARR 担保 ----------
  const outcome = <>
    <UnitMilestones unit={r} me={me} snaps={data.snaps} />
    <UnitReviews unit={r} me={me} showEmpty />
    {live && <UnitArr me={me} unit={r} />}
  </>;

  // ---------- 名单与招募 ----------
  const rosterTab = <>
    <ProjectMembers r={r} me={me} all={data.members} persons={data.persons} shares={data.shares} setAct={setAct} />
    <UnitRecruit unit={r} me={me} onChange={reload} />
  </>;

  // ---------- 资源与代币 ----------
  const grants = [...data.cgrants.map((g) => ({ id: g.id, at: g.bought_at, what: t('GPU 卡时 {0}', { 0: num(g.hours).toLocaleString() }), coins: g.coins, by: g.bought_by_name, until: g.expires_on })),
    ...data.agrants.map((g) => ({ id: g.id, at: g.bought_at, what: t('API 额度 {0} {1}', { 0: num(g.quota).toLocaleString(), 1: g.unit ?? '' }).trim(), coins: g.coins, by: g.bought_by_name, until: null as string | null }))]
    .sort((a, b) => b.at.localeCompare(a.at));
  const resource = <>
    {live && <UnitToken me={me} unit={r} />}
    <section className="card" id="sec-grants">
      <h3>{t('算力和接口额度')} <span className="h3sub">{t('用本研究单元的名义币换得的')}</span></h3>
      {grants.length === 0 ? <Empty>{t('还没有用名义币换过 GPU 卡时或 API 额度。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('日期')}</th><th>{t('换得')}</th><th className="r">{t('用去名义币')}</th><th>{t('经办')}</th><th>{t('到期')}</th></tr></thead>
        <tbody>{grants.map((g) => <tr key={g.id}><td>{day(g.at)}</td><td>{g.what}</td><td className="r">{num(g.coins).toLocaleString()}</td><td>{g.by ?? '—'}</td><td>{g.until ? day(g.until) : '—'}</td></tr>)}</tbody>
      </table></div>}
    </section>
    {live && <UnitCluster me={me} unit={r} />}
    <ProjectAllocs r={r} rows={data.allocs} setAct={setAct} hideEmpty />
    <ProjectAssets r={r} rows={data.assets} inUnit />
    {data.resreqs.length > 0 && <ResReqList rows={[...data.resreqs].sort((a, b) => b.created_at.localeCompare(a.created_at))} sub={t('本研究单元的申领记录')} />}
    <UnitSpend r={r} me={me} exec={data.uexec} reqs={data.reqs} onChange={reload} />
  </>;

  return (
    <div className="wb obj unit-home">
      {head}
      {tab === 'now' ? now : tab === 'history' ? history_ : tab === 'outcome' ? outcome : tab === 'roster' ? rosterTab : resource}
      {tab === 'now' && <ObjectEvents kind="unit" id={r.id} />}
      {snapFor && <SnapshotDialog unit={r} cur={snapFor.s} uploaded={uploaded(snapFor.s)} history={snaps} roster={roster()} me={me} period={per} onClose={() => setSnapFor(null)} onDone={reload} />}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// 用了课题多少元：研究单元不编预算，支出申请从所属课题的预算行提交，写明本研究单元在用的记在本单元名下（0302 起选填）。
// 合计取 unit_exec（与课题页「研究单元」一节同一口径，全中心可见）；逐笔取 request，照原有规则只有申请人、本研究单元负责人、财务岗等看得到。
function UnitSpend({ r, me, exec, reqs, onChange }: { r: Project; me: Me; exec: UnitExec[]; reqs: Req[]; onChange: () => void }) {
  const years = [...exec].sort((a, b) => b.year - a.year);
  const sum = exec.reduce((tv, x) => ({ n: tv.n + x.n, used: tv.used + num(x.used), actual: tv.actual + num(x.actual) }), { n: 0, used: 0, actual: 0 });
  const rows = [...reqs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <section className="card" id="sec-spend">
      <h3>{t('用了课题多少元')} <span className="h3sub">{t('只读 · 预算在课题上')}</span></h3>
      <p className="hint">{t('研究单元不单独编预算，钱都从所属课题的预算行出。这里是提交时写明本研究单元在用的支出申请。合计全中心可见；逐笔明细只有申请人、本研究单元负责人和财务岗看得到。预算、上限、调剂和兑给本单元的名义币在课题页。')}</p>
      {years.length === 0 ? <Empty>{t('本研究单元名下还没有支出申请。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('年度')}</th><th className="r">{t('支出申请')}</th><th className="r">{t('已用（含在途）')}</th><th className="r">{t('已入账')}</th></tr></thead>
        <tbody>{years.map((x) => <tr key={`${x.year}-${x.topic_id}`}><td>{x.year}</td><td className="r">{t('{n} 笔', { n: x.n })}</td><td className="r">{money(x.used)}</td><td className="r">{money(x.actual)}</td></tr>)}</tbody>
        {years.length > 1 && <tfoot><tr><th scope="row">{t('合计')}</th><td className="r">{t('{n} 笔', { n: sum.n })}</td><td className="r">{money(sum.used)}</td><td className="r">{money(sum.actual)}</td></tr></tfoot>}
      </table></div>}
      {rows.length > 0 && <RequestTable me={me} rows={rows} onChange={onChange} />}
      <div className="actions" style={{ justifyContent: 'flex-start' }}>
        {r.parent_id && <a className="btn ghost sm" href={topicHref(r.parent_id, 'budget')}>{t('到课题页看预算')}</a>}
        {(r.member || r.owner_id === me.id) && isLive(r) && <a className="btn ghost sm" href="#/requests/new">{t('提交支出申请')}</a>}
      </div>
    </section>
  );
}
const isLive = (r: Project) => r.unit_status === 'active';

// #/unit/mine[/<标签>]：本人的研究单元（旧 #/biweekly、双周表通知卡片都到这里）。按本人参与的研究单元（负责人或名单里的人、进行中）：
// 一个的直接进它的主页（标签照带，biweekly 即「本期」的双周表一节）；多个的到研究目录「我参与的」；
// 一个也没有的到研究纵览（财务岗、中心负责人看汇总也在那里）
export function UnitMine({ me: _me, tab }: { me: Me; tab: string }) {
  const { data, error } = useViews<{ units: ResearchUnit[] }>({ units: ['research_unit'] });
  const mine = data ? data.units.filter((u) => u.mine && u.unit_status === 'active') : null;
  const to = !mine ? null : mine.length === 1 ? unitHref(mine[0].id, tab === 'biweekly' || TABS.some(([k]) => k === tab) ? tab as UnitTab : undefined)
    : mine.length > 1 ? researchHref('dir', 'mine') : '#/s-research';
  useEffect(() => { if (to) navTo(to, true); }, [to]);
  return <Loading error={error} />;
}
