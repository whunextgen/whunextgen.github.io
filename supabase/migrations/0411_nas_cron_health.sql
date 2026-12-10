-- NAS 与定时任务（联动 x 线）
--   一、研究单元和课题绑 NAS 目录 project.nas_path，资源岗（resource.manage）或中心负责人登记；页面读 api.nas_binding。
--   二、/nas 转发连不上（502 等）时记一次 nas_probe；连续不通记为一段中断 nas_outage，开始和恢复各通知资源岗一次。
--       定时任务每轮探一次 NAS 和 Aldine，恢复由它关掉。
--   三、定时任务每轮结束写一次 cron_beat：各步结果；出错的步骤记进 cron_error，同一步骤 6 小时内只告警一次（中心负责人）。
--   四、health_status() 给 /health：最近一轮的时间、是否新鲜、未恢复的 NAS 中断、最近出错的步骤。

alter table project add column if not exists nas_path text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'project_nas_path_check') then
    alter table project add constraint project_nas_path_check check (nas_path is null or (nas_path ~ '^/[^[:cntrl:]]{0,199}$' and nas_path !~ '(^|/)\.\.(/|$)'));
  end if;
end $$;

create or replace function set_nas_path(p_project uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
declare p project; v text := nullif(btrim(coalesce(p_path, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not (has_perm('resource.manage') or app_role() = 'director') then raise exception 'NAS 目录由资源岗或中心负责人登记' using errcode = '42501'; end if;
  select * into p from project where id = p_project for update;
  if not found then raise exception '课题或研究单元不存在'; end if;
  if v is not null then
    v := regexp_replace(v, '/+$', '');
    if v = '' or v !~ '^/' or length(v) > 200 or v ~ '(^|/)\.\.(/|$)' or v ~ '[[:cntrl:]]' then raise exception 'NAS 目录写以 / 开头的完整路径，不含 ..，不超过 200 个字符'; end if;
    if exists (select 1 from project where nas_path = v and id <> p_project) then raise exception '这个目录已登记给别的课题或研究单元'; end if;
  end if;
  if p.nas_path is not distinct from v then return; end if;
  update project set nas_path = v where id = p_project;
  perform emit_event(case when p.layer = 'paper' then 'unit' else 'topic' end, p_project, 'nas_bound', p.nas_path, v, '{}'::jsonb);
end $$;

create or replace view api.nas_binding as
  select p.id as project_id, p.layer, p.code, p.name, p.nas_path,
         (has_perm('resource.manage') or app_role() = 'director') as can_set
    from project p where app_role() is not null;
grant select on api.nas_binding to app_api;

-- ---------- NAS 中断 ----------
create table if not exists nas_outage (
  id          bigint generated always as identity primary key,
  svc         text not null check (svc in ('nas', 'aldine')),
  started_at  timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  ended_at    timestamptz,
  hits        int not null default 1,
  last_status int,
  last_error  text
);
create unique index if not exists nas_outage_open on nas_outage (svc) where ended_at is null;
select seal('nas_outage');

create or replace function nas_probe(p_svc text, p_ok boolean, p_status int default null, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
declare o nas_outage; nm text := case p_svc when 'aldine' then 'Aldine' else 'NAS' end;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_svc not in ('nas', 'aldine') then return; end if;
  select * into o from nas_outage where svc = p_svc and ended_at is null for update;
  if p_ok then
    if o.id is null then return; end if;
    update nas_outage set ended_at = now() where id = o.id;
    perform notify_perm('resource.manage', format('%s 已恢复：自 %s 起不通，共 %s 次失败的访问。', nm,
      to_char(o.started_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), o.hits));
  elsif o.id is null then
    insert into nas_outage (svc, last_status, last_error) values (p_svc, p_status, left(p_error, 300));
    perform notify_perm('resource.manage', format('%s 连不上（%s）：可能隧道 clain-nas 或服务没有在运行。恢复后会再通知。', nm,
      coalesce(p_status::text, '') || coalesce(' ' || left(p_error, 80), '')));
  else
    update nas_outage set hits = hits + 1, last_at = now(), last_status = p_status, last_error = left(p_error, 300) where id = o.id;
  end if;
end $$;

create or replace view api.nas_outage as
  select o.id, o.svc, o.started_at, o.last_at, o.ended_at, o.hits, o.last_status, o.last_error
    from nas_outage o where app_role() is not null and (has_perm('resource.manage') or app_role() = 'director')
   order by o.started_at desc limit 200;
grant select on api.nas_outage to app_api;

-- ---------- 定时任务 ----------
create table if not exists cron_step (
  step        text primary key,
  last_ok_at  timestamptz,
  last_err_at timestamptz,
  last_error  text,
  fails       int not null default 0,
  alerted_at  timestamptz
);
create table if not exists cron_error (
  id    bigint generated always as identity primary key,
  at    timestamptz not null default now(),
  step  text not null,
  error text
);
create index if not exists cron_error_at on cron_error (at desc);
create table if not exists cron_tick (
  id       int primary key default 1 check (id = 1),
  last_at  timestamptz not null,
  ms       int,
  failed   int not null default 0
);
select seal('cron_step', 'cron_error', 'cron_tick');

-- p_steps：[{"step": "coin_tick", "ok": true}, {"step": "...", "ok": false, "error": "..."}]
create or replace function cron_beat(p_steps jsonb, p_ms int default null) returns int
language plpgsql security definer set search_path = public as $$
declare s jsonb; nm text; ok boolean; er text; c cron_step; bad int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for s in select * from jsonb_array_elements(coalesce(p_steps, '[]'::jsonb)) loop
    nm := left(coalesce(s->>'step', '?'), 60); ok := coalesce((s->>'ok')::boolean, false); er := left(s->>'error', 500);
    insert into cron_step (step) values (nm) on conflict (step) do nothing;
    select * into c from cron_step where step = nm for update;
    if ok then
      update cron_step set last_ok_at = now(), fails = 0 where step = nm;
      continue;
    end if;
    bad := bad + 1;
    insert into cron_error (step, error) values (nm, er);
    update cron_step set last_err_at = now(), last_error = er, fails = fails + 1 where step = nm;
    if c.alerted_at is null or c.alerted_at < now() - interval '6 hours' then
      update cron_step set alerted_at = now() where step = nm;
      insert into feishu_outbox (target, payload, user_id)
      select coalesce(u.feishu_union_id, u.feishu_open_id), jsonb_build_object('text', format('定时任务「%s」出错：%s。本轮其余步骤照常运行；6 小时内同一步骤不再重复提醒。', nm, coalesce(left(er, 200), '原因不明'))), u.id
        from app_user u where u.active and u.role = 'director' and coalesce(u.feishu_union_id, u.feishu_open_id) is not null;
    end if;
  end loop;
  insert into cron_tick (id, last_at, ms, failed) values (1, now(), p_ms, bad)
  on conflict (id) do update set last_at = excluded.last_at, ms = excluded.ms, failed = excluded.failed;
  delete from cron_error where at < now() - interval '90 days';
  return bad;
end $$;

create or replace function health_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'cron_last_at', (select last_at from cron_tick where id = 1),
    'cron_fresh', coalesce((select last_at > now() - interval '15 minutes' from cron_tick where id = 1), false),
    'cron_failed', coalesce((select failed from cron_tick where id = 1), 0),
    'cron_failing', coalesce((select jsonb_agg(step order by step) from cron_step where fails > 0), '[]'::jsonb),
    'nas_down', coalesce((select jsonb_agg(jsonb_build_object('svc', svc, 'since', started_at)) from nas_outage where ended_at is null), '[]'::jsonb))
$$;

create or replace view api.cron_step as
  select s.step, s.last_ok_at, s.last_err_at, s.last_error, s.fails, s.alerted_at
    from cron_step s where app_role() = 'director' order by s.step;
create or replace view api.cron_error as
  select e.id, e.at, e.step, e.error from cron_error e where app_role() = 'director' order by e.at desc limit 500;
grant select on api.cron_step, api.cron_error to app_api;
