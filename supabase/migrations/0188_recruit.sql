-- 0188 招聘进正则（黄济民 2026-11-29「工资绩效和招聘开始进入」「人事岗指派评委打分」「只记链接，简历留在飞书」）
--   原来在飞书「简历管理」：人才库（邮件投递、两轮面试、评委打分）和硕士保研申请。两张合成一张候选人表。
--   候选人：资料、邮件原文、简历链接（简历文件留在飞书，正则只存链接）、申请类别、状态。
--   面试：每位候选人最多两轮（学术面试、最终面试）；人事岗给每轮指派评委，评委各自打四项分和综合评价（1–5 分）、写评语。
--     评委提交自己的分之前，看不到同一轮其他评委的分。
--   结论：人事岗定不录用、放弃或待定；录用的一键转成「加入」申请（submit_admission，按类别走表决或人事确认），候选人记下对应的加入申请。
--   谁能看：人事岗和中心负责人（recruit.manage）看全部；评委只看被指派给自己的候选人；其他人看不到。

insert into rbac_perm (code, name, grp, scope, sort) values
  ('recruit.manage', '维护候选人，安排面试和评委，定录用结论', '人员劳务', 'global', 47)
on conflict (code) do nothing;
insert into rbac_role_perm (role_id, perm)
select r.id, 'recruit.manage' from rbac_role r where r.code in ('hr', 'director')
on conflict do nothing;

create function apply_kind_ok(k text) returns boolean language sql immutable as $$
  select k in ('博士','直博','学硕','专硕','预推免','研究助理','研究实习','访问学者','夏令营','训练营','其他')
$$;

