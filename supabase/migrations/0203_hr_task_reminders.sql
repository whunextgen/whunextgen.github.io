-- Contract reminder events are common tasks as well; original event remains the ledger.
alter table hr_reminder add column task_id uuid references task;
alter function hr_process_due() rename to hr_process_interview_due;
revoke all on function hr_process_interview_due() from public,app_api;
create function hr_process_due() returns void language plpgsql security definer set search_path=public as $$
declare r hr_reminder;who uuid;tid uuid;prior text:=current_setting('app.uid',true);a hr_application;
begin
 if app_uid() is not null then raise exception '仅服务身份可以执行定时提醒';end if;
 perform hr_process_interview_due();
 for r in select * from hr_reminder where due_on=app_today() and state='pending' and task_id is null for update skip locked loop
  select user_id into who from person where id=r.person_id;
  select owner_id into who from hr_application where person_id=r.person_id order by created_at desc limit 1;
  if who is null then select u.id into who from app_user u where u.active and user_perm(u.id,'people.manage') order by u.created_at limit 1;end if;
  if who is not null then
   perform set_config('app.uid',who::text,true);
   insert into hr_work_item(text,assignee_id,object_kind,object_id) values(case r.kind when 'join_month' then '核对入职满月合同办理' else '核对到期前一月合同安排' end,who,'record',r.record_id) returning task_id into tid;
   update hr_reminder set task_id=tid where id=r.id;
   perform set_config('app.uid','',true);
  end if;
 end loop;
 perform set_config('app.uid',coalesce(prior,''),true);
end $$;
select expose('hr_process_due()');
create function hr_reminder_task_close() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.state in ('acknowledged','cancelled') and new.task_id is not null then update hr_work_item set state='done' where task_id=new.task_id;end if;return new;
end $$;
create trigger hr_reminder_close after update of state on hr_reminder for each row execute function hr_reminder_task_close();
revoke all on function hr_reminder_task_close() from public;
