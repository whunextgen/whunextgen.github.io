create table hr_profile(person_id uuid primary key references person,birthday date,hobbies text,research_interests text,bio text,updated_at timestamptz not null default now());
create table hr_group(id uuid primary key default gen_random_uuid(),name text not null,leader_person_id uuid not null unique references person,direction text,active boolean not null default true);
create table hr_group_choice(id uuid primary key default gen_random_uuid(),person_id uuid not null references person,group_id uuid not null references hr_group,state text not null default 'pending' check(state in('pending','accepted','rejected')),note text,decision_note text,created_at timestamptz not null default now(),decided_at timestamptz);
create unique index hr_one_group_choice on hr_group_choice(person_id) where state in ('pending','accepted');
create table hr_person_unit(id uuid primary key default gen_random_uuid(),person_id uuid not null references person,group_id uuid references hr_group,name text not null,goal text,project_id uuid references project,created_at timestamptz not null default now());
select seal('hr_profile','hr_group','hr_group_choice','hr_person_unit');
create function hr_save_profile(p_person uuid,p_data jsonb) returns void language plpgsql security definer set search_path=public as $$
begin
 if app_role() is null or not (has_perm('people.manage') or exists(select 1 from person where id=p_person and user_id=app_uid())) then raise exception '无权修改个人主页';end if;
 if length(p_data::text)>10000 then raise exception '主页内容过长';end if;
 insert into hr_profile(person_id,birthday,hobbies,research_interests,bio) values(p_person,nullif(p_data->>'birthday','')::date,left(p_data->>'hobbies',1000),left(p_data->>'research_interests',2000),left(p_data->>'bio',3000)) on conflict(person_id) do update set birthday=excluded.birthday,hobbies=excluded.hobbies,research_interests=excluded.research_interests,bio=excluded.bio,updated_at=now();
end $$;
create function hr_save_group(p_id uuid,p_name text,p_leader uuid,p_direction text) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;
begin
 perform need_perm('people.manage');
 if not exists(select 1 from person where id=p_leader and kind='phd' and status in ('active','offroll')) or nullif(btrim(p_name),'') is null then raise exception '请选择在岗博士并填写课题组名称';end if;
 if p_id is null then insert into hr_group(name,leader_person_id,direction) values(p_name,p_leader,p_direction) returning id into rid;
 else update hr_group set name=p_name,leader_person_id=p_leader,direction=p_direction where id=p_id returning id into rid;end if;return rid;
end $$;
create function hr_choose_group(p_person uuid,p_group uuid,p_note text) returns uuid language plpgsql security definer set search_path=public as $$
declare who uuid;rid uuid;
begin
 if app_role() is null or not exists(select 1 from person where id=p_person and kind in('ra','ri','master') and status in('active','offroll') and (user_id=app_uid() or has_perm('people.manage'))) then raise exception '仅RA、RI、硕士本人或人事可提交双选';end if;
 if exists(select 1 from hr_group_choice where person_id=p_person and state in('pending','accepted')) then raise exception '已有双选意向，请先核对原意向';end if;
 select p.user_id into who from hr_group g join person p on p.id=g.leader_person_id where g.id=p_group and g.active;
 if not exists(select 1 from hr_group where id=p_group and active) then raise exception '课题组不存在';end if;
 insert into hr_group_choice(person_id,group_id,note) values(p_person,p_group,left(p_note,1000)) returning id into rid;
 if who is not null then perform hr_task(who,'record',rid,'确认博士课题组双选');end if;return rid;
