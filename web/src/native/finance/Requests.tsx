// 单据 › 申请：电脑上是可排序的表，一张单据一行，点进去是这张单据的一页；手机上是列表，点一行进一页。
// 地址：/requests 列表（?f=mine 等我办、?f=done 已完成）；/requests/<单据> 一张单据（旧地址 /req/<单据> 是同一页）；/requests/new 打开新申请。
// 单据页：主操作在工具栏末端，随状态和本人能办的事变（核对通过、确认、批准、推进采购、提交学校、入账），其余办法是标题右边的按钮。
// 视图、rpc、办理规则（actionsFor）与 pages/Requests.tsx、pages/Request.tsx 相同。
import { useEffect, useMemo, useState } from 'react';
import { rpc, subjectsOf, useViews, type BudgetYear, type CardPick, type ExpenseType, type LinePick, type Me, type Project, type ProjectTag, type Req, type ReqEvent, type RuleLookup, type Subject, type User } from '../../api';
import { actionsFor } from '../../pages/Requests';
import { STAGES } from '../../pages/Procure';
import { can, day, money, num, reqBadge, today } from '../../base';
import { t } from '../../i18n';
import { topicHref } from '../../nav';
import { go, stepBack } from '../../bridge';
import { useRoute } from '@/app/Shell';
import { useEntry } from '../entry';
import { ObjectEvents } from '../../objectEvents';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { NewRequest, noLineReason } from '../requests/NewRequest';
import { BatchPost } from '../requests/BatchPost';
import { LineCell } from '../requests/LineCell';
import { canFix, canLine, mainOf, queue, reqAmount, rowDo, WORK } from '../requests/acts';
import { DoSheet, MoveAct, RowAct } from '../requests/inplace';
import { Turn, landNext, turnTo, useNext, useTurn } from '../requests/turn';
import { saveEdit } from '../../finedit';
import { BatchLine, EditCell, eachOf, type BatchDone } from './cell';
import { type DoAct, ActHost, Acts, Button, type Col, DataTable, Empty, type Fact, Facts, Loading, notify, PAGE, type Pick, SelectBox, ListRow, SectionHead, Segmented, Status, TableBar, Timeline, toneOf, Page } from '../kit';
import { atFinance, noVoucher, postedIn } from './numbers';
import { bjT, ObjTitle, useFinBar, useFormPage, useKeep } from './kit';

const OPEN = ['pending', 'committed', 'at_school', 'returned'];
const DONE = ['posted', 'rejected', 'released'];
type Filter = 'mine' | 'open' | 'done' | 'finance' | 'novoucher';   // 后两种只从总览点进来时出现
const NOLINE = 'noline';   // 状态筛选里的「没挂预算行」

