// 联动修补 e 线（0390–0393）：兑换后自动开通、回执与 key 操作失败提醒、QOS 存档、key 编号、心跳、卡时封顶、
// 资源申领查库存转采购、入库后告知与一键分发、调配告知与到期收回、盘点差额、名义币按规则发与上限说明、离开与单元结束收回。
// 只用虚构人员和虚构数额。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0;
const TODAY = '2026-12-07';
const user = async (name, role = null, appRole = 'member') => {
  const id = (await q('insert into app_user(name,feishu_open_id,role) values($1,$2,$3) returning id', [name, `demo-open-${++seq}`, appRole]))[0].id;
  if (role) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, role]);
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  // 公共设备线下的人才能领（0738），这里的人都按线下
  await q("select set_config('app.span_ctx','1',false)"); await q("insert into person_mode(person_id,mode) select id,'offline' from person where user_id=$1", [id]); await q("select set_config('app.span_ctx','',false)");
  return id;
};
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false)", [uid || '', TODAY]);
  await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const tick = (fn) => as(null, () => q(`select ${fn}() v`));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const ok = (v, why) => { assert.ok(v, why); n++; };
const said = async (uid, re) => (await q('select payload->>\'text\' t from feishu_outbox where user_id=$1', [uid])).some((r) => re.test(r.t));
const param = (k, v) => q('insert into path_param(key,value) values($1,$2::jsonb) on conflict (key) do update set value=excluded.value', [k, JSON.stringify(v)]);
await q("select set_config('app.today',$1,false)", [TODAY]);

const owner = await user('虚构负责人');
const staff = await user('虚构资源岗', 'resource_admin');
const fin = await user('虚构财务岗', null, 'finance');
const member = await user('虚构成员');
const bot = await user('虚构同步程序', 'cluster');
const [topic] = await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-E','虚构课题',$1,'big',true,false,'project') returning id", [owner]);
const [unit] = await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-E-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [owner, topic.id]);
await q("insert into project_member(project_id,user_id,person_id,joined_on) select $1,$2,id,'2026-11-01' from person where user_id=$2", [unit.id, member]);

// ---------- QOS 存在研究单元上 ----------
ok((await one('select cluster_qos from project where id=$1', [unit.id])).cluster_qos === 'unit_demo_e_1', '新研究单元按编号定 QOS 名并存档');
await q("update project set code='DEMO-E-9' where id=$1", [unit.id]);
const cq0 = await call(owner, 'select qos from api.cluster_quota where project_id=$1', [unit.id]);
ok(cq0[0].qos === 'unit_demo_e_1', '改编号后 QOS 不变，集群读到的仍是原来的');
await raises(/cluster\.sync|resource\.grant/, () => call(member, "select set_unit_qos($1,'gpu_x')", [unit.id]));
await call(bot, "select set_unit_qos($1,'unit_demo_e_1')", [unit.id]);

// ---------- 换卡时受可供卡时约束、自动开通、回执失败 ----------
await q(`insert into coin_quarter(q_start,total,rate,api_rate,gpu_price,gpu_hours) values (center_quarter($1::date),1000,1,1,1,100)`, [TODAY]);
await q(`insert into token_param(key,value) values('price','1') on conflict (key) do update set value='1'`);
await q("insert into unit_coin(project_id,kind,amount,user_id,remain,expires_on) values($1,'invest',500,$2,500,'2026-12-31')", [unit.id, owner]);
await call(owner, 'select buy_compute($1,80)', [unit.id]);
ok(await said(staff, /换了 80 小时 GPU 卡时/), '换卡时通知资源岗，集群同步程序下一轮设 QOS');
ok((await one("select count(*)::int c from object_event where obj_kind='compute_grant' and event='created'")).c === 1, '换卡时记事件');
await raises(/可供卡时 100.*换满即止/, () => call(owner, 'select buy_compute($1,30)', [unit.id]));
await call(staff, "select grant_compute_hours($1,50,'补记')", [unit.id]);
ok(true, '直接加卡时缺省不受可供卡时约束（resource_grant_cap = current）'); n--;
await param('resource_grant_cap', 'exchange');
await raises(/可供卡时.*直接加的卡时也计入/, () => call(staff, "select grant_compute_hours($1,10,'再补')", [unit.id]));
await param('resource_grant_cap', 'current');

