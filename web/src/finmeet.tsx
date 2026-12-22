import { useRef, useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type PeoplePick } from './api';
import { usePoll } from './poll';
import { ActionDialog, Badge, Empty, Loading, PERSON, can, day } from './ui';
import type { Act } from './pages/Caps';
import { LiveSignBar, OpenMeeting, meetingName, type Meeting } from './live';
import { ModeSwitch, toggleFullscreen, useDeckKeys, useDeckSync } from './deckSync';
import { HBars } from './charts';
import { FinanceSeries, bjAt } from './schedule';
import { t, tn, LOCALE } from './i18n';

// 财务人事会议（0324）：中心负责人、财务岗、秘书岗每周一次。议程四部分由正则按数据生成：
// 一、上次分工的执行情况；二、财务；三、人事；四、决策与分工（自动列入的、会前提交的、本次分工）。
// 交办事项会上或会后由秘书岗或中心负责人记录，负责人在「任务」里看到并更新进度。时间一律按北京时间。
interface Line { line: string; key?: string; kind?: string; ref?: string; task_id?: string; state?: string }
export interface FinParts { window: string; review: Line[]; finance: Line[]; hr: Line[]; decide: Line[] }
interface FinSession { id: string; held_on: string; starts_at: string | null; minutes: number; status: 'scheduled' | 'open' | 'done' | 'cancelled' | 'missed'; event_id: string | null;
  meet_url: string | null; note: string | null; submit_until: string | null; can_submit: boolean; can_record: boolean; can_run: boolean; notice_sent: boolean; agenda_parts: FinParts | null }
interface FinItem { id: string; session_id: string; session_on: string; title: string; detail: string | null; owner_id: string; owner_name: string | null; due_date: string | null;
  status: 'open' | 'done' | 'cancelled'; state: 'open' | 'overdue' | 'done' | 'cancelled'; line: string; progress: string | null; progress_at: string | null; close_note: string | null;
  closed_at: string | null; recorded_by_name: string | null; created_at: string; mine: boolean; can_update: boolean }
interface FinTopic { id: string; session_id: string; title: string; body: string | null; by_name: string; at: string; withdrawn_at: string | null; mine: boolean; can_withdraw: boolean }

const ST: Record<FinSession['status'], [string, string]> = { scheduled: ['', t('待开')], open: ['ok', t('开会中')], done: ['', t('已开')], cancelled: ['', t('已取消')], missed: ['warn', t('未开')] };
const ITEM_ST: Record<FinItem['state'], [string, string]> = { open: ['', t('进行中')], overdue: ['bad', t('已逾期')], done: ['ok', t('已办结')], cancelled: ['', t('已撤销')] };

// 议程四部分：每部分一个小标题，逐条编号；空的写一行占位
export function FinAgenda({ p }: { p: FinParts }) {
  const parts: [string, Line[], string][] = [[t('一、上次分工的执行情况'), p.review, t('上次没有分工')], [t('二、财务'), p.finance, t('无')], [t('三、人事'), p.hr, t('无')],
    [t('四、决策与分工'), p.decide, t('暂无待决定的事项；参会人可在开会前 24 小时以前提交')]];
  return <div className="fin-agenda">
    <p className="sub2">{t('数据：')}{p.window}</p>
    {parts.map(([h, rows, empty]) => <div key={h} style={{ marginTop: 8 }}><b>{h}</b>
      {rows.length === 0 ? <span className="sub2" style={{ display: 'block' }}>{empty}</span>
        : <ol style={{ margin: '4px 0 0', paddingLeft: '1.6em' }}>{rows.map((x, i) => <li key={i}>{x.line}</li>)}</ol>}</div>)}
  </div>;
}

const assignAct = (s: FinSession, people: PeoplePick[]): Act => ({ title: t('记交办事项'), submitLabel: t('记下'),
  hint: t('会上或会后记下每项决定：事项、负责人、完成日期。负责人收到正则私信，在「任务」里看到；下一次财务人事会议的第一部分列出执行情况。'),
  fields: [{ name: 'title', label: t('事项') }, { name: 'owner', label: t('负责人'), options: [...people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, x.name]) },
    { name: 'due', label: t('完成日期'), type: 'date' }, { name: 'note', label: t('说明（选填）'), type: 'area', required: false }],
  run: (v) => rpc('finmeet_assign', { session: s.id, title: v.title, owner: v.owner, due: v.due, note: v.note || null }) });
