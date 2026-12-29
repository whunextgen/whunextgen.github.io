// f 线联动（0400–0404）：反馈转议题失败、议题删除或转移、PR 只认关键字、GitHub 账号按编号、离开与免岗的移交、
// 任务的五个状态与事件、交办事项改回通知、令牌停用与到期、角色权限变动、规则参数、版本记录、待办来源。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, role = 'member') => (await q("insert into app_user(name, role, feishu_open_id) values($1, $2, 'demo-open-' || md5($1)) returning id", [name, role]))[0].id;
const D = await user('虚构中心负责人', 'director'), O = await user('虚构资源岗'), M = await user('虚构成员'), A = await user('虚构助理'), X = await user('虚构旁人');
const dm = async (u, re) => (await q("select payload::text t from feishu_outbox where user_id = $1", [u])).some((r) => re.test(r.t));
const ev = async (kind, event) => (await q('select count(*)::int c from object_event where obj_kind = $1 and event = $2', [kind, event]))[0].c;
const todo = async (u, kind) => (await q('select * from my_todo_all where user_id = $1 and kind = $2', [u, kind]));
await q("update feedback_route set owner_id = $1 where page = 'resource'", [O]);

// ---------- 1. 反馈转议题：试满 10 次放弃，通知负责人和有权限的人；挂着的回复不再永远排队；可以重提 ----------
const F = (await q("insert into feedback (user_id, body, page) values ($1, '虚构：按钮点不动', '#/resource') returning id, seq", [M]))[0];
await q("update feedback set owner_id = $1, owner_via = 'rotation', owner_at = now() where id = $2", [O, F.id]);   // 0651：负责人按轮转定下
assert.equal(await ev('feedback', 'created'), 1); n++;
const R = (await call(O, 'select submit_feedback_reply($1, $2, false) id', [F.id, '先回一句']))[0].id;
for (let i = 0; i < 10; i++) await call(null, "select feedback_issue_save($1, null, null, '虚构：仓库没权限')", [F.id]);
assert.equal(await ev('feedback', 'issue_failed'), 1); n++;
assert.ok(await dm(O, /没能转成/) || await dm(O, /议题/)); n++;
assert.ok(await dm(D, /议题/)); n++;
assert.equal((await q('select status from feedback_reply where id = $1', [R]))[0].status, 'failed'); n++;
await raises(/议题/, () => call(O, 'select submit_feedback_reply($1, $2, false)', [F.id, '再回一句']));
assert.equal((await call(O, 'select count(*)::int c from api.feedback_issue_failed where can_retry'))[0].c, 1); n++;
assert.equal((await todo(O, 'f_feedback_issue_failed')).length, 1); n++;
await raises(/权限|负责人/, () => call(X, 'select retry_feedback_issue($1)', [F.id]));
await call(O, 'select retry_feedback_issue($1)', [F.id]);
assert.deepEqual((await q('select tries, issue_gave_up_at from feedback where id = $1', [F.id])).map((r) => [r.tries, r.issue_gave_up_at]), [[0, null]]); n++;
assert.equal((await q('select status from feedback_reply where id = $1', [R]))[0].status, 'queued'); n++;
// 分工页与函数同一权限：旁人改不了，看到的 can_edit 也是 false
await raises(/需要权限/, () => call(X, "select set_feedback_route('resource', $1)", [X]));
assert.ok((await call(X, 'select bool_or(can_edit) v from api.feedback_route'))[0].v !== true); n++;
assert.ok((await call(D, 'select bool_and(can_edit) v from api.feedback_route'))[0].v === true); n++;

