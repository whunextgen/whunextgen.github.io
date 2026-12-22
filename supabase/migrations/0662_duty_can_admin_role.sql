-- 0662 职责下达对象按人员档案的身份判定，不看正则账号的系统角色
--   0646 的 duty_can 把 app_user.role = 'director'（正则管理员账号）一律排除，结果身份是 Researcher、Rising Star 的联席成员
--   因为账号有管理员权限而收不到「联席会议表决按时投票」等职责。中心负责人 2026-12-21 定：职责照身份下达，
--   只排除人员档案身份为 Director 的（person.rank = 'director'）。其余条件不变：在册（active / offroll）、没有长期不在岗标记。
-- 指南：不涉及（指南写的是「按身份下达、Director 不下」，本次改动与之一致）
create or replace function duty_can(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_user u join person p on p.user_id = u.id where u.id = p_user and u.active
                   and p.status in ('active', 'offroll') and p.away_since is null and p.rank <> 'director')
$$;
revoke execute on function duty_can(uuid) from public;
