// 职责下达对象按人员档案身份判定（0662）：管理员账号但身份不是 Director 的照常下达；身份是 Director 的、长期不在岗的不下。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const user = async (name, rank, role, away = null) => {
  const id = (await q('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, 'phd', 'demo-' + name]))[0].id;
  await q("insert into person(name,user_id,status,kind,rank,away_since) values($1,$2,'active','phd',$3,$4)", [name, id, rank, away]);
  return id;
};
const can = async (u) => (await q('select duty_can($1) as ok', [u]))[0].ok;
let n = 0;
assert.equal(await can(await user('甲', 'researcher', 'director')), true, '管理员账号、身份 Researcher：下达'); n++;
assert.equal(await can(await user('乙', 'rising_star', 'director')), true, '管理员账号、身份 Rising Star：下达'); n++;
assert.equal(await can(await user('丙', 'director', 'director')), false, '身份 Director：不下'); n++;
assert.equal(await can(await user('丁', 'researcher', 'member')), true, '普通账号、身份 Researcher：下达'); n++;
assert.equal(await can(await user('戊', 'researcher', 'member', '2026-12-01')), false, '长期不在岗：不下'); n++;
console.log(`duty-can-admin: ${n} 项通过`);
