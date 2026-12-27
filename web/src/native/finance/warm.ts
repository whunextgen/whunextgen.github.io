// 财务各页预取：指到链接时（app/preload.ts）把那一页的代码和数据取回来；预算页知道走到哪一步后，把这一步后面几批一次取齐（Budget.tsx）。
// 走页面自己的缓存（同一份键，新鲜期内不重取），同一时刻发出的合成一次请求
import { prefetch, useViews } from '../../api';
import { finReads } from './reads';
import { finTab } from './tabs';

// 从 /budget-year（没写哪一步）进来时落在哪年哪步，记在本机：下次还没读回年度，就先按它取（首屏那一段也认，scripts/first-load.mjs）。记错了只是多取几张，页面照旧以读回的为准
const LAST = 'fp_budget_at';
const lastStep = () => { try { return localStorage.getItem(LAST) ?? ''; } catch { return ''; } };
export function warmFinance(path: string) {
  finTab(path)?.preload();
  const at = lastStep(), r = finReads(/^\/budget-year\/?$/.test(path) && at ? `/budget-year/${at}` : path);
  if (r) prefetch([...r.first, ...r.more]);
}
export function warmStep(year: number, step: string) {
  if (/^\/budget-year\/?$/.test(location.pathname)) try { localStorage.setItem(LAST, `${year}/${step}`); } catch { /* 存不了就算了 */ }
  const r = finReads(`/budget-year/${year}/${step}`);
  if (r) prefetch(r.more);
}
// 课题「预算」一栏里几段各取各的数，先后到会把下面的内容推来推去：等第二批齐了（或有一张出错）再一起画。申报明细、复盘不出的人（不是本课题负责人、还没下达）也一起等，这几张后台照样只给本人看得到的
export function useTopicRest(year: number): boolean {
  const more = finReads(`/topic/x/budget/${year}`)?.more ?? [];
  const { data, error } = useViews(Object.fromEntries(more.map((s, i) => [`v${i}`, s])));
  return !!data || !!error;
}
