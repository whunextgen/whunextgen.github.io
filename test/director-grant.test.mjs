// 中心负责人授权正则以其身份管理中心日历和会议妙记（0255）：只存密文、按版本号原子换新、失效通知一次、只由本人办理、授权后重排日历待办。
// 令牌一律是虚构的密文样子（v1. 开头），数据库不解密
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-30',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const D = (await q("insert into app_user(name,role,feishu_open_id,feishu_union_id) values('虚构主任','director','demo-open-d','demo-union-d') returning id"))[0].id;
const D2 = (await q("insert into app_user(name,role,feishu_open_id) values('虚构副主任','director','demo-open-d2') returning id"))[0].id;
const M = (await q("insert into app_user(name,role,feishu_open_id) values('虚构成员','member','demo-open-m') returning id"))[0].id;
const set = (uid, union, refresh = 'v1.r1.x', access = 'v1.a1.x') => call(uid, "select director_grant_set($1,null,'虚构主任','offline_access calendar:calendar',$2,$3,now()+interval '2 hours',now()+interval '7 days')", [union, refresh, access]);

// 写不进中心日历而失败的待办，迁移时和授权后都重新排队
const s = (await q("insert into meeting_session(kind,held_on,minutes) values('lecture','2026-12-31',60) returning id"))[0].id;
await q("insert into calendar_job(session_id,act,status,attempts,last_error) values($1,'delete','failed',5,'飞书返回 191002：no calendar access_role')", [s]);

// 只有中心负责人本人、用本人的飞书账号授权；没有续期令牌的不收
await raises(/中心负责人本人/, () => set(M, 'demo-union-d'));
await raises(/本人的飞书账号/, () => set(D, 'demo-union-other'));
await raises(/续期/, () => set(D, 'demo-union-d', 'plain-refresh-token'));
await set(D, 'demo-union-d');
assert.equal((await q("select status, attempts from calendar_job where session_id=$1", [s]))[0].status, 'queued'); n++;
// 视图只给中心负责人看，不含令牌
assert.equal((await call(M, 'select * from api.director_grant')).length, 0); n++;
const v = (await call(D, 'select * from api.director_grant'))[0];
assert.equal(v.status, 'active'); assert.ok(!('refresh_cipher' in v) && !('access_cipher' in v)); n++;
assert.equal((await call(D2, 'select * from api.director_grant')).length, 1); n++;           // 另一位中心负责人看得到，但不能代授权
await raises(/本人的飞书账号/, () => set(D2, 'demo-union-d'));
// 定时任务以外的角色取不到密文
await raises(/当前角色/, () => call(D, 'select * from director_grant_get()'));
let g = (await call(null, 'select * from director_grant_get()'))[0];
assert.equal(g.refresh_cipher, 'v1.r1.x'); n++;

// 换新：版本号对得上才写；同时跑的另一轮拿旧版本号的作废
assert.equal((await call(null, "select director_grant_refreshed($1,'v1.r2.x','v1.a2.x',now()+interval '2 hours',now()+interval '7 days') ok", [g.version]))[0].ok, true); n++;
assert.equal((await call(null, "select director_grant_refreshed($1,'v1.r3.x','v1.a3.x',now()+interval '2 hours',now()+interval '7 days') ok", [g.version]))[0].ok, false); n++;
g = (await call(null, 'select * from director_grant_get()'))[0];
assert.equal(g.refresh_cipher, 'v1.r2.x'); n++;
// 换新失败：一时的错误只记原因；授权失效的标为失效，通知中心负责人一次
await call(null, "select director_grant_failed($1,'飞书返回 -1：网络错误',false)", [g.version]);
assert.equal((await call(D, 'select status, last_error from api.director_grant'))[0].status, 'active'); n++;
const before = (await q('select count(*)::int c from feishu_outbox'))[0].c;
await call(null, "select director_grant_failed($1,'飞书返回 20064：refresh token revoked',true)", [g.version]);
await call(null, "select director_grant_failed($1,'飞书返回 20064：refresh token revoked',true)", [g.version]);
assert.equal((await call(D, 'select status from api.director_grant'))[0].status, 'error'); n++;
const sent = await q('select target, payload from feishu_outbox order by id offset $1', [before]);
assert.equal(sent.length, 1); assert.equal(sent[0].target, 'demo-union-d'); assert.match(sent[0].payload.text, /^中心日历和会议妙记的授权失效了/); assert.equal(sent[0].payload.url, '#/iterate'); n++;
// 失效后不再换新
assert.equal((await call(null, "select director_grant_refreshed($1,'v1.r4.x','v1.a4.x',now(),now()) ok", [g.version]))[0].ok, false); n++;
// 重新授权恢复；撤销只由中心负责人，撤销后密文清空
await set(D, 'demo-union-d', 'v1.r5.x', 'v1.a5.x');
assert.equal((await call(D, 'select status, last_error from api.director_grant'))[0].status, 'active'); n++;
await raises(/中心负责人本人/, () => call(M, 'select director_grant_revoke()'));
await call(D, 'select director_grant_revoke()');
g = (await call(null, 'select * from director_grant_get()'))[0];
assert.deepEqual([g.status, g.refresh_cipher, g.access_cipher], ['revoked', null, null]); n++;
// 审计记授权、撤销，不记密文
const au = await q("select detail from audit_log where entity = 'feishu_user_grant'");
assert.ok(au.length >= 3 && au.every((x) => !JSON.stringify(x.detail).includes('v1.'))); n++;
console.log(`director-grant: ${n} assertions passed`);
