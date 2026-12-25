// 改人的一处写法（12-25）：名单里点格子、个人页点一行、选中几个人点「改」，用的是同一张小单子（Editor），库里是同一个动作 people_edit（0752）。
// 不用先分清是换、填、补填还是更正：空着的填上就是；原来有内容的，默认「从今天起变了」，也可以选「原来填错了」。记成哪一种由库判断。
// 只传改了的几格，连同打开时看到的值；同一格刚被别人改过的，库里不改并说明。存好后只把这几个人的新内容放回名单，不整份重取。
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { cn } from 'cn';
import { queryClient, rpc, useViews } from '../../api';
import { day } from '../../ui';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { FormSheet, Loading, Segmented, notify } from '../kit';
import { Note } from '../group';
import { ALL_PEOPLE, readQuery } from './reads';
import { LOADS, MODES, RANKS, ROLES, ROSTER, hit, modeLine, nameOf, orgLine, today, useRead, type InUnit, type PeopleList, type PersonCard, type PersonRow } from './data';

export type EditPart = 'rank' | 'school' | 'mode' | 'term' | 'units' | 'record';
interface F { name: string; label: string; options?: [string, string][]; type?: 'date' | 'area'; hints?: 'org' | 'mentor' | 'city' }
type Vals = Record<string, string>;
// 改谁：v 是现在的各格
export interface Target { id: string; name: string; v: Vals; units: InUnit[]; since?: Partial<Record<EditPart, string | null>>; teacher?: boolean }
export interface Edit { key: string; part: EditPart; label: string; fields: F[]; one?: boolean; director?: boolean }

// 能改的各样：一样一张小单子。one：只能一个人一个人改
export const EDITS: Record<string, Edit> = {
  rank: { key: 'rank', part: 'rank', label: t('级别'), director: true, fields: [{ name: 'rank', label: t('级别'), options: RANKS }, { name: 'basis', label: t('依据') }] },
  role: { key: 'role', part: 'school', label: t('学校身份'), fields: [{ name: 'role', label: t('学校身份'), options: ROLES }] },
  org: { key: 'org', part: 'school', label: t('单位'), fields: [{ name: 'org', label: t('学校或公司'), hints: 'org' }, { name: 'dept', label: t('院系') }] },
  mentor: { key: 'mentor', part: 'school', label: t('导师'), fields: [{ name: 'mentor', label: t('导师'), hints: 'mentor' }] },
  mode: { key: 'mode', part: 'mode', label: t('参与方式'), fields: [{ name: 'mode', label: t('线下还是线上'), options: MODES }, { name: 'load', label: t('全职还是兼职'), options: LOADS }, { name: 'city', label: t('常驻城市'), hints: 'city' }] },
  units: { key: 'units', part: 'units', label: t('研究单元'), director: true, fields: [] },
  joined: { key: 'joined', part: 'record', label: t('加入日期'), fields: [{ name: 'joined', label: t('加入日期'), type: 'date' }] },
  term: { key: 'term', part: 'term', label: t('聘期'), fields: [{ name: 'roster', label: t('编内还是非编'), options: ROSTER }, { name: 'end_on', label: t('到哪天'), type: 'date' }, { name: 'contract_no', label: t('合同编号') }, { name: 'visiting', label: t('是不是访问人员'), options: [['true', t('是')], ['false', t('不是')]] }] },
  name: { key: 'name', part: 'record', label: t('姓名'), one: true, fields: [{ name: 'name', label: t('姓名') }] },
  no: { key: 'no', part: 'record', label: t('编号'), one: true, fields: [{ name: 'no', label: t('编号') }] },
  left: { key: 'left', part: 'record', label: t('离开日期'), one: true, fields: [{ name: 'left', label: t('离开日期'), type: 'date' }] },
  edu: { key: 'edu', part: 'record', label: t('学历'), fields: [{ name: 'edu', label: t('学历') }] },
  direction: { key: 'direction', part: 'record', label: t('研究方向'), fields: [{ name: 'direction', label: t('研究方向') }] },
  note: { key: 'note', part: 'record', label: t('备注'), one: true, fields: [{ name: 'note', label: t('备注'), type: 'area' }] },
};
export const BATCH = ['role', 'org', 'mentor', 'mode', 'joined', 'rank', 'units', 'term', 'edu', 'direction'];

