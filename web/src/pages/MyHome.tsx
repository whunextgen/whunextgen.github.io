import { useEffect, useState, type ReactNode } from 'react';
import { readPresence, rpc, useViews, type BiweeklyReport, type BiweeklyStatus, type Me, type Milestone, type MyTodo, type PeoplePick, type PettyCash, type Presence, type Project, type Req, type ResearchUnit, type ResourceRequest, type UnitApply } from '../api';
import { ActionDialog, Loading, can, day, money, num, today, type Field } from '../ui';
import type { PathPerson, PathTask } from '../path';
import type { PersonAttr } from '../growth';
import type { Query } from '../iterate';
import type { ThesisUnit } from '../mainTask';
import { SignIn } from '../live';
import { actionsFor } from './Requests';
import { ReportForm } from './Biweekly';
import { centerQ } from '../token';
import { unitHref, UNIT_STATUS } from '../unitBasics';
import { researchHref, topicHref } from '../nav';
import { t, LOCALE } from '../i18n';
import type { ApplyOpen } from '../iterate';
import { RoundStrip, TodayTab, TokenSheet, UnitTasks, targetAct, type CalMark, type TodayMine, type UnitTask } from './HomeMore';
import { ProgressParts, type UnitProgress } from '../unitProgress';

// 首页：任务面板（0619，中心负责人 2026-12-14 审定第四版概念稿）。自上而下：
//   一、身份与三种币（头像角标是当前身份，进度条取培养路径的条件）；二、声望（八项属性雷达、本期涨幅、称号、连续全勤）；
//   三、主线任务（中心负责人布置的，分步、奖励、倒计时、逾期后果）；四、岗位（只给财务岗、人事岗、秘书岗、助理岗：本岗轮到本人的事）；
//   五、我的课题与研究单元（课题看钱，研究单元看迭代和研究单元任务）；六、任务（今日、本期、副本、学期、悬赏）；七、评价；八、结算（在办的钱，不含工资；代币）；九、今天已完成。
// 第二轮（0620）：原「我的 › 卡片」撤下，当日三项进「任务 · 今日」，本回合日历在身份一栏下面，份额与投入在「代币」（点三种币打开），见 HomeMore.tsx。
// 只用现有视图（另加 0619 的本期属性涨幅、课题经费合计两张小视图）；分组、排序、格式都在页面里做。不加定时任务、不轮询。
// 能当场办的（表决、附议、确认、核对、审批、领取）在卡片上直接办；要填表的从底部弹出原来的表单，办完还在首页。时间一律按北京时间。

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
// 一个可当场办的动作：没有输入项的点了就办；有输入项的从底部弹出表单
interface Act { label: string; title: string; hint?: ReactNode; fields: Field[]; ghost?: boolean; ok?: boolean; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const RANKS: [string, string, string][] = [['intern', 'Intern', 'IN'], ['assistant', 'Assistant', 'RA'], ['researcher', 'Researcher', 'R'], ['rising_star', 'Rising Star', 'RS'], ['pi', 'PI', 'PI'], ['director', 'Director', 'D']];
const AXES: [string, string][] = [['li', t('理')], ['ju', t('据')], ['ti', t('体')], ['yong', t('用')]];
const VIRTUES: [Praise['virtue'], string, string][] = [['yuan', t('元'), t('指导')], ['heng', t('亨'), t('展示')], ['li', t('利'), t('协助')], ['zhen', t('贞'), t('守时')]];
const WEEK = [t('周日'), t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六')];
const OPEN_REQ = ['pending', 'committed', 'at_school', 'returned'];
const n1 = (v: string | number | null | undefined) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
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

type HomeTab = 'today' | 'turn' | 'side' | 'term' | 'bounty';
export function MyHome({ me, canUse = true, tab: tab0 = 'today' }: { me: Me; canUse?: boolean; tab?: HomeTab }) {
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
  const [toast, setToast] = useState<Presence | null>(null);
  useEffect(() => {
    const on = (e: Event) => { const p = (e as CustomEvent<Presence>).detail; setPresence(p); setToast(p); setTimeout(() => setToast(null), 4500); if (p.meeting || num(p.coins) > 0) reload(); };
    window.addEventListener('fp-presence', on); return () => window.removeEventListener('fp-presence', on);
  }, [reload]);
  const [tab, setTab] = useState<HomeTab>(tab0);
  const [token, setToken] = useState(false);
  const [act, setAct] = useState<Act | null>(null);
  const [sheet, setSheet] = useState<{ title: string; body: ReactNode } | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  if (!data) return <Loading error={error} />;

  const now = today(), per = periodStart(now), q = centerQ();
  const run = async (key: string, a: Act) => {
    if (a.fields.length) { setAct(a); return; }
    setBusy(key); setMsg(null);
    try { await a.run({}); setMsg({ ok: true, text: t('已办：{0}', { 0: a.title }) }); reload(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy('');
  };
  const btns = (key: string, acts: Act[]) => acts.map((a, i) => <button key={i} className={`sm${a.ok ? ' ok' : a.ghost || i > 0 ? ' ghost' : ''}${a.danger ? ' danger' : ''}`} disabled={busy === key} onClick={() => run(key, a)}>{a.label}</button>);
  // 长列表先列前几条，其余点「展开」
  const fold = <T,>(key: string, xs: T[], n: number, row: (x: T, i: number) => ReactNode) => <>{(open.has(key) ? xs : xs.slice(0, n)).map(row)}
    {xs.length > n && <button className="sm ghost hp-more" onClick={() => setOpen((o) => { const m = new Set(o); if (m.has(key)) m.delete(key); else m.add(key); return m; })}>{open.has(key) ? t('收起') : t('展开其余 {0} 项', { 0: xs.length - n })}</button>}</>;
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

  // 双周表从底部弹出原来的登记表
  const openBiweekly = (bw: BiweeklyStatus) => {
    const rows = data.bwr.filter((r) => r.project_id === bw.project_id).sort((a, b) => b.period_start.localeCompare(a.period_start));
    setSheet({ title: t('登记双周表：{0}', { 0: bw.unit_name }), body: <ReportForm unit={bw} period={bw.period_start} cur={rows.find((r) => r.period_start === bw.period_start)} last={rows.find((r) => r.period_start < bw.period_start)}
      onSaved={() => { reload(); setTimeout(() => setSheet(null), 600); }} /> });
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
      go = !applied ? <a className="btn" href={researchHref('apply', 'new')}>{t('去申请')}</a>
        : active && !myThesis ? <button disabled={busy === r.id} onClick={() => run(r.id, { label: '', title: t('标记毕业论文研究单元'), fields: [], run: () => rpc('set_unit_thesis', { unit: active.id, on: true }) })}>{t('标记「{0}」', { 0: active.name })}</button> : null;
    } else if (r.cond === 'thesis_biweekly') {
      const bw = data.bws.find((b) => b.project_id === r.project_id);
      st = [{ text: t('本期双周表（{0}）', { 0: r.project_name ?? t('毕业论文研究单元') }), done: false, reward: coins || rule('biweekly') }];
      go = bw?.can_fill && bw.open ? <button onClick={() => openBiweekly(bw)}>{t('登记')}</button> : r.project_id ? <a className="btn" href={unitHref(r.project_id, 'biweekly')}>{t('查看')}</a> : null;
    } else st = [{ text: r.title, done: false, reward: coins }];
    const cur = st.findIndex((s) => !s.done);
    const due = r.due_at ? left(r.due_at) : null;
    return <div className="hp-card hp-quest" key={r.id}>
      <span className="hp-qtag">{t('主线')}{r.cond === 'thesis_unit' || r.cond === 'thesis_biweekly' ? t(' · 毕业论文') : ''}</span>
      <h3>{r.title}</h3>
      <ul className="hp-steps">{st.map((s, i) => <li key={i} className={s.done ? 'done' : i === cur ? 'now' : ''}><span className="ck">{s.done ? '✓' : ''}</span><span className="tx">{s.text}</span>{s.reward ? <span className="rw">+{n1(s.reward)}</span> : null}</li>)}</ul>
      <div className="hp-qfoot">{due && <span className={`hp-cd${due.late ? ' late' : ''}`}>{due.text}<small>{dueText(r.due_at)}{t('（北京时间）')}</small></span>}{go}</div>
      {(r.overdue ?? 'meet') === 'meet' && <p className="hp-warn">{r.status === 'overdue' ? t('已逾期：中心负责人将约本人一对一面谈，跟进进度（不扣名义币）。') : t('逾期未完成的，将自动约与中心负责人一对一面谈。')}</p>}
    </div>;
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
            { name: 'note', label: t('说明（选填）'), required: false }],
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
    if (x.kind === 'biweekly_open' && x.obj_id) { const bw = data.bws.find((b) => b.project_id === x.obj_id); if (bw?.can_fill) return <button className="sm" onClick={() => openBiweekly(bw)}>{t('填写')}</button>; }
    return <a className="btn sm ghost" href={x.link}>{x.go}</a>;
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
    return <div key={key} className={`hp-dq${late(x) || sh.lateDays ? ' late' : ''}${acts.length >= 3 ? ' wrap' : ''}`}>
      <div className="tx"><a href={x.link} title={x.title}><b>{sh.title}</b></a><small>{sh.lateDays ? <span className="od">{t('逾期 {0} 天', { 0: sh.lateDays })}</span> : null}{sh.lateDays && sub ? ' · ' : ''}{sub}{rw > 0 && <span className="rw"> · +{n1(rw)}</span>}
        {long && <> · <button className="hp-detail" onClick={() => setSheet({ title: sh.title, body: <div className="hp-detail-body"><p>{x.title}</p><a className="btn" href={x.link}>{x.go}</a></div> })}>{t('详情')}</button></>}</small></div>
      <div className="op">{acts.length ? btns(key, acts) : goBtn(x)}</div>
    </div>;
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
    return <div className="hp-card hp-post" key={k}>
      <div className="ph"><b>{POST_NAME[k]}</b><span>{head}</span></div>
      {k === 'assist' && aOpen.map((a) => { const hl = num(a.hours_left), od = num(a.overdue_days);
        return <div className={`hp-dq${od > 0 ? ' late' : ''}`} key={a.id}><div className="tx"><b>{t('议题 #{0}：{1}', { 0: a.issue, 1: a.title })}</b>
          <small>{a.paused ? t('等待审查，计时暂停') : od > 0 ? t('已逾期 {0} 天', { 0: Math.ceil(od) }) : t('剩 {0} 小时', { 0: Math.max(1, Math.round(hl)) })}<span className="rw"> · {t('按期 +{0}', { 0: n1(rule('issue_ontime')) })}</span></small></div>
          <div className="op"><a className="btn sm" href={a.url ?? '#/tasks/rotation'} target={a.url ? '_blank' : undefined} rel="noreferrer">{t('去处理')}</a></div></div>; })}
      {fold(`post:${k}`, rows, 5, (x, i) => {
        const r = x.obj_kind === 'request' ? reqOf(x.obj_id) : undefined;
        if (!r) return todoRow(x, i);
        const a = actsOf(x);
        return <div key={r.id} className="hp-dq"><div className="tx"><a href={`#/req/${r.id}`}><b>{r.title} · ¥{money(r.amount)}</b></a><small>{[x.tag, r.project_name, r.code].filter(Boolean).join(' · ')}</small></div>
          <div className="op">{a.length ? btns(`r:${r.id}`, a) : <a className="btn sm ghost" href={x.link}>{x.go}</a>}</div></div>;
      })}
      {rows.length === 0 && !(k === 'assist' && aOpen.length) && <p className="hp-none">{t('本岗暂时没有轮到本人的事。')}</p>}
    </div>;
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
    fields: [{ name: 'to', label: t('嘉许谁'), options: people }, { name: 'virtue', label: t('记入'), options: VIRTUES.map(([k, g, w]): [string, string] => [k, `${g} · ${w}`]) }, { name: 'note', label: t('为什么（选填）'), required: false }],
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
  for (const r of myReqs) put(reqStep(r), { amt: num(r.amount), el: <a className="row" key={r.id} href={`#/req/${r.id}`}><div>{r.title}</div><b>¥{money(r.amount)}</b></a> });
  for (const r of myPetty) put(r.status === 'pending' ? t('备用金待批准') : t('备用金待核销'), { amt: num(r.amount), el: <a className="row" key={r.id} href={`#/petty/${r.id}`}><div>{t('备用金：{0}', { 0: r.purpose })}</div><b>¥{money(r.amount)}</b></a> });
  for (const r of myRes) put(r.status === 'pending' ? t('资源申领待批示') : r.status === 'reviewed' ? t('资源申领待批准') : t('资源申领待分发'), { amt: 0, el: <a className="row" key={r.id} href="#/resource"><div>{t('资源申领：{0}', { 0: r.resource_name ?? t('资源') })}</div><b>{n1(r.amount)}{r.unit ?? ''}</b></a> });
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

  const sec = (cls: string, title: string, small: ReactNode, body: ReactNode, link?: ReactNode) =>
    <section className={`hp-sec ${cls}`}><div className="hp-sh"><h2>{title}</h2>{small && <small>{small}</small>}{link}</div>{body}</section>;

  // 声望：窄屏在身份下面；宽屏放进身份一栏的右边（概念稿）
  const repSec = sec('o2', t('声望'), t('八项属性 · 只给本人 · 只增不减'), <div className="hp-card hp-rep">
          {attr ? <div className="rb"><Radar vals={vals} />
            <div className="attrs">{([[t('文章 · 回应质疑所得'), 0], [t('德行 · 嘉许与守时'), 4]] as const).map(([cap, o]) => <div className="ag" key={o}><small>{cap}</small>
              {[0, 1, 2, 3].map((i) => { const k = o + i; return <span key={k}><i>{k < 4 ? AXES[k][1] : VIRTUES[k - 4][1]}</i><b>{n1(vals[k])}</b><em>{gains[k] > 0 ? `+${n1(gains[k])}` : ''}</em></span>; })}</div>)}</div></div>
            : <p className="hp-none">{t('属性在本人有在岗档案后显示。')}</p>}
          <div className="hp-titles"><span className="tt">{t('称号')}</span>
            {[...data.titles].sort((a, b) => Number(b.earned) - Number(a.earned) || a.seq - b.seq).map((x) => { const c = data.ch.find((y) => y.code === x.code);
              return <span key={x.code} className={`hp-badge${x.earned ? ' g' : ' dim'}`} title={x.rule}>{x.name}{!x.earned && c ? t('（{0}/{1}）', { 0: c.progress, 1: c.need }) : ''}</span>; })}
            <span className="full">{t('连续全勤')} <b>{streak}</b> {t('期')}{streak > 0 ? t(' · 贞 +{0}%', { 0: streak * 10 }) : ''}</span></div>
        </div>, <span className="hp-rank">{gainSum > 0 ? t('本期 +{0}', { 0: n1(gainSum) }) : t('本期还没有涨')}</span>);

  return <div className="hp">
    {toast && <div className="hp-toast" role="status">✓ {t('已签到 · 连续 {0} 天', { 0: toast.streak })}{num(toast.coins) > 0 ? t(' · +{0} 名义币（本期第 {1}/{2} 天）', { 0: n1(toast.coins), 1: toast.login_days ?? 1, 2: toast.login_cap ?? 5 }) : ''}{toast.meeting ? t(' · 已在「{0}」签到', { 0: toast.meeting }) : ''}</div>}
    {msg && <div className={`hp-msg ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'} onClick={() => setMsg(null)}>{msg.text}</div>}

    <header className="hp-hero">
      <div className="hp-me">
        <div className="hp-who">
          <div className="hp-ava">{me.avatar_url ? <img src={me.avatar_url} alt="" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}<span>{me.name.slice(0, 1)}</span>{rankAt >= 0 && <i>{RANKS[rankAt][2]}</i>}</div>
          <div><b>{me.name}</b><small>{[p?.rank_label, topicNames.join(t('、')), t('中心第 {0} 期', { 0: periodNo('2026-11-23', now) }), signedLine].filter(Boolean).join(' · ')}</small></div>
        </div>
        {p && (p.rank === 'director' ? <p className="hp-xp-end">{t('Director 是培养路径的终点。')}</p> : <a className="hp-xp" href="#/path">
          <div className="row"><span>{next ? t('距 {0}', { 0: next }) : t('培养路径')}{steps.length > 0 && <em className="hp-xp-list">{t('：')}{steps.map((s) => `${s.title}${s.status === 'done' ? ' ✓' : ''}`).join(' · ')}</em>}</span><span className="n">{t('{0} / {1} 项', { 0: stepsDone, 1: steps.length })}</span></div>
          <div className="hp-bar"><span style={{ width: `${steps.length ? Math.round((stepsDone / steps.length) * 100) : 0}%` }} /></div></a>)}
      </div>
      <div className="hp-wallet">
        <button className="coin n" onClick={() => setToken(true)}><small>{t('本期名义币')}</small><b>{n1(perSum)}<em>{t('/ 季 {0}', { 0: n1(qSum) })}</em></b></button>
        <button className="coin r" onClick={() => setToken(true)}><small>{t('实际币')}</small><b>{n1(coin?.real)}</b></button>
        <button className="coin g" onClick={() => setToken(true)}><small>{t('可换卡时')}</small><b>{price > 0 ? n1(num(coin?.real) / price) : '—'}<em>h</em></b></button>
      </div>
      <div className="hp-signin"><SignIn onDone={reload} /></div>
      <div className="hp-hero-rep">{repSec}</div>
    </header>
    <RoundStrip per={td?.period_start ?? per} marks={data.marks} />

    <div className="hp-grid">
      <div className="hp-col hp-col-a">
        {dOpen.length > 0 && sec('o3', t('主线任务'), t('中心负责人布置'), dOpen.map(quest), <a href="#/tasks/main">{t('全部 ›')}</a>)}
        {posts.length > 0 && sec('o4', t('岗位'), t('{0} · 在这里直接办', { 0: posts.map((k) => POST_NAME[k]).join(' · ') }), posts.map(postCard))}
        {(unitCards.length + topicCards.length + pending.length) > 0 && sec('o5', t('我的课题与研究单元'), t('{0} 个课题 · {1} 个研究单元', { 0: topicCards.length, 1: unitCards.length + pending.length }),
          <div className="hp-camp">
            {topicCards.map((m) => { const pj = data.projects.find((x) => x.id === m.topic_id); const fam = famOf(m.topic_id);
              const mineN = myReqs.filter((r) => r.project_id && fam.has(r.project_id)).length; const fixed = num(m.fixed), used = num(m.used);
              const kids = data.projects.filter((u) => u.parent_id === m.topic_id && u.layer === 'paper' && u.active && !waiting.has(u.id)).length;
              return <a className="hp-uc topic" key={m.topic_id} href={topicHref(m.topic_id)}><span className="k">{t('课题')} · {pj?.owner_id === me.id ? t('负责人') : t('成员')}</span><b>{m.name}</b>
                <div className="st"><span>{t('进行中')}</span>{pj?.owner_name && <span>{t('负责人：{0}', { 0: pj.owner_name })}</span>}</div>
                <div className="bud">{fixed > 0 ? t('{0} 年度经费 已用 {1}%', { 0: m.year, 1: Math.round((used / fixed) * 100) }) : t('本年度经费尚未核定')}<div className="hp-bar"><span style={{ width: `${fixed > 0 ? Math.min(100, Math.round((used / fixed) * 100)) : 0}%` }} /></div></div>
                <div className="ft"><span>{mineN ? t('我在办 {0} 笔支出', { 0: mineN }) : t('我没有在办的支出')}</span><span>{t('名下 {0} 个单元', { 0: kids })}</span></div></a>; })}
            {unitCards.map((u) => { const role = u.owner_id === me.id ? t('负责人') : t('合作者'); const start = unitStart(u.id); const ms = nextMs(u.id);
              const bw = data.bws.find((b) => b.project_id === u.id); const earned = awards.filter((a) => a.project_id === u.id && bjDay(a.created_at) >= per).reduce((s, a) => s + num(a.amount), 0);
              const up = data.uprog.find((x) => x.project_id === u.id);
              const stalled = data.utask.some((x) => x.project_id === u.id && x.code === 'stall' && x.missed) || (!!up && up.stall !== 'active');
              return <div className={`hp-uc${stalled ? ' stall' : ''}`} key={u.id}><span className="k">{t('研究单元')} · {role}{thesisIds.has(u.id) ? t(' · 毕业论文') : ''}</span><a href={unitHref(u.id)}><b>{u.name}</b></a>
                <div className="st"><span>{UNIT_STATUS[u.unit_status] ?? ''}</span>{start && <span>{t('第 {0} 期', { 0: periodNo(start, now) })}</span>}
                  {u.biweekly_ended ? null : u.biweekly_in ? <span className="ok">{t('双周表 ✓')}</span> : bw?.can_fill && bw.open ? <button className="due" onClick={() => openBiweekly(bw)}>{t('双周表待填')}</button> : <span>{t('双周表 本期未登')}</span>}
                  {u.snapshot_in ? <span className="ok">{t('阶段稿 ✓')}</span> : <span>{t('阶段稿 本期未交')}</span>}</div>
                {up && <ProgressParts p={up} compact />}
                {up && up.unclaimed.length > 0 && <a className="up-claim-link" href={unitHref(u.id)}>{t('有 {0} 个 Aldine 署名对不上人 · 去认领', { 0: up.unclaimed.length })}</a>}
                {ms ? <div className="ms">{t('里程碑 · {0}{1}', { 0: ms.kind_label, 1: ms.venue ? ` ${ms.venue}` : '' })}<em>{daysTo(ms.on_date!) === 0 ? t('今天') : t('{0} 天', { 0: daysTo(ms.on_date!) })}</em></div>
                  : <div className="ms dim">{u.milestone_venue ? t('最近：{0} {1}', { 0: u.milestone_venue, 1: u.milestone_cycle ?? '' }) : t('还没有排下一个里程碑')}</div>}
                <UnitTasks unit={u.id} name={u.name} tasks={data.utask} run={run} />
                <div className="ft"><span>{t('本期在此得')}</span><b>+{n1(earned)}</b></div></div>; })}
            {pending.map((a) => { const m = data.motions.find((x) => x.ref_id === a.id && x.status === 'voting');
              return <a className="hp-uc apply" key={a.id} href={researchHref('apply', a.id)}><span className="k">{t('研究单元')} · {a.owner_id === me.id ? t('负责人') : t('合作者')}</span><b>{a.name}</b>
                <div className="st"><span>{UNIT_STATUS.applying}</span><span>{!a.parent_ok_at ? t('等课题负责人同意') : t('等联席会议表决')}</span></div>
                <div className="ms">{m?.vote_until ? t('表决 {0} {1} 截止', { 0: bjDay(m.vote_until).slice(5), 1: bjHM(m.vote_until) }) : t('{0} 提交申请', { 0: day(a.applied_at).slice(5) })}</div>
                <div className="ft"><span>{t('本期在此得')}</span><b>+0</b></div></a>; })}
          </div>, <a href={researchHref()}>{t('全部 ›')}</a>)}
        {sec('o6', t('任务'), lateN ? t('{0} 项 · {1} 项逾期', { 0: turn.length, 1: lateN }) : t('{0} 项', { 0: turn.length }), <>
          <div className="hp-tabs" role="tablist">{([['today', t('今日'), `${todayDone}/3`], ['turn', t('本期'), String(turn.length)], ['side', t('副本'), String(side.length)], ['term', t('学期'), `${termDone}/${term.length}`], ['bounty', t('悬赏'), String(bounty.length)]] as const).map(([k, n, c]) =>
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{n}<em>{c}</em></button>)}</div>
          <div className="hp-card" role="tabpanel">
            {tab === 'today' && <TodayTab td={td} units={myUnits.filter((u) => u.unit_status === 'active')} queries={data.queries} applyOpen={data.applyOpen} daily={rule('daily')} review={rule('review_note')} run={run} />}
            {tab === 'turn' && (turn.length ? fold('turn', turn, 5, todoRow) : <p className="hp-none">{t('本期没有等本人办的事。')}</p>)}
            {tab === 'side' && (side.length ? side.map((x) => <div className="hp-dq" key={x.id}><div className="tx"><a href="#/iterate"><b>{x.body}</b></a>
              <small>{t('{0} · {1} · 队伍 {2} 人', { 0: x.project_name, 1: x.axis_label, 2: x.team.length })}<span className="rw"> · {t('+{0} 队伍平分', { 0: n1(rule('respond')) })}</span></small></div></div>)
              : <p className="hp-none">{t('本人所在队伍没有未回应的质疑。')}</p>)}
            {tab === 'term' && term.map((c) => <div className={`hp-dq${c.progress >= c.need ? ' done' : ''}`} key={c.code}><div className="tx"><b>{c.title}</b>
              <small>{t('已完成 {0} / {1}', { 0: c.progress, 1: c.need })}<span className="rw"> · {c.reward}</span></small><div className="hp-bar thin"><span style={{ width: `${Math.round((Math.min(c.progress, c.need) / Math.max(1, c.need)) * 100)}%` }} /></div></div></div>)}
            {tab === 'bounty' && (bounty.length ? bounty.map((x) => <div className="hp-dq" key={x.id}><div className="tx"><a href={`#/tasks/${x.id}`}><b>{x.title}</b></a>
              <small>{[x.type_label, x.due_date ? t('{0} 截止', { 0: day(x.due_date).slice(5) }) : ''].filter(Boolean).join(' · ')}{num(x.coin) > 0 && <span className="rw"> · +{n1(x.coin)}</span>}</small></div>
              <div className="op">{btns(`b:${x.id}`, [{ label: t('领取'), title: t('领取：{0}', { 0: x.title }), fields: [], run: () => rpc('claim_task', { id: x.id }) }])}</div></div>)
              : <p className="hp-none">{t('现在没有可领的任务。')}</p>)}
          </div></>)}
      </div>

