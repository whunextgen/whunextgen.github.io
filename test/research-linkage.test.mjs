// 研究线联动（0370–0375）：研究单元绑定一个 Aldine 项目、成立即排建项目、名单增减排共享、质疑写批注并读回、
// 录用生成待核对成果并按成果铸币、撤销录用不删成果、结束研究单元一次收尾、停滞从成立算起、课题结项、试做和申诉走名单入口、
// 换负责人通知、旧地址和旧说法、意向不接收。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0; const today = '2026-12-07';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', today]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = (sql, p = []) => as(null, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
const user = async (name, role = 'member') => {
  const id = (await q("insert into app_user(name,role,feishu_open_id,email) values($1,$2,$3,$4) returning id", [name, role, 'test_' + name, `${Math.random().toString(36).slice(2, 8)}@example.com`]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id;
};
const outbox = async (uid, re) => (await q('select payload->>\'text\' t from feishu_outbox where user_id = $1', [uid])).some((r) => re.test(r.t));
const events = async (kind, id, ev) => Number((await one('select count(*) c from object_event where obj_kind = $1 and obj_id = $2 and event = $3', [kind, id, ev])).c);
const ops = async (unit, kind) => q('select * from aldine_op where unit_id = $1 and kind = $2 order by id', [unit, kind]);

const P = await user('虚构负责人'), A = await user('虚构甲'), B = await user('虚构乙'), X = await user('虚构旁人'), D = await user('虚构中心负责人', 'director');
const E = await user('虚构秘书');
const evalRole = (await one("select r.id from rbac_role r join rbac_role_perm rp on rp.role_id = r.id where rp.perm = 'budget.evaluate' limit 1")).id;
await q("insert into rbac_grant(user_id, role_id, from_date) values($1,$2,'2026-01-01')", [E, evalRole]);
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const mkUnit = async (code, owner, proposed = false) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at) values($1,$1,$2,'paper',$3,true,$4,'project',now()) returning id", [code, owner, topic, proposed])).id;

// ---------- 一、成立即排建项目；建成后绑定并共享给名单 ----------
const U = await mkUnit('DEMO-T-01', P, true);
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [U, A]);
eq((await ops(U, 'create_project')).length, 0, '申请中不建');
await q('update project set proposed = false where id = $1', [U]);
const cp = await ops(U, 'create_project');
eq(cp.length, 1); eq(cp[0].payload.name, 'DEMO-T-01'); eq(cp[0].payload.template, 'clain-arxiv');
ok(await events('unit', U, 'established') === 1, '成立事件');
// 负责人没连接 Aldine 的（0710）：留在排队里等，提示一次，不记失败、不耗次数；连接后接着办
eq((await sys('select * from aldine_op_take(10)')).length, 0, '没连接的不取');
await sys('select * from aldine_op_take(10)');
const wait1 = (await ops(U, 'create_project'))[0];
ok(wait1.status === 'pending' && wait1.tries === 0 && wait1.waiting_since, '等授权');
eq(Number((await one("select count(*) c from feishu_outbox where user_id = $1 and payload->>'text' like '%连接 Aldine%'", [P])).c), 1, '只提示一次');
const connect = (uid) => sys("select aldine_connection_set($1, 'acct', 'client', 'v1.demo.demo', 'v1.demo.demo', now() + interval '1 day', now() + interval '30 days')", [uid]);
await connect(P);
const taken = await sys('select * from aldine_op_take(10)');
eq(taken.map((r) => [r.kind, r.act_as]), [['create_project', P]]);
await sys("select aldine_op_done($1, true, '{\"id\":\"demoproj01\"}'::jsonb)", [cp[0].id]);
eq((await one('select aldine_project_id, aldine_main from project where id = $1', [U])), { aldine_project_id: 'demoproj01', aldine_main: 'demoproj01' });
eq((await ops(U, 'share_add')).map((r) => r.user_id), [A], '名单里的人排进共享');
ok(await outbox(P, /已按中心模板建好并绑定/), '负责人收到');
// 建不成：五次或终态失败后通知负责人，待办里有「还没有绑定」
const U2 = await mkUnit('DEMO-T-02', P);
const cp2 = (await ops(U2, 'create_project'))[0];
await sys("select aldine_op_done($1, false, null, 'Aldine 返回 404', true)", [cp2.id]);
eq((await one('select status from aldine_op where id = $1', [cp2.id])).status, 'failed');
ok(await outbox(P, /没能自动建成.*CLAIN arXiv preprint/), '建不成通知负责人');
ok((await q("select * from my_todo_all where user_id = $1 and kind = 'unit_aldine_bind' and obj_id = $2", [P, U2])).length === 1, '待办：绑定');

