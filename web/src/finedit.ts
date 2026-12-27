// 改财务的一项（0759）：只传改了的几格，连同打开时看到的值；同一格打开以后被别人改过的，库里不存并写明现在是什么。
// 额度、状态、权限的规矩都在后台原来的保存函数里，这里不判断。新建仍走原来的保存函数
import { queryClient, rpc } from './api';
import { t } from './i18n';

type Vals = Record<string, unknown>;
const key = (v: unknown) => (Array.isArray(v) ? JSON.stringify(v.map((x) => JSON.stringify(x)).sort()) : v == null ? '' : String(v).trim());
/** 表单打开时各格的值 */
export const opened = (fields: { name: string; value?: string }[]): Record<string, string> => Object.fromEntries(fields.map((f) => [f.name, f.value ?? '']));

// 没存成多半是别人刚改过：把页面上这几样重新取来，关掉再打开就是现在的内容
export async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (e) {
    if (/刚被别人|已经不在了/.test((e as Error).message)) await queryClient.refetchQueries({ type: 'active', predicate: (q) => q.queryKey[0] === 'view' && q.state.isInvalidated }).catch(() => {});
    throw e;
  }
}
/** what、id 见 0759 的 finance_cells；was 是打开时看到的，to 是现在填的，格名和写法一致。reason：另填的原因；along：只要有改动就一起带上的格 */
export async function saveEdit(what: string, id: string, was: Vals, to: Vals, opt: { reason?: string | null; along?: string[] } = {}): Promise<unknown> {
  const hit = Object.keys(to).filter((k) => key(to[k]) !== key(was[k]));
  if (hit.length === 0) { if (opt.reason) throw new Error(t('没有改动。')); return; }
  const keys = [...new Set([...hit, ...(opt.along ?? [])])], cut = (o: Vals) => Object.fromEntries(keys.map((k) => [k, o[k] ?? null]));
  return guarded(() => rpc('finance_edit', { what, id, to: cut(to), was: cut(was), note: opt.reason ?? null }));
}
/** 一张表单改一项：conv 把表单的各格换成库里的写法，打开时的值和现在的值用同一个换法 */
export const saveForm = (what: string, id: string, fields: { name: string; value?: string }[], v: Record<string, string>, conv: (v: Record<string, string>) => Vals = (x) => x) =>
  saveEdit(what, id, conv(opened(fields)), conv(v));
