// 联席会议自动议程与开会联动（0316）。只用虚构人员、虚构课题和虚构群编号。核对：
// 一、研究单元申请自填的会议日期须是在正则开过的联席会议；不填的自动生成议题；正则开会以前提交的申请修改时可保留原来的日期；
// 二、研究单元的议题在线表决，不列入会上议程、不挂到会上；
// 三、课题档次申请自动生成的议题列入 72 小时通知的议程，到点自动开会挂到会上；
// 四、上一场会没表决的议题，下一场开会时挂到新的一场；临时开的联席会议（没有排期）也挂上议程；
// 五、助理录入会外评定结果的，撤下这份申请自动生成的议题。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, uid, sql, p = []) => { await assert.rejects(call(uid, sql, p), re); n++; };
const tick = () => call(null, 'select meeting_schedule_tick() k');
let seen = 0;
const fresh = async () => { const r = await q('select id, target, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };

let seq = 0;
const user = async (name, role = 'member', rank = 'intern') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const D = await user('虚构主任', 'director'), TO = await user('虚构课题负责人', 'member', 'researcher');
const V1 = await user('虚构研究员甲', 'member', 'researcher'), V2 = await user('虚构研究员乙', 'member', 'pi');
const A = await user('虚构助理员', 'member', 'assistant'), A2 = await user('虚构助理员乙', 'member', 'assistant');
const T1 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T1','虚构课题甲',$1,'big',true,false,'project') returning id", [TO])).id;
const T2 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T2','虚构课题乙',$1,'big',true,false,'project') returning id", [TO])).id;
await call(null, 'select feishu_chat_save($1::text::jsonb)', [JSON.stringify([{ chat_id: 'oc_democouncilgrp', name: '虚构联席会议群' }])]);
at('2026-12-10T10:00:00+08:00');
await call(D, 'select set_council_chat($1)', ['oc_democouncilgrp']);
const pu = 'select propose_unit($1,$2,$3,$4,$5,$6,null) v';
const motionOf = (kind, ref) => one('select * from motion where ref_kind = $1 and ref_id = $2 order by created_at desc limit 1', [kind, ref]);

// ---------- 一、研究单元申请自填的会议日期 ----------
await raises(/2026-12-08 没有在正则开过联席会议/, A, pu, [null, T1, '虚构单元甲', '2026-12-08', '2026-12-08', '虚构说明']);
await raises(/2026-11-24 没有在正则开过联席会议/, A, pu, [null, T1, '虚构单元甲', '2026-11-24', '2026-11-24', '虚构说明']);   // 新提交的不能填正则开会以前的日期
await q("insert into attend_event(kind,held_on,recorded_by,started_at,ended_at) values('council','2026-12-03',$1,'2026-12-03T15:00:00+08','2026-12-03T16:00:00+08')", [D]);
const UH = (await call(A, pu, [null, T1, '虚构单元乙', '2026-12-03', '2026-12-03', '虚构说明']))[0].v;
assert.equal(await motionOf('unit', UH), undefined); n++;                                 // 填了在正则开过的会：会外已表决，不生成议题
// 正则开会以前提交的申请（线上 11-24、11-25 的两份）：修改重新提交时可以保留原来的日期
const UL = (await one("insert into project(code,name,kind,owner_id,active,layer,parent_id,proposed,apply_note,meeting_on,minutes_on,applied_at,created_at) values('DEMO-T1-09','虚构旧申请','project',$1,true,'paper',$2,true,'虚构说明','2026-11-24','2026-11-24','2026-11-24T10:00:00+08','2026-11-24T10:00:00+08') returning id", [A, T1])).id;
await call(A, pu, [UL, T1, '虚构旧申请', '2026-11-24', '2026-11-24', '改过的虚构说明']);
assert.equal((await one('select meeting_on::text m from project where id = $1', [UL])).m, '2026-11-24'); n++;
await raises(/2026-11-20 没有在正则开过联席会议/, A, pu, [UL, T1, '虚构旧申请', '2026-11-20', '2026-11-20', '虚构说明']);   // 换成别的日期不行（会外的会没有记录）
// 不填日期：自动生成议题，免附议；课题负责人尚未同意，议题在线表决，不列入会上议程
const UN = (await call(A2, pu, [null, T1, '虚构单元丙', null, null, '虚构说明']))[0].v;
let um = await motionOf('unit', UN);
assert.ok(um && um.auto && um.status === 'seconded' && um.online === true); n++;

// ---------- 三、课题档次申请自动成为议题 ----------
await q("insert into budget_year(year,due_date,stage,plan_at) values(2027,'2026-12-31','declare',now())");
const TIER = (await one("insert into budget_tier(year,name,amount,slots) values(2027,'虚构甲档',300000,3) returning id")).id;
await q("insert into tier_pick(year,project_id,tier_id,reason,picked_by,kind) values(2027,$1,$2,'虚构理由',$3,'renew'),(2027,$4,$2,'虚构理由',$3,'renew')", [T1, TIER, TO, T2]);
const tm1 = await motionOf('tier', T1), tm2 = await motionOf('tier', T2);
assert.ok(tm1 && tm1.auto && tm1.status === 'seconded' && !tm1.online && tm2 && tm2.status === 'seconded'); n++;

// ---------- 五、录入会外评定结果：撤下自动议题 ----------
await call(D, "select decide_tier(2027,$1,$2,'虚构会外结果','2026-12-03')", [T2, TIER]);
assert.equal((await one('select status from motion where id = $1', [tm2.id])).status, 'withdrawn'); n++;
assert.equal((await one('select decided_tier_id from tier_pick where year = 2027 and project_id = $1', [T2])).decided_tier_id, TIER); n++;

// ---------- 72 小时通知：议程列出自动议题；研究单元的在线表决只通报，不列入会上表决的议程 ----------
const C1 = (await call(D, "select schedule_session('council',null,'2026-12-17','15:00',60,null,null,null,null) id"))[0].id;
await fresh();
at('2026-12-14T15:01:00+08:00'); await tick();
let rows = (await fresh()).filter((r) => /^联席会议通知：/.test(r.payload.text ?? ''));
assert.equal(rows.length, 1); n++;
assert.deepEqual(rows.map((r) => r.target), ['oc_democouncilgrp']); n++;
const cardText = JSON.stringify(rows[0].payload);
assert.ok(cardText.includes('虚构课题甲') && !cardText.includes('虚构课题乙'), cardText); n++;
// 三部分议程（0317）：研究单元的在线表决只在「二、在线表决情况」里通报，不列入「三、其他议程」
const secs = rows[0].payload.card.sections;
assert.ok(secs[1].items.join().includes('虚构单元丙') && !secs[2].items.join().includes('虚构单元丙') && secs[2].items.join().includes('虚构课题甲'), cardText); n++;
const agendaIds = async (s) => (await q('select motion_id from council_agenda($1)', [s])).map((x) => x.motion_id);
assert.deepEqual(await agendaIds(C1), [tm1.id]); n++;

// ---------- 到点自动开会，议题挂到会上 ----------
at('2026-12-17T15:00:30+08:00'); await tick();
const E1 = (await one('select event_id, status, auto_opened from meeting_session where id = $1', [C1]));
assert.ok(E1.event_id && E1.status === 'open' && E1.auto_opened); n++;
assert.equal((await one('select meeting_id from motion where id = $1', [tm1.id])).meeting_id, E1.event_id); n++;
assert.equal((await one('select meeting_id from motion where id = $1', [um.id])).meeting_id, null); n++;   // 研究单元的不挂
// ---------- 四、没表决就散会：另排一场，开会时挂到新的一场 ----------
at('2026-12-17T15:10:00+08:00');
await call(D, 'select end_meeting($1)', [E1.event_id]);
const C2 = (await call(D, "select schedule_session('council',null,'2026-12-17','15:20',30,null,null,null,null) id"))[0].id;
at('2026-12-17T15:20:30+08:00'); await tick();
const E2 = (await one('select event_id, status from meeting_session where id = $1', [C2]));
assert.ok(E2.event_id && E2.event_id !== E1.event_id && E2.status === 'open'); n++;
assert.equal((await one('select meeting_id from motion where id = $1', [tm1.id])).meeting_id, E2.event_id); n++;
assert.deepEqual(await agendaIds(C2), [tm1.id]); n++;
at('2026-12-17T15:40:00+08:00');
await call(D, 'select end_meeting($1)', [E2.event_id]);
await tick();
assert.deepEqual(await agendaIds(C2), [tm1.id]); n++;                                       // 散会后，这一场的议程记录里有这一项（小结据此计数）
// 临时开的联席会议（没有排期）也挂上议程
at('2026-12-20T10:00:00+08:00');
const E3 = (await call(D, "select open_meeting('council') v"))[0].v;
assert.equal((await one("select count(*)::int c from meeting_session where event_id = $1 and source = 'adhoc'", [E3])).c, 1); n++;   // 补建一场临时场次（0381）
assert.equal((await one('select meeting_id from motion where id = $1', [tm1.id])).meeting_id, E3); n++;
// 开着的会不被别的会抢走：再开一次进同一场
assert.equal((await call(D, "select open_meeting('council') v"))[0].v, E3); n++;

// ---------- 二（续）：课题负责人同意后在线表决，照旧 ----------
await q("update project set parent_ok_at = now(), parent_ok_by = $2 where id = $1", [UN, TO]);
um = await one('select status, online, meeting_id from motion where id = $1', [um.id]);
assert.ok(um.status === 'voting' && um.online && um.meeting_id === null); n++;

console.log(`council-auto-agenda: ${n} assertions passed`);
