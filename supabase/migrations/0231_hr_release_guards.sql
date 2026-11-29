-- Narrow automation capability. Existing tokens retain their prior behavior.
alter table api_token add column scope text not null default 'full' check(scope in('full','talent_ingest'));
create function create_hr_ingest_token(p_name text,p_hash text,p_tail text,p_days int) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;begin
 perform need_perm('hr.manage');rid:=create_api_token(p_name,p_hash,p_tail,true,p_days);
 update api_token set scope='talent_ingest' where id=rid;return rid;
end $$;
select expose('create_hr_ingest_token(text,text,text,integer)');
-- Restrict recruitment materials to explicitly designated HR custodians when configured.
-- Bootstrap is explicit; does not grant finance accounts new HR access.
create function hr_material_access() returns boolean language sql stable security definer set search_path=public as $$
 select has_perm('people.manage') and exists(select 1 from hr_private_settings where id and custodian_id=app_uid())
$$;
create function hr_set_custodian(p_user uuid) returns void language plpgsql security definer set search_path=public as $$
begin perform need_perm('user.manage');
 if not exists(select 1 from app_user where id=p_user and active) then raise exception '请选择有效账号';end if;
 insert into hr_private_settings(id,custodian_id) values(true,p_user) on conflict(id) do update set custodian_id=excluded.custodian_id;
end $$;
select expose('hr_set_custodian(uuid)');
-- Personal plaintext is never returned by these functions. Encryption happens in the service.
create function hr_private_context(p_person uuid,p_token text) returns jsonb language plpgsql security definer set search_path=public as $$
declare pid uuid:=p_person;begin
 if p_token is not null then
 select person_id into pid from hr_personal_link where token_hash=p_token and not revoked and used_at is null and expires_at>now();
 if pid is null then raise exception '链接失效或已提交';end if;
 elsif not exists(select 1 from person p where p.id=pid and (p.user_id=app_uid() or hr_material_access())) then raise exception '无权操作资料';end if;
 return jsonb_build_object('person',pid,'submitted',exists(select 1 from hr_personal_private where person_id=pid));
end $$;
create function hr_private_link(p_person uuid,p_hash text) returns void language plpgsql security definer set search_path=public as $$
begin perform hr_private_context(p_person,null);
 if p_hash !~ '^[a-f0-9]{64}$' then raise exception '无效链接';end if;
 update hr_personal_link set revoked=true where person_id=p_person;
 insert into hr_personal_link(token_hash,person_id) values(p_hash,p_person);
end $$;
create function hr_private_submit(p_person uuid,p_token text,p_sealed text,p_identity text,p_bank text,p_profile jsonb) returns void language plpgsql security definer set search_path=public as $$
declare pid uuid;o hr_onboarding;begin
 if p_token is not null then perform 1 from hr_personal_link where token_hash=p_token for update;end if;
 pid:=(hr_private_context(p_person,p_token)->>'person')::uuid;
 if nullif(p_sealed,'') is null or p_identity !~ '^[a-f0-9]{64}$' or length(p_sealed)>100000 then raise exception '无效加密资料';end if;
 insert into hr_personal_private(person_id,sealed,identity_hmac,bank_hmac,digest_version) values(pid,p_sealed,p_identity,p_bank,'hmac-sha256-v1') on conflict(person_id) do update set sealed=excluded.sealed,identity_hmac=excluded.identity_hmac,bank_hmac=excluded.bank_hmac,digest_version=excluded.digest_version,submitted_at=now();
 insert into hr_profile(person_id,birthday,hobbies,research_interests) values(pid,(p_profile->>'birthday')::date,p_profile->>'hobbies',p_profile->>'research_interests') on conflict(person_id) do update set birthday=excluded.birthday,hobbies=excluded.hobbies,research_interests=excluded.research_interests,updated_at=now();
 update person set school=left(p_profile->>'school',300) where id=pid;
 update hr_personal_link set revoked=true,used_at=case when token_hash=p_token then now() else used_at end where person_id=pid;
 select * into o from hr_onboarding where person_id=pid and stage='profile' for update;
 if o.id is not null then
 perform set_config('app.uid',o.owner_id::text,true);
 update hr_work_item set state='done' where object_kind='onboarding' and object_id=o.id and state='open';
 update hr_onboarding set stage='contract',revision=revision+1 where id=o.id;
 perform hr_task(o.owner_id,'onboarding',o.id,'上传签署合同');end if;
