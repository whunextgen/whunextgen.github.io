-- 定时任务瘦身（2026-12-14 中心负责人：能合并就合并）：库是 Supabase 最小档，定时任务每 5 分钟五十多步、每步一次往返、每步写心跳，拖垮过三次。
--   一、到期队列 due_job：功能在知道时间点时登记一行（表决截止、否决期满、面试开始、会议征稿截止、主线任务逾期等），
--       每轮按索引取到期的行，按种类调现有的处理函数一次；外部同步（反馈转议题、网站 PR、Aldine、日历、录音等）也由写入时的触发器登记，
--       有活才让 worker 去办。业务规则仍在各自的处理函数里，这里只决定什么时候调。
--   二、cron_run()：一次往返办完库里这一轮该办的：到期队列、异步事件、开会前后的会议步骤（库里一条索引查询判断有没有会）、
--       每小时一次的兜底（各处理函数照常整体扫一遍，漏登记的也不会丢）、每天固定北京时间的日任务；顺带记 NAS 探测结果。
--       返回 worker 这一轮要办的外部步骤和要不要发通知、要不要办 worker: 事件。
--   三、心跳：每轮只写一次 cron_tick；步骤只在出错或由错转好时写 cron_step。出错提醒仍走 cron_beat（原样调用，0610 合入后照用其合并提醒）。
-- 指南：已同步（使用指南「设置 · 飞书」、中心负责人手册 6.3：定时任务的节奏；对成员的提醒时间不变）

-- ---------- 一、到期队列 ----------
create table if not exists due_job (
  id         bigint generated always as identity primary key,
  kind       text not null,                 -- 处理函数名（库里的 *_tick）或 worker 步骤名（如 feedbackSync）
  ref        text not null default '',      -- 空串：这一种整体叫醒一次；否则是对象和时间点，如 <motion id>:vote
  due_at     timestamptz not null,
  done_at    timestamptz,
  created_at timestamptz not null default now(),
  unique (kind, ref)
);
create index if not exists due_job_due on due_job (due_at) where done_at is null;
select seal('due_job');

-- 定时任务的时段记录：hourly 记本小时是否已办；日任务记哪天办过
create table if not exists cron_slot (
  name     text primary key,
  bj_hour  int,                -- 日任务：北京时间几点以后办
  last_at  timestamptz,
  last_day date
);
select seal('cron_slot');

