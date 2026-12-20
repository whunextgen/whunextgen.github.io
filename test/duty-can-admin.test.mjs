// 职责下达对象按人员档案身份判定（0662）；研究单元改名任务（0663）：管理员账号但身份不是 Director 的照常下达；身份是 Director 的、长期不在岗的不下。只用虚构数据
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

// 改名任务（0663）：名字不合规矩时未完成，改成合规的名字后自动完成；单元停用则不再成立
const owner = await user('己', 'researcher', 'member');
const T = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-RN','虚构课题',$1,'big',true,false,'project') returning id", [owner]))[0].id;
const U = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-RN-01','毕业论文',$1,'paper',$2,true,false,'project') returning id", [owner, T]))[0].id;
const item = async (code) => (await q("insert into director_task_item(task_id,key,user_id,project_id,obj_id,due_at) select id,$2::text,$1,$2::uuid,$2::uuid,now()+interval '3 days' from director_task where code=$3 returning id", [owner, U, code]))[0].id;
const ru = await item('duty_unit_rename');
assert.equal((await q('select dtask_item_done($1) d', [ru]))[0].d, null, '名字不合规矩：未完成'); n++;
await q("update project set name='评测参考答案的来源审计与泄漏检验' where id=$1", [U]);
assert.notEqual((await q('select dtask_item_done($1) d', [ru]))[0].d, null, '改成合规的名字：自动完成'); n++;
assert.equal((await q('select dtask_item_valid($1) v', [ru]))[0].v, true, '单元在用：成立'); n++;
await q('update project set active=false where id=$1', [U]);
assert.equal((await q('select dtask_item_valid($1) v', [ru]))[0].v, false, '单元停用：不再成立'); n++;
console.log(`duty-can-admin: ${n} 项通过`);
