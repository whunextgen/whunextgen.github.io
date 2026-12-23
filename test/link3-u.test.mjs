// 联动修补第三轮 u 线（0570–0572）。只用虚构人员、虚构 GitHub 账号和虚构日历编号。核对：
// 一、GitHub 议题指派：建「GitHub 议题」任务、私信助理开始计时；任务不能在正则里手动办结或新建；任务待办不重复列
// 二、合并或以完成关闭：任务办结（视同验收）
// 三、议题重新打开：最近一次完成作废（过了 7 天也作废），已发的轮转币收回并私信；任务撤销，重新指派另起一项
// 四、反馈议题以完成关闭：正则里选定的关闭方式照旧；采纳币只经 feedback.closed 事件发
// 五、办结一条路：财务人事会议交办事项办结也查步骤、私信指派人
// 六、财务人事会议数据区间：到点没开的不算上一次
// 七、按人按期出勤：人事岗看得到，普通成员看不到；补登另计
// 八、集群账号按编号绑定后私信本人
// 九、财务人事会议排期规则：每周一次；改日子后往后各场跟着改，规则以外日子的旧日程撤掉、不再读进来
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
await db.exec("update path_param set value = to_jsonb('2026-12-01T00:00:00+08'::timestamptz) where key = 'assist_review_from'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, uid, sql, p = []) => { await assert.rejects(call(uid, sql, p), re); n++; };
const BANNED = /请假|缺席|补看/;
let seen = 0;
const fresh = async (uid) => { const r = await q('select id, user_id, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return uid ? r.filter((x) => x.user_id === uid) : r; };

let seq = 0;
const user = async (name, role = 'member', rank = 'intern') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testu3xxxx${String(++seq).padStart(2, '0')}`]))[0].id;
  await q("insert into person(name,user_id,status,rank,joined_on) values($1,$2,'active',$3,'2026-01-01')", [name, id, rank]);
  return id;
};
const grant = (u, code) => q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [u, code]);
const D = await user('虚构主任', 'director', 'director');
const A = await user('虚构助理甲', 'member', 'assistant');
const B = await user('虚构助理乙', 'member', 'assistant');
const M = await user('虚构成员');
const H = await user('虚构人事', 'member', 'assistant'); await grant(H, 'hr');
const S = await user('虚构秘书', 'member', 'assistant'); await grant(S, 'assistant');
const SY = await user('虚构同步'); await grant(SY, 'cluster');

// ---------- 一、指派 ----------
at('2026-12-14T09:00:00+08:00');
await call(A, 'select set_github_login($1)', ['fake-u3-alpha']);
await call(B, 'select set_github_login($1)', ['fake-u3-beta']);
await call(D, 'select confirm_github_login($1, true)', [A]);
await fresh();
let dn = 0;
const ev = (p) => call(null, 'select assist_github_event($1, $2, $3::jsonb) v', [`u3-${++dn}`, 'issues', JSON.stringify(p)]);
const issue = (action, number, assignee, more = {}) => ev({ kind: 'issue', action, number, title: `示例议题 ${number}`, url: `https://github.com/example/repo/issues/${number}`, state: 'open', assignee, ...more });
const ghTask = (num) => q("select t.* from task t join assist_item i on i.id = t.assist_item_id where i.issue = $1 order by t.created_at", [num]);

await issue('assigned', 301, 'fake-u3-alpha');
let ts = await ghTask(301);
assert.equal(ts.length, 1); n++;
assert.equal(ts[0].type, 'gh_issue'); assert.equal(ts[0].assignee, A); assert.equal(ts[0].status, 'open'); n++;
assert.match(ts[0].title, /^GitHub 议题 #301 示例议题 301/); n++;
let dm = await fresh(A);
assert.equal(dm.length, 1); n++;
assert.match(dm[0].payload.text, /GitHub 议题 #301「示例议题 301」指派给你，开始计时：12月16日（周三）09:00 前完成/); n++;
// 正则里不能手动办结、撤销，也不能手动建这一类
await raises(/随 GitHub 议题办理/, A, 'select finish_task($1, null)', [ts[0].id]);
await raises(/随 GitHub 议题办理/, D, 'select cancel_task($1, $2)', [ts[0].id, '不要了']);
await raises(/不能手动建/, D, "select create_typed_task('gh_issue', '虚构', $1, null, null, null, null, null)", [A]);
// 待办：议题由 todo_src_f_github 列，任务待办不重复
assert.equal((await q("select count(*)::int c from my_todo_all where user_id = $1 and kind = 'f_gh_issue'", [A]))[0].c, 1); n++;
assert.equal((await q("select count(*)::int c from my_todo_all where user_id = $1 and obj_kind = 'task' and obj_id = $2", [A, ts[0].id]))[0].c, 0); n++;
// 账号还没确认的：不建任务、不私信；确认后补建
await issue('assigned', 302, 'fake-u3-beta');
assert.equal((await ghTask(302)).length, 0); n++;
assert.equal((await fresh(B)).length, 0); n++;
await call(D, 'select confirm_github_login($1, true)', [B]);
assert.equal((await ghTask(302))[0].assignee, B); n++;

// ---------- 二、以完成关闭：任务办结 ----------
at('2026-12-15T10:00:00+08:00');
await issue('closed', 301, 'fake-u3-alpha', { state: 'closed', state_reason: 'completed' });
ts = await ghTask(301);
assert.equal(ts[0].status, 'done'); assert.equal(ts[0].close_note, 'GitHub 上议题以完成关闭'); assert.ok(ts[0].accepted_at); n++;
// 改派：原任务撤销，新的办理人另起一项
await issue('assigned', 302, 'fake-u3-alpha');
const t302 = await ghTask(302);
assert.deepEqual(t302.map((x) => [x.assignee, x.status]), [[B, 'cancelled'], [A, 'open']]); n++;

// ---------- 三、重新打开：过了 7 天也作废，已发的币收回 ----------
at('2026-12-23T10:00:00+08:00');
await call(null, 'select assist_award_tick()');
const award = () => q("select amount::int a from coin_task_award where user_id = $1 and source_key = 'issue:301'", [A]);
assert.deepEqual((await award()).map((r) => r.a), [20]); n++;
const bal = async (u) => Number((await one("select coalesce(sum(remain), 0) s from coin_ledger where user_id = $1 and kind <> 'mint'", [u])).s);
const before = await bal(A);
await fresh();
at('2026-12-24T10:00:00+08:00');
await issue('reopened', 301, 'fake-u3-alpha');
assert.equal((await q("select count(*)::int c from assist_item where issue = 301 and ended = 'voided'"))[0].c, 1); n++;
assert.deepEqual(await award(), []); n++;
assert.equal(await bal(A), before - 20); n++;
assert.equal((await q("select count(*)::int c from coin_ledger where user_id = $1 and kind = 'adjust' and amount = -20", [A]))[0].c, 1); n++;
dm = await fresh(A);
assert.ok(dm.some((x) => /^名义币收回 20：议题 #301 按期完成，议题 #301 重新打开，那次完成作废/.test(x.payload.text))); n++;
assert.ok(dm.some((x) => /GitHub 议题 #301「示例议题 301」指派给你，开始计时/.test(x.payload.text))); n++;
ts = await ghTask(301);
assert.deepEqual(ts.map((x) => x.status), ['cancelled', 'open']); n++;
assert.equal(ts[0].close_note, '议题重新打开，那次完成作废'); n++;
// 再办完、满 7 天，照规则再发
await issue('closed', 301, 'fake-u3-alpha', { state: 'closed', state_reason: 'completed' });
at('2027-01-02T10:00:00+08:00');
await call(null, 'select assist_award_tick()');
assert.equal((await award()).length, 1); n++;

// ---------- 四、反馈议题以完成关闭 ----------
at('2027-01-03T10:00:00+08:00');
const fb = async (k) => (await q("insert into feedback (user_id, body, page, issue_number, issue_url) values ($1, $2, '#/budget', $3, $4) returning id", [M, `虚构反馈 ${k}`, 700 + k, `https://github.com/example/repo/issues/${700 + k}`]))[0].id;
const F0 = await fb(0), F1 = await fb(1);
await q("select feedback_set_status($1, 'closing', 'wontfix')", [F1]);   // 正则里选了不处理、还没发到 GitHub
await q("insert into gh_pr (number, title, state, merged_at, issues) values (9700, '虚构修复', 'closed', now(), '{700}')");   // 0590：没在正则选关闭方式的，有合并的 PR 才记已修复
await issue('closed', 700, null, { state: 'closed', state_reason: 'completed' });
await issue('closed', 701, null, { state: 'closed', state_reason: 'completed' });
const fs = async (id) => one('select status, close_kind, adopt_state from feedback where id = $1', [id]);
assert.deepEqual(await fs(F0), { status: 'closed', close_kind: 'fixed', adopt_state: 'paid' }); n++;
assert.equal((await fs(F1)).close_kind, 'wontfix'); assert.notEqual((await fs(F1)).adopt_state, 'paid'); n++;
assert.equal((await q("select count(*)::int c from coin_task_award where user_id = $1 and code = 'feedback_adopted'", [M]))[0].c, 1); n++;
// 0590：没选关闭方式、也没有合并 PR 的完成关闭：不记关闭方式、不发币
const F2 = await fb(2);
await issue('closed', 702, null, { state: 'closed', state_reason: 'completed' });
assert.deepEqual(await fs(F2), { status: 'closed', close_kind: null, adopt_state: 'none' }); n++;
assert.equal((await q("select count(*)::int c from coin_task_award where user_id = $1 and code = 'feedback_adopted'", [M]))[0].c, 1); n++;

// ---------- 五、办结一条路 ----------
const SS = (await one("insert into meeting_session (kind, held_on, starts_at, minutes, status) values ('finance', '2027-01-07', '2027-01-07T18:00:00+08', 60, 'scheduled') returning id")).id;
const T1 = (await one("insert into task (title, assignee, created_by, session_id) values ('虚构交办事项', $1, $2, $3) returning id", [M, D, SS])).id;
await q("insert into task_step (task_id, sort, text) values ($1, 1, '虚构步骤')", [T1]);
await raises(/尚有 1 步未完成/, M, 'select finmeet_item_update($1, true, $2)', [T1, '办完了']);
await q('update task_step set done = true where task_id = $1', [T1]);
await fresh();
await call(M, 'select finmeet_item_update($1, true, $2)', [T1, '办完了']);
assert.deepEqual(await one('select status, close_note, progress from task where id = $1', [T1]), { status: 'done', close_note: '办完了', progress: '办完了' }); n++;
dm = await fresh(D);
assert.equal(dm.length, 1); assert.match(dm[0].payload.text, /^交办事项已办结：虚构成员 办结了「虚构交办事项」：办完了/); n++;
assert.equal((await q("select count(*)::int c from object_event where obj_kind = 'task' and obj_id = $1 and event = 'finished'", [T1]))[0].c, 1); n++;
// 已办结的再选办结，只改说明，不再通知
await call(M, 'select finmeet_item_update($1, true, $2)', [T1, '补一句']);
assert.equal((await fresh(D)).length, 0); n++;
// 普通任务照旧
const T2 = (await one("insert into task (title, assignee, created_by) values ('虚构普通任务', $1, $2) returning id", [M, D])).id;
await call(M, 'select finish_task($1, null)', [T2]);
assert.match((await fresh(D))[0].payload.text, /虚构成员 已办结任务「虚构普通任务」/); n++;

// ---------- 六、数据区间 ----------
at('2027-01-10T10:00:00+08:00');
const S0 = (await one("insert into meeting_session (kind, held_on, starts_at, minutes, status) values ('finance', '2027-01-08', '2027-01-08T18:00:00+08', 60, 'missed') returning id")).id;
const S1 = (await one("insert into meeting_session (kind, held_on, starts_at, minutes, status) values ('finance', '2027-01-14', '2027-01-14T18:00:00+08', 60, 'scheduled') returning id")).id;
let b = await one('select * from finmeet_bounds($1)', [S1]);
assert.equal(b.prev_at, null); n++;                                    // 1 月 8 日那场没开，不算上一次
await q("update path_param set value = 'true'::jsonb where key = 'finmeet_prev_missed'");
b = await one('select * from finmeet_bounds($1)', [S1]);
assert.equal(new Date(b.prev_at).toISOString(), '2027-01-08T10:00:00.000Z'); n++;
await q("update path_param set value = 'false'::jsonb where key = 'finmeet_prev_missed'");
await q('delete from meeting_session where id = any($1)', [[S0, S1]]);

// ---------- 七、按人按期出勤 ----------
const E1 = (await one("insert into attend_event (kind, held_on, recorded_by, started_at) values ('lecture', '2027-01-10', $1, '2027-01-10T09:00:00+08') returning id", [H])).id;
await db.exec('alter table attend_event disable trigger council_closed');   // 以前开过的联席会议（0713 起不再新开）
const E2 = (await one("insert into attend_event (kind, held_on, recorded_by) values ('council', '2027-01-05', $1) returning id", [H])).id;
await q("insert into attend (event_id, user_id, status) values ($1, $2, 'present')", [E1, M]);
await q("insert into attend (event_id, user_id, status, source) values ($1, $2, 'present', 'backfill')", [E2, M]);
const per = (await one("select token_period('2027-01-10'::date)::text p")).p;
const row = (await call(H, 'select * from api.attend_summary where user_id = $1 and period_start = $2', [M, per]))[0];
assert.deepEqual([row.lecture, row.lecture_held, row.council, row.total, row.backfilled], [1, 1, 1, 2, 1]); n++;
assert.equal((await call(H, 'select count(distinct period_start)::int c from api.attend_summary'))[0].c, 6); n++;
assert.equal((await call(M, 'select count(*)::int c from api.attend_summary'))[0].c, 0); n++;

// ---------- 八、集群账号按编号绑定 ----------
await fresh();
await call(SY, 'select import_cluster_bindings($1::text::jsonb, true)', [JSON.stringify([{ user_id: M, username: 'demo_u3_m' }])]);
dm = await fresh(M);
assert.equal(dm.length, 1); assert.match(dm[0].payload.text, /^集群账号已绑定：集群用户名 demo_u3_m 已与你的正则账号对上/); n++;
await call(SY, 'select import_cluster_bindings($1::text::jsonb, true)', [JSON.stringify([{ user_id: M, username: 'demo_u3_m' }])]);
assert.equal((await fresh(M)).length, 0); n++;   // 没有变化的不再通知

// ---------- 九、财务人事会议排期规则 ----------
await q("insert into path_param (key, value) values ('calendar_id', to_jsonb('demo-cal@group.calendar.example'::text)) on conflict (key) do update set value = excluded.value");
at('2027-01-11T10:00:00+08:00');
// 规则前，日历上周四的重复日程读进来了一场
const tsec = (iso) => Math.floor(Date.parse(iso) / 1000);
const pull = (items) => call(null, 'select * from calendar_pull_save($1::text::jsonb)', [JSON.stringify(items)]);
await pull([{ id: 'demo_fin_thu_0114', summary: 'CLAIN-财务人事会议', start: tsec('2027-01-14T18:00:00+08:00'), end: tsec('2027-01-14T19:00:00+08:00') }]);
const fin = () => q("select held_on::text d, status, source, series_id is not null s from meeting_session where kind = 'finance' and held_on >= '2027-01-11' order by held_on, status");
assert.deepEqual((await fin()).map((r) => [r.d, r.status, r.source]), [['2027-01-14', 'scheduled', 'calendar']]); n++;
await raises(/财务人事会议由秘书岗或中心负责人设规则/, M, "select save_meeting_series('finance', '2027-01-14', '18:00', 60, null, true)");
// 设成每周四：日历读进来的那场归入规则，往后八周按周排出
await call(S, "select save_meeting_series('finance', '2027-01-14', '18:00', 60, null, true)");
let rows = await fin();
assert.equal(rows.filter((r) => r.status === 'scheduled').length, 8); n++;
assert.ok(rows.every((r) => r.s)); n++;
assert.equal((await q("select count(*)::int c from meeting_session where kind = 'finance' and held_on = '2027-01-14'"))[0].c, 1); n++;
assert.equal((await call(S, "select rule, weekday from api.meeting_series where kind = 'finance'"))[0].rule, 'weekly'); n++;
// 改到周五：周四各场撤掉，周五排出；日历上周四的旧日程不再读进来，单独改过时间的那一次照读
await call(D, "select save_meeting_series('finance', '2027-01-15', '18:00', 60, null, true)");
rows = await fin();
assert.ok(rows.filter((r) => r.status === 'scheduled').every((r) => new Date(r.d + 'T00:00:00Z').getUTCDay() === 5)); n++;
assert.equal(rows.filter((r) => r.status === 'scheduled').length, 8); n++;
await pull([{ id: 'demo_fin_thu_0121', summary: 'CLAIN-财务人事会议', start: tsec('2027-01-21T18:00:00+08:00'), end: tsec('2027-01-21T19:00:00+08:00') },
  { id: 'demo_fin_wed_0127', summary: 'CLAIN-财务人事会议', start: tsec('2027-01-27T18:00:00+08:00'), end: tsec('2027-01-27T19:00:00+08:00'), is_exception: true }]);
assert.equal((await q("select count(*)::int c from meeting_session where kind = 'finance' and held_on = '2027-01-21' and status = 'scheduled'"))[0].c, 0); n++;
assert.equal((await q("select count(*)::int c from meeting_session where kind = 'finance' and held_on = '2027-01-27' and status = 'scheduled'"))[0].c, 1); n++;

const all = await q("select payload->>'text' t from feishu_outbox");
assert.ok(all.every((r) => !BANNED.test(r.t ?? ''))); n++;
console.log(`link3-u: ${n} 项通过`);