const s = (x: unknown) => (x == null ? '' : String(x));
export const targetOf = (p: PersonRow): Target => ({ id: p.id, name: p.name, units: p.units, teacher: p.role === 'teacher',
  v: { rank: s(p.rank), org: s(p.org), dept: s(p.dept), role: s(p.role), mentor: s(p.mentor), mode: s(p.mode), city: s(p.city), load: s(p.load), roster: s(p.roster), visiting: s(p.visiting ?? false), joined: s(p.joined_on).slice(0, 10), left: s(p.left_on).slice(0, 10), no: s(p.no), name: p.name, direction: s(p.direction) } });
export const textOf = (key: string, p: PersonRow) => (({ rank: p.rank_label, role: nameOf(ROLES, p.role), org: orgLine(p), mentor: p.mentor, mode: modeLine(p), joined: p.joined_on && day(p.joined_on) }) as Record<string, string | null | undefined>)[key] ?? '';

// ---------- 存 ----------
export interface EditResult { changed: number; same: { id: string; name: string }[]; failed: { id: string; name: string; why: string }[]; rows: PersonRow[]; counts: PeopleList['counts'] }
export interface EditArgs { people: Target[]; part: EditPart; to: Record<string, string | null>; wrong?: boolean; on?: string | null }
// 名单里只换这几个人的内容；别的页面照常标为过期
export function putRows(old: PeopleList | undefined, r: Pick<EditResult, 'rows' | 'counts'>): PeopleList | undefined {
  if (!old) return old;
  const by = new Map((r.rows ?? []).map((p) => [p.id, p]));
  return { ...old, counts: r.counts ?? old.counts, rows: old.rows.map((p) => by.get(p.id) ?? p) };
}
export async function editPeople({ people, part, to, wrong, on }: EditArgs): Promise<EditResult> {
  const key = readQuery<PeopleList>('people_list', ALL_PEOPLE).queryKey, had = queryClient.getQueryData<PeopleList>(key);
  // 看不到打开时的值的（学历等不在名单里），不带
  const was = Object.fromEntries(people.map((p) => [p.id, Object.fromEntries(Object.keys(to).filter((k) => k in p.v).map((k) => [k, p.v[k] || null]))]));
  const r = await rpc('people_edit', { people: people.map((p) => p.id), part, to, was, wrong: !!wrong, on: on || null, note: null }) as EditResult;
  const next = putRows(had, r);
  if (next) queryClient.setQueryData(key, next);
  return r;
}

// ---------- 小单子 ----------
const Chips = ({ f, value, set }: { f: F; value: string; set: (v: string) => void }) => (
  <div role="radiogroup" aria-label={f.label} className="flex flex-wrap gap-1.5">{f.options!.map(([k, name]) => (
    <button key={k} type="button" role="radio" aria-checked={value === k} onClick={() => set(k)}
      className={cn('h-7 rounded-full px-3 text-sub transition-colors max-md:h-10 max-md:px-4', value === k ? 'bg-brand font-medium text-white' : 'bg-[var(--zz-fill)] hover:bg-[var(--zz-fill-2)]')}>{name}</button>))}</div>);

function Assets({ id }: { id: string }) {
  const { data } = useRead<PersonCard>('person_card', { id }), xs = data?.assets?.filter((a) => a.public) ?? [];
  if (!xs.length) return <p className="text-small text-muted-foreground">{t('只在线上以后，不能再领公共设备。')}</p>;
  return <Note title={t('名下 {n} 样公共设备要归还，只在线上以后不能再领新的', { n: xs.length })}><ul>{xs.map((a, i) => <li key={i}>{[a.name + (a.qty != null && Number(a.qty) !== 1 ? ` ×${Number(a.qty)}` : ''), a.asset_no, a.location].filter(Boolean).join(' · ')}</li>)}</ul></Note>;
}