// ---------- 二、绑定只由负责人改；交稿只认绑定；没绑定的写回 ----------
await raises(/负责人或中心负责人设定/, () => call(A, "select set_unit_aldine($1,'demoother')", [U]));
await raises(/已绑定研究单元「DEMO-T-01」/, () => call(P, "select set_unit_aldine($1,'demoproj01')", [U2]));
const snap = (u, uid, ald) => call(uid, "select save_aldine_snapshot($1,$2,repeat('c',40),'DemoFile0001',1000,null,null) r", [u, ald]);
await raises(/绑定的 Aldine 项目是 demoproj01/, () => snap(U, A, 'demoother'));
await snap(U, A, 'demoproj01');
ok(true);
await snap(U2, P, 'demoproj02');
eq((await one('select aldine_project_id from project where id = $1', [U2])).aldine_project_id, 'demoproj02', '交稿写回绑定');
await call(P, "select set_unit_aldine($1,'demoproj03')", [U2]);
ok(await events('unit', U2, 'aldine_bound') === 2);

// ---------- 三、名单增减排共享；离开中心排移出 ----------
await call(P, 'select add_project_member($1,$2)', [U, B]);
eq((await ops(U, 'share_add')).map((r) => r.user_id).sort(), [A, B].sort());
const take2 = await sys('select * from aldine_op_take(10)');
ok(take2.some((r) => r.kind === 'share_add' && r.user_id === B && r.email && r.aldine === 'demoproj01'), '共享带邮箱和项目');
await call(P, 'select remove_project_member($1,$2)', [U, B]);
eq((await ops(U, 'share_add')).filter((r) => r.status === 'pending').map((r) => r.user_id), [A], '移出时撤掉没办的加人');
eq((await ops(U, 'share_remove')).map((r) => r.user_id), [B]);
// t0 的离开事件
const pA = (await one('select id from person where user_id = $1', [A])).id;
await q("select emit_event('person', $1, 'left', 'active', 'left', '{}'::jsonb)", [pA]);
eq((await ops(U, 'share_remove')).map((r) => r.user_id).sort(), [A, B].sort());
// 不在岗的加不进名单（登记离开时 trg_person_roster 已把他移出名单，恢复在岗后重新加回）
await q("update person set status = 'left' where id = $1", [pA]);
await raises(/不在岗/, () => call(P, 'select add_project_member($1,$2)', [U, A]));
await q("update person set status = 'active' where id = $1", [pA]);
await call(P, 'select add_project_member($1,$2)', [U, A]);
for (const r of await sys('select * from aldine_op_take(50)')) if (r.kind !== 'comment_add') await sys('select aldine_op_done($1, true)', [r.id]);

