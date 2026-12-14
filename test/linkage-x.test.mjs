// 联动 x 线（0410–0413）数据库一侧：网站改动排队、NAS 目录与中断、定时任务出错记录、MCP 读取留痕与来源、
// 飞书登录不按姓名对原有账号、旧 open_id 换出 union_id 后并回重复账号、通讯录变化、租户。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = (u) => q(`select set_config('app.uid', $1, false)`, [u ?? '']);
let n = 0;
const outbox = async (re) => (await one(`select count(*)::int c from feishu_outbox where payload->>'text' ~ $1`, [re])).c;

const D = (await one(`insert into app_user (name, role, feishu_union_id) values ('虚构负责人', 'director', 'on_demo_dir') returning id`)).id;
const M = (await one(`insert into app_user (name, role, feishu_union_id) values ('虚构成员', 'member', 'on_demo_mem') returning id`)).id;

// ---------- 网站：事件排队 ----------
const p1 = (await one(`insert into person (name, status, rank) values ('虚构新人', 'active', 'intern') returning id`)).id;
await as(null);
await q(`select emit_event('person', $1, 'joined')`, [p1]);
let c = await one(`select state, note from site_change where obj_id = $1`, [p1]);
assert.equal(c.state, 'waiting'); assert.match(c.note, /英文名/); n++;
assert.ok((await one(`select count(*)::int c from my_todo_all where kind = 'site_person' and user_id = $1`, [D])).c === 1); n++;
await q(`select emit_event('person', $1, 'joined')`, [p1]);
assert.equal((await one(`select count(*)::int c from site_change where obj_id = $1`, [p1])).c, 1, '同一改动不重复排'); n++;
await as(M);
await assert.rejects(q(`select set_person_site($1, null, 'Demo New')`, [p1]), /无权/); n++;
await as(D);
await assert.rejects(q(`select set_person_site($1, 'Bad Slug', null)`, [p1]), /文件名/); n++;
await q(`select set_person_site($1, null, 'Demo New')`, [p1]);
c = await one(`select state from site_change where obj_id = $1`, [p1]);
assert.equal(c.state, 'queued'); n++;
await as(null);
const todo = await one(`select * from site_change_todo() where kind = 'person_join'`);
assert.equal(todo.op, 'create'); assert.equal(todo.path, 'content/people/demo-new.yml'); assert.equal(todo.fields.category, 'Intern'); assert.equal(todo.fields.nameZh, '虚构新人'); n++;
await as(D);
await assert.rejects(q(`select * from site_change_todo()`), /不能执行/); n++;
// 身份变更：没有对应条目的等着；有条目的直接排
await as(null);
await q(`update person set site_person_slug = 'demo-old' where id = $1`, [p1]);
await q(`update person set rank = 'assistant' where id = $1`, [p1]);
await q(`select emit_event('person', $1, 'rank_changed', 'intern', 'assistant')`, [p1]);
const rk = await one(`select * from site_change_todo() where kind = 'person_rank'`);
assert.equal(rk.op, 'patch'); assert.equal(rk.fields.category, 'RA'); n++;
await q(`select site_change_save($1, 42, 'https://github.com/demo/site/pull/42', null, $2)`, [rk.id, rk.slug]);
await q(`select site_change_pr($1, 'merged')`, [rk.id]);
assert.equal((await one(`select count(*)::int c from object_event where obj_id = $1 and event = 'site_synced'`, [p1])).c, 1); n++;
// 录用 → 论文条目
const topic = (await one(`insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id`, [D])).id;
const unit = (await one(`insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-1','虚构单元',$1,'paper',$2,true,false,'project') returning id`, [M, topic])).id;
const ach = (await one(`insert into achievement (project_id, title, venue, year, other_authors) values ($1, 'A Demo Benchmark for Testing', 'ACL', 2026, 'Outside One, Outside Two') returning id`, [unit])).id;
await q(`insert into achievement_author (achievement_id, user_id, ord) values ($1, $2, 1)`, [ach, M]);
await q(`select emit_event('outcome', $1, 'accepted')`, [ach]);
const pa = await one(`select * from site_change_todo() where kind = 'paper_add'`);
assert.equal(pa.path, 'content/publications/2026-a-demo-benchmark-for-testing.yml');
assert.deepEqual(pa.fields.authors, ['虚构成员', 'Outside One', 'Outside Two']); assert.equal(pa.fields.type, 'Conference'); n++;
for (let i = 0; i < 10; i++) { await q(`update site_change set tried_at = null where id = $1`, [pa.id]); await q(`select site_change_save($1, null, null, 'GitHub 返回 500', null)`, [pa.id]); }
assert.equal((await one(`select state from site_change where id = $1`, [pa.id])).state, 'failed');
assert.equal((await one(`select count(*)::int c from my_todo_all where kind = 'site_paper' and user_id = $1`, [M])).c, 1); n++;

