// 我的（改版 12-16，第十一版概念稿）：点头像菜单「我的」进入。网页是一页（#/mine），手机是带抓手的表单（只有关闭键）。
//   顶部：姓名、身份、培养路径进度。
//   本期：五项日常（周日讲座、主题研讨会、修订、双周表、联席会议，口径同 api.daily_mine），进度环加勾选，连续全勤 N 期、贞 +X%；下面是本回合日历。
//   声望：文章（理据体用）、德行（元亨利贞）两组列表，每行写当前值和「本期 +n」（api.person_attr、api.attr_gain_mine）；嘉许同伴、阶段稿评审也在这里。
//   称号：三列奖章格（api.title_mine 的 earned_at、progress、need，0625），点开看取得条件；学期挑战（api.challenge_mine）是进度条列表。
// 手机上「声望」「称号」「培养路径」三行点进去看详情。时间一律按北京时间。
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
import { ActDialog, CheckCircle, FormSheet, Loading, ProgressRing, notify } from '../kit';
import { TitleBadge } from '../badges';
import { RoundStrip, n1, type Act } from '../home/parts';

interface Gain { period_start: string; a_li: string; a_ju: string; a_ti: string; a_yong: string; d_yuan: string; d_heng: string; d_li: string; d_zhen: string }
export interface TitleMine { code: string; seq: number; name: string; rule: string; earned: boolean; earned_at: string | null; progress: number; need: number }
interface Challenge { code: string; seq: number; title: string; detail: string | null; need: number; reward: string; progress: number; semester: string }
interface Praise { id: string; from_user: string; from_name: string; to_user: string; to_name: string; virtue: 'yuan' | 'heng' | 'li' | 'zhen'; period_start: string; note: string | null; created_at: string }

const RANKS: [string, string][] = [['intern', 'Intern'], ['assistant', 'Assistant'], ['researcher', 'Researcher'], ['rising_star', 'Rising Star'], ['pi', 'PI'], ['director', 'Director']];
const ARTS: [keyof Gain & keyof PersonAttr, string][] = [['a_li', t('理')], ['a_ju', t('据')], ['a_ti', t('体')], ['a_yong', t('用')]];
const VIRTUE_KEYS: [keyof Gain & keyof PersonAttr, Praise['virtue'], string, string][] = [['d_yuan', 'yuan', t('元'), t('指导')], ['d_heng', 'heng', t('亨'), t('展示')], ['d_li', 'li', t('利'), t('协助')], ['d_zhen', 'zhen', t('贞'), t('守时')]];
const AXES: [string, string][] = [['li', t('理')], ['ju', t('据')], ['ti', t('体')], ['yong', t('用')]];
const md = (d: string) => day(d).slice(5);
const semesterName = (s: string | undefined) => !s ? t('学期挑战') : Number(s.slice(5, 7)) >= 8 ? t('{0} 秋学期挑战', { 0: s.slice(0, 4) }) : t('{0} 春学期挑战', { 0: s.slice(0, 4) });

type MineData = { people: PathPerson[]; ptasks: PathTask[]; attrs: PersonAttr[]; gain: Gain[]; titles: TitleMine[]; ch: Challenge[]; daily: DailyRow[]; praise: Praise[];
  pick: PeoplePick[]; units: ResearchUnit[]; queries: Query[]; marks: CalMark[]; td: TodayMine[] };
function useMine(me: Me) {
  return useViews<MineData>({
    people: ['path_person', { mine: 'true' }], ptasks: ['path_tracker', { mine: 'true' }], attrs: ['person_attr', { user_id: me.id }], gain: ['attr_gain_mine'], titles: ['title_mine'], ch: ['challenge_mine'],
    daily: ['daily_mine'], praise: ['praise_mine'], pick: ['people_pick'], units: ['research_unit', { mine: 'true' }], queries: ['query'], marks: ['calendar_mark'], td: ['today_mine'] }, 'mine');
}

