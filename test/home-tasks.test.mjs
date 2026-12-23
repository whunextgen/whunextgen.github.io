// 首页任务面板第二轮（0620）：每日登录 1 个名义币、每期至多 5 天；研究单元任务（绑定 Aldine、设定投稿目标、本期有推进、按期投稿、停滞）
// 的判定、发币与幂等、待办和首页视图；api.project 带投稿截止日。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
// 本文件核对 0620 的原口径（本期有推进看阶段稿）；0621 的三项推进见 test/unit-progress.test.mjs，这里把起算日挪到很晚
await db.query("update path_param set value = to_jsonb('2099-01-04'::date) where key = 'progress_dual_from'");
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
let clock = { today: '2026-12-21', now: '2026-12-21T10:00:00+08:00' };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', clock.today, clock.now]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const at = async (day, fn) => { const was = clock; clock = { today: day, now: `${day}T10:00:00+08:00` }; await ctx(null); try { return await fn(); } finally { clock = was; await ctx(null); } };
const user = async (name, kind, role = 'member') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind) values($1,$2,'active',$3)", [name, id, kind]);
  return id;
};
const D = await user('虚构中心负责人', 'teacher', 'director');
const A = await user('虚构博士甲', 'phd');
const B = await user('虚构硕士乙', 'master');
const C = await user('虚构硕士丙', 'master');
const awards = async (uid, code) => (await q('select source_key, amount::numeric a from coin_task_award where user_id = $1 and code = $2 order by source_key', [uid, code]));

// ---------- 一、每日登录：每天 1 个，每期至多 5 天 ----------
const mark = (uid, day) => at(day, () => call(uid, 'select mark_presence() r').then((r) => r[0].r));
// 2026-12-21 起是新的一期（两周一期，自 2026-11-23 起）
const days = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-28'];
const got = [];
for (const d of days) got.push(await mark(C, d));
assert.deepEqual(got.map((r) => Number(r.coins)), [1, 1, 1, 1, 1, 0, 0], '前五天各 1 个，第六天起不再发'); n++;
assert.deepEqual(got.map((r) => r.login_days), [1, 2, 3, 4, 5, 5, 5]); n++;
assert.ok(got.every((r) => r.login_cap === 5)); n++;
assert.equal(got[6].first, true, '满了以后照样记已登录'); n++;
assert.equal((await one('select count(*)::int c from presence_day where user_id = $1', [C])).c, 7); n++;
assert.equal((await awards(C, 'login')).length, 5, '只记发了币的五天'); n++;
assert.equal((await awards(C, 'login'))[0].source_key, 'login:2026-12-21', '幂等键：login:<北京时间日期>'); n++;
const again = await mark(C, '2026-12-21');
assert.equal(Number(again.coins), 0, '同一天再打开不再发'); n++;
// 下一期重新数
assert.equal(Number((await mark(C, '2027-01-04')).coins), 1, '新的一期重新发'); n++;
// 天数是规则参数；改成 2 后，下一期只发两天
await call(D, "select set_rule_param('login_coin_cap', '2'::jsonb)");
const p2 = [];
for (const d of ['2027-01-05', '2027-01-06', '2027-01-07']) p2.push(Number((await mark(C, d)).coins));
assert.deepEqual(p2, [1, 0, 0], '本期已发 1 天（01-04），上限 2 天：只再发 1 天'); n++;
await call(D, "select set_rule_param('login_coin_cap', '5'::jsonb)");
await raises(/./, () => call(D, "select set_rule_param('login_coin_cap', '20'::jsonb)"));
// 与日常登记（修订稿件）无关：登录不写 daily_rev，也不发 daily
assert.equal((await one('select count(*)::int c from daily_rev where user_id = $1', [C])).c, 0); n++;
assert.equal((await awards(C, 'daily')).length, 0); n++;
// 规则表里的数额也改为 1
assert.equal(Number((await one("select amount from coin_task_rule where code = 'login'")).amount), 1); n++;

// ---------- 二、研究单元任务 ----------
clock = { today: '2026-12-21', now: '2026-12-21T10:00:00+08:00' };
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const unit = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-01','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [A, topic])).id;
const unit2 = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-02','虚构研究单元乙',$1,'paper',$2,true,false,'project') returning id", [A, topic])).id;
await q("insert into project_member(project_id,user_id,person_id,joined_on) values($1,$2,(select id from person where user_id=$2),'2026-12-01')", [unit, B]);
const tasks = (uid, u) => call(uid, 'select code, done, missed, is_owner, coins::numeric c from api.unit_task where project_id = $1 order by sort', [u]);

