// 联动修补 m 线（0490）数据库一侧：CI 结果、webhook 健康、网站部署与新闻上线、删分支、改名换头像与发表同步网站、arXiv、GitHub 组织待办。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = (u) => q(`select set_config('app.uid', $1, false)`, [u ?? '']);
let n = 0;
const outbox = async (re, target = null) => (await one(`select count(*)::int c from feishu_outbox where payload->>'text' ~ $1 and ($2::text is null or target = $2)`, [re, target])).c;
const dmTo = async (u, re) => (await one(`select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' ~ $2`, [u, re])).c;

const D = (await one(`insert into app_user (name, role, feishu_union_id) values ('虚构负责人', 'director', 'on_demo_m_dir01') returning id`)).id;
const M = (await one(`insert into app_user (name, role, feishu_union_id) values ('虚构成员', 'member', 'on_demo_m_mem01') returning id`)).id;
const A = (await one(`insert into app_user (name, role, feishu_union_id) values ('虚构作者', 'member', 'on_demo_m_aut01') returning id`)).id;
await as(null);

// ---------- 一、CI ----------
const sha1 = 'a'.repeat(40), sha2 = 'b'.repeat(40);
await q(`insert into gh_pr (number, title, branch, state) values (31, '虚构修复', 'fix-demo', 'open')`);
const ci = (d, st, sha, num = 31) => one(`select github_ci_event($1, $2::jsonb) v`, [d, JSON.stringify({ number: num, state: st, name: 'verify', url: 'https://github.com/demo/repo/actions/runs/1', sha })]);
assert.equal((await ci('c1', 'failure', sha1)).v, true);
assert.equal((await one(`select ci_state from gh_pr where number = 31`)).ci_state, 'failure');
assert.equal(await outbox('^CI 未通过：#31', 'assist'), 1); n++;
assert.equal((await one(`select payload->>'thread' t from feishu_outbox where payload->>'text' ~ '^CI 未通过' limit 1`)).t, 'pr:31', '回在 PR 的话题里'); n++;
assert.equal((await ci('c1', 'failure', sha1)).v, false, '同一投递不重复'); n++;
await ci('c2', 'failure', sha1);
assert.equal(await outbox('^CI 未通过：#31'), 1, '同一提交失败只报一次'); n++;
await ci('c3', 'success', sha2);
assert.equal(await outbox('^CI 已恢复通过：#31'), 1); n++;
await ci('c4', 'failure', sha2);
assert.equal(await outbox('^CI 未通过：#31'), 2, '恢复后再失败再报'); n++;
assert.equal((await ci('c5', 'failure', sha1, 999)).v, false, '不认识的 PR 不记'); n++;
assert.equal((await one(`select github_ci_event('c6', '{"branch":"fix-demo","state":"pending"}'::jsonb) v`)).v, true, '没有编号的按分支找'); n++;
await as(M);
await assert.rejects(q(`select github_ci_event('c7', '{"number":31,"state":"success"}'::jsonb)`), /不能执行/); n++;
await as(null);

// ---------- 二、webhook 健康 ----------
await q(`select github_health_tick(false)`);
await q(`select github_health_tick(false)`);
assert.equal(await dmTo(D, 'GITHUB_WEBHOOK_SECRET'), 1, '没设密钥：一天提醒一次'); n++;
await q(`update gh_alert set at = now() - interval '25 hours' where key = 'secret_missing'`);
await q(`select github_health_tick(false)`);
assert.ok((await one(`select at from gh_alert where key = 'secret_missing'`)).at > new Date(Date.now() - 3600e3), '隔天再提醒'); n++;
await q(`select github_seen('issues')`); await q(`select github_seen('issues')`); await q(`select github_seen('pull_request')`);
assert.equal((await one(`select n from gh_event_seen where event = 'issues'`)).n, 2); n++;
await q(`select github_health_tick(true)`);
assert.equal(await dmTo(D, '没有收到'), 0, '刚开始看，不判断'); n++;
await q(`update gh_event_seen set first_at = now() - interval '40 days' where event = '*'`);
await q(`update gh_event_seen set last_at = now() - interval '35 days' where event = 'pull_request'`);
const h = (await one(`select github_health_tick(true) h`)).h;
assert.ok(h.quiet.includes('workflow_run') && h.quiet.includes('pull_request') && !h.quiet.includes('issues'), JSON.stringify(h)); n++;
assert.equal(await dmTo(D, '「workflow_run」事件'), 1); n++;
await q(`select github_health_tick(true)`);
assert.equal(await dmTo(D, '「workflow_run」事件'), 1, '一周提醒一次'); n++;
await q(`insert into github_delivery (id, at) values ('old-1', now() - interval '100 days'), ('new-1', now() - interval '10 days')`);
await q(`select github_health_tick(true)`);
assert.deepEqual((await q(`select id from github_delivery where id in ('old-1', 'new-1')`)).map((r) => r.id), ['new-1'], '投递记录保留 90 天'); n++;

