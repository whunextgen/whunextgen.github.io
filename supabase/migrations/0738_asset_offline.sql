-- 0738 公共设备线下的人才能领，领的是使用权（2026-12-24 定）
--   一、能不能领只看当天的参与方式：线下、两样都有的能领，只在线上的不能，没填的先填；不看学校身份和级别。
--       申领、批准、发放三处都按当天再查；资源岗直接分配公共设备也算发放，同样查。一键分发遇到不能领的跳过，后面的照发。
--   二、哪些算公共设备：由中心公共开支的预算行申领的；没经申领直接分配的，看这样设备有没有课题出资入库，课题出资的不算。
--       接口额度、课题自己买的设备不受影响；集群账号和卡时另有一套，不走这里。
--   三、已经在用的不动。使用人后来只在线上、已离开或没填参与方式的，领用台账上看得出来，由资源岗登记归还；不派待办，不发通知。
-- 指南：已同步（「库」和「人员」两节）

-- 已经改过的跳过，这份迁移重跑一遍结果不变；空白不计，因为视图取出来会重新排版
create or replace function pg_temp.sub_done(d text, p_from text, p_to text) returns boolean language sql as $$
  select position(regexp_replace(p_to, '\s+', ' ', 'g') in regexp_replace(d, '\s+', ' ', 'g')) > 0
     and (position(p_from in p_to) > 0 or position(p_from in d) = 0) $$;
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if pg_temp.sub_done(d, p_from, p_to) then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0738：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
create or replace function pg_temp.view_sub(p_view text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); x text; o text;
begin
  if pg_temp.sub_done(d, p_from, p_to) then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0738：% 找不到要改的地方：%', p_view, left(p_from, 60); end if;
  -- 重建视图会清掉选项（如 security_barrier），取出来拼回去
  o := (select array_to_string(reloptions, ', ') from pg_class where oid = p_view::regclass);
  execute format('create or replace view %s %s as %s', p_view, case when o <> '' then 'with (' || o || ')' else '' end, x);
end $$;

-- ---------- 一、当天能不能领 ----------
-- ok 能领；online 只在线上；blank 没填参与方式（没有档案的也是）；left 已离开
create or replace function device_state(p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select case when p.status = 'left' then 'left' when z.mode in ('offline', 'both') then 'ok' when z.mode = 'online' then 'online' else 'blank' end
    from person p, lateral person_at(p.id, app_today()) z where p.user_id = p_user limit 1), 'blank') $$;

create or replace function need_offline(p_user uuid) returns void language plpgsql stable security definer set search_path = public as $$
declare s text := device_state(p_user); nm text := (select name from app_user where id = p_user);
begin
  if s = 'blank' then raise exception '拦截：先填参与方式。公共设备线下的人才能领，%的参与方式还没填，请人事在「人员」里填', nm; end if;
  if s = 'online' then raise exception '拦截：公共设备线下的人才能领，%现在只在线上', nm; end if;
  if s = 'left' then raise exception '拦截：%已离开中心，不能领公共设备', nm; end if;
end $$;

-- ---------- 二、哪些算公共设备 ----------
create or replace function request_public(p_request uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from resource_request q join project_budget_line l on l.id = q.budget_line_id join project_budget b on b.id = l.budget_id join project t on t.id = b.project_id
                 where q.id = p_request and q.kind = 'asset' and t.kind = 'public') $$;

