// 网页里调的每一个 RPC 都要在 worker 的白名单里（#409）：没登记的点了只会报错，MCP 也调不到。
// 用 TypeScript 的语法树找 rpc(…)、rpcRead(…) 的第一个参数和写死的 /api/rpc/… 地址；经函数参数、常量传进来的，顺着找到写名字的地方
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import assert from 'node:assert/strict';
const ts = createRequire(new URL('../web/package.json', import.meta.url))('typescript');
const parse = (name, src) => ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const visit = (n, f) => { f(n); ts.forEachChild(n, (c) => visit(c, f)); };
const strip = (e) => { while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) e = e.expression; return e; };

// 从一个源文件取出调到的 RPC 名字；判不出的原样列出
export function rpcNames(sf) {
  const names = [], unknown = [];
  const at = (n) => `${sf.fileName}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
  const resolve = (e0, seen = new Set()) => {
    const e = strip(e0);
    if (ts.isStringLiteralLike(e)) { names.push([e.text, at(e)]); return; }
    if (ts.isConditionalExpression(e)) { resolve(e.whenTrue, seen); resolve(e.whenFalse, seen); return; }
    if (ts.isIdentifier(e) && !seen.has(e.text)) {
      seen.add(e.text);
      for (let p = e.parent; p; p = p.parent) {
        if (!(ts.isArrowFunction(p) || ts.isFunctionExpression(p) || ts.isFunctionDeclaration(p))) continue;
        const i = p.parameters.findIndex((x) => ts.isIdentifier(x.name) && x.name.text === e.text);
        if (i < 0) continue;
        const fn = ts.isFunctionDeclaration(p) ? p.name?.text : ts.isVariableDeclaration(p.parent) && ts.isIdentifier(p.parent.name) ? p.parent.name.text : null;
        let n = 0;
        if (fn) visit(sf, (c) => { if (ts.isCallExpression(c) && ts.isIdentifier(c.expression) && c.expression.text === fn && c.arguments[i]) { n++; resolve(c.arguments[i], new Set(seen)); } });
        if (!n) unknown.push(`${at(e)} ${e.text}`);
        return;
      }
      let init = null;
      visit(sf, (c) => { if (ts.isVariableDeclaration(c) && ts.isIdentifier(c.name) && c.name.text === e.text && c.initializer) init = c.initializer; });
      if (init) { resolve(init, seen); return; }
    }
    unknown.push(`${at(e)} ${e.getText(sf).slice(0, 80)}`);
  };
  visit(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['rpc', 'rpcRead'].includes(n.expression.text) && n.arguments[0]) resolve(n.arguments[0]);
    if (ts.isStringLiteralLike(n)) { const m = n.text.match(/^\/api\/rpc\/([a-z_0-9]+)$/); if (m) names.push([m[1], at(n)]); }
  });
  return { names, unknown };
}

// 白名单：worker/src/index.ts 里 RPC 的键
const wf = parse('index.ts', readFileSync(new URL('../worker/src/index.ts', import.meta.url), 'utf8'));
const RPC = new Set();
visit(wf, (n) => { if (ts.isVariableDeclaration(n) && n.name.getText(wf) === 'RPC') for (const p of n.initializer.properties) RPC.add(p.name.text); });
assert.ok(RPC.size > 400, `白名单读到 ${RPC.size} 个`);

// 检查本身认得几种写法
const probe = rpcNames(parse('p.tsx', "rpc('a', {}); rpcRead('b', {}); rpc(x ? 'c' : 'd', {}); const go = (fn: string) => rpc(fn, {}); go('e'); fetch(`/api/rpc/f`); rpc(o.name, {});"));
assert.deepEqual(probe.names.map((x) => x[0]).sort(), ['a', 'b', 'c', 'd', 'e', 'f']); assert.equal(probe.unknown.length, 1);

const walk = (d) => readdirSync(d).flatMap((f) => { const p = `${d}/${f}`; return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && !f.endsWith('.d.ts') ? [p] : []; });
let n = 0; const missing = [], unknown = [];
for (const p of walk('web/src')) {
  const r = rpcNames(parse(p, readFileSync(p, 'utf8')));
  n += r.names.length; unknown.push(...r.unknown);
  missing.push(...r.names.filter(([x]) => !RPC.has(x)).map(([x, a]) => `${x}（${a}）`));
}
assert.deepEqual(missing, [], '网页调了白名单里没有的 RPC');
assert.deepEqual(unknown, [], '判不出 RPC 名字的写法：把名字直接写在 rpc(…) 里');
assert.ok(n > 300, `只找到 ${n} 处调用`);

console.log(`rpc-whitelist: 网页 ${n} 处调用都在白名单（${RPC.size} 个）里`);
