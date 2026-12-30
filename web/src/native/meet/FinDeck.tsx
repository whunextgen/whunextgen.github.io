// 财务人事会的幻灯（#75、#73）：签到页 → 一页一个主题（finSlides.ts）。翻页和外框与研讨会同一套（deck.tsx）：主持人翻大家跟着，也能自己翻，不自动翻，不设结束。
// 数据只有 api.finmeet（参会人才读得到）；图里的数都同时写成文字。柱子一律灰色，朱红只给进度。
import { useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { useViews, type PeoplePick } from '../../api';
import { assignAct, type FinSession } from '../../finmeet';
import { lang, t } from '../../i18n';
import type { Act } from '../../pages/Caps';
import { usePoll } from '../../poll';
import { money } from '../../ui';
import { Bar } from '../finance/kit';
import { Group, GroupHead } from '../group';
import { ActDialog, Loading } from '../kit';
import { Blank, Btn, Stats } from '../split';
import { CodeCard, DeckFrame, useShared } from './deck';
import { EACH, finAt, finBars, finPos, finSlides, finTrend, isMoney, numsOf, short, type BarRow, type Slide } from './finSlides';
import type { Meet } from './model';

const NONE: Record<string, string> = { 'fin:review': t('上次没有分工'), 'fin:decide': t('暂无待决定的事项') };
const STEPS = [t('方案'), t('申档'), t('评定'), t('核算'), t('申请'), t('下达'), t('执行'), t('复盘')];

export function FinDeck({ m, rehearse, extra }: { m: Meet; rehearse?: boolean; extra?: ReactNode }) {
  const { data, error, reload } = useViews<{ cur: FinSession[]; all: FinSession[]; people: PeoplePick[] }>({ cur: ['finmeet', { id: m.id }], all: ['finmeet'], people: ['people_pick'] }, m.id);
  const d = useShared(m, rehearse), [act, setAct] = useState<Act | null>(null);
  usePoll(() => reload(['cur']), 30000, { on: d.live });   // 会上记的分工跟着出来
  if (!data) return <Loading error={error} />;
  const s = data.cur[0];
  if (!s?.agenda_parts) return <Blank>{t('这一场的议程已经读不到了，只留最近 60 天的。')}</Blank>;
  const xs = finSlides(s.agenda_parts), i = finAt(xs, d.at), pos = finPos(xs, i), cur = xs[i - 1];
  const step = (by: 1 | -1) => { const to = i + by; if (to >= 0 && to <= xs.length) d.show(finPos(xs, to)); };
  const tools = <>{s.can_record && !rehearse && <Btn onClick={() => setAct(assignAct(s, data.people))}>{t('记交办事项')}</Btn>}{extra}</>;
  const jump = (key: string) => d.show({ key, page: 1 });
  return <><div className="grid gap-x-6 gap-y-4 lg:grid-cols-[minmax(0,1fr)_220px]">
    <DeckFrame flow d={d} pos={pos} title={m.title} sub={`${t('数据：')}${s.agenda_parts.window}`} count={`${i + 1} / ${xs.length + 1}`} end={(by) => (by === 1 ? i >= xs.length : i <= 0)} step={step}>
      {!cur ? <FinSign m={m} rehearse={rehearse} /> : <Page x={cur} trend={cur.key === 'fin:account' ? finTrend(data.all, m.id) : []} />}
    </DeckFrame>
    <aside className="min-w-0">
      <div className="mb-3 flex flex-wrap gap-2">{tools}</div>
      {d.lead && cur && <CodeCard m={m} />}
      <GroupHead className={d.lead && cur ? undefined : 'mt-0'}>{t('这场会的内容')}</GroupHead>
      <Group>{xs.filter((x) => x.page === 1).map((x, n) => <button key={x.key} type="button" aria-current={x.key === pos.key || undefined} onClick={() => jump(x.key)}
        className={cn('flex min-h-9 w-full items-center gap-2.5 border-b border-[var(--zz-sep)] px-3.5 py-1.5 text-left text-sub last:border-b-0 hover:bg-[var(--zz-fill)] max-md:min-h-11', x.key === pos.key && 'bg-[var(--zz-fill)] font-semibold')}><span className="w-4 shrink-0 text-center text-muted-foreground tabular-nums">{n + 1}</span>{x.title}</button>)}</Group>
    </aside>
  </div>
  {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} onSubmit={async (v) => { await act.run(v); reload(['cur']); }} onClose={() => setAct(null)} />}</>;
}

