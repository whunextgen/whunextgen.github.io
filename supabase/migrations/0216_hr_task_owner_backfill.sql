create or replace function hr_fix_task_owner() returns trigger language plpgsql security definer set search_path=public as $$
declare origin uuid;begin
 if new.object_kind='application' then select owner_id into origin from hr_application where id=new.object_id;
 elsif new.object_kind='exit' then select owner_id into origin from hr_exit where id=new.object_id;end if;
 if origin is not null then update task set created_by=origin where id=new.task_id and created_by<>origin;end if;
 return new;
end $$;
update hr_work_item set state=state where object_kind in('application','exit');
