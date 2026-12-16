// 毕业论文研究单元不受成长路径身份和数量限制（0635，议题 #327）。只用虚构数据。核对：
//   一、Intern 身份的在读硕士：普通研究单元照旧提不了，毕业论文研究单元可以提，提交后即标记为毕业论文研究单元；
//   二、已负责两个研究单元的 Assistant（在读博士）：普通的第三个照旧被挡，毕业论文研究单元可以再提一个；
//       有了毕业论文研究单元以后，Assistant 的两个上限不把它算进去；
//   三、非在读硕士、博士不能走这个入口；每人只能有一个毕业论文研究单元；
//   四、入口用过之后，同一会话里的普通申请照旧受身份限制（事务内标志不外溢）。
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
const user = async (name, kind, rank = 'intern', role = 'member') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind,rank) values($1,$2,'active',$3,$4)", [name, id, kind, rank]);
  return id;
};
const T = await user('虚构课题负责人', 'teacher', 'researcher');
const MI = await user('虚构硕士RI', 'master', 'intern');       // 成长路径身份为 Intern
const PA = await user('虚构博士RA', 'phd', 'assistant');       // Assistant，已负责两个研究单元
const RA = await user('虚构非学生RA', 'ra', 'assistant');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [T])).id;
const mk = async (code, owner) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,applied_at) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-20','2026-11-20') returning id", [code, owner, topic])).id;
await mk('DEMO-T-01', PA); await mk('DEMO-T-02', PA);
const NOTE = '虚构说明：研究内容和拟使用的经费、资源';
const pu = (uid, name) => call(uid, 'select propose_unit(null,$1,$2,null,null,$3,null) v', [topic, name, NOTE]);
const pt = (uid, name) => call(uid, 'select propose_thesis_unit($1,$2,null,null,$3,null) v', [topic, name, NOTE]);

// ---------- 一、Intern 身份的在读硕士 ----------
await raises(/及以上身份提出和负责/, () => pu(MI, '虚构普通研究单元'));
const u1 = (await pt(MI, '虚构硕士毕业论文'))[0].v;
const r1 = await one('select thesis, proposed, owner_id, layer from project where id = $1', [u1]);
assert.equal(r1.thesis, true, '提交后即标记为毕业论文研究单元'); n++;
assert.equal(r1.proposed, true, '照旧是申请，待课题负责人同意、联席会议成立'); n++;
assert.equal(r1.owner_id, MI); n++;
assert.ok((await q('select 1 from project_member m join person pr on pr.id = m.person_id where m.project_id = $1 and pr.user_id = $2', [u1, T])).length, '硕士的默认合作者照 0614 补上'); n++;
await raises(/每人只能有一个/, () => pt(MI, '虚构硕士第二个毕业论文'));

// ---------- 四、标志不外溢：同一会话里的普通申请照旧受身份限制 ----------
await raises(/及以上身份提出和负责/, () => pu(MI, '虚构普通研究单元乙'));

// ---------- 二、已负责两个研究单元的 Assistant ----------
await raises(/不超过两个/, () => pu(PA, '虚构第三个普通研究单元'));
const u2 = (await pt(PA, '虚构博士毕业论文'))[0].v;
assert.equal((await one('select thesis from project where id = $1', [u2])).thesis, true); n++;
// 毕业论文研究单元不占两个上限：两个普通的仍满，第三个普通的照旧被挡
await raises(/不超过两个/, () => pu(PA, '虚构第三个普通研究单元乙'));
// 结束一个普通的以后，可以再提一个普通的（毕业论文研究单元不算进上限）
await q("update project set active = false where code = 'DEMO-T-02'");
const u3 = (await pu(PA, '虚构普通研究单元丙'))[0].v;
assert.ok(u3, '两个上限只数普通研究单元'); n++;

// ---------- 三、非在读硕士、博士不能走这个入口 ----------
await raises(/在读硕士、博士研究生本人申请/, () => pt(RA, '虚构非学生毕业论文'));
await raises(/在读硕士、博士研究生本人申请/, () => pt(T, '虚构教师毕业论文'));

console.log(`thesis-unit-exempt: ${n} 项通过`);
