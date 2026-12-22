// 0685：Zoom 凭证提醒、按会议实例存、日历写入失败进待办、妙记没共享每天提醒、飞书应用凭证（议题 #273、#274）。只用虚构人物和编号
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const ok = (c, m) => { assert.ok(c, m); n++; };
let day = '2026-12-10';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', day, `${day}T10:00:00+08`]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { let e; try { await fn(); } catch (x) { e = x; } assert.ok(e, 'no error'); assert.match(e.message, re); n++; };
const user = async (name, role = 'member') => (await one("insert into app_user(name,role,feishu_open_id) values($1,$2,'demo-' || $1) returning id", [name, role])).id;
const D1 = await user('虚构主任', 'director'), D2 = await user('虚构副主任', 'director');
const O = await user('虚构组织者'), R = await user('虚构排期人'), M = await user('虚构成员');
await q("delete from seminar_organizer where seminar='med'");
await q("insert into person(name,user_id) values('虚构组织者',$1)", [O]);
await q("insert into seminar_organizer(seminar,user_id) values('med',$1)", [O]);
const event = async (zoom, start, end, by = R) => (await one("insert into attend_event(kind,seminar,title,held_on,started_at,ended_at,recorded_by,zoom_id) values('seminar','med','虚构例会',$1::timestamptz::date,$1,$2,$3,$4) returning id", [start, end, by, zoom])).id;
const msgs = async (uid, like) => (await one('select count(*)::int c from feishu_outbox where user_id=$1 and payload::text like $2', [uid, like])).c;

// 同样的话 10 分钟内不重复入队（出站箱自己的去重，按真实时间）：换一天时把已有的挪早
const aged = () => q("update feishu_outbox set created_at = created_at - interval '1 day'");

// ---------- 一、Zoom 凭证 ----------
const E1 = await event('89971825322', '2026-12-03T20:00:00+08', '2026-12-03T21:00:00+08');
const E2 = await event('89971825322', '2026-12-10T20:00:00+08', '2026-12-10T21:00:00+08');
await raises(/当前角色/, () => call(D1, "select zoom_credential_alert($1,'expired',null)", [E1]));
eq((await call(null, "select zoom_credential_alert($1,'other',null) c", [E1]))[0].c, 0, '不是凭证问题的不提醒');
eq((await call(null, "select zoom_credential_alert($1,'expired','虚构报错') c", [E1]))[0].c, 4, '两位中心负责人、开会的人、组织者');
for (const u of [D1, D2]) ok(await msgs(u, '%ZOOM_ACCOUNT_ID%') === 1, '中心负责人收到去哪里改');
for (const u of [O, R]) ok(await msgs(u, '%不能自动签到%') === 1 && await msgs(u, '%ZOOM_ACCOUNT_ID%') === 0, '组织者收到这场会受影响');
eq(await msgs(M, '%Zoom%'), 0, '不相干的人不收');
eq((await call(null, "select zoom_credential_alert($1,'forbidden',null) c", [E2]))[0].c, 0, '同一天别的会、别的原因也不再发');
day = '2026-12-11'; await aged();
eq((await call(null, "select zoom_credential_alert($1,'missing',null) c", [E2]))[0].c, 4, '第二天还没好再提醒');

// ---------- 二、按会议实例存：同一会议号的两场不混 ----------
const inst = [{ uuid: 'demo-A==', start_time: '2026-12-03T11:58:00Z' }, { uuid: '/demo//B==', start_time: '2026-12-10T12:01:00Z' }, { uuid: 'demo-C==', start_time: '2026-11-19T12:00:00Z' }, { uuid: 'demo-D==', start_time: '' }];
const claim = async (e, list) => (await call(null, 'select zoom_instance_claim($1,$2::text::jsonb) u', [e, JSON.stringify(list)]))[0].u;
await raises(/当前角色/, () => call(M, "select zoom_instance_claim($1,'[]')", [E1]));
eq(await claim(E1, inst), ['demo-A=='], '前一场只认前一场的');
eq(await claim(E2, inst), ['/demo//B=='], '后一场只认后一场的');
eq(await claim(E1, [...inst].reverse()), ['demo-A=='], '反复认结果一样');
// 中途断开重开的，算同一场的第二次
eq(await claim(E2, [...inst, { uuid: 'demo-B2==', start_time: '2026-12-10T12:30:00Z' }]), ['/demo//B==', 'demo-B2=='], '同一场开了两次都算');
// 挨得很近的两场：按开会时刻离谁近归谁
const N1 = await event('11122233344', '2026-12-08T19:00:00+08', '2026-12-08T20:00:00+08'), N2 = await event('11122233344', '2026-12-08T20:30:00+08', '2026-12-08T21:30:00+08');
const near = [{ uuid: 'near-1', start_time: '2026-12-08T11:01:00Z' }, { uuid: 'near-2', start_time: '2026-12-08T12:28:00Z' }];
eq([await claim(N2, near), await claim(N1, near)], [['near-2'], ['near-1']], '接连两场各归各的');
await call(null, "select zoom_instance_save($1,'demo-A==','[{\"name\":\"虚构甲\",\"email\":\"\"}]'::jsonb,null)", [E1]);
await call(null, "select zoom_instance_save($1,'demo-A==',null,'[0:01] 虚构甲：你好')", [E1]);
await call(null, "select zoom_instance_save($1,'demo-A==','[]'::jsonb,'串场')", [E2]);
const za = await one("select participants, transcript from zoom_instance where uuid='demo-A=='");
eq([za.participants.length, za.transcript], [1, '[0:01] 虚构甲：你好'], '分两次存互不覆盖，别的会改不了它');
const w = (await call(null, 'select from_ts::int f, to_ts::int t from zoom_event_window($1)', [E1]))[0];
eq([w.f, w.t], [Date.parse('2026-12-03T18:00:00+08:00') / 1000, Date.parse('2026-12-03T23:00:00+08:00') / 1000], '时段');