let tk = await tasks(A, unit);
assert.deepEqual(tk.map((x) => x.code), ['aldine', 'target', 'progress', 'stall'], '没设截止日的不列按期投稿'); n++;
assert.deepEqual(tk.slice(0, 3).map((x) => x.done), [false, false, false]); n++;
assert.ok(tk.every((x) => x.is_owner)); n++;
assert.deepEqual(tk.slice(0, 3).map((x) => Number(x.c)), [10, 6, 50], '绑定 10、设定目标 6、推进沿用阶段稿 50'); n++;
assert.ok((await tasks(B, unit)).every((x) => !x.is_owner), '名单里的人看得到，不是负责人'); n++;
assert.equal((await tasks(C, unit)).length, 0, '不在名单里的看不到'); n++;
const todo = async (uid) => (await call(uid, "select kind, obj_id, link, due from api.my_todo where kind like 'unit_task_%' order by kind, obj_id"));
let td = await todo(A);
assert.deepEqual([...new Set(td.map((x) => x.kind))], ['unit_task_aldine', 'unit_task_progress', 'unit_task_target'], '负责人的待办'); n++;
assert.equal(td.filter((x) => x.kind === 'unit_task_progress')[0].link, '#/iterate/submit'); n++;
assert.equal((await todo(B)).length, 0, '只给负责人'); n++;

// 绑定 Aldine：写入时发 10，改绑不再发
await q("update project set aldine_project_id = 'demoabcd' where id = $1", [unit]);
assert.deepEqual((await awards(A, 'unit_aldine')).map((x) => [x.source_key, Number(x.a)]), [[unit, 10]], '键：研究单元编号'); n++;
await q("update project set aldine_project_id = 'demoefgh' where id = $1", [unit]);
assert.equal((await awards(A, 'unit_aldine')).length, 1, '改绑不再发'); n++;
assert.equal((await tasks(A, unit))[0].done, true); n++;

// 设定投稿目标：两项都填才算；改目标不再发；截止日不能早于今天
await call(A, "select set_unit_basic($1, 'target_venue', 'ACL 2027')", [unit]);
assert.equal((await awards(A, 'unit_target')).length, 0, '只填目标会议不算'); n++;
await raises(/不能早于今天/, () => call(A, "select set_unit_basic($1, 'target_due', '2026-12-01')", [unit]));
await raises(/日期/, () => call(A, "select set_unit_basic($1, 'target_due', '下个月')", [unit]));
await call(A, "select set_unit_basic($1, 'target_due', '2027-02-15')", [unit]);
assert.deepEqual((await awards(A, 'unit_target')).map((x) => [x.source_key, Number(x.a)]), [[unit, 6]]); n++;
await call(A, "select set_unit_basic($1, 'target_venue', 'EMNLP 2027')", [unit]);
await call(A, "select set_unit_basic($1, 'target_due', '2027-03-01')", [unit]);
assert.equal((await awards(A, 'unit_target')).length, 1, '改目标不再发'); n++;
assert.equal((await call(A, 'select target_due::text d from api.project where id = $1', [unit]))[0].d, '2027-03-01', 'api.project 带投稿截止日'); n++;
await raises(/基本项由负责人/, () => call(C, "select set_unit_basic($1, 'target_due', '2027-03-02')", [unit]));
tk = await tasks(A, unit);
assert.deepEqual(tk.map((x) => x.code), ['aldine', 'target', 'progress', 'ontime', 'stall']); n++;
assert.equal(tk.find((x) => x.code === 'ontime').done, false); n++;
td = await todo(A);
assert.ok(td.some((x) => x.kind === 'unit_task_ontime' && x.obj_id === unit), '截止日前没投的进待办'); n++;
assert.ok(!td.some((x) => x.kind === 'unit_task_target' && x.obj_id === unit) && !td.some((x) => x.kind === 'unit_task_aldine' && x.obj_id === unit), '做完的不再列'); n++;

// 本期有推进：沿用阶段稿，不另发；与上一份是同一次 Aldine 提交的不算
const commit = 'a'.repeat(40);
await q("insert into snapshot(project_id, period_start, seq, link, submitted_by, aldine_project, aldine_commit) values ($1, '2026-12-07', 1, 'https://example.org/demo-1', $2, 'demoefgh', $3)", [unit, A, commit]);
await q("insert into snapshot(project_id, period_start, seq, link, submitted_by, aldine_project, aldine_commit) values ($1, '2026-12-21', 2, 'https://example.org/demo-2', $2, 'demoefgh', $3)", [unit, A, commit]);
assert.equal((await tasks(A, unit)).find((x) => x.code === 'progress').done, false, '同一次提交不算推进'); n++;
await q("update snapshot set aldine_commit = $2 where project_id = $1 and seq = 2", [unit, 'b'.repeat(40)]);
assert.equal((await tasks(A, unit)).find((x) => x.code === 'progress').done, true, '有新提交才算'); n++;
assert.ok(!(await todo(A)).some((x) => x.kind === 'unit_task_progress' && x.obj_id === unit)); n++;
assert.equal((await q("select count(*)::int c from coin_task_award where code = 'unit_progress'"))[0].c, 0, '推进一期结束后才结算（0697），当期不发'); n++;