-- 没经申领的：没有课题出资入库的都算；同一种既有中心的又有课题的，出资课题的人用的算课题的
create or replace function asset_public(p_resource uuid, p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select r.kind = 'asset' and (not k.topic or (k.center and not asset_priority(r.id, p_user)))
  from resource r, lateral (select coalesce(bool_or(t.kind is distinct from 'public' and s.project_id is not null), false) as topic, coalesce(bool_or(s.project_id is null or t.kind = 'public'), false) as center
    from resource_stock s left join project t on t.id = s.project_id where s.resource_id = r.id) k
  where r.id = p_resource $$;

create or replace function allocation_public(p_allocation uuid) returns boolean language sql stable security definer set search_path = public as $$
  select case when a.request_id is not null then request_public(a.request_id) else asset_public(a.resource_id, a.user_id) end from resource_allocation a where a.id = p_allocation $$;

-- 在办的公共设备申领，申领人今天不能领的原因；能领的、不是公共设备的、已经办完的都是空
create or replace function request_block(p_request uuid) returns text language sql stable security definer set search_path = public as $$
  select nullif(device_state(q.requested_by), 'ok') from resource_request q where q.id = p_request and q.status in ('pending', 'reviewed', 'approved') and request_public(q.id) $$;

-- 在用的公共设备，使用人今天已经不能领的原因
create or replace function allocation_off(p_allocation uuid) returns text language sql stable security definer set search_path = public as $$
  select nullif(device_state(a.user_id), 'ok') from resource_allocation a where a.id = p_allocation and a.returned_on is null and allocation_public(a.id) $$;

-- ---------- 三、申领、批准、发放 ----------
select pg_temp.fn_sub('save_resource_request(uuid,text,uuid,uuid,numeric,date,text,text,boolean,uuid)', '  -- 公共设备：中心统一配给博士后、博士、硕士、研究助理本人的设备。其余资源都在各项目里，归项目负责人
', '  -- 公共设备：中心公共开支买的，线下的人才能领用；其余资源都在各课题里
');
select pg_temp.fn_sub('save_resource_request(uuid,text,uuid,uuid,numeric,date,text,text,boolean,uuid)', '    if coalesce((select kind from app_user where id = app_uid()), '''') not in (''postdoc'',''phd'',''master'',''ra'') then
      raise exception ''拦截：公共设备仅限博士后、博士、硕士和研究助理申领。学校身份尚未登记的，请先由财务岗登记'';
    end if;
', '    perform need_offline(app_uid());
');
select pg_temp.fn_sub('decide_resource_request(uuid,text,numeric,text)', '    p_amount := coalesce(p_amount, r.amount);
', '    if request_public(p_id) then perform need_offline(r.requested_by); end if;
    p_amount := coalesce(p_amount, r.amount);
');
select pg_temp.fn_sub('fulfil_resource_request(uuid,uuid,date,text)', '  if r.status <> ''approved'' then raise exception ''批准后方可分发''; end if;
', '  if r.status <> ''approved'' then raise exception ''批准后方可分发''; end if;
  if request_public(p_id) then perform need_offline(r.requested_by); end if;
');
select pg_temp.fn_sub('fulfil_waiting(uuid)', '    begin
      perform fulfil_resource_request(', '    continue when request_block(q.id) is not null;   -- 今天不能领的跳过，后面的照发
    begin
      perform fulfil_resource_request(');
select pg_temp.fn_sub('allocate_resource(uuid,uuid,numeric,date,date,text)', '  if p_to is not null and p_to < f then', '  if coalesce(current_setting(''app.e_via_fulfil'', true), '''') <> ''on'' and asset_public(p_resource, p_user) then perform need_offline(p_user); end if;
  if p_to is not null and p_to < f then');
select pg_temp.fn_sub('allocate_resource(uuid,uuid,numeric,date,date,text)', '」尚在他人名下，请先登记归还', '」还有人在用，请先登记归还');

-- ---------- 四、给页面看的结果 ----------
select pg_temp.view_sub('api.me', 'user_role_now(id) AS school_role', 'user_role_now(id) AS school_role,
    device_state(id) AS device_state');
select pg_temp.view_sub('api.users', '    kind
   FROM app_user', '    kind,
    device_state(id) AS device_state
   FROM app_user');
select pg_temp.view_sub('api.allocation', 'a.id) AS secret_hint', 'a.id) AS secret_hint,
    allocation_public(a.id) AS public_device,
    allocation_off(a.id) AS device_off');
select pg_temp.view_sub('api.resource_request', 'q.plan_add
', 'q.plan_add,
    request_block(q.id) AS device_off
');
select pg_temp.view_sub('api.resource_waiting', 'AS purchasing', 'AS purchasing,
    request_block(q.id) AS device_off');
select pg_temp.fn_sub('person_card(uuid)', '''from_on'', a.from_date)', '''from_on'', a.from_date, ''public'', allocation_public(a.id))');

do $$ declare f text; r text; begin
  foreach f in array array['need_offline(uuid)','request_public(uuid)','asset_public(uuid,uuid)'] loop
    execute format('revoke all on function %s from public', f);
    foreach r in array array['anon','authenticated','app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if; end loop;
  end loop;
end $$;
select expose('device_state(uuid)', 'request_block(uuid)', 'allocation_public(uuid)', 'allocation_off(uuid)');