await call(bot, "select ack_cluster_quota($1,130,false,'QOS 不存在')", [unit.id]);
ok(await said(staff, /没能按新额度设好.*QOS 不存在/) && await said(owner, /没能按新额度设好/), '集群回执失败提醒资源岗和负责人');
ok((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='cluster_failed'", [staff])).c === 1, '回执失败进资源岗待办');
await call(bot, 'select ack_cluster_quota($1,130,true,null)', [unit.id]);
ok((await one("select count(*)::int c from my_todo_all where kind='cluster_failed'")).c === 0, '下一次回执成功后待办消失');

// ---------- API：自动登记 key 操作、平台 key 编号、失败提醒、比例锁 ----------
await q("insert into resource(kind,name,unit,unit_key,active) values('api','虚构接口','元',true,true)");
await call(owner, 'select buy_api_quota($1,20)', [unit.id]);
const op1 = await one("select id, op, status from unit_key_op where project_id=$1", [unit.id]);
ok(op1.op === 'create' && op1.status === 'open', '没有 key 的单元换得额度后自动登记「新建 key」');
await call(owner, 'select buy_api_quota($1,10)', [unit.id]);
ok((await one("select count(*)::int c from unit_key_op where project_id=$1", [unit.id])).c === 1, '已有未办的新建 key，不重复登记');
await call(staff, "select set_secret('unit',$1,'v1.demoA.demoB','sk-…abcd')", [unit.id]);
ok((await one('select status, result from unit_key_op where id=$1', [op1.id])).status === 'done', '存回 key 即办结「新建 key」');
await call(staff, "select set_unit_key_id($1,'key-demo-001')", [unit.id]);
await call(owner, 'select buy_api_quota($1,5)', [unit.id]);
const opq = await one("select id from unit_key_op where project_id=$1 and op='quota' and status='open'", [unit.id]);
ok(opq, '有 key 的单元换得额度后登记「调额度上限」');
await call(staff, "select finish_unit_key_op($1,false,'平台拒绝')", [opq.id]);
ok(await said(owner, /调 key 的额度上限）没有办成：平台拒绝/), 'key 操作失败回告发起人');
ok((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='unit_key_failed'", [staff])).c === 1, 'key 操作失败进资源岗待办');
await call(owner, 'select buy_api_quota($1,5)', [unit.id]);
await call(staff, "select request_unit_key_op($1,'delete','试删')", [unit.id]);
const del = await one("select key_id, key_tail from unit_key_op where project_id=$1 and op='delete'", [unit.id]);
ok(del.key_id === 'key-demo-001', '删除 key 的操作单带平台 key 编号，不再只靠尾号');
ok((await one("select count(*)::int c from unit_key_op where project_id=$1 and op='quota' and status='open'", [unit.id])).c === 0, '删 key 时未办的调额度一并撤回');
await raises(/已有兑换.*名义币换 API 额度/, () => call(fin, 'select publish_coin_quarter(1000,1,2,1,100,null)'));

// 公布兑换数通知持有算力与模型接口预算行的课题负责人
await q("insert into budget_year(year,due_date,stage) values(2026,'2026-03-01','issued') on conflict do nothing");
const [pb] = await q("insert into project_budget(year,project_id,status) values(2026,$1,'submitted') returning id", [topic.id]);
await q("insert into project_budget_line(budget_id,category_id,purpose,fixed) select $1,id,'算力',1000 from budget_category where code='COMPUTE'", [pb.id]);
await call(fin, 'select publish_coin_quarter(1200,1,1,1,150,null)');
ok(await said(owner, /本季度兑换数已更新.*可兑换总额 1200/), '公布兑换数通知持有算力预算行的课题负责人');

// API 上限一处算：直接加额度与兑换同一上限，库存不另加（0520 起不看参数 resource_grant_cap）
await q('update coin_quarter set api_stock=100');
const used = Number((await one('select sum(quota) s from api_grant')).s);
await raises(/可换 API 额度 1200/, () => call(staff, "select grant_api_quota($1,$2,'补')", [unit.id, 1200 - used + 50]));
await call(staff, "select grant_api_quota($1,$2,'补')", [unit.id, 1200 - used]);
await raises(/可换 API 额度 1200/, () => call(staff, "select grant_api_quota($1,1,'再补')", [unit.id]));

// ---------- 心跳 ----------
await raises(/cluster\.sync/, () => call(member, "select sync_heartbeat('cluster',null)"));
await call(bot, "select sync_heartbeat('cluster','第 1 轮')");
ok((await call(staff, 'select stale from api.sync_heartbeat'))[0].stale === false, '刚报过心跳不算失联');
await q("update sync_heartbeat set last_at = now() - interval '30 hours'");
await tick('resource_tick');
ok(await said(staff, /集群同步程序 自 .* 起没有回音/), '同步程序失联提醒资源岗');
ok((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='sync_stale'", [staff])).c === 1, '失联进资源岗待办');
const before = (await one('select count(*)::int c from feishu_outbox')).c;
await tick('resource_tick');
ok((await one('select count(*)::int c from feishu_outbox')).c === before, '同一次失联只提醒一次');

// ---------- 卡时到期前提醒 ----------
await q("update compute_grant set expires_on='2026-12-10' where project_id=$1 and kind='buy'", [unit.id]);
await tick('resource_tick');
ok(await said(owner, /一笔 80 小时的 GPU 卡时 2026-12-10 到期/), '卡时到期前提醒单元负责人');

// ---------- 资源申领：批准查库存，不足转采购 ----------
const [mon] = await q("insert into resource(kind,name,unit,unit_price,active) values('asset','虚构显示器','台',1500,true) returning id");
await call(fin, "select allocate_resource($1,$2,null,null,null,'借用')", [mon.id, owner]);
ok(await said(owner, /直接分配到你名下/), '直接分配告知使用人');
const [line] = await q("insert into project_budget_line(budget_id,category_id,purpose,fixed) select $1,id,'设备',5000 from budget_category where code='EQUIP' returning id", [pb.id]);
const [rq] = await q("insert into resource_request(kind,resource_id,project_id,budget_line_id,requested_by,amount,purpose,status,reviewed_by) values('asset',$1,$2,$3,$4,1,'跑实验','reviewed',$5) returning id",
  [mon.id, unit.id, line.id, member, owner]);
await q('select rebuild_my_todo()');
ok((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='resource_approve'", [staff])).c === 1, '资源待批准按权限点进资源岗待办');
await call(staff, "select decide_resource_request($1,'approve',null,null)", [rq.id]);
const dr = await one('select * from expense_draft where request_id=$1', [rq.id]);
ok(dr && dr.budget_line_id === line.id && Number(dr.qty) === 1 && Number(dr.amount) === 1500, '库存不足时在同一预算行预填支出草稿');
const tk = await one('select assignee, title from task where id=$1', [dr.task_id]);
ok(tk.assignee === fin && /采购「虚构显示器」/.test(tk.title), '库存不足时给财务岗派采购任务');
ok(await said(member, /库存暂缺 1，已转采购/), '告知申请人已转采购');
ok((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='resource_fulfil'", [staff])).c === 1, '待分发按权限点进资源岗待办');
// 到货：直接记一笔入库流水，等待分发的人收到通知；一键分发
await call(fin, 'select return_allocation($1,null)', [(await one('select id from resource_allocation where resource_id=$1', [mon.id])).id]);
ok(await said(owner, /已由资源岗登记收回/), '资源岗收回告知持有人');
await q("insert into resource_stock(resource_id,qty,received_on,source) values($1,1,$2,'opening')", [mon.id, TODAY]);
ok(await said(member, /已获批的「虚构显示器」已到货入库/), '入库后告知等待分发的申请人');
const waiting = await call(staff, 'select * from api.resource_waiting');
ok(waiting.length === 1 && waiting[0].id === rq.id && waiting[0].purchasing, '待分发清单列出已批准的申领，标出在采购');
ok((await call(staff, 'select fulfil_waiting($1) v', [mon.id]))[0].v === 1, '一键分发');
ok((await one('select status from resource_request where id=$1', [rq.id])).status === 'fulfilled', '一键分发后申领已分发');
await call(fin, 'select close_expense_draft($1,null,$2)', [dr.id, '已有到货，不再采购']);
ok((await one('select status from task where id=$1', [dr.task_id])).status === 'done', '草稿不用了，采购任务随之办结');

// 撤回告知批示人
const [rq2] = await q("insert into resource_request(kind,resource_id,project_id,budget_line_id,requested_by,amount,purpose,status,reviewed_by) values('asset',$1,$2,$3,$4,1,'再借一台','reviewed',$5) returning id",
  [mon.id, unit.id, line.id, member, owner]);
await call(member, "select decide_resource_request($1,'withdraw',null,null)", [rq2.id]);
ok(await said(owner, /已由申请人撤回：再借一台/), '撤回申领告知已批示的负责人');

// 4-6：参数 finance_only 时资源岗不能分发
await param('resource_ops_roles', 'finance_only');
await raises(/财务岗或中心负责人/, () => call(staff, "select allocate_resource($1,$2,null,null,null,null)", [mon.id, owner]));
await param('resource_ops_roles', 'perm');

// 分配到期：提前提醒，过期收回
const [kb] = await q("insert into resource(kind,name,unit,total,active) values('asset','虚构键盘','个',5,true) returning id");
const a1 = (await call(fin, "select allocate_resource($1,$2,1,'2026-11-01','2026-12-09',null) v", [kb.id, member]))[0].v;
const a2 = (await call(fin, "select allocate_resource($1,$2,1,'2026-11-01','2026-11-30',null) v", [kb.id, member]))[0].v;
await tick('resource_tick');
ok(await said(member, /「虚构键盘」2026-12-09 到期/), '分配到期前提醒持有人');
ok((await one('select returned_on from resource_allocation where id=$1', [a2])).returned_on !== null, '过了到期日自动收回');
ok((await one('select returned_on from resource_allocation where id=$1', [a1])).returned_on === null, '未到期的不动');

// ---------- 盘点差额挂报损 ----------
await q("insert into year_check(year,resource_id,book,actual,note,checked_by) values(2026,$1,5,4,'少一个',$2)", [kb.id, staff]);
ok((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='check_diff'", [staff])).c === 1, '盘点差额未挂支出或报损进待办');
await raises(/报损须写明原因/, () => call(staff, 'select link_year_check(2026,$1,null,true,null)', [kb.id]));
await call(staff, "select link_year_check(2026,$1,null,true,'丢失')", [kb.id]);
ok((await call(staff, 'select writeoff from api.year_check where year=2026 and resource_id=$1', [kb.id]))[0].writeoff === true, '差额记为报损');
ok((await one("select count(*)::int c from my_todo_all where kind='check_diff'")).c === 0, '挂上之后待办消失');

// ---------- 名义币 ----------
await q("update coin_task_rule set amount=3 where code='daily'");
await q("insert into daily_rev(user_id,day,project_id) values($1,'2026-12-04',$2)", [member, unit.id]);
await tick('coin_task_tick');
ok(Number((await one("select amount from coin_task_award where user_id=$1 and code='daily'", [member])).amount) === 3, '日常登记按规则表的数额发');
await q('update coin_task_setting set cap=10');
await as(null, () => q("select coin_task_give($1,'motion','demo-1',8,null)", [owner]));
await as(null, () => q("select coin_task_give($1,'motion','demo-2',8,null)", [owner]));
const cap2 = await one("select amount, capped from coin_task_award where source_key='demo-2'");
ok(Number(cap2.amount) === 2 && /达到上限 10，这一次只计 2/.test(cap2.capped), '触总上限时写明只计多少');
await as(null, () => q("select coin_task_give($1,'motion','demo-3',8,null)", [owner]));
ok(/已达上限 10，这一次不再计/.test((await one("select capped from coin_task_award where source_key='demo-3'")).capped), '超过上限的记 0 并写明原因');
ok((await q("select 1 from feishu_outbox where user_id=$1 and payload->>'text' like '%已达上限 10%'", [owner])).length === 1, '第一次触上限私信本人，只一次');
await q('update coin_task_setting set cap=3000');

await q(`update token_param set value='{"researcher":30}' where key='salary'`);
await q("update person set rank='researcher' where user_id=$1", [member]);
await param('coin_salary_on', 'off');
ok((await tick('coin_salary_tick'))[0].v === 0, '按期发放关掉后不发');
await param('coin_salary_on', 'on');
ok((await tick('coin_salary_tick'))[0].v >= 1, '按期发放打开后照旧');

await q("update unit_coin set expires_on='2026-12-12' where project_id=$1 and remain > 0", [unit.id]);
await tick('resource_tick');
ok(await said(owner, /账上有 [\d.]+ 名义币将于 2026-12-12 作废/), '研究单元账季末作废前提醒负责人并写明数额');

// 4-3 池子上限
await q('update project set pool_cap=20 where id=$1', [unit.id]);
await call(member, 'select invest_coins($1,5,null)', [unit.id]);
await param('pool_cap_enforce', 'on');
await raises(/池子上限 20/, () => call(member, 'select invest_coins($1,1,null)', [unit.id]));
await param('pool_cap_enforce', 'off');
// 4-1 实际币直接换卡时：0520 起缺省开放，参数 real_coin_compute 改 off 可暂停
await param('real_coin_compute', 'off');
await raises(/已暂停/, () => call(member, 'select buy_compute_real($1,1)', [unit.id]));
await q("insert into coin_ledger(user_id,kind,amount,remain,project_id,level) values($1,'mint',10,10,$2,1)", [member, unit.id]);
await param('real_coin_compute', 'on');
await q('update coin_quarter set gpu_hours=null');
await call(member, 'select buy_compute_real($1,4)', [unit.id]);
ok(Number((await one("select sum(remain) s from coin_ledger where user_id=$1 and kind='mint'", [member])).s) === 6, '开放后用实际币换卡时，扣实际币');

// ---------- 离开：收回资源、撤回申领、停用集群账号 ----------
await q("insert into cluster_account(user_id,username,status,source) values($1,'demo_member','ok','self')", [member]);
const [rq3] = await q("insert into resource_request(kind,resource_id,project_id,budget_line_id,requested_by,amount,purpose,status) values('asset',$1,$2,$3,$4,1,'还要一个','pending') returning id",
  [kb.id, unit.id, line.id, member]);
const pid = (await one('select id from person where user_id=$1', [member])).id;
await as(fin, () => q("select emit_event('person',$1,'left')", [pid]));
ok((await one('select count(*)::int c from resource_allocation where user_id=$1 and returned_on is null', [member])).c === 0, '离开时名下资源全部收回');
ok((await one('select status from resource_request where id=$1', [rq3.id])).status === 'withdrawn', '离开时在办申领撤回');
ok((await one('select status from cluster_account where user_id=$1', [member])).status === 'bad', '离开时集群账号记为不符');
const cc = await call(bot, 'select * from api.cluster_close');
ok(cc.length === 1 && cc[0].username === 'demo_member', '登记停用单交集群同步程序');
await call(bot, "select finish_cluster_close($1,false,'账号被锁')", [cc[0].id]);
ok((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='cluster_close_failed'", [staff])).c === 1, '停用没办成进资源岗待办');

// ---------- 研究单元结束：收回 key 和卡时 ----------
await call(staff, 'select resume_unit_key($1)', [unit.id]);
await call(staff, "select set_secret('unit',$1,'v1.demoC.demoD','sk-…wxyz')", [unit.id]);
await as(owner, () => q("select emit_event('unit',$1,'ended')", [unit.id]));
ok((await one("select count(*)::int c from secret where owner_kind='unit' and owner_id=$1", [unit.id])).c === 0, '单元结束删 key');
ok((await one("select count(*)::int c from unit_key_op where project_id=$1 and op='delete' and status='open'", [unit.id])).c === 1, '单元结束交对账机器人在平台上作废 key');
ok(Number((await one('select unit_hours_left($1) h', [unit.id])).h) === 0, '单元结束未用的卡时作废');

console.log(`linkage-e：${n} 条断言通过`);
process.exit(0);
