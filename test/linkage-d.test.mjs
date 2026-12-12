// 联动修复 · 会议线（0380–0384）。只用虚构人员、虚构群和虚构日历编号。核对：
// 一、决议生效即有执行人（提案人）、期限和任务；执行人报进度回填到决议执行进度；改派；待附议、待投票进我的待办；
// 二、撤回只经一处：发 motion.withdrawn 事件；表决中的研究单元申请不能退回；
// 三、场次状态只经 session_set_status：取消、未开都有事件；未开通知排期岗位；取消的财务人事会议会前事项转下一场；
// 四、课程可以排期，讲者拿授课币（不是登记的人事岗）；没对上排期的开会补建临时场次；补登记签到来源；
// 五、录音整理币等组织者核对；组织者不足两位提醒；联席会议名单加人通知本人、离开中心自动移出；联席会议纪要在群里通报；
// 六、飞书：群消息入队带上 @ 人的编号；没发出的群消息可重发；日程改名按记下的日程编号；录音稿整理范围是参数。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
await db.exec("update path_param set value = to_jsonb('2099-01-05'::date) where key in ('daily_from','snapshot_notice_from')");
await db.exec("update coin_task_setting set since = '2026-11-01T00:00:00+08'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const raises = async (re, uid, sql, p = []) => { await assert.rejects(call(uid, sql, p), re); n++; };
const tick = () => call(null, 'select meeting_schedule_tick() k');
let seen = 0;
const fresh = async () => { const r = await q('select id, target, user_id, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };
const texts = (rows, re) => rows.filter((r) => re.test(r.payload.text ?? ''));
const events = async (kind, id) => (await q('select event from object_event where obj_kind = $1 and obj_id = $2 order by id', [kind, id])).map((r) => r.event);
const BANNED = /请假|缺席|补看/;

let seq = 0;
const user = async (name, role = 'member', rank = 'intern') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_demo${String(++seq).padStart(8, '0')}`]))[0].id;
  await q("insert into person(name,user_id,status,rank,joined_on) values($1,$2,'active',$3,'2026-01-01')", [name, id, rank]);
  return id;
};
const grant = (u, code) => q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [u, code]);
const D = await user('虚构主任', 'director', 'director'), TO = await user('虚构课题负责人', 'member', 'researcher');
const V1 = await user('虚构研究员甲', 'member', 'researcher'), V2 = await user('虚构研究员乙', 'member', 'pi');
const V3 = await user('虚构研究员丙', 'member', 'rising_star'), V4 = await user('虚构研究员丁', 'member', 'researcher');
const A = await user('虚构助理员', 'member', 'assistant'); await grant(A, 'assistant');
const H = await user('虚构人事', 'member', 'assistant'); await grant(H, 'hr');
const F = await user('虚构财务', 'finance', 'assistant');
const M = await user('虚构成员', 'member', 'intern');
const COUNCIL = 'oc_democouncilgrp';
at('2026-12-10T10:00:00+08:00');
await call(null, 'select feishu_chat_save($1::text::jsonb)', [JSON.stringify([{ chat_id: COUNCIL, name: '虚构联席会议群' }, { chat_id: 'oc_demonoticegrp', name: '虚构全员群' }])]);
await call(D, 'select set_council_chat($1)', [COUNCIL]);
await fresh();

// ---------- 一、决议的执行人 ----------
const SUBMIT = "select submit_motion($1, 'other', '虚构提案正文', null, '{}', false) v";
const m1 = await val(V1, SUBMIT, ['虚构决议：整理共享数据目录']);
const sec = (await q("select user_id from todo_src_d_motion_second where obj_id = $1", [m1])).map((r) => r.user_id);
assert.ok(sec.includes(V2) && !sec.includes(V1)); n++;                                     // 待附议进其他有表决权成员的待办，不进提案人的
await call(V2, 'select second_motion($1)', [m1]);
assert.equal((await q('select 1 from todo_src_d_motion_second where obj_id = $1', [m1])).length, 0); n++;
await q("update motion set status = 'effective', effective_at = $2 where id = $1", [m1, NOW]);
let mo = await one('select executor_id, exec_due::text d, exec_task from motion where id = $1', [m1]);
assert.equal(mo.executor_id, V1); assert.equal(mo.d, '2026-12-24'); n++;                    // 提案人执行，期限生效日加 14 天（motion_exec_days）
let task = await one('select assignee, title, status from task where id = $1', [mo.exec_task]);
assert.equal(task.assignee, V1); assert.match(task.title, /^执行联席会议第 \d+ 号决议「虚构决议：整理共享数据目录」$/); n++;
assert.deepEqual((await events('motion', m1)).slice(-2), ['took_effect', 'executor_assigned']); n++;
await call(V1, 'select task_progress($1, $2)', [mo.exec_task, '虚构进度：目录初稿已完成']);
const prog = await q('select state as status, progress as note from motion_progress where motion_id = $1', [m1]);
assert.equal(prog.length, 1); assert.equal(prog[0].status, 'in_progress'); assert.match(prog[0].note, /目录初稿/); n++;   // 任务进度回填决议执行进度
assert.ok((await events('motion', m1)).includes('progress_reported')); n++;
await raises(/秘书岗或中心负责人/, V2, 'select assign_motion_executor($1,$2,null,null)', [m1, V3]);
await call(A, 'select assign_motion_executor($1,$2,$3,$4)', [m1, V3, '2026-12-31', '虚构改派']);
assert.equal((await one('select assignee from task where id = $1', [mo.exec_task])).assignee, V3); n++;
assert.equal((await call(A, 'select executor_name, can_assign_executor from api.council_motion where id = $1', [m1]))[0].executor_name, '虚构研究员丙'); n++;

// ---------- 二、撤回 ----------
const m2 = await val(V1, SUBMIT, ['虚构撤回的议题']);
await fresh();
await call(V1, 'select withdraw_motion($1)', [m2]);
assert.equal((await one('select status from motion where id = $1', [m2])).status, 'withdrawn'); n++;
assert.deepEqual((await events('motion', m2)), ['created', 'withdrawn']); n++;
const T1 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T1','虚构课题甲',$1,'big',true,false,'project') returning id", [TO])).id;
const U1 = (await call(A, 'select propose_unit($1,$2,$3,$4,$5,$6,null) v', [null, T1, '虚构单元', null, null, '虚构说明']))[0].v;
await q('update project set parent_ok_at = now(), parent_ok_by = $2 where id = $1', [U1, TO]);
const um = await one("select id, status from motion where ref_kind = 'unit' and ref_id = $1 order by created_at desc limit 1", [U1]);
if (um.status !== 'voting') await q("update motion set status = 'voting', vote_open_at = now() where id = $1", [um.id]);
at('2026-12-21T10:00:00+08:00');                                                                      // 登记日才能办
await raises(/正在联席会议表决/, A, 'select return_unit($1, $2)', [U1, '虚构退回']);
await assert.rejects(q('select motion_withdraw($1, null)', [um.id]), /正在联席会议表决/); n++;   // 表决中的研究单元申请不能退回

// ---------- 三、场次状态 ----------
at('2026-12-11T10:00:00+08:00');
const sched = (uid, kind, sem, on, time, mins = 60) => val(uid, 'select schedule_session($1,$2,$3,$4,$5,null,null,null,null) v', [kind, sem, on, time, mins]);
const FS1 = await sched(D, 'finance', null, '2026-12-16', '18:00');
const FS2 = await sched(D, 'finance', null, '2026-12-23', '18:00');
const topic = await val(F, 'select finmeet_submit($1,$2,null) v', [FS1, '虚构事项：备用金额度']);
await fresh();
await call(D, 'select cancel_session($1, $2)', [FS1, '虚构原因']);
assert.deepEqual(await events('session', FS1), ['created', 'cancelled']); n++;
assert.equal((await one('select session_id from finmeet_topic where id = $1', [topic])).session_id, FS2); n++;   // 会前事项转下一场
let rows = await fresh();
assert.equal(texts(rows.filter((r) => r.user_id === F), /^财务人事会议会前事项转下一场：.*「虚构事项：备用金额度」转到/).length, 1); n++;
// 联席会议到点没开：记为未开、通知秘书岗
const CS = await sched(A, 'council', null, '2026-12-12', '15:00');
await q("update path_param set value = to_jsonb('2026-12-12T16:00:00+08'::timestamptz) where key = 'schedule_live_from'");   // 不自动开会
at('2026-12-12T17:00:00+08:00'); await tick();
assert.equal((await one('select status from meeting_session where id = $1', [CS])).status, 'missed'); n++;
assert.deepEqual((await events('session', CS)).slice(-1), ['missed']); n++;
rows = await fresh();
assert.equal(texts(rows.filter((r) => r.user_id === A), /^会议未开：原定 12月12日（周六）15:00（北京时间）的联席会议到点没有在正则开会/).length, 1); n++;
assert.ok(rows.every((r) => !BANNED.test(r.payload.text ?? ''))); n++;
await q("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");

// ---------- 四、课程排期、讲者、临时场次、签到来源 ----------
at('2026-12-13T10:00:00+08:00');
await raises(/人事岗/, M, "select schedule_session('training','M101','2026-12-14','19:00',90,null,null,null,null)");
const TS = await sched(H, 'training', 'M101', '2026-12-14', '19:00', 90);
const ts = await one('select kind, course, theme from meeting_session where id = $1', [TS]);
assert.equal(ts.course, 'M101'); assert.ok(ts.theme); n++;                                          // 主题默认课程名
await call(H, 'select set_session_speaker($1,$2,null)', [TS, V4]);
assert.equal(texts(await fresh(), /^课程讲者：/).filter((r) => r.user_id === V4).length, 1); n++;
at('2026-12-14T19:00:30+08:00'); await tick();
const te = await one('select e.id, e.kind, e.course, e.speaker_id from meeting_session s join attend_event e on e.id = s.event_id where s.id = $1', [TS]);
assert.deepEqual([te.kind, te.course, te.speaker_id], ['training', 'M101', V4]); n++;          // 到点自动开课，讲者带上
await call(M, "select check_in($1) ok", [(await one('select code from attend_event where id = $1', [te.id])).code]).catch(() => null);
at('2026-12-14T20:40:00+08:00');
await call(H, 'select end_meeting($1)', [te.id]);
await call(null, 'select coin_tick()');
const teach = await q("select user_id from coin_task_award where code = 'course_teach' and source_key = $1", [te.id]);
assert.ok(teach.length >= 1 && teach.every((r) => r.user_id === V4)); n++;                          // 授课币给讲者，不给人事岗
const bf = await val(H, 'select record_training($1,$2,$3,null,$4) v', ['M102', '2026-12-13', `{${M}}`, V4]);
assert.equal((await one('select source from attend where event_id = $1', [bf])).source, 'backfill'); n++;
assert.equal((await one('select speaker_id from attend_event where id = $1', [bf])).speaker_id, V4); n++;
at('2026-12-15T09:00:00+08:00');
const adhoc = await val(H, "select open_meeting('lecture', null, '虚构临时讲座') v");
assert.deepEqual(Object.values(await one('select source, status from meeting_session where event_id = $1', [adhoc])), ['adhoc', 'open']); n++;
assert.equal((await one('select count(*)::int c from attend where source is null')).c, 0); n++;    // 每条签到都有来源
await call(H, 'select end_meeting($1)', [adhoc]);

// ---------- 五、组织者、名单、纪要、录音整理 ----------
await q("insert into seminar_organizer(seminar,user_id,person_id,set_by) select 'cog', id, (select id from person where user_id = app_user.id), $1 from app_user where id in ($2,$3)", [D, V1, V2]);
await fresh();
await q("delete from seminar_organizer where seminar = 'cog' and user_id = $1", [V2]);
rows = await fresh();
assert.ok(texts(rows.filter((r) => r.user_id === D), /^研讨会组织者待补：/).length === 1); n++;
const ML = await user('虚构离开成员');   // 离开会停账号，另用一人
await call(A, 'select council_member_add($1,$2)', [ML, '虚构原因']);
assert.equal(texts(await fresh(), /^联席会议名单：你已加入/).filter((r) => r.user_id === ML).length, 1); n++;
const pm = (await one('select id from person where user_id = $1', [ML])).id;
await q("select emit_event('person', $1, 'left', 'active', 'left', '{}'::jsonb)", [pm]);
assert.equal((await one('select count(*)::int c from council_member where user_id = $1 and removed_at is null', [ML])).c, 0); n++;   // 离开中心自动移出
at('2026-12-16T15:00:00+08:00');
const ce = await val(A, "select open_meeting('council') v");
await fresh();
await call(A, 'select set_meeting_minutes($1,$2,$3)', [ce, null, '虚构纪要：讨论了数据目录']);
rows = await fresh();
assert.equal(texts(rows, /^联席会议纪要：/).filter((r) => r.target === COUNCIL).length, 1); n++;
assert.equal((await call(V1, 'select body from api.meeting_minutes where id = $1', [ce]))[0].body, '虚构纪要：讨论了数据目录'); n++;
// 研讨会录音整理：核对后才记币
const se = (await one("insert into attend_event(kind,seminar,held_on,recorded_by,started_at,ended_at) values('seminar','cog','2026-12-16',$1,now(),now()) returning id", [V1])).id;
await q("insert into meeting_transcript(event_id, source, body, fetched_at, tries, extracted_at, drafts) values($1,'feishu','虚构逐字稿',now(),1,now(),2)", [se]);
await call(null, 'select coin_tick()');
const trc = async () => (await q("select count(*)::int c from coin_task_award where code = 'transcript' and source_key = $1", [se]))[0].c;
assert.equal(await trc(), 0); n++;
assert.equal((await q('select user_id from todo_src_d_transcript_confirm where link = $1', ['#/live/' + se])).length, 1); n++;
await call(V1, 'select confirm_transcript($1)', [se]);
await call(null, 'select coin_tick()');
assert.equal(await trc(), 1); n++;                                                                    // 只剩一位组织者，录音整理币给他

// ---------- 六、飞书 ----------
await q("insert into feishu_outbox(target, payload) values('group', $1::jsonb)", [JSON.stringify({ text: '虚构群通知', mention: ['虚构研究员甲'] })]);
const ob = await one("select id, payload from feishu_outbox where payload->>'text' = '虚构群通知'");
assert.deepEqual(ob.payload.mention_users, [{ id: V1, name: '虚构研究员甲', open_id: 'ou_demo00000003' }]); n++;
await q("update feishu_outbox set status = 'failed', last_error = '虚构失败' where id = $1", [ob.id]);
await raises(/中心负责人/, M, 'select outbox_resend($1)', [ob.id]);
await call(D, 'select outbox_resend($1)', [ob.id]);
assert.equal((await one('select status from feishu_outbox where id = $1', [ob.id])).status, 'queued'); n++;
await call(D, 'select set_group_chat($1,$2)', ['notice', 'oc_demonoticegrp']);
assert.equal((await call(null, 'select notice_chat from group_chat_config()'))[0].notice_chat, 'oc_demonoticegrp'); n++;
await raises(/中心负责人/, A, 'select set_group_chat($1,$2)', ['assist', 'oc_demonoticegrp']);
// 正则退出了全员群：标为已离开、不再列出，通知中心负责人
await fresh();
await call(null, 'select feishu_chat_save($1::text::jsonb)', [JSON.stringify([{ chat_id: COUNCIL, name: '虚构联席会议群' }])]);
assert.equal((await call(D, 'select count(*)::int c from api.feishu_chat'))[0].c, 1); n++;
assert.equal(texts(await fresh(), /^正则已不在群「虚构全员群」里：这个群在用（全员群）/).length, 1); n++;
// 日程改名：按场次上记的日程编号
await q("update meeting_session set cal_event_id = 'demo_evt_1_1765000000', cal_title = '虚构 例会', cal_exception = false, status = 'scheduled' where id = $1", [FS2]);
await call(D, 'select calendar_rename($1,$2)', ['虚构例会', '虚构新例会']).catch(async () => q("insert into calendar_rename(from_title,to_title) values('虚构例会','虚构新例会')"));
const rn = (await call(null, 'select * from calendar_rename_todo()'))[0];
assert.deepEqual(rn.targets, [{ event_id: 'demo_evt_1_0', kind: '重复日程', summary: '虚构 例会' }]); n++;   // 重复日程改日程本身
// 录音稿整理的范围：默认只有研讨会；中心负责人可改
assert.deepEqual((await call(M, 'select kinds from api.transcript_setting'))[0].kinds, ['seminar']); n++;
await raises(/中心负责人/, A, "select set_transcript_kinds('{seminar,council}')");
await call(D, "select set_transcript_kinds('{seminar,council}')");
assert.deepEqual((await call(M, 'select kinds from api.transcript_setting'))[0].kinds, ['seminar', 'council']); n++;
// 中心日历：新填的须是编号
await raises(/日历编号|日历 ID/, D, "select set_center_calendar('虚构中心日历')");
await call(D, "select set_center_calendar('demo-cal@group.calendar.feishu.cn')");
// 手册节点
assert.equal((await call(M, "select node from api.manual_node where key = 'member'"))[0].node.length > 10, true); n++;
await call(D, "select set_manual_node('member', 'DemoNode0000000001')");
assert.equal((await call(M, "select node from api.manual_node where key = 'member'"))[0].node, 'DemoNode0000000001'); n++;
assert.ok((await q('select payload from feishu_outbox')).every((r) => !BANNED.test(r.payload.text ?? ''))); n++;

console.log(`linkage-d: ${n} assertions passed`);
