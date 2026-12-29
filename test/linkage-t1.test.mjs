// 联动底座加固与通知、待办（0340–0344）：异步事件队列、按对象查事件、统一待办（首页、每日卡片同一来源）、
// 通知挂对象与防重、失败退避重试与重发、告警、每日卡片分道、防重表只算送达、待办卡片随状态改已办、负责人索引。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0;
const ok = (v, why) => { assert.ok(v, why); n++; };
const eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-07',false)", [uid || '']);
  await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, role = 'member', grant = null) => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_demot1user${String(++seq).padStart(4, '0')}`])).id;
  if (grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, grant]);
  return id;
};
await q("select set_config('app.today','2026-12-07',false)");

const D = await user('虚构主任', 'director');
const A = await user('虚构甲');
const B = await user('虚构乙');
const S = await user('虚构资源岗', 'member', 'resource_admin');
const H = await user('虚构人事岗', 'member', 'hr');
for (const u of [A, B]) await q("insert into person(name,user_id,status,rank) select name,id,'active','researcher' from app_user where id=$1", [u]);
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T1','虚构课题',$1,'big',true,false,'project') returning id", [A])).id;
const unit = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T1-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [A, topic])).id;

// ---------- 一、事件：同步照旧，异步入队后由定时任务办，出错按退避重试，满次数记失败 ----------
await db.exec(`
  create table t_seen (h text, obj uuid, k text, i text);
  create function t_sync(e object_event) returns void language sql as $$ insert into t_seen values ('sync', e.obj_id, current_setting('fp.obj_kind', true), current_setting('fp.obj_id', true)) $$;
  create function t_async(e object_event) returns void language sql as $$ insert into t_seen values ('async', e.obj_id, null, null) $$;
  create function t_flaky(e object_event) returns void language plpgsql as $$ begin raise exception '外部系统没有回应'; end $$;
  insert into event_rule (obj_kind, event, handler, mode) values ('thing','opened','t_sync','sync'), ('thing','opened','t_async','async'), ('thing','opened','t_flaky','async'), ('thing','opened','worker:demo','async');
