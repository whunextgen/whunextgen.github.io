// 0634 工资表加中心负责人确认（议题 #258，反馈 #246 第二点）：财务提交、中心负责人确认后才能支出确认。
// 只用虚构人员和金额。核对：
// 一、提交：草稿 → 待中心负责人确认，此后不能改，私信各位中心负责人（人数、合计、链接）；
// 二、中心负责人确认或退回：任一位确认即可，退回须写原因并回到草稿，各自私信财务岗；
// 三、编表和提交的人不能自己确认（有另一位中心负责人时）；待办和按钮也不给他，全中心只有一位时放行并记一笔；
// 四、中心负责人未确认不能支出确认；确认后支出确认才计入，本人才能看到工资条；
// 五、撤回确认后回到草稿，要重新提交、重新确认；
// 六、视图里的状态、每一步谁何时办的、能否提交/确认/支出确认；MCP 登记；页面、指南、手册、英文词条；
// 七、提交后劳务也不能改（提报、确认、撤回、重交），approved 不是无出口状态；
// 八、退回原因不超过 300 字；没有能确认的人时提交就报错；私信和待办按权限点找人。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
let seq = 0;
let TODAY = '2026-12-10';   // 后几节要编更晚的月份，验完前面再往后拨
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo_${++seq}`])).id;
const person = async (name, uid, status = 'active') => (await one("insert into person(name,user_id,kind,status) values($1,$2,'ra',$3) returning id", [name, uid, status])).id;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false)", [uid || '', TODAY]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (what, re, uid, sql, p = []) => {
  let err = null;
  try { await as(uid, () => q(sql, p)); } catch (e) { err = e; }
  assert.ok(err, `${what}：应当报错`); assert.match(err.message, re, `${what}：${err.message}`); n++;
};
const view = (uid, v) => as(uid, () => q(`select * from api.${v}`));
const mon = (x) => (x.month instanceof Date ? x.month.toISOString() : String(x.month)).slice(0, 10);
const outbox = async (uid) => Number((await one('select count(*) v from feishu_outbox where user_id = $1', [uid])).v);
const lastMsg = async (uid) => (await one("select payload from feishu_outbox where user_id = $1 order by id desc limit 1", [uid]))?.payload ?? {};

const F = await user('虚构财务', 'finance'), D1 = await user('虚构负责人甲', 'director'), D2 = await user('虚构负责人乙', 'director');
const M = await user('虚构成员'), H = await user('虚构人事'), P2 = await user('虚构成员乙');
const pm = await person('虚构成员', M), pp = await person('虚构成员乙', P2);
await q("select set_config('app.today', '2026-12-10', false)");

// ---------- 一、提交 ----------
const g = (await as(F, () => one("select save_pay_grade(null,'research','九级',100,true) v"))).v;
await as(F, () => q('select set_person_grade($1,$2)', [pm, g]));
await as(F, () => q('select set_person_grade($1,$2)', [pp, g]));
await as(F, () => q("select open_salary_month('2026-11-01',false)"));
await raises('空工资表不能提交', /工资表还没有人/, F, "select submit_salary_month('2026-11-01')");
const lm = (await as(F, () => one("select add_salary_line('2026-11-01',$1,'in') v", [pm]))).v;
await as(F, () => q("select add_salary_line('2026-11-01',$1,'out')", [pp]));
await raises('HR 不能提交工资表', /需要权限/, H, "select submit_salary_month('2026-11-01')");
await as(F, () => q("select submit_salary_month('2026-11-01')"));
let sm = (await view(F, 'salary_month'))[0];
assert.equal(sm.status, 'submitted'); assert.equal(sm.submitted_by_name, '虚构财务'); assert.ok(sm.submitted_at); n += 3;
// 提交后不能再改
await raises('提交后不能改金额', /已提交中心负责人确认/, F, "select set_salary_amount($1, 120, '虚构补发')", [lm]);
await raises('提交后不能加人', /已提交中心负责人确认/, F, "select add_salary_line('2026-11-01',$1,'in')", [pp]);
await raises('提交后不能删除', /已提交中心负责人确认/, F, "select delete_salary_month('2026-11-01')");
// 改名单、改计入的经费卡也都经 salary_draft 挡住
const NOLINE = '00000000-0000-0000-0000-000000000001';
await raises('提交后不能移出', /已提交中心负责人确认/, F, 'select remove_salary_line($1)', [lm]);
await raises('提交后不能改计入的劳务行', /已提交中心负责人确认/, F, 'select charge_salary_line($1, $2)', [lm, NOLINE]);
await raises('提交后不能改成不计入', /已提交中心负责人确认/, F, 'select charge_salary_line($1, null)', [lm]);
await raises('提交后不能全部计入', /已提交中心负责人确认/, F, "select charge_salary_month('2026-11-01', $1)", [NOLINE]);
// 私信各位中心负责人：人数、合计、链接
assert.equal(await outbox(D1), 1); assert.equal(await outbox(D2), 1); assert.equal(await outbox(F), 0); n += 3;
let msg = await lastMsg(D1);
assert.match(msg.text, /2026-11 工资表 2 人，合计 200\.00 元/); assert.equal(msg.url, '#/salary'); n += 2;
// 中心负责人首页待办：走统一待办（todo_src_salary_confirm），财务岗不列
assert.ok((await view(D1, 'my_todo')).some((x) => x.kind === 'salary_confirm' && /待中心负责人确认/.test(x.title)), '中心负责人待办出现待确认的工资表'); n++;
assert.ok(!(await view(F, 'my_todo')).some((x) => x.kind === 'salary_confirm'), '财务岗不列这条待办'); n++;

// 中心负责人未确认不能支出确认
await raises('未确认不能支出确认', /中心负责人还没有确认工资表/, F, "select confirm_salary_month('2026-11-01')");
// 中心负责人不能改金额
await raises('中心负责人也不能越过提交改', /已提交中心负责人确认/, D2, "select set_salary_amount($1, 120, '虚构')", [lm]);

// ---------- 二、退回 ----------
await raises('退回须写原因', /退回须写明原因/, D2, "select director_decide_salary_month('2026-11-01', false, ' ')");
await raises('财务岗不能确认', /需要权限/, F, "select director_decide_salary_month('2026-11-01', true, null)");
await as(D2, () => q("select director_decide_salary_month('2026-11-01', false, '虚构：漏了一人')"));
sm = (await view(F, 'salary_month'))[0];
assert.equal(sm.status, 'draft'); assert.equal(sm.director_by_name, '虚构负责人乙'); assert.equal(sm.return_note, '虚构：漏了一人'); n += 3;
assert.match((await lastMsg(F)).text, /工资表已退回：虚构：漏了一人/); n++;
// 退回后可以改、可以再提交
await as(F, () => q("select set_salary_amount($1, 120, '虚构：补发')", [lm]));
await as(F, () => q("select submit_salary_month('2026-11-01')"));
assert.equal((await view(F, 'salary_month'))[0].return_note, null, '再提交清掉退回原因'); n++;

// ---------- 三、确认 ----------
await as(D2, () => q("select director_decide_salary_month('2026-11-01', true, null)"));
sm = (await view(F, 'salary_month'))[0];
assert.equal(sm.status, 'approved'); assert.equal(sm.director_by_name, '虚构负责人乙'); assert.ok(sm.director_at); n += 3;
assert.match((await lastMsg(F)).text, /中心负责人已确认，请在工资页点「支出确认」/); n++;
// 中心负责人已确认，但还没支出确认：本人看不到工资条
assert.equal((await view(M, 'salary_line')).length, 0, '支出确认前本人看不到'); n++;
// 中心负责人已确认、待支出确认：各个改动入口照样挡住
for (const [what, sql, p] of [['改金额', "select set_salary_amount($1, 130, '虚构')", [lm]], ['加人', "select add_salary_line('2026-11-01',$1,'in')", [pp]],
  ['移出', 'select remove_salary_line($1)', [lm]], ['改计入', 'select charge_salary_line($1, null)', [lm]], ['全部计入', "select charge_salary_month('2026-11-01', $1)", [NOLINE]],
  ['删除', "select delete_salary_month('2026-11-01')", []]]) {
  await raises(`中心负责人已确认后不能${what}`, /中心负责人已确认，待支出确认/, F, sql, p);
}

// ---------- 四、支出确认 ----------
await as(F, () => q("select confirm_salary_month('2026-11-01')"));
sm = (await view(F, 'salary_month'))[0];
assert.equal(sm.status, 'confirmed'); assert.equal(sm.confirmed_by_name, '虚构财务'); n += 2;
assert.equal((await view(M, 'salary_line')).length, 1, '支出确认后本人看得到自己的'); n++;
assert.match((await lastMsg(M)).text, /工资条已确认，实发 120\.00 元/); n++;

// ---------- 五、撤回后要重新确认 ----------
await raises('撤回须写原因', /原因/, F, "select unconfirm_salary_month('2026-11-01', ' ')");
await as(F, () => q("select unconfirm_salary_month('2026-11-01', '虚构：补一人')"));
sm = (await view(F, 'salary_month'))[0];
assert.equal(sm.status, 'draft'); assert.equal(sm.submitted_by_name, null); assert.equal(sm.director_by_name, null); n += 3;
assert.equal((await view(M, 'salary_line')).length, 0, '撤回后本人看不到'); n++;
await as(F, () => q("select submit_salary_month('2026-11-01')"));
await raises('撤回后不重新确认不能支出确认', /中心负责人还没有确认工资表/, F, "select confirm_salary_month('2026-11-01')");
await as(D2, () => q("select director_decide_salary_month('2026-11-01', true, null)"));
await as(F, () => q("select confirm_salary_month('2026-11-01')"));
assert.equal((await view(F, 'salary_month'))[0].status, 'confirmed'); n++;

// ---------- 六、编表和提交的人不能自己确认 ----------
await as(D1, () => q("select open_salary_month('2026-12-01', false)"));
await as(D1, () => q("select add_salary_line('2026-12-01', $1, 'in')", [pm]));
const d1Before = await outbox(D1), d2Before = await outbox(D2);
await as(D1, () => q("select submit_salary_month('2026-12-01')"));
assert.equal(await outbox(D1), d1Before, '编表提交的人自己收不到待确认私信'); assert.equal(await outbox(D2), d2Before + 1, '另一位中心负责人收到私信'); n += 2;
// 待办和按钮跟 sod_self 同一口径：还有另一位中心负责人时，编表提交的人不列待办、不给确认按钮
assert.ok((await view(D2, 'my_todo')).some((x) => x.kind === 'salary_confirm' && /2026 年 12 月/.test(x.title)), '另一位中心负责人看到待办'); n++;
assert.ok(!(await view(D1, 'my_todo')).some((x) => x.kind === 'salary_confirm' && /2026 年 12 月/.test(x.title)), '编表提交的人不列自己这条待办'); n++;
assert.equal((await view(D1, 'salary_month')).find((x) => mon(x) === '2026-12-01').can_director_decide, false, '提交的人不给确认按钮'); n++;
assert.equal((await view(D2, 'salary_month')).find((x) => mon(x) === '2026-12-01').can_director_decide, true, '另一位中心负责人有确认按钮'); n++;
await raises('提交的人不能自己确认', /职责分离/, D1, "select director_decide_salary_month('2026-12-01', true, null)");
await as(D2, () => q("select director_decide_salary_month('2026-12-01', true, null)"));
assert.equal((await view(F, 'salary_month')).find((x) => mon(x) === '2026-12-01').status, 'approved'); n++;

// ---------- 七、视图里的状态与能否办理 ----------
await as(F, () => q("select open_salary_month('2027-01-01', false)"));
const jan = (await view(F, 'salary_month')).find((x) => mon(x) === '2027-01-01');
assert.equal(jan.status, 'draft'); assert.equal(jan.can_submit, true); assert.equal(jan.can_director_decide, false); n += 3;
assert.equal((await view(M, 'salary_month')).length, 0, '没有工资权限的人看不到工资表'); n++;
const nov = (await view(F, 'salary_month')).find((x) => mon(x) === '2026-11-01');
assert.equal(nov.can_submit, false); assert.equal(nov.can_confirm_pay, false); n += 2;
const dec = (await view(D2, 'salary_month')).find((x) => mon(x) === '2026-12-01');
assert.equal(dec.can_director_decide, false, '确认过的不能再确认'); assert.equal(dec.can_confirm_pay, true); n += 2;

// ---------- 八、MCP、页面、指南、手册、英文词条 ----------
const worker = readFileSync('worker/src/index.ts', 'utf8');
for (const fn of ['submit_salary_month', 'director_decide_salary_month']) {
  assert.ok(new RegExp(`\\n  ${fn}: \\[`).test(worker), `${fn} 在 Worker 的 RPC 里`); n++;
}
const page = readFileSync('web/src/native/finance/Salary.tsx', 'utf8');
assert.ok(page.includes("rpc('submit_salary_month'") && page.includes("rpc('director_decide_salary_month'") && page.includes("t('支出确认')"), '工资页：提交确认、中心负责人确认或退回、支出确认'); n++;
assert.ok(page.includes("t('中心负责人确认')") && page.includes('submitted_by_name') && page.includes('director_by_name'), '工资页写明每一步谁、何时办的'); n++;
const home = readFileSync('web/src/pages/Home.tsx', 'utf8');
assert.ok(!home.includes('data.salaries') && !home.includes("'salary_month'"), '工资表待办走统一待办，不在 Home.tsx 里手拼'); n++;
const guide = readFileSync('web/src/guide.tsx', 'utf8');
assert.ok(guide.includes('「提交确认」') && guide.includes('「支出确认」') && guide.includes('编表和提交的人不能自己确认'), '指南写明提交、确认、支出确认'); n++;
const finance = readFileSync('docs/manual/finance.md', 'utf8');
const director = readFileSync('docs/manual/director.md', 'utf8');
assert.ok(finance.includes('提交确认') && finance.includes('中心负责人确认或退回') && finance.includes('支出确认'), '财务岗手册写明三步'); n++;
assert.ok(director.includes('确认每月工资表') && director.includes('编表和提交的人不能自己确认'), '中心负责人手册写明确认工资表'); n++;
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const s of ['提交确认', '支出确认', '待中心负责人确认', '中心负责人已确认，待支出确认', '退回原因：{0}']) {
  assert.ok(new RegExp(`"${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(en), `英文词条：${s}`); n++;
}

