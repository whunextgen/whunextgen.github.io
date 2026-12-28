// ARR 投稿申请和投稿池（0770）。研究单元只申请，只看得到自己的；中心负责人决定投稿池，通过以后再分配担保人。
// 四步（0771）：允许投稿、定担保人、OpenReview 取号、投前检查。走到第几步由数据库算（steps），申请人、投稿池、申请页显示的是同一句（stepLine）。
// 地址：/outcome/arr 中心负责人看到的是投稿池（名额、决定、分配都在一张表上），别人看到的是自己的申请和分配给自己的担保；/outcome/arr/<编号> 一份申请。
// 谁看得到、能不能办都由数据库判断（arr_registration、can_*），问题也由数据库算（issues，名额的提醒只给看全部的人）
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { rpc, useViews, type Me, type Project, type Submission } from '../../api';
import { day } from '../../ui';
import { lang, t } from '../../i18n';
import { bjAt } from '../../mainTask';
import { go } from '../../bridge';
import { unitHref } from '../../unitBasics';
import { ARR_ST, type ArrClaim, type ArrCycle, type ArrSponsor } from '../../arr';
import { ConfirmDialog, Empty, FieldInput, FormSheet, Loading, Segmented, type Field } from '../kit';
import { ActHost, NavRow, Primary, type ListAct } from '../list';
import { DataTable } from '../table';
import { useEntry } from '../entry';
import { Group, Note } from '../group';
import { Blank, Btn, Facts, MenuButton, PageScope, PaneHead, SectionHead, Stats, type PageInfo } from '../split';

interface Author { person_id: string | null; name: string; joint: boolean }
interface Issue { code: string; block: boolean; who?: string; n?: number; cap?: number; prev?: string; score?: number | null }
export interface ArrReg { id: string; cycle: string; current: boolean; project_id: string | null; unit_code: string | null; unit_name: string | null; contact: string | null; title: string; track: string; authors: Author[]; tracked_names: string | null;
  resub: boolean; prev_id: string | null; prev_cycle: string | null; prev_score: string | null; prev_none: boolean; prev_mean: string | null; keep_reviewers: boolean | null; keep_ac: boolean | null; issues: Issue[];
  status: 'pending' | 'approved' | 'returned' | 'moved' | 'withdrawn' | 'expired'; suggest_venue: string | null; decide_note: string | null; decided_by_name: string | null; decided_at: string | null;
  submission_id: string | null; submission_title: string | null; created_by_name: string | null; created_at: string; can_edit: boolean; can_decide: boolean; can_assign: boolean; can_link: boolean;
  claim_id: string | null; sponsor_id: string | null; sponsor_name: string | null; sponsor_tracks: string | null;
  declined: { name: string; note: string | null }[] | null; earlier: { user_id: string; name: string } | null; steps: Steps }
type StepState = 'decide' | 'fix' | 'sponsor' | 'number' | 'todo' | 'changed' | 'checking' | 'check_fix' | 'done' | 'closed';
interface Steps { step: number | null; state: StepState; number: number | null; link: string | null; can_number: boolean; can_check: boolean; can_judge: boolean;
  check: { status: 'pending' | 'passed' | 'returned'; items: string[]; submitted_by: string | null; submitted_at: string; decided_by: string | null; decided_at: string | null; note: string | null } | null }
interface CheckItem { code: string; label: string; explain: string; resub_only: boolean; source: string }
export interface ArrCap { id: string; person_id: string | null; name: string; cap: number; approved: number; pending: number; remaining: number; active: boolean }
interface Prev { project_id: string; submission_id: string; title: string; cycle: string; status: string; ac_overall: string | null; mean_overall: string | null; keep_reviewers: boolean | null; keep_ac: boolean | null }
interface Person { id: string; name: string; rank_label: string }

const ST: Record<ArrReg['status'], string> = { pending: t('待决定'), approved: t('已通过'), returned: t('已退回，待修改'), moved: t('建议换会'), withdrawn: t('已撤回'), expired: t('已结束') };
// 走到第几步：谁看都是这一句
const STEP = [t('允许投稿'), t('定担保人'), t('OpenReview 取号'), t('投前检查')];
const STATE: Record<StepState, string> = { decide: t('等中心决定'), fix: t('已退回，待修改'), sponsor: t('等中心分配'), number: t('等申请人填编号'), todo: t('等申请人提交'), changed: t('稿件信息改过，要重新提交'), checking: t('等中心负责人看'), check_fix: t('已退回，改好再提交'), done: t('已通过'), closed: '' };
const stepLine = (r: ArrReg) => { const s = r.steps; return s.step == null ? ST[r.status] : s.state === 'done' ? t('四步都已办完') : t('第 {0} 步 {1}：{2}', { 0: s.step, 1: STEP[s.step - 1], 2: STATE[s.state] }); };
const stepSub = (r: ArrReg, rest: (string | null | false | undefined)[]) => <><span className="block text-foreground/80">{stepLine(r)}</span>{rest.filter(Boolean).join(' · ')}</>;
const TRACKS = ['Clinical and Biomedical Applications', 'Computational Social Science and Cultural Analytics', 'Dialogue and Interactive Systems', 'Discourse and Pragmatics', 'Efficient Methods for NLP', 'Ethics, Bias, and Fairness', 'Generation',
  'Human-Centered NLP and Human-AI Interaction', 'Information Extraction', 'Information Retrieval and Text Mining', 'Interpretability and Analysis of Models for NLP', 'Language Diversity and NLP for Low-resourced Languages', 'Language Modeling',
  'Linguistic Theories, Cognitive Modeling, and Psycholinguistics', 'Machine Learning for NLP', 'Machine Translation', 'Multilingualism and Cross-Lingual NLP', 'Multimodality and Language Grounding to Vision, Robotics and Beyond', 'NLP and Code Models',
  'NLP and Symbolic Reasoning', 'NLP Applications', 'Phonology, Morphology, and Word Segmentation', 'Question Answering', 'Resources and Evaluation', 'Semantics: Lexical and Sentence-Level', 'Sentiment Analysis, Stylistic Analysis, and Argument Mining',
  'Speech Recognition, Text-to-Speech and Spoken Language Understanding', 'Summarization', 'Syntax: Tagging, Chunking and Parsing', 'Theme Track'];
const num = (v: string | number | null | undefined) => (v == null ? '—' : String(Number(v)));
const ym = (v: string | null | undefined) => (v ?? '').slice(0, 7);
const at = (id: string) => `/outcome/arr/${id}`;
const rule = (c?: ArrCycle) => (c ? t('不论挂谁的名字，投 ARR 都要先在这里申请，没申请的不能投。') : '');
const aoe = (v: string) => { const d = new Date(new Date(v).getTime() - 12 * 3600e3).toISOString(); return `${d.slice(5, 10)} ${d.slice(11, 16)}`; };
export const arrDue = (c: ArrCycle) => (!c.deadline ? t('截稿时间未填') : c.tz === 'AoE' ? t('AoE {0} 截稿（北京时间 {1}）', { 0: aoe(c.deadline), 1: bjAt(c.deadline) }) : t('北京时间 {0} 截稿', { 0: bjAt(c.deadline) }));

