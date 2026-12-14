// 研究单元标记为「毕业论文」与毕业论文总览（0619）。只用虚构数据
//   一、只有负责人本人是在读硕士或博士研究生时才能标；每人只能有一个
//   二、立项申请时可以选，成立后负责人、中心负责人、人事岗可以改
//   三、总览只有中心负责人和有人员维护权限的人看得到，状态按未建 / 已建未绑 Aldine / 已绑未交阶段稿 / 已交算
//   四、本人待办：建好并标记后消失
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));

const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const today = '2026-12-07';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.role_cache','',false)", [uid || '', today]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const userAccount = async (name, role = 'member') => (await q('insert into app_user(name,role,active) values($1,$2,true) returning id', [name, role]))[0].id;
// 账号一律有人员档案；身份、状态、职级按用例给
const user = async (name, role = 'member', kind = 'ra', status = 'active', rank = 'researcher') => {
  const id = await userAccount(name, role);
  await q('insert into person(name,user_id,kind,status,rank,joined_on) values($1,$2,$3,$4,$5,$6)', [name, id, kind, status, rank, '2026-09-01']);
  return id;
};

const D = await user('虚构中心负责人', 'director', 'teacher');
const H = await user('虚构人事', 'member', 'teacher');
// 人事岗：基本角色是成员，另授「人事劳务」角色（有 people.manage）
await q("insert into rbac_grant (user_id, role_id, from_date) select $1, id, '2026-01-01' from rbac_role where code = 'hr'", [H]);
const T = await user('虚构老师', 'member', 'teacher');
const S1 = await user('虚构硕士生', 'member', 'master');
const S2 = await user('虚构博士生', 'member', 'phd');
const S3 = await user('虚构已离校硕士', 'member', 'master', 'left');
const M = await user('虚构旁人', 'member', 'ra');

const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [T]))[0].id;
const mk = async (code, owner) => (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-20') returning id", [code, owner, topic]))[0].id;

const uS1 = await mk('DEMO-T-01', S1);
const uS1b = await mk('DEMO-T-02', S1);
const uS2 = await mk('DEMO-T-03', S2);
const uT = await mk('DEMO-T-04', T);
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [uS2, S2]);
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [uS1, M]);

const thesis = (uid, u, v) => call(uid, 'select set_unit_thesis($1,$2)', [u, v]);
const th = async (id) => (await q('select thesis from project where id = $1', [id]))[0].thesis;

// ---------- 一、只有负责人本人是在读硕士或博士时才能标 ----------
await raises(/只有负责人本人是在读硕士或博士研究生/, () => thesis(T, uT, 'phd'));            // 负责人是老师
await raises(/只有负责人本人是在读硕士或博士研究生/, () => thesis(D, uT, 'master'));
await raises(/只分硕士学位论文/, () => thesis(S1, uS1, 'bachelor'));
await raises(/毕业论文的标记由研究单元负责人、中心负责人或人事岗设置/, () => thesis(M, uS1, 'master'));
await raises(/请先登录/, () => thesis(null, uS1, 'master'));
await raises(/研究单元不存在/, () => thesis(S1, topic, 'master'));

await thesis(S1, uS1, 'master');
assert.equal(await th(uS1), 'master'); n++;
// 每人只能有一个（换一个研究单元再标不行）
await raises(/每人只能有一个/, () => thesis(S1, uS1b, 'phd'));
assert.equal(await th(uS1b), null); n++;
// 中心负责人、人事岗也能改；本人能清掉
await thesis(D, uS1, 'phd');
assert.equal(await th(uS1), 'phd'); n++;
await thesis(H, uS1, 'master');
assert.equal(await th(uS1), 'master'); n++;
await thesis(S1, uS1, null);
assert.equal(await th(uS1), null); n++;
// 已结束的研究单元不再改（中心负责人除外）
await q('update project set active = false where id = $1', [uS1b]);
await raises(/研究单元已结束/, () => thesis(S1, uS1b, 'phd'));
await thesis(D, uS1b, 'phd');
assert.equal(await th(uS1b), 'phd'); n++;
await q('update project set active = true where id = $1', [uS1b]);
await thesis(D, uS1b, null);

