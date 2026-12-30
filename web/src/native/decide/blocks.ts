// 要中心负责人决定的事按哪一块分：研究、财务、人事（12-30）。「决定」页和总览用同一份
import { t } from '../../i18n';
export type Block = 'research' | 'finance' | 'people';
export const BLOCKS: [Block, string][] = [['research', t('研究')], ['finance', t('财务')], ['people', t('人事')]];
const FINANCE = ['tier', 'fixed_change', 'card_settle'], PEOPLE = ['admission', 'term_review', 'removal', 'trial_appeal', 'assist_removal', 'post_removal'];
/** 新加的、没写在这里的类别归到研究，不会漏掉 */
export const blockOf = (kind: string): Block => (FINANCE.includes(kind) ? 'finance' : PEOPLE.includes(kind) ? 'people' : 'research');
export const byBlock = <T extends { kind: string }>(xs: T[]) => BLOCKS.map(([key, label]) => ({ key, label, items: xs.filter((x) => blockOf(x.kind) === key) })).filter((g) => g.items.length > 0);
export const byAge = (a: { created_at: string }, b: { created_at: string }) => a.created_at.localeCompare(b.created_at);
