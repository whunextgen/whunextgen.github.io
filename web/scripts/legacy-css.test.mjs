// 旧样式隔离（scripts/legacy-css.mjs）：node --test scripts/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { legacySelector, nativeSelector, legacyCss } from './legacy-css.mjs';

test('旧样式的选择器只在 [data-legacy] 里生效，不加特指度', () => {
  assert.equal(legacySelector('button.ghost:hover'), ':where([data-legacy]) button.ghost:hover');
  assert.equal(legacySelector('.card>h3'), ':where([data-legacy]) .card>h3');
  assert.equal(legacySelector('body'), ':where([data-legacy])');
  assert.equal(legacySelector('body .x'), ':where([data-legacy]) .x');
  assert.equal(legacySelector(':root'), ':root');
  assert.equal(legacySelector('html[lang="en"] th .sub2'), 'html[lang="en"] :where([data-legacy]) th .sub2');
});

test('Tailwind 的重置样式不进 [data-legacy]', () => {
  assert.equal(nativeSelector('h1'), 'h1:where(:not([data-legacy], [data-legacy] *))');
  assert.equal(nativeSelector('::placeholder'), ':where(:not([data-legacy], [data-legacy] *))::placeholder');
  assert.equal(nativeSelector('html'), 'html');
  const pre = readFileSync(new URL('../src/styles/preflight.css', import.meta.url), 'utf8');
  assert.match(pre, /\*:where\(:not\(\[data-legacy\], \[data-legacy\] \*\)\)/);
});

test('整份旧样式进 @layer legacy，动画关键帧不改', () => {
  const out = legacyCss('a{color:red}@keyframes k{from{opacity:0}to{opacity:1}}@media (max-width:600px){td{padding:0}}', 'x.css');
  assert.match(out, /^\s*@layer legacy\{/);
  assert.match(out, /:where\(\[data-legacy\]\) a\{color:red\}/);
  assert.match(out, /@keyframes k\{from\{opacity:0\}/);
  assert.match(out, /:where\(\[data-legacy\]\) td\{padding:0\}/);
  assert.match(out, /--muted:initial/);
});