interface Unit { id: string; code: string; name: string; topic_name: string | null; owner_name: string | null; members: number }
function Units({ people, busy, save }: { people: Target[]; busy: boolean; save: (to: Record<string, string | null>, msg: string) => void }) {
  const { data, error } = useViews<{ units: Unit[] }>({ units: ['arrange_unit'] });
  const one = people.length === 1 ? people[0] : null, movable = one?.units.filter((u) => u.member && !u.owner && !u.holding) ?? [];
  const from = movable.length === 1 ? movable[0] : null;
  const [q, setQ] = useState(''), [move, setMove] = useState<'add' | 'move'>('add'), [to, setTo] = useState('');
  if (!data) return <Loading error={error} rows={2} />;
  const shown = [...data.units].sort((a, b) => a.code.localeCompare(b.code)).filter((u) => !one?.units.some((x) => x.id === u.id) && (!q.trim() || hit(q, u.name, u.code, u.topic_name, u.owner_name)));
  const go = (u: Unit) => { if (!one) { setTo(u.id); return; } save({ unit: u.id, ...(from && move === 'move' ? { from: from.id } : {}) }, t('{0}已安排到「{1}」', { 0: one.name, 1: u.name })); };
  return <div className="space-y-3">
    {from && <Segmented value={move} onChange={setMove} label={t('怎么安排')} className="w-full" options={[['add', t('再加一个')], ['move', t('从现在的调过去')]]} />}
    <Input type="search" autoFocus className="h-8 max-md:h-11" aria-label={t('搜索研究单元')} placeholder={t('搜单元、课题、负责人')} value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="-mx-1 max-h-64 overflow-y-auto max-md:max-h-none">{shown.length === 0 ? <p className="px-2 py-2 text-sub text-muted-foreground">{t('没有匹配的研究单元。')}</p> : shown.map((u) => <button key={u.id} type="button" disabled={busy} aria-pressed={to === u.id} onClick={() => go(u)}
      className={cn('block w-full rounded-lg px-2 py-1.5 text-left hover:bg-[var(--zz-fill)] focus-visible:bg-[var(--zz-fill)]', to === u.id && 'bg-[var(--zz-fill-2)]')}><span className="block text-sub">{u.name}</span><span className="block text-small text-muted-foreground">{[u.topic_name, u.owner_name, t('{n} 人', { n: u.members })].filter(Boolean).join(' · ')}</span></button>)}</div>
    {!one && <Button type="button" className="w-full max-md:h-11" disabled={!to || busy} onClick={() => save({ unit: to }, '')}>{t('给 {n} 人改', { n: people.length })}</Button>}
  </div>;
}

