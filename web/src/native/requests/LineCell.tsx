// 单据挂到哪条预算行：列表和单据页里点格子就能挂、能换。预算行只在课题上；放到哪个项目、哪个科目照核算的结果，这里不改。
// 建议只排先后、写明理由，不替人选；余额够不够由后台再判断一次。挂错了可以撤回（回到原来那一条，或取消关联）
import { useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { rpc, useViews, type BudgetAlloc, type Card, type CategorySubject, type LinePick, type Project, type Req, type Subject } from '../../api';
import { money, num } from '../../ui';
import { t } from '../../i18n';
import { Input } from '@/components/ui/input';
import { notify } from '../kit';
import { reqAmount } from './acts';
import { InPlace } from './inplace';

const nameOf = (l: LinePick) => `${l.project_name} · ${l.purpose}`;
export function LineCell({ r, face, reload, className }: { r: Req; face?: ReactNode; reload: () => void; className?: string }) {
  const title = t('{0}的{1}', { 0: r.title, 1: t('预算行') });
  return <InPlace col="line" wide label={t('改{0}', { 0: title })} title={title} className={className} face={face ?? (r.line_purpose ? [r.project_name, r.line_purpose].filter(Boolean).join(' · ') : <span className="text-[var(--zz-label-3)]">{t('挂预算行')}</span>)}>
    {(close) => <Pick r={r} onPick={async (l) => {
      const was = r.budget_line_id;
      await rpc('set_request_line', { id: r.id, line_id: l.id });
      const undo = async () => { try { await rpc('set_request_line', { id: r.id, line_id: was }); notify.ok(was ? t('已改回原来的预算行：{0}', { 0: r.title }) : t('已取消关联：{0}', { 0: r.title })); reload(); } catch (e) { notify.err(e); } };
      close(<span>{t('「{0}」已挂到 {1}', { 0: r.title, 1: nameOf(l) })}<button type="button" className="ml-2 font-semibold underline max-md:min-h-11" onClick={() => void undo()}>{t('撤回')}</button></span>, reload);
    }} />}
  </InPlace>;
}

interface Row { l: LinePick; why: string[]; short: number }
function Pick({ r, onPick }: { r: Req; onPick: (l: LinePick) => Promise<void> }) {
  const { data, error } = useViews<{ lines: LinePick[]; allocs: BudgetAlloc[]; cats: CategorySubject[]; cards: Card[]; subjects: Subject[]; projects: Project[] }>({
    lines: ['line_pick'], allocs: ['budget_alloc'], cats: ['category_subject'], cards: ['card'], subjects: ['subject'], projects: ['project'] });
  const [q, setQ] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  if (!data) return <p className="min-h-60 text-sub text-muted-foreground">{error ? error.message : t('加载中…')}</p>;
  const amount = reqAmount(r), topic = data.projects.find((p) => p.id === r.project_id), at = topic?.layer === 'paper' ? topic.parent_id : topic?.id;
  const fund = r.fund_project_id ?? data.cards.find((c) => c.card_id === r.card_id)?.project_id, subj = data.subjects.find((s) => s.id === r.subject_id);
  // 科目按编号认，卡上自编的科目按名字认
  const names = new Map(data.subjects.map((s) => [s.id, s.name])), sameSubject = (id: string) => id === r.subject_id || (!!subj && names.get(id) === subj.name);
  const put = new Map<string, BudgetAlloc[]>(); for (const a of data.allocs) put.set(a.line_id, [...(put.get(a.line_id) ?? []), a]);
  const kinds = new Map<string, string[]>(); for (const c of data.cats) kinds.set(c.category_id, [...(kinds.get(c.category_id) ?? []), c.subject_id]);
  const rank = (l: LinePick): Row & { n: number } => {
    const a = put.get(l.id) ?? [], topical = !!at && l.project_id === at, funded = !!fund && a.some((x) => x.fund_project_id === fund);
    const same = a.length ? a.some((x) => sameSubject(x.subject_id)) : (kinds.get(l.category_id) ?? []).some(sameSubject), short = l.remaining == null ? 0 : amount - num(l.remaining);
    return { l, short: Math.max(0, short), why: [topical && t('同课题'), funded && t('同经费项目'), same && t('同科目')].filter(Boolean) as string[], n: (short >= 0.005 ? -100 : 0) + (topical ? 8 : 0) + (funded ? 4 : 0) + (same ? 2 : 0) };
  };
  const ws = q.trim().toLowerCase().split(/\s+/).filter(Boolean), text = (l: LinePick) => `${l.project_code} ${l.project_name} ${l.category_name} ${l.purpose}`.toLowerCase();
  const rows = data.lines.filter((l) => l.id !== r.budget_line_id).map(rank).sort((a, b) => b.n - a.n || num(b.l.remaining) - num(a.l.remaining)).filter((x) => ws.every((w) => text(x.l).includes(w)));
  const good = rows.filter((x) => x.why.length > 0 && x.short < 0.005), rest = rows.filter((x) => !good.includes(x) && x.short < 0.005), poor = rows.filter((x) => x.short >= 0.005);
  const go = async (l: LinePick) => { if (busy) return; setBusy(true); setErr(''); try { await onPick(l); } catch (e) { setErr((e as Error).message); setBusy(false); } };
  const line = (x: Row, off = false) => { const body = <><span className="flex items-baseline gap-2"><span className="min-w-0 flex-1">{nameOf(x.l)}</span><span className="shrink-0 tabular-nums">{x.l.remaining != null ? t('剩 {0}', { 0: money(x.l.remaining) }) : ''}</span></span>
    <span className="block text-small text-muted-foreground">{[x.l.category_name, off ? t('不够，差 {0}', { 0: money(x.short) }) : x.why.length ? t('建议：{0}，余额够', { 0: x.why.join(t('、')) }) : t('余额够')].join(' · ')}</span></>;
    return off ? <div key={x.l.id} className="px-2 py-1.5 text-sub text-muted-foreground">{body}</div>
      : <button key={x.l.id} type="button" data-line="" disabled={busy} onClick={() => void go(x.l)} className="block w-full rounded-lg px-2 py-1.5 text-left text-sub hover:bg-[var(--zz-fill)] focus-visible:bg-[var(--zz-fill-2)] max-md:py-3">{body}</button>; };
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const xs = [...e.currentTarget.querySelectorAll<HTMLElement>('input, [data-line]')], i = xs.indexOf(document.activeElement as HTMLElement);
    e.preventDefault(); xs[Math.max(0, Math.min(xs.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };
  const head = (s: string) => <p className="px-2 pt-2 pb-0.5 text-small font-medium text-muted-foreground">{s}</p>;
  return <div className="space-y-2" onKeyDown={move}>
    <p className="text-small text-muted-foreground tabular-nums">{[t('这笔 {0}', { 0: money(amount) }), subj?.name, r.budget_line_id && t('现在挂在 {0}', { 0: [r.project_name, r.line_purpose].filter(Boolean).join(' · ') })].filter(Boolean).join(' · ')}</p>
    {err && <p role="alert" className="rounded-lg bg-[var(--zz-fill)] px-3 py-2 text-sub">{err}</p>}
    <Input type="search" autoFocus className="h-8 max-md:h-11" aria-label={t('找预算行')} placeholder={t('打几个字找')} value={q} onChange={(e) => setQ(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && ws.length) { const x = good[0] ?? rest[0]; if (x) { e.preventDefault(); void go(x.l); } } }} />
    <div className={cn('-mx-1 max-h-72 overflow-y-auto', busy && 'opacity-60')}>
      {rows.length === 0 && <p className="px-2 py-2 text-sub text-muted-foreground">{ws.length ? t('没有匹配的。') : t('还没有可挂的预算行：先在「预算」第 04 步核算完成。')}</p>}
      {good.length > 0 && <>{head(t('建议'))}{good.map((x) => line(x))}</>}
      {rest.length > 0 && <>{good.length > 0 && head(t('其他'))}{rest.map((x) => line(x))}</>}
      {poor.length > 0 && <>{head(t('余额不够，不能挂；要挂先在「预算」里调整'))}{poor.map((x) => line(x, true))}</>}
    </div>
  </div>;
}