-- 某个对象的某个时间点：时间点变了才重新排；时间点没变、已经办过的不再办
create or replace function due_set(p_kind text, p_ref text, p_at timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_at is null then
    update due_job set done_at = now() where kind = p_kind and ref = p_ref and done_at is null;
    return;
  end if;
  insert into due_job (kind, ref, due_at) values (p_kind, coalesce(p_ref, ''), p_at)
  on conflict (kind, ref) do update set due_at = excluded.due_at, done_at = null
    where due_job.due_at is distinct from excluded.due_at;
end $$;

-- 叫醒某一种：已有没办的取较早的时刻
create or replace function due_wake(p_kind text, p_at timestamptz default null) returns void
language plpgsql security definer set search_path = public as $$
declare t timestamptz := coalesce(p_at, now());
begin
  insert into due_job (kind, ref, due_at) values (p_kind, '', t)
  on conflict (kind, ref) do update
    set due_at = case when due_job.done_at is null then least(due_job.due_at, excluded.due_at) else excluded.due_at end, done_at = null
    where due_job.done_at is not null or excluded.due_at < due_job.due_at;
end $$;

-- ---------- 写入时登记 ----------
-- 通用：叫醒 TG_ARGV[0]，TG_ARGV[1] 是延后多久（默认立即）。条件写在触发器的 when 里
create or replace function trg_due_wake() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform due_wake(tg_argv[0], now() + coalesce(nullif(tg_argv[1], ''), '0')::interval);
  return null;
end $$;

-- 外部同步：有新活时叫醒对应的 worker 步骤；失败重试的按原来的间隔再叫醒（各自的待办函数仍按原规则挑行）
drop trigger if exists due_feedback on feedback;
create trigger due_feedback after insert on feedback for each row when (new.issue_number is null) execute function trg_due_wake('feedbackSync');
drop trigger if exists due_feedback_retry on feedback;
create trigger due_feedback_retry after update of tries, tried_at, issue_retry_by on feedback for each row
  when (new.issue_number is null and new.tries < 10) execute function trg_due_wake('feedbackSync', '10 minutes 5 seconds');
-- 反馈回复：新的立即发；没发出去的按原来的间隔（5 分钟起逐次加倍，最长 1 小时）再叫醒
create or replace function trg_due_feedback_reply() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'queued' then
    perform due_wake('feedbackReplySync', case when new.tried_at is null then now()
      else new.tried_at + least(interval '60 minutes', interval '5 minutes' * power(2, greatest(new.tries - 1, 0))) + interval '5 seconds' end);
  end if;
  return null;
end $$;
drop trigger if exists due_feedback_reply on feedback_reply;
create trigger due_feedback_reply after insert or update of status, tries, tried_at on feedback_reply for each row execute function trg_due_feedback_reply();
drop trigger if exists due_feedback_issue on feedback;
create trigger due_feedback_issue after update of issue_number on feedback for each row
  when (old.issue_number is null and new.issue_number is not null) execute function trg_due_wake('feedbackReplySync');
drop trigger if exists due_promotion_site on promotion;
create trigger due_promotion_site after insert or update of site_state on promotion for each row
  when (new.site_state = 'queued') execute function trg_due_wake('websiteSync');
drop trigger if exists due_promotion_retry on promotion;
create trigger due_promotion_retry after update of site_tries on promotion for each row
  when (new.site_state = 'queued' and new.site_tries < 10) execute function trg_due_wake('websiteSync', '10 minutes 5 seconds');
drop trigger if exists due_promotion_branch on promotion;
create trigger due_promotion_branch after update of site_state on promotion for each row
  when (new.site_state = 'merged') execute function trg_due_wake('siteBranchSync');
drop trigger if exists due_site_change on site_change;
create trigger due_site_change after insert or update of state on site_change for each row
  when (new.state = 'queued') execute function trg_due_wake('siteChangeSync');
drop trigger if exists due_site_change_retry on site_change;
create trigger due_site_change_retry after update of tries on site_change for each row
  when (new.state = 'queued' and new.tries < 10) execute function trg_due_wake('siteChangeSync', '10 minutes 5 seconds');
drop trigger if exists due_site_change_branch on site_change;
create trigger due_site_change_branch after update of state on site_change for each row
  when (new.state = 'merged') execute function trg_due_wake('siteBranchSync');
drop trigger if exists due_aldine_op on aldine_op;
create trigger due_aldine_op after insert on aldine_op for each row when (new.status = 'pending') execute function trg_due_wake('aldineSync');
drop trigger if exists due_calendar_job on calendar_job;
create trigger due_calendar_job after insert or update of status on calendar_job for each row
  when (new.status = 'queued') execute function trg_due_wake('calendarSync');
drop trigger if exists due_hr_calendar_job on hr_calendar_job;
create trigger due_hr_calendar_job after insert or update of status on hr_calendar_job for each row
  when (new.status = 'queued') execute function trg_due_wake('interviewCalendarSync');
-- 阶段稿导出：导出任务在飞书那边异步进行，没办完的下一轮再看
drop trigger if exists due_snapshot_pdf on snapshot_pdf;
create trigger due_snapshot_pdf after insert or update on snapshot_pdf for each row
  when (new.status in ('queued', 'running')) execute function trg_due_wake('snapshotPdfSync');
drop trigger if exists due_query_draft on query_draft;
create trigger due_query_draft after insert on query_draft for each row
  when (new.source = 'card') execute function trg_due_wake('suggestAxes');
drop trigger if exists due_paper_post on paper_post;
create trigger due_paper_post after insert or update of status on paper_post for each row
  when (new.status = 'checking') execute function trg_due_wake('paperPostSync');

-- 带时间点的：按对象登记
create or replace function trg_due_grant_test() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'created' and new.starts_at is not null then
    perform due_wake('grantTestSync', greatest(new.starts_at + interval '5 minutes', now() + interval '4 minutes'));
  end if;
  return null;
end $$;
drop trigger if exists due_grant_test on grant_test_meeting;
create trigger due_grant_test after insert or update on grant_test_meeting for each row execute function trg_due_grant_test();

-- 论文支持：到截止时间截止
create or replace function trg_due_paper_post() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform due_set('paperPostSync', new.id || ':deadline', case when new.status = 'open' then new.deadline end);
  return null;
end $$;
drop trigger if exists due_paper_post_deadline on paper_post;
create trigger due_paper_post_deadline after insert or update of status, deadline on paper_post for each row execute function trg_due_paper_post();

-- 录音逐字稿：散会满 1 小时后去取
create or replace function trg_due_transcript() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.ended_at is not null then perform due_set('transcriptSync', new.id || ':ended', new.ended_at + interval '61 minutes'); end if;
  return null;
end $$;
drop trigger if exists due_transcript on attend_event;
create trigger due_transcript after insert or update of ended_at on attend_event for each row execute function trg_due_transcript();

-- 联席会议：在线表决到点计票，否决期满生效
create or replace function trg_due_motion() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform due_set('council_tick', new.id || ':vote', case when new.status = 'voting' and new.online then new.vote_until end);
  perform due_set('council_tick', new.id || ':veto', case when new.status = 'passed' and new.mtype = 'main' then new.veto_until end);
  return null;
end $$;
drop trigger if exists due_motion on motion;
create trigger due_motion after insert or update of status, online, vote_until, veto_until on motion for each row execute function trg_due_motion();

-- 征名、配色投票截止公布结果
create or replace function trg_due_poll() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform due_set('h_tick', tg_table_name || ':closes', new.closes_at);
  return null;
end $$;
drop trigger if exists due_name_poll on name_poll;
create trigger due_name_poll after insert or update of closes_at on name_poll for each row execute function trg_due_poll();
drop trigger if exists due_palette_poll on palette_poll;
create trigger due_palette_poll after insert or update of closes_at on palette_poll for each row execute function trg_due_poll();

-- 面试：初面开始提醒、初面结束派评价任务、二面开始提醒
create or replace function trg_due_hr_application() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform due_set('hr_process_due', new.id || ':start', case when not new.start_reminded and new.closed_at is null then new.confirmed_start end);
  perform due_set('hr_process_due', new.id || ':end', case when not new.score_reminded then new.confirmed_end end);
  perform due_set('hr_process_due', new.id || ':second', case when not new.second_reminded and new.closed_at is null then new.second_start end);
  return null;
end $$;
drop trigger if exists due_hr_application on hr_application;
create trigger due_hr_application after insert or update of confirmed_start, confirmed_end, second_start, state on hr_application for each row execute function trg_due_hr_application();

-- 中心负责人布置的主线任务：到期记为逾期（0614）
create or replace function trg_due_director_task_item() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform due_set('i_tick', new.id || ':due', case when new.status = 'open' then new.due_at + interval '1 second' end);
  return null;
end $$;
drop trigger if exists due_director_task_item on director_task_item;
create trigger due_director_task_item after insert or update of due_at, status on director_task_item for each row execute function trg_due_director_task_item();

-- 逾期面谈（0615）：逾期那一刻上面已叫醒 i_tick 排面谈；中心负责人添加或改了可预约时段时也立即叫醒，给还没排上的逾期条目补排
drop trigger if exists due_dmeet_slot on dmeet_slot;
create trigger due_dmeet_slot after insert or update or delete on dmeet_slot for each statement execute function trg_due_wake('i_tick');

-- 会议排期：征稿（开会前 session_notice_hours）、征稿截止前 24 小时提醒、征稿截止（没人申请的取消、私信组织者）、日历上删掉的 30 分钟后收尾。
-- 开会前 3 小时到散会收尾由 cron_run 的会议时段判断每轮跑，不必登记
create or replace function trg_due_session() returns trigger
language plpgsql security definer set search_path = public as $$
declare live boolean := new.status = 'scheduled';
begin
  perform due_set('meeting_schedule_tick', new.id || ':notice', case when live then new.starts_at - make_interval(hours => pp_int('session_notice_hours', 72)) end);
  perform due_set('meeting_schedule_tick', new.id || ':remind', case when live and new.kind = 'seminar' then new.cfp_until - interval '24 hours' end);
  perform due_set('meeting_schedule_tick', new.id || ':cfp', case when live then new.cfp_until end);
  perform due_set('meeting_schedule_tick', new.id || ':gone', case when new.status = 'cancelled' then new.cal_gone_at + interval '30 minutes' end);
  return null;
end $$;
drop trigger if exists due_session on meeting_session;
create trigger due_session after insert or update of status, starts_at, cfp_until, cal_gone_at on meeting_session for each row execute function trg_due_session();

-- 已有的、还没到点的登记一遍
select due_set('council_tick', id || ':vote', vote_until) from motion where status = 'voting' and online and vote_until > now();
select due_set('council_tick', id || ':veto', veto_until) from motion where status = 'passed' and mtype = 'main' and veto_until > now();
select due_set('h_tick', 'name_poll:closes', closes_at) from name_poll where closes_at > now();
select due_set('h_tick', 'palette_poll:closes', closes_at) from palette_poll where closes_at > now();
select due_set('hr_process_due', id || ':start', confirmed_start) from hr_application where not start_reminded and closed_at is null and confirmed_start > now();
select due_set('hr_process_due', id || ':end', confirmed_end) from hr_application where not score_reminded and confirmed_end > now();
select due_set('hr_process_due', id || ':second', second_start) from hr_application where not second_reminded and closed_at is null and second_start > now();
select due_set('i_tick', id || ':due', due_at + interval '1 second') from director_task_item where status = 'open' and due_at > now();
select due_set('paperPostSync', id || ':deadline', deadline) from paper_post where status = 'open' and deadline > now();
select due_set('meeting_schedule_tick', id || ':notice', starts_at - make_interval(hours => pp_int('session_notice_hours', 72))) from meeting_session where status = 'scheduled' and starts_at > now();
select due_set('meeting_schedule_tick', id || ':remind', cfp_until - interval '24 hours') from meeting_session where status = 'scheduled' and kind = 'seminar' and cfp_until - interval '24 hours' > now();
select due_set('meeting_schedule_tick', id || ':cfp', cfp_until) from meeting_session where status = 'scheduled' and cfp_until > now();

-- ---------- 二、每轮一次往返 ----------
-- 每小时兜底：库里的处理函数（按顺序）与 worker 步骤
create or replace function cron_hourly_sql() returns text[] language sql immutable as $$
  select array['event_queue_tick', 'hr_process_due', 'council_tick', 'h_tick', 'i_tick', 'f_tick', 'meeting_schedule_tick', 'meeting_live_tick', 'site_live_tick',
               'coin_tick', 'path_latch_tick', 'resource_tick', 'snapshot_pdf_remind_tick', 'outbox_card_done_tick', 'outbox_alert_tick']
$$;
create or replace function cron_hourly_worker() returns text[] language sql immutable as $$
  select array['directorAuth', 'biweeklyTasks', 'biweeklyTaskCheck', 'aldineSync', 'aldineWatch', 'feedbackSync', 'websiteSync', 'siteChangeSync',
               'siteBranchSync', 'feedbackReplySync', 'calendarSync', 'interviewCalendarSync', 'meetingSync', 'transcriptSync', 'grantTestSync',
               'snapshotPdfSync', 'suggestAxes', 'paperPostSync', 'chatSync']
$$;
-- 会议时段每轮（5 分钟）跑的 worker 步骤：读飞书会议签到、日历改动、质疑归类建议
create or replace function cron_meeting_worker() returns text[] language sql immutable as $$
  select array['calendarSync', 'meetingSync', 'suggestAxes']
$$;
-- 库里的处理函数（叫醒、日任务可用的白名单）
create or replace function cron_sql_steps() returns text[] language sql immutable as $$
  select cron_hourly_sql() || array['event_queue_tick', 'group_digest_tick', 'unit_stall_tick', 'finance_tick', 'assist_tick', 'trial_tick', 'join_tick',
    'daily_card_tick', 'q_notice_tick', 'githubHealth', 'due_job_purge']
$$;

-- 日任务：北京时间几点以后办，每天一次（办成才算）
insert into cron_slot (name, last_at) values ('hourly', '-infinity') on conflict (name) do nothing;
insert into cron_slot (name, bj_hour) values
  ('daily_card_tick', 9), ('assist_tick', 9), ('unit_stall_tick', 9), ('finance_tick', 9), ('trial_tick', 9), ('join_tick', 9),
  ('group_digest_tick', 10), ('q_notice_tick', 4), ('githubHealth', 4),
  ('arxivSync', 9), ('avatarSync', 4), ('contactSync', 9), ('driveReplacedCleanup', 4), ('snapshotPdfRetire', 4), ('due_job_purge', 4)
on conflict (name) do update set bj_hour = excluded.bj_hour;
-- 上线这天已过点的日任务，旧的定时任务今天已经办过（各自有防重），记为今天办过；没过点的照常到点办
update cron_slot set last_day = (now() at time zone 'Asia/Shanghai')::date
 where bj_hour is not null and last_day is null and bj_hour <= extract(hour from now() at time zone 'Asia/Shanghai');

-- 现在算不算会议时段：开会前 3 小时到散会、散会小结发出（都是 meeting_session_upcoming 索引上的小查询）
create or replace function cron_meeting_window() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meeting_session s where s.status = 'scheduled' and s.starts_at <= now() + interval '3 hours')
      or exists (select 1 from meeting_session s where s.status = 'open')
      or exists (select 1 from meeting_session s join attend_event x on x.id = s.event_id
                  where s.status = 'done' and s.final_sent_at is null and s.kind in ('seminar', 'council', 'finance')
                    and x.ended_at is not null and x.ended_at > now() - interval '1 day')
      or exists (select 1 from attend_event e where e.ended_at is null and e.started_at is not null and e.started_at > now() - interval '12 hours')
