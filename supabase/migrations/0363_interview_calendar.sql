-- 0363 人这条线（b）之四：面试上飞书日历、提醒送到经办人；定时提醒清理
--   一、初面确认时间（confirmed_start/end）、二面排期（second_start/end）变化时，排一条日历待办 hr_calendar_job；
--       关闭面试、未通过、回退清掉时间时排删除。worker 的 interviewCalendarSync 照中心日历的写法（同一套 feishu、addAttendees）
--       写进正则应用自己的日历（或参数 hr_interview_calendar_id 指定的日历），日程设为私密，参会人为面试官、经办人
--       （二面为老师、二面负责人、经办人），带飞书提醒（参数 hr_interview_remind_minutes，默认 15 分钟）。
--   二、「二面时间已到」「初面开始提醒」：定时任务不再借经办人的身份发（借了身份，发给经办人本人的一条会被当成自己给自己发而丢掉），
--       改为照常用 notify_user（服务身份下由 t0 线统一改为以正则身份发出）；另外经办人的待办里列「二面时间已到」，直到确认二面结束。
--   三、hr_process_due_v3 去掉被覆盖的死代码；合同提醒的经办人取档案对应招录申请的经办人，停用或没有的取默认经办人。
--   四、招录面试流程（待定 4-8：手册写不面试）照旧保留，是否必经见参数 hr_interview_required（0360）。

insert into path_param (key, value) values ('hr_interview_remind_minutes', '15'::jsonb) on conflict (key) do nothing;

alter table hr_application add column if not exists first_cal_event_id text;
alter table hr_application add column if not exists second_cal_event_id text;

create table if not exists hr_calendar_job (
  id             bigint generated always as identity primary key,
  application_id uuid not null references hr_application on delete cascade,
  round          text not null check (round in ('first','second')),
  act            text not null check (act in ('upsert','delete')),
  status         text not null default 'queued' check (status in ('queued','done','failed')),
  attempts       int not null default 0,
  last_error     text,
  created_at     timestamptz not null default now(),
  done_at        timestamptz
);
create index if not exists hr_calendar_job_queued on hr_calendar_job (id) where status = 'queued';
comment on table hr_calendar_job is '面试日程写飞书日历的待办：初面、二面时间定了、改了、取消了各排一条，由 worker 取走';

create or replace function hr_calendar_queue(p_app uuid, p_round text, p_act text)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update hr_calendar_job set act = p_act, attempts = 0, last_error = null where application_id = p_app and round = p_round and status = 'queued';
  if not found then insert into hr_calendar_job (application_id, round, act) values (p_app, p_round, p_act); end if;
end $$;

create or replace function trg_b_interview_calendar()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare gone boolean := new.closed_at is not null or new.state = 'rejected';
begin
  if gone and not (old.closed_at is not null or old.state = 'rejected') then
    if new.first_cal_event_id is not null or exists (select 1 from hr_calendar_job where application_id = new.id and round = 'first' and status = 'queued') then perform hr_calendar_queue(new.id, 'first', 'delete'); end if;
    if new.second_cal_event_id is not null or exists (select 1 from hr_calendar_job where application_id = new.id and round = 'second' and status = 'queued') then perform hr_calendar_queue(new.id, 'second', 'delete'); end if;
    return null;
  end if;
  if gone then return null; end if;
  if (new.confirmed_start, new.confirmed_end) is distinct from (old.confirmed_start, old.confirmed_end) then
    if new.confirmed_start is not null and new.confirmed_end is not null then perform hr_calendar_queue(new.id, 'first', 'upsert');
    elsif new.first_cal_event_id is not null then perform hr_calendar_queue(new.id, 'first', 'delete'); end if;
  end if;
  if (new.second_start, new.second_end) is distinct from (old.second_start, old.second_end) then
    if new.second_start is not null and new.second_end is not null then perform hr_calendar_queue(new.id, 'second', 'upsert');
    elsif new.second_cal_event_id is not null then perform hr_calendar_queue(new.id, 'second', 'delete'); end if;
  end if;
  return null;
end $$;
drop trigger if exists zz_b_interview_calendar on hr_application;
create trigger zz_b_interview_calendar after update on hr_application for each row execute function trg_b_interview_calendar();

-- worker 取待办（服务身份）
create or replace function hr_calendar_todo()
returns table(job_id bigint, act text, application_id uuid, round text, event_id text, summary text, description text,
              start_ts bigint, end_ts bigint, attendees text[], calendar_id text, remind_minutes int)
