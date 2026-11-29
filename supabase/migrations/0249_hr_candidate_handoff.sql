-- One relationship to the upstream candidate and admission records. HR retains interview evidence.
alter table hr_talent add column candidate_id uuid unique references candidate(id);
alter table hr_application add column candidate_id uuid references candidate(id);

create function hr_open_candidate_intake(p_candidate uuid) returns uuid
language plpgsql security definer set search_path=public as $$
declare c candidate; t hr_talent; candidates uuid[]; kind_ text; id_ uuid;
begin
 perform need_perm('hr.manage');
 perform need_perm('recruit.manage');
 select * into c from candidate where id=p_candidate for update;
 if not found then raise exception '候选人不存在'; end if;
 select id into id_ from hr_talent where candidate_id=c.id;
 if found then return id_; end if;
 if c.status not in ('new','hold') then raise exception '该候选人已处理'; end if;
 kind_:=case c.apply_kind when '博士' then 'phd' when '直博' then 'phd'
   when '学硕' then 'master' when '专硕' then 'master' when '预推免' then 'master'
   when '研究助理' then 'ra' when '研究实习' then 'ri' end;
 if kind_ is null then raise exception '该申请类别请直接在招聘办理'; end if;
 if c.email is not null then
  select array_agg(id) into candidates from hr_talent
   where lower(btrim(email))=lower(btrim(c.email));
  if cardinality(candidates)>1 then raise exception '此邮箱有多条人才记录，请先核对'; end if;
  if cardinality(candidates)=1 then
   select * into t from hr_talent where id=candidates[1] for update;
   if t.candidate_id is not null or t.name is distinct from c.name or t.kind is distinct from kind_ then
    raise exception '邮箱对应的人才资料与招聘记录不一致，请先核对';
   end if;
   update hr_talent set candidate_id=c.id,revision=revision+1 where id=t.id;
   update hr_application set candidate_id=c.id,revision=revision+1 where id=t.application_id;
   return t.id;
  end if;
 end if;
 id_:=hr_talent_action('create',null,jsonb_build_object('name',c.name,'email',c.email,
  'kind',kind_,'profile',jsonb_build_object('school',c.origin,'resume_link',c.resume_link,'summary',c.pubs)),0);
 update hr_talent set candidate_id=c.id where id=id_;
 return id_;
end $$;

create function hr_inherit_candidate() returns trigger language plpgsql set search_path=public as $$
begin
 if new.talent_id is distinct from old.talent_id and new.talent_id is not null then
  select t.candidate_id into new.candidate_id from hr_talent t where t.id=new.talent_id;
 end if;
 return new;
end $$;
create trigger hr_inherit_candidate before update of talent_id on hr_application
for each row execute function hr_inherit_candidate();

create function hr_handoff_candidate(p_id uuid,p_revision int,p_resume_link text) returns uuid
language plpgsql security definer set search_path=public as $$
declare a hr_application; t hr_talent; c candidate; matches uuid[]; kind_ text; link_ text;
begin
 perform need_perm('hr.manage');
 perform need_perm('recruit.manage');
 select * into a from hr_application where id=p_id and owner_id=app_uid() for update;
 if not found or a.revision is distinct from p_revision or a.state<>'onboarding'
    or a.second_result is distinct from 'pass' then raise exception '面试尚未通过或版本已变化'; end if;
 select * into t from hr_talent where id=a.talent_id;
 if a.candidate_id is not null then return a.candidate_id; end if;
 if a.email is null or length(btrim(a.email))>120 or btrim(a.email) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then
  raise exception '请确认申请的邮箱有效'; end if;
 if length(a.candidate_name)>40 then raise exception '招聘候选人的姓名须在 40 字以内'; end if;
 kind_:=case a.kind when 'phd' then '博士' when 'master' then '专硕'
   when 'ra' then '研究助理' else '研究实习' end;
 link_:=nullif(btrim(coalesce(p_resume_link,t.profile->>'resume_link')),'');
 if link_ is not null and (link_ !~ '^https?://' or length(link_)>1000) then raise exception '简历链接须为有效的 http 或 https 地址'; end if;
 perform pg_advisory_xact_lock(hashtext(lower(btrim(a.email))));
 select array_agg(id) into matches from candidate where lower(btrim(email))=lower(btrim(a.email));
 if cardinality(matches)>1 then raise exception '招聘已有多位候选人使用此邮箱，请先核对'; end if;
 if cardinality(matches)=1 then
  select * into c from candidate where id=matches[1] for update;
  if c.name is distinct from a.candidate_name or
     (c.apply_kind<>kind_ and not ((a.kind='phd' and c.apply_kind='直博') or
       (a.kind='master' and c.apply_kind in ('学硕','预推免')))) then
   raise exception '招聘候选人的姓名或申请类别不同，请先核对';
  end if;
 else
  insert into candidate(name,email,origin,apply_kind,source,track,resume_link,created_by)
  values(a.candidate_name,btrim(a.email),left(t.profile->>'school',120),kind_,
   '人事招录',case when a.direction in ('人文','金融','医疗','认知') then a.direction end,link_,app_uid())
  returning * into c;
 end if;
 update hr_application set candidate_id=c.id,revision=revision+1 where id=a.id;
 update hr_talent set candidate_id=c.id,revision=revision+1 where id=a.talent_id and candidate_id is distinct from c.id;
 return c.id;
