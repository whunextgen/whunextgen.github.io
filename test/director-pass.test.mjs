// 中心负责人不经表决直接通过议题（0670，#406）：权限、可通过的状态、留痕、研究单元进入待助理确认、通知和群消息的说法。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const MIG = 'supabase/migrations/';
const db = new PGlite();
for (const f of readdirSync(MIG).sort()) await db.exec(readFileSync(MIG + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const NOW = '2026-12-22T20:30:00+08:00', TODAY = '2026-12-22';
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, uid, sql, p = []) => { await assert.rejects(call(uid, sql, p), re); n++; };
let seq = 0;
const user = async (name, role = 'member', rank = 'researcher') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const D = await user('虚构中心负责人', 'director', 'pi');
const V = await user('虚构研究员', 'member', 'researcher');
const insertMotion = async (o = {}) => (await q(`insert into motion(title,body,proposer_id,threshold,ballot,mtype,category,status,ref_kind,ref_id,note)
values($1,$2,$3,$4,'open',$5,$6,$7,$8,$9,$10) returning id`, [o.title || '虚构议案', o.body || '虚构议案：仅用于回归测试', o.proposer || D, o.threshold || 'majority', o.mtype || 'main', o.category || 'other', o.status || 'seconded', o.ref_kind || null, o.ref_id || null, o.note || null]))[0].id;
const T = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-DP-T','虚构课题',$1,'big',true,false,'project') returning id", [V])).id;
const U = (await one("insert into project(code,name,owner_id,layer,active,proposed,parent_id,applied_at,parent_ok_at) values('DEMO-DP-U','虚构研究单元',$1,'paper',true,true,$2,now(),now()) returning id", [V, T])).id;

const motion = (id) => one('select * from motion where id=$1', [id]);
const pass = (uid, id, note = null) => call(uid, 'select motion_director_pass($1,$2)', [id, note]);

// 一、只有中心负责人看得到按钮、办得了
const m1 = await insertMotion({ title: '虚构议题一', status: 'voting', proposer: V });
await q("update motion set online=true, vote_until=now()+interval '1 day', vote_open_at=now() where id=$1", [m1]);
assert.equal((await call(D, 'select can_director_pass c from api.council_motion where id=$1', [m1]))[0].c, true); n++;
assert.equal((await call(V, 'select can_director_pass c from api.council_motion where id=$1', [m1]))[0].c, false); n++;
await raises(/由中心负责人/, V, 'select motion_director_pass($1,$2)', [m1, '无权']);
await raises(/由中心负责人/, null, 'select motion_director_pass($1,$2)', [m1, '无权']);
assert.equal((await motion(m1)).status, 'voting'); n++;

// 二、字段、留痕、通知
await pass(D, m1, '虚构说明');
let r = await motion(m1);
assert.deepEqual([r.status, r.threshold, r.meeting_id, r.vote_until, r.veto_until, r.direct_pass, r.decided_note], ['effective', 'majority', null, null, null, true, '虚构说明']); n++;
assert.ok(r.decided_at && r.effective_at); n++;
const p = await q('select state,progress,plan,by_id from motion_progress where motion_id=$1', [m1]);
assert.equal(p.length, 1); assert.equal(p[0].by_id, D); assert.match(p[0].progress, /不经表决直接通过：虚构说明/); n++;
const texts = async () => (await q("select payload->>'text' t, user_id from feishu_outbox order by id"));
let t = await texts();
assert.ok(t.some((x) => x.user_id === V && /已由中心负责人不经表决直接通过/.test(x.t)), '通知提案人'); n++;
assert.ok(t.some((x) => /已由中心负责人直接通过，即时生效，不再表决/.test(x.t)), '在表决中的告诉联席会议不用再投'); n++;
assert.ok(!t.some((x) => /表决结果/.test(x.t)), '不发表决结果'); n++;
const line = (await one('select line from council_online(null) where motion_id=$1', [m1])).line;
assert.match(line, /已生效。中心负责人不经表决直接通过/); assert.doesNotMatch(line, /同意/); n++;

// 三、只放行没有结果或在否决期内的主议题
await raises(/只能直接通过/, D, 'select motion_director_pass($1,null)', [m1]);
for (const o of [{ status: 'failed' }, { status: 'vetoed' }, { status: 'withdrawn' }, { mtype: 'inquiry', status: 'proposed' }, { mtype: 'amend', status: 'seconded' }])
  await raises(/只能直接通过/, D, 'select motion_director_pass($1,null)', [await insertMotion({ title: '虚构不适用', ...o })]);
for (const status of ['proposed', 'passed']) { const id = await insertMotion({ title: '虚构' + status, status }); await pass(D, id); assert.equal((await motion(id)).status, 'effective'); n++; }

// 四、研究单元：进入待助理确认，不当即成立；说法不写表决通过
const A = await user('虚构助理', 'finance', 'researcher');
const mU = await insertMotion({ title: '虚构单元申请', status: 'voting', threshold: 'abs_majority', category: 'unit', ref_kind: 'unit', ref_id: U });
await pass(D, mU);
const up = await one('select proposed,checked_at,meeting_on from project where id=$1', [U]);
assert.equal(up.proposed, true, '待助理确认'); assert.equal(up.checked_at, null); assert.ok(up.meeting_on); n++;
t = (await texts()).filter((x) => /虚构研究单元/.test(x.t));
assert.ok(t.some((x) => x.user_id === V && /待登记日由助理确认成立/.test(x.t))); assert.ok(!t.some((x) => /表决通过|决议生效：/.test(x.t)), JSON.stringify(t)); n++;

console.log(`director-pass: ${n} 项通过`);
