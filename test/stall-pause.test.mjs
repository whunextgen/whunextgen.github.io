// 停滞的研究单元暂停兑换、GPU 和 API（0637）：四个兑换入口都拦、直接加不拦；unit_pause_sync 把停滞的记进 unit_pause，
// api.cluster_quota 的 cluster_users 为空、paused 为真；api.unit_key_op 的 api_quota 压到 0.01 并登记调额度单；私信负责人；
// 本期三项做齐后自动恢复，各项还原。只用虚构人员和虚构数额。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2026-11-23'::date) where key = 'daily_from'");
await db.exec("update path_param set value = 'true' where key = 'stall_pause_on'");   // 0705 起默认关，这里测打开时的行为
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0, hashN = 0;
const TODAY = '2027-01-20';
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', TODAY, `${TODAY}T10:00:00+08:00`]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = (sql, p = []) => as(null, () => q(sql, p));
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
const raises = async (re, fn, msg) => { try { await fn(); assert.fail('no error: ' + msg); } catch (e) { assert.match(e.message, re, msg); n++; } };
const said = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id=$1", [uid])).some((r) => re.test(r.t ?? ''));
const user = async (name, rbac = null, appRole = 'member') => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, appRole, `demo-stall-${++seq}`])).id;
  if (rbac) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, rbac]);
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};
await ctx(null);

const D = await user('虚构中心负责人', null, 'director');
const P = await user('虚构负责人'), M = await user('虚构成员');
const staff = await user('虚构资源岗', 'resource_admin');
const bot = await user('虚构同步程序', 'cluster');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-SP','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const unit = async (code) => {
  const id = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at,aldine_project_id) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-01','2026-11-01',$4) returning id",
    [code, P, topic, code.toLowerCase().replace(/[^a-z0-9]/g, '')])).id;
  await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-10-01')", [id, M]);
  return id;
};
const bw = (u, per) => q("insert into biweekly_report(project_id,period_start,stage,question,done,changed_judgment,division,next_plan,submitted_by) values($1,$2,'idea','问','做','变','分','下',$3) on conflict do nothing", [u, per, P]);
const commit = (u, at) => q("insert into aldine_commit_seen(unit_id,hash,aldine,committed_at,author) select $1,$2,aldine_project_id,$3,'虚构负责人' from project where id = $1", [u, (++hashN).toString(16).padStart(40, 'd'), at]);
const stall = async (u) => (await one('select unit_stall($1) s', [u])).s;

// 本期 01-18；最近结束的一期 01-04。S 在 01-04 一期什么都没有（停滞），A 两期都满足（有推进）
const S = await unit('DEMO-SP-S'), A = await unit('DEMO-SP-A');
for (const u of [S, A]) { await bw(u, '2026-12-21'); await commit(u, '2026-12-22T10:00:00+08:00'); }
await bw(A, '2027-01-04'); await commit(A, '2027-01-05T10:00:00+08:00'); await bw(A, '2027-01-18');   // 本期也登了（0643：漏登本期即停滞）
eq([await stall(S), await stall(A)], ['stalled', 'active'], '前提：S 停滞，A 有推进');

// 兑换的前提：本季度兑换数、标价、名义币、实际币、key 所在接口资源、已核对的集群账号
await q('insert into coin_quarter(q_start,total,rate,api_rate,gpu_price,gpu_hours) values (center_quarter($1::date),1000,1,1,1,null)', [TODAY]);
await q("insert into token_param(key,value) values('price','1') on conflict (key) do update set value='1'");
for (const u of [S, A]) await q("insert into unit_coin(project_id,kind,amount,user_id,remain,expires_on) values($1,'invest',200,$2,200,'2027-01-31')", [u, P]);
await q("insert into coin_ledger(user_id,kind,amount,remain,project_id,level) values($1,'mint',50,50,$2,1)", [M, S]);
await q("insert into resource(kind,name,unit,unit_key,active) values('api','虚构接口','元',true,true)");
await q("insert into cluster_account(user_id,username,status,source) values($1,'demo_owner','ok','self'),($2,'demo_member','ok','self')", [P, M]);