export function Editor({ edit, people, onDone }: { edit: Edit; people: Target[]; onDone: (r: EditResult, msg: string) => void }) {
  const one = people.length === 1 ? people[0] : null, { fields, part } = edit, span = part === 'school' || part === 'mode' || part === 'term';
  const first: Vals = useMemo(() => Object.fromEntries(fields.map((f) => [f.name, one?.v[f.name] ?? ''])), []);   // eslint-disable-line react-hooks/exhaustive-deps
  const [v, setV] = useState(first), [wrong, setWrong] = useState<'since' | 'wrong'>('since'), [on, setOn] = useState(today());
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const all = queryClient.getQueryData<PeopleList>(readQuery<PeopleList>('people_list', ALL_PEOPLE).queryKey)?.rows;
  const hints = (k: string) => { const n = new Map<string, number>(); for (const p of all ?? []) { const x = s(p[k as 'org']); if (x) n.set(x, (n.get(x) ?? 0) + 1); } return [...n].sort((a, b) => b[1] - a[1]).map(([x]) => x); };
  const changed = (x: Vals) => fields.filter((f) => x[f.name].trim() !== first[f.name].trim());
  // 点一下就存的（学校身份），一打开就问；其余的改到原来有内容的那一格才问
  const quick = !!one && fields.length === 1 && !!fields[0].options;
  const filled = (names: string[]) => people.filter((p) => names.some((k) => p.v[k] && !(k === 'visiting' && p.v[k] === 'false')));
  const over = span ? filled((quick ? fields : changed(v)).map((f) => f.name)) : [];
  const since = one?.since?.[part];
  // 编内还是非编和在岗状态是一回事，只能从某天起变，不能更正
  const onlySince = part === 'term' && changed(v).some((f) => f.name === 'roster'), fix = over.length > 0 && wrong === 'wrong' && !onlySince;

  const save = async (to: Record<string, string | null>, msg: string) => {
    setBusy(true); setErr('');
    try {
      const go = part === 'units' && people.length > 1 ? people.filter((p) => !p.teacher) : people, off = people.filter((p) => !go.includes(p));
      const r: EditResult = go.length ? await editPeople({ people: go, part, to, wrong: fix, on: over.length > 0 && !fix ? on : null }) : { changed: 0, same: [], failed: [], rows: [], counts: null };
      r.failed = [...r.failed, ...off.map((p) => ({ id: p.id, name: p.name, why: t('老师不用安排研究单元。') }))];
      if (one && r.failed.length) { setErr(r.failed[0].why); setBusy(false); return; }
      onDone(r, msg);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const submit = (x: Vals) => {
    const ch = changed(x);
    if (part === 'rank' && !(x.rank && x.basis.trim() && ch.some((f) => f.name === 'rank'))) { setErr(t('请选一个新的级别，并写一句依据。')); return; }
    if (!ch.length) { setErr(t('没有改动。')); return; }
    const say = ch.filter((f) => f.name !== 'basis').map((f) => (f.options ? nameOf(f.options, x[f.name]) : x[f.name].trim()) || t('空')).join(' · ');
    void save(Object.fromEntries(ch.map((f) => [f.name, x[f.name].trim() || null])), one ? t('{0}的{1}：{2}', { 0: one.name, 1: edit.label, 2: say }) : '');
  };
  const set = (f: F, x: string) => {
    if (quick) { const nv = { ...v, [f.name]: x }; setV(nv); if (x !== first[f.name]) submit(nv); return; }
    setV((o) => ({ ...o, [f.name]: f.options && o[f.name] === x && part !== 'rank' ? '' : x })); setErr('');
  };
  const warn = err && <p role="alert" className="rounded-lg bg-[var(--zz-fill)] px-3 py-2 text-sub">{err}</p>;
  if (part === 'units') return <div className="space-y-3">{warn}<Units people={people} busy={busy} save={save} /></div>;
  const firstText = fields.findIndex((f) => !f.options);
  const ask = over.length > 0 && <div className="space-y-2">
    {!one && <p className="text-small text-muted-foreground">{t('其中 {n} 人原来有内容：', { n: over.length })}</p>}
    {!onlySince && <Segmented value={wrong} onChange={setWrong} label={t('原来有内容，这次是')} className="w-full" options={[['since', t('从今天起变了')], ['wrong', t('原来填错了')]]} />}
    {!fix ? <label className="flex items-center gap-2 text-sub text-muted-foreground">{t('从哪天起')}<Input type="date" className="h-8 w-auto flex-1 max-md:h-11" max={today()} min={since?.slice(0, 10) || undefined} value={on} onChange={(e) => setOn(e.target.value)} /></label>
      : <p className="text-small text-muted-foreground">{t('直接改正现在的记录，改之前的留底。')}</p>}</div>;
  return (
    <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); submit(v); }}>
      {warn}{quick && ask}
      {fields.map((f, i) => { const id = `pe-${f.name}`, sug = f.hints ? hints(f.hints).filter((x) => x !== v[f.name] && (v[f.name] === first[f.name] || hit(v[f.name], x))).slice(0, 4) : [];
        return <div key={f.name} className="space-y-1.5">{(fields.length > 1 || !one) && <label htmlFor={f.options ? undefined : id} className="block text-small font-medium text-muted-foreground">{f.label}</label>}
          {f.options ? <Chips f={f} value={v[f.name]} set={(x) => set(f, x)} />
            : f.type === 'area' ? <textarea id={id} aria-label={f.label} autoFocus rows={4} className="w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sub" value={v[f.name]} onChange={(e) => set(f, e.target.value)} />
              : <Input id={id} aria-label={f.label} type={f.type === 'date' ? 'date' : 'text'} autoFocus={i === firstText && !fields[0].options} className="h-8 max-md:h-11" value={v[f.name]} onChange={(e) => set(f, e.target.value)} />}
          {sug.length > 0 && <div className="flex flex-wrap gap-1.5">{sug.map((x) => <button key={x} type="button" onClick={() => { if (one && fields.length === 1 && !over.length && !first[f.name]) { const nv = { ...v, [f.name]: x }; setV(nv); submit(nv); } else set(f, x); }} className="max-w-full truncate rounded-full bg-[var(--zz-fill)] px-2.5 py-0.5 text-small hover:bg-[var(--zz-fill-2)] max-md:py-2">{x}</button>)}</div>}</div>; })}
      {part === 'rank' && <p className="text-small text-muted-foreground">{t('会记入级别变动，并通知本人。')}</p>}
      {part === 'mode' && one && v.mode === 'online' && first.mode !== 'online' && <Assets id={one.id} />}
      {!quick && ask}
      {!quick && <Button type="submit" disabled={busy} className="w-full max-md:h-11">{one ? (part === 'rank' ? t('认定') : t('保存')) : t('给 {n} 人改', { n: people.length })}</Button>}
    </form>);
}