// ---------- 四、质疑写成批注，指派给负责人；回复、解决读回 ----------
const SEM = (await one('select code from seminar order by code limit 1')).code;
const sid = (await one("select id from snapshot where project_id = $1", [U])).id;
const pitch = (await one("insert into snapshot_pitch(snapshot_id, seminar, status) values($1,$2,'accepted') returning id", [sid, SEM])).id;
const qid = (await one("insert into query(project_id,pitch_id,period_start,axis,body,raised_by,status,recorded_by) values($1,$2,'2026-12-07','li','虚构质疑：前提没说清',$3,'open',$4) returning id", [U, pitch, X, B])).id;
const cm = (await ops(U, 'comment_add'))[0];
ok(cm && cm.query_id === qid && cm.user_id === P, '质疑排成批注');
const tk = (await sys('select * from aldine_op_take(10)')).find((r) => r.id === cm.id);
ok(/研讨会质疑（理）：虚构质疑/.test(tk.body) && tk.owner_name === '虚构负责人', '批注正文、指派给负责人');
await sys("select aldine_op_done($1, true, '{\"comment_id\":\"c-01\",\"assigned\":\"虚构负责人\"}'::jsonb)", [cm.id]);
eq((await one('select aldine_comment_id, aldine_state from query where id = $1', [qid])), { aldine_comment_id: 'c-01', aldine_state: 'open' });
eq((await sys('select query_id from aldine_comment_watch()')).map((r) => r.query_id), [qid]);
await sys("select aldine_comment_sync($1, false, 1, '已补充前提', '虚构负责人')", [qid]);
ok(await outbox(X, /在 Aldine 上回复了这条质疑/), '提出人收到回复');
await sys("select aldine_comment_sync($1, true, 1, null, null)", [qid]);
eq((await one('select aldine_state, status from query where id = $1', [qid])), { aldine_state: 'resolved', status: 'open' }, '解决只记回应，不改研讨会规则');
eq((await sys('select query_id from aldine_comment_watch()')).length, 0);

// ---------- 五、录用：待核对成果、按成果铸币、撤销录用不删 ----------
await q("insert into token_param(key, value) values('rate', '1') on conflict (key) do update set value = excluded.value");
await q("insert into unit_coin(project_id, kind, amount, user_id) values($1,'invest',10,$2)", [U, A]);
const sub = async (title) => (await call(P, "select submission_save(null,$1,'self','ACL','2026-10',null,$2,'review',null,5,null,null,null) as id", [U, title]))[0].id;
const st = async (s, v) => { const t = (await one('select title from submission where id = $1', [s])).title; return call(P, "select submission_save($1,$2,'self','ACL','2026-10',null,$3,$4,null,5,null,null,null)", [s, U, t, v]); };
const s1 = await sub('虚构论文一'), s2 = await sub('虚构论文二');
await st(s1, 'accepted');
const a1 = (await one("select a.id from achievement a join milestone m on m.id = a.accept_id where m.submission_id = $1", [s1])).id;
const o1 = await one('select * from outcome where achievement_id = $1', [a1]);
ok(o1 && o1.level === 2 && o1.checked_at === null, '录用生成二级待核对');
ok((await q("select * from my_todo_all where user_id = $1 and kind = 'outcome_check' and obj_id = $2", [E, o1.id])).length === 1, '秘书岗待办');
ok(await outbox(E, /成果待核对.*虚构论文一/), '秘书岗收到');
await st(s2, 'accepted');
const a2 = (await one("select a.id from achievement a join milestone m on m.id = a.accept_id where m.submission_id = $1", [s2])).id;
const o2 = await one('select * from outcome where achievement_id = $1', [a2]);
ok(o2 && o2.level === 2 && o2.id !== o1.id, '同单元同级第二项成果另起一条');
// z 线：录用（achievement.created）即排网站论文 PR，每项成果一条
const paperQ = async (ach) => (await one("select count(*)::int c from site_change where kind = 'paper_add' and obj_id = $1", [ach])).c;
eq(await paperQ(a1), 1, '录用即排网站论文 PR');
eq(await paperQ(a2), 1, '第二项成果也排');
await call(E, 'select check_outcome($1, true)', [o1.id]);
await call(E, 'select check_outcome($1, true)', [o2.id]);
eq((await sys('select coin_mint_tick() n'))[0].n, 2, '两项成果各铸一次');
eq((await sys('select coin_mint_tick() n'))[0].n, 0, '不重复');
// z 线：成果核对之后才投入的不铸
await q("insert into unit_coin(project_id, kind, amount, user_id) values($1,'invest',10,$2)", [U, P]);
eq((await sys('select coin_mint_tick() n'))[0].n, 0, '核对之后才投入的不铸');
eq((await one("select count(*)::int c from coin_ledger where kind = 'mint' and user_id = $1", [P])).c, 0);
ok(await outbox(A, /铸币到账/), '得币的人收到');
// 撤销录用：成果标为已撤回，新论文通知和组内宣传的关联保留
const post = (await one("insert into paper_post(user_id, hf_id, brief, status, achievement_id) values($1,'2612.00001','虚构','open',$2) returning id", [A, a2]).catch(() => null))?.id;
await st(s2, 'review');
eq((await one('select withdrawn_at is not null w from achievement where id = $1', [a2])).w, true);
eq((await one('select withdrawn_at is not null w from outcome where id = $1', [o2.id])).w, true);
if (post) { eq((await one('select achievement_id from paper_post where id = $1', [post])).achievement_id, a2, '论文支持关联保留'); ok(await outbox(A, /录用已撤销/)); }
eq((await call(P, 'select status from api.achievement where id = $1', [a2]))[0].status, 'withdrawn');
await raises(/录用已撤销，不再核对/, () => call(E, 'select check_outcome($1, true)', [o2.id]));
// 再录用：接回原成果
await st(s2, 'accepted');
eq((await one('select withdrawn_at from achievement where id = $1', [a2])).withdrawn_at, null, '重新录用接回原成果');
eq(await paperQ(a2), 1, '接回（achievement.restored）不重复排网站论文 PR');
await q("update site_change set state = 'merged' where kind = 'paper_add' and obj_id = $1", [a2]);
await sys("select emit_event('achievement', $1, 'restored', 'withdrawn', 'accepted')", [a2]);
eq(await paperQ(a2), 1, 'PR 已合并的成果不再排');
await q("delete from site_change where kind = 'paper_add' and obj_id = $1", [a2]);
await sys("select emit_event('achievement', $1, 'restored', 'withdrawn', 'accepted')", [a2]);
eq(await paperQ(a2), 1, '撤回后接回、还没排过的照样排');