language plpgsql security definer set search_path to 'public' as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    with t as (
      update hr_calendar_job j set attempts = j.attempts + 1
      where j.id in (select q.id from hr_calendar_job q where q.status = 'queued' order by q.id limit 10 for update skip locked)
      returning j.id, j.act, j.application_id, j.round)
    select t.id, t.act, a.id, t.round,
      case when t.round = 'first' then a.first_cal_event_id else a.second_cal_event_id end,
      format('面试 · %s（%s）', a.candidate_name, case when t.round = 'first' then '初面' else '二面' end),
      concat_ws(E'\n', case when t.round = 'second' then nullif(btrim(coalesce(a.second_meeting_note, '')), '') end,
        '由正则排期。改时间、评价、结论请在正则「招录」页办理。', '#/hr/recruit?case=' || a.id),
      extract(epoch from case when t.round = 'first' then a.confirmed_start else a.second_start end)::bigint,
      extract(epoch from case when t.round = 'first' then a.confirmed_end else a.second_end end)::bigint,
      (select coalesce(array_agg(distinct u.feishu_open_id) filter (where u.feishu_open_id is not null), '{}'::text[]) from app_user u
        where u.active and u.id = any (case when t.round = 'first' then array[a.judge1_id, a.judge2_id, a.owner_id] else array[a.approver_id, a.second_manager_id, a.owner_id] end)),
      hr_param('hr_interview_calendar_id') #>> '{}',
      coalesce((hr_param('hr_interview_remind_minutes', '15'::jsonb) #>> '{}')::int, 15)
    from t join hr_application a on a.id = t.application_id order by t.id;
end $$;

create or replace function hr_calendar_done(p_job bigint, p_ok boolean, p_error text, p_event_id text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare j hr_calendar_job;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into j from hr_calendar_job where id = p_job and status = 'queued' for update;
  if not found then return; end if;
  if not p_ok then
    update hr_calendar_job set status = case when attempts >= 5 then 'failed' else 'queued' end, last_error = left(coalesce(p_error, '写入失败'), 300) where id = p_job;
    return;
  end if;
  update hr_calendar_job set status = 'done', done_at = now(), last_error = null where id = p_job;
  if j.round = 'first' then
    update hr_application set first_cal_event_id = case when j.act = 'delete' then null else coalesce(nullif(left(p_event_id, 200), ''), first_cal_event_id) end where id = j.application_id;
  else
    update hr_application set second_cal_event_id = case when j.act = 'delete' then null else coalesce(nullif(left(p_event_id, 200), ''), second_cal_event_id) end where id = j.application_id;
  end if;
end $$;

-- ---------- 二、定时提醒 ----------
create or replace function hr_process_due()
returns void language plpgsql security definer set search_path to 'public' as $$
declare a hr_application; who uuid;
begin
 if app_uid() is not null then raise exception '仅服务身份可以执行定时提醒'; end if;
 perform hr_process_due_v3();
 update hr_work_item w set state='done' from hr_application z where w.object_kind='application' and w.object_id=z.id and w.text='初面开始提醒' and w.state='open' and (z.confirmed_end<=now() or z.state not in('scheduled','scoring','first_approval'));
 update hr_work_item w set state='done' from hr_application z where w.object_kind='application' and w.object_id=z.id and w.text='二面时间已到' and w.state='open' and (z.second_finished_at is not null or z.state<>'second' or z.closed_at is not null);
 for a in select * from hr_application where state in('scheduled','scoring','first_approval') and confirmed_start<=now() and confirmed_end>now() and not start_reminded and closed_at is null for update skip locked loop
  -- 待办（hr_sync_task 以经办人作发起人建任务）；私信照常用 notify_user
  foreach who in array array[a.judge1_id,a.judge2_id,a.owner_id] loop perform hr_task(who,'application',a.id,'初面开始提醒');end loop;
  update hr_application set start_reminded=true where id=a.id;
 end loop;
 for a in select * from hr_application where state='second' and second_start<=now() and not second_reminded and closed_at is null for update skip locked loop
  foreach who in array array[a.approver_id,a.second_manager_id,a.owner_id] loop
   perform notify_user(who,'二面时间已到，请在线参加面试。二面负责人或人事确认结束后，将派发结果任务。');
  end loop;
  perform hr_task(a.owner_id,'application',a.id,'二面时间已到');
  update hr_application set second_reminded=true where id=a.id;
 end loop;
 perform hr_attachment_purge();
end $$;

create or replace function hr_process_due_v3()
returns void language plpgsql security definer set search_path to 'public' as $$
declare r hr_reminder; who uuid; tid uuid; prior text := current_setting('app.uid', true);
begin
 if app_uid() is not null then raise exception '仅服务身份可以执行定时提醒'; end if;
 perform hr_process_interview_due();
 for r in select * from hr_reminder where due_on<=app_today() and state='pending' and task_id is null for update skip locked loop
  select h.owner_id into who from hr_application h join app_user u on u.id=h.owner_id and u.active
   where h.person_id=r.person_id order by h.created_at desc limit 1;
  who := coalesce(who, hr_default_handler());
  if who is not null then
   perform set_config('app.uid',who::text,true);
   insert into hr_work_item(text,assignee_id,object_kind,object_id) values(case r.kind when 'join_month' then '核对入职满月合同办理' else '核对到期前一月合同安排' end,who,'record',r.record_id) returning task_id into tid;
   update hr_reminder set task_id=tid where id=r.id;
   perform set_config('app.uid',coalesce(prior,''),true);
  end if;
 end loop;
end $$;
