// 一起入账时从 Excel 粘贴的对应（native/requests/pastePost.ts）：node --test scripts/。只用虚构数据
import test from 'node:test';
import assert from 'node:assert/strict';
import { asDate, asMoney, matchPaste, readPaste } from '../src/native/requests/pastePost.ts';

const rows = [{ id: 'a', title: '虚构差旅', amount: 3420.5 }, { id: 'b', title: '虚构耗材', amount: 860 }, { id: 'c', title: '虚构问卷', amount: 860 }, { id: 'd', title: '虚构传感器', amount: 12600 }];
const go = (text, xs = rows, from = 0) => { const r = matchPaste(readPaste(text, xs.map((x) => x.amount)), xs, from); return { hit: Object.fromEntries(r.hits.map((h) => [h.id, [h.line.voucher, h.line.amount, h.line.date, h.how]])), miss: r.misses.map((m) => [m.line.no, m.why]) }; };

test('日期和金额的几种写法', () => {
  for (const v of ['2026-12-5', '2026/12/05', '2026.12.5', '2026年12月5日', '20261205', '2026-12-05 00:00:00']) assert.equal(asDate(v), '2026-12-05', v);
  for (const v of ['2026-13-01', '2026-02-30', '12600', 'ZPZ-1', '']) assert.equal(asDate(v), '', v);
  assert.equal(asMoney('￥1,234.50'), '1234.50'); assert.equal(asMoney('12，600元'), '12600');
  for (const v of ['0', '-5', 'ZPZ-1', '1.234', '']) assert.equal(asMoney(v), '', v);
});
test('三列、带列名、千分位：按金额对上', () => assert.deepEqual(go('凭证号\t金额\t日期\nZPZ-1\t3,420.50\t2026/12/5\nZPZ-2\t12,600.00\t2026/12/6'),
  { hit: { a: ['ZPZ-1', '3420.50', '2026-12-05', 'amount'], d: ['ZPZ-2', '12600.00', '2026-12-06', 'amount'] }, miss: [] }));
test('没有列名、列的先后不一样、凭证号是纯数字', () => assert.deepEqual(go('20261205\t100231\t12600\n20261206\t100232\t3420.5').hit, { d: ['100231', '12600', '2026-12-05', 'amount'], a: ['100232', '3420.5', '2026-12-06', 'amount'] }));
test('空格隔开的手打几行', () => assert.deepEqual(go('3,420.50 2026-12-05 ZPZ-1\nZPZ-2 12600').hit, { a: ['ZPZ-1', '3420.50', '2026-12-05', 'amount'], d: ['ZPZ-2', '12600', '', 'amount'] }));
test('金额相同的：有摘要的按摘要，张数正好的按先后并写明，不然留给人选', () => {
  assert.deepEqual(go('ZPZ-1\t860\t虚构问卷\nZPZ-2\t860\t虚构耗材').hit, { c: ['ZPZ-1', '860', '', 'title'], b: ['ZPZ-2', '860', '', 'title'] });
  assert.deepEqual(go('ZPZ-1\t860\nZPZ-2\t860').hit, { b: ['ZPZ-1', '860', '', 'same'], c: ['ZPZ-2', '860', '', 'same'] });
  assert.deepEqual(go('ZPZ-1\t860'), { hit: {}, miss: [[1, 'many']] });
});
test('金额对不上的写明；摘要对上而金额不同的照填，由人看过', () => {
  assert.deepEqual(go('ZPZ-1\t99.00\nZPZ-2\t12600.00'), { hit: { d: ['ZPZ-2', '12600.00', '', 'amount'] }, miss: [[1, 'none']] });
  assert.deepEqual(go('ZPZ-1\t12500.00\t虚构传感器').hit, { d: ['ZPZ-1', '12500.00', '', 'title'] });
});
test('只有一列凭证号：从所在那一行起按先后', () => {
  assert.deepEqual(go('ZPZ-1\nZPZ-2', rows, 1).hit, { b: ['ZPZ-1', '', '', 'order'], c: ['ZPZ-2', '', '', 'order'] });
  assert.deepEqual(go('100231\n100232\n100233', rows, 2), { hit: { c: ['100231', '', '', 'order'], d: ['100232', '', '', 'order'] }, miss: [[3, 'rest']] });
});
test('空的、只有列名的不出错', () => { assert.deepEqual(go(''), { hit: {}, miss: [] }); assert.deepEqual(go('凭证号\t金额'), { hit: {}, miss: [] }); });