// ---------- 六、从 Aldine 交录用稿 ----------
const s3 = await sub('虚构论文三');
await raises(/绑定的 Aldine 项目是 demoproj01/, () => call(P, "select save_accepted_aldine($1,'demoother',repeat('d',40),'DemoFinal001',2000)", [s3]));
const fin = (await call(X, "select save_accepted_aldine($1,'demoproj01',repeat('d',40),'DemoFinal001',2000) r", [s3]).catch((e) => e));
ok(fin instanceof Error && /负责人和名单里的人/.test(fin.message), '名单外的不能交');
const r3 = (await call(P, "select save_accepted_aldine($1,'demoproj01',repeat('d',40),'DemoFinal001',2000) r", [s3]))[0].r;
eq((await one('select status from submission where id = $1', [s3])).status, 'accepted');
eq((await one('select final_commit, final_file from achievement where id = $1', [r3.achievement])), { final_commit: 'd'.repeat(40), final_file: 'DemoFinal001' });
ok((await q('select 1 from outcome where achievement_id = $1', [r3.achievement])).length === 1, '交录用稿也生成待核对成果');

// ---------- 七、结束研究单元：一次收尾 ----------
const U3 = await mkUnit('DEMO-T-03', P);
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [U3, A]);
await q("insert into unit_coin(project_id, kind, amount, user_id, remain, expires_on) values($1,'invest',5,$2,5,'2026-12-31')", [U3, A]);
const sn3 = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2026-12-07',1,'https://example.com/d',$2) returning id", [U3, A])).id;
const pt3 = (await one("insert into snapshot_pitch(snapshot_id, seminar, status) values($1,$2,'pending') returning id", [sn3, SEM])).id;
const pB = (await one('select id from person where user_id = $1', [B])).id;
const tr = (await one("insert into trial(project_id,user_id,person_id,mentor_id,start_on,end_on,task_title,task_detail,task_due,status) values($1,$2,$3,$4,'2026-12-01','2026-12-31','虚构任务','虚构任务说明','2026-12-10','running') returning id", [U3, B, pB, P])).id;
const pX = (await one('select id from person where user_id = $1', [X])).id;
const it = (await one("insert into recruit_interest(project_id,person_id,note) values($1,$2,'虚构意向') returning id", [U3, pX])).id;
await q("insert into biweekly_task(project_id, period_start, user_id) values($1,'2026-12-07',$2)", [U3, P]);
await call(P, 'select end_unit($1)', [U3]);
eq(Number((await one('select coalesce(sum(remain),0) s from unit_coin where project_id = $1', [U3])).s), 0, '名义币作废');
eq((await one('select status, note from snapshot_pitch where id = $1', [pt3])), { status: 'declined', note: '研究单元已结束，报告申请随之撤销' });
eq((await one('select status, conclusion from trial where id = $1', [tr])), { status: 'done', conclusion: 'unit_end' });
eq((await one('select status from recruit_interest where id = $1', [it])).status, 'closed');
eq((await one('select state from biweekly_task where project_id = $1', [U3])).state, 'dropped');
ok(await events('unit', U3, 'resources_recall') === 1, '发收回 key 和卡时的事件');
ok(await outbox(X, /意向关闭/) && await outbox(B, /试做终止/), '相关的人收到');
eq((await sys('select count(*)::int c from trial_tick() c'))[0].c >= 0, true);
// 财务岗停用（save_project）同样收尾
const U4 = await mkUnit('DEMO-T-04', P);
await q("insert into unit_coin(project_id, kind, amount, user_id, remain, expires_on) values($1,'invest',3,$2,3,'2026-12-31')", [U4, A]);
await call(D, "select save_project($1,'DEMO-T-04','DEMO-T-04','project',$2,false,$3)", [U4, P, topic]);
ok(await events('unit', U4, 'settled') === 1, '停用也收尾');

