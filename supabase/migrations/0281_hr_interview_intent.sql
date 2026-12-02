alter table hr_recruit_settings add column intent_trial boolean not null default false;
alter table hr_application add column interview_intent text check (interview_intent in ('lead','learn'));

create or replace view api.hr_recruit_settings as
select * from hr_recruit_settings where has_perm('people.manage');

create function hr_set_intent_trial(p_enabled boolean) returns void language plpgsql
security definer set search_path=public as $$
begin
 perform need_perm('people.manage');
 update hr_recruit_settings set intent_trial=p_enabled where id;
 if not found then raise exception '请先配置招录办理账号'; end if;
end $$;

create function hr_interviewer_rank(p_code text,p_intent text)
returns table(user_id uuid,priority integer) language sql stable security definer set search_path=public as $$
 select u.id,case when p.kind='master' then 0 else 1 end
 from person p join app_user u on p.user_id=u.id
 where u.active and p.status in ('active','offroll')
 and (p.kind='phd' or (p_intent='learn' and p.kind='master'))
 and ((p_code is null and p.kind='phd') or
      exists(select 1 from hr_interviewer_direction e where e.direction_code=p_code and e.user_id=u.id) or
      (p.kind='phd' and exists(select 1 from hr_direction d where d.code=p_code and u.id in(d.judge1_id,d.judge2_id))))
$$;

create function hr_balanced_pair(p_code text,p_intent text,p_application uuid) returns uuid[]
language plpgsql security definer set search_path=public as $$
declare pair uuid[];
begin
 perform pg_advisory_xact_lock(hashtext('hr_balanced_assignment'));
 select array_agg(user_id order by priority,burden,last_at,user_id) into pair
 from (
  select r.user_id,r.priority,count(h.id) burden,
         coalesce(max(h.assigned_at),'-infinity'::timestamptz) last_at
  from hr_interviewer_rank(p_code,p_intent) r
  left join hr_interview_assignment h on h.user_id=r.user_id
  where not exists(select 1 from hr_interview_refusal x where x.application_id=p_application and x.user_id=r.user_id)
  group by r.user_id,r.priority
  order by r.priority,
   exists(select 1 from hr_interview_volunteer v where v.application_id=p_application and v.user_id=r.user_id) desc,
   burden,last_at,r.user_id limit 2
 ) eligible;
 return coalesce(pair,array[]::uuid[]);
end $$;

create or replace function hr_set_interviewer(p_user uuid,p_direction text,p_enabled boolean) returns void
language plpgsql security definer set search_path=public as $$
declare pending record;
begin
 perform need_perm('people.manage');
 if p_enabled then
  if not exists(select 1 from person p join app_user u on p.user_id=u.id
   where u.id=p_user and u.active and p.kind in ('phd','master') and p.status in ('active','offroll')) then
   raise exception '请选择有启用账号的在岗博士或硕士';
  end if;
  insert into hr_interviewer_direction values(p_user,p_direction) on conflict do nothing;
  for pending in select id,interview_intent from hr_application
   where state='direction_pending' and direction_code=p_direction and interview_intent is null
   order by created_at,id for update skip locked
  loop
   if (select count(*) from hr_interviewer_rank(p_direction,pending.interview_intent) r
       where not exists(select 1 from hr_interview_refusal x where x.application_id=pending.id and x.user_id=r.user_id))>=2 then
    perform hr_dispatch_direction(pending.id);
   end if;
  end loop;
 else
  delete from hr_interviewer_direction where user_id=p_user and direction_code=p_direction;
  update hr_direction set judge1_id=null where code=p_direction and judge1_id=p_user;
  update hr_direction set judge2_id=null where code=p_direction and judge2_id=p_user;
 end if;
end $$;

create or replace view api.hr_interview_load as
select u.id,u.name,count(h.id)::int assignments,max(h.assigned_at) last_assigned_at
from app_user u join person p on p.user_id=u.id
left join hr_interview_assignment h on h.user_id=u.id
where has_perm('people.manage') and p.kind in ('phd','master') and u.active
group by u.id,u.name;

