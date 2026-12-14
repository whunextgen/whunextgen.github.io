// 定时任务瘦身（0616）：到期队列、写入时叫醒、每轮一次往返的 cron_run、只记出错与转好的心跳、会议时段。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const run = async (nas = null) => (await one('select cron_run($1::jsonb, true) r', [nas ? JSON.stringify(nas) : null])).r;
const pending = async (kind) => (await q('select ref, due_at from due_job where kind = $1 and done_at is null order by ref', [kind]));
const reset = () => q("update cron_slot set last_at = '-infinity' where name = 'hourly'");

// ---------- 一、到期队列的两种登记 ----------
await q("select due_set('demo_kind', 'a', now() + interval '1 hour')");
await q("update due_job set done_at = now() where kind = 'demo_kind'");
await q("select due_set('demo_kind', 'a', (select due_at from due_job where kind = 'demo_kind'))");
assert.equal((await pending('demo_kind')).length, 0, '时间点没变、办过的不再排'); n++;
await q("select due_set('demo_kind', 'a', now() + interval '2 hours')");
assert.equal((await pending('demo_kind')).length, 1, '时间点变了重新排'); n++;
await q("select due_set('demo_kind', 'a', null)");
assert.equal((await pending('demo_kind')).length, 0, '时间点没了就撤'); n++;
await q("select due_wake('demo_wake', now() + interval '1 hour')");
await q("select due_wake('demo_wake', now() + interval '2 hours')");
await q("select due_wake('demo_wake', now() + interval '10 minutes')");
const w = await one("select due_at > now() + interval '9 minutes' and due_at < now() + interval '11 minutes' as ok, count(*) over () c from due_job where kind = 'demo_wake'");
assert.ok(w.ok && Number(w.c) === 1, '叫醒同一种只留一行、取较早的时刻'); n++;
await q("delete from due_job");

// ---------- 二、第一次跑：本小时兜底，库里的步骤一次办完，外部步骤交给 worker ----------
let r = await run([{ svc: 'nas', ok: true, status: 200, error: null }]);
assert.equal(r.hourly, true); n++;
for (const s of ['council_tick', 'hr_process_due', 'i_tick', 'meeting_schedule_tick', 'resource_tick']) { assert.ok(r.ran.includes(s), `兜底跑 ${s}`); n++; }
for (const s of ['coin_tick', 'path_latch_tick', 'outbox_card_done_tick']) { assert.ok(r.solo.includes(s) && !r.ran.includes(s), `耗时长的 ${s} 交给 worker 分开调`); n++; }
assert.deepEqual(await one("select cron_tick_one('coin_tick') r").then((x) => x.r), { step: 'coin_tick', ok: true }); n++;
assert.equal((await one("select cron_tick_one('drop_everything') r")).r.ok, false, '只办定时任务的步骤'); n++;
for (const s of ['feedbackSync', 'siteChangeSync', 'calendarSync', 'directorAuth', 'aldineWatch']) { assert.ok(r.wake.includes(s), `兜底叫 worker 办 ${s}`); n++; }
assert.equal(r.failed, 0, JSON.stringify(r)); n++;
assert.ok((await one('select last_at from cron_tick where id = 1')).last_at, '本轮心跳'); n++;
assert.equal((await one('select count(*)::int c from cron_step')).c, 0, '都成功的一步也不写 cron_step'); n++;

// ---------- 三、同一小时再跑：没有到期的、不在会议时段，什么都不办 ----------
r = await run();
assert.deepEqual([r.hourly, r.ran, r.wake, r.solo, r.meeting, r.outbox, r.ext], [false, [], [], [], false, false, false], JSON.stringify(r)); n++;

