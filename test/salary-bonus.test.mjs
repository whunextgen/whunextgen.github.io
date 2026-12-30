// 0696 工资「基本工资 + 奖金」两条线（议题 #387，况紫嫣拍板）：只用虚构人员与金额。
// 覆盖：无职级基本工资记 0、多项奖金的原因与金额、实发重算、权限与草稿期锁定、
// 0634 三步流程与逐人工资条可见性、已计入劳务行时禁止改奖金、0 元无原因不能提交、
// 沿用名单不自动沿用奖金、指南手册与 Worker 登记。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const user = async (name, role = 'member') => (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id;
const person = async (name, uid, grade = null) => (await q('insert into person(name,user_id,kind,status,pay_grade_id) values($1,$2,\'ra\',\'active\',$3) returning id', [name, uid, grade]))[0].id;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-29',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const view = (uid, v) => as(uid, () => q(`select * from api.${v}`));

const fin = await user('虚构财务', 'finance'), dir = await user('虚构负责人', 'director'), mem = await user('虚构成员');
const ua = await user('虚构甲'), uc = await user('虚构丙');
const g9 = (await as(fin, () => q("select save_pay_grade(null,'research','九级',1000,true) id")))[0].id;
const pa = await person('虚构甲', ua, g9), pb = await person('虚构乙', null), pc = await person('虚构丙', uc, g9);
for (const p of [pa, pc]) await as(fin, () => q('select set_person_grade($1,$2)', [p, g9]));
await as(fin, () => q("select open_salary_month('2026-11-01',false)"));
const la = (await as(fin, () => q("select add_salary_line('2026-11-01',$1,'in') id", [pa])))[0].id;
const lb = (await as(fin, () => q("select add_salary_line('2026-11-01',$1,'in') id", [pb])))[0].id;
const lc = (await as(fin, () => q("select add_salary_line('2026-11-01',$1,'in') id", [pc])))[0].id;
let ls = await view(fin, 'salary_line');
assert.equal(Number(ls.find((l) => l.id === lb).base), 0, '没职级的人基本工资记 0'); n++;
assert.equal(Number(ls.find((l) => l.id === lb).amount), 0, '没奖金时实发也是 0'); n++;
assert.equal(Number(ls.find((l) => l.id === la).base), 1000, '有职级的人照旧按职级算基本工资'); n++;
assert.equal((await as(fin, () => q('select count(*)::int c from api.salary_people')))[0].c, 3, '没职级的人也能列入工资表'); n++;

// 奖金可设多项，每项写明原因与金额；实发 = 基本工资 + 各项奖金
await raises(/需要权限/, () => as(mem, () => q("select add_salary_bonus($1,'虚构：无权限',100)", [la])));
await raises(/写明原因/, () => as(fin, () => q('select add_salary_bonus($1,\' \',100)', [la])));
await raises(/大于 0/, () => as(fin, () => q("select add_salary_bonus($1,'虚构：零金额',0)", [la])));
await raises(/不超过 200/, () => as(fin, () => q('select add_salary_bonus($1,$2,100)', [la, '虚'.repeat(201)])));
const b1 = (await as(fin, () => q("select add_salary_bonus($1,'虚构：交通补助',200) id", [la])))[0].id;
const b2 = (await as(fin, () => q("select add_salary_bonus($1,'虚构：论文奖励',350) id", [la])))[0].id;
await as(fin, () => q("select add_salary_bonus($1,'虚构：劳务讲课费',800) id", [lb]));
ls = await view(fin, 'salary_line');
const laRow = ls.find((l) => l.id === la), lbRow = ls.find((l) => l.id === lb);
assert.equal(Number(laRow.amount), 1550, '甲实发等于基本工资加两项奖金'); n++;
assert.equal(Number(laRow.bonus_total), 550, '奖金合计'); n++;
assert.deepEqual(laRow.bonuses.map((b) => [b.reason, Number(b.amount)]), [['虚构：交通补助', 200], ['虚构：论文奖励', 350]], '工资条分列每项奖金的原因和金额'); n++;
assert.equal(Number(lbRow.base), 0); assert.equal(Number(lbRow.amount), 800, '无职级者只发奖金'); n += 2;
assert.equal(Number((await as(fin, () => q('select total from api.salary_month')))[0].total), 3350, '工资表合计含奖金'); n++;
assert.equal((await view(fin, 'salary_bonus')).length, 3, '奖金明细视图可见'); n++;
assert.equal((await view(mem, 'salary_bonus')).length, 0, '普通成员看不到奖金明细'); n++;
assert.equal((await view(ua, 'salary_bonus')).length, 0, '草稿期本人看不到自己的奖金'); n++;

