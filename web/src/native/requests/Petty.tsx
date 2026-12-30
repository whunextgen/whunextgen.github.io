// 单据 › 备用金（12-31 起取消，不再受理；以前的记录还能打开、核销）：电脑上是可排序的表，一笔一行；点一行进这一笔的页。地址 /requests/petty、/requests/petty/<备用金>（旧地址 /petty/<备用金> 是同一页）。
// 驳回、核销在行里就地办（inplace.tsx）。视图、rpc（decide_petty_cash、settle_petty_cash）与文字同 pages/Petty.tsx
import { useState } from 'react';
import { useViews, type Me, type PettyCash, type Req } from '../../api';
import { day, money, num, today } from '../../base';
import { t, tn } from '../../i18n';
import { topicHref } from '../../nav';
import { go } from '../../bridge';
import { useIsMobile } from '@/hooks/use-mobile';

import { DoSheet, RowAct } from './inplace';
import { decide, pettyDo } from './pettyActs';
import { type DoAct, ActHost, Acts, Button, DataTable, Empty, Facts, Loading, notify, PAGE, SelectBox, ListRow, Segmented, Status, TableBar, Timeline, type Tone, Page } from '../kit';
import { ObjTitle, useFinBar, useKeep } from '../finance/kit';

const PETTY: Record<PettyCash['status'], string> = { pending: t('待审批'), approved: t('已领用，待核销'), settled: t('已核销'), rejected: t('已驳回'), withdrawn: t('已撤回') };
const PTONE: Record<PettyCash['status'], Tone> = { pending: 'wait', approved: 'doing', settled: 'done', rejected: 'off', withdrawn: 'off' };
const days = (from: string) => Math.max(0, Math.floor((Date.parse(today()) - Date.parse(day(from))) / 864e5));

