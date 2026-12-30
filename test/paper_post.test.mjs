// 新论文支持（0270）：登记 → worker 查论文页（没有就等、私信作者一次）→ 发「支持 · 论文题目」卡片开任务 → 点「我已支持」当场记名义币 → 到期截止、按公开点赞名单核对一次（只提示不扣币）、原卡片原地改成「已截止，共 N 人支持」；只用虚构人名和编号
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, NOW = '2026-12-01T10:00:00+08:00';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', new Date(Date.parse(NOW) + 8 * 3600e3).toISOString().slice(0, 10), NOW]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const fails = (uid, sql, p, re) => assert.rejects(() => call(uid, sql, p), re);
const D = (await q("insert into app_user(name,role,feishu_union_id) values('虚构主任','director','on_paperdirector01') returning id"))[0].id;
const A = (await q("insert into app_user(name,feishu_union_id) values('虚构作者','on_paperauthor0001') returning id"))[0].id;
const B = (await q("insert into app_user(name,feishu_union_id) values('虚构读者乙','on_paperreaderb001') returning id"))[0].id;
const C = (await q("insert into app_user(name,feishu_union_id) values('虚构读者丙','on_paperreaderc001') returning id"))[0].id;   // 不在册：照样算一次支持，名义币记 0
for (const [nm, u] of [['虚构作者', A], ['虚构读者乙', B]]) await q("insert into person(name,user_id,kind,status) values($1,$2,'ra','active')", [nm, u]);
const out = async (target) => (await q('select id, status, payload from feishu_outbox where target = $1 order by id', [target]));
const row = async (uid, seq) => (await call(uid, 'select * from api.paper_post where seq = $1', [seq]))[0];
// 点一下「我已支持」，返回 {url, amount, already}
const support = async (uid, seq) => (await call(uid, 'select support_paper_post($1) as r', [seq]))[0].r;

// 登记：认 arXiv 链接并换成论文页；认不出、重复登记、成员自定币额都拒绝；默认 2 币
await fails(A, 'select register_paper_post($1)', ['https://example.invalid/paper'], /Hugging Face 论文页链接/); n++;
await fails(A, 'select register_paper_post($1,$2,$3,$4)', ['2512.01234', null, 5, null], /中心负责人/); n++;
const s1 = (await call(A, 'select register_paper_post($1,$2) as s', ['https://arxiv.org/abs/2512.01234v2', null]))[0].s;
await fails(B, 'select register_paper_post($1)', ['https://huggingface.co/papers/2512.01234'], /已经登记过了/); n++;
let r = await row(A, s1);
assert.deepEqual([r.hf_id, r.url, r.status, Number(r.amount), r.days, r.mine], ['2512.01234', 'https://huggingface.co/papers/2512.01234', 'checking', 2, 7, true]); n++;
assert.equal((await out('group')).length, 0); n++;   // 登记只入库，不发卡片

// worker 专用：成员调不了；待办里有这一篇的查页任务
await fails(A, 'select * from paper_post_todo()', [], /不能执行/); n++;
await fails(A, 'select paper_post_page($1,$2)', [r.id, true], /不能执行/); n++;
let todo = await call(null, 'select * from paper_post_todo()');
assert.deepEqual(todo.map((t) => [t.hf_id, t.job]), [['2512.01234', 'page']]); n++;

// 没有论文页：等论文页，只在第一次私信作者；卡片还没发，点「我已支持」也不行
assert.equal((await call(null, 'select paper_post_page($1,$2) as s', [r.id, false]))[0].s, 'awaiting'); n++;
let dm = await out('on_paperauthor0001');
assert.equal(dm.length, 1); assert.match(dm[0].payload.text, /还没有 Hugging Face 论文页/); assert.match(dm[0].payload.text, /Daily Papers/); n++;
await q("update paper_post set page_checked_at = now() - interval '2 hours' where seq = $1", [s1]);
assert.equal((await call(null, 'select paper_post_page($1,$2) as s', [r.id, false]))[0].s, 'awaiting');
assert.equal((await out('on_paperauthor0001')).length, 1); n++;   // 复查仍没有，不重复私信
await fails(B, 'select support_paper_post($1)', [s1], /还没发出来/); n++;
await fails(B, 'select recheck_paper_post($1)', [s1], /不是你登记的/); n++;
await call(A, 'select recheck_paper_post($1)', [s1]);
assert.equal((await row(A, s1)).status, 'checking'); n++;