// ---------- 九、提交后劳务也不能改；approved 不是无出口状态 ----------
TODAY = '2027-07-10';   // 后面几节要编 2027 年的月份
// 建一行最小的劳务行、两笔虚构劳务（待确认、已退回），用来试打款期间各入口都被挡住
await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const TM = await ins("insert into card_template (code, name) values ('ZT9', '虚构模板')");
const LB = await ins("insert into template_subject (template_id, code, name, sort) values ($1,'L','劳务费',1)", [TM]);
const FP = await ins("insert into fund_project (name, template_id, status) values ('虚构项目甲', $1, 'active')", [TM]);
const CAT = (await one("select id from budget_category where code = 'LABOR'")).id;
const PJ = await ins("insert into project (code, name, owner_id, layer) values ('ZP9', '虚构课题九', $1, 'big')", [F]);
const PB = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [PJ]);
const PL = await ins("insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values ($1,$2,'虚构劳务',3000,0,0,0,3000)", [PB, CAT]);
const labor = async (status) => ins("insert into labor_entry (month, person_id, line_id, amount, source, status, fund_project_id, subject_id, proposed_by) values ('2027-02-01', $1, $2, 800, 'topic', $3, $4, $5, $6)", [pm, PL, status, FP, LB, F]);
await db.exec('set session_replication_role = origin');
await as(F, () => q("select open_salary_month('2027-02-01', false)"));
await as(F, () => q("select add_salary_line('2027-02-01', $1, 'in')", [pm]));
const lp = await labor('pending'), lr = await labor('returned');
await raises('有待确认的劳务不能提交', /本月还有 1 笔课题提报的劳务待确认/, F, "select submit_salary_month('2027-02-01')");
await as(F, () => q("select decide_labor($1, false, '虚构：换人')", [lp]));
await labor('confirmed');   // 一笔已确认、经工资表发放的劳务：私信和待办要连它一起写，确认口径与支出口径一致
const d2Feb = await outbox(D2);
await as(F, () => q("select submit_salary_month('2027-02-01')"));
assert.equal(await outbox(D2), d2Feb + 1); n++;
assert.match((await lastMsg(D2)).text, /2027-02 工资表 1 人，合计 100\.00 元；另有课题提报的劳务 1 笔，合计 800\.00 元。请在工资页确认或退回/, '私信写明课题提报的劳务'); n++;
assert.ok((await view(D2, 'my_todo')).some((x) => x.kind === 'salary_confirm' && /2027 年 2 月 工资表 1 人，合计 100\.00 元；另有课题提报的劳务 1 笔，合计 800\.00 元/.test(x.title)), '待办写明课题提报的劳务'); n++;
const feb = (await view(D2, 'salary_month')).find((x) => mon(x) === '2027-02-01');
assert.deepEqual([feb.labor_n, Number(feb.labor_total)], [1, 800], '与 api.salary_month 的 labor_n / labor_total 同源'); n++;
await raises('提交后不能撤回劳务', /已提交中心负责人确认/, F, "select withdraw_labor($1)", [lp]);
await raises('提交后不能重交劳务', /已提交中心负责人确认/, F, "select resubmit_labor($1, 900, '虚构')", [lr]);
// 提交后仍留着待确认的劳务（早先的数据）：确认这个入口也挡住，不能让合计在中心负责人看过之后变
const lq = await labor('pending');
await raises('提交后不能确认劳务', /已提交中心负责人确认，不能再改/, F, "select decide_labor($1, true, null)", [lq]);
await q('delete from labor_entry where id = $1', [lq]);
await raises('待中心负责人确认时不能再提交', /不在草稿状态/, F, "select submit_salary_month('2027-02-01')");
await as(D2, () => q("select director_decide_salary_month('2027-02-01', true, null)"));
// 中心负责人已确认、还没支出确认：劳务仍然锁着，支出确认照常走得通（不会因为没有待确认的劳务卡住）
await raises('中心负责人确认后不能撤回劳务', /已提交中心负责人确认/, F, "select withdraw_labor($1)", [lp]);
await raises('已确认待支出时不能再提交', /不在草稿状态/, F, "select submit_salary_month('2027-02-01')");
await raises('已确认待支出时不能再确认一次', /不在待中心负责人确认状态/, D2, "select director_decide_salary_month('2027-02-01', true, null)");
await as(F, () => q("select confirm_salary_month('2027-02-01')"));
assert.equal((await view(F, 'salary_month')).find((x) => mon(x) === '2027-02-01').status, 'confirmed', 'approved 状态有支出确认这条路'); n++;

