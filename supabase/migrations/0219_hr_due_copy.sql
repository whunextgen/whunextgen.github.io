create or replace function hr_process_due() returns void language plpgsql security definer set search_path=public as $$
declare a hr_application;who uuid;begin
 if app_uid() is not null then raise exception '仅服务身份可以执行定时提醒';end if;
 perform hr_process_due_v3();
 update hr_work_item w set state='done' from hr_application z where w.object_kind='application' and w.object_id=z.id and w.text='初面开始提醒' and w.state='open' and (z.confirmed_end<=now() or z.state not in('scheduled','scoring','first_approval'));
 for a in select * from hr_application where state in('scheduled','scoring','first_approval') and confirmed_start<=now() and confirmed_end>now() and not start_reminded for update skip locked loop
  perform set_config('app.uid',a.owner_id::text,true);
  foreach who in array array[a.judge1_id,a.judge2_id,a.owner_id] loop perform hr_task(who,'application',a.id,'初面开始提醒');end loop;
  update hr_application set start_reminded=true where id=a.id;
 end loop;
 perform set_config('app.uid','',true);
 for a in select * from hr_application where state='second' and second_start<=now() and not second_reminded for update skip locked loop
  perform set_config('app.uid',a.owner_id::text,true);
  foreach who in array array[a.approver_id,a.second_manager_id,a.owner_id] loop perform notify_user(who,'二面时间已到，请在线参加面试。二面负责人或人事确认结束后，将派发结果任务。');end loop;
  update hr_application set second_reminded=true where id=a.id;
 end loop;
 perform set_config('app.uid','',true);
end $$;
