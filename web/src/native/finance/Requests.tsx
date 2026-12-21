// 单据 › 申请（改版第三块，12-16）：列表加详情。财务岗处理等自己办的那张，成员看自己的单据走到哪一步。
// 列表上方三段：等我办、在途、已完成（不再分「全部申请 / 我的申请」两级标题）；详情里是六步进度（提交 → 研究单元负责人确认 → 财务岗核对 → 批准 → 提交学校 → 学校入账）。
// 主操作随选中的那张和本人能办的事变（核对通过、确认、批准、提交学校、入账），退回、驳回在旁边的按钮组，点了先确认；成员是「+」新申请。
// 「补登在途支出」收进「…」。视图、rpc、办理规则与 native/requests/RequestsPage.tsx、pages/Requests.tsx 的 actionsFor 相同。
import { useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, Plus } from 'lucide-react';
import { rpc, useViews, type BudgetYear, type CardPick, type ExpenseType, type LinePick, type Me, type Project, type ProjectTag, type Req, type ReqEvent, type RuleLookup, type Subject, type User } from '../../api';
import { actionsFor } from '../../pages/Requests';
import { can, money, num, reqBadge, today } from '../../ui';
import { t } from '../../i18n';
import { topicHref } from '../../nav';
import { go } from '../../bridge';
import { useIsMobile } from '@/hooks/use-mobile';
import { Empty, Loading, Panel, Segmented, SwipeRow } from '../kit';
import { NewRequest, noLineReason } from '../requests/NewRequest';
import { BarBtn, DetailHead, Facts, ListGroup, ListRow, MoreMenu, PrimaryBtn, RunAct, Split, Timeline, md, useFinBar, type FinAct } from './kit';

const OPEN = ['pending', 'committed', 'at_school', 'returned'];
const DONE = ['posted', 'rejected', 'released'];
type Filter = 'mine' | 'open' | 'done';
// 能办的事里哪些算「等我办」（关联预算行、释放、变更经费卡这类补救不算）
const WORK = new Set([t('确认'), t('核对通过'), t('批准'), t('提交学校'), t('入账'), t('推进采购')]);