// ---------- NAS 目录 ----------
await as(M);
await assert.rejects(q(`select set_nas_path($1, '/volume1/demo')`, [unit]), /资源岗/); n++;
await as(D);
await assert.rejects(q(`select set_nas_path($1, '/volume1/../etc')`, [unit]), /不含/); n++;
await q(`select set_nas_path($1, '/volume1/research/demo-t-1/')`, [unit]);
assert.equal((await one(`select nas_path from api.nas_binding where project_id = $1`, [unit])).nas_path, '/volume1/research/demo-t-1'); n++;
assert.equal((await one(`select count(*)::int c from object_event where obj_kind = 'unit' and event = 'nas_bound'`)).c, 1); n++;
await assert.rejects(q(`select set_nas_path($1, '/volume1/research/demo-t-1')`, [topic]), /已登记/); n++;

// ---------- NAS 中断 ----------
await db.exec(`insert into rbac_grant (user_id, role_code) select '${M}', code from rbac_role where code = (select role_code from rbac_role_perm where perm_code = 'resource.manage' limit 1) on conflict do nothing`).catch(() => null);
await as(null);
const before = await outbox('连不上');
await q(`select nas_probe('nas', false, 502, null)`);
await q(`select nas_probe('nas', false, 502, null)`);
const o = await one(`select hits, ended_at from nas_outage where svc = 'nas'`);
assert.equal(o.hits, 2); assert.equal(o.ended_at, null); n++;
await q(`select nas_probe('nas', true)`);
assert.ok((await one(`select ended_at from nas_outage where svc = 'nas'`)).ended_at); n++;
assert.ok(await outbox('连不上') >= before); n++;

// ---------- 定时任务 ----------
await q(`select cron_beat('[{"step":"hr_process_due","ok":false,"error":"boom"},{"step":"coin_tick","ok":true}]'::jsonb, 100)`);
await q(`select cron_beat('[{"step":"hr_process_due","ok":false,"error":"boom"}]'::jsonb, 100)`);
assert.equal((await one(`select count(*)::int c from cron_error where step = 'hr_process_due'`)).c, 2); n++;
assert.equal(await outbox('定时任务「hr_process_due」出错'), 1, '6 小时内只告警一次'); n++;
const hs = await one(`select health_status() h`);
assert.equal(hs.h.cron_fresh, true); assert.deepEqual(hs.h.cron_failing, ['hr_process_due']); n++;
await q(`select cron_beat('[{"step":"hr_process_due","ok":true}]'::jsonb)`);
assert.deepEqual((await one(`select health_status() h`)).h.cron_failing, []); n++;

// ---------- MCP 读取与来源 ----------
await as(M);
const tk = await one(`select create_api_token('虚构令牌', $1, 'abcd', true, 30) id`, ['a'.repeat(64)]);
await q(`select set_config('app.channel', 'mcp', false), set_config('app.via', 'token:' || $1, false)`, [tk.id]);
for (let i = 0; i < 3; i++) await q(`select log_api_read($1, 'read:project', 5)`, [tk.id]);
assert.equal((await one(`select count(*)::int c from api_call where token_id = $1 and action = 'read:project'`, [tk.id])).c, 1); n++;
const rd = await one(`select calls, rows from api_read_day where token_id = $1`, [tk.id]);
assert.equal(rd.calls, 3); assert.equal(Number(rd.rows), 15); n++;
// 0612 起改了等于没改的不记审计：换成与现在相反的值，确保真有改动
await q(`select set_unit_recruiting($1, not (select recruiting from project where id = $1))`, [unit]);
assert.equal((await one(`select via from audit_log where entity = 'project' and entity_id = $1 order by id desc limit 1`, [unit])).via, 'token:' + tk.id); n++;
await q(`select set_config('app.channel', '', false), set_config('app.via', '', false)`);
await q(`select oidc_login_log('aldine', $1)`, [tk.id]);
await q(`select oidc_login_log('aldine', null)`);
assert.deepEqual((await q(`select origin from oidc_login where user_id = $1 order by id`, [M])).map((r) => r.origin), ['agent', 'browser']); n++;
await as(D);
await assert.rejects(q(`select oidc_login_log('aldine', $1)`, [tk.id]), /令牌与身份不符/); n++;

