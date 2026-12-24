// 0738 公共设备线下的人才能领，领的是使用权。只用虚构人员和金额。
// 一、四种参与方式（线下、两样都有、只在线上、没填）各走一遍申领、批准、分发、直接分配
// 二、申请后转线上的，批准和分发都拦；一键分发跳过不能领的，后面的照发
// 三、接口额度、课题自己买的设备不受影响；已在用的不改，只在台账上标出；离开照旧收；不派待办，不发通知
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }, ok = (v, m) => { assert.ok(v, m); n++; };
const db = new PGlite(), files = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
for (const f of files) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
let today = '2026-12-10';
const q = async (s, p = []) => (await db.query(s, p)).rows, one = async (s, p) => (await q(s, p))[0], val = async (s, p) => Object.values(await one(s, p))[0];
const as = async (u, s, p = []) => {
  await q("select set_config('app.uid',$1,false), set_config('app.perm_cache','',false), set_config('app.today',$2,false)", [u || '', today]);
  await db.exec('set role app_api'); try { return await q(s, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); }
};
const av = async (...a) => Object.values((await as(...a))[0])[0];
const no = async (re, ...a) => { let e; try { await as(...a); } catch (x) { e = x; } assert.ok(e, `应当报错：${a[1]}`); assert.match(e.message, re); n++; };
const uid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const FIN = uid(1), BOSS = uid(2), acct = (i) => uid(200 + i), person = (i) => uid(100 + i);
const [OFF, BOTH, ON, BLANK, LATE] = [0, 1, 2, 3, 4], NAMES = ['虚构线下', '虚构两样', '虚构线上', '虚构没填', '虚构后转'];

await q("select set_config('app.today',$1,false)", [today]);
await q("insert into app_user(id,name,role,feishu_open_id) values($1,'虚构财务','finance','demo_f'),($2,'虚构负责人','director','demo_d')", [FIN, BOSS]);
for (const [i, nm] of NAMES.entries()) {
  await q("insert into app_user(id,name,role,kind,feishu_open_id) values($1,$2,'member','phd',$3)", [acct(i), nm, `demo_${i}`]);
  await q("insert into person(id,name,user_id,kind,status,rank) values($1,$2,$3,'phd','active','assistant')", [person(i), nm, acct(i)]);
}
const mode = (i, m, start = null) => as(BOSS, 'select person_mode_set($1,$2,$3,null,null)', [person(i), start, m]);
await mode(OFF, 'offline'); await mode(BOTH, 'both'); await mode(ON, 'online'); await mode(LATE, 'offline', '2026-11-01');

// 课题、研究单元、中心公共开支各一；预算已下达
const T = await val("insert into project(code,name,layer,owner_id,active) values('T1','虚构课题','big',$1,true) returning id", [BOSS]);
const PUB = (await one("select id from project where kind='public' limit 1"))?.id ?? await val("insert into project(code,name,layer,kind,active) values('PUB','虚构公共开支','big','public',true) returning id");
for (const i of NAMES.keys()) await q('insert into project_member(project_id,person_id,joined_on) values($1,$2,$3)', [T, person(i), '2026-11-01']);
await q("insert into budget_year(year,due_date,stage) values(2027,'2026-10-20','issued') on conflict (year) do update set stage='issued'");
const cat = await val('select id from budget_category limit 1');
const line = async (proj, res, fixed = 100000) => {
  const b = (await one('select id from project_budget where year=2027 and project_id=$1', [proj]))?.id ?? await val("insert into project_budget(year,project_id,status) values(2027,$1,'submitted') returning id", [proj]);
  return val('insert into project_budget_line(budget_id,category_id,purpose,q1,fixed,resource_id,plan_qty) values($1,$2,$3,$4,$4,$5,100) returning id', [b, cat, '虚构用途', fixed, res]);
};
const res = (kind, name, total) => av(FIN, "select save_resource(null,$1,$2,null,$3,$4)", [kind, name, total, kind === 'api' ? '元' : '台']);
const SCREEN = await res('asset', '虚构显示器', 20), API = await res('api', '虚构接口', 9000), OWN = await res('asset', '虚构服务器', 5);
await q("insert into resource_stock(resource_id,qty,received_on,created_by,source) values($1,5,$2,$3,'opening')", [OWN, today, FIN]); await q('update resource_stock set project_id=$2 where resource_id=$1', [OWN, T]);   // 入库本来跟着支出申请走，这里直接标成课题出资
const LP = await line(PUB, SCREEN), LA = await line(T, API), LT = await line(T, OWN);
const ask = (i, l, kind = 'asset', id = null) => av(acct(i), "select save_resource_request($1,$2,null,$3,1,$4,'虚构用途')", [id, kind, l, kind === 'api' ? '2026-12-01' : null]);
const decide = (id, a = 'approve') => as(FIN, 'select decide_resource_request($1,$2)', [id, a]);
const status = (id) => val('select status from resource_request where id=$1', [id]);
const PRE = /先填参与方式/, ONLINE = /公共设备线下的人才能领，.*只在线上/;

