// 支出（原生 shadcn 版）：支出申请列表与提交（/requests）、单笔申请（/req/<id>）；备用金与报销咨询在同目录的 Petty.tsx、Ask.tsx。
// 读的视图、调的 rpc、文字与 pages/Requests.tsx、pages/Request.tsx 相同；办理动作沿用 actionsFor
import { useMemo, useState } from 'react';
import { rpc, useViews, type BudgetYear, type CardPick, type ExpenseType, type LinePick, type Me, type Project, type ProjectTag, type Req, type ReqEvent, type ReqStatus, type Subject, type User } from '../../api';
import { REQ, can, day, money, num, reqBadge, today } from '../../ui';
import { t, tn } from '../../i18n';
import { topicHref } from '../../nav';
import { ObjectEvents } from '../../objectEvents';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ActDialog, Empty, Loading, Money, PageHeader, StatusBadge } from '../kit';
import { NewRequest, noLineReason } from './NewRequest';
import { Chips, Note, ObjSummary, ReqList, Section, SegBar, Steps } from './shared';
export { NativePetty } from './Petty';
export { NativeAsk } from './Ask';

const OPEN: ReqStatus[] = ['pending', 'committed', 'at_school', 'returned'];
type Tab = 'open' | 'mine' | 'self' | ReqStatus;

