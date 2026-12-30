// 备用金取消（0804）：不能新提、不能批准；驳回、撤回、核销以前的照旧。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite(), files = readdirSync('supabase/migrations').sort(), F = files.find((f) => f.endsWith('_petty_closed.sql')), run = (f) => db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
for (const f of files.filter((x) => x < F)) await run(f);
const one = async (s, p = []) => (await db.query(s, p)).rows[0];
const U = (await one("insert into app_user(name) values('虚构甲') returning id")).id;
// 只看状态能不能变，不看挂在哪个课题、哪一行预算
await db.exec('alter table petty_cash alter column project_id drop not null, alter column budget_line_id drop not null');
const add = (st) => one("insert into petty_cash(requested_by,amount,purpose,status) values($1,100,'虚构',$2) returning id", [U, st]);
const a = (await add('pending')).id, b = (await add('approved')).id, c = (await add('pending')).id;
for (const f of files.filter((x) => x >= F)) await run(f); await run(F);
const set = (id, st) => db.query('update petty_cash set status=$2 where id=$1', [id, st]);
await assert.rejects(add('pending'), /备用金已取消.*支出申请/); await assert.rejects(set(a, 'approved'), /备用金已取消/);
await set(a, 'rejected'); await set(c, 'withdrawn'); await set(b, 'settled');
console.log('备用金取消 5 项通过'); process.exit(0);
