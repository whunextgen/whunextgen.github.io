import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { guarded } from '../finedit';
import { rpc, type ApiRecharge, type BudgetAlloc, type BudgetCategory, type BudgetSource, type BudgetYear, type Card, type CategorySubject, type FundProject, type LineAdjust, type LineExec, type LineItem, type Project, type SchoolProject, type Subject } from '../api';
import { ActionDialog, Badge, Empty, day, money, num, type Field } from '../ui';
import { t, tn } from '../i18n';
import { yearHref } from '../nav';
import { LineChange, sourceOptions, type ChangeOpen, type FixedChangeRow } from './LineChange';

// 年度预算第 04 步核算的一张表（0309，中心负责人 2026-12-09 定）：财务岗把每一行预算的核定数放到「项目 · 科目 · 金额」上，不用卡号；
// 经费卡到第 06 步下达时再挂。放不下的行驳回给课题负责人（reject_line）。
// 默认按项目·科目分组：先是「还没放」，再是每个项目（本年度可用 = 方案里的 budget_source，已放，剩余），项目下按科目；可切换按课题分组。
// 改动先记在页面上（标黄），「保存」一次调 place_lines；「按建议填」调 suggest_placement，只填还没放的部分，保存前标「建议」。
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

export interface PlaceTopic { project_id: string; code: string; name: string; issued_at: string | null; fixed: string; allocated: string; can_issue: boolean; can_unissue: boolean; rejected?: string; open_n?: number; rejected_n?: number }
type Part = { fp: string; sub: string; amount: string; sug?: boolean; card?: string | null };
const r2 = (x: number) => Math.round(x * 100) / 100;
const sumOf = (ps: Part[]) => r2(ps.reduce((s, p) => s + num(p.amount), 0));
const key = (ps: Part[]) => ps.filter((p) => num(p.amount) > 0).map((p) => `${p.fp}|${p.sub}|${r2(num(p.amount))}`).sort().join(',');