export function FinRequests({ me, start = '' }: { me: Me; start?: string }) {
  const staff = can(me, 'read.finance'), adds = staff || can(me, 'request.process');
  const mobile = useIsMobile();
  const { data, error, reload } = useViews<{ reqs: Req[]; cards: CardPick[]; subjects: Subject[]; types: ExpenseType[]; users: User[]; tags: ProjectTag[]; picks: LinePick[]; projects: Project[]; years: BudgetYear[]; rules: RuleLookup[] }>({
    reqs: ['request'], cards: ['card_pick'], subjects: ['subject'], types: ['expense_type'], users: ['users'], tags: ['project_tag'], picks: ['line_pick'], projects: ['project'], years: ['budget_year'], rules: ['rule_lookup'],
  });
  const [filter, setFilter] = useState<Filter | null>(null);
  const [sel, setSel] = useState<string | null>(/^[0-9a-f-]{36}$/.test(start) ? start : null);
  const [adding, setAdding] = useState(start === 'new');
  const [act, setAct] = useState<FinAct | null>(null);
  const lines = useMemo(() => (data?.picks ?? []).map((x): [string, string] => [x.id, `${x.project_name} · ${x.category_name} · ${x.purpose}`]), [data?.picks]);
  const actsOf = (r: Req) => actionsFor(me, r, [], lines) as FinAct[];
  const reqs = data?.reqs ?? [];
  const mineRows = reqs.filter((r) => actsOf(r).some((a) => WORK.has(a.label)));
  const f: Filter = filter ?? (mineRows.length > 0 ? 'mine' : 'open');
  const rows = (f === 'mine' ? mineRows : f === 'open' ? reqs.filter((r) => OPEN.includes(r.status)) : reqs.filter((r) => DONE.includes(r.status)))
    .slice().sort((a, b) => (f === 'done' ? (b.posted_on ?? b.created_at).localeCompare(a.posted_on ?? a.created_at)
      : Number(b.status === 'returned') - Number(a.status === 'returned') || a.created_at.localeCompare(b.created_at)));   // 退回的排在最上面
  const cur = reqs.find((r) => r.id === sel) ?? (mobile ? undefined : rows[0]);
  const acts = cur ? actsOf(cur) : [];
  // 采购没走完的，主操作是推进采购（最后一阶段验收贴码后才能提交学校）
  const buying = !!cur?.path && cur.stage != null && cur.stages != null && cur.stage < cur.stages;
  const primary = (buying ? acts.find((a) => a.label === t('推进采购')) : undefined) ?? acts.find((a) => !a.danger && WORK.has(a.label) && !(buying && a.label === t('提交学校'))) ?? acts.find((a) => !a.danger);
  const backs = acts.filter((a) => a.danger);
  const rest = acts.filter((a) => a !== primary && !backs.includes(a));
  const canNew = adds || (data?.picks.length ?? 0) > 0;
  const status = !data ? undefined : mineRows.length > 0 ? t('{0} 张等你办', { 0: mineRows.length }) : t('{0} 张在途', { 0: reqs.filter((r) => OPEN.includes(r.status) && (staff || r.requested_by === me.id)).length });
  const more = [
    ...rest.map((a) => ({ label: a.label, onClick: () => setAct(a) })),
    ...backs.slice(1).map((a) => ({ label: a.label, onClick: () => setAct(a) })),
    ...(cur ? [{ label: t('打开单据页'), onClick: () => go(`/req/${cur.id}`) }] : []),
    ...(can(me, 'request.process', 'ledger.post') && data ? [{ label: t('补登在途支出…'), group: t('财务岗'), onClick: () => setAct(backfill(data.cards, data.users)) }] : []),
  ];
  useFinBar({
    status,
    actions: backs[0] || more.length ? <>{backs[0] && <BarBtn onClick={() => setAct(backs[0])}>{backs[0].label}</BarBtn>}{more.length > 0 && <MoreMenu items={more} />}</> : undefined,
    primary: primary ? <PrimaryBtn onClick={() => setAct(primary)}>{primary.label}</PrimaryBtn>
      : canNew ? <PrimaryBtn icon title={t('新申请')} onClick={() => setAdding(true)}><Plus className="size-4" /></PrimaryBtn> : undefined,
  }, [status, cur?.id, cur?.status, cur?.step, acts.length, canNew, more.length, !!data]);
  if (!data) return <Loading error={error} />;

  const tagged = new Set(data.tags.filter((tv) => tv.morningstar).map((tv) => tv.id));
  const cardName = new Map(data.cards.map((c) => [c.id, `${c.name}${c.card_no ? ` · ${c.card_no}` : ''}`]));
  const userName = new Map(data.users.map((u) => [u.id, u.name]));
  const who = (r: Req) => r.requester_name ?? userName.get(r.requested_by ?? '') ?? '';
  const n = { mine: mineRows.length, open: reqs.filter((r) => OPEN.includes(r.status)).length };
  const filters: [Filter, string][] = [...(mineRows.length > 0 || f === 'mine' ? [['mine', t('等我办 {0}', { 0: n.mine })] as [Filter, string]] : []), ['open', t('在途')], ['done', t('已完成')]];
  // 成员看到的一行灰字是走到哪一步；财务岗看到的是谁、哪个课题
  // 退回是例外：加粗加图标，写退回原因
  const rowSub = (r: Req): ReactNode => (r.status === 'returned' ? <span className="inline-flex items-center gap-1 font-semibold text-foreground"><AlertTriangle className="size-3.5 shrink-0" />{t('学校退回{0}', { 0: r.return_note ? t('：{0}', { 0: r.return_note }) : '' })}</span>
    : staff || r.requested_by !== me.id ? [who(r), r.project_name].filter(Boolean).join(' · ') : `${reqBadge(r)[0]}`);
  const swipe = (r: Req) => { const a = actsOf(r); const p = a.find((x) => !x.danger && WORK.has(x.label)); const b = a.find((x) => x.danger);
    return [...(b ? [{ label: b.label, onClick: () => setAct(b) }] : []), ...(p ? [{ label: p.label === t('核对通过') ? t('核对') : p.label, onClick: () => setAct(p), primary: true }] : [])]; };
  const row = (r: Req) => {
    const el = <ListRow key={r.id} title={r.title} sub={rowSub(r)} value={money(r.status === 'posted' ? r.posted_amount ?? r.amount : r.amount)} valueSub={md(r.posted_on ?? r.created_at)}
      selected={cur?.id === r.id} dim={DONE.includes(r.status)} onClick={() => setSel(r.id)} />;
    const sw = mobile && staff ? swipe(r) : [];
    return sw.length ? <SwipeRow key={r.id} actions={sw}>{el}</SwipeRow> : el;
  };

  const list = (
    <>
      <Segmented value={f} onChange={setFilter} options={filters} label={t('单据的范围')} size="sm" className={mobile ? 'mb-3 w-full' : 'mb-2'} />
      {rows.length === 0 ? <Empty className="px-2.5">{f === 'mine' ? t('没有等你办的单据。') : f === 'open' ? t('没有在途的单据。') : t('还没有办完的单据。')}</Empty>
        : <ListGroup>{rows.map(row)}</ListGroup>}
      {f === 'open' && !staff && <p className="px-2.5 text-small text-muted-foreground">{t('点一张看走到了哪一步；退回的单据排在最上面，写着退回原因。')}</p>}
    </>
  );
  const detail = cur ? <ReqDetail r={cur} me={me} staff={staff} cardName={cardName} who={who(cur)} tagged={tagged.has(cur.project_id ?? '')} rule={data.rules.find((x) => x.expense_type_id === cur.expense_type_id)}
    type={data.types.find((x) => x.id === cur.expense_type_id)?.name} projects={data.projects} />
    : <Empty className="pt-10 text-center">{t('选一张单据看详情。')}</Empty>;
  const units = data.projects.filter((p) => p.layer === 'paper' && p.active && (p.member || p.mine) && !data.tags.some((tv) => tv.id === p.id && tv.proposed));
  return (
    <div className="pb-6">
      <Split list={list} detail={detail} open={!!sel && !!cur} onBack={() => setSel(null)} backLabel={t('单据')} />
      <Panel title={t('新申请')} open={adding} onClose={() => setAdding(false)}>
        {data.picks.length === 0 && !adds ? <Empty>{noLineReason(data.years)}</Empty>
          : <NewRequest cards={data.cards} subjects={data.subjects} types={data.types} picks={data.picks} canCard={staff} units={units}
            onDone={() => { setAdding(false); setFilter('open'); reload(); }} />}
      </Panel>
      <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}

// 补登在途支出（「…」菜单，财务岗）：已经发生、学校还没入账的支出
function backfill(cards: CardPick[], users: User[]): FinAct {
  return { title: t('补登在途支出'), label: t('补登'),
    hint: t('用于登记已经发生、学校尚未入账的支出。补登后计入该经费卡的在途金额；导入学校明细账时按金额对应，自动转为已入账。此后的支出仍须先提交支出申请。'),
    fields: [
      { name: 'card_id', label: t('经费卡'), options: cards.filter((c) => c.status === 'active').map((c): [string, string] => [c.id, c.name]) },
      { name: 'title', label: t('事项') },
      { name: 'amount', label: t('金额（元）'), type: 'number' },
      { name: 'spent_on', label: t('发生日期'), type: 'date', value: today() },
      { name: 'state', label: t('当前状态'), value: 'at_school', options: [['at_school', t('已提交学校，尚未入账')], ['committed', t('已批准，尚未提交学校')]] },
      { name: 'user_id', label: t('申请人（不选则记为本人）'), required: false, options: users.filter((u) => u.active).map((u): [string, string] => [u.id, u.name]) },
      { name: 'note', label: t('说明（选填）'), required: false },
    ],
    run: (v) => rpc('register_inflight', { card_id: v.card_id, title: v.title, amount: v.amount, spent_on: v.spent_on, state: v.state, subject_id: null, user_id: v.user_id || null, note: v.note || null }) };
}

// 一张单据的详情：要点和六步进度
function ReqDetail({ r, me, staff, cardName, who, tagged, rule, type, projects }: { r: Req; me: Me; staff: boolean; cardName: Map<string, string>; who: string; tagged: boolean;
  rule?: RuleLookup; type?: string; projects: Project[] }) {
  const { data } = useViews<{ events: ReqEvent[] }>({ events: ['request_event', { request_id: r.id }] }, r.id);
  const evs = [...(data?.events ?? [])].sort((a, b) => a.at.localeCompare(b.at));
  const at = (...k: string[]) => { const e = [...evs].reverse().find((x) => k.includes(x.kind)); return e ? `${e.at.slice(5, 10)} ${e.at.slice(11, 16)}` : undefined; };
  const dead = r.status === 'rejected' || r.status === 'released';
  // 走到第几步（1–6）：待确认 2、待中心负责人审批或待核对 3、已批准待提交学校 5、学校审核中 6、已入账全部做完
  const now = r.status === 'posted' ? 7 : r.status === 'at_school' ? 6 : r.status === 'committed' || r.status === 'returned' ? 5 : r.step === 'confirm' ? 2 : r.step === 'check' || r.step === 'director' ? 3 : r.status === 'pending' ? 4 : 0;
  const st = (i: number): 'done' | 'now' | 'todo' => (dead ? (i === 1 ? 'done' : 'todo') : i < now ? 'done' : i === now ? 'now' : 'todo');
  const unit = projects.find((p) => p.id === r.project_id);
  const topic = unit?.layer === 'paper' ? projects.find((p) => p.id === unit.parent_id) : unit;
  const verdict = rule ? (rule.disputed ? t('有争议') : rule.can_yes ? t('可报销') : rule.has_cond ? t('有条件报销') : rule.has_no ? t('不可报销') : t('尚未咨询')) : undefined;
  const steps = [
    { label: t('{0}提交', { 0: who || t('申请人') }), at: at('submit', 'backfill') },
    { label: r.self_confirmed ? t('研究单元负责人本人提交') : r.confirmed_by_name ? t('研究单元负责人{0}确认', { 0: r.confirmed_by_name }) : t('研究单元负责人确认'), at: at('confirm') },
    { label: r.step === 'director' && r.status === 'pending' ? t('超出预算行，中心负责人审批') : r.checked_by_name ? t('财务岗{0}核对', { 0: r.checked_by_name }) : t('财务岗核对'), at: at('check') ?? (st(3) === 'now' ? t('现在') : undefined) },
    { label: t('批准，占用额度'), at: at('approve') },
    { label: r.status === 'returned' ? t('学校退回：{0}', { 0: r.return_note ?? '' }) : t('提交学校'), at: at('to_school', 'return') },
    { label: t('学校入账'), at: r.posted_on ? md(r.posted_on) : undefined },
  ].map((x, i) => ({ ...x, state: st(i + 1), at: x.at ?? (st(i + 1) === 'now' ? t('现在') : undefined) }));
  const link = 'text-brand hover:underline';
  return (
    <div>
      <DetailHead kind={[t('支出申请'), type, r.code].filter(Boolean).join(' · ')} title={r.title} amount={money(r.status === 'posted' ? r.posted_amount ?? r.amount : r.amount)}
        sub={dead ? (r.status === 'rejected' ? t('已驳回{0}', { 0: r.return_note ? t('：{0}', { 0: r.return_note }) : '' }) : t('已释放，不再占用预算和经费卡')) : undefined} />
      <Facts className="mb-5" rows={[
        ...(topic ? [[t('课题'), <a className={link} href={topicHref(topic.id, 'spend')}>{topic.name}</a>] as [string, ReactNode]] : []),
        ...(unit && unit.layer === 'paper' ? [[t('研究单元'), unit.name] as [string, ReactNode]] : []),
        [t('申请人'), who || '—'],
        [t('预算行'), r.line_purpose ?? '—', num(r.over_amount) > 0 ? t('超出预算行 {0}', { 0: money(r.over_amount) }) : undefined],
        ...(staff ? [[t('经费卡'), r.card_id ? cardName.get(r.card_id) ?? '—' : r.fund_project_name ? t('还没有经费卡（{0}）', { 0: r.fund_project_name }) : t('核对时选定'), t('由财务岗核对时选定，申请人看不到')] as [string, ReactNode, string]] : []),
        ...(verdict ? [[t('咨询结论'), `${type ?? ''}${type ? ' · ' : ''}${verdict}`] as [string, ReactNode]] : []),
        ...(r.path ? [[t('采购'), t('{path}，第 {stage} / {stages} 阶段', { path: r.path, stage: r.stage, stages: r.stages })] as [string, ReactNode]] : []),
        ...([r.split_group && t('分摊'), tagged && t('晨星'), r.emergency && t('紧急通道'), r.requested_by === me.id && t('本人提交')].filter(Boolean).length
          ? [[t('标记'), [r.split_group && t('分摊'), tagged && t('晨星'), r.emergency && t('紧急通道'), r.requested_by === me.id && t('本人提交')].filter(Boolean).join(' · ')] as [string, ReactNode]] : []),
        ...(r.voucher_no ? [[t('凭证号'), r.voucher_no] as [string, ReactNode]] : []),
      ]} />
      {!dead && <Timeline items={steps} />}
    </div>
  );
}
