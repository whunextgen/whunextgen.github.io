// 集群用户名自动同步与集群账号自动申请（0250、0251）。只用虚构人员、虚构邮箱和虚构用户名。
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
const outbox = async () => (await q('select count(*)::int c from feishu_outbox'))[0].c;
const comment = 'demo@example.com';
const body = 'AAAAC3NzaC1lZDI1NTE5AAAAIDemoDemoDemoDemoDemoDemoDemoDemoDemoDemo';
const key = `ssh-ed25519 ${body} ${comment}`;

const sync = await user('虚构同步');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='cluster'", [sync]);
const byMail = await user('虚构邮箱', 'mail@example.com'), byName = await user('虚构姓名'), twinA = await user('虚构同名'), twinB = await user('虚构同名', 'twinb@example.com');
const self = await user('虚构自登', 'self@example.com'), gone = await user('虚构离开'), applicant = await user('虚构申请', 'applicant@example.com'), pending = await user('虚构待确认');
const late = await user('虚构已有', 'late@example.com'), thief = await user('虚构冒认', 'thief@example.com'), wrong = await user('虚构对错', 'wrong@example.com');
const dup = await user('虚构重邮', 'dup@example.com'), reqer = await user('虚构先申请', 'reqer@example.com'), plain = await user('虚构无邮箱登记');
for (const [u, st] of [[byMail, 'active'], [byName, 'active'], [self, 'active'], [gone, 'active'], [applicant, 'offroll'], [pending, 'pending'], [reqer, 'active']])
  await q('insert into person(name,user_id,status) select name,id,$2 from app_user where id=$1', [u, st]);
// 已核对过的账号，后面会从集群上消失；另有一位已有有效登记
await q("insert into cluster_account(user_id,username,status) values($1,'demo_gone','ok')", [gone]);
await q("insert into cluster_account(user_id,username,status) values($1,'demo_old','ok')", [late]);
// 本人先登记、待核对
await call(self, "select set_cluster_account('demo_self')");
assert.equal((await acc(self)).status, 'pending'); n++;
await call(plain, "select set_cluster_account('demo_plain')");

// 只有集群同步能上报；格式不对整份不生效
await raises(/cluster.sync/, () => report(self, [{ username: 'x', assoc: true }]));
await raises(/assoc/, () => report(sync, [{ username: 'demo_a' }]));
await raises(/重复/, () => report(sync, [{ username: 'demo_a', assoc: true }, { username: 'DEMO_A', assoc: true }]));
await raises(/用户名有误/, () => report(sync, [{ username: '1bad', assoc: true }]));

// 待开通的申请，之后验证「自动对应上就作废」
const reqKey = (b) => `ssh-ed25519 ${b}`;
const idReqer = await call(reqer, 'select request_cluster_account($1,$2) id', ['demo_reqer_new', reqKey(body)]).then((x) => x[0].id);