// ---------- 三、网站部署与新闻上线 ----------
const mkPromo = async () => (await one(`insert into promotion (user_id, content, has_notice, status, decided_at, site_state, site_pr_number, site_pr_url)
  values ($1, '虚构宣传', false, 'approved', now(), 'pr_open', 7, 'https://github.com/demo/site/pull/7') returning id, seq`, [M]));
const p1 = await mkPromo();
await q(`select promotion_website_pr($1, 'merged')`, [p1.id]);
assert.equal(await dmTo(M, `第 ${p1.seq} 号）`), 0, '合并时先不告诉申请人'); n++;
assert.equal(await one(`select site_deploy_hook('run:1:1', true, null, null, now(), 'feature', 'deploy.yml') v`).then((r) => r.v), null, '不是 main 的不算'); n++;
assert.equal(await one(`select site_deploy_hook('run:1:1', true, null, null, now(), 'main', '.github/workflows/verify.yml') v`).then((r) => r.v), null, '不是部署工作流的不算'); n++;
await q(`select site_deploy_hook('run:2:1', false, $1, 'https://github.com/demo/site/actions/runs/2', now(), 'main', '.github/workflows/deploy.yml')`, ['c'.repeat(40)]);
assert.equal(await outbox(`^中心网站部署失败（提交 ccccccc）。\n已合并、等上线的组内宣传：第 ${p1.seq} 号`, 'assist'), 1); n++;
assert.equal(await dmTo(D, `第 ${p1.seq} 号已合并到网站，但网站部署失败`), 1, '告诉审批人（没设审批人时是中心负责人）'); n++;
assert.equal((await one(`select site_deploy_hook('run:3:1', true, null, null, now(), 'main', '.github/workflows/deploy.yml') v`)).v, 1);
const pr1 = await one(`select site_live_at, published from promotion where id = $1`, [p1.id]);
assert.ok(pr1.site_live_at && pr1.published.website.live_at); n++;
assert.equal(await dmTo(M, `第 ${p1.seq} 号）已在中心网站上线`), 1); n++;
assert.equal((await one(`select site_deploy_hook('run:3:1', true, null, null, now(), 'main', '.github/workflows/deploy.yml') v`)).v, 0, '同一次部署不重复'); n++;
const p2 = await mkPromo();
await q(`select promotion_website_pr($1, 'merged')`, [p2.id]);
await q(`update promotion set site_merged_at = now() - interval '7 hours' where id = $1`, [p2.id]);
assert.equal((await one(`select site_live_tick() k`)).k, 1);
assert.equal(await dmTo(M, `第 ${p2.seq} 号）已合并到网站，正则还没收到`), 1, '等不到部署结果的照旧告诉已合并'); n++;
assert.equal((await one(`select site_live_tick() k`)).k, 0); n++;

// ---------- 四、合并后删分支 ----------
const br = await q(`select * from site_branch_todo()`);
assert.ok(br.some((b) => b.branch === `news/promotion-${p1.seq}`), JSON.stringify(br)); n++;
await q(`select site_branch_done('promotion', $1)`, [p1.id]);
assert.ok(!(await q(`select * from site_branch_todo()`)).some((b) => b.branch === `news/promotion-${p1.seq}`)); n++;

// ---------- 五、改名换头像、发表 ----------
const pe = (await one(`insert into person (name, status, rank, name_en, site_person_slug) values ('虚构旧名', 'active', 'assistant', 'Demo Old', 'demo-old') returning id`)).id;
await q(`update person set name = '虚构新名', avatar_url = 'https://example.com/a.png' where id = $1`, [pe]);
const sc = await one(`select * from site_change_todo() where kind = 'person_profile'`);
assert.equal(sc.op, 'patch'); assert.equal(sc.path, 'content/people/demo-old.yml');
assert.deepEqual(sc.fields, { name: 'Demo Old', nameZh: '虚构新名', avatar: 'https://example.com/a.png' }); n++;
await q(`update person set name = '虚构又一名' where id = $1`, [pe]);
assert.equal((await one(`select count(*)::int c from site_change where obj_id = $1 and kind = 'person_profile'`, [pe])).c, 1, '排着的不重复排'); n++;
const pe2 = (await one(`insert into person (name, status, rank) values ('虚构无条目', 'active', 'intern') returning id`)).id;
await q(`update person set name = '虚构无条目二' where id = $1`, [pe2]);
assert.equal((await one(`select count(*)::int c from site_change where obj_id = $1`, [pe2])).c, 0, '网站上没有条目的不排'); n++;

