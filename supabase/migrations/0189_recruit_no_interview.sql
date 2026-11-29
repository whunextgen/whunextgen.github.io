-- 0189 招聘去掉面试和评委打分（黄济民 2026-11-29「面试不都统一到考核了吗」）
--   按成长路径，加入中心即为 RI，不面试；能力考察一律走成长主线的考核（RA 考核由两名 Researcher 布置和认定小任务，Researcher 考核、Rising Star 考核、PI 认定）。
--   0188 在招聘里另做的两轮面试、评委和打分与考核重复，撤掉。招聘只留候选人库：登记 → 推荐加入（转「加入」申请）或不录用、放弃、待定。
--   自飞书导入的面试评委和分数并入候选人的「飞书导入记录」一栏，不丢。

-- 一、历史面试分数并入 legacy_note
update candidate c set legacy_note = concat_ws(E'\n', c.legacy_note, s.txt)
from (
  select i.candidate_id, string_agg(case i.round when 'academic' then '学术面试' else '最终面试' end || coalesce('（' || i.scheduled || coalesce(' ' || i.tz, '') || '）', '') || '：'
           || coalesce((select string_agg(coalesce(u.name, j.judge_name) || coalesce(' ' || j.overall || ' 分', ''), '，' order by j.assigned_at)
                        from interview_judge j left join app_user u on u.id = j.judge_id where j.interview_id = i.id), '未打分'),
           E'\n' order by i.round) as txt
  from interview i group by i.candidate_id
) s where s.candidate_id = c.id;
update candidate set status = 'new' where status in ('academic', 'final');

-- 二、撤掉面试、评委和打分（api.me 引用了评委表，先拆掉，第三步重建）
drop view api.me;
drop view api.interview_score;
drop view api.interview;
drop function submit_score(uuid, int, int, int, int, int, text);
drop function remove_judge(uuid, uuid);
drop function assign_judge(uuid, uuid);
drop function schedule_interview(uuid, text, text, text);
drop view api.candidate;
drop function is_judge_of(uuid);
drop function round_label(text);
drop table interview_judge;
drop table interview;

alter table candidate drop constraint candidate_status_check;
alter table candidate add constraint candidate_status_check check (status in ('new','hold','offer','reject','withdrawn'));

create or replace function set_candidate_status(p_id uuid, p_status text, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare c candidate;
begin
  perform need_perm('recruit.manage');
  select * into c from candidate where id = p_id;
  if not found then raise exception '没有这位候选人'; end if;
  if c.status = 'offer' then raise exception '已推荐加入，结论不能再改'; end if;
  if p_status not in ('new','hold','reject','withdrawn') then raise exception '状态不对'; end if;
  if p_status in ('reject','withdrawn') and nullif(btrim(coalesce(p_note, '')), '') is null then raise exception '请写明原因'; end if;
  update candidate set status = p_status, decision_note = case when p_status = 'new' then decision_note else nullif(btrim(coalesce(p_note, '')), '') end,
    decided_by = case when p_status = 'new' then decided_by else app_uid() end, decided_at = case when p_status = 'new' then decided_at else now() end, updated_at = now()
  where id = p_id;
end $$;

create view api.candidate as
  select c.id, c.seq, c.name, c.email, c.phone, c.edu, c.grad_time, c.origin, c.direction, c.pubs, c.apply_kind, c.source, c.track, c.email_text, c.resume_link, c.resume_score,
         c.entered_on, c.status, c.decision_note, d.name as decided_by_name, c.decided_at, c.admission_id, a.status as admission_status, c.legacy_note, c.legacy_from, c.updated_at
  from candidate c left join app_user d on d.id = c.decided_by left join admission a on a.id = c.admission_id
  where has_perm('recruit.manage');
grant select on api.candidate to app_api;

update rbac_perm set name = '维护候选人，推荐加入或定结论' where code = 'recruit.manage';

-- 三、我的事项不再有「面试打分」
create view api.me as
  select id, name, role, kind, my_perms() as perms,
    coalesce((select array_agg(distinct rp.perm order by rp.perm) from rbac_grant g join rbac_role_perm rp on rp.role_id = g.role_id
              where g.user_id = app_user.id and (g.project_id is not null or g.card_id is not null) and g.revoked_at is null
                and g.from_date <= app_today() and (g.to_date is null or g.to_date >= app_today())), '{}'::text[]) as scoped,
    scholar_url,
    rank_label(user_rank(id)) as rank_label,
    coalesce((select p.avatar_url from person p where p.user_id = app_user.id and p.avatar_url is not null order by p.updated_at desc limit 1), feishu_avatar_url) as avatar_url,
    exists (select 1 from salary_line l join salary_month m on m.month = l.month and m.status = 'confirmed' join person p on p.id = l.person_id
            where p.user_id = app_user.id) as has_salary
  from app_user
  where id = app_uid() and active;
grant select on api.me to app_api;
