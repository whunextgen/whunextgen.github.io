// 「我的」› 徽章（docs/zhengze-badge-system.md 定稿）：分三栏，地址 /mine/badge、/mine/badge/event、/mine/badge/unit；点一枚称号进它自己的一页 /mine/badge/<章>。
//   称号：个人九枚分阶章（api.badge_mine），未得的是灰章加往下一阶的进度环；点一枚看计什么、各阶门槛、取得日，已得的可以「佩戴」（姓名旁显示，空即默认最近取得的）。
//         下面接本学期挑战（api.challenge_mine，原有的五项，进度条）。
//   场次：本人到场的周日讲座（圆章）、主题研讨会（简牍），一场一枚，主讲、报告的是朱底版（api.event_badge_mine）。没到场的场次不显示。
//   随单元：本人是负责人或名单内合作者的研究单元取得的章（api.unit_badge_mine），按单元分组。
// 徽章是记录，不发币、不进声望。可见范围：这些视图只给本人；别人只看得到佩戴的称号（api.person_title）。
import { useState } from 'react';
import { cn } from 'cn';
import { rpc, useViews } from '../../api';
import { day } from '../../ui';
import { unitHref } from '../../unitBasics';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { Loading, Segmented, notify } from '../kit';
import { Blank, Btn, Facts, PaneHead, SectionHead } from '../split';
import { DataTable } from '../table';
import { LectureBadge, Medal, SeminarSlip, UnitBi, medalProgress, tierName, titleLabel, unitBiProps, type BadgeMine, type EventBadge, type UnitBadge } from '../badges';

interface Challenge { code: string; seq: number; title: string; detail: string | null; need: number; reward: string; progress: number; semester: string }
type Tab = 'title' | 'event' | 'unit';
const semesterName = (s: string | undefined) => !s ? t('学期挑战') : Number(s.slice(5, 7)) >= 8 ? t('{0} 秋学期挑战', { 0: s.slice(0, 4) }) : t('{0} 春学期挑战', { 0: s.slice(0, 4) });
const md = (d: string) => day(d).slice(5);

