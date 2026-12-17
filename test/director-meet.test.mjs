// 主线任务逾期面谈（0615）：每周可预约时段、逾期排最早空闲时段、双方待办和私信、改约一次、没有时段时提醒布置人、开关默认关。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
let clock = { today: '2026-12-14', now: '2026-12-14T10:00:00+08:00' };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', clock.today, clock.now]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = async (sql, p = []) => { await ctx(null); return q(sql, p); };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, kind, role = 'member') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  // 0645：毕业论文两项不下给 Intern，虚构人员按 Assistant 建
  await q("insert into person(name,user_id,status,kind,rank) values($1,$2,'active',$3,'assistant')", [name, id, kind]);
  return id;
};
const D = await user('虚构中心负责人', 'teacher', 'director');
const A1 = await user('虚构博士甲', 'phd'), A2 = await user('虚构硕士乙', 'master');
await q("update director_task set assigner_id = $1", [D]);
await q("update path_param set value = 'true' where key = 'director_task_on'");
const A = (await one("select id from director_task where code = 'thesis_unit'")).id;
await sys('select director_task_tick()');
assert.equal((await one('select count(*)::int c from director_task_item where task_id = $1', [A])).c, 2); n++;
const outbox = async (uid) => (await one('select count(*)::int c from feishu_outbox where user_id = $1', [uid])).c;
const ob0 = { D: await outbox(D), A1: await outbox(A1) };

// ---------- 一、开关关着：逾期照记，不排面谈、不发消息 ----------
clock = { today: '2026-12-17', now: '2026-12-17T15:30:00+08:00' };
await sys('select director_task_tick()');
assert.equal((await one("select count(*)::int c from director_task_item where status = 'overdue'")).c, 2); n++;
assert.equal((await one('select count(*)::int c from dmeet')).c, 0, '面谈开关关着不排'); n++;
assert.equal(await outbox(A1), ob0.A1, '不发消息'); n++;

// ---------- 二、打开、没有时段：提醒布置人加时段（每天至多一次），进待办 ----------
await q("update path_param set value = 'true' where key = 'dmeet_on'");
await sys('select director_task_tick()');
await sys('select director_task_tick()');
assert.equal((await one('select count(*)::int c from dmeet')).c, 0); n++;
assert.equal(await outbox(D), ob0.D + 1, '没有时段：私信布置人一次'); n++;
let td = await call(D, "select kind, title from api.my_todo where kind = 'w_dmeet_slot'");
assert.equal(td.length, 1); assert.match(td[0].title, /2 人逾期待安排面谈/); n++;

// ---------- 三、中心负责人设时段；只有中心负责人能设 ----------
await raises(/无权|42501|当前角色/, () => call(A1, `select dmeet_set_slots('[{"dow":5,"start":600,"end":720}]'::jsonb)`));
await raises(/格式/, () => call(D, `select dmeet_set_slots('[{"dow":8,"start":600,"end":720}]'::jsonb)`));
// 周五 10:00–11:00、周一 14:00–15:00（北京时间）
await call(D, `select dmeet_set_slots('[{"dow":5,"start":600,"end":660},{"dow":1,"start":840,"end":900}]'::jsonb)`);
assert.equal((await call(A1, 'select count(*)::int c from api.dmeet_slot'))[0].c, 2, '成员读得到时段（页面自己算空闲）'); n++;
await sys('select director_task_tick()');
const ms = await q('select guest_id, starts_at, minutes from dmeet order by starts_at');
assert.equal(ms.length, 2); n++;
assert.deepEqual(ms.map((m) => new Date(m.starts_at).toISOString()), ['2026-12-18T02:00:00.000Z', '2026-12-18T02:30:00.000Z'], '次日起最早的空闲时段，30 分钟一段，不重叠'); n++;
assert.equal(await outbox(A1), ob0.A1 + 1, '私信本人'); n++;
assert.equal(await outbox(D), ob0.D + 3, '私信布置人（每场一条）'); n++;
const txt = (await one("select payload->>'text' t from feishu_outbox where user_id = $1 order by id desc limit 1", [A1])).t;
assert.match(txt, /不计入考勤，不扣名义币/); assert.doesNotMatch(txt, /缺席|请假/); n++;
td = await call(A1, "select kind, link from api.my_todo where kind = 'w_dmeet'");
assert.deepEqual(td, [{ kind: 'w_dmeet', link: '#/tasks/meet' }], '进本人待办'); n++;
assert.equal((await call(D, "select count(*)::int c from api.my_todo where kind = 'w_dmeet'"))[0].c, 2, '进布置人待办'); n++;
assert.equal((await call(D, "select count(*)::int c from api.my_todo where kind = 'w_dmeet_slot'"))[0].c, 0, '排上后加时段的待办消失'); n++;
await sys('select director_task_tick()');
assert.equal((await one('select count(*)::int c from dmeet')).c, 2, '不重复排'); n++;

