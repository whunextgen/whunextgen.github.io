// 开投稿池、改投稿池（0789）：一张表。开新的先选从哪里带规则（预设或以前的池子），带出来的都可以改；规则和说明收在下面，一般不用动。
// 能不能存由数据库核对（save_arr_pool），这里只把填的写成它要的样子
import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Field as UiField, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { rpc, useViews } from '../../api';
import { t } from '../../i18n';
import type { ArrCycle, PoolRules } from '../../arr';
import { ConfirmDialog, FieldInput, FormSheet, Loading, type Field } from '../kit';
import { Note } from '../group';

export interface PoolCap { id: string; cycle: string; tracked_id: string; person_id: string | null; name: string; cap: number; approved: number; pending: number; remaining: number }
interface Preset { code: string; rules: Partial<PoolRules> }
interface Roster { id: string; name: string; active: boolean; cap: number }
type V = Record<string, string>;

const str = (v: unknown) => (v == null ? '' : String(v));
const LIMITS: [keyof PoolRules & string, string][] = [['author_cap', t('每人最多几篇')], ['first_cap', t('第一作者或共同一作最多几篇')], ['inelig_cap', t('没有审稿资格的作者最多几篇')], ['none_cap', t('作者都没有审稿资格的，每人最多几篇')], ['serve_from', t('几篇起须担任审稿人')]];
// 列表写成一行一条
const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);
const pair = (x: string): [string, string] => { const i = x.search(/[：:]/); return i < 0 ? [x, ''] : [x.slice(0, i).trim(), x.slice(i + 1).trim()]; };
const fill = (r: Partial<PoolRules>): V => ({
  venue: str(r.venue), title: str(r.title), tz: r.tz ?? 'AoE', abstract: str(r.abstract).replace(' ', 'T'), deadline: str(r.deadline).replace(' ', 'T'), closes_on: str(r.closes_on).slice(0, 10),
  dates: (r.dates ?? []).map((x) => `${x.label}：${x.when}`).join('\n'), tracks: (r.tracks ?? []).join('\n'), links: (r.links ?? []).map((x) => `${x.label}：${x.url}`).join('\n'), note: str(r.note),
  resub: r.resub ?? 'none', reviewer: r.reviewer ?? 'none', reviewer_cap: str(r.reviewer_cap ?? 2), number: String(r.number ?? true), check: String(r.check ?? true),
  items: (r.items ?? []).map((x) => (x.explain ? `${x.label}：${x.explain}` : x.label)).join('\n'), ...Object.fromEntries(LIMITS.map(([k]) => [k, str(r[k])])) });

export function PoolForm({ pool, onClose, onDone }: { pool?: ArrCycle; onClose: () => void; onDone: (name: string) => void }) {
  const { data, error } = useViews<{ presets: Preset[]; cycles: ArrCycle[]; caps: PoolCap[]; roster: Roster[]; people: { id: string; name: string }[] }>({ presets: ['arr_preset'], cycles: ['arr_cycle'], caps: ['arr_pool_cap'], roster: ['arr_cap'], people: ['person_pick'] });
  if (!data) return <FormSheet open wide detent="full" onClose={onClose} title={t('开投稿池')}><Loading error={error} /></FormSheet>;
  return <Body pool={pool} data={data} onClose={onClose} onDone={onDone} />;
}

