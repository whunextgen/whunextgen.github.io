// 助理轮转（0323）：webhook 里认出议题和 PR 的事件、写进库里（按投递去重）；上线时读 GitHub 补齐（只读）；
// 反馈回复按关闭方式关闭议题；MCP 只读工具。只用虚构数据和虚构的 GitHub 账号
import { createHmac } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { assistEvent, assistBackfill, githubWebhook, feedbackReplySync, sitePr, siteChangeClosed, MCP_TOOLS, RPC, VIEWS, type Run, type Env } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };

// ---------- 认事件 ----------
const is = (x: object = {}) => ({ number: 41, title: '示例议题', html_url: 'https://github.com/example/repo/issues/41', state: 'open', assignee: { login: 'Fake-Alpha' }, ...x });
const pr = (x: object = {}) => ({ number: 52, title: '示例 PR', body: 'Closes #41', html_url: 'https://github.com/example/repo/pull/52', draft: false, state: 'open', merged: false,
  user: { login: 'fake-alpha' }, head: { ref: 'fix/41-x' }, base: { ref: 'finance-portal' }, ...x });
let e = assistEvent('issues', { action: 'assigned', issue: is() }) as any;
ok(e?.kind === 'issue' && e.assignee === 'fake-alpha' && e.number === 41 && e.state === 'open', '指派：账号转小写', JSON.stringify(e));
e = assistEvent('issues', { action: 'closed', issue: is({ state: 'closed', state_reason: 'not_planned' }) }) as any;
ok(e?.state === 'closed' && e.state_reason === 'not_planned', '关闭带原因');
ok(assistEvent('issues', { action: 'labeled', issue: is() }) === null, '加标签不管');
ok(assistEvent('issues', { action: 'assigned', issue: is({ pull_request: {} }) }) === null, 'PR 当议题推来的不管');
ok(assistEvent('issues', { action: 'assigned', issue: is(), repository: { full_name: 'other/repo' } }, 'example/repo') === null, '别的仓库不管');
ok((assistEvent('issues', { action: 'assigned', issue: is({ assignee: { login: 'bad login' } }) }) as any)?.assignee === null, '账号不合规的不认');
e = assistEvent('pull_request', { action: 'synchronize', pull_request: pr() }) as any;
ok(e?.kind === 'pr' && e.author === 'fake-alpha' && e.branch === 'fix/41-x' && e.body === 'Closes #41', 'PR 推送', JSON.stringify(e));
ok(assistEvent('pull_request', { action: 'opened', pull_request: pr({ base: { ref: 'main' } }) }) === null, '不是中台分支的 PR 不管');
ok(assistEvent('pull_request', { action: 'labeled', pull_request: pr() }) === null, 'PR 加标签不管');
ok((assistEvent('pull_request', { action: 'closed', pull_request: pr({ state: 'closed', merged: true }) }) as any)?.merged === true, '合并');
ok((assistEvent('pull_request_review', { action: 'submitted', pull_request: pr(), review: { state: 'CHANGES_REQUESTED' } }) as any)?.review_state === 'changes_requested', '要求修改');
ok(assistEvent('pull_request_review', { action: 'submitted', pull_request: pr(), review: { state: 'approved' } }) === null, '审查通过不管');

// ---------- webhook 端到端：内存数据库 ----------
const db = new PGlite(); const mig = new URL('../../supabase/migrations/', import.meta.url);
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(new URL(f, mig), 'utf8'));
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as any;
await db.query(`update path_param set value = to_jsonb(now() - interval '1 hour') where key = 'assist_review_from'`);
const A = (await one(`insert into app_user (name, role, feishu_open_id) values ('虚构助理', 'member', 'demo-open-as-a') returning id`)).id;
await db.query(`insert into github_account (user_id, login, confirmed_at) values ($1, 'fake-alpha', now())`, [A]);
const run: Run = async (u, text, params) => { await db.query(`select set_config('app.uid', $1, false)`, [u ?? '']); await db.exec(`set role app_api`);
  try { return (await db.query(text, params as any[])).rows as any[]; } finally { await db.exec(`reset role`); } };