      <div className="hp-col hp-col-b">
        {repSec}
        {sec('o7', t('评价'), t('同伴嘉许与阶段稿评审'), <>
          <div className="hp-card hp-praise">
            {got.length ? got.map((x) => <div className="pi" key={x.id}><b>{x.from_name}</b><span>{x.note ?? t('（没写理由）')}</span><span className="k">{VIRTUES.find(([k]) => k === x.virtue)?.[1]} +4</span></div>)
              : <p className="hp-none">{t('还没有收到嘉许。')}</p>}
            {gaveList.map((x) => <div className="pi gave" key={x.id}><b>{t('本期给 {0}', { 0: x.to_name })}</b><span>{x.note ?? ''}</span>
              <span className="k">{VIRTUES.find(([k]) => k === x.virtue)?.[1]}<button className="sm ghost" onClick={() => setAct({ label: t('撤回'), title: t('撤回嘉许'), danger: true,
                hint: t('撤回本期给 {0} 的这次嘉许（{1}），对方的这一项随之减去，本期可以再给一次。', { 0: x.to_name, 1: VIRTUES.find(([k]) => k === x.virtue)?.[1] ?? '' }),
                fields: [], run: () => rpc('withdraw_praise', { id: x.id }) })}>{t('撤回')}</button></span></div>)}
          </div>
          {reviews.map((r) => <div className="hp-card hp-review" key={r.u.id}><b>{t('阶段稿评审 · {0} 第 {1} 次阶段稿', { 0: r.u.name, 1: r.seq })}</b>
            <div className="sc">{r.axes.map((a) => <span key={a.k}>{a.g}<b>{a.n}</b><small>{a.n ? t('已回应 {0}', { 0: a.done }) : t('无')}</small></span>)}</div>
            {r.last && <q>{r.last.body}</q>}<small className="hp-cap">{t('研讨会上按理据体用记入的质疑条数')}</small></div>)}
        </>, gaveNow < 2 && people.length > 0 ? <button className="sm ghost hp-link" onClick={() => setAct(praiseAct)}>{t('嘉许同伴（剩 {0} 次）', { 0: 2 - gaveNow })}</button> : <span className="hp-link">{t('本期嘉许已用完')}</span>)}
        {sec('o8', t('结算'), t('在办的钱 · 不含工资'), <>{myReqs.length + myPetty.length + myRes.length === 0
          ? <div className="hp-card"><p className="hp-none">{t('没有在办的支出、备用金和资源申领。')}{canUse && <> <a href="#/requests/new">{t('提交支出申请')}</a></>}</p></div>
          : <div className="hp-card hp-money">
            {(() => { let left = open.has('money') ? Infinity : 5; return moneyGroups.map((g) => { const items = g.items.slice(0, Math.max(0, left)); left -= items.length;
              return <div key={g.step} className="grp"><div className="gh"><span>{g.step}</span><span>{t('{0} 笔', { 0: g.items.length })}{g.sum > 0 ? ` · ¥${money(g.sum)}` : ''}</span></div>{items.map((x) => x.el)}</div>; }); })()}
            {moneyN > 5 && <button className="sm ghost hp-more" onClick={() => setOpen((o) => { const m = new Set(o); if (m.has('money')) m.delete('money'); else m.add('money'); return m; })}>{open.has('money') ? t('收起') : t('展开其余 {0} 项', { 0: moneyN - 5 })}</button>}
          </div>}
          <div className="hp-card hp-money"><div className="grp"><div className="gh"><span>{t('代币')}</span><span>{t('名义币 {0} · 实际币 {1}', { 0: n1(coin?.nominal), 1: n1(coin?.real) })}</span></div>
            <button className="row hp-tk-open" onClick={() => setToken(true)}><div>{t('份额与投入、铸造率、做任务换币的规则')}</div><b>{t('打开')}</b></button></div></div></>)}
        {sec('o9', t('今天已完成'), doneToday.length ? t('{0} 项 · +{1}', { 0: doneToday.length, 1: n1(todaySum) }) : '', <div className="hp-card hp-done">
          {presence?.day === now && !doneToday.some((a) => a.code === 'login') && <div>{t('打开正则，已签到')}</div>}
          {fold('done', doneGroups, 5, (g) => <div key={g.label}>{g.label}{g.n > 1 ? <em className="x">×{g.n}</em> : null}{g.sum > 0 ? <span className="rw"> +{n1(g.sum)}</span> : null}</div>)}
          {!doneToday.length && presence?.day !== now && <p className="hp-none">{t('今天还没有完成的事。')}</p>}
        </div>)}
      </div>
    </div>
    {act && <ActionDialog className="hp-sheet" title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger}
      onSubmit={(v) => act.run(v).then(() => { setMsg({ ok: true, text: t('已办：{0}', { 0: act.title }) }); reload(); })} onClose={() => setAct(null)} />}
    {sheet && <Sheet title={sheet.title} onClose={() => setSheet(null)}>{sheet.body}</Sheet>}
    {token && <TokenSheet me={me} q={qNow} onClose={() => setToken(false)} onDone={reload} />}
  </div>;
}