// 按期投稿：设定之后、截止日当天之前登记的本稿投稿，另发 200；「投稿登记」50 照旧（由 coin_task_tick 发）
await q("insert into submission(project_id, relation, venue, cycle, forum, title, created_by) values ($1, 'prior', 'ACL', '2026-12-01', 'demo-forum-prior', '虚构前作', $2)", [unit, A]);
assert.equal((await awards(A, 'unit_ontime')).length, 0, '前作不算'); n++;
const sub1 = (await one("insert into submission(project_id, relation, venue, cycle, forum, title, created_by) values ($1, 'self', 'EMNLP', '2026-12-01', 'demo-forum-1', '虚构论文', $2) returning id", [unit, A])).id;
assert.deepEqual((await awards(A, 'unit_ontime')).map((x) => [x.source_key, Number(x.a)]), [[sub1, 200]], '键：投稿编号'); n++;
// 改截止日（往后、往前、清掉再设）都不会给已有的投稿再发
for (const d of ['2027-04-01', '2027-01-10']) await call(A, "select set_unit_basic($1, 'target_due', $2)", [unit, d]);
await call(A, "select set_unit_basic($1, 'target_due', '')", [unit]);
await call(A, "select set_unit_basic($1, 'target_due', '2027-03-01')", [unit]);
await ctx(null); await q('select unit_stall_tick()');
assert.deepEqual((await awards(A, 'unit_ontime')).map((x) => x.source_key), [sub1], '改截止日不重发：仍只有这一份投稿的一笔'); n++;
// 每份真实投稿一次：截止日前再登记一份本稿投稿，按这一份另发
const sub2 = (await one("insert into submission(project_id, relation, venue, cycle, forum, title, created_by) values ($1, 'self', 'EMNLP', '2026-12-01', 'demo-forum-2', '虚构论文二稿', $2) returning id", [unit, A])).id;
assert.deepEqual((await awards(A, 'unit_ontime')).map((x) => x.source_key).sort(), [sub1, sub2].sort(), '每份本稿投稿一次'); n++;
await q('update submission set title = $2 where id = $1', [sub2, '虚构论文二稿（改题）']);
assert.equal((await awards(A, 'unit_ontime')).length, 2, '改投稿记录不再发'); n++;
tk = await tasks(A, unit);
assert.equal(tk.find((x) => x.code === 'ontime').done, true); n++;
assert.ok(!(await todo(A)).some((x) => x.kind === 'unit_task_ontime' && x.obj_id === unit)); n++;

// 截止日过了没投：只记一次未按期，不扣币
await call(A, "select set_unit_basic($1, 'target_venue', 'ICLR 2027')", [unit2]);
await call(A, "select set_unit_basic($1, 'target_due', '2026-12-28')", [unit2]);
const before = (await one('select coalesce(sum(amount),0)::numeric s from coin_ledger where user_id = $1', [A])).s;
await at('2026-12-30', () => q('select unit_task_sweep(null)'));
await at('2026-12-31', () => q('select unit_task_sweep(null)'));
assert.deepEqual(await q('select code, ref from unit_task_miss where project_id = $1', [unit2]), [{ code: 'ontime', ref: '2026-12-28' }], '记一次'); n++;
assert.equal(String((await one('select coalesce(sum(amount),0)::numeric s from coin_ledger where user_id = $1', [A])).s), String(before), '不扣币'); n++;
assert.ok(!(await q("select 1 from coin_ledger where user_id = $1 and amount < 0", [A])).length); n++;
const late = await at('2026-12-30', () => tasks(A, unit2));
assert.equal(late.find((x) => x.code === 'ontime').missed, true); n++;
assert.ok(!(await at('2026-12-30', () => todo(A))).some((x) => x.kind === 'unit_task_ontime' && x.obj_id === unit2), '过了截止日不再催'); n++;
// 过了截止日才投的不发
await at('2026-12-30', () => q("insert into submission(project_id, relation, venue, cycle, forum, title, created_by, imported_at) values ($1, 'self', 'ICLR', '2026-12-01', 'demo-forum-3', '虚构论文乙', $2, '2026-12-30T10:00:00+08:00')", [unit2, A]));
const late3 = (await one("select id from submission where forum = 'demo-forum-3'")).id;
assert.ok(!(await awards(A, 'unit_ontime')).some((x) => x.source_key === late3), '截止日之后登记的不算按期'); n++;
// 登记之后再把截止日往后改，也不会补发（按登记时生效的截止日判）
await at('2026-12-30', () => call(A, "select set_unit_basic($1, 'target_due', '2027-01-15')", [unit2]));
await at('2026-12-30', async () => { await q('select unit_stall_tick()'); });
assert.ok(!(await awards(A, 'unit_ontime')).some((x) => x.source_key === late3), '事后把截止日改晚也不补发'); n++;

