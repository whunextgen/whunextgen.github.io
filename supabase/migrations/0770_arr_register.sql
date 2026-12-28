-- 0770 ARR 投稿申请、投稿池和担保分配（中心负责人 2026-12-28）
--   每一轮先由研究单元申请，中心负责人决定投稿池，通过以后再由中心负责人分配担保人。顺序不能倒。
--   一、谁看得到：中心负责人和名额要盯的作者（arr_tracked 在用的）看全部；其余的人只看得到自己的——研究单元现任负责人，和作者名单里有账号的人。
--       别人的申请、名额数字、「超了要排先后」一类的提醒、担保人名单，申请人一概看不到，报错里也不写。秘书只看得到、只能填中心以外的。
--       人事岗、财务岗管设置，不因此看得到申请。被分配的担保人只看得到题目、方向、时限和自己这一项。都在视图和函数里拦，不只靠页面。
--   二、名额：ARR 规定一个人一轮最多署名 20 篇、第一作者或共同一作最多 5 篇。先受限的那位作者由中心负责人在设置里指定，
--       不论挂谁的名字，投 ARR 都要先申请；要盯的作者可以是系统外的老师（只写名字）。凡有这位作者署名的稿子都要在这里申请，中心以外的也一样；20 篇只按这里的申请数，没有「线下另有几篇」。
--   三、申请：研究单元负责人提交；中心以外的由那位作者本人、中心负责人或秘书登记。是否重投、上一轮主审分必填，
--       系统里有上一轮投稿的自动带出，不照抄。
--   四、决定：只有中心负责人，走「决定」（center_decision）：通过、退回，或建议换一个会。上一版 1.5 分的下一轮不能投，1 分的不能再投；
--       超过名额的，数据库不让通过。同一轮的通过一个一个来（锁住这一轮），两个人同时点也不会超。
--   五、担保：只有中心负责人分配，通过以后才能分配，分配即生效，没有「待答复」；一个人一轮最多 2 篇（官方规定），原来填得更高的按 2 算。
--       担保人做不了的写明原因退回（decline_arr），名额退出来，投稿池里看得到要另派。研究单元不再请、也不再撤担保人（ask_arr、answer_arr 停用）。
--       撤回、换会、退回的申请，名额和担保一并退出来。
--   六、投稿登记进系统以后，按轮次的年月自动对上这份申请。
--   以前的轮次、担保人和担保记录都保留，往轮的担保当事人照旧看得到；上线时还没答复的担保申请随之结束。
--   申请和决定都不发通知；分配担保只给担保人一条私信（照旧受通知总开关管，不写题目）；待办不加新的一类。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/hr.md、unit-owner.md、director.md、member.md）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0770：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、表 ----------
-- 轮次：截稿时间、按哪个时区填的、申请截止日。month 是这一轮的年月，认「下一轮」和对投稿都按它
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
  person_id  uuid unique references person(id),   -- 空的是系统外的老师，用 name
  name       text check (length(name) between 1 and 80),
  cap        int not null default 20 check (cap between 1 and 100),
  aliases    text[] not null default '{}',     -- 英文名等别的写法：登记时手填了这些名字，也算这位作者
  active     boolean not null default true,
  updated_by uuid references app_user(id),
  updated_at timestamptz not null default now(),
  constraint arr_tracked_who check ((person_id is null) <> (name is null))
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
  tracked_id uuid references arr_tracked(id),      -- 系统外、但名额要盯的老师
  name      text not null check (length(name) between 1 and 80),
  joint     boolean not null default false,        -- 共同一作
  primary key (reg_id, ord)
);
create unique index if not exists arr_reg_author_once on arr_reg_author (reg_id, person_id) where person_id is not null;
create index if not exists arr_reg_author_person on arr_reg_author (person_id);
create unique index if not exists arr_reg_author_once_ext on arr_reg_author (reg_id, tracked_id) where tracked_id is not null;
select seal('arr_tracked', 'arr_registration', 'arr_reg_author');
create or replace trigger audit after insert or update or delete on arr_tracked      for each row execute function trg_audit();
create or replace trigger audit after insert or update or delete on arr_registration for each row execute function trg_audit();
create or replace trigger audit after insert or update or delete on arr_reg_author   for each row execute function trg_audit();

-- 担保挂到申请上；中心以外的投稿没有研究单元，担保人也可以不在系统里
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

-- 看全部申请和名额的：中心负责人、名额要盯的作者本人
create or replace function arr_all() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_role() = 'director' or (app_role() is not null and exists (select 1 from arr_tracked t join person p on p.id = t.person_id where t.active and p.user_id = app_uid())), false) $$;
-- 中心以外的投稿由谁登记：上面两种人，加上秘书岗
create or replace function arr_outside_manager() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(arr_all() or has_perm('budget.evaluate'), false) $$;
create or replace function arr_can_edit(r arr_registration) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case when r.project_id is null then arr_outside_manager()
    else app_role() = 'director' or exists (select 1 from project p where p.id = r.project_id and p.owner_id = app_uid()) end, false) $$;
-- 一份申请谁看得到：看全部的人、能改的人、作者名单里的本人。别的岗位都不算
create or replace function arr_can_see(r arr_registration) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_role() is not null and (arr_all() or arr_can_edit(r)
    or exists (select 1 from arr_reg_author a join person p on p.id = a.person_id where a.reg_id = r.id and p.user_id = app_uid())), false) $$;
create or replace function arr_can_see_id(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select arr_can_see(r) from arr_registration r where r.id = p_id), false) $$;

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