// 单据的表：申请、入账、采购几处共用
export const reqCols = (extra: Col<Req>[] = []): Col<Req>[] => [
  { key: 'title', label: t('事项'), main: true, cell: (r) => <>{r.title}{r.status === 'returned' && r.return_note && <span className="block text-small font-medium">{t('学校退回：{0}', { 0: r.return_note })}</span>}</>, sort: (r) => r.title },
  { key: 'who', label: t('申请人'), cell: (r) => r.requester_name ?? '—', sort: (r) => r.requester_name },
  { key: 'unit', label: t('课题或研究单元'), wrap: true, wide: true, cell: (r) => r.project_name ?? '—', sort: (r) => r.project_name },
  ...extra,
  { key: 'amount', label: t('金额'), right: true, cell: (r) => <span className="text-foreground">{money(reqAmount(r))}</span>, sort: reqAmount },
  { key: 'state', label: t('状态'), wrap: true, cell: (r) => <Status tone={toneOf(reqBadge(r)[1])}>{reqBadge(r)[0]}</Status>, sort: (r) => reqBadge(r)[0] },
  { key: 'date', label: t('日期'), right: true, cell: (r) => day(r.posted_on ?? r.created_at), sort: (r) => day(r.posted_on ?? r.created_at) },
];
// do：每行末尾放这一行现在能办的主操作，就地办（入账、核对通过、批准……）；财务岗还能点格子挂预算行、改已入账的金额和摘要
export interface RowTools { me: Me; reload: () => void }
const act = (r: Req, { me, reload }: RowTools) => {
  if (r.status === 'returned' && can(me, 'request.process')) return <MoveAct r={r} reload={reload} />;
  const d = rowDo(me, r); return d && <RowAct name={r.title} act={d.main} turns={d.turns} r={r} reload={reload} />;
};
const fixAmount = (r: Req, reload: () => void, one?: 'amount' | 'title') => {
  const was = { title: r.title, amount: String(num(r.posted_amount ?? r.amount)) };
  const amount = { name: 'amount', label: t('金额（元）'), type: 'number' as const, value: was.amount }, title = { name: 'title', label: t('摘要'), value: was.title };
  return <EditCell col={one ?? 'amount'} right={!one} name={r.title} label={one === 'title' ? t('摘要') : one ? t('入账金额') : t('金额与摘要')} text={one === 'title' ? r.title : <span className="text-foreground">{money(reqAmount(r))}</span>}
    fields={() => [...(one === 'title' ? [title] : one ? [amount] : [amount, title]), { name: 'reason', label: t('修改原因') }]} hint={t('金额以学校凭证为准。原值、新值和原因记入这笔支出的经办记录。')}
    save={(v) => saveEdit('posted', r.id, was, { title: v.title ?? was.title, amount: v.amount ?? was.amount }, { reason: v.reason })} done={() => { reload(); return t('已改：{0}', { 0: r.title }); }} />;
};
const withTools = (cols: Col<Req>[], tools: RowTools, doing: boolean): Col<Req>[] => [...cols.map((c): Col<Req> => (
  c.key === 'unit' ? { ...c, cell: (r) => (canLine(tools.me, r) ? <LineCell r={r} reload={tools.reload} className="text-muted-foreground" face={r.budget_line_id ? r.project_name ?? '—' : <>{r.project_name}<span className="block text-muted-foreground">{t('挂预算行')}</span></>} /> : c.cell(r)) }
    : c.key === 'amount' ? { ...c, cell: (r) => (canFix(tools.me, r) ? fixAmount(r, tools.reload) : c.cell(r)) } : c)),
...(doing ? [{ key: 'do', label: '', right: true, cell: (r: Req) => act(r, tools) ?? '' }] : [])];
export const ReqTable = ({ rows, label, cols = reqCols(), initial = ['date', 'desc'], pick, tools }: { rows: Req[]; label: string; cols?: Col<Req>[]; initial?: [string, 'asc' | 'desc']; pick?: Pick; tools?: RowTools }) => {
  const doing = !!tools && rows.some((r) => act(r, tools)), sub = (r: Req) => [r.requester_name, reqBadge(r)[0]].filter(Boolean).join(' · ');
  return <DataTable page={PAGE} pick={pick} label={label} rows={rows} id={(r) => r.id} href={(r) => `#/requests/${r.id}`} initial={initial} cols={tools ? withTools(cols, tools, doing) : cols} onOrder={(ids) => { queue.ids = ids; }}
    phone={(r) => ({ title: r.title, sub: sub(r), value: money(reqAmount(r)) })}
    phoneRow={doing ? (r) => { const a = act(r, tools!); return a ? <ListRow href={`#/requests/${r.id}`} title={r.title} sub={`${money(reqAmount(r))} · ${sub(r)}`}>{a}</ListRow> : <ListRow title={r.title} sub={sub(r)} value={money(reqAmount(r))} href={`#/requests/${r.id}`} />; } : undefined} />;
};

export function FinRequests({ me, arg = '', query = '' }: { me: Me; arg?: string; query?: string }) {
  return /^[0-9a-f-]{36}$/.test(arg) ? <ReqPage key={arg} me={me} id={arg} /> : <ReqList key={arg} me={me} isNew={arg === 'new'} start={startOf(query)} m={new URLSearchParams(query).get('m') ?? ''} f={new URLSearchParams(query).get('f') as Filter | null} />;
}

