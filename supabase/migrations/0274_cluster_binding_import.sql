-- 由集群管理员导入已核对的成员 ID 与集群用户名。名单只从客户端传入。
alter table cluster_account drop constraint cluster_account_source_check;
alter table cluster_account add constraint cluster_account_source_check
  check (source in ('self', 'auto', 'request', 'admin'));

create view api.cluster_binding_member as
  select id as user_id, name from app_user
  where active and has_perm('cluster.sync');
grant select on api.cluster_binding_member to app_api;

create function import_cluster_bindings(p_bindings jsonb, p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  row_data jsonb;
  member_id uuid;
  login_name text;
  members uuid[] := '{}';
  usernames text[] := '{}';
  row_no int := 0;
  changes int := 0;
begin
  if not has_perm('cluster.sync') then
    raise exception '需要权限：cluster.sync' using errcode = '42501';
  end if;
  p_apply := coalesce(p_apply, false);
  if jsonb_typeof(p_bindings) is distinct from 'array' then raise exception '绑定清单须为数组'; end if;
  if jsonb_array_length(p_bindings) not between 1 and 500 then raise exception '每批须为 1 到 500 条绑定'; end if;

  -- 写入时让冲突检查与更新处于同一事务，按账号开通使用的顺序加锁。
  if p_apply then
    lock table cluster_request in share mode;
    lock table cluster_account in share row exclusive mode;
  end if;
  for row_data in select value from jsonb_array_elements(p_bindings) loop
    row_no := row_no + 1;
    if jsonb_typeof(row_data) is distinct from 'object'
       or jsonb_typeof(row_data->'user_id') is distinct from 'string'
       or coalesce(row_data->>'user_id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or jsonb_typeof(row_data->'username') is distinct from 'string' then
      raise exception '第 % 条需要成员 ID 和集群用户名', row_no;
    end if;
    member_id := (row_data->>'user_id')::uuid;
    login_name := lower(btrim(row_data->>'username'));
    if login_name !~ '^[a-z_][a-z0-9_.-]{0,31}$' then raise exception '第 % 条集群用户名格式有误', row_no; end if;
    if member_id = any(members) or login_name = any(usernames) then raise exception '第 % 条的成员或用户名重复', row_no; end if;
    if not exists (select 1 from app_user where id = member_id and active) then
      raise exception '第 % 条成员不存在或已停用', row_no;
    end if;
    if exists (select 1 from cluster_account
        where status <> 'bad' and ((user_id = member_id and username <> login_name)
          or (user_id <> member_id and username = login_name)))
       or exists (select 1 from cluster_user_seen
         where username = login_name and owner_user is distinct from member_id and owner_user is not null) then
      raise exception '第 % 条与已有账号归属冲突', row_no;
    end if;
    if exists (select 1 from cluster_request where status = 'open' and (user_id = member_id or username = login_name)) then
      raise exception '第 % 条涉及待开通申请，请先处理该申请', row_no;
    end if;
    if not exists (select 1 from cluster_account where user_id = member_id and username = login_name and status = 'ok') then
      changes := changes + 1;
    end if;
    members := array_append(members, member_id);
    usernames := array_append(usernames, login_name);
  end loop;

  if p_apply then
    insert into cluster_account(user_id, username, source, status, checked_by, checked_at)
      select u, n, 'admin', 'ok', app_uid(), now() from unnest(members, usernames) as b(u, n)
    on conflict (user_id) do update set username = excluded.username, source = 'admin', status = 'ok',
      note = null, set_at = now(), checked_by = excluded.checked_by, checked_at = excluded.checked_at
    where cluster_account.status <> 'ok';
    get diagnostics changes = row_count;
  end if;
  return jsonb_build_object('checked', row_no, 'changes', changes, 'applied', p_apply);
end $$;

select expose('import_cluster_bindings(jsonb, boolean)');
