// 在 Zoom 上开的会、发出去的卡片原地改（0259）。只用虚构数据（会议号、密码、群编号都是虚构的）
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, NOW = '2026-11-28T20:00:00+08:00';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', NOW.slice(0, 10), NOW]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const D = (await q("insert into app_user(name,role) values('虚构主任','director') returning id"))[0].id;
await q("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
await call(D, "select save_calendar_title('AI+人文会议','seminar','hum')");
const ts = (iso) => Math.floor(Date.parse(iso) / 1000);
const ev = (extra = {}) => ({ id: 'demo_hum_1', summary: 'AI+人文会议', start: ts('2026-12-01T21:00:00+08:00'), end: ts('2026-12-01T22:00:00+08:00'), url: 'https://vc.feishu.cn/j/111222333', ...extra });
const pull = (items) => call(null, 'select * from calendar_pull_save($1::text::jsonb)', [JSON.stringify(items)]);
const sess = async () => (await q("select * from meeting_session where cal_event_id = 'demo_hum_1'"))[0];

// 上线前读进来的：只有飞书会议（与线上 11-29 的情形相同）
await pull([ev()]);
let s = await sess();
assert.equal(s.cal_url, 'https://vc.feishu.cn/j/111222333'); assert.equal(s.zoom_id, null); n++;
// 征稿发出（开会前 72 小时内），卡片记下是哪一场；模拟已发出
NOW = '2026-11-29T05:00:00+08:00';
await call(null, 'select meeting_schedule_tick()');
const cfp = (await q("select id, target, payload from feishu_outbox where payload->>'text' like '研讨会征稿：「人文社会」%' order by id"))[0];
assert.equal(cfp.target, 'group'); assert.deepEqual(cfp.payload.ref, { session: s.id, kind: 'cfp' }); assert.match(cfp.payload.text, /会议链接：https:\/\/vc\.feishu\.cn\/j\/111222333/); n++;
// 本迁移以前发的那一条没有 ref（线上的 1176）：去掉 ref 模拟，两条都标为已发
const legacy = (await q("insert into feishu_outbox(target,payload,status,sent_at) select target, payload - 'ref', 'sent', now() from feishu_outbox where id=$1 returning id", [cfp.id]))[0].id;
// 0328：征稿卡片停在发送中（worker 已认领、还没回执）时也要对上，另写 edit_of，不覆盖 worker 已读走的 payload
await q("update feishu_outbox set status='sending' where id=$1", [cfp.id]);
const before = (await q('select max(id)::int m from feishu_outbox'))[0].m;

// 下一轮读日历：说明里写着 Zoom → 以 Zoom 为准（已有的场次也改）；只改链接，不发更改通知，把发出的征稿卡片原地改
await pull([ev({ zoom_id: '89971825322', zoom_url: null, zoom_pwd: '123456' })]);
s = await sess();
assert.deepEqual([s.cal_url, s.zoom_id, s.zoom_pwd], ['https://zoom.us/j/89971825322', '89971825322', '123456']); n++;
let rows = await q('select id, target, payload from feishu_outbox where id > $1 order by id', [before]);
assert.equal(rows.filter((r) => /改到 .*原定/.test(r.payload.text)).length, 0); n++;
assert.deepEqual(rows.map((r) => Number(r.payload.edit_of)).sort(), [cfp.id, legacy].sort()); n++;          // 新旧两条都对上
assert.match((await q('select payload from feishu_outbox where id = $1', [cfp.id]))[0].payload.text, /vc\.feishu\.cn/); n++;   // 发送中那条的原 payload 没被改掉
await q("update feishu_outbox set status='sent', sent_at=now() where id=$1", [cfp.id]);
const ed = rows[0].payload;
assert.equal(rows[0].target, 'group'); n++;
assert.ok(!JSON.stringify(ed).includes('vc.feishu.cn')); n++;                                                 // Zoom 会不给飞书链接
assert.match(ed.text, /会议链接：https:\/\/zoom\.us\/j\/89971825322。Zoom 会议号 89971825322，密码 123456。/); n++;
assert.deepEqual(ed.card.fields.find((f) => f[0] === 'Zoom 会议号 / 密码'), ['Zoom 会议号 / 密码', '89971825322 / 123456']); n++;
assert.deepEqual(ed.card.buttons.map((b) => b.text), ['提交报告申请']); n++;                                     // 征稿仍只有一个按钮
assert.equal(ed.at, cfp.payload.at); n++;                                                                     // 卡片上的时间仍是原来发出的时间
// 再读一轮没有变化：不再排；改了密码：同一条还没改的换成最新的，不另排
await pull([ev({ zoom_id: '89971825322', zoom_pwd: '123456' })]);
assert.equal((await q('select count(*)::int c from feishu_outbox where id > $1', [before]))[0].c, 2); n++;
await pull([ev({ zoom_id: '899-7182-5322', zoom_pwd: '654321' })]);
rows = await q('select payload from feishu_outbox where id > $1 order by id', [before]);
assert.equal(rows.length, 2); assert.deepEqual(rows[0].payload.card.fields.find((f) => f[0] === 'Zoom 会议号 / 密码')[1], '89971825322 / 654321'); n++;
// 写着 Zoom 链接的用那个链接（密码不进链接）
await pull([ev({ zoom_id: '89971825322', zoom_url: 'https://us02web.zoom.us/j/89971825322', zoom_pwd: '654321' })]);
assert.equal((await sess()).cal_url, 'https://us02web.zoom.us/j/89971825322'); n++;

// 到点开会：挂 Zoom 会议号，出勤和录音走 Zoom
NOW = '2026-12-01T21:00:00+08:00';
await call(null, 'select meeting_schedule_tick()');
const e = (await q('select e.zoom_id, e.feishu_no from attend_event e join meeting_session m on m.event_id = e.id where m.cal_event_id = $1', ['demo_hum_1']))[0];
assert.deepEqual([e.zoom_id, e.feishu_no], ['89971825322', null]); n++;
// 签到卡片：加入会议指向 Zoom，列出会议号和密码
await call(null, 'select meeting_live_tick()');
const sign = (await q("select payload from feishu_outbox where payload->>'text' like '签到通知：「人文社会」%'"))[0].payload;
assert.deepEqual(sign.card.buttons.map((b) => [b.text, b.url]).find((b) => b[0] === '加入会议'), ['加入会议', 'https://us02web.zoom.us/j/89971825322']); n++;
assert.ok(sign.card.fields.some((f) => f[0] === 'Zoom 会议号 / 密码') && !JSON.stringify(sign).includes('vc.feishu.cn')); n++;

// 日程里不再写 Zoom：恢复用飞书会议
await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,source,cal_event_id,cal_url,zoom_id,zoom_pwd) values('seminar','hum','2026-12-08','2026-12-08T21:00:00+08',60,'2026-12-08T19:00:00+08','calendar','demo_hum_2','https://zoom.us/j/89971825322','89971825322','123456')");
await pull([ev({ id: 'demo_hum_2', start: ts('2026-12-08T21:00:00+08:00'), end: ts('2026-12-08T22:00:00+08:00') })]);
const s2 = (await q("select cal_url, zoom_id, zoom_pwd from meeting_session where cal_event_id='demo_hum_2'"))[0];
assert.deepEqual([s2.cal_url, s2.zoom_id, s2.zoom_pwd], ['https://vc.feishu.cn/j/111222333', null, null]); n++;

