// 「人员」四页共用：查询、类型、地址和状态的写法。
// 名单、一个人、申请人、一个申请人都由库里的一个函数一次给全（0724 people_list、person_card、candidate_list、candidate_card），MCP 用的是同一套；
// 能办什么、办不了的原因看 people_actions，页面不自己判断权限和状态。
// 学校身份、参与方式、聘期、身份、归属、岗位各带起止日期（0725）：现在是什么读 person_now，每一段读 person_span，换一段和更正见 personActs。
import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot, CircleMinus, CircleSlash, Hourglass, LogOut, MessagesSquare } from 'lucide-react';
import { cn } from 'cn';
import { rpcRead, viewQuery } from '../../api';
import { day } from '../../ui';
import { t } from '../../i18n';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Field } from '../kit';

export type Scope = 'all' | 'self' | 'none';
export interface InUnit { id: string; code: string; name: string; topic: string | null; owner: boolean; member: boolean; joined_on: string | null; holding: number }
export type PersonStatus = 'pending' | 'ignored' | 'onboarding' | 'active' | 'offroll' | 'left';
export interface PersonRow { id: string; name: string; no: string | null; rank: string | null; rank_label: string | null; kind: string | null; kind_label: string | null; units: InUnit[]; unassigned: boolean; status: PersonStatus; status_label: string;
  joined_on: string | null; left_on: string | null; away_since: string | null; work_mode: string | null; school: string | null; direction: string | null; user_id: string | null; created_at: string; leaving: { state: string; label: string; on: string } | null }
interface ListOf<R> { scope: Scope; note: string | null; total: number | null; returned: number; remaining: number | null; rows: R[] }
export type PeopleList = ListOf<PersonRow> & { counts: Record<'on' | 'unassigned' | 'onboarding' | 'left' | 'pending', number> | null };
export interface Handover { id: string; title: string; assignee: string | null; assignee_id: string | null; done: boolean; note: string | null }
export interface Leave { id: string; state: string; label: string; kind: string; on: string; reason: string | null; revision: number; at: string; owner: string | null; problem: string | null; done_note: string | null; handover: Handover[] }
export interface Event { at: string; category?: string; title: string; detail: string | null; actor: string | null }
export interface Asset { name: string; unit: string | null; qty: string | number | null; asset_no: string | null; location: string | null; from_on: string | null }
export interface PersonCard { scope: Scope; note: string | null; mine: boolean;
  person: (Omit<PersonRow, 'units' | 'unassigned' | 'leaving' | 'created_at'> & { name_en: string | null; edu: string | null; mentor: string | null; account: string; note: string | null; ignore_note: string | null; term_late: number | null; candidate_id: string | null }) | null;
  units: InUnit[]; wish_unit: string | null; unassigned: boolean; assets?: Asset[] | null;
  onboarding: { id: string; stage: string; done: boolean; closed: boolean; started_at: string; owner: string | null; steps: { key: string; label: string; done: boolean }[] } | null;
  assess: { terms: { id: string; term: string; status: string; conclusion: string | null; label: string | null; goals: string | null; goals_due: string | null; goals_met: boolean | null; decided_at: string | null }[];
    ranks: { at: string; from: string | null; to: string | null; basis: string | null }[]; applies: { id: string; label: string; status: string; applied_at: string; decided_at: string | null }[]; records: { id: string; state: string; period: string | null; conclusion: string | null; at: string }[] };
  leave: Leave[]; decision: { id: string; title: string; at: string } | null; events: Event[]; events_total: number; events_remaining: number }

export type CandStatus = 'new' | 'interview' | 'deciding' | 'hired' | 'reject' | 'withdrawn';
export interface CandRow { id: string; seq: number; name: string; status: CandStatus; status_label: string; apply_kind: string; origin: string | null; direction: string | null; track: string | null; source: string | null; entered_on: string;
  recommendation: string | null; score: string | null; join_kind_label: string | null; decided_at: string | null; person_id: string | null; interview: { id: string; state: string; label: string; at: string | null } | null }
