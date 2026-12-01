// 按 web/src/terms.ts 的叫法，给数据库里的通知、卡片文字出一个迁移（#204）。只改文字：把各函数现在的定义取出来，
// 旧说法换成新叫法（web/src/terms.ts 的 SQL_PAIRS），原样 create or replace；表和函数名不动。叫法没变的不出任何东西。
// 用法：node scripts/terms-sql.mjs supabase/migrations/02xx_terms.sql
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { SQL_PAIRS, SQL_SKIP } from '../web/src/terms.ts';

const out = process.argv[2];
if (!out) { console.log('用法：node scripts/terms-sql.mjs <要写出的迁移文件>'); process.exit(1); }
const pairs = SQL_PAIRS.filter(([o, w]) => o !== w).sort((a, b) => b[0].length - a[0].length);   // 长的先换
if (!pairs.length) { console.log('叫法都没变，不用出迁移'); process.exit(0); }
const db = new PGlite();
const skip = out.split('/').pop();
for (const f of readdirSync('supabase/migrations').sort()) if (f !== skip) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const like = pairs.map(([o]) => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const rows = (await db.query(`select p.proname, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f' and p.prosrc ~ $1 order by 1`, [like])).rows;
let sql = `-- 叫法统一（#204）：按 web/src/terms.ts 由 scripts/terms-sql.mjs 生成，只改文字。\n-- ${pairs.map(([o, w]) => `${o} → ${w}`).join('；')}\n\n`;
for (const r of rows.filter((x) => !SQL_SKIP.includes(x.proname))) {
  let d = r.d;
  for (const [o, w, fns] of pairs) if (!fns || fns.includes(r.proname)) d = d.split(o).join(w);
  if (d !== r.d) sql += `-- ${r.proname}\n${d.trimEnd()};\n\n`;
}
writeFileSync(out, sql);
console.log(`写出 ${out}：${rows.length} 个函数`);