// ---------- 飞书登录 ----------
await as(null);
// 同名原有账号：不再按姓名对上，新建待确认账号并通知人事
const old = (await one(`insert into app_user (name, role, feishu_open_id, active) values ('虚构同名', 'member', 'ou_oldapp000000001', true) returning id`)).id;
await q(`insert into person (name, user_id, status) values ('虚构同名', $1, 'active')`, [old]);
const dup = await one(`select * from login_feishu('ou_newapp000000001', '虚构同名', null, 'on_demo_same')`);
assert.notEqual(dup.id, old); assert.equal(dup.active, false); n++;
assert.equal((await one(`select status from person where user_id = $1`, [dup.id])).status, 'pending'); n++;
// 通讯录换出原账号的 union_id：重复账号未启用、只连待确认档案 → 并回
assert.equal((await one(`select feishu_union_found('ou_oldapp000000001', 'on_demo_same') r`)).r, 'merged'); n++;
const back = await one(`select feishu_union_id, feishu_open_id, active from app_user where id = $1`, [old]);
assert.equal(back.feishu_union_id, 'on_demo_same'); assert.equal(back.feishu_open_id, 'ou_newapp000000001'); assert.equal(back.active, true); n++;
assert.equal((await one(`select active from app_user where id = $1`, [dup.id])).active, false); n++;
assert.equal((await one(`select count(*)::int c from person where status = 'ignored' and ignore_note ~ '并回'`)).c, 1); n++;
const again = await one(`select * from login_feishu('ou_newapp000000001', '虚构同名', null, 'on_demo_same')`);
assert.equal(again.id, old, '再登录直接是原账号'); n++;
// 档案上已有 union_id、所连账号还没有：登录直接对上
const old2 = (await one(`insert into app_user (name, role, feishu_open_id, active) values ('虚构乙', 'member', 'ou_oldapp000000002', true) returning id`)).id;
await q(`insert into person (name, user_id, status, feishu_union_id) values ('虚构乙', $1, 'active', 'on_demo_b')`, [old2]);
assert.equal((await one(`select * from login_feishu('ou_newapp000000002', '虚构乙', null, 'on_demo_b')`)).id, old2); n++;
// 重复账号已启用：不自动并，通知人事
const old3 = (await one(`insert into app_user (name, role, feishu_open_id, active) values ('虚构丙', 'member', 'ou_oldapp000000003', true) returning id`)).id;
await q(`insert into app_user (name, role, feishu_union_id, feishu_open_id, active) values ('虚构丙', 'member', 'on_demo_c', 'ou_newapp000000003', true)`);
assert.equal((await one(`select feishu_union_found('ou_oldapp000000003', 'on_demo_c') r`)).r, 'conflict'); n++;
assert.equal((await one(`select feishu_union_id from app_user where id = $1`, [old3])).feishu_union_id, null); n++;
// 只有旧 open_id、没有重复：直接补上
const old4 = (await one(`insert into app_user (name, role, feishu_open_id, active) values ('虚构丁', 'member', 'ou_oldapp000000004', true) returning id`)).id;
assert.equal((await one(`select feishu_union_found('ou_oldapp000000004', 'on_demo_d') r`)).r, 'bound'); n++;
assert.ok((await q(`select * from feishu_contact_todo(10)`)).some((r) => r.user_id === old4)); n++;

// ---------- 通讯录变化 ----------
assert.equal((await one(`select feishu_contact_note('sync', 'on_demo_d', null, '虚构丁', true) r`)).r, 'left'); n++;
assert.equal((await one(`select feishu_contact_note('sync', 'on_demo_d', null, '虚构丁', true) r`)).r, 'left');
assert.equal((await one(`select count(*)::int c from contact_change where user_id = $1`, [old4])).c, 1, '同一变化不重复记'); n++;
const cc = await one(`select id from contact_change where user_id = $1`, [old4]);
await as(M);
await assert.rejects(q(`select contact_change_done($1)`, [cc.id]), /无权/); n++;
await as(D);
await q(`select contact_change_done($1)`, [cc.id]);
assert.ok((await one(`select done_at from contact_change where id = $1`, [cc.id])).done_at); n++;

// ---------- 租户 ----------
await as(null);
assert.equal((await one(`select feishu_tenant_key() k`)).k, null); n++;
await q(`select feishu_tenant_save('tk_demo_1')`);
await q(`select feishu_tenant_save('tk_demo_2')`);
assert.equal((await one(`select feishu_tenant_key() k`)).k, 'tk_demo_1', '记下后不被覆盖'); n++;

console.log(`${n} passed, 0 failed`);
