import { day } from './base';
import { t } from './i18n';

// 研究单元本期的情况（0621、0783）：Aldine 提交次数、最近一次提交、最近一次研讨会汇报。只写事实，不评判。
// 首页、研究目录、课题页和研究单元页共用
export interface UnitProgress { project_id: string; period_start: string; bound: boolean; commits: number; authors: string[]; unclaimed: string[];
  last_commit_at: string | null; last_talk_on: string | null }

export const unitCommits = (p: UnitProgress) => p.bound ? t('本期 Aldine 提交 {n} 次', { n: p.commits }) : t('未绑定 Aldine');
export const unitLast = (p: UnitProgress) => [p.last_commit_at && t('最近提交 {0}', { 0: day(p.last_commit_at).slice(5) }), p.last_talk_on && t('最近汇报 {0}', { 0: day(p.last_talk_on).slice(5) })].filter(Boolean).join(' · ');
export const unitFacts = (p: UnitProgress) => [unitCommits(p), unitLast(p)].filter(Boolean).join(' · ');
