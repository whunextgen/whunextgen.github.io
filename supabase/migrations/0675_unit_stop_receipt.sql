-- 0675 停滞暂停要有回执：key 上限真的压下去、集群真的撤下，没落实的重试、提醒、进待办（#411）
--   原来的漏洞：一、unit_pause_sync 只在进入或解除停滞时登记一次调额度单，单子失败后不再登记；
--     二、finish_unit_key_op 只看机器人报的 ok：中台登记着 key，机器人回报「没有 key」也算办成；
--     三、集群撤下名单以后没有回执，中台看不出「已要求暂停」和「集群已撤下」的区别。
--   改后：
--     1. 新表 unit_stop：每个研究单元最近一次「要求暂停」或「要求恢复」（want、since），由 unit_pause 的增删触发，不改 unit_pause_sync。
--        key 的回执：since（或这把 key 存进中台）之后登记的调额度单办成；集群的回执：since 之后成功的 ack_cluster_quota
--        （带 attached 的还要对得上：暂停时为 0，恢复时大于 0）。人工核对过的（unit_stop_act 的 checked）也算。
--     2. unit_stop_tick 每小时一次：key 没有回执、又没有未办单子的重新登记，至多 stop_retry_max 次；仍没落实，
--        或单子超过 stop_key_hours 小时没人办，提醒一次并进待办。集群超过 stop_cluster_hours 小时没有回执的，提醒一次并进待办，每小时再响一次铃声。
--     3. finish_unit_key_op 加选填参数 applied（平台上这把 key 现在的上限）。调额度单报办成、但说明是「没有 key」而中台登记着 key 的，
--        或暂停期间回报的上限高于 0.01 的，按没办成记。自动重试期间的失败不逐次发消息。
--     4. ack_cluster_quota 加选填参数 attached（还挂着这个 QOS 的账号数）；api.cluster_quota 末尾加列 ack_due（中台在等这个单元的回执）。
--     5. api.unit_stop：资源岗看每个单元落实到哪一步；unit_stop_act 再登记一次，或记「已人工核对」。
-- 指南：已同步（web/src/guide.tsx「集群与 API 管理」、docs/manual/resource.md、docs/api-key-sync.md、docs/cluster-sync.md）

insert into path_param (key, value) values ('stop_retry_max', '3'), ('stop_key_hours', '6'), ('stop_cluster_hours', '2') on conflict (key) do nothing;

alter table unit_key_op add column if not exists applied numeric;
alter table cluster_ack add column if not exists attached int check (attached is null or attached >= 0);

create table if not exists unit_stop (
  project_id         uuid primary key references project(id) on delete cascade,
  want               text not null check (want in ('pause', 'resume')),
  since              timestamptz not null default now(),
  key_tries          int not null default 0,
  key_alerted_at     timestamptz,
  key_checked_at     timestamptz,
  key_checked_by     uuid references app_user(id),
  key_note           text check (key_note is null or length(key_note) <= 300),
  cluster_alerted_at timestamptz,
  cluster_checked_at timestamptz,
  cluster_checked_by uuid references app_user(id),
  cluster_note       text check (cluster_note is null or length(cluster_note) <= 300)
);
select seal('unit_stop');
drop trigger if exists audit on unit_stop;
create trigger audit after insert or update or delete on unit_stop for each row execute function trg_audit();

-- ---------- 暂停、解除时记下要求 ----------
create or replace function trg_unit_stop() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid := case when tg_op = 'DELETE' then old.project_id else new.project_id end;
begin
  if not exists (select 1 from project p where p.id = pid and p.layer = 'paper' and p.active and not p.proposed) then
    delete from unit_stop where project_id = pid;
    return null;
  end if;
  delete from unit_stop where project_id = pid;
  insert into unit_stop (project_id, want, since) values (pid, case when tg_op = 'DELETE' then 'resume' else 'pause' end, now());
  return null;
end $$;
drop trigger if exists unit_stop on unit_pause;
create trigger unit_stop after insert or delete on unit_pause for each row execute function trg_unit_stop();
-- 暂停、解除也响集群铃声（0601）：名单变了，不必等下一轮
drop trigger if exists cluster_wakeup on unit_pause;
create trigger cluster_wakeup after insert or delete on unit_pause for each row execute function cluster_wakeup_touch();
-- 补登了平台 key 编号的：没落实的重新计次，下一轮再登记
create or replace function trg_unit_stop_key_id() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update unit_stop set key_tries = 0 where project_id = new.project_id and key_tries > 0;
  return null;
