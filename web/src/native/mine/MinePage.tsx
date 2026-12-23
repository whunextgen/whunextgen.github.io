// 我的（改版 12-16，第十一版概念稿）：点头像菜单「我的」进入。网页是一页（#/mine），手机是带抓手的表单（只有关闭键）。
//   顶部：姓名、身份、下一级。
//   平时、晋升（12-23）：每两周的要求和晋升凭的成果，与成长主线页同一口径（api.path_routine、api.path_ready）；下面是本回合日历。
//   声望：文章（理据体用）、德行（元亨利贞）两组列表，每行写当前值和「本期 +n」（api.person_attr、api.attr_gain_mine）；嘉许同伴、阶段稿评审也在这里。
//   徽章：分称号、场次、随单元三栏（BadgeBook.tsx，按 docs/zhengze-badge-system.md 定稿），称号栏下接学期挑战；已得的称号可以佩戴。
// 手机上「声望」「徽章」「成长主线」三行点进去看详情。时间一律按北京时间。
import { useState, type HTMLAttributes, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import { rpc, useViews, type Me, type PeoplePick, type ResearchUnit } from '../../api';
import { day, num } from '../../ui';
import type { PathPerson, PathTask } from '../../path';
import type { DailyRow, PersonAttr } from '../../growth';
import type { Query } from '../../iterate';
import type { CalMark, TodayMine } from '../../pages/HomeMore';
import { t } from '../../i18n';
import { useToolbar } from '../../app/Toolbar';
import { Button } from '@/components/ui/button';
import { ActDialog, FormSheet, Loading, notify } from '../kit';
import { RoutineNow, newest, span, type Ready, type Routine } from '../path/parts';
import { RoundStrip, n1, type Act } from '../home/parts';
import { BadgeBook } from './BadgeBook';
import type { BadgeMine } from '../badges';

interface Gain { period_start: string; a_li: string; a_ju: string; a_ti: string; a_yong: string; d_yuan: string; d_heng: string; d_li: string; d_zhen: string }
interface Praise { id: string; from_user: string; from_name: string; to_user: string; to_name: string; virtue: 'yuan' | 'heng' | 'li' | 'zhen'; period_start: string; note: string | null; created_at: string }

const RANKS: [string, string][] = [['intern', 'Intern'], ['assistant', 'Assistant'], ['researcher', 'Researcher'], ['rising_star', 'Rising Star'], ['pi', 'PI'], ['director', 'Director']];
const ARTS: [keyof Gain & keyof PersonAttr, string][] = [['a_li', t('理')], ['a_ju', t('据')], ['a_ti', t('体')], ['a_yong', t('用')]];
const VIRTUE_KEYS: [keyof Gain & keyof PersonAttr, Praise['virtue'], string, string][] = [['d_yuan', 'yuan', t('元'), t('指导')], ['d_heng', 'heng', t('亨'), t('展示')], ['d_li', 'li', t('利'), t('协助')], ['d_zhen', 'zhen', t('贞'), t('守时')]];
const AXES: [string, string][] = [['li', t('理')], ['ju', t('据')], ['ti', t('体')], ['yong', t('用')]];
const md = (d: string) => day(d).slice(5);

type MineData = { routine: Routine[]; ready: Ready[]; people: PathPerson[]; ptasks: PathTask[]; attrs: PersonAttr[]; gain: Gain[]; medals: BadgeMine[]; daily: DailyRow[]; praise: Praise[];
  pick: PeoplePick[]; units: ResearchUnit[]; queries: Query[]; marks: CalMark[]; td: TodayMine[] };
function useMine(me: Me) {
  return useViews<MineData>({
    routine: ['path_routine', { mine: 'true' }], ready: ['path_ready', { mine: 'true' }],
    people: ['path_person', { mine: 'true' }], ptasks: ['path_tracker', { mine: 'true' }], attrs: ['person_attr', { user_id: me.id }], gain: ['attr_gain_mine'], medals: ['badge_mine'],
    daily: ['daily_mine'], praise: ['praise_mine'], pick: ['people_pick'], units: ['research_unit', { mine: 'true' }], queries: ['query'], marks: ['calendar_mark'], td: ['today_mine'] }, 'mine');
}

// ---------- 共用的小块 ----------
const Box = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn('overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]', className)}>{children}</div>;
const Head = ({ children, right }: { children: ReactNode; right?: ReactNode }) => <div className="mt-5 mb-1.5 flex items-baseline gap-2 px-1 first:mt-0"><h2 className="text-sub font-semibold text-muted-foreground">{children}</h2>{right && <span className="ml-auto text-small text-muted-foreground tabular-nums">{right}</span>}</div>;
const Row = ({ children, className, ...p }: { children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) => <div className={cn('flex min-h-11 items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 last:border-b-0', className)} {...p}>{children}</div>;
const None = ({ children }: { children: ReactNode }) => <p className="px-3.5 py-3 text-sub text-muted-foreground">{children}</p>;

// 成长主线：身份、晋升凭的成果
function pathOf(data: MineData) {
  const p = data.people.find((x) => x.mine), ready = data.ready[0];
  const steps = data.ptasks.filter((x) => x.mine).sort((a, b) => a.seq - b.seq);
  return { p, steps, ready, line: p ? [p.rank_label, ready && t(ready.kind_label)].filter(Boolean).join(' · ') : '' };
}

// ---------- 平时、晋升 ----------
function PathBox({ data }: { data: MineData }) {
  const { p, steps, ready } = pathOf(data), now = newest(data.routine).find((r) => r.current);
  if (!p) return <><Head>{t('平时')}</Head><Box><None>{t('期次日常从本人有在岗档案后开始记。')}</None></Box></>;
  return <>
    <Head right={now ? t('本期 {0}', { 0: span(now) }) : undefined}>{t('平时')}</Head>
    <RoutineNow r={now} />
    <Head right={<a href="#/path" className="font-medium text-brand hover:underline">{t('成长主线')}</a>}>{t('晋升')}</Head>
    <Box>{steps.length === 0 ? <None>{t('这一级不再设晋升项。')}</None> : steps.map((x) => <Row key={x.code}><span className="min-w-0 flex-1">{t(x.title)}</span>
      <span className="shrink-0 text-sub text-muted-foreground tabular-nums">{x.status === 'done' ? t('已认定') : ready?.open_id && x.verify === 'director' ? t('待认定') : x.progress && t('论文 {0}', { 0: x.progress })}</span></Row>)}</Box>
  </>;
}

// ---------- 声望 ----------
function gainOf(data: MineData) {
  const g = data.gain[0];
  return (k: keyof Gain) => num(g?.[k]);
}
function Reputation({ data, me, attr, run, first }: { data: MineData; me: Me; attr: PersonAttr | undefined; run: (a: Act) => void; first?: [ReactNode, ReactNode] }) {
  const g = gainOf(data);
  const list = (rows: [keyof Gain & keyof PersonAttr, string, string?][]) => <Box>{rows.map(([k, l, w]) => <Row key={k}>
    <span className="min-w-0 flex-1">{l}{w && <span className="ml-1.5 text-sub text-muted-foreground">{w}</span>}</span>
    <span className="flex shrink-0 flex-col items-end leading-tight"><b className="text-body font-semibold tabular-nums">{n1(attr?.[k] as string)}</b>
      <small className="text-small text-muted-foreground tabular-nums">{g(k) > 0 ? t('本期 +{0}', { 0: n1(g(k)) }) : t('本期 —')}</small></span>
  </Row>)}</Box>;
  if (!attr) return <><Head right={first?.[1]}>{first?.[0] ?? t('文章')}</Head><Box><None>{t('声望在本人有在岗档案后显示。')}</None></Box></>;
  // 阶段稿评审：本人所在研究单元最近一次阶段稿上记入的质疑，按理据体用计数
  const reviews = data.units.filter((u) => u.mine).map((u) => {
    const qs = data.queries.filter((x) => x.project_id === u.id && !x.parent_id); if (!qs.length) return null;
    const seq = Math.max(...qs.map((x) => x.snapshot_seq ?? 0)); const cur = qs.filter((x) => (x.snapshot_seq ?? 0) === seq);
    return { u, seq, axes: AXES.map(([k, l]) => ({ k, l, n: cur.filter((x) => x.axis === k).length, done: cur.filter((x) => x.axis === k && x.status === 'resolved').length })) };
  }).filter((x): x is NonNullable<typeof x> => !!x);
  return <>
    <Head right={first?.[1]}>{first?.[0] ?? t('文章')}</Head>
    {list(ARTS)}
    {reviews.map((r) => <Box key={r.u.id} className="mt-2">
      <Row className="text-sub"><span className="min-w-0 flex-1 truncate">{t('阶段稿评审 · {0} 第 {1} 次阶段稿', { 0: r.u.name, 1: r.seq })}</span></Row>
      <div className="grid grid-cols-4 divide-x divide-[var(--zz-sep)] py-2 text-center">{r.axes.map((a) => <span key={a.k} className="flex flex-col"><small className="text-small text-muted-foreground">{a.l}</small>
        <b className="text-body font-semibold tabular-nums">{a.n}</b><small className="text-small text-muted-foreground">{a.n ? t('已回应 {0}', { 0: a.done }) : t('无')}</small></span>)}</div>
    </Box>)}
    <Head>{t('德行')}</Head>
    {list(VIRTUE_KEYS.map(([k, , l, w]) => [k, l, k === 'd_zhen' && attr.streak > 0 ? t('{0} · 连续全勤 {1} 期，+{2}%', { 0: w, 1: attr.streak, 2: attr.streak * 10 }) : w]))}
    <Praises data={data} me={me} run={run} />
  </>;
}

// 嘉许：每期至多给两次，记入对方的元亨利贞中的一项
function Praises({ data, me, run }: { data: MineData; me: Me; run: (a: Act) => void }) {
  const per = data.gain[0]?.period_start ?? data.td[0]?.period_start ?? '';
  const got = data.praise.filter((x) => x.to_user === me.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4);
  const gave = data.praise.filter((x) => x.from_user === me.id && day(x.period_start) === day(per));
  const people = data.pick.filter((x) => x.id !== me.id).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, x.name]);
  const vname = (v: Praise['virtue']) => VIRTUE_KEYS.find(([, k]) => k === v)?.[2] ?? '';
  const left = Math.max(0, 2 - gave.length);
  const give: Act = { label: t('嘉许'), title: t('嘉许同伴'), hint: t('每期至多给出两次，本期尚可给出 {0} 次。记入对方的元、亨、利、贞中的一项。', { 0: left }),
    fields: [{ name: 'to', label: t('嘉许谁'), options: people }, { name: 'virtue', label: t('记入'), options: VIRTUE_KEYS.map(([, k, l, w]): [string, string] => [k, `${l} · ${w}`]) }, { name: 'note', label: t('为什么'), required: false }],
    run: (v) => rpc('give_praise', { to: v.to, virtue: v.virtue, note: v.note || null }) };
  return <>
    <Head right={left > 0 && people.length > 0 ? <button type="button" className="font-medium text-brand hover:underline" onClick={() => run(give)}>{t('嘉许同伴（剩 {0} 次）', { 0: left })}</button> : t('本期嘉许已用完')}>{t('嘉许')}</Head>
    <Box>
      {got.length ? got.map((x) => <Row key={x.id} className="text-sub"><b className="shrink-0 font-semibold">{x.from_name}</b><span className="min-w-0 flex-1 truncate text-muted-foreground">{x.note ?? t('（没写理由）')}</span><span className="shrink-0 font-medium tabular-nums">{vname(x.virtue)} +4</span></Row>)
        : <None>{t('还没有收到嘉许。')}</None>}
      {gave.map((x) => <Row key={x.id} className="text-sub"><span className="shrink-0 text-muted-foreground">{t('本期给 {0}', { 0: x.to_name })}</span><span className="min-w-0 flex-1 truncate text-muted-foreground">{x.note ?? ''}</span>
        <span className="shrink-0">{vname(x.virtue)}</span>
        <Button size="xs" variant="secondary" onClick={() => run({ label: t('撤回'), title: t('撤回给 {0} 的嘉许？', { 0: x.to_name }), danger: true,
          hint: t('对方的{0}随之减去 4，本期可以再给一次。', { 0: vname(x.virtue) }), fields: [], run: () => rpc('withdraw_praise', { id: x.id }) })}>{t('撤回')}</Button></Row>)}
    </Box>
  </>;
}