// 从研究单元「录用以后」来的：带着研究单元和这笔是什么费（?unit=<编号>&fee=page|conf）
const FEES: Record<string, string> = { page: t('版面费'), conf: t('会议注册费') };
const startOf = (query: string) => { const q = new URLSearchParams(query), unit = q.get('unit') ?? ''; return unit ? { unit, title: FEES[q.get('fee') ?? ''] ?? '' } : undefined; };
function ReqList({ me, isNew, start, m = '', f: f0 }: { m?: string; me: Me; isNew: boolean; start?: { unit: string; title: string }; f: Filter | null }) {
  const staff = can(me, 'read.finance'), adds = staff || can(me, 'request.process');
  const { data, error, reload } = useViews<{ reqs: Req[]; cards: CardPick[]; subjects: Subject[]; types: ExpenseType[]; users: User[]; tags: ProjectTag[]; picks: LinePick[]; projects: Project[]; years: BudgetYear[] }>({
    reqs: ['request'], cards: ['card_pick'], subjects: ['subject'], types: ['expense_type'], users: ['users'], tags: ['project_tag'], picks: ['line_pick'], projects: ['project'], years: ['budget_year'] });
  const [act, setAct] = useState<DoAct | null>(null), [kw, setKw] = useKeep('req.kw', ''), [st, setSt] = useKeep('req.st', ''), [on, setOn] = useEntry<Set<string>>('req.on', new Set()), [said, setSaid] = useState<BatchDone | null>(null), [post0, setPost0] = useState<Req[] | null>(null);
  // 一起入账那张表占一整页，地址多一个 batch=1：后退回到列表，勾选还在
  const route = useRoute(), batching = /[?&]batch=1$/.test(route), post = batching ? post0 : null;
  const setPost = (xs: Req[] | null) => { if (xs) { setPost0(xs); go(`#${route}${route.includes('?') ? '&' : '?'}batch=1`); } else stepBack(); };
  useEffect(() => { if (batching && !post0) go(`#${route.replace(/[?&]batch=1$/, '')}`, true); }, [batching]);   // eslint-disable-line react-hooks/exhaustive-deps
  const page = useFormPage(act, setAct, reload, { label: t('单据'), href: '#/requests' });
  const reqs = data?.reqs ?? [];
  const mine = reqs.filter((r) => actionsFor(me, r, []).some((a) => WORK.has(a.label)));
  const open = reqs.filter((r) => OPEN.includes(r.status));
  const f: Filter = f0 ?? (mine.length > 0 ? 'mine' : 'open');
  const lineless = (r: Req) => !r.budget_line_id && canLine(me, r);
  const month = f === 'done' && /^\d{4}-\d{2}$/.test(m) ? m : '';
  const pool = f === 'mine' ? mine : f === 'open' ? open : f === 'finance' ? reqs.filter(atFinance) : f === 'novoucher' ? reqs.filter(noVoucher) : month ? reqs.filter((r) => postedIn(r, month)) : reqs.filter((r) => DONE.includes(r.status)), q = kw.trim().toLowerCase();
  const rows = pool.filter((r) => (!st || (st === NOLINE ? lineless(r) : reqBadge(r)[0] === st)) && (!q || [r.title, r.code, r.requester_name, r.project_name, r.line_purpose].join(' ').toLowerCase().includes(q)));
  const canNew = adds || (data?.picks.length ?? 0) > 0;
  const status = !data ? undefined : mine.length > 0 ? t('{0} 张等你办', { 0: mine.length }) : t('{0} 张在途', { 0: open.filter((r) => staff || r.requested_by === me.id).length });
  const open1 = () => go('#/requests/new'), off = isNew || !!page || !!post;
  useFinBar({ status, primary: canNew && !off ? <Button main onClick={open1}>{t('新申请')}</Button> : undefined }, [status, canNew, off]);
  if (!data) return <Loading error={error} />;
  if (page) return page;
  const units = data.projects.filter((p) => p.layer === 'paper' && p.active && (p.member || p.mine) && !data.tags.some((tv) => tv.id === p.id && tv.proposed));
  const segs: [Filter, string][] = [...(mine.length > 0 || f === 'mine' ? [['mine', t('等我办 {0}', { 0: mine.length })] as [Filter, string]] : []), ['open', t('在途 {0}', { 0: open.length })], ['done', month ? t('{0} 月入账', { 0: Number(month.slice(5)) }) : t('已完成')],
    ...(f === 'finance' ? [['finance', t('等财务办 {0}', { 0: pool.length })] as [Filter, string]] : []), ...(f === 'novoucher' ? [['novoucher', t('没有凭证号 {0}', { 0: pool.length })] as [Filter, string]] : [])];
  if (isNew) return (
    <Page inner>
      <ObjTitle desk title={t('新申请')} back={{ label: t('单据'), href: '#/requests' }} />
      {data.picks.length === 0 && !adds ? <Empty action={<Button href="#/requests/ask">{t('先问能不能报')}</Button>}>{noLineReason(data.years)}</Empty>
        : <NewRequest cards={data.cards} subjects={data.subjects} types={data.types} picks={data.picks} reqs={data.reqs} canCard={staff} units={units} start={start} onDone={() => { go('#/requests?f=open', true); reload(); }} />}
    </Page>
  );
  // 批量：选中的几张按各自的主操作分开，每一种一个按钮，一张一张照原来的办法办；没办成的写明是哪张、为什么。入账每张要填的不一样，用逐格可填的表
  const chosen = rows.filter((r) => on.has(r.id)), kinds = new Map<string, Req[]>();
  for (const r of chosen) { const l = rowDo(me, r)?.main.label; if (l) kinds.set(l, [...(kinds.get(l) ?? []), r]); }
  const batchAct = (label: string, xs: Req[]): DoAct => ({ label, title: t('{0}这 {1} 张单据？', { 0: label, 1: xs.length }), question: t('{0}这 {1} 张单据？', { 0: label, 1: xs.length }), fields: [],
    hint: t('合计 {0}：{1}。逐张办理，规则与单张办理相同。', { 0: money(xs.reduce((s, r) => s + reqAmount(r), 0)), 1: xs.map((r) => r.title).join(t('、')) })
      + (label === t('提交学校') ? t('学校报销单号留空；要填单号的，在那一行单独提交。') : ''),
    run: async () => { setSaid(await eachOf(xs, (r) => r.title, (r) => rowDo(me, r)!.main.run({}))); setOn(new Set()); } });
  const canPick = mine.length > 0 && f !== 'done';
  if (post) return <Page wide inner><ObjTitle desk title={t('入账 {0} 张', { 0: post.length })} back={{ label: t('单据'), href: '#/requests' }} />
    <BatchPost rows={post} picked={new Set(post.map((r) => r.id))} cardName={new Map(data.cards.map((c) => [c.id, c.name]))} onCancel={() => setPost(null)} onDone={(n) => { setPost(null); setOn(new Set()); setSaid({ ok: n, bad: [] }); reload(); }} /></Page>;
  const sum = rows.reduce((s, r) => s + reqAmount(r), 0);
  return (
    <Page wide inner>
      <TableBar picked={chosen.length} onClear={() => setOn(new Set())} batch={kinds.size ? [...kinds].map(([l, xs]) => <Button key={l} onClick={() => { setSaid(null); if (l === t('入账')) setPost(xs); else setAct(batchAct(l, xs)); }}>{xs.length === chosen.length ? l : t('{0} {1} 张', { 0: l, 1: xs.length })}</Button>) : <span className="text-muted-foreground">{t('选中的几张没有可以一起办的事')}</span>}
        seg={<Segmented value={f} onChange={(k) => { setSt(''); setOn(new Set()); go(`#/requests?f=${k}`, true); }} options={segs} label={t('单据的范围')} className="max-md:w-full md:min-w-56" />}
        search={{ value: kw, onChange: setKw, label: t('搜事项、申请人、研究单元') }}>
        <SelectBox fill label={t('按状态筛选')} value={st} onChange={setSt} blank={t('全部状态')} options={[...new Set(pool.map((r) => reqBadge(r)[0])), ...(st === NOLINE || pool.some(lineless) ? [[NOLINE, t('没挂预算行（{0}）', { 0: pool.filter(lineless).length })] as [string, string]] : [])]} />
        {can(me, 'request.process', 'ledger.post') && <span className="contents max-md:[&_button]:min-h-11"><Button onClick={() => setAct(backfill(data.cards, data.users))}>{t('补登在途支出')}</Button></span>}
      </TableBar>
      {said && <BatchLine r={said} onClose={() => setSaid(null)} />}
      {rows.length === 0 ? pool.length > 0 ? <Empty action={<Button onClick={() => { setKw(''); setSt(''); }}>{t('清除筛选')}</Button>}>{t('没有符合条件的单据。')}</Empty> : <Empty action={canNew ? <Button onClick={open1}>{t('新申请')}</Button> : <Button href="#/requests/ask">{t('先问能不能报')}</Button>}>
        {!canNew ? noLineReason(data.years) : f === 'mine' ? t('没有等你办的单据。') : f === 'open' ? t('没有在途的单据。') : t('还没有办完的单据。')}</Empty>
        : <><ReqTable label={t('单据')} rows={rows} tools={{ me, reload }} pick={canPick ? { on, set: setOn } : undefined} /><p className="mt-2 px-1 text-small text-muted-foreground tabular-nums">{t('{0} 张，合计 {1}', { 0: rows.length, 1: money(sum) })}</p></>}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </Page>
  );
}

