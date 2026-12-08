// 算力进中台（0190）：节点盘点整份覆盖、集群用户名本人登记与核对、研究单元的 QOS 与名单、按课题汇总卡时。只用虚构人员和虚构节点。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
let seq = 0;
const userAccount = async (name, role = 'member') => (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-29',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const view = (uid, v, where = '', p = []) => as(uid, () => q(`select * from api.${v} ${where}`, p));
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));

const own = await user('虚构负责人'), mem = await user('虚构成员'), other = await user('虚构旁人'), sync = await user('虚构同步'), dir = await user('虚构中心负责人', 'director');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='cluster'", [sync]);
const project = async (code, parent = null) => (await q('insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$1,$2,$3,$4,true,false,$5) returning id', [code, own, parent ? 'paper' : 'big', parent, 'project']))[0].id;
const topic = await project('DEMO-T'), u1 = await project('DEMO-T-01', topic), u2 = await project('DEMO-T-02', topic);
await q('insert into project_member(project_id,user_id,joined_on) values($1,$2,$3)', [u1, mem, '2026-11-01']);
await q("select set_config('app.today','2026-11-29',false)");
await q('insert into compute_grant(project_id,hours,coins,bought_by) values($1,100,100,$3),($2,40,40,$3)', [u1, u2, own]);

// ---------- 节点盘点 ----------
const nodes = [
  { name: 'demo-gpu01', partitions: ['gpu', 'debug'], gpu_model: 'A800', gpus: 8, state: 'MIXED' },
  { name: 'demo-gpu02', partitions: ['gpu'], gpu_model: 'A800', gpus: 8, state: 'IDLE' },
  { name: 'demo-gpu03', partitions: ['gpu'], gpu_model: 'A800', gpus: 8, state: 'DOWN+DRAIN' },
];
await raises(/cluster.sync/, () => call(mem, 'select report_cluster_nodes($1::text::jsonb)', [JSON.stringify(nodes)]));
await raises(/非空数组/, () => call(sync, "select report_cluster_nodes('[]'::jsonb)"));
await raises(/节点名有误/, () => call(sync, 'select report_cluster_nodes($1::text::jsonb)', [JSON.stringify([{ ...nodes[0], name: 'a b' }])]));
await raises(/节点重复/, () => call(sync, 'select report_cluster_nodes($1::text::jsonb)', [JSON.stringify([nodes[0], nodes[0]])]));
await raises(/卡数有误/, () => call(sync, 'select report_cluster_nodes($1::text::jsonb)', [JSON.stringify([{ ...nodes[0], gpus: 100 }])]));
await raises(/状态有误/, () => call(sync, 'select report_cluster_nodes($1::text::jsonb)', [JSON.stringify([{ ...nodes[0], state: ' ' }])]));
await raises(/分区名有误/, () => call(sync, 'select report_cluster_nodes($1::text::jsonb)', [JSON.stringify([{ ...nodes[0], partitions: ['gpu;rm'] }])]));
assert.equal((await call(sync, 'select report_cluster_nodes($1::text::jsonb) n', [JSON.stringify(nodes)]))[0].n, 3); n++;
let nv = await view(mem, 'cluster_node', 'order by name');
assert.deepEqual(nv.map((x) => [x.name, x.gpus, x.usable]), [['demo-gpu01', 8, true], ['demo-gpu02', 8, true], ['demo-gpu03', 8, false]]); n++;
assert.deepEqual(nv[0].partitions, ['debug', 'gpu']); n++;
// 整份覆盖：清单里没有的节点删掉，状态随之更新；中途有一项不合格的，整份不生效
await raises(/卡数有误/, () => call(sync, 'select report_cluster_nodes($1::text::jsonb)', [JSON.stringify([{ ...nodes[0], state: 'IDLE' }, { name: 'demo-gpu09', gpus: -1, state: 'IDLE' }])]));
assert.equal((await view(mem, 'cluster_node')).length, 3); n++;
await call(sync, 'select report_cluster_nodes($1::text::jsonb)', [JSON.stringify([{ ...nodes[0], state: 'IDLE' }, { ...nodes[2], state: 'IDLE' }])]);
nv = await view(mem, 'cluster_node', 'order by name');
assert.deepEqual(nv.map((x) => [x.name, x.state, x.usable]), [['demo-gpu01', 'IDLE', true], ['demo-gpu03', 'IDLE', true]]); n++;
assert.equal((await view(null, 'cluster_node')).length, 0); n++;
for (const [s, ok] of [['ALLOCATED', true], ['COMPLETING', true], ['MIXED+DRAIN', false], ['MAINT', false], ['UNKNOWN', false], ['IDLE+NOT_RESPONDING', false], ['POWERED_DOWN', false], ['FAIL', false]]) {
  assert.equal((await q('select cluster_node_usable($1) v', [s]))[0].v, ok, s); n++;
}

