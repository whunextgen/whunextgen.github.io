-- 档案登记为已离开前，先收回名下的接口额度（黄济民 12-08「拦下先收回」）。
-- 与人事离开流程 hr_execute_person_exit 同一口径：名单里还开着、且在该研究单元或课题名下仍持有未收回的接口额度（member_holding > 0），
-- 就不准把档案改为已离开。人事流程先关名单再改档案，所以不受影响。没有账号的档案不会持有额度，不拦。
create or replace function trg_person_leave_quota() returns trigger
language plpgsql security definer set search_path = public as $$
declare which text;
begin
  if new.status <> 'left' or old.status is not distinct from 'left' or new.user_id is null then return new; end if;
  select string_agg(p.code, '、' order by p.code) into which
  from project_member m join project p on p.id = m.project_id
  where m.person_id = new.id and m.left_on is null and member_holding(m.project_id, new.user_id) > 0;
  if which is not null then
    raise exception '项目接口额度尚未收回（%），请负责人先办理回收，再登记离开', which;
  end if;
  return new;
end $$;

drop trigger if exists person_leave_quota on person;
create trigger person_leave_quota before update of status on person for each row execute function trg_person_leave_quota();
