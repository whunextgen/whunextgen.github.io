// 反馈的回复（0284）：负责人和中心负责人在正则里回复，定时任务发到 GitHub；有回复或关闭时私信提交人，同一条只通知一次。只用虚构数据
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
const D = await user('虚构中心负责人', 'director'), O = await user('虚构资源岗'), M = await user('虚构成员'), X = await user('虚构旁人');
await q("update feedback_route set owner_id = $1 where page = 'resource'", [O]);
const fb = async (body, page, issue) => (await q('insert into feedback (user_id, body, page, issue_number, issue_url) values ($1, $2, $3, $4, $5) returning id, seq', [M, body, page, issue, issue ? `https://github.com/example/repo/issues/${issue}` : null]))[0];
const F1 = await fb('资源申领按钮灰了，点不动\n第二行细节', '#/resource', 501);
const F2 = await fb('使用指南里有错字', '#/guide', 502);
const F3 = await fb('还没转成议题的一条', '#/resource', null);
const dms = () => q("select id, payload from feishu_outbox where user_id = $1 and payload->>'merge' = 'feedback-answer' order by id", [M]);
const clearDm = () => q("update feishu_outbox set status = 'sent' where user_id = $1 and status = 'queued'", [M]);

// ---------- 权限：负责人、中心负责人可以回复；提交人、旁人不行 ----------
await raises(/负责人和中心负责人/, () => call(M, 'select submit_feedback_reply($1, $2, false)', [F1.id, '我自己回复']));
await raises(/负责人和中心负责人/, () => call(X, 'select submit_feedback_reply($1, $2, false)', [F1.id, '路过']));
await raises(/负责人和中心负责人/, () => call(O, 'select submit_feedback_reply($1, $2, false)', [F2.id, '不归我管']));
await raises(/请先登录/, () => call(null, 'select submit_feedback_reply($1, $2, false)', [F1.id, '没登录']));
await raises(/回复内容/, () => call(O, 'select submit_feedback_reply($1, $2, false)', [F1.id, '   ']));
await raises(/4000/, () => call(O, 'select submit_feedback_reply($1, $2, false)', [F1.id, '长'.repeat(4001)]));
const R1 = (await call(O, 'select submit_feedback_reply($1, $2, false) id', [F1.id, '已经修好，刷新页面即可']))[0].id;
await raises(/同样的回复/, () => call(O, 'select submit_feedback_reply($1, $2, false)', [F1.id, '已经修好，刷新页面即可']));
const R2 = (await call(D, 'select submit_feedback_reply($1, $2, true) id', [F2.id, '错字已改']))[0].id;
assert.deepEqual((await q('select author_role, close, status from feedback_reply where id = any($1) order by created_at', [[R1, R2]])).map((r) => [r.author_role, r.close, r.status]),
  [['owner', false, 'queued'], ['director', true, 'queued']]); n++;

// ---------- 视图：提交人看得到回复记录；负责人看得到分给自己的；旁人看不到 ----------
const v1 = (await call(M, 'select can_reply, replies, owner_name from api.feedback where id = $1', [F1.id]))[0];
assert.equal(v1.can_reply, false); assert.equal(v1.replies.length, 1); assert.equal(v1.replies[0].status, 'queued'); assert.equal(v1.owner_name, '虚构资源岗'); assert.equal(v1.replies[0].last_error, null); n++;
assert.deepEqual((await call(O, 'select seq, can_reply from api.feedback order by seq')).map((r) => [r.seq, r.can_reply]), [[F1.seq, true], [F3.seq, true]]); n++;
assert.equal((await call(D, 'select count(*)::int c from api.feedback where can_reply')).at(0).c, 3); n++;
assert.equal((await call(X, 'select count(*)::int c from api.feedback'))[0].c, 0); n++;

// ---------- 定时任务的函数：登录用户调不到 ----------
for (const sql of ['select * from feedback_reply_todo()', "select feedback_reply_posted(gen_random_uuid(), 1, 'https://github.com/x')", 'select feedback_reply_save(gen_random_uuid(), null, null)', 'select feedback_github_hook(1, 1, null, null, null, null)'])
  await raises(/当前角色/, () => call(O, sql));
await raises(/permission denied/, () => call(O, 'select feedback_answer_dm(gen_random_uuid(), 1, null, null, null, null)'));

// ---------- 排队：议题还没建好的不取 ----------
const R3 = (await call(O, 'select submit_feedback_reply($1, $2, false) id', [F3.id, '等议题建好再发']))[0].id;
let todo = await call(null, 'select id, issue_number, author_role, close from feedback_reply_todo()');
assert.deepEqual(todo.map((r) => r.id).sort(), [R1, R2].sort()); n++;
assert.ok(!todo.some((r) => r.id === R3)); n++;

