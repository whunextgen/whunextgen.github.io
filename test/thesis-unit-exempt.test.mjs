// 毕业论文研究单元不受成长路径身份和数量限制（0656，原 0635，议题 #327）。只用虚构数据。核对：
//   一、Intern 身份的在读硕士：普通研究单元照旧提不了，毕业论文研究单元可以提，提交后即标记为毕业论文研究单元；
//       修改申请中的毕业论文研究单元照旧走 propose_unit，不被身份挡，标记和默认合作者都保留；
//   二、已负责两个研究单元的 Assistant（在读博士）：普通的第三个照旧被挡，毕业论文研究单元可以再提一个；
//       有了毕业论文研究单元以后，Assistant 的两个上限不把它算进去；申请中的普通研究单元照样算进上限；
//   三、非在读硕士、博士不能走这个入口；每人只能有一个毕业论文研究单元；
//   四、入口用过之后，同一会话里的普通申请照旧受身份限制（事务内标志不外溢）；
//   五、取消标记时补查：经本入口建立的，身份不够不能取消；Assistant 取消后普通研究单元超过两个的不能取消；
//       0614 原有的取消、改标（身份不够、单元不是经本入口建立的）照旧可以；换负责人后本人名下不留下这个单元。
//   六、命名规矩（0654）照旧：毕业论文研究单元用论文题目命名，名字里有「毕业论文」字样的提不了。
// 0645 起 unit_apply_min_rank 默认是 intern（Intern 也可以提普通研究单元）；这里把参数设回 assistant，核对身份豁免本身。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
await q(`insert into path_param (key, value) values ('unit_apply_min_rank', '"assistant"') on conflict (key) do update set value = excluded.value`);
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
const PB = await user('虚构博士RB', 'phd', 'assistant');       // Assistant，一个进行中、一个申请中
const MJ = await user('虚构硕士RJ', 'master', 'intern');       // Intern，名下已有一个早先的研究单元（0614 的情形）
const RA = await user('虚构非学生RA', 'ra', 'assistant');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [T])).id;
const mk = async (code, owner) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,applied_at) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-20','2026-11-20') returning id", [code, owner, topic])).id;
await mk('DEMO-T-01', PA); await mk('DEMO-T-02', PA);
const NOTE = '虚构说明：研究内容和拟使用的经费、资源';
const pu = (uid, name) => call(uid, 'select propose_unit(null,$1,$2,null,null,$3,null) v', [topic, name, NOTE]);
const pt = (uid, name) => call(uid, 'select propose_thesis_unit($1,$2,null,null,$3,null) v', [topic, name, NOTE]);
const unmark = (uid, unit) => call(uid, 'select set_unit_thesis($1,false) m', [unit]);
const hasMember = async (unit, uid) => (await q('select 1 from project_member m join person pr on pr.id = m.person_id where m.project_id = $1 and pr.user_id = $2 and m.left_on is null', [unit, uid])).length > 0;

// ---------- 一、Intern 身份的在读硕士 ----------
await raises(/及以上级别提出和负责/, () => pu(MI, '虚构普通研究单元'));
const u1 = (await pt(MI, '虚构多模态检索的鲁棒性分析'))[0].v;
const r1 = await one('select thesis, thesis_applied, proposed, owner_id, layer from project where id = $1', [u1]);
assert.equal(r1.thesis, true, '提交后即标记为毕业论文研究单元'); n++;
assert.equal(r1.thesis_applied, true, '记下是经毕业论文入口建立的'); n++;
assert.equal(r1.proposed, true, '照旧是申请，待课题负责人同意、联席会议成立'); n++;
assert.equal(r1.owner_id, MI); n++;
assert.ok(await hasMember(u1, T), '硕士的默认合作者照 0614 补上'); n++;
await raises(/每人只能有一个/, () => pt(MI, '虚构跨语言知识迁移的评测方法'));
// 修改申请中的毕业论文研究单元：走 propose_unit(id=...)，修改不查身份；标记保留，名单重排后默认合作者照旧补上
await call(MI, 'select propose_unit($1,$2,$3,null,null,$4,null) v', [u1, topic, '虚构多模态检索的鲁棒性分析与改进', NOTE]);
const r1b = await one('select name, thesis from project where id = $1', [u1]);
assert.equal(r1b.name, '虚构多模态检索的鲁棒性分析与改进', 'Intern 可以修改自己申请中的毕业论文研究单元'); n++;
assert.equal(r1b.thesis, true, '修改后仍是毕业论文研究单元'); n++;
assert.ok(await hasMember(u1, T), '修改后默认合作者照旧补上'); n++;

