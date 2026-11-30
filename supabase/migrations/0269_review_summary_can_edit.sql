-- 课题汇总页的「投稿与评审」带上能不能填报（议题 #191）。
--   汇总页原来只读，没有修改和新增的入口，登记要先进研究单元页才找得到。
--   这里给每行加 can_edit（与 submission_save 的判断相同：名单内成员、负责人、中心负责人），
--   页面据此在能填报的行上给出修改入口；谁能填报不变。
create or replace view api.review_summary as
with s as (
  select s.*,
         (select round(avg(r.overall), 2) from submission_review r where r.submission_id = s.id) as mean,
         (select count(*) from submission_review r where r.submission_id = s.id) as n_rev
  from submission s where can_see_review(s.project_id)),
k as (
  select s.*, row_number() over (partition by project_id, relation, venue order by cycle desc) as rn,
         case when n_rev > 0 then row_number() over (partition by project_id, relation, venue, (n_rev > 0) order by cycle desc) end as jn
  from s)
select p.id as project_id, p.code, p.name, u.name as owner_name, h.relation, h.venue, h.cycle, h.number, h.title, h.status, h.scale,
       (select count(*) from k x where x.project_id = h.project_id and x.relation = h.relation and x.venue = h.venue)::int as rounds,
       (select count(*) from k x where x.project_id = h.project_id and x.relation = h.relation and x.venue = h.venue and x.n_rev > 0)::int as judged_rounds,
       j.cycle as judged_cycle, j.mean, j.n_rev::int as reviewers, j2.mean as prev_mean,
       (select x.ac_overall from k x where x.project_id = h.project_id and x.relation = h.relation and x.venue = h.venue and x.ac_overall is not null order by x.cycle desc limit 1) as ac_overall,
       c.li, c.ju, c.ti, c.yong,
       (select count(*) from review_thread t where t.project_id = h.project_id and t.relation = h.relation and exists (
          select 1 from review_point q join submission_review r on r.id = q.review_id where q.thread_id = t.id and r.submission_id = j.id))::int as threads_open,
       (select count(*) from review_thread t where t.project_id = h.project_id and t.relation = h.relation and exists (
          select 1 from review_point q join submission_review r on r.id = q.review_id join submission x on x.id = r.submission_id where q.thread_id = t.id and x.venue = h.venue))::int as threads,
       j.keep_reviewers, j.keep_ac,
       can_edit_review(h.project_id) as can_edit
from k h
join project p on p.id = h.project_id
left join app_user u on u.id = p.owner_id
left join k j on j.project_id = h.project_id and j.relation = h.relation and j.venue = h.venue and j.jn = 1
left join k j2 on j2.project_id = h.project_id and j2.relation = h.relation and j2.venue = h.venue and j2.jn = 2
left join lateral (
  select count(*) filter (where q.axis = 'li')::int as li, count(*) filter (where q.axis = 'ju')::int as ju,
         count(*) filter (where q.axis = 'ti')::int as ti, count(*) filter (where q.axis = 'yong')::int as yong
  from review_point q join submission_review r on r.id = q.review_id where r.submission_id = j.id) c on true
where h.rn = 1;