export type CandList = ListOf<CandRow> & { counts: Record<'new' | 'interview' | 'deciding' | 'hired' | 'closed', number> | null };
export interface Interview { id: string; state: string; label: string; direction: string | null; owner: string | null; judges: string[] | null; first_at: string | null; second_at: string | null; second_by: string | null; result: string | null; second_note: string | null; closed_at: string | null;
  scores: { by: string | null; overall: string; bonus: string | null; dimensions: Record<string, number> | null; reason: string | null }[] | null }
export interface CandCard { scope: Scope; note: string | null;
  candidate: { id: string; seq: number; name: string; status: CandStatus; status_label: string; apply_kind: string; origin: string | null; direction: string | null; track: string | null; source: string | null; entered_on: string; edu: string | null; grad_time: string | null; revision: number;
    email?: string | null; phone?: string | null; pubs?: string | null; resume_link?: string | null; resume_score?: string | null; email_text?: string | null; legacy_note?: string | null } | null;
  screening: { since: string; kind: string | null; recommendation: string | null; reason: string | null; evidence: Record<string, string>[] | null; summary: string | null; model: string | null } | null;
  interviews: Interview[] | null; mails: { at: string; dir: 'in' | 'out'; subject: string | null; summary: string | null; state: string | null; id: string }[]; mails_total: number; mails_remaining: number;
  join: { kind: string; kind_label: string; intro: string | null; recommender: string | null; at: string; unit_id: string | null; unit: string | null } | null;
  decision: { id: string; status: string; at: string; decided_at: string | null; by: string | null; note: string | null } | null;
  result: { note: string | null; at: string | null; by: string | null; person_id: string | null; person_status: string | null };
  same_name: { id: string; name: string; status: string; label: string; joined_on: string | null; left_on: string | null; school: string | null; chosen: boolean }[]; person_checked: boolean; events: Event[] }
export interface Can { action: string; label: string; ok: boolean; why: string | null }

// 读一个查询函数。键放在 view 下面：别处办完事清缓存时，这里一起标为过期
export function useRead<T>(fn: string, args: Record<string, unknown>, on = true) {
  const q = useQuery<T, Error>({ queryKey: ['view', fn, args], queryFn: () => rpcRead(fn, args) as Promise<T>, staleTime: 15_000, enabled: on });
  return { data: q.data, error: q.data ? undefined : q.error, reload: () => { void q.refetch(); } };
}
// 现在能办什么：can('confirm_person') 能不能办；why 办不了的原因。同一个动作有几种写法的（不录用、放弃、重新考虑）按名字分
export function useCan(kind: 'person' | 'candidate', id: string | undefined) {
  const q = useRead<{ actions: Can[] }>('people_actions', { kind, id }, !!id);
  return useMemo(() => {
    const at = (key: string) => q.data?.actions.find((a) => a.action === key || a.label === key);
    return { ready: !!q.data, can: (key: string) => !!at(key)?.ok, why: (key: string) => at(key)?.why ?? null, reload: q.reload };
  }, [q.data]);   // eslint-disable-line react-hooks/exhaustive-deps
}

// ---------- 现在和经过 ----------
type Opts = [string, string][];
export const ROLES: Opts = [['teacher', t('老师')], ['postdoc', t('博后')], ['phd', t('博士')], ['master', t('硕士')], ['undergrad', t('本科')], ['staff', t('在职')]];
export const CAMPUS: Opts = [['in', t('校内')], ['out', t('校外')]];
export const MODES: Opts = [['offline', t('线下')], ['online', t('线上')], ['both', t('线上和线下')]];
export const LOADS: Opts = [['full', t('全职')], ['part', t('兼职')]];
export const ROSTER: Opts = [['on', t('编内')], ['off', t('非编')]];
export const nameOf = (o: Opts, k: string | null | undefined) => o.find(([x]) => x === k)?.[1];

