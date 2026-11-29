// 集群用户名自动同步与集群账号自动申请（0250）。只用虚构人员和虚构用户名。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, seq = 0;
const user = async (name, email = null, role = 'member') => (await q('insert into app_user(name,role,email,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, email, `demo-open-${++seq}`]))[0].id;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-29',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const acc = async (uid) => (await q('select username, status, source from cluster_account where user_id = $1', [uid]))[0];
const report = (uid, users) => call(uid, 'select report_cluster_users($1::text::jsonb) r', [JSON.stringify(users)]).then((r) => r[0].r);
const key = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemoDemoDemoDemoDemoDemoDemoDemoDemoDemo demo@example';

const sync = await user('虚构同步');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='cluster'", [sync]);
const byMail = await user('虚构邮箱', 'mail@example.com'), byName = await user('虚构姓名'), twinA = await user('虚构同名'), twinB = await user('虚构同名');
const self = await user('虚构自登'), gone = await user('虚构离开'), applicant = await user('虚构申请'), pending = await user('虚构待确认');
for (const [u, st] of [[byMail, 'active'], [byName, 'active'], [self, 'active'], [gone, 'active'], [applicant, 'offroll'], [pending, 'pending']])
  await q('insert into person(name,user_id,status) select name,id,$2 from app_user where id=$1', [u, st]);
// 已核对过的账号，后面会从集群上消失
await q("insert into cluster_account(user_id,username,status) values($1,'demo_gone','ok')", [gone]);
// 本人先登记、待核对
await call(self, "select set_cluster_account('demo_self')");
assert.equal((await acc(self)).status, 'pending'); n++;

// 只有集群同步能上报；格式不对整份不生效
await raises(/cluster.sync/, () => report(self, [{ username: 'x', assoc: true }]));
await raises(/assoc/, () => report(sync, [{ username: 'demo_a' }]));
await raises(/重复/, () => report(sync, [{ username: 'demo_a', assoc: true }, { username: 'DEMO_A', assoc: true }]));
await raises(/用户名有误/, () => report(sync, [{ username: '1bad', assoc: true }]));

const r = await report(sync, [
  { username: 'demo_self', assoc: true },
  { username: 'demo_mail', assoc: true, email: 'MAIL@example.com', name: '不一样的名字' },
  { username: 'demo_name', assoc: true, name: '虚构姓名' },
  { username: 'demo_twin', assoc: true, name: '虚构同名' },
  { username: 'demo_noassoc', assoc: false, name: '虚构申请' },
]);
assert.deepEqual([r.verified, r.revoked, r.matched], [1, 1, 2]); n++;
assert.deepEqual(await acc(self), { username: 'demo_self', status: 'ok', source: 'self' }); n++;
assert.deepEqual(await acc(byMail), { username: 'demo_mail', status: 'ok', source: 'auto' }); n++;
assert.deepEqual(await acc(byName), { username: 'demo_name', status: 'ok', source: 'auto' }); n++;
assert.equal(await acc(twinA), undefined); assert.equal(await acc(twinB), undefined); n++;          // 同名不对
assert.equal(await acc(applicant), undefined); n++;                                                  // 没有关联不对
assert.equal((await acc(gone)).status, 'bad'); n++;
// 上报里的姓名、邮箱不存
assert.deepEqual(Object.keys((await q('select * from cluster_user_seen limit 1'))[0]).sort(), ['has_assoc', 'reported_at', 'username']); n++;
// 通知了自动对应的人和失效的人
assert.ok((await q('select count(*)::int c from feishu_outbox'))[0].c >= 3); n++;
// 再报一次不变，不重复通知
const before = (await q('select count(*)::int c from feishu_outbox'))[0].c;
await report(sync, [{ username: 'demo_self', assoc: true }, { username: 'demo_mail', assoc: true }, { username: 'demo_name', assoc: true }, { username: 'demo_twin', assoc: true }, { username: 'demo_noassoc', assoc: false }]);
assert.equal((await q('select count(*)::int c from feishu_outbox'))[0].c, before); n++;
// 清单已上报后，本人登记集群上没有的用户名不收；有关联的当即通过
await raises(/集群上没有这个用户/, () => call(twinA, "select set_cluster_account('demo_nobody')"));
await call(twinA, "select set_cluster_account('demo_twin')");
assert.equal((await acc(twinA)).status, 'ok'); n++;

// ---------- 申请集群账号 ----------
const req = (uid, name, k = key) => call(uid, 'select request_cluster_account($1,$2) id', [name, k]).then((x) => x[0].id);
await raises(/在岗或非编/, () => req(pending, 'demo_new'));
await raises(/不必再申请/, () => req(byMail, 'demo_new'));
await raises(/已被占用/, () => req(applicant, 'demo_noassoc'));
await raises(/系统保留/, () => req(applicant, 'root'));
await raises(/公钥格式/, () => req(applicant, 'demo_new', '-----BEGIN OPENSSH PRIVATE KEY-----'));
const id = await req(applicant, 'Demo_New');
await raises(/待开通/, () => req(applicant, 'demo_new2'));
// 本人看得到自己的，旁人看不到；集群同步看全部
assert.equal((await as(applicant, () => q('select * from api.cluster_request'))).length, 1); n++;
assert.equal((await as(byName, () => q('select * from api.cluster_request'))).length, 0); n++;
assert.equal((await as(sync, () => q('select username from api.cluster_request')))[0].username, 'demo_new'); n++;
// 只有集群同步能报回；没开通须写原因
await raises(/cluster.sync/, () => call(applicant, 'select finish_cluster_request($1,true,null)', [id]));
await raises(/原因/, () => call(sync, 'select finish_cluster_request($1,false,null)', [id]));
await call(sync, "select finish_cluster_request($1,false,'虚构：公钥无效')", [id]);
assert.equal((await q('select status from cluster_request where id=$1', [id]))[0].status, 'failed'); n++;
// 重新申请，撤回，再申请；开通后登记生效
const id2 = await req(applicant, 'demo_new');
await call(applicant, 'select cancel_cluster_request($1)', [id2]);
await raises(/没有你的/, () => call(applicant, 'select cancel_cluster_request($1)', [id2]));
const id3 = await req(applicant, 'demo_new');
await call(sync, 'select finish_cluster_request($1,true,null)', [id3]);
assert.deepEqual(await acc(applicant), { username: 'demo_new', status: 'ok', source: 'request' }); n++;
await raises(/没有这份/, () => call(sync, 'select finish_cluster_request($1,true,null)', [id3]));
// 同步时清单里出现了申请的用户，也视同开通
await q("delete from cluster_account where user_id=$1", [applicant]);
const id4 = await req(applicant, 'demo_new4');
await report(sync, [{ username: 'demo_self', assoc: true }, { username: 'demo_new4', assoc: true }]);
assert.equal((await q('select status from cluster_request where id=$1', [id4]))[0].status, 'done'); n++;
assert.equal((await acc(applicant)).source, 'request'); n++;
// 内部函数不对外
await raises(/permission denied/, () => call(applicant, 'select cluster_request_done($1)', [id4]));

// 清单疑似不完整的，整份不生效
for (let i = 0; i < 6; i++) { const u = await user('虚构批量' + i); await q("insert into cluster_account(user_id,username,status) values($1,$2,'ok')", [u, 'demo_bulk' + i]); }
await raises(/不完整/, () => report(sync, [{ username: 'demo_new4', assoc: true }]));
assert.equal((await q("select count(*)::int c from cluster_account where username like 'demo_bulk%' and status='ok'"))[0].c, 6); n++;

console.log(`cluster account: ${n} assertions passed`); await db.close();
