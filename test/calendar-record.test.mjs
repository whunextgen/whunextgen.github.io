// 日历上原有的会开自动录制（0265）：对上原有日程时按日程本身排一条（每个一条）；正则建的不排；上线时补排；定时任务取、存结果。只用虚构编号
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-30',false), set_config('app.now','2026-11-30T10:00:00+08',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const D = (await q("insert into app_user(name,role) values('虚构主任','director') returning id"))[0].id;
const M = (await q("insert into app_user(name,role) values('虚构成员','member') returning id"))[0].id;
const ts = (iso) => Math.floor(Date.parse(iso) / 1000);
const R1 = 'c00ee537-e82a-46d3-b2d6-2fab28fa5978', R2 = 'aaaa0000-0000-0000-0000-00000000000a';
const pull = (items) => call(null, 'select * from calendar_pull_save($1::text::jsonb)', [JSON.stringify(items)]);
const recs = async () => (await q('select root_event_id, status from calendar_record order by root_event_id')).map((x) => [x.root_event_id, x.status]);

// 读日历对上原有的例会（两次同一个重复日程、一个讲座）：每个日程本身一条
await pull([
  { id: `${R1}_1796391000`, summary: '医疗研讨会', start: ts('2026-12-04T21:30:00+08:00'), end: ts('2026-12-04T22:30:00+08:00'), url: 'https://vc.feishu.cn/j/641238205' },
  { id: `${R1}_1796995800`, summary: '医疗研讨会', start: ts('2026-12-11T21:30:00+08:00'), end: ts('2026-12-11T22:30:00+08:00'), url: 'https://vc.feishu.cn/j/641238205' },
  { id: `${R2}_1796281200`, summary: 'The Fin AI Webinar Series', start: ts('2026-12-03T15:00:00+08:00'), end: ts('2026-12-03T16:00:00+08:00') }]);
assert.equal((await q('select count(*)::int c from meeting_session'))[0].c, 3); n++;
assert.deepEqual(await recs(), [[`${R2}_0`, 'queued'], [`${R1}_0`, 'queued']].sort()); n++;
// 再读一轮不重排；正则自己建的日程不排
await pull([{ id: `${R1}_1796391000`, summary: '医疗研讨会', start: ts('2026-12-04T21:30:00+08:00'), end: ts('2026-12-04T22:30:00+08:00') }]);
const own = (await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until) values('seminar','fin','2026-12-05','2026-12-05T20:00:00+08',60,'2026-12-05T18:00:00+08') returning id"))[0].id;
await q("insert into calendar_job(session_id,act) values($1,'upsert')", [own]);
const job = (await q('select id from calendar_job where session_id=$1', [own]))[0].id;
await call(null, "select calendar_push_done($1,true,null,'bbbb0000-0000-0000-0000-00000000000b_0','https://vc.feishu.cn/j/123456789',null,null)", [job]);
assert.equal((await q('select own_event from meeting_session where id=$1', [own]))[0].own_event, true); n++;
assert.equal((await recs()).length, 2); n++;

// 定时任务取：算一次；带上往后已排出的那几次、是不是 Zoom 会
await raises(/当前角色/, () => call(D, 'select * from calendar_record_todo()'));
let todo = await call(null, 'select * from calendar_record_todo()');
const t1 = todo.find((x) => x.root_event_id === `${R1}_0`);
assert.deepEqual([t1.zoom, [...t1.instances]], [false, [`${R1}_1796391000`, `${R1}_1796995800`]]); n++;
// 存结果：改成了即办结；读不到的下一轮再试，五次后失败；不是飞书会议的跳过
await call(null, "select calendar_record_done($1,'done','日程本身：已开自动录制')", [`${R1}_0`]);
await call(null, "select calendar_record_done($1,'retry','日程本身：读日程：飞书返回 -1：网络错误')", [`${R2}_0`]);
assert.deepEqual(await recs(), [[`${R2}_0`, 'queued'], [`${R1}_0`, 'done']].sort()); n++;
for (let i = 0; i < 4; i++) { await call(null, 'select * from calendar_record_todo()'); await call(null, "select calendar_record_done($1,'retry','网络错误')", [`${R2}_0`]); }
assert.equal((await q('select status, tries from calendar_record where root_event_id=$1', [`${R2}_0`]))[0].status, 'failed'); n++;
// 中心负责人看得到，别人看不到
assert.equal((await call(M, 'select * from api.calendar_record')).length, 0); n++;
const v = await call(D, 'select root_event_id, meetings, note from api.calendar_record order by root_event_id');
assert.ok(v.some((x) => x.meetings === '「医疗」主题研讨会' && x.note === '日程本身：已开自动录制')); n++;
// Zoom 会：取的时候标出来（接口层跳过）
await q("update meeting_session set zoom_id = '89971825322' where cal_event_id = $1", [`${R1}_1796995800`]);
await q("update calendar_record set status = 'queued' where root_event_id = $1", [`${R1}_0`]);
todo = await call(null, 'select * from calendar_record_todo()');
assert.equal(todo.find((x) => x.root_event_id === `${R1}_0`).zoom, true); n++;

// 上线补排：现有排期里对上原有日程、还没开或正在开的各场
await q('delete from calendar_record');
await q("update meeting_session set status = 'done' where cal_event_id = $1", [`${R2}_1796281200`]);
const backfill = readFileSync('supabase/migrations/0265_calendar_record.sql', 'utf8').match(/insert into calendar_record \(root_event_id\)\nselect distinct[^;]*;/)[0];
await q(backfill); await q(backfill);
assert.deepEqual((await recs()).map((x) => x[0]), [`${R1}_0`]); n++;                                // 开过的、正则建的不补；重复跑不重复
// 0325：编号里的时间与实际开始时间对不上的那一次（日程整体改过时间）不逐个改，免得飞书在旧时间另造一场
const R3 = 'dddd0000-0000-0000-0000-00000000000d';
await pull([
  { id: `${R3}_${ts('2026-12-17T17:00:00+08:00')}`, summary: 'The Fin AI Webinar Series', start: ts('2026-12-17T18:00:00+08:00'), end: ts('2026-12-17T19:00:00+08:00') },
  { id: `${R3}_${ts('2026-12-24T18:00:00+08:00')}`, summary: 'The Fin AI Webinar Series', start: ts('2026-12-24T18:00:00+08:00'), end: ts('2026-12-24T19:00:00+08:00') }]);
await q("update calendar_record set status = 'queued' where root_event_id = $1", [`${R3}_0`]);
todo = await call(null, 'select * from calendar_record_todo()');
assert.deepEqual([...todo.find((x) => x.root_event_id === `${R3}_0`).instances], [`${R3}_${ts('2026-12-24T18:00:00+08:00')}`]); n++;
console.log(`calendar-record: ${n} assertions passed`);
