alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_v9;
revoke all on function hr_action_v9(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
begin
 if p_kind='record' and (p_payload->>'kind'='dual' or exists(select 1 from hr_record where id=p_id and kind='dual')) then raise exception '双选模块暂未开放，后续将在独立专栏启用';end if;
 return hr_action_v9(p_kind,p_id,p_action,p_payload,p_revision);
end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)');
revoke all on function hr_save_group(uuid,text,uuid,text),hr_decide_group(uuid,text,text),hr_route_group(uuid) from public,app_api;
