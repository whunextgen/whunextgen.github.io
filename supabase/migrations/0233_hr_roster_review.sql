-- Source identifiers and explicit person IDs only. Names never silently bind identities.
create table hr_roster_identity(source text not null,source_id text not null,person_id uuid not null references person,primary key(source,source_id),unique(source,person_id));
select seal('hr_roster_identity');
create function hr_roster_preview(p_source text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare item jsonb;pid uuid;mapped uuid;oldrow jsonb;entries jsonb:='[]';problem text;seen text[]:='{}';seenpid uuid[]:='{}';begin
 perform need_perm('hr.manage');perform need_perm('people.manage');
 if nullif(btrim(p_source),'') is null or length(p_source)>200 or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>2000 then raise exception '无效名单来源或行数';end if;
 for item in select value from jsonb_array_elements(p_rows) loop
  problem:=null;pid:=null;mapped:=null;oldrow:=null;
  if nullif(btrim(item->>'source_id'),'') is null or item->>'source_id'=any(seen) then problem:='源记录编号缺失或重复';end if;
  seen:=array_append(seen,item->>'source_id');
  select person_id into mapped from hr_roster_identity where source=p_source and source_id=item->>'source_id';
  pid:=coalesce(nullif(item->>'person_id','')::uuid,mapped);
  if mapped is not null and pid<>mapped then problem:='源记录已绑定其他人员，不能改绑';end if;
  if pid is not null then
   select to_jsonb(p) into oldrow from person p where id=pid;
   if oldrow is null then problem:='指定人员不存在';end if;
   if pid=any(seenpid) then problem:='多行指向同一人员';end if;seenpid:=array_append(seenpid,pid);
   if exists(select 1 from hr_roster_identity where source=p_source and person_id=pid and source_id<>item->>'source_id') then problem:='此人员已绑定其他源编号';end if;
  elsif exists(select 1 from person where name=item->>'name') then problem:='存在同名人员，请人工核对并提供 person_id';end if;
  if nullif(btrim(item->>'name'),'') is null or coalesce(item->>'kind','') not in('teacher','postdoc','phd','master','ra','ri','visitor','external') or coalesce(item->>'status','') not in('active','offroll','left','pending') then problem:='姓名、类别或状态无效';end if;
  if item ? 'user_id' or item ? 'identity' or item ? 'bank_number' or item ? 'feishu_union_id' then problem:='名单导入不接受账号绑定或私密字段';end if;
  entries:=entries||jsonb_build_array(jsonb_build_object('source_id',item->>'source_id','person_id',pid,'action',case when problem is not null then 'blocked' when pid is null then 'create' else 'update' end,'problem',problem,'before',oldrow,'after',item-'person_id'-'source_id'));
 end loop;
 return jsonb_build_object('revision',md5(jsonb_build_object('source',p_source,'entries',entries)::text),'entries',entries,'blocked',exists(select 1 from jsonb_array_elements(entries) where value->>'action'='blocked'));
end $$;
create function hr_roster_apply(p_source text,p_rows jsonb,p_revision text) returns jsonb language plpgsql security definer set search_path=public as $$
declare preview jsonb;entry jsonb;item jsonb;pid uuid;cnt int:=0;begin
 perform need_perm('hr.manage');perform need_perm('people.manage');
 lock table person in share row exclusive mode;lock table hr_roster_identity in share row exclusive mode;
 preview:=hr_roster_preview(p_source,p_rows);
 if preview->>'revision' is distinct from p_revision then raise exception '人员数据已变化，请重新预览核对';end if;
 if (preview->>'blocked')::boolean then raise exception '存在待核对记录，不能导入';end if;
 for entry in select value from jsonb_array_elements(preview->'entries') loop
  item:=entry->'after';pid:=(entry->>'person_id')::uuid;
  if pid is null then insert into person(name) values(item->>'name') returning id into pid;end if;
  update person set name=btrim(item->>'name'),kind=item->>'kind',status=item->>'status',
   school=case when item?'school' then nullif(item->>'school','') else school end,
   edu=case when item?'edu' then nullif(item->>'edu','') else edu end,
   direction=case when item?'direction' then nullif(item->>'direction','') else direction end,
   joined_on=case when item?'joined_on' then nullif(item->>'joined_on','')::date else joined_on end,
   left_on=case when item?'left_on' then nullif(item->>'left_on','')::date else left_on end where id=pid;
  insert into hr_roster_identity(source,source_id,person_id) values(p_source,entry->>'source_id',pid) on conflict do nothing;
  cnt:=cnt+1;
 end loop;
 insert into hr_event(object_kind,object_id,actor_id,action,note) values('roster',gen_random_uuid(),app_uid(),'import',jsonb_build_object('source',p_source,'count',cnt,'revision',p_revision)::text);
 return jsonb_build_object('applied',cnt);end $$;
select expose('hr_roster_preview(text,jsonb)','hr_roster_apply(text,jsonb,text)');
