// 双周表和停滞都取消（0783）：历史双周表只读可查，登记和特批被拒且说得清楚；研究单元不再有停滞，每天、每小时的检查不发消息、不列议题、不暂停资源；
// 兑换、GPU 卡时、API 额度照常；待办、每日卡片、首页任务里没有这两样；本期只写提交和研讨会汇报；0783 可以重跑。只用虚构人员和虚构数额。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const files = readdirSync('supabase/migrations').sort(), OWN = files.find((f) => f.startsWith('0783_'));
const run = async (f) => db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
for (const f of files.filter((f) => f < OWN)) await run(f);
await db.exec("update path_param set value = to_jsonb('2026-11-23'::date) where key = 'daily_from'");
await db.exec("update path_param set value = to_jsonb('2026-12-21'::date) where key = 'stall_from'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0, hashN = 0, TODAY = '2027-01-20';   // 本期 01-18，登记日已过
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', TODAY, `${TODAY}T10:00:00+08:00`]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = (sql, p = []) => as(null, () => q(sql, p));
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
const raises = async (re, fn, msg) => { try { await fn(); } catch (e) { assert.match(e.message, re, msg); n++; return; } assert.fail('没有报错：' + msg); };
const count = async (sql, p = []) => (await one(`select count(*)::int c from ${sql}`, p)).c;
const user = async (name, rbac = null, appRole = 'member') => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, appRole, `demo-nbs-${++seq}`])).id;
  if (rbac) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, rbac]);
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};
await ctx(null);

const D = await user('虚构中心负责人', null, 'director'), P = await user('虚构负责人'), M = await user('虚构成员'), X = await user('虚构旁人');
const staff = await user('虚构资源岗', 'resource_admin'), bot = await user('虚构同步程序', 'cluster');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-NB','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const unit = async (code) => {
  const id = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at,aldine_project_id) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-01','2026-11-01',$4) returning id",
    [code, P, topic, code.toLowerCase().replace(/[^a-z0-9]/g, '')])).id;
  await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-10-01')", [id, M]);
  return id;
};
const commit = (u, at) => q("insert into aldine_commit_seen(unit_id,hash,aldine,committed_at,author) select $1,$2,aldine_project_id,$3,'虚构负责人' from project where id = $1", [u, (++hashN).toString(16).padStart(40, 'd'), at]);
// S：12-21 登过一次，此后什么都没有（旧规矩：停滞，连续两期）；A：本期有提交
const S = await unit('DEMO-NB-S'), A = await unit('DEMO-NB-A');
await q("insert into biweekly_report(project_id,period_start,stage,question,done,changed_judgment,division,next_plan,submitted_by) values($1,'2026-12-21','idea','虚构问题','虚构结果','虚构判断','虚构分工','虚构安排',$2)", [S, P]);
await commit(A, '2027-01-19T10:00:00+08:00');

// ---------- 上线前的样子：停滞过、暂停着、有没办结的条目 ----------
eq((await one('select unit_stall($1) s', [S])).s === 'active', false, '前提：旧规矩下 S 停滞');
await q("insert into stall_notice(project_id,period_start,status) values($1,'2027-01-04','stalled') on conflict do nothing", [S]);
await q("insert into unit_pause(project_id,reason) values($1,'stalled')", [S]);
await q('insert into coin_quarter(q_start,total,rate,api_rate,gpu_price,gpu_hours) values (center_quarter($1::date),1000,1,1,1,null)', [TODAY]);
await q("insert into token_param(key,value) values('price','1') on conflict (key) do update set value='1'");
await q("insert into unit_coin(project_id,kind,amount,user_id,remain,expires_on) values($1,'invest',200,$2,200,'2027-01-31')", [S, P]);
await q("insert into coin_ledger(user_id,kind,amount,remain,project_id,level) values($1,'mint',50,50,$2,1)", [M, S]);
await q("insert into cluster_account(user_id,username,status,source) values($1,'demo_owner','ok','self'),($2,'demo_member','ok','self')", [P, M]);
await q("insert into resource(kind,name,unit,unit_key,active) values('api','虚构接口','元',true,true)");
await call(staff, "select set_secret('unit',$1,'v1.demoA.demoB','sk-…abcd')", [S]);
await call(staff, "select set_unit_key_id($1,'key-demo-nb')", [S]);
await call(staff, "select grant_api_quota($1,30,'补记')", [S]);
await call(staff, "select grant_compute_hours($1,20,'补记')", [S]);
await q("update unit_key_op set status='done', done_at=now() where project_id=$1", [S]);
await q("insert into center_decision(kind,ref_id,ref_code,title,status) values('project_end',$1,'stall','虚构：连续停滞','open')", [S]);
const bwTask = (await one("select id from director_task where cond = 'thesis_biweekly' order by created_at limit 1"))?.id;
ok(!!bwTask, '前提：有一条按期登记双周表的主线任务');
await q("insert into director_task_item(task_id,key,user_id,project_id,period_start,due_at,status) values($1,'demo-1',$2,$3,'2027-01-18','2027-01-19T00:00:00+08','overdue'),($1,'demo-2',$2,$3,'2027-01-04','2027-01-05T00:00:00+08','done')", [bwTask, P, S]);
const amounts = JSON.stringify(await q('select code, amount, quarter_cap from coin_task_rule order by code'));
const kept = async () => [await count('biweekly_report'), await count('stall_notice'), await count("object_event where event like '%stall%' or event like '%biweekly%'")];
const before = await kept();

