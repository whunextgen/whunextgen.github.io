// 总览「等财务办」：同一类的合成一行，点开是这几件；单据和备用金在这里就地办，也可以一起办。每一件仍照原来的办法，由后台判断
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useViews, type CardPick, type Me, type MyTodo, type PettyCash, type Req } from '../../api';
import { day, money, num } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { GroupRow } from '../group';
import { Btn } from '../split';
import { BatchLine, eachOf, type BatchDone } from '../finance/cell';
import { RunAct, type FinAct } from '../finance/kit';
import { queue, rowDo } from './acts';
import { PhoneRow, RowAct } from './inplace';
import { pettyDo } from './pettyActs';

export interface TodoGroup { key: string; tag: string; due: string | null; rows: MyTodo[] }
/** 同一类合成一组；组按最早的截止日先后排，没有截止日的在后，照原来的先后 */
export function groupTodos(todos: MyTodo[]): TodoGroup[] {
  const by = new Map<string, TodoGroup>();
  for (const x of todos) { const k = `${x.kind}|${x.tag}|${x.go}`, g = by.get(k) ?? { key: k, tag: x.tag, due: null, rows: [] }; g.rows.push(x); if (x.due && (!g.due || x.due < g.due)) g.due = x.due; by.set(k, g); }
  for (const g of by.values()) g.rows.sort((a, b) => Number(!a.due) - Number(!b.due) || (a.due ?? '').localeCompare(b.due ?? ''));
  return [...by.values()].sort((a, b) => Number(!a.due) - Number(!b.due) || (a.due ?? '').localeCompare(b.due ?? ''));
}
const cut = (d: string) => day(d).slice(5);
const isDoc = (x: MyTodo) => (x.obj_kind === 'expense' || x.obj_kind === 'petty_cash') && !!x.obj_id;

const One = ({ x, inner }: { x: MyTodo; inner?: boolean }) => (
  <GroupRow role="link" tabIndex={0} className={`cursor-pointer hover:bg-[var(--zz-fill)] ${inner ? 'pl-7' : ''}`} onClick={() => go(x.link)} onKeyDown={(e) => { if (e.key === 'Enter') go(x.link); }}>
    <span className="min-w-0 flex-1"><span className="block truncate">{x.title}</span><span className="block text-small text-muted-foreground">{x.tag}{x.due ? t(' · {0} 截止', { 0: cut(x.due) }) : ''}</span></span>
    <span className="shrink-0 text-sub text-brand">{x.go}</span></GroupRow>
);

export function TodoRows({ me, groups, reload }: { me: Me; groups: TodoGroup[]; reload: () => void }) {
  // 一起办的结果写在最上面：办完的那一组多半就不在了，没办成的原因不能跟着没了
  const [open, setOpen] = useState<Set<string>>(new Set()), [said, setSaid] = useState<BatchDone | null>(null);
  const flip = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return <>{said && <div className="px-2.5 pt-2.5"><BatchLine r={said} onClose={() => setSaid(null)} /></div>}{groups.map((g) => {
    if (g.rows.length === 1 && !isDoc(g.rows[0])) return <One key={g.key} x={g.rows[0]} />;
    const on = open.has(g.key), n = g.rows.length, first = g.rows[0].title.split(/ · |，|：/)[0], I = on ? ChevronDown : ChevronRight;
    const word = g.rows[0].obj_kind === 'expense' ? t('{0}等 {1} 张{2}', { 0: first, 1: n, 2: g.tag }) : g.rows[0].obj_kind === 'petty_cash' ? t('{0}等 {1} 笔{2}', { 0: first, 1: n, 2: g.tag }) : t('{0}等 {1} 件{2}', { 0: first, 1: n, 2: g.tag });
    return <div key={g.key} data-todo-group="" className="border-b border-[var(--zz-sep)] last:border-b-0">
      <button type="button" aria-expanded={on} onClick={() => flip(g.key)} className="flex min-h-11 w-full items-center gap-3 px-3.5 py-2 text-left hover:bg-[var(--zz-fill)]">
        <span className="min-w-0 flex-1"><span className="block truncate">{n === 1 ? g.rows[0].title : word}</span><span className="block text-small text-muted-foreground">{n === 1 ? g.tag : t('{0} 件', { 0: n })}{g.due ? n === 1 ? t(' · {0} 截止', { 0: cut(g.due) }) : t(' · 最早 {0} 截止', { 0: cut(g.due) }) : ''}</span></span>
        <span className="flex shrink-0 items-center gap-1 text-sub text-brand">{g.rows[0].go}<I aria-hidden className="size-4 text-[var(--zz-label-3)]" /></span></button>
      {on && <div className="border-t border-[var(--zz-sep)] bg-[var(--zz-fill)]/40">{isDoc(g.rows[0]) ? <Docs me={me} rows={g.rows} reload={reload} say={setSaid} /> : g.rows.map((x, i) => <One key={i} x={x} inner />)}</div>}
    </div>;
  })}</>;
}

