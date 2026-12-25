// 0750 慢查询提速：同一份虚构数据，改前改后各视图、各函数逐字比对。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite(), dir = new URL('../supabase/migrations/', import.meta.url);
let n = 0;
for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql') && f < '0750').sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
const q = async (s, a) => (await db.query(s, a)).rows;
export const SEED = `set session_replication_role = replica;
  select setseed(0.42);
  create function pg_temp.u(k int, g int) returns uuid language sql as $$ select ('00000000-0000-4000-' || (8000 + k) || '-' || lpad(g::text, 12, '0'))::uuid $$;
  create function pg_temp.per(g int) returns date language sql as $$ select token_period(date '2027-03-10') - 14 * g $$;
  update path_param set value = to_jsonb(pg_temp.per(12)::text) where key = 'daily_from';
  insert into app_user(id, name, role, active) select pg_temp.u(0, g), '虚构' || g, case g when 1 then 'director' when 2 then 'finance' else 'member' end, g <> 7 from generate_series(1, 24) g;
  insert into person(id, name, status, rank, user_id, joined_on, updated_at) select pg_temp.u(1, g), '虚构' || g, case when g % 11 = 5 then 'offroll' when g % 13 = 6 then 'left' when g = 29 then 'ignored' else 'active' end,
    (array['intern','assistant','researcher','rising_star','pi'])[1 + g % 5], case when g <= 22 then pg_temp.u(0, g) end, date '2026-09-01', now() from generate_series(1, 30) g;
  insert into project(id, name, code, layer, owner_id) select pg_temp.u(2, g), '课题' || g, 'T-' || g, 'big', pg_temp.u(0, 2 + g) from generate_series(1, 3) g;
  insert into project(id, name, code, layer, kind, active, proposed, owner_id, parent_id, recruiting, created_at, checked_at) select pg_temp.u(2, 10 + g), '单元' || g, 'U-' || g, 'paper', case g when 9 then 'public' else 'project' end, g <> 8, g = 7, pg_temp.u(0, 3 + g), pg_temp.u(2, 1 + g % 3), false, '2026-09-01', '2026-09-01' from generate_series(1, 14) g;
  insert into project_member(project_id, person_id, user_id, joined_on, left_on) select pg_temp.u(2, u), pg_temp.u(1, p), case when p <= 22 then pg_temp.u(0, p) end, date '2026-10-01', case when (u + p) % 7 = 0 then date '2026-12-01' end from generate_series(1, 24) u, generate_series(1, 30) p where (u * 7 + p * 3) % 9 = 0 and (u <= 3 or u > 10);
  insert into person_school(person_id, org, dept, role, mentor, start_on, end_on, voided_at, void_note) select pg_temp.u(1, g), '虚构大学', '系', 'phd', '甲', date '2025-09-01', case when g % 4 = 0 then date '2026-09-01' end, case when g % 6 = 0 then now() end, case when g % 6 = 0 then '记错' end from generate_series(1, 30) g;
  insert into person_mode(person_id, mode, city, start_on) select pg_temp.u(1, g), 'online', '某市', date '2026-01-01' from generate_series(1, 30, 3) g;
  insert into person_term(person_id, roster, start_on) select pg_temp.u(1, g), 'on', date '2026-01-01' from generate_series(1, 30, 4) g;
  insert into person_rank(person_id, rank, start_on) select pg_temp.u(1, g), 'assistant', date '2026-10-01' from generate_series(1, 30, 2) g;
  insert into rbac_grant(user_id, role_id, project_id, from_date, to_date, granted_at, revoked_at) select pg_temp.u(0, 4 + (row_number() over (order by r.code))::int % 18), r.id, case when r.code in ('project_deputy') then pg_temp.u(2, 11) end, date '2026-10-01', case when r.code < 'c' then date '2026-12-31' end, '2026-10-01', case when r.code = 'secretary' then timestamptz '2027-01-01' end from rbac_role r where r.code not in ('director','member');
  insert into object_event(obj_kind, obj_id, event, from_state, to_state, at) select 'unit', pg_temp.u(2, 10 + g), 'owner_changed', pg_temp.u(0, 5)::text, pg_temp.u(0, 3 + g)::text, '2026-11-20' from generate_series(1, 14, 5) g;
  insert into seminar_organizer(seminar, user_id, person_id) select s.code, pg_temp.u(0, 4 + (row_number() over (order by s.code))::int), pg_temp.u(1, 4 + (row_number() over (order by s.code))::int) from seminar s;
  insert into biweekly_report(project_id, period_start, question, done, changed_judgment, next_plan, submitted_by) select pg_temp.u(2, 10 + u), pg_temp.per(p), '问', '做', '改', '下', pg_temp.u(0, 3 + u) from generate_series(1, 14) u, generate_series(0, 12) p where (u * 5 + p) % 4 > 0;
  insert into aldine_commit_seen(unit_id, hash, aldine, committed_at, author, user_id) select pg_temp.u(2, 10 + u), u || '-' || p, 'abcd', pg_temp.per(p) + interval '3 days', '甲', pg_temp.u(0, 3 + u) from generate_series(1, 14) u, generate_series(0, 12) p where (u + p) % 3 > 0;
  insert into snapshot(id, project_id, period_start, seq, link, submitted_by, submitted_at) select pg_temp.u(3, u * 100 + p), pg_temp.u(2, 10 + u), pg_temp.per(p), 13 - p, 'https://example.com/' || u || p, pg_temp.u(0, 3 + u), pg_temp.per(p) + interval '5 days' from generate_series(1, 14) u, generate_series(0, 12) p where (u + p) % 5 > 0;
  insert into snapshot_author(snapshot_id, user_id) select s.id, pg_temp.u(0, a) from snapshot s, generate_series(1, 22) a where (hashtext(s.id::text) % 7 + 7) % 7 = a % 7 or a = 3 + (right(s.id::text, 4)::int / 100);
  insert into attend_event(id, kind, seminar, held_on, recorded_by, started_at) select pg_temp.u(4, k * 100 + p), (array['lecture','seminar','council'])[k], case when k = 2 then (select code from seminar order by code offset p % 3 limit 1) end, pg_temp.per(p) + 2 + k, pg_temp.u(0, 1), pg_temp.per(p) + 2 + k + interval '9 hours' from generate_series(1, 3) k, generate_series(0, 12) p;
  insert into attend(event_id, user_id, status) select e.id, pg_temp.u(0, a), case when (a + extract(day from e.held_on)::int) % 6 = 0 then 'absent' else 'present' end from attend_event e, generate_series(1, 22) a;
  insert into meeting_session(id, kind, seminar, held_on, starts_at, cfp_until, status, event_id, speaker_id) select e.id, e.kind, e.seminar, e.held_on, e.started_at, e.started_at - interval '2 days', case when e.held_on > date '2027-03-10' then 'scheduled' else 'done' end, e.id, case when e.kind = 'lecture' then pg_temp.u(0, 3 + extract(day from e.held_on)::int % 9) end from attend_event e;
  insert into meeting_session(id, kind, seminar, held_on, starts_at, cfp_until, status) select pg_temp.u(5, k * 100 + p), (array['lecture','seminar','council'])[k], case when k = 2 then (select code from seminar order by code offset p % 3 limit 1) end, date '2027-03-10' + 7 * p, date '2027-03-10' + 7 * p + interval '9 hours', date '2027-03-10' + 7 * p, 'scheduled' from generate_series(1, 3) k, generate_series(1, 4) p;
  insert into snapshot_pitch(snapshot_id, seminar, status, format, minutes, decided_at, closed_at, session_id, meeting_id) select s.id, m.seminar, (array['closed','accepted','pending','declined'])[1 + (right(s.id::text, 4)::int / 100) % 4], case when right(s.id::text, 1)::int % 2 = 0 then 'oral' else 'poster' end, 20, m.starts_at - interval '1 day', m.starts_at, m.id, m.event_id
    from snapshot s join meeting_session m on m.kind = 'seminar' and m.event_id is not null and m.held_on - s.period_start between 0 and 13 where (right(s.id::text, 4)::int / 100) % 5 > 0;
  insert into snapshot_pitch(snapshot_id, seminar, status, format, minutes, decided_at) select s.id, (select code from seminar order by code offset 1 limit 1), 'accepted', 'oral', 30, now() from snapshot s where s.seq = 13 and not exists (select 1 from snapshot_pitch x where x.snapshot_id = s.id);
  insert into nominal_entry(project_id, user_id, query_id, period_start, axis, coins, created_at) select pg_temp.u(2, 11), pg_temp.u(0, a), pg_temp.u(6, a * 100 + p), pg_temp.per(p), (array['li','ju','ti','yong'])[1 + (a + p) % 4], 1, pg_temp.per(p) + interval '1 day' from generate_series(3, 22) a, generate_series(0, 12) p where a % 4 > 0;
  insert into query(id, project_id, pitch_id, period_start, body, axis, status, recorded_by, recorded_at) select pg_temp.u(6, a * 100), pg_temp.u(2, 11), (select min(id::text)::uuid from snapshot_pitch), pg_temp.per(1), '为什么？', 'li', 'open', pg_temp.u(0, 4), now() from generate_series(3, 22) a;
  insert into query_member(query_id, user_id, from_period) select pg_temp.u(6, a * 100), pg_temp.u(0, a), pg_temp.per(1) from generate_series(3, 22) a;
  insert into assessment(person_id, kind, period_start, status, mentor_id, decided_at) select pg_temp.u(0, a), 'ra', pg_temp.per(a % 6), 'passed', pg_temp.u(0, 3 + a % 3), now() from generate_series(6, 20) a;
  insert into motion(id, mtype, category, title, body, proposer_id, threshold, ballot, status, online, round, yes, no, abstain, total, decided_at, seconded_at, vote_until, meeting_id, ref_kind) select pg_temp.u(7, g), case when g % 9 = 0 then 'inquiry' else 'main' end, 'other', '议题' || g, '正文', pg_temp.u(0, 3), (array['majority','two_thirds','abs_majority'])[1 + g % 3], (array['open','secret'])[1 + g % 2],
    (array['proposed','seconded','voting','passed','failed','vetoed','effective','withdrawn'])[1 + g % 8], g % 5 > 1, 1, g % 7, g % 3, 1, 12, '2027-03-01', '2027-02-20', '2027-03-20', case when g % 4 = 0 then pg_temp.u(4, 302) end, case when g % 10 = 1 then 'unit' end from generate_series(1, 48) g;
  insert into motion_vote(motion_id, round, user_id, choice) select pg_temp.u(7, g), 1, pg_temp.u(0, a), 'yes' from generate_series(1, 48) g, generate_series(3, 12) a where (g + a) % 3 = 0;
  insert into motion_progress(motion_id, state, progress, by_id, at) select pg_temp.u(7, g), (array['in_progress','done'])[1 + g % 2], '推进', pg_temp.u(0, 4), ('2027-03-0' || (1 + g % 8))::timestamptz from generate_series(1, 48, 2) g;
  insert into github_account(user_id, login, confirmed_at, active) select pg_temp.u(0, a), 'fake-' || a, now(), true from generate_series(3, 12) a;
  insert into gh_issue(number, title, url, state, created_at) select g, '问题' || g, 'https://github.com/x/y/issues/' || g, 'open', case when g % 2 = 0 then timestamptz '2026-12-01' else timestamptz '2027-03-01' end from generate_series(9001, 9030) g;
  insert into assist_item(issue, login, started_at, paused_sec) select g, 'fake-' || (3 + g % 10), timestamptz '2027-03-02' + (g % 9) * interval '1 day', 3600 from generate_series(9001, 9030) g;
  insert into feedback(user_id, body, status, issue_number) select pg_temp.u(0, 3 + g % 15), '反馈', (array['new','open','closing','closed'])[1 + g % 4], 9000 + g from generate_series(1, 25) g;
  set session_replication_role = origin;`;
