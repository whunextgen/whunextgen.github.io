import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const db = new PGlite();
try {
  for (const f of readdirSync('supabase/migrations').sort()) {
    await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
  }

  await db.exec("insert into rbac_role_perm(role_id, perm) select id, 'hr.manage' from rbac_role where code = 'finance'");
  const q = async (s, p = []) => (await db.query(s, p)).rows;

  const directorId = (await q("insert into app_user(name, role) values('虚构中心负责人', 'director') returning id"))[0].id;
  const hrId = (await q("insert into app_user(name, role) values('虚构人事', 'finance') returning id"))[0].id;
  const mentorId = (await q("insert into app_user(name, role) values('虚构导师', 'member') returning id"))[0].id;
  const memberA = (await q("insert into app_user(name, role) values('虚构成员甲', 'member') returning id"))[0].id;
  const memberB = (await q("insert into app_user(name, role) values('虚构成员乙', 'member') returning id"))[0].id;

  const personA = (await q("insert into person(name, user_id, kind, status, rank, joined_on) values('虚构成员甲', $1, 'ra', 'active', 'intern', current_date - 10) returning id", [memberA]))[0].id;
  const personB = (await q("insert into person(name, user_id, kind, status, rank, joined_on) values('虚构成员乙', $1, 'phd', 'active', 'researcher', current_date - 30) returning id", [memberB]))[0].id;
  await q("insert into person(name, user_id, kind, status, rank) values('虚构导师', $1, 'teacher', 'active', 'researcher')", [mentorId]);

  const bigId = (await q(
    "insert into project(code, name, kind, layer, active, proposed, owner_id) values('T-HR-BIG', '虚构课题', 'project', 'big', true, false, $1) returning id",
    [mentorId]
  ))[0].id;
  const topicId = (await q(
    "insert into project(code, name, kind, layer, parent_id, active, proposed, owner_id) values('T-HR-SUM', '虚构研究单元', 'project', 'paper', $2, true, false, $1) returning id",
    [mentorId, bigId]
  ))[0].id;
  await q("insert into project_member(project_id, user_id, joined_on) values($1, $2, current_date - 5)", [topicId, memberA]);

  // Seed unified timeline & pending item for memberA
  const appId = (await q(
    "insert into hr_application(candidate_name, kind, direction, owner_id, second_manager_id, approver_id, judge1_id, judge2_id, state, person_id) values('虚构成员甲', 'ra', 'AI系统', $1, $1, $2, $2, $3, 'onboarding', $4) returning id",
    [hrId, mentorId, memberB, personA]
  ))[0].id;
  await q("insert into hr_event(object_kind, object_id, actor_id, action, note) values('application', $1, $2, 'created', '虚构招录建档')", [appId, hrId]);
  await q(
    "insert into hr_onboarding(application_id, person_id, owner_id, stage, created_at) values($1, $2, $3, 'contract', now() - interval '3 days')",
    [appId, personA, hrId]
  );
  await q(
    "insert into trial(project_id, user_id, mentor_id, start_on, end_on, task_title, task_detail, task_due, status) values($1, $2, $3, current_date - 4, current_date + 10, '虚构试做小任务', '完成试做说明', current_date + 7, 'running')",
    [topicId, memberA, mentorId]
  );
  await q(
    "insert into rank_change(person_id, from_rank, to_rank, basis, decided_by) values($1, 'intern', 'assistant', '虚构考核通过', $2)",
    [personA, directorId]
  );

  // Unauthenticated sees 0 rows
  await q("select set_config('app.uid', '', false)");
  assert.equal((await q('select * from api.hr_summary')).length, 0);

  // Ordinary member sees only own row
  await q("select set_config('app.uid', $1, false)", [memberA]);
  const selfRows = await q('select * from api.hr_summary');
  assert.equal(selfRows.length, 1);
  assert.equal(selfRows[0].person_id, personA);
  assert.equal(selfRows[0].unit_names, '虚构研究单元');
  assert.equal(selfRows[0].mentor_name, '虚构导师');
  assert.ok(Number(selfRows[0].pending_count) >= 2);
  assert.ok(Number(selfRows[0].stalled_days) >= 2);
  const categories = new Set(selfRows[0].timeline.map((e) => e.category));
  assert(categories.has('recruit') && categories.has('onboarding') && categories.has('dual') && categories.has('rank_change'));

  // 负责人：负责的课题和研究单元算从属，带教 PI 不算本人（0280）
  await q("select set_config('app.uid', $1, false)", [mentorId]);
  const ownRows = await q('select * from api.hr_summary');
  assert.equal(ownRows.length, 1);
  assert.equal(ownRows[0].unit_names, '虚构研究单元（负责）、虚构课题（负责）');
  assert.equal(ownRows[0].mentor_name, '—');

  // HR manager sees all
  await q("select set_config('app.uid', $1, false)", [hrId]);
  const hrRows = await q('select * from api.hr_summary');
  assert.ok(hrRows.some((r) => r.person_id === personA));
  assert.ok(hrRows.some((r) => r.person_id === personB));

  // Center director sees all
  await q("select set_config('app.uid', $1, false)", [directorId]);
  const dirRows = await q('select * from api.hr_summary');
  assert.equal(dirRows.length, hrRows.length);

  console.log('PASS api.hr_summary visibility, affiliation, pending items, and unified timeline');
} finally {
  await db.close();
}
