create table hr_direction(code text primary key,name text not null unique,sort int not null,judge1_id uuid references app_user,judge2_id uuid references app_user,check(judge1_id is null or judge2_id is null or judge1_id<>judge2_id));
insert into hr_direction(code,name,sort) values('humanities','人文',1),('finance','金融',2),('medical','医疗',3),('cognition','认知',4);
select seal('hr_direction');
alter table hr_application add column direction_code text references hr_direction;
create view api.hr_direction as select * from hr_direction where has_perm('people.manage');
grant select on api.hr_direction to app_api;
create function hr_direction_ready(p_code text) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from hr_direction d join person p1 on p1.user_id=d.judge1_id join app_user u1 on u1.id=p1.user_id join person p2 on p2.user_id=d.judge2_id join app_user u2 on u2.id=p2.user_id where d.code=p_code and p1.kind='phd' and p2.kind='phd' and p1.status in('active','offroll') and p2.status in('active','offroll') and u1.active and u2.active and d.judge1_id<>d.judge2_id)
$$;
create function hr_set_direction(p_code text,p_judge1 uuid,p_judge2 uuid) returns void language plpgsql security definer set search_path=public as $$
declare pending_id uuid;begin
 perform need_perm('people.manage');
 if p_judge1 is null or p_judge2 is null or p_judge1=p_judge2 then raise exception '请选择两位不同的博士';end if;
 update hr_direction set judge1_id=p_judge1,judge2_id=p_judge2 where code=p_code;
 if not found or not hr_direction_ready(p_code) then raise exception '请选择有有效账号的在岗博士';end if;
 for pending_id in select id from hr_application where state='direction_pending' and direction_code=p_code for update loop perform hr_dispatch_direction(pending_id);end loop;
end $$;
create function hr_dispatch_direction(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare a hr_application;d hr_direction;begin
 perform need_perm('people.manage');select * into a from hr_application where id=p_id for update;
 if a.id is null or a.state<>'direction_pending' then raise exception '当前状态不是方向待分派';end if;
 select * into d from hr_direction where code=a.direction_code;
 if not hr_direction_ready(d.code) then raise exception '此方向尚未配置两位有效面试博士';end if;
 update hr_application set judge1_id=d.judge1_id,judge2_id=d.judge2_id,state='judge1',revision=revision+1 where id=p_id;
 update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
 perform hr_task(d.judge1_id,'application',p_id,'博士一按方向选择可用时段');
 insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',p_id,app_uid(),'direction_dispatch',d.name);
end $$;
-- No staff names or routing account IDs are exposed by the public form.
create or replace function hr_public_form(p_token text) returns jsonb language plpgsql security definer set search_path=public as $$
declare c hr_collection;a hr_application;begin
 if length(p_token)<>64 then raise exception '链接失效';end if;
 select * into c from hr_collection where token_hash=md5(p_token) and not revoked and submitted_at is null and expires_at>now();
 if c.id is null then raise exception '链接失效或已提交';end if;
 select * into a from hr_application where id=c.application_id;
 if a.state not in('new','collecting','judge1','judge2','hr_confirm','scheduled','direction_pending') then raise exception '当前阶段已关闭收集';end if;
 return jsonb_build_object('start_on',a.collection_on,'days',10,'duration',a.duration,'timezone','Asia/Shanghai','directions',(select jsonb_agg(jsonb_build_object('code',code,'name',name) order by sort) from hr_direction));
end $$;
create function hr_public_submit(p_token text,p_slots jsonb,p_note text,p_direction text) returns void language plpgsql security definer set search_path=public as $$
declare c hr_collection;a hr_application;d hr_direction;prior text:=current_setting('app.uid',true);b timestamptz;e timestamptz;s jsonb;ready boolean;begin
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
 ready:=hr_direction_ready(d.code);
 update hr_work_item set state='done' where object_kind='application' and object_id=a.id and state='open';
 update hr_application set direction_code=d.code,direction=d.name,judge1_id=case when ready then d.judge1_id else judge1_id end,judge2_id=case when ready then d.judge2_id else judge2_id end,slots=p_slots,first_slots='[]',second_slots='[]',confirmed_start=null,confirmed_end=null,candidate_note=p_note,state=case when ready then 'judge1' else 'direction_pending' end,revision=revision+1,score_reminded=false where id=a.id;
 perform set_config('app.uid',a.owner_id::text,true);
 if ready then perform hr_task(d.judge1_id,'application',a.id,'博士一按方向选择可用时段');
 else perform hr_task(a.owner_id,'application',a.id,'配置面试方向博士并分派');end if;
 insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',a.id,a.owner_id,'candidate_form','候选人通过专用收集链接提交时段与方向：'||d.name);
 perform set_config('app.uid',coalesce(prior,''),true);
 update hr_collection set submitted_at=now() where id=c.id;
end $$;
-- The old signature cannot silently bypass the required direction.
create or replace function hr_public_submit(p_token text,p_slots jsonb,p_note text) returns void language plpgsql security definer set search_path=public as $$
begin raise exception '请选择一个面试方向并使用新版收集表提交';end $$;
select expose('hr_set_direction(text,uuid,uuid)','hr_dispatch_direction(uuid)','hr_public_submit(text,jsonb,text,text)');
create or replace view api.hr_application as select a.* from hr_application a where hr_app_visible(a);

create or replace function hr_create_collection(p_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare a hr_application; tok text:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
begin
 perform need_perm('people.manage');select * into a from hr_application where id=p_id for update;
 if a.id is null or a.pause_invite or a.state not in ('new','collecting','judge1','judge2','hr_confirm','scheduled','direction_pending') then raise exception '当前申请不能发起收集，博士暂停须先解除';end if;
 update hr_collection set revoked=true where application_id=p_id;
 update hr_application set collection_on=app_today(),revision=revision+1 where id=p_id;
 insert into hr_collection(application_id,token_hash,expires_at) values(p_id,md5(tok),((app_today()+10)::timestamp at time zone 'Asia/Shanghai'));
 return jsonb_build_object('token',tok,'expires_on',app_today()+9);
end $$;

create or replace function hr_app_visible(a hr_application) returns boolean language sql stable security definer set search_path=public as $$
 select app_role() is not null and (has_perm('people.manage') or a.owner_id=app_uid() or a.state<>'direction_pending' and (app_uid() in(a.judge1_id,a.judge2_id,a.second_manager_id) or exists(select 1 from hr_approval x where x.object_kind='application' and x.object_id=a.id and x.approver_id=app_uid())))
$$;
