// 财务几个数怎么算：总览、财务总览和点进去的列表用同一份，所以数和行对得上
import type { Card, LineExec, Req } from '../../api';
import { day, num } from '../../base';

const DAY = 864e5;
/** 有效期内的经费卡：在用，今天不晚于单据截止日 */
export const validCards = (cs: Card[], now: string) => cs.filter((c) => c.status === 'active' && day(c.cutoff_date) >= now);
export const daysLeft = (c: Card, now: string) => Math.round((Date.parse(day(c.cutoff_date)) - Date.parse(now)) / DAY);
export const soonCards = (cs: Card[], now: string) => validCards(cs, now).filter((c) => daysLeft(c, now) <= 60).sort((a, b) => day(a.cutoff_date).localeCompare(day(b.cutoff_date)));
export const availOf = (cs: Card[]) => cs.reduce((s, c) => s + num(c.cur) - num(c.actual) - num(c.commit), 0);
/** 等财务办的单据：等核对、等提交学校、等入账 */
export const atFinance = (r: Req) => (r.status === 'pending' && r.step === 'check') || r.status === 'committed' || r.status === 'at_school';
export const noVoucher = (r: Req) => r.status === 'posted' && !r.voucher_no;
export const paidOf = (r: Req) => num(r.posted_amount ?? r.amount);
export const postedIn = (r: Req, month: string) => r.status === 'posted' && !!r.posted_on && day(r.posted_on).slice(0, 7) === month;
export const yearUse = (exec: LineExec[], fy: number) => exec.filter((l) => l.year === fy).reduce((s, l) => ({ fixed: s.fixed + num(l.fixed), used: s.used + num(l.used) }), { fixed: 0, used: 0 });
/** 到这个月为止的几个月，YYYY-MM，早的在前 */
export const lastMonths = (now: string, n = 6) => { const [y, m] = now.split('-').map(Number); return Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1)); return d.toISOString().slice(0, 7); }); };
