// 首页任务面板的几块（原生页面，shadcn/ui）：签到、本回合日历、任务 · 今日、研究单元任务、代币面板、声望雷达、本期有推进三项。
// 数据、接口和文字与改版前的 pages/HomeMore.tsx、live.tsx SignIn、unitProgress.tsx ProgressParts 相同。时间一律按北京时间。
import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, AlertTriangle } from 'lucide-react';
import { cn } from 'cn';
import { rpc, useViews, type Me, type Project, type ProjectTag } from '../../api';
import { day, num, today } from '../../ui';
import type { ApplyOpen, Query } from '../../iterate';
import { hoursValid, type UnitPool, type UnitShare } from '../../token';
import { word } from '../../terms-ui';
import { SnapshotOpen } from '../../pdfview';
import { unitHref } from '../../unitBasics';
import { bjTime } from '../../schedule';
import { meetingName, type Meeting } from '../../live';
import type { UnitProgress } from '../../unitProgress';
import type { CalMark, TodayMine, UnitTask } from '../../pages/HomeMore';
import { UNIT_TASK_HINT } from '../../pages/HomeMore';
import { t, tn, LOCALE } from '../../i18n';
import { Button, buttonVariants } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ActDialog, Loading, Panel, notify, type Field } from '../kit';

export interface Act { label: string; title: string; hint?: ReactNode; fields: Field[]; ghost?: boolean; ok?: boolean; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const WEEK = [t('周日'), t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六')];
const AX: Record<string, string> = { li: t('理'), ju: t('据'), ti: t('体'), yong: t('用') };
export const n1 = (v: string | number | null | undefined) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const addDays = (d: string, k: number) => new Date(Date.parse(`${day(d)}T00:00:00Z`) + k * 864e5).toISOString().slice(0, 10);

// 一行事项：左边标题与说明，右边操作。late 左边一道红，done 变淡
export function ItemRow({ title, sub, op, late, done, no, href, wrap }: { title: ReactNode; sub?: ReactNode; op?: ReactNode; late?: boolean; done?: boolean; no?: ReactNode; href?: string; wrap?: boolean }) {
  return (
    <div className={cn('flex items-center gap-3 border-b py-2.5 last:border-b-0', late && '-ml-3 border-l-2 border-l-bad pl-2.5', done && 'opacity-55', wrap && 'flex-wrap')}>
      <div className="min-w-0 flex-1">
        {no && <div className="font-mono text-[11px] tracking-wide text-muted-foreground">{no}</div>}
        {href ? <a href={href} className="block truncate font-medium hover:text-brand">{title}</a> : <div className="font-medium">{title}</div>}
        {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
      </div>
      {op && <div className={cn('flex shrink-0 flex-wrap items-center justify-end gap-1.5', wrap && 'w-full')}>{op}</div>}
    </div>
  );
}
export const Reward = ({ v }: { v: ReactNode }) => <span className="font-medium text-brand tabular-nums">{v}</span>;
export const None = ({ children }: { children: ReactNode }) => <p className="py-2 text-sm text-muted-foreground">{children}</p>;

// ---------- 签到、自建会议、正在开的会（与 live.tsx 的 SignIn 相同） ----------
export function SignInBar({ onDone }: { onDone?: () => void }) {
  const { data, reload } = useViews<{ ms: Meeting[] }>({ ms: ['meeting'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const open = data.ms.filter((m) => m.open);
  // 有会正在开、本人还没签到的：签到按钮放大、写上会名（#203）
  const todo = open.filter((m) => m.my_status !== 'present' && !m.can_run);
  const dialog = () => setAct({ title: todo.length ? t('签到：{0}', { 0: todo.map(meetingName).join(t('、')) }) : t('签到'), label: t('签到'),
    hint: open.length ? t('签到码在会上共享屏幕的第一页（开会的人共享的正则会议现场页）。正在开的会：{0}。', { 0: open.map(meetingName).join(t('、')) }) : t('现在没有正在开的会。'), fields: [{ name: 'code', label: t('四位签到码') }],
    run: (v) => rpc('check_in', { code: v.code }) });
  return (
    <div className="flex flex-wrap items-center gap-2">
      {todo.length ? <Button onClick={dialog} className="animate-pulse">{t('签到 ·')} {todo.map(meetingName).join(t('、'))}</Button> : <Button size="sm" onClick={dialog}>{t('签到')}</Button>}
      <Button size="sm" variant="outline" onClick={() => setAct({ title: t('自建会议'), label: t('开会'), hint: t('自己组织的会也可以在正则上开：有签到码，可以挂飞书或 Zoom 会议自动签到，散会后挂纪要。自建会议只作记录，不计入日常任务。'),
        fields: [{ name: 'title', label: t('题目') }], run: async (v) => { const id = await rpc('open_meeting', { kind: 'other', seminar: null, title: v.title }); location.hash = `#/live/${id}`; } })}>{t('自建会议')}</Button>
      {open.map((m) => <a key={m.id} className={buttonVariants({ size: 'sm', variant: 'link' })} href={`#/live/${m.id}`}>{tn('正在开：{0} →', { 0: meetingName(m) })}</a>)}
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(() => { reload(); onDone?.(); })} onClose={() => setAct(null)} />}
    </div>
  );
}

// ---------- 本回合日历：十四天一条，开始、半程、阶段稿，加上排了的会 ----------
export function RoundStrip({ per, marks }: { per: string; marks: CalMark[] }) {
  const now = today();
  const left = Math.max(0, Math.round((Date.parse(`${addDays(per, 13)}T00:00:00Z`) - Date.parse(`${now}T00:00:00Z`)) / 864e5) + 1);
  const cells = Array.from({ length: 14 }, (_, i) => {
    const d = addDays(per, i), w = new Date(`${d}T00:00:00Z`).getUTCDay();
    const own = i === 0 ? t('开始') : i === 7 ? t('半程') : i === 13 ? t('阶段稿') : '';
    const meets = [...new Set(marks.filter((x) => day(x.held_on) === d).sort((a, b) => (a.starts_at ?? '').localeCompare(b.starts_at ?? '')).map((x) => x.starts_at ? `${x.label} ${bjTime(x.starts_at)}` : x.label))];
    return { d, w, own, meets, past: d < now, me: d === now };
  });
  return (
    <section aria-label={t('本回合日历')} className="rounded-2xl border bg-card px-4 py-3.5 md:px-5">
      <div className="mb-2.5 flex items-baseline gap-2.5">
        <b className="text-[15px] font-semibold">{t('本回合')}</b>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">{day(per).slice(5)} — {addDays(per, 13).slice(5)}</span>
        <em className="ml-auto text-xs font-semibold not-italic text-brand">{t('还剩 {0} 天', { 0: left })}</em>
      </div>
      <ol className="-mx-1 flex snap-x gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]"
        ref={(el) => { if (el && !el.dataset.done) { el.dataset.done = '1'; const me = el.querySelector<HTMLElement>('[aria-current="date"]'); if (me) el.scrollLeft = Math.max(0, me.offsetLeft - el.clientWidth / 2 + me.clientWidth / 2); } }}>
        {cells.map((c) => (
          <li key={c.d} aria-current={c.me ? 'date' : undefined}
            className={cn('flex min-h-[74px] w-[64px] shrink-0 snap-start flex-col rounded-xl px-2 py-1.5 text-left md:w-auto md:flex-1',
              c.me ? 'bg-foreground text-background' : 'bg-muted', c.past && !c.me && 'opacity-55', (c.own || c.meets.length > 0) && !c.me && 'ring-1 ring-border')}>
            <small className={cn('text-[11px]', c.me ? 'text-background/70' : 'text-muted-foreground')}>{WEEK[c.w]}</small>
            <b className="text-lg font-semibold leading-tight tabular-nums">{c.d.slice(8)}</b>
            {c.own && <em className={cn('text-[11px] not-italic', c.me ? 'text-background' : 'text-brand')}>{c.own}</em>}
            {c.meets.map((m) => <em key={m} className="line-clamp-2 text-[11px] not-italic leading-snug">{m}</em>)}
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---------- 任务 · 今日：当日三项日常和开着征稿的报告申请 ----------
export function TodayTab({ td, units, queries, applyOpen, daily, review, run }: {
  td: TodayMine | undefined; units: { id: string; name: string }[]; queries: Query[]; applyOpen: ApplyOpen[]; daily: number; review: number; run: (key: string, a: Act) => void }) {
  const myQ = queries.filter((q) => q.status === 'open' && q.in_team);
  const revAct: Act = { label: t('登记'), title: t('登记当日修订'), hint: t('当日第一次修订稿件后登记，记入贞。修订的是哪个研究单元的稿子；推进了队里的某条质疑的，一并选上。'),
    fields: [{ name: 'project', label: t('研究单元'), options: [...units.map((u): [string, string] => [u.id, u.name]), ...myQ.filter((q) => !units.some((u) => u.id === q.project_id)).map((q): [string, string] => [q.project_id, q.project_name])].filter((x, i, a) => a.findIndex((y) => y[0] === x[0]) === i), value: td?.pick_query_project ?? units[0]?.id ?? '' },
      { name: 'query', label: t('推进的质疑'), options: myQ.map((q): [string, string] => [q.id, `${q.project_name} · ${q.axis_label}：${q.body.slice(0, 30)}`]), required: false, value: td?.pick_query ?? '' },
      { name: 'note', label: t('改了什么'), required: false }],
    run: (v) => rpc('log_revision', { project: v.project, query: v.query || null, note: v.note || null }) };
  const reviewAct: Act = { label: t('提交意见'), title: t('审阅：{0} 第 {1} 次阶段稿', { 0: td?.pick_snapshot_project_name ?? '', 1: td?.pick_snapshot_seq ?? '' }),
    hint: <>{tn('打开 {0}，读其中一节并提交意见。负责人采纳的意见记入「利」，可在下一次研讨会上作为质疑提出。', { 0: td?.pick_snapshot ? <SnapshotOpen key="s" className="text-brand underline underline-offset-2" snap={{ id: td.pick_snapshot, link: td.pick_snapshot_link ?? '#', title: td.pick_snapshot_project_name, seq: td.pick_snapshot_seq ?? undefined }} label={t('阶段稿')} /> : t('阶段稿') })}</>,
    fields: [{ name: 'body', label: t('意见'), type: 'area' }], run: (v) => rpc('submit_review', { snapshot: td?.pick_snapshot, body: v.body }) };
  const doneMark = <span className="inline-flex items-center gap-1 text-xs font-medium text-ok"><Check className="size-3.5" />{t('已完成')}</span>;
  const later = <span className="text-xs text-muted-foreground">{t('次日更换')}</span>;
  const pitches = applyOpen.filter((x) => x.eligible && !x.applied);
  return <>
    <p className="pb-1 text-xs text-muted-foreground">{tn('{0} {1} · 本回合第 {2} 日 · 每日 0 时（北京时间）更新', { 0: today().slice(5), 1: WEEK[new Date(`${today()}T00:00:00Z`).getUTCDay()], 2: td?.day_no ?? '—' })}</p>
    <ItemRow no={t('日常 01 · 修订')} title={t('当日首次修订稿件')} done={!!td?.rev_done}
      sub={<>{td && td.rev_yesterday > 0 ? t('昨日已修订') : t('昨日没有修订')}{td?.rev_done && td.rev_streak > 0 ? t(' · 连续修订 {0} 日', { 0: td.rev_streak + 1 }) : ''} · {t('记入贞')}{daily > 0 && <> · <Reward v={`+${n1(daily)}`} /></>}</>}
      op={td?.rev_done ? doneMark : <Button size="sm" onClick={() => run('today:rev', revAct)}>{t('登记修订')}</Button>} />
    <ItemRow no={t('日常 02 · 推进')} title={td?.pick_query_body ?? t('队里没有未回应的质疑')} done={!!td?.push_done}
      sub={td?.pick_query ? t('自本人所在队伍的质疑中抽取：{0} · {1}。当日有所推进并修订稿件。', { 0: td.pick_query_project_name ?? '', 1: AX[td.pick_query_axis ?? ''] ?? '' }) : t('到「迭代」申请入队')}
      op={td?.push_done ? doneMark : td?.pick_query ? later : <a className={buttonVariants({ size: 'sm', variant: 'outline' })} href="#/iterate">{t('迭代')}</a>} />
    <ItemRow no={t('日常 03 · 审阅')} title={td?.pick_snapshot ? t('审阅「{0}」第 {1} 次阶段稿并提交意见', { 0: td.pick_snapshot_project_name ?? '', 1: td.pick_snapshot_seq ?? '' }) : t('近两期没有其他研究单元的阶段稿')} done={!!td?.review_done}
      sub={<>{t('自其他研究单元最近的阶段稿中抽取，意见被采纳的记入利')}{review > 0 && <> · <Reward v={`+${n1(review)}`} /></>}</>}
      op={td?.review_done ? doneMark : td?.pick_snapshot ? <Button size="sm" variant="outline" onClick={() => run('today:review', reviewAct)}>{t('提交意见')}</Button> : later} />
    {pitches.map((x) => <ItemRow key={`p:${x.session_id}`} no={word('pitchSubmit')} title={t('{0}主题研讨会 · {1} 开会', { 0: x.seminar_name, 1: x.starts_at })}
      sub={t('{0}截止 {1}（北京时间）', { 0: word('pitch'), 1: x.cfp_until })} op={<a className={buttonVariants({ size: 'sm' })} href={x.url}>{t('提交')}</a>} />)}
  </>;
}

// ---------- 研究单元任务：卡片上一行一项 ----------
const UNIT_TASK_LABEL: Record<UnitTask['code'], string> = { aldine: t('绑定 Aldine 项目'), target: t('设定投稿目标'), progress: t('本期有推进'), ontime: t('按期投稿'), stall: t('停滞提醒') };
export const targetAct = (unit: string, name: string, venue: string | null, due: string | null): Act => ({ label: t('保存'), title: t('设定投稿目标：{0}', { 0: name }),
  hint: t('目标会议写简称和年份，如 ACL 2027；投稿截止日按北京时间。两项都填了即算设定，改目标不再另发名义币。截止日之前登记了投稿的另发按期投稿的名义币；过了截止日没投的只记一次未按期，不扣名义币。'),
  fields: [{ name: 'venue', label: t('目标会议'), value: venue ?? '' }, { name: 'due', label: t('投稿截止日'), type: 'date', value: due ? day(due) : '' }],
  run: async (v) => {
    if ((v.venue ?? '').trim() !== (venue ?? '')) await rpc('set_unit_basic', { unit, field: 'target_venue', value: (v.venue ?? '').trim() || null });
    if ((v.due ?? '') !== (due ? day(due) : '')) await rpc('set_unit_basic', { unit, field: 'target_due', value: v.due || null });
  } });

export function UnitTasks({ unit, name, tasks, run }: { unit: string; name: string; tasks: UnitTask[]; run: (key: string, a: Act) => void }) {
  const xs = tasks.filter((x) => x.project_id === unit).sort((a, b) => a.sort - b.sort);
  if (!xs.length) return null;
  const owner = xs[0].is_owner;
  const goCls = 'ml-auto shrink-0 text-xs font-medium text-brand hover:underline';
  return <ul className="mt-2.5 space-y-1 border-t pt-2.5" aria-label={t('研究单元任务')}>{xs.map((x) => {
    const bad = x.missed, done = x.done && !bad;
    const label = x.code === 'stall' ? (bad ? t('已停滞：有一期没有达到「有推进」') : t('没有停滞')) : x.code === 'ontime' && x.due ? t('按期投稿（{0} 截止）', { 0: day(x.due).slice(5) }) : UNIT_TASK_LABEL[x.code] ?? x.label;
    const go = !owner || done ? null : x.code === 'target' ? <button type="button" className={goCls} onClick={() => run(`ut:${unit}`, targetAct(unit, name, x.target_venue, x.target_due))}>{t('设定')}</button>
      : <a className={goCls} href={x.code === 'aldine' ? unitHref(unit) : x.link}>{x.code === 'aldine' ? t('绑定') : x.code === 'progress' ? (x.link.endsWith('/biweekly') ? t('去办') : t('交阶段稿')) : x.code === 'stall' ? t('去办') : t('登记投稿')}</a>;
    return <li key={x.code} title={UNIT_TASK_HINT[x.code]} className={cn('flex items-center gap-2 text-xs', done && 'text-muted-foreground', bad && 'text-bad')}>
      <i aria-hidden className={cn('flex size-4 shrink-0 items-center justify-center rounded-full border not-italic', done && 'border-ok bg-ok text-white', bad && 'border-bad bg-bad text-white')}>
        {done ? <Check className="size-3" /> : bad ? '!' : ''}</i>
      <span className="min-w-0">{label}{x.code === 'ontime' && bad ? t(' · 已过截止日，记一次未按期') : ''}</span>
      {x.code !== 'stall' && num(x.coins) > 0 && !bad && !done && <Reward v={`+${n1(x.coins)}`} />}{go}
    </li>; })}</ul>;
}

// ---------- 本期有推进的三项（与 unitProgress.tsx 的 ProgressParts 相同，紧凑版） ----------
const who = (xs: string[]) => xs.length <= 3 ? xs.join(t('、')) : t('{0} 等 {1} 人', { 0: xs.slice(0, 3).join(t('、')), 1: xs.length });
export function ProgressMini({ p }: { p: UnitProgress }) {
  const sem = p.seminars === 0 ? t('专题会讨论 本期没有研讨会（不计）') : p.discussed ? t('专题会讨论 ✓') : t('专题会讨论 未讨论');
  const chip = (ok: boolean, na: boolean, text: string) => <li className={cn('rounded-md px-1.5 py-0.5', ok ? 'bg-ok/10 text-ok' : na ? 'bg-muted text-muted-foreground' : 'bg-muted text-foreground')}>{text}</li>;
  return <div className="mt-2 space-y-1.5 text-xs">
    {!p.bound && <p className="text-warn">{t('未绑定 Aldine，本期无法算有推进')}</p>}
    <ul className="flex flex-wrap gap-1" aria-label={t('本期有推进的三项')}>
      {chip(p.biweekly, false, p.biweekly ? t('双周表 已交') : t('双周表 未交'))}
      {chip(p.commits > 0, false, p.commits > 0 ? t('Aldine 提交 {0} 次（{1}）', { 0: p.commits, 1: who(p.authors) }) : p.bound ? t('Aldine 提交 0 次') : t('Aldine 提交 —'))}
      {chip(p.discussed && p.seminars > 0, p.seminars === 0, sem)}
    </ul>
    <p className={cn('font-medium', p.ok ? 'text-ok' : p.at_risk ? 'text-bad' : 'text-muted-foreground')}>
      {!p.dual ? t('本期仍按原口径；{0} 那一期起三项都满足才算有推进', { 0: day(p.dual_from).slice(5) })
        : p.ok ? t('本期算有推进') : p.at_risk ? t('本期不满足即停滞') : t('本期还不算有推进')}
    </p>
  </div>;
}

// ---------- 八项属性雷达：上半圈文章四项（理据体用），下半圈德行四项（元亨利贞）；按本人八项里最大的一项定刻度 ----------
export function Radar({ vals }: { vals: number[] }) {
  const c = 75, R = 53, max = Math.max(1, ...vals);
  const xy = (i: number, r: number): [number, number] => { const a = -Math.PI / 2 + (i * Math.PI) / 4; return [c + r * Math.cos(a), c + r * Math.sin(a)]; };
  const pts = (r: (i: number) => number) => Array.from({ length: 8 }, (_, i) => xy(i, r(i)).map((v) => v.toFixed(1)).join(',')).join(' ');
  const labels = [t('理'), t('据'), t('体'), t('用'), t('元'), t('亨'), t('利'), t('贞')];
  return <svg className="size-[150px] shrink-0" viewBox="0 0 150 150" role="img" aria-label={labels.map((l, i) => `${l} ${n1(vals[i])}`).join(t('，'))}>
    {[0.33, 0.66, 1].map((k) => <polygon key={k} points={pts(() => R * k)} fill="none" stroke="var(--border)" strokeWidth="1" />)}
    {labels.map((_, i) => { const [x, y] = xy(i, R); return <line key={i} x1={c} y1={c} x2={x} y2={y} stroke="var(--border)" />; })}
    <polygon points={pts((i) => Math.max(4, (vals[i] / max) * R))} fill="color-mix(in srgb, var(--brand) 18%, transparent)" stroke="var(--brand)" strokeWidth="2" />
    {labels.map((l, i) => { const [x, y] = xy(i, R + 13); return <text key={i} x={x} y={y} fontSize="11" textAnchor="middle" dominantBaseline="middle" fill={i < 4 ? 'var(--foreground)' : 'var(--muted-foreground)'}>{l}</text>; })}
  </svg>;
}

// ---------- 代币：名义币、实际币、份额与投入（点三种币或「结算 · 代币」打开） ----------
interface CoinMineFull { balance: string; expiring: string; next_expiry: string | null; price: string | null; rate: string | null; salary: string | null; nominal?: string; real?: string; real_frozen?: string }
interface TaskRule { code: string; label: string; amount: string; quarter_cap: number | null; streak: Record<string, number> | null; unit: string | null; sort: number; quarter_total_cap: string }
interface TaskAward { id: string; user_id: string; code: string; amount: string; q_start: string; capped?: string | null }
interface CoinRow { id: string; kind: 'salary' | 'mint' | 'invest' | 'expire' | 'adjust' | 'task'; amount: string; project_name: string | null; note: string | null; created_at: string }
const KIND: Record<CoinRow['kind'], string> = { salary: t('按期发放'), mint: t('成果铸造（实际币）'), invest: t('投给研究单元'), expire: t('到期作废'), adjust: t('调整'), task: t('做任务') };

function TokenBody({ me, q, onDone }: { me: Me; q: string; onDone: () => void }) {
  const { data, error, reload } = useViews<{ coin: CoinMineFull[]; ledger: CoinRow[]; shares: UnitShare[]; pools: UnitPool[]; projects: Project[]; tags: ProjectTag[]; tp: { key: string; value: unknown }[]; rules: TaskRule[]; awards: TaskAward[] }>({
    coin: ['coin_mine'], ledger: ['coin_ledger'], shares: ['unit_share'], pools: ['unit_pool'], projects: ['project'], tags: ['project_tag'], tp: ['token_param'], rules: ['coin_task_rule'], awards: ['coin_task_award', { user_id: me.id }] }, 'home-token');
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} rows={2} />;
  const coin = data.coin[0];
  const rate = coin?.rate != null ? num(coin.rate) : null, price = coin?.price != null ? num(coin.price) : null;
  const shares = data.shares.filter((s) => s.user_id === me.id);
  const inPool = shares.reduce((x, s) => x + num(s.coins), 0);
  const waiting = new Set(data.tags.filter((x) => x.proposed).map((x) => x.id));
  const mine = data.awards.filter((a) => a.user_id === me.id && a.q_start.slice(0, 10) === q);
  const got = mine.reduce((s, a) => s + num(a.amount), 0), cap = num(data.rules[0]?.quarter_total_cap ?? 3000);
  const rules = [...data.rules].sort((a, b) => a.sort - b.sort);
  const investAct: Act = { label: t('投入'), title: t('投给研究单元'), hint: t('名义币和实际币都只能投给研究单元换资源，投入后都成为研究单元的名义币，当季作废，由负责人换 GPU 卡时或 API 额度。先扣快过期的名义币，再扣实际币。投给哪个研究单元不限。'),
    fields: [{ name: 'project', label: t('研究单元'), options: data.projects.filter((x) => x.layer === 'paper' && x.active && !waiting.has(x.id)).sort((a, b) => Number(b.member || b.owner_id === me.id) - Number(a.member || a.owner_id === me.id) || a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}${x.member || x.owner_id === me.id ? t('（本人所在）') : ''}`]) },
      { name: 'amount', label: t('投入数'), type: 'number' }, { name: 'note', label: t('说明'), required: false }],
    run: (v) => rpc('invest_coins', { project: v.project, amount: v.amount, note: v.note || null }) };
  const hint = 'text-xs leading-relaxed text-muted-foreground';
  const h4 = 'mt-5 mb-2 flex items-baseline gap-2 text-sm font-semibold';
  const num3 = (k: string, v: ReactNode, e: ReactNode) => <div className="rounded-xl bg-muted px-3 py-2.5"><small className="block text-xs text-muted-foreground">{k}</small><b className="block text-2xl font-semibold text-brand tabular-nums">{v}</b><em className="text-[11px] not-italic text-muted-foreground">{e}</em></div>;
  return <div className="space-y-3 text-sm">
    <div className="grid grid-cols-3 gap-2">
      {num3(t('名义币'), n1(coin?.nominal), <>{t('季末作废')}{coin?.next_expiry ? ` · ${day(coin.next_expiry)}` : ''}</>)}
      {num3(t('实际币'), n1(coin?.real), t('不过期'))}
      {num3(t('卡时标价'), price ? n1(price) : '—', t('每卡时'))}
    </div>
    {num(coin?.real_frozen) > 0 && <p className={hint}>{t('另有 {0} 实际币已冻结：离开中心期间不能投入或兑换，重新在岗后恢复。', { 0: n1(coin?.real_frozen) })}</p>}
    {num(coin?.balance) > 0 && <Button size="sm" onClick={() => setAct(investAct)}>{t('投给研究单元')}</Button>}
    <h4 className={h4}>{t('份额与投入')}<small className="font-normal text-muted-foreground">{rate != null ? t('铸造率 {0}', { 0: rate }) : t('铸造率未挂牌')}</small></h4>
    {shares.length === 0 ? <None>{t('尚未在任何研究单元的池子里有份额。把币投给研究单元后按投入数计入。')}</None>
      : <div className="divide-y rounded-xl border">{shares.map((s) => { const pool = data.pools.find((x) => x.project_id === s.project_id); const u = data.projects.find((x) => x.id === s.project_id); const ok = (pool?.level ?? 0) >= 1;
        return <div key={s.project_id} className="flex items-center gap-2 px-3 py-2"><a href={unitHref(s.project_id)} className="min-w-0 flex-1 truncate hover:text-brand">{u?.name ?? t('研究单元')}</a>
          <span className={cn('rounded px-1.5 text-[11px]', ok ? 'bg-ok/10 text-ok' : 'bg-muted text-muted-foreground')}>{ok ? t('已解锁') : t('锁定中')}</span><b className="tabular-nums">{n1(s.coins)}</b><em className="w-10 text-right text-xs not-italic text-muted-foreground">{Math.round(num(s.share) * 100)}%</em></div>; })}</div>}
    <div className="flex items-center gap-2 rounded-xl bg-muted px-3 py-2.5 text-center">
      <div className="flex-1"><small className="block text-[11px] text-muted-foreground">{t('累计投入')}</small><b className="tabular-nums">{n1(inPool)}</b></div><i className="text-muted-foreground not-italic">→</i>
      <div className="flex-1"><small className="block text-[11px] text-muted-foreground">{t('解锁后期望铸造')}</small><b className="tabular-nums">{rate != null ? n1(inPool * rate) : '—'}</b></div><i className="text-muted-foreground not-italic">→</i>
      <div className="flex-1"><small className="block text-[11px] text-muted-foreground">{t('可换卡时')}</small><b className="tabular-nums">{rate != null && price ? n1(inPool * rate / price) : '—'}</b></div>
    </div>
    <p className={hint}>{t('池子份额按投给研究单元的币记，花掉不减。研究单元取得第一个外部成果时池子解锁，按挂牌铸造率铸造实际币到个人，实际币不过期，以后可开放兑换绩效；二、三、四级成果按系数追加。')}</p>
    {data.ledger.length > 0 && <><h4 className={h4}>{t('最近的记录')}</h4><ul className="divide-y text-[13px]">{[...data.ledger].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6).map((l) =>
      <li key={l.id} className="flex justify-between gap-2 py-1.5"><span className="min-w-0 truncate">{KIND[l.kind]}{l.kind === 'task' && l.note ? ` · ${l.note}` : l.project_name ? ` · ${l.project_name}` : ''}</span><em className="not-italic tabular-nums">{num(l.amount) > 0 ? '+' : ''}{n1(l.amount)}</em></li>)}</ul></>}
    {rules.length > 0 && <Collapsible className="rounded-xl border px-3 py-2">
      <CollapsibleTrigger className="group flex w-full items-center justify-between gap-2 text-left text-[13px]">
        <span>{tn('做任务换币：本季度已得 {0} / 上限 {1}', { 0: <b key="g" className="text-brand">{n1(got)}</b>, 1: n1(cap) })}</span><ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-2 divide-y text-[13px]">{rules.filter((r) => !r.streak).map((r) => <li key={r.code} className="flex justify-between gap-2 py-1.5"><span>{r.label}{r.quarter_cap ? t('（每季度最多 {0} 次）', { 0: r.quarter_cap }) : ''}</span><Reward v={`+${n1(r.amount)}`} /></li>)}
          {rules.filter((r) => r.streak).map((r) => <li key={r.code} className="py-1.5">{r.label}{t('：')}{Object.entries(r.streak ?? {}).map(([k, v]) => `${k}${r.unit === 'workday' ? t(' 天') : t(' 期')} +${v}`).join(t('，'))}</li>)}</ul>
        {mine.filter((a) => a.capped).slice(-3).map((a) => <p key={a.id} className={hint}>{a.capped}</p>)}
      </CollapsibleContent>
    </Collapsible>}
    <p className={hint}>{tn('代币不是经费。在正则上做事就发名义币，连续做还有奖励；名义币当季有效，季末（1、4、7、10 月最后一天）作废。实际币由研究单元的成果按池子份额铸造，不过期。换资源要投给研究单元，由负责人换 GPU 卡时（买后 {0}内有效）或 API 额度。', { 0: hoursValid(data.tp) })} <a className="text-brand underline-offset-2 hover:underline" href="#/token">{t('代币规则')}</a></p>
    {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(() => { notify.ok(t('已办：{0}', { 0: act.title })); reload(); onDone(); })} onClose={() => setAct(null)} />}
  </div>;
}

export function TokenPanel({ me, q, open, onClose, onDone }: { me: Me; q: string; open: boolean; onClose: () => void; onDone: () => void }) {
  return <Panel title={t('代币')} open={open} onClose={onClose}>{open && <TokenBody me={me} q={q} onDone={onDone} />}</Panel>;
}

export const Warn = ({ children }: { children: ReactNode }) => <p className="mt-2 flex items-start gap-1.5 text-xs text-warn"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{children}</p>;
