// 中心负责人布置的主线任务（0614）：毕业论文研究单元的标记（每人一个）、硕士的默认合作者、任务下达与判定、按期发币、逾期、总开关。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
let clock = { today: '2026-12-14', now: '2026-12-14T10:00:00+08:00' };
const setClock = async (today, now) => { clock = { today, now }; };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', clock.today, clock.now]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = async (sql, p = []) => { await ctx(null); return q(sql, p); };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, kind, role = 'member') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind) values($1,$2,'active',$3)", [name, id, kind]);
  return id;
};
const D = await user('虚构中心负责人', 'teacher', 'director');
const T = await user('虚构课题负责人', 'teacher');
const TP = await user('虚构博士课题负责人', 'phd');
const M = await user('虚构硕士', 'master');
const M2 = await user('虚构硕士乙', 'master');
const P = await user('虚构博士', 'phd');
const R = await user('虚构RA', 'ra');
const PD = await user('虚构博士后', 'postdoc');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [T])).id;
const topic2 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-U','虚构课题乙',$1,'big',true,false,'project') returning id", [TP])).id;
const mk = async (code, owner, par = topic, proposed = false) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,applied_at) values($1,$1,$2,'paper',$3,true,$4,'project','2026-11-20',now()) returning id", [code, owner, par, proposed])).id;
const uM = await mk('DEMO-T-01', M), uM_b = await mk('DEMO-T-02', M), uP = await mk('DEMO-T-03', P), uM2 = await mk('DEMO-U-01', M2, topic2), uR = await mk('DEMO-T-04', R);
const members = async (u) => (await q('select pr.user_id from project_member m join person pr on pr.id = m.person_id where m.project_id = $1 and m.left_on is null', [u])).map((r) => r.user_id);

// ---------- 一、标记：负责人本人，每人一个 ----------
await raises(/负责人本人/, () => call(P, 'select set_unit_thesis($1,true)', [uM]));
let msg = (await call(M, 'select set_unit_thesis($1,true) m', [uM]))[0].m;
assert.match(msg, /虚构课题负责人加入名单/); n++;
assert.match(msg, /须有一位博士研究生或博士后/, '课题负责人是教师：照样加，另提示须有博士研究生或博士后'); n++;
assert.ok((await members(uM)).includes(T), '硕士标记后课题负责人进名单'); n++;
await raises(/每人只标记一个/, () => call(M, 'select set_unit_thesis($1,true)', [uM_b]));
await raises(/duplicate|unique/, () => q('update project set thesis = true where id = $1', [uM_b]));   // 库里也挡
let tu = await call(M, 'select * from api.thesis_unit where id = $1', [uM]);
assert.equal(tu[0].need_senior, true); n++;
await q("insert into project_member(project_id,person_id,joined_on) values($1,(select id from person where user_id=$2),'2026-12-14')", [uM, PD]);
tu = await call(M, 'select need_senior from api.thesis_unit where id = $1', [uM]);
assert.equal(tu[0].need_senior, false, '博士后加入后不再提示'); n++;
// 课题负责人是博士研究生：加入后即无提示
msg = (await call(M2, 'select set_unit_thesis($1,true) m', [uM2]))[0].m;
assert.match(msg, /虚构博士课题负责人加入名单/); assert.doesNotMatch(msg, /须有一位/); n++;
// 博士研究生标记：不加人
msg = (await call(P, 'select set_unit_thesis($1,true) m', [uP]))[0].m;
assert.equal((await members(uP)).length, 0); assert.match(msg, /已标记/); n++;
// 重新提交申请（名单按申请表重排）后补上默认合作者
await q('delete from project_member where project_id = $1', [uM2]);
await q('update project set applied_at = now() + interval \'1 second\' where id = $1', [uM2]);
assert.ok((await members(uM2)).includes(TP), '重新提交后补上默认合作者'); n++;
// 换负责人即取消标记
await q('update project set owner_id = $1 where id = $2', [R, uP]);
assert.equal((await one('select thesis from project where id = $1', [uP])).thesis, false); n++;
await q('update project set owner_id = $1 where id = $2', [P, uP]);
await call(P, 'select set_unit_thesis($1,true)', [uP]);
// 取消再标另一个
await call(M, 'select set_unit_thesis($1,false)', [uM]);
await call(M, 'select set_unit_thesis($1,true)', [uM_b]);
await call(M, 'select set_unit_thesis($1,false)', [uM_b]);