// ---------- 四、写入时登记 ----------
const U = (await one("insert into app_user (name, role, feishu_union_id) values ('虚构成员甲', 'member', 'on_demo_a') returning id")).id;
await q("insert into feedback (user_id, body) values ($1, '虚构反馈')", [U]);
assert.equal((await pending('feedbackSync')).length, 1, '提了反馈就叫醒反馈转议题'); n++;
r = await run();
assert.deepEqual(r.wake, ['feedbackSync'], '有活的这一轮叫 worker 办'); n++;
assert.equal((await pending('feedbackSync')).length, 0, '交出去就算办了'); n++;
await q("update feedback set tries = tries + 1, tried_at = now(), last_error = '虚构失败'");
const retry = await pending('feedbackSync');
assert.ok(retry.length === 1 && new Date(retry[0].due_at) > new Date(Date.now() + 9 * 60e3), '转议题失败的 10 分钟后再叫醒'); n++;
await q("delete from due_job where kind = 'feedbackSync'");

const M = (await one("insert into motion (mtype, category, title, body, proposer_id, threshold, ballot, status, online, vote_open_at, vote_until) values ('main', 'other', '虚构议题', '正文', $1, 'majority', 'open', 'voting', true, now(), now() + interval '2 hours') returning id", [U])).id;
let pm = await pending('council_tick');
assert.ok(pm.length === 1 && pm[0].ref === `${M}:vote`, '在线表决登记截止时刻'); n++;
await q("update motion set vote_until = now() - interval '1 minute' where id = $1", [M]);
r = await run();
assert.ok(r.ran.includes('council_tick') && r.ran.length === 1 && r.solo.length === 0, '到点只跑计票'); n++;
assert.notEqual((await one('select status from motion where id = $1', [M])).status, 'voting', '表决按时截止'); n++;
assert.equal((await pending('council_tick')).filter((x) => x.ref.endsWith(':vote')).length, 0, '办完的不再排'); n++;

const U2 = (await one("insert into app_user (name, role, feishu_union_id) values ('虚构成员乙', 'member', 'on_demo_b') returning id")).id;
const A = (await one("insert into hr_application (candidate_name, kind, owner_id, second_manager_id, approver_id, judge1_id, judge2_id, state, confirmed_start, confirmed_end) values ('虚构候选人', 'ra', $1, $1, $1, $1, $2, 'scheduled', now() + interval '1 day', now() + interval '1 day 1 hour') returning id", [U, U2])).id;
{ assert.deepEqual((await pending('hr_process_due')).map((x) => x.ref), [`${A}:end`, `${A}:start`], '面试开始、结束登记'); n++; }

const S = (await one("insert into meeting_session (kind, seminar, held_on, starts_at, minutes, cfp_until, status) values ('seminar', 'fin', (now() + interval '5 days')::date, now() + interval '5 days', 60, now() + interval '5 days' - interval '2 hours', 'scheduled') returning id")).id;
{
  const refs = (await pending('meeting_schedule_tick')).map((x) => x.ref.split(':')[1]).sort();
  assert.deepEqual(refs, ['cfp', 'notice', 'remind'], '会议排期：征稿、截止前提醒、截止'); n++;
}

await q("delete from due_job where kind = 'i_tick'");
await q("insert into dmeet_slot (host_id, dow, start_min, end_min) values ($1, 1, 600, 660)", [U]);
assert.equal((await pending('i_tick')).length, 1, '加了面谈时段，立即叫醒排面谈'); n++;

// ---------- 五、会议时段：开会前 3 小时起每轮跑会议步骤 ----------
await q("insert into meeting_session (kind, held_on, starts_at, minutes, status) values ('lecture', (now() + interval '2 hours')::date, now() + interval '2 hours', 60, 'scheduled')");
r = await run();
assert.equal(r.meeting, true); n++;
assert.ok(r.ran.includes('meeting_schedule_tick') && r.ran.includes('meeting_live_tick'), '会议时段跑会议步骤'); n++;
assert.ok(r.wake.includes('meetingSync') && r.wake.includes('calendarSync'), '会议时段读飞书会议与日历'); n++;
await q("update meeting_session set status = 'cancelled' where kind = 'lecture'");