end $$;
create function hr_private_contract(p_action text,p_person uuid,p_id uuid,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare o hr_onboarding;f hr_contract_file;rid uuid;begin
 if not hr_material_access() then raise exception '仅指定资料经办可操作合同';end if;
 if p_action='list' then return jsonb_build_object('files',coalesce((select jsonb_agg(jsonb_build_object('id',id,'filename',filename,'mime',mime,'created_at',created_at)) from hr_contract_file where person_id=p_person),'[]'::jsonb));
 elsif p_action='download' then
 select * into f from hr_contract_file where id=p_id;if f.id is null then raise exception '合同不存在';end if;
 insert into hr_event(object_kind,object_id,actor_id,action) values('contract',f.id,app_uid(),'download');return jsonb_build_object('filename',f.filename,'mime',f.mime,'sealed',f.sealed);
 elsif p_action='upload' then
 select * into o from hr_onboarding where id=p_id for update;
 if o.id is null or o.owner_id<>app_uid() or o.stage<>'contract' or o.revision is distinct from (p_data->>'revision')::int then raise exception '节点或版本已变化';end if;
 if nullif(p_data->>'sealed','') is null or (p_data->>'end')::date<=(p_data->>'start')::date then raise exception '合同资料无效';end if;
 insert into hr_contract_file(person_id,onboarding_id,filename,mime,sealed) values(o.person_id,o.id,p_data->>'filename','application/pdf',p_data->>'sealed') returning id into rid;
 perform hr_action('record',null,'create',jsonb_build_object('person_id',o.person_id,'kind','contract','data',jsonb_build_object('type','入职签约','signed',true,'start_on',p_data->>'start','end_on',p_data->>'end','reference','encrypted-contract:'||rid)),0);
 update hr_work_item set state='done' where object_kind='onboarding' and object_id=o.id and state='open';update hr_onboarding set stage='completed',revision=revision+1,completed_at=now() where id=o.id;
 return jsonb_build_object('ok',true);
 end if;raise exception '未知合同操作';end $$;
select expose('hr_private_context(uuid,text)','hr_private_link(uuid,text)','hr_private_submit(uuid,text,text,text,text,jsonb)','hr_private_contract(text,uuid,uuid,jsonb)');
create function hr_token_scope(p_id uuid) returns text language sql stable security definer set search_path=public as $$
 select scope from api_token where id=p_id
$$;
select expose('hr_token_scope(uuid)');

-- Reuse the existing HR role. Finance people administration does not imply recruitment access.
insert into rbac_perm(code,name,grp,scope,sort) values('hr.manage','办理人事工作流和人才资料','人员管理','global',89);
insert into rbac_role_perm(role_id,perm) select id,'hr.manage' from rbac_role where code in('hr','director');
-- Upgrade every versioned HR routine as well as its current wrapper; original finance routines are untouched.
do $upgrade$
declare r record;definition text;begin
 for r in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'hr\_%' escape '\' and p.prokind='f' loop
  definition:=pg_get_functiondef(r.oid);
  if position('''people.manage''' in definition)>0 then execute replace(definition,'''people.manage''','''hr.manage''');end if;
 end loop;
 for r in select c.oid,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='api' and c.relkind='v' and c.relname like 'hr\_%' escape '\' loop
  definition:=pg_get_viewdef(r.oid,true);
  if position('''people.manage''' in definition)>0 then execute 'create or replace view api.'||quote_ident(r.relname)||' as '||replace(definition,'''people.manage''','''hr.manage''');end if;
 end loop;
end $upgrade$;