// 有论文页：开放支持，替登记人提一份组内宣传申请；审批通过才发大群（0791）
assert.equal((await call(null, 'select paper_post_page($1,$2,$3,$4,$5) as s', [r.id, true, '虚构论文：一个测试题目', 'We study a fictional problem. Then more text.', '虚构甲, 虚构乙']))[0].s, 'open'); n++;
assert.equal((await out('group')).length, 0); n++;   // 没审批，不发
let pr = (await q('select * from promotion where paper_post_id = $1', [r.id]));
assert.deepEqual(pr.map((x) => [x.user_id, x.status, x.want_channels, x.final_text]), [[A, 'pending', ['feishu'], null]]); n++;
assert.match(pr[0].notice, /^新论文《虚构论文：一个测试题目》请大家支持，.*\d\d:\d\d 截止。$/); assert.match(pr[0].content, /We study a fictional problem\./); n++;
assert.doesNotMatch(pr[0].notice, /评议|点赞|upvote|点开/i); n++;
assert.equal((await q("select 1 from feishu_outbox where user_id = $1 and level = 'action' and payload->>'text' like '新的组内宣传申请%新论文支持%'", [D])).length, 1); n++;   // 审批人收到
r = await row(B, s1);
assert.deepEqual([r.status, r.title, r.can_support, r.support_count, r.i_supported, r.feishu_state], ['open', '虚构论文：一个测试题目', true, 0, false, null]); n++;
assert.equal(Date.parse(r.deadline) - Date.parse(r.opened_at), 7 * 86400e3); n++;
assert.equal((await row(A, s1)).can_support, false); n++;   // 作者本人不计
await fails(A, 'select withdraw_paper_post($1)', [s1], /不能撤回/); n++;
assert.equal((await call(null, 'select paper_post_page($1,$2) as s', [r.id, true]))[0].s, null); n++;   // 已开的不再处理

// 点「我已支持」：作者本人报错；读者第一次记 2 币；重复点不报错、不重复记币；不在册的照样算一次支持但记 0
await fails(A, 'select support_paper_post($1)', [s1], /作者本人/); n++;
let sr = await support(B, s1);
assert.deepEqual([sr.url, Number(sr.amount)], ['https://huggingface.co/papers/2512.01234', 2]); n++;
assert.equal(sr.already, false); n++;
const cntS = async () => Number((await q('select count(*)::int as c from paper_support'))[0].c);
const cntL = async () => Number((await q('select count(*)::int as c from coin_ledger'))[0].c);
const [s0, l0] = [await cntS(), await cntL()];
sr = await support(B, s1);
assert.deepEqual([sr.already, Number(sr.amount)], [true, 0]); n++;
assert.deepEqual([await cntS(), await cntL()], [s0, l0]); n++;   // 重复点不新增支持记录、不重复记币
sr = await support(C, s1);
assert.equal(Number(sr.amount), 0); n++;
const led = await q("select user_id, amount from coin_ledger where kind = 'task' and note like '支持新论文%'");
assert.deepEqual(led.map((x) => [x.user_id, Number(x.amount)]), [[B, 2]]); n++;
r = await row(B, s1);
assert.deepEqual([r.i_supported, r.can_support, r.support_count], [true, false, 2]); n++;
assert.equal((await call(B, 'select * from api.paper_support')).length, 1); n++;   // 本人只看自己的
assert.equal((await call(A, 'select * from api.paper_support')).length, 2); n++;   // 作者看自己论文的全部
assert.equal((await call(D, 'select * from api.paper_support')).length, 2); n++;   // 中心负责人看全部

