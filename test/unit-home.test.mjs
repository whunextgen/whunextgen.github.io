// 研究单元主页（web/src/native/unit/UnitPage.tsx）：不新增后端，取现有视图。这里核对两件事：
// 一、页面按 project_id 筛的视图都有这一列，且都在 Worker 的视图白名单里（MCP read_view 也就读得到）；
// 二、「用了课题多少元」：合计（unit_exec）全中心可见，逐笔（request）照旧只给申请人、负责人等，旁人看不到。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));

// ---------- 一、页面用到的视图 ----------
const page = readFileSync('web/src/native/unit/UnitPage.tsx', 'utf8');
const worker = readFileSync('worker/src/index.ts', 'utf8');
const whitelist = worker.slice(worker.indexOf('export const VIEWS'), worker.indexOf(']);', worker.indexOf('export const VIEWS')));
const used = [...page.matchAll(/\[\s*'([a-z_]+)',\s*(f|\{ id \}|\{ unit_id: id \})\s*\]/g)].map((m) => [m[1], m[2] === 'f' ? 'project_id' : m[2] === '{ id }' ? 'id' : 'unit_id']);   // 设备按在用的研究单元筛（0302）
assert.ok(used.length >= 15, `页面里按研究单元筛的视图只认出 ${used.length} 个`); n++;
const cols = new Set((await q("select table_name || '.' || column_name as c from information_schema.columns where table_schema = 'api'")).map((r) => r.c));
for (const [v, col] of used) {
  assert.ok(cols.has(`${v}.${col}`), `api.${v} 没有 ${col} 列，页面筛不出来`); n++;
  assert.ok(whitelist.includes(`'${v}'`), `${v} 不在 Worker 的 VIEWS 里`); n++;
}

// ---------- 二、用了课题多少元 ----------
const userAccount = async (name, role = 'member') => (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const TO = await user('虚构课题负责人'), P = await user('虚构单元负责人'), A = await user('虚构成员甲'), X = await user('虚构旁人');
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-H','虚构课题',$1,'big',true,false,'project') returning id", [TO]))[0].id;
const unit = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at) values('DEMO-H-01','虚构研究单元',$1,'paper',$2,true,false,'project','2026-11-20') returning id", [P, topic]))[0].id;
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [unit, A]);
// 预算行在课题上；经费卡、科目、支出类型与此无关，外键先放开，只造出两笔记在研究单元名下的支出申请
await db.exec("set session_replication_role = replica");
const budget = (await q("insert into project_budget(year,project_id,status) values(2027,$1,'submitted') returning id", [topic]))[0].id;
const line = (await q("insert into project_budget_line(budget_id,category_id,purpose,fixed) values($1,gen_random_uuid(),'虚构预算行',10000) returning id", [budget]))[0].id;
const req = (by, amount, status) => q("insert into expense_request(card_id,subject_id,expense_type_id,title,amount,eta_date,status,requested_by,project_id,budget_line_id) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'虚构支出',$1,'2027-01-10',$2,$3,$4,$5)", [amount, status, by, unit, line]);
await req(A, 1000, 'committed');
await req(P, 500, 'pending');
await db.exec("set session_replication_role = origin");

const total = async (uid) => (await call(uid, 'select n, used from api.unit_exec where project_id = $1', [unit])).map((r) => [r.n, Number(r.used)]);
assert.deepEqual(await total(X), [[2, 1500]]); n++;       // 合计全中心可见，与课题页「研究单元」一节同一口径
assert.deepEqual(await total(A), [[2, 1500]]); n++;
const items = async (uid) => (await call(uid, 'select amount from api.request where project_id = $1 order by amount', [unit])).map((r) => Number(r.amount));
assert.deepEqual(await items(X), []); n++;                // 旁人看不到逐笔
assert.deepEqual(await items(A), [1000]); n++;            // 名单里的成员只看到本人提的
assert.deepEqual(await items(P), [500, 1000]); n++;       // 研究单元负责人看全部
assert.deepEqual(await items(null), []); n++;             // 未登录
assert.deepEqual(await call(null, 'select n from api.unit_exec where project_id = $1', [unit]), []); n++;

// 研究单元的页面数据：旁人也读得到研究单元本身（课题全公开），并能认出是研究单元
const pv = (await call(X, 'select layer, seen, unit_status, parent_id from api.project where id = $1', [unit]))[0];
assert.deepEqual(pv, { layer: 'paper', seen: true, unit_status: 'active', parent_id: topic }); n++;

console.log(`unit-home：${n} 项断言全部通过`);
