// 0786：反馈不再自动转成议题、没有议题的反馈直接在正则里办、议题状态静默回写；组内宣传的附件。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; }, eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { let e; try { await fn(); } catch (x) { e = x; } assert.ok(e, `应当报错 ${re}`); assert.match(e.message, re); n++; };
const user = async (name, role = 'member') => (await q("insert into app_user(name, role, feishu_open_id) values($1, $2, 'demo-open-' || md5($1)) returning id", [name, role]))[0].id;
const D = await user('虚构中心负责人', 'director'), M = await user('虚构成员'), X = await user('虚构旁人'), Q = await user('虚构审批人');
await q("insert into person (name, user_id, status) values ('虚构成员', $1, 'active')", [M]);
const outN = async () => (await q('select count(*)::int c from feishu_outbox'))[0].c;

// ---------- 一、没有议题编号的反馈：回复、关闭当场办完 ----------
await call(M, "select submit_feedback('虚构：按钮太小', '#/people', '人员档案')");
const F = (await q('select * from feedback'))[0];
eq([F.page, F.page_title, F.issue_number], ['#/people', '人员档案', null], '提交照旧带上页面');
eq((await q("select count(*)::int c from due_job where kind = 'feedbackSync' and done_at is null"))[0].c, 0, '提反馈不再叫醒转议题');
await raises(/负责人/, () => call(X, 'select submit_feedback_reply($1, $2, false)', [F.id, '路过']));
await call(D, 'select submit_feedback_reply($1, $2, false)', [F.id, '收到，下一版改']);
eq((await q('select status, comment_id from feedback_reply where feedback_id = $1', [F.id])), [{ status: 'sent', comment_id: null }], '回复当场办完，不等议题');
const dm = async () => (await q("select payload from feishu_outbox where user_id = $1 and payload->>'merge' = 'feedback-answer' order by id", [M])).map((r) => r.payload);
eq((await dm()).length, 1); ok(/有新回复：收到，下一版改$/.test((await dm())[0].text)); eq((await dm())[0].url, '#/feedback');
await call(D, 'select submit_feedback_reply($1, $2, true, $3)', [F.id, '已放大', 'fixed']);
const f1 = (await call(M, 'select status, close_kind, replies from api.feedback where id = $1', [F.id]))[0];
eq([f1.status, f1.close_kind, f1.replies.length], ['closed', 'fixed', 2], '回复并关闭当场关闭');
ok((await dm()).at(-1).text.includes('已处理，回复：已放大'), '提交人收到一条已处理');
eq((await call(null, 'select id from feedback_reply_todo()')).length, 0, '没有要发到 GitHub 的');
await raises(/已经关闭/, () => call(D, 'select submit_feedback_reply($1, $2, true, $3)', [F.id, '再关一次', 'fixed']));
await q('select event_dispatch_tick()').catch(() => null);
// 有议题的照旧：排队发到 GitHub，关闭等发成
const G = (await q("insert into feedback (user_id, body, issue_number, issue_url) values ($1, '虚构：有议题', 70, 'https://github.com/example/repo/issues/70') returning id", [M]))[0].id;
await call(D, 'select submit_feedback_reply($1, $2, true, $3)', [G, '已改', 'fixed']);
eq((await q('select f.status, r.status r from feedback f join feedback_reply r on r.feedback_id = f.id where f.id = $1', [G]))[0], { status: 'closing', r: 'queued' });
// 议题在 GitHub 上没了：挂着的回复在正则里办完，不再进「没能转成议题」
await call(null, "select assist_github_event('d1', 'issues', $1::jsonb)", [JSON.stringify({ kind: 'issue', action: 'deleted', number: 70 })]);
eq((await q('select issue_number, status, issue_gave_up_at from feedback where id = $1', [G]))[0], { issue_number: null, status: 'closed', issue_gave_up_at: null });
eq((await call(D, 'select count(*)::int c from api.feedback_issue_failed'))[0].c, 0);

