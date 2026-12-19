-- 0615 主线任务逾期后与布置人面谈（中心负责人 2026-12-14 定；0614 的逾期处理「meet」）
--   面谈只是布置人跟进逾期的任务，不是处分：不计入考勤，不扣名义币，联席会议通报和停滞的规则（培养路径第二十二条）照旧。
--   一、布置人（中心负责人）在「中心 › 任务 › 面谈」设每周可预约时段（北京时间，按周几和起止时刻）。
--   二、任务逾期时，正则在预约窗口（dmeet_window_days，默认 7 天，自次日起）里给本人排最早的一个空闲时段，每次 dmeet_minutes（默认 30）分钟；
--       面谈进双方的待办，并用 notify_user 私信双方。没有空闲时段的，进布置人待办「添加可预约时段」，加了时段后下一轮自动排上。
--   三、本人可在排定后 dmeet_rebook_days（默认 3）天内改约一次，只能改到空闲时段；布置人可以标记已面谈或取消。
--   四、逾期面谈总开关 dmeet_on 默认关：关着时不排、不发消息。排期在 0614 的 director_task_tick 里（随 i_tick 每 30 分钟一轮），只看在办的条目。
--   可选时段由页面按每周时段和已排的面谈自己算（前端能做的前端做），提交时库里再核对一次。
-- 指南：已同步（web/src/guide.tsx「主线任务」一条加面谈；docs/manual 的 member、director 两册）

create table if not exists dmeet_slot (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references app_user(id),
  dow int not null check (dow between 1 and 7),
  start_min int not null check (start_min between 0 and 1439),
  end_min int not null check (end_min between 1 and 1440),
  created_at timestamptz not null default now(),
  check (end_min > start_min)
);
create index if not exists dmeet_slot_host on dmeet_slot (host_id);

create table if not exists dmeet (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references director_task_item(id) on delete set null,
  host_id uuid not null references app_user(id),
  guest_id uuid not null references app_user(id),
  starts_at timestamptz not null,
  minutes int not null,
  status text not null default 'booked' check (status in ('booked', 'done', 'cancelled')),
  rebooked_at timestamptz,
  closed_by uuid references app_user(id),
  closed_at timestamptz,
  close_note text,
  created_at timestamptz not null default now()
);
create unique index if not exists dmeet_item_one on dmeet (item_id) where status <> 'cancelled';
create index if not exists dmeet_host_live on dmeet (host_id, starts_at) where status = 'booked';
create index if not exists dmeet_guest on dmeet (guest_id);
drop trigger if exists audit on dmeet;
create trigger audit after insert or update or delete on dmeet for each row execute function trg_audit();

insert into path_param (key, value) values ('dmeet_on', 'false'), ('dmeet_window_days', '7'), ('dmeet_minutes', '30'), ('dmeet_rebook_days', '3') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('dmeet_on', '任务', '主线任务逾期面谈（总开关）', 'bool', null, null, false, 'false', '打开后，主线任务逾期的，正则在布置人的可预约时段里排一次面谈并私信双方；关着时不排、不发消息', 31),
  ('dmeet_window_days', '任务', '面谈预约窗口（天）', 'number', 1, 30, true, '7', '逾期后从次日起多少天内找最早的空闲时段', 32),
  ('dmeet_minutes', '任务', '面谈时长（分钟）', 'number', 15, 120, true, '30', '每次面谈的时长，可预约时段按这个长度切分', 33),
  ('dmeet_rebook_days', '任务', '面谈改约期限（天）', 'number', 0, 14, true, '3', '排定后多少天内本人可以改约一次', 34)
on conflict (key) do nothing;

create or replace function dmeet_minutes() returns int language sql stable security definer set search_path = public as
$$ select greatest(15, least(120, d_param_num('dmeet_minutes', 30)::int)) $$;
create or replace function dmeet_window_days() returns int language sql stable security definer set search_path = public as
$$ select greatest(1, least(30, d_param_num('dmeet_window_days', 7)::int)) $$;
create or replace function dmeet_rebook_days() returns int language sql stable security definer set search_path = public as
$$ select greatest(0, least(14, d_param_num('dmeet_rebook_days', 3)::int)) $$;