export function AccountTable({ y, lines, allocs, funds, sources, subjects, cards, map, cats, projects, topics, adjusts = [], api = [], items = [], school = [], changes = [], changeOpen = [], editable, reload, topicActs }: {
  y: BudgetYear; lines: LineExec[]; allocs: BudgetAlloc[]; funds: FundProject[]; sources: BudgetSource[]; subjects: Subject[]; cards: Card[]; map: CategorySubject[];
  cats: BudgetCategory[]; projects: Project[]; topics: PlaceTopic[]; adjusts?: LineAdjust[]; api?: ApiRecharge[]; items?: LineItem[]; school?: SchoolProject[]; changes?: FixedChangeRow[]; changeOpen?: ChangeOpen[]; editable: boolean; reload: () => void; topicActs?: (tv: PlaceTopic) => ReactNode;
}) {
  const year = y.year;
  const [draft, setDraft] = useState<Record<string, Part[]>>({});
  const [qdraft, setQdraft] = useState<Record<number, Part[]>>({});
  const [group, setGroup] = useState<'fund' | 'topic'>('fund');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState({ fp: '', sub: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; bad?: string }>({});
  const [dlg, setDlg] = useState<{ title: string; hint: string; fields: Field[]; submitLabel: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> } | null>(null);

  const cat = new Map(cats.map((c) => [c.id, c.name]));
  // 设备行的资源计划（0313）：几项、合计对核定数；没填的标「资源计划未填」。只提示，不挡核算完成（equipment_plan_ok 只用来显示）
  const assetCat = new Set(cats.filter((c) => c.asset).map((c) => c.id));
  const laborCat = new Set(cats.filter((c) => c.labor).map((c) => c.id));
  const planOf = (l: LineExec) => {
    // 劳务行经工资表发放（0315），不走支出申请
    if (laborCat.has(l.category_id)) return <span className="sub2 blk" data-labor="1">{t('经工资表发放')}</span>;
    if (!assetCat.has(l.category_id)) return null;
    const its = items.filter((i) => i.line_id === l.id);
    if (its.length === 0) return <span className="blk" data-plan="none"><Badge tone="warn">{t('资源计划未填')}</Badge></span>;
    const total = its.reduce((s, i) => s + num(i.amount), 0), over = total > num(l.fixed) + 0.005;
    return <span className={`sub2 blk ${over ? 'neg' : ''}`} data-plan={over ? 'over' : 'ok'}>{t('资源计划 {0} 项，合计 {1}', { 0: its.length, 1: money(total) })}{over ? t('，超过核定数 {0}', { 0: money(total - num(l.fixed)) }) : ''}</span>;
  };
  const proj = new Map(projects.map((p) => [p.id, p]));
  // 预算科目没有对应学校科目的（0355 起写明原因）：项目下的科目不会自动选上，要先到年度预算「设置」（原预算参数）里对应
  const unmapped = (l: LineExec) => !map.some((m) => m.category_id === l.category_id);
  const unmappedNote = (l: LineExec) => unmapped(l) && <span className="sub2 blk neg" data-unmapped="1">{t('预算科目「{0}」还没有对应的学校科目，项目下的科目要手选', { 0: cat.get(l.category_id) ?? '' })} <a href={yearHref(year, 'settings')}>{t('去预算参数设置对应')}</a></span>;
  const fund = new Map(funds.map((f) => [f.id, f]));
  const subName = new Map(subjects.map((s) => [s.id, s.name]));
  const subsOf = useMemo(() => { const m = new Map<string, Subject[]>(); for (const f of funds) m.set(f.id, projectSubjectsOf(subjects, cards, f)); return m; }, [funds, subjects, cards]);
  const topicOf = (l: LineExec) => { const p = proj.get(l.project_id); return p?.parent_id && p.layer === 'paper' ? proj.get(p.parent_id) ?? p : p; };
  const issuedOf = new Map(topics.map((tv) => [tv.project_id, tv]));
  // 评定完成后（fixed）已核算完成的课题先撤回核算再改；登记学校下达后（issued）复盘调增的行照常补放
  // 学校驳回后待重放的行（0641）：所在课题已核算完成也可以放、驳回
  // 待补放的行（0754：调整申请同意后调增的、新加的）不用撤回核算，直接放
  const topup = (l: LineExec) => num(l.fixed) > num(l.allocated) + 0.005;
  const issuedLock = (l: LineExec) => y.stage === 'fixed' && !l.rejected_at && !l.school_hold && !topup(l) && !!issuedOf.get(topicOf(l)?.id ?? '')?.issued_at;
  const locked = (l: LineExec) => !editable || !!l.rejected_at || issuedLock(l);
  // 议题 #344：核算完成后行是灰的，「拆分」也没了；在行上写明要先撤回核算。核算按整年（0640），撤回在工具栏里，行上不另给按钮
  const lockedNote = (l: LineExec) => editable && issuedLock(l) && <span className="blk" data-issued-lock="1">
    <span className="sub2">{t('已核算完成，改项目·科目或拆分先在工具栏里撤回核算（整年）')}</span></span>;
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
      else ps.push({ fp: a.fund_project_id, sub: a.subject_id, amount: String(num(a.amount)), card: a.card_no ?? a.card_name });
      m.set(a.line_id, ps);
    }
    return m;
  }, [allocs]);
  // 动手改这一行时看到的放法：保存时一起带上，中途被别人放过的不盖掉（0759）
  const base = useRef(new Map<string, Part[]>());
  const partsOf = (id: string) => draft[id] ?? saved.get(id) ?? [];
  const dirty = Object.keys(draft).filter((id) => key(draft[id]) !== key(saved.get(id) ?? []));
  const isDirty = (id: string) => dirty.includes(id);
  const rest = (l: LineExec) => r2(num(l.fixed) - sumOf(partsOf(l.id)));
  // API 充值行：每季一条，已保存的各份同一项目·科目合成一份
  const coinCat = new Set(cats.filter((c) => c.coin).map((c) => c.id));
  const isCoin = (l: LineExec) => coinCat.has(l.category_id);
  const quarters = api.filter((a) => a.year === year).sort((a, b) => a.q - b.q);
  const qSaved = useMemo(() => {
    const m = new Map<number, Part[]>();
    for (const a of api) for (const x of a.parts ?? []) {
      const ps = m.get(a.q) ?? [];
      const p = ps.find((v) => v.fp === x.fund_project_id && v.sub === x.subject_id);
      if (p) { p.amount = String(r2(num(p.amount) + num(x.amount))); if (x.card_no) p.card = [p.card, x.card_no].filter(Boolean).join(t('、')); }
      else ps.push({ fp: x.fund_project_id, sub: x.subject_id, amount: String(num(x.amount)), card: x.card_no });
      m.set(a.q, ps);
    }
    return m;
  }, [api]);
  const qPartsOf = (q: number) => qdraft[q] ?? qSaved.get(q) ?? [];
  const qDirty = Object.keys(qdraft).map(Number).filter((q) => key(qdraft[q]) !== key(qSaved.get(q) ?? []));
  useEffect(() => {
    const live = new Set([...Object.keys(draft), ...Object.keys(qdraft).map((q) => `q${q}`)]);
    for (const k of base.current.keys()) if (!live.has(k)) base.current.delete(k);
    for (const id of Object.keys(draft)) if (!base.current.has(id)) base.current.set(id, saved.get(id) ?? []);
    for (const q of Object.keys(qdraft)) if (!base.current.has(`q${q}`)) base.current.set(`q${q}`, qSaved.get(Number(q)) ?? []);
  }, [draft, qdraft]);   // eslint-disable-line react-hooks/exhaustive-deps
  const qRest = (a: ApiRecharge) => r2(num(a.due) - sumOf(qPartsOf(a.q)));
  const coinSubs = new Set(map.filter((m) => coinCat.has(m.category_id)).map((m) => m.subject_id));
  const editQ = (a: ApiRecharge, i: number, patch: Partial<Part>) => {
    const ps = [...qPartsOf(a.q)];
    while (ps.length <= i) ps.push({ fp: '', sub: '', amount: '' });
    const p = { ...ps[i], ...patch, sug: false };
    if (patch.fp !== undefined) {
      const list = subsOf.get(patch.fp) ?? [];
      p.sub = list.find((x) => coinSubs.has(x.id))?.id ?? (list.some((x) => x.id === p.sub) ? p.sub : '');
      if (!p.amount) p.amount = String(Math.max(qRest(a), 0));
      p.card = null;
    }
    ps[i] = p;
    setQdraft((d) => ({ ...d, [a.q]: ps }));
  };

  // 离开前提醒：关页、刷新，或点站内链接
  useEffect(() => {
    if (dirty.length + qDirty.length === 0) return;
    const warn = t('核算表有未保存的修改，离开后这些修改不保存。确定离开？');
    const before = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    const click = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.closest('#account-table')) return;
      if (!confirm(warn)) { e.preventDefault(); e.stopPropagation(); }
    };
    addEventListener('beforeunload', before); document.addEventListener('click', click, true);
    return () => { removeEventListener('beforeunload', before); document.removeEventListener('click', click, true); };
  }, [dirty.length + qDirty.length]);

  const setParts = (id: string, ps: Part[]) => setDraft((d) => ({ ...d, [id]: ps }));
  const editPart = (l: LineExec, i: number, patch: Partial<Part>) => {
    const ps = [...partsOf(l.id)];
    while (ps.length <= i) ps.push({ fp: '', sub: '', amount: '' });
    const p = { ...ps[i], ...patch, sug: false };
    // 换了项目：科目改成这个项目里与该行预算科目对应的第一个（没有的留空）
    if (patch.fp !== undefined) {
      const ok = new Set(map.filter((m) => m.category_id === l.category_id).map((m) => m.subject_id));
      const list = subsOf.get(patch.fp) ?? [];
      p.sub = list.find((s) => ok.has(s.id))?.id ?? (list.some((s) => s.id === p.sub) ? p.sub : '');
      if (!p.amount) p.amount = String(Math.max(rest(l), 0));
      p.card = null;
    }
    ps[i] = p;
    setParts(l.id, ps);
  };
  const dropPart = (l: LineExec, i: number) => setParts(l.id, partsOf(l.id).filter((_, k) => k !== i));
  const split = (l: LineExec) => setParts(l.id, [...partsOf(l.id), { fp: '', sub: '', amount: String(Math.max(rest(l), 0)) }]);
  const addTo = (ps: Part[], fp: string, sub: string, amt: number, sug = false): Part[] => {
    const out = ps.filter((p) => p.fp || num(p.amount) > 0);
    const i = out.findIndex((p) => p.fp === fp && p.sub === sub);
    if (i >= 0) out[i] = { ...out[i], amount: String(r2(num(out[i].amount) + amt)), sug };
    else out.push({ fp, sub, amount: String(r2(amt)), sug });
    return out;
  };

  const live = lines.filter((l) => !l.rejected_at && !isCoin(l));
  const coinLines = lines.filter((l) => !l.rejected_at && isCoin(l));
  const rejected = lines.filter((l) => l.rejected_at);
  const open = live.filter((l) => rest(l) > 0.005);
  // 各项目：本年度可用、已放（按页面上当前的数，含未保存的）、剩余
  const source = new Map(sources.filter((s) => s.year === year).map((s) => [s.fund_project_id, num(s.amount)]));
  const placed = new Map<string, number>();
  // 算力行原有的放法（0312 之前已有支出或兑换、没挪走的）也算已放
  for (const l of [...live, ...coinLines]) for (const p of partsOf(l.id)) if (p.fp && num(p.amount) > 0) placed.set(p.fp, r2((placed.get(p.fp) ?? 0) + num(p.amount)));
  for (const a of quarters) for (const p of qPartsOf(a.q)) if (p.fp && num(p.amount) > 0) placed.set(p.fp, r2((placed.get(p.fp) ?? 0) + num(p.amount)));
  const fundIds = [...new Set([...source.keys(), ...placed.keys()])]
    .sort((a, b) => (source.get(b) ?? 0) - (source.get(a) ?? 0) || (fund.get(a)?.name ?? '').localeCompare(fund.get(b)?.name ?? ''));
  const fundOpts = funds.filter((f) => f.status === 'active').sort((a, b) => a.name.localeCompare(b.name));

  // 保存前的检查：每行合计不超过核定数；有金额的份要选了项目和科目
  const errors = dirty.flatMap((id) => {
    const l = lines.find((x) => x.id === id); if (!l) return [];
    const ps = partsOf(id), out: string[] = [];
    if (sumOf(ps) > num(l.fixed) + 0.005) out.push(t('「{0}」放的合计 {1} 超过核定数 {2}', { 0: l.purpose, 1: money(sumOf(ps)), 2: money(l.fixed) }));
    if (ps.some((p) => num(p.amount) > 0 && (!p.fp || !p.sub))) out.push(unmapped(l) && ps.some((p) => p.fp && !p.sub)
      ? t('「{0}」没选科目：预算科目「{1}」还没有对应的学校科目，先到预算参数设置对应，或手选科目', { 0: l.purpose, 1: cat.get(l.category_id) ?? '' })
      : t('「{0}」有一份没选项目或科目', { 0: l.purpose }));
    if (ps.some((p) => num(p.amount) < 0)) out.push(t('「{0}」金额不得为负', { 0: l.purpose }));
    return out;
  }).concat(qDirty.flatMap((q) => {
    const a = quarters.find((x) => x.q === q); if (!a) return [];
    const ps = qPartsOf(q), out: string[] = [];
    if (sumOf(ps) > num(a.due) + 0.005) out.push(t('{0}放的合计 {1} 超过应充值 {2}', { 0: a.label, 1: money(sumOf(ps)), 2: money(a.due) }));
    if (ps.some((p) => num(p.amount) > 0 && (!p.fp || !p.sub))) out.push(t('{0}有一份没选项目或科目', { 0: a.label }));
    if (ps.some((p) => num(p.amount) < 0)) out.push(t('{0}金额不得为负', { 0: a.label }));
    return out;
  }));

  // 「保存」不能点时写明原因
  const saveWhy = busy ? '' : dirty.length + qDirty.length === 0 ? t('没有未保存的修改') : errors.length > 0 ? t('有 {0} 处要先改（见下方红字），改好才能保存', { 0: errors.length }) : '';
  const save = async () => {
    const pack = (at: { line_id: string } | { q: number }, all: Part[]) => { const ps = all.filter((p) => num(p.amount) > 0);
      return ps.length ? ps.map((p) => ({ ...at, fund_project_id: p.fp, subject_id: p.sub, amount: r2(num(p.amount)) })) : [at]; };
    const seen = (k: string) => base.current.get(k) ?? [];
    setBusy(true); setMsg({});
    try {
      await guarded(() => rpc('place_edit', { year, parts: dirty.flatMap((id) => pack({ line_id: id }, partsOf(id))), was: dirty.flatMap((id) => pack({ line_id: id }, seen(id))),
        api: qDirty.flatMap((q) => pack({ q }, qPartsOf(q))), api_was: qDirty.flatMap((q) => pack({ q }, seen(`q${q}`))) }));
      setDraft({}); setQdraft({}); setMsg({ ok: t('已保存 {0} 行。', { 0: dirty.length + qDirty.length }) }); reload();
    }
    catch (e) { setMsg({ bad: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const suggest = async () => {
    setBusy(true); setMsg({});
    try {
      const got = (await rpc('suggest_placement', { year }) ?? []) as { line_id?: string; q?: number; fund_project_id: string; subject_id: string; amount: string | number }[];
      const next = { ...draft }, qnext = { ...qdraft }; let n = 0;
      for (const x of got) {
        if (x.q) {   // API 充值行
          const a = quarters.find((v) => v.q === x.q); if (!a || !editable) continue;
          const ps = qnext[a.q] ?? qSaved.get(a.q) ?? [];
          const amt = Math.min(num(x.amount), r2(num(a.due) - sumOf(ps)));
          if (amt <= 0.005) continue;
          qnext[a.q] = addTo(ps, x.fund_project_id, x.subject_id, amt, true); n++;
          continue;
        }
        const l = lines.find((v) => v.id === x.line_id); if (!l || locked(l)) continue;
        const ps = next[l.id] ?? saved.get(l.id) ?? [];
        const amt = Math.min(num(x.amount), r2(num(l.fixed) - sumOf(ps)));
        if (amt <= 0.005) continue;
        next[l.id] = addTo(ps, x.fund_project_id, x.subject_id, amt, true); n++;
      }
      setDraft(next); setQdraft(qnext);
      setMsg(n ? { ok: t('已按建议填 {0} 处（标有「建议」），核对后点「保存」。', { 0: n }) } : { ok: t('没有可给的建议：各项目本年度可用已放满，或还没放的行没有对应的科目。') });
    } catch (e) { setMsg({ bad: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const bulkPut = () => {
    if (!bulk.fp || !bulk.sub) return;
    const next = { ...draft };
    for (const id of sel) { const l = lines.find((v) => v.id === id); if (!l || locked(l)) continue; const r = rest(l); if (r <= 0.005) continue; next[id] = addTo(partsOf(id), bulk.fp, bulk.sub, r); }
    setDraft(next); setSel(new Set());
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
  const COLS = 9;
  const subjSelect = (l: LineExec, p: Part, i: number, dis: boolean) => (
    <select value={p.sub} disabled={dis || !p.fp} onChange={(e) => editPart(l, i, { sub: e.target.value })} aria-label={t('科目')}>
      <option value="">{p.fp ? t('选科目') : '—'}</option>
      {(subsOf.get(p.fp) ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      {p.sub && !(subsOf.get(p.fp) ?? []).some((s) => s.id === p.sub) && <option value={p.sub}>{subName.get(p.sub) ?? p.sub}</option>}
    </select>
  );
  const rowsOf = (l: LineExec, only?: (p: Part) => boolean, showTopic = true) => {
    const all = partsOf(l.id), dis = locked(l);
    const idx = all.map((p, i) => [p, i] as const).filter(([p]) => !only || only(p));
    if (!only && idx.length === 0) idx.push([{ fp: '', sub: '', amount: '' }, 0]);
    const r = rest(l), tp = topicOf(l), d = isDirty(l.id);
    return idx.map(([p, i], k) => (
      <tr key={`${l.id}|${i}|${k}`} className={[k > 0 ? 'subrow' : '', d ? 'dirty' : ''].join(' ').trim() || undefined} data-line={l.id}>
        <td>{k === 0 && editable && !dis && <input type="checkbox" checked={sel.has(l.id)} aria-label={t('选中')} onChange={(e) => { const s = new Set(sel); if (e.target.checked) s.add(l.id); else s.delete(l.id); setSel(s); }} />}</td>
        <td>{k === 0 && showTopic && <>{tp?.name ?? '—'}<span className="sub2">{tp?.code}</span></>}</td>
        <td className="wrap">{k === 0 && <>{l.purpose}{replayOf(l) && <> <Badge tone="warn">{t('待重放')}</Badge></>}{l.school_hold && <> <Badge tone="bad">{t('学校驳回 · 待重放')}</Badge><span className="sub2 blk" data-hold="1">{l.hold_note}</span></>}{planOf(l)}{unmappedNote(l)}</>}</td>
        <td>{k === 0 && (cat.get(l.category_id) ?? '—')}</td>
        <td className="r">{k === 0 && <>{money(l.fixed)}{r > 0.005 && <span className="sub2 neg">{t('还差')} {money(r)}</span>}{r < -0.005 && <span className="sub2 neg">{t('超出')} {money(-r)}</span>}</>}</td>
        <td><select value={p.fp} disabled={dis} onChange={(e) => editPart(l, i, { fp: e.target.value })} aria-label={t('项目')}>
          <option value="">{t('选项目')}</option>
          {fundOpts.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          {p.fp && !fundOpts.some((f) => f.id === p.fp) && <option value={p.fp}>{fund.get(p.fp)?.name ?? p.fp}</option>}
        </select></td>
        <td>{subjSelect(l, p, i, dis)}</td>
        <td className="r"><input type="number" min={0} step="0.01" style={{ width: '9em' }} value={p.amount} disabled={dis} aria-label={t('金额')} onChange={(e) => editPart(l, i, { amount: e.target.value })} />
          {p.sug && <> <Badge tone="pri">{t('建议')}</Badge></>}{p.card && <span className="sub2">{t('已挂卡 {0}', { 0: p.card })}</span>}</td>
        <td className="r"><div className="acts">
          {!dis && all.length > 1 && <button className="ghost sm" onClick={() => dropPart(l, i)} title={t('去掉这一份')}>{t('去掉')}</button>}
          {k === 0 && !dis && <button className="ghost sm" onClick={() => split(l)}>{t('拆分')}</button>}
          {k === 0 && editable && y.stage === 'fixed' && !dis && <button className="ghost sm" onClick={() => rejectAct(l)}>{t('驳回')}</button>}
          {k === 0 && change(l)}
          {k === 0 && lockedNote(l)}
        </div></td>
      </tr>));
  };
  // API 充值行：一季几份就几行
  const qRowsOf = (a: ApiRecharge) => {
    const all = qPartsOf(a.q), dis = !editable, r = qRest(a), d = qDirty.includes(a.q);
    const idx = all.map((p, i) => [p, i] as const);
    if (idx.length === 0) idx.push([{ fp: '', sub: '', amount: '' }, 0]);
    return idx.map(([p, i], k) => (
      <tr key={`q${a.q}|${i}`} className={[k > 0 ? 'subrow' : '', d ? 'dirty' : ''].join(' ').trim() || undefined} data-q={a.q}>
        <td />
        <td colSpan={2}>{k === 0 && <><b>{a.label}</b>{a.coin_total == null ? <span className="sub2">{t('本季度兑换总数未公布')}</span>
          : <span className={`sub2 ${a.over ? 'neg' : ''}`} style={a.over ? { color: 'var(--bad)' } : undefined}>{t('本季度兑换总数 {0}', { 0: money(a.coin_total) })}{a.over && t('，算力预算超出 {0}，请驳回部分算力行', { 0: money(num(a.due) - num(a.coin_total)) })}</span>}</>}</td>
        <td>{k === 0 && t('应充值')}</td>
        <td className="r">{k === 0 && <>{money(a.due)}{r > 0.005 && <span className="sub2 neg">{t('还差')} {money(r)}</span>}{r < -0.005 && <span className="sub2 neg">{t('超出')} {money(-r)}</span>}</>}</td>
        <td><select value={p.fp} disabled={dis} onChange={(e) => editQ(a, i, { fp: e.target.value })} aria-label={t('项目')}>
          <option value="">{t('选项目')}</option>
          {fundOpts.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          {p.fp && !fundOpts.some((f) => f.id === p.fp) && <option value={p.fp}>{fund.get(p.fp)?.name ?? p.fp}</option>}
        </select></td>
        <td><select value={p.sub} disabled={dis || !p.fp} onChange={(e) => editQ(a, i, { sub: e.target.value })} aria-label={t('科目')}>
          <option value="">{p.fp ? t('选科目') : '—'}</option>
          {(subsOf.get(p.fp) ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          {p.sub && !(subsOf.get(p.fp) ?? []).some((x) => x.id === p.sub) && <option value={p.sub}>{subName.get(p.sub) ?? p.sub}</option>}
        </select></td>
        <td className="r"><input type="number" min={0} step="0.01" style={{ width: '9em' }} value={p.amount} disabled={dis} aria-label={t('金额')} onChange={(e) => editQ(a, i, { amount: e.target.value })} />
          {p.sug && <> <Badge tone="pri">{t('建议')}</Badge></>}{p.card && <span className="sub2">{t('已挂卡 {0}', { 0: p.card })}</span>}</td>
        <td className="r"><div className="acts">
          {!dis && all.length > 1 && <button className="ghost sm" onClick={() => setQdraft((dd) => ({ ...dd, [a.q]: all.filter((_, x) => x !== i) }))} title={t('去掉这一份')}>{t('去掉')}</button>}
          {k === 0 && !dis && <button className="ghost sm" onClick={() => setQdraft((dd) => ({ ...dd, [a.q]: [...all, { fp: '', sub: '', amount: String(Math.max(r, 0)) }] }))}>{t('拆分')}</button>}
        </div></td>
      </tr>));
  };
  // 算力行：只读，写各季度金额和已兑换；可以驳回
  const coinRow = (l: LineExec, showTopic = true) => { const tp = topicOf(l), canRej = editable && y.stage === 'fixed' && !issuedOf.get(tp?.id ?? '')?.issued_at; return (
    <tr key={l.id} data-line={l.id} data-coin="1"><td />
      <td>{showTopic && <>{tp?.name ?? '—'}<span className="sub2">{tp?.code}</span></>}</td>
      <td className="wrap">{l.purpose}</td><td>{cat.get(l.category_id) ?? '—'}</td><td className="r">{money(l.fixed)}</td>
      <td colSpan={3} className="wrap"><Badge>{t('按季度 API 充值')}</Badge> <span className="sub2">{[l.q1, l.q2, l.q3, l.q4].map((v, i) => t('第{0}季度 {1}', { 0: i + 1, 1: money(v) })).join(' · ')} · {t('已兑换')} {money(l.used)}</span></td>
      <td className="r">{canRej && <button className="ghost sm" onClick={() => rejectAct(l)}>{t('驳回')}</button>}{change(l)}</td></tr>); };
  const apiDue = quarters.reduce((x, a) => x + num(a.due), 0), apiPl = quarters.reduce((x, a) => x + sumOf(qPartsOf(a.q)), 0);
  const apiBody = (quarters.length > 0 || coinLines.length > 0) && <tbody key="api" id="acct-api">
    <tr className="grp"><th colSpan={9} scope="colgroup" style={{ textAlign: 'left' }}>{t('算力与模型接口 · 按季度 API 充值')}<span className="sub2">{t('应充值合计 {0} · 已放 {1} · 算力行 {2} 行', { 0: money(apiDue), 1: money(apiPl), 2: coinLines.length })}</span></th></tr>
    {quarters.flatMap((a) => qRowsOf(a))}
    {coinLines.map((l) => coinRow(l))}
  </tbody>;
  const head = (label: ReactNode, extra?: ReactNode, cls = 'grp') => <tr className={cls}><th colSpan={COLS} scope="colgroup" style={{ textAlign: 'left' }}>{label}{extra && <span className="sub2">{extra}</span>}</th></tr>;

  // ---------- 分组 ----------
  let body: ReactNode[] = [];
  if (group === 'fund') {
    if (open.length > 0) {
      body.push(<tbody key="open" id="acct-open">{head(t('还没放'), t('{0} 行，合计 {1}', { 0: open.length, 1: money(open.reduce((s, l) => s + rest(l), 0)) }))}{open.flatMap((l) => rowsOf(l))}</tbody>);
    }
    if (apiBody) body.push(apiBody);
    for (const fp of fundIds) {
      const src = source.get(fp) ?? 0, pl = placed.get(fp) ?? 0, left = r2(src - pl);
      const qps = (sb: string) => quarters.flatMap((a) => qPartsOf(a.q).filter((p) => p.fp === fp && p.sub === sb && num(p.amount) > 0).map((p) => ({ a, p })));
      const subs = [...new Set([...live.flatMap((l) => partsOf(l.id).filter((p) => p.fp === fp && num(p.amount) > 0).map((p) => p.sub)),
        ...quarters.flatMap((a) => qPartsOf(a.q).filter((p) => p.fp === fp && num(p.amount) > 0).map((p) => p.sub))])]
        .sort((a, b) => (subName.get(a) ?? '').localeCompare(subName.get(b) ?? ''));
      body.push(<tbody key={fp} data-fund={fp}>
        {head(fund.get(fp)?.name ?? t('（项目已删除）'), <>{t('本年度可用')} {money(src)} · {t('已放')} {money(pl)} · {t('剩余')} <b className={left < 0 ? 'neg' : ''} style={left < 0 ? { color: 'var(--bad)' } : undefined}>{money(left)}</b>
          {/* 06 登记学校下达后（0314）：写卡号；已放多于学校下达的科目标出来 */}
          {(() => { const sc = school.find((x) => x.fund_project_id === fp && x.issue_id); return sc && <>{' · '}<span data-card={sc.card_no ?? ''}>{t('学校下达 {0}', { 0: sc.card_no ?? '' })}</span>
            {(sc.over ?? []).length > 0 && <b className="neg" style={{ color: 'var(--bad)' }}>{' · '}{t('超出学校下达：{0}', { 0: (sc.over ?? []).map((o) => o.subject_name).join(t('、')) })}</b>}</>; })()}</>)}
        {subs.length === 0 ? <tr><td colSpan={COLS} className="sub2">{t('还没有预算行放到这个项目上。')}</td></tr> : subs.flatMap((sb) => {
          const ls = live.filter((l) => partsOf(l.id).some((p) => p.fp === fp && p.sub === sb && num(p.amount) > 0));
          const aps = qps(sb);
          const tot = ls.reduce((s, l) => s + partsOf(l.id).filter((p) => p.fp === fp && p.sub === sb).reduce((x, p) => x + num(p.amount), 0), 0) + aps.reduce((x, v) => x + num(v.p.amount), 0);
          return [<tr key={`${fp}|${sb}`} className="grp2"><td /><td colSpan={COLS - 1}><b>{subName.get(sb) ?? '—'}</b><span className="sub2">{t('{0} 行，合计 {1}', { 0: ls.length + aps.length, 1: money(tot) })}</span></td></tr>,
            ...ls.flatMap((l) => rowsOf(l, (p) => p.fp === fp && p.sub === sb)),
            ...aps.map(({ a, p }) => <tr key={`${fp}|${sb}|q${a.q}`} data-q={a.q}><td /><td colSpan={4}>{a.label}</td><td>{fund.get(fp)?.name ?? '—'}</td><td>{subName.get(sb) ?? '—'}</td><td className="r">{money(p.amount)}{p.card && <span className="sub2">{t('已挂卡 {0}', { 0: p.card })}</span>}</td><td /></tr>)];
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
        {head(<>{p?.name ?? '—'}<span className="sub2">{p?.code}</span></>, <>{t('核定数')} {money(fx)} · {t('已放')} {money(pl)} · {tv?.issued_at ? <Badge tone="ok">{t('核算完成')}</Badge> : <Badge tone="warn">{t('未完成')}</Badge>} {tv && topicActs?.(tv)} {addLine(id)}</>)}
        {ls.length + cs.length === 0 ? <tr><td colSpan={COLS} className="sub2">{t('各行都已驳回。')}</td></tr> : ls.flatMap((l) => rowsOf(l, undefined, false))}
        {cs.map((l) => coinRow(l, false))}
      </tbody>;
    });
    if (quarters.length > 0) body.unshift(<tbody key="api" id="acct-api">
      <tr className="grp"><th colSpan={COLS} scope="colgroup" style={{ textAlign: 'left' }}>{t('算力与模型接口 · 按季度 API 充值')}<span className="sub2">{t('应充值合计 {0} · 已放 {1}', { 0: money(apiDue), 1: money(apiPl) })}</span></th></tr>
      {quarters.flatMap((a) => qRowsOf(a))}
    </tbody>);
  }
  if (rejected.length > 0) body.push(<tbody key="rejected" id="acct-rejected">
    {head(t('已驳回'), t('{0} 行，挡着核算完成：等课题负责人调整、审核通过后再放', { 0: rejected.length }))}
    {rejected.map((l) => { const tp = topicOf(l), pa = pendingOf(l.id), ra = returnedOf(l.id), open = editable && y.stage === 'fixed' && (!!l.school_hold || !(issuedOf.get(tp?.id ?? '')?.issued_at)); return (
      <tr key={l.id} data-line={l.id} data-rejected="1"><td /><td>{tp?.name ?? '—'}<span className="sub2">{tp?.code}</span></td><td className="wrap">{l.purpose}</td><td>{cat.get(l.category_id) ?? '—'}</td>
        <td className="r">{money(l.fixed)}</td>
        <td colSpan={3} className="wrap"><Badge tone="bad">{t('已驳回')}</Badge> {l.reject_note}<span className="sub2">{l.rejected_by_name ?? ''} {day(l.rejected_at)}</span>
          <div>{pa ? <><Badge tone="warn">{t('调整待审')}</Badge> {adjText(pa)}<span className="sub2">{pa.submitted_by_name ?? ''} {day(pa.submitted_at)}{t('：')}{pa.note}</span></>
            : <><Badge>{t('等负责人调整')}</Badge>{ra && <span className="sub2">{t('上次调整已退回：{0}', { 0: ra.decide_note ?? '' })}</span>}</>}</div></td>
        <td className="r">{pa ? (open && pa.can_decide && <><button className="sm" onClick={() => approveAct(l, pa)}>{t('通过')}</button> <button className="ghost sm" onClick={() => returnAct(l, pa)}>{t('退回')}</button></>)
          : open && <button className="ghost sm" onClick={() => unrejectAct(l)}>{t('撤销驳回')}</button>}</td></tr>); })}
  </tbody>);

  const bulkSubs = subsOf.get(bulk.fp) ?? [];
  return (
    <div id="account-table">
      <div className="actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
        <span className="tabs">
          <button className="sm" aria-pressed={group === 'fund'} onClick={() => setGroup('fund')}>{t('按项目·科目')}</button>
          <button className="sm" aria-pressed={group === 'topic'} onClick={() => setGroup('topic')}>{t('按课题')}</button>
        </span>
        {editable && <>
          <button className="ghost sm" disabled={busy || (open.length === 0 && !quarters.some((a) => qRest(a) > 0.005))} onClick={suggest}>{t('按建议填')}</button>
          <button className="sm" disabled={busy || dirty.length + qDirty.length === 0 || errors.length > 0} onClick={save}>{dirty.length + qDirty.length ? t('保存（{0} 行）', { 0: dirty.length + qDirty.length }) : t('保存')}</button>
          {dirty.length + qDirty.length > 0 && <button className="ghost sm" disabled={busy} onClick={() => { setDraft({}); setQdraft({}); setMsg({}); }}>{t('放弃修改')}</button>}
          {dirty.length + qDirty.length > 0 && <Badge tone="warn">{tn('{0} 行未保存', { 0: dirty.length + qDirty.length })}</Badge>}
          {saveWhy && <span className="sub2" data-save-why="1">{saveWhy}</span>}
        </>}
      </div>
      {editable && sel.size > 0 && <div className="actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap', gap: 8 }} id="acct-bulk">
        <span>{t('已选 {0} 行，各行还没放的部分批量放到：', { 0: sel.size })}</span>
        <select value={bulk.fp} onChange={(e) => setBulk({ fp: e.target.value, sub: '' })} aria-label={t('项目')}><option value="">{t('选项目')}</option>{fundOpts.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        <select value={bulk.sub} disabled={!bulk.fp} onChange={(e) => setBulk({ ...bulk, sub: e.target.value })} aria-label={t('科目')}><option value="">{t('选科目')}</option>{bulkSubs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <button className="sm" disabled={!bulk.fp || !bulk.sub} onClick={bulkPut}>{t('批量放到')}</button>
        <button className="ghost sm" onClick={() => setSel(new Set())}>{t('取消选择')}</button>
      </div>}
      {msg.ok && <div className="msg ok" role="status">{msg.ok}</div>}
      {msg.bad && <div className="msg bad" role="alert">{msg.bad}</div>}
      {errors.length > 0 && <div className="msg bad">{errors.join(t('；'))}</div>}
      {lines.length === 0 ? <Empty>{t('暂无核定数大于 0 的预算行。')}</Empty> : (
        <div className="scroll"><table className="tight acct">
          <thead><tr><th /><th>{t('课题')}</th><th>{t('用途')}</th><th>{t('类别')}</th><th className="r">{t('核定数')}</th><th colSpan={3}>{t('放到：项目、科目、金额')}</th><th /></tr></thead>
          {body}
        </table></div>
      )}
      {dlg && <ActionDialog title={dlg.title} hint={dlg.hint} fields={dlg.fields} submitLabel={dlg.submitLabel} danger={dlg.danger} onSubmit={dlg.run} onClose={() => setDlg(null)} />}
    </div>
  );
}