end $$;

alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_before_candidate_handoff;
revoke all on function hr_action_before_candidate_handoff(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid
language plpgsql security definer set search_path=public as $$
declare a hr_application; person_ uuid; onboarding_ uuid;
begin
 if p_kind<>'application' or p_action<>'onboard' then
  return hr_action_before_candidate_handoff(p_kind,p_id,p_action,p_payload,p_revision);
 end if;
 perform need_perm('hr.manage');
 select * into a from hr_application where id=p_id and owner_id=app_uid() for update;
 if not found or a.revision is distinct from p_revision or a.state<>'onboarding'
    or a.second_result is distinct from 'pass' then raise exception '当前招聘节点不能办理入职'; end if;
 select j.person_id into person_ from candidate c join admission j on j.id=c.admission_id
 where c.id=a.candidate_id and j.status='admitted';
 if person_ is null then raise exception '请先在招聘推荐加入，并在加入与考核完成建档'; end if;
 onboarding_:=hr_start_person_onboarding(person_);
 update hr_onboarding set application_id=a.id where id=onboarding_ and application_id is null;
 if not exists(select 1 from hr_onboarding where id=onboarding_ and application_id=a.id) then
  raise exception '该人员已有其他招录入职事项，请核对';
 end if;
 update hr_application set state='completed',person_id=person_,revision=revision+1 where id=a.id;
 update hr_work_item set state='done' where object_kind='application' and object_id=a.id and state='open';
 insert into hr_event(object_kind,object_id,actor_id,action) values('application',a.id,app_uid(),'onboard');
 return onboarding_;
end $$;
select expose('hr_open_candidate_intake(uuid)','hr_handoff_candidate(uuid,integer,text)','hr_action(text,uuid,text,jsonb,integer)');

create or replace view api.hr_application as
select a.* from hr_application a where hr_app_visible(a) and
 (a.talent_id is null or exists(select 1 from hr_talent t where t.id=a.talent_id and t.application_id=a.id and t.state='recruiting'));

-- Keep the upstream direct recommendation path for candidates without an HR interview.
-- Once an interview is linked, require its recorded conclusion before recommendation.
alter function offer_candidate(uuid,text,text) rename to offer_candidate_before_hr_handoff;
revoke all on function offer_candidate_before_hr_handoff(uuid,text,text) from public,app_api;
create function offer_candidate(p_id uuid,p_kind text,p_intro text) returns uuid
language plpgsql security definer set search_path=public as $$
begin
 perform need_perm('recruit.manage');
 perform 1 from candidate where id=p_id for update;
 if (exists(select 1 from hr_talent where candidate_id=p_id)
     or exists(select 1 from hr_application where candidate_id=p_id))
   and not exists(select 1 from hr_application where candidate_id=p_id
     and state='onboarding' and second_result='pass' and closed_at is null) then
  raise exception '已进入人事招录，请在二面通过后推荐加入';
 end if;
 return offer_candidate_before_hr_handoff(p_id,p_kind,p_intro);
end $$;
select expose('offer_candidate(uuid,text,text)');