// ---------- 一、四种参与方式 ----------
for (const [i, st] of [[OFF, 'ok'], [BOTH, 'ok'], [ON, 'online'], [BLANK, 'blank']]) {
  eq((await as(acct(i), 'select device_state from api.me'))[0].device_state, st, `${NAMES[i]}：本人看到的结果`);
  eq((await as(BOSS, 'select device_state from api.users where id=$1', [acct(i)]))[0].device_state, st, `${NAMES[i]}：设置里看到的一样`);
}
for (const i of [OFF, BOTH]) {
  const r = await ask(i, LP); await decide(r); await as(FIN, 'select fulfil_resource_request($1)', [r]);
  eq(await status(r), 'fulfilled', `${NAMES[i]}能领公共设备`);
  await as(FIN, 'select allocate_resource($1,$2,1)', [SCREEN, acct(i)]); n++;
}
for (const [i, re] of [[ON, ONLINE], [BLANK, PRE]]) {
  await no(re, acct(i), "select save_resource_request(null,'asset',null,$1,1,null,'虚构用途')", [LP]);
  await no(re, FIN, 'select allocate_resource($1,$2,1)', [SCREEN, acct(i)]);
}
eq((await as(FIN, 'select count(*)::int c from api.allocation where device_off is not null'))[0].c, 0, '能领的人不标');
// 不看学校身份和级别
await q("update app_user set kind='ri' where id=$1", [acct(OFF)]); await q("update app_user set kind=null where id=$1", [acct(BOTH)]);
for (const i of [OFF, BOTH]) await decide(await ask(i, LP), 'reject').catch(async (e) => assert.match(e.message, /驳回原因/));
eq((await q("select count(*)::int c from resource_request where status in ('pending','reviewed') and requested_by in ($1,$2)", [acct(OFF), acct(BOTH)]))[0].c, 2, '研究实习生和没登记学校身份的，线下都能申领');

// ---------- 二、申请后转线上 ----------
const r1 = await ask(LATE, LP), r2 = await ask(LATE, LP), r3 = await ask(LATE, LP);
await decide(r2); await as(FIN, 'select fulfil_resource_request($1)', [r2]);   // 转线上之前领走一台
await decide(r3);                                                              // 转线上之前批了，还没发
const before = { kind: await val('select count(*)::int from director_task'), todo: await val('select count(*)::int from task'), out: await val('select count(*)::int from feishu_outbox') };
await mode(LATE, 'online', '2026-12-10');
eq({ kind: await val('select count(*)::int from director_task'), todo: await val('select count(*)::int from task'), out: await val('select count(*)::int from feishu_outbox') }, before, '换成只在线上不派待办、不发通知');
await no(ONLINE, FIN, "select decide_resource_request($1,'approve')", [r1]);
ok(await status(r1) !== 'approved', '没批成');
await no(ONLINE, FIN, 'select fulfil_resource_request($1)', [r3]);
await no(ONLINE, acct(LATE), "select save_resource_request($1,'asset',null,$2,1,null,'改一下')", [r1, LP]);
eq((await as(FIN, 'select device_off from api.resource_request where id = any($1) order by device_off', [[r1, r2, r3]])).map((x) => x.device_off), ['online', 'online', null], '在办的两笔写明原因，已发的不写');
const kept = (await as(FIN, 'select returned_on, device_off from api.allocation where request_id=$1', [r2]))[0];
eq([kept.returned_on, kept.device_off], [null, 'online'], '已在用的记录不改，台账上标出来');
const card = (await as(BOSS, 'select person_card($1) c', [person(LATE)]))[0].c;
eq(card.assets.map((a) => a.public), [true], '换参与方式的单子里认得出公共设备');
// 一键分发：线上的排在前面，跳过，后面的照发
const r4 = await ask(BOTH, LP); await decide(r4);
eq((await as(FIN, 'select id, device_off from api.resource_waiting where resource_id=$1 order by decided_at', [SCREEN])).map((x) => [x.id, x.device_off]), [[r3, 'online'], [r4, null]], '待分发里写明谁不能领');
eq(await av(FIN, 'select fulfil_waiting($1)', [SCREEN]), 1, '跳过不能领的，后面的照发');
eq([await status(r3), await status(r4)], ['approved', 'fulfilled'], '跳过的留着');
await as(FIN, "select decide_resource_request($1,'reject',null,'只在线上')", [r3]); await as(acct(LATE), "select decide_resource_request($1,'withdraw')", [r1]);
eq([await status(r3), await status(r1)], ['rejected', 'withdrawn'], '驳回、撤回照旧');
await as(FIN, 'select return_allocation(id) from api.allocation where request_id=$1', [r2]);
eq((await as(FIN, 'select device_off from api.allocation where request_id=$1', [r2]))[0].device_off, null, '归还后不再标');
// 明天起转回线下，明天才能领
today = '2026-12-11'; await mode(LATE, 'both', '2026-12-11'); ok(await ask(LATE, LP), '转回来当天又能领');

