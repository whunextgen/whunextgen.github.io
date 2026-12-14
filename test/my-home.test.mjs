// 个人首页「结算」（0617）：api.coin_task_award 的 project_id 从发放记录读出研究单元；其他来源为空；本人只看本人的。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const u1 = (await q("insert into app_user(name,role,feishu_open_id) values('虚构成员甲','member','demo-a') returning id"))[0].id;
const u2 = (await q("insert into app_user(name,role,feishu_open_id) values('虚构成员乙','member','demo-b') returning id"))[0].id;
const pid = '11111111-2222-3333-4444-555555555555';
await q(`insert into coin_task_award(user_id, code, source_key, amount, q_start) values
  ($1,'biweekly',$3 || ':2026-12-07',10,'2026-10-01'), ($1,'snapshot',$3 || ':2026-12-07',10,'2026-10-01'),
  ($1,'daily','2026-12-08',2,'2026-10-01'), ($2,'daily','2026-12-08',2,'2026-10-01')`, [u1, u2, pid]);
await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [u1]);
await db.exec('set role app_api');
const rows = await q('select code, project_id from api.coin_task_award order by code');
await db.exec('reset role');
assert.equal(rows.length, 3, '只看本人的'); n++;
assert.deepEqual(rows.map((r) => [r.code, r.project_id]), [['biweekly', pid], ['daily', null], ['snapshot', pid]]); n++;
console.log(`my-home: ${n} 项通过`);
