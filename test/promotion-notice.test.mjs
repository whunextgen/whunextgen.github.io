// 组内宣传「发通知」（0282）：卡片入队（标题、正文、按钮、@所有人）、发出后原地改、审批人和中心负责人直接发、群通知记录的可见范围；只用虚构人名和内容
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const fails = (uid, sql, p, re) => assert.rejects(() => call(uid, sql, p), re);
const D = (await q("insert into app_user(name,role,feishu_union_id) values('虚构主任','director','on_noticedirector1') returning id"))[0].id;
const Q = (await q("insert into app_user(name,feishu_union_id) values('虚构审批人','on_noticeapprove01') returning id"))[0].id;
const M = (await q("insert into app_user(name,feishu_union_id) values('虚构甲','on_noticemembera01') returning id"))[0].id;
const group = () => q("select id, status, payload from feishu_outbox where target = 'group' order by id");
const outboxOf = async (seq) => (await q("select (published #>> '{feishu,outbox_id}')::bigint as id from promotion where seq = $1", [seq]))[0].id;
const DECIDE = 'select decide_promotion($1,$2,$3,$4,$5,$6,$7,$8,$9) as m';
await call(D, 'select set_promotion_approver($1)', [Q]);

// 渠道：「发通知」与旧叫法「飞书群」都认成 feishu，显示为「发通知」
const ch = (await q("select promotion_channels('发通知') a, promotion_channels('飞书群') b, promotion_channel_label('{feishu,wechat}') c"))[0];
assert.deepEqual([ch.a, ch.b, ch.c], [['feishu'], ['feishu'], '发通知、微信群']); n++;

// 审批通过：卡片入队，text 仍是定稿
const s1 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构讲座', true, '【虚构通知】周五下午三点讲座', '发通知']))[0].s;
await fails(Q, DECIDE, [s1, 'approve', '发通知', null, null, '虚构讲座', null, 'javascript:alert(1)', false], /按钮链接/); n++;
await fails(Q, DECIDE, [s1, 'approve', '发通知', null, null, '虚构讲座', '报名', null, false], /按钮链接/); n++;
await fails(Q, DECIDE, [s1, 'approve', '发通知', null, null, '虚'.repeat(41), null, null, false], /标题不超过 40 字/); n++;
const msg = (await call(Q, DECIDE, [s1, 'approve', '发通知,小红书', null, null, '虚构讲座', '报名', 'https://example.invalid/form', true]))[0].m;
assert.match(msg, /发布渠道：发通知、小红书/); assert.match(msg, /以卡片发到中心全员群/); n++;
let g = await group();
assert.equal(g.length, 1); n++;
const o1 = g[0];
assert.equal(o1.id, await outboxOf(s1)); n++;
assert.equal(o1.payload.text, '【虚构通知】周五下午三点讲座'); n++;
assert.deepEqual(o1.payload.card, { title: '虚构讲座', tone: 'post', tag: '通知', body: '【虚构通知】周五下午三点讲座',
  buttons: [{ text: '报名', url: 'https://example.invalid/form', primary: true }] }); n++;
assert.equal(o1.payload.all, true); n++;
assert.equal(o1.payload.by, '虚构甲'); n++;

// 没有标题、按钮的：标题用「组内通知」，不带按钮，不 @所有人
const s2 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构招新', true, '虚构招新通知', null]))[0].s;
await call(Q, 'select decide_promotion($1,$2,$3)', [s2, 'approve', '飞书群']);
const o2 = (await group()).at(-1);
assert.deepEqual([o2.payload.card.title, o2.payload.card.buttons, o2.payload.all], ['组内通知', undefined, undefined]); n++;

// 只选微信群的不入队，也不记卡片内容
const s3 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构第三条', true, '虚构通知三', null]))[0].s;
await call(Q, DECIDE, [s3, 'approve', 'wechat', null, null, '虚构标题', null, null, true]);
assert.equal((await group()).length, 2); n++;
assert.deepEqual(Object.values((await q('select notice_title, at_all from promotion where seq = $1', [s3]))[0]), [null, false]); n++;

// 还在排队时改：直接改排队的那条，不另加
await fails(M, 'select edit_promotion_notice($1,$2,$3,$4,$5)', [s1, '虚构', '虚构', null, null], /审批人和中心负责人/); n++;
assert.equal((await call(Q, 'select edit_promotion_notice($1,$2,$3,$4,$5) as r', [s1, '虚构讲座（改时间）', '【虚构通知】改到周六', null, null]))[0].r, 'queued'); n++;
g = await group();
assert.equal(g.length, 2); n++;
assert.deepEqual([g[0].payload.card.title, g[0].payload.card.body, g[0].payload.card.buttons, g[0].payload.text, g[0].payload.all, g[0].payload.at],
  ['虚构讲座（改时间）', '【虚构通知】改到周六', undefined, '【虚构通知】改到周六', true, o1.payload.at]); n++;

