// 资源岗直接操作（0298）：直接加卡时、直接加 API 额度、新建和删除研究单元的 key。只用虚构数据和虚构金额。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, seq = 0;
const user = async (name, role = null) => {
  const id = (await q('insert into app_user(name,feishu_open_id) values($1,$2) returning id', [name, `demo-open-${++seq}`]))[0].id;
  if (role) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, role]);
  return id;
};
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-07',false)", [uid || '']);
  await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); }
};
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const ok = (v, why) => { assert.ok(v, why); n++; };

// 人：研究单元负责人、资源岗、普通成员
const owner = await user('虚构负责人');
const staff = await user('虚构资源岗', 'resource_admin');
const member = await user('虚构成员');
const Q0 = (await q("select to_char(center_quarter('2026-12-07'::date),'YYYY-MM-DD') d"))[0].d;
await db.exec(`insert into coin_quarter(q_start,total,rate,api_rate,gpu_price) values (center_quarter('2026-12-07'::date),1000,1,1,1)`);
const [topic] = await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-R','虚构课题',$1,'big',true,false,'project') returning id", [owner]);
const [unit] = await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-R-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [owner, topic.id]);
// 研究单元的 key 开在美元计价、汇率 6.66 的接口资源上
await q("insert into resource(kind,name,unit,fx_rate,unit_key,active) values('api','虚构接口','美元',6.66,true,true)");

// ---------- 直接加卡时 ----------
await raises(/resource\.grant|需要权限/, () => call(member, "select grant_compute_hours($1,100,'补记')", [unit.id]));
await raises(/原因/, () => call(staff, 'select grant_compute_hours($1,100,null)', [unit.id]));
await raises(/大于 0/, () => call(staff, 'select grant_compute_hours($1,0,$2)', [unit.id, '补记']));
await call(staff, 'select grant_compute_hours($1,100,$2)', [unit.id, '集群维护补记']);
const g = (await q('select hours, coins, kind, note, bought_by from compute_grant where project_id=$1', [unit.id]))[0];
ok(Number(g.hours) === 100 && Number(g.coins) === 0 && g.kind === 'grant' && g.note === '集群维护补记' && g.bought_by === staff, '直接加的卡时记一笔不计名义币的 grant');
const cq = (await q('select granted_hours from api.cluster_quota where project_id=$1', [unit.id]))[0];
ok(Number(cq.granted_hours) === 100, '集群同步读到的 granted_hours 含直接加的卡时');
ok((await q('select count(*)::int c from feishu_outbox'))[0].c >= 1, '直接加卡时通知负责人');

// ---------- 直接加 API 额度 ----------
// 季度上限：1000 元 ÷ 6.66 ≈ 150.15 美元
await raises(/resource\.grant|需要权限/, () => call(member, "select grant_api_quota($1,10,'补')", [unit.id]));
await raises(/原因/, () => call(staff, 'select grant_api_quota($1,10,null)', [unit.id]));
await raises(/大于 0/, () => call(staff, 'select grant_api_quota($1,0,$2)', [unit.id, '补']));
await call(staff, 'select grant_api_quota($1,100,$2)', [unit.id, '新成员补额度']);
const a = (await q('select quota, coins, kind, note from api_grant where project_id=$1', [unit.id]))[0];
ok(Number(a.quota) === 100 && Number(a.coins) === 0 && a.kind === 'grant' && a.note === '新成员补额度', '直接加的 API 额度记一笔 coins=0 的 grant');
const aq = (await q('select bought, room from api.api_quarter where q_start=$1', [Q0]))[0];
ok(Number(aq.bought) === 100 && Number(aq.room) < 51, '直接加的额度计入本季度已兑换，剩余随之减少');
await raises(/季度上限|已换/, () => call(staff, 'select grant_api_quota($1,60,$2)', [unit.id, '再补']));

// ---------- 新建 key ----------
await raises(/secret\.manage|需要权限/, () => call(member, "select request_unit_key_op($1,'create',null)", [unit.id]));
await call(staff, "select request_unit_key_op($1,'create','新单元')", [unit.id]);
const op = (await q('select id, op, status, note from unit_key_op where project_id=$1', [unit.id]))[0];
ok(op && op.op === 'create' && op.status === 'open' && op.note === '新单元', '资源岗发起新建 key，进入待办');
await raises(/还没办完/, () => call(staff, "select request_unit_key_op($1,'create',null)", [unit.id]));
await raises(/secret\.manage|需要权限/, () => call(member, 'select finish_unit_key_op($1,true,null)', [op.id]));
await call(staff, 'select finish_unit_key_op($1,true,$2)', [op.id, '已建好']);
ok((await q('select status from unit_key_op where id=$1', [op.id]))[0].status === 'done', '红皇后办结后状态为 done');
await raises(/已经办结|待办/, () => call(staff, 'select finish_unit_key_op($1,true,null)', [op.id]));

