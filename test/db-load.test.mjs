// 减轻数据库负担（0612）：审计不记空转、只动心跳列的不记，令牌认人攒次数，日历同步不重复写 cal_seen_at，待办照常。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const audits = async (entity, id) => (await one('select count(*)::int c from audit_log where entity = $1 and entity_id = $2', [entity, id])).c;

const U = (await one("insert into app_user(name,role,feishu_open_id) values('虚构成员','member','demo-open-load') returning id")).id;

// ---------- 一、审计：改了等于没改、只动心跳列的不记，真改动照记 ----------
const S = (await one("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,source,cal_event_id,cal_seen_at) values('lecture',null,'2026-12-20','2026-12-20T12:00:00Z',60,'calendar','demo-cal-1', now() - interval '2 hours') returning id")).id;
const base = await audits('meeting_session', S);
await q('update meeting_session set minutes = minutes where id = $1', [S]);
assert.equal(await audits('meeting_session', S), base, '改了等于没改的不记'); n++;
await q("update meeting_session set cal_seen_at = now() where id = $1", [S]);
assert.equal(await audits('meeting_session', S), base, '只动 cal_seen_at 的不记'); n++;
await q("update meeting_session set minutes = 90 where id = $1", [S]);
assert.equal(await audits('meeting_session', S), base + 1, '真改动照记'); n++;
const last = await one("select detail from audit_log where entity = 'meeting_session' and entity_id = $1 order by id desc limit 1", [S]);
assert.equal(last.detail.old.minutes, 60); assert.equal(last.detail.new.minutes, 90); n++;
// 没带心跳列参数的表：只是空转的不记
const T = (await one("insert into task(title,created_by,status) values('虚构任务',$1,'open') returning id", [U]).catch(() => null))?.id;
if (T) {
  const b = await audits('task', T);
  await q('update task set title = title where id = $1', [T]);
  assert.equal(await audits('task', T), b, '其他表空转的 UPDATE 也不记'); n++;
}

// ---------- 二、日历同步：一小时内写过 cal_seen_at、别的没变的不写这一行 ----------
const seen1 = (await one('select cal_seen_at from meeting_session where id = $1', [S])).cal_seen_at;
await q("update meeting_session set cal_seen_at = now() + interval '1 minute', zoom_id = zoom_id where id = $1", [S]);
assert.equal(String((await one('select cal_seen_at from meeting_session where id = $1', [S])).cal_seen_at), String(seen1), '一小时内重写 cal_seen_at 的跳过'); n++;
await q("update meeting_session set cal_seen_at = now() + interval '1 minute', theme = '虚构主题' where id = $1", [S]);
assert.equal((await one('select theme from meeting_session where id = $1', [S])).theme, '虚构主题', '同时改了别的照写'); n++;
await q("update meeting_session set cal_seen_at = now() - interval '3 hours' where id = $1", [S]);
await q("update meeting_session set cal_seen_at = now() where id = $1", [S]);
assert.ok(Date.now() - new Date((await one('select cal_seen_at from meeting_session where id = $1', [S])).cal_seen_at).getTime() < 60e3, '超过一小时的照写'); n++;

// ---------- 三、令牌：认人时一次加上攒的次数，只改使用时间和次数的不记审计 ----------
await q("select set_config('app.uid', $1, false)", [U]);
await q("select create_api_token('虚构令牌', $1, 'zzzz', false, 30)", ['a'.repeat(64)]);
await q("select set_config('app.uid', '', false)");
const tok = await one("select id from api_token where hash = $1", ['a'.repeat(64)]);
const tb = await audits('api_token', tok.id);
const who = await one('select * from api_token_login_n($1, 7)', ['a'.repeat(64)]);
assert.equal(who.token_id, tok.id); assert.equal(who.user_id, U); assert.equal(who.can_write, false); assert.equal(who.scope, 'full'); n++;
assert.equal((await one('select calls from api_token where id = $1', [tok.id])).calls, 7, '攒的次数一次加上'); n++;
await q('select * from api_token_login($1)', ['a'.repeat(64)]);
assert.equal((await one('select calls from api_token where id = $1', [tok.id])).calls, 8, '原来的认法照用'); n++;
assert.equal(await audits('api_token', tok.id), tb, '用令牌不记审计'); n++;
await q("select set_config('app.uid', $1, false)", [U]);
await q("select log_api_read_n($1, 'read:project', 12, 4)", [tok.id]);
const rd = await one("select calls, rows from api_read_day where token_id = $1 and action = 'read:project'", [tok.id]);
assert.deepEqual([rd.calls, rd.rows], [4, 12], '攒的读取一次记上'); n++;
await q("select set_config('app.uid', '', false)");
await q("update api_token set revoked_at = now() where id = $1", [tok.id]);
assert.equal(await audits('api_token', tok.id), tb + 1, '停用照记'); n++;
assert.equal((await q('select * from api_token_login_n($1, 1)', ['a'.repeat(64)])).length, 0, '停用后认不出'); n++;

// ---------- 四、本人待办照常、通知队列的索引在 ----------
await q("select set_config('app.uid', $1, false)", [U]);
await q('select * from api.my_todo');
await q("select set_config('app.uid', '', false)");
assert.equal((await q('select * from my_todo_mine()')).length, 0, '没有登录身份的取不到待办'); n++;
const idx = (await q("select indexname from pg_indexes where tablename = 'feishu_outbox'")).map((r) => r.indexname);
for (const i of ['feishu_outbox_kind_alert', 'feishu_outbox_failed_open', 'feishu_outbox_card_open']) { assert.ok(idx.includes(i), i); n++; }
assert.equal(typeof (await one('select outbox_alert_tick() k')).k, 'number'); n++;
assert.equal(typeof (await one('select outbox_card_done_tick() k')).k, 'number'); n++;

console.log(`db-load: ${n} assertions passed`);
