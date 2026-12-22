-- 指南：已同步（人事智能体补抽令牌与失败邮件办理）
alter table api_token drop constraint if exists api_token_scope_check;
alter table api_token add constraint api_token_scope_check
  check (scope in ('full','talent_ingest','mail_sync','mail_delivery','mail_recovery'));

create function create_hr_recovery_token(p_name text,p_hash text,p_tail text,p_days int) returns uuid
language plpgsql security definer set search_path=public as $$
declare token uuid;
begin
  perform need_perm('hr.manage');
  token := create_api_token(p_name,p_hash,p_tail,true,p_days);
  update api_token set scope='mail_recovery' where id=token;
  return token;
end $$;

create table hr_mail_recovery (
  mail_id uuid primary key references hr_mail on delete cascade,
  body_hash text not null,
  attachments jsonb not null default '[]',
  queued_at timestamptz not null default now(),
  attempts integer not null default 0,
  token_id uuid references api_token on delete set null,
  lease uuid unique,
  lease_until timestamptz
);
select seal('hr_mail_recovery');

create function hr_queue_mail_recovery(p_id uuid,p_body text,p_error text,p_attachments jsonb) returns boolean
language plpgsql security definer set search_path=public as $$
begin
  perform need_perm('hr.manage');
  if jsonb_typeof(p_attachments) is distinct from 'array' or jsonb_array_length(p_attachments)>5
     or length(p_attachments::text)>120000 then raise exception '补抽附件文本超限'; end if;
  perform 1 from hr_mail where id=p_id and analysis_state='pending' and body=p_body
    and length(body)-length(replace(body,chr(65533),'')) < 2 for update;
  if not found then return false; end if;
  perform hr_mail_extraction_result(p_id,left(p_error,260));
  delete from hr_mail_recovery where queued_at <= now()-interval '3 days'
    and (lease_until is null or lease_until <= now());
  insert into hr_mail_recovery(mail_id,body_hash,attachments) values(p_id,md5(p_body),p_attachments)
  on conflict (mail_id) do nothing;
  return true;
end $$;

create function hr_record_pending_mail_error(p_id uuid,p_body text,p_error text) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform need_perm('hr.manage');
  perform 1 from hr_mail where id=p_id and analysis_state='pending' and body=p_body for update;
  if found then perform hr_mail_extraction_result(p_id,p_error); end if;
end $$;
select expose('hr_record_pending_mail_error(uuid,text,text)');

