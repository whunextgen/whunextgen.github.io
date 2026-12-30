import { type Card, type Node } from '../api';
import { day, money, num, today } from '../base';
import { t } from '../i18n';

// 节点状态：预测 = 已入账 + 预计在节点日前入账的承诺
export function nodeState(n: Node, now = today()) {
  const gap = num(n.need) - num(n.forecast);
  if (gap <= 0) return { tone: 'ok', text: day(n.node_date) < now ? t('已达标') : t('预计达标'), gap: 0 };
  return { tone: day(n.node_date) < now ? 'bad' : 'warn', text: day(n.node_date) < now ? t('未达标') : t('预计不达标'), gap };
}

// 执行预警：拿时间进度和执行进度比，按现在的入账速度推到单据截止日，看会剩多少
export function cardRisk(c: Card, now = today()) {
  const cur = num(c.cur), actual = num(c.actual), commit = num(c.commit);
  const t0 = Date.parse(day(c.start_date)), t1 = Date.parse(day(c.cutoff_date)), tv = Date.parse(now);
  const time = t1 > t0 ? Math.min(1, Math.max(0, (tv - t0) / (t1 - t0))) : 1;
  const exec = cur > 0 ? actual / cur : 0;
  const daysLeft = Math.max(0, Math.round((t1 - tv) / 864e5));
  // 到截止日预计入账：在途承诺都入账，和按现在速度推算，取大的那个，不超过预算
  const forecast = Math.min(cur, Math.max(actual + commit, time > 0 ? actual / time : actual));
  const left = Math.max(0, cur - forecast);
  const gap = time - exec;                                    // 执行落后时间进度多少
  const loses = c.end_rule !== 'carry';                       // 到期回收的卡，剩下的钱留不住
  const level = cur <= 0 || left < 1 ? 'ok' : loses && (gap > 0.2 || (daysLeft <= 60 && left / cur > 0.1)) ? 'bad' : gap > 0.1 ? 'warn' : 'ok';
  const perMonth = daysLeft > 0 ? (cur - actual) / Math.max(1, daysLeft / 30) : cur - actual;
  const advice = cur <= 0 ? t('尚未下达预算') : left < 1 ? t('按当前进度可执行完毕')
    : daysLeft === 0 ? t('已过单据截止，结余 {0} {1}', { 0: money(cur - actual - commit), 1: loses ? t('不可留用') : t('可结转') })
    : t('至截止日每月需入账 {0}{1}', { 0: money(perMonth), 1: cur - actual - commit > 0 ? t('；尚有 {0} 未安排支出', { 0: money(cur - actual - commit) }) : '' });
  return { time, exec, gap, forecast, left, daysLeft, level, advice, loses, timePct: `${(time * 100).toFixed(0)}%`, execPct: `${(exec * 100).toFixed(0)}%` };
}
