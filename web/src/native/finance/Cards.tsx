// 项目 › 经费卡：可排序的表，一张卡一行；点一行进这张卡的页。地址 /funds/cards、/funds/cards/<卡>（旧地址 /card/<卡> 是同一页）。
// 卡页左边是各节（概况、明细与执行、在途支出、预算变更、考核节点、明细账……），右边是选中那一节；概况是原生的，其余各节是 pages/Card.tsx 原来的组件，流程和权限不变。
// 校准（/funds/ledger）、结清（/funds/settle）也是同一种表。
// 每一格点了就改（fields.tsx），选几张一起改；卡页「概况」一行一样，点哪一行改哪一行，「修改」整表留给一次改很多格的。
import { useRef, useState, type ReactNode } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import { rpc, useViews, type Card, type CardSettleState, type FundProject, type Me, type Node, type SettleCheck, type SettleLine, type Template, type User, type YearActual } from '../../api';
import { CardPage } from '../../pages/Card';
import { cardFields, saveCard } from '../../pages/Admin';
import { cardRisk, nodeState } from '../../pages/Overview';
import { blankCard, fundActs } from '../../pages/Funds';
import { END_RULE, FUND_KIND, can, cardGap, cardGranted, cardTotal, day, money, num, pct, today } from '../../base';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useEntry } from '../entry';
import { Sections } from './Sections';
import { daysTo, fate } from './Funds';
import { BatchLine, type BatchDone } from './cell';
import { CardBatch, CardCell, DangerZone, FactRows, type CardKey } from './fields';
import { LedgerDrop } from './LedgerDrop';
import { NewCard } from './NewCard';
import { soonCards, validCards } from './numbers';
import { SettleNeeds } from './SettleNeeds';
import { type DoAct, ActHost, Acts, Button, type Col, DataTable, Empty, Loading, Note, PAGE, SelectBox, ListRow, SectionHead, Segmented, Stats, Status, TableBar, Page } from '../kit';
import { ObjTitle, useFinBar, useFormPage, useKeep } from './kit';

const RISK: Record<string, string> = { bad: t('滞后'), warn: t('偏慢'), ok: t('正常') };
const cardHref = (c: Card) => `#/funds/cards/${c.card_id}`;
const sumOf = (cs: Card[], k: 'cur' | 'actual' | 'commit' | 'avail') => cs.reduce((s, c) => s + num(c[k]), 0);
const nameCol: Col<Card> = { key: 'name', label: t('经费卡'), main: true, cell: (c) => <>{c.name}<span className="block text-small text-muted-foreground">{c.card_no}</span></>, sort: (c) => c.name };

export function FinCards({ me, arg = '', query = '' }: { me: Me; arg?: string; query?: string }) {
  return /^[0-9a-f-]{36}$/.test(arg) ? <OneCard key={arg} me={me} id={arg} /> : <CardList me={me} f={new URLSearchParams(query).get('f') ?? 'live'} />;
}

// 手机上一张卡：名字和可用额点进去，下面几格点了就改
function PhoneCard({ c, value, sub, cells, may, done, act }: { c: Card; value?: ReactNode; sub?: ReactNode; cells: CardKey[]; may: boolean; done: () => void; act?: ReactNode }) {
  const name: Partial<Record<CardKey, string>> = { settle_date: t('结清日'), cutoff_date: t('单据截止'), received: t('已到账'), granted: t('下达数'), end_rule: t('到期处理'), rule_note: t('备注') };
  return <div className="px-4 py-2"><a href={cardHref(c)} className="flex min-h-11 items-center gap-3"><span className="min-w-0 flex-1"><span className="block text-body">{c.name}</span><span className="block text-small text-muted-foreground">{c.card_no} · {c.year}</span></span><span className="shrink-0 text-sub tabular-nums">{value}</span></a>
    {sub != null && <div className="text-sub">{sub}</div>}
    <div className="grid grid-cols-2 gap-x-4">{cells.map((k) => <div key={k} className="min-w-0 text-sub"><span className="block text-small text-muted-foreground">{name[k]}</span><CardCell c={c} k={k} may={may} done={done} clip /></div>)}</div>{act && <div className="mt-2 flex justify-end">{act}</div>}</div>;
}
// 选几张一起改：选中的、改的结果。手机上先点「选择」才出勾选框
function useBatch(all: Card[], may: (c: Card) => boolean, reload: () => void) {
  const mobile = useIsMobile(), [on, setOn] = useEntry<Set<string>>('card.on', new Set()), [picking, setPicking] = useEntry('card.picking', false), [result, setResult] = useState<BatchDone | null>(null);
  const byId = new Map(all.map((c) => [c.card_id, c])), rows = all.filter((c) => on.has(c.card_id) && may(c)), any = all.some(may);
  return { rows, clear: () => setOn(new Set()), line: result && <BatchLine r={result} onClose={() => setResult(null)} />,
    pick: any ? { on, set: setOn, can: (k: string) => !!byId.get(k) && may(byId.get(k)!), name: (k: string) => byId.get(k)?.name ?? '', phone: picking } : undefined,
    toggle: mobile && any ? <Button onClick={() => { setPicking(!picking); setOn(new Set()); }}>{picking ? t('完成') : t('选择')}</Button> : null,
    bar: <CardBatch rows={rows} done={(r) => { setOn(new Set()); setPicking(false); setResult(r.bad.length ? r : null); reload(); }} /> };
}

