// 测试会（0256）：只由中心负责人建和删；不进排期、不发通知；读日历时不被当成会议；会后查录制、妙记，取到逐字稿即完成，3 小时后不再查。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, NOW = '2026-11-30T10:00:00+08:00';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-30',false), set_config('app.now',$2,false)", [uid || '', NOW]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const D = (await q("insert into app_user(name,role) values('虚构主任','director') returning id"))[0].id;
const M = (await q("insert into app_user(name,role) values('虚构成员','member') returning id"))[0].id;
const outbox = async () => (await q('select count(*)::int c from feishu_outbox'))[0].c;
const ob0 = await outbox();

const S = '2026-11-30T10:05:00+08:00', E = '2026-11-30T10:35:00+08:00';
await raises(/中心负责人/, () => call(M, "select grant_test_create('demo_evt','https://vc.feishu.cn/j/123456789',$1,$2)", [S, E]));
const T = (await call(D, "select grant_test_create('demo_evt','https://vc.feishu.cn/j/123456789',$1,$2) id", [S, E]))[0].id;
const F = (await call(D, "select grant_test_create(null,null,$1,$2,'飞书返回 191002：no calendar access_role') id", [S, E]))[0].id;
let v = await call(D, 'select id, status, steps from api.grant_test_meeting order by status');
assert.deepEqual(v.map((x) => x.status).sort(), ['created', 'failed']); n++;
assert.match(v.find((x) => x.id === F).steps.create, /191002/); n++;
assert.equal((await call(M, 'select * from api.grant_test_meeting')).length, 0); n++;
// 不进排期、不发通知；读日历时标题对不上，不读进来
assert.equal((await q('select count(*)::int c from meeting_session'))[0].c, 0); n++;
await q("update path_param set value = to_jsonb('demo-cal@group.calendar.feishu.cn'::text) where key='calendar_id'");
await call(null, 'select * from calendar_pull_save($1::text::jsonb)', [JSON.stringify([{ id: 'demo_evt', summary: '正则测试会（可忽略）', start: Date.parse(S) / 1000 + 86400, end: Date.parse(E) / 1000 + 86400 }])]);
assert.equal((await q('select count(*)::int c from meeting_session'))[0].c, 0); n++;
assert.equal(await outbox(), ob0); n++;

// 定时任务：开始 5 分钟后才查；4 分钟内不重复查
assert.equal((await call(null, 'select * from grant_test_todo()')).length, 0); n++;
NOW = '2026-11-30T10:40:00+08:00';
await raises(/当前角色/, () => call(D, 'select * from grant_test_todo()'));
let todo = await call(null, 'select * from grant_test_todo()');
assert.deepEqual(todo.map((x) => x.id), [T]); n++;
await call(null, "select grant_test_progress($1, $2::text::jsonb)", [T, JSON.stringify({ vc_meeting_id: 'demo_vc_1', steps: { list: '找到会议 1 场', recording: '飞书返回 124002：录制还在生成' } })]);
assert.equal((await call(null, 'select * from grant_test_todo()')).length, 0); n++;
NOW = '2026-11-30T10:45:00+08:00';
todo = await call(null, 'select * from grant_test_todo()');
assert.equal(todo[0].vc_meeting_id, 'demo_vc_1'); n++;
await call(null, "select grant_test_progress($1, $2::text::jsonb)", [T, JSON.stringify({ minute_token: 'demominutetok', minutes_owner: 'demo-union-d', transcript_ok: true, transcript_len: 345, transcript_head: '虚构'.repeat(150), steps: { meta: 'ok', transcript: 'ok' } })]);
v = (await call(D, 'select * from api.grant_test_meeting where id=$1', [T]))[0];
assert.deepEqual([v.status, v.minute_token, v.minutes_owner, v.transcript_len, v.transcript_head.length, v.tries], ['done', 'demominutetok', 'demo-union-d', 345, 200, 2]); n++;
assert.equal(v.steps.recording, '飞书返回 124002：录制还在生成'); assert.equal(v.steps.transcript, 'ok'); n++;
// 3 小时还没取到的不再查
const G = (await call(D, "select grant_test_create('demo_evt2','https://vc.feishu.cn/j/987654321',$1,$2) id", ['2026-11-30T11:00:00+08:00', '2026-11-30T11:30:00+08:00']))[0].id;
NOW = '2026-11-30T14:01:00+08:00';
assert.equal((await call(null, 'select * from grant_test_todo()')).length, 0); n++;
assert.equal((await q('select status from grant_test_meeting where id=$1', [G]))[0].status, 'gave_up'); n++;
// 删除日程：只由中心负责人
await raises(/中心负责人/, () => call(M, 'select grant_test_deleted($1)', [T]));
await raises(/中心负责人/, () => call(M, 'select grant_test_event($1)', [T]));
assert.equal((await call(D, 'select grant_test_event($1) e', [T]))[0].e, 'demo_evt'); n++;
await call(D, "select grant_test_deleted($1, '飞书返回 -1：网络错误')", [T]);
assert.equal((await q('select status from grant_test_meeting where id=$1', [T]))[0].status, 'done'); n++;
await call(D, 'select grant_test_deleted($1)', [T]);
v = (await call(D, 'select status, steps, deleted_at from api.grant_test_meeting where id=$1', [T]))[0];
assert.equal(v.status, 'deleted'); assert.equal(v.steps.delete, '日程已删除'); assert.ok(v.deleted_at); n++;
assert.equal(await outbox(), ob0); n++;
console.log(`grant-test-meeting: ${n} assertions passed`);
