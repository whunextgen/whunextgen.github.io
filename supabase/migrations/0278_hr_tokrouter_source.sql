-- Keep both API providers classified as API records during deployment.
create or replace function hr_talent_action(p_action text,p_id uuid,p_data jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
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
 if c is not null then update hr_talent set category=c,source=case when p_action='extract' and (p_data->>'provider') in ('deepseek','tokrouter') then 'api' else source end where id=rid;end if;
 return rid;end $$;
