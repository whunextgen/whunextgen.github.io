// 组件库的检查（npm test 里跑）：字号、留白、图标、裸元素、旧组件。规矩写在 docs/components.md。
//   node scripts/check-ui.mjs            查全部；还没改的旧文件按 scripts/check-ui.allow.json 里的数字放行，多一个少一个都不过
//   node scripts/check-ui.mjs --list F   列出一个文件里每一处
//   node scripts/check-ui.mjs --update   改完旧文件后把数字降下来；只降不升，也不收新文件
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), SRC = join(ROOT, 'web/src'), ALLOW = join(ROOT, 'scripts/check-ui.allow.json');
const ts = createRequire(join(ROOT, 'web/package.json'))('typescript');

export const RULES = {
  size: '字号不是定好的五档（text-small、text-sub、text-body、text-title、text-large；投屏用 text-stage，签到码用 text-code）',
  space: '留白不在 0、1、2、3、4、6、8、12 这几档',
  raw: '直接写了 button、select、table、textarea 或 input，改用 native/kit 的部件',
  glyph: '用字符或表情当图标，改用 native/icons',
  icon: '图标直接从 lucide 取了已有名字的，改用 native/icons',
  legacy: '引了旧组件 ui.tsx',
};
// 部件自己的文件：这里才可以写裸元素
const KIT = /^(native\/(kit|group|field|controls|table|split|progress|more)\.tsx|components\/ui\/[\w-]+\.tsx)$/;
const SCOPE = /^(native|app|components|routes)\//;   // 已经改完的，不许再进放行名单
const SKIP = /^(i18n-en\.ts|routeTree\.gen\.ts|native\/icons\.ts)$/;
const STEPS = new Set(['0', 'px', '1', '2', '3', '4', '6', '8', '12', 'auto', 'full']), PX = new Set([0, 1, 4, 8, 12, 16, 24, 32, 48]);
const TAKEN = new Set([...readFileSync(join(SRC, 'native/icons.ts'), 'utf8').matchAll(/(\w+) as \w+Icon/g)].map((m) => m[1]).concat('Info'));

const SIZE = /(?<![\w-])text-(?:xs|sm|base|lg|xl|\dxl|\[(?:length:)?(?:[\d.]|clamp|calc|min\(|max\()[^\]]*\])(?![\w-])|\[font-size:[\d.][^\]]*\]/g;
const SPACE = /(?<![\w-])-?(?:[mp][xytrblse]?|gap(?:-[xy])?|space-[xy])-(\[[^\]]+\]|[\d.]+|px)(?![\w.-])/g;
const MARK = /[←-⇿➔-➿✀-✔✕-✘✎✏⚙⚠⚡▲-▿◀-◿★☆‹›«»⋮⋯☰☑☐☒]|\p{Extended_Pictographic}/u, TEXTY = /[\p{L}\p{N}]/u;
// 开头或末尾的符号是图标；夹在两段话中间的（A → B）是文字；⌘K、↩ 是键名
const isMark = (s, before, after) => { const x = s.replace(/[↩⌘⇧⌥⌃]/g, 'k').trim(); if (!x) return false; const cs = [...x], first = cs[0], last = cs.at(-1);
  if (x === '×') return !before && !after;
  return (MARK.test(first) && !before) || (MARK.test(last) && !after) || (!TEXTY.test(x) && MARK.test(x) && !(before && after)); };

