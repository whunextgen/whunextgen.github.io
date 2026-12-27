// 0757、0758 财务几页的慢视图整批算：同一份虚构数据，各种账号和未登录、几个日期，改前改后逐字比对；
// 再把全部迁移跑完，拿整批算的结果与单条判断的函数逐行比，以后只改了一边的在这里拦下。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite(), dir = new URL('../supabase/migrations/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort(), run = (f) => db.exec(readFileSync(new URL(f, dir), 'utf8'));
let n = 0;
for (const f of files) if (f < '0757') await run(f);
const q = async (s, a) => (await db.query(s, a)).rows;
await db.exec(`set timezone = 'Asia/Shanghai'; set session_replication_role = replica;
  create function pg_temp.u(k int, g int) returns uuid language sql as $$ select ('00000000-0000-4000-' || (8000 + k) || '-' || lpad(g::text, 12, '0'))::uuid $$;
  -- 账号 1 至 45：1 负责人，2 财务岗，3 停用的财务岗，4、5 leader，其余成员；7、20、29 停用。22 以后没有登记授权的留给岗位
  insert into app_user(id, name, role, active) select pg_temp.u(0, g), '虚构' || g, case g when 1 then 'director' when 2 then 'finance' when 3 then 'finance' when 4 then 'leader' when 5 then 'leader' else 'member' end, g not in (3, 7, 20, 29) from generate_series(1, 45) g;
  -- 人 1 至 40：8 号账号没有档案；31 以后没有账号
  insert into person(id, name, status, rank, user_id, joined_on) select pg_temp.u(1, g), '虚构' || g, case when g in (12, 33) then 'left' when g in (13, 34) then 'offroll' when g = 35 then 'pending' when g = 14 then 'onboarding' else 'active' end,
    'assistant', case when g <= 30 and g <> 8 then pg_temp.u(0, g) end, date '2026-09-01' from generate_series(1, 40) g;
  insert into person_mode(person_id, mode, load, start_on, end_on, voided_at, void_note) select pg_temp.u(1, g), m, l, s, e, v, case when v is not null then '记错' end from generate_series(1, 30) g,
    (values (0, 'online', null, date '2026-01-01', date '2026-12-31', null::timestamptz), (0, 'offline', null, date '2027-01-01', null, null), (1, 'both', null, null, null, null), (2, null, 'full', date '2026-01-01', null, null), (3, 'offline', null, date '2026-01-01', null, now()), (3, 'online', null, date '2026-06-01', null, null)) x(k, m, l, s, e, v) where g % 5 = k;
  insert into person_school(person_id, org, role, start_on) select pg_temp.u(1, g), case when g % 2 = 0 then '武汉大学' else '外地大学' end, 'phd', date '2025-09-01' from generate_series(1, 30) g;
  -- 课题：1、2、3、9 正常，4 没有成员也没有单元，5 公共，6 停用，7 待批，8 没有负责人，10 没有成员但有单元
  insert into project(id, name, code, layer, kind, active, proposed, owner_id) select pg_temp.u(2, g), '课题' || g, 'T-' || g, 'big', case g when 5 then 'public' else 'project' end, g <> 6, g = 7, case g when 8 then null else pg_temp.u(0, case g when 1 then 4 when 2 then 5 when 3 then 12 when 9 then 7 else 6 end) end from generate_series(1, 10) g;
  -- 单元：依次挂在各课题下；有停用、待批、公共的；负责人有没档案的（8）、停用的（7）、已离开的（12）、没有的
  insert into project(id, name, code, layer, kind, active, proposed, owner_id, parent_id, recruiting) select pg_temp.u(2, 20 + g), '单元' || g, 'U-' || g, 'paper', case g when 15 then 'public' else 'project' end, g % 8 <> 0, g % 11 = 0, case when g = 17 then null else pg_temp.u(0, 6 + g % 12) end, pg_temp.u(2, (array[1,1,2,3,5,6,7,8,9,10])[1 + g % 10]), false from generate_series(1, 30) g;
  insert into project_member(project_id, person_id, user_id, joined_on, left_on) select pg_temp.u(2, t), pg_temp.u(1, p), case when p <= 30 and p <> 8 and p % 7 <> 0 then pg_temp.u(0, p) end, case when p % 5 = 0 then date '2027-02-01' else date '2026-10-01' end, case when (t + p) % 6 = 0 then date '2027-01-15' end
    from generate_series(1, 50) t, generate_series(1, 40) p where (t <= 10 or t > 20) and t not in (4, 10) and (t * 7 + p * 3) % 13 = 0;
  -- 授权：每种岗位一个人；再加限课题的、限卡的、过期的、没到期的、撤销的、停用账号的
  insert into rbac_grant(user_id, role_id, from_date) select pg_temp.u(0, 30 + (row_number() over (order by code))::int), id, date '2026-10-01' from rbac_role where code not in ('director', 'member');
  insert into rbac_grant(user_id, role_id, project_id, card_id, from_date, to_date, revoked_at) select pg_temp.u(0, x.u), r.id, case when x.p is not null then pg_temp.u(2, x.p) end, case when x.c then pg_temp.u(6, 1) end, x.f, x.t, x.r
    from (values (15, 'project_deputy', 1, false, date '2026-10-01', null::date, null::timestamptz), (16, 'project_deputy', 21, false, date '2026-10-01', date '2026-12-31', null), (17, 'project_deputy', 2, false, date '2027-02-01', null, null), (18, 'project_deputy', 3, false, date '2026-10-01', null, now()),
      (20, 'project_deputy', 1, false, date '2026-10-01', null, null), (19, 'card_viewer', null, true, date '2026-10-01', null, null), (21, 'finance', 2, false, date '2026-10-01', null, null), (22, 'project_deputy', 6, false, date '2026-10-01', null, null), (23, 'budget_officer', null, false, date '2026-10-01', date '2027-01-31', null), (24, 'project_deputy', 5, false, date '2026-10-01', null, null),
      (25, 'project_deputy', null, false, date '2026-10-01', null, null), (26, 'project_owner', null, false, date '2026-10-01', null, null)) x(u, code, p, c, f, t, r) join rbac_role r on r.code = x.code;
  -- 经费
  update budget_category set asset = true where code = 'EQUIP';
  insert into fund_project(id, name, template_id, end_rule) select pg_temp.u(5, g), '项目' || g, pg_temp.u(9, 1), 'return' from generate_series(1, 2) g;
  insert into fund_card(id, card_no, name, template_id, start_date, cutoff_date, end_rule, project_id, year, status, school_balance, school_synced_at) select pg_temp.u(6, g), 'C' || g, '卡' || g, pg_temp.u(9, 1), date '2026-01-01', date '2026-12-31' + 20 * g, (array['recall','carry','return'])[1 + g % 3], pg_temp.u(5, 1 + g % 2), 2026, case when g in (3, 6) then 'settled' else 'active' end, 1000 * g, '2026-12-20' from generate_series(1, 6) g;
  delete from budget_year;
  insert into budget_year(year, due_date, stage, fixed_at, plan_at, applied_on, issued_at) values (2026, '2026-10-31', 'issued', '2026-11-01', '2026-09-01', '2026-11-05', '2026-11-20'), (2027, '2026-12-31', 'fixed', '2026-12-10', '2026-12-01', null, null), (2028, '2027-12-31', 'declare', null, '2027-01-01', null, null), (2025, '2025-10-31', 'closed', '2025-11-01', null, null, null);
  insert into project_budget(id, year, project_id, status, submitted_at, issued_at) select pg_temp.u(3, y * 100 + p), 2025 + y, pg_temp.u(2, p), case when p = 7 then 'draft' else 'submitted' end, '2026-12-05', case when y = 2 and p % 2 = 0 then null else timestamptz '2026-12-12' end from generate_series(0, 2) y, generate_series(1, 10) p;
  insert into project_budget_line(id, budget_id, category_id, purpose, q1, q2, q3, q4, fixed, rejected_at, school_hold) select pg_temp.u(4, (right(b.id::text, 4))::int * 10 + k), b.id, (select id from budget_category order by code offset (k + 5 + right(b.id::text, 2)::int) % 8 limit 1), '用途' || k, 100, 0, 200, 50, case k when 9 then null when 8 then 0 else 1000 * k + 0.5 end,
    case when k = 7 then now() end, case when k = 6 then pg_temp.u(7, 1) end from project_budget b, generate_series(1, 9) k;
  insert into school_apply_reject(id, year, fund_project_id, kind, amount, note) values (pg_temp.u(7, 1), 2027, pg_temp.u(5, 1), 'reduced', 500, '口径不对');
  -- 放卡：1 没放，2 放满一张，3 分两张，4 只在已结清的卡上，5 没挂卡，6 放了一半
  insert into budget_allocation(line_id, subject_id, amount, fund_project_id, card_id) select l.id, pg_temp.u(9, 2), l.fixed * x.r, pg_temp.u(5, 1), case when x.c is not null then pg_temp.u(6, x.c) end
    from project_budget_line l join (values (2, 1.0, 1), (3, 0.5, 1), (3, 0.5, 2), (4, 1.0, 3), (5, 1.0, null), (6, 0.5, 4), (7, 0.5, 5)) x(k, r, c) on l.purpose = '用途' || x.k;
  insert into budget_line_item(line_id, name, qty, sort, received_at) select l.id, '器件' || g, g, 3 - g, case when g = 1 then now() end from project_budget_line l, generate_series(1, 2) g where l.purpose in ('用途2', '用途5');
  -- 支出跨几个季度、各种状态
  insert into expense_request(id, code, subject_id, expense_type_id, title, amount, eta_date, status, step, budget_line_id, card_id, fund_project_id, requested_by, project_id, created_at) select pg_temp.u(10, g), 'R-' || g, pg_temp.u(9, 2), pg_temp.u(9, 3), '虚构支出' || g, 37.5 * g, date '2027-03-01', (array['pending','committed','at_school','posted','returned','released','rejected'])[1 + g % 7], case when g % 7 = 0 then (array['confirm','director','check'])[1 + g % 3] end,
    l.id, case when l.purpose = '用途5' then null else pg_temp.u(6, 1 + g % 4) end, pg_temp.u(5, 1), pg_temp.u(0, 5 + g % 20), b.project_id, timestamptz '2026-11-20' + g * interval '1 day'
    from (select l.*, row_number() over (order by l.id) as rn from project_budget_line l where l.purpose in ('用途2', '用途3', '用途4', '用途5')) l join project_budget b on b.id = l.budget_id join generate_series(1, 90) g on 1 + g % 88 = l.rn;
  insert into voucher(request_id, posted_on, amount) select id, date '2026-11-10' + (right(id::text, 3))::int * 4, amount - 1 from expense_request where status = 'posted';
  insert into budget_coin_exchange(q_start, line_id, topic_id, unit_id, amount, coins, rate, by_user, at) select date '2026-11-01', l.id, b.project_id, pg_temp.u(2, 21), 60 * g, 6, 10, pg_temp.u(0, 2), timestamptz '2026-11-15' + g * interval '80 days' from project_budget_line l join project_budget b on b.id = l.budget_id join budget_category c on c.id = l.category_id, generate_series(1, 3) g where c.coin;
  insert into labor_entry(month, person_id, line_id, amount, source, fund_project_id, subject_id, card_id, status, proposed_at) select date '2026-12-01', pg_temp.u(1, g), l.id, 80, 'topic', pg_temp.u(5, 1), pg_temp.u(9, 2), pg_temp.u(6, 1), (array['pending','confirmed','returned'])[1 + g % 3], '2026-12-02' from generate_series(1, 9) g, project_budget_line l join budget_category c on c.id = l.category_id where c.code = 'LABOR' and l.purpose = '用途2';
  insert into salary_month(month, status) values ('2026-12-01', 'confirmed');
  insert into petty_cash(requested_by, project_id, budget_line_id, amount, purpose, status, created_at) select pg_temp.u(0, 5 + g), pg_temp.u(2, 1), pg_temp.u(4, 1012), 10 * g, '借款' || g, (array['pending','approved','settled'])[1 + g % 3], '2026-11-01' from generate_series(1, 6) g;
  insert into resource_request(kind, project_id, budget_line_id, requested_by, amount, purpose, status, created_at) select 'api', pg_temp.u(2, 1), pg_temp.u(4, 1012), pg_temp.u(0, 6 + g), g, '额度', (array['pending','reviewed','approved'])[1 + g % 3], '2026-12-01' from generate_series(1, 6) g;
  insert into cap_request(year, project_id, amount, reason, created_at) values (2027, pg_temp.u(2, 1), 900, '加', '2026-12-01');
  insert into budget_shift(year, project_id, from_line, to_line, amount, note, status, created_at) values (2027, pg_temp.u(2, 1), pg_temp.u(4, 2012), pg_temp.u(4, 2013), 90, '调', 'pending', '2026-12-01');
  insert into budget_line_adjust(line_id, category_id, purpose, note, status, submitted_at, decided_at) select l.id, l.category_id, '改', '改', case when b.year = 2027 then 'approved' else 'pending' end, '2026-12-01', '2026-12-03' from project_budget_line l join project_budget b on b.id = l.budget_id where l.purpose = '用途3' and b.year > 2025;
  insert into hr_approval(object_kind, object_id, stage, approver_id, requested_by, snapshot, created_at) values ('onboarding', pg_temp.u(1, 14), 'x', pg_temp.u(0, 1), pg_temp.u(0, 2), '{}', '2026-12-01');
  insert into hr_mail_job(id, state, last_finished_at) values ('sync', 'failed', '2026-12-20') on conflict (id) do update set state = 'failed';
  insert into hr_mail(message_key, sender, subject, body, owner_id, analysis_state, extraction_error) select 'm' || g, 'a@example.test', '主题', '正文', pg_temp.u(0, 2), 'pending', '出错' from generate_series(1, 3) g;
  -- 财务会议：开过的、错过的、取消的、要开的
  insert into attend_event(id, kind, held_on, recorded_by, started_at, ended_at) select pg_temp.u(11, g), 'finance', d, pg_temp.u(0, 1), d + time '10:00', d + time '11:00' from (select g, date '2026-11-25' + 14 * g as d from generate_series(0, 8) g) z where g % 3 <> 1;
  insert into meeting_session(id, kind, held_on, starts_at, minutes, status, event_id) select pg_temp.u(12, g), 'finance', d, case when g <> 7 then d + time '10:00' end, 60, case when g % 3 = 1 then (array['missed','cancelled','scheduled'])[1 + g / 3] when d > date '2027-03-10' then 'scheduled' else 'done' end, case when g % 3 <> 1 then pg_temp.u(11, g) end from (select g, date '2026-11-25' + 14 * g as d from generate_series(0, 8) g) z;
  insert into finmeet_topic(session_id, title, by_id) select pg_temp.u(12, g), '议题' || g, pg_temp.u(0, 2) from generate_series(0, 8, 2) g;
  insert into task(title, created_by, assignee, session_id, status, due_date, created_at) select '事项' || g, pg_temp.u(0, 1), pg_temp.u(0, 2 + g), pg_temp.u(12, g % 6), case when g % 4 = 0 then 'done' else 'open' end, date '2026-12-20' + g, '2026-12-01' from generate_series(1, 12) g;
  -- 助理事项：积压前后、暂停中、办结按期和逾期、只有反馈日期的、不计的
  update path_param set value = '"2026-11-01T00:00:00+08:00"' where key = 'assist_review_from';
  insert into gh_issue(number, title, url, created_at) select 9000 + g, '问题' || g, 'https://github.com/x/y/issues/' || g, case when g % 5 = 0 then null else timestamptz '2026-12-01' + g * interval '20 hours' end from generate_series(1, 40) g;
  insert into feedback(user_id, body, status, issue_number, created_at) select pg_temp.u(0, 6 + g % 9), '反馈', 'open', 9000 + g, timestamptz '2026-12-14' + g * interval '3 hours' from generate_series(1, 40) g where g % 10 = 0 or g % 4 = 0;
  insert into github_account(user_id, login, confirmed_at, active) select pg_temp.u(0, 5 + g), 'Fake-' || g, case when g <> 6 then now() end, g <> 5 from generate_series(1, 6) g;
  insert into assist_item(issue, login, started_at, paused_sec, paused_since, finished_at, finish_kind, ended) select 9000 + g, 'fake-' || (1 + g % 6), timestamptz '2026-12-01' + g * interval '2 days', case when g % 3 = 0 then 86400.5 else 0 end, case when g % 7 = 0 then timestamptz '2026-12-02' + g * interval '2 days' end,
    case when g % 2 = 0 then timestamptz '2026-12-01' + g * interval '2 days' + (g % 9) * interval '1 day' end, case when g % 2 = 0 then 'merged' end, case when g % 13 = 0 then 'dropped' end from generate_series(1, 40) g;
  set session_replication_role = origin; analyze;`).catch((e) => { console.error(e.message, e.where ?? '', e.detail ?? ''); process.exit(1); });