// ---------- 2. webhook：只认关键字；编号认人；删除或转移的议题 ----------
await call(A, "select set_github_login('fake-helper')");
await call(D, 'select confirm_github_login($1, true)', [A]);
assert.deepEqual((await q("select gh_links('see #3, Fixes #5, refs #6', 'fix/7-x') v"))[0].v, [5, 6]); n++;
const hook = (id, event, p) => call(null, 'select assist_github_event($1, $2, $3::jsonb)', [id, event, JSON.stringify(p)]);
await hook('d1', 'issues', { kind: 'issue', action: 'assigned', number: 61, title: '虚构议题', url: 'https://github.com/example/repo/issues/61', assignee: 'fake-helper', assignee_id: '777' });
assert.equal((await q('select gh_id::text v from github_account where user_id = $1', [A]))[0].v, '777'); n++;
assert.equal((await todo(A, 'f_gh_issue')).length, 1); n++;
await q("update feedback set issue_number = 61, issue_url = 'https://github.com/example/repo/issues/61' where id = $1", [F.id]);
await hook('d2', 'issues', { kind: 'issue', action: 'transferred', number: 61, new_url: 'https://github.com/other/repo/issues/1' });
assert.equal((await q("select state from gh_issue where number = 61"))[0].state, 'closed'); n++;
assert.equal((await q('select issue_number from feedback where id = $1', [F.id]))[0].issue_number, null); n++;
assert.equal(await ev('feedback', 'issue_failed'), 2); n++;   // 转走的反馈重新进「没能转成议题」

// ---------- 3. 任务：五个状态、领取、验收、退回、事件、币默认不发 ----------
await call(D, "select set_task_type('review_doc', '虚构审阅', true, true, 5)");
const T = (await call(D, "select create_typed_task('review_doc', '虚构：审一份稿', null, null, null, null, null, null) id"))[0].id;
assert.equal((await q('select status from task where id = $1', [T]))[0].status, 'unclaimed'); n++;
assert.equal((await call(M, 'select can_claim from api.task where id = $1', [T]))[0].can_claim, true); n++;
await call(M, 'select claim_task($1)', [T]);
assert.equal(await ev('task', 'claimed'), 1); n++;
await call(M, "select finish_task($1, '审完了')", [T]);
assert.equal((await q('select status from task where id = $1', [T]))[0].status, 'review'); n++;
assert.equal((await todo(D, 'f_task_review')).length, 1); n++;
await raises(/指派人|验收/, () => call(M, 'select accept_task($1, true, null)', [T]));
await call(D, "select accept_task($1, false, '第二节要补')", [T]);
assert.deepEqual((await q('select status, return_note from task where id = $1', [T])).map((r) => [r.status, r.return_note]), [['returned', '第二节要补']]); n++;
assert.equal((await todo(M, 'f_task_returned')).length, 1); n++;
await call(M, "select finish_task($1, '补好了')", [T]);
await call(D, 'select accept_task($1, true, null)', [T]);
assert.equal((await q('select status from task where id = $1', [T]))[0].status, 'done'); n++;
assert.ok(await ev('task', 'accepted') >= 1); n++;
assert.equal((await q("select count(*)::int c from coin_task_award where source_key = $1", ['task:' + T]))[0].c, 0); n++;   // 参数默认关，不发币
// 离开：在办的任务转回指派人，助理账号停用、议题移交
const T2 = (await call(D, "select create_task('虚构：整理目录', $1, null, null, null, null) id", [A]))[0].id;
await hook('d3', 'issues', { kind: 'issue', action: 'assigned', number: 62, title: '虚构议题二', assignee: 'fake-helper', assignee_id: '777' });
await call(null, "select emit_event('person', $1::uuid, 'left', 'active', 'left', jsonb_build_object('user_id', $1::uuid))", [A]);
assert.equal((await q('select assignee from task where id = $1', [T2]))[0].assignee, D); n++;
assert.equal((await q('select active from github_account where user_id = $1', [A]))[0].active, false); n++;
assert.ok((await q("select title from task where assignee = $1 and title like '移交 GitHub 议题：%'", [D])).length === 1); n++;

