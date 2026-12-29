// 研究单元的申请随时可以办理（0774；毕业论文研究单元自 0657 起）。只用虚构数据。核对：
//   一、提交即送中心负责人决定，不要课题负责人同意，不等登记日；二、毕业论文研究单元一样；三、0774 可以重跑。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-16',false), set_config('app.now','2026-12-16T10:00:00+08:00',false), set_config('app.role_cache','',false)", [uid || '']);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, kind, rank = 'assistant') => {
  const id = (await one("insert into app_user(name,role,kind,feishu_open_id) values($1,'member',$2,$3) returning id", [name, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind,rank) values($1,$2,'active',$3,$4)", [name, id, kind, rank]);
  return id;
};
const T = await user('虚构课题负责人', 'teacher', 'researcher');
const P = await user('虚构博士', 'phd');
const R = await user('虚构RA', 'ra');
await user('虚构研究员甲', 'teacher', 'researcher'); await user('虚构研究员乙', 'teacher', 'pi'); await user('虚构研究员丙', 'teacher', 'researcher');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [T])).id;
const NOTE = '虚构说明：研究内容和拟使用的经费、资源';
const apply = async (uid, name) => (await call(uid, 'select propose_unit(null,$1,$2,null,null,$3,null) v', [topic, name, NOTE]))[0].v;
assert.equal((await one("select is_register_day() v")).v, false, '12-16 不是登记日'); n++;

// ---------- 一、普通研究单元：不是登记日，提交即送中心负责人，退回、成立都可以 ----------
const D = (await one("insert into app_user(name,role,kind,feishu_open_id) values('虚构中心负责人','director','teacher','demo-dir') returning id")).id;
const at = async (id) => (await one('select parent_ok_at v from project where id = $1', [id])).v;
const plain = await apply(R, '虚构普通研究单元');
assert.ok(await at(plain), '提交即送中心负责人决定'); n++;
assert.equal((await q("select 1 from feishu_outbox where payload->>'text' like '研究单元申请待同意%'")).length, 0, '不发待同意的通知'); n++;
await raises(/不再需要课题负责人同意/, () => call(T, 'select approve_unit($1)', [plain]));
await raises(/由中心负责人决定/, () => call(T, "select return_unit($1, '虚构原因')", [plain]));
await call(D, "select return_unit($1, '虚构原因')", [plain]);
assert.equal(await at(plain), null, '退回后等申请人修改'); n++;
await call(R, 'select propose_unit($1,$2,$3,null,null,$4,null)', [plain, topic, '虚构普通研究单元', NOTE]);
assert.ok(await at(plain), '改好再提交，又直接送中心负责人'); n++;
await call(D, 'select confirm_unit($1)', [plain]);
assert.equal((await one('select proposed v from project where id = $1', [plain])).v, false, '不是登记日也可以成立'); n++;

// ---------- 二、毕业论文研究单元一样 ----------
const th = await apply(P, '虚构长文本推理的错误传播机制');
await call(P, 'select set_unit_thesis($1,true)', [th]);
await call(D, 'select confirm_unit($1)', [th]);
assert.equal((await one('select proposed v from project where id = $1', [th])).v, false); n++;

// ---------- 三、重跑：还在等课题负责人同意的直接送交，退回的不动 ----------
const w = await apply(R, '虚构低资源方言语音识别的数据增强'), b = await apply(P, '虚构跨语种摘要的事实一致性');
await q('update project set parent_ok_at = null where id = $1', [w]);
await call(D, "select return_unit($1, '虚构原因')", [b]);
await db.exec(readFileSync('supabase/migrations/0774_unit_any_day.sql', 'utf8'));
assert.ok(await at(w)); n++;
assert.equal(await at(b), null); n++;
assert.ok((await call(D, "select 1 from api.center_decision where kind='unit' and ref_id=$1 and status='open' and ready", [w])).length === 1, '进了中心负责人的待决定'); n++;
assert.ok(!/研究单元申请/.test((await one("select prosrc v from pg_proc where proname = 'group_digest_tick'")).v)); n++;
assert.equal((await one("select active v from director_task where code = 'duty_unit_consent'")).v, false); n++;
console.log(`thesis-unit-any-day: ${n} 项通过`);