await run(OWN);
eq(await kept(), before, '历史双周表、停滞记录、历史事件都没删');
eq(JSON.stringify(await q('select code, amount, quarter_cap from coin_task_rule order by code')), amounts, '发币规则的数额不动');
eq(await count('unit_pause'), 0, '还暂停着的放开');
eq((await q("select op from unit_key_op where project_id=$1 and status='open'", [S])).map((r) => r.op), ['quota'], '放开时登记一张调额度单，把 key 上限改回来');
eq((await one("select status from center_decision where ref_id=$1 and ref_code='stall'", [S])).status, 'withdrawn', '因停滞送来、没决定的终止撤下');
eq((await q('select status from director_task_item where task_id=$1 order by period_start', [bwTask])).map((r) => r.status), ['done', 'cancelled'], '主线任务：没办结的撤销，不算逾期；办完的留着');

// 重跑一次，结果不变
await run(OWN); await ctx(null);
eq([await kept(), await count("unit_key_op where project_id=$1 and status='open'", [S]), await count('unit_pause')], [before, 1, 0], '重跑不多登记、不删记录');

// ---------- 一、双周表：只读可查，登记被拒 ----------
const hist = (await call(M, 'select period_start::text d, question, done, next_plan from api.biweekly_report where project_id = $1', [S]));
eq(hist, [{ d: '2026-12-21', question: '虚构问题', done: '虚构结果', next_plan: '虚构安排' }], '以前登记的照旧读得到');
for (const [d, what] of [['2027-01-18', '登记日当天'], ['2027-01-20', '其余日子']]) {
  TODAY = d;
  await raises(/^双周表已经取消，不用再登记；以前登记的在研究单元页「稿子」里可以查看$/, () => call(P, "select save_biweekly_report($1,'2027-01-18','idea','问','做','变',null,'分','下')", [A]), what + '登记被拒，提示清楚');
}
await raises(/^双周表已经取消，不用再特批$/, () => call(D, "select special_biweekly($1,'虚构理由')", [A]), '特批也取消');
await raises(/特批由中心负责人办理/, () => call(P, "select special_biweekly($1,'虚构理由')", [A]), '旁人照旧没有权限');
eq(await count('biweekly_report'), 1, '没有多出登记');
const bs = await call(P, 'select * from api.biweekly_status');
ok(bs.length > 0 && bs.every((r) => !r.can_fill && !r.open && !Number(r.missed)), '旧视图：都不能登，也不算漏登');
eq((await call(D, "select code from api.coin_task_rule where code in ('biweekly','s_biweekly','dtask_thesis_biweekly')")).length, 0, '发币规则一览里不再列');
await sys('select coin_task_tick()');
eq((await q("select right(source_key,10) d, amount::int a from coin_task_award where code in ('biweekly','s_biweekly')")).map((r) => [r.d, r.a]), [['2026-12-21', 10]], '以前登记的照发一次；取消以后没有登记，不再发');
eq((await sys('select * from biweekly_task_plan()')).length + (await sys('select * from biweekly_task_check_list()')).length, 0, '不再建、不再回读飞书任务');
await raises(/当前角色不能/, () => call(P, 'select * from biweekly_task_plan()'), '成员照旧不能调');
ok(!/biweekly/.test(JSON.stringify(await one('select cron_hourly_worker() w'))), '定时任务里没有这两步');

// ---------- 二、停滞：哪里都不再出现 ----------
for (const d of ['2027-01-18', '2027-01-20', '2027-02-03', '2027-06-30']) {
  TODAY = d; await ctx(null);
  eq([(await one('select unit_stall($1) s', [S])).s, (await one('select unit_stall($1) s', [A])).s], ['active', 'active'], d + '：都是正常');
}
TODAY = '2027-01-20'; await ctx(null);
const ru = await call(X, "select code, stall, biweekly_in, biweekly_missed from api.research_unit where code like 'DEMO-NB-%' order by code");
eq(ru.map((r) => [r.stall, r.biweekly_in, Number(r.biweekly_missed)]), [['active', null, 0], ['active', null, 0]], '研究目录：固定正常值，双周表不适用');
eq((await call(P, "select distinct status from api.unit_status where project_id = any($1)", [[S, A]])).map((r) => r.status), ['active'], 'unit_status 固定正常');
const state = async () => [await count('feishu_outbox'), await count('motion'), await count("center_decision where status = 'open'"), await count('stall_notice'), await count('unit_pause'), await count('unit_key_op')];
for (const d of ['2027-01-19', '2027-01-20', '2027-02-02', '2027-02-16']) {   // 连着过两个登记日
  TODAY = d; await ctx(null);
  const s0 = await state();
  eq([Number((await sys('select unit_stall_tick() v'))[0].v), Number((await sys('select unit_pause_sync() v'))[0].v), (await sys('select group_digest_tick() v'))[0].v], [0, 0, null], d + '：检查照旧能调，不做事');
  eq(await state(), s0, d + '：不发消息、不列议题、不送终止、不记停滞、不暂停');
}
TODAY = '2027-01-20'; await ctx(null);
eq((await sys("select cron_tick_one('unit_pause_sync') r"))[0].r.ok, true, '定时任务里的旧步骤照常走完');
await raises(/当前角色不能/, () => call(P, 'select unit_pause_sync()'), '成员照旧不能调');
eq(await count("rule_param_def where key in ('stall_periods','stall_end_periods','stall_from','stall_pause_on') or label ~ '停滞|双周表'"), 0, '设置里没有相关参数');
await ctx(D);
ok(!/停滞|双周表/.test(JSON.stringify([await one('select council_parts(now(), null) c'), await q('select * from council_register_miss()')])), '会前材料里没有这两样');
await ctx(null);

