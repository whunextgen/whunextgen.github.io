// 核算完成以后改预算（0754）：单个课题申请改一行的核定数，或加一行。课题负责人、副手或财务岗提，财务核对经费来源，中心负责人决定。
// 课题页「预算」、年度预算第 04 步核算表、复盘共用。能不能提看 api.budget_change_open（一个课题一年一行）；算力行按季度填。
import { useEffect, useRef, useState } from 'react';
import { rpc, type BudgetCategory, type LineExec, type Project } from '../api';
import { Badge, money, num, type Field } from '../ui';
import { t } from '../i18n';

export interface ChangeAct { title: string; hint?: string; fields: Field[]; submitLabel?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
export interface FixedChangeRow { id: string; line_id: string | null; year: number; project_id: string; amount_from: string; amount_to: string; reason: string; status: string; requested_by_name: string | null;
  can_withdraw?: boolean; purpose: string | null; category_name: string | null; is_new: boolean; quarters: (string | number)[] | null; checked: boolean; note: string | null; requested_at: string }
export interface ChangeOpen { year: number; project_id: string }
/** 财务岗写经费来源用的选项：在用的经费卡和项目 */
export const sourceOptions = (cards: { card_no: string; name: string; status: string }[], funds: { name: string; status: string }[]): [string, string][] =>
  [...cards.filter((c) => c.status === 'active').map((c) => t('经费卡 {0}', { 0: `${c.card_no} ${c.name}` })), ...funds.filter((f) => f.status === 'active').map((f) => t('项目 {0}', { 0: f.name }))].map((s) => [s, s]);

const QS = ['q1', 'q2', 'q3', 'q4'] as const, QL = [t('第一季度'), t('第二季度'), t('第三季度'), t('第四季度')];
const quarters = (l?: LineExec): Field[] => QS.map((k, i) => ({ name: k, label: t('{0}（元）', { 0: QL[i] }), type: 'number', value: l ? String(num(l[k])) : '', required: false }));
const srcField = (sources?: [string, string][]): Field[] => (!sources ? [] : [sources.length ? { name: 'source', label: t('经费来源'), options: sources } : { name: 'source', label: t('经费来源（经费卡或项目）') }]);
const tail = (sources?: [string, string][]) => (sources ? t('提交后由中心负责人决定；有另一位财务的，先由另一位核对来源。') : t('提交后先由财务核对经费来源，再由中心负责人决定。'));
const q4 = (v: Record<string, string>) => Object.fromEntries(QS.map((k) => [k, num(v[k])]));

export const changeLineAct = (topic: string, l: LineExec, coin: boolean, reload: () => void, sources?: [string, string][]): ChangeAct => ({
  title: t('申请调整核定数：{name} · {purpose}', { name: topic, purpose: l.purpose }), submitLabel: t('提交'),
  hint: `${t('当前核定 {0}，已用 {1}（含在途）。', { 0: money(l.fixed), 1: money(l.used) })}${tail(sources)}${coin ? t('算力与模型接口按季度填，核定数是四个季度的合计。') : ''}`,
  fields: [...(coin ? quarters(l) : [{ name: 'amount', label: t('申请的核定数（元）'), type: 'number', value: String(num(l.fixed)) } as Field]), ...srcField(sources), { name: 'reason', label: t('原因'), type: 'area' }],
  run: (v) => rpc('submit_fixed_change', { line: l.id, amount: coin ? null : v.amount, reason: v.reason, source: v.source || null, ...(coin ? q4(v) : {}) }).then(reload) });

export const addLineAct = (topic: string, project: string, year: number, cats: BudgetCategory[], reload: () => void, sources?: [string, string][]): ChangeAct => ({
  title: t('加一行预算：{0}', { 0: topic }), submitLabel: t('提交'), hint: `${tail(sources)}${t('同意后由财务岗放到项目·科目上，就可以支出。')}`,
  fields: [{ name: 'category', label: t('类别'), options: cats.filter((c) => c.active !== false).map((c): [string, string] => [c.id, c.name]) }, { name: 'purpose', label: t('用途') }, ...quarters(), ...srcField(sources), { name: 'reason', label: t('原因'), type: 'area' }],
  run: (v) => rpc('submit_line_add', { year, project, category: v.category, purpose: v.purpose, ...q4(v), reason: v.reason, source: v.source || null }).then(reload) });

export const withdrawChangeAct = (c: FixedChangeRow, purpose: string, reload: () => void): ChangeAct => ({
  title: t('撤回调整申请：{purpose}', { purpose }), submitLabel: t('撤回'), danger: true, fields: [],
  hint: t('申请把核定数从 {0} 调为 {1}。撤回后要调整需重新申请。', { 0: money(c.amount_from), 1: money(c.amount_to) }), run: () => rpc('withdraw_fixed_change', { id: c.id }).then(reload) });

/** 一行上的「申请调整」，或办理中的那份申请；不带 line 的是「加一行」和还没决定的新行 */
export function LineChange({ topic, year, line, cats, changes, open, sources, setAct, reload }: {
  topic: Pick<Project, 'id' | 'name'>; year: number; line?: LineExec; cats: BudgetCategory[]; changes: FixedChangeRow[]; open: ChangeOpen[]; sources?: [string, string][]; setAct: (a: ChangeAct) => void; reload: () => void }) {
  const may = open.some((o) => o.year === year && o.project_id === topic.id), wait = changes.filter((c) => c.status === 'pending' && c.year === year && c.project_id === topic.id);
  const state = (c: FixedChangeRow) => <Badge tone="warn">{c.checked ? t('等中心负责人决定') : t('等财务核对')}</Badge>;
  const back = (c: FixedChangeRow, purpose: string) => c.can_withdraw && <button className="ghost sm" style={{ marginLeft: 8 }} onClick={() => setAct(withdrawChangeAct(c, purpose, reload))}>{t('撤回')}</button>;
  if (line) {
    const c = wait.find((x) => x.line_id === line.id);
    if (c) return <span className="blk" data-line-change="wait">{state(c)}<span className="sub2">{money(c.amount_from)} → {money(c.amount_to)}</span> {back(c, line.purpose)}</span>;
    return may && !line.rejected_at ? <button className="ghost sm" data-line-change="ask" onClick={() => setAct(changeLineAct(topic.name, line, cats.some((x) => x.id === line.category_id && x.coin), reload, sources))}>{t('申请调整')}</button> : null;
  }
  const fresh = wait.filter((c) => c.is_new);
  if (!may && fresh.length === 0) return null;
  return <span data-line-change="add">{fresh.map((c) => <span key={c.id} className="blk">{t('新增：{0}', { 0: [c.purpose, c.category_name].filter(Boolean).join(' · ') })} {money(c.amount_to)} {state(c)} {back(c, c.purpose ?? '')} </span>)}
    {may && <button className="ghost sm" style={fresh.length ? { marginLeft: 8 } : undefined} onClick={() => setAct(addLineAct(topic.name, topic.id, year, cats, reload, sources))}>{t('加一行')}</button>}</span>;
}

/** 核算完成以后，「各课题核算情况」每个课题一行上的两个入口：加一行；调整（先在这个课题的预算行里挑一行，只有一行的直接打开）。弹窗和办法同下面核算表里的 */
export function TopicChange({ topic, name, year, lines, cats, changes, open, sources, setAct, reload }: {
  topic: string; name: string; year: number; lines: LineExec[]; cats: BudgetCategory[]; changes: FixedChangeRow[]; open: ChangeOpen[]; sources: [string, string][]; setAct: (a: ChangeAct) => void; reload: () => void }) {
  const [pick, setPick] = useState(false), ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (pick) ref.current?.showModal(); }, [pick]);
  if (!open.some((o) => o.year === year && o.project_id === topic)) return null;
  const mine = lines.filter((l) => l.year === year && l.project_id === topic && !l.rejected_at && num(l.fixed) > 0);
  const waiting = (l: LineExec) => changes.find((c) => c.status === 'pending' && c.line_id === l.id), kind = new Map(cats.map((c) => [c.id, c]));
  const ask = (l: LineExec) => { setPick(false); setAct(changeLineAct(name, l, !!kind.get(l.category_id)?.coin, reload, sources)); };
  return <span className="acts" data-topic-change={topic}>
    <button className="ghost sm" aria-label={t('加一行：{0}', { 0: name })} onClick={() => setAct(addLineAct(name, topic, year, cats, reload, sources))}>{t('加一行')}</button>
    {mine.length > 0 && <button className="ghost sm" aria-label={t('调整：{0}', { 0: name })} onClick={() => (mine.length === 1 && !waiting(mine[0]) ? ask(mine[0]) : setPick(true))}>{t('调整')}</button>}
    {pick && <dialog ref={ref} aria-label={t('调整哪一行：{0}', { 0: name })} onClose={() => setPick(false)}>
      <h3>{t('调整哪一行：{0}', { 0: name })}</h3>
      <div className="line-pick">{mine.map((l) => { const c = waiting(l); return (
        <button key={l.id} type="button" className="ghost" disabled={!!c} onClick={() => ask(l)}>
          <b>{l.purpose}</b><span>{kind.get(l.category_id)?.name ?? ''} · {t('核定 {0}，已用 {1}', { 0: money(l.fixed), 1: money(l.used) })}{c && ` · ${c.checked ? t('等中心负责人决定') : t('等财务核对')}`}</span></button>); })}</div>
      <div className="actions"><button type="button" className="ghost" onClick={() => setPick(false)}>{t('取消')}</button></div>
    </dialog>}
  </span>;
}