const topic = (await one(`insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-M','虚构课题',$1,'big',true,false,'project') returning id`, [D])).id;
const unit = (await one(`insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-M-1','虚构单元',$1,'paper',$2,true,false,'project') returning id`, [M, topic])).id;
const ach = (await one(`insert into achievement (project_id, title, venue, year, link, site_paper_slug) values ($1, 'A Demo Preprint', 'arXiv', 2026, 'https://arxiv.org/abs/2601.01234', '2026-a-demo-preprint') returning id`, [unit])).id;
await q(`insert into achievement_author (achievement_id, user_id, ord) values ($1, $2, 1)`, [ach, A]);
const ms = (await one(`insert into milestone (project_id, kind, on_date, source) values ($1, 'publish', current_date, 'manual') returning id`, [unit])).id;
await q(`update achievement set publish_id = $2, venue = 'ACL 2026', link = 'https://aclanthology.org/demo' where id = $1`, [ach, ms]);
assert.equal((await one(`select count(*)::int c from object_event where obj_id = $1 and event = 'published'`, [ach])).c, 1); n++;
const pu = await one(`select * from site_change_todo() where kind = 'paper_update'`);
assert.equal(pu.op, 'patch'); assert.equal(pu.path, 'content/publications/2026-a-demo-preprint.yml');
assert.deepEqual(pu.fields, { venue: 'ACL 2026', year: 2026, type: 'Conference', link: 'https://aclanthology.org/demo' }); n++;

// ---------- 六、arXiv ----------
await q(`update achievement set link = 'https://arxiv.org/abs/2601.01234v1' where id = $1`, [ach]);
const due = await q(`select * from arxiv_watch_due()`);
assert.ok(due.some((d) => d.arxiv_id === '2601.01234'), JSON.stringify(due)); n++;
await q(`select arxiv_watch_save($1::jsonb)`, [JSON.stringify([{ id: '2601.01234', found: true, version: 1, withdrawn: false, title: 'A Demo Preprint' }])]);
assert.equal(await dmTo(M, 'arXiv 2601.01234'), 0, '第一次只记版本'); n++;
assert.ok(!(await q(`select * from arxiv_watch_due()`)).some((d) => d.arxiv_id === '2601.01234'), '一周内不再查'); n++;
await q(`select arxiv_watch_save($1::jsonb)`, [JSON.stringify([{ id: '2601.01234', found: true, version: 2, withdrawn: false, title: 'A Demo Preprint' }])]);
assert.equal(await dmTo(M, 'arXiv 2601.01234 有新版本 v2'), 1, '告诉研究单元负责人'); n++;
assert.equal(await dmTo(A, 'arXiv 2601.01234 有新版本 v2'), 1, '告诉作者'); n++;
await q(`select arxiv_watch_save($1::jsonb)`, [JSON.stringify([{ id: '2601.01234', found: true, version: 3, withdrawn: true, title: 'A Demo Preprint' }])]);
assert.equal(await dmTo(D, 'arXiv 2601.01234 已显示撤稿'), 1, '撤稿也告诉中心负责人'); n++;
await q(`select arxiv_watch_save($1::jsonb)`, [JSON.stringify([{ id: '2601.01234', found: true, version: 3, withdrawn: true }])]);
assert.equal(await dmTo(M, 'arXiv 2601.01234'), 2, '没变化不再说'); n++;

// ---------- 七、GitHub 组织 ----------
await q(`insert into github_account (user_id, login) values ($1, 'demo-dev-one')`, [A]);
assert.equal((await one(`select count(*)::int c from gh_org_todo`)).c, 0, '待确认的不邀请'); n++;
await q(`update github_account set confirmed_at = now(), confirmed_by = $2 where user_id = $1`, [A, D]);
const inv = await one(`select * from my_todo_all where user_id = $1 and kind = 'gh_org_invite'`, [D]);
assert.match(inv.title, /邀请进 GitHub 组织：虚构作者（GitHub 账号 demo-dev-one）/); n++;
await as(M);
await assert.rejects(q(`select gh_org_done($1)`, [inv.obj_id]), /人事岗/); n++;
await as(D);
await q(`select gh_org_done($1)`, [inv.obj_id]);
assert.equal((await one(`select count(*)::int c from my_todo_all where kind = 'gh_org_invite'`)).c, 0); n++;
assert.equal((await one(`select count(*)::int c from api.gh_org_todo where done_by_name = '虚构负责人'`)).c, 1); n++;
await as(null);
await q(`update github_account set active = false, inactive_at = now() where user_id = $1`, [A]);
const rm = await one(`select * from my_todo_all where user_id = $1 and kind = 'gh_org_remove'`, [D]);
assert.match(rm.title, /移出 GitHub 组织：虚构作者/); n++;
await q(`update github_account set active = true where user_id = $1`, [A]);
assert.equal((await one(`select count(*)::int c from my_todo_all where kind like 'gh_org_%'`)).c, 0, '还没移出就又启用：撤掉移出，也不用再邀请'); n++;
await q(`update github_account set active = false where user_id = $1`, [A]);
await as(D);
await q(`select gh_org_done((select id from gh_org_todo where kind = 'remove' and done_at is null))`);
await as(null);
await q(`update github_account set active = true where user_id = $1`, [A]);
assert.equal((await one(`select kind from gh_org_todo where done_at is null`)).kind, 'invite', '移出后又启用：重新邀请'); n++;

console.log(`link2-m: ${n} 项断言全部通过`);