// ---------- 二、任务：总开关关着什么都不做 ----------
const A = (await one("select id, due_at, active, kinds from director_task where code = 'thesis_unit'"));
const B = (await one("select id, starts_on from director_task where code = 'thesis_biweekly'"));
assert.ok(A.active && A.kinds.includes('phd') && A.kinds.includes('master')); n++;
assert.equal(new Date(A.due_at).toISOString(), '2026-12-17T07:00:00.000Z', '没有排期时按 12-17 15:00（北京时间）'); n++;
assert.equal(String(B.starts_on.toISOString?.() ?? B.starts_on).slice(0, 10), '2026-12-21'); n++;
assert.equal((await sys('select director_task_tick() k'))[0].k, 0); n++;
assert.equal((await one('select count(*)::int c from director_task_item')).c, 0, '开关关着不下达'); n++;
assert.equal((await call(M, "select count(*)::int c from api.my_todo where kind like 'w_dtask%'"))[0].c, 0); n++;
await raises(/当前角色不能执行此操作|permission denied/, () => call(M, 'select director_task_tick()'));

// ---------- 三、打开：下达给在岗的博士、硕士 ----------
await q("update path_param set value = 'true' where key = 'director_task_on'");
await sys('select i_tick()');
const items = await q("select user_id, status from director_task_item where task_id = $1", [A.id]);
assert.deepEqual(new Set(items.map((r) => r.user_id)), new Set([TP, M, M2, P]), '对象为博士、硕士，RA、博士后、教师不在内'); n++;
// 已标记的（M2、P）判定完成，按期发 20 名义币
const done = await q("select user_id, status, coins from director_task_item where task_id = $1 and status = 'done'", [A.id]);
assert.deepEqual(new Set(done.map((r) => r.user_id)), new Set([M2, P])); n++;
assert.equal(Number(done[0].coins), 20); n++;
assert.equal(Number((await one("select sum(amount) s from coin_task_award where user_id = $1 and code = 'dtask_thesis_unit'", [P])).s), 20); n++;
// 待办：M 有一条，链到主线任务页
let td = await call(M, "select kind, link from api.my_todo where kind like 'w_dtask%'");
assert.deepEqual(td, [{ kind: 'w_dtask', link: '#/tasks/main' }]); n++;
// 标记了即从待办消失（不等下一轮检查），条目页显示已完成
await call(M, 'select set_unit_thesis($1,true)', [uM]);
assert.equal((await call(M, "select count(*)::int c from api.my_todo where kind like 'w_dtask%'"))[0].c, 0); n++;
assert.equal((await call(M, 'select status from api.director_task_item where task_id = $1', [A.id]))[0].status, 'done'); n++;
// 成员只看到本人的条目，中心负责人看全部
assert.equal((await call(M, 'select count(*)::int c from api.director_task_item'))[0].c, 1); n++;
assert.equal((await call(D, 'select count(*)::int c from api.director_task_item'))[0].c, 4); n++;
await sys('select director_task_tick()');
assert.equal(Number((await one('select coins from director_task_item where task_id = $1 and user_id = $2', [A.id, M])).coins), 20); n++;

// ---------- 四、逾期：截止后没做的记逾期，仍可做完但不再发币 ----------
await call(TP, 'select set_unit_thesis($1,false)', [uM2]).catch(() => {});   // TP 不是负责人，不能取消（这里只是确认不影响）
await setClock('2026-12-17', '2026-12-17T15:30:00+08:00');
await sys('select i_tick()');
const late = await one('select status, overdue_at from director_task_item where task_id = $1 and user_id = $2', [A.id, TP]);
assert.equal(late.status, 'overdue'); n++;
assert.ok((await one("select count(*)::int c from object_event where obj_kind = 'director_task_item' and event = 'overdue'")).c >= 1); n++;
td = await call(TP, "select kind, title from api.my_todo where kind like 'w_dtask%'");
assert.equal(td[0].kind, 'w_dtask_late'); assert.match(td[0].title, /已逾期/); n++;
const tpUnit = await mk('DEMO-U-02', TP, topic2);
await call(TP, 'select set_unit_thesis($1,true)', [tpUnit]);
await sys('select director_task_tick()');
const lateDone = await one('select status, coins from director_task_item where task_id = $1 and user_id = $2', [A.id, TP]);
assert.equal(lateDone.status, 'done'); assert.equal(Number(lateDone.coins), 0, '逾期做完不发币'); n++;
assert.equal((await one("select count(*)::int c from coin_ledger where user_id = $1 and amount < 0", [TP])).c, 0, '逾期不扣币'); n++;

