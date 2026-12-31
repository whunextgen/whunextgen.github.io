// 核算完成以后还能改预算（0754，财务流程表缺口 1）。只用虚构数据。
// 演练：先只跑到 0753，摆出「评定完成、全部核算完成、有一行已支出、学校下达一个都没登记」的样子，逐条确认原来每条路都走不通；
// 再在同一个库上跑 0754 起的脚本，确认：财务岗写明来源提的直接到中心负责人；调增、加一行同意后标「待补放」，不撤回核算就能放；
// 总预算、课题上限、不低于已用、另一位财务核对都还拦得住；办理中的申请不挡支出、不挡别的课题；算力行按季度申请、按季度补放。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite(), all = readdirSync('supabase/migrations').sort(), run = async (fs) => { for (const f of fs) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8')); };
await run(all.filter((f) => f < '0754'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); } };
const no = async (what, re, uid, sql, p = []) => { let e = null; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `${what}：应当报错`); assert.match(e.message, re, `${what}：${e.message}`); n++; };
const raw = (sql) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin`);
const user = async (name, role = 'member') => { const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, 'ou_' + name])).id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
await q("select set_config('app.today', '2026-12-27', false)");
const D = await user('虚构中心负责人', 'director'), F = await user('虚构财务', 'finance'), O = await user('虚构课题负责人'), M = await user('虚构成员');

// ---------- 摆出线上的样子 ----------
await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')");
const S = await ins("insert into template_subject (template_id, code, name, sort) values ($1, 'E', '虚构业务费', 1)", [T]);
const FA = await ins("insert into fund_project (name, template_id, status) values ('虚构项目甲', $1, 'active')", [T]);
const FB = await ins("insert into fund_project (name, template_id, status) values ('虚构项目乙', $1, 'active')", [T]);
const CE = await ins("insert into budget_category (code, name) values ('ZE', '虚构材料')"), CC = await ins("insert into budget_category (code, name, coin) values ('ZC', '虚构算力', true)");
await q('insert into category_subject (category_id, subject_id) values ($1,$3), ($2,$3)', [CE, CC, S]);
await q("insert into budget_year (year, due_date, stage, plan_at, fixed_total) values (2027, '2026-11-15', 'fixed', now(), 200000)");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 100000), (2027, $2, 100000)', [FA, FB]);
const topic = async (code, cap) => { const p = await ins("insert into project (code, name, owner_id, layer) values ($1, $2, $3, 'big')", [code, '虚构课题' + code, O]);
  await q('insert into project_cap (year, project_id, amount) values (2027, $1, $2)', [p, cap]);
  return [p, await ins("insert into project_budget (year, project_id, status, issued_at) values (2027, $1, 'submitted', now())", [p])]; };
const [P1, B1] = await topic('ZP1', 90000), [P2, B2] = await topic('ZP2', 60000);
const line = async (b, c, purpose, qs, placed = true) => { const f = qs.reduce((x, y) => x + y, 0), id = await ins('insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, applied, fixed) values ($1,$2,$3,$4,$5,$6,$7,$8,$8)', [b, c, purpose, ...qs, f]);
  if (placed) await q('insert into budget_allocation (line_id, fund_project_id, subject_id, amount) values ($1,$2,$3,$4)', [id, FA, S, f]); return id; };
const L1 = await line(B1, CE, '虚构数据', [20000, 0, 0, 0]), L2 = await line(B1, CE, '虚构耗材', [10000, 0, 0, 0]), L3 = await line(B2, CE, '虚构差旅', [30000, 0, 0, 0]);
const LC = await line(B1, CC, '虚构算力', [1000, 1000, 1000, 1000], false);
for (const k of [1, 2, 3, 4]) await q('insert into budget_api_place (year, q, fund_project_id, subject_id, amount) values (2027,$1,$2,$3,1000)', [k, FA, S]);
await q("insert into expense_request (code, fund_project_id, subject_id, expense_type_id, title, amount, eta_date, status, budget_line_id, requested_by) values ('ZR1', $1, $2, gen_random_uuid(), '虚构支出', 8000, '2027-01-10', 'pending', $3, $4)", [FA, S, L1, O]);
await db.exec('set session_replication_role = origin');
const place = (l, parts) => ['select place_lines(2027, $1::jsonb)', [JSON.stringify(parts.map(([fp, amount]) => ({ line_id: l, fund_project_id: fp, subject_id: S, amount })))]];
const L = (id) => one('select fixed::float, allocated::float, used::float from v_line where id = $1', [id]);
const others = () => q('select l.*, (select jsonb_agg(a.* order by a.id) from budget_allocation a where a.line_id = l.id) al from project_budget_line l where l.id = $1', [L3]);

// ---------- 改之前：每条路都走不通 ----------
await no('改之前：课题负责人申请', /预算下达之后/, O, "select submit_fixed_change($1, 25000, '虚构原因')", [L1]);
await no('改之前：财务岗申请', /由课题负责人/, F, "select submit_fixed_change($1, 25000, '虚构原因')", [L1]);
await no('改之前：直接改核定数', /已核算完成/, F, "select adjust_fixed($1, 25000, '虚构原因')", [L1]);
await no('改之前：撤回核算', /不能撤回核算/, F, 'select account_year_reopen(2027)');
await no('改之前：调剂', /预算下达后/, O, "select shift_budget($1, $2, 1000, '虚构原因')", [L2, L1]);
await no('改之前：重放', /已核算完成/, F, ...place(L2, [[FB, 10000]]));
await no('改之前：加一行', /已提交|已截止/, F, "select save_budget_line(null, 2027, $1, $2, '虚构新行', 1000, 0, 0, 0)", [P1, CE]);
await no('改之前：驳回', /核算完成|已有支出|撤回/, F, "select reject_line($1, '虚构')", [L1]);

// ---------- 跑新的脚本，再走一遍 ----------
await run(all.filter((f) => f >= '0754'));
const o0 = await others(), dec = (ref) => one("select * from center_decision where kind = 'fixed_change' and ref_id = $1", [ref]);
eq((await as(O, 'select project_id from api.budget_change_open where year = 2027')).length, 2, '课题负责人看到自己两个课题都能提'); eq((await as(M, 'select * from api.budget_change_open')).length, 0, '别的成员看不到');
await no('别的成员不能提', /由课题负责人、副手或财务岗/, M, "select submit_fixed_change($1, 25000, '虚构原因')", [L1]);

// 一、财务岗提，写明来源：只有一位财务，不再卡在核对
const c1 = (await as(F, "select submit_fixed_change($1, 25000, '虚构原因', '虚构项目乙') id", [L1]))[0].id;
let r = await one('select status, checked_by, checked_at is not null ck, source from fixed_change where id = $1', [c1]);
eq(r, { status: 'pending', checked_by: F, ck: true, source: '虚构项目乙' }, '写明来源就算核对过');
ok((await as(D, 'select can_decide from api.center_decision where id = $1', [(await dec(c1)).id]))[0].can_decide, '中心负责人可以决定');
await no('同一行不能重复提', /已有一份/, O, "select submit_fixed_change($1, 26000, '虚构原因')", [L1]);
// 办理中不挡支出、不挡别的行和别的课题
eq([(await one('select line_live($1) v', [L1])).v, (await one('select line_live($1) v', [L3])).v], [true, true], '办理中照常可以支出');
const c2 = (await as(O, "select submit_fixed_change($1, 9000, '虚构调减') id", [L2]))[0].id; ok(c2, '另一行照常可以提'); await as(O, 'select withdraw_fixed_change($1)', [c2]);
eq((await one('select status from fixed_change where id = $1', [c2])).status, 'withdrawn', '提交人撤得回');
await no('财务岗不能自己同意', /由中心负责人决定/, F, 'select decide_center($1, true)', [(await dec(c1)).id]);
await as(D, 'select decide_center($1, true)', [(await dec(c1)).id]);
eq(await L(L1), { fixed: 25000, allocated: 20000, used: 8000 }, '同意后核定数改了，已放和已用不动');
ok((await one('select topup_since from project_budget_line where id = $1', [L1])).topup_since, '标为待补放'); eq((await one("select count(*)::int c from todo_src_a_topup where user_id = $1 and obj_id = $2", [F, L1])).c, 1, '进财务岗原有的待补放待办');
eq((await one('select line_live($1) v', [L1])).v, true, '补放前照常可以支出');

// 二、补放：不用撤回核算；没有待补放的行只能换来源，合计不变（0805）；已用的不能减
await no('没有待补放的行，合计不能变', /已核算完成/, F, ...place(L2, [[FB, 9999]]));
await no('已用的放法不能去掉', /已使用 8000/, F, ...place(L1, [[FB, 25000]]));
await as(F, ...place(L1, [[FA, 20000], [FB, 5000]]));
eq(await L(L1), { fixed: 25000, allocated: 25000, used: 8000 }, '补放好了');
eq((await one('select topup_since from project_budget_line where id = $1', [L1])).topup_since, null, '放够后不再标待补放'); await no('放够后合计又不能变', /已核算完成/, F, ...place(L1, [[FA, 24999]]));

// 三、加一行：课题负责人提，财务核对，中心负责人同意，放好就能支出
const c3 = (await as(O, "select submit_line_add(2027, $1, $2, '虚构新行', 3000, 2000, 0, 0, '虚构原因') id", [P1, CE]))[0].id;
eq((await as(D, 'select can_decide from api.center_decision where ref_id = $1', [c3]))[0].can_decide, false, '财务核对前不到中心负责人');
await no('同样的一行不重复提', /已有一份/, O, "select submit_line_add(2027, $1, $2, '虚构新行', 1, 0, 0, 0, '虚构原因')", [P1, CE]);
await as(F, "select check_fixed_change($1, true, '虚构项目乙')", [c3]); await as(D, 'select decide_center($1, true)', [(await dec(c3)).id]);
const N1 = (await one('select line_id from fixed_change where id = $1', [c3])).line_id;
eq(await L(N1), { fixed: 5000, allocated: 0, used: 0 }, '新行加上了'); eq((await one('select old_amount::float o, new_amount::float w from budget_revision where line_id = $1', [N1])), { o: 0, w: 5000 }, '核定数调整记录里有');
await as(F, ...place(N1, [[FB, 5000]])); eq([(await L(N1)).allocated, (await one('select line_live($1) v', [N1])).v], [5000, true], '放好后可以支出');
const v3 = (await as(O, 'select purpose, is_new, quarters::float[] q from api.fixed_change where id = $1', [c3]))[0]; eq(v3, { purpose: '虚构新行', is_new: true, q: [3000, 2000, 0, 0] }, '页面读得到新行的内容');

// 四、三条上限照旧
await no('不低于已用', /已经用了 8000/, O, "select submit_fixed_change($1, 7000, '虚构原因')", [L1]);
await no('课题上限', /上限为 60000/, F, "select submit_fixed_change($1, 60001, '虚构原因', '虚构项目乙')", [L3]);
await q("update project_cap set amount = 900000 where year = 2027");
await no('年度总预算', /超过年度总预算 200000/, F, "select submit_fixed_change($1, 160000, '虚构原因', '虚构项目乙')", [L3]);
// 提交时放得下，决定时别处已经用掉：决定时再拦；退回后可以再提
const c4 = (await as(F, "select submit_fixed_change($1, 150000, '虚构原因', '虚构项目乙') id", [L3]))[0].id; await raw('update budget_year set fixed_total = 180000 where year = 2027');
await no('决定时再查总预算', /超过年度总预算/, D, 'select decide_center($1, true)', [(await dec(c4)).id]); await as(D, "select decide_center($1, false, '虚构理由')", [(await dec(c4)).id]);
eq((await one('select status from fixed_change where id = $1', [c4])).status, 'rejected', '退得回'); await raw('update budget_year set fixed_total = 200000 where year = 2027');

// 五、算力行：按季度申请，按季度补放
await no('算力行要填四个季度', /按季度兑币/, F, "select submit_fixed_change($1, 6000, '虚构原因', '虚构项目甲')", [LC]);
await q("insert into coin_quarter (q_start, total, rate, api_rate, gpu_price) values ('2027-02-01', 1500, 1, 1, 1)");
await no('超过已公布的兑换总数', /第 2 季度算力预算合计将到 3000.*总数 1500/, F, "select submit_fixed_change($1, null, '虚构原因', '虚构项目甲', 1000, 3000, 1000, 1000)", [LC]);
const c5 = (await as(F, "select submit_fixed_change($1, null, '虚构原因', '虚构项目甲', 1000, 1000, 3000, 1000) id", [LC]))[0].id; await as(D, 'select decide_center($1, true)', [(await dec(c5)).id]);
eq(await one('select q3::float, fixed::float, topup_since from project_budget_line where id = $1', [LC]), { q3: 3000, fixed: 6000, topup_since: null }, '季度和核定数一起改');
ok((await one('select account_year_state(2027) s')).s.api.some((x) => /第3季度 API 充值还差 2,000.00/.test(x)), '第 04 步写明第 3 季度还差多少');
await as(F, 'select place_api_rows(2027, $1::jsonb)', [JSON.stringify([{ q: 3, fund_project_id: FA, subject_id: S, amount: 3000 }])]); eq((await one('select account_year_state(2027) s')).s.api, [], '按季度补放好了');
const c6 = (await as(F, "select submit_fixed_change($1, null, '虚构换季度', '虚构项目甲', 1000, 1000, 1000, 3000) id", [LC]))[0].id; await as(D, 'select decide_center($1, true)', [(await dec(c6)).id]);
eq(await one('select q3::float, q4::float, fixed::float from project_budget_line where id = $1', [LC]), { q3: 1000, q4: 3000, fixed: 6000 }, '合计不变只换季度也行');
await q("select set_config('app.today', '2027-02-02', false)"); await no('过去的季度不能加', /第 1 季度已经过去/, F, "select submit_fixed_change($1, null, '虚构原因', '虚构项目甲', 2000, 1000, 1000, 3000)", [LC]);

// 六、别的课题一点没动；有两位财务时不能自己核对自己
eq(await others(), o0, '别的课题的行和放法没有动');
const F2 = await user('虚构另一位财务', 'finance'), c7 = (await as(F, "select submit_fixed_change($1, 9000, '虚构调减', '虚构项目乙') id", [L2]))[0].id;
eq((await one('select checked_at from fixed_change where id = $1', [c7])).checked_at, null, '有另一位财务的，由另一位核对'); await no('自己核对自己', /另一位财务/, F, "select check_fixed_change($1, true, '虚构项目乙')", [c7]);
await as(F2, "select check_fixed_change($1, true, '虚构项目乙')", [c7]); await as(D, 'select decide_center($1, true)', [(await dec(c7)).id]); eq(await L(L2), { fixed: 9000, allocated: 9000, used: 0 }, '调减多放的自动收回');
// 七、别的阶段说清楚走哪里
await q('update project_budget set issued_at = null where id = $1', [B2]); await no('没核算完成的', /第 04 步直接改/, O, "select submit_fixed_change($1, 1, '虚构')", [L3]); await q('update project_budget set issued_at = now() where id = $1', [B2]);
await q("update budget_year set stage = 'issued' where year = 2027"); ok((await as(O, "select submit_line_add(2027, $1, $2, '虚构又一行', 0, 0, 100, 0, '虚构') id", [P2, CE]))[0].id, '登记下达以后也能加一行');
await q("update budget_year set stage = 'closed' where year = 2027"); await no('决算以后', /已决算/, O, "select submit_fixed_change($1, 1, '虚构')", [L2]);

// ---------- 界面与 Worker ----------
const src = (f) => readFileSync(f, 'utf8'), w = src('worker/src/index.ts');
ok(/submit_fixed_change: \[\['line', 'uuid'\], \['amount', 'numeric'\], \['reason', 'text'\], \['source', 'text'\], \['q1', 'numeric'\]/.test(w) && w.includes('submit_line_add:') && w.includes("'budget_change_open'"), 'Worker 登记了');
ok(src('web/src/pages/Account.tsx').includes('<LineChange') && src('web/src/native/topic/panes.tsx').includes('<LineChange'), '第 04 步和课题页都有入口');
console.log(`budget-change-after-account：${n} 项断言全部通过`);
