-- 0770 ARR 投稿登记（中心负责人 2026-12-28）
--   每一轮先登记要投的稿子，再由中心负责人决定，通过以后才请担保人。顺序不能倒。
--   一、名额：ARR 规定一个人一轮最多署名 20 篇、第一作者或共同一作最多 5 篇。先受限的那位作者由设置指定（arr_tracked），
--       凡有这位作者署名的稿子都要在这里登记，中心以外的也一样；20 篇只按登记数，没有「线下另有几篇」。
--   二、登记：研究单元负责人登记；中心以外的由那位作者本人、中心负责人或秘书登记。是否重投、上一轮主审分必填，
--       系统里有上一轮投稿的自动带出，不照抄。
--   三、决定：走中心负责人的「决定」（center_decision），通过、退回，或建议换一个会。上一版 1.5 分的下一轮不能投，1 分的不能再投；
--       超过名额的，数据库不让通过。同一轮的通过一个一个来（锁住这一轮），两个人同时点也不会超。
--   四、担保：登记通过以后才能请；一个人一轮最多担保 2 篇（官方规定），原来填得更高的按 2 算。
--       撤回、换会、退回的登记，名额和担保一并退出来。
--   五、投稿登记进系统以后，按轮次的年月自动对上这份登记。
--   以前的轮次、担保人和担保记录都保留。登记和决定都不发通知；待办不加新的一类，等决定的照旧在「决定」里。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/hr.md、unit-owner.md、director.md）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0770：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、表 ----------
-- 轮次：截稿时间、按哪个时区填的、登记截止日。month 是这一轮的年月，认「下一轮」和对投稿都按它
alter table arr_cycle add column if not exists month date check (month = date_trunc('month', month)::date);
alter table arr_cycle add column if not exists deadline timestamptz;
alter table arr_cycle add column if not exists tz text check (tz in ('AoE', 'Asia/Shanghai'));
alter table arr_cycle add column if not exists closes_on date;
create or replace trigger audit after insert or update or delete on arr_cycle for each row execute function trg_audit();

-- ARR 公布的轮次年月；以后开的轮次自动算进来
insert into path_param (key, value) values ('arr_schedule', '["2026-03","2026-05","2026-08","2026-10","2027-01"]'::jsonb) on conflict (key) do nothing;

-- 名额要盯的作者：人和上限在设置里填，不写死
create table if not exists arr_tracked (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null unique references person(id),
  cap        int not null default 20 check (cap between 1 and 100),
  aliases    text[] not null default '{}',     -- 英文名等别的写法：登记时手填了这些名字，也算这位作者
  active     boolean not null default true,
  updated_by uuid references app_user(id),
  updated_at timestamptz not null default now()
);

create table if not exists arr_registration (
  id            uuid primary key default gen_random_uuid(),
  cycle         text not null references arr_cycle(name),
  project_id    uuid references project(id),       -- 空的是中心以外的投稿
  contact       text check (length(contact) between 1 and 100),   -- 中心以外的：负责联系的人
  title         text not null check (length(title) between 1 and 300),
  track         text not null check (length(track) between 1 and 100),
  resub         boolean not null,
  prev_id       uuid references submission(id) on delete set null,
  prev_cycle    date check (prev_cycle = date_trunc('month', prev_cycle)::date),
  prev_score    numeric(3,1),                      -- 手填的主审分；投稿记录里有的以投稿记录为准
  prev_none     boolean not null default false,    -- 注明「结果还没出」
  prev_mean     numeric(4,2),
  keep_reviewers boolean,
  keep_ac       boolean,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'returned', 'moved', 'withdrawn', 'expired')),
  suggest_venue text,
  decide_note   text,
  decided_by    uuid references app_user(id),
  decided_at    timestamptz,
  submission_id uuid references submission(id) on delete set null,
  created_by    uuid not null references app_user(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint arr_reg_where check (project_id is not null or contact is not null),
  constraint arr_reg_prev check (not resub or prev_id is not null or prev_cycle is not null)
);
create unique index if not exists arr_reg_one_live on arr_registration (cycle, project_id) where status in ('pending', 'approved', 'returned');
create unique index if not exists arr_reg_submission on arr_registration (submission_id) where submission_id is not null;

create table if not exists arr_reg_author (
  reg_id    uuid not null references arr_registration(id) on delete cascade,
  ord       int not null check (ord >= 1),
  person_id uuid references person(id),            -- 空的是系统里没有的人
  name      text not null check (length(name) between 1 and 80),
  joint     boolean not null default false,        -- 共同一作
  primary key (reg_id, ord)
);
create unique index if not exists arr_reg_author_once on arr_reg_author (reg_id, person_id) where person_id is not null;
create index if not exists arr_reg_author_person on arr_reg_author (person_id);
select seal('arr_tracked', 'arr_registration', 'arr_reg_author');
create or replace trigger audit after insert or update or delete on arr_tracked      for each row execute function trg_audit();
create or replace trigger audit after insert or update or delete on arr_registration for each row execute function trg_audit();
create or replace trigger audit after insert or update or delete on arr_reg_author   for each row execute function trg_audit();

-- 担保挂到登记上；中心以外的投稿没有研究单元，担保人也可以不在系统里
alter table arr_claim add column if not exists reg_id uuid references arr_registration(id);
alter table arr_claim add column if not exists sponsor_name text check (length(sponsor_name) between 1 and 80);
alter table arr_claim alter column project_id drop not null;
alter table arr_claim alter column sponsor_id drop not null;
alter table arr_claim drop constraint if exists arr_claim_where;
alter table arr_claim add constraint arr_claim_where check (project_id is not null or reg_id is not null);
alter table arr_claim drop constraint if exists arr_claim_who;
alter table arr_claim add constraint arr_claim_who check (sponsor_id is not null or sponsor_name is not null);
create unique index if not exists arr_claim_one_reg on arr_claim (reg_id) where status in ('pending', 'agreed');

-- 担保人能担保的方向：2027 年 1 月起，靠主要 NLP 会议以外的论文取得资格的，只能担保对应方向的投稿
alter table arr_sponsor add column if not exists tracks text check (length(tracks) <= 200);

-- ---------- 二、几处共用的算法 ----------
create or replace function arr_norm(p text) returns text language sql immutable as $$ select regexp_replace(lower(coalesce(p, '')), '[\s.,，、·・''’-]+', '', 'g') $$;

-- 中心以外的投稿由谁登记：名额要盯的那位作者本人、中心负责人、秘书岗
create or replace function arr_outside_manager() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_role() = 'director' or has_perm('budget.evaluate')
    or exists (select 1 from arr_tracked t join person p on p.id = t.person_id where t.active and p.user_id = app_uid()), false) $$;
create or replace function arr_can_edit(r arr_registration) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case when r.project_id is null then arr_outside_manager()
    else app_role() = 'director' or exists (select 1 from project p where p.id = r.project_id and p.owner_id = app_uid()) end, false) $$;
-- 上一轮的分数是评审材料：看得到这个研究单元评审的人（can_see_review，沿用原来的规矩）、中心以外投稿的登记人、作者本人才看得到
create or replace function arr_can_score(r arr_registration) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case when r.project_id is null then arr_outside_manager() else can_see_review(r.project_id) end
    or exists (select 1 from arr_reg_author a join person p on p.id = a.person_id where a.reg_id = r.id and p.user_id = app_uid()), false) $$;

