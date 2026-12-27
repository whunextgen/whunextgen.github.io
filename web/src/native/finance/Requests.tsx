// 单据 › 申请：电脑上是可排序的表，一张单据一行，点进去是这张单据的一页；手机上是列表，点一行进一页。
// 地址：/requests 列表（?f=mine 等我办、?f=done 已完成）；/requests/<单据> 一张单据（旧地址 /req/<单据> 是同一页）；/requests/new 打开新申请。
// 单据页：主操作在工具栏末端，随状态和本人能办的事变（核对通过、确认、批准、推进采购、提交学校、入账），其余办法是标题右边的按钮。
// 视图、rpc、办理规则（actionsFor）与 pages/Requests.tsx、pages/Request.tsx 相同。
import { useMemo, useState } from 'react';
import { rpc, subjectsOf, useViews, type BudgetYear, type CardPick, type ExpenseType, type LinePick, type Me, type Project, type ProjectTag, type Req, type ReqEvent, type RuleLookup, type Subject, type User } from '../../api';
import { actionsFor } from '../../pages/Requests';
import { STAGES } from '../../pages/Procure';
import { can, day, money, num, reqBadge, today } from '../../ui';
import { t } from '../../i18n';
import { topicHref } from '../../nav';
import { go } from '../../bridge';
import { ObjectEvents } from '../../objectEvents';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { Loading, Segmented } from '../kit';
import { DataTable, type Col, type Pick } from '../table';
import { PAGE } from '../more';
import { Blank, Btn, Facts, SectionHead, type Fact } from '../split';
import { NewRequest, noLineReason } from '../requests/NewRequest';
import { Acts, ObjTitle, PrimaryBtn, RunAct, State, TableBar, Timeline, bjT, pickCls, toneOf, useFinBar, useFormPage, useKeep, type FinAct } from './kit';

const OPEN = ['pending', 'committed', 'at_school', 'returned'];
const DONE = ['posted', 'rejected', 'released'];
type Filter = 'mine' | 'open' | 'done';
// 能办的事里哪些算「等我办」（关联预算行、释放、变更经费卡这类补救不算）
const WORK = new Set([t('确认'), t('核对通过'), t('批准'), t('提交学校'), t('入账'), t('推进采购')]);
export const reqAmount = (r: Req) => num(r.status === 'posted' ? r.posted_amount ?? r.amount : r.amount);

// 单据的表：申请、入账、采购几处共用
export const reqCols = (extra: Col<Req>[] = []): Col<Req>[] => [
  { key: 'title', label: t('事项'), main: true, cell: (r) => <>{r.title}{r.status === 'returned' && r.return_note && <span className="block text-small font-medium">{t('学校退回：{0}', { 0: r.return_note })}</span>}</>, sort: (r) => r.title },
  { key: 'who', label: t('申请人'), cell: (r) => r.requester_name ?? '—', sort: (r) => r.requester_name },
  { key: 'unit', label: t('课题或研究单元'), wrap: true, wide: true, cell: (r) => r.project_name ?? '—', sort: (r) => r.project_name },
  ...extra,
  { key: 'amount', label: t('金额'), right: true, cell: (r) => <span className="text-foreground">{money(reqAmount(r))}</span>, sort: reqAmount },
  { key: 'state', label: t('状态'), wrap: true, cell: (r) => <State tone={toneOf(reqBadge(r)[1])}>{reqBadge(r)[0]}</State>, sort: (r) => reqBadge(r)[0] },
  { key: 'date', label: t('日期'), right: true, cell: (r) => day(r.posted_on ?? r.created_at), sort: (r) => day(r.posted_on ?? r.created_at) },
];
export const ReqTable = ({ rows, label, cols, initial = ['date', 'desc'], pick }: { rows: Req[]; label: string; cols?: Col<Req>[]; initial?: [string, 'asc' | 'desc']; pick?: Pick }) => (
  <DataTable page={PAGE} pick={pick} label={label} rows={rows} id={(r) => r.id} href={(r) => `#/requests/${r.id}`} initial={initial} cols={cols ?? reqCols()}
    phone={(r) => ({ title: r.title, sub: [r.requester_name, reqBadge(r)[0]].filter(Boolean).join(' · '), value: money(reqAmount(r)) })} />
);

