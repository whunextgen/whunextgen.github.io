// 日历上重复日程删了重建、改了时间的，当作改期（0295）：按 12-04 金融研讨会的经过复现。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await q("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key in ('schedule_live_from','agenda_from')");   // 上线保护时段已过
let n = 0, today = '2026-12-02', now = '2026-12-02T10:00:00+08';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', today, now]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const at = (d, t) => { today = d; now = `${d}T${t}+08`; };
const userAccount = async (name) => (await q('insert into app_user(name) values($1) returning id', [name]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const O = await user('虚构组织'), A = await user('虚构甲'), B = await user('虚构乙');
await q("insert into seminar_organizer(seminar,user_id) values ('fin',$1)", [O]);
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-R','虚构课题',$1,'big',true,false,'project') returning id", [A]))[0].id;
let k = 0;
const pitch = async (owner, per, session = null) => {
  const u = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$1,$2,'paper',$3,true,false,'project') returning id", [`DEMO-R-${++k}`, owner, topic]))[0].id;
  const s = (await q("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,$2,1,'https://demo.feishu.cn/docx/DemoReschedDoc',$3) returning id", [u, per, owner]))[0].id;
  const id = (await q('insert into snapshot_pitch(snapshot_id,seminar,session_id) values($1,$2,$3) returning id', [s, 'fin', session]))[0].id;
  await call(O, "select decide_pitch($1, true, null, 'oral')", [id]);
  return id;
};
const ts = (iso) => Math.floor(Date.parse(iso) / 1000);
const ev = (id, day, hm, extra = {}) => ({ id, summary: 'AI +金融项目会', start: ts(`${day}T${hm}:00+08:00`), end: ts(`${day}T${hm}:00+08:00`) + 3600, ...extra });
const pull = (items) => call(null, 'select * from calendar_pull_save($1::text::jsonb)', [JSON.stringify(items)]);
const tick = () => call(null, 'select meeting_schedule_tick()');
const gone = (s) => call(null, 'select calendar_event_gone($1)', [s]);
const sess = async (id) => (await q("select status, cal_event_id, cal_url, cal_gone_at, cfp_sent_at, to_char(starts_at at time zone 'Asia/Shanghai','MM-DD HH24:MI') st, to_char(cfp_until at time zone 'Asia/Shanghai','MM-DD HH24:MI') cfp from meeting_session where id = $1", [id]))[0];
const bound = async (p) => (await q('select session_id from snapshot_pitch where id = $1', [p]))[0].session_id;
let seen = 0;
const cancels = async () => { const r = await q("select id, payload->>'text' t from feishu_outbox where id > $1 order by id", [seen]); if (r.length) seen = Number(r.at(-1).id); return r.filter((x) => /^研讨会取消：.*「金融」/.test(x.t)); };

// ---------- 原来每周五 20:00，日历上读进来 ----------
await pull([ev('demo_finA_1204', '2026-12-04', '20:00', { url: 'https://vc.feishu.cn/j/111111111' }), ev('demo_finA_1211', '2026-12-11', '20:00'), ev('demo_finA_1218', '2026-12-18', '20:00')]);
const id = async (e) => (await q('select id from meeting_session where cal_event_id = $1', [e]))[0].id;
const S04 = await id('demo_finA_1204'), S11 = await id('demo_finA_1211'), S18 = await id('demo_finA_1218');
assert.equal((await sess(S04)).cfp, '12-04 18:00'); n++;
await tick();                                                                   // 12-04 那场开会前 72 小时内，征稿发出
assert.ok((await sess(S04)).cfp_sent_at); n++;
await call(O, "select edit_session($1,'2026-12-18','20:00',60,'2026-12-18','12:00',null,null)", [S18]);   // 组织者自己定的截止：开会前 8 小时
const P1 = await pitch(A, '2026-11-23');                                       // 本期接收的，挂 12-04 那场
const P2 = await pitch(B, '2026-12-07', S11);                                  // 对 12-11 那场申请的
assert.deepEqual([await bound(P1), await bound(P2)], [S04, S11]); n++;
await cancels();

// ---------- 一、同一轮：旧日程（已取消）排在新日程前面，新日程从 12-11 起 17:00 ----------
at('2026-12-04', '18:40:00');
const miss = await pull([ev('demo_finA_1204', '2026-12-04', '20:00', { status: 'cancelled' }), ev('demo_finA_1211', '2026-12-11', '20:00', { status: 'cancelled' }),
  ev('demo_finA_1218', '2026-12-18', '20:00', { status: 'cancelled' }), ev('demo_finB_1204', '2026-12-04', '20:00', { url: 'https://vc.feishu.cn/j/222222222' }),
  ev('demo_finB_1211', '2026-12-11', '17:00'), ev('demo_finB_1218', '2026-12-18', '17:00')]);
assert.deepEqual(miss, []); n++;
assert.equal((await q("select count(*)::int c from meeting_session where seminar = 'fin'"))[0].c, 3); n++;    // 不新建
let s04 = await sess(S04), s11 = await sess(S11), s18 = await sess(S18);
assert.deepEqual([s04.status, s11.status, s18.status], ['scheduled', 'scheduled', 'scheduled']); n++;
assert.deepEqual([s04.cal_event_id, s11.cal_event_id, s18.cal_event_id], ['demo_finB_1204', 'demo_finB_1211', 'demo_finB_1218']); n++;
assert.deepEqual([s04.st, s04.cfp, s04.cal_url], ['12-04 20:00', '12-04 18:00', 'https://vc.feishu.cn/j/222222222']); n++;   // 会议链接换成新日程的；截止不动
assert.ok(s04.cfp_sent_at); n++;                                                // 征稿状态保留
assert.deepEqual([s11.st, s11.cfp], ['12-11 17:00', '12-11 15:00']); n++;       // 默认截止：按新时间开会前 2 小时
assert.deepEqual([s18.st, s18.cfp], ['12-18 17:00', '12-18 09:00']); n++;       // 组织者定的截止：按原来的提前量（8 小时）
assert.deepEqual([await bound(P1), await bound(P2)], [S04, S11]); n++;          // 报告还在原排期上
await tick();
assert.equal((await sess(S04)).status, 'scheduled'); n++;                      // 已截止，有报告，不自动取消
assert.equal((await cancels()).length, 0); n++;

// ---------- 二、隔一轮：旧日程删了这一轮没读到，新日程下一轮才出现 ----------
at('2026-12-04', '18:50:00');
const miss2 = await pull([ev('demo_finB_1204', '2026-12-04', '20:00', { url: 'https://vc.feishu.cn/j/222222222' })]);
assert.deepEqual(miss2.map((x) => x.cal_event_id).sort(), ['demo_finB_1211', 'demo_finB_1218']); n++;
for (const m of miss2) await gone(m.session_id);                                // 定时任务逐个查，确实已删
s11 = await sess(S11);
assert.equal(s11.status, 'cancelled'); assert.ok(s11.cal_gone_at); n++;
assert.equal(await bound(P2), S11); n++;                                        // 暂缓期间报告不改挂
at('2026-12-04', '18:55:00'); await tick();
assert.equal((await cancels()).length, 0); n++;                                 // 暂缓期间不发取消通知
at('2026-12-04', '19:00:00');
await pull([ev('demo_finB_1204', '2026-12-04', '20:00', { url: 'https://vc.feishu.cn/j/222222222' }), ev('demo_finC_1211', '2026-12-11', '16:00', { url: 'https://vc.feishu.cn/j/333333333' }), ev('demo_finC_1218', '2026-12-18', '17:00')]);
s11 = await sess(S11); s18 = await sess(S18);
assert.deepEqual([s11.status, s11.cal_event_id, s11.st, s11.cfp, s11.cal_url, s11.cal_gone_at], ['scheduled', 'demo_finC_1211', '12-11 16:00', '12-11 14:00', 'https://vc.feishu.cn/j/333333333', null]); n++;
assert.deepEqual([s18.status, s18.st, s18.cfp], ['scheduled', '12-18 17:00', '12-18 09:00']); n++;
assert.equal(await bound(P2), S11); n++;
assert.equal((await q("select count(*)::int c from meeting_session where seminar = 'fin'"))[0].c, 3); n++;
at('2026-12-04', '19:40:00'); await tick();
assert.equal((await cancels()).length, 0); n++;

// ---------- 三、确实删了：30 分钟内日历上同一天没有新日程，才取消、发通知，报告改挂 ----------
at('2026-12-09', '10:00:00'); await tick();                                    // 12-11 那场开会前 72 小时内，征稿发出
assert.ok((await sess(S11)).cfp_sent_at); n++;
await gone(S11);
at('2026-12-09', '10:20:00'); await tick();
assert.equal((await cancels()).length, 0); n++;
at('2026-12-09', '10:31:00'); await tick();
assert.equal((await cancels()).length, 1); n++;
assert.equal((await sess(S11)).cal_gone_at, null); n++;
assert.notEqual(await bound(P2), S11); n++;                                     // 改挂这一期的下一场
await pull([ev('demo_finD_1211', '2026-12-11', '16:00')]);                      // 已通知取消的不再恢复，另建一场
assert.equal((await sess(S11)).status, 'cancelled'); n++;
assert.equal((await q("select count(*)::int c from meeting_session where seminar = 'fin' and held_on = '2026-12-11'"))[0].c, 2); n++;
at('2026-12-09', '11:00:00'); await tick();
assert.equal((await cancels()).length, 0); n++;                                 // 不重复通知

// ---------- 四、新建的排期：报告截止开会前 2 小时，已过的不挪到同步时刻之后 ----------
await pull([{ id: 'demo_med_new', summary: 'AI+医疗多模态', start: ts('2026-12-09T12:00:00+08:00'), end: ts('2026-12-09T13:00:00+08:00') }]);
assert.equal((await q("select to_char(cfp_until at time zone 'Asia/Shanghai','MM-DD HH24:MI') c from meeting_session where cal_event_id = 'demo_med_new'"))[0].c, '12-09 10:00'); n++;

console.log(`calendar-reschedule: ${n} passed`);