// ---------- 支出申请（ItemPage 的「支出申请」栏里，不另设大标题） ----------
export function NativeRequests({ me, start = '' }: { me: Me; start?: string }) {
  const staff = can(me, 'read.finance'), adds = staff || can(me, 'request.process');
  const { data, error, reload } = useViews<{ reqs: Req[]; cards: CardPick[]; subjects: Subject[]; types: ExpenseType[]; users: User[]; tags: ProjectTag[]; picks: LinePick[]; projects: Project[]; years: BudgetYear[] }>({
    reqs: ['request'], cards: ['card_pick'], subjects: ['subject'], types: ['expense_type'], users: ['users'], tags: ['project_tag'], picks: ['line_pick'], projects: ['project'], years: ['budget_year'],
  });
  const [tab, setTab] = useState<Tab>(start in REQ || start === 'mine' ? (start as ReqStatus) : 'open');
  const [adding, setAdding] = useState(start === 'new');
  const [done, setDone] = useState('');
  const [reg, setReg] = useState(false);
  const maps = useMemo(() => ({
    card: new Map((data?.cards ?? []).map((c) => [c.id, c.name])),
    subject: new Map((data?.subjects ?? []).map((s) => [s.id, s.name])),
    user: new Map((data?.users ?? []).map((u) => [u.id, u.name])),
    project: new Map((data?.projects ?? []).map((p) => [p.id, p.name])),
    lines: (data?.picks ?? []).map((x): [string, string] => [x.id, `${x.project_name} · ${x.category_name} · ${x.purpose}`]),
  }), [data]);
  if (!data) return <Loading error={error} />;
  const count = (s: ReqStatus) => data.reqs.filter((r) => r.status === s).length;
  const myTurn = (r: Req) => r.status === 'pending' && (r.can_confirm || (can(me, 'request.approve') && (!r.step || r.step === 'director')) || (can(me, 'request.process') && r.step === 'check'));
  const selfDone = (r: Req) => !!r.self_confirmed;
  const rows = data.reqs.filter((r) => (tab === 'open' ? OPEN.includes(r.status) : tab === 'mine' ? myTurn(r) : tab === 'self' ? selfDone(r) : r.status === tab))
    .sort((a, b) => (b.posted_on ?? b.created_at).localeCompare(a.posted_on ?? a.created_at));
  const total = rows.reduce((s, r) => s + num(r.amount), 0);
  const tabs: [Tab, string][] = [['open', t('进行中 {0}', { 0: OPEN.reduce((s, x) => s + count(x), 0) })],
    ...(data.reqs.some(myTurn) || tab === 'mine' ? [['mine', t('待我处理 {length}', { length: data.reqs.filter(myTurn).length })] as [Tab, string]] : []),
    ...(staff ? [['self', t('负责人本人提交 {length}', { length: data.reqs.filter(selfDone).length })] as [Tab, string]] : []),
    ...(['pending', 'committed', 'at_school', 'returned', 'posted', 'rejected', 'released'] as ReqStatus[]).map((s) => [s, `${REQ[s][0]} ${count(s)}`] as [Tab, string])];

  return (
    <div className="pb-6">
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        {can(me, 'request.process', 'ledger.post') && <Button variant="outline" onClick={() => { setReg(true); setDone(''); }}>{t('补登在途支出')}</Button>}
        <Button variant={adding ? 'outline' : 'default'} onClick={() => { setAdding(!adding); setDone(''); }}>{adding ? t('收起') : t('提交支出申请')}</Button>
      </div>
      {reg && <ActDialog title={t('补登在途支出')} submitLabel={t('补登')}
        hint={t('用于登记已经发生、学校尚未入账的支出。补登后计入该经费卡的在途金额；导入学校明细账时按金额对应，自动转为已入账。此后的支出仍须先提交支出申请。')}
        fields={[
          { name: 'card_id', label: t('经费卡'), options: data.cards.filter((c) => c.status === 'active').map((c): [string, string] => [c.id, c.name]) },
          { name: 'title', label: t('事项') },
          { name: 'amount', label: t('金额（元）'), type: 'number' },
          { name: 'spent_on', label: t('发生日期'), type: 'date', value: today() },
          { name: 'state', label: t('当前状态'), value: 'at_school', options: [['at_school', t('已提交学校，尚未入账')], ['committed', t('已批准，尚未提交学校')]] },
          { name: 'user_id', label: t('申请人（不选则记为本人）'), required: false, options: data.users.filter((u) => u.active).map((u): [string, string] => [u.id, u.name]) },
          { name: 'note', label: t('说明（选填）'), required: false },
        ]}
        onSubmit={async (v) => { await rpc('register_inflight', { card_id: v.card_id, title: v.title, amount: v.amount, spent_on: v.spent_on, state: v.state, subject_id: null, user_id: v.user_id || null, note: v.note || null });
          setDone(t('已补登：{title}，{0}，计入在途金额。', { title: v.title, 0: money(v.amount) })); setTab('open'); reload(); }}
        onClose={() => setReg(false)} />}
      {done && <Note tone="ok" className="mb-4">{done}</Note>}
      {adding && (data.picks.length === 0 && !adds
        ? <Section title={t('提交支出申请')}><Empty>{noLineReason(data.years)}</Empty></Section>
        : <NewRequest cards={data.cards} subjects={data.subjects} types={data.types} picks={data.picks} canCard={staff}
          units={data.projects.filter((p) => p.layer === 'paper' && p.active && (p.member || p.mine) && !data.tags.some((tv) => tv.id === p.id && tv.proposed))}
          onDone={(msg) => { setAdding(false); setDone(msg); setTab('open'); reload(); }} />)}
      <Section title={staff ? t('全部申请') : data.projects.some((p) => p.mine) ? t('我的申请及负责研究单元的申请') : t('我的申请')}
        hint={<>{t('每笔申请分四个环节：申请、确认、提交学校、入账。状态下方四格表示当前环节，金色为所在环节。确认环节分为研究单元负责人确认、财务岗核对两步；超出预算行的，中间增加中心负责人审批。')}{staff && t('负责人本人提交的申请无他人确认，单独列出备查。')}</>}>
        <Chips label={t('状态')} items={tabs} value={tab} onChange={setTab} />
        {rows.length === 0 ? <Empty>{tab === 'open' ? t('暂无进行中的申请。') : tab === 'mine' ? t('暂无待办申请。') : t('该状态下暂无申请。')}</Empty> : (
          <>
            <ReqList me={me} rows={rows} tagged={new Set(data.tags.filter((tv) => tv.morningstar).map((tv) => tv.id))} cards={data.cards} subjects={data.subjects} cardName={staff ? maps.card : undefined} subjectName={maps.subject} userName={maps.user} projectName={maps.project} lines={maps.lines} onChange={reload} />
            <p className="text-xs text-muted-foreground">{rows.length} {t('笔，合计')} <Money v={total} /></p>
          </>
        )}
      </Section>
    </div>
  );
}

// ---------- 单笔支出申请（/req/<id>） ----------
const EVENT: Record<string, string> = {
  submit: t('提交申请'), backfill: t('补登在途支出'), confirm: t('研究单元负责人确认'), check: t('财务岗核对'), approve: t('批准'), to_school: t('提交学校'), post: t('学校入账'),
  return: t('学校退回'), release: t('释放'), reject: t('驳回'), move: t('变更经费卡'), advance: t('采购进入下一阶段'),
};

