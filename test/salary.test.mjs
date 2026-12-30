// 工资（0187）：职级、每月工资表、手动名单、改金额须写原因、确认锁定、可见范围。只用虚构人员。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const user = async (name, role = 'member') => (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id;
const person = async (name, uid, status = 'active') => (await q("insert into person(name,user_id,kind,status) values($1,$2,'ra',$3) returning id", [name, uid, status]))[0].id;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-29',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const view = (uid, v) => as(uid, () => q(`select * from api.${v}`));

const fin = await user('虚构财务', 'finance'), dir = await user('虚构负责人', 'director'), hr = await user('虚构人事'), a = await user('虚构甲'), b = await user('虚构乙');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [hr]);
const pa = await person('虚构甲', a), pb = await person('虚构乙', b), pc = await person('虚构离开', null, 'left');

// 只有财务岗和中心负责人能维护职级
await raises(/需要权限/, () => as(hr, () => q("select save_pay_grade(null,'research','九级',100,true)")));
const g9 = (await as(fin, () => q("select save_pay_grade(null,'research','九级',100,true) id")))[0].id;
const g8 = (await as(dir, () => q("select save_pay_grade(null,'admin','八级',3500,true) id")))[0].id;
await raises(/已经有了/, () => as(fin, () => q("select save_pay_grade(null,'research','九级',200,true)")));
await raises(/序列/, () => as(fin, () => q("select save_pay_grade(null,'sales','九级',200,true)")));
// 0634：支出确认前要先由财务岗提交、中心负责人确认
const payConfirm = async (month) => {
  await as(fin, () => q('select submit_salary_month($1)', [month]));
  await as(dir, () => q('select director_decide_salary_month($1, true, null)', [month]));
  await as(fin, () => q('select confirm_salary_month($1)', [month]));
};

// 新建工资表，名单手动选：没定职级的基本工资记 0，离开的不能加（0696）
await as(fin, () => q("select open_salary_month('2026-11-01',false)"));
const lNoGrade = (await as(fin, () => q('select add_salary_line($1,$2,null) id', ['2026-11-01', pa])))[0].id;
assert.equal(Number((await view(fin, 'salary_line'))[0].base), 0, '没定职级的人基本工资记 0'); n++;
await as(fin, () => q('select remove_salary_line($1)', [lNoGrade]));
await as(fin, () => q('select set_person_grade($1,$2)', [pa, g9]));
await raises(/跟着级别走/, () => as(fin, () => q('select set_person_grade($1,$2)', [pb, g8])));   // 0753：级别还是 Intern 的，不能按行政八级发
await as(dir, () => q("select set_rank($1,'admin_8','虚构：行政岗')", [pb]));
await as(fin, () => q('select set_person_grade($1,$2)', [pb, g8]));
await raises(/不在岗/, () => as(fin, () => q('select add_salary_line($1,$2,null)', ['2026-11-01', pc])));
const la = (await as(fin, () => q("select add_salary_line('2026-11-01',$1,'in') id", [pa])))[0].id;
await raises(/已在本月/, () => as(fin, () => q("select add_salary_line('2026-11-01',$1,'in')", [pa])));
let lines = await view(fin, 'salary_line');
assert.equal(lines.length, 1); assert.equal(Number(lines[0].amount), 100); assert.equal(lines[0].grade_label, 'Intern（RI）'); n += 3;

// 改金额：与基本工资不同须写原因；改回即清掉原因
await raises(/写明原因/, () => as(fin, () => q('select set_salary_amount($1,150,null)', [la])));
await as(fin, () => q("select set_salary_amount($1,150,'虚构：补发上月')", [la]));
assert.equal((await view(fin, 'salary_line'))[0].adjust_note, '虚构：补发上月'); n++;
await as(fin, () => q('select set_salary_amount($1,100,null)', [la]));
assert.equal((await view(fin, 'salary_line'))[0].adjust_note, null); n++;

// 草稿期本人看不到；人事岗看不到金额；确认后本人只看自己的
assert.equal((await view(a, 'salary_line')).length, 0); n++;
assert.equal((await view(hr, 'salary_line')).length, 0); n++;
assert.equal((await view(hr, 'pay_grade')).length, 0); n++;
assert.equal((await view(hr, 'salary_month')).length, 0); n++;
await as(fin, () => q("select add_salary_line('2026-11-01',$1,'out')", [pb]));
await payConfirm('2026-11-01');
const mine = await view(a, 'salary_line');
assert.equal(mine.length, 1); assert.equal(mine[0].person_name, '虚构甲'); assert.equal(mine[0].mine, true); n += 3;
assert.equal((await view(dir, 'salary_line')).length, 2); n++;
assert.equal((await as(a, () => q('select has_salary from api.me')))[0].has_salary, true); n++;
assert.equal((await as(hr, () => q('select has_salary from api.me')))[0].has_salary, false); n++;
const m = (await view(fin, 'salary_month'))[0];
assert.equal(m.people, 2); assert.equal(Number(m.total), 3600); n += 2;

