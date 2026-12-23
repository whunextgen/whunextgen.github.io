// 联动计划第 0 阶段（0330–0334）：离开只走一条路、离开时一次撤干净、登录可撤销、授权码只能用一次、
// 名下对象列进交接单、定时任务的私信不丢、采纳币只发一次。只用虚构人员和数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
// 定时任务：没有办事人，以数据库属主身份调用库内函数
const sys = async (sql, p = []) => { await q("select set_config('app.uid','',false)"); return q(sql, p); };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
let k = 0;
const user = async (name, role = 'member') => (await one("insert into app_user(name,role,active,feishu_open_id) values($1,$2,true,$3) returning id", [name, role, `ou_test_${++k}`])).id;
const person = async (u, name) => (await one("insert into person(name,user_id,status,joined_on) values($1,$2,'active','2026-01-01') returning id", [name, u])).id;
const left = async (pid) => (await q("select * from object_event where obj_kind='person' and obj_id=$1 and event='left'", [pid]));

const D = await user('虚构主任', 'director'), H = await user('虚构人事'), F = await user('虚构财务', 'finance');
await q("insert into rbac_grant(user_id,role_id,from_date,granted_by) select $1, id, '2026-01-01', $2 from rbac_role where code='hr'", [H, D]);
const A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙'), E = await user('虚构丁');
const pA = await person(A, '虚构甲'), pB = await person(B, '虚构乙'), pC = await person(C, '虚构丙'), pE = await person(E, '虚构丁');
await person(D, '虚构主任'); await person(H, '虚构人事'); await person(F, '虚构财务');

// ---------- 一、名下对象：研究单元、任务、反馈分工、组织者、试做 ----------
const topic = (await one("insert into project(code,name,kind,owner_id,layer) values('T-X1','虚构课题','project',$1,'big') returning id", [D])).id;
const unit = (await one("insert into project(code,name,kind,owner_id,layer,parent_id,recruiting) values('U-X1','虚构单元','project',$1,'paper',$2,false) returning id", [A, topic])).id;
await q("insert into task(title,assignee,created_by) values('虚构任务',$1,$2)", [A, D]);
await q("insert into feedback_route(page,label,owner_id) values('x-page','虚构页面',$1) on conflict (page) do update set owner_id=excluded.owner_id", [A]);
const owned = await call(H, 'select obj_kind from api.owned_by where person_id=$1 order by obj_kind', [pA]);
ok(['feedback_route', 'task', 'unit'].every((x) => owned.some((r) => r.obj_kind === x)), '名下对象列出单元、任务、反馈分工');
eq((await call(B, 'select count(*)::int c from api.owned_by where person_id=$1', [pA]))[0].c, 0, '别人看不到他人的名下对象');

// 访问：令牌、授权、委托的飞书授权、集群账号、个人 API key
await q("insert into api_token(user_id,name,hash,tail,can_write,expires_at,user_version) values($1,'虚构令牌','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','tail',false,now()+interval '30 days',1)", [A]);
const role = (await one("select id from rbac_role where code='resource_admin'")).id;
await q("insert into rbac_grant(user_id,role_id,from_date,granted_by) values($1,$2,'2026-01-01',$3)", [A, role, D]);
await q("insert into feishu_user_grant(purpose,user_id,feishu_name,scopes,refresh_cipher,access_cipher,status,version) values('director',$1,'虚构','x','v1.a','v1.b','active',1)", [A]);
await q("insert into cluster_account(user_id,username,status) values($1,'xuni_a','ok')", [A]);
const res = (await one("insert into resource(kind,name,total,unit) values('api','虚构接口',100,'元') returning id")).id;
await q("insert into resource_allocation(resource_id,user_id,quota,from_date) values($1,$2,10,'2026-01-01')", [res, A]);
eq((await q("select count(*)::int c from api_token_login('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')"))[0].c, 1, '离开前令牌能用');
eq((await one('select session_ok($1, 1) ok', [A])).ok, true, '离开前会话有效');

