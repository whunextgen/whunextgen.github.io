import type { ResearchUnit } from '../api';
import { day } from '../base';
import { SUB_STATUS } from '../review';
import { KIND } from '../milestones';
import { t } from '../i18n';

// 最近里程碑（0303 起取里程碑表）：本稿最近的一个点——类型、日期，投稿和评审结果再带会议、轮次与那一轮的状态
export const milestone = (u: ResearchUnit) => {
  if (!u.milestone_kind) return '';
  const k = u.milestone_kind === 'reject' && u.milestone_status === 'desk_reject' ? t('被拒（桌拒）') : KIND[u.milestone_kind];
  const where = [u.milestone_venue, u.milestone_cycle ? String(u.milestone_cycle).slice(0, 7) : null].filter(Boolean).join(' ');
  const st = (u.milestone_kind === 'submit' || u.milestone_kind === 'review') && u.milestone_status ? SUB_STATUS[u.milestone_status] ?? u.milestone_status : '';
  return [k, where, st, u.milestone_on ? day(u.milestone_on) : ''].filter(Boolean).join(' · ');
};
