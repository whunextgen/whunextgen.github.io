-- Dedicated HR routing configuration uses account IDs, never a display-name permission check.
create table hr_recruit_settings(id boolean primary key default true check(id),teacher_id uuid not null references app_user,coordinator_id uuid not null references app_user);
select seal('hr_recruit_settings');
create view api.hr_recruit_settings as select * from hr_recruit_settings where has_perm('people.manage');
grant select on api.hr_recruit_settings to app_api;
create function hr_set_recruit_settings(p_teacher uuid,p_coordinator uuid) returns void language plpgsql security definer set search_path=public as $$
begin
 perform need_perm('people.manage');
 if not hr_teacher(p_teacher) then raise exception '审批账号必须关联有效在岗老师档案';end if;
 if not exists(select 1 from app_user where id=p_coordinator and active) then raise exception '请选择有效二面协调人账号';end if;
 insert into hr_recruit_settings values(true,p_teacher,p_coordinator) on conflict(id) do update set teacher_id=excluded.teacher_id,coordinator_id=excluded.coordinator_id;
end $$;
select expose('hr_set_recruit_settings(uuid,uuid)');
alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_v6;
revoke all on function hr_action_v6(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare d jsonb:=coalesce(p_payload,'{}');s hr_recruit_settings;begin
 select * into s from hr_recruit_settings;
 if p_kind='application' and p_action='create' and s.teacher_id is not null then
  d:=d||jsonb_build_object('approver_id',s.teacher_id,'second_manager_id',s.coordinator_id);
 end if;
 return hr_action_v6(p_kind,p_id,p_action,d,p_revision);
end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)');
