// 双周表登记自 2027-01-04 一期起取消（0698）：12-21 一期照旧三项、漏登当期停滞；01-04 起只看 Aldine 提交和专题会讨论、只在期末判定，
// 不再有登记、待办、飞书任务、登记结果通报、主线与职责条目、漏登通报；历史只读可查；登记日保留。只用虚构人员
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
for (const [k, v] of [['daily_from', '2026-11-23'], ['progress_dual_from', '2026-12-07'], ['stall_from', '2026-12-21'], ['iter_coin_from', '2026-12-21'], ['council_live_from', '2026-11-23'], ['agenda_from', '2026-11-23']])
  await db.query('update path_param set value = to_jsonb($2::text) where key = $1', [k, v]);
for (const k of ['director_task_on', 'duty_biweekly_on', 'duty_stage_on'])
  await db.query("insert into path_param (key, value) values ($1, 'true'::jsonb) on conflict (key) do update set value = excluded.value", [k]);
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0, NOW = '2026-12-21T10:00:00+08:00';
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', NOW.slice(0, 10), NOW]);
const at = async (d) => { NOW = d.length > 10 ? `${d.replace(' ', 'T')}+08:00` : `${d}T10:00:00+08:00`; await ctx(null); };
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const raises = async (re, fn) => { let e; try { await fn(); } catch (x) { e = x; } assert.ok(e, `应当报错：${re}`); assert.match(e.message, re); n++; };

const user = async (name, role = 'member', rank = 'assistant') => {
  const id = (await one("insert into app_user(name,role,kind,feishu_open_id) values($1,$2,'phd',$3) returning id", [name, role, `demo-be-${++seq}`])).id;
  await q("insert into person(name,user_id,status,kind,rank) values($1,$2,'active','phd',$3)", [name, id, rank]);
  return id;
};
await at('2026-12-21');
const D = await user('虚构中心负责人', 'director', 'director'), P = await user('虚构负责人'), H = await user('虚构课题负责人', 'member', 'researcher');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-BE','虚构课题',$1,'big',true,false,'project') returning id", [H])).id;
const unit = async (c, thesis = false) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at,aldine_project_id,thesis) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-01','2026-11-01',$4,$5) returning id",
  [`DEMO-BE-${c}`, P, topic, `demobe${c.toLowerCase()}`, thesis])).id;
const bw = (u, per) => q("insert into biweekly_report(project_id,period_start,stage,question,done,changed_judgment,division,next_plan,submitted_by) values($1,$2,'idea','问','做','变','分','下',$3)", [u, per, P]);
const commit = (u, t) => q("insert into aldine_commit_seen(unit_id,hash,aldine,committed_at,author,user_id) select $1,$2,aldine_project_id,$3::timestamptz,'虚构负责人',$4 from project where id = $1", [u, (++seq).toString(16).padStart(40, 'd'), `${t}+08:00`, P]);
const stall = async (u) => (await one('select unit_stall($1) s', [u])).s;
const parts = (u, per) => one('select * from unit_period_parts($1,$2)', [u, per]);
const notices = async (u) => (await q('select period_start::text p from stall_notice where project_id = $1 order by 1', [u])).map((r) => r.p);
const term = async (u) => (await q("select status from motion where ref_kind = 'project_end' and ref_id = $1 order by seq", [u])).map((r) => r.status);
const SAVE = "select save_biweekly_report($1,$2,'idea','问','做','变',null,'分','下')";
const todos = async (u) => (await call(u, 'select kind, title, link from api.my_todo')).filter((x) => /双周表|登记日/.test(`${x.kind} ${x.title}`) || /^biweekly/.test(x.kind));

// M 一直什么都不做；F 12-21 只登表没提交；K 12-21 做齐，以后每期只有提交；G 12-21 只有提交没登表
const M = await unit('M'), F = await unit('F'), K = await unit('K', true), G = await unit('G');

// ---------- 一、12-21 一期照旧 ----------
eq((await one('select biweekly_until()::text d')).d, '2027-01-04', '默认从 2027-01-04 一期起取消');
let st = (await call(P, 'select can_fill, open, ended from api.biweekly_status where project_id = $1', [K]))[0];
eq(st, { can_fill: true, open: true, ended: false }, '12-21 登记日照旧可以登记');
await call(P, SAVE, [K, '2026-12-21']); await call(P, SAVE, [F, '2026-12-21']);
await q('select director_task_tick()');
const dt = async (per, code) => (await one('select count(*)::int c from director_task_item i join director_task t on t.id = i.task_id where t.code = $1 and i.period_start = $2', [code, per])).c;
const dt21 = [await dt('2026-12-21', 'thesis_biweekly'), await dt('2026-12-21', 'duty_biweekly')];
eq(dt21, [1, 3], '12-21 一期照旧下达主线和职责条目（毕业论文单元只走主线）');
ok((await todos(P)).length > 0, '12-21 登记日当天照旧有双周表待办');
await at('2026-12-22'); await q('select unit_stall_tick()');
await commit(K, '2026-12-23 10:00'); await commit(G, '2026-12-23 11:00');
eq([await stall(M), await stall(F), await stall(K), await stall(G)], ['stalled', 'active', 'active', 'stalled'], '12-21 一期：没登双周表的当期停滞');
eq((await parts(G, '2026-12-21')).ok, false, '12-21 一期只有提交不算');
eq((await parts(K, '2026-12-21')).ok, true, '12-21 一期三项（没有研讨会的看两项）做齐');
eq((await call(P, 'select biweekly_on from api.unit_progress where project_id = $1', [K]))[0].biweekly_on, true);
const lateBefore = (await q("select i.id, i.status from director_task_item i where i.period_start = '2026-12-21' order by 1"));

