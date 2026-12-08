import { useEffect, useState, type ReactNode } from 'react';
import { ObjHead, Stages, Track, execSegs } from '../tree';
import { unitStage } from './Apply';
import { personLabel, rpc, useViews, type BudgetCoinExchange, type CoinQuarter, type ProjectTag, type TopicUnitExec, type Req, type ResourceRequest, type BudgetCategory, type BudgetLine, type BudgetShift, type BudgetYear, type CapRequest, type LineExec, type Me, type PeoplePick, type PersonPick, type Project, type ProjectAllocation, type ProjectAsset, type ProjectCap, type ProjectMember, type ProjectBudget, type UnitApply } from '../api';
import { ActionDialog, Badge, Empty, Loading, Scholar, Tile, can, day, money, num, pct, today } from '../ui';
import { KIND, STAGE_TEXT } from './Budget';
import { CapReqTable, askAct, capAct, capped, type Act } from './Caps';
import { RequestTable } from './Requests';
import { yearHref } from '../nav';
import { TopicHours, qFY, qLabel, type UnitShare } from '../token';
import { KIND as RES_KIND, RES_REQ, qty } from './Resource';
import { t, tn, LOCALE } from '../i18n';
import { unitHref } from '../unitBasics';
import { ProjectStaffActs } from './Projects';

const q = (n: string | number | null | undefined, unit?: string | null) => (n == null ? '—' : `${num(n).toLocaleString(LOCALE, { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ''}`);
export const typeText = (r: Project) => r.layer === 'paper' ? t('研究单元') : r.kind === 'project' ? t('课题') : KIND[r.kind];