// 补登在途支出（财务岗）：已经发生、学校还没入账的支出
function backfill(cards: CardPick[], users: User[]): DoAct {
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

const EVENT: Record<string, string> = {
  submit: t('提交申请'), backfill: t('补登在途支出'), confirm: t('研究单元负责人确认'), check: t('财务岗核对'), approve: t('批准'), to_school: t('提交学校'), post: t('学校入账'),
  return: t('学校退回'), release: t('释放'), reject: t('驳回'), move: t('变更经费卡'), advance: t('采购进入下一阶段'),
};
const Log = ({ rows, label }: { rows: ReqEvent[]; label: string }) => <DataTable page={PAGE} label={label} rows={rows} id={(e) => e.id} initial={['at', 'desc']} cols={[
  { key: 'kind', label: t('事项'), main: true, cell: (e) => EVENT[e.kind] ?? e.kind, sort: (e) => e.kind },
  { key: 'note', label: t('说明'), wrap: true, cell: (e) => e.note ?? '' },
  { key: 'at', label: t('时间'), right: true, cell: (e) => bjT(e.at), sort: (e) => e.at },
]} phone={(e) => ({ title: EVENT[e.kind] ?? e.kind, sub: e.note, value: bjT(e.at) })} />;

// ---------- 一张单据 ----------
export function ReqPage({ me, id }: { me: Me; id: string }) {
  const staff = can(me, 'read.finance'), mobile = useIsMobile(), back = { label: t('单据'), href: '#/requests' };
  const { data, error, reload } = useViews<{ req: Req[]; events: ReqEvent[]; buys: ReqEvent[]; cards: CardPick[]; subjects: Subject[]; types: ExpenseType[]; users: User[]; picks: LinePick[]; projects: Project[]; tags: ProjectTag[]; rules: RuleLookup[] }>({
    req: ['request', { id }], events: ['request_event', { request_id: id }], buys: ['procurement_event', { request_id: id }], types: ['expense_type'], rules: ['rule_lookup'],
    cards: ['card_pick'], subjects: ['subject'], users: ['users'], picks: ['line_pick'], projects: ['project'], tags: ['project_tag'] }, id);
  const [act, setAct] = useState<DoAct | null>(null);
  const lines = useMemo(() => (data?.picks ?? []).map((x): [string, string] => [x.id, `${x.project_name} · ${x.category_name} · ${x.purpose}`]), [data?.picks]);
  const r = data?.req[0];
  const targets = r?.status === 'returned' && can(me, 'request.process') ? data!.cards.filter((c) => c.status === 'active' && c.id !== r.card_id).flatMap((c) => subjectsOf(data!.subjects, c).map((s): [string, string] => [`${c.id}|${s.id}`, `${c.name} · ${s.name}`])) : [];
  const acts = r ? actionsFor(me, r, targets, lines) as DoAct[] : [];
  const buying = !!r?.path && r.stage != null && r.stages != null;
  const primary = r && mainOf(r, acts), next = useNext(me, id, !!r);
  useFinBar({ status: r ? reqBadge(r)[0] : undefined, primary: primary ? <Button main onClick={() => setAct(primary)}>{primary.label}</Button> : next.id ? <Button main onClick={() => turnTo(next.id!)}>{t('下一张等你办的')}</Button> : undefined }, [r?.id, r?.status, r?.step, r?.stage, primary?.label, targets.length, lines.length, next.id]);
  useTurn(id, !!r);
  const done = () => { reload(); next.reload(); landNext(); };
  if (!data) return <Loading error={error} />;
  if (!r) return <Empty action={<Button href="#/requests">{t('回到单据')}</Button>}>{t('该支出申请不存在或无权查看。')}</Empty>;

  const who = r.requester_name ?? data.users.find((u) => u.id === r.requested_by)?.name ?? '';
  const card = data.cards.find((c) => c.id === r.card_id), type = data.types.find((x) => x.id === r.expense_type_id)?.name, rule = data.rules.find((x) => x.expense_type_id === r.expense_type_id);
  const unit = data.projects.find((p) => p.id === r.project_id), topic = unit?.layer === 'paper' ? data.projects.find((p) => p.id === unit.parent_id) : unit;
  const verdict = rule ? (rule.disputed ? t('有争议') : rule.can_yes ? t('可报销') : rule.has_cond ? t('有条件报销') : rule.has_no ? t('不可报销') : t('尚未咨询')) : undefined;
  const marks = [r.split_group && t('分摊'), data.tags.some((x) => x.morningstar && x.id === r.project_id) && t('晨星'), r.emergency && t('紧急通道'), r.requested_by === me.id && t('本人提交')].filter(Boolean).join(' · ');
  const evs = [...data.events].sort((a, b) => a.at.localeCompare(b.at));
  const at = (...k: string[]) => { const e = [...evs].reverse().find((x) => k.includes(x.kind)); return e ? bjT(e.at) : undefined; };
  const dead = r.status === 'rejected' || r.status === 'released';
  // 走到第几步（1–6）：待确认 2、待中心负责人审批或待核对 3、已批准待提交学校 5、学校审核中 6、已入账全部做完
  const now = r.status === 'posted' ? 7 : r.status === 'at_school' ? 6 : r.status === 'committed' || r.status === 'returned' ? 5 : r.step === 'confirm' ? 2 : r.step === 'check' || r.step === 'director' ? 3 : r.status === 'pending' ? 4 : 0;
  const steps = [
    { label: t('{0}提交', { 0: who || t('申请人') }), at: at('submit', 'backfill') },
    { label: r.self_confirmed ? t('研究单元负责人本人提交') : r.confirmed_by_name ? t('研究单元负责人{0}确认', { 0: r.confirmed_by_name }) : t('研究单元负责人确认'), at: at('confirm') },
    { label: r.step === 'director' && r.status === 'pending' ? t('超出预算行，中心负责人审批') : r.checked_by_name ? t('财务岗{0}核对', { 0: r.checked_by_name }) : t('财务岗核对'), at: at('check') },
    { label: t('批准，占用额度'), at: at('approve') },
    { label: r.status === 'returned' ? t('学校退回：{0}', { 0: r.return_note ?? '' }) : t('提交学校'), at: at('to_school', 'return') },
    { label: t('学校入账'), at: r.posted_on ? day(r.posted_on) : undefined },
  ].map((x, i) => ({ ...x, state: (i + 1 < now ? 'done' : i + 1 === now ? 'now' : 'todo') as 'done' | 'now' | 'todo' }));
  const names = STAGES[r.path ?? ''] ?? [], stages = buying ? (names.length === r.stages ? names : Array.from({ length: r.stages! }, (_, i) => t('第 {0} 阶段', { 0: i + 1 }))) : [];
  const link = 'text-brand hover:underline';
  const facts: Fact[] = [
    ...(canFix(me, r) ? [[t('摘要'), fixAmount(r, reload, 'title')], [t('入账金额'), fixAmount(r, reload, 'amount')]] as Fact[] : []),
    [t('申请人'), who], [t('支出类型'), [type, verdict].filter(Boolean).join(' · ')],
    [t('课题'), topic && <a className={link} href={topicHref(topic.id, 'spend')}>{topic.name}</a>],
    [t('研究单元'), unit?.layer === 'paper' && unit.name],
    [t('预算行'), canLine(me, r) ? <LineCell r={r} reload={reload} /> : r.line_purpose && <>{r.line_purpose}{num(r.over_amount) > 0 && <b className="block font-semibold">{t('超出预算行 {0}', { 0: money(r.over_amount) })}</b>}</>],
    ...(staff ? [[t('经费卡'), r.card_id ? <a className={link} href={`#/funds/cards/${r.card_id}`}>{card?.name ?? t('经费卡')}{card?.card_no ? ` · ${card.card_no}` : ''}</a> : r.fund_project_name ? t('还没有经费卡（{0}）', { 0: r.fund_project_name }) : t('核对时选定')] as Fact] : []),
    [t('科目'), data.subjects.find((s) => s.id === r.subject_id)?.name], [t('预计入账'), day(r.eta_date)], [t('凭证号'), r.voucher_no], [t('标记'), marks],
  ];
  return (
    <Page wide inner>
      <ObjTitle desk title={r.title} back={back} value={money(reqAmount(r))}
        sub={[r.code, dead ? (r.status === 'rejected' ? t('已驳回{0}', { 0: r.return_note ? t('：{0}', { 0: r.return_note }) : '' }) : t('已释放，不再占用预算和经费卡')) : reqBadge(r)[0]].filter(Boolean).join(' · ')}
        actions={<><span className="contents max-md:[&_button]:min-h-11"><Acts items={[...acts.filter((a) => a !== primary && !(a.label === t('关联预算行') && canLine(me, r))).map((a) => ({ label: a.label, onClick: () => setAct(a) })), !!primary && !!next.id && { label: t('下一张等你办的'), onClick: () => turnTo(next.id!) }]} /></span><Turn id={id} /></>} />
      <div className="grid items-start gap-x-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
        <Facts rows={facts} />
        {!dead && <Timeline className={mobile ? 'mt-6 px-1' : 'pt-2'} items={steps} />}
      </div>
      {buying && <><SectionHead note={t('{path}，第 {stage} / {stages} 阶段', { path: r.path, stage: r.stage, stages: r.stages })}>{t('采购')}</SectionHead>
        <Timeline className="mb-3 px-1" items={stages.map((s, i) => ({ label: s, state: i < r.stage! ? 'done' : i === r.stage ? 'now' : 'todo' }))} />
        {data.buys.length > 0 && <Log label={t('采购记录')} rows={data.buys} />}</>}
      {evs.length > 0 && <><SectionHead note={evs.length}>{t('办理记录')}</SectionHead><Log label={t('办理记录')} rows={evs} /></>}
      <Legacy className="mt-6"><ObjectEvents kind="expense" id={id} /></Legacy>
      {act && !act.danger ? <DoSheet act={act} r={r} onClose={() => setAct(null)} onDone={() => { notify.ok(t('已办：{0}', { 0: `${r.title}，${act.label}` })); done(); }} /> : <ActHost act={act} onClose={() => setAct(null)} onDone={done} />}
    </Page>
  );
}
