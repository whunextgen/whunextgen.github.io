import { day } from '../ui';
import { t } from '../i18n';

// 首页任务面板第二轮（0620）：原「我的 › 卡片」只在那一页的几块搬到首页——
//   一、「任务 · 今日」：当日三项日常（修订、推进、审阅）和开着征稿的报告申请；
//   二、本回合日历：首页身份一栏下面一条横向的十四天时间线（窄屏在自身里横向滑动，页面不横向溢出）；
//   三、代币：点三种币或「结算 · 代币」从底部弹出，名义币和实际币、份额与投入、铸造率、做任务换币的规则。
// 研究单元任务（0620 api.unit_task）的状态也在这里画。时间一律按北京时间。

export interface TodayMine { day: string; period_start: string; day_no: number; rev_done: boolean; rev_yesterday: number; rev_streak: number;
  pick_query: string | null; pick_query_body: string | null; pick_query_axis: string | null; pick_query_project: string | null; pick_query_project_name: string | null; push_done: boolean;
  pick_snapshot: string | null; pick_snapshot_seq: number | null; pick_snapshot_link: string | null; pick_snapshot_project_name: string | null; review_done: boolean }
export interface CalMark { held_on: string; kind: string; label: string; starts_at: string | null }
export interface UnitTask { project_id: string; is_owner: boolean; code: 'aldine' | 'target' | 'ontime'; label: string; done: boolean; missed: boolean; due: string | null;
  coins: string; link: string; sort: number; target_venue: string | null; target_due: string | null }

// ---------- 四、研究单元任务：卡片上一行一项 ----------
export const UNIT_TASK_LABEL: Record<UnitTask['code'], string> = { aldine: t('绑定 Aldine 项目'), target: t('设定投稿目标'), ontime: t('按期投稿') };
export const UNIT_TASK_HINT: Record<UnitTask['code'], string> = {
  aldine: t('绑定后阶段稿、录用稿从这个项目交'), target: t('目标会议和投稿截止日'),
  ontime: t('截止日之前登记投稿'),
};