-- 这个研究单元在 p_before 以前最近一轮 ARR 投稿（本稿）
create or replace function arr_prev(p_project uuid, p_before date) returns submission language sql stable security definer set search_path = public as $$
  select s from submission s where s.project_id = p_project and s.relation = 'self' and arr_venue(s.venue) and s.cycle < p_before order by s.cycle desc, s.imported_at desc limit 1 $$;
-- 某一轮之后的下一轮：ARR 公布的年月，加上这里开过的轮次
create or replace function arr_next(p_month date) returns date language sql stable security definer set search_path = public as $$
  select min(m) from (select (x || '-01')::date as m from path_param, jsonb_array_elements_text(value) x where key = 'arr_schedule'
    union select month from arr_cycle where month is not null) s where m > p_month $$;

-- 某一轮之前的一轮（页面填表时用来提醒 1.5 分的）
create or replace function arr_before(p_month date) returns date language sql stable security definer set search_path = public as $$
  select max(m) from (select (x || '-01')::date as m from path_param, jsonb_array_elements_text(value) x where key = 'arr_schedule'
    union select month from arr_cycle where month is not null) s where m < p_month $$;

-- 一个人在这一轮署名几篇（p_first 只数第一作者和共同一作）
create or replace function arr_count(p_person uuid, p_cycle text, p_status text[], p_first boolean default false, p_except uuid default null) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from arr_reg_author a join arr_registration r on r.id = a.reg_id
  where a.person_id = p_person and r.cycle = p_cycle and r.status = any (p_status) and r.id is distinct from p_except and (not p_first or a.ord = 1 or a.joint) $$;

