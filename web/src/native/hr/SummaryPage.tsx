// 人事汇总（/hr/summary）：名册和在途事项各是一张可排序的表，一个人的时间线是一页（?p=<人员编号>）。数据、筛选和各人看到的范围与 pages/hr/Summary.tsx 相同：没有人事权限的只看到本人，直接打开本人的时间线
import { useState } from 'react';
import { useRoute } from '@/app/Shell';
import { useViews, type Me } from '../../api';
import { can } from '../../ui';
import { go } from '../../bridge';
import { t } from '../../i18n';
import { CAT_LABEL, RANK_OPTIONS, STATUS_LABEL } from '../../pages/hr/Summary';
import { date, time, type Row } from '../../pages/hr/shared';
import { Loading } from '../kit';
import { Group, GroupRow } from '../group';
import { Blank, Btn, SectionHead, Stats } from '../split';
import { DataTable } from '../table';
import { BarBtn, FinTabs, useFinBar } from '../finance/kit';
import { ObjPage, Wide, pick } from './bits';

const HOME = '#/hr/summary', person = (id: string) => `${HOME}?p=${id}`;
const days = (r: Row) => (Number(r.pending_count || 0) > 0 ? Number(r.stalled_days ?? 0) : null);

export function NativeSummary({ me }: { me: Me }) {
  const q = new URLSearchParams(useRoute().split('?')[1] ?? ''), tab = q.get('f') === 'pending' ? 'pending' : 'roster', all = can(me, 'hr.manage') || me.role === 'director';
  return <FinTabs tabs={all ? [['roster', t('名册')], ['pending', t('在途事项')]] : []} value={tab} onChange={(k) => go(k === 'pending' ? `${HOME}?f=pending` : HOME, true)} label={t('人事汇总')}><Body me={me} all={all} tab={tab} id={q.get('p') ?? ''} /></FinTabs>;
}