const issueText = (x: Issue): string => {
  switch (x.code) {
    case 'score1': return t('以前的版本主审分是 1 分，按 ARR 规定不能再投');
    case 'score15': return t('上一版（{0}）主审分是 1.5 分，按 ARR 规定下一轮不能重投，要再隔一轮', { 0: x.prev ?? '' });
    case 'no_score': return t('上一轮的主审分还没出，出来以后再核对能不能重投');
    case 'prev_withdrawn': return t('上一轮撤过稿。截稿 48 小时以后才撤的，要隔一轮才能再投，请核对');
    case 'not_resub': return x.score == null ? t('填的是不是重投，但系统里有上一轮（{0}）的投稿。漏写上一版会被直接拒稿，请核对', { 0: x.prev ?? '' }) : t('填的是不是重投，但系统里有上一轮（{0}）的投稿，主审分 {1}。漏写上一版会被直接拒稿，请核对', { 0: x.prev ?? '', 1: num(x.score) });
    case 'cap': return t('{0}这一轮已通过 {1} 篇，达到上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'cap_tight': return t('{0}这一轮已通过和待决定的共 {1} 篇，超过上限 {2} 篇，要排先后', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'first': return t('{0}这一轮作为第一作者或共同一作已通过 {1} 篇，达到上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'first_tight': return t('{0}这一轮作为第一作者或共同一作的已通过和待决定共 {1} 篇，超过上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    default: return x.code;
  }
};
const scoreOf = (r: ArrReg) => (!r.resub ? '—' : r.prev_score != null ? num(r.prev_score) : t('还没出'));
const resubText = (r: ArrReg) => (r.resub ? t('重投，上一轮 {0}', { 0: ym(r.prev_cycle) }) : t('不是重投'));
const authorText = (r: ArrReg) => r.authors.map((a) => (a.joint ? t('{0}（共同一作）', { 0: a.name }) : a.name)).join(t('、'));
const where = (r: ArrReg) => (r.project_id ? r.unit_name ?? '' : t('中心以外'));

// 不能通过的和要核对的：申请人看到自己稿子的问题，看全部的人还看到名额
function Issues({ r }: { r: ArrReg }) {
  const hard = r.issues.filter((x) => x.block), soft = r.issues.filter((x) => !x.block && (r.status === 'pending' || !x.code.endsWith('_tight')));
  if (!hard.length && !soft.length) return null;
  const list = (xs: Issue[]) => <ul className="list-disc space-y-0.5 pl-4">{xs.map((x, i) => <li key={i}>{issueText(x)}</li>)}</ul>;
  return <div className="mb-4 space-y-2">{hard.length > 0 && <Note title={t('现在不能通过')}>{list(hard)}</Note>}{soft.length > 0 && <Note title={t('请核对')}>{list(soft)}</Note>}</div>;
}

// 名额：先看这个。每位要盯的作者三个数
export function CapStats({ caps, cur }: { caps: ArrCap[]; cur?: ArrCycle }) {
  const on = caps.filter((c) => c.active);
  // 只有一位时三个大数；几位时一人一行，不把申请挤到下面去
  if (on.length > 1) return <div className="mb-3"><Facts rows={on.map((c): [string, ReactNode] => [c.name, <>{t('已通过 {0} / {1} 篇，待决定 {2} 篇，还能通过 {3} 篇', { 0: c.approved, 1: c.cap, 2: c.pending, 3: c.remaining })}{c.pending > c.remaining && <span className="block text-small text-muted-foreground">{t('比剩下的名额多 {0} 篇，要排先后', { 0: c.pending - c.remaining })}</span>}</>])} /></div>;
  return <>{on.map((c) => <div key={c.id} className="mb-3"><Stats items={[
    { label: t('{0} 已通过', { 0: c.name }), value: t('{0} / {1} 篇', { 0: c.approved, 1: c.cap }), sub: cur?.name },
    { label: t('待决定'), value: t('{0} 篇', { 0: c.pending }), sub: c.pending > c.remaining ? t('比剩下的名额多 {0} 篇，要排先后', { 0: c.pending - c.remaining }) : undefined },
    { label: t('还能通过'), value: t('{0} 篇', { 0: c.remaining }) }]} /></div>)}</>;
}

// ---------- 申请表 ----------
function Authors({ value, set, people }: { value: Author[]; set: (v: Author[]) => void; people: Person[] }) {
  const [q, setQ] = useState('');
  const key = q.trim().toLowerCase(), hits = key ? people.filter((p) => p.name.toLowerCase().includes(key) && !value.some((a) => a.person_id === p.id)).slice(0, 6) : [];
  const add = (a: Author) => { set([...value, a]); setQ(''); };
  const swap = (i: number, j: number) => { const v = [...value]; [v[i], v[j]] = [v[j], v[i]]; set(v); };
  const exact = hits.filter((p) => p.name.toLowerCase() === key);
  const enter = () => { if (exact.length === 1) add({ person_id: exact[0].id, name: exact[0].name, joint: false }); else if (key && !hits.length) add({ person_id: null, name: q.trim(), joint: false }); };
  return <fieldset className="grid gap-2">
    <legend className="mb-1 text-sm font-medium">{t('作者（按署名顺序）')}</legend>
    {value.length > 0 && <Group>{value.map((a, i) => <div key={`${a.person_id ?? ''}${a.name}`} className="flex min-h-11 flex-wrap items-center gap-x-2 border-b border-[var(--zz-sep)] py-1 pr-1 pl-3 last:border-b-0">
      <span className="w-4 text-small text-muted-foreground tabular-nums">{i + 1}</span>
      <span className="min-w-0 flex-1 text-body break-words">{a.name}{!a.person_id && <span className="ml-1.5 text-small text-muted-foreground">{t('系统外')}</span>}</span>
      <label className="flex items-center gap-1.5 text-small"><Checkbox checked={a.joint} onCheckedChange={(c) => set(value.map((x, k) => (k === i ? { ...x, joint: c === true } : x)))} />{t('共同一作')}</label>
      <span className="flex">
        <Button type="button" variant="ghost" size="icon" className="size-8" disabled={i === 0} aria-label={t('{0} 上移', { 0: a.name })} onClick={() => swap(i, i - 1)}><ArrowUp className="size-4" /></Button>
        <Button type="button" variant="ghost" size="icon" className="size-8" disabled={i === value.length - 1} aria-label={t('{0} 下移', { 0: a.name })} onClick={() => swap(i, i + 1)}><ArrowDown className="size-4" /></Button>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('去掉 {0}', { 0: a.name })} onClick={() => set(value.filter((_, k) => k !== i))}><X className="size-4" /></Button>
      </span></div>)}</Group>}
    <Input className="h-9" aria-label={t('加一位作者')} placeholder={t('加一位作者：输入名字')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); enter(); } }} />
    {key && <Group>{hits.map((p) => <NavRow key={p.id} title={p.name} sub={p.rank_label} onClick={() => add({ person_id: p.id, name: p.name, joint: false })} />)}
      <NavRow title={t('加「{0}」，不在系统里的人', { 0: q.trim() })} onClick={() => add({ person_id: null, name: q.trim(), joint: false })} /></Group>}
  </fieldset>;
}