// 八项属性雷达：上半圈文章四项（理据体用），下半圈德行四项（元亨利贞）；按本人八项里最大的一项定刻度
function Radar({ vals }: { vals: number[] }) {
  const c = 75, R = 53, max = Math.max(1, ...vals);
  const xy = (i: number, r: number): [number, number] => { const a = -Math.PI / 2 + (i * Math.PI) / 4; return [c + r * Math.cos(a), c + r * Math.sin(a)]; };
  const pts = (r: (i: number) => number) => Array.from({ length: 8 }, (_, i) => xy(i, r(i)).map((v) => v.toFixed(1)).join(',')).join(' ');
  const labels = [t('理'), t('据'), t('体'), t('用'), t('元'), t('亨'), t('利'), t('贞')];
  return <svg className="hp-radar" width="150" height="150" viewBox="0 0 150 150" role="img" aria-label={labels.map((l, i) => `${l} ${n1(vals[i])}`).join(t('，'))}>
    {[0.33, 0.66, 1].map((k) => <polygon key={k} points={pts(() => R * k)} fill="none" stroke="var(--line)" strokeWidth="1" />)}
    {labels.map((_, i) => { const [x, y] = xy(i, R); return <line key={i} x1={c} y1={c} x2={x} y2={y} stroke="var(--line)" />; })}
    <polygon points={pts((i) => Math.max(4, (vals[i] / max) * R))} fill="color-mix(in srgb, var(--brand) 18%, transparent)" stroke="var(--brand)" strokeWidth="2" />
    {labels.map((l, i) => { const [x, y] = xy(i, R + 13); return <text key={i} x={x} y={y} fontSize="11" textAnchor="middle" dominantBaseline="middle" fill={i < 4 ? 'var(--ink)' : 'var(--mute)'}>{l}</text>; })}
  </svg>;
}