const env = { GITHUB_WEBHOOK_SECRET: 'k-test', GITHUB_ISSUE_REPO: 'example/repo', GITHUB_ISSUE_TOKEN: 't-test' } as unknown as Env;
const hook = (event: string, payload: object, delivery: string) => {
  const raw = JSON.stringify(payload);
  return githubWebhook(new Request('https://x/github/webhook', { method: 'POST', body: raw, headers: { 'x-github-event': event, 'x-github-delivery': delivery,
    'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'k-test').update(raw).digest('hex') } }), env, run);
};
let res = await (await hook('issues', { action: 'assigned', issue: is(), sender: { login: 'someone' } }, 'as-1')).json() as any;
ok(res.ok === true, '收下', JSON.stringify(res));
ok((await one(`select count(*)::int c from assist_item where issue = 41`)).c === 1, '指派后起算');
await hook('issues', { action: 'assigned', issue: is(), sender: { login: 'someone' } }, 'as-1');
ok((await one(`select count(*)::int c from github_delivery where id = 'assist:as-1'`)).c === 1, '重投只记一次');
await hook('pull_request', { action: 'opened', pull_request: pr() }, 'as-2');
ok((await one(`select paused_since from assist_item where issue = 41`)).paused_since != null, 'PR 待审时暂停');
res = await (await hook('pull_request', { action: 'opened', pull_request: pr() }, 'as-2')).json() as any;
ok(res.ok === true, '协助群通报照旧（按同一投递去重）', JSON.stringify(res));
await hook('pull_request', { action: 'closed', pull_request: pr({ state: 'closed', merged: true }) }, 'as-3');
ok((await one(`select finish_kind from assist_item where issue = 41`)).finish_kind === 'merged', '合并即完成');

// ---------- 补齐：只读 GitHub，读一次 ----------
const calls: string[] = [];
const go = (async (url: string, init: any) => {
  calls.push(`${init?.method ?? 'GET'} ${url}`);
  const body = url.includes('/issues?') ? [{ number: 70, title: '开着的议题', html_url: 'https://github.com/example/repo/issues/70', state: 'open', assignee: { login: 'fake-alpha' } },
    { number: 71, title: '没人领', state: 'open', assignee: null, assignees: [] }, { number: 72, title: 'PR', state: 'open', pull_request: {}, assignee: { login: 'fake-alpha' } }]
    : [{ number: 80, title: '等审查', body: 'Fixes #70', state: 'open', draft: false, user: { login: 'fake-alpha' }, head: { ref: 'x' }, base: { ref: 'finance-portal' } }];
  return new Response(JSON.stringify(body), { status: 200 });
}) as unknown as typeof fetch;
ok(await assistBackfill(env, run, go) === 1, '补齐一个有指派的议题');
ok(calls.every((c) => c.startsWith('GET https://api.github.com/repos/example/repo/')) && calls.length === 2, '只读', JSON.stringify(calls));
ok((await one(`select paused_since from assist_item where issue = 70`)).paused_since != null, '开着的 PR 一并补上');
ok(await assistBackfill(env, run, go) === null && calls.length === 2, '补过的不再读');
ok(await assistBackfill({ ...env, GITHUB_ISSUE_TOKEN: undefined } as unknown as Env, run, go) === null, '没有令牌什么都不做');

// ---------- 反馈回复：按关闭方式关闭议题 ----------
const M = (await one(`insert into app_user (name, role, feishu_open_id) values ('虚构提交人', 'member', 'demo-open-as-m') returning id`)).id;
const O = (await one(`insert into app_user (name, role, feishu_open_id) values ('虚构负责人', 'member', 'demo-open-as-o') returning id`)).id;
await db.query(`update feedback_route set owner_id = $1 where page = 'resource'`, [O]);
const F = await one(`insert into feedback (user_id, body, page, issue_number, issue_url) values ($1, '虚构反馈', '#/resource', 90, 'https://github.com/example/repo/issues/90') returning id`, [M]);
await db.query(`update feedback set owner_id = $1, owner_via = 'rotation', owner_at = now() where id = $2`, [O, F.id]);   // 0651：负责人按轮转定下
await run(O, `select submit_feedback_reply($1, '不需要改', true, 'wontfix')`, [F.id]);
const sent: { url: string; body: any }[] = [];
const go2 = (async (url: string, init: any) => { sent.push({ url, body: JSON.parse(init.body) });
  return new Response(JSON.stringify(url.endsWith('/comments') ? { id: 7001, html_url: 'https://github.com/example/repo/issues/90#issuecomment-7001' } : { closed_at: '2026-12-20T01:00:00Z' }), { status: 200 }); }) as unknown as typeof fetch;
await feedbackReplySync(env, run, go2);
ok(sent.length === 2 && sent[1].body.state === 'closed' && sent[1].body.state_reason === 'not_planned', '不需要改的记为 not_planned', JSON.stringify(sent));

// ---------- 0400：按数字编号认人；议题删除或转移；网站新闻 PR 经 webhook 回来 ----------
e = assistEvent('issues', { action: 'assigned', issue: is({ assignee: { login: 'Fake-Alpha', id: 9001 } }) }) as any;
ok(e?.assignee === 'fake-alpha' && e.assignee_id === '9001', '指派带数字编号', JSON.stringify(e));
ok((assistEvent('pull_request', { action: 'opened', pull_request: pr({ user: { login: 'fake-alpha', id: 9001 } }) }) as any)?.author_id === '9001', 'PR 作者带数字编号');
e = assistEvent('issues', { action: 'transferred', issue: is(), changes: { new_issue: { html_url: 'https://github.com/other/repo/issues/3' } } }) as any;
ok(e?.action === 'transferred' && e.new_url === 'https://github.com/other/repo/issues/3', '转移带新地址', JSON.stringify(e));
ok((assistEvent('issues', { action: 'deleted', issue: is() }) as any)?.action === 'deleted', '删除');
// 改了登录名：按编号认出是同一个人，计时不断
await hook('issues', { action: 'assigned', issue: is({ number: 43, assignee: { login: 'fake-alpha', id: 9001 } }) }, 'as-10');
ok((await one(`select gh_id::text v from github_account where user_id = $1`, [A])).v === '9001', '第一次见到编号就绑上');
await hook('issues', { action: 'edited', issue: is({ number: 43, assignee: { login: 'fake-renamed', id: 9001 } }) }, 'as-11');
ok((await one(`select login from github_account where user_id = $1`, [A])).login === 'fake-renamed', '改名后登记跟着改');
ok((await one(`select count(*)::int c from assist_item where issue = 43 and ended is null`)).c === 1 && (await one(`select login from assist_item where issue = 43`)).login === 'fake-renamed', '改名不断计时');
await hook('issues', { action: 'deleted', issue: is({ number: 43 }) }, 'as-12');
ok((await one(`select ended from assist_item where issue = 43`)).ended === 'excluded' && (await one(`select state_reason from gh_issue where number = 43`)).state_reason === 'deleted', '删除的议题结束计时');
// 网站新闻 PR
const sp = (x: object = {}) => ({ action: 'closed', repository: { full_name: 'example/site' }, pull_request: { number: 12, merged: true, base: { ref: 'main' }, head: { ref: 'news/promotion-3' }, ...x } });
ok(JSON.stringify(sitePr('pull_request', sp(), 'example/site')) === JSON.stringify({ number: 12, branch: 'news/promotion-3', merged: true }), '认出网站新闻 PR');
ok(sitePr('pull_request', sp({ head: { ref: 'fix/x' } }), 'example/site') === null && sitePr('pull_request', sp(), undefined) === null
  && sitePr('pull_request', { ...sp(), action: 'opened' }, 'example/site') === null, '别的 PR 不管');
// 网站人员、论文 PR（site/…）关闭：叫醒网站改动同步（0616）
ok(siteChangeClosed('pull_request', sp({ head: { ref: 'site/person-join-7' } }), 'example/site') && !siteChangeClosed('pull_request', sp(), 'example/site')
  && !siteChangeClosed('pull_request', { ...sp({ head: { ref: 'site/person-join-7' } }), action: 'opened' }, 'example/site')
  && !siteChangeClosed('pull_request', sp({ head: { ref: 'site/person-join-7' } }), 'example/other'), '认出网站改动 PR 关闭');
// MCP 能调到新登记的
ok(!RPC.retry_feedback_issue, '反馈不再转议题，重提的操作撤掉（0786）');
for (const k of ['set_promotion_files', 'release_record', 'release_note_send', 'release_note_skip', 'create_typed_task', 'claim_task', 'accept_task', 'set_rule_param', 'set_task_type']) ok(!!RPC[k], `RPC 登记 ${k}`);
for (const v of ['promotion_file', 'feedback_issue_failed', 'release', 'rule_param', 'task_type']) ok(VIEWS.has(v), `视图登记 ${v}`);

// ---------- 大小写：登记写成 Octo-Example，GitHub 推来的写法不同，照样认到同一个人 ----------
const X = (await one(`insert into app_user (name, role, feishu_open_id) values ('虚构助理大小写', 'member', 'demo-open-as-x') returning id`)).id;
await db.query(`insert into github_account (user_id, login, confirmed_at) values ($1, 'Octo-Example', now())`, [X]);
e = assistEvent('issues', { action: 'assigned', issue: is({ number: 44, assignee: { login: 'OCTO-Example', id: 9100 } }) }) as any;
ok(e?.assignee === 'octo-example', '推来的账号转小写', JSON.stringify(e));
await hook('issues', { action: 'assigned', issue: is({ number: 44, assignee: { login: 'OCTO-Example', id: 9100 } }) }, 'as-20');
ok((await one(`select gh_id::text v from github_account where user_id = $1`, [X])).v === '9100', '大小写不同也绑上编号');
ok((await one(`select login from github_account where user_id = $1`, [X])).login === 'Octo-Example', '登记的写法不动');
ok((await one(`select count(*)::int c from assist_rows() where issue = 44 and user_id = $1`, [X])).c === 1, '计时记到本人名下');
await hook('pull_request', { action: 'opened', pull_request: pr({ number: 53, body: 'Closes #44', user: { login: 'Octo-EXAMPLE', id: 9100 } }) }, 'as-21');
ok((await one(`select paused_since from assist_item where issue = 44`)).paused_since != null, 'PR 作者写法不同也停表');
await hook('pull_request', { action: 'closed', pull_request: pr({ number: 53, body: 'Closes #44', state: 'closed', merged: true, user: { login: 'octo-example', id: 9100 } }) }, 'as-22');
ok((await one(`select finish_kind from assist_rows() where issue = 44 and user_id = $1`, [X])).finish_kind === 'merged', '合并即完成，记在本人名下');

// ---------- MCP ----------
const tool = MCP_TOOLS.find((x) => x.name === 'assist_review');
ok(tool && tool.inputSchema.type === 'object' && /只读/.test(tool.description), 'MCP 有只读的轮转工具');

if (bad) { console.log(`assist: ${bad}/${n} failed`); process.exit(1); }
console.log(`assist: all passed (${n})`);
