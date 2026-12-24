// 人员在中心的各段（0725、0726）：学校身份、参与方式、聘期、层级各记起止日期，不重叠、不直接改、更正留原来的，按日期查得到当时。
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
await run(db, files.filter((f) => f >= '0725'));
eq(await one('select (select count(*) from person_school)::int a, (select count(*) from person_mode)::int b, (select count(*) from person_rank)::int c'), before, '再跑一遍不添不减');

console.log(`person-spans：${n} 项通过`);
process.exit(0);
