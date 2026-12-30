// 三个板块总览共用：两列摆放、期次的写法
import type { ReactNode } from 'react';
import { day } from '../../base';

export const Two = ({ children }: { children: ReactNode }) => <div className="mt-8 grid gap-8 lg:grid-cols-2">{children}</div>;
export const Half = ({ children }: { children: ReactNode }) => <section className="min-w-0">{children}</section>;
const DAY = 864e5, utc = (d: string) => Date.parse(`${day(d)}T00:00:00Z`), iso = (n: number) => new Date(n).toISOString().slice(0, 10);
/** 这一期和前几期的起始日，早的在前。两周一期 */
export const lastPeriods = (start: string, n = 6) => Array.from({ length: n }, (_, i) => iso(utc(start) - (n - 1 - i) * 14 * DAY));
export const periodEnd = (start: string) => iso(utc(start) + 13 * DAY);
export const md = (d: string) => day(d).slice(5);
/** 从今天到那天还有几天 */
export const daysTo = (d: string, now: string) => Math.round((utc(d) - utc(now)) / DAY);
