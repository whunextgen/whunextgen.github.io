-- 反馈转议题不在 GitHub 上公开真实姓名（#185）
--   一、feedback_todo 不再把提交人姓名给 worker：改为身份类别（成员 / 负责人 / 财务岗 / 中心负责人）。
--       需要回访时按议题标题里的反馈编号到「系统 › 反馈」查提交人，议题正文不再带。
--   二、负责人的写法从姓名改为岗位（反馈分工里这一页的范围，如「资源申领」），
--       并带上负责人绑定的 GitHub 账号（已确认的），转议题时指派给这个账号；没绑定的只写岗位。
--   三、另附全中心成员名单（app_user 与 person 里的姓名），worker 转议题前把标题和正文里的姓名替换成「某成员」。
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
           (select array_agg(distinct n) from (
              select btrim(x.name) as n from app_user x
              union
              select btrim(p.name) from person p
            ) s where n <> '' and length(n) >= 2)
    from feedback f
    join app_user u on u.id = f.user_id
    cross join lateral (select feedback_owner_of(f.id) as oid) o
    left join feedback_route r
      on r.page = split_part(regexp_replace(coalesce(f.page, ''), '^#?/+', ''), '/', 1) and r.page <> '*'
    where f.issue_number is null and f.tries < 10 and (f.tried_at is null or f.tried_at < now() - interval '10 minutes')
    order by f.created_at limit 10;
end $$;