// ---------- 三、不受影响的 ----------
for (const i of [ON, BLANK]) {
  for (const [l, kind] of [[LA, 'api'], [LT, 'asset']]) {
    const r = await ask(i, l, kind); if (await status(r) === 'pending') await as(BOSS, "select decide_resource_request($1,'review')", [r]);
    await decide(r); await as(FIN, 'select fulfil_resource_request($1)', [r]);
    eq(await status(r), 'fulfilled', `${NAMES[i]}：${kind === 'api' ? '接口额度' : '课题自己买的设备'}照领`);
  }
  await as(FIN, 'select allocate_resource($1,$2,10)', [API, acct(i)]); await as(FIN, 'select allocate_resource($1,$2,1)', [OWN, acct(i)]).catch((e) => { assert.match(e.message, /库存/); }); n++;
}
eq((await as(FIN, 'select count(*)::int c from api.allocation where device_off is not null'))[0].c, 0, '课题的设备和接口额度不标');
// 同一种既有中心的又有课题的：出资课题的人用的算课题的，别人用的算公共的
await q("insert into resource_stock(resource_id,qty,received_on,created_by,source) values($1,3,$2,$3,'opening')", [OWN, today, FIN]); await q('update resource set total=20 where id=$1', [OWN]);
await as(FIN, 'select allocate_resource($1,$2,1)', [OWN, acct(ON)]); n++;
await q('update project_member set left_on=$2 where person_id=$1', [person(ON), today]);
await no(ONLINE, FIN, 'select allocate_resource($1,$2,1)', [OWN, acct(ON)]);

// ---------- 四、离开 ----------
const heldBefore = await val('select count(*)::int from resource_allocation where user_id=$1 and returned_on is null', [acct(OFF)]);
ok(heldBefore > 0, '离开前名下有设备');
await as(BOSS, "select register_leave($1,$2,'voluntary','虚构原因')", [person(OFF), today]);
await as(BOSS, 'select decide_center($1,true)', [await val("select id from center_decision where ref_id=$1 and status='open'", [person(OFF)])]);
const x = await one('select id, state, revision from hr_exit where person_id=$1', [person(OFF)]); if ((await val('select status from person where id=$1', [person(OFF)])) !== 'left') await as(BOSS, 'select hr_execute_person_exit($1,$2)', [x.id, x.revision]).catch((e) => assert.match(e.message, /接口额度|已/));
eq(await val("select count(*)::int from leave_action where person_id=$1 and kind='asset'", [person(OFF)]), heldBefore, '离开时照旧一件一行收');
eq([await val('select count(*)::int from resource_allocation where user_id=$1 and returned_on is null', [acct(OFF)]), await val('select device_state($1)', [acct(OFF)])], [0, 'left'], '离开时名下的照旧登记归还，结果是已离开');
await no(/停用|已离开/, FIN, 'select allocate_resource($1,$2,1)', [SCREEN, acct(OFF)]);

// ---------- 五、重跑一遍结果不变 ----------
const snap = () => q("select p.oid::regprocedure::text f, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.prokind='f' and p.proname in ('save_resource_request','decide_resource_request','fulfil_resource_request','fulfil_waiting','allocate_resource','person_card') order by 1");
const s0 = await snap(); for (const f of files.filter((x) => x.slice(0, 4) === '0738')) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8')); eq(await snap(), s0, '重跑不变');
console.log(`公共设备线下领用：${n} 项通过`); process.exit(0);