function FinSign({ m, rehearse }: { m: Meet; rehearse?: boolean }) {
  return <div className="m-auto w-full max-w-2xl py-4 text-center">
    {m.can_run && m.state !== 'past' && <><p className="text-sub text-muted-foreground">{t('签到码')}</p><p className="pl-[.12em] text-[clamp(3.5rem,11vw,8rem)] leading-tight font-semibold tracking-[.12em] tabular-nums">{m.code ?? '····'}</p></>}
    <p className="text-title font-semibold">{m.title}</p>
    <p className="mt-1 text-sub text-muted-foreground">{rehearse ? t('开会后显示签到码') : t('{0} 人已签到', { 0: m.signed ?? 0 })}</p>
  </div>;
}

function Page({ x, trend }: { x: Slide; trend: ReturnType<typeof finTrend> }) {
  const fig = <Figure x={x} trend={trend} />, start = (x.page - 1) * EACH;
  return <div data-slide={`${x.key}:${x.page}`} className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-1 py-2 md:my-auto md:px-6">
    <h2 className="text-[clamp(1.375rem,2.6vw,2rem)] leading-tight font-semibold">{x.title}{x.pages > 1 && <span className="ml-2 text-title font-normal text-muted-foreground tabular-nums">{x.page} / {x.pages}</span>}</h2>
    {fig}
    {x.rows.length === 0 ? <p className="text-body text-muted-foreground">{NONE[x.key] ?? t('无')}</p>
      : <ol className="text-body md:text-[1rem]">{x.rows.map((r, i) => <li key={i} className="flex gap-3 border-t border-[var(--zz-sep)] py-2">{NONE[x.key] && <span className="w-5 shrink-0 text-right text-muted-foreground tabular-nums">{start + i + 1}</span>}<span className="min-w-0 flex-1 break-words">{r.line}</span></li>)}</ol>}
  </div>;
}

function Figure({ x, trend }: { x: Slide; trend: ReturnType<typeof finTrend> }) {
  if (x.key === 'fin:review') {
    const of = (s: string) => x.all.filter((r) => r.state === s).length, n = x.all.length;
    return n === 0 ? null : <div className="space-y-3"><Stats items={[{ label: t('已办结'), value: of('done') }, { label: t('进行中'), value: of('open') }, { label: t('已逾期'), value: of('overdue') }]} /><Meter label={t('办结')} done={of('done')} all={n} /></div>;
  }
  if (x.key === 'fin:budget') return <div className="space-y-4">{x.all.map((r, i) => { const n = r.n ?? {}; return <div key={i} className="space-y-3">
    {r.key === 'budget' && n.step != null && <Meter label={t('{0} 年度：{1}', { 0: r.year, 1: STEPS[n.step - 1] })} done={n.step} all={8} unit={t('第 {0} 步，共 {1} 步', { 0: n.step, 1: 8 })} />}
    {r.key === 'budget' && Number(n.all) > 0 && <Meter label={t('核算完成的课题')} done={Number(n.done)} all={Number(n.all)} />}
    {r.key === 'issue' && n.api != null && <Meter label={t('API 充值行放满的季度')} done={n.api} all={Number(n.api_all)} />}
    {r.key === 'issue' && Number(n.all) > 0 && <Meter label={t('已登记学校下达的项目')} done={Number(n.done)} all={Number(n.all)} />}</div>; })}</div>;
  if (x.key === 'fin:account') { const n = numsOf(x.all, 'account'); return <div className="space-y-4">
    <Stats items={[{ label: t('学校余额'), value: n.bal == null ? '—' : money(n.bal) }, { label: t('本期到账'), value: money(n.in), sub: t('{0} 笔', { 0: Number(n.in_n ?? 0) }) }, { label: t('本期入账支出'), value: money(n.out), sub: t('{0} 笔', { 0: Number(n.out_n ?? 0) }) }]} />
    {trend.length > 1 && <div className="grid gap-6 md:grid-cols-2"><Cols title={t('各次会议之间的到账（元）')} rows={trend.map((p) => ({ label: p.label, value: p.in }))} max={Math.max(...trend.flatMap((p) => [p.in, p.out]))} />
      <Cols title={t('各次会议之间的入账支出（元）')} rows={trend.map((p) => ({ label: p.label, value: p.out }))} max={Math.max(...trend.flatMap((p) => [p.in, p.out]))} /></div>}</div>; }
  const rows = finBars(x);
  return rows.length ? <Bars title={x.key === 'fin:cards' ? t('快到期的卡还剩多少（元）') : isMoney(x.key) ? t('金额（元）') : t('人数、件数')} rows={rows} text={isMoney(x.key) ? (v) => money(v) : String} /> : null;
}

