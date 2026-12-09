-- 联席会议自动议程与开会联动（2026-12-09，黄济民「联席会议现在应该自动进议程都没进，然后也没有和正则联动起来」）
-- 线上查明（只读）：
--   各申请流程生成议题的接线都在（研究单元、课题档次、预算调整、考核、主线审核、人员推荐、试做申诉、结题、预算期预算、停滞过问），
--   至今没有一份自动议题，原因不在接线：课题档次 2027 年度的 12 份申请都在 0117 上线前提交、由助理按会外结果录入；
--   研究单元申请全部填了会议和纪要日期（0117 以前这两项必填，修改重新提交时表单带出原来的日期），按「会外已表决」走助理核对，不生成议题；
--   其他几类至今没有人提交，停滞过问最早在 12-21 那一期才可能出现。
--   12-03 的会：72 小时通知按时发到联席会议群，到点自动开会，已附议的第 3 号挂到这场会上；因出席不足半数没有表决，散会后第 3 号仍挂在这场已散的会上，
--   随后另排的一场开会时挂不上（只挂没有挂过会的），小结记为议程 0 项；12-07 临时开的联席会议没有排期，也没有挂议程。
-- 这次改：
--   一、研究单元申请自填的会议日期须是在正则开过的联席会议（中心日历排期、到点自动开会的都有记录）；
--       正则开会以前（council_live_from）就提交的申请，修改重新提交时可以保留原来填的那以前的日期，不能改成别的。不填日期的照旧自动列入议程
--   二、研究单元的议题按规则在线表决（课题负责人同意后开始），不列入会上议程，也不挂到会上
--   三、开会时挂议程：已附议、待会上表决的议题，没挂过会的、或挂在已散的会上没表决的，一并挂到这场会；临时开的联席会议（没有排期）同样挂上
--   四、助理录入会外评定结果（定档、不予通过）的，撤下这份申请自动生成、尚未表决的议题；正在表决的不能录入

insert into path_param (key, value) values ('council_live_from', to_jsonb('2026-12-03'::date)) on conflict (key) do nothing;

create or replace function council_live_from() returns date language sql stable security definer set search_path = public as
$$ select coalesce((select (value #>> '{}')::date from path_param where key = 'council_live_from'), date '2026-12-03') $$;

-- 这一天在正则开过联席会议
create or replace function council_held_on(p_day date) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from attend_event e where e.kind = 'council' and e.held_on = p_day and e.started_at is not null) $$;

-- ---------- 一、研究单元申请自填的会议日期 ----------
do $$
declare d text := pg_get_functiondef('public.propose_unit(uuid, uuid, text, date, date, text, text)'::regprocedure); n text;
begin
  n := replace(d, E'  if p_id is null then\n    perform pg_advisory_xact_lock', $x$  if p_meeting_on is not null and not council_held_on(p_meeting_on)
     and not (p_meeting_on < council_live_from() and exists (select 1 from project x where x.id = p_id and x.created_at < council_live_from() and x.meeting_on = p_meeting_on)) then
    raise exception '% 没有在正则开过联席会议。已在会上表决通过的，填那次会议的日期；还没上会的，会议和纪要日期都不填，提交后由正则列入联席会议议程', p_meeting_on;
  end if;
  if p_id is null then
    perform pg_advisory_xact_lock$x$);
  if n = d then raise exception '研究单元申请函数没有改上'; end if;
  execute n;
end $$;

-- ---------- 二、研究单元的议题在线表决，不列入会上议程 ----------
do $$
declare d text := pg_get_functiondef('public.unit_motion_sync(uuid)'::regprocedure); n text;
begin
  n := replace(d, E'  perform unit_vote_open(p_unit);',
    E'  update motion set online = true where ref_kind = ''unit'' and ref_id = p_unit and status = ''seconded'' and not online;\n  perform unit_vote_open(p_unit);');
  if n = d then raise exception '研究单元议题函数没有改上'; end if;
  execute n;
end $$;
update motion set online = true where ref_kind = 'unit' and status = 'seconded' and not online;

-- ---------- 三、开会时挂议程 ----------
create or replace function council_attach(p_event uuid) returns int language plpgsql security definer set search_path = public as $$
declare k int;
begin
  update motion x set meeting_id = p_event
  where x.status = 'seconded' and not x.online
    and (x.meeting_id is null or exists (select 1 from attend_event e where e.id = x.meeting_id and e.id <> p_event and e.ended_at is not null));
  get diagnostics k = row_count;
  return k;
end $$;
revoke execute on function council_attach(uuid) from public;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.session_link_event(uuid, uuid)'::regprocedure);
  n := replace(d, E'update motion set meeting_id = p_event where status = ''seconded'' and not online and meeting_id is null;', E'perform council_attach(p_event);');
  if n = d then raise exception '排期开会函数没有改上'; end if;
  execute n;
  d := pg_get_functiondef('public.open_meeting(text, text, text)'::regprocedure);
  n := replace(d, E'if ss.id is not null then perform session_link_event(ss.id, v_id); end if;',
    E'if ss.id is not null then perform session_link_event(ss.id, v_id); elsif p_kind = ''council'' then perform council_attach(v_id); end if;');
  if n = d then raise exception '开会函数没有改上'; end if;
  execute n;
end $$;

-- ---------- 四、录入会外评定结果时撤下自动议题 ----------
create or replace function tier_motion_settle(p_year int, p_project uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from motion where ref_kind = 'tier' and ref_id = p_project and ref_year = p_year and status = 'voting') then
    raise exception '这份申请正在联席会议表决，表决结束前不能录入会外结果'; end if;
  update motion set status = 'withdrawn', decided_at = now(), note = '已按联席会议会外结果录入评定，议题撤下'
  where ref_kind = 'tier' and ref_id = p_project and ref_year = p_year and status in ('proposed','seconded');
end $$;
revoke execute on function tier_motion_settle(int, uuid) from public;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.decide_tier(integer, uuid, uuid, text, date)'::regprocedure);
  n := replace(d, E'  update tier_pick set rejected = false, decided_tier_id = p_tier, decided_by = app_uid()',
    E'  perform tier_motion_settle(p_year, p_project);\n  update tier_pick set rejected = false, decided_tier_id = p_tier, decided_by = app_uid()');
  if n = d then raise exception '录入评定结果的函数没有改上'; end if;
  execute n;
  d := pg_get_functiondef('public.reject_tier(integer, uuid, text, date)'::regprocedure);
  n := replace(d, E'  update tier_pick set rejected = true, decided_tier_id = null, decided_by = app_uid()',
    E'  perform tier_motion_settle(p_year, p_project);\n  update tier_pick set rejected = true, decided_tier_id = null, decided_by = app_uid()');
  if n = d then raise exception '录入不予通过的函数没有改上'; end if;
  execute n;
end $$;