$$;

-- 耗时长、不急的：各自一个事务由 worker 分开调（cron_tick_one），免得一个长事务压着别处的写
create or replace function cron_solo() returns text[] language sql immutable as $$
  select array['coin_tick', 'path_latch_tick', 'outbox_card_done_tick', 'daily_card_tick', 'unit_stall_tick', 'group_digest_tick']
$$;

-- 办库里的一步：自成子事务；办成的把到期的行记为办过、日任务记为今天办过、由错转好的清掉。返回 {"step","ok","error"}
create or replace function cron_tick_one(p_fn text, p_gh boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t0 timestamptz := clock_timestamp(); n int; today date := (now() at time zone 'Asia/Shanghai')::date;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if not p_fn = any (cron_sql_steps()) then return jsonb_build_object('step', left(p_fn, 60), 'ok', false, 'error', '不是定时任务的步骤'); end if;
  begin
    if p_fn = 'githubHealth' then perform github_health_tick(coalesce(p_gh, false));
    elsif p_fn = 'daily_card_tick' then n := daily_card_tick();
    else execute format('select public.%I()', p_fn);
    end if;
  exception when others then
    return jsonb_build_object('step', p_fn, 'ok', false, 'error', left(sqlerrm, 500));
  end;
  update due_job set done_at = now() where kind = p_fn and done_at is null and due_at <= t0;
  -- 每日卡片一轮至多 200 人，没发完的下一轮接着发
  if not (p_fn = 'daily_card_tick' and coalesce(n, 0) >= 200) then
    update cron_slot set last_day = today where name = p_fn and bj_hour is not null
       and bj_hour <= extract(hour from now() at time zone 'Asia/Shanghai') and (last_day is null or last_day < today);
  end if;
  update cron_step set last_ok_at = now(), fails = 0 where step = p_fn and fails > 0;
  return jsonb_build_object('step', p_fn, 'ok', true);
end $$;

-- p_nas：worker 这一轮的 NAS、Aldine 探测结果 [{"svc":"nas","ok":true,"status":200,"error":null}]；p_gh：是否设了 GitHub webhook 密钥
-- 返回 {"wake": [worker 步骤], "solo": [由 worker 分开调的库里步骤], "outbox": 有没有要发的通知, "ext": 有没有 worker: 事件, "ran": [库里办了的步骤], "failed": n}
create or replace function cron_run(p_nas jsonb default null, p_gh boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t0 timestamptz := clock_timestamp();
  bjh int := extract(hour from now() at time zone 'Asia/Shanghai')::int;
  today date := (now() at time zone 'Asia/Shanghai')::date;
  hourly boolean := false;
  win boolean;
  sqls text[] := '{}'; wake text[] := '{}'; daily text[] := '{}'; due text[]; solo text[] := '{}';
  errs jsonb := '[]'::jsonb; ran text[] := '{}';
  fn text; x jsonb; r jsonb;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- NAS 与 Aldine：状态变了才写（nas_probe 本身就只在断开、恢复、断开期间计数时写）
  if p_nas is not null and jsonb_typeof(p_nas) = 'array' then
    begin
      for x in select * from jsonb_array_elements(p_nas) loop
        perform nas_probe(x->>'svc', coalesce((x->>'ok')::boolean, false), (x->>'status')::int, x->>'error');
      end loop;
      update cron_step set last_ok_at = now(), fails = 0 where step = 'nasProbe' and fails > 0;
    exception when others then errs := errs || jsonb_build_object('step', 'nasProbe', 'ok', false, 'error', left(sqlerrm, 500));
    end;
  end if;
  -- 本小时第一轮：兜底
  update cron_slot set last_at = now() where name = 'hourly' and (last_at is null or last_at < date_trunc('hour', now())) returning true into hourly;
  hourly := coalesce(hourly, false);
  if hourly then sqls := cron_hourly_sql(); wake := cron_hourly_worker(); end if;
  -- 日任务
  select coalesce(array_agg(name order by bj_hour, name), '{}') into daily from cron_slot
   where bj_hour is not null and bj_hour <= bjh and (last_day is null or last_day < today);
  -- 到期队列
  select coalesce(array_agg(distinct kind), '{}') into due from due_job where done_at is null and due_at <= now();
  -- 会议时段
  win := cron_meeting_window();
  if win then
    sqls := sqls || array['meeting_schedule_tick', 'meeting_live_tick'];
    wake := wake || cron_meeting_worker();
  end if;
  if exists (select 1 from event_queue where status = 'queued' and next_at <= now() and handler !~ '^worker:') then sqls := array['event_queue_tick'] || sqls; end if;
  foreach fn in array due || daily loop
    if fn = any (cron_sql_steps()) then sqls := sqls || fn; else wake := wake || fn; end if;
  end loop;
  -- 库里的步骤：每步自成子事务，一步出错不影响其余；耗时长的交给 worker 分开调
  foreach fn in array (select coalesce(array_agg(s order by i), '{}') from (select s, min(i) i from unnest(sqls) with ordinality u(s, i) group by s) z) loop
    if fn = any (cron_solo()) then solo := solo || fn; continue; end if;
    r := cron_tick_one(fn, p_gh);
    ran := ran || fn;
    if not (r->>'ok')::boolean then errs := errs || r; end if;
  end loop;
  -- 交给 worker 的步骤：交出去就算办了，worker 办失败的由 cron_done 稍后再叫醒
  wake := (select coalesce(array_agg(s order by i), '{}') from (select s, min(i) i from unnest(wake) with ordinality u(s, i) where not s = any (cron_sql_steps()) group by s) z);
  update due_job set done_at = now() where kind = any (wake) and done_at is null and due_at <= t0;
  update cron_slot set last_day = today where name = any (wake) and name = any (daily);
  -- 出错的交给 cron_beat（记错、告警）；本轮心跳也由它写
  perform cron_beat(errs, null);
  return jsonb_build_object(
    'wake', to_jsonb(wake), 'solo', to_jsonb(solo),
    'outbox', exists (select 1 from feishu_outbox where status = 'queued' and (next_at is null or next_at <= now()))
           or exists (select 1 from feishu_outbox where status = 'sending' and updated_at < now() - interval '30 minutes'),
    'ext', exists (select 1 from event_queue where status = 'queued' and next_at <= now() and handler ~ '^worker:'),
    'ran', to_jsonb(ran), 'hourly', hourly, 'meeting', win, 'failed', jsonb_array_length(errs),
    'ms', (extract(epoch from clock_timestamp() - t0) * 1000)::int);
end $$;

-- worker 办完外部步骤后调一次（这一轮没有外部步骤、也没出错的不调）：由错转好的写一笔，出错的记错告警；
-- 出错的步骤 15 分钟后再叫醒一次（原来每 5 分钟都跑，出错下一轮就重试）
create or replace function cron_done(p_steps jsonb, p_ms int default null) returns int
language plpgsql security definer set search_path = public as $$
declare oks text[]; bad jsonb; s jsonb;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select coalesce(array_agg(e->>'step'), '{}') into oks from jsonb_array_elements(coalesce(p_steps, '[]')) e where coalesce((e->>'ok')::boolean, false);
  select coalesce(jsonb_agg(e), '[]') into bad from jsonb_array_elements(coalesce(p_steps, '[]')) e where not coalesce((e->>'ok')::boolean, false);
  update cron_step set last_ok_at = now(), fails = 0 where step = any (oks) and fails > 0;
  for s in select * from jsonb_array_elements(bad) loop
    if s->>'step' <> all (cron_sql_steps()) and s->>'step' not in ('outbox', 'eventQueueExt') then
      perform due_wake(left(s->>'step', 60), now() + interval '15 minutes');
    end if;
  end loop;
  return cron_beat(bad, p_ms);
end $$;

-- 不再单独跑的步骤：助理轮转补齐（上线时一次，早已补齐）；GitHub webhook 健康改在库里跑（名字照旧 githubHealth）
delete from cron_step where step in ('assistBackfill');

-- outbox 有没有要发的：按状态的小索引
create index if not exists feishu_outbox_pending on feishu_outbox (id) where status in ('queued', 'sending');
-- 定时清理：办过的到期行留 14 天
create or replace function due_job_purge() returns int
language sql security definer set search_path = public as $$
  with d as (delete from due_job where done_at < now() - interval '14 days' returning 1) select count(*)::int from d
$$;

-- GitHub webhook 收到网站仓库的 PR 关闭等事件时叫醒对应步骤（只认 worker 步骤名）
create or replace function cron_wake(p_kind text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_kind = any (cron_hourly_worker()) then perform due_wake(p_kind); end if;
end $$;

revoke execute on function due_set(text, text, timestamptz) from public;
revoke execute on function due_wake(text, timestamptz) from public;
revoke execute on function due_job_purge() from public;
revoke execute on function trg_due_wake() from public;
revoke execute on function trg_due_grant_test() from public;
revoke execute on function trg_due_feedback_reply() from public;
revoke execute on function trg_due_paper_post() from public;
revoke execute on function trg_due_transcript() from public;
revoke execute on function trg_due_motion() from public;
revoke execute on function trg_due_poll() from public;
revoke execute on function trg_due_hr_application() from public;
revoke execute on function trg_due_director_task_item() from public;
revoke execute on function trg_due_session() from public;

-- ---------- 待办卡片改已办（基于 0612）：每人的待办只算一次 ----------
-- 原来每张卡片各查一次 my_todo_all（七十来张待办来源视图的合并），一轮至多 100 次，线上一轮十几秒。
-- 现在一轮里同一个人的待办只算一次；第二段按上次核对的先后轮着查，不再每轮都查同样最早的 50 张。判定规则不变
alter table feishu_outbox add column if not exists todo_checked_at timestamptz;
create or replace function public.outbox_card_done_tick()
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare o record; n int := 0; cache jsonb := '{}'::jsonb; k text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for o in select x.id, x.user_id, x.obj_kind, x.obj_id from feishu_outbox x
           where x.status = 'sent' and x.todo_seen is null and x.obj_id is not null and x.closed_at is null
             and x.created_at > now() - make_interval(days => pp_int('card_done_days', 14)) and outbox_is_action(x)
           order by x.id limit pp_int('card_done_batch', 50) loop
    k := coalesce(o.user_id::text, '');
    if not cache ? k then
      cache := cache || jsonb_build_object(k, (select coalesce(jsonb_agg(distinct t.obj_kind || ':' || t.obj_id), '[]'::jsonb) from my_todo_all t where t.user_id = o.user_id and t.obj_id is not null));
    end if;
    update feishu_outbox set todo_seen = (cache->k) ? (o.obj_kind || ':' || o.obj_id), todo_checked_at = now() where id = o.id;
  end loop;
  for o in select x.id, x.user_id, x.obj_kind, x.obj_id from feishu_outbox x
           where x.status = 'sent' and x.todo_seen and x.closed_at is null and x.message_id is not null and x.obj_id is not null
             and x.created_at > now() - make_interval(days => pp_int('card_done_days', 14))
           order by x.todo_checked_at nulls first, x.id limit pp_int('card_done_batch', 50) loop
    k := coalesce(o.user_id::text, '');
    if not cache ? k then
      cache := cache || jsonb_build_object(k, (select coalesce(jsonb_agg(distinct t.obj_kind || ':' || t.obj_id), '[]'::jsonb) from my_todo_all t where t.user_id = o.user_id and t.obj_id is not null));
    end if;
    if not (cache->k) ? (o.obj_kind || ':' || o.obj_id) then
      n := n + outbox_card_close(o.obj_kind, o.obj_id, o.user_id, null);
    else
      update feishu_outbox set todo_checked_at = now() where id = o.id;
    end if;
  end loop;
  return n;
end $function$;