end $$;
drop trigger if exists unit_stop on unit_key_ext;
create trigger unit_stop after insert or update on unit_key_ext for each row execute function trg_unit_stop_key_id();

-- ---------- 落实了没有 ----------
-- na 不涉及，done 有回执，wait 在等，stuck 没落实、已提醒
create or replace function unit_stop_key_state(p_unit uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when s.owner_id is null then 'na'
    when e.key_checked_at >= greatest(e.since, s.set_at) then 'done'
    when exists (select 1 from unit_key_op o where o.project_id = e.project_id and o.op = 'quota' and o.status = 'done'
                   and o.created_at >= greatest(e.since, s.set_at)) then 'done'
    when e.key_alerted_at is not null then 'stuck'
    else 'wait' end
  from unit_stop e join project p on p.id = e.project_id and p.active and not p.proposed
    left join secret s on s.owner_kind = 'unit' and s.owner_id = e.project_id
  where e.project_id = p_unit
$$;
-- 集群：还有剩余卡时、名单里有已核对的集群账号，才有可撤或可挂的
create or replace function unit_stop_cluster_state(p_unit uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when e.cluster_checked_at >= e.since then 'done'
    when exists (select 1 from cluster_ack k where k.project_id = e.project_id and k.ok and k.reported_at >= e.since
                   and (k.attached is null or (k.attached = 0) = (e.want = 'pause'))) then 'done'
    when unit_hours_left(e.project_id) <= 0 or not exists (
      select 1 from cluster_account a join app_user u on u.id = a.user_id and u.active
      where a.status = 'ok' and (u.id = p.owner_id or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = u.id and m.left_on is null))) then 'na'
    when e.cluster_alerted_at is not null then 'stuck'
    else 'wait' end
  from unit_stop e join project p on p.id = e.project_id and p.active and not p.proposed
  where e.project_id = p_unit
$$;
create or replace function unit_stop_ack_due(p_unit uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(unit_stop_cluster_state(p_unit) in ('wait', 'stuck'), false)
$$;
revoke all on function unit_stop_key_state(uuid), unit_stop_cluster_state(uuid), unit_stop_ack_due(uuid) from public;
grant execute on function unit_stop_key_state(uuid), unit_stop_cluster_state(uuid), unit_stop_ack_due(uuid) to app_api;   -- 接口视图里用

-- 机器人的说明是不是在说「平台上没有这把 key」
create or replace function unit_key_says_none(p_note text) returns boolean language sql immutable as $$
  select coalesce(p_note, '') ~* ('((没有|未|找不到|查不到|查无)(登记|找到|查到|发现|对应|可用|这把|该单元|的|过|任何| )*|(^|[^a-z])no (such )?|(^|[，。；、 ])无 ?)(api )?key($|[^a-z])'
                               || '|key ?(不存在|未找到|没有找到|没找到|找不到|not found|does not exist)')
$$;

-- ---------- 办结 key 操作：核对回报与中台对不对得上 ----------
drop function if exists finish_unit_key_op(uuid, boolean, text);
create or replace function finish_unit_key_op(p_id uuid, p_ok boolean, p_note text, p_applied numeric default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare o unit_key_op; p project; nt text := left(nullif(btrim(coalesce(p_note, '')), ''), 300); txt text; good boolean := p_ok; quiet boolean;
begin
  perform need_perm('secret.manage');
  if p_ok is null then raise exception '须写明是否办成'; end if;
  if p_applied < 0 then raise exception '平台上的上限不能为负'; end if;
  select * into o from unit_key_op where id = p_id and status = 'open' for update;
  if not found then raise exception '没有这项待办的 key 操作，可能已经办结'; end if;
  if good and o.op = 'quota' and exists (select 1 from secret where owner_kind = 'unit' and owner_id = o.project_id) then
    if unit_key_says_none(nt) then
      good := false; nt := left('中台登记着这个单元的 key，回报却说没有，不算办成：' || nt, 300);
    elsif p_applied > 0.01 and unit_paused(o.project_id) then
      good := false; nt := left(format('单元停滞，上限应压到 0.01，平台上仍是 %s，不算办成%s', trim_scale(p_applied), coalesce('：' || nt, '')), 300);
    end if;
  end if;
  update unit_key_op set status = case when good then 'done' else 'failed' end, done_by = app_uid(), done_at = now(), result = nt, applied = p_applied
  where id = p_id returning * into o;
  select * into p from project where id = o.project_id;
  perform emit_event('unit_key_op', p_id, case when good then 'done' else 'failed' end, 'open', o.status, jsonb_build_object('project_id', o.project_id, 'op', o.op, 'note', nt));
  -- 停滞暂停、恢复的单子还会自动重试的，这一次失败不发消息；重试用完由 unit_stop_tick 提醒
  quiet := not good and o.op = 'quota' and exists (select 1 from unit_stop e where e.project_id = o.project_id and e.key_alerted_at is null
             and e.key_tries < e_param('stop_retry_max', '3')::int and unit_stop_key_state(e.project_id) = 'wait');
  if quiet then return; end if;
  txt := format('研究单元「%s」的 key 操作（%s）%s%s', p.name, unit_key_op_label(o.op), case when good then '已办成' else '没有办成' end, coalesce('：' || nt, ''));
  perform e_tell(o.created_by, txt, '#/resource/api');
  if p.owner_id is distinct from o.created_by and o.op <> 'create' then perform e_tell(p.owner_id, txt, '#/unit/' || p.id); end if;
  if not good then perform e_tell_perm('secret.manage', txt || '。请核对后重新发起。', '#/resource/api'); end if;
end $$;
select expose('finish_unit_key_op(uuid, boolean, text, numeric)');

-- ---------- 集群回执：带上还挂着 QOS 的账号数 ----------
do $d$
declare f text := pg_get_functiondef('public.ack_cluster_quota(uuid, numeric, boolean, text)'::regprocedure); g text;
begin
  g := replace(f, 'p_note text DEFAULT NULL::text)', 'p_note text DEFAULT NULL::text, p_attached integer DEFAULT NULL::integer)');
  if g = f then raise exception '集群回执的参数没有改上'; end if; f := g;
  g := replace(f, 'insert into cluster_ack (project_id, hours, ok, note, reported_by) values (p_project, p_hours, coalesce(p_ok, false), nt, app_uid())',
                  'insert into cluster_ack (project_id, hours, ok, note, reported_by, attached) values (p_project, p_hours, coalesce(p_ok, false), nt, app_uid(), p_attached)');
  if g = f then raise exception '集群回执的写入没有改上'; end if;
  drop function public.ack_cluster_quota(uuid, numeric, boolean, text);
  execute g;
end $d$;
select expose('ack_cluster_quota(uuid, numeric, boolean, text, integer)');

do $d$
declare f text := pg_get_viewdef('api.cluster_quota'::regclass); g text;
begin
  g := regexp_replace(f, ' AS paused\s+FROM project p', E' AS paused,\n    unit_stop_ack_due(p.id) AS ack_due\n   FROM project p');
  if g = f then raise exception 'api.cluster_quota 没有改上'; end if;
  execute 'create or replace view api.cluster_quota as ' || g;
end $d$;

-- ---------- 每小时：重试、提醒 ----------
create or replace function unit_stop_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare e record; n int := 0; mx int := e_param('stop_retry_max', '3')::int; kh int := e_param('stop_key_hours', '6')::int; ch int := e_param('stop_cluster_hours', '2')::int;
  op unit_key_op; why text; ring boolean := false;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  delete from unit_stop x where not exists (select 1 from project p where p.id = x.project_id and p.active and not p.proposed);
  for e in select x.*, p.name, p.code, p.owner_id, unit_stop_key_state(x.project_id) as ks, unit_stop_cluster_state(x.project_id) as cs
           from unit_stop x join project p on p.id = x.project_id order by p.code loop
    -- API key
    if e.ks = 'wait' then
      why := null;
      select * into op from unit_key_op o where o.project_id = e.project_id and o.op = 'quota' order by o.created_at desc, o.id limit 1;
      if exists (select 1 from unit_key_off where project_id = e.project_id) then
        if e.since < now() - make_interval(hours => kh) then why := '这个单元的对账已暂停，机器人不会办'; end if;
      elsif op.status = 'open' then
        if op.created_at < now() - make_interval(hours => kh) then why := format('操作单登记超过 %s 小时还没有办', kh); end if;
      elsif e.key_tries < mx then
        update unit_stop set key_tries = key_tries + 1 where project_id = e.project_id;
        perform e_api_provision(e.project_id, format('%s（第 %s 次重试）', case e.want when 'pause' then '研究单元停滞，暂停 API：key 上限压到 0.01' else '研究单元恢复有推进，key 上限改回累计额度' end, e.key_tries + 1));
        n := n + 1;
      else why := format('重试 %s 次仍没有办成%s', mx, coalesce('：' || op.result, ''));
      end if;
      if why is not null then
        update unit_stop set key_alerted_at = now() where project_id = e.project_id;
        perform e_tell_perm('secret.manage', format('研究单元「%s」（%s）%s，API key 的上限还没有落实：%s。%s请在平台上核对，再到「API 管理」重新登记或记「已人工核对」。', e.name, e.code,
          case e.want when 'pause' then '停滞暂停' else '已恢复' end, why,
          case when exists (select 1 from unit_key_ext where project_id = e.project_id) then '' else '中台没有登记这把 key 的平台编号，请先补登。' end), '#/resource/api');
        n := n + 1;
      end if;
    end if;
    -- 集群
    if e.cs in ('wait', 'stuck') then ring := true; end if;
    if e.cs = 'wait' and e.since < now() - make_interval(hours => ch) then
      update unit_stop set cluster_alerted_at = now() where project_id = e.project_id;
      perform e_tell_perm('resource.grant', format('研究单元「%s」（%s）%s，超过 %s 小时没有收到集群的回执：请核对它的 QOS 是否已%s，再到「集群管理」记「已人工核对」，或让同步程序补报回执。', e.name, e.code,
        case e.want when 'pause' then '停滞暂停' else '已恢复' end, ch, case e.want when 'pause' then '从各账号撤下' else '挂回各账号' end), '#/resource/cluster');
      n := n + 1;
    end if;
  end loop;
  if ring then update cluster_wakeup set at = now(), note = 'unit_stop:tick' where id = 1; end if;
  return n;
end $$;
revoke execute on function unit_stop_tick() from public;

do $d$
declare f text := pg_get_functiondef('public.cron_hourly_sql()'::regprocedure); g text;
begin
  g := replace(f, '''unit_pause_sync''', '''unit_pause_sync'', ''unit_stop_tick''');
  if g = f then raise exception '每小时的步骤没有加上'; end if;
  execute g;
end $d$;

-- ---------- 资源岗看和办 ----------
create or replace view api.unit_stop as
  select e.project_id, p.code as project_code, p.name as project_name, e.want, e.since,
         unit_stop_key_state(e.project_id) as key_state, e.key_tries, e_param('stop_retry_max', '3')::int as key_max,
         o.status as key_op_status, coalesce(o.result, e.key_note) as key_result, o.applied as key_applied, coalesce(e.key_checked_at, o.done_at) as key_at,
         exists (select 1 from unit_key_ext x where x.project_id = e.project_id) as key_id_known,
         exists (select 1 from unit_key_off f where f.project_id = e.project_id) as key_off,
         unit_stop_cluster_state(e.project_id) as cluster_state, coalesce(k.note, e.cluster_note) as cluster_result, k.attached as cluster_attached,
         coalesce(e.cluster_checked_at, k.reported_at) as cluster_at
  from unit_stop e join project p on p.id = e.project_id and p.active and not p.proposed
    left join lateral (select * from unit_key_op x where x.project_id = e.project_id and x.op = 'quota' and x.created_at >= e.since order by x.created_at desc limit 1) o on true
    left join lateral (select * from cluster_ack x where x.project_id = e.project_id and x.reported_at >= e.since order by x.reported_at desc limit 1) k on true
  where has_perm('secret.manage') or has_perm('resource.grant') or has_perm('cluster.sync');
grant select on api.unit_stop to app_api;
grant execute on function e_param(text, text) to app_api;

create or replace function unit_stop_act(p_unit uuid, p_what text, p_act text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare e unit_stop; nt text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
begin
  if p_what not in ('key', 'cluster') or p_act not in ('retry', 'checked') or p_what is null or p_act is null then raise exception '参数有误'; end if;
  if p_what = 'key' then perform need_perm('secret.manage');
  elsif not has_perm('resource.grant') and not has_perm('cluster.sync') then raise exception '需要权限：resource.grant' using errcode = '42501'; end if;
  select * into e from unit_stop where project_id = p_unit for update;
  if not found then raise exception '这个研究单元没有待落实的暂停或恢复'; end if;
  if p_act = 'checked' and nt is null then raise exception '请写明核对的结果，如平台上的上限或 QOS 的名单'; end if;
  if p_what = 'key' then
    if not exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_unit) then raise exception '这个研究单元在中台没有 key'; end if;
    if p_act = 'checked' then update unit_stop set key_checked_at = now(), key_checked_by = app_uid(), key_note = nt where project_id = p_unit;
    else
      if exists (select 1 from unit_key_off where project_id = p_unit) then raise exception '这个研究单元的对账已暂停，机器人不会办；请在平台上改好后记「已人工核对」'; end if;
      update unit_stop set key_tries = 0, key_alerted_at = null where project_id = p_unit;
      perform e_api_provision(p_unit, case e.want when 'pause' then '资源岗重新登记：停滞暂停，key 上限压到 0.01' else '资源岗重新登记：恢复，key 上限改回累计额度' end);
    end if;
  elsif p_act = 'checked' then update unit_stop set cluster_checked_at = now(), cluster_checked_by = app_uid(), cluster_note = nt where project_id = p_unit;
  else
    update cluster_wakeup set at = now(), note = 'unit_stop:retry' where id = 1;
  end if;
  perform emit_event('unit_stop', p_unit, p_what || '_' || p_act, null, e.want, jsonb_build_object('note', nt));
end $$;
select expose('unit_stop_act(uuid, text, text, text)');

-- ---------- 待办 ----------
create or replace view todo_src_e_unit_stop as
  select u.id as user_id, 'unit_stop_key'::text as kind, 'unit'::text as obj_kind, e.project_id as obj_id,
         format('「%s」%s，API key 的上限没有落实', p.name, case e.want when 'pause' then '停滞暂停' else '已恢复' end) as title,
         '#/resource/api'::text as link, e.key_alerted_at as since, null::date as due
  from unit_stop e join project p on p.id = e.project_id and p.active join app_user u on u.active and user_perm(u.id, 'secret.manage')
  where e.key_alerted_at is not null and unit_stop_key_state(e.project_id) = 'stuck'
  union all
  select u.id, 'unit_stop_cluster', 'unit', e.project_id,
         format('「%s」%s，集群没有回执', p.name, case e.want when 'pause' then '停滞暂停' else '已恢复' end),
         '#/resource/cluster', e.cluster_alerted_at, null::date
  from unit_stop e join project p on p.id = e.project_id and p.active join app_user u on u.active and user_perm(u.id, 'resource.grant')
  where e.cluster_alerted_at is not null and unit_stop_cluster_state(e.project_id) = 'stuck';
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('unit_stop_key', 'key 没落实', 'bad', '核对', 59, '停滞暂停没有落实到 API key 的研究单元 {n} 个'),
  ('unit_stop_cluster', '集群没回执', 'bad', '核对', 59, '停滞暂停没有集群回执的研究单元 {n} 个')
on conflict (kind) do nothing;
-- 同一件事只出一条：归停滞暂停管的调额度单，失败不另出「key 操作没有办成」
do $d$
declare f text := pg_get_viewdef('public.todo_src_e_key_failed'::regclass); g text;
begin
  g := replace(f, '(o.status = ''failed''::text) AND', '(o.status = ''failed''::text) AND (NOT ((o.op = ''quota''::text) AND (COALESCE(unit_stop_key_state(o.project_id), ''na''::text) = ANY (ARRAY[''wait''::text, ''stuck''::text])))) AND');
  if g = f then raise exception 'key 操作失败的待办没有改上'; end if;
  execute 'create or replace view public.todo_src_e_key_failed as ' || g;
end $d$;
select rebuild_my_todo();

-- ---------- 现有的 ----------
-- 正在暂停的单元补上记录；中台有 key 而回报「没有 key」的停用单改记没办成，下一个整点起自动重试
insert into unit_stop (project_id, want, since)
select u.project_id, 'pause', u.since from unit_pause u join project p on p.id = u.project_id and p.active and not p.proposed on conflict do nothing;
update unit_key_op o set status = 'failed', result = left('中台登记着这个单元的 key，回报却说没有，不算办成：' || o.result, 300)
 where o.op = 'quota' and o.status = 'done' and unit_key_says_none(o.result)
   and exists (select 1 from unit_pause u where u.project_id = o.project_id and o.created_at >= u.since)
   and exists (select 1 from secret s where s.owner_kind = 'unit' and s.owner_id = o.project_id);
