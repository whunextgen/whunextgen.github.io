-- 联动修补第三轮 q 线（三）：规则参数、投票结果、首次登录对上入职办理
--   一、会议与卡片类设置进规则参数表（rule_param_def）：会议通知提前的小时数（原来写死 72）、会议现场页自动签到的分钟数、
--       没人报告的研讨会自动取消；设置页「规则参数」可改，指南经 api.guide_param 读同一个数（{p:session_notice_hours} 等）。
--       session_soon 改读参数，默认仍是 72 小时。
--   二、规则参数和各项设置（path_param）由人改动时一律记事件 rule_param.changed（触发器），set_center_calendar、
--       set_council_chat 等直接改表的设置也记；set_rule_param 不再另记一次。
--   三、投票结果写回设置：中心负责人在「设置 › 投票结果」点「采用结果」，配色投票写进 site_palette、征名写进 site_name，
--       页面按设置显示全站配色和侧栏名称（api.site_setting）。飞书应用的名字仍须在飞书开放平台另改。
--   四、首次飞书登录对上入职办理：按飞书 union_id（档案上记着的）或申请邮箱找人事已建账号环节的入职，只有一条就关联；
--       多于一条时才用姓名区分，姓名只作辅助。
-- 指南：已同步（会议通知、自动签到两处改读参数；投票结果一条）

-- ---------- 一、会议与卡片类设置进规则参数 ----------
insert into path_param (key, value) values ('session_notice_hours', '72'), ('live_signin_minutes', '10'), ('auto_cancel_empty_seminar', 'true')
on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('session_notice_hours', '会议与卡片', '会议通知提前（小时）', 'number', 24, 168, true, '72',
   '研讨会征稿、联席会议和财务人事会议的会前通知提前这么多小时发；这么多小时以内改期、取消的另发通知', 60),
  ('live_signin_minutes', '会议与卡片', '会议现场页自动签到（分钟）', 'number', 1, 120, true, '10',
   '开会时打开正则的会议现场页满这么多分钟自动签到', 61),
  ('auto_cancel_empty_seminar', '会议与卡片', '没人报告的研讨会自动取消', 'bool', null, null, false, 'true',
   '到报告截止仍没有报告的研讨会自动取消并发通知', 62)
on conflict (key) do nothing;

create or replace function session_soon(p_start timestamptz) returns boolean language sql stable as $$
  select p_start is not null and p_start <= app_now() + make_interval(hours => pp_int('session_notice_hours', 72))
$$;

-- ---------- 二、设置由人改动时记事件 ----------
create or replace function trg_q_param_event() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is null then return null; end if;   -- 定时任务记的时间戳、令牌等不算
  if tg_op = 'DELETE' then
    perform emit_event('rule_param', null, 'changed', old.value::text, null, jsonb_build_object('key', old.key));
  elsif tg_op = 'INSERT' then
    perform emit_event('rule_param', null, 'changed', null, new.value::text, jsonb_build_object('key', new.key));
  elsif new.value is distinct from old.value then
    perform emit_event('rule_param', null, 'changed', old.value::text, new.value::text, jsonb_build_object('key', new.key));
  end if;
  return null;
end $$;
drop trigger if exists q_param_event on path_param;
create trigger q_param_event after insert or update or delete on path_param for each row execute function trg_q_param_event();

