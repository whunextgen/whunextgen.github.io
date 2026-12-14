-- 0620 首页任务面板第二轮（中心负责人 2026-12-14 审定的三项后续）
--   一、每日登录发名义币：每天 1 个，每期（两周一期，token_period）至多 5 天。
--       规则参数 login_coin 改为 1（仍是 0 的才改，已另设的不动），新增 login_coin_cap（每期至多几天，默认 5）；任务发币规则 login 的数额改为 1。
--       在 mark_presence() 当天第一次打开时发，经 coin_task_give，幂等键 login:<北京时间日期>；本期已发满上限的不再发（只算真正发了币的天）。
--       与日常登记（daily，登记当日修订稿件）无关，两者各算各的。不加定时任务。
--   二、研究单元任务：正则按现有记录判定，发给研究单元负责人。
--       绑定 Aldine 项目      unit_aldine 10   研究单元绑定了 Aldine 项目；每个研究单元一次（键：研究单元编号）
--       设定投稿目标          unit_target 6    目标会议和投稿截止日都填了；每个研究单元一次，改目标不再发（键：研究单元编号）
--       本期有推进            沿用 snapshot 10 本期交了阶段稿，且与上一份不是同一次 Aldine 提交；只显示，不另发
--       按期投稿              unit_ontime 30   登记本稿投稿（relation = self）时已设了截止日、且登记日（北京时间）不晚于当时的截止日；另发，原「投稿登记」6 照旧
--                                              （键：投稿编号；每份投稿一次，只在登记那一刻按当时的截止日判，之后改截止日不会给已有投稿再发）。
--                                              截止日过了没投的只记一次未按期（unit_task_miss），不扣币
--       停滞提醒              沿用 unit_stall（连续两期未登记双周表即停滞）和现有待办 unit_stalled；首页研究单元卡片标红。不扣币
--       判定在写入时（绑定、改目标、登记投稿的触发器）做一次，每天的 unit_stall_tick 末尾再整体补一遍（漏的、上线前已满足的）。不加定时任务。
--       没完成的进负责人的待办（todo_src_u_unit_task），首页「任务 · 本期」里直接去办。
--   三、项目表加 target_due（投稿截止日）、target_set_at（截止日最近一次设定的时刻）；set_unit_basic 可改 target_due。
--   四、api.unit_task：本人所在研究单元（负责人或名单里）的各项任务做没做，首页研究单元卡片用。
-- 指南：已同步（web/src/guide.tsx「第一次使用」「代币」两节、docs/manual/member.md 第一节与 1.4、研究单元基本项的投稿截止日）

-- ---------- 一、每日登录 ----------
update path_param set value = '1'::jsonb where key = 'login_coin' and value = '0'::jsonb;
insert into path_param (key, value) values ('login_coin_cap', '5') on conflict (key) do nothing;
update rule_param_def set dflt = '1', note = '当天第一次打开正则发的名义币，每期至多发「每期登录发币天数」那么多天，计入做任务得名义币的季度上限；为 0 时不发' where key = 'login_coin';
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('login_coin_cap', '会议与卡片', '每期登录发币天数', 'number', 0, 14, true, '5',
   '每期（两周）至多几天发每日登录的名义币；满了以后当天照样记已签到，只是不再发币', 65)
on conflict (key) do nothing;
update coin_task_rule set amount = 1, label = '每日登录（每天 1 个，每期至多 5 天；数额和天数见规则参数）' where code = 'login';

create or replace function mark_presence() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := app_uid(); d date := app_today(); fresh boolean; streak int; amt numeric := 0; want numeric; meet boolean := d_param_bool('login_meeting_signin', false);
        e attend_event; signed text; per date := token_period(app_today()); cap int := greatest(0, floor(d_param_num('login_coin_cap', 5))::int); used int;