-- 布置人在 [p_from, p_to) 里的空闲时段（开始时刻）。按每周时段切成 p_minutes 一段，去掉已排的面谈（p_skip 为改约的这一场）和本人已排的面谈
create or replace function dmeet_free(p_host uuid, p_guest uuid, p_from timestamptz, p_to timestamptz, p_minutes int, p_skip uuid default null)
returns setof timestamptz language sql stable security definer set search_path = public as $$
  select st from (
    select ((d::date)::timestamp + make_interval(mins => m)) at time zone 'Asia/Shanghai' as st
    from generate_series((p_from at time zone 'Asia/Shanghai')::date, (p_to at time zone 'Asia/Shanghai')::date, interval '1 day') d
    join dmeet_slot s on s.host_id = p_host and s.dow = extract(isodow from d)::int
    cross join lateral generate_series(s.start_min, s.end_min - p_minutes, p_minutes) m
  ) x
  where st >= p_from and st + make_interval(mins => p_minutes) <= p_to
    and not exists (select 1 from dmeet b where b.status = 'booked' and b.id is distinct from p_skip
                      and (b.host_id = p_host or b.guest_id = p_guest)
                      and b.starts_at < st + make_interval(mins => p_minutes) and st < b.starts_at + make_interval(mins => b.minutes))
  group by st order by st
$$;
revoke execute on function dmeet_free(uuid, uuid, timestamptz, timestamptz, int, uuid) from public;

-- 窗口：次日 0 时（北京时间）起 dmeet_window_days 天
create or replace function dmeet_window_from() returns timestamptz language sql stable as
$$ select (app_today() + 1)::timestamp at time zone 'Asia/Shanghai' $$;

