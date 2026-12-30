// 投了稿的不误记未按期（0787，#100107）。只用虚构数据。核对：
//   一、升级：先投稿、后设目标，被误记的撤掉（留在改动记录里），真没投的留着
//   二、截止日前 30 天以内投的算；更早的旧稿不算；过了截止日才投的不算；先前的稿（prior）不算
//   三、首页的研究单元任务、待办、每天的核对同一口径；补设目标不补发 30 名义币；0787 可以重跑
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const files = readdirSync('supabase/migrations').sort(), sqlOf = (f) => readFileSync('supabase/migrations/' + f, 'utf8');
const M = files.find((f) => f.startsWith('0787_')) ?? '0787';
for (const f of files.filter((x) => x < M)) await db.exec(sqlOf(f));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, today = '2026-12-29', now = '2026-12-29T10:00:00+08';
const eq = (a, b, ...m) => { assert.deepEqual(a, b, ...m); n++; };
const at = (d, t = '10:00:00') => { today = d; now = `${d}T${t}+08`; };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', today, now]);
const call = async (uid, sql, p = []) => { await ctx(uid); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); await ctx(null); } };
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const raises = async (re, fn) => { let e = null; try { await fn(); } catch (x) { e = x; } assert.ok(e, `应当报错：${re}`); assert.match(e.message, re); n++; };
const A = (await one("insert into app_user(name) values('虚构甲') returning id")).id;
await q("insert into person(name,user_id,status) values('虚构甲',$1,'active')", [A]);
const T = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-D','虚构课题',$1,'big',true,false,'project') returning id", [A])).id;
let k = 0;
// 目标截止日、设目标的时间、投稿：[登记时间, 投稿日, 关系]
const unit = async (due, setAt, ...subs) => {
  const c = `DEMO-D-${++k}`, id = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$1,$2,'paper',$3,true,false,'project') returning id", [c, A, T])).id;
  for (const [im, on, rel] of subs) await q("insert into submission(title,project_id,relation,venue,cycle,status,imported_at,submitted_on,created_by) values('虚构稿件',$1,$2,'虚构会议','2026-12-01','review',$3,$4,$5)", [id, rel ?? 'self', im, on ?? null, A]);
  await q("update project set target_venue = '虚构会议 2027', target_due = $2 where id = $1", [id, due]);
  await q('update project set target_set_at = $2 where id = $1', [id, setAt]);   // 触发器会记成现在，改回要测的时间
  return id;
};
const late = await unit('2026-12-18', '2026-12-16T10:00:00+08', ['2026-12-10T15:00:00+08']);          // 12-10 已投，12-16 才设目标
const none = await unit('2026-12-18', '2026-12-01T10:00:00+08');
const over = await unit('2026-12-18', '2026-12-01T10:00:00+08', ['2026-12-19T00:30:00+08']);
const stale = await unit('2026-12-18', '2026-12-16T10:00:00+08', ['2026-11-18T10:00:00+08']);         // 整 30 天以前的
const early = await unit('2026-12-18', '2026-10-01T10:00:00+08', ['2026-11-01T10:00:00+08']);         // 早投，但在设目标以后
const prior = await unit('2026-12-18', '2026-12-16T10:00:00+08', ['2026-12-10T10:00:00+08', null, 'prior']);
const back = await unit('2026-12-18', '2026-12-16T10:00:00+08', ['2026-12-20T10:00:00+08', '2026-12-17']);   // 投稿日在截止前，登记晚了
await call(null, 'select 1');
const sweep = async () => { await ctx(null); await q('select unit_task_sweep(null)'); };
const missed = async () => (await q("select project_id from unit_task_miss where code = 'ontime'")).map((x) => x.project_id).sort();
await sweep();
eq((await missed()).includes(late), true, '升级前误记');
await db.exec(sqlOf(M));
const real = [none, over, stale, prior].sort();
eq(await missed(), real, '误记的撤掉，真没投的留着');
eq((await q("select 1 from audit_log where entity = 'unit_task_miss' and action = 'DELETE'")).length, 3, '撤掉的留在改动记录里');
await sweep(); eq(await missed(), real, '每天核对不再记回来');
const task = async (u) => (await call(A, "select done, missed from api.unit_task where project_id = $1 and code = 'ontime'", [u]))[0];
for (const u of [late, early, back]) eq(await task(u), { done: true, missed: false });
for (const u of real) eq(await task(u), { done: false, missed: true });
// 后来补登了投稿日的，撤掉
await q("insert into submission(title,project_id,relation,venue,cycle,status,imported_at,submitted_on,created_by) values('虚构稿件',$1,'self','虚构会议','2026-12-01','review','2026-12-28T10:00:00+08','2026-12-15',$2)", [none, A]);
await sweep(); eq((await missed()).includes(none), false);
// 还没到截止日、已经投了的：待办不再催
const soon = await unit('2027-01-10', '2026-12-28T10:00:00+08', ['2026-12-20T10:00:00+08']), wait = await unit('2027-01-10', '2026-12-28T10:00:00+08');
const kinds = (await q("select obj_id from todo_src_u_unit_task where kind = 'unit_task_ontime'")).map((x) => x.obj_id);
eq([kinds.includes(soon), kinds.includes(wait)], [false, true]);
// 奖励条件不变：没有一笔 30 名义币
eq((await one("select count(*)::int c from coin_task_award where code = 'unit_ontime'")).c, 0, '补设目标不补发');
await db.exec(sqlOf(M)); eq((await missed()).length, 3, '可以重跑');
console.log(`ontime-miss: ${n} ok`);
process.exit(0);
