// 英文界面还剩多少中文：统计 web/src 里没有包进 t()/tn() 的中文字符串所在的行，以及包了但英文词典里还没有的键。
// 注释不算。数据库返回的文字不在前端源码里，不在统计之内。
// 用法：node scripts/i18n-report.mjs [web/src 目录] [--list]
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const here = new URL('..', import.meta.url).pathname;
const require = createRequire(join(here, 'web/package.json'));
const ts = require('typescript');
const root = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(here, 'web/src'));
const list = process.argv.includes('--list');
const CJK = /[　-〿一-鿿＀-￯]/;
// 这几个文件本来就是中文词典或给数据库用的叫法，不算
const SKIP = new Set(['i18n.ts', 'i18n-en.ts', 'terms.ts']);

const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f) && !SKIP.has(f)) files.push(p); } })(root);

const dictFile = join(root, 'i18n-en.ts');
let dict = null;
if (existsSync(dictFile)) {
  const sf = ts.createSourceFile(dictFile, readFileSync(dictFile, 'utf8'), ts.ScriptTarget.ES2022, true);
  dict = new Set();
  const v = (n) => { if (ts.isPropertyAssignment(n) && ts.isStringLiteralLike(n.name)) dict.add(n.name.text); ts.forEachChild(n, v); };
  v(sf);
}

const lines = new Map();   // file -> Set(line)
const missing = new Map(); // key -> file
let wrapped = 0;
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.ES2022, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const rel = relative(root, file);
  const hit = (n) => { if (!lines.has(rel)) lines.set(rel, new Set()); lines.get(rel).add(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1); };
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && (n.expression.text === 't' || n.expression.text === 'tn') && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) {
      const k = n.arguments[0].text;
      if (CJK.test(k)) { wrapped++; if (dict && !dict.has(k) && !missing.has(k)) missing.set(k, rel); }
      n.arguments.slice(1).forEach(visit);
      return;
    }
    if ((ts.isStringLiteralLike(n) || ts.isJsxText(n)) && CJK.test(n.text)) hit(n);
    else if (ts.isTemplateExpression(n) && [n.head, ...n.templateSpans.map((s) => s.literal)].some((p) => CJK.test(p.text))) hit(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
const total = [...lines.values()].reduce((s, x) => s + x.size, 0);
console.log(`未包 t() 的中文字符串：${total} 行（${lines.size} 个文件）`);
console.log(`已包 t() 的中文调用：${wrapped} 处`);
if (dict) console.log(`词典 ${dict.size} 条；已包但词典里没有的键：${missing.size} 个`);
if (list) {
  for (const [f, s] of [...lines].sort((a, b) => b[1].size - a[1].size)) console.log(`  ${f}: ${[...s].sort((a, b) => a - b).join(', ')}`);
  if (missing.size) { console.log('词典缺的键：'); for (const [k, f] of missing) console.log(`  [${f}] ${k.slice(0, 80)}`); }
}