-- 一个人在这一轮署名几篇（p_first 只数第一作者和共同一作）。系统外的老师，p_person 给 arr_tracked 的编号
create or replace function arr_count(p_person uuid, p_cycle text, p_status text[], p_first boolean default false, p_except uuid default null) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from arr_reg_author a join arr_registration r on r.id = a.reg_id
  where p_person in (a.person_id, a.tracked_id) and r.cycle = p_cycle and r.status = any (p_status) and r.id is distinct from p_except and (not p_first or a.ord = 1 or a.joint) $$;

-- 一份申请现在有哪些问题。block 为真的不能通过；其余只是提醒。页面按 code 写话，报错用 arr_issue_text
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
  for x in select a.name, coalesce(t.cap, 20) as cap, (a.ord = 1 or a.joint) as lead,
      arr_count(k.id, r.cycle, '{approved}', false, r.id) as n, arr_count(k.id, r.cycle, '{approved,pending}', false, r.id) + 1 as m,
      arr_count(k.id, r.cycle, '{approved}', true, r.id) as fn, arr_count(k.id, r.cycle, '{approved,pending}', true, r.id) + 1 as fm
    from arr_reg_author a cross join lateral (select coalesce(a.person_id, a.tracked_id) as id) k
      left join arr_tracked t on k.id in (t.person_id, t.id) and t.active where a.reg_id = r.id and k.id is not null order by a.ord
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
-- 给页面看的：名额和第一作者篇数的提醒说的是别人的稿子，只给看全部的人；稿子自己的问题（分数、重投）申请人也看得到
create or replace function arr_issues_for(p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by o), '[]') from jsonb_array_elements(arr_reg_issues(p_id)) with ordinality z(x, o)
  where arr_can_see_id(p_id) and (arr_all() or x->>'code' not in ('cap', 'cap_tight', 'first', 'first_tight')) $$;
-- 视图里用到的开给接口角色（不在接口清单里，外面调不到）；其余只在库里用
select expose('arr_all()', 'arr_outside_manager()', 'arr_can_edit(arr_registration)', 'arr_can_see(arr_registration)', 'arr_can_see_id(uuid)', 'arr_prev(uuid, date)', 'arr_before(date)', 'arr_count(uuid, text, text[], boolean, uuid)', 'arr_issues_for(uuid)');
revoke execute on function arr_reg_issues(uuid), arr_next(date), arr_issue_text(jsonb), arr_norm(text) from public;

-- 申请撤回、换会、退回以后，担保人的名额退出来。note 只给看全部的人看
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
  if p_closes is null then raise exception '请填写申请截止日'; end if;
  if p_closes > (d at time zone 'Asia/Shanghai')::date then raise exception '申请截止日不能晚于截稿日'; end if;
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
  -- 上一轮没决定的申请随之结束；已通过的、已分配的保留
  for c in select id, status from arr_registration where status in ('pending', 'returned') loop
    perform center_close('arr_register', c.id, null, 'withdrawn', '新一轮已开启');
    update arr_registration set status = 'expired', updated_at = now() where id = c.id;
  end loop;
  insert into arr_cycle (name, opened_by, month, deadline, tz, closes_on) values (n, app_uid(), date_trunc('month', p_deadline_on)::date, d, z, p_closes_on);
end $$;
-- 改本轮的截稿时间和申请截止日（以前开的轮次没有填过，也在这里补）
create or replace function set_arr_cycle(p_deadline_on date, p_closes_on date, p_deadline_time text default '23:59', p_tz text default 'AoE') returns void
language plpgsql security definer set search_path = public as $$
declare z text := coalesce(p_tz, 'AoE'); d timestamptz;
begin
  perform need_perm('people.manage');
  if arr_current() is null then raise exception '尚未开启 ARR 轮次'; end if;
  d := arr_cycle_check(p_deadline_on, p_deadline_time, z, p_closes_on);
  update arr_cycle set month = date_trunc('month', p_deadline_on)::date, deadline = d, tz = z, closes_on = p_closes_on where name = arr_current();
end $$;

