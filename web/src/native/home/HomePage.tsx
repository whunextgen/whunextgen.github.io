// 首页：任务面板（原生页面，shadcn/ui；0619，中心负责人 2026-12-14 审定第四版概念稿）。自上而下：
//   一、身份与三种币（头像角标是当前身份，进度条取培养路径的条件）；二、声望（八项属性雷达、本期涨幅、称号、连续全勤）；
//   三、主线任务（中心负责人布置的，分步、奖励、倒计时、逾期后果）；四、岗位（只给财务岗、人事岗、秘书岗、助理岗：本岗轮到本人的事）；
//   五、我的课题与研究单元（课题看钱，研究单元看迭代和研究单元任务）；六、任务（今日、本期、副本、学期、悬赏）；七、评价；八、结算（在办的钱，不含工资；代币）；九、今天已完成。
// 数据、接口、文字与改版前的 pages/MyHome.tsx 相同（同一组视图、同一批 rpc），只是界面换成 shadcn 的 Card、Tabs、Button、Progress、Sheet、Dialog、Sonner。
// 能当场办的（表决、附议、确认、核对、审批、领取）在卡片上直接办；要填表的从底部弹出（窄屏）或居中弹出（宽屏），办完还在首页。时间一律按北京时间。
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { cn } from 'cn';
import { readPresence, rpc, useViews, type BiweeklyReport, type BiweeklyStatus, type Me, type Milestone, type MyTodo, type PeoplePick, type PettyCash, type Presence, type Project, type Req, type ResearchUnit, type ResourceRequest, type UnitApply } from '../../api';
import { can, day, money, num, today } from '../../ui';
import type { PathPerson, PathTask } from '../../path';
import type { PersonAttr } from '../../growth';
import type { ApplyOpen, Query } from '../../iterate';
import type { ThesisUnit } from '../../mainTask';
import { actionsFor } from '../../pages/Requests';
import { ReportForm } from '../../pages/Biweekly';
import { centerQ } from '../../token';
import { unitHref, UNIT_STATUS } from '../../unitBasics';
import { researchHref, topicHref } from '../../nav';
import type { CalMark, TodayMine, UnitTask } from '../../pages/HomeMore';
import type { UnitProgress } from '../../unitProgress';
import { t } from '../../i18n';
import { Legacy } from '@/components/legacy';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ActDialog, Loading, Panel, notify } from '../kit';
import { ItemRow, None, ProgressMini, Radar, Reward, RoundStrip, SignInBar, TodayTab, TokenPanel, UnitTasks, Warn, n1, targetAct, type Act } from './parts';

type Row = Record<string, any>;
interface CoinMine { balance: string; price: string | null; nominal?: string; real?: string; real_frozen?: string }
interface Award { id: string; user_id: string; code: string; label: string; amount: string; q_start: string; note: string | null; created_at: string; project_id?: string | null; project_name?: string | null }
interface Gain { a_li: string; a_ju: string; a_ti: string; a_yong: string; d_yuan: string; d_heng: string; d_li: string; d_zhen: string }
interface TitleMine { code: string; seq: number; name: string; rule: string; earned: boolean }
interface Challenge { code: string; seq: number; title: string; detail: string | null; need: number; reward: string; progress: number }
interface Praise { id: string; from_user: string; from_name: string; to_user: string; to_name: string; virtue: 'yuan' | 'heng' | 'li' | 'zhen'; period_start: string; note: string | null; created_at: string }
interface TaskRule { code: string; label: string; amount: string }
interface Money { topic_id: string; code: string; name: string; year: number | null; fixed: string; used: string; actual: string }
interface Motion { id: string; ref_kind: string | null; ref_id: string | null; status: string; vote_until: string | null }
interface Bounty { id: string; title: string; type_label: string | null; coin: string | null; due_date: string | null; can_claim: boolean; status: string }
interface AssistItem { id: string; issue: number; title: string; url: string | null; user_id: string; due_at: string | null; finished_at: string | null; paused: boolean; hours_left: string | null; overdue_days: string | null; period_start: string }
interface AssistPeriod { user_id: string; period_start: string; due_n: number; ontime_n: number; rate: string | null; ended: boolean }