// ---------- 五、按期的双周表任务：登记日下达，当天 24:00 截止，每期一条 ----------
await setClock('2026-12-21', '2026-12-21T09:00:00+08:00');
await sys('select director_task_tick()');
const bi = await q('select user_id, project_id, period_start, due_at from director_task_item where task_id = $1 order by user_id', [B.id]);
assert.deepEqual(new Set(bi.map((r) => r.project_id)), new Set([uM, uM2, uP, tpUnit]), '每个毕业论文研究单元的负责人一条'); n++;
assert.equal(new Date(bi[0].due_at).toISOString(), '2026-12-21T16:00:00.000Z', '登记日当天 24:00（北京时间）截止'); n++;
td = await call(P, "select link from api.my_todo where kind = 'w_dtask'");
assert.equal(td[0].link, `#/unit/${uP}/biweekly`); n++;
await q("insert into biweekly_report(project_id,period_start,question,done,changed_judgment,next_plan,submitted_by,submitted_at) values($1,'2026-12-21','问','做','判','计',$2,'2026-12-21T12:00:00+08:00')", [uP, P]);
await setClock('2026-12-22', '2026-12-22T00:30:00+08:00');
await sys('select director_task_tick()');
const st = Object.fromEntries((await q('select project_id, status, coins from director_task_item where task_id = $1', [B.id])).map((r) => [r.project_id, r]));
assert.equal(st[uP].status, 'done'); assert.equal(Number(st[uP].coins), 0, '双周表任务本身不另计币'); n++;
assert.equal(st[uM].status, 'missed', '双周表不补登：逾期即未完成'); n++;
assert.equal((await call(M, "select count(*)::int c from api.my_todo where kind like 'w_dtask%'"))[0].c, 0, '未完成的不留在待办'); n++;
// 不是登记日不下达；下一期另一条
await setClock('2026-12-28', '2026-12-28T09:00:00+08:00');
await sys('select director_task_tick()');
assert.equal((await one('select count(*)::int c from director_task_item where task_id = $1', [B.id])).c, 4); n++;
await setClock('2027-01-04', '2027-01-04T09:00:00+08:00');
await sys('select director_task_tick()');
assert.equal((await one('select count(*)::int c from director_task_item where task_id = $1', [B.id])).c, 4, '2027-01-04 一期起双周表不再下达（0712 的 ends_on）'); n++;
await q('update director_task set ends_on = null where id = $1', [B.id]);
await sys('select director_task_tick()');
assert.equal((await one('select count(*)::int c from director_task_item where task_id = $1', [B.id])).c, 8, '没有截止日的按期任务，每期各一条'); n++;
// 研究单元取消标记：这一期的条目撤销，不算逾期
await call(M, 'select set_unit_thesis($1,false)', [uM]);
await sys('select director_task_tick()');
assert.equal((await one("select status from director_task_item where task_id = $1 and project_id = $2 and period_start = '2027-01-04'", [B.id, uM])).status, 'cancelled'); n++;

// ---------- 六、布置新任务：只有中心负责人；条件只能选正则会判定的 ----------
await raises(/无权|42501|中心负责人|当前角色/, () => call(M, "select director_task_save(null,'虚构任务',null,'phd','thesis_unit','2027-02-01T10:00:00+08:00',null,null,'meet',false)"));
await raises(/完成条件/, () => call(D, "select director_task_save(null,'虚构任务',null,'phd','whatever','2027-02-01T10:00:00+08:00',null,null,'meet',false)"));
await raises(/截止时间/, () => call(D, "select director_task_save(null,'虚构任务',null,'phd','thesis_unit',null,null,null,'meet',false)"));
const nt = (await call(D, "select director_task_save(null,'虚构任务',null,'phd,master','thesis_unit','2027-02-01T10:00:00+08:00',null,'dtask_thesis_unit','meet',false) id"))[0].id;
assert.equal((await one('select assigner_id from director_task where id = $1', [nt])).assigner_id, D); n++;
assert.equal((await call(M, 'select count(*)::int c from api.director_task where id = $1', [nt]))[0].c, 0, '没启用的任务成员看不到'); n++;
await raises(/不能改完成条件/, () => call(D, "select director_task_save($1,'建立毕业论文研究单元',null,'phd','thesis_biweekly',null,null,null,'meet',true)", [A.id]));
// 改截止：还在办的条目随之改
await call(D, "select director_task_save($1,'建立毕业论文研究单元',null,'phd,master','thesis_unit','2027-02-01T10:00:00+08:00',null,'dtask_thesis_unit','meet',true)", [A.id]);
assert.equal((await one("select count(*)::int c from director_task_item where task_id = $1 and status = 'open'", [A.id])).c, 0); n++;

// 0638：以 app_api 身份能读整张 api.director_task（switch_on 列调 d_param_bool）
assert.equal(typeof (await call(M, 'select switch_on from api.director_task limit 1'))[0]?.switch_on, 'boolean', '成员读得到主线任务总开关'); n++;
assert.ok((await call(D, 'select * from api.director_task')).length > 0, '中心负责人读得到整张主线任务'); n++;

console.log(`director-task: ${n} 项通过`);
