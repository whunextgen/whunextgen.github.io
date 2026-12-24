// 联动修补 p 线第二轮（0520）：实际币直接换卡时和 API 额度、同一张季度价表；离开冻结实际币、回来恢复；
// 论文撤回后不再记支持；面试官交评价计名义币；议题币读规则表并告知；名义币作废前后告知；铸造率未定进待办；
// 投入、铸币、成果核对、公布兑换数告知相关人；直接加 API 额度与兑换同一上限。只用虚构人员和虚构数额。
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
  const id = (await q('insert into app_user(name,feishu_open_id,role) values($1,$2,$3) returning id', [name, `demo-open-p${++seq}`, appRole]))[0].id;
  if (role) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, role]);
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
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
const said = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id=$1", [uid])).some((r) => re.test(r.t || ''));
const todo = async (uid, kind) => (await one('select count(*)::int c from my_todo_all where user_id=$1 and kind=$2', [uid, kind])).c;
const realOf = async (uid) => Number((await one("select coalesce(sum(remain),0) s from coin_ledger where user_id=$1 and kind='mint' and remain>0", [uid])).s);
await q("select set_config('app.today',$1,false)", [TODAY]);

const owner = await user('虚构负责人');
const staff = await user('虚构资源岗', 'resource_admin');
const fin = await user('虚构财务岗', null, 'finance');
const dir = await user('虚构中心负责人', null, 'director');
const member = await user('虚构成员');
const outsider = await user('虚构旁人');
const [topic] = await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-P','虚构课题',$1,'big',true,false,'project') returning id", [dir]);
const [unit] = await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-P-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [owner, topic.id]);
await q("insert into project_member(project_id,user_id,person_id,joined_on) select $1,$2,id,'2026-11-01' from person where user_id=$2", [unit.id, member]);
await q("insert into resource(kind,name,unit,unit_key,active) values('api','虚构接口','元',true,true)");

// ---------- D2：同一张季度价表 ----------
await q(`insert into token_param(key,value) values('price','3') on conflict (key) do update set value='3'`);
await call(fin, 'select publish_coin_quarter(1000,1,1,2,100,null)');
ok(Number((await one('select coin_gpu_price() p')).p) === 2, '卡时标价读本季度公布的兑换数');
ok(await said(owner, /本季度兑换数已公布.*卡时标价 2 币\/小时/), '公布兑换数告知研究单元负责人');
ok(!(await said(outsider, /本季度兑换数/)), '不是负责人的不收');
await raises(/兑换数已公布.*卡时标价随季度公布/, () => call(dir, "select set_token_param('price','5'::jsonb)"));
ok(Number((await call(member, 'select price from api.coin_mine'))[0].price) === 2, '本人页面读到的标价与季度价表一致');

// 实际币换卡时：缺省开放，按季度标价扣
await q("insert into coin_ledger(user_id,kind,amount,remain,note) values($1,'mint',50,50,'虚构旧铸币')", [member]);
await call(member, 'select buy_compute_real($1,4)', [unit.id]);
ok(await realOf(member) === 42, '实际币直接换卡时，按季度标价 2 扣 8');
ok(await said(owner, /用实际币给研究单元「虚构研究单元」换了 4 小时/), '成员用实际币换卡时告知负责人');
await raises(/本人所在的研究单元/, () => call(outsider, 'select buy_compute_real($1,1)', [unit.id]));

// 实际币换 API 额度
await raises(/实际币不足/, () => call(member, 'select buy_api_quota_real($1,100)', [unit.id]));
const gid = (await call(member, 'select buy_api_quota_real($1,10) v', [unit.id]))[0].v;
const g = await one('select quota, coins, kind, note from api_grant where id=$1', [gid]);
ok(Number(g.quota) === 10 && Number(g.coins) === 10 && g.kind === 'buy' && g.note === '实际币直接换', '实际币按本季度比例换 API 额度');
ok(await realOf(member) === 32, '换 API 额度扣实际币');
ok((await one("select count(*)::int c from unit_key_op where project_id=$1 and op='create'", [unit.id])).c === 1, '没有 key 的单元自动登记新建 key');
ok(await said(owner, /用实际币给研究单元「虚构研究单元」换了 10 元 API 额度/), '告知负责人');
await raises(/兑换比例不能再改/, () => call(fin, 'select publish_coin_quarter(1000,1,3,2,100,null)'));
await raises(/最多还能用 990 实际币换/, () => call(member, 'select buy_api_quota_real($1,991)', [unit.id]));