// ---------- 仅回复：发出后私信提交人一次；GitHub 再推来同一条评论不重复 ----------
await call(null, "select feedback_reply_posted($1, 9001, 'https://github.com/example/repo/issues/501#issuecomment-9001')", [R1]);
await call(null, 'select feedback_reply_save($1, null, null)', [R1]);
let d = await dms();
assert.equal(d.length, 1); n++;
assert.match(d[0].payload.text, /^你提的反馈 #\d+（资源申领按钮灰了，点不动）有新回复：已经修好，刷新页面即可$/); n++;
assert.equal(d[0].payload.url, 'https://github.com/example/repo/issues/501#issuecomment-9001'); assert.equal(d[0].payload.btn, '查看回复'); n++;
assert.equal((await call(null, "select feedback_github_hook(501, 9001, 'https://github.com/example/repo/issues/501#issuecomment-9001', '已经修好，刷新页面即可\n\n—— 由正则回复（反馈负责人）', null, null) v"))[0].v, false); n++;
assert.equal((await dms()).length, 1); n++;
assert.equal((await q('select status from feedback_reply where id = $1', [R1]))[0].status, 'sent'); n++;
await clearDm();

// ---------- 回复并关闭：评论和关闭只发一张卡片；webhook 先到（评论编号还没记下）也不重复 ----------
assert.equal((await call(null, "select feedback_github_hook(502, 9002, 'https://github.com/example/repo/issues/502#issuecomment-9002', '错字已改\n\n—— 由正则回复（中心负责人）', null, null) v"))[0].v, false); n++;
await call(null, "select feedback_reply_posted($1, 9002, 'https://github.com/example/repo/issues/502#issuecomment-9002')", [R2]);
assert.equal((await call(null, "select feedback_github_hook(502, null, null, null, '2026-12-02T03:04:05Z', 'completed') v"))[0].v, false); n++;   // 正在办的关闭
await call(null, "select feedback_reply_save($1, '2026-12-02T03:04:05Z', null)", [R2]);
d = await dms();
assert.equal(d.length, 2); n++;
assert.match(d[1].payload.text, /^你提的反馈 #\d+（使用指南里有错字）已处理，回复：错字已改$/); n++;
assert.equal((await call(null, "select feedback_github_hook(502, null, null, null, '2026-12-02T03:04:05Z', 'completed') v"))[0].v, false); n++;   // 晚到的关闭事件
assert.equal((await dms()).length, 2); n++;
await clearDm();

// ---------- GitHub 上直接写的评论和关闭：先后来的并成一张；认领评论不通知；不是反馈的议题不管 ----------
assert.equal((await call(null, "select feedback_github_hook(501, 9010, null, '认领：本周五前提 PR', null, null) v"))[0].v, false); n++;
assert.equal((await call(null, "select feedback_github_hook(777, 9011, null, '别的议题', null, null) v"))[0].v, false); n++;
assert.equal((await call(null, "select feedback_github_hook(501, 9012, 'https://github.com/example/repo/issues/501#issuecomment-9012', $1, null, null) v", ['这'.repeat(130)]))[0].v, true); n++;
assert.equal((await call(null, "select feedback_github_hook(501, 9012, 'https://github.com/example/repo/issues/501#issuecomment-9012', '重投', null, null) v"))[0].v, false); n++;   // GitHub 重投同一条
assert.equal((await call(null, "select feedback_github_hook(501, null, null, null, '2026-12-02T05:00:00Z', 'not_planned') v"))[0].v, true); n++;
d = (await dms()).filter((x) => x.payload.reply !== undefined && x.id > 0);
const last = d.at(-1).payload;
assert.equal((await q("select count(*)::int c from feishu_outbox where user_id = $1 and status = 'queued'", [M]))[0].c, 1); n++;
assert.match(last.text, /^你提的反馈 #\d+（资源申领按钮灰了，点不动）不予处理，回复：这{120}……$/); n++;
assert.equal(last.url, 'https://github.com/example/repo/issues/501#issuecomment-9012'); n++;
await clearDm();
// 重新打开后再关闭：是新的一次关闭，照样通知；没有评论时按钮去议题
assert.equal((await call(null, "select feedback_github_hook(501, null, null, null, '2026-12-03T01:00:00Z', 'completed') v"))[0].v, true); n++;
d = await dms();
assert.match(d.at(-1).payload.text, /^你提的反馈 #\d+（资源申领按钮灰了，点不动）已处理$/); n++;
assert.equal(d.at(-1).payload.url, 'https://github.com/example/repo/issues/501'); n++;
await clearDm();

// ---------- 重试与失败：失败的隔一会儿再试，满 8 次记为未发出并私信回复人 ----------
await q("update feedback set issue_number = 503, issue_url = 'https://github.com/example/repo/issues/503' where id = $1", [F3.id]);
todo = await call(null, 'select id from feedback_reply_todo()');
assert.ok(todo.some((r) => r.id === R3)); n++;
await call(null, "select feedback_reply_save($1, null, 'GitHub 返回 500')", [R3]);
assert.ok(!(await call(null, 'select id from feedback_reply_todo()')).some((r) => r.id === R3)); n++;                     // 刚失败的不马上再试
await q("update feedback_reply set tried_at = now() - interval '6 minutes' where id = $1", [R3]);
assert.ok((await call(null, 'select id from feedback_reply_todo()')).some((r) => r.id === R3)); n++;                      // 第一次失败隔 5 分钟
await q("update feedback_reply set tries = 3, tried_at = now() - interval '15 minutes' where id = $1", [R3]);
assert.ok(!(await call(null, 'select id from feedback_reply_todo()')).some((r) => r.id === R3)); n++;                     // 第三次失败隔 20 分钟
await q("update feedback_reply set tries = 7 where id = $1", [R3]);
await call(null, "select feedback_reply_save($1, null, 'GitHub 返回 403：Resource not accessible')", [R3]);
const r3 = (await q('select status, tries, last_error from feedback_reply where id = $1', [R3]))[0];
assert.deepEqual([r3.status, r3.tries], ['failed', 8]); n++;
const fail = (await q("select payload from feishu_outbox where user_id = $1 order by id desc limit 1", [O]))[0].payload;
assert.match(fail.text, /^反馈回复未发出：第 \d+ 号反馈的回复试了 8 次，没能发到 GitHub。原因：GitHub 返回 403/); assert.equal(fail.url, '#/feedback'); n++;
assert.equal((await dms()).filter((x) => x.payload.seq === F3.seq).length, 0); n++;                                          // 没发出去的不通知提交人
assert.ok(!(await call(null, 'select id from feedback_reply_todo()')).some((r) => r.id === R3)); n++;
assert.equal((await call(O, 'select replies from api.feedback where id = $1', [F3.id]))[0].replies[0].last_error, 'GitHub 返回 403：Resource not accessible'); n++;
// 评论发出了、关闭一直失败的：记为未发出，提交人照样收到有新回复
const R4 = (await call(D, 'select submit_feedback_reply($1, $2, true) id', [F3.id, '这条按不予处理']))[0].id;
await call(null, "select feedback_reply_posted($1, 9020, 'https://github.com/example/repo/issues/503#issuecomment-9020')", [R4]);
await q("update feedback_reply set tries = 7 where id = $1", [R4]);
await call(null, "select feedback_reply_save($1, null, 'GitHub 返回 422')", [R4]);
d = (await dms()).filter((x) => x.payload.seq === F3.seq);
assert.equal(d.length, 1); assert.match(d[0].payload.text, /有新回复：这条按不予处理$/); n++;
assert.match((await q("select payload from feishu_outbox where user_id = $1 order by id desc limit 1", [D]))[0].payload.text, /评论已发出，关闭议题没有成功/); n++;
// 已办完的再存一次不改状态
await call(null, "select feedback_reply_save($1, null, 'x')", [R1]);
assert.equal((await q('select status from feedback_reply where id = $1', [R1]))[0].status, 'sent'); n++;

console.log(`feedback-reply: all passed (${n})`);

// 0285：私信摘要去掉 Markdown 记号
{
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const fs = await import('node:fs');
  await db.exec(fs.readFileSync('supabase/migrations/0285_feedback_answer_plain.sql', 'utf8'));
  const { rows: [r] } = await db.query(`select feedback_answer_text(60, '代币管理', E'谢谢。\n\n1. **不需要预估。** 用 \`--time\` 估\n- 第二点', 'completed') t`);
  if (r.t !== '你提的反馈 #60（代币管理）已处理，回复：谢谢。 1. 不需要预估。 用 --time 估 第二点') { console.error('FAIL 去掉 Markdown', r.t); process.exit(1); }
  console.log('feedback-answer-plain: passed');
}

const hrRouteMigration = 'supabase/migrations/0651_hr_feedback_routes.sql';
await q("update feedback_route set owner_id = $1 where page in ('people', 'members', 'recruit')", [O]);
await q("insert into feedback_route (page, label, owner_id, updated_by) values ('hr', '人事汇总', null, null), ('exit', '现有离职分工', $1, $1), ('assess', '考核', null, $1) on conflict (page) do update set owner_id = excluded.owner_id, updated_by = excluded.updated_by", [D]);
await db.exec(readFileSync(hrRouteMigration, 'utf8'));
for (const path of ['#/hr/summary', '#/hire/interview', '#/onboard']) {
  const { id } = await fb('虚构人事反馈', path, null);
  assert.equal((await q('select owner_id from feedback where id = $1', [id]))[0].owner_id, O, path);
}
assert.deepEqual(await q("select page, owner_id from feedback_route where page in ('assess', 'exit') order by page"), [
  { page: 'assess', owner_id: null },
  { page: 'exit', owner_id: D },
]);
console.log('人事反馈分工：现有岗位映射及手动分工检查通过');
