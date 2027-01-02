// 0592：红皇后办 key 操作单、回报心跳、回写平台余额
//   一、调额度上限的操作单带上平台 key 编号，机器人按编号在平台上办理
//   二、api.unit_key_op 给出要设的额度、计价单位和所在接口资源
//   三、report_resource_balance 回写平台余额，接口资源标明是不是研究单元 key 的那个账户
//   四、经 /mcp 回写余额也算一次 apikey 心跳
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
const ok = (v, why) => { assert.ok(v, why); n++; };
const user = async (name, role = null, appRole = 'member') => {
  const id = (await q('insert into app_user(name,feishu_open_id,role) values($1,$2,$3) returning id', [name, `demo-open-${++seq}`, appRole]))[0].id;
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
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const said = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id=$1", [uid])).some((r) => re.test(r.t));
await q("select set_config('app.today',$1,false)", [TODAY]);

const owner = await user('虚构负责人');
const staff = await user('虚构资源岗', 'resource_admin');       // 有保存和更换密钥的权限
const keybot = await user('虚构对账机器人', 'resource_admin');   // 对账机器人用的账号
const member = await user('虚构成员');
const [topic] = await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-K','虚构课题',$1,'big',true,false,'project') returning id", [owner]);
const [unit] = await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-K-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [owner, topic.id]);
await q("insert into project_member(project_id,user_id,person_id,joined_on) select $1,$2,id,'2026-11-01' from person where user_id=$2", [unit.id, member]);
await q("insert into coin_quarter(q_start,total,rate,api_rate,gpu_price) values (center_quarter($1::date),1000,1,1,1)", [TODAY]);
await q("insert into unit_coin(project_id,kind,amount,user_id,remain,expires_on) values($1,'invest',500,$2,500,'2026-12-31')", [unit.id, owner]);
const res = (await q("insert into resource(kind,name,unit,unit_key,active) values('api','虚构接口平台','元',true,true) returning id"))[0].id;
const asset = (await q("insert into resource(kind,name,unit,total,active) values('asset','虚构显示器','台',2,true) returning id"))[0].id;

// ---------- 一、新建 key 的操作单 ----------
await call(owner, 'select buy_api_quota($1,20)', [unit.id]);
let op = await one("select id, op, status, key_id from unit_key_op where project_id=$1", [unit.id]);
ok(op.op === 'create' && op.status === 'open' && op.key_id === null, '没有 key 的单元换得额度后登记「新建 key」，建好之前没有平台编号');
const seen1 = await call(keybot, "select op, status, key_id, current_key_id, api_quota, api_unit, resource_id, resource_name from api.unit_key_op where project_id=$1 and status='open'", [unit.id]);
ok(seen1.length === 1 && seen1[0].api_unit === '元' && seen1[0].resource_id === res && seen1[0].resource_name === '虚构接口平台',
  '操作单给出额度的计价单位和 key 所在的接口资源，机器人不用再对几张表');
ok(Number(seen1[0].api_quota) === 20 && seen1[0].current_key_id === null, '操作单给出要设的累计额度；还没建 key 时 current_key_id 为空');
ok((await call(member, 'select * from api.unit_key_op')).length === 0, '没有保存和更换密钥权限的人看不到操作单');

// 对账机器人建好 key、存回中台
await call(keybot, "select set_secret('unit',$1,'v1.demoK.demoL','sk-…k0592')", [unit.id]);
await call(keybot, "select set_unit_key_id($1,'key-demo-0592')", [unit.id]);
ok((await one('select status from unit_key_op where id=$1', [op.id])).status === 'done', '存回 key 即办结「新建 key」');

// ---------- 二、调额度上限的操作单带上平台 key 编号 ----------
await call(owner, 'select buy_api_quota($1,5)', [unit.id]);
const qop = await one("select id, key_id from unit_key_op where project_id=$1 and op='quota' and status='open'", [unit.id]);
ok(qop && qop.key_id === 'key-demo-0592', '登记「调额度上限」时一并记下平台上这把 key 的编号');
const seen2 = await call(keybot, "select key_id, current_key_id, api_quota, api_unit from api.unit_key_op where id=$1", [qop.id]);
ok(seen2[0].key_id === 'key-demo-0592' && seen2[0].current_key_id === 'key-demo-0592' && Number(seen2[0].api_quota) === 25 && seen2[0].api_unit === '元',
  '调额度单给出平台编号、累计额度（20 + 5）和计价单位');
// 还没办完的调额度单不重复登记
await call(owner, 'select buy_api_quota($1,4)', [unit.id]);
ok((await one("select count(*)::int c from unit_key_op where project_id=$1 and op='quota' and status='open'", [unit.id])).c === 1, '已有未办的调额度单时不重复登记');

// 换过 key 的以中台现在登记的编号为准
await call(keybot, "select set_secret('unit',$1,'v1.demoK.demoM','sk-…k0593')", [unit.id]);
await call(keybot, "select set_unit_key_id($1,'key-demo-0593')", [unit.id]);
const seen3 = (await call(keybot, "select current_key_id, key_id from api.unit_key_op where id=$1", [qop.id]))[0];
ok(seen3.current_key_id === 'key-demo-0593' && seen3.key_id === 'key-demo-0592', '换过 key 的，current_key_id 是现在这把，key_id 仍是登记时的那把');