// 办一件要确认或填表的事（嘉许、撤回）
function useAct(reload: () => void) {
  const [act, setAct] = useState<Act | null>(null);
  const node = act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger}
    onSubmit={(v) => act.run(v).then(() => { notify.ok(t('已办：{0}', { 0: act.title })); reload(); })} onClose={() => setAct(null)} />;
  return [setAct, node] as const;
}

// ---------- 网页：一页 ----------
export function MinePage({ me }: { me: Me }) {
  const { data, error, reload } = useMine(me);
  const path = data ? pathOf(data) : null;
  useToolbar({ status: path?.line || undefined }, [path?.line]);
  const [run, dialog] = useAct(reload);
  if (!data) return <Loading error={error} rows={5} />;
  const attr = data.attrs.find((a) => a.user_id === me.id);
  const g = gainOf(data);
  const gainSum = [...ARTS, ...VIRTUE_KEYS].reduce((s, [k]) => s + g(k), 0);
  return <div className="space-y-5 pt-2 pb-6">
    <Top me={me} path={path!} />
    <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
      <section><PathBox data={data} /></section>
      <section><Reputation data={data} me={me} attr={attr} run={run} first={[t('声望'), gainSum > 0 ? t('只增不减 · 本期 +{0}', { 0: n1(gainSum) }) : t('只增不减 · 本期 —')]} /></section>
      <section className="md:col-span-2 xl:col-span-1"><Head>{t('徽章')}</Head><BadgeBook /></section>
    </div>
    <RoundStrip per={data.td[0]?.period_start ?? data.daily.find((d) => d.current)?.period_start ?? ''} marks={data.marks} />
    {dialog}
  </div>;
}