// ---------- 共用的小块 ----------
const Box = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn('overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]', className)}>{children}</div>;
const Head = ({ children, right }: { children: ReactNode; right?: ReactNode }) => <div className="mt-5 mb-1.5 flex items-baseline gap-2 px-1 first:mt-0"><h2 className="text-sub font-semibold text-muted-foreground">{children}</h2>{right && <span className="ml-auto text-small text-muted-foreground tabular-nums">{right}</span>}</div>;
const Row = ({ children, className, ...p }: { children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) => <div className={cn('flex min-h-11 items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 last:border-b-0', className)} {...p}>{children}</div>;
const None = ({ children }: { children: ReactNode }) => <p className="px-3.5 py-3 text-sub text-muted-foreground">{children}</p>;

// 培养路径：身份、下一级、已完成几项
function pathOf(data: MineData) {
  const p = data.people.find((x) => x.mine);
  const at = RANKS.findIndex(([k]) => k === p?.rank);
  const next = at >= 0 && at < RANKS.length - 1 ? RANKS[at + 1][1] : null;
  const steps = data.ptasks.filter((x) => x.mine);
  const done = steps.filter((x) => x.status === 'done').length;
  return { p, next, done, total: steps.length, line: p ? (p.rank === 'director' ? p.rank_label : next ? t('{0} · 距 {1} {2} / {3} 项', { 0: p.rank_label, 1: next, 2: done, 3: steps.length }) : p.rank_label) : '' };
}

// ---------- 本期五项 ----------
function PeriodBox({ data, attr }: { data: MineData; attr: PersonAttr | undefined }) {
  const cur = data.daily.find((d) => d.current);
  const streak = attr?.streak ?? 0;
  if (!cur) return <Box><None>{t('期次日常从本人有在岗档案后开始记。')}</None></Box>;
  const when = (kind: string) => data.marks.filter((m) => m.kind === kind && day(m.held_on) >= day(cur.period_start) && day(m.held_on) <= day(cur.period_end)).map((m) => day(m.held_on)).sort()[0];
  const items: [string, boolean | null, string][] = [
    [t('周日讲座'), cur.lecture_ok, when('lecture') ? md(when('lecture')!) : ''],
    [t('主题研讨会'), cur.seminar_ok, when('seminar') ? md(when('seminar')!) : ''],
    [t('修订'), cur.change_ok, cur.change_ok ? t('已署名') : ''],
    [t('双周表'), cur.biweekly_ok, cur.biweekly_ok ? t('已登记') : ''],
    [t('联席会议'), cur.council_ok, when('council') ? md(when('council')!) : ''],
  ];
  const on = items.filter(([, v]) => v !== null), got = on.filter(([, v]) => v).length;
  return <Box>
    <Row className="py-3">
      <ProgressRing value={on.length ? got / on.length : 0} size={48} stroke={5} label={t('本期 {0} 项做了 {1} 项', { 0: on.length, 1: got })}>{got}/{on.length}</ProgressRing>
      <div className="min-w-0"><b className="block text-body font-semibold tabular-nums">{t('{0} 至 {1}', { 0: md(cur.period_start), 1: md(cur.period_end) })}</b>
        <small className="text-small text-muted-foreground">{streak > 0 ? t('连续全勤 {0} 期，贞 +{1}%', { 0: streak, 1: streak * 10 }) : t('连续全勤 0 期')}</small></div>
    </Row>
    {items.map(([label, v, right]) => <Row key={label} className={cn(v === null && 'text-muted-foreground')}>
      {v === null ? <span aria-hidden className="size-[22px] shrink-0" /> : <CheckCircle checked={!!v} label={label} />}
      <span className="min-w-0 flex-1">{label}</span>
      <span className="shrink-0 text-sub text-muted-foreground tabular-nums">{v === null ? t('本期不计') : right}</span>
    </Row>)}
  </Box>;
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
    {list(VIRTUE_KEYS.map(([k, , l, w]) => [k, l, w]))}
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
      {got.length ? got.map((x) => <Row key={x.id} className="text-sub"><b className="shrink-0 font-semibold">{x.from_name}</b><span className="min-w-0 flex-1 truncate text-muted-foreground">{x.note ?? t('（没写理由）')}</span><span className="shrink-0 font-medium text-brand">{vname(x.virtue)} +4</span></Row>)
        : <None>{t('还没有收到嘉许。')}</None>}
      {gave.map((x) => <Row key={x.id} className="text-sub"><span className="shrink-0 text-muted-foreground">{t('本期给 {0}', { 0: x.to_name })}</span><span className="min-w-0 flex-1 truncate text-muted-foreground">{x.note ?? ''}</span>
        <span className="shrink-0">{vname(x.virtue)}</span>
        <Button size="xs" variant="secondary" onClick={() => run({ label: t('撤回'), title: t('撤回给 {0} 的嘉许？', { 0: x.to_name }), danger: true,
          hint: t('对方的{0}随之减去 4，本期可以再给一次。', { 0: vname(x.virtue) }), fields: [], run: () => rpc('withdraw_praise', { id: x.id }) })}>{t('撤回')}</Button></Row>)}
    </Box>
  </>;
}

// ---------- 称号与学期挑战 ----------
function Titles({ data }: { data: MineData }) {
  const [open, setOpen] = useState<TitleMine | null>(null);
  const titles = [...data.titles].sort((a, b) => Number(b.earned) - Number(a.earned) || a.seq - b.seq);
  const ch = [...data.ch].sort((a, b) => a.seq - b.seq);
  const sub = (x: TitleMine) => x.earned ? (x.earned_at ? md(x.earned_at) : t('已取得')) : num(x.progress) > 0 ? `${x.progress} / ${x.need}` : t('未开始');
  return <>
    <Head right={t('{0} / {1} · 取得后不收回', { 0: titles.filter((x) => x.earned).length, 1: titles.length })}>{t('称号')}</Head>
    <Box>
      <div className="grid grid-cols-3 gap-x-1.5 gap-y-3.5 px-2 py-3.5">{titles.map((x) => (
        <button key={x.code} type="button" onClick={() => setOpen(x)} className="flex min-h-11 flex-col items-center gap-1 rounded-lg py-1 text-center hover:bg-[var(--zz-fill)]"
          aria-label={x.earned ? t('{0}：已取得', { 0: x.name }) : t('{0}：已做 {1} / 需要 {2}', { 0: x.name, 1: x.progress, 2: x.need })}>
          <TitleBadge code={x.code} name={x.name} earned={x.earned} progress={x.need ? num(x.progress) / x.need : 0} />
          <span className="text-sub">{x.name}</span><small className="text-small text-muted-foreground tabular-nums">{sub(x)}</small>
        </button>))}</div>
    </Box>
    <p className="mt-1.5 px-1 text-small text-muted-foreground">{t('点一个看取得条件。')}</p>
    <Head>{semesterName(ch[0]?.semester)}</Head>
    <Box>{ch.length ? ch.map((c) => { const done = c.progress >= c.need; return <Row key={c.code} className="py-2.5">
      <div className="min-w-0 flex-1"><div className="flex items-baseline gap-2"><span className="min-w-0 flex-1">{c.title}</span>
        <span className="shrink-0 text-sub text-muted-foreground tabular-nums">{done ? t('得 {0}', { 0: c.reward.replace(/^称号 · /, '') }) : `${c.progress} / ${c.need}`}</span></div>
        {!done && <small className="text-small text-muted-foreground">{t('奖励：{0}', { 0: c.reward })}</small>}
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--zz-fill-2)]"><i className="block h-full rounded-full bg-brand" style={{ width: `${Math.round((Math.min(c.progress, c.need) / Math.max(1, c.need)) * 100)}%` }} /></div></div>
    </Row>; }) : <None>{t('本学期还没有挑战。')}</None>}</Box>
    <FormSheet open={!!open} onClose={() => setOpen(null)} title={open?.name ?? ''}>
      {open && <div className="flex flex-col items-center gap-3 pb-2 text-center">
        <TitleBadge code={open.code} name={open.name} earned={open.earned} progress={open.need ? num(open.progress) / open.need : 0} size={84} />
        <p className="text-body">{open.rule}</p>
        <p className="text-sub text-muted-foreground tabular-nums">{open.earned ? (open.earned_at ? t('{0} 取得，取得后不收回', { 0: day(open.earned_at) }) : t('已取得，取得后不收回'))
          : t('已做 {0} / 需要 {1}，还差 {2}', { 0: open.progress, 1: open.need, 2: Math.max(0, open.need - num(open.progress)) })}</p>
      </div>}
    </FormSheet>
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
      <section><Head>{t('本期')}</Head><PeriodBox data={data} attr={attr} /></section>
      <section><Reputation data={data} me={me} attr={attr} run={run} first={[t('声望'), t('只增不减 · 本期 +{0}', { 0: n1(gainSum) })]} /></section>
      <section className="md:col-span-2 xl:col-span-1"><Titles data={data} /></section>
    </div>
    <RoundStrip per={data.td[0]?.period_start ?? data.daily.find((d) => d.current)?.period_start ?? ''} marks={data.marks} />
    {dialog}
  </div>;
}