const Cell = ({ children, title, sub, href }: { children: React.ReactNode; title: string; sub?: string; href?: string }) => {
  const body = <>{children}<b className="mt-1 block max-w-full truncate text-small font-semibold">{title}</b>{sub && <small className="block max-w-full truncate text-[11px] text-muted-foreground tabular-nums">{sub}</small>}</>;
  return href ? <a href={href} className="flex min-w-0 flex-col items-center rounded-xl px-1 py-2 text-center hover:bg-[var(--zz-fill)]">{body}</a>
    : <div className="flex min-w-0 flex-col items-center px-1 py-2 text-center">{body}</div>;
};
const Grid = ({ children, cols = 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-5' }: { children: React.ReactNode; cols?: string }) => <div className={cn('grid gap-1 px-2 py-2', cols)}>{children}</div>;
const Box = ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={cn('overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]', className)}>{children}</div>;
export function BadgeBook({ item, size = 72 }: { item?: string; size?: number }) {
  const { data, error, reload } = useViews<{ medals: BadgeMine[]; events: EventBadge[]; units: UnitBadge[]; ch: Challenge[] }>({
    medals: ['badge_mine'], events: ['event_badge_mine'], units: ['unit_badge_mine'], ch: ['challenge_mine'] }, 'badges');
  const tab: Tab = item === 'event' || item === 'unit' ? item : 'title';
  const [busy, setBusy] = useState(false);
  if (!data) return <Loading error={error} rows={3} />;
  const medals = [...data.medals].sort((a, b) => a.seq - b.seq);
  const got = medals.filter((m) => m.tier > 0);
  const worn = medals.find((m) => m.worn) ?? [...got].sort((a, b) => String(b.earned_on).localeCompare(String(a.earned_on)) || b.seq - a.seq)[0];
  const events = [...data.events].sort((a, b) => b.held_on.localeCompare(a.held_on));
  const lectures = events.filter((e) => e.kind === 'lecture'), seminars = events.filter((e) => e.kind === 'seminar');
  const byUnit = new Map<string, UnitBadge[]>();
  for (const u of [...data.units].sort((a, b) => a.seq - b.seq)) byUnit.set(u.project_id, [...(byUnit.get(u.project_id) ?? []), u]);
  const ch = [...data.ch].sort((a, b) => a.seq - b.seq);

  const wear = async (code: string | null) => {
    setBusy(true);
    try { await rpc('set_worn_badge', { code }); notify.ok(code ? t('已佩戴「{0}」', { 0: medals.find((m) => m.code === code)?.name ?? '' }) : t('已改回默认（最近取得的）')); reload(); } catch (e) { notify.err(e); }
    setBusy(false);
  };

  const name = (m: BadgeMine) => (m.tier > 0 ? titleLabel(m.name, m.tier) : m.name);
  if (item && tab === 'title') {
    const sel = medals.find((m) => m.code === item);
    if (!sel) return <Blank action={<Btn href="#/mine/badge">{t('看全部徽章')}</Btn>}>{t('没有这枚徽章。')}</Blank>;
    const need = [sel.t1, sel.t2, sel.t3, sel.t4].map((v, i) => ({ i, v }));
    return <div>
      <PaneHead title={name(sel)} sub={sel.worn ? t('正在佩戴，显示在姓名旁') : sel.tier > 0 ? t('取得后不收回') : t('还没有取得')} back={{ label: t('徽章'), href: '#/mine/badge' }}
        actions={sel.tier > 0 && (sel.worn ? <Btn disabled={busy} onClick={() => { wear(null); }}>{t('不再佩戴')}</Btn> : <Btn disabled={busy} onClick={() => { wear(sel.code); }}>{t('佩戴')}</Btn>)} />
      <div className="mb-4 flex justify-center rounded-xl bg-card py-6 ring-1 ring-[var(--zz-sep)]"><Medal code={sel.code} tier={sel.tier} progress={medalProgress(sel)} size={148} label={sel.name} /></div>
      <Facts rows={[[t('计什么'), sel.rule], [t('已有'), sel.n], [t('下一阶'), sel.next_need != null ? t('到 {0}', { 0: sel.next_need }) : t('已到最高一阶')], [t('取得'), sel.earned_on && `${day(sel.earned_on)} · ${tierName(sel.tier)}`]]} />
      <SectionHead>{t('各阶')}</SectionHead>
      <DataTable label={t('各阶')} rows={need} id={(x) => String(x.i)} cols={[{ key: 'n', label: t('阶'), main: true, cell: (x) => tierName(x.i + 1), sort: (x) => x.i }, { key: 'v', label: t('门槛'), right: true, cell: (x) => x.v, sort: (x) => Number(x.v) }, { key: 's', label: t('情况'), right: true, cell: (x) => (sel.tier > x.i ? <span className="text-brand">{t('已取得')}</span> : '—') }]}
        phone={(x) => ({ title: tierName(x.i + 1), sub: t('门槛 {0}', { 0: x.v }), value: sel.tier > x.i ? <span className="text-brand">{t('已取得')}</span> : '' })} />
    </div>;
  }

  return <div>
    <PaneHead title={t('徽章')} />
    <Segmented<Tab> label={t('徽章')} value={tab} onChange={(v) => go(v === 'title' ? '#/mine/badge' : `#/mine/badge/${v}`)} className="max-w-sm"
      options={[['title', t('称号')], ['event', t('场次')], ['unit', t('随单元')]]} />
    {tab === 'title' && <>
      <SectionHead note={worn ? t('姓名旁显示：{0}', { 0: titleLabel(worn.name, worn.tier) }) : t('{0} / {1}', { 0: got.length, 1: medals.length })}>{t('称号 · 取得后不收回')}</SectionHead>
      <Box><Grid>{medals.map((m) => <Cell key={m.code} title={name(m)} href={`#/mine/badge/${m.code}`}
        sub={m.next_need != null ? `${m.n} / ${m.next_need}` : t('最高一阶')}>
        <Medal code={m.code} tier={m.tier} progress={medalProgress(m)} size={size} label={m.name} />
      </Cell>)}</Grid></Box>
      <SectionHead>{semesterName(ch[0]?.semester)}</SectionHead>
      <Box>{ch.length ? ch.map((c) => { const done = c.progress >= c.need; return <div key={c.code} className="border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0">
        <div className="flex items-baseline gap-2"><span className="min-w-0 flex-1">{c.title}</span>
          <span className="shrink-0 text-sub text-muted-foreground tabular-nums">{done ? t('得 {0}', { 0: c.reward.replace(/^称号 · /, '') }) : `${c.progress} / ${c.need}`}</span></div>
        {!done && <small className="text-small text-muted-foreground">{t('奖励：{0}', { 0: c.reward })}</small>}
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--zz-fill-2)]"><i className="block h-full rounded-full bg-brand" style={{ width: `${Math.round((Math.min(c.progress, c.need) / Math.max(1, c.need)) * 100)}%` }} /></div>
      </div>; }) : <p className="px-3.5 py-3 text-sub text-muted-foreground">{t('本学期还没有挑战。')}</p>}</Box>
    </>}
    {tab === 'event' && <>
      <SectionHead note={t('{0} 场', { 0: lectures.length })}>{t('周日讲座')}</SectionHead>
      <Box>{lectures.length ? <Grid>{lectures.map((e) => <Cell key={e.session_id} title={t('第 {0} 讲', { 0: e.no })} sub={e.speaker ? t('{0} · 主讲', { 0: md(e.held_on) }) : md(e.held_on)}>
        <LectureBadge no={e.no} date={e.held_on} glyph={e.glyph} theme={e.theme} speaker={e.speaker} size={size} /></Cell>)}</Grid>
        : <p className="px-3.5 py-3 text-sub text-muted-foreground">{t('到场一场讲座，就有这一场的章。')}</p>}</Box>
      <SectionHead note={t('{0} 次', { 0: seminars.length })}>{t('主题研讨会')}</SectionHead>
      <Box>{seminars.length ? <Grid>{seminars.map((e) => <Cell key={e.session_id} title={e.seminar_name ?? ''} sub={e.speaker ? t('第 {0} 次 · 报告', { 0: e.no }) : t('第 {0} 次 · {1}', { 0: e.no, 1: md(e.held_on) })}>
        <SeminarSlip no={e.no} date={e.held_on} glyph={e.glyph} speaker={e.speaker} size={size} /></Cell>)}</Grid>
        : <p className="px-3.5 py-3 text-sub text-muted-foreground">{t('到场一次研讨会，就有这一次的章。')}</p>}</Box>
      <p className="mt-1.5 px-1 text-small text-muted-foreground">{t('「议事」按以前联席会议的到场次数计，联席会议已取消，不再增加。')}</p>
    </>}
    {tab === 'unit' && <>
      {byUnit.size ? [...byUnit.entries()].map(([id, rows]) => <div key={id}>
        <SectionHead note={rows[0].owner ? t('负责人') : t('合作者')}><a className="hover:underline" href={unitHref(id)}>{t('随「{0}」', { 0: rows[0].project_name })}</a></SectionHead>
        <Box><Grid>{rows.map((b) => <Cell key={b.code} title={b.tier > 0 && ['push', 'submit', 'accept'].includes(b.code) ? `${b.name} · ${tierName(b.tier)}` : b.name} sub={b.earned_on ? md(b.earned_on) : undefined}>
          <UnitBi {...unitBiProps(b)} size={size} label={b.name} /></Cell>)}</Grid></Box>
      </div>) : <Box className="mt-3"><p className="px-3.5 py-3 text-sub text-muted-foreground">{t('本人负责或在名单里的研究单元取得的章收在这里。')}</p></Box>}
    </>}
  </div>;
}