// 修改、删除奖金重算实发
await as(fin, () => q("select set_salary_bonus($1,'虚构：交通补助调增',300)", [b1]));
assert.equal(Number((await view(fin, 'salary_line')).find((l) => l.id === la).amount), 1650, '改奖金后实发重算'); n++;
await raises(/写明原因/, () => as(fin, () => q("select set_salary_bonus($1,'',300)", [b1])));
await as(fin, () => q('select remove_salary_bonus($1)', [b2]));
assert.equal(Number((await view(fin, 'salary_line')).find((l) => l.id === la).amount), 1300, '删奖金后实发重算'); n++;
assert.equal((await view(fin, 'salary_line')).find((l) => l.id === la).bonuses.length, 1); n++;

// 已计入劳务行的工资条禁止改奖金，避免实发与劳务行已用（预算占用）脱节；撤出劳务行后奖金不受劳务行余额限制
await db.exec('set session_replication_role = replica');
await q("insert into card_template (code, name) values ('ZT1', '虚构模板')");
await q("insert into template_subject (template_id, code, name, sort) values ((select id from card_template where code='ZT1'),'L','劳务费',1)");
await q("insert into fund_project (name, template_id, status) values ('虚构项目', (select id from card_template where code='ZT1'), 'active')");
await q("insert into project_budget_line (id, budget_id, category_id, purpose, fixed) values ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333', '虚构劳务行', 1000)");
await q("insert into labor_entry (month, person_id, line_id, amount, source, salary_line_id, status, fund_project_id, subject_id) values ('2026-11-01', $1, '11111111-1111-1111-1111-111111111111', 1300, 'salary', $2, 'confirmed', (select id from fund_project limit 1), (select id from template_subject limit 1))", [pa, la]);
await db.exec('set session_replication_role = origin');
await raises(/已计入劳务行/, () => as(fin, () => q("select add_salary_bonus($1,'虚构：计入后加奖金',9999)", [la])));
await raises(/已计入劳务行/, () => as(fin, () => q("select set_salary_bonus($1,'虚构：计入后改奖金',9999)", [b1])));
await raises(/已计入劳务行/, () => as(fin, () => q('select remove_salary_bonus($1)', [b1])));
assert.equal(Number((await q('select amount from labor_entry where salary_line_id=$1', [la]))[0].amount), 1300, '计入劳务行时实发与已用一致'); n++;
const pf = await person('虚构戊', null);
const lf = (await as(fin, () => q("select add_salary_line('2026-11-01',$1,'in') id", [pf])))[0].id;
await as(fin, () => q("select add_salary_bonus($1,'虚构：待删工资条奖金',100)", [lf]));
await db.exec('set session_replication_role = replica');
await q("insert into labor_entry (month, person_id, line_id, amount, source, salary_line_id, status, fund_project_id, subject_id) values ('2026-11-01', $1, '11111111-1111-1111-1111-111111111111', 100, 'salary', $2, 'confirmed', (select id from fund_project limit 1), (select id from template_subject limit 1))", [pf, lf]);
await db.exec('set session_replication_role = origin');
await as(fin, () => q('select remove_salary_line($1)', [lf]));
assert.equal((await q('select count(*)::int c from salary_bonus where salary_line_id=$1', [lf]))[0].c, 0, '删除已计入劳务行的工资条时奖金明细级联清掉'); n++;
await q('delete from labor_entry where salary_line_id=$1', [la]);
const bBig = (await as(fin, () => q("select add_salary_bonus($1,'虚构：超额奖金不受劳务行限制',9999) id", [la])))[0].id;
assert.equal(Number((await view(fin, 'salary_line')).find((l) => l.id === la).amount), 11299, '撤出劳务行后奖金不受其余额限制，实发含奖金'); n++;
assert.equal((await q('select count(*)::int c from labor_entry where salary_line_id=$1', [la]))[0].c, 0, '未计入劳务行的奖金不产生劳务记录'); n++;
await as(fin, () => q('select remove_salary_bonus($1)', [bBig]));

// 旧入口 set_salary_amount 兼容 0187 的写原因扣减
await as(fin, () => q("select set_salary_amount($1,1200,'虚构：写明原因的扣减')", [la]));
assert.equal(Number((await view(fin, 'salary_line')).find((l) => l.id === la).amount), 1200, '写明原因可低于基本工资与奖金合计'); n++;
await raises(/写明原因/, () => as(fin, () => q('select set_salary_amount($1,1400,null)', [la])));
await as(fin, () => q('select set_salary_amount($1,1300,null)', [la]));
assert.equal((await view(fin, 'salary_line')).find((l) => l.id === la).adjust_note, null, '改回合计即清掉原因'); n++;

