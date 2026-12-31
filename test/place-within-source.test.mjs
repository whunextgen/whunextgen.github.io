// 核算时只能放到已列入年度总预算的项目，且不超过本年度可用（0806）。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; };
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec(readFileSync('supabase/migrations/0806_place_within_source.sql', 'utf8'));   // 可重复跑
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); } };
const no = async (what, re, sql, p = []) => { let e = null; try { await as(F, sql, p); } catch (x) { e = x; } assert.ok(e, `${what}：应当报错`); assert.match(e.message, re, `${what}：${e.message}`); n++; };
await q("select set_config('app.today', '2026-12-31', false)");
const F = (await one("insert into app_user(name,role,feishu_open_id) values('虚构财务','finance','ou_x') returning id")).id;
await q("insert into person(name,user_id,status) values('虚构财务',$1,'active')", [F]);
await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')"), S = await ins("insert into template_subject (template_id, code, name, sort) values ($1, 'E', '虚构业务费', 1)", [T]);
const fund = (name) => ins("insert into fund_project (name, template_id, status) values ($1, $2, 'active')", [name, T]);
const FA = await fund('虚构项目甲'), FB = await fund('虚构项目乙'), FX = await fund('虚构项目丙');   // 丙没列入
const CE = await ins("insert into budget_category (code, name) values ('ZE', '虚构材料')"), CC = await ins("insert into budget_category (code, name, coin) values ('ZC', '虚构算力', true)");
await q('insert into category_subject (category_id, subject_id) values ($1,$3), ($2,$3)', [CE, CC, S]);
await q("insert into budget_year (year, due_date, stage, plan_at, fixed_total) values (2027, '2026-11-15', 'fixed', now(), 100000)");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 30000), (2027, $2, 60000)', [FA, FB]);
const P = await ins("insert into project (code, name, layer) values ('ZP1', '虚构课题', 'big')"), B = await ins("insert into project_budget (year, project_id, status, issued_at) values (2027, $1, 'submitted', now())", [P]);
const line = (c, purpose, q1) => ins('insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, applied, fixed) values ($1,$2,$3,$4,0,0,0,$4,$4)', [B, c, purpose, q1]);
const L1 = await line(CE, '虚构甲行', 50000), L2 = await line(CE, '虚构乙行', 10000); await line(CC, '虚构算力', 1000);
const alloc = (l, fp, a) => q('insert into budget_allocation (line_id, fund_project_id, subject_id, amount) values ($1,$2,$3,$4)', [l, fp, S, a]);
await alloc(L1, FA, 50000); await alloc(L2, FX, 10000);   // 老数据：甲已超 20000，丙没列入也放了
await db.exec('set session_replication_role = origin');
const pack = (at, parts) => parts.map(([fp, amount]) => ({ ...at, fund_project_id: fp, subject_id: S, amount }));
const lines = (l, parts) => ['select place_lines(2027, $1::jsonb)', [JSON.stringify(pack({ line_id: l }, parts))]];
const placed = async () => { const r = await one('select fund_placed(2027) v'); return [FA, FB, FX].map((f) => Number(r.v[f] ?? 0)); };

await no('往没列入的项目加', /「虚构项目丙」没有列入 2027 年度总预算/, ...lines(L1, [[FA, 49000], [FX, 1000]]));
await no('已超的再加', /「虚构项目甲」本年度可用 30000\.00，这样放合计 60000\.00，超出 30000\.00/, ...lines(L2, [[FA, 10000]]));
await no('API 充值行也拦', /虚构项目丙.*没有列入/, 'select place_api_rows(2027, $1::jsonb)', [JSON.stringify(pack({ q: 1 }, [[FX, 1000]]))]);
eq(await placed(), [50000, 0, 10000], '被拦的一分都没动');
await as(F, ...lines(L1, [[FA, 45000], [FB, 5000]])); eq(await placed(), [45000, 5000, 10000], '还超着也能先挪走一部分');
await as(F, ...lines(L1, [[FA, 45000], [FB, 5000]])); eq(await placed(), [45000, 5000, 10000], '不变的照存');
await as(F, ...lines(L2, [[FB, 10000]])); eq(await placed(), [45000, 15000, 0], '从没列入的项目挪走');
await as(F, ...lines(L1, [[FB, 50000]])); eq(await placed(), [0, 60000, 0], '正好放满可以存');
await as(F, ...lines(L1, [[FA, 29000], [FB, 21000]]));
// 预算行和充值行一起存：两样都放好再查，中途不误拦；存完开关要复原
const cur = (l) => q('select line_id, fund_project_id, subject_id, amount from budget_allocation where line_id = $1', [l]), curApi = () => q('select q, fund_project_id, subject_id, amount from budget_api_place where year = 2027');
const edit = async (parts, api) => ['select place_edit(2027, $1::jsonb, $2::jsonb, $3::jsonb, $4::jsonb)', [JSON.stringify(pack({ line_id: L1 }, parts)), JSON.stringify(await cur(L1)), JSON.stringify(api ? pack({ q: 1 }, api) : []), JSON.stringify(api ? (await curApi()).concat((await curApi()).length ? [] : [{ q: 1 }]) : [])]];
await as(F, ...await edit([[FA, 29000], [FB, 21000]], [[FA, 1000]])); eq(await placed(), [30000, 31000, 0], '甲正好放满');
await no('一起存也不能超', /虚构项目甲.*超出 1000\.00/, ...await edit([[FA, 30000], [FB, 20000]], [[FA, 1000]]));
await as(F, ...await edit([[FA, 30000], [FB, 20000]], [[FB, 1000]])); eq(await placed(), [30000, 31000, 0], '充值行让出来、预算行补进去，一次存成');
await no('一起存过以后单独存照样拦', /虚构项目甲.*超出/, ...lines(L2, [[FA, 10000]]));
await db.exec('delete from budget_source where year = 2027');
await as(F, ...lines(L2, [[FX, 10000]])); eq(await placed(), [30000, 21000, 10000], '01 方案一个项目都没列的年度不查');
console.log(`place-within-source：${n} 项断言全部通过`);
