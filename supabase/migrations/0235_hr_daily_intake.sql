-- Local HR integration branch. Renumber against the target before publication.
alter table hr_talent add column category text not null default 'other' check(category in('master_recommendation','ra','phd','ri','international','other'));
update hr_talent set category=case kind when 'master' then 'master_recommendation' when 'intern' then 'ri' when 'ri' then 'ri' when 'ra' then 'ra' when 'phd' then 'phd' else 'other' end;
alter table hr_talent drop constraint hr_talent_source_check;
alter table hr_talent add constraint hr_talent_source_check check(source in('manual','agent','import','api'));
alter function hr_talent_action(text,uuid,jsonb,integer) rename to hr_talent_action_before_daily;
revoke all on function hr_talent_action_before_daily(text,uuid,jsonb,integer) from public,app_api;
create function hr_talent_action(p_action text,p_id uuid,p_data jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;c text;previous_category text;k text:=nullif(p_data->>'kind','');d jsonb:=p_data;begin
 perform need_perm('hr.manage');
 if p_action='extract' then select id into rid from hr_talent where mail_id=(p_data->>'mail_id')::uuid;if rid is not null then return rid;end if;end if;
 if p_action='save' then select category into previous_category from hr_talent where id=p_id;end if;
 if p_action in('create','extract','save') then
 c:=coalesce(nullif(p_data->>'category',''),previous_category,case k when 'master' then 'master_recommendation' when 'intern' then 'ri' when 'ri' then 'ri' when 'ra' then 'ra' when 'phd' then 'phd' else 'other' end);
 if c not in('master_recommendation','ra','phd','ri','international','other') then raise exception '申请分类无效';end if;
 if k is null then k:=case c when 'master_recommendation' then 'master' when 'ra' then 'ra' when 'phd' then 'phd' when 'ri' then 'ri' end;d:=d||jsonb_build_object('kind',k);end if;
 end if;
 rid:=hr_talent_action_before_daily(p_action,p_id,d,p_revision);
 if c is not null then update hr_talent set category=c,source=case when p_action='extract' and p_data->>'provider'='deepseek' then 'api' else source end where id=rid;end if;
 return rid;end $$;
select expose('hr_talent_action(text,uuid,jsonb,integer)');
create or replace view api.hr_talent as select t.id,t.mail_id,t.name,t.email,t.kind,t.source,t.profile,t.recommendation,t.reason,t.evidence,t.model,t.state,t.owner_id,t.application_id,t.revision,t.created_at,t.updated_at,m.subject,m.body mail_body,m.sender,t.category from hr_talent t left join hr_mail m on m.id=t.mail_id where has_perm('hr.manage');
alter table hr_mail add column extraction_error text,add column extraction_attempts int not null default 0;
create or replace view api.hr_mail as select * from hr_mail where has_perm('hr.manage');
create or replace view api.hr_mail_pending as select * from hr_mail where has_perm('hr.manage') and analysis_state='pending';
-- A row lock and expiring lease prevent overlapping runners. Success is persisted across restarts.
create table hr_mail_job(id text primary key check(id in('sync','extract')),requested_at timestamptz,last_started_at timestamptz,last_finished_at timestamptz,last_success_day date,lease uuid,lease_until timestamptz,state text not null default 'idle',result jsonb not null default '{}');
select seal('hr_mail_job');
insert into hr_mail_job(id) values('sync'),('extract');
create view api.hr_mail_job as select id,requested_at,last_started_at,last_finished_at,last_success_day,state,result,'Asia/Shanghai'::text timezone,'09:00'::text daily_time from hr_mail_job where has_perm('hr.manage');
grant select on api.hr_mail_job to app_api;
create function hr_queue_mail_job(p_kind text) returns void language plpgsql security definer set search_path=public as $$
begin perform need_perm('hr.manage');if p_kind not in('sync','extract') then raise exception '任务类型无效';end if;
 update hr_mail_job set requested_at=now() where id=p_kind;
end $$;
create function hr_claim_mail_job(p_kind text,p_automatic boolean) returns jsonb language plpgsql security definer set search_path=public as $$
declare j hr_mail_job;now_ timestamp:=(now() at time zone 'Asia/Shanghai');token uuid:=gen_random_uuid();due boolean;begin
 perform need_perm('hr.manage');select * into j from hr_mail_job where id=p_kind for update;
 if j.id is null then raise exception '任务类型无效';end if;
 if j.lease_until>now() then return null;end if;
 due:=j.requested_at is not null or (p_automatic and case when p_kind='sync' then now_::time>='09:00' and j.last_success_day is distinct from now_::date and (j.last_started_at is null or j.last_started_at<now()-interval '15 minutes') else exists(select 1 from hr_mail where analysis_state='pending' and extraction_error is null) end);
 if not due then return null;end if;
 update hr_mail_job set requested_at=null,last_started_at=now(),lease=token,lease_until=now()+interval '10 minutes',state='running',result='{}' where id=p_kind;
 return jsonb_build_object('id',p_kind,'lease',token);
end $$;
create function hr_finish_mail_job(p_kind text,p_lease uuid,p_ok boolean,p_result jsonb) returns void language plpgsql security definer set search_path=public as $$
begin perform need_perm('hr.manage');
 update hr_mail_job set state=case when p_ok then 'succeeded' else 'failed' end,result=p_result,last_finished_at=now(),last_success_day=case when p_ok then (now() at time zone 'Asia/Shanghai')::date else last_success_day end,lease=null,lease_until=null where id=p_kind and lease=p_lease;
 if not found then raise exception '任务租约已失效';end if;
end $$;
create function hr_mail_extraction_result(p_id uuid,p_error text) returns void language plpgsql security definer set search_path=public as $$
begin perform need_perm('hr.manage');update hr_mail set extraction_attempts=extraction_attempts+1,extraction_error=left(p_error,300) where id=p_id;end $$;
create function hr_retry_mail_extraction(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
begin perform need_perm('hr.manage');update hr_mail set extraction_error=null,analysis_state='pending' where id=p_id and analysis_state in('pending','ignored') and not exists(select 1 from hr_talent where mail_id=p_id);perform hr_queue_mail_job('extract');end $$;
select expose('hr_queue_mail_job(text)','hr_claim_mail_job(text,boolean)','hr_finish_mail_job(text,uuid,boolean,jsonb)','hr_mail_extraction_result(uuid,text)','hr_retry_mail_extraction(uuid)');
create table hr_mail_runner_state(id boolean primary key default true check(id),sync_enabled boolean not null,extract_enabled boolean not null,seen_at timestamptz not null);
select seal('hr_mail_runner_state');
create view api.hr_mail_runner_state as select sync_enabled,extract_enabled,seen_at from hr_mail_runner_state where has_perm('hr.manage');
grant select on api.hr_mail_runner_state to app_api;
create function hr_mail_runner_heartbeat(p_sync boolean,p_extract boolean) returns void language plpgsql security definer set search_path=public as $$
begin perform need_perm('hr.manage');insert into hr_mail_runner_state values(true,p_sync,p_extract,now()) on conflict(id) do update set sync_enabled=excluded.sync_enabled,extract_enabled=excluded.extract_enabled,seen_at=now();end $$;
select expose('hr_mail_runner_heartbeat(boolean,boolean)');