// S 先有 key 和额度：资源岗存 key、直接加额度（直接加不拦）、机器人办结调额度单
await call(staff, "select set_secret('unit',$1,'v1.demoA.demoB','sk-…abcd')", [S]);
await call(staff, "select set_unit_key_id($1,'key-demo-s')", [S]);
await call(staff, "select grant_api_quota($1,30,'补记')", [S]);
ok(true, '停滞的研究单元仍可直接加 API 额度');
await call(staff, "select grant_compute_hours($1,20,'补记')", [S]);
ok(true, '停滞的研究单元仍可直接加卡时');
const op0 = await one("select id from unit_key_op where project_id=$1 and op='quota' and status='open'", [S]);
await call(staff, 'select finish_unit_key_op($1,true,null)', [op0.id]);

// ---------- 一、四个兑换入口都拦 ----------
const STALL = /研究单元「DEMO-SP-S」已停滞，暂停兑换 GPU 卡时和 API 额度；本期三项推进（双周表、Aldine 提交、专题会讨论）做齐即恢复/;
await raises(STALL, () => call(P, 'select buy_compute($1,5)', [S]), '名义币换卡时');
await raises(STALL, () => call(P, 'select buy_api_quota($1,5)', [S]), '名义币换 API 额度');
await raises(STALL, () => call(M, 'select buy_compute_real($1,5)', [S]), '实际币换卡时');
await raises(STALL, () => call(M, 'select buy_api_quota_real($1,5)', [S]), '实际币换 API 额度');
await raises(STALL, () => call(D, 'select buy_compute($1,5)', [S]), '中心负责人代办也拦');
await call(P, 'select buy_compute($1,5)', [A]);
ok(true, '有推进的研究单元照常兑换');

// ---------- 二、同步：暂停 ----------
eq((await sys('select unit_pause_sync() v'))[0].v, 1, '一个研究单元转为暂停');
const pz = await one('select reason from unit_pause where project_id=$1', [S]);
eq(pz?.reason, 'stalled', 'unit_pause 记下停滞');
eq((await one('select count(*)::int c from unit_pause where project_id=$1', [A])).c, 0, '有推进的不暂停');
let cq = (await call(bot, 'select * from api.cluster_quota where project_id=$1', [S]))[0];
eq([cq.cluster_users, cq.paused, Number(cq.granted_hours)], [[], true, 20], '停滞：cluster_users 为空、paused 为真，已换得的卡时不扣');
const cqa = (await call(bot, 'select * from api.cluster_quota where project_id=$1', [A]))[0];
eq([cqa.cluster_users, cqa.paused], [['demo_member', 'demo_owner'], false], '有推进的名单照旧');
const cols = (await q("select column_name from information_schema.columns where table_schema='api' and table_name='cluster_quota' order by ordinal_position")).map((r) => r.column_name);
eq(cols.slice(-2), ['topic_id', 'paused'], 'paused 加在末尾');

let ops = await call(staff, "select * from api.unit_key_op where project_id=$1 and status='open'", [S]);
eq(ops.map((o) => o.op), ['quota'], '登记了一张调额度单');
eq([Number(ops[0].api_quota), ops[0].paused_stalled, Number(ops[0].quota_total), ops[0].paused, ops[0].created_by_name], [0.01, true, 30, false, null], '机器人读到的上限 0.01，真实累计 30；不是暂停对账；由正则登记');
eq(ops[0].current_key_id, 'key-demo-s', '调额度单带平台 key 编号');
const uk = (await call(P, 'select * from api.unit_api_key where project_id=$1', [S]))[0];
eq([uk.paused_stalled, Number(uk.quota_total), Number(uk.api_quota), uk.paused], [true, 30, 30, false], 'unit_api_key 加列显示暂停与真实累计');
ok(await said(P, /「DEMO-SP-S」已停滞：GPU 卡时和 API 额度暂停使用.*三项推进（双周表、Aldine 提交、专题会讨论）做齐即自动恢复/), '私信负责人：暂停');