const submitAct = (s: FinSession): Act => ({ title: t('会前提交事项'), submitLabel: t('提交'),
  hint: s.submit_until ? t('{0}（北京时间）截止，列入议程第四部分。', { 0: bjAt(s.submit_until) }) : undefined,
  fields: [{ name: 'title', label: t('事项') }, { name: 'body', label: t('说明（选填）'), type: 'area', required: false }],
  run: (v) => rpc('finmeet_submit', { session: s.id, title: v.title, body: v.body || null }) });
export const itemUpdateAct = (x: { id: string; title: string; progress: string | null }): Act => ({ title: t('更新进度：{title}', { title: x.title }), submitLabel: t('保存'),
  hint: t('写明进度；办完的选「已办结」。下一次财务人事会议按这里的状态通报。'),
  fields: [{ name: 'done', label: t('状态'), options: [['false', t('进行中')], ['true', t('已办结')]], value: 'false' },
    { name: 'note', label: t('进度'), type: 'area', value: x.progress ?? '', required: false }],
  run: (v) => rpc('finmeet_item_update', { task: x.id, done: v.done === 'true', note: v.note || null }) });

export function FinMeetPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ ss: FinSession[]; items: FinItem[]; topics: FinTopic[]; roster: { user_id: string; name: string; post: string }[]; people: PeoplePick[] }>(
    { ss: ['finmeet'], items: ['finmeet_item'], topics: ['finmeet_topic'], roster: ['finmeet_roster'], people: ['people_pick'] });
  const [act, setAct] = useState<Act | null>(null);
  const [err, setErr] = useState('');
  if (!data) return <Loading error={error} />;
  const ss = [...data.ss].sort((a, b) => (a.starts_at ?? a.held_on).localeCompare(b.starts_at ?? b.held_on));
  const next = ss.find((s) => s.status === 'open') ?? ss.find((s) => s.status === 'scheduled');
  const past = ss.filter((s) => s !== next && s.status !== 'scheduled').reverse();
  const items = [...data.items].sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  const withdraw = (id: string) => { setErr(''); rpc('finmeet_withdraw', { topic: id }).then(reload).catch((e) => setErr((e as Error).message)); };
  const one = (s: FinSession, main: boolean) => {
    const topics = data.topics.filter((x) => x.session_id === s.id && !x.withdrawn_at);
    return <section className="wb-sec" key={s.id}>
      <h3>{bjAt(s.starts_at, s.held_on)} <Badge tone={ST[s.status][0]}>{ST[s.status][1]}</Badge>
        {s.event_id && <a className="h3sub" href={`#/live/${s.event_id}`}>{t('会议现场')}</a>}
        {s.meet_url && <a className="h3sub" href={s.meet_url} target="_blank" rel="noreferrer">{t('视频会议')}</a>}</h3>
      {main && <div className="actions" style={{ justifyContent: 'flex-start' }}>
        {s.can_submit && <button className="sm" onClick={() => setAct(submitAct(s))}>{t('提交事项')}</button>}
        {s.can_record && <button className="sm" onClick={() => setAct(assignAct(s, data.people))}>{t('记交办事项')}</button>}
        {s.can_run && s.status === 'scheduled' && <OpenMeeting kind="finance" label={t('开会')} />}</div>}
      {main && s.status === 'scheduled' && <p className="sub2">{s.can_submit ? t('会前提交 {0}（北京时间）截止。', { 0: bjAt(s.submit_until) }) : t('会前提交已截止，事项请在会上提出。')}
        {s.notice_sent ? t('会议通知已发。') : t('开会前 72 小时私信每位参会人，附议程。')}</p>}
      {topics.some((x) => x.mine && x.can_withdraw) && <p className="sub2">{topics.filter((x) => x.mine && x.can_withdraw).map((x) =>
        <span key={x.id} style={{ marginRight: 12 }}>{t('本人提交：{title}', { title: x.title })} <button className="ghost sm" onClick={() => withdraw(x.id)}>{t('撤回')}</button></span>)}</p>}
      {s.agenda_parts ? <FinAgenda p={s.agenda_parts} /> : <p className="sub2">{t('已取消')}</p>}
    </section>;
  };
  return (
    <div className="wb">
      <div className="top"><h2>{t('财务人事会议')}</h2></div>
      <p className="lede">{tn('每周四 18:00–19:00（北京时间），在中心日历上，附飞书视频会议。参会：{names}。议程由正则按数据生成；数据为上次会议以来的。签到照其他会计名义币。', {
        names: data.roster.map((r) => t('{name}（{post}）', { name: r.name, post: r.post })).join(t('、')) })}</p>
      <FinanceSeries canRun={me.role === 'director' || can(me, 'budget.evaluate')} />
      {err && <p className="err">{err}</p>}
      {next ? one(next, true) : <Empty>{t('往后还没有排期。设了排期规则的按规则排出；没设的，中心日历上标题含「财务人事会议」的日程下次同步时自动排进来。')}</Empty>}
      <section className="wb-sec">
        <h3>{t('交办事项')} <span className="h3sub">{tn('进行中 {0} 项', { 0: items.filter((x) => x.status === 'open').length })}</span></h3>
        {items.length === 0 ? <Empty>{t('还没有交办事项。')}</Empty> : <div className="scroll"><table className="wb-table">
          <thead><tr><th>{t('事项')}</th><th>{t('负责人')}</th><th>{t('完成日期')}</th><th>{t('状态')}</th><th>{t('进度')}</th><th /></tr></thead>
          <tbody>{items.map((x) => <tr key={x.id}><td><a href={`#/tasks/${x.id}`}>{x.title}</a><span className="sub2">{tn('{0} 会上交办', { 0: day(x.session_on) })}</span></td>
            <td>{x.owner_name}</td><td>{day(x.due_date)}</td><td><Badge tone={ITEM_ST[x.state][0]}>{ITEM_ST[x.state][1]}</Badge></td>
            <td className="wrap">{x.status === 'done' ? x.close_note ?? x.progress ?? '' : x.progress ?? ''}</td>
            <td>{x.can_update && <button className="ghost sm" onClick={() => setAct(itemUpdateAct(x))}>{t('更新')}</button>}</td></tr>)}</tbody></table></div>}
      </section>
      {past.length > 0 && <details className="wb-sec"><summary>{tn('以前的会（{0} 场）', { 0: past.length })}</summary>{past.map((s) => one(s, s.can_record))}</details>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// 会议现场页上的财务人事会议：四部分议程；秘书岗和中心负责人在这里记交办事项
export function FinMeetLive({ eventId }: { eventId: string }) {
  const { data, reload } = useViews<{ ss: FinSession[]; people: PeoplePick[] }>({ ss: ['finmeet', { event_id: eventId }], people: ['people_pick'] }, eventId);
  const [act, setAct] = useState<Act | null>(null);
  usePoll(() => reload(['ss']), 30000);   // 页面在后台不刷新，回到页面立即刷新（12-14）
  const s = data?.ss[0];
  if (!s || !s.agenda_parts) return null;
  return <section className="ir-t ir-full">
    <div className="ir-mono"><span>{t('议程')}</span>{s.can_record && <button className="sm" onClick={() => setAct(assignAct(s, data.people))}>{t('记交办事项')}</button>}</div>
    <FinAgenda p={s.agenda_parts} />
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </section>;
}

// ---------- 会议现场的幻灯（#285）----------
// 与研讨会同一套：全屏一页一屏，开会的人翻页、大家跟着翻，也可以切「自由浏览」（deckSync.tsx）。
// 四部分议程按内容分页，每页左边是议程条目、右边是图；图的数取 api.finmeet_chart（0680），与议程同一口径，不从文字里抠数字。
interface ChartData {
  requests: { key: string; n: number; amount: number | string; oldest: number | null }[]; flow: { income: number | string; spend: number | string };
  cards: { name: string; balance: number | string; cutoff: string | null }[]; petty: { n: number; amount: number | string };
  budget: { year: number; submitted: number; issued: number }[]; budget_wait: { label: string; n: number }[]; compute: { recharge: number | string; exchange: number | string };
  people: { kind: string; n: number }[]; hr_open: { label: string; n: number }[]; assist: { period: string; due: number; ontime: number }[] }
type Bar = { name: string; value: number; text: string; sub?: string };
interface Slide { key: string; head: string; title: string; rows: Line[]; empty: string; stats?: ReactNode; chart?: ReactNode }

const yuan = (v: number | string) => t('{0} 元', { 0: Math.round(Number(v)).toLocaleString(LOCALE) });
const REQ: Record<string, string> = { pending: t('待审批'), committed: t('待付款'), at_school: t('待报销'), returned: t('异常（退回）') };
// 财务、人事两部分按条目的 key 分页；没列到的 key 放进该部分最后一页，不会漏
const FIN_PAGES: [string, string, string[]][] = [['budget', t('预算'), ['budget', 'issue', 'budget_wait']], ['flow', t('收支与经费卡'), ['account', 'cards', 'expiry', 'settle', 'sync']],
  ['request', t('支出与申领'), ['pending', 'committed', 'at_school', 'returned', 'petty', 'resource']], ['pay', t('工资与算力'), ['salary', 'api']]];
const HR_PAGES: [string, string, string[]][] = [['move', t('人员进出'), ['join', 'exit', 'labor', 'recruit']], ['work', t('在办事项'), ['assist', 'hr_approval', 'hr_reminder', 'review', 'parallel']]];
const DECIDE: [string, string][] = [['request', t('支出申请')], ['issue', t('待核算')], ['card', t('经费卡截止')], ['settle', t('经费卡结清')], ['topic', t('会前提交')], ['assign', t('本次分工')], ['other', t('其他')]];
const PER = 6;   // 决策一部分每页最多几条

const bars = (label: string, rows: Bar[]) => rows.some((r) => r.value > 0) ? <HBars key={label} label={label} rows={rows} /> : null;
const counts = (label: string, xs: { label: string; n: number }[]) => bars(label, xs.filter((x) => x.n > 0).map((x) => ({ name: x.label, value: x.n, text: String(x.n) })));

function chartOf(key: string, c: ChartData | undefined): ReactNode {
  if (!c) return null;
  switch (key) {
    case 'finance:budget': return <>{c.budget.map((b) => bars(t('{year} 年度核算（课题数）', { year: b.year }), [{ name: t('核算完成'), value: b.issued, text: String(b.issued) }, { name: t('待核算'), value: b.submitted - b.issued, text: String(b.submitted - b.issued) }]))}
      {counts(t('预算待批（条）'), c.budget_wait)}</>;
    case 'finance:flow': return <>{bars(t('上次会议以来的收支'), [{ name: t('到账'), value: Number(c.flow.income), text: yuan(c.flow.income) }, { name: t('入账支出'), value: Number(c.flow.spend), text: yuan(c.flow.spend) }])}
      {bars(t('在用经费卡余额（最多列 8 张）'), c.cards.map((x) => ({ name: x.name, sub: x.cutoff ? t('{0} 截止', { 0: day(x.cutoff) }) : undefined, value: Number(x.balance), text: yuan(x.balance) })))}</>;
    case 'finance:request': return bars(t('支出申请金额'), [...c.requests.map((x) => ({ name: REQ[x.key] ?? x.key, sub: x.n ? t('{n} 笔，最久 {d} 天', { n: x.n, d: x.oldest ?? 0 }) : undefined, value: Number(x.amount), text: yuan(x.amount) })),
      { name: t('备用金未结清'), sub: c.petty.n ? t('{n} 笔', { n: c.petty.n }) : undefined, value: Number(c.petty.amount), text: yuan(c.petty.amount) }]);
    case 'finance:pay': return bars(t('本季度算力支出'), [{ name: t('API 充值'), value: Number(c.compute.recharge), text: yuan(c.compute.recharge) }, { name: t('代币兑换'), value: Number(c.compute.exchange), text: yuan(c.compute.exchange) }]);
    case 'hr:move': return counts(t('在册人员（人）'), c.people.map((x) => ({ label: PERSON[x.kind] ?? t('外部人员'), n: x.n })));
    case 'hr:work': return <>{counts(t('在办（件）'), c.hr_open)}
      {bars(t('助理各期按期完成率'), c.assist.filter((x) => x.due > 0).map((x) => ({ name: x.period.slice(5), sub: `${x.ontime} / ${x.due}`, value: Math.round(100 * x.ontime / x.due), text: `${Math.round(100 * x.ontime / x.due)}%` })))}</>;
    default: return null;
  }
}

function buildSlides(p: FinParts, c: ChartData | undefined): Slide[] {
  const grouped = (part: 'finance' | 'hr', head: string, pages: [string, string, string[]][]) => {
    const known = new Set(pages.flatMap(([, , ks]) => ks));
    return pages.map(([k, title, ks], i): Slide => ({ key: `${part}:${k}`, head, title, empty: t('无'), chart: chartOf(`${part}:${k}`, c),
      rows: p[part].filter((x) => ks.includes(x.key ?? '') || (i === pages.length - 1 && !known.has(x.key ?? ''))) })).filter((s) => s.rows.length > 0);
  };
  const st = (k: string) => p.review.filter((x) => x.state === k).length;
  const review: Slide = { key: 'review', head: t('一、上次分工的执行情况'), title: t('上次分工'), rows: p.review, empty: t('上次没有分工'),
    stats: p.review.length > 0 && <div className="dk-stats"><div><b>{st('done')}</b><span>{t('已办结')}</span></div><div><b>{st('open')}</b><span>{t('进行中')}</span></div><div className={st('overdue') ? 'short' : ''}><b>{st('overdue')}</b><span>{t('已逾期')}</span></div></div> };
  const kindOf = (x: Line) => x.kind === 'topic' || x.kind === 'assign' ? x.kind : DECIDE.some(([k]) => k === x.ref) ? x.ref! : 'other';
  const decided = counts(t('按类别（项）'), DECIDE.map(([k, label]) => ({ label, n: p.decide.filter((x) => kindOf(x) === k).length })));
  const pages = Math.max(1, Math.ceil(p.decide.length / PER));
  const decide = Array.from({ length: pages }, (_, i): Slide => ({ key: `decide:${i}`, head: t('四、决策与分工'), title: pages > 1 ? t('待决定的事项（{0} / {1}）', { 0: i + 1, 1: pages }) : t('待决定的事项'),
    rows: p.decide.slice(i * PER, (i + 1) * PER), empty: t('暂无待决定的事项；参会人可在开会前 24 小时以前提交'), chart: i === 0 ? decided : undefined }));
  return [review, ...grouped('finance', t('二、财务'), FIN_PAGES), ...grouped('hr', t('三、人事'), HR_PAGES), ...decide];
}
const PARTS: [keyof Omit<FinParts, 'window'>, string][] = [['review', t('上次分工的执行情况')], ['finance', t('财务')], ['hr', t('人事')], ['decide', t('决策与分工')]];

export function FinMeetDeck({ id, m, reload }: { id: string; m: Meeting; reload: () => void }) {
  const { data, error, reload: refetch } = useViews<{ ss: FinSession[]; ch: { data: ChartData | null }[]; people: PeoplePick[] }>({ ss: ['finmeet', { event_id: id }], ch: ['finmeet_chart', { event_id: id }], people: ['people_pick'] }, `fin-deck-${id}`);
  const [act, setAct] = useState<Act | null>(null);
  const [msg, setMsg] = useState('');
  const root = useRef<HTMLDivElement>(null);
  usePoll(() => refetch(['ss', 'ch']), 30000);   // 页面在后台不刷新，回到页面立即刷新（12-14）
  const organizer = m.can_run;
  const { shown, free, setFree, go } = useDeckSync<{ key: string }>({ id, open: m.open, organizer, start: START, onError: setMsg });
  const s = data?.ss[0], p = s?.agenda_parts;
  const pages = p ? buildSlides(p, data?.ch[0]?.data ?? undefined) : [];
  const keys = ['signin', 'agenda', ...pages.map((x) => x.key), 'end'];
  // 会上记了事项、页数变了：原来那一页没了的，留在同一部分
  const idx = (() => { const i = keys.indexOf(shown.key); if (i >= 0) return i; const part = shown.key.split(':')[0]; const same = keys.map((k) => k.split(':')[0]).lastIndexOf(part); return Math.max(0, same); })();
  const step = (d: 1 | -1) => { const k = keys[Math.max(0, Math.min(keys.length - 1, idx + d))]; if (k !== shown.key) go({ key: k }); };
  useDeckKeys(step, !!act || !p);
  if (!data) return <Loading error={error} />;
  if (!s || !p) return null;   // 超过 60 天的会不再生成议程，只看下面的名单和纪要
  const key = keys[idx], page = pages.find((x) => x.key === key);
  const eyebrow = `${meetingName(m)} · ${day(m.held_on)}`;
  const body = key === 'signin' ? <section className="dk-slide dk-signin">
      <div className="dk-eyebrow">{eyebrow}{m.host_name ? t(' · 开会 {host_name}', { host_name: m.host_name }) : ''}</div>
      {m.open ? <>{m.code ? <div className="dk-code">{m.code}</div> : <h1>{t('签到')}</h1>}
        <p className="dk-who">{tn('签到码{0} · 已签到 {1} 人', { 0: m.code_until ? t('，{0} 前有效', { 0: new Date(m.code_until).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' }) }) : '', 1: <b>{m.present}</b> })}</p>
        <p className="dk-hint">{t('在正则「任务面板」点「签到」输入签到码，线上线下同等计入。')}</p></>
        : <><h1>{t('已散会')}</h1><p className="dk-who">{tn('签到 {present} 人', { present: m.present })}</p></>}
    </section>
    : key === 'agenda' ? <section className="dk-slide"><div className="dk-eyebrow">{eyebrow} · {t('数据：')}{p.window}</div><h2>{t('议程')}</h2>
      <ol className="dk-agenda">{PARTS.map(([k, h]) => <li key={k}><b>{h}</b><span>{p[k].length > 0 ? t('{n} 项', { n: p[k].length }) : t('无')}</span></li>)}</ol></section>
    : key === 'end' ? <section className="dk-slide"><div className="dk-eyebrow">{eyebrow}</div><h1>{m.open ? t('散会') : t('已散会')}</h1>
      <div className="dk-stats"><div><b>{m.present}</b><span>{t('签到')}</span></div><div><b>{p.decide.filter((x) => x.kind === 'assign').length}</b><span>{t('本次分工')}</span></div></div>
      {organizer && m.open && <p><button className="danger" onClick={() => setAct({ title: t('散会：{0}', { 0: meetingName(m) }), submitLabel: t('散会'), danger: true, hint: t('签到码随即作废。'), fields: [], run: () => rpc('end_meeting', { event: m.id }) })}>{t('散会')}</button></p>}</section>
    : page ? <section className="dk-slide dk-fin"><div className="dk-eyebrow">{page.head}</div><h2>{page.title}</h2>
      <div className={page.chart ? 'dk-fin-in' : ''}>
        <div>{page.stats}{page.rows.length === 0 ? <p className="dk-hint">{page.empty}</p> : <ol className="dk-list">{page.rows.map((x, i) => <li key={i} className={x.state === 'overdue' ? 'bad' : ''}><span>{x.line}</span></li>)}</ol>}</div>
        {page.chart && <div className="dk-charts">{page.chart}</div>}
      </div></section> : null;
  const stageClick = (e: React.MouseEvent) => {
    if (!organizer || (e.target as HTMLElement).closest('button,a,input,textarea,select,label,dialog')) return;
    const box = e.currentTarget.getBoundingClientRect();
    step(e.clientX - box.left < box.width / 4 ? -1 : 1);
  };
  return <div ref={root} className={`dk${organizer ? ' run' : ''}`}>
    <header className="dk-bar">
      <b>{meetingName(m)}</b><span className="dk-n">{idx + 1} / {keys.length}</span><span className="dk-sp" />
      {m.open && <ModeSwitch free={free} setFree={setFree} organizer={organizer} />}
      <button className="sm ghost" onClick={() => step(-1)} aria-label={t('上一页')}>←</button>
      <button className="sm ghost" onClick={() => step(1)} aria-label={t('下一页')}>→</button>
      {s.can_record && <button className="sm ghost" onClick={() => setAct(assignAct(s, data.people))}>{t('记交办事项')}</button>}
      <button className="sm ghost" onClick={() => toggleFullscreen(root.current)}>{t('投屏')}</button>
    </header>
    <LiveSignBar m={m} reload={reload} show={!organizer} />
    <div className="dk-stage" onClick={stageClick}>{body}</div>
    {msg && <p className="dk-msg" onClick={() => setMsg('')}>{msg}</p>}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(() => { void refetch(); reload(); })} onClose={() => setAct(null)} />}
  </div>;
}
const START = { key: 'signin' };
