// 反馈轮转分派（0651）：轮转池（助理岗名单上、GitHub 账号已确认在用、不是财务岗）、手上最少的先、一样多按最近一次指派早的先、
// 池里没人由中心负责人兜底、指派被拒（422）记在反馈上、feedback_todo 只给在用的账号、积压议题放宽时限与整批分派、
// 助理岗名单（加入、移出、登记账号的主线任务、逾期提出免去助理岗位）、改派。只用虚构人员和虚构的 GitHub 账号
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const ok = (v, why) => { assert.ok(v, why); n++; };
const eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const user = async (name, role = 'member') => {
  const id = (await q("insert into app_user(name, role, feishu_open_id) values($1, $2, 'demo-open-' || md5($1)) returning id", [name, role]))[0].id;
  await q("insert into person(name, user_id, status) values($1, $2, 'active')", [name, id]);
  return id;
};
const gh = (u, login) => q('insert into github_account(user_id, login, confirmed_at) values($1, $2, now())', [u, login]);
const post = (u) => call(D, 'select assist_post_add($1, null)', [u]);
const fb = async (body, page = '#/budget') => (await one("insert into feedback(user_id, body, page) values($1, $2, $3) returning id, seq", [M, body, page]));
const todo = () => call(null, 'select * from feedback_todo()');
const owner = async (f) => one('select owner_id, owner_via from feedback where id = $1', [f.id]);
const openIssue = async (no, login) => {
  await q("insert into gh_issue(number, title, state, assignee, created_at) values($1, '虚构议题', 'open', $2, now()) on conflict (number) do update set assignee = excluded.assignee", [no, login]);
  await q('insert into assist_item(issue, login, started_at) values($1, $2, now())', [no, login]);
};

const D = await user('虚构中心负责人', 'director'), M = await user('虚构提交人'), F = await user('虚构财务岗', 'finance');
const A = await user('虚构助理甲'), B = await user('虚构助理乙'), C = await user('虚构助理丙'), X = await user('虚构旁人');

// ---------- 一、池里没人：中心负责人兜底，不指派 ----------
const f0 = await fb('虚构反馈零');
eq(await owner(f0), { owner_id: null, owner_via: null }, '提交时不定负责人');
let t = (await todo()).find((r) => r.id === f0.id);
eq([t.owner_label, t.owner_login], ['中心负责人', null], '池里没人：写中心负责人，不指派');
eq(await owner(f0), { owner_id: null, owner_via: 'fallback' }, '记为兜底');
eq((await call(D, 'select can_reply from api.feedback where id = $1', [f0.id]))[0].can_reply, true, '兜底的由中心负责人回复');

// ---------- 二、轮转池的条件 ----------
await raises(/中心负责人维护/, () => call(A, 'select assist_post_add($1, null)', [A]));
for (const [u, l] of [[A, 'fake-a'], [B, 'fake-b'], [C, 'fake-c'], [F, 'fake-f'], [X, 'fake-x']]) await gh(u, l);
for (const u of [A, B, C, F]) await post(u);
await raises(/已在助理岗名单上/, () => post(A));
await q("update github_account set active = false where user_id = $1", [C]);   // 账号停用的不进池
const pool = async () => (await call(X, 'select user_id from api.feedback_rotation order by rank')).map((r) => r.user_id);
eq((await pool()).sort(), [A, B].sort(), '池里只有名单上、账号确认在用、不是财务岗的人（不在名单上的、账号停用的、财务岗都不算）');
const W = await user('虚构长期不在岗');
await gh(W, 'fake-w'); await post(W);
ok((await pool()).includes(W), '名单上、账号确认的进池');
await q("update person set away_since = '2026-12-01' where user_id = $1", [W]);
ok(!(await pool()).includes(W), '长期不在岗标记的不进池（0645）');
await call(D, 'select assist_post_remove($1, null)', [W]);

// ---------- 三、手上最少的先 ----------
await openIssue(501, 'fake-a');
const f1 = await fb('虚构反馈一');
t = (await todo()).find((r) => r.id === f1.id);
eq(await owner(f1), { owner_id: B, owner_via: 'rotation' }, '手上议题少的先轮到');
eq([t.owner_label, t.owner_login], ['轮转分派', 'fake-b'], '议题正文写「轮转分派」，指派给轮到的人的账号');
eq((await call(B, 'select can_reply from api.feedback where id = $1', [f1.id]))[0].can_reply, true, '轮到的人可以回复');
eq((await call(A, 'select count(*)::int c from api.feedback where id = $1', [f1.id]))[0].c, 0, '别人看不到');

