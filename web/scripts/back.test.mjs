// 返回：从哪来，回哪去（bridge.ts 的 findBack）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';
const { code } = await transform(readFileSync(new URL('../src/bridge.ts', import.meta.url), 'utf8'), { loader: 'ts', format: 'esm' });
const { findBack } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const back = (paths, href) => { const steps = paths.map((path) => ({ path })), k = findBack(steps, steps.length - 1, href); return k == null ? null : paths[k]; };
const cases = [
  ['带筛选的列表原样回去', ['/', '/requests?f=done', `/requests/${A}`], '#/requests', '/requests?f=done'],
  ['从别的对象进来，回到那个对象', ['/requests', `/requests/${A}`, `/funds/cards/${B}`], '#/funds/cards', `/requests/${A}`],
  ['从总览进来，回总览', ['/s-finance', `/funds/cards/${B}`], '#/funds/cards', '/s-finance'],
  ['翻过几张，回列表', ['/requests?f=mine', `/requests/${A}`, `/requests/${B}`], '#/requests', '/requests?f=mine'],
  ['卡里换了几节，回列表', ['/funds/cards', `/funds/cards/${A}`, `/funds/cards/${A}?s=x`], '#/funds/cards', '/funds/cards'],
  ['手机上从一节回自己的目录', ['/s-finance', `/funds/cards/${A}`, `/funds/cards/${A}?s=x`], `#/funds/cards/${A}`, `/funds/cards/${A}`],
  ['直接打开一节，不跳去别的页', ['/s-finance', `/funds/cards/${A}?s=x`], `#/funds/cards/${A}`, null],
  ['人员页并排的几栏，回这个人', [`/people/${A}`, `/people/${A}/units`, `/people/${A}/events`], `#/people/${A}`, `/people/${A}`],
  ['批量表回到勾选的列表', ['/requests?f=mine', '/requests?f=mine&batch=1'], '#/requests', '/requests?f=mine'],
  ['总览直接开的批量表，回总览', ['/s-finance', '/requests/school/wait?batch=1'], '#/requests/school', '/s-finance'],
  ['从通知直接打开，没有上一步', [`/requests/${A}`], '#/requests', null],
];
for (const [name, paths, href, want] of cases) test(name, () => assert.equal(back(paths, href), want));
