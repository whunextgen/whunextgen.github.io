-- 私信一律用 union_id（2026-11-30）：飞书的 open_id 按应用各不相同，成员登录时记下的 open_id 属于登录用的那个应用，
-- 正则发消息的应用不认（飞书报 99992361 open_id cross app）；union_id 在同一租户下各应用通用。
--   一、各处入队本来就先取 union_id、没有才用 open_id；但目标在入队时就定了，入队后才补上 union_id 的（重新登录过的）仍按 open_id 发。
--       改为取件时按收件人重新定目标：有 union_id 的用 union_id，没有的用 open_id。已在队里的下一次取件即改。
--   二、飞书报 99992361、收件人又没有 union_id 的，接口层记为失败并写明「须重新登录一次正则」，不再重试。
--   三、中心负责人看得到：在岗、有 open_id 却没有 union_id 的成员（重新登录一次正则即补上），以及近七天因此发不出去的。

create or replace function outbox_take(p_limit integer default 20) returns table(msg_id bigint, target_id text, body jsonb) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色无权执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set status = 'failed', last_error = '超过 24 小时未发送，已作废'
  where status = 'queued' and created_at < now() - interval '24 hours';
  -- 发给个人的：按收件人现在的飞书编号重新定目标，有 union_id 的用 union_id
  update feishu_outbox o set target = coalesce(u.feishu_union_id, u.feishu_open_id)
  from app_user u
  where o.status = 'queued' and o.user_id = u.id and coalesce(u.feishu_union_id, u.feishu_open_id) is not null
    and o.target is distinct from coalesce(u.feishu_union_id, u.feishu_open_id)
    and o.target not in ('group', 'assist') and o.target !~ '^oc_';
  return query
    with t as (
      update feishu_outbox o set attempts = o.attempts + 1
      where o.id in (select q.id from feishu_outbox q where q.status = 'queued' order by q.id limit greatest(1, least(coalesce(p_limit, 20), 50)) for update skip locked)
      returning o.id, o.target, o.payload)
    select * from t order by t.id;
end $$;

-- 中心负责人看：飞书编号只有别的应用的 open_id 的在岗成员（须重新登录一次正则），以及近七天因此发不出去的私信
create view api.feishu_id_health as
  select (select count(*)::int from app_user u where u.active and u.feishu_union_id is null and u.feishu_open_id is not null) as open_id_only,
         (select coalesce(jsonb_agg(u.name order by u.name), '[]') from app_user u where u.active and u.feishu_union_id is null and u.feishu_open_id is not null) as open_id_only_names,
         (select count(distinct o.user_id)::int from feishu_outbox o where o.status = 'failed' and o.created_at > now() - interval '7 days'
            and (o.last_error like '%99992361%' or o.last_error like '%须重新登录一次正则%')) as cross_app_failed
  where app_role() = 'director';
grant select on api.feishu_id_health to app_api;
