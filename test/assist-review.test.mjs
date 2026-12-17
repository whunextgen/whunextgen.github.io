// 助理轮转（0323）：GitHub 账号确认、webhook 记议题与 PR（按投递去重）、计时暂停与恢复、按期与逾期、不处理的不计、改派、
// 每期按期完成率、免去助理岗位的议题（两种触发、28 天内不再提、数据恢复自动撤回）、中心负责人决定、名义币、反馈被采纳、每日提醒。
// 只用虚构人员和虚构的 GitHub 账号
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
const user = async (name, role = 'member') => {
  const id = (await q("insert into app_user(name, role, feishu_open_id) values($1, $2, 'demo-open-' || md5($1)) returning id", [name, role]))[0].id;
  await q("insert into person(name, user_id, status) values($1, $2, 'active')", [name, id]);
  return id;
};
// 北京时间
const at = async (s) => { const ts = `${s}+08`; await q("select set_config('app.now', $1, false), set_config('app.today', $2, false)", [ts, s.slice(0, 10)]); };
await q("update path_param set value = to_jsonb('2026-12-14T00:00:00+08'::timestamptz) where key = 'assist_review_from'");

const D = await user('虚构中心负责人', 'director'), F = await user('虚构人员岗', 'finance'), M = await user('虚构成员');
const A1 = await user('虚构助理甲'), A2 = await user('虚构助理乙'), A3 = await user('虚构助理丙'), A4 = await user('虚构助理丁');
const O = await user('虚构反馈负责人');
await q("update feedback_route set owner_id = $1 where page in ('resource', 'plan')", [A2]);
await q("update feedback_route set owner_id = $1 where page = 'budget'", [O]);

// ---------- 一、GitHub 账号：本人填、中心负责人或有人员维护权限的人确认；只有本人和他们看得到 ----------
await at('2026-12-13 09:00');
await call(A1, 'select set_github_login($1)', ['fake-alpha']);
await call(A2, 'select set_github_login($1)', ['@Fake-Beta']);
await call(A3, 'select set_github_login($1)', ['fake-gamma']);
await call(A4, 'select set_github_login($1)', ['fake-delta']);
await raises(/已经有人登记/, () => call(M, 'select set_github_login($1)', ['FAKE-ALPHA']));
await raises(/字母、数字和连字符/, () => call(M, 'select set_github_login($1)', ['bad login']));
await raises(/请先登录/, () => call(null, 'select set_github_login($1)', ['fake-x']));
await raises(/中心负责人或有人员维护权限的人/, () => call(M, 'select confirm_github_login($1, true)', [A1]));
await raises(/中心负责人或有人员维护权限的人/, () => call(A1, 'select confirm_github_login($1, true)', [A1]));
assert.equal((await q("select login from github_account where user_id = $1", [A2]))[0].login, 'Fake-Beta'); n++;
assert.ok((await q("select 1 from feishu_outbox where user_id = $1 and payload->>'text' like 'GitHub 账号待确认：%'", [D])).length >= 1); n++;
assert.equal((await call(M, 'select count(*)::int c from api.github_account'))[0].c, 0); n++;
assert.deepEqual((await call(A1, 'select login, confirmed_at, mine from api.github_account')).map((r) => [r.login, r.confirmed_at, r.mine]), [['fake-alpha', null, true]]); n++;
assert.equal((await call(F, 'select count(*)::int c from api.github_account'))[0].c, 4); n++;
await call(F, 'select confirm_github_login($1, true)', [A1]);
await call(D, 'select confirm_github_login($1, true)', [A2]);
await call(D, 'select confirm_github_login($1, true)', [A3]);
assert.ok((await call(A1, 'select confirmed_at from api.github_account'))[0].confirmed_at); n++;
// 退回：删掉登记，本人重填
await call(M, 'select set_github_login($1)', ['fake-member']);
await call(D, 'select confirm_github_login($1, false)', [M]);
assert.equal((await q('select count(*)::int c from github_account where user_id = $1', [M]))[0].c, 0); n++;
// 改了账号要重新确认；同一个账号再写一遍不变
await call(A1, 'select set_github_login($1)', ['fake-alpha']);
assert.ok((await q('select confirmed_at from github_account where user_id = $1', [A1]))[0].confirmed_at); n++;