// ---------- 集群用户名：本人登记，集群一侧核对后生效 ----------
await raises(/格式有误/, () => call(mem, "select set_cluster_account('Demo User')"));
await raises(/格式有误/, () => call(mem, "select set_cluster_account('1demo')"));
await call(mem, "select set_cluster_account('  Demo_mem ')");
let ca = await view(mem, 'cluster_account');
assert.deepEqual(ca.map((x) => [x.username, x.status]), [['demo_mem', 'pending']]); n++;
assert.equal((await view(other, 'cluster_account')).length, 0, '别人看不到我的登记'); n++;
assert.equal((await view(sync, 'cluster_account')).length, 1, '集群同步的使用人看得到全部'); n++;
// 别人不能登记同一个用户名
await raises(/已有其他成员登记/, () => call(other, "select set_cluster_account('demo_mem')"));
// 核对前不进名单
let cq = (await view(mem, 'cluster_quota', 'where project_id = $1', [u1]))[0];
assert.equal(cq.qos, 'unit_demo_t_01'); n++;
assert.equal(cq.topic_id, topic); n++;
assert.deepEqual(cq.cluster_users, []); n++;
assert.equal(cq.members.find((m) => m.user_id === mem).cluster_user, null); n++;
// 核对：只有集群同步能核对；用户名对不上的不算；未通过须写原因
await raises(/cluster.sync/, () => call(mem, "select check_cluster_account($1, 'demo_mem', true, null)", [mem]));
await raises(/已改了用户名/, () => call(sync, "select check_cluster_account($1, 'demo_old', true, null)", [mem]));
await raises(/写明原因/, () => call(sync, "select check_cluster_account($1, 'demo_mem', false, null)", [mem]));
await call(sync, "select check_cluster_account($1, 'demo_mem', true, null)", [mem]);
cq = (await view(mem, 'cluster_quota', 'where project_id = $1', [u1]))[0];
assert.deepEqual(cq.cluster_users, ['demo_mem']); n++;
assert.equal(cq.members.find((m) => m.user_id === mem).cluster_user, 'demo_mem'); n++;
assert.deepEqual((await view(mem, 'cluster_quota', 'where project_id = $1', [u2]))[0].cluster_users, [], '不在名单的研究单元不挂'); n++;
// 通过时通知本人；每天复核结果不变不再通知
const notes = async (uid) => (await q("select payload->>'text' t from feishu_outbox where user_id = $1 order by created_at", [uid])).map((x) => x.t);
assert.equal((await notes(mem)).filter((t) => t.includes('demo_mem') && t.includes('核对通过')).length, 1); n++;
await q('delete from feishu_outbox');
await call(sync, "select check_cluster_account($1, 'demo_mem', true, null)", [mem]);
assert.equal((await notes(mem)).length, 0); n++;
// 原样重报不重置；改用户名要重新核对，退出名单
await call(mem, "select set_cluster_account('demo_mem')");
assert.equal((await view(mem, 'cluster_account'))[0].status, 'ok'); n++;
await call(mem, "select set_cluster_account('demo_mem2')");
assert.equal((await view(mem, 'cluster_account'))[0].status, 'pending'); n++;
assert.deepEqual((await view(mem, 'cluster_quota', 'where project_id = $1', [u1]))[0].cluster_users, []); n++;

