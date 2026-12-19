import { useEffect, useRef, useState } from 'react';
import { rpc, useViews, view, type Me, type PeoplePick } from './api';
import { usePoll } from './poll';
import { ActionDialog, Badge, Empty, Loading, can, day } from './ui';
import type { Act } from './pages/Caps';
import { LiveSignBar, OpenMeeting, meetingName } from './live';
import type { DeckData } from './deck';
import { C, Columns } from './charts';
import { FinanceSeries, bjAt } from './schedule';
import { t, tn } from './i18n';

// 财务人事会议（0324）：中心负责人、财务岗、秘书岗每周一次。议程四部分由正则按数据生成：
// 一、上次分工的执行情况；二、财务；三、人事；四、决策与分工（自动列入的、会前提交的、本次分工）。
// 交办事项会上或会后由秘书岗或中心负责人记录，负责人在「任务」里看到并更新进度。时间一律按北京时间。
interface Line { line: string; kind?: string; task_id?: string; state?: string }
export interface FinParts { window: string; review: Line[]; finance: Line[]; hr: Line[]; decide: Line[] }
interface FinSession { id: string; held_on: string; starts_at: string | null; minutes: number; status: 'scheduled' | 'open' | 'done' | 'cancelled' | 'missed'; event_id: string | null;
  meet_url: string | null; note: string | null; submit_until: string | null; can_submit: boolean; can_record: boolean; can_run: boolean; notice_sent: boolean; agenda_parts: FinParts | null }
interface FinItem { id: string; session_id: string; session_on: string; title: string; detail: string | null; owner_id: string; owner_name: string | null; due_date: string | null;
  status: 'open' | 'done' | 'cancelled'; state: 'open' | 'overdue' | 'done' | 'cancelled'; line: string; progress: string | null; progress_at: string | null; close_note: string | null;
  closed_at: string | null; recorded_by_name: string | null; created_at: string; mine: boolean; can_update: boolean }
interface FinTopic { id: string; session_id: string; title: string; body: string | null; by_name: string; at: string; withdrawn_at: string | null; mine: boolean; can_withdraw: boolean }

const ST: Record<FinSession['status'], [string, string]> = { scheduled: ['', t('待开')], open: ['ok', t('开会中')], done: ['', t('已开')], cancelled: ['', t('已取消')], missed: ['warn', t('未开')] };
const ITEM_ST: Record<FinItem['state'], [string, string]> = { open: ['', t('进行中')], overdue: ['bad', t('已逾期')], done: ['ok', t('已办结')], cancelled: ['', t('已撤销')] };

type FinPartKey = 'review' | 'finance' | 'hr' | 'decide';
type FinDeckPos = { key: string };
const DECK_PARTS: [FinPartKey, string, string][] = [
  ['review', t('一、上次分工的执行情况'), t('上次没有分工')],
  ['finance', t('二、财务'), t('无')],
  ['hr', t('三、人事'), t('无')],
  ['decide', t('四、决策与分工'), t('暂无待决定的事项；参会人可在开会前 24 小时以前提交')],
];

// 只从议程文字里读带货币标记的数值，不把天数、百分比、日期当金额
const amountIn = (line: string) => {
  let sum = 0, m: RegExpExecArray | null;
  const re = /(?:¥|￥)\s*([\d,]+(?:\.\d+)?)\s*(万|亿)?|([\d,]+(?:\.\d+)?)\s*(万|亿)元|([\d,]+(?:\.\d+)?)元/g;
  while ((m = re.exec(line))) {
    const v = Number((m[1] ?? m[3] ?? m[5] ?? '0').replace(/,/g, ''));
    const unit = m[2] ?? m[4] ?? '';
    if (Number.isFinite(v)) sum += v * (unit === '万' ? 1e4 : unit === '亿' ? 1e8 : 1);
  }
  return sum;
};
const shortLine = (line: string) => line.length > 24 ? `${line.slice(0, 24)}…` : line;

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

function FinAmountChart({ lines }: { lines: Line[] }) {
  const rows = lines.map((x, i) => ({ key: `${i}-${x.line}`, name: `${i + 1}. ${shortLine(x.line)}`, value: amountIn(x.line) }))
    .filter((x) => x.value > 0).slice(0, 6);
  if (rows.length === 0) return <p className={'dk-hint'}>{t('这一部分没有可图表化的金额。')}</p>;
  return <Columns labels={rows.map((x) => x.name)} series={[{ name: t('金额'), color: C.actual, values: rows.map((x) => x.value) }]} />;
}

