// 9:00 合并同时触发两次只发一条；再把整个发送程序跑一遍（0790）。PGlite 只有一个连接，测不了，放在真的 Postgres 上跑，飞书是假的：
//   TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --experimental-strip-types test/pg17/notice-race.mjs
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import postgres from 'postgres';
if (!process.env.TEST_PG_URL) { console.error('请设置 TEST_PG_URL'); process.exit(2); }
const admin = postgres(process.env.TEST_PG_URL, { max: 1, onnotice: () => {} }), name = `zz_t_notice_${process.pid}`;
await admin.unsafe(`create database "${name}"`);
const url = new URL(process.env.TEST_PG_URL); url.pathname = '/' + name;
const sql = postgres(url.href, { max: 12, onnotice: () => {} });
let bad = 0;
try {
  for (const f of readdirSync('supabase/migrations').sort()) await sql.unsafe(readFileSync('supabase/migrations/' + f, 'utf8')).simple();
  const P = [];
  for (let i = 0; i < 6; i++) P.push((await sql`insert into app_user(name,role,feishu_open_id) values(${'虚构' + i},${i ? 'member' : 'director'},${'ou_demorace000' + i}) returning id`)[0].id);
  const at = (t, now, fn) => sql.begin(async (s) => { await s`select set_config('app.now',${now},true)`; return fn(s); });
  for (let round = 0; round < 15; round++) {
    const day = `2027-02-${String(round + 1).padStart(2, '0')}`;
    await at(sql, `${day}T08:00:00+08:00`, async (s) => { for (const u of P) for (const x of ['一', '二']) await s`select notice('task:info', ${u}, ${`虚构${day}${x}`})`; });
    const r = await Promise.all([0, 1, 2, 3].map(() => at(sql, `${day}T09:00:00+08:00`, async (s) => { const [{ v }] = await s`select notice_digest_tick() v`; await s`select pg_sleep(0.03)`; return v; })));
    assert.equal(r.reduce((a, b) => a + b, 0), P.length, r.join());
    assert.equal((await sql`select count(*)::int c from feishu_outbox where payload ? 'digest' and payload->>'text' like ${`虚构${day}%`}`)[0].c, P.length);
  }
  // 发送程序整个跑一遍：私信、群、大群的置顶和拦截
  await sql`delete from feishu_outbox`;
  await sql`select notice('task:urgent', ${P[1]}, '虚构急事。')`;
  await sql`insert into feishu_outbox(target,payload) values('oc_demobig0001','{"text":"虚构绕道","level":"task:urgent"}')`;   // 大群编号只写在部署配置里，数据库认不出
  await sql.begin(async (s) => { await s`select set_config('app.uid',${P[0]},true)`; await s`select post_promotion_notice('虚构放假安排','1 月 20 日起放假。',null,null,false)`; });
  const calls = [], real = globalThis.fetch;
  globalThis.fetch = async (u, init = {}) => { calls.push([init.method ?? 'GET', String(u).replace(/^.*open-apis/, ''), init.body]);
    const p = String(u); return Response.json(/tenant_access_token/.test(p) ? { code: 0, tenant_access_token: 'demo' } : /top_notice/.test(p) ? { code: 232014, msg: 'no permission' } : { code: 0, data: { message_id: 'om_' + calls.length } }); };
  const w = (await import('../../worker/src/index.ts')).default;
  await w.scheduled({}, { PG_POOL_URL: url.href, FEISHU_NOTIFY: 'on', NOTICE_CHAT_ID: 'oc_demobig0001', FEISHU_APP_ID: 'x', FEISHU_APP_SECRET: 'x', SESSION_SECRET: 'x' });
  globalThis.fetch = real;
  const rows = await sql`select target, status, last_error, payload->>'text' t from feishu_outbox where payload->>'text' in ('虚构急事。','虚构绕道','1 月 20 日起放假。') order by id`;
  assert.deepEqual(rows.map((r) => [r.t, r.status]), [['虚构急事。', 'sent'], ['虚构绕道', 'log'], ['1 月 20 日起放假。', 'sent']], JSON.stringify(rows));
  assert.match(rows[1].last_error, /全员大群只发置顶通知和宣传/); assert.match(rows[2].last_error, /已发出，但没能置顶.*232014/);
  assert.ok(!calls.some(([, , b]) => /虚构绕道/.test(String(b))), '拦下的没有发给飞书'); assert.equal(calls.filter(([, p]) => /top_notice/.test(p)).length, 1);
  console.log('notice-race ok');
} catch (e) { bad = 1; console.error(e); }
await sql.end(); await admin.unsafe(`drop database if exists "${name}" with (force)`); await admin.end(); process.exit(bad);
