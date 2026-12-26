// 0753 人员字段定稿：级别带出基本工资、行政序列、发放办法、学校身份的四格和年级、教育经历、合同、谁看得到。只用虚构数据
// 先跑到 0752 放进旧数据，再跑 0753，核对历史工资表一行不变、对不上的只列出来；0753 跑两遍结果一样
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite(), dir = new URL('../supabase/migrations/', import.meta.url), NEW = '0753_people_fields.sql';
let n = 0; const eq = (a, b, m = '不一致') => { assert.deepEqual(a, b, m === '不一致' ? undefined : m); n++; }, ok = (x, m = '应当成立') => { assert.ok(x, m); n++; };
const files = readdirSync(dir).filter((x) => x.endsWith('.sql')).sort(), text = (f) => readFileSync(new URL(f, dir), 'utf8');
ok(!/^\s*(begin|commit|rollback|end|start transaction)\s*;/im.test(text(NEW)) && !/^\\/m.test(text(NEW)), '发版检查：没有单独成行的事务语句');
for (const f of files.filter((x) => x < NEW)) await db.exec(text(f));
const q = async (s, a) => (await db.query(s, a)).rows, one = async (s, a) => (await q(s, a))[0];
const who = (u) => q(`select set_config('app.uid', $1, false), set_config('app.role_cache', '', false), set_config('app.perm_cache', '', false)`, [u]);
const as = async (u, s, a) => { await who(u); await db.exec('set role app_api'); try { return await q(s, a); } finally { await db.exec('reset role'); await who(''); } };
const J = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? JSON.stringify(x) : x);
const call = async (u, fn, ...a) => (await as(u, `select ${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) r`, a.map(J)))[0].r;
const no = async (re, f) => { await assert.rejects(f, (e) => re.test(e.message) || assert.fail(e.message)); n++; };
await q("select set_config('app.today', '2026-12-26', false)");
const U = (i) => `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`, [D, D2, FIN, HR, M, X] = [1, 2, 3, 4, 5, 6].map(U);
await db.exec(`insert into app_user(id, name, role) values ('${D}', '虚构负责人', 'director'), ('${D2}', '虚构负责人乙', 'director'), ('${FIN}', '虚构财务', 'finance'), ('${HR}', '虚构秘书', 'member'), ('${M}', '虚构成员', 'member'), ('${X}', '虚构旁人', 'member');
  insert into rbac_role(code, name) values ('test_people', '虚构人事'); insert into rbac_role_perm(role_id, perm) select id, x from rbac_role, unnest(array['people.manage','read.people']) x where code = 'test_people';
  insert into rbac_grant(user_id, role_id, from_date) select '${HR}', id, '2026-01-01' from rbac_role where code = 'test_people'`);

// ---------- 旧数据 ----------
const grade = async (t, g, b) => (await as(FIN, 'select save_pay_grade(null,$1,$2,$3,true) id', [t, g, b]))[0].id;
const [G9, G8, G7, G0, A8] = [await grade('research', '九级', 900), await grade('research', '八级', 1800), await grade('research', '七级', 2700), await grade('research', '00', 0), await grade('admin', '八级', 3500)];
const reg = async (f) => call(D, 'person_register', { joined_on: '2026-09-01', ...f });
const P = { stu: await reg({ name: '虚构甲', org: '虚构大学', role: 'phd', mentor: '虚构导师（小导师：虚构小导师）', load: 'full', mode: 'offline', edu: '虚构旧学历' }), ra: await reg({ name: '虚构乙', role: 'staff', mentor: '虚构导师' }),
  none: await reg({ name: '虚构丙' }), odd: await reg({ name: '虚构丁' }), adm: await reg({ name: '虚构戊' }), free: await reg({ name: '虚构己' }), boss: await reg({ name: '虚构负责人' }) };
await q('update person set user_id = $2 where id = $1', [P.stu, M]); await q("update person set user_id = $2, rank = 'director' where id = $1", [P.boss, D]);
await q("update person set rank = 'assistant' where id = $1", [P.ra]);
for (const [p, g] of [['stu', G9], ['ra', G8], ['none', G0], ['odd', G8], ['adm', A8]]) await as(FIN, 'select set_person_grade($1,$2)', [P[p], g]);
await call(D, 'person_term_set', P.stu, '2026-09-01', '2027-08-31', 'on', false, 'XG-虚构-1');
await as(FIN, "select open_salary_month('2026-12-01', false)");
for (const p of ['stu', 'ra', 'odd', 'adm']) await as(FIN, "select add_salary_line('2026-12-01', $1, $2)", [P[p], p === 'stu' ? 'out' : 'in']);
await as(FIN, "select submit_salary_month('2026-12-01')"); await as(D, "select director_decide_salary_month('2026-12-01', true, null)");
const past = async () => [await q("select * from salary_line where month = '2026-12-01' order by id"), await q("select * from salary_month where month = '2026-12-01'")];
const before = await past(), levels = await q('select id, rank from person order by id');