// 点开才取单据；办完的一张离开这里，其余留着
function Docs({ me, rows, reload, say }: { me: Me; rows: MyTodo[]; reload: () => void; say: (r: BatchDone | null) => void }) {
  const petty = rows[0].obj_kind === 'petty_cash';
  const { data, error, reload: again } = useViews<{ reqs: Req[]; cash: PettyCash[]; cards: CardPick[] }>({ reqs: ['request'], ...(petty ? { cash: ['petty_cash'] } : { cards: ['card_pick'] }) } as { reqs: [string]; cash: [string]; cards: [string] });
  const [act, setAct] = useState<FinAct | null>(null);
  const both = () => { again(); reload(); };
  const list = useMemo(() => {
    if (!data) return [];
    const reqs = new Map(data.reqs.map((r) => [r.id, r])), cash = new Map((data.cash ?? []).map((r) => [r.id, r]));
    return rows.map((x) => { const r = petty ? undefined : reqs.get(x.obj_id!), c = petty ? cash.get(x.obj_id!) : undefined;
      return { x, r, name: r?.title ?? c?.purpose ?? x.title, amount: num(r?.amount ?? c?.amount), who: r?.requester_name ?? c?.requester_name ?? '', unit: r?.project_name ?? c?.project_name ?? '', act: r ? rowDo(me, r) : c ? pettyDo(me, c, data.reqs) : undefined }; });
  }, [data, rows, petty, me]);
  if (!data) return error ? <p className="px-3.5 py-3 text-sub">{error.message}</p> : <div aria-busy="true" className="px-3.5 py-3 text-sub text-muted-foreground" style={{ minHeight: rows.length * 56 }}>{t('加载中…')}</div>;
  // 一起办：同一件事、没有必填内容的；入账每张要填凭证号，到「入账」那张表里填
  const label = list[0]?.act?.main.label, same = list.filter((x) => x.act?.main.label === label), sum = same.reduce((s, x) => s + x.amount, 0);
  const easy = same.length > 1 && same.every((x) => x.act!.main.fields.every((f) => f.required === false));
  const all = (): FinAct => ({ label: label!, title: t('{0}这 {1} 张单据？', { 0: label!, 1: same.length }), fields: [], hint: t('合计 {0}：{1}。逐张办理，规则与单张办理相同。', { 0: money(sum), 1: same.map((x) => x.name).join(t('、')) }) + (label === t('提交学校') ? t('学校报销单号留空；要填单号的，在那一行单独提交。') : ''),
    run: async () => { say(await eachOf(same, (x) => x.name, (x) => x.act!.main.run({}))); } });
  return <div>
    {(easy || (label === t('入账') && same.length > 1)) && <div className="flex flex-wrap items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 text-sub max-md:[&_a]:min-h-11 max-md:[&_button]:min-h-11"><span className="min-w-0 flex-1 text-muted-foreground tabular-nums">{t('{0} 张，合计 {1}', { 0: same.length, 1: money(sum) })}</span>
      {easy ? <Btn onClick={() => { say(null); setAct(all()); }}>{t('一起{0}', { 0: label! })}</Btn> : <Btn href="#/requests/school/wait?batch=1">{t('一起入账')}</Btn>}</div>}
    {list.map(({ x, r, name, amount, who, unit, act: a }) => <div key={x.obj_id} className="border-b border-[var(--zz-sep)] last:border-b-0" onClickCapture={(e) => { if ((e.target as Element).closest('a')) queue.ids = petty ? [] : list.map((y) => y.x.obj_id!); }}>
      <PhoneRow href={petty ? `#/requests/petty/${x.obj_id}` : `#/requests/${x.obj_id}`} title={name} sub={[money(amount), who, unit, x.due && t('{0} 截止', { 0: cut(x.due) })].filter(Boolean).join(' · ')}
        act={a ? <RowAct name={name} act={a.main} turns={a.turns} r={r} reload={both} /> : <button type="button" className="min-h-7 px-2 text-sub text-brand max-md:min-h-11" onClick={() => go(x.link)}>{x.go}</button>} /></div>)}
    <RunAct act={act} onClose={() => setAct(null)} onDone={both} />
  </div>;
}