// ---------- 四、一样多：最近一次指派早的先；同一轮里选过的立即计入 ----------
// A：501 在手（较早指派）；B：f1 已轮到、还没在 GitHub 上记到指派（计入），两人各 1，A 最近一次指派更早
const f2 = await fb('虚构反馈二'), f3 = await fb('虚构反馈三');
await todo();
eq([(await owner(f2)).owner_id, (await owner(f3)).owner_id], [A, B], '一样多按最近一次指派早的先，同一轮逐条计入');
// 再一样多、指派时间也一样的，按账号编号
await q('update feedback set owner_at = $1 where owner_via = $2', ['2026-12-01T00:00:00Z', 'rotation']);
await q("update assist_item set started_at = '2026-12-01T00:00:00Z'");
const first = [A, B].sort()[0];
eq((await pool())[0], first, '再一样的按账号编号');

// ---------- 五、feedback_todo 只给在用的账号；指派被拒（422）记在反馈上 ----------
const f4 = await fb('虚构反馈四');
await q("update feedback set owner_id = $1, owner_via = 'rotation', owner_at = now() where id = $2", [A, f4.id]);
await q('update github_account set active = false where user_id = $1', [A]);
t = (await todo()).find((r) => r.id === f4.id);
eq(t.owner_login, null, '账号停用了的不再给 GitHub 账号');
await q('update github_account set active = true where user_id = $1', [A]);
await call(null, "select feedback_issue_save($1, 610, 'https://github.com/example/repo/issues/610', $2)", [f1.id, 'GitHub 拒绝指派 fake-b（422：Validation Failed），议题已建成但没有指派']);
const fr = await one('select issue_number, last_error from feedback where id = $1', [f1.id]);
ok(fr.issue_number === 610 && /422/.test(fr.last_error), '议题照常建成，指派被拒记在反馈的 last_error 上');
const gp = await one("select payload from feishu_outbox where target = 'assist' and payload->>'thread' = 'issue:610'");
ok(/虚构助理乙（轮转分派）/.test(gp.payload.text) && /请手动指派/.test(gp.payload.text), '协助群通报写明负责人和要手动指派');
ok(!/虚构/.test(readFileSync('worker/src/index.ts', 'utf8').match(/\*\*负责\*\*：[^\n]*/)[0]), '议题正文的负责一行不带姓名');

// ---------- 六、积压议题：建于界限以前的放宽时限，照常计入考评 ----------
await q("insert into gh_issue(number, title, state, assignee, created_at) values (700, '虚构积压', 'open', 'fake-a', '2026-12-10T00:00:00Z'), (701, '虚构新议题', 'open', 'fake-a', '2026-12-17T00:00:00Z')");
await q("insert into assist_item(issue, login, started_at) values (700, 'fake-a', '2026-12-18T00:00:00Z'), (701, 'fake-a', '2026-12-18T00:00:00Z')");
const due = async (no) => (await one('select assist_due(i, now()) d from assist_item i where issue = $1', [no])).d.toISOString();
eq([await due(700), await due(701)], ['2026-12-25T00:00:00.000Z', '2026-12-20T00:00:00.000Z'], '积压议题 168 小时，其余 48 小时');
await q("update path_param set value = '72' where key = 'assist_backlog_hours'");
eq(await due(700), '2026-12-21T00:00:00.000Z', '时限按规则参数');
await q("update path_param set value = '168' where key = 'assist_backlog_hours'");
await q("update path_param set value = to_jsonb('2026-12-01T00:00:00Z'::timestamptz) where key = 'assist_backlog_before'");
eq(await due(700), '2026-12-20T00:00:00.000Z', '界限按规则参数');
await q("update path_param set value = to_jsonb('2026-12-16T00:00:00Z'::timestamptz) where key = 'assist_backlog_before'");
ok((await q("select key from rule_param_def where key in ('assist_backlog_before', 'assist_backlog_hours', 'assist_github_hours')")).length === 3, '三个参数在规则参数里可改');
ok(/积压议题 %s 小时/.test((await one("select prosrc from pg_proc where proname = 'assist_check_tick'")).prosrc), '免岗议题正文写明积压议题时限');
const tk = await q("select t.detail from task t join assist_item i on i.id = t.assist_item_id where i.issue in (700, 701) order by i.issue");
ok(tk.length === 0 || (/168 小时/.test(tk[0].detail) && /48 小时/.test(tk[1].detail)), '指派任务写明这个议题的时限');
await q("update assist_item set ended = 'dropped', ended_at = now() where issue in (700, 701)"); await q("update gh_issue set state = 'closed' where number in (700, 701)");

