// 关键通知（0644）：中心负责人发 → 全员群 @所有人一条、每人私信一条，都定在下一个北京时间 9 点；网页弹出、我已知晓；
// 满 24 小时没知晓的每天 9 点再私信；中心负责人看已知晓几人、谁没知晓。本人研究单元的状态条（api.my_unit_alert）三种情形；
// 停滞私信发给负责人和名单上的全部成员。只用虚构人员。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2026-11-23'::date) where key = 'daily_from'");
await db.exec("update path_param set value = to_jsonb('2026-12-07'::date) where key = 'progress_dual_from'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0, hashN = 0;
let NOW = '2026-12-17T10:00:00+08:00';
const today = () => NOW.slice(0, 10);
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', today(), NOW]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = (sql, p = []) => as(null, () => q(sql, p));
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
const raises = async (re, fn, msg) => { try { await fn(); assert.fail('no error: ' + msg); } catch (e) { assert.match(e.message, re, msg); n++; } };
const at = (iso) => new Date(iso).toISOString();
const user = async (name, { role = 'member', person = true, feishu = true, rank = 'intern' } = {}) => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, feishu ? `demo-kn-${++seq}` : null])).id;
  if (person) await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
await ctx(null);

const D = await user('虚构中心负责人', { role: 'director', rank: 'director' });
const A = await user('虚构成员甲', { rank: 'researcher' }), B = await user('虚构成员乙', { rank: 'assistant' });
const X = await user('虚构无飞书', { feishu: false });
const bot = await user('虚构同步程序', { person: false });
const gone = await user('虚构已停用'); await q('update app_user set active=false where id=$1', [gone]);
const outbox = (id) => q("select target, user_id, next_at, payload from feishu_outbox where obj_kind='key_notice' and obj_id=$1 order by id", [id]);

// ---------- 一、发 ----------
await raises(/由中心负责人发/, () => call(A, "select create_key_notice('标题','正文')"), '成员不能发');
await raises(/请写正文/, () => call(D, "select create_key_notice('标题','  ')"), '正文不能空');
const k1 = (await call(D, "select create_key_notice('研究单元推进：三项缺一即停滞','一期算推进，三项都要有。') id"))[0].id;
const nt = await one('select * from key_notice where id=$1', [k1]);
eq([nt.audience, at(nt.publish_at)], ['all', at('2026-12-18T09:00:00+08:00')], '10 点发的：定在明天 9 点（北京时间）');
const rcpt = (await q('select user_id from key_notice_to where notice_id=$1', [k1])).map((r) => r.user_id).sort();
eq(rcpt, [D, A, B, X].sort(), '收件人是全部在职成员：不含没有人员档案的程序账号和停用账号');
let ob = await outbox(k1);
const grp = ob.filter((o) => o.target === 'group');
eq(grp.length, 1, '群里一条');
eq([grp[0].payload.all, grp[0].payload.kind, at(grp[0].next_at)], [true, 'post', at('2026-12-18T09:00:00+08:00')], '群消息 @所有人，9 点发');
ok(/^【关键通知】研究单元推进：三项缺一即停滞\n一期算推进/.test(grp[0].payload.text), '群消息带标题和正文');
const dms = ob.filter((o) => o.target !== 'group');
eq(dms.map((o) => o.user_id).sort(), [D, A, B].sort(), '每人一条私信（没有飞书身份的不发）');
ok(dms.every((o) => at(o.next_at) === at('2026-12-18T09:00:00+08:00')), '私信也是 9 点发');
ok(dms.every((o) => /点「我已知晓」。$/.test(o.payload.text)), '私信末尾请点我已知晓（不接收回复由卡片统一加）');

// 9 点前发的：当天 9 点；正好 9 点的：第二天
NOW = '2026-12-17T08:59:00+08:00';
eq(at((await one('select key_notice_slot($1::timestamptz) s', [NOW])).s), at('2026-12-17T09:00:00+08:00'), '9 点前：当天 9 点');
eq(at((await one("select key_notice_slot('2026-12-17T09:00:00+08:00'::timestamptz) s")).s), at('2026-12-18T09:00:00+08:00'), '9 点整：第二天 9 点');
const k3 = (await call(D, 'select create_key_notice($1,$2,null,$3) id', ['署名', '以联席会议名义', '联席会议']))[0].id;
eq((await one("select payload->>'by' b from feishu_outbox where obj_id = $1 and target = 'group'", [k3])).b, '联席会议', '署名写进群消息');
await q('delete from feishu_outbox where obj_id = $1', [k3]); await q('delete from key_notice where id = $1', [k3]);
const k2 = (await call(D, 'select create_key_notice($1,$2,$3) id', ['只发两人', '指定的人', `{${A},${B}}`]))[0].id;
ob = await outbox(k2);
eq([ob.length, ob.some((o) => o.target === 'group'), at(ob[0].next_at)], [2, false, at('2026-12-17T09:00:00+08:00')], '指定的人：只发私信、不发群，当天 9 点');
await raises(/停用/, () => call(D, 'select create_key_notice($1,$2,$3)', ['x', 'y', `{${gone}}`]), '不能发给停用账号');