// ---------- 迁移 ----------
await db.exec(text(NEW));
const snap = async () => [await q('select person_id, way, note from person_pay order by person_id'), await q('select person_id, no, start_on, end_on from person_contract'), await q('select mentor, co_mentor from person_school order by id'), await q('select count(*) from rbac_fn')];
const first = await snap(); await db.exec(text(NEW)); eq(await snap(), first, '重跑结果一样');
eq(before[0].length, 4); eq(await past(), before, '历史工资表、已确认的 12 月工资表一分不改'); eq(await q('select id, rank from person order by id'), levels, '级别一个不动');
const pay = async (p) => one('select way, note from person_pay where person_id = $1', [P[p]]);
eq([(await pay('stu')).way, (await pay('ra')).way, (await pay('none')).way, await pay('free')], ['base', 'base', 'none', undefined]);
eq([(await pay('odd')).note, (await pay('adm')).note, (await pay('stu')).note], ['原来按「研究 八级」发，现在的级别是 Intern（RI），请核对', '原来按「行政 八级」发，现在的级别是 Intern（RI），请核对', null], '对不上的只写一句，不替人决定');
eq((await one('select active from pay_grade where id = $1', [G0])).active, false, '研究 00 改记「不发」');
eq(await one('select mentor, co_mentor from person_school where person_id = $1', [P.stu]), { mentor: '虚构导师', co_mentor: '虚构小导师' }); eq((await one('select mentor from person where id = $1', [P.stu])).mentor, '虚构导师');
let c = await call(D, 'person_card', P.stu); eq([c.now.co_mentor, c.now.year, c.now.enroll_on, c.person.edu, c.degree], ['虚构小导师', null, null, '虚构旧学历', null], '不从加入日期推入学年月；旧学历留着');
const v = await call(D, 'person_private', P.stu); eq([v.scope, v.way, Number(v.base), v.contracts.map((x) => [x.no, x.start_on, x.end_on])], ['all', 'base', 900, [['XG-虚构-1', '2026-09-01', '2027-08-31']]]);

// ---------- 级别 ----------
await no(/没有这个级别/, () => as(D, "select set_rank($1,'admin_5','虚构')", [P.adm]));
await call(D, 'report_rule_set', P.boss, ['intern', 'assistant', 'researcher', 'rising_star']);   // 线上现行的规则，没写行政
await as(D, "select set_rank($1,'admin_8','虚构依据')", [P.adm]);
eq((await one('select kind from person where id = $1', [P.adm])).kind, null, '行政不写研究实习生');
const row = async (p) => (await call(D, 'people_list', { status: 'all', limit: 500 })).rows.find((x) => x.id === P[p]);
let r = await row('adm'); eq([r.rank_label, r.unassigned, r.kind_label, r.report_to?.id], ['行政八级', false, null, P.boss], '不算未安排，汇报给中心负责人'); eq((await row('free')).unassigned, true);
eq((await call(D, 'people_list', { rank: 'admin_8' })).rows.map((x) => x.id), [P.adm]);
await q('update person set user_id = $2 where id = $1', [P.adm, X]);
eq([(await one("select user_rank_at_least($1,'intern') v", [X])).v, (await one("select user_rank_at_least($1,'intern') v", [M])).v], [false, true], '行政不当研究级别用');
const todo = async (p) => (await one("select count(*)::int n from my_todo_all where kind = 'rank_pay' and obj_id = $1", [P[p]])).n;
ok(await todo('adm') > 0, '级别变了，提醒核对基本工资');

