// 联动修补第三轮 z2 线（0530）：五处接线。只用虚构人员和虚构数额。
// 一、成员离开中心：从质疑小队移出，本人和单元负责人各收到一条私信
// 二、账号头像变了：网站人员条目记一次资料变动，取到账号头像
// 三、名义币将作废的两类待办上每日卡片
// 四、反馈采纳币读规则表
// 五、年度预算退回申报只通知一次
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0;
const ok = (v, why) => { assert.ok(v, why); n++; };
const eq = (a, b, why) => { assert.equal(a, b, why); n++; };
const TODAY = '2026-12-20';
await q("select set_config('app.today',$1,false)", [TODAY]);
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid ?? '']);
  await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); }
};
const user = async (name, role = 'member') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testlinkz2${String(++seq).padStart(2, '0')}`]))[0].id;
  const pid = (await q("insert into person(name,user_id,status) values($1,$2,'active') returning id", [name, id]))[0].id;
  return { id, pid };
};
const said = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id=$1", [uid])).filter((r) => re.test(r.t || '')).length;

const owner = await user('虚构单元负责人');
const mem = await user('虚构队员');
const mate = await user('虚构另一队员');
const fin = await user('虚构财务', 'finance');
const dir = await user('虚构中心负责人', 'director');

// ---------- 一、离开中心移出质疑小队 ----------
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-Z2T','虚构上级课题',$1,'big',true,false,'project') returning id", [dir.id])).id;
const unit = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-Z2','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [owner.id, topic])).id;
await db.exec('set session_replication_role = replica');
const qid = (await one(`insert into query(project_id,pitch_id,period_start,axis,body,recorded_by,status)
  values($1,gen_random_uuid(),'2026-11-30','li','虚构质疑：样本量不足',$2,'open') returning id`, [unit, owner.id])).id;
await q("insert into query_member(query_id,user_id,from_period) values($1,$2,'2026-12-14'),($1,$3,'2026-12-14')", [qid, mem.id, mate.id]);
await db.exec('set session_replication_role = origin');
await q("with c as materialized (select status_ctx('test')) update person set status='left', left_on=$2 where id=$1 and (select count(*) from c) = 1", [mem.pid, TODAY]);
eq((await one('select count(*)::int c from query_member where query_id=$1', [qid])).c, 1, '离开的队员移出质疑小队');
const ev = await one("select data from object_event where obj_kind='query' and obj_id=$1 and event='member_removed'", [qid]);
ok(ev.data.user === mem.id && ev.data.user_id === mem.id, '移出事件同时带 user 和 user_id');
// 质疑已经取消（0791）：移出只留记录，不发给本人，也不进未送达
const sent = async (uid, re) => await said(uid, re) + (await q("select payload->>'text' t from notice_undelivered where user_id=$1", [uid])).filter((r) => re.test(r.t || '')).length;
eq(await sent(mem.id, /你已离开中心，已移出研究单元「虚构研究单元」的质疑小队/), 0, '不发给被移出的本人');
eq(await said(owner.id, /虚构队员 已离开中心，已从「虚构研究单元」的质疑.*队伍里移出/), 1, '单元负责人那条只留记录'); eq((await one("select count(*)::int c from feishu_outbox where payload->>'text' ~ '质疑' and status <> 'log' and level is not null")).c, 0, '质疑的都不发');
// 负责人手动移出（旧的 user 键）照旧
await as(owner.id, () => q('select remove_query_member($1,$2)', [qid, mate.id]));
eq(await said(mate.id, /你已移出研究单元「虚构研究单元」的质疑小队.*自下一期起/), 1, '手动移出照旧通知本人');
ok(!/from person where id = q\.person_id/.test((await one("select pg_get_functiondef('public.h_on_query(object_event)'::regprocedure) d")).d), '记入质疑找相关人不再拿 person_id 查档案');

// ---------- 二、账号头像 → 网站人员条目 ----------
const sp = await user('虚构网站成员');
await q("update person set site_person_slug='demo-site-member', name_en='Demo Member' where id=$1", [sp.pid]);
const pe = async () => (await one("select count(*)::int c from object_event where obj_kind='person' and obj_id=$1 and event='profile_changed'", [sp.pid])).c;
const p0 = await pe();
await q("update app_user set feishu_avatar_url='https://example.com/avatar-demo-1.png' where id=$1", [sp.id]);
eq(await pe() - p0, 1, '账号头像变了记一次资料变动');
const sc = await one("select kind, obj_id from site_change where obj_id=$1 and kind='person_profile' order by created_at desc limit 1", [sp.pid]);
ok(sc, '资料变动排进网站改动队列');
const todo = await q('select kind, fields from site_change_todo() where kind = $1', ['person_profile']);
ok(todo.some((r) => r.fields.avatar === 'https://example.com/avatar-demo-1.png'), '网站条目取到账号头像');
await q("update app_user set feishu_avatar_url='https://example.com/avatar-demo-1.png' where id=$1", [sp.id]);
eq(await pe() - p0, 1, '头像没变不记');
await q("update person set avatar_url='https://example.com/photo-demo.png' where id=$1", [sp.pid]);
const p1 = await pe();
await q("update app_user set feishu_avatar_url='https://example.com/avatar-demo-2.png' where id=$1", [sp.id]);
eq(await pe(), p1, '档案另设照片的，账号头像变了不记');

// ---------- 三、名义币将作废进每日卡片 ----------
const holder = await user('虚构持币人');
await q("insert into coin_ledger(user_id,kind,amount,remain,expires_on,note) values($1,'task',5,5,'2026-12-25','虚构名义币')", [holder.id]);
eq((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='coin_expiry'", [holder.id])).c, 1, '个人名义币将作废进待办');
eq((await one("select count(*)::int c from todo_kind where kind in ('coin_expiry','unit_coin_expiry') and daily is not null")).c, 2, '两类都有每日卡片写法');
ok((await one('select todo_daily_items($1) v', [holder.id])).v.includes('本人的名义币快到季末作废'), '每日卡片列出名义币将作废');

// ---------- 四、反馈采纳币读规则表 ----------
await q("update coin_task_rule set amount=11 where code='feedback_adopted'");
const fb = await one("insert into feedback(user_id,body,page) values($1,'虚构反馈','#/token') returning id", [holder.id]);
eq(Number((await one('select feedback_adopt_award($1) v', [fb.id])).v), 11, '采纳币按规则表 11 发');
ok(/coin_rule_amt\('feedback_adopted', 8\)/.test((await one("select pg_get_functiondef('public.feedback_adopt_award(uuid)'::regprocedure) d")).d), '规则表没有时仍为 8');

// ---------- 五、退回申报只通知一次 ----------
const topicOwner = await user('虚构课题负责人', 'leader');
await db.exec('set session_replication_role = replica');
await q("insert into budget_year (year, due_date, stage) values (2031, '2030-11-15', 'summary')");
const P = (await one("insert into project (code, name, owner_id, layer) values ('Z2P', '虚构课题', $1, 'big') returning id", [topicOwner.id])).id;
await q("insert into project_budget (year, project_id, status) values (2031, $1, 'submitted')", [P]);
await db.exec('set session_replication_role = origin');
await as(dir.id, () => q("select advance_budget_year(2031, 'reopen')"));
eq((await one('select stage from budget_year where year = 2031')).stage, 'declare', '旧步骤上的年度退回申报');
eq(await said(topicOwner.id, /2031 年度/), 1, '课题负责人只收到一条');
eq(await said(fin.id, /2031 年度/), 1, '财务岗只收到一条');
eq(await said(dir.id, /2031 年度/), 0, '办理人本人不收');
// 评定完成后撤回（fixed → declare）：档次申请的负责人只收 trg_notify_year 那一条；没申请档次、预算已提交的负责人收退回申报那一条
const other = await user('虚构另一课题负责人', 'leader');
await db.exec('set session_replication_role = replica');
await q("insert into budget_year (year, due_date, stage) values (2032, '2031-11-15', 'fixed')");
const tier = (await one("insert into budget_tier (year, name, amount, slots) values (2032, '虚构一档', 1000, 3) returning id")).id;
const P2 = (await one("insert into project (code, name, owner_id, layer) values ('Z2Q', '虚构课题二', $1, 'big') returning id", [other.id])).id;
await q("insert into project_budget (year, project_id, status) values (2032, $1, 'submitted'), (2032, $2, 'submitted')", [P, P2]);
await q("insert into tier_pick (year, project_id, tier_id, picked_by, decided_tier_id) values (2032, $1, $2, $3, $2)", [P, tier, topicOwner.id]);
await db.exec('set session_replication_role = origin');
await as(dir.id, () => q("select advance_budget_year(2032, 'reopen')"));
eq((await one('select stage from budget_year where year = 2032')).stage, 'declare', '评定完成撤回到申报');
eq(await said(topicOwner.id, /2032 年度/), 1, '档次申请的负责人只收到一条');
eq(await said(other.id, /2032 年度/), 1, '没申请档次的负责人收到一条');
eq(await said(fin.id, /2032 年度/), 1, '财务岗收到一条');

console.log(`link3-z2: ${n} 项通过`);
