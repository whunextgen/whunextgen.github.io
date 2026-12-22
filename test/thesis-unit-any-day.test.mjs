// 毕业论文研究单元的申请随时可以办理（0657，原 0636）。只用虚构数据。核对：
//   一、不是登记日：普通研究单元的同意、退回照旧被挡；
//   二、标记为毕业论文的研究单元：不是登记日也可以同意、退回。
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
assert.equal((await call(T, "select is_register_day() v"))[0].v, false, '12-16 不是登记日'); n++;
const gate = /研究单元申请只在每期第一天办理/;

// ---------- 一、普通研究单元：照旧只在登记日 ----------
const plain = await apply(R, '虚构普通研究单元');
await raises(gate, () => call(T, 'select approve_unit($1)', [plain]));
await raises(gate, () => call(T, "select return_unit($1, '虚构原因')", [plain]));

// ---------- 二、毕业论文研究单元：随时可以 ----------
const th = await apply(P, '虚构长文本推理的错误传播机制');
await call(P, 'select set_unit_thesis($1,true)', [th]);
await call(T, 'select approve_unit($1)', [th]);
assert.ok((await one('select parent_ok_at from project where id = $1', [th])).parent_ok_at, '不是登记日也可以同意'); n++;
const th2 = await apply(R, '虚构低资源方言语音识别的数据增强');   // RA 不是学生：不能标记毕业论文，照旧受登记日限制
await raises(gate, () => call(T, 'select approve_unit($1)', [th2]));
console.log(`thesis-unit-any-day: ${n} 项通过`);
