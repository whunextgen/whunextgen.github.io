// 0727 工资表的校内外按那个月的学校身份带出；判断老师、博士、硕士的地方改读学校身份。只用虚构人员和金额。
// 一、改前改后对照：同一批旧数据分别跑到 0726 和 0727，金额、提交、确认、支出确认、权限判断逐项相同
// 二、校内外：按当月最后一天；没有单位的待补、手选只对这一行；已有的行和过去月份不变；没有权限的看不到
// 三、学校身份换了以后，判断跟着新的一段；旧入口改类别也落到同一处
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const files = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }, ok = (v, m) => { assert.ok(v, m); n++; };
const KINDS = ['teacher', 'postdoc', 'phd', 'master', 'ra', 'ri', 'visitor', 'external', null];
const uid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

const open = async (upto) => {
  const db = new PGlite(); for (const f of files) if (f.slice(0, 4) <= upto) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
  const h = { db, today: '2026-12-10' };
  h.q = async (s, p = []) => (await db.query(s, p)).rows;
  h.one = async (s, p) => (await h.q(s, p))[0];
  h.as = async (u, s, p = []) => {
    await h.q("select set_config('app.uid',$1,false), set_config('app.perm_cache','',false), set_config('app.today',$2,false)", [u || '', h.today]);
    await db.exec('set role app_api'); try { return await h.q(s, p); } finally { await db.exec('reset role'); await h.q("select set_config('app.uid','',false)"); }
  };
  h.no = async (re, u, s, p) => { let e; try { await h.as(u, s, p); } catch (x) { e = x; } assert.ok(e, `应当报错：${s}`); assert.match(e.message, re); n++; };
  return h;
};
const FIN = uid(1), BOSS = uid(2), person = (i) => uid(100 + i), acct = (i) => uid(200 + i);
// 两个库里建同一批人：九种旧类别各一人，都没有学校身份的段
const seed = async (h) => {
  await h.q("select set_config('app.today','2026-12-10',false)");
  await h.q("insert into app_user(id,name,role,feishu_open_id) values($1,'虚构财务','finance','demo_f'),($2,'虚构负责人','director','demo_d')", [FIN, BOSS]);
  for (const [i, k] of KINDS.entries()) {
    await h.q("insert into app_user(id,name,role,feishu_open_id) values($1,$2,'member',$3)", [acct(i), `虚构${i}`, `demo_${i}`]);
    await h.q("insert into person(id,name,user_id,kind,status,rank) values($1,$2,$3,$4,'active',$5)", [person(i), `虚构${i}`, acct(i), k, i % 2 ? 'assistant' : 'intern']);
  }
  const g = [(await h.as(FIN, "select save_pay_grade(null,'research','九级',1000,true) v"))[0].v, (await h.as(FIN, "select save_pay_grade(null,'research','八级',1000,true) v"))[0].v];
  for (const i of KINDS.keys()) if (i % 3) await h.as(FIN, 'select set_person_grade($1,$2)', [person(i), g[i % 2]]);
};
const month = async (h, m) => ({
  lines: (await h.as(FIN, 'select person_id, base, amount, adjust_note, campus, bonus_total from api.salary_line where month=$1 order by person_id', [m])),
  head: (await h.as(BOSS, 'select status, people, total, can_submit, can_director_decide, can_confirm_pay from api.salary_month where month=$1', [m]))[0],
});
const judge = async (h) => {
  const r = {};
  for (const i of KINDS.keys()) r[i] = [(await h.one('select is_thesis_student($1) v', [acct(i)])).v, (await h.one('select hr_teacher($1) v', [acct(i)])).v, (await h.as(acct(i), 'select token_nominal(app_uid()) v'))[0].v,
    (await h.as(acct(i), 'select calendar from api.hr_navigation'))[0].calendar, (await h.as(acct(i), 'select id from api.hr_option order by id')).length];
  r.roster = (await h.as(BOSS, 'select id from api.selection_roster order by id')).map((x) => x.id);
  r.arrange = (await h.as(BOSS, 'select id from api.arrange_person order by id')).map((x) => x.id);
  r.thesis = (await h.as(BOSS, 'select user_id from api.thesis_overview order by user_id')).map((x) => x.user_id);
  r.load = (await h.as(BOSS, 'select id from api.hr_interview_load order by id')).map((x) => x.id);
  r.teacher = (await h.as(BOSS, 'select id from api.hr_option where teacher order by id')).map((x) => x.id);
  r.rank = (await h.q("select user_id, priority from hr_interviewer_rank(null,'learn') order by user_id"));
  return r;
};
const flow = async (h) => {
  const out = [];
  await h.as(FIN, "select open_salary_month('2026-11-01',false)");
  for (const i of KINDS.keys()) await h.as(FIN, "select add_salary_line('2026-11-01',$1,$2)", [person(i), i % 2 ? 'in' : 'out']);
  const lines = await h.q("select id, person_id, base from salary_line where month='2026-11-01' order by person_id");
  for (const l of lines) if (Number(l.base) === 0) await h.as(FIN, "select add_salary_bonus($1,'虚构奖金',300)", [l.id]);
  await h.as(FIN, "select set_salary_amount($1,1200,'虚构补发')", [lines[1].id]);
  out.push(await month(h, '2026-11-01'));
  await h.as(FIN, "select submit_salary_month('2026-11-01')"); out.push(await month(h, '2026-11-01'));
  await h.as(BOSS, "select director_decide_salary_month('2026-11-01',true,null)"); out.push(await month(h, '2026-11-01'));
  await h.as(FIN, "select confirm_salary_month('2026-11-01')"); out.push(await month(h, '2026-11-01'));
  out.push((await h.as(acct(1), 'select amount, campus, bonus_total from api.salary_line')));
  out.push((await h.q("select payload->>'text' as text from feishu_outbox where payload->>'text' ~ '工资' order by user_id, id")).map((x) => x.text.replace(/\d{4}-\d\d-\d\d \d\d:\d\d/g, '')));
  return out;
};