// ---------- 十、退回原因不超过 300 字（与撤回确认同一口径） ----------
await as(F, () => q("select open_salary_month('2027-03-01', false)"));
await as(F, () => q("select add_salary_line('2027-03-01', $1, 'in')", [pm]));
await as(F, () => q("select submit_salary_month('2027-03-01')"));
await raises('退回原因不超过 300 字', /退回原因不超过 300 个字/, D2, "select director_decide_salary_month('2027-03-01', false, repeat('虚构', 151))");
await raises('退回原因不超过 300 字时仍然要写', /退回须写明原因/, D2, "select director_decide_salary_month('2027-03-01', false, ' ')");

// ---------- 十之二、中心负责人已确认、还没支出确认：财务岗可以直接撤回，不用先计入支出再冲回 ----------
await raises('草稿不能撤回确认', /还没有确认/, F, "select unconfirm_salary_month('2027-01-01', '虚构')");
await raises('待中心负责人确认时不能撤回确认', /还没有确认/, F, "select unconfirm_salary_month('2027-03-01', '虚构')");
await as(D2, () => q("select director_decide_salary_month('2027-03-01', true, null)"));
await raises('approved 撤回也要写原因', /原因/, F, "select unconfirm_salary_month('2027-03-01', ' ')");
await raises('HR 不能撤回确认', /需要权限/, H, "select unconfirm_salary_month('2027-03-01', '虚构')");
const d2Mar = await outbox(D2);
await as(F, () => q("select unconfirm_salary_month('2027-03-01', '虚构：金额有误')"));
const mar = (await view(F, 'salary_month')).find((x) => mon(x) === '2027-03-01');
assert.equal(mar.status, 'draft'); assert.equal(mar.director_by_name, null); assert.equal(mar.submitted_by_name, null); assert.match(mar.note, /撤回确认：虚构：金额有误/); n += 4;
assert.equal(await outbox(D2), d2Mar + 1); assert.match((await lastMsg(D2)).text, /2027-03 工资表已撤回中心负责人确认，回到草稿：虚构：金额有误/); n += 2;
assert.equal(Number((await one("select count(*) v from staff_assignment where salary_month = '2027-03-01'")).v), 0, '撤回前没有计入支出'); n++;
const lMar = (await one("select id from salary_line where month = '2027-03-01'")).id;
await as(F, () => q("select set_salary_amount($1, 110, '虚构：更正')", [lMar]));
await as(F, () => q("select submit_salary_month('2027-03-01')"));
await raises('撤回后要重新确认才能支出确认', /中心负责人还没有确认工资表/, F, "select confirm_salary_month('2027-03-01')");