// ---------- 二、立项申请时选 ----------
const pu = (uid, p, name, t) => call(uid, 'select propose_unit(null,$1,$2,null,null,$3,null,$4) v', [p, name, '虚构说明', t]);
await raises(/只有负责人本人是在读硕士或博士研究生/, () => pu(T, topic, '虚构老师的单元', 'phd'));
await raises(/只分硕士学位论文/, () => pu(S1, topic, '虚构硕士的单元', 'other'));
await raises(/每人只能有一个/, async () => { await thesis(S1, uS1, 'master'); await pu(S1, topic, '虚构硕士的单元', 'master'); });
await thesis(S1, uS1, null);
const newUnit = (await pu(S1, topic, '虚构学位论文单元', 'master'))[0].v;
assert.equal(await th(newUnit), 'master'); n++;
assert.equal((await q('select proposed from project where id = $1', [newUnit]))[0].proposed, true); n++;
// 不标的照旧可以提
const newUnit2 = (await pu(S2, topic, '虚构博士的另一个单元', null))[0].v;
assert.equal(await th(newUnit2), null); n++;
// 修改申请时也能改标记
await call(S2, 'select propose_unit($1,$2,$3,null,null,$4,null,$5)', [newUnit2, topic, '虚构博士的另一个单元', '虚构说明', 'phd']);
assert.equal(await th(newUnit2), 'phd'); n++;
await q('update project set thesis = null where id = $1', [newUnit]);
await q("update project set thesis = null where id = $1", [newUnit2]);

// ---------- 三、总览：只有中心负责人和人员维护权限可见，状态正确 ----------
const overview = async (uid) => call(uid, 'select person_id, name, kind, kind_label, topics, unit_id, unit_name, aldine_project, last_snapshot_on::text as last_snapshot_on, state from api.thesis_overview order by name');
assert.equal((await overview(M)).length, 0, '普通成员看不到总览'); n++;
assert.equal((await overview(S1)).length, 0, '学生本人也看不到总览'); n++;
assert.equal((await overview(null)).length, 0, '未登录看不到总览'); n++;
const od = await overview(D), oh = await overview(H);
assert.deepEqual(od.map((r) => r.name), oh.map((r) => r.name)); n++;
// 只有在读的硕士、博士：老师在册但不是学生，已离校的硕士不在
assert.deepEqual(od.map((r) => r.name).sort(), ['虚构博士生', '虚构硕士生'].sort()); n++;
const rowOf = (rows, name) => rows.find((r) => r.name === name);

// S1 已建未绑；S2 已绑未交
await thesis(S1, uS1, 'master');
await q('update project set aldine_project_id = null, aldine_main = null where id = $1', [uS1]);
await thesis(S2, uS2, 'phd');
await q("update project set aldine_project_id = 'demothesis02' where id = $1", [uS2]);
let s1 = rowOf(await overview(D), '虚构硕士生');
assert.equal(s1.kind_label, '硕士'); n++;
assert.equal(s1.state, 'unbound'); n++;
assert.equal(s1.unit_id, uS1); n++;
assert.equal(s1.last_snapshot_on, null); n++;
assert.match(s1.topics ?? '', /虚构课题/); n++;
const s2 = rowOf(await overview(D), '虚构博士生');
assert.equal(s2.kind, 'phd'); n++;
assert.equal(s2.state, 'bound'); n++;
assert.equal(s2.aldine_project, 'demothesis02'); n++;

// 交了阶段稿：已交，带最近日期
await q("insert into snapshot(project_id,period_start,seq,link,submitted_by,submitted_at) values($1,'2026-12-07',1,'https://example.com/demo',$2,'2026-12-07T10:00:00+08')", [uS1, S1]);
s1 = rowOf(await overview(D), '虚构硕士生');
assert.equal(s1.state, 'draft'); n++;
assert.equal(s1.last_snapshot_on, '2026-12-07'); n++;
await q('delete from snapshot where project_id = $1', [uS1]);

// 没有标记的研究单元：未建（申请中的不算已建）
await thesis(S1, uS1, null);
s1 = rowOf(await overview(D), '虚构硕士生');
assert.equal(s1.state, 'none'); n++;
assert.equal(s1.unit_id, null); n++;