// 课题页：预算和执行、执行按研究单元分列、兑给研究单元的币、行间调剂、成员名单、年度上限、出钱买的设备、发出去的接口额度。
// 课题管钱（元），研究单元管迭代（币）：预算行只在课题上，支出申请记两头——钱从哪条预算行出（必填）、哪个研究单元在用（选填）。
// 研究单元有自己的主页（Unit.tsx，#/unit/<编号>）；旧的 #/project/<研究单元> 链接（群通知、私信卡片里的）到这里后换成新地址。
export function ProjectPage({ me, id, start }: { me: Me; id: string; start: string }) {
  const director = can(me, 'budget.approve'), staff = can(me, 'read.finance');
  const { data, error, reload } = useViews<{ projects: Project[]; years: BudgetYear[]; lines: BudgetLine[]; exec: LineExec[]; cats: BudgetCategory[]; shifts: BudgetShift[];
    members: ProjectMember[]; people: PeoplePick[]; persons: PersonPick[]; shares: UnitShare[]; ustatus: { project_id: string; status: 'active' | 'stalled' | 'terminate' }[]; caps: ProjectCap[]; capreqs: CapRequest[]; assets: ProjectAsset[]; pallocs: ProjectAllocation[]; tags: ProjectTag[]; ue: TopicUnitExec[]; budgets: ProjectBudget[]; reqs: Req[]; resreqs: ResourceRequest[]; uapps: UnitApply[]; cqs: CoinQuarter[]; cxs: BudgetCoinExchange[] }>({
    reqs: ['request'], resreqs: ['resource_request'], uapps: ['unit_apply'], cqs: ['coin_quarter'], cxs: ['budget_coin_exchange'],
    tags: ['project_tag'], ue: ['topic_unit_exec'], budgets: ['project_budget'],
    projects: ['project'], years: ['budget_year'], lines: ['budget_line'], exec: ['line_exec'], cats: ['budget_category'], shifts: ['budget_shift'],
    members: ['project_member'], people: ['people_pick'], persons: ['person_pick'], shares: ['unit_share'], ustatus: ['unit_status'], caps: ['project_cap'], capreqs: ['cap_request'], assets: ['project_asset'], pallocs: ['project_allocation'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const [showPosted, setShowPosted] = useState(false);
  const isPaper = !!data?.projects.some((x) => x.id === id && x.layer === 'paper');
  useEffect(() => { if (isPaper) location.replace(unitHref(id)); }, [isPaper, id]);
  if (!data || isPaper) return <Loading error={error} />;
  const r = data.projects.find((x) => x.id === id);
  if (!r) return <><div className="top"><h2>{t('课题')}</h2></div><Empty>{t('课题或研究单元不存在或无权查看。')}<a href="#/research">{t('返回研究目录')}</a></Empty></>;
  const un = typeText(r);   // 本页是课题、研究单元还是中心公共开支
  const renameAct = (): Act => ({ title: t('修改名称：{name}', { name: r.name }), submitLabel: t('保存'),
    hint: t('只改名称，编号 {code}、负责人和{0}不变。{1}', { code: r.code, 0: r.layer === 'paper' ? t('所挂课题') : t('名下的研究单元'), 1: r.layer === 'paper' ? t('改名后通知所挂课题的负责人。') : t('改名后通知中心负责人。') }),
    fields: [{ name: 'name', label: t('名称'), value: r.name }], run: (v) => rpc('rename_project', { id: r.id, name: v.name }) });
  const head = (
    <div className="top">
      <div className="crumb"><a href="#/research">{t('研究目录')}</a>{r.layer === 'paper' && r.parent_id && <> / {data.projects.some((x) => x.id === r.parent_id && x.seen) ? <a href={`#/project/${r.parent_id}`}>{r.parent_name}</a> : r.parent_name}</>} · {r.code} · {typeText(r)}{r.owner_name ? t(' · 负责人 {owner_name}', { owner_name: r.owner_name }) : ''}{r.active ? '' : r.layer === 'paper' ? t(' · 已结束') : t(' · 已停用')}</div>
      <h2>{r.name}{r.mine && r.active && r.kind !== 'public' && !data.tags.some((tv) => tv.id === r.id && tv.proposed) && <button className="ghost sm" style={{ marginLeft: 12, verticalAlign: 'middle' }} onClick={() => setAct(renameAct())}>{t('修改名称')}</button>}</h2>
    </div>
  );
  if (!r.seen) return <>{head}<Empty>{tn('该{un}的预算和执行情况仅负责人、财务岗和中心负责人可查看。', { un })}{r.member ? t('本人在成员名单中，可在「支出申请」中从该{un}的预算行提交支出申请。', { un }) : ''}</Empty></>;

  const years = data.years.slice().sort((a, b) => b.year - a.year);
  const cat = new Map(data.cats.map((c) => [c.id, c.name]));
  const kids = data.projects.filter((x) => x.parent_id === r.id).sort((a, c) => Number(c.active) - Number(a.active) || a.code.localeCompare(c.code));
  const has = (pid: string, yr: number) => data.lines.some((l) => l.project_id === pid && l.year === yr) || data.exec.some((l) => l.project_id === pid && l.year === yr);
  const y = years.find((x) => x.year === Number(start)) ?? years.find((x) => x.stage !== 'closed' && (has(r.id, x.year) || kids.some((k) => has(k.id, x.year)))) ?? years.find((x) => x.stage !== 'closed') ?? years[0];
  // 分课题下达（0129）：年度还在「已核定」时，本课题已由财务岗审核下达的，也按执行中显示（预算执行、支出、兑换名义币）
  const topicIssued = !!y && y.stage === 'fixed' && data.budgets.some((b) => b.project_id === (r.layer === 'paper' && r.parent_id ? r.parent_id : r.id) && b.year === y.year && !!b.issued_at);
  const year = y?.year ?? 0, run = y?.stage === 'issued' || y?.stage === 'closed' || topicIssued;
  const execOf = (pid: string) => data.exec.filter((l) => l.project_id === pid && l.year === year);
  const linesOf = (pid: string) => data.lines.filter((l) => l.project_id === pid && l.year === year);
  const best = (l: BudgetLine) => num(l.fixed ?? l.applied ?? l.declared);
  // 一个研究单元这一年的预算、已用、已入账；下达之前只有预算
  const tot = (pid: string) => { const ex = execOf(pid), ls = linesOf(pid);
    return run && ex.length ? { budget: ex.reduce((s, l) => s + num(l.fixed), 0), used: ex.reduce((s, l) => s + num(l.used), 0), actual: ex.reduce((s, l) => s + num(l.actual), 0), n: ex.length }
      : { budget: ls.reduce((s, l) => s + best(l), 0), used: 0, actual: 0, n: ls.length }; };
  const own = tot(r.id), kt = kids.filter((k) => k.active || tot(k.id).n > 0).map((k) => ({ k, tv: tot(k.id) }));
  const all = kt.reduce((s, x) => ({ budget: s.budget + x.tv.budget, used: s.used + x.tv.used, actual: s.actual + x.tv.actual }), { budget: own.budget, used: own.used, actual: own.actual });
  const capOf = (yr: number) => data.caps.find((c) => c.project_id === r.id && c.year === yr);
  const cap = capped(r) ? capOf(year) : undefined;
  const rows = execOf(r.id), draft = linesOf(r.id);
  const stageWord = (l: BudgetLine) => l.fixed != null ? t('核定数') : l.applied != null ? t('申请数') : t('申报数');

  // 调剂：研究单元内各预算行之间挪，全年累计不超过研究单元年度预算的 10% 负责人自己定，超过的交中心负责人批
  // 跨研究单元的调剂（课题负责人在研究单元之间调）在调出、调入两个研究单元和课题的页面上都列出来
  const fam = new Set([r.id, ...kids.map((k) => k.id)]);
  const shifts = data.shifts.filter((s) => s.year === year && (s.project_id === r.id || s.to_project_id === r.id || (!!s.to_project_id && fam.has(s.project_id)))).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const canShift = r.mine && r.kind !== 'public' && y?.stage === 'issued' && rows.length > 1 && !shifts.some((s) => s.status === 'pending');
  const famRows = r.layer === 'paper' ? [] : [r, ...kids.filter((k) => k.active)].flatMap((p) => execOf(p.id).map((l) => ({ p, l })));
  const canMove = r.mine && r.layer !== 'paper' && r.kind !== 'public' && y?.stage === 'issued' && new Set(famRows.map((x) => x.p.id)).size > 1;
  const moveAct = (): Act => ({ title: t('研究单元间预算调剂：{name}', { name: r.name }), submitLabel: t('调剂'),
    hint: t('将 {year} 年度预算从一个研究单元的预算行调至另一个研究单元的预算行，仅限本课题名下。课题连同研究单元的合计不变，不影响上限；调出预算行只能调出尚未使用的部分。提交后直接生效，两行各保留一条版本记录，双方负责人和财务岗将收到通知。同一研究单元内两行之间的调剂在该研究单元页面办理。', { year }),
    fields: [{ name: 'from_line', label: t('调出预算行'), options: famRows.filter(({ l }) => num(l.fixed) - num(l.used) > 0).map(({ p, l }): [string, string] => [l.id, t('{name} · {purpose}，剩余 {0}', { name: p.name, purpose: l.purpose, 0: money(num(l.fixed) - num(l.used)) })]) },
      { name: 'to_line', label: t('调入预算行（须属于另一个研究单元）'), options: famRows.map(({ p, l }): [string, string] => [l.id, t('{name} · {purpose}，核定 {0}', { name: p.name, purpose: l.purpose, 0: money(l.fixed) })]) },
      { name: 'amount', label: t('金额（元）'), type: 'number' }, { name: 'note', label: t('原因') }],
    run: (v) => rpc('move_budget', { from_line: v.from_line, to_line: v.to_line, amount: v.amount, note: v.note }) });
  const shiftAct = (): Act => { const total = rows.reduce((s, l) => s + num(l.fixed), 0);
    const done = shifts.filter((s) => s.status === 'applied' && !s.decided_by_name && !s.to_project_id).reduce((tv, s) => tv + num(s.amount), 0);
    return { title: t('预算调剂：{name}', { name: r.name }), submitLabel: t('调剂'),
      hint: t('在本{un} {year} 年度的预算行之间调剂，核定数合计不变。调出预算行只能调出尚未使用的部分。本年度已自行调剂 {0}，累计不超过年度预算的 10%（{1}）直接生效；超过的报中心负责人审批，审批前不生效。', { un, year, 0: money(done), 1: money(total * 0.1) }),
      fields: [{ name: 'from_line', label: t('调出预算行'), options: rows.filter((l) => num(l.fixed) - num(l.used) > 0).map((l): [string, string] => [l.id, t('{purpose}，剩余 {0}', { purpose: l.purpose, 0: money(num(l.fixed) - num(l.used)) })]) },
        { name: 'to_line', label: t('调入预算行'), options: rows.map((l): [string, string] => [l.id, t('{purpose}，核定 {0}', { purpose: l.purpose, 0: money(l.fixed) })]) },
        { name: 'amount', label: t('金额（元）'), type: 'number' }, { name: 'note', label: t('原因') }],
      run: (v) => rpc('shift_budget', { from_line: v.from_line, to_line: v.to_line, amount: v.amount, note: v.note }) }; };

  // 成员
  const caps = years.map((yy) => ({ y: yy, c: capOf(yy.year) })).filter(({ y: yy, c }) => c || yy.stage !== 'closed');
  const capreqs = data.capreqs.filter((x) => x.project_id === r.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const assets = data.assets.filter((a) => a.project_id === r.id).sort((a, b) => b.received_on.localeCompare(a.received_on));
  const allocs = data.pallocs.filter((a) => a.project_id === r.id).sort((a, b) => Number(b.current) - Number(a.current) || b.from_date.localeCompare(a.from_date));
  const nav: [string, string][] = [['budget', t('预算')], ['spend', t('支出与报销')], ...(kids.length ? [['papers', t('研究单元')] as [string, string]] : []), ...(r.kind === 'project' && r.layer !== 'paper' ? [['coins', t('兑给研究单元的币')] as [string, string]] : []), ...(r.kind !== 'public' ? [['shift', t('调剂')], ['members', t('成员')], ...(capped(r) ? [['cap', t('上限')] as [string, string]] : []), ['assets', t('设备')], ['api', t('接口额度')], ['resreq', t('资源申领')]] as [string, string][] : [])];
  const jump = (k: string) => document.getElementById(`sec-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // 流程：申报 → 核定下达 → 支出申请 → 学校入账 → 年度决算
  const stepNo = !y ? 1 : y.stage === 'closed' ? 7 : run ? (all.actual > 0 ? 5 : 3) : y.stage === 'declare' ? 1 : 2;
  const pendingAmt = Math.max(all.used - all.actual, 0);
  // 本课题连同研究单元（或本研究单元）的支出申请：从申请到学校入账
  const mineReqs = data.reqs.filter((q) => q.project_id != null && fam.has(q.project_id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const rq = (st: Req['status']) => mineReqs.filter((q) => q.status === st);
  const rsum = (list: Req[]) => list.reduce((tv, q) => tv + num(q.status === 'posted' ? q.posted_amount ?? q.amount : q.amount), 0);
  const openReqs = mineReqs.filter((q) => ['pending', 'committed', 'at_school', 'returned'].includes(q.status));
  const resReqs = data.resreqs.filter((q) => q.project_id != null && fam.has(q.project_id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const isUnit = r.layer === 'paper';
  // 课题预算兑换名义币（0164、0180）：「算力与模型接口」科目由课题负责人按季度兑成研究单元的名义币，当季作废，兑满即止
  const coinCats = new Set(data.cats.filter((c) => c.coin).map((c) => c.id));
  const cq = data.cqs.find((q) => q.current);
  const cqLeft = cq ? num(cq.total) - num(cq.exchanged) : 0;
  const coinUnits = kids.filter((k) => k.active && !data.tags.some((tv) => tv.id === k.id && tv.proposed));
  const myX = data.cxs.filter((x) => x.topic_id === r.id || x.unit_id === r.id).sort((a, b) => b.at.localeCompare(a.at));
  const canX = (l: LineExec) => !isUnit && r.mine && run && !!y && y.stage !== 'closed' && (!cq || y.year === qFY(cq.q_start)) && coinCats.has(l.category_id) && num(l.fixed) - num(l.used) > 0 && coinUnits.length > 0;
  const xAct = (l: LineExec): Act => ({ title: t('兑换名义币：{purpose}', { purpose: l.purpose }), submitLabel: t('兑换'),
    hint: !cq ? t('本季度的兑换总额和比例尚未公布，请等财务岗公布。')
      : t('本季度是 {0}，兑的是 {1} 年度预算。1 元预算兑 {2} 名义币，全中心还可兑 {3}，兑满即止。这一行还可兑 {4}。兑得的名义币记入所选研究单元的账上，由研究单元负责人换 API 额度或 GPU 卡时；只能单向兑换，不能兑回预算。', { 0: qLabel(cq.q_start), 1: qFY(cq.q_start), 2: num(cq.rate), 3: money(cqLeft), 4: money(num(l.fixed) - num(l.used)) }),
    fields: [{ name: 'unit_id', label: t('记入研究单元'), options: coinUnits.map((k): [string, string] => [k.id, `${k.code} ${k.name}`]) }, { name: 'amount', label: t('兑掉的预算（元）'), type: 'number' }],
    run: (v) => rpc('exchange_budget', { line_id: l.id, unit_id: v.unit_id, amount: v.amount }) });
  return (
    <div className="wb obj">
      <ObjHead crumb={<><a href="#/research">{t('研究目录')}</a>{isUnit && r.parent_id && <> › {data.projects.some((x) => x.id === r.parent_id && x.seen) ? <a href={`#/project/${r.parent_id}`}>{r.parent_name}</a> : r.parent_name}</>} › {r.name}</>}
        eyebrow={`${un} · ${r.code}${r.owner_name ? t(' · 负责人 {owner_name}', { owner_name: r.owner_name }) : ''}${y ? t(' · {year} 年度', { year }) : ''}`} title={r.name} badge={<>{data.tags.some((tv) => tv.id === r.id && tv.proposed) && <Badge tone="warn">{t('待立项')}</Badge>}{data.tags.some((tv) => tv.id === r.id && tv.morningstar) && <> <Badge>{t('晨星')}</Badge></>}{r.active === false && r.layer !== 'paper' && <> <Badge>{t('已停用')}</Badge></>}{(() => { const st = data.ustatus.find((x) => x.project_id === r.id)?.status; return st === 'stalled' ? <> <Badge tone="warn">{t('停滞')}</Badge></> : st === 'terminate' ? <> <Badge tone="bad">{t('应予终止')}</Badge></> : null; })()}</>}
        label={run ? t('可用') : t('{0} 年度预算', { 0: year || '' }).trim()} value={!y ? t('未启动') : run ? all.budget - all.used : own.n || kt.length ? all.budget : t('未填报')} neg={run && all.budget - all.used < 0}
        chart={run && all.budget > 0 ? <Track cap={t('执行 · 已入账、已承诺、可用')} segs={execSegs(all.budget, all.actual, pendingAmt, t('核定数')).map((g) => ({ ...g, cls: `${g.cls} big` }))} />
          : !isUnit && kt.length > 0 && all.budget > 0 ? <Track cap={t('预算构成 · 各研究单元与课题自身')} segs={[...kt.map(({ k, tv }, i) => ({ cls: `u${i % 3} big`, value: tv.budget, text: k.name, tip: t('研究单元「{name}」预算 {0}，占 {1}', { name: k.name, 0: money(tv.budget), 1: pct(tv.budget, all.budget) }) })), { cls: 'sy0 big', value: own.budget, text: t('课题自身'), tip: t('课题自身的预算行 {0}', { 0: money(own.budget) }) }]} />
          : <Empty>{y ? t('预算下达后显示执行情况。') : t('暂无已启动的年度预算。')}</Empty>}
        facts={[[t('{0} 年度预算', { 0: year || '' }).trim(), own.n || kt.length ? money(all.budget) : t('未填报')], [t('已入账'), run ? money(all.actual) : '—'], [t('已承诺'), run ? money(pendingAmt) : '—'],
          ...(cap ? [[t('年度上限'), money(cap.amount)] as [string, string], [t('上限内剩余可排'), money(num(cap.amount) - num(cap.used))] as [string, string]] : []),
          ...(!isUnit && kids.length ? [[t('研究单元'), t('{length} 个', { length: kids.length })] as [string, string]] : [])]} />
      <ProjectStaffActs me={me} r={r} onChange={reload} />
      {y && <Stages path={t('立项或延续申请 › 评定下达 › 支出申请 › 提交报销 › 学校入账 › 年度决算')} at={stepNo} items={[
        { nm: t('立项或延续申请'), ds: t('每年申请档次并提交明细'), v: own.n || kt.length ? t('{0} 行', { 0: own.n + kt.reduce((tv, x) => tv + x.tv.n, 0) }) : t('未填报'), f: run ? t('已申请') : STAGE_TEXT[y.stage] },
        { nm: t('评定下达'), ds: t('联席会议评定后下达到经费卡'), v: run ? money(all.budget) : '—', f: run ? t('核定数') : t('尚未下达') },
        { nm: t('支出申请'), ds: t('从预算行提交，批准后占用预算'), v: run ? t('{0} 笔', { 0: rq('pending').length + rq('committed').length }) : '—', f: run ? t('待确认 {length} 笔 · 已承诺 {0}', { length: rq('pending').length, 0: money(pendingAmt) }) : t('下达后方可申请') },
        { nm: t('提交报销'), ds: t('财务岗将报销材料交学校'), v: run ? t('{length} 笔审核中', { length: rq('at_school').length }) : '—', f: run ? t('{length} 笔待提交{0}', { length: rq('committed').length, 0: rq('returned').length ? t(' · {length} 笔退回', { length: rq('returned').length }) : '' }) : '' },
        { nm: t('学校入账'), ds: t('以学校明细账的入账为准'), v: run ? money(all.actual) : '—', f: run ? t('{length} 笔 · 执行率 {0}', { length: rq('posted').length, 0: pct(all.actual, all.budget) }) : '' },
        { nm: t('年度决算'), ds: t('年末未使用的不结转'), v: y.stage === 'closed' ? t('已决算') : t('未决算'), f: run ? t('未使用 {0}', { 0: money(all.budget - all.used) }) : '' },
      ]} />}
      {years.length > 1 && <div className="tabs" style={{ marginBottom: 12 }}>{years.map((n) => <a key={n.year} className="btn sm" aria-current={n.year === year ? 'page' : undefined} href={`#/project/${r.id}/${n.year}`}>{n.year}</a>)}</div>}
      <div className="tabs" style={{ marginBottom: 16 }}>{nav.map(([k, label]) => <button key={k} className="ghost sm" onClick={() => jump(k)}>{label}</button>)}</div>
      <section className="card" id="sec-budget">
        <h3>{t('预算')} <span className="h3sub">{y ? t('{year} 年度 · {0}', { year, 0: STAGE_TEXT[y.stage] }) : ''}</span></h3>
        {!y ? <Empty>{t('暂无已启动的年度预算。')}</Empty> : run && rows.length > 0 ? (
          <div className="scroll"><table>
            <thead><tr><th>{t('预算行')}</th><th className="r">{t('核定数')}</th><th style={{ minWidth: 180 }}>{t('执行')}</th><th className="r">{t('已用（含在途）')}</th><th className="r">{t('已入账')}</th><th className="r">{t('剩余')}</th></tr></thead>
            <tbody>{rows.map((l) => { const left = num(l.fixed) - num(l.used); return (
              <tr key={l.id}><td className="wrap">{l.purpose}<div className="sub2">{cat.get(l.category_id) ?? '—'}{coinCats.has(l.category_id) && t(' · 兑换名义币')}</div>{canX(l) && <button className="sm ghost" disabled={!cq || cqLeft <= 0} title={!cq ? t('本季度尚未公布') : cqLeft <= 0 ? t('本季度全中心已兑满') : undefined} onClick={() => setAct(xAct(l))}>{t('兑换名义币')}</button>}</td>
                <td className="r">{money(l.fixed)}</td><td>{num(l.fixed) > 0 && <Track segs={execSegs(num(l.fixed), num(l.actual), Math.max(num(l.used) - num(l.actual), 0), t('核定数'))} scale={Math.max(...rows.map((x) => num(x.fixed)))} />}</td><td className="r">{money(l.used)}{num(l.pending) > 0 && <div className="sub2">{t('另有待确认')} {money(l.pending)}</div>}</td>
                <td className="r">{money(l.actual)}</td><td className={`r ${left < 0 ? 'neg' : ''}`}>{money(left)}</td></tr>); })}</tbody>
            <tfoot><tr><th scope="row">{t('合计')}</th><td className="r">{money(own.budget)}</td><td /><td className="r">{money(own.used)}</td><td className="r">{money(own.actual)}</td><td className="r">{money(own.budget - own.used)}</td></tr></tfoot>
          </table></div>
        ) : draft.length > 0 ? (
          <div className="scroll"><table>
            <thead><tr><th>{t('预算行')}</th><th className="r">{t('金额')}</th><th>{t('统计口径')}</th></tr></thead>
            <tbody>{draft.map((l) => <tr key={l.id}><td className="wrap">{l.purpose}<div className="sub2">{cat.get(l.category_id) ?? '—'}</div></td><td className="r">{money(best(l))}</td><td>{stageWord(l)}</td></tr>)}</tbody>
            <tfoot><tr><th scope="row">{t('合计')}</th><td className="r">{money(own.budget)}</td><td /></tr></tfoot>
          </table></div>
        ) : <Empty>{year} {tn('年度本{un}自身暂无预算行。', { un })}{r.mine && y.stage === 'declare' ? (r.layer === 'paper' ? t('研究单元使用所属课题的预算，由课题负责人在预算编制页面填报。') : t('请到预算编制页面填报。')) : ''}</Empty>}
        {myX.length > 0 && <p className="hint">{t('本课题已把 {0} 预算兑成名义币，见下方「兑给研究单元的币」。', { 0: money(myX.reduce((tv, x) => tv + num(x.amount), 0)) })}</p>}
        <div className="actions" style={{ justifyContent: 'flex-start' }}>
          {/* 财务岗、中心负责人进「财务 › 年度预算」的申档一步并定位到本课题；成员、课题负责人照旧进预算编制、年度决算 */}
          {y && <a className="btn ghost sm" href={staff ? yearHref(year, '02', `p=${r.id}`) : `#/budget/${year}`}>{staff ? t('在年度预算中查看') : r.mine && r.layer !== 'paper' && y.stage === 'declare' ? t('前往预算编制填报') : t('在预算编制中查看')}</a>}
          {y && run && rows.length > 0 && <a className="btn ghost sm" href={staff ? yearHref(year, '05') : `#/review/${year}`}>{t('查看分期执行和复盘')}</a>}
        </div>
      </section>

      <section className="card" id="sec-spend">
        <h3>{t('支出与报销')} <span className="h3sub">{tn('本{un}{0}的支出申请，从申请到学校入账', { un, 0: kids.length ? t('连同研究单元') : '' })}</span></h3>
        <div className="tiles">
          <Tile k={t('待确认、核对')} v={t('{length} 笔', { length: rq('pending').length })} f={money(rsum(rq('pending')))} tone={rq('pending').length ? 'warn' : ''} />
          <Tile k={t('待提交学校')} v={t('{length} 笔', { length: rq('committed').length })} f={t('已批准 {0}', { 0: money(rsum(rq('committed'))) })} />
          <Tile k={t('学校审核中')} v={t('{length} 笔', { length: rq('at_school').length })} f={rq('returned').length ? t('另有 {length} 笔被退回', { length: rq('returned').length }) : money(rsum(rq('at_school')))} tone={rq('returned').length ? 'bad' : ''} />
          <Tile k={t('已入账')} v={t('{length} 笔', { length: rq('posted').length })} f={money(rsum(rq('posted')))} />
        </div>
        {openReqs.length === 0 ? <Empty>{t('暂无在途的支出申请。')}</Empty>
          : <RequestTable me={me} rows={openReqs} onChange={reload} />}
        {rq('posted').length > 0 && <p className="hint"><button className="sm ghost" onClick={() => setShowPosted(!showPosted)}>{showPosted ? t('收起已入账的') : t('显示已入账的 {length} 笔', { length: rq('posted').length })}</button></p>}
        {showPosted && <RequestTable me={me} rows={rq('posted')} onChange={reload} />}
        <div className="actions" style={{ justifyContent: 'flex-start' }}><a className="btn ghost sm" href="#/requests/new">{t('提交支出申请')}</a><a className="btn ghost sm" href="#/requests">{t('全部支出申请')}</a></div>
      </section>

      {kids.length > 0 && (() => {
        // 执行按研究单元分列（0302）：每个研究单元一行，外加课题自身一行（不指定研究单元的支出）。取 topic_unit_exec，与上面的预算执行同一口径：
        // 支出申请加兑成名义币的预算（兑换即算已入账，记在兑给的研究单元名下），所以合计等于本课题的已用、已入账。只列合计，逐笔在「支出与报销」
        const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
        const ue = data.ue.filter((x) => x.topic_id === r.id && x.year === year);
        type Cell = { n: number; used: number; actual: number; committed: number; coin: number };
        const zero: Cell = { n: 0, used: 0, actual: 0, committed: 0, coin: 0 };
        const cell = (x?: TopicUnitExec): Cell => x ? { n: x.n, used: num(x.used), actual: num(x.actual), committed: num(x.committed), coin: num(x.coin) } : zero;
        const of = (uid: string | null) => cell(ue.find((e) => e.unit_id === uid));
        const sum = ue.reduce((tv, x) => { const c = cell(x); return { n: tv.n + c.n, used: tv.used + c.used, actual: tv.actual + c.actual, committed: tv.committed + c.committed, coin: tv.coin + c.coin }; }, zero);
        // 旁人看不到已结束的研究单元本身，但它用过的钱仍在合计里：按视图带出的编号、名称补一行
        const unseen = ue.filter((x) => x.unit_id && !kids.some((k) => k.id === x.unit_id));
        const cells = (tv: Cell) => <>
          <td className="r">{run ? tv.n : '—'}</td>
          <td>{run && sum.used > 0 && tv.used > 0 ? <Track segs={execSegs(sum.used, tv.actual, tv.committed, t('课题已用'))} scale={sum.used} /> : null}</td>
          <td className="r">{run ? money(tv.committed) : '—'}</td>
          <td className="r">{run ? money(tv.actual) : '—'}{run && tv.coin > 0 && <div className="sub2">{t('其中兑成名义币 {0}', { 0: money(tv.coin) })}</div>}</td>
          <td className="r">{run ? money(tv.used) : '—'}</td>
          <td className="r">{run && sum.used > 0 ? pct(tv.used, sum.used) : '—'}</td></>;
        return (
        <section className="card" id="sec-papers">
          <h3>{t('研究单元')} <span className="h3sub">{kids.length} {tn('个 · {year} 年度执行按研究单元分列', { year })}</span></h3>
          <p className="hint">{t('研究单元不单独编预算，钱都从本课题的预算行出。支出申请写明哪个研究单元在用的，记在那个研究单元一行，由研究单元负责人确认；没写的是课题自身的开销，由课题负责人确认。兑成名义币的预算算已入账，记在兑给的研究单元一行。合计就是本课题的执行数（已承诺含待确认）。这里只列合计，逐笔在「支出与报销」。')}{run ? '' : t('预算下达后开始有执行数。')}</p>
          <div className="scroll"><table>
            <thead><tr><th>{t('研究单元')}</th><th>{t('负责人')}</th><th className="r">{t('成员')}</th><th className="r">{t('支出申请')}</th><th style={{ minWidth: 180 }}>{t('执行')}</th><th className="r">{t('已承诺')}</th><th className="r">{t('已入账')}</th><th className="r">{t('合计')}</th><th className="r">{t('占课题已用')}</th></tr></thead>
            <tbody>
              {kids.map((k) => (
                <tr key={k.id} style={k.active ? undefined : { opacity: .55 }}><td><a href={unitHref(k.id)}>{k.name}</a><span className="sub2">{k.code}{k.active ? '' : t(' · 已结束')}</span>{waiting.has(k.id) && (() => { const ua = data.uapps.find((x) => x.id === k.id); const [lb, tn] = ua ? unitStage(ua) : [t('待立项'), 'warn'] as const; return <> <Badge tone={tn}><a href={`#/apply/${k.id}`}>{lb}</a></Badge></>; })()}</td>
                  <td>{k.owner_name ?? '—'}</td><td className="r">{k.members}</td>{cells(of(k.id))}</tr>))}
              {unseen.map((x) => <tr key={x.unit_id!} style={{ opacity: .55 }}><td>{x.unit_name}<span className="sub2">{x.unit_code}{t(' · 已结束')}</span></td><td>—</td><td className="r">—</td>{cells(cell(x))}</tr>)}
              <tr><td>{t('课题自身')}<span className="sub2">{t('未指定研究单元')}</span></td><td>{r.owner_name ?? '—'}</td><td className="r">{r.members}</td>{cells(of(null))}</tr>
            </tbody>
            <tfoot><tr><th scope="row">{t('合计')}</th><td /><td /><td className="r">{run ? sum.n : '—'}</td><td /><td className="r">{run ? money(sum.committed) : '—'}</td><td className="r">{run ? money(sum.actual) : '—'}</td><td className="r">{run ? money(sum.used) : '—'}</td><td /></tr>
              {cap && <tr><th scope="row">{t('距上限')}</th><td /><td /><td /><td /><td /><td /><td className={`r ${num(cap.amount) - num(cap.used) <= 0 ? 'neg' : ''}`}>{money(num(cap.amount) - num(cap.used))}</td><td /></tr>}</tfoot>
          </table></div>
        </section>); })()}

      {r.kind === 'project' && !isUnit && (() => {
        // 兑给各研究单元的币（budget_coin_exchange）：按季度、研究单元合计。兑换由课题负责人在「预算」一节的「算力与模型接口」预算行上办，规则不变
        const g = new Map<string, { q: string; unit: string; n: number; amount: number; coins: number }>();
        for (const x of myX) {
          const k = `${x.q_start}|${x.unit_id}`, o = g.get(k) ?? { q: x.q_start, unit: `${x.unit_code} ${x.unit_name}`, n: 0, amount: 0, coins: 0 };
          g.set(k, { ...o, n: o.n + 1, amount: o.amount + num(x.amount), coins: o.coins + num(x.coins) });
        }
        const groups = [...g.values()].sort((a, b) => b.q.localeCompare(a.q) || a.unit.localeCompare(b.unit));
        const tot = groups.reduce((tv, x) => ({ amount: tv.amount + x.amount, coins: tv.coins + x.coins }), { amount: 0, coins: 0 });
        return (
        <section className="card" id="sec-coins">
          <h3>{t('兑给研究单元的币')} <span className="h3sub">{t('课题的元兑成研究单元的名义币')}</span></h3>
          <p className="hint">{t('「算力与模型接口」科目的预算不走支出申请，由课题负责人按季度兑成名义币，记入指定研究单元的账上，研究单元用来换 API 额度或 GPU 卡时。全中心每季度的兑换总额兑满即止，只能单向兑换。兑掉的预算算作该预算行已入账。')}</p>
          {groups.length === 0 ? <Empty>{t('本课题还没有兑过名义币。')}</Empty> : <>
            <div className="scroll"><table>
              <thead><tr><th>{t('季度')}</th><th>{t('研究单元')}</th><th className="r">{t('兑了多少元')}</th><th className="r">{t('兑成名义币')}</th><th className="r">{t('笔数')}</th></tr></thead>
              <tbody>{groups.map((x) => <tr key={`${x.q}|${x.unit}`}><td>{qLabel(x.q)}</td><td>{x.unit}</td><td className="r">{money(x.amount)}</td><td className="r">{x.coins.toLocaleString(LOCALE)}</td><td className="r">{x.n}</td></tr>)}</tbody>
              <tfoot><tr><th scope="row">{t('合计')}</th><td /><td className="r">{money(tot.amount)}</td><td className="r">{tot.coins.toLocaleString(LOCALE)}</td><td className="r">{myX.length}</td></tr></tfoot>
            </table></div>
            <details><summary className="sub2">{t('逐笔兑换记录')}</summary><div className="scroll"><table>
              <thead><tr><th>{t('兑换日期')}</th><th>{t('预算行')}</th><th>{t('记入研究单元')}</th><th className="r">{t('兑掉的预算')}</th><th className="r">{t('名义币')}</th><th>{t('经办')}</th></tr></thead>
              <tbody>{myX.map((x) => <tr key={x.id}><td>{day(x.at)}</td><td>{x.line_purpose}</td><td>{x.unit_code} {x.unit_name}</td><td className="r">{money(x.amount)}</td><td className="r">{num(x.coins)}</td><td>{x.by_name ?? '—'}</td></tr>)}</tbody>
            </table></div></details>
          </>}
        </section>); })()}

      {r.kind !== 'public' && <>
        <section className="card" id="sec-shift">
          <h3>{t('调剂')} <span className="h3sub">{year} {t('年度')}</span></h3>
          <p className="hint">{tn('预算下达后，负责人可在本{un}的预算行之间调剂，核定数合计不变。全年累计不超过年度预算 10% 的直接生效，超过的报中心负责人审批。研究单元之间的调剂由课题负责人在课题页面办理，直接生效，同时列示于此。', { un })}</p>
          {shifts.length === 0 ? <Empty>{year} {t('年度暂无调剂记录。')}</Empty> : (
            <div className="scroll"><table><thead><tr><th>{t('日期')}</th><th>{t('调出')}</th><th>{t('调入')}</th><th className="r">{t('金额')}</th><th>{t('原因')}</th><th>{t('状态')}</th></tr></thead>
              <tbody>{shifts.map((s) => <tr key={s.id}><td>{day(s.created_at)}<span className="sub2">{s.requester_name ?? ''}</span></td><td className="wrap">{s.to_project_id ? `${s.project_name} · ` : ''}{s.from_purpose}</td><td className="wrap">{s.to_project_id ? `${s.to_project_name} · ` : ''}{s.to_purpose}</td><td className="r">{money(s.amount)}</td>
                <td className="wrap">{s.note}{s.decide_note && <div className="sub2">{t('批示：')}{s.decide_note}</div>}</td>
                <td>{s.status === 'pending' ? <Badge tone="warn">{t('待中心负责人审批')}</Badge> : s.status === 'rejected' ? <Badge tone="bad">{t('未同意')}</Badge> : <Badge tone="ok">{s.decided_by_name ? t('{decided_by_name} 已同意', { decided_by_name: s.decided_by_name }) : t('已生效')}</Badge>}</td></tr>)}</tbody></table></div>)}
          <div className="actions" style={{ justifyContent: 'flex-start' }}>
            {canShift ? <button className="sm" onClick={() => setAct(shiftAct())}>{t('在预算行之间调剂')}</button>
              : r.mine && <span className="sub2">{y?.stage !== 'issued' ? t('预算下达后、决算前方可调剂。') : rows.length < 2 ? t('仅有一行预算，无可调剂的预算行。') : t('有一笔调剂待中心负责人审批，审批完成后方可提交下一笔。')}</span>}
          </div>
        </section>

        {!isUnit && r.kind === 'project' && <TopicHours topic={r} />}

        <ProjectMembers r={r} me={me} all={data.members} persons={data.persons} shares={data.shares} setAct={setAct} />

        {capped(r) && (
          <section className="card" id="sec-cap">
            <h3>{t('上限')}</h3>
            <p className="hint">{t('上限由中心负责人按档设定，约束本课题连同下属研究单元的年度预算合计。上限不足时由负责人填写申请理由申请提高，中心负责人审批。')}</p>
            {caps.length === 0 ? <Empty>{t('暂无年度。')}</Empty> : (
              <div className="scroll"><table>
                <thead><tr><th>{t('年度')}</th><th className="r">{t('上限')}</th><th className="r">{t('已编入预算')}</th><th className="r">{t('剩余可排')}</th><th /></tr></thead>
                <tbody>{caps.map(({ y: yy, c }) => (
                  <tr key={yy.year}><td>{yy.year}<span className="sub2">{STAGE_TEXT[yy.stage]}</span></td>
                    <td className="r">{c ? money(c.amount) : <span className="sub2">{t('未设定')}</span>}</td><td className="r">{c ? money(c.used) : '—'}</td>
                    <td className={`r ${c && num(c.amount) - num(c.used) <= 0 ? 'neg' : ''}`}>{c ? money(num(c.amount) - num(c.used)) : '—'}</td>
                    <td className="r"><div className="acts">
                      {director && yy.stage !== 'closed' && <button className="ghost sm" onClick={() => setAct(capAct(r, yy.year, c))}>{c ? t('修改上限') : t('设定上限')}</button>}
                      {r.mine && !director && c && yy.stage !== 'closed' && !capreqs.some((x) => x.year === yy.year && x.status === 'pending') && <button className="ghost sm" onClick={() => setAct(askAct(r, yy.year, c))}>{t('申请提高')}</button>}</div></td></tr>
                ))}</tbody>
              </table></div>
            )}
            {capreqs.length > 0 && <CapReqTable rows={capreqs} director={director} setAct={setAct} />}
          </section>
        )}

        <ProjectAssets r={r} rows={assets} units={kids.filter((k) => k.active && !data.tags.some((tv) => tv.id === k.id && tv.proposed))} setAct={setAct} />
        <ProjectAllocs r={r} rows={allocs} setAct={setAct} />
      </>}
      {r.kind !== 'public' && <ResReqList rows={resReqs} sub={tn('本{un}{0}的申领记录', { un, 0: kids.length ? t('连同研究单元') : '' })} />}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// ---------- 课题页和研究单元主页共用的几节 ----------
// 成员名单：负责人和副手可加人、移人；研究单元另列池子份额
export function ProjectMembers({ r, me, all, persons, shares, setAct }: { r: Project; me: Me; all: ProjectMember[]; persons: PersonPick[]; shares: UnitShare[]; setAct: (a: Act) => void }) {
  const un = typeText(r), isUnit = r.layer === 'paper';
  const members = all.filter((m) => m.project_id === r.id && !m.left_on).sort((a, b) => a.joined_on.localeCompare(b.joined_on));
  const gone = all.filter((m) => m.project_id === r.id && m.left_on);
  const inList = new Set(members.map((m) => m.person_id));
  const addAct: Act = { title: t('新增成员：{name}', { name: r.name }), submitLabel: t('加入名单'),
    hint: t('从人员档案里选，还没登录过正则的在岗人员也可以加（标「未登录」），本人登录后即在名单里。加入名单的人员即可从本{un}的预算行提交支出申请、申领本{un}的接口额度，无需本人确认。', { un }),
    fields: [{ name: 'person_id', label: t('成员'), options: persons.filter((u) => !inList.has(u.id)).map((u): [string, string] => [u.id, personLabel(u)]) }],
    run: (v) => rpc('add_project_member', { project_id: r.id, person_id: v.person_id }) };
  const removeAct = (m: ProjectMember): Act => ({ title: t('移出名单：{user_name}', { user_name: m.user_name }), submitLabel: t('移出'), danger: true,
    hint: t('移出后 {user_name} 不能再从「{name}」提交支出申请和申领接口额度；已提交的申请照常办理。{0}', { user_name: m.user_name, name: r.name, 0: m.holding > 0 ? t('{user_name} 名下尚有 {holding} 条本{un}的接口额度，须先在下方收回。', { user_name: m.user_name, holding: m.holding, un }) : '' }),
    fields: [], run: () => rpc('remove_project_member', { project_id: r.id, person_id: m.person_id }) });
  return (
  <section className="card" id="sec-members">
    <h3>{isUnit ? t('成员') : t('直属成员')} <span className="h3sub">{members.length} {t('人')}</span></h3>
    {!isUnit && <p className="hint">{t('此处维护课题直属名单；双选页和课题列表的总人数另包含下属有效研究单元成员，并按人员档案去重。研究单元成员不会因此自动进入本课题的直属名单。')}</p>}
    <p className="hint">{tn('仅名单内人员可从本{un}的预算行提交支出申请、申领本{un}的接口额度。负责人可直接新增和移出成员，无需本人确认；负责人和副手默认在名单内。', { un })}</p>
    {members.length === 0 ? <Empty>{t('名单暂无成员。')}{r.can_roster ? t('请先将参与本{un}的人员加入名单，加入后方可提交支出申请。', { un }) : ''}</Empty> : (
      <div className="scroll"><table>
        <thead><tr><th>{t('成员')}</th><th>{t('加入日期')}</th><th>{t('加入人')}</th>{isUnit && <><th className="r">{t('池子份额')}</th><th className="r">{t('占比')}</th></>}<th className="r">{t('名下接口额度')}</th><th /></tr></thead>
        <tbody>{members.map((m) => (
          <tr key={m.id}><td>{m.user_name}{m.user_id === me.id && <span className="sub2">{t('本人')}</span>}{!m.linked && <span className="sub2">{t('未登录')}</span>}<span className="sub2">{[m.user_id === r.owner_id ? t('负责人') : '', m.rank_label ?? ''].filter(Boolean).join(' · ')}</span><Scholar url={m.scholar_url} /></td><td>{day(m.joined_on)}</td><td>{m.added_by_name ?? '—'}</td>
            {isUnit && (() => { const sh = shares.find((x) => x.project_id === r.id && x.user_id === m.user_id); return <><td className="r">{sh ? num(sh.coins).toLocaleString(LOCALE) : '—'}</td><td className="r">{sh?.share ? `${Math.round(num(sh.share) * 100)}%` : '—'}</td></>; })()}
            <td className="r">{m.holding > 0 ? t('{holding} 条', { holding: m.holding }) : '—'}</td>
            <td className="r">{r.can_roster && <button className="ghost sm danger" onClick={() => setAct(removeAct(m))}>{t('移出')}</button>}</td></tr>
        ))}</tbody>
      </table></div>
    )}
    {gone.length > 0 && <p className="sub2">{t('已移出：')}{gone.map((m) => t('{user_name}（{0}）', { user_name: m.user_name, 0: day(m.left_on) })).join(t('、'))}</p>}
    {r.can_roster && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct(addAct)}>{t('新增成员')}</button></div>}
  </section>
  );
}

// 出资购置的设备：用课题的元买，记在课题的资产上，注明哪个研究单元在用（0302），不进研究单元的池子。
// 课题页列本课题的全部设备，课题负责人、财务岗可改在用的研究单元；研究单元主页（inUnit）列课题出资、在本单元用的设备
export function ProjectAssets({ r, rows: assets, hideEmpty, inUnit, units = [], setAct }: { r: Project; rows: ProjectAsset[]; hideEmpty?: boolean; inUnit?: boolean; units?: Project[]; setAct?: (a: Act) => void }) {
  const un = typeText(r);
  if (hideEmpty && assets.length === 0) return null;
  const unitAct = (a: ProjectAsset): Act => ({ title: t('在用的研究单元：{resource_name}', { resource_name: a.resource_name }), submitLabel: t('保存'),
    hint: t('设备记在课题的资产上，这里注明哪个研究单元在用；只能选本课题下的研究单元，空着即课题自身在用。在用研究单元名单里的人申领时优先。'),
    fields: [{ name: 'unit', label: t('在用的研究单元'), required: false, value: a.unit_id ?? '', options: units.map((k): [string, string] => [k.id, `${k.code} ${k.name}`]) }],
    run: (v) => rpc('set_asset_unit', { stock: a.id, unit: v.unit || null }) });
  return (
  <section className="card" id="sec-assets">
    <h3>{t('设备')} <span className="h3sub">{inUnit ? t('课题出资、在本研究单元用') : tn('本{un}出资购置', { un })}</span></h3>
    <p className="hint">{inUnit ? t('设备用课题的钱买，记在课题的资产上，由课题负责人或财务岗注明在本研究单元用；不进研究单元的池子。验收入库后为中心公共设备，本研究单元名单里的人申领时优先。')
      : tn('设备用{un}的钱买，记在{un}的资产上，并注明哪个研究单元在用（课题负责人、财务岗可改）；不进研究单元的池子。验收入库后为中心公共设备，记入公共设备台账，使用人按身份申领；在用研究单元名单里的人申领时优先，没注明研究单元的，{un}名单里的人优先。', { un })}</p>
    {assets.length === 0 ? <Empty>{inUnit ? t('课题还没有注明在本研究单元用的设备。') : tn('本{un}暂无出资购置的设备。', { un })}</Empty> : (
      <div className="scroll"><table>
        <thead><tr><th>{t('验收日')}</th><th>{t('设备')}</th><th className="r">{t('数量')}</th><th className="r">{t('单价')}</th><th>{t('预算行')}</th><th>{inUnit ? t('出资课题') : t('在用的研究单元')}</th><th>{t('当前使用人')}</th></tr></thead>
        <tbody>{assets.map((a) => (
          <tr key={a.id}><td>{day(a.received_on)}</td><td>{a.resource_name}</td><td className="r">{q(a.qty, a.unit)}</td><td className="r">{a.unit_price != null ? money(a.unit_price) : '—'}</td>
            <td className="wrap">{a.line_purpose ?? '—'}</td>
            <td className="wrap">{inUnit ? (r.parent_id ? <a href={`#/project/${r.parent_id}`}>{r.parent_name}</a> : '—')
              : <>{a.unit_id ? <a href={unitHref(a.unit_id)}>{a.unit_code} {a.unit_name}</a> : <span className="sub2" style={{ marginLeft: 0 }}>{t('课题自身')}</span>}
                {a.can_set_unit && setAct && r.active && <button className="ghost sm" style={{ marginLeft: 8 }} onClick={() => setAct(unitAct(a))}>{t('修改')}</button>}</>}</td>
            <td className="wrap">{a.holders ?? t('在库')}</td></tr>
        ))}</tbody>
      </table></div>
    )}
  </section>
  );
}

// 发给名单内成员的接口额度，负责人可收回
export function ProjectAllocs({ r, rows: allocs, setAct, hideEmpty }: { r: Project; rows: ProjectAllocation[]; setAct: (a: Act) => void; hideEmpty?: boolean }) {
  const un = typeText(r);
  if (hideEmpty && allocs.length === 0) return null;
  return (
  <section className="card" id="sec-api">
    <h3>{t('接口额度')} <span className="h3sub">{t('已发放给成员')}</span></h3>
    <p className="hint">{tn('接口额度记在{un}名下，仅发放给名单内人员。成员离开或不再需要额度时，由负责人在此收回；收回后发放给该成员的密钥同时从中台删除。', { un })}</p>
    {allocs.length === 0 ? <Empty>{tn('本{un}暂无已发放的接口额度。', { un })}</Empty> : (
      <div className="scroll"><table>
        <thead><tr><th>{t('接口')}</th><th>{t('使用人')}</th><th className="r">{t('额度')}</th><th className="r">{t('已用')}</th><th>{t('起始')}</th><th>{t('到期')}</th><th>{t('状态')}</th><th /></tr></thead>
        <tbody>{allocs.map((a) => (
          <tr key={a.id}><td>{a.resource_name}</td><td>{a.user_name}</td><td className="r">{q(a.quota, a.unit)}</td>
            <td className="r">{a.used == null ? t('未回写') : q(a.used, a.unit)}{a.used_on && <div className="sub2">{t('截至')} {day(a.used_on)}</div>}</td>
            <td>{day(a.from_date)}</td><td>{a.to_date ? day(a.to_date) : t('长期')}</td>
            <td>{a.returned_on ? <Badge>{day(a.returned_on)} {t('收回')}</Badge> : a.current ? <Badge tone="ok">{t('在用')}</Badge> : <Badge tone="warn">{t('已到期')}</Badge>}</td>
            <td className="r">{r.can_roster && !a.returned_on && <button className="ghost sm danger" onClick={() => setAct({ title: t('收回：{user_name} · {resource_name}', { user_name: a.user_name, resource_name: a.resource_name }), submitLabel: t('收回'), danger: true,
              hint: t('收回日记为当日（{0}）。发放给 {user_name} 的密钥同时从中台删除；服务商侧的密钥须请财务岗另行停用或轮换。', { 0: today(), user_name: a.user_name }), fields: [], run: () => rpc('recall_project_allocation', { id: a.id }) })}>{t('收回')}</button>}</td></tr>
        ))}</tbody>
      </table></div>
    )}
  </section>
  );
}

// 资源申领记录
export function ResReqList({ rows: resReqs, sub }: { rows: ResourceRequest[]; sub: ReactNode }) {
  return (
      <section className="card" id="sec-resreq">
        <h3>{t('资源申领')} <span className="h3sub">{sub}</span></h3>
        {resReqs.length === 0 ? <Empty>{t('暂无资源申领记录。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('提交日期')}</th><th>{t('申请人')}</th><th>{t('资源')}</th><th className="r">{t('申领')}</th><th>{t('用途')}</th><th>{t('状态')}</th></tr></thead>
            <tbody>{resReqs.map((q) => <tr key={q.id}><td>{day(q.created_at)}</td><td>{q.requester_name}</td>
              <td>{q.resource_id ? <a href={`#/res/${q.resource_id}`}>{q.resource_name}</a> : t('{0}（未指定）', { 0: RES_KIND[q.kind] })}</td><td className="r">{qty(q.amount, q.unit)}</td>
              <td className="wrap">{q.purpose}</td><td><Badge tone={RES_REQ[q.status][1]}>{RES_REQ[q.status][0]}</Badge></td></tr>)}</tbody>
          </table></div>
        )}
        <div className="actions" style={{ justifyContent: 'flex-start' }}><a className="btn ghost sm" href="#/resource">{t('申领资源')}</a><a className="btn ghost sm" href="#/s-res">{t('资源汇总')}</a></div>
      </section>
  );
}
