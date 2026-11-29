create table hr_mail(id uuid primary key default gen_random_uuid(),message_key text not null unique,sender text not null,subject text not null,body text not null,received_at timestamptz not null default now(),application_id uuid references hr_application,owner_id uuid not null references app_user);
select seal('hr_mail');
create function hr_import_mail(p_key text,p_sender text,p_subject text,p_body text) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;begin
 perform need_perm('people.manage');
 if nullif(btrim(p_key),'') is null or length(p_body)>100000 then raise exception '邮件标识为空或正文过长';end if;
 insert into hr_mail(message_key,sender,subject,body,owner_id) values(p_key,left(p_sender,1000),left(p_subject,1000),p_body,app_uid()) on conflict(message_key) do nothing returning id into rid;
 if rid is not null then perform hr_task(app_uid(),'mail',rid,'核对新邮件并登记招聘申请');end if;return rid;
end $$;
create function hr_register_mail(p_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare m hr_mail;rid uuid;begin
 perform need_perm('people.manage');select * into m from hr_mail where id=p_id for update;
 if m.id is null or m.application_id is not null then raise exception '邮件不存在或已登记申请';end if;
 rid:=hr_action('application',null,'create',p_payload,0);
 update hr_mail set application_id=rid where id=p_id;
 update hr_work_item set state='done' where object_kind='mail' and object_id=p_id and state='open';return rid;
end $$;
create view api.hr_mail as select * from hr_mail where has_perm('people.manage');
grant select on api.hr_mail to app_api;
select expose('hr_import_mail(text,text,text,text)','hr_register_mail(uuid,jsonb)');
