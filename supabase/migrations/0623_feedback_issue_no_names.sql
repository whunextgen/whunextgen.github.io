-- 反馈转议题不在 GitHub 上公开真实姓名（#185）
--   一、feedback_todo 不再把提交人姓名给 worker：改为身份类别（成员 / 负责人 / 财务岗 / 中心负责人）。
--       需要回访时按议题标题里的反馈编号到「系统 › 反馈」查提交人，议题正文不再带。
--   二、负责人的写法从姓名改为岗位（反馈分工里这一页的范围，如「资源申领」），
--       并带上负责人绑定的 GitHub 账号（已确认的），转议题时指派给这个账号；没绑定的只写岗位。
--       岗位取自分工表里这一页的 label：label 跟着页面走，改分工只换负责人、不改 label，
--       所以它和提交时定下的负责人（feedback_owner_of）仍指同一份分工，不会出现「新岗位配旧负责人」。
--   三、另附姓名清单：只给正文、页面标题和页面路径里实际出现的成员姓名（app_user、person 里两字及以上的），
--       worker 转议题前把这些姓名换成「某成员」。不返回全中心名单，一次调用拿不走整个通讯录。
-- 协助群里的通报是飞书内部消息，照旧带姓名，不改。
-- 指南：已同步（反馈转议题不写姓名，负责写岗位并按账号指派）

drop function if exists feedback_todo();

create function feedback_todo()
returns table(id uuid, seq integer, body text, page text, page_title text, created_at timestamptz,
              owner_label text, owner_login text, submitter text, names text[])
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    select f.id, f.seq, f.body, f.page, f.page_title, f.created_at,
           coalesce(r.label, '中心负责人'),
           (select g.login from github_account g
             where g.user_id = o.oid and g.confirmed_at is not null),
           case u.role when 'director' then '中心负责人' when 'finance' then '财务岗'
                       when 'leader' then '负责人' else '成员' end,
           (select array_agg(distinct s.n) from (
              select btrim(x.name) as n from app_user x
              union
              select btrim(p.name) from person p
            ) s
            where s.n <> '' and length(s.n) >= 2
              and (strpos(f.body, s.n) > 0
                   or strpos(coalesce(f.page_title, ''), s.n) > 0
                   or strpos(coalesce(f.page, ''), s.n) > 0))
    from feedback f
    join app_user u on u.id = f.user_id
    cross join lateral (select feedback_owner_of(f.id) as oid) o
    left join feedback_route r
      on r.page = split_part(regexp_replace(coalesce(f.page, ''), '^#?/+', ''), '/', 1) and r.page <> '*'
    where f.issue_number is null and f.tries < 10 and (f.tried_at is null or f.tried_at < now() - interval '10 minutes')
    order by f.created_at limit 10;
end $$;

-- 这个函数是 security definer（绕过行级权限），只给 worker 用的 app_api 调。
-- drop 后重建会丢掉原来的 ACL，而 Postgres 默认把新建函数的执行权授予 PUBLIC，这里收回来重新授权。
revoke execute on function feedback_todo() from public;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function feedback_todo() from %I', r);
    end if;
  end loop;
end $$;
grant execute on function feedback_todo() to app_api;
