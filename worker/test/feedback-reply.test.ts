// 反馈的回复（0284）：私信卡片末尾的小字、webhook 收到「反馈」议题的评论和关闭时私信提交人、定时任务把回复发到 GitHub。只用虚构数据
import { createHmac } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { noticeCard, noticeView, githubWebhook, feedbackAnswer, feedbackReplySync, feedbackReplyComment, DM_FOOTER, type Run, type Env } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };

// ---------- 私信卡片末尾一行小字；群卡片不加 ----------
const texts = (card: any) => JSON.stringify(card);
const dm = noticeCard({ text: '已批准：「虚构采购」1,000.00 元（虚构经费卡）', by: '虚构经办' }, 'https://example.test').card;
ok(texts(dm).includes(DM_FOOTER), '私信卡片带「本卡片不接收回复」');
const els = (dm as any).body.elements[1].columns[0].elements;
ok(els.at(-1).text.content === DM_FOOTER && els.at(-1).text.text_color === 'zz-mute', '小字在最后一行、淡色', JSON.stringify(els.at(-1)));
ok(!texts(noticeCard({ text: '新反馈 #3', group: true, kind: 'post' }, 'https://example.test').card).includes(DM_FOOTER), '群卡片不加');
ok(texts(noticeCard({ text: 'x', card: { title: '每日卡片', fields: [['今天', '虚构']] } }, 'https://example.test').card).includes(DM_FOOTER), '数据库给版式的私信卡片也加');
ok(!texts(noticeCard({ text: 'x', group: true, card: { title: '研讨会预告' } }, 'https://example.test').card).includes(DM_FOOTER), '数据库给版式的群卡片不加');
// 反馈回复的卡片：标题按回复、处理、不予处理分，不被正文里的字样带偏
ok(noticeView({ text: '你提的反馈 #3（资源申领按钮灰了）有新回复：预算那边已改好', url: 'https://github.com/o/r/issues/9#issuecomment-1', btn: '查看回复' }, 'https://example.test').title === '反馈有新回复', '标题：有新回复');
ok(noticeView({ text: '你提的反馈 #3（资源申领按钮灰了）已处理，回复：好了' }, 'https://example.test').title === '反馈已处理', '标题：已处理');
ok(noticeView({ text: '你提的反馈 #3（任务页）不予处理' }, 'https://example.test').title === '反馈不予处理', '标题：不予处理');
{ const v = noticeView({ text: '你提的反馈 #3（x）有新回复：y', url: 'https://github.com/o/r/issues/9#issuecomment-1', btn: '查看回复' }, 'https://example.test');
  ok(v.btn.text === '查看回复' && v.btn.url === 'https://github.com/o/r/issues/9#issuecomment-1', '按钮「查看回复」直达评论', JSON.stringify(v.btn)); }

// ---------- 评论署名只写角色 ----------
ok(feedbackReplyComment(' 已修好 ', 'owner') === '已修好\n\n—— 由正则回复（反馈负责人）', '负责人署名');
ok(feedbackReplyComment('已修好', 'director').endsWith('—— 由正则回复（中心负责人）'), '中心负责人署名');

// ---------- 识别「反馈」议题的评论和关闭 ----------
const issue = (x: object = {}) => ({ number: 501, title: '[反馈 #1] 资源申领按钮灰了', html_url: 'https://github.com/example/repo/issues/501', labels: [{ name: '反馈' }], state_reason: 'completed', closed_at: '2026-12-02T03:04:05Z', ...x });
const comment = (id: number, body: string) => ({ id, body, html_url: `https://github.com/example/repo/issues/501#issuecomment-${id}`, user: { login: 'someone' } });
ok(feedbackAnswer('issue_comment', { action: 'created', issue: issue(), comment: comment(11, '认领：周五前') }) === null, '认领评论不通知');
ok(feedbackAnswer('issue_comment', { action: 'created', issue: issue({ labels: [] }), comment: comment(12, '回复') }) === null, '没有「反馈」标签的议题不管');
ok(feedbackAnswer('issue_comment', { action: 'edited', issue: issue(), comment: comment(13, '改') }) === null, '改评论不通知');
ok(feedbackAnswer('issues', { action: 'reopened', issue: issue() }) === null, '重新打开不通知');
ok(feedbackAnswer('issue_comment', { action: 'created', issue: issue(), comment: comment(14, 'x'), repository: { full_name: 'other/repo' } }, 'example/repo') === null, '别的仓库不管');
ok(feedbackAnswer('issues', { action: 'closed', issue: issue({ state_reason: 'not_planned' }) })?.reason === 'not_planned', '不予处理');