create or replace function set_rule_param(p_key text, p_value jsonb) returns void language plpgsql security definer set search_path = public as $$
declare d rule_param_def; x numeric;
begin
  perform need_perm('rule.param');
  select * into d from rule_param_def where key = p_key;
  if not found then raise exception '该参数不可在此修改'; end if;
  -- 起始日期一组：函数直接读这些数，不能留空
  if d.grp = '起始日期' and (p_value is null or jsonb_typeof(p_value) = 'null') then raise exception '「%」不能留空', d.label; end if;
  if d.kind = 'number' then
    if jsonb_typeof(p_value) <> 'number' then raise exception '「%」须是数', d.label; end if;
    x := p_value::text::numeric;
    if (d.lo is not null and x < d.lo) or (d.hi is not null and x > d.hi) then raise exception '「%」须在 % 到 % 之间', d.label, d.lo, d.hi; end if;
    if d.integer and x <> trunc(x) then raise exception '「%」须是整数', d.label; end if;
  elsif d.kind = 'bool' then
    if jsonb_typeof(p_value) <> 'boolean' then raise exception '「%」只能开或关', d.label; end if;
  elsif d.kind = 'time' then
    if jsonb_typeof(p_value) not in ('null', 'string') then raise exception '「%」须是时间', d.label; end if;
    if jsonb_typeof(p_value) = 'string' then
      begin perform (p_value #>> '{}')::timestamptz; exception when others then raise exception '「%」须是时间', d.label; end;
    end if;
  elsif d.kind = 'date' then
    if jsonb_typeof(p_value) <> 'string' or (p_value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '「%」须是日期', d.label; end if;
    begin perform (p_value #>> '{}')::date; exception when others then raise exception '「%」须是日期', d.label; end;
  end if;
  if d.kind = 'time' and jsonb_typeof(p_value) = 'null' then delete from path_param where key = p_key;
  else insert into path_param (key, value) values (p_key, p_value) on conflict (key) do update set value = excluded.value; end if;
  -- 任务发币：打开时补上发币规则（数额按各任务上记的币数）
  if p_key = 'task_coin_enabled' and p_value = 'true'::jsonb then
    insert into coin_task_rule (code, label, amount, sort) values ('task_done', '办结任务', 0, 90) on conflict (code) do nothing;
  end if;
  -- 事件由 path_param 上的触发器记（rule_param.changed），这里不另记
end $$;

-- ---------- 三、投票结果写回设置 ----------
insert into path_param (key, value) values ('site_palette', '"vermilion"'), ('site_name', '"正则"') on conflict (key) do nothing;

create or replace view api.site_setting as
  select (select value #>> '{}' from path_param where key = 'site_name') as name,
         (select value #>> '{}' from path_param where key = 'site_palette') as palette,
         app_role() = 'director' as can_adopt
  where app_role() is not null;
grant select on api.site_setting to app_api;

create or replace function adopt_poll(p_kind text, p_choice text default null) returns text language plpgsql security definer set search_path = public as $$
declare c text := nullif(btrim(coalesce(p_choice, '')), ''); top int; n int;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人采用投票结果' using errcode = '42501'; end if;
  if p_kind = 'palette' then
    if palette_poll_open() then raise exception '配色投票还没截止'; end if;
    if c is null then
      select max(v) into top from (select count(v.user_id)::int v from palette_option o left join palette_vote v on v.code = o.code group by o.code) s;
      select count(*) into n from (select o.code from palette_option o left join palette_vote v on v.code = o.code group by o.code having count(v.user_id) = top) s;
      if coalesce(top, 0) = 0 then raise exception '还没有人投票，请指定采用哪一套'; end if;
      if n > 1 then raise exception '有几套票数相同，请指定采用哪一套'; end if;
      select o.code into c from palette_option o left join palette_vote v on v.code = o.code group by o.code having count(v.user_id) = top;
    end if;
    if not exists (select 1 from palette_option where code = c) then raise exception '没有这套配色'; end if;
    insert into path_param (key, value) values ('site_palette', to_jsonb(c)) on conflict (key) do update set value = excluded.value;
  elsif p_kind = 'name' then
    if name_poll_open() then raise exception '征名还没截止'; end if;
    if c is null then
      select max(v) into top from (select count(v.user_id)::int v from name_option o left join name_vote v on v.option_id = o.id group by o.id) s;
      select count(*) into n from (select o.id from name_option o left join name_vote v on v.option_id = o.id group by o.id having count(v.user_id) = top) s;
      if coalesce(top, 0) = 0 then raise exception '还没有人投票，请指定采用哪一个'; end if;
      if n > 1 then raise exception '有几个名字票数相同，请指定采用哪一个'; end if;
      select o.name into c from name_option o left join name_vote v on v.option_id = o.id group by o.id, o.name having count(v.user_id) = top;
    end if;
    if not exists (select 1 from name_option where name = c) then raise exception '候选名字里没有「%」', c; end if;
    insert into path_param (key, value) values ('site_name', to_jsonb(c)) on conflict (key) do update set value = excluded.value;
  else
    raise exception '只能采用配色投票或征名的结果';
  end if;
  return c;
end $$;
select expose('adopt_poll(text, text)');

-- ---------- 四、首次飞书登录对上入职办理 ----------
create or replace function login_feishu(p_open_id text, p_name text, p_email text default null, p_union_id text default null) returns app_user
language plpgsql security definer set search_path = public as $$
declare u app_user; o hr_onboarding; prior text := current_setting('app.uid', true); n int; ids uuid[]; ids_n uuid[]; pick uuid;
  em text := lower(nullif(btrim(coalesce(p_email, '')), '')); un text := nullif(btrim(coalesce(p_union_id, '')), '');
begin
  u := login_feishu_before_onboarding(p_open_id, p_name, p_email, p_union_id);
  if not u.active and exists (select 1 from person where user_id = u.id and status = 'pending') and (em is not null or un is not null) then
    -- 按飞书编号或申请邮箱找；不止一条时才用姓名区分
    select array_agg(x.id order by x.id), array_agg(x.id order by x.id) filter (where btrim(p.name) = btrim(coalesce(p_name, '')))
      into ids, ids_n
    from hr_onboarding x join hr_application a on a.id = x.application_id join person p on p.id = x.person_id
    where x.stage = 'accounts' and p.user_id is null and p.status = 'active'
      and ((un is not null and p.feishu_union_id = un) or (em is not null and lower(btrim(a.email)) = em));
    pick := case when cardinality(ids) = 1 then ids[1] when cardinality(ids_n) = 1 then ids_n[1] end;
    n := case when pick is null then 0 else 1 end;
    if n = 1 then
      select x.* into o from hr_onboarding x where x.id = pick for update;
      if o.id is not null then
        perform set_config('app.uid', o.owner_id::text, true);
        perform link_person(o.person_id, u.id);
        update person set user_id = user_id where id = o.person_id;
        perform set_config('app.uid', coalesce(prior, ''), true);
      end if;
    end if;
  end if;
  -- Existing matched accounts can also progress a waiting onboarding.
  if u.active then update person set user_id = user_id where user_id = u.id; end if;
  select * into u from app_user where id = u.id; return u;
end $$;
