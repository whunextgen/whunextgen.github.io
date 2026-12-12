-- 0384 联动修复 · 会议线（d）之五：议题页显示决议执行人、期限、执行任务和进度；中心助理、中心负责人可指定或改派执行人
create or replace view api.council_motion as
 SELECT id,
    seq,
    mtype,
    category,
    title,
    body,
    link,
    parent_id,
    ( SELECT p.seq
           FROM motion p
          WHERE p.id = m.parent_id) AS parent_seq,
    ( SELECT p.title
           FROM motion p
          WHERE p.id = m.parent_id) AS parent_title,
    proposer_id,
    ( SELECT app_user.name
           FROM app_user
          WHERE app_user.id = m.proposer_id) AS proposer_name,
    ( SELECT app_user.name
           FROM app_user
          WHERE app_user.id = m.seconder_id) AS seconder_name,
    ( SELECT COALESCE(jsonb_agg(u.name ORDER BY u.name), '[]'::jsonb) AS "coalesce"
           FROM app_user u
          WHERE u.id = ANY (m.subjects)) AS subject_names,
    threshold,
    ballot,
    urgent,
    ref_kind,
    ref_id,
    status,
    round,
    meeting_id,
    online,
    vote_open_at,
    vote_until,
        CASE
            WHEN status <> 'voting'::text THEN yes
            ELSE NULL::integer
        END AS yes,
        CASE
            WHEN status <> 'voting'::text THEN no
            ELSE NULL::integer
        END AS no,
        CASE
            WHEN status <> 'voting'::text THEN abstain
            ELSE NULL::integer
        END AS abstain,
    eligible,
    note,
    decided_at,
    veto_until,
    veto_reason,
    effective_at,
    body_prev,
    created_at,
    seconded_at,
    ( SELECT count(*)::integer AS count
           FROM motion_vote v
          WHERE v.motion_id = m.id AND v.round = m.round) AS cast_count,
    ( SELECT v.choice
           FROM motion_vote v
          WHERE v.motion_id = m.id AND v.round = m.round AND v.user_id = app_uid()) AS my_vote,
    motion_can_vote(id, app_uid()) AS can_vote,
    council_voter(app_uid()) AND status = 'proposed'::text AND proposer_id <> app_uid() AS can_second,
    proposer_id = app_uid() AND (status = ANY (ARRAY['proposed'::text, 'seconded'::text])) AND NOT auto AS can_withdraw,
    council_chair() AS can_chair,
    app_role() = 'director'::text AND status = 'passed'::text AND mtype = 'main'::text AND veto_until > now() AS can_veto,
    (EXISTS ( SELECT 1
           FROM motion_recusal r
          WHERE r.motion_id = m.id AND r.user_id = app_uid())) AS recused,
    ( SELECT COALESCE(jsonb_agg(u.name ORDER BY u.name), '[]'::jsonb) AS "coalesce"
           FROM motion_recusal r
             JOIN app_user u ON u.id = r.user_id
          WHERE r.motion_id = m.id) AS recused_names,
    ( SELECT count(*)::integer AS count
           FROM motion_meeting_request r
          WHERE r.motion_id = m.id AND r.round = m.round) AS meeting_requests,
    (EXISTS ( SELECT 1
           FROM motion_meeting_request r
          WHERE r.motion_id = m.id AND r.round = m.round AND r.user_id = app_uid())) AS my_request,
    ( SELECT count(*)::integer AS count
           FROM motion c
          WHERE c.parent_id = m.id AND c.mtype = 'amend'::text AND (c.status = ANY (ARRAY['proposed'::text, 'seconded'::text, 'voting'::text]))) AS open_amendments,
    auto,
    ref_year,
    ref_code,
    ref_kind = 'fixed_change'::text AND status = 'effective'::text AND app_role() = 'director'::text AND (EXISTS ( SELECT 1
           FROM fixed_change c
          WHERE c.id = m.ref_id AND c.status = 'approved'::text)) AS can_execute,
    decided_note,
    director_decision,
    ref_kind = 'removal'::text AND status = 'effective'::text AND director_decision IS NULL AND app_role() = 'director'::text AS can_decide,
    total,
    ref_kind = 'assist_removal'::text AND status = 'effective'::text AND director_decision IS NULL AND app_role() = 'director'::text AS can_decide_assist,
    m.executor_id,
    ( SELECT app_user.name FROM app_user WHERE app_user.id = m.executor_id) AS executor_name,
    m.exec_due,
    m.exec_task,
    ( SELECT t.status FROM task t WHERE t.id = m.exec_task) AS exec_status,
    ( SELECT t.progress FROM task t WHERE t.id = m.exec_task) AS exec_progress,
    m.status = 'effective'::text AND m.mtype = 'main'::text AND m.ref_kind IS NULL AND council_chair() AS can_assign_executor
   FROM motion m
  WHERE app_role() IS NOT NULL;
