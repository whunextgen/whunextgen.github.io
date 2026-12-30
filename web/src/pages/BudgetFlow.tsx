import { type BudgetModule, type BudgetPlan, type BudgetTier, type BudgetYear, type TierPick } from '../api';
import { num } from '../base';
import { t } from '../i18n';

// 年度预算走到哪一步：测算总预算 → 直接确定金额的课题 → 编档次 → 批准方案 → 立项与延续申请 → 评定 → 下达执行 → 年度决算
export function flowState(y: BudgetYear, plan: BudgetPlan | undefined, modules: BudgetModule[], tiers: BudgetTier[], picks: TierPick[]) {
  const published = !!plan?.published, total = num(plan?.total ?? 0);
  const undecided = picks.filter((k) => !k.decided_tier_id && !k.rejected).length;
  const at = y.stage === 'closed' ? 9 : y.stage === 'issued' ? 8 : y.stage !== 'declare' ? 7
    : published ? (picks.length > 0 ? 6 : 5) : tiers.length > 0 ? 4 : modules.length > 0 ? 3 : total > 0 ? 2 : 1;
  const text = y.stage === 'closed' ? t('已决算') : y.stage === 'issued' ? t('已下达，执行中') : y.stage !== 'declare' ? t('评定完成，待下达到经费卡')
    : !published ? t('预算方案编制中') : picks.length === 0 ? t('方案已批准，课题申请中') : undecided > 0 ? t('课题申请与评定中') : t('评定结果已录入，待确认评定完成');
  return { published, total, undecided, at, text };
}
