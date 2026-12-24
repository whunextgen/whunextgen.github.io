// 助理轮转暂停（0667）：不派、不计时、不提醒、不能改派、未表决的免岗议题撤回；关掉后照旧。只用虚构人员
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (s, p = []) => (await db.query(s, p)).rows;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const call = (uid, s, p = []) => as(uid, () => q(s, p));
const user = async (name, role = 'member') => {
  const id = (await q("insert into app_user(name, role, feishu_open_id) values($1,$2,'demo-open-'||md5($1)) returning id", [name, role]))[0].id;
  await q("insert into person(name, user_id, status) values($1,$2,'active')", [name, id]); return id;
};
const D = await user('虚构中心负责人', 'director'), A = await user('虚构助理甲'), M = await user('虚构提交人');
await q("insert into github_account(user_id, login, confirmed_at) values($1,'fake-a',now())", [A]);
await call(D, 'select assist_post_add($1, null)', [A]);
const issue = (no) => q("insert into gh_issue(number, title, state, assignee, created_at) values($1,'虚构议题','open','fake-a',now())", [no]);
const live = async (no) => (await q('select count(*)::int c from assist_item where issue=$1 and ended is null and finished_at is null', [no]))[0].c;
const fb = async (b) => (await q("insert into feedback(user_id, body, page) values($1,$2,'#/budget') returning id", [M, b]))[0].id;
const own = async (id) => (await q('select owner_id, owner_via from feedback where id=$1', [id]))[0];
const set = (v) => call(D, "select set_rule_param('assist_paused', $1::jsonb)", [v]);

assert.equal((await q('select assist_paused() v'))[0].v, false, '默认不暂停');
await set('true');
assert.equal((await q('select assist_paused() v'))[0].v, true);
const f1 = await fb('虚构反馈一'); await call(null, 'select * from feedback_todo()');
assert.deepEqual(await own(f1), { owner_id: null, owner_via: 'fallback' });
await issue(601); await q('select assist_assign_sync(601)'); assert.equal(await live(601), 0, '暂停时指派不计时');
await assert.rejects(() => call(D, 'select assist_reassign(601, $1)', [A]), /已暂停/);

await set('false');
await q('select assist_assign_sync(601)'); assert.equal(await live(601), 1, '恢复后照旧计时');
const f2 = await fb('虚构反馈二'); await call(null, 'select * from feedback_todo()');
assert.deepEqual(await own(f2), { owner_id: A, owner_via: 'rotation' });
await q("update path_param set value = to_jsonb(now() - interval '30 days') where key = 'assist_review_from'");
await q("update assist_item set started_at = now() - interval '20 days' where issue = 601");
await call(null, 'select assist_check_tick()');
const st = async () => (await q("select status, note from center_decision where kind='assist_removal'"));
assert.equal((await st()).length, 1); assert.equal((await st())[0].status, 'open');

await set('true');
await call(null, 'select assist_check_tick()');
assert.equal((await st())[0].status, 'withdrawn'); assert.match((await st())[0].note, /已暂停/);
await call(null, 'select assist_check_tick()'); assert.equal((await st()).length, 1, '暂停时不再提出');
assert.equal((await call(null, 'select assist_remind_tick() v'))[0].v, 0);
assert.equal((await q('select assist_github_tick() v'))[0].v, 0);
await q("update gh_issue set assignee = null where number = 601"); await q('select assist_assign_sync(601)');
assert.equal(await live(601), 0, '取消指派即结束计时');
console.log('assist-pause ok');
