-- One account, one person. Linking a confirmed account automatically hands the task to its owner.
create function hr_onboarding_linked() returns trigger language plpgsql security definer set search_path=public as $$
declare o hr_onboarding;prior text:=current_setting('app.uid',true);begin
 if new.user_id is null or not exists(select 1 from app_user where id=new.user_id and active and (feishu_union_id is not null or feishu_open_id is not null)) then return new;end if;
 for o in select * from hr_onboarding where person_id=new.id and stage='accounts' for update loop
  perform set_config('app.uid',o.owner_id::text,true);
  update hr_work_item set state='done' where object_kind='onboarding' and object_id=o.id and state='open';
  update hr_onboarding set stage='profile',revision=revision+1 where id=o.id;
  perform hr_task(new.user_id,'onboarding',o.id,'完善入职个人资料');
  insert into hr_event(object_kind,object_id,actor_id,action) values('onboarding',o.id,coalesce(app_uid(),o.owner_id),'account_linked');
 end loop;perform set_config('app.uid',coalesce(prior,''),true);return new;
end $$;
create trigger zz_hr_onboarding_link after insert or update of user_id on person for each row execute function hr_onboarding_linked();

alter function hr_onboarding_action(uuid,text,jsonb,integer) rename to hr_onboarding_action_legacy;
revoke all on function hr_onboarding_action_legacy(uuid,text,jsonb,integer) from public,app_api;
create function hr_onboarding_action(p_id uuid,p_action text,p_data jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare o hr_onboarding;u app_user;p person;begin
 perform need_perm('people.manage');select * into o from hr_onboarding where id=p_id for update;
 if o.id is null or o.owner_id<>app_uid() then raise exception '仅入职人事经办可办理';end if;
 if o.revision is distinct from p_revision then raise exception '版本已变化，请刷新';end if;
 if p_action='accounts' then raise exception '请由新人本人登录飞书，无需手动填写身份标识';end if;
 if p_action='link_account' then
  if o.stage<>'accounts' then raise exception '请按当前入职节点办理';end if;
  select * into u from app_user where id=(p_data->>'user_id')::uuid for update;
  select * into p from person where user_id=u.id;
  if u.id is null or u.role<>'member' or (u.feishu_union_id is null and u.feishu_open_id is null) or p.status is distinct from 'pending' then raise exception '请选择本人飞书登录后生成的待确认账号';end if;
  perform link_person(o.person_id,u.id);
  -- link_person activates a pending account after linking; trigger once more after activation.
  update person set user_id=user_id where id=o.person_id;
  return o.id;
 end if;
 if p_action='notified' and o.stage='notification' then
  update hr_application set result_announced_at=now() where id=o.application_id;
  update hr_work_item set state='done' where object_kind='onboarding' and object_id=o.id and state='open';
  update hr_onboarding set stage='accounts',revision=revision+1 where id=o.id;
  perform hr_task(o.owner_id,'onboarding',o.id,'通知新人使用飞书登录并关联档案');
  update person set user_id=user_id where id=o.person_id;
  return o.id;
 end if;
 return hr_onboarding_action_legacy(p_id,p_action,p_data,p_revision);
end $$;
select expose('hr_onboarding_action(uuid,text,jsonb,integer)');

-- Keep the existing legacy name-claim behavior, but defer unlinked new hires to
-- the email+name onboarding matcher below. This also avoids a profile-task trigger
-- firing before the onboarding owner context has been established during OAuth.
-- 首次登录按姓名自动对上原有账号或档案，不再另建一个同名的待确认账号。
-- 此前：旧账号没有记 union_id 的人首次登录，会多出一个同名新账号和一条待确认档案；人事确认时因同名被拦、并入时因档案已有账号被拦，只能由中心负责人到权限管理里合并。
-- 现在：按姓名找得到唯一一个尚未记 union_id 的普通成员账号的，登录身份直接记到该账号上；
--       否则找得到唯一一条没有账号、没有预记飞书身份、在岗或非编的档案的，新账号直接对到该档案上。
-- 同名不止一个、已有同名账号记了 union_id、账号有成员以外角色的，一律不自动对，仍走人事确认。自动对上的通知人事，供事后核对。
create or replace function login_feishu(p_open_id text, p_name text, p_email text default null, p_union_id text default null) returns app_user
language plpgsql security definer set search_path = public as $$
declare u app_user; pr person; e text := nullif(lower(trim(p_email)), ''); n text := nullif(trim(p_union_id), '');
  nm text := coalesce(nullif(btrim(coalesce(p_name, '')), ''), '未填姓名'); byname boolean := false;
begin
  if coalesce(p_open_id, '') = '' then raise exception '缺少 open_id'; end if;
  if n is not null then
    select * into u from app_user where feishu_union_id = n;
  end if;
  if u.id is null then
    select * into u from app_user where feishu_open_id = p_open_id;
    if u.id is not null and n is not null and u.feishu_union_id is null then
      update app_user set feishu_union_id = n, updated_at = now() where id = u.id returning * into u;
    end if;
  end if;
  if u.id is null and e is not null then
    update app_user set feishu_open_id = p_open_id, feishu_union_id = n, updated_at = now()
    where email = e and feishu_open_id is null and feishu_union_id is null returning * into u;
  end if;
  if u.id is null and n is not null then
    select * into pr from person where feishu_union_id = n and user_id is null;
  end if;
  -- 按姓名对原有账号
  if u.id is null and pr.id is null and n is not null and nm <> '未填姓名' and not exists (select 1 from hr_onboarding ho join person hp on hp.id=ho.person_id where hp.name=nm and hp.user_id is null and ho.stage in ('notification','accounts'))
     and (select count(*) from app_user where name = nm) = 1 then
    update app_user set feishu_open_id = p_open_id, feishu_union_id = n, updated_at = now()
    where name = nm and feishu_union_id is null and role = 'member' returning * into u;
    if u.id is not null then
      update person set feishu_union_id = coalesce(feishu_union_id, n), updated_at = now() where user_id = u.id;
      perform notify_people_admin(format('人员档案自动对应：%s 首次以新的登录身份进入中台，已按姓名对应到原有账号。如非同一人，请在「人员档案」中处理', nm));
    end if;
  end if;
  if u.id is null then
    -- 按姓名对没有账号的档案
    if pr.id is null and n is not null and nm <> '未填姓名' and not exists (select 1 from hr_onboarding ho join person hp on hp.id=ho.person_id where hp.name=nm and hp.user_id is null and ho.stage in ('notification','accounts')) and not exists (select 1 from app_user where name = nm)
       and (select count(*) from person where name = nm) = 1 then
      select * into pr from person where name = nm and user_id is null and feishu_union_id is null and status in ('active','offroll');
      byname := pr.id is not null;
    end if;
    insert into app_user (feishu_open_id, feishu_union_id, name, email, active)
    values (p_open_id, n, nm, case when exists (select 1 from app_user where email = e) then null else e end,
            pr.id is not null and pr.status in ('active','offroll'))
    returning * into u;
    if pr.id is not null then
      update person set user_id = u.id, feishu_union_id = coalesce(feishu_union_id, n), updated_at = now() where id = pr.id;
      if byname then
        perform notify_people_admin(format('人员档案自动对应：%s 首次登录中台，已按姓名对应到原有档案，账号已启用。如非同一人，请在「人员档案」中处理', nm));
      end if;
    else
      insert into person (name, user_id, status, feishu_union_id) values (nm, u.id, 'pending', n);
      perform notify_people_admin(format('人员档案待确认：%s 首次登录中台，没有对应的人员档案，账号暂未启用。请在「人员档案」中确认在岗或并入已有档案', nm));
    end if;
    select * into u from app_user where id = u.id;
  end if;
  return u;
end $$;

-- OAuth supplies IDs automatically. Do not match by display name alone.
alter function login_feishu(text,text,text,text) rename to login_feishu_before_onboarding;
revoke all on function login_feishu_before_onboarding(text,text,text,text) from public,app_api;
create function login_feishu(p_open_id text,p_name text,p_email text default null,p_union_id text default null) returns app_user language plpgsql security definer set search_path=public as $$
declare u app_user;o hr_onboarding;prior text:=current_setting('app.uid',true);n int;begin
 u:=login_feishu_before_onboarding(p_open_id,p_name,p_email,p_union_id);
 if not u.active and exists(select 1 from person where user_id=u.id and status='pending') and nullif(btrim(p_email),'') is not null then
  select count(*) into n from hr_onboarding x join hr_application a on a.id=x.application_id join person p on p.id=x.person_id
  where x.stage='accounts' and p.user_id is null and p.status='active' and lower(btrim(a.email))=lower(btrim(p_email)) and btrim(p.name)=btrim(p_name);
  if n=1 then
   select x.* into o from hr_onboarding x join hr_application a on a.id=x.application_id join person p on p.id=x.person_id
   where x.stage='accounts' and p.user_id is null and p.status='active' and lower(btrim(a.email))=lower(btrim(p_email)) and btrim(p.name)=btrim(p_name) for update of x;
   if o.id is not null then
    perform set_config('app.uid',o.owner_id::text,true);
    perform link_person(o.person_id,u.id);
    update person set user_id=user_id where id=o.person_id;
    perform set_config('app.uid',coalesce(prior,''),true);
   end if;
  end if;
 end if;
 -- Existing matched accounts can also progress a waiting onboarding.
 if u.active then update person set user_id=user_id where user_id=u.id;end if;
 select * into u from app_user where id=u.id;return u;
end $$;
grant execute on function login_feishu(text,text,text,text) to app_api;
create view api.hr_pending_account as select u.id,u.name,u.email,p.id person_id from app_user u join person p on p.user_id=u.id where has_perm('people.manage') and p.status='pending' and not u.active and u.role='member' and (u.feishu_union_id is not null or u.feishu_open_id is not null);
grant select on api.hr_pending_account to app_api;
-- Refresh task wording through the business trigger, preserving the task guard.
create function hr_onboarding_task_label() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.object_kind='onboarding' and new.text='通知新人使用飞书登录并关联档案' then update task set title='人事 · '||new.text where id=new.task_id;end if;return new;
end $$;
create trigger hr_onboarding_task_label after update of state on hr_work_item for each row execute function hr_onboarding_task_label();
update hr_work_item set text='通知新人使用飞书登录并关联档案',state=state where object_kind='onboarding' and state='open' and object_id in(select id from hr_onboarding where stage='accounts');
