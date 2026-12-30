// 申请投稿：一张表和提交以后的几步。系统知道的先填好（applyCore.ts 的 prefill），都能改；没交就关掉的，下次打开接着填。
// 从哪里打开都是同一张：研究单元页、研究页「我负责的」、搜索、后台的投稿池。要补齐的申请不弹层，直接铺在研究单元的「投稿和成果」里（inline）。
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { rpc, rpcRead, useViews, type ProjectMember, type Submission } from '../../api';
import { day } from '../../base';
import { t } from '../../i18n';
import { aj } from '../../aldine';
import { bjAt } from '../../mainTask';
import type { ArrCycle, PoolItem } from '../../arr';
import { type Act, ActHost, Button, Checkbox, Facts, type Field, FieldError, FieldHint, FieldInput, Fold, FormSheet, Group, Input, ListRow, Loading, Note, notify, Segmented, type Step, StepStrip } from '../kit';
import { CloseIcon, SortDownIcon, SortUpIcon } from '../icons';
import { unitHref } from '../../unitBasics';
import { applyBy, authorKey, errorField, prefill, type Author } from './applyCore';
import { type ArrReg, type Person, type Prev, arrDue, at, issueText, needElig, num, isAuthor, poolDates, stateOf, stepLine, stepName, trackName, ym } from './arrText';

export interface ApplyUnit { id: string; name: string; owner_id?: string | null; owner_name?: string | null; aldine_main?: string | null }

// ---------- 规则：收在一条里，点开才看 ----------
export function poolRuleRows(c: ArrCycle): [string, ReactNode][] {
  const r = c.rules, lim = (n: number | null, text: string) => n != null && text;
  return [...r.dates.map((d): [string, ReactNode] => [t(d.label), t(d.when)]),
    [t('篇数'), r.note ? '' : [lim(r.author_cap, t('每人最多 {0} 篇', { 0: r.author_cap ?? 0 })), lim(r.first_cap, t('第一作者或共同一作最多 {0} 篇', { 0: r.first_cap ?? 0 }))].filter(Boolean).join(t('，'))], [t('规则'), r.note && <span className="whitespace-pre-line">{t(r.note)}</span>],
    [t('合格作者'), r.need_eligible && t('至少要有一位，没有的不能通过')],
    [t('官方链接'), r.links.length > 0 && r.links.map((x) => <a key={x.url} className="mr-3 underline" href={x.url} target="_blank" rel="noreferrer">{t(x.label)}</a>)]];
}
export function Rules({ c }: { c: ArrCycle }) {
  const [open, setOpen] = useState(false);
  return <Group><Fold title={t('投稿规则')} open={open} onToggle={() => setOpen(!open)}><div className="border-t border-sep px-4 py-3 text-sub"><p>{poolDates(c)}</p>
    <dl className="mt-3 space-y-3">{poolRuleRows(c).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-small text-muted-foreground">{k}</dt><dd className="mt-1">{v}</dd></div>)}</dl></div></Fold></Group>;
}

// ---------- 作者 ----------
function Authors({ value, set, people, joint, eligible, seen, foot }: { value: Author[]; set: (v: Author[]) => void; people: Person[]; joint: boolean; eligible: boolean; seen: string[]; foot?: ReactNode }) {
  const put = (i: number, x: Partial<Author>) => set(value.map((a, j) => (j === i ? { ...a, ...x } : a)));
  const [q, setQ] = useState('');
  const key = q.trim().toLowerCase(), hits = key ? people.filter((p) => p.name.toLowerCase().includes(key) && !value.some((a) => a.person_id === p.id)).slice(0, 6) : [];
  const add = (a: Author) => { set([...value, a]); setQ(''); };
  const swap = (i: number, j: number) => { const v = [...value]; [v[i], v[j]] = [v[j], v[i]]; set(v); };
  const exact = hits.filter((p) => p.name.toLowerCase() === key);
  const enter = () => { if (exact.length === 1) add({ person_id: exact[0].id, name: exact[0].name, joint: false }); else if (key && !hits.length) add({ person_id: null, name: q.trim(), joint: false }); };
  return <fieldset className="grid gap-2" data-field="authors">
    <legend className="mb-2 text-sub font-medium">{t('作者（按署名顺序）')}</legend>
    {value.length > 0 && <Group>{value.map((a, i) => <div key={authorKey(a)} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-b border-sep py-1 pr-1 pl-3 last:border-b-0">
      <span className="w-4 text-small text-muted-foreground tabular-nums">{i + 1}</span>
      <span className="min-w-24 flex-1 text-body break-words">{a.name}{!a.person_id && <span className="ml-2 text-small text-muted-foreground">{t('系统外')}</span>}</span>
      {joint && <label className="flex items-center gap-2 text-small"><Checkbox checked={a.joint} onCheckedChange={(c) => put(i, { joint: c === true })} />{t('共同一作')}</label>}
      {eligible && <span className="flex items-center gap-2 max-md:order-last max-md:w-full max-md:flex-wrap max-md:pl-6">{seen.includes(authorKey(a)) && <span className="shrink-0 text-small max-md:w-full text-muted-foreground">{t('上次填的')}</span>}
        <span className="max-md:flex-1"><Segmented size="sm" label={t('{0} 的审稿资格', { 0: a.name })} value={a.eligible == null ? '' : a.eligible ? 'y' : 'n'} onChange={(v) => put(i, { eligible: v === 'y' })} options={[['y', t('有审稿资格')], ['n', t('没有资格')]]} /></span></span>}
      <span className="flex">
        <Button kind="quiet" size="icon" disabled={i === 0} aria-label={t('{0} 上移', { 0: a.name })} onClick={() => swap(i, i - 1)}><SortUpIcon className="size-4" /></Button>
        <Button kind="quiet" size="icon" disabled={i === value.length - 1} aria-label={t('{0} 下移', { 0: a.name })} onClick={() => swap(i, i + 1)}><SortDownIcon className="size-4" /></Button>
        <Button kind="quiet" size="icon" aria-label={t('去掉 {0}', { 0: a.name })} onClick={() => set(value.filter((_, k) => k !== i))}><CloseIcon className="size-4" /></Button>
      </span></div>)}</Group>}
    <Input aria-label={t('加一位作者')} placeholder={t('加一位作者：输入名字')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); enter(); } }} />
    {key && <Group>{hits.map((p) => <ListRow key={p.id} title={p.name} sub={p.rank_label} onClick={() => add({ person_id: p.id, name: p.name, joint: false })} />)}
      <ListRow title={t('加「{0}」，不在系统里的人', { 0: q.trim() })} onClick={() => add({ person_id: null, name: q.trim(), joint: false })} /></Group>}
    {foot}
  </fieldset>;
}

