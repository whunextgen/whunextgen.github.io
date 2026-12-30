// 投稿申请和投稿池（0770、0789）。一个会的一轮是一个投稿池，几个池子可以同时开着；研究单元只申请，只看得到自己的；中心负责人决定，审稿的人，ARR 是通过以后由中心分配的担保人，ICML 是申请人自己从作者里填的互审人。
// 四步（0771）：允许投稿、定审稿的人、OpenReview 取号、投前检查，有的会不全用（steps.flow）。走到第几步由数据库算，申请人、投稿池、申请页显示的是同一句（stepLine）。
// 地址：/outcome/arr 开着的和以前的投稿池，看不到全部的人先列自己的申请和分配给自己的；/outcome/arr/p/<编号> 一个投稿池；/outcome/arr/<编号> 一份申请。
// 谁看得到、能不能办都由数据库判断（arr_registration、can_*），问题也由数据库算（issues，说到别人稿子的只给看全部的人）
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
import { ARR_ST, type ArrClaim, type ArrCycle, type ArrSponsor, type PoolItem, type ReviewerMode } from '../../arr';
import { PoolForm, type PoolCap } from './PoolForm';
import { ConfirmDialog, Empty, FieldInput, FormSheet, Loading, Segmented, type Field } from '../kit';
import { ActHost, NavRow, Primary, type ListAct } from '../list';
import { DataTable, type Col } from '../table';
import { useEntry } from '../entry';
import { Group, GroupRow, Note } from '../group';
import { Blank, Btn, Facts, MenuButton, PageScope, PaneHead, SectionHead, Stats, type PageInfo } from '../split';

interface Author { person_id: string | null; name: string; joint: boolean; eligible?: boolean | null }
interface Issue { code: string; block: boolean; what?: string[]; who?: string; n?: number; cap?: number; prev?: string; score?: number | null }
export interface ArrReg { id: string; cycle: string; current: boolean; project_id: string | null; unit_code: string | null; unit_name: string | null; contact: string | null; title: string; track: string | null; authors: Author[]; tracked_names: string | null;
  resub: boolean | null; prev_id: string | null; prev_cycle: string | null; prev_score: string | null; prev_none: boolean; prev_mean: string | null; keep_reviewers: boolean | null; keep_ac: boolean | null; issues: Issue[];
  status: 'pending' | 'approved' | 'returned' | 'moved' | 'withdrawn' | 'expired'; suggest_venue: string | null; decide_note: string | null; decided_by_name: string | null; decided_at: string | null;
  submission_id: string | null; submission_title: string | null; created_by_name: string | null; created_at: string; can_edit: boolean; can_decide: boolean; can_assign: boolean; can_link: boolean;
  claim_id: string | null; sponsor_id: string | null; sponsor_name: string | null; sponsor_tracks: string | null;
  declined: { name: string; note: string | null }[] | null; earlier: { user_id: string; name: string } | null; steps: Steps;
  pool_title: string; venue: string; live: boolean; from_id: string | null; from_title: string | null; moved_to: string | null; moved_title: string | null; transfer_pool: string | null; reviewer_mode: ReviewerMode; reviewers: { person_id?: string; user_id?: string; name: string; left?: number }[] | null;
  reviewer: { person_id?: string; name: string; n?: number; cap: number } | null; can_reviewer: boolean }
type StepState = 'decide' | 'fix' | 'sponsor' | 'number' | 'todo' | 'changed' | 'checking' | 'check_fix' | 'done' | 'closed';
interface Steps { step: number | null; state: StepState; flow: number[]; number: number | null; link: string | null; can_number: boolean; can_check: boolean; can_judge: boolean;
  check: { status: 'pending' | 'passed' | 'returned'; items: string[]; submitted_by: string | null; submitted_at: string; decided_by: string | null; decided_at: string | null; note: string | null } | null }
interface Prev { project_id: string; submission_id: string; title: string; cycle: string; status: string; ac_overall: string | null; mean_overall: string | null; keep_reviewers: boolean | null; keep_ac: boolean | null }
interface Person { id: string; name: string; rank_label: string }

const ST: Record<ArrReg['status'], string> = { pending: t('待决定'), approved: t('已通过'), returned: t('已退回，待修改'), moved: t('已换会'), withdrawn: t('已撤回'), expired: t('已结束') };
// 走到第几步：谁看都是这一句。没有的步骤不数
const isAuthor = (m: ReviewerMode) => m === 'author', revName = (m: ReviewerMode) => (isAuthor(m) ? t('互审人') : t('担保人'));
const stepName = (n: number, m: ReviewerMode) => [t('允许投稿'), isAuthor(m) ? t('填互审人') : t('定担保人'), t('OpenReview 取号'), t('投前检查')][n - 1];
const STATE: Record<StepState, string> = { decide: t('等中心决定'), fix: t('已退回，待修改'), sponsor: t('等中心分配'), number: t('等申请人填编号'), todo: t('等申请人提交'), changed: t('稿件信息改过，要重新提交'), checking: t('等中心负责人看'), check_fix: t('已退回，改好再提交'), done: t('已通过'), closed: '' };
// 从别的池子转来、还有几项没填的，等的是申请人
const stateOf = (r: ArrReg) => (r.steps.state === 'decide' && r.issues.some((x) => x.code === 'missing') ? t('等申请人补齐') : r.steps.state === 'sponsor' && isAuthor(r.reviewer_mode) ? t('等申请人填') : STATE[r.steps.state]);
// 互审人是谁；看得到整个池子的人还看得到他一共填了几篇
const reviewerText = (r: ArrReg) => (!r.reviewer ? null : r.reviewer.n == null ? r.reviewer.name : t('{0} · 共 {1} 篇，最多 {2} 篇', { 0: r.reviewer.name, 1: r.reviewer.n, 2: r.reviewer.cap }));
const needReviewer = (r: ArrReg) => isAuthor(r.reviewer_mode) && !r.issues.some((x) => x.code === 'none_elig') && r.authors.some((a) => a.eligible);
const stepLine = (r: ArrReg) => { const s = r.steps; return s.step == null ? (r.moved_title ? t('已转到 {0}', { 0: r.moved_title }) : ST[r.status]) : s.state === 'done' ? (s.flow.length === 4 ? t('四步都已办完') : t('{0} 步都已办完', { 0: s.flow.length })) : t('第 {0} 步 {1}：{2}', { 0: s.flow.indexOf(s.step) + 1, 1: stepName(s.step, r.reviewer_mode), 2: stateOf(r) }); };
const stepSub = (r: ArrReg, rest: (string | null | false | undefined)[]) => <><span className="block text-foreground/80">{stepLine(r)}</span>{rest.filter(Boolean).join(' · ')}</>;
const num = (v: string | number | null | undefined) => (v == null ? '—' : String(Number(v)));
const ym = (v: string | null | undefined) => (v ?? '').slice(0, 7);
const at = (id: string) => `/outcome/arr/${id}`, poolAt = (name: string) => `/outcome/arr/p/${encodeURIComponent(name)}`;
const rule = (c: ArrCycle) => t('不论挂谁的名字，投 {0} 都要先在这里申请，没申请的不能投。', { 0: c.venue });
const aoe = (v: string) => { const d = new Date(new Date(v).getTime() - 12 * 3600e3).toISOString(); return `${d.slice(5, 10)} ${d.slice(11, 16)}`; };
const due = (v: string, tz: ArrCycle['tz'], what: string) => (tz === 'AoE' ? t('AoE {0} {1}（北京时间 {2}）', { 0: aoe(v), 1: what, 2: bjAt(v) }) : t('北京时间 {0} {1}', { 0: bjAt(v), 1: what }));
const arrDue = (c: ArrCycle) => (c.deadline ? due(c.deadline, c.tz, t('截稿')) : t('截稿时间未填'));
const poolDates = (c: ArrCycle) => <>{c.abstract_at && <>{due(c.abstract_at, c.tz, t('摘要截止'))}{t('，')}</>}{arrDue(c)}{c.closes_on && t('，申请到 {0} 为止', { 0: day(c.closes_on) })}{c.closed && t('，已截止')}</>;
// 列表里一行写得下的：只写北京时间
const shortDates = (c: ArrCycle) => (!c.deadline ? t('截稿时间未填') : [c.abstract_at && t('摘要 {0}', { 0: bjAt(c.abstract_at) }), t('截稿 {0}', { 0: bjAt(c.deadline) }), c.closed ? t('申请已截止') : c.closes_on && t('申请到 {0}', { 0: day(c.closes_on).slice(5) })].filter(Boolean).join(' · '));
// 能转进去的池子：还能办、没截稿
const opened = (c: ArrCycle) => c.live && !!c.deadline && new Date(c.deadline).getTime() > Date.now();
const MISS: Record<string, string> = { track: t('方向'), resub: t('是不是重投'), eligible: t('作者有没有审稿资格') };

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
    case 'missing': return t('还没填完：{0}', { 0: (x.what ?? []).map((k) => MISS[k] ?? k).join(t('、')) });
    case 'clash': return t('{0}的审稿资格，和已通过的另一篇里填的不一样', { 0: x.who ?? '' });
    case 'inelig': return t('{0}没有审稿资格，已通过 {1} 篇，达到上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'inelig_tight': return t('{0}没有审稿资格，已通过和待决定的共 {1} 篇，超过上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'none_elig': return x.cap ? t('作者都没有审稿资格：不用填互审人，但每位作者最多有 {0} 篇这样的稿子', { 0: x.cap }) : t('作者都没有审稿资格，不用填互审人');
    case 'none': return t('{0}已有 {1} 篇作者都没有审稿资格的稿子，达到上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'none_tight': return t('{0}有 {1} 篇作者都没有审稿资格的稿子，超过上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'serve': return t('{0}署名到 {1} 篇，须担任审稿人', { 0: x.who ?? '', 1: x.n ?? 0 });
    default: return x.code;
  }
};
const scoreOf = (r: ArrReg) => (!r.resub ? '—' : r.prev_score != null ? num(r.prev_score) : t('还没出'));
const resubText = (r: ArrReg) => (r.resub == null ? t('还没填') : r.resub ? t('重投，上一轮 {0}', { 0: ym(r.prev_cycle) }) : t('不是重投'));
const authorText = (r: ArrReg) => r.authors.map((a) => (a.joint ? t('{0}（共同一作）', { 0: a.name }) : a.eligible ? t('{0}（有审稿资格）', { 0: a.name }) : a.name)).join(t('、'));
const where = (r: ArrReg) => (r.project_id ? r.unit_name ?? '' : t('中心以外'));

