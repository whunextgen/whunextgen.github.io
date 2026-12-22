// 已经投了稿的不再显示未按期（0678，反馈 100107）；研究单元申请的附件（0679，反馈 100104）。只用虚构数据。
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
const D = await user('虚构中心负责人', null, 'director', 'pi'), L = await user('虚构课题负责人', null, 'member', 'pi');
const P = await user('虚构负责人'), X = await user('虚构旁人'), V = await user('虚构表决人');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-OT','虚构课题',$1,'big',true,false,'project') returning id", [L])).id;
let k = 0;
const unit = async (due, setAt) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at,target_venue,target_due,target_set_at) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-01','2026-11-01','ACL 2027',$4,$5) returning id", [`DEMO-OT-${++k}`, P, topic, due, setAt])).id;
const sub = async (u, imported, on = null, rel = 'self', prev = null) => (await one("insert into submission(project_id,relation,venue,cycle,forum,title,created_by,imported_at,submitted_on,prev_id) values($1,$2,'ACL','2026-12-01',$3,'虚构论文',$4,$5,$6,$7) returning id", [u, rel, `demo-ot-${++seq}`, P, imported, on, prev])).id;
const task = async (u) => { const r = (await call(P, "select done, missed from api.unit_task where project_id=$1 and code='ontime'", [u]))[0]; return r && [r.done, r.missed]; };
const miss = async (u) => (await one('select count(*)::int c from unit_task_miss where project_id=$1', [u])).c;
const DUE = '2027-01-10', SET = '2026-12-20T10:00:00+08:00';
await ctx(null);

// ---------- 一、按期投稿 ----------
const none = await unit(DUE, SET);
await sys('select unit_task_sweep(null)');
eq([await task(none), await miss(none)], [[false, true], 1], '没投的：未按期');
const a = await unit(DUE, SET); await sub(a, '2027-01-10T23:30:00+08:00');
eq(await task(a), [true, false], '截止日当天（北京时间）登记的算按期');
const b = await unit(DUE, SET); await sub(b, '2026-12-01T10:00:00+08:00');
eq(await task(b), [true, false], '先登记投稿、后填截止日，还在审的：算已投');
const c = await unit(DUE, SET); await sys('select unit_task_sweep(null)'); eq(await miss(c), 1, '前提：已记未按期');
await sub(c, '2027-01-15T10:00:00+08:00', '2027-01-08'); await sys('select unit_task_sweep(null)');
eq([await task(c), await miss(c)], [[true, false], 0], '补登的，投稿日期在截止日前：改回按期，去掉记录');
const d = await unit(DUE, SET); await sub(d, '2027-01-12T10:00:00+08:00', '2027-01-11');
eq(await task(d), [false, true], '截止日之后才投的仍是未按期');
const e = await unit(DUE, SET); await sub(e, '2026-12-25T10:00:00+08:00', null, 'prior');
eq(await task(e), [false, true], '前作不算');
const f = await unit(DUE, SET); const fs = await sub(f, '2026-11-25T10:00:00+08:00', '2026-11-20');
await q("insert into milestone(project_id,kind,on_date,submission_id,relation,created_by) values($1,'reject','2026-12-15',$2,'self',$3)", [f, fs, P]);
eq(await task(f), [false, true], '上一轮已被拒、没有再投的，不算这个目标的投稿');
const g = await unit(DUE, SET); await q("insert into milestone(project_id,kind,on_date,relation,created_by) values($1,'submit','2027-01-09','self',$2)", [g, P]);
eq(await task(g), [true, false], '只在里程碑里打了投稿点的也算');
eq((await q("select 1 from coin_task_award where code='unit_ontime' and source_key in (select id::text from submission where project_id = any($1::uuid[]))", [[c]])).length, 0, '显示改了，名义币的规矩不变');

