// 后台的两张表（研究目录、投稿池）里直接看稿：每个研究单元最近交的一份阶段稿，点了就地打开，关掉还在原来的地方
// 稿子另取，不等它就先列表；看得到哪些由数据库判断（api.snapshot）
import { useMemo } from 'react';
import { useViews } from '../../api';
import { day } from '../../base';
import { t } from '../../i18n';
import type { Snapshot } from '../../iterate';
import { SnapshotOpen } from '../../pdfview';

export type Latest = ReadonlyMap<string, Snapshot>;
export const latestOf = (rows: Snapshot[]): Latest => {
  const m = new Map<string, Snapshot>();
  for (const s of rows) { const x = m.get(s.project_id); if (!s.person_id && (!x || s.submitted_at > x.submitted_at)) m.set(s.project_id, s); }
  return m;
};
export function useLatest(): Latest | undefined {
  const { data } = useViews<{ s: Snapshot[] }>({ s: ['snapshot'] });
  return useMemo(() => data && latestOf(data.s), [data]);
}
export const DraftOpen = ({ s }: { s: Snapshot }) => <SnapshotOpen snap={s} className="whitespace-nowrap underline underline-offset-2 hover:text-brand" label={t('看稿 {0}', { 0: day(s.submitted_at).slice(5) })} />;
