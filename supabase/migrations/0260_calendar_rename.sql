-- 中心日历上的日程改名（中心负责人 2026-11-30）：把例会的标题统一成研讨会的名称——
-- 心理认知组例会 → 认知基础研讨会，AI+人文会议 → 人文社会研讨会，AI+医疗多模态 → 医疗研讨会，AI +金融项目会 → 金融研讨会。
--   中心负责人提一条改名（原标题 → 新标题），定时任务以他的身份在中心日历上找标题正好是原标题的日程（重复日程改那个日程本身，
--   单独的日程和重复日程里单独改过的那一次各改各的），只改标题，不发飞书通知；说明、视频会议、参会人、重复规则都不动。每个日程的结果记下来。
--   场次按日历上的日程编号对上，改名后不会重复读进来；对照表加上新名称，以后新出现的同名日程照样对上。

create table calendar_rename (
  id         uuid primary key default gen_random_uuid(),
  from_title text not null check (length(btrim(from_title)) between 1 and 200),
  to_title   text not null check (length(btrim(to_title)) between 1 and 200),
  status     text not null default 'queued' check (status in ('queued','done','failed')),
  tries      int not null default 0,
  results    jsonb not null default '[]',              -- 每个日程：{event_id, kind: 日程/单独改过的那一次, ok, error}
  note       text check (note is null or length(note) <= 300),
  created_by uuid not null references app_user(id),
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
select seal('calendar_rename');
create trigger audit after insert or update or delete on calendar_rename for each row execute function trg_audit();

create function calendar_rename(p_from text, p_to text) returns uuid language plpgsql security definer set search_path = public as $$
declare f text := btrim(coalesce(p_from, '')); t text := btrim(coalesce(p_to, '')); v_id uuid;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人改中心日历上的日程名称' using errcode = '42501'; end if;
  if f = '' or t = '' or length(f) > 200 or length(t) > 200 then raise exception '请填写原标题和新标题'; end if;
  if f = t then raise exception '新标题与原标题相同'; end if;
  if exists (select 1 from calendar_rename where from_title = f and status = 'queued') then raise exception '这个标题已在改名队列里'; end if;
  insert into calendar_rename (from_title, to_title, created_by) values (f, t, app_uid()) returning id into v_id;
  return v_id;
end $$;

-- 定时任务：待改的（每次一并取出，算一次尝试）
create function calendar_rename_todo() returns table (id uuid, from_title text, to_title text) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query with t as (update calendar_rename r set tries = r.tries + 1 where r.status = 'queued' returning r.id, r.from_title, r.to_title, r.created_at)
    select t.id, t.from_title, t.to_title from t order by t.created_at;
end $$;

-- 定时任务：存结果。全部改成（或一个也没找到）即办结；有改不成的，五次以内下一轮再试，之后记为失败
create function calendar_rename_done(p_id uuid, p_results jsonb, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare bad boolean := exists (select 1 from jsonb_array_elements(coalesce(p_results, '[]')) x where not coalesce((x->>'ok')::boolean, false));
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update calendar_rename set results = coalesce(p_results, '[]'), note = left(p_note, 300),
    status = case when not bad then 'done' when tries >= 5 then 'failed' else 'queued' end,
    done_at = case when not bad or tries >= 5 then now() end
  where id = p_id and status = 'queued';
end $$;

create view api.calendar_rename as
  select r.id, r.from_title, r.to_title, r.status, r.tries, r.results, r.note, r.created_at, r.done_at, (select name from app_user where id = r.created_by) as created_by_name
  from calendar_rename r where app_role() = 'director';
grant select on api.calendar_rename to app_api;

-- 对照表加上新名称（已有的不动）
insert into calendar_title_map (pattern, kind, seminar) values
  ('认知基础研讨会', 'seminar', 'cog'), ('人文社会研讨会', 'seminar', 'hum'), ('医疗研讨会', 'seminar', 'med'), ('金融研讨会', 'seminar', 'fin')
on conflict (pattern) do nothing;

select expose('calendar_rename(text, text)', 'calendar_rename_todo()', 'calendar_rename_done(uuid, jsonb, text)');

-- 中心负责人批准的四项改名
do $$
declare d uuid := (select id from app_user where role = 'director' and active order by created_at limit 1);
begin
  if d is null then return; end if;
  insert into calendar_rename (from_title, to_title, created_by) values
    ('心理认知组例会', '认知基础研讨会', d), ('AI+人文会议', '人文社会研讨会', d), ('AI+医疗多模态', '医疗研讨会', d), ('AI +金融项目会', '金融研讨会', d);
end $$;