// ---------- 发放办法 ----------
const base = async (p) => { const x = (await as(FIN, 'select base, way, hint from api.salary_people where id = $1', [P[p]]))[0]; return [x.base == null ? null : Number(x.base), x.way, x.hint]; };
await call(FIN, 'person_pay_set', [P.adm], 'base'); eq(await base('adm'), [3500, 'base', null]); eq(await todo('adm'), 0, '定过即核对');
eq(await base('stu'), [900, 'base', null]); await call(FIN, 'pay_rule_set', '虚构别的导师'); eq((await base('stu'))[2], '不是全职的虚构别的导师学生，也不是行政');
await call(FIN, 'pay_rule_set', '虚构导师'); eq((await base('stu'))[2], null);
ok(/^原来按.*；不是全职的虚构导师学生/.test((await base('odd'))[2])); eq((await base('free')).slice(0, 2), [null, 'undecided']); ok(/还没有定/.test((await base('free'))[2]));
const setGrade = (p, g) => as(FIN, 'select set_person_grade($1,$2)', [P[p], g]);
await no(/跟着级别走/, () => setGrade('free', G7)); await setGrade('free', G9); eq((await base('free')).slice(0, 2), [900, 'base']);
await setGrade('free', G0); eq((await base('free')).slice(0, 2), [null, 'none']); await setGrade('free', null); eq((await base('free'))[1], 'undecided');
await call(FIN, 'person_pay_set', [P.ra], 'ra'); ok(/RA 算法还没有定/.test((await base('ra'))[2]));
await no(/发放办法只能是/, () => call(FIN, 'person_pay_set', [P.ra], 'xx')); await no(/权限/, () => call(HR, 'person_pay_set', [P.ra], 'base'));
await as(FIN, "select open_salary_month('2027-01-01', false)");
for (const p of ['stu', 'ra', 'odd', 'adm', 'free']) await as(FIN, "select add_salary_line('2027-01-01', $1, $2)", [P[p], p === 'stu' ? 'out' : 'in']);   // 有提示也不拦
const made = await q("select l.person_id, l.base::float b, l.grade_label g from salary_line l where month = '2027-01-01'"), got = (p) => { const x = made.find((y) => y.person_id === P[p]); return [x.b, x.g]; };
eq(['stu', 'ra', 'odd', 'adm', 'free'].map(got), [[900, 'Intern（RI）'], [0, 'Assistant（RA）'], [900, 'Intern（RI）'], [3500, '行政八级'], [0, 'Intern（RI）']], '基本工资由级别带出');
const edit = (u, p, part, to, x = {}) => call(u, 'people_edit', [P[p] ?? p], part, to, x.was ?? {}, x.wrong ?? false, x.on ?? null, null);
eq((await edit(D, 'none', 'pay', { way: 'ra' })).changed, 1); eq((await base('none'))[1], 'ra'); await no(/权限/, () => edit(HR, 'none', 'pay', { way: 'base' }));
ok(/刚被别人改成/.test((await edit(D, 'none', 'pay', { way: 'base' }, { was: { [P.none]: { way: 'none' } } })).failed[0].why));

// ---------- 学校身份：年级 ----------
const yr = async (role, a, b) => (await one('select study_year($1,$2,$3) y', [role, a, b])).y;
eq([await yr('phd', '2026-09-01', '2026-12-26'), await yr('phd', '2025-09-01', '2026-07-31'), await yr('phd', '2025-09-01', '2026-08-01'), await yr('master', '2026-02-01', '2026-12-26'), await yr('phd', '2027-09-01', '2026-12-26'), await yr('staff', '2020-09-01', '2026-12-26'), await yr('phd', null, '2026-12-26')], [1, 1, 2, 2, null, null, null]);
eq((await edit(HR, 'stu', 'school', { major: '虚构专业', enroll_on: '2024-09', grad_on: '2028-06' })).failed, []); r = await row('stu'); eq([r.major, r.enroll_on, r.grad_on, r.year, r.co_mentor], ['虚构专业', '2024-09-01', '2028-06-01', 3, '虚构小导师']);
eq((await one('select count(*)::int n from person_school where person_id = $1 and voided_at is null', [P.stu])).n, 1, '补空的不另起一段');
await no(/年月写成/, () => edit(HR, 'stu', 'school', { enroll_on: '2024年' })); ok(/在读的才填/.test((await edit(HR, 'ra', 'school', { major: '虚构专业' })).failed[0].why));
ok(/预计毕业要在入学之后/.test((await edit(HR, 'stu', 'school', { grad_on: '2020-06' }, { wrong: true })).failed[0].why));
eq((await edit(HR, 'stu', 'school', { mentor: '虚构新导师' }, { on: '2026-12-01' })).failed, []); r = await row('stu'); eq([r.mentor, r.co_mentor, r.major, r.year], ['虚构新导师', '虚构小导师', '虚构专业', 3], '换导师，别的格子带过来');
await call(HR, 'person_school_set', P.stu, '2026-12-10', '虚构大学', '虚构学院', 'phd', '虚构导师'); r = await row('stu'); eq([r.dept, r.major, r.year], ['虚构学院', '虚构专业', 3], '旧的写法不带新的四格，不会冲掉');
const day = await call(HR, 'person_day', P.stu, '2025-12-01'); ok('year' in day && 'co_mentor' in day);

