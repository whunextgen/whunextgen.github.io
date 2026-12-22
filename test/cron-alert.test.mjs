// 定时任务出错提醒（0688）：一轮合成一条、中文名与用途、原因归类、6 小时内同一步骤不重复提醒。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = (u) => q(`select set_config('app.uid', $1, false)`, [u ?? '']);
let n = 0;
// 默认发协助群一条；uid 是成员的看私信
const G = 'assist';
const msgs = async (uid) => q(`select payload->>'text' t from feishu_outbox where coalesce(user_id::text, target) = $1 order by id`, [uid]);
const last = async (uid) => (await msgs(uid)).at(-1)?.t ?? '';
const count = async (uid) => (await one(`select count(*)::int c from feishu_outbox where coalesce(user_id::text, target) = $1`, [uid])).c;
const beat = (steps) => q(`select cron_beat($1::text::jsonb, 100)`, [JSON.stringify(steps)]);

const D = (await one(`insert into app_user (name, role, feishu_union_id) values ('虚构负责人甲', 'director', 'on_demo_dir') returning id`)).id;
const D2 = (await one(`insert into app_user (name, role, feishu_union_id) values ('虚构负责人乙', 'director', 'on_demo_dir2') returning id`)).id;
const M = (await one(`insert into app_user (name, role, feishu_union_id) values ('虚构成员', 'member', 'on_demo_mem') returning id`)).id;

// ---------- 对照表：中文名和一句话用途 ----------
assert.equal((await one(`select name from cron_step_info where step = 'coin_tick'`)).name, '名义币结算'); n++;
assert.match((await one(`select note from cron_step_info where step = 'coin_tick'`)).note, /名义币/); n++;
assert.match((await one(`select name from cron_step_info where step = 'driveReplacedCleanup'`)).name, /已替换/); n++;
assert.match((await one(`select note from cron_step_info where step = 'nasProbe'`)).note, /NAS/); n++;

// ---------- 原因归类 ----------
const kind = async (e) => (await one(`select cron_error_kind($1) k`, [e])).k;
assert.equal(await kind('write CONNECTION_CLOSED 2e5f workers.alt:5432'), 'conn'); n++;
assert.equal(await kind('request timeout'), 'conn'); n++;
assert.equal(await kind('permission denied for table project'), 'perm'); n++;
assert.equal(await kind('GitHub 返回 403：Forbidden'), 'perm'); n++;
assert.equal(await kind('飞书返回 99991663'), 'ext'); n++;
assert.equal(await kind('arXiv 返回 503'), 'ext'); n++;
assert.equal(await kind('Aldine MCP 连不上'), 'conn'); n++;
assert.equal(await kind('boom'), 'other'); n++;
assert.equal(await kind('value unassigned'), 'other', '词里带 nas 三个字母的不算 NAS'); n++;

// ---------- 一轮 19 个步骤同时连接失败：协助群一条，中心负责人和成员不各收一条 ----------
const all = Array.from({ length: 19 }, (_, i) => ({ step: i === 0 ? 'coin_tick' : `demo_step_${i}`, ok: false, error: 'write CONNECTION_CLOSED 2e5f workers.alt:5432' }));
await beat(all);
assert.equal(await count(G), 1); n++;
assert.equal(await count(D) + await count(D2), 0); n++;
assert.equal(await count(M), 0); n++;
assert.equal((await one(`select count(*)::int c from cron_error`)).c, 19); n++;
let t = await last(G);
assert.match(t, /^正则的定时任务这一轮有 19 项没跑成，原因都是数据库或外部服务连接临时中断，正则会自动重试，一般不用处理。/); n++;
assert.match(t, /名义币结算（coin_tick）：发放和季末作废名义币/); n++;
assert.match(t, /demo_step_1（demo_step_1）/, '对照表里没有的步骤照旧显示原名'); n++;
assert.match(t, /【数据库或外部服务连接临时中断】19 项/); n++;
assert.match(t, /原始报错（给维护的人看）：coin_tick: write CONNECTION_CLOSED/); n++;
assert.match(t, /\/health/); n++;
assert.equal(await one(`select count(*)::int c from feishu_outbox where payload->>'text' like '%这一轮有 19 项没跑成%'`).then((r) => r.c), 1, '同样的话只有一条'); n++;

// ---------- 混合原因：分段列出，其他类带原始报错的前 200 字 ----------
await beat([
  { step: 'unit_stall_tick', ok: false, error: 'permission denied for function unit_stall_tick' },
  { step: 'arxivSync', ok: false, error: 'arXiv 返回 503' },
  { step: 'mystery_step', ok: false, error: 'A'.repeat(300) },
]);
assert.equal(await count(G), 2); n++;
t = await last(G);
assert.match(t, /有 3 项没跑成，原因有 3 类：账号或令牌权限不够 1 项、外部服务出错 1 项、其他原因 1 项。/); n++;
assert.match(t, /【账号或令牌权限不够】1 项：.*研究单元停滞（unit_stall_tick）/s); n++;
assert.match(t, /【外部接口出错】1 项：.*arXiv 版本与撤稿（arxivSync）/s); n++;
assert.match(t, /【其他原因】1 项：.*mystery_step.*原始报错：A{200}/s); n++;
assert.ok(!t.includes('A'.repeat(201)), '只留前 200 字'); n++;
assert.match(t, /原始报错（给维护的人看）：unit_stall_tick: permission denied.*；arxivSync: arXiv 返回 503/s); n++;

// ---------- 6 小时内同一步骤不重复提醒 ----------
await beat([
  { step: 'unit_stall_tick', ok: false, error: 'permission denied for function unit_stall_tick' },
  { step: 'arxivSync', ok: false, error: 'arXiv 返回 503' },
  { step: 'mystery_step', ok: false, error: 'boom' },
]);
assert.equal(await count(G), 2, '6 小时内不再发'); n++;
assert.equal((await one(`select count(*)::int c from cron_error where step = 'arxivSync'`)).c, 2, '出错记录照旧每轮都写'); n++;
await beat([{ step: 'coin_tick', ok: true }, { step: 'unit_stall_tick', ok: false, error: 'permission denied' }]);
assert.equal(await count(G), 2, '成功的一轮不发'); n++;
assert.equal((await one(`select fails from cron_step where step = 'coin_tick'`)).fails, 0); n++;

// 过了 6 小时的步骤重新提醒，且只列它
await q(`update cron_step set alerted_at = now() - interval '7 hours' where step = 'unit_stall_tick'`);
await beat([{ step: 'unit_stall_tick', ok: false, error: 'permission denied' }]);
assert.equal(await count(G), 3); n++;
t = await last(G);
assert.match(t, /有 1 项没跑成/); n++;
assert.doesNotMatch(t, /arxivSync|mystery_step/); n++;
assert.equal((await msgs(G)).length, 3); n++;

// 设为 director：逐个私信中心负责人，协助群不发
await q(`update path_param set value = '"director"' where key = 'cron_alert_to'`);
await beat([{ step: 'demo_private', ok: false, error: 'boom' }]);
assert.deepEqual([await count(D), await count(D2), await count(M), await count(G)], [1, 1, 0, 3]); n++;

console.log(`cron-alert: ${n} 项通过`);
