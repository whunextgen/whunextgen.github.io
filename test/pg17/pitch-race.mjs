// 同一个研究单元同时对同一场提交几次报告申请（0777）：PGlite 只有一个连接，测不了，放在真的 Postgres 上跑：
//   TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node test/pg17/pitch-race.mjs
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import postgres from 'postgres';
if (!process.env.TEST_PG_URL) { console.error('请设置 TEST_PG_URL'); process.exit(2); }
const admin = postgres(process.env.TEST_PG_URL, { max: 1, onnotice: () => {} }), name = `zz_t_pitch_${process.pid}`;
await admin.unsafe(`create database "${name}"`);
const url = new URL(process.env.TEST_PG_URL); url.pathname = '/' + name;
const sql = postgres(url.href, { max: 12, onnotice: () => {} });
let bad = 0;
try {
  for (const f of readdirSync('supabase/migrations').sort()) await sql.unsafe(readFileSync('supabase/migrations/' + f, 'utf8')).simple();
  const user = async (nm) => { const [u] = await sql`insert into app_user(name) values(${nm}) returning id`; await sql`insert into person(name,user_id,status) values(${nm},${u.id},'active')`; return u.id; };
  const O = await user('虚构组织'), A = await user('虚构甲'), B = await user('虚构乙');
  await sql`insert into seminar_organizer(seminar,user_id) values('med',${O})`;
  const [big] = await sql`insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-R','虚构课题',${O},'big',true,false,'project') returning id`;
  const as = (uid, fn) => sql.begin(async (t) => {
    await t`select set_config('app.uid',${uid},true), set_config('app.today','2026-12-08',true), set_config('app.now','2026-12-08T10:00:00+08',true)`;
    const r = await fn(t); await t`select pg_sleep(0.05)`; return r; }).then(() => 'ok', (e) => e.message);
  const sess = async (on) => (await sql`insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,cfp_sent_at) values('seminar','med',${on},${on + 'T20:00:00+08'},${on + 'T18:00:00+08'},'2026-12-01') returning id`)[0].id;
  const S1 = await sess('2026-12-10'), S2 = await sess('2026-12-17');
  for (let r = 0; r < 10; r++) {
    const [u] = await sql`insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values(${'DEMO-R' + r},${'虚构单元' + r},${A},'paper',${big.id},true,false,'project') returning id`;
    const snap = async (per, seq) => (await sql`insert into snapshot(project_id,period_start,seq,link,submitted_by) values(${u.id},${per},${seq},'https://demo.feishu.cn/docx/DemoRaceDoc',${A}) returning id`)[0].id;
    const old = await snap('2026-11-23', 1), cur = await snap('2026-12-07', 2);
    const go = (s, sn) => as(A, (t) => t`select apply_submit(${s},${sn})`), page = () => as(A, (t) => t`select pitch_snapshot(${cur},array['med'])`);
    // 两期的阶段稿、阶段稿页一起抢 12-10 那一场：只成一个
    const one = await Promise.all([go(S1, cur), go(S1, old), go(S1, cur), go(S1, old), page()]);
    assert.equal(one.filter((x) => x === 'ok').length, 1, one.join('|'));
    assert.ok(one.filter((x) => x !== 'ok').every((x) => /提交过|提前申请过|已有一份还没开/.test(x)), one.join('|'));
    // 12-17 那一场另算，同时交几次也只成一个
    const two = await Promise.all([go(S2, cur), go(S2, old), go(S2, cur)]);
    assert.equal(two.filter((x) => x === 'ok').length, 1, two.join('|'));
    // 绕过函数直接写：唯一索引挡住
    const [v] = await sql`insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values(${'DEMO-S' + r},${'虚构单元乙' + r},${B},'paper',${big.id},true,false,'project') returning id`;
    const sn = []; for (const [per, seq] of [['2026-11-23', 1], ['2026-12-07', 2]]) sn.push((await sql`insert into snapshot(project_id,period_start,seq,link,submitted_by) values(${v.id},${per},${seq},'https://demo.feishu.cn/docx/DemoRaceDoc',${B}) returning id`)[0].id);
    const raw = await Promise.all([0, 1, 0, 1].map((i) => as(B, (t) => t`insert into snapshot_pitch(snapshot_id,seminar,session_id) values(${sn[i]},'med',${S1})`)));
    assert.equal(raw.filter((x) => x === 'ok').length, 1, raw.join('|')); assert.ok(raw.filter((x) => x !== 'ok').every((x) => /snapshot_pitch_once/.test(x)), raw.join('|'));
  }
  console.log('pitch-race: 10 轮，同一场同时提交 5 次、另一场同时 3 次、直接写 4 次，每次都只成 1 个');
} catch (e) { bad = 1; console.error(e.message); }
finally { await sql.end(); await admin.unsafe(`drop database if exists "${name}" with (force)`); await admin.end(); }
process.exit(bad);