// ---------- 三、资源不受影响 ----------
await call(P, 'select buy_compute($1,5)', [S]);
await call(P, 'select buy_api_quota($1,5)', [S]);
await call(M, 'select buy_compute_real($1,5)', [S]);
await call(M, 'select buy_api_quota_real($1,5)', [S]);
ok(true, '两期没有动静的研究单元，四个兑换入口都照常');
const cq = (await call(bot, 'select * from api.cluster_quota where project_id=$1', [S]))[0];
eq([cq.cluster_users, cq.paused, Number(cq.granted_hours)], [['demo_member', 'demo_owner'], false, 30], 'GPU 名单照常，paused 恒为 false');
const op = (await call(staff, "select * from api.unit_key_op where project_id=$1 and status='open' and op='quota'", [S]))[0];
eq([Number(op.api_quota), Number(op.quota_total), op.paused_stalled, op.paused], [40, 40, false, false], '调额度单按真实累计额度');
const uk = (await call(P, 'select * from api.unit_api_key where project_id=$1', [S]))[0];
eq([uk.paused_stalled, Number(uk.quota_total), Number(uk.api_quota)], [false, 40, 40], 'unit_api_key 同');

// ---------- 四、待办、每日卡片、首页 ----------
for (const [who, id] of [['负责人', P], ['成员', M], ['中心负责人', D]]) for (const d of ['2027-01-18', '2027-01-20']) {
  TODAY = d; await ctx(null);
  const all = JSON.stringify([await q('select kind, title, link from my_todo_all where user_id = $1', [id]), await call(id, 'select * from api.my_todo'), await call(id, 'select * from api.unit_task')]);
  ok(!/双周表|停滞|biweekly|stall|有推进/.test(all), `${who} ${d}：待办和研究单元任务里没有`);
  ok(!/双周表|停滞/.test(JSON.stringify(await one('select daily_card_json($1,$2::date) j', [id, d]))), `${who} ${d}：每日卡片里没有`);
}
TODAY = '2027-01-20'; await ctx(null);
eq((await call(P, 'select code from api.unit_task where project_id = $1 order by sort', [S])).map((r) => r.code), ['aldine', 'target'], '研究单元任务只剩绑定和目标（没设目标的不列按期投稿）');
eq(await count("todo_kind where kind ~ 'biweekly|stall' or kind = 'unit_task_progress'"), 0, '待办种类里没有');
eq(await count("director_task where active and cond in ('thesis_biweekly','duty_biweekly')"), 0, '主线和职责两条都停用');
await raises(/完成条件须从正则能判定的几种里选/, () => call(D, "select director_task_save(null,'虚构任务','','phd','thesis_biweekly',null,'2027-02-01',null,'none',true)"), '不能再布置按期登记双周表');

// ---------- 五、本期只写事实 ----------
let up = (await call(P, 'select * from api.unit_progress where project_id = $1', [A]))[0];
eq([up.commits, up.last_commit_at?.toISOString(), up.last_talk_on, up.biweekly, up.stall, up.at_risk], [1, '2027-01-19T02:00:00.000Z', null, null, 'active', false], '本期提交次数、最近一次提交；没有汇报过的为空');
const snap = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2027-01-04',1,'https://example.com/d',$2) returning id", [A, P])).id;
await q("insert into snapshot_pitch(snapshot_id,seminar,status,format,closed_at) values($1,'med','closed','oral','2027-01-12T16:00:00+08')", [snap]);
up = (await call(M, 'select last_talk_on::text d from api.unit_progress where project_id = $1', [A]))[0];
eq(up.d, '2027-01-12', '最近一次研讨会汇报');
eq((await call(X, 'select * from api.unit_progress where project_id = $1', [A])).length, 0, '旁人照旧看不到');

console.log(`no-biweekly-no-stall: ${n} 项通过`);
process.exit(0);