export function scan(file, src) {
  const hits = [], add = (rule, node, text) => hits.push({ rule, line: at.getLineAndCharacterOfPosition(node.getStart(at)).line + 1, text });
  const at = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const text = (node, s, before = false, after = false) => {
    for (const m of s.matchAll(SIZE)) add('size', node, m[0]);
    for (const m of s.matchAll(SPACE)) if (!STEPS.has(m[1]) && !/env\(/.test(m[1]) && !s.slice(0, m.index).endsWith('scroll-')) add('space', node, m[0]);
    const joiner = ts.isCallExpression(node.parent) && ts.isPropertyAccessExpression(node.parent.expression) && /^(join|split|replace|replaceAll|includes|startsWith|endsWith|indexOf|test)$/.test(node.parent.expression.name.text);
    if (!joiner && isMark(s, before, after)) add('glyph', node, s.trim().slice(0, 40));
  };
  const visit = (n) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const from = n.moduleSpecifier.text;
      if (/^(\.\.?\/)+ui$|^@\/ui$/.test(from)) add('legacy', n, from);
      if (from === 'lucide-react' && file !== 'native/icons.ts') for (const e of n.importClause?.namedBindings?.elements ?? []) { const name = (e.propertyName ?? e.name).text.replace(/Icon$/, ''); if (TAKEN.has(name)) add('icon', n, name); }
      return;
    }
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName.getText(at);
      const type = n.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(at) === 'type')?.initializer?.text;
      if (['button', 'select', 'table', 'textarea', 'input'].includes(tag) && !KIT.test(file) && !(tag === 'input' && ['file', 'range', 'hidden'].includes(type))) add('raw', n, `<${tag}>`);
    }
    if (ts.isPropertyAssignment(n)) {
      const k = n.name.getText(at).replace(/['"]/g, ''), v = n.initializer;
      if (k === 'fontSize' && !(ts.isStringLiteral(v) && /^(var\(--|inherit)/.test(v.text))) add('size', n, `fontSize: ${v.getText(at)}`);
      if (/^(margin|padding)(Top|Right|Bottom|Left|Inline|Block)?$|^(gap|rowGap|columnGap)$/.test(k)) {
        const xs = ts.isNumericLiteral(v) ? [Number(v.text)] : ts.isStringLiteral(v) ? [...v.text.matchAll(/(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1])) : [];
        if (xs.some((x) => !PX.has(x))) add('space', n, `${k}: ${v.getText(at)}`);
      }
    }
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) text(n, n.text);
    else if (ts.isJsxText(n)) {
      const sib = n.parent.children ?? [], i = sib.indexOf(n), real = (x) => x && !(ts.isJsxText(x) && !x.text.trim());
      text(n, n.text, sib.slice(0, i).some(real), sib.slice(i + 1).some(real));
    } else if (ts.isTemplateExpression(n)) {
      const parts = [n.head, ...n.templateSpans.map((s) => s.literal)];
      parts.forEach((p, i) => text(p, p.text, i > 0, i < parts.length - 1));
      n.templateSpans.forEach((s) => visit(s.expression)); return;
    }
    ts.forEachChild(n, visit);
  };
  visit(at);
  return hits;
}

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [relative(SRC, join(dir, e.name))] : []));
const tally = (hits) => { const o = {}; for (const h of hits) o[h.rule] = (o[h.rule] ?? 0) + 1; return o; };

function main(argv) {
  const one = argv[argv.indexOf('--list') + 1];
  if (argv.includes('--list')) { for (const h of scan(one, readFileSync(join(SRC, one), 'utf8'))) console.log(`${one}:${h.line}  ${h.rule}  ${h.text}`); return 0; }
  const all = new Map(files(SRC).filter((f) => !SKIP.test(f)).sort().map((f) => [f, scan(f, readFileSync(join(SRC, f), 'utf8'))]));
  const had = existsSync(ALLOW) ? JSON.parse(readFileSync(ALLOW, 'utf8')) : null, bad = [];
  if (argv.includes('--update')) {
    const next = {};
    for (const [f, hits] of all) { const now = tally(hits); if (!hits.length || SCOPE.test(f)) continue;
      const o = Object.fromEntries(Object.keys(RULES).filter((r) => now[r]).map((r) => [r, had ? Math.min(now[r], had[f]?.[r] ?? 0) : now[r]]).filter(([, c]) => c > 0));
      if (Object.keys(o).length) next[f] = o; }
    writeFileSync(ALLOW, `{\n${Object.entries(next).map(([f, o]) => `  ${JSON.stringify(f)}: ${JSON.stringify(o)}`).join(',\n')}\n}\n`);
    return main([]);
  }
  for (const [f, o] of Object.entries(had ?? {})) if (!all.has(f) || SCOPE.test(f)) bad.push(`${f}：${SCOPE.test(f) ? '已经改完的目录不许放行' : '文件已经没有了，从放行名单里去掉'}（${JSON.stringify(o)}）`);
  for (const [f, hits] of all) { const now = tally(hits);
    for (const r of Object.keys(RULES)) { const n = now[r] ?? 0, ok = SCOPE.test(f) ? 0 : had?.[f]?.[r] ?? 0;
      if (n > ok) bad.push(`${f}：${RULES[r]}。现在 ${n} 处${ok ? `，只放行 ${ok} 处` : ''}\n${hits.filter((h) => h.rule === r).slice(0, 8).map((h) => `    ${h.line} 行  ${h.text}`).join('\n')}`);
      else if (n < ok) bad.push(`${f}：${r} 已经从 ${ok} 降到 ${n}，跑一次 node scripts/check-ui.mjs --update 把数字记下来`); } }
  if (bad.length) { console.error(`check-ui：${bad.length} 处不过\n\n${bad.join('\n')}`); return 1; }
  const left = Object.values(had ?? {}), sum = left.flatMap((o) => Object.values(o)).reduce((a, b) => a + b, 0);
  console.log(`check-ui：通过，还有 ${left.length} 个旧文件、${sum} 处等着改`); return 0;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
