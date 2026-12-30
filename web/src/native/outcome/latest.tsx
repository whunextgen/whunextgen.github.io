// 后台的两张表（研究目录、投稿池）里写明每个研究单元最近一份阶段稿是哪天交的，点了进那个研究单元的「稿子」
// 稿子另取，不等它就先列表；看得到哪些由数据库判断（api.snapshot）
import { useMemo } from 'react';
import { useViews } from '../../api';
import { day } from '../../base';
import { t } from '../../i18n';
import type { Snapshot } from '../../iterate';
import { unitHref } from '../../unitBasics';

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
export const DraftLink = ({ s }: { s: Snapshot }) => <a className="whitespace-nowrap underline underline-offset-2 hover:text-brand" href={unitHref(s.project_id, 'history')}>{t('稿子 {0}', { 0: day(s.submitted_at).slice(5) })}</a>;