-- 一份登记现在有哪些问题。block 为真的不能通过；其余只是提醒。页面按 code 写话，报错用 arr_issue_text
create or replace function arr_reg_issues(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r arr_registration; mon date; s submission; sc numeric; pc date; nx date; out jsonb := '[]'; x record;
begin
  select * into r from arr_registration where id = p_id;
  if not found or r.status not in ('pending', 'approved', 'returned') then return out; end if;
  select month into mon from arr_cycle where name = r.cycle;
  if r.resub then
    select * into s from submission where id = r.prev_id;
    sc := coalesce(s.ac_overall, r.prev_score); pc := coalesce(s.cycle, r.prev_cycle); nx := arr_next(pc);
    if sc <= 1 or (r.project_id is not null and exists (select 1 from submission y where y.project_id = r.project_id and y.relation = 'self' and arr_venue(y.venue) and y.cycle < mon and y.ac_overall <= 1)) then
      out := out || jsonb_build_object('code', 'score1', 'block', true);
    elsif sc <= 1.5 and (nx is null or mon <= nx) then
      out := out || jsonb_build_object('code', 'score15', 'block', true, 'prev', to_char(pc, 'YYYY-MM'));
    elsif sc is null then out := out || jsonb_build_object('code', 'no_score', 'block', false); end if;
    if s.status = 'withdrawn' then out := out || jsonb_build_object('code', 'prev_withdrawn', 'block', false); end if;
  elsif r.project_id is not null then
    s := arr_prev(r.project_id, mon);
    if s.id is not null then out := out || jsonb_build_object('code', 'not_resub', 'block', false, 'prev', to_char(s.cycle, 'YYYY-MM'), 'score', s.ac_overall); end if;
  end if;
  for x in select p.name, coalesce(t.cap, 20) as cap, (a.ord = 1 or a.joint) as lead,
      arr_count(p.id, r.cycle, '{approved}', false, r.id) as n, arr_count(p.id, r.cycle, '{approved,pending}', false, r.id) + 1 as m,
      arr_count(p.id, r.cycle, '{approved}', true, r.id) as fn, arr_count(p.id, r.cycle, '{approved,pending}', true, r.id) + 1 as fm
    from arr_reg_author a join person p on p.id = a.person_id left join arr_tracked t on t.person_id = p.id and t.active where a.reg_id = r.id order by a.ord
  loop
    if x.n >= x.cap then out := out || jsonb_build_object('code', 'cap', 'block', true, 'who', x.name, 'n', x.n, 'cap', x.cap);
    elsif x.m > x.cap then out := out || jsonb_build_object('code', 'cap_tight', 'block', false, 'who', x.name, 'n', x.m, 'cap', x.cap); end if;
    if x.lead and x.fn >= 5 then out := out || jsonb_build_object('code', 'first', 'block', true, 'who', x.name, 'n', x.fn, 'cap', 5);
    elsif x.lead and x.fm > 5 then out := out || jsonb_build_object('code', 'first_tight', 'block', false, 'who', x.name, 'n', x.fm, 'cap', 5); end if;
  end loop;
  return out;
end $$;
create or replace function arr_issue_text(p jsonb) returns text language sql immutable as $$
  select case p->>'code'
    when 'score1' then '以前的版本主审分是 1 分，按 ARR 规定不能再投'
    when 'score15' then format('上一版（%s）主审分是 1.5 分，按 ARR 规定下一轮不能重投，要再隔一轮', p->>'prev')
    when 'cap' then format('%s 这一轮已通过 %s 篇，达到上限 %s 篇', p->>'who', p->>'n', p->>'cap')
    when 'first' then format('%s 这一轮作为第一作者或共同一作已通过 %s 篇，达到上限 %s 篇', p->>'who', p->>'n', p->>'cap') end $$;
-- 视图里用到的开给接口角色（不在接口清单里，外面调不到）；其余只在库里用
select expose('arr_outside_manager()', 'arr_can_edit(arr_registration)', 'arr_can_score(arr_registration)', 'arr_prev(uuid, date)', 'arr_before(date)', 'arr_count(uuid, text, text[], boolean, uuid)', 'arr_reg_issues(uuid)');
revoke execute on function arr_next(date), arr_issue_text(jsonb), arr_norm(text) from public;

-- 登记撤回、换会、退回以后，担保人的名额退出来
create or replace function arr_free_claim(p_reg uuid, p_note text) returns void language sql security definer set search_path = public as $$
  update arr_claim set status = 'withdrawn', decided_at = coalesce(decided_at, now()), note = p_note where reg_id = p_reg and status in ('pending', 'agreed') $$;
revoke execute on function arr_free_claim(uuid, text) from public;

-- ---------- 三、设置：轮次、要盯的作者 ----------
create or replace function arr_cycle_when(p_on date, p_time text, p_tz text) returns timestamptz language plpgsql immutable as $$
declare tm text := coalesce(nullif(btrim(p_time), ''), '23:59');
begin
  if p_on is null then raise exception '请填写截稿日'; end if;
  if tm !~ '^([01]?\d|2[0-3]):[0-5]\d$' then raise exception '截稿时刻请写成 23:59 这样'; end if;
  return (p_on + tm::time) at time zone case p_tz when 'AoE' then interval '-12 hours' else interval '8 hours' end;
end $$;
revoke execute on function arr_cycle_when(date, text, text) from public;
create or replace function arr_cycle_check(p_on date, p_time text, p_tz text, p_closes date) returns timestamptz language plpgsql stable set search_path = public as $$
declare d timestamptz;
begin
  if p_tz not in ('AoE', 'Asia/Shanghai') then raise exception '时区只能选 AoE 或北京时间'; end if;
  d := arr_cycle_when(p_on, p_time, p_tz);
  if p_closes is null then raise exception '请填写登记截止日'; end if;
  if p_closes > (d at time zone 'Asia/Shanghai')::date then raise exception '登记截止日不能晚于截稿日'; end if;
  return d;
end $$;
revoke execute on function arr_cycle_check(date, text, text, date) from public;

drop function if exists open_arr_cycle(text);
create or replace function open_arr_cycle(p_name text, p_deadline_on date, p_closes_on date, p_deadline_time text default '23:59', p_tz text default 'AoE') returns void
language plpgsql security definer set search_path = public as $$
declare n text := btrim(coalesce(p_name, '')); z text := coalesce(p_tz, 'AoE'); d timestamptz; c record;
begin
  perform need_perm('people.manage');
  if n = '' then raise exception '请填写轮次名称，例如 2026 年 12 月'; end if;
  if length(n) > 30 then raise exception '轮次名称不得超过 30 个字'; end if;
  if exists (select 1 from arr_cycle where name = n) then raise exception '已有名为「%」的轮次', n; end if;
  d := arr_cycle_check(p_deadline_on, p_deadline_time, z, p_closes_on);
  -- 上一轮没答复的担保申请、没决定的登记随之结束；已通过、已同意的保留
  for c in update arr_claim set status = 'expired', decided_at = now(), note = '新一轮已开启，未答复的申请结束'
           where status = 'pending' returning * loop
    perform notify_user(u, format('ARR 担保申请已结束：研究单元「%s」在「%s」一轮请 %s 担保的申请未获答复，新一轮「%s」已开启，该申请结束。如仍需担保，请在新一轮重新申请',
      coalesce((select name from project where id = c.project_id), (select title from arr_registration where id = c.reg_id)), c.cycle, (select name from app_user where id = c.sponsor_id), n))
    from unnest(array[c.asked_by, c.sponsor_id]) u group by u;
  end loop;
  for c in select id, status from arr_registration where status in ('pending', 'returned') loop
    perform center_close('arr_register', c.id, null, 'withdrawn', '新一轮已开启');
    update arr_registration set status = 'expired', updated_at = now() where id = c.id;
  end loop;
  insert into arr_cycle (name, opened_by, month, deadline, tz, closes_on) values (n, app_uid(), date_trunc('month', p_deadline_on)::date, d, z, p_closes_on);
end $$;
-- 改本轮的截稿时间和登记截止日（以前开的轮次没有填过，也在这里补）
create or replace function set_arr_cycle(p_deadline_on date, p_closes_on date, p_deadline_time text default '23:59', p_tz text default 'AoE') returns void
language plpgsql security definer set search_path = public as $$
declare z text := coalesce(p_tz, 'AoE'); d timestamptz;
begin
  perform need_perm('people.manage');
  if arr_current() is null then raise exception '尚未开启 ARR 轮次'; end if;
  d := arr_cycle_check(p_deadline_on, p_deadline_time, z, p_closes_on);
  update arr_cycle set month = date_trunc('month', p_deadline_on)::date, deadline = d, tz = z, closes_on = p_closes_on where name = arr_current();
end $$;

create or replace function save_arr_tracked(p_person uuid, p_cap int default 20, p_aliases text default null, p_active boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare al text[]; nm text;
begin
  perform need_perm('people.manage');
  select name into nm from person where id = p_person;
  if not found then raise exception '人员不存在'; end if;
  if p_cap is null or p_cap < 1 or p_cap > 100 then raise exception '每轮上限须在 1 到 100 之间'; end if;
  select coalesce(array_agg(btrim(x)), '{}') into al from regexp_split_to_table(coalesce(p_aliases, ''), '[;；\n]') x where btrim(x) <> '';
  insert into arr_tracked (person_id, cap, aliases, active, updated_by) values (p_person, p_cap, al, coalesce(p_active, true), app_uid())
  on conflict (person_id) do update set cap = excluded.cap, aliases = excluded.aliases, active = excluded.active, updated_by = app_uid(), updated_at = now();
  -- 本轮已经登记、手填成名字的，认到这位作者
  if coalesce(p_active, true) then
    update arr_reg_author a set person_id = p_person, name = nm from arr_registration r
    where r.id = a.reg_id and r.cycle = arr_current() and a.person_id is null and arr_norm(a.name) in (select arr_norm(y) from unnest(al || nm) y)
      and not exists (select 1 from arr_reg_author b where b.reg_id = a.reg_id and (b.person_id = p_person or (b.person_id is null and b.ord < a.ord and arr_norm(b.name) in (select arr_norm(y) from unnest(al || nm) y))));
  end if;
end $$;

-- ---------- 四、登记 ----------
-- p_authors：按署名顺序的 [{"person_id":…,"name":…,"joint":true}]，系统里有的给 person_id，没有的只给 name
create or replace function register_arr(p_id uuid, p_project uuid, p_contact text, p_title text, p_track text, p_authors jsonb, p_tracked boolean, p_resub boolean,
  p_prev_cycle text default null, p_prev_score numeric default null, p_prev_none boolean default false, p_prev_mean numeric default null,
  p_keep_reviewers boolean default null, p_keep_ac boolean default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare o arr_registration; r arr_registration; cy arr_cycle; u project; s submission; x jsonb; i int := 0; pid uuid; nm text; ids uuid[] := '{}'; names text[] := '{}'; js boolean[] := '{}';
  hit text; who text; oa jsonb; na jsonb; same boolean := false; dir boolean := coalesce(app_role() = 'director', false);
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_id is not null then
    -- 先锁决定、再锁登记，和「决定」那边同一个次序
    perform 1 from center_decision where kind = 'arr_register' and ref_id = p_id and status = 'open' for update;
    select * into o from arr_registration where id = p_id for update;
    if not found then raise exception '这份登记不存在'; end if;
    r := o; p_project := o.project_id;
  end if;
  r.project_id := p_project;
  if not arr_can_edit(r) then
    raise exception '%', case when p_project is null then '中心以外的投稿由署名的那位老师、中心负责人或秘书登记' else '由研究单元的负责人登记' end using errcode = '42501';
  end if;
  if p_project is not null then
    select * into u from project where id = p_project;
    if u.layer <> 'paper' or not u.active or u.proposed then raise exception '只有已成立的研究单元可以登记'; end if;
  end if;
  select * into cy from arr_cycle where name = arr_current();
  if not found then raise exception '尚未开启 ARR 轮次，请联系秘书'; end if;
  if cy.month is null then raise exception '「%」一轮还没有填截稿时间，请联系秘书', cy.name; end if;
  if o.id is not null then
    if o.cycle <> cy.name then raise exception '这是「%」一轮的登记，不能再改', o.cycle; end if;
    if o.status not in ('pending', 'approved', 'returned') then raise exception '这份登记已结束，要投的请重新登记'; end if;
    if o.submission_id is not null and not dir then raise exception '稿子已经投出，登记不能再改；要改的请找中心负责人'; end if;
  elsif p_project is not null and exists (select 1 from arr_registration where cycle = cy.name and project_id = p_project and status in ('pending', 'approved', 'returned')) then
    raise exception '本研究单元在「%」一轮已经登记过', cy.name;
  end if;
  -- 登记截止以后只能改被退回的；截稿以后都不能改。中心负责人不受限
  if not dir and app_today() > (cy.deadline at time zone 'Asia/Shanghai')::date then raise exception '「%」一轮已经截稿', cy.name; end if;
  if not dir and app_today() > cy.closes_on and o.status is distinct from 'returned' then raise exception '「%」一轮的登记已于 % 截止，确实要投的请找中心负责人', cy.name, cy.closes_on; end if;

  r.cycle := cy.name; r.title := btrim(coalesce(p_title, '')); r.track := btrim(coalesce(p_track, '')); r.contact := case when p_project is null then nullif(btrim(coalesce(p_contact, '')), '') end;
  if r.title = '' then raise exception '请填写稿件题目'; end if;
  if length(r.title) > 300 then raise exception '题目不得超过 300 个字'; end if;
  if r.track = '' then raise exception '请填写投稿方向（Track）'; end if;
  if length(r.track) > 100 then raise exception '方向不得超过 100 个字'; end if;
  if p_project is null and r.contact is null then raise exception '请填写这篇稿子的联系人'; end if;
  if length(r.contact) > 100 then raise exception '联系人不得超过 100 个字'; end if;

  -- 作者
  if p_authors is null or jsonb_typeof(p_authors) <> 'array' or jsonb_array_length(p_authors) = 0 then raise exception '请按署名顺序填写作者'; end if;
  if jsonb_array_length(p_authors) > 100 then raise exception '作者不得超过 100 位'; end if;
  for x in select * from jsonb_array_elements(p_authors) loop
    i := i + 1; pid := nullif(x->>'person_id', '')::uuid; nm := btrim(coalesce(x->>'name', ''));
    if pid is null then
      if nm = '' then raise exception '第 % 位作者没有名字', i; end if;
      if length(nm) > 80 then raise exception '作者名字不得超过 80 个字'; end if;
      -- 手填的名字就是要盯的那位作者的，认到本人，免得漏算
      select p.id into pid from arr_tracked t join person p on p.id = t.person_id where t.active and arr_norm(nm) in (select arr_norm(y) from unnest(t.aliases || p.name || coalesce(p.name_en, '')) y where arr_norm(y) <> '') limit 1;
    end if;
    if pid is not null then
      select name into nm from person where id = pid;
      if not found then raise exception '第 % 位作者不在系统里', i; end if;
      if pid = any (ids) then raise exception '作者「%」填了两次', nm; end if;
    elsif exists (select 1 from generate_subscripts(names, 1) k where ids[k] is null and arr_norm(names[k]) = arr_norm(nm)) then raise exception '作者「%」填了两次', nm;
    end if;
    ids := ids || pid; names := names || nm; js := js || coalesce((x->>'joint')::boolean, false);
  end loop;
  -- 要盯的作者：单独问一次，和名单对得上才算
  select string_agg(p.name, '、' order by p.name), string_agg(p.name, '、' order by p.name) filter (where p.id = any (ids)) into who, hit from arr_tracked t join person p on p.id = t.person_id where t.active;
  if who is not null then
    if p_tracked is null then raise exception '请注明作者里有没有 %', who; end if;
    if p_tracked and hit is null then raise exception '填了有 % 署名，作者名单里却没有，请补上', who; end if;
    if not p_tracked and hit is not null then raise exception '作者名单里有 %，请把「有没有署名」改为有', hit; end if;
  end if;
  if p_project is null and hit is null then raise exception '中心以外的投稿，只有有 % 署名的才在这里登记', coalesce(who, '指定作者'); end if;

  -- 重投和上一轮的分数
  if p_resub is null then raise exception '请注明是不是重投'; end if;
  r.resub := p_resub; r.prev_id := null; r.prev_cycle := null; r.prev_score := null; r.prev_none := false; r.prev_mean := null; r.keep_reviewers := null; r.keep_ac := null;
  if p_resub then
    if p_project is not null then s := arr_prev(p_project, cy.month); end if;
    if s.id is not null then r.prev_id := s.id; r.prev_cycle := s.cycle;
    else
      if coalesce(p_prev_cycle, '') !~ '^\d{4}-(0[1-9]|1[0-2])' then raise exception '请填写上一轮的年月'; end if;
      r.prev_cycle := (left(p_prev_cycle, 7) || '-01')::date;
      if r.prev_cycle >= cy.month then raise exception '上一轮须早于本轮（%）', to_char(cy.month, 'YYYY-MM'); end if;
    end if;
    if s.ac_overall is null then
      if p_prev_score is null and not coalesce(p_prev_none, false) then raise exception '上一轮（%）还没有主审分，请填写，或注明「结果还没出」', to_char(r.prev_cycle, 'YYYY-MM'); end if;
      if p_prev_score is not null and coalesce(p_prev_none, false) then raise exception '填了主审分，就不要再选「结果还没出」'; end if;
      if p_prev_score is not null and (p_prev_score < 1 or p_prev_score > 5 or p_prev_score * 2 <> trunc(p_prev_score * 2)) then raise exception '主审分在 1 到 5 之间，每 0.5 分一档'; end if;
      r.prev_score := p_prev_score; r.prev_none := p_prev_score is null;
    end if;
    if p_prev_mean is not null and (p_prev_mean < 1 or p_prev_mean > 5) then raise exception '审稿人均分在 1 到 5 之间'; end if;
    if s.id is null or not exists (select 1 from submission_review v where v.submission_id = s.id and v.overall is not null) then r.prev_mean := p_prev_mean; end if;
    if p_keep_reviewers is null or p_keep_ac is null then raise exception '重投的请注明审稿人和 AC 是沿用还是更换'; end if;
    r.keep_reviewers := p_keep_reviewers; r.keep_ac := p_keep_ac;
  end if;

  na := (select jsonb_agg(jsonb_build_array(ids[k], arr_norm(names[k]), js[k]) order by k) from generate_subscripts(names, 1) k);
  if o.id is null then
    insert into arr_registration (cycle, project_id, contact, title, track, resub, prev_id, prev_cycle, prev_score, prev_none, prev_mean, keep_reviewers, keep_ac, created_by)
    values (r.cycle, r.project_id, r.contact, r.title, r.track, r.resub, r.prev_id, r.prev_cycle, r.prev_score, r.prev_none, r.prev_mean, r.keep_reviewers, r.keep_ac, app_uid()) returning * into r;
  else
    oa := (select jsonb_agg(jsonb_build_array(a.person_id, arr_norm(a.name), a.joint) order by a.ord) from arr_reg_author a where a.reg_id = o.id);
    -- 已通过的：只改题目、联系人、沿用与否，通过仍然有效；改了作者、方向、重投和分数，要重新决定，担保也退出来
    same := o.status = 'approved' and oa = na and (o.track, o.resub, o.prev_id, o.prev_cycle, o.prev_score, o.prev_none) is not distinct from (r.track, r.resub, r.prev_id, r.prev_cycle, r.prev_score, r.prev_none);
    update arr_registration set contact = r.contact, title = r.title, track = r.track, resub = r.resub, prev_id = r.prev_id, prev_cycle = r.prev_cycle, prev_score = r.prev_score, prev_none = r.prev_none,
      prev_mean = r.prev_mean, keep_reviewers = r.keep_reviewers, keep_ac = r.keep_ac, updated_at = now(),
      status = case when same then 'approved' else 'pending' end, decided_by = case when same then decided_by end, decided_at = case when same then decided_at end, decide_note = case when same then decide_note end
    where id = o.id returning * into r;
    if o.status = 'approved' and not same then perform arr_free_claim(o.id, '登记改过，要重新决定'); end if;
  end if;
  if oa is distinct from na then
    delete from arr_reg_author where reg_id = r.id;
    insert into arr_reg_author (reg_id, ord, person_id, name, joint) select r.id, k, ids[k], names[k], js[k] from generate_subscripts(names, 1) k;
  end if;
  if same then return r.id; end if;
  -- 送中心负责人决定；不另发通知
  perform set_config('app.center_quiet', 'on', true);
  perform center_submit('arr_register', r.id, null, format('ARR 投稿：%s', left(r.title, 100)),
    format(E'轮次：%s\n%s\n方向：%s\n作者：%s\n%s\n\n同意即通过：占用作者这一轮的名额，之后才能请担保人。', r.cycle,
      case when p_project is null then format('中心以外的投稿，联系人：%s', r.contact) else format('研究单元：%s（%s）', u.name, u.code) end, r.track,
      (select string_agg(names[k] || case when js[k] then '（共同一作）' else '' end, '、' order by k) from generate_subscripts(names, 1) k),
      case when r.resub then format('重投，上一轮 %s', to_char(r.prev_cycle, 'YYYY-MM')) else '不是重投' end), app_uid());
  perform set_config('app.center_quiet', '', true);
  return r.id;
end $$;

create or replace function withdraw_arr_registration(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration;
begin
  perform 1 from center_decision where kind = 'arr_register' and ref_id = p_id and status = 'open' for update;
  select * into r from arr_registration where id = p_id for update;
  if not found then raise exception '这份登记不存在'; end if;
  if not arr_can_edit(r) then raise exception '由登记的负责人或中心负责人撤回' using errcode = '42501'; end if;
  if r.status not in ('pending', 'approved', 'returned') then raise exception '这份登记已结束，不用撤回'; end if;
  if r.submission_id is not null and app_role() is distinct from 'director' then raise exception '稿子已经投出，名额已经用掉；确实撤了稿的，请中心负责人撤回登记' using errcode = '42501'; end if;
  perform center_close('arr_register', p_id, null, 'withdrawn', '登记人撤回');
  perform arr_free_claim(p_id, '投稿登记已撤回');
  update arr_registration set status = 'withdrawn', updated_at = now() where id = p_id;
end $$;

-- ---------- 五、中心负责人决定 ----------
alter table center_decision drop constraint if exists center_decision_kind_check;
alter table center_decision add constraint center_decision_kind_check check (kind in ('unit','tier','fixed_change','period_report','project_end','trial_appeal','admission','term_review','removal','assist_removal','post_removal','proposal','card_settle','arr_register'));
select pg_temp.fn_sub('center_kind_label(text)', $x$when 'card_settle' then '经费卡结清'$x$, $x$when 'card_settle' then '经费卡结清' when 'arr_register' then 'ARR 投稿登记'$x$);

-- p_verdict：approve 通过；move 建议换一个会（写明哪个会和理由）；return 退回补信息。已通过、还没投出的，也可以改为换会或退回
create or replace function decide_arr(p_id uuid, p_verdict text, p_venue text default null, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; nt text := nullif(btrim(coalesce(p_note, '')), ''); ve text := nullif(btrim(coalesce(p_venue, '')), ''); bad text;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  if p_verdict is null or p_verdict not in ('approve', 'move', 'return') then raise exception '请选择通过、换会或退回'; end if;
  if length(nt) > 400 then raise exception '理由不超过 400 字'; end if;
  perform 1 from center_decision where kind = 'arr_register' and ref_id = p_id and status = 'open' for update;
  select * into r from arr_registration where id = p_id for update;
  if not found then raise exception '这份登记不存在'; end if;
  if r.cycle is distinct from arr_current() then raise exception '「%」一轮已经结束', r.cycle; end if;
  if not (r.status = 'pending' or (r.status = 'approved' and p_verdict <> 'approve')) then raise exception '这份登记现在不用决定'; end if;
  if p_verdict = 'approve' then
    -- 同一轮一个一个来：等别人的通过落定以后再数
    perform 1 from arr_cycle where name = r.cycle for no key update;
    select string_agg(arr_issue_text(x), '；') into bad from jsonb_array_elements(arr_reg_issues(p_id)) x where (x->>'block')::boolean;
    if bad is not null then raise exception '不能通过：%', bad; end if;
  else
    if nt is null then raise exception '请写明理由'; end if;
    if p_verdict = 'move' and ve is null then raise exception '请写明建议投哪个会'; end if;
    if length(ve) > 100 then raise exception '会议名称不超过 100 字'; end if;
    if r.submission_id is not null then raise exception '稿子已经投出，不能再改决定；确实撤了稿的，用「撤回登记」'; end if;
    perform arr_free_claim(p_id, case p_verdict when 'move' then '投稿登记改为换会' else '投稿登记已退回' end);
  end if;
  -- 上线前就请好的担保人，登记通过以后接着用
  if p_verdict = 'approve' and r.project_id is not null then update arr_claim set reg_id = p_id where project_id = r.project_id and cycle = r.cycle and reg_id is null and status in ('pending', 'agreed'); end if;
  update arr_registration set status = case p_verdict when 'approve' then 'approved' when 'move' then 'moved' else 'returned' end,
    suggest_venue = case when p_verdict = 'move' then ve end, decide_note = nt, decided_by = app_uid(), decided_at = now(), updated_at = now() where id = p_id;
  perform center_close('arr_register', p_id, null, case p_verdict when 'approve' then 'approved' else 'returned' end, case when p_verdict = 'move' then format('建议改投 %s：%s', ve, nt) else nt end);
end $$;
select pg_temp.fn_sub('decide_center(uuid,boolean,text)', $x$  elsif d.kind = 'admission' then$x$, $x$  elsif d.kind = 'arr_register' then perform decide_arr(d.ref_id, case when p_accept then 'approve' else 'return' end, null, nt);
  elsif d.kind = 'admission' then$x$);
do $do$
declare v text := pg_get_viewdef('api.center_decision'::regclass); x text;
begin
  if position('arr_register' in v) > 0 then return; end if;
  x := replace(v, $x$ELSE NULL::text
        END AS ref_link$x$, $x$WHEN 'arr_register'::text THEN '/outcome/arr/'::text || ref_id
            ELSE NULL::text
        END AS ref_link$x$);
  if x = v then raise exception '0770：api.center_decision 找不到 ref_link'; end if;
  execute 'create or replace view api.center_decision as ' || x;
end $do$;

-- ---------- 六、担保：登记通过以后才能请，一人一轮最多 2 篇 ----------
create or replace function arr_left(p_user uuid) returns int language sql stable security definer set search_path = public as $$
  select coalesce((select case when s.qualified then greatest(0, least(s.quota, 2) - arr_used(s.user_id)) else 0 end
          from arr_sponsor s where s.user_id = p_user), 0)
$$;
drop function if exists save_arr_sponsor(uuid, boolean, int, text, int);
create or replace function save_arr_sponsor(p_user uuid, p_qualified boolean, p_quota int, p_note text default null, p_offline int default 0, p_tracks text default null) returns void
language plpgsql security definer set search_path = public as $$
declare nt text := nullif(btrim(coalesce(p_note, '')), ''); off int := coalesce(p_offline, 0); cy text := arr_current(); tr text := nullif(btrim(coalesce(p_tracks, '')), ''); n int;
begin
  perform need_perm('people.manage');
  if not exists (select 1 from app_user where id = p_user) then raise exception '人员不存在'; end if;
  if p_quota is null or p_quota < 0 or p_quota > 2 then raise exception '每轮名额须在 0 到 2 之间：ARR 规定一人一轮最多担保 2 篇'; end if;
  if off < 0 or off > 2 then raise exception '本轮线下已占须在 0 到 2 之间'; end if;
  if off > 0 and cy is null then raise exception '尚未开启 ARR 轮次，不能登记本轮线下已占'; end if;
  if nt is not null and length(nt) > 200 then raise exception '备注不得超过 200 个字'; end if;
  if length(tr) > 200 then raise exception '限定方向不得超过 200 个字'; end if;
  perform 1 from arr_sponsor where user_id = p_user for update;
  select count(*) into n from arr_claim where sponsor_id = p_user and cycle = cy and status in ('pending', 'agreed');
  if off > 0 and n + off > 2 then raise exception '此人本轮在这里已担保 % 篇，加上线下 % 篇超过 2 篇，请先撤回一项担保', n, off; end if;
  insert into arr_sponsor (user_id, qualified, quota, note, offline_cycle, offline_used, updated_by, tracks)
  values (p_user, coalesce(p_qualified, true), p_quota, nt, cy, off, app_uid(), tr)
  on conflict (user_id) do update set qualified = excluded.qualified, quota = excluded.quota, note = excluded.note, tracks = excluded.tracks,
    offline_cycle = excluded.offline_cycle, offline_used = excluded.offline_used, updated_by = app_uid(), updated_at = now();
end $$;

-- 给一份通过的登记定担保人：系统里的人给 p_sponsor，由本人同意；中心以外的投稿可以只写名字
create or replace function assign_arr(p_registration uuid, p_sponsor uuid default null, p_sponsor_name text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare r arr_registration; s arr_sponsor; cid uuid; self boolean; nm text := nullif(btrim(coalesce(p_sponsor_name, '')), ''); label text;
begin
  select * into r from arr_registration where id = p_registration for update;
  if not found then raise exception '这份登记不存在'; end if;
  if not arr_can_edit(r) then raise exception '担保由研究单元的负责人申请，或由中心负责人指定' using errcode = '42501'; end if;
  if r.cycle is distinct from arr_current() then raise exception '「%」一轮已经结束', r.cycle; end if;
  if r.status <> 'approved' then raise exception '登记通过以后才能请担保人'; end if;
  if exists (select 1 from arr_claim where reg_id = r.id and status in ('pending', 'agreed'))
     or (r.project_id is not null and exists (select 1 from arr_claim where cycle = r.cycle and project_id = r.project_id and status in ('pending', 'agreed'))) then
    raise exception '这篇投稿在「%」一轮已有担保申请，撤回后方可另请他人', r.cycle;
  end if;
  if p_sponsor is null then
    if nm is null then raise exception '请选择担保人'; end if;
    if r.project_id is not null then raise exception '研究单元的投稿，担保人从登记过资格的人里选'; end if;
    if length(nm) > 80 then raise exception '名字不得超过 80 个字'; end if;
    if exists (select 1 from app_user u left join person p on p.user_id = u.id where u.active and arr_norm(nm) in (arr_norm(u.name), arr_norm(p.name), arr_norm(nullif(p.name_en, '')))) then
      raise exception '「%」在系统里，请从担保人里选；还没有登记资格的，先由秘书登记', nm; end if;
    perform 1 from arr_cycle where name = r.cycle for no key update;
    if (select count(*) from arr_claim where cycle = r.cycle and sponsor_id is null and arr_norm(sponsor_name) = arr_norm(nm) and status in ('pending', 'agreed')) >= 2 then
      raise exception '「%」本轮已担保 2 篇，ARR 规定一人一轮最多 2 篇', nm; end if;
    -- 不在系统里的人没法自己答复，登记人写上即算对方已同意
    insert into arr_claim (cycle, reg_id, sponsor_name, asked_by, status, decided_at) values (r.cycle, r.id, nm, app_uid(), 'agreed', now()) returning id into cid;
    return cid;
  end if;
  select * into s from arr_sponsor where user_id = p_sponsor for update;
  if not found or not s.qualified then raise exception '所选人员不具备 ARR 担保资格'; end if;
  if not exists (select 1 from app_user where id = p_sponsor and active) then raise exception '所选人员的账号已停用'; end if;
  if arr_left(p_sponsor) <= 0 then raise exception '所选人员在「%」一轮的名额已用完', r.cycle; end if;
  self := p_sponsor = app_uid();
  insert into arr_claim (cycle, project_id, reg_id, sponsor_id, asked_by, status, decided_at)
  values (r.cycle, r.project_id, r.id, p_sponsor, app_uid(), case when self then 'agreed' else 'pending' end, case when self then now() end) returning id into cid;
  if not self then
    label := case when r.project_id is null then format('中心以外的投稿「%s」', left(r.title, 60)) else format('研究单元「%s」', (select name from project where id = r.project_id)) end;
    perform notify_user(p_sponsor, format('ARR 担保申请待答复：%s 申请由你为%s在「%s」一轮的 ARR 投稿担保。请在该投稿的登记页答复', (select name from app_user where id = app_uid()), label, r.cycle));
  end if;
  return cid;
end $$;

create or replace function ask_arr(p_project uuid, p_sponsor uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare u project; cy text := arr_current(); rid uuid;
begin
  if app_uid() is null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into u from project where id = p_project;
  if not found or u.layer <> 'paper' or not u.active or u.proposed then raise exception '只有已成立的研究单元可以申请担保'; end if;
  if u.owner_id is distinct from app_uid() and app_role() is distinct from 'director' then raise exception '担保由研究单元的负责人申请' using errcode = '42501'; end if;
  if cy is null then raise exception '尚未开启 ARR 轮次，请联系人事岗'; end if;
  select id into rid from arr_registration where cycle = cy and project_id = p_project and status = 'approved';
  if rid is null then raise exception '本研究单元在「%」一轮还没有通过的投稿登记。先登记，中心负责人通过以后再请担保人', cy; end if;
  return assign_arr(rid, p_sponsor, null);
end $$;

create or replace function answer_arr(p_id uuid, p_ok boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare c arr_claim; s arr_sponsor; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into c from arr_claim where id = p_id for update;
  if not found then raise exception '担保申请不存在'; end if;
  if c.sponsor_id is null or c.sponsor_id is distinct from app_uid() then raise exception '担保申请由被请的担保人本人答复' using errcode = '42501'; end if;
  if c.status <> 'pending' then raise exception '该申请已答复或已撤回'; end if;
  if not coalesce(p_ok, false) and nt is null then raise exception '不同意的请写明原因'; end if;
  if nt is not null and length(nt) > 200 then raise exception '说明不得超过 200 个字'; end if;
  if c.cycle is distinct from arr_current() then raise exception '该申请属于往轮「%」，已不能答复', c.cycle; end if;
  if coalesce(p_ok, false) then
    -- 同意时复核：待答复期间可能取消了资格、调低了名额，账号已停用，或登记不再有效
    select * into s from arr_sponsor where user_id = c.sponsor_id for update;
    if not found or not s.qualified then raise exception '本人的 ARR 担保资格已取消，不能同意，请选择不同意或联系人事岗'; end if;
    if not exists (select 1 from app_user where id = c.sponsor_id and active) then raise exception '本人账号已停用，不能同意'; end if;
    if arr_used(c.sponsor_id) > least(s.quota, 2) then raise exception '本人在「%」一轮的名额已用完，不能再同意', c.cycle; end if;
    -- 上线前请的担保没有登记；要先登记、通过，再重新请
    if not exists (select 1 from arr_registration where id = c.reg_id and status = 'approved') then raise exception '这篇投稿还没有通过登记，不能同意'; end if;
  end if;
  update arr_claim set status = case when p_ok then 'agreed' else 'declined' end, decided_at = now(), note = nt where id = p_id;
  perform notify_user(c.asked_by, format('ARR 担保申请%s：%s %s为%s在「%s」一轮担保%s',
    case when p_ok then '已同意' else '不同意' end, (select name from app_user where id = app_uid()), case when p_ok then '同意' else '不同意' end,
    coalesce((select format('研究单元「%s」', name) from project where id = c.project_id), (select format('中心以外的投稿「%s」', left(title, 60)) from arr_registration where id = c.reg_id)), c.cycle, case when nt is null then '' else '。说明：' || nt end));
end $$;

create or replace function withdraw_arr(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare c arr_claim; own uuid; un text; me uuid := app_uid(); hr boolean := has_perm('people.manage'); who text;
begin
  select * into c from arr_claim where id = p_id for update;
  if not found then raise exception '担保申请不存在'; end if;
  select owner_id, format('研究单元「%s」', name) into own, un from project where id = c.project_id;
  -- 中心以外的投稿：登记人这一边能撤，担保人不在系统里时也只有他们能撤
  if c.project_id is null then un := format('中心以外的投稿「%s」', (select left(title, 60) from arr_registration where id = c.reg_id)); hr := hr or arr_outside_manager(); end if;
  if c.status not in ('pending','agreed') then raise exception '该申请已结束，无需撤回'; end if;
  if c.status = 'pending' and not coalesce(c.asked_by = me or coalesce(own = me, false) or hr, false) then
    raise exception '担保申请由研究单元负责人撤回' using errcode = '42501';
  end if;
  if c.status = 'agreed' and not coalesce(coalesce(c.sponsor_id = me, false) or hr, false) then
    raise exception '已同意的担保须由担保人本人或人事岗撤回；稿件投出后不得撤回' using errcode = '42501';
  end if;
  update arr_claim set status = 'withdrawn', decided_at = coalesce(decided_at, now()) where id = p_id;
  who := (select name from app_user where id = me);
  if c.sponsor_id is not null and c.sponsor_id is distinct from me then
    perform notify_user(c.sponsor_id, format('ARR 担保申请已撤回：%s 撤回了%s在「%s」一轮请你担保的申请，名额已退回', who, un, c.cycle));
  end if;
  if own is not null and own is distinct from me then
    perform notify_user(own, format('ARR 担保申请已撤回：%s 撤回了%s在「%s」一轮请 %s 担保的申请，本研究单元可以另请他人',
      who, un, c.cycle, (select name from app_user where id = c.sponsor_id)));
  end if;
end $$;

-- 首页待答复那一行：中心以外的投稿没有研究单元，链到登记页（仍是原来的「ARR 担保」一类）
select pg_temp.fn_sub('todo_t1_home(uuid)', $x$'#/unit/' || c.project_id, c.asked_at, null::date
      from api.arr_claim c where c.can_answer$x$, $x$coalesce('#/outcome/arr/' || c.reg_id, '#/unit/' || c.project_id), c.asked_at, null::date
      from api.arr_claim c where c.can_answer$x$);
select pg_temp.fn_sub('todo_t1_home(uuid)', $x$select 'arr_claim', 'unit', c.project_id, format('%s 请本人为研究单元「%s」在「%s」一轮担保，待答复'$x$,
  $x$select 'arr_claim', case when c.project_id is null then 'arr_claim' else 'unit' end, coalesce(c.project_id, c.id), format(case when c.project_id is null then '%s 请本人为中心以外的投稿「%s」在「%s」一轮担保，待答复' else '%s 请本人为研究单元「%s」在「%s」一轮担保，待答复' end$x$);

-- ---------- 七、投出以后对上登记 ----------
create or replace function trg_r_arr_submission() returns trigger
language plpgsql security definer set search_path = public as $$
declare cid uuid; rid uuid;
begin
  if new.relation <> 'self' or not arr_venue(new.venue) then return null; end if;
  select id into rid from arr_registration where submission_id = new.id;
  if rid is null then
    -- 年月对得上才认：补登以前轮次的投稿，不占本轮的登记
    select r.id into rid from arr_registration r join arr_cycle c on c.name = r.cycle
    where r.project_id = new.project_id and r.status = 'approved' and r.submission_id is null and c.month = new.cycle limit 1;
    if rid is not null then update arr_registration set submission_id = new.id, updated_at = now() where id = rid; end if;
  end if;
  if exists (select 1 from arr_claim where submission_id = new.id) then return null; end if;
  select c.id into cid from arr_claim c
  where c.project_id = new.project_id and c.status in ('agreed','pending') and c.submission_id is null and (c.reg_id is null or c.reg_id = rid)
  order by (c.cycle = arr_current()) desc, (c.status = 'agreed') desc, c.asked_at desc limit 1;
  if cid is null then return null; end if;
  update arr_claim set submission_id = new.id where id = cid;
  perform emit_event('arr_claim', cid, 'linked', null, null, jsonb_build_object('submission', new.id, 'auto', true));
  return null;
end $$;
drop trigger if exists r_arr_submission on submission;
create or replace trigger r_arr_submission after insert or update of venue, relation, cycle on submission for each row execute function trg_r_arr_submission();

create or replace function link_arr_submission(p_claim uuid, p_submission uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c arr_claim; s submission;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into c from arr_claim where id = p_claim for update;
  if not found then raise exception '担保申请不存在'; end if;
  if c.project_id is null then raise exception '中心以外的投稿没有投稿记录可挂'; end if;
  if not (coalesce((select owner_id from project where id = c.project_id) = app_uid(), false) or has_perm('people.manage')) then
    raise exception '由研究单元负责人或人事岗挂投稿' using errcode = '42501'; end if;
  if c.status not in ('pending','agreed') then raise exception '这项担保已结束'; end if;
  if p_submission is not null then
    select * into s from submission where id = p_submission;
    if not found or s.project_id <> c.project_id or s.relation <> 'self' then raise exception '只能挂本研究单元的投稿'; end if;
    if exists (select 1 from arr_claim where submission_id = p_submission and id <> p_claim) then raise exception '这篇投稿已挂在另一项担保上'; end if;
    if exists (select 1 from arr_registration where submission_id = p_submission and id is distinct from c.reg_id) then raise exception '这篇投稿已挂在另一份登记上'; end if;
  end if;
  update arr_registration set submission_id = p_submission, updated_at = now() where id = c.reg_id and submission_id is distinct from p_submission;
  if c.submission_id is not distinct from p_submission then return; end if;
  update arr_claim set submission_id = p_submission where id = p_claim;
  perform emit_event('arr_claim', p_claim, case when p_submission is null then 'unlinked' else 'linked' end, null, null,
    jsonb_strip_nulls(jsonb_build_object('submission', p_submission, 'from', c.submission_id)));
end $$;
-- 没有自动对上的，在登记页手动挂；有担保的一并挂上
create or replace function link_arr_registration(p_id uuid, p_submission uuid) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; s submission; cid uuid;
begin
  select * into r from arr_registration where id = p_id for update;
  if not found then raise exception '这份登记不存在'; end if;
  if r.project_id is null then raise exception '中心以外的投稿没有投稿记录可挂'; end if;
  if not (arr_can_edit(r) or has_perm('people.manage')) then raise exception '由研究单元负责人或人事岗挂投稿' using errcode = '42501'; end if;
  if r.status <> 'approved' then raise exception '登记通过以后才能挂投稿'; end if;
  if p_submission is not null then
    select * into s from submission where id = p_submission;
    if not found or s.project_id <> r.project_id or s.relation <> 'self' then raise exception '只能挂本研究单元的投稿'; end if;
    if exists (select 1 from arr_registration where submission_id = p_submission and id <> p_id) then raise exception '这篇投稿已挂在另一份登记上'; end if;
    if exists (select 1 from arr_claim where submission_id = p_submission and reg_id is distinct from p_id) then raise exception '这篇投稿已挂在另一项担保上'; end if;
  end if;
  update arr_registration set submission_id = p_submission, updated_at = now() where id = p_id;
  for cid in update arr_claim set submission_id = p_submission where reg_id = p_id and status in ('pending', 'agreed') and submission_id is distinct from p_submission returning id loop
    perform emit_event('arr_claim', cid, case when p_submission is null then 'unlinked' else 'linked' end, null, null, jsonb_strip_nulls(jsonb_build_object('submission', p_submission, 'from', r.submission_id)));
  end loop;
end $$;

select expose('open_arr_cycle(text, date, date, text, text)', 'set_arr_cycle(date, date, text, text)', 'save_arr_tracked(uuid, int, text, boolean)', 'save_arr_sponsor(uuid, boolean, int, text, int, text)',
  'register_arr(uuid, uuid, text, text, text, jsonb, boolean, boolean, text, numeric, boolean, numeric, boolean, boolean)', 'withdraw_arr_registration(uuid)', 'decide_arr(uuid, text, text, text)',
  'assign_arr(uuid, uuid, text)', 'link_arr_registration(uuid, uuid)');

-- ---------- 八、页面读的 ----------
create or replace view api.arr_cycle as
  select name, opened_at, (name = arr_current()) as current, month, deadline, tz, closes_on, coalesce(app_today() > closes_on, false) as closed, deadline + interval '48 hours' as form_due,
         arr_before(month) as before
  from arr_cycle where app_role() is not null;

create or replace view api.arr_sponsor as
  select s.user_id, u.name as user_name, u.active as user_active, s.qualified, least(s.quota, 2) as quota,
         arr_used(s.user_id) as used, arr_left(s.user_id) as remaining,
         case when s.offline_cycle = arr_current() then s.offline_used else 0 end as offline_used,
         case when has_perm('people.manage') then s.note end as note, s.updated_at, s.tracks
  from arr_sponsor s join app_user u on u.id = s.user_id
  where app_role() is not null and (has_perm('people.manage')
        or (s.qualified and u.active and (s.user_id = app_uid() or arr_outside_manager()
            or exists (select 1 from project p where p.owner_id = app_uid() and p.layer = 'paper' and p.active and not p.proposed))));

create or replace view api.arr_claim as
  select c.id, c.cycle, (c.cycle = arr_current()) as current, c.project_id, p.code as unit_code, coalesce(p.name, r.title) as unit_name,
         c.sponsor_id, coalesce((select name from app_user where id = c.sponsor_id), c.sponsor_name) as sponsor_name, c.status,
         (select name from app_user where id = c.asked_by) as asked_by_name, c.asked_at, c.decided_at, c.note,
         coalesce(c.status = 'pending' and c.sponsor_id = app_uid() and c.cycle = arr_current(), false) as can_answer,
         coalesce((c.status = 'pending' and (c.asked_by = app_uid() or coalesce(p.owner_id = app_uid(), false) or has_perm('people.manage') or (c.project_id is null and arr_outside_manager())))
          or (c.status = 'agreed' and (coalesce(c.sponsor_id = app_uid(), false) or has_perm('people.manage') or (c.project_id is null and arr_outside_manager()))), false) as can_withdraw,
         c.submission_id, (select s.title from submission s where s.id = c.submission_id) as submission_title,
         coalesce(c.project_id is not null and c.status in ('pending', 'agreed') and (p.owner_id = app_uid() or has_perm('people.manage')), false) as can_link,
         c.reg_id
  from arr_claim c left join project p on p.id = c.project_id left join arr_registration r on r.id = c.reg_id
  where app_role() is not null and (coalesce(c.project_id is not null and can_see_project(c.project_id), false) or c.sponsor_id = app_uid() or has_perm('people.manage') or (c.project_id is null and arr_outside_manager()));

-- 名额：要盯的作者本轮已通过、待定、还能通过几篇。人人可见，只有数字
create or replace view api.arr_cap as
  select t.id, t.person_id, p.name, t.cap, arr_count(t.person_id, arr_current(), '{approved}') as approved, arr_count(t.person_id, arr_current(), '{pending}') as pending,
         greatest(0, t.cap - arr_count(t.person_id, arr_current(), '{approved}')) as remaining, case when has_perm('people.manage') then t.aliases end as aliases, t.active, arr_outside_manager() as can_outside
  from arr_tracked t join person p on p.id = t.person_id where app_role() is not null and (t.active or has_perm('people.manage'));

-- 每个研究单元本轮以前最近一次 ARR 投稿：登记时带出来
create or replace view api.arr_prev as
  select p.id as project_id, s.id as submission_id, s.title, s.cycle, s.status, s.ac_overall, (select round(avg(r.overall), 2) from submission_review r where r.submission_id = s.id) as mean_overall, s.keep_reviewers, s.keep_ac
  from arr_cycle c join project p on p.layer = 'paper' and p.active cross join lateral arr_prev(p.id, c.month) s
  where c.name = arr_current() and s.id is not null and can_see_review(p.id);

create or replace view api.arr_registration as
  select r.id, r.cycle, (r.cycle = arr_current()) as current, r.project_id, p.code as unit_code, p.name as unit_name, r.contact, r.title, r.track,
         (select jsonb_agg(jsonb_build_object('person_id', a.person_id, 'name', a.name, 'joint', a.joint) order by a.ord) from arr_reg_author a where a.reg_id = r.id) as authors,
         (select string_agg(q.name, '、' order by q.name) from arr_tracked t join person q on q.id = t.person_id join arr_reg_author a on a.reg_id = r.id and a.person_id = t.person_id where t.active) as tracked_names,
         r.resub, r.prev_id, coalesce(s.cycle, r.prev_cycle) as prev_cycle,
         case when v.score then coalesce(s.ac_overall, r.prev_score) end as prev_score, (r.prev_none and s.ac_overall is null) as prev_none,
         case when v.score then coalesce((select round(avg(w.overall), 2) from submission_review w where w.submission_id = s.id), r.prev_mean) end as prev_mean,
         r.keep_reviewers, r.keep_ac, case when v.score then arr_reg_issues(r.id) else '[]'::jsonb end as issues, v.score as can_score,
         r.status, r.suggest_venue, r.decide_note, (select name from app_user where id = r.decided_by) as decided_by_name, r.decided_at,
         r.submission_id, (select x.title from submission x where x.id = r.submission_id) as submission_title,
         (select name from app_user where id = r.created_by) as created_by_name, r.created_at,
         (v.edit and r.cycle = arr_current() and r.status in ('pending', 'approved', 'returned') and (r.submission_id is null or app_role() = 'director')) as can_edit,
         (app_role() = 'director' and r.cycle = arr_current() and r.status in ('pending', 'approved') and r.submission_id is null) as can_decide,
         (v.edit and r.cycle = arr_current() and r.status = 'approved' and k.id is null) as can_assign,
         (r.project_id is not null and r.status = 'approved' and (v.edit or has_perm('people.manage'))) as can_link,
         k.id as claim_id, k.status as claim_status, k.sponsor_id, coalesce((select name from app_user where id = k.sponsor_id), k.sponsor_name) as sponsor_name, (select x.tracks from arr_sponsor x where x.user_id = k.sponsor_id) as sponsor_tracks
  from arr_registration r left join project p on p.id = r.project_id left join submission s on s.id = r.prev_id
    left join arr_claim k on k.reg_id = r.id and k.status in ('pending', 'agreed')
    cross join lateral (select arr_can_edit(r) as edit, arr_can_score(r) as score) v
  where app_role() is not null and (v.edit or v.score or has_perm('people.manage') or has_perm('budget.evaluate') or exists (select 1 from arr_claim z where z.reg_id = r.id and z.sponsor_id = app_uid()));
grant select on api.arr_cycle, api.arr_sponsor, api.arr_claim, api.arr_cap, api.arr_prev, api.arr_registration to app_api;