await db.exec(SEED).catch((e) => { console.error(e.message, e.where ?? '', e.detail ?? ''); process.exit(1); });
await db.exec(`set timezone = 'Asia/Shanghai'; select set_config('app.today', '2027-03-10', false), set_config('app.now', '2027-03-10 10:00+08', false);`);
const VIEWS = ['meeting_session', 'person_title', 'person_span', 'my_todo', 'project', 'today_mine', 'research_unit', 'unit_share', 'project_member', 'badge_mine', 'council_motion', 'council_meeting', 'biweekly_status', 'unit_progress',
  'snapshot', 'snapshot_pitch', 'query', 'milestone', 'assist_item', 'assist_board', 'people_pick', 'person_pick', 'task', 'feedback', 'unit_coin', 'finmeet', 'daily_mine', 'arrange_unit'];
const users = [null, 1, 2, 3, 4, 5, 6, 7, 9, 12, 14, 18, 22, 24].map((g) => g && `00000000-0000-4000-8000-${String(g).padStart(12, '0')}`);
const FUNCS = ['council_electorate()', `council_parts(null, '[]')`, `council_parts('2027-02-20', '[]')`,
  `(select jsonb_agg(jsonb_build_array(u.id, user_rank(u.id), council_voter(u.id), finmeet_member(u.id), (select jsonb_agg(b) from badge_person(u.id) b), (select jsonb_agg(d) from daily_streak(u.id) d),
     (select jsonb_agg(e order by e.code, e.on_date) from badge_events(u.id) e)) order by u.id) from app_user u)`,
  `(select jsonb_agg(jsonb_build_array(p.id, can_edit_project(p.id), can_manage_project(p.id), can_see_project(p.id), is_on_project(p.id), can_edit_unit_basics(p.id), can_manage_unit(p.id), project_member_count(p.id), project_member_count(p.id, false),
     biweekly_from(p.id), unit_stall_since(p.id), unit_stall(p.id), (select jsonb_agg(jsonb_build_array(unit_period_ok(p.id, d::date), special_biweekly_ok(p.id, d::date), (select to_jsonb(x) from unit_period_parts(p.id, d::date) x)) order by d) from generate_series(date '2026-10-12', date '2027-03-15', interval '14 days') d)) order by p.id) from project p)`,
  `(select jsonb_agg(jsonb_build_array(u.id, c, user_perm(u.id, c), user_perm(u.id, c, p.id)) order by u.id, c, p.id) from app_user u, unnest(array['budget.project','read.people','budget.compile']) c, project p)`,
  `(select jsonb_agg(jsonb_build_array(x.id, pitch_session(x.id)) order by x.id) from snapshot_pitch x)`, `(select jsonb_agg(jsonb_build_array(s.code, is_organizer(s.code), pitch_next_session(s.code, date '2027-03-08')) order by s.code) from seminar s)`,
  `(select jsonb_agg(jsonb_build_array(i.issue, assist_hours_for(i.issue), assist_due(i, app_now())) order by i.issue) from assist_item i)`, `(select jsonb_agg(jsonb_build_array(f.seq, feedback_owner_of(f.id)) order by f.seq) from feedback f)`,
  `jsonb_build_array(assist_from(), assist_backlog_before(), assist_param('assist_hours', 1), c_param('stall_periods', '2'), c_param('没有', '2'), pp_int('没有', 3), pp_text('没有', '无'), i_param_num('没有', 1.5), hr_param('没有'), hr_param('没有', '{}'), progress_dual_from(), stall_from(), old_attend_rules('2026-01-01'), seminar_held_in('2027-03-08'))`];