function Body({ me, all, tab, id }: { me: Me; all: boolean; tab: string; id: string }) {
  const { data, error, reload } = useViews<{ rows: Row[] }>({ rows: ['hr_summary'] });
  const [rank, setRank] = useState(''), [unit, setUnit] = useState(''), [busy, setBusy] = useState(''), [kw, setKw] = useState('');
  const rows = data?.rows ?? [], active = rows.filter((r) => ['active', 'offroll'].includes(r.status)).length;
  useFinBar({ status: data ? (all ? t('在册 {0} 人', { 0: active }) : undefined) : undefined, actions: <BarBtn onClick={reload}>{t('刷新')}</BarBtn> }, [data]);
  if (!data) return <Loading error={error} />;
  const pending: Row[] = rows.flatMap((r) => (r.pending_items ?? []).map((x: Row, i: number): Row => ({ ...x, key: `${r.person_id}:${i}`, person_id: r.person_id, person_name: r.name, rank_label: r.rank_label }))).sort((a, b) => Number(b.stalled_days || 0) - Number(a.stalled_days || 0));
  const one = rows.find((r) => r.person_id === id) ?? (all ? undefined : rows.find((r) => r.user_id === me.id) ?? rows[0]);
  if (one) return <Person r={one} pending={pending.filter((x) => x.person_id === one.person_id)} />;
  if (rows.length === 0) return <Blank action={<Btn href="#/people">{t('去人员档案')}</Btn>}>{t('还没有人员记录。')}</Blank>;
  const units = [...new Set(rows.flatMap((r) => (r.units ?? []).map((u: Row) => String(u.name))))].sort(), k = kw.trim().toLowerCase();
  const shown = rows.filter((r) => (!rank || r.rank === rank) && (!unit || (r.units ?? []).some((u: Row) => u.name === unit)) && (!busy || (Number(r.pending_count || 0) > 0) === (busy === 'open'))
    && (!k || `${r.name ?? ''} ${r.unit_names ?? ''} ${r.mentor_name ?? ''} ${r.current_item ?? ''}`.toLowerCase().includes(k)));
  const top = <Stats items={[{ label: t('在册人员'), value: active }, { label: t('当前汇总人数'), value: rows.length }, { label: t('在途事项'), value: pending.length, href: tab === 'pending' ? undefined : `${HOME}?f=pending` }, { label: t('最长停留天数'), value: Number(pending[0]?.stalled_days || 0) }]} />;
  if (tab === 'pending') return <Wide>{top}<div className="mt-4">{pending.length === 0 ? <Blank action={<Btn href={HOME}>{t('看名册')}</Btn>}>{t('当前没有未办结的人事在途事项。')}</Blank>
    : <DataTable label={t('在途事项')} rows={pending} id={(x) => x.key} initial={['days', 'desc']} cols={[
      { key: 'name', label: t('人员'), main: true, cell: (x) => <a href={person(x.person_id)} className="hover:text-brand">{x.person_name}</a>, sort: (x) => x.person_name }, { key: 'rank', label: t('身份'), wide: true, cell: (x) => x.rank_label, sort: (x) => x.rank_label },
      { key: 'item', label: t('在途事项'), wrap: true, cell: (x) => x.label, sort: (x) => x.label }, { key: 'who', label: t('当前经办人'), cell: (x) => x.assignee_name || '—', sort: (x) => x.assignee_name },
      { key: 'days', label: t('已停留天数'), right: true, cell: (x) => x.stalled_days ?? 0, sort: (x) => Number(x.stalled_days ?? 0) }, { key: 'go', label: '', right: true, cell: (x) => x.route && <Btn href={`#${x.route}`}>{t('前往办理')}</Btn> },
    ]} phoneRow={(x) => <div className="flex min-h-14 items-center gap-3 px-3.5 py-2.5"><span className="min-w-0 flex-1"><a href={person(x.person_id)} className="block text-body">{x.person_name}</a><span className="mt-0.5 block text-small text-muted-foreground">{x.label} · {x.assignee_name || '—'} · {t('{0} 天', { 0: x.stalled_days ?? 0 })}</span></span>{x.route && <Btn href={`#${x.route}`}>{t('前往办理')}</Btn>}</div>} />}</div></Wide>;
  return (
    <Wide>
      {top}
      <div className="my-3 flex flex-wrap gap-2">
        <input type="search" className={`${pick} flex-1 max-md:basis-full`} aria-label={t('搜姓名、课题、PI 或在办事项')} placeholder={t('搜姓名、课题、PI 或在办事项')} value={kw} onChange={(e) => setKw(e.target.value)} />
        <select className={`${pick} max-md:flex-1`} value={rank} onChange={(e) => setRank(e.target.value)} aria-label={t('按身份筛选')}>{RANK_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select className={`${pick} max-w-56 max-md:flex-1`} value={unit} onChange={(e) => setUnit(e.target.value)} aria-label={t('按研究单元或课题筛选')}><option value="">{t('全部课题/研究单元')}</option>{units.map((u) => <option key={u}>{u}</option>)}</select>
        <select className={`${pick} max-md:flex-1`} value={busy} onChange={(e) => setBusy(e.target.value)} aria-label={t('按在办状态筛选')}><option value="">{t('全部在办状态')}</option><option value="open">{t('有在办事项')}</option><option value="none">{t('当前无在办')}</option></select>
      </div>
      {shown.length === 0 ? <Blank action={<Btn onClick={() => { setRank(''); setUnit(''); setBusy(''); setKw(''); }}>{t('清除筛选')}</Btn>}>{t('当前筛选条件下没有人员记录。')}</Blank> : <DataTable label={t('名册')} rows={shown} id={(r) => r.person_id} href={(r) => person(r.person_id)} cols={[
        { key: 'name', label: t('姓名'), main: true, cell: (r) => r.name, sort: (r) => r.name }, { key: 'st', label: t('状态'), wide: true, cell: (r) => STATUS_LABEL[r.status] ?? r.status, sort: (r) => r.status },
        { key: 'rank', label: t('身份'), cell: (r) => r.rank_label ?? r.rank, sort: (r) => r.rank_label ?? r.rank }, { key: 'unit', label: t('所属研究单元 / 课题'), wrap: true, cell: (r) => <span className="line-clamp-2">{r.unit_names || t('未加入')}</span>, sort: (r) => r.unit_names },
        { key: 'pi', label: t('带教 PI'), wide: true, cell: (r) => r.mentor_name || '—', sort: (r) => r.mentor_name }, { key: 'on', label: t('加入'), wide: true, cell: (r) => date(r.joined_on), sort: (r) => r.joined_on },
        { key: 'now', label: t('当前在办事项'), wrap: true, cell: (r) => (r.current_item ? <span className="block min-w-44">{r.current_item}<span className="block text-small text-muted-foreground">{r.current_assignee || '—'}</span></span> : '—'), sort: (r) => r.current_item }, { key: 'days', label: t('已停留'), right: true, cell: (r) => (days(r) == null ? '—' : t('{0} 天', { 0: days(r) })), sort: days },
      ]} phone={(r) => ({ title: r.name, sub: [r.rank_label ?? r.rank, r.current_item].filter(Boolean).join(' · '), value: days(r) == null ? STATUS_LABEL[r.status] ?? r.status : t('{0} 天', { 0: days(r) }) })} />}
    </Wide>
  );
}

function Person({ r, pending }: { r: Row; pending: Row[] }) {
  const events: Row[] = r.timeline ?? [];
  return (
    <ObjPage title={r.name} sub={[r.rank_label ?? r.rank, STATUS_LABEL[r.status] ?? r.status].filter(Boolean).join(' · ')} back={{ label: t('人事汇总'), href: HOME }} acts={[]}
      facts={[[t('所属研究单元 / 课题'), r.unit_names || t('未加入')], [t('带教 PI'), r.mentor_name], [t('加入日期'), r.joined_on ? date(r.joined_on) : null]]}>
      {pending.length > 0 && <><SectionHead note={pending.length}>{t('在途事项')}</SectionHead><Group>{pending.map((x) => <GroupRow key={x.key} className="gap-3 py-2.5"><span className="min-w-0 flex-1">{x.label}<span className="mt-0.5 block text-small text-muted-foreground">{x.assignee_name || '—'} · {t('已停留 {0} 天', { 0: x.stalled_days ?? 0 })}</span></span>{x.route && <Btn href={`#${x.route}`}>{t('前往办理')}</Btn>}</GroupRow>)}</Group></>}
      <SectionHead>{t('时间线')}</SectionHead>
      {events.length === 0 ? <Blank>{t('该成员暂无已记录的人事时间线事件。')}</Blank> : <Group>{events.map((e, i) => <GroupRow key={i} className="items-start gap-3 py-3"><span className="min-w-0 flex-1"><b className="font-medium">{e.title}</b>{e.detail && <span className="mt-0.5 block text-sub whitespace-pre-wrap text-muted-foreground">{e.detail}</span>}<span className="mt-0.5 block text-small text-muted-foreground">{CAT_LABEL[e.category] ?? e.category} · {t('经办 / 认定：')}{e.actor || t('系统')}</span></span><span className="shrink-0 text-small text-muted-foreground tabular-nums">{time(e.at)}</span></GroupRow>)}</Group>}
    </ObjPage>
  );
}