end $$;
create function hr_decide_group(p_id uuid,p_decision text,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare c hr_group_choice;
begin
 select * into c from hr_group_choice where id=p_id for update;
 if app_role() is null or c.id is null or not exists(select 1 from hr_group g join person p on p.id=g.leader_person_id where g.id=c.group_id and p.user_id=app_uid()) then raise exception '仅该课题组博士可确认双选';end if;
 if c.state<>'pending' or p_decision is null or p_decision not in('accepted','rejected') then raise exception '双选状态或决定无效';end if;
 update hr_group_choice set state=p_decision,decision_note=left(p_note,1000),decided_at=now() where id=p_id;
 update hr_work_item set state='done' where object_kind='record' and object_id=p_id and state='open';
end $$;
create function hr_save_unit(p_id uuid,p_person uuid,p_name text,p_goal text,p_group uuid) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;
begin
 if app_role() is null or not exists(select 1 from person where id=p_person and kind in('ra','ri','master') and (user_id=app_uid() or has_perm('people.manage'))) then raise exception '无权维护个人研究单元';end if;
 if nullif(btrim(p_name),'') is null then raise exception '请填写研究单元名称';end if;
 if p_group is not null and not exists(select 1 from hr_group_choice where person_id=p_person and group_id=p_group and state='accepted') then raise exception '只能关联已双选加入的博士课题组';end if;
 if p_id is null then insert into hr_person_unit(person_id,name,goal,group_id) values(p_person,left(p_name,200),left(p_goal,3000),p_group) returning id into rid;
 else update hr_person_unit set name=left(p_name,200),goal=left(p_goal,3000),group_id=p_group where id=p_id and person_id=p_person returning id into rid;if rid is null then raise exception '研究单元不存在';end if;end if;return rid;
end $$;
create view api.hr_directory as select p.id,p.name,p.kind,p.status,p.direction,pr.hobbies,pr.research_interests,pr.bio from person p left join hr_profile pr on pr.person_id=p.id where app_role() is not null;
create view api.hr_profile as select pr.* from hr_profile pr join person p on p.id=pr.person_id where app_role() is not null and (has_perm('people.manage') or p.user_id=app_uid());
create view api.hr_group as select g.*,p.name leader_name,p.user_id leader_user_id from hr_group g join person p on p.id=g.leader_person_id where app_role() is not null;
create view api.hr_group_choice as select c.*,g.name group_name,p.name person_name,lp.user_id leader_user_id from hr_group_choice c join hr_group g on g.id=c.group_id join person p on p.id=c.person_id join person lp on lp.id=g.leader_person_id where app_role() is not null and (has_perm('people.manage') or p.user_id=app_uid() or lp.user_id=app_uid());
create view api.hr_person_unit as select u.*,p.name person_name,g.name group_name from hr_person_unit u join person p on p.id=u.person_id left join hr_group g on g.id=u.group_id where app_role() is not null;
-- A candidate timeline exposes factual node events only to the assigned participants.
create view api.hr_timeline as select e.id,e.object_id application_id,e.action,e.created_at,u.name actor_name from hr_event e join app_user u on u.id=e.actor_id join hr_application a on a.id=e.object_id where e.object_kind='application' and hr_app_visible(a)
 union all select e.id,s.application_id,e.action,e.created_at,u.name from hr_event e join hr_score s on s.id=e.object_id join app_user u on u.id=e.actor_id join hr_application a on a.id=s.application_id where e.object_kind='score' and hr_app_visible(a)
 union all select e.id,ap.object_id,'approval_'||ap.stage||'_'||ap.state,e.created_at,u.name from hr_event e join hr_approval ap on ap.id=e.object_id join app_user u on u.id=e.actor_id join hr_application a on a.id=ap.object_id where e.object_kind='approval' and ap.object_kind='application' and hr_app_visible(a);
grant select on api.hr_directory,api.hr_profile,api.hr_group,api.hr_group_choice,api.hr_person_unit,api.hr_timeline to app_api;
select expose('hr_save_profile(uuid,jsonb)','hr_save_group(uuid,text,uuid,text)','hr_choose_group(uuid,uuid,text)','hr_decide_group(uuid,text,text)','hr_save_unit(uuid,uuid,text,text,uuid)');
