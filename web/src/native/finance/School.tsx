// 单据 › 入账（财务岗、中心负责人）：左边六项，右边是选中那一项的表。地址 /requests/school/<项>；采购（procure）是原来 /school 一页的第二栏。
// 视图、rpc 与 pages/School.tsx、pages/Procure.tsx 相同；单据的办理（入账、退回、变更经费卡、释放、推进采购、废标流标、提交学校）在各张单据的页上，规则同 actionsFor。
import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Card, type CardPick, type FundEvent, type Me, type Req, type ReqEvent } from '../../api';
import { can, day, money, num, reqBadge, today } from '../../ui';
import { t } from '../../i18n';
import { go, goBack } from '../../bridge';
import { useEntry } from '../entry';
import { useIsMobile } from '@/hooks/use-mobile';
import { Loading, Segmented } from '../kit';
import { DataTable } from '../table';
import { PAGE } from '../more';
import { Blank, Btn } from '../split';
import { ListRow, ObjTitle, PrimaryBtn, RunAct, Split, State, TableBar, useFinBar, type FinAct } from './kit';
import { BatchPost } from '../requests/BatchPost';
import { PhoneRow, RowAct } from '../requests/inplace';
import { ReqTable, reqCols } from './Requests';

const KINDS = ['到账', '认领', '预借票', '核销', '下达', '冻结', '回收'];
type Key = 'back' | 'wait' | 'procure' | 'balance' | 'claim' | 'log';
const daysTo = (d: string) => Math.round((Date.parse(day(d)) - Date.parse(today())) / 864e5);