// ---------- 4. 令牌、角色、参数、版本 ----------
const tk = (await call(M, "select create_api_token('虚构令牌', $1, 'abcd', false, 2) id", ['c'.repeat(64)]))[0].id;
await call(null, 'select f_tick()');
assert.ok(await dm(M, /快到期/)); n++;
await q("update api_token set revoked_at = now(), revoked_by = $1 where id = $2", [D, tk]);
assert.ok(await dm(M, /已停用/)); n++;
assert.ok((await q("select count(*)::int c from audit_log where entity = 'api_token'"))[0].c >= 2); n++;
assert.ok(!(await q("select new::text t from audit_log where entity = 'api_token'").catch(() => [])).some((r) => /cccc/.test(r.t ?? ''))); n++;
await raises(/需要权限/, () => call(M, "select set_rule_param('assist_hours', '36'::jsonb)"));
await raises(/之间|范围/, () => call(D, "select set_rule_param('assist_hours', '0'::jsonb)"));
await call(D, "select set_rule_param('assist_hours', '36'::jsonb)");
assert.equal(Number((await q("select value from path_param where key = 'assist_hours'"))[0].value), 36); n++;
assert.ok((await q("select count(*)::int c from audit_log where entity = 'path_param'"))[0].c >= 1); n++;
assert.equal((await call(M, 'select count(*)::int c from api.rule_param where can_edit'))[0].c, 0); n++;
assert.equal((await q("select count(*)::int c from token_param where key in ('phase', 'split', 'reserve', 'resubmit')"))[0].c, 0); n++;
await raises(/需要权限/, () => call(M, "select release_record('9.9.0')"));
await call(D, "select release_record('9.9.0', '虚构', 'abc1234', array[202], '虚构上线')");
await call(D, "select release_record('9.9.0', '虚构', 'abc1234', array[202], '虚构上线')");   // 同一版本只记一次
assert.equal((await q('select count(*)::int c from release'))[0].c, 1); n++;
assert.equal((await todo(D, 'f_release_note')).length, 1); n++;
await call(D, "select release_note_send('9.9.0', $1, 'assist')", ['一、新增\n1. 虚构条目']);
assert.equal((await q("select status from release_note"))[0].status, 'sent'); n++;
await raises(/已/, () => call(D, "select release_note_send('9.9.0', 'x', 'assist')"));
assert.equal((await todo(D, 'f_release_note')).length, 0); n++;

await call(D, "select release_record('v9.9.1')");
assert.equal((await q("select n.target from release_note n join release r on r.id = n.release_id where r.version = '9.9.1'"))[0].target, 'assist'); n++;
await raises(/原因/, () => call(D, "select release_note_skip('9.9.1', ' ')"));
await call(D, "select release_note_skip('9.9.1', '只改了后台')");
assert.equal(await ev('release_note', 'skipped'), 1); n++;
// 打开任务发币后，办结的任务按币数发
await call(D, "select set_rule_param('task_coin_enabled', 'true'::jsonb)");
assert.equal((await q("select value from path_param where key = 'task_coin_enabled'"))[0].value, true); n++;
await q("insert into person (name, user_id, kind, joined_on) values ('虚构成员', $1, 'ra', '2026-01-01')", [M]);
const T3 = (await call(D, "select create_typed_task('review_doc', '虚构：再审一份', $1, null, null, null, null, 6) id", [M]))[0].id;
assert.equal((await todo(M, 'f_task_claim')).length, 1); n++;   // 指定给本人、待领取的进待办
await call(M, 'select claim_task($1)', [T3]);
await call(M, "select finish_task($1, null)", [T3]);
await call(D, 'select accept_task($1, true, null)', [T3]);
assert.deepEqual((await q("select amount from coin_task_award where source_key = $1", ['task:' + T3])).map((r) => Number(r.amount)), [6]); n++;   // 验收与办结两个事件只发一次

// ---------- 待办来源的列 ----------
for (const v of (await q("select viewname from pg_views where viewname like 'todo_src_f_%'")).map((r) => r.viewname)) {
  const cols = (await q('select column_name from information_schema.columns where table_name = $1 order by ordinal_position', [v])).map((r) => r.column_name);
  assert.deepEqual(cols, ['user_id', 'kind', 'obj_kind', 'obj_id', 'title', 'link', 'since', 'due'], v); n++;
}

// ---------- 用语 ----------
const texts = ['0400_feedback_github.sql', '0401_release.sql', '0402_task_object.sql', '0403_token_audit_params.sql', '0404_todo_f.sql'].map((f) => readFileSync('supabase/migrations/' + f, 'utf8'));
for (const s of texts) assert.doesNotMatch(s, /请假|缺席|补看/);
n++;
console.log(`link-f: ${n} 项通过`);
