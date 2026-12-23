// 我的（12-23 铺开）：左边是本期、声望、徽章、币、成长主线、账号、工资条，右边直接是内容；手机上先是目录，点一行进一页。
//   本期：每两周的要求、晋升凭的成果（与成长主线同一口径，api.path_routine、api.path_ready）、本回合日历。
//   声望：文章（理据体用）、德行（元亨利贞），各写当前值和本期得的（api.person_attr、api.attr_gain_mine）；嘉许同伴、阶段稿评审也在这里。
//   徽章见 BadgeBook.tsx，币见 CoinPane.tsx，账号见 ../account/AccountPage.tsx（/account 不变），工资条是财务页的同一个组件（/salary 不变）。时间一律按北京时间。
import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type PeoplePick, type ResearchUnit } from '../../api';
import { day, num } from '../../ui';
import type { PathPerson, PathTask } from '../../path';
import type { DailyRow, PersonAttr } from '../../growth';
import type { Query } from '../../iterate';
import type { CalMark, TodayMine } from '../../pages/HomeMore';
import { t } from '../../i18n';
import { menuPages } from '../../nav';
import { AccountPane } from '../account/AccountPage';
import type { BadgeMine } from '../badges';
import { ActRow, DirPage, Mini } from '../dir';
import { FinPayslip } from '../finance/Salary';
import { Group, GroupNone } from '../group';
import { RoundStrip, n1, type Act } from '../home/parts';
import { ActDialog, Loading, notify } from '../kit';
import { RoutineNow, newest, span, type Ready, type Routine } from '../path/parts';
import { Blank, Btn, PaneHead, SectionHead } from '../split';
import { DataTable } from '../table';
import { BadgeBook } from './BadgeBook';
import { CoinPane } from './CoinPane';

interface Gain { period_start: string; a_li: string; a_ju: string; a_ti: string; a_yong: string; d_yuan: string; d_heng: string; d_li: string; d_zhen: string }
interface Praise { id: string; from_user: string; from_name: string; to_user: string; to_name: string; virtue: 'yuan' | 'heng' | 'li' | 'zhen'; period_start: string; note: string | null; created_at: string }

const ARTS: [keyof Gain & keyof PersonAttr, string][] = [['a_li', t('理')], ['a_ju', t('据')], ['a_ti', t('体')], ['a_yong', t('用')]];
const VIRTUE_KEYS: [keyof Gain & keyof PersonAttr, Praise['virtue'], string, string][] = [['d_yuan', 'yuan', t('元'), t('指导')], ['d_heng', 'heng', t('亨'), t('展示')], ['d_li', 'li', t('利'), t('协助')], ['d_zhen', 'zhen', t('贞'), t('守时')]];
const AXES: [string, string][] = [['li', t('理')], ['ju', t('据')], ['ti', t('体')], ['yong', t('用')]];

type MineData = { routine: Routine[]; ready: Ready[]; people: PathPerson[]; ptasks: PathTask[]; attrs: PersonAttr[]; gain: Gain[]; medals: BadgeMine[]; daily: DailyRow[]; praise: Praise[];
  pick: PeoplePick[]; units: ResearchUnit[]; queries: Query[]; marks: CalMark[]; td: TodayMine[]; coin: { nominal?: string; real?: string }[] };
function useMine(me: Me) {
  return useViews<MineData>({
    routine: ['path_routine', { mine: 'true' }], ready: ['path_ready', { mine: 'true' }],
    people: ['path_person', { mine: 'true' }], ptasks: ['path_tracker', { mine: 'true' }], attrs: ['person_attr', { user_id: me.id }], gain: ['attr_gain_mine'], medals: ['badge_mine'],
    daily: ['daily_mine'], praise: ['praise_mine'], pick: ['people_pick'], units: ['research_unit', { mine: 'true' }], queries: ['query'], marks: ['calendar_mark'], td: ['today_mine'], coin: ['coin_mine'] }, 'mine');
}

// 成长主线：身份、晋升凭的成果
function pathOf(data: MineData) {
  const p = data.people.find((x) => x.mine), ready = data.ready[0];
  const steps = data.ptasks.filter((x) => x.mine).sort((a, b) => a.seq - b.seq);
  return { p, steps, ready, line: p ? [p.rank_label, ready && t(ready.kind_label)].filter(Boolean).join(' · ') : '' };
}