// ---------- 二、网页弹出与我已知晓 ----------
NOW = '2026-12-17T08:59:30+08:00';
eq((await call(A, 'select id from api.my_key_notice')).length, 0, '9 点前不弹');
await raises(/没有发给你/, () => call(A, 'select ack_key_notice($1)', [k2]), '没到时刻不能点');
NOW = '2026-12-18T09:30:00+08:00';
eq((await call(A, 'select id from api.my_key_notice')).map((r) => r.id), [k2, k1], '一次一条，先发的在前');
await call(A, 'select ack_key_notice($1)', [k2]);
await call(A, 'select ack_key_notice($1)', [k2]);
eq((await call(A, 'select id from api.my_key_notice')).map((r) => r.id), [k1], '点了就不再弹；重复点无妨');
await call(A, 'select ack_key_notice($1)', [k1]);
eq((await call(A, 'select id from api.my_key_notice')).length, 0, '都知晓了');
await raises(/没有发给你/, () => call(bot, 'select ack_key_notice($1)', [k1]), '不在名单上的不能点');
eq((await call(B, 'select title, created_by_name from api.my_key_notice where id=$1', [k1]))[0], { title: '研究单元推进：三项缺一即停滞', created_by_name: '虚构中心负责人' }, '本人看到标题和发出人');

// ---------- 三、提醒 ----------
// 发件箱按真实时间 10 分钟内同文去重；测试里日子是假的，每轮提醒前把已有的发件记录挪到一天前
const tick = async () => { await q("update feishu_outbox set created_at = created_at - interval '1 day'"); return (await sys('select key_notice_tick() k'))[0].k; };
const reminders = async () => (await q("select user_id, next_at, payload from feishu_outbox where obj_kind='key_notice' and payload->>'text' like '%还没点%' order by id"));
eq(await tick(), 1, 'k1 不满 24 小时不提醒；k2（昨天 9 点发）乙没知晓，提醒一次');
NOW = '2026-12-19T09:05:00+08:00';
eq(await tick(), 3, '满 24 小时后的 9 点：k1 的乙和负责人、k2 的乙');
eq(await tick(), 0, '同一天再跑不重复');
let rm = await reminders();
eq(rm.map((r) => r.user_id).sort(), [B, D, B, B].sort(), '提醒发给没知晓的（甲已知晓，没飞书身份的不发）');
eq(rm.map((r) => at(r.next_at)), [at('2026-12-18T09:00:00+08:00'), ...Array(3).fill(at('2026-12-19T09:00:00+08:00'))], '提醒定在当天 9 点');
ok(rm.every((r) => /「.+」你还没点「我已知晓」/.test(r.payload.text)), '提醒的写法');
eq(await tick(), 0, '同一天不重复');
NOW = '2026-12-19T13:00:00+08:00';
eq(await tick(), 0, '9 点那一轮以外不发');
NOW = '2026-12-20T08:30:00+08:00';
eq(await tick(), 0, '9 点前不发');
NOW = '2026-12-20T09:01:00+08:00';
await call(B, 'select ack_key_notice($1)', [k2]);
eq(await tick(), 2, '第二天 9 点再提醒；已知晓的不再提醒');
eq((await one('select dms from key_notice_to where notice_id=$1 and user_id=$2', [k1, B])).dms, 3, '乙在 k1 上已私信 3 次（发出 1 次、提醒 2 次）');
await raises(/当前角色不能/, () => call(D, 'select key_notice_tick()'), '成员不能直接调');
ok((await one("select 'key_notice_tick' = any (cron_sql_steps()) a")).a, '挂进定时任务的步骤');
eq((await one("select bj_hour from cron_slot where name='key_notice_tick'")).bj_hour, 9, '日任务：北京时间 9 点那一轮');
eq((await sys("select cron_tick_one('key_notice_tick') r"))[0].r.ok, true, 'cron_tick_one 能办这一步');

// ---------- 四、中心负责人看 ----------
const list = await call(D, 'select id, total, acked, published from api.key_notice where id=$1', [k1]);
eq([list[0].total, list[0].acked, list[0].published], [4, 1, true], '已知晓 1 / 4');
const un = await call(D, 'select user_id, name, rank_label, dms from api.key_notice_unacked where notice_id=$1 order by name', [k1]);
eq(un.map((r) => [r.name, r.dms]).sort(), [['虚构中心负责人', 3], ['虚构成员乙', 3], ['虚构无飞书', 0]].sort(), '没知晓的人和私信次数');
eq(un.find((r) => r.user_id === B).rank_label, 'Assistant（RA）', '带身份');
eq((await call(A, 'select id from api.key_notice')).length, 0, '成员看不到');
eq((await call(A, 'select user_id from api.key_notice_unacked')).length, 0, '成员看不到名单');