function Body({ pool, data, onClose, onDone }: { pool?: ArrCycle; data: { presets: Preset[]; cycles: ArrCycle[]; caps: PoolCap[]; roster: Roster[]; people: { id: string; name: string }[] }; onClose: () => void; onDone: (name: string) => void }) {
  // 名单：几个池子盯过的作者合在一起，一人一行
  const roster = new Map<string, string>([...data.roster.filter((x) => x.active).map((x): [string, string] => [x.id, x.name]), ...data.caps.map((x): [string, string] => [x.tracked_id, x.name])]);
  const capsOf = (cycle?: string): V => Object.fromEntries([...roster.keys()].map((id) => [id, str(cycle ? data.caps.find((x) => x.cycle === cycle && x.tracked_id === id)?.cap : undefined)]));
  const arr = data.cycles.find((c) => c.current)?.name;
  // 从哪里带：预设在前。名字和日期不从旧池子带；预设没有名额，先带 ARR 本轮的，照这个会的上限改
  const pick = (from: string): { v: V; caps: V } => {
    const p = data.presets.find((x) => `p:${x.code}` === from), c = data.cycles.find((x) => `c:${x.name}` === from);
    if (p) return { v: fill(p.rules), caps: capsOf(arr) };
    if (c) return { v: { ...fill(c.rules), title: '', abstract: '', deadline: '', closes_on: '', dates: '' }, caps: capsOf(c.name) };
    return { v: fill({}), caps: capsOf() };
  };
  const first = data.presets.find((p) => !data.cycles.some((c) => c.live && c.venue === p.rules.venue)), start = pool ? '' : first ? `p:${first.code}` : 'blank';
  const [from, setFrom] = useState(start), [s, setS] = useState(() => (pool ? { v: fill(pool.rules), caps: capsOf(pool.name) } : pick(start)));
  const [more, setMore] = useState({ person: '', cap: '' }), [busy, setBusy] = useState(false), [error, setError] = useState(''), [dirty, setDirty] = useState(false), [leaving, setLeaving] = useState(false);
  const v = s.v, set = (k: string) => (x: string) => { setDirty(true); setS((o) => ({ ...o, v: { ...o.v, [k]: x } })); };
  const input = (f: Field) => <FieldInput key={f.name} f={f} value={v[f.name] ?? ''} set={set(f.name)} />;
  const when = (name: string, label: string, type: string, required = true) => <UiField><FieldLabel htmlFor={`act-${name}`}>{label}{!required && <span className="font-normal text-muted-foreground">{t('（选填）')}</span>}</FieldLabel>
    <Input id={`act-${name}`} className="h-9" type={type} required={required} value={v[name]} onChange={(e) => set(name)(e.target.value)} /></UiField>;
  const isArr = v.venue.trim().toUpperCase() === 'ARR', again = !pool && data.cycles.find((c) => c.live && c.venue.toLowerCase() === v.venue.trim().toLowerCase());
  const save = async () => {
    const dates = lines(v.dates).map(pair), links = lines(v.links).map((x) => { const i = x.search(/https?:\/\//); return i < 0 ? ['', x] : [x.slice(0, i).replace(/[：:\s]+$/, ''), x.slice(i)]; });
    if (dates.some(([a, b]) => !a || !b)) { setError(t('「别的日期」每行写「名称：时间」')); return; }
    if (more.person && !more.cap) { setError(t('请填写新加的作者最多几篇')); return; }
    const rules = { venue: v.venue, title: v.title, tz: v.tz, abstract: v.abstract, deadline: v.deadline, closes_on: v.closes_on, dates: dates.map(([label, w]) => ({ label, when: w })), tracks: lines(v.tracks), links: links.map(([label, url]) => ({ label, url })), note: v.note,
      resub: isArr ? v.resub : 'none', reviewer: !isArr && v.reviewer === 'registry' ? 'none' : v.reviewer, reviewer_cap: v.reviewer_cap, number: v.number === 'true', check: v.check === 'true', ...Object.fromEntries(LIMITS.map(([k]) => [k, v[k]])),
      items: lines(v.items).map(pair).map(([label, explain]) => ({ label, explain })),
      caps: [...Object.entries(s.caps).filter(([, c]) => c.trim()).map(([id, cap]) => ({ id, cap })), ...(more.person ? [{ person_id: more.person, cap: more.cap }] : [])] };
    setBusy(true); setError('');
    try { const name = await rpc('save_arr_pool', { name: pool?.name ?? null, rules, from: from.startsWith('p:') || from.startsWith('c:') ? from.slice(2) : null }); onDone(String(name)); onClose(); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const part = (title: string, body: ReactNode, sub?: string) => <details className="group/part rounded-xl bg-card px-3.5 py-2.5 ring-1 ring-[var(--zz-sep)]"><summary className="flex cursor-pointer list-none items-center gap-1.5 text-body font-medium [&::-webkit-details-marker]:hidden"><ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open/part:rotate-90" aria-hidden />{title}{sub && <span className="ml-0.5 text-small font-normal text-muted-foreground">{sub}</span>}</summary><FieldGroup className="gap-4 pt-3 pb-1">{body}</FieldGroup></details>;
  return <>
    <FormSheet open wide detent="full" onClose={() => { if (busy) return; if (dirty) setLeaving(true); else onClose(); }} form="pool-form" busy={busy} doneLabel={pool ? t('保存') : t('开启')} title={pool ? t('修改投稿池：{0}', { 0: pool.title }) : t('开投稿池')}
      description={pool ? undefined : t('一个会的一轮是一个投稿池，几个池子可以同时开着。')}>
      <form id="pool-form" className="pt-1" onSubmit={(e) => { e.preventDefault(); void save(); }}><FieldGroup className="gap-4">
        {!pool && <FieldInput f={{ name: 'from', label: t('规则从哪里带'), options: [...data.presets.map((p): [string, string] => [`p:${p.code}`, t('{0}（预设）', { 0: p.rules.title ?? p.code })]), ...data.cycles.map((c): [string, string] => [`c:${c.name}`, c.title]), ['blank', t('不带，自己填')]] }} value={from}
          set={(x) => { setFrom(x); setS(pick(x)); setMore({ person: '', cap: '' }); }} />}
        {again && <Note title={t('{0} 已经开着。开新一轮以后，上一轮还没决定的申请随之结束。', { 0: again.title })} />}
        <div className="grid gap-4 md:grid-cols-2">{input({ name: 'venue', label: t('会议，如 ICML') })}{input({ name: 'title', label: t('名称，如 ICML 2027') })}
          {when('abstract', t('摘要截止'), 'datetime-local', false)}{when('deadline', t('全文截止'), 'datetime-local')}
          {input({ name: 'tz', label: t('这两个截止按哪个时区'), options: [['AoE', 'AoE'], ['Asia/Shanghai', t('北京时间')]] })}{when('closes_on', t('申请截止日（北京时间，含当天）'), 'date')}</div>
        <fieldset className="grid gap-3"><legend className="mb-1 text-sm font-medium">{t('要盯名额的作者，在这个池子里最多几篇（空着就不盯）')}</legend>
          <div className="grid gap-3 md:grid-cols-2">{[...roster].map(([id, name]) => <UiField key={id} orientation="horizontal"><FieldLabel htmlFor={`cap-${id}`} className="min-w-0 flex-1 font-normal">{name}</FieldLabel>
            <Input id={`cap-${id}`} className="h-9 w-20 flex-none" type="number" min={1} max={100} value={s.caps[id] ?? ''} onChange={(e) => { const x = e.target.value; setDirty(true); setS((o) => ({ ...o, caps: { ...o.caps, [id]: x } })); }} /></UiField>)}</div>
          <div className="grid gap-4 md:grid-cols-2"><FieldInput f={{ name: 'person', label: t('再加一位'), required: false, options: data.people.map((x) => [x.id, x.name]) }} value={more.person} set={(x) => { setDirty(true); setMore((o) => ({ ...o, person: x })); }} />
            {more.person && <FieldInput f={{ name: 'pcap', label: t('最多几篇'), type: 'number' }} value={more.cap} set={(x) => setMore((o) => ({ ...o, cap: x }))} />}</div></fieldset>
        {part(t('步骤和篇数'), <>
          {input({ name: 'reviewer', label: t('通过以后，要不要定审稿的人'), options: [...(isArr ? [['registry', t('担保人：从登记过资格的人里派')] as [string, string]] : []), ['author', t('互审人：从作者里有审稿资格的人里定')], ['none', t('不用')]] })}
          {v.reviewer === 'author' && input({ name: 'reviewer_cap', label: t('一个人最多互审几篇'), type: 'number' })}
          {input({ name: 'number', label: t('投稿以后填 OpenReview 编号'), type: 'check' })}{input({ name: 'check', label: t('截稿前由中心负责人检查'), type: 'check' })}
          {isArr && input({ name: 'resub', label: t('重投规则'), options: [['arr', t('ARR 的：问上一轮，1.5 分隔一轮，1 分不能再投')], ['none', t('不问')]] })}
          <div className="grid gap-4 md:grid-cols-2">{LIMITS.map(([name, label]) => input({ name, label, type: 'number', required: false }))}</div></>, t('空着的就不限'))}
        {part(t('方向、检查和说明'), <>
          {input({ name: 'tracks', label: t('方向，一行一个；空着由申请人自己写'), type: 'area', required: false })}
          {v.check === 'true' && input({ name: 'items', label: t('检查哪几项，一行一项，写「名称：说明」'), type: 'area' })}
          {input({ name: 'dates', label: t('别的日期（北京时间），一行一个，写「名称：时间」'), type: 'area', required: false })}
          {input({ name: 'links', label: t('官方链接，一行一个，写「名称：网址」'), type: 'area', required: false })}
          {input({ name: 'note', label: t('规则说明（申请人看得到）'), type: 'area', required: false })}</>, t('{0} 项检查 · {1} 个日期', { 0: v.check === 'true' ? lines(v.items).length : 0, 1: lines(v.dates).length }))}
      </FieldGroup>{error && <Alert variant="destructive" className="mt-4" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}</form>
    </FormSheet>
    <ConfirmDialog open={leaving} title={t('放弃填写的内容？')} body={t('还没有提交，关掉后这次填写的内容不保留。')} action={t('放弃填写')} onConfirm={() => { setLeaving(false); onClose(); }} onClose={() => setLeaving(false)} />
  </>;
}
