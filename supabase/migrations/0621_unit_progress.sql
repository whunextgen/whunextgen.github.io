-- 0621 研究单元「有推进」与停滞的新口径（中心负责人 2026-12-14 审定）
--   一、一期算「有推进」须三项都满足：
--       1. 双周表：这一期登记了（只在登记日登，当天 24:00 截止，不补登，规矩不变）；
--       2. Aldine 提交：研究单元绑定的 Aldine 项目，这一期（北京时间，两周一期，token_period）main 上至少有一次提交（aldine_commit_seen）；
--       3. 专题会讨论：这一期本单元的阶段稿在主题研讨会上做了口头报告或海报，并且讨论结束（snapshot_pitch.status = 'closed'、
--          format 为 oral 或 poster，与发 oral、poster 名义币同一条记录；按讨论结束的北京时间日期落在这一期里算）。
--          这一期没有可参加的主题研讨会（没有未取消的研讨会场次，也没有开过的研讨会）的，这一项不适用，不算缺。
--       只有提交不能抵双周表，只有双周表也不能抵提交。没绑定 Aldine 项目的，第 2 项永远不满足。
--   二、停滞：已结束的一期不满足即停滞（规则参数 stall_periods，默认 1 期）；本期三项已都满足的即恢复。
--       停滞后自动进下一场联席会议议程过问（沿用 stall_motions / stall_motions_sync），恢复前每一场都列；停滞满 stall_periods + 2 期仍未恢复的转终止议题。
--   三、起算：从规则参数 progress_dual_from（默认 2026-12-21，下一个登记日）那一期起按新口径；更早的各期照旧
--       （停滞：登了双周表或有 Aldine 提交即算有动静，连续两期没有才停滞；本期有推进：交了阶段稿且不是同一次提交），不倒算。
--       参数 stall_counts_aldine 不再使用（保留键，被本口径取代）。
--   四、日常 01（修订）：本人有对得上人的 Aldine 提交（aldine_commit_seen.user_id）的那一天自动记为已登记（daily_rev，via = 'aldine'），
--       名义币与手动登记同一条路（coin_task_tick 按 daily 发，键是日期，每期至多 10 天）；手动登记照旧可用。只记最近 14 天内的。
--   五、对不上人的提交：研究单元名单里的人有待办「把你的 Aldine 署名对到正则」，认领一个署名记进本人 person.aldine_names，
--       并把这个单元里这个署名的提交补上 user_id（补上的那天也自动记日常）。
--   六、每天读 Aldine 时顺带记提交说明（message）和项目记忆文件（TASKS.md、FINDINGS.md、RESULTS.md、DECISIONS.md），
--       双周表登记表据此预填；只是预填，负责人核对后自己点登记。
--   不加定时任务：判定都是即时计算，停滞沿用每天的 unit_stall_tick，提交和记忆文件随每天的 Aldine 读取（aldineWatch）进来。
-- 指南：已同步（web/src/guide.tsx「研究单元」双周表与停滞、docs/manual/member.md 1.4 与研究单元一节、docs/manual/unit-owner.md 停滞一节）

-- ---------- 参数 ----------
insert into path_param (key, value) values
  ('progress_dual_from', to_jsonb('2026-12-21'::date)),
  ('stall_periods', '1'),
  ('daily_aldine_on', 'true')
on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('progress_dual_from', '起始日期', '研究单元三项推进起算', 'date', null, null, false, '"2026-12-21"',
   '这一期（含）以后，一期须双周表、Aldine 提交、专题会讨论三项都满足才算有推进；更早的各期照旧口径', 56),
  ('stall_periods', '研究单元', '几期不满足即停滞', 'number', 1, 4, true, '1',
   '已结束的期里连续几期不满足三项推进即转为停滞，进联席会议过问；再过两期仍未恢复的转终止议题', 40)
on conflict (key) do nothing;
-- stall_counts_aldine 自本迁移起不再读取：被三项推进口径（progress_dual_from、stall_periods）取代，键保留