// ---------- 本期：平时、晋升、日历 ----------
function NowPane({ data }: { data: MineData }) {
  const { p, steps, ready, line } = pathOf(data), now = newest(data.routine).find((r) => r.current), per = data.td[0]?.period_start ?? data.daily.find((d) => d.current)?.period_start;
  return <div>
    <PaneHead title={t('本期')} sub={line} />
    {!p ? <Blank action={<Btn href="#/account">{t('看我的账号')}</Btn>}>{t('期次日常从本人有在岗档案后开始记。')}</Blank> : <div className="@container"><div className="grid gap-x-6 @2xl:grid-cols-2">
      <section><SectionHead note={now ? span(now) : undefined}>{t('平时')}</SectionHead><RoutineNow r={now} /></section>
      <section><SectionHead>{t('晋升')}</SectionHead>
        <Group>{steps.length === 0 ? <GroupNone>{t('这一级不再设晋升项。')}</GroupNone> : steps.map((x) => <ActRow key={x.code} title={t(x.title)}
          value={x.status === 'done' ? <span className="text-brand">{t('已认定')}</span> : ready?.open_id && x.verify === 'director' ? t('待认定') : x.progress && t('论文 {0}', { 0: x.progress })} />)}</Group></section>
    </div></div>}
    {per && <div className="mt-7"><RoundStrip per={per} marks={data.marks} /></div>}
  </div>;
}

// ---------- 声望 ----------
function gainOf(data: MineData) {
  const g = data.gain[0];
  return (k: keyof Gain) => num(g?.[k]);
}
function Reputation({ data, me, attr, run }: { data: MineData; me: Me; attr: PersonAttr | undefined; run: (a: Act) => void }) {
  const g = gainOf(data);
  const list = (label: string, rows: [keyof Gain & keyof PersonAttr, string, string?][]) => <DataTable label={label} rows={rows} id={([k]) => k} cols={[
    { key: 'l', label: t('项'), main: true, cell: ([, l, w]) => <>{l}{w && <span className="ml-2 text-sub text-muted-foreground">{w}</span>}</> }, { key: 'g', label: t('本期'), right: true, cell: ([k]) => (g(k) > 0 ? `+${n1(g(k))}` : '—'), sort: ([k]) => g(k) },
    { key: 'v', label: t('累计'), right: true, cell: ([k]) => <b className="font-semibold text-foreground">{n1(attr?.[k] as string)}</b>, sort: ([k]) => num(attr?.[k] as string) },
  ]} phone={([k, l, w]) => ({ title: l, sub: w, value: `${n1(attr?.[k] as string)}${g(k) > 0 ? t('（本期 +{0}）', { 0: n1(g(k)) }) : ''}` })} />;
  if (!attr) return <Blank action={<Btn href="#/account">{t('看我的账号')}</Btn>}>{t('声望在本人有在岗档案后显示。')}</Blank>;
  // 阶段稿评审：本人所在研究单元最近一次阶段稿上记入的质疑，按理据体用计数
  const reviews = data.units.filter((u) => u.mine).map((u) => {
    const qs = data.queries.filter((x) => x.project_id === u.id && !x.parent_id); if (!qs.length) return null;
    const seq = Math.max(...qs.map((x) => x.snapshot_seq ?? 0)); const cur = qs.filter((x) => (x.snapshot_seq ?? 0) === seq);
    return { u, seq, axes: AXES.map(([k, l]) => ({ k, l, n: cur.filter((x) => x.axis === k).length, done: cur.filter((x) => x.axis === k && x.status === 'resolved').length })) };
  }).filter((x): x is NonNullable<typeof x> => !!x);
  return <>
    <SectionHead>{t('文章')}</SectionHead>{list(t('文章'), ARTS)}
    <SectionHead>{t('德行')}</SectionHead>{list(t('德行'), VIRTUE_KEYS.map(([k, , l, w]) => [k, l, k === 'd_zhen' && attr.streak > 0 ? t('{0} · 连续全勤 {1} 期，+{2}%', { 0: w, 1: attr.streak, 2: attr.streak * 10 }) : w]))}
    {reviews.length > 0 && <><SectionHead note={t('最近一次阶段稿收到的质疑')}>{t('阶段稿评审')}</SectionHead>
      <DataTable label={t('阶段稿评审')} rows={reviews} id={(r) => r.u.id} cols={[{ key: 'u', label: t('研究单元'), main: true, cell: (r) => <>{r.u.name}<span className="block text-small text-muted-foreground">{t('第 {0} 次阶段稿', { 0: r.seq })}</span></>, sort: (r) => r.u.name },
        ...AXES.map(([k, l]) => ({ key: k, label: l, right: true, cell: (r: (typeof reviews)[number]) => { const a = r.axes.find((x) => x.k === k)!; return a.n ? `${a.done} / ${a.n}` : '—'; } }))]}
        phone={(r) => ({ title: r.u.name, sub: `${t('第 {0} 次阶段稿', { 0: r.seq })} · ${r.axes.map((a) => `${a.l} ${a.n ? `${a.done}/${a.n}` : '—'}`).join('  ')}` })} /><p className="mt-1.5 px-1 text-small text-muted-foreground">{t('已回应 / 收到')}</p></>}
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
    <SectionHead note={left > 0 ? t('本期还能给 {0} 次', { 0: left }) : t('本期嘉许已用完')} actions={left > 0 && people.length > 0 && <Btn onClick={() => run(give)}>{t('嘉许同伴')}</Btn>}>{t('嘉许')}</SectionHead>
    <Group>
      {got.length ? got.map((x) => <ActRow key={x.id} title={x.from_name} sub={x.note ?? t('没写理由')} value={`${vname(x.virtue)} +4`} />) : <GroupNone>{t('还没有收到嘉许。')}</GroupNone>}
      {gave.map((x) => <ActRow key={x.id} title={t('给 {0}', { 0: x.to_name })} sub={x.note} value={vname(x.virtue)}>
        <Mini onClick={() => run({ label: t('撤回'), title: t('撤回给 {0} 的嘉许？', { 0: x.to_name }), danger: true,
          hint: t('对方的{0}随之减去 4，本期可以再给一次。', { 0: vname(x.virtue) }), fields: [], run: () => rpc('withdraw_praise', { id: x.id }) })}>{t('撤回')}</Mini></ActRow>)}
    </Group>
  </>;
}