// ---------- 互审人 ----------
// 作者里标了有审稿资格的才能选，不替人选；都没有资格的写明这种稿子的限制
const whoKey = (a: { person_id?: string | null; name: string }) => a.person_id ?? `n:${a.name}`;
function Reviewer({ authors, value, set, error, rules, told }: { authors: Author[]; value: string; set: (v: string) => void; error?: string; rules: ArrCycle['rules']; told: boolean }) {
  const can = authors.filter((a) => a.eligible);
  if (!can.length) return authors.length && authors.every((a) => a.eligible === false) ? rules.need_eligible ? (told ? null : <FieldError>{needElig(rules.venue)}</FieldError>) : <FieldHint>{rules.none_cap ? t('作者都没有审稿资格的，不用填互审人，但每位作者最多有 {0} 篇这样的稿子。', { 0: rules.none_cap }) : t('作者都没有审稿资格的，不用填互审人。')}</FieldHint> : null;
  return <div data-field="reviewer" className="space-y-2"><FieldInput f={{ name: 'reviewer', label: t('互审人'), required: false, options: can.map((a): [string, string] => [whoKey(a), a.name]) }} value={value} set={set} />
    <FieldHint>{t('从有审稿资格的作者里选，请先和本人说好。一个人最多 {0} 篇。可以先不填，登记投稿编号以前都能填、能换。', { 0: rules.reviewer_cap })}</FieldHint>
    {error && <FieldError>{error}</FieldError>}</div>;
}
// 通过以后单独填、换，到登记投稿编号为止
export const reviewerAct = (r: ArrReg): Act => { const who = r.reviewers ?? [], cur = r.reviewer && whoKey(r.reviewer);
  return { title: r.reviewer ? t('换互审人：{0}', { 0: r.title }) : t('填互审人：{0}', { 0: r.title }), submitLabel: t('保存'), hint: t('从有审稿资格的作者里选，请先和本人说好。登记投稿编号以后不能再换。'),
    fields: [{ name: 'who', label: t('互审人'), options: who.map((x): [string, string] => [whoKey(x), x.left == null ? x.name : t('{0} · 还能审 {1} 篇', { 0: x.name, 1: x.left })]), value: who.some((x) => whoKey(x) === cur) ? cur! : '' }],
    run: (v) => { const x = who.find((y) => whoKey(y) === v.who); return x ? rpc('set_arr_reviewer', { id: r.id, person: x.person_id ?? null, name: x.person_id ? null : x.name }) : Promise.reject(new Error(t('请选择互审人'))); } }; };