export function ArrForm({ unit, reg, cur, prev, people, onClose, onDone }: { unit?: { id: string; name: string }; reg?: ArrReg; cur: ArrCycle; prev?: Prev; people: Person[]; onClose: () => void; onDone: (id: string) => void }) {
  const names = cur.watch ?? '', yes = (v: boolean | null | undefined) => (v == null ? '' : String(v));
  const [v, setV] = useState<Record<string, string>>(() => ({
    contact: reg?.contact ?? '', title: reg?.title ?? prev?.title ?? '', track: reg?.track ?? '', tracked: reg ? String(!!reg.tracked_names) : '', resub: reg ? String(reg.resub) : prev ? 'true' : '',
    cycle: reg && !reg.prev_id ? ym(reg.prev_cycle) : '', score: reg?.prev_none ? 'none' : reg?.prev_score != null ? num(reg.prev_score) : '', mean: reg?.prev_mean != null && !reg.prev_id ? num(reg.prev_mean) : '', kr: yes(reg?.keep_reviewers), ka: yes(reg?.keep_ac) }));
  const [authors, setAuthors] = useState<Author[]>(reg?.authors ?? []);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [dirty, setDirty] = useState(false), [leaving, setLeaving] = useState(false);
  const set = (k: string) => (x: string) => { setDirty(true); setV((o) => ({ ...o, [k]: x })); };
  const input = (f: Field) => <FieldInput key={f.name} f={f} value={v[f.name] ?? ''} set={set(f.name)} />;
  const resub = v.resub === 'true', needScore = resub && prev?.ac_overall == null;
  const score = prev?.ac_overall != null ? Number(prev.ac_overall) : v.score && v.score !== 'none' ? Number(v.score) : null, from = prev ? ym(prev.cycle) : v.cycle;
  // 填的时候就说清楚；最后以数据库算的为准
  const stop = !resub || score == null ? '' : score <= 1 ? issueText({ code: 'score1', block: true }) : score <= 1.5 && !!from && !!cur.before && from >= ym(cur.before) ? issueText({ code: 'score15', block: true, prev: from }) : '';
  const save = async () => {
    const miss = !authors.length ? t('请按署名顺序填写作者') : names && !v.tracked ? t('请注明作者里有没有{0}', { 0: names }) : !v.resub ? t('请注明是不是重投') : needScore && !v.score ? t('请填写上一轮的主审分，或选「结果还没出」') : resub && (!v.kr || !v.ka) ? t('请注明审稿人和 AC 是沿用还是更换') : '';
    if (miss) { setError(miss); return; }
    setBusy(true); setError('');
    try {
      const id = await rpc('register_arr', { id: reg?.id ?? null, project: unit?.id ?? null, contact: v.contact || null, title: v.title, track: v.track, authors: authors.map((a) => ({ person_id: a.person_id, name: a.name, joint: a.joint })),
        tracked: names ? v.tracked === 'true' : null, resub, prev_cycle: v.cycle || null, prev_score: needScore && v.score !== 'none' ? v.score : null, prev_none: needScore && v.score === 'none', prev_mean: resub && v.mean ? v.mean : null, keep_reviewers: resub ? v.kr === 'true' : null, keep_ac: resub ? v.ka === 'true' : null });
      onDone(String(id)); onClose();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return <>
    <FormSheet open wide detent="full" onClose={() => { if (busy) return; if (dirty) setLeaving(true); else onClose(); }} form="arr-form" busy={busy} doneLabel={reg ? t('保存') : unit ? t('提交申请') : t('登记')}
      title={unit ? t('申请投 ARR：{0}', { 0: unit.name }) : t('登记中心以外的投稿')} description={<>{cur.name} · {arrDue(cur)}{reg?.status === 'approved' && <span className="block">{t('已经通过。只改题目、沿用与否，通过仍然有效；改作者、方向、重投和分数，要重新决定，担保也退出来。')}</span>}</>}>
      <form id="arr-form" className="pt-1" onSubmit={(e) => { e.preventDefault(); void save(); }}><FieldGroup className="gap-4">
        {!unit && input({ name: 'contact', label: t('联系人（姓名和联系方式）') })}
        {input({ name: 'title', label: t('稿件题目') })}
        {input({ name: 'track', label: t('方向（Track）'), options: [...(v.track && !TRACKS.includes(v.track) ? [v.track] : []), ...TRACKS].map((x) => [x, x]) })}
        <Authors value={authors} set={(a) => { setDirty(true); setAuthors(a); }} people={people} />
        {names && input({ name: 'tracked', label: t('作者里有没有{0}', { 0: names }), type: 'radio', options: [['true', t('有')], ['false', t('没有')]] })}
        {input({ name: 'resub', label: t('是不是重投 ARR'), type: 'radio', options: [['true', t('是，以前投过 ARR')], ['false', t('不是，第一次投')]] })}
        {!resub && v.resub && prev && <Note title={issueText({ code: 'not_resub', block: false, prev: ym(prev.cycle), score: prev.ac_overall == null ? null : Number(prev.ac_overall) })} />}
        {resub && <>
          {prev ? <Facts rows={[[t('上一轮'), ym(prev.cycle)], [t('题目'), prev.title], [t('主审分'), prev.ac_overall != null ? num(prev.ac_overall) : t('系统里还没有，请在下面填')], [t('审稿人均分'), prev.mean_overall != null ? num(prev.mean_overall) : t('未出分')]]} />
            : input({ name: 'cycle', label: t('上一轮的年月'), type: 'month' })}
          {needScore && input({ name: 'score', label: t('上一轮的主审分（meta-review）'), options: [['none', t('结果还没出')], ...['1', '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5'].map((x): [string, string] => [x, x])] })}
          {!prev && input({ name: 'mean', label: t('审稿人均分'), type: 'number', required: false })}
          {stop && <Note title={stop}>{t('可以先申请，但这一轮通过不了。')}</Note>}
          {input({ name: 'kr', label: t('审稿人'), type: 'radio', options: [['true', t('沿用原审稿人')], ['false', t('申请更换审稿人')]] })}
          {input({ name: 'ka', label: 'AC', type: 'radio', options: [['true', t('沿用原 AC')], ['false', t('申请更换 AC')]] })}
        </>}
      </FieldGroup>{error && <Alert variant="destructive" className="mt-4" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}</form>
    </FormSheet>
    <ConfirmDialog open={leaving} title={t('放弃填写的内容？')} body={t('还没有提交，关掉后这次填写的内容不保留。')} action={t('放弃填写')} onConfirm={() => { setLeaving(false); onClose(); }} onClose={() => setLeaving(false)} />
  </>;
}

// ---------- 决定：通过、建议换会、退回。投稿池、申请页和「决定」页共用 ----------
export const arrMoveAct = (id: string, title: string): ListAct => ({ title: t('建议换会：{0}', { 0: title }), submitLabel: t('建议换会'), hint: t('不占这一轮的名额，申请人看得到建议和理由。'),
  fields: [{ name: 'venue', label: t('建议投哪个会') }, { name: 'note', label: t('理由'), type: 'area' }], run: (v) => rpc('decide_arr', { id, verdict: 'move', venue: v.venue, note: v.note }) });
const passAct = (r: ArrReg): ListAct => ({ title: t('通过：{0}', { 0: r.title }), submitLabel: t('通过'), hint: t('通过即占用作者这一轮的名额，之后可以分配担保人。'), fields: [], run: () => rpc('decide_arr', { id: r.id, verdict: 'approve', venue: null, note: null }) });
const backAct = (r: ArrReg): ListAct => ({ title: t('退回：{0}', { 0: r.title }), submitLabel: t('退回'), hint: t('退回补信息，申请人改好后再送来。'), fields: [{ name: 'note', label: t('要补什么（申请人看得到）'), type: 'area' }], run: (v) => rpc('decide_arr', { id: r.id, verdict: 'return', venue: null, note: v.note }) });

const dropAct = (r: ArrReg): ListAct => ({ title: t('撤回分配：{0}', { 0: r.sponsor_name ?? '' }), submitLabel: t('撤回分配'), hint: t('撤回后 {0} 的名额退回，这篇要另派担保人。稿子已经投出的，担保在 ARR 那边已经用掉，不要撤回。', { 0: r.sponsor_name ?? '' }), fields: [], run: () => rpc('withdraw_arr', { id: r.claim_id }) });
// 分配担保人：分配即生效。选有余量的人；中心以外的投稿可以写系统外的人
function assignAct(r: ArrReg, sponsors: ArrSponsor[], cur: ArrCycle): ListAct {
  const open = sponsors.filter((s) => s.qualified && s.user_active && ((s.remaining ?? 0) > 0 || s.user_id === r.earlier?.user_id));
  const opts = open.map((s): [string, string] => [s.user_id, [t('{user_name} · 余 {remaining} 个', { user_name: s.user_name, remaining: s.remaining ?? 0 }), s.tracks && t('限 {0}', { 0: s.tracks })].filter(Boolean).join(' · ')]);
  return { title: t('分配担保人：{0}', { 0: r.title }), submitLabel: t('分配'),
    hint: <>{t('分配即生效。方向是 {0}。一个人一轮最多担保 2 篇；有限定方向的，只能担保对应方向的投稿。', { 0: r.track })}{cur.form_due && <span className="block">{t('担保人要在北京时间 {0} 前到 OpenReview 填好担保表。', { 0: bjAt(cur.form_due) })}</span>}
      {r.earlier && <span className="block">{t('研究单元以前自己请过 {0}，选同一人不另占名额，换人则原来的退掉。', { 0: r.earlier.name })}</span>}{!opts.length && <span className="block">{t('现在没有还有余量的担保人。')}</span>}</>,
    fields: [{ name: 'sponsor', label: r.project_id ? t('担保人') : t('担保人（系统里的）'), options: opts, required: !!r.project_id, value: open.some((s) => s.user_id === r.earlier?.user_id) ? r.earlier!.user_id : '' }, ...(r.project_id ? [] : [{ name: 'name', label: t('或者写系统外的担保人'), required: false } as Field])],
    run: (v) => { if (!v.sponsor && !v.name) return Promise.reject(new Error(t('请选择担保人'))); if (v.sponsor && v.name) return Promise.reject(new Error(t('系统里的和系统外的只填一个'))); return rpc('assign_arr', { registration: r.id, sponsor: v.sponsor || null, sponsor_name: v.sponsor ? null : v.name }); } };
}
// 担保人本人：做不了的写明原因，名额退回
const declineAct = (c: ArrClaim): ListAct => ({ title: t('不能担保：{0}', { 0: c.title ?? c.unit_name }), submitLabel: t('提交'), hint: t('写明原因，名额退回，由中心负责人另派。稿子已经投出的，担保在 ARR 那边已经用掉，不要退。'),
  fields: [{ name: 'note', label: t('原因'), type: 'area' }], run: (v) => rpc('decline_arr', { id: c.id, note: v.note }) });
const claimFacts = (c: ArrClaim) => [[t('方向'), c.track], [t('投稿编号'), c.number != null && String(c.number)], [t('状态'), ARR_ST[c.status][1]], [t('填表时限'), c.status === 'agreed' && c.form_due && t('北京时间 {0} 前到 OpenReview 填好担保表，过时不填，这篇稿子要抽签决定审不审。', { 0: bjAt(c.form_due) })], [t('说明'), c.note]] as [string, ReactNode][];

// ---------- 第 3、4 步：OpenReview 取号，投前检查 ----------
const numberAct = (r: ArrReg): ListAct => ({ title: t('OpenReview 投稿编号：{0}', { 0: r.title }), submitLabel: t('保存'), hint: t('先到 OpenReview 投稿，再把编号填在这里，截稿后 48 小时内都可以改。担保人填登记表时要用。'),
  fields: [{ name: 'number', label: t('投稿编号'), type: 'number', value: r.steps.number == null ? '' : String(r.steps.number) }, { name: 'link', label: t('OpenReview 链接（可以不填）'), required: false, value: r.steps.link ?? '' }],
  run: (v) => (/^[1-9]\d{0,8}$/.test(v.number.trim()) ? rpc('record_arr_number', { id: r.id, number: v.number.trim(), link: v.link || null }) : Promise.reject(new Error(t('投稿编号是大于 0 的整数，在 OpenReview 的投稿页上看')))) });
const checkPass = (r: ArrReg, items: CheckItem[]): ListAct => ({ title: t('投前检查通过：{0}', { 0: r.title }), submitLabel: t('检查通过'), fields: [], run: () => rpc('decide_arr_check', { id: r.id, pass: true, note: null }),
  hint: <>{t('投稿编号 {0}。申请人已经逐项核对：', { 0: r.steps.number ?? '—' })}{items.filter((x) => r.steps.check?.items.includes(x.code)).map((x) => t(x.label)).join(t('、'))}{r.steps.link && <a className="mt-1 block underline" href={r.steps.link} target="_blank" rel="noreferrer">{t('在 OpenReview 上看稿子')}</a>}</> });
const checkBack = (r: ArrReg): ListAct => ({ title: t('投前检查退回：{0}', { 0: r.title }), submitLabel: t('检查退回'), hint: t('申请人改好以后重新提交检查。'), fields: [{ name: 'note', label: t('要改什么（申请人看得到）'), type: 'area' }], run: (v) => rpc('decide_arr_check', { id: r.id, pass: false, note: v.note }) });
function CheckForm({ r, items, onClose, onDone }: { r: ArrReg; items: CheckItem[]; onClose: () => void; onDone: () => void }) {
  const need = items.filter((x) => r.resub || !x.resub_only).sort((a, b) => Number(a.resub_only) - Number(b.resub_only));
  const [on, setOn] = useState<string[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const left = need.length - on.length;
  const save = async () => { setBusy(true); setError(''); try { await rpc('submit_arr_check', { id: r.id, items: on }); onDone(); onClose(); } catch (e) { setError((e as Error).message); setBusy(false); } };
  return <FormSheet open wide detent="full" onClose={() => { if (!busy) onClose(); }} form="arr-check" busy={busy} doneDisabled={left > 0} doneLabel={t('提交检查')} title={t('投前检查：{0}', { 0: r.title })}
    description={<>{t('查会不会被直接拒稿。逐项核对，做到了再打勾，全部勾完才能提交。')}{left > 0 && <span className="block tabular-nums">{t('还有 {0} 项', { 0: left })}</span>}</>}>
    <form id="arr-check" className="space-y-3 pt-1" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {r.steps.state === 'check_fix' && <Note title={t('上次退回的原因')}>{r.steps.check?.note}</Note>}
      <Group>{need.map((x) => <div key={x.code} className="flex items-start gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0">
        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3"><Checkbox className="mt-1" checked={on.includes(x.code)} onCheckedChange={(c) => setOn((o) => (c === true ? [...o, x.code] : o.filter((k) => k !== x.code)))} />
          <span className="min-w-0"><span className="block text-body">{t(x.label)}</span><span className="block text-small text-muted-foreground">{t(x.explain)}</span></span></label>
        <a className="mt-0.5 shrink-0 text-small text-muted-foreground underline" href={x.source} target="_blank" rel="noreferrer" aria-label={t('{0}的官方规定', { 0: t(x.label) })}>{t('规定')}</a></div>)}</Group>
      {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
    </form>
  </FormSheet>;
}
// 申请页上的四步：一步一行，走到哪一步写哪一步的情况，没到的写「—」；编号退回前面的步骤也留着
function StepFacts({ r }: { r: ArrReg }) {
  const s = r.steps, k = s.check, at4 = s.step === 4;
  if (s.step == null) return null;
  const now = (i: number, done: ReactNode) => (s.step! > i || s.state === 'done' ? done : s.step === i ? STATE[s.state] : '—');
  const when = (who: string | null, on: string | null) => [who, on && day(on)].filter(Boolean).join(' · ');
  return <Facts rows={[[`1 ${STEP[0]}`, now(1, <>{ST.approved}<span className="ml-2 text-small text-muted-foreground">{when(r.decided_by_name, r.decided_at)}</span></>)], [`2 ${STEP[1]}`, now(2, r.sponsor_name)],
    [`3 ${t('取号')}`, s.number == null ? now(3, '—') : <>{s.link ? <a className="underline" href={s.link} target="_blank" rel="noreferrer">{s.number}</a> : s.number}{s.step < 3 && <span className="ml-2 text-small text-muted-foreground">{t('编号留着，前面办好以后接着用')}</span>}</>],
    [`4 ${STEP[3]}`, <>{at4 ? STATE[s.state] : '—'}{at4 && k && s.state !== 'changed' && <span className="ml-2 text-small text-muted-foreground">{k.decided_at ? when(k.decided_by, k.decided_at) : t('{0} 提交', { 0: when(k.submitted_by, k.submitted_at) })}</span>}{at4 && k?.note && s.state !== 'changed' && <span className="block">{k.note}</span>}<span className="block text-small text-muted-foreground">{t('查会不会被直接拒稿')}</span></>]]} />;
}

type Base = { regs: ArrReg[]; caps: ArrCap[]; cycles: ArrCycle[] };

// ---------- 成果 › 投稿池（看全部的人）或 ARR 申请（其余的人） ----------
export function ArrCycleView({ me }: { me: Me }) {
  const { data, error, reload } = useViews<Base & { people: Person[]; sponsors: ArrSponsor[]; claims: ArrClaim[]; items: CheckItem[] }>({ items: ['arr_check_item'], regs: ['arr_registration'], caps: ['arr_cap'], cycles: ['arr_cycle'], people: ['person_pick'], sponsors: ['arr_sponsor'], claims: ['arr_claim'] });
  const [add, setAdd] = useState(false), [act, setAct] = useState<ListAct | null>(null);
  const cur = data?.cycles.find((c) => c.current), director = me.role === 'director', outside = !!cur?.can_outside && !!cur.month && (!cur.closed || director);
  useToolbar({ status: cur ? cur.name : undefined, primary: outside ? <Primary onClick={() => setAdd(true)}>{t('登记中心以外的投稿')}</Primary> : undefined }, [cur?.name, outside]);
  if (!data) return <Loading error={error} />;
  if (!cur) return <Blank>{t('还没有开启 ARR 轮次。')}</Blank>;
  return <div>
    <p className="mb-3 px-1 text-sub text-muted-foreground">{rule(cur)}{arrDue(cur)}{cur.closes_on && t('，申请到 {0} 为止', { 0: day(cur.closes_on) })}{cur.closed && t('，已截止')}</p>
    {cur.can_pool ? <Pool data={data} cur={cur} director={director} act={setAct} /> : <Mine data={data} cur={cur} me={me} />}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    {add && <ArrForm cur={cur} people={data.people} onClose={() => setAdd(false)} onDone={(id) => { reload(); go(at(id)); }} />}
  </div>;
}

// 投稿池：上面一行名额，下面一张表；决定和分配都在行里办，不用一篇一篇点进去
function Pool({ data, cur, director, act }: { data: Base & { sponsors: ArrSponsor[]; items: CheckItem[] }; cur: ArrCycle; director: boolean; act: (a: ListAct) => void }) {
  const all = data.regs.filter((r) => r.current), [seg, setSeg] = useEntry<string>('arr-step', 'all');
  // 按走到第几步筛：办完的单列
  const segOf = (r: ArrReg) => (r.steps.state === 'done' ? 'done' : String(r.steps.step ?? 'x')), count = (k: string) => all.filter((r) => segOf(r) === k).length;
  const segs: [string, string][] = [['all', t('全部 {0}', { 0: all.length })], ...STEP.map((x, i): [string, string] => [String(i + 1), `${i + 1} ${x} ${count(String(i + 1))}`]), ['done', t('已办完 {0}', { 0: count('done') })]];
  const rows = seg === 'all' ? all : all.filter((r) => segOf(r) === seg);
  const part = (key: string, title: string, sts: ArrReg['status'][]) => ({ key, title, rows: rows.filter((r) => sts.includes(r.status)) });
  const groups = [part('p', t('待决定'), ['pending']), part('a', t('已通过'), ['approved']), part('r', t('已退回，待修改'), ['returned']), part('x', t('换会和撤回'), ['moved', 'withdrawn', 'expired'])].filter((g) => g.rows.length).map((g) => ({ ...g, note: t('{0} 篇', { 0: g.rows.length }) }));
  // 要盯的作者名额紧，页首已经写了，不在每一行重复；已经通过的也不再提醒名额紧
  const watched = data.caps.filter((c) => c.active).map((c) => c.name), hard = (r: ArrReg) => r.issues.some((x) => x.block);
  const warn = (r: ArrReg) => r.issues.filter((x) => !(x.code === 'cap_tight' && watched.includes(x.who ?? '')) && !(r.status !== 'pending' && x.code.endsWith('_tight'))).map(issueText).join(t('；'));
  const other = (r: ArrReg) => [{ label: t('建议换会'), onClick: () => act(arrMoveAct(r.id, r.title)) }, { label: t('退回'), onClick: () => act(backAct(r)) }];
  const decide = (r: ArrReg) => (r.can_decide ? <span className="flex items-center gap-1.5">{r.status === 'pending' ? !hard(r) && <Button type="button" onClick={() => act(passAct(r))}>{t('通过')}</Button> : null}<MenuButton label={r.status === 'pending' ? t('不通过') : t('改决定')} acts={other(r)} /></span>
    : <>{r.status === 'moved' ? t('建议改投 {0}', { 0: r.suggest_venue ?? '' }) : ST[r.status]}{r.decide_note && <span className="block text-small whitespace-normal">{r.decide_note}</span>}</>);
  const refused = (r: ArrReg) => r.declined?.map((x, i) => <span key={i} className="mt-1 block text-small whitespace-normal">{t('{0} 不能担保：{1}', { 0: x.name, 1: x.note ?? '' })}</span>);
  const sponsor = (r: ArrReg) => (r.sponsor_name ? <span className="flex max-w-44 flex-wrap items-center gap-1.5 whitespace-normal">{r.sponsor_name}{director && r.current && <MenuButton label={t('更换')} acts={[{ label: t('撤回分配'), sub: t('撤回后再分配别人'), onClick: () => act(dropAct(r)) }]} />}</span>
    : r.status !== 'approved' ? '—' : <>{r.can_assign ? <Btn onClick={() => act(assignAct(r, data.sponsors, cur))}>{r.declined ? t('另派担保人') : t('分配担保人')}</Btn> : t('还没有')}{refused(r)}</>);
  return <>
    {!data.caps.some((c) => c.active) && <Note className="mb-3" title={t('还没有设置要盯名额的作者。')}>{director && <a className="underline" href="#/admin/people">{t('去设置')}</a>}</Note>}
    <CapStats caps={data.caps} cur={cur} />
    {all.length > 0 && <div className="mb-3 max-w-full overflow-x-auto"><Segmented label={t('按进度筛选')} value={seg} onChange={setSeg} options={segs} /></div>}
    {all.length > 0 && rows.length === 0 ? <Blank>{t('现在没有停在这一步的。')}</Blank> : rows.length === 0 ? <Blank>{t('这一轮还没有申请。研究单元的投稿，由负责人在研究单元页「投稿和成果」里申请。')}</Blank>
      : <div className="overflow-x-auto p-px"><div className={lang === 'en' ? 'md:min-w-[78rem]' : 'md:min-w-[60rem]'}>{/* 列多，窄窗口里横着滚，不把最后一列切掉 */}<DataTable label={t('投稿池')} rows={rows} groups={groups} id={(r) => r.id} href={(r) => `#${at(r.id)}`} initial={['score', 'desc']} cols={[
        { key: 'title', label: t('稿件'), main: true, cell: (r) => <>{r.title}<span className="block text-small text-muted-foreground">{[where(r), r.authors[0]?.name, !r.tracked_names ? t('不占名额') : watched.length > 1 && t('占 {0} 的名额', { 0: r.tracked_names })].filter(Boolean).join(' · ')}</span></>, sort: (r) => r.title },
        { key: 'resub', label: t('重投'), cell: (r) => (r.resub ? ym(r.prev_cycle) : t('不是')), sort: (r) => (r.resub ? r.prev_cycle : '') },
        { key: 'score', label: t('上轮主审分'), right: true, cell: scoreOf, sort: (r) => (r.prev_score == null ? null : Number(r.prev_score)) },
        { key: 'mean', label: t('审稿人均分'), right: true, cell: (r) => (r.resub ? num(r.prev_mean) : '—'), sort: (r) => (r.prev_mean == null ? null : Number(r.prev_mean)) },
        { key: 'warn', label: t('提醒'), wrap: true, cell: (r) => (hard(r) ? <><b className="font-medium text-foreground">{t('不能通过')}</b> {warn(r)}</> : warn(r) || '—') },
        { key: 'decide', label: t('决定'), cell: decide },
        { key: 'spon', label: t('担保人'), cell: sponsor, sort: (r) => r.sponsor_name },
        { key: 'step', label: t('进度'), wrap: true, cell: (r) => <><span className="block min-w-32">{stepLine(r)}</span>{r.steps.number != null && <span className="block text-small">{t('编号 {0}', { 0: r.steps.number })}</span>}
          {r.steps.can_judge && r.steps.state === 'checking' && <span className="mt-1 block"><MenuButton label={t('看检查')} acts={[{ label: t('检查通过'), onClick: () => act(checkPass(r, data.items)) }, { label: t('检查退回'), sub: t('写明要改什么'), onClick: () => act(checkBack(r)) }]} /></span>}</>, sort: (r) => (r.steps.state === 'done' ? 5 : r.steps.step) },
      ]} phone={(r) => ({ title: r.title, sub: stepSub(r, [where(r), resubText(r), hard(r) && t('不能通过'), r.sponsor_name]), value: r.resub ? scoreOf(r) : '' })} /></div></div>}
  </>;
}

// 别人看到的：自己的申请、分配给自己的担保；没有名额，也没有别人的
function Mine({ data, cur, me }: { data: Base & { claims: ArrClaim[] }; cur: ArrCycle; me: Me }) {
  const late = (a: ArrReg, b: ArrReg) => b.created_at.localeCompare(a.created_at), row = (r: ArrReg) => <NavRow key={r.id} title={r.title} sub={stepSub(r, [r.cycle, where(r), r.sponsor_name && t('担保人 {0}', { 0: r.sponsor_name })])} href={`#${at(r.id)}`} />;
  const out = cur.can_outside ? data.regs.filter((r) => !r.project_id).sort(late) : [], own = data.regs.filter((r) => !out.includes(r)).sort(late);
  const jobs = data.claims.filter((c) => c.sponsor_id === me.id && c.reg_id).sort((a, b) => b.asked_at.localeCompare(a.asked_at));
  return <>
    <SectionHead>{t('我的申请')}</SectionHead>
    {own.length ? <Group>{own.map(row)}</Group> : <Blank action={cur.closed ? undefined : <Btn href="#/research">{t('去研究单元')}</Btn>}>{cur.closed ? t('你没有投 ARR 的申请。本轮申请已经截止，确实要投的请找中心负责人。') : t('你还没有投 ARR 的申请。由研究单元负责人打开自己的研究单元，在「投稿和成果」里点「申请投 ARR」；提交后由中心决定，结果写在这里。')}</Blank>}
    {cur.can_outside && <><SectionHead>{t('中心以外的投稿')}</SectionHead>{out.length ? <Group>{out.map(row)}</Group> : <Blank>{t('还没有中心以外的投稿。')}</Blank>}</>}
    {jobs.length > 0 && <><SectionHead>{t('分配给我的担保')}</SectionHead><Group>{jobs.map((c) => <NavRow key={c.id} title={c.title ?? c.unit_name} sub={[c.cycle, c.track].filter(Boolean).join(' · ')} value={ARR_ST[c.status][1]} href={`#${at(c.reg_id!)}`} />)}</Group></>}
  </>;
}

// ---------- 一份申请 ----------
export function ArrOne({ me, id }: { me: Me; id: string }) {
  const { data, error, reload } = useViews<Base & { sponsors: ArrSponsor[]; claims: ArrClaim[]; prevs: Prev[]; people: Person[]; subs: Submission[]; items: CheckItem[] }>({ items: ['arr_check_item'], regs: ['arr_registration'], caps: ['arr_cap'], cycles: ['arr_cycle'], sponsors: ['arr_sponsor'], claims: ['arr_claim'], prevs: ['arr_prev'], people: ['person_pick'], subs: ['submission'] });
  const [act, setAct] = useState<ListAct | null>(null), [edit, setEdit] = useState(false), [check, setCheck] = useState(false), [page, setPage] = useState<PageInfo | null>(null);
  const mobile = useIsMobile(), r = data?.regs.find((x) => x.id === id), back = { label: data?.cycles.some((c) => c.can_pool) ? t('投稿池') : t('ARR 申请'), href: '#/outcome/arr' };
  useEffect(() => { window.scrollTo(0, 0); }, [id]);
  useToolbar({ title: mobile ? page?.title : undefined, back: mobile ? back : undefined, status: r ? r.cycle : undefined }, [mobile, page?.title, r?.cycle, back.label]);
  if (!data) return <Loading error={error} />;
  const mine = data.claims.filter((c) => c.reg_id === id && c.sponsor_id === me.id).sort((a, b) => b.asked_at.localeCompare(a.asked_at)), job = mine.find((c) => c.status === 'agreed') ?? mine[0];
  const host = <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />, cannot = job?.can_decline && <Btn onClick={() => setAct(declineAct(job))}>{t('不能担保')}</Btn>;
  // 分配到的担保人：只有题目、方向、时限和自己这一项
  if (!r && job) return <PageScope value={setPage}><div><PaneHead title={job.title ?? job.unit_name} sub={`${job.cycle} · ${t('分配给我的担保')}`} back={back} actions={cannot || undefined} /><Facts rows={claimFacts(job)} />{host}</div></PageScope>;
  if (!r) return <Empty>{t('这份申请不存在，或你没有权限查看。')}</Empty>;
  const cycle = data.cycles.find((c) => c.name === r.cycle), pool = !!data.cycles[0]?.can_pool, claim = data.claims.find((c) => c.id === r.claim_id), past = pool ? data.claims.filter((c) => c.reg_id === r.id && c.id !== r.claim_id).sort((a, b) => b.asked_at.localeCompare(a.asked_at)) : [];
  const subs = data.subs.filter((s) => s.project_id === r.project_id && s.relation === 'self'), hard = r.issues.some((x) => x.block);
  const drop: ListAct = { title: t('撤回申请：{0}', { 0: r.title }), submitLabel: t('撤回申请'), hint: t('撤回后这一轮就不投了；要投的话须重新申请、重新决定。'), fields: [], run: () => rpc('withdraw_arr_registration', { id: r.id }) };
  const link: ListAct = { title: t('挂投稿：{0}', { 0: r.title }), submitLabel: t('保存'), hint: t('登记这一轮的 ARR 投稿时会自动挂上；没有认出来的，在这里选。'),
    fields: [{ name: 's', label: t('投稿'), required: false, value: r.submission_id ?? '', options: subs.map((s): [string, string] => [s.id, `${s.title}（${s.venue} ${ym(s.cycle)}）`]) }], run: (v) => rpc('link_arr_registration', { id: r.id, submission: v.s || null }) };
  return <PageScope value={setPage}><div>
    <PaneHead title={r.title} sub={`${where(r)} · ${stepLine(r)}`} back={back} actions={r.can_decide || r.can_edit ? <>
      {r.can_decide && r.status === 'pending' && !hard && <Button type="button" onClick={() => setAct(passAct(r))}>{t('通过')}</Button>}
      {r.can_decide && <><Btn onClick={() => setAct(arrMoveAct(r.id, r.title))}>{t('建议换会')}</Btn><Btn onClick={() => setAct(backAct(r))}>{t('退回')}</Btn></>}
      {r.can_edit && <><Btn onClick={() => setEdit(true)}>{t('修改')}</Btn><Btn onClick={() => setAct(drop)}>{t('撤回申请')}</Btn></>}</> : undefined} />
    {r.status === 'moved' && <Note className="mb-4" title={t('建议改投 {0}', { 0: r.suggest_venue ?? '' })}>{r.decide_note}</Note>}
    {r.status === 'returned' && <Note className="mb-4" title={t('已退回，请改好后再送')}>{r.decide_note}</Note>}
    <Issues r={r} />
    {r.can_decide && <CapStats caps={data.caps} cur={cycle} />}
    {r.steps.step != null && <><SectionHead note={t('做完四步才算投好')} actions={<>{r.steps.can_number && <Btn onClick={() => setAct(numberAct(r))}>{r.steps.number == null ? t('填投稿编号') : t('改投稿编号')}</Btn>}
      {r.steps.can_check && <Btn onClick={() => setCheck(true)}>{t('做投前检查')}</Btn>}{r.steps.can_judge && r.steps.state === 'checking' && <Btn onClick={() => setAct(checkPass(r, data.items))}>{t('检查通过')}</Btn>}{r.steps.can_judge && <Btn onClick={() => setAct(checkBack(r))}>{t('检查退回')}</Btn>}</>}>{t('进度')}</SectionHead><StepFacts r={r} />
      <SectionHead>{t('申请内容')}</SectionHead></>}
    <Facts rows={[[t('轮次'), cycle ? `${r.cycle} · ${arrDue(cycle)}` : r.cycle], [t('研究单元'), r.project_id && <a className="hover:text-brand hover:underline" href={unitHref(r.project_id, 'outcome')}>{r.unit_name}</a>], [t('联系人'), r.contact], [t('方向'), r.track], [t('作者'), authorText(r)],
      [t('占名额'), pool && r.tracked_names], [t('重投'), resubText(r)], [t('上轮主审分'), r.resub && scoreOf(r)], [t('审稿人均分'), r.resub && (r.prev_mean != null ? num(r.prev_mean) : t('未出分'))],
      [t('审稿人'), r.resub && (r.keep_reviewers ? t('沿用原审稿人') : t('申请更换审稿人'))], ['AC', r.resub && (r.keep_ac ? t('沿用原 AC') : t('申请更换 AC'))],
      [t('申请'), `${r.created_by_name ?? '—'} · ${day(r.created_at)}`], [t('决定'), r.decided_at && `${r.decided_by_name ?? '—'} · ${day(r.decided_at)}`], [t('决定的说明'), r.status === 'approved' && r.decide_note], [t('投稿'), r.submission_title]]} />
    {r.can_link && subs.length > 0 && <div className="mt-2"><Btn onClick={() => setAct(link)}>{r.submission_id ? t('改挂投稿') : t('挂投稿')}</Btn></div>}
    <SectionHead note={pool ? t('一人一轮最多担保 2 篇') : t('由中心负责人分配')} actions={<>{r.can_assign && cycle && <Btn onClick={() => setAct(assignAct(r, data.sponsors, cycle))}>{t('分配担保人')}</Btn>}{claim?.can_withdraw && <Btn onClick={() => setAct(dropAct(r))}>{t('撤回分配')}</Btn>}{cannot}</>}>{t('担保人')}</SectionHead>
    {r.sponsor_name ? <Facts rows={[[t('担保人'), r.sponsor_name], [t('限定方向'), r.sponsor_tracks && t('{0}（稿件方向是 {1}，请核对）', { 0: r.sponsor_tracks, 1: r.track })], [t('填表时限'), cycle?.form_due && t('北京时间 {0} 前到 OpenReview 填好担保表', { 0: bjAt(cycle.form_due) })]]} />
      : <Blank>{r.status !== 'approved' ? t('通过以后由中心负责人分配担保人。') : pool ? t('还没有担保人。每篇投稿都要有一位合格的担保人，没有的要抽签决定审不审。') : t('已通过，担保人还没有分配，分配后写在这里。')}</Blank>}
    {past.length > 0 && <Group className="mt-2">{past.map((c) => <NavRow key={c.id} title={c.sponsor_name} sub={[day(c.asked_at), c.note].filter(Boolean).join(' · ')} value={ARR_ST[c.status][1]} />)}</Group>}
    {host}
    {check && <CheckForm r={r} items={data.items} onClose={() => setCheck(false)} onDone={reload} />}
    {edit && cycle && <ArrForm reg={r} unit={r.project_id ? { id: r.project_id, name: r.unit_name ?? '' } : undefined} cur={cycle} prev={data.prevs.find((p) => p.project_id === r.project_id)} people={data.people} onClose={() => setEdit(false)} onDone={reload} />}
  </div></PageScope>;
}

// ---------- 研究单元页「投稿和成果」里的一节：申请，以前各轮的申请和担保 ----------
export function ArrUnit({ me, unit, base, claims }: { me: Me; unit: Project; base: string; claims: ArrClaim[] }) {
  const { data } = useViews<{ regs: ArrReg[]; cycles: ArrCycle[]; prevs: Prev[]; people: Person[] }>({ regs: ['arr_registration'], cycles: ['arr_cycle'], prevs: ['arr_prev'], people: ['person_pick'] });
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const cur = data.cycles.find((c) => c.current), regs = data.regs.filter((r) => r.project_id === unit.id).sort((a, b) => b.created_at.localeCompare(a.created_at)), old = claims.filter((c) => !c.reg_id);
  const live = regs.some((r) => r.current && ['pending', 'approved', 'returned'].includes(r.status)), director = me.role === 'director', lead = unit.owner_id === me.id || director, mine = regs.length + old.length > 0;
  if (!mine && !(cur && lead)) return null;
  const button: ReactNode = cur?.month && !live && lead && (!cur.closed || director) ? <Btn onClick={() => setOpen(true)}>{t('申请投 ARR')}</Btn> : undefined;
  return <><SectionHead note={cur ? `${cur.name} · ${arrDue(cur)}` : undefined} actions={mine ? button : undefined}>{t('ARR 投稿申请')}</SectionHead>
    {mine ? <Group>{regs.map((r) => <NavRow key={r.id} title={r.title} sub={stepSub(r, [r.cycle, r.sponsor_name && t('担保人 {0}', { 0: r.sponsor_name })])} href={`#${at(r.id)}`} />)}
      {old.map((c) => <NavRow key={c.id} title={t('{0} 担保', { 0: c.sponsor_name })} sub={c.cycle} value={ARR_ST[c.status][1]} href={`${base}/c-${c.id}`} />)}</Group>
      : <Blank action={button}>{cur?.closed ? t('本轮申请已经截止，确实要投的请找中心负责人。') : `${t('投 ARR 先申请，由中心决定投不投；通过后中心分配担保人。')}${rule(cur)}`}</Blank>}
    {open && cur && <ArrForm unit={unit} cur={cur} prev={data.prevs.find((p) => p.project_id === unit.id)} people={data.people} onClose={() => setOpen(false)} onDone={(id) => go(at(id))} />}
  </>;
}

// 「决定」页的一件：名额、提醒和分数，和投稿池读的是同一份
export function ArrDecideFacts({ id }: { id: string }) {
  const { data } = useViews<Base>({ regs: ['arr_registration'], caps: ['arr_cap'], cycles: ['arr_cycle'] });
  const r = data?.regs.find((x) => x.id === id);
  if (!data || !r) return null;
  return <div className="mt-4"><Issues r={r} />{r.current && <CapStats caps={data.caps} cur={data.cycles.find((c) => c.current)} />}
    <Facts rows={[[t('重投'), resubText(r)], [t('上轮主审分'), r.resub && scoreOf(r)], [t('审稿人均分'), r.resub && r.prev_mean != null && num(r.prev_mean)], [t('占名额'), data.caps.length > 0 && r.tracked_names]]} /></div>;
}
