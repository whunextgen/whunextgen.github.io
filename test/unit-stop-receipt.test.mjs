// 停滞暂停要有回执（0675，#411）：中台有 key 而回报「没有 key」不算办成；没办成的每小时重试，用完提醒一次并进待办；
// 单子没人办、对账已暂停、集群没有回执的，超时提醒；恢复同样要回执；资源岗可再登记、可记人工核对。只用虚构数据。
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
const D = await user('虚构中心负责人', null, 'director'), P = await user('虚构负责人'), X = await user('虚构旁人');
const staff = await user('虚构资源岗', 'resource_admin'), S2 = await user('虚构资源岗乙', 'resource_admin'), bot = await user('虚构同步程序', 'cluster');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-US','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
await q("insert into resource(kind,name,unit,unit_key,active) values('api','虚构接口','元',true,true)");
await q('insert into coin_quarter(q_start,total,rate,api_rate,gpu_price,gpu_hours) values (center_quarter($1::date),1000,1,1,1,null)', [today]);
await q("insert into cluster_account(user_id,username,status,source) values($1,'demo_owner','ok','self')", [P]);
const unit = async (code, key = true, hours = true) => {
  const id = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-01','2026-11-01') returning id", [code, P, topic])).id;
  if (key) { await call(staff, "select set_secret('unit',$1,'v1.demoA.demoB','sk-…abcd')", [id]); await call(staff, "select grant_api_quota($1,30,'补记')", [id]);
    for (const o of await q("select id from unit_key_op where project_id=$1 and status='open'", [id])) await call(staff, 'select finish_unit_key_op($1,true,null)', [o.id]); }
  if (hours) await call(staff, "select grant_compute_hours($1,20,'补记')", [id]);
  await q("update unit_key_op set created_at = created_at - interval '1 day' where project_id=$1", [id]);
  return id;
};
const pause = async (u) => { await q("insert into unit_pause(project_id,reason) values($1,'stalled')", [u]); await q("select e_api_provision($1,'停滞')", [u]); };
const open = (u) => one("select id, note from unit_key_op where project_id=$1 and op='quota' and status='open'", [u]);
const st = async (u) => { const r = (await call(staff, 'select want, key_state, cluster_state, key_tries from api.unit_stop where project_id=$1', [u]))[0]; return r && [r.want, r.key_state, r.cluster_state, r.key_tries]; };
const age = (u, h) => q("update unit_stop set since = since - make_interval(hours => $2) where project_id=$1", [u, h]);
const tick = () => sys('select unit_stop_tick() v').then((r) => r[0].v);
const fin = (id, good, note, applied = null) => call(staff, 'select finish_unit_key_op($1,$2,$3,$4)', [id, good, note, applied]);

// ---------- 说明里是不是「没有 key」 ----------
for (const s of ['中台本来没有 key，对账已暂停', '平台上未找到这把 key', '未找到对应的 API key', 'key 不存在', 'No such key', 'API key not found', '无 key']) ok((await one('select unit_key_says_none($1) v', [s])).v, `「${s}」是没有 key`);
for (const s of ['已核对额度上限', '无需调整 key 上限', '已把 key 的上限改为 0.01', null, '没有问题，key 已压到 0.01']) ok(!(await one('select unit_key_says_none($1) v', [s])).v, `「${s}」不是`);

// ---------- 一、回报「没有 key」不算办成；重试三次后提醒一次、进待办 ----------
const A = await unit('DEMO-US-A');
await pause(A);
eq(await st(A), ['pause', 'wait', 'wait', 0], '刚暂停：都在等回执');
await fin((await open(A)).id, true, '中台本来没有 key，对账已暂停');
eq((await one("select status, result from unit_key_op where project_id=$1 order by created_at desc limit 1", [A])), { status: 'failed', result: '中台登记着这个单元的 key，回报却说没有，不算办成：中台本来没有 key，对账已暂停' }, '有 key 却报没有：按没办成记');
eq((await st(A))[1], 'wait', '没有落实');
eq(await said(S2, /没有办成/), 0, '还会自动重试的不逐次发消息');
eq((await todos(staff, 'unit_stop_key')).length + (await todos(staff, 'e_key_failed')).length, 0, '重试期间不进待办');
for (let i = 1; i <= 3; i++) {
  await tick(); const o = await open(A);
  ok(o && o.note.includes(`第 ${i} 次重试`), `第 ${i} 次重新登记`);
  await tick(); eq((await st(A))[3], i, '有未办的单子就不再登记');
  await fin(o.id, false, '平台超时');
}
await tick();
eq(await st(A), ['pause', 'stuck', 'wait', 3], '重试用完：没有落实');
eq(await open(A), undefined, '不再登记');
eq(await said(staff, /「DEMO-US-A」.*API key 的上限还没有落实：重试 3 次仍没有办成：平台超时。中台没有登记这把 key 的平台编号/), 1, '提醒资源岗');
eq((await todos(staff, 'unit_stop_key')).map((t) => t.link), ['#/resource/api'], '进资源岗待办');
await tick(); eq(await said(staff, /上限还没有落实/), 1, '只提醒一次');
eq((await todos(P, 'unit_stop_key')).length, 0, '不进负责人的待办');
// 再登记：次数从头计；报的上限高于 0.01 的不算
await raises(/需要权限|不能执行/, () => call(X, "select unit_stop_act($1,'key','retry',null)", [A]));
await call(staff, "select unit_stop_act($1,'key','retry',null)", [A]);
eq((await st(A)).slice(1, 4), ['wait', 'wait', 0], '重新要求后从头计');
await fin((await open(A)).id, true, '已核对额度上限', 30);
eq((await st(A))[1], 'wait', '平台上仍是 30 的不算');
await tick(); await fin((await open(A)).id, true, '已核对额度上限', 0.01);
eq((await st(A))[1], 'done', '压到 0.01 才算落实');
eq((await todos(staff, 'unit_stop_key')).length, 0, '落实后待办消失');
const t0 = (await st(A))[3]; await tick(); eq([(await st(A))[3], await open(A)], [t0, undefined], '落实后不再登记');