// ---------- 没交就关掉的，留在这个浏览器标签里 ----------
interface Draft { v: Record<string, string>; authors: Author[]; seen: string[] }
const keyOf = (pool: string, id: string) => `fp_apply:${pool}:${id}`;
const readDraft = (k: string): Draft | null => { try { const d = JSON.parse(sessionStorage.getItem(k) ?? 'null') as Draft | null; return d && d.v && Array.isArray(d.authors) ? d : null; } catch { return null; } };
const saveDraft = (k: string, d: Draft | null) => { try { if (d) sessionStorage.setItem(k, JSON.stringify(d)); else sessionStorage.removeItem(k); } catch { /* 无痕模式：只在表开着时留着 */ } };

type Data = { regs: ArrReg[]; cycles: ArrCycle[]; prevs: Prev[]; people: (Person & { user_id?: string | null })[]; subs: Submission[]; members: ProjectMember[] };
/** 申请表，数据自己取。reg 是改一份已有的申请；unit 空着是登记中心以外的投稿 */
export function ApplyForm({ unit, reg, pool, onClose, onDone, inline }: { unit?: ApplyUnit; reg?: ArrReg; pool: string; onClose: () => void; onDone: () => void; inline?: boolean }) {
  const { data, error, reload } = useViews<Data>({ regs: ['arr_registration'], cycles: ['arr_cycle'], prevs: ['arr_prev'], people: ['person_pick'], ...(unit ? { subs: ['submission', { project_id: unit.id }], members: ['project_member', { project_id: unit.id }] } : { subs: ['submission', { project_id: '00000000-0000-0000-0000-000000000000' }], members: ['project_member', { project_id: '00000000-0000-0000-0000-000000000000' }] }) } as { [K in keyof Data]: [string, Record<string, string>?] });
  const [sent, setSent] = useState(''), cur = data?.cycles.find((c) => c.name === pool), mine = data?.regs.find((r) => r.id === sent);
  const done = useCallback((id: string) => { reload(); onDone(); setSent(id); }, [reload, onDone]);
  if (inline) return !data ? <Loading error={error} rows={2} /> : !cur ? null : <Form key={`${reg?.id}:${reg?.status}`} inline unit={unit} reg={reg} cur={cur} data={data} onClose={onClose} onSent={() => { reload(); onDone(); notify.ok(t('已提交，等中心决定')); }} />;
  if (sent) return <Sent r={mine} title={unit?.name} onClose={onClose} />;
  if (!data || !cur) return <FormSheet open wide detent="full" onClose={onClose} title={t('申请投稿')}>{data ? <Note tone="bad">{t('没有这个会，或你没有权限查看。')}</Note> : <Loading error={error} rows={3} />}</FormSheet>;
  return <Form unit={unit} reg={reg} cur={cur} data={data} onClose={onClose} onSent={(id) => (reg ? (reload(), onDone(), onClose()) : done(id))} />;
}

