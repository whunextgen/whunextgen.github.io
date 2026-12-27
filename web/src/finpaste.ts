// 财务几处「粘贴、导入前先看差异」的算法，只有纯函数（test/finance-card-touch.test.mjs 核对），不取数、不写库。

const cents = (s: string): number | null => { const v = s.replace(/[,，¥￥\s]/g, '').replace(/元$/, ''); return /^-?\d+(\.\d+)?$/.test(v) ? Math.round(Number(v) * 100) / 100 : null; };
export interface PasteRow { line: number; name: string; amount: number }
/** 从 Excel 粘来的一列（金额）或两列（科目名、金额）。表头、合计、空行不算；认不出金额的写进 bad */
export function readBudgetPaste(text: string): { named: boolean; rows: PasteRow[]; bad: { line: number; text: string }[] } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l, i) => ({ line: i + 1, cells: l.split('\t').map((c) => c.trim().replace(/^"(.*)"$/s, '$1')).filter((c) => c !== '') })).filter((l) => l.cells.length > 0);
  const named = lines.some((l) => l.cells.length > 1), rows: PasteRow[] = [], bad: { line: number; text: string }[] = [];
  lines.forEach((l, i) => {
    const name = named ? l.cells[0] : '', amount = cents(l.cells[named ? l.cells.length - 1 : 0]);
    if (named && /^(合计|总计|小计)/.test(name.replace(/\s/g, ''))) return;
    if (amount != null && amount >= 0 && (!named || (l.cells.length > 1 && cents(name) == null))) rows.push({ line: l.line, name, amount });
    else if (i > 0 || amount != null) bad.push({ line: l.line, text: l.cells.join(' ') });   // 第一行认不出的当表头
  });
  return { named, rows, bad };
}
const plain = (s: string) => s.replace(/\s/g, '').replace(/[（]/g, '(').replace(/[）]/g, ')');
/** 粘来的科目名对到表里哪一行：一字不差的（不计空格和全半角括号）才算 */
export const sameName = (a: string, b: string) => plain(a) === plain(b);

export interface LedgerRow { on: string; voucher: string; title: string; income: number; expense: number }
interface Known { status: string; posted_on: string | null; posted_amount: string | null; amount: string; voucher_no: string | null; title: string; created_at: string }
const key = (voucher: string, amount: number, on: string, title: string) => `${voucher}|${amount.toFixed(2)}|${on}|${title}`;
/** 学校明细账和中台现有记录的差异。fresh 是中台没有的支出行（要写入的）；其中 match 笔后台会对到学校审核中的申请或同凭证号的已入账，其余新增 */
export function diffLedger<R extends LedgerRow>(rows: R[], reqs: Known[]) {
  const have = new Map<string, number>(), seen = new Map<string, number>();
  for (const r of reqs) if (r.status === 'posted' && r.posted_on) { const k = key(r.voucher_no ?? '', Number(r.posted_amount ?? r.amount), r.posted_on.slice(0, 10), r.title); have.set(k, (have.get(k) ?? 0) + 1); }
  const spend = rows.filter((r) => r.expense > 0), income = rows.filter((r) => r.income > 0);
  const fresh = spend.filter((r) => { const k = key(r.voucher, r.expense, r.on, r.title); seen.set(k, (seen.get(k) ?? 0) + 1); return seen.get(k)! > (have.get(k) ?? 0); });
  const vouchers = reqs.filter((r) => r.status === 'posted' && r.voucher_no).map((r) => `${r.voucher_no}|${Number(r.posted_amount ?? r.amount).toFixed(2)}`), waiting = reqs.filter((r) => r.status === 'at_school').map((r) => Number(r.amount).toFixed(2));
  const take = (xs: string[], x: string) => { const i = xs.indexOf(x); if (i >= 0) xs.splice(i, 1); return i >= 0; };
  const match = fresh.filter((r) => (r.voucher !== '' && take(vouchers, `${r.voucher}|${r.expense.toFixed(2)}`)) || take(waiting, r.expense.toFixed(2))).length;
  const sum = (xs: R[], k: 'income' | 'expense') => Math.round(xs.reduce((s, r) => s + r[k], 0) * 100) / 100;
  return { spend, income, fresh, match, incomeSum: sum(income, 'income'), spendSum: sum(spend, 'expense'), freshSum: sum(fresh, 'expense') };
}
/** 期初 + 收入 − 支出 与文件里期末余额差多少；没有期末余额的是 null */
export const ledgerGap = (l: { opening: number; ending: number | null }, d: { incomeSum: number; spendSum: number }) => (l.ending == null ? null : Math.round((l.opening + d.incomeSum - d.spendSum - l.ending) * 100) / 100);