// 再跑一次不重复：不再登记、不再私信
const nMsg = (await one('select count(*)::int c from feishu_outbox where user_id=$1', [P])).c;
eq((await sys('select unit_pause_sync() v'))[0].v, 0, '状态没变不再处理');
eq((await one("select count(*)::int c from unit_key_op where project_id=$1 and op='quota'", [S])).c, 2, '不重复登记调额度单');
eq((await one('select count(*)::int c from feishu_outbox where user_id=$1', [P])).c, nMsg, '不重复私信');
// 机器人办结后，视图仍是 0.01（读视图的是实时值）
await call(staff, 'select finish_unit_key_op($1,true,null)', [ops[0].id]);
ops = await call(staff, 'select api_quota from api.unit_key_op where id=$1', [ops[0].id]);
eq(Number(ops[0].api_quota), 0.01, '办结后仍按暂停读');

// 定时任务：每小时一次，交给 worker 分开调
ok((await one("select 'unit_pause_sync' = any (cron_hourly_sql()) a, 'unit_pause_sync' = any (cron_solo()) b, 'unit_pause_sync' = any (cron_sql_steps()) c")).a, '挂进每小时的定时任务');
const r = await sys('select cron_tick_one($1) r', ['unit_pause_sync']);
eq(r[0].r.ok, true, 'cron_tick_one 能办这一步');
await raises(/当前角色不能/, () => call(P, 'select unit_pause_sync()'), '成员不能直接调');

// ---------- 三、恢复：本期三项做齐（本期没有研讨会） ----------
await bw(S, '2027-01-18'); await commit(S, '2027-01-19T10:00:00+08:00');
eq(await stall(S), 'active', '本期三项做齐即恢复有推进');
await call(P, 'select buy_compute($1,5)', [S]);
ok(true, '恢复后即可兑换（判定即时）');
eq((await sys('select unit_pause_sync() v'))[0].v, 1, '一个研究单元解除暂停');
eq((await one('select count(*)::int c from unit_pause')).c, 0, 'unit_pause 清空');
cq = (await call(bot, 'select * from api.cluster_quota where project_id=$1', [S]))[0];
eq([cq.cluster_users, cq.paused, Number(cq.granted_hours)], [['demo_member', 'demo_owner'], false, 25], '恢复后名单还原');
ops = await call(staff, "select * from api.unit_key_op where project_id=$1 and status='open'", [S]);
eq([ops.length, ops[0]?.op, Number(ops[0]?.api_quota), ops[0]?.paused_stalled], [1, 'quota', 30, false], '恢复后再登记调额度单，上限改回真实累计');
ok(await said(P, /「DEMO-SP-S」的资源暂停已解除：GPU 卡时和 API 额度恢复使用/), '私信负责人：恢复');

// 没有 key 的停滞单元：不登记「新建 key」
const N = await unit('DEMO-SP-N');
await bw(N, '2026-12-21'); await commit(N, '2026-12-22T10:00:00+08:00');
eq(await stall(N), 'stalled', '前提：N 停滞');
await sys('select unit_pause_sync()');
eq((await one('select count(*)::int c from unit_pause where project_id=$1', [N])).c, 1, '开关打开时停滞即暂停');
await q("update path_param set value = 'false' where key = 'stall_pause_on'");
await sys('select unit_pause_sync()');
eq((await one('select count(*)::int c from unit_pause')).c, 0, '开关关掉后，停滞的也解除暂停');
eq(await stall(N), 'stalled', '停滞的判定不受影响');
await q("insert into unit_coin(project_id,kind,amount,user_id,remain,expires_on) values($1,'invest',50,$2,50,'2027-01-31')", [N, P]);
await call(P, 'select buy_compute($1,5)', [N]);
ok(true, '开关关掉后，停滞的研究单元可以兑换');
await q("update path_param set value = 'true' where key = 'stall_pause_on'");
await sys('select unit_pause_sync()');
eq((await one('select count(*)::int c from unit_key_op where project_id=$1', [N])).c, 0, '没有 key 的不登记 key 操作');
// 研究单元结束：清掉暂停记录，不再私信
await q('update project set active=false where id=$1', [N]);
const nMsg2 = (await one('select count(*)::int c from feishu_outbox where user_id=$1', [P])).c;
await sys('select unit_pause_sync()');
eq((await one('select count(*)::int c from unit_pause where project_id=$1', [N])).c, 0, '已结束的研究单元清掉暂停记录');
eq((await one('select count(*)::int c from feishu_outbox where user_id=$1', [P])).c, nMsg2, '结束的不发恢复私信');

console.log(`stall-pause：${n} 条断言通过`);
process.exit(0);
