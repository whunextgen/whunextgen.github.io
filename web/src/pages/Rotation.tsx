import { t } from '../i18n';

// 助理轮转（0323）：「中心 › 任务 › 轮转」。指派给助理的 GitHub 议题自指派起 48 小时内完成，PR 等待审查时计时暂停。
// 中心负责人和有人员维护权限（people.manage）的人看全部助理、确认 GitHub 账号；其他人只看到自己。时间一律按北京时间
// 0651：助理岗名单（中心负责人维护）；名单上、账号已确认的人进反馈议题轮转。积压议题时限放宽；中心负责人可把开着的议题改派给轮转池里的人
type Row = Record<string, any>;

// 一个议题的剩余时间或逾期天数
export function itemLeft(r: Row) {
  if (r.status === 'paused') return t('等待审查，计时暂停');
  if (r.status === 'overdue') return t('已逾期 {n} 天', { n: Math.ceil(Number(r.overdue_days)) });
  if (r.status === 'open') return t('剩 {n} 小时', { n: Math.max(1, Math.ceil(Number(r.hours_left))) });
  return r.status === 'ontime' ? t('按期完成') : t('逾期完成');
}