function CardList({ me, f }: { me: Me; f: string }) {
  const [kw, setKw] = useKeep('card.kw', ''), [yr, setYr] = useKeep('card.yr', ''), [look, setLook] = useKeep<string>('card.look', 'run'), [adding, setAdding] = useState(false);
  const { data, error, reload } = useViews<{ cards: Card[]; nodes: Node[]; funds: FundProject[] }>({ cards: ['card'], nodes: ['node'], funds: ['fund_project'] });
  const cards = data?.cards ?? [], live = cards.filter((c) => c.status === 'active'), shut = cards.filter((c) => c.status === 'settled'), staff = can(me, 'card.manage'), may = (c: Card) => staff && c.status === 'active';
  const auto = new Set((data?.funds ?? []).filter((p) => p.auto).map((p) => p.id)), loose = cards.filter((c) => auto.has(c.project_id));
  const nodes = (data?.nodes ?? []).filter((n) => live.some((c) => c.card_id === n.card_id)), byId = new Map(cards.map((c) => [c.card_id, c]));
  const status = data ? t('{0} 张在用 · 可用 {1}', { 0: live.length, 1: money(sumOf(live, 'avail')) }) : undefined;
  const valid = validCards(cards, today()), soon = soonCards(cards, today()), run = f === 'live' || f === 'valid' || f === 'soon';
  const pool = f === 'settled' ? shut : f === 'loose' ? loose : f === 'valid' ? valid : f === 'soon' ? soon : live, shown = f === 'valid' || f === 'soon' ? pool : live, cur = sumOf(shown, 'cur'), q = kw.trim().toLowerCase();
  const rows = pool.filter((c) => (!yr || String(c.year) === yr) && (!q || `${c.name} ${c.card_no}`.toLowerCase().includes(q)));
  const batch = useBatch(rows, may, reload);
  useFinBar({ status, primary: staff ? <Button main onClick={() => setAdding(true)}>{t('开经费卡')}</Button> : undefined }, [status]);
  if (!data) return <Loading error={error} />;
  const segs: [string, string][] = [['live', t('在用 {0}', { 0: live.length })], ['settled', t('已结清 {0}', { 0: shut.length })], ...(loose.length || f === 'loose' ? [['loose', t('待归入 {0}', { 0: loose.length })] as [string, string]] : []), ...(f === 'valid' ? [['valid', t('有效期内 {0}', { 0: valid.length })] as [string, string]] : []), ...(f === 'soon' ? [['soon', t('60 天内到期 {0}', { 0: soon.length })] as [string, string]] : []), ['node', t('考核节点 {0}', { 0: nodes.length })]];
  // 登记信息：下达、到账、日期这些要常改的列在一张表里
  const reg = look === 'reg' && f !== 'settled', cell = (k: CardKey, right?: boolean) => (c: Card) => <CardCell c={c} k={k} may={may(c)} done={reload} right={right} clip={k === 'rule_note'} />;
  const dates: Col<Card>[] = [{ key: 'end', label: t('单据截止'), right: true, cell: (c) => (c.status === 'active' ? <CardCell c={c} k="cutoff_date" may={may(c)} done={reload} right face={fate(c)} /> : fate(c)), sort: (c) => day(c.cutoff_date) },
    ...(f === 'settled' ? [] : [{ key: 'settle', label: t('结清日'), right: true, cell: cell('settle_date', true), sort: (c: Card) => c.settle_date }])];
  const cols: Col<Card>[] = reg ? [nameCol, { key: 'year', label: t('年度'), wide: true, cell: (c) => c.year, sort: (c) => c.year }, { key: 'granted', label: t('下达数'), right: true, cell: cell('granted', true), sort: cardGranted }, { key: 'received', label: t('已到账'), right: true, cell: cell('received', true), sort: (c) => (c.received != null ? num(c.received) : null) },
    ...dates, { key: 'rule', label: t('到期处理'), cell: cell('end_rule'), sort: (c) => c.end_rule }, { key: 'note', label: t('备注'), wrap: true, wide: true, cell: cell('rule_note') }]
    : [nameCol, { key: 'year', label: t('年度'), wide: true, cell: (c) => c.year, sort: (c) => c.year },
      { key: 'cur', label: t('预算'), right: true, cell: (c) => money(c.cur), sort: (c) => num(c.cur) }, { key: 'exec', label: t('执行率'), right: true, cell: (c) => pct(num(c.actual), num(c.cur)), sort: (c) => (num(c.cur) ? num(c.actual) / num(c.cur) : 0) },
      { key: 'avail', label: t('可用'), right: true, cell: (c) => <span className="text-foreground">{c.status === 'settled' ? '—' : money(c.avail)}</span>, sort: (c) => num(c.avail) },
      ...(run ? [{ key: 'left', label: t('预计结余'), right: true, wide: true, cell: (c: Card) => money(cardRisk(c).left), sort: (c: Card) => cardRisk(c).left },
        { key: 'risk', label: t('进度'), cell: (c: Card) => { const k = cardRisk(c); return <Status tone={k.level === 'bad' ? 'alert' : k.level === 'warn' ? 'doing' : 'done'}>{RISK[k.level]}</Status>; }, sort: (c: Card) => 'bad warn ok'.indexOf(cardRisk(c).level) }] : []), ...dates];
  return (
    <Page wide inner>
      <Segmented value={f} onChange={(k) => go(k === 'live' ? '#/funds/cards' : `#/funds/cards?f=${k}`, true)} options={segs} label={t('经费卡的范围')} className="mb-3 max-md:w-full" />
      {run && shown.length > 0 && <div className="mb-4"><Stats items={[
        { label: t('可用'), value: money(sumOf(shown, 'avail')), sub: t('预算 − 承诺 − 决算') }, { label: t('已入账 · {0}', { 0: pct(sumOf(shown, 'actual'), cur) }), value: money(sumOf(shown, 'actual')) },
        { label: t('已承诺 · {0}', { 0: pct(sumOf(shown, 'commit'), cur) }), value: money(sumOf(shown, 'commit')) }, { label: t('现行预算'), value: money(cur) }]} /></div>}
      {f !== 'node' && pool.length > 0 && <TableBar picked={batch.rows.length} onClear={batch.clear} batch={batch.bar} search={{ value: kw, onChange: setKw, label: t('搜卡名、卡号') }}>
        {f !== 'settled' && <Segmented value={look} onChange={setLook} label={t('看哪几列')} className="max-md:flex-1" options={[['run', t('执行')], ['reg', t('登记信息')]]} />}
        <SelectBox fill label={t('按年度筛选')} value={yr} onChange={setYr} blank={t('全部年度')} options={[...new Set(pool.map((c) => c.year))].sort((a, b) => b - a).map(String)} />{batch.toggle}</TableBar>}
      {batch.line}
      {f === 'node' ? (nodes.length === 0 ? <Empty action={<Button href="#/funds/cards">{t('看在用的经费卡')}</Button>}>{t('暂无考核节点。节点在经费卡的页里录入。')}</Empty>
        : <DataTable page={PAGE} label={t('考核节点')} rows={nodes} id={(n) => n.node_id} href={(n) => `#/funds/cards/${n.card_id}?s=${encodeURIComponent(t('考核节点'))}`} initial={['date', 'asc']} cols={[
          { key: 'card', label: t('经费卡'), main: true, cell: (n) => byId.get(n.card_id)?.name ?? '—', sort: (n) => byId.get(n.card_id)?.name }, { key: 'date', label: t('节点日'), cell: (n) => day(n.node_date), sort: (n) => n.node_date },
          { key: 'ratio', label: t('要求比例'), right: true, wide: true, cell: (n) => `${(num(n.ratio) * 100).toFixed(0)}%`, sort: (n) => num(n.ratio) }, { key: 'need', label: t('要求金额'), right: true, cell: (n) => money(n.need), sort: (n) => num(n.need) },
          { key: 'fc', label: t('预测'), right: true, cell: (n) => money(n.forecast), sort: (n) => num(n.forecast) }, { key: 'state', label: t('状态'), cell: (n) => { const s = nodeState(n); return <Status tone={s.gap > 0 ? 'alert' : 'done'}>{s.text}</Status>; }, sort: (n) => nodeState(n).gap },
          { key: 'what', label: t('后果'), wrap: true, wide: true, cell: (n) => n.consequence },
        ]} phone={(n) => ({ title: byId.get(n.card_id)?.name ?? '—', sub: `${day(n.node_date)} · ${nodeState(n).text}`, value: money(n.need) })} />)
        : rows.length === 0 && pool.length > 0 ? <Empty action={<Button onClick={() => { setKw(''); setYr(''); }}>{t('清除筛选')}</Button>}>{t('没有符合条件的经费卡。')}</Empty>
        : rows.length === 0 ? <Empty action={staff ? <Button onClick={() => setAdding(true)}>{t('开经费卡')}</Button> : <Button href="#/funds">{t('去项目')}</Button>}>{!can(me, 'read.finance') ? t('暂无本人名下的经费卡。') : t('暂无经费卡。')}</Empty>
          : <DataTable key={reg ? 'reg' : 'run'} page={PAGE} label={t('经费卡')} rows={rows} id={(c) => c.card_id} href={cardHref} initial={['end', 'asc']} pick={batch.pick} cols={cols}
            phone={(c) => ({ title: c.name, sub: <>{c.card_no} · {fate(c)}</>, value: c.status === 'settled' ? '' : money(c.avail) })}
            phoneRow={staff && f !== 'settled' ? (c) => <PhoneCard c={c} value={c.status === 'settled' ? '' : money(c.avail)} cells={reg ? ['granted', 'received', 'cutoff_date', 'settle_date', 'end_rule', 'rule_note'] : ['cutoff_date', 'settle_date']} may={may(c)} done={reload} /> : undefined} />}
      {adding && <NewCard data={{ projects: data.funds, cards }} onClose={() => setAdding(false)} onDone={reload} onNewProject={() => go('#/funds?new=1')} />}
    </Page>
  );
}

