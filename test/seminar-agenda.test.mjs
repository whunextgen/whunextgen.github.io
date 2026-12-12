// 研讨会开会前一小时发议程、提醒组织者处理投稿（0264）。只用虚构人员和虚构群编号
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = 'false' where key = 'auto_cancel_empty_seminar'");   // 本文件测的是别的；截止时自动取消另见 apply-deeplink.test.mjs
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, NOW = '2026-12-01T10:00:00+08:00';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', new Date(Date.parse(NOW) + 8 * 3600e3).toISOString().slice(0, 10), NOW]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const tick = () => call(null, 'select meeting_schedule_tick()');
let seen = 0;
const fresh = async () => { const r = await q('select id, target, user_id, status, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };
await q("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key in ('schedule_live_from','agenda_from')");
let seq = 0;
const userAccount = async (name, oid = `ou_agendademo${String(++seq).padStart(3, '0')}`) => (await q('insert into app_user(name,feishu_open_id) values($1,$2) returning id', [name, oid]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const O1 = await user('虚构组织甲'), O2 = await user('虚构组织乙'), O3 = await user('虚构停用组织'), M = await user('虚构成员'), P = await user('虚构汇报人');
await q('update app_user set active = false where id = $1', [O3]);
await q("insert into seminar_organizer(seminar,user_id) values ('cog',$1),('cog',$2),('cog',$3)", [O1, O2, O3]);
await q("insert into feishu_chat(id,name) values ('oc_democogchatxx','虚构认知群')");
await q("update seminar set chat_id = 'oc_democogchatxx' where code = 'cog'");
// 本期（11-23 起）的两份投稿：一份已接收为口头报告，一份待决定；医疗研讨会也有一份待决定（不算在认知基础里）
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [P]))[0].id;
const unit = async (code, name) => (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$2,$3,'paper',$4,true,false,'project') returning id", [code, name, P, topic]))[0].id;
const snap = async (u) => (await q("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2026-11-23',1,'https://example.com/demo',$2) returning id", [u, P]))[0].id;
const s1 = await snap(await unit('DEMO-T-1', '虚构单元一')), s2 = await snap(await unit('DEMO-T-2', '虚构单元二')), s3 = await snap(await unit('DEMO-T-3', '虚构单元三'));
await q("insert into snapshot_pitch(snapshot_id,seminar,status,format,minutes,decided_at) values($1,'cog','accepted','oral',10,now())", [s1]);
const P2 = (await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'cog','pending') returning id", [s2]))[0].id;
await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'med','pending')", [s3]);
// 三场：认知基础研讨会 12-03 19:00（截止 17:00）；医疗研讨会没填截止（不会有截止提醒）；联席会议、讲座同一时间（不发议程）
const mk = (kind, sem, start, cfp) => q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at) values($1,$2,$3::timestamptz::date,$3::timestamptz,90,$4::timestamptz,now()) returning id", [kind, sem, start, cfp]).then((r) => r[0].id);
const S = await mk('seminar', 'cog', '2026-12-03T19:00:00+08:00', '2026-12-03T17:00:00+08:00');
await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until) values('seminar','med','2026-12-04','2026-12-04T19:00:00+08',60,'2026-12-04T17:00:00+08')");
const SMED = (await q("select id from meeting_session where seminar = 'med'"))[0].id;
await q('alter table meeting_session drop constraint meeting_session_check1');   // 允许研讨会截止为空（0258 起排期可不填，这里直接模拟空值）
await q('update meeting_session set cfp_until = null where id = $1', [SMED]);
await mk('council', null, '2026-12-03T19:00:00+08:00', null);
await mk('lecture', null, '2026-12-03T19:00:00+08:00', null);
await q('update meeting_session set cfp_sent_at = now(), preview_sent_at = now(), remind_sent_at = now()');   // 征稿、征稿提醒、讲座预告已发过（这里只看议程和组织者提醒）
await fresh();

// 截止前不提醒；截止时还有待决定的，私信组织者（停用的不发），只一次
NOW = '2026-12-03T16:59:00+08:00'; await tick();
assert.equal((await fresh()).length, 0); n++;
NOW = '2026-12-03T17:00:00+08:00'; await tick(); await tick();
let rows = await fresh();
assert.deepEqual(rows.map((r) => r.user_id).sort(), [O1, O2].sort()); n++;
assert.equal(rows[0].payload.text, '研讨会报告申请待处理：「认知基础」主题研讨会征稿已截止，本场还有 1 份报告申请待你决定接收（口头报告或海报），请在开会前一小时议程发出前处理完。'); n++;
assert.deepEqual([rows[0].payload.url, rows[0].payload.btn], ['#/iterate', '去处理报告申请']); n++;
// 议程：开会前一小时以前不发
NOW = '2026-12-03T17:59:00+08:00'; await tick();
assert.equal((await fresh()).length, 0); n++;
// 开会前一小时：议程发到研讨会群和大群；联席会议、讲座不发；还有待决定的，再私信组织者
NOW = '2026-12-03T18:00:00+08:00'; await tick(); await tick();
rows = await fresh();
const agenda = rows.filter((r) => r.payload.ref?.kind === 'agenda');
assert.deepEqual(agenda.map((r) => r.target).sort(), ['group', 'oc_democogchatxx'].sort()); n++;
const card = agenda[0].payload.card;
assert.equal(card.title, '认知基础主题研讨会 · 议程'); n++;
assert.deepEqual(card.list, { title: '议程', items: ['1. 虚构单元一（口头报告 10 分钟）'] }); n++;
assert.deepEqual(card.fields.slice(0, 2), [['时间（北京时间）', '12月3日（周四）19:00'], ['时长', '90 分钟']]); n++;
assert.equal(card.buttons[0].text, '查看议程'); n++;
assert.equal(rows.filter((r) => r.payload.ref?.kind === 'agenda' && /联席|讲座/.test(r.payload.text)).length, 0); n++;
const dm2 = rows.filter((r) => r.user_id);
assert.deepEqual(dm2.map((r) => r.user_id).sort(), [O1, O2].sort()); n++;
assert.equal(dm2[0].payload.text, '研讨会报告申请待处理：「认知基础」主题研讨会的议程已发出，还有 1 篇没处理；现在接收的会更新到议程卡片上。'); n++;
const sess = (await q('select agenda_outbox from meeting_session where id=$1', [S]))[0];
assert.deepEqual([...sess.agenda_outbox].map(Number).sort(), agenda.map((r) => Number(r.id)).sort()); n++;   // 记下发出的消息
assert.ok(!/请假|缺席|补看/.test(JSON.stringify(rows))); n++;

