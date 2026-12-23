import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type Project, type ProjectTag } from '../api';
import { ActionDialog, Loading, day, num, today, type Field } from '../ui';
import type { ApplyOpen, Query } from '../iterate';
import { hoursValid, type UnitPool, type UnitShare } from '../token';
import { word } from '../terms-ui';
import { SnapshotOpen } from '../pdfview';
import { unitHref } from '../unitBasics';
import { bjTime } from '../schedule';
import { t, tn, LOCALE } from '../i18n';
import { Sheet } from './MyHome';

// 首页任务面板第二轮（0620）：原「我的 › 卡片」只在那一页的几块搬到首页——
//   一、「任务 · 今日」：当日三项日常（修订、推进、审阅）和开着征稿的报告申请；
//   二、本回合日历：首页身份一栏下面一条横向的十四天时间线（窄屏在自身里横向滑动，页面不横向溢出）；
//   三、代币：点三种币或「结算 · 代币」从底部弹出，名义币和实际币、份额与投入、铸造率、做任务换币的规则。
// 研究单元任务（0620 api.unit_task）的状态也在这里画。时间一律按北京时间。

export interface TodayMine { day: string; period_start: string; day_no: number; rev_done: boolean; rev_yesterday: number; rev_streak: number;
  pick_query: string | null; pick_query_body: string | null; pick_query_axis: string | null; pick_query_project: string | null; pick_query_project_name: string | null; push_done: boolean;
  pick_snapshot: string | null; pick_snapshot_seq: number | null; pick_snapshot_link: string | null; pick_snapshot_project_name: string | null; review_done: boolean }
export interface CalMark { held_on: string; kind: string; label: string; starts_at: string | null }
export interface UnitTask { project_id: string; is_owner: boolean; code: 'aldine' | 'target' | 'progress' | 'ontime' | 'stall'; label: string; done: boolean; missed: boolean; due: string | null;
  coins: string; link: string; sort: number; target_venue: string | null; target_due: string | null }
