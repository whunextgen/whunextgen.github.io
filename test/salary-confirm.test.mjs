// 0604 工资表加中心负责人确认（议题 #258，反馈 #246 第二点）：财务提交、中心负责人确认后才能支出确认。
// 只用虚构人员和金额。核对：
// 一、提交：草稿 → 待中心负责人确认，此后不能改，私信各位中心负责人（人数、合计、链接）；
// 二、中心负责人确认或退回：任一位确认即可，退回须写原因并回到草稿，各自私信财务岗；
// 三、编表和提交的人不能自己确认（有另一位中心负责人时）；
// 四、中心负责人未确认不能支出确认；确认后支出确认才计入，本人才能看到工资条；
// 五、撤回确认后回到草稿，要重新提交、重新确认；
// 六、视图里的状态、每一步谁何时办的、能否提交/确认/支出确认；MCP 登记；页面、指南、手册、英文词条。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
let seq = 0;
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo_${++seq}`])).id;
const person = async (name, uid, status = 'active') => (await one("insert into person(name,user_id,kind,status) values($1,$2,'ra',$3) returning id", [name, uid, status])).id;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-10',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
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
await as(D1, () => q("select submit_salary_month('2026-12-01')"));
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
const page = readFileSync('web/src/pages/Salary.tsx', 'utf8');
assert.ok(page.includes("rpc('submit_salary_month'") && page.includes("rpc('director_decide_salary_month'") && page.includes("t('支出确认')"), '工资页：提交确认、中心负责人确认或退回、支出确认'); n++;
assert.ok(page.includes("t('待中心负责人确认')") && page.includes("t('中心负责人已确认，待支出确认')") && page.includes('submitted_by_name') && page.includes('director_by_name'), '工资页写明状态和每一步谁、何时办的'); n++;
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

console.log(`salary-confirm: ${n} assertions passed`); await db.close();
