// 研究单元三项推进（0621）：一期算「有推进」须双周表、Aldine 提交、专题会讨论（这一期有研讨会的）三项都满足；
// 已结束的一期不满足即停滞（stall_periods，默认 1）；progress_dual_from（默认 2026-12-21）以前的各期照旧口径，不倒算；
// 本期三项做齐即恢复；首页卡片视图、待办、过问议题说法；日常 01 按 Aldine 提交自动登记（幂等、每期至多 10 天）；
// 对不上人的署名认领后补 user_id；双周表预填视图。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2099-01-05'::text) where key = 'biweekly_until'");   // 本文件测的是还登双周表的各期（2027-01-04 起取消，见 biweekly-end.test.mjs）
await db.exec("update path_param set value = to_jsonb('2026-11-23'::date) where key = 'daily_from'");
await db.exec("update path_param set value = 'true'::jsonb where key = 'aldine_watch_on'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, TODAY = '2027-01-20';
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', TODAY, `${TODAY}T10:00:00+08:00`]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = (sql, p = []) => as(null, () => q(sql, p));
const day = async (d) => { TODAY = d; await ctx(null); };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
let seq = 0;
const user = async (name, role = 'member') => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-prog-${++seq}`])).id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};
let hashN = 0; const hash = () => (++hashN).toString(16).padStart(40, 'c');

const D = await user('虚构中心负责人', 'director'), P = await user('虚构负责人'), A = await user('虚构成员甲'), X = await user('虚构旁人');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-PG','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const unit = async (code, aldine = true) => {
  const id = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at,aldine_project_id) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-01','2026-11-01',$4) returning id",
    [code, P, topic, aldine ? code.toLowerCase().replace(/[^a-z0-9]/g, '') : null])).id;
  await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-10-01')", [id, A]);
  return id;
};
const bw = (u, per) => q("insert into biweekly_report(project_id,period_start,stage,question,done,changed_judgment,division,next_plan,submitted_by) values($1,$2,'idea','问','做','变','分','下',$3) on conflict do nothing", [u, per, P]);
const commit = (u, at, author = '虚构负责人', message = null) =>
  q("insert into aldine_commit_seen(unit_id,hash,aldine,committed_at,author,user_id,message) select $1,$2,aldine_project_id,$3,$4,aldine_match_user($1,$4),$5 from project where id = $1", [u, hash(), at, author, message]);
const stall = async (u) => (await one('select unit_stall($1) s', [u])).s;
const parts = async (u, per) => one('select * from unit_period_parts($1,$2)', [u, per]);

// ---------- 一、四种情形：两项都有 / 只有双周表 / 只有提交 / 都没有（这一期没有研讨会，第三项不适用） ----------
// 2027-01-20：本期 01-18，最近结束的一期 01-04（新口径），再往前 12-21（新口径）、12-07（旧口径）
const U1 = await unit('DEMO-PG-1'), U2 = await unit('DEMO-PG-2'), U3 = await unit('DEMO-PG-3'), U4 = await unit('DEMO-PG-4');
for (const u of [U1, U2, U3, U4]) { await bw(u, '2026-12-21'); await commit(u, '2026-12-22T10:00:00+08:00'); }   // 12-21 一期都满足
await bw(U1, '2027-01-04'); await commit(U1, '2027-01-05T09:00:00+08:00'); await bw(U1, '2027-01-18');   // 本期也登了（0643）
await bw(U2, '2027-01-04');
await commit(U3, '2027-01-17T23:59:00+08:00');   // 01-04 一期的最后一分钟（北京时间）
await commit(U4, '2027-01-18T00:00:00+08:00');   // 已是 01-18 一期，不算 01-04
await day('2027-01-20');
eq((await parts(U1, '2027-01-04')).ok, true, '两项都有（没有研讨会的一期）：算有推进');
eq((await parts(U1, '2027-01-04')).seminars, 0, '01-04 一期没有研讨会：专题会讨论不适用');
eq((await parts(U2, '2027-01-04')).ok, false, '只有双周表：不算');
eq((await parts(U3, '2027-01-04')).ok, false, '只有提交：不算（提交不抵双周表）');
eq((await parts(U3, '2027-01-04')).commits, 1, '按北京时间分期');
eq((await parts(U4, '2027-01-04')).ok, false, '都没有：不算');
eq([await stall(U1), await stall(U2), await stall(U3), await stall(U4)], ['active', 'stalled', 'stalled', 'stalled'], '本期登记日没登双周表：本期停滞');

// ---------- 二、专题会讨论：这一期有研讨会的，阶段稿要在会上讨论结束 ----------
await q("insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,status) values('seminar','med','2027-01-07','2027-01-07T14:00:00+08','2027-01-06T14:00:00+08','done')");
eq((await parts(U1, '2027-01-04')).seminars, 1, '01-04 一期有一场研讨会');
eq([(await parts(U1, '2027-01-04')).ok, await stall(U1)], [false, 'active'], '上一期缺专题会讨论：那一期不算有推进，不带进本期（0666）');
const snap = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2027-01-04',1,'https://example.com/d',$2) returning id", [U1, P])).id;
const pitch = (await one("insert into snapshot_pitch(snapshot_id,seminar,status,format) values($1,'med','accepted','oral') returning id", [snap])).id;
eq((await parts(U1, '2027-01-04')).discussed, false, '接收了还没讨论结束的不算');
await q("update snapshot_pitch set status = 'closed', closed_at = '2027-01-07T16:00:00+08' where id = $1", [pitch]);
eq([(await parts(U1, '2027-01-04')).discussed, (await parts(U1, '2027-01-04')).ok, await stall(U1)], [true, true, 'active'], '口头报告讨论结束：三项都满足');
await q("update meeting_session set status = 'cancelled'");
eq((await parts(U2, '2027-01-04')).seminars, 0, '取消的研讨会不算有研讨会');
await q("update meeting_session set status = 'done'");
// 缺双周表的一期，即使讨论过、有提交也不算
const s2 = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2027-01-04',1,'https://example.com/d',$2) returning id", [U3, P])).id;
await q("insert into snapshot_pitch(snapshot_id,seminar,status,format,closed_at) values($1,'med','closed','poster','2027-01-07T16:00:00+08')", [s2]);
eq([(await parts(U3, '2027-01-04')).discussed, (await parts(U3, '2027-01-04')).ok], [true, false], '海报讨论结束、有提交，缺双周表仍不算');

// ---------- 三、首页视图、待办、任务 ----------
const row = (await call(P, 'select * from api.unit_progress where project_id = $1', [U2]))[0];
ok(!!row, '负责人看得到本单元三项');
eq([row.biweekly, row.commits, row.seminars, row.ok, row.stall, row.at_risk, row.bound], [false, 0, 0, false, 'stalled', true, true], '本期还什么都没有：本期不满足即停滞');
eq((await call(X, 'select * from api.unit_progress where project_id = $1', [U2])).length, 0, '旁人看不到');
// 0626：所属课题的负责人不在名单内也能读（课题页的小环、单元页的本期推进）
{ const T = await user('虚构课题负责人');
  await q('update project set owner_id = $1 where id = $2', [T, topic]);
  eq((await call(T, 'select project_id from api.unit_progress where project_id = $1', [U2])).length, 1, '所属课题的负责人看得到');
  eq((await call(X, 'select project_id from api.unit_progress where project_id = $1', [U2])).length, 0, '换了课题负责人，旁人照样看不到');
  await q('update project set owner_id = $1 where id = $2', [D, topic]); }
const todo = (await q("select title, link from my_todo_all where user_id = $1 and kind = 'unit_task_progress' and obj_id = $2", [P, U2]))[0];
ok(/还差双周表、Aldine 提交/.test(todo.title) && todo.link.endsWith('/biweekly'), `待办写明还差什么：${todo.title}`);
await bw(U2, '2027-01-18'); await commit(U2, '2027-01-19T10:00:00+08:00', '虚构成员甲');
const r2 = (await call(P, 'select * from api.unit_progress where project_id = $1', [U2]))[0];
eq([r2.biweekly, r2.commits, r2.authors, r2.ok, r2.stall, r2.at_risk], [true, 1, ['虚构成员甲'], true, 'active', false], '本期三项做齐（本期没有研讨会）：即恢复');
// 提交人列出每个写的人（0711）：合写的、对不上人的署名都在，同一人两个署名只列一次，提交次数不变
await q("insert into aldine_commit_person(unit_id,hash,name,user_id,committed_at) select s.unit_id, s.hash, x.name, x.uid, s.committed_at from aldine_commit_seen s cross join (values ('负责人的笔名', $2::uuid), ('甲的旧名', $3::uuid), ('虚构路人', null)) x(name, uid) where s.unit_id = $1 and s.committed_at >= '2027-01-18'", [U2, P, A]);
const r2b = (await call(P, 'select commits, authors, ok from api.unit_progress where project_id = $1', [U2]))[0];
eq([r2b.commits, [...r2b.authors].sort(), r2b.ok], [1, ['虚构成员甲', '虚构负责人', '虚构路人'].sort(), true], '本期推进的提交人含合写人');
const t2 = (await call(P, "select done, coins, link from api.unit_task where project_id = $1 and code = 'progress'", [U2]))[0];
eq([t2.done, Number(t2.coins), t2.link.endsWith('/biweekly')], [true, 0, true], '本期有推进：三项都满足；不另发币');
eq((await q("select count(*)::int c from my_todo_all where user_id = $1 and kind = 'unit_task_progress' and obj_id = $2", [P, U2]))[0].c, 0, '做齐了待办消失');
// 没绑定 Aldine 的：永远缺提交
const U5 = await unit('DEMO-PG-5', false);
await bw(U5, '2027-01-18');
const r5 = (await call(A, 'select * from api.unit_progress where project_id = $1', [U5]))[0];
eq([r5.bound, r5.ok, r5.at_risk], [false, false, true], '没绑定 Aldine：本期无法算有推进');
ok(/本期无法算有推进/.test((await q("select title from my_todo_all where user_id = $1 and kind = 'unit_task_aldine' and obj_id = $2", [P, U5]))[0].title), '绑定待办写明后果');

// ---------- 四、停滞的通知、过问议题、待办说法 ----------
await sys('select unit_stall_tick()');
ok((await q("select payload->>'text' t from feishu_outbox where user_id = $1", [P])).some((r) => /有一期没有达到「有推进」/.test(r.t ?? '')), '停滞通知用新说法');
await ctx(null); await q('select stall_motions_sync()');
const mo = await one("select title, body from motion where ref_kind = 'unit_stall' and ref_id = $1", [U4]);
ok(mo && /有一期没有达到「有推进」/.test(mo.body) && /Aldine/.test(mo.body) && !/连续两期/.test(mo.body), '过问议题说明三项');
ok(/有一期没有达到「有推进」/.test((await one("select title from my_todo_all where kind = 'unit_stalled' and obj_id = $1", [U4])).title), '停滞待办用新说法');

// ---------- 五、起算日：progress_dual_from 以前的各期照旧，不倒算 ----------
const O1 = await unit('DEMO-PG-O1'), O2 = await unit('DEMO-PG-O2'), O3 = await unit('DEMO-PG-O3');
await commit(O1, '2026-12-08T10:00:00+08:00');   // 12-07 一期只有提交：旧口径算有动静
await bw(O1, '2026-12-21');   // 本期登了（0643：本期漏登即停滞）
await bw(O3, '2026-11-23');                       // 12-07 一期什么都没有，11-23 登了：旧口径只差一期，不停滞
await day('2026-12-22');
eq((await parts(O1, '2026-12-07')).dual, false, '12-07 一期按旧口径');
eq([await stall(O1), await stall(O2)], ['active', 'stalled'], '旧口径：有提交即算有动静；连续两期没有才停滞');
// O3：12-07 一期（旧口径）没动静，12-21 一期登记日已过又没登双周表，本期已确定不满足，即刻停滞（0642）
eq(await stall(O3), 'stalled', '上一期没推进、本期漏登双周表：即刻停滞');
eq((await call(P, "select link from api.unit_task where project_id = $1 and code = 'progress'", [O1]))[0].link, '#/unit/' + O1 + '/biweekly', '12-21 一期起本期有推进按三项');
await day('2026-12-14');
eq((await call(P, "select link, coins from api.unit_task where project_id = $1 and code = 'progress'", [O1])).map((r) => [r.link, Number(r.coins)])[0], ['#/iterate/submit', 50], '起算前的一期照旧：交阶段稿');
// 起算日是规则参数：挪到 01-04，12-21 一期改按旧口径
await day('2027-01-20');
await call(D, "select set_rule_param('progress_dual_from', to_jsonb('2027-01-04'::date))");
eq((await parts(U3, '2026-12-21')).dual, false, '12-21 一期改按旧口径');
await call(D, "select set_rule_param('progress_dual_from', to_jsonb('2026-12-21'::date))");
// 门槛是规则参数：改成 2 期，只差一期的不算停滞
await day('2027-01-18');   // 登记日当天：本期还没确定
eq(await stall(U4), 'active', '登记日当天：上一期没登也不带进本期（0666）');
await call(D, "select set_rule_param('stall_periods', '2'::jsonb)");
await day('2027-01-20');
await call(D, "select set_rule_param('stall_periods', '1'::jsonb)");
eq(await stall(U4), 'stalled');

// ---------- 六、新口径的期没登双周表：登记日一过即停滞，不进缺交通报（0643） ----------
await day('2027-01-05');
const U6 = await unit('DEMO-PG-6');
await bw(U6, '2026-12-21'); await commit(U6, '2026-12-22T10:00:00+08:00');
const line = (await q('select line from council_register_miss() where project_id = $1', [U6]))[0]?.line ?? '';
eq(await stall(U6), 'stalled', '新口径的期漏登双周表：登记日一过即停滞（0643）');
eq(line, '', '已停滞的不进缺交通报，由过问办理');

// ---------- 七、日常 01：有对得上人的提交那天自动登记，幂等，每期至多 10 天 ----------
await day('2027-01-31');   // 01-18 一期的最后一天
const daily = async (u) => (await q("select day::text d, via from daily_rev where user_id = $1 order by day", [u]));
const before = (await daily(A)).length;
await sys("select aldine_watch_save($1,'demopg6',$2::jsonb,null)", [U6, JSON.stringify([{ hash: hash(), date: '2027-01-30T03:00:00Z', author: '虚构成员甲' }])]);
await sys("select aldine_watch_save($1,'demopg6',$2::jsonb,null)", [U6, JSON.stringify([{ hash: hash(), date: '2027-01-30T05:00:00Z', author: '虚构成员甲' }])]);
const dA = await daily(A);
eq(dA.length - before, 1, '同一天两次提交只记一天');
eq(dA.find((r) => r.d === '2027-01-30').via, 'aldine', '记为 Aldine 自动登记');
await sys("select aldine_watch_save($1,'demopg6',$2::jsonb,null)", [U6, JSON.stringify([{ hash: hash(), date: '2027-01-01T03:00:00Z', author: '虚构成员甲' }])]);
eq((await daily(A)).some((r) => r.d === '2027-01-01'), false, '14 天以前的提交不补记');
// 再记十天（01-18 至 01-28），本期共 12 天，名义币只发 10 天
const many = Array.from({ length: 11 }, (_, i) => ({ hash: hash(), date: `2027-01-${String(18 + i).padStart(2, '0')}T02:00:00Z`, author: '虚构成员甲' }));
await sys("select aldine_watch_save($1,'demopg6',$2::jsonb,null)", [U6, JSON.stringify(many)]);
await sys('select coin_task_tick()'); await sys('select coin_task_tick()');
const aw = await q("select source_key from coin_task_award where user_id = $1 and code = 'daily' and amount > 0 and source_key between '2027-01-18' and '2027-01-31'", [A]);
eq(aw.length, 10, '本期至多 10 天发 daily，重跑不重复');
eq(new Set(aw.map((r) => r.source_key)).size, 10, '键是日期，每天一次');
// 手动登记照旧
await call(P, 'select log_revision($1, null, $2)', [U6, '手动登记']);
eq((await daily(P)).find((r) => r.d === '2027-01-31').via, 'page', '手动登记照旧可用');
await sys("select aldine_watch_save($1,'demopg6',$2::jsonb,null)", [U6, JSON.stringify([{ hash: hash(), date: '2027-01-31T03:00:00Z', author: '虚构负责人' }])]);
eq((await daily(P)).filter((r) => r.d === '2027-01-31').map((r) => r.via), ['page'], '已手动登记的那天不改');

// ---------- 八、对不上人的署名：待办、认领、补 user_id ----------
await sys("select aldine_watch_save($1,'demopg6',$2::jsonb,null)", [U6, JSON.stringify([{ hash: hash(), date: '2027-01-29T03:00:00Z', author: '甲的笔名' }, { hash: hash(), date: '2027-01-29T04:00:00Z', author: 'Assistant' }])]);
const tc = await q("select title from my_todo_all where kind = 'aldine_claim' and obj_id = $1 and user_id = $2", [U6, A]);
ok(tc.length === 1 && /甲的笔名/.test(tc[0].title) && !/Assistant/.test(tc[0].title), '名单里的人有认领待办，智能体署名不列');
eq((await call(A, 'select unclaimed from api.unit_progress where project_id = $1', [U6]))[0].unclaimed, ['甲的笔名'], '卡片列出对不上人的署名');
await raises(/本人所在研究单元/, () => call(X, 'select claim_aldine_name($1,$2)', [U6, '甲的笔名']));
await raises(/智能体/, () => call(A, 'select claim_aldine_name($1,$2)', [U6, 'Assistant']));
const del = (await daily(A)).filter((r) => r.d === '2027-01-29').length;
eq((await call(A, 'select claim_aldine_name($1,$2) k', [U6, '甲的笔名']))[0].k, 1, '补上一次提交');
eq((await one("select user_id from aldine_commit_seen where author = '甲的笔名'")).user_id, A, 'user_id 已补');
ok((await one('select aldine_names from person where user_id = $1', [A])).aldine_names.includes('甲的笔名'), '记进本人用过的名字');
eq((await daily(A)).filter((r) => r.d === '2027-01-29').length, Math.max(del, 1), '补上的那天也记日常');
eq((await q("select count(*)::int c from my_todo_all where kind = 'aldine_claim' and obj_id = $1", [U6]))[0].c, 0, '认领后待办消失');
await raises(/没有对不上人的提交/, () => call(P, 'select claim_aldine_name($1,$2)', [U6, '甲的笔名']));
eq((await one("select aldine_match_user($1, '甲的笔名') u", [U6])).u, A, '以后的提交按这个名字对人');

// ---------- 九、提交说明、记忆文件、双周表预填 ----------
await raises(/当前角色不能/, () => call(A, "select aldine_watch_extra($1,'demopg6','[]'::jsonb,null)", [U6]));
const h1 = (await one("select hash from aldine_commit_seen where unit_id = $1 and author = '甲的笔名'", [U6])).hash;
const ex = (await sys("select aldine_watch_extra($1,'demopg6',$2::jsonb,$3::jsonb) r", [U6, JSON.stringify([{ hash: h1, message: '补充消融实验' }]),
  JSON.stringify([{ file: 'TASKS.md', body: '- [ ] 2027-01-30 补实验' }, { file: 'DECISIONS.md', body: '- 2027-01-29 改用新基线（虚构负责人）' }, { file: 'notes.md', body: 'x' }])]))[0].r;
eq([ex.messages, ex.memory], [1, 2], '记下说明和两个记忆文件（别的文件不记）');
const pf = (await call(P, 'select * from api.unit_aldine_prefill where project_id = $1', [U6]))[0];
ok(pf.commits.some((c) => c.message === '补充消融实验' && c.author === '虚构成员甲') && pf.memory.map((m) => m.file).join() === 'DECISIONS.md,TASKS.md', '预填视图：提交（作者对到人）和记忆文件');
eq((await call(X, 'select * from api.unit_aldine_prefill where project_id = $1', [U6])).length, 0, '旁人看不到预填');
await sys("select aldine_watch_extra($1,'demopg6','[]'::jsonb,$2::jsonb)", [U6, JSON.stringify([{ file: 'TASKS.md', body: '- [ ] 新任务' }])]);
eq((await q('select file from aldine_memory where unit_id = $1', [U6])).map((r) => r.file), ['TASKS.md'], '读到但没有的文件删掉');
await sys("select aldine_watch_extra($1,'demopg6','[]'::jsonb,null)", [U6]);
eq((await q('select file from aldine_memory where unit_id = $1', [U6])).length, 1, '读不到（null）不动');

console.log(`unit-progress: ${n} 项通过`);