// ---------- 教育经历 ----------
eq((await one('select count(*)::int n from person_education')).n, 0, '换导师、换院系不算毕业');
const ma = await reg({ name: '虚构庚', org: '虚构甲校', role: 'master', major: '虚构专业', enroll_on: '2023-09' });
eq((await edit(HR, ma, 'school', { role: 'phd', org: '虚构乙校' }, { on: '2026-09-10' })).failed, []);
c = await call(D, 'person_card', ma); eq([c.degree, c.education.map((x) => [x.school, x.major, x.degree, x.enroll_on, x.grad_on]), c.now.role, c.now.major, c.now.enroll_on], ['硕士', [['虚构甲校', '虚构专业', 'master', '2023-09-01', '2026-09-01']], 'phd', null, null], '毕业转成一行，新的一段不沿用旧专业');
await edit(HR, ma, 'school', { role: 'undergrad' }, { wrong: true }); eq((await call(D, 'person_card', ma)).education.length, 1, '更正不算毕业');
const learn = (u, id, p, f) => call(u, 'person_education_save', id, p, f);
const e1 = await learn(HR, null, P.free, { degree: 'bachelor', school: '虚构甲校', enroll_on: '2018-09', grad_on: '2022-06' }); await learn(HR, null, P.free, { degree: 'master' }); eq((await call(D, 'person_card', P.free)).degree, '硕士', '取最高的');
await no(/只记已经毕业的/, () => learn(HR, null, P.free, { degree: 'phd', grad_on: '2029-06' })); await no(/学位只能是/, () => learn(HR, null, P.free, {})); await no(/没有「xx」/, () => learn(HR, null, P.free, { degree: 'phd', xx: 1 })); await no(/权限/, () => learn(X, null, P.free, { degree: 'phd' }));
await learn(HR, e1, null, { major: '虚构专业' }); await call(HR, 'person_education_remove', e1, null); eq((await call(D, 'person_card', P.free)).education.length, 1); eq((await one('select major from person_education where id = $1', [e1])).major, '虚构专业', '删掉的留底');

// ---------- 合同：谁看得到 ----------
const deal = (u, id, p, f) => call(u, 'person_contract_save', id, p, f), doc = (u, id, f = null) => call(u, 'person_contract_doc_io', id, f);
const k = await deal(FIN, null, P.stu, { party: '虚构学院', kind: '劳动合同', no: 'XG-虚构-2', start_on: '2026-09-01', end_on: '2027-08-31' });
await no(/合同至少填一项/, () => deal(FIN, null, P.stu, {})); await no(/合同类型只能是/, () => deal(FIN, null, P.stu, { kind: '虚构' })); await no(/不能早于/, () => deal(FIN, k, null, { end_on: '2026-01-01' })); await no(/权限/, () => deal(HR, null, P.stu, { no: 'x' }));
await doc(FIN, k, { filename: '虚构.pdf', sealed: '密文' }); await no(/权限/, () => doc(HR, k, { filename: 'a.pdf', sealed: 'x' }));
for (const u of [D, FIN, M]) eq([(await doc(u, k)).sealed, (await call(u, 'person_private', P.stu)).contracts.length], ['密文', 2]);
const own = await call(M, 'person_private', null); eq([own.scope, own.edit, own.hint], ['self', false, null]);
for (const u of [HR, X]) { await no(/没有这份合同文件/, () => doc(u, k)); eq(Object.keys(await call(u, 'person_private', P.stu)).sort(), ['note', 'scope'], '看不到的只说没有权限'); }
eq((await one("select count(*)::int n from hr_event where object_kind = 'contract' and object_id = $1 and action = 'download'", [k])).n, 3, '取一次记一笔');
for (const u of [D, FIN, HR]) ok(!/XG-虚构|sealed|虚构\.pdf|"base"|"way"/.test(JSON.stringify([await call(u, 'person_card', P.stu), await call(u, 'people_list', { status: 'all' })])), '人员卡和名单里没有合同和金额');
const span = async (u) => JSON.stringify(await as(u, 'select * from api.person_span where person_id = $1', [P.stu])); ok(/XG-虚构-1/.test(await span(FIN)) && !/XG-虚构/.test(await span(HR)), '聘期里原来的合同编号，没有权限的看不到');
for (const t of ['person_pay', 'person_contract', 'person_contract_doc', 'person_education']) await no(/permission denied/, () => as(D, `select * from ${t}`));
await call(FIN, 'person_contract_remove', k, null); eq((await call(FIN, 'person_private', P.stu)).contracts.length, 1);
eq(await past(), before, '办了这些以后，12 月工资表仍一分不改');
console.log(`people-fields：${n} 项通过`);