// 确认后锁定；撤回须写原因
await raises(/已确认/, () => as(fin, () => q('select set_salary_amount($1,120,$2)', [la, '虚构'])));
await raises(/已确认/, () => as(fin, () => q('select remove_salary_line($1)', [la])));
await raises(/原因/, () => as(fin, () => q("select unconfirm_salary_month('2026-11-01',' ')")));
await as(fin, () => q("select unconfirm_salary_month('2026-11-01','虚构：漏了一人')"));
assert.equal((await view(a, 'salary_line')).length, 0, '撤回后本人看不到草稿'); n++;
assert.match((await view(fin, 'salary_month'))[0].note, /撤回确认：虚构：漏了一人/); n++;
await payConfirm('2026-11-01');

// 下个月沿用名单；最多提前一个月
assert.equal((await as(fin, () => q("select open_salary_month('2026-12-01',true) n")))[0].n, 2); n++;
await raises(/下个月/, () => as(fin, () => q("select open_salary_month('2027-02-01',false)")));
await raises(/已经有了/, () => as(fin, () => q("select open_salary_month('2026-12-15',false)")));
await as(fin, () => q("select delete_salary_month('2026-12-01')"));
assert.equal((await view(fin, 'salary_month')).length, 1); n++;
await raises(/已确认/, () => as(fin, () => q("select delete_salary_month('2026-11-01')")));
// 普通成员调不动任何一项
await raises(/需要权限/, () => as(a, () => q("select open_salary_month('2026-12-01',false)")));
await raises(/需要权限/, () => as(hr, () => q('select set_person_grade($1,$2)', [pb, g9])));

// #251 新建工资表后找不到人员表：api.salary_people 列出在岗和非编的人（定没定职级都在），离开的不在；
// 财务岗能看、能改已定的职级，改后再加人取新职级；其他人看不到
const pd = await person('虚构丁', null), pe = await person('虚构非编', null, 'offroll');
let sp = await view(fin, 'salary_people');
assert.deepEqual(sp.map((r) => r.name).sort(), ['虚构丁', '虚构乙', '虚构甲', '虚构非编'].sort(), '人员表含在岗和非编，不含离开的'); n++;
assert.equal(sp.find((r) => r.id === pd).pay_grade_id, null, '未定职级的人也列出'); n++;
assert.equal((await view(dir, 'salary_people')).length, 4); n++;
assert.equal((await view(hr, 'salary_people')).length, 0); n++;
assert.equal((await view(a, 'salary_people')).length, 0); n++;
await as(fin, () => q("select open_salary_month('2026-12-01',false)"));
await as(fin, () => q('select set_person_grade($1,$2)', [pd, g9]));
sp = await view(fin, 'salary_people');
assert.deepEqual([sp.find((r) => r.id === pd).grade_label, sp.find((r) => r.id === pd).way, Number(sp.find((r) => r.id === pd).base)], ['Intern（RI）', 'base', 100], '定过以后，基本工资由级别带出'); n++;
await as(fin, () => q("select add_salary_line('2026-12-01',$1,'in')", [pd]));
const lOffroll = (await as(fin, () => q("select add_salary_line('2026-12-01',$1,'in') id", [pe])))[0].id;
assert.equal(Number((await as(fin, () => q('select base from api.salary_line where id=$1', [lOffroll])))[0].base), 0, '非编没定职级也能加，基本工资 0'); n++;
await as(fin, () => q('select remove_salary_line($1)', [lOffroll]));
assert.deepEqual((await as(fin, () => q("select person_name from api.salary_line where month = '2026-12-01'"))).map((l) => l.person_name), ['虚构丁'], '加了职级的在表里'); n++;
// 职级停用后，已定此职级的人基本工资记 0（只发奖金）
await as(fin, () => q("select save_pay_grade($1,'admin','八级',3500,false)", [g8]));
await as(fin, () => q("select add_salary_line('2026-12-01',$1,'in')", [pb]));
assert.equal(Number((await as(fin, () => q("select base from api.salary_line where month='2026-12-01' and person_id=$1", [pb])))[0].base), 0, '职级停用后基本工资记 0'); n++;
await as(fin, () => q("select delete_salary_month('2026-12-01')"));

// 页面：工资表下面有「发放办法」表，逐人改；加人可多选；加不了时写明原因
const page = readFileSync('web/src/native/finance/Salary.tsx', 'utf8');
assert.ok(page.includes("t('发放办法')") && page.includes("people: ['salary_people']") && page.includes('rows={people}'), '工资页列出人员表'); n++;
assert.ok(page.includes("saveEdit('person_pay', p.id") && !page.includes('职级'), '人员表每行可改发放办法'); n++;
assert.ok(page.includes('<AddPeople open') && readFileSync('web/src/native/finance/SalaryDraft.tsx', 'utf8').includes('const chosen = people.filter((p) => on.has(p.id))'), '加人可一次勾选多人'); n++;
assert.ok(page.includes("disabled: addable.length === 0"), '都已列入时「加人」点不了'); n++;
assert.ok(/addable = people\.filter\(\(p\) => !inSheet\.has\(p\.id\)\)/.test(page), '所有人都能加，没职级的基本工资记 0'); n++;
assert.ok(page.includes("t('加奖金')") && page.includes("rpc('add_salary_bonus'") && page.includes("saveEdit('salary_bonus'") && page.includes("rpc('remove_salary_bonus'"), '工资页可逐项增删改奖金'); n++;

console.log(`salary: ${n} assertions passed`); await db.close();