// ---------- 二、人员档案改为已离开：经 person_leave，写一条 person.left ----------
// 改为已离开须经老师审批（0591）：人事提交，老师批准后才离开
const TCH = (await one("insert into app_user(name,role,active,feishu_open_id) values('虚构审批老师','member',true,'ou_testteacher0591') returning id")).id;
await q("insert into person(name,user_id,status,joined_on,kind) values('虚构审批老师',$1,'active','2026-01-01','teacher')", [TCH]);
const leaveByRecord = async (by, pid, name, date) => {
  await call(by, "select save_person_record($1,null,$2,null,'left','2026-01-01',$3,null,null,null,null,null,$4)", [pid, name, date, TCH]);
  const ap = await one("select a.id, a.revision from hr_approval a join hr_exit x on x.id=a.object_id where a.object_kind='exit' and a.state='pending' and x.person_id=$1", [pid]);
  await call(TCH, `select hr_action('approval',$1,'decide','{"decision":"approved"}'::jsonb,$2)`, [ap.id, ap.revision]);
};
await leaveByRecord(H, pA, '虚构甲', '2026-12-01');
const evA = await left(pA);
eq(evA.length, 1, '一条 person.left');
eq([evA[0].data.via, evA[0].data.date], ['record', '2026-12-01'], '事件记途径和日期');
const ua = await one('select active, session_version from app_user where id=$1', [A]);
eq([ua.active, ua.session_version], [false, 2], '账号停用，登录版本号加一');
eq((await one('select session_ok($1, 1) ok', [A])).ok, false, '旧会话失效');
eq((await q("select count(*)::int c from api_token_login('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')"))[0].c, 0, '令牌失效');
ok((await one('select revoked_at from api_token where user_id=$1', [A])).revoked_at, '令牌已撤销');
ok((await one('select revoked_at from rbac_grant where user_id=$1', [A])).revoked_at, '角色授权已撤销');
eq((await one("select status, refresh_cipher from feishu_user_grant where purpose='director'")), { status: 'revoked', refresh_cipher: null }, '委托的飞书授权作废');
eq((await q("select kind from leave_action where person_id=$1 order by kind", [pA])).map((r) => r.kind), ['aldine', 'api_key', 'cluster_account'], '待收回：Aldine、API key、集群账号');
ok((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind like 'leave_%'", [F])).c >= 2, '收尾事项进有权办的人的待办');
eq((await call(null, 'select count(*)::int c from leave_aldine_todo()'))[0].c, 1, 'Aldine 待撤留给接口层取');
const la = (await one("select id from leave_action where kind='cluster_account'")).id;
await raises(/无权|权限/, () => call(B, 'select leave_action_done($1, true, null)', [la]));
await call(F, "select leave_action_done($1, true, '已在集群停用')", [la]);
eq((await one("select status from leave_action where kind='cluster_account'")).status, 'done', '收尾办结');

// 交接单：自动建离开登记，按名下对象预填，责任人空着，人事指定
const ex = await one("select * from hr_exit where person_id=$1", [pA]);
eq([ex.kind, ex.via, ex.state], ['other', 'record', 'approved'], '自动建离开登记');
const hv = await q('select id, obj_kind, assignee_id from hr_handover where exit_id=$1 order by obj_kind', [ex.id]);
ok(['feedback_route', 'task', 'unit'].every((x) => hv.some((h) => h.obj_kind === x && h.assignee_id === null)), '交接单预填，等人事指定接手人');
await call(H, "select hr_action('handover',$1,'assign',$2::jsonb,0)", [hv[0].id, JSON.stringify({ assignee_id: B })]);
eq((await one('select assignee_id from hr_handover where id=$1', [hv[0].id])).assignee_id, B, '指定接手人');
eq((await one('select user_id from person_receiver where person_id=$1', [pA])).user_id, B, '第一位接手人默认为消息接手人');
ok((await one("select count(*)::int c from hr_work_item where handover_id=$1 and assignee_id=$2 and state='open'", [hv[0].id, B])).c === 1, '接手人有一条交接事项');
ok((await one("select count(*)::int c from feishu_outbox where user_id=$1 and payload->>'text' like '交接：%'", [B])).c === 1, '告诉接手人');
ok((await one("select count(*)::int c from feishu_outbox where user_id=$1 and payload->>'text' like '研究单元负责人离开%'", [D])).c === 1, '告诉上级课题负责人');

// 已离开的再办一次：不重复
eq((await call(H, "select person_leave($1, null, null, 'record') r", [pA]))[0].r, false, '已离开的不再办');
eq((await left(pA)).length, 1, '不重复写事件');

// ---------- 三、重新在岗：账号启用，但授权和令牌不恢复 ----------
await call(H, "select save_person_record($1,null,'虚构甲',null,'active','2026-01-01',null,null,null,null,null,null)", [pA]);
eq((await one('select active from app_user where id=$1', [A])).active, true, '账号重新启用');
ok((await one('select revoked_at from rbac_grant where user_id=$1', [A])).revoked_at, '授权不恢复');
eq((await q("select count(*)::int c from api_token_login('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')"))[0].c, 0, '令牌不恢复');
eq((await q("select count(*)::int c from object_event where obj_kind='person' and obj_id=$1 and event='returned'", [pA]))[0].c, 1, '写 person.returned');
eq((await one('select session_ok($1, 2) ok', [A])).ok, true, '新版本号的会话有效');

// ---------- 四、学期考核退组、中心负责人决定退组、直接改状态 ----------
const tr = (await one("insert into term_review(term,person_id,user_id,track,conclusion,status) values('2026秋',$1,$2,'group','leave','leave_pending') returning id", [pB, B])).id;
const mt = (await one("select center_submit('term_review', $1, null, '虚构考核', '虚构正文', $2) id", [tr, D])).id;
await q('update center_decision set created_at = app_today() where id = $1', [mt]);
await call(D, 'select log_center_talk($1, app_today())', [mt]);   // 0715：退组前谈一次 1v1
await call(D, 'select decide_term_leave($1, true, null)', [tr]);
eq((await left(pB)).map((e) => e.data.via), ['term_review'], '学期考核退组经 person_leave');
eq((await one('select active from app_user where id=$1', [B])).active, false, '退组后账号停用');
const mo = (await one("select center_submit('removal', $1, null, '虚构退组', '虚构正文', $2) id", [pC, D])).id;
await q('update center_decision set created_at = app_today() where id = $1', [mo]);
await call(D, 'select log_center_talk($1, app_today())', [mo]);
await call(D, 'select decide_center($1, true, null)', [mo]);
eq((await left(pC)).map((e) => e.data.via), ['director_removal'], '中心负责人决定退组经 person_leave');
await q("update person set status='left' where id=$1", [pE]);
eq((await left(pE)).map((e) => e.data.via), ['direct'], '直接改状态也写事件');
eq((await one('select active from app_user where id=$1', [E])).active, false, '直接改状态也停账号');

// ---------- 五、改角色、停用：版本号加一，令牌失效 ----------
await q("insert into api_token(user_id,name,hash,tail,can_write,expires_at,user_version) values($1,'虚构令牌','ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff','tail',false,now()+interval '30 days',1)", [F]);
await call(D, "select set_user_role($1,'member',true)", [F]);
eq((await one('select session_version v from app_user where id=$1', [F])).v, 2, '改角色版本号加一');
eq((await q("select count(*)::int c from api_token_login('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff')"))[0].c, 0, '改角色前签发的令牌失效');
await call(D, "select set_user_role($1,'finance',true)", [F]);

// ---------- 六、私信：定时任务照发；停用账号转接手人，没有接手人的记未送达 ----------
await sys("select notify_user($1, '虚构定时提醒一')", [D]);
const m1 = await one("select payload from feishu_outbox where user_id=$1 and payload->>'text'='虚构定时提醒一'", [D]);
eq(m1?.payload.by, '正则', '定时任务以正则身份发');
await sys("select notify_user($1, '虚构定时提醒二')", [A]);
await q("update app_user set active=false where id=$1", [A]);
// 定时任务借经办人身份（app.uid 设为经办人）发给经办人本人的：以正则身份照发
await q("select set_config('app.sys','on',false), set_config('app.uid',$1,false)", [D]);
await q("select notify_user($1, '虚构借身份提醒')", [D]);
await q("select set_config('app.sys','',false), set_config('app.uid','',false)");
eq((await one("select payload->>'by' b from feishu_outbox where user_id=$1 and payload->>'text'='虚构借身份提醒'", [D]))?.b, '正则', '借经办人身份的定时任务私信照发');
await raises(/在岗/, () => call(H, 'select set_handover_receiver($1,$2)', [pA, A]));
await call(H, 'select set_handover_receiver($1,$2)', [pA, F]);
await sys("select notify_user($1, '虚构定时提醒三')", [A]);
ok((await one("select count(*)::int c from feishu_outbox where user_id=$1 and payload->>'text' like '（原发给 虚构甲%虚构定时提醒三'", [F])).c === 1, '停用账号的私信转给接手人');
await sys("select notify_sys($1, '虚构定时提醒四')", [C]);
eq((await one("select reason from notice_undelivered where user_id=$1", [C])).reason, '账号已停用，没有指定消息接手人', '没有接手人的记未送达');
ok((await call(F, 'select count(*)::int c from api.notice_undelivered where user_id=$1', [C]))[0].c >= 1, '查看通知记录的人看得到未送达');
eq((await call(B, 'select count(*)::int c from api.notice_undelivered'))[0].c, 0, '别人看不到');

// ---------- 七、授权码只能用一次；邮箱验证按企业邮箱 ----------
const h = 'a'.repeat(64);
eq((await call(null, "select oidc_code_use($1, now() + interval '1 minute') ok", [h]))[0].ok, true, '第一次用授权码');
eq((await call(null, "select oidc_code_use($1, now() + interval '1 minute') ok", [h]))[0].ok, false, '第二次拒绝');
await raises(/不能执行/, () => call(D, "select oidc_code_use($1, now())", ['b'.repeat(64)]));
await q("update app_user set email='xuni@example.test' where id=$1", [D]);
eq((await call(D, 'select email_verified from oidc_profile()'))[0].email_verified, false, '预先登记的邮箱不算已验证');
await call(null, "select email_verified_save($1, 'XUNI@example.test')", [D]);
eq((await call(D, 'select email_verified from oidc_profile()'))[0].email_verified, true, '与飞书企业邮箱一致算已验证');

// ---------- 八、采纳币：只发一次，重开和发送失败收回 ----------
await q("update coin_task_setting set since = '2026-01-01'");
await q("insert into feedback_route(page,label,owner_id) values('y-page','虚构页面二',$1) on conflict (page) do update set owner_id=excluded.owner_id", [F]);
const fb = (await one("insert into feedback(user_id,body,page,issue_number) values($1,'虚构反馈','#/y-page',901) returning id", [D])).id;
await q("update feedback set owner_id=$1, owner_via='rotation', owner_at=now() where id=$2", [F, fb]);   // 0651：负责人按轮转定下
const bal = async () => Number((await one('select coin_balance($1) b', [D])).b);
const b0 = await bal();
await call(F, "select submit_feedback_reply($1,'已修好',true,'fixed')", [fb]);
eq(await bal(), b0, '回复并关闭时还不发采纳币（z 线：关闭发出后才发）');
eq((await one('select status, adopt_state from feedback where id=$1', [fb])), { status: 'closing', adopt_state: 'none' }, '记为正在关闭、未发');
await sys(`select assist_issue_event('{"number":901,"action":"closed","state":"closed","state_reason":"completed","title":"x"}'::jsonb)`);
const b1 = await bal();
ok(b1 > b0, 'GitHub 上关闭后发采纳币');
eq((await one('select status from feedback where id=$1', [fb])).status, 'closed', '记为已关闭');
await sys(`select assist_issue_event('{"number":901,"action":"reopened","state":"open","title":"x"}'::jsonb)`);
eq(await bal(), b0, '议题重开收回');
eq((await one('select status, adopt_state from feedback where id=$1', [fb])), { status: 'open', adopt_state: 'revoked' }, '回到开着、已收回');
await q("insert into gh_pr(number,title,state,merged_at,issues) values(9901,'虚构修复','closed',now(),'{901}')");   // 0541：重开后再关，有合并的 PR 才算已修复
await sys(`select assist_issue_event('{"number":901,"action":"closed","state":"closed","state_reason":"completed","title":"x"}'::jsonb)`);
eq(await bal(), b1, '再次以完成关闭重新发一次');
await sys(`select assist_issue_event('{"number":901,"action":"closed","state":"closed","state_reason":"completed","title":"x"}'::jsonb)`);
eq(await bal(), b1, '重复的关闭事件不再发');
// 发送失败
const fb2 = (await one("insert into feedback(user_id,body,page,issue_number) values($1,'虚构反馈二','#/y-page',902) returning id", [D])).id;
await q("update feedback set owner_id=$1, owner_via='rotation', owner_at=now() where id=$2", [F, fb2]);   // 0651：负责人按轮转定下
await call(F, "select submit_feedback_reply($1,'已采纳',true,'adopted')", [fb2]);
eq(await bal(), b1, '第二条反馈提交时不发');
const rp = (await one('select id from feedback_reply where feedback_id=$1', [fb2])).id;
for (let i = 0; i < 8; i++) await call(null, "select feedback_reply_save($1, null, '虚构错误')", [rp]);
eq(await bal(), b1, '关闭没发出去，不发采纳币');
eq((await one('select status, adopt_state from feedback where id=$1', [fb2])), { status: 'open', adopt_state: 'none' }, '回到开着');
ok((await one("select count(*)::int c from object_event where obj_kind='feedback' and obj_id=$1 and event='adopt_paid'", [fb2])).c === 0, '没有发币事件');

// ---------- 九、劳务发放表跳过离开以后月份的排布 ----------
const tpl = (await one("insert into card_template (code, name, locked) values ('XT','虚构模板',false) returning id")).id;
const card = (await one("insert into fund_card (card_no, name, template_id, start_date, cutoff_date, settle_date, end_rule, owner_id) values ('9-XUNI','虚构卡',$1,'2026-01-01','2027-12-31','2028-06-30','carry',$2) returning id", [tpl, D])).id;
const pt = (await one("insert into pay_type (name, subject_code) values ('虚构劳务','labor') returning id")).id;
for (const [pid, mo] of [[pC, '2026-11-01'], [pC, '2027-01-01'], [pA, '2027-01-01']])
  await q('insert into staff_assignment (person_id, pay_type_id, month, card_id, amount) values ($1,$2,$3,$4,100)', [pid, pt, mo, card]);
await call(F, "select build_payroll('2027-01-01')");
eq((await q("select person_id from staff_assignment where month='2027-01-01' and sheet_id is not null")).map((r) => r.person_id), [pA], '离开以后月份的排布不进发放表');
await call(F, "select build_payroll('2026-11-01')");
eq((await one("select count(*)::int c from staff_assignment where month='2026-11-01' and person_id=$1 and sheet_id is not null", [pC])).c, 1, '离开当月照发');
ok((await call(H, "select count(*)::int c from api.owned_by where person_id=$1 and obj_kind='staff_assignment'", [pC]))[0].c === 1, '没进发放表的排布列在名下');

// ---------- 十、去掉真实人名的两个函数 ----------
for (const fn of ['buy_api_quota', 'feedback_issue_save']) ok(!/谢倩倩|济民/.test((await one('select prosrc from pg_proc where proname=$1', [fn])).prosrc), `${fn} 不含人名`);

console.log(`leave-t0: ${n} assertions passed`);
