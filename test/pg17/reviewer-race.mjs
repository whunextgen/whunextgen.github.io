// 互审人的并发（0792）：几篇同时填同一个人，不超过每人的上限；同一篇同时换人，只留一位。PGlite 只有一个连接，测不了，放在真的 Postgres 上跑：
//   TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node test/pg17/reviewer-race.mjs
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import postgres from 'postgres';
if (!process.env.TEST_PG_URL) { console.error('请设置 TEST_PG_URL'); process.exit(2); }
const admin = postgres(process.env.TEST_PG_URL, { max: 1, onnotice: () => {} }), name = `zz_t_reviewer_${process.pid}`;
await admin.unsafe(`create database "${name}"`);
const url = new URL(process.env.TEST_PG_URL); url.pathname = '/' + name;
const sql = postgres(url.href, { max: 12, onnotice: () => {} });
let bad = 0;
try {
  for (const f of readdirSync('supabase/migrations').sort()) await sql.unsafe(readFileSync('supabase/migrations/' + f, 'utf8')).simple();
  const [{ id: D }] = await sql`insert into app_user(name,role) values('虚构中心负责人','director') returning id`;
  const as = (fn) => sql.begin(async (t) => { await t`select set_config('app.uid',${D},true), set_config('app.now','2026-12-30 10:00+08',true), set_config('app.today','2026-12-30',true)`; const r = await fn(t); await t`select pg_sleep(0.03)`; return r; }).then((r) => r, (e) => 'ERR ' + e.message);
  const [{ c }] = await as((t) => t`select save_arr_pool(null, '{}'::jsonb, 'ICML') c`);
  const reg = async (id, names, who) => { const r = await as((t) => t`select register_arr(${id},null,'虚构联系人','虚构稿','Deep Learning',${t.json(names.map((n) => ({ name: n, eligible: true, ...(who ? { reviewer: n === who } : {}) })))},false,false,null,null,false,null,null,null,${c}) id`); return Array.isArray(r) ? r[0].id : r; };
  const set = (id, who) => as((t) => t`select set_arr_reviewer(${id}, null, ${who})`), held = async (who) => (await sql`select count(*)::int c from arr_claim where status='agreed' and sponsor_name=${who}`)[0].c;
  for (let k = 0; k < 6; k++) {
    // 10 篇同时填同一个人：一半在申请表里填，一半单独填
    const who = `虚构常客${'甲乙丙丁戊己'[k]}`, ids = await Promise.all(Array.from({ length: 5 }, (_, i) => reg(null, [who, `虚构别人${k}${i}`])));
    const r = await Promise.all([...ids.map((id) => set(id, who)), ...Array.from({ length: 5 }, (_, i) => reg(null, [who, `虚构另人${k}${i}`], who))]);
    const errs = r.filter((x) => typeof x === 'string' && x.startsWith('ERR')); assert.equal(await held(who), 6); assert.equal(errs.length, 4, errs.join('|')); assert.ok(errs.every((x) => /已经是 6 篇的互审人/.test(x)), errs.join('|'));
    // 同一篇同时换来换去：只有一位
    await Promise.all([`虚构别人${k}0`, who, `虚构别人${k}0`, who].map((w) => set(ids[0], w)));
    assert.equal((await sql`select 1 from arr_claim where reg_id=${ids[0]} and status in ('pending','agreed')`).length, 1); assert.ok(await held(who) <= 6);
  }
  console.log('互审人并发：6 轮通过');
} catch (e) { bad = 1; console.error(e); }
await sql.end(); await admin.unsafe(`drop database if exists "${name}" with (force)`); await admin.end(); process.exit(bad);