// ---------- 二、webhook：按投递编号去重 ----------
let dn = 0;
const ev = (event, p, delivery = `d-${++dn}`) => call(null, 'select assist_github_event($1, $2, $3::jsonb) v', [delivery, event, JSON.stringify(p)]).then((r) => r[0].v);
const issue = (action, number, assignee, more = {}) => ev('issues', { kind: 'issue', action, number, title: `示例议题 ${number}`, url: `https://github.com/example/repo/issues/${number}`, state: 'open', assignee, ...more });
const pr = (action, number, author, more = {}) => ev('pull_request', { kind: 'pr', action, number, title: `示例 PR ${number}`, body: '', branch: `feat-x`, author, draft: false, state: 'open', merged: false, ...more });
const changes = (number, author, more = {}) => ev('pull_request_review', { kind: 'review', action: 'submitted', review_state: 'changes_requested', number, title: `示例 PR ${number}`, body: '', branch: 'feat-x', author, draft: false, state: 'open', ...more });
const item = async (issueNo, login) => (await q('select * from assist_item where issue = $1 and lower(login) = $2 order by created_at desc limit 1', [issueNo, login]))[0];
const view = (uid, sql, p = []) => call(uid, sql, p);

await raises(/当前角色/, () => call(A1, "select assist_github_event('x', 'issues', '{}'::jsonb)"));
await at('2026-12-14 10:00');
assert.equal(await issue('assigned', 101, 'fake-alpha', {}, ), true); n++;
assert.equal(await ev('issues', { kind: 'issue', action: 'assigned', number: 101, title: '示例议题 101', state: 'open', assignee: 'fake-alpha' }, 'd-1'), false); n++;   // 重投
assert.equal((await q('select count(*)::int c from assist_item where issue = 101'))[0].c, 1); n++;
for (const k of [102, 103, 105]) await issue('assigned', k, 'fake-alpha');
await issue('assigned', 104, 'fake-alpha');
await issue('assigned', 111, 'fake-gamma');
await issue('assigned', 109, 'fake-delta');
assert.equal(new Date((await item(101, 'fake-alpha')).started_at).toISOString(), '2026-12-14T02:00:00.000Z'); n++;
// 未确认的账号不计
assert.equal((await view(D, 'select count(*)::int c from api.assist_item where issue = 109'))[0].c, 0); n++;
// 上线前的不计：上线时间之前的指派不起算（上线时开着的由补齐从上线时起算，见下面「补齐」）
await q("update path_param set value = to_jsonb('2026-12-14T11:00:00+08'::timestamptz) where key = 'assist_review_from'");
await issue('assigned', 199, 'fake-alpha');
assert.equal(await item(199, 'fake-alpha'), undefined); n++;
await q("update path_param set value = to_jsonb('2026-12-14T00:00:00+08'::timestamptz) where key = 'assist_review_from'");

// ---------- 改派：原来的人不计，新的人重新起算 ----------
await at('2026-12-15 10:00');
await issue('assigned', 104, 'fake-beta');
assert.equal((await item(104, 'fake-alpha')).ended, 'dropped'); n++;
assert.equal(new Date((await item(104, 'fake-beta')).started_at).toISOString(), '2026-12-15T02:00:00.000Z'); n++;
await issue('closed', 111, 'fake-gamma', { state: 'closed', state_reason: 'completed' });
await pr('opened', 201, 'fake-alpha', { draft: true, body: '修好了。\n\nCloses #101' });
assert.equal((await item(101, 'fake-alpha')).paused_since, null); n++;   // 草稿不暂停
assert.deepEqual((await q('select issues from gh_pr where number = 201'))[0].issues, [101]); n++;

// ---------- 暂停：PR 待审时暂停 ----------
await at('2026-12-15 12:00');
await pr('ready_for_review', 201, 'fake-alpha', { body: '修好了。\n\nCloses #101' });
assert.ok((await item(101, 'fake-alpha')).paused_since); n++;
await pr('opened', 202, 'fake-beta', { branch: 'fix/104-title', body: 'Refs #104' });   // 只认关联关键字（0400），分支名里的数字不算
assert.deepEqual((await q('select issues from gh_pr where number = 202'))[0].issues, [104]); n++;
assert.ok((await item(104, 'fake-beta')).paused_since); n++;
assert.deepEqual((await q("select gh_links('Fixes #12, see #3 and issue#7, refs #9', 'issue-45-x') v"))[0].v, [9, 12]); n++;
assert.deepEqual((await q("select gh_closes('Fixes #12, refs #9, closes: #4') v"))[0].v, [4, 12]); n++;
assert.deepEqual((await q("select gh_links('', 'v2-fix') v"))[0].v, []); n++;

