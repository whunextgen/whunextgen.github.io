// 组内宣传（0268）：提交 → 私信审批人 → 写稿 / 通过（飞书群自动发，微信群、小红书待人工登记）/ 退回重提 / 拒绝 / 撤回；只用虚构人名和编号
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
const D = (await q("insert into app_user(name,role,feishu_union_id) values('虚构主任','director','on_promodirector01') returning id"))[0].id;
const Q = (await q("insert into app_user(name,feishu_union_id) values('虚构审批人','on_promoapprover01') returning id"))[0].id;
const M = (await q("insert into app_user(name,feishu_union_id) values('虚构甲','on_promomembera01') returning id"))[0].id;
const O = (await q("insert into app_user(name,feishu_union_id) values('虚构乙','on_promomemberb01') returning id"))[0].id;
const dms = async (target) => (await q("select payload->>'text' as t from feishu_outbox where target = $1 order by id", [target])).map((r) => r.t);

// 没有审批人时由中心负责人审批；只有中心负责人能指定审批人
await fails(M, 'select set_promotion_approver($1)', [M], /中心负责人/); n++;
await call(D, 'select set_promotion_approver($1)', [Q]);
assert.equal((await call(M, 'select approver_name from api.promotion_setting'))[0].approver_name, '虚构审批人'); n++;

// 提交：内容必填；选了「有通知」必须附原文；渠道只认三种
await fails(M, 'select submit_promotion($1,$2,$3,$4)', ['  ', false, null, null], /宣传的内容/); n++;
await fails(M, 'select submit_promotion($1,$2,$3,$4)', ['虚构讲座', true, ' ', null], /通知原文/); n++;
await fails(M, 'select submit_promotion($1,$2,$3,$4)', ['虚构讲座', false, null, '抖音'], /不认识的渠道/); n++;
const s1 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构讲座：周五下午三点', false, null, '小红书、飞书群']))[0].s;
let dm = await dms('on_promoapprover01');
assert.equal(dm.length, 1); assert.match(dm[0], new RegExp(`第 ${s1} 号`)); assert.match(dm[0], /需要起草/); n++;
let row = (await call(M, 'select * from api.promotion where seq = $1', [s1]))[0];
assert.deepEqual([row.status, row.want_channels, row.mine, row.can_decide], ['pending', ['feishu', 'xiaohongshu'], true, false]); n++;
assert.equal((await call(O, 'select * from api.promotion')).length, 0); n++;   // 别人看不到

// 申请人不能审批；没有稿子不能通过；通过要选渠道
await fails(M, 'select decide_promotion($1,$2,$3)', [s1, 'approve', 'feishu'], /审批人/); n++;
await fails(Q, 'select decide_promotion($1,$2,$3)', [s1, 'approve', 'feishu'], /没有现成通知/); n++;
await call(Q, 'select save_promotion_draft($1,$2)', [s1, '【虚构通知】周五下午三点讲座，欢迎参加']);
await fails(Q, 'select decide_promotion($1,$2,$3)', [s1, 'approve', null], /发布渠道/); n++;
const msg = (await call(Q, 'select decide_promotion($1,$2,$3) as m', [s1, '通过', '飞书群,小红书']))[0].m;
assert.match(msg, /已通过/); assert.match(msg, /小红书由 虚构审批人 人工发布/); n++;
assert.deepEqual(await dms('group'), ['【虚构通知】周五下午三点讲座，欢迎参加']); n++;   // 飞书群自动入队
assert.equal((await dms('on_promomembera01')).at(-1), msg); n++;                       // 申请人收到结果
row = (await call(Q, 'select * from api.promotion where seq = $1', [s1]))[0];
assert.deepEqual([row.status, row.channels, row.final_text, row.manual_todo], ['approved', ['feishu', 'xiaohongshu'], '【虚构通知】周五下午三点讲座，欢迎参加', ['xiaohongshu']]); n++;
assert.deepEqual([row.feishu_state, row.feishu_error], ['queued', null]); n++;   // 飞书群发送状态来自 outbox
await q("update feishu_outbox set status = 'failed', last_error = '虚构：机器人不在群里' where id = (select (published #>> '{feishu,outbox_id}')::bigint from promotion where seq = $1)", [s1]);
row = (await call(M, 'select * from api.promotion where seq = $1', [s1]))[0];
assert.deepEqual([row.feishu_state, row.feishu_error], ['failed', '虚构：机器人不在群里']); n++;   // 申请人也能看到发送失败
await fails(Q, 'select decide_promotion($1,$2,$3)', [s1, 'reject', null], /不在待审批/); n++;