-- 给一条逾期的条目排面谈；排上返回面谈，没有空闲时段的提醒布置人加时段（每天至多一次）
create or replace function dmeet_book(p_item uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare it director_task_item; tk director_task; st timestamptz; mins int := dmeet_minutes(); v_id uuid; fr timestamptz := dmeet_window_from(); hn text; gn text;
begin
  select * into it from director_task_item where id = p_item;
  if not found then return null; end if;
  select * into tk from director_task where id = it.task_id;
  if tk.overdue <> 'meet' or tk.assigner_id is null or tk.assigner_id = it.user_id then return null; end if;
  select id into v_id from dmeet where item_id = p_item and status <> 'cancelled';
  if found then return v_id; end if;
  select x into st from dmeet_free(tk.assigner_id, it.user_id, fr, fr + make_interval(days => dmeet_window_days()), mins) x limit 1;
  if st is null then
    if i_once('dmeet_noslot:' || tk.assigner_id || ':' || app_today()) then
      perform notify_user_link(tk.assigner_id, format('主线任务有逾期的成员待安排面谈，但今后 %s 天内没有空闲的可预约时段。请在「中心 › 任务 › 面谈」添加可预约时段，正则随后自动安排。', dmeet_window_days()), '#/tasks/meet', '添加时段');
    end if;
    return null;
  end if;
  insert into dmeet (item_id, host_id, guest_id, starts_at, minutes) values (p_item, tk.assigner_id, it.user_id, st, mins) returning id into v_id;
  select name into hn from app_user where id = tk.assigner_id;
  select name into gn from app_user where id = it.user_id;
  perform notify_user_link(it.user_id, format('主线任务「%s」已逾期（%s 截止）。按主线任务的规定，安排与%s面谈一次：%s（北京时间），%s 分钟。面谈仅为跟进，不计入考勤，不扣名义币。时间不便的，可在 %s 之前于「中心 › 任务 › 面谈」改约一次。',
    tk.title, to_char(it.due_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), hn, to_char(st at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), mins,
    to_char((now() + make_interval(days => dmeet_rebook_days())) at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), '#/tasks/meet', '查看面谈');
  perform notify_user_link(tk.assigner_id, format('%s 的主线任务「%s」已逾期（%s 截止），已安排面谈：%s（北京时间），%s 分钟。', gn, tk.title,
    to_char(it.due_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), to_char(st at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), mins), '#/tasks/meet', '查看面谈');
  perform emit_event('dmeet', v_id, 'booked', null, 'booked', jsonb_build_object('item', p_item, 'at', st));
  return v_id;
end $$;
revoke execute on function dmeet_book(uuid) from public;

-- 待排的：逾期（含不补登的未完成）、逾期处理为面谈、窗口期内逾期、还没有面谈的
create or replace function dmeet_pending() returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; r record;
begin
  if not d_param_bool('dmeet_on', false) then return 0; end if;
  for r in select i.id from director_task_item i join director_task t on t.id = i.task_id
           where i.status in ('overdue', 'missed') and t.overdue = 'meet' and i.overdue_at >= app_now() - make_interval(days => dmeet_window_days())
             and not exists (select 1 from dmeet m where m.item_id = i.id and m.status <> 'cancelled') order by i.overdue_at loop
    if dmeet_book(r.id) is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke execute on function dmeet_pending() from public;

-- 0614 的 director_task_tick 末尾加上排面谈
create or replace function director_task_tick() returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; k int; tk director_task; it record; cur date := token_period(app_today()); due timestamptz; done timestamptz; amt numeric;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if not d_param_bool('director_task_on', false) then return 0; end if;
  -- 一、下达
  for tk in select * from director_task where active and (starts_on is null or starts_on <= app_today()) loop
    if dtask_recur(tk.cond) = 'once' then
      if tk.due_at is not null and tk.due_at > app_now() then
        insert into director_task_item (task_id, key, user_id, due_at)
        select tk.id, u.id::text, u.id, tk.due_at from app_user u
        where u.active and u.kind = any(tk.kinds) and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active')
        on conflict (task_id, key) do nothing;
        get diagnostics k = row_count; n := n + k;
      end if;
    elsif dtask_recur(tk.cond) = 'period' and app_today() = cur then
      due := (cur + 1)::timestamp at time zone 'Asia/Shanghai';
      if app_now() < due then
        insert into director_task_item (task_id, key, user_id, project_id, period_start, due_at)
        select tk.id, p.id || ':' || cur, p.owner_id, p.id, cur, due from project p join app_user u on u.id = p.owner_id
        where p.layer = 'paper' and p.thesis and p.active and not p.proposed and biweekly_from(p.id) <= cur
          and u.active and u.kind = any(tk.kinds) and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active')
        on conflict (task_id, key) do nothing;
        get diagnostics k = row_count; n := n + k;
      end if;
    end if;
  end loop;
  -- 二、判定完成；不再成立的撤销；到期没做完的记逾期
  for it in select i.*, t.cond, t.coin_code, t.title from director_task_item i join director_task t on t.id = i.task_id where i.status in ('open', 'overdue') loop
    done := dtask_done_at(it.cond, it.user_id, it.project_id, it.period_start);
    if done is not null then
      amt := 0;
      if it.status = 'open' and done <= it.due_at and it.coin_code is not null then
        amt := coin_task_give(it.user_id, it.coin_code, 'dtask:' || it.id, coin_rule_amt(it.coin_code, 0), '主线任务：' || it.title);
      end if;
      update director_task_item set status = 'done', done_at = done, coins = amt where id = it.id;
      n := n + 1;
    elsif not dtask_valid(it.cond, it.user_id, it.project_id) then
      update director_task_item set status = 'cancelled' where id = it.id;
      n := n + 1;
    elsif it.status = 'open' and app_now() > it.due_at then
      update director_task_item set status = case when dtask_keep_late(it.cond) then 'overdue' else 'missed' end, overdue_at = app_now() where id = it.id;
      perform emit_event('director_task_item', it.id, 'overdue', 'open', case when dtask_keep_late(it.cond) then 'overdue' else 'missed' end,
        jsonb_build_object('task', it.task_id, 'user_id', it.user_id, 'due', it.due_at));
      n := n + 1;
    end if;
  end loop;
  -- 三、逾期的排面谈（0615，开关 dmeet_on）
  n := n + dmeet_pending();
  return n;
end $$;
revoke execute on function director_task_tick() from public;

-- 中心负责人设每周可预约时段：整份替换。p_slots 为 [{dow, start, end}]，start、end 为当天的分钟数（北京时间）
create or replace function dmeet_set_slots(p_slots jsonb) returns int language plpgsql security definer set search_path = public as $$
declare x jsonb; n int := 0;
begin
  perform need_role('director');
  if jsonb_typeof(coalesce(p_slots, '[]'::jsonb)) <> 'array' then raise exception '时段格式有误'; end if;
  delete from dmeet_slot where host_id = app_uid();
  for x in select * from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) loop
    if (x->>'dow')::int not between 1 and 7 or (x->>'start')::int < 0 or (x->>'end')::int > 1440 or (x->>'end')::int <= (x->>'start')::int then
      raise exception '时段格式有误';
    end if;
    insert into dmeet_slot (host_id, dow, start_min, end_min) values (app_uid(), (x->>'dow')::int, (x->>'start')::int, (x->>'end')::int);
    n := n + 1;
  end loop;
  if n > 200 then raise exception '时段过多，请合并后再保存'; end if;
  return n;
end $$;
select expose('dmeet_set_slots(jsonb)');

-- 本人改约一次：排定后 dmeet_rebook_days 天内、面谈开始之前，改到窗口内的空闲时段
create or replace function dmeet_rebook(p_meet uuid, p_start text) returns void language plpgsql security definer set search_path = public as $$
declare m dmeet; st timestamptz; fr timestamptz := dmeet_window_from(); tl text;
begin
  select * into m from dmeet where id = p_meet for update;
  if not found or m.guest_id is distinct from app_uid() then raise exception '面谈由本人改约' using errcode = '42501'; end if;
  if m.status <> 'booked' then raise exception '这次面谈已办结或已取消'; end if;
  if m.rebooked_at is not null then raise exception '面谈只能改约一次'; end if;
  if app_now() > m.created_at + make_interval(days => dmeet_rebook_days()) then raise exception '已过改约期限（排定后 % 天内）', dmeet_rebook_days(); end if;
  if app_now() >= m.starts_at then raise exception '面谈已开始，不能改约'; end if;
  begin st := p_start::timestamptz; exception when others then raise exception '时间格式有误'; end;
  if not exists (select 1 from dmeet_free(m.host_id, m.guest_id, fr, fr + make_interval(days => dmeet_window_days()), m.minutes, m.id) x where x = st) then
    raise exception '所选时间不是空闲的可预约时段，请重新选择';
  end if;
  update dmeet set starts_at = st, rebooked_at = app_now() where id = p_meet;
  select t.title into tl from director_task_item i join director_task t on t.id = i.task_id where i.id = m.item_id;
  perform notify_user_link(m.host_id, format('%s 已将面谈（主线任务「%s」）改约至 %s（北京时间）。', (select name from app_user where id = m.guest_id), coalesce(tl, '—'),
    to_char(st at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), '#/tasks/meet', '查看面谈');
  perform notify_user_link(m.guest_id, format('面谈已改约至 %s（北京时间），不能再次改约。', to_char(st at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), '#/tasks/meet', '查看面谈');
end $$;
select expose('dmeet_rebook(uuid, text)');

-- 布置人标记已面谈或取消（取消写明原因，私信本人）
create or replace function dmeet_close(p_meet uuid, p_status text, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare m dmeet; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into m from dmeet where id = p_meet for update;
  if not found then raise exception '面谈不存在'; end if;
  if m.host_id is distinct from app_uid() and app_role() is distinct from 'director' then raise exception '面谈由布置人办结或取消' using errcode = '42501'; end if;
  if m.status <> 'booked' then raise exception '这次面谈已办结或已取消'; end if;
  if p_status not in ('done', 'cancelled') then raise exception '只能标记已面谈或取消'; end if;
  if p_status = 'cancelled' and nt is null then raise exception '取消请写明原因'; end if;
  if length(coalesce(nt, '')) > 300 then raise exception '说明不超过 300 个字'; end if;
  update dmeet set status = p_status, closed_by = app_uid(), closed_at = now(), close_note = nt where id = p_meet;
  if p_status = 'cancelled' then
    perform notify_user_link(m.guest_id, format('%s（北京时间）的面谈已取消：%s', to_char(m.starts_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), nt), '#/tasks/meet', null);
  end if;
end $$;
select expose('dmeet_close(uuid, text, text)');

-- 页面：设置、每周时段、已排的（不带姓名，供页面自己算空闲）、本人的面谈
create or replace view api.dmeet_setting as
  select d_param_bool('dmeet_on', false) as on, dmeet_window_days() as window_days, dmeet_minutes() as minutes, dmeet_rebook_days() as rebook_days
  where app_uid() is not null;
create or replace view api.dmeet_slot as
  select s.id, s.host_id, s.dow, s.start_min, s.end_min from dmeet_slot s where app_uid() is not null;
create or replace view api.dmeet_busy as
  select m.host_id, m.starts_at, m.minutes from dmeet m where m.status = 'booked' and m.starts_at > app_now() - interval '1 day' and app_uid() is not null;
create or replace view api.dmeet as
  select m.id, m.item_id, t.title, i.due_at as task_due_at, m.host_id, h.name as host_name, m.guest_id, g.name as guest_name, m.starts_at, m.minutes, m.status,
         m.rebooked_at, m.created_at, m.created_at + make_interval(days => dmeet_rebook_days()) as rebook_until,
         (m.guest_id = app_uid() and m.status = 'booked' and m.rebooked_at is null and app_now() <= m.created_at + make_interval(days => dmeet_rebook_days()) and app_now() < m.starts_at) as can_rebook,
         m.close_note, m.closed_at
  from dmeet m join app_user h on h.id = m.host_id join app_user g on g.id = m.guest_id
  left join director_task_item i on i.id = m.item_id left join director_task t on t.id = i.task_id
  where app_uid() is not null and (m.guest_id = app_uid() or m.host_id = app_uid() or app_role() = 'director');
grant select on api.dmeet_setting, api.dmeet_slot, api.dmeet_busy, api.dmeet to app_api;

-- 待办：已排的面谈进双方待办，到面谈结束为止；没有空闲时段的，进布置人待办
create or replace view todo_src_w_dmeet as
  select u.uid as user_id, 'w_dmeet'::text as kind, 'dmeet'::text as obj_kind, m.id as obj_id,
         format('面谈：%s（北京时间）%s，主线任务「%s」逾期跟进', to_char(m.starts_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'),
                case when u.uid = m.host_id then '与' || g.name else '与' || h.name end, coalesce(t.title, '—')) as title,
         '#/tasks/meet'::text as link, m.created_at as since, (m.starts_at at time zone 'Asia/Shanghai')::date as due
  from dmeet m join app_user h on h.id = m.host_id join app_user g on g.id = m.guest_id
  left join director_task_item i on i.id = m.item_id left join director_task t on t.id = i.task_id
  cross join lateral (values (m.host_id), (m.guest_id)) u(uid)
  where m.status = 'booked' and m.starts_at + make_interval(mins => m.minutes) > app_now()
  union all
  select t.assigner_id, 'w_dmeet_slot', 'director_task', t.id,
         format('主线任务「%s」有 %s 人逾期待安排面谈，没有空闲的可预约时段：请添加时段', t.title, count(*)), '#/tasks/meet', min(i.overdue_at), null::date
  from director_task_item i join director_task t on t.id = i.task_id
  where d_param_bool('dmeet_on', false) and i.status in ('overdue', 'missed') and t.overdue = 'meet' and t.assigner_id is not null
    and i.overdue_at >= app_now() - make_interval(days => dmeet_window_days())
    and not exists (select 1 from dmeet m where m.item_id = i.id and m.status <> 'cancelled')
  group by t.assigner_id, t.id, t.title;
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('w_dmeet', '面谈', 'pri', '查看', 13, '已排的面谈 {n} 场'),
  ('w_dmeet_slot', '添加时段', 'warn', '添加', 14, '逾期待安排面谈、没有空闲时段')
on conflict (kind) do nothing;
select rebuild_my_todo();