alter function hr_public_form(text) rename to hr_public_form_before_intent;
revoke all on function hr_public_form_before_intent(text) from public,app_api;
create function hr_public_form(p_token text) returns jsonb language sql stable
security definer set search_path=public as $$
 select hr_public_form_before_intent(p_token) ||
        jsonb_build_object('intent_required',coalesce((select intent_trial from hr_recruit_settings where id),false))
$$;

create function hr_public_submit(p_token text,p_slots jsonb,p_note text,p_direction text,p_intent text)
returns void language plpgsql security definer set search_path=public as $$
declare collection hr_collection;
begin
 perform hr_public_form(p_token);
 select * into collection from hr_collection where token_hash=md5(p_token) for update;
 if collection.id is null or collection.revoked or collection.submitted_at is not null then
  raise exception '链接失效或已提交';
 end if;
 if (select intent_trial from hr_recruit_settings where id) then
  if p_intent is null or p_intent not in ('learn','lead') then raise exception '请选择进组后的目标'; end if;
  update hr_application set interview_intent=p_intent
  where id=collection.application_id;
 end if;
 perform hr_public_submit(p_token,p_slots,p_note,p_direction);
end $$;

create table hr_interview_volunteer (
 application_id uuid not null references hr_application,
 user_id uuid not null references app_user,
 requested_at timestamptz not null default now(),
 awarded_at timestamptz,
 primary key(application_id,user_id)
);
select seal('hr_interview_volunteer');

create table hr_interview_refusal (
 application_id uuid not null references hr_application,
 user_id uuid not null references app_user,
 term text,
 reason text not null check(reason in ('card','conflict','no_time')),
 created_at timestamptz not null default now(),
 primary key(application_id,user_id)
);
select seal('hr_interview_refusal');

create view api.hr_interview_refusal_balance as
select 3-count(*)::int remaining from hr_interview_refusal
where user_id=app_uid() and term=council_term(app_today())
having app_uid() is not null;
grant select on api.hr_interview_refusal_balance to app_api;

revoke all on function hr_balanced_pair(text,text,uuid),hr_interviewer_rank(text,text) from public,app_api;
select expose('hr_set_intent_trial(boolean)','hr_public_form(text)','hr_public_submit(text,jsonb,text,text,text)');