// ---------- 一张经费卡 ----------
// 结清（0756）：财务岗提交，中心负责人确认；中心负责人可以直接结清。缺的条件由库里算，页面照写
const askSettle = (c: Card): DoAct => ({ title: t('提交结清 {name}', { name: c.name }), label: t('提交结清'), fields: [{ name: 'note', label: t('说明'), type: 'area', required: false }], run: (v) => rpc('submit_card_settle', { card_id: c.card_id, note: v.note || null }),
  hint: t('提交后由中心负责人确认，确认即结清：各科目的预算、决算和结余固定，这张卡不能再支出。确认前可以撤回。') });
const undoSettle = (c: Card): DoAct => ({ title: t('撤回结清 {name}', { name: c.name }), label: t('撤回结清'), fields: [], run: () => rpc('withdraw_card_settle', { card_id: c.card_id }), hint: t('撤回后这张卡照常在用，办好以后可以再提交。') });
function OneCard({ me, id }: { me: Me; id: string }) {
  const { data, error, reload } = useViews<{ card: Card[]; cards: Card[]; projects: FundProject[]; templates: Template[]; users: User[]; settle: CardSettleState[] }>({ settle: ['card_settle_state', { card_id: id }], card: ['card', { card_id: id }], cards: ['card'], projects: ['fund_project'], templates: ['template'], users: ['users'] }, id);
  const [act, setAct] = useState<DoAct | null>(null);
  const c = data?.card[0], now = today(), staff = can(me, 'card.manage'), editable = staff && c?.status === 'active';
  // 中心负责人：结清；财务岗：提交结清，提交后是撤回。条件没满足的不出按钮，概况里写缺什么
  const ss = data?.settle[0], canSettle = !!c && c.status === 'active' && !!ss && ss.missing.length === 0, direct = can(me, 'card.settle');
  const settle: DoAct | null = c ? { label: t('结清'), title: t('结清经费卡'), danger: true, fields: [], run: () => rpc('settle_card', { card_id: c.card_id }),
    hint: t('{name}。结清后按科目固定预算、决算和结余，该经费卡不得再提交支出。结清后学校仍有出账的，可在「经费结清」页改回未结清（须写明原因；结余已结转到后续经费卡或所属项目已结题的，不能改回）。存在在途支出、在途变更或未入账人员费时不得结清。', { name: c.name }) } : null;
  const status = c ? (c.status === 'settled' ? t('已结清') : t('可用 {0}', { 0: money(c.avail) })) : undefined;
  const page = useFormPage(act, setAct, reload, { label: t('经费卡'), href: `#/funds/cards/${id}` });
  useFinBar({ status, primary: !c || page ? undefined : canSettle && direct ? <Button main onClick={() => setAct(settle)}>{t('结清')}</Button> : staff && !direct && ss?.decision_id ? <Button main onClick={() => setAct(undoSettle(c))}>{t('撤回结清')}</Button> : canSettle && staff ? <Button main onClick={() => setAct(askSettle(c))}>{t('提交结清')}</Button> : undefined },
    [status, canSettle, ss?.decision_id, !!page]);
  if (!data) return <Loading error={error} />;
  const back = { label: t('经费卡'), href: '#/funds/cards' };
  if (!c) return <Empty action={<Button href="#/funds/cards">{t('返回经费卡')}</Button>}>{t('经费卡不存在或无权查看。')}</Empty>;
  const F = fundActs(data, data.projects.filter((p) => !p.auto && p.status === 'active')), proj = data.projects.find((p) => p.id === c.project_id), loose = !!proj?.auto;
  const edit: DoAct = { label: t('保存'), title: t('修改经费卡'), hint: t('负责人、经费性质和科目模板以所属项目为准，请在「项目管理」中修改。'), fields: cardFields(c), run: (v) => saveCard(c, v) };
  const stray: DoAct = { label: t('确认作废'), title: t('作废明细账之外的已入账支出'), danger: true, fields: [], run: () => rpc('void_stray_posted', { card_id: c.card_id }),
    hint: t('将该经费卡上不在学校明细账中的 {stray_n} 笔已入账支出（合计 {0}）作废。作废后不再计入已入账和可用额的计算，记录和留痕保留。', { stray_n: c.stray_n, 0: money(c.stray_amount) }) };
  const total = cardTotal(c), gap = cardGap(c), k = cardRisk(c);
  const cell = (key: CardKey, note?: ReactNode) => <CardCell c={c} k={key} may={editable} done={reload} col="fact" note={note && <span className="block text-small text-muted-foreground">{note}</span>} />;
  // 学校余额按明细核对：上年结转 + 收入明细合计 − 明细账里的支出合计 − 学校已回收
  const hasLedger = num(c.ledger_actual) > 0 || num(c.income) > 0, by = num(c.carried_in) + num(c.income) - num(c.ledger_actual) - num(c.school_recalled), diff = by - num(c.school_balance);
  const dAvail = c.school_available != null ? num(c.avail) - num(c.school_available) : null;
  const check = c.school_synced_at == null ? t('尚未回写学校余额，无法核对。') : hasLedger
    ? `${t('按明细 {0}，学校余额 {1}', { 0: money(by), 1: money(c.school_balance) })}，${Math.abs(diff) < 0.005 ? t('相符') : t('相差 {0}', { 0: money(diff) })}（${day(c.school_synced_at)}）`
      + (num(c.income) <= 0 ? t('。尚无收入明细，请重新导入一次明细账') : Math.abs(diff) >= 0.005 ? t('。学校中途回收过经费的，在「入账」登记一笔回收') : '')
    : `${t('余额 {0}，冻结 {1}，可用 {2}', { 0: money(c.school_balance), 1: money(c.school_frozen), 2: money(c.school_available) })}${dAvail != null && Math.abs(dAvail) >= 0.005 ? `，${t('与本系统可用相差')} ${money(dAvail)}` : ''}（${day(c.school_synced_at)}）`;
  const basics = <>
    <Stats items={[
      { label: c.status === 'settled' ? (num(c.carried_out) > 0 ? t('结清时结转') : t('结清时回收')) : t('可用'), value: money(c.status === 'settled' ? (num(c.carried_out) > 0 ? c.carried_out : c.recalled ?? 0) : c.avail) },
      { label: t('已入账 · {0}', { 0: pct(num(c.actual), total) }), value: money(c.actual) }, { label: t('已承诺'), value: money(c.commit) }, { label: t('预算'), value: money(total), sub: num(c.carried_in) > 0 ? t('含上年结转 {0}', { 0: money(c.carried_in) }) : undefined }]} />
    <SectionHead>{t('基本情况')}</SectionHead>
    {staff && c.status === 'settled' && <Note title={t('已结清，不能再改')} className="mb-3">{t('结清后学校还有出账的，由中心负责人在「结清」页改回未结清，改回后照常能改。')}</Note>}
    <FactRows rows={[
      [t('所属项目'), <>{proj && !loose ? <a className="text-brand hover:underline" href={`#/funds/${proj.id}`}>{proj.name}</a> : t('尚未归入项目')}{staff && proj && !loose && <span className="block text-small text-muted-foreground">{t('负责人、经费性质、科目模板随项目，在项目页改。')}</span>}</>],
      [t('经费卡号'), cell('card_no')], [t('经费卡名称'), cell('name')], [t('下达日'), cell('start_date')],
      [t('单据截止日'), cell('cutoff_date', c.status === 'active' ? (daysTo(c.cutoff_date) >= 0 ? t('时间过了 {0}，还有 {1} 天', { 0: k.timePct, 1: daysTo(c.cutoff_date) }) : t('时间过了 {0}，已过 {1} 天', { 0: k.timePct, 1: -daysTo(c.cutoff_date) })) : undefined)],
      [t('结清日'), cell('settle_date')], [t('到期处理'), cell('end_rule')],
      [t('下达数'), <>{cell('granted', c.granted == null ? t('没单独填，按各科目合计') : undefined)}{gap >= 0.005 && <b className="block font-semibold">{t('尚有 {0} 未分到科目，暂不可支出', { 0: money(gap) })}</b>}</>],
      [t('已到账'), <>{cell('received')}{c.fund_kind === 'horizontal' && num(c.received) < total && <b className="block font-semibold">{t('已下达未到账 {0}，到账前不得支出', { 0: money(total - num(c.received)) })}</b>}</>],
      [t('申请数'), (editable || c.applied != null) && cell('applied')], [t('控制方式'), cell('pooled')], [t('下达优先级'), (editable || c.priority != null) && cell('priority')],
      [t('科目模板'), `${c.template_name}${c.locked ? t('（科目锁定，不得变更预算）') : ''}`], [t('经费性质'), c.fund_kind && FUND_KIND[c.fund_kind]],
      [t('执行进度'), c.status === 'active' && total > 0 && `${k.execPct}。${k.advice}`],
      [t('结清'), c.status === 'active' && ss && <span data-settle="state"><SettleNeeds inline c={c} st={ss} may={editable} done={reload} /></span>],
      [t('结余去向'), c.status === 'settled' && fate(c)], [t('学校余额'), check],
      [t('账外支出'), hasLedger && c.stray_n > 0 && <>{t('{stray_n} 笔已入账支出不在学校明细账中，合计 {0}', { stray_n: c.stray_n, 0: money(c.stray_amount) })}{editable && <span className="mt-2 block"><Button onClick={() => setAct(stray)}>{t('作废这 {stray_n} 笔', { stray_n: c.stray_n })}</Button></span>}</>],
      [t('备注'), (editable || c.rule_note) && cell('rule_note')]]} />
    {staff && blankCard(c) && <DangerZone note={t('只有还没录预算、没有支出的卡能删，删了不能恢复。')}><Button onClick={() => setAct({ ...F.delCardAct(c), run: (v) => F.delCardAct(c).run(v).then(() => go('#/funds/cards', true)) })}>{t('删除这张卡')}</Button></DangerZone>}
  </>;
  if (page) return page;
  return (
    <Page wide inner>
      <div className="max-md:hidden"><ObjTitle desk title={c.name} back={back} sub={[c.card_no, t('{0} 年下达', { 0: c.year }), c.status === 'settled' ? t('已结清') : day(c.cutoff_date) < now ? t('已过单据截止') : t('在用')].join(' · ')} actions={staff ? <CardActs /> : undefined} /></div>
      <Sections label={c.name} back={c.name} first={[{ key: t('概况'), body: <>{staff && <div className="mb-4 flex flex-wrap gap-2 md:hidden"><CardActs /></div>}{basics}</> }]}><CardPage me={me} id={id} parts /></Sections>
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </Page>
  );
  function CardActs() {
    if (!c) return null;
    return <Acts max={4} items={[editable && { label: t('修改'), onClick: () => setAct(edit) }, editable && { label: loose ? t('归入项目') : t('改归属'), onClick: () => setAct(F.moveAct(c)) },
      editable && loose && proj && { label: t('据此新建项目'), onClick: () => setAct(F.projectAct(proj)) }]} />;
  }
}