// ---------- 八、换负责人通知 ----------
await call(D, "select save_project($1,'DEMO-T-01','DEMO-T-01','project',$2,true,$3)", [U, B, topic]);
ok(await outbox(B, /你已成为研究单元「DEMO-T-01」的负责人/) && await outbox(P, /负责人已改为 虚构乙/), '新旧负责人收到');
await call(D, "select save_project($1,'DEMO-T-01','DEMO-T-01','project',$2,true,$3)", [U, P, topic]);

// ---------- 九、停滞从成立算起 ----------
const U5 = await mkUnit('DEMO-T-05', P);
eq((await call(P, 'select unit_stall($1) s', [U5]))[0].s, 'active', '新成立的不算停滞');

// ---------- 十、课题结项决议生效：下属单元结束、课题停用；申诉决议经名单入口 ----------
const T2 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-S','虚构课题二',$1,'big',true,false,'project') returning id", [D])).id;
const U6 = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-S-01','DEMO-S-01',$1,'paper',$2,true,false,'project') returning id", [P, T2])).id;
const mo = (await one("insert into motion(mtype,category,title,body,threshold,ballot,ref_kind,ref_id,ref_code,status,proposer_id) values('main','topic','虚构结项','虚构','majority','open','project_end',$1,'close','passed',$2) returning id", [T2, D])).id;
await q("update motion set status = 'effective', effective_at = now() where id = $1", [mo]);
eq((await one('select active from project where id = $1', [T2])).active, false, '课题停用');
eq((await one('select unit_status from project where id = $1', [U6])).unit_status, 'ended', '下属单元结束');
ok(await events('unit', U6, 'settled') === 1);
// 申诉
const U7 = await mkUnit('DEMO-T-07', P);
const tr7 = (await one("insert into trial(project_id,user_id,person_id,mentor_id,start_on,end_on,task_title,task_detail,task_due,status,conclusion) values($1,$2,$3,$4,'2026-11-01','2026-11-30','虚构任务','虚构任务说明','2026-11-10','done','end') returning id", [U7, X, pX, P])).id;
const ma = (await one("insert into motion(mtype,category,title,body,threshold,ballot,ref_kind,ref_id,status,proposer_id) values('main','research','虚构申诉','虚构','majority','open','trial_appeal',$1,'passed',$2) returning id", [tr7, X])).id;
await q("update motion set status = 'effective', effective_at = now() where id = $1", [ma]);
await q("select set_config('app.uid','',false)"); await q("select motion_apply($1,'effective')", [ma]);
eq(Number((await one('select count(*) c from project_member where project_id = $1 and user_id = $2 and left_on is null', [U7, X])).c), 1, '恢复名单一次');
ok(await outbox(P, /申诉决议生效/), '负责人收到');

