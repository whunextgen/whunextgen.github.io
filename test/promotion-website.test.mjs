// 组内宣传「网站」渠道（0283）：通过时选网站要补标题、分类、摘要；排队、提 PR、失败重试、转人工、合并、关闭、重提、补提；只用虚构人名和内容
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
// Worker：服务端身份，不带登录用户
const srv = async (sql, p = []) => { await q("select set_config('app.uid','',false)"); return q(sql, p); };
const D = (await q("insert into app_user(name,role,feishu_union_id) values('虚构主任','director','on_sitedirector001') returning id"))[0].id;
const Q = (await q("insert into app_user(name,feishu_union_id) values('虚构审批人','on_siteapprove0001') returning id"))[0].id;
const M = (await q("insert into app_user(name,feishu_union_id) values('虚构乙','on_sitemembera001') returning id"))[0].id;
const dmsTo = async (u) => (await q("select payload->>'text' t from feishu_outbox where user_id = $1 order by id", [u])).map((r) => r.t);
const row = async (seq, uid = Q) => (await call(uid, 'select * from api.promotion where seq = $1', [seq]))[0];
const idOf = async (seq) => (await q('select id from promotion where seq = $1', [seq]))[0].id;
const submit = async (content, text) => (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', [content, true, text, '网站']))[0].s;
const DECIDE = 'select decide_promotion($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) as m';
const approve = (seq, ch, site) => call(Q, DECIDE, [seq, 'approve', ch, null, null, null, null, null, null, site === undefined ? null : JSON.stringify(site)]);
const QUEUE = 'select queue_promotion_website($1,$2::jsonb)';
const SITE = { title: '虚构同学获虚构奖', category: '获奖', summary: '虚构摘要：某虚构团队获得虚构奖项。', slug: 'fake-award' };
await call(D, 'select set_promotion_approver($1)', [Q]);

// 渠道和分类的叫法
const ch = (await q("select promotion_channels('网站，官网') a, promotion_channels('微信群 site') b, promotion_channel_label('{website,feishu}') c"))[0];
assert.deepEqual([ch.a, ch.b, ch.c], [['website'], ['wechat', 'website'], '发通知、网站']); n++;
const cat = (await q("select promotion_site_category('获奖') a, promotion_site_category('talk') b, promotion_site_category('招生') c, promotion_site_category('奇怪') d"))[0];
assert.deepEqual(Object.values(cat), ['Award', 'Talk', 'Recruitment', null]); n++;
const ct = (await q("select promotion_has_contact('联系 someone@example.invalid') a, promotion_has_contact('电话13800000000') b, promotion_has_contact('2026 年第 12 期，编号 202612020001') c"))[0];
assert.deepEqual(Object.values(ct), [true, true, false]); n++;

// 选了网站：标题、分类、摘要必填；不写联系方式；内容不全整个通过不生效
const s1 = await submit('虚构获奖', '【虚构】某虚构团队获得虚构奖项');
await fails(Q, DECIDE, [s1, 'approve', '网站', null, null, null, null, null, null, null], /请填新闻标题/); n++;
await assert.rejects(() => approve(s1, '网站', { title: '虚构' }), /请选新闻分类/); n++;
await assert.rejects(() => approve(s1, '网站', { title: '虚构', category: '奇怪' }), /请选新闻分类/); n++;
await assert.rejects(() => approve(s1, '网站', { title: '虚构', category: 'Award' }), /一句话摘要/); n++;
await assert.rejects(() => approve(s1, '网站', { ...SITE, summary: '联系 someone@example.invalid' }), /联系方式/); n++;
await assert.rejects(() => approve(s1, '网站', { ...SITE, text: '咨询电话 13800000000' }), /联系方式/); n++;
await assert.rejects(() => approve(s1, '网站', { ...SITE, slug: 'Bad Slug' }), /文件名/); n++;
await assert.rejects(() => approve(s1, '网站', { ...SITE, cover: 'javascript:alert(1)' }), /封面图/); n++;
assert.equal((await row(s1)).status, 'pending'); n++;

const m1 = (await approve(s1, '网站', SITE))[0].m;
assert.match(m1, /发布渠道：网站/); assert.match(m1, /网站新闻由正则向网站提交/); assert.doesNotMatch(m1, /人工发布/); n++;
let r = await row(s1);
assert.deepEqual([r.status, r.channels, r.site_state, r.site_title, r.site_category, r.site_slug, r.manual_todo, r.site_can_queue],
  ['approved', ['website'], 'queued', '虚构同学获虚构奖', 'Award', 'fake-award', [], false]); n++;
assert.equal((await q("select count(*)::int c from feishu_outbox where target = 'group'"))[0].c, 0); n++;   // 没选发通知，不发群
await fails(Q, QUEUE, [s1, JSON.stringify(SITE)], /已在提交中/); n++;

// 只有审批人能提交；Worker 用的几个函数登录用户调不了
await fails(M, QUEUE, [s1, JSON.stringify(SITE)], (e) => e.code === '42501'); n++;
const id1 = await idOf(s1);
for (const [sql, p] of [['select * from promotion_website_todo()', []], ['select promotion_website_save($1,$2,$3,$4)', [id1, 1, 'https://example.invalid/pull/1', null]],
  ['select promotion_website_fallback($1)', ['虚构']], ['select * from promotion_website_open()', []], ['select promotion_website_pr($1,$2)', [id1, 'merged']]]) {
  await fails(Q, sql, p, /当前角色|permission denied/); n++;
}

// Worker 取待提的：带上日期、正文（不填网站正文用定稿）
let todo = await srv('select * from promotion_website_todo()');
assert.equal(todo.length, 1); n++;
assert.deepEqual([todo[0].seq, todo[0].title, todo[0].category, todo[0].summary, todo[0].slug, todo[0].body, todo[0].title_en],
  [s1, '虚构同学获虚构奖', 'Award', '虚构摘要：某虚构团队获得虚构奖项。', 'fake-award', '【虚构】某虚构团队获得虚构奖项', null]); n++;
assert.match(todo[0].decided_on, /^\d{4}-\d{2}-\d{2}$/); n++;

// 提 PR 失败：记原因，10 分钟内不再取；第 10 次仍失败改为 failed 并私信审批人
await srv('select promotion_website_save($1,$2,$3,$4)', [id1, null, null, '虚构：网络错误']);
r = await row(s1);
assert.deepEqual([r.site_state, r.site_error], ['queued', '虚构：网络错误']); n++;
assert.equal((await srv('select * from promotion_website_todo()')).length, 0); n++;
await q('update promotion set site_tries = 9, site_tried_at = null where id = $1', [id1]);
assert.equal((await srv('select * from promotion_website_todo()')).length, 1); n++;
await srv('select promotion_website_save($1,$2,$3,$4)', [id1, null, null, '虚构：仓库不存在']);
r = await row(s1);
assert.deepEqual([r.site_state, r.manual_todo, r.site_can_queue], ['failed', ['website'], true]); n++;
assert.match((await dmsTo(Q)).at(-1), new RegExp(`第 ${s1} 号的网站新闻提交 PR 连续失败（虚构：仓库不存在）`)); n++;

// 重新提交：重新排队、次数清零；再提 PR 成功，私信审批人去审
await call(Q, QUEUE, [s1, JSON.stringify({ ...SITE, title_en: 'Fake Award' })]);
r = await row(s1);
assert.deepEqual([r.site_state, r.site_error, r.site_title_en], ['queued', null, 'Fake Award']); n++;
assert.equal((await q('select site_tries from promotion where id = $1', [id1]))[0].site_tries, 0); n++;
await srv('select promotion_website_save($1,$2,$3,$4)', [id1, 7, 'https://github.com/example/site/pull/7', null]);
r = await row(s1);
assert.deepEqual([r.site_state, r.site_pr_number, r.site_pr_url, r.manual_todo, r.site_can_queue], ['pr_open', 7, 'https://github.com/example/site/pull/7', [], false]); n++;
assert.match((await dmsTo(Q)).at(-1), /已提交 PR：https:\/\/github\.com\/example\/site\/pull\/7/); n++;
// 同一条再保存一次（重复回调）不改
await srv('select promotion_website_save($1,$2,$3,$4)', [id1, 8, 'https://github.com/example/site/pull/8', null]);
assert.equal((await row(s1)).site_pr_number, 7); n++;
await fails(Q, QUEUE, [s1, JSON.stringify(SITE)], /已在提交中/); n++;

// 查 PR：还开着不变；合并后标为网站已发布，私信申请人
let open = await srv('select * from promotion_website_open()');
assert.deepEqual(open.map((o) => [o.seq, o.pr_number]), [[s1, 7]]); n++;
await srv('select promotion_website_pr($1,$2)', [id1, 'open']);
assert.equal((await row(s1)).site_state, 'pr_open'); n++;
await srv('select promotion_website_pr($1,$2)', [id1, 'merged']);
r = await row(s1);
assert.deepEqual([r.site_state, r.published.website.url, r.published.website.pr, r.published.website.auto, r.manual_todo, r.site_can_queue],
  ['merged', 'https://github.com/example/site/pull/7', 7, true, [], false]); n++;
// 合并时先不私信申请人（0490），等网站部署成功才说已上线
assert.doesNotMatch((await dmsTo(M)).at(-1), new RegExp(`第 ${s1} 号）已合并到网站`)); n++;
await srv(`select site_deploy_hook('run:pw-1', true, null, null, now(), 'main', '.github/workflows/deploy.yml')`);
assert.match((await dmsTo(M)).at(-1), new RegExp(`第 ${s1} 号）已在中心网站上线`)); n++;
assert.equal((await srv('select * from promotion_website_open()')).length, 0); n++;
await fails(Q, QUEUE, [s1, JSON.stringify(SITE)], /已在网站发布/); n++;

// 没设凭证：排队的改为人工发布，私信审批人；人工发完登记链接
const s2 = await submit('虚构讲座', '【虚构】周五虚构讲座');
const m2 = (await approve(s2, '网站,微信群', { title: '虚构讲座', category: 'Talk', summary: '虚构讲座简介' }))[0].m;
assert.match(m2, /微信群由 虚构审批人 人工发布/); n++;
assert.deepEqual((await row(s2)).manual_todo, ['wechat']); n++;   // 网站排队中，不算待人工
assert.equal((await srv('select promotion_website_fallback($1) as k', ['没有设置网站仓库的凭证']))[0].k, 1); n++;
r = await row(s2);
assert.deepEqual([r.site_state, r.manual_todo, r.site_can_queue], ['manual', ['wechat', 'website'], true]); n++;
assert.match((await dmsTo(Q)).at(-1), new RegExp(`第 ${s2} 号选了网站，但没有设置网站仓库的凭证，已改为人工发布`)); n++;
assert.equal((await srv('select promotion_website_fallback($1) as k', [null]))[0].k, 0); n++;   // 已转人工的不再处理
await call(Q, 'select mark_promotion_published($1,$2,$3)', [s2, '网站', 'https://example.invalid/news/fake-talk']);
r = await row(s2);
assert.deepEqual([r.manual_todo, r.site_can_queue, r.published.website.url], [['wechat'], false, 'https://example.invalid/news/fake-talk']); n++;

// PR 没合并就关了：私信审批人，可以重新提交
const s3 = await submit('虚构活动', '【虚构】虚构活动回顾');
await approve(s3, 'website', { title: '虚构活动', category: 'Event', summary: '虚构活动回顾' });
const id3 = await idOf(s3);
await srv('select promotion_website_save($1,$2,$3,$4)', [id3, 9, 'https://github.com/example/site/pull/9', null]);
await srv('select promotion_website_pr($1,$2)', [id3, 'closed']);
r = await row(s3);
assert.deepEqual([r.site_state, r.manual_todo, r.site_can_queue], ['closed', ['website'], true]); n++;
assert.match((await dmsTo(Q)).at(-1), /没有合并就关闭了（https:\/\/github\.com\/example\/site\/pull\/9）/); n++;
await call(Q, QUEUE, [s3, JSON.stringify({ title: '虚构活动（改）', category: 'Event', summary: '虚构活动回顾' })]);
r = await row(s3);
assert.deepEqual([r.site_state, r.site_pr_number, r.site_title], ['queued', null, '虚构活动（改）']); n++;

// 补提：没选网站的，9 月 13 日以后通过的可以补上网站渠道
const s4 = await submit('虚构招生', '【虚构】虚构招生说明');
await approve(s4, '微信群');
r = await row(s4);
assert.deepEqual([r.channels, r.site_state, r.site_can_queue], [['wechat'], null, true]); n++;
assert.equal((await row(s4, M)).site_can_queue, false); n++;   // 申请人看不到补提
await fails(Q, QUEUE, [s4, '{}'], /请填新闻标题/); n++;
assert.deepEqual((await row(s4)).channels, ['wechat']); n++;   // 内容不全不补渠道
await q("update promotion set decided_at = '2026-09-01 10:00+08' where seq = $1", [s4]);
assert.equal((await row(s4)).site_can_queue, false); n++;
await fails(Q, QUEUE, [s4, JSON.stringify({ title: '虚构招生', category: 'Recruitment', summary: '虚构招生说明' })], /只补提 9 月 13 日以后/); n++;
await q("update promotion set decided_at = '2026-09-20 10:00+08' where seq = $1", [s4]);
await call(Q, QUEUE, [s4, JSON.stringify({ title: '虚构招生', category: '招生', summary: '虚构招生说明' })]);
r = await row(s4);
assert.deepEqual([r.channels, r.site_state, r.site_category, r.manual_todo], [['wechat', 'website'], 'queued', 'Recruitment', ['wechat']]); n++;

// 没通过的不能提交
const s5 = await submit('虚构待审', '【虚构】待审');
await fails(Q, QUEUE, [s5, JSON.stringify(SITE)], /只有已通过的宣传/); n++;

// 旧的 9 个参数调用仍可用（发通知）
await call(Q, 'select decide_promotion($1,$2,$3,$4,$5,$6,$7,$8,$9)', [s5, 'approve', '发通知', null, null, '虚构标题', null, null, false]);
r = await row(s5);
assert.deepEqual([r.channels, r.feishu_state, r.site_state], [['feishu'], 'queued', null]); n++;

// 文案不出现「请假」「缺席」「补看」
for (const f of ['supabase/migrations/0283_promotion_website.sql', 'web/src/pages/Promotion.tsx']) {
  assert.doesNotMatch(readFileSync(f, 'utf8'), /请假|缺席|补看/, f); n++;
}
console.log(`promotion-website: ${n} assertions passed`);
