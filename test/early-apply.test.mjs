// 用本期阶段稿提前申请下一期一开头的场次（0276）。今天 12-05（11-23 起一期），下一期 12-07 起，再下一期 12-21 起。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, today = '2026-12-05', now = '2026-12-05T10:00:00+08';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', today, now]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const at = (d, t) => { today = d; now = `${d}T${t}+08`; };
const userAccount = async (name) => (await q('insert into app_user(name) values($1) returning id', [name]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const O = await user('虚构组织'), A = await user('虚构负责人'), B = await user('虚构队员'), C = await user('虚构乙负责人');
await q("insert into seminar_organizer(seminar,user_id) values ('cog',$1),('hum',$1)", [O]);
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [A]))[0].id;
const mk = async (code, name, owner) => (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$2,$3,'paper',$4,true,false,'project') returning id", [code, name, owner, topic]))[0].id;
const unit = await mk('DEMO-T-1', '虚构研究单元', A), unit2 = await mk('DEMO-T-2', '虚构第二单元', C);
const sess = async (sem, held, start, cfp) => (await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at) values('seminar',$1,$2,$3,60,$4,'2026-12-04T10:00:00+08') returning id", [sem, held, start, cfp]))[0].id;
const SC = await sess('cog', '2026-12-05', '2026-12-05T20:00:00+08', '2026-12-05T18:00:00+08');   // 本期的
const SE = await sess('cog', '2026-12-07', '2026-12-07T17:00:00+08', '2026-12-07T15:00:00+08');   // 下一期一开头
const SH = await sess('hum', '2026-12-08', '2026-12-08T21:00:00+08', '2026-12-08T19:00:00+08');   // 下一期，没人申请
const SF = await sess('cog', '2026-12-21', '2026-12-21T20:00:00+08', '2026-12-21T18:00:00+08');   // 再下一期
// 上一期留下的一条未回应的质疑，乙在队里：本期办结时没人再提，即为已回应
const old = (await q("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2026-11-09',1,'https://demo.feishu.cn/docx/DemoOldDoc',$2) returning id", [unit, A]))[0].id;
const oldp = (await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'cog','closed') returning id", [old]))[0].id;
const oq = (await q("insert into query(project_id,pitch_id,period_start,axis,body,raised_by,status,recorded_by) values($1,$2,'2026-11-09','ju','虚构旧质疑',$3,'open',$4) returning id", [unit, oldp, O, O]))[0].id;
await q("insert into query_member(query_id,user_id,from_period) values($1,$2,'2026-11-09')", [oq, B]);

// ---------- 提前申请：下一期的场次收本期阶段稿；再往后一期不收 ----------
const snap = (await call(A, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoEarlyDoc1') id", [unit]))[0].id;
let info = (await call(A, "select apply_info('cog',$1) i", [SE]))[0].i;
assert.deepEqual([info.closed, info.session.period, info.snapshots.map((s) => [s.id, s.period])], [null, '12-07', [[snap, '本期阶段稿（11-23 起一期）']]]); n++;
const px = (await call(A, 'select apply_submit($1,$2) id', [SE, snap]))[0].id;
assert.equal((await q('select target_period::text t from snapshot_pitch where id=$1', [px]))[0].t, '2026-12-07'); n++;
await raises(/还早/, () => call(A, 'select apply_submit($1,$2)', [SF, snap]));
assert.match((await call(A, "select apply_info('cog',$1) i", [SF]))[0].i.closed, /还早/); n++;
// 待决定的条数、议程：只算下一期那一场，不出现在本期的场次里
const pend = (s) => q('select session_pending_pitches($1) c', [s]).then((r) => r[0].c);
assert.deepEqual([await pend(SE), await pend(SC)], [1, 0]); n++;
await call(O, "select decide_pitch($1, true, null, 'oral')", [px]);                                            // 还在本期，组织者照样能决定
const ag = (s) => q('select pitch_id from session_agenda($1)', [s]).then((r) => r.map((x) => x.pitch_id));
assert.deepEqual([await ag(SE), await ag(SC)], [[px], []]); n++;
const open = await call(A, 'select session_id, applied from api.apply_open order by cfp_until_at');
assert.deepEqual(open.map((x) => [x.session_id, x.applied]), [[SC, false], [SE, true], [SH, false]]); n++;      // 下一期的也列出来，可以提前申请
assert.equal((await call(A, 'select meet_period::text m from api.snapshot_pitch where id=$1', [px]))[0].m, '2026-12-07'); n++;

// ---------- 当场提交阶段稿并提前申请 ----------
const p2 = (await call(C, "select apply_new($1,$2,null,null,'https://demo.feishu.cn/docx/DemoEarlyDoc2',null,$3,true) id", [SE, unit2, [C]]))[0].id;
const r2 = (await q('select x.target_period::text t, s.period_start::text p from snapshot_pitch x join snapshot s on s.id = x.snapshot_id where x.id=$1', [p2]))[0];
assert.deepEqual([r2.t, r2.p], ['2026-12-07', '2026-11-23']); n++;                                                // 阶段稿在本期，报告申请算下一期那一场

// ---------- 下一期开始以后：新一期的阶段稿照常；提前申请过的不重复 ----------
at('2026-12-07', '09:00:00');
const snapN = (await call(A, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoEarlyDoc1') id", [unit]))[0].id;
assert.notEqual(snapN, snap); n++;
await raises(/另一期阶段稿提交过/, () => call(A, 'select apply_submit($1,$2)', [SE, snapN]));
await raises(/提前申请过/, () => call(A, "select pitch_snapshot($1, array['cog'])", [snapN]));
info = (await call(A, "select apply_info('cog',$1) i", [SE]))[0].i;
assert.deepEqual(info.snapshots.map((s) => [s.period, s.applied, s.early]).sort(), [['上一期阶段稿（11-23 起一期）', 'accepted', false], ['本期阶段稿（12-07 起一期）', null, true]].sort()); n++;

// ---------- 有没有报告申请都不自动取消（0779） ----------
at('2026-12-07', '15:01:00');
const tick = () => call(null, 'select session_auto_cancel_empty() n').then((r) => r[0].n);
assert.equal(await tick(), 0); n++;
at('2026-12-08', '19:01:00');
assert.equal(await tick(), 0); n++;
const st = Object.fromEntries((await q('select id, status from meeting_session where id = any($1)', [[SE, SH]])).map((r) => [r.id, r.status]));
assert.deepEqual([st[SE], st[SH]], ['scheduled', 'scheduled']); n++;

// ---------- 办结：质疑记在阶段稿那一期，此前未回应的照旧结算 ----------
at('2026-12-07', '17:30:00');
await call(O, "select add_query($1,'ti','虚构新质疑',$2,null)", [px, O]);
assert.equal((await q("select period_start::text p from query where body = '虚构新质疑'"))[0].p, '2026-11-23'); n++;
await call(O, 'select close_pitch($1)', [px]);
const oqr = (await q('select status, resolved_period::text r, resolved_pitch from query where id=$1', [oq]))[0];
assert.deepEqual([oqr.status, oqr.r, oqr.resolved_pitch], ['resolved', '2026-11-23', px]); n++;
assert.deepEqual((await q('select user_id, coins::numeric c from nominal_entry where query_id=$1', [oq])).map((r) => [r.user_id, Number(r.c)]), [[B, 16]]); n++;
console.log(`early-apply: ${n} assertions passed`);