// 误登：别人抢先登记了本人的用户名，集群管理员按未通过核对后让出，本人即可登记
await call(other, "select set_cluster_account('demo_own')");
await raises(/已有其他成员登记/, () => call(own, "select set_cluster_account('demo_own')"));
await call(sync, "select check_cluster_account($1, 'demo_own', false, '虚构：不是本人账号')", [other]);
assert.ok((await notes(other)).some((t) => t.includes('没有通过核对') && t.includes('不是本人账号'))); n++;
await call(own, "select set_cluster_account('demo_own')");
await call(sync, "select check_cluster_account($1, 'demo_own', true, null)", [own]);
// 被退回的那条不能直接再登成待核对去占名
await raises(/已有其他成员登记/, () => call(other, "select set_cluster_account('demo_own')"));
assert.deepEqual((await view(mem, 'cluster_quota', 'where project_id = $1', [u2]))[0].cluster_users, ['demo_own'], '负责人默认在名单内'); n++;
// 留空即撤销
await call(own, "select set_cluster_account('')");
assert.equal((await view(own, 'cluster_account')).length, 0); n++;
assert.deepEqual((await view(mem, 'cluster_quota', 'where project_id = $1', [u2]))[0].cluster_users, []); n++;
// 离开名单的不再挂
await call(mem, "select set_cluster_account('demo_mem')");
await call(sync, "select check_cluster_account($1, 'demo_mem', true, null)", [mem]);
assert.deepEqual((await view(mem, 'cluster_quota', 'where project_id = $1', [u1]))[0].cluster_users, ['demo_mem']); n++;
await q("update project_member set left_on = '2026-11-28' where project_id = $1 and user_id = $2", [u1, mem]);
assert.deepEqual((await view(mem, 'cluster_quota', 'where project_id = $1', [u1]))[0].cluster_users, []); n++;

// ---------- 并发上限：代币参数 gpu_cap，默认 16，中心负责人可改 ----------
assert.equal((await view(mem, 'cluster_quota', 'where project_id = $1', [u1]))[0].gpu_cap, 16); n++;
await raises(/需要权限/, () => call(mem, "select set_token_param('gpu_cap', '8'::jsonb)"));
await raises(/1 到 240 之间的整数/, () => call(dir, "select set_token_param('gpu_cap', '0'::jsonb)"));
await raises(/1 到 240 之间的整数/, () => call(dir, "select set_token_param('gpu_cap', '8.5'::jsonb)"));
await call(dir, "select set_token_param('gpu_cap', '8'::jsonb)");
assert.equal((await view(mem, 'cluster_quota', 'where project_id = $1', [u2]))[0].gpu_cap, 8); n++;
await call(dir, "select set_token_param('hours_days', '56'::jsonb)");
assert.equal((await view(mem, 'token_param', "where key = 'hours_days'"))[0].value, 56, '原有参数照常可改'); n++;

// ---------- 按课题汇总 ----------
await call(sync, "select report_cluster_usage($1, token_period('2026-11-29'::date), 30)", [u1]);
await call(sync, "select report_cluster_usage($1, token_period('2026-11-29'::date), 5)", [u2]);
const ct = await view(mem, 'cluster_topic');
assert.equal(ct.length, 1); n++;
assert.deepEqual([ct[0].topic_code, ct[0].units, Number(ct[0].granted_hours), Number(ct[0].used_hours), Number(ct[0].left_hours)], ['DEMO-T', 2, 140, 35, 105]); n++;
assert.equal((await view(null, 'cluster_topic')).length, 0); n++;

// 中心负责人也有集群同步权限（0102），可以代为核对
await call(dir, "select check_cluster_account($1, 'demo_mem', true, null)", [mem]);
n++;

console.log(`cluster: ${n} assertions passed`); await db.close();