// ---------- 删除 key ----------
await q("insert into secret(owner_kind,owner_id,cipher,hint,set_by) values('unit',$1,'demo-cipher','abcd',null)", [unit.id]);
await call(staff, 'select request_unit_key_op($1,$2,$3)', [unit.id, 'delete', '离岗停用']);
const del = (await q("select id, op, key_tail from unit_key_op where project_id=$1 and op='delete'", [unit.id]))[0];
ok(del && del.key_tail === 'abcd', '删除请求带上中台存的 key 尾号，红皇后据此在平台上认 key');
ok((await q("select count(*)::int c from secret where owner_kind='unit' and owner_id=$1", [unit.id]))[0].c === 0, '删除时清掉中台存的 key');
ok((await q('select paused from api.unit_api_key where project_id=$1', [unit.id]))[0].paused === true, '研究单元的 key 视图标出对账已暂停');
await call(staff, 'select finish_unit_key_op($1,true,$2)', [del.id, '已删除']);
await raises(/暂停|恢复/, () => call(staff, "select request_unit_key_op($1,'create',null)", [unit.id]));

// ---------- 恢复对账 ----------
await raises(/secret\.manage|需要权限/, () => call(member, 'select resume_unit_key($1)', [unit.id]));
await call(staff, 'select resume_unit_key($1)', [unit.id]);
ok((await q('select paused from api.unit_api_key where project_id=$1', [unit.id]))[0].paused === false, '恢复后不再暂停');
await raises(/没有暂停/, () => call(staff, 'select resume_unit_key($1)', [unit.id]));
await call(staff, 'select request_unit_key_op($1,$2,$3)', [unit.id, 'create', '恢复后重建']);
ok((await q("select count(*)::int c from unit_key_op where project_id=$1 and status='open'", [unit.id]))[0].c === 1, '恢复后可以再发起新建 key');

// ---------- 撤回待执行的 key 操作（0300）----------
const open2 = (await q("select id from unit_key_op where project_id=$1 and status='open'", [unit.id]))[0];
await raises(/secret\.manage|需要权限/, () => call(member, 'select cancel_unit_key_op($1)', [open2.id]));
await call(staff, 'select cancel_unit_key_op($1)', [open2.id]);
const cx = (await q('select status, result, done_by from unit_key_op where id=$1', [open2.id]))[0];
ok(cx.status === 'cancelled' && /撤回/.test(cx.result) && cx.done_by === staff, '资源岗撤回待执行的 key 操作');
await raises(/待办|办结|撤回/, () => call(staff, 'select cancel_unit_key_op($1)', [open2.id]));
await call(staff, "select request_unit_key_op($1,'create','撤回后再发')", [unit.id]);
ok((await q("select count(*)::int c from unit_key_op where project_id=$1 and status='open'", [unit.id]))[0].c === 1, '撤回后不再挡住新的操作');

// ---------- 暂停对账时不许保存 key（0300）----------
const open3 = (await q("select id from unit_key_op where project_id=$1 and status='open'", [unit.id]))[0];
await call(staff, 'select finish_unit_key_op($1,true,null)', [open3.id]);
await q("insert into secret(owner_kind,owner_id,cipher,hint,set_by) values('unit',$1,'demo-cipher','wxyz',null)", [unit.id]);
await call(staff, 'select request_unit_key_op($1,$2,$3)', [unit.id, 'delete', '暂停试试']);
await raises(/暂停|恢复/, () => call(staff, "select set_secret('unit',$1,'v1.abc.def','abcd')", [unit.id]));
ok((await q("select count(*)::int c from secret where owner_kind='unit' and owner_id=$1", [unit.id]))[0].c === 0, '暂停期间拒绝保存，中台仍没有 key');
await call(staff, 'select set_secret($1,$2,null,null)', ['unit', unit.id]);
ok(true, '暂停期间允许清除 key');

console.log(`资源岗直接操作：${n} 条断言通过`);
