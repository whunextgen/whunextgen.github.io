// 首页任务面板（0619）：登录即签到（每人每天一条、连续天数；0620 起每日登录默认发 1 个名义币，开会签到一项默认关）、本期属性涨幅、本人所在课题的经费合计。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
let clock = { today: '2026-12-14', now: '2026-12-14T10:00:00+08:00' };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', clock.today, clock.now]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, kind, role = 'member') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind) values($1,$2,'active',$3)", [name, id, kind]);
  return id;
};
const D = await user('虚构中心负责人', 'teacher', 'director');
const A = await user('虚构博士甲', 'phd');
const B = await user('虚构硕士乙', 'master');
const mark = async (uid, day) => { clock = { today: day, now: `${day}T09:00:00+08:00` }; return (await call(uid, 'select mark_presence() r'))[0].r; };

// ---------- 一、登录即签到 ----------
await raises(/请先登录/, () => call(null, 'select mark_presence()'));
let r = await mark(A, '2026-12-14');
assert.equal(r.first, true); assert.equal(r.streak, 1); assert.equal(Number(r.coins), 1, '0620：每天 1 个'); assert.equal(r.meeting_on, false); n++;
r = await mark(A, '2026-12-14');
assert.equal(r.first, false, '同一天再打开不再写'); assert.equal(r.streak, 1); n++;
assert.equal((await one('select count(*)::int c from presence_day where user_id = $1', [A])).c, 1); n++;
await mark(A, '2026-12-15');
r = await mark(A, '2026-12-16');
assert.equal(r.streak, 3, '连着三天'); n++;
r = await mark(A, '2026-12-18');
assert.equal(r.streak, 1, '断了一天从 1 算起'); n++;
assert.equal((await one("select count(*)::int c from coin_task_award where code = 'login'")).c, 4, '0620：打开的四天各发一次'); n++;
// 别人看不到这张表
await raises(/permission denied/, () => call(B, 'select * from presence_day'));

// 三项参数在规则参数里：每日登录 1 个、每期至多 5 天（0620），开会签到默认关
const params = await call(D, "select key, value, can_edit from api.rule_param where key in ('login_coin','login_coin_cap','login_meeting_signin') order by key");
assert.deepEqual(params.map((p) => [p.key, p.value]), [['login_coin', 1], ['login_coin_cap', 5], ['login_meeting_signin', false]]); n++;
assert.ok(params.every((p) => p.can_edit), '中心负责人在「设置 › 规则参数」可改'); n++;

// 发币：当天第一次打开才发，计入做任务名义币；改了数额按新的发（本期第 5 天，还在上限内）
await call(D, "select set_rule_param('login_coin', '2'::jsonb)");
r = await mark(A, '2026-12-19');
assert.equal(Number(r.coins), 2); n++;
r = await mark(A, '2026-12-19');
assert.equal(Number(r.coins), 0, '同一天不重复发'); n++;
assert.equal((await one("select count(*)::int c, sum(amount)::int s from coin_task_award where code = 'login' and user_id = $1", [A])).s, 6); n++;
await call(D, "select set_rule_param('login_coin', '0'::jsonb)");

// 开会时打开正则：关着不签到；打开后签到最近开始的那场；财务人事会议只算参会人
const ev = (await one("insert into attend_event(kind, held_on, title, started_at, code, code_until, recorded_by) values ('lecture','2026-12-20','虚构讲座','2026-12-20T09:30:00+08:00','1234','2026-12-20T12:00:00+08:00',$1) returning id", [D])).id;
r = await mark(B, '2026-12-20');
assert.equal(r.meeting, null); n++;
assert.equal((await one('select count(*)::int c from attend where event_id = $1', [ev])).c, 0, '默认不算签到'); n++;
await call(D, "select set_rule_param('login_meeting_signin', 'true'::jsonb)");
r = await mark(B, '2026-12-20');
assert.equal(r.meeting_on, true); assert.equal(r.meeting, '虚构讲座'); n++;
assert.deepEqual(await q('select status, source from attend where event_id = $1 and user_id = $2', [ev, B]), [{ status: 'present', source: 'page' }]); n++;
r = await mark(B, '2026-12-20');
assert.equal(r.meeting, null, '已签到的不再报'); n++;
const fin = (await one("insert into attend_event(kind, held_on, started_at, recorded_by) values ('finance','2026-12-21','2026-12-21T09:30:00+08:00',$1) returning id", [D])).id;
await mark(B, '2026-12-21');
assert.equal((await one('select count(*)::int c from attend where event_id = $1', [fin])).c, 0, '财务人事会议不算非参会人'); n++;
await q("update attend_event set ended_at = now() where id = $1", [fin]);
await call(D, "select set_rule_param('login_meeting_signin', 'false'::jsonb)");

