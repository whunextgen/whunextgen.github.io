// n 线（第二轮联动）：卡片上直接办确认、审批、表决、签署；双周表飞书任务回读；「已替换」到期清理；视频会议主持人停用后退回排期的人。
// 只用虚构人员、虚构编号，不连飞书
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, TODAY = '2026-12-10';
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false)", [uid || '', TODAY]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
// 模拟办事函数里的一段（同一事务）：以某人身份、不切到接口角色
const inFn = async (uid, sql) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false)", [uid || '', TODAY]); return q(sql); };
const raises = async (re, uid, sql, p = []) => { let msg = ''; try { await call(uid, sql, p); } catch (e) { msg = e.message; } assert.match(msg, re); n++; };
let seq = 0;
const user = async (name, role = 'member', rank = 'intern', feishu = true) => {
  const k = String(++seq).padStart(2, '0');
  const id = (await one('insert into app_user(name,role,feishu_open_id,feishu_union_id) values($1,$2,$3,$4) returning id',
    [name, role, feishu ? `ou_testmember000${k}` : null, feishu ? `on_testmember000${k}` : null])).id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
let seen = 0;
const fresh = async () => { const r = await q('select id, target, user_id, payload, obj_kind, obj_id from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };
const D = await user('虚构主任', 'director'), LEAD = await user('虚构负责人', 'member', 'researcher'), MEM = await user('虚构成员');
const V1 = await user('虚构研究员甲', 'member', 'researcher'), V2 = await user('虚构研究员乙', 'member', 'pi'), V3 = await user('虚构研究员丙', 'member', 'researcher');

// ---------- 一、支出申请待确认：私信卡片带「确认」，研究单元负责人在卡片上办 ----------
const T = (await one("insert into card_template(code,name) values('DEMO-T','虚构模板') returning id")).id;
const S = (await one("insert into template_subject(template_id,code,name) values($1,'equip','虚构设备费') returning id", [T])).id;
const ET = (await one("insert into expense_type(name) values('虚构服务器') returning id")).id;
const TP = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T1','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const P = (await one("insert into project(code,name,owner_id,layer,active,proposed,parent_id) values('DEMO-U1','虚构单元',$1,'paper',true,false,$2) returning id", [LEAD, TP])).id;
const CARD = (await one("insert into fund_card(card_no,name,template_id,start_date,cutoff_date,end_rule) values('DEMO-0001','虚构经费卡',$1,'2026-01-01','2027-11-30','recall') returning id", [T])).id;
const req = async (title, amount, step) => (await one(`insert into expense_request(card_id,subject_id,expense_type_id,title,amount,eta_date,status,requested_by,project_id,step)
  values($8,$1,$2,$3,$4,'2027-06-30','pending',$5,$6,$7) returning id`, [S, ET, title, amount, MEM, P, step, CARD])).id;
const R1 = await req('虚构节点', 1200, 'confirm');
// 与提交时同一事务：记提交事件，再通知能确认的人（提交函数末尾就是这样）
const submitNotice = (id, text) => inFn(MEM, `do $$ begin perform set_config('app.via_line', '1', true); perform log_event('${id}', 'submit'); perform notify_user('${LEAD}', '${text}' || req_msg((select r from expense_request r where id = '${id}'))); end $$`);
await fresh();
await submitNotice(R1, '待确认：');
let rows = await fresh();
assert.equal(rows.length, 1); n++;
assert.deepEqual(rows[0].payload.act, { kind: 'req_confirm', id: R1 }); n++;
assert.deepEqual([rows[0].obj_kind, rows[0].obj_id], ['expense', R1]); n++;
const M1 = rows[0].id;
// 别人拿这条通知办不了；提交人本人也不能确认
await raises(/找不到这条通知/, MEM, 'select card_act_do($1, $2)', [M1, 'yes']);
await raises(/只能同意/, LEAD, 'select card_act_do($1, $2)', [M1, 'no']);
await raises(/请先登录/, null, 'select card_act_do($1, $2)', [M1, 'yes']);   // 没有登录身份的不办
assert.equal((await call(LEAD, 'select card_act_do($1, $2) v', [M1, 'yes']))[0].v, '你已确认'); n++;
assert.equal((await one('select step, confirmed_by from expense_request where id = $1', [R1])).confirmed_by, LEAD); n++;
assert.ok((await one('select closed_at from feishu_outbox where id = $1', [M1])).closed_at); n++;
await raises(/不在待研究单元负责人确认状态/, LEAD, 'select card_act_do($1, $2)', [M1, 'yes']);
// 事务外（不是刚提交的）、文字对不上的、旧的同名申请都不放按钮
await fresh();
await inFn(MEM, `select notify_user('${LEAD}', '待确认：「虚构节点」1,200.00 元（虚构单元）')`);
assert.equal((await fresh())[0].payload.act, undefined); n++;
// 关掉这一类后不再放按钮，已发出的也办不了
const R2 = await req('虚构存储', 300, 'confirm');
await call(D, `select set_card_act_kinds($1)`, ['{unit_consent,req_approve,motion_vote,term_sign}']);
await submitNotice(R2, '待确认：');
rows = await fresh();
assert.equal(rows[0].payload.act, undefined); n++;
await raises(/由中心负责人设置/, LEAD, 'select set_card_act_kinds($1)', ['{}']);
await raises(/没有这一类/, D, 'select set_card_act_kinds($1)', ['{bogus}']);
await call(D, `select set_card_act_kinds($1)`, ['{unit_consent,req_confirm,req_approve,motion_vote,term_sign}']);
assert.equal((await call(D, 'select kinds, can_set from api.card_act_setting'))[0].kinds.length, 5); n++;

// ---------- 二、支出申请待审批：中心负责人的卡片带「批准」；办不了的照常报原因 ----------
const R3 = await req('虚构超预算', 900, 'director');
await fresh();
await inFn(MEM, `do $$ begin perform set_config('app.via_line', '1', true); perform log_event('${R3}', 'submit'); perform notify_role('director', '超出预算，待审批：' || req_msg((select r from expense_request r where id = '${R3}'))); end $$`);
rows = await fresh();
assert.deepEqual(rows.map((r) => [r.user_id, r.payload.act?.kind]), [[D, 'req_approve']]); n++;
// 拆成几笔的不放按钮
const R4 = await req('虚构拆分', 500, 'director');
await inFn(MEM, `do $$ begin perform set_config('app.via_line', '1', true); perform log_event('${R4}', 'submit'); perform notify_role('director', '待审批：' || req_msg((select r from expense_request r where id = '${R4}')) || '。按经费卡拆成 2 笔'); end $$`);
assert.equal((await fresh())[0].payload.act, undefined); n++;

// ---------- 三、会外表决：每位可投的人的卡片带同意、反对、弃权 ----------
const Mo = (await one(`insert into motion(category,title,body,proposer_id,seconder_id,threshold,ballot,urgent,status)
  values('other','虚构紧急议题','虚构正文',$1,$2,'majority','open',true,'seconded') returning id`, [V1, V2])).id;
await fresh();
const A = await user('虚构助理员', 'member', 'assistant');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='assistant'", [A]);
await call(A, 'select open_online_vote($1, 48)', [Mo]);
rows = (await fresh()).filter((r) => /会外表决/.test(r.payload.text ?? ''));
assert.ok(rows.length >= 3); n++;
assert.ok(rows.every((r) => r.payload.act?.kind === 'motion_vote' && r.payload.act.id === Mo && r.obj_kind === 'motion')); n++;
const mine = rows.find((r) => r.user_id === V3);
await raises(/选项只有同意、反对、弃权/, V3, 'select card_act_do($1, $2)', [mine.id, 'maybe']);
assert.equal((await call(V3, 'select card_act_do($1, $2) v', [mine.id, 'no']))[0].v, '你已投票：反对'); n++;
assert.equal((await one('select choice from motion_vote where motion_id = $1 and user_id = $2', [Mo, V3])).choice, 'no'); n++;

// ---------- 四、学期考核待签署 ----------
const TR = (await one(`insert into term_review(term,person_id,user_id,track) select '2026 秋', id, user_id, 'collab' from person where user_id = $1 returning id`, [MEM])).id;
await q('insert into term_reviewer(review_id,user_id) values($1,$2),($1,$3)', [TR, V1, V2]);
await fresh();
await call(V1, "select draft_term_review($1, 'normal', '虚构意见')", [TR]);
rows = (await fresh()).filter((r) => /待签署/.test(r.payload.text ?? ''));
assert.deepEqual(rows.map((r) => [r.user_id, r.payload.act?.kind, r.obj_kind]), [[V2, 'term_sign', 'term_review']]); n++;
assert.equal((await call(V2, 'select card_act_do($1, $2) v', [rows[0].id, 'yes']))[0].v, '你已签署'); n++;
assert.ok((await one('select signed_at from term_reviewer where review_id = $1 and user_id = $2', [TR, V2])).signed_at); n++;
// 群消息、带版式的卡片不放
await q(`insert into feishu_outbox(target,payload) values('group', '{"text":"待确认：虚构"}')`);
assert.equal((await fresh())[0].payload.act, undefined); n++;

// ---------- 五、双周表飞书任务回读 ----------
const PS = (await one("select token_period('2026-12-10'::date)::text d")).d;
TODAY = PS;
await q("insert into biweekly_task(project_id,period_start,user_id,state,task_guid) values($1,$2,$3,'open','demo-task-guid-0001')", [P, PS, LEAD]);
await raises(/当前角色/, LEAD, 'select * from biweekly_task_check_list()');
let list = await call(null, 'select project_id, task_guid from biweekly_task_check_list()');
assert.deepEqual(list.map((r) => r.task_guid), ['demo-task-guid-0001']); n++;
await call(null, 'select biweekly_task_checked($1, $2, false)', [P, PS]);
assert.equal((await call(null, 'select * from biweekly_task_check_list()')).length, 0); n++;   // 刚查过，隔够了再查
await q("update biweekly_task set checked_at = now() - interval '1 hour' where project_id = $1", [P]);
await fresh();
await call(null, 'select biweekly_task_checked($1, $2, true)', [P, PS]);
rows = await fresh();
assert.equal(rows.length, 1); n++;
assert.equal(rows[0].user_id, LEAD); n++;
assert.match(rows[0].payload.text, /^双周表还没登记：研究单元「虚构单元」/); n++;
assert.equal(rows[0].payload.url, `#/unit/${P}/biweekly`); n++;
assert.equal((await one("select count(*)::int c from object_event where obj_kind = 'unit' and obj_id = $1 and event = 'biweekly_task_ticked'", [P])).c, 1); n++;
// 每期只提示一次
await call(null, 'select biweekly_task_checked($1, $2, true)', [P, PS]);
assert.equal((await fresh()).length, 0); n++;
assert.equal((await call(null, 'select * from biweekly_task_check_list()')).length, 0); n++;
TODAY = '2026-12-10';

// ---------- 六、「已替换」到期清理 ----------
await raises(/当前角色/, D, 'select drive_retired_note($1)', ['{demo-file-token-01}']);
assert.equal((await call(null, 'select drive_retired_note($1) v', ['{demo-file-token-01,demo-file-token-02,demo-file-token-03,"bad token"}']))[0].v, 3); n++;
assert.equal((await call(null, 'select drive_retired_note($1) v', ['{demo-file-token-01}']))[0].v, 0); n++;   // 记过的不改首次看到的时间
assert.equal((await call(null, 'select * from drive_retired_take()')).length, 0); n++;   // 还没到期
await q("update drive_retired set seen_at = now() - interval '91 days'");
// 还被报告材料用着的不删（外键不在这里验，按复制模式直接插一行）
await q("set session_replication_role = replica");
await q("insert into pitch_material(pitch_id,file_token,name,kind,size,uploaded_by) values(gen_random_uuid(),'demo-file-token-03','虚构.pdf','pdf',10,$1)", [MEM]);
await q("set session_replication_role = origin");
let take = (await call(null, 'select file_token from drive_retired_take()')).map((r) => r.file_token).sort();
assert.deepEqual(take, ['demo-file-token-01', 'demo-file-token-02']); n++;
await call(null, "select drive_retired_done('demo-file-token-01', true, null)");
for (let i = 0; i < 5; i++) await call(null, "select drive_retired_done('demo-file-token-02', false, '飞书返回 1061004：forbidden')");
assert.equal((await call(null, 'select * from drive_retired_take()')).length, 0); n++;   // 删掉的、试满 5 次的不再取
assert.equal((await one("select last_error from drive_retired where file_token = 'demo-file-token-02'")).last_error, '飞书返回 1061004：forbidden'); n++;

// ---------- 七、视频会议主持人停用：退回排期的人建会，告知排期的人和中心负责人 ----------
const HOST = await user('虚构主持人');
const SCH = await user('虚构排期人');
await call(D, 'select set_calendar_vc_owner($1)', [HOST]);
const s1 = (await one("insert into meeting_session(kind,held_on,starts_at,minutes,scheduled_by) values('lecture','2026-12-13','2026-12-13T10:00:00+08',60,$1) returning id", [SCH])).id;
const s2 = (await one("insert into meeting_session(kind,held_on,starts_at,minutes,scheduled_by) values('lecture','2026-12-20','2026-12-20T10:00:00+08',60,$1) returning id", [SCH])).id;
await q("insert into calendar_job(session_id,act) values($1,'upsert'),($2,'upsert')", [s1, s2]);
// 主持人在岗：用主持人
let push = await call(null, 'select session_id, owner_union_id from calendar_push_todo()');
assert.deepEqual(push.map((r) => r.owner_union_id), ['on_testmember00008', 'on_testmember00008']); n++;
await q("update app_user set active = false where id = $1", [HOST]);
await q("update calendar_job set status = 'queued'");
await fresh();
push = await call(null, 'select session_id, owner_union_id from calendar_push_todo()');
assert.deepEqual(push.map((r) => r.owner_union_id), ['on_testmember00009', 'on_testmember00009']); n++;
assert.equal((await one("select count(*)::int c from object_event where event = 'vc_owner_fallback'")).c, 2); n++;
rows = await fresh();
assert.equal(rows.filter((r) => r.user_id === SCH && /视频会议主持人改由你担任/.test(r.payload.text)).length, 2); n++;
assert.equal(rows.filter((r) => r.user_id === D && /^待重新指定视频会议主持人/.test(r.payload.text)).length, 1); n++;   // 中心负责人一天只提醒一次
// 同一场再推不再发事件
await q("update calendar_job set status = 'queued'");
await call(null, 'select * from calendar_push_todo()');
assert.equal((await one("select count(*)::int c from object_event where event = 'vc_owner_fallback'")).c, 2); n++;
// 改为不指定：照常用排期的人，不再发事件
await call(D, 'select set_calendar_vc_owner(null)');
await q("update calendar_job set status = 'queued'");
push = await call(null, 'select owner_union_id from calendar_push_todo()');
assert.ok(push.every((r) => r.owner_union_id === 'on_testmember00009')); n++;

console.log(`linkage-n: ${n} assertions passed`);