// 进度：朱红是已经办到的
const Meter = ({ label, done, all, unit }: { label: string; done: number; all: number; unit?: string }) => <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5"><span className="text-body">{label}</span>
  <span className="text-body font-semibold tabular-nums">{unit ?? `${done} / ${all}`}</span><Bar value={done} max={all} label={label} className="col-span-2 h-2" /></div>;
// 横条：名称、条、数；一种颜色，从同一条线起
function Bars({ title, rows, text }: { title: string; rows: BarRow[]; text: (v: number) => string }) {
  const max = Math.max(...rows.map((r) => r.value));
  return <figure><figcaption className="mb-2 text-sub text-muted-foreground">{title}</figcaption><ul className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-2">{rows.map((r, i) => <li key={i} className="group col-span-3 grid grid-cols-subgrid items-center text-body" title={[r.label, text(r.value), r.note].filter(Boolean).join(' · ')}>
    <span className="max-w-[9rem] truncate md:max-w-[18rem]">{r.label}</span>
    <span className="block h-4 border-l border-[var(--zz-sep-2)]"><span className="block h-full rounded-r bg-[var(--chart-2)] group-hover:opacity-80" style={{ width: r.value > 0 ? `max(2px, ${(r.value / max) * 100}%)` : 0 }} /></span>
    <span className="text-right tabular-nums"><b className="font-semibold">{text(r.value)}</b>{r.note && <span className="ml-2 text-small text-muted-foreground max-md:block max-md:ml-0">{r.note}</span>}</span></li>)}</ul></figure>;
}
// 竖条：各期一根，这一期颜色深；两张并排的用同一个 max，高矮能互相比
function Cols({ title, rows, max }: { title: string; rows: BarRow[]; max: number }) {
  return <figure><figcaption className="mb-2 text-sub text-muted-foreground">{title}</figcaption><ul className="flex h-40 items-stretch gap-2 border-b border-[var(--zz-sep-2)]">{rows.map((r, i) => <li key={i} title={`${r.label} · ${money(r.value)}`} className="group flex min-w-0 flex-1 flex-col items-center justify-end text-small">
    <span className={cn('whitespace-nowrap tabular-nums', i === rows.length - 1 ? 'font-semibold' : 'text-muted-foreground')}>{short(r.value, lang === 'en')}</span>
    <span className={cn('mt-1 block w-full max-w-6 rounded-t group-hover:opacity-80', i === rows.length - 1 ? 'bg-foreground' : 'bg-[var(--chart-2)]')} style={{ height: max > 0 && r.value > 0 ? `max(2px, ${(r.value / max) * 75}%)` : 0 }} /></li>)}</ul>
    <div aria-hidden className="mt-1 flex gap-2 text-small text-muted-foreground tabular-nums">{rows.map((r, i) => <span key={i} className="min-w-0 flex-1 text-center">{r.label}</span>)}</div></figure>;
}
