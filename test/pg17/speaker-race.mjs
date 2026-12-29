// 很多人同时签到，发言仍分得匀（0779）；同时撤下、新接收报告也不互相等死。PGlite 只有一个连接，放在真的 Postgres 上跑：
//   TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node test/pg17/speaker-race.mjs
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import postgres from 'postgres';
if (!process.env.TEST_PG_URL) { console.error('请设置 TEST_PG_URL'); process.exit(2); }
const admin = postgres(process.env.TEST_PG_URL, { max: 1, onnotice: () => {} }), name = `zz_t_speaker_${process.pid}`;
await admin.unsafe(`create database "${name}"`);
const url = new URL(process.env.TEST_PG_URL); url.pathname = '/' + name;
const sql = postgres(url.href, { max: 24, onnotice: () => {} });
let bad = 0;
try {
  for (const f of readdirSync('supabase/migrations').sort()) await sql.unsafe(readFileSync('supabase/migrations/' + f, 'utf8')).simple();
  const user = async (nm) => { const [u] = await sql`insert into app_user(name) values(${nm}) returning id`; await sql`insert into person(name,user_id,status) values(${nm},${u.id},'active')`; return u.id; };
  const O = await user('虚构组织'), who = []; for (let i = 0; i < 20; i++) who.push(await user('虚构听众' + i));
  await sql`insert into seminar_organizer(seminar,user_id) values('med',${O})`;
  const [big] = await sql`insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-R','虚构课题',${O},'big',true,false,'project') returning id`;
  const as = (uid, fn) => sql.begin(async (t) => {
    await t`select set_config('app.uid',${uid},true), set_config('app.today','2027-01-07',true), set_config('app.now','2027-01-07T20:05:00+08',true)`;
    const r = await fn(t); await t`select pg_sleep(0.02)`; return r; }).then(() => 'ok', (e) => e.message);
  for (let r = 0; r < 10; r++) {
    const [s] = await sql`insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,cfp_sent_at) values('seminar','med','2027-01-07','2027-01-07T20:00+08','2027-01-07T18:00+08','2027-01-01') returning id`, p = [];
    for (let i = 0; i < 4; i++) {
      const [u] = await sql`insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values(${`DEMO-R${r}-${i}`},${`虚构单元${r}-${i}`},${who[i]},'paper',${big.id},true,false,'project') returning id`;
      const [n] = await sql`insert into snapshot(project_id,period_start,seq,link,submitted_by) values(${u.id},'2027-01-04',1,'https://demo.feishu.cn/docx/DemoRaceDoc',${who[i]}) returning id`;
      await sql`insert into snapshot_author(snapshot_id,user_id) values(${n.id},${who[i]})`;
      p.push((await sql`insert into snapshot_pitch(snapshot_id,seminar,session_id,status,format,decided_at) values(${n.id},'med',${s.id},'accepted','oral',clock_timestamp()) returning id`)[0].id);
    }
    const [e] = await sql`insert into attend_event(kind,seminar,held_on,recorded_by,started_at,code,code_until) values('seminar','med','2027-01-07',${O},'2027-01-07T20:00+08',${String(1000 + r)},'2027-01-08') returning id`;
    await sql`select session_link_event(${s.id},${e.id})`;
    const load = async () => { const m = await sql`select k.user_id, k.pitch_id, pitch_is_mine(k.pitch_id, k.user_id) as mine from meeting_speaker k where session_id = ${s.id}`; assert.ok(m.every((x) => !x.mine)); return p.map((i) => m.filter((x) => x.pitch_id === i).length); };
    const res = await Promise.all(who.map((u) => as(u, (t) => t`select check_in(${String(1000 + r)})`)));
    assert.ok(res.every((x) => x === 'ok'), res.join('|'));
    let c = await load(); assert.equal(c.reduce((a, b) => a + b), 20); assert.ok(Math.max(...c) - Math.min(...c) <= 1, c.join());
    // 有人重复签到的同时，一份撤下、又接回来
    const mix = await Promise.all([as(O, (t) => t`update snapshot_pitch set status = 'declined' where id = ${p[0]}`), ...who.slice(0, 8).map((u) => as(u, (t) => t`select check_in(${String(1000 + r)})`))]);
    assert.ok(mix.every((x) => x === 'ok'), mix.join('|')); c = await load(); assert.equal(c[0], 0); assert.equal(c.reduce((a, b) => a + b), 20);
    const back = await Promise.all([as(O, (t) => t`update snapshot_pitch set status = 'accepted', session_id = ${s.id} where id = ${p[0]}`), as(O, (t) => t`delete from attend where event_id = ${e.id} and user_id = ${who[19]}`), ...who.slice(0, 8).map((u) => as(u, (t) => t`select check_in(${String(1000 + r)})`))]);
    assert.ok(back.every((x) => x === 'ok'), back.join('|')); c = await load(); assert.equal(c.reduce((a, b) => a + b), 19); assert.ok(Math.max(...c) - Math.min(...c) <= 2 && c[0] >= 4, c.join());
    // 翻页、调先后、晚到签到、改报告同时来
    const set = (pos) => as(O, (t) => t`select deck_set(${e.id},${t.json(pos)})`), cur = p[1], [sp] = await sql`select user_id from meeting_speaker where session_id = ${s.id} and pitch_id = ${cur} limit 1`;
    const busy = await Promise.all([set({ key: `queries:${cur}`, speaker: { id: sp.user_id } }), as(O, (t) => t`select order_session_pitches(${s.id},${[p[1], p[3], p[2], p[0]]}::uuid[])`), as(who[19], (t) => t`select check_in(${String(1000 + r)})`),
      as(O, (t) => t`update snapshot_pitch set minutes = 9 where id = ${p[2]}`), as(O, (t) => t`select order_session_pitches(${s.id},${[p[1], p[2], p[0], p[3]]}::uuid[])`), set({ key: `pages:${cur}`, page: 1 })]);
    assert.ok(busy.every((x) => x === 'ok'), busy.join('|')); c = await load(); assert.equal(c.reduce((a, b) => a + b), 20); assert.equal((await sql`select 1 from meeting_order where session_id = ${s.id}`).length, 4);
    await sql`update attend_event set ended_at = now() where id = ${e.id}`;
  }
  console.log('speaker-race: 10 轮，20 人同时签到都分得匀；撤下、接回报告、翻页、调先后和签到同时进行，没有互相等死');
} catch (e) { bad = 1; console.error(e.message); }
finally { await sql.end(); await admin.unsafe(`drop database if exists "${name}" with (force)`); await admin.end(); }
process.exit(bad);