// ---------- 三、日历写入失败 ----------
const S = (await one("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,scheduled_by) values('seminar','med','2026-12-20','2026-12-20T20:00:00+08',60,'2026-12-20T18:00:00+08',$1) returning id", [R])).id;
await q('delete from calendar_job');
const J = (await one("insert into calendar_job(session_id,act,status,attempts,last_error) values($1,'upsert','failed',5,'飞书返回 190002：虚构报错') returning id", [S])).id;
const todos = async () => (await as(R, () => q('select 1'))) && (await q("select user_id, title, link from todo_src_x_calendar_failed where obj_id=$1", [S]));
let td = await todos();
ok(td.some((x) => x.user_id === R) && td.some((x) => x.user_id === O) && !td.some((x) => x.user_id === M), '排期人和组织者有待办');
ok(/没能写进中心日历，已试 5 次：飞书返回 190002/.test(td[0].title), td[0].title);
eq((await call(R, 'select session_id from api.calendar_failed')).length, 1, '排期人看得到失败的场次');
eq((await call(M, 'select session_id from api.calendar_failed')).length, 0, '别人看不到');
await raises(/由排期的人/, () => call(M, 'select retry_calendar($1)', [S]));
await call(O, 'select retry_calendar($1)', [S]);
eq(await one('select status, attempts, last_error from calendar_job where id=$1', [J]), { status: 'queued', attempts: 0, last_error: null }, '重新排队');
eq((await todos()).length, 0, '重试后待办消掉');
await raises(/已在重试/, () => call(O, 'select retry_calendar($1)', [S]));
// 旧的失败、后来又改排写成了的不算
await q("update calendar_job set status='failed', attempts=5 where id=$1", [J]);
await q("insert into calendar_job(session_id,act,status) values($1,'upsert','done')", [S]);
eq((await todos()).length, 0, '只看最近一次');
// 日历读进来的（没有排期人）也有人管；会开过了自动消掉
await q('delete from calendar_job'); await q('update meeting_session set scheduled_by=null where id=$1', [S]);
await q("insert into calendar_job(session_id,act,status,attempts) values($1,'delete','failed',5)", [S]);
td = await todos(); ok(td.length > 0 && /没能从中心日历删掉/.test(td[0].title), '没有排期人的归组织者或中心负责人');
await q('select rebuild_my_todo()'); ok((await q("select 1 from my_todo_all where kind='calendar_failed'")).length > 0, '进了总待办');
day = '2026-12-21'; await as(null, () => q('select 1'));
eq((await q("select 1 from todo_src_x_calendar_failed where obj_id=$1", [S])).length, 0, '会开过就消掉');

// ---------- 四、妙记没共享：第一次是别的原因，之后也提醒；一天一次 ----------
day = '2026-12-12';
const save = (note, body = null) => call(null, "select transcript_save($1,'feishu',$2,$3)", [E1, body, note]);
await q("update attend_event set minutes_link='https://example.feishu.cn/minutes/demo' where id=$1", [E1]);
await save('妙记还没生成'); eq(await msgs(R, '%妙记取不到%'), 0, '还没生成的不提醒');
await save('飞书返回 2091005：permission deny'); eq([await msgs(R, '%妙记取不到%'), await msgs(O, '%妙记取不到%')], [1, 1], '第二次才报没权限的也提醒');
await save('飞书返回 2091005：permission deny'); eq(await msgs(R, '%妙记取不到%'), 1, '当天不重复');
day = '2026-12-13'; await aged(); await save('飞书返回 2091005：permission deny'); eq(await msgs(R, '%妙记取不到%'), 2, '第二天还没共享再提醒');
await save('已取到', '虚构甲：你好'); eq(await msgs(R, '%妙记取不到%'), 2, '取到就停');

// ---------- 五、飞书应用凭证 ----------
const cred = async (good, err = null) => (await call(null, 'select feishu_cred_report($1,$2) r', [good, err]))[0].r;
const down = async () => (await call(null, 'select health_status() h'))[0].h.feishu_down;
const grp = async () => (await one("select count(*)::int c from feishu_outbox where target='assist' and payload::text like '%飞书应用凭证%'")).c;
await raises(/当前角色/, () => call(D1, 'select feishu_cred_report(true,null)'));
eq([await cred(true), await cred(false, '飞书返回 10014：app secret invalid'), await grp(), await down()], [false, false, 0, null], '刚取不到：可能是抖动，先不说');
await q("update feishu_cred_state set down_since = now() - interval '10 minutes', last_at = now() - interval '10 minutes'");
eq(await down(), null, '只失败过一次、没有再试过的，不算');
eq([await cred(false, '飞书返回 10014：app secret invalid'), await grp()], [true, 1], '过了 4 分钟仍取不到：协助群一条');
ok(await down() !== null, '/health 看得出来');
eq([await cred(false, 'x'), await grp()], [false, 1], '一天一次');
eq([await cred(true), await down()], [false, null], '恢复后清掉');
console.log(`sync-alerts: ${n} assertions passed`);