create or replace function progress_dual_from() returns date language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::date from path_param where key = 'progress_dual_from'), date '2026-12-21')
$$;

-- ---------- 表 ----------
alter table aldine_commit_seen add column if not exists message text;
create index if not exists aldine_commit_seen_user on aldine_commit_seen (user_id, committed_at) where user_id is not null;
create index if not exists aldine_commit_seen_nouser on aldine_commit_seen (unit_id, committed_at) where user_id is null;
alter table daily_rev add column if not exists via text check (via is null or via in ('page', 'aldine'));

-- 项目记忆文件：每天读 Aldine 时记下（只留最近一次读到的）
create table if not exists aldine_memory (
  unit_id  uuid not null references project(id) on delete cascade,
  aldine   text not null,
  file     text not null check (file in ('TASKS.md', 'FINDINGS.md', 'RESULTS.md', 'DECISIONS.md')),
  body     text not null,
  read_at  timestamptz not null default now(),
  primary key (unit_id, file)
);
select seal('aldine_memory');

-- ---------- 一期的三项 ----------
-- 这一期有没有可参加的主题研讨会：未取消、未落空的研讨会场次，或开过的研讨会
create or replace function seminar_held_in(p_per date) returns int language sql stable security definer set search_path = public as $$
  select (select count(*) from meeting_session m where m.kind = 'seminar' and m.status not in ('cancelled', 'missed') and m.held_on >= p_per and m.held_on < p_per + 14)::int
       + (select count(*) from attend_event e where e.kind = 'seminar' and e.held_on >= p_per and e.held_on < p_per + 14
            and not exists (select 1 from meeting_session m where m.event_id = e.id))::int
$$;

create or replace function unit_period_parts(p_unit uuid, p_per date)
returns table (biweekly boolean, commits int, authors text[], seminars int, discussed boolean, dual boolean, ok boolean)
language sql stable security definer set search_path = public as $$
  with x as (
    select exists (select 1 from biweekly_report b where b.project_id = p_unit and b.period_start = p_per) as bw,
           (select count(*) from aldine_commit_seen s where s.unit_id = p_unit
              and s.committed_at >= (p_per::timestamp at time zone 'Asia/Shanghai') and s.committed_at < ((p_per + 14)::timestamp at time zone 'Asia/Shanghai'))::int as n,
           (select coalesce(array_agg(distinct coalesce(u.name, nullif(btrim(s.author), ''), '—')), '{}') from aldine_commit_seen s left join app_user u on u.id = s.user_id
             where s.unit_id = p_unit and s.committed_at >= (p_per::timestamp at time zone 'Asia/Shanghai') and s.committed_at < ((p_per + 14)::timestamp at time zone 'Asia/Shanghai')) as who,
           seminar_held_in(p_per) as sem,
           exists (select 1 from snapshot_pitch k join snapshot s on s.id = k.snapshot_id
                   where s.project_id = p_unit and k.status = 'closed' and k.format in ('oral', 'poster')
                     and k.closed_at >= (p_per::timestamp at time zone 'Asia/Shanghai') and k.closed_at < ((p_per + 14)::timestamp at time zone 'Asia/Shanghai')) as talk,
           p_per >= progress_dual_from() as dual)
  select bw, n, who, sem, talk, dual,
         case when dual then bw and n > 0 and (sem = 0 or talk) else bw or n > 0 end
  from x
$$;

create or replace function unit_period_ok(p_unit uuid, p_per date) returns boolean language sql stable security definer set search_path = public as $$
  select ok from unit_period_parts(p_unit, p_per)
$$;

