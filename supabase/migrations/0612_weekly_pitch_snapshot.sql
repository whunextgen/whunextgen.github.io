-- 指南：不涉及（阶段稿页面勾选研讨会的入口、按钮和步骤不变；只是提前申请的那一场开过以后，不再拦本期阶段稿）
-- 议题 #300：例会每周一场、研讨会两周一期时，上一周用上一期阶段稿提前申请的那一场已经开过，
--   本期阶段稿在阶段稿页面再勾这个研讨会，仍报「「X」主题研讨会这一期已经用这份稿件上一期的阶段稿提前申请过」。
--   原因：pitch_snapshot 只按 x.target_period = 本期 认「这一期已有提前申请」，不看那条提前申请挂在哪一场（0291 的 pitch_session）。
--   改法：只有那条提前申请对应的场次还没开（status = 'scheduled'）时才拦；那一场已经开过（done / missed）、
--   已取消（cancelled），或已经没有可挂的场次时，本期阶段稿可以申请。
--   同一场次的重复仍由 apply_submit 和 snapshot_pitch 的唯一约束管着，阶段稿与场次的绑定、议程、征稿和自动取消的规则不变。

create or replace function pitch_snapshot(p_snapshot uuid, p_seminars text[]) returns integer
language plpgsql security definer set search_path = public as $$
declare s snapshot; p project; c text; n int := 0; sm seminar;
begin
  select * into s from snapshot where id = p_snapshot;
  if not found then raise exception '阶段稿不存在'; end if;
  select * into p from project where id = s.project_id;
  if not (p.owner_id = app_uid() or is_on_project(p.id)) then raise exception '只有研究单元的负责人和名单里的人可以提交' using errcode = '42501'; end if;
  if s.period_start <> token_period(app_today()) then raise exception '只能提交本期的阶段稿'; end if;
  if coalesce(array_length(p_seminars, 1), 0) = 0 then raise exception '请选择研讨会'; end if;
  foreach c in array p_seminars loop
    select * into sm from seminar where code = c;
    if not found then raise exception '研讨会不存在'; end if;
    -- 这个研究单元已用上一期的阶段稿提前申请了本期这个研讨会的：那一场还没开才不重复（0276、0612）；
    -- 那一场已经开过或取消了，这份本期的阶段稿可以申请
    if exists (select 1 from snapshot_pitch x join snapshot s2 on s2.id = x.snapshot_id join meeting_session m2 on m2.id = pitch_session(x.id)
               where x.seminar = c and s2.id <> s.id and s2.project_id = s.project_id
                 and x.target_period = s.period_start and m2.status = 'scheduled') then
      raise exception '「%」主题研讨会这一期已经用这份稿件上一期的阶段稿提前申请过', sm.name; end if;
    insert into snapshot_pitch (snapshot_id, seminar) values (s.id, c) on conflict do nothing;
    if found then
      n := n + 1;
      perform notify_seminar(c, format('阶段稿待接收：研究单元「%s」的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请，请决定不接收，或接收为口头报告、海报', p.name, s.seq, sm.name));
    end if;
  end loop;
  return n;
end $$;
