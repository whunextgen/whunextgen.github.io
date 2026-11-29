alter table hr_onboarding add column agreement_status text not null default 'pending' check(agreement_status in('pending','signed')), add column confidentiality_status text not null default 'pending' check(confidentiality_status in('pending','signed')), add column personnel_confirmed boolean not null default false;
create function hr_onboarding_confirm_materials(p_id uuid,p_agreement text,p_confidentiality text,p_personnel boolean,p_revision int) returns void language plpgsql security definer set search_path=public as $$
declare o hr_onboarding;
begin
 perform need_perm('hr.manage'); select * into o from hr_onboarding where id=p_id for update;
 if o.id is null or o.owner_id<>app_uid() then raise exception '仅入职人事可确认材料'; end if;
 if o.revision is distinct from p_revision or o.stage<>'contract' then raise exception '入职节点已变化，请刷新'; end if;
 if p_agreement not in('pending','signed') or p_confidentiality not in('pending','signed') then raise exception '材料状态无效'; end if;
 update hr_onboarding set agreement_status=p_agreement,confidentiality_status=p_confidentiality,personnel_confirmed=coalesce(p_personnel,false),revision=revision+1 where id=p_id;
end $$;
select expose('hr_onboarding_confirm_materials(uuid,text,text,boolean,integer)');