// ---------- 十一、试做指导人不在岗：负责人另指定 ----------
const tr8 = (await one("insert into trial(project_id,user_id,person_id,mentor_id,start_on,end_on,task_title,task_detail,task_due,status) values($1,$2,$3,$4,'2026-12-01','2026-12-31','虚构任务','虚构任务说明','2026-12-10','running') returning id", [U7, B, pB, A])).id;
await q("update person set status = 'left' where id = $1", [pA]);
ok((await q("select * from my_todo_all where user_id = $1 and kind = 'trial_mentor' and obj_id = $2", [P, tr8])).length === 1, '待办：另指定指导人');
await sys('select trial_tick()');
ok(await outbox(P, /试做待另指定指导人/));
await raises(/不在岗/, () => call(P, 'select set_trial_mentor($1,$2)', [tr8, A]));
await call(P, 'select set_trial_mentor($1,$2)', [tr8, D]);
eq((await one('select mentor_id from trial where id = $1', [tr8])).mentor_id, D);
await q("update person set status = 'active' where id = $1", [pA]);

// ---------- 十二、意向不接收；采纳意见的说法；旧地址 ----------
const it2 = (await one("insert into recruit_interest(project_id,person_id,note) values($1,$2,'虚构意向二') returning id", [U7, pA])).id;
ok((await q("select * from my_todo_all where user_id = $1 and kind = 'interest_open' and obj_id = $2", [P, it2])).length === 1);
await raises(/由负责人决定/, () => call(X, 'select decline_interest($1, null)', [it2]));
await call(P, "select decline_interest($1, '方向不合')", [it2]);
eq((await one('select status, decline_note from recruit_interest where id = $1', [it2])), { status: 'declined', decline_note: '方向不合' });
ok(await outbox(A, /没有接收你的意向：方向不合/));
const rn = (await one("insert into review_note(snapshot_id, author_id, day, body) values($1,$2,'2026-12-07','虚构意见') returning id", [sid, X])).id;
await call(P, 'select adopt_review($1)', [rn]);
ok(!(await outbox(X, /记入利/)) && await outbox(X, /记在这份阶段稿的审阅记录上/), '不再说记入利');
const defs = (await q("select string_agg(pg_get_functiondef(p.oid), ' ') d from pg_proc p where proname in ('confirm_unit','propose_unit','add_query_member','selection_reminder_targets','snapshot_pdf_remind_tick','pitch_to_meeting')"))[0].d;
ok(!/#\/project\//.test(defs) && !/课题管理/.test(defs) && !/阶段稿与质疑/.test(defs), '旧地址、旧说法已清');

// ---------- 十三、单点登录记人；参数 ----------
await call(A, "select aldine_seen('虚构甲')");
await call(A, "select aldine_seen('虚构甲新名')");
eq((await one('select aldine_sub, aldine_names from person where user_id = $1', [A])), { aldine_sub: A, aldine_names: ['虚构甲', '虚构甲新名'] });
eq((await call(P, 'select aldine_names from api.aldine_people where user_id = $1', [A]))[0].aldine_names, ['虚构甲', '虚构甲新名']);
eq((await q("select key from path_param where key in ('unit_apply_min_rank','query_team_joins_roster','unit_end_coins','accept_outcome_level','aldine_unit_template') order by key")).length, 5);

console.log(`research-linkage: ${n} assertions passed`);