// ---------- 重新打开：完成不满 7 天的作废，按当前指派重新起算 ----------
await at('2026-12-16 10:00');
await issue('reopened', 111, 'fake-gamma');
assert.equal((await q("select count(*)::int c from assist_item where issue = 111 and ended = 'voided'"))[0].c, 1); n++;
assert.equal(new Date((await item(111, 'fake-gamma')).started_at).toISOString(), '2026-12-16T02:00:00.000Z'); n++;
await at('2026-12-16 11:00');
await issue('closed', 111, 'fake-gamma', { state: 'closed', state_reason: 'completed' });

// ---------- 恢复：审查要求修改后照常计时，下一次推送再暂停 ----------
await at('2026-12-16 12:00');
await changes(201, 'fake-alpha');
await changes(202, 'fake-beta', { branch: 'fix/104-title', body: 'Refs #104' });
let i101 = await item(101, 'fake-alpha');
assert.equal(i101.paused_since, null); assert.equal(Number(i101.paused_sec), 24 * 3600); n++;
await at('2026-12-16 13:00');
let rows = await view(A1, "select issue, status, hours_left from api.assist_item where finished_at is null order by issue");
assert.equal(rows.find((r) => r.issue === 101).status, 'open'); assert.equal(Number(rows.find((r) => r.issue === 101).hours_left), 21); n++;
assert.equal(rows.find((r) => r.issue === 102).status, 'overdue'); n++;
assert.equal((await view(A2, 'select count(*)::int c from api.assist_item where user_id <> $1', [A2]))[0].c, 0); n++;   // 只看到自己的
assert.equal(Number((await view(D, 'select hours_left from api.assist_item where issue = 104'))[0].hours_left), 45); n++;   // 12-15 10:00 起 + 48 + 暂停 24 小时
await at('2026-12-16 18:00');
await pr('synchronize', 201, 'fake-alpha', { body: '修好了。\n\nCloses #101' });
assert.ok((await item(101, 'fake-alpha')).paused_since); n++;
assert.equal((await view(A1, 'select status from api.assist_item where issue = 101'))[0].status, 'paused'); n++;

// ---------- 按期与逾期；不处理的不计 ----------
await at('2026-12-17 12:00');
await issue('closed', 102, 'fake-alpha', { state: 'closed', state_reason: 'completed' });
await at('2026-12-17 18:00');
await pr('closed', 201, 'fake-alpha', { state: 'closed', merged: true, body: '修好了。\n\nCloses #101' });
await issue('closed', 101, 'fake-alpha', { state: 'closed', state_reason: 'completed' });   // GitHub 随合并关闭议题，不重复
await issue('closed', 103, 'fake-alpha', { state: 'closed', state_reason: 'not_planned' });
i101 = await item(101, 'fake-alpha');
assert.equal(i101.finish_kind, 'merged'); assert.equal(Number(i101.paused_sec), 48 * 3600); n++;
rows = await view(A1, 'select issue, status, on_time, due_at from api.assist_item order by issue');
assert.deepEqual(rows.map((r) => [r.issue, r.status]), [[101, 'ontime'], [102, 'late'], [105, 'overdue']]); n++;   // 103 不计
assert.equal(new Date(rows[0].due_at).toISOString(), '2026-12-18T02:00:00.000Z'); n++;
await at('2026-12-19 10:00');
await issue('closed', 105, 'fake-alpha', { state: 'closed', state_reason: 'completed' });

// ---------- 每期按期完成率 ----------
await at('2026-12-20 10:00');
let per = await view(A1, 'select period_start, due_n, ontime_n, rate, ended from api.assist_period');
assert.deepEqual(per.map((r) => [r.period_start.toISOString().slice(0, 10), r.due_n, r.ontime_n, Number(r.rate), r.ended]), [['2026-12-07', 3, 1, 0.3333, false]]); n++;
assert.equal(await call(null, 'select assist_check_tick() v').then((r) => r[0].v), 0); n++;   // 这一期还没结束
const motions = (u) => q("select m.* from motion m where m.ref_kind = 'assist_removal' and m.ref_id = $1 order by m.created_at", [u]);