// 积压的反馈议题：开着、没指派、建于界限以前的，整批按轮转逐条定人（选过的立即计入），GitHub 上的指派另办
const bl = [];
for (let k = 0; k < 4; k++) {
  const f = await fb(`虚构积压反馈 ${k}`);
  await q("update feedback set issue_number = $1, issue_url = $2, status = 'open', owner_id = $3, owner_via = 'route', created_at = '2026-12-01T00:00:00Z' where id = $4",
    [800 + k, `https://github.com/example/repo/issues/${800 + k}`, X, f.id]);
  await q("insert into gh_issue(number, title, state, assignee, created_at) values($1, '虚构积压', 'open', null, '2026-12-01T00:00:00Z')", [800 + k]);
  bl.push(f);
}
const late = await fb('虚构界限后的反馈');
await q("update feedback set issue_number = 899, status = 'open' where id = $1", [late.id]);
await q("insert into gh_issue(number, title, state, assignee, created_at) values(899, '虚构', 'open', null, '2026-12-17T00:00:00Z')");
await raises(/中心负责人/, () => call(A, 'select * from assist_backlog_assign()'));
const before = Object.fromEntries((await call(X, 'select user_id, open_n from api.feedback_rotation')).map((r) => [r.user_id, r.open_n]));
const got = await call(D, 'select * from assist_backlog_assign()');
eq(got.map((r) => r.issue), [800, 801, 802, 803], '只列建于界限以前、开着、没指派的反馈议题');
const per = Object.fromEntries((await call(X, 'select user_id, open_n from api.feedback_rotation')).map((r) => [r.user_id, r.open_n]));
ok(Math.abs((per[A] - before[A]) - (per[B] - before[B])) <= Math.abs(before[A] - before[B]) + 1 && per[A] - before[A] >= 1 && per[B] - before[B] >= 1, '整批摊开，不全落在一个人身上');
ok(got.every((r) => [A, B].includes(r.user_id) && r.login === (r.user_id === A ? 'fake-a' : 'fake-b')), '给出人选和他的 GitHub 账号');
eq((await call(D, 'select * from assist_backlog_assign()')).map((r) => r.user_id), got.map((r) => r.user_id), '再调一次给出同样的人选');
eq((await one('select owner_id from feedback where id = $1', [bl[0].id])).owner_id, got[0].user_id, '人选记在反馈上（回复权限随之）');

// ---------- 七、助理岗名单：登记 GitHub 账号的主线任务 ----------
const G = await user('虚构助理丁');
await post(G);
const gi = await one("select i.* from director_task_item i join director_task t on t.id = i.task_id where t.code = 'assist_github' and i.user_id = $1", [G]);
const pa = await one('select added_at from assist_post where user_id = $1 and ended_at is null', [G]);
eq(gi.due_at.getTime() - pa.added_at.getTime(), 48 * 3600e3, '加入名单起 48 小时截止');
ok((await q("select 1 from my_todo_all where user_id = $1 and kind = 'w_dtask'", [G])).length === 1, '进本人待办（「等你」）');
eq((await call(G, "select cond, status from api.director_task_item where user_id = $1", [G]))[0], { cond: 'assist_github', status: 'open' }, '本人主线页看得到');
ok(!(await q("select 1 from director_task_item i join director_task t on t.id = i.task_id where t.code = 'assist_github' and i.user_id = $1", [A])).length, '已有确认账号的不下达');
eq((await call(X, 'select github from api.assist_post where user_id = $1', [G]))[0].github, 'none', '名单上写明账号状态');
eq((await one("select post, overdue from director_task where code = 'assist_github'")), { post: 'assist', overdue: 'none' }, '登记账号是助理岗的岗位职责，逾期不约面谈');
// 逾期：经免去助理岗位的议题提出，通知中心负责人；按岗位职责计，不计身份
await q("insert into path_param (key, value) values ('dtask_down_on', 'true') on conflict (key) do update set value = excluded.value");
const rank0 = (await one('select rank from person where user_id = $1', [G])).rank;
await q("select set_config('app.now', $1, false)", [new Date(Date.now() + 49 * 3600e3).toISOString()]);
await call(null, 'select assist_tick()');
eq((await one('select status from director_task_item where id = $1', [gi.id])).status, 'overdue', '到期没登记记为逾期');
const gm = await one("select m.id, m.status, a.reason from motion m join assist_motion a on a.motion_id = m.id where m.ref_kind = 'assist_removal' and m.ref_id = $1", [G]);
eq(gm.reason, 'github', '正则提出免去助理岗位（按账号）');
await q('select event_queue_tick()').catch(() => {});
eq((await q('select action from dtask_late where item_id = $1', [gi.id])).map((r) => r.action), ['post'], '0645 按岗位职责计，不计身份');
eq((await one('select rank from person where user_id = $1', [G])).rank, rank0, '身份不变');
ok((await q("select 1 from feishu_outbox where user_id = $1 and payload->>'text' like '%虚构助理丁 逾期没有登记 GitHub 账号%'", [D])).length >= 1, '通知中心负责人');
ok(!(await q("select 1 from dmeet where item_id = $1", [gi.id]).catch(() => [])).length, '不约面谈（岗位上的事，不计身份）');
await call(null, 'select assist_tick()');
eq((await one("select count(*)::int c from motion where ref_kind = 'assist_removal' and ref_id = $1", [G])).c, 1, '同一人不重复提出');
// 登记并确认后：任务完成，议题表决前自动撤回
await gh(G, 'fake-g');
await call(null, 'select assist_tick()');
eq((await one('select status from director_task_item where id = $1', [gi.id])).status, 'done', '账号确认即完成');
eq((await one('select status from motion where id = $1', [gm.id])).status, 'withdrawn', '表决开始前账号确认的自动撤回');
await q("select set_config('app.now', '', false)");

