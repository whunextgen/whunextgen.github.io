// 联动修补 m 线（0490）的接口层：CI 结果和网站部署从 webhook 进库、没设密钥时提醒、合并后删分支、arXiv 读版本与撤稿。
// 内存数据库里应用全部迁移，GitHub 和 arXiv 用假的。只用虚构数据
import { createHmac } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { ciEvents, siteDeploy, arxivParse, arxivSync, siteBranchSync, githubWebhook, SITE_BRANCH, RPC, VIEWS, type Run, type Env } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };

// ---------- 认事件 ----------
const sha = 'd'.repeat(40);
const wr = (x: object = {}) => ({ id: 901, name: 'verify', head_branch: 'fix-ci', head_sha: sha, html_url: 'https://github.com/demo/repo/actions/runs/901', event: 'pull_request',
  conclusion: 'failure', pull_requests: [{ number: 61, base: { ref: 'finance-portal' } }], path: '.github/workflows/verify.yml', run_started_at: '2026-12-01T01:00:00Z', ...x });
let c = ciEvents('workflow_run', { action: 'completed', workflow_run: wr() });
ok(c.length === 1 && c[0].number === 61 && c[0].state === 'failure' && c[0].sha === sha, 'workflow_run 失败', JSON.stringify(c));
ok(ciEvents('workflow_run', { action: 'in_progress', workflow_run: wr() })[0]?.state === 'pending', '进行中');
ok(ciEvents('workflow_run', { action: 'completed', workflow_run: wr({ conclusion: 'cancelled' }) }).length === 0, '取消的不管');
ok(ciEvents('workflow_run', { action: 'completed', workflow_run: wr({ pull_requests: [{ number: 5, base: { ref: 'main' } }], head_branch: 'main' }) }).length === 0, '网站 main 上的不是 CI');
ok(ciEvents('workflow_run', { action: 'completed', workflow_run: wr({ pull_requests: [] }) })[0]?.branch === 'fix-ci', '复刻仓库的 PR 按分支');
ok(ciEvents('check_run', { action: 'completed', check_run: { ...wr(), app: { slug: 'github-actions' } } }).length === 0, 'Actions 自己的 check_run 不重复认');
ok(ciEvents('check_run', { action: 'completed', check_run: { ...wr({ conclusion: 'success' }), app: { slug: 'other-ci' } } })[0]?.state === 'success', '别的 CI 应用');
ok(ciEvents('workflow_run', { action: 'completed', workflow_run: wr(), repository: { full_name: 'other/repo' } }, 'demo/repo').length === 0, '别的仓库不管');
const dep = siteDeploy('workflow_run', { action: 'completed', workflow_run: wr({ event: 'push', head_branch: 'main', conclusion: 'success', path: '.github/workflows/deploy.yml', run_attempt: 2 }), repository: { full_name: 'demo/repo' } }, 'demo/repo');
ok(dep?.ok === true && dep.key === 'run:901:2' && dep.branch === 'main' && dep.started === '2026-12-01T01:00:00Z', '网站部署成功', JSON.stringify(dep));
ok(siteDeploy('workflow_run', { action: 'completed', workflow_run: wr(), repository: { full_name: 'demo/repo' } }, 'demo/repo') === null, 'PR 触发的不是部署');
ok(SITE_BRANCH.test('news/promotion-12') && SITE_BRANCH.test('site/person-profile-3') && !SITE_BRANCH.test('finance-portal') && !SITE_BRANCH.test('main'), '只删正则开的分支');
ok(RPC.gh_org_done?.[0]?.[0] === 'id' && VIEWS.has('gh_org_todo'), '组织待办：接口与 MCP 可用');

// ---------- arXiv ----------
const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
<entry><id>http://arxiv.org/abs/2601.01234v3</id><title>A Demo
  Preprint &amp; More</title><summary>We study demos.</summary></entry>
<entry><id>http://arxiv.org/abs/2601.05678v2</id><title>Another Demo</title><summary>This paper has been withdrawn by the author.</summary><arxiv:comment xmlns:arxiv="http://arxiv.org/schemas/atom">withdrawn</arxiv:comment></entry>
<entry><id>http://arxiv.org/api/errors#incorrect_id</id><title>Error</title></entry></feed>`;
const ax = arxivParse(atom);
ok(ax.length === 2 && ax[0].id === '2601.01234' && ax[0].version === 3 && ax[0].title === 'A Demo Preprint & More' && !ax[0].withdrawn, '读版本和题目', JSON.stringify(ax));
ok(ax[1].withdrawn === true && ax[1].version === 2, '读撤稿');

// ---------- 内存数据库 ----------
const db = new PGlite(); const mig = new URL('../../supabase/migrations/', import.meta.url);
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(new URL(f, mig), 'utf8'));
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as any;
const run: Run = async (u, text, params) => { await db.query(`select set_config('app.uid', $1, false)`, [u ?? '']); await db.exec(`set role app_api`);
  try { return (await db.query(text, params as any[])).rows as any[]; } finally { await db.exec(`reset role`); } };