// 议程发出后接收了第二份：已发出的原地改；一分钟内再变不再改，过一分钟改最新的
await q("update feishu_outbox set status = 'sent', sent_at = now() where id = any($1)", [sess.agenda_outbox]);
await call(O1, "select decide_pitch($1, true, null, 'poster')", [P2]);
NOW = '2026-12-03T18:00:30+08:00'; await tick();
assert.equal((await fresh()).filter((r) => r.payload.edit_of).length, 0); n++;
NOW = '2026-12-03T18:01:00+08:00'; await tick(); await tick();
rows = (await fresh()).filter((r) => r.payload.edit_of);
assert.deepEqual(rows.map((r) => Number(r.payload.edit_of)).sort(), [...sess.agenda_outbox].map(Number).sort()); n++;
assert.deepEqual(rows[0].payload.card.list.items, ['1. 虚构单元一（口头报告 10 分钟）', '2. 虚构单元二（海报 5 分钟）']); n++;
// 0328：议程卡片停在发送中（worker 已认领、还没回执）时也要另写 edit_of，不覆盖 worker 已读走的 payload
await q("delete from feishu_outbox where payload->>'edit_of' = any($1::text[])", [sess.agenda_outbox.map(String)]);
await q("update feishu_outbox set status = 'sending' where id = any($1)", [sess.agenda_outbox]);
await q("update snapshot_pitch set minutes = 15 where id = $1", [P2]);
NOW = '2026-12-03T18:02:00+08:00'; await tick();
rows = (await fresh()).filter((r) => r.payload.edit_of);
assert.deepEqual(rows.map((r) => Number(r.payload.edit_of)).sort(), [...sess.agenda_outbox].map(Number).sort()); n++;
assert.match(JSON.stringify(rows[0].payload.card.list.items), /海报 15 分钟/); n++;
assert.match((await q('select payload from feishu_outbox where id = $1', [sess.agenda_outbox[0]]))[0].payload.text, /口头报告 10 分钟/); n++;
// 开会以后不再改
await q("update snapshot_pitch set format = 'oral', minutes = 10 where id = $1", [P2]);
NOW = '2026-12-03T19:00:00+08:00'; await tick();
assert.equal((await fresh()).filter((r) => r.payload.edit_of).length, 0); n++;

// 医疗研讨会：截止为空，不发截止提醒；议程没有接收的报告，写一行；仍有待决定的，议程发出时私信组织者（医疗没有组织者，不发）
await q("insert into seminar_organizer(seminar,user_id) values ('med',$1)", [O2]);
NOW = '2026-12-04T17:30:00+08:00'; await tick();
assert.equal((await fresh()).length, 0); n++;
NOW = '2026-12-04T18:00:00+08:00'; await tick();
rows = await fresh();
const ma = rows.filter((r) => r.payload.ref?.kind === 'agenda');
assert.deepEqual(ma.map((r) => r.target), ['group']); n++;                                                 // 医疗没选群：只发大群
assert.deepEqual(ma[0].payload.card.list, { title: '议程', items: ['本场还没有接收的报告。'], muted: true }); n++;
assert.match(ma[0].payload.text, /议程：本场还没有接收的报告。$/); n++;
assert.deepEqual(rows.filter((r) => r.user_id).map((r) => r.user_id), [O2]); n++;                         // 只私信医疗的组织者
assert.equal((await q('select host_remind_sent_at from meeting_session where id=$1', [SMED]))[0].host_remind_sent_at, null); n++;

// 没有待决定的不提醒
const S2 = await mk('seminar', 'cog', '2026-12-10T19:00:00+08:00', '2026-12-10T17:00:00+08:00');
await q('update meeting_session set remind_sent_at = now() where id = $1', [S2]);
await fresh();
await q("update snapshot_pitch set status = 'declined' where status = 'pending'");
NOW = '2026-12-10T17:00:00+08:00'; await tick();
assert.equal((await fresh()).filter((r) => r.user_id && !/^会议未开：/.test(r.payload.text)).length, 0); n++;   // 前面没开的那一场另有「会议未开」私信（0381）
NOW = '2026-12-10T18:00:00+08:00'; await tick();
rows = await fresh();
assert.equal(rows.filter((r) => r.user_id).length, 0); assert.equal(rows.filter((r) => r.payload.ref?.kind === 'agenda').length, 2); n++;
assert.equal((await q('select host_remind_sent_at, host_remind2_sent_at from meeting_session where id=$1', [S2]))[0].host_remind2_sent_at, null); n++;
console.log(`seminar-agenda: ${n} assertions passed`);
