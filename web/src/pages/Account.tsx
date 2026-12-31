import { useEffect, useMemo, useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { useRouter } from '@tanstack/react-router';
import { guarded } from '../finedit';
import { rpc, type ApiRecharge, type BudgetAlloc, type BudgetCategory, type BudgetSource, type BudgetYear, type Card, type CategorySubject, type FundProject, type LineAdjust, type LineExec, type LineItem, type Project, type SchoolProject, type Subject } from '../api';
import { cn } from '@/lib/utils';
import { day, money, num, type Field } from '../base';
import { ActDialog, Button, Checkbox, Empty, Input, Note, Segmented, Status, TableBox, Tag } from '../native/kit';
import { t, tn } from '../i18n';
import { yearHref } from '../nav';
import { LineChange, sourceOptions, type ChangeOpen, type FixedChangeRow } from './LineChange';
import { PlacePick, type Place } from './AccountPick';
import './tables.css';

// 年度预算第 04 步核算的一张表（0309，中心负责人 2026-12-09 定）：财务岗把每一行预算的核定数放到「项目 · 科目 · 金额」上，不用卡号；
// 经费卡到第 06 步下达时再挂。放不下的行驳回给课题负责人（reject_line）。
// 默认按项目·科目分组：先是「还没放」，再是每个项目（本年度可用 = 方案里的 budget_source，已放，剩余），项目下按科目；可切换按课题分组。
// 每行「放到哪里」就在表里填：项目·科目一格、金额一格，回车到下一行；「拆分」在行下加一份。改动先记在页面上（标黄），「保存」一次存（place_edit）。
// 建议：先用这个课题上次放的项目（本年度别的行，再是上一年度），再调 suggest_placement；都标「建议」，保存前不生效。
// 填的时候行留在原处（分组按已保存的放法），保存后再归到各项目下，免得一填好就跳走。
// 算力与模型接口（budget_category.coin）不逐行放（0312）：按季度汇成四条「API 充值 · 第N季度」放（place_api_rows），
// 算力行只读列出（各季度金额、已兑换），照样可以驳回。

// 一个项目可放的科目（与数据库 fund_project_subjects 一致）：项目下有经费卡自己编了任务书科目的，用最近一张这样的卡的；否则用项目模板的
export function projectSubjectsOf(all: Subject[], cards: { card_id: string; project_id: string; year: number; start_date: string; card_no: string }[], fp: { id: string; template_id: string } | undefined): Subject[] {
  if (!fp) return [];
  const own = cards.filter((c) => c.project_id === fp.id && all.some((x) => x.card_id === c.card_id))
    .sort((a, b) => b.year - a.year || b.start_date.localeCompare(a.start_date) || a.card_no.localeCompare(b.card_no))[0];
  return (own ? all.filter((x) => x.card_id === own.card_id) : all.filter((x) => x.template_id === fp.template_id && !x.card_id))
    .sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code));
}

// 格子里的小字：默认跟在后面，blk 另起一行，bad 要改的
const Sub = ({ blk, bad, className, children, ...p }: { blk?: boolean; bad?: boolean } & HTMLAttributes<HTMLSpanElement>) => <span {...p} className={cn('text-small', blk ? 'mt-1 block' : 'ml-2', bad ? 'text-bad' : 'text-muted-foreground', className)}>{children}</span>;

export interface PlaceTopic { project_id: string; code: string; name: string; issued_at: string | null; fixed: string; allocated: string; can_issue: boolean; can_unissue: boolean; rejected?: string; open_n?: number; rejected_n?: number }
type Part = { fp: string; sub: string; amount: string; sug?: boolean; card?: string | null; home?: string };   // home：已保存时在哪个项目|科目下，填的时候留在那里
const r2 = (x: number) => Math.round(x * 100) / 100;
const sumOf = (ps: Part[]) => r2(ps.reduce((s, p) => s + num(p.amount), 0));
const blankPart = (home?: string): Part => ({ fp: '', sub: '', amount: '', home });
const key = (ps: Part[]) => ps.filter((p) => num(p.amount) > 0).map((p) => `${p.fp}|${p.sub}|${r2(num(p.amount))}`).sort().join(',');