// 从底部弹出的面板：窄屏贴底，宽屏居中。用来放原来的表单（如双周表），办完还在首页
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const [el, setEl] = useState<HTMLDialogElement | null>(null);
  useEffect(() => { if (el && !el.open) el.showModal(); }, [el]);
  return <dialog ref={setEl} className="hp-sheet wide" onClose={onClose}>
    <div className="hp-sheet-h"><h3>{title}</h3><button className="sm ghost" onClick={() => el?.close()}>{t('关闭')}</button></div>
    {children}
  </dialog>;
}

// 窄屏底部五个入口：面板、任务、提交、单元、我的（成长主线；账号、使用指南在边栏「我的」一组）。「提交」从底部弹出几种常用的提交入口
export function TabBar({ current, route, canUse }: { current: string; route: string; canUse: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [route]);
  const item = (href: string, k: string, icon: string, label: string) => <a href={href} className={current === k ? 'on' : ''} aria-current={current === k ? 'page' : undefined}><i aria-hidden>{icon}</i>{label}</a>;
  return <>
    <nav className="hp-tabbar" aria-label={t('常用入口')}>
      {item('#/', '/', '⌂', t('面板'))}
      {item('#/tasks', '/tasks', '☰', t('任务'))}
      <button className="fab" onClick={() => setOpen(true)} aria-haspopup="dialog"><i aria-hidden>+</i>{t('提交')}</button>
      {item('#/unit/mine', '/research', '◫', t('单元'))}
      {item('#/path', '/path', '☺', t('我的'))}
    </nav>
    {open && <Sheet title={t('提交')} onClose={() => setOpen(false)}>
      <div className="hp-submit">
        {canUse && <a className="btn" href="#/requests/new">{t('支出申请')}</a>}
        <a className="btn ghost" href="#/unit/mine/history">{t('迭代')}</a>
        <a className="btn ghost" href="#/iterate/submit">{t('阶段稿')}</a>
        <a className="btn ghost" href="#/feedback">{t('反馈')}</a>
      </div>
    </Sheet>}
  </>;
}