export function FinSchool({ me, arg, query = '' }: { me: Me; arg: string; query?: string }) {
  const finance = can(me, 'ledger.post', 'card.fund'), mobile = useIsMobile(), f = new URLSearchParams(query).get('f') ?? '';
  const { data, error, reload } = useViews<{ reqs: Req[]; cards: CardPick[]; events: FundEvent[]; returns: ReqEvent[]; buys: ReqEvent[]; full: Card[] }>({
    reqs: ['request'], cards: ['card_pick'], events: ['fund_event'], returns: ['request_event', { kind: 'return' }], buys: ['procurement_event'], full: ['card'] });
  const [act, setAct] = useState<FinAct | null>(null);
  // 批量入账占一整页，地址多一个 batch=1（总览「一起入账」也是这个地址）：后退回到原来那一页，勾选还在
  const batch = new URLSearchParams(query).has('batch'), [on, setOn] = useEntry<Set<string>>('school.on', new Set());
  const [done, setDone] = useState('');
  const reqs = data?.reqs ?? [], wait = reqs.filter((r) => r.status === 'at_school'), back = reqs.filter((r) => r.status === 'returned');
  const buys = reqs.filter((r) => r.path && r.stages != null), live = (r: Req) => r.status === 'pending' || r.status === 'committed';
  const doing = buys.filter((r) => live(r) && r.stage! < r.stages!), ready = buys.filter((r) => r.status === 'committed' && r.stage === r.stages);
  const recon = (data?.full ?? []).filter((c) => c.status === 'active'), open = (data?.events ?? []).filter((e) => !e.done);
  const gapOf = (c: Card) => (c.school_available != null ? num(c.avail) - num(c.school_available) : null);
  const off = recon.filter((c) => { const d = gapOf(c); return d == null || Math.abs(d) >= 0.005; }).length;
  const card = new Map((data?.cards ?? []).map((c) => [c.id, c])), byReq = new Map(reqs.map((r) => [r.id, r]));
  const log = data ? [...data.returns.map((e) => ({ ...e, label: t('学校退单') })), ...data.buys.filter((e) => e.kind === '废标' || e.kind === '流标').map((e) => ({ ...e, label: t(e.kind) }))] : [];
  const items: { key: Key; label: string; sub: string; n?: number }[] = [
    { key: 'wait', label: t('学校审核中'), sub: money(wait.reduce((s, r) => s + num(r.amount), 0)), n: wait.length },
    { key: 'back', label: t('学校退回'), sub: t('退回的仍占用额度'), n: back.length },
    { key: 'procure', label: t('采购'), sub: t('进行中 {0} · 待提交学校 {1}', { 0: doing.length, 1: ready.length }), n: doing.length + ready.length },
    { key: 'claim', label: t('认领与核销'), sub: t('到账认领、借票核销'), n: open.length },
    { key: 'balance', label: t('余额对账'), sub: off ? t('{0} 张未回写或不一致', { 0: off }) : t('全部一致'), n: off },
    { key: 'log', label: t('退单与废标'), sub: t('往期记录'), n: log.length },
  ];
  const sel = items.find((x) => x.key === arg) ?? (mobile ? undefined : items[0]);
  const regAct: FinAct = { title: t('登记学校侧记录'), label: t('登记'), hint: t('需后续办理的（例如到账后认领、借票后待款项到账核销）填写待办；未填写待办的仅作为记录。'),
    fields: [{ name: 'card_id', label: t('经费卡'), options: (data?.cards ?? []).map((c): [string, string] => [c.id, `${c.card_no} ${c.name}`]) },
      { name: 'kind', label: t('类型'), options: KINDS.map((k): [string, string] => [k, t(k)]) }, { name: 'event_date', label: t('日期'), type: 'date', value: today() },
      { name: 'amount', label: t('金额（元）'), type: 'number' }, { name: 'todo', label: t('待办（选填）'), required: false }], run: (v) => rpc('add_fund_event', v) };
  const status = data ? t('在途 {0} 张 · 退回 {1} 张', { 0: wait.length, 1: back.length }) : undefined;
  useFinBar({ status, primary: finance && !batch ? <PrimaryBtn onClick={() => setAct(regAct)}>{t('登记')}</PrimaryBtn> : undefined }, [status, finance, data?.cards.length, batch]);
  if (!data) return <Loading error={error} />;

  const bal = (c: Card): FinAct => ({ title: t('回写学校余额：{name}', { name: c.name }), label: t('回写'), hint: t('对照学校财务系统填写。本系统可用 {0}。可用留空时按余额减冻结计算。', { 0: money(c.avail) }),
    fields: [{ name: 'balance', label: t('余额（元）'), type: 'number', value: c.school_balance != null ? String(num(c.school_balance)) : '' }, { name: 'frozen', label: t('冻结（元）'), type: 'number', value: String(num(c.school_frozen)) },
      { name: 'available', label: t('可用（元，选填）'), type: 'number', required: false }], run: (v) => rpc('set_school_balance', { card_id: c.card_id, ...v }) });
  const finish = (e: FundEvent): FinAct => ({ title: t('标记已办'), label: t('标记已办'), fields: [], hint: t('{0} {1} {kind} {2}：{3}', { 0: card.get(e.card_id ?? '')?.name ?? '', 1: day(e.event_date), kind: e.kind, 2: money(e.amount), 3: e.todo ?? '' }), run: () => rpc('finish_fund_event', { id: e.id }) });
  const cardCol = { key: 'card', label: t('经费卡'), wrap: true, wide: true, cell: (r: Req) => card.get(r.card_id ?? '')?.name ?? '—', sort: (r: Req) => card.get(r.card_id ?? '')?.name };
  const eta = { key: 'eta', label: t('预计入账'), right: true, cell: (r: Req) => day(r.eta_date), sort: (r: Req) => day(r.eta_date) };
  const cols = reqCols([cardCol]).filter((c) => !['unit', 'date', 'state'].includes(c.key));
  const seg = (opts: [string, string][], cur: string) => <Segmented value={cur} onChange={(k) => go(`#/requests/school/${sel!.key}?f=${k}`, true)} options={opts} label={sel!.label} className="mb-3 max-md:w-full" />;
  const none = (s: string, action?: ReactNode) => <Blank action={action}>{s}</Blank>;
  // 采购的提醒：晚于单据截止日、已过预计入账日的加粗
  const risk = (r: Req) => { if (!live(r)) return reqBadge(r)[0]; const c = card.get(r.card_id ?? ''), left = daysTo(r.eta_date);
    return c && day(r.eta_date) > day(c.cutoff_date) ? <State tone="alert">{t('晚于单据截止日')}</State> : left < 0 ? <State tone="alert">{t('已过 {0} 天', { 0: -left })}</State> : <State tone="doing">{t('剩余 {left} 天', { left })}</State>; };
  const tools = { me, reload };
  const pane = (): ReactNode => {
    switch (sel?.key) {
      case 'back': return back.length === 0 ? none(t('暂无退回单据。'), <Btn href="#/requests/school/wait">{t('看学校审核中的')}</Btn>) : <ReqTable label={sel.label} rows={back} tools={tools} cols={[...cols, eta]} initial={['eta', 'asc']} />;
      case 'wait': return <>{done && <p role="status" className="mb-3 text-sub">{done}</p>}{wait.length === 0 ? none(t('暂无学校审核中的单据。'), <Btn href="#/requests?f=open">{t('看在途的单据')}</Btn>) : <>{finance && on.size > 0 && <TableBar picked={on.size} onClear={() => setOn(new Set())} batch={<Btn onClick={() => { openBatch(); setDone(''); }}>{t('入账')}</Btn>} />}<ReqTable label={sel.label} rows={wait} tools={tools} cols={[...cols, eta]} initial={['eta', 'asc']} pick={finance ? { on, set: setOn } : undefined} /></>}</>;
      case 'procure': { const k = f === 'ready' || f === 'done' ? f : 'doing', rows = k === 'doing' ? doing : k === 'ready' ? ready : buys.filter((r) => !live(r));
        return <>{seg([['doing', t('进行中 {0}', { 0: doing.length })], ['ready', t('待提交学校 {0}', { 0: ready.length })], ['done', t('已结束')]], k)}
          {rows.length === 0 ? none(k === 'doing' ? t('暂无进行中的采购。') : k === 'ready' ? t('暂无待提交学校的采购。') : t('暂无已结束的采购。'), <Btn href="#/requests">{t('回到单据')}</Btn>)
            : <ReqTable label={sel.label} rows={rows} tools={tools} initial={['eta', 'asc']} cols={[cols[0], { key: 'path', label: t('路径'), cell: (r) => (r.path ? t(r.path) : ''), sort: (r) => r.path }, { key: 'stage', label: t('阶段'), right: true, cell: (r) => `${r.stage} / ${r.stages}`, sort: (r) => r.stage! / r.stages! },
              cardCol, cols.find((c) => c.key === 'amount')!, eta, { key: 'risk', label: t('提醒'), cell: risk, sort: (r) => day(r.eta_date) }]} />}</>; }
      case 'balance': return recon.length === 0 ? none(t('暂无在用的经费卡。'), <Btn href="#/funds">{t('去项目')}</Btn>) : <DataTable page={PAGE} label={sel.label} rows={recon} id={(c) => c.card_id} initial={['card', 'asc']} cols={[
        { key: 'card', label: t('经费卡'), main: true, cell: (c) => <a className="hover:underline" href={`#/funds/cards/${c.card_id}`}>{c.name}</a>, sort: (c) => c.card_no },
        { key: 'avail', label: t('本系统可用'), right: true, cell: (c) => money(c.avail), sort: (c) => num(c.avail) },
        { key: 'sch', label: t('学校可用'), right: true, cell: (c) => (c.school_available != null ? money(c.school_available) : '—'), sort: (c) => (c.school_available != null ? num(c.school_available) : null) },
        { key: 'bal', label: t('学校余额'), right: true, wide: true, cell: (c) => (c.school_balance != null ? money(c.school_balance) : '—'), sort: (c) => (c.school_balance != null ? num(c.school_balance) : null) },
        { key: 'gap', label: t('相差'), right: true, cell: (c) => { const d = gapOf(c); return d == null ? <State tone="wait">{t('未回写')}</State> : Math.abs(d) < 0.005 ? <State tone="done">{t('一致')}</State> : <State tone="alert">{money(d)}</State>; }, sort: gapOf },
        { key: 'on', label: t('回写日'), right: true, wide: true, cell: (c) => day(c.school_synced_at), sort: (c) => c.school_synced_at },
        ...(finance ? [{ key: 'do', label: '', right: true, cell: (c: Card) => <RowAct name={c.name} act={bal(c)} reload={reload} /> }] : []),
      ]} phoneRow={(c) => { const d = gapOf(c); const sub = `${t('本系统可用')} ${money(c.avail)} · ${d == null ? t('未回写') : Math.abs(d) < 0.005 ? t('一致') : t('相差 {0}', { 0: money(d) })}`; return <PhoneRow href={`#/funds/cards/${c.card_id}`} title={c.name} sub={sub} act={finance && <RowAct name={c.name} act={bal(c)} reload={reload} />} />; }} />;
      case 'claim': { const all = f === 'all', rows = all ? data.events : open;
        return <>{seg([['open', t('未办 {0}', { 0: open.length })], ['all', t('全部 {0}', { 0: data.events.length })]], all ? 'all' : 'open')}
          {rows.length === 0 ? none(all ? t('暂无学校侧记录。') : t('暂无未办的认领或核销。'), finance ? <Btn onClick={() => setAct(regAct)}>{t('登记')}</Btn> : undefined) : <DataTable page={PAGE} label={sel.label} rows={rows} id={(e) => e.id} initial={['date', 'desc']} cols={[
            { key: 'todo', label: t('待办'), main: true, cell: (e) => e.todo ?? t(e.kind), sort: (e) => e.todo }, { key: 'kind', label: t('类型'), cell: (e) => t(e.kind), sort: (e) => e.kind },
            { key: 'card', label: t('经费卡'), wrap: true, cell: (e) => card.get(e.card_id ?? '')?.name ?? '—', sort: (e) => card.get(e.card_id ?? '')?.name }, { key: 'amount', label: t('金额'), right: true, cell: (e) => money(e.amount), sort: (e) => num(e.amount) },
            { key: 'date', label: t('日期'), right: true, cell: (e) => day(e.event_date), sort: (e) => day(e.event_date) },
            { key: 'do', label: '', right: true, cell: (e) => (e.done ? <State tone="done">{t('已办')}</State> : finance ? <RowAct name={e.todo ?? t(e.kind)} act={finish(e)} reload={reload} /> : <State tone="wait">{t('未办')}</State>) },
          ]} phoneRow={(e) => <PhoneRow title={e.todo ?? t(e.kind)} sub={`${t(e.kind)} · ${money(e.amount)} · ${day(e.event_date)}${e.done ? ` · ${t('已办')}` : ''}`} act={finance && !e.done && <RowAct name={e.todo ?? t(e.kind)} act={finish(e)} reload={reload} />} />} />}</>; }
      case 'log': return log.length === 0 ? none(t('暂无退单、废标或流标记录。')) : <DataTable page={PAGE} label={sel.label} rows={log} id={(e) => e.id} initial={['at', 'desc']} href={(e) => `#/requests/${e.request_id}`} cols={[
        { key: 'title', label: t('事项'), main: true, cell: (e) => byReq.get(e.request_id)?.title ?? '—', sort: (e) => byReq.get(e.request_id)?.title }, { key: 'kind', label: t('类型'), cell: (e) => e.label, sort: (e) => e.label },
        { key: 'note', label: t('原因'), wrap: true, cell: (e) => e.note ?? '—' }, { key: 'amount', label: t('金额'), right: true, cell: (e) => { const r = byReq.get(e.request_id); return r ? money(r.amount) : '—'; }, sort: (e) => num(byReq.get(e.request_id)?.amount) },
        { key: 'at', label: t('日期'), right: true, cell: (e) => day(e.at), sort: (e) => e.at },
      ]} phone={(e) => ({ title: byReq.get(e.request_id)?.title ?? '—', sub: `${e.label} · ${e.note ?? ''}`, value: day(e.at) })} />;
    }
    return null;
  };
  const list = <nav aria-label={t('入账')} className={mobile ? 'overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]' : 'space-y-0.5'}>{items.map((x) => <ListRow key={x.key} title={x.label} sub={x.sub} value={x.n || undefined} selected={x.key === sel?.key} href={`#/requests/school/${x.key}`} />)}</nav>;
  const openBatch = () => go(`#/requests/school${arg ? `/${arg}` : ''}?batch=1`), closeBatch = () => goBack('#/requests/school');
  // 批量入账占一整页：每行要填日期、金额、凭证号，分栏里放不下
  if (batch) return <div className="mx-auto max-w-[1100px] pb-8"><ObjTitle desk title={on.size ? t('入账 {0} 张', { 0: on.size }) : t('批量入账')} back={{ label: t('学校审核中'), href: '#/requests/school' }} /><BatchPost picked={on} rows={[...(on.size ? wait.filter((r) => on.has(r.id)) : wait)].sort((a, b) => a.eta_date.localeCompare(b.eta_date))} cardName={new Map(data.cards.map((c) => [c.id, c.name]))} onCancel={closeBatch} onDone={(n) => { closeBatch(); setOn(new Set()); setDone(t('已入账 {n} 笔。', { n })); reload(); }} /></div>;
  return (
    <div className="pb-8">
      <Split list={list} open={!!sel && !!arg} detail={sel && <><ObjTitle title={sel.label} back={{ label: t('入账'), href: '#/requests/school' }}
        actions={sel.key === 'wait' && finance && wait.length > 0 ? <span className="contents max-md:[&_button]:min-h-11"><Btn onClick={() => { setOn(new Set()); openBatch(); setDone(''); }}>{t('批量入账')}</Btn></span> : undefined} />{pane()}</>} />
      <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}
