create function hr_track_replacement_load() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if old.state='replacement_pending' then
  if new.judge1_id is distinct from old.judge1_id and new.judge1_id is not null then insert into hr_interview_assignment(application_id,user_id,position) values(new.id,new.judge1_id,1);end if;
  if new.judge2_id is distinct from old.judge2_id and new.judge2_id is not null then insert into hr_interview_assignment(application_id,user_id,position) values(new.id,new.judge2_id,2);end if;
 end if;return new;
end $$;
create trigger hr_replacement_load after update of judge1_id,judge2_id on hr_application for each row execute function hr_track_replacement_load();
revoke all on function hr_track_replacement_load() from public,app_api;
create index hr_interview_assignment_user_time on hr_interview_assignment(user_id,assigned_at);
