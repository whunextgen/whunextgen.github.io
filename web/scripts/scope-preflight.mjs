// 生成 src/styles/preflight.css：Tailwind 的 preflight，选择器都加上「不在 [data-legacy] 里」。
// 升级 tailwindcss 后重跑：node scripts/scope-preflight.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { scopeCss, nativeSelector } from './legacy-css.mjs';

const require = createRequire(import.meta.url);
const src = require.resolve('tailwindcss/preflight.css');
const version = JSON.parse(readFileSync(require.resolve('tailwindcss/package.json'), 'utf8')).version;
const out = new URL('../src/styles/preflight.css', import.meta.url);
const css = scopeCss(readFileSync(src, 'utf8'), nativeSelector, src).toString();
writeFileSync(out, `/* 由 scripts/scope-preflight.mjs 从 tailwindcss ${version} 的 preflight.css 生成，不要手改。旧页面（[data-legacy] 里）不受这些重置影响 */\n${css}`);
console.log('写入', out.pathname);