// 写入之前已满足的：每天的停滞检查末尾补一遍
const unit3 = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,aldine_project_id) values('DEMO-T-03','虚构研究单元丙',$1,'paper',$2,true,false,'project','demoijkl') returning id", [B, topic])).id;
assert.equal((await awards(B, 'unit_aldine')).length, 0, '新建时带着绑定的，写入时不发'); n++;
await ctx(null); await q('select unit_stall_tick()');
assert.deepEqual((await awards(B, 'unit_aldine')).map((x) => x.source_key), [unit3], '每天补一遍'); n++;
await q('select unit_stall_tick()');
assert.equal((await awards(B, 'unit_aldine')).length, 1, '补发也只一次'); n++;
assert.match((await one("select pg_get_functiondef('public.unit_stall_tick()'::regprocedure) d")).d, /unit_task_sweep\(null\)/); n++;

// 停滞：沿用 unit_stall（连续两期未登记双周表）；卡片标红、待办沿用 unit_stalled；不扣币
await at('2027-01-20', async () => {
  const st = (await tasks(A, unit)).find((x) => x.code === 'stall');
  const s = (await one('select unit_stall($1) s', [unit])).s;
  assert.equal(st.missed, s !== 'active', '与 unit_stall 一致'); n++;
  if (s !== 'active') { assert.ok((await call(A, "select 1 from api.my_todo where kind = 'unit_stalled'")).length > 0, '负责人有停滞待办'); n++; }
});
assert.ok(!(await q("select 1 from coin_ledger where amount < 0")).length, '全程没有扣币'); n++;

// 规则表里的三条
assert.deepEqual((await q("select code, amount::int a from coin_task_rule where code in ('unit_aldine','unit_target','unit_ontime','submission','snapshot') order by code")).map((r) => [r.code, r.a]),
  [['snapshot', 50], ['submission', 50], ['unit_aldine', 10], ['unit_ontime', 200], ['unit_target', 6]]); n++;
await raises(/permission denied/, () => call(A, 'select unit_task_sweep(null)'));
await raises(/permission denied/, () => call(A, 'select * from unit_task_miss'));

// ---------- 三、前端：原个人卡片撤下 ----------
const main = readFileSync('web/src/main.tsx', 'utf8'), nav = readFileSync('web/src/nav.ts', 'utf8');
assert.ok(!/from '\.\/card'|from '\.\.\/card'/.test(main + readFileSync('web/src/pages/Home.tsx', 'utf8')), '不再引用 card.tsx'); n++;
assert.ok(main.includes("case '/me': return '/';"), '#/me 转到首页'); n++;
assert.ok(!nav.includes("['/me'"), '边栏不再有「卡片」'); n++;
assert.ok(nav.includes("['/account', t('账号')]"), '「我的 › 账号」'); n++;
for (const f of ['web/src/guide.tsx', 'docs/manual/member.md', 'web/src/pages/MyHome.tsx', 'web/src/pages/HomeMore.tsx', 'web/src/i18n-en.ts']) {
  const s = readFileSync(f, 'utf8');
  assert.ok(!s.includes("'#/me'") && !s.includes('"#/me"') && !s.includes('(#/me)'), `${f} 不再链到 #/me`); n++;
}
const home = readFileSync('web/src/pages/MyHome.tsx', 'utf8');
assert.ok(home.includes("['today', t('今日')"), '任务分页第一页是今日'); n++;
assert.ok(home.includes('<RoundStrip') && home.includes('<TokenSheet') && home.includes('<UnitTasks'), '本回合日历、代币、研究单元任务'); n++;

// ---------- 四、用语 ----------
for (const f of ['supabase/migrations/0620_home_tasks.sql', 'web/src/pages/HomeMore.tsx', 'web/src/pages/MyAccount.tsx', 'web/src/pages/MyHome.tsx']) {
  const s = readFileSync(f, 'utf8');
  assert.ok(!/请假|缺席|补看/.test(s), `${f} 里不用请假、缺席、补看`); n++;
}
console.log(`home-tasks: ${n} 项通过`);
