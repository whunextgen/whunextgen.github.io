-- 0750 慢查询提速：只改算法和写法，不改结果、不改权限
--   一、常用的小判断函数由 sql 改为 plpgsql：sql 函数每调一次都重新规划，plpgsql 在连接里记住计划。函数体一字不改
--   二、联席会议有表决权人数整批数一次，不再每条议题、每个人各查一遍
--   三、称号：一个人的事件和连续期数各取一次，不再每枚徽章各取一遍
--   四、个人经过：先按人筛再算，不再把全部人的算完再筛
-- 可重跑
-- 指南：不涉及（只改查询快慢，做法和规矩都不变）

-- 一
do $do$
declare r record; body text;
begin
  for r in
    select p.oid, p.proname, p.proretset, p.prosrc, p.provolatile, pg_get_function_arguments(p.oid) as args, pg_get_function_result(p.oid) as res
    from pg_proc p join pg_language l on l.oid = p.prolang
    where p.pronamespace = 'public'::regnamespace and l.lanname = 'sql' and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=public'] and p.proname in (
      'user_perm','user_rank','is_on_project','can_edit_project','can_manage_project','can_see_project','can_edit_unit_basics','can_manage_unit','project_member_count',
      'council_voter','is_organizer','finmeet_member','pitch_session','pitch_next_session',
      'biweekly_from','seminar_held_in','progress_dual_from','stall_from','unit_stall_since','unit_period_ok','unit_period_parts','special_biweekly_ok','old_attend_rules','daily_check','badge_tier_of',
      'c_param','pp_int','pp_text','i_param_num','hr_param','assist_param','assist_from','assist_backlog_before','assist_hours_for','assist_due','feedback_owner_of')
  loop
    body := rtrim(r.prosrc, E'; \n');
    -- 列名与参数同名时按列算，与 sql 函数的规矩一致
    execute format(E'create or replace function public.%I(%s) returns %s language plpgsql stable security definer set search_path = public as %L',
      r.proname, r.args, r.res, E'\n#variable_conflict use_column\nbegin\n' || case when r.proretset then 'return query ' || body || ';' else 'return (' || body || E'\n);' end || E'\nend ');
  end loop;
end $do$;


-- 二
create or replace function council_electorate() returns integer language sql stable security definer set search_path = public as $$
  -- 与 council_voter 逐人判断同义：在用账号，本人档案（在岗或非编，取最近改过的一份）的级别够得上
  select count(*)::int from app_user u
  cross join lateral (select p.rank from person p where p.user_id = u.id and p.status in ('active','offroll') order by p.updated_at desc nulls last limit 1) r
  where u.active and r.rank in ('researcher','rising_star','pi')
