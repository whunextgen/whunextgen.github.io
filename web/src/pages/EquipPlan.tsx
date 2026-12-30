import { rpc, useViews, type BudgetCategory, type BudgetLine, type LineItem, type Me, type Project, type Resource } from '../api';
import { saveEdit } from '../finedit';
import { can, day, money, num } from '../base';
import { Button, Empty, SectionHead, Status, TableBox } from '../native/kit';
import { t } from '../i18n';
import type { Act } from './Caps';

// 设备行的资源计划（0313）：一条设备行写明买什么、几件、单价、预计哪个研究单元用；到货后记在课题的资产上。
// 课题负责人（含上级课题负责人）、财务岗、资源管理岗能改，年度决算前、没到货的项都能改；合计超过核定数只提示。
// 资源管理岗在这里按已批准的支出申请登记到货（receive_line_item），这一项随即「已到货」。
export const planOver = (total: number, cap: number) => total > cap + 0.005;
export const capOf = (l: { fixed: string | null; applied?: string | null; declared?: string }) => num(l.fixed ?? l.applied ?? l.declared ?? 0);

type Draft = { id?: string; resource_id?: string | null; name: string; spec?: string | null; qty: string | number; unit_price: string | number; unit_id?: string | null; note?: string | null };
const toDraft = (i: LineItem): Draft => ({ id: i.id, resource_id: i.resource_id, name: i.name, spec: i.spec, qty: num(i.qty), unit_price: num(i.unit_price), unit_id: i.unit_id, note: i.note });