// ---------- 十之三、有确认权的只剩编表和提交的两位：提交就报错，不留没人能确认的工资表 ----------
await as(D1, () => q("select open_salary_month('2027-04-01', false)"));
await as(D1, () => q("select add_salary_line('2027-04-01', $1, 'in')", [pm]));
const d1Apr = await outbox(D1), d2Apr = await outbox(D2);
await raises('编表、提交的两位是仅有的确认人时不能提交', /编表的人和提交的人都不能确认这张工资表/, D2, "select submit_salary_month('2027-04-01')");
let apr = (await view(F, 'salary_month')).find((x) => mon(x) === '2027-04-01');
assert.equal(apr.status, 'draft', '报错后仍是草稿'); assert.equal(apr.submitted_by_name, null); n += 2;
assert.equal(await outbox(D1), d1Apr); assert.equal(await outbox(D2), d2Apr); n += 2;
// 换一位（财务岗）提交：D2 不是编表也不是提交的人，可以确认；编表的 D1 不能
await as(F, () => q("select submit_salary_month('2027-04-01')"));
assert.equal(await outbox(D2), d2Apr + 1); assert.equal(await outbox(D1), d1Apr); n += 2;
apr = (await view(D2, 'salary_month')).find((x) => mon(x) === '2027-04-01');
assert.equal(apr.can_director_decide, true); n++;
assert.equal((await view(D1, 'salary_month')).find((x) => mon(x) === '2027-04-01').can_director_decide, false); n++;
// 名单函数不对外：app_api 不能按任意用户 id 查谁有确认权
await raises('salary_confirmers 不授给 app_api', /permission denied/, F, "select * from salary_confirmers('2027-04-01')");

