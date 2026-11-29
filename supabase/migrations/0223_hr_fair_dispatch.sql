-- Balance within direction eligibility; preserve already assigned cases. Serialize selection globally.
create table hr_interview_assignment(id bigint generated always as identity primary key,application_id uuid not null references hr_application,user_id uuid not null references app_user,position int not null check(position in(1,2)),assigned_at timestamptz not null default now());
select seal('hr_interview_assignment');
insert into hr_interview_assignment(application_id,user_id,position,assigned_at)
select id,judge1_id,1,created_at from hr_application where judge1_id is not null
union all select id,judge2_id,2,created_at from hr_application where judge2_id is not null;
create function hr_balanced_pair(p_code text) returns uuid[] language plpgsql security definer set search_path=public as $$
declare pair uuid[];begin
 perform pg_advisory_xact_lock(hashtext('hr_balanced_assignment'));
 select array_agg(id order by burden,last_at,id) into pair from (
 select u.id,(select count(*) from hr_interview_assignment h where h.user_id=u.id) burden,
 coalesce((select max(assigned_at) from hr_interview_assignment h where h.user_id=u.id),'-infinity'::timestamptz) last_at
 from app_user u join person p on p.user_id=u.id where u.active and p.kind='phd' and p.status in('active','offroll') and
 (exists(select 1 from hr_interviewer_direction e where e.direction_code=p_code and e.user_id=u.id) or exists(select 1 from hr_direction d where d.code=p_code and u.id in(d.judge1_id,d.judge2_id)))
 order by burden,last_at,u.id limit 2) eligible;
 return coalesce(pair,array[]::uuid[]);
end $$;
revoke all on function hr_balanced_pair(text) from public,app_api;
create or replace function hr_direction_ready(p_code text) returns boolean language sql stable security definer set search_path=public as $$
select count(distinct u.id)>=2 from app_user u join person p on p.user_id=u.id where u.active and p.kind='phd' and p.status in('active','offroll') and
(exists(select 1 from hr_interviewer_direction e where e.direction_code=p_code and e.user_id=u.id) or exists(select 1 from hr_direction d where d.code=p_code and u.id in(d.judge1_id,d.judge2_id)))
$$;
create or replace function hr_dispatch_direction(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare a hr_application;pair uuid[];begin
 perform need_perm('people.manage');select * into a from hr_application where id=p_id for update;
 if a.id is null or a.state<>'direction_pending' then raise exception '当前状态不是方向待分派';end if;
 pair:=hr_balanced_pair(a.direction_code);if cardinality(pair)<2 then raise exception '此方向需要至少两位有效面试博士';end if;
 update hr_application set judge1_id=pair[1],judge2_id=pair[2],state='judge1',revision=revision+1 where id=p_id;
 insert into hr_interview_assignment(application_id,user_id,position) values(p_id,pair[1],1),(p_id,pair[2],2);
 update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
 perform hr_task(pair[1],'application',p_id,'博士一按方向选择可用时段');
 insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',p_id,app_uid(),'direction_dispatch','按方向资格及累计指派次数均衡分配');
end $$;
create or replace function hr_public_submit(p_token text,p_slots jsonb,p_note text,p_direction text) returns void language plpgsql security definer set search_path=public as $$
declare c hr_collection;a hr_application;d hr_direction;prior text:=current_setting('app.uid',true);b timestamptz;e timestamptz;s jsonb;ready boolean;pair uuid[];begin
 perform hr_public_form(p_token);
 select * into c from hr_collection where token_hash=md5(p_token) for update;
 if c.revoked or c.submitted_at is not null then raise exception '链接失效或已提交';end if;
 select * into a from hr_application where id=c.application_id for update;
 select * into d from hr_direction where code=p_direction;
 if d.code is null then raise exception '请选择一个面试方向';end if;
 if p_slots is null or jsonb_typeof(p_slots)<>'array' or jsonb_array_length(p_slots)=0 or jsonb_array_length(p_slots)>400 or length(coalesce(p_note,''))>1000 then raise exception '请选择时段，备注不超过1000字';end if;
 for s in select value from jsonb_array_elements(p_slots) loop
 b:=(s->>'start')::timestamptz;e:=(s->>'end')::timestamptz;
 if b is null or e is null or b<now() or e-b<make_interval(mins=>a.duration) or (b at time zone 'Asia/Shanghai')::date<a.collection_on or (e at time zone 'Asia/Shanghai')::date>a.collection_on+9 then raise exception '时段超出收集窗口、已过期或不足面试时长';end if;
 end loop;
 pair:=hr_balanced_pair(d.code);ready:=cardinality(pair)=2;
 update hr_work_item set state='done' where object_kind='application' and object_id=a.id and state='open';
 update hr_application set direction_code=d.code,direction=d.name,judge1_id=case when ready then pair[1] else judge1_id end,judge2_id=case when ready then pair[2] else judge2_id end,slots=p_slots,first_slots='[]',second_slots='[]',confirmed_start=null,confirmed_end=null,candidate_note=p_note,state=case when ready then 'judge1' else 'direction_pending' end,revision=revision+1,score_reminded=false where id=a.id;
 perform set_config('app.uid',a.owner_id::text,true);
 if ready then insert into hr_interview_assignment(application_id,user_id,position) values(a.id,pair[1],1),(a.id,pair[2],2);perform hr_task(pair[1],'application',a.id,'博士一按方向选择可用时段');
 else perform hr_task(a.owner_id,'application',a.id,'配置面试方向博士并分派');end if;
 insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',a.id,a.owner_id,'candidate_form','候选人通过专用收集链接提交时段与方向：'||d.name);
 perform set_config('app.uid',coalesce(prior,''),true);
 update hr_collection set submitted_at=now() where id=c.id;
end $$;
create view api.hr_interview_load as select u.id,u.name,count(h.id)::int assignments,max(h.assigned_at) last_assigned_at from app_user u join person p on p.user_id=u.id left join hr_interview_assignment h on h.user_id=u.id where has_perm('people.manage') and p.kind='phd' and u.active group by u.id,u.name;
grant select on api.hr_interview_load to app_api;