create function hr_need_recovery_token(p_token uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform need_perm('hr.manage');
  if not exists(select 1 from api_token where id=p_token and user_id=app_uid() and scope='mail_recovery'
    and can_write and revoked_at is null and expires_at>now()) then raise exception '仅限邮件补抽专用令牌'; end if;
end $$;
revoke all on function hr_need_recovery_token(uuid) from public,app_api;

create function hr_read_mail_recovery(p_token uuid,p_lease uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare item jsonb;
begin
  perform hr_need_recovery_token(p_token);
  select jsonb_build_object('lease',j.lease,'subject',m.subject,'sender',m.sender,'body',m.body,
    'attachments',j.attachments,'attachments_omitted',exists(
      select 1 from hr_attachment a where a.mail_id=m.id and not exists(
        select 1 from jsonb_array_elements(j.attachments) f where f->>'id'=a.id::text
      )))
  into item
  from hr_mail_recovery j join hr_mail m on m.id=j.mail_id
  where j.token_id=p_token and j.lease=p_lease and j.lease_until>now()
    and m.analysis_state='pending' and md5(m.body)=j.body_hash;
  return item;
end $$;

create function hr_claim_mail_recovery(p_token uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare lease_ uuid;
begin
  perform hr_need_recovery_token(p_token);
  perform 1 from api_token where id=p_token for update;
  delete from hr_mail_recovery where queued_at <= now()-interval '3 days'
    and (lease_until is null or lease_until <= now());
  select lease into lease_ from hr_mail_recovery where token_id=p_token and lease_until>now();
  if found then return hr_read_mail_recovery(p_token,lease_); end if;

  update hr_mail_recovery set token_id=p_token,lease=gen_random_uuid(),lease_until=now()+interval '10 minutes',
    attempts=attempts+1
  where mail_id=(
    select j.mail_id from hr_mail_recovery j join hr_mail m on m.id=j.mail_id
    where j.attempts<2 and (j.lease_until is null or j.lease_until<=now())
      and m.analysis_state='pending' and md5(m.body)=j.body_hash
    order by j.queued_at,j.mail_id limit 1 for update of j skip locked
  ) returning lease into lease_;
  return hr_read_mail_recovery(p_token,lease_);
end $$;

create function hr_finish_mail_recovery(p_token uuid,p_lease uuid,p_result jsonb) returns text
language plpgsql security definer set search_path=public as $$
declare
  m hr_mail;
  j hr_mail_recovery;
  sources text[];
  identity_value text;
  applicant_email text;
  -- ECMAScript whitespace plus discretionary marks ignored by the extraction engine.
  ignored constant text := chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(32)||chr(160)||chr(173)
    ||chr(5760)||chr(8192)||chr(8193)||chr(8194)||chr(8195)||chr(8196)||chr(8197)||chr(8198)
    ||chr(8199)||chr(8200)||chr(8201)||chr(8202)||chr(8203)||chr(8232)||chr(8233)||chr(8239)
    ||chr(8287)||chr(8288)||chr(12288)||chr(65279);
begin
  perform hr_need_recovery_token(p_token);
  select mail.* into m from hr_mail mail join hr_mail_recovery job on mail.id=job.mail_id
    where job.lease=p_lease and job.token_id=p_token for update of mail;
  select * into j from hr_mail_recovery where mail_id=m.id and lease=p_lease
    and token_id=p_token and lease_until>now() for update;
  if not found or m.analysis_state<>'pending' or md5(m.body)<>j.body_hash then raise exception '补抽任务已过期或邮件已处理'; end if;
  if p_result is null then
    delete from hr_mail_recovery where mail_id=m.id;
    perform hr_mail_extraction_result(m.id,'智能体补抽未能核实，请人事重试或手工登记');
    return 'returned';
  end if;
  if p_result->'is_application' is distinct from 'true'::jsonb then raise exception '智能体只能补录有原文依据的申请邮件'; end if;
  if jsonb_typeof(p_result->'evidence') is distinct from 'array'
     or coalesce(p_result->>'category','') not in ('master_recommendation','ra','phd','ri','international','other')
     or coalesce(p_result->>'kind','') not in ('','ra','ri','intern','phd','master')
     or length(p_result::text)>64000 then raise exception '补抽结果结构无效'; end if;
  if jsonb_array_length(p_result->'evidence') not between 1 and 20 or exists(
    select 1 from jsonb_array_elements(p_result->'evidence') e
    where coalesce(length(btrim(e->>'field')),0) not between 1 and 80
      or coalesce(length(btrim(e->>'quote')),0) not between 1 and 2000
      or (position(e->>'quote' in m.body)=0 and position(e->>'quote' in coalesce(m.subject,''))=0 and not exists(
        select 1 from jsonb_array_elements(j.attachments) a where position(e->>'quote' in a->>'text')>0
      ))
  ) then raise exception '补抽证据必须对应原文'; end if;
  if jsonb_typeof(p_result->'profile') is distinct from 'object'
     or jsonb_typeof(p_result->'reason') is distinct from 'string'
     or length(p_result->>'reason')>2000
     or translate(p_result->>'reason',ignored,'')=''
     or coalesce(jsonb_typeof(p_result->'name'),'null') not in ('string','null')
     or coalesce(jsonb_typeof(p_result->'email'),'null') not in ('string','null')
     or coalesce(jsonb_typeof(p_result#>'{profile,school}'),'null') not in ('string','null')
     or length(p_result->>'name')>80
     or length(p_result#>>'{profile,school}')>300 then raise exception '补抽结果结构无效'; end if;

  select array[m.body] || array(select a->>'text' from jsonb_array_elements(j.attachments) a) into sources;
  foreach identity_value in array array[p_result->>'name',p_result#>>'{profile,school}'] loop
    if coalesce(identity_value,'')<>'' and (
      translate(identity_value,ignored,'')='' or not exists(
        select 1 from unnest(array[coalesce(m.subject,'')] || sources) source
        where position(translate(identity_value,ignored,'') in translate(source,ignored,''))>0
      )
    ) then raise exception '补抽姓名或院校必须对应原文'; end if;
  end loop;

  applicant_email := p_result->>'email';
  -- Forwarded mail must use a contact found in the message or its attachments.
  if applicant_email is not null and not exists(
    select 1
    from unnest(sources || case when coalesce(m.subject,'') !~* '^(fwd?|转发)[[:space:]:：]'
      then array[m.sender] else array[]::text[] end) source
    cross join lateral regexp_matches(source,'[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}','g') addr
    where lower(addr[1])=lower(applicant_email)
  ) then raise exception '补抽申请者邮箱必须对应原文'; end if;

  if hr_mail_link_candidate(m.id,applicant_email) is null then
    perform hr_talent_action('extract',null,p_result||jsonb_build_object('mail_id',m.id,'provider','agent','recommendation','uncertain'),0);
  end if;
  perform hr_mail_extraction_result(m.id,null);
  delete from hr_mail_recovery where mail_id=m.id;
  return 'submitted';
end $$;

create function hr_drop_stale_mail_recovery() returns trigger language plpgsql security definer set search_path=public as $$
begin
  delete from hr_mail_recovery where mail_id=new.id;
  return new;
end $$;
create trigger hr_drop_stale_mail_recovery after update of body,analysis_state on hr_mail
  for each row when (old.body is distinct from new.body or old.analysis_state is distinct from new.analysis_state)
  execute function hr_drop_stale_mail_recovery();
revoke all on function hr_drop_stale_mail_recovery() from public,app_api;

select expose('create_hr_recovery_token(text,text,text,int)','hr_queue_mail_recovery(uuid,text,text,jsonb)',
  'hr_claim_mail_recovery(uuid)','hr_read_mail_recovery(uuid,uuid)','hr_finish_mail_recovery(uuid,uuid,jsonb)');

create view api.hr_mail_recovery_status as
select m.id as mail_id,
  case
    when j.lease_until > now() then 'running'
    when j.queued_at > now()-interval '3 days' and j.attempts < 2 then 'queued'
    else 'review'
  end as status
from hr_mail m left join hr_mail_recovery j on j.mail_id=m.id
where has_perm('hr.manage') and m.analysis_state='pending'
  and (m.extraction_error is not null or length(m.body)-length(replace(m.body,chr(65533),'')) >= 2);
grant select on api.hr_mail_recovery_status to app_api;

-- 人工接管与补抽共用邮件状态，重复提交返回原档案。
create function hr_register_candidate_from_mail(p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare m hr_mail; candidate uuid;
begin
  perform need_perm('hr.manage');
  select * into m from hr_mail where id=p_id for update;
  if not found then raise exception '邮件不存在'; end if;
  select id into candidate from hr_talent where mail_id=m.id;
  candidate := coalesce(candidate,m.related_talent_id);
  if candidate is not null then return candidate; end if;
  if m.analysis_state <> 'pending' then raise exception '邮件已处理，请刷新'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception '人才资料无效'; end if;
  candidate := hr_talent_action('create',null,jsonb_build_object(
    'name',left(p_data->>'name',80),'email',left(p_data->>'email',320),
    'kind',p_data->>'kind','category',p_data->>'category',
    'profile',jsonb_build_object('school',left(p_data->'profile'->>'school',300),'summary',left(p_data->'profile'->>'summary',4000))
  ),0);
  update hr_talent set mail_id=m.id where id=candidate;
  update hr_mail set analysis_state='extracted',extraction_error=null where id=m.id;
  update hr_work_item set state='done' where object_kind='mail' and object_id=m.id and state='open';
  return candidate;
end $$;
select expose('hr_register_candidate_from_mail(uuid,jsonb)');