const id = (g) => `00000000-0000-4000-8000-${String(g).padStart(12, '0')}`;
const users = [null, ...(await q('select id from app_user order by id')).map((x) => x.id), '00000000-0000-4000-8000-000000009999'];
const DAYS = ['2026-12-20', '2027-01-20', '2027-03-10', '2027-11-02'];
const VIEWS = ['project', 'users', 'line_pick', 'finmeet', 'my_todo', 'assist_item', 'assist_board', 'me', 'thesis_overview', 'arrange_unit', 'topic_issue'];
const as = async (u, d) => q(`select set_config('app.uid', $1, false), set_config('app.today', $2, false), set_config('app.now', $2 || ' 09:30+08', false), set_config('app.role_cache', '', false), set_config('app.perm_cache', '', false)`, [u ?? '', d]);
// 以接口角色读，函数的执行权限也一并验到。原来没有写排序的 line_pick 只比内容，其余连次序一起比
const read = async (sql, k) => { try { return (await q(sql)).map((r) => JSON.stringify(r)); } catch (e) { e.message = `${k}：${e.message}`; throw e; } };
const count = {};
// 课题、账号、选预算行四个日期都读；算得慢的几张第一个日期全部账号读，第二个日期每三个账号读一个
const SLOW = ['finmeet', 'my_todo', 'assist_item', 'assist_board', 'me', 'thesis_overview', 'arrange_unit', 'topic_issue'];
const shot = async () => {
  const out = {};
  for (const d of DAYS) {
    for (const u of users) {
      await as(u, d); await db.exec('set role app_api');
      for (const v of VIEWS) if (!SLOW.includes(v) || d === DAYS[0] || (d === DAYS[1] && users.indexOf(u) % 3 === 2)) { const k = `${v} ${u} ${d}`, r = await read(`select * from api.${v}`, k); if (v === 'line_pick') r.sort(); count[v] = Math.max(count[v] ?? 0, r.length); out[k] = r.join('\n'); }
      await db.exec('reset role');
    }
    await as(id(2), d);
    out[`fn ${d}`] = JSON.stringify(await q(`select (select jsonb_agg(device_state(a.id) order by a.id) from app_user a) d, (select jsonb_agg(line_block_now(l.id) order by l.id) from project_budget_line l) b, (select jsonb_agg(h) from budget_issue_holders() h) h,
      hr_default_handler() r1, hr_default_handler('recruit.manage') r2, hr_mail_owner() r3, (select jsonb_agg(x order by x.issue) from assist_rows() x) ar, (select jsonb_agg(x order by x.user_id, x.period_start) from assist_periods() x) ap,
      (select jsonb_agg(finmeet_agenda_parts(m.id) order by m.id) from meeting_session m) fm`));
  }
  return out;
};
const same = (a, b, t) => { for (const k of Object.keys(a)) { assert.equal(b[k], a[k], `${t}：${k}`); n++; } };
const meta = () => q(`select c.relname, a.attname, a.attnum, format_type(a.atttypid, a.atttypmod) t, c.reloptions, c.relacl::text acl from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 where c.relnamespace = 'api'::regnamespace order by 1, 3`);
const fmeta = () => q(`select p.oid::regprocedure::text f, p.prosecdef, p.provolatile::text v, p.proconfig, p.proacl::text acl from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname not in ('project_member_counts', 'my_project_flags', 'my_usable_projects', 'line_block_text') order by 1`);
const data = () => q(`select (select md5(string_agg(p::text, '' order by p.id)) from project p) a, (select md5(string_agg(l::text, '' order by l.id)) from project_budget_line l) b, (select md5(string_agg(x::text, '' order by x.key)) from path_param x) c`);
await db.exec('begin');   // 放在一个事务里：有的待办用 now() 记时间，两次读要是同一刻
const m0 = await meta(), f0 = await fmeta(), d0 = await data(), a = await shot();
await run('0757_finance_views_batch.sql'); await run('0758_finmeet_assist_batch.sql');
await run('0757_finance_views_batch.sql'); await run('0758_finmeet_assist_batch.sql');   // 重跑不出错
assert.deepEqual(await meta(), m0, '列名、列序、类型、授权不变'); assert.deepEqual(await fmeta(), f0, '函数的执行身份和授权不变'); assert.deepEqual(await data(), d0, '不动数据'); n += 3;
same(a, await shot(), '改前改后不一致');
await db.exec('commit');
// 样本要真覆盖到
for (const v of VIEWS) { assert.ok(count[v] > 0, `${v} 没有样本`); n++; }
const picks = a[`line_pick ${id(2)} 2026-12-20`];
for (const t of ['暂停：', '卡已结清', '调增未补放', '还没放到经费卡', '分放在 2 张']) { assert.ok(picks.includes(t), '选预算行缺样本：' + t); n++; }
assert.equal(a[`project null 2026-12-20`] + a[`users null 2026-12-20`] + a[`line_pick null 2026-12-20`] + a[`finmeet null 2026-12-20`] + a[`project ${id(7)} 2026-12-20`], '', '未登录和停用的账号什么也读不到'); n++;
assert.ok(users.slice(1).map((u) => a[`project ${u} 2026-12-20`]).filter((x, i, all) => all.indexOf(x) === i).length > 8, '各种账号看到的权限要有差别'); n++;