// 登记人自己批不了；审批通过以后算宣传，发大群，按钮到论文支持页
await fails(A, "select decide_promotion($1,'approve','发通知')", [pr[0].seq], /只有组内宣传的审批人/); n++;
await call(D, "select decide_promotion($1,'approve','发通知')", [pr[0].seq]);
let g = await out('group');
assert.deepEqual(g.map((x) => [x.payload.big, x.payload.url, x.payload.btn, x.payload.say]), [['promo', `#/paper-post/${s1}`, '去支持', pr[0].notice]]); n++;
assert.equal((await row(A, s1)).feishu_state, 'queued'); n++;
// 中心负责人改单篇币额、期限：卡片还在队列里就直接换内容，不另发
await fails(B, 'select set_paper_post_terms($1,$2,$3)', [s1, 3, 10], /中心负责人/); n++;
await call(D, 'select set_paper_post_terms($1,$2,$3)', [s1, 3, 10]);
r = await row(D, s1);
assert.deepEqual([Number(r.amount), r.days, Date.parse(r.deadline) - Date.parse(r.opened_at)], [3, 10, 10 * 86400e3]); n++;
g = await out('group');
assert.equal(g.length, 1); assert.match(g[0].payload.text, /记 3 名义币/); assert.notEqual(g[0].payload.say, pr[0].notice); assert.match(g[0].payload.say, /^新论文《/); n++;

// 0328：正在发送（worker 已认领、还没回执）时再改币额，不覆盖 worker 已读走的 payload，另写一条 edit_of
await q("update feishu_outbox set status = 'sending' where id = $1", [g[0].id]);
await call(D, 'select set_paper_post_terms($1,$2,$3)', [s1, 4, 10]);
const sendingEdit = await q("select id, status, payload from feishu_outbox where payload->>'edit_of' = $1", [String(g[0].id)]);
assert.equal(sendingEdit.length, 1); n++;
assert.equal(sendingEdit[0].status, 'queued'); assert.match(sendingEdit[0].payload.text, /记 4 名义币/); n++;
assert.match(g[0].payload.text, /记 3 名义币/); n++;   // 原 payload 没被改掉

// 到期截止：已过截止点不能再支持；原卡片原地改成「已截止，共 N 人支持」，只留「去支持」
await q("update feishu_outbox set status = 'sent' where id = $1", [g[0].id]);
NOW = '2026-12-20T10:00:00+08:00';
todo = await call(null, 'select * from paper_post_todo()');
assert.deepEqual(todo.map((t) => t.job), ['close']); n++;
await fails(D, 'select set_paper_post_terms($1,$2,$3)', [s1, 3, 30], /已截止/); n++;
await fails(D, 'select support_paper_post($1)', [s1], /已截止/); n++;   // 过了截止点，状态还没改也不记币
// 选填 Hugging Face 用户名：未登录不行；格式不对报错；空字符串清除；只看得到自己的
await fails(null, 'select set_hf_account($1)', ['hf-x'], /请先登录/); n++;
for (const bad of ['-ab', 'a b', 'a@b', 'x'.repeat(65)]) await fails(B, 'select set_hf_account($1)', [bad], /只能用字母/);
n++;
await call(B, 'select set_hf_account($1)', [' hf-reader-b ']);
await call(C, 'select set_hf_account($1)', ['hf-reader-c']);
let hf = await call(B, 'select * from api.hf_account');
assert.deepEqual(hf.map((x) => [x.user_id, x.hf_user]), [[B, 'hf-reader-b']]); n++;
await call(A, 'select set_hf_account($1)', ['hf-author-a']);
await call(A, 'select set_hf_account($1)', ['']);
assert.equal((await call(A, 'select * from api.hf_account'))[0].hf_user, ''); n++;
// 截止时按公开点赞名单核对一次：名单里有的（不分大小写）记 matched，没有的记「未核对到」；私信中心负责人，不扣币
const dm0 = (await out('on_paperdirector01')).length;
const l1 = await cntL();
assert.equal((await call(null, 'select paper_post_close($1, $2::jsonb) as c', [todo[0].id, JSON.stringify(['HF-Reader-B', 'someone-else'])]))[0].c, 2); n++;
const ver = await call(D, 'select user_id, verify_result from api.paper_support where seq = $1', [s1]);
assert.deepEqual(Object.fromEntries(ver.map((x) => [x.user_id, x.verify_result])), { [B]: 'matched', [C]: 'unmatched' }); n++;
r = await row(D, s1);
assert.equal(r.closed_unmatched, 1); assert.ok(r.verified_at); n++;
dm = (await out('on_paperdirector01')).slice(dm0);
assert.equal(dm.length, 1); n++;
assert.match(dm[0].payload.text, /对不上/); assert.match(dm[0].payload.text, /虚构读者丙（Hugging Face：hf-reader-c）/); assert.match(dm[0].payload.text, /没有扣币/); n++;
assert.doesNotMatch(dm[0].payload.text, /虚构读者乙/); n++;
assert.equal(await cntL(), l1); n++;   // 核对不动账本
g = await out('group');
assert.equal(g.length, 2); assert.equal(g[1].payload.edit_of, g[0].id); n++;
assert.equal(g[1].payload.card.tag, '已截止');
assert.match(JSON.stringify(g[1].payload.card.fields), /已截止，共 2 人支持/); n++;
assert.match(g[1].payload.text, /已截止，共 2 人支持/); assert.equal(g[1].payload.say, '论文《虚构论文：一个测试题目》的支持已截止，共 2 人。'); n++;
assert.deepEqual(g[1].payload.card.buttons.map((b) => [b.text, b.url]), [['去支持', 'https://huggingface.co/papers/2512.01234']]); n++;
assert.deepEqual([(await row(A, s1)).status, (await row(A, s1)).closed_count], ['closed', 2]); n++;
await fails(B, 'select support_paper_post($1)', [s1], /已截止/); n++;   // 截止后不能再支持
assert.equal((await call(null, 'select paper_post_close($1) as c', [todo[0].id]))[0].c, null); n++;   // 不重复截止

