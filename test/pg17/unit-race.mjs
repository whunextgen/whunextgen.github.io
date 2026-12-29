// 研究单元申请的并发（0778）：连点两次、名额、同名、编号、边改边决定。PGlite 只有一个连接，测不了，放在真的 Postgres 上跑：
//   TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node test/pg17/unit-race.mjs
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import postgres from 'postgres';
if (!process.env.TEST_PG_URL) { console.error('请设置 TEST_PG_URL'); process.exit(2); }
const admin = postgres(process.env.TEST_PG_URL, { max: 1, onnotice: () => {} }), name = `zz_t_unit_${process.pid}`;
await admin.unsafe(`create database "${name}"`);
const url = new URL(process.env.TEST_PG_URL); url.pathname = '/' + name;
const sql = postgres(url.href, { max: 12, onnotice: () => {} });
let bad = 0;
try {
  for (const f of readdirSync('supabase/migrations').sort()) await sql.unsafe(readFileSync('supabase/migrations/' + f, 'utf8')).simple();
  const user = async (nm, role, rank) => {
    const [u] = await sql`insert into app_user(name,role,kind) values(${nm},${role},'ra') returning id`;
    await sql`insert into person(name,user_id,status,kind,rank) values(${nm},${u.id},'active','ra',${rank})`; return u.id;
  };
  const D = await user('虚构负责人', 'director', 'pi'), T = await user('虚构课题负责人', 'member', 'researcher');
  const topic = async (c) => (await sql`insert into project(code,name,owner_id,layer,active,proposed,kind) values(${c},${'虚构课题' + c},${T},'big',true,false,'project') returning id`)[0].id;
  const T1 = await topic('P-31'), T2 = await topic('P-32');
  const as = (uid, fn) => sql.begin(async (t) => { await t`select set_config('app.uid',${uid},true)`; const r = await fn(t); await t`select pg_sleep(0.03)`; return r; });
  const put = (uid, id, tp, nm, note = '虚构说明') => as(uid, (t) => t`select propose_unit(${id},${tp},${nm},null,null,${note},null) v`).then((r) => r[0].v, (e) => 'ERR ' + e.message);
  const ok = (r) => r.filter((x) => !String(x).startsWith('ERR'));
  const open = async (u) => sql`select id from center_decision where kind='unit' and ref_id=${u} and status='open'`;
  const T0 = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'];
  for (let round = 0; round < 8; round++) {
    const k = T0[round], A = await user('虚构申请者' + k, 'member', 'assistant');
    // 新申请连点四次：只成一份
    let r = await Promise.all([0, 1, 2, 3].map(() => put(A, null, T1, `虚构检索去噪的判据选择${k}`)));
    assert.equal(ok(r).length, 1, r.join('|')); const u = ok(r)[0];
    // 退回后同时重交四次、都换课题：同一条，待决定一条，只记一次
    await as(D, (t) => t`select decide_center((select id from center_decision where ref_id=${u} and status='open'),false,'虚构原因')`);
    r = await Promise.all([0, 1, 2, 3].map(() => put(A, u, T2, `虚构检索去噪的判据选择${k}`)));
    assert.ok(ok(r).length === 4 && ok(r).every((x) => x === u), r.join('|')); assert.equal((await open(u)).length, 1);
    assert.equal((await sql`select 1 from object_event where obj_id=${u} and event='reapplied'`).length, 1);
    // 名额还剩一个，同时交三份不同的：只成一份
    r = await Promise.all([1, 2, 3].map((i) => put(A, null, T1, `虚构证据冲突的消解办法${k}${'一二三'[i - 1]}`)));
    assert.equal(ok(r).length, 1, r.join('|')); assert.ok(r.filter((x) => /^ERR/.test(x)).every((x) => /不超过两个/.test(x)), r.join('|'));
    // 一边改内容，一边决定：不互相锁死
    const [e, d] = await Promise.all([put(A, u, T2, `虚构检索去噪的判据选择${k}`, '虚构：改说明'), as(D, async (t) => { const [x] = await t`select id from center_decision where ref_id=${u} and status='open'`; return t`select decide_center(${x.id},true,null)`; }).then(() => 'ok', (x) => x.message)]);
    assert.equal(d, 'ok', `${d}|${e}`); assert.ok(e === u || /不是待决定的申请/.test(e), e);
  }
  // 八个人同时在同一课题下申请：编号不撞；同名的只成一份
  const many = await Promise.all(T0.map((k) => user('虚构众人' + k, 'member', 'intern')));
  let r = await Promise.all(many.map((u, i) => put(u, null, T1, `虚构多模态检索的鲁棒性${T0[i]}`)));
  assert.equal(ok(r).length, 8, r.join('|'));
  r = await Promise.all(many.map((u) => put(u, null, T1, '虚构同一个研究问题')));
  assert.equal(ok(r).length, 1, r.join('|')); assert.ok(r.filter((x) => /^ERR/.test(x)).every((x) => /已有同名/.test(x)), r.join('|'));
  assert.equal((await sql`select 1 from center_decision where kind='unit' and status='open' group by ref_id having count(*) > 1`).length, 0);
  console.log('unit-race: 8 轮，连点、重交、名额、边改边决定，和 8 人同时申请，都符合预期');
} catch (e) { bad = 1; console.error(e.message); }
finally { await sql.end(); await admin.unsafe(`drop database if exists "${name}" with (force)`); await admin.end(); }
process.exit(bad);