// 发出以后改：写一条 edit_of，由发送端改原来那张卡片；再改一次仍只有一条排队
await q("update feishu_outbox set status = 'sent', sent_at = now() where id = $1", [o1.id]);
assert.equal((await call(D, 'select edit_promotion_notice($1,$2,$3,$4,$5) as r', [s1, '虚构讲座（定了）', '【虚构通知】周六上午', '报名', '#/promotion']))[0].r, 'edit'); n++;
await call(Q, 'select edit_promotion_notice($1,$2,$3,$4,$5)', [s1, '虚构讲座（定了）', '【虚构通知】周六上午十点', '报名', '#/promotion']);
const edits = await q("select status, target, payload from feishu_outbox where payload->>'edit_of' = $1", [String(o1.id)]);
assert.equal(edits.length, 1); n++;
assert.deepEqual([edits[0].status, edits[0].target, edits[0].payload.card.body, edits[0].payload.card.buttons[0].url], ['queued', 'group', '【虚构通知】周六上午十点', '#/promotion']); n++;
assert.equal((await q('select payload from feishu_outbox where id = $1', [o1.id]))[0].payload.card.title, '虚构讲座（改时间）'); n++;   // 原来那条不动
let row = (await call(M, 'select * from api.promotion where seq = $1', [s1]))[0];
assert.deepEqual([row.final_text, row.notice_title, row.feishu_state, row.edit_state, row.can_notice], ['【虚构通知】周六上午十点', '虚构讲座（定了）', 'sent', 'queued', false]); n++;
await fails(Q, 'select edit_promotion_notice($1,$2,$3,$4,$5)', [s3, '虚构', '虚构', null, null], /没有发通知/); n++;

// 直接发：普通成员不行；审批人、中心负责人不用申请、不用自己批自己
await fails(M, 'select post_promotion_notice($1,$2,$3,$4,$5)', ['虚构', '虚构正文', null, null, false], /审批人和中心负责人/); n++;
await fails(Q, 'select post_promotion_notice($1,$2,$3,$4,$5)', ['虚构', '  ', null, null, false], /正文/); n++;
const dmBefore = (await q("select count(*)::int c from feishu_outbox where target like 'on_%'"))[0].c;
const s4 = (await call(Q, 'select post_promotion_notice($1,$2,$3,$4,$5) as s', ['虚构周报', '虚构周报正文', '查看', 'https://example.invalid/weekly', true]))[0].s;
const s5 = (await call(D, 'select post_promotion_notice($1,$2,$3,$4,$5) as s', ['虚构公告', '虚构公告正文', null, null, false]))[0].s;
assert.equal((await q("select count(*)::int c from feishu_outbox where target like 'on_%'"))[0].c, dmBefore); n++;   // 不私信审批人，不走申请
row = (await call(Q, 'select * from api.promotion where seq = $1', [s4]))[0];
assert.deepEqual([row.status, row.direct, row.channels, row.user_name, row.decided_by_name, row.at_all, row.feishu_state], ['approved', true, ['feishu'], '虚构审批人', '虚构审批人', true, 'queued']); n++;
const o4 = (await q('select payload from feishu_outbox where id = $1', [await outboxOf(s4)]))[0].payload;
assert.deepEqual([o4.card.title, o4.card.body, o4.card.buttons[0].text, o4.all, o4.by], ['虚构周报', '虚构周报正文', '查看', true, '虚构审批人']); n++;
// 发送失败的不能原地改
await q("update feishu_outbox set status = 'failed', last_error = '虚构：机器人不在群里' where id = $1", [await outboxOf(s5)]);
await fails(D, 'select edit_promotion_notice($1,$2,$3,$4,$5)', [s5, '虚构', '虚构', null, null], /没有发出去/); n++;

// 群通知记录：系统通知和人写的放在一起；私信和改卡片的那几条不单列；只有审批人和中心负责人看得到
await q("insert into feishu_outbox (target, payload) values ('group', '{\"text\":\"双周表登记情况：虚构\"}')");
await q("insert into feishu_chat (id, name) values ('oc_fakechat0001', '虚构兴趣群')");
await q("insert into feishu_outbox (target, payload, status, last_error) values ('oc_fakechat0001', '{\"text\":\"虚构提醒\"}', 'failed', '虚构错误')");
assert.equal((await call(M, 'select * from api.group_notice_log')).length, 0); n++;
const log = await call(Q, 'select * from api.group_notice_log order by id');
// 改过的行在堆里会挪到后面，这里也按 id 排序再比
const groupIds = (await q("select id from feishu_outbox where (target in ('group', 'assist') or target ~ '^oc_') and not payload ? 'edit_of' order by id")).map((r) => r.id);
assert.deepEqual(log.map((r) => r.id), groupIds); n++;
assert.ok(log.every((r) => !String(r.target).startsWith('on_'))); n++;
const sys = log.find((r) => r.title === '双周表登记情况：虚构');
assert.deepEqual([sys.manual, sys.chat_name, sys.status, sys.user_name, sys.promotion_seq], [false, '中心全员群', 'queued', null, null]); n++;
const chat = log.find((r) => r.target === 'oc_fakechat0001');
assert.deepEqual([chat.chat_name, chat.status, chat.last_error], ['虚构兴趣群', 'failed', '虚构错误']); n++;
const l1 = log.find((r) => r.promotion_seq === s1);
assert.deepEqual([l1.manual, l1.title, l1.user_name, l1.decided_by_name, l1.at_all, l1.direct, l1.status, l1.edit_state], [true, '虚构讲座（改时间）', '虚构甲', '虚构审批人', true, false, 'sent', 'queued']); n++;
const l5 = (await call(D, 'select * from api.group_notice_log where promotion_seq = $1', [s5]))[0];
assert.deepEqual([l5.direct, l5.user_name, l5.status, l5.last_error], [true, '虚构主任', 'failed', '虚构：机器人不在群里']); n++;

// 文案不出现「请假」「缺席」「补看」
for (const f of ['supabase/migrations/0282_promotion_notice.sql', 'web/src/pages/Promotion.tsx', 'web/src/native/tasks/NoticePane.tsx']) {
  assert.doesNotMatch(readFileSync(f, 'utf8'), /请假|缺席|补看/, f); n++;
}
console.log(`promotion-notice: ${n} assertions passed`);