// ---------- 校准：各卡上次上传学校明细账的时间 ----------
// 校准、结清共用的搜索：按卡名、卡号
const hitCard = (kw: string) => { const q = kw.trim().toLowerCase(); return (c: Card) => !q || `${c.name} ${c.card_no}`.toLowerCase().includes(q); };
const noHit = (clear: () => void) => <Empty action={<Button onClick={clear}>{t('清除筛选')}</Button>}>{t('没有符合条件的经费卡。')}</Empty>;

export function FinLedger({ me }: { me: Me }) {
  const [kw, setKw] = useKeep('ledger.kw', ''), [late, setLate] = useKeep('ledger.late', false);
  const { data, error, reload } = useViews<{ cards: Card[]; funds: FundProject[] }>({ cards: ['card'], funds: ['fund_project'] }), choose = useRef<(() => void) | null>(null), may = can(me, 'ledger.post', 'card.manage');
  const age = (c: Card) => (c.school_synced_at ? Math.floor((Date.parse(today()) - Date.parse(day(c.school_synced_at))) / 864e5) : null);
  const stale = (data?.cards ?? []).filter((c) => c.status === 'active' && (age(c) == null || age(c)! > 30)).length;
  const status = data ? (stale ? t('{0} 张在用的卡超过 30 天没校准', { 0: stale }) : t('在用的卡都在 30 天内校准过')) : undefined;
  useFinBar({ status, primary: may ? <Button main onClick={() => choose.current?.()}>{t('导入明细账')}</Button> : undefined }, [status, may]);
  if (!data) return <Loading error={error} />;
  const fund = new Map(data.funds.map((p) => [p.id, p])), bold = (c: Card) => c.status === 'active' && (age(c) == null || age(c)! > 30);
  const when = (c: Card) => { const a = age(c); return <Status tone={bold(c) ? 'alert' : 'done'}>{a == null ? t('从未校准') : t('{0} 天前', { 0: a })}</Status>; };
  const shown = data.cards.filter((c) => hitCard(kw)(c) && (!late || bold(c)));
  return <Page wide inner>{data.cards.length === 0 ? <Empty action={<Button href="#/funds">{t('去项目')}</Button>}>{t('暂无经费卡。')}</Empty> : <>
    {may && <LedgerDrop cards={data.cards} onDone={reload} open={choose} />}
    <TableBar search={{ value: kw, onChange: setKw, label: t('搜卡名、卡号') }}><SelectBox fill label={t('按校准情况筛选')} value={late ? 'late' : ''} onChange={(v) => setLate(v === 'late')} blank={t('全部经费卡')} options={[['late', t('超过 30 天没校准')]]} /></TableBar>
    {shown.length === 0 ? noHit(() => { setKw(''); setLate(false); }) : <DataTable page={PAGE} label={t('校准')} rows={shown} id={(c) => c.card_id} href={(c) => `${cardHref(c)}${c.status === 'active' ? `?s=${encodeURIComponent(t('导入明细账'))}` : ''}`} initial={['age', 'desc']} cols={[
      nameCol, { key: 'fund', label: t('所属项目'), wrap: true, wide: true, cell: (c) => { const p = fund.get(c.project_id); return p && !p.auto ? p.name : t('尚未归入项目'); }, sort: (c) => fund.get(c.project_id)?.name },
      { key: 'out', label: t('明细账支出'), right: true, cell: (c) => (num(c.ledger_actual) > 0 ? money(c.ledger_actual) : '—'), sort: (c) => num(c.ledger_actual) }, { key: 'in', label: t('收入明细'), right: true, wide: true, cell: (c) => (num(c.income) > 0 ? money(c.income) : '—'), sort: (c) => num(c.income) },
      { key: 'bal', label: t('学校余额'), right: true, cell: (c) => (c.school_balance != null ? money(c.school_balance) : '—'), sort: (c) => (c.school_balance != null ? num(c.school_balance) : null) },
      { key: 'age', label: t('上次校准'), right: true, cell: when, sort: (c) => (c.status === 'settled' ? -1 : age(c) ?? 9999) },
    ]} phone={(c) => ({ title: c.name, sub: c.card_no, value: when(c) })} />}</>}</Page>;
}