// 顶部：姓名、身份、培养路径进度
function Top({ me, path, compact }: { me: Me; path: ReturnType<typeof pathOf>; compact?: boolean }) {
  return <a href="#/path" className="flex items-center gap-3 rounded-xl hover:opacity-85">
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-full bg-[var(--zz-fill-2)] font-semibold', compact ? 'size-11 text-body' : 'size-14 text-title')}>{me.name.slice(-1)}</span>
    <div className="min-w-0 flex-1">
      <b className={cn('block font-bold tracking-tight', compact ? 'text-title' : 'text-large')}>{me.name}</b>
      <small className="block text-sub text-muted-foreground">{path.line || me.rank_label || ''}</small>
      {path.p && path.p.rank !== 'director' && path.total > 0 && <div className="mt-1.5 h-1 max-w-72 overflow-hidden rounded-full bg-[var(--zz-fill-2)]"><i className="block h-full rounded-full bg-brand" style={{ width: `${Math.round((path.done / path.total) * 100)}%` }} /></div>}
    </div>
  </a>;
}

// ---------- 手机：带抓手的表单，只有关闭键；声望、称号点进去看详情 ----------
export function MineSheet({ me, open, onClose }: { me: Me; open: boolean; onClose: () => void }) {
  const [view, setView] = useState<'main' | 'rep' | 'titles'>('main');
  const close = () => { setView('main'); onClose(); };
  return <FormSheet open={open} onClose={close} detent="full" title={view === 'rep' ? t('声望') : view === 'titles' ? t('称号') : t('我的')}
    leading={view !== 'main' ? <Button type="button" variant="ghost" size="icon" aria-label={t('返回')} className="glass size-11 rounded-full" onClick={() => setView('main')}><ChevronLeft className="size-5" /></Button> : undefined}>
    {open && <MineSheetBody me={me} view={view} setView={setView} onLeave={close} />}
  </FormSheet>;
}
function MineSheetBody({ me, view, setView, onLeave }: { me: Me; view: 'main' | 'rep' | 'titles'; setView: (v: 'main' | 'rep' | 'titles') => void; onLeave: () => void }) {
  const { data, error, reload } = useMine(me);
  const [run, dialog] = useAct(reload);
  if (!data) return <Loading error={error} rows={4} />;
  const attr = data.attrs.find((a) => a.user_id === me.id);
  const path = pathOf(data);
  const g = gainOf(data);
  const gainSum = [...ARTS, ...VIRTUE_KEYS].reduce((s, [k]) => s + g(k), 0);
  if (view === 'rep') return <div className="pb-4"><p className="px-1 pb-1 text-small text-muted-foreground">{t('只增不减 · 本期 +{0}', { 0: n1(gainSum) })}</p><Reputation data={data} me={me} attr={attr} run={run} />{dialog}</div>;
  if (view === 'titles') return <div className="pb-4"><Titles data={data} /></div>;
  const earned = data.titles.filter((x) => x.earned).length;
  const nav = (label: string, right: string, on: () => void) => <Row className="cursor-pointer" role="button" tabIndex={0} onClick={on} onKeyDown={(e) => { if (e.key === 'Enter') on(); }}>
    <span className="min-w-0 flex-1">{label}</span><span className="shrink-0 text-sub text-muted-foreground tabular-nums">{right}</span><ChevronRight className="size-4 shrink-0 text-[var(--zz-label-3)]" /></Row>;
  return <div className="space-y-4 pb-4">
    <Top me={me} path={path} compact />
    <section><Head>{t('本期')}</Head><PeriodBox data={data} attr={attr} /></section>
    <Box>
      {nav(t('声望'), gainSum > 0 ? t('本期 +{0}', { 0: n1(gainSum) }) : t('本期 —'), () => setView('rep'))}
      {nav(t('称号'), `${earned} / ${data.titles.length}`, () => setView('titles'))}
      {nav(t('培养路径'), path.total ? `${path.done} / ${path.total}` : '', () => { onLeave(); location.hash = '#/path'; })}
    </Box>
    <RoundStrip per={data.td[0]?.period_start ?? data.daily.find((d) => d.current)?.period_start ?? ''} marks={data.marks} />
    {dialog}
  </div>;
}