export function AccountTable({ y, lines, allocs, funds, sources, subjects, cards, map, cats, projects, topics, adjusts = [], api = [], items = [], school = [], changes = [], changeOpen = [], prev = [], editable, reload, topicActs }: {
  y: BudgetYear; lines: LineExec[]; allocs: BudgetAlloc[]; funds: FundProject[]; sources: BudgetSource[]; subjects: Subject[]; cards: Card[]; map: CategorySubject[];
  cats: BudgetCategory[]; projects: Project[]; topics: PlaceTopic[]; adjusts?: LineAdjust[]; api?: ApiRecharge[]; items?: LineItem[]; school?: SchoolProject[]; changes?: FixedChangeRow[]; changeOpen?: ChangeOpen[]; prev?: BudgetAlloc[]; editable: boolean; reload: () => void; topicActs?: (tv: PlaceTopic) => ReactNode;
}) {
  const year = y.year;
  const [draft, setDraft] = useState<Record<string, Part[]>>({});
  const [group, setGroup] = useState<'fund' | 'topic'>('fund');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulkAll, setBulkAll] = useState(false);
  const [stored, setStored] = useState(false);   // 已存好、等着读回：读回之前照样显示刚填的
  const last = useRef<string | null>(null), seq = useRef<string[]>([]);   // 上一次勾的行；这一屏里各行的先后
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; bad?: string }>({});
  const [dlg, setDlg] = useState<{ title: string; hint: string; fields: Field[]; submitLabel: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> } | null>(null);

  const cat = new Map(cats.map((c) => [c.id, c.name]));
  // 设备行的资源计划（0313）：几项、合计对核定数；没填的标「资源计划未填」。只提示，不挡核算完成（equipment_plan_ok 只用来显示）
  const assetCat = new Set(cats.filter((c) => c.asset).map((c) => c.id));
  const laborCat = new Set(cats.filter((c) => c.labor).map((c) => c.id));
  const planOf = (l: LineExec) => {
    // 劳务行经工资表发放（0315），不走支出申请
    if (laborCat.has(l.category_id)) return <Sub blk data-labor="1">{t('经工资表发放')}</Sub>;
    if (!assetCat.has(l.category_id)) return null;
    const its = items.filter((i) => i.line_id === l.id);
    if (its.length === 0) return <span className="mt-1 block" data-plan="none"><Status tone="wait">{t('资源计划未填')}</Status></span>;
    const total = its.reduce((s, i) => s + num(i.amount), 0), over = total > num(l.fixed) + 0.005;
    return <Sub blk bad={over} data-plan={over ? 'over' : 'ok'}>{t('资源计划 {0} 项，合计 {1}', { 0: its.length, 1: money(total) })}{over ? t('，超过核定数 {0}', { 0: money(total - num(l.fixed)) }) : ''}</Sub>;
  };
  const proj = new Map(projects.map((p) => [p.id, p]));
  // 预算科目没有对应学校科目的（0355 起写明原因）：项目下的科目不会自动选上，要先到年度预算「设置」（原预算参数）里对应
  const unmapped = (l: LineExec) => !map.some((m) => m.category_id === l.category_id);
  const unmappedNote = (l: LineExec) => unmapped(l) && <Sub blk bad data-unmapped="1">{t('预算科目「{0}」还没有对应的学校科目，项目下的科目要手选', { 0: cat.get(l.category_id) ?? '' })} <a href={yearHref(year, 'settings')}>{t('去预算参数设置对应')}</a></Sub>;
  const fund = new Map(funds.map((f) => [f.id, f]));
  const subName = new Map(subjects.map((s) => [s.id, s.name]));
  const subsOf = useMemo(() => { const m = new Map<string, Subject[]>(); for (const f of funds) m.set(f.id, projectSubjectsOf(subjects, cards, f)); return m; }, [funds, subjects, cards]);
  const topicOf = (l: LineExec) => { const p = proj.get(l.project_id); return p?.parent_id && p.layer === 'paper' ? proj.get(p.parent_id) ?? p : p; };
  const issuedOf = new Map(topics.map((tv) => [tv.project_id, tv]));
  // 评定完成后（fixed）已核算完成的行（0805）：可以换项目·科目或拆开放，合计须仍是核定数；登记学校下达后（issued）复盘调增的行照常补放
  // 学校驳回后待重放的行（0641）：所在课题已核算完成也可以放、驳回
  // 待补放的行（0754：调整申请同意后调增的、新加的）不用撤回核算，直接放
  const topup = (l: LineExec) => num(l.fixed) > num(l.allocated) + 0.005;
  const accounted = (l: LineExec) => y.stage === 'fixed' && !l.rejected_at && !l.school_hold && !topup(l) && !!issuedOf.get(topicOf(l)?.id ?? '')?.issued_at;
  const locked = (l: LineExec) => !editable || !!l.rejected_at;
  const doneNote = (l: LineExec) => editable && accounted(l) && isDirty(l.id) && <span className="block max-w-60 text-left whitespace-normal" data-accounted="1">
    <Sub>{t('已核算完成：可以换项目·科目或拆开放，合计仍要等于核定数。报过学校的，存好后到「申请」一步重新登记。')}</Sub></span>;
  // 改金额、加一行走调整申请（0754），不用撤回核算；财务岗提的时候写明经费来源
  const srcs = useMemo(() => sourceOptions(cards, funds), [cards, funds]);
  const change = (l: LineExec) => { const p = proj.get(l.project_id); return editable && p && <LineChange topic={p} year={year} line={l} cats={cats} changes={changes} open={changeOpen} sources={srcs} setAct={(a) => setDlg({ ...a, hint: a.hint ?? '', submitLabel: a.submitLabel ?? t('提交') })} reload={reload} />; };
  const addLine = (id: string) => { const p = proj.get(id); return editable && p && <LineChange topic={p} year={year} cats={cats} changes={changes} open={changeOpen} sources={srcs} setAct={(a) => setDlg({ ...a, hint: a.hint ?? '', submitLabel: a.submitLabel ?? t('提交') })} reload={reload} />; };

  // 已保存的放法：同一项目·科目合成一份（挂了卡的写卡号）
  const saved = useMemo(() => {
    const m = new Map<string, Part[]>();
    for (const a of allocs) {
      const ps = m.get(a.line_id) ?? [];
      const p = ps.find((x) => x.fp === a.fund_project_id && x.sub === a.subject_id);
      if (p) { p.amount = String(r2(num(p.amount) + num(a.amount))); if (a.card_no) p.card = [p.card, a.card_no].filter(Boolean).join(t('、')); }
      else ps.push({ fp: a.fund_project_id, sub: a.subject_id, amount: String(num(a.amount)), card: a.card_no ?? a.card_name, home: `${a.fund_project_id}|${a.subject_id}` });
      m.set(a.line_id, ps);
    }
    // API 充值行：每季一条，记作 q1–q4
    for (const a of api) for (const x of a.parts ?? []) {
      const ps = m.get(`q${a.q}`) ?? [];
      const p = ps.find((v) => v.fp === x.fund_project_id && v.sub === x.subject_id);
      if (p) { p.amount = String(r2(num(p.amount) + num(x.amount))); if (x.card_no) p.card = [p.card, x.card_no].filter(Boolean).join(t('、')); }
      else ps.push({ fp: x.fund_project_id, sub: x.subject_id, amount: String(num(x.amount)), card: x.card_no, home: `${x.fund_project_id}|${x.subject_id}` });
      m.set(`q${a.q}`, ps);
    }
    return m;
  }, [allocs, api]);
  // 动手改这一行时看到的放法：保存时一起带上，中途被别人放过的不盖掉（0759）
  const base = useRef(new Map<string, Part[]>());
  const partsOf = (id: string) => draft[id] ?? saved.get(id) ?? [];
  const dirty = Object.keys(draft).filter((id) => key(draft[id]) !== key(saved.get(id) ?? []));
  const isDirty = (id: string) => dirty.includes(id);
  const rest = (l: LineExec) => r2(num(l.fixed) - sumOf(partsOf(l.id)));
  const coinCat = new Set(cats.filter((c) => c.coin).map((c) => c.id));
  const isCoin = (l: LineExec) => coinCat.has(l.category_id);
  const quarters = api.filter((a) => a.year === year).sort((a, b) => a.q - b.q);
  const qRest = (a: ApiRecharge) => r2(num(a.due) - sumOf(partsOf(`q${a.q}`)));
  useEffect(() => {
    for (const k of base.current.keys()) if (!draft[k]) base.current.delete(k);
    for (const id of Object.keys(draft)) if (!base.current.has(id)) base.current.set(id, saved.get(id) ?? []);
  }, [draft]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 存好、新的放法读回来了：这时才清掉页面上的草稿，中间不闪回原来的样子
  useEffect(() => { if (stored) { setDraft({}); setStored(false); } }, [saved]);   // eslint-disable-line react-hooks/exhaustive-deps

  // 离开前提醒：关页、刷新，站内链接、切年度、后退都算
  const history = useRouter({ warn: false })?.history, unsaved = dirty.length > 0 && !stored;
  useEffect(() => {
    if (!unsaved) return;
    const warn = t('核算表有未保存的修改，离开后这些修改不保存。确定离开？');
    const before = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    addEventListener('beforeunload', before);
    const off = history?.block({ enableBeforeUnload: false, blockerFn: ({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname && !confirm(warn) });
    return () => { removeEventListener('beforeunload', before); off?.(); };
  }, [unsaved, history]);

  // 一行可以填的东西：预算行和 API 充值行同一种填法
  interface Slot { id: string; name: string; total: number; dis: boolean; ok: Set<string>; topic: string | null }
  const okOf = (c: (id: string) => boolean) => new Set(map.filter((m) => c(m.category_id)).map((m) => m.subject_id));
  const slotOf = (l: LineExec): Slot => ({ id: l.id, name: l.purpose, total: num(l.fixed), dis: locked(l) || busy || stored, ok: okOf((c) => c === l.category_id), topic: topicOf(l)?.id ?? null });
  const qSlot = (a: ApiRecharge): Slot => ({ id: `q${a.q}`, name: a.label, total: num(a.due), dis: !editable || busy || stored, ok: okOf((c) => coinCat.has(c)), topic: null });
  const slotById = (id: string): Slot | null => { const l = lines.find((x) => x.id === id); if (l) return slotOf(l); const a = quarters.find((x) => `q${x.q}` === id); return a ? qSlot(a) : null; };
  const left0 = (s: Slot, ps = partsOf(s.id)) => r2(s.total - sumOf(ps));
  const setParts = (id: string, ps: Part[]) => { setMsg({}); setDraft((d) => ({ ...d, [id]: ps })); };
  const editPart = (s: Slot, i: number, patch: Partial<Part>) => {
    const ps = [...partsOf(s.id)];
    while (ps.length <= i) ps.push(blankPart(ps[0]?.home));
    const p = { ...ps[i], ...patch, sug: false };
    if (patch.fp !== undefined) { if (!num(p.amount)) p.amount = String(Math.max(left0(s), 0)); p.card = null; }   // 选好放到哪，金额先填还差的数
    ps[i] = p;
    setParts(s.id, ps);
  };
  const dropPart = (s: Slot, i: number) => { const all = partsOf(s.id), out = all.filter((_, k) => k !== i); setParts(s.id, out.length ? out : [blankPart(all[i]?.home)]); };
  const split = (s: Slot, home?: string) => { const ps = partsOf(s.id); setParts(s.id, [...(ps.length ? ps : [blankPart(home)]), { ...blankPart(home ?? ps[0]?.home), amount: String(Math.max(left0(s), 0)) }]); focusRow(s.id, -1); };
  const addTo = (ps: Part[], fp: string, sub: string, amt: number, sug = false): Part[] => {
    const home = ps[0]?.home, out = ps.filter((p) => p.fp || num(p.amount) > 0);
    const i = out.findIndex((p) => p.fp === fp && p.sub === sub);
    if (i >= 0) out[i] = { ...out[i], amount: String(r2(num(out[i].amount) + amt)), sug };
    else out.push({ fp, sub, amount: String(r2(amt)), sug, home });
    return out;
  };
  // 落到某一行：part 是第几份（-1 最后一份）；amt 落在金额上，否则落在「放到哪里」
  const root = useRef<HTMLDivElement>(null);
  const cellsOf = (tr: Element | undefined | null) => ({ pick: tr?.querySelector<HTMLElement>('[data-pick]'), amt: tr?.querySelector<HTMLInputElement>('[data-amt]') });
  const focusRow = (id: string, part: number, amt = false) => setTimeout(() => { const xs = [...(root.current?.querySelectorAll(`tr[data-slot="${id}"]`) ?? [])], c = cellsOf(xs.at(part)); (amt ? c.amt : c.pick)?.focus(); if (amt) c.amt?.select(); }, 30);
  // 回车、上下键：到下一行；还没选放到哪的落在那一格，选好了的落在金额上
  const step = (from: HTMLElement, by: number) => {
    const xs = [...(root.current?.querySelectorAll('tr[data-slot]') ?? [])].filter((r) => r.querySelector('[data-pick]')), i = xs.indexOf(from.closest('tr')!), c = cellsOf(xs[i + by]);
    if (c.pick?.dataset.blank !== undefined) c.pick.focus(); else { c.amt?.focus(); c.amt?.select(); }
  };
  // 把上一行的放法带下来：一份的整行照放，几份的按上一行的比例分；上一行的科目不对应这一行的，换成同一项目里对应的科目
  const above = (id: string) => { const i = seq.current.indexOf(id); for (let k = i - 1; k >= 0; k--) { const ps = partsOf(seq.current[k]).filter((p) => p.fp && p.sub && num(p.amount) > 0); if (ps.length) return ps; } return null; };
  const carry = (s: Slot) => {
    const ps = above(s.id); if (!ps || s.dis) return;
    const sum = sumOf(ps), home = partsOf(s.id)[0]?.home; let rem = s.total;
    const out = ps.map((p, i) => { const a = i === ps.length - 1 ? r2(rem) : r2((s.total * num(p.amount)) / sum); rem = r2(rem - a); return { fp: p.fp, sub: s.ok.has(p.sub) ? p.sub : mappedIn(p.fp, s.ok) || p.sub, amount: String(a), home }; });
    setParts(s.id, out); focusRow(s.id, 0, true);
  };
  const keys = (s: Slot) => (e: KeyboardEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); carry(s); return; }
    if (!el.matches('[data-pick],[data-amt]') || e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(el, e.key === 'ArrowDown' ? 1 : -1); }
    if (e.key === 'Enter' && el.matches('[data-amt]')) { e.preventDefault(); step(el, 1); }
  };

  const live = lines.filter((l) => !l.rejected_at && !isCoin(l));
  const coinLines = lines.filter((l) => !l.rejected_at && isCoin(l));
  const rejected = lines.filter((l) => l.rejected_at);
  const open = live.filter((l) => rest(l) > 0.005);
  const wasOpen = live.filter((l) => num(l.fixed) - sumOf(saved.get(l.id) ?? []) > 0.005);   // 保存前行留在原处
  // 各项目：本年度可用、已放（按页面上当前的数，含未保存的）、剩余
  const source = new Map(sources.filter((s) => s.year === year).map((s) => [s.fund_project_id, num(s.amount)]));
  const placed = new Map<string, number>();
  // 算力行原有的放法（0312 之前已有支出或兑换、没挪走的）也算已放
  for (const l of [...live, ...coinLines]) for (const p of partsOf(l.id)) if (p.fp && num(p.amount) > 0) placed.set(p.fp, r2((placed.get(p.fp) ?? 0) + num(p.amount)));
  for (const a of quarters) for (const p of partsOf(`q${a.q}`)) if (p.fp && num(p.amount) > 0) placed.set(p.fp, r2((placed.get(p.fp) ?? 0) + num(p.amount)));
  // 保存前各项目已放多少：只拦这次放多了的，已经超出的可以分几次挪走（与 0806 place_fits 一致）
  const placedWas = new Map<string, number>();
  for (const id of [...live.map((l) => l.id), ...coinLines.map((l) => l.id), ...quarters.map((a) => `q${a.q}`)]) for (const p of saved.get(id) ?? []) if (p.fp && num(p.amount) > 0) placedWas.set(p.fp, r2((placedWas.get(p.fp) ?? 0) + num(p.amount)));
  const fundIds = [...new Set([...source.keys(), ...placed.keys()])]
    .sort((a, b) => (source.get(b) ?? 0) - (source.get(a) ?? 0) || (fund.get(a)?.name ?? '').localeCompare(fund.get(b)?.name ?? ''));
  const leftOf = (fp: string) => (source.has(fp) ? r2(source.get(fp)! - (placed.get(fp) ?? 0)) : null);
  const fundOpts = funds.filter((f) => f.status === 'active' && (source.size === 0 || source.has(f.id))).sort((a, b) => (leftOf(b.id) ?? -1e15) - (leftOf(a.id) ?? -1e15) || a.name.localeCompare(b.name));
  const mappedIn = (fp: string, ok: Set<string>) => (subsOf.get(fp) ?? []).find((x) => ok.has(x.id))?.id ?? '';
  const placeName = (fp: string, sub: string) => `${fund.get(fp)?.name ?? fp} · ${sub ? subName.get(sub) ?? sub : t('选科目')}`;
  const leftText = (fp: string) => { const x = leftOf(fp); return x == null ? t('本年度没有列入') : x < -0.005 ? t('超出 {0}', { 0: money(-x) }) : t('还剩 {0}', { 0: money(x) }); };
  // 这个课题上次放到哪：先看本年度同一课题的别的行（同一预算科目的在前），再看上一年度的放法
  const topicId = (pid: string) => { const p = proj.get(pid); return p?.parent_id && p.layer === 'paper' ? p.parent_id : pid; };
  const lastOf = (s: Slot): { fp: string; sub: string }[] => {
    if (!s.topic) return [];
    const sc = new Map<string, number>(), put = (fp: string, sub: string, w: number) => {
      const x = s.ok.has(sub) ? sub : mappedIn(fp, s.ok);
      if (!x || fund.get(fp)?.status !== 'active' || !(subsOf.get(fp) ?? []).some((v) => v.id === x)) return;
      sc.set(`${fp}|${x}`, (sc.get(`${fp}|${x}`) ?? 0) + w * (s.ok.has(sub) ? 1e10 : 1)); };
    for (const l of live) if (l.id !== s.id && topicOf(l)?.id === s.topic) for (const p of partsOf(l.id)) if (p.fp && p.sub && !p.sug && num(p.amount) > 0) put(p.fp, p.sub, 1e6 + num(p.amount) / 1e3);
    for (const a of prev) if (topicId(a.project_id) === s.topic) put(a.fund_project_id, a.subject_id, num(a.amount) / 1e3);
    return [...sc].sort((a, b) => b[1] - a[1]).map(([k]) => { const [fp, sub] = k.split('|'); return { fp, sub }; });
  };
  const placesOf = (s: Slot | null): Place[] => {
    const one = (fp: string, sub: string, x: Partial<Place> = {}): Place => ({ fp, sub, name: placeName(fp, sub), right: leftText(fp), low: (leftOf(fp) ?? 0) < -0.005, ...x });
    const sug = s ? lastOf(s).slice(0, 3) : [], seen = new Set(sug.map((x) => `${x.fp}|${x.sub}`));
    const fit: Place[] = [], other: Place[] = [];
    for (const f of fundOpts) {
      if (!s) fit.push({ ...one(f.id, ''), name: t('{0} · 各行对应的科目', { 0: f.name }) });
      for (const x of subsOf.get(f.id) ?? []) if (!seen.has(`${f.id}|${x.id}`)) (s?.ok.has(x.id) ? fit : other).push(one(f.id, x.id, s?.ok.has(x.id) ? {} : { rest: !s || s.ok.size > 0 }));
    }
    return [...sug.map((x) => one(x.fp, x.sub, { tag: t('建议 · 这个课题上次用的') })), ...fit, ...other];
  };

  // 保存前的检查：每行合计不超过核定数；有金额的份要选了项目和科目
  const errors = dirty.flatMap((id) => {
    const ps = partsOf(id), out: string[] = [], a = quarters.find((x) => `q${x.q}` === id);
    if (a) {
      if (sumOf(ps) > num(a.due) + 0.005) out.push(t('{0}放的合计 {1} 超过应充值 {2}', { 0: a.label, 1: money(sumOf(ps)), 2: money(a.due) }));
      if (ps.some((p) => num(p.amount) > 0 && (!p.fp || !p.sub))) out.push(t('{0}有一份没选项目或科目', { 0: a.label }));
      if (ps.some((p) => num(p.amount) < 0)) out.push(t('{0}金额不得为负', { 0: a.label }));
      return out;
    }
    const l = lines.find((x) => x.id === id); if (!l) return [];
    if (sumOf(ps) > num(l.fixed) + 0.005) out.push(t('「{0}」放的合计 {1} 超过核定数 {2}', { 0: l.purpose, 1: money(sumOf(ps)), 2: money(l.fixed) }));
    if (ps.some((p) => num(p.amount) > 0 && (!p.fp || !p.sub))) out.push(unmapped(l) && ps.some((p) => p.fp && !p.sub)
      ? t('「{0}」没选科目：预算科目「{1}」还没有对应的学校科目，先到预算参数设置对应，或手选科目', { 0: l.purpose, 1: cat.get(l.category_id) ?? '' })
      : t('「{0}」有一份没选项目或科目', { 0: l.purpose }));
    if (accounted(l) && sumOf(ps) < num(l.fixed) - 0.005) out.push(t('「{0}」已核算完成，合计要等于核定数 {1}，还差 {2}', { 0: l.purpose, 1: money(l.fixed), 2: money(num(l.fixed) - sumOf(ps)) }));
    if (ps.some((p) => num(p.amount) < 0)) out.push(t('「{0}」金额不得为负', { 0: l.purpose }));
    return out;
  });

  if (source.size > 0 && dirty.length > 0 && !stored) for (const [fp, n] of placed) {
    if (n <= (placedWas.get(fp) ?? 0) + 0.005 || n <= (source.get(fp) ?? 0) + 0.005) continue;
    const name = fund.get(fp)?.name ?? fp;
    errors.push(source.has(fp) ? t('「{0}」本年度可用 {1}，这样放超出 {2}，请改放到还有余额的项目', { 0: name, 1: money(source.get(fp)!), 2: money(n - source.get(fp)!) }) : t('「{0}」没有列入本年度总预算，不能往上放', { 0: name }));
  }

  // 「保存」不能点时写明原因
  const saveWhy = busy ? '' : dirty.length === 0 ? '' : errors.length > 0 ? t('有 {0} 处要先改（见下方红字），改好才能保存', { 0: errors.length }) : '';
  const save = async () => {
    const ids = dirty.filter((id) => !/^q\d$/.test(id)), qs = dirty.filter((id) => /^q\d$/.test(id)).map((id) => Number(id.slice(1)));
    const pack = (at: { line_id: string } | { q: number }, all: Part[]) => { const ps = all.filter((p) => num(p.amount) > 0);
      return ps.length ? ps.map((p) => ({ ...at, fund_project_id: p.fp, subject_id: p.sub, amount: r2(num(p.amount)) })) : [at]; };
    const seen = (k: string) => base.current.get(k) ?? [];
    setBusy(true); setMsg({});
    try {
      await guarded(() => rpc('place_edit', { year, parts: ids.flatMap((id) => pack({ line_id: id }, partsOf(id))), was: ids.flatMap((id) => pack({ line_id: id }, seen(id))),
        api: qs.flatMap((q) => pack({ q }, partsOf(`q${q}`))), api_was: qs.flatMap((q) => pack({ q }, seen(`q${q}`))) }));
      setStored(true); setMsg({ ok: t('已保存 {0} 行。', { 0: dirty.length }) }); reload();
    }
    catch (e) { setMsg({ bad: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const suggest = async () => {
    setBusy(true); setMsg({});
    try {
      const got = (await rpc('suggest_placement', { year }) ?? []) as { line_id?: string; q?: number; fund_project_id: string; subject_id: string; amount: string | number }[];
      const next = { ...draft }, room = new Map([...source.keys()].map((f) => [f, leftOf(f) ?? 0])); let n = 0;
      const give = (s: Slot, fp: string, sub: string, max: number) => {
        const ps = next[s.id] ?? saved.get(s.id) ?? [], amt = r2(Math.min(max, left0(s, ps), room.get(fp) ?? 0));
        if (amt <= 0.005) return;
        next[s.id] = addTo(ps, fp, sub, amt, true); room.set(fp, r2((room.get(fp) ?? 0) - amt)); n++;
      };
      // 先放到这个课题上次用的项目：够放整行的优先；都不够的先放剩得下的
      for (const l of open) { const s = slotOf(l); if (locked(l)) continue; const r = left0(s, next[l.id] ?? partsOf(l.id)), c = lastOf(s).filter((x) => (room.get(x.fp) ?? 0) > 0.005), hit = c.find((x) => (room.get(x.fp) ?? 0) >= r) ?? c[0]; if (hit) give(s, hit.fp, hit.sub, r); }
      for (const x of got) {
        const a = x.q ? quarters.find((v) => v.q === x.q) : undefined, l = x.q ? undefined : lines.find((v) => v.id === x.line_id);
        const s = a ? qSlot(a) : l && !locked(l) ? slotOf(l) : null;
        if (s && editable) give(s, x.fund_project_id, x.subject_id, num(x.amount));
      }
      setDraft(next);
      const miss = [...open.filter((l) => !locked(l)).map(slotOf), ...quarters.map(qSlot)].filter((s) => left0(s, next[s.id] ?? saved.get(s.id) ?? []) > 0.005).length;
      setMsg(n ? { ok: t('已按建议填 {0} 处（标有「建议」），核对后点「保存」。', { 0: n }) + (miss ? t('还有 {0} 行没填满，要自己选。', { 0: miss }) : '') } : { ok: t('没有可给的建议：各项目本年度可用已放满，或还没放的行没有对应的科目。') });
    } catch (e) { setMsg({ bad: (e as Error).message }); }
    finally { setBusy(false); }
  };
  // 勾选的几行一起放：没放的部分放过去；勾了「已放好的也改」的，整行改放到这里
  const bulkPut = (to: Place) => {
    const next = { ...draft }, bad: string[] = []; let n = 0;
    for (const id of sel) {
      const s = slotById(id); if (!s || s.dis) continue;
      const sub = to.sub || mappedIn(to.fp, s.ok), r = left0(s);
      if (!sub) { bad.push(s.name); continue; }
      if (bulkAll) next[id] = [{ fp: to.fp, sub, amount: String(s.total), home: partsOf(id)[0]?.home }];
      else if (r > 0.005) next[id] = addTo(partsOf(id), to.fp, sub, r); else continue;
      n++;
    }
    setDraft(next); setSel(new Set()); setBulkAll(false);
    setMsg({ ok: t('已填 {0} 行，核对后点「保存」。', { 0: n }), bad: bad.length ? t('这几行在「{0}」里没有对应的科目，没有填：{1}', { 0: fund.get(to.fp)?.name ?? '', 1: bad.join(t('、')) }) : undefined });
  };
  const tick = (id: string, on: boolean, range: boolean) => {
    const xs = seq.current, a = last.current ? xs.indexOf(last.current) : -1, b = xs.indexOf(id), s = new Set(sel);
    for (const x of range && a >= 0 && b >= 0 ? xs.slice(Math.min(a, b), Math.max(a, b) + 1) : [id]) { if (slotById(x)?.dis === false && !x.startsWith('q')) { if (on) s.add(x); else s.delete(x); } }
    last.current = id; setSel(s);
  };
  const rejectAct = (l: LineExec) => setDlg({ title: t('驳回：{0}', { 0: l.purpose }), submitLabel: t('驳回'), danger: true,
    fields: [{ name: 'note', label: t('驳回理由（课题负责人会看到）'), type: 'area', required: true }],
    hint: t('核定数 {0}。驳回后这一行的放法清空，课题负责人会收到通知，在课题页调整这一行；调整审核通过后回到「还没放」。在此之前这一行挡着「核算完成」，也不能支出。', { 0: money(l.fixed) }),
    run: (v) => rpc('reject_line', { id: l.id, note: v.note }).then(() => { setDraft((d) => { const n = { ...d }; delete n[l.id]; return n; }); reload(); }) });
  const unrejectAct = (l: LineExec) => setDlg({ title: t('撤销驳回：{0}', { 0: l.purpose }), submitLabel: t('撤销驳回'), fields: [],
    hint: t('只用于驳回错了：撤销后这一行回到「还没放」，再放到项目·科目上。'), run: () => rpc('unreject_line', { id: l.id }).then(reload) });
  // 驳回行的调整（0311）：负责人在课题页提交，这里通过或退回
  const pendingOf = (id: string) => adjusts.find((a) => a.line_id === id && a.status === 'pending');
  const returnedOf = (id: string) => adjusts.filter((a) => a.line_id === id && a.status === 'returned').sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))[0];
  // 待重放（v 线 0580）：调整已通过、还没放够的行，标出来，放够了不再标
  const replayOf = (l: LineExec) => adjusts.some((a) => a.line_id === l.id && a.status === 'approved') && num(l.fixed) > num(l.allocated) + 0.005;
  const adjText = (a: LineAdjust) => num(a.amount) > 0 ? t('{0} · {1} · 核定数 {2}', { 0: a.category_name, 1: a.purpose, 2: money(a.amount) }) : t('撤掉这一行（核定数 0）');
  const approveAct = (l: LineExec, a: LineAdjust) => setDlg({ title: t('通过调整：{0}', { 0: l.purpose }), submitLabel: t('通过'), fields: [{ name: 'note', label: t('审核说明（选填）'), required: false }],
    hint: t('调整为：{0}。理由：{1}。通过后按调整改这一行、撤掉驳回，标为「待重放」，再放到项目·科目上；课题负责人会收到通知，放完后再通知一次。', { 0: adjText(a), 1: a.note }),
    run: (v) => rpc('decide_line_adjust', { id: a.id, ok: true, note: v.note || null }).then(reload) });
  const returnAct = (l: LineExec, a: LineAdjust) => setDlg({ title: t('退回调整：{0}', { 0: l.purpose }), submitLabel: t('退回'), danger: true,
    fields: [{ name: 'note', label: t('退回原因（课题负责人会看到）'), type: 'area', required: true }],
    hint: t('退回后这一行仍是驳回，课题负责人可以再调整。'), run: (v) => rpc('decide_line_adjust', { id: a.id, ok: false, note: v.note }).then(reload) });

  // ---------- 一行（几份就几行；没放的给一份空的） ----------
  const COLS = 7, TICK = "relative after:absolute after:-inset-3 after:content-['']";
  seq.current = [];
  // 「放到哪里」和金额两格，预算行、API 充值行共用
  const putCells = (s: Slot, p: Part, i: number, first: boolean) => {
    const sug = first && !s.dis && !p.fp ? lastOf(s).find((x) => (leftOf(x.fp) ?? 0) > 0.005) : undefined, up = first && !s.dis && !p.fp && !!above(s.id);
    const out = !!p.fp && source.size > 0 && !source.has(p.fp), over = p.fp && (leftOf(p.fp) ?? 0) < -0.005;
    return <>
      <td className="put" onKeyDown={keys(s)}>
        <PlacePick disabled={s.dis} blank={!p.fp || !p.sub} title={t('「{0}」放到', { 0: s.name })} text={p.fp ? placeName(p.fp, p.sub) : s.dis ? '—' : t('选项目 · 科目')} options={() => placesOf(s)}
          onPick={(x) => { editPart(s, i, { fp: x.fp, sub: x.sub }); focusRow(s.id, partIndex(s.id, i), true); }} />
        {(sug || up) && <span className="mt-1 flex flex-wrap gap-2">
          {sug && <Button size="sm" onClick={() => { editPart(s, i, sug); focusRow(s.id, 0, true); }}>{t('建议：{0}', { 0: placeName(sug.fp, sug.sub) })}</Button>}
          {up && <Button size="sm" title={t('把上一行的放法带下来（Ctrl+D）')} onClick={() => carry(s)}>{t('同上一行')}</Button>}</span>}
        {out && <Sub blk bad data-out="1">{t('这个项目没有列入本年度总预算，请改放')}</Sub>}
        {over && <Sub blk bad data-over="1">{t('这个项目已超出 {0}', { 0: money(-leftOf(p.fp)!) })}</Sub>}</td>
      <td className="r amt" onKeyDown={keys(s)}><Input data-amt="" type="text" inputMode="decimal" autoComplete="off" className="text-right tabular-nums" value={p.amount} disabled={s.dis} aria-label={t('金额')} onFocus={(e) => e.currentTarget.select()} onChange={(e) => editPart(s, i, { amount: e.target.value.replace(/[^\d.-]/g, '') })} />
        {p.sug && <Status tone="doing" className="mt-1">{t('建议')}</Status>}{p.card && <Sub>{t('已挂卡 {0}', { 0: p.card })}</Sub>}</td></>;
  };
  const partIndex = (id: string, i: number) => { const h = partsOf(id)[i]?.home; return group === 'fund' && h && !wasOpen.some((l) => l.id === id) && !id.startsWith('q') ? partsOf(id).slice(0, i).filter((p) => p.home === h).length : i; };
  const partActs = (s: Slot, p: Part, i: number, n: number, first: boolean) => !s.dis && <>
    {n > 1 && <Button size="sm" onClick={() => dropPart(s, i)} title={t('去掉这一份')}>{t('去掉')}</Button>}
    {first && <Button size="sm" onClick={() => split(s, p.home)} title={t('在下面加一份，金额先填还差的数')}>{t('拆分')}</Button>}</>;
  const gapNote = (r: number) => <>{r > 0.005 && <Sub bad data-gap="1">{t('还差')} {money(r)}</Sub>}{r < -0.005 && <Sub bad data-gap="-1">{t('超出')} {money(-r)}</Sub>}</>;
  const rowsOf = (l: LineExec, only?: (p: Part) => boolean, showTopic = true) => {
    const all = partsOf(l.id), s = slotOf(l), dis = locked(l);
    const idx = all.map((p, i) => [p, i] as const).filter(([p]) => !only || only(p));
    if (!only && idx.length === 0) idx.push([blankPart(), 0]);
    const tp = topicOf(l), d = isDirty(l.id);
    const out = idx.map(([p, i], k) => (
      <tr key={`${l.id}|${i}|${k}`} className={d ? 'dirty' : undefined} data-line={l.id} data-slot={l.id}>
        <td>{k === 0 && editable && !dis && <Checkbox className={TICK} checked={sel.has(l.id)} aria-label={t('选中')} title={t('按住 Shift 可连着选几行')} onClick={(e) => tick(l.id, !sel.has(l.id), e.shiftKey)} />}</td>
        <td>{k === 0 && showTopic && <>{tp?.name ?? '—'}<Sub>{tp?.code}</Sub></>}</td>
        <td className="wrap">{k === 0 && <>{l.purpose}{showTopic && <Sub className="acct-tp">{tp?.name ?? '—'} {tp?.code}</Sub>}<Sub blk>{cat.get(l.category_id) ?? '—'}</Sub>{replayOf(l) && <> <Status tone="wait">{t('待重放')}</Status></>}{l.school_hold && <> <Status tone="alert">{t('学校驳回 · 待重放')}</Status><Sub blk data-hold="1">{l.hold_note}</Sub></>}{planOf(l)}{unmappedNote(l)}</>}</td>
        <td className="r">{k === 0 && <>{money(l.fixed)}{gapNote(rest(l))}</>}</td>
        {putCells(s, p, i, k === 0)}
        <td className="r"><div className="flex flex-wrap items-center justify-end gap-2">
          {partActs(s, p, i, all.length, k === 0)}
          {k === 0 && editable && y.stage === 'fixed' && !dis && !accounted(l) && <Button size="sm" onClick={() => rejectAct(l)}>{t('驳回')}</Button>}
          {k === 0 && change(l)}
          {k === 0 && doneNote(l)}
        </div></td>
      </tr>));
    if (!seq.current.includes(l.id)) seq.current.push(l.id);
    return out;
  };
  // API 充值行：一季几份就几行
  const qRowsOf = (a: ApiRecharge) => {
    const s = qSlot(a), all = partsOf(s.id), d = isDirty(s.id);
    const idx = all.map((p, i) => [p, i] as const);
    if (idx.length === 0) idx.push([blankPart(), 0]);
    const out = idx.map(([p, i], k) => (
      <tr key={`q${a.q}|${i}`} className={d ? 'dirty' : undefined} data-q={a.q} data-slot={s.id}>
        <td />
        <td colSpan={2}>{k === 0 && <><b>{a.label}</b> <Sub>{t('应充值')}</Sub>{a.coin_total == null ? <Sub blk>{t('本季度兑换总数未公布')}</Sub>
          : <Sub blk bad={a.over}>{t('本季度兑换总数 {0}', { 0: money(a.coin_total) })}{a.over && t('，算力预算超出 {0}，请驳回部分算力行', { 0: money(num(a.due) - num(a.coin_total)) })}</Sub>}</>}</td>
        <td className="r">{k === 0 && <>{money(a.due)}{gapNote(qRest(a))}</>}</td>
        {putCells(s, p, i, k === 0)}
        <td className="r"><div className="flex flex-wrap items-center justify-end gap-2">{partActs(s, p, i, all.length, k === 0)}</div></td>
      </tr>));
    seq.current.push(s.id);
    return out;
  };
  // 算力行：只读，写各季度金额和已兑换；可以驳回
  const coinRow = (l: LineExec, showTopic = true) => { const tp = topicOf(l), canRej = editable && y.stage === 'fixed' && !issuedOf.get(tp?.id ?? '')?.issued_at; return (
    <tr key={l.id} data-line={l.id} data-coin="1"><td />
      <td>{showTopic && <>{tp?.name ?? '—'}<Sub>{tp?.code}</Sub></>}</td>
      <td className="wrap">{l.purpose}{showTopic && <Sub className="acct-tp">{tp?.name ?? '—'} {tp?.code}</Sub>}<Sub blk>{cat.get(l.category_id) ?? '—'}</Sub></td><td className="r">{money(l.fixed)}</td>
      <td colSpan={2} className="wrap"><Tag>{t('按季度 API 充值')}</Tag> <Sub>{[l.q1, l.q2, l.q3, l.q4].map((v, i) => t('第{0}季度 {1}', { 0: i + 1, 1: money(v) })).join(' · ')} · {t('已兑换')} {money(l.used)}</Sub></td>
      <td className="r"><div className="flex flex-wrap items-center justify-end gap-2">{canRej && <Button size="sm" onClick={() => rejectAct(l)}>{t('驳回')}</Button>}{change(l)}</div></td></tr>); };
  const apiDue = quarters.reduce((x, a) => x + num(a.due), 0), apiPl = quarters.reduce((x, a) => x + sumOf(partsOf(`q${a.q}`)), 0);
  const apiBody = (quarters.length > 0 || coinLines.length > 0) && <tbody key="api" id="acct-api">
    <tr className="grp"><th colSpan={COLS} scope="colgroup" className="bg-fill text-body font-semibold">{t('算力与模型接口 · 按季度 API 充值')}<Sub>{t('应充值合计 {0} · 已放 {1} · 算力行 {2} 行', { 0: money(apiDue), 1: money(apiPl), 2: coinLines.length })}</Sub></th></tr>
    {quarters.flatMap((a) => qRowsOf(a))}
    {coinLines.map((l) => coinRow(l))}
  </tbody>;
  const head = (label: ReactNode, extra?: ReactNode, ls: LineExec[] = []) => { const can = editable ? ls.filter((l) => !locked(l)) : [], on = can.length > 0 && can.every((l) => sel.has(l.id)); return <tr className="grp"><th colSpan={COLS} scope="colgroup" className="bg-fill text-body font-semibold">
    {can.length > 1 && <Checkbox className={cn(TICK, 'mr-3 inline-flex align-middle')} checked={on} aria-label={t('选中这一组')} onCheckedChange={() => { const x = new Set(sel); can.forEach((l) => (on ? x.delete(l.id) : x.add(l.id))); setSel(x); }} />}{label}{extra && <Sub> {extra}</Sub>}</th></tr>; };

  // ---------- 分组 ----------
  let body: ReactNode[] = [];
  if (group === 'fund') {
    if (wasOpen.length > 0) {
      body.push(<tbody key="open" id="acct-open">{head(t('还没放'), open.length ? t('{0} 行，合计 {1}', { 0: open.length, 1: money(open.reduce((s, l) => s + rest(l), 0)) }) : t('都填好了，保存后归到各项目下'), wasOpen)}{wasOpen.flatMap((l) => rowsOf(l))}</tbody>);
    }
    if (apiBody) body.push(apiBody);
    for (const fp of fundIds) {
      const src = source.get(fp) ?? 0, pl = placed.get(fp) ?? 0, left = r2(src - pl);
      const qps = (sb: string) => quarters.flatMap((a) => partsOf(`q${a.q}`).filter((p) => p.fp === fp && p.sub === sb && num(p.amount) > 0).map((p) => ({ a, p })));
      const subs = [...new Set([...live.flatMap((l) => partsOf(l.id).filter((p) => p.home?.startsWith(`${fp}|`)).map((p) => p.home!.split('|')[1])),
        ...quarters.flatMap((a) => partsOf(`q${a.q}`).filter((p) => p.fp === fp && num(p.amount) > 0).map((p) => p.sub))])]
        .sort((a, b) => (subName.get(a) ?? '').localeCompare(subName.get(b) ?? ''));
      body.push(<tbody key={fp} data-fund={fp}>
        {head(fund.get(fp)?.name ?? t('（项目已删除）'), <>{t('本年度可用')} {money(src)} · {t('已放')} {money(pl)} · {t('剩余')} <b className={left < 0 ? 'text-bad' : undefined}>{money(left)}</b>
          {/* 06 登记学校下达后（0314）：写卡号；已放多于学校下达的科目标出来 */}
          {(() => { const sc = school.find((x) => x.fund_project_id === fp && x.issue_id); return sc && <>{' · '}<span data-card={sc.card_no ?? ''}>{t('学校下达 {0}', { 0: sc.card_no ?? '' })}</span>
            {(sc.over ?? []).length > 0 && <b className="text-bad">{' · '}{t('超出学校下达：{0}', { 0: (sc.over ?? []).map((o) => o.subject_name).join(t('、')) })}</b>}</>; })()}</>)}
        {subs.length === 0 ? <tr><td colSpan={COLS} className="text-muted-foreground">{pl > 0 ? t('放到这里的还没保存，保存后列在这里。') : t('还没有预算行放到这个项目上。')}</td></tr> : subs.flatMap((sb) => {
          const at = `${fp}|${sb}`, ls = live.filter((l) => partsOf(l.id).some((p) => p.home === at));
          const aps = qps(sb);
          const tot = ls.reduce((s, l) => s + partsOf(l.id).filter((p) => p.home === at).reduce((x, p) => x + num(p.amount), 0), 0) + aps.reduce((x, v) => x + num(v.p.amount), 0);
          return [<tr key={`${fp}|${sb}`} className="grp2"><td /><td colSpan={COLS - 1}><b>{subName.get(sb) ?? '—'}</b><Sub>{t('{0} 行，合计 {1}', { 0: ls.length + aps.length, 1: money(tot) })}</Sub></td></tr>,
            ...ls.flatMap((l) => rowsOf(l, (p) => p.home === at)),
            ...aps.map(({ a, p }) => <tr key={`${fp}|${sb}|q${a.q}`} data-q={a.q}><td /><td colSpan={3}>{a.label}</td><td>{placeName(fp, sb)}</td><td className="r">{money(p.amount)}{p.card && <Sub>{t('已挂卡 {0}', { 0: p.card })}</Sub>}</td><td /></tr>)];
        })}
      </tbody>);
    }
  } else {
    const tops = [...new Set(lines.map((l) => topicOf(l)?.id ?? l.project_id))]
      .map((id) => ({ id, p: proj.get(id), tv: issuedOf.get(id) })).sort((a, b) => (a.p?.code ?? '').localeCompare(b.p?.code ?? ''));
    body = tops.map(({ id, p, tv }) => {
      const ls = live.filter((l) => (topicOf(l)?.id ?? l.project_id) === id), cs = coinLines.filter((l) => (topicOf(l)?.id ?? l.project_id) === id);
      const fx = ls.reduce((s, l) => s + num(l.fixed), 0) + cs.reduce((s, l) => s + num(l.fixed), 0), pl = ls.reduce((s, l) => s + sumOf(partsOf(l.id)), 0);
      return <tbody key={id} data-topic={id}>
        {head(<>{p?.name ?? '—'}<Sub>{p?.code}</Sub></>, <>{t('核定数')} {money(fx)} · {t('已放')} {money(pl)} · {tv?.issued_at ? <Status tone="done">{t('核算完成')}</Status> : <Status tone="wait">{t('未完成')}</Status>} {tv && topicActs?.(tv)} {addLine(id)}</>, ls)}
        {ls.length + cs.length === 0 ? <tr><td colSpan={COLS} className="text-muted-foreground">{t('各行都已驳回。')}</td></tr> : ls.flatMap((l) => rowsOf(l, undefined, false))}
        {cs.map((l) => coinRow(l, false))}
      </tbody>;
    });
    if (quarters.length > 0) body.unshift(<tbody key="api" id="acct-api">
      <tr className="grp"><th colSpan={COLS} scope="colgroup" className="bg-fill text-body font-semibold">{t('算力与模型接口 · 按季度 API 充值')}<Sub>{t('应充值合计 {0} · 已放 {1}', { 0: money(apiDue), 1: money(apiPl) })}</Sub></th></tr>
      {quarters.flatMap((a) => qRowsOf(a))}
    </tbody>);
  }
  if (rejected.length > 0) body.push(<tbody key="rejected" id="acct-rejected">
    {head(t('已驳回'), t('{0} 行，挡着核算完成：等课题负责人调整、审核通过后再放', { 0: rejected.length }))}
    {rejected.map((l) => { const tp = topicOf(l), pa = pendingOf(l.id), ra = returnedOf(l.id), open = editable && y.stage === 'fixed' && (!!l.school_hold || !(issuedOf.get(tp?.id ?? '')?.issued_at)); return (
      <tr key={l.id} data-line={l.id} data-rejected="1"><td /><td>{tp?.name ?? '—'}<Sub>{tp?.code}</Sub></td><td className="wrap">{l.purpose}<Sub className="acct-tp">{tp?.name ?? '—'} {tp?.code}</Sub><Sub blk>{cat.get(l.category_id) ?? '—'}</Sub></td>
        <td className="r">{money(l.fixed)}</td>
        <td colSpan={2} className="wrap"><Status tone="alert">{t('已驳回')}</Status> {l.reject_note}<Sub>{l.rejected_by_name ?? ''} {day(l.rejected_at)}</Sub>
          <div>{pa ? <><Status tone="wait">{t('调整待审')}</Status> {adjText(pa)}<Sub>{pa.submitted_by_name ?? ''} {day(pa.submitted_at)}{t('：')}{pa.note}</Sub></>
            : <><Tag>{t('等负责人调整')}</Tag>{ra && <Sub>{t('上次调整已退回：{0}', { 0: ra.decide_note ?? '' })}</Sub>}</>}</div></td>
        <td className="r"><div className="flex flex-wrap items-center justify-end gap-2">{pa ? (open && pa.can_decide && <><Button size="sm" kind="primary" onClick={() => approveAct(l, pa)}>{t('通过')}</Button><Button size="sm" onClick={() => returnAct(l, pa)}>{t('退回')}</Button></>)
          : open && <Button size="sm" onClick={() => unrejectAct(l)}>{t('撤销驳回')}</Button>}</div></td></tr>); })}
  </tbody>);

  const gapSum = r2(open.reduce((x, l) => x + rest(l), 0) + quarters.reduce((x, a) => x + Math.max(qRest(a), 0), 0)), gapN = open.length + quarters.filter((a) => qRest(a) > 0.005).length;
  const barFunds = fundIds.map((f) => ({ f, left: leftOf(f), n: placed.get(f) ?? 0 })).sort((a, b) => Number((b.left ?? -b.n) < -0.005) - Number((a.left ?? -a.n) < -0.005));
  const selFull = [...sel].some((id) => { const x = slotById(id); return !!x && left0(x) <= 0.005; });
  const ROW = 'flex items-center gap-2 max-md:overflow-x-auto max-md:*:flex-none md:flex-wrap';
  return (
    <div id="account-table" ref={root}>
      <div className="acct-bar sticky top-12 z-20 mb-4 space-y-2 rounded-xl bg-card px-4 py-3 text-sub ring-1 ring-sep">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label={t('分组')} size="sm" value={group} onChange={setGroup} options={[['fund', t('按项目·科目')], ['topic', t('按课题')]]} />
          {editable && <>
            <Button size="sm" disabled={busy || stored || gapN === 0} title={t('先用这个课题上次的项目，只填还没放的')} onClick={() => void suggest()}>{t('按建议填')}</Button>
            <Button size="sm" kind="primary" disabled={busy || stored || dirty.length === 0 || errors.length > 0} onClick={() => void save()}>{dirty.length > 0 && !stored ? t('保存（{0} 行）', { 0: dirty.length }) : t('保存')}</Button>
            {dirty.length > 0 && !stored && <><Button size="sm" disabled={busy} onClick={() => { setDraft({}); setMsg({}); }}>{t('放弃修改')}</Button>
              <Status tone="wait">{tn('{0} 行未保存', { 0: dirty.length })}</Status></>}
            {saveWhy && <span className="text-muted-foreground" data-save-why="1">{saveWhy}</span>}
          </>}
          {gapN > 0 && <span className="text-muted-foreground" data-gap-sum="1">{t('还有 {0} 行没放满，差 {1}', { 0: gapN, 1: money(gapSum) })}</span>}
        </div>
        {editable && sel.size > 0 && <div className={ROW} id="acct-bulk">
          <span>{t('已选 {0} 行', { 0: sel.size })}</span>
          <PlacePick small title={t('选中的行放到')} text={bulkAll ? t('整行都改放到…') : t('没放的部分放到…')} options={() => placesOf(null)} onPick={bulkPut} />
          {selFull && <label className="inline-flex items-center gap-2 max-md:min-h-11"><Checkbox checked={bulkAll} onCheckedChange={(c) => setBulkAll(c === true)} />{t('已放好的也改')}</label>}
          <Button size="sm" onClick={() => setSel(new Set())}>{t('取消选择')}</Button>
        </div>}
        {barFunds.length > 0 && <div className="flex max-h-12 gap-x-4 gap-y-1 overflow-y-auto text-small text-muted-foreground max-md:overflow-x-auto md:flex-wrap" aria-label={t('各项目还剩')}>{barFunds.map(({ f, left, n }) => { const x = left ?? -n; return <span key={f} className={cn('whitespace-nowrap max-md:flex-none md:max-w-96 md:truncate', x < -0.005 && 'text-bad')} title={fund.get(f)?.name}>
          {fund.get(f)?.name ?? t('（项目已删除）')} {x < -0.005 ? t('超出') : t('还剩')} <b className={cn('font-semibold tabular-nums', x >= -0.005 && 'text-foreground')}>{money(Math.abs(x))}</b></span>; })}</div>}
        {msg.ok && <div role="status">{msg.ok}</div>}
        {msg.bad && <Note tone="bad">{msg.bad}</Note>}
        {errors.length > 0 && <Note tone="bad" className="max-h-28 overflow-y-auto">{errors.join(t('；'))}</Note>}
      </div>
      {lines.length === 0 ? <Empty>{t('暂无核定数大于 0 的预算行。')}</Empty> : (
        <TableBox tight className="acct-box" label={t('核算表')} table={cn('acct', group === 'topic' && 'nt')}>
          <thead><tr><th /><th>{t('课题')}</th><th>{t('用途 · 类别')}</th><th className="r">{t('核定数')}</th><th>{t('放到：项目 · 科目')}</th><th className="r">{t('金额')}</th><th /></tr></thead>
          {body}
        </TableBox>
      )}
      {dlg && <ActDialog title={dlg.title} hint={dlg.hint} fields={dlg.fields} submitLabel={dlg.submitLabel} danger={dlg.danger} onSubmit={dlg.run} onClose={() => setDlg(null)} />}
    </div>
  );
}