// ---------- 二、本期属性涨幅 ----------
clock = { today: '2026-12-14', now: '2026-12-14T10:00:00+08:00' };
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const unit = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-01','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [A, topic])).id;
// 回应质疑的结算记录：质疑本身与这里无关，外键检查暂停后直接写
await db.exec("set session_replication_role = replica");
await q("insert into nominal_entry(project_id,user_id,query_id,period_start,axis,coins) values ($1,$2,gen_random_uuid(),'2026-12-07','li',16),($1,$2,gen_random_uuid(),'2026-11-23','ju',8)", [unit, A]);
await db.exec("set session_replication_role = origin");
await q("insert into praise(from_user,to_user,virtue,period_start) values ($1,$2,'li','2026-12-07'),($1,$2,'zhen','2026-11-23')", [B, A]);
await q("insert into daily_rev(user_id, day, project_id) values ($1,'2026-12-08',$2),($1,'2026-12-01',$2)", [A, unit]);
const g = (await call(A, 'select * from api.attr_gain_mine'))[0];
assert.equal(String(g.period_start instanceof Date ? g.period_start.toISOString().slice(0, 10) : g.period_start).slice(0, 10), '2026-12-07'); n++;
assert.deepEqual([g.a_li, g.a_ju, g.d_li, g.d_zhen].map(Number), [16, 0, 4, 1], '只算本期'); n++;
const total = (await call(A, 'select a_li, a_ju, d_li, d_zhen from api.person_attr where user_id = $1', [A]))[0];
assert.ok(Number(total.a_li) >= Number(g.a_li) && Number(total.d_zhen) >= Number(g.d_zhen), '涨幅不超过总数'); n++;
assert.equal((await call(null, 'select count(*)::int c from api.attr_gain_mine'))[0].c, 0, '未登录没有行'); n++;

// ---------- 三、本人所在课题的经费合计 ----------
const other = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-O','虚构课题乙',$1,'big',true,false,'project') returning id", [D])).id;
let tm = await call(A, 'select topic_id, fixed, used from api.topic_money_mine');
assert.deepEqual(tm.map((x) => x.topic_id), [topic], '负责其下研究单元的看得到这个课题，看不到别的'); n++;
assert.equal(Number(tm[0].fixed), 0); n++;
assert.equal((await call(B, 'select count(*)::int c from api.topic_money_mine'))[0].c, 0, '不在名单里的看不到'); n++;
await q("insert into project_member(project_id,user_id,person_id,joined_on) values($1,$2,(select id from person where user_id=$2),'2026-12-01')", [unit, B]);
assert.equal((await call(B, 'select count(*)::int c from api.topic_money_mine'))[0].c, 1, '名单里的看得到所属课题'); n++;
assert.ok(other); n++;

// ---------- 四、用语：首页和迁移里不出现考勤用语 ----------
for (const f of ['supabase/migrations/0619_home_panel.sql', 'web/src/native/home/HomePage.tsx']) {
  const s = readFileSync(f, 'utf8');
  assert.ok(!/请假|缺席|补看/.test(s), `${f} 里不用请假、缺席、补看`); n++;
}
console.log(`home-panel: ${n} 项通过`);