// ---------- 二、01-04 登记日：没有要登的，登记日本身保留 ----------
await at('2027-01-04'); await q('select unit_stall_tick()'); await q('select director_task_tick()');
eq([await stall(M), await stall(F), await stall(K), await stall(G)], ['active', 'active', 'active', 'active'], '01-04 一期从正常开始');
eq([await notices(M), await notices(F), await notices(K), await notices(G)], [['2026-12-21'], ['2026-12-21'], [], ['2026-12-21']], '12-21 一期按旧口径定，已判的不改');
st = (await call(P, 'select can_fill, open, missed, ended from api.biweekly_status where project_id = $1', [M]))[0];
eq(st, { can_fill: false, open: false, missed: 0, ended: true }, '不能登记，也不记漏登');
await raises(/2027-01-04 一期起不再登记/, () => call(P, SAVE, [K, '2027-01-04']));
await raises(/不再登记/, () => call(D, "select special_biweekly($1,'虚构理由')", [K]));
eq((await call(D, 'select bool_or(bw_ok) b from api.special_targets'))[0].b, false, '特批双周表不再给选');
eq(await todos(P), [], '没有双周表待办');
eq((await call(null, 'select count(*)::int c from biweekly_task_plan(true)'))[0].c, 0, '不建飞书任务');
eq([await dt('2027-01-04', 'thesis_biweekly'), await dt('2027-01-04', 'duty_biweekly')], [0, 0], '不下达主线和职责条目');
ok(await dt('2027-01-04', 'duty_stage') > 0, '职责里的阶段稿照旧下达');
eq((await one('select register_window(app_today()) a, is_register_day() b')), { a: true, b: true }, '登记日保留，研究单元申请照旧在这天办');
ok(!/双周表/.test(JSON.stringify((await one('select daily_card_json($1, app_today()) j', [P])).j)), '每日卡片没有双周表');
eq((await one('select group_digest_tick() k')).k, 'open', '登记日当天的提醒照发，只说研究单元申请');
const dig = (await q("select payload::text t from feishu_outbox where payload::text like '%登记日：今天（01-04）%'")).map((x) => x.t);
ok(dig.every((x) => !/前登记双周表/.test(x)), '提醒里不再催双周表');

// ---------- 三、登记日过后不算漏登，只在期末判 ----------
await at('2027-01-05'); await q('select unit_stall_tick()'); await q('select director_task_tick()');
eq((await one('select group_digest_tick() k')).k, null, '没有登记结果通报');
eq(await stall(M), 'active', '登记日过了也不停滞');
eq((await one("select count(*)::int c from council_register_miss() z where z.no_report")).c, 0, '联席会议不通报漏登');
eq((await parts(M, '2027-01-04')).ok, false);
await commit(K, '2027-01-06 10:00'); await commit(F, '2027-01-07 10:00'); await commit(G, '2027-01-07 11:00');
eq((await parts(K, '2027-01-04')).ok, true, '没有研讨会的一期：有提交即算有推进');
let up = (await call(P, 'select biweekly_on, biweekly, ok from api.unit_progress where project_id = $1', [K]))[0];
eq([up.biweekly_on, up.ok], [false, true]);
eq((await call(P, "select done, link like '%/history' as h from api.unit_task where project_id = $1 and code = 'progress'", [M]))[0], { done: false, h: true }, '去办落到迭代');
// 有研讨会的一期，提交之外还要讨论
await q("insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,status) values('seminar','med','2027-01-08','2027-01-08T14:00:00+08','2027-01-07T14:00:00+08','done')");
eq((await parts(K, '2027-01-04')).ok, false, '有研讨会而没讨论：不算');
const snap = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2027-01-04',1,'https://example.com/d',$2) returning id", [K, P])).id;
await q("insert into snapshot_pitch(snapshot_id,seminar,status,format,closed_at) values($1,'med','closed','oral','2027-01-08T16:00:00+08')", [snap]);
eq((await parts(K, '2027-01-04')).ok, true, '两项都满足');
await at('2027-01-18'); await q('select unit_stall_tick()');
eq([await notices(K), await notices(F), await notices(M)], [[], ['2026-12-21', '2027-01-04'], ['2026-12-21', '2027-01-04']], '期末判定：没做齐的那一期各记一次');
ok((await one("select count(*)::int c from feishu_outbox where payload::text like '%01-04 一期没有达到「有推进」（Aldine 提交、专题会讨论两项）%'")).c > 0, '通知写两项');