const before = await open('0726'), after = await open('9999');
await seed(before); await seed(after);
eq(await judge(after), await judge(before), '改前改后：毕业论文、老师、名义币、面试日历、可选人、名单、面试官顺序');
const opts = (h) => h.q("select relname, reloptions from pg_class where relkind = 'v' and relname in ('thesis_overview','hr_interview_load','hr_navigation','hr_option','arrange_person','selection_roster','me','hr_people','salary_line','todo_src_b_rank_pay') order by oid::regclass::text");
eq(await opts(after), await opts(before), '重建的视图选项不变');
ok((await judge(after)).thesis.length === 2 && (await judge(after)).teacher.length === 1, '对照里确实有命中的人');
const fb = await flow(before), fa = await flow(after);
eq(fa, fb, '改前改后：编表、提交、确认、支出确认、工资条、通知');
eq(fa[3].head.status, 'confirmed'); eq(Number(fa[3].head.total), 6 * 1000 + 200 + 3 * 300);
// 数据库里已经有的行：跑 0727 不改
const had = await before.q('select id, campus, amount from salary_line order by id');
for (const f of files) if (f.slice(0, 4) > '0726') await before.db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
eq(await before.q('select id, campus, amount from salary_line order by id'), had, '已有的行不改'); await before.db.close();

// ---------- 二、校内外 ----------
const h = after; h.today = '2027-02-20'; await h.q("select set_config('app.today','2027-02-20',false)");
const school = (i, d, org, role) => h.as(BOSS, 'select person_school_set($1,$2,$3,null,$4,null)', [person(i), d, org, role]);
const campus = async (m) => Object.fromEntries((await h.as(FIN, 'select person_id, campus, campus_due from api.salary_line where month=$1', [m])).map((l) => [Number(l.person_id.slice(-3)) - 100, [l.campus, l.campus_due]]));
await school(3, '2026-09-01', '武汉大学', 'master'); await school(3, '2027-01-15', '某某大学', 'phd');   // 1 月里换过
await school(2, '2026-09-01', '武汉大学', 'phd'); await school(4, '2027-02-01', '某某公司', 'staff');
await h.as(FIN, "select open_salary_month('2026-12-01',true)");
eq(await campus('2026-12-01'), { 0: [null, null], 1: [null, null], 2: ['in', 'in'], 3: ['in', 'in'], 4: [null, null], 5: [null, null], 6: [null, null], 7: [null, null], 8: [null, null] }, '沿用名单：按 12 月的学校身份；上月手选的不带过来');
await h.as(FIN, "select open_salary_month('2027-01-01',false)");
for (const i of [2, 3, 4]) await h.as(FIN, "select add_salary_line('2027-01-01',$1,null)", [person(i)]);
eq(await campus('2027-01-01'), { 2: ['in', 'in'], 3: ['out', 'out'], 4: [null, null] }, '月内换过的以最后一天为准；2 月才登记的，1 月仍待补');
const line = async (m, i) => (await h.one('select id from salary_line where month=$1 and person_id=$2', [m, person(i)])).id;
const SET = 'select set_salary_campus($1,$2)';
await h.as(FIN, "select open_salary_month('2027-02-01',false)");
await h.no(/按学校身份是校内，不能手选/, FIN, "select add_salary_line('2027-02-01',$1,'out')", [person(2)]);
await h.no(/校内或校外填错了/, FIN, "select add_salary_line('2027-02-01',$1,'x')", [person(1)]);
// 手选：单位没登记的才行，只改这一行
const total0 = (await month(h, '2027-01-01')).head.total;
await h.as(FIN, SET, [await line('2027-01-01', 4), 'in']);
await h.no(/按学校身份是校外，不能手选/, FIN, SET, [await line('2027-01-01', 3), 'in']);
await h.no(/需要权限/, acct(2), SET, [await line('2027-01-01', 4), 'out']);
eq(await campus('2027-01-01'), { 2: ['in', 'in'], 3: ['out', 'out'], 4: ['in', null] });
eq((await campus('2026-12-01'))[4], [null, null], '手选不影响别的月份');
eq((await month(h, '2027-01-01')).head.total, total0, '校内外不影响金额');
await h.as(FIN, "select add_salary_line('2027-02-01',$1,null)", [person(4)]);
eq((await campus('2027-02-01'))[4], ['out', 'out'], '2 月起登记在公司，带出校外');
// 列入以后单位才登记：行不自动变，点一下按登记的写
await h.as(FIN, "select add_salary_line('2027-02-01',$1,null)", [person(5)]);
await school(5, '2027-02-01', '武汉大学', 'staff');
eq((await campus('2027-02-01'))[5], [null, 'in']); await h.as(FIN, SET, [await line('2027-02-01', 5), 'in']); eq((await campus('2027-02-01'))[5], ['in', 'in']);
// 当月离开的按离开那天
await h.q("select person_spans_close($1,'2027-02-10')", [person(2)]); await h.q('alter table person disable trigger user'); await h.q("update person set left_on='2027-02-10' where id=$1", [person(2)]); await h.q('alter table person enable trigger user');
eq((await h.one("select salary_campus_at($1,'2027-02-01') a, salary_campus_at($1,'2027-03-01') b", [person(2)])), { a: 'in', b: null });
// 提交后不能改；确认后本人看得到自己的，看不到应带出的那一格；别人的看不到
await h.as(FIN, "select add_salary_bonus($1,'虚构奖金',300)", [await line('2027-01-01', 3)]);
await h.as(FIN, "select submit_salary_month('2027-01-01')");
await h.no(/已提交中心负责人确认/, FIN, SET, [await line('2027-01-01', 4), 'out']);
await h.as(BOSS, "select director_decide_salary_month('2027-01-01',true,null)"); await h.as(FIN, "select confirm_salary_month('2027-01-01')");
eq(await h.as(acct(4), "select campus, campus_due from api.salary_line where month='2027-01-01'"), [{ campus: 'in', campus_due: null }]);
eq((await h.as(acct(4), 'select salary_line_campus($1) v', [await line('2027-02-01', 5)]))[0].v, null, '看不到别人的');
await h.no(/permission denied/, FIN, "select salary_campus_at($1,'2027-02-01')", [person(3)]);

