// 首页（12-23 铺开）：只有三块。电脑上「等你」在左占大半，「今天」和「币」在右；手机上今天在最前，一列排下。
//   等你：本人要办的事，每条一行，点进去办；原来「主线任务」「岗位」「任务 · 本期」和研究单元卡片上要本人动手的条目都并在这里。
//         能当场办的（同意、确认、核对、审批、领取……）在行上：电脑上鼠标移上去出按钮，手机上往左滑。
//   今天：进度环 x/3，修订、推进、审阅三项勾选（勾一项就是去办这一项），连续全勤 N 期。
//   币：名义币（数量和作废日）、实际币（数量和可换几卡时）两行，点进「我的 › 币」。
// 成果核对通过、铸了实际币的，下次打开首页弹一次铸币提示（对应等级的成果章加实际币数，badgePanels.tsx）。
// 签到是工具栏的主操作（有会正在开、本人还没签到的写上会名），自建会议在分组按钮里。
// 原来首页上的其余区块搬到了别处（声望、称号、本期五项、本回合日历、嘉许在「我的」；课题和研究单元在侧栏「我的」下面各自的页；
// 副本在「研究 › 迭代」，悬赏在「首页 › 任务」，结算在「财务 › 单据」，今天已得的名义币在「我的 › 币」）。时间一律按北京时间。
import { go as navTo } from '../../bridge';
import { useEffect, useState, type ReactNode } from 'react';
import { onPost } from '../../lens';
import { Bot, ChevronRight, CircleDot, FileText, Flag, Layers, Megaphone, Stamp, Users, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { readPresence, rpc, useViews, type BiweeklyReport, type BiweeklyStatus, type Me, type MyTodo, type PettyCash, type Presence, type Project, type Req, type ResearchUnit, type UnitApply } from '../../api';
import { can, day, money, num, today } from '../../ui';
import type { PersonAttr } from '../../growth';
import type { ApplyOpen, Query } from '../../iterate';
import type { ThesisUnit } from '../../mainTask';
import { actionsFor } from '../../pages/Requests';
import { ReportForm } from '../../pages/Biweekly';
import { unitHref } from '../../unitBasics';
import { researchHref } from '../../nav';
import { UNIT_TASK_HINT, UNIT_TASK_LABEL, type TodayMine, type UnitTask } from '../../pages/HomeMore';
import type { UnitProgress } from '../../unitProgress';
import { meetingName, type Meeting } from '../../live';
import { t } from '../../i18n';
import { decideActs } from '../decide/DecidePage';
import { useToolbar } from '../../app/Toolbar';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { ActDialog, CheckCircle, Loading, Panel, ProgressRing, SwipeRow, notify } from '../kit';
import { MintPrompt } from '../badgePanels';
import { n1, reviewActOf, revisionAct, selfMeetAct, signInAct, targetAct, type Act } from './parts';

type Row = Record<string, any>;
interface CoinMine { balance: string; price: string | null; nominal?: string; real?: string; real_frozen?: string; next_expiry?: string | null }
interface TaskRule { code: string; label: string; amount: string }
interface AssistItem { id: string; issue: number; title: string; url: string | null; user_id: string; due_at: string | null; finished_at: string | null; paused: boolean; hours_left: string | null; overdue_days: string | null; period_start: string }
interface AssistPeriod { user_id: string; period_start: string; due_n: number; ontime_n: number; rate: string | null; ended: boolean }

const OPEN_REQ = ['pending', 'committed', 'at_school', 'returned'];
const bjDay = (v: string) => new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
const daysTo = (d: string) => Math.round((Date.parse(`${day(d)}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 864e5);
// 期次两周一期，自 2026-11-23 起（与库里 token_period 同）
const P0 = Date.parse('2026-11-23T00:00:00Z');
export const periodStart = (d: string) => new Date(P0 + Math.floor((Date.parse(`${d}T00:00:00Z`) - P0) / (14 * 864e5)) * 14 * 864e5).toISOString().slice(0, 10);
// 截止时刻的倒计时：剩几天几小时，已过的写逾期几天
function left(at: string): { text: string; late: boolean } {
  const ms = Date.parse(at) - Date.now();
  if (ms < 0) return { text: t('已逾期 {0} 天', { 0: Math.ceil(-ms / 864e5) }), late: true };
  const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5);
  return { text: d > 0 ? t('剩 {0} 天 {1} 小时', { 0: d, 1: h }) : t('剩 {0} 小时', { 0: Math.max(h, 1) }), late: false };
}

// 待办里哪几类是岗位上的事（行上标出岗位）
type Post = 'finance' | 'hr' | 'secretary' | 'assist';
const POST_NAME: Record<Post, string> = { finance: t('财务岗'), hr: t('人事岗'), secretary: t('秘书岗'), assist: t('助理岗') };
const POST_KINDS: Record<Post, RegExp> = {
  finance: /^(req_(check|submit|buying|writeback|returned)|petty_(settle|overdue)|resource_(approve|fulfil)|card_|fund_|v_reimb_ask|i_school_reject|check_diff|purchase_draft|change_(confirm|record)|fixed_c|line_adjust|budget_issue_wait|year_(apply|reply|confirm|fix|summary)|payroll_check|labor_confirm|labor_returned)/,
  hr: /^(person_pending|labor_confirm|admission_|interview_calendar|mail_|join_no_unit$|rank_pay|handover_assign|i_personal_relink|i_mail_runner|contact_change)/,
  secretary: /^(outcome_check|site_|promotion_review|notice_return)/,
  assist: /^(f_gh_issue|f_assist_overdue$|assist_overdue)/,
};
// 待办做完能得的名义币：按任务发币规则
const KIND_COIN: Record<string, string> = { biweekly_open: 'biweekly', transcript_confirm: 'transcript', query_draft: 'record_query', f_gh_issue: 'issue_ontime',
  unit_task_aldine: 'unit_aldine', unit_task_target: 'unit_target', unit_task_progress: 'snapshot', unit_task_ontime: 'unit_ontime' };
const iconOf = (kind: string): LucideIcon => /^director_(decide|talk)$/.test(kind) ? Stamp : /^(req_|petty_|resource_|labor_)/.test(kind) ? FileText : /^(unit_task|biweekly)/.test(kind) ? Layers : CircleDot;

// 「等你」的一行
interface Wait { key: string; icon: LucideIcon; title: ReactNode; sub?: ReactNode; href?: string; open?: () => void; acts?: Act[]; late?: boolean; due?: string | null; sort?: number }

// 分区：小标题在框外，框内是一行一行
const Sec = ({ title, children, className }: { title: string; children: ReactNode; className?: string }) => (
  <section className={cn('min-w-0', className)}><h2 className="mb-1.5 px-1 text-sub font-semibold text-muted-foreground">{title}</h2>
    <div className="overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]">{children}</div></section>
);
const line = 'border-b border-[var(--zz-sep)] last:border-b-0';

export function HomePage({ me, canUse = true }: { me: Me; canUse?: boolean }) {
  const mobile = useIsMobile();
  const { data, error, reload } = useViews<{
    todos: MyTodo[]; coin: CoinMine[]; attrs: PersonAttr[]; ditems: Row[]; projects: Project[]; th: ThesisUnit[]; uapps: UnitApply[]; reqs: Req[]; petty: PettyCash[];
    assist: AssistItem[]; aper: AssistPeriod[]; bws: BiweeklyStatus[]; bwr: BiweeklyReport[]; rules: TaskRule[]; td: TodayMine[]; applyOpen: ApplyOpen[]; utask: UnitTask[];
    uprog: UnitProgress[]; units: ResearchUnit[]; queries: Query[]; ms: Meeting[]; tokens: { mine: boolean; live: boolean }[]; dec: { id: string; kind: string; needs_talk: boolean; ref_id: string }[] }>({
    todos: ['my_todo'], coin: ['coin_mine'], attrs: ['person_attr', { user_id: me.id }], ditems: ['director_task_item', { user_id: me.id }], projects: ['project'], th: ['thesis_unit'],
    uapps: ['unit_apply'], reqs: ['request_live'], petty: ['petty_cash'], assist: ['assist_item', { user_id: me.id }], aper: ['assist_period', { user_id: me.id }],
    bws: ['biweekly_status'], bwr: ['biweekly_report'], rules: ['coin_task_rule'], td: ['today_mine'], applyOpen: ['apply_open'], utask: ['unit_task'], uprog: ['unit_progress'],
    units: ['research_unit', { mine: 'true' }], queries: ['query'], ms: ['meeting'], tokens: ['api_token'], dec: ['center_decision', { status: 'open' }] }, 'home-panel');
  const [, setPresence] = useState<Presence | null>(() => readPresence(me.id));
  // 登录即签到的结果：右上角提示几秒
  useEffect(() => {
    const on = (e: Event) => {
      const p = (e as CustomEvent<Presence>).detail; setPresence(p);
      notify.ok(t('已签到 · 连续 {0} 天', { 0: p.streak }) + (num(p.coins) > 0 ? t(' · +{0} 名义币（本期第 {1}/{2} 天）', { 0: n1(p.coins), 1: p.login_days ?? 1, 2: p.login_cap ?? 5 }) : '') + (p.meeting ? t(' · 已在「{0}」签到', { 0: p.meeting }) : ''));
      if (p.meeting || num(p.coins) > 0) reload();
    };
    window.addEventListener('fp-presence', on); return () => window.removeEventListener('fp-presence', on);
  }, [reload]);
  const [act, setAct] = useState<Act | null>(null);
  const [sheet, setSheet] = useState<{ title: string; body: ReactNode } | null>(null);
  const [busy, setBusy] = useState('');
  const [more, setMore] = useState(false);

  // 签到（工具栏主操作）：有会正在开、本人还没签到的，按钮写上会名
  const openMs = (data?.ms ?? []).filter((m) => m.open);
  const toSign = openMs.filter((m) => m.my_status !== 'present' && !m.can_run);
  const signLabel = toSign.length ? t('签到 · {0}', { 0: toSign.map(meetingName).join(t('、')) }) : t('签到');
  const now = today();
  const rule = (code: string) => num(data?.rules.find((r) => r.code === code)?.amount);
  const td = data?.td[0];
  const todayDone = td ? [td.rev_done, td.push_done, td.review_done].filter(Boolean).length : 0;
  const waits = data ? collect() : [];
  const iterates = !!data && (!onPost(me) || data.units.some((u) => u.mine && u.unit_status === 'active'));
  const status = !data ? undefined : mobile && iterates ? t('今天 {0} / 3 · {1}', { 0: todayDone, 1: waits.length ? t('{0} 件事等你', { 0: waits.length }) : t('没有等你办的事') })
    : waits.length ? t('{0} 件事等你', { 0: waits.length }) : t('没有等你办的事');
  useToolbar({
    status,
    group: <Button type="button" variant="ghost" size="sm" className="h-7 rounded-full px-3" onClick={() => setAct(selfMeetAct())}>{t('自建会议')}</Button>,
    primary: <Button type="button" size="sm" data-primary-action="" className={cn('rounded-full', mobile && 'h-11 px-4')} onClick={() => setAct(signInAct(openMs, toSign))}>{signLabel}</Button>,
  }, [status, signLabel, openMs.map((m) => m.id).join()]);
  if (!data) return <Loading error={error} rows={5} />;

  const run = async (key: string, a: Act) => {
    if (a.fields.length) { setAct(a); return; }
    setBusy(key);
    try { await a.run({}); notify.ok(t('已办：{0}', { 0: a.title })); reload(); } catch (e) { notify.err(e); }
    setBusy('');
  };
  // 双周表从底部弹出原来的登记表（旧组件，放在 Legacy 容器里）
  function openBiweekly(bw: BiweeklyStatus) {
    const rows = data!.bwr.filter((r) => r.project_id === bw.project_id).sort((a, b) => b.period_start.localeCompare(a.period_start));
    setSheet({ title: t('登记双周表：{0}', { 0: bw.unit_name }), body: <Legacy><ReportForm unit={bw} period={bw.period_start} cur={rows.find((r) => r.period_start === bw.period_start)} last={rows.find((r) => r.period_start < bw.period_start)}
      onSaved={() => { reload(); setTimeout(() => setSheet(null), 600); }} /></Legacy> });
  }

  // ---------- 等你：把要本人动手的条目收拢 ----------
  function collect(): Wait[] {
    const d = data!;
    const out: Wait[] = [];
    // 正在开的会，本人还没签到
    for (const m of toSign) out.push({ key: `meet:${m.id}`, icon: Users, title: t('签到：{0}', { 0: meetingName(m) }), sub: t('正在开'), open: () => setAct(signInAct(openMs, [m])), sort: -2 });
    // 主线任务（中心负责人布置）
    const waiting = new Set(d.uapps.filter((x) => x.proposed).map((x) => x.id));
    const ownUnits = d.projects.filter((u) => u.layer === 'paper' && u.owner_id === me.id && u.unit_status !== 'ended');
    const myThesis = d.th.find((x) => x.owner_id === me.id);
    for (const r of d.ditems.filter((x) => x.user_id === me.id && (x.status === 'open' || x.status === 'overdue'))) {
      const due = r.due_at ? left(r.due_at) : null;
      const acts: Act[] = [];
      if (r.cond === 'thesis_unit') {
        const active = ownUnits.find((u) => u.unit_status === 'active' && !waiting.has(u.id));
        if (active && !myThesis) acts.push({ label: t('标记「{0}」', { 0: active.name }), ok: true, title: t('标记毕业论文研究单元'), fields: [], run: () => rpc('set_unit_thesis', { unit: active.id, on: true }) });
      } else if (r.cond === 'thesis_biweekly') {
        const bw = d.bws.find((b) => b.project_id === r.project_id);
        if (bw?.can_fill && bw.open) acts.push({ label: t('登记'), ok: true, title: t('登记双周表'), fields: [], run: async () => openBiweekly(bw) });
      }
      const coins = num(r.coins);
      // 助理岗的「登记 GitHub 账号」（0651）到轮转一栏去填
      out.push({ key: `main:${r.id}`, icon: Flag, title: r.title, href: r.cond === 'assist_github' ? '#/tasks/rotation' : '#/tasks/main', acts, late: !!due?.late || r.status === 'overdue', due: r.due_at, sort: -1,
        sub: [t('主线'), due?.text, coins > 0 ? `+${n1(coins)}` : ''].filter(Boolean).join(' · ') });
    }
    // 待办（岗位上的事和本期的事）
    const posts: Post[] = me.role === 'director' ? [] : ([
      (me.role === 'finance' || can(me, 'request.process', 'ledger.post')) && 'finance', can(me, 'hr.manage') && 'hr', can(me, 'budget.evaluate') && 'secretary',
      (d.aper.length > 0 || d.assist.length > 0) && 'assist',
    ].filter(Boolean) as Post[]);
    const postOf = (x: MyTodo): Post | null => posts.find((k) => POST_KINDS[k].test(x.kind)) ?? null;
    const aOpen = d.assist.filter((x) => x.user_id === me.id && !x.finished_at);
    for (const a of aOpen) {
      const hl = num(a.hours_left), od = num(a.overdue_days);
      out.push({ key: `assist:${a.id}`, icon: CircleDot, title: t('议题 #{0}：{1}', { 0: a.issue, 1: a.title }), href: a.url ?? '#/tasks/rotation', late: od > 0, due: a.due_at,
        sub: [POST_NAME.assist, a.paused ? t('等待审查，计时暂停') : od > 0 ? t('已逾期 {0} 天', { 0: Math.ceil(od) }) : t('剩 {0} 小时', { 0: Math.max(1, Math.round(hl)) }), t('按期 +{0}', { 0: n1(rule('issue_ontime')) })].join(' · ') });
    }
    // 质疑的回应和组队已取消，这两类待办不列
    // 研究单元任务（unit_task_*）不在这里列：下面按研究单元分组，做完的打勾
    for (const x of d.todos.filter((y) => !y.kind.startsWith('w_dtask') && !y.kind.startsWith('unit_task_') && !/^i_query_(open|join)$/.test(y.kind))) {
      const k = postOf(x);
      if (k === 'assist' && x.kind === 'f_gh_issue' && aOpen.length) continue;
      const short = /^biweekly_(late|open)$/.test(x.kind) ? t('双周表 · {0}', { 0: d.projects.find((u) => u.id === x.obj_id)?.name ?? x.title.split(/\s|本期/)[0] }) : x.title;
      const lateDays = x.kind === 'biweekly_late' ? Math.max(1, -daysTo(periodStart(now))) : x.due && day(x.due) < now ? -daysTo(x.due) : 0;
      const r = x.obj_kind === 'request' ? d.reqs.find((y) => y.id === x.obj_id) : undefined;
      const rw = KIND_COIN[x.kind] ? rule(KIND_COIN[x.kind]) : 0;
      const acts = actsOf(x);
      if (x.kind === 'biweekly_open' && x.obj_id) { const bw = d.bws.find((b) => b.project_id === x.obj_id); if (bw?.can_fill) acts.push({ label: t('填写'), ok: true, title: t('登记双周表'), fields: [], run: async () => openBiweekly(bw) }); }
      out.push({ key: `${x.kind}:${x.obj_id ?? x.title}`, icon: iconOf(x.kind), href: x.link, acts, due: x.due, sort: x.sort, late: x.tone === 'bad' || lateDays > 0,
        title: r ? `${r.title} · ¥${money(r.amount)}` : short,
        sub: [k ? POST_NAME[k] : short.startsWith(x.tag ?? '\u0000') ? '' : x.tag, lateDays > 0 ? t('逾期 {0} 天', { 0: lateDays }) : x.due ? t('{0} 截止', { 0: day(x.due).slice(5) }) : '', r?.project_name, rw > 0 ? `+${n1(rw)}` : ''].filter(Boolean).join(' · ') });
    }
    // 研究单元：Aldine 上的署名对不上人，去认领
    for (const u of d.units.filter((y) => y.mine)) {
      const up = d.uprog.find((y) => y.project_id === u.id);
      if (up && up.unclaimed.length > 0) out.push({ key: `aldine:${u.id}`, icon: Layers, title: t('认领 Aldine 署名 · {0}', { 0: u.name }), href: unitHref(u.id), sub: t('有 {0} 个署名对不上人', { 0: up.unclaimed.length }) });
    }
    // 开着征稿、本人还没提交的报告申请
    for (const x of d.applyOpen.filter((y) => y.eligible && !y.applied)) out.push({ key: `pitch:${x.session_id}`, icon: Megaphone, title: t('报告申请 · {0}主题研讨会', { 0: x.seminar_name }), href: x.url, sub: t('{0} 开会 · 截止 {1}', { 0: x.starts_at, 1: x.cfp_until }) });
    // 还没有接过智能体的，在最后提示一行；接上就没有了
    if (!d.tokens.some((x) => x.mine && x.live)) out.push({ key: 'agent', icon: Bot, title: t('连接智能体'), sub: t('接上后可以让它查数据、写稿、办手续'), href: '#/agent' });
    // 逾期的在前，其余按截止日
    // 正在开的会、主线任务在最前；其余逾期的在前，再按截止日
    const head = (w: Wait) => Math.min(0, w.sort ?? 0);
    return out.map((w, i) => ({ w, i })).sort((a, b) => head(a.w) - head(b.w) || Number(!!b.w.late) - Number(!!a.w.late) || (a.w.due ?? '9').localeCompare(b.w.due ?? '9') || a.i - b.i).map((x) => x.w);
  }
  // 每一类待办能当场办的动作
  function actsOf(x: MyTodo): Act[] {
    const d = data!;
    const id = x.obj_id ?? '';
    switch (x.kind) {
      // 待中心负责人决定的事项：退回要写理由，同意即生效
      case 'director_decide': { const w = d.dec.find((y) => y.id === id), [yes, back] = decideActs({ id, title: x.title, kind: w?.kind, needs_talk: w?.needs_talk, ref_id: w?.ref_id });
        return [{ label: t('退回'), title: back.title, fields: back.fields, run: back.run }, { label: t('同意'), ok: true, title: yes.title, hint: yes.hint, fields: yes.fields, run: yes.run }]; }
      case 'labor_confirm': return [{ label: t('退回'), title: t('退回劳务'), hint: x.title, fields: [{ name: 'note', label: t('退回原因') }], run: (v) => rpc('decide_labor', { id, ok: false, note: v.note }) },
        { label: t('确认'), ok: true, title: t('确认劳务'), fields: [], run: () => rpc('decide_labor', { id, ok: true, note: null }) }];
      case 'outcome_check': return [{ label: t('不符'), title: t('成果不符'), hint: x.title, fields: [{ name: 'note', label: t('不属实或不符合的原因') }], run: (v) => rpc('check_outcome', { id, ok: false, note: v.note }) },
        { label: t('核对无误'), ok: true, title: t('成果核对'), fields: [], run: () => rpc('check_outcome', { id, ok: true, note: null }) }];
      case 'transcript_confirm': { const ev = x.link.match(/#\/live\/([0-9a-f-]{36})/)?.[1];
        return ev ? [{ label: t('核对完毕'), ok: true, title: t('逐字稿核对完毕'), fields: [], run: () => rpc('confirm_transcript', { event: ev }) }] : []; }
      case 'petty_approve': return [{ label: t('驳回'), title: t('驳回备用金'), hint: x.title, fields: [{ name: 'note', label: t('驳回原因') }], run: (v) => rpc('decide_petty_cash', { id, action: 'reject', note: v.note }) },
        { label: t('批准'), ok: true, title: t('批准备用金'), fields: [], run: () => rpc('decide_petty_cash', { id, action: 'approve', note: null }) }];
      case 'petty_settle': { const r = d.petty.find((y) => y.id === id); if (!r) return [];
        return [{ label: t('核销'), ok: true, title: t('核销备用金：{0}，领用 {1}', { 0: r.requester_name, 1: money(r.amount) }),
          hint: t('预算行：{0} {1}。填写凭票据实际支出的金额，未使用部分视为退回。实际支出须对应同一预算行上一笔已批准的支出申请，全额退回的无需选择。', { 0: r.project_code ?? '', 1: r.line_purpose ?? '' }),
          fields: [{ name: 'spent', label: t('实际支出（元）'), type: 'number', value: String(num(r.amount)) }, { name: 'settled_on', label: t('核销日'), type: 'date', value: now },
            { name: 'request_id', label: t('对应支出申请（实际支出大于 0 时必选）'), required: false, options: d.reqs.filter((y) => y.budget_line_id === r.budget_line_id && ['committed', 'at_school', 'posted'].includes(y.status)).slice(0, 60).map((y): [string, string] => [y.id, `${day(y.created_at)} ${y.title} ${money(y.amount)}`]) },
            { name: 'note', label: t('说明'), required: false }],
          run: (v) => rpc('settle_petty_cash', { id, spent: v.spent, settled_on: v.settled_on, note: v.note || null, request_id: v.request_id || null }) }]; }
      case 'f_task_claim': return [{ label: t('领取'), ok: true, title: t('领取任务'), fields: [], run: () => rpc('claim_task', { id }) }];
      case 'unit_task_target': { const u = d.utask.find((y) => y.project_id === id && y.code === 'target'); const pj = d.projects.find((y) => y.id === id);
        return [{ ...targetAct(id, pj?.name ?? '', u?.target_venue ?? null, u?.target_due ?? null), label: t('设定'), ok: true }]; }
      case 'req_confirm': case 'req_check': case 'req_approve': case 'req_over': { const r = d.reqs.find((y) => y.id === id); if (!r) return [];
        const keep = [t('确认'), t('不同意'), t('核对通过'), t('退回'), t('批准'), t('驳回')];
        // 左滑时最右的是主操作：通过一类放在最后
        return actionsFor(me, r, []).filter((a) => keep.includes(a.label)).map((a, i): Act => ({ ...a, label: a.label === t('核对通过') ? t('通过') : a.label, ok: i === 0 })).reverse(); }
    }
    return [];
  }

  const shown = more ? waits : waits.slice(0, 8);
  const waitRow = (w: Wait) => {
    const Icon = w.icon;
    const body = <>
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1"><div className="line-clamp-2">{w.title}</div>{w.sub && <div className={cn('truncate text-small text-muted-foreground', w.late && 'text-bad')}>{w.sub}</div>}</div>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-[var(--zz-label-3)]" />
    </>;
    const cls = 'flex min-h-12 w-full items-center gap-3 px-3.5 py-2 text-left text-body hover:bg-[var(--zz-fill)]';
    const inner = w.href ? <a href={w.href} target={/^https?:/.test(w.href) ? '_blank' : undefined} rel="noreferrer" className={cls}>{body}</a>
      : <button type="button" onClick={w.open} className={cls}>{body}</button>;
    return w.acts?.length
      ? <SwipeRow key={w.key} className={line} actions={w.acts.map((a) => ({ label: a.label, primary: !!a.ok, onClick: () => { if (busy !== w.key) run(w.key, a); } }))}>{inner}</SwipeRow>
      : <div key={w.key} data-row="" className={line}>{inner}</div>;
  };

  // 研究单元任务：每个研究单元一组（原来研究单元卡片上的任务行），做完的朱红实心勾，没做的可以点进去办
  const unitGroups = [...new Set(data.utask.map((x) => x.project_id))].map((id) => ({ id, name: data.projects.find((p) => p.id === id)?.name ?? t('研究单元'),
    xs: data.utask.filter((x) => x.project_id === id).sort((a, b) => a.sort - b.sort) }));
  const unitTaskRow = (u: { id: string; name: string }, x: UnitTask) => {
    const bad = x.missed, done = x.done && !bad;
    const label = x.code === 'stall' ? (bad ? t('已停滞：有一期没有达到「有推进」') : t('没有停滞')) : x.code === 'ontime' && x.due ? t('按期投稿（{0} 截止）', { 0: day(x.due).slice(5) }) : UNIT_TASK_LABEL[x.code] ?? x.label;
    const goCls = 'shrink-0 text-sub font-medium text-brand hover:underline';
    const go = !x.is_owner || done ? null : x.code === 'target'
      ? <button type="button" className={goCls} onClick={() => setAct({ ...targetAct(u.id, u.name, x.target_venue, x.target_due), label: t('设定') })}>{t('设定')}</button>
      : <a className={goCls} href={x.code === 'aldine' ? unitHref(u.id) : x.link}>{x.code === 'aldine' ? t('绑定') : x.code === 'progress' ? (x.link.endsWith('/biweekly') ? t('去办') : t('交阶段稿')) : x.code === 'stall' ? t('去办') : t('登记投稿')}</a>;
    return <div key={`${u.id}:${x.code}`} title={UNIT_TASK_HINT[x.code]} className={cn('flex min-h-11 items-center gap-3 px-3.5 py-2 text-body', line)}>
      <CheckCircle checked={done} label={label} size={20} />
      <span className={cn('min-w-0 flex-1 truncate', done && 'text-muted-foreground', bad && 'text-bad')}>{label}{x.code === 'ontime' && bad ? t(' · 已过截止日，记一次未按期') : ''}</span>
      {x.code !== 'stall' && !done && !bad && num(x.coins) > 0 && <span className="shrink-0 text-sub text-muted-foreground tabular-nums">+{n1(x.coins)}</span>}
      {go}
    </div>;
  };

  // ---------- 今天 ----------
  const attr = data.attrs.find((a) => a.user_id === me.id);
  const streak = attr?.streak ?? 0;
  const myUnits = data.units.filter((u) => u.mine && u.unit_status === 'active');
  const rev = revisionAct(td, myUnits, data.queries);
  const revPush = revisionAct(td, myUnits, data.queries, true);
  const review = td?.pick_snapshot ? reviewActOf(td) : null;
  const todayRow = (key: string, done: boolean, label: ReactNode, right: ReactNode, go: (() => void) | null) => (
    <div key={key} className={cn('flex min-h-11 items-center gap-3 px-3.5 py-1.5', line)}>
      <CheckCircle checked={done} label={typeof label === 'string' ? label : key} onChange={!done && go ? () => go() : undefined} />
      {!done && go ? <button type="button" className="line-clamp-2 min-w-0 flex-1 text-left" onClick={go}>{label}</button> : <span className={cn('line-clamp-2 min-w-0 flex-1', done && 'text-muted-foreground')}>{label}</span>}
      <span className="shrink-0 text-sub text-muted-foreground tabular-nums">{right}</span>
    </div>
  );
  const pushLabel = td?.pick_query_body ? t('推进 · {0}', { 0: td.pick_query_body }) : t('推进 · 队里没有未回应的质疑');
  const reviewLabel = td?.pick_snapshot ? t('审阅「{0}」第 {1} 次阶段稿', { 0: td.pick_snapshot_project_name ?? '', 1: td.pick_snapshot_seq ?? '' }) : t('审阅 · 近两期没有其他研究单元的阶段稿');
  // 有岗位、又不在研究单元里的人没有修订、推进这几件事，不显示「今天」
  const todaySec = !iterates ? null : <Sec title={t('今天')} className="max-md:order-1">
    <div className={cn('flex items-center gap-3 px-3.5 py-3', line)}>
      <ProgressRing value={todayDone / 3} size={48} stroke={5} label={t('今天三项做了 {0} 项', { 0: todayDone })}>{todayDone}/3</ProgressRing>
      <div className="min-w-0"><b className="block text-body font-semibold">{todayDone === 3 ? t('三项都做完了') : t('还差 {0} 项', { 0: 3 - todayDone })}</b>
        <small className="text-small text-muted-foreground">{t('连续全勤 {0} 期', { 0: streak })}</small></div>
    </div>
    {/* 连续修订天数取 api.today_mine.rev_streak（今天已登记时含今天） */}
    {todayRow('rev', !!td?.rev_done, t('修订'), td?.rev_done ? (td.rev_streak > 1 ? t('连续 {0} 天', { 0: td.rev_streak }) : t('已登记')) : rule('daily') > 0 ? `+${n1(rule('daily'))}` : '', () => run('today:rev', rev))}
    {todayRow('push', !!td?.push_done, pushLabel, '', td?.pick_query ? () => run('today:push', revPush) : () => { navTo('#/iterate'); })}
    {todayRow('review', !!td?.review_done, reviewLabel, rule('review_note') > 0 && !td?.review_done ? `+${n1(rule('review_note'))}` : '', review ? () => run('today:review', review) : null)}
  </Sec>;

  // ---------- 币 ----------
  const coin = data.coin[0];
  const price = num(coin?.price);
  const exp = coin?.next_expiry ? day(coin.next_expiry) : null;
  const coinRow = (label: string, v: ReactNode) => <a href="#/mine/coin" className={cn('flex min-h-11 w-full items-center gap-3 px-3.5 py-2 text-left text-body hover:bg-[var(--zz-fill)]', line)}>
    <span className="min-w-0 flex-1">{label}</span><span className="shrink-0 text-sub text-muted-foreground tabular-nums">{v}</span><ChevronRight aria-hidden className="size-4 shrink-0 text-[var(--zz-label-3)]" /></a>;

  return <div className="mx-auto grid max-w-[1320px] items-start gap-5 pt-4 pb-8 max-md:pt-2 md:grid-cols-[minmax(0,8fr)_minmax(250px,4fr)] xl:gap-8">
    <Sec title={t('等你')} className="max-md:order-2">
      {waits.length || unitGroups.length ? shown.map(waitRow) : <p className="px-3.5 py-3 text-sub text-muted-foreground">{t('现在没有等你办的事。')}{canUse && <> <a className="text-brand hover:underline" href={researchHref()}>{t('去研究目录')}</a></>}</p>}
      {waits.length > 8 && <button type="button" className="w-full px-3.5 py-2.5 text-sub text-muted-foreground hover:bg-[var(--zz-fill)]" onClick={() => setMore(!more)}>{more ? t('收起') : t('展开其余 {0} 项', { 0: waits.length - 8 })}</button>}
      {unitGroups.map((u) => <div key={u.id} className={line}>
        <a href={unitHref(u.id)} className="block truncate px-3.5 pt-2.5 pb-0.5 text-small text-muted-foreground hover:text-foreground">{t('研究单元 · {0}', { 0: u.name })}</a>
        {u.xs.map((x) => unitTaskRow(u, x))}</div>)}
    </Sec>
    <div className="contents md:block md:space-y-5">{todaySec}
    <Sec title={t('币')} className="max-md:order-3">
      {coinRow(t('名义币'), exp ? t('{0}，{1} 月 {2} 日作废', { 0: n1(coin?.nominal), 1: Number(exp.slice(5, 7)), 2: Number(exp.slice(8, 10)) }) : n1(coin?.nominal))}
      {/* 金只给实际币（与「我的 › 币」一致）：数字用金色，名义币和可换卡时用中性色 */}
      {coinRow(t('实际币'), <><span className="font-semibold text-gold">{n1(coin?.real)}</span>{price > 0 && t('，可换 {0} 卡时', { 0: n1(num(coin?.real) / price) })}</>)}
    </Sec></div>
    {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger}
      onSubmit={(v) => act.run(v).then(() => { notify.ok(t('已办：{0}', { 0: act.title })); reload(); })} onClose={() => setAct(null)} />}
    <Panel title={sheet?.title ?? ''} open={!!sheet} onClose={() => setSheet(null)}>{sheet?.body}</Panel>
    <MintPrompt me={me} />
  </div>;
}
