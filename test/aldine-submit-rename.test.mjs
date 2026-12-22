// 从 Aldine 交阶段稿时当场记下提交、已能打开项目的不再让负责人去加（0676，反馈 100105）；
// 申请中的研究单元由申请人改名，同意、投票不动，议题标题跟着改（0677，反馈 100106、100109）。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0, today = '2027-01-20';
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', today, `${today}T10:00:00+08:00`]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = async (sql, p = []) => { await ctx(null); return q(sql, p); };
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
const raises = async (re, fn, msg) => { let e; try { await fn(); } catch (x) { e = x; } assert.ok(e, 'no error: ' + (msg ?? re)); assert.match(e.message, re, msg); n++; };
const said = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id=$1", [uid])).filter((r) => re.test(r.t ?? '')).length;
const user = async (name, rbac = null, role = 'member', rank = 'researcher') => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-tk-${++seq}`])).id;
  if (rbac) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, rbac]);
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const todos = async (uid, kind) => { await ctx(null); return q('select title, link from my_todo_all where user_id = $1 and kind = $2', [uid, kind]); };
await ctx(null);
const H = (c) => c.repeat(40);
const D = await user('虚构中心负责人', null, 'director', 'pi'), L = await user('虚构课题负责人', null, 'member', 'pi');
const P = await user('虚构负责人'), M = await user('虚构成员'), N = await user('虚构新成员');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-AC','虚构课题',$1,'big',true,false,'project') returning id", [L])).id;
const unit = async (code, aldine) => {
  const id = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at,aldine_project_id) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-01','2026-11-01',$4) returning id", [code, P, topic, aldine])).id;
  await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-10-01')", [id, M]);
  return id;
};
await db.exec("update path_param set value = 'true'::jsonb where key = 'aldine_watch_on'");
const commits = async (u) => (await one('select count(*)::int c from aldine_commit_seen where unit_id=$1', [u])).c;
const submit = (u, uid, aldine, hash, file) => call(uid, 'select save_aldine_snapshot($1,$2,$3,$4,1000,null,null)', [u, aldine, hash, file]);
const log = (h, date, author) => ({ hash: h, date, author, message: '改引言' });

// ---------- 一、提交当场记下 ----------
const U = await unit('DEMO-AC-01', 'democommit1');
eq((await sys('select unit_id from aldine_watch_list()')).length, 1, '前提：巡检该读');
await sys("select aldine_watch_save($1,'democommit1','[]'::jsonb,null)", [U]);
eq((await sys('select unit_id from aldine_watch_list()')).length, 0, '读过的 20 小时内不再读');
await q("update aldine_watch set checked_at = now() - interval '1 hour'");
await submit(U, M, 'democommit1', H('a'), 'DemoFile0001');
eq((await sys('select unit_id from aldine_watch_list()')).map((r) => r.unit_id), [U], '交了稿、那个版本没记下的，下一轮就读');
const put = (u, a, rows) => call(null, 'select aldine_commits_put($1,$2,$3::jsonb) v', [u, a, JSON.stringify(rows)]).then((r) => r[0].v);
const rows = [log(H('a'), '2027-01-20T01:00:00Z', '虚构成员'), log(H('b'), '2027-01-19T01:00:00Z', '路人'), log(H('c'), '2026-10-01T01:00:00Z', '虚构成员'), log('zz', 'x', '虚构成员')];
eq(await put(U, 'democommit1', rows), 2, '记上一期以来的，旧的和坏的跳过');
eq([await commits(U), await put(U, 'democommit1', rows)], [2, 0], '再记不重复');
eq((await one('select user_id from aldine_commit_seen where hash=$1', [H('a')])).user_id, M, '对到人');
eq(await put(U, 'otherproject', [log(H('d'), '2027-01-20T01:00:00Z', '虚构成员')]), 0, '不是绑定的项目不记');
eq((await call(P, 'select commits from api.unit_progress where project_id=$1', [U]))[0].commits, 2, '本期推进当场不再是 0');
eq((await sys('select unit_id from aldine_watch_list()')).length, 0, '记下了就不用提前读');
await raises(/当前角色不能|permission denied/, () => call(M, "select aldine_commits_put($1,'democommit1','[]'::jsonb)", [U]));

// ---------- 二、共享：已能打开的不排、不通知 ----------
const queue = (k, u, uid) => sys('select aldine_queue($1,$2,$3) v', [k, u, uid]);
const adds = async (uid) => (await q("select status from aldine_op where kind='share_add' and user_id=$1 order by id", [uid])).map((r) => r.status);
await q("delete from aldine_op where kind='share_add'");
await queue('share_add', U, M); eq(await adds(M), [], '交过稿的成员不再排');
await queue('share_add', U, N); eq(await adds(N), ['pending'], '没有记录的照旧排');
const op = (await one("select id from aldine_op where user_id=$1 and kind='share_add'", [N])).id;
await sys("select aldine_op_done($1,false,null,'Aldine 没有共享接口',true)", [op]);
eq([await adds(N), await said(P, /虚构新成员/) > 0, (await todos(P, 'c_aldine_share')).length > 0 || (await q("select 1 from todo_src_c_aldine_share where user_id=$1", [P])).length > 0], [['failed'], true, true], '真的加不上：照旧通知负责人、进待办');
await q("insert into aldine_access(aldine,user_id) values('democommit1',$1)", [N]);
eq((await q('select 1 from todo_src_c_aldine_share where user_id=$1', [P])).length, 0, '后来看得出他能打开：待办消失');
// 排的时候还不知道、办的时候已知道的：作废，不通知
const V = await unit('DEMO-AC-02', 'democommit2');
await q("insert into aldine_op(kind,unit_id,user_id,status) select 'share_add',$1,$2,'pending' where not exists (select 1 from aldine_op where unit_id=$1 and user_id=$2 and kind='share_add')", [V, M]);
await q("insert into aldine_watch(unit_id,aldine,ok_at,owner_name) values($1,'democommit2',now(),'虚构成员')", [V]);
const m0 = await said(P, /虚构成员/);
await sys("select aldine_op_done(id,false,null,'没有共享接口',true) from aldine_op where unit_id=$1 and user_id=$2 and kind='share_add'", [V, M]);
eq([(await q("select status from aldine_op where unit_id=$1 and user_id=$2 and kind='share_add'", [V, M]))[0].status, await said(P, /虚构成员/)], ['skipped', m0], '项目就是他建的：作废，不通知负责人');
// 之后移出过的，重新要加
await q("insert into aldine_op(kind,unit_id,user_id,status,updated_at) values('share_remove',$1,$2,'done','2027-02-01')", [U, M]);
eq((await one('select aldine_has_access($1,$2) v', [U, M])).v, false, '移出过的不再当作能打开');

// ---------- 三、负责人打不开、成员交过稿的，不解除绑定 ----------
await q("update aldine_access set at = now() where user_id=$1", [N]);
for (let i = 0; i < 4; i++) { await q("update aldine_watch set checked_at = now() - interval '2 days', miss_since = now() - interval '9 days' where unit_id=$1", [U]).catch(() => null); await sys("select aldine_watch_miss($1,'democommit1',403,'Forbidden')", [U]); }
eq((await one('select aldine_project_id a from project where id=$1', [U])).a, 'democommit1', '绑定还在');
eq(await said(P, /你在 Aldine 上打不开研究单元「DEMO-AC-01」绑定的项目/), 1, '告诉负责人一次');
for (let i = 0; i < 4; i++) await sys("select aldine_watch_miss($1,'democommit2',404,'not found')", [V]);
eq((await one('select aldine_project_id a from project where id=$1', [V])).a, null, '没人交过稿的照旧解除');

// ---------- 四、申请中的改名 ----------
const X = await user('虚构旁人');
const A = (await call(P, "select propose_unit(null,$1,'虚构任务中的推理失败模式',null,null,'虚构说明',null) v", [topic]))[0].v;
await raises(/由申请人改名/, () => call(L, 'select rename_project($1,$2)', [A, '虚构任务中的规划失败模式']));
await raises(/./, () => call(X, 'select rename_project($1,$2)', [A, '虚构任务中的规划失败模式']));
await raises(/不符合命名规矩/, () => call(P, "select rename_project($1,'综述')", [A]), '命名规矩照查');
const A2 = (await call(P, "select propose_unit(null,$1,'长程任务里的记忆衰减',null,null,'虚构说明',null) v", [topic]))[0].v;
await raises(/已有同名研究单元/, () => call(P, "select rename_project($1,'长程任务里的记忆衰减')", [A]));
ok(!!A2, '另一份申请');
await call(P, "select rename_project($1,'虚构任务中的规划失败模式')", [A]);
eq((await one('select name, proposed from project where id=$1', [A])), { name: '虚构任务中的规划失败模式', proposed: true }, '待同意时改名');
// 课题负责人自己申请的，提交即表决：表决中也能改，票和同意不动
const B = (await call(L, "select propose_unit(null,$1,'虚构场景中的工具误用',null,null,'虚构说明',null) v", [topic]))[0].v;
const mot = () => one("select id, title, body, status, (select count(*)::int from motion m2 where m2.ref_id = m.ref_id) c from motion m where ref_kind='unit' and ref_id=$1 order by created_at desc limit 1", [B]);
const m1 = await mot(); const ok1 = (await one('select parent_ok_at from project where id=$1', [B])).parent_ok_at;
await call(L, "select rename_project($1,'虚构场景中的工具误用归因')", [B]);
const m2 = await mot();
eq([m2.id, m2.status, m2.c, m2.title], [m1.id, m1.status, m1.c, '成立研究单元「虚构场景中的工具误用归因」'], `议题照旧（${m1.status}），标题跟着改`);
ok(m2.body.startsWith('研究单元申请：虚构场景中的工具误用归因\n') && m2.body.includes('由「虚构场景中的工具误用」改为「虚构场景中的工具误用归因」'), '正文写明由什么改来');
eq(String((await one('select parent_ok_at from project where id=$1', [B])).parent_ok_at), String(ok1), '课题负责人的同意还在');
eq((await one("select count(*)::int c from object_event where obj_id=$1 and event='renamed'", [B])).c, 1, '记入动态');
await raises(/尚未成立|名称由负责人修改/, async () => { const t = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-AD','虚构新课题',$1,'big',true,true,'project') returning id", [P])).id; await call(P, "select rename_project($1,'虚构新课题改名')", [t]); }, '待立项的课题照旧不走这里');
console.log(`aldine-submit-rename：${n} 条断言通过`);
process.exit(0);