// ---------- 四、待办：建好并标记后消失 ----------
const todoOf = async (uid) => (await call(uid, "select title, link from api.my_todo where kind = 'thesis_unit'")).length;
assert.equal(await todoOf(S1), 1); n++;
assert.equal(await todoOf(S2), 0); n++;
assert.equal(await todoOf(S3), 0, '已离校的不出现'); n++;
assert.equal(await todoOf(T), 0, '老师不出现'); n++;
const todo = (await call(S1, "select title, link from api.my_todo where kind = 'thesis_unit'"))[0];
assert.match(todo.title, /建毕业论文研究单元/); n++;
assert.equal(todo.link, '#/research/apply'); n++;
// 标记到已成立的研究单元后消失
await thesis(S1, uS1, 'master');
assert.equal(await todoOf(S1), 0); n++;
// 标记在申请中的研究单元不算建好
await q('update project set thesis = null where id = $1', [uS2]);
await q("update project set thesis = 'phd', proposed = true, applied_at = now() where id = $1", [newUnit2]);
assert.equal(await todoOf(S2), 1); n++;
await q('update project set proposed = false where id = $1', [newUnit2]);
assert.equal(await todoOf(S2), 0); n++;

// ---------- 五、api.project 带出标记和改的权限 ----------
const pv = async (uid, id) => (await call(uid, 'select thesis, can_set_thesis from api.project where id = $1', [id]))[0];
assert.deepEqual(await pv(S1, uS1), { thesis: 'master', can_set_thesis: true }); n++;
assert.deepEqual(await pv(H, uS1), { thesis: 'master', can_set_thesis: true }); n++;
assert.deepEqual(await pv(M, uS1), { thesis: 'master', can_set_thesis: false }); n++;
const ua = (await call(S2, 'select thesis from api.unit_apply where id = $1', [newUnit2]))[0];
assert.equal(ua.thesis, 'phd'); n++;

// ---------- 六、毕业论文研究单元的立项申请不受成长路径身份和数量限制 ----------
// 在读硕士、身份是 Intern（RI）：普通研究单元仍按身份拦，标为毕业论文的可以提
const S4 = await user('虚构硕士实习生', 'member', 'master', 'active', 'intern');
await raises(/Assistant 及以上/, () => pu(S4, topic, '虚构硕士实习生的普通单元', null));
const riThesis = (await pu(S4, topic, '虚构硕士实习生的学位论文单元', 'master'))[0].v;
assert.equal(await th(riThesis), 'master'); n++;
// 每人仍只能有一个毕业论文研究单元
await raises(/每人只能有一个/, () => pu(S4, topic, '虚构硕士实习生的第二个学位论文单元', 'phd'));

// 已负责两个研究单元的 Assistant（RA），仍能再申请一个毕业论文研究单元
const S5 = await user('虚构硕士助研', 'member', 'master', 'active', 'assistant');
await mk('DEMO-S5-01', S5); await mk('DEMO-S5-02', S5);
await raises(/不超过两个/, () => pu(S5, topic, '虚构硕士助研的第三个普通单元', null));
const raThesis = (await pu(S5, topic, '虚构硕士助研的学位论文单元', 'master'))[0].v;
assert.equal(await th(raThesis), 'master'); n++;

// 毕业论文不计入数量上限：一个普通单元加一个毕业论文，再申请一个普通单元仍可以，第三个普通单元不行
const S6 = await user('虚构博士助研', 'member', 'phd', 'active', 'assistant');
await mk('DEMO-S6-01', S6);
await q("update project set thesis = 'phd' where id = $1", [await mk('DEMO-S6-02', S6)]);
const s6b = (await pu(S6, topic, '虚构博士助研的第二个普通单元', null))[0].v;
assert.equal((await q('select proposed from project where id = $1', [s6b]))[0].proposed, true); n++;
await raises(/不超过两个/, () => pu(S6, topic, '虚构博士助研的第三个普通单元', null));

// 不是学生：即便身份够、也填了毕业论文，仍拦下
const R = await user('虚构研究助理', 'member', 'ra', 'active', 'intern');
await raises(/只有负责人本人是在读硕士或博士研究生/, () => pu(R, topic, '虚构研究助理的学位论文单元', 'phd'));

process.stdout.write(`thesis-unit: ${n} 项通过\n`);
