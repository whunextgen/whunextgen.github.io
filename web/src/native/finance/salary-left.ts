// 工资表里还没列入的人（api.salary_left_out，0690）：分组、写成一句话。名单下面、提交前、中心负责人确认前用同一份。
import { t } from '../../i18n';

export interface LeftOut { month: string; person_id: string; person_name: string; grade_label: string | null; base: string | null; why: 'ready' | 'no_grade' | 'grade_off' | 'left'; in_prev: boolean; prev_campus: 'in' | 'out' | null; labor_n: number }
// 先列已定职级、还没列入的（最容易漏），再列要填金额的，最后是已离开的
export const LEFT_WHY: [LeftOut['why'], string][] = [['ready', t('已定职级，还没列入')], ['no_grade', t('没有职级，要填金额和发放原因')], ['grade_off', t('职级已停用，要填金额和发放原因')], ['left', t('上一张在表里，已离开中心')]];

export const leftOf = (rows: LeftOut[], month: string | undefined) => rows.filter((x) => x.month === month)
  .sort((a, b) => Number(b.in_prev) - Number(a.in_prev) || a.person_name.localeCompare(b.person_name, 'zh'));
export const leftGroups = (rows: LeftOut[]) => LEFT_WHY.map(([why, label]) => ({ why, label, rows: rows.filter((x) => x.why === why) })).filter((g) => g.rows.length > 0);
// 每组一句：原因、人数、姓名；上一张工资表里有的标出来
export const leftLines = (rows: LeftOut[]) => leftGroups(rows).map((g) => t('{0}的 {1} 人：{2}', { 0: g.label, 1: g.rows.length,
  2: g.rows.map((x) => x.in_prev && x.why !== 'left' ? t('{0}（上一张有）', { 0: x.person_name }) : x.person_name).join(t('、')) }));