// 不能通过的和要核对的：申请人看到自己稿子的问题，看全部的人还看到名额
function Issues({ r }: { r: ArrReg }) {
  const hard = r.issues.filter((x) => x.block), soft = r.issues.filter((x) => !x.block && (r.status === 'pending' || !x.code.endsWith('_tight')));
  if (!hard.length && !soft.length) return null;
  const list = (xs: Issue[]) => <ul className="list-disc space-y-0.5 pl-4">{xs.map((x, i) => <li key={i}>{issueText(x)}</li>)}</ul>;
  return <div className="mb-4 space-y-2">{hard.length > 0 && <Note title={t('现在不能通过')}>{list(hard)}</Note>}{soft.length > 0 && <Note title={t('请核对')}>{list(soft)}</Note>}</div>;
}

// 名额：先看这个。每位要盯的作者三个数
function CapStats({ caps: on, cur }: { caps: PoolCap[]; cur?: ArrCycle }) {
  // 只有一位时三个大数；几位时一人一行，不把申请挤到下面去
  if (on.length > 1) return <div className="mb-3"><Facts rows={on.map((c): [string, ReactNode] => [c.name, <>{t('已通过 {0} / {1} 篇，待决定 {2} 篇，还能通过 {3} 篇', { 0: c.approved, 1: c.cap, 2: c.pending, 3: c.remaining })}{c.pending > c.remaining && <span className="block text-small text-muted-foreground">{t('比剩下的名额多 {0} 篇，要排先后', { 0: c.pending - c.remaining })}</span>}</>])} /></div>;
  return <>{on.map((c) => <div key={c.id} className="mb-3"><Stats items={[
    { label: t('{0} 已通过', { 0: c.name }), value: t('{0} / {1} 篇', { 0: c.approved, 1: c.cap }), sub: cur?.title },
    { label: t('待决定'), value: t('{0} 篇', { 0: c.pending }), sub: c.pending > c.remaining ? t('比剩下的名额多 {0} 篇，要排先后', { 0: c.pending - c.remaining }) : undefined },
    { label: t('还能通过'), value: t('{0} 篇', { 0: c.remaining }) }]} /></div>)}</>;
}