const count = {};
const shot = async () => {
  const out = {};
  for (const u of users) {
    await q(`select set_config('app.uid', $1, false), set_config('app.role_cache', '', false), set_config('app.perm_cache', '', false)`, [u ?? '']);
    await db.exec('set role app_api');
    for (const v of VIEWS) {
      const rows = (await q(`select to_jsonb(x)::text t from api.${v} x`)).map((r) => r.t);
      if (v !== 'my_todo') rows.sort();   // 待办的先后也要一样，其余视图本来不保证先后
      out[`${v} ${u}`] = rows.join('\n'); count[v] = Math.max(count[v] ?? 0, rows.length);
    }
    await db.exec('reset role');
    for (const f of FUNCS) out[`${f.slice(0, 200)} ${u}`] = JSON.stringify(await q(`select ${f} as x`));
  }
  return out;
};
const a = await shot(), sql = readFileSync(new URL('0750_slow_queries.sql', dir), 'utf8');
await db.exec(sql); await db.exec(sql);   // 重跑不出错
const b = await shot();
for (const k of Object.keys(a)) { assert.equal(b[k], a[k], k); n++; }
for (const v of ['meeting_session', 'person_title', 'person_span', 'my_todo', 'project', 'today_mine', 'research_unit', 'project_member', 'council_motion', 'snapshot_pitch', 'assist_item']) { assert.ok(count[v] > 0, `样本里要有 ${v}`); n++; }
const titles = (await q(`select set_config('app.uid', $1, false)`, [users[1]]), await q(`select code, tier from api.person_title`));
assert.ok(new Set(titles.map((x) => x.code)).size > 1, '样本里要有几种称号'); n++;
assert.equal((await q(`select count(*)::int c from pg_proc p join pg_language l on l.oid = p.prolang where p.pronamespace = 'public'::regnamespace and l.lanname = 'plpgsql' and p.prosecdef and p.proname in ('user_perm','user_rank','is_on_project')`))[0].c, 3); n++;
// 页面不取的重列：页面接口少给这一列、其余列和值不变；MCP 照旧全列
const { readViewPage } = await import('../worker/src/index.ts');
const run = async (uid, text, params) => { await q(`select set_config('app.uid', $1, false), set_config('app.role_cache', '', false), set_config('app.perm_cache', '', false)`, [uid ?? '']); return q(text, params); };
const full = (await readViewPage(run, users[1], 'meeting_session', [['kind', 'council']])).rows, light = (await readViewPage(run, users[1], 'meeting_session', [['kind', 'council']], 2000, true)).rows;
assert.ok(full.length > 0 && full.every((r) => r.agenda_parts) && light.every((r) => !('agenda_parts' in r))); n++;
assert.deepEqual(light, full.map(({ agenda_parts, ...r }) => r)); n++;
assert.deepEqual((await readViewPage(run, users[1], 'project', [], 2000, true)).rows, (await readViewPage(run, users[1], 'project', [])).rows); n++;
console.log(`slow-queries: ${n} 项通过`, process.env.SHOW ? count : '');
await db.close(); process.exit(0);
