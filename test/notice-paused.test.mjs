// 通知总开关（0669）：打开后两条道都不取、不报失败；满 24 小时作废；关掉后只发近 24 小时的
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (s, p = []) => (await db.query(s, p)).rows;
const set = (v) => q("update path_param set value = $1::jsonb where key = 'notice_paused'", [v]);
const add = async (lane, age = '0 hours') => (await q("insert into feishu_outbox(target, payload, lane, created_at) values('assist', jsonb_build_object('text','虚构通知'||random()), $1, now() - $2::interval) returning id", [lane, age]))[0].id;
const take = async () => [...await q('select msg_id from outbox_take(20)'), ...await q("select msg_id from outbox_take_lane('daily',30)")].map((r) => Number(r.msg_id));
const st = async (id) => (await q('select status from feishu_outbox where id=$1', [id]))[0].status;
await q("select set_config('fp.level','system:urgent',false)");   // 0781：没标级别的只留记录；这里测总开关
await take();
await set('true');
const a = await add('normal'), b = await add('daily'), old = await add('normal', '25 hours');
assert.deepEqual(await take(), []);
assert.deepEqual([await st(a), await st(b), await st(old)], ['queued', 'queued', 'failed']);
const n0 = (await q('select count(*)::int c from feishu_outbox'))[0].c;
assert.equal((await q('select outbox_alert_tick() v'))[0].v, 0);
assert.equal((await q('select count(*)::int c from feishu_outbox'))[0].c, n0, '暂停时不产生失败提醒');
await set('false');
assert.deepEqual((await take()).sort((x, y) => x - y), [Number(a), Number(b)].sort((x, y) => x - y));
assert.equal((await q('select outbox_alert_tick() v'))[0].v, 0, '暂停期间作废的恢复后不报失败');
console.log('notice-paused ok');
