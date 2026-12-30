// 私信一律用 union_id（0263）：取件时按收件人重新定目标；群消息不动；中心负责人看得到只有别的应用 open_id 的成员。只用虚构编号
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const D = (await q("insert into app_user(name,role,feishu_open_id,feishu_union_id) values('虚构主任','director','ou_otherappdirector','on_uniondirector01') returning id"))[0].id;
const A = (await q("insert into app_user(name,feishu_open_id) values('虚构甲','ou_otherappmembera') returning id"))[0].id;    // 入队时还没有 union_id
const B = (await q("insert into app_user(name,feishu_open_id) values('虚构乙','ou_otherappmemberb') returning id"))[0].id;    // 一直没有 union_id
const C = (await q("insert into app_user(name,feishu_open_id,feishu_union_id) values('虚构丙','ou_otherappmemberc','on_unionmemberc01') returning id"))[0].id;

await q("select set_config('fp.level','system:urgent',false)");   // 0790：没标级别的只留记录；这里测的是发送通道，直接写的通知都按马上发
// 入队都先取 union_id（各处原来如此）
await q("select set_config('app.uid',$1,false)", [D]); await q("select notify_user($1, '虚构通知：甲')", [A]);
await q("select set_config('app.uid',$1,false)", [D]); await q("select notify_user($1, '虚构通知：乙')", [B]);
await q("select set_config('app.uid',$1,false)", [D]); await q("select notify_user($1, '虚构通知：丙')", [C]);
await q("insert into feishu_outbox(target,payload) values ('assist','{\"text\":\"虚构群消息\"}'),('oc_democogchatxx','{\"text\":\"虚构研讨会群\"}')");
let rows = await q('select target, user_id from feishu_outbox order by id');
assert.deepEqual(rows.map((r) => r.target), ['ou_otherappmembera', 'ou_otherappmemberb', 'on_unionmemberc01', 'assist', 'oc_democogchatxx']); n++;
// 甲重新登录、补上了 union_id；取件时已在队里的那条改用 union_id；乙没有 union_id 的仍是 open_id；群消息不动
await q("update app_user set feishu_union_id = 'on_unionmembera01' where id = $1", [A]);
const taken = await call(null, 'select msg_id, target_id from outbox_take(20)');
assert.deepEqual(taken.map((r) => r.target_id), ['on_unionmembera01', 'ou_otherappmemberb', 'on_unionmemberc01', 'assist', 'oc_democogchatxx']); n++;
// 中心负责人看：只有别的应用 open_id 的在岗成员
assert.equal((await call(A, 'select * from api.feishu_id_health')).length, 0); n++;
let h = (await call(D, 'select * from api.feishu_id_health'))[0];
assert.deepEqual([h.open_id_only, h.open_id_only_names, h.cross_app_failed], [1, ['虚构乙'], 0]); n++;
// 飞书报 99992361：接口层记为失败并写明原因，不再重试
const bRow = taken.find((r) => r.target_id === 'ou_otherappmemberb').msg_id;
await call(null, "select outbox_fail($1, '这位成员的飞书编号来自别的应用，须重新登录一次正则（飞书返回 99992361：open_id cross app）')", [bRow]);
assert.equal((await q('select status from feishu_outbox where id = $1', [bRow]))[0].status, 'failed'); n++;
h = (await call(D, 'select * from api.feishu_id_health'))[0];
assert.equal(h.cross_app_failed, 1); n++;
// 每天 9:00 的合并消息同样走 union_id
await q("select set_config('app.uid','',false), set_config('fp.level','task:info',false), set_config('app.now','2026-12-05T08:05:00+08',false)");
for (const u of [A, B, C, D]) await q("select notify_sys($1, '虚构进展')", [u]);
await q("select set_config('app.today','2026-12-05',false), set_config('app.now','2026-12-05T09:05:00+08',false)");
await call(null, 'select daily_card_tick()');
rows = await q("select o.target from feishu_outbox o where o.payload ? 'digest' order by o.target");
assert.deepEqual(rows.map((r) => r.target), ['on_uniondirector01', 'on_unionmembera01', 'on_unionmemberc01', 'ou_otherappmemberb']); n++;
console.log(`outbox-union-id: ${n} assertions passed`);