// 人工发布后登记
await fails(Q, 'select mark_promotion_published($1,$2,$3)', [s1, '微信群', null], /没有选/); n++;
await fails(Q, 'select mark_promotion_published($1,$2,$3)', [s1, 'feishu', null], /自动发送/); n++;
await fails(Q, 'select mark_promotion_published($1,$2,$3)', [s1, 'xhs', 'javascript:alert(1)'], /http/); n++;
await call(Q, 'select mark_promotion_published($1,$2,$3)', [s1, 'xhs', 'https://example.invalid/note/1']);
row = (await call(M, 'select * from api.promotion where seq = $1', [s1]))[0];
assert.deepEqual([row.manual_todo, row.published.xiaohongshu.url], [[], 'https://example.invalid/note/1']); n++;

// 有现成通知：退回 → 重提 → 拒绝
const s2 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构招新', true, '虚构招新通知原文', 'wechat']))[0].s;
assert.match((await dms('on_promoapprover01')).at(-1), /^新的组内宣传申请（第 \d+ 号）：虚构甲，虚构招新$/); n++;
await fails(Q, 'select decide_promotion($1,$2)', [s2, 'return'], /要修改的地方/); n++;
await call(Q, 'select decide_promotion($1,$2,$3,$4,$5)', [s2, '退回', null, null, '补上报名截止时间']);
assert.match((await dms('on_promomembera01')).at(-1), /退回修改：补上报名截止时间/); n++;
await fails(O, 'select resubmit_promotion($1,$2,$3,$4,$5)', [s2, 'x', false, null, null], /不是你提交的/); n++;
await call(M, 'select resubmit_promotion($1,$2,$3,$4,$5)', [s2, '虚构招新', true, '虚构招新通知原文，12 月 10 日截止', 'wechat']);
assert.match((await dms('on_promoapprover01')).at(-1), /重新提交（上次意见：补上报名截止时间）/); n++;
await call(Q, 'select decide_promotion($1,$2,$3,$4,$5)', [s2, 'reject', null, null, '虚构原因']);
assert.match((await dms('on_promomembera01')).at(-1), /未通过。原因：虚构原因/); n++;
assert.equal((await dms('group')).length, 1); n++;   // 拒绝的不发群

// 撤回：待审批可以撤，审批人收到「不用再处理」
const s3 = (await call(M, 'select submit_promotion($1,$2) as s', ['虚构第三条', false]))[0].s;
await call(M, 'select withdraw_promotion($1)', [s3]);
assert.match((await dms('on_promoapprover01')).at(-1), /撤回，不用再处理/); n++;
await fails(M, 'select withdraw_promotion($1)', [s3], /不能撤回/); n++;

// 审批人停用后改由中心负责人审批，提醒也发给中心负责人
await q('update app_user set active = false where id = $1', [Q]);
const s4 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构第四条', true, '虚构通知四', null]))[0].s;
assert.match((await dms('on_promodirector01')).at(-1), new RegExp(`第 ${s4} 号`)); n++;
await call(D, 'select decide_promotion($1,$2,$3)', [s4, 'approve', '微信群']);
assert.equal((await call(D, 'select status from api.promotion where seq = $1', [s4]))[0].status, 'approved'); n++;
// 审计：改审批人、申请的增改都有记录
const au = await q("select actor, detail from audit_log where entity = 'promotion_setting'");
assert.deepEqual([au.length, au[0].actor, au[0].detail.new], [1, D, Q]); n++;
assert.deepEqual((await q("select distinct action from audit_log where entity = 'promotion' order by 1")).map((r) => r.action), ['INSERT', 'UPDATE']); n++;
console.log(`promotion: ${n} assertions passed`);
