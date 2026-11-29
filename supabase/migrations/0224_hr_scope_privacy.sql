alter table hr_personal_private add column identity_hmac text,add column bank_hmac text,add column digest_version text;
-- Pause HR dual selection; preserve existing records for later read-only review, do not delete historical relationships.
alter function hr_choose_group(uuid,uuid,text) rename to hr_choose_group_paused;
revoke all on function hr_choose_group_paused(uuid,uuid,text) from public,app_api;
create function hr_choose_group(p_person uuid,p_group uuid,p_note text) returns uuid language plpgsql security definer set search_path=public as $$
begin raise exception '双选模块暂未开放，后续将在独立专栏启用';end $$;
select expose('hr_choose_group(uuid,uuid,text)');
update hr_work_item set state='done' where state='open' and (object_kind='onboarding' and text like '%双选%' or object_kind='record' and object_id in(select id from hr_group_choice));
update hr_onboarding set stage='completed',completed_at=now(),revision=revision+1 where stage='dual';
-- Also close non-dual onboarding work for migrated dual-stage cases.
update hr_work_item w set state='done' from hr_onboarding o where w.object_kind='onboarding' and w.object_id=o.id and o.stage='completed' and w.state='open';
