// 组件库检查（scripts/check-ui.mjs）自己的例子：该拦的拦住，文字里的箭头和键名放过
import assert from 'node:assert/strict';
import { scan } from '../scripts/check-ui.mjs';
let n = 0;
const rules = (src, file = 'pages/Demo.tsx') => scan(file, src).map((h) => h.rule);
const yes = (rule, src, file) => { assert.ok(rules(src, file).includes(rule), `该拦（${rule}）：${src}`); n++; };
const no = (src, file) => { assert.deepEqual(rules(src, file), [], `不该拦：${src}`); n++; };

for (const c of ['text-sm', 'text-xs', 'md:text-base', 'text-2xl', 'text-[11px]', 'text-[clamp(1rem,2vw,3rem)]', '[font-size:13px]']) yes('size', `const a = <p className="${c} font-medium" />;`);
yes('size', 'const a = <p style={{ fontSize: 13 }} />;');
yes('size', 'const a = cn("p-4", big && "text-xl");');
for (const c of ['text-small', 'text-sub', 'md:text-title', 'text-stage', 'text-muted-foreground', 'text-right', 'text-[var(--zz-label)]', '[font-size:inherit]']) no(`const a = <p className="${c}" />;`);
no('const a = <p style={{ fontSize: "var(--zz-sub)" }} />;');

for (const c of ['p-5', 'mt-1.5', 'gap-2.5', 'px-[14px]', '-mt-5', 'space-y-7', 'max-md:pb-10']) yes('space', `const a = <p className="${c}" />;`);
yes('space', 'const a = <p style={{ marginTop: 10 }} />;');
for (const c of ['p-4', 'mt-8', '-mx-2', 'gap-px', 'mx-auto', 'max-md:pb-12', 'pb-[max(12px,env(safe-area-inset-bottom))]', 'scroll-mt-20', 'w-24', 'size-5']) no(`const a = <p className="${c}" />;`);

for (const t of ['button', 'select', 'table', 'textarea', 'input']) yes('raw', `const a = <${t} />;`);
no('const a = <input type="file" hidden />;');
no('const a = <button />;', 'native/kit.tsx');

for (const s of ['去看 →', '← 返回', '✓', '⚠ 超出', '▾', '×', '🔒 只读', '更多 ›']) { yes('glyph', `const a = <p>${s}</p>;`); yes('glyph', `const a = t('${s}');`); }
yes('glyph', 'const a = <p>{open ? "▾" : "▸"} 名称</p>;');
for (const s of ['甲 → 乙', '设置 › 招聘', '⌘K', '3 × 5', '第 1 行']) { no(`const a = <p>${s}</p>;`); no(`const a = t('${s}');`); }
no('const a = <p>{from} → {to}</p>;'); no('const a = `${from} → ${to}`;'); no("const a = xs.join(' → ');"); no('const a = 1; // 完成 ✓');

yes('legacy', "import { Badge } from '../ui';"); yes('legacy', "import { Badge } from '../../ui';", 'pages/hr/Demo.tsx'); no("import { day } from '../base';"); no("import { Button } from '@/components/ui/button';");
yes('icon', "import { ChevronRight } from 'lucide-react';"); no("import { Users } from 'lucide-react';");
console.log(`check-ui：${n} 项断言全部通过`);
