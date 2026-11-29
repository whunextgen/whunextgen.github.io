create table hr_onboarding_material (
 onboarding_id uuid not null references hr_onboarding(id) on delete cascade,
 kind text not null check(kind in ('agreement','confidentiality')),
 filename text not null,
 sealed text not null,
 primary key(onboarding_id,kind)
);
select seal('hr_onboarding_material');

create function hr_onboarding_material_file(p_id uuid,p_kind text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare o hr_onboarding; f hr_onboarding_material;
begin
 if not hr_material_access() then raise exception '仅指定资料经办可操作'; end if;
 select * into o from hr_onboarding where id=p_id and owner_id=app_uid() for update;
 if not found then raise exception '无权操作此入职事项'; end if;
 if p_data is null then
  select * into f from hr_onboarding_material where onboarding_id=p_id and kind=p_kind;
  if not found then raise exception '尚未上传此材料'; end if;
  return jsonb_build_object('filename',f.filename,'sealed',f.sealed);
 end if;
 if o.stage<>'contract' or o.revision is distinct from (p_data->>'revision')::int then
  raise exception '入职节点或版本已变化，请刷新';
 end if;
 insert into hr_onboarding_material(onboarding_id,kind,filename,sealed)
 values(p_id,p_kind,p_data->>'filename',p_data->>'sealed')
 on conflict(onboarding_id,kind) do update set filename=excluded.filename,sealed=excluded.sealed;
 update hr_onboarding set revision=revision+1 where id=p_id;
 return jsonb_build_object('ok',true);
end $$;
select expose('hr_onboarding_material_file(uuid,text,jsonb)');

create or replace view api.hr_onboarding as
select o.id,o.application_id,o.person_id,o.owner_id,o.stage,o.revision,o.created_at,o.completed_at,
 p.name,p.kind,p.user_id,o.agreement_status,o.confidentiality_status,o.personnel_confirmed,
 (select filename from hr_onboarding_material where onboarding_id=o.id and kind='agreement') agreement_filename,
 (select filename from hr_onboarding_material where onboarding_id=o.id and kind='confidentiality') confidentiality_filename
from hr_onboarding o join person p on p.id=o.person_id
where app_role() is not null and (has_perm('people.manage') or p.user_id=app_uid());
