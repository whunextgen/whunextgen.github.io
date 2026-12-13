// 集群同步的新单铃声（0593）：新停用单、新申请、名单进出、换得卡时都会响；办结停用单不响，同步程序不会自己叫醒自己。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
let seq = 0;

const ring = async () => (await q('select at, note from cluster_wakeup'))[0];
const user = async (name, role = 'member') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-29',false)", [uid || '']);
  await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); }
};

const own = await user('虚构负责人'), mem = await user('虚构成员'), sync = await user('虚构同步');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='cluster'", [sync]);
const project = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-W','DEMO-W',$1,'big',null,true,false,'project') returning id", [own]))[0].id;

// 只有一行铃声，初始 note 为空
assert.equal((await q('select count(*)::int c from cluster_wakeup'))[0].c, 1); n++;
assert.equal((await ring()).note, ''); n++;

// 换得卡时 → 响
await q('insert into compute_grant(project_id,hours,coins,bought_by) values($1,10,10,$2)', [project, own]);
assert.equal((await ring()).note, 'compute_grant:INSERT'); n++;

// 名单进出 → 响
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-12-01')", [project, mem]);
assert.equal((await ring()).note, 'project_member:INSERT'); n++;
await q("update project_member set left_on='2026-12-05' where project_id=$1 and user_id=$2", [project, mem]);
assert.equal((await ring()).note, 'project_member:UPDATE'); n++;

// 新停用单 → 响
const closeId = (await q("insert into cluster_close(user_id,username,reason) values($1,'demo_mem','成员离开') returning id", [mem]))[0].id;
assert.equal((await ring()).note, 'cluster_close:INSERT'); n++;

// 新开通申请 → 响
await q("insert into cluster_request(user_id,username,ssh_key) values($1,'demo_mem2','ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemo')", [mem]);
assert.equal((await ring()).note, 'cluster_request:INSERT'); n++;

// 同步程序办结停用单 → 不响（否则它自己叫醒自己）
const before = await ring();
await q("update cluster_close set status='done' where id=$1", [closeId]);
assert.deepEqual(await ring(), before); n++;

// 权限：cluster.sync 能读，普通成员读不到
assert.equal((await as(sync, () => q('select * from api.cluster_wakeup'))).length, 1); n++;
assert.equal((await as(mem, () => q('select * from api.cluster_wakeup'))).length, 0); n++;

console.log(`集群铃声：${n} 项`);