// ---------- 四、奖励：推进按两项 ----------
await at('2027-01-19 12:00'); await q('select coin_task_tick()');
const coin = async (code, per) => (await q("select source_key k, amount::float a from coin_task_award where code = $1 and source_key like $2 and amount > 0", [code, `%${per}%`]));
eq((await coin('unit_progress', '2027-01-04')).map((x) => [x.k.includes(K), x.a]), [[true, 150]], '01-04 一期没登双周表也发推进奖励，没做齐的不发');
eq((await one("select count(*)::int c from coin_task_award where code in ('biweekly','s_biweekly') and source_key like '%2027-01%'")).c, 0, '双周表奖励自然停发');

// ---------- 五、连续满 3 期（跨两种口径）列终止；做齐即撤 ----------
eq(await stall(M), 'active', '只连续两期');
await at('2027-02-01'); await q('select unit_stall_tick()');
eq([await stall(M), (await term(M)).length], ['terminate', 1], '12-21、01-04、01-18 连续三期没有推进：列终止议题');
await commit(M, '2027-02-01 09:00'); await q('select unit_stall_tick()');
eq([await stall(M), (await term(M)).every((x) => x === 'withdrawn')], ['active', true], '本期做齐：恢复，终止议题撤下');

// ---------- 六、不记逾期；考核、路径、历史 ----------
eq((await one("select count(*)::int c from director_task_item i join director_task t on t.id = i.task_id where t.code in ('thesis_biweekly','duty_biweekly') and i.period_start >= '2027-01-04'")).c, 0, '以后各期一条也没有，不会逾期');
eq((await one("select count(*)::int c from director_task_item where period_start = '2026-12-21'")).c, lateBefore.length, '12-21 的条目保留');
eq((await call(P, "select count(*)::int c from api.biweekly_report where project_id = $1", [K]))[0].c, 1, '历史双周表可查');
const pid = (await one('select id from person where user_id = $1', [P])).id;
// K、F 12-21 各登一期（同一期算一次），01-04 K 有推进，01-18 没有提交，02-01 M 有推进
ok(/已计 3 期/.test(JSON.stringify(await one("select * from path_auto($1,'ra-biweekly')", [pid]))), '累计：登过的期加上以后有推进的期');
{ // 只作为合写人出现的也计期（0711）：12-21 仍要本人登双周表，01-04、02-01 两期各算一次，同一期不重复
  const E = await user('虚构合写人'); const epid = (await one('select id from person where user_id = $1', [E])).id;
  await q("insert into aldine_commit_person(unit_id,hash,name,user_id,committed_at) select unit_id, hash, '虚构合写人', $1, committed_at from aldine_commit_seen where unit_id = any($2)", [E, [K, M]]);
  await q("insert into aldine_commit_person(unit_id,hash,name,user_id,committed_at) select unit_id, hash, '合写人别名', $1, committed_at from aldine_commit_seen where unit_id = $2", [E, K]);
  ok(/已计 2 期/.test(JSON.stringify(await one("select * from path_auto($1,'ra-biweekly')", [epid]))), '累计六期：合写人的期也算，同一期只算一次');
}
await q("insert into term_review(term,person_id,user_id,track,status) values('2026秋',$1,$2,'collab','open')", [pid, P]);
const tr = (await call(P, 'select biweekly_count, progress_count, biweekly_ended from api.term_record'))[0];
ok(tr && Number(tr.biweekly_count) === 2, '学期考核照旧列已登的双周表');
eq([tr.biweekly_ended, Number(tr.progress_count)], [true, 1], '另列有推进的期数');
const rec = Object.fromEntries((await call(P, 'select period_start::text p, biweekly, progress from api.period_record')).map((r) => [r.p, r]));
ok(rec['2027-01-04'].biweekly === null && rec['2026-12-21'].progress === null, '各期记录：取消以后双周表一格为空，不记缺');
for (const v of ['path_alert', 'daily_mine', 'research_unit', 'unit_task', 'biweekly_status', 'today_mine']) { await call(D, `select * from api.${v}`); await call(P, `select * from api.${v}`); n++; }
eq((await call(P, 'select biweekly_ended from api.research_unit where id = $1', [K]))[0].biweekly_ended, true);
console.log(`biweekly-end: ${n} 项通过`);