export interface HAct { label: string; title: string; hint?: ReactNode; fields: Field[]; ghost?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const WEEK = [t('周日'), t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六')];
const AX: Record<string, string> = { li: t('理'), ju: t('据'), ti: t('体'), yong: t('用') };
const n1 = (v: string | number | null | undefined) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const addDays = (d: string, k: number) => new Date(Date.parse(`${day(d)}T00:00:00Z`) + k * 864e5).toISOString().slice(0, 10);

// ---------- 一、今日 ----------
export function TodayTab({ td, units, queries, applyOpen, daily, review, run }: {
  td: TodayMine | undefined; units: { id: string; name: string }[]; queries: Query[]; applyOpen: ApplyOpen[]; daily: number; review: number; run: (key: string, a: HAct) => void }) {
  const myQ = queries.filter((q) => q.status === 'open' && q.in_team);
  const revAct: HAct = { label: t('登记'), title: t('登记当日修订'), hint: t('当日第一次修订稿件后登记，记入贞。修订的是哪个研究单元的稿子；推进了队里的某条质疑的，一并选上。'),
    fields: [{ name: 'project', label: t('研究单元'), options: [...units.map((u): [string, string] => [u.id, u.name]), ...myQ.filter((q) => !units.some((u) => u.id === q.project_id)).map((q): [string, string] => [q.project_id, q.project_name])].filter((x, i, a) => a.findIndex((y) => y[0] === x[0]) === i), value: td?.pick_query_project ?? units[0]?.id ?? '' },
      { name: 'query', label: t('推进的质疑（选填）'), options: myQ.map((q): [string, string] => [q.id, `${q.project_name} · ${q.axis_label}：${q.body.slice(0, 30)}`]), required: false, value: td?.pick_query ?? '' },
      { name: 'note', label: t('改了什么（选填）'), required: false }],
    run: (v) => rpc('log_revision', { project: v.project, query: v.query || null, note: v.note || null }) };
  const reviewAct: HAct = { label: t('提交意见'), title: t('审阅：{0} 第 {1} 次阶段稿', { 0: td?.pick_snapshot_project_name ?? '', 1: td?.pick_snapshot_seq ?? '' }),
    hint: <>{tn('打开 {0}，读其中一节并提交意见。负责人采纳的意见记入「利」，可在下一次研讨会上作为质疑提出。', { 0: td?.pick_snapshot ? <SnapshotOpen key="s" snap={{ id: td.pick_snapshot, link: td.pick_snapshot_link ?? '#', title: td.pick_snapshot_project_name, seq: td.pick_snapshot_seq ?? undefined }} label={t('阶段稿')} /> : t('阶段稿') })}</>,
    fields: [{ name: 'body', label: t('意见'), type: 'area' }], run: (v) => rpc('submit_review', { snapshot: td?.pick_snapshot, body: v.body }) };
  const row = (key: string, no: string, title: ReactNode, sub: ReactNode, done: boolean, op: ReactNode) =>
    <div className={`hp-dq${done ? ' done' : ''}`} key={key}><div className="tx"><small className="hp-no">{no}</small><b>{title}</b><small>{sub}</small></div><div className="op">{done ? <span className="hp-ok">{t('已完成')}</span> : op}</div></div>;
  const pitches = applyOpen.filter((x) => x.eligible && !x.applied);
  return <>
    <p className="hp-tday">{tn('{0} {1} · 本回合第 {2} 日 · 每日 0 时（北京时间）更新', { 0: today().slice(5), 1: WEEK[new Date(`${today()}T00:00:00Z`).getUTCDay()], 2: td?.day_no ?? '—' })}</p>
    {row('rev', t('日常 01 · 修订'), t('当日首次修订稿件'),
      <>{td && td.rev_yesterday > 0 ? t('昨日已修订') : t('昨日没有修订')}{td?.rev_done && td.rev_streak > 0 ? t(' · 连续修订 {0} 日', { 0: td.rev_streak + 1 }) : ''} · {t('记入贞')}{daily > 0 && <span className="rw"> · +{n1(daily)}</span>}</>,
      !!td?.rev_done, <button className="sm" onClick={() => run('today:rev', revAct)}>{t('登记修订')}</button>)}
    {row('push', t('日常 02 · 推进'), td?.pick_query_body ?? t('队里没有未回应的质疑'),
      td?.pick_query ? t('自本人所在队伍的质疑中抽取：{0} · {1}。当日有所推进并修订稿件。', { 0: td.pick_query_project_name ?? '', 1: AX[td.pick_query_axis ?? ''] ?? '' }) : t('到「迭代」申请入队'),
      !!td?.push_done, td?.pick_query ? <span className="hp-sub">{t('次日更换')}</span> : <a className="btn sm ghost" href="#/iterate">{t('迭代')}</a>)}
    {row('review', t('日常 03 · 审阅'), td?.pick_snapshot ? t('审阅「{0}」第 {1} 次阶段稿并提交意见', { 0: td.pick_snapshot_project_name ?? '', 1: td.pick_snapshot_seq ?? '' }) : t('近两期没有其他研究单元的阶段稿'),
      <>{t('自其他研究单元最近的阶段稿中抽取，意见被采纳的记入利')}{review > 0 && <span className="rw"> · +{n1(review)}</span>}</>,
      !!td?.review_done, td?.pick_snapshot ? <button className="sm ghost" onClick={() => run('today:review', reviewAct)}>{t('提交意见')}</button> : <span className="hp-sub">{t('次日更换')}</span>)}
    {pitches.map((x) => row(`p:${x.session_id}`, word('pitchSubmit'), t('{0}主题研讨会 · {1} 开会', { 0: x.seminar_name, 1: x.starts_at }), t('{0}截止 {1}（北京时间）', { 0: word('pitch'), 1: x.cfp_until }), false,
      <a className="btn sm" href={x.url}>{t('提交')}</a>))}
  </>;
}

// ---------- 二、本回合日历：十四天一条，开始、半程、阶段稿，加上排了的会 ----------
export function RoundStrip({ per, marks }: { per: string; marks: CalMark[] }) {
  const now = today();
  const left = Math.max(0, Math.round((Date.parse(`${addDays(per, 13)}T00:00:00Z`) - Date.parse(`${now}T00:00:00Z`)) / 864e5) + 1);
  const cells = Array.from({ length: 14 }, (_, i) => {
    const d = addDays(per, i), w = new Date(`${d}T00:00:00Z`).getUTCDay();
    const own = i === 0 ? t('开始') : i === 7 ? t('半程') : i === 13 ? t('阶段稿') : '';
    const meets = [...new Set(marks.filter((x) => day(x.held_on) === d).sort((a, b) => (a.starts_at ?? '').localeCompare(b.starts_at ?? '')).map((x) => x.starts_at ? `${x.label} ${bjTime(x.starts_at)}` : x.label))];
    return { d, w, own, meets, past: d < now, me: d === now };
  });
  return <section className="hp-round" aria-label={t('本回合日历')}>
    <div className="hp-round-h"><b>{t('本回合')}</b><span>{day(per).slice(5)} — {addDays(per, 13).slice(5)}</span><em>{t('还剩 {0} 天', { 0: left })}</em></div>
    <ol className="hp-round-d" ref={(el) => { if (el && !el.dataset.done) { el.dataset.done = '1'; const me = el.querySelector<HTMLElement>('.me'); if (me) el.scrollLeft = Math.max(0, me.offsetLeft - el.clientWidth / 2 + me.clientWidth / 2); } }}>
      {cells.map((c) => <li key={c.d} className={`${c.me ? 'me' : c.past ? 'past' : ''}${c.own || c.meets.length ? ' mk' : ''}`} aria-current={c.me ? 'date' : undefined}>
        <small>{WEEK[c.w]}</small><b>{c.d.slice(8)}</b>
        {c.own && <em className="own">{c.own}</em>}
        {c.meets.map((m) => <em key={m}>{m}</em>)}
      </li>)}
    </ol>
  </section>;
}

// ---------- 三、代币：名义币、实际币、份额与投入 ----------
interface CoinMineFull { balance: string; expiring: string; next_expiry: string | null; price: string | null; rate: string | null; salary: string | null; nominal?: string; real?: string; real_frozen?: string }
interface TaskRule { code: string; label: string; amount: string; quarter_cap: number | null; streak: Record<string, number> | null; unit: string | null; sort: number; quarter_total_cap: string }
interface TaskAward { id: string; user_id: string; code: string; amount: string; q_start: string; capped?: string | null }
interface CoinRow { id: string; kind: 'salary' | 'mint' | 'invest' | 'expire' | 'adjust' | 'task'; amount: string; project_name: string | null; note: string | null; created_at: string }
const KIND: Record<CoinRow['kind'], string> = { salary: t('按期发放'), mint: t('成果铸造（实际币）'), invest: t('投给研究单元'), expire: t('到期作废'), adjust: t('调整'), task: t('做任务') };

export function TokenSheet({ me, q, onClose, onDone }: { me: Me; q: string; onClose: () => void; onDone: () => void }) {
  const { data, error, reload } = useViews<{ coin: CoinMineFull[]; ledger: CoinRow[]; shares: UnitShare[]; pools: UnitPool[]; projects: Project[]; tags: ProjectTag[]; tp: { key: string; value: unknown }[]; rules: TaskRule[]; awards: TaskAward[] }>({
    coin: ['coin_mine'], ledger: ['coin_ledger'], shares: ['unit_share'], pools: ['unit_pool'], projects: ['project'], tags: ['project_tag'], tp: ['token_param'], rules: ['coin_task_rule'], awards: ['coin_task_award', { user_id: me.id }] }, 'home-token');
  const [act, setAct] = useState<HAct | null>(null);
  return <Sheet title={t('代币')} onClose={onClose}>
    {!data ? <Loading error={error} /> : (() => {
      const coin = data.coin[0];
      const rate = coin?.rate != null ? num(coin.rate) : null, price = coin?.price != null ? num(coin.price) : null;
      const shares = data.shares.filter((s) => s.user_id === me.id);
      const inPool = shares.reduce((x, s) => x + num(s.coins), 0);
      const waiting = new Set(data.tags.filter((x) => x.proposed).map((x) => x.id));
      const mine = data.awards.filter((a) => a.user_id === me.id && a.q_start.slice(0, 10) === q);
      const got = mine.reduce((s, a) => s + num(a.amount), 0), cap = num(data.rules[0]?.quarter_total_cap ?? 3000);
      const rules = data.rules.filter((r) => !r.code.startsWith('course_') && r.code !== 'duty_vote').sort((a, b) => a.sort - b.sort);
      const investAct: HAct = { label: t('投入'), title: t('投给研究单元'), hint: t('名义币和实际币都只能投给研究单元换资源，投入后都成为研究单元的名义币，当季作废，由负责人换 GPU 卡时或 API 额度。先扣快过期的名义币，再扣实际币。投给哪个研究单元不限。'),
        fields: [{ name: 'project', label: t('研究单元'), options: data.projects.filter((x) => x.layer === 'paper' && x.active && !waiting.has(x.id)).sort((a, b) => Number(b.member || b.owner_id === me.id) - Number(a.member || a.owner_id === me.id) || a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}${x.member || x.owner_id === me.id ? t('（本人所在）') : ''}`]) },
          { name: 'amount', label: t('投入数'), type: 'number' }, { name: 'note', label: t('说明（选填）'), required: false }],
        run: (v) => rpc('invest_coins', { project: v.project, amount: v.amount, note: v.note || null }) };
      return <div className="hp-token">
        <div className="hp-tk-num">
          <div><small>{t('名义币')}</small><b>{n1(coin?.nominal)}</b><em>{t('季末作废')}{coin?.next_expiry ? ` · ${day(coin.next_expiry)}` : ''}</em></div>
          <div><small>{t('实际币')}</small><b>{n1(coin?.real)}</b><em>{t('不过期')}</em></div>
          <div><small>{t('卡时标价')}</small><b>{price ? n1(price) : '—'}</b><em>{t('每卡时')}</em></div>
        </div>
        {num(coin?.real_frozen) > 0 && <p className="hint">{t('另有 {0} 实际币已冻结：离开中心期间不能投入或兑换，重新在岗后恢复。', { 0: n1(coin?.real_frozen) })}</p>}
        {num(coin?.balance) > 0 && <div className="hp-tk-act"><button className="sm" onClick={() => setAct(investAct)}>{t('投给研究单元')}</button></div>}
        <h4>{t('份额与投入')}<small>{rate != null ? t('铸造率 {0}', { 0: rate }) : t('铸造率未挂牌')}</small></h4>
        {shares.length === 0 ? <p className="hp-none">{t('尚未在任何研究单元的池子里有份额。把币投给研究单元后按投入数计入。')}</p>
          : <div className="hp-tk-sh">{shares.map((s) => { const pool = data.pools.find((x) => x.project_id === s.project_id); const u = data.projects.find((x) => x.id === s.project_id);
            return <div key={s.project_id}><a href={unitHref(s.project_id)}>{u?.name ?? t('研究单元')}</a><span className={`lk${(pool?.level ?? 0) >= 1 ? ' ok' : ''}`}>{(pool?.level ?? 0) >= 1 ? t('已解锁') : t('锁定中')}</span><b>{n1(s.coins)}</b><em>{Math.round(num(s.share) * 100)}%</em></div>; })}</div>}
        <div className="hp-tk-conv">
          <div><small>{t('累计投入')}</small><b>{n1(inPool)}</b></div><i>→</i>
          <div><small>{t('解锁后期望铸造')}</small><b>{rate != null ? n1(inPool * rate) : '—'}</b></div><i>→</i>
          <div><small>{t('可换卡时')}</small><b>{rate != null && price ? n1(inPool * rate / price) : '—'}</b></div>
        </div>
        <p className="hint">{t('池子份额按投给研究单元的币记，花掉不减。研究单元取得第一个外部成果时池子解锁，按挂牌铸造率铸造实际币到个人，实际币不过期，以后可开放兑换绩效；二、三、四级成果按系数追加。')}</p>
        {data.ledger.length > 0 && <><h4>{t('最近的记录')}</h4><ul className="hp-tk-led">{[...data.ledger].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6).map((l) =>
          <li key={l.id}><span>{KIND[l.kind]}{l.kind === 'task' && l.note ? ` · ${l.note}` : l.project_name ? ` · ${l.project_name}` : ''}</span><em>{num(l.amount) > 0 ? '+' : ''}{n1(l.amount)}</em></li>)}</ul></>}
        {rules.length > 0 && <details className="hp-tk-rules"><summary>{tn('做任务换币：本季度已得 {0} / 上限 {1}', { 0: <b key="g">{n1(got)}</b>, 1: n1(cap) })}</summary>
          <ul className="hp-tk-led">{rules.filter((r) => !r.streak).map((r) => <li key={r.code}><span>{r.label}{r.quarter_cap ? t('（每季度最多 {0} 次）', { 0: r.quarter_cap }) : ''}</span><em>+{n1(r.amount)}</em></li>)}
            {rules.filter((r) => r.streak).map((r) => <li key={r.code}><span>{r.label}{t('：')}{Object.entries(r.streak ?? {}).map(([k, v]) => `${k}${r.unit === 'workday' ? t(' 天') : t(' 期')} +${v}`).join(t('，'))}</span><em /></li>)}</ul>
          {mine.filter((a) => a.capped).slice(-3).map((a) => <p key={a.id} className="hint">{a.capped}</p>)}</details>}
        <p className="hint">{tn('代币不是经费。在正则上做事就发名义币，连续做还有奖励；名义币当季有效，季末（1、4、7、10 月最后一天）作废。实际币由研究单元的成果按池子份额铸造，不过期。换资源要投给研究单元，由负责人换 GPU 卡时（买后 {0}内有效）或 API 额度。', { 0: hoursValid(data.tp) })} <a href="#/token">{t('代币规则')}</a></p>
      </div>; })()}
    {act && <ActionDialog className="hp-sheet" title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(() => { reload(); onDone(); })} onClose={() => setAct(null)} />}
  </Sheet>;
}

// ---------- 四、研究单元任务：卡片上一行一项 ----------
export const UNIT_TASK_LABEL: Record<UnitTask['code'], string> = { aldine: t('绑定 Aldine 项目'), target: t('设定投稿目标'), progress: t('本期有推进'), ontime: t('按期投稿'), stall: t('停滞提醒') };
export const UNIT_TASK_HINT: Record<UnitTask['code'], string> = {
  aldine: t('绑定后阶段稿、录用稿从这个项目交'), target: t('目标会议和投稿截止日'), progress: t('本期双周表已交、Aldine 上有提交、阶段稿在主题研讨会上讨论结束（本期没有研讨会的不看这一项），三项都满足'),
  ontime: t('截止日之前登记投稿'), stall: t('已结束的一期没有达到「有推进」即停滞，进联席会议过问'),
};
export const targetAct = (unit: string, name: string, venue: string | null, due: string | null): HAct => ({ label: t('保存'), title: t('设定投稿目标：{0}', { 0: name }),
  hint: t('目标会议写简称和年份，如 ACL 2027；投稿截止日按北京时间。两项都填了即算设定，改目标不再另发名义币。截止日之前登记了投稿的另发按期投稿的名义币；过了截止日没投的只记一次未按期，不扣名义币。'),
  fields: [{ name: 'venue', label: t('目标会议'), value: venue ?? '' }, { name: 'due', label: t('投稿截止日'), type: 'date', value: due ? day(due) : '' }],
  run: async (v) => {
    if ((v.venue ?? '').trim() !== (venue ?? '')) await rpc('set_unit_basic', { unit, field: 'target_venue', value: (v.venue ?? '').trim() || null });
    if ((v.due ?? '') !== (due ? day(due) : '')) await rpc('set_unit_basic', { unit, field: 'target_due', value: v.due || null });
  } });

export function UnitTasks({ unit, name, tasks, run }: { unit: string; name: string; tasks: UnitTask[]; run: (key: string, a: HAct) => void }) {
  const xs = tasks.filter((x) => x.project_id === unit).sort((a, b) => a.sort - b.sort);
  if (!xs.length) return null;
  const owner = xs[0].is_owner;
  return <ul className="hp-ut" aria-label={t('研究单元任务')}>{xs.map((x) => {
    const bad = x.missed, done = x.done && !bad;
    const label = x.code === 'stall' ? (bad ? t('已停滞：有一期没有达到「有推进」') : t('没有停滞')) : x.code === 'ontime' && x.due ? t('按期投稿（{0} 截止）', { 0: day(x.due).slice(5) }) : UNIT_TASK_LABEL[x.code] ?? x.label;
    const go = !owner || done ? null : x.code === 'target' ? <button className="hp-ut-go" onClick={() => run(`ut:${unit}`, targetAct(unit, name, x.target_venue, x.target_due))}>{t('设定')}</button>
      : <a className="hp-ut-go" href={x.code === 'aldine' ? unitHref(unit) : x.link}>{x.code === 'aldine' ? t('绑定') : x.code === 'progress' ? (x.link.endsWith('/biweekly') ? t('去办') : t('交阶段稿')) : x.code === 'stall' ? t('去办') : t('登记投稿')}</a>;
    return <li key={x.code} className={done ? 'ok' : bad ? 'bad' : ''} title={UNIT_TASK_HINT[x.code]}>
      <i aria-hidden>{done ? '✓' : bad ? '!' : ''}</i><span>{label}{x.code === 'ontime' && bad ? t(' · 已过截止日，记一次未按期') : ''}</span>
      {x.code !== 'stall' && num(x.coins) > 0 && !bad && <em>{done ? '' : `+${n1(x.coins)}`}</em>}{go}
    </li>; })}</ul>;
}