export function FinRequests({ me, arg = '', query = '' }: { me: Me; arg?: string; query?: string }) {
  return /^[0-9a-f-]{36}$/.test(arg) ? <ReqPage key={arg} me={me} id={arg} /> : <ReqList key={arg} me={me} isNew={arg === 'new'} f={new URLSearchParams(query).get('f') as Filter | null} />;
}

function ReqList({ me, isNew, f: f0 }: { me: Me; isNew: boolean; f: Filter | null }) {
  const staff = can(me, 'read.finance'), adds = staff || can(me, 'request.process');
  const { data, error, reload } = useViews<{ reqs: Req[]; cards: CardPick[]; subjects: Subject[]; types: ExpenseType[]; users: User[]; tags: ProjectTag[]; picks: LinePick[]; projects: Project[]; years: BudgetYear[] }>({
    reqs: ['request'], cards: ['card_pick'], subjects: ['subject'], types: ['expense_type'], users: ['users'], tags: ['project_tag'], picks: ['line_pick'], projects: ['project'], years: ['budget_year'] });
  const [act, setAct] = useState<FinAct | null>(null), [kw, setKw] = useKeep('req.kw', ''), [st, setSt] = useKeep('req.st', ''), [on, setOn] = useState<Set<string>>(new Set()), [said, setSaid] = useState('');
  const page = useFormPage(act, setAct, reload, { label: t('单据'), href: '#/requests' });
  const reqs = data?.reqs ?? [];
  const mine = reqs.filter((r) => actionsFor(me, r, []).some((a) => WORK.has(a.label)));
  const open = reqs.filter((r) => OPEN.includes(r.status));
  const f: Filter = f0 ?? (mine.length > 0 ? 'mine' : 'open');
  const pool = f === 'mine' ? mine : f === 'open' ? open : reqs.filter((r) => DONE.includes(r.status)), q = kw.trim().toLowerCase();
  const rows = pool.filter((r) => (!st || reqBadge(r)[0] === st) && (!q || [r.title, r.code, r.requester_name, r.project_name, r.line_purpose].join(' ').toLowerCase().includes(q)));
  const canNew = adds || (data?.picks.length ?? 0) > 0;
  const status = !data ? undefined : mine.length > 0 ? t('{0} 张等你办', { 0: mine.length }) : t('{0} 张在途', { 0: open.filter((r) => staff || r.requested_by === me.id).length });
  const open1 = () => go('#/requests/new'), off = isNew || !!page;
  useFinBar({ status, primary: canNew && !off ? <PrimaryBtn onClick={open1}>{t('新申请')}</PrimaryBtn> : undefined }, [status, canNew, off]);
  if (!data) return <Loading error={error} />;
  if (page) return page;
  const units = data.projects.filter((p) => p.layer === 'paper' && p.active && (p.member || p.mine) && !data.tags.some((tv) => tv.id === p.id && tv.proposed));
  const segs: [Filter, string][] = [...(mine.length > 0 || f === 'mine' ? [['mine', t('等我办 {0}', { 0: mine.length })] as [Filter, string]] : []), ['open', t('在途 {0}', { 0: open.length })], ['done', t('已完成')]];
  if (isNew) return (
    <div className="mx-auto max-w-[880px] pb-8">
      <ObjTitle desk title={t('新申请')} back={{ label: t('单据'), href: '#/requests' }} />
      {data.picks.length === 0 && !adds ? <Blank action={<Btn href="#/requests/ask">{t('先问能不能报')}</Btn>}>{noLineReason(data.years)}</Blank>
        : <NewRequest cards={data.cards} subjects={data.subjects} types={data.types} picks={data.picks} canCard={staff} units={units} onDone={() => { go('#/requests?f=open', true); reload(); }} />}
    </div>
  );
  // 批量：选中的几张都能办、又没有必填内容的（确认、核对通过、批准、推进采购、提交学校；选填的留空），一张一张照原来的办法办；没办成的写明是哪张、为什么
  const easy = (a: { fields: { required?: boolean }[] }) => a.fields.every((x) => x.required === false);
  const chosen = rows.filter((r) => on.has(r.id)), each = chosen.map((r) => actionsFor(me, r, []).filter((a) => !a.danger && easy(a) && WORK.has(a.label)));
  const common = each.length ? each[0].map((a) => a.label).filter((l) => each.every((xs) => xs.some((a) => a.label === l))) : [];
  const batchAct = (label: string): FinAct => ({ label, title: t('{0}这 {1} 张单据？', { 0: label, 1: chosen.length }), question: t('{0}这 {1} 张单据？', { 0: label, 1: chosen.length }), fields: [],
    hint: t('合计 {0}：{1}。逐张办理，规则与单张办理相同。', { 0: money(chosen.reduce((s, r) => s + reqAmount(r), 0)), 1: chosen.map((r) => r.title).join(t('、')) })
      + (label === t('提交学校') ? t('学校报销单号留空；要填单号的，点进单据逐张提交。') : ''),
    run: async () => {
      const bad: string[] = []; let n = 0;
      for (const [i, r] of chosen.entries()) { try { await each[i].find((a) => a.label === label)!.run({}); n++; } catch (e) { bad.push(`${r.title}${t('：')}${(e as Error).message}`); } }
      setOn(new Set()); setSaid([t('已办 {0} 张。', { 0: n }), ...(bad.length ? [t('{0} 张没办成。', { 0: bad.length }), ...bad] : [])].join(' '));
    } });
  const canPick = mine.some((r) => actionsFor(me, r, []).some((a) => !a.danger && easy(a) && WORK.has(a.label))) && f !== 'done';
  const sum = rows.reduce((s, r) => s + reqAmount(r), 0);
  return (
    <div className="mx-auto max-w-[1320px] pb-8">
      <TableBar picked={chosen.length} onClear={() => setOn(new Set())} batch={common.length ? common.map((l) => <Btn key={l} onClick={() => setAct(batchAct(l))}>{l}</Btn>) : <span className="text-muted-foreground">{t('选中的几张没有可以一起办的事')}</span>}
        seg={<Segmented value={f} onChange={(k) => { setSt(''); setOn(new Set()); go(`#/requests?f=${k}`, true); }} options={segs} label={t('单据的范围')} className="max-md:w-full md:min-w-56" />}
        search={{ value: kw, onChange: setKw, label: t('搜事项、申请人、研究单元') }}>
        <select className={pickCls} aria-label={t('按状态筛选')} value={st} onChange={(e) => setSt(e.target.value)}><option value="">{t('全部状态')}</option>{[...new Set(pool.map((r) => reqBadge(r)[0]))].map((x) => <option key={x}>{x}</option>)}</select>
        {can(me, 'request.process', 'ledger.post') && <Btn onClick={() => setAct(backfill(data.cards, data.users))}>{t('补登在途支出')}</Btn>}
      </TableBar>
      {said && <p role="status" className="mb-3 px-1 text-sub">{said}</p>}
      {rows.length === 0 ? pool.length > 0 ? <Blank action={<Btn onClick={() => { setKw(''); setSt(''); }}>{t('清除筛选')}</Btn>}>{t('没有符合条件的单据。')}</Blank> : <Blank action={canNew ? <Btn onClick={open1}>{t('新申请')}</Btn> : <Btn href="#/requests/ask">{t('先问能不能报')}</Btn>}>
        {!canNew ? noLineReason(data.years) : f === 'mine' ? t('没有等你办的单据。') : f === 'open' ? t('没有在途的单据。') : t('还没有办完的单据。')}</Blank>
        : <><ReqTable label={t('单据')} rows={rows} pick={canPick ? { on, set: setOn } : undefined} /><p className="mt-2 px-1 text-small text-muted-foreground tabular-nums">{t('{0} 张，合计 {1}', { 0: rows.length, 1: money(sum) })}</p></>}
      <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}

// 补登在途支出（财务岗）：已经发生、学校还没入账的支出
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
  const [act, setAct] = useState<FinAct | null>(null);
  const lines = useMemo(() => (data?.picks ?? []).map((x): [string, string] => [x.id, `${x.project_name} · ${x.category_name} · ${x.purpose}`]), [data?.picks]);
  const r = data?.req[0];
  const targets = r?.status === 'returned' && can(me, 'request.process') ? data!.cards.filter((c) => c.status === 'active' && c.id !== r.card_id).flatMap((c) => subjectsOf(data!.subjects, c).map((s): [string, string] => [`${c.id}|${s.id}`, `${c.name} · ${s.name}`])) : [];
  const acts = r ? actionsFor(me, r, targets, lines) as FinAct[] : [];
  // 采购没走完的，主操作是推进采购（最后一阶段验收贴码后才能提交学校）
  const buying = !!r?.path && r.stage != null && r.stages != null, moving = buying && r!.stage! < r!.stages!;
  const primary = (moving ? acts.find((a) => a.label === t('推进采购')) : undefined) ?? acts.find((a) => !a.danger && WORK.has(a.label) && !(moving && a.label === t('提交学校')));
  useFinBar({ status: r ? reqBadge(r)[0] : undefined, primary: primary ? <PrimaryBtn onClick={() => setAct(primary)}>{primary.label}</PrimaryBtn> : undefined }, [r?.id, r?.status, r?.step, r?.stage, primary?.label, targets.length, lines.length]);
  if (!data) return <Loading error={error} />;
  if (!r) return <Blank action={<Btn href="#/requests">{t('回到单据')}</Btn>}>{t('该支出申请不存在或无权查看。')}</Blank>;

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
    [t('申请人'), who], [t('支出类型'), [type, verdict].filter(Boolean).join(' · ')],
    [t('课题'), topic && <a className={link} href={topicHref(topic.id, 'spend')}>{topic.name}</a>],
    [t('研究单元'), unit?.layer === 'paper' && unit.name],
    [t('预算行'), r.line_purpose && <>{r.line_purpose}{num(r.over_amount) > 0 && <b className="block font-semibold">{t('超出预算行 {0}', { 0: money(r.over_amount) })}</b>}</>],
    ...(staff ? [[t('经费卡'), r.card_id ? <a className={link} href={`#/funds/cards/${r.card_id}`}>{card?.name ?? t('经费卡')}{card?.card_no ? ` · ${card.card_no}` : ''}</a> : r.fund_project_name ? t('还没有经费卡（{0}）', { 0: r.fund_project_name }) : t('核对时选定')] as Fact] : []),
    [t('科目'), data.subjects.find((s) => s.id === r.subject_id)?.name], [t('预计入账'), day(r.eta_date)], [t('凭证号'), r.voucher_no], [t('标记'), marks],
  ];
  return (
    <div className="mx-auto max-w-[1040px] pb-8">
      <ObjTitle desk title={r.title} back={back} value={money(reqAmount(r))}
        sub={[r.code, dead ? (r.status === 'rejected' ? t('已驳回{0}', { 0: r.return_note ? t('：{0}', { 0: r.return_note }) : '' }) : t('已释放，不再占用预算和经费卡')) : reqBadge(r)[0]].filter(Boolean).join(' · ')}
        actions={<Acts items={acts.filter((a) => a !== primary).map((a) => ({ label: a.label, onClick: () => setAct(a) }))} />} />
      <div className="grid items-start gap-x-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
        <Facts rows={facts} />
        {!dead && <Timeline className={mobile ? 'mt-5 px-1' : 'pt-2'} items={steps} />}
      </div>
      {buying && <><SectionHead note={t('{path}，第 {stage} / {stages} 阶段', { path: r.path, stage: r.stage, stages: r.stages })}>{t('采购')}</SectionHead>
        <Timeline className="mb-3 px-1" items={stages.map((s, i) => ({ label: s, state: i < r.stage! ? 'done' : i === r.stage ? 'now' : 'todo' }))} />
        {data.buys.length > 0 && <Log label={t('采购记录')} rows={data.buys} />}</>}
      {evs.length > 0 && <><SectionHead note={evs.length}>{t('办理记录')}</SectionHead><Log label={t('办理记录')} rows={evs} /></>}
      <Legacy className="mt-6"><ObjectEvents kind="expense" id={id} /></Legacy>
      <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}