// ---------- 四、改约一次：只能改到空闲时段 ----------
const m1 = (await one('select id from dmeet where guest_id = $1', [A1])).id;
let mine = await call(A1, 'select can_rebook from api.dmeet where id = $1', [m1]);
assert.equal(mine[0].can_rebook, true); n++;
await raises(/本人改约/, () => call(A2, "select dmeet_rebook($1,'2026-12-21T14:00:00+08:00')", [m1]));
const other = new Date((await one('select starts_at from dmeet where guest_id = $1', [A2])).starts_at).toISOString();
await raises(/空闲/, () => call(A1, 'select dmeet_rebook($1,$2)', [m1, other]));   // 已被另一场占着
await raises(/空闲/, () => call(A1, "select dmeet_rebook($1,'2026-12-21T09:00:00+08:00')", [m1]));   // 不在时段里
await call(A1, "select dmeet_rebook($1,'2026-12-21T14:00:00+08:00')", [m1]);
assert.equal(new Date((await one('select starts_at from dmeet where id = $1', [m1])).starts_at).toISOString(), '2026-12-21T06:00:00.000Z'); n++;
await raises(/只能改约一次/, () => call(A1, "select dmeet_rebook($1,'2026-12-21T14:30:00+08:00')", [m1]));
assert.equal((await call(A1, 'select can_rebook from api.dmeet where id = $1', [m1]))[0].can_rebook, false); n++;
// 成员只看到本人的面谈；已排的时段对外不带姓名
assert.equal((await call(A1, 'select count(*)::int c from api.dmeet'))[0].c, 1); n++;
assert.deepEqual(Object.keys((await call(A1, 'select * from api.dmeet_busy limit 1'))[0]).sort(), ['host_id', 'minutes', 'starts_at']); n++;

// ---------- 五、布置人办结、取消（取消写原因，私信本人） ----------
const m2 = (await one('select id from dmeet where guest_id = $1', [A2])).id;
await raises(/布置人/, () => call(A1, "select dmeet_close($1,'done',null)", [m2]));
await raises(/写明原因/, () => call(D, "select dmeet_close($1,'cancelled',null)", [m2]));
const before = await outbox(A2);
await call(D, "select dmeet_close($1,'cancelled','虚构原因')", [m2]);
assert.equal(await outbox(A2), before + 1); n++;
assert.equal((await call(A2, "select count(*)::int c from api.my_todo where kind = 'w_dmeet'"))[0].c, 0, '取消后从待办消失'); n++;
await call(D, "select dmeet_close($1,'done','已面谈')", [m1]);
assert.equal((await one('select status from dmeet where id = $1', [m1])).status, 'done'); n++;
// 没有扣币、没有出勤记录
assert.equal((await one("select count(*)::int c from coin_ledger where user_id in ($1,$2) and amount < 0", [A1, A2])).c, 0); n++;

// 0638：以 app_api 身份能读 api.dmeet_setting（on 列调 d_param_bool）
const st = await call(A1, 'select * from api.dmeet_setting');
assert.equal(st.length, 1); assert.equal(typeof st[0].on, 'boolean'); n++;

console.log(`director-meet: ${n} 项通过`);