begin
  if u is null then raise exception '请先登录' using errcode = '42501'; end if;
  insert into presence_day (user_id, day) values (u, d) on conflict do nothing;
  fresh := found;
  -- 连续天数：从今天往前数，日期连着的有几天
  select count(*) into streak from (
    select x.day, row_number() over (order by x.day desc) rn from presence_day x where x.user_id = u and x.day <= d and x.day > d - 400) s
  where s.day = d - (s.rn - 1)::int;
  want := d_param_num('login_coin', 0);
  -- 本期已发了几天（只算真正发了币的；键 login:<日期>，按日期落在本期里数）
  select count(*) into used from coin_task_award a
  where a.user_id = u and a.code = 'login' and a.amount > 0 and a.source_key between 'login:' || per and 'login:' || (per + 13);
  if fresh and want > 0 and used < cap then
    amt := coin_task_give(u, 'login', 'login:' || d, want, '每日登录');
    if amt > 0 then used := used + 1; end if;
  end if;
  if meet then
    select * into e from attend_event x
    where x.started_at is not null and x.ended_at is null and x.held_on = d
      and (x.kind <> 'finance' or finmeet_member(u))
    order by x.started_at desc limit 1;
    if found and not exists (select 1 from attend a where a.event_id = e.id and a.user_id = u and a.status = 'present') then
      insert into attend (event_id, user_id, status, source) values (e.id, u, 'present', 'page')
      on conflict (event_id, user_id) do update set status = 'present', made_up = false, source = coalesce(attend.source, 'page');
      signed := coalesce(e.title, case e.kind when 'lecture' then '周日讲座' when 'seminar' then (select name from seminar where code = e.seminar) || '主题研讨会'
                                              when 'finance' then '财务人事会议' when 'council' then '联席会议' else '会议' end);
    end if;
  end if;
  return jsonb_build_object('day', d, 'first', fresh, 'streak', streak, 'coins', amt, 'meeting_on', meet, 'meeting', signed,
                            'login_days', used, 'login_cap', cap);
end $$;
select expose('mark_presence()');

-- ---------- 二、研究单元任务 ----------
alter table project add column if not exists target_due date;
alter table project add column if not exists target_set_at timestamptz;

-- 截止日一改就记下设定时刻：按期投稿只认设定之后登记的投稿
create or replace function trg_unit_target_set() returns trigger language plpgsql as $$
begin
  if new.layer is distinct from 'paper' then new.target_due := null; end if;
  if new.target_due is distinct from old.target_due then new.target_set_at := case when new.target_due is null then null else now() end; end if;
  return new;
end $$;
drop trigger if exists unit_target_set on project;
create trigger unit_target_set before update of target_due, layer on project for each row execute function trg_unit_target_set();

insert into coin_task_rule (code, label, amount, quarter_cap, sort) values
  ('unit_aldine', '研究单元绑定 Aldine 项目（负责人，每个研究单元一次）', 10, null, 34),
  ('unit_target', '研究单元设定投稿目标：目标会议和投稿截止日（负责人，每个研究单元一次，改目标不再发）', 6, null, 35),
  ('unit_ontime', '研究单元按期投稿：截止日之前登记本稿投稿（负责人，每份投稿一次；「投稿登记」另计）', 30, null, 36)
on conflict (code) do nothing;

-- 截止日过了没投的：只记一次，不扣币
create table if not exists unit_task_miss (
  project_id uuid not null references project(id) on delete cascade,
  code       text not null,
  ref        text not null,
  at         timestamptz not null default now(),
  primary key (project_id, code, ref)
);
select seal('unit_task_miss');

-- 本期有推进：本期交了研究单元的阶段稿，且与上一份不是同一次 Aldine 提交（两份都记了提交编号且相同的不算）
create or replace function unit_progress(p_unit uuid, p_per date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from snapshot s
    where s.project_id = p_unit and s.person_id is null and s.period_start = p_per
      and not exists (
        select 1 from snapshot o
        where o.project_id = p_unit and o.person_id is null and o.aldine_commit is not null and o.aldine_commit = s.aldine_commit
          and o.period_start = (select max(z.period_start) from snapshot z where z.project_id = p_unit and z.person_id is null and z.period_start < p_per)))
$$;

