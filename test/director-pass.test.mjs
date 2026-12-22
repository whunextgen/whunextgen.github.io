// 406：中心负责人不经表决直接通过议案；网页、MCP、REST 共用白名单；研究单元保留「通过即成立」
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const MIG = 'supabase/migrations/', OURS = readdirSync(MIG).sort().find((f) => /_director_pass\.sql$/.test(f));
const db = new PGlite();
for (const f of readdirSync(MIG).sort()) { if (f >= OURS) break; await db.exec(readFileSync(MIG + f, 'utf8')); }
await db.exec(readFileSync(MIG + OURS, 'utf8'));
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
const T = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-DP-T','虚构课题',$1,'big',true,false,'project') returning id", [V])).id;
const U = (await q("insert into project(code,name,owner_id,layer,active,proposed,parent_id,applied_at,parent_ok_at) values('DEMO-DP-U','虚构研究单元',$1,'paper',true,true,$2,now(),now()) returning id", [V, T])).id;

// 一、视图只给 Director 显示按钮，且调用必须本人是 Director
const m1 = await insertMotion({ title: '普通议案直接通过', status: 'seconded' });
assert.equal((await call(D, 'select can_director_pass from api.council_motion where id=$1', [m1.id]))[0].can_director_pass, true); n++;
assert.equal((await call(V, 'select can_director_pass from api.council_motion where id=$1', [m1.id]))[0].can_director_pass, false); n++;
await raises(/中心负责人/, V, 'select motion_director_pass($1,$2)', [m1.id, '无权']);

// 二、Director 直接通过：保留 majority 口径，字段、留痕和说明都落到议案
await call(D, 'select motion_director_pass($1,$2)', [m1.id, '直接通过说明']);
const r = await one('select status,threshold,decided_at,effective_at,meeting_id,vote_until,veto_until,note,decided_note,direct_pass from motion where id=$1', [m1.id]);
assert.equal(r.status, 'effective'); n++;
assert.equal(r.threshold, 'majority'); n++;
assert.ok(r.decided_at && r.effective_at); n++;
assert.equal(r.meeting_id, null); n++;
assert.equal(r.vote_until, null); n++;
assert.equal(r.veto_until, null); n++;
assert.equal(r.note, '直接通过说明'); n++;
assert.equal(r.decided_note, '直接通过说明'); n++;
assert.equal(r.direct_pass, true); n++;
const p = await one('select state,progress,plan,by_id from motion_progress where motion_id=$1 order by at desc limit 1', [m1.id]);
assert.equal(p.state, 'done'); n++;
assert.match(p.progress, /中心负责人不经表决直接通过/); n++;
assert.equal(p.plan, null); n++;
assert.equal(p.by_id, D); n++;

// 三、只放行待办理的 main 议案
const mEff = await insertMotion({ title: '已生效议案', status: 'effective' });
await raises(/待办理/, D, 'select motion_director_pass($1,null)', [mEff]);
const mInq = await insertMotion({ title: '过问议案', mtype: 'inquiry', status: 'proposed' });
await raises(/待办理/, D, 'select motion_director_pass($1,null)', [mInq]);

// 四、研究单元直接通过仍然通过即成立，不回到待助理确认
const mU = await insertMotion({ title: '研究单元直接通过', status: 'seconded', threshold: 'abs_majority', category: 'unit', ref_kind: 'unit', ref_id: U });
await call(D, 'select motion_director_pass($1,null)', [mU]);
const ur = await one('select status,threshold,direct_pass from motion where id=$1', [mU]);
assert.equal(ur.status, 'effective'); n++;
assert.equal(ur.threshold, 'majority'); n++;
assert.equal(ur.direct_pass, true); n++;
const up = await one('select proposed,checked_at from project where id=$1', [U]);
assert.equal(up.proposed, false); n++;
assert.ok(up.checked_at); n++;

console.log(`director-pass: ${n} 项通过`);
