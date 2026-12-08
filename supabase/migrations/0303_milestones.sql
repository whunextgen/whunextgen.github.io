-- 里程碑与成果（0303）：课题与研究单元布局整理第 5 步（12-08 定）。
--   研究单元只有三个状态（申请中、进行中、已结束）。投稿、评审、录用、发表都是迭代时间线上可重复的里程碑，不是状态。
--
--   一、里程碑（milestone）：研究单元在某一天打的一个点。类型：
--         kickoff 开题、draft 完整稿、submit 投稿、review 评审结果、reject 被拒（desk 标桌拒，即未送审退回）、
--         withdraw 撤稿、accept 录用、publish 发表。
--       记：研究单元、类型、日期、会议或期刊、轮次（当月一日）、关联的投稿登记（submission）、关联的阶段稿（可空）、备注、登记人。
--       投稿登记仍是原来那张表（submission）：评审、质疑、ARR 担保、名义币任务（投稿登记）、MCP 的 submission_save 都不动。
--       投稿登记与里程碑由触发器保持一致，不存两套：
--         登记一轮投稿 → 生成这一轮的投稿点；登记第一份评审 → 生成评审结果点；
--         状态改为未送审退回 / 未录用 → 被拒点，改为已录用 → 录用点，改为已撤稿 → 撤稿点；状态改回去，相应的点随之去掉。
--       在里程碑上「打点」（milestone_save）：投稿点 = 登记一轮投稿（内部调 submission_save），评审、被拒、录用、撤稿挂在某一轮投稿上的，
--       改那一轮的状态；开题、完整稿、发表，以及没有登记投稿的录用（期刊等）直接记点。
--   二、成果（achievement）：由录用或发表生成，一篇一条。同一篇先录用后发表的，发表时补全（题目、去向、年份、链接），不另起一条。
--       记：研究单元、题目、会议或期刊、年份、作者（按名单选人，另可写中心以外的作者）、链接、DOI、来源里程碑（录用点、发表点）。
--       只由本稿（relation = 'self'）的录用生成；前作的录用只记点。
--   三、平行投稿报备挂在投稿点下（parallel_report.milestone_id，选填）；论文支持挂在成果下（paper_post.achievement_id，选填）。
--       两处原有入口不变，提交函数各在末尾加一个选填参数，不给时与原来一样。组内宣传不动。
--   四、谁能打点：研究单元负责人、名单里的人、中心负责人（与投稿登记 can_edit_review 一致）。
--       改错（修改、删除点，改成果）：以上的人，加财务岗（budget.setup）。
--       已结束的研究单元：可以补登评审结果、被拒、撤稿、录用、发表（论文常在单元结束后才录用），不能登新投稿、开题、完整稿；
--       submission_save 也照此拦新投稿（原来不拦）。
--   五、可见性不放宽：里程碑同投稿登记（can_see_review：登录的中心成员都看得到）；成果登录即可见（录用、发表本是公开的）；
--       报备照旧只有提交人、受理人和中心负责人看得到；论文支持照旧。
--   六、研究目录 api.research_unit 的「最近里程碑」改取里程碑（本稿的最近一个点），列不变，末尾加 milestone_kind、milestone_on。
--   七、回填：已登的各轮投稿（本稿、前作）各生成投稿点（日期取投稿日，没有的空着，按轮次排）；有评审的生成评审结果点、
--       未送审退回的生成被拒（桌拒）点，日期未登记，空着。按 (submission_id, kind) 唯一，重复跑不重复插。
--       报备、成果、论文支持现有 0 条，无需回填。本迁移除回填的 insert 外，不改、不删已有数据。
--   八、录用后铸造实际币不在这里做：现有的「成果等级」（outcome，研究单元主页「资源与代币」，助理核对后按池子份额铸造）不动，
--       成果上只放一个指向它的链接。