// ---------- 放在哪里打开 ----------
export interface Open { edit: Edit; people: Target[]; at: HTMLElement | null; back?: string }
// 电脑上从点的地方展开，手机上是底部的单子。关掉后回到原来那一格，接着按 Tab 往下走
export function EditHost({ open, onClose, onDone }: { open: Open | null; onClose: () => void; onDone?: (r: EditResult, o: Open) => void }) {
  const mobile = useIsMobile(), at = useRef<HTMLElement | null>(null);
  at.current = open?.at ?? at.current;
  if (!open) return null;
  const one = open.people.length === 1, title = one ? t('{0}的{1}', { 0: open.people[0].name, 1: open.edit.label }) : t('改 {n} 人的{1}', { n: open.people.length, 1: open.edit.label });
  const body = <Editor key={open.edit.key + open.people.map((p) => p.id).join()} edit={open.edit} people={open.people} onDone={(r, msg) => { onClose(); if (msg) notify.ok(msg); onDone?.(r, open); }} />;
  if (mobile) return <FormSheet open onClose={onClose} title={title}><div className="pt-1 pb-2">{body}</div></FormSheet>;
  return <Popover open onOpenChange={(x) => { if (!x) onClose(); }}><PopoverAnchor virtualRef={at as React.RefObject<HTMLElement>} />
    <PopoverContent align="start" aria-label={title} className="w-80 gap-3 rounded-xl p-3.5" onCloseAutoFocus={(e) => { e.preventDefault(); at.current?.focus(); }}><p className="text-sub font-semibold">{title}</p>{body}</PopoverContent></Popover>;
}

// 名单里能改的一格：点了就地改；空着的写一个浅的「填」。上下键在同一列里走
export function Cell({ col, text, note, label, on, onOpen }: { col: string; text: React.ReactNode; note?: string; label: string; on: boolean; onOpen: (el: HTMLElement) => void }) {
  return <button type="button" data-cell={col} aria-label={label} aria-haspopup="dialog" aria-expanded={on} onClick={(e) => onOpen(e.currentTarget)}
    onKeyDown={(e) => { if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; e.preventDefault(); const xs = [...document.querySelectorAll<HTMLElement>(`[data-cell="${col}"]`)]; xs[xs.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus(); }}
    className={cn('-mx-2 -my-1 block min-h-7 w-[calc(100%+1rem)] rounded-md px-2 py-1 [text-align:inherit] hover:bg-[var(--zz-fill-2)] focus-visible:bg-[var(--zz-fill-2)]', on && 'bg-[var(--zz-fill-2)]')}>
    {text || <span className="text-[var(--zz-label-3)]">{t('填')}</span>}{text && note && <span className="ml-1.5 text-small text-[var(--zz-label-3)]">{note}</span>}</button>;
}

// 几个人一起改完的一行结果：没改成的逐个写名字和原因
export function ResultLine({ r, onClose }: { r: EditResult; onClose: () => void }) {
  return <div role="status" className="flex items-start gap-3 rounded-xl bg-[var(--zz-fill)] py-1.5 pr-1.5 pl-3.5 text-sub"><span className="min-w-0 flex-1 py-1">
    {[t('改好 {n} 人', { n: r.changed }), r.same.length > 0 && t('{n} 人原来就是这样', { n: r.same.length }), r.failed.length > 0 && t('{n} 人没改成：{0}', { n: r.failed.length, 0: r.failed.map((x) => `${x.name}（${x.why}）`).join(t('、')) })].filter(Boolean).join(t('，'))}</span>
    <Button type="button" variant="secondary" onClick={onClose}>{t('知道了')}</Button></div>;
}

// 选中几个人后的「改」：先选改哪一样，同一张单子里接着填
export function BatchButton({ people, director, onDone }: { people: Target[]; director: boolean; onDone: (r: EditResult) => void }) {
  const mobile = useIsMobile(), [open, setOpen] = useState(false), [k, setK] = useState('');
  useEffect(() => { if (!open) setK(''); }, [open]);
  const edit = EDITS[k], title = edit ? t('改 {n} 人的{1}', { n: people.length, 1: edit.label }) : t('改哪一样');
  const body = edit ? <Editor edit={edit} people={people} onDone={(r) => { setOpen(false); onDone(r); }} />
    : <div className="-mx-1">{BATCH.filter((x) => director || !EDITS[x].director).map((x) => <button key={x} type="button" onClick={() => setK(x)} className="block w-full rounded-lg px-2 py-1.5 text-left text-sub hover:bg-[var(--zz-fill)] max-md:py-3 max-md:text-body">{EDITS[x].label}</button>)}</div>;
  if (mobile) return <><Button type="button" onClick={() => setOpen(true)}>{t('改')}</Button><FormSheet open={open} onClose={() => setOpen(false)} title={title}><div className="pt-1 pb-2">{body}</div></FormSheet></>;
  return <Popover open={open} onOpenChange={setOpen}><PopoverAnchor asChild><Button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{t('改')}</Button></PopoverAnchor>
    <PopoverContent align="end" aria-label={title} className="w-80 gap-3 rounded-xl p-3.5"><p className="text-sub font-semibold">{title}</p>{body}</PopoverContent></Popover>;
}