// ---------- 三、判断跟着学校身份 ----------
const role = async (i) => { const r = await h.one('select person_role_now($1) a, user_role_now($2) b, kind from person where id=$1', [person(i), acct(i)]); eq(r.a, r.b); return [r.a, r.kind]; };
eq(await role(3), ['phd', 'phd']); eq(await role(4), [null, 'ra']); eq(await role(6), [null, 'visitor']);
eq((await h.as(acct(3), 'select school_role from api.me'))[0].school_role, 'phd');
eq((await h.as(BOSS, 'select school_role from api.hr_people where id=$1', [person(3)]))[0].school_role, 'phd');
// 访问的博士：原来不算博士，仍不算
await school(6, '2027-02-01', '某某大学', 'phd'); await h.as(BOSS, "select person_term_set($1,'2027-02-01',null,null,true,null)", [person(6)]);
eq(await role(6), [null, 'visitor']); eq((await h.one('select is_thesis_student($1) v', [acct(6)])).v, false);
// 系统设置里改旧的一项：由 0726 折进学校身份那一段，两处始终一致，单位沿用
const KIND = 'select set_user_kind($1,$2)';
await h.as(BOSS, KIND, [acct(3), 'postdoc']); eq(await role(3), ['postdoc', 'postdoc']);
eq((await h.one("select org, role, campus from person_at($1,'2027-02-20')", [person(3)])), { org: '某某大学', role: 'postdoc', campus: 'out' });
eq((await h.one("select role from person_at($1,'2027-02-19')", [person(3)])).role, 'phd', '前一段留着');
await h.as(BOSS, KIND, [acct(3), 'ri']); eq(await role(3), [null, 'ri']);
eq((await h.one("select campus from person_at($1,'2027-02-20')", [person(3)])).campus, 'out', '改类别不动单位');
await h.as(BOSS, KIND, [acct(4), 'phd']); eq(await role(4), ['phd', 'phd']);

// ---------- 四、网页 ----------
for (const f of ['web/src/native/finance/Salary.tsx', 'web/src/pages/Salary.tsx']) {
  const s = readFileSync(f, 'utf8');
  ok(!/campus: v\.campus \}\); \} finally/.test(s), `${f}：加人时不再勾校内外`); ok(/saveEdit\('salary_line', l\.id, \{ campus:/.test(s) && /待补/.test(s), `${f}：待补的行可以手选`);
}
ok(/set_salary_campus: \[\['line', 'uuid'\], \['campus', 'text'\]\]/.test(readFileSync('worker/src/index.ts', 'utf8')));
console.log(`salary-campus：${n} 项断言全部通过`);
process.exit(0);