// ---------- 六、出错：记错、告警、下一轮重试；转好时清掉 ----------
const D = (await one("insert into app_user (name, role, feishu_union_id) values ('虚构负责人', 'director', 'on_demo_d') returning id")).id;
const fdef = (await one("select pg_get_functiondef('public.f_tick()'::regprocedure) d")).d;
await q("create or replace function public.f_tick() returns int language plpgsql as $$ begin raise exception '虚构故障'; end $$");
await q("select due_wake('f_tick')");
r = await run();
assert.equal(r.failed, 1); n++;
assert.equal((await one("select fails from cron_step where step = 'f_tick'")).fails, 1); n++;
assert.ok((await one("select public.health_status() h")).h.cron_failing.includes('f_tick'), '/health 报出错的步骤'); n++;
assert.equal((await pending('f_tick')).length, 1, '出错的不算办过，下一轮再跑'); n++;
assert.ok((await one("select count(*)::int c from feishu_outbox where target = 'assist' and payload->>'text' like '%f_tick%'")).c === 1, '告警发协助群一条（0688）'); n++;
await db.exec(fdef);
r = await run();
assert.equal(r.failed, 0); n++;
assert.equal((await one("select fails from cron_step where step = 'f_tick'")).fails, 0, '转好时清掉'); n++;
assert.ok(!(await one("select public.health_status() h")).h.cron_failing.includes('f_tick')); n++;

// ---------- 七、worker 步骤的结果 ----------
await q(`select cron_done('[{"step":"siteChangeSync","ok":false,"error":"虚构 GitHub 502"},{"step":"outbox","ok":true}]'::jsonb, 1200)`);
assert.equal((await one("select fails from cron_step where step = 'siteChangeSync'")).fails, 1); n++;
const sr = await pending('siteChangeSync');
assert.ok(sr.length === 1 && new Date(sr[0].due_at) > new Date(Date.now() + 14 * 60e3), '外部步骤出错 15 分钟后再叫醒'); n++;
assert.equal((await one('select ms from cron_tick where id = 1')).ms, 1200); n++;
await q(`select cron_done('[{"step":"siteChangeSync","ok":true}]'::jsonb, 10)`);
assert.equal((await one("select fails from cron_step where step = 'siteChangeSync'")).fails, 0); n++;
await q("delete from due_job where kind = 'siteChangeSync'");

// ---------- 八、日任务：到点办一次，办成才算 ----------
await q("update cron_slot set bj_hour = 0, last_day = null where name = 'trial_tick'");
r = await run();
assert.ok(r.ran.includes('trial_tick')); n++;
r = await run();
assert.ok(!r.ran.includes('trial_tick'), '一天一次'); n++;
await q("update cron_slot set bj_hour = 0, last_day = null where name = 'arxivSync'");
r = await run();
assert.ok(r.wake.includes('arxivSync'), 'worker 的日任务'); n++;
await reset();
r = await run();
assert.equal(r.hourly, true, '下一个小时再兜底'); n++;

// ---------- 九、通知、异步事件、叫醒白名单、身份 ----------
await q("insert into feishu_outbox (target, payload, user_id) values ('on_demo_a', '{\"text\":\"虚构通知\"}', $1)", [U]);
assert.equal((await run()).outbox, true, '有要发的通知'); n++;
await q("select cron_wake('siteChangeSync')");
await q("select cron_wake('coin_tick')");
assert.deepEqual([(await pending('siteChangeSync')).length, (await pending('coin_tick')).length], [1, 0], '只叫醒 worker 步骤'); n++;
await q("select set_config('app.uid', $1, false)", [U]);
await assert.rejects(q('select cron_run()'), /当前角色/); n++;
await assert.rejects(q("select cron_wake('feedbackSync')"), /当前角色/); n++;
assert.equal((await one("select has_function_privilege('app_api', 'due_wake(text,timestamptz)', 'execute') v")).v, false, '接口角色不能直接登记'); n++;
assert.equal((await one("select has_function_privilege('app_api', 'cron_run(jsonb,boolean)', 'execute') v")).v, true); n++;
await q("select set_config('app.uid', '', false)");

console.log(`cron-slim：${n} 项通过`);