// ---------- 二、申请的附件 ----------
const T = 'DemoFileTok';
const U = (await call(P, "select propose_unit(null,$1,'虚构任务中的推理失败模式',null,null,'虚构说明',null) v", [topic]))[0].v;
const save = (uid, u, name, kind, size) => call(uid, 'select unit_file_save($1,$2,$3,$4,$5) v', [u, `${T}${String(++seq).padStart(4, '0')}`, name, kind, size]).then((r) => r[0].v);
const F = await save(P, U, '虚构开题.pdf', 'pdf', 1000);
await raises(/由申请人/, () => save(L, U, 'x.pdf', 'pdf', 1000)); await raises(/由申请人/, () => save(X, U, 'x.pdf', 'pdf', 1000));
await raises(/只收 PDF、PNG、JPG/, () => save(P, U, 'x.docx', 'docx', 1000));
await raises(/PDF 不超过 50MB/, () => save(P, U, 'x.pdf', 'pdf', 50 * 1024 * 1024 + 1));
await raises(/图片不超过 20MB/, () => save(P, U, 'x.png', 'png', 20 * 1024 * 1024 + 1));
const see = async (uid, u) => [(await call(uid, 'select id from api.unit_apply_file where project_id=$1', [u])).length, (await call(uid, 'select * from unit_file_get($1)', [F])).length];
await db.exec('create or replace function pg_temp.noop() returns void language sql as $$ select $$');
eq([await see(P, U), await see(L, U), await see(D, U)], [[1, 1], [1, 1], [1, 1]], '申请人、课题负责人、中心负责人看得到');
await q("update person set rank='assistant' where user_id=$1", [X]);
eq(await see(X, U), [0, 0], '看不到申请的人看不到附件');
eq((await call(V, 'select council_voter(app_uid()) v').catch(() => q('select council_voter($1) v', [V])))[0].v, (await see(V, U))[0] === 1, '有表决权的看得到');
ok(!(await q("select column_name c from information_schema.columns where table_schema='api' and table_name='unit_apply_file'")).some((r) => /token/.test(r.c)), '视图不给云空间的文件编号');
for (let i = 0; i < 9; i++) await save(P, U, `图${i}.png`, 'png', 1000);
await raises(/至多附 10 个/, () => save(P, U, '多.png', 'png', 1000));
await raises(/./, () => call(L, 'select unit_file_delete($1)', [F]));
const tok = (await one('select file_token t from unit_apply_file where id=$1', [F])).t;
await call(P, 'select unit_file_delete($1)', [F]);
eq([(await q('select 1 from unit_apply_file_drop where file_token=$1', [tok])).length, (await q('select 1 from snapshot_pdf_retire')).length], [1, 0], '删掉的排队从云空间删，不挪到全员可读的「已替换」');
eq((await call(null, 'select * from unit_file_drop_take()')).map((r) => r.file_token), [tok], '定时任务取到');
await call(null, 'select unit_file_drop_done($1)', [tok]);
await raises(/当前角色不能/, () => call(P, 'select * from unit_file_drop_take()'));
eq((await call(null, "select drive_folder_claim('drive_apply','DemoFolder01') t"))[0].t, 'DemoFolder01', '单独的文件夹');
// 表决中：能加不能删
const W = (await call(L, "select propose_unit(null,$1,'虚构场景中的工具误用',null,null,'虚构说明',null) v", [topic]))[0].v;
eq((await q("select status from motion where ref_kind='unit' and ref_id=$1", [W])).map((r) => r.status), ['voting'], '前提：提交即表决');
const G = await save(L, W, '虚构图.png', 'png', 1000);
await raises(/只能加，不能删/, () => call(L, 'select unit_file_delete($1)', [G]));
// 成立后随申请公开，不能再加
await q('update project set proposed=false, checked_at=now() where id=$1', [W]);
eq((await call(X, 'select id, can_delete from api.unit_apply_file where project_id=$1', [W])), [{ id: G, can_delete: false }], '成立后中心成员都看得到');
await raises(/由申请人在研究单元成立以前/, () => save(L, W, 'y.png', 'png', 1000));
// 撤回申请：文件一并挪走
await call(P, 'select withdraw_unit($1)', [U]);
eq([(await q('select 1 from unit_apply_file where project_id=$1', [U])).length, (await one('select count(*)::int c from unit_apply_file_drop')).c], [0, 9], '撤回后文件一并删');
eq((await call(null, 'select * from api.unit_apply_file')).length, 0, '未登录看不到');
console.log(`unit-ontime-files：${n} 条断言通过`);
process.exit(0);