function EventTable({ rows, timeLabel }: { rows: ReqEvent[]; timeLabel: string }) {
  return (
    <Table>
      <TableHeader><TableRow><TableHead className="w-28">{timeLabel}</TableHead><TableHead className="w-40">{t('事项')}</TableHead><TableHead>{t('说明')}</TableHead></TableRow></TableHeader>
      <TableBody>{rows.map((e) => <TableRow key={e.id}><TableCell>{day(e.at)}</TableCell><TableCell>{EVENT[e.kind] ?? e.kind}</TableCell><TableCell className="whitespace-normal">{e.note ?? '—'}</TableCell></TableRow>)}</TableBody>
    </Table>
  );
}

export function NativeRequest({ me, id }: { me: Me; id: string }) {
  const { data, error, reload } = useViews<{ req: Req[]; events: ReqEvent[]; buys: ReqEvent[]; cards: CardPick[]; subjects: Subject[]; users: User[]; picks: LinePick[]; projects: Project[]; tags: ProjectTag[] }>({
    req: ['request', { id }], events: ['request_event', { request_id: id }], buys: ['procurement_event', { request_id: id }],
    cards: ['card_pick'], subjects: ['subject'], users: ['users'], picks: ['line_pick'], projects: ['project'], tags: ['project_tag'],
  }, id);
  const crumbBase = <><a className="hover:text-foreground" href="#/s-finance">{t('财务')}</a> › </>;
  if (!data) return <><PageHeader crumb={crumbBase} title={t('支出申请')} /><Loading error={error} /></>;
  const r = data.req[0];
  if (!r) return <><PageHeader crumb={crumbBase} title={t('支出申请')} /><Empty>{t('该支出申请不存在或无权查看。')}<a className="text-brand underline" href="#/requests">{t('返回支出申请')}</a></Empty></>;
  const staff = can(me, 'read.finance');
  const card = data.cards.find((c) => c.id === r.card_id);
  const subject = data.subjects.find((s) => s.id === r.subject_id);
  const userName = new Map(data.users.map((u) => [u.id, u.name]));
  const tagged = new Set(data.tags.filter((tv) => tv.morningstar).map((tv) => tv.id));
  const lines = data.picks.map((l): [string, string] => [l.id, `${l.project_name} · ${l.category_name} · ${l.purpose}`]);
  const buying = !!r.path && r.stage != null && r.stages != null;
  const bought = buying && r.stage! >= r.stages!;
  const dead = r.status === 'released' || r.status === 'rejected';
  const amount = num(r.status === 'posted' ? r.posted_amount ?? r.amount : r.amount);
  const [badge, tone] = reqBadge(r);
  const at = dead ? 0 : r.status === 'posted' ? 6 : r.status === 'at_school' || r.status === 'returned' ? 4 : r.status === 'committed' ? (buying && !bought ? 3 : 4) : 2;
  const names = [t('申请'), t('确认与核对'), buying ? t('采购') : t('无须采购'), t('提交学校'), t('入账')];
  const evs = [...data.events].sort((a, b) => a.at.localeCompare(b.at));
  const last = (k: string) => [...evs].reverse().find((e) => e.kind === k);
  const when = (k: string) => { const e = last(k); return e ? day(e.at) : ''; };
  const link = 'text-brand hover:underline';
  return (
    <div className="pb-6">
      <PageHeader crumb={<>{crumbBase}<a className="hover:text-foreground" href={`#/requests/${r.status}`}>{t('支出申请')}</a> › {r.code ?? r.title}</>}
        title={<span className="inline-flex flex-wrap items-center gap-2">{r.title} <StatusBadge tone={tone}>{badge}</StatusBadge></span>}
        description={[t('支出申请'), r.code, r.requester_name ?? userName.get(r.requested_by ?? ''), r.split_group && t('分摊'), r.project_id && tagged.has(r.project_id) && t('晨星'), r.emergency && t('紧急通道')].filter(Boolean).join(' · ')} />
      <ObjSummary label={r.status === 'posted' ? t('已入账金额') : t('申请金额')} value={amount}
        chart={dead ? <Empty>{tn('该申请已{0}，不再占用预算和经费卡。', { 0: r.status === 'released' ? t('释放') : t('驳回') })}</Empty>
          : <SegBar cap={t('所在环节')} segs={names.map((n, i) => ({ value: 1, text: `${i + 1 < at ? '✓' : i + 1 === at ? '●' : '○'} ${n}`, cls: i + 1 < at ? 'bg-ok/70 border-r-2 border-card' : i + 1 === at ? 'bg-gold border-r-2 border-card' : 'border-r-2 border-card' }))} />}
        facts={[[t('研究单元 · 预算行'), r.project_id ? <a className={link} href={topicHref(r.project_id, 'budget')}>{r.project_name}{r.line_purpose ? ` · ${r.line_purpose}` : ''}</a> : '—'],
          [t('经费卡'), r.card_id && staff ? <a className={link} href={`#/card/${r.card_id}`}>{card?.name ?? t('经费卡')}</a> : card?.name ?? (!r.card_id && r.fund_project_name ? t('还没有经费卡（{0}）', { 0: r.fund_project_name }) : '—')],
          [t('科目'), subject?.name ?? '—'], [t('预计入账'), day(r.eta_date)], ...(r.voucher_no ? [[t('凭证号'), r.voucher_no] as [string, string]] : [])]} />
      {!dead && <Steps at={at} items={[
        { nm: names[0], ds: t('先申请、后支出'), v: day(r.created_at), f: t('{0} 提交', { 0: r.requester_name ?? userName.get(r.requested_by ?? '') ?? t('申请人') }) },
        { nm: names[1], ds: t('负责人确认，财务岗核对'), v: r.status === 'pending' ? badge : t('已通过'), f: [r.confirmed_by_name && t('{confirmed_by_name} 确认', { confirmed_by_name: r.confirmed_by_name }), r.checked_by_name && t('{checked_by_name} 核对', { checked_by_name: r.checked_by_name }), r.self_confirmed && t('负责人本人提交')].filter(Boolean).join(t('，')) || (num(r.over_amount ?? 0) > 0 ? t('超出预算行 {0}', { 0: money(r.over_amount) }) : '') },
        { nm: names[2], ds: buying ? t('{path}，至验收贴码', { path: r.path }) : t('不涉及采购'), v: buying ? t('{stage} / {stages} 阶段', { stage: r.stage, stages: r.stages }) : '—', f: buying ? (bought ? t('已验收贴码') : t('采购中')) : '' },
        { nm: names[3], ds: t('报销材料交学校审核'), v: r.status === 'at_school' ? t('学校审核中') : r.status === 'returned' ? t('已退回') : r.status === 'posted' ? t('已通过') : t('未提交'), f: r.status === 'returned' ? r.return_note ?? '' : when('to_school') ? t('{0} 提交', { 0: when('to_school') }) : '' },
        { nm: names[4], ds: t('以学校正式入账为准'), v: r.status === 'posted' ? money(amount) : t('未入账'), f: r.posted_on ? t('{0} 入账', { 0: day(r.posted_on) }) : '' },
      ]} />}

      <Section title={t('办理')} sub={t('当前可办理的操作列在右侧')}>
        <ReqList me={me} rows={[r]} tagged={tagged} cards={data.cards} subjects={data.subjects} cardName={staff ? new Map(data.cards.map((c) => [c.id, c.name])) : undefined}
          subjectName={new Map(data.subjects.map((s) => [s.id, s.name]))} userName={userName} projectName={new Map(data.projects.map((p) => [p.id, p.name]))} lines={lines} onChange={reload} />
        {r.status === 'rejected' && r.return_note && <p className="text-[13px] text-muted-foreground">{t('驳回原因：')}{r.return_note}</p>}
      </Section>

      {buying && (
        <Section title={t('采购')} sub={<>{r.path} {tn('· 第 {stage} / {stages} 阶段', { stage: r.stage, stages: r.stages })}</>}
          hint={staff ? tn('采购各阶段在「{0}」中推进；最后一个阶段为验收贴码，完成后方可提交学校。', { 0: <a className={link} href="#/school/procure">{t('采购')}</a> }) : undefined}>
          {data.buys.length === 0 ? <Empty>{t('暂无采购记录。')}</Empty> : <EventTable rows={[...data.buys].sort((a, b) => a.at.localeCompare(b.at))} timeLabel={t('日期')} />}
        </Section>
      )}

      <Section title={t('办理记录')} sub={<>{evs.length} {t('条')}</>}>
        {evs.length === 0 ? <Empty>{t('暂无办理记录。')}</Empty> : <EventTable rows={evs} timeLabel={t('时间')} />}
      </Section>
      <Legacy><ObjectEvents kind="expense" id={id} /></Legacy>
    </div>
  );
}
