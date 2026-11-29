create or replace function hr_onboarding_action(p_id uuid,p_action text,p_data jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare o hr_onboarding;p person;uid uuid;rid uuid;dest text;begin
 if app_role() is null then raise exception '请先登录';end if;
 select * into o from hr_onboarding where id=p_id for update;
 if o.id is null or not ((has_perm('people.manage') and o.owner_id=app_uid()) or (p_action='start_dual' and exists(select 1 from person where id=o.person_id and user_id=app_uid()))) then raise exception '仅入职人事经办或当前双选本人可办理';end if;
 if o.revision is distinct from p_revision then raise exception '版本已变化，请刷新';end if;
 select * into p from person where id=o.person_id;
 if p_action='notified' and o.stage='notification' then
  update hr_application set result_announced_at=now() where id=o.application_id;dest:='accounts';
 elsif p_action='accounts' and o.stage='accounts' then
  if nullif(btrim(p_data->>'feishu_union_id'),'') is null or coalesce(p_data->>'email','') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception '请填写已实际创建的飞书union_id和新人邮箱';end if;
  if exists(select 1 from app_user where email=lower(btrim(p_data->>'email')) or feishu_union_id=btrim(p_data->>'feishu_union_id')) or exists(select 1 from person where feishu_union_id=btrim(p_data->>'feishu_union_id')) then raise exception '邮箱或飞书身份已存在，请人事先核对原档案，不能自动合并';end if;
  insert into app_user(name,email,feishu_union_id,role) values(p.name,lower(btrim(p_data->>'email')),btrim(p_data->>'feishu_union_id'),'member') returning id into uid;
  update person set user_id=uid,feishu_union_id=btrim(p_data->>'feishu_union_id') where id=p.id;dest:='profile';
 elsif p_action='start_dual' and o.stage='dual' then
  if p.kind not in('ra','ri','master') then dest:='completed';
  elsif exists(select 1 from hr_group_choice where person_id=p.id and state='accepted') then dest:='completed';
  else rid:=hr_choose_group(p.id,(p_data->>'group')::uuid,p_data->>'note');update hr_work_item set state='done' where object_kind='onboarding' and object_id=o.id and state='open';return rid;end if;
 else raise exception '请按当前入职节点办理；资料提交和合同上传须使用专门入口';end if;
 update hr_work_item set state='done' where object_kind='onboarding' and object_id=o.id and state='open';
 update hr_onboarding set stage=dest,revision=revision+1,completed_at=case when dest='completed' then now() end where id=o.id;
 if dest<>'completed' then perform hr_task(case when dest='profile' then uid else o.owner_id end,'onboarding',o.id,case dest when 'accounts' then '创建飞书账号并注册中台新人账号' when 'profile' then '完善入职个人资料' else '提交博士课题组双选' end);end if;
 insert into hr_event(object_kind,object_id,actor_id,action) values('onboarding',o.id,app_uid(),p_action);return o.id;
end $$;

create or replace function hr_decide_group(p_id uuid,p_decision text,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare o hr_onboarding;begin
 perform hr_decide_group_v1(p_id,p_decision,p_note);
 select z.* into o from hr_onboarding z join hr_group_choice c on c.person_id=z.person_id where c.id=p_id and z.stage='dual' for update of z;
 if o.id is not null then
  update hr_work_item set state='done' where object_kind='onboarding' and object_id=o.id and state='open';
  if p_decision='accepted' then update hr_onboarding set stage='completed',completed_at=now(),revision=revision+1 where id=o.id;
  else perform hr_task(o.owner_id,'onboarding',o.id,'双选未通过，请重新选择课题组');perform hr_task((select user_id from person where id=o.person_id),'onboarding',o.id,'重新选择意向博士课题组');end if;
  insert into hr_event(object_kind,object_id,actor_id,action) values('onboarding',o.id,app_uid(),'dual_'||p_decision);
 end if;
end $$;