`);
const T1 = '00000000-0000-0000-0000-0000000000a1';
await q("delete from event_queue where handler = 'h_on_path_done'");   // 上面建研究单元带出的主线认定通知（h 线 0441，异步），与这一段的计数无关
await q("select emit_event('thing', $1, 'opened', null, 'open')", [T1]);
eq((await q('select h, k, i from t_seen')).map((r) => [r.h, r.k, r.i]), [['sync', 'thing', T1]], '同步的立即办，办时记着当前对象');
eq((await one("select current_setting('fp.obj_kind', true) k")).k, '', '办完复原');
eq((await q('select handler, status from event_queue order by id')).map((r) => r.handler), ['t_async', 't_flaky', 'worker:demo'], '异步的入队');
eq((await one('select event_queue_tick() k')).k, 2, '库内的两条办了，worker: 开头的留给 worker');
eq((await q("select status, attempts, last_error from event_queue where handler='t_flaky'"))[0].status, 'queued', '出错的放回队列');
ok((await one("select next_at > now() + interval '1 minute' f from event_queue where handler='t_flaky'")).f, '按退避时间再办');
ok((await one("select count(*)::int c from t_seen where h='async'")).c === 1, '异步处理函数办了');
await q("update path_param set value='1' where key='event_queue_max_attempts'");
await q("update event_queue set next_at = now() where handler='t_flaky'");
await q('select event_queue_tick()');
eq((await one("select status from event_queue where handler='t_flaky'")).status, 'failed', '满次数记失败');
const wk = await q('select * from event_queue_take(10)');
eq(wk.map((r) => [r.handler, r.event.obj_id]), [['worker:demo', T1]], 'worker 取走库外处理的');
await q('select event_queue_done($1, true)', [wk[0].id]);
eq((await one("select status from event_queue where handler='worker:demo'")).status, 'done', 'worker 回写办完');
const fq = (await one("select id from event_queue where handler='t_flaky'")).id;
await raises(/中心负责人/, () => call(A, 'select event_queue_retry($1)', [fq]));
await call(D, 'select event_queue_retry($1)', [fq]);
eq((await one("select status from event_queue where handler='t_flaky'")).status, 'queued', '中心负责人可重办');
await q("update path_param set value='6' where key='event_queue_max_attempts'");

// 按对象查事件：研究单元的事件人人可看；人员档案的只有能看档案的或本人
await q("select emit_event('unit', $1, 'approved', 'proposed', 'active', '{}')", [unit]);
const pa = (await one('select id from person where user_id=$1', [A])).id;
await q("select emit_event('person', $1, 'rank_changed', 'researcher', 'pi', '{}')", [pa]);
eq((await call(B, 'select event from api.object_events where obj_kind=$1 and obj_id=$2', ['unit', unit])).map((r) => r.event).includes('approved'), true, '成员看研究单元的动态');
eq((await call(B, 'select count(*)::int c from api.object_events where obj_kind=$1 and event=$2', ['person', 'rank_changed']))[0].c, 0, '别人的档案动态看不到');
eq((await call(A, 'select count(*)::int c from api.object_events where obj_kind=$1 and event=$2', ['person', 'rank_changed']))[0].c, 1, '本人看得到');
eq((await call(H, 'select count(*)::int c from api.object_events where obj_kind=$1 and event=$2', ['person', 'rank_changed']))[0].c, 1, '人事岗看得到');
// 0695：没有列明的对象默认不给成员看（币、招聘、离开、授权、工资等）；中心负责人照看
const HIDDEN = ['coin_task_award', 'coin', 'unit_coin', 'outcome', 'hr_exit', 'hr_application', 'hr_talent', 'rbac_grant', 'salary_month', 'payroll_sheet', 'expense_request', 'trial', 'api_token', 'some_new_kind'];
for (const k of HIDDEN) await q("select emit_event($1, $2, 'probe_0695', null, null, '{\"amount\":1}')", [k, unit]);
eq((await call(B, "select obj_kind from api.object_events where event='probe_0695'")).length, 0, '成员看不到没有列明的对象动态');
eq((await call(D, "select obj_kind from api.object_events where event='probe_0695'")).length, HIDDEN.length, '中心负责人看得到');

// ---------- 二、统一待办 ----------
await q("insert into task(title,assignee,created_by) values('虚构任务',$1,$2)", [B, A]);
// 资源申领：已批示待批准、已批准待分发 —— 资源岗（resource.approve / resource.grant）看得到（原来按 petty.settle，看不到）
const cat = (await one("select id from budget_category limit 1"))?.id ?? (await one("insert into budget_category(code,name) values('demo','虚构类别') returning id")).id;
await q("insert into budget_year(year,due_date,stage) values(2026,'2026-01-31','issued') on conflict do nothing");
const pb = (await one("insert into project_budget(year,project_id) values(2026,$1) returning id", [topic])).id;
const line = (await one("insert into project_budget_line(budget_id,category_id,purpose) values($1,$2,'虚构预算行') returning id", [pb, cat])).id;
await q("insert into resource_request(kind,project_id,budget_line_id,requested_by,amount,purpose,status) values('api',$1,$3,$2,10,'虚构用途','reviewed'),('api',$1,$3,$2,5,'虚构用途二','approved')", [unit, B, line]);
// 新面孔待人事确认
await q("insert into person(name,status) values('虚构新面孔','pending')");
// 加入申请已推荐，待中心负责人决定
await q("insert into candidate(name,join_kind,join_intro,recommender_id,status) values('虚构候选','ra','虚构介绍',$1,'deciding')", [A]);
// 成果待核对
await q("insert into outcome(project_id,level,link,submitted_by,submitted_at) values($1,1,'https://arxiv.org/abs/0000.00000',$2,now())", [unit, A]);
// 建议退组，待中心负责人决定
const m = (await one("select center_submit('proposal', gen_random_uuid(), null, '虚构事项', 'x', $1) id", [A])).id;
// 研究单元申请：挂在甲负责的课题下，待课题负责人同意
const ua = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,applied_at) values('DEMO-T1-2','虚构申请单元',$1,'paper',$2,true,true,'project',now()) returning id", [B, topic])).id;

const kinds = async (u) => (await call(u, 'select kind from api.my_todo')).map((r) => r.kind);
const kb = await kinds(B), ka = await kinds(A), ks = await kinds(S), kh = await kinds(H), kd = await kinds(D);
ok(kb.includes('task'), '乙有任务');
ok(!kb.includes('director_decide') && !kb.includes('motion_vote'), '乙没有中心负责人的待决定');
ok(!kb.includes('res_approve') && !kb.includes('person_pending'), '乙没有别人的待办');
ok(ka.includes('unit_ok'), '课题负责人有研究单元申请待同意');
ok(ks.includes('res_approve') && ks.includes('res_fulfil'), '资源岗看得到资源待批准、待分发');
ok(kh.includes('person_pending'), '人事岗有新面孔待确认');
ok(kd.includes('director_decide') && kd.includes('outcome_check'), '中心负责人有待决定、成果待核对');
const row = (await call(A, "select * from api.my_todo where kind='unit_ok'"))[0];
eq([row.tag, row.obj_kind, row.obj_id, row.link], ['待课题负责人同意', 'unit', ua, `#/research/apply/${ua}`], '待办带标签、对象和链接');
// 每日卡片读同一来源
const card = (await call(D, 'select preview_daily_card($1) p', [B]))[0].p.card;
const sec = Object.fromEntries(card.sections.map((s) => [s.title, s.items]));
ok(sec['待我办理'].includes('派给本人的任务 1 项'), '每日卡片的待我办理与首页同源');
// MCP / 其他人看不到别人的待办
eq((await call(B, 'select count(*)::int c from api.my_todo where kind = $1', ['unit_ok']))[0].c, 0, '只列本人的');
// 状态一变就不在待办里
const nd = async () => (await kinds(D)).filter((k) => k === 'director_decide').length, n0 = await nd();
await call(D, 'select decide_center($1, true, null)', [m]);
eq(await nd(), n0 - 1, '决定后不再列');

