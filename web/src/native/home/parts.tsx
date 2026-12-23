// 首页和「我的」用到的几块（原生页面）：签到与自建会议的表单、当日三项的登记表单、本回合日历、代币面板。
// 数据、接口和文字与改版前的 pages/HomeMore.tsx、live.tsx SignIn 相同。时间一律按北京时间。
import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from 'cn';
import { rpc, useViews, type Me, type Project, type ProjectTag } from '../../api';
import { day, num, today } from '../../ui';
import type { Query } from '../../iterate';
import { hoursValid, type UnitPool, type UnitShare } from '../../token';
import { SnapshotOpen } from '../../pdfview';
import { unitHref } from '../../unitBasics';
import { bjTime } from '../../schedule';
import { meetingName, type Meeting } from '../../live';
import type { CalMark, TodayMine } from '../../pages/HomeMore';
import { t, tn, LOCALE } from '../../i18n';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ActDialog, Loading, Panel, notify, type Field } from '../kit';

export interface Act { label: string; title: string; hint?: ReactNode; fields: Field[]; ghost?: boolean; ok?: boolean; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const WEEK = [t('周日'), t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六')];
export const n1 = (v: string | number | null | undefined) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const addDays = (d: string, k: number) => new Date(Date.parse(`${day(d)}T00:00:00Z`) + k * 864e5).toISOString().slice(0, 10);

export const Reward = ({ v }: { v: ReactNode }) => <span className="font-medium tabular-nums">{v}</span>;   // 名义币数，中性色
export const None = ({ children }: { children: ReactNode }) => <p className="py-2 text-sm text-muted-foreground">{children}</p>;

// ---------- 签到、自建会议（首页工具栏的主操作和分组按钮；与 live.tsx 的 SignIn 相同） ----------
export const signInAct = (open: Meeting[], todo: Meeting[]): Act => ({ title: todo.length ? t('签到：{0}', { 0: todo.map(meetingName).join(t('、')) }) : t('签到'), label: t('签到'),
  hint: open.length ? t('签到码在会上共享屏幕的第一页（开会的人共享的正则会议现场页）。正在开的会：{0}。', { 0: open.map(meetingName).join(t('、')) }) : t('现在没有正在开的会。'), fields: [{ name: 'code', label: t('四位签到码') }],
  run: (v) => rpc('check_in', { code: v.code }) });
export const selfMeetAct = (): Act => ({ title: t('自建会议'), label: t('开会'), hint: t('自己组织的会也可以在正则上开：有签到码，可以挂飞书或 Zoom 会议自动签到，散会后挂纪要。自建会议只作记录，不计入日常任务。'),
  fields: [{ name: 'title', label: t('题目') }], run: async (v) => { const id = await rpc('open_meeting', { kind: 'other', seminar: null, title: v.title }); location.hash = `#/live/${id}`; } });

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

// ---------- 当日三项：修订、推进登记表单和审阅提交意见（首页「今天」勾一项就是打开这一项） ----------
// 推进：当日修订时选上队里抽到的那条质疑即算推进，所以和修订是同一张表
export function revisionAct(td: TodayMine | undefined, units: { id: string; name: string }[], queries: Query[], push = false): Act {
  const myQ = queries.filter((q) => q.status === 'open' && q.in_team);
  return { label: t('登记'), title: push ? t('登记推进') : t('登记当日修订'), hint: t('当日第一次修订稿件后登记，记入贞。修订的是哪个研究单元的稿子；推进了队里的某条质疑的，一并选上。'),
    fields: [{ name: 'project', label: t('研究单元'), options: [...units.map((u): [string, string] => [u.id, u.name]), ...myQ.filter((q) => !units.some((u) => u.id === q.project_id)).map((q): [string, string] => [q.project_id, q.project_name])].filter((x, i, a) => a.findIndex((y) => y[0] === x[0]) === i), value: td?.pick_query_project ?? units[0]?.id ?? '' },
      { name: 'query', label: t('推进的质疑'), options: myQ.map((q): [string, string] => [q.id, `${q.project_name} · ${q.axis_label}：${q.body.slice(0, 30)}`]), required: false, value: td?.pick_query ?? '' },
      { name: 'note', label: t('改了什么'), required: false }],
    run: (v) => rpc('log_revision', { project: v.project, query: v.query || null, note: v.note || null }) };
}
export function reviewActOf(td: TodayMine): Act {
  return { label: t('提交意见'), title: t('审阅：{0} 第 {1} 次阶段稿', { 0: td?.pick_snapshot_project_name ?? '', 1: td?.pick_snapshot_seq ?? '' }),
    hint: <>{tn('打开 {0}，读其中一节并提交意见。负责人采纳的意见记入「利」，可在下一次研讨会上作为质疑提出。', { 0: td?.pick_snapshot ? <SnapshotOpen key="s" className="text-brand underline underline-offset-2" snap={{ id: td.pick_snapshot, link: td.pick_snapshot_link ?? '#', title: td.pick_snapshot_project_name, seq: td.pick_snapshot_seq ?? undefined }} label={t('阶段稿')} /> : t('阶段稿') })}</>,
    fields: [{ name: 'body', label: t('意见'), type: 'area' }], run: (v) => rpc('submit_review', { snapshot: td?.pick_snapshot, body: v.body }) };
}

// ---------- 研究单元任务：设定投稿目标（首页「等你」里的「设定投稿目标」一行） ----------
export const targetAct = (unit: string, name: string, venue: string | null, due: string | null): Act => ({ label: t('保存'), title: t('设定投稿目标：{0}', { 0: name }),
  hint: t('目标会议写简称和年份，如 ACL 2027；投稿截止日按北京时间。两项都填了即算设定，改目标不再另发名义币。截止日之前登记了投稿的另发按期投稿的名义币；过了截止日没投的只记一次未按期，不扣名义币。'),
  fields: [{ name: 'venue', label: t('目标会议'), value: venue ?? '' }, { name: 'due', label: t('投稿截止日'), type: 'date', value: due ? day(due) : '' }],
  run: async (v) => {
    if ((v.venue ?? '').trim() !== (venue ?? '')) await rpc('set_unit_basic', { unit, field: 'target_venue', value: (v.venue ?? '').trim() || null });
    if ((v.due ?? '') !== (due ? day(due) : '')) await rpc('set_unit_basic', { unit, field: 'target_due', value: v.due || null });
  } });

// ---------- 代币：名义币、实际币、份额与投入（点三种币或「结算 · 代币」打开） ----------
interface CoinMineFull { balance: string; expiring: string; next_expiry: string | null; price: string | null; rate: string | null; salary: string | null; nominal?: string; real?: string; real_frozen?: string }
interface TaskRule { code: string; label: string; amount: string; quarter_cap: number | null; streak: Record<string, number> | null; unit: string | null; sort: number; quarter_total_cap: string }
interface TaskAward { id: string; user_id: string; code: string; label?: string; amount: string; q_start: string; note?: string | null; created_at?: string; capped?: string | null }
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
  const rules = data.rules.filter((r) => !r.code.startsWith('course_') && r.code !== 'duty_vote').sort((a, b) => a.sort - b.sort);
  // 今天已得（原首页「今天已完成」）：今天（北京时间）做任务得的名义币，同一件事做了几次的并成一行
  const bj = (v: string) => new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
  const todayGot: { label: string; n: number; sum: number }[] = [];
  for (const a of data.awards.filter((x) => x.user_id === me.id && x.created_at && bj(x.created_at) === today()).sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)))) {
    const label = (a.note && a.note !== a.label ? a.note : a.label ?? '').replace(/\s+\d{2}-\d{2}$/, '');
    const g = todayGot.find((y) => y.label === label);
    if (g) { g.n++; g.sum += num(a.amount); } else todayGot.push({ label, n: 1, sum: num(a.amount) });
  }
  const investAct: Act = { label: t('投入'), title: t('投给研究单元'), hint: t('名义币和实际币都只能投给研究单元换资源，投入后都成为研究单元的名义币，当季作废，由负责人换 GPU 卡时或 API 额度。先扣快过期的名义币，再扣实际币。投给哪个研究单元不限。'),
    fields: [{ name: 'project', label: t('研究单元'), options: data.projects.filter((x) => x.layer === 'paper' && x.active && !waiting.has(x.id)).sort((a, b) => Number(b.member || b.owner_id === me.id) - Number(a.member || a.owner_id === me.id) || a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}${x.member || x.owner_id === me.id ? t('（本人所在）') : ''}`]) },
      { name: 'amount', label: t('投入数'), type: 'number' }, { name: 'note', label: t('说明'), required: false }],
    run: (v) => rpc('invest_coins', { project: v.project, amount: v.amount, note: v.note || null }) };
  const hint = 'text-xs leading-relaxed text-muted-foreground';
  const h4 = 'mt-5 mb-2 flex items-baseline gap-2 text-sm font-semibold';
  // 朱红只给主操作、选中、完成和进度；金只给实际币，名义币和标价用中性色
  const num3 = (k: string, v: ReactNode, e: ReactNode, tone = 'text-foreground') => <div className="rounded-xl bg-muted px-3 py-2.5"><small className="block text-xs text-muted-foreground">{k}</small><b className={cn('block text-2xl font-semibold tabular-nums', tone)}>{v}</b><em className="text-[11px] not-italic text-muted-foreground">{e}</em></div>;
  return <div className="space-y-3 text-sm">
    <div className="grid grid-cols-3 gap-2">
      {num3(t('名义币'), n1(coin?.nominal), <>{t('季末作废')}{coin?.next_expiry ? ` · ${day(coin.next_expiry)}` : ''}</>)}
      {num3(t('实际币'), n1(coin?.real), t('不过期'), 'text-gold')}
      {num3(t('卡时标价'), price ? n1(price) : '—', t('每卡时'))}
    </div>
    {num(coin?.real_frozen) > 0 && <p className={hint}>{t('另有 {0} 实际币已冻结：离开中心期间不能投入或兑换，重新在岗后恢复。', { 0: n1(coin?.real_frozen) })}</p>}
    {num(coin?.balance) > 0 && <Button size="sm" onClick={() => setAct(investAct)}>{t('投给研究单元')}</Button>}
    {todayGot.length > 0 && <><h4 className={h4}>{t('今天已得')}<small className="font-normal text-muted-foreground">{t('{0} 项 · +{1}', { 0: todayGot.reduce((x, g) => x + g.n, 0), 1: n1(todayGot.reduce((x, g) => x + g.sum, 0)) })}</small></h4>
      <ul className="divide-y text-[13px]">{todayGot.map((g) => <li key={g.label} className="flex justify-between gap-2 py-1.5"><span className="min-w-0 truncate">{g.label}{g.n > 1 ? <em className="ml-1 text-xs not-italic text-muted-foreground">×{g.n}</em> : null}</span><Reward v={`+${n1(g.sum)}`} /></li>)}</ul></>}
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
        <span>{tn('做任务换币：本季度已得 {0} / 上限 {1}', { 0: <b key="g" className="font-semibold">{n1(got)}</b>, 1: n1(cap) })}</span><ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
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
