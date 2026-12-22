-- 0682 个人页（#393）：在双选、名单、人事页点姓名，看这个人目前在做什么。
--   视图 api.person_page，每人一行：姓名、类别、身份、学术主页、GitHub 账号、是否已关联 Aldine、负责的课题、所在的研究单元
--   （所属课题、是否负责人、Aldine 主稿、最近一次阶段稿、最近一期双周表）。
--   一、谁看得到：登录的成员看在岗和非编的人；已离开、待确认、已忽略的只有本人和有人员维护权限的人看得到。
--   二、课题、研究单元按 can_see_project 过滤（在用、已立项的全中心可见，0053）；双周表与 api.biweekly_report 的可见范围相同。
--   三、不含名义币、实际币、工资、证件、联系方式、学校和备注：名义币只有本人在自己的个人页看得到，取 api.coin_mine（只返回本人）。
--   四、GitHub 只给已确认、在用的账号；没确认的只有本人看得到。Aldine 只写是否关联，不给账号标识。
-- 指南：已同步（web/src/guide.tsx「双选」；docs/manual/member.md、hr.md）

create or replace view api.person_page as
select p.id, p.name, p.kind, p.status, p.user_id,
       (p.user_id is not null and p.user_id = app_uid()) as mine,
       case when p.status in ('active', 'offroll') then rank_label(p.rank) end as rank_label,
       u.scholar_url,
       (select g.login from github_account g where g.user_id = p.user_id and g.active and (g.confirmed_at is not null or g.user_id = app_uid())) as github,
       (p.aldine_sub is not null) as aldine_linked,
       (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name) order by t.code), '[]'::jsonb)
          from project t where t.layer = 'big' and t.owner_id = p.user_id and t.active and not t.proposed and t.kind <> 'public' and can_see_project(t.id)) as topics,
       (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'code', x.code, 'name', x.name, 'owner', x.owner_id is not distinct from p.user_id and p.user_id is not null,
                 'unit_status', x.unit_status, 'topic_id', t.id, 'topic_code', t.code, 'topic_name', t.name, 'aldine_main', x.aldine_main,
                 'snapshot', (select jsonb_build_object('id', s.id, 'seq', s.seq, 'period_start', s.period_start) from snapshot s
                                where s.project_id = x.id and s.person_id is null order by s.seq desc limit 1),
                 'biweekly', (select jsonb_build_object('period_start', r.period_start, 'stage', r.stage, 'done', r.done, 'next_plan', r.next_plan) from biweekly_report r
                                where r.project_id = x.id order by r.period_start desc limit 1)) order by x.code), '[]'::jsonb)
          from project x left join project t on t.id = x.parent_id
          where x.layer = 'paper' and x.unit_status <> 'ended' and can_see_project(x.id)
            and ((p.user_id is not null and x.owner_id = p.user_id)
                 or exists (select 1 from project_member m where m.project_id = x.id and m.person_id = p.id
                              and m.joined_on <= app_today() and (m.left_on is null or m.left_on > app_today())))) as units
from person p left join app_user u on u.id = p.user_id
where app_role() is not null
  and (p.status in ('active', 'offroll') or p.user_id = app_uid() or has_perm('people.manage'));
grant select on api.person_page to app_api;