// 直接加 API 额度与兑换同一上限，库存不另加；有 key 的自动登记调额度单
await q('update coin_quarter set api_stock=500');
await raises(/与名义币兑换同一上限/, () => call(staff, "select grant_api_quota($1,995,'补')", [unit.id]));
await call(staff, "select set_secret('unit',$1,'v1.demoA.demoB','sk-…wxyz')", [unit.id]);
await call(staff, "select grant_api_quota($1,5,'补')", [unit.id]);
ok((await one("select count(*)::int c from unit_key_op where project_id=$1 and op='quota' and status='open'", [unit.id])).c === 1, '直接加额度：有 key 的单元自动登记调额度上限');
ok(await said(owner, /直接加了 5 元 API 额度.*已自动登记「调额度上限」/), '直接加额度告知负责人并写明已交对账机器人');

// ---------- D3：离开冻结实际币，回来恢复 ----------
const mp = (await one('select id from person where user_id=$1', [member])).id;
await q("with c as materialized (select status_ctx('test')) update person set status='left', left_on=$2 where id=$1 and (select count(*) from c) = 1", [mp, TODAY]);
ok(Number((await one("select count(*)::int c from coin_ledger where user_id=$1 and kind='mint' and frozen_at is not null", [member])).c) === 1, '离开时实际币冻结，不删');
ok(await realOf(member) === 32, '冻结的实际币仍在账上');
ok(Number((await one('select coin_balance($1) b', [member])).b) === 0, '冻结的实际币不计入可用余额');
// 离开期间铸给他的也冻结
await q("insert into coin_ledger(user_id,kind,amount,remain,note) values($1,'mint',5,5,'虚构离开后铸币')", [member]);
ok((await one("select frozen_at is not null f from coin_ledger where user_id=$1 and kind='mint' and note='虚构离开后铸币'", [member])).f, '离开期间新铸的实际币入账即冻结');
await q('update app_user set active=true where id=$1', [member]);
await q("with c as materialized (select status_ctx('test')) update person set status='active', left_on=null where id=$1 and (select count(*) from c) = 1", [mp]);
ok((await one("select count(*)::int c from coin_ledger where user_id=$1 and frozen_at is not null", [member])).c === 0, '重新在岗后恢复');
ok(await said(member, /冻结的实际币 37 已恢复/), '恢复时告知本人');
ok(Number((await call(member, 'select real, real_frozen from api.coin_mine'))[0].real) === 37, '本人页面看到恢复后的实际币');
// 冻结中不能用（离开时移出了名单，这里放回名单）
await q('update project_member set left_on=null where project_id=$1 and user_id=$2', [unit.id, member]);
await q("update coin_ledger set frozen_at=now() where user_id=$1 and kind='mint'", [member]);
await raises(/另有冻结的实际币/, () => call(member, 'select buy_compute_real($1,1)', [unit.id]));
await raises(/代币不足/, () => call(member, 'select invest_coins($1,1,null)', [unit.id]));
ok(Number((await call(member, 'select real_frozen from api.coin_mine'))[0].real_frozen) === 37, '本人页面写明冻结数');
await q("update coin_ledger set frozen_at=null where user_id=$1", [member]);

// ---------- 投入告知负责人（事件规则） ----------
await call(member, "select invest_coins($1,7,'虚构说明')", [unit.id]);
ok(await said(owner, /虚构成员 向研究单元「虚构研究单元」投入 7 币.*虚构说明/), '投入后经事件规则告知负责人');
ok((await one("select count(*)::int c from event_rule where handler='p_unit_invested_tell'")).c === 1, '告知是事件规则行');

// ---------- 成果核对与铸币告知；铸造率未定进待办 ----------
const [oc] = await q("insert into outcome(project_id,level,link,submitted_by) values($1,1,'https://example.test/p1',$2) returning id", [unit.id, owner]);
await call(dir, 'select check_outcome($1,true,null)', [oc.id]);
ok(await said(member, /你投入过的研究单元「虚构研究单元」的一级成果核对通过，铸造率尚未挂牌/), '成果核对通过告知投入人，写明铸造率未挂牌');
ok(await todo(dir, 'coin_mint_rate') === 1, '铸造率未定、有成果待铸，进中心负责人待办');
await q(`insert into token_param(key,value) values('rate','0.5') on conflict (key) do update set value='0.5'`);
await tick('coin_mint_tick');
ok(await said(owner, /一级成果核对通过，已按池子份额给投入的人铸造实际币/), '铸币后告知研究单元负责人');
ok(await todo(dir, 'coin_mint_rate') === 0, '挂牌并铸币后待办消失');