// 财务人事会议现场幻灯（#285）：与其他会议一样共享全屏投屏页，按四部分议程翻页，金额从议程文字安全解析
export function FinMeetDeck({ id, data, reload }: { id: string; data: DeckData; reload: () => void }) {
  const m = data.m[0];
  const organizer = !!m?.can_run;
  const { data: fd, error: ferr, reload: freload } = useViews<{ ss: FinSession[]; people: PeoplePick[] }>({ ss: ['finmeet', { event_id: id }], people: ['people_pick'] }, `fin-deck-${id}`);
  const [pos, setPos] = useState<FinDeckPos>({ key: 'signin' });
  const [remote, setRemote] = useState<FinDeckPos | null>(null);
  const [follow, setFollow] = useState(true);
  const [free, setFree] = useState(false);
  const wrote = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const [act, setAct] = useState<Act | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { const x = setInterval(freload, 30000); return () => clearInterval(x); }, [freload]);
  const s = fd?.ss[0];
  const p = s?.agenda_parts;
  const slides = ['signin', 'agenda', ...DECK_PARTS.map(([k]) => k), 'end'];
  const shown = !free && follow && remote ? remote : pos;
  const idx = Math.max(0, slides.indexOf(shown.key));
  const go = (next: FinDeckPos) => {
    setPos(next);
    if (organizer && m?.open && !free) {
      setRemote(next); setFollow(true); wrote.current = Date.now();
      rpc('deck_set', { event: id, pos: next }).catch((e) => setMsg((e as Error).message));
    } else { setFollow(false); setFree(true); }
  };
  const step = (d: 1 | -1) => go({ key: slides[Math.max(0, Math.min(slides.length - 1, idx + d))] });
  useEffect(() => {
    let off = false;
    const tick = () => view<{ pos: FinDeckPos; updated_at: string }>('meeting_deck', { event_id: id }).then((r) => {
      if (off || Date.now() - wrote.current < 3000) return;
      if (r[0]?.pos) setRemote(r[0].pos);
    }).catch(() => null);
    tick(); const tv = setInterval(tick, 2000); return () => { off = true; clearInterval(tv); };
  }, [id]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tv = e.target as HTMLElement;
      if (tv.closest('input,textarea,select,dialog') || act) return;
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); step(1); }
      else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); step(-1); }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  });
  const stageClick = (e: React.MouseEvent) => {
    if (!organizer || (e.target as HTMLElement).closest('button,a,input,textarea,select,label,dialog')) return;
    step(e.clientX < window.innerWidth / 4 ? -1 : 1);
  };
  const project = () => { const el = root.current; if (!el) return; document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.().catch(() => null); };
  if (!m || !s || !p) return <Loading error={ferr} />;
  const one = DECK_PARTS.find(([k]) => k === shown.key);
  const body = (() => {
    if (shown.key === 'signin') return <section className={'dk-slide dk-signin'}>
      <div className={'dk-eyebrow'}>{meetingName(m)} · {day(m.held_on)}{m.host_name ? t(' · 开会 {host_name}', { host_name: m.host_name }) : ''}</div>
      <div className={'dk-code'}>{m.code ?? '····'}</div>
      <p className={'dk-who'}>{tn('已签到 {0} 人', { 0: <b>{m.present}</b> })}</p>
      <p className={'dk-hint'}>{t('在正则「我的待办」点「签到」，或在这一页上方输入签到码；线上线下同等计入。')}</p>
    </section>;
    if (shown.key === 'agenda') return <section className={'dk-slide'}>
      <div className={'dk-eyebrow'}>{t('财务人事会议议程 ·')} {day(m.held_on)}</div>
      <h2>{t('议程')}</h2>
      <ol className={'dk-agenda'}>{DECK_PARTS.map(([k, h, empty]) => { const lines = p[k]; return <li key={k}><b>{h}</b><span>{lines.length ? tn('{0} 条', { 0: lines.length }) : empty}</span></li>; })}</ol>
      <p className={'dk-hint'}>{t('开会的人用 ← → 翻页；与会者默认跟随，也可以切到自由浏览。')}</p>
    </section>;
    if (one) {
      const [, title, empty] = one;
      const lines = p[one[0]];
      return <section className={'dk-slide'}>
        <div className={'dk-eyebrow'}>{t('财务人事会议议程 ·')} {day(m.held_on)}</div>
        <h2>{title}</h2>
        {lines.length === 0 ? <p className={'dk-hint'}>{empty}</p>
          : <><ol className={'dk-list'}>{lines.map((x, i) => <li key={i}><span>{x.line}</span></li>)}</ol>
            <FinAmountChart lines={lines} /></>}
      </section>;
    }
    return <section className={'dk-slide'}>
      <div className={'dk-eyebrow'}>{meetingName(m)}</div><h1>{t('散会')}</h1>
      <p className={'dk-who'}>{t('议程已投屏完毕。')}</p>
      {organizer && m.open && <div className={'dk-row'}><button onClick={() => setAct({ title: t('散会：{0}', { 0: meetingName(m) }), submitLabel: t('散会'), danger: true, hint: t('签到码随即作废。'), fields: [], run: () => rpc('end_meeting', { event: m.id }) })}>{t('散会')}</button></div>}
    </section>;
  })();
  return <div ref={root} className={'dk' + (organizer ? ' run' : '')}>
    <header className={'dk-bar'}>
      <b>{meetingName(m)}</b><span className={'dk-n'}>{idx + 1} / {slides.length}</span><span className={'dk-sp'} />
      {(free || !follow) && remote ? <button className={'sm'} onClick={() => { setFree(false); setFollow(true); setPos(remote); }}>{t('跟随讲者')}</button>
        : <button className={'sm ghost'} onClick={() => { setFree(true); setFollow(false); if (remote) setPos(remote); }}>{t('自由浏览')}</button>}
      <button className={'sm ghost'} onClick={() => step(-1)} aria-label={t('上一页')}>←</button>
      <button className={'sm ghost'} onClick={() => step(1)} aria-label={t('下一页')}>→</button>
      {s.can_record && <button className={'sm'} onClick={() => setAct(assignAct(s, fd?.people ?? []))}>{t('记交办事项')}</button>}
      <button className={'sm ghost'} onClick={project}>{t('投屏')}</button>
    </header>
    <LiveSignBar m={m} reload={reload} show={!organizer} />
    <div className={'dk-stage'} onClick={stageClick}>{body}</div>
    {msg && <p className={'dk-msg'} onClick={() => setMsg('')}>{msg}</p>}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(freload)} onClose={() => setAct(null)} />}
  </div>;
}