// ---------- 结清 ----------
export function FinSettle({ me, query = '' }: { me: Me; query?: string }) {
  const q = new URLSearchParams(query), f = q.get('f') ?? 'due', thisYear = Number(today().slice(0, 4)), year = Number(q.get('y')) || thisYear, may = can(me, 'card.settle'), ask = !may && can(me, 'card.manage');
  const { data, error, reload } = useViews<{ cards: Card[]; years: YearActual[]; checks: SettleCheck[]; lines: SettleLine[]; settle: CardSettleState[] }>({ settle: ['card_settle_state'], cards: ['card'], years: ['year_actual'], checks: ['settle_check'], lines: ['settlement'] });
  const [act, setAct] = useState<DoAct | null>(null);
  const now = today(), live = (data?.cards ?? []).filter((c) => c.status === 'active'), done = (data?.cards ?? []).filter((c) => c.status === 'settled');
  const [kw, setKw] = useKeep('settle.kw', ''), hit = hitCard(kw), due = live.filter(hit), batch = useBatch(f === 'due' ? due : [], () => can(me, 'card.manage'), reload);
  const check = new Map((data?.checks ?? []).map((x) => [x.card_id, x]));
  const blockers = (c: Card) => { const x = check.get(c.card_id); return [x?.open_requests && t('{open_requests} 笔支出未结', { open_requests: x.open_requests }), x?.open_changes && t('{open_changes} 笔调整办理中', { open_changes: x.open_changes }), x?.open_staff && t('{open_staff} 条人员费未入账', { open_staff: x.open_staff })].filter(Boolean).join(t('，')); };
  const reached = (c: Card) => !!c.settle_date && day(c.settle_date) <= now, ready = (c: Card) => reached(c) && !blockers(c), n = live.filter(ready).length;
  const status = data ? (n ? t('{0} 张可以结清', { 0: n }) : t('没有到结清日的经费卡')) : undefined;
  useFinBar({ status }, [status]);
  if (!data) return <Loading error={error} />;
  const settle = (c: Card): DoAct => ({ title: t('结清 {name}', { name: c.name }), label: t('确认结清'), danger: true, fields: [], run: () => rpc('settle_card', { card_id: c.card_id }),
    hint: t('结清后各科目的预算、决算和结余即固定，该经费卡不得再提交支出和调整。结余 {0} 按「{1}」处理{2}。', { 0: money(num(c.cur) - num(c.actual)), 1: END_RULE[c.end_rule], 2: c.end_rule === 'carry' ? t('，按科目带入该项目下一年的经费卡') : t('，记为回收数') }) });
  const reopen = (c: Card): DoAct => ({ title: t('改回未结清 {name}', { name: c.name }), label: t('改回未结清'), fields: [{ name: 'note', label: t('原因') }], run: (v) => rpc('reopen_card', { card_id: c.card_id, note: v.note }),
    hint: t('用于结清后学校仍有出账的经费卡。改回后撤销结清记录和回收数，可继续补登在途支出、导入明细账；待学校出完账后重新结清。') });
  const stOf = new Map(data.settle.map((x) => [x.card_id, x])), sent = (c: Card) => !!stOf.get(c.card_id)?.decision_id;
  // 这一行能办的：中心负责人结清；财务岗提交结清，提交后可以撤回
  const doing = (c: Card): [string, DoAct] | null => (may ? (ready(c) ? [t('结清'), settle(c)] : null) : !ask ? null : sent(c) ? [t('撤回结清'), undoSettle(c)] : ready(c) ? [t('提交结清'), askSettle(c)] : null);
  const edit = can(me, 'card.manage'), tone = (c: Card) => (sent(c) ? 'wait' as const : !c.settle_date || blockers(c) ? 'alert' as const : reached(c) ? 'wait' as const : 'doing' as const);
  const needs = (c: Card) => <Status tone={tone(c)}><SettleNeeds c={c} st={stOf.get(c.card_id)} check={check.get(c.card_id)} may={edit} done={reload} /></Status>;
  const rank = (c: Card) => (ready(c) ? 0 : reached(c) ? 1 : c.settle_date ? 2 : 3);
  const line = (c: Card) => { const ls = data.lines.filter((l) => l.card_id === c.card_id), s = (k: 'budget' | 'actual' | 'balance') => ls.reduce((x, l) => x + num(l[k]), 0); return { on: ls[0]?.settled_on, budget: s('budget'), actual: s('actual'), balance: s('balance') }; };
  const years = [...new Set([thisYear, ...data.years.map((y) => y.year)])].sort((a, b) => b - a), inYear = new Map(data.years.filter((y) => y.year === year).map((y) => [y.card_id, num(y.actual)]));
  // 年度表只列这一年内存续的卡
  const rows = data.cards.filter((c) => Number(day(c.start_date).slice(0, 4)) <= year && (inYear.has(c.card_id) || c.status === 'active' || Number(day(c.cutoff_date).slice(0, 4)) >= year));
  return (
    <Page wide inner>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented value={f} onChange={(k) => go(k === 'due' ? '#/funds/settle' : `#/funds/settle?f=${k}`, true)} options={[['due', t('待结清 {0}', { 0: live.length })], ['done', t('已结清 {0}', { 0: done.length })], ['year', t('年度汇总')]]} label={t('结清的分段')} className="max-md:w-full md:min-w-56" />
        {f === 'year' && years.length > 1 && <Segmented value={String(year)} onChange={(y) => go(`#/funds/settle?f=year&y=${y}`, true)} options={years.slice(0, 5).map((y): [string, string] => [String(y), String(y)])} label={t('年度')} className="md:ml-auto" />}
      </div>
      {(f === 'due' ? live : f === 'done' ? done : rows).length > 0 && <TableBar picked={batch.rows.length} onClear={batch.clear} batch={batch.bar} search={{ value: kw, onChange: setKw, label: t('搜卡名、卡号') }}>{batch.toggle}</TableBar>}
      {batch.line}
      {(f === 'due' ? live : f === 'done' ? done : rows).length > 0 && !(f === 'due' ? live : f === 'done' ? done : rows).some(hit) ? noHit(() => setKw('')) : f === 'due' ? (live.length === 0 ? <Empty action={<Button href="#/funds">{t('去项目')}</Button>}>{t('没有在用的经费卡。')}</Empty> : <DataTable page={PAGE} label={t('待结清')} rows={due} id={(c) => c.card_id} href={cardHref} initial={['on', 'asc']} pick={batch.pick} cols={[
        nameCol, { key: 'on', label: t('结清日'), cell: (c) => <CardCell c={c} k="settle_date" may={edit} done={reload} />, sort: (c) => c.settle_date }, { key: 'cut', label: t('单据截止'), wide: true, cell: (c) => <CardCell c={c} k="cutoff_date" may={edit} done={reload} />, sort: (c) => day(c.cutoff_date) },
        { key: 'rule', label: t('到期处理'), wide: true, cell: (c) => <CardCell c={c} k="end_rule" may={edit} done={reload} />, sort: (c) => c.end_rule },
        { key: 'avail', label: t('可用'), right: true, cell: (c) => money(c.avail), sort: (c) => num(c.avail) }, { key: 'state', label: t('结清前待办'), wrap: true, cell: needs, sort: rank },
        ...(may || ask ? [{ key: 'do', label: '', right: true, cell: (c: Card) => { const d = doing(c); return d ? <Button size="sm" onClick={() => setAct(d[1])}>{d[0]}</Button> : ''; } }] : []),
      ]} phone={(c) => ({ title: c.name, sub: `${c.card_no} · ${c.settle_date ? day(c.settle_date) : t('没设结清日')}`, value: money(c.avail) })} phoneRow={(c) => { const d = doing(c); return <PhoneCard c={c} value={money(c.avail)} sub={needs(c)} cells={['settle_date', 'end_rule']} may={edit} done={reload} act={d && <Button onClick={() => setAct(d[1])}>{d[0]}</Button>} />; }} />)
        : f === 'done' ? (done.length === 0 ? <Empty action={<Button href="#/funds/settle">{t('看待结清的')}</Button>}>{t('暂无已结清的经费卡。')}</Empty> : <DataTable page={PAGE} label={t('已结清')} rows={done.filter(hit)} id={(c) => c.card_id} href={cardHref} initial={['on', 'desc']} cols={[
          nameCol, { key: 'on', label: t('结清日期'), cell: (c) => day(line(c).on), sort: (c) => line(c).on }, { key: 'budget', label: t('预算'), right: true, wide: true, cell: (c) => money(line(c).budget), sort: (c) => line(c).budget },
          { key: 'actual', label: t('决算'), right: true, cell: (c) => money(line(c).actual), sort: (c) => line(c).actual }, { key: 'bal', label: t('结余'), right: true, cell: (c) => money(line(c).balance), sort: (c) => line(c).balance }, { key: 'to', label: t('结余去向'), wrap: true, wide: true, cell: fate },
          ...(may ? [{ key: 'do', label: '', right: true, cell: (c: Card) => (num(c.carried_out) === 0 ? <Button size="sm" onClick={() => setAct(reopen(c))}>{t('改回未结清')}</Button> : '') }] : []),
        ]} phoneRow={(c) => <ListRow title={c.name} href={cardHref(c)} sub={<>{day(line(c).on)} · {fate(c)}</>}>{may && num(c.carried_out) === 0 && <Button onClick={() => setAct(reopen(c))}>{t('改回未结清')}</Button>}</ListRow>} />)
          : rows.length === 0 ? <Empty>{t('该年度暂无经费卡。')}</Empty> : <><DataTable page={PAGE} label={t('年度汇总')} rows={rows.filter(hit)} id={(c) => c.card_id} href={cardHref} initial={['year', 'desc']} cols={[
            nameCol, { key: 'cur', label: t('现行预算'), right: true, cell: (c) => money(c.cur), sort: (c) => num(c.cur) }, { key: 'year', label: t('{0} 年决算', { 0: year }), right: true, cell: (c) => money(inYear.get(c.card_id) ?? 0), sort: (c) => inYear.get(c.card_id) ?? 0 },
            { key: 'all', label: t('累计决算'), right: true, wide: true, cell: (c) => money(c.actual), sort: (c) => num(c.actual) }, { key: 'exec', label: t('累计执行率'), right: true, wide: true, cell: (c) => pct(num(c.actual), num(c.cur)), sort: (c) => (num(c.cur) ? num(c.actual) / num(c.cur) : 0) },
            { key: 'commit', label: t('承诺'), right: true, wide: true, cell: (c) => money(c.commit), sort: (c) => num(c.commit) }, { key: 'avail', label: t('可用'), right: true, cell: (c) => (c.status === 'settled' ? t('已结清') : money(c.avail)), sort: (c) => num(c.avail) },
          ]} phone={(c) => ({ title: c.name, sub: t('预算 {0}', { 0: money(c.cur) }), value: money(inYear.get(c.card_id) ?? 0) })} />
            <p className="mt-2 px-1 text-small text-muted-foreground tabular-nums">{t('合计：预算 {0}，{1} 年决算 {2}，累计决算 {3}，承诺 {4}', { 0: money(sumOf(rows.filter(hit), 'cur')), 1: year, 2: money(rows.filter(hit).reduce((s, c) => s + (inYear.get(c.card_id) ?? 0), 0)), 3: money(sumOf(rows.filter(hit), 'actual')), 4: money(sumOf(rows.filter(hit), 'commit')) })}</p></>}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </Page>
  );
}