// 办不成：回告发起人并进资源岗待办
await call(keybot, "select finish_unit_key_op($1,false,'平台拒绝：额度格式不对')", [qop.id]);
ok((await one('select status, result from unit_key_op where id=$1', [qop.id])).status === 'failed', '办不成的记 failed 并写原因');
ok(await said(owner, /调 key 的额度上限）没有办成：平台拒绝/), '办不成的回告发起人');
ok((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='unit_key_failed'", [staff])).c === 1, '办不成的进资源岗待办');

// ---------- 三、回写平台余额 ----------
await raises(/保存和更换密钥/, () => call(member, 'select report_resource_balance($1,100,$2)', [res, TODAY]));
await raises(/只有接口额度/, () => call(keybot, 'select report_resource_balance($1,100,$2)', [asset, TODAY]));
await raises(/不能为负/, () => call(keybot, 'select report_resource_balance($1,-1,$2)', [res, TODAY]));
await raises(/两位小数/, () => call(keybot, 'select report_resource_balance($1,100.005,$2)', [res, TODAY]));
await raises(/今天以后/, () => call(keybot, "select report_resource_balance($1,100,'2026-12-08')", [res]));
await call(keybot, 'select report_resource_balance($1,820.5,$2)', [res, '2026-12-05']);
const bal = await one('select balance, balance_on::text d from resource where id=$1', [res]);
ok(Number(bal.balance) === 820.5 && bal.d === '2026-12-05', '回写余额和日期');
await call(keybot, 'select report_resource_balance($1,800,$2)', [res, TODAY]);
const bal2 = await one('select balance, balance_on::text d from resource where id=$1', [res]);
ok(Number(bal2.balance) === 800 && bal2.d === TODAY, '不填日期时按北京时间记今天');
const shown = await call(staff, 'select balance, balance_on::text d, unit_key from api.resource where id=$1', [res]);
ok(Number(shown[0].balance) === 800 && shown[0].d === TODAY, '页面读到的余额和回写日期就是最新的一次');
ok(shown[0].unit_key === true && (await call(staff, 'select unit_key from api.resource where id=$1', [asset]))[0].unit_key === false,
  '接口资源标明是不是研究单元 key 所在的那个平台账户');
ok((await one("select count(*)::int c from object_event where obj_kind='resource' and obj_id=$1 and event='balance_reported'", [res])).c === 2, '每次回写记一条事件');

// ---------- 四、心跳 ----------
await raises(/secret\.manage/, () => call(member, "select sync_heartbeat('apikey',null)"));
await call(keybot, "select sync_heartbeat('apikey','第 1 轮')");
ok((await call(keybot, "select stale from api.sync_heartbeat where name='apikey'"))[0].stale === false, '刚报过心跳不算失联');
const tok = (await q("insert into api_token(user_id,name,hash,tail,can_write,expires_at) values($1,'虚构对账令牌',$2,'k592',true,now()+interval '30 days') returning id",
  [keybot, 'a'.repeat(64)]))[0].id;
await q("update sync_heartbeat set last_at = now() - interval '30 hours' where name='apikey'");
await q("insert into api_call(token_id,user_id,action,ok) values($1,$2,'report_resource_balance',true)", [tok, keybot]);
ok((await one("select last_at > now() - interval '1 hour' fresh from sync_heartbeat where name='apikey'")).fresh, '经 /mcp 回写余额也算一次 apikey 心跳');
await q("update sync_heartbeat set last_at = now() - interval '30 hours' where name='apikey'");
await q("insert into api_call(token_id,user_id,action,ok) values($1,$2,'read_view',true)", [tok, keybot]);
ok((await one("select last_at < now() - interval '29 hours' old from sync_heartbeat where name='apikey'")).old, '别的调用不算一次心跳');

// ---------- 五、worker 与指南 ----------
const worker = readFileSync('worker/src/index.ts', 'utf8');
ok(worker.includes("report_resource_balance: [['resource', 'uuid'], ['balance', 'numeric'], ['on', 'date']]"), 'Worker 登记 report_resource_balance 的参数');
const page = readFileSync('web/src/pages/Api.tsx', 'utf8');
ok(page.includes('balance_on') && page.includes('调到 {0}'), 'API 页显示回写日期和调额度单要设的额度');
ok(readFileSync('docs/api-key-sync.md', 'utf8').includes('report_resource_balance'), '对账机器人的接口说明写明回写余额');
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['调到 {0}', 'key 的新建、调额度上限和停用都是操作单，对账时按平台上的 key 编号办理，办完写明成败。「资源 › API」的「自动对账」一栏由中心负责人连接 GreatRouter 并选方式：「关」时由外部的对账机器人办，超过 24 小时没有回音的提醒资源岗；「试看」只读平台，列出会怎么办；「开」时由正则自己办，有单子随即办，平时不连平台，要看最新情况点「核对一次」。上限只自动调高，不自动调低；平台没有删除接口，停用就是把上限设成 0.01 美元。对不上的单元列在这一栏下面，由中心负责人指定是平台上的哪一把。「额度台账」的余额每天取一次，下面一行是日期，只有还没接上时才在「盘点」一栏填。']) {
  assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l.slice(0, 12)}…」`); n++;
}

console.log(`key-reconcile：${n} 条断言通过`);
process.exit(0);