export type SpanPart = 'school' | 'mode' | 'term' | 'rank' | 'unit' | 'post';
export type FillPart = 'school' | 'mode' | 'term';
export const PARTS: Record<SpanPart, string> = { school: t('学校身份'), mode: t('参与方式'), term: t('聘期'), rank: t('身份'), unit: t('研究单元'), post: t('岗位') };
export interface Now { person_id: string; org: string | null; dept: string | null; role: string | null; mentor: string | null; campus: 'in' | 'out' | null; mode: string | null; city: string | null; tz: string | null; load: string | null; roster: string | null; visiting: boolean | null; rank: string | null }
export interface Span { id: string; person_id: string; part: SpanPart; label: string | null; detail: string | null; start_on: string | null; end_on: string | null; voided: boolean; void_note: string | null; replaces: string | null; fields: Record<string, unknown> }
const dot = (...xs: (string | null | undefined | false)[]) => xs.filter(Boolean).join(' · ');
export const modeLine = (n?: Now) => dot(nameOf(MODES, n?.mode), nameOf(LOADS, n?.load), n?.city);
// 「校外 · 线上 · 兼职 · 上海」：没填的不占位；编内是常态，不写
export const nowLine = (n?: Now) => dot(nameOf(CAMPUS, n?.campus), modeLine(n), n?.roster === 'off' && nameOf(ROSTER, 'off'), n?.visiting && t('访问'));
export const orgLine = (n?: Now) => [n?.org, n?.dept].filter(Boolean).join(' ');
export const during = (s: Pick<Span, 'start_on' | 'end_on'>) => (!s.start_on && !s.end_on ? t('起始日不详') : t('{0} 至 {1}', { 0: s.start_on ? day(s.start_on) : t('起始日不详'), 1: s.end_on ? day(s.end_on) : t('今') }));
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
export const isNow = (s: Span, on = today()) => !s.voided && (!s.start_on || s.start_on.slice(0, 10) <= on) && (!s.end_on || s.end_on.slice(0, 10) >= on);
export const current = (spans: Span[] | undefined, part: SpanPart) => spans?.find((s) => s.part === part && isNow(s));

// 看得到的全部人的现在（名单）
export function useNow() {
  const q = useQuery(viewQuery<Now>('person_now'));
  const by = useMemo(() => q.data && new Map(q.data.map((n) => [n.person_id, n])), [q.data]);
  return { by, error: q.data ? undefined : q.error, reload: () => { void q.refetch(); } };
}
// 各段经过；给了编号只读这一个人的
export function useSpans(filter: { person_id?: string }, on = true) {
  const s = useQuery({ ...viewQuery<Span>('person_span', filter), enabled: on });
  return { spans: s.data, error: s.data ? undefined : s.error, reload: () => { if (on) void s.refetch(); } };
}

export type PersonPane = '' | 'spans' | 'units' | 'onboarding' | 'assess' | 'leave' | 'events' | 'form';
export type CandPane = '' | 'interview' | 'mail' | 'decision';
export const personHref = (id = '', pane: PersonPane = '') => `#/people${id ? `/${id}` : ''}${pane ? `/${pane}` : ''}`;
export const candHref = (id = '', pane: CandPane = '') => `#/recruit${id ? `/${id}` : ''}${pane ? `/${pane}` : ''}`;

export const APPLY_KINDS = ['博士', '直博', '学硕', '专硕', '预推免', '研究助理', '研究实习', '访问学者', '夏令营', '训练营', '其他'];
export const JOIN_KINDS: [string, string][] = [['phd', t('博士研究生')], ['postdoc', t('博士后')], ['ra', t('研究助理')], ['master', t('硕士研究生')], ['ri', t('研究实习生')], ['visitor', t('访问学生')]];
export const hit = (q: string, ...xs: (string | null | undefined)[]) => xs.some((x) => x?.toLowerCase().includes(q.trim().toLowerCase()));

// 状态：图形加文字，不靠颜色分
type Icon = typeof Circle;
const P_ICON: Record<string, Icon> = { pending: CircleAlert, ignored: CircleSlash, onboarding: CircleDashed, active: CircleDot, offroll: Circle, left: CircleMinus, leaving: LogOut };
const C_ICON: Record<string, Icon> = { new: Circle, interview: MessagesSquare, deciding: Hourglass, hired: CircleCheck, reject: CircleSlash, withdrawn: CircleMinus };
export function Mark({ kind, status, children, className }: { kind: 'person' | 'candidate'; status: string; children: ReactNode; className?: string }) {
  const I = (kind === 'person' ? P_ICON : C_ICON)[status] ?? Circle;
  return <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', className)}><I aria-hidden className="size-3.5 shrink-0" />{children}</span>;
}
export const PersonMark = ({ p }: { p: Pick<PersonRow, 'status' | 'status_label' | 'leaving' | 'away_since'> }) => (p.leaving
  ? <Mark kind="person" status="leaving">{t('离开办理中')}</Mark>
  : <Mark kind="person" status={p.status}>{p.away_since && p.status !== 'left' ? t('长期不在岗') : t(p.status_label)}</Mark>);

