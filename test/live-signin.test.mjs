// 签到（#203，0271）：开会私信开会的人（每场一次、只给开会的人和组织者、通知里没有签到码）；开着会议现场页满 10 分钟自动签到。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
let now = '2026-12-01T19:00:00+08';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-01',false), set_config('app.now',$2,false)", [uid || '', now]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
let seq = 0;
const userAccount = async (name, role = 'member') => (await q('insert into app_user(name,role,feishu_union_id) values($1,$2,$3) returning id', [name, role, `on_demounion${String(++seq).padStart(4, '0')}`]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const D = await user('虚构主任', 'director'), O1 = await user('虚构组织甲'), O2 = await user('虚构组织乙'), M = await user('虚构成员'), P = await user('虚构听众');
await q("insert into seminar_organizer(seminar,user_id) values ('cog',$1),('cog',$2)", [O1, O2]);
const dms = (ev) => q("select user_id, payload from feishu_outbox where payload->>'url' = $1 and payload->>'text' like '%已开会，请在飞书会议里共享%' order by id", ['#/live/' + ev]);

// ---------- 开会私信 ----------
const ev = (await call(O1, "select open_meeting('seminar','cog',null) id"))[0].id;
const code = (await q('select code from attend_event where id=$1', [ev]))[0].code;
let d = await dms(ev);
assert.deepEqual(d.map((x) => x.user_id).sort(), [O1, O2].sort()); n++;                                   // 开会的人和该研讨会的组织者，各一条
assert.ok(d.every((x) => x.payload.text.includes('请在飞书会议里共享正则的会议现场页，第一页就是签到码') && x.payload.btn === '打开会议现场')); n++;
await q("update attend_event set title = title where id = $1", [ev]);
assert.equal((await dms(ev)).length, 2); n++;                                                                 // 每场一次
const lec = (await call(D, "select open_meeting('lecture',null,'虚构讲座') id"))[0].id;
assert.deepEqual((await dms(lec)).map((x) => x.user_id), [D]); n++;                                            // 讲座：只给开会的人
const other = (await call(M, "select open_meeting('other',null,'虚构自建会') id"))[0].id;
assert.equal((await dms(other)).length, 0); n++;                                                               // 自建会议不发
const filed = (await call(D, "select record_attendance('lecture',null,'2026-11-29','补登的讲座',$1,null,'{}') id", [[M]]))[0].id;
assert.equal((await dms(filed)).length, 0); n++;                                                               // 补登出勤不是开会，不发
// 任何通知里都没有签到码
assert.equal((await q("select count(*)::int c from feishu_outbox where regexp_replace(payload::text, '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', '', 'g') like '%' || $1 || '%'", [code]))[0].c, 0); n++;

// ---------- 开着会议现场页自动签到 ----------
const hb = (uid, visible = true) => call(uid, 'select live_heartbeat($1,$2) r', [ev, visible]).then((r) => r[0].r);
const att = (uid) => q('select status, source from attend where event_id=$1 and user_id=$2', [ev, uid]).then((r) => r[0] ?? null);
const at = (hms) => { now = `2026-12-01T${hms}+08`; };
at('19:00:00'); let r = await hb(M);
assert.deepEqual([r.open, r.seconds, r.need, r.signed], [true, 0, 600, false]); n++;                           // 第一次只起算
at('19:00:30'); r = await hb(M); assert.equal(Number(r.seconds), 30); n++;
at('19:05:30'); r = await hb(M); assert.equal(Number(r.seconds), 90); n++;                                      // 中间睡了五分钟：这一段只计 60 秒
at('19:06:00'); r = await hb(M, false); assert.equal(Number(r.seconds), 90); n++;                               // 页面隐藏：暂停，这一段不计
at('19:20:00'); r = await hb(M); assert.equal(Number(r.seconds), 90); n++;                                      // 回来：重新起算，隐藏期间不计
for (let s = 30; s <= 480; s += 30) { at(`19:${String(20 + Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`); r = await hb(M); }
assert.deepEqual([Number(r.seconds), r.signed, await att(M)], [570, false, null]); n++;                         // 9 分 30 秒：还没签
at('19:28:30'); r = await hb(M);
assert.deepEqual([Number(r.seconds), r.signed, r.just], [600, true, true]); n++;                                // 满 10 分钟：签到
assert.deepEqual(await att(M), { status: 'present', source: 'page' }); n++;                                    // 记来源 page
at('19:29:00'); r = await hb(M);
assert.deepEqual([r.signed, r.just ?? null], [true, null]); n++;                                               // 只签一次
assert.equal((await q("select count(*)::int c from attend where event_id=$1 and user_id=$2", [ev, M]))[0].c, 1); n++;
// 签到码签到记来源 code
await call(P, 'select check_in($1)', [code]);
assert.deepEqual(await att(P), { status: 'present', source: 'code' }); n++;
// 时长只认服务端时间：参数里没有时长；伪造不了
await raises(/function .*live_heartbeat/, () => call(O2, 'select live_heartbeat($1,true,9999)', [ev]));
// 散会后不再计
const O = O1;
at('19:30:00'); r = await hb(O); at('19:30:30'); r = await hb(O); assert.equal(Number(r.seconds), 30); n++;
await call(O1, 'select end_meeting($1)', [ev]);
at('19:31:00'); r = await hb(O);
assert.deepEqual([r.open, Number(r.seconds), r.signed], [false, 30, false]); n++;
at('19:45:00'); r = await hb(O); assert.equal(Number(r.seconds), 30); n++;
// 没开的会、不存在的会
await raises(/会议不存在/, () => call(M, "select live_heartbeat('00000000-0000-0000-0000-000000000000',true)"));
await raises(/请先登录/, () => call(null, 'select live_heartbeat($1,true)', [ev]));

// ---------- 门槛只由中心负责人改 ----------
await raises(/中心负责人/, () => call(O1, 'select set_live_signin_minutes(5)'));
await raises(/1 到 120/, () => call(D, 'select set_live_signin_minutes(0)'));
await call(D, 'select set_live_signin_minutes(5)');
const ev2 = (await call(O1, "select open_meeting('seminar','cog',null) id"))[0].id;
at('20:00:00'); r = (await call(M, 'select live_heartbeat($1,true) r', [ev2]))[0].r;
assert.equal(r.need, 300); n++;
assert.equal((await dms(ev2)).length, 2); n++;

// ---------- 撤回阶段稿（#204）：本期的、没被接收、没人审阅的；待定的报告申请一并撤回，告诉组织者 ----------
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-W','虚构课题乙',$1,'big',true,false,'project') returning id", [M]))[0].id;
const unit = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-W-1','虚构单元乙',$1,'paper',$2,true,false,'project') returning id", [M, topic]))[0].id;
const sp = (await call(M, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoDocWithdraw1') id", [unit]))[0].id;
const px = (await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'cog','pending') returning id", [sp]))[0].id;
await raises(/负责人和名单里的人/, () => call(P, 'select withdraw_snapshot($1)', [sp]));
await call(M, 'select withdraw_snapshot($1)', [sp]);
assert.deepEqual([(await q('select count(*)::int c from snapshot where id=$1', [sp]))[0].c, (await q('select count(*)::int c from snapshot_pitch where id=$1', [px]))[0].c], [0, 0]); n++;
assert.equal((await q("select count(*)::int c from feishu_outbox where payload->>'text' like '报告申请已撤回：%' and user_id = any($1)", [[O1, O2]]))[0].c, 2); n++;
const sp2 = (await call(M, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoDocWithdraw1') id", [unit]))[0].id;   // 撤回后可以重新提交
const px2 = (await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'cog','pending') returning id", [sp2]))[0].id;
await call(O1, "select decide_pitch($1, true, null, 'oral')", [px2]);
await raises(/已被研讨会接收/, () => call(M, 'select withdraw_snapshot($1)', [sp2]));
console.log(`live-signin: ${n} assertions passed`);