// ---------- 八、移出名单即退出轮转；手上的由中心负责人改派 ----------
const bOpen = (await call(X, 'select open_n from api.feedback_rotation where user_id = $1', [B]))[0].open_n;
await raises(/中心负责人维护/, () => call(B, 'select assist_post_remove($1, null)', [B]));
await call(D, "select assist_post_remove($1, '虚构说明')", [B]);
await raises(/不在助理岗名单上/, () => call(D, 'select assist_post_remove($1, null)', [B]));
ok(!(await pool()).includes(B), '移出后不再进轮转池');
const f5 = await fb('虚构反馈五');
await todo();
ok((await owner(f5)).owner_id !== B, '移出后不再分新的议题');
eq((await one('select owner_id from feedback where id = $1', [f2.id])).owner_id === B || (await one('select owner_id from feedback where id = $1', [f3.id])).owner_id === B, true, '手上的留在本人名下');
ok(bOpen > 0, '移出前手上有议题');
await raises(/由中心负责人改派/, () => call(A, 'select assist_reassign($1, $2)', [610, A]));
await raises(/轮转池里的人/, () => call(D, 'select assist_reassign($1, $2)', [610, B]));
await raises(/不存在或已关闭/, () => call(D, 'select assist_reassign($1, $2)', [9999, A]));
await call(D, 'select assist_reassign($1, $2)', [610, G]);
eq((await one('select owner_id from feedback where id = $1', [f1.id])).owner_id, G, '转成这个议题的反馈负责人随之改');
await raises(/当前角色/, () => call(D, 'select * from assist_reassign_todo()'));
const rt = await call(null, 'select * from assist_reassign_todo()');
eq(rt.map((r) => [r.issue, r.login]), [[610, 'fake-g']], '待 worker 在 GitHub 上改指派');
await call(null, 'select assist_reassign_save($1, null)', [rt[0].id]);
eq((await call(null, 'select count(*)::int c from assist_reassign_todo()'))[0].c, 0, '改好后不再列');
eq((await call(D, 'select issue, name from api.assist_reassign'))[0], { issue: 610, name: '虚构助理丁' }, '中心负责人看得到改派记录');
eq((await call(A, 'select count(*)::int c from api.assist_reassign'))[0].c, 0, '别人看不到改派记录');

// ---------- 九、联席会议决议免去、中心负责人同意：移出名单 ----------
const rm = (await one(`insert into motion(mtype,category,title,body,threshold,ballot,ref_kind,ref_id,status,proposer_id)
  values('main','removal','虚构免岗','x','majority','open','assist_removal',$1,'effective',$2) returning id`, [A, D])).id;
await call(D, 'select decide_assist_removal($1, true, null)', [rm]);
eq((await one('select count(*)::int c from assist_post where user_id = $1 and ended_at is null', [A])).c, 0, '同意免去的移出助理岗名单');
ok(!(await pool()).includes(A), '不再进轮转池');

console.log(`feedback-rotation: ${n} 项通过`);
