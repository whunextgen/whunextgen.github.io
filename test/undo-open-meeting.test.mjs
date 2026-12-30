// 误点「开会」可以撤销（0421，议题 #230）：开会时一条记录都没有的，回到开会前。只用虚构人员和虚构编号。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = 'false' where key = 'auto_cancel_empty_seminar'");   // 本文件测撤销开会，截止自动取消另见 apply-deeplink.test.mjs
await db.exec("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");   // 上线保护时段已过，签到通知照发
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
at('2026-12-11T10:00:00+08:00');
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const one = async (sql, p = []) => (await q(sql, p))[0];
const tick = () => call(null, 'select meeting_schedule_tick() k');
const live = () => call(null, 'select meeting_live_tick() k');
let seq = 0;
const user = async (name, role = 'member') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};

const O = await user('虚构组织甲'), O2 = await user('虚构组织乙'), M = await user('虚构成员');
await q("insert into seminar_organizer(seminar,user_id) values ('cog',$1),('cog',$2),('fin',$1),('fin',$2)", [O, O2]);
const sched = (on, time, cfpOn, cfpTime) => call(O, 'select schedule_session($1,$2,$3,$4,$5,$6,$7,$8,$9) v', ['seminar', 'cog', on, time, 90, cfpOn, cfpTime, null, null]).then((r) => r[0].v);

// ---------- 一、会议时间还没到就点了「开会」：补建的临时场次一并撤销，排期的那一场不受影响 ----------
const S1 = await sched('2026-12-12', '20:00', '2026-12-12', '18:00');
const E1 = (await call(O, "select open_meeting('seminar','cog') v"))[0].v; n++;
const adhoc = await one("select id, source, status from meeting_session where event_id = $1", [E1]);
assert.equal(adhoc.source, 'adhoc'); n++;
assert.equal((await one('select status, event_id from meeting_session where id = $1', [S1])).status, 'scheduled'); n++;
const u1 = (await call(O, 'select undo_meeting_open($1) r', [E1]))[0].r;
assert.equal(u1.undone, true); n++;
assert.equal(u1.adhoc, true); n++;
assert.equal((await one('select count(*)::int c from attend_event where id = $1', [E1])).c, 0); n++;          // 这场会不在了
assert.equal((await one('select count(*)::int c from meeting_session where event_id = $1', [E1])).c, 0); n++; // 临时场次也删掉
assert.equal((await one('select status, event_id from meeting_session where id = $1', [S1])).status, 'scheduled'); n++;
assert.equal((await one('select count(*)::int c from api.meeting')).c, 0); n++;                                // 会议现场不再有这一场

// ---------- 二、开会时间没到、前后两小时内有排期：走了这一场，撤销后排期的那一场回到已排期 ----------
at('2026-12-11T10:00:00+08:00');
const S2 = await sched('2026-12-11', '10:30', '2026-12-11', '10:20');
const E2 = (await call(O, "select open_meeting('seminar','cog') v"))[0].v; n++;
assert.equal((await one('select status, event_id from meeting_session where id = $1', [S2])).status, 'open'); n++;
await live();                                                                                                // 发签到通知
const sent = await one('select signin_sent_at from meeting_session where id = $1', [S2]);
assert.ok(sent.signin_sent_at); n++;
const u2 = (await call(O, 'select undo_meeting_open($1) r', [E2]))[0].r;
assert.equal(u2.undone, true); n++;
assert.equal(u2.adhoc, false); n++;
const s2 = await one('select status, event_id, auto_opened, signin_sent_at from meeting_session where id = $1', [S2]);
assert.equal(s2.status, 'scheduled'); n++;
assert.equal(s2.event_id, null); n++;
assert.equal(s2.signin_sent_at, null); n++;                                                                   // 到点重新发签到通知
assert.equal((await one('select count(*)::int c from attend_event where id = $1', [E2])).c, 0); n++;
assert.equal((await one("select count(*)::int c from feishu_outbox where status = 'queued' and payload->>'url' = $1", [`#/live/${E2}`])).c, 0); n++;   // 还没发出去的签到卡片不再发
assert.ok((await one("select count(*)::int c from feishu_outbox where payload->>'text' like '%刚才的签到通知是误点%'")).c > 0); n++;                             // 群里说一声
assert.equal((await one("select count(*)::int c from object_event where obj_kind = 'session' and event = 'unopened'")).c, 1); n++;

// 到点仍会自动开会，签到时是一个新的签到码
at('2026-12-11T10:30:00+08:00');
await tick();
const again = await one('select id, status, event_id from meeting_session where id = $1', [S2]);
assert.equal(again.status, 'open'); n++;
assert.ok(again.event_id && again.event_id !== E2); n++;

// ---------- 三、已经有人签到：不能撤销 ----------
at('2026-12-11T10:00:00+08:00');
await call(O, 'select end_meeting($1)', [again.event_id]);                                                     // 先把到点自动开的那一场散掉
const E3 = (await call(O, "select open_meeting('seminar','cog') v"))[0].v;
const code3 = (await one('select code from attend_event where id = $1', [E3])).code;
await call(M, 'select check_in($1)', [code3]);
await raises(/已经有人签到/, () => call(O, 'select undo_meeting_open($1)', [E3]));
assert.equal((await one('select count(*)::int c from attend_event where id = $1', [E3])).c, 1); n++;            // 这一场还在

// ---------- 四、散过会、写过纪要：不能撤销 ----------
await call(O, 'select end_meeting($1)', [E3]);
await raises(/已经散会/, () => call(O, 'select undo_meeting_open($1)', [E3]));
const E4 = (await call(M, "select open_meeting('other', null, '虚构临时会') v"))[0].v;
await call(M, "select set_meeting_minutes($1, 'https://example.invalid/demo-minutes', '虚构纪要')", [E4]);
await raises(/已经写了纪要/, () => call(M, 'select undo_meeting_open($1)', [E4]));
await call(M, 'select end_meeting($1)', [E4]);

// ---------- 五、只有能开这场会的人能撤销 ----------
const E5 = (await call(M, "select open_meeting('other', null, '虚构临时会二') v"))[0].v;
await raises(/由开会的人撤销开会/, () => call(O, 'select undo_meeting_open($1)', [E5]));
assert.equal((await call(M, 'select undo_meeting_open($1) r', [E5]))[0].r.undone, true); n++;                   // 本人开的可以撤销

// ---------- 六、排期的那一场已经到开会时间：不能撤销（这一场不开请在排期里取消） ----------
await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until) values ('seminar','fin','2026-12-11','2026-12-11T09:30:00+08',60,'2026-12-11T09:00:00+08')");
const E6 = (await call(O, "select open_meeting('seminar','fin') v"))[0].v;
await raises(/已经到开会时间/, () => call(O, 'select undo_meeting_open($1)', [E6]));

console.log(`undo meeting open: ${n} 项通过`);