// ---------- 二、议题状态回写：安静，不发消息、不记币、不进待办 ----------
await q("insert into feedback (user_id, body, issue_number, issue_url, status) select $1, '虚构 ' || i, i, 'https://github.com/example/repo/issues/' || i, 'open' from generate_series(101, 105) i", [M]);
const H = (await q('select id from feedback where issue_number = 105'))[0].id;
await call(D, 'select submit_feedback_reply($1, $2, true, $3)', [H, '正在关', 'fixed']);
eq((await call(null, 'select issue_number from feedback_issue_open()')).map((r) => r.issue_number), [101, 102, 103, 104], '还没关的都列出来；正在关、等发到 GitHub 的不列');
await raises(/当前角色/, () => call(D, 'select * from feedback_issue_open()'));
await raises(/当前角色/, () => call(D, "select feedback_issue_sync('[]')"));
const before = await outN(), coins = (await q('select count(*)::int c from coin_task_award'))[0].c;
const seen = [{ number: 101, reason: 'completed', closed_at: '2026-11-27T04:02:00Z' }, { number: 102, reason: 'not_planned', closed_at: '2026-11-27T05:00:00Z' }, { number: 103, reason: 'duplicate', closed_at: '2026-11-27T06:00:00Z' }, { number: 999, reason: 'completed', closed_at: '2026-11-27T06:00:00Z' }];
eq((await call(null, 'select feedback_issue_sync($1::jsonb) v', [JSON.stringify(seen)]))[0].v, 3);
eq((await q("select issue_number, status, close_kind, to_char(closed_at at time zone 'UTC', 'MM-DD HH24:MI') at from feedback where issue_number between 101 and 104 order by 1")).map((r) => [r.issue_number, r.status, r.close_kind, r.at]),
  [[101, 'closed', null, '11-27 04:02'], [102, 'closed', 'wontfix', '11-27 05:00'], [103, 'closed', 'duplicate', '11-27 06:00'], [104, 'open', null, null]]);
eq(await outN(), before, '回写不发任何消息');
eq((await q('select count(*)::int c from coin_task_award'))[0].c, coins, '回写不记币');
eq((await q("select count(*)::int c from my_todo_all where kind = 'feedback_kind'"))[0].c, 0, '以前关的不进「选关闭方式」待办');
eq((await call(null, 'select feedback_issue_sync($1::jsonb) v', [JSON.stringify(seen)]))[0].v, 0, '再跑一次不变');
eq((await call(null, "select feedback_github_hook(101, null, null, null, '2026-11-27T04:02:00Z', 'completed') v"))[0].v, false, 'GitHub 重投同一次关闭也不补发');

