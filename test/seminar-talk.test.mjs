// 研讨会当场讨论（0762）：只有 5、10 分钟；「我想说」的先后、权限、散会即删；主持人彩排只读、没有副作用。只用虚构数据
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
eq([r.length, r[0].minutes, r[0].pitch_ids, r[0].pending], [1, 90, [P2, P4, P1], 1], '主持人看得到整场');
for (const v of ['snapshot_pitch', 'query', 'seminar', 'pitch_material', 'snapshot_pdf']) await call(O, `select * from api.${v}`);
for (const p of r[0].pitch_ids) await call(O, 'select * from material_file($1)', [p]);
eq(await everything(), before, '彩排读一遍，全库一行不变');
eq(await call(A, 'select * from api.meeting_rehearsal'), [], '不是主持人看不到');
eq(await call(P, 'select * from api.meeting_rehearsal'), [], '汇报人看不到');
eq(await call(null, 'select * from api.meeting_rehearsal'), []);
await assert.rejects(() => call(O, "update api.meeting_rehearsal set minutes=1")); n++;

// ---------- 我想说 ----------
const E = (await call(O, "select open_meeting('seminar','cog') id"))[0].id;
eq((await q('select event_id from meeting_session where id=$1', [S]))[0].event_id, E);
eq(await call(O, 'select * from api.meeting_rehearsal'), [], '开会以后不再彩排');
const line = async (uid = A) => ((await call(uid, 'select hands from api.meeting_deck where event_id=$1', [E]))[0]?.hands ?? []).map((h) => h.name.slice(2) + (h.mine ? '*' : ''));
const up = async (u, v = true) => { await new Promise((r) => setTimeout(r, 5)); return call(u, 'select hand_set($1,$2)', [E, v]); },   // PGlite 的时钟只到毫秒
  done = (u, spoke, by = O) => call(by, 'select hand_mark($1,$2,$3)', [E, u, spoke]);
eq(await line(), []);
await up(A); await up(B); await up(C);
eq(await line(), ['甲*', '乙', '丙'], '主持人还没翻页也看得到；先到先排');
eq(await line(P), ['甲', '乙', '丙'], '所有人看得到');
await up(A); eq(await line(), ['甲*', '乙', '丙'], '重复点不改先后');
await done(A, true); eq(await line(), ['乙', '丙']);
await up(A); await up(P);
eq(await line(), ['乙', '丙', '汇报人', '甲*'], '还没说过的在前，后来的也排在说过的前面');
await up(B, false); eq(await line(), ['丙', '汇报人', '甲*'], '本人撤回');
eq((await q('select count(*)::int c from meeting_hand where user_id=$1', [B]))[0].c, 0, '没说就撤的不留记录');
await done(C, false); eq(await line(), ['汇报人', '甲*'], '移出');
await up(C); eq(await line(), ['汇报人', '丙', '甲*'], '移出不算说过');
await done(B, true); eq((await q('select count(*)::int c from meeting_hand where user_id=$1', [B]))[0].c, 0, '不在队列里的标了不记');
// 权限
await raises(/由开会的人标记/, A, 'select hand_mark($1,$2,true)', [E, C]);
await raises(/由开会的人标记/, A, 'select hand_mark($1,$2,false)', [E, A]);
await raises(/请先登录/, null, 'select hand_set($1,true)', [E]);
await raises(/由开会的人标记/, null, 'select hand_mark($1,$2,true)', [E, C]);
await raises(/permission denied/, A, 'select * from meeting_hand');
await raises(/permission denied/, A, "insert into meeting_hand(event_id,user_id) values($1,$2)", [E, B]);
const lec = (await q("insert into attend_event(kind,held_on,recorded_by) values('lecture','2026-11-30',$1) returning id", [O]))[0].id;
await raises(/不是主题研讨会/, A, 'select hand_set($1,true)', [lec]);
eq(await call(null, 'select * from api.meeting_deck'), []);
// 翻页和队列一次读回；不记出勤、不记币、不写改动记录
await call(O, "select deck_set($1,$2)", [E, JSON.stringify({ key: `queries:${P2}` })]);
const row = (await call(A, 'select pos, hands from api.meeting_deck where event_id=$1', [E]))[0];
eq([row.pos.key, row.hands.length], [`queries:${P2}`, 3]);
eq((await q('select count(*)::int c from attend where event_id=$1', [E]))[0].c, 0);
eq((await q("select count(*)::int c from audit_log where entity='meeting_hand'"))[0].c, 0);
// 散会即删，之后不能再排
await call(O, 'select end_meeting($1)', [E]);
eq((await q('select count(*)::int c from meeting_hand'))[0].c, 0, '散会不留谁说过');
await raises(/已经散会/, A, 'select hand_set($1,true)', [E]);
await raises(/已经散会/, O, 'select hand_mark($1,$2,true)', [E, A]);
eq((await q('select minutes from snapshot_pitch where id=$1', [P4]))[0].minutes, 15, '以前记下的时长不改');

console.log(`seminar-talk: ${n} 项通过`);
process.exit(0);
