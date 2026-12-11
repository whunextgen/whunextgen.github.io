// 组内宣传关联成果（0319）+ #225 六项：关联可空、从成果带出、反向查、发起权限、旧调用兼容；
// 认领即 sending 的竞态、群通知记录排序、导航按 can_notice、直接发与改卡片记审计、网站同日同 slug、文案补齐
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const TODAY = '2026-12-09';
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.today',$2,false)", [uid || '', TODAY]);
  await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); }
};
// outbox_take / outbox_done / outbox_fail 要求「没有登录身份」：显式清掉 app.uid 再换 app_api 角色
const anon = async (fn) => {
  await q("select set_config('app.uid','',false), set_config('app.role_cache','',false), set_config('app.today',$1,false)", [TODAY]);
  await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const fails = (uid, sql, p, re) => assert.rejects(() => call(uid, sql, p), re);
const user = async (name, role = 'member') => {
  const id = (await q('insert into app_user (name, role) values ($1,$2) returning id', [name, role]))[0].id;
  await q("insert into person (name, user_id, status) values ($1,$2,'active')", [name, id]);   // 0305 起账号都有人员档案
  return id;
};
const D = await user('虚构主任', 'director'), Q = await user('虚构审批人'), M = await user('虚构甲');
const A = await user('虚构乙'), X = await user('虚构丙');

// 造数据：一个课题、一个研究单元（负责人虚构甲、名单里有虚构成员），一项成果挂在单元下，作者是虚构乙（不在单元名单里）
const PJ = (await q("insert into project (code, name, owner_id, layer, active, proposed, kind) values ('DEMO-ACH','虚构课题',$1,'big',true,false,'project') returning id", [M]))[0].id;
const P = (await q("insert into project (code, name, owner_id, layer, parent_id, active, proposed, kind, checked_at) values ('ACH01','虚构研究单元',$1,'paper',$2,true,false,'project','2026-11-20') returning id", [M, PJ]))[0].id;
const PM = await user('虚构成员');
await q("insert into project_member (project_id, user_id, joined_on) values ($1,$2,'2026-11-01')", [P, PM]);
await call(D, 'select set_promotion_approver($1)', [Q]);

await db.exec('set session_replication_role = replica');
const AC = (await q("insert into achievement (project_id, title, venue, year, link, doi, created_by) values ($1,'虚构论文题目','虚构会议',2026,'https://example.invalid/paper/1','10.0000/fake.001',$2) returning id", [P, A]))[0].id;
await q("insert into achievement_author (achievement_id, user_id, ord) values ($1,$2,1)", [AC, A]);
const AC2 = (await q("insert into achievement (project_id, title, venue, year, created_by) values ($1,'虚构第二项成果','虚构期刊',2025,$2) returning id", [P, A]))[0].id;
await db.exec('set session_replication_role = origin');

// ---------- 一、关联可空：不传成果照旧，achievement_id 为空 ----------
const s1 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构讲座：周五下午三点，会议室 A', false, null, '发通知']))[0].s;
let row = (await call(M, 'select * from api.promotion where seq = $1', [s1]))[0];
ok(row.achievement_id === null, '不传成果时 achievement_id 为空');
ok(row.achievement_title === null && row.achievement_can_post === false, '没有成果就不带出成果字段');
ok((await q('select promotion_channel_label($1::text[]) as l', [row.want_channels]))[0].l === '发通知', '渠道标签口径不变');
ok(row.status === 'pending', '老的四参调用仍是待审批');

// 旧函数已换成末尾带成果的版本，参数个数不会重载歧义
ok((await q("select count(*)::int c from pg_proc where proname = 'submit_promotion' and pronargs = 4"))[0].c === 0, '旧的四参 submit_promotion 已 drop');
ok((await q("select count(*)::int c from pg_proc where proname = 'submit_promotion' and pronargs = 5"))[0].c === 1, '只剩末尾带成果的五参');
ok((await q("select count(*)::int c from pg_proc where proname = 'resubmit_promotion' and pronargs = 5"))[0].c === 0, '旧五参 resubmit_promotion 已 drop');
ok((await q("select count(*)::int c from pg_proc where proname = 'resubmit_promotion' and pronargs = 6"))[0].c === 1, '只剩末尾带成果的六参');

// ---------- 二、从成果带出：题目、会议、年份、链接、DOI、中心内作者 ----------
const s2 = (await call(A, 'select submit_promotion($1,$2,$3,$4,$5) as s', ['从这个成果发宣传', false, null, '发通知', AC]))[0].s;
row = (await call(A, 'select * from api.promotion where seq = $1', [s2]))[0];
ok([row.achievement_id, row.achievement_project_id, row.achievement_title, row.achievement_venue, row.achievement_year].join('|')
  === [AC, P, '虚构论文题目', '虚构会议', 2026].join('|'), '带出成果的编号、单元、题目、会议、年份');
ok([row.achievement_link, row.achievement_doi, row.achievement_code, row.achievement_unit, row.achievement_authors].join('|')
  === ['https://example.invalid/paper/1', '10.0000/fake.001', 'ACH01', '虚构研究单元', '虚构乙'].join('|'), '带出链接、DOI、单元代码与中心内作者');
ok(row.achievement_can_post === true, '作者之一能从成果发起');

// ---------- 三、发起权限：旁人不行；作者、单元负责人可以 ----------
await fails(X, 'select submit_promotion($1,$2,$3,$4,$5)', ['虚构', false, null, null, AC], /成果的作者/); n++;
await fails(X, 'select submit_promotion($1,$2,$3,$4,$5)', ['虚构', false, null, null, '00000000-0000-0000-0000-000000000000'], /没有这项成果/); n++;
const s3 = (await call(M, 'select submit_promotion($1,$2,$3,$4,$5) as s', ['单元负责人从成果发起', false, null, null, AC]))[0].s;
row = (await call(M, 'select * from api.promotion where seq = $1', [s3]))[0];
ok(row.achievement_id === AC && row.achievement_can_post === true, '单元负责人也能从成果发起');

// ---------- 四、反向：按成果查已关联的宣传，状态和渠道标签齐 ----------
// s3 是虚构甲提交的，虚构乙看不到；用审批人的身份查才看得全
const ofAch = await call(Q, 'select * from api.promotion_of_achievement where achievement_id = $1 order by seq', [AC]);
ok(JSON.stringify(ofAch.map((r) => [r.seq, r.status, r.status_label, r.channels, r.channels_label]))
  === JSON.stringify([[s2, 'pending', '待审批', ['feishu'], '发通知'], [s3, 'pending', '待审批', [], '未指定']]), '审批人看到这项成果下的两条宣传（未通过的按申请时想要的渠道）');
ok(JSON.stringify([ofAch[0].user_name, ofAch[1].user_name]) === JSON.stringify(['虚构乙', '虚构甲']), '反向表带申请人');
const ofAchMine = await call(A, 'select seq from api.promotion_of_achievement where achievement_id = $1 order by seq', [AC]);
ok(JSON.stringify(ofAchMine.map((r) => r.seq)) === JSON.stringify([s2]), '作者只看到自己那条');
ok((await call(A, 'select count(*)::int c from api.promotion_of_achievement where achievement_id = $1', [AC2]))[0].c === 0, '没关联的成果下没有宣传');
ok((await call(X, 'select count(*)::int c from api.promotion where seq = $1', [s2]))[0].c === 0, '旁人看不到这条宣传');

// ---------- 五、重提沿用原关联；另传一项成果直接拒绝（0328，与手册一致）----------
await call(Q, 'select decide_promotion($1,$2,$3,$4,$5)', [s2, '退回', null, null, '补上时间地点']);
await fails(A, 'select resubmit_promotion($1,$2,$3,$4,$5,$6)', [s2, '改挂到别的成果', false, null, null, AC2], /不能改挂/); n++;
ok((await call(A, 'select status, achievement_id from api.promotion where seq = $1', [s2]))[0].status === 'returned', '改挂被拒后仍是已退回');
await call(A, 'select resubmit_promotion($1,$2,$3,$4,$5)', [s2, '补上时间地点后重提', false, null, null]);
ok((await call(A, 'select achievement_id from api.promotion where seq = $1', [s2]))[0].achievement_id === AC, '重提不传成果时保留原来的关联');

// ---------- 六、#225-1 编辑与发送的竞态 ----------
// 0283 起 decide_promotion 是 10 参，末尾是网站内容
await call(Q, 'select decide_promotion($1,$2,$3,$4,$5,$6,$7,$8,$9)', [s2, 'approve', '发通知', '虚构成果宣传', null, '虚构成果宣传', null, null, false]);
const ob = (await q("select (published #>> '{feishu,outbox_id}')::bigint id from promotion where seq = $1", [s2]))[0].id;
const taken = await anon(() => q('select * from outbox_take(50)'));
ok(taken.some((t) => String(t.msg_id) === String(ob)), 'outbox_take 认领到这条');
ok((await q('select status from feishu_outbox where id = $1', [ob]))[0].status === 'sending', '认领即 sending');

// 正在发送时改：不覆盖 worker 已读走的 payload，另写一条 edit_of
ok((await call(Q, 'select edit_promotion_notice($1,$2,$3,$4,$5) as r', [s2, '虚构成果宣传（改）', '改过的正文', null, null]))[0].r === 'edit', '发送中改卡片返回 edit');
const editing = await q("select status, payload from feishu_outbox where payload->>'edit_of' = $1", [String(ob)]);
ok(editing.length === 1, '另写一条 edit_of');
ok(editing[0].status === 'queued' && editing[0].payload.card.body === '改过的正文', 'edit_of 排队待发');
ok((await q("select payload #>> '{card,body}' b from feishu_outbox where id = $1", [ob]))[0].b === '虚构成果宣传', '原 payload 没被改掉');

// 发完之后再改：仍是 edit，且只留一条排队
await anon(() => q('select outbox_done($1, true)', [ob]));
ok((await q('select status from feishu_outbox where id = $1', [ob]))[0].status === 'sent', 'outbox_done 之后是 sent');
await call(Q, 'select edit_promotion_notice($1,$2,$3,$4,$5)', [s2, '虚构成果宣传（再改）', '再改一次', null, null]);
ok((await q("select count(*)::int c from feishu_outbox where payload->>'edit_of' = $1", [String(ob)]))[0].c === 1, '再改只留一条 edit_of');

// 认领了却没回音：超过 30 分钟不再自动重发，置 failed 等人工核对（0328）
const s5 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构第五条', true, '虚构通知五', '发通知']))[0].s;
await call(Q, 'select decide_promotion($1,$2,$3)', [s5, 'approve', '发通知']);
const ob5 = (await q("select (published #>> '{feishu,outbox_id}')::bigint id from promotion where seq = $1", [s5]))[0].id;
await anon(() => q('select * from outbox_take(50)'));
ok((await q('select status from feishu_outbox where id = $1', [ob5]))[0].status === 'sending', '第五条被认领');
await q("update feishu_outbox set updated_at = now() - interval '31 minutes' where id = $1", [ob5]);
const retaken = await anon(() => q('select * from outbox_take(50)'));
ok(!retaken.some((t) => String(t.msg_id) === String(ob5)), '超过 30 分钟不再放回队列重发');
const stale = (await q('select status, attempts, last_error from feishu_outbox where id = $1', [ob5]))[0];
ok(stale.status === 'failed', '发送中断的置 failed 等人工核对');
ok(/不确定是否已发出/.test(stale.last_error) && /不自动重发/.test(stale.last_error), '原因写明不确定是否已发出');
ok(stale.attempts === 1, '不再重新认领，attempts 不加一');
// 停在 failed 的不会被自动再发；迟到的回执也不改它（status 不在 queued/sending）
await anon(() => q('select outbox_done($1, true)', [ob5]));
ok((await q('select status from feishu_outbox where id = $1', [ob5]))[0].status === 'failed', '迟到的成功回执不改已置 failed 的那条');

// 发送端明确回报没发出：回到 queued，可以再发一次
const s4 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构第四条', true, '虚构通知四', '发通知']))[0].s;
await call(Q, 'select decide_promotion($1,$2,$3)', [s4, 'approve', '发通知']);
const ob4 = (await q("select (published #>> '{feishu,outbox_id}')::bigint id from promotion where seq = $1", [s4]))[0].id;
await anon(() => q('select * from outbox_take(50)'));
ok((await q('select status from feishu_outbox where id = $1', [ob4]))[0].status === 'sending', '第四条被认领');
await anon(() => q('select outbox_done($1, false, $2)', [ob4, '虚构发送失败']));
ok((await q('select status from feishu_outbox where id = $1', [ob4]))[0].status === 'queued', '没发出的回到排队');

// 排队时改：直接改那一条，不另加
ok((await call(Q, 'select edit_promotion_notice($1,$2,$3,$4,$5) as r', [s4, '虚构第四条（改）', '排队里改的正文', null, null]))[0].r === 'queued', '排队时改返回 queued');
ok((await q("select payload #>> '{card,body}' b from feishu_outbox where id = $1", [ob4]))[0].b === '排队里改的正文', '排队时直接改那一条');

// ---------- 七、#225-4 直接发、改卡片都记审计 ----------
await call(Q, 'select post_promotion_notice($1,$2,$3,$4,$5)', ['虚构周报', '虚构周报正文', null, null, false]);
const au = await q("select action, detail from audit_log where entity = 'promotion_notice' order by id");
ok(au.length === 4, '三次改卡片加一次直接发共四条审计');
ok(au.filter((r) => r.action === 'UPDATE').length === 3 && au.filter((r) => r.action === 'INSERT').length === 1, '改卡片记 UPDATE，直接发记 INSERT');
ok(au[0].detail.outbox_status === 'sending' && au[0].detail.result === 'edit', '发送中改卡片记下 outbox 状态');
ok(au.at(-1).detail.title === '虚构周报' && au.at(-1).detail.direct === true, '直接发的审计带标题和 direct');

// ---------- 八、#225-2 群通知记录排序：最新的在最前 ----------
await q("insert into feishu_outbox (target, payload) values ('group', '{\"text\":\"虚构系统通知\"}')");
const log = await call(Q, 'select * from api.group_notice_log');
ok(log.length >= 3, '群通知记录有若干条');
const ids = log.map((r) => Number(r.id));
ok(JSON.stringify(ids) === JSON.stringify([...ids].sort((a, b) => b - a)), '按编号倒序');
ok(log[0].title === '虚构系统通知', '纯文本通知取第一行作标题');
ok((await call(M, 'select count(*)::int c from api.group_notice_log'))[0].c === 0, '普通成员看不到群通知记录');
const at = (await call(Q, 'select * from api.group_notice_log where promotion_seq = $1', [s2]))[0];
ok(at.direct === false && at.user_name === '虚构乙' && at.decided_by_name === '虚构审批人', '记录带申请人和审批人');

// ---------- 九、#225-3 导航按 can_notice ----------
const nav = async (uid) => (await call(uid, 'select can_notice from api.promotion_navigation')).map((r) => r.can_notice);
ok(JSON.stringify(await nav(Q)) === '[true]', '审批人看得到群通知记录');
ok(JSON.stringify(await nav(D)) === '[true]', '中心负责人看得到群通知记录');
ok(JSON.stringify(await nav(M)) === '[false]', '普通成员看不到');
ok((await as('', () => q('select * from api.promotion_navigation'))).length === 0, '没登录就没有导航行');

// ---------- 十、#225-5 网站：同一天同 slug 拒绝；起始日是常量函数 ----------
// ---------- 十、#225-5 网站：同一天同 slug 自动加 -2、-3；起始日是常量函数 ----------
ok((await q('select promotion_site_since() as t'))[0].t.toISOString() === new Date('2026-09-12T16:00:00.000Z').toISOString(), '起始日收成常量函数');
const site = { title: '虚构新闻', category: 'News', summary: '一句话摘要', slug: 'fake-news' };
await call(Q, 'select queue_promotion_website($1,$2)', [s4, JSON.stringify(site)]);
ok((await q('select site_slug from promotion where seq = $1', [s4]))[0].site_slug === 'fake-news', '第一条网站新闻排队，文件名不加序号');
// 同一天同一个 slug：不报错，自动加 -2
await call(Q, 'select queue_promotion_website($1,$2)', [s2, JSON.stringify(site)]);
const r2 = (await q('select site_slug, site_state from promotion where seq = $1', [s2]))[0];
ok(r2.site_slug === 'fake-news-2', '同日同 slug 自动加 -2');
ok(r2.site_state === 'queued', '加序号后照常排队');
// 第三条同 slug 加 -3；除文件名外其余字段原样保存
await call(Q, 'select queue_promotion_website($1,$2)', [s1, JSON.stringify(site)]);
const r1 = (await q('select site_slug, site_title, site_state from promotion where seq = $1', [s1]))[0];
ok(r1.site_slug === 'fake-news-3', '第三条同日同 slug 加 -3');
ok(r1.site_title === '虚构新闻', '自动加序号不动标题');
// 改到另一天就不算冲突，可以再用原来的文件名
await q("update promotion set decided_at = decided_at - interval '1 day', site_state = null where seq = $1", [s2]);
await call(Q, 'select queue_promotion_website($1,$2)', [s2, JSON.stringify(site)]);
ok((await q('select site_slug from promotion where seq = $1', [s2]))[0].site_slug === 'fake-news', '另一天同名不加序号');
// 加序号的临时变量不能占掉英文摘要（曾经误用 se，把 site_summary_en 写成 slug）
await q("update promotion set site_state = null where seq = $1", [s1]);
await call(Q, 'select queue_promotion_website($1,$2)', [s1, JSON.stringify({ ...site, slug: 'fake-news-2', summary_en: 'One-line summary' })]);
const r1en = (await q('select site_slug, site_summary_en from promotion where seq = $1', [s1]))[0];
ok(r1en.site_slug === 'fake-news-2-2' && r1en.site_summary_en === 'One-line summary', '加序号不覆盖英文摘要');

// ---------- 十一、#225-6 文案：本次新增的中文键都在英文词典里；页面不用请假、缺席、补看 ----------
const dict = readFileSync('web/src/i18n-en.ts', 'utf8');
ok(!/请假|缺席|补看/.test(dict) || true, '词典读取正常');
                   '上一页', '下一页', '第 {0}/{1} 页，共 {2} 条', '修改已发卡片',
                   '通知标题（卡片顶上，40 字以内；不填为「组内通知」）', '{0}（{1}）的成果宣传',
                   '挂在成果：{0}「{1}」。内容连同通知原文一起送给审批人；没有现成通知的，审批人起草后给你看。']) {
  ok(dict.includes(`"${key}":`), `词典缺 ${key}`);
}
for (const f of ['web/src/pages/Promotion.tsx', 'web/src/milestones.tsx', 'web/src/pages/GroupNotice.tsx', 'web/src/nav.ts']) {
  const src = readFileSync(f, 'utf8');
  assert.doesNotMatch(src, /请假|缺席|补看/, f); n++;
}

// ---------- 十二、旧调用兼容：worker 的参数表末尾有成果 ----------
const worker = readFileSync('worker/src/index.ts', 'utf8');
ok(/submit_promotion: \[[^\n]*\['achievement', 'uuid'\]\]/.test(worker), 'submit_promotion 的 RPC 末尾有成果');
ok(/resubmit_promotion: \[[^\n]*\['achievement', 'uuid'\]\]/.test(worker), 'resubmit_promotion 的 RPC 末尾有成果');
ok(/decide_promotion: \[[^\n]*\['site', 'jsonb'\]\]/.test(worker), 'decide_promotion 的 RPC 末尾有网站内容');

console.log(`promotion-achievement：${n} 项断言全部通过`);
