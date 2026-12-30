// 经费主线联动（联动修改 a，migration 0350–0355）。只用虚构数据。核对：
// 一、支出被拦说清原因：返回原因代码、办理人，给办理人建任务；预算行下拉带剩余和拦截原因
// 二、核定数改大没放够的「待补放」：事件、待办、通知
// 三、05 报学校、学校驳回、06 下达登记写事件并通知；学校退单不再写不能列支的答复；报销单号；明细账卡号对照
// 四、调剂比例改成规则参数；年度阶段变动写事件；备用金超期提醒申请人；每期复盘待办
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 数据库：全部迁移，造数据 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec('drop trigger petty_closed on petty_cash');   // 备用金 0804 起取消；这里测的是以前的记录怎么走
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid ?? '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (what, re, uid, sql, p = []) => {
  let err = null;
  try { await (uid ? as(uid, () => q(sql, p)) : q(sql, p)); } catch (e) { err = e; }
  assert.ok(err, `${what}：应当报错`); assert.match(err.message, re, `${what}：${err.message}`); n++;
};
let seq = 0;
const user = async (name, role = 'member') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_demo_${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};
await q("select set_config('app.today', '2026-12-09', false)");
const F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), O = await user('虚构课题负责人');

await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')");
const S = {};
for (const [k, code, name, sort] of [['equip', 'E', '设备费', 1], ['mat', 'M', '虚构材料费', 2], ['api', 'A', '虚构接口费', 3]]) S[k] = await ins('insert into template_subject (template_id, code, name, sort) values ($1,$2,$3,$4)', [T, code, name, sort]);
const fp = (name) => ins("insert into fund_project (name, template_id, status, end_rule) values ($1, $2, 'active', 'carry')", [name, T]);
const FA = await fp('虚构项目甲'), FB = await fp('虚构项目乙'), FC = await fp('虚构项目丙');
// 项目甲已有一张 2027 的卡；项目丙有一张往年的卡，带自己的任务书科目
const KA = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule) values ('KA', '虚构经费卡KA', $1, $2, 2027, '2026-11-01', '2027-12-31', 'carry')", [T, FA]);
for (const s of [S.equip, S.mat, S.api]) await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,0)', [KA, s]);
const KC0 = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule) values ('KC0', '虚构旧卡', $1, $2, 2025, '2025-01-01', '2025-12-31', 'carry')", [T, FC]);
const SC = await ins("insert into template_subject (template_id, code, name, sort, card_id) values ($1, 'C1', '虚构任务书科目', 9, $2)", [T, KC0]);
const CE = await ins("insert into budget_category (code, name) values ('ZE', '虚构设备类')");
const CM = await ins("insert into budget_category (code, name) values ('ZM', '虚构材料类')");
const CC = await ins("insert into budget_category (code, name, coin) values ('ZC', '虚构算力', true)");
await q('insert into category_subject (category_id, subject_id) values ($1,$2), ($3,$4), ($5,$6)', [CE, S.equip, CM, S.mat, CC, S.api]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 100000), (2027, $2, 100000), (2027, $3, 100000)', [FA, FB, FC]);
await q("insert into coin_quarter (q_start, total, rate, api_rate, gpu_price) values ('2026-11-01', 100000, 1, 1, 1)");
const P1 = await ins("insert into project (code, name, owner_id, layer) values ('ZP1', '虚构课题一', $1, 'big')", [O]);
const B1 = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P1]);
const line = (c, purpose, qs) => ins('insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values ($1,$2,$3,$4,$5,$6,$7,$8)', [B1, c, purpose, ...qs, qs.reduce((a, x) => a + x, 0)]);
const L1 = await line(CE, '虚构服务器', [10000, 0, 0, 0]);
const L2 = await line(CM, '虚构材料', [5000, 0, 0, 0]);
const L3 = await line(CE, '虚构存储', [2000, 0, 0, 0]);
const L4 = await line(CM, '虚构丙材料', [1000, 0, 0, 0]);
const C1 = await line(CC, '虚构接口', [500, 0, 0, 0]);
const alloc = (l, f, card, sub, amt) => ins('insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount) values ($1,$2,$3,$4,$5)', [l, f, card, sub, amt]);
await alloc(L1, FA, null, S.equip, 10000);
const A2 = await alloc(L2, FA, null, S.mat, 4000);
const A2K = await alloc(L2, FA, KA, S.mat, 1000);   // 原来已挂卡的一份：不动，没挂卡的并进去
await alloc(L3, FB, null, S.equip, 2000);
const A4 = await alloc(L4, FC, null, SC, 1000);     // 项目丙往年卡上的任务书科目：新卡上没有，对不上
await q('insert into budget_api_place (year, q, fund_project_id, card_id, subject_id, amount) values (2027, 1, $1, null, $2, 500)', [FA, S.api]);
const ET = await ins("insert into expense_type (name) values ('虚构类型')");
await db.exec('set session_replication_role = origin');