/** 页头的「提交」按的是这张铺开的表 */
export const FILL_FORM = 'arr-fill';
function Form({ unit, reg, cur, data, onClose, onSent, inline }: { unit?: ApplyUnit; reg?: ArrReg; cur: ArrCycle; data: Data; onClose: () => void; onSent: (id: string) => void; inline?: boolean }) {
  const ask = cur.rules.resub === 'arr', tracks = cur.rules.tracks, tr = trackName(cur.venue), prev = ask && unit ? data.prevs.find((p) => p.project_id === unit.id) : undefined;   // ARR 才问重投
  const names = cur.watch ?? '', yes = (v: boolean | null | undefined) => (v == null ? '' : String(v)), key = keyOf(cur.name, reg?.id ?? unit?.id ?? 'outside');
  const [fresh] = useState<Draft>(() => {
    const p = unit && !reg ? prefill({ unit: { id: unit.id, name: unit.name, owner_id: unit.owner_id ?? null, owner_name: unit.owner_name }, pool: cur, cycles: data.cycles, regs: data.regs, subs: data.subs, members: data.members, people: data.people }) : null;
    return { authors: reg?.authors ?? p?.authors ?? [], seen: p?.seen ?? [], v: { contact: reg?.contact ?? '', title: reg?.title ?? p?.title ?? '', track: reg?.track ?? p?.track ?? '', resub: !ask ? 'false' : reg ? yes(reg.resub) : prev ? 'true' : '',
      cycle: reg && !reg.prev_id ? ym(reg.prev_cycle) : '', score: reg?.prev_none ? 'none' : reg?.prev_score != null ? num(reg.prev_score) : '', mean: reg?.prev_mean != null && !reg.prev_id ? num(reg.prev_mean) : '', kr: yes(reg?.keep_reviewers), ka: yes(reg?.keep_ac), reviewer: reg?.reviewer ? whoKey(reg.reviewer) : '' } };
  });
  const [kept, setKept] = useState(() => readDraft(key));
  const [v, setV] = useState(kept?.v ?? fresh.v), [authors, setAuthors] = useState(kept?.authors ?? fresh.authors), [seen, setSeen] = useState(kept?.seen ?? fresh.seen);
  const [busy, setBusy] = useState(false), [errs, setErrs] = useState<Record<string, string>>({}), dirty = useRef(!!kept);
  const [who, setWho] = useState<string | null>(null), form = useRef<HTMLFormElement>(null);
  // 编号登记以后互审人不能换，表里只写是谁
  const pick = isAuthor(cur.rules.reviewer), locked = !!reg?.reviewer && reg.steps.number != null, chosen = authors.find((a) => a.eligible && whoKey(a) === v.reviewer);
  const touch = () => { dirty.current = true; };
  const set = (k: string) => (x: string) => { touch(); setErrs((e) => ({ ...e, [k]: '' })); setV((o) => ({ ...o, [k]: x })); };
  useEffect(() => { if (dirty.current) saveDraft(key, { v, authors, seen }); }, [key, v, authors, seen]);
  // 没有投过稿、绑定了 Aldine 的，题目用 Aldine 里的（用本人的 Aldine 登录读，读不到就算了）
  useEffect(() => {
    const id = unit?.aldine_main; let off = false;
    if (!id || reg || kept || data.subs.some((s) => s.relation === 'self')) return;
    aj<{ id: string; name: string }[]>('/api/projects').then((ps) => { const name = Array.isArray(ps) ? ps.find((p) => p.id === id)?.name.trim() : ''; if (!off && name) setV((o) => (o.title === unit.name ? { ...o, title: name } : o)); }).catch(() => {});
    return () => { off = true; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  // 占谁的名额：由数据库按作者名单认（编号、名字和别的写法），不另问
  const list = authors.map((a) => ({ person_id: a.person_id, name: a.name })), ids = JSON.stringify(list);
  useEffect(() => {
    if (!names || !list.length) { setWho(null); return; }
    let off = false; const h = setTimeout(() => { rpcRead('arr_watched', { pool: cur.name, authors: list }).then((x) => { if (!off) setWho((x as string | null) ?? null); }).catch(() => {}); }, 200);
    return () => { off = true; clearTimeout(h); };
  }, [ids, names]);   // eslint-disable-line react-hooks/exhaustive-deps

  const todo = (k: string) => (!v[k] && reg?.issues.some((x) => x.code === 'missing' && x.what?.includes(k)) ? k === 'track' ? t('还没填{0}', { 0: tr }) : k === 'resub' ? t('请注明是不是重投') : '' : '');
  const input = (f: Field) => <div key={f.name} data-field={f.name} className="space-y-2"><FieldInput f={f} value={v[f.name] ?? ''} set={set(f.name)} />{(errs[f.name] || todo(f.name)) && <FieldError>{errs[f.name] || todo(f.name)}</FieldError>}</div>;
  const resub = v.resub === 'true', needScore = resub && prev?.ac_overall == null;
  const score = prev?.ac_overall != null ? Number(prev.ac_overall) : v.score && v.score !== 'none' ? Number(v.score) : null, from = prev ? ym(prev.cycle) : v.cycle;
  // 填的时候就说清楚；最后以数据库算的为准
  const stop = !resub || score == null ? '' : score <= 1 ? issueText({ code: 'score1', block: true }) : score <= 1.5 && !!from && !!cur.before && from >= ym(cur.before) ? issueText({ code: 'score15', block: true, prev: from }) : '';
  // 改申请时，不能通过的原因写在各自那一项下面；那一项改过了就不再写，以重新提交后算的为准
  const same = JSON.stringify(authors.map((a) => [authorKey(a), a.joint, a.eligible ?? null])) === JSON.stringify((reg?.authors ?? []).map((a) => [authorKey(a), a.joint, a.eligible ?? null]));
  const said = same ? (reg?.issues ?? []).filter((x) => x.block && ['none_elig', 'clash', 'cap', 'first', 'inelig', 'none'].includes(x.code)) : [], lack = reg?.issues.find((x) => x.code === 'missing')?.what ?? [];
  const fail = (e: Record<string, string>) => { setErrs(e); const k = Object.keys(e).find((x) => e[x]); requestAnimationFrame(() => form.current?.querySelector(k === 'form' ? '[role=alert]' : `[data-field="${k}"]`)?.scrollIntoView({ block: 'center' })); };
  // 通过以后改了作者、投稿类型、重投这几样，要重新决定（和库里 register_arr 同一条件），先说清楚再存
  const again2 = reg?.status === 'approved' && (!same || v.track !== (reg.track ?? '') || (ask && ['resub', 'cycle', 'score', 'mean'].some((k) => v[k] !== fresh.v[k])));
  const [sure, setSure] = useState(false);
  useEffect(() => { if (!again2) setSure(false); }, [again2]);
  const save = async () => {
    if (busy) return;
    const no = cur.ask_eligible ? authors.filter((a) => a.eligible == null).map((a) => a.name) : [], e: Record<string, string> = {};
    if (!unit && !v.contact.trim()) e.contact = t('请填写这篇稿子的联系人');
    if (!v.title.trim()) e.title = t('请填写稿件题目');
    if (!v.track.trim()) e.track = tracks.length ? t('请选择{0}', { 0: tr }) : t('请填写{0}', { 0: tr });
    if (!authors.length) e.authors = t('请按署名顺序填写作者'); else if (no.length) e.authors = t('请注明有没有审稿资格：{0}', { 0: no.join(t('、')) });
    if (!v.resub) e.resub = t('请注明是不是重投');
    if (resub && !prev && !v.cycle) e.cycle = t('请填写上一轮的年月');
    if (needScore && !v.score) e.score = t('请填写上一轮的主审分，或选「结果还没出」');
    if (resub && !v.kr) e.kr = t('请注明审稿人是沿用还是更换');
    if (resub && !v.ka) e.ka = t('请注明 AC 是沿用还是更换');
    if (Object.keys(e).length) { fail(e); return; }
    if (again2 && !sure) { setSure(true); requestAnimationFrame(() => form.current?.querySelector('[data-again]')?.scrollIntoView({ block: 'center' })); return; }
    setBusy(true); setErrs({});
    try {
      const watched = names ? !!(await rpcRead('arr_watched', { pool: cur.name, authors: list })) : null;
      const id = await rpc('register_arr', { id: reg?.id ?? null, project: unit?.id ?? null, contact: v.contact || null, title: v.title, track: v.track, authors: authors.map((a) => ({ person_id: a.person_id, name: a.name, joint: cur.rules.first_cap != null && a.joint, ...(cur.ask_eligible ? { eligible: a.eligible === true } : {}), ...(pick && !locked ? { reviewer: a === chosen } : {}) })),
        tracked: watched, resub, prev_cycle: v.cycle || null, prev_score: needScore && v.score !== 'none' ? v.score : null, prev_none: needScore && v.score === 'none', prev_mean: resub && v.mean ? v.mean : null, keep_reviewers: resub ? v.kr === 'true' : null, keep_ac: resub ? v.ka === 'true' : null, pool: cur.name });
      dirty.current = false; saveDraft(key, null); onSent(String(id));
    } catch (x) { const m = (x as Error).message; setBusy(false); fail({ [errorField(m) ?? 'form']: m }); }
  };
  const again = () => { dirty.current = false; saveDraft(key, null); setKept(null); setV(fresh.v); setAuthors(fresh.authors); setSeen(fresh.seen); setErrs({}); };
  const close = () => { if (busy) return; if (dirty.current) notify.ok(t('没有提交。填的内容留着，再打开接着填')); onClose(); };
  const body = <form id={inline ? FILL_FORM : 'arr-form'} ref={form} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {kept && <Note title={t('接着上次没提交的填')}><Button kind="link" onClick={again}>{t('重新填')}</Button></Note>}
      {errs.form && <Note tone="bad"><span role="alert">{errs.form}</span></Note>}
      {!unit && input({ name: 'contact', label: t('联系人（姓名和联系方式）') })}
      {input({ name: 'title', label: t('稿件题目') })}
      {input({ name: 'track', label: tr, options: tracks.length ? [...(v.track && !tracks.includes(v.track) ? [v.track] : []), ...tracks].map((x) => [x, x]) : undefined })}
      <Authors value={authors} set={(a) => { touch(); setErrs((e) => ({ ...e, authors: '' })); setSeen((s) => s.filter((k) => a.find((x) => authorKey(x) === k)?.eligible === authors.find((x) => authorKey(x) === k)?.eligible)); setAuthors(a); }} people={data.people} joint={cur.rules.first_cap != null} eligible={cur.ask_eligible} seen={seen}
        foot={<>{who && <FieldHint data-watched="">{t('占 {0} 的名额', { 0: who })}</FieldHint>}{cur.ask_eligible && <FieldHint>{t('审稿资格照会议的规则填，看下面的投稿规则')}</FieldHint>}{same && lack.includes('eligible') && !errs.authors && <FieldError>{t('请注明每位作者有没有审稿资格')}</FieldError>}{said.map((x, i) => <FieldError key={i}>{issueText(x)}</FieldError>)}{errs.authors && <FieldError>{errs.authors}</FieldError>}</>} />
      {pick && !inline && (locked ? <Facts rows={[[t('互审人'), <>{reg.reviewer!.name}<span className="block text-small text-muted-foreground">{t('投稿编号已经登记，不能再换。')}</span></>]]} />
        : <Reviewer authors={authors} value={chosen ? v.reviewer : ''} set={set('reviewer')} error={errs.reviewer} rules={cur.rules} told={said.some((x) => x.code === 'none_elig')} />)}
      {ask && input({ name: 'resub', label: t('是不是重投 ARR'), type: 'radio', options: [['true', t('是，以前投过 ARR')], ['false', t('不是，第一次投')]] })}
      {ask && !resub && v.resub && prev && <Note title={issueText({ code: 'not_resub', block: false, prev: ym(prev.cycle), score: prev.ac_overall == null ? null : Number(prev.ac_overall) })} />}
      {resub && <>
        {prev ? <Facts rows={[[t('上一轮'), ym(prev.cycle)], [t('题目'), prev.title], [t('主审分'), prev.ac_overall != null ? num(prev.ac_overall) : t('系统里还没有，请在下面填')], [t('审稿人均分'), prev.mean_overall != null ? num(prev.mean_overall) : t('未出分')]]} />
          : input({ name: 'cycle', label: t('上一轮的年月'), type: 'month' })}
        {needScore && input({ name: 'score', label: t('上一轮的主审分（meta-review）'), options: [['none', t('结果还没出')], ...['1', '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5'].map((x): [string, string] => [x, x])] })}
        {!prev && input({ name: 'mean', label: t('审稿人均分'), type: 'number', required: false })}
        {stop && <Note title={stop}>{t('可以先申请，但这一轮通过不了。')}</Note>}
        {input({ name: 'kr', label: t('审稿人'), type: 'radio', options: [['true', t('沿用原审稿人')], ['false', t('申请更换审稿人')]] })}
        {input({ name: 'ka', label: 'AC', type: 'radio', options: [['true', t('沿用原 AC')], ['false', t('申请更换 AC')]] })}
      </>}
      {!inline && <Rules c={cur} />}
      {sure && <div data-again=""><Note title={t('改了作者、投稿类型或重投，要由中心重新决定')}>{t('通过作废，已经定的审稿人也退出来。确定要改，再点「重新送中心决定」。')}</Note></div>}
  </form>;
  if (inline) return body;
  return <FormSheet open wide detent="full" onClose={close} form="arr-form" busy={busy} doneLabel={sure ? t('重新送中心决定') : reg ? t('保存') : unit ? t('提交申请') : t('登记')}
    title={unit ? t('申请投 {0}：{1}', { 0: cur.venue, 1: unit.name }) : t('登记中心以外的投稿')} description={<>{cur.title} · {arrDue(cur)}{reg?.status === 'approved' && <span className="block">{ask ? t('已经通过。只改题目、沿用与否，通过仍然有效；改作者、方向、重投和分数，要重新决定，担保也退出来。') : pick ? t('已经通过。只改题目和互审人，通过仍然有效；改作者、资格或方向，要重新决定。') : t('已经通过。只改题目，通过仍然有效；改作者、资格或{0}，要重新决定。', { 0: tr })}</span>}</>}>
    {body}
  </FormSheet>;
}

// ---------- 走到第几步 ----------
export const regSteps = (r: ArrReg, href?: string): Step[] => {
  const s = r.steps, flow = r.steps.flow, now = s.step == null ? -1 : flow.findIndex((n) => n >= s.step!);
  const by: Record<number, ReactNode> = { 1: r.decided_at && t('{0} 通过', { 0: day(r.decided_at).slice(5) }), 2: r.reviewer ? r.reviewer.name : r.sponsor_name, 3: s.number != null && t('编号 {0}', { 0: s.number }), 4: s.check?.decided_at && t('{0} 通过', { 0: day(s.check.decided_at).slice(5) }) };
  return flow.map((n, i) => { const done = s.state === 'done' || i < now; return { name: stepName(n, r.reviewer_mode), state: done ? 'done' : i === now ? 'now' : 'todo', sub: done ? by[n] || undefined : i === now && n === s.step ? stateOf(r) : n === 2 && r.reviewer ? r.reviewer.name : t('还没到'), href }; });
};
// 提交以后就在这里写清楚：四步走到哪、接下来等谁
function Sent({ r, title, onClose }: { r?: ArrReg; title?: string; onClose: () => void }) {
  return <FormSheet open wide onClose={onClose} title={t('已提交')} description={title}>
    <div className="space-y-4" data-sent="">{!r ? <Loading rows={1} /> : <>
      <StepStrip label={t('投稿的几步')} steps={regSteps(r)} />
      <p className="text-body">{stepLine(r)}</p>
      <p className="text-sub text-muted-foreground">{r.steps.flow.includes(3) ? t('通过以后到 OpenReview 投稿，再回来填编号。走到哪一步，首页「我提交的」和研究单元的「投稿和成果」里都看得到。') : t('走到哪一步，首页「我提交的」和研究单元的「投稿和成果」里都看得到。')}</p>
      <div className="flex flex-wrap gap-2"><Button kind="primary" onClick={onClose}>{t('知道了')}</Button><Button href={r.project_id ? unitHref(r.project_id, 'outcome', `a-${r.id}`) : `#${at(r.id)}`} onClick={onClose}>{t('看进度')}</Button></div></>}</div>
  </FormSheet>;
}

// ---------- 第 3、4 步：OpenReview 取号，投前检查 ----------
export const numberAct = (r: ArrReg): Act => ({ title: t('OpenReview 投稿编号：{0}', { 0: r.title }), submitLabel: t('保存'), hint: t('先到 OpenReview 投稿，再把编号填在这里，截稿后 48 小时内都可以改。'),
  fields: [{ name: 'number', label: t('投稿编号'), type: 'number', value: r.steps.number == null ? '' : String(r.steps.number) }, { name: 'link', label: t('OpenReview 链接（可以不填）'), required: false, value: r.steps.link ?? '' }],
  run: (v) => (/^[1-9]\d{0,8}$/.test(v.number.trim()) ? rpc('record_arr_number', { id: r.id, number: v.number.trim(), link: v.link || null }) : Promise.reject(new Error(t('投稿编号是大于 0 的整数，在 OpenReview 的投稿页上看')))) });
export function CheckForm({ r, items, onClose, onDone }: { r: ArrReg; items: PoolItem[]; onClose: () => void; onDone: () => void }) {
  const need = items.filter((x) => r.resub || !x.resub_only).sort((a, b) => Number(a.resub_only) - Number(b.resub_only));
  const [on, setOn] = useState<string[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const left = need.length - on.length;
  const save = async () => { setBusy(true); setError(''); try { await rpc('submit_arr_check', { id: r.id, items: on }); onDone(); onClose(); } catch (e) { setError((e as Error).message); setBusy(false); } };
  return <FormSheet open wide detent="full" onClose={() => { if (!busy) onClose(); }} form="arr-check" busy={busy} doneDisabled={left > 0} doneLabel={t('提交检查')} title={t('投前检查：{0}', { 0: r.title })}
    description={<>{t('查会不会被直接拒稿。逐项核对，做到了再打勾，全部勾完才能提交。')}{left > 0 && <span className="block tabular-nums">{t('还有 {0} 项', { 0: left })}</span>}</>}>
    <form id="arr-check" className="space-y-3 pt-1" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {r.steps.state === 'check_fix' && <Note title={t('上次退回的原因')}>{r.steps.check?.note}</Note>}
      <Group>{need.map((x) => <div key={x.code} className="flex items-start gap-3 border-b border-sep px-4 py-3 last:border-b-0">
        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3"><Checkbox className="mt-1" checked={on.includes(x.code)} onCheckedChange={(c) => setOn((o) => (c === true ? [...o, x.code] : o.filter((k) => k !== x.code)))} />
          <span className="min-w-0"><span className="block text-body">{t(x.label)}</span>{x.explain && <span className="block text-small text-muted-foreground">{t(x.explain)}</span>}</span></label>
        {x.source && <a className="mt-1 shrink-0 text-small text-muted-foreground underline" href={x.source} target="_blank" rel="noreferrer" aria-label={t('{0}的官方规定', { 0: t(x.label) })}>{t('规定')}</a>}</div>)}</Group>
      {error && <Note tone="bad">{error}</Note>}
    </form>
  </FormSheet>;
}
// 在办的申请要申请人做的一件事，名字和表
export const NEXT_NAME = { number: t('填编号'), check: t('投前检查'), fill: t('补齐'), reviewer: t('填互审人'), edit: t('改申请'), sent: t('已投出') } as const;
export function RegStep({ r, kind, items, onClose, onDone }: { r: ArrReg; kind: keyof typeof NEXT_NAME; items: PoolItem[]; onClose: () => void; onDone: () => void }) {
  if (kind === 'number') return <ActHost act={numberAct(r)} onClose={onClose} onDone={onDone} />;
  if (kind === 'reviewer') return <ActHost act={reviewerAct(r)} onClose={onClose} onDone={onDone} />;
  if (kind === 'sent') return <ActHost act={{ title: t('已投出：{0}', { 0: r.title }), submitLabel: t('已投出'), hint: t('稿件在会议网站上已经投出。登记以后，这一轮就是「在审」。'), fields: [], run: () => rpc('record_arr_sent', { id: r.id }) }} onClose={onClose} onDone={onDone} />;
  if (kind === 'check') return <CheckForm r={r} items={items} onClose={onClose} onDone={onDone} />;
  return <ApplyForm unit={r.project_id ? { id: r.project_id, name: r.unit_name ?? '' } : undefined} reg={r} pool={r.cycle} onClose={onClose} onDone={onDone} />;
}
/** 还没申请的，下一步就是这一句：投哪个会、哪天截止申请 */
export const applyLine = (c: ArrCycle) => { const d = new Date(Math.min(applyBy(c), 8e15)).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }); return t('{0}，{1}月{2}日截止申请', { 0: c.title, 1: Number(d.slice(5, 7)), 2: Number(d.slice(8, 10)) }); };
/** 一轮的几个日期写一行，北京时间 */
export const poolWhen = (c: ArrCycle) => [c.closes_on && t('申请到 {0}', { 0: day(c.closes_on).slice(5) }), c.abstract_at && t('摘要 {0}', { 0: bjAt(c.abstract_at) }), c.deadline && t('截稿 {0}', { 0: bjAt(c.deadline) })].filter(Boolean).join(' · ');
