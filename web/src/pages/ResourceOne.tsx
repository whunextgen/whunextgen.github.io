import { useState, type ReactNode } from 'react';
import { saveEdit } from '../finedit';
import { rpc, useViews, type Allocation, type Me, type Resource, type ResourceRequest, type ResourceStock } from '../api';
import { can, day, money, num, today, type Field } from '../base';
import { ActHost, Bar, Button, Empty, Foot, Loading, Status, Table, Tag, toneOf, useCut } from '../native/kit';
import { RES_REQ, SecPages, qty, type Sec } from './Resource';
import { t, tn } from '../i18n';

const Sub = ({ children }: { children: ReactNode }) => <span className="mt-1 block text-small text-muted-foreground">{children}</span>;
const LINK = 'hover:text-brand hover:underline';

// 资源页的各节：一项接口额度或资产从入库、分配、使用到回收的全过程。页头和概况由 native/finance/ResOne.tsx 写，经 first 传进来。
// 申领的批准和分发在「资源调配」，入库、直接分配、收回和盘点在「资产盘点」
export function ResourceOne({ me, id, first }: { me: Me; id: string; first: Sec }) {
  const cut = useCut();
  const [act, setAct] = useState<{ title: string; hint: string; label: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> } | null>(null);
  const { data, error, reload } = useViews<{ res: Resource[]; allocs: Allocation[]; stock: ResourceStock[]; reqs: ResourceRequest[] }>({
    res: ['resource', { id }], allocs: ['allocation', { resource_id: id }], stock: ['resource_stock', { resource_id: id }], reqs: ['resource_request', { resource_id: id }],
  }, id);
  if (!data) return <Loading error={error} />;
  const r = data.res[0];
  if (!r) return <Empty>{t('该资源不存在或无权查看。')}</Empty>;
  const staff = can(me, 'read.resource');
  const cur = data.allocs.filter((a) => a.current).sort((a, b) => a.user_name.localeCompare(b.user_name, 'zh'));
  const past = data.allocs.filter((a) => !a.current).sort((a, b) => (b.returned_on ?? b.to_date ?? '').localeCompare(a.returned_on ?? a.to_date ?? ''));
  const stock = [...data.stock].sort((a, b) => b.received_on.localeCompare(a.received_on));
  const reqs = [...data.reqs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const reqCut = cut(reqs, '申领'), stockCut = cut(stock, '入库'), pastCut = cut(past, '回收'), much = r.kind === 'api' ? t('额度') : t('数量');
  const span = (a: Allocation, end = '') => <span className="whitespace-nowrap">{day(a.from_date)}{a.to_date ? t(' 至 {0}', { 0: day(a.to_date) }) : end}</span>;
  return <>
    <SecPages label={r.name} back={r.name} secs={[first,
      { key: t('当前分配'), sub: <>{cur.length} {t('人')}</>, body: <>
        {cur.length === 0 ? <Empty>{t('当前没有分配给任何人。')}</Empty> : <Table stack label={t('当前分配')} align={['l', 'r']} head={[t('持有人'), much, t('使用'), t('起止'), t('说明')]}
          rows={cur.map((a) => { const q = num(a.quota ?? 0), u = num(a.used ?? 0); return [a.user_name, qty(a.quota, r.unit),
            r.kind === 'api' && q > 0 ? <span className="block min-w-40"><Bar value={u} max={q} label={t('已使用 {0}', { 0: qty(String(u), r.unit) })} /><Sub>{t('已使用 {0}', { 0: qty(String(u), r.unit) })}{t('，')}{t('剩余 {0}', { 0: qty(String(q - u), r.unit) })}</Sub></span> : a.asset_no ? t('资产编号 {asset_no}', { asset_no: a.asset_no }) : '—',
            span(a, t(' 起')), [a.location, a.note].filter(Boolean).join(' · ') || '—']; })} />}
        {staff && <Foot className="[&_a]:text-brand [&_a]:hover:underline">{tn('申领的批准和分发在「{0}」办理；入库、直接分配、调整和收回、盘点在「{1}」办理。', { 0: <a href="#/resource/pool">{t('资源 › 调配')}</a>, 1: <a href="#/resource/stock">{t('资源 › 盘点')}</a> })}</Foot>}</> },
      { key: t('申领记录'), sub: <>{reqs.length} {t('笔')}</>, body: reqs.length === 0 ? <Empty>{t('暂无申领记录。')}</Empty> : <>
        <Table stack label={t('申领记录')} align={['l', 'l', 'l', 'r']} head={[t('申请人'), t('提交日期'), t('研究单元'), t('申领'), t('用途'), t('状态')]}
          rows={reqCut.list.map((q) => [q.requester_name, <span className="whitespace-nowrap">{day(q.created_at)}</span>, q.project_name ?? '—', qty(q.amount, q.unit), q.purpose, <Status tone={toneOf(RES_REQ[q.status][1])}>{RES_REQ[q.status][0]}</Status>])} />{reqCut.more}</> },
      // 期初余额（0170）：旧门户、往年充值剩下的，按平台后台余额录一次；外币计价的填折算汇率，申请和发放按该单位
      staff && { key: t('入库记录'), sub: <>{stock.length} {t('次')}</>, actions: can(me, 'resource.manage') && r.kind === 'api' ? <>
          {!stock.some((s) => s.source === 'opening') && <Button onClick={() => setAct({ title: t('录入期初余额：{name}', { name: r.name }), label: t('录入'),
              hint: t('按平台后台显示的账户余额录一次，作为这项额度的期初库存，之后的充值按支出入库。平台按美元等外币计价的，计价单位填该外币并填折算汇率（1 单位合多少元，按市场汇率），之后的申请、批准、发放和密钥额度都按这个单位；和课题预算比时按汇率折人民币。已有在办申请或在用额度的，不能改计价单位。'),
              fields: [{ name: 'qty', label: t('平台账户余额'), type: 'number' }, { name: 'unit', label: t('计价单位（如 美元、元）'), value: r.unit && r.unit !== 'CNY' ? r.unit : t('美元') }, { name: 'fx', label: t('折算汇率：1 单位合多少元（人民币计价的留空）'), type: 'number', required: false },
                { name: 'on', label: t('截至日期'), type: 'date', value: today() }, { name: 'note', label: t('来源（如：旧门户充值和 11-26 入账的充值，截至平台后台余额）') }],
              run: (v) => rpc('stock_opening', { resource: r.id, qty: v.qty, on: v.on, unit: v.unit, fx: v.fx || null, note: v.note }) })}>{t('录入期初余额')}</Button>}
          {r.fx_rate != null && <Button onClick={() => setAct({ title: t('更新折算汇率：{name}', { name: r.name }), label: t('保存'), hint: t('现行 1 {unit} = {0} 元。按市场汇率更新，只影响此后和课题预算的折算。', { unit: r.unit, 0: num(r.fx_rate) }),
              fields: [{ name: 'fx', label: t('1 {unit} 合多少元', { unit: r.unit }), type: 'number', value: String(num(r.fx_rate)) }], run: (v) => saveEdit('resource', r.id, { fx_rate: String(num(r.fx_rate)) }, { fx_rate: v.fx }) })}>{t('更新汇率')}</Button>}</> : undefined,
        body: stock.length === 0 ? <Empty>{t('暂无入库记录。')}</Empty> : <>
        <Table stack label={t('入库记录')} align={['l', 'r', 'r']} head={[t('入库日期'), t('数量'), t('单价'), t('供应方'), t('出资'), t('说明')]}
          rows={stockCut.list.map((s) => [<span className="whitespace-nowrap">{day(s.received_on)}</span>, qty(s.qty, r.unit), s.unit_price != null ? money(s.unit_price) : '—', s.supplier ?? '—',
            <>{s.source === 'opening' ? <Tag>{t('期初余额')}</Tag> : s.expense_request_id ? <a className={LINK} href={`#/req/${s.expense_request_id}`}>{s.project_name ?? t('支出申请')}{s.line_purpose ? ` · ${s.line_purpose}` : ''}</a> : s.project_name ?? '—'}
              {s.unit_id && <Sub>{t('在用：{0} {1}', { 0: s.unit_code ?? '', 1: s.unit_name ?? '' })}</Sub>}</>, s.note ?? '—'])} />{stockCut.more}</> },
      past.length > 0 && { key: t('已回收的分配'), sub: <>{past.length} {t('次')}</>, body: <>
        <Table stack label={t('已回收的分配')} align={['l', 'r']} head={[t('持有人'), much, t('起止'), t('回收日期')]} rows={pastCut.list.map((a) => [a.user_name, qty(a.quota, r.unit), span(a), a.returned_on ? day(a.returned_on) : '—'])} />{pastCut.more}</> },
    ]} />
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </>;
}
