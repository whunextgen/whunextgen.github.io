// 研究单元页放哪一份稿子（src/native/unit/paper.ts）。只用虚构数据
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = await build({ entryPoints: [at('../src/native/unit/paper.ts')], bundle: true, write: false, format: 'esm', platform: 'neutral' });
const { pickPaper, canRetry, behind, stampText } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
const s = (seq, submitted_at, pdf = true) => ({ id: `s${seq}`, seq, submitted_at, pdf }), see = (x) => x.pdf;
const two = [s(1, '2026-12-01T00:00:00Z'), s(2, '2026-12-20T00:00:00Z')];

test('没回来先等；有稿放 Aldine 的，不管交没交过阶段稿', () => {
  assert.deepEqual(pickPaper(null, two, see), { from: 'wait' }); assert.deepEqual(pickPaper('ok', two, see), { from: 'aldine' }); assert.deepEqual(pickPaper('ok', [], see), { from: 'aldine' });
});
test('没绑定、没排过、没响应等都退回最近交的一份', () => {
  for (const st of ['unbound', 'never', 'failed', 'busy', 'down', 'large', 'no_access']) {
    const p = pickPaper(st, two, see); assert.equal(p.from, 'snapshot'); assert.equal(p.snap.id, 's2'); assert.deepEqual(pickPaper(st, [], see), { from: 'none' });
  }
});
test('按交的时间算最近；只有外面链接的给链接，不拿更早的顶替', () => {
  assert.equal(pickPaper('down', [s(5, '2026-12-01T00:00:00+08:00'), s(3, '2026-12-20T00:00:00Z')], see).snap.id, 's3');
  const p = pickPaper('down', [...two, s(3, '2026-12-28T00:00:00Z', false)], see); assert.equal(p.from, 'link'); assert.equal(p.snap.id, 's3');
});
test('只有没响应和正在排的给「重试」', () => assert.deepEqual(['ok', 'unbound', 'never', 'failed', 'busy', 'down', 'large', 'no_access', null].filter(canRetry), ['busy', 'down']));
test('排版以后又有提交才说；缺一个时间的不说', () => {
  const d = (typeset_at, commit_at) => behind({ typeset_at, commit_at });
  assert.equal(d('2026-12-30T06:00:00.400Z', '2026-12-30T06:10:00Z'), true); assert.equal(d('2026-12-30T06:00:00.400Z', '2026-12-30T06:00:00.900Z'), false);
  assert.equal(d('2026-12-30T06:00:00Z', '2026-12-30T05:00:00Z'), false); assert.equal(d(null, '2026-12-30T05:00:00Z'), false); assert.equal(d('2026-12-30T06:00:00Z', null), false);
});
test('时间按北京时间', () => assert.equal(stampText('2026-12-31T17:05:00Z'), '2027-01-01 01:05'));
test('稿子放在「稿子」一栏最前面，没绑定的不去问接口', () => {
  const pane = readFileSync(at('../src/native/unit/DraftPane.tsx'), 'utf8'), paper = readFileSync(at('../src/native/unit/UnitPaper.tsx'), 'utf8');
  assert.ok(pane.indexOf('<UnitPaper') > 0 && pane.indexOf('<UnitPaper') < pane.indexOf('<CurrentDraft {...d}')); assert.ok(paper.includes('if (!bound) return;'));
});