-- ---------- 停滞 ----------
-- 从最近结束的一期往前，取连续不满足的各期（至多 8 期），再从最早的一期往后数：数到第 i 期时 i 达到这一期口径的门槛
-- （新口径 stall_periods，旧口径照旧 2 期）即从这一期起停滞；停滞之后又满两期仍不满足的应予终止。本期（新口径）三项已都满足的算已恢复。
-- 全按新口径时：满 stall_periods 期停滞，满 stall_periods + 2 期终止；全按旧口径时与原来一样（2 期停滞、4 期终止）；跨起算日的不倒算
create or replace function unit_stall(p_project uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare cur date := token_period(app_today()); dual date := progress_dual_from();
  from_d date := greatest((select (value #>> '{}')::date from path_param where key = 'daily_from'), biweekly_from(p_project));
  thr int := greatest(1, coalesce((c_param('stall_periods', '1') #>> '{}')::int, 1)); d date; run date[] := '{}'; i int; s int; need int;
begin
  if cur >= dual and cur >= from_d and unit_period_ok(p_project, cur) then return 'active'; end if;
  d := cur - 14;
  while d >= from_d and coalesce(array_length(run, 1), 0) < 8 loop
    if unit_period_ok(p_project, d) then exit; end if;
    run := d || run;          -- 最早的在前
    d := d - 14;
  end loop;
  for i in 1 .. coalesce(array_length(run, 1), 0) loop
    need := case when run[i] >= dual then thr else 2 end;
    if i >= need then s := i; exit; end if;
  end loop;
  if s is null then return 'active'; end if;
  return case when array_length(run, 1) - s >= 2 then 'terminate' else 'stalled' end;
end $$;

-- 本期一旦不满足就会停滞吗（卡片「本期不满足即停滞」）：新口径的本期，往前连续不满足的期数再加本期即到门槛
create or replace function unit_stall_risk(p_project uuid) returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
declare cur date := token_period(app_today()); thr int := greatest(1, coalesce((c_param('stall_periods', '1') #>> '{}')::int, 1)); k int := 0; d date;
  from_d date := greatest((select (value #>> '{}')::date from path_param where key = 'daily_from'), biweekly_from(p_project));
begin
  if cur < progress_dual_from() or cur < from_d or unit_period_ok(p_project, cur) then return false; end if;
  d := cur - 14;
  while k < thr - 1 and d >= from_d loop
    if unit_period_ok(p_project, d) then exit; end if;
    k := k + 1; d := d - 14;
  end loop;
  return k + 1 >= thr;
end $$;

-- 停滞的通知和待办改说法（其余不变）
do $$
declare d text; x text;
begin
  d := pg_get_functiondef('public.unit_stall_tick()'::regprocedure);
  x := replace(replace(replace(d,
    '连续两期未登记双周表，已转为停滞，负责人须到联席会议说明', '有一期没有达到「有推进」（双周表、Aldine 提交、专题会讨论三项），已转为停滞，负责人须到联席会议说明'),
    '连续两期未登记双周表', '有一期没有达到「有推进」'),
    '停滞满两期仍未恢复', '停滞后又满两期仍未恢复');
  if x = d then raise exception '停滞检查的说法没有改上'; end if;
  execute x;

  d := pg_get_viewdef('todo_src_r_unit'::regclass);
  x := replace(replace(d,
    '研究单元「%s」连续两期未登记双周表，已转为停滞：请登记双周表，并到联席会议说明', '研究单元「%s」有一期没有达到「有推进」，已转为停滞：本期把双周表、Aldine 提交、专题会讨论三项做齐即恢复，并到联席会议说明'),
    '研究单元「%s」停滞满两期，应予终止：恢复登记双周表，或在联席会议说明', '研究单元「%s」停滞后又满两期，应予终止：本期把三项做齐，或在联席会议说明');
  if x = d then raise exception '停滞待办的说法没有改上'; end if;
  execute 'create or replace view todo_src_r_unit as ' || x;
end $$;

-- 过问、终止议题的说明
create or replace function stall_motions(p_unit uuid, p_status text) returns void language plpgsql security definer set search_path = public as $$
declare u project; par project; v_id uuid;
begin
  select * into u from project where id = p_unit;
  select * into par from project where id = u.parent_id;
  if p_status = 'stalled' then
    if exists (select 1 from motion where ref_kind = 'unit_stall' and ref_id = p_unit and status in ('proposed','seconded','voting')) then return; end if;
    v_id := motion_auto('unit_stall', p_unit, null, 'unit', format('过问：研究单元「%s」停滞', u.name),
      format(E'研究单元「%s」（%s）有一期没有达到「有推进」，已转为停滞。一期须三项都满足：登记日登了双周表、绑定的 Aldine 项目 main 上有提交、阶段稿在主题研讨会上讨论结束（这一期没有研讨会的不看这一项）。\n所挂课题：%s\n负责人：%s\n\n请负责人到会说明情况和恢复计划。过问不表决；恢复前每一场联席会议都列一份过问；停滞后又满两期仍未恢复的，按规定转为终止议题。',
        u.name, u.code, coalesce(par.name, '—'), coalesce((select name from app_user where id = u.owner_id), '—')),
      coalesce(u.owner_id, par.owner_id), council_subjects_for(p_unit));
    update motion set mtype = 'inquiry', threshold = 'majority', ballot = 'open' where id = v_id and mtype = 'main';
  elsif p_status = 'terminate' then
    perform motion_auto('project_end', p_unit, null, 'unit', format('终止研究单元「%s」', u.name),
      format(E'研究单元「%s」（%s）停滞后又满两期仍未恢复「有推进」（双周表、Aldine 提交、专题会讨论三项），按规定应予终止。\n所挂课题：%s\n负责人：%s\n\n表决通过、否决期满后，研究单元停用；成员可以加入其他研究单元，或重新申请。表决前恢复的，这一议题自动撤下。',
        u.name, u.code, coalesce(par.name, '—'), coalesce((select name from app_user where id = u.owner_id), '—')),
      coalesce(u.owner_id, par.owner_id), council_subjects_for(p_unit), 'stall');
  end if;
end $$;
revoke execute on function stall_motions(uuid, text) from public;

-- 缺交通报：新口径的期没登双周表，这一期就不算有推进，这一期结束即转为停滞（不再写「下个登记日仍未登记的……」）
do $$
declare d text := pg_get_functiondef('public.council_register_miss()'::regprocedure); x text;
begin
  x := replace(d, E'case when not u.no_report then null\n',
    E'case when not u.no_report then null\n           when u.r >= progress_dual_from() and coalesce((c_param(''stall_periods'', ''1'') #>> ''{}'')::int, 1) <= 1 then format(''%s 起转为停滞并列入过问'', to_char(u.r + 14, ''MM-DD''))\n');
  if x = d then raise exception '缺交通报没有改上'; end if;
  execute x;
end $$;

-- ---------- 研究单元任务：本期有推进 ----------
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
    ('progress', '本期有推进',
       case when u.per >= progress_dual_from() then unit_period_ok(u.id, u.per) else unit_progress(u.id, u.per) end, false, u.per + 13,
       case when u.per >= progress_dual_from() then 0::numeric else coin_rule_amt('snapshot', 10) end,
       case when u.per >= progress_dual_from() then '#/unit/' || u.id || '/biweekly' else '#/iterate/submit' end, 3),
    ('ontime', '按期投稿', unit_ontime_sub(u.id) is not null,
       u.target_due is not null and u.target_due < app_today() and unit_ontime_sub(u.id) is null,
       u.target_due, coin_rule_amt('unit_ontime', 30), '#/unit/' || u.id || '/outcome', 4),
    ('stall', '停滞提醒', unit_stall(u.id) = 'active', unit_stall(u.id) <> 'active', null::date, 0::numeric, '#/unit/' || u.id || '/biweekly', 5)
  ) x(code, label, done, missed, due, coins, link, sort)
  where x.code <> 'ontime' or u.target_due is not null;
grant select on api.unit_task to app_api;

create or replace view todo_src_u_unit_task as
with u as (
  select p.id, p.name, p.owner_id, p.aldine_project_id, p.target_venue, p.target_due, token_period(app_today()) as per, coalesce(p.checked_at, p.created_at) as since
  from project p join app_user au on au.id = p.owner_id and au.active
  where p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') = 'active'
)
select u.owner_id as user_id, 'unit_task_aldine'::text as kind, 'unit'::text as obj_kind, u.id as obj_id,
       format('研究单元「%s」绑定 Aldine 项目：%s', u.name,
         case when u.per >= progress_dual_from() then '没绑定的，本期无法算有推进' else '阶段稿、录用稿从这个项目交' end) as title, '#/unit/' || u.id as link, u.since, null::date as due
from u where u.aldine_project_id is null
union all
select u.owner_id, 'unit_task_target', 'unit', u.id,
       format('研究单元「%s」设定投稿目标：目标会议和投稿截止日', u.name), '#/unit/' || u.id, u.since, null::date
from u where u.target_venue is null or u.target_due is null
union all
select u.owner_id, 'unit_task_progress', 'unit', u.id,
       case when u.per >= progress_dual_from() then
         format('研究单元「%s」本期还没有推进：还差%s', u.name,
           array_to_string(array_remove(array[case when not x.biweekly then '双周表' end, case when x.commits = 0 then 'Aldine 提交' end,
                                             case when x.seminars > 0 and not x.discussed then '专题会讨论' end], null), '、'))
       else format('研究单元「%s」本期还没有推进：交本期阶段稿', u.name) end,
       case when u.per >= progress_dual_from() then '#/unit/' || u.id || '/biweekly' else '#/iterate/submit' end,
       u.per::timestamp at time zone 'Asia/Shanghai', u.per + 13
from u cross join lateral unit_period_parts(u.id, u.per) x
where case when u.per >= progress_dual_from() then not x.ok else not unit_progress(u.id, u.per) end
union all
select u.owner_id, 'unit_task_ontime', 'unit', u.id,
       format('研究单元「%s」按期投稿：%s，%s 前登记投稿', u.name, u.target_venue, to_char(u.target_due, 'YYYY-MM-DD')), '#/unit/' || u.id || '/outcome', u.since, u.target_due
from u where u.target_venue is not null and u.target_due is not null and u.target_due >= app_today() and unit_ontime_sub(u.id) is null;

-- ---------- 首页研究单元卡片：本期三项 ----------
-- 本人所在研究单元：本期双周表、Aldine 提交几次和提交人、专题会讨论（本期有没有研讨会）、算不算有推进、上一期算不算、停滞、
-- 本期不满足即停滞、对不上人的署名（最近四周）
create or replace view api.unit_progress as
  with u as (
    select p.id, p.aldine_project_id, token_period(app_today()) as per from project p
    where app_uid() is not null and p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') = 'active'
      and (p.owner_id = app_uid() or app_role() = 'director'
           or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null))
  )
  select u.id as project_id, u.per as period_start, progress_dual_from() as dual_from, c.dual, u.aldine_project_id is not null as bound,
         c.biweekly, c.commits, c.authors, c.seminars, c.discussed, c.ok,
         unit_period_ok(u.id, u.per - 14) as prev_ok, unit_stall(u.id) as stall, unit_stall_risk(u.id) as at_risk,
         (select coalesce(array_agg(distinct btrim(s.author)), '{}') from aldine_commit_seen s
           where s.unit_id = u.id and s.user_id is null and s.committed_at >= now() - interval '28 days'
             and nullif(btrim(s.author), '') is not null and btrim(s.author) not in ('Assistant', 'Claude')) as unclaimed
  from u cross join lateral unit_period_parts(u.id, u.per) c;
grant select on api.unit_progress to app_api;

-- 双周表预填：上一期起到现在的提交（新到旧，至多 100 条）、最近一次读到的记忆文件
create or replace view api.unit_aldine_prefill as
  select p.id as project_id, token_period(app_today()) - 14 as since,
         (select coalesce(jsonb_agg(jsonb_build_object('hash', left(s.hash, 7), 'at', s.committed_at, 'author', coalesce(u.name, s.author), 'message', s.message) order by s.committed_at desc), '[]')
            from (select * from aldine_commit_seen s where s.unit_id = p.id
                    and s.committed_at >= ((token_period(app_today()) - 14)::timestamp at time zone 'Asia/Shanghai')
                  order by s.committed_at desc limit 100) s left join app_user u on u.id = s.user_id) as commits,
         (select coalesce(jsonb_agg(jsonb_build_object('file', m.file, 'body', m.body, 'read_at', m.read_at) order by m.file), '[]')
            from aldine_memory m where m.unit_id = p.id and m.aldine = p.aldine_project_id) as memory
  from project p
  where app_uid() is not null and p.layer = 'paper' and p.active and p.aldine_project_id is not null
    and (p.owner_id = app_uid() or app_role() = 'director' or is_on_project(p.id));
grant select on api.unit_aldine_prefill to app_api;

-- ---------- 每天读 Aldine：提交说明和记忆文件 ----------
-- p_commits：[{hash, message}]（与 aldine_watch_save 同一批）；p_memory：[{file, body}]，读不到时传 null（不动），读到了但没有的文件删掉
create or replace function aldine_watch_extra(p_unit uuid, p_aldine text, p_commits jsonb, p_memory jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare c jsonb; n int := 0; k int; m int := 0; keep text[] := '{}'; f text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if not exists (select 1 from project where id = p_unit and aldine_project_id = p_aldine) then return jsonb_build_object('skipped', true); end if;
  for c in select * from jsonb_array_elements(case when jsonb_typeof(p_commits) = 'array' then p_commits else '[]'::jsonb end) loop
    if nullif(btrim(coalesce(c ->> 'message', '')), '') is null then continue; end if;
    update aldine_commit_seen set message = left(btrim(c ->> 'message'), 300) where unit_id = p_unit and hash = c ->> 'hash' and message is null;
    get diagnostics k = row_count; n := n + k;
  end loop;
  if jsonb_typeof(p_memory) = 'array' then
    for c in select * from jsonb_array_elements(p_memory) loop
      f := c ->> 'file';
      if f not in ('TASKS.md', 'FINDINGS.md', 'RESULTS.md', 'DECISIONS.md') or nullif(btrim(coalesce(c ->> 'body', '')), '') is null then continue; end if;
      keep := keep || f;
      insert into aldine_memory (unit_id, aldine, file, body, read_at) values (p_unit, p_aldine, f, left(c ->> 'body', 20000), now())
      on conflict (unit_id, file) do update set aldine = excluded.aldine, body = excluded.body, read_at = excluded.read_at;
      m := m + 1;
    end loop;
    delete from aldine_memory where unit_id = p_unit and not (file = any(keep));
  end if;
  return jsonb_build_object('messages', n, 'memory', m);
end $$;
revoke execute on function aldine_watch_extra(uuid, text, jsonb, jsonb) from public;
grant execute on function aldine_watch_extra(uuid, text, jsonb, jsonb) to app_api;

-- ---------- 日常 01：有对得上人的 Aldine 提交的那天自动记已登记 ----------
create or replace function daily_from_aldine(p_user uuid, p_unit uuid, p_at timestamptz) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare d date := (p_at at time zone 'Asia/Shanghai')::date; k int;
begin
  if p_user is null or not d_param_bool('daily_aldine_on', true) then return false; end if;
  if d > app_today() or d < app_today() - 13 then return false; end if;
  if not exists (select 1 from project p where p.id = p_unit and p.layer = 'paper' and p.active and not p.proposed
                   and (p.owner_id = p_user or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = p_user and m.left_on is null))) then return false; end if;
  insert into daily_rev (user_id, day, project_id, note, via) values (p_user, d, p_unit, 'Aldine 上有提交，自动登记', 'aldine')
  on conflict (user_id, day) do nothing;
  get diagnostics k = row_count;
  return k > 0;
end $$;
revoke execute on function daily_from_aldine(uuid, uuid, timestamptz) from public;

create or replace function trg_commit_daily() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.user_id is not null and (tg_op = 'INSERT' or old.user_id is distinct from new.user_id) then
    perform daily_from_aldine(new.user_id, new.unit_id, new.committed_at);
  end if;
  return null;
end $$;
drop trigger if exists commit_daily on aldine_commit_seen;
create trigger commit_daily after insert or update of user_id on aldine_commit_seen for each row execute function trg_commit_daily();

-- 手动登记的记来源（已有的自动登记被手动改了也算本人登记）
do $$
declare d text := pg_get_functiondef('public.log_revision(uuid, uuid, text)'::regprocedure); x text;
begin
  x := replace(replace(d, 'insert into daily_rev (user_id, day, project_id, query_id, note) values (app_uid(), app_today(), p_project, p_query, nt)',
                          'insert into daily_rev (user_id, day, project_id, query_id, note, via) values (app_uid(), app_today(), p_project, p_query, nt, ''page'')'),
              'note = coalesce(excluded.note, daily_rev.note);', 'note = coalesce(excluded.note, daily_rev.note), via = ''page'';');
  if x = d then raise exception '日常登记没有改上'; end if;
  execute x;
end $$;

-- ---------- 对不上人的提交：认领署名 ----------
create or replace function claim_aldine_name(p_unit uuid, p_author text) returns int
language plpgsql security definer set search_path to 'public' as $$
declare a text := btrim(coalesce(p_author, '')); me uuid := app_uid(); pid uuid; n int;
begin
  if me is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not exists (select 1 from project p where p.id = p_unit and p.layer = 'paper'
                   and (p.owner_id = me or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = me and m.left_on is null))) then
    raise exception '只能认领本人所在研究单元的 Aldine 署名' using errcode = '42501'; end if;
  if a = '' or length(a) > 100 then raise exception '请选一个署名'; end if;
  if a in ('Assistant', 'Claude') then raise exception '智能体的署名不能认领'; end if;
  if not exists (select 1 from aldine_commit_seen s where s.unit_id = p_unit and s.user_id is null and lower(btrim(s.author)) = lower(a)) then
    raise exception '这个署名在本研究单元没有对不上人的提交'; end if;
  if exists (select 1 from person pe join app_user u on u.id = pe.user_id
             where pe.user_id <> me and (lower(a) = any(select lower(x) from unnest(coalesce(pe.aldine_names, '{}')) x))
               and (u.id = (select owner_id from project where id = p_unit) or exists (select 1 from project_member m where m.project_id = p_unit and m.user_id = u.id and m.left_on is null))) then
    raise exception '这个署名已由研究单元里的另一位成员认领，有误的请联系负责人'; end if;
  select id into pid from person where user_id = me limit 1;
  if pid is null then raise exception '本人还没有人员档案，请联系人事岗'; end if;
  update person set aldine_names = case when lower(a) = any(select lower(x) from unnest(aldine_names) x) then aldine_names else aldine_names || a end where id = pid;
  update aldine_commit_seen set user_id = me where unit_id = p_unit and user_id is null and lower(btrim(author)) = lower(a);
  get diagnostics n = row_count;
  return n;
end $$;
select expose('claim_aldine_name(uuid, text)');

create or replace view todo_src_u_aldine_claim as
  select x.user_id, 'aldine_claim'::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
         left(format('把你的 Aldine 署名对到正则：研究单元「%s」有提交对不上人（署名 %s）', p.name, array_to_string(n.names, '、')), 300) as title,
         '#/unit/' || p.id as link, n.since, null::date as due
  from project p
  join lateral (select array_agg(distinct btrim(s.author)) as names, min(s.committed_at) as since from aldine_commit_seen s
                where s.unit_id = p.id and s.user_id is null and s.committed_at >= now() - interval '28 days'
                  and nullif(btrim(s.author), '') is not null and btrim(s.author) not in ('Assistant', 'Claude')) n on n.names is not null
  join lateral (select p.owner_id as user_id union select m.user_id from project_member m where m.project_id = p.id and m.left_on is null and m.user_id is not null) x on x.user_id is not null
  join app_user au on au.id = x.user_id and au.active
  where p.layer = 'paper' and p.active and not p.proposed and p.aldine_project_id is not null;

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('aldine_claim', '研究单元', 'pri', '认领', 43, null)
on conflict (kind) do nothing;
update todo_kind set go = '去办' where kind = 'unit_task_progress';

select rebuild_my_todo();