// ---------- 申请表 ----------
function Authors({ value, set, people, joint, eligible }: { value: Author[]; set: (v: Author[]) => void; people: Person[]; joint: boolean; eligible: boolean }) {
  const flag = (i: number, k: 'joint' | 'eligible', label: string) => <label className="flex items-center gap-1.5 text-small"><Checkbox checked={!!value[i][k]} onCheckedChange={(c) => set(value.map((x, j) => (j === i ? { ...x, [k]: c === true } : x)))} />{label}</label>;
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
      {joint && flag(i, 'joint', t('共同一作'))}{eligible && flag(i, 'eligible', t('有审稿资格'))}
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

// 互审人：作者里标了有审稿资格的才能选；都没有资格的写明这种稿子的限制。报错写在这一项下面
const whoKey = (a: { person_id?: string | null; name: string }) => a.person_id ?? `n:${a.name}`;
function Reviewer({ authors, value, set, error, rules }: { authors: Author[]; value: string; set: (v: string) => void; error: string; rules: ArrCycle['rules'] }) {
  const can = authors.filter((a) => a.eligible);
  if (!can.length) return authors.length ? <p className="text-small text-muted-foreground">{rules.none_cap ? t('作者都没有审稿资格的，不用填互审人，但每位作者最多有 {0} 篇这样的稿子。', { 0: rules.none_cap }) : t('作者都没有审稿资格的，不用填互审人。')}</p> : null;
  return <div className="grid gap-1.5"><FieldInput f={{ name: 'reviewer', label: t('互审人'), required: false, options: can.map((a): [string, string] => [whoKey(a), a.name]) }} value={value} set={set} />
    <p className="text-small text-muted-foreground">{t('从有审稿资格的作者里选，请先和本人说好。一个人最多 {0} 篇。可以先不填，登记投稿编号以前都能填、能换。', { 0: rules.reviewer_cap })}</p>
    {error && <p className="text-small text-destructive" role="alert">{error}</p>}</div>;
}

export function ArrForm({ unit, reg, cur, prev, people, onClose, onDone }: { unit?: { id: string; name: string }; reg?: ArrReg; cur: ArrCycle; prev?: Prev; people: Person[]; onClose: () => void; onDone: (id: string) => void }) {
  const ask = cur.rules.resub === 'arr', tracks = cur.rules.tracks;   // ARR 才问重投
  const names = cur.watch ?? '', yes = (v: boolean | null | undefined) => (v == null ? '' : String(v));
  const [v, setV] = useState<Record<string, string>>(() => ({
    contact: reg?.contact ?? '', title: reg?.title ?? prev?.title ?? '', track: reg?.track ?? '', tracked: reg ? String(!!reg.tracked_names) : '', resub: !ask ? 'false' : reg ? yes(reg.resub) : prev ? 'true' : '',
    cycle: reg && !reg.prev_id ? ym(reg.prev_cycle) : '', score: reg?.prev_none ? 'none' : reg?.prev_score != null ? num(reg.prev_score) : '', mean: reg?.prev_mean != null && !reg.prev_id ? num(reg.prev_mean) : '', kr: yes(reg?.keep_reviewers), ka: yes(reg?.keep_ac) }));
  const [authors, setAuthors] = useState<Author[]>(reg?.authors ?? []);
  // 编号登记以后互审人不能换，表里只写是谁
  const pick = isAuthor(cur.rules.reviewer), locked = !!reg?.reviewer && reg.steps.number != null, [who, setWho] = useState(reg?.reviewer ? whoKey(reg.reviewer) : ''), chosen = authors.find((a) => a.eligible && whoKey(a) === who);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [dirty, setDirty] = useState(false), [leaving, setLeaving] = useState(false);
  const set = (k: string) => (x: string) => { setDirty(true); setV((o) => ({ ...o, [k]: x })); };
  const input = (f: Field) => <FieldInput key={f.name} f={f} value={v[f.name] ?? ''} set={set(f.name)} />;
  const resub = v.resub === 'true', needScore = resub && prev?.ac_overall == null;
  const score = prev?.ac_overall != null ? Number(prev.ac_overall) : v.score && v.score !== 'none' ? Number(v.score) : null, from = prev ? ym(prev.cycle) : v.cycle;
  // 填的时候就说清楚；最后以数据库算的为准
  const stop = !resub || score == null ? '' : score <= 1 ? issueText({ code: 'score1', block: true }) : score <= 1.5 && !!from && !!cur.before && from >= ym(cur.before) ? issueText({ code: 'score15', block: true, prev: from }) : '';
  const onReviewer = pick && !locked && !!chosen && /互审/.test(error);
  const save = async () => {
    const miss = !authors.length ? t('请按署名顺序填写作者') : names && !v.tracked ? t('请注明作者里有没有{0}', { 0: names }) : !v.resub ? t('请注明是不是重投') : needScore && !v.score ? t('请填写上一轮的主审分，或选「结果还没出」') : resub && (!v.kr || !v.ka) ? t('请注明审稿人和 AC 是沿用还是更换') : '';
    if (miss) { setError(miss); return; }
    setBusy(true); setError('');
    try {
      const id = await rpc('register_arr', { id: reg?.id ?? null, project: unit?.id ?? null, contact: v.contact || null, title: v.title, track: v.track, authors: authors.map((a) => ({ person_id: a.person_id, name: a.name, joint: cur.rules.first_cap != null && a.joint, ...(cur.ask_eligible ? { eligible: !!a.eligible } : {}), ...(pick && !locked ? { reviewer: a === chosen } : {}) })),
        tracked: names ? v.tracked === 'true' : null, resub, prev_cycle: v.cycle || null, prev_score: needScore && v.score !== 'none' ? v.score : null, prev_none: needScore && v.score === 'none', prev_mean: resub && v.mean ? v.mean : null, keep_reviewers: resub ? v.kr === 'true' : null, keep_ac: resub ? v.ka === 'true' : null, pool: cur.name });
      onDone(String(id)); onClose();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return <>
    <FormSheet open wide detent="full" onClose={() => { if (busy) return; if (dirty) setLeaving(true); else onClose(); }} form="arr-form" busy={busy} doneLabel={reg ? t('保存') : unit ? t('提交申请') : t('登记')}
      title={unit ? t('申请投 {0}：{1}', { 0: cur.venue, 1: unit.name }) : t('登记中心以外的投稿')} description={<>{cur.title} · {poolDates(cur)}{reg?.status === 'approved' && <span className="block">{ask ? t('已经通过。只改题目、沿用与否，通过仍然有效；改作者、方向、重投和分数，要重新决定，担保也退出来。') : pick ? t('已经通过。只改题目和互审人，通过仍然有效；改作者、资格或方向，要重新决定。') : t('已经通过。只改题目，通过仍然有效；改作者、资格或方向，要重新决定。')}</span>}</>}>
      <form id="arr-form" className="pt-1" onSubmit={(e) => { e.preventDefault(); void save(); }}><FieldGroup className="gap-4">
        {!unit && input({ name: 'contact', label: t('联系人（姓名和联系方式）') })}
        {input({ name: 'title', label: t('稿件题目') })}
        {input({ name: 'track', label: t('方向（Track）'), options: tracks.length ? [...(v.track && !tracks.includes(v.track) ? [v.track] : []), ...tracks].map((x) => [x, x]) : undefined })}
        {cur.ask_eligible && cur.rules.note && <Note title={t('审稿资格由你照会议的规则填，中心负责人通过时确认')}><span className="whitespace-pre-line">{t(cur.rules.note)}</span></Note>}
        <Authors value={authors} set={(a) => { setDirty(true); setAuthors(a); }} people={people} joint={cur.rules.first_cap != null} eligible={cur.ask_eligible} />
        {pick && (locked ? <Facts rows={[[t('互审人'), <>{reg.reviewer!.name}<span className="block text-small text-muted-foreground">{t('投稿编号已经登记，不能再换。')}</span></>]]} />
          : <Reviewer authors={authors} value={chosen ? who : ''} set={(x) => { setDirty(true); setError(''); setWho(x); }} error={onReviewer ? error : ''} rules={cur.rules} />)}
        {names && input({ name: 'tracked', label: t('作者里有没有{0}', { 0: names }), type: 'radio', options: [['true', t('有')], ['false', t('没有')]] })}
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
      </FieldGroup>{error && !onReviewer && <Alert variant="destructive" className="mt-4" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}</form>
    </FormSheet>
    <ConfirmDialog open={leaving} title={t('放弃填写的内容？')} body={t('还没有提交，关掉后这次填写的内容不保留。')} action={t('放弃填写')} onConfirm={() => { setLeaving(false); onClose(); }} onClose={() => setLeaving(false)} />
  </>;
}

// ---------- 决定：通过、建议换会、退回。投稿池、申请页和「决定」页共用 ----------
// 去哪里：开着的投稿池选一个，申请连着转过去；没有这个会的，写会名，只留建议
function MoveTo({ id, value, set }: { id: string; value: string; set: (v: string) => void }) {
  const { data } = useViews<{ cycles: ArrCycle[]; regs: ArrReg[] }>({ cycles: ['arr_cycle'], regs: ['arr_registration'] });
  const own = data?.regs.find((r) => r.id === id)?.cycle, pools = (data?.cycles ?? []).filter((c) => opened(c) && c.name !== own), other = !pools.length || value.startsWith('v:');
  return <>{pools.length > 0 && <FieldInput f={{ name: 'to', label: t('转到哪个投稿池'), options: [...pools.map((c): [string, string] => [`p:${c.name}`, c.title]), ['v:', t('别的会，只写建议')]] }} value={other ? 'v:' : value} set={set} />}
    {other && <FieldInput f={{ name: 'venue', label: t('建议投哪个会') }} value={value.slice(2)} set={(x) => set(`v:${x}`)} />}</>;
}
export const arrMoveAct = (id: string, title: string): ListAct => ({ title: t('换会：{0}', { 0: title }), submitLabel: t('换会'), hint: t('退出这一轮的名额。转到开着的投稿池，题目、作者和研究单元一起带过去，成为一份待决定的新申请；那边另问的几项由申请人补齐。申请人看得到理由。'),
  fields: [{ name: 'to', label: '', render: (value, set) => <MoveTo id={id} value={value} set={set} /> }, { name: 'note', label: t('理由'), type: 'area' }],
  run: (v) => { const pool = v.to.startsWith('p:') ? v.to.slice(2) : null, venue = v.to.startsWith('v:') ? v.to.slice(2).trim() : ''; if (!pool && !venue) return Promise.reject(new Error(t('请写明转到哪个会'))); return rpc('decide_arr', { id, verdict: 'move', venue: venue || null, note: v.note, pool }); } });
const transferAct = (r: ArrReg, pool: string, title: string): ListAct => ({ title: t('转到 {0}：{1}', { 0: title, 1: r.title }), submitLabel: t('转过去'), hint: t('题目、作者、联系人和研究单元带过去，成为一份待决定的新申请，方向和作者的审稿资格一类由申请人补齐。原来的申请留着。'), fields: [], run: () => rpc('transfer_arr', { id: r.id, pool }) });
const passAct = (r: ArrReg): ListAct => ({ title: t('通过：{0}', { 0: r.title }), submitLabel: t('通过'), hint: <>{t('通过即占用作者这一轮的名额。')}{r.authors.some((a) => a.eligible != null) && <span className="block">{t('同时确认审稿资格：{0}', { 0: r.authors.map((a) => t(a.eligible ? '{0} 有' : '{0} 没有', { 0: a.name })).join(t('、')) })}</span>}{needReviewer(r) && <span className="block">{r.reviewer ? t('互审人：{0}', { 0: reviewerText(r) ?? '' }) : t('互审人还没填。通过以后由申请人填，填了才能登记投稿编号。')}</span>}</>, fields: [], run: () => rpc('decide_arr', { id: r.id, verdict: 'approve', venue: null, note: null }) });
const backAct = (r: ArrReg): ListAct => ({ title: t('退回：{0}', { 0: r.title }), submitLabel: t('退回'), hint: t('退回补信息，申请人改好后再送来。'), fields: [{ name: 'note', label: t('要补什么（申请人看得到）'), type: 'area' }], run: (v) => rpc('decide_arr', { id: r.id, verdict: 'return', venue: null, note: v.note }) });

const dropAct = (r: ArrReg): ListAct => ({ title: t('撤回分配：{0}', { 0: r.sponsor_name ?? '' }), submitLabel: t('撤回分配'), hint: t('撤回后 {0} 的名额退回，这篇要另派担保人。稿子已经投出的，担保在 ARR 那边已经用掉，不要撤回。', { 0: r.sponsor_name ?? '' }), fields: [], run: () => rpc('withdraw_arr', { id: r.claim_id }) });
// 分配担保人：分配即生效。选有余量的人；中心以外的投稿可以写系统外的人
// 互审人：申请人从这篇有审稿资格的作者里选，通过以后也能换，到登记投稿编号为止
const reviewerAct = (r: ArrReg): ListAct => { const who = r.reviewers ?? [], cur = r.reviewer && whoKey(r.reviewer);
  return { title: t('填互审人：{0}', { 0: r.title }), submitLabel: t('保存'), hint: t('从有审稿资格的作者里选，请先和本人说好。登记投稿编号以后不能再换。'),
    fields: [{ name: 'who', label: t('互审人'), options: who.map((x): [string, string] => [whoKey(x), x.left == null ? x.name : t('{0} · 还能审 {1} 篇', { 0: x.name, 1: x.left })]), value: who.some((x) => whoKey(x) === cur) ? cur! : who.length === 1 ? whoKey(who[0]) : '' }],
    run: (v) => { const x = who.find((y) => whoKey(y) === v.who); return x ? rpc('set_arr_reviewer', { id: r.id, person: x.person_id ?? null, name: x.person_id ? null : x.name }) : Promise.reject(new Error(t('请选择互审人'))); } }; };
function assignAct(r: ArrReg, sponsors: ArrSponsor[], cur: ArrCycle): ListAct {
  const open = sponsors.filter((s) => s.qualified && s.user_active && ((s.remaining ?? 0) > 0 || s.user_id === r.earlier?.user_id));
  const opts = open.map((s): [string, string] => [s.user_id, [t('{user_name} · 余 {remaining} 个', { user_name: s.user_name, remaining: s.remaining ?? 0 }), s.tracks && t('限 {0}', { 0: s.tracks })].filter(Boolean).join(' · ')]);
  return { title: t('分配担保人：{0}', { 0: r.title }), submitLabel: t('分配'),
    hint: <>{t('分配即生效。方向是 {0}。一个人一轮最多担保 2 篇；有限定方向的，只能担保对应方向的投稿。', { 0: r.track ?? '' })}{cur.form_due && <span className="block">{t('担保人要在北京时间 {0} 前到 OpenReview 填好担保表。', { 0: bjAt(cur.form_due) })}</span>}
      {r.earlier && <span className="block">{t('研究单元以前自己请过 {0}，选同一人不另占名额，换人则原来的退掉。', { 0: r.earlier.name })}</span>}{!opts.length && <span className="block">{t('现在没有还有余量的担保人。')}</span>}</>,
    fields: [{ name: 'sponsor', label: r.project_id ? t('担保人') : t('担保人（系统里的）'), options: opts, required: !!r.project_id, value: open.some((s) => s.user_id === r.earlier?.user_id) ? r.earlier!.user_id : '' }, ...(r.project_id ? [] : [{ name: 'name', label: t('或者写系统外的担保人'), required: false } as Field])],
    run: (v) => { if (!v.sponsor && !v.name) return Promise.reject(new Error(t('请选择担保人'))); if (v.sponsor && v.name) return Promise.reject(new Error(t('系统里的和系统外的只填一个'))); return rpc('assign_arr', { registration: r.id, sponsor: v.sponsor || null, sponsor_name: v.sponsor ? null : v.name }); } };
}
// 担保人本人：做不了的写明原因，名额退回
const declineAct = (c: ArrClaim): ListAct => ({ title: isAuthor(c.reviewer_mode) ? t('不能互审：{0}', { 0: c.title ?? c.unit_name }) : t('不能担保：{0}', { 0: c.title ?? c.unit_name }), submitLabel: t('提交'), hint: isAuthor(c.reviewer_mode) ? t('写明原因，由申请人另填一位。') : t('写明原因，名额退回，由中心负责人另派。稿子已经投出的，担保在 ARR 那边已经用掉，不要退。'),
  fields: [{ name: 'note', label: t('原因'), type: 'area' }], run: (v) => rpc('decline_arr', { id: c.id, note: v.note }) });
const claimState = (c: ArrClaim) => (isAuthor(c.reviewer_mode) ? { ...ARR_ST, agreed: ['ok', t('互审中')], declined: ['bad', t('不能互审')] } : ARR_ST)[c.status][1];
const claimFacts = (c: ArrClaim) => [[t('方向'), c.track], [t('投稿编号'), c.number != null && String(c.number)], [t('状态'), claimState(c)], [t('填表时限'), c.status === 'agreed' && c.form_due && t('北京时间 {0} 前到 OpenReview 填好担保表，过时不填，这篇稿子要抽签决定审不审。', { 0: bjAt(c.form_due) })], [t('说明'), c.note]] as [string, ReactNode][];

// ---------- 第 3、4 步：OpenReview 取号，投前检查 ----------
const numberAct = (r: ArrReg): ListAct => ({ title: t('OpenReview 投稿编号：{0}', { 0: r.title }), submitLabel: t('保存'), hint: t('先到 OpenReview 投稿，再把编号填在这里，截稿后 48 小时内都可以改。'),
  fields: [{ name: 'number', label: t('投稿编号'), type: 'number', value: r.steps.number == null ? '' : String(r.steps.number) }, { name: 'link', label: t('OpenReview 链接（可以不填）'), required: false, value: r.steps.link ?? '' }],
  run: (v) => (/^[1-9]\d{0,8}$/.test(v.number.trim()) ? rpc('record_arr_number', { id: r.id, number: v.number.trim(), link: v.link || null }) : Promise.reject(new Error(t('投稿编号是大于 0 的整数，在 OpenReview 的投稿页上看')))) });
const checkPass = (r: ArrReg, items: PoolItem[]): ListAct => ({ title: t('投前检查通过：{0}', { 0: r.title }), submitLabel: t('检查通过'), fields: [], run: () => rpc('decide_arr_check', { id: r.id, pass: true, note: null }),
  hint: <>{t('投稿编号 {0}。申请人已经逐项核对：', { 0: r.steps.number ?? '—' })}{items.filter((x) => r.steps.check?.items.includes(x.code)).map((x) => t(x.label)).join(t('、'))}{r.steps.link && <a className="mt-1 block underline" href={r.steps.link} target="_blank" rel="noreferrer">{t('在 OpenReview 上看稿子')}</a>}</> });
const checkBack = (r: ArrReg): ListAct => ({ title: t('投前检查退回：{0}', { 0: r.title }), submitLabel: t('检查退回'), hint: t('申请人改好以后重新提交检查。'), fields: [{ name: 'note', label: t('要改什么（申请人看得到）'), type: 'area' }], run: (v) => rpc('decide_arr_check', { id: r.id, pass: false, note: v.note }) });
function CheckForm({ r, items, onClose, onDone }: { r: ArrReg; items: PoolItem[]; onClose: () => void; onDone: () => void }) {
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
          <span className="min-w-0"><span className="block text-body">{t(x.label)}</span>{x.explain && <span className="block text-small text-muted-foreground">{t(x.explain)}</span>}</span></label>
        {x.source && <a className="mt-0.5 shrink-0 text-small text-muted-foreground underline" href={x.source} target="_blank" rel="noreferrer" aria-label={t('{0}的官方规定', { 0: t(x.label) })}>{t('规定')}</a>}</div>)}</Group>
      {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
    </form>
  </FormSheet>;
}
// 申请页上的四步：一步一行，走到哪一步写哪一步的情况，没到的写「—」；编号退回前面的步骤也留着
function StepFacts({ r }: { r: ArrReg }) {
  const s = r.steps, k = s.check, at4 = s.step === 4;
  if (s.step == null) return null;
  const now = (i: number, done: ReactNode) => (s.step! > i || s.state === 'done' ? done : s.step === i ? stateOf(r) : '—');
  const when = (who: string | null, on: string | null) => [who, on && day(on)].filter(Boolean).join(' · ');
  const no = (n: number, name = stepName(n, r.reviewer_mode)) => `${s.flow.indexOf(n) + 1} ${name}`;
  const rows: Record<number, [string, ReactNode]> = { 1: [no(1), now(1, <>{ST.approved}<span className="ml-2 text-small text-muted-foreground">{when(r.decided_by_name, r.decided_at)}</span></>)], 2: [no(2), now(2, r.sponsor_name)],
    3: [no(3, t('取号')), s.number == null ? now(3, '—') : <>{s.link ? <a className="underline" href={s.link} target="_blank" rel="noreferrer">{s.number}</a> : s.number}{s.step < 3 && <span className="ml-2 text-small text-muted-foreground">{t('编号留着，前面办好以后接着用')}</span>}</>],
    4: [no(4), <>{at4 ? STATE[s.state] : '—'}{at4 && k && s.state !== 'changed' && <span className="ml-2 text-small text-muted-foreground">{k.decided_at ? when(k.decided_by, k.decided_at) : t('{0} 提交', { 0: when(k.submitted_by, k.submitted_at) })}</span>}{at4 && k?.note && s.state !== 'changed' && <span className="block">{k.note}</span>}<span className="block text-small text-muted-foreground">{t('查会不会被直接拒稿')}</span></>] };
  return <Facts rows={s.flow.map((n) => rows[n])} />;
}

type Base = { regs: ArrReg[]; caps: PoolCap[]; cycles: ArrCycle[] };
const BASE = { regs: ['arr_registration'], caps: ['arr_pool_cap'], cycles: ['arr_cycle'] } as { regs: [string]; caps: [string]; cycles: [string] };
const byDue = (a: ArrCycle, b: ArrCycle) => (a.deadline ?? '').localeCompare(b.deadline ?? '');

// ---------- 成果 › 投稿池（看全部的人）或投稿申请（其余的人） ----------
export function ArrCycleView({ me }: { me: Me }) {
  const { data, error } = useViews<Base & { claims: ArrClaim[] }>({ ...BASE, claims: ['arr_claim'] });
  const [add, setAdd] = useState(false), director = me.role === 'director';
  useToolbar({ primary: director ? <Primary onClick={() => setAdd(true)}>{t('开投稿池')}</Primary> : undefined }, [director]);
  if (!data) return <Loading error={error} />;
  const open = data.cycles.filter((c) => !c.over).sort(byDue), past = data.cycles.filter((c) => c.over).sort((a, b) => byDue(b, a));
  const row = (c: ArrCycle) => { const rs = data.regs.filter((r) => r.cycle === c.name), n = rs.filter((r) => r.can_decide && r.status === 'pending').length;
    return <NavRow key={c.name} title={c.title} sub={shortDates(c)} value={!c.can_pool ? undefined : n ? t('待决定 {0} · 共 {1} 篇', { 0: n, 1: rs.length }) : t('共 {0} 篇', { 0: rs.length })} href={`#${poolAt(c.name)}`} />; };
  return <div>
    {data.cycles.some((c) => !c.can_pool) && <Mine data={data} me={me} />}
    <SectionHead note={t('都是北京时间')}>{t('开着的投稿池')}</SectionHead>
    {open.length ? <Group>{open.map(row)}</Group> : <Blank action={director ? <Btn onClick={() => setAdd(true)}>{t('开投稿池')}</Btn> : undefined}>{t('现在没有开着的投稿池。')}</Blank>}
    {past.length > 0 && <><SectionHead>{t('以前的')}</SectionHead><Group>{past.map(row)}</Group></>}
    {add && <PoolForm onClose={() => setAdd(false)} onDone={(name) => go(poolAt(name))} />}
  </div>;
}

// ---------- 一个投稿池 ----------
export function PoolPage({ me, name }: { me: Me; name: string }) {
  const { data, error, reload } = useViews<Base & { people: Person[]; sponsors: ArrSponsor[]; claims: ArrClaim[]; units: Project[]; prevs: Prev[] }>({ ...BASE, people: ['person_pick'], sponsors: ['arr_sponsor'], claims: ['arr_claim'], units: ['project'], prevs: ['arr_prev'] });
  const [add, setAdd] = useState<Project | true | null>(null), [edit, setEdit] = useState(false), [act, setAct] = useState<ListAct | null>(null), [page, setPage] = useState<PageInfo | null>(null);
  const c = data?.cycles.find((x) => x.name === name), director = me.role === 'director', mobile = useIsMobile(), may = !!c?.live && !!c.month && (!c.closed || director), outside = may && !!c?.can_outside;
  const back = { label: data?.cycles.some((x) => x.can_pool) ? t('投稿池') : t('投稿申请'), href: '#/outcome/arr' };
  useToolbar({ title: mobile ? page?.title : undefined, back: mobile ? back : undefined, primary: outside ? <Primary onClick={() => setAdd(true)}>{t('登记中心以外的投稿')}</Primary> : undefined }, [mobile, page?.title, back.label, outside]);
  if (!data) return <Loading error={error} />;
  if (!c) return <Empty>{t('没有这个投稿池。')}</Empty>;
  const rs = data.regs.filter((r) => r.cycle === c.name);
  const units = may ? data.units.filter((u) => u.owner_id === me.id && u.layer === 'paper' && u.unit_status === 'active' && !rs.some((r) => r.project_id === u.id && ['pending', 'approved', 'returned'].includes(r.status))) : [];
  const apply = units.length > 0 && <MenuButton label={t('申请投 {0}', { 0: c.venue })} acts={units.map((u) => ({ label: u.name, sub: u.code, onClick: () => setAdd(u) }))} />;
  // 以前建议投这个会、那时还没有池子的：在这里一份一份转过来
  const come = director && opened(c) ? data.regs.filter((r) => r.transfer_pool === c.name) : [];
  const unit = add && add !== true ? add : undefined;
  return <PageScope value={setPage}><div>
    <PaneHead title={c.title} sub={poolDates(c)} back={back} actions={apply || (director && c.live) ? <>{apply}{director && c.live && <Btn onClick={() => setEdit(true)}>{t('修改')}</Btn>}</> : undefined} />
    {c.can_pool ? <Pool data={data} rs={rs} cur={c} director={director} act={setAct} edit={() => setEdit(true)} /> : <>
      <SectionHead>{t('我在这个投稿池的申请')}</SectionHead>
      {rs.length ? <Group>{rs.map((r) => <RegRow key={r.id} r={r} />)}</Group> : <Blank>{!c.live ? t('没有你的申请。') : c.closed ? t('申请已经截止，确实要投的请找中心负责人。') : `${rule(c)}${units.length ? '' : t('由研究单元负责人申请。')}`}</Blank>}</>}
    {come.length > 0 && <><SectionHead note={t('以前建议投 {0} 的', { 0: c.venue })}>{t('可以转过来')}</SectionHead><Group>{come.map((r) => <GroupRow key={r.id} className="items-start py-2.5"><span className="min-w-0 flex-1"><a className="block text-body break-words hover:underline" href={`#${at(r.id)}`}>{r.title}</a><span className="block text-small text-muted-foreground">{[r.pool_title, where(r), r.decide_note].filter(Boolean).join(' · ')}</span></span><Btn onClick={() => setAct(transferAct(r, c.name, c.title))}>{t('转过来')}</Btn></GroupRow>)}</Group></>}
    <PoolRulesFacts c={c} />
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    {add && <ArrForm unit={unit} cur={c} prev={unit && c.rules.resub === 'arr' ? data.prevs.find((p) => p.project_id === unit.id) : undefined} people={data.people} onClose={() => setAdd(null)} onDone={(id) => { reload(); go(at(id)); }} />}
    {edit && <PoolForm pool={c} onClose={() => setEdit(false)} onDone={reload} />}
  </div></PageScope>;
}
function PoolRulesFacts({ c }: { c: ArrCycle }) {
  const r = c.rules, lim = (n: number | null, text: string) => n != null && text;
  const rows: [string, ReactNode][] = [...r.dates.map((d): [string, ReactNode] => [t(d.label), t(d.when)]),
    [t('篇数'), r.note ? '' : [lim(r.author_cap, t('每人最多 {0} 篇', { 0: r.author_cap ?? 0 })), lim(r.first_cap, t('第一作者或共同一作最多 {0} 篇', { 0: r.first_cap ?? 0 }))].filter(Boolean).join(t('，'))], [t('规则'), r.note && t(r.note)],
    [t('官方链接'), r.links.length > 0 && r.links.map((x) => <a key={x.url} className="mr-3 underline" href={x.url} target="_blank" rel="noreferrer">{t(x.label)}</a>)]];
  return rows.some(([, v]) => v) ? <><SectionHead note={r.dates.length ? t('日期都是北京时间') : undefined}>{t('日期和规则')}</SectionHead><Facts rows={rows} /></> : null;
}

// 投稿池：上面一行名额，下面一张表；决定和分配都在行里办，不用一篇一篇点进去
function Pool({ data, rs: all, cur, director, act, edit }: { data: Base & { sponsors: ArrSponsor[] }; rs: ArrReg[]; cur: ArrCycle; director: boolean; act: (a: ListAct) => void; edit: () => void }) {
  const [seg, setSeg] = useEntry<string>('arr-step', 'all'), caps = data.caps.filter((c) => c.cycle === cur.name), R = cur.rules, items = R.items;
  const flow = [1, ...(R.reviewer !== 'none' ? [2] : []), ...(R.number ? [3] : []), ...(R.check ? [4] : [])];
  // 按走到第几步筛：办完的单列
  const segOf = (r: ArrReg) => (r.steps.state === 'done' ? 'done' : String(r.steps.step ?? 'x')), count = (k: string) => all.filter((r) => segOf(r) === k).length;
  const segs: [string, string][] = [['all', t('全部 {0}', { 0: all.length })], ...flow.map((n, i): [string, string] => [String(n), `${i + 1} ${stepName(n, R.reviewer)} ${count(String(n))}`]), ['done', t('已办完 {0}', { 0: count('done') })]];
  const rows = seg === 'all' ? all : all.filter((r) => segOf(r) === seg);
  const part = (key: string, title: string, sts: ArrReg['status'][]) => ({ key, title, rows: rows.filter((r) => sts.includes(r.status)) });
  const groups = [part('p', t('待决定'), ['pending']), part('a', t('已通过'), ['approved']), part('r', t('已退回，待修改'), ['returned']), part('x', t('换会和撤回'), ['moved', 'withdrawn', 'expired'])].filter((g) => g.rows.length).map((g) => ({ ...g, note: t('{0} 篇', { 0: g.rows.length }) }));
  // 要盯的作者名额紧，页首已经写了，不在每一行重复；已经通过的也不再提醒名额紧
  const watched = caps.map((c) => c.name), hard = (r: ArrReg) => r.issues.some((x) => x.block);
  const warn = (r: ArrReg) => r.issues.filter((x) => !(x.code === 'none_elig' && r.status !== 'pending') && !(x.code === 'cap_tight' && watched.includes(x.who ?? '')) && !(r.status !== 'pending' && x.code.endsWith('_tight'))).map(issueText).join(t('；'));
  const other = (r: ArrReg) => [{ label: t('换会'), sub: t('转到别的投稿池，或只写建议'), onClick: () => act(arrMoveAct(r.id, r.title)) }, { label: t('退回'), onClick: () => act(backAct(r)) }];
  const ask = R.resub === 'arr';   // 重投和分数的几列只有 ARR 有
  const titleOf = (name: string) => data.cycles.find((c) => c.name === name)?.title ?? name;
  const decide = (r: ArrReg) => (r.can_decide ? <span className="flex items-center gap-1.5">{r.status === 'pending' ? !hard(r) && <Button type="button" onClick={() => act(passAct(r))}>{t('通过')}</Button> : null}<MenuButton label={r.status === 'pending' ? t('不通过') : t('改决定')} acts={other(r)} /></span>
    : <>{r.status === 'moved' ? <Moved r={r} /> : ST[r.status]}{r.decide_note && <span className="block text-small whitespace-normal">{r.decide_note}</span>}
      {r.transfer_pool && <span className="mt-1 block"><Btn onClick={() => act(transferAct(r, r.transfer_pool!, titleOf(r.transfer_pool!)))}>{t('转到 {0}', { 0: titleOf(r.transfer_pool) })}</Btn></span>}</>);
  const refused = (r: ArrReg) => r.declined?.map((x, i) => <span key={i} className="mt-1 block text-small whitespace-normal">{t('{0} 做不了：{1}', { 0: x.name, 1: x.note ?? '' })}</span>);
  const sponsor = (r: ArrReg) => (isAuthor(R.reviewer) ? (r.reviewer ? <>{r.reviewer.name}<span className="block text-small text-muted-foreground">{t('共 {0} 篇', { 0: r.reviewer.n ?? 1 })}</span></> : !r.steps.flow.includes(2) ? t('不用') : ['pending', 'approved', 'returned'].includes(r.status) ? <>{t('等申请人填')}{refused(r)}</> : '—') : r.sponsor_name ? <span className="flex max-w-44 flex-wrap items-center gap-1.5 whitespace-normal">{r.sponsor_name}{director && r.live && <MenuButton label={t('更换')} acts={[{ label: t('撤回分配'), sub: t('撤回后再分配别人'), onClick: () => act(dropAct(r)) }]} />}</span>
    : r.status !== 'approved' ? '—' : !r.steps.flow.includes(2) ? t('不用') : <>{r.can_assign ? <Btn onClick={() => act(assignAct(r, data.sponsors, cur))}>{r.declined ? t('另派担保人') : t('分配担保人')}</Btn> : t('还没有')}{refused(r)}</>);
  return <>
    {cur.live && !caps.length && <Note className="mb-3" title={t('还没有设置要盯名额的作者。')}>{director && <button type="button" className="underline" onClick={edit}>{t('去设置')}</button>}</Note>}
    <CapStats caps={caps} cur={cur} />
    {all.length > 0 && <div className="mb-3 max-w-full overflow-x-auto"><Segmented label={t('按进度筛选')} value={seg} onChange={setSeg} options={segs} /></div>}
    {all.length > 0 && rows.length === 0 ? <Blank>{t('现在没有停在这一步的。')}</Blank> : rows.length === 0 ? <Blank>{t('还没有申请。研究单元的投稿，由负责人在研究单元页「投稿和成果」或这一页申请。')}</Blank>
      : <div className="overflow-x-auto p-px"><div className={lang === 'en' ? 'md:min-w-[78rem]' : 'md:min-w-[60rem]'}>{/* 列多，窄窗口里横着滚，不把最后一列切掉 */}<DataTable label={t('投稿池')} rows={rows} groups={groups} id={(r) => r.id} href={(r) => `#${at(r.id)}`} initial={ask ? ['score', 'desc'] : ['title', 'asc']} cols={[
        { key: 'title', label: t('稿件'), main: true, cell: (r) => <>{r.title}<span className="block text-small text-muted-foreground">{[where(r), r.authors[0]?.name, !r.tracked_names ? t('不占名额') : watched.length > 1 && t('占 {0} 的名额', { 0: r.tracked_names })].filter(Boolean).join(' · ')}</span></>, sort: (r) => r.title },
        ...(ask ? [{ key: 'resub', label: t('重投'), cell: (r) => (r.resub ? ym(r.prev_cycle) : r.resub == null ? t('还没填') : t('不是')), sort: (r) => (r.resub ? r.prev_cycle : '') },
        { key: 'score', label: t('上轮主审分'), right: true, cell: scoreOf, sort: (r) => (r.prev_score == null ? null : Number(r.prev_score)) },
        { key: 'mean', label: t('审稿人均分'), right: true, cell: (r) => (r.resub ? num(r.prev_mean) : '—'), sort: (r) => (r.prev_mean == null ? null : Number(r.prev_mean)) }] as Col<ArrReg>[] : []),
        { key: 'warn', label: t('提醒'), wrap: true, cell: (r) => (hard(r) ? <><b className="font-medium text-foreground">{t('不能通过')}</b> {warn(r)}</> : warn(r) || '—') },
        { key: 'decide', label: t('决定'), cell: decide },
        ...(R.reviewer !== 'none' ? [{ key: 'spon', label: revName(R.reviewer), cell: sponsor, sort: (r) => r.sponsor_name }] as Col<ArrReg>[] : []),
        { key: 'step', label: t('进度'), wrap: true, cell: (r) => <><span className="block min-w-32">{stepLine(r)}</span>{r.steps.number != null && <span className="block text-small">{t('编号 {0}', { 0: r.steps.number })}</span>}
          {r.steps.can_judge && r.steps.state === 'checking' && <span className="mt-1 block"><MenuButton label={t('看检查')} acts={[{ label: t('检查通过'), onClick: () => act(checkPass(r, items)) }, { label: t('检查退回'), sub: t('写明要改什么'), onClick: () => act(checkBack(r)) }]} /></span>}</>, sort: (r) => (r.steps.state === 'done' ? 5 : r.steps.step) },
      ]} phone={(r) => ({ title: r.title, sub: stepSub(r, [where(r), ask && resubText(r), hard(r) && t('不能通过'), r.sponsor_name]), value: r.resub ? scoreOf(r) : '' })} /></div></div>}
  </>;
}

const RegRow = ({ r }: { r: ArrReg }) => <NavRow title={r.title} sub={stepSub(r, [r.pool_title, where(r), r.sponsor_name && `${revName(r.reviewer_mode)} ${r.sponsor_name}`])} href={`#${at(r.id)}`} />;
// 换会去了哪里：转过去的连到那边的新申请，没转的写建议
const Moved = ({ r }: { r: ArrReg }) => (r.moved_to ? <a className="underline" href={`#${at(r.moved_to)}`}>{t('已转到 {0}', { 0: r.moved_title ?? '' })}</a> : <>{t('建议改投 {0}', { 0: r.suggest_venue ?? '' })}</>);

// 看不到全部的池子：各个池子里自己的申请、分配给自己的；没有名额，也没有别人的
function Mine({ data, me }: { data: Base & { claims: ArrClaim[] }; me: Me }) {
  const mineIn = data.cycles.filter((c) => !c.can_pool), outside = mineIn.some((c) => c.can_outside), closed = !mineIn.some((c) => c.live && !c.closed);
  const regs = data.regs.filter((r) => mineIn.some((c) => c.name === r.cycle)).sort((a, b) => b.created_at.localeCompare(a.created_at)), out = outside ? regs.filter((r) => !r.project_id) : [], own = regs.filter((r) => !out.includes(r));
  const jobs = data.claims.filter((c) => c.sponsor_id === me.id && c.reg_id).sort((a, b) => b.asked_at.localeCompare(a.asked_at));
  return <>
    <SectionHead>{t('我的申请')}</SectionHead>
    {own.length ? <Group>{own.map((r) => <RegRow key={r.id} r={r} />)}</Group> : <Blank action={closed ? undefined : <Btn href="#/research">{t('去研究单元')}</Btn>}>{closed ? t('你没有投稿申请。现在没有还在收申请的投稿池，确实要投的请找中心负责人。') : t('你还没有投稿申请。由研究单元负责人在下面的投稿池里，或在研究单元的「投稿和成果」里申请；提交后由中心决定，结果写在这里。')}</Blank>}
    {outside && <><SectionHead>{t('中心以外的投稿')}</SectionHead>{out.length ? <Group>{out.map((r) => <RegRow key={r.id} r={r} />)}</Group> : <Blank>{t('还没有中心以外的投稿。')}</Blank>}</>}
    {jobs.length > 0 && <><SectionHead>{t('我担保和互审的')}</SectionHead><Group>{jobs.map((c) => <NavRow key={c.id} title={c.title ?? c.unit_name} sub={[revName(c.reviewer_mode), c.pool_title, c.track].filter(Boolean).join(' · ')} value={claimState(c)} href={`#${at(c.reg_id!)}`} />)}</Group></>}
  </>;
}

// ---------- 一份申请 ----------
export function ArrOne({ me, id }: { me: Me; id: string }) {
  const { data, error, reload } = useViews<Base & { sponsors: ArrSponsor[]; claims: ArrClaim[]; prevs: Prev[]; people: Person[]; subs: Submission[] }>({ ...BASE, sponsors: ['arr_sponsor'], claims: ['arr_claim'], prevs: ['arr_prev'], people: ['person_pick'], subs: ['submission'] });
  const [act, setAct] = useState<ListAct | null>(null), [edit, setEdit] = useState(false), [check, setCheck] = useState(false), [page, setPage] = useState<PageInfo | null>(null);
  const mobile = useIsMobile(), r = data?.regs.find((x) => x.id === id), home = data?.cycles.find((c) => c.name === r?.cycle);
  // 看得到这个池子全部的，返回到池子；别人返回到自己的申请
  const back = home?.can_pool ? { label: home.title, href: `#${poolAt(home.name)}` } : { label: t('投稿申请'), href: '#/outcome/arr' };
  useEffect(() => { window.scrollTo(0, 0); }, [id]);
  useToolbar({ title: mobile ? page?.title : undefined, back: mobile ? back : undefined, status: r ? r.pool_title : undefined }, [mobile, page?.title, r?.cycle, back.label, back.href]);
  if (!data) return <Loading error={error} />;
  const mine = data.claims.filter((c) => c.reg_id === id && c.sponsor_id === me.id).sort((a, b) => b.asked_at.localeCompare(a.asked_at)), job = mine.find((c) => c.status === 'agreed') ?? mine[0];
  const host = <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />, cannot = job?.can_decline && <Btn onClick={() => setAct(declineAct(job))}>{isAuthor(job.reviewer_mode) ? t('不能互审') : t('不能担保')}</Btn>;
  // 分配到的担保人：只有题目、方向、时限和自己这一项
  if (!r && job) return <PageScope value={setPage}><div><PaneHead title={job.title ?? job.unit_name} sub={`${job.pool_title} · ${revName(job.reviewer_mode)}`} back={back} actions={cannot || undefined} /><Facts rows={claimFacts(job)} />{host}</div></PageScope>;
  if (!r) return <Empty>{t('这份申请不存在，或你没有权限查看。')}</Empty>;
  const cycle = data.cycles.find((c) => c.name === r.cycle), pool = !!cycle?.can_pool, items = cycle?.rules.items ?? [], caps = data.caps.filter((c) => c.cycle === r.cycle), author = isAuthor(r.reviewer_mode), ask = cycle?.rules.resub === 'arr', reviewed = r.steps.step == null || r.steps.flow.includes(2), claim = data.claims.find((c) => c.id === r.claim_id), past = pool ? data.claims.filter((c) => c.reg_id === r.id && c.id !== r.claim_id).sort((a, b) => b.asked_at.localeCompare(a.asked_at)) : [];
  const subs = data.subs.filter((s) => s.project_id === r.project_id && s.relation === 'self'), hard = r.issues.some((x) => x.block);
  // 建议过换会、还没转的：写的会正开着，一个按钮；写法对不上的，自己选
  const director = me.role === 'director', dests = data.cycles.filter((c) => opened(c) && c.name !== r.cycle && (!r.transfer_pool || c.name === r.transfer_pool));
  const drop: ListAct = { title: t('撤回申请：{0}', { 0: r.title }), submitLabel: t('撤回申请'), hint: t('撤回后这一轮就不投了；要投的话须重新申请、重新决定。'), fields: [], run: () => rpc('withdraw_arr_registration', { id: r.id }) };
  const link: ListAct = { title: t('挂投稿：{0}', { 0: r.title }), submitLabel: t('保存'), hint: t('登记这一轮的投稿时会自动挂上；没有认出来的，在这里选。'),
    fields: [{ name: 's', label: t('投稿'), required: false, value: r.submission_id ?? '', options: subs.map((s): [string, string] => [s.id, `${s.title}（${s.venue} ${ym(s.cycle)}）`]) }], run: (v) => rpc('link_arr_registration', { id: r.id, submission: v.s || null }) };
  return <PageScope value={setPage}><div>
    <PaneHead title={r.title} sub={`${where(r)} · ${stepLine(r)}`} back={back} actions={r.can_decide || r.can_edit || (r.status === 'moved' && !r.moved_to && director && dests.length > 0) ? <>
      {r.can_decide && r.status === 'pending' && !hard && <Button type="button" onClick={() => setAct(passAct(r))}>{t('通过')}</Button>}
      {r.can_decide && <><Btn onClick={() => setAct(arrMoveAct(r.id, r.title))}>{t('换会')}</Btn><Btn onClick={() => setAct(backAct(r))}>{t('退回')}</Btn></>}
      {r.can_edit && <><Btn onClick={() => setEdit(true)}>{t('修改')}</Btn><Btn onClick={() => setAct(drop)}>{t('撤回申请')}</Btn></>}
      {r.status === 'moved' && !r.moved_to && director && (dests.length === 1 && r.transfer_pool ? <Btn onClick={() => setAct(transferAct(r, dests[0].name, dests[0].title))}>{t('转到 {0}', { 0: dests[0].title })}</Btn>
        : <MenuButton label={t('转到投稿池')} acts={dests.map((c) => ({ label: c.title, onClick: () => setAct(transferAct(r, c.name, c.title)) }))} />)}</> : undefined} />
    {r.status === 'moved' && <Note className="mb-4" title={<Moved r={r} />}>{r.decide_note}</Note>}
    {r.status === 'returned' && <Note className="mb-4" title={t('已退回，请改好后再送')}>{r.decide_note}</Note>}
    <Issues r={r} />
    {r.can_decide && <CapStats caps={caps} cur={cycle} />}
    {r.steps.step != null && <><SectionHead note={t('做完这几步才算投好')} actions={<>{r.steps.can_number && <Btn onClick={() => setAct(numberAct(r))}>{r.steps.number == null ? t('填投稿编号') : t('改投稿编号')}</Btn>}
      {r.steps.can_check && <Btn onClick={() => setCheck(true)}>{t('做投前检查')}</Btn>}{r.steps.can_judge && r.steps.state === 'checking' && <Btn onClick={() => setAct(checkPass(r, items))}>{t('检查通过')}</Btn>}{r.steps.can_judge && <Btn onClick={() => setAct(checkBack(r))}>{t('检查退回')}</Btn>}</>}>{t('进度')}</SectionHead><StepFacts r={r} />
      <SectionHead>{t('申请内容')}</SectionHead></>}
    <Facts rows={[[t('投稿池'), <><a className="hover:text-brand hover:underline" href={`#${poolAt(r.cycle)}`}>{r.pool_title}</a>{cycle && <span className="block text-small text-muted-foreground">{poolDates(cycle)}</span>}</>], [t('换会'), r.from_id && <a className="hover:text-brand hover:underline" href={`#${at(r.from_id)}`}>{t('从 {0} 转来', { 0: r.from_title ?? '' })}</a>], [t('研究单元'), r.project_id && <a className="hover:text-brand hover:underline" href={unitHref(r.project_id, 'outcome')}>{r.unit_name}</a>], [t('联系人'), r.contact], [t('方向'), r.track ?? t('还没填')], [t('作者'), authorText(r)],
      [t('占名额'), pool && r.tracked_names], [t('重投'), ask && resubText(r)], [t('上轮主审分'), r.resub && scoreOf(r)], [t('审稿人均分'), r.resub && (r.prev_mean != null ? num(r.prev_mean) : t('未出分'))],
      [t('审稿人'), r.resub && (r.keep_reviewers ? t('沿用原审稿人') : t('申请更换审稿人'))], ['AC', r.resub && (r.keep_ac ? t('沿用原 AC') : t('申请更换 AC'))],
      [t('申请'), `${r.created_by_name ?? '—'} · ${day(r.created_at)}`], [t('决定'), r.decided_at && `${r.decided_by_name ?? '—'} · ${day(r.decided_at)}`], [t('决定的说明'), r.status === 'approved' && r.decide_note], [t('投稿'), r.submission_title]]} />
    {r.can_link && subs.length > 0 && <div className="mt-2"><Btn onClick={() => setAct(link)}>{r.submission_id ? t('改挂投稿') : t('挂投稿')}</Btn></div>}
    {reviewed && r.reviewer_mode !== 'none' && <><SectionHead note={author ? t('由申请人填，一个人最多互审 {0} 篇', { 0: cycle?.rules.reviewer_cap ?? 0 }) : !pool ? t('由中心负责人分配') : t('一人一轮最多担保 2 篇')} actions={<>{r.can_reviewer && <Btn onClick={() => setAct(reviewerAct(r))}>{r.reviewer ? t('换互审人') : t('填互审人')}</Btn>}{r.can_assign && cycle && <Btn onClick={() => setAct(assignAct(r, data.sponsors, cycle))}>{t('分配担保人')}</Btn>}{claim?.can_withdraw && <Btn onClick={() => setAct(dropAct(r))}>{t('撤回分配')}</Btn>}{cannot}</>}>{revName(r.reviewer_mode)}</SectionHead>
    {r.sponsor_name ? <Facts rows={[[revName(r.reviewer_mode), reviewerText(r) ?? r.sponsor_name], [t('限定方向'), r.sponsor_tracks && t('{0}（稿件方向是 {1}，请核对）', { 0: r.sponsor_tracks, 1: r.track ?? '' })], [t('填表时限'), cycle?.form_due && t('北京时间 {0} 前到 OpenReview 填好担保表', { 0: bjAt(cycle.form_due) })]]} />
      : <Blank>{author ? <>{t('还没填。填了互审人才能登记投稿编号。')}{r.declined?.map((x, i) => <span key={i} className="block">{t('{0} 做不了：{1}', { 0: x.name, 1: x.note ?? '' })}</span>)}</> : r.status !== 'approved' ? t('通过以后由中心负责人分配担保人。') : pool ? t('还没有担保人。每篇投稿都要有一位合格的担保人，没有的要抽签决定审不审。') : t('已通过，担保人还没有分配，分配后写在这里。')}</Blank>}</>}
    {past.length > 0 && <Group className="mt-2">{past.map((c) => <NavRow key={c.id} title={c.sponsor_name} sub={[day(c.asked_at), c.note].filter(Boolean).join(' · ')} value={claimState(c)} />)}</Group>}
    {host}
    {check && <CheckForm r={r} items={items} onClose={() => setCheck(false)} onDone={reload} />}
    {edit && cycle && <ArrForm reg={r} unit={r.project_id ? { id: r.project_id, name: r.unit_name ?? '' } : undefined} cur={cycle} prev={ask ? data.prevs.find((p) => p.project_id === r.project_id) : undefined} people={data.people} onClose={() => setEdit(false)} onDone={reload} />}
  </div></PageScope>;
}

// ---------- 研究单元页「投稿和成果」里的一节：申请，以前各轮的申请和担保 ----------
export function ArrUnit({ me, unit, base, claims }: { me: Me; unit: Project; base: string; claims: ArrClaim[] }) {
  const { data } = useViews<{ regs: ArrReg[]; cycles: ArrCycle[]; prevs: Prev[]; people: Person[] }>({ regs: ['arr_registration'], cycles: ['arr_cycle'], prevs: ['arr_prev'], people: ['person_pick'] });
  const [to, setTo] = useState<ArrCycle | null>(null);
  if (!data) return null;
  const regs = data.regs.filter((r) => r.project_id === unit.id).sort((a, b) => b.created_at.localeCompare(a.created_at)), old = claims.filter((c) => !c.reg_id);
  const director = me.role === 'director', lead = unit.owner_id === me.id || director, mine = regs.length + old.length > 0, live = data.cycles.filter((c) => c.live && c.month && !c.over).sort(byDue);
  // 还收申请的池子，本研究单元没申请过的
  const free = lead ? live.filter((c) => (!c.closed || director) && !regs.some((r) => r.cycle === c.name && ['pending', 'approved', 'returned'].includes(r.status))) : [];
  if (!mine && !(live.length && lead)) return null;
  const button: ReactNode = free.length === 1 ? <Btn onClick={() => setTo(free[0])}>{t('申请投 {0}', { 0: free[0].venue })}</Btn> : free.length ? <MenuButton label={t('申请投稿')} acts={free.map((c) => ({ label: c.title, sub: poolDates(c), onClick: () => setTo(c) }))} /> : undefined;
  return <><SectionHead note={live.length === 1 ? `${live[0].title} · ${arrDue(live[0])}` : undefined} actions={mine ? button : undefined}>{t('投稿申请')}</SectionHead>
    {mine ? <Group>{regs.map((r) => <NavRow key={r.id} title={r.title} sub={stepSub(r, [r.pool_title, r.sponsor_name && `${revName(r.reviewer_mode)} ${r.sponsor_name}`])} href={`#${at(r.id)}`} />)}
      {old.map((c) => <NavRow key={c.id} title={t('{0} 担保', { 0: c.sponsor_name })} sub={c.pool_title} value={ARR_ST[c.status][1]} href={`${base}/c-${c.id}`} />)}</Group>
      : <Blank action={button}>{!free.length ? t('申请已经截止，确实要投的请找中心负责人。') : t('先申请，由中心决定投不投。不论挂谁的名字都要申请，没申请的不能投。')}</Blank>}
    {to && <ArrForm unit={unit} cur={to} prev={to.rules.resub === 'arr' ? data.prevs.find((p) => p.project_id === unit.id) : undefined} people={data.people} onClose={() => setTo(null)} onDone={(id) => go(at(id))} />}
  </>;
}

// 「决定」页的一件：名额、提醒和分数，和投稿池读的是同一份
export function ArrDecideFacts({ id }: { id: string }) {
  const { data } = useViews<Base>(BASE);
  const r = data?.regs.find((x) => x.id === id), c = data?.cycles.find((x) => x.name === r?.cycle);
  if (!data || !r) return null;
  const caps = data.caps.filter((x) => x.cycle === r.cycle);
  return <div className="mt-4"><Issues r={r} />{r.live && <CapStats caps={caps} cur={c} />}
    <Facts rows={[[t('投稿池'), r.pool_title], [t('重投'), c?.rules.resub === 'arr' && resubText(r)], [t('上轮主审分'), r.resub && scoreOf(r)], [t('审稿人均分'), r.resub && r.prev_mean != null && num(r.prev_mean)], [t('占名额'), caps.length > 0 && r.tracked_names], [t('互审人'), needReviewer(r) && (reviewerText(r) ?? t('还没填，通过以后也可以填'))]]} /></div>;
}