-- 系统里有的人给 p_person；系统外的老师新加时给 p_name，改的时候给 p_id
drop function if exists save_arr_tracked(uuid, int, text, boolean);
create or replace function save_arr_tracked(p_person uuid, p_cap int default 20, p_aliases text default null, p_active boolean default true, p_name text default null, p_id uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare al text[]; nm text := nullif(btrim(coalesce(p_name, '')), ''); tid uuid; own arr_tracked;
begin
  -- 要盯的作者看得到全部申请，所以只能由中心负责人指定
  if app_role() is distinct from 'director' then raise exception '要盯名额的作者由中心负责人设置' using errcode = '42501'; end if;
  if p_id is not null then
    select * into own from arr_tracked where id = p_id;
    if not found then raise exception '这位作者不在名单里'; end if;
    p_person := own.person_id; nm := own.name;
  end if;
  if p_person is not null then
    select name into nm from person where id = p_person;
    if not found then raise exception '人员不存在'; end if;
  elsif nm is null then raise exception '请选择人员，系统外的老师请写名字';
  elsif length(nm) > 80 then raise exception '名字不得超过 80 个字';
  elsif p_id is null and exists (select 1 from person where arr_norm(nm) in (arr_norm(name), arr_norm(nullif(name_en, '')))) then raise exception '「%」在系统里，请从人员里选', nm;
  elsif p_id is null and exists (select 1 from arr_tracked t where t.person_id is null and arr_norm(nm) in (select arr_norm(y) from unnest(t.aliases || t.name) y)) then raise exception '「%」已经在名单里', nm;
  end if;
  if p_cap is null or p_cap < 1 or p_cap > 100 then raise exception '每轮上限须在 1 到 100 之间'; end if;
  select coalesce(array_agg(btrim(x)), '{}') into al from regexp_split_to_table(coalesce(p_aliases, ''), '[;；\n]') x where btrim(x) <> '';
  if p_id is not null then
    update arr_tracked set cap = p_cap, aliases = al, active = coalesce(p_active, true), updated_by = app_uid(), updated_at = now() where id = p_id returning id into tid;
  else
    insert into arr_tracked (person_id, name, cap, aliases, active, updated_by) values (p_person, case when p_person is null then nm end, p_cap, al, coalesce(p_active, true), app_uid())
    on conflict (person_id) do update set cap = excluded.cap, aliases = excluded.aliases, active = excluded.active, updated_by = app_uid(), updated_at = now() returning id into tid;
  end if;
  -- 本轮已经申请、手填成名字的，认到这位作者
  if coalesce(p_active, true) then
    update arr_reg_author a set person_id = p_person, tracked_id = case when p_person is null then tid end, name = nm from arr_registration r
    where r.id = a.reg_id and r.cycle = arr_current() and a.person_id is null and a.tracked_id is null and arr_norm(a.name) in (select arr_norm(y) from unnest(al || nm) y)
      and not exists (select 1 from arr_reg_author b where b.reg_id = a.reg_id and (b.person_id = p_person or b.tracked_id = tid or (b.person_id is null and b.ord < a.ord and arr_norm(b.name) in (select arr_norm(y) from unnest(al || nm) y))));
  end if;
end $$;

-- ---------- 四、申请 ----------
-- p_authors：按署名顺序的 [{"person_id":…,"name":…,"joint":true}]，系统里有的给 person_id，没有的只给 name
create or replace function register_arr(p_id uuid, p_project uuid, p_contact text, p_title text, p_track text, p_authors jsonb, p_tracked boolean, p_resub boolean,
  p_prev_cycle text default null, p_prev_score numeric default null, p_prev_none boolean default false, p_prev_mean numeric default null,
  p_keep_reviewers boolean default null, p_keep_ac boolean default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare o arr_registration; r arr_registration; cy arr_cycle; u project; s submission; x jsonb; i int := 0; pid uuid; tid uuid; nm text; ids uuid[] := '{}'; tids uuid[] := '{}'; names text[] := '{}'; js boolean[] := '{}';
  hit text; who text; oa jsonb; na jsonb; same boolean := false; dir boolean := coalesce(app_role() = 'director', false);
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_id is not null then
    -- 先锁决定、再锁申请，和「决定」那边同一个次序
    perform 1 from center_decision where kind = 'arr_register' and ref_id = p_id and status = 'open' for update;
    select * into o from arr_registration where id = p_id for update;
    if not found or not arr_can_see(o) then raise exception '这份申请不存在，或你没有权限查看' using errcode = '42501'; end if;
    r := o; p_project := o.project_id;
  end if;
  r.project_id := p_project;
  if not arr_can_edit(r) then
    raise exception '%', case when p_project is null then '中心以外的投稿由署名的那位老师、中心负责人或秘书登记' else '由研究单元的负责人申请' end using errcode = '42501';
  end if;
  if p_project is not null then
    select * into u from project where id = p_project;
    if u.layer <> 'paper' or not u.active or u.proposed then raise exception '只有已成立的研究单元可以申请'; end if;
  end if;
  select * into cy from arr_cycle where name = arr_current();
  if not found then raise exception '尚未开启 ARR 轮次，请联系秘书'; end if;
  if cy.month is null then raise exception '「%」一轮还没有填截稿时间，请联系秘书', cy.name; end if;
  if o.id is not null then
    if o.cycle <> cy.name then raise exception '这是「%」一轮的申请，不能再改', o.cycle; end if;
    if o.status not in ('pending', 'approved', 'returned') then raise exception '这份申请已结束，要投的请重新申请'; end if;
    if o.submission_id is not null and not dir then raise exception '稿子已经投出，申请不能再改；要改的请找中心负责人'; end if;
  elsif p_project is not null and exists (select 1 from arr_registration where cycle = cy.name and project_id = p_project and status in ('pending', 'approved', 'returned')) then
    raise exception '本研究单元在「%」一轮已经申请过', cy.name;
  end if;
  -- 申请截止以后只能改被退回的；截稿以后都不能改。中心负责人不受限
  if not dir and app_today() > (cy.deadline at time zone 'Asia/Shanghai')::date then raise exception '「%」一轮已经截稿', cy.name; end if;
  if not dir and app_today() > cy.closes_on and o.status is distinct from 'returned' then raise exception '「%」一轮的申请已于 % 截止，确实要投的请找中心负责人', cy.name, cy.closes_on; end if;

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
    i := i + 1; pid := nullif(x->>'person_id', '')::uuid; tid := null; nm := btrim(coalesce(x->>'name', ''));
    if pid is null then
      if nm = '' then raise exception '第 % 位作者没有名字', i; end if;
      if length(nm) > 80 then raise exception '作者名字不得超过 80 个字'; end if;
      -- 手填的名字就是要盯的那位作者的，认到本人，免得漏算
      select p.id, case when p.id is null then t.id end, coalesce(t.name, nm) into pid, tid, nm from (select 1) one
        left join arr_tracked t on t.active and arr_norm(nm) in (select arr_norm(y) from unnest(t.aliases || t.name || (select array[q.name, q.name_en] from person q where q.id = t.person_id)) y where arr_norm(y) <> '')
        left join person p on p.id = t.person_id limit 1;
      if tid = any (tids) then raise exception '作者「%」填了两次', nm; end if;
    end if;
    if pid is not null then
      select name into nm from person where id = pid;
      if not found then raise exception '第 % 位作者不在系统里', i; end if;
      if pid = any (ids) then raise exception '作者「%」填了两次', nm; end if;
    elsif exists (select 1 from generate_subscripts(names, 1) k where ids[k] is null and arr_norm(names[k]) = arr_norm(nm)) then raise exception '作者「%」填了两次', nm;
    end if;
    ids := ids || pid; tids := tids || tid; names := names || nm; js := js || coalesce((x->>'joint')::boolean, false);
  end loop;
  -- 要盯的作者：单独问一次，和名单对得上才算
  select string_agg(n.name, '、' order by n.name), string_agg(n.name, '、' order by n.name) filter (where t.person_id = any (ids) or t.id = any (tids)) into who, hit
    from arr_tracked t left join person p on p.id = t.person_id cross join lateral (select coalesce(p.name, t.name) as name) n where t.active;
  if who is not null then
    if p_tracked is null then raise exception '请注明作者里有没有 %', who; end if;
    if p_tracked and hit is null then raise exception '填了有 % 署名，作者名单里却没有，请补上', who; end if;
    if not p_tracked and hit is not null then raise exception '作者名单里有 %，请把「有没有署名」改为有', hit; end if;
  end if;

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
    if o.status = 'approved' and not same then perform arr_free_claim(o.id, '申请改过，要重新决定'); end if;
  end if;
  if oa is distinct from na then
    delete from arr_reg_author where reg_id = r.id;
    insert into arr_reg_author (reg_id, ord, person_id, tracked_id, name, joint) select r.id, k, ids[k], tids[k], names[k], js[k] from generate_subscripts(names, 1) k;
  end if;
  if same then return r.id; end if;
  -- 送中心负责人决定；不另发通知
  perform set_config('app.center_quiet', 'on', true);
  perform center_submit('arr_register', r.id, null, format('ARR 投稿：%s', left(r.title, 100)),
    format(E'轮次：%s\n%s\n方向：%s\n作者：%s\n%s', r.cycle,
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
  if not found or not arr_can_see(r) then raise exception '这份申请不存在，或你没有权限查看' using errcode = '42501'; end if;
  if not arr_can_edit(r) then raise exception '由申请的负责人或中心负责人撤回' using errcode = '42501'; end if;
  if r.status not in ('pending', 'approved', 'returned') then raise exception '这份申请已结束，不用撤回'; end if;
  if r.submission_id is not null and app_role() is distinct from 'director' then raise exception '稿子已经投出，名额已经用掉；确实撤了稿的，请中心负责人撤回申请' using errcode = '42501'; end if;
  perform center_close('arr_register', p_id, null, 'withdrawn', '申请人撤回');
  perform arr_free_claim(p_id, '申请已撤回');
  update arr_registration set status = 'withdrawn', updated_at = now() where id = p_id;
end $$;

-- ---------- 五、中心负责人决定 ----------
alter table center_decision drop constraint if exists center_decision_kind_check;
alter table center_decision add constraint center_decision_kind_check check (kind in ('unit','tier','fixed_change','period_report','project_end','trial_appeal','admission','term_review','removal','assist_removal','post_removal','proposal','card_settle','arr_register'));
select pg_temp.fn_sub('center_kind_label(text)', $x$when 'card_settle' then '经费卡结清'$x$, $x$when 'card_settle' then '经费卡结清' when 'arr_register' then 'ARR 投稿申请'$x$);

-- p_verdict：approve 通过；move 建议换一个会（写明哪个会和理由）；return 退回补信息。已通过、还没投出的，也可以改为换会或退回
create or replace function decide_arr(p_id uuid, p_verdict text, p_venue text default null, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; nt text := nullif(btrim(coalesce(p_note, '')), ''); ve text := nullif(btrim(coalesce(p_venue, '')), ''); bad text;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  if p_verdict is null or p_verdict not in ('approve', 'move', 'return') then raise exception '请选择通过、换会或退回'; end if;
  if length(nt) > 400 then raise exception '理由不超过 400 字'; end if;
  perform 1 from center_decision where kind = 'arr_register' and ref_id = p_id and status = 'open' for update;
  select * into r from arr_registration where id = p_id for update;
  if not found then raise exception '这份申请不存在'; end if;
  if r.cycle is distinct from arr_current() then raise exception '「%」一轮已经结束', r.cycle; end if;
  if not (r.status = 'pending' or (r.status = 'approved' and p_verdict <> 'approve')) then raise exception '这份申请现在不用决定'; end if;
  if p_verdict = 'approve' then
    -- 同一轮一个一个来：等别人的通过落定以后再数
    perform 1 from arr_cycle where name = r.cycle for no key update;
    select string_agg(arr_issue_text(x), '；') into bad from jsonb_array_elements(arr_reg_issues(p_id)) x where (x->>'block')::boolean;
    if bad is not null then raise exception '不能通过：%', bad; end if;
  else
    if nt is null then raise exception '请写明理由'; end if;
    if p_verdict = 'move' and ve is null then raise exception '请写明建议投哪个会'; end if;
    if length(ve) > 100 then raise exception '会议名称不超过 100 字'; end if;
    if r.submission_id is not null then raise exception '稿子已经投出，不能再改决定；确实撤了稿的，用「撤回申请」'; end if;
    perform arr_free_claim(p_id, case p_verdict when 'move' then '申请改为换会' else '申请已退回' end);
  end if;
  update arr_registration set status = case p_verdict when 'approve' then 'approved' when 'move' then 'moved' else 'returned' end,
    suggest_venue = case when p_verdict = 'move' then ve end, decide_note = nt, decided_by = app_uid(), decided_at = now(), updated_at = now() where id = p_id;
  perform center_close('arr_register', p_id, null, case p_verdict when 'approve' then 'approved' else 'returned' end, case when p_verdict = 'move' then format('建议改投 %s：%s', ve, nt) else nt end);
end $$;
select pg_temp.fn_sub('decide_center(uuid,boolean,text)', $x$  elsif d.kind = 'admission' then$x$, $x$  elsif d.kind = 'arr_register' then perform decide_arr(d.ref_id, case when p_accept then 'approve' else 'return' end, null, nt);
  elsif d.kind = 'admission' then$x$);
do $do$
declare v text := pg_get_viewdef('api.center_decision'::regclass); x text;
begin
  if position('arr_register' in v) = 0 then
    x := replace(v, $x$ELSE NULL::text
        END AS ref_link$x$, $x$WHEN 'arr_register'::text THEN '/outcome/arr/'::text || ref_id
            ELSE NULL::text
        END AS ref_link$x$);
    if x = v then raise exception '0770：api.center_decision 找不到 ref_link'; end if;
    v := x;
  end if;
  -- 提交过、后来不再是负责人的，看不到这份申请，也就看不到它的决定
  if position('arr_can_see_id' in v) = 0 then
    x := replace(v, $x$ OR (proposer_id = app_uid()) OR $x$, $x$ OR ((proposer_id = app_uid()) AND ((kind <> 'arr_register'::text) OR arr_can_see_id(ref_id))) OR $x$);
    if x = v then raise exception '0770：api.center_decision 找不到 proposer_id'; end if;
    v := x;
  end if;
  execute 'create or replace view api.center_decision as ' || v;
  -- 审计：给了 audit.read 的别的岗位，也看不到申请、分配和决定的内容
  v := pg_get_viewdef('api.audit_log'::regclass);
  if position('arr_all' in v) = 0 then
    x := replace(v, $x$WHERE has_perm('audit.read'::text)$x$, $x$WHERE has_perm('audit.read'::text) AND (arr_all() OR (a.entity <> ALL (ARRAY['arr_registration'::text, 'arr_reg_author'::text, 'arr_claim'::text])
      AND NOT (a.entity = 'center_decision'::text AND COALESCE(a.detail ->> 'kind', a.detail -> 'new' ->> 'kind', ''::text) = 'arr_register'::text)))$x$);
    if x = v then raise exception '0770：api.audit_log 找不到 audit.read'; end if;
    execute 'create or replace view api.audit_log as ' || x;
  end if;
end $do$;
-- 事件记录：看得到后台记录的岗位（read.admin），看不到担保的
select pg_temp.fn_sub('object_event_visible(text,uuid)', $x$  select app_role() is not null and ($x$, $x$  select app_role() is not null and (p_kind is distinct from 'arr_claim' or arr_all()) and ($x$);

-- ---------- 六、担保：通过以后由中心负责人分配，一人一轮最多 2 篇 ----------
-- 上线时还没答复的担保申请到此结束；已同意的留着，占的名额照算，由中心负责人分配时接着用或换人
update arr_claim set status = 'expired', decided_at = now(), note = '担保改由中心分配，未答复的申请结束' where status = 'pending';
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
  if off > 0 and n + off > 2 then raise exception '加上本轮已经分配的，超过 2 篇；请中心负责人先撤回一项分配'; end if;
  insert into arr_sponsor (user_id, qualified, quota, note, offline_cycle, offline_used, updated_by, tracks)
  values (p_user, coalesce(p_qualified, true), p_quota, nt, cy, off, app_uid(), tr)
  on conflict (user_id) do update set qualified = excluded.qualified, quota = excluded.quota, note = excluded.note, tracks = excluded.tracks,
    offline_cycle = excluded.offline_cycle, offline_used = excluded.offline_used, updated_by = app_uid(), updated_at = now();
end $$;

-- 给一篇通过的投稿分配担保人，分配即生效。系统里的人给 p_sponsor；中心以外的投稿可以只写名字
create or replace function assign_arr(p_registration uuid, p_sponsor uuid default null, p_sponsor_name text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare r arr_registration; s arr_sponsor; old arr_claim; cid uuid; nm text := nullif(btrim(coalesce(p_sponsor_name, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '担保人由中心负责人分配' using errcode = '42501'; end if;
  select * into r from arr_registration where id = p_registration for update;
  if not found then raise exception '这份申请不存在'; end if;
  if r.cycle is distinct from arr_current() then raise exception '「%」一轮已经结束', r.cycle; end if;
  if r.status <> 'approved' then raise exception '申请通过以后才能分配担保人'; end if;
  if exists (select 1 from arr_claim where reg_id = r.id and status in ('pending', 'agreed')) then raise exception '这篇投稿已有担保人，要换人请先撤回'; end if;
  if p_sponsor is null then
    if nm is null then raise exception '请选择担保人'; end if;
    if r.project_id is not null then raise exception '研究单元的投稿，担保人从登记过资格的人里选'; end if;
    if length(nm) > 80 then raise exception '名字不得超过 80 个字'; end if;
    if exists (select 1 from app_user u left join person p on p.user_id = u.id where u.active and arr_norm(nm) in (arr_norm(u.name), arr_norm(p.name), arr_norm(nullif(p.name_en, '')))) then
      raise exception '「%」在系统里，请从担保人里选；还没有登记资格的，先在设置里登记', nm; end if;
    perform 1 from arr_cycle where name = r.cycle for no key update;
    if (select count(*) from arr_claim where cycle = r.cycle and sponsor_id is null and arr_norm(sponsor_name) = arr_norm(nm) and status in ('pending', 'agreed')) >= 2 then
      raise exception '「%」本轮已担保 2 篇，ARR 规定一人一轮最多 2 篇', nm; end if;
    insert into arr_claim (cycle, reg_id, sponsor_name, asked_by, status, decided_at) values (r.cycle, r.id, nm, app_uid(), 'agreed', now()) returning id into cid;
    return cid;
  end if;
  select * into s from arr_sponsor where user_id = p_sponsor for update;
  if not found or not s.qualified then raise exception '所选人员不具备 ARR 担保资格'; end if;
  if not exists (select 1 from app_user where id = p_sponsor and active) then raise exception '所选人员的账号已停用'; end if;
  -- 上线前研究单元自己请好的（没有挂申请）：还用这个人就接上，不重复占名额；换人就退掉
  if r.project_id is not null then select * into old from arr_claim where cycle = r.cycle and project_id = r.project_id and reg_id is null and status = 'agreed' for update; end if;
  if old.id is not null and old.sponsor_id = p_sponsor then
    if arr_used(p_sponsor) > least(s.quota, 2) then raise exception '所选人员在「%」一轮的名额已用完', r.cycle; end if;
    update arr_claim set reg_id = r.id where id = old.id;
    return old.id;
  end if;
  if arr_left(p_sponsor) <= 0 then raise exception '所选人员在「%」一轮的名额已用完', r.cycle; end if;
  if old.id is not null then update arr_claim set status = 'withdrawn', note = '担保改由中心分配' where id = old.id; end if;
  insert into arr_claim (cycle, project_id, reg_id, sponsor_id, asked_by, status, decided_at) values (r.cycle, r.project_id, r.id, p_sponsor, app_uid(), 'agreed', now()) returning id into cid;
  if p_sponsor is distinct from app_uid() then
    perform notify_user(p_sponsor, format('ARR 担保已分配：「%s」一轮有一篇投稿由你担保。题目、方向和填表时限在「成果 › ARR 申请」里；做不了的，请在那里写明原因', r.cycle));
  end if;
  return cid;
end $$;

-- 担保人做不了：写明原因，名额退回，投稿池里显示要另派
drop function if exists ask_arr(uuid, uuid);
drop function if exists answer_arr(uuid, boolean, text);
create or replace function decline_arr(p_id uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare c arr_claim; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into c from arr_claim where id = p_id for update;
  if not found or c.sponsor_id is null or c.sponsor_id is distinct from app_uid() then raise exception '没有这项担保，或不是分配给你的' using errcode = '42501'; end if;
  if c.status <> 'agreed' then raise exception '这项担保已结束'; end if;
  if c.cycle is distinct from arr_current() then raise exception '「%」一轮已经结束', c.cycle; end if;
  if nt is null then raise exception '请写明做不了的原因'; end if;
  if length(nt) > 200 then raise exception '原因不得超过 200 个字'; end if;
  update arr_claim set status = 'declined', decided_at = now(), note = nt where id = p_id;
end $$;

-- 撤回分配：只有中心负责人
create or replace function withdraw_arr(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare c arr_claim;
begin
  if app_role() is distinct from 'director' then raise exception '担保人由中心负责人分配和撤回' using errcode = '42501'; end if;
  select * into c from arr_claim where id = p_id for update;
  if not found then raise exception '没有这项担保'; end if;
  if c.status not in ('pending', 'agreed') then raise exception '这项担保已结束'; end if;
  update arr_claim set status = 'withdrawn', decided_at = now() where id = p_id;
  if c.sponsor_id is not null and c.sponsor_id is distinct from app_uid() then
    perform notify_user(c.sponsor_id, format('ARR 担保已撤回：「%s」一轮分配给你的一项担保已撤回，名额已退回', c.cycle));
  end if;
end $$;

-- 做任务得币：分配的担保到截稿以后才算，中途退回的不给
select pg_temp.fn_sub('coin_task_tick()', $x$from arr_claim c where c.status = 'agreed' and c.decided_at >= since;$x$,
  $x$from arr_claim c where c.status = 'agreed' and c.decided_at >= since and (c.reg_id is null or exists (select 1 from arr_cycle y where y.name = c.cycle and y.deadline <= now()));$x$);

-- ---------- 七、投出以后对上申请 ----------
create or replace function trg_r_arr_submission() returns trigger
language plpgsql security definer set search_path = public as $$
declare cid uuid; rid uuid;
begin
  if new.relation <> 'self' or not arr_venue(new.venue) then return null; end if;
  select id into rid from arr_registration where submission_id = new.id;
  if rid is null then
    -- 年月对得上才认：补登以前轮次的投稿，不占本轮的申请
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
  if not found or not (app_role() = 'director' or coalesce((select owner_id from project where id = c.project_id) = app_uid(), false)) then
    raise exception '没有这项担保，或你不能挂投稿' using errcode = '42501'; end if;
  if c.project_id is null then raise exception '中心以外的投稿没有投稿记录可挂'; end if;
  if c.status not in ('pending','agreed') then raise exception '这项担保已结束'; end if;
  if p_submission is not null then
    select * into s from submission where id = p_submission;
    if not found or s.project_id <> c.project_id or s.relation <> 'self' then raise exception '只能挂本研究单元的投稿'; end if;
    if exists (select 1 from arr_claim where submission_id = p_submission and id <> p_claim) then raise exception '这篇投稿已挂在另一项担保上'; end if;
    if exists (select 1 from arr_registration where submission_id = p_submission and id is distinct from c.reg_id) then raise exception '这篇投稿已挂在另一份申请上'; end if;
  end if;
  update arr_registration set submission_id = p_submission, updated_at = now() where id = c.reg_id and submission_id is distinct from p_submission;
  if c.submission_id is not distinct from p_submission then return; end if;
  update arr_claim set submission_id = p_submission where id = p_claim;
  perform emit_event('arr_claim', p_claim, case when p_submission is null then 'unlinked' else 'linked' end, null, null,
    jsonb_strip_nulls(jsonb_build_object('submission', p_submission, 'from', c.submission_id)));
end $$;
-- 没有自动对上的，在申请页手动挂；有担保的一并挂上
create or replace function link_arr_registration(p_id uuid, p_submission uuid) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; s submission; cid uuid;
begin
  select * into r from arr_registration where id = p_id for update;
  if not found or not arr_can_see(r) then raise exception '这份申请不存在，或你没有权限查看' using errcode = '42501'; end if;
  if not arr_can_edit(r) then raise exception '由研究单元负责人挂投稿' using errcode = '42501'; end if;
  if r.project_id is null then raise exception '中心以外的投稿没有投稿记录可挂'; end if;
  if r.status <> 'approved' then raise exception '申请通过以后才能挂投稿'; end if;
  if p_submission is not null then
    select * into s from submission where id = p_submission;
    if not found or s.project_id <> r.project_id or s.relation <> 'self' then raise exception '只能挂本研究单元的投稿'; end if;
    if exists (select 1 from arr_registration where submission_id = p_submission and id <> p_id) then raise exception '这篇投稿已挂在另一份申请上'; end if;
    if exists (select 1 from arr_claim where submission_id = p_submission and reg_id is distinct from p_id) then raise exception '这篇投稿已挂在另一项担保上'; end if;
  end if;
  update arr_registration set submission_id = p_submission, updated_at = now() where id = p_id;
  for cid in update arr_claim set submission_id = p_submission where reg_id = p_id and status in ('pending', 'agreed') and submission_id is distinct from p_submission returning id loop
    perform emit_event('arr_claim', cid, case when p_submission is null then 'unlinked' else 'linked' end, null, null, jsonb_strip_nulls(jsonb_build_object('submission', p_submission, 'from', r.submission_id)));
  end loop;
end $$;

select expose('open_arr_cycle(text, date, date, text, text)', 'set_arr_cycle(date, date, text, text)', 'save_arr_tracked(uuid, int, text, boolean, text, uuid)', 'save_arr_sponsor(uuid, boolean, int, text, int, text)',
  'register_arr(uuid, uuid, text, text, text, jsonb, boolean, boolean, text, numeric, boolean, numeric, boolean, boolean)', 'withdraw_arr_registration(uuid)', 'decide_arr(uuid, text, text, text)',
  'assign_arr(uuid, uuid, text)', 'decline_arr(uuid, text)', 'link_arr_registration(uuid, uuid)');

-- ---------- 八、页面读的 ----------
-- watch：名额要盯的作者，申请表要问作者里有没有他；只有名字，没有数字
create or replace view api.arr_cycle as
  select name, opened_at, (name = arr_current()) as current, month, deadline, tz, closes_on, coalesce(app_today() > closes_on, false) as closed, deadline + interval '48 hours' as form_due,
         arr_before(month) as before, (select string_agg(coalesce(p.name, t.name), '、' order by coalesce(p.name, t.name)) from arr_tracked t left join person p on p.id = t.person_id where t.active) as watch,
         arr_all() as can_pool, arr_outside_manager() as can_outside
  from arr_cycle where app_role() is not null;

-- 担保人名单：看全部的人；人事岗管资格，看不到已分配几篇；其余只有本人自己的一行
create or replace view api.arr_sponsor as
  select s.user_id, u.name as user_name, u.active as user_active, s.qualified, least(s.quota, 2) as quota,
         case when v.n then arr_used(s.user_id) end as used, case when v.n then arr_left(s.user_id) end as remaining,
         case when s.offline_cycle = arr_current() then s.offline_used else 0 end as offline_used,
         case when has_perm('people.manage') then s.note end as note, s.updated_at, s.tracks
  from arr_sponsor s join app_user u on u.id = s.user_id cross join lateral (select arr_all() or s.user_id = app_uid() as n) v
  where app_role() is not null and (v.n or has_perm('people.manage'));

-- 担保：看全部的人；担保人本人（只有题目、方向、时限和自己这一项，不写哪个研究单元）；往轮没有挂申请的，研究单元负责人和当时的申请人照旧看得到。
-- can_answer 只为旧的待办函数留着：分配即生效，没有要答复的
create or replace view api.arr_claim as
  select c.id, c.cycle, (c.cycle = arr_current()) as current, case when v.full then c.project_id end as project_id, case when v.full then p.code end as unit_code,
         case when v.full then coalesce(p.name, r.title) else r.title end as unit_name,
         c.sponsor_id, coalesce((select name from app_user where id = c.sponsor_id), c.sponsor_name) as sponsor_name, c.status,
         (select name from app_user where id = c.asked_by) as asked_by_name, c.asked_at, c.decided_at,
         case when v.full or c.status = 'declined' then c.note end as note,
         false as can_answer, coalesce(c.status in ('pending', 'agreed') and app_role() = 'director', false) as can_withdraw,
         c.submission_id, (select s.title from submission s where s.id = c.submission_id) as submission_title,
         coalesce(v.full and c.project_id is not null and c.reg_id is null and c.status in ('pending', 'agreed') and (p.owner_id = app_uid() or app_role() = 'director'), false) as can_link,
         c.reg_id, r.title, r.track, y.deadline, y.tz, y.deadline + interval '48 hours' as form_due,
         coalesce(c.status = 'agreed' and c.sponsor_id = app_uid() and c.cycle = arr_current(), false) as can_decline
  from arr_claim c left join project p on p.id = c.project_id left join arr_registration r on r.id = c.reg_id left join arr_cycle y on y.name = c.cycle
    cross join lateral (select arr_all() or c.reg_id is null as full) v
  where app_role() is not null and (arr_all() or coalesce(c.sponsor_id = app_uid(), false) or (c.reg_id is null and coalesce(p.owner_id = app_uid() or c.asked_by = app_uid(), false)));

-- 名额：要盯的作者本轮已通过、待定、还能通过几篇。只给看全部的人
create or replace view api.arr_cap as
  select t.id, t.person_id, coalesce(p.name, t.name) as name, t.cap, arr_count(k.id, arr_current(), '{approved}') as approved, arr_count(k.id, arr_current(), '{pending}') as pending,
         greatest(0, t.cap - arr_count(k.id, arr_current(), '{approved}')) as remaining, t.aliases, t.active
  from arr_tracked t left join person p on p.id = t.person_id cross join lateral (select coalesce(t.person_id, t.id) as id) k where arr_all();

-- 研究单元本轮以前最近一次 ARR 投稿：申请时带出来，只给能申请的人
create or replace view api.arr_prev as
  select p.id as project_id, s.id as submission_id, s.title, s.cycle, s.status, s.ac_overall, (select round(avg(r.overall), 2) from submission_review r where r.submission_id = s.id) as mean_overall, s.keep_reviewers, s.keep_ac
  from arr_cycle c join project p on p.layer = 'paper' and p.active cross join lateral arr_prev(p.id, c.month) s
  where c.name = arr_current() and s.id is not null and app_role() is not null and (arr_all() or p.owner_id = app_uid());

-- 申请：看得到的那几份给全；名额提醒、谁退回过担保、上线前请过谁，只给看全部的人
create or replace view api.arr_registration as
  select r.id, r.cycle, (r.cycle = arr_current()) as current, r.project_id, p.code as unit_code, p.name as unit_name, r.contact, r.title, r.track,
         (select jsonb_agg(jsonb_build_object('person_id', a.person_id, 'name', a.name, 'joint', a.joint) order by a.ord) from arr_reg_author a where a.reg_id = r.id) as authors,
         (select string_agg(a.name, '、' order by a.name) from arr_tracked t join arr_reg_author a on a.reg_id = r.id and (a.person_id = t.person_id or a.tracked_id = t.id) where t.active) as tracked_names,
         r.resub, r.prev_id, coalesce(s.cycle, r.prev_cycle) as prev_cycle, coalesce(s.ac_overall, r.prev_score) as prev_score, (r.prev_none and s.ac_overall is null) as prev_none,
         coalesce((select round(avg(w.overall), 2) from submission_review w where w.submission_id = s.id), r.prev_mean) as prev_mean,
         r.keep_reviewers, r.keep_ac, arr_issues_for(r.id) as issues,
         r.status, r.suggest_venue, r.decide_note, (select name from app_user where id = r.decided_by) as decided_by_name, r.decided_at,
         r.submission_id, (select x.title from submission x where x.id = r.submission_id) as submission_title,
         (select name from app_user where id = r.created_by) as created_by_name, r.created_at,
         (v.edit and r.cycle = arr_current() and r.status in ('pending', 'approved', 'returned') and (r.submission_id is null or app_role() = 'director')) as can_edit,
         (app_role() = 'director' and r.cycle = arr_current() and r.status in ('pending', 'approved') and r.submission_id is null) as can_decide,
         (app_role() = 'director' and r.cycle = arr_current() and r.status = 'approved' and k.id is null) as can_assign,
         (r.project_id is not null and r.status = 'approved' and v.edit) as can_link,
         coalesce((select name from app_user where id = k.sponsor_id), k.sponsor_name) as sponsor_name,
         case when v.pool then k.id end as claim_id, case when v.pool then k.sponsor_id end as sponsor_id, case when v.pool then (select x.tracks from arr_sponsor x where x.user_id = k.sponsor_id) end as sponsor_tracks,
         case when v.pool and k.id is null and r.status = 'approved' then (select jsonb_agg(jsonb_build_object('name', (select name from app_user where id = z.sponsor_id), 'note', z.note) order by z.decided_at desc)
           from arr_claim z where z.reg_id = r.id and z.status = 'declined') end as declined,
         case when v.pool and k.id is null then (select jsonb_build_object('user_id', z.sponsor_id, 'name', (select name from app_user where id = z.sponsor_id))
           from arr_claim z where z.reg_id is null and z.project_id = r.project_id and z.cycle = r.cycle and z.status = 'agreed' limit 1) end as earlier
  from arr_registration r left join project p on p.id = r.project_id left join submission s on s.id = r.prev_id
    left join arr_claim k on k.reg_id = r.id and k.status in ('pending', 'agreed')
    cross join lateral (select arr_can_edit(r) as edit, arr_all() as pool) v
  where arr_can_see(r);
grant select on api.arr_cycle, api.arr_sponsor, api.arr_claim, api.arr_cap, api.arr_prev, api.arr_registration to app_api;