// ---------- 五、状态条 ----------
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-KN','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const P = await user('虚构负责人'), M = await user('虚构名单成员'), L = await user('虚构已离开成员');
const unit = async (code) => {
  const id = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at,aldine_project_id) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-01','2026-11-01',$4) returning id",
    [code, P, topic, code.toLowerCase().replace(/[^a-z0-9]/g, '')])).id;
  await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-10-01')", [id, M]);
  await q("insert into project_member(project_id,user_id,joined_on,left_on) values($1,$2,'2026-10-01','2026-11-30')", [id, L]);
  return id;
};
const bw = (u, per) => q("insert into biweekly_report(project_id,period_start,stage,question,done,changed_judgment,division,next_plan,submitted_by) values($1,$2,'idea','问','做','变','分','下',$3) on conflict do nothing", [u, per, P]);
const commit = (u, isoAt) => q("insert into aldine_commit_seen(unit_id,hash,aldine,committed_at,author) select $1,$2,aldine_project_id,$3,'虚构负责人' from project where id = $1", [u, (++hashN).toString(16).padStart(40, 'e'), isoAt]);
const S = await unit('DEMO-KN-S');                                      // 本期 12-07 双周表没登：停滞
const C = await unit('DEMO-KN-C'); await bw(C, '2026-11-23'); await bw(C, '2026-12-07');   // 登了，没有 Aldine 提交
const G = await unit('DEMO-KN-G'); await bw(G, '2026-11-23'); await bw(G, '2026-12-07'); await commit(G, '2026-12-08T10:00:00+08:00');  // 本期齐了
const R = await unit('DEMO-KN-R'); for (const per of ['2026-11-23', '2026-12-07']) await bw(R, per); await commit(R, '2026-12-08T10:00:00+08:00');

NOW = '2026-12-17T10:00:00+08:00';
let al = await call(M, 'select code, kind, title, hint, missing, days_left, btn, href from api.my_unit_alert');
eq(al.map((r) => [r.code, r.kind]), [['DEMO-KN-S', 'stalled'], ['DEMO-KN-C', 'missing']], '成员看到停滞的、缺项的；齐了的不出');
const aS = al[0], aC = al[1];
eq(aS.title, 'DEMO-KN-S 已停滞：兑换、GPU、API 暂停', '(a) 停滞的写法');
ok(/12-21 登记日登双周表/.test(aS.hint), '(a) 恢复办法：下个登记日');
eq([aS.btn, aS.href], ['去研究单元', `#/unit/${S}`], '(a) 按钮到研究单元');
eq([aC.title, aC.missing, aC.days_left], ['DEMO-KN-C 本期还差 1 项 · 剩 4 天', ['Aldine 提交'], 4], '(c) 本期还差几项、剩几天');
eq((await call(P, 'select code from api.my_unit_alert')).map((r) => r.code), ['DEMO-KN-S', 'DEMO-KN-C'], '负责人也看得到');
eq((await call(L, 'select code from api.my_unit_alert')).length, 0, '已离开的成员看不到');
eq((await call(A, 'select code from api.my_unit_alert')).length, 0, '不在研究单元里的看不到');

NOW = '2026-12-21T10:00:00+08:00';
al = await call(M, 'select code, kind, title, hint, href from api.my_unit_alert');
const aR = al.find((r) => r.code === 'DEMO-KN-R');
eq([aR.kind, aR.title], ['register', '今天是登记日，DEMO-KN-R 双周表只今天能登'], '(b) 登记日没登');
eq(aR.href, `#/unit/${R}/biweekly`, '(b) 按钮直达双周表');
ok(/24:00（北京时间）前不登，明天起停滞/.test(aR.hint), '(b) 说明不登的后果');
eq(al.find((r) => r.code === 'DEMO-KN-S').kind, 'stalled', '停滞的仍按停滞挂');
ok(/今天是登记日/.test(al.find((r) => r.code === 'DEMO-KN-S').hint), '停滞的在登记日提示今天登');
await bw(R, '2026-12-21');
eq((await call(M, "select kind, missing from api.my_unit_alert where code='DEMO-KN-R'"))[0], { kind: 'missing', missing: ['Aldine 提交'] }, '登了以后变成本期还差的项');
await commit(R, '2026-12-21T11:00:00+08:00');
eq((await call(M, "select kind from api.my_unit_alert where code='DEMO-KN-R'")).length, 0, '做齐了状态条消失');

// ---------- 六、停滞私信发给全部成员 ----------
NOW = '2026-12-17T10:00:00+08:00';
const dmTo = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id=$1", [uid])).filter((r) => re.test(r.t ?? '')).length;
const STALL = /「DEMO-KN-S」已停滞：GPU 卡时和 API 额度暂停使用/;
await sys('select unit_pause_sync()');
eq([await dmTo(P, STALL), await dmTo(M, STALL), await dmTo(L, STALL)], [1, 1, 0], '负责人、名单成员各一条；已离开的不发');
await sys('select unit_pause_sync()');
eq([await dmTo(P, STALL), await dmTo(M, STALL)], [1, 1], '状态没变不再发');
// 负责人同时在名单上：只发一条
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-10-01')", [C, P]);
eq((await one('select count(*)::int c from unit_roster_users($1) x', [C])).c, 2, '负责人在名单上也只算一次');

console.log(`key-notice：${n} 条断言通过`);
process.exit(0);
