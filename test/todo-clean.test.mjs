// 待办只留要本人办的（0803）：作废的通知、更新说明、核对工资不列；岗位的活有人办时不列给中心负责人。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0; const ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite(), files = readdirSync('supabase/migrations').sort(), sqlOf = (f) => readFileSync('supabase/migrations/' + f, 'utf8');
for (const f of files) await db.exec(sqlOf(f));
await db.exec(sqlOf(files.find((f) => f.endsWith('_todo_clean.sql'))));   // 可以重跑
const q = async (s, p = []) => (await db.query(s, p)).rows, one = async (s, p = []) => (await q(s, p))[0];
const D = (await one("insert into app_user(name,role,feishu_open_id) values('虚构主任','director','ou_demoTC1') returning id")).id;
const H = (await one("insert into app_user(name,feishu_open_id) values('虚构人事','ou_demoTC2') returning id")).id;
const mine = async (u, kind) => { await q("select set_config('app.uid',$1,false)", [u]); const r = await one('select count(*)::int c from my_todo_mine() where kind=$1', [kind]); await q("select set_config('app.uid','',false)"); return r.c; };
await q("insert into person(name,status) values('虚构新面孔','pending')");
ok(await mine(D, 'person_pending') === 1, '没有别人能办：照旧列给中心负责人');
const role = await one("select role_id from rbac_role_perm where perm='people.manage' and role_id not in (select role_id from rbac_role_perm where perm='budget.approve') limit 1");
await q('insert into rbac_grant(user_id,role_id,from_date) values($1,$2,app_today()-1)', [H, role.role_id]);
ok((await one("select user_perm($1,'people.manage') v", [H])).v, '人事有权限');
ok(await mine(H, 'person_pending') === 1, '办的人有'); ok(await mine(D, 'person_pending') === 0, '有人能办：中心负责人不列');
ok((await one("select count(*)::int c from my_todo_all where kind='person_pending' and user_id=$1", [D])).c === 1, '来源照旧');
await q('update app_user set active=false where id=$1', [H]); ok(await mine(D, 'person_pending') === 1, '办的人停用了：回到中心负责人');
const back = (reason) => q("insert into notice_return(sender_id,kind,recipient,reason,text) values($1,'failed','虚构甲',$2,$3)", [D, reason, '虚构通知 ' + reason]);
await back('超过 24 小时未发送，已作废'); await back('中心负责人清理积压，已作废'); ok(await mine(D, 'notice_return') === 0, '作废的不列');
await back('飞书返回 230001'); ok(await mine(D, 'notice_return') === 1, '真没送到的照旧列');
const hid = (await one('select todo_hidden($1) v', [D])).v; ok(['f_release_note', 'rank_pay'].every((k) => hid.includes(k)));
ok(!['director_decide', 'petty_approve', 'parallel_accept', 'director_talk'].some((k) => hid.includes(k)), '要决定的都在');
console.log(`待办清理 ${n} 项通过`); process.exit(0);
