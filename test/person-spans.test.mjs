// 人员在中心的各段（0725、0726）：学校身份、参与方式、聘期、级别各记起止日期，不重叠、不直接改、更正留原来的，按日期查得到当时。
// 只用虚构人员和虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0, seq = 0; const TODAY = '2027-03-15';
const ok = (v, why) => { assert.ok(v, why); n++; };
const eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const files = readdirSync('supabase/migrations').sort();
const run = async (db, list) => { for (const f of list) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8')); };
const db = new PGlite(), q = async (s, p = []) => (await db.query(s, p)).rows, one = async (s, p) => (await q(s, p))[0];
const as = async (uid, sql, p = [], day = TODAY) => {
  await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.today',$2,false)", [uid || '', day]);
  await db.exec('set role app_api');
  try { return await q(sql, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false), set_config('app.role_cache','',false), set_config('app.today',$1,false)", [TODAY]); }
};
const no = async (re, uid, sql, p = []) => { let e; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `应当拒绝：${sql} ${p}`); assert.match(e.message, re); n++; };
const user = async (name, role = 'member', rank = 'intern', o = {}) => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testps${String(++seq).padStart(4, '0')}`])).id;
  await q("insert into person(name,user_id,status,rank,kind,joined_on) values($1,$2,'active',$3,$4,'2026-09-01')", [name, id, rank, o.kind ?? 'phd']);
  if (o.grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, o.grant]);
  return id;
};
const pid = async (u) => (await one('select id from person where user_id=$1', [u])).id;
const at = (p, d) => one('select * from person_at($1,$2)', [p, d]);
const SET = 'select person_school_set($1,$2,$3,$4,$5,$6) id', MODE = 'select person_mode_set($1,$2,$3,$4,$5) id', FIX = 'select person_span_fix($1,$2,$3,$4) id';

await run(db, files);
await q("select set_config('app.today',$1,false)", [TODAY]);
const boss = await user('甲负责人', 'director', 'director'), hr = await user('乙人事', 'member', 'assistant', { grant: 'hr' }), a = await user('丙同学', 'member', 'intern', { kind: 'ri' }), b = await user('丁同学');
const A = await pid(a), B = await pid(b);

// ---------- 一、校内校外、时区 ----------
for (const [o, w] of [['武汉大学', 'in'], ['武汉大学计算机学院', 'in'], ['武大', 'in'], ['Wuhan  University', 'in'], ['School of CS, Wuhan University', 'in'], ['WHU', 'in'], ['WHUT', 'out'], ['Wuhan University of Technology', 'out'], ['武汉理工大学', 'out'], ['某某公司', 'out'], ['  ', null], [null, null]])
  eq((await one('select campus_of($1) c', [o])).c, w, `${o}`);
eq((await one("select city_tz('伦敦') a, city_tz('上海市') b, city_tz('没有这个城市') c, city_tz(null) d")), { a: 'Europe/London', b: 'Asia/Shanghai', c: null, d: null });

// ---------- 二、换一段 ----------
const s1 = (await as(hr, SET, [A, '2026-09-01', '武汉大学', '某学院', 'master', '某导师']))[0].id;
eq((await as(hr, SET, [A, '2026-09-01', '武汉大学', '某学院', 'master', '某导师']))[0].id, s1, '重复登记同样的内容不添一段');
eq((await as(hr, SET, [A, '2026-12-01', '武汉大学', '某学院', 'master', '某导师']))[0].id, s1, '内容没变就不换段');
await as(hr, SET, [A, '2027-02-01', '某某公司', null, 'staff', null]);
eq([(await at(A, '2027-01-31')).role, (await at(A, '2027-01-31')).campus, (await at(A, '2027-02-01')).role, (await at(A, TODAY)).campus, (await at(A, '2026-08-31')).role], ['master', 'in', 'staff', 'out', null], '前一段止于前一天，按日期查得到当时');
await no(/不能在以后/, hr, SET, [A, '2027-04-01', '武汉大学', null, 'phd', null]);
await no(/用更正/, hr, SET, [A, '2026-12-01', '武汉大学', null, 'phd', null]);
await no(/至少填一项/, hr, SET, [A, TODAY, ' ', null, null, null]);
await no(/学校身份只能是/, hr, SET, [A, TODAY, null, null, 'ra', null]);
await no(/权限|无权|不能/, b, SET, [B, TODAY, '武汉大学', null, 'phd', null]);
await as(hr, SET, [A, '2025-09-01', '某大学', null, 'undergrad', null]);
eq([(await at(A, '2026-08-31')).role, (await at(A, '2026-09-01')).role], ['undergrad', 'master'], '补录更早的一段，止于第一段的前一天');
eq((await one('select school, mentor from person where id=$1', [A])), { school: '某某公司', mentor: null }, '旧列照当前一段');
eq((await one("select count(*)::int c from payroll_check where person_id=$1", [A])).c, 1, '提醒财务核对，只有一条');
await as(hr, MODE, [A, null, 'offline', '武汉市', 'full']);
await as(hr, MODE, [A, '2027-03-01', 'online', '伦敦', 'part']);
eq([(await at(A, '2026-10-01')).mode, (await at(A, '2027-03-01')).tz, (await one('select work_mode from person where id=$1', [A])).work_mode], ['offline', 'Europe/London', 'online'], '起始日不详的排在最前');
await as(hr, 'select person_term_set($1,$2,$3,$4,$5,$6)', [A, '2026-09-01', null, 'off', null, null]);
eq((await one('select status from person where id=$1', [A])).status, 'offroll', '编内非编和在岗状态是一回事');

// ---------- 三、不能直接改、不能重叠 ----------
const bad = async (re, fn) => { await assert.rejects(fn, re); n++; }, ctx = (sql, p) => () => db.transaction(async (t) => { await t.query("select set_config('app.span_ctx','1',true)"); await t.query(sql, p); });
await bad(/不能直接改/, () => q("insert into person_school(person_id,org,start_on) values($1,'x','2026-01-01')", [B]));
await bad(/不能直接改/, () => q('update person_school set org=$2 where id=$1', [s1, 'x']));
await bad(/不能删/, () => q('delete from person_school where id=$1', [s1]));
await bad(/person_school_once/, ctx("insert into person_school(person_id,org,start_on) values($1,'x','2026-10-01')", [A]));
await bad(/不改写/, ctx("update person_school set org='x' where id=$1", [s1]));

// ---------- 四、更正 ----------
await no(/原因/, hr, FIX, ['school', s1, { mentor: '另一位' }, ' ']);
await no(/重叠/, hr, FIX, ['school', s1, { end_on: '2027-02-10' }, '写错了']);
await no(/没有「rank」/, hr, FIX, ['school', s1, { rank: 'pi' }, '写错了']);
const s2 = (await as(hr, FIX, ['school', s1, { mentor: '另一位', role: 'phd' }, '当时登记错了']))[0].id;
eq([(await at(A, '2026-10-01')).mentor, (await at(A, '2026-10-01')).role], ['另一位', 'phd']);
eq(await one('select void_note, voided_at is not null v, mentor from person_school where id=$1', [s1]), { void_note: '当时登记错了', v: true, mentor: '某导师' }, '原来的留着');
await no(/已经更正过/, hr, FIX, ['school', s1, { mentor: 'x' }, 'x']);
const span = await as(hr, 'select * from api.person_span where person_id=$1 and part=$2', [A, 'school']);
eq([span.length, span.find((x) => x.voided).id, span.find((x) => x.id === s2).replaces, span.find((x) => x.id === s2).fields.role, span.find((x) => x.id === s2).fields.end_on], [4, s1, s1, 'phd', '2027-01-31']);

// ---------- 五、可见范围 ----------
eq((await as(b, 'select distinct person_id from api.person_span')).every((x) => x.person_id === B), true, '普通成员只看得到本人');
eq((await as(b, 'select person_id from api.person_now')).map((x) => x.person_id), [B]);
ok((await as(hr, 'select person_id from api.person_now')).length >= 4);
await no(/permission denied/, hr, 'select * from person_at($1,$2)', [A, TODAY]);

// ---------- 六、离开 ----------
await q('select person_spans_close($1,$2)', [A, '2027-03-10']); await q('select person_spans_close($1,$2)', [A, '2027-03-10']);
eq((await one('select (select count(*) from person_school where person_id=$1 and voided_at is null and end_on is null)::int + (select count(*) from person_mode where person_id=$1 and voided_at is null and end_on is null)::int + (select count(*) from person_term where person_id=$1 and voided_at is null and end_on is null)::int c', [A])).c, 0, '各段都写了止日');
eq([(await at(A, '2027-03-10')).mode, (await at(A, '2027-03-11')).mode], ['online', null]);

// ---------- 七、能重跑 ----------
const before = await one('select (select count(*) from person_school)::int a, (select count(*) from person_mode)::int b, (select count(*) from person_rank)::int c');
// 0771 给 0770 的几张视图加了列，0770 不能在它之后重跑；这两份的重跑在 arr-register、arr-steps 里验
// 0776 给 api.project 加了列，0757 同样不能在它之后重跑
// 0791 在 0754 改过的函数里标了通知级别，0754 也一样
// 0791 改写了 0762 改过的那两句话，0762 也一样
// 0788 给 0756 的视图加了列，0756 不能在它之后重跑
await run(db, files.filter((f) => f >= '0725' && f < '0770' && !/^07(5[467]|62)/.test(f)));
eq(await one('select (select count(*) from person_school)::int a, (select count(*) from person_mode)::int b, (select count(*) from person_rank)::int c'), before, '再跑一遍不添不减');

// ---------- 八、跟着状态和级别走 ----------
const spans = async (p, part) => (await q(`select ${part === 'rank' ? 'rank' : part === 'term' ? 'roster' : part === 'mode' ? 'mode' : 'role'} v, to_char(start_on,'YYYY-MM-DD') f, to_char(end_on,'YYYY-MM-DD') t from person_${part} where person_id=$1 and voided_at is null order by start_on nulls first`, [p])).map((x) => [x.v, x.f, x.t]);
const day = async (d, fn) => { await q("select set_config('app.today',$1,false)", [d]); try { return await fn(); } finally { await q("select set_config('app.today',$1,false)", [TODAY]); } };
eq([await spans(B, 'rank'), await spans(B, 'term'), await spans(B, 'school')], [[['intern', '2026-09-01', null]], [['on', '2026-09-01', null]], [['phd', '2026-09-01', null]]], '在岗时自动开段');
await as(boss, "select set_rank($1,'assistant','考核通过')", [B], '2027-01-10');
await as(hr, 'select set_person_offroll($1,true)', [B], '2027-02-01');
eq([await spans(B, 'rank'), await spans(B, 'term')], [[['intern', '2026-09-01', '2027-01-09'], ['assistant', '2027-01-10', null]], [['on', '2026-09-01', '2027-01-31'], ['off', '2027-02-01', null]]], '认定级别、标非编各换一段');
eq((await at(B, '2027-01-09')).rank, 'intern'); eq((await at(B, '2027-01-10')).rank, 'assistant');
const BR = (await one('select id from person_rank where person_id=$1 and voided_at is null order by start_on limit 1', [B])).id;
await no(/中心负责人/, hr, FIX, ['rank', BR, { start_on: '2026-09-02' }, 'x']);
await no(/认定级别/, boss, FIX, ['rank', (await one('select id from person_rank where person_id=$1 and voided_at is null and end_on is null', [B])).id, { rank: 'pi' }, 'x']);
await as(boss, FIX, ['rank', BR, { start_on: '2026-09-02' }, '到岗晚一天']); eq((await spans(B, 'rank'))[0], ['intern', '2026-09-02', '2027-01-09']);
// 离开写止日；恢复在岗重开，级别聘期从恢复那天起
await day('2027-03-01', () => q("select person_move($1,'left','leave','测试')", [B]));
eq((await one('select count(*)::int c from api.person_span where person_id=$1 and part in ($2,$3,$4,$5) and end_on is null', [B, 'school', 'mode', 'term', 'rank'])).c, 0);
await as(hr, "select restore_person($1,'回来了')", [B], '2027-03-10');
eq([(await spans(B, 'rank')).slice(-2), (await spans(B, 'term')).slice(-1)], [[['assistant', '2027-01-10', '2027-03-01'], ['assistant', '2027-03-10', null]], [['on', '2027-03-10', null]]]);
eq((await at(B, '2027-03-05')).rank, null, '离开的那几天没有级别');

await q("insert into rbac_grant(user_id,role_id,from_date,revoked_at) select $1,id,'2028-01-10','2026-12-24T04:00:00Z' from rbac_role where code='finance'", [b]);
eq((await as(hr, "select 1 from api.person_span where person_id=$1 and part='post'", [B])).length, 0, '还没生效就收回的岗位不列');

// ---------- 九、登记 ----------
const R = (await as(hr, 'select person_register($1) id', [{ name: '戊同学', joined_on: '2027-01-05', org: '武汉大学', dept: '某学院', role: 'master', mentor: '某导师', mode: 'online', city: '上海', load: 'part' }]))[0].id;
eq([await at(R, TODAY), (await one('select kind, no, work_mode, school from person where id=$1', [R]))], [{ org: '武汉大学', dept: '某学院', role: 'master', mentor: '某导师', campus: 'in', mode: 'online', city: '上海', tz: 'Asia/Shanghai', load: 'part', roster: 'on', visiting: null, rank: 'intern' }, { kind: 'master', no: 'Master-001', work_mode: 'online', school: '武汉大学' }]);
eq((await q('select 1 from api.person_span where person_id=$1 and voided', [R])).length, 0, '一次写齐，不留更正的痕迹');
await no(/没有「kind」/, hr, 'select person_register($1)', [{ name: '己', kind: 'ra' }]);
const L = (await as(hr, 'select person_register($1) id', [{ name: '庚同学', status: 'left', joined_on: '2026-01-05', left_on: '2026-06-30', role: 'phd', org: '某大学' }]))[0].id;
eq([(await at(L, '2026-06-30')).role, (await at(L, '2026-07-01')).role], ['phd', null], '补录早已离开的人，止于离开那天');

// ---------- 十、查询 ----------
const list = async (u, f) => (await as(u, 'select people_list($1) r', [f]))[0].r;
eq((await list(hr, { campus: 'in', mode: 'online', load: 'part' })).rows.map((x) => x.id), [R], '几个条件可以组合');
eq((await list(hr, { campus: 'out' })).rows.length, 0); eq((await list(hr, { roster: 'on', role: 'master' })).rows[0].campus, 'in');
ok((await list(hr, { missing: true })).rows.every((x) => x.missing.length > 0)); eq((await list(hr, { q: '戊' })).rows[0].missing, []);
eq((await list(b, {})).rows[0].missing, null, '缺项只给维护人员的岗位');
await no(/没有「xx」/, hr, 'select people_list($1)', [{ xx: 1 }]);
const pd = async (u, p, d) => (await as(u, 'select person_day($1,$2) r', [p, d]))[0].r;
eq([(await pd(hr, B, '2026-10-01')).rank, (await pd(hr, B, '2026-10-01')).role_label, (await pd(b, R, TODAY)).scope, (await pd(b, null, null)).person_id], ['intern', '博士', 'none', B]);
const card = async (u, p) => (await as(u, 'select person_card($1) r', [p]))[0].r;
eq([(await card(hr, R)).now.city, (await card(hr, R)).assets, (await card(hr, R)).missing], ['上海', [], []]);
eq((await as(hr, 'select people_actions($1,$2) r', ['person', R]))[0].r.actions.filter((x) => /^person_/.test(x.action)).map((x) => [x.action, x.ok]), [['person_school_set', true], ['person_mode_set', true], ['person_term_set', true], ['person_span_fix', true], ['person_education_save', true], ['person_contract_save', false]]);
eq((await as(b, 'select people_actions($1,$2) r', ['person', B]))[0].r.actions.filter((x) => /^person_/.test(x.action)).some((x) => x.ok), false);

// 本校写法、城市时区在设置里改
await as(boss, "select set_rule_param('home_org',$1)", [JSON.stringify(['武汉大学', '本校'])]); eq((await one("select campus_of('本校') a, campus_of('WHU') b")), { a: 'in', b: 'out' });
await no(/至少写一项/, boss, "select set_rule_param('home_org','[]')"); await no(/没有「Mars\/X」/, boss, "select set_rule_param('city_tz',$1)", [JSON.stringify({ 某地: 'Mars/X' })]); await no(/权限|无权|不能/, b, "select set_rule_param('home_org','[\"x\"]')");

// ---------- 十一、提醒财务 ----------
const pc = async () => (await one('select count(*)::int c from payroll_check')).c, box = async () => (await one('select count(*)::int c from feishu_outbox')).c, tk = async () => (await one('select count(*)::int c from task')).c;
const many = []; for (let i = 0; i < 75; i++) many.push((await one("insert into person(name,status,rank,kind,joined_on) values($1,'active','intern',$2,null) returning id", [`某人${i}`, i % 3 === 0 ? 'ri' : i % 3 === 1 ? 'ra' : 'master'])).id);
const c0 = [await pc(), await box(), await tk()];
for (const [i, p] of many.entries()) await as(hr, SET, [p, null, i % 2 ? '武汉大学' : '某某公司', null, i % 3 === 2 ? 'master' : i % 3 ? 'phd' : 'undergrad', null]);
eq([await pc(), await box(), await tk()], c0, '75 个空单位逐个补填，提醒、消息、任务都不变');
await as(hr, SET, [many[2], TODAY, '某某公司', null, 'staff', null]); eq(await pc(), c0[0] + 1, '硕士换成在职，只多一条');
await as(hr, SET, [many[5], TODAY, '某某公司', null, 'phd', null]); eq(await pc(), c0[0] + 2, '旧的触发器不再多开一条');
await as(hr, SET, [many[8], TODAY, '某某公司', null, 'master', null]); eq(await pc(), c0[0] + 2, '只改单位不提');

// ---------- 十二、旧数据迁入 ----------
const old = new PGlite(), o1 = async (s, p) => (await old.query(s, p)).rows[0];
await run(old, files.filter((f) => f < '0725')); await old.query("select set_config('app.today',$1,false)", [TODAY]);
const mk = async (nm, kind, status, joined, left = null, x = {}) => (await o1('insert into person(name,kind,status,joined_on,left_on,rank,school,mentor,work_mode) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', [nm, kind, status, joined, left, x.rank ?? 'intern', x.school ?? null, x.mentor ?? null, x.mode ?? null])).id;
const P1 = await mk('甲', 'phd', 'active', '2026-05-01', null, { rank: 'researcher', school: '武汉大学' }), P2 = await mk('乙', 'ra', 'active', null), P3 = await mk('丙', 'visitor', 'offroll', '2026-05-01'), P4 = await mk('丁', 'master', 'left', '2026-01-01', '2026-06-30'), P5 = await mk('戊', 'ri', 'active', '2026-05-01', null, { rank: 'pi' });
for (const [p, f, t, d] of [[P1, 'intern', 'assistant', '2026-07-01'], [P1, 'assistant', 'researcher', '2026-10-01'], [P5, 'intern', 'assistant', '2026-07-01']]) await old.query('insert into rank_change(person_id,from_rank,to_rank,basis,decided_at) values($1,$2,$3,$4,$5)', [p, f, t, '测试', d + 'T04:00:00Z']);
const cnt = async () => o1('select (select count(*) from payroll_check)::int p, (select count(*) from feishu_outbox)::int f, (select count(*) from task)::int t, (select count(*) from object_event)::int e, (select md5(string_agg(to_jsonb(x)::text, chr(10) order by x.id)) from (select id,kind,status,rank,school,mentor,work_mode,joined_on from person) x) h');
const c1 = await cnt(); await run(old, files.filter((f) => f.startsWith('0725') || f.startsWith('0726'))); eq(await cnt(), c1, '迁入前后提醒、消息、任务、事件条数一致，档案原样');
const oat = async (p, d) => (await old.query('select * from person_at($1,$2)', [p, d])).rows[0];
eq([(await oat(P1, '2026-06-30')).rank, (await oat(P1, '2026-07-01')).rank, (await oat(P1, TODAY)).rank, (await oat(P1, '2026-04-30')).rank, (await oat(P1, TODAY)).campus], ['intern', 'assistant', 'researcher', null, 'in'], '级别按认定经过还原');
eq([(await oat(P2, TODAY)).role, (await oat(P2, '2020-01-01')).rank, (await oat(P2, TODAY)).mode, (await oat(P2, TODAY)).campus], [null, 'intern', null, null], '研究助理不带学校身份；起始不详；参与方式和校内外不猜');
eq([(await oat(P3, TODAY)).visiting, (await oat(P3, TODAY)).roster, (await oat(P4, '2026-06-30')).role, (await oat(P4, '2026-07-01')).role, (await oat(P5, '2026-06-01')).rank], [true, 'off', 'master', null, 'pi'], '经过对不上现在的，只记现在这一级');
const sz = async () => o1('select (select count(*) from person_school)::int a, (select count(*) from person_mode)::int b, (select count(*) from person_term)::int c, (select count(*) from person_rank)::int d');
const s0 = await sz(); await run(old, files.filter((f) => f.startsWith('0725') || f.startsWith('0726'))); eq(await sz(), s0, '再跑一遍不添不减');

console.log(`person-spans：${n} 项通过`);
process.exit(0);
