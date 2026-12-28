// 单据几处共用的判断：哪些算「等我办」、哪一件是这张单据现在的主操作、列表里的先后（详情页翻上一张、下一张用）。
// 能不能办由 actionsFor 列出、最终由后台判断，这里不放宽
import type { Me, Req } from '../../api';
import { actionsFor } from '../../pages/Requests';
import { can, day, num, today } from '../../ui';
import { t } from '../../i18n';
import type { FinAct } from '../finance/kit';

// 能办的事里哪些算「等我办」（关联预算行、释放、变更经费卡这类补救不算）
export const WORK = new Set([t('确认'), t('核对通过'), t('批准'), t('提交学校'), t('入账'), t('推进采购')]);
export const reqAmount = (r: Req) => num(r.status === 'posted' ? r.posted_amount ?? r.amount : r.amount);
/** 采购没走完的，主操作是推进采购（最后一阶段验收贴码后才能提交学校） */
const moving = (r: Req) => !!r.path && r.stage != null && r.stages != null && r.stage < r.stages;
export function mainOf<A extends { label: string; danger?: boolean }>(r: Req, acts: A[]): A | undefined {
  return (moving(r) ? acts.find((a) => a.label === t('推进采购')) : undefined) ?? acts.find((a) => !a.danger && WORK.has(a.label) && !(moving(r) && a.label === t('提交学校')));
}
// 和主操作一起放在小单子里的另一种办法：不同意、退回、驳回、废标流标（释放、变更经费卡在单据页里）
const TURN: Record<string, string[]> = { [t('确认')]: [t('不同意')], [t('核对通过')]: [t('退回')], [t('批准')]: [t('驳回')], [t('入账')]: [t('退回')], [t('推进采购')]: [t('废标/流标')] };
export interface RowDo { main: FinAct; turns: FinAct[] }
export function rowDo(me: Me, r: Req): RowDo | undefined {
  const acts = actionsFor(me, r, []) as FinAct[], main = mainOf(r, acts);
  return main && { main, turns: acts.filter((a) => a.danger && TURN[main.label]?.includes(a.label)) };
}
/** 财务岗能改预算行；还没批的由申请人选，已有的不在这里换 */
export const canLine = (me: Me, r: Req) => can(me, 'request.adjust') && r.status !== 'rejected' && r.status !== 'released' && !(r.status === 'pending' && r.budget_line_id);
export const canFix = (me: Me, r: Req) => r.status === 'posted' && can(me, 'ledger.post', 'card.manage');

// 列表里现在的先后，详情页照这个翻。只在本页内存里，刷新后清空
export const queue = { ids: [] as string[] };
// 这一次办事里上一笔填的入账日期：连着入一批时不用每笔改；当天有效
const last = { on: '', set: '' };
export const postedOn = () => (last.set === today() && last.on ? last.on : today());
export const keepPostedOn = (v: string) => { last.on = day(v); last.set = today(); };
