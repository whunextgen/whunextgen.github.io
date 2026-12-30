import { type Task, type TaskStatus } from '../api';
import { day } from '../base';
import { t } from '../i18n';

// 期限离今天多远：过期、七天内、其他
export const taskDue = (tv: Task, now: string): [string, string] => {
  if (!tv.due_date) return [t('不限期'), ''];
  const left = Math.round((Date.parse(day(tv.due_date)) - Date.parse(now)) / 864e5);
  return left < 0 ? [t('逾期 {0} 天', { 0: -left }), 'bad'] : left === 0 ? [t('今日到期'), 'warn'] : left <= 7 ? [t('剩余 {left} 天', { left }), 'warn'] : [t('{0} 前', { 0: day(tv.due_date) }), ''];
};
// 任务的状态（0402）：待领取、办理中、待验收、退回还在办；已办结、已撤销是办完了
export const TASK_LIVE: TaskStatus[] = ['unclaimed', 'open', 'review', 'returned'];