// ---------- webhook 端到端：内存数据库 ----------
const db = new PGlite(); const mig = new URL('../../supabase/migrations/', import.meta.url);
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(new URL(f, mig), 'utf8'));
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as any;
const M = (await one(`insert into app_user (name, role, feishu_open_id) values ('虚构提交人', 'member', 'demo-open-fb-m') returning id`)).id;
const O = (await one(`insert into app_user (name, role, feishu_open_id) values ('虚构负责人', 'member', 'demo-open-fb-o') returning id`)).id;
await db.query(`update feedback_route set owner_id = $1 where page = 'resource'`, [O]);
const F = await one(`insert into feedback (user_id, body, page, issue_number, issue_url) values ($1, '资源申领按钮灰了', '#/resource', 501, 'https://github.com/example/repo/issues/501') returning id, seq`, [M]);
await db.query(`update feedback set owner_id = $1, owner_via = 'rotation', owner_at = now() where id = $2`, [O, F.id]);   // 0651：负责人按轮转定下
const run: Run = async (u, text, params) => { await db.query(`select set_config('app.uid', $1, false)`, [u ?? '']); await db.exec(`set role app_api`);
  try { return (await db.query(text, params as any[])).rows as any[]; } finally { await db.exec(`reset role`); } };
const env = { GITHUB_WEBHOOK_SECRET: 'k-test', GITHUB_ISSUE_REPO: 'example/repo', GITHUB_ISSUE_TOKEN: 't-test' } as unknown as Env;
let dlv = 0;
const hook = (event: string, payload: object, secret = 'k-test') => {
  const raw = JSON.stringify(payload);
  return githubWebhook(new Request('https://x/github/webhook', { method: 'POST', body: raw, headers: { 'x-github-event': event, 'x-github-delivery': `d-${++dlv}`,
    'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex') } }), env, run);
};
const dms = async () => (await db.query(`select payload from feishu_outbox where user_id = $1 order by id`, [M])).rows.map((r: any) => r.payload);
ok((await hook('issue_comment', { action: 'created', issue: issue(), comment: comment(21, '已修好') }, 'k-wrong')).status === 401, '签名不对的不收');
ok((await dms()).length === 0, '签名不对的不通知');
let res = await (await hook('issue_comment', { action: 'created', issue: issue(), comment: comment(21, '已修好，刷新即可') })).json() as any;
ok(res.answered === true && res.skipped === true, '普通评论：私信提交人，不进协助群', JSON.stringify(res));
let d = await dms();
ok(d.length === 1 && d[0].text === `你提的反馈 #${F.seq}（资源申领按钮灰了）有新回复：已修好，刷新即可` && d[0].url.endsWith('#issuecomment-21') && d[0].btn === '查看回复', '私信内容和按钮', JSON.stringify(d));
res = await (await hook('issue_comment', { action: 'created', issue: issue(), comment: comment(21, '已修好，刷新即可') })).json() as any;
ok(res.answered === false && (await dms()).length === 1, 'GitHub 重投同一条评论不重复');
res = await (await hook('issues', { action: 'closed', issue: issue(), sender: { login: 'someone' } })).json() as any;
d = await dms();
ok(res.answered === true && res.queued === true && d.length === 1 && d[0].text.includes('已处理，回复：已修好'), '紧跟着的关闭并进同一张卡片，协助群照常通报', JSON.stringify(d));
res = await (await hook('issue_comment', { action: 'created', issue: issue(), comment: comment(22, '认领：我来') })).json() as any;
ok(res.answered === undefined && res.queued === true && (await dms()).length === 1, '认领评论只进协助群', JSON.stringify(res));
res = await (await hook('issue_comment', { action: 'created', issue: issue({ number: 9999 }), comment: comment(23, '别的') })).json() as any;
ok(res.answered === false, '不是由反馈转成的议题不通知');

