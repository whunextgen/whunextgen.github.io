// 研讨会当场讨论（0762）：只有 5、10 分钟；点到的分摊、一场一次、撤销、报告人、名单只给主持人；「我想说」的先后；散会即删；主持人彩排只读、没有副作用。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const ok = (v, why) => { assert.ok(v, why); n++; }, eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const call = async (uid, sql, p = []) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-30',false), set_config('app.now','2026-11-30T10:00:00+08:00',false)", [uid || '']);
  await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); } };
const raises = async (re, uid, sql, p) => { await assert.rejects(() => call(uid, sql, p), re); n++; };
const user = async (name) => { const id = (await q('insert into app_user(name) values($1) returning id', [name]))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const O = await user('虚构主持'), P = await user('虚构汇报人'), A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙');
await q("insert into seminar_organizer(seminar,user_id) values('cog',$1)", [O]);

// ---------- 时长 ----------
eq(await q('select distinct oral_minutes o, poster_minutes p from seminar'), [{ o: 10, p: 5 }]);
await raises(/只有 5 分钟和 10 分钟/, O, "select set_seminar_minutes('cog',15,5)");
await raises(/组织者设置/, A, "select set_seminar_minutes('cog',10,5)");
await assert.rejects(() => q("update seminar set poster_minutes=8 where code='cog'"), /seminar_two_lengths/); n++;
await call(O, "select set_seminar_minutes('cog',10,5)");
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-S','虚构课题',$1,'big',true,false,'project') returning id", [P]))[0].id;
const report = async (i, format, minutes) => {
  const u = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($3,$4,$1,'paper',$2,true,false,'project') returning id", [P, topic, `DEMO-S-${i}`, `虚构单元${i}`]))[0].id;
  const s = (await call(P, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoDocToken123') id", [u]))[0].id;
  const id = (await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'cog','pending') returning id", [s]))[0].id;
  if (format) await call(O, 'select decide_pitch($1,true,null,$2)', [id, format]);
  if (minutes) await q('update snapshot_pitch set minutes=$2 where id=$1', [id, minutes]);
  return id;
};
// 排期在两小时以后：还没有会议记录
const S = (await q("insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,minutes,scheduled_by) values('seminar','cog','2026-11-30','2026-11-30T11:30:00+08','2026-11-30T09:30:00+08',90,$1) returning id", [O]))[0].id;
const P1 = await report(1, 'poster'), P2 = await report(2, 'oral'), P3 = await report(3, null), P4 = await report(4, 'oral', 15);
await raises(/只有 5 分钟和 10 分钟/, O, "select decide_pitch($1,true,null,'talk')", [P3]);
eq((await call(A, 'select agenda from api.meeting_session where id=$1', [S]))[0].agenda.map((x) => x.fmt), ['10 分钟', '15 分钟', '5 分钟'], '写成时长；以前别的时长照当时的写');
ok((await q('select session_agenda_text($1) t', [S]))[0].t.includes('虚构单元1（5 分钟）'));

// ---------- 彩排：开会以前可用，只读 ----------
const tables = (await q("select tablename t from pg_tables where schemaname='public' order by 1")).map((x) => x.t);
const everything = async () => { const o = {}; for (const t of tables) o[t] = (await q(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from public."${t}" x`))[0].h; return o; };
eq((await q('select count(*)::int c from attend_event'))[0].c, 0, '开会以前没有会议记录');
const before = await everything();
const r = await call(O, 'select * from api.meeting_rehearsal where id=$1', [S]);
eq([r.length, r[0].minutes, r[0].pitch_ids, r[0].pending, r[0].expected], [1, 90, [P2, P4, P1], 1, null], '主持人看得到整场；没有上一场的不预计');
for (const v of ['snapshot_pitch', 'query', 'seminar', 'pitch_material', 'snapshot_pdf']) await call(O, `select * from api.${v}`);
for (const p of r[0].pitch_ids) await call(O, 'select * from material_file($1)', [p]);
eq(await everything(), before, '彩排读一遍，全库一行不变');
eq(await call(A, 'select * from api.meeting_rehearsal'), [], '不是主持人看不到');
eq(await call(P, 'select * from api.meeting_rehearsal'), [], '汇报人看不到');
eq(await call(null, 'select * from api.meeting_rehearsal'), []);
await assert.rejects(() => call(O, "update api.meeting_rehearsal set minutes=1")); n++;

// ---------- 分摊 ----------
const split = async (pool, mins, done = null) => (await q('select call_split($1,$2,$3) r', [pool, mins, done]))[0].r;
eq(await split(12, [5, 5, 5]), [4, 4, 4]);
eq(await split(10, [5, 5, 5]), [4, 3, 3], '进一，合起来正好是全部的人');
eq(await split(12, [10, 5, 5]), [6, 3, 3], '10 分钟约为 5 分钟的两倍');
eq(await split(2, [5, 5, 5]), [1, 1, 0]);
eq(await split(12, [5, 5, 5], [6, 0, 0]), [4, 3, 3], '前一份多点了，后面的少点');
eq([await split(0, [10, 5]), await split(null, [5]), await split(5, [])], [[0, 0], [0], []]);

// ---------- 点到 ----------
await call(O, "select decide_pitch($1,false,null,null)", [P3]);
const E = (await call(O, "select open_meeting('seminar','cog') id"))[0].id;
eq((await q('select event_id from meeting_session where id=$1', [S]))[0].event_id, E);
eq(await call(O, 'select * from api.meeting_rehearsal'), [], '开会以后不再彩排');
const Q = await user('虚构报告人二'), D = await user('虚构丁'), F = await user('虚构戊'), G = await user('虚构己');
await q('update snapshot_author set user_id=$2 where snapshot_id=(select snapshot_id from snapshot_pitch where id=$1)', [P1, Q]);   // 第三份由另一位报告
await q('update snapshot_pitch set minutes=10 where id=$1', [P4]);
const here = (...us) => Promise.all(us.map((u) => q("insert into attend(event_id,user_id,status) values($1,$2,'present')", [E, u])));
const calls = async (uid = O) => (await call(uid, 'select calls from api.meeting_deck where event_id=$1', [E]))[0]?.calls;
const shares = async (uid) => (await calls(uid)).shares.map((x) => [x.done, x.need]);
const waiting = async () => (await calls()).waiting.map((x) => x.name.slice(2));
const mark = (u, p, on = true, by = O) => call(by, 'select call_mark($1,$2,$3,$4)', [E, u, p, on]);
await here(O, P, Q, A, B, C);
await call(O, 'select deck_set($1,$2)', [E, JSON.stringify({ key: `queries:${P2}` })]);
let c = await calls();
eq([c.signed, c.left, c.shares.map((x) => x.pitch)], [6, 5, [P2, P4, P1]], '签到 6 人；主持人不算在要点的里面');
eq(await shares(), [[0, 2], [0, 2], [0, 1]], '10、10、5 分钟分 5 个人');
eq((await waiting()).sort(), ['丙', '乙', '报告人二', '汇报人', '甲'].sort());
await here(D, F, G);
eq([(await calls()).left, await shares()], [8, [[0, 4], [0, 3], [0, 1]]], '晚到的随即算进去');
await mark(A, P2); await mark(B, P2);
eq([(await calls()).left, (await shares())[0]], [6, [2, 4]], '应点的不因为点了人而变');
await mark(A, P4);
eq([(await calls()).left, await shares()], [6, [[2, 4], [0, 3], [0, 1]]], '一场只算一次，还记在第一次那份');
await mark(B, P2, false); await mark(B, P2, false);
eq([(await calls()).left, (await shares())[0], (await waiting()).includes('乙')], [7, [1, 4], true], '撤销以后回到名单');
// 报告人
await raises(/报告人不在自己的报告上点/, O, 'select call_mark($1,$2,$3,true)', [E, P, P2]);
await raises(/主持人不用点/, O, 'select call_mark($1,$2,$3,true)', [E, O, P2]);
eq((await calls()).waiting.find((x) => x.id === P).own.sort(), [P2, P4].sort(), '名单上带着他自己的报告');
// 不在场、不在本场的
const Z = await user('虚构没来');
await raises(/还没有签到/, O, 'select call_mark($1,$2,$3,true)', [E, Z, P2]);
await raises(/不在本场议程/, O, 'select call_mark($1,$2,$3,true)', [E, B, P3]);
await raises(/不在本场议程/, O, 'select call_mark($1,$2,null,true)', [E, B]);

// ---------- 我想说 ----------
const line = async (uid = A) => ((await call(uid, 'select hands from api.meeting_deck where event_id=$1', [E]))[0]?.hands ?? []).map((h) => h.name.slice(2) + (h.mine ? '*' : ''));
const up = async (u, v = true) => { await new Promise((r) => setTimeout(r, 5)); return call(u, 'select hand_set($1,$2)', [E, v]); };   // PGlite 的时钟只到毫秒
eq(await line(), []);
await up(A); await up(C); await up(B); await up(C);
eq(await line(), ['丙', '乙', '甲*'], '还没点到的在前，再按先后；重复点不改先后');
eq(await line(P), ['丙', '乙', '甲'], '所有人看得到');
eq((await waiting()).slice(0, 2), ['丙', '乙'], '想说的排在名单最前');
await mark(C, P2);
eq([await line(), (await shares())[0]], [['乙', '甲*'], [2, 4]], '请他说了就算点到');
await mark(C, P2, false); eq(await line(), ['丙', '乙', '甲*'], '撤销以后回到原来的位置');
await mark(C, P2); await up(C); eq(await line(), ['乙', '甲*', '丙'], '点到以后还可以再排');
await mark(C, P2); eq([await line(), (await shares())[0]], [['乙', '甲*'], [2, 4]], '再说一次不重复算');
await call(O, 'select hand_drop($1,$2)', [E, B]); eq([await line(), (await waiting()).includes('乙')], [['甲*'], true], '移出不算点到');
await up(A, false); eq(await line(), [], '本人撤回');
eq((await calls()).called.map((x) => x.name.slice(2)), ['甲', '丙'], '撤回排队不影响点到');
await up(P); await mark(P, P2);
eq([await line(), (await waiting()).includes('汇报人')], [[], true], '报告人在自己那份上说话，不算点到');
await up(Z); await mark(Z, P2); eq((await calls()).signed, 9, '没签到的也能排队说话，不影响签到');

// ---------- 谁看得到、谁能改 ----------
c = await calls(A);
eq([c.signed, c.left > 0, c.shares.length, c.waiting, c.called], [9, true, 3, null, null], '其他人只看到人数');
ok(!JSON.stringify(await call(B, 'select * from api.meeting_deck')).includes('虚构丁'), '还没点到的名字不发给其他人');
eq((await call(A, 'select meeting_calls($1) c', [E]))[0].c.waiting, null, '直接调函数也一样');
eq((await call(null, 'select meeting_calls($1) c', [E]))[0].c, null);
eq(await call(null, 'select * from api.meeting_deck'), []);
await raises(/由开会的人标记/, A, 'select call_mark($1,$2,$3,true)', [E, D, P2]);
await raises(/由开会的人标记/, A, 'select call_mark($1,$2,$3,false)', [E, A, P2]);
await raises(/由开会的人标记/, A, 'select hand_drop($1,$2)', [E, A]);
await raises(/由开会的人标记/, null, 'select call_mark($1,$2,$3,true)', [E, D, P2]);
await raises(/请先登录/, null, 'select hand_set($1,true)', [E]);
await raises(/permission denied/, A, 'select * from meeting_hand');
await raises(/permission denied/, A, 'insert into meeting_hand(event_id,user_id) values($1,$2)', [E, B]);
await raises(/permission denied/, A, 'select meeting_host($1)', [E]);
const lec = (await q("insert into attend_event(kind,held_on,recorded_by) values('lecture','2026-11-30',$1) returning id", [O]))[0].id;
await raises(/不是主题研讨会/, A, 'select hand_set($1,true)', [lec]);

// ---------- 办结以后重新分；最后一份的报告人 ----------
await call(O, 'select close_pitch($1)', [P2]);
c = await calls();
eq([c.left, await shares()], [6, [[0, 4], [0, 2]]], '办结一份，没点到的分给剩下的');
await call(O, 'select close_pitch($1)', [P4]);
eq([(await calls()).left, await shares(), (await waiting()).includes('报告人二'), (await waiting()).includes('汇报人')], [5, [[0, 5]], false, true], '没有别的报告了，最后一份的报告人讲过即可；讲完的报告人在别人那份上照点');

// ---------- 没有副作用、散会即删 ----------
eq((await q('select count(*)::int c from attend where event_id=$1', [E]))[0].c, 9, '不改签到');
eq((await q("select count(*)::int c from audit_log where entity='meeting_hand'"))[0].c, 0);
await call(O, 'select end_meeting($1)', [E]);
eq((await q('select count(*)::int c from meeting_hand'))[0].c, 0, '散会不留谁点到过');
eq(await calls(), null);
await raises(/已经散会/, A, 'select hand_set($1,true)', [E]);
await raises(/已经散会/, O, 'select call_mark($1,$2,$3,true)', [E, D, P2]);

// ---------- 下一场彩排：按上一场签到预计 ----------
await q("insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,minutes,scheduled_by) values('seminar','cog','2026-12-02','2026-12-02T11:30:00+08','2026-12-02T09:30:00+08',90,$1)", [O]);
await report(5, 'oral'); await report(6, 'poster');
const r2 = (await call(O, 'select expected, split, pitch_ids from api.meeting_rehearsal'))[0];
eq([r2.expected, r2.split, r2.pitch_ids.length], [8, [6, 2], 2], '上一场签到 9 人，去掉主持人');

console.log(`seminar-talk: ${n} 项通过`);
process.exit(0);
