// 进来、离开和约时间（0728）：录用时填的开成第一段、再次加入另开新段、离开九样收干净才办结、以后的日期到那天才生效、两边当地时间按时区库换算。
// 只用虚构人员和虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { build } = createRequire(new URL('../web/package.json', import.meta.url))('esbuild');
let n = 0, seq = 0; const TODAY = '2027-03-15'; let now = TODAY;
const ok = (v, why) => { assert.ok(v, why); n++; };
const eq = (a, b, why) => { assert.deepEqual(a, b, ...(why ? [why] : [])); n++; };
const db = new PGlite(), q = async (s, p = []) => (await db.query(s, p)).rows, one = async (s, p) => (await q(s, p))[0];
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const day = async (d) => { now = d; await q("select set_config('app.today',$1,false)", [d]); };
await day(TODAY);
const as = async (uid, sql, p = []) => {
  await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid || '']);
  await db.exec('set role app_api');
  try { return await q(sql, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false), set_config('app.role_cache','',false)"); }
};
const no = async (re, uid, sql, p = []) => { let e; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `应当拒绝：${sql}`); assert.match(e.message, re); n++; };
const user = async (name, role = 'member', rank = 'intern', grant) => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testjl${String(++seq).padStart(4, '0')}`])).id;
  await q("insert into person(name,user_id,status,rank,kind,joined_on) values($1,$2,'active',$3,'ri','2026-09-01')", [name, id, rank]);
  if (grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, grant]);
  return id;
};
const pid = async (u) => (await one('select id from person where user_id=$1', [u])).id;
await q("insert into admission_quota(year,kind,quota) select 2027, k, 9 from unnest(array['phd','postdoc','ra']) k");
const D = await user('甲负责人', 'director', 'director'), HR = await user('乙人事', 'member', 'assistant', 'hr'), PLAIN = await user('丙成员');
const spans = async (t, p, cols) => q(`select ${cols}, start_on::text as a, end_on::text as b from person_${t} where person_id=$1 and voided_at is null order by start_on nulls first`, [p]);
const apply = async (name, o = {}) => (await as(HR, "select save_candidate(null,$1,$2,null,'本科',$3,$4,'虚构方向',null,'研究实习','自荐',null,null,null) id", [name, `jl${++seq}@example.invalid`, o.grad ?? null, o.school ?? null]))[0].id;
const FILL = 'select candidate_fill($1,$2::jsonb)', fill = (u, id, f) => as(u, FILL, [id, JSON.stringify(f)]);
const decision = async (kind, ref) => (await one("select id from center_decision where kind=$1 and ref_id=$2 and status='open'", [kind, ref])).id;
const hire = async (id, kind) => { await as(HR, "select submit_candidate($1,$2,'虚构理由')", [id, kind]); await as(D, 'select decide_center($1,true)', [await decision('admission', id)]); return one('select * from person where candidate_id=$1', [id]); };
const nine = async (u, p) => Object.fromEntries((await as(u, 'select leave_check($1) c', [p]))[0].c.rows.map((r) => [r.key, r]));

// ---------- 一、录用和入职 ----------
const a = await apply('丁申请人', { school: '虚构大学', grad: '2028-06' });
await no(/没有「school」/, HR, FILL, [a, '{"school":"x"}']);
await no(/参与方式只能是/, HR, FILL, [a, '{"join_mode":"远程"}']);
await no(/中心负责人/, HR, FILL, [a, '{"join_roster":"off"}']);
await no(/无权|recruit/, PLAIN, FILL, [a, '{"city":"伦敦"}']);
await fill(HR, a, { city: '伦敦', join_mode: 'online', join_load: 'part', join_city: '伦敦市' });
await as(HR, "select submit_candidate($1,'ri','虚构理由')", [a]);
await fill(D, a, { join_roster: 'off', join_visiting: 'true' });
const card = (await as(HR, 'select candidate_card($1) c', [a]))[0].c.candidate;
eq([card.city, card.tz, card.join_mode, card.join_city, card.join_load, card.join_roster, card.join_visiting], ['伦敦', 'Europe/London', 'online', '伦敦', 'part', 'off', true]);
await as(D, 'select decide_center($1,true)', [await decision('admission', a)]);
await no(/已有结论/, HR, FILL, [a, '{"city":"巴黎"}']);
let p = await one('select * from person where candidate_id=$1', [a]);
eq((await spans('school', p.id, 'org')).length + (await spans('mode', p.id, 'mode')).length + (await spans('term', p.id, 'roster')).length, 0, '没到岗不开段');
await as(HR, "select confirm_onboard($1,'2027-03-10')", [p.id]);
eq(await spans('school', p.id, 'org, dept, role, mentor'), [{ org: '虚构大学', dept: null, role: null, mentor: null, a: '2027-03-10', b: null }], '没写的留空');
eq(await spans('mode', p.id, 'mode, city, tz, load'), [{ mode: 'online', city: '伦敦', tz: 'Europe/London', load: 'part', a: '2027-03-10', b: null }]);
eq(await spans('term', p.id, 'roster, visiting'), [{ roster: 'off', visiting: true, a: '2027-03-10', b: null }]);
eq((await spans('rank', p.id, 'rank')).map((x) => x.a), ['2027-03-10']);
eq((await one('select status from person where id=$1', [p.id])).status, 'offroll', '录用时定的非编');
// 来读博士的：申请里的学校是原来的，单位留空；什么都没填的，参与方式不开段
const b = await hire(await apply('戊博士', { school: '原来的大学', grad: '2027-06' }), 'phd');
await as(HR, 'select confirm_onboard($1)', [b.id]);
eq(await spans('school', b.id, 'org, role'), [{ org: null, role: 'phd', a: TODAY, b: null }]);
eq(await spans('mode', b.id, 'mode'), [], '没填不默认');
eq((await spans('term', b.id, 'roster, visiting'))[0].roster, 'on');
// 已经毕业的，不把原来的学校当现在的单位
const c = await hire(await apply('己已毕业', { school: '虚构大学', grad: '2026-06' }), 'ra');
await as(HR, 'select confirm_onboard($1)', [c.id]);
eq(await spans('school', c.id, 'org'), []);
// 开段本身不给财务添核对事项（入职办完时原有的那一条照旧）
eq((await one('select count(*)::int c from payroll_check where person_id = any($1::uuid[])', [[p.id, b.id, c.id]])).c, 0);

// ---------- 二、离开：九样 ----------
const PU = (await one("insert into app_user(name,role,feishu_open_id) values('丁申请人','member','ou_testjl_p') returning id")).id;
await q('delete from person where user_id=$1 and id<>$2', [PU, p.id]); await q('update person set user_id=$1 where id=$2', [PU, p.id]); await q('update app_user set active=true where id=$1', [PU]);
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2027-03-12' from rbac_role where code='hr'", [PU]);
const quiet = async (fn) => { await db.exec('set session_replication_role = replica'); try { return await fn(); } finally { await db.exec('set session_replication_role = origin'); } };
const T1 = (await quiet(() => one("insert into project(code,name,kind,owner_id,active,layer) values('JL1','虚构课题','project',$1,true,'big') returning id", [D]))).id;
const U1 = (await quiet(() => one("insert into project(code,name,kind,owner_id,active,layer,parent_id,recruiting) values('JL1-01','虚构单元','project',$1,true,'paper',$2,true) returning id", [PU, T1]))).id;
const res = (await one("insert into resource(kind,name) values('asset','虚构显示器') returning id")).id;
await q("insert into resource_allocation(resource_id,user_id,from_date,asset_no) values($1,$2,'2027-03-11','ZC-0001')", [res, PU]);
let r = await nine(HR, p.id);
eq([r.school.state, r.mode.state, r.rank.state, r.term.state, r.post.state, r.account.state, r.own.state, r.pay.state], ['now', 'now', 'now', 'now', 'now', 'now', 'now', 'none']);
eq(r.mode.text, '线上 · 兼职 · 伦敦');
ok(r.own.items.some((x) => /虚构显示器.*ZC-0001/.test(x.title)) && r.own.items.some((x) => x.title.includes('虚构单元')), '名下的设备和单元从业务里查出来');
eq((await as(PLAIN, 'select leave_check($1) c', [p.id]))[0].c.rows, [], '别人看不到');
ok((await as(PU, 'select leave_check($1) c', [p.id]))[0].c.rows.length === 9, '本人看得到');
const out0 = (await one("select count(*)::int c from salary_line")).c;
// 以后的日期：到那天才生效
await as(HR, "select register_leave($1,'2027-03-20','voluntary','虚构原因')", [p.id]);
await as(D, 'select decide_center($1,true)', [await decision('removal', p.id)]);
await day('2027-03-19'); await q('select leave_tick()');
eq([(await one('select status from person where id=$1', [p.id])).status, (await spans('school', p.id, 'org'))[0].b, (await one('select active from app_user where id=$1', [PU])).active], ['offroll', null, true], '前一天什么都不动');
await day('2027-03-20'); await q('select leave_tick()');
for (const t of ['school', 'mode', 'term', 'rank']) eq((await spans(t, p.id, 'id')).map((x) => x.b), ['2027-03-20'], `${t} 止于离开日`);
eq((await one('select to_date::text d, revoked_at is not null r from rbac_grant where user_id=$1', [PU])), { d: '2027-03-20', r: true }, '岗位止于离开日');
eq((await one('select active from app_user where id=$1', [PU])).active, false);
r = await nine(HR, p.id);
eq([r.school.state, r.mode.state, r.term.state, r.rank.state, r.post.state], ['done', 'done', 'done', 'done', 'done']);
eq([r.account.state, r.own.state], ['open', 'open']);
// 每一件写现在办得了的人；一个都没有的写空，由中心负责人收，他确实办得了
const by = (rows, re) => [...rows.account.items, ...rows.own.items].find((x) => re.test(x.title));
eq([by(r, /虚构显示器/).by, by(r, /作废他发给智能体/).by], ['', ''], '没有财务岗时没有别人能办');
const FN = await user('己财务', 'finance');
r = await nine(HR, p.id);
eq([by(r, /虚构显示器/).by, by(r, /作废他发给智能体/).by], ['己财务', ''], '设备由财务岗收；智能体令牌只有中心负责人能收');
const byD = await nine(D, p.id);
ok([...byD.account.items, ...byD.own.items].filter((x) => x.kind === 'action' || x.kind === 'aldine').every((x) => x.can === true), '中心负责人每一件都能点');
eq((await one("select count(*)::int c from salary_line")).c, out0, '工资表不动');
const ex = async () => one('select * from hr_exit where person_id=$1 order by created_at desc limit 1', [p.id]);
const verify = async () => as(HR, "select hr_action('exit',$1,'verify','{}',$2)", [(await ex()).id, (await ex()).revision]);
eq((await ex()).state, 'approved');
let err = ''; try { await verify(); } catch (e) { err = e.message; } ok(/账号（/.test(err) && /名下的东西（.*虚构显示器/.test(err), `写明哪几样没收：${err}`);
// 「还没收的」一件一行：能在行内办的带着编号和能不能办；同一件事不列两遍
const at = async (uid) => Object.values(await nine(uid, p.id)).flatMap((x) => x.items ?? []);
const seen = await at(D), unit = seen.filter((x) => x.title.includes('虚构单元'));
eq([unit.length, unit[0].kind], [1, 'handover'], '单元的负责人和它的交接合成一行');
eq(new Set(seen.map((x) => x.title)).size, seen.length, '没有重复的行');
ok(seen.some((x) => x.kind === 'aldine' && x.title === '作废他发给智能体的 Aldine 令牌' && x.can && x.id), '令牌那一行中心负责人能当场办');
ok((await at(HR)).filter((x) => x.kind === 'aldine').every((x) => !x.can), '没有权限的人只看，不能办');
eq((await one("select count(*)::int c from hr_handover where exit_id=$1 and not done", [(await ex()).id])).c, seen.filter((x) => x.kind === 'handover').length, '没办完的交接都在表里');
// 逐项收回：交接办完、账号收完，设备没还仍不办结
for (const h of await q('select id from hr_handover where exit_id=$1 and not done', [(await ex()).id])) { await as(HR, "select hr_action('handover',$1,'assign',$2::jsonb,0)", [h.id, JSON.stringify({ assignee_id: HR })]); await as(HR, "select hr_action('handover',$1,'complete','{\"note\":\"虚构已接\"}',0)", [h.id]); }
await q("update project set owner_id=$1 where id=$2", [HR, U1]);
for (const x of seen.filter((x) => x.kind === 'aldine')) await as(D, "select aldine_manual_done($1,true,'虚构已作废')", [x.id]);
await q("update leave_action set status='done', done_at=now() where person_id=$1 and status='pending' and kind<>'asset'", [p.id]);
r = await nine(HR, p.id);
eq([r.account.state, r.own.items.map((x) => /虚构显示器/.test(x.title))], ['done', [true]], '只剩没还的设备'); eq((await ex()).state, 'approved');
await q("update resource_allocation set returned_on='2027-03-20' where user_id=$1", [PU]);
await q("update leave_action set status='done', done_at=now() where person_id=$1 and status='pending'", [p.id]); await q('select leave_tick()');
eq((await ex()).state, 'completed', '九样都收干净才办结');
eq(Object.values(await nine(HR, p.id)).filter((x) => x.state === 'open'), []);

// ---------- 三、再次加入：另开新段，旧段不动 ----------
await day('2027-06-01');
const old = await q("select id, start_on, end_on, org from person_school where person_id=$1", [p.id]);
const a2 = await apply('丁申请人', { school: '另一所大学' });
await as(HR, "select submit_candidate($1,'ri','虚构再来')", [a2]); await as(HR, 'select check_candidate_person($1,$2)', [a2, p.id]); await fill(D, a2, { join_mode: 'offline' });
await as(D, 'select decide_center($1,true)', [await decision('admission', a2)]);
await no(/上次离开/, HR, "select confirm_onboard($1,'2027-03-20')", [p.id]);
await as(HR, 'select confirm_onboard($1)', [p.id]);
eq((await spans('school', p.id, 'org')), [{ org: '虚构大学', a: '2027-03-10', b: '2027-03-20' }, { org: '另一所大学', a: '2027-06-01', b: null }]);
eq((await spans('mode', p.id, 'mode, city, load')).at(-1), { mode: 'offline', city: null, load: null, a: '2027-06-01', b: null }, '只取这次申请的，不沿用上次');
eq((await spans('term', p.id, 'roster, visiting')).map((x) => [x.roster, x.a, x.b]), [['off', '2027-03-10', '2027-03-20'], ['on', '2027-06-01', null]]);
eq(await q('select id, start_on, end_on, org from person_school where id = any($1::uuid[])', [old.map((x) => x.id)]), old, '旧段原样');
// 恢复在岗：学校身份、参与方式从当天起接着记
const go = await pid(PLAIN);
await as(HR, "select person_school_set($1,'2027-05-01','虚构学院',null,'master','虚构导师')", [go]); await as(HR, "select person_mode_set($1,'2027-05-01','both','多伦多','full')", [go]);
await as(HR, "select register_leave($1,'2027-06-01','voluntary','虚构')", [go]); await as(D, 'select decide_center($1,true)', [await decision('removal', go)]);
await day('2027-06-05'); await as(HR, "select restore_person($1,'虚构回来')", [go]);
eq((await spans('school', go, 'org, role, mentor')).at(-1), { org: '虚构学院', role: 'master', mentor: '虚构导师', a: '2027-06-05', b: null });
eq((await spans('mode', go, 'mode, city, load')).map((x) => [x.city, x.a, x.b]), [['多伦多', '2027-05-01', '2027-06-01'], ['多伦多', '2027-06-05', null]]);

// ---------- 四、两边当地时间 ----------
await day('2029-10-27');
await as(HR, "select person_mode_set($1,'2026-09-01','online','伦敦','full')", [await pid(HR)]);
await q("insert into dmeet(host_id,guest_id,starts_at,minutes,status) values($1,$2,'2029-10-27T20:00+08','30','booked'),($1,$2,'2029-10-29T20:00+08','30','booked')", [D, HR]);
const ms = await as(HR, 'select starts_at, host_place, guest_place from api.dmeet order by starts_at');
eq(ms.map((x) => [x.host_place, x.guest_place?.tz]), [[null, 'Europe/London'], [null, 'Europe/London']]);
const src = await build({ entryPoints: ['web/src/localTime.ts'], bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'text' },
  plugins: [{ name: 'stub', setup(x) { x.onResolve({ filter: /mainTask$|i18n$/ }, (y) => ({ path: y.path, namespace: 's' }));
    x.onLoad({ filter: /mainTask/, namespace: 's' }, () => ({ contents: "export const bjAt=(v)=>new Date(v).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})" }));
    x.onLoad({ filter: /i18n/, namespace: 's' }, () => ({ contents: "export const t=(s,a={})=>s.replace(/\\{(\\w+)\\}/g,(_,k)=>a[k])" })); } }] });
const { localTimes, bothTimes } = await import(`data:text/javascript;base64,${Buffer.from(src.outputFiles[0].text).toString('base64')}`);
const LON = { city: '伦敦', tz: 'Europe/London' }, NY = { city: '纽约', tz: 'America/New_York' };
eq(ms.map((x) => bothTimes(x.starts_at, [x.host_place, x.guest_place])), ['北京 10/27 20:00 · 伦敦 10/27 13:00', '北京 10/29 20:00 · 伦敦 10/29 12:00'], '夏令时前后差一小时');
eq(localTimes('2027-01-05T09:00:00+08:00', [NY, NY], '2027-01-05T09:30:00+08:00'), ['纽约 01/04 20:00–20:30'], '日期按当地算，重复的城市只写一次');
eq(localTimes('2027-01-05T13:00:00+08:00', [NY], '2027-01-05T13:30:00+08:00'), ['纽约 01/05 00:00–00:30'], '当地零点写 00');
eq([bothTimes('2027-01-05T09:00:00+08:00', []), bothTimes('2027-01-05T09:00:00+08:00', [null, { city: '新加坡', tz: 'Asia/Singapore' }])], ['01/05 09:00', '01/05 09:00'], '没有城市、钟点相同的只写北京时间');
eq(localTimes(null, [LON]), []);
const td = (await q("select title from my_todo_all where user_id=$1 and title like '面谈：%' order by title", [HR])).map((x) => x.title);
ok(td.some((x) => x.includes('10-27 20:00（北京时间；伦敦 10-27 13:00）')) && td.some((x) => x.includes('10-29 20:00（北京时间；伦敦 10-29 12:00）')), `待办写两边时间：${td}`);
// 面试：申请人的城市跟着申请走
const ia = await apply('庚远方', {}); await fill(HR, ia, { city: '纽约' });
await quiet(() => q("insert into hr_application(candidate_id,candidate_name,kind,owner_id,second_manager_id,approver_id,judge1_id,judge2_id,state,confirmed_start,confirmed_end) values($1,'庚远方','ri',$2,$2,$3,$3,$2,'scheduled','2029-10-29T20:00+08','2029-10-29T20:30+08')", [ia, HR, D]));
const pl = (await as(HR, 'select places from api.hr_application where candidate_id=$1', [ia]))[0].places;
eq(pl.first.map((x) => x.city).sort(), ['伦敦', '纽约'].sort()); eq((await as(HR, "select places from api.hr_interview_calendar where candidate_name='庚远方'"))[0].places, pl.first);
eq((await as(HR, 'select candidate_card($1) c', [ia]))[0].c.interviews[0].places, pl);
console.log(`join-leave: ${n} 项通过`);
process.exit(0);