const RANKS: [string, string, string][] = [['intern', 'Intern', 'IN'], ['assistant', 'Assistant', 'RA'], ['researcher', 'Researcher', 'R'], ['rising_star', 'Rising Star', 'RS'], ['pi', 'PI', 'PI'], ['director', 'Director', 'D']];
const AXES: [string, string][] = [['li', t('理')], ['ju', t('据')], ['ti', t('体')], ['yong', t('用')]];
const VIRTUES: [Praise['virtue'], string, string][] = [['yuan', t('元'), t('指导')], ['heng', t('亨'), t('展示')], ['li', t('利'), t('协助')], ['zhen', t('贞'), t('守时')]];
const WEEK = [t('周日'), t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六')];
const OPEN_REQ = ['pending', 'committed', 'at_school', 'returned'];
// 期次两周一期，自 2026-11-23 起（与库里 token_period 同）
const P0 = Date.parse('2026-11-23T00:00:00Z');
export const periodStart = (d: string) => new Date(P0 + Math.floor((Date.parse(`${d}T00:00:00Z`) - P0) / (14 * 864e5)) * 14 * 864e5).toISOString().slice(0, 10);
const periodNo = (from: string, to: string) => Math.max(1, Math.floor((Date.parse(`${periodStart(to)}T00:00:00Z`) - Date.parse(`${periodStart(from)}T00:00:00Z`)) / (14 * 864e5)) + 1);
const bjDay = (v: string) => new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
const bjHM = (v: string) => new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(11, 16);
const daysTo = (d: string) => Math.round((Date.parse(`${day(d)}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 864e5);
// 截止时刻的倒计时：剩几天几小时，已过的写逾期几天
function left(at: string): { text: string; late: boolean } {
  const ms = Date.parse(at) - Date.now();
  if (ms < 0) return { text: t('已逾期 {0} 天', { 0: Math.ceil(-ms / 864e5) }), late: true };
  const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5);
  return { text: d > 0 ? t('剩 {0} 天 {1} 小时', { 0: d, 1: h }) : t('剩 {0} 小时', { 0: Math.max(h, 1) }), late: false };
}
const dueText = (at: string) => { const d = bjDay(at); return t('{0} {1} {2} 截止', { 0: d.slice(5), 1: WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()], 2: bjHM(at) }); };

// 待办里哪几类是岗位上的事：按本人担任的岗位归到岗位卡片，其余在「任务 · 本期」
type Post = 'finance' | 'hr' | 'secretary' | 'assist';
const POST_NAME: Record<Post, string> = { finance: t('财务岗'), hr: t('人事岗'), secretary: t('秘书岗'), assist: t('助理岗') };
const POST_KINDS: Record<Post, RegExp> = {
  finance: /^(req_(check|submit|buying|writeback|returned)|petty_(settle|overdue)|resource_(approve|fulfil)|card_|fund_|v_reimb_ask|i_school_reject|check_diff|purchase_draft|change_(confirm|record)|fixed_change|line_adjust|budget_issue_wait|year_(apply|reply|confirm|fix|summary)|payroll_check|labor_confirm|labor_returned)/,
  hr: /^(person_pending|labor_confirm|admission_|interview_calendar|mail_|join_no_unit$|rank_pay|handover_assign|i_personal_relink|i_mail_runner|contact_change)/,
  secretary: /^(outcome_check|tier_decide|site_|promotion_review|notice_return)/,
  assist: /^(f_gh_issue|f_assist_overdue$|assist_overdue)/,
};
// 待办做完能得的名义币：按任务发币规则
const KIND_COIN: Record<string, string> = { motion_vote: 'vote', motion_second: 'second', biweekly_open: 'biweekly', transcript_confirm: 'transcript', i_query_open: 'respond', query_draft: 'record_query', f_gh_issue: 'issue_ontime',
  unit_task_aldine: 'unit_aldine', unit_task_target: 'unit_target', unit_task_progress: 'snapshot', unit_task_ontime: 'unit_ontime' };

// 区块：标题、小字、右上角的链接
function Sec({ title, small, link, children, className }: { title: string; small?: ReactNode; link?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={cn('min-w-0', className)}>
    <div className="mb-2 flex items-baseline gap-2 px-0.5"><h2 className="text-[17px] font-semibold tracking-tight">{title}</h2>{small && <small className="min-w-0 truncate text-xs text-muted-foreground">{small}</small>}{link && <div className="ml-auto shrink-0 text-xs font-medium text-brand">{link}</div>}</div>
    {children}
  </section>;
}
const Box = ({ children, className }: { children: ReactNode; className?: string }) => <Card className={cn('gap-0 px-4 py-2 md:px-5', className)}>{children}</Card>;
const linkCls = 'hover:underline underline-offset-2';

type HomeTab = 'today' | 'turn' | 'side' | 'term' | 'bounty';
export function HomePage({ me, canUse = true, tab: tab0 = 'today' }: { me: Me; canUse?: boolean; tab?: HomeTab }) {
  const { data, error, reload } = useViews<{
    todos: MyTodo[]; people: PathPerson[]; ptasks: PathTask[]; coin: CoinMine[]; awards: Award[]; attrs: PersonAttr[]; gain: Gain[]; titles: TitleMine[]; ch: Challenge[];
    praise: Praise[]; pick: PeoplePick[]; ditems: Row[]; projects: Project[]; units: ResearchUnit[]; th: ThesisUnit[]; uapps: UnitApply[]; money: Money[];
    motions: Motion[]; queries: Query[]; bounty: Bounty[]; reqs: Req[]; petty: PettyCash[]; res: ResourceRequest[]; assist: AssistItem[]; aper: AssistPeriod[];
    bws: BiweeklyStatus[]; bwr: BiweeklyReport[]; ms: Milestone[]; rules: TaskRule[]; td: TodayMine[]; marks: CalMark[]; applyOpen: ApplyOpen[]; utask: UnitTask[]; uprog: UnitProgress[] }>({
    todos: ['my_todo'], people: ['path_person', { mine: 'true' }], ptasks: ['path_tracker', { mine: 'true' }], coin: ['coin_mine'], awards: ['coin_task_award', { user_id: me.id }],
    attrs: ['person_attr', { user_id: me.id }], gain: ['attr_gain_mine'], titles: ['title_mine'], ch: ['challenge_mine'], praise: ['praise_mine'], pick: ['people_pick'],
    ditems: ['director_task_item', { user_id: me.id }], projects: ['project'], units: ['research_unit', { mine: 'true' }], th: ['thesis_unit'],
    uapps: ['unit_apply'], money: ['topic_money_mine'], motions: ['council_motion', { ref_kind: 'unit' }], queries: ['query'], bounty: ['task', { status: 'unclaimed' }],
    reqs: ['request_live'], petty: ['petty_cash'], res: ['resource_request'], assist: ['assist_item', { user_id: me.id }], aper: ['assist_period', { user_id: me.id }],
    bws: ['biweekly_status'], bwr: ['biweekly_report'], ms: ['milestone'], rules: ['coin_task_rule'], td: ['today_mine'], marks: ['calendar_mark'], applyOpen: ['apply_open'], utask: ['unit_task'], uprog: ['unit_progress'] }, 'home-panel');
  const [presence, setPresence] = useState<Presence | null>(() => readPresence(me.id));
  // 登录即签到的结果：右上角提示几秒（Sonner）
  useEffect(() => {
    const on = (e: Event) => {
      const p = (e as CustomEvent<Presence>).detail; setPresence(p);
      notify.ok(t('已签到 · 连续 {0} 天', { 0: p.streak }) + (num(p.coins) > 0 ? t(' · +{0} 名义币（本期第 {1}/{2} 天）', { 0: n1(p.coins), 1: p.login_days ?? 1, 2: p.login_cap ?? 5 }) : '') + (p.meeting ? t(' · 已在「{0}」签到', { 0: p.meeting }) : ''));
      if (p.meeting || num(p.coins) > 0) reload();
    };
    window.addEventListener('fp-presence', on); return () => window.removeEventListener('fp-presence', on);
  }, [reload]);
  const [tab, setTab] = useState<HomeTab>(tab0);
  const [token, setToken] = useState(false);
  const [act, setAct] = useState<Act | null>(null);
  const [sheet, setSheet] = useState<{ title: string; body: ReactNode } | null>(null);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  if (!data) return <Loading error={error} rows={5} />;

  const now = today(), per = periodStart(now), q = centerQ();
  const run = async (key: string, a: Act) => {
    if (a.fields.length) { setAct(a); return; }
    setBusy(key);
    try { await a.run({}); notify.ok(t('已办：{0}', { 0: a.title })); reload(); } catch (e) { notify.err(e); }
    setBusy('');
  };
  const btns = (key: string, acts: Act[]) => acts.map((a, i) => (
    <Button key={i} size="sm" disabled={busy === key} onClick={() => run(key, a)}
      variant={a.danger ? 'destructive' : a.ok ? 'default' : a.ghost || i > 0 ? 'outline' : 'default'}
      className={cn(a.ok && !a.danger && 'bg-ok text-white hover:bg-ok/85')}>{a.label}</Button>));
  const toggle = (key: string) => setOpen((o) => { const m = new Set(o); if (m.has(key)) m.delete(key); else m.add(key); return m; });
  // 长列表先列前几条，其余点「展开」
  const fold = <T,>(key: string, xs: T[], n: number, row: (x: T, i: number) => ReactNode) => <>{(open.has(key) ? xs : xs.slice(0, n)).map(row)}
    {xs.length > n && <Button variant="ghost" size="sm" className="my-1 w-full text-muted-foreground" onClick={() => toggle(key)}>{open.has(key) ? t('收起') : t('展开其余 {0} 项', { 0: xs.length - n })}</Button>}</>;
  const rule = (code: string) => num(data.rules.find((r) => r.code === code)?.amount);

  // ---------- 一、身份与三种币 ----------
  const p = data.people.find((x) => x.mine);
  const rankAt = RANKS.findIndex(([k]) => k === p?.rank);
  const next = rankAt >= 0 && rankAt < RANKS.length - 1 ? RANKS[rankAt + 1][1] : null;
  const steps = data.ptasks.filter((x) => x.mine).sort((a, b) => a.seq - b.seq);
  const stepsDone = steps.filter((x) => x.status === 'done').length;
  const coin = data.coin[0];
  const price = num(coin?.price);
  const awards = data.awards.filter((a) => a.user_id === me.id);
  const perSum = awards.filter((a) => bjDay(a.created_at) >= per).reduce((s, a) => s + num(a.amount), 0);
  // 本季以库里记的季度为准（本期得的那几笔的季度），没有的按北京时间推算
  const qNow = awards.filter((a) => bjDay(a.created_at) >= per).map((a) => a.q_start.slice(0, 10)).sort().pop() ?? q;
  const qSum = awards.filter((a) => a.q_start.slice(0, 10) === qNow).reduce((s, a) => s + num(a.amount), 0);
  const waiting = new Set(data.uapps.filter((x) => x.proposed).map((x) => x.id));
  const myUnits = data.units.filter((u) => u.mine);
  const topicNames = data.money.map((m) => m.name);
  const signedLine = presence && presence.day === now ? t('今日已签到，连续 {0} 天', { 0: presence.streak }) : '';

  // 双周表从底部弹出原来的登记表（旧组件，放在 Legacy 容器里）
  const openBiweekly = (bw: BiweeklyStatus) => {
    const rows = data.bwr.filter((r) => r.project_id === bw.project_id).sort((a, b) => b.period_start.localeCompare(a.period_start));
    setSheet({ title: t('登记双周表：{0}', { 0: bw.unit_name }), body: <Legacy><ReportForm unit={bw} period={bw.period_start} cur={rows.find((r) => r.period_start === bw.period_start)} last={rows.find((r) => r.period_start < bw.period_start)}
      onSaved={() => { reload(); setTimeout(() => setSheet(null), 600); }} /></Legacy> });
  };

  // ---------- 三、主线任务 ----------
  const dOpen = data.ditems.filter((r) => r.user_id === me.id && (r.status === 'open' || r.status === 'overdue')).sort((a, b) => String(a.due_at).localeCompare(String(b.due_at)));
  const myThesis = data.th.find((x) => x.owner_id === me.id);
  const ownUnits = data.projects.filter((u) => u.layer === 'paper' && u.owner_id === me.id && u.unit_status !== 'ended');
  const quest = (r: Row) => {
    const coins = num(r.coins);
    type Step = { text: string; done: boolean; reward?: number };
    let st: Step[] = [], go: ReactNode = null;
    if (r.cond === 'thesis_unit') {
      const applied = ownUnits.length > 0, active = ownUnits.find((u) => u.unit_status === 'active' && !waiting.has(u.id));
      st = [{ text: t('在所挂课题下申请研究单元'), done: applied }, { text: t('课题负责人同意，联席会议表决通过'), done: !!active }, { text: t('标记为本人的毕业论文研究单元'), done: !!myThesis, reward: coins }];
      go = !applied ? <a className={buttonVariants({ size: 'sm' })} href={researchHref('apply', 'new')}>{t('去申请')}</a>
        : active && !myThesis ? <Button size="sm" disabled={busy === r.id} onClick={() => run(r.id, { label: '', title: t('标记毕业论文研究单元'), fields: [], run: () => rpc('set_unit_thesis', { unit: active.id, on: true }) })}>{t('标记「{0}」', { 0: active.name })}</Button> : null;
    } else if (r.cond === 'thesis_biweekly') {
      const bw = data.bws.find((b) => b.project_id === r.project_id);
      st = [{ text: t('本期双周表（{0}）', { 0: r.project_name ?? t('毕业论文研究单元') }), done: false, reward: coins || rule('biweekly') }];
      go = bw?.can_fill && bw.open ? <Button size="sm" onClick={() => openBiweekly(bw)}>{t('登记')}</Button> : r.project_id ? <a className={buttonVariants({ size: 'sm', variant: 'outline' })} href={unitHref(r.project_id, 'biweekly')}>{t('查看')}</a> : null;
    } else st = [{ text: r.title, done: false, reward: coins }];
    const cur = st.findIndex((s) => !s.done);
    const due = r.due_at ? left(r.due_at) : null;
    return <Card key={r.id} className="relative gap-3 overflow-hidden border-l-4 border-l-brand px-4 py-4 md:px-5">
      <span className="w-fit rounded-md bg-brand px-2 py-0.5 text-[11px] font-semibold tracking-wide text-white">{t('主线')}{r.cond === 'thesis_unit' || r.cond === 'thesis_biweekly' ? t(' · 毕业论文') : ''}</span>
      <h3 className="text-base font-semibold leading-snug">{r.title}</h3>
      <ol className="space-y-1.5">{st.map((s, i) => <li key={i} className={cn('flex items-center gap-2 text-sm', s.done && 'text-muted-foreground line-through decoration-muted-foreground/40', i === cur && 'font-medium')}>
        <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px]', s.done && 'border-ok bg-ok text-white', i === cur && 'border-brand text-brand')}>{s.done ? <Check className="size-3" /> : i + 1}</span>
        <span className="min-w-0 flex-1">{s.text}</span>{s.reward ? <Reward v={`+${n1(s.reward)}`} /> : null}</li>)}</ol>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {due && <span className={cn('text-sm font-semibold tabular-nums', due.late ? 'text-bad' : 'text-foreground')}>{due.text}<small className="ml-2 text-xs font-normal text-muted-foreground">{dueText(r.due_at)}{t('（北京时间）')}</small></span>}{go}
      </div>
      {(r.overdue ?? 'meet') === 'meet' && <Warn>{r.status === 'overdue' ? t('已逾期：中心负责人将约本人一对一面谈，跟进进度（不扣名义币）。') : t('逾期未完成的，将自动约与中心负责人一对一面谈。')}</Warn>}
    </Card>;
  };

  // ---------- 待办：岗位与本期 ----------
  const posts: Post[] = me.role === 'director' ? [] : ([
    (me.role === 'finance' || can(me, 'request.process', 'ledger.post')) && 'finance',
    can(me, 'hr.manage') && 'hr',
    can(me, 'budget.evaluate') && 'secretary',
    (data.aper.length > 0 || data.assist.length > 0) && 'assist',
  ].filter(Boolean) as Post[]);
  const postOf = (x: MyTodo): Post | null => posts.find((k) => POST_KINDS[k].test(x.kind)) ?? null;
  const reqOf = (id: string | null) => data.reqs.find((r) => r.id === id);
  const pettyOf = (id: string | null) => data.petty.find((r) => r.id === id);
  // 每一类待办能当场办的动作；办不了的给一个去办理的链接
  const actsOf = (x: MyTodo): Act[] => {
    const id = x.obj_id ?? '';
    switch (x.kind) {
      case 'motion_vote': return [{ label: t('赞成'), ok: true, title: t('赞成：{0}', { 0: x.title }), fields: [], run: () => rpc('cast_vote', { id, choice: 'yes' }) },
        { label: t('反对'), ghost: true, title: t('反对：{0}', { 0: x.title }), fields: [], run: () => rpc('cast_vote', { id, choice: 'no' }) },
        { label: t('弃权'), ghost: true, title: t('弃权：{0}', { 0: x.title }), fields: [], run: () => rpc('cast_vote', { id, choice: 'abstain' }) }];
      case 'motion_second': return [{ label: t('附议'), title: t('附议：{0}', { 0: x.title }), fields: [], run: () => rpc('second_motion', { id }) }];
      case 'labor_confirm': return [{ label: t('确认'), ok: true, title: t('确认劳务'), fields: [], run: () => rpc('decide_labor', { id, ok: true, note: null }) },
        { label: t('退回'), ghost: true, title: t('退回劳务'), hint: x.title, fields: [{ name: 'note', label: t('退回原因') }], run: (v) => rpc('decide_labor', { id, ok: false, note: v.note }) }];
      case 'outcome_check': return [{ label: t('核对无误'), ok: true, title: t('成果核对'), fields: [], run: () => rpc('check_outcome', { id, ok: true, note: null }) },
        { label: t('不符'), ghost: true, title: t('成果不符'), hint: x.title, fields: [{ name: 'note', label: t('不属实或不符合的原因') }], run: (v) => rpc('check_outcome', { id, ok: false, note: v.note }) }];
      case 'transcript_confirm': { const ev = x.link.match(/#\/live\/([0-9a-f-]{36})/)?.[1];
        return ev ? [{ label: t('核对完毕'), title: t('逐字稿核对完毕'), fields: [], run: () => rpc('confirm_transcript', { event: ev }) }] : []; }
      case 'petty_approve': return [{ label: t('批准'), ok: true, title: t('批准备用金'), fields: [], run: () => rpc('decide_petty_cash', { id, action: 'approve', note: null }) },
        { label: t('驳回'), ghost: true, title: t('驳回备用金'), hint: x.title, fields: [{ name: 'note', label: t('驳回原因') }], run: (v) => rpc('decide_petty_cash', { id, action: 'reject', note: v.note }) }];
      case 'petty_settle': { const r = pettyOf(id); if (!r) return [];
        return [{ label: t('核销'), ghost: true, title: t('核销备用金：{0}，领用 {1}', { 0: r.requester_name, 1: money(r.amount) }),
          hint: t('预算行：{0} {1}。填写凭票据实际支出的金额，未使用部分视为退回。实际支出须对应同一预算行上一笔已批准的支出申请，全额退回的无需选择。', { 0: r.project_code ?? '', 1: r.line_purpose ?? '' }),
          fields: [{ name: 'spent', label: t('实际支出（元）'), type: 'number', value: String(num(r.amount)) }, { name: 'settled_on', label: t('核销日'), type: 'date', value: now },
            { name: 'request_id', label: t('对应支出申请（实际支出大于 0 时必选）'), required: false, options: data.reqs.filter((y) => y.budget_line_id === r.budget_line_id && ['committed', 'at_school', 'posted'].includes(y.status)).slice(0, 60).map((y): [string, string] => [y.id, `${day(y.created_at)} ${y.title} ${money(y.amount)}`]) },
            { name: 'note', label: t('说明'), required: false }],
          run: (v) => rpc('settle_petty_cash', { id, spent: v.spent, settled_on: v.settled_on, note: v.note || null, request_id: v.request_id || null }) }]; }
      case 'f_task_claim': return [{ label: t('领取'), title: t('领取任务'), fields: [], run: () => rpc('claim_task', { id }) }];
      case 'unit_task_target': { const u = data.utask.find((y) => y.project_id === id && y.code === 'target'); const pj = data.projects.find((y) => y.id === id);
        return [{ ...targetAct(id, pj?.name ?? '', u?.target_venue ?? null, u?.target_due ?? null), label: t('设定') }]; }
      case 'req_confirm': case 'req_check': case 'req_approve': case 'req_over': { const r = reqOf(id); if (!r) return [];
        const keep = [t('确认'), t('不同意'), t('核对通过'), t('退回'), t('批准'), t('驳回')];
        return actionsFor(me, r, []).filter((a) => keep.includes(a.label)).map((a, i): Act => ({ ...a, label: a.label === t('核对通过') ? t('通过') : a.label, ok: i === 0, ghost: i > 0 })); }
    }
    return [];
  };
  const goBtn = (x: MyTodo) => {
    if (x.kind === 'biweekly_open' && x.obj_id) { const bw = data.bws.find((b) => b.project_id === x.obj_id); if (bw?.can_fill) return <Button size="sm" onClick={() => openBiweekly(bw)}>{t('填写')}</Button>; }
    return <a className={buttonVariants({ size: 'sm', variant: 'outline' })} href={x.link}>{x.go}</a>;
  };
  const late = (x: MyTodo) => x.tone === 'bad' || (!!x.due && day(x.due) < now);
  // 待办标题一行写完：双周表逾期的只写「双周表 · 单元名」和逾期天数，原来的整段说明放进「详情」
  const shortOf = (x: MyTodo): { title: string; lateDays: number | null } => {
    if (/^biweekly_(late|open)$/.test(x.kind)) {
      const name = data.projects.find((u) => u.id === x.obj_id)?.name ?? x.title.split(/\s|本期/)[0];
      const d = x.kind === 'biweekly_late' ? Math.max(1, -daysTo(periodStart(now))) : null;
      return { title: t('双周表 · {0}', { 0: name }), lateDays: d };
    }
    return { title: x.title, lateDays: x.due && day(x.due) < now ? -daysTo(x.due) : null };
  };
  const todoRow = (x: MyTodo, i: number) => {
    const key = `${x.kind}:${x.obj_id ?? i}`, acts = actsOf(x), coinRule = KIND_COIN[x.kind];
    const rw = coinRule ? rule(coinRule) : 0;
    const sh = shortOf(x), long = sh.title !== x.title || x.title.length > 36;
    const sub = [sh.title !== x.title ? '' : x.tag, x.due && sh.lateDays == null ? t('{0} 截止', { 0: day(x.due).slice(5) }) : ''].filter(Boolean).join(' · ');
    return <ItemRow key={key} href={x.link} title={<span title={x.title}>{sh.title}</span>} late={late(x) || !!sh.lateDays} wrap={acts.length >= 3}
      sub={<>{sh.lateDays ? <span className="font-medium text-bad">{t('逾期 {0} 天', { 0: sh.lateDays })}</span> : null}{sh.lateDays && sub ? ' · ' : ''}{sub}{rw > 0 && <> · <Reward v={`+${n1(rw)}`} /></>}
        {long && <> · <button type="button" className="text-brand underline-offset-2 hover:underline" onClick={() => setSheet({ title: sh.title, body: <div className="space-y-4 text-sm"><p>{x.title}</p><a className={buttonVariants()} href={x.link}>{x.go}</a></div> })}>{t('详情')}</button></>}</>}
      op={acts.length ? btns(key, acts) : goBtn(x)} />;
  };
  const todos = data.todos.filter((x) => !x.kind.startsWith('w_dtask'));
  const byPost = new Map<Post, MyTodo[]>();
  const turn: MyTodo[] = [];
  for (const x of todos) { const k = postOf(x); if (k) byPost.set(k, [...(byPost.get(k) ?? []), x]); else turn.push(x); }
  turn.sort((a, b) => Number(late(b)) - Number(late(a)) || (a.due ?? '9').localeCompare(b.due ?? '9') || a.sort - b.sort);

  // 助理岗：本期按期率和未完成的指派议题
  const aNow = data.aper.filter((x) => x.user_id === me.id).sort((a, b) => b.period_start.localeCompare(a.period_start))[0];
  const aOpen = data.assist.filter((x) => x.user_id === me.id && !x.finished_at).sort((a, b) => String(a.due_at).localeCompare(String(b.due_at)));
  const postCard = (k: Post) => {
    const xs = byPost.get(k) ?? [];
    const cnt = (re: RegExp) => xs.filter((x) => re.test(x.kind)).length;
    const head = k === 'assist' ? (aNow?.rate != null ? t('按期率 {0}% · 本期', { 0: Math.round(num(aNow.rate) * 100) }) : t('本期还没有到期的议题'))
      : k === 'finance' ? [cnt(/^req_check/) && t('{0} 笔待核对', { 0: cnt(/^req_check/) }), cnt(/^petty_settle/) && t('{0} 笔待核销', { 0: cnt(/^petty_settle/) }), t('共 {0} 项', { 0: xs.length })].filter(Boolean).join(' · ')
      : t('{0} 项', { 0: xs.length });
    // 逾期的排在前面，其余按截止日
    const rows = xs.filter((x) => !(k === 'assist' && x.kind === 'f_gh_issue' && aOpen.length))
      .map((x, i) => ({ x, i })).sort((a, b) => Number(late(b.x)) - Number(late(a.x)) || (a.x.due ?? '9').localeCompare(b.x.due ?? '9') || a.i - b.i).map((r) => r.x);
    return <Box key={k} className="mb-3">
      <div className="flex items-baseline justify-between gap-2 border-b py-2"><b className="font-semibold">{POST_NAME[k]}</b><span className="text-xs text-muted-foreground">{head}</span></div>
      {k === 'assist' && aOpen.map((a) => { const hl = num(a.hours_left), od = num(a.overdue_days);
        return <ItemRow key={a.id} late={od > 0} title={t('议题 #{0}：{1}', { 0: a.issue, 1: a.title })}
          sub={<>{a.paused ? t('等待审查，计时暂停') : od > 0 ? t('已逾期 {0} 天', { 0: Math.ceil(od) }) : t('剩 {0} 小时', { 0: Math.max(1, Math.round(hl)) })} · <Reward v={t('按期 +{0}', { 0: n1(rule('issue_ontime')) })} /></>}
          op={<a className={buttonVariants({ size: 'sm' })} href={a.url ?? '#/tasks/rotation'} target={a.url ? '_blank' : undefined} rel="noreferrer">{t('去处理')}</a>} />; })}
      {fold(`post:${k}`, rows, 5, (x, i) => {
        const r = x.obj_kind === 'request' ? reqOf(x.obj_id) : undefined;
        if (!r) return todoRow(x, i);
        const a = actsOf(x);
        return <ItemRow key={r.id} href={`#/req/${r.id}`} title={`${r.title} · ¥${money(r.amount)}`} sub={[x.tag, r.project_name, r.code].filter(Boolean).join(' · ')}
          op={a.length ? btns(`r:${r.id}`, a) : <a className={buttonVariants({ size: 'sm', variant: 'outline' })} href={x.link}>{x.go}</a>} />;
      })}
      {rows.length === 0 && !(k === 'assist' && aOpen.length) && <None>{t('本岗暂时没有轮到本人的事。')}</None>}
    </Box>;
  };

  // ---------- 五、课题与研究单元 ----------
  const thesisIds = new Set(data.th.map((x) => x.id));
  const unitStart = (id: string) => { const a = data.uapps.find((x) => x.id === id); return a ? day(a.minutes_on ?? a.checked_at ?? a.applied_at) : null; };
  const nextMs = (id: string) => data.ms.filter((m) => m.project_id === id && m.on_date && day(m.on_date) >= now).sort((a, b) => String(a.on_date).localeCompare(String(b.on_date)))[0];
  const myReqs = data.reqs.filter((r) => r.requested_by === me.id && OPEN_REQ.includes(r.status)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const famOf = (topic: string) => new Set([topic, ...data.projects.filter((u) => u.parent_id === topic).map((u) => u.id)]);
  const pending = data.uapps.filter((a) => a.proposed && (a.owner_id === me.id || String(a.member_ids ?? '').includes(me.id)));
  const unitCards = myUnits.filter((u) => u.unit_status !== 'applying' && !waiting.has(u.id)).sort((a, b) => Number(thesisIds.has(b.id)) - Number(thesisIds.has(a.id)) || a.code.localeCompare(b.code));
  const topicCards = [...data.money].sort((a, b) => a.code.localeCompare(b.code));

  // ---------- 六、任务 ----------
  const side = data.queries.filter((x) => x.status === 'open' && x.in_team);
  const term = [...data.ch].sort((a, b) => a.seq - b.seq);
  const termDone = term.filter((c) => c.progress >= c.need).length;
  const bounty = data.bounty.filter((x) => x.can_claim);
  const lateN = turn.filter(late).length;
  const td = data.td[0];
  const todayDone = td ? [td.rev_done, td.push_done, td.review_done].filter(Boolean).length : 0;

  // ---------- 七、评价 ----------
  const got = data.praise.filter((x) => x.to_user === me.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4);
  const gaveList = data.praise.filter((x) => x.from_user === me.id && x.period_start === per);
  const gaveNow = gaveList.length;
  const people = data.pick.filter((x) => x.id !== me.id).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, x.name]);
  const praiseAct: Act = { label: t('嘉许'), title: t('嘉许同伴'), hint: t('每期至多给出两次，本期尚可给出 {0} 次。记入对方的元、亨、利、贞中的一项。', { 0: Math.max(0, 2 - gaveNow) }),
    fields: [{ name: 'to', label: t('嘉许谁'), options: people }, { name: 'virtue', label: t('记入'), options: VIRTUES.map(([k, g, w]): [string, string] => [k, `${g} · ${w}`]) }, { name: 'note', label: t('为什么'), required: false }],
    run: (v) => rpc('give_praise', { to: v.to, virtue: v.virtue, note: v.note || null }) };
  // 阶段稿评审：本人所在研究单元最近一次阶段稿上记入的质疑，按理据体用计数（共几条、已回应几条）
  const reviews = myUnits.map((u) => {
    const qs = data.queries.filter((x) => x.project_id === u.id && !x.parent_id); if (!qs.length) return null;
    const seq = Math.max(...qs.map((x) => x.snapshot_seq ?? 0)); const cur = qs.filter((x) => (x.snapshot_seq ?? 0) === seq);
    return { u, seq, axes: AXES.map(([k, g]) => ({ k, g, n: cur.filter((x) => x.axis === k).length, done: cur.filter((x) => x.axis === k && x.status === 'resolved').length })),
      last: [...cur].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))[0] };
  }).filter((x): x is NonNullable<typeof x> => !!x);

  // ---------- 八、结算：在办的钱（不含工资） ----------
  const myPetty = data.petty.filter((r) => r.requested_by === me.id && (r.status === 'pending' || r.status === 'approved'));
  const myRes = data.res.filter((r) => r.requested_by === me.id && ['pending', 'reviewed', 'approved'].includes(r.status));
  // 按走到哪一步分组：每组一行写步名、笔数、合计，下面列各笔
  const REQ_STEP: Record<string, string> = { confirm: t('待负责人确认'), check: t('待财务核对'), director: t('待中心负责人批准') };
  const reqStep = (r: Req) => r.status === 'pending' ? (REQ_STEP[r.step ?? ''] ?? t('待审批')) : r.status === 'committed' ? t('已核对，待提交学校') : r.status === 'at_school' ? t('学校审核中') : t('被退回，待修改');
  type MItem = { el: ReactNode; amt: number };
  const mg = new Map<string, MItem[]>();
  const put = (step: string, it: MItem) => mg.set(step, [...(mg.get(step) ?? []), it]);
  const mrow = (key: string, href: string, label: ReactNode, v: ReactNode) => <a key={key} href={href} className="flex items-center justify-between gap-3 py-1.5 text-sm hover:text-brand"><span className="min-w-0 truncate">{label}</span><b className="shrink-0 font-semibold tabular-nums">{v}</b></a>;
  for (const r of myReqs) put(reqStep(r), { amt: num(r.amount), el: mrow(r.id, `#/req/${r.id}`, r.title, `¥${money(r.amount)}`) });
  for (const r of myPetty) put(r.status === 'pending' ? t('备用金待批准') : t('备用金待核销'), { amt: num(r.amount), el: mrow(r.id, `#/petty/${r.id}`, t('备用金：{0}', { 0: r.purpose }), `¥${money(r.amount)}`) });
  for (const r of myRes) put(r.status === 'pending' ? t('资源申领待批示') : r.status === 'reviewed' ? t('资源申领待批准') : t('资源申领待分发'), { amt: 0, el: mrow(r.id, '#/resource', t('资源申领：{0}', { 0: r.resource_name ?? t('资源') }), `${n1(r.amount)}${r.unit ?? ''}`) });
  const moneyGroups = [...mg].map(([step, items]) => ({ step, items, sum: items.reduce((s, x) => s + x.amt, 0) }));
  const moneyN = myReqs.length + myPetty.length + myRes.length;

  // ---------- 九、今天已完成 ----------
  const doneToday = awards.filter((a) => bjDay(a.created_at) === now).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const todaySum = doneToday.reduce((s, a) => s + num(a.amount), 0);
  // 同一件事做了几次的并成一行：联席会议表决 ×5 +20
  const doneGroups: { label: string; n: number; sum: number }[] = [];
  for (const a of [...doneToday].reverse()) {
    const label = (a.note && a.note !== a.label ? a.note : a.label).replace(/\s+\d{2}-\d{2}$/, '');
    const g = doneGroups.find((y) => y.label === label);
    if (g) { g.n++; g.sum += num(a.amount); } else doneGroups.push({ label, n: 1, sum: num(a.amount) });
  }

  // ---------- 二、声望 ----------
  const attr = data.attrs.find((a) => a.user_id === me.id);
  const gain = data.gain[0];
  const vals = attr ? [attr.a_li, attr.a_ju, attr.a_ti, attr.a_yong, attr.d_yuan, attr.d_heng, attr.d_li, attr.d_zhen].map(num) : [];
  const gains = gain ? [gain.a_li, gain.a_ju, gain.a_ti, gain.a_yong, gain.d_yuan, gain.d_heng, gain.d_li, gain.d_zhen].map(num) : [0, 0, 0, 0, 0, 0, 0, 0];
  const gainSum = gains.reduce((s, x) => s + x, 0);
  const streak = attr?.streak ?? 0;

  // 声望：窄屏在身份下面；宽屏放进身份一栏的右边（概念稿）
  const repSec = <Sec title={t('声望')} small={t('八项属性 · 全中心可见 · 只增不减')} link={<span className={gainSum > 0 ? 'text-ok' : 'font-normal text-muted-foreground'}>{gainSum > 0 ? t('本期 +{0}', { 0: n1(gainSum) }) : t('本期还没有涨')}</span>}>
    <Card className="gap-3 px-4 py-4 md:px-5">
      {attr ? <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
        <Radar vals={vals} />
        <div className="min-w-[200px] flex-1 space-y-2.5">{([[t('文章 · 回应质疑所得'), 0], [t('德行 · 嘉许与守时'), 4]] as const).map(([cap, o]) => <div key={o}>
          <small className="mb-1 block text-xs text-muted-foreground">{cap}</small>
          <div className="grid grid-cols-4 gap-1.5">{[0, 1, 2, 3].map((i) => { const k = o + i; return <span key={k} className="flex flex-col items-center rounded-lg bg-muted py-1.5">
            <i className="text-xs not-italic text-muted-foreground">{k < 4 ? AXES[k][1] : VIRTUES[k - 4][1]}</i><b className="text-lg font-semibold leading-tight tabular-nums">{n1(vals[k])}</b>
            <em className="h-3.5 text-[11px] not-italic leading-none text-ok">{gains[k] > 0 ? `+${n1(gains[k])}` : ''}</em></span>; })}</div></div>)}</div>
      </div> : <None>{t('属性在本人有在岗档案后显示。')}</None>}
      <div className="flex flex-wrap items-center gap-1.5 border-t pt-3">
        <span className="mr-1 text-xs text-muted-foreground">{t('称号')}</span>
        {[...data.titles].sort((a, b) => Number(b.earned) - Number(a.earned) || a.seq - b.seq).map((x) => { const c = data.ch.find((y) => y.code === x.code);
          return <Tooltip key={x.code}><TooltipTrigger asChild><span tabIndex={0} className={cn('rounded-full border px-2.5 py-0.5 text-xs', x.earned ? 'border-gold bg-gold/15 font-semibold text-foreground' : 'text-muted-foreground')}>
            {x.name}{!x.earned && c ? t('（{0}/{1}）', { 0: c.progress, 1: c.need }) : ''}</span></TooltipTrigger><TooltipContent>{x.rule}</TooltipContent></Tooltip>; })}
        <span className="ml-auto text-xs text-muted-foreground">{t('连续全勤')} <b className="text-foreground">{streak}</b> {t('期')}{streak > 0 ? t(' · 贞 +{0}%', { 0: streak * 10 }) : ''}</span>
      </div>
    </Card>
  </Sec>;

  const coinBtn = (k: string, v: ReactNode, e: ReactNode, tone: string) => (
    <button type="button" onClick={() => setToken(true)} className="min-w-0 rounded-xl border bg-card px-3 py-2.5 text-left transition-colors hover:border-brand/40 hover:bg-brand-soft/40">
      <small className="block truncate text-xs text-muted-foreground">{k}</small>
      <b className={cn('block truncate text-2xl font-bold leading-tight tracking-tight tabular-nums md:text-[28px]', tone)}>{v}</b>{e ? <em className="block truncate text-[11px] not-italic text-muted-foreground">{e}</em> : <em className="block text-[11px]">&nbsp;</em>}
    </button>
  );
  const tabs: [HomeTab, string, string][] = [['today', t('今日'), `${todayDone}/3`], ['turn', t('本期'), String(turn.length)], ['side', t('副本'), String(side.length)], ['term', t('学期'), `${termDone}/${term.length}`], ['bounty', t('悬赏'), String(bounty.length)]];

  return <div className="space-y-5 pt-4 pb-6">
    {/* 一、身份与三种币（宽屏右边是声望） */}
    <header className="grid gap-5 rounded-2xl border bg-gradient-to-br from-card to-muted/70 p-4 md:p-6 min-[1000px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <div className="flex items-start gap-4">
          <div className="relative size-16 shrink-0 md:size-20">
            <div className="flex size-full items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br from-brand to-[color-mix(in_srgb,var(--brand)_70%,black)] text-2xl font-bold text-white shadow-md md:text-3xl">
              {me.avatar_url ? <img src={me.avatar_url} alt="" referrerPolicy="no-referrer" className="size-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : me.name.slice(0, 1)}
            </div>
            {rankAt >= 0 && <i className="absolute -right-1.5 -bottom-1.5 rounded-md bg-foreground px-1.5 py-0.5 font-mono text-[11px] font-semibold not-italic text-background ring-2 ring-card">{RANKS[rankAt][2]}</i>}
          </div>
          <div className="min-w-0">
            <b className="block text-xl font-bold tracking-tight md:text-2xl">{me.name}</b>
            <small className="mt-0.5 block text-[13px] leading-relaxed text-muted-foreground">{[p?.rank_label, topicNames.join(t('、')), t('中心第 {0} 期', { 0: periodNo('2026-11-23', now) }), signedLine].filter(Boolean).join(' · ')}</small>
          </div>
        </div>
        {p && (p.rank === 'director' ? <p className="text-sm text-muted-foreground">{t('Director 是培养路径的终点。')}</p> : <a href="#/path" className="block space-y-1.5 rounded-xl hover:opacity-85">
          <div className="flex items-baseline justify-between gap-2 text-sm"><span className="min-w-0 truncate">{next ? t('距 {0}', { 0: next }) : t('培养路径')}{steps.length > 0 && <em className="hidden text-xs not-italic text-muted-foreground md:inline">{t('：')}{steps.map((s) => `${s.title}${s.status === 'done' ? ' ✓' : ''}`).join(' · ')}</em>}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{t('{0} / {1} 项', { 0: stepsDone, 1: steps.length })}</span></div>
          <Progress value={steps.length ? Math.round((stepsDone / steps.length) * 100) : 0} className="h-2" />
        </a>)}
        <div className="grid grid-cols-3 gap-2">
          {coinBtn(t('本期名义币'), n1(perSum), t('/ 季 {0}', { 0: n1(qSum) }), 'text-brand')}
          {coinBtn(t('实际币'), n1(coin?.real), t('不过期'), 'text-foreground')}
          {coinBtn(t('可换卡时'), price > 0 ? n1(num(coin?.real) / price) : '—', t('卡时'), 'text-gold')}
        </div>
        <SignInBar onDone={reload} />
      </div>
      <div className="hidden min-w-0 min-[1000px]:block">{repSec}</div>
    </header>
    <RoundStrip per={td?.period_start ?? per} marks={data.marks} />
    <div className="min-[1000px]:hidden">{repSec}</div>

    <div className="grid gap-5 min-[1000px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] min-[1000px]:items-start">
      <div className="min-w-0 space-y-5">
        {dOpen.length > 0 && <Sec title={t('主线任务')} small={t('中心负责人布置')} link={<a className={linkCls} href="#/tasks/main">{t('全部 ›')}</a>}><div className="space-y-3">{dOpen.map(quest)}</div></Sec>}
        {posts.length > 0 && <Sec title={t('岗位')} small={t('{0} · 在这里直接办', { 0: posts.map((k) => POST_NAME[k]).join(' · ') })}>{posts.map(postCard)}</Sec>}
        {(unitCards.length + topicCards.length + pending.length) > 0 && <Sec title={t('我的课题与研究单元')} small={t('{0} 个课题 · {1} 个研究单元', { 0: topicCards.length, 1: unitCards.length + pending.length })} link={<a className={linkCls} href={researchHref()}>{t('全部 ›')}</a>}>
          <div className="grid gap-3 sm:grid-cols-2">
            {topicCards.map((m) => { const pj = data.projects.find((x) => x.id === m.topic_id); const fam = famOf(m.topic_id);
              const mineN = myReqs.filter((r) => r.project_id && fam.has(r.project_id)).length; const fixed = num(m.fixed), used = num(m.used);
              const kids = data.projects.filter((u) => u.parent_id === m.topic_id && u.layer === 'paper' && u.active && !waiting.has(u.id)).length;
              return <a key={m.topic_id} href={topicHref(m.topic_id)} className="group flex flex-col gap-2 rounded-xl border border-l-4 border-l-gold bg-card px-4 py-3 transition-colors hover:border-brand/40">
                <span className="text-[11px] text-muted-foreground">{t('课题')} · {pj?.owner_id === me.id ? t('负责人') : t('成员')}</span>
                <b className="font-semibold leading-snug group-hover:text-brand">{m.name}</b>
                <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground"><span className="rounded bg-muted px-1.5">{t('进行中')}</span>{pj?.owner_name && <span>{t('负责人：{0}', { 0: pj.owner_name })}</span>}</div>
                <div className="space-y-1 text-xs">{fixed > 0 ? t('{0} 年度经费 已用 {1}%', { 0: m.year, 1: Math.round((used / fixed) * 100) }) : t('本年度经费尚未核定')}<Progress value={fixed > 0 ? Math.min(100, Math.round((used / fixed) * 100)) : 0} className="h-1.5" /></div>
                <div className="mt-auto flex justify-between border-t pt-2 text-xs text-muted-foreground"><span>{mineN ? t('我在办 {0} 笔支出', { 0: mineN }) : t('我没有在办的支出')}</span><span>{t('名下 {0} 个单元', { 0: kids })}</span></div></a>; })}
            {unitCards.map((u) => { const role = u.owner_id === me.id ? t('负责人') : t('合作者'); const start = unitStart(u.id); const ms = nextMs(u.id);
              const bw = data.bws.find((b) => b.project_id === u.id); const earned = awards.filter((a) => a.project_id === u.id && bjDay(a.created_at) >= per).reduce((s, a) => s + num(a.amount), 0);
              const up = data.uprog.find((x) => x.project_id === u.id);
              const stalled = data.utask.some((x) => x.project_id === u.id && x.code === 'stall' && x.missed) || (!!up && up.stall !== 'active');
              const chip = (ok: boolean, text: string) => <span className={cn('rounded px-1.5', ok ? 'bg-ok/10 text-ok' : 'bg-muted')}>{text}</span>;
              return <div key={u.id} className={cn('flex flex-col gap-1.5 rounded-xl border border-l-4 border-l-brand bg-card px-4 py-3', stalled && 'border-l-bad bg-bad/5')}>
                <span className="text-[11px] text-muted-foreground">{t('研究单元')} · {role}{thesisIds.has(u.id) ? t(' · 毕业论文') : ''}</span>
                <a href={unitHref(u.id)} className="font-semibold leading-snug hover:text-brand">{u.name}</a>
                <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                  <span className="rounded bg-muted px-1.5">{UNIT_STATUS[u.unit_status] ?? ''}</span>{start && <span>{t('第 {0} 期', { 0: periodNo(start, now) })}</span>}
                  {u.biweekly_in ? chip(true, t('双周表 ✓')) : bw?.can_fill && bw.open ? <button type="button" className="rounded bg-brand px-1.5 font-medium text-white" onClick={() => openBiweekly(bw)}>{t('双周表待填')}</button> : chip(false, t('双周表 本期未登'))}
                  {u.snapshot_in ? chip(true, t('阶段稿 ✓')) : chip(false, t('阶段稿 本期未交'))}</div>
                {up && <ProgressMini p={up} />}
                {up && up.unclaimed.length > 0 && <a className="text-xs font-medium text-brand hover:underline" href={unitHref(u.id)}>{t('有 {0} 个 Aldine 署名对不上人 · 去认领', { 0: up.unclaimed.length })}</a>}
                {ms ? <div className="flex justify-between text-xs">{t('里程碑 · {0}{1}', { 0: ms.kind_label, 1: ms.venue ? ` ${ms.venue}` : '' })}<em className="font-semibold not-italic text-brand">{daysTo(ms.on_date!) === 0 ? t('今天') : t('{0} 天', { 0: daysTo(ms.on_date!) })}</em></div>
                  : <div className="text-xs text-muted-foreground">{u.milestone_venue ? t('最近：{0} {1}', { 0: u.milestone_venue, 1: u.milestone_cycle ?? '' }) : t('还没有排下一个里程碑')}</div>}
                <UnitTasks unit={u.id} name={u.name} tasks={data.utask} run={run} />
                <div className="mt-auto flex justify-between border-t pt-2 text-xs text-muted-foreground"><span>{t('本期在此得')}</span><Reward v={`+${n1(earned)}`} /></div></div>; })}
            {pending.map((a) => { const m = data.motions.find((x) => x.ref_id === a.id && x.status === 'voting');
              return <a key={a.id} href={researchHref('apply', a.id)} className="flex flex-col gap-1.5 rounded-xl border border-dashed bg-card px-4 py-3 hover:border-brand/40">
                <span className="text-[11px] text-muted-foreground">{t('研究单元')} · {a.owner_id === me.id ? t('负责人') : t('合作者')}</span><b className="font-semibold leading-snug">{a.name}</b>
                <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground"><span className="rounded bg-muted px-1.5">{UNIT_STATUS.applying}</span><span>{!a.parent_ok_at ? t('等课题负责人同意') : t('等联席会议表决')}</span></div>
                <div className="text-xs">{m?.vote_until ? t('表决 {0} {1} 截止', { 0: bjDay(m.vote_until).slice(5), 1: bjHM(m.vote_until) }) : t('{0} 提交申请', { 0: day(a.applied_at).slice(5) })}</div>
                <div className="mt-auto flex justify-between border-t pt-2 text-xs text-muted-foreground"><span>{t('本期在此得')}</span><Reward v="+0" /></div></a>; })}
          </div>
        </Sec>}
        <Sec title={t('任务')} small={lateN ? t('{0} 项 · {1} 项逾期', { 0: turn.length, 1: lateN }) : t('{0} 项', { 0: turn.length })}>
          <Tabs value={tab} onValueChange={(v) => setTab(v as HomeTab)} className="gap-2">
            <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
              <TabsList className="w-full min-w-max md:w-fit">{tabs.map(([k, n, c]) => <TabsTrigger key={k} value={k} className="gap-1.5 px-3">{n}<em className="rounded-full bg-background/70 px-1.5 text-[11px] not-italic tabular-nums text-muted-foreground">{c}</em></TabsTrigger>)}</TabsList>
            </div>
            <Box>
              <TabsContent value="today"><TodayTab td={td} units={myUnits.filter((u) => u.unit_status === 'active')} queries={data.queries} applyOpen={data.applyOpen} daily={rule('daily')} review={rule('review_note')} run={run} /></TabsContent>
              <TabsContent value="turn">{turn.length ? fold('turn', turn, 5, todoRow) : <None>{t('本期没有等本人办的事。')}</None>}</TabsContent>
              <TabsContent value="side">{side.length ? side.map((x) => <ItemRow key={x.id} href="#/iterate" title={x.body}
                sub={<>{t('{0} · {1} · 队伍 {2} 人', { 0: x.project_name, 1: x.axis_label, 2: x.team.length })} · <Reward v={t('+{0} 队伍平分', { 0: n1(rule('respond')) })} /></>} />)
                : <None>{t('本人所在队伍没有未回应的质疑。')}</None>}</TabsContent>
              <TabsContent value="term">{term.map((c) => <div key={c.code} className={cn('border-b py-2.5 last:border-b-0', c.progress >= c.need && 'opacity-55')}>
                <div className="font-medium">{c.title}</div>
                <div className="text-xs text-muted-foreground">{t('已完成 {0} / {1}', { 0: c.progress, 1: c.need })} · <Reward v={c.reward} /></div>
                <Progress value={Math.round((Math.min(c.progress, c.need) / Math.max(1, c.need)) * 100)} className="mt-1.5 h-1" /></div>)}
                {term.length === 0 && <None>{t('本学期还没有挑战。')}</None>}</TabsContent>
              <TabsContent value="bounty">{bounty.length ? bounty.map((x) => <ItemRow key={x.id} href={`#/tasks/${x.id}`} title={x.title}
                sub={<>{[x.type_label, x.due_date ? t('{0} 截止', { 0: day(x.due_date).slice(5) }) : ''].filter(Boolean).join(' · ')}{num(x.coin) > 0 && <> · <Reward v={`+${n1(x.coin)}`} /></>}</>}
                op={btns(`b:${x.id}`, [{ label: t('领取'), title: t('领取：{0}', { 0: x.title }), fields: [], run: () => rpc('claim_task', { id: x.id }) }])} />)
                : <None>{t('现在没有可领的任务。')}</None>}</TabsContent>
            </Box>
          </Tabs>
        </Sec>
      </div>

      <div className="min-w-0 space-y-5">
        <Sec title={t('评价')} small={t('同伴嘉许与阶段稿评审')}
          link={gaveNow < 2 && people.length > 0 ? <button type="button" className={linkCls} onClick={() => setAct(praiseAct)}>{t('嘉许同伴（剩 {0} 次）', { 0: 2 - gaveNow })}</button> : <span className="text-muted-foreground">{t('本期嘉许已用完')}</span>}>
          <div className="space-y-3">
            <Box>
              {got.length ? got.map((x) => <div key={x.id} className="flex items-baseline gap-2 border-b py-2 text-sm last:border-b-0"><b className="shrink-0 font-semibold">{x.from_name}</b><span className="min-w-0 flex-1 text-muted-foreground">{x.note ?? t('（没写理由）')}</span><span className="shrink-0 text-xs font-semibold text-brand">{VIRTUES.find(([k]) => k === x.virtue)?.[1]} +4</span></div>)
                : <None>{t('还没有收到嘉许。')}</None>}
              {gaveList.map((x) => <div key={x.id} className="flex items-center gap-2 border-b py-2 text-sm last:border-b-0"><b className="shrink-0 font-medium text-muted-foreground">{t('本期给 {0}', { 0: x.to_name })}</b><span className="min-w-0 flex-1 truncate text-muted-foreground">{x.note ?? ''}</span>
                <span className="shrink-0 text-xs">{VIRTUES.find(([k]) => k === x.virtue)?.[1]}</span>
                <Button size="xs" variant="outline" onClick={() => setAct({ label: t('撤回'), title: t('撤回嘉许'), danger: true,
                  hint: t('撤回本期给 {0} 的这次嘉许（{1}），对方的这一项随之减去，本期可以再给一次。', { 0: x.to_name, 1: VIRTUES.find(([k]) => k === x.virtue)?.[1] ?? '' }),
                  fields: [], run: () => rpc('withdraw_praise', { id: x.id }) })}>{t('撤回')}</Button></div>)}
            </Box>
            {reviews.map((r) => <Card key={r.u.id} className="gap-2.5 px-4 py-3.5 md:px-5"><b className="text-sm font-semibold">{t('阶段稿评审 · {0} 第 {1} 次阶段稿', { 0: r.u.name, 1: r.seq })}</b>
              <div className="grid grid-cols-4 gap-1.5">{r.axes.map((a) => <span key={a.k} className="flex flex-col items-center rounded-lg bg-muted py-1.5 text-xs"><span className="text-muted-foreground">{a.g}</span><b className="text-lg leading-tight tabular-nums">{a.n}</b><small className="text-[11px] text-muted-foreground">{a.n ? t('已回应 {0}', { 0: a.done }) : t('无')}</small></span>)}</div>
              {r.last && <q className="border-l-2 border-brand/40 pl-2.5 text-[13px] text-muted-foreground">{r.last.body}</q>}<small className="text-[11px] text-muted-foreground">{t('研讨会上按理据体用记入的质疑条数')}</small></Card>)}
          </div>
        </Sec>
        <Sec title={t('结算')} small={t('在办的钱 · 不含工资')}>
          <div className="space-y-3">
            {moneyN === 0
              ? <Box><None>{t('没有在办的支出、备用金和资源申领。')}{canUse && <> <a className="text-brand hover:underline" href="#/requests/new">{t('提交支出申请')}</a></>}</None></Box>
              : <Box className="py-3">
                {(() => { let rest = open.has('money') ? Infinity : 5; return moneyGroups.map((g) => { const items = g.items.slice(0, Math.max(0, rest)); rest -= items.length;
                  return <div key={g.step} className="mb-1.5 border-b pb-1.5 last:mb-0 last:border-b-0 last:pb-0"><div className="flex justify-between gap-2 text-xs font-medium text-muted-foreground"><span>{g.step}</span><span className="tabular-nums">{t('{0} 笔', { 0: g.items.length })}{g.sum > 0 ? ` · ¥${money(g.sum)}` : ''}</span></div>{items.map((x) => x.el)}</div>; }); })()}
                {moneyN > 5 && <Button variant="ghost" size="sm" className="mt-1 w-full text-muted-foreground" onClick={() => toggle('money')}>{open.has('money') ? t('收起') : t('展开其余 {0} 项', { 0: moneyN - 5 })}</Button>}
              </Box>}
            <Box className="py-3">
              <div className="flex justify-between gap-2 text-xs font-medium text-muted-foreground"><span>{t('代币')}</span><span className="tabular-nums">{t('名义币 {0} · 实际币 {1}', { 0: n1(coin?.nominal), 1: n1(coin?.real) })}</span></div>
              <button type="button" onClick={() => setToken(true)} className="flex w-full items-center justify-between gap-3 py-1.5 text-left text-sm hover:text-brand"><span>{t('份额与投入、铸造率、做任务换币的规则')}</span><b className="inline-flex items-center gap-1 font-semibold text-brand">{t('打开')}<ArrowRight className="size-3.5" /></b></button>
            </Box>
          </div>
        </Sec>
        <Sec title={t('今天已完成')} small={doneToday.length ? t('{0} 项 · +{1}', { 0: doneToday.length, 1: n1(todaySum) }) : ''}>
          <Box className="py-2.5">
            <ul className="text-sm">
              {presence?.day === now && !doneToday.some((a) => a.code === 'login') && <li className="flex items-center gap-2 py-1"><Check className="size-3.5 text-ok" />{t('打开正则，已签到')}</li>}
              {fold('done', doneGroups, 5, (g) => <li key={g.label} className="flex items-center gap-2 py-1"><Check className="size-3.5 shrink-0 text-ok" /><span className="min-w-0 flex-1">{g.label}{g.n > 1 ? <em className="ml-1 text-xs not-italic text-muted-foreground">×{g.n}</em> : null}</span>{g.sum > 0 ? <Reward v={`+${n1(g.sum)}`} /> : null}</li>)}
            </ul>
            {!doneToday.length && presence?.day !== now && <None>{t('今天还没有完成的事。')}</None>}
          </Box>
        </Sec>
      </div>
    </div>
    {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger}
      onSubmit={(v) => act.run(v).then(() => { notify.ok(t('已办：{0}', { 0: act.title })); reload(); })} onClose={() => setAct(null)} />}
    <Panel title={sheet?.title ?? ''} open={!!sheet} onClose={() => setSheet(null)}>{sheet?.body}</Panel>
    <TokenPanel me={me} q={qNow} open={token} onClose={() => setToken(false)} onDone={reload} />
  </div>;
}
