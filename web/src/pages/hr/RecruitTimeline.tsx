import type { Row } from './shared';
import { t } from '../../i18n';
// 一场面试的各步，和每条办理记录的说法（native/people/InterviewWork.tsx 用）
export const STAGES: { label: string; actions: string[]; states: string[] }[] = [
 {label:t('登记'),actions:['create'],states:['new']},
 {label:t('发邀约、本人选时间'),actions:['invite','collect','candidate_form'],states:['collecting']},
 {label:t('第一位面试官选时间'),actions:['first_slots'],states:['direction_pending','judge1']},
 {label:t('第二位面试官选时间'),actions:['second_slots'],states:['judge2']},
 {label:t('确认一面时间'),actions:['confirm'],states:['hr_confirm']},
 {label:t('一面和两位面试官评分'),actions:['score_submit','submit','held'],states:['scheduled','scoring']},
 {label:t('确认进不进二面'),actions:['first_approved_by_hr','approval_first_approved','approval_first_rejected','approval_first_returned'],states:['first_approval']},
 {label:t('安排二面'),actions:['second_schedule'],states:['second']},
 {label:t('确认二面结束'),actions:['second_finish'],states:[]},
 {label:t('写二面结果'),actions:['second_conclusion'],states:[]},
 {label:t('通知结果'),actions:['announce_result'],states:[]},
 {label:t('转入职'),actions:['onboard'],states:['onboarding','completed']}
];
const NAMES: Record<string, string> = {refuse_interview:t('使用拒绝卡'),recuse_interview:t('申请回避'),volunteer_interview:t('主动申请担任面试官'),insufficient_interviewers:t('因面试官不足简历拒绝'),close_interview:t('人事关闭面试流程'),first_approved_by_hr:t('人事确认初面通过'),urge_work:t('催办当前办理人'),create:t('登记申请'),invite:t('登记邀约'),collect:t('人事补录时段'),candidate_form:t('本人选好时间'),direction_dispatch:t('按方向分派面试官'),first_slots:t('第一位面试官提交时段'),second_slots:t('第二位面试官提交时段'),confirm:t('确认初面时间'),submit:t('提交初面评价'),score_submit:t('交了评分'),held:t('登记初面结束'),urge_scores:t('催交评价'),second_schedule:t('安排 / 更新二面时间'),rollback:t('回退招聘流程'),request_replacement:t('申请更换面试官'),replace_interviewer:t('人事更换面试官'),ack_reminder:t('已知悉初面提醒'),second_finish:t('确认二面结束'),second_conclusion:t('确认二面结果'),announce_result:t('宣布结果'),onboard:t('启动独立入职流程'),approval_first_approved:t('同意二面'),approval_first_rejected:t('拒绝二面'),approval_first_returned:t('退回补充')};
export const stageDone = (e: Row): string => `${e.action === 'candidate_form' ? t('本人') : e.actor_name} · ${NAMES[e.action] ?? e.action}`;