// ---------- 二、集群：回执 ----------
let cq = (await call(bot, 'select ack_due, paused, cluster_users from api.cluster_quota where project_id=$1', [A]))[0];
eq([cq.ack_due, cq.paused, cq.cluster_users], [true, true, []], '同步程序看得到中台在等回执');
await q("update cluster_wakeup set at = '2020-01-01' where id=1"); await tick();
ok((await one("select at > '2026-01-01' v from cluster_wakeup where id=1")).v, '等回执期间每小时响铃');
eq(await said(staff, /没有收到集群的回执/), 0, '没到时限不提醒');
await age(A, 3); await tick(); await tick();
eq([(await st(A))[2], await said(staff, /「DEMO-US-A」.*没有收到集群的回执/), (await todos(staff, 'unit_stop_cluster')).length], ['stuck', 1, 1], '超时：提醒一次、进待办');
await call(bot, 'select ack_cluster_quota($1,20,true,null)', [A]);
eq((await st(A))[2], 'done', '旧程序不带 attached 的回执也收');
eq((await todos(staff, 'unit_stop_cluster')).length, 0, '有回执后待办消失');
const B = await unit('DEMO-US-B'); await pause(B);
await call(bot, 'select ack_cluster_quota($1,20,true,null,1)', [B]);
eq((await st(B))[2], 'wait', '还挂着 1 个账号的不算撤下');
await call(bot, "select ack_cluster_quota($1,20,false,'撤下失败',null)", [B]);
eq((await st(B))[2], 'wait', '没执行成的不算');
await call(bot, 'select ack_cluster_quota($1,20,true,null,0)', [B]);
eq((await st(B))[2], 'done', '一个也不挂才算');
eq((await call(bot, 'select ack_due from api.cluster_quota where project_id=$1', [B]))[0].ack_due, false, '不再等');

// ---------- 三、单子没人办、对账已暂停、人工核对 ----------
await q("update unit_key_op set created_at = created_at - interval '7 hours' where project_id=$1 and status='open'", [B]); await age(B, 7); await tick();
eq([(await st(B))[1], await said(staff, /「DEMO-US-B」.*超过 6 小时还没有办/)], ['stuck', 1], '没人办的单子也提醒');
await raises(/请写明核对的结果/, () => call(staff, "select unit_stop_act($1,'key','checked',null)", [B]));
await call(staff, "select unit_stop_act($1,'key','checked','平台上已是 0.01')", [B]);
eq((await st(B))[1], 'done', '人工核对后不再等');
const C = await unit('DEMO-US-C'); await q('insert into unit_key_off(project_id) values($1)', [C]); await pause(C); await age(C, 7); await tick();
eq([(await st(C))[1], await said(staff, /「DEMO-US-C」.*对账已暂停/)], ['stuck', 1], '对账已暂停的提醒去平台核对');
await raises(/对账已暂停/, () => call(staff, "select unit_stop_act($1,'key','retry',null)", [C]));

// ---------- 四、恢复同样要回执；没有 key、没有卡时的不涉及；结束的清掉 ----------
await q('delete from unit_pause where project_id=$1', [A]); await q("select e_api_provision($1,'恢复')", [A]);
eq(await st(A), ['resume', 'wait', 'wait', 0], '恢复重新等回执');
await call(bot, 'select ack_cluster_quota($1,20,true,null,0)', [A]); eq((await st(A))[2], 'wait', '恢复后一个也没挂上的不算');
await call(bot, 'select ack_cluster_quota($1,20,true,null,1)', [A]); await fin((await open(A)).id, true, '已核对额度上限', 30);
eq((await st(A)).slice(1, 3), ['done', 'done'], '恢复落实');
const E = await unit('DEMO-US-E', false, false); await pause(E); await age(E, 48); await tick();
eq((await st(E)).slice(1, 3), ['na', 'na'], '没有 key、没有卡时的不涉及');
await q('update project set active=false where id=$1', [E]); await tick();
eq((await one('select count(*)::int c from unit_stop where project_id=$1', [E])).c, 0, '结束的清掉');
eq((await call(X, 'select * from api.unit_stop')).length, 0, '旁人看不到');
await raises(/当前角色不能|permission denied/, () => call(X, 'select unit_stop_tick()'));
// 暂停之外的调额度单没办成，照旧通知、进原来的待办
const F = await unit('DEMO-US-F'); await call(staff, "select grant_api_quota($1,5,'补记')", [F]); await fin((await open(F)).id, false, '平台报错');
ok(await said(S2, /「DEMO-US-F」的 key 操作.*没有办成/) >= 1, '平时的失败照旧通知');
// 定时任务里有这一步
eq((await one("select 'unit_stop_tick' = any (cron_hourly_sql()) a, 'unit_stop_tick' = any (cron_sql_steps()) b")), { a: true, b: true }, '挂进每小时');
eq((await call(null, "select cron_tick_one('unit_stop_tick') r"))[0].r.ok, true, 'cron_tick_one 能办');
console.log(`unit-stop-receipt：${n} 条断言通过`);
process.exit(0);
