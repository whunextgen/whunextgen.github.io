import { type BudgetModule, type BudgetPlan, type BudgetSource, type BudgetTier, type BudgetYear, type TierPick } from '../api';
import { day, num } from '../ui';
import { Stages } from '../tree';
import { t } from '../i18n';

const wan = (x: number) => t('{0} 万', { 0: (x / 1e4).toFixed(Math.abs(x) >= 1e6 || x % 1e4 === 0 ? 0 : 1) });

// 年度预算的流程：测算总预算 › 直接确定金额的课题 › 编档次 › 批准方案 › 立项与延续申请 › 评定 › 下达执行 › 年度决算。
// 「总预算与档次」和「预算编制」两页共用。金额只给财务岗和中心负责人看（staff）。
export function flowState(y: BudgetYear, plan: BudgetPlan | undefined, modules: BudgetModule[], tiers: BudgetTier[], picks: TierPick[]) {
  const published = !!plan?.published, total = num(plan?.total ?? 0);
  const undecided = picks.filter((k) => !k.decided_tier_id && !k.rejected).length;
  const at = y.stage === 'closed' ? 9 : y.stage === 'issued' ? 8 : y.stage !== 'declare' ? 7
    : published ? (picks.length > 0 ? 6 : 5) : tiers.length > 0 ? 4 : modules.length > 0 ? 3 : total > 0 ? 2 : 1;
  const text = y.stage === 'closed' ? t('已决算') : y.stage === 'issued' ? t('已下达，执行中') : y.stage !== 'declare' ? t('评定完成，待下达到经费卡')
    : !published ? t('预算方案编制中') : picks.length === 0 ? t('方案已批准，课题申请中') : undecided > 0 ? t('课题申请与评定中') : t('评定结果已录入，待确认评定完成');
  return { published, total, undecided, at, text };
}

export function BudgetFlow({ y, staff, plan, sources, modules, tiers, picks }: { y: BudgetYear; staff: boolean; plan: BudgetPlan | undefined; sources: BudgetSource[]; modules: BudgetModule[]; tiers: BudgetTier[]; picks: TierPick[] }) {
  const { published, total, undecided, at } = flowState(y, plan, modules, tiers, picks);
  const modSum = modules.reduce((tv, m) => tv + num(m.amount), 0);
  return (
    <Stages path={t('测算总预算 › 直接确定金额的课题 › 编档次 › 批准方案 › 立项与延续申请 › 评定 › 下达执行 › 年度决算')} at={at} items={[
      { nm: t('测算总预算'), ds: t('财务岗按各项目可用经费测算'), v: staff ? wan(total) : '—', f: staff ? t('{length} 个项目计入', { length: sources.length }) : '' },
      { nm: t('直接确定金额'), ds: t('中心公共开支等课题，不参加评定'), v: staff ? wan(modSum) : '—', f: staff ? t('{length} 个课题', { length: modules.length }) : '' },
      { nm: t('编档次'), ds: t('每档金额、名额、限制'), v: t('{length} 档', { length: tiers.length }), f: tiers.length ? t('名额 {0} 个', { 0: tiers.reduce((tv, x) => tv + x.slots, 0) }) : '' },
      { nm: t('批准方案'), ds: t('中心负责人批准后公布'), v: published ? t('已批准') : t('未批准'), f: plan?.plan_at ? day(plan.plan_at) : '' },
      { nm: t('立项与延续'), ds: t('课题选档并提交明细'), v: t('{length} 个课题', { length: picks.length }), f: published ? t('申报截止 {0}', { 0: day(y.due_date) }) : t('方案批准后开始') },
      { nm: t('评定'), ds: t('联席会议决定，助理录入'), v: picks.length ? `${picks.length - undecided} / ${picks.length}` : '—', f: undecided > 0 ? t('{undecided} 个待评定', { undecided }) : '' },
      { nm: t('下达执行'), ds: t('档次即上限，明细即预算行'), v: ['fixed', 'issued', 'closed'].includes(y.stage) ? (y.stage === 'fixed' ? t('待下达') : t('已下达')) : '—', f: '' },
      { nm: t('年度决算'), ds: t('年末复盘'), v: y.stage === 'closed' ? t('已决算') : '—', f: '' },
    ]} />
  );
}