const ev = async (kind, id, event) => Number((await one('select count(*) v from object_event where obj_kind = $1 and ($2::uuid is null or obj_id = $2) and event = $3', [kind, id, event])).v);
const outbox = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id = $1", [uid])).some((r) => re.test(r.t ?? ''));

// ---------- 一、支出被拦 ----------
// 课题一还没核算完成：不报错，返回原因和办理人，给财务岗建任务
const sub = (line, amt) => as(O, () => one(`select submit_line_request('${line}', '${ET}', '虚构采购', ${amt}, '2027-06-30') v`)).then((r) => r.v);
let res = await sub(L1, 100);
assert.deepEqual([res.ok, res.code], [false, 'topic_not_issued'], '没核算完成：原因代码'); n++;
assert.ok(res.holders.some((h) => h.id === F) && res.task_ids.length === 1, '办理人是财务岗，建了任务'); n++;
assert.equal((await one('select assignee from task where id = $1', [res.task_ids[0]])).assignee, F, '任务派给财务岗'); n++;
assert.equal(await ev('budget_line', L1, 'request_blocked'), 1, '写 request_blocked 事件'); n++;
res = await sub(L1, 100);
assert.equal(Number((await one("select count(*) v from task where status = 'open' and assignee = $1", [F])).v), 1, '同一原因不重复建任务'); n++;
await as(F, () => q('select issue_topic(2027, $1)', [P1]));
assert.equal(await ev('topic', P1, 'issued'), 1, '核算完成写 topic.issued'); n++;
res = await sub(L1, 20000);
assert.deepEqual([res.ok, res.code], [false, 'not_placed'], '放上的数不够：not_placed'); n++;
assert.match(res.reason, /剩余不足/, '原因写剩余不足'); n++;
res = await sub(L1, 3000);
assert.equal(res.ok, true, '放够的照常提交'); n++;
const R1 = res.id;
const pick = await as(O, () => one('select remaining::float8 remaining, issued_at, block from api.line_pick where id = $1', [L1]));
assert.ok(pick.remaining === 7000 && pick.issued_at, '预算行下拉带剩余、核算完成时间'); n++;
await raises('旧接口照样报错', /剩余不足/, O, `select submit_project_request('${L1}', '${ET}', '虚构', 20000, '2027-06-30')`);

// ---------- 二、待补放 ----------
await q("select set_config('app.uid', $1, false)", [D]);   // 由中心负责人推进（通知要有发起人）
await q("update budget_year set stage = 'issued' where year = 2027");
assert.equal(await ev('budget_year', null, 'stage_changed'), 1, '年度阶段变动写事件'); n++;
assert.ok(await outbox(O, /2027 年度预算已进入执行/), '进入执行通知课题负责人'); n++;
// 0430：执行期核定数只经调整申请；这里按决议执行时的路径调（execute_fixed_change 设 app.fixed_path）
await as(D, async () => { await q("select set_config('app.fixed_path', 'fixed_change', false)"); await q("select revise_fixed($1, 3000, '虚构：加一点')", [L3]); await q("select set_config('app.fixed_path', '', false)"); });
assert.equal(await ev('budget_line', L3, 'fixed_changed'), 1, '核定数改动写事件'); n++;
assert.equal(await ev('budget_line', L3, 'topup_needed'), 1, '核定数大于已放：待补放'); n++;
assert.ok((await one('select topup_since from project_budget_line where id = $1', [L3])).topup_since, '记下待补放的起点'); n++;
assert.equal(Number((await one("select count(*) v from todo_src_a_topup where obj_id = $1 and user_id = $2", [L3, F])).v), 1, '财务岗待办里有待补放'); n++;
assert.ok(await outbox(O, /核定数/), '课题负责人收到核定数改动'); n++;
res = await sub(L3, 2500);
assert.deepEqual([res.ok, res.code], [false, 'topup_pending'], '超出已放的部分在等补放：topup_pending'); n++;
await q('update budget_allocation set amount = 3000 where line_id = $1', [L3]);
assert.equal((await one('select topup_since from project_budget_line where id = $1', [L3])).topup_since, null, '补放够了，待补放消掉'); n++;