// ---------- 四、标志不外溢：同一会话里的普通申请照旧受身份限制 ----------
await raises(/及以上级别提出和负责/, () => pu(MI, '虚构普通研究单元乙'));

// ---------- 五（一）、经本入口建立的，身份不够不能取消标记 ----------
await raises(/须 Assistant 及以上级别负责/, () => unmark(MI, u1));
assert.equal((await one('select thesis from project where id = $1', [u1])).thesis, true, '没取消成，仍是毕业论文研究单元'); n++;
// 身份升到 Assistant 以后可以取消（此时它是本人唯一的普通研究单元，不超上限）
await q("update person set rank = 'assistant' where user_id = $1", [MI]);
assert.match((await unmark(MI, u1))[0].m, /已取消/); n++;
await q("update person set rank = 'intern' where user_id = $1", [MI]);

// ---------- 二、已负责两个研究单元的 Assistant ----------
await raises(/不超过两个/, () => pu(PA, '虚构第三个普通研究单元'));
const u2 = (await pt(PA, '虚构长文本推理的错误传播机制'))[0].v;
assert.equal((await one('select thesis from project where id = $1', [u2])).thesis, true); n++;
// 毕业论文研究单元不占两个上限：两个普通的仍满，第三个普通的照旧被挡
await raises(/不超过两个/, () => pu(PA, '虚构第三个普通研究单元乙'));
// 五（二）、两个普通的已满，取消毕业论文标记会成为第三个：不能取消
await raises(/会成为第三个/, () => unmark(PA, u2));
// 结束一个普通的以后，可以再提一个普通的（毕业论文研究单元不算进上限）
await q("update project set active = false where code = 'DEMO-T-02'");
const u3 = (await pu(PA, '虚构普通研究单元丙'))[0].v;
assert.ok(u3, '两个上限只数普通研究单元'); n++;
// 两个普通的（一个进行中、一个申请中）又满了，仍不能取消毕业论文标记
await raises(/会成为第三个/, () => unmark(PA, u2));
// 撤回申请中的那个以后，取消标记不再超上限，可以取消
await q('update project set active = false where id = $1', [u3]);
assert.match((await unmark(PA, u2))[0].m, /已取消/); n++;

// ---------- 申请中的普通研究单元照样算进两个上限 ----------
await mk('DEMO-T-PB1', PB);
await pu(PB, '虚构申请中的普通研究单元');
assert.equal((await one("select proposed from project where owner_id = $1 and name = '虚构申请中的普通研究单元'", [PB])).proposed, true); n++;
await raises(/不超过两个/, () => pu(PB, '虚构博士RB第三个'));

// ---------- 五（三）、0614 原有情形照旧：不是经本入口建立的，Intern 也可以取消、改标另一个 ----------
const mj1 = await mk('DEMO-T-MJ1', MJ);
const mj2 = await mk('DEMO-T-MJ2', MJ);
await call(MJ, 'select set_unit_thesis($1,true)', [mj1]);
assert.match((await unmark(MJ, mj1))[0].m, /已取消/, '早先的研究单元照旧可以取消'); n++;
await call(MJ, 'select set_unit_thesis($1,true)', [mj2]);
assert.equal((await one('select thesis from project where id = $1', [mj2])).thesis, true, '改标另一个'); n++;

// ---------- 五（四）、换负责人：标记随之取消，单元离开本人名下，本人不留下普通研究单元 ----------
const u4 = (await pt(MI, '虚构低资源方言语音识别的数据增强'))[0].v;
await q('update project set owner_id = $1 where id = $2', [T, u4]);
const r4 = await one('select thesis, owner_id from project where id = $1', [u4]);
assert.equal(r4.thesis, false); assert.equal(r4.owner_id, T); n++;
assert.equal((await q("select 1 from project where owner_id = $1 and id = $2", [MI, u4])).length, 0, '本人名下不再有这个单元，也就不占本人的身份和上限'); n++;

// ---------- 三、非在读硕士、博士不能走这个入口；内部判断不对外开放 ----------
await raises(/在读硕士、博士研究生本人申请/, () => pt(RA, '虚构图神经网络的可解释性度量'));
await raises(/在读硕士、博士研究生本人申请/, () => pt(T, '虚构强化学习奖励塑形的稳定性'));
await raises(/permission denied/, () => call(MI, 'select is_thesis_student($1) v', [RA]));

// ---------- 六、命名规矩照旧 ----------
await raises(/论文题目|命名规矩/, () => pt(PB, '虚构博士毕业论文'));

console.log(`thesis-unit-exempt: ${n} 项通过`);