// 发件：记下消息编号、取原消息、改不成记为失败（只给定时任务）
await raises(/当前角色/, () => call(D, "select outbox_sent_msg($1,'om_demo')", [cfp.id]));
await call(null, "select outbox_sent_msg($1,'om_demo_1')", [cfp.id]);
await call(null, "select outbox_sent_msg($1,'om_demo_2')", [cfp.id]);
const t = (await call(null, 'select * from outbox_edit_target($1)', [cfp.id]))[0];
assert.deepEqual([t.target, t.message_id, t.title], ['group', 'om_demo_1', '人文社会主题研讨会 · 征稿']); n++;   // 记过的不覆盖
const tl = (await call(null, 'select * from outbox_edit_target($1)', [legacy]))[0];
assert.equal(tl.message_id, null); n++;                                                                      // 旧的没记，由定时任务到群里找
const edit = (await q('select id from feishu_outbox where id > $1 order by id limit 1', [before]))[0].id;
await call(null, "select outbox_fail($1,'改原消息失败：飞书返回 230001：虚构')", [edit]);
assert.deepEqual(Object.values((await q('select status, last_error from feishu_outbox where id=$1', [edit]))[0]), ['failed', '改原消息失败：飞书返回 230001：虚构']); n++;
console.log(`zoom-sessions: ${n} assertions passed`);