$$;
CREATE OR REPLACE FUNCTION public.council_online(p_prev timestamp with time zone)
 RETURNS TABLE(motion_id uuid, seq integer, title text, phase text, status text, yes integer, no integer, abstain integer, total integer, line text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with el as materialized (select council_electorate() as n)
  select x.id, x.seq, x.title,
    case x.status when 'voting' then 'voting' when 'seconded' then 'waiting' else 'decided' end, x.status,
    -- 表决中不公开各选项票数（与 api.council_motion 一致），只给已投人数；表决结束后照 council_motion 公开票数（不记名的也公开票数，不公开每人的选择）
    case when x.status <> 'voting' then x.yes end, case when x.status <> 'voting' then x.no end, case when x.status <> 'voting' then x.abstain end,
    case when x.threshold = 'abs_majority' then x.total else (select n from el) end,
    case
      when x.status = 'voting' then format('第 %s 号「%s」表决中：已投 %s 人；%s', x.seq, x.title, t.c,
        case when x.threshold = 'abs_majority' then format('可以投票的 %s 人，赞成超过 %s 人即通过', x.total, x.total / 2)
             else format('%s截止（北京时间），%s，投票人数须超过有表决权成员 %s 人的半数',
               coalesce(to_char(x.vote_until at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') || ' ', ''),
               case x.threshold when 'two_thirds' then '三分之二同意通过' else '过半数同意通过' end, (select n from el)) end)
      when x.status = 'seconded' then format('第 %s 号「%s」等待开始表决：%s', x.seq, x.title,
        case when x.ref_kind = 'unit' and exists (select 1 from project p where p.id = x.ref_id and p.parent_ok_at is null) then '等课题负责人同意' else '尚未开始' end)
      else format('第 %s 号「%s」%s（同意 %s、反对 %s、弃权 %s）%s', x.seq, x.title,
        case x.status when 'effective' then '已生效' when 'failed' then '未通过' when 'vetoed' then '被否决'
          else format('已通过，否决期内，%s 前未否决即生效（北京时间）', to_char(x.veto_until at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')) end,
        coalesce(x.yes, 0), coalesce(x.no, 0), coalesce(x.abstain, 0), coalesce('。' || text_flat(x.note, 100), ''))
    end
  from motion x
  cross join lateral (select count(*)::int c from motion_vote v where v.motion_id = x.id and v.round = x.round) t
  where x.online and x.mtype = 'main'
    and (x.status in ('voting','seconded') or (x.status in ('passed','failed','vetoed','effective') and x.decided_at > coalesce(p_prev, '-infinity')))
$function$;

-- 三（主讲研讨会的判断与 seminar_reporter 同义，改为按人一次取）
CREATE OR REPLACE FUNCTION public.badge_events(p_user uuid)
 RETURNS TABLE(code text, on_date date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return query
  select 'draft', (s.submitted_at at time zone 'Asia/Shanghai')::date from snapshot_author a join snapshot s on s.id = a.snapshot_id where a.user_id = p_user
  union all
  select 'answer', (e.created_at at time zone 'Asia/Shanghai')::date from nominal_entry e where e.user_id = p_user
  union all
  -- 四问：一学期里四问各有一条，第四问那天算凑齐
  select 'four', max(f) from (select semester_start(e.period_start) sem, e.axis, min((e.created_at at time zone 'Asia/Shanghai')::date) f
                              from nominal_entry e where e.user_id = p_user group by 1, 2) z group by sem having count(distinct axis) = 4
  union all
  select 'guide', coalesce((a.decided_at at time zone 'Asia/Shanghai')::date, a.period_start) from assessment a where a.mentor_id = p_user and a.status = 'passed'
  union all
  select case m.kind when 'lecture' then 'lecture' when 'seminar' then 'seminar' else 'council' end, m.held_on
  from attend t join meeting_session m on m.event_id = t.event_id
  where t.user_id = p_user and t.status = 'present' and m.kind in ('lecture', 'seminar', 'council') and m.status in ('open', 'done')
  union all
  select 'speak', m.held_on from meeting_session m where m.kind = 'lecture' and m.status in ('open', 'done') and m.speaker_id = p_user
  union all
  select 'speak', m.held_on from meeting_session m where m.kind = 'seminar' and m.status in ('open', 'done') and m.id in (
    select x.session_id from snapshot_pitch x join snapshot s on s.id = x.snapshot_id left join snapshot_author a on a.snapshot_id = s.id and s.person_id is null
    where x.status = 'closed' and coalesce(s.person_id, a.user_id) = p_user);
end $function$;
CREATE OR REPLACE FUNCTION public.badge_person(p_user uuid)
 RETURNS TABLE(code text, seq integer, name text, rule text, n integer, tier integer, next_need integer, earned_on date, t1 integer, t2 integer, t3 integer, t4 integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; k int; codes text[]; days date[]; from_d date[]; runs int[];
begin
  select array_agg(e.code order by e.on_date), array_agg(e.on_date order by e.on_date) into codes, days from badge_events(p_user) e;
  select array_agg(s.period_start), array_agg(s.streak) into from_d, runs from daily_streak(p_user) s;
  for r in select * from badge_tier b where b.layer = 'person' order by b.seq loop
    code := r.code; seq := r.seq; name := r.name; rule := r.rule; t1 := r.t1; t2 := r.t2; t3 := r.t3; t4 := r.t4; earned_on := null;
    if r.code = 'steady' then
      n := coalesce((select max(x) from unnest(runs) x), 0);
    else
      n := (select count(*) from unnest(codes) c where c = r.code);
    end if;
    select b.tier, b.next_need, b.cur_need into tier, next_need, k from badge_tier_of(r.code, n) b;
    if tier > 0 then
      if r.code = 'steady' then
        earned_on := (select min(s.d) + 13 from unnest(from_d, runs) s(d, x) where s.x >= k);
      else
        earned_on := (select e.d from unnest(codes, days) e(c, d) where e.c = r.code order by e.d offset k - 1 limit 1);
      end if;
    end if;
    return next;
  end loop;
end $function$;

-- 四（person_spans() 留着，别处还在用；页面和接口读的视图改为按人算）
CREATE OR REPLACE FUNCTION public.person_spans_of(p_person uuid)
 RETURNS TABLE(id uuid, person_id uuid, part text, label text, detail text, start_on date, end_on date, voided boolean, void_note text, replaces uuid, fields jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return query
  select z.* from (
    select s.id, s.person_id, 'school' as part, concat_ws(' · ', s.org, s.dept, school_role_label(s.role)) as label, case when s.mentor is not null then '导师：' || s.mentor end as detail, s.start_on, s.end_on, s.voided_at is not null as voided, s.void_note, s.replaces,
      jsonb_build_object('org', s.org, 'dept', s.dept, 'role', s.role, 'mentor', s.mentor, 'start_on', s.start_on, 'end_on', s.end_on) as fields from person_school s where s.person_id = p_person
    union all select m.id, m.person_id, 'mode', concat_ws(' · ', case m.mode when 'offline' then '线下' when 'online' then '线上' when 'both' then '线上和线下' end, case m.load when 'full' then '全职' when 'part' then '兼职' end, m.city), null, m.start_on, m.end_on, m.voided_at is not null, m.void_note, m.replaces,
      jsonb_build_object('mode', m.mode, 'city', m.city, 'load', m.load, 'start_on', m.start_on, 'end_on', m.end_on) from person_mode m where m.person_id = p_person
    union all select t.id, t.person_id, 'term', concat_ws(' · ', case t.roster when 'on' then '编内' when 'off' then '非编' end, case when t.visiting then '访问' end), case when t.contract_no is not null then '合同 ' || t.contract_no end, t.start_on, t.end_on, t.voided_at is not null, t.void_note, t.replaces,
      jsonb_build_object('roster', t.roster, 'visiting', t.visiting, 'contract_no', t.contract_no, 'start_on', t.start_on, 'end_on', t.end_on) from person_term t where t.person_id = p_person
    union all select r.id, r.person_id, 'rank', rank_label(r.rank), null, r.start_on, r.end_on, r.voided_at is not null, r.void_note, r.replaces, '{}' from person_rank r where r.person_id = p_person
    union all select j.id, j.person_id, 'unit', u.name, case when u.owner_id = o.user_id and not exists (select 1 from object_event v where v.obj_kind = 'unit' and v.event = 'owner_changed' and v.obj_id = u.id) then '负责人' else '成员' end, j.joined_on, j.left_on, false, null, null, '{}' from project_member j join project u on u.id = j.project_id join person o on o.id = j.person_id where j.person_id = p_person and u.layer = 'paper' and u.kind <> 'public'
    union all select w.id, w.person_id, 'unit', w.name, '负责人', w.start_on, w.end_on, false, null, null, '{}' from person_unit_owned() w
      where w.person_id = p_person and (w.start_on is not null or w.end_on is not null or not exists (select 1 from project_member j where j.project_id = w.id and j.person_id = w.person_id and j.left_on is null))
    union all select g.id, o.id, 'post', l.name, g.note, coalesce(g.from_date, (g.granted_at at time zone 'Asia/Shanghai')::date), least(g.to_date, (g.revoked_at at time zone 'Asia/Shanghai')::date), false, null, null, '{}' from rbac_grant g join rbac_role l on l.id = g.role_id join person o on o.user_id = g.user_id
      where o.id = p_person and l.code not in ('member','leader','project_owner','project_deputy','cluster','director') and g.project_id is null and g.card_id is null
  ) z join person p on p.id = z.person_id cross join (select people_scope() as sc, app_uid() as me) x
  where p.id = p_person and p.status <> 'ignored' and (x.sc = 'all' or p.user_id = x.me) and coalesce(z.end_on >= z.start_on, true);
end $function$;
revoke execute on function person_spans_of(uuid) from public;
grant execute on function person_spans_of(uuid) to app_api;
create or replace view api.person_span as
  select z.id, p.id as person_id, z.part, z.label, z.detail, z.start_on, z.end_on, z.voided, z.void_note, z.replaces, z.fields
  from person p cross join lateral person_spans_of(p.id) z;
