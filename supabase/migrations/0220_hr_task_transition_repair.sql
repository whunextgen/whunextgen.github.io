-- Retire legacy labels while retaining completed task history and the actual candidate progress.
update hr_work_item set state='done' where object_kind='application' and state='open' and text in('办理入职并核验原档案','宣布二面结果');
do $$ declare a hr_application;begin
 for a in select * from hr_application where state='onboarding' and second_result='pass' loop
  perform hr_task(a.owner_id,'application',a.id,'二面通过，办理入职');
 end loop;
end $$;