create or replace function hr_dispatch_direction(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare a hr_application;pair uuid[];begin
 perform need_perm('people.manage');select * into a from hr_application where id=p_id for update;
 if a.id is null or a.state<>'direction_pending' then raise exception '当前状态不是方向待分派';end if;
 pair:=hr_balanced_pair(a.direction_code,a.interview_intent,a.id);if cardinality(pair)<2 then raise exception '此方向暂时凑不齐两位合资格面试官';end if;
 update hr_application set judge1_id=pair[1],judge2_id=pair[2],state='judge1',revision=revision+1 where id=p_id;
 insert into hr_interview_assignment(application_id,user_id,position) values(p_id,pair[1],1),(p_id,pair[2],2);
 update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
 perform hr_task(pair[1],'application',p_id,case when a.interview_intent is null then '博士一按方向选择可用时段' else '第一位面试官按方向选择可用时段' end);
 insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',p_id,app_uid(),'direction_dispatch','按方向资格及累计指派次数均衡分配');
end $$;
create or replace function hr_public_submit_before_talent(p_token text,p_slots jsonb,p_note text,p_direction text) returns void language plpgsql security definer set search_path=public as $$
declare c hr_collection;a hr_application;d hr_direction;prior text:=current_setting('app.uid',true);b timestamptz;e timestamptz;s jsonb;ready boolean;pair uuid[];begin
 perform hr_public_form(p_token);
 select * into c from hr_collection where token_hash=md5(p_token) for update;
 if c.revoked or c.submitted_at is not null then raise exception '链接失效或已提交';end if;
 select * into a from hr_application where id=c.application_id for update;
 if (select intent_trial from hr_recruit_settings where id) and a.interview_intent is null then
  raise exception '请选择进组后的目标';
 end if;
 select * into d from hr_direction where code=p_direction;
 if d.code is null then raise exception '请选择一个面试方向';end if;
 if p_slots is null or jsonb_typeof(p_slots)<>'array' or jsonb_array_length(p_slots)=0 or jsonb_array_length(p_slots)>400 or length(coalesce(p_note,''))>1000 then raise exception '请选择时段，备注不超过1000字';end if;
 for s in select value from jsonb_array_elements(p_slots) loop
 b:=(s->>'start')::timestamptz;e:=(s->>'end')::timestamptz;
 if b is null or e is null or b<now() or e-b<make_interval(mins=>a.duration) or (b at time zone 'Asia/Shanghai')::date<a.collection_on or (e at time zone 'Asia/Shanghai')::date>a.collection_on+9 then raise exception '时段超出收集窗口、已过期或不足面试时长';end if;
 end loop;
 if a.interview_intent is null then
  pair:=hr_balanced_pair(d.code,a.interview_intent,a.id);
  ready:=cardinality(pair)=2;
 else
  ready:=false;
 end if;
 update hr_work_item set state='done' where object_kind='application' and object_id=a.id and state='open';
 update hr_application set direction_code=d.code,direction=d.name,judge1_id=case when ready then pair[1] else judge1_id end,judge2_id=case when ready then pair[2] else judge2_id end,slots=p_slots,first_slots='[]',second_slots='[]',confirmed_start=null,confirmed_end=null,candidate_note=p_note,state=case when ready then 'judge1' else 'direction_pending' end,revision=revision+1,score_reminded=false where id=a.id;
 perform set_config('app.uid',a.owner_id::text,true);
 if ready then insert into hr_interview_assignment(application_id,user_id,position) values(a.id,pair[1],1),(a.id,pair[2],2);perform hr_task(pair[1],'application',a.id,'博士一按方向选择可用时段');
 else perform hr_task(a.owner_id,'application',a.id,'配置面试官并分派');end if;
 insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',a.id,a.owner_id,'candidate_form','候选人通过专用收集链接提交时段与方向：'||d.name);
 perform set_config('app.uid',coalesce(prior,''),true);
 update hr_collection set submitted_at=now() where id=c.id;
end $$;

alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_before_intent;
revoke all on function hr_action_before_intent(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid
language plpgsql security definer set search_path=public as $$
declare a hr_application; replacement uuid; position_ int; term_ text; intent text;
begin
 if p_kind='application' and p_action in ('collect','replace_interviewer','refuse_interview','request_replacement','recuse_interview','insufficient_interviewers') then
  select * into a from hr_application where id=p_id for update;
  if not found or not hr_app_visible(a) or a.revision is distinct from p_revision then
   raise exception '无权办理或版本已变化，请刷新';
  end if;
  if p_action='collect' and p_payload ? 'direction' and (select intent_trial from hr_recruit_settings where id) then
   perform need_perm('people.manage');
   intent:=p_payload->>'intent';
   if intent is null or intent not in ('lead','learn') then raise exception '请补录进组目标'; end if;
   update hr_application set interview_intent=intent where id=p_id;
  elsif p_action='replace_interviewer' then
   perform need_perm('people.manage');
   if a.state<>'replacement_pending' then raise exception '没有待处理的更换申请'; end if;
   replacement:=(p_payload->>'judge_id')::uuid;
   if replacement is null or replacement in (a.judge1_id,a.judge2_id) or not exists(
    select 1 from hr_interviewer_rank(a.direction_code,a.interview_intent) where user_id=replacement
   ) or exists(select 1 from hr_interview_refusal where application_id=p_id and user_id=replacement) then
    raise exception '请选择另一位符合方向资格的面试官';
   end if;
   position_:=case a.replacement_stage when 'judge1' then 1 else 2 end;
   update hr_application set judge1_id=case when position_=1 then replacement else judge1_id end,
    judge2_id=case when position_=2 then replacement else judge2_id end,
    first_slots=case when position_=1 then '[]'::jsonb else first_slots end,
    second_slots='[]',state=a.replacement_stage,replacement_stage=null,revision=revision+1 where id=p_id;
   insert into hr_interview_assignment(application_id,user_id,position) values(p_id,replacement,position_);
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(replacement,'application',p_id,case position_ when 1 then '第一位面试官选择可用时段' else '第二位面试官选择交集时段' end);
   insert into hr_event(object_kind,object_id,actor_id,action,note)
   values('application',p_id,app_uid(),p_action,p_payload::text);
   return p_id;
  elsif p_action in ('refuse_interview','recuse_interview','request_replacement') and a.interview_intent is not null then
   if a.interview_intent is null or not coalesce(
    (a.state='judge1' and a.judge1_id=app_uid()) or (a.state='judge2' and a.judge2_id=app_uid()),false
   ) then raise exception '仅当前获指派的面试官可使用拒绝卡'; end if;
   if p_action='refuse_interview' then
    term_:=council_term(app_today());
    perform pg_advisory_xact_lock(hashtext('hr_interview_refusal'),hashtext(app_uid()::text));
    if (select count(*) from hr_interview_refusal where user_id=app_uid() and term=term_)>=3 then
     raise exception '本学期三张拒绝卡均已用完';
    end if;
   end if;
   insert into hr_interview_refusal(application_id,user_id,term,reason)
   values(p_id,app_uid(),term_,case p_action when 'refuse_interview' then 'card' when 'recuse_interview' then 'conflict' else 'no_time' end);
   perform hr_action_before_intent(p_kind,p_id,'request_replacement',p_payload,p_revision);
   if p_action<>'request_replacement' then
    insert into hr_event(object_kind,object_id,actor_id,action)
    values('application',p_id,app_uid(),p_action);
   end if;
   return p_id;
  elsif p_action='insufficient_interviewers' then
   if a.interview_intent is null or a.state not in ('direction_pending','replacement_pending') then
    raise exception '当前申请不可因面试官不足办结';
   end if;
   if a.state='replacement_pending' and exists(select 1 from hr_interviewer_rank(a.direction_code,a.interview_intent) r
    where r.user_id is distinct from a.judge1_id and r.user_id is distinct from a.judge2_id
    and not exists(select 1 from hr_interview_refusal x where x.application_id=p_id and x.user_id=r.user_id)) then
    raise exception '仍有合资格的替补面试官，请先处理改派';
   end if;
   if a.state='direction_pending' and cardinality(hr_balanced_pair(a.direction_code,a.interview_intent,a.id))=2 then
    raise exception '仍可凑齐两位合资格的面试官，请先指派';
   end if;
   perform hr_close_interview(p_id,p_revision,'无法凑齐两位合资格面试官，简历拒绝');
   update hr_talent set state='declined',revision=revision+1,updated_at=now() where id=a.talent_id;
   insert into hr_event(object_kind,object_id,actor_id,action)
   values('application',p_id,app_uid(),p_action);
   return p_id;
  end if;
 end if;
 return hr_action_before_intent(p_kind,p_id,p_action,p_payload,p_revision);
end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)');

create view api.hr_replacement_option as
select a.id application_id,u.id,u.name,p.kind,r.priority,exists(select 1 from hr_interview_volunteer v where v.application_id=a.id and v.user_id=u.id) volunteered
from hr_application a
cross join lateral hr_interviewer_rank(a.direction_code,a.interview_intent) r
join app_user u on u.id=r.user_id join person p on p.user_id=u.id
where has_perm('people.manage') and a.state='replacement_pending'
and u.id is distinct from a.judge1_id and u.id is distinct from a.judge2_id
and not exists(select 1 from hr_interview_refusal x where x.application_id=a.id and x.user_id=u.id);
grant select on api.hr_replacement_option to app_api;

create or replace view api.hr_application as
select a.* from hr_application a where hr_app_visible(a) and
 (a.talent_id is null or exists(select 1 from hr_talent t where t.id=a.talent_id
  and t.application_id=a.id and (t.state='recruiting' or (a.closed_at is not null and t.state='declined'))));

create view api.hr_interview_opportunity as
select a.id application_id,a.direction,a.interview_intent,a.state,
 exists(select 1 from hr_interview_volunteer v where v.application_id=a.id and v.user_id=app_uid()) volunteered
from hr_application a
where a.interview_intent is not null and a.state in ('direction_pending','replacement_pending')
and exists(select 1 from hr_interviewer_rank(a.direction_code,a.interview_intent) r where r.user_id=app_uid())
and app_uid() is distinct from a.judge1_id and app_uid() is distinct from a.judge2_id
and not exists(select 1 from hr_interview_refusal x where x.application_id=a.id and x.user_id=app_uid());
grant select on api.hr_interview_opportunity to app_api;

create function hr_volunteer_interview(p_id uuid) returns void language plpgsql
security definer set search_path=public as $$
declare owner uuid;
begin
 select owner_id into owner from hr_application where id=p_id for update;
 if not found or not exists(select 1 from api.hr_interview_opportunity where application_id=p_id) then
  raise exception '此面试已完成指派，或你未配置该方向的面试资格';
 end if;
 insert into hr_interview_volunteer(application_id,user_id) values(p_id,app_uid()) on conflict do nothing;
 if found then
  perform notify_user(owner,'有合资格成员主动申请担任初面面试官。请前往招录管理查看。');
  insert into hr_event(object_kind,object_id,actor_id,action)
  values('application',p_id,app_uid(),'volunteer_interview');
 end if;
end $$;
select expose('hr_volunteer_interview(uuid)');

create function hr_credit_volunteer_interview() returns trigger language plpgsql
security definer set search_path=public as $$
begin
 if exists(select 1 from hr_application a where a.id=new.application_id
  and new.judge_id in (a.judge1_id,a.judge2_id) and a.interview_intent is not null
  and a.confirmed_end<=now() and a.closed_at is null) then
  update hr_interview_volunteer set awarded_at=now() where application_id=new.application_id
   and user_id=new.judge_id and awarded_at is null;
 end if;
 return new;
end $$;
revoke all on function hr_credit_volunteer_interview() from public,app_api;
create trigger hr_credit_volunteer_interview after insert or update on hr_score
for each row execute function hr_credit_volunteer_interview();

create or replace view api.person_attr as
  select u.id as user_id, u.name as user_name,
         coalesce((select sum(coins) from nominal_entry where user_id = u.id and axis = 'li'), 0) as a_li,
         coalesce((select sum(coins) from nominal_entry where user_id = u.id and axis = 'ju'), 0) as a_ju,
         coalesce((select sum(coins) from nominal_entry where user_id = u.id and axis = 'ti'), 0) as a_ti,
         coalesce((select sum(coins) from nominal_entry where user_id = u.id and axis = 'yong'), 0) as a_yong,
         -- 元：所带的人每回应一条记 16，通过考核记 40；收到的嘉许每次 4
         ((select count(*) from nominal_entry e where first_mentor(e.user_id) = u.id) * 16
          + (select count(*) from assessment a where a.mentor_id = u.id and a.status = 'passed') * 40
          + (select count(*) from praise where to_user = u.id and virtue = 'yuan') * 4
          + (select count(*) from hr_interview_volunteer v where v.user_id=u.id and v.awarded_at is not null))::int as d_yuan,
         -- 亨：本人负责的研究单元展示快照、主持讨论、中心负责人确认的组织主持，每次 16；嘉许每次 4
         (((select count(*) from snapshot_pitch x join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id where x.status = 'closed' and p.owner_id = u.id)
          + (select count(*) from snapshot_pitch x where x.status = 'closed' and x.closed_by = u.id)
          + (select count(*) from merit m where m.user_id = u.id and m.virtue = 'heng')) * 16
          + (select count(*) from praise where to_user = u.id and virtue = 'heng') * 4)::int as d_heng,
         -- 利：给别人的快照提出质疑每条 4；回应别的研究单元的质疑按所得名义币；审阅意见被采纳每次 4；公共事务每项 16；嘉许每次 4
         ((select count(*) from query q join project p on p.id = q.project_id where q.raised_by = u.id and p.owner_id is distinct from u.id and not is_on_project(p.id, u.id)) * 4
          + coalesce((select sum(e.coins) from nominal_entry e join project p on p.id = e.project_id where e.user_id = u.id and p.owner_id is distinct from u.id and not is_on_project(p.id, u.id)), 0)
          + (select count(*) from review_note where author_id = u.id and adopted_at is not null) * 4
          + (select count(*) from merit m where m.user_id = u.id and m.virtue = 'li') * 16
          + (select count(*) from praise where to_user = u.id and virtue = 'li') * 4)::numeric as d_li,
         -- 贞：每完成一期记 10，连续每多一期多计一成；当日修订每日 1；嘉许每次 4
         (coalesce((select sum(zhen) from daily_streak(u.id)), 0) * 10
          + (select count(*) from daily_rev where user_id = u.id)
          + (select count(*) from praise where to_user = u.id and virtue = 'zhen') * 4) as d_zhen,
         coalesce((select streak from daily_streak(u.id) order by period_start desc limit 1), 0) as streak,
         (select t.name from title_rule t where title_earned(u.id, t.code) order by t.seq desc limit 1) as title
  from app_user u where u.active and app_role() is not null and exists (select 1 from person pr where pr.user_id = u.id and pr.status in ('active','offroll'));

create or replace view api.hr_navigation as
select n.manage,n.recruit,n.onboarding,n.personnel,n.exits,
 n.manage or has_perm('hr.manage') or exists(
   select 1 from hr_recruit_settings where app_uid() in(teacher_id,coordinator_id)
 ) or exists(
   select 1 from hr_application where app_uid() in(judge1_id,judge2_id,approver_id,second_manager_id)
 ) or exists(
   select 1 from person where user_id=app_uid() and kind='phd'
 ) as calendar
from (
 select has_perm('hr.manage') manage,
 has_perm('hr.manage') or exists(select 1 from api.hr_interview_opportunity)
  or exists(select 1 from hr_work_item where assignee_id=app_uid() and state='open' and object_kind='application') recruit,
 has_perm('hr.manage') or exists(select 1 from hr_onboarding o join person p on p.id=o.person_id where p.user_id=app_uid() and o.stage<>'completed') onboarding,
 has_perm('hr.manage') or exists(select 1 from hr_work_item where assignee_id=app_uid() and state='open' and object_kind in('record','reminder')) personnel,
 has_perm('hr.manage') or exists(select 1 from hr_work_item where assignee_id=app_uid() and state='open' and object_kind='exit') or exists(select 1 from hr_exit x join person p on p.id=x.person_id where p.user_id=app_uid() and x.state<>'completed') exits
 where app_role() is not null
) n;

create view api.hr_interview_trial_stats as
select a.interview_intent,count(*)::int forms,
 count(*) filter (where a.judge1_id is not null and a.judge2_id is not null)::int paired,
 count(*) filter (where exists(select 1 from hr_event e where e.object_kind='application'
   and e.object_id=a.id and e.action='insufficient_interviewers'))::int resume_rejected,
 sum((select count(*) from hr_interview_volunteer v where v.application_id=a.id))::int volunteered,
 sum((select count(*) from hr_interview_refusal r where r.application_id=a.id and r.reason='card'))::int refused,
 sum((select count(*) from hr_interview_refusal r where r.application_id=a.id and r.reason='no_time'))::int no_time
from hr_application a where has_perm('people.manage') and a.interview_intent is not null
group by a.interview_intent;
grant select on api.hr_interview_trial_stats to app_api;