const r = await report(sync, [
  { username: 'demo_self', assoc: true, email: 'SELF@example.com' },
  { username: 'demo_mail', assoc: true, email: 'MAIL@example.com', name: '不一样的名字' },
  { username: 'demo_name', assoc: true, name: '虚构姓名' },                                  // 只有姓名：不对应
  { username: 'demo_twin', assoc: true, name: '虚构同名' },
  { username: 'demo_noassoc', assoc: false, email: 'applicant@example.com' },               // 没有关联：不对应
  { username: 'demo_old', assoc: true },
  { username: 'demo_late', assoc: true, email: 'late@example.com' },                        // 成员已有有效登记：不对应
  { username: 'demo_plain', assoc: true },                                                  // 本人登记、集群上没有邮箱：待集群管理员核对
  { username: 'demo_wrong', assoc: true, email: 'wrong@example.com' },
  { username: 'demo_dup1', assoc: true, email: 'dup@example.com' },                         // 两个用户同一个邮箱：都不对应
  { username: 'demo_dup2', assoc: true, email: 'dup@example.com' },
  { username: 'demo_twinb', assoc: true, email: 'twinb@example.com' },
  { username: 'demo_reqer', assoc: true, email: 'reqer@example.com' },
  { username: 'demo_stranger', assoc: true, email: 'stranger@example.com' },              // 邮箱不是任何成员的
]);
assert.deepEqual([r.verified, r.revoked, r.matched], [1, 1, 4]); n++;
assert.deepEqual(await acc(self), { username: 'demo_self', status: 'ok', source: 'self' }); n++;   // 邮箱就是本人的，通过
assert.deepEqual(await acc(byMail), { username: 'demo_mail', status: 'ok', source: 'auto' }); n++;
assert.equal(await acc(byName), undefined); n++;                                                    // 姓名不用于对应
assert.equal(await acc(twinA), undefined); n++;
assert.equal(await acc(applicant), undefined); n++;
assert.equal((await acc(late)).username, 'demo_old'); n++;
assert.equal((await acc(dup)), undefined); n++;
assert.equal((await acc(plain)).status, 'pending'); n++;
assert.equal((await acc(gone)).status, 'bad'); n++;
assert.equal((await acc(reqer)).username, 'demo_reqer'); n++;
// 自动对应上了，待开通的申请作废，不再开通
assert.equal((await q('select status from cluster_request where id=$1', [idReqer]))[0].status, 'cancelled'); n++;
// 上报里的姓名、邮箱不存
assert.deepEqual(Object.keys((await q('select * from cluster_user_seen limit 1'))[0]).sort(), ['has_assoc', 'owner_user', 'reported_at', 'username']); n++;
// 再报一次不变，不重复通知、不重复对应
const before = await outbox();
const same = (await q('select username, has_assoc from cluster_user_seen')).map((x) => ({ username: x.username, assoc: x.has_assoc }));
const withMail = same.map((x) => ({ ...x, email: { demo_self: 'self@example.com', demo_mail: 'mail@example.com', demo_wrong: 'wrong@example.com', demo_twinb: 'twinb@example.com', demo_reqer: 'reqer@example.com', demo_dup1: 'dup@example.com', demo_dup2: 'dup@example.com', demo_late: 'late@example.com' }[x.username] }));
await report(sync, withMail.filter((x) => x.username !== 'demo_gone'));
assert.equal(await outbox(), before); n++;

// 本人登记：清单已上报后，集群上没有的不收；登记的邮箱属于另一位成员的不收；没有邮箱可对的待核对
await raises(/集群上没有这个用户/, () => call(twinA, "select set_cluster_account('demo_nobody')"));
await raises(/已有其他成员登记/, () => call(twinA, "select set_cluster_account('demo_mail')"));
await raises(/属于另一位成员/, () => call(thief, "select set_cluster_account('demo_late')"));
await call(twinA, "select set_cluster_account('demo_twin')");
assert.equal((await acc(twinA)).status, 'pending'); n++;                                             // 没有邮箱证明，等集群管理员核对
await call(sync, "select check_cluster_account($1,'demo_twin',true,null)", [twinA]);
assert.equal((await acc(twinA)).status, 'ok'); n++;
await call(byName, "select set_cluster_account('demo_name')");
assert.equal((await acc(byName)).status, 'pending'); n++;
// 同步时，待核对的用户名登记的邮箱属于别人的，不通过
await call(thief, "select set_cluster_account('demo_stranger')");
assert.equal((await acc(thief)).status, 'pending'); n++;