await q("select set_config('fp.level','system:urgent',false)");   // 0781：没标级别的只留记录；这里测的是发送通道，直接写的通知都按马上发
// ---------- 三、通知：挂对象、防重、退避重试、只算送达、重发、告警、每日卡片分道 ----------
await db.exec(`create function t_notify(e object_event) returns void language plpgsql as $$ begin perform notify_sys(e.actor, '虚构提醒：同一句话'); end $$;`);
await q("insert into event_rule (obj_kind, event, handler) values ('thing','pinged','t_notify')");
await q("select set_config('app.uid',$1,false)", [B]);
await q("select emit_event('thing', $1, 'pinged')", [T1]);
const T2 = '00000000-0000-0000-0000-0000000000a2';
await q("select emit_event('thing', $1, 'pinged')", [T2]);
await q("select set_config('app.uid','',false)");
eq((await q("select obj_kind, obj_id from feishu_outbox where payload->>'text' = '虚构提醒：同一句话' order by id")).map((r) => r.obj_id), [T1, T2], '同样的话、不同对象，各发一条，挂着对象');
await q("select notify_sys($1, '虚构文字通知')", [A]);
await q("select notify_sys($1, '虚构文字通知')", [A]);
eq((await one("select count(*)::int c from feishu_outbox where payload->>'text' = '虚构文字通知'")).c, 1, '没有对象的同样文字 10 分钟内只发一次');
await q("select set_config('app.uid',$1,false)", [D]);
await q("select notify_user_link($1, '虚构链接通知', $2)", [A, `#/unit/${unit}`]);
await q("select notify_user_link($1, '虚构链接通知', $2)", [A, `#/unit/${topic}`]);
await q("select set_config('app.uid','',false)");
eq((await q("select obj_kind, obj_id from feishu_outbox where payload->>'text' = '虚构链接通知' order by id")).map((r) => [r.obj_kind, r.obj_id]), [['unit', unit], ['unit', topic]], '按链接认出对象；链接不同不算重复');