const D = (await one(`insert into app_user (name, role, feishu_union_id) values ('虚构负责人', 'director', 'on_demo_m_dir02') returning id`)).id;
const M = (await one(`insert into app_user (name, role, feishu_union_id) values ('虚构成员', 'member', 'on_demo_m_mem02') returning id`)).id;

// 没设密钥：仍是 404，并提醒中心负责人
{ const r = await githubWebhook(new Request('https://x/github/webhook', { method: 'POST', body: '{}' }), {} as Env, run);
  ok(r.status === 404, '没设密钥照旧不收');
  ok((await one(`select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' ~ 'GITHUB_WEBHOOK_SECRET'`, [D])).c === 1, '提醒中心负责人'); }

const env = { GITHUB_WEBHOOK_SECRET: 'k-test', GITHUB_ISSUE_REPO: 'demo/repo', GITHUB_NEWS_REPO: 'demo/repo', GITHUB_NEWS_TOKEN: 't-test' } as unknown as Env;
const hook = (event: string, payload: object, delivery: string) => {
  const raw = JSON.stringify(payload);
  return githubWebhook(new Request('https://x/github/webhook', { method: 'POST', body: raw, headers: { 'x-github-event': event, 'x-github-delivery': delivery,
    'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'k-test').update(raw).digest('hex') } }), env, run);
};
await db.query(`insert into gh_pr (number, title, branch, state) values (61, '虚构 PR', 'fix-ci', 'open')`);
await hook('workflow_run', { action: 'completed', workflow_run: wr(), repository: { full_name: 'demo/repo' } }, 'm-1');
ok((await one(`select ci_state from gh_pr where number = 61`)).ci_state === 'failure', 'CI 结果记在 PR 上');
ok((await one(`select count(*)::int c from feishu_outbox where target = 'assist' and payload->>'text' ~ '^CI 未通过：#61'`)).c === 1, '协助群通报失败');
ok((await one(`select n from gh_event_seen where event = 'workflow_run'`))?.n === 1, '记下收到的事件类型');

// 网站部署成功：已合并的新闻标为已上线
const p = await one(`insert into promotion (user_id, content, has_notice, status, decided_at, site_state, site_pr_number, site_merged_at, published)
  values ($1, '虚构宣传', false, 'approved', now(), 'merged', 8, now() - interval '1 hour', '{"website":{"auto":true}}') returning id, seq`, [M]);
await hook('workflow_run', { action: 'completed', workflow_run: wr({ id: 902, event: 'push', head_branch: 'main', conclusion: 'success', path: '.github/workflows/deploy.yml', pull_requests: [],
  run_started_at: new Date().toISOString() }), repository: { full_name: 'demo/repo' } }, 'm-2');
ok((await one(`select site_live_at from promotion where id = $1`, [p.id])).site_live_at, '部署成功：新闻已上线');
ok((await one(`select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' ~ '已在中心网站上线'`, [M])).c === 1, '告诉申请人');

// 合并后删分支
const gl: string[] = [];
const gfetch = (async (u: string, init?: RequestInit) => { gl.push(`${init?.method ?? 'GET'} ${new URL(u).pathname}`); return new Response(null, { status: 204 }); }) as typeof fetch;
const k = await siteBranchSync(env, run, gfetch);
ok(k === 1 && gl[0] === `DELETE /repos/demo/repo/git/refs/heads/news/promotion-${p.seq}`, '删新闻分支', JSON.stringify(gl));
ok((await siteBranchSync(env, run, gfetch)) === 0, '删过的不再删');

// arXiv：读版本、存库
const topic = (await one(`insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-MW','虚构课题',$1,'big',true,false,'project') returning id`, [D])).id;
const unit = (await one(`insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-MW-1','虚构单元',$1,'paper',$2,true,false,'project') returning id`, [M, topic])).id;
await db.query(`insert into achievement (project_id, title, link) values ($1, 'A Demo Preprint', 'https://arxiv.org/abs/2601.01234')`, [unit]);
const urls: string[] = [];
const afetch = (async (u: string) => { urls.push(u); return new Response(atom, { status: 200 }); }) as typeof fetch;
await arxivSync(run, afetch);
ok(urls[0]?.startsWith('https://export.arxiv.org/api/query?id_list=2601.01234'), '按编号读 arXiv', urls[0]);
ok((await one(`select version from arxiv_watch where arxiv_id = '2601.01234'`)).version === 3, '记下版本');
ok((await arxivSync(run, afetch)) === 0 && urls.length === 1, '一周内不再读');

console.log(bad ? `link2-m: ${bad} / ${n} 项失败` : `link2-m: ${n} 项通过`);
if (bad) process.exit(1);