// 自动对应错了：本人撤销，不再对回；管理员退回，也不再对回，用户名让出
await call(twinB, "select set_cluster_account('')");
await raises(/没有这条登记/, () => call(sync, "select check_cluster_account($1,'demo_twinb',false,'虚构')", [twinB]));
// 这次 demo_stranger 的邮箱对上了一位还没有登记的成员 victim；本人登记 demo_stranger 的 thief 待核对，邮箱属于别人，不通过
const victim = await user('虚构受害', 'victim@example.com');
const list2 = withMail.map((x) => (x.username === 'demo_stranger' ? { ...x, email: 'victim@example.com' } : x));
await report(sync, list2);
assert.equal((await acc(thief)).status, 'bad'); n++;
assert.deepEqual(await acc(victim), { username: 'demo_stranger', status: 'ok', source: 'auto' }); n++;
assert.equal(await acc(twinB), undefined); n++;
assert.deepEqual(await acc(wrong), { username: 'demo_wrong', status: 'ok', source: 'auto' }); n++;
await raises(/未通过的须写明原因/, () => call(sync, "select check_cluster_account($1,'demo_wrong',false,null)", [wrong]));
await call(sync, "select check_cluster_account($1,'demo_wrong',false,'虚构：不是本人')", [wrong]);
assert.equal((await acc(wrong)).status, 'bad'); n++;
await report(sync, list2);
assert.equal((await acc(wrong)).status, 'bad'); n++;
assert.equal((await q("select count(*)::int c from cluster_account where username='demo_wrong' and status<>'bad'"))[0].c, 0); n++;
// 本人明确登记被退回的那个用户名，不受影响
await call(wrong, "select set_cluster_account('demo_wrong')");
assert.deepEqual(await acc(wrong), { username: 'demo_wrong', status: 'ok', source: 'self' }); n++;

// ---------- 申请集群账号 ----------
const req = (uid, name, k = key) => call(uid, 'select request_cluster_account($1,$2) id', [name, k]).then((x) => x[0].id);
await raises(/在岗或非编/, () => req(pending, 'demo_new'));
await raises(/不必再申请/, () => req(byMail, 'demo_new'));
await raises(/已被占用/, () => req(applicant, 'demo_noassoc'));
await raises(/系统保留/, () => req(applicant, 'root'));
await raises(/公钥格式/, () => req(applicant, 'demo_new', '-----BEGIN OPENSSH PRIVATE KEY-----'));
await raises(/公钥格式/, () => req(applicant, 'demo_new', 'ssh-ed25519 AAAA'));
const id = await req(applicant, 'Demo_New');
// 公钥只存类型和密钥，备注不存
assert.equal((await q('select ssh_key from cluster_request where id=$1', [id]))[0].ssh_key, `ssh-ed25519 ${body}`); n++;
await raises(/待开通/, () => req(applicant, 'demo_new2'));
// 本人看得到自己的，旁人看不到；集群同步看全部
assert.equal((await as(applicant, () => q('select * from api.cluster_request'))).length, 1); n++;
assert.equal((await as(byName, () => q('select * from api.cluster_request'))).length, 0); n++;
assert.equal((await as(sync, () => q('select username from api.cluster_request where status=\'open\'')))[0].username, 'demo_new'); n++;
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
// 同步时清单里出现了申请的用户名，不视同开通（可能是别人抢先建的），仍等集群一侧报回
await q("delete from cluster_account where user_id=$1", [applicant]);
const id4 = await req(applicant, 'demo_new4');
await report(sync, [...list2, { username: 'demo_new4', assoc: true }]);
assert.equal((await q('select status from cluster_request where id=$1', [id4]))[0].status, 'open'); n++;
assert.equal(await acc(applicant), undefined); n++;
// 内部函数不对外
await raises(/permission denied/, () => call(applicant, 'select cluster_request_done($1)', [id4]));

// 清单疑似不完整的，整份不生效
for (let i = 0; i < 6; i++) { const u = await user('虚构批量' + i); await q("insert into cluster_account(user_id,username,status) values($1,$2,'ok')", [u, 'demo_bulk' + i]); }
await raises(/不完整/, () => report(sync, [{ username: 'demo_new4', assoc: true }]));
assert.equal((await q("select count(*)::int c from cluster_account where username like 'demo_bulk%' and status='ok'"))[0].c, 6); n++;