// ---------- D4：论文撤回后不再记支持 ----------
const [pp] = await q("insert into paper_post(user_id,hf_id,title,status,amount,days,deadline) values($1,'2612.00001','虚构论文','open',2,2,now()+interval '2 days') returning id", [owner]);
await q("insert into paper_support(paper_post_id,user_id,amount) values($1,$2,2)", [pp.id, member]);
await q("update paper_post set status='withdrawn' where id=$1", [pp.id]);
await raises(/已撤回，不再记支持/, () => q("insert into paper_support(paper_post_id,user_id,amount) values($1,$2,2)", [pp.id, outsider]));
ok((await one('select count(*)::int c from paper_support where paper_post_id=$1', [pp.id])).c === 1, '撤回前已记的支持保留');

// ---------- D6：面试官交评价计名义币 ----------
const judge = await user('虚构面试官');
const [app] = await q("insert into hr_application(candidate_name,kind,owner_id,second_manager_id,approver_id,judge1_id,state) values('虚构候选人','ra',$1,$1,$1,$2,'judge1') returning id", [staff, judge]);
await q("insert into hr_score(application_id,judge_id,overall,dimensions,reason) values($1,$2,4,'{}','虚构评价')", [app.id, judge]);
const aw = await one("select amount from coin_task_award where user_id=$1 and code='interview'", [judge]);
ok(aw && Number(aw.amount) === 20, '面试官交评价按规则表计 20 名义币');
ok((await one("select count(*)::int c from object_event where obj_kind='hr_application' and event='interviewer_credited'")).c === 1, '记面试官参与事件');
await q("update hr_score set overall=5 where application_id=$1", [app.id]);
ok((await one("select count(*)::int c from coin_task_award where user_id=$1 and code='interview'", [judge])).c === 1, '改评价不重复计');
await q("update coin_task_rule set amount=12 where code='interview'");
const [app2] = await q("insert into hr_application(candidate_name,kind,owner_id,second_manager_id,approver_id,judge1_id,state) values('虚构候选人二','ra',$1,$1,$1,$2,'judge1') returning id", [staff, judge]);
await q("insert into hr_score(application_id,judge_id,overall,dimensions,reason) values($1,$2,3,'{}','虚构评价')", [app2.id, judge]);
ok(Number((await one("select amount from coin_task_award where user_id=$1 and code='interview' and source_key=$2", [judge, 'interview:' + app2.id])).amount) === 12, '数额读规则表');

// ---------- 议题币：读规则表，告知助理 ----------
const asst = await user('虚构助理');
await q("insert into github_account(user_id,login,confirmed_at) values($1,'demo-assist',now())", [asst]);
await q("insert into path_param(key,value) values('assist_review_from','\"2026-01-01T00:00:00Z\"') on conflict (key) do update set value=excluded.value");
await q("insert into gh_issue(number,title) values(7001,'虚构议题')");
await q("insert into assist_item(issue,login,started_at,finished_at,finish_kind) values(7001,'demo-assist',now()-interval '10 days',now()-interval '9 days 23 hours','merged')");
await q("update coin_task_rule set amount=25 where code='issue_ontime'");
await tick('assist_award_tick');
const ia = await one("select amount from coin_task_award where user_id=$1 and code in ('issue_ontime','issue_late')", [asst]);
ok(ia && Number(ia.amount) === 25, '议题币按规则表数额发');
ok(await said(asst, /记名义币 25：议题 #7001 按期完成/), '议题币发出后告知助理');

// ---------- 名义币作废前后 ----------
await q("insert into coin_ledger(user_id,kind,amount,remain,expires_on) values($1,'task',9,9,'2026-12-10')", [outsider]);
await tick('e_coin_warn_tick');
ok(await said(outsider, /你账上有 9 名义币将于 2026-12-10 作废/), '个人名义币作废前提醒');
ok(await todo(outsider, 'coin_expiry') === 1, '个人名义币将作废进待办');
await q("insert into unit_coin(project_id,kind,amount,user_id,remain,expires_on) values($1,'invest',3,$2,3,'2026-12-11')", [unit.id, outsider]);
ok(await todo(owner, 'unit_coin_expiry') === 1, '研究单元名义币将作废进负责人待办');
await q("update coin_ledger set expires_on='2026-12-01' where user_id=$1 and kind='task'", [outsider]);
await tick('coin_expire_tick');
ok(await said(outsider, /你账上 9 名义币已到期作废/), '作废后告知持有人');
ok(await todo(outsider, 'coin_expiry') === 0, '作废后待办消失');

console.log(`link2-p：${n} 条断言通过`);