// 0 元、无发放原因的工资条不能提交确认：无职级者须设奖金或填大于 0 的实发及原因
const pd = await person('虚构丁', null);
const pdLine = (await as(fin, () => q("select add_salary_line('2026-11-01',$1,'in') id", [pd])))[0].id;
await raises(/没有基本工资也没有奖金/, () => as(fin, () => q('select submit_salary_month($1)', ['2026-11-01'])));
await as(fin, () => q("select set_salary_amount($1,500,'虚构：无职级本月劳务')", [pdLine]));
assert.equal(Number((await view(fin, 'salary_line')).find((l) => l.id === pdLine).amount), 500, '无职级者填金额与原因后可列入'); n++;

// 0634 流程：提交、中心负责人确认或退回、支出确认，期间奖金锁定
await as(fin, () => q('select submit_salary_month($1)', ['2026-11-01']));
await raises(/已提交中心负责人确认/, () => as(fin, () => q("select add_salary_bonus($1,'虚构：提交后改',100)", [la])));
await raises(/已提交中心负责人确认/, () => as(fin, () => q("select set_salary_bonus($1,'虚构：提交后改',100)", [b1])));
await raises(/已提交中心负责人确认/, () => as(fin, () => q('select remove_salary_bonus($1)', [b1])));
await as(dir, () => q('select director_decide_salary_month($1, true, null)', ['2026-11-01']));
await raises(/中心负责人已确认/, () => as(fin, () => q("select add_salary_bonus($1,'虚构：确认后改',100)", [la])));
await as(fin, () => q('select confirm_salary_month($1)', ['2026-11-01']));
await raises(/已确认/, () => as(fin, () => q("select add_salary_bonus($1,'虚构：支出确认后改',100)", [la])));
assert.equal((await view(ua, 'salary_line')).length, 1, '支出确认后本人看得到自己的工资条'); n++;
assert.deepEqual((await view(ua, 'salary_line'))[0].bonuses.map((b) => b.reason), ['虚构：交通补助调增'], '本人工资条分列奖金原因'); n++;
assert.equal((await view(uc, 'salary_bonus')).length, 0, '他人看不到甲的奖金'); n++;
assert.equal((await view(ua, 'salary_bonus')).length, 1, '本人只看得到自己的奖金明细'); n++;
await as(fin, () => q("select unconfirm_salary_month('2026-11-01','虚构：核对奖金')"));
await as(fin, () => q("select add_salary_bonus($1,'虚构：撤回后再加',50) id", [lc]));
assert.equal(Number((await view(fin, 'salary_line')).find((l) => l.id === lc).amount), 1050, '撤回确认后奖金可再改'); n++;
await as(fin, () => q('select remove_salary_line($1)', [pdLine]));

// 沿用名单：带过没职级的人，基本工资按当前职级重取，奖金不自动沿用
await as(fin, () => q("select open_salary_month('2026-12-01',true)"));
const next = await view(fin, 'salary_line');
assert.equal(next.filter((l) => new Date(l.month).toISOString().startsWith('2026-12')).length, 3, '沿用名单含没职级的人'); n++;
assert.equal(Number(next.find((l) => new Date(l.month).toISOString().startsWith('2026-12') && l.person_id === pb).base), 0, '沿用后没职级基本工资仍为 0'); n++;
assert.equal(next.filter((l) => new Date(l.month).toISOString().startsWith('2026-12')).reduce((s, l) => s + l.bonuses.length, 0), 0, '奖金不自动沿用到下月'); n++;

// Worker、页面、指南与手册登记
const worker = readFileSync('worker/src/index.ts', 'utf8');
for (const fn of ['add_salary_bonus', 'set_salary_bonus', 'remove_salary_bonus'])
  assert.ok(new RegExp(`\\n  ${fn}: \\[`).test(worker), `${fn} 在 Worker 的 RPC 里`); n++;
assert.ok(worker.includes("'salary_line', 'salary_bonus'"), 'api.salary_bonus 在 Worker 的 VIEWS 里'); n++;
const page = readFileSync('web/src/native/finance/Salary.tsx', 'utf8');
assert.ok(page.includes("t('加奖金')") && page.includes("t('改奖金：{0}'") && page.includes("t('删奖金：{0}'") && page.includes("name: 'reason', label: t('奖金原因')"), '工资页可逐项管理奖金，写原因和金额'); n++;
const guide = readFileSync('web/src/guide.tsx', 'utf8');
assert.ok(guide.includes('奖金由财务岗逐项设置') && guide.includes('基本工资记 0'), '指南写明两条线与无职级记 0'); n++;
const finance = readFileSync('docs/manual/finance.md', 'utf8'), director = readFileSync('docs/manual/director.md', 'utf8');
assert.ok(finance.includes('设奖金') && finance.includes('基本工资记 0'), '财务岗手册写明奖金与基本工资两条线'); n++;
assert.ok(director.includes('每一项奖金的原因、金额'), '中心负责人手册写明审核奖金'); n++;

console.log(`salary-bonus: ${n} assertions passed`); await db.close();