// ---------- 触发：最近一个结束的一期按期完成率低于 50% ----------
await at('2026-12-21 09:30');
assert.equal(await call(null, 'select assist_check_tick() v').then((r) => r[0].v), 2); n++;   // 甲 1/3；乙 0/1（#104 到期未完成）
assert.equal(await call(null, 'select assist_check_tick() v').then((r) => r[0].v), 0); n++;   // 再跑不重复
let m1 = (await motions(A1));
assert.equal(m1.length, 1); n++;
assert.equal(m1[0].title, '建议免去 虚构助理甲 的助理岗位'); n++;
// 提议人是确认这位助理 GitHub 账号、让他进入轮转的人（0402），不再固定取最早的中心负责人
assert.deepEqual([m1[0].category, m1[0].ballot, m1[0].threshold, m1[0].status, m1[0].proposer_id], ['personnel', 'secret', 'majority', 'seconded', F]); n++;
assert.deepEqual(m1[0].subjects, [A1]); n++;
assert.match(m1[0].body, /12-07 至 12-20：到期 3 项，按期完成 1 项，按期完成率 33%/); n++;
assert.match(m1[0].body, /依据：12-07 一期按期完成率 33%，低于 50%/); n++;
assert.match(m1[0].body, /最近一个结束、有到期议题的一期按期完成率低于 50%，或有议题逾期超过 3 天的/); n++;
assert.match(m1[0].body, /不记名表决，过半数同意通过；虚构助理甲 回避表决，可以到会申辩/); n++;
assert.equal((await motions(A3)).length, 0); n++;   // 丙 12-07 一期按期
assert.equal((await q('select motion_can_vote($1, $2) v', [m1[0].id, A1]))[0].v, false); n++;   // 本人回避表决
assert.ok((await q("select 1 from feishu_outbox where user_id = $1 and payload->>'text' like '联席会议议题：正则按轮转规则提出%'", [A1])).length); n++;
const board = await view(D, 'select name, motion, open_n, periods, routes from api.assist_board order by name');
assert.equal(board.find((b) => b.name === '虚构助理甲').motion.seq, m1[0].seq); n++;
assert.equal(board.find((b) => b.name === '虚构助理乙').routes.length, 2); n++;
assert.equal((await view(A1, 'select count(*)::int c from api.assist_board'))[0].c, 1); n++;

await at('2026-12-21 10:00');
await issue('assigned', 106, 'fake-alpha');
await at('2026-12-22 10:00');
await issue('closed', 106, 'fake-alpha', { state: 'closed', state_reason: 'completed' });
await issue('assigned', 108, 'fake-gamma');

// ---------- 名义币：完成满 7 天才发，每人每个议题一次；作废的那次不发 ----------
await at('2026-12-24 17:00');
await call(null, 'select assist_award_tick()');
const awards = (u) => q("select code, source_key, amount::int a from coin_task_award where user_id = $1 and code in ('issue_ontime','issue_late') order by source_key", [u]);
assert.deepEqual((await awards(A1)).map((r) => [r.code, r.source_key, r.a]), [['issue_late', 'issue:102', 10]]); n++;
assert.deepEqual((await awards(A3)).map((r) => [r.code, r.source_key, r.a]), [['issue_ontime', 'issue:111', 20]]); n++;
await at('2026-12-24 19:00');
await call(null, 'select assist_award_tick()'); await call(null, 'select assist_award_tick()');
assert.deepEqual((await awards(A1)).map((r) => [r.code, r.source_key, r.a]), [['issue_ontime', 'issue:101', 20], ['issue_late', 'issue:102', 10]]); n++;
assert.equal((await q("select count(*)::int c from coin_ledger where user_id = $1 and kind = 'task' and note like '议题 #%'", [A1]))[0].c, 2); n++;

