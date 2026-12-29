// 两个人同时约同一个时段、一个人同时约两次（0775）：PGlite 只有一个连接，测不了，放在真的 Postgres 上跑：
//   TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node test/pg17/office-race.mjs
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import postgres from 'postgres';
if (!process.env.TEST_PG_URL) { console.error('请设置 TEST_PG_URL'); process.exit(2); }
const admin = postgres(process.env.TEST_PG_URL, { max: 1, onnotice: () => {} }), name = `zz_t_race_${process.pid}`;
await admin.unsafe(`create database "${name}"`);
const url = new URL(process.env.TEST_PG_URL); url.pathname = '/' + name;
const sql = postgres(url.href, { max: 12, onnotice: () => {} });
let bad = 0;
try {
  for (const f of readdirSync('supabase/migrations').sort()) await sql.unsafe(readFileSync('supabase/migrations/' + f, 'utf8')).simple();
  const user = async (nm, role, rank) => {
    const [u] = await sql`insert into app_user(name,role,kind) values(${nm},${role},'phd') returning id`;
    await sql`insert into person(name,user_id,status,kind,rank) values(${nm},${u.id},'active','phd',${rank})`; return u.id;
  };
  const D = await user('虚构负责人', 'director', 'pi'), P = [];
  for (let i = 0; i < 8; i++) P.push(await user('虚构助理' + i, 'member', 'assistant'));
  await sql`insert into feishu_user_grant(purpose,user_id,feishu_name,scopes,refresh_cipher,access_cipher,access_expires_at,status,version,granted_at) values('director',${D},'x','x','v1.x','v1.x',now(),'active',1,now())`;
  await sql`insert into dmeet_slot(host_id,dow,start_min,end_min) select ${D}, d, 600, 720 from generate_series(1,7) d`;
  await sql`insert into dmeet_cal(host_id,ok_at) values(${D},now())`;
  const as = (uid, fn) => sql.begin(async (t) => { await t`select set_config('app.uid',${uid},true)`; const r = await fn(t); await t`select pg_sleep(0.05)`; return r; });
  const book = (uid, st) => as(uid, (t) => t`select office_book(${st},null,'虚构内容',null)`).then(() => 'ok', (e) => e.message);
  const free = (await as(P[0], (t) => t`select starts_at from office_free_rows()`)).map((x) => x.starts_at.toISOString());
  for (let round = 0; round < 10; round++) {
    const r = await Promise.all(P.map((u) => book(u, free[round])));
    assert.equal(r.filter((x) => x === 'ok').length, 1, r.join('|')); assert.ok(r.filter((x) => x !== 'ok').every((x) => /已经不空了/.test(x)), r.join('|'));
    await sql`update dmeet set status='cancelled' where status='booked'`;
    const two = await Promise.all([0, 1, 2, 3].map((k) => book(P[round % 8], free[k])));
    assert.equal(two.filter((x) => x === 'ok').length, 1, two.join('|')); assert.ok(two.filter((x) => x !== 'ok').every((x) => /已经约了一次/.test(x)), two.join('|'));
    await sql`update dmeet set status='cancelled' where status='booked'`;
    // 两个人各有一场，同时改到同一个时段
    await book(P[0], free[4]); await book(P[1], free[5]);
    const mv = await Promise.all([0, 1].map((k) => as(P[k], (t) => t`select office_move((select id from dmeet where guest_id=${P[k]} and status='booked'), ${free[6]})`).then(() => 'ok', (e) => e.message)));
    assert.equal(mv.filter((x) => x === 'ok').length, 1, mv.join('|'));
    await sql`update dmeet set status='cancelled' where status='booked'`;
  }
  // 半小时的和一小时的同时约、互相重叠：先 30 后 60、先 60 后 30 都只成一个
  const L = await user('虚构研究员', 'member', 'researcher'), M = await user('虚构新星', 'member', 'rising_star');
  const byDay = {}; for (const x of free) (byDay[x.slice(0, 10)] ??= []).push(x);
  const four = Object.values(byDay).find((x) => x.length === 4), won = { 30: 0, 60: 0 };
  for (let round = 0; round < 20; round++) {
    const [a, b] = round % 2 ? [book(L, four[0]), book(P[0], four[1])] : [book(P[0], four[1]), book(L, four[0])];
    const r = await Promise.all([a, b]); assert.equal(r.filter((x) => x === 'ok').length, 1, r.join('|'));
    won[(await sql`select minutes from dmeet where status='booked'`)[0].minutes]++;
    await sql`update dmeet set status='cancelled' where status='booked'`;
    const two = await Promise.all([book(L, four[0]), book(M, four[1])]); assert.equal(two.filter((x) => x === 'ok').length, 1, two.join('|'));
    await sql`update dmeet set status='cancelled' where status='booked'`;
  }
  assert.ok(won[30] && won[60], JSON.stringify(won));
  console.log('office-race：30 与 60 分钟重叠的同时约 20 轮，每轮只成一个（30 先 ' + won[30] + '，60 先 ' + won[60] + '）');
  console.log('office-race: 10 轮，8 人抢一个时段、1 人同时约 4 次、2 人改到同一时段，都只成 1 个');
} catch (e) { bad = 1; console.error(e.message); }
finally { await sql.end(); await admin.unsafe(`drop database if exists "${name}" with (force)`); await admin.end(); }
process.exit(bad);