// 默认币额、期限只有中心负责人能改；新登记按新默认值；未发卡片的可以撤回
await fails(B, 'select set_paper_post_setting($1,$2)', [5, 3], /中心负责人/); n++;
await fails(D, 'select set_paper_post_setting($1,$2)', [5, 0], /1 到 60 天/); n++;
await call(D, 'select set_paper_post_setting($1,$2)', [5, 3]);
const s2 = (await call(B, 'select register_paper_post($1) as s', ['arXiv:2512.09999']))[0].s;
r = await row(B, s2);
assert.deepEqual([r.hf_id, Number(r.amount), r.days], ['2512.09999', 5, 3]); n++;
await call(B, 'select withdraw_paper_post($1)', [s2]);
assert.equal(await row(A, s2), undefined); n++;   // 撤回的别人看不到
const s3 = (await call(B, 'select register_paper_post($1) as s', ['https://huggingface.co/papers/2512.09999']))[0].s;
assert.ok(s3 > s2); n++;   // 撤回后可以重新登记同一篇
const au = await q("select actor, detail from audit_log where entity = 'paper_post_setting'");
assert.deepEqual([au.length, au[0].actor, Number(au[0].detail.new.amount)], [1, D, 5]); n++;

// 读不到公开点赞名单（null）：照常截止，不核对、不私信中心负责人
const p3 = await row(B, s3);
assert.equal((await call(null, 'select paper_post_page($1,$2,$3) as s', [p3.id, true, '虚构论文二']))[0].s, 'open'); n++;
await call(A, 'select set_hf_account($1)', ['hf-author-a']);
sr = await support(A, s3);
assert.equal(Number(sr.amount), 5); n++;
const dm1 = (await out('on_paperdirector01')).length;
NOW = '2026-12-24T10:00:00+08:00';
assert.equal((await call(null, 'select paper_post_close($1, null) as c', [p3.id]))[0].c, 1); n++;
r = await row(D, s3);
assert.deepEqual([r.status, r.verified_at, r.closed_unmatched], ['closed', null, 0]); n++;
assert.deepEqual((await call(D, 'select verify_result from api.paper_support where seq = $1', [s3])).map((x) => x.verify_result), [null]); n++;
assert.equal((await out('on_paperdirector01')).length, dm1); n++;
console.log(`paper_post: ${n} assertions passed`);
