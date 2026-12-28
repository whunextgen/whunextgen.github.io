// 成果（12-23 第二次审）：电脑上是分列、可排序的表，一篇稿件一行；点一行进入那一篇，和研究单元页「投稿和成果」里的是同一页。手机上是列表。
// 地址：/outcome 稿件；/outcome/arr 投稿池或本人的 ARR 申请（见 ArrPane）；/outcome/milestones 里程碑（旧的 /milestones?kind=… 也到这里）；/outcome/<研究单元>/<编号> 一篇稿件和它下面的各层。
import { useEffect, useState } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { rpc, useViews, type Achievement, type Me, type Milestone, type Project, type Submission } from '../../api';
import { day } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { onPost } from '../../lens';
import { unitHref } from '../../unitBasics';
import { KIND, cycleText, kindText, type Snap } from '../../milestones';
import { SUB_HINT, subFields } from '../../review';
import { Empty, Loading, Segmented } from '../kit';
import { ActHost, Primary } from '../list';
import { DataTable } from '../table';
import { Blank, Btn, PageScope, type PageInfo } from '../split';
import { OutcomePane } from '../unit/OutcomePane';
import type { Act } from '../unit/parts';
import { articlesOf, scoreText, type Article } from './articles';
import { ArrCycleView, ArrOne } from './ArrPane';

type Seg = 'paper' | 'mile' | 'arr';
// 三栏共用的分段；第三栏对看全部申请的人是投稿池，对别人是自己的申请
function Segs({ me, seg }: { me: Me; seg: Seg }) {
  const { data } = useViews<{ c: { can_pool: boolean }[] }>({ c: ['arr_cycle'] }), pool = me.role === 'director' || !!data?.c.some((x) => x.can_pool);
  return <Segmented value={seg} onChange={(k) => go(k === 'mile' ? '#/outcome/milestones' : k === 'arr' ? '#/outcome/arr' : '#/outcome', true)} options={[['paper', t('稿件')], ['mile', t('里程碑')], ['arr', pool ? t('投稿池') : t('ARR 申请')]]} label={t('成果的分段')} className="max-md:w-full md:min-w-72" />;
}
type Views = { projects: Project[]; ms: Milestone[]; achs: Achievement[]; subs: Submission[] };

// 一篇稿件：内容与研究单元页共用，返回回到总表
function OneArticle({ me, unitId, item }: { me: Me; unitId: string; item?: string }) {
  const { data, error } = useViews<{ units: Project[]; snaps: Snap[] }>({ units: ['project', { id: unitId }], snaps: ['snapshot', { project_id: unitId }] }, unitId);
  const [act, setAct] = useState<Act | null>(null);
  const [page, setPage] = useState<PageInfo | null>(null);
  const mobile = useIsMobile(), r = data?.units[0], root = { label: t('成果'), href: '#/outcome' }, back = mobile ? page?.back ?? root : undefined;
  useEffect(() => { window.scrollTo(0, 0); }, [item]);
  useToolbar({ status: r ? <a className="hover:underline" href={unitHref(r.id)}>{r.name}</a> : undefined, title: mobile ? page?.title : undefined, back }, [r?.name, mobile, page?.title, back?.href]);
  if (!data) return <Loading error={error} />;
  if (!r) return <Empty>{t('研究单元不存在或无权查看。')}</Empty>;
  return <PageScope value={setPage}><div className="mx-auto max-w-[1040px] pt-4 pb-8">
    <OutcomePane me={me} unit={r} snaps={data.snaps} arr={r.unit_status === 'active' && (r.owner_id === me.id || r.mine || onPost(me))} base={`#/outcome/${r.id}`} item={item} setAct={setAct} listBack={root} />
    <ActHost act={act} onClose={() => setAct(null)} onDone={() => {}} />
  </div></PageScope>;
}