// ---------- 三、宣传附件 ----------
await call(D, 'select set_promotion_approver($1)', [Q]);
const save = async (u, kind, name, size = 1000, tok = 'tok_' + name.replace(/\W/g, '_') + '0000') => (await call(u, 'select promotion_file_save($1,$2,$3,$4) id', [kind, tok, name, size]))[0].id;
await raises(/10 MB/, () => save(M, 'send', 'big.png', 11 * 1048576));
await raises(/30 MB/, () => save(M, 'send', 'big.mp4', 31 * 1048576));
await raises(/只收/, () => save(M, 'send', 'x.html'));
await raises(/写作材料|宣传材料/, () => save(M, 'other', 'x.pdf'));
const ref = await save(M, 'draft', 'ref.pdf'), pic = await save(M, 'send', 'pic.png'), vid = await save(M, 'send', 'clip.mp4', 20 * 1048576);
const sub = async () => (await call(M, "select submit_promotion('虚构讲座', true, '虚构通知', '发通知') s"))[0].s;
const s1 = await sub();
await raises(/不是你提交的/, () => call(X, 'select set_promotion_files($1, $2)', [s1, [pic]]));
const xs = await save(X, 'send', 'other.png');
await raises(/附件/, () => call(M, 'select set_promotion_files($1, $2)', [s1, [xs]]));
await call(M, 'select set_promotion_files($1, $2)', [s1, [ref, pic, vid]]);
const files = (u) => call(u, 'select name, kind, state from api.promotion_file where promotion_seq = $1 order by name', [s1]);
eq((await files(M)).map((r) => [r.name, r.kind]), [['clip.mp4', 'send'], ['pic.png', 'send'], ['ref.pdf', 'draft']]);
eq((await files(Q)).length, 3, '审批人看得到'); eq((await files(X)).length, 0, '旁人看不到');
eq((await call(X, 'select * from promotion_file_get($1)', [ref])).length, 0); eq((await call(Q, 'select name from promotion_file_get($1)', [ref]))[0].name, 'ref.pdf');
await call(Q, "select decide_promotion($1, 'approve', '发通知')", [s1]);
await raises(/待审批|退回/, () => call(M, 'select set_promotion_files($1, $2)', [s1, []]));
const rows = () => q("select id, target, status, payload from feishu_outbox where payload ? 'promotion_file' order by id");
eq((await rows()).length, 0, '正文没发出之前，材料不进队列');
const main = (await q("select (published #>> '{feishu,outbox_id}')::bigint::text id from promotion where seq = $1", [s1]))[0].id;
// 暂停时什么都不取
await q("update path_param set value = 'true' where key = 'notice_paused'");
eq((await call(null, 'select * from outbox_take(20)')).length, 0);
await q("update path_param set value = 'false' where key = 'notice_paused'");
await q("update feishu_outbox set status = 'sent' where id <> $1 and status = 'queued'", [main]);
await call(null, 'select * from outbox_take(20)');
await call(null, "select outbox_done($1, false, '飞书返回 500')", [main]);
eq((await rows()).length, 0, '正文没发成，材料不发');
await q("update feishu_outbox set next_at = null where id = $1", [main]);
await call(null, 'select * from outbox_take(20)');
await call(null, 'select outbox_done($1, true, null)', [main]);
let r = await rows();
eq(r.map((x) => [x.target, x.status, x.payload.promotion_file]), [['group', 'queued', pic], ['group', 'queued', vid]], '正文发出后，宣传材料按顺序排队；写作材料不进');
ok(!JSON.stringify(await q('select payload from feishu_outbox')).includes('ref.pdf'), '写作材料的名字也不进队列');
// 取件：图发成、视频失败重试；发成的不再取
await q("update path_param set value = 'true' where key = 'notice_paused'");
eq((await call(null, 'select * from outbox_take(20)')).length, 0, '暂停时材料也不发');
await q("update path_param set value = 'false' where key = 'notice_paused'");
eq((await call(null, 'select msg_id::text id from outbox_take(20)')).map((x) => x.id), r.map((x) => String(x.id)));
eq((await call(null, 'select name, ext from promotion_file_send($1, $2)', [r[0].id, pic]))[0], { name: 'pic.png', ext: 'png' });
eq((await call(null, 'select name from promotion_file_send($1, $2)', [r[0].id, ref])).length, 0, '写作材料取不到');
eq((await call(null, 'select name from promotion_file_send($1, $2)', [r[1].id, pic])).length, 0, '编号对不上的取不到');
await raises(/当前角色/, () => call(D, 'select * from promotion_file_send($1, $2)', [r[0].id, pic]));
await call(null, 'select outbox_done($1, true, null)', [r[0].id]); await call(null, "select outbox_done($1, false, '飞书返回 1：虚构')", [r[1].id]);
await q('update feishu_outbox set next_at = null where id = $1', [r[1].id]);
eq((await call(null, 'select msg_id::text id from outbox_take(20)')).map((x) => x.id), [String(r[1].id)], '只重试没成的');
eq((await q('select status from feishu_outbox where id = $1', [main]))[0].status, 'sent', '材料失败不影响正文');
eq((await files(M)).map((x) => [x.name, x.state]), [['clip.mp4', 'sending'], ['pic.png', 'sent'], ['ref.pdf', null]]);
// 正文状态再变一次也不重复排
await q("update feishu_outbox set status = 'queued' where id = $1", [main]); await q("update feishu_outbox set status = 'sent' where id = $1", [main]);
eq((await rows()).length, 2, '不重复排');
// 没选发通知的不发；退回后可以换附件
const s2 = await sub(); const p2 = await save(M, 'send', 'two.jpg');
await call(M, 'select set_promotion_files($1, $2)', [s2, [p2]]);
await call(Q, "select decide_promotion($1, 'return', null, null, '换张图')", [s2]);
const p3 = await save(M, 'send', 'three.jpg'); await call(M, 'select set_promotion_files($1, $2)', [s2, [p3]]);
await call(M, "select resubmit_promotion($1, '虚构讲座', true, '虚构通知', '微信群')", [s2]);
eq((await call(M, 'select name from api.promotion_file where promotion_seq = $1', [s2])).map((x) => x.name), ['three.jpg']);
await call(Q, "select decide_promotion($1, 'approve', '微信群')", [s2]);
eq((await rows()).length, 2, '没选发通知的，材料不进群');
// 飞书文件夹：附件单独放在不共享的文件夹
await call(null, "select drive_folder_claim('drive_promotion', 'folderTok0001')");
eq((await call(null, "select drive_folder_get('drive_promotion') t"))[0].t, 'folderTok0001');
console.log(`fb-promo: ${n} 项通过`);
