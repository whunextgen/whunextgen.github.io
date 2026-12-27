// 经费卡就地改、粘贴录科目、几份明细账先看差异再导入（web/src/finpaste.ts）。只用虚构数据。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const ts = createRequire(new URL('../web/package.json', import.meta.url))('typescript'), src = (p) => readFileSync(new URL('../web/src/' + p, import.meta.url), 'utf8');
const mod = { exports: {} };
new Function('module', 'exports', ts.transpileModule(src('finpaste.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(mod, mod.exports);
const { readBudgetPaste, sameName, diffLedger, ledgerGap } = mod.exports;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; }, eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };

// 粘贴：两列、表头、千分位、合计、认不出的
let p = readBudgetPaste('科目\t金额\r\n甲费\t1,000.50\r\n乙费\t￥2 000\r\n丙费\t待定\r\n\r\n合计\t3000.5\r\n');
eq([p.named, p.rows.map((r) => [r.name, r.amount]), p.bad.map((b) => b.line)], [true, [['甲费', 1000.5], ['乙费', 2000]], [4]], '两列：表头和合计不算，认不出金额的写明是哪一行');
p = readBudgetPaste('1,000\n2000\n0');
eq([p.named, p.rows.map((r) => r.amount), p.bad.length], [false, [1000, 2000, 0], 0], '一列金额');
eq(readBudgetPaste('甲费\t-5').rows, [], '负数不认');
eq(readBudgetPaste('全是字\n还是字').rows, [], '没有金额');
ok(sameName('会议 费（国内）', '会议费(国内)') && !sameName('会议费', '会议'), '科目名只忽略空格和全半角括号');

// 明细账差异
const row = (voucher, title, expense, income = 0) => ({ on: '2030-03-01', voucher, title, income, expense }), req = (status, amount, x = {}) => ({ status, amount: String(amount), posted_on: null, posted_amount: null, voucher_no: null, title: '', created_at: '', ...x });
const rows = [row('1', '下达', 0, 1000), row('2', '已导过', 10), row('3', '在途那笔', 20), row('4', '逐笔入过账', 30), row('5', '新的', 40), row('5', '新的', 40)];
const reqs = [req('posted', 10, { posted_on: '2030-03-01', posted_amount: '10', voucher_no: '2', title: '已导过' }), req('at_school', 20), req('committed', 40), req('posted', 30, { posted_on: '2030-02-01', posted_amount: '30', voucher_no: '4', title: '另一个摘要' })];
const d = diffLedger(rows, reqs);
eq([d.spend.length, d.fresh.length, d.match, d.incomeSum, d.spendSum, d.freshSum], [5, 4, 2, 1000, 140, 130], '已有 1、对上 2（学校审核中按金额、已入账按凭证号）、新增 2；已批准没送学校的不配');
eq(ledgerGap({ opening: 100, ending: 960 }, d), 0, '余额相符'); eq(ledgerGap({ opening: 100, ending: 950 }, d), 10, '差多少'); eq(ledgerGap({ opening: 0, ending: null }, d), null, '没有期末余额');

// 写入仍只有 import_ledger 一处；每一格经 finedit 存；首次录入一次存完
const led = src('pages/Ledger.tsx'), drop = src('native/finance/LedgerDrop.tsx'), f = src('native/finance/fields.tsx'), card = src('pages/Card.tsx');
ok((led.match(/rpc\('import_ledger'/g) ?? []).length === 1 && !drop.includes('rpc(') && drop.includes('importLedger('), '导入走同一处');
ok(!f.includes('rpc(') && f.includes("saveEdit('card'") && f.includes("saveEdit('fund_project'"), '格子走 finedit');
ok((card.match(/saveEdit\('card_budget'/g) ?? []).length === 1, '科目预算一次存完');
console.log(`finance-card-touch: ${n} 项通过`);
