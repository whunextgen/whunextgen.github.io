// 毕业论文总览（0660，原 0650）：只读视图，中心负责人和有人员维护权限的人看全体在读硕士、博士的毕业论文进度。只用虚构数据。核对：
//   一、权限：普通成员看不到任何行；有 people.manage 权限的成员和中心负责人看得到；
//   二、对象口径：app_user.kind 为 phd 或 master、账号在用、人员档案在岗；教师、RA 不在列表；
//   三、五种状态各一例：未建、申请中、已建未绑 Aldine、已绑未交阶段稿、已交阶段稿；
//   四、课题去重：所在课题按 topic_member_effective（0652）推导，人只经研究单元进课题（0653）；
//       负责一个研究单元、又在同一课题下另一个研究单元名单里的，课题只列一次。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-18',false), set_config('app.now','2026-12-18T10:00:00+08:00',false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '']);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const user = async (name, kind, role = 'member') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind) values($1,$2,'active',$3)", [name, id, kind]);
  return id;
};
const D = await user('虚构中心负责人', 'teacher', 'director');
const T = await user('虚构课题负责人', 'teacher');
const R = await user('虚构研究助理', 'ra');
const M0 = await user('虚构硕士未建', 'master');
const M1 = await user('虚构硕士申请中', 'master');
const P1 = await user('虚构博士未绑', 'phd');
const P2 = await user('虚构博士已绑未交', 'phd');
const P3 = await user('虚构博士已交', 'phd');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [T])).id;
const mk = async (code, owner, { proposed = false, thesis = false, aldine = null } = {}) =>
  (await one(`insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,applied_at,thesis,thesis_at,aldine_project_id)
     values($1,$1,$2,'paper',$3,true,$4,'project','2026-11-20',now(),$5,case when $5 then now() end,$6) returning id`,
     [code, owner, topic, proposed, thesis, aldine])).id;

// M0 未建：没有毕业论文研究单元；负责一个普通研究单元，又在同一课题下另一个研究单元（P1 的）名单里，用于「课题去重」
await mk('DEMO-T-00', M0);
// M1 申请中（proposed 即申请中）；P1 已建未绑；P2 已绑未交；P3 已交
await mk('DEMO-T-01', M1, { proposed: true, thesis: true });
const u2 = await mk('DEMO-T-02', P1, { thesis: true });
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-12-01')", [u2, M0]);
await mk('DEMO-T-03', P2, { thesis: true, aldine: 'abcd1234' });
const u4 = await mk('DEMO-T-04', P3, { thesis: true, aldine: 'wxyz5678' });
await q("insert into snapshot(project_id,period_start,seq,link,submitted_by,submitted_at) values($1,'2026-12-07',1,'https://example.com/demo',$2,'2026-12-16T09:00:00+08:00')", [u4, P3]);

// ---------- 一、权限 ----------
assert.equal((await call(M0, 'select count(*)::int c from api.thesis_overview'))[0].c, 0, '普通成员看不到任何行'); n++;
const HR = await user('虚构人事', 'teacher');
await q("insert into rbac_grant(user_id,role_id,from_date) values($1,(select id from rbac_role where code='hr'),'2026-12-01')", [HR]);
assert.equal((await call(HR, 'select count(*)::int c from api.thesis_overview'))[0].c, 5, '有 people.manage 权限的成员看得到'); n++;

// ---------- 二、对象口径与五、状态 ----------
const rows = await call(D, 'select user_id, kind, status, topics, aldine_bound, unit_status, last_snapshot_at from api.thesis_overview');
assert.deepEqual(new Set(rows.map((r) => r.user_id)), new Set([M0, M1, P1, P2, P3]), '只列在读硕士、博士'); n++;
assert.ok(!rows.some((r) => r.user_id === T || r.user_id === R), '教师、RA 不在列表'); n++;
const st = Object.fromEntries(rows.map((r) => [r.user_id, r.status]));
assert.equal(st[M0], 'none'); assert.equal(st[M1], 'applying'); assert.equal(st[P1], 'built'); assert.equal(st[P2], 'bound'); assert.equal(st[P3], 'draft'); n++;
// 毕业论文研究单元的列：申请中/进行中、已绑 Aldine、最近一次阶段稿日期
const byId = Object.fromEntries(rows.map((r) => [r.user_id, r]));
assert.equal(byId[M1].unit_status, 'applying'); n++;
assert.equal(byId[P3].aldine_bound, true); assert.ok(byId[P3].last_snapshot_at, '已交阶段稿有日期'); n++;
assert.equal(byId[P1].aldine_bound, false, '未绑 Aldine'); n++;

// ---------- 四、课题去重 ----------
assert.deepEqual(rows.find((r) => r.user_id === M0).topics, ['虚构课题'], '所在课题去重'); n++;
// 申请中的研究单元不带人进课题（0652：有效研究单元不含申请中的）
assert.deepEqual(rows.find((r) => r.user_id === M1).topics, [], '申请中的研究单元不算进课题'); n++;
assert.deepEqual(rows.find((r) => r.user_id === P1).topics, ['虚构课题'], '研究单元负责人算进所挂课题'); n++;

// ---------- 六、研究目录和人员档案（#397，0681） ----------
const tu = Object.fromEntries((await call(M0, 'select code, aldine_bound, last_snapshot_at from api.thesis_unit')).map((r) => [r.code, r]));
assert.deepEqual(Object.keys(tu).sort(), ['DEMO-T-01', 'DEMO-T-02', 'DEMO-T-03', 'DEMO-T-04'], '研究目录「毕业论文」筛选：成员都看得到毕业论文研究单元，普通研究单元不列'); n++;
assert.deepEqual([tu['DEMO-T-02'].aldine_bound, tu['DEMO-T-03'].aldine_bound, tu['DEMO-T-03'].last_snapshot_at], [false, true, null], '是否绑定 Aldine、还没交稿'); n++;
assert.ok(tu['DEMO-T-04'].last_snapshot_at, '最近一次阶段稿'); n++;
assert.equal((await call(null, 'select count(*)::int c from api.thesis_unit'))[0].c, 0, '未登录看不到'); n++;
const web = (f) => readFileSync('web/src/' + f, 'utf8');
assert.ok(web('main.tsx').includes("if (seg === 'thesis-overview') return '/research/thesis'"), '旧地址跳到研究目录的筛选'); n++;
assert.ok(!web('nav.ts').includes('thesis-overview'), '边栏不再有毕业论文总览'); n++;
assert.ok(web('native/research/ResearchPage.tsx').includes("['thesis', t('毕业论文')]"), '研究目录有「毕业论文」筛选'); n++;
assert.ok(/me\.role === 'director' \|\| can\(me, 'people\.manage'\)/.test(web('pages/People.tsx')) && web('pages/People.tsx').includes("thesis: ['thesis_overview']"), '人员档案的「毕业论文」列只给中心负责人和管人员的人取数'); n++;

console.log(`thesis-overview: ${n} 项通过`);
