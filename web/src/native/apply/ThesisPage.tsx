// 毕业论文总览（0660、12-23 铺开）：只读，一人一行，点列名排序，点一行进他的毕业论文研究单元。数据和口径与 thesisOverview.tsx 相同
import { useState } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { list, useViews } from '../../api';
import { day } from '../../ui';
import { t } from '../../i18n';
import { unitHref, UNIT_STATUS } from '../../unitBasics';
import { Loading, SearchPick } from '../kit';
import { DataTable } from '../table';
import { Blank, Btn } from '../split';
import { OnePage } from '../dir';

type Row = Record<string, any>;
const KIND: Record<string, string> = { phd: t('博士'), master: t('硕士') };
const ORDER = ['none', 'applying', 'built', 'bound', 'draft'] as const;
const STATUS: Record<string, string> = { none: t('未建'), applying: t('申请中'), built: t('已建未绑 Aldine'), bound: t('已绑未交阶段稿'), draft: t('已交阶段稿') };

export function NativeThesis() {
  const { data, error } = useViews<{ rows: Row[] }>({ rows: ['thesis_overview'] });
  const [st, setSt] = useState('');
  const n = data?.rows.length ?? 0, done = data?.rows.filter((r) => r.status === 'draft').length ?? 0;
  useToolbar({ status: data ? t('在读 {0} 人 · 已交阶段稿 {1} 人', { 0: n, 1: done }) : undefined }, [!!data, n, done]);
  if (!data) return <Loading error={error} />;
  const rows = data.rows.filter((r) => !st || r.status === st), unit = (r: Row) => (r.unit_id ? [r.unit_name, r.unit_status && r.unit_status !== 'active' ? UNIT_STATUS[r.unit_status as 'applying'] ?? r.unit_status : null].filter(Boolean).join(' · ') : '—');
  return <OnePage wide>
    <div className="mb-3 w-full md:w-60"><SearchPick required label={t('只看')} value={st} onChange={setSt} options={[['', t('全部')], ...ORDER.map((k): [string, string] => [k, `${STATUS[k]} ${data.rows.filter((r) => r.status === k).length}`])]} /></div>
    {rows.length === 0 ? <Blank action={st ? <Btn onClick={() => setSt('')}>{t('看全部')}</Btn> : <Btn href="#/research">{t('看研究目录')}</Btn>}>{st ? t('没有符合条件的人。') : t('还没有在读硕士、博士研究生。')}</Blank>
      : <DataTable label={t('毕业论文总览')} rows={rows} id={(r) => r.user_id} href={(r) => (r.unit_id ? unitHref(r.unit_id) : undefined)} initial={['st', 'asc']} cols={[
        { key: 'name', label: t('姓名'), main: true, cell: (r) => r.name, sort: (r) => r.name }, { key: 'kind', label: t('学校身份'), cell: (r) => KIND[r.kind] ?? r.kind, sort: (r) => r.kind },
        { key: 'topic', label: t('所在课题'), wrap: true, wide: true, cell: (r) => list(r.topics).join(t('、')) || '—', sort: (r) => list(r.topics).join('') },
        { key: 'unit', label: t('毕业论文研究单元'), wrap: true, cell: unit, sort: (r) => r.unit_name },
        { key: 'ald', label: t('Aldine'), cell: (r) => (r.unit_id ? (r.aldine_bound ? t('已绑定') : t('未绑定')) : '—'), sort: (r) => (r.unit_id ? Number(r.aldine_bound) : null) },
        { key: 'last', label: t('最近阶段稿'), right: true, cell: (r) => (r.last_snapshot_at ? day(r.last_snapshot_at) : '—'), sort: (r) => r.last_snapshot_at },
        { key: 'st', label: t('状态'), cell: (r) => <span className="text-foreground">{STATUS[r.status] ?? r.status}</span>, sort: (r) => ORDER.indexOf(r.status) },
      ]} phone={(r) => ({ title: r.name, sub: [KIND[r.kind] ?? r.kind, r.unit_name ?? list(r.topics).join(t('、')), r.last_snapshot_at && day(r.last_snapshot_at)].filter(Boolean).join(' · '), value: STATUS[r.status] ?? r.status })} />}
  </OnePage>;
}