// 顶部：姓名、身份、下一级
function Top({ me, path, compact }: { me: Me; path: ReturnType<typeof pathOf>; compact?: boolean }) {
  return <a href="#/path" className="flex items-center gap-3 rounded-xl hover:opacity-85">
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-full bg-[var(--zz-fill-2)] font-semibold', compact ? 'size-11 text-body' : 'size-14 text-title')}>{me.name.slice(-1)}</span>
    <div className="min-w-0 flex-1">
      <b className={cn('block font-bold tracking-tight', compact ? 'text-title' : 'text-large')}>{me.name}</b>
      <small className="block text-sub text-muted-foreground">{path.line || me.rank_label || ''}</small>
    </div>
  </a>;
}

// ---------- 手机：带抓手的表单，只有关闭键；声望、称号点进去看详情 ----------
export function MineSheet({ me, open, onClose }: { me: Me; open: boolean; onClose: () => void }) {
  const [view, setView] = useState<'main' | 'rep' | 'badges'>('main');
  const close = () => { setView('main'); onClose(); };
  return <FormSheet open={open} onClose={close} detent="full" title={view === 'rep' ? t('声望') : view === 'badges' ? t('徽章') : t('我的')}
    leading={view !== 'main' ? <Button type="button" variant="ghost" size="icon" aria-label={t('返回')} className="glass size-11 rounded-full" onClick={() => setView('main')}><ChevronLeft className="size-5" /></Button> : undefined}>
    {open && <MineSheetBody me={me} view={view} setView={setView} onLeave={close} />}
  </FormSheet>;
}
function MineSheetBody({ me, view, setView, onLeave }: { me: Me; view: 'main' | 'rep' | 'badges'; setView: (v: 'main' | 'rep' | 'badges') => void; onLeave: () => void }) {
  const { data, error, reload } = useMine(me);
  const [run, dialog] = useAct(reload);
  if (!data) return <Loading error={error} rows={4} />;
  const attr = data.attrs.find((a) => a.user_id === me.id);
  const path = pathOf(data);
  const g = gainOf(data);
  const gainSum = [...ARTS, ...VIRTUE_KEYS].reduce((s, [k]) => s + g(k), 0);
  if (view === 'rep') return <div className="pb-4"><p className="px-1 pb-1 text-small text-muted-foreground">{gainSum > 0 ? t('只增不减 · 本期 +{0}', { 0: n1(gainSum) }) : t('只增不减 · 本期 —')}</p><Reputation data={data} me={me} attr={attr} run={run} />{dialog}</div>;
  if (view === 'badges') return <div className="pb-4"><BadgeBook size={72} /></div>;
  const earned = data.medals.filter((x) => x.tier > 0).length;
  const nav = (label: string, right: string, on: () => void) => <Row className="cursor-pointer" role="button" tabIndex={0} onClick={on} onKeyDown={(e) => { if (e.key === 'Enter') on(); }}>
    <span className="min-w-0 flex-1">{label}</span><span className="shrink-0 text-sub text-muted-foreground tabular-nums">{right}</span><ChevronRight className="size-4 shrink-0 text-[var(--zz-label-3)]" /></Row>;
  return <div className="space-y-4 pb-4">
    <Top me={me} path={path} compact />
    <section><PathBox data={data} /></section>
    <Box>
      {nav(t('声望'), gainSum > 0 ? t('本期 +{0}', { 0: n1(gainSum) }) : t('本期 —'), () => setView('rep'))}
      {nav(t('徽章'), t('称号 {0} / {1}', { 0: earned, 1: data.medals.length }), () => setView('badges'))}
      {nav(t('成长主线'), '', () => { onLeave(); location.hash = '#/path'; })}
    </Box>
    <RoundStrip per={data.td[0]?.period_start ?? data.daily.find((d) => d.current)?.period_start ?? ''} marks={data.marks} />
    {dialog}
  </div>;
}
