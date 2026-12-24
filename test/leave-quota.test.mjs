// 档案登记离开前须收回接口额度（0306）。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const MIG = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
const db = new PGlite();
for (const f of MIG) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (s, p = []) => (await db.query(s, p)).rows;
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };

await q("select set_config('app.today','2026-12-08',false)");
const u = (await q("insert into app_user(name,role,feishu_union_id) values('虚构离开者','member','on_leavequota1') returning id"))[0].id;
const pid = (await q("insert into person(name,user_id,status,rank) values('虚构离开者',$1,'active','intern') returning id", [u]))[0].id;
const u2 = (await q("insert into app_user(name,role,feishu_union_id) values('虚构无额度','member','on_leavequota2') returning id"))[0].id;
const pid2 = (await q("insert into person(name,user_id,status,rank) values('虚构无额度',$1,'active','intern') returning id", [u2]))[0].id;
const topic = (await q("insert into project(code,name,layer,owner_id) values('P-98','虚构课题','big',$1) returning id", [u]))[0].id;
const unit = (await q("insert into project(code,name,layer,parent_id,owner_id) values('P-98-01','虚构单元','paper',$1,$2) returning id", [topic, u]))[0].id;
await q('insert into project_member(project_id,user_id,joined_on) values($1,$2,$3),($1,$4,$3)', [unit, u, '2026-11-01', u2]);

// 造一笔未收回的接口额度：用 member_holding 的口径（resource kind='api'、allocation 未归还）
const resCols = (await q("select column_name, is_nullable, column_default from information_schema.columns where table_name='resource'")).filter(c => c.is_nullable === 'NO' && !c.column_default).map(c => c.column_name);
ok(resCols.length >= 1, 'resource 表有必填列');
await db.exec("alter table resource disable trigger all; alter table resource_request disable trigger all; alter table resource_allocation disable trigger all");
const fill = async (t, given) => {
  const cols = (await q("select column_name, data_type, udt_name from information_schema.columns where table_name=$1 and is_nullable='NO' and column_default is null", [t]));
  const row = { ...given };
  for (const c of cols) if (!(c.column_name in row)) row[c.column_name] = c.data_type.includes('int') || c.data_type === 'numeric' ? 1 : c.data_type === 'date' ? '2026-12-01' : c.data_type === 'boolean' ? false : c.data_type === 'uuid' ? u : 'x';
  const ks = Object.keys(row);
  return (await q(`insert into ${t}(${ks.join(',')}) values(${ks.map((_, i) => '$' + (i + 1)).join(',')}) returning id`, ks.map(k => row[k])))[0].id;
};
const r = await fill('resource', { kind: 'api' });
const rq = await fill('resource_request', { kind: 'api', project_id: unit, budget_line_id: unit, status: 'fulfilled' });
await fill('resource_allocation', { resource_id: r, request_id: rq, user_id: u, from_date: '2026-12-01' });
await db.exec("alter table resource enable trigger all; alter table resource_request enable trigger all; alter table resource_allocation enable trigger all");
ok((await q('select member_holding($1,$2) h', [unit, u]))[0].h > 0, '造出未收回的额度');

await raises(/项目接口额度尚未收回（P-98-01）/, () => q("with c as materialized (select status_ctx('test')) update person set status='left', left_on='2026-12-08' where id=$1 and (select count(*) from c) = 1", [pid]));
ok((await q('select status from person where id=$1', [pid]))[0].status === 'active', '被拦下，档案仍在岗');
ok((await q('select count(*)::int c from project_member where user_id=$1 and left_on is null', [u]))[0].c === 1, '名单未动');

await q("with c as materialized (select status_ctx('test')) update person set status='left', left_on='2026-12-08' where id=$1 and (select count(*) from c) = 1", [pid2]);
ok((await q('select status from person where id=$1', [pid2]))[0].status === 'left', '没有额度的照常登记离开');

await q("update resource_allocation set returned_on='2026-12-08' where user_id=$1", [u]);
await q("with c as materialized (select status_ctx('test')) update person set status='left', left_on='2026-12-08' where id=$1 and (select count(*) from c) = 1", [pid]);
ok((await q('select status from person where id=$1', [pid]))[0].status === 'left', '收回后可以登记离开');
ok((await q('select count(*)::int c from project_member where user_id=$1 and left_on is null', [u]))[0].c === 0, '离开后名单记离开');

console.log(`leave-quota：${n} 项断言全部通过`);