// ---------- 触发：有议题逾期超过 3 天 ----------
await at('2026-12-27 09:00');
await call(null, 'select assist_check_tick()');
assert.equal((await motions(A3)).length, 0); n++;   // 逾期 2.96 天
await at('2026-12-27 11:00');
await call(null, 'select assist_check_tick()');
let m3 = await motions(A3);
assert.equal(m3.length, 1); n++;
assert.match(m3[0].body, /依据：有议题逾期超过 3 天/); n++;
assert.match(m3[0].body, /#108 示例议题 108：已逾期 3\.0 天/); n++;
assert.equal((await q('select reason from assist_motion where motion_id = $1', [m3[0].id]))[0].reason, 'overdue'); n++;

// ---------- 自动撤回：表决开始前，最近一期达标、没有逾期超过 3 天的 ----------
await at('2027-01-04 10:00');
await call(null, 'select assist_check_tick()');
m1 = await motions(A1);
assert.equal(m1[0].status, 'withdrawn'); assert.match(m1[0].note, /自动撤回/); n++;
assert.equal((await motions(A2))[0].status, 'seconded'); n++;   // 乙仍逾期
assert.equal((await motions(A3))[0].status, 'seconded'); n++;   // 丙 12-21 一期 0%
await issue('assigned', 107, 'fake-alpha');

// ---------- 28 天内不再提；之后两种都满足也只提一份 ----------
await at('2027-01-09 11:00');
await call(null, 'select assist_check_tick()');
assert.equal((await motions(A1)).length, 1); n++;
await at('2027-01-19 11:00');
await call(null, 'select assist_check_tick()'); await call(null, 'select assist_check_tick()');
m1 = await motions(A1);
assert.equal(m1.length, 2); assert.equal(m1[1].status, 'seconded'); n++;
assert.match(m1[1].body, /#107 示例议题 107：已逾期/); n++;
// 参数在 path_param：逾期天数调大后不再触发新的（已有的照旧）
await q("update path_param set value = to_jsonb(30) where key = 'assist_overdue_days'");
assert.equal((await q("select assist_param('assist_overdue_days', 3) v"))[0].v, '30'); n++;
await q("update path_param set value = to_jsonb(3) where key = 'assist_overdue_days'");

// ---------- 自动提出的免去助理岗位议题不给挂名的中心负责人发「提案列入议程」的币；别的议题照发 ----------
const plain = (await q("insert into motion (mtype, category, title, body, proposer_id, threshold, ballot, status, seconded_at) values ('main', 'other', '虚构的普通议题', '正文', $1, 'majority', 'open', 'seconded', now()) returning id", [D]))[0].id;
await call(null, 'select coin_task_tick()');
const mot = await q("select source_key from coin_task_award where user_id = $1 and code = 'motion'", [D]);
assert.ok(mot.some((r) => r.source_key === plain)); n++;
assert.equal(mot.filter((r) => r.source_key !== plain).length, 0); n++;
assert.ok((await q("select count(*)::int c from motion where ref_kind = 'assist_removal' and status <> 'withdrawn'"))[0].c >= 3); n++;
// 类别仍记为 personnel，网页上显示「免去岗位」
const cs = readFileSync('web/src/council.tsx', 'utf8');
assert.match(cs, /ref_kind === 'assist_removal' \? t\('免去岗位'\)/); assert.doesNotMatch(cs, /CAT\[m\.category\]\}/); n++;

// ---------- 生效后中心负责人决定：同意的收回反馈分工并记下 ----------
const m2 = (await motions(A2))[0];
await q("update motion set status = 'effective', decided_at = now() where id = $1", [m2.id]);
await q("select motion_apply($1, 'effective')", [m2.id]);
assert.ok((await q("select 1 from feishu_outbox where user_id = $1 and payload->>'text' like '%免去助理岗位的建议待决定%'", [D])).length); n++;
assert.equal((await call(D, 'select can_decide_assist from api.council_motion where id = $1', [m2.id]))[0].can_decide_assist, true); n++;
assert.equal((await call(F, 'select can_decide_assist from api.council_motion where id = $1', [m2.id]))[0].can_decide_assist, false); n++;
await raises(/由中心负责人决定/, () => call(F, 'select decide_assist_removal($1, true, null)', [m2.id]));
await raises(/已生效、尚未决定/, () => call(D, 'select decide_assist_removal($1, true, null)', [m1[1].id]));
await call(D, "select decide_assist_removal($1, true, '按决议执行')", [m2.id]);
assert.equal((await q("select count(*)::int c from feedback_route where owner_id = $1", [A2]))[0].c, 0); n++;
// 在手的议题移交：计时结束，中心负责人收到一项移交任务（0402）
assert.equal((await q("select count(*)::int c from assist_item where lower(login) = 'fake-beta' and finished_at is null and ended is null"))[0].c, 0); n++;
assert.match((await q("select title from task where assignee = $1 and title like '移交 GitHub 议题：%'", [D]))[0].title, /虚构助理乙 的 \d+ 个议题/); n++;
const rv = (await q('select pages, by_id, note from assist_revoke where motion_id = $1', [m2.id]))[0];
assert.deepEqual([rv.pages, rv.by_id, rv.note], [['plan', 'resource'], D, '按决议执行']); n++;
assert.equal((await q('select director_decision from motion where id = $1', [m2.id]))[0].director_decision, 'accepted'); n++;
await raises(/已生效、尚未决定/, () => call(D, 'select decide_assist_removal($1, false, null)', [m2.id]));
assert.equal((await q("select count(*)::int c from feedback_route where owner_id = $1", [O]))[0].c, 1); n++;   // 别人的分工不动

// ---------- 补齐：定时任务读 GitHub 一次；没有令牌时中心负责人导入 ----------
assert.equal((await call(null, 'select assist_backfill_needed() v'))[0].v, true); n++;
await raises(/当前角色/, () => call(D, "select assist_backfill('[]'::jsonb, '[]'::jsonb)"));
await call(null, "select assist_backfill($1::jsonb, $2::jsonb)", [JSON.stringify([{ number: 130, title: '补齐的议题', assignee: 'fake-alpha' }]), JSON.stringify([{ number: 230, title: 'PR', body: 'Fixes #130', author: 'fake-alpha', branch: 'x', draft: false }])]);
assert.equal((await call(null, 'select assist_backfill_needed() v'))[0].v, false); n++;
assert.ok((await item(130, 'fake-alpha')).paused_since); n++;   // 开着的 PR 一并补上，等审查的暂停
await raises(/由中心负责人导入/, () => call(F, "select assist_import('[]'::jsonb, '[]'::jsonb)"));
await call(D, "select assist_import($1::jsonb, '[]'::jsonb)", [JSON.stringify([{ number: 131, title: '导入的议题', assignee: 'fake-beta' }])]);
assert.ok(await item(131, 'fake-beta')); n++;

// ---------- 七、反馈被采纳得名义币 ----------
await at('2027-01-20 10:00');
const fb = async (k) => (await q("insert into feedback (user_id, body, page, issue_number, issue_url) values ($1, $2, '#/budget', $3, $4) returning id, seq", [M, `虚构反馈 ${k}`, 600 + k, `https://github.com/example/repo/issues/${600 + k}`]))[0];
const fbs = []; for (let k = 0; k < 24; k++) fbs.push(await fb(k));
const adopted = async () => (await q("select count(*) filter (where amount > 0)::int c, coalesce(sum(amount), 0)::int s from coin_task_award where user_id = $1 and code = 'feedback_adopted'", [M]))[0];
await raises(/关闭方式只能是/, () => call(O, 'select submit_feedback_reply($1, $2, true, $3)', [fbs[0].id, '好', 'later']));
await raises(/只有回复并关闭时/, () => call(O, 'select submit_feedback_reply($1, $2, false, $3)', [fbs[0].id, '好', 'adopted']));
await call(O, 'select submit_feedback_reply($1, $2, false)', [fbs[0].id, '收到，在看']);   // 原来的三个参数照旧可用
assert.equal((await adopted()).c, 0); n++;
await call(O, 'select submit_feedback_reply($1, $2, true, $3)', [fbs[0].id, '已采纳', 'adopted']);
await call(O, 'select submit_feedback_reply($1, $2, true, $3)', [fbs[1].id, '不需要改', 'wontfix']);
await call(O, 'select submit_feedback_reply($1, $2, true, $3)', [fbs[2].id, '重复了', 'duplicate']);
await call(O, 'select submit_feedback_reply($1, $2, true)', [fbs[3].id, '修好了']);   // 不选的按已修复
assert.deepEqual(await adopted(), { c: 0, s: 0 }); n++;   // 提交时不发，关闭发到 GitHub 之后才发（z 线）
await raises(/正在关闭/, () => call(O, 'select submit_feedback_reply($1, $2, true)', [fbs[3].id, '再关一次']));
for (const f of fbs.slice(0, 4)) {
  const rid = (await q('select id from feedback_reply where feedback_id = $1 and close', [f.id]))[0].id;
  await call(null, 'select feedback_reply_save($1, now(), null)', [rid]);
}
assert.deepEqual(await adopted(), { c: 2, s: 16 }); n++;
await raises(/已经关闭/, () => call(O, 'select submit_feedback_reply($1, $2, true)', [fbs[3].id, '再关一次']));
await call(O, 'select submit_feedback_reply($1, $2, false)', [fbs[3].id, '补一句']);   // 已关闭的照样能回复
const reasons = await call(null, 'select feedback_close_reason(r.id) v, r.close_kind from (select id, close_kind from feedback_reply where feedback_id = any($1) and close) r order by close_kind', [[fbs[0].id, fbs[1].id, fbs[2].id, fbs[3].id]]).catch(() => null);
assert.equal(reasons, null); n++;   // 登录用户调不到（下面以定时任务身份查）
const rs = await q('select close_kind, feedback_close_reason(id) v from feedback_reply where close order by close_kind');
assert.deepEqual(rs.map((r) => [r.close_kind, r.v]), [['adopted', 'completed'], ['duplicate', 'duplicate'], ['fixed', 'completed'], ['wontfix', 'not_planned']]); n++;
// GitHub 上以「完成」关闭的反馈议题记为已修复；重投不重复；不处理的不发
await q("insert into gh_pr(number, title, state, merged_at, issues) values (9604, '虚构修复', 'closed', now(), '{604}')");   // 0541：有关联且已合并的 PR 才记已修复
await issue('closed', 604, null, { state: 'closed', state_reason: 'completed' });
await issue('closed', 604, null, { state: 'closed', state_reason: 'completed' });
await issue('closed', 605, null, { state: 'closed', state_reason: 'not_planned' });
await issue('closed', 600, null, { state: 'closed', state_reason: 'completed' });   // 已在正则里采纳过
assert.deepEqual(await adopted(), { c: 3, s: 24 }); n++;
// 每人每季度最多 20 次
for (const f of fbs.slice(6)) await q('select feedback_adopt_award($1)', [f.id]);
assert.deepEqual(await adopted(), { c: 20, s: 160 }); n++;
// 提交反馈本身不再得币
assert.doesNotMatch((await q("select pg_get_functiondef('public.coin_task_tick()'::regprocedure) d"))[0].d, /'feedback', f\.id::text, 6/); n++;
assert.equal((await q("select amount::int a, quarter_cap from coin_task_rule where code = 'feedback_adopted'"))[0].quarter_cap, 20); n++;

// ---------- 八、每日提醒：9 点以后一人一天一张；有逾期的标出，中心负责人另收一张汇总 ----------
await q("delete from feishu_outbox");
await q("delete from assist_remind_sent");
await at('2027-01-20 08:59');
assert.equal((await call(null, 'select assist_remind_tick() v'))[0].v, 0); n++;
await raises(/当前角色/, () => call(D, 'select assist_remind_tick()'));
await at('2027-01-20 09:10');
const sent = await call(null, 'select assist_remind_tick() v');
assert.ok(sent[0].v >= 3); n++;
const card = async (u) => (await q("select payload from feishu_outbox where user_id = $1 and payload ? 'card' order by id", [u])).map((r) => r.payload);
const c1 = await card(A1);
assert.equal(c1.length, 1); n++;
assert.equal(c1[0].card.title, '轮转提醒：有议题已逾期'); assert.equal(c1[0].card.tone, 'back'); n++;
assert.ok(c1[0].card.sections[0].items.some((x) => /^#107 示例议题 107 · 已逾期 14 天$/.test(x)), JSON.stringify(c1[0].card.sections)); n++;
assert.ok(c1[0].card.sections[0].items.some((x) => /^#130 补齐的议题 · 等待审查，计时暂停$/.test(x))); n++;
assert.equal(c1[0].card.buttons[0].url, '#/tasks/rotation'); n++;
// 乙已免去助理岗位（0402）：账号停用，不再提醒、不再计
assert.equal((await card(A2)).length, 0); n++;
assert.deepEqual((await q('select active, inactive_reason from github_account where user_id = $1', [A2])).map((r) => [r.active, r.inactive_reason]), [[false, '免去助理岗位']]); n++
const cd = await card(D);
assert.equal(cd.length, 1); assert.equal(cd[0].card.title, '轮转：逾期议题汇总'); n++;
assert.ok(cd[0].card.sections[0].items.some((x) => x.startsWith('虚构助理甲：#107 示例议题 107（已逾期 14 天）'))); n++;
assert.equal((await card(A4)).length, 0); n++;   // 账号未确认的不发
assert.equal((await card(M)).length, 0); n++;
await at('2027-01-20 15:00');
assert.equal((await call(null, 'select assist_remind_tick() v'))[0].v, 0); n++;   // 一天一张
await at('2027-01-21 09:00');
assert.ok((await call(null, 'select assist_remind_tick() v'))[0].v >= 3); n++;
// 还没到期的写「剩 X 小时」
await issue('assigned', 140, 'fake-gamma');
await q("delete from assist_remind_sent where user_id = $1", [A3]);
await call(null, 'select assist_remind_tick()');
assert.ok((await card(A3)).at(-1).card.sections[0].items.includes('#140 示例议题 140 · 剩 48 小时')); n++;

// ---------- 大小写：登记的账号带大写，GitHub 推来的（worker 已转小写）或导入的写法不同，照样认到同一个人 ----------
{
  const X = await user('虚构助理戊'), Y = await user('虚构成员己');
  await call(X, 'select set_github_login($1)', ['Octo-Example']);
  await raises(/已经有人登记/, () => call(Y, 'select set_github_login($1)', ['octo-EXAMPLE']));   // 只差大小写的算同一个账号
  await raises(/duplicate key|unique/i, () => q("insert into github_account (user_id, login) values ($1, 'OCTO-example')", [Y]));
  await call(D, 'select confirm_github_login($1, true)', [X]);
  await call(X, 'select set_github_login($1)', ['octo-example']);   // 本人换个大小写重填，不算换账号，确认还在
  assert.ok((await q('select confirmed_at from github_account where user_id = $1', [X]))[0].confirmed_at); n++;
  assert.equal((await q('select login from github_account where user_id = $1', [X]))[0].login, 'Octo-Example'); n++;
  await at('2027-01-22 10:00');
  await issue('assigned', 150, 'octo-example');
  await issue('assigned', 151, 'Octo-Example');
  await call(D, "select assist_import($1::jsonb, '[]'::jsonb)", [JSON.stringify([{ number: 152, title: '导入的议题', assignee: 'OCTO-EXAMPLE' }])]);
  assert.deepEqual((await q("select issue, login from assist_item where issue in (150, 151, 152) order by issue")).map((r) => [r.issue, r.login]),
    [[150, 'octo-example'], [151, 'octo-example'], [152, 'octo-example']]); n++;
  assert.equal((await q('select assist_uid($1) v', ['OCTO-Example']))[0].v, X); n++;
  // 轮转页：本人和中心负责人都看到这三条属于他，总览里是已确认、3 条未完成
  assert.deepEqual((await view(X, 'select issue from api.assist_item where finished_at is null order by issue')).map((r) => r.issue), [150, 151, 152]); n++;
  const b = (await view(D, 'select login, confirmed_at, open_n from api.assist_board where user_id = $1', [X]))[0];
  assert.ok(b.confirmed_at); assert.equal(b.open_n, 3); n++;
  // 议题任务也建给他
  assert.equal((await q("select count(*)::int c from task t join assist_item i on i.id = t.assist_item_id where t.assignee = $1 and i.issue in (150, 151, 152)", [X]))[0].c, 3); n++;
  // PR 作者写法不同也停表；要求修改的 PR 进提醒卡片
  await pr('opened', 250, 'OCTO-example', { body: 'Closes #150' });
  assert.ok((await item(150, 'octo-example')).paused_since); n++;
  await changes(250, 'Octo-Example', { body: 'Closes #150' });
  assert.equal((await view(D, 'select changes_prs from api.assist_board where user_id = $1', [X]))[0].changes_prs.length, 1); n++;
  assert.equal((await q('select assist_remind_card($1) v', [X]))[0].v.sections[1].items.length, 1); n++;
  // 合并后完成，计入按期完成率
  await pr('closed', 250, 'octo-example', { body: 'Closes #150', state: 'closed', merged: true });
  assert.equal((await item(150, 'octo-example')).finish_kind, 'merged'); n++;
  const p = await view(D, 'select ontime_n from api.assist_period where user_id = $1', [X]);
  assert.equal(p.reduce((s, r) => s + r.ontime_n, 0), 1); n++;
  // 反馈转议题：负责人的账号按登记的写法给出
  await q("update feedback_route set owner_id = $1 where page = 'seminar'", [X]);
  await q("insert into feedback (user_id, body, page) values ($1, '大小写示例反馈', '#/seminar')", [Y]);
  assert.equal((await call(null, "select owner_login from feedback_todo() where body = '大小写示例反馈'"))[0].owner_login, 'Octo-Example'); n++;
}

// ---------- 用语 ----------
const texts = [readFileSync('supabase/migrations/0323_assist_review.sql', 'utf8'), readFileSync('web/src/pages/Rotation.tsx', 'utf8'),
  ...(await q('select payload::text t from feishu_outbox')).map((r) => r.t), ...(await q("select body t from motion where ref_kind = 'assist_removal'")).map((r) => r.t)];
for (const s of texts) assert.doesNotMatch(s, /请假|缺席|补看/);
n++;

console.log(`assist-review: ${n} 项通过`);
