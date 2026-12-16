// 旧样式与 Tailwind 并存（shadcn/ui 改版）：
//   一、旧页面的样式（src/styles.css、各页自带的 .css）只在 [data-legacy] 里面生效：每条选择器前加 :where([data-legacy])，
//       不加特指度，放进 @layer legacy（排在 Tailwind 的 base 之后、utilities 之前）。新页面（shadcn）不再被旧的 button、input、table 规则染上。
//   二、Tailwind 的 preflight（重置样式）不进 [data-legacy]：旧页面仍按浏览器默认样式 + 旧样式显示，与改版前一样（见 scope-preflight.mjs）。
// 构建时由 vite.config.ts 的 legacyCss() 处理旧样式；preflight 由 scope-preflight.mjs 生成一次，提交在 src/styles/preflight.css。
import postcss from 'postcss';

export const LEGACY = '[data-legacy]';
const IN = `:where(${LEGACY})`;
const NOT_IN = `:where(:not(${LEGACY}, ${LEGACY} *))`;

// 选择器拆出第一个复合选择器（遇到空格或组合符为止，跳过括号和引号里的内容）
function firstCompound(sel) {
  let depth = 0, q = '';
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (q) { if (c === q) q = ''; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && (c === ' ' || c === '>' || c === '+' || c === '~')) return [sel.slice(0, i), sel.slice(i)];
  }
  return [sel, ''];
}

// 旧样式的一条选择器 → 只在 [data-legacy] 里生效
export function legacySelector(sel) {
  const s = sel.trim();
  const [head, rest] = firstCompound(s);
  // :root、html 上的变量和设置照旧全站有效（配色变量新旧页面共用）；带后代的插在它后面
  if (/^(:root|html)\b/.test(head)) return rest ? `${head} ${IN}${rest.startsWith(' ') ? rest : ' ' + rest.trimStart()}` : s;
  // body 换成旧页面的根
  if (head === 'body') return rest ? `${IN}${rest}` : IN;
  if (/^body[.:[]/.test(head)) return `${head} ${IN}${rest || ''}`;
  return `${IN} ${s}`;
}

// 新样式的重置（preflight）的一条选择器 → 不进 [data-legacy]
export function nativeSelector(sel) {
  const s = sel.trim();
  if (/^(:root|html|:host)\b/.test(s)) return s;
  const pe = s.search(/::[a-z-]+(\([^)]*\))?$/i);   // 伪元素放在最后
  if (pe === 0) return `${NOT_IN}${s}`;
  if (pe > 0) return `${s.slice(0, pe)}${NOT_IN}${s.slice(pe)}`;
  return `${s}${NOT_IN}`;
}

const inKeyframes = (rule) => { for (let p = rule.parent; p; p = p.parent) if (p.type === 'atrule' && /keyframes$/i.test(p.name)) return true; return false; };

export function scopeCss(css, map, from) {
  const root = postcss.parse(css, { from });
  root.walkRules((rule) => { if (!inKeyframes(rule)) rule.selectors = rule.selectors.map(map); });
  return root;
}

// 旧样式整份：改选择器，放进 @layer legacy；与 shadcn 主题同名的两个变量（--muted、--card）在旧页面里恢复成未定义，旧样式照旧用自己的后备值
export function legacyCss(css, from) {
  const root = scopeCss(css, legacySelector, from);
  const imports = [];
  root.each((n) => { if (n.type === 'atrule' && (n.name === 'import' || n.name === 'charset')) imports.push(n); });
  imports.forEach((n) => n.remove());
  const body = root.toString();
  return `${imports.map((n) => n.toString() + ';').join('\n')}\n@layer legacy{${IN}{--muted:initial;--card:initial}\n${body}\n}`;
}