// ---------- 三、学校财务 ----------
await as(F, () => q("select apply_school(2027, $1, '2026-12-02')", [FA]));
await as(F, () => q("select apply_school(2027, $1, '2026-12-02')", [FB]));
assert.equal(await ev('fund_project', FA, 'school_applied'), 1, '05 已报学校写事件'); n++;
assert.ok(await outbox(O, /项目「虚构项目甲」2027 年度预算已报学校/), '通知课题负责人'); n++;
await raises('驳回要写原因', /./, F, "select register_school_reject(2027, $1, 'rejected', '')", [FB]);
await as(F, () => q("select register_school_reject(2027, $1, 'reduced', '虚构：学校压缩', 1000)", [FB]));
assert.equal(await ev('fund_project', FB, 'school_rejected'), 1, '学校驳回写事件'); n++;
assert.ok(await outbox(O, /学校少给/), '课题负责人收到学校驳回'); n++;
assert.equal((await as(F, () => q('select * from api.school_apply_reject where fund_project_id = $1', [FB]))).length, 1, '驳回记录可查'); n++;
const IA = (await as(F, () => one("select register_school_issue(2027, $1, $2, $3::jsonb, '2026-12-20') v", [FA, KA, JSON.stringify([{ subject_id: S.equip, amount: 10000 }, { subject_id: S.mat, amount: 5000 }, { subject_id: S.api, amount: 500 }])]))).v;
assert.ok(IA && await ev('fund_project', FA, 'school_issued') === 1, '06 下达登记写事件'); n++;
assert.ok(await outbox(O, /学校已下达（06，卡号 KA）/), '课题负责人收到下达登记'); n++;
// 报销单号、学校退单
let r1 = await one('select step, status from expense_request where id = $1', [R1]);
if (r1.step === 'director') await as(D, () => q('select approve_request($1)', [R1]));
await as(F, () => q('select check_request($1, true)', [R1]));
assert.equal((await one('select status from expense_request where id = $1', [R1])).status, 'committed', '挂上卡后批准'); n++;
await as(F, () => q("select send_to_school($1, 'BX-0001')", [R1]));
assert.equal((await one('select school_reimb_no from expense_request where id = $1', [R1])).school_reimb_no, 'BX-0001', '存学校报销单号'); n++;
assert.ok(await outbox(O, /学校报销单号 BX-0001/), '提交学校通知申请人，带单号'); n++;
assert.equal(await ev('expense', R1, 'to_school'), 1, '申请的事件同时写进 object_event'); n++;
await as(F, () => q("select school_return($1, '虚构：票据不全')", [R1]));
assert.equal(Number((await one('select count(*) v from reimb_ruling')).v), 0, '学校退单不再写不能列支的答复'); n++;
// 明细账卡号对照
await raises('明细账卡号对不上', /明细账文件里的卡号「ZZ9」与所选经费卡 KA 不一致/, F, "select import_ledger($1, '[]'::jsonb, null, null, null, null, 'ZZ9')", [KA]);
await as(F, () => q("select set_fund_project_school_no($1, 'XM-001')", [FA]));
assert.equal((await as(F, () => one('select school_no from api.fund_project where id = $1', [FA]))).school_no, 'XM-001', '项目存学校项目编号'); n++;

// ---------- 四、调剂比例、备用金、复盘 ----------
assert.equal(Number((await one('select shift_free_ratio() v')).v), 0.1, '默认 10%'); n++;
await raises('财务岗不能改调剂比例', /./, F, 'select set_shift_free_ratio(0.2)');
await as(D, () => q('select set_shift_free_ratio(0.2)'));
assert.equal(Number((await as(O, () => one('select shift_free_ratio v from api.finance_param'))).v), 0.2, '改成 20%，页面读得到'); n++;
await db.exec('set session_replication_role = replica');
const PC = await ins("insert into petty_cash (requested_by, project_id, budget_line_id, amount, purpose, status, decided_at) values ($1, $2, $3, 800, '虚构备用金', 'approved', '2026-10-01')", [O, P1, L2]);
await db.exec('set session_replication_role = origin');
await raises('成员不能跑定时', /./, O, 'select finance_tick()');
await q("select set_config('app.uid', '', false)");
const k1 = Number((await one('select finance_tick() v')).v);
assert.ok(k1 >= 1 && await outbox(O, /备用金「虚构备用金」800\.00 元已领用 \d+ 天，还没核销/), '超期备用金提醒申请人'); n++;
assert.equal(Number((await one('select finance_tick() v')).v), 0, '同一周不重复提醒'); n++;
assert.equal(Number((await one('select count(*) v from todo_src_a_petty where obj_id = $1 and user_id = $2', [PC, O])).v), 1, '申请人待办里有超期备用金'); n++;
const rv = await q('select title from todo_src_a_review where obj_id = $1 and user_id = $2', [P1, O]);
assert.ok(rv.length === 1 && /2027 年第 1 预算期复盘：虚构课题一。本期计划 [\d,.]+ 元，本年已入账 0\.00 元，在途 3,000\.00 元/.test(rv[0].title), '课题负责人每期复盘待办，带计划、已入账、在途'); n++;
await as(D, () => q("select review_project(2027, 1, $1, '虚构：按计划执行')", [P1]));
assert.ok(await outbox(O, /复盘结论：虚构：按计划执行/), '复盘结论通知课题负责人'); n++;

// ---------- 不用的词 ----------
for (const f of readdirSync('supabase/migrations').filter((x) => /^035[0-9]_a_/.test(x)).map((x) => 'supabase/migrations/' + x).concat(['web/src/pages/Requests.tsx', 'web/src/native/requests/NewRequest.tsx', 'web/src/finparam.ts']))
  { assert.ok(!/请假|缺席|补看/.test(readFileSync(f, 'utf8')), `${f} 不用请假、缺席、补看`); n++; }
assert.ok(!readFileSync('web/src/native/requests/NewRequest.tsx', 'utf8').includes('课题管理'), '支出申请页不再提「课题管理」'); n++;

console.log(`a-linkage：${n} 项断言全部通过`);
