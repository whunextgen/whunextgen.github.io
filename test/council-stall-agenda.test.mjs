// 所有停滞的研究单元每一场会都进议程（0601，议题 #289「所有停滞项目要自动进入当期联席会议的讨论议程」）。只用虚构人员、虚构课题和虚构群编号。核对：
// 一、这一期的 stall_notice 已经记过、但没有过问议题的停滞研究单元，发 72 小时通知前补一份，列进议程；
//     主持人记下过问结果（议题办结）后，研究单元仍停滞的，下一场会照常再列一份，不再按 27 天卡；
// 二、临时开的联席会议（没有排期）开会挂议程前同样补一份，并挂到这场会上；
// 三、有过问议题在办的不重复生成；过问不表决、不列入在线表决；
// 四、恢复登记双周表的，在办过问议题撤下，此后不再补；
// 五、应予终止的生成终止议题，已在办的终止议题不重复生成。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
await db.exec("update path_param set value = to_jsonb('2026-11-23'::date) where key = 'daily_from'");
// 本文件核对原口径（只看阶段稿 / 连续两期未登记双周表）；0621 的三项推进见 test/unit-progress.test.mjs，这里把起算日挪到很晚
await db.exec("update path_param set value = to_jsonb('2099-01-04'::date) where key = 'progress_dual_from'");

