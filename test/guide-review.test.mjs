// 流程改动后同一个 PR 更新指南（0542 q 线）：
//   一、比 guide.tsx 里 GUIDE_MIGRATION 新的迁移文件，须写一行「-- 指南：已同步（…）」或「-- 指南：不涉及（原因）」，或把 GUIDE_MIGRATION 改成新编号；
//   二、指南里的 {p:键} 都能在 api.guide_param 里读到（规则参数、任务发币规则、代币参数），不会显示成原样的键。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

let n = 0;
const guide = readFileSync('web/src/guide.tsx', 'utf8');
const mark = guide.match(/export const GUIDE_MIGRATION = '(\d{4})'/)?.[1];
assert.ok(mark, 'guide.tsx 写明 GUIDE_MIGRATION'); n++;
const files = readdirSync('supabase/migrations').sort();
for (const f of files) {
  const num = f.slice(0, 4);
  if (!/^\d{4}$/.test(num) || num <= mark) continue;
  const s = readFileSync('supabase/migrations/' + f, 'utf8');
  assert.ok(/^-- 指南：(已同步|不涉及)/m.test(s), `${f} 比指南核对到的 ${mark} 新：请在文件里写「-- 指南：已同步（…）」或「-- 指南：不涉及（原因）」，或更新 GUIDE_MIGRATION`); n++;
}

const db = new PGlite();
for (const f of files) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const dir = (await db.query("insert into app_user(name,role) values('虚构中心负责人','director') returning id")).rows[0].id;
await db.query("select set_config('app.uid',$1,false)", [dir]);
await db.exec('set role app_api');
const have = new Set((await db.query('select key from api.guide_param')).rows.map((r) => r.key));
await db.exec('reset role');
for (const k of new Set([...guide.matchAll(/\{p:([\w.]+)\}/g)].map((m) => m[1]))) {
  assert.ok(have.has(k), `指南里的 {p:${k}} 在规则参数里读不到`); n++;
}
console.log(`guide-review: ${n} 项通过`);