// ---------- 十一、全中心只有一位中心负责人：放行并记一笔 ----------
await q('update app_user set active = false where id = $1', [D2]);
await as(D1, () => q("select open_salary_month('2027-05-01', false)"));
await as(D1, () => q("select add_salary_line('2027-05-01', $1, 'in')", [pm]));
await as(D1, () => q("select submit_salary_month('2027-05-01')"));
assert.ok((await view(D1, 'my_todo')).some((x) => x.kind === 'salary_confirm' && /2027 年 5 月/.test(x.title)), '只有一位中心负责人时，自己提交的也列待办'); n++;
assert.equal((await view(D1, 'salary_month')).find((x) => mon(x) === '2027-05-01').can_director_decide, true, '只有一位时给确认按钮'); n++;
await as(D1, () => q("select director_decide_salary_month('2027-05-01', true, null)"));
assert.equal((await view(D1, 'salary_month')).find((x) => mon(x) === '2027-05-01').status, 'approved', '唯一中心负责人可以确认自己提的'); n++;
assert.ok(Number((await one("select count(*) v from rbac_log where action = 'self_approve' and summary like '%工资表%'")).v) >= 1, '自己确认自己提交的工资表记了一笔'); n++;
await q('update app_user set active = true where id = $1', [D2]);

// ---------- 十二、中心没有能确认的人：提交就报错，不会停在没人能确认的状态 ----------
await q('update app_user set active = false where id = any($1)', [[D1, D2]]);
await as(F, () => q("select open_salary_month('2027-06-01', false)"));
await as(F, () => q("select add_salary_line('2027-06-01', $1, 'in')", [pm]));
await raises('没有能确认的人时不能提交', /还没有能确认工资表的人/, F, "select submit_salary_month('2027-06-01')");
assert.equal((await view(F, 'salary_month')).find((x) => mon(x) === '2027-06-01').status, 'draft', '提交不了，停在草稿'); n++;
await q('update app_user set active = true where id = any($1)', [[D1, D2]]);