const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const tick = () => call(null, 'select meeting_schedule_tick() k');
const sync = async () => {   // 定时任务和开会时内部调用，测试里直接调用
  await q("select set_config('app.uid','',false), set_config('app.today',$1,false), set_config('app.now',$2,false)", [TODAY, NOW]);
  return (await q('select stall_motions_sync() k'))[0].k;
};
let seen = 0;
const fresh = async () => { const r = await q('select id, target, user_id, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };

let seq = 0;
const user = async (name, role = 'member', rank = 'intern') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const D = await user('虚构主任', 'director'), TO = await user('虚构课题负责人', 'member', 'pi');
const V1 = await user('虚构研究员甲', 'member', 'researcher'), V2 = await user('虚构研究员乙', 'member', 'researcher');
const T1 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T1','虚构课题甲',$1,'big',true,false,'project') returning id", [TO])).id;
const unit = async (code, name, owner) =>
  (await one("insert into project(code,name,owner_id,layer,active,proposed,kind,parent_id,created_at) values($1,$2,$3,'paper',true,false,'project',$4,'2026-11-01') returning id", [code, name, owner, T1])).id;
const UA = await unit('DEMO-T1-01', '虚构停滞单元甲', V1);   // 一期都没登：12-21 一期起停滞，01-18 一期起应予终止
const UB = await unit('DEMO-T1-02', '虚构停滞单元乙', V2);   // 一期都没登；这一期的停滞已经记过，但没有生成过问议题
const UC = await unit('DEMO-T1-03', '虚构后停滞单元', V1);   // 11-23、12-07 登了，12-21、01-04 没登：01-18 一期起停滞
const report = (u, period, by) => q(`insert into biweekly_report (project_id, period_start, stage, question, done, changed_judgment, division, next_plan, submitted_by)
  values ($1, $2, 'idea', '虚构问题', '虚构进展', '虚构判断', '虚构分工', '虚构计划', $3)`, [u, period, by]);
const motionsOf = (u, kind = 'unit_stall') => q('select id, seq, mtype, status, online, meeting_id from motion where ref_kind = $1 and ref_id = $2 order by seq', [kind, u]);
const agendaIds = async (s) => (await q('select motion_id from council_agenda($1)', [s])).map((x) => x.motion_id);

await report(UC, '2026-11-23', V1);
await report(UC, '2026-12-07', V1);

await call(null, 'select feishu_chat_save($1::text::jsonb)', [JSON.stringify([{ chat_id: 'oc_democouncilgrp', name: '虚构联席会议群' }])]);

// ---------- 一、这一期的停滞已记过、没有过问议题的，补一份 ----------
at('2026-12-21T10:00:00+08:00');
await call(D, 'select set_council_chat($1)', ['oc_democouncilgrp']);
await q("insert into stall_notice (project_id, period_start, status) values ($1, '2026-12-21', 'stalled')", [UB]);   // 定时任务记过这一期，但当时没有生成议题
await call(null, 'select unit_stall_tick() k');
let ua = await motionsOf(UA), ub = await motionsOf(UB);
assert.equal(ua.length, 1); n++;
assert.ok(ua[0].mtype === 'inquiry' && ua[0].status === 'seconded' && ua[0].online === false, '刚转为停滞的研究单元生成过问议题'); n++;
assert.equal(ub.length, 0); n++;                                                                                    // 这一期记过就不再生成（原样）
const C0 = (await call(D, "select schedule_session('council',null,'2026-12-28','15:00',60,null,null,null,null) id"))[0].id;
assert.deepEqual(await agendaIds(C0), [ua[0].id]); n++;                                                             // 只列了生成过议题的一个

assert.equal(await sync(), 2); n++;                                                                                 // 甲、乙都在停滞，各补（甲已有在办的不再生成）
ua = await motionsOf(UA); ub = await motionsOf(UB);
assert.equal(ua.length, 1); n++;
assert.equal(ub.length, 1); n++;
assert.ok(ub[0].mtype === 'inquiry' && ub[0].status === 'seconded' && ub[0].online === false); n++;
assert.equal(await sync(), 2); n++;
assert.equal((await motionsOf(UB)).length, 1); n++;                                                                 // 在办的不重复生成
assert.equal((await one('select unit_stall($1) s', [UC])).s, 'active'); n++;
assert.equal((await motionsOf(UC)).length, 0); n++;                                                                 // 没停滞的不生成
assert.deepEqual((await agendaIds(C0)).sort(), [ua[0].id, ub[0].id].sort()); n++;                                   // 两个都在议程里

// ---------- 二、临时开的联席会议（没有排期）也补一份并挂到这场会上 ----------
at('2026-12-21T11:00:00+08:00');
const E1 = (await call(D, "select open_meeting('council') v"))[0].v;
assert.deepEqual((await agendaIds((await one('select id from meeting_session where event_id = $1', [E1])).id)).sort(), [ua[0].id, ub[0].id].sort()); n++;
assert.ok((await motionsOf(UA))[0].meeting_id === E1 && (await motionsOf(UB))[0].meeting_id === E1, '挂到这场会上'); n++;
const live = (await one('select council_live_state((select id from meeting_session where event_id = $1)) s', [E1])).s;
assert.ok(live.items.length === 2 && live.items.every((x) => x.fmt === '过问，不表决'), JSON.stringify(live.items)); n++;
// 主持人记下过问结果：议题办结
await call(D, "select close_inquiry($1, '虚构结果：负责人说明进度延迟，下期恢复')", [ua[0].id]);
await call(D, "select close_inquiry($1, '虚构结果：负责人说明进度延迟，下期恢复')", [ub[0].id]);
assert.ok((await motionsOf(UA))[0].status === 'effective' && (await motionsOf(UB))[0].status === 'effective'); n++;
at('2026-12-21T11:40:00+08:00');
await call(D, 'select end_meeting($1)', [E1]);

// ---------- 三、下一场会的议程照常列出仍在停滞的研究单元（不再按 27 天卡） ----------
at('2026-12-22T10:00:00+08:00');
assert.deepEqual(await agendaIds(C0), []); n++;                                                                      // 办结后、下一期之前的议程里没有它
await fresh();
at('2026-12-25T15:01:00+08:00'); await tick();                                                                      // 发 72 小时通知
ua = await motionsOf(UA); ub = await motionsOf(UB);
assert.ok(ua.length === 2 && ub.length === 2, '下一场会前各再生成一份过问议题'); n++;
assert.ok(ua[1].status === 'seconded' && ub[1].status === 'seconded'); n++;
assert.deepEqual((await agendaIds(C0)).sort(), [ua[1].id, ub[1].id].sort()); n++;
const rows = await fresh();
const cfp = rows.find((r) => /^联席会议通知：/.test(r.payload.text ?? ''));
assert.ok(cfp, '发出了联席会议通知'); n++;
assert.ok(cfp.payload.text.includes('过问，不表决') && cfp.payload.text.includes('虚构停滞单元甲') && cfp.payload.text.includes('虚构停滞单元乙'), cfp.payload.text); n++;
assert.ok((await sync()) >= 1); n++;
assert.equal((await motionsOf(UA)).length, 2); n++;                                                                 // 在办的不重复

// ---------- 到点开会挂到会上 ----------
at('2026-12-28T15:00:30+08:00'); await tick();
const E2 = (await one('select event_id from meeting_session where id = $1', [C0])).event_id;
assert.ok(E2 && (await motionsOf(UA))[1].meeting_id === E2 && (await motionsOf(UB))[1].meeting_id === E2); n++;
await call(D, "select close_inquiry($1, '虚构结果：再给一期')", [(await motionsOf(UA))[1].id]);
await call(D, "select close_inquiry($1, '虚构结果：再给一期')", [(await motionsOf(UB))[1].id]);
at('2026-12-28T15:40:00+08:00');
await call(D, 'select end_meeting($1)', [E2]);

// ---------- 四、恢复登记：在办议题撤下；这一期过完不再补 ----------
at('2026-12-29T10:00:00+08:00');
await sync();                                                                                                       // 仍停滞：再补一份（此时没有在办的）
assert.equal((await motionsOf(UB)).length, 3); n++;
await report(UB, '2026-12-21', V2);                                                                                 // 这一期登上了
assert.equal((await motionsOf(UB))[2].status, 'withdrawn'); n++;                                                    // 在办的过问议题撤下
assert.equal((await one('select unit_stall($1) s', [UB])).s, 'stalled'); n++;                                       // 已结束的 12-07、11-23 两期仍算停滞，到下一期才恢复

// ---------- 五、下一期仍停滞的议程里有它；恢复的没有 ----------
at('2027-01-04T10:00:00+08:00');
const C2 = (await call(D, "select schedule_session('council',null,'2027-01-07','15:00',60,null,null,null,null) id"))[0].id;
await fresh();
at('2027-01-04T15:01:00+08:00'); await tick();
assert.equal((await one('select unit_stall($1) s', [UB])).s, 'active'); n++;                                         // 登了这一期，恢复到进行中
assert.equal((await motionsOf(UB)).length, 3); n++;                                                                 // 不再补
ua = await motionsOf(UA);
assert.equal(ua.length, 3); n++;                                                                                    // 上一份还在办，不重复生成
assert.deepEqual(await agendaIds(C2), [ua[2].id]); n++;                                                             // 恢复的不在议程里

at('2027-01-18T10:00:00+08:00');    // 01-18 一期：甲满四期应予终止；丙连续两期没登转为停滞
await call(null, 'select unit_stall_tick() k');
assert.equal((await motionsOf(UA)).filter((m) => m.status === 'seconded').length, 1); n++;
const term = await motionsOf(UA, 'project_end');
assert.ok(term.length === 1 && term[0].status === 'seconded', '停滞满两期，自动生成终止议题'); n++;
const uc = await motionsOf(UC);
assert.ok(uc.length === 1 && uc[0].mtype === 'inquiry' && uc[0].status === 'seconded'); n++;
await sync(); await sync();
assert.equal((await motionsOf(UA, 'project_end')).length, 1); n++;                                                   // 已在办的终止议题不重复生成
assert.equal((await motionsOf(UC)).length, 1); n++;
const C3 = (await call(D, "select schedule_session('council',null,'2027-01-21','15:00',60,null,null,null,null) id"))[0].id;
const ids3 = await agendaIds(C3);
assert.ok(ids3.includes(term[0].id) && ids3.includes(uc[0].id), '终止议题和过问都在下一场会的议程里'); n++;
const txt = (await one('select session_agenda_text($1) t', [C3])).t;
assert.ok(txt.includes('终止研究单元「虚构停滞单元甲」') && txt.includes('过问：研究单元「虚构后停滞单元」停滞'), txt); n++;

console.log(`council-stall-agenda: ${n} assertions passed`);