// 管理员导入：按已核对的成员 ID 写入，预览和冲突检查都不会修改登记。
const bindA = await user('虚构导入甲');
const bindB = await user('虚构导入乙');
const bindDisabled = await user('虚构已停用');
await q('update app_user set active=false where id=$1', [bindDisabled]);
const bindings = [
  { user_id: bindA, username: ' DEMO_BIND_A ' },
  { user_id: bindB, username: 'demo_bind_b' },
];
const importBindings = (uid, rows, apply = false) => call(
  uid, 'select import_cluster_bindings($1::text::jsonb,$2::boolean) as result', [JSON.stringify(rows), apply],
).then((rows) => rows[0].result);
await raises(/cluster.sync/, () => importBindings(bindA, bindings));
assert.deepEqual(await as(bindA, () => q('select * from api.cluster_binding_member')), []); n++;
assert.equal((await as(sync, () => q('select * from api.cluster_binding_member where user_id=$1', [bindA])))[0].user_id, bindA); n++;
assert.deepEqual(await as(sync, () => q('select * from api.cluster_binding_member where user_id=$1', [bindDisabled])), []); n++;
await raises(/不存在或已停用/, () => importBindings(sync, [bindings[0], { user_id: bindDisabled, username: 'demo_disabled' }], true));
assert.equal(await acc(bindA), undefined); n++;
await raises(/重复/, () => importBindings(sync, [bindings[0], { user_id: bindB, username: 'demo_bind_a' }], true));
await raises(/重复/, () => importBindings(sync, [bindings[0], { user_id: bindA, username: 'demo_other' }], true));
await raises(/待开通申请/, () => importBindings(sync, [{ user_id: bindB, username: 'demo_new4' }], true));
assert.deepEqual(await importBindings(sync, bindings), { checked: 2, changes: 2, applied: false }); n++;
assert.deepEqual(await importBindings(sync, bindings, null), { checked: 2, changes: 2, applied: false }); n++;
assert.equal(await acc(bindA), undefined); n++;
assert.deepEqual(await importBindings(sync, bindings, true), { checked: 2, changes: 2, applied: true }); n++;
assert.deepEqual(await acc(bindA), { username: 'demo_bind_a', status: 'ok', source: 'admin' }); n++;
assert.deepEqual(await importBindings(sync, bindings, true), { checked: 2, changes: 0, applied: true }); n++;
await raises(/冲突/, () => importBindings(sync, [{ user_id: bindA, username: 'demo_other' }], true));
await raises(/冲突/, () => importBindings(sync, [{ user_id: bindB, username: 'demo_bind_a' }], true));

// ---------- 集群账号保留名单（0421）：还没有研究单元的成员登记了也在名单里，待核对不挂任何 QOS ----------
// 成员本人不在任何研究单元里，也能登记集群用户名；集群一侧按 api.cluster_keep 保留账号
const keeper = await user('虚构待单元', 'keeper@example.com');
await q("insert into person(name,user_id,status) select name,id,'active' from app_user where id=$1", [keeper]);
await q("insert into cluster_user_seen(username, has_assoc) values('demo_keeper', true)");
const keep = (uid, name) => as(uid, () => q('select username, status from api.cluster_keep where username = $1', [name])).then((rows) => rows[0]);
await call(keeper, "select set_cluster_account('demo_keeper')");
assert.equal((await acc(keeper)).status, 'pending'); n++;                                  // 没有研究单元也能登记
assert.deepEqual(await keep(sync, 'demo_keeper'), { username: 'demo_keeper', status: 'pending' }); n++;   // 待核对的保留
assert.equal(await keep(keeper, 'demo_keeper'), undefined); n++;                           // 保留名单只给集群同步的使用人看
assert.deepEqual(await keep(sync, 'demo_mail'), { username: 'demo_mail', status: 'ok' }); n++;            // 已核对的保留
// 核对未通过：不再保留
await call(sync, "select check_cluster_account($1,'demo_keeper',false,'虚构：不是本人')", [keeper]);
assert.equal(await keep(sync, 'demo_keeper'), undefined); n++;
assert.deepEqual(await keep(sync, 'demo_wrong'), { username: 'demo_wrong', status: 'ok' }); n++;            // 别人的未通过不影响
// 成员停用：不再保留
await call(keeper, "select set_cluster_account('demo_keeper')");
assert.deepEqual(await keep(sync, 'demo_keeper'), { username: 'demo_keeper', status: 'pending' }); n++;
await q('update app_user set active = false where id = $1', [keeper]);
assert.equal(await keep(sync, 'demo_keeper'), undefined); n++;

console.log(`cluster account: ${n} assertions passed`); await db.close();