// 全部迁移跑完后，整批的结果与单条判断的函数逐行一致
for (const f of files) if (f > '0758_finmeet_assist_batch.sql') await run(f);
for (const d of [DAYS[0], DAYS[2]]) for (const u of users) {
  await as(u, d);
  const [p] = await q(`select count(*)::int c from api.project x where (x.mine, x.seen, x.member, x.members, x.direct_members, x.can_edit_basics, x.can_manage_unit, x.can_recall) is distinct from
    (can_edit_project(x.id), can_see_project(x.id), is_on_project(x.id), project_member_count(x.id), project_member_count(x.id, false), x.layer = 'paper' and can_edit_unit_basics(x.id), x.layer = 'paper' and can_manage_unit(x.id), x.kind <> 'public' and x.active and (has_perm('budget.project', x.id) or has_perm('budget.setup')))`);
  assert.equal(p.c, 0, `api.project 与单条判断不一致 ${u} ${d}`);
  const [l] = await q(`select (select coalesce(jsonb_agg(jsonb_build_array(id, block, hold_note) order by id), '[]') from api.line_pick) a,
    (select coalesce(jsonb_agg(jsonb_build_array(l.id, line_block_now(l.id), line_hold_note(l.id)) order by l.id), '[]') from v_line l join project p on p.id = l.project_id where app_role() is not null and p.active and line_live_base(l.id) and coalesce(l.fixed, 0) > 0 and can_use_project(p.id)) b`);
  assert.deepEqual(l.a, l.b, `api.line_pick 与单条判断不一致 ${u} ${d}`);
  assert.equal((await q('select count(*)::int c from api.users x where x.device_state is distinct from device_state(x.id)'))[0].c, 0); 
  assert.equal((await q(`select count(*)::int c from assist_rows() x join assist_item i on i.id = x.id where x.due_at is distinct from assist_due(i, app_now())`))[0].c, 0); n += 4;
}
console.log(`finance-views-batch: ${n} 项通过`);
await db.close(); process.exit(0);