// 失败：退避重试，满次数记失败，撤掉防重记录（下一轮再提醒）
await q("update feishu_outbox set status='sent'");
const pid = (await one('select id from person where user_id=$1', [B])).id;
// 定时任务里先写防重表、紧接着发通知（同一事务）
await db.exec(`begin; insert into join_notice(person_id, kind) values ('${pid}', 'unit'); select notify_sys('${B}', '虚构新人提醒'); commit;`);
const jo = (await one('select outbox_id from join_notice where person_id=$1', [pid])).outbox_id;
ok(jo != null, '防重表记下了 outbox_id');
let got = await q('select * from outbox_take(20)');
eq(got.map((r) => r.msg_id), [jo], '取件');
await q("select outbox_done($1, false, '虚构错误')", [jo]);
ok((await one('select status, next_at > now() f from feishu_outbox where id=$1', [jo])).f, '失败后隔一段时间再发');
eq((await q('select * from outbox_take(20)')).length, 0, '没到时间不取');
await q("update feishu_outbox set attempts = 5, status='sending' where id=$1", [jo]);
await q("select outbox_done($1, false, '虚构错误')", [jo]);
eq((await one('select status from feishu_outbox where id=$1', [jo])).status, 'failed', '满 5 次记失败');
eq((await one('select count(*)::int c from join_notice where person_id=$1', [pid])).c, 0, '没送达就撤掉防重记录');
// 重发：中心负责人可以，普通成员不行
await raises(/重发/, () => call(B, 'select outbox_resend($1)', [jo]));
ok((await call(D, 'select can_resend from api.outbox where id=$1', [jo]))[0].can_resend, '设置页显示可重发');
await call(D, 'select outbox_resend($1)', [jo]);
eq((await one('select status, attempts from feishu_outbox where id=$1', [jo])), { status: 'queued', attempts: 0 }, '重新排队');
// 告警：群消息失败，告到协助群并私信中心负责人；同一批只告一次
const g = (await one("insert into feishu_outbox(target,payload,status,attempts,last_error) values('group','{\"text\":\"虚构群通知\"}','failed',5,'虚构错误') returning id")).id;
ok((await call(D, 'select can_resend from api.group_notice_log where id=$1', [g]))[0].can_resend, '群通知记录显示可重发');
eq((await one('select outbox_alert_tick() k')).k, 1, '告警一次');
ok((await one("select count(*)::int c from feishu_outbox where target='assist' and payload->>'kind_alert'='outbox'")).c === 1, '告到协助群');
ok((await one("select count(*)::int c from feishu_outbox where user_id=$1 and payload->>'text' like '飞书通知发送失败%'", [D])).c === 1, '群消息失败时私信中心负责人');
eq((await one('select outbox_alert_tick() k')).k, 0, '同一批不重复告');
// 每日卡片单走一道
await q("update feishu_outbox set status='sent' where status in ('queued','sending')");
await q("select set_config('app.now','2026-12-07T09:30:00+08:00',false)");
await q("select set_config('app.now','2026-12-07T08:30:00+08:00',false), set_config('fp.level','task:info',false)");
for (const u of [A, B, D]) await q("select notify_sys($1, '虚构进展')", [u]);
await q("select set_config('app.now','2026-12-07T09:30:00+08:00',false), set_config('fp.level','system:urgent',false)");
const k = (await one('select daily_card_tick() k')).k;
ok(k === 3, '每天 9:00 的合并消息入队');
eq((await q('select * from outbox_take(20)')).length, 0, '普通道里没有合并消息');
eq((await q("select * from outbox_take_lane('daily', 50)")).length, k, '合并消息从自己的道取');

// ---------- 四、待办卡片：在别处办完后原卡片改成已办 ----------
await q("update feishu_outbox set status='sent' where status in ('queued','sending')");
await q("select set_config('app.uid',$1,false)", [B]);
await q("select notify_user_act(jsonb_build_object('kind','unit_consent','unit',$1::text), $2, '研究单元申请待同意：虚构申请单元')", [ua, A]);
await q("select set_config('app.uid','',false)");
const act = (await one("select id, obj_kind, obj_id from feishu_outbox where payload ? 'act'"));
eq([act.obj_kind, act.obj_id], ['unit', ua], '卡片动作认出对象');
await q("update feishu_outbox set status='sent', message_id='om_demo_t1' where id=$1", [act.id]);
eq((await one('select outbox_card_done_tick() k')).k, 0, '还在待办里，不改');
ok((await one('select todo_seen from feishu_outbox where id=$1', [act.id])).todo_seen, '记下发出时在待办里');
await q('update project set parent_ok_at = now(), parent_ok_by = $2 where id = $1', [ua, A]);
eq((await one('select outbox_card_done_tick() k')).k, 1, '办完了，改卡片');
const ed = await one("select payload from feishu_outbox where payload->>'edit_of' = $1", [String(act.id)]);
ok(ed.payload.done.startsWith('已在正则办理') && !ed.payload.act, '原地改成已办，按钮去掉');
eq((await one('select outbox_card_done_tick() k')).k, 0, '只改一次');

// ---------- 五、负责人索引 ----------
eq((await q("select role from v_object_owner where obj_kind='unit' and obj_id=$1", [unit])).map((r) => r.role), ['owner'], '研究单元的负责人');
ok((await q("select 1 from v_object_owner where obj_kind='task' and owner_user=$1 and role='assignee'", [B])).length === 1, '任务的经办人');
eq((await call(B, 'select count(*)::int c from api.object_owner where owner_user <> $1', [B]))[0].c, 0, '成员只看自己名下');

// 界面用语
ok(!/请假|缺席|补看/.test(JSON.stringify(await q('select tag from todo_kind'))), '不用禁用词');
console.log(`${n} passed, 0 failed`);