export function EquipPlan({ me, topic, year, stage, lines, cats, units, canOwn, setAct, reload }: {
  me: Me; topic: Project; year: number; stage: string; lines: BudgetLine[]; cats: BudgetCategory[]; units: Project[];
  canOwn: (l: BudgetLine) => boolean; setAct: (a: Act) => void; reload: () => void;
}) {
  const { data, reload: again } = useViews<{ items: LineItem[]; res: Resource[] }>({ items: ['line_item', { year: String(year) }], res: ['resource'] }, String(year));
  const asset = new Set(cats.filter((c) => c.asset).map((c) => c.id));
  const mine = new Set([topic.id, ...units.map((u) => u.id)]);
  const rows = lines.filter((l) => l.year === year && asset.has(l.category_id) && mine.has(l.project_id));
  if (rows.length === 0) return null;
  const items = (data?.items ?? []).filter((i) => rows.some((l) => l.id === i.line_id)).sort((a, b) => a.sort - b.sort);
  const staff = can(me, 'budget.compile') || can(me, 'resource.manage');
  const receiver = can(me, 'resource.manage');
  const open = stage !== 'closed';
  const done = () => { again(); reload(); };
  const assets = (data?.res ?? []).filter((r) => r.kind === 'asset' && r.active);
  const unitOpts = units.filter((u) => u.active).map((u): [string, string] => [u.id, `${u.code} ${u.name}`]);
  // 合计超过核定数只提示：保存后这一行标「超过核定数」，不挡
  const save = (l: BudgetLine, list: Draft[]) => saveEdit('line_items', l.id, { items: pending(l) }, { items: list }).then(done);
  const fields = (d?: Draft) => [
    ...(staff && assets.length > 0 ? [{ name: 'resource_id', label: t('资源目录里已有的资源（选填，选了名称规格可不填）'), required: false, value: d?.resource_id ?? '', options: assets.map((r): [string, string] => [r.id, r.spec ? `${r.name}（${r.spec}）` : r.name]) }] : []),
    { name: 'name', label: t('名称'), required: !staff || assets.length === 0, value: d?.name ?? '' },
    { name: 'spec', label: t('规格（选填）'), required: false, value: d?.spec ?? '' },
    { name: 'qty', label: t('数量'), type: 'number' as const, value: d ? String(d.qty) : '1' },
    { name: 'unit_price', label: t('单价（元）'), type: 'number' as const, value: d ? String(d.unit_price) : '' },
    { name: 'unit_id', label: t('预计在用的研究单元（空着即课题自身）'), required: false, value: d?.unit_id ?? '', options: unitOpts },
    { name: 'note', label: t('备注（选填）'), required: false, value: d?.note ?? '' },
  ];
  const fromForm = (v: Record<string, string>, id?: string): Draft => ({ id, resource_id: v.resource_id || null, name: v.name, spec: v.spec || null, qty: v.qty, unit_price: v.unit_price || 0, unit_id: v.unit_id || null, note: v.note || null });
  const pending = (l: BudgetLine) => items.filter((i) => i.line_id === l.id && i.status === 'plan').map(toDraft);
  const addAct = (l: BudgetLine): Act => ({ title: t('资源计划：添加一项（{0}）', { 0: l.purpose }), submitLabel: t('添加'), fields: fields(),
    hint: t('写明买什么、几件、单价，预计哪个研究单元用。设备行的支出申请要选这里的一项；到货后记在课题的资产上。合计超过核定数只提示。'),
    run: (v) => save(l, [...pending(l), fromForm(v)]) });
  const editAct = (l: BudgetLine, i: LineItem): Act => ({ title: t('资源计划：修改「{0}」', { 0: i.name }), submitLabel: t('保存'), fields: fields(toDraft(i)),
    run: (v) => save(l, pending(l).map((d) => d.id === i.id ? fromForm(v, i.id) : d)) });
  const dropAct = (l: BudgetLine, i: LineItem): Act => ({ title: t('资源计划：删掉「{0}」', { 0: i.name }), submitLabel: t('删掉'), danger: true, fields: [],
    hint: t('已有支出申请的项不能删。'), run: () => save(l, pending(l).filter((d) => d.id !== i.id)) });
  const receiveAct = (i: LineItem): Act => ({ title: t('登记到货：{0}', { 0: i.name }), submitLabel: t('登记到货'),
    hint: t('按这一项已批准的支出申请登记。到货后记在课题的资产上、注明在用的研究单元，这一项不能再改。没选资源的按名称找资源目录里的资产，找不到就新建一个。'),
    fields: [
      { name: 'qty', label: t('到货数量'), type: 'number', value: String(num(i.qty)) },
      { name: 'unit_price', label: t('单价（元）'), type: 'number', value: String(num(i.unit_price)) },
      { name: 'supplier', label: t('供应商（选填）'), required: false },
      { name: 'on', label: t('验收日'), type: 'date', value: new Date().toISOString().slice(0, 10) },
      ...(assets.length > 0 ? [{ name: 'resource', label: t('记到资源目录里的哪个资源（空着按名称找或新建）'), required: false, value: i.resource_id ?? '', options: assets.map((r): [string, string] => [r.id, r.name]) }] : []),
      { name: 'unit', label: t('在用的研究单元（空着取计划上的）'), required: false, value: i.unit_id ?? '', options: unitOpts },
    ],
    run: (v) => rpc('receive_line_item', { item: i.id, qty: v.qty, unit_price: v.unit_price, supplier: v.supplier || null, on: v.on || null, resource: v.resource || null, unit: v.unit || null, request: null }).then(done) });
  const editable = (l: BudgetLine) => open && (staff || canOwn(l));
  return (
    <section id="sec-equip">
      <SectionHead note={t('{year} 年度设备行 · 买什么、几件、谁用', { year })}>{t('资源计划')}</SectionHead>
      <p className="mb-3 px-1 text-sub text-muted-foreground">{t('设备行要写资源计划：每项写名称规格、数量、单价，预计哪个研究单元用。设备行的支出申请要选其中一项；到货由资源管理岗登记，记在课题的资产上。合计超过核定数只提示，不挡。')}</p>
      {rows.map((l) => {
        const its = items.filter((i) => i.line_id === l.id), total = its.reduce((s, i) => s + num(i.amount), 0), cap = capOf(l);
        return (
          <div key={l.id} data-equip-line={l.id} className="mt-4">
            <div className="mb-2 flex flex-wrap items-center gap-2 px-1"><b>{l.purpose}</b><span className="text-small text-muted-foreground">{t('核定数')} {money(cap)} · {t('资源计划合计')} {money(total)}</span>
              {its.length === 0 ? <Status tone="wait">{t('资源计划未填')}</Status> : planOver(total, cap) ? <Status tone="wait">{t('超过核定数 {0}', { 0: money(total - cap) })}</Status> : null}
              {editable(l) && <Button size="sm" onClick={() => setAct(addAct(l))}>{t('添加一项')}</Button>}</div>
            {its.length === 0 ? <Empty>{t('还没有填资源计划。')}</Empty> : (
              <TableBox tight>
                <thead><tr><th>{t('名称')}</th><th>{t('规格')}</th><th className="r">{t('数量')}</th><th className="r">{t('单价')}</th><th className="r">{t('合计')}</th><th>{t('预计在用')}</th><th>{t('状态')}</th><th /></tr></thead>
                <tbody>{its.map((i) => (
                  <tr key={i.id} data-item={i.id}><td className="wrap">{i.name}{i.note && <span className="ml-2 text-small text-muted-foreground">{i.note}</span>}</td><td className="wrap">{i.spec ?? '—'}</td>
                    <td className="r">{num(i.qty)}</td><td className="r">{money(i.unit_price)}</td><td className="r">{money(i.amount)}</td>
                    <td>{i.unit_id ? `${i.unit_code} ${i.unit_name}` : <span className="text-small text-muted-foreground">{t('课题自身')}</span>}</td>
                    <td>{i.status === 'received' ? <><Status tone="done">{t('已到货')}</Status><span className="ml-2 text-small text-muted-foreground">{num(i.received_qty)} · {day(i.received_at)}</span></> : <Status tone="off">{t('计划')}</Status>}</td>
                    <td className="r"><div className="flex flex-wrap justify-end gap-2">
                      {i.can_edit && <Button size="sm" onClick={() => setAct(editAct(l, i))}>{t('修改')}</Button>}
                      {i.can_edit && <Button size="sm" kind="danger" onClick={() => setAct(dropAct(l, i))}>{t('删掉')}</Button>}
                      {receiver && i.status === 'plan' && <Button size="sm" onClick={() => setAct(receiveAct(i))}>{t('登记到货')}</Button>}
                    </div></td></tr>))}</tbody>
              </TableBox>)}
          </div>);
      })}
    </section>
  );
}