-- 按期投稿（显示用）：当前目标设定之后登记、登记时已按期得过币的第一份本稿投稿
create or replace function unit_ontime_sub(p_unit uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select s.id from submission s join project p on p.id = s.project_id
  where p.id = p_unit and p.target_due is not null and s.relation = 'self'
    and s.imported_at >= coalesce(p.target_set_at, '-infinity'::timestamptz)
    and exists (select 1 from coin_task_award a where a.code = 'unit_ontime' and a.source_key = s.id::text)
  order by s.imported_at limit 1
$$;

-- 按期投稿发币：只在登记投稿那一刻，按当时生效的截止日判；键是投稿编号，之后改截止日不会再发
create or replace function unit_ontime_give(p_sub uuid) returns int
language plpgsql security definer set search_path = public as $$
declare s submission; p project;
begin
  select * into s from submission where id = p_sub;
  if not found or s.relation is distinct from 'self' then return 0; end if;
  select * into p from project where id = s.project_id;
  if not found or p.layer <> 'paper' or not p.active or p.proposed or p.owner_id is null
     or coalesce(p.unit_status, 'active') <> 'active' or p.target_due is null then return 0; end if;
  if (coalesce(s.imported_at, now()) at time zone 'Asia/Shanghai')::date > p.target_due then return 0; end if;
  return (coin_task_give(p.owner_id, 'unit_ontime', s.id::text, coin_rule_amt('unit_ontime', 30),
                         format('按期投稿：%s（%s 截止）', p.name, to_char(p.target_due, 'MM-DD'))) > 0)::int;
end $$;
revoke execute on function unit_ontime_give(uuid) from public;

-- 判定并发币（幂等：coin_task_give 按 code + 键只发一次）。p_unit 为空时整体扫一遍进行中的研究单元
create or replace function unit_task_sweep(p_unit uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select p.id, p.name, p.owner_id, p.aldine_project_id, p.target_venue, p.target_due from project p
           where p.layer = 'paper' and p.active and not p.proposed and p.owner_id is not null and coalesce(p.unit_status, 'active') = 'active'
             and (p_unit is null or p.id = p_unit) loop
    if r.aldine_project_id is not null then
      n := n + (coin_task_give(r.owner_id, 'unit_aldine', r.id::text, coin_rule_amt('unit_aldine', 10), format('绑定 Aldine 项目：%s', r.name)) > 0)::int;
    end if;
    if r.target_venue is not null and r.target_due is not null then
      n := n + (coin_task_give(r.owner_id, 'unit_target', r.id::text, coin_rule_amt('unit_target', 6), format('设定投稿目标：%s', r.name)) > 0)::int;
    end if;
    if r.target_due is not null then
      -- 发币只在登记投稿时（unit_ontime_give）；这里只记未按期
      if unit_ontime_sub(r.id) is null and r.target_due < app_today() then
        insert into unit_task_miss (project_id, code, ref) values (r.id, 'ontime', r.target_due::text) on conflict do nothing;
      end if;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function unit_task_sweep(uuid) from public;

-- 写入时判定：绑定、改目标、登记投稿
create or replace function trg_unit_task() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'submission' then
    perform unit_ontime_give(new.id);
    perform unit_task_sweep((to_jsonb(new) ->> 'project_id')::uuid);
  else perform unit_task_sweep((to_jsonb(new) ->> 'id')::uuid); end if;
  return null;
end $$;
drop trigger if exists unit_task_project on project;
create trigger unit_task_project after update of aldine_project_id, target_venue, target_due on project for each row execute function trg_unit_task();
drop trigger if exists unit_task_submission on submission;
create trigger unit_task_submission after insert on submission for each row execute function trg_unit_task();

-- 每天的停滞检查末尾整体补一遍
do $$
declare d text := pg_get_functiondef('public.unit_stall_tick()'::regprocedure); x text;
begin
  x := replace(d, E'  return n;\nend', E'  perform unit_task_sweep(null);\n  return n;\nend');
  if x = d then raise exception '停滞检查没有改上'; end if;
  execute x;
end $$;

-- 基本项加投稿截止日（其余同 0370）
create or replace function public.set_unit_basic(p_unit uuid, p_field text, p_value text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare p project; v text := nullif(btrim(coalesce(p_value, '')), ''); dd date;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_field in ('aldine_main', 'aldine_project_id') then perform set_unit_aldine(p_unit, v); return; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if not can_edit_unit_basics(p_unit) then raise exception '研究单元的基本项由负责人、名单里的人和中心负责人修改' using errcode = '42501'; end if;
  if p.unit_status = 'ended' and app_role() is distinct from 'director' then raise exception '研究单元已结束，基本项不再修改'; end if;
  if p_field = 'repo_url' then
    if v is not null and (v !~ '^https://[^[:space:]]+$' or length(v) > 500) then raise exception '代码仓库链接须以 https:// 开头，不含空格，不超过 500 个字符'; end if;
    update project set repo_url = v where id = p_unit;
  elsif p_field = 'target_venue' then
    if v is not null and length(v) > 100 then raise exception '目标会议不超过 100 个字'; end if;
    update project set target_venue = v where id = p_unit;
  elsif p_field = 'target_due' then
    if v is not null then
      begin dd := v::date; exception when others then raise exception '投稿截止日写成 2027-02-15 这样的日期'; end;
      if dd is distinct from p.target_due and dd < app_today() then raise exception '投稿截止日不能早于今天（北京时间）'; end if;
    end if;
    update project set target_due = dd where id = p_unit;
  else
    raise exception '只能改绑定的 Aldine 项目（aldine_main）、代码仓库（repo_url）、目标会议（target_venue）、投稿截止日（target_due）';
  end if;
end $function$;

-- api.project 末尾加投稿截止日（其余同 0300）
create or replace view api.project as
select p.id, p.code, p.name, p.kind, p.owner_id, u.name as owner_name, p.active,
         can_edit_project(p.id) as mine, p.labor_cap_ratio,
         p.layer, p.parent_id, pp.code as parent_code, pp.name as parent_name, pp.owner_id as parent_owner_id,
         can_see_project(p.id) as seen,
         is_on_project(p.id) as member,
         (p.kind <> 'public' and p.active and (has_perm('budget.project', p.id) or has_perm('budget.setup'))) as can_roster,
         project_member_count(p.id) as members,
         u.scholar_url as owner_scholar_url, project_member_count(p.id, false) as direct_members,
         p.unit_status, p.recruiting, p.aldine_main, p.repo_url, p.target_venue,
         (p.layer = 'paper' and can_edit_unit_basics(p.id)) as can_edit_basics,
         (p.layer = 'paper' and can_manage_unit(p.id)) as can_manage_unit,
         p.target_due
  from project p left join app_user u on u.id = p.owner_id left join project pp on pp.id = p.parent_id
  where app_role() is not null and (p.active or has_perm('budget.setup')
    or (p.layer = 'paper' and (p.owner_id = app_uid() or app_role() = 'director'
        or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null))));

-- ---------- 三、本人所在研究单元的任务 ----------
create or replace view api.unit_task as
  with u as (
    select p.*, (p.owner_id = app_uid()) as is_owner, token_period(app_today()) as per from project p
    where app_uid() is not null and p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') = 'active'
      and (p.owner_id = app_uid() or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null))
  )
  select u.id as project_id, u.is_owner, x.code, x.label, x.done, x.missed, x.due, x.coins, x.link, x.sort, u.target_venue, u.target_due
  from u cross join lateral (values
    ('aldine', '绑定 Aldine 项目', u.aldine_project_id is not null, false, null::date, coin_rule_amt('unit_aldine', 10), '#/unit/' || u.id, 1),
    ('target', '设定投稿目标', u.target_venue is not null and u.target_due is not null, false, null::date, coin_rule_amt('unit_target', 6), '#/unit/' || u.id, 2),
    ('progress', '本期有推进', unit_progress(u.id, u.per), false, u.per + 13, coin_rule_amt('snapshot', 10), '#/iterate/submit', 3),
    ('ontime', '按期投稿', unit_ontime_sub(u.id) is not null,
       u.target_due is not null and u.target_due < app_today() and unit_ontime_sub(u.id) is null,
       u.target_due, coin_rule_amt('unit_ontime', 30), '#/unit/' || u.id || '/outcome', 4),
    ('stall', '停滞提醒', unit_stall(u.id) = 'active', unit_stall(u.id) <> 'active', null::date, 0::numeric, '#/unit/' || u.id || '/biweekly', 5)
  ) x(code, label, done, missed, due, coins, link, sort)
  where x.code <> 'ontime' or u.target_due is not null;
grant select on api.unit_task to app_api;

-- 没完成的进负责人的待办（停滞沿用 todo_src_r_unit 的 unit_stalled）
create or replace view todo_src_u_unit_task as
with u as (
  select p.id, p.name, p.owner_id, p.aldine_project_id, p.target_venue, p.target_due, token_period(app_today()) as per, coalesce(p.checked_at, p.created_at) as since
  from project p join app_user au on au.id = p.owner_id and au.active
  where p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') = 'active'
)
select u.owner_id as user_id, 'unit_task_aldine'::text as kind, 'unit'::text as obj_kind, u.id as obj_id,
       format('研究单元「%s」绑定 Aldine 项目：阶段稿、录用稿从这个项目交', u.name) as title, '#/unit/' || u.id as link, u.since, null::date as due
from u where u.aldine_project_id is null
union all
select u.owner_id, 'unit_task_target', 'unit', u.id,
       format('研究单元「%s」设定投稿目标：目标会议和投稿截止日', u.name), '#/unit/' || u.id, u.since, null::date
from u where u.target_venue is null or u.target_due is null
union all
select u.owner_id, 'unit_task_progress', 'unit', u.id,
       format('研究单元「%s」本期还没有推进：交本期阶段稿', u.name), '#/iterate/submit', u.per::timestamp at time zone 'Asia/Shanghai', u.per + 13
from u where not unit_progress(u.id, u.per)
union all
select u.owner_id, 'unit_task_ontime', 'unit', u.id,
       format('研究单元「%s」按期投稿：%s，%s 前登记投稿', u.name, u.target_venue, to_char(u.target_due, 'YYYY-MM-DD')), '#/unit/' || u.id || '/outcome', u.since, u.target_due
from u where u.target_venue is not null and u.target_due is not null and u.target_due >= app_today() and unit_ontime_sub(u.id) is null;

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('unit_task_aldine',   '研究单元', 'pri',  '绑定', 42, '研究单元待绑定 Aldine 项目 {n} 个'),
  ('unit_task_target',   '研究单元', 'pri',  '设定', 42, '研究单元待设定投稿目标 {n} 个'),
  ('unit_task_progress', '研究单元', 'pri',  '交阶段稿', 42, null),
  ('unit_task_ontime',   '研究单元', 'warn', '登记投稿', 42, null)
on conflict (kind) do nothing;
select rebuild_my_todo();
