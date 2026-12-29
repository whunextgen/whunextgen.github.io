// 联席会议取消（0713）：原来要表决的每一类事项都改为「提交 → 中心负责人待办 → 同意或退回 → 生效」；非中心负责人被拒；
// 不再产生议题和联席场次；迁移时未结议题转入待办、不丢、不自动通过、不发消息；历史只读。只用虚构人员和虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0; const TODAY = '2027-03-15';   // 登记日
const ok = (v, why) => { assert.ok(v, why); n++; };
const eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const as = async (uid, sql, p = []) => {
  await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.today',$2,false)", [uid || '', TODAY]);
  await db.exec('set role app_api');
  try { return await q(sql, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false), set_config('app.role_cache','',false)"); }
};
const no = async (re, uid, sql, p = []) => { let e; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `应当拒绝：${sql}`); assert.match(e.message, re); n++; };
const user = async (name, role = 'member', rank = 'intern', grant = null) => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testcr${String(++seq).padStart(4, '0')}`])).id;
  await q("insert into person(name,user_id,status,rank,kind) values($1,$2,'active',$3,'phd')", [name, id, rank]);
  if (grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, grant]);
  return id;
};
const pid = async (u) => (await one('select id from person where user_id=$1', [u])).id;
const quiet = async (fn) => { await db.exec('set session_replication_role = replica'); try { return await fn(); } finally { await db.exec('set session_replication_role = origin'); } };

// ---------- 一、上线前的库 ----------
const files = readdirSync('supabase/migrations').sort(), at = files.findIndex((f) => f.startsWith('0713'));
for (const f of files.slice(0, at)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await q("select set_config('app.today',$1,false)", [TODAY]);
const D = await user('虚构主任', 'director', 'director'), SEC = await user('虚构秘书', 'member', 'assistant', 'assistant'), OWN = await user('虚构课题负责人', 'member', 'pi'),
  RS = await user('虚构研究员', 'member', 'researcher'), RS2 = await user('虚构研究员乙', 'member', 'researcher'), RI = await user('虚构实习生'), RA = await user('虚构助理研究员', 'member', 'assistant'), AS = await user('虚构助理岗', 'member', 'assistant');
const proj = async (code, name, o = {}) => quiet(async () => (await one(`insert into project(code,name,kind,owner_id,active,layer,parent_id,proposed,applied_at,apply_note,parent_ok_at,parent_ok_by,recruiting)
  values($1,$2,'project',$3,true,$4,$5,$6,$7,$8,$9,$10,case when $5::uuid is not null then false end) returning id`, [code, name, o.owner ?? OWN, o.parent ? 'paper' : 'big', o.parent ?? null, !!o.proposed, o.proposed && o.parent ? '2027-03-01' : null, o.proposed ? '虚构说明' : null, o.ok ? '2027-03-01' : null, o.ok ? OWN : null])).id);
const T1 = await proj('XT1', '虚构课题甲'), T2 = await proj('XT2', '虚构课题乙', { proposed: true }), T3 = await proj('XT3', '虚构课题丙'), T4 = await proj('XT4', '虚构课题丁'), T5 = await proj('XT5', '虚构课题戊');
const U1 = await proj('XT1-01', '虚构单元在表决', { parent: T1, proposed: true, ok: true, owner: RA }), U2 = await proj('XT1-02', '虚构单元待同意', { parent: T1, proposed: true, owner: RS }),
  U3 = await proj('XT1-03', '虚构单元停滞中', { parent: T1 }), U4 = await proj('XT1-04', '虚构单元待终止', { parent: T1, owner: RS }), U5 = await proj('XT1-05', '虚构单元已通过', { parent: T1, proposed: true, owner: RS2 }), U6 = await proj('XT1-06', '虚构单元试做', { parent: T1 });
await q("insert into budget_year(year,due_date,stage,plan_at,fixed_total,issued_at) values(2027,'2026-12-31','issued',now(),900000,now()),(2028,'2027-12-31','declare',now(),null,null)");
const TIER = (await one("insert into budget_tier(year,name,amount,slots) values(2028,'虚构甲档',300000,3) returning id")).id, TIER2 = (await one("insert into budget_tier(year,name,amount,slots) values(2028,'虚构乙档',100000,3) returning id")).id;
const CAT = (await one('select id from budget_category where not labor and active and not coin order by sort limit 1')).id;
const B1 = await quiet(async () => (await one("insert into project_budget(year,project_id,status,submitted_at,issued_at) values(2027,$1,'submitted',now(),now()) returning id", [T1])).id);
const line = (p, fixed) => quiet(async () => (await one('insert into project_budget_line(budget_id,category_id,purpose,q1,q2,q3,q4,applied,fixed) values($1,$2,$3,0,0,0,0,$4,$4) returning id', [B1, CAT, p, fixed])).id);
const L1 = await line('虚构测试费', 10000), L2 = await line('虚构材料费', 20000), L3 = await line('虚构差旅费', 30000);
await q("insert into admission_quota(year,kind,quota) values(2026,'phd',9),(2027,'phd',9),(2028,'phd',9)");
// 各种状态的旧议题
const mot = (o) => quiet(async () => (await one(`insert into motion(mtype,category,title,body,proposer_id,subjects,threshold,ballot,status,ref_kind,ref_id,ref_year,ref_code,auto,online,vote_until,veto_until,effective_at,decided_at,parent_id,created_at)
  values($1,'other',$2,$3,$4,'{}','majority','open',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id`,
  [o.mtype ?? 'main', o.title, o.body ?? '虚构正文', o.by ?? RS, o.status, o.kind ?? null, o.ref ?? null, o.year ?? null, o.code ?? null, !!o.kind, o.status === 'voting', o.status === 'voting' ? '2027-03-01' : null, o.status === 'passed' ? '2027-03-01' : null,
    o.status === 'effective' ? '2027-03-01' : null, ['effective', 'failed'].includes(o.status) ? '2027-03-01' : null, o.parent ?? null, o.at ?? '2027-02-20'])).id);
const mUnit = await mot({ title: '成立研究单元「虚构单元在表决」', kind: 'unit', ref: U1, status: 'voting', by: RA });
await mot({ title: '成立研究单元「虚构单元已通过」', kind: 'unit', ref: U5, status: 'effective', by: RS2 });
await quiet(() => q('insert into tier_pick(year,project_id,tier_id,reason,picked_by,kind) values(2028,$1,$2,$3,$4,$5)', [T2, TIER, '虚构理由', OWN, 'new']));
const mTier = await mot({ title: '2028 年度课题立项：虚构课题乙', kind: 'tier', ref: T2, year: 2028, status: 'passed', by: OWN });
const fc = (l, st, to) => quiet(async () => (await one('insert into fixed_change(line_id,year,project_id,amount_from,amount_to,reason,requested_by,status) values($1,2027,$2,20000,$3,$4,$5,$6) returning id', [l, T1, to, '虚构原因', OWN, st])).id);
const FC1 = await fc(L2, 'approved', 25000);
const mFc = await mot({ title: '虚构课题甲 追加预算', kind: 'fixed_change', ref: FC1, year: 2027, status: 'effective', by: OWN });
const PR1 = await quiet(async () => (await one("insert into period_report(year,quarter,project_id,review,plan,submitted_by) values(2027,1,$1,'虚构复盘','虚构计划',$2) returning id", [T1, OWN])).id);
const mPr = await mot({ title: '2027 第 1 预算期预算', kind: 'period_report', ref: PR1, year: 2027, status: 'seconded', by: OWN });
const mEnd = await mot({ title: '终止研究单元「虚构单元待终止」', kind: 'project_end', ref: U4, code: 'stall', status: 'seconded' });
const mInq = await mot({ title: '过问：研究单元「虚构单元停滞中」停滞', mtype: 'inquiry', kind: 'unit_stall', ref: U3, status: 'seconded' });
const AD1 = await quiet(async () => (await one("insert into admission(year,name,kind,intro,recommender,status) values(2027,'虚构候选人甲','phd','虚构推荐理由',$1,'recommended') returning id", [RS])).id);
const mAd = await mot({ title: '推荐接收 虚构候选人甲 为博士生', kind: 'admission', ref: AD1, year: 2027, status: 'effective' });
const TR1 = await quiet(async () => (await one("insert into term_review(term,person_id,user_id,track,status,conclusion,opinion,drafted_by) values('2026秋',$1,$2,'group','leave_pending','leave','虚构意见',$3) returning id", [await pid(RI), RI, RS])).id);
const mTr = await mot({ title: '2026秋 学期考核：虚构实习生，建议退组', kind: 'term_review', ref: TR1, status: 'effective' });
const mAssist = await mot({ title: '建议免去 虚构助理岗 的助理岗位', kind: 'assist_removal', ref: AS, status: 'effective', by: D });
await quiet(async () => { await q('insert into assist_motion(motion_id,user_id,reason,created_at) values($1,$2,$3,now())', [mAssist, AS, 'overdue']); await q("insert into assist_post(user_id,from_on,added_by) values($1,'2026-12-01',$2)", [AS, D]); });
const mFree = await mot({ title: '虚构自由提案', status: 'proposed', body: '虚构自由提案正文' });
await mot({ title: '虚构修正案', mtype: 'amend', status: 'seconded', parent: mFree, body: '虚构修正内容' });
const mOldPass = await mot({ title: '虚构历史决议', status: 'effective' }), mOldFail = await mot({ title: '虚构未通过', status: 'failed' });
await quiet(() => q("insert into motion_vote(motion_id,round,user_id,choice) values($1,1,$2,'yes')", [mOldPass, RS]));
const ses = (st, day) => quiet(async () => (await one("insert into meeting_session(kind,held_on,starts_at,minutes,status,source,cal_event_id,cfp_sent_at) values('council',$1::date,$1::date + time '15:00',60,$2,'series',$3,now()) returning id", [day, st, `ev-${day}`])).id);
const S1 = await ses('scheduled', '2027-03-16'), S0 = await ses('done', '2027-03-01');
await quiet(() => q("insert into meeting_series(kind,rule,anchor,start_time,minutes) values('council','biweekly','2027-03-16','15:00',60) on conflict do nothing"));
const EV0 = await quiet(async () => (await one("insert into attend_event(kind,held_on,title,recorded_by,ended_at) values('council','2027-03-01','虚构联席会议',$1,now()) returning id", [D])).id);
const EV1 = await quiet(async () => (await one("insert into attend_event(kind,held_on,title,recorded_by) values('council','2027-03-02','虚构联席会议（没散会）',$1) returning id", [D])).id);
await quiet(() => q("insert into meeting_minutes(event_id,body,updated_by) values($1,'虚构纪要',$2)", [EV0, D]));
await quiet(() => q("insert into council_member(user_id,added_by,add_reason) values($1,$2,'虚构')", [RS, D]));

const cnt = async () => (await one('select (select count(*) from feishu_outbox)::int o, (select count(*) from object_event)::int e, (select count(*) from motion)::int m'));
const c0 = await cnt(), votes0 = await q('select * from motion_vote order by motion_id, user_id');
const hist = "select id,seq,title,body,yes,no,abstain,proposer_id,status,note from motion where id = any($1) order by seq", hist0 = await q(hist, [[mOldPass, mOldFail]]);
const later = files.findIndex((f) => f.startsWith('0774'));   // 课题负责人同意取消（0774）及以后的，第二节核对完再跑
for (const f of files.slice(at, later)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await q("select set_config('app.today',$1,false)", [TODAY]);

// ---------- 二、转办：不丢、不自动通过、不发消息 ----------
eq(await cnt(), c0, '迁移不发消息、不写事件、议题一条不增不减');
eq((await q("select count(*)::int c from motion where status in ('proposed','seconded','voting','passed')"))[0].c, 0, '没有未结的议题');
ok((await one('select note from motion where id=$1', [mUnit])).note.startsWith('联席会议取消，转中心负责人决定'), '转办的写明');
ok((await one('select note from motion where id=$1', [mTier])).note.includes('已表决通过，否决期未满'), '已通过、否决期未满的写明');
eq((await one('select status, note from motion where id=$1', [mInq])), { status: 'withdrawn', note: '联席会议取消' }, '过问只关闭，不转办');
eq(await q(hist, [[mOldPass, mOldFail]]), hist0, '已办结的议题一字不动'); eq(await q('select * from motion_vote order by motion_id, user_id'), votes0, '票不动');
const open = async () => (await as(D, "select id,kind,ref_id,title,ready,status from api.center_decision where status='open' order by seq"));
const o0 = await open(), find = (k, ref) => o0.find((x) => x.kind === k && x.ref_id === ref);
for (const [k, ref, id] of [['unit', U1, mUnit], ['tier', T2, mTier], ['fixed_change', FC1, mFc], ['period_report', PR1, mPr], ['project_end', U4, mEnd], ['admission', AD1, mAd], ['term_review', TR1, mTr], ['assist_removal', AS, mAssist]]) eq(find(k, ref)?.id, id, `${k} 转入待决定，编号沿用议题`);
eq(o0.filter((x) => x.kind === 'proposal').map((x) => x.id), [mFree], '自由提案转入一份，修正案不另列');
ok((await one('select body from center_decision where id=$1', [mFree])).body.includes('虚构修正内容'), '修正案内容并入正文');
ok(find('unit', U5), '决议已生效、未确认成立的研究单元也列入'); ok(find('unit', U2), '等课题负责人同意的登记在册');
eq([find('unit', U1).ready, find('unit', U2).ready, find('unit', U5).ready], [true, false, false], '课题负责人没同意的不列入待办');
eq(o0.length, 11, '不多不少');
eq((await one('select proposed from project where id=$1', [U1])).proposed, true, '不自动通过');
eq(await q("select kind,status from meeting_session where id = any($1) order by held_on", [[S0, S1]]), [{ kind: 'council', status: 'done' }, { kind: 'council', status: 'cancelled' }], '未开的场次取消，开过的不动');
ok((await one('select ended_at from attend_event where id=$1', [EV1])).ended_at, '没散会的就地散会，不再能签到');
eq((await one("select count(*)::int c from meeting_series where kind='council' and active")).c, 0, '排期规则停用');
eq((await one('select count(*)::int c from council_member where removed_at is null')).c, 0, '名单停用');
const todo = async (u) => q("select kind,obj_id,title,link from my_todo_all where user_id=$1 and (kind ~ 'motion|decide|director_talk|unit_check|fixed_change' or link ~ '#/(council|motion)')", [u]);
eq((await todo(D)).map((x) => x.obj_id).sort(), o0.filter((x) => x.ready).map((x) => x.id).sort(), '中心负责人的待办一行一项');
ok((await todo(D)).every((x) => ['director_decide', 'director_talk'].includes(x.kind) && x.link === '#/decide/' + x.obj_id), '待办点开到那一项');
for (const u of [SEC, OWN, RS, RA]) eq(await todo(u), [], '别人没有表决、附议、评定、核对的待办');

for (const f of files.slice(later)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
eq((await one('select status from center_decision where id=$1', [mEnd])).status, 'withdrawn', '因停滞转来、还没决定的终止撤下（0783）');
await q("insert into center_decision(kind,ref_id,ref_code,title) values('project_end',$1,'end','虚构：终止研究单元')", [U4]);

// ---------- 三、每一类：同意、退回、权限 ----------
const decide = (id, yes, note = null, u = D) => as(u, 'select decide_center($1,$2,$3)', [id, yes, note]);
const cur = async (kind, ref) => one("select id,status,note,body from center_decision where kind=$1 and ref_id=$2 order by seq desc limit 1", [kind, ref]);
const inTodo = async (id) => !!(await todo(D)).find((x) => x.obj_id === id);
for (const x of o0) for (const u of [SEC, OWN, RS, RI]) await no(/由中心负责人决定/, u, 'select decide_center($1,true,null)', [x.id]);
await no(/退回的理由/, D, 'select decide_center($1,false,$2)', [mUnit, ' ']);
const both = async (kind, ref, yes, note) => { const c = await cur(kind, ref); ok(c && c.status === 'open' && await inTodo(c.id), `${kind} 提交后在中心负责人待办`); await no(/由中心负责人决定/, RS2, 'select decide_center($1,$2,$3)', [c.id, yes, note ?? '虚构']); await decide(c.id, yes, note);
  const d = await one('select status,note,decided_by from center_decision where id=$1', [c.id]); eq([d.status, d.decided_by], [yes ? 'approved' : 'returned', D], `${kind} 办结`); if (note) eq(d.note, note, '理由留下'); ok(!(await inTodo(c.id)), `${kind} 离开待办`); await no(/已办结/, D, 'select decide_center($1,true,null)', [c.id]); };
const P = async (id) => one('select proposed,active,return_note,parent_ok_at from project where id=$1', [id]);

// 研究单元立项
await both('unit', U1, true); eq((await P(U1)).proposed, false, '同意即成立');
const uNew = (await as(RA, "select propose_unit(null,$1,'大模型能否识别虚构语料中的矛盾陈述',null,null,'虚构说明',null) id", [T1]))[0].id;
const dNew = await cur('unit', uNew); ok(dNew && await inTodo(dNew.id), '提交后直接进中心负责人的待办（0774）');
await no(/不再需要课题负责人同意/, OWN, 'select approve_unit($1)', [uNew]); await no(/由中心负责人决定/, SEC, 'select confirm_unit($1)', [uNew]);
await no(/由中心负责人决定/, OWN, "select return_unit($1,'虚构')", [uNew]);
await both('unit', uNew, false, '虚构：请补充数据来源');
eq([(await P(uNew)).return_note, (await P(uNew)).parent_ok_at, (await P(uNew)).proposed], ['虚构：请补充数据来源', null, true], '退回到申请人，送交时间清空');
await as(RA, "select propose_unit($1,$2,'大模型能否识别虚构语料中的矛盾陈述',null,null,'虚构说明，已补充',null)", [uNew, T1]);
await both('unit', uNew, true); eq((await P(uNew)).proposed, false, '改后再提，同意成立');
await no(/由中心负责人决定/, OWN, "select return_unit($1,'虚构：与课题方向不符')", [U2]); await both('unit', U2, false, '虚构：与课题方向不符');
// 课题立项与延续
await both('tier', T2, true); eq((await one('select decided_tier_id,rejected from tier_pick where project_id=$1 and year=2028', [T2])), { decided_tier_id: TIER, rejected: false }, '同意按申请的档次定档');
for (const t of [T3, T4]) await q('insert into tier_pick(year,project_id,tier_id,reason,picked_by) values(2028,$1,$2,$3,$4)', [t, TIER, '虚构延续理由', OWN]);
await both('tier', T3, false, '虚构：本年度不延续'); eq((await one('select decided_tier_id,rejected,decide_note from tier_pick where project_id=$1 and year=2028', [T3])), { decided_tier_id: null, rejected: true, decide_note: '虚构：本年度不延续' }, '退回');
await no(/由中心负责人决定/, SEC, 'select decide_tier(2028,$1,$2)', [T4, TIER2]); await no(/由中心负责人决定/, SEC, "select reject_tier(2028,$1,'虚构')", [T4]);
await as(D, 'select decide_tier(2028,$1,$2)', [T4, TIER2]); eq((await cur('tier', T4)).status, 'approved', '在评定页定其他档次的，待办随之了结');
await as(D, 'select decide_tier(2028,$1,null)', [T4]); eq((await cur('tier', T4)).status, 'open', '撤销评定后重新待决定');
await q('delete from tier_pick where project_id=$1 and year=2028', [T4]); eq((await cur('tier', T4)).status, 'withdrawn', '申请撤回，待办撤下');
// 预算调整、预算期预算
const fixed = async (l) => Number((await one('select fixed from project_budget_line where id=$1', [l])).fixed);
const FIN = await user('虚构财务', 'finance');   // 0715：先由财务核对
await as(FIN, "select check_fixed_change($1,true,'虚构经费卡')", [FC1]); await both('fixed_change', FC1, true); eq([await fixed(L2), (await one('select status from fixed_change where id=$1', [FC1])).status], [25000, 'done'], '同意即调整核定数');
const f2 = (await as(OWN, "select submit_fixed_change($1,12000,'虚构追加') id", [L1]))[0].id; await as(FIN, "select check_fixed_change($1,true,'虚构经费卡')", [f2]); await both('fixed_change', f2, false, '虚构：先用完'); eq([await fixed(L1), (await one('select status,note from fixed_change where id=$1', [f2]))], [10000, { status: 'rejected', note: '虚构：先用完' }], '退回不改数');
const f3 = (await as(OWN, "select submit_fixed_change($1,31000,'虚构追加') id", [L3]))[0].id; await as(OWN, 'select withdraw_fixed_change($1)', [f3]); eq((await cur('fixed_change', f3)).status, 'withdrawn', '申请人撤回');
await both('period_report', PR1, false, '虚构：复盘不具体'); eq((await one('select status from period_report where id=$1', [PR1])).status, 'pending', '退回后可改');
await as(OWN, "select submit_period_report(2027,1,$1,'虚构复盘二','虚构计划二')", [T1]); await both('period_report', PR1, true);
ok((await one('select note from budget_review where project_id=$1 and year=2027 and quarter=1', [T1])).note.includes('虚构复盘二'), '记为复盘结论');
await no(/中心负责人已同意/, OWN, "select submit_period_report(2027,1,$1,'虚构','虚构')", [T1]);
// 终止与结项
await both('project_end', U4, true); eq((await P(U4)).active, false, '研究单元停用');
await no(/由负责人申请/, RI, "select propose_project_end($1,'end','虚构')", [U3]);
await as(RS, "select propose_project_end($1,'end','虚构理由')", [U3]); await both('project_end', U3, false, '虚构：再给一期'); eq((await P(U3)).active, true, '退回不停用');
const U7 = await proj('XT5-01', '虚构下属单元', { parent: T5 }); await as(OWN, "select propose_project_end($1,'close','虚构理由')", [T5]); await both('project_end', T5, true); eq([(await P(T5)).active, (await P(U7)).active], [false, false], '课题结项，下属研究单元一并停用');
await as(null, 'select unit_stall_tick()'); eq((await cur('project_end', U3)).status, 'returned', '每天的检查不生成待决定事项（0783）');
await q("insert into center_decision(kind,ref_id,ref_code,title) values('project_end',$1,'end','虚构：终止研究单元')", [U3]); const dEnd = await cur('project_end', U3); ok(dEnd.status === 'open' && await inTodo(dEnd.id), '终止由中心负责人决定，进待办');
await q("select center_close('project_end',$1,null,'withdrawn','虚构：撤下','end')", [U3]);
// 名额内推荐
await both('admission', AD1, true); eq((await one('select status from candidate_join where id=$1', [AD1])).status, 'admitted', '同意即接收'); ok(await one("select 1 from person where name='虚构候选人甲'"), '建档');
const ad = async (name) => (await as(RS, "select submit_admission($1,'phd',null,null,'虚构推荐理由',null) id", [name]))[0].id;
const a2 = await ad('虚构候选人乙'); await both('admission', a2, false, '虚构：方向不符'); eq((await one('select status,decision_note from candidate_join where id=$1', [a2])), { status: 'declined', decision_note: '虚构：方向不符' }, '退回');
const a3 = await ad('虚构候选人丙'); eq((await as(D, 'select can_decide from api.admission where id=$1', [a3]))[0].can_decide, true, '加入页也能决定'); await as(RS, 'select withdraw_admission($1)', [a3]); eq((await cur('admission', a3)).status, 'withdrawn', '推荐人撤回');
// 学期考核
const rev = async (u, c) => { const id = await quiet(async () => { const i = (await one("insert into term_review(term,person_id,user_id,track,status) values('2027春',$1,$2,'group','open') returning id", [await pid(u), u])).id; await q('insert into term_reviewer(review_id,user_id) values($1,$2)', [i, RS]); return i; });
  await as(RS, 'select draft_term_review($1,$2,$3)', [id, c, '虚构意见']); return id; };
const r2 = await rev(RA, 'normal'); await both('term_review', r2, false, '虚构：意见太笼统'); eq((await one('select status,(select signed_at from term_reviewer where review_id=t.id) s from term_review t where id=$1', [r2])), { status: 'open', s: null }, '退回考核人重写');
await as(RS, "select draft_term_review($1,'normal','虚构意见二')", [r2]); await both('term_review', r2, true); eq((await one('select status from term_review where id=$1', [r2])).status, 'done', '同意即办结');
const LV = await user('虚构待退成员'), r3 = await rev(LV, 'leave'); await as(D, 'select log_center_talk($1,app_today())', [(await cur('term_review', r3)).id]);
await both('term_review', r3, true, '虚构说明'); eq((await one('select status from person where user_id=$1', [LV])).status, 'left', '同意退组即办理离开');
// 建议退组
const RM = await user('虚构被提议人'), RM2 = await user('虚构被提议人乙'), pRm = await pid(RM), pRm2 = await pid(RM2);
await no(/Researcher 及以上/, RI, "select propose_removal($1,'虚构')", [pRm]);
await as(RS, "select propose_removal($1,'虚构依据')", [pRm]); await as(D, 'select log_center_talk($1,app_today())', [(await cur('removal', pRm)).id]); await both('removal', pRm, true); eq((await one('select status from person where id=$1', [pRm])).status, 'left', '同意即离开');
await as(RS, "select propose_removal($1,'虚构依据')", [pRm2]); await both('removal', pRm2, false, '虚构：依据不足'); eq((await one('select status from person where id=$1', [pRm2])).status, 'active', '退回不变');
await as(RS, "select propose_removal($1,'虚构依据二')", [pRm2]); await no(/permission denied/, D, "select person_leave($1,'2027-03-15','虚构','record')", [pRm2]); await q("select person_leave($1,'2027-03-15','虚构','record')", [pRm2]); eq((await cur('removal', pRm2)).status, 'withdrawn', '本人已离开，事项撤下');
// 试做期申诉
const tri = (u) => quiet(async () => (await one("insert into trial(project_id,user_id,person_id,mentor_id,start_on,end_on,task_title,task_detail,task_due,status,conclusion,concluded_at,started_by) values($1,$2,$3,$4,'2027-02-01','2027-03-01','虚构任务','虚构','2027-02-20','done','end',now(),$4) returning id", [U6, u, await pid(u), OWN])).id);
const t1 = await tri(RA); await no(/试做已取消/, RA, "select appeal_trial($1,'虚构理由')", [t1]); eq((await as(RA, 'select can_appeal from api.trial where id=$1', [t1]))[0].can_appeal, false, '试做已取消，不再有申诉（0714）');
// 岗位、其他
await both('assist_removal', AS, true); ok((await one('select ended_at from assist_post where user_id=$1', [AS])).ended_at, '同意即移出助理岗名单'); eq((await one('select user_id from assist_revoke where motion_id=$1', [mAssist])).user_id, AS, '免去记录');
const post = async (code, yes, note) => { await q("select center_submit('post_removal',$1,null,'虚构：免去岗位','虚构',$2,$3)", [SEC, D, code]); await both('post_removal', SEC, yes, note); };
await post('2027春:secretary', true); await post('2027秋:secretary', false, '虚构：再看一学期');
const c = await one('select id from center_decision where id=$1', [mFree]); await decide(c.id, false, '虚构：不采纳'); eq((await one('select status from center_decision where id=$1', [mFree])).status, 'returned', '其他提案也能办结');

// ---------- 四、不再产生议题、场次 ----------
eq((await cnt()).m, c0.m, '走完每一类，议题数不变');
const gone = /联席会议已取消/;
await no(gone, RS, "select submit_motion('虚构','other','虚构')"); await no(gone, RS, 'select cast_vote($1,$2)', [mOldPass, 'yes']); await no(gone, RS, 'select second_motion($1)', [mFree]); await no(gone, D, "select veto_motion($1,'虚构')", [mOldPass]);
for (const sql of ["insert into motion(category,title,body,proposer_id,threshold,ballot) select 'other','虚构','虚构',id,'majority','open' from app_user limit 1", "insert into meeting_session(kind,held_on,minutes,source) values('council','2027-04-01',60,'zhengze')", "insert into attend_event(kind,held_on) values('council','2027-04-01')", "update meeting_series set active=true where kind='council'"]) { let e; try { await q(sql); } catch (x) { e = x; } assert.match(e?.message ?? '', gone, sql); n++; }
for (const u of [D, SEC]) await no(/取消|由/, u, "select open_meeting('council',null,null)");
ok(!(await one('select cron_sql_steps() s')).s.some((s) => /council/.test(s)), '定时里没有联席');
for (const s of (await one('select cron_hourly_sql() s')).s) if (!/^(githubHealth)$/.test(s)) await db.exec(`select ${s}()`);
eq((await cnt()).m, c0.m, '跑一遍定时，不生成议题'); eq((await one("select count(*)::int c from meeting_session where kind='council' and status='scheduled'")).c, 0, '不再排场次');
eq((await one("select count(*)::int c from calendar_match('虚构联席会议')")).c, 0, '日历上的联席日程不再读进来');

// ---------- 五、历史只读 ----------
const h = await as(RI, 'select title,status,can_vote,can_second,can_withdraw,can_veto,can_execute,can_decide,can_decide_assist,can_assign_executor from api.council_motion where id=$1', [mOldPass]);
eq(h.length, 1, '历史议题仍读得到'); ok(Object.entries(h[0]).filter(([k]) => k.startsWith('can_')).every(([, v]) => !v), '没有可办的动作');
eq((await as(D, 'select body,can_edit from api.meeting_minutes where id=$1', [EV0]))[0], { body: '虚构纪要', can_edit: false }, '纪要可读、不可改');
eq((await as(RS, "select count(*)::int c from api.center_decision where proposer_id<>app_uid()"))[0].c, 0, '别人提交的事项只有中心负责人看得到'); ok((await as(RS, 'select 1 from api.center_decision')).length > 0, '自己提交的看得到');
// 停用的函数没有留下引用：所有 plpgsql 函数不再调用已删的
const defs = await q("select proname, pg_get_functiondef(oid) d from pg_proc where pronamespace='public'::regnamespace and prokind='f'");
const dead = /\b(motion_auto|motion_auto_withdraw|motion_apply|motion_close|unit_vote_open|council_tick|council_attach|stall_motions_sync|council_progress_remind|council_held_on|tier_motion_settle|council_subjects_for|council_notify_directors)\s*\(/;
eq(defs.filter((f) => dead.test(f.d)).map((f) => f.proname), [], '没有函数还在调已删的');
console.log(`council-removed: ${n} 项通过`);
process.exit(0);
