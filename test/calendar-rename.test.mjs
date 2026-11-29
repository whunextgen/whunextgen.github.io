// 中心日历上的日程改名（0260）：只由中心负责人提；定时任务取、存结果；改名后读日历不重复建场次；原地改找原消息的分项。只用虚构数据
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

// 对照表有新名称
const map = Object.fromEntries((await q('select pattern, seminar from calendar_title_map')).map((x) => [x.pattern, x.seminar]));
assert.deepEqual([map['认知基础研讨会'], map['人文社会研讨会'], map['医疗研讨会'], map['金融研讨会']], ['cog', 'hum', 'med', 'fin']); n++;

// 只由中心负责人提；同一个标题不重复排
await raises(/中心负责人/, () => call(M, "select calendar_rename('AI+人文会议','人文社会研讨会')"));
await raises(/相同/, () => call(D, "select calendar_rename('人文社会研讨会','人文社会研讨会')"));
const R = (await call(D, "select calendar_rename('AI+人文会议','人文社会研讨会') id"))[0].id;
await raises(/已在改名队列/, () => call(D, "select calendar_rename('AI+人文会议','人文社会研讨会')"));
assert.equal((await call(M, 'select * from api.calendar_rename')).length, 0); n++;
// 定时任务：取出算一次；有改不成的下一轮再试，五次后记为失败；全部改成即办结
await raises(/当前角色/, () => call(D, 'select * from calendar_rename_todo()'));
assert.deepEqual((await call(null, 'select * from calendar_rename_todo()')).map((x) => x.from_title), ['AI+人文会议']); n++;
await call(null, "select calendar_rename_done($1,$2::text::jsonb,'改了 1 / 2 个')", [R, JSON.stringify([{ event_id: 'demo_root', kind: '重复日程', ok: true }, { event_id: 'demo_root_1765800000', kind: '重复日程里单独改过的那一次', ok: false, error: '飞书返回 191002：虚构' }])]);
assert.equal((await q('select status from calendar_rename where id=$1', [R]))[0].status, 'queued'); n++;
await call(null, 'select * from calendar_rename_todo()');
await call(null, "select calendar_rename_done($1,$2::text::jsonb,'改了 2 / 2 个')", [R, JSON.stringify([{ event_id: 'demo_root', kind: '重复日程', ok: true }, { event_id: 'demo_root_1765800000', kind: '重复日程里单独改过的那一次', ok: true }])]);
const v = (await call(D, 'select * from api.calendar_rename where id=$1', [R]))[0];
assert.equal(v.status, 'done'); assert.equal(v.results.length, 2); assert.equal(v.tries, 2); n++;
assert.equal((await call(null, 'select * from calendar_rename_todo()')).length, 0); n++;
const F = (await call(D, "select calendar_rename('AI+医疗多模态','医疗研讨会') id"))[0].id;
for (let i = 0; i < 5; i++) { await call(null, 'select * from calendar_rename_todo()'); await call(null, "select calendar_rename_done($1,$2::text::jsonb,'没有授权')", [F, JSON.stringify([{ event_id: '', kind: '', ok: false, error: '没有授权' }])]); }
assert.equal((await q('select status from calendar_rename where id=$1', [F]))[0].status, 'failed'); n++;

// 一个也没找到的不算办结（0261）：下一轮再找，五次后记为失败
const E = (await call(D, "select calendar_rename('AI +金融项目会','金融研讨会') id"))[0].id;
await call(null, 'select * from calendar_rename_todo()');
await call(null, "select calendar_rename_done($1,'[]'::jsonb,'读到 3 个日程，没有标题为「AI +金融项目会」的')", [E]);
assert.equal((await q('select status from calendar_rename where id=$1', [E]))[0].status, 'queued'); n++;
for (let i = 0; i < 4; i++) { await call(null, 'select * from calendar_rename_todo()'); await call(null, "select calendar_rename_done($1,'[]'::jsonb,'没找到')", [E]); }
assert.equal((await q('select status from calendar_rename where id=$1', [E]))[0].status, 'failed'); n++;
// 第一轮没办成的（改不成的、一个也没找到的）重新排队；全部改成的不动
const requeue = readFileSync('supabase/migrations/0261_calendar_rename_retry.sql', 'utf8').match(/update calendar_rename set status = 'queued'[^;]*;/)[0];
await q(requeue);
assert.deepEqual((await q('select id, status, tries from calendar_rename where id = any($1) order by created_at', [[R, F, E]])).map((x) => [x.status, x.tries]), [['done', 2], ['queued', 0], ['queued', 0]]); n++;
// 改名前后读日历：按日程编号对上，不重复建场次
const ts = (iso) => Math.floor(Date.parse(iso) / 1000);
const pull = (summary) => call(null, 'select * from calendar_pull_save($1::text::jsonb)', [JSON.stringify([
  { id: 'demo_root_1764594000', summary, start: ts('2026-12-02T21:00:00+08:00'), end: ts('2026-12-02T22:00:00+08:00') },
  { id: 'demo_root_1765198800', summary, start: ts('2026-12-09T21:00:00+08:00'), end: ts('2026-12-09T22:00:00+08:00') }])]);
await call(D, "select save_calendar_title('AI+人文会议','seminar','hum')");
await pull('AI+人文会议');
const before = await q("select id, cal_event_id from meeting_session where seminar = 'hum' order by starts_at");
assert.equal(before.length, 2); n++;
await pull('人文社会研讨会');
const after = await q("select id, cal_event_id from meeting_session where seminar = 'hum' order by starts_at");
assert.deepEqual(after, before); n++;
// 心理认知组例会原来不在对照表里，改名后按新名称读进来
await call(null, 'select * from calendar_pull_save($1::text::jsonb)', [JSON.stringify([{ id: 'demo_cog_1764594000', summary: '认知基础研讨会', start: ts('2026-12-07T17:00:00+08:00'), end: ts('2026-12-07T18:00:00+08:00') }])]);
assert.equal((await q("select count(*)::int c from meeting_session where seminar = 'cog'"))[0].c, 1); n++;

console.log(`calendar-rename: ${n} assertions passed`);