// ---------- 定时任务：发评论、关闭议题，失败的记下原因 ----------
await db.query(`update feishu_outbox set status = 'sent' where user_id = $1`, [M]);
// 上面 GitHub 已关闭；已关闭的不能再关（z 线），这里当作议题又打开了
await db.query(`update feedback set status = 'open', closed_at = null, close_kind = null where id = $1`, [F.id]);
await run(O, `select submit_feedback_reply($1, '这次真的修好了', true)`, [F.id]);
const calls: { url: string; method: string; body: any }[] = [];
const fake = (fail = false) => (async (url: string, init: any) => {
  calls.push({ url, method: init.method, body: JSON.parse(init.body) });
  if (fail) return new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), { status: 403 });
  return init.method === 'POST' ? new Response(JSON.stringify({ id: 31, html_url: 'https://github.com/example/repo/issues/501#issuecomment-31' }), { status: 201 })
    : new Response(JSON.stringify({ number: 501, state: 'closed', closed_at: '2026-12-02T06:00:00Z' }), { status: 200 });
}) as unknown as typeof fetch;
await feedbackReplySync({ ...env, GITHUB_ISSUE_TOKEN: undefined } as Env, run, fake());
ok(calls.length === 0 && /未配置/.test((await one(`select last_error from feedback_reply`)).last_error), '没配令牌的不调 GitHub，记下原因');
await db.query(`update feedback_reply set tried_at = now() - interval '1 hour'`);
await feedbackReplySync(env, run, fake());
ok(calls.length === 2 && calls[0].url === 'https://api.github.com/repos/example/repo/issues/501/comments' && calls[0].body.body === '这次真的修好了\n\n—— 由正则回复（反馈负责人）', '先发评论，署名只写角色', JSON.stringify(calls[0]));
ok(!calls[0].body.body.includes('虚构负责人'), '评论里没有姓名');
ok(calls[1].method === 'PATCH' && calls[1].url.endsWith('/issues/501') && calls[1].body.state === 'closed' && calls[1].body.state_reason === 'completed', '再关闭议题', JSON.stringify(calls[1]));
const rr = await one(`select status, comment_id::text c, closed_at from feedback_reply`);
ok(rr.status === 'sent' && rr.c === '31', '记为已发出', JSON.stringify(rr));
d = (await dms()).slice(1);
ok(d.length === 1 && d[0].text.endsWith('已处理，回复：这次真的修好了'), '回复并关闭只私信一张', JSON.stringify(d));
res = await (await hook('issue_comment', { action: 'created', issue: issue(), comment: comment(31, '这次真的修好了\n\n—— 由正则回复（反馈负责人）') })).json() as any;
ok(res.answered === false, '正则发的评论经 webhook 回来不重复');
res = await (await hook('issues', { action: 'closed', issue: issue({ closed_at: '2026-12-02T06:00:00Z' }) })).json() as any;
ok(res.answered === false && (await dms()).length === 2, '正则关闭的议题经 webhook 回来不重复');
// GitHub 拒绝：记下原因，下次再试时不重复发已发出的评论
calls.length = 0;
await run(O, `select submit_feedback_reply($1, '补一句说明', false)`, [F.id]);
await feedbackReplySync(env, run, fake(true));
const r2 = await one(`select status, tries, last_error from feedback_reply where body = '补一句说明'`);
ok(r2.status === 'queued' && r2.tries === 1 && /403/.test(r2.last_error), 'GitHub 拒绝的记下原因、留待再试', JSON.stringify(r2));

console.log(bad ? `feedback-reply: ${bad}/${n} failed` : `feedback-reply: all passed (${n})`);
if (bad) process.exit(1);