function All({ me, seg, kind }: { me: Me; seg: Seg; kind: string | null }) {
  const { data, error, reload } = useViews<Views>({ projects: ['project'], ms: ['milestone'], achs: ['achievement'], subs: ['submission'] });
  const [act, setAct] = useState<Act | null>(null);
  const units = new Map((data?.projects ?? []).map((p) => [p.id, p]));
  const mine = [...units.values()].filter((p) => p.layer === 'paper' && p.unit_status === 'active' && (me.role === 'director' || p.member || p.owner_id === me.id)).sort((a, b) => a.code.localeCompare(b.code));
  const articles: Article[] = data ? articlesOf(data.subs, data.achs, data.ms).articles : [];
  const open = articles.filter((a) => a.open).length, done = articles.filter((a) => a.done).length;
  const add = () => setAct({ title: t('登记投稿'), hint: SUB_HINT, submitLabel: t('登记'), run: (v) => rpc('submission_save', { id: null, ...v }),
    fields: [{ name: 'project_id', label: t('研究单元'), value: mine.length === 1 ? mine[0].id : '', options: mine.map((u): [string, string] => [u.id, `${u.code} ${u.name}`]) }, ...subFields()] });
  useToolbar({ status: data ? t('在审 {0} 篇 · 录用 {1} 篇', { 0: open, 1: done }) : undefined, primary: mine.length > 0 ? <Primary onClick={add}>{t('登记投稿')}</Primary> : undefined }, [!!data, open, done, mine.length]);
  if (!data) return <Loading error={error} />;

  const name = (a: Article) => units.get(a.unit)?.name ?? a.ms[0]?.name ?? a.achs[0]?.name ?? '—';
  const of = (m: Milestone) => articles.find((a) => a.ms.includes(m));
  const ms = kind ? data.ms.filter((m) => m.kind === kind) : data.ms;
  return <div className="mx-auto max-w-[1320px] pt-4 pb-8">
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <Segs me={me} seg={seg} />
      {kind && <Btn href="#/outcome/milestones">{t('只看{0}，看全部', { 0: KIND[kind as Milestone['kind']] ?? kind })}</Btn>}
      <span className="md:ml-auto"><Btn href="#/parallel-report">{t('平行投稿报备')}</Btn></span>
    </div>
    {seg === 'paper' ? articles.length === 0 ? <Blank action={mine.length > 0 ? <Btn onClick={add}>{t('登记投稿')}</Btn> : undefined}>{t('还没有稿件。研究单元登记投稿、录用或发表后列在这里。')}</Blank>
      : <DataTable label={t('稿件')} rows={articles} id={(a) => a.key} href={(a) => `#/outcome/${a.unit}/${a.key}`} initial={['date', 'desc']} cols={[
        { key: 'title', label: t('稿件'), main: true, cell: (a) => <>{a.title}{a.rel === 'prior' && <span className="ml-1.5 text-small text-muted-foreground">{t('前作')}</span>}</>, sort: (a) => a.title },
        { key: 'unit', label: t('研究单元'), wrap: true, cell: name, sort: name },
        { key: 'venue', label: t('去向'), cell: (a) => <span className="whitespace-nowrap">{a.venue || '—'}</span>, sort: (a) => a.venue },
        { key: 'state', label: t('状态'), cell: (a) => <span className="whitespace-nowrap text-foreground">{a.state}</span>, sort: (a) => a.state },
        { key: 'score', label: t('评分'), right: true, wide: true, cell: scoreText, sort: (a) => (a.score ? Number(a.score.mean_overall) / Number(a.score.scale) : null) },
        { key: 'date', label: t('日期'), right: true, cell: (a) => a.date ?? '—', sort: (a) => a.date },
      ]} phone={(a) => ({ title: a.title, sub: [a.rel === 'prior' && t('前作'), a.venue, name(a)].filter(Boolean).join(' · '), value: a.state })} />
      : ms.length === 0 ? <Blank action={kind ? <Btn href="#/outcome/milestones">{t('看全部里程碑')}</Btn> : undefined}>{t('还没有里程碑。')}</Blank>
        : <DataTable label={t('里程碑')} rows={ms} id={(m) => m.id} href={(m) => `#/outcome/${m.project_id}/${of(m)?.key ?? `m-${m.id}`}`} initial={['date', 'desc']} cols={[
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
  const [path, query = ''] = route.split('?'), [, , unit = '', item] = path.split('/'), kind = new URLSearchParams(query).get('kind');
  if (unit === 'arr') return item ? <div className="mx-auto max-w-[1040px] pt-4 pb-8"><ArrOne key={item} me={me} id={item} /></div>
    : <div className="mx-auto max-w-[1320px] pt-4 pb-8"><div className="mb-4"><Segs me={me} seg="arr" /></div><ArrCycleView me={me} /></div>;
  if (/^[0-9a-f-]{36}$/.test(unit)) return <OneArticle key={unit} me={me} unitId={unit} item={item} />;
  return <All me={me} seg={unit === 'milestones' || kind ? 'mile' : 'paper'} kind={kind} />;
}
