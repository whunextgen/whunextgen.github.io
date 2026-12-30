// 成果：电脑上是分列、可排序的表，一行一个研究单元（12-30 定：一篇论文就是一个研究单元，投稿、录用、发表是它的几个阶段）；点一行进入研究单元页的「投稿和成果」。手机上是列表。
// 地址：/outcome 研究单元；/outcome/arr 各个投稿池和本人的投稿申请（见 ArrPane）；/outcome/milestones 里程碑（旧的 /milestones?kind=… 也到这里）。旧的 /outcome/<研究单元>/<编号> 转到研究单元页的「投稿和成果」（main.tsx 的 movedRoute）。
import { useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { useToolbar } from '@/app/Toolbar';
import { rpc, useViews, type Achievement, type Me, type Milestone, type Project, type Submission } from '../../api';
import { day } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { aldineProjectPath } from '../../aldine-core';
import { unitHref } from '../../unitBasics';
import { KIND, cycleText, kindText } from '../../milestones';
import { SUB_HINT, subFields } from '../../review';
import { Loading, Segmented } from '../kit';
import { ActHost, NavRow, Primary } from '../list';
import { DataTable } from '../table';
import { Blank, Btn } from '../split';
import type { Act } from '../unit/parts';
import { articlesOf, scoreText, unitRowNote, unitRows, type UnitRow } from './articles';
import { ArrCycleView, ArrOne, PoolPage } from './ArrPane';

type Seg = 'paper' | 'mile' | 'arr';
// 三栏共用的分段；第三栏对看全部申请的人是投稿池，对别人是自己的申请
function Segs({ me, seg }: { me: Me; seg: Seg }) {
  const { data } = useViews<{ c: { can_pool: boolean }[] }>({ c: ['arr_cycle'] }), pool = me.role === 'director' || !!data?.c.some((x) => x.can_pool);
  return <Segmented value={seg} onChange={(k) => go(k === 'mile' ? '#/outcome/milestones' : k === 'arr' ? '#/outcome/arr' : '#/outcome', true)} options={[['paper', t('研究单元')], ['mile', t('里程碑')], ['arr', pool ? t('投稿池') : t('投稿申请')]]} label={t('成果的分段')} className="max-md:w-full md:min-w-72" />;
}
type Views = { projects: Project[]; ms: Milestone[]; achs: Achievement[]; subs: Submission[] };

const pane = (unit: string, item?: string) => unitHref(unit, 'outcome', item);
// 打开这个研究单元的 Aldine 项目：单独一个链接，不算点这一行
const Aldine = ({ id, name, children }: { id: string; name: string; children: ReactNode }) => <a href={aldineProjectPath(id)} target="_blank" rel="noreferrer" aria-label={t('打开 Aldine：{name}', { name })}
  className="-my-3 inline-flex min-h-11 min-w-11 shrink-0 items-center gap-1 text-brand hover:underline max-md:my-0 max-md:w-20 max-md:justify-end max-md:pr-3.5 max-md:text-sub">{children}<ExternalLink aria-hidden className="size-3" /></a>;

function All({ me, seg, kind }: { me: Me; seg: Seg; kind: string | null }) {
  const { data, error, reload } = useViews<Views>({ projects: ['project'], ms: ['milestone'], achs: ['achievement'], subs: ['submission'] });
  const [act, setAct] = useState<Act | null>(null);
  const units = new Map((data?.projects ?? []).map((p) => [p.id, p]));
  const mine = [...units.values()].filter((p) => p.layer === 'paper' && p.unit_status === 'active' && (me.role === 'director' || p.member || p.owner_id === me.id)).sort((a, b) => a.code.localeCompare(b.code));
  const { articles, loose } = data ? articlesOf(data.subs, data.achs, data.ms) : { articles: [], loose: [] }, rows = unitRows(articles, loose);
  // 状态行数的是论文篇数，不是行数：一个研究单元有几篇的，各篇都算
  const open = articles.filter((a) => a.open).length, done = articles.filter((a) => a.done).length;
  const add = () => setAct({ title: t('登记投稿'), hint: SUB_HINT, submitLabel: t('登记'), run: (v) => rpc('submission_save', { id: null, ...v }),
    fields: [{ name: 'project_id', label: t('研究单元'), value: mine.length === 1 ? mine[0].id : '', options: mine.map((u): [string, string] => [u.id, `${u.code} ${u.name}`]) }, ...subFields()] });
  useToolbar({ status: data ? t('在审 {0} 篇 · 录用 {1} 篇', { 0: open, 1: done }) : undefined, primary: mine.length > 0 ? <Primary onClick={add}>{t('登记投稿')}</Primary> : undefined }, [!!data, open, done, mine.length]);
  if (!data) return <Loading error={error} />;

  const name = (r: UnitRow) => units.get(r.unit)?.name ?? data.ms.find((m) => m.project_id === r.unit)?.name ?? data.achs.find((a) => a.project_id === r.unit)?.name ?? '—';
  const score = (r: UnitRow) => (r.article ? scoreText(r.article) : '—');
  const aldine = (r: UnitRow) => units.get(r.unit)?.aldine_main;
  const of = (m: Milestone) => articles.find((a) => a.ms.includes(m));
  const ms = kind ? data.ms.filter((m) => m.kind === kind) : data.ms;
  return <div className="mx-auto max-w-[1320px] pt-4 pb-8">
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <Segs me={me} seg={seg} />
      {kind && <Btn href="#/outcome/milestones">{t('只看{0}，看全部', { 0: KIND[kind as Milestone['kind']] ?? kind })}</Btn>}
      <span className="md:ml-auto"><Btn href="#/parallel-report">{t('平行投稿报备')}</Btn></span>
    </div>
    {seg === 'paper' ? rows.length === 0 ? <Blank action={mine.length > 0 ? <Btn onClick={add}>{t('登记投稿')}</Btn> : undefined}>{t('还没有稿件。研究单元登记投稿、录用或发表后列在这里。')}</Blank>
      : <DataTable label={t('研究单元')} rows={rows} id={(r) => r.unit} href={(r) => pane(r.unit)} initial={['date', 'desc']} cols={[
        { key: 'unit', label: t('研究单元'), main: true, cell: (r) => <>{name(r)}{unitRowNote(r, name(r)) && <span className="block text-small text-muted-foreground">{unitRowNote(r, name(r))}</span>}</>, sort: name },
        { key: 'venue', label: t('去向'), cell: (r) => r.venue || '—', sort: (r) => r.venue },
        { key: 'state', label: t('状态'), cell: (r) => <span className="text-foreground">{r.state}</span>, sort: (r) => r.state },
        { key: 'score', label: t('评分'), right: true, wide: true, cell: score, sort: (r) => (r.article?.score ? Number(r.article.score.mean_overall) / Number(r.article.score.scale) : null) },
        { key: 'date', label: t('日期'), right: true, cell: (r) => r.date ?? '—', sort: (r) => r.date },
        { key: 'aldine', label: 'Aldine', cell: (r) => { const id = aldine(r); return id ? <Aldine id={id} name={name(r)}>{t('打开')}</Aldine> : t('未绑定'); } },
      ]} phoneRow={(r) => { const id = aldine(r); return <div className="flex items-center">
        <div className="min-w-0 flex-1"><NavRow title={name(r)} sub={[unitRowNote(r, name(r)), r.venue].filter(Boolean).join(' · ')} value={r.state} href={pane(r.unit)} /></div>
        {id ? <Aldine id={id} name={name(r)}>Aldine</Aldine> : <span className="w-20 shrink-0 pr-3.5 text-right text-sub text-muted-foreground">{t('未绑定')}</span>}</div>; }} />
      : ms.length === 0 ? <Blank action={kind ? <Btn href="#/outcome/milestones">{t('看全部里程碑')}</Btn> : undefined}>{t('还没有里程碑。')}</Blank>
        : <DataTable label={t('里程碑')} rows={ms} id={(m) => m.id} href={(m) => pane(m.project_id, of(m)?.key ?? `m-${m.id}`)} initial={['date', 'desc']} cols={[
          { key: 'kind', label: t('里程碑'), main: true, cell: kindText, sort: (m) => m.kind_ord },
          { key: 'title', label: t('稿件'), wrap: true, cell: (m) => of(m)?.title ?? m.note ?? '—', sort: (m) => of(m)?.title },
          { key: 'unit', label: t('研究单元'), wrap: true, cell: (m) => m.name, sort: (m) => m.name },
          { key: 'venue', label: t('去向'), wide: true, cell: (m) => cycleText(m) || '—', sort: cycleText },
          { key: 'date', label: t('日期'), right: true, cell: (m) => (m.on_date ? day(m.on_date) : t('日期未登')), sort: (m) => (m.on_date ? day(m.on_date) : null) },
        ]} phone={(m) => ({ title: `${kindText(m)} · ${m.name}`, sub: [of(m)?.title, cycleText(m)].filter(Boolean).join(' · ') || undefined, value: m.on_date ? day(m.on_date) : '' })} />}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </div>;
}

export function NativeOutcome({ me, route = '/outcome' }: { me: Me; route?: string }) {
  const [path, query = ''] = route.split('?'), [, , unit = '', item, pool = ''] = path.split('/'), kind = new URLSearchParams(query).get('kind');
  if (unit === 'arr' && item === 'p' && pool) { const name = decodeURIComponent(pool); return <div className="mx-auto max-w-[1320px] pt-4 pb-8"><PoolPage key={name} me={me} name={name} /></div>; }
  if (unit === 'arr') return item && item !== 'p' ? <div className="mx-auto max-w-[1040px] pt-4 pb-8"><ArrOne key={item} me={me} id={item} /></div>
    : <div className="mx-auto max-w-[1040px] pt-4 pb-8"><div className="mb-4"><Segs me={me} seg="arr" /></div><ArrCycleView me={me} /></div>;
  return <All me={me} seg={unit === 'milestones' || kind ? 'mile' : 'paper'} kind={kind} />;
}
