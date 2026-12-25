// 0749 人员名单整批查：与 0748 的旧写法逐字比对。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite(), dir = new URL('../supabase/migrations/', import.meta.url);
let n = 0;
const src = process.env.DEMO_DB ? null : readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
for (const f of src ?? []) if (f < '0749') await db.exec(readFileSync(new URL(f, dir), 'utf8'));
const q = async (s, a) => (await db.query(s, a)).rows;
await db.exec(`set session_replication_role = replica;
  insert into app_user(id, name, role, active) select ('00000000-0000-4000-8000-0000000000' || lpad(g::text, 2, '0'))::uuid, '虚构' || g, case g when 1 then 'director' else 'member' end, g <> 7 from generate_series(1, 9) g;
  insert into person(name, status, rank, user_id, joined_on) select '虚构' || g, (array['active','offroll','left','onboarding','pending','ignored','active'])[1 + g % 7], case when g = 1 then 'director' else 'intern' end,
    case when g < 10 then ('00000000-0000-4000-8000-0000000000' || lpad(g::text, 2, '0'))::uuid end, case when g % 3 > 0 then date '2026-09-01' end from generate_series(1, 40) g;
  insert into project(id, name, code, layer) values ('00000000-0000-4000-9000-000000000001', '课题甲', 'T-1', 'big');
  insert into project(name, code, layer, kind, active, proposed, recruiting, owner_id, parent_id) select '单元' || g, 'U-' || g, 'paper', case g when 9 then 'public' else 'project' end, g <> 8, g = 7, false, ('00000000-0000-4000-8000-00000000000' || (1 + g % 6))::uuid, '00000000-0000-4000-9000-000000000001' from generate_series(1, 9) g;
  insert into project_member(project_id, person_id, user_id, joined_on, left_on) select u.id, p.id, p.user_id, date '2026-10-01', case when length(p.name) % 2 = 0 then date '2026-11-01' end from project u, person p where u.layer = 'paper' and (ascii(right(p.name, 1)) + ascii(right(u.name, 1))) % 4 = 0;
  insert into person_school(person_id, org, dept, role, mentor, start_on, end_on, voided_at, void_note) select p.id, o, '系', r, m, s, e, v, case when v is not null then '记错' end from person p, (values ('武汉大学','phd','甲',date '2025-09-01',null::date,null::timestamptz), ('旧学校','master',null,date '2022-09-01',date '2025-08-31',null), ('记错的','phd',null,date '2025-09-01',null,now())) x(o, r, m, s, e, v) where right(p.name, 1) in ('1','2','3');
  insert into person_school(person_id, org, role) select id, '外地大学', 'teacher' from person where right(name, 1) = '4';
  insert into person_mode(person_id, mode, city, start_on) select id, 'online', '某市', date '2026-01-01' from person where right(name, 1) in ('2','5');
  set session_replication_role = origin;`).catch((e) => { console.error(e.message); process.exit(1); });
const users = [null, ...(await q('select id from app_user order by id')).map((x) => x.id)];
const filters = ['{}', '{"status":"all","limit":500}', '{"status":"ignored"}', '{"unassigned":true}', '{"missing":true}', '{"role":"phd"}', '{"campus":"in"}', '{"mode":"online"}', '{"roster":"off"}', '{"q":"单元3"}', '{"q":"外地"}', '{"unit":"U-2"}', '{"status":"all","limit":5,"offset":7}', '{"status":"left"}'];
const shot = async () => { const out = {}; for (const u of users) for (const f of filters) { await q("select set_config('app.uid', $1, false), set_config('app.role_cache', '', false), set_config('app.perm_cache', '', false)", [u ?? '']); out[`${u} ${f}`] = JSON.stringify((await q('select people_list($1::jsonb) j', [f]))[0].j); } return out; };
const a = await shot();
await db.exec(readFileSync(new URL('0749_people_list_batch.sql', dir), 'utf8'));
await db.exec(readFileSync(new URL('0749_people_list_batch.sql', dir), 'utf8'));   // 重跑不出错
const b = await shot();
for (const k of Object.keys(a)) { assert.equal(b[k], a[k], k); n++; }
const all = JSON.parse(a[`${users[1]} ${filters[1]}`]);
assert.ok(all.rows.length > 25 && all.rows.some((r) => r.units.length > 1) && all.rows.some((r) => r.campus === 'in') && all.rows.some((r) => r.campus === 'out'), '样本里要有多单元、校内、校外的人'); n++;
console.log(`people-list-batch: ${n} 项通过`);
await db.close(); process.exit(0);
