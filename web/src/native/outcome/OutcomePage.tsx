// 成果（12-23 重做）：里程碑、成果、评审各一段，一行一项，点进研究单元再办。主操作是登记投稿。
import { useState } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { rpc, useViews, type Achievement, type Me, type Milestone, type Project, type ReviewSummary } from '../../api';
import { day } from '../../ui';
import { t } from '../../i18n';
import { unitHref } from '../../unitBasics';
import { kindText } from '../../milestones';
import { SUB_HINT, SUB_STATUS, subFields } from '../../review';
import { ActDialog, Loading } from '../kit';
import { Group, GroupHead, GroupNone } from '../group';
import { ListPage, NavRow, PageSegs, Primary } from '../list';

type Seg = 'mile' | 'done' | 'review';
const month = (d: string | null) => (d ? day(d).slice(0, 7) : null);
const n1 = (v: string | number | null | undefined) => (v == null ? '' : String(Number(v)));

export function NativeOutcome({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ projects: Project[]; ms: Milestone[]; achs: Achievement[]; rv: ReviewSummary[] }>({ projects: ['project'], ms: ['milestone'], achs: ['achievement'], rv: ['review_summary'] });
  const [seg, setSeg] = useState<Seg>('mile');
  const [adding, setAdding] = useState(false);
  const mine = (data?.projects ?? []).filter((p) => p.layer === 'paper' && p.unit_status === 'active' && (me.role === 'director' || p.member || p.owner_id === me.id)).sort((a, b) => a.code.localeCompare(b.code));
  const inReview = (data?.rv ?? []).filter((r) => r.status === 'review').length;
  useToolbar({ status: data ? t('{n} 篇在审', { n: inReview }) : undefined, primary: mine.length > 0 ? <Primary onClick={() => setAdding(true)}>{t('登记投稿')}</Primary> : undefined }, [!!data, inReview, mine.length]);
  if (!data) return <Loading error={error} />;

  const ms = [...data.ms].sort((a, b) => day(b.sort_on).localeCompare(day(a.sort_on)) || b.kind_ord - a.kind_ord);
  // 有日期的按月分组，近的在前；没登日期的单独一组放最后
  const months = [...new Set(ms.map((m) => month(m.on_date)))].sort((a, b) => (a == null ? 1 : b == null ? -1 : b.localeCompare(a)));
  const achs = data.achs.filter((a) => a.status !== 'withdrawn').sort((a, b) => (b.publish_on ?? b.accept_on ?? b.created_at).localeCompare(a.publish_on ?? a.accept_on ?? a.created_at));
  const rv = [...data.rv].sort((a, b) => Number(b.status === 'review') - Number(a.status === 'review') || a.code.localeCompare(b.code));

  return (
    <ListPage>
      <PageSegs value={seg} onChange={setSeg} options={[['mile', t('里程碑')], ['done', t('成果')], ['review', t('评审')]]} label={t('成果的分段')} />
      {seg === 'mile' && (ms.length === 0 ? <Group className="mt-6"><GroupNone>{t('还没有里程碑。')}</GroupNone></Group> : months.map((k) => <div key={k ?? 'none'}>
        <GroupHead>{k ?? t('日期未登')}</GroupHead>
        <Group>{ms.filter((m) => month(m.on_date) === k).map((m) => <NavRow key={m.id} title={m.name} sub={[kindText(m), m.venue, month(m.cycle)].filter(Boolean).join(' · ')} value={m.on_date ? day(m.on_date).slice(5) : ''} href={unitHref(m.project_id, 'outcome')} />)}</Group>
      </div>))}
      {seg === 'done' && <><GroupHead right={t('{n} 篇', { n: achs.length })}>{t('录用和发表')}</GroupHead>
        <Group>{achs.length === 0 ? <GroupNone>{t('还没有成果。研究单元登「录用」或「发表」点后自动生成。')}</GroupNone>
          : achs.map((a) => <NavRow key={a.id} title={a.title} sub={[[a.venue, a.year].filter(Boolean).join(' '), a.author_names ?? a.name].filter(Boolean).join(' · ')} value={a.status === 'published' ? t('已发表') : t('已录用')} href={unitHref(a.project_id, 'outcome')} />)}</Group></>}
      {seg === 'review' && <><GroupHead right={t('均分取最近一轮')}>{t('投稿')}</GroupHead>
        <Group>{rv.length === 0 ? <GroupNone>{t('暂无投稿记录。')}</GroupNone>
          : rv.map((r) => <NavRow key={r.project_id + r.relation + r.venue} title={r.title || r.name} sub={[r.name, r.venue, SUB_STATUS[r.status] ?? r.status, r.threads_open > 0 && t('{n} 条质疑未解决', { n: r.threads_open })].filter(Boolean).join(' · ')}
            value={r.mean == null ? t('未出分') : `${n1(r.mean)} / ${Number(r.scale)}`} href={unitHref(r.project_id, 'outcome')} />)}</Group>
        <GroupHead>{t('报备')}</GroupHead>
        <Group><NavRow title={t('平行投稿报备')} href="#/parallel-report" /></Group></>}
      {adding && <ActDialog title={t('登记投稿')} hint={SUB_HINT} submitLabel={t('登记')} onClose={() => setAdding(false)} onSubmit={(v) => rpc('submission_save', { id: null, ...v }).then(reload)}
        fields={[{ name: 'project_id', label: t('研究单元'), value: mine.length === 1 ? mine[0].id : '', options: mine.map((u): [string, string] => [u.id, `${u.code} ${u.name}`]) }, ...subFields()]} />}
    </ListPage>
  );
}
