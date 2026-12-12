// worker 里写给数据库的 SQL 模板（sql`…`、tx`…`）不能夹 // 注释：注释会原样进 SQL，整条语句出错（v1.18.37 的事故）
import { readFileSync, readdirSync } from 'node:fs';
let bad = 0, n = 0;
for (const f of readdirSync('worker/src').filter((x) => x.endsWith('.ts'))) {
  const s = readFileSync('worker/src/' + f, 'utf8');
  for (const m of s.matchAll(/\b(?:sql|tx)`([^`]*)`/g)) {
    n++;
    if (/(^|\n)\s*\/\/|\n\s*--/.test(m[1])) { bad++; console.log('FAIL', f, s.slice(0, m.index).split('\n').length, m[1].slice(0, 120)); }
  }
}
if (bad) process.exit(1);
console.log(`sql-template-comment: ${n} templates checked`);