-- ---------- 表 ----------
create table milestone (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references project(id),
  kind          text not null check (kind in ('kickoff', 'draft', 'submit', 'review', 'reject', 'withdraw', 'accept', 'publish')),
  on_date       date,                                   -- 日期；回填的评审、被拒等日期不明的为空，按投稿日、轮次排
  venue         text check (venue is null or length(venue) <= 200),
  cycle         date check (cycle is null or cycle = date_trunc('month', cycle)::date),
  relation      text not null default 'self' check (relation in ('self', 'prior')),
  desk          boolean not null default false,         -- 被拒里的桌拒（未送审退回）
  submission_id uuid references submission(id) on delete cascade,
  snapshot_id   uuid references snapshot(id) on delete set null,
  note          text check (note is null or length(note) <= 1000),
  source        text not null default 'manual' check (source in ('manual', 'auto', 'backfill')),
  created_by    uuid references app_user(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (desk = false or kind = 'reject')
);
create unique index milestone_submission_kind on milestone (submission_id, kind) where submission_id is not null;
create index on milestone (project_id, on_date);

create table achievement (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references project(id),
  title         text not null check (length(btrim(title)) between 1 and 300),
  venue         text check (venue is null or length(venue) <= 200),
  year          int check (year between 2000 and 2100),
  link          text check (link is null or (link ~* '^https?://\S+$' and length(link) <= 500)),
  doi           text check (doi is null or (doi ~ '^10\.[0-9]{4,9}/\S+$' and length(doi) <= 200)),
  other_authors text check (other_authors is null or length(other_authors) <= 1000),   -- 中心以外的作者，照署名写
  accept_id     uuid unique references milestone(id) on delete set null,
  publish_id    uuid unique references milestone(id) on delete set null,
  created_by    uuid references app_user(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on achievement (project_id);
-- 作者：按名单选人，ord 是署名顺序（只排中心的人）
create table achievement_author (
  achievement_id uuid not null references achievement(id) on delete cascade,
  user_id        uuid not null references app_user(id),
  ord            int not null default 0,
  primary key (achievement_id, user_id)
);
select seal('milestone', 'achievement', 'achievement_author');
create trigger audit after insert or update or delete on milestone for each row execute function trg_audit();
create trigger audit after insert or update or delete on achievement for each row execute function trg_audit();

alter table parallel_report add column milestone_id uuid references milestone(id) on delete set null;
alter table paper_post add column achievement_id uuid references achievement(id) on delete set null;

-- ---------- 小工具 ----------
create function milestone_kind_label(p text) returns text language sql immutable as $$
  select case p when 'kickoff' then '开题' when 'draft' then '完整稿' when 'submit' then '投稿' when 'review' then '评审结果'
                when 'reject' then '被拒' when 'withdraw' then '撤稿' when 'accept' then '录用' when 'publish' then '发表' else p end
$$;
-- 同一天里的先后
create function milestone_kind_ord(p text) returns int language sql immutable as $$
  select case p when 'kickoff' then 1 when 'draft' then 2 when 'submit' then 3 when 'review' then 4 when 'reject' then 5
                when 'withdraw' then 5 when 'accept' then 6 when 'publish' then 7 else 9 end
$$;
-- 投稿状态对应的点：未送审退回、未录用 → 被拒；已录用 → 录用；已撤稿 → 撤稿；在审、已重投没有点
create function milestone_kind_of_status(p text) returns text language sql immutable as $$
  select case p when 'desk_reject' then 'reject' when 'rejected' then 'reject' when 'accepted' then 'accept' when 'withdrawn' then 'withdraw' end
$$;

-- 谁能打点：与投稿登记相同（负责人、名单里的人、中心负责人）；谁能改错：再加财务岗
create function can_mark_milestone(p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select can_edit_review(p_project)
$$;
create function can_fix_milestone(p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_role() is not null and (can_edit_review(p_project) or has_perm('budget.setup'))
$$;
-- 作者能从谁里选：负责人和名单里的人（含已离开的，论文常在离开后才发表）
create function achievement_author_ok(p_project uuid, p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from project where id = p_project and owner_id = p_user)
      or exists (select 1 from project_member where project_id = p_project and user_id = p_user)
$$;

-- 录用点生成成果（本稿才生成；已有的不重复）
create function achievement_for_accept(p_m milestone, p_title text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare s submission; v uuid;
begin
  select id into v from achievement where accept_id = p_m.id;
  if found then return v; end if;
  if p_m.relation <> 'self' then return null; end if;
  if p_m.submission_id is not null then select * into s from submission where id = p_m.submission_id; end if;
  insert into achievement (project_id, title, venue, year, accept_id, created_by)
  values (p_m.project_id, coalesce(nullif(btrim(coalesce(p_title, '')), ''), s.title, '（未填题目）'), coalesce(p_m.venue, s.venue),
          extract(year from coalesce(p_m.on_date, app_today()))::int, p_m.id, coalesce(app_uid(), p_m.created_by))
  returning id into v;
  return v;
end $$;

-- 去掉一个点：录用或发表点去掉时，只靠它的成果一并去掉（同时有录用和发表的留下，链接自动置空）
create function milestone_drop(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  delete from achievement a where (a.accept_id = p_id and a.publish_id is null) or (a.publish_id = p_id and a.accept_id is null);
  delete from milestone where id = p_id;
end $$;

-- 投稿登记的某一轮上挂一个点（已有就不插），返回点的编号
create function milestone_put(p_s submission, p_kind text, p_on date, p_source text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  insert into milestone (project_id, kind, on_date, venue, cycle, relation, desk, submission_id, source, created_by)
  values (p_s.project_id, p_kind, p_on, p_s.venue, p_s.cycle, p_s.relation, p_kind = 'reject' and p_s.status = 'desk_reject', p_s.id, p_source,
          coalesce(app_uid(), p_s.created_by))
  on conflict (submission_id, kind) where submission_id is not null do nothing
  returning id into v;
  if v is null then select id into v from milestone where submission_id = p_s.id and kind = p_kind; end if;
  return v;
end $$;

-- ---------- 投稿登记 → 里程碑 ----------
create function trg_submission_milestone() returns trigger language plpgsql security definer set search_path = public as $$
declare ko text; kn text; v uuid; m milestone;
begin
  kn := milestone_kind_of_status(new.status);
  if tg_op = 'INSERT' then
    perform milestone_put(new, 'submit', new.submitted_on, 'auto');
    -- 补登的已有结果：日期不明，空着
    if kn is not null then
      v := milestone_put(new, kn, null, 'auto');
      if kn = 'accept' then select * into m from milestone where id = v; perform achievement_for_accept(m); end if;
    end if;
    return new;
  end if;
  -- 会议、轮次、本稿或前作跟着投稿登记走；投稿日改了，投稿点的日期随之改
  update milestone set venue = new.venue, cycle = new.cycle, relation = new.relation, updated_at = now()
   where submission_id = new.id and (venue, cycle, relation) is distinct from (new.venue, new.cycle, new.relation);
  if new.submitted_on is distinct from old.submitted_on and new.submitted_on is not null then
    update milestone set on_date = new.submitted_on, updated_at = now() where submission_id = new.id and kind = 'submit';
  end if;
  if new.status is distinct from old.status then
    ko := milestone_kind_of_status(old.status);
    if ko is not null and ko is distinct from kn then
      perform milestone_drop(id) from milestone where submission_id = new.id and kind = ko;
    end if;
    if kn is not null then
      if exists (select 1 from milestone where submission_id = new.id and kind = kn) then
        update milestone set desk = (kn = 'reject' and new.status = 'desk_reject'), updated_at = now() where submission_id = new.id and kind = kn;
      else
        v := milestone_put(new, kn, app_today(), 'auto');
        if kn = 'accept' then select * into m from milestone where id = v; perform achievement_for_accept(m); end if;
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger milestone_sync after insert or update on submission for each row execute function trg_submission_milestone();

-- 登记第一份评审 → 评审结果点；评审删光了，自动生成的评审结果点随之去掉
create function trg_review_milestone() returns trigger language plpgsql security definer set search_path = public as $$
declare s submission;
begin
  if tg_op = 'INSERT' then
    select * into s from submission where id = new.submission_id;
    if found then perform milestone_put(s, 'review', null, 'auto'); end if;
    return new;
  end if;
  if not exists (select 1 from submission_review where submission_id = old.submission_id) then
    delete from milestone where submission_id = old.submission_id and kind = 'review' and source = 'auto';
  end if;
  return old;
end $$;
create trigger milestone_sync after insert or delete on submission_review for each row execute function trg_review_milestone();

-- ---------- 投稿登记：已结束的研究单元不再登新投稿（其余同 0095） ----------
create or replace function submission_save(p_id uuid, p_project uuid, p_relation text, p_venue text, p_cycle text, p_number int, p_title text, p_status text,
    p_link text, p_scale numeric, p_keep text, p_ac_overall numeric, p_ac_text text) returns uuid
  language plpgsql security definer set search_path = public as $$
declare s submission; v_cycle date; v_forum text; v_keep boolean; v_id uuid;
begin
  if p_id is not null then
    select * into s from submission where id = p_id;
    if not found then raise exception '没有这条投稿记录'; end if;
    p_project := s.project_id;
  end if;
  if p_project is null or not exists (select 1 from project where id = p_project and layer = 'paper') then raise exception '请指定研究单元'; end if;
  if not can_edit_review(p_project) then raise exception '只有该研究单元名单内的成员、负责人和中心负责人可以填报'; end if;
  if p_id is null and exists (select 1 from project where id = p_project and unit_status = 'ended') then
    raise exception '研究单元已结束，不能再登新投稿；已登的各轮可以补登评审结果、录用、发表';
  end if;
  if coalesce(trim(p_venue), '') = '' or coalesce(trim(p_title), '') = '' then raise exception '会议和标题必填'; end if;
  if p_cycle !~ '^\d{4}-\d{2}' then raise exception '请填写轮次所在的年月'; end if;
  v_cycle := (left(p_cycle, 7) || '-01')::date;
  if coalesce(p_relation, 'self') not in ('self', 'prior') then raise exception '请选择本稿或前作'; end if;
  if coalesce(p_status, 'review') not in ('review', 'resubmitted', 'desk_reject', 'withdrawn', 'accepted', 'rejected') then raise exception '状态不对'; end if;
  perform review_score_ok(coalesce(p_scale, 5), p_ac_overall);
  -- 链接：取 OpenReview 帖子编号；不是这种链接的不记
  v_forum := coalesce(substring(p_link from '[?&]id=([A-Za-z0-9_-]{6,40})'), case when trim(coalesce(p_link, '')) ~ '^[A-Za-z0-9_-]{6,40}$' then trim(p_link) end);
  v_keep := case p_keep when 'same' then true when 'new' then false else null end;
  if v_forum is not null and exists (select 1 from submission where forum = v_forum and id is distinct from p_id) then raise exception '这个帖子已经登记过'; end if;
  if p_id is null then
    insert into submission (project_id, relation, venue, cycle, forum, number, title, status, scale, keep_reviewers, ac_overall, ac_text, source, created_by)
      values (p_project, coalesce(p_relation, 'self'), trim(p_venue), v_cycle, v_forum, p_number, trim(p_title), coalesce(p_status, 'review'), coalesce(p_scale, 5), v_keep, p_ac_overall, nullif(trim(coalesce(p_ac_text, '')), ''), 'manual', app_uid())
      returning id into v_id;
  elsif s.source = 'manual' then
    update submission set relation = coalesce(p_relation, relation), venue = trim(p_venue), cycle = v_cycle, forum = v_forum, number = p_number, title = trim(p_title), status = coalesce(p_status, status),
      scale = coalesce(p_scale, scale), keep_reviewers = v_keep, ac_overall = p_ac_overall, ac_text = nullif(trim(coalesce(p_ac_text, '')), '') where id = p_id;
    v_id := p_id;
  else
    -- 导入的：只改状态和 AC 的总评、意见
    perform review_score_ok(s.scale, p_ac_overall);
    update submission set status = coalesce(p_status, status), ac_overall = p_ac_overall, ac_text = coalesce(nullif(trim(coalesce(p_ac_text, '')), ''), ac_text) where id = p_id;
    v_id := p_id;
  end if;
  -- 上一轮：同一研究单元、同一关系、同一会议里更早的最近一轮
  update submission x set prev_id = (select y.id from submission y where y.project_id = x.project_id and y.relation = x.relation and y.venue = x.venue and y.cycle < x.cycle order by y.cycle desc limit 1)
    where x.id = v_id;
  return v_id;
end $$;

-- ---------- 打点、改错、删点 ----------
-- p_id 为空是新打点，否则改这个点（只改日期、会议或期刊、轮次、阶段稿、备注、是否桌拒；类型不改）。
-- 投稿点：p_venue、p_cycle、p_title 必填，p_number、p_link（OpenReview）、p_scale 选填，即登记一轮投稿。
-- 评审结果、被拒、撤稿：p_submission 必填（哪一轮）。录用：有登记投稿的给 p_submission，没有的（如期刊）给 p_venue、p_title。
-- 发表：p_achievement 选填（发表的是哪项成果）；不给时按 p_submission 找这一轮录用生成的成果，都没有就新起一条。
-- p_link 在录用、发表点上是论文链接或 DOI，写进成果。
create function milestone_save(p_id uuid, p_project uuid, p_kind text, p_on text, p_venue text, p_cycle text, p_submission uuid,
    p_snapshot uuid, p_note text, p_title text, p_number int, p_link text, p_scale numeric, p_desk boolean, p_achievement uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare m milestone; p project; s submission; a achievement; v_on date; v_cycle date; v_id uuid; v_ach uuid;
        v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_venue text := nullif(btrim(coalesce(p_venue, '')), '');
        v_title text := nullif(btrim(coalesce(p_title, '')), ''); v_link text := nullif(btrim(coalesce(p_link, '')), ''); v_doi text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if coalesce(p_on, '') <> '' then
    if p_on !~ '^\d{4}-\d{2}-\d{2}' then raise exception '日期写成 年-月-日'; end if;
    v_on := left(p_on, 10)::date;
    if v_on > app_today() then raise exception '日期不能晚于今天'; end if;
  end if;
  if coalesce(p_cycle, '') <> '' then
    if p_cycle !~ '^\d{4}-\d{2}' then raise exception '轮次写成 年-月'; end if;
    v_cycle := (left(p_cycle, 7) || '-01')::date;
  end if;
  if length(v_note) > 1000 then raise exception '备注不超过 1000 字'; end if;
  if length(v_venue) > 200 then raise exception '会议或期刊不超过 200 字'; end if;
  -- 链接或 DOI：doi.org 链接、10. 开头的记成 DOI，其余须是 http(s) 链接
  if v_link is not null then
    v_doi := substring(v_link from '^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)?(10\.[0-9]{4,9}/\S+)$');
    if v_doi is not null then v_link := null;
    elsif v_link !~* '^https?://\S+$' or length(v_link) > 500 then raise exception '链接须以 http:// 或 https:// 开头，或填 DOI（10. 开头）'; end if;
  end if;

  -- ---------- 改错 ----------
  if p_id is not null then
    select * into m from milestone where id = p_id for update;
    if not found then raise exception '没有这个里程碑'; end if;
    if not can_fix_milestone(m.project_id) then raise exception '只有研究单元负责人、名单里的人、财务岗和中心负责人可以修改' using errcode = '42501'; end if;
    if p_snapshot is not null and not exists (select 1 from snapshot x where x.id = p_snapshot and x.project_id = m.project_id and x.person_id is null) then
      raise exception '这份阶段稿不是这个研究单元的';
    end if;
    update milestone set on_date = coalesce(v_on, on_date), snapshot_id = p_snapshot, note = v_note,
      venue = case when submission_id is null then coalesce(v_venue, venue) else venue end,
      cycle = case when submission_id is null then coalesce(v_cycle, cycle) else cycle end,
      desk = case when kind = 'reject' and submission_id is null then coalesce(p_desk, desk) else desk end,
      updated_at = now()
     where id = p_id returning * into m;
    -- 投稿点的日期就是这一轮的投稿日
    if m.kind = 'submit' and m.submission_id is not null and v_on is not null then
      update submission set submitted_on = v_on where id = m.submission_id and submitted_on is distinct from v_on;
    end if;
    -- 成果的年份跟着发表点，没有发表的跟着录用点
    if m.kind in ('accept', 'publish') and v_on is not null then
      update achievement set year = extract(year from v_on)::int, updated_at = now()
       where (publish_id = m.id) or (accept_id = m.id and publish_id is null);
    end if;
    return m.id;
  end if;

  -- ---------- 新打点 ----------
  if p_kind is null or p_kind not in ('kickoff', 'draft', 'submit', 'review', 'reject', 'withdraw', 'accept', 'publish') then raise exception '里程碑的类型不对'; end if;
  select * into p from project where id = p_project and layer = 'paper';
  if not found then raise exception '请指定研究单元'; end if;
  if not can_mark_milestone(p.id) then raise exception '只有该研究单元的负责人、名单里的人和中心负责人可以打点' using errcode = '42501'; end if;
  if p.unit_status = 'ended' and p_kind in ('kickoff', 'draft', 'submit') then
    raise exception '研究单元已结束，不能再登%；评审结果、录用、发表可以补登', milestone_kind_label(p_kind);
  end if;
  if v_on is null then raise exception '请填日期'; end if;
  if p_snapshot is not null and not exists (select 1 from snapshot x where x.id = p_snapshot and x.project_id = p.id and x.person_id is null) then
    raise exception '这份阶段稿不是这个研究单元的';
  end if;
  if p_submission is not null then
    select * into s from submission where id = p_submission;
    if not found or s.project_id <> p.id then raise exception '这一轮投稿不是这个研究单元的'; end if;
  end if;

  if p_kind = 'submit' then
    if p_submission is not null then raise exception '投稿点就是登记一轮新投稿；已登记的那一轮已经有投稿点'; end if;
    v_id := submission_save(null, p.id, 'self', p_venue, p_cycle, p_number, p_title, 'review', p_link, p_scale, null, null, null);
    update submission set submitted_on = v_on where id = v_id;
    update milestone set snapshot_id = p_snapshot, note = v_note, source = 'manual', created_by = app_uid(), updated_at = now()
     where submission_id = v_id and kind = 'submit' returning id into v_id;
    return v_id;
  end if;

  if p_kind in ('review', 'reject', 'withdraw') and p_submission is null then raise exception '请选择是哪一轮投稿'; end if;
  if p_submission is not null and p_kind in ('kickoff', 'draft') then raise exception '%不挂在投稿上', milestone_kind_label(p_kind); end if;
  if p_submission is not null and exists (select 1 from milestone where submission_id = p_submission and kind = p_kind) then
    raise exception '这一轮已经登过%', milestone_kind_label(p_kind);
  end if;

  if p_submission is not null and p_kind in ('reject', 'accept', 'withdraw') then
    -- 改这一轮的状态，点由触发器生成（与在投稿登记里改状态同一条路）
    update submission set status = case p_kind when 'accept' then 'accepted' when 'withdraw' then 'withdrawn'
                                               else case when coalesce(p_desk, false) then 'desk_reject' else 'rejected' end end
     where id = p_submission;
    select id into v_id from milestone where submission_id = p_submission and kind = p_kind;
    update milestone set on_date = v_on, snapshot_id = p_snapshot, note = v_note, source = 'manual', created_by = app_uid(), updated_at = now()
     where id = v_id returning * into m;
  elsif p_submission is not null then
    -- 评审结果、发表挂在某一轮上
    select * into s from submission where id = p_submission;
    v_id := milestone_put(s, p_kind, v_on, 'manual');
    update milestone set on_date = v_on, snapshot_id = p_snapshot, note = v_note, created_by = app_uid(), updated_at = now()
     where id = v_id returning * into m;
  else
    if p_kind = 'accept' and (v_venue is null or v_title is null) then raise exception '没有登记投稿的录用，请填会议或期刊和题目'; end if;
    insert into milestone (project_id, kind, on_date, venue, cycle, desk, snapshot_id, note, source, created_by)
    values (p.id, p_kind, v_on, v_venue, v_cycle, false, p_snapshot, v_note, 'manual', app_uid())
    returning * into m;
  end if;

  -- ---------- 成果 ----------
  if p_kind = 'accept' then
    v_ach := achievement_for_accept(m, v_title);
    update achievement set title = coalesce(v_title, title), link = coalesce(v_link, link), doi = coalesce(v_doi, doi),
      year = extract(year from v_on)::int, updated_at = now() where id = v_ach;
  elsif p_kind = 'publish' then
    if p_achievement is not null then
      select * into a from achievement where id = p_achievement for update;
      if not found or a.project_id <> p.id then raise exception '这项成果不是这个研究单元的'; end if;
    elsif p_submission is not null then
      select x.* into a from achievement x join milestone y on y.id = x.accept_id where y.submission_id = p_submission for update of x;
    end if;
    if a.id is not null then
      if a.publish_id is not null then raise exception '这项成果已经登过发表'; end if;
      update achievement set publish_id = m.id, title = coalesce(v_title, title), venue = coalesce(v_venue, m.venue, venue),
        year = extract(year from v_on)::int, link = coalesce(v_link, link), doi = coalesce(v_doi, doi), updated_at = now() where id = a.id;
    else
      if coalesce(v_title, s.title) is null then raise exception '请填发表的题目'; end if;
      insert into achievement (project_id, title, venue, year, link, doi, publish_id, created_by)
      values (p.id, coalesce(v_title, s.title), coalesce(v_venue, m.venue), extract(year from v_on)::int, v_link, v_doi, m.id, app_uid());
    end if;
  end if;
  return m.id;
end $$;

-- 删点：投稿点跟着投稿登记（删这一轮投稿）；挂在某一轮上的被拒、录用、撤稿，删点即把那一轮的状态改回在审
create function milestone_delete(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare m milestone;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into m from milestone where id = p_id;
  if not found then raise exception '没有这个里程碑'; end if;
  if not can_fix_milestone(m.project_id) then raise exception '只有研究单元负责人、名单里的人、财务岗和中心负责人可以删除' using errcode = '42501'; end if;
  if m.kind = 'submit' and m.submission_id is not null then
    raise exception '投稿点跟着投稿登记：要删就删除这一轮投稿（导入的投稿不能删）';
  end if;
  if m.submission_id is not null and m.kind in ('reject', 'accept', 'withdraw')
     and exists (select 1 from submission where id = m.submission_id and milestone_kind_of_status(status) = m.kind) then
    update submission set status = 'review' where id = m.submission_id;   -- 触发器去掉这个点
  end if;
  perform milestone_drop(p_id);
end $$;

-- 改成果：题目、去向、年份、链接、DOI、作者（按名单选人，署名顺序即数组顺序）、中心以外的作者
create function achievement_save(p_id uuid, p_title text, p_venue text, p_year int, p_link text, p_doi text, p_authors uuid[], p_other text) returns void
language plpgsql security definer set search_path = public as $$
declare a achievement; u uuid; i int := 0; v_doi text := nullif(btrim(coalesce(p_doi, '')), '');
        v_link text := nullif(btrim(coalesce(p_link, '')), ''); v_title text := nullif(btrim(coalesce(p_title, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into a from achievement where id = p_id for update;
  if not found then raise exception '没有这项成果'; end if;
  if not can_fix_milestone(a.project_id) then raise exception '只有研究单元负责人、名单里的人、财务岗和中心负责人可以修改成果' using errcode = '42501'; end if;
  if v_title is null then raise exception '请填题目'; end if;
  if length(v_title) > 300 then raise exception '题目不超过 300 字'; end if;
  if p_year is not null and (p_year < 2000 or p_year > 2100) then raise exception '年份不对'; end if;
  if v_link is not null and (v_link !~* '^https?://\S+$' or length(v_link) > 500) then raise exception '链接须以 http:// 或 https:// 开头'; end if;
  if v_doi is not null then
    v_doi := substring(v_doi from '^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)?(10\.[0-9]{4,9}/\S+)$');
    if v_doi is null then raise exception 'DOI 写成 10. 开头的编号'; end if;
  end if;
  if length(p_other) > 1000 then raise exception '中心以外的作者不超过 1000 字'; end if;
  foreach u in array coalesce(p_authors, '{}') loop
    if not achievement_author_ok(a.project_id, u) then raise exception '作者只能从这个研究单元的负责人和名单里选'; end if;
  end loop;
  update achievement set title = v_title, venue = nullif(btrim(coalesce(p_venue, '')), ''), year = p_year, link = v_link, doi = v_doi,
    other_authors = nullif(btrim(coalesce(p_other, '')), ''), updated_at = now() where id = a.id;
  delete from achievement_author where achievement_id = a.id;
  foreach u in array coalesce(p_authors, '{}') loop
    i := i + 1;
    insert into achievement_author (achievement_id, user_id, ord) values (a.id, u, i) on conflict do nothing;
  end loop;
end $$;

-- ---------- 平行投稿报备：可从投稿点发起（末尾加选填的投稿点，其余同 0277） ----------
drop function submit_parallel_report(text, text, boolean, text, text, text, text);
create function submit_parallel_report(p_project text, p_partner text, p_uses_center boolean, p_corr text, p_authors text,
                                       p_doc_url text default null, p_file_urls text default null, p_milestone uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare pj text := btrim(coalesce(p_project, '')); pt text := btrim(coalesce(p_partner, '')); au text := btrim(coalesce(p_authors, ''));
        c text := btrim(p_corr); d text := nullif(btrim(coalesce(p_doc_url, '')), ''); p parallel_report; m milestone;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_milestone is not null then
    select * into m from milestone where id = p_milestone;
    if not found or m.kind <> 'submit' then raise exception '报备只能挂在投稿点上'; end if;
    if not can_mark_milestone(m.project_id) then raise exception '只能从本人所在研究单元的投稿点发起报备' using errcode = '42501'; end if;
  end if;
  perform parallel_report_check(pj, pt, p_uses_center, c, au, d);
  insert into parallel_report (user_id, project_name, partner, uses_center, corr, authors, doc_url, file_urls, milestone_id)
  values (app_uid(), pj, pt, p_uses_center, c, au, d, parallel_report_links(p_file_urls), p_milestone)
  returning * into p;
  perform parallel_report_tell_acceptors(format('平行投稿报备待受理（第 %s 号）：%s 提交，项目「%s」，合作单位「%s」。请到正则「平行投稿报备」受理登记或退回。',
    p.seq, (select name from app_user where id = p.user_id), left(p.project_name, 80), left(p.partner, 80)));
  return p.seq;
end $$;

-- 末尾加投稿点、研究单元（只在报备本来看得到的人那里出现）
create or replace view api.parallel_report as
  select r.id, r.seq, r.status, parallel_report_status_label(r.status) as status_label,
         r.project_name, r.partner, r.uses_center, r.corr, r.authors, r.doc_url, r.file_urls,
         r.note, r.submitted_at, r.created_at, r.updated_at, r.decided_at,
         u.name as user_name, d.name as decided_by_name,
         (r.user_id = app_uid()) as mine,
         (r.user_id = app_uid() and r.status in ('pending', 'returned')) as can_edit,
         (r.status = 'pending' and parallel_report_can_accept()) as can_accept,
         r.milestone_id, m.project_id as unit_id, pj.code as unit_code, pj.name as unit_name, m.venue as milestone_venue, m.cycle as milestone_cycle
  from parallel_report r join app_user u on u.id = r.user_id left join app_user d on d.id = r.decided_by
  left join milestone m on m.id = r.milestone_id left join project pj on pj.id = m.project_id
  where app_role() is not null and (r.user_id = app_uid() or parallel_report_can_accept());

-- ---------- 论文支持：可从成果发起（末尾加选填的成果，其余同 0273） ----------
drop function register_paper_post(text, text, numeric, int);
create function register_paper_post(p_url text, p_brief text default null, p_amount numeric default null, p_days int default null, p_achievement uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare hid text := paper_post_parse(p_url); b text := nullif(btrim(regexp_replace(coalesce(p_brief, ''), '\s+', ' ', 'g')), '');
        s paper_post_setting; n int; old int; a achievement;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if (p_amount is not null or p_days is not null) and app_role() is distinct from 'director' then
    raise exception '币额和期限由中心负责人改' using errcode = '42501';
  end if;
  if p_achievement is not null then
    select * into a from achievement where id = p_achievement;
    if not found then raise exception '没有这项成果'; end if;
    if not (can_mark_milestone(a.project_id) or exists (select 1 from achievement_author x where x.achievement_id = a.id and x.user_id = app_uid())) then
      raise exception '只有成果的作者、所在研究单元的负责人和名单里的人可以从成果发起论文支持' using errcode = '42501';
    end if;
  end if;
  if hid is null then raise exception '请填 Hugging Face 论文页链接（huggingface.co/papers/<arXiv 编号>）或 arXiv 链接'; end if;
  if p_amount is not null and (p_amount <= 0 or p_amount > 100) then raise exception '币额须大于 0、不超过 100'; end if;
  if p_days is not null and (p_days < 1 or p_days > 60) then raise exception '期限须在 1 到 60 天之间'; end if;
  if length(b) > 200 then raise exception '一句话摘要不超过 200 字'; end if;
  select seq into old from paper_post where hf_id = hid and status <> 'withdrawn';
  if found then raise exception '这篇论文已经登记过了（第 % 号）', old; end if;
  if (select count(*) from paper_post where user_id = app_uid() and created_at > now() - interval '1 hour') >= 10 then
    raise exception '一小时内登记太多了，请稍后再试';
  end if;
  select * into s from paper_post_setting;
  insert into paper_post (user_id, hf_id, brief, amount, days, achievement_id)
  values (app_uid(), hid, b, coalesce(round(p_amount, 2), s.amount), coalesce(p_days, s.days), p_achievement)
  returning seq into n;
  return n;
end $$;

create or replace view api.paper_post as
  select p.id, p.seq, p.hf_id, paper_post_url(p.hf_id) as url, p.title, p.summary, p.brief, p.authors, p.status,
         paper_post_status_label(p.status) as status_label, p.amount, p.days, p.deadline, p.opened_at, p.closed_at, p.closed_count,
         p.closed_unmatched, p.verified_at,
         p.created_at, u.name as user_name, (p.user_id = app_uid()) as mine,
         (select count(*) from paper_support x where x.paper_post_id = p.id)::int as support_count,
         exists (select 1 from paper_support x where x.paper_post_id = p.id and x.user_id = app_uid()) as i_supported,
         (p.status = 'open' and p.deadline > app_now() and p.user_id <> app_uid()
           and not exists (select 1 from paper_support x where x.paper_post_id = p.id and x.user_id = app_uid())) as can_support,
         (app_role() = 'director') as can_edit,
         o.status as feishu_state, o.last_error as feishu_error,
         p.achievement_id
  from paper_post p join app_user u on u.id = p.user_id left join feishu_outbox o on o.id = p.outbox_id
  where app_uid() is not null and (p.status <> 'withdrawn' or p.user_id = app_uid() or app_role() = 'director');

-- ---------- 读 ----------
-- 里程碑：与投稿登记同一可见范围（can_see_review）。sort_on 是时间线上的位置：日期，没有的取投稿日、轮次。
-- period_start 是日期所在的期（两周一期，与迭代历史同一口径）；没有日期的为空。
create view api.milestone as
  select m.id, m.project_id, pj.code, pj.name, pj.unit_status, pj.parent_id as topic_id, t.code as topic_code, t.name as topic_name,
         m.kind, milestone_kind_label(m.kind) as kind_label, m.on_date,
         coalesce(m.on_date, s.submitted_on, m.cycle, (m.created_at at time zone 'Asia/Shanghai')::date) as sort_on,
         milestone_kind_ord(m.kind) as kind_ord,
         case when m.on_date is not null then token_period(m.on_date) end as period_start,
         m.venue, m.cycle, m.relation, m.desk, m.submission_id, s.title as submission_title, s.status as submission_status, s.number as submission_number, s.forum,
         m.snapshot_id, sn.seq as snapshot_seq, m.note, m.source, cu.name as created_by_name, m.created_at,
         (select x.id from achievement x where x.accept_id = m.id or x.publish_id = m.id limit 1) as achievement_id,
         can_fix_milestone(m.project_id) as can_edit
  from milestone m join project pj on pj.id = m.project_id left join project t on t.id = pj.parent_id
  left join submission s on s.id = m.submission_id left join snapshot sn on sn.id = m.snapshot_id
  left join app_user cu on cu.id = m.created_by
  where can_see_review(m.project_id);

-- 成果：登录即可见。status：发表了的为 published，否则 accepted
create view api.achievement as
  select a.id, a.project_id, pj.code, pj.name, pj.parent_id as topic_id, t.code as topic_code, t.name as topic_name,
         a.title, a.venue, a.year, a.link, a.doi, a.other_authors,
         coalesce((select array_agg(x.user_id order by x.ord) from achievement_author x where x.achievement_id = a.id), '{}') as author_ids,
         (select string_agg(u.name, '、' order by x.ord) from achievement_author x join app_user u on u.id = x.user_id where x.achievement_id = a.id) as author_names,
         a.accept_id, ma.on_date as accept_on, a.publish_id, mp.on_date as publish_on,
         case when a.publish_id is not null then 'published' else 'accepted' end as status,
         coalesce(ma.submission_id, mp.submission_id) as submission_id,
         cu.name as created_by_name, a.created_at, a.updated_at,
         can_fix_milestone(a.project_id) as can_edit,
         (can_mark_milestone(a.project_id) or exists (select 1 from achievement_author x where x.achievement_id = a.id and x.user_id = app_uid())) as can_post
  from achievement a join project pj on pj.id = a.project_id left join project t on t.id = pj.parent_id
  left join milestone ma on ma.id = a.accept_id left join milestone mp on mp.id = a.publish_id
  left join app_user cu on cu.id = a.created_by
  where app_role() is not null;

-- 研究目录：最近里程碑改取里程碑（本稿最近的一个点）。列不变；milestone_status 在投稿、评审结果点上照旧是那一轮投稿的状态，
-- 其余按类型（desk_reject、rejected、withdrawn、accepted、published，开题、完整稿为 kickoff、draft）；末尾加 milestone_kind、milestone_on。其余同 0301。
create or replace view api.research_unit as
select p.id, p.code, p.name,
       p.parent_id as topic_id, t.code as topic_code, t.name as topic_name,
       p.owner_id, u.name as owner_name,
       p.unit_status, p.recruiting, p.aldine_main,
       token_period(app_today()) as period_start,
       s.id as snapshot_id, (s.id is not null) as snapshot_in,
       coalesce(b.filled, false) as biweekly_in, b.missed as biweekly_missed,
       m.venue as milestone_venue, m.cycle as milestone_cycle, m.status as milestone_status, m.relation as milestone_relation,
       (p.owner_id = app_uid() or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = app_uid() and pm.left_on is null)) as mine,
       m.kind as milestone_kind, m.on_date as milestone_on
  from project p
  left join project t on t.id = p.parent_id
  left join app_user u on u.id = p.owner_id
  left join lateral (select x.id from snapshot x where x.project_id = p.id and x.person_id is null and x.period_start = token_period(app_today())
                     order by x.seq desc limit 1) s on true
  left join api.biweekly_status b on b.project_id = p.id
  left join lateral (select x.venue, x.cycle, x.relation, x.kind, x.on_date,
                            case when x.kind in ('submit', 'review') then y.status
                                 when x.kind = 'reject' then case when x.desk then 'desk_reject' else 'rejected' end
                                 else case x.kind when 'accept' then 'accepted' when 'publish' then 'published' when 'withdraw' then 'withdrawn' else x.kind end end as status
                       from milestone x left join submission y on y.id = x.submission_id
                      where x.project_id = p.id and x.relation = 'self'
                      order by coalesce(x.on_date, y.submitted_on, x.cycle, (x.created_at at time zone 'Asia/Shanghai')::date) desc, milestone_kind_ord(x.kind) desc, x.created_at desc limit 1) m on true
 where p.layer = 'paper' and app_role() is not null
   and (p.active or has_perm('budget.setup') or p.owner_id = app_uid() or app_role() = 'director'
        or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = app_uid() and pm.left_on is null));

grant select on api.milestone, api.achievement, api.research_unit, api.parallel_report, api.paper_post to app_api;
grant execute on function milestone_kind_label(text), milestone_kind_ord(text), milestone_kind_of_status(text),
  can_mark_milestone(uuid), can_fix_milestone(uuid) to app_api;
select expose('milestone_save(uuid, uuid, text, text, text, text, uuid, uuid, text, text, int, text, numeric, boolean, uuid)',
              'milestone_delete(uuid)', 'achievement_save(uuid, text, text, int, text, text, uuid[], text)',
              'submit_parallel_report(text, text, boolean, text, text, text, text, uuid)',
              'register_paper_post(text, text, numeric, int, uuid)');
revoke all on function achievement_for_accept(milestone, text), milestone_drop(uuid), milestone_put(submission, text, date, text),
  achievement_author_ok(uuid, uuid) from public;

-- ---------- 回填：已登的各轮投稿 → 投稿点、评审结果点、被拒点（幂等：(submission_id, kind) 唯一，已有的跳过） ----------
insert into milestone (project_id, kind, on_date, venue, cycle, relation, submission_id, source, created_by)
select s.project_id, 'submit', s.submitted_on, s.venue, s.cycle, s.relation, s.id, 'backfill', s.created_by
  from submission s
on conflict (submission_id, kind) where submission_id is not null do nothing;

insert into milestone (project_id, kind, on_date, venue, cycle, relation, submission_id, source, created_by)
select s.project_id, 'review', null, s.venue, s.cycle, s.relation, s.id, 'backfill', s.created_by
  from submission s where exists (select 1 from submission_review r where r.submission_id = s.id)
on conflict (submission_id, kind) where submission_id is not null do nothing;

insert into milestone (project_id, kind, on_date, venue, cycle, relation, desk, submission_id, source, created_by)
select s.project_id, milestone_kind_of_status(s.status), null, s.venue, s.cycle, s.relation, s.status = 'desk_reject', s.id, 'backfill', s.created_by
  from submission s where milestone_kind_of_status(s.status) is not null
on conflict (submission_id, kind) where submission_id is not null do nothing;

-- 回填里若有已录用的本稿（现有数据没有），照样生成成果
insert into achievement (project_id, title, venue, year, accept_id, created_by)
select m.project_id, s.title, m.venue, extract(year from coalesce(m.on_date, s.submitted_on, m.cycle))::int, m.id, m.created_by
  from milestone m join submission s on s.id = m.submission_id
 where m.kind = 'accept' and m.relation = 'self'
on conflict (accept_id) do nothing;