// 登记、修改档案的各项。学校身份、参与方式、聘期带起止日期，另有单子，不在这里填
type Base = Partial<NonNullable<PersonCard['person']>>;
export const personFields = (p?: Base): Field[] => [
  { name: 'name', label: t('姓名'), value: p?.name ?? '' },
  { name: 'joined', label: t('加入日期'), type: 'date', value: p?.joined_on?.slice(0, 10) ?? '', required: false },
  { name: 'no', label: t('编号'), value: p?.no ?? '', required: false },
  { name: 'edu', label: t('学历'), value: p?.edu ?? '', required: false },
  { name: 'direction', label: t('研究方向'), value: p?.direction ?? '', required: false },
  { name: 'note', label: t('备注'), type: 'area', value: p?.note ?? '', required: false }];
// 没传的会被清空：单子里没有的几格（旧的类别、学校、导师、工作方式）照原值传回去
export const personBody = (p: Base | null, status: string, v: Record<string, string>) => ({ id: p?.id ?? null, no: v.no || null, name: v.name, kind: p?.kind ?? null, status, joined: v.joined || null, left: v.left || p?.left_on || null,
  edu: v.edu || null, school: p?.school ?? null, direction: v.direction || null, mentor: p?.mentor ?? null, note: v.note || null, approver: null, work_mode: p?.work_mode ?? null });

// 登记、修改申请人的各项
export const candFields = (c?: Partial<NonNullable<CandCard['candidate']>>): Field[] => [
  { name: 'name', label: t('姓名'), value: c?.name ?? '' }, { name: 'apply_kind', label: t('申请类别'), options: APPLY_KINDS.map((k) => [k, t(k)]), value: c?.apply_kind ?? '学硕' },
  { name: 'email', label: t('邮箱'), value: c?.email ?? '', required: false }, { name: 'phone', label: t('电话'), value: c?.phone ?? '', required: false },
  { name: 'origin', label: t('学校、专业'), value: c?.origin ?? '', required: false },
  { name: 'edu', label: t('学历'), options: ['本科', '硕士', '博士', '其他'].map((k) => [k, t(k)]), value: c?.edu ?? '', required: false },
  { name: 'grad_time', label: t('毕业时间'), value: c?.grad_time ?? '', required: false }, { name: 'direction', label: t('研究方向'), value: c?.direction ?? '', required: false },
  { name: 'track', label: t('意向方向'), options: ['人文', '金融', '医疗', '认知'].map((k) => [k, t(k)]), value: c?.track ?? '', required: false },
  { name: 'source', label: t('来源（本人投递、老师推荐……）'), value: c?.source ?? '', required: false }, { name: 'resume_link', label: t('简历链接'), value: c?.resume_link ?? '', required: false },
  { name: 'pubs', label: t('发表与经历'), type: 'area', value: c?.pubs ?? '', required: false }, { name: 'email_text', label: t('邮件原文'), type: 'area', value: c?.email_text ?? '', required: false },
  { name: 'entered_on', label: t('录入日期'), type: 'date', value: c?.entered_on?.slice(0, 10) ?? '', required: false }];
export const candBody = (id: string | null, v: Record<string, string>) => ({ id, ...v, entered_on: v.entered_on || null });

// 表格上方的一个下拉筛选
export function Pick1({ label, all, value, onChange, options }: { label: string; all: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return <Select value={value || 'all'} onValueChange={(v) => onChange(v === 'all' ? '' : v)}>
    <SelectTrigger aria-label={label} className="h-8 w-auto shrink-0 gap-1"><SelectValue /></SelectTrigger>
    <SelectContent><SelectItem value="all">{all}</SelectItem>{options.map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select>;
}