// 办一件要确认或填表的事（嘉许、撤回）
function useAct(reload: () => void) {
  const [act, setAct] = useState<Act | null>(null);
  const node = act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger}
    onSubmit={(v) => act.run(v).then(() => { notify.ok(t('已办：{0}', { 0: act.title })); reload(); })} onClose={() => setAct(null)} />;
  return [setAct, node] as const;
}

const TABS = ['now', 'rep', 'badge', 'coin', 'account', 'salary'];
export function NativeMine({ me, tab, item }: { me: Me; tab?: string; item?: string }) {
  const { data, error, reload } = useMine(me);
  const [run, dialog] = useAct(reload);
  const [lead, setLead] = useState<ReactNode>(null);
  const attr = data?.attrs.find((a) => a.user_id === me.id), g = data ? gainOf(data) : () => 0, sum = [...ARTS, ...VIRTUE_KEYS].reduce((s, [k]) => s + g(k), 0);
  const salary = menuPages(me).some(([to]) => to === '/salary');
  const items = [
    { key: 'now', label: t('本期'), sub: data ? pathOf(data).p?.rank_label : undefined, href: '#/mine/now' },
    { key: 'rep', label: t('声望'), value: sum > 0 ? t('本期 +{0}', { 0: n1(sum) }) : undefined, href: '#/mine/rep' },
    { key: 'badge', label: t('徽章'), value: data ? `${data.medals.filter((x) => x.tier > 0).length} / ${data.medals.length}` : undefined, href: '#/mine/badge' },
    { key: 'coin', label: t('币'), value: data && <>{n1(data.coin[0]?.nominal)}{num(data.coin[0]?.real) > 0 && <> · <span className="text-gold">{n1(data.coin[0]?.real)}</span></>}</>, href: '#/mine/coin' },
    { key: 'path', label: t('成长主线'), href: '#/path' }, { key: 'account', label: t('账号'), href: '#/account' }, ...(salary || tab === 'salary' ? [{ key: 'salary', label: t('工资条'), href: '#/salary' }] : []),
  ];
  return <>
    <DirPage title={t('我的')} home="#/mine" groups={[{ items }]} value={tab ? (TABS.includes(tab) ? tab : 'now') : null} first="now" at={item} primary={lead} status={me.name} deps={[data, lead]}>
      {(k) => (k === 'coin' ? <CoinPane me={me} lead={setLead} /> : k === 'account' ? <AccountPane me={me} /> : k === 'badge' ? <BadgeBook item={item} /> : k === 'salary' ? <div><PaneHead title={t('工资条')} /><FinPayslip /></div>
        : !data ? <Loading error={error} rows={5} /> : k === 'rep' ? <div><PaneHead title={t('声望')} sub={sum > 0 ? t('只增不减 · 本期 +{0}', { 0: n1(sum) }) : t('只增不减')} /><Reputation data={data} me={me} attr={attr} run={run} /></div> : <NowPane data={data} />)}
    </DirPage>
    {dialog}
  </>;
}