// ---------- 十三、私信和待办按权限点「确认每月工资表」找人，不只看角色 ----------
const E = await user('虚构代确认');
await q("insert into rbac_grant (user_id, role_id, from_date, granted_by) select $1, id, '2026-01-01', $2 from rbac_role where code = 'director'", [E, F]);
await as(F, () => q("select open_salary_month('2027-07-01', false)"));
await as(F, () => q("select add_salary_line('2027-07-01', $1, 'in')", [pm]));
await as(F, () => q("select submit_salary_month('2027-07-01')"));
assert.equal(await outbox(E), 1, '授权得到确认权的人也收到私信'); n++;
assert.ok((await view(E, 'my_todo')).some((x) => x.kind === 'salary_confirm' && /2027 年 7 月/.test(x.title)), '授权得到确认权的人也有待办'); n++;
assert.equal((await view(E, 'salary_month')).find((x) => mon(x) === '2027-07-01').can_director_decide, true, '授权得到确认权的人有确认按钮'); n++;

// ---------- 十四、工资页按钮按角色渲染：只有确认权、没有编表权的人也看得到「确认」「退回」 ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const ts = wreq('typescript');
const { renderToStaticMarkup } = wreq('react-dom/server');
const React = wreq('react');
const SRC = path.resolve('web/src');
let FIX = {}, BAR = {};
const apiMock = {
  useViews: (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v]]) => [k, FIX[v] ?? []])), error: undefined, reload: () => {} }),
  rpc: () => Promise.resolve(null), subjectsOf: () => [], prefetch: () => {}, view: () => Promise.resolve([]), list: (v) => (Array.isArray(v) ? v : []),
  ApiError: class extends Error {}, personLabel: (x) => String(x ?? ''),
};
const cache = new Map();
function load(file) {
  if (file === path.join(SRC, 'api.ts')) return apiMock;
  if (/hooks\/use-mobile\.tsx?$/.test(file)) return { useIsMobile: () => false };   // 照电脑上的样子画
  if (cache.has(file)) return cache.get(file).exports;
  const js = ts.transpileModule(readFileSync(file, 'utf8').replaceAll('import.meta.env', '({ DEV: false })'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  cache.set(file, module);
  const req = (m) => {
    if (m.startsWith('@/')) m = path.resolve('web/src', m.slice(2));
    if (!/^[./]/.test(m)) return wreq(m);
    const base = path.resolve(path.dirname(file), m);
    const hit = [base, `${base}.ts`, `${base}.tsx`].find((p) => existsSync(p) && !p.endsWith('/'));
    if (!hit || /\.css$/.test(hit)) return {};
    return load(hit);
  };
  new Function('require', 'module', 'exports', js)(req, module, module.exports);
  return module.exports;
}
load(path.join(SRC, 'native/finance/kit.tsx')).useFinBar = (x) => { BAR = x; };   // 主操作在工具栏上，记下来一起看
const { FinSalary } = load(path.join(SRC, 'native/finance/Salary.tsx'));
const iso = (y) => (y instanceof Date ? (y.toISOString().endsWith('T00:00:00.000Z') ? y.toISOString().slice(0, 10) : y.toISOString()) : y);
const render = async (uid) => {
  FIX = {};
  for (const v of ['pay_grade', 'salary_month', 'salary_line', 'salary_people', 'labor_entry', 'labor_line'])
    FIX[v] = (await view(uid, v)).map((x) => Object.fromEntries(Object.entries(x).map(([k, y]) => [k, iso(y)])));
  const [me] = await as(uid, () => q('select id, name, role, perms, scoped, has_salary from api.me'));
  const body = renderToStaticMarkup(React.createElement(FinSalary, { me: { ...me, perms: [...me.perms], scoped: [...(me.scoped ?? [])] } }));
  return body + renderToStaticMarkup(React.createElement(React.Fragment, null, BAR.group, BAR.primary));
};
const btn = (html, label) => new RegExp(`<button[^>]*>${label}</button>`).test(html);
// 只有「查看全部人员的工资」和「确认每月工资表」、没有「编制工资表」的虚构角色
const RK = (await one("insert into rbac_role (code, name) values ('demo_salary_confirm', '虚构工资确认') returning id")).id;
await q("insert into rbac_role_perm (role_id, perm) values ($1, 'salary.read'), ($1, 'salary.confirm')", [RK]);
const K = await user('虚构只确认');
await q("insert into rbac_grant (user_id, role_id, from_date, granted_by) values ($1, $2, '2026-01-01', $3)", [K, RK, F]);
// 2027-07 由财务岗提交、待中心负责人确认，是最新一张，页面默认打开它
let html = await render(K);
assert.ok(btn(html, '确认') && btn(html, '退回'), '只有确认权的人看得到「确认」「退回」'); n++;
assert.ok(!btn(html, '提交确认') && !btn(html, '支出确认') && !btn(html, '新建工资表'), '只有确认权的人看不到编表的按钮'); n++;
html = await render(F);
assert.ok(!btn(html, '确认') && !btn(html, '退回'), '提交的财务岗看不到「确认」「退回」'); n++;
await as(D2, () => q("select director_decide_salary_month('2027-07-01', true, null)"));
html = await render(F);
assert.ok(btn(html, '支出确认') && btn(html, '撤回确认'), '中心负责人已确认后，财务岗看得到「支出确认」「撤回确认」'); n++;
html = await render(K);
assert.ok(!btn(html, '支出确认') && !btn(html, '撤回确认') && html.includes('2027 年 4 月'), '只有确认权的人看不到支出确认和撤回，页面转到下一张等他确认的'); n++;

console.log(`salary-confirm: ${n} assertions passed`); await db.close();