export function NativePetty({ me, only, query = '' }: { me: Me; only?: string; query?: string }) {
  const mobile = useIsMobile(), all = new URLSearchParams(query).get('f') === 'all';
  const { data, error, reload } = useViews<{ rows: PettyCash[]; reqs: Req[] }>({ rows: ['petty_cash'], reqs: ['request'] });
  const [act, setAct] = useState<DoAct | null>(null), [kw, setKw] = useKeep('petty.kw', ''), [st, setSt] = useKeep('petty.st', '');
  const rows = data?.rows ?? [], r = only ? rows.find((x) => x.id === only) : undefined;
  const open = rows.filter((x) => x.status === 'pending' || x.status === 'approved'), out = rows.filter((x) => x.status === 'approved');
  const year = today().slice(0, 4);
  const settled = rows.filter((x) => x.status === 'settled' && day(x.settled_on).startsWith(year));
  const sum = (list: PettyCash[], k: 'amount' | 'spent' = 'amount') => list.reduce((s, r) => s + num(r[k]), 0);
  const reqs = data?.reqs ?? [];
  // 一笔能办的：第一个是主操作，放工具栏末端
  const actsOf = (x: PettyCash): DoAct[] => [
    ...((d) => (d ? [d.main, ...d.turns] : []))(pettyDo(me, x, reqs)),
    ...(x.status === 'pending' && x.requested_by === me.id ? [decide(x, 'withdraw')] : []),
  ];
  const acts = r ? actsOf(r) : [], main = acts.find((a) => !a.danger && a.label !== t('修改'));
  const status = !data ? undefined : r ? PETTY[r.status] : t('在途 {0} 笔 · 已领用 {1}', { 0: open.length, 1: money(sum(out)) });
  useFinBar({ status, primary: only ? main && <Button main onClick={() => setAct(main)}>{main.label}</Button> : undefined }, [status, only, r?.status, main?.label, !!data]);
  if (!data) return <Loading error={error} />;
  const host = act && act.label === t('核销') ? <DoSheet act={act} onClose={() => setAct(null)} onDone={() => { notify.ok(t('已办：{0}', { 0: act.title })); reload(); }} /> : <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />;

  if (only) {
    if (!r) return <Empty action={<Button href="#/requests/petty">{t('返回备用金')}</Button>}>{t('该笔备用金不存在或无权查看。')}</Empty>;
    const amt = num(r.amount), spent = r.spent != null ? num(r.spent) : null, dead = r.status === 'rejected' || r.status === 'withdrawn';
    const at = r.status === 'pending' ? 2 : r.status === 'approved' ? 4 : 5;
    const link = 'text-brand hover:underline';
    return (
      <Page wide inner>
        <ObjTitle desk title={r.purpose} back={{ label: t('备用金'), href: '#/requests/petty' }} value={money(spent != null ? spent : amt)}
          sub={[PETTY[r.status], r.status === 'approved' && tn('已领用 {0} 天', { 0: days(r.decided_at ?? r.created_at) })].filter(Boolean).join(' · ')}
          actions={<span className="contents max-md:[&_button]:min-h-11"><Acts items={acts.filter((a) => a !== main).map((a) => ({ label: a.label, onClick: () => setAct(a) }))} /></span>} />
        <div className="grid items-start gap-x-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
          <Facts rows={[
            [t('申请人'), r.requester_name], [t('预算行'), <a className={link} href={topicHref(r.project_id ?? '', 'budget')}>{r.project_name ?? r.project_code}{r.line_purpose ? ` · ${r.line_purpose}` : ''}</a>],
            [t('领用'), money(amt)], [t('实际支出'), spent != null && money(spent)], [t('退回'), spent != null && money(amt - spent)],
            [t('审批'), r.decided_by_name && `${r.decided_by_name}${r.decide_note ? t('：{decide_note}', { decide_note: r.decide_note }) : ''}`], [t('核销说明'), r.settle_note],
            [t('支出申请'), r.expense_request_id && <a className={link} href={`#/requests/${r.expense_request_id}`}>{t('查看')}</a>]]} />
          {!dead && <Timeline className={mobile ? 'mt-6 px-1' : 'pt-2'} items={[
            { label: t('{requester_name} 提交', { requester_name: r.requester_name }), at: day(r.created_at) }, { label: t('中心负责人审批'), at: r.decided_at ? day(r.decided_at) : undefined },
            { label: t('领用，占用预算行'), at: r.decided_at ? day(r.decided_at) : undefined }, { label: t('凭票据核销，未用退回'), at: r.settled_on ? day(r.settled_on) : undefined },
          ].map((x, i) => ({ ...x, state: i + 1 < at ? 'done' as const : i + 1 === at ? 'now' as const : 'todo' as const }))} />}
        </div>
        {host}
      </Page>
    );
  }
  const pool = all ? rows : open, q = kw.trim().toLowerCase();
  const shown = pool.filter((x) => (!st || PETTY[x.status] === st) && (!q || [x.purpose, x.requester_name, x.project_code, x.line_purpose].join(' ').toLowerCase().includes(q)));
  const rowAct = (x: PettyCash) => { const d = pettyDo(me, x, reqs); return d && <RowAct name={x.purpose} act={d.main} turns={d.turns} reload={reload} />; };
  const doing = shown.some((x) => pettyDo(me, x, reqs));
  return (
    <Page wide inner>
      <TableBar seg={<Segmented value={all ? 'all' : 'open'} onChange={(k) => { setSt(''); go(`#/requests/petty${k === 'all' ? '?f=all' : ''}`, true); }} options={[['open', t('在途 {0}', { 0: open.length })], ['all', t('全部 {0}', { 0: rows.length })]]} label={t('备用金的范围')} className="max-md:w-full md:min-w-56" />} search={pool.length ? { value: kw, onChange: setKw, label: t('搜用途、申请人、课题') } : undefined}>
        {pool.length > 0 && <SelectBox fill label={t('按状态筛选')} value={st} onChange={setSt} blank={t('全部状态')} options={[...new Set(pool.map((x) => PETTY[x.status]))]} />}
      </TableBar>
      {shown.length === 0 && pool.length > 0 ? <Empty action={<Button onClick={() => { setKw(''); setSt(''); }}>{t('清除筛选')}</Button>}>{t('没有符合条件的备用金。')}</Empty> : shown.length === 0 ? <Empty>{all ? t('暂无备用金申请。') : t('暂无在途备用金。')}</Empty> : <>
        <DataTable page={PAGE} label={t('备用金')} rows={shown} id={(x) => x.id} href={(x) => `#/requests/petty/${x.id}`} initial={['date', 'desc']} cols={[
          { key: 'purpose', label: t('用途'), main: true, cell: (x) => x.purpose, sort: (x) => x.purpose }, { key: 'who', label: t('申请人'), cell: (x) => x.requester_name, sort: (x) => x.requester_name },
          { key: 'line', label: t('预算行'), wrap: true, wide: true, cell: (x) => [x.project_code, x.line_purpose].filter(Boolean).join(' · '), sort: (x) => x.project_code },
          { key: 'amount', label: t('领用'), right: true, cell: (x) => <span className="text-foreground">{money(x.amount)}</span>, sort: (x) => num(x.amount) },
          { key: 'spent', label: t('实际支出'), right: true, wide: true, cell: (x) => (x.spent != null ? money(x.spent) : '—'), sort: (x) => (x.spent != null ? num(x.spent) : null) },
          { key: 'state', label: t('状态'), cell: (x) => <Status tone={PTONE[x.status]}>{PETTY[x.status]}</Status>, sort: (x) => x.status }, { key: 'date', label: t('提交日期'), right: true, cell: (x) => day(x.created_at), sort: (x) => x.created_at },
          ...(doing ? [{ key: 'do', label: '', right: true, cell: (x: PettyCash) => rowAct(x) ?? '' }] : []),
        ]} phone={(x) => ({ title: x.purpose, sub: `${x.requester_name} · ${PETTY[x.status]}`, value: money(x.amount) })}
          phoneRow={doing ? (x) => { const a = rowAct(x), href = `#/requests/petty/${x.id}`, sub = `${x.requester_name} · ${PETTY[x.status]}`; return a ? <ListRow href={href} title={x.purpose} sub={`${money(x.amount)} · ${sub}`}>{a}</ListRow> : <ListRow href={href} title={x.purpose} sub={sub} value={money(x.amount)} />; } : undefined} />
        {all && settled.length > 0 && <p className="mt-2 px-1 text-small text-muted-foreground tabular-nums">{t('{year} 年已核销', { year })} {money(sum(settled, 'spent'))}</p>}</>}
      {host}
    </Page>
  );
}