create table candidate (
  id           uuid primary key default gen_random_uuid(),
  seq          serial unique,
  name         text not null check (length(btrim(name)) between 1 and 40),
  email        text check (email is null or length(email) <= 120),
  phone        text check (phone is null or length(phone) <= 40),
  edu          text check (edu is null or edu in ('本科','硕士','博士','其他')),
  grad_time    text check (grad_time is null or length(grad_time) <= 40),
  origin       text check (origin is null or length(origin) <= 120),            -- 生源（学校、专业）
  direction    text check (direction is null or length(direction) <= 300),
  pubs         text check (pubs is null or length(pubs) <= 1000),
  apply_kind   text not null default '其他' check (apply_kind_ok(apply_kind)),
  source       text check (source is null or length(source) <= 40),             -- 来源：本人投递、老师推荐……
  track        text check (track is null or track in ('人文','金融','医疗','认知')), -- 面试方向
  email_text   text check (email_text is null or length(email_text) <= 20000),
  resume_link  text check (resume_link is null or (resume_link ~ '^https?://' and length(resume_link) <= 1000)),
  resume_score numeric(5,1),                                                     -- 保研申请的简历分
  entered_on   date not null default app_today(),
  status       text not null default 'new' check (status in ('new','academic','final','hold','offer','reject','withdrawn')),
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  decided_by   uuid references app_user(id),
  decided_at   timestamptz,
  admission_id uuid references admission(id),
  legacy_note  text,                                                             -- 自飞书导入的面试评价
  legacy_from  text check (legacy_from in ('人才库','硕士保研申请')),
  created_by   uuid references app_user(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create table interview (
  id           uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references candidate(id) on delete cascade,
  round        text not null check (round in ('academic','final')),
  scheduled    text check (scheduled is null or length(scheduled) <= 60),     -- 面试时间，如「12-01 20:00」
  tz           text check (tz is null or length(tz) <= 30),
  created_by   uuid references app_user(id),
  created_at   timestamptz not null default now(),
  unique (candidate_id, round)
);
create table interview_judge (
  id           uuid primary key default gen_random_uuid(),
  interview_id uuid not null references interview(id) on delete cascade,
  judge_id     uuid references app_user(id),              -- 自飞书导入、评委对不上账号的为空，名字记在 judge_name
  judge_name   text,
  s_background int check (s_background between 1 and 5),  -- 背景匹配与技术基础
  s_research   int check (s_research between 1 and 5),    -- 科研能力与科研品味
  s_hands      int check (s_hands between 1 and 5),       -- 动手能力与任务完成度
  s_comm       int check (s_comm between 1 and 5),        -- 表达交流与个人特质
  overall      int check (overall between 1 and 5),       -- 综合评价
  comment      text check (comment is null or length(comment) <= 2000),
  assigned_by  uuid references app_user(id),
  assigned_at  timestamptz not null default now(),
  submitted_at timestamptz,
  check (judge_id is not null or judge_name is not null),
  check (submitted_at is null or overall is not null),
  unique (interview_id, judge_id)
);
select seal('candidate', 'interview', 'interview_judge');
create trigger audit after insert or update or delete on candidate       for each row execute function trg_audit();
create trigger audit after insert or update or delete on interview       for each row execute function trg_audit();
create trigger audit after insert or update or delete on interview_judge for each row execute function trg_audit();

create function round_label(r text) returns text language sql immutable as $$ select case r when 'academic' then '学术面试' else '最终面试' end $$;
create function is_judge_of(p_candidate uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_uid() is not null and exists (select 1 from interview i join interview_judge j on j.interview_id = i.id where i.candidate_id = p_candidate and j.judge_id = app_uid())
$$;

-- ---------- 候选人 ----------
create function save_candidate(p_id uuid, p_name text, p_email text, p_phone text, p_edu text, p_grad_time text, p_origin text, p_direction text, p_pubs text,
  p_apply_kind text, p_source text, p_track text, p_email_text text, p_resume_link text, p_entered_on date default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid; t text := nullif(btrim(coalesce(p_resume_link, '')), '');
begin
  perform need_perm('recruit.manage');
  if nullif(btrim(coalesce(p_name, '')), '') is null then raise exception '请填写姓名'; end if;
  if not apply_kind_ok(coalesce(p_apply_kind, '其他')) then raise exception '申请类别不对'; end if;
  if t is not null and t !~ '^https?://' then raise exception '简历链接须以 http:// 或 https:// 开头'; end if;
  if p_id is null then
    insert into candidate (name, email, phone, edu, grad_time, origin, direction, pubs, apply_kind, source, track, email_text, resume_link, entered_on, created_by)
    values (btrim(p_name), nullif(btrim(coalesce(p_email, '')), ''), nullif(btrim(coalesce(p_phone, '')), ''), nullif(p_edu, ''), nullif(btrim(coalesce(p_grad_time, '')), ''),
      nullif(btrim(coalesce(p_origin, '')), ''), nullif(btrim(coalesce(p_direction, '')), ''), nullif(btrim(coalesce(p_pubs, '')), ''), coalesce(nullif(p_apply_kind, ''), '其他'),
      nullif(btrim(coalesce(p_source, '')), ''), nullif(p_track, ''), nullif(btrim(coalesce(p_email_text, '')), ''), t, coalesce(p_entered_on, app_today()), app_uid())
    returning id into v;
  else
    update candidate set name = btrim(p_name), email = nullif(btrim(coalesce(p_email, '')), ''), phone = nullif(btrim(coalesce(p_phone, '')), ''), edu = nullif(p_edu, ''),
      grad_time = nullif(btrim(coalesce(p_grad_time, '')), ''), origin = nullif(btrim(coalesce(p_origin, '')), ''), direction = nullif(btrim(coalesce(p_direction, '')), ''),
      pubs = nullif(btrim(coalesce(p_pubs, '')), ''), apply_kind = coalesce(nullif(p_apply_kind, ''), '其他'), source = nullif(btrim(coalesce(p_source, '')), ''),
      track = nullif(p_track, ''), email_text = nullif(btrim(coalesce(p_email_text, '')), ''), resume_link = t, entered_on = coalesce(p_entered_on, entered_on), updated_at = now()
    where id = p_id returning id into v;
    if v is null then raise exception '没有这位候选人'; end if;
  end if;
  return v;
end $$;

-- 不录用、放弃、待定，或改回待筛选；录用走 offer_candidate
create function set_candidate_status(p_id uuid, p_status text, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare c candidate;
begin
  perform need_perm('recruit.manage');
  select * into c from candidate where id = p_id;
  if not found then raise exception '没有这位候选人'; end if;
  if c.status = 'offer' then raise exception '已录用并转为加入申请，结论不能再改'; end if;
  if p_status not in ('new','academic','final','hold','reject','withdrawn') then raise exception '状态不对'; end if;
  if p_status in ('reject','withdrawn') and nullif(btrim(coalesce(p_note, '')), '') is null then raise exception '请写明原因'; end if;
  update candidate set status = p_status, decision_note = case when p_status in ('hold','reject','withdrawn') then nullif(btrim(coalesce(p_note, '')), '') else decision_note end,
    decided_by = case when p_status in ('hold','reject','withdrawn') then app_uid() else decided_by end,
    decided_at = case when p_status in ('hold','reject','withdrawn') then now() else decided_at end, updated_at = now()
  where id = p_id;
end $$;

-- 录用：以办理人的名义提交「加入」申请（博士、博士后、研究助理按名额走联席会议表决，其余由人事确认建档）
create function offer_candidate(p_id uuid, p_kind text, p_intro text) returns uuid language plpgsql security definer set search_path = public as $$
declare c candidate; a uuid;
begin
  perform need_perm('recruit.manage');
  select * into c from candidate where id = p_id;
  if not found then raise exception '没有这位候选人'; end if;
  if c.status in ('offer','reject','withdrawn') then raise exception '这位候选人已有结论'; end if;
  a := submit_admission(c.name, p_kind, c.origin, c.direction, p_intro, c.resume_link);
  update candidate set status = 'offer', admission_id = a, decided_by = app_uid(), decided_at = now(), updated_at = now() where id = p_id;
  return a;
end $$;

-- ---------- 面试与评委 ----------
create function schedule_interview(p_candidate uuid, p_round text, p_scheduled text, p_tz text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare c candidate; v uuid;
begin
  perform need_perm('recruit.manage');
  select * into c from candidate where id = p_candidate;
  if not found then raise exception '没有这位候选人'; end if;
  if c.status in ('offer','reject','withdrawn') then raise exception '这位候选人已有结论'; end if;
  if p_round not in ('academic','final') then raise exception '轮次不对'; end if;
  insert into interview (candidate_id, round, scheduled, tz, created_by) values (p_candidate, p_round, nullif(btrim(coalesce(p_scheduled, '')), ''), nullif(btrim(coalesce(p_tz, '')), ''), app_uid())
  on conflict (candidate_id, round) do update set scheduled = excluded.scheduled, tz = excluded.tz
  returning id into v;
  if c.status in ('new','hold') or (c.status = 'academic' and p_round = 'final') then
    update candidate set status = p_round, updated_at = now() where id = p_candidate;
  end if;
  return v;
end $$;

create function assign_judge(p_interview uuid, p_judge uuid) returns void language plpgsql security definer set search_path = public as $$
declare i interview; c candidate;
begin
  perform need_perm('recruit.manage');
  select * into i from interview where id = p_interview;
  if not found then raise exception '没有这一轮面试'; end if;
  select * into c from candidate where id = i.candidate_id;
  if not exists (select 1 from app_user where id = p_judge and active) then raise exception '评委须是在用的账号'; end if;
  if exists (select 1 from interview_judge where interview_id = p_interview and judge_id = p_judge) then raise exception '已是这一轮的评委'; end if;
  insert into interview_judge (interview_id, judge_id, assigned_by) values (p_interview, p_judge, app_uid());
  perform notify_user(p_judge, format('面试打分：请为候选人 %s 的%s打分%s，在正则「面试打分」页填写', c.name, round_label(i.round), coalesce('（' || i.scheduled || coalesce(' ' || i.tz, '') || '）', '')));
end $$;

create function remove_judge(p_interview uuid, p_judge uuid) returns void language plpgsql security definer set search_path = public as $$
declare j interview_judge;
begin
  perform need_perm('recruit.manage');
  select * into j from interview_judge where interview_id = p_interview and judge_id = p_judge;
  if not found then raise exception '不是这一轮的评委'; end if;
  if j.submitted_at is not null then raise exception '评委已经打分，不能移除'; end if;
  delete from interview_judge where id = j.id;
end $$;

-- 评委打分：四项可选，综合评价必填；候选人有结论之前可以修改
create function submit_score(p_interview uuid, p_background int, p_research int, p_hands int, p_comm int, p_overall int, p_comment text) returns void
language plpgsql security definer set search_path = public as $$
declare j interview_judge; c candidate;
begin
  select * into j from interview_judge where interview_id = p_interview and judge_id = app_uid();
  if not found then raise exception '你不是这一轮面试的评委' using errcode = '42501'; end if;
  select c2.* into c from candidate c2 join interview i on i.candidate_id = c2.id where i.id = p_interview;
  if c.status in ('offer','reject','withdrawn') then raise exception '这位候选人已有结论，不能再改分'; end if;
  if p_overall is null or p_overall not between 1 and 5 then raise exception '综合评价须为 1 至 5 分'; end if;
  if (p_background is not null and p_background not between 1 and 5) or (p_research is not null and p_research not between 1 and 5)
     or (p_hands is not null and p_hands not between 1 and 5) or (p_comm is not null and p_comm not between 1 and 5) then raise exception '各项分数须为 1 至 5 分'; end if;
  update interview_judge set s_background = p_background, s_research = p_research, s_hands = p_hands, s_comm = p_comm, overall = p_overall,
    comment = nullif(btrim(coalesce(p_comment, '')), ''), submitted_at = now() where id = j.id;
end $$;

select expose('save_candidate(uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, date)', 'set_candidate_status(uuid, text, text)',
  'offer_candidate(uuid, text, text)', 'schedule_interview(uuid, text, text, text)', 'assign_judge(uuid, uuid)', 'remove_judge(uuid, uuid)',
  'submit_score(uuid, int, int, int, int, int, text)');

-- ---------- 视图 ----------
create view api.candidate as
  select c.id, c.seq, c.name, c.email, c.phone, c.edu, c.grad_time, c.origin, c.direction, c.pubs, c.apply_kind, c.source, c.track, c.email_text, c.resume_link, c.resume_score,
         c.entered_on, c.status, c.decision_note, d.name as decided_by_name, c.decided_at, c.admission_id, a.status as admission_status, c.legacy_note, c.legacy_from, c.updated_at,
         has_perm('recruit.manage') as manage,
         (select round(avg(j.overall), 1) from interview i join interview_judge j on j.interview_id = i.id where i.candidate_id = c.id and i.round = 'academic' and j.overall is not null and has_perm('recruit.manage')) as academic_avg,
         (select round(avg(j.overall), 1) from interview i join interview_judge j on j.interview_id = i.id where i.candidate_id = c.id and i.round = 'final' and j.overall is not null and has_perm('recruit.manage')) as final_avg
  from candidate c left join app_user d on d.id = c.decided_by left join admission a on a.id = c.admission_id
  where has_perm('recruit.manage') or is_judge_of(c.id);
grant select on api.candidate to app_api;

create view api.interview as
  select i.id, i.candidate_id, i.round, i.scheduled, i.tz, i.created_at
  from interview i where has_perm('recruit.manage') or is_judge_of(i.candidate_id);
grant select on api.interview to app_api;

-- 评分：人事岗和中心负责人看全部；评委看自己的，自己提交后才看到同一轮其他评委的
create view api.interview_score as
  select j.id, j.interview_id, i.candidate_id, i.round, j.judge_id, coalesce(u.name, j.judge_name) as judge_name, j.s_background, j.s_research, j.s_hands, j.s_comm,
         j.overall, j.comment, j.submitted_at, j.judge_id = app_uid() as mine
  from interview_judge j join interview i on i.id = j.interview_id left join app_user u on u.id = j.judge_id
  where has_perm('recruit.manage') or j.judge_id = app_uid()
     or exists (select 1 from interview_judge me where me.interview_id = j.interview_id and me.judge_id = app_uid() and me.submitted_at is not null);
grant select on api.interview_score to app_api;

-- 我的事项：待打分的面试数，用来显示「面试打分」入口
create or replace view api.me as
  select id, name, role, kind, my_perms() as perms,
    coalesce((select array_agg(distinct rp.perm order by rp.perm) from rbac_grant g join rbac_role_perm rp on rp.role_id = g.role_id
              where g.user_id = app_user.id and (g.project_id is not null or g.card_id is not null) and g.revoked_at is null
                and g.from_date <= app_today() and (g.to_date is null or g.to_date >= app_today())), '{}'::text[]) as scoped,
    scholar_url,
    rank_label(user_rank(id)) as rank_label,
    coalesce((select p.avatar_url from person p where p.user_id = app_user.id and p.avatar_url is not null order by p.updated_at desc limit 1), feishu_avatar_url) as avatar_url,
    exists (select 1 from salary_line l join salary_month m on m.month = l.month and m.status = 'confirmed' join person p on p.id = l.person_id
            where p.user_id = app_user.id) as has_salary,
    exists (select 1 from interview_judge j where j.judge_id = app_user.id) as judging
  from app_user
  where id = app_uid() and active;

insert into feedback_route (page, label, owner_id, sort)
select 'recruit', '招聘', (select id from app_user where name = '况紫嫣' and active order by created_at limit 1), 112
on conflict (page) do nothing;
