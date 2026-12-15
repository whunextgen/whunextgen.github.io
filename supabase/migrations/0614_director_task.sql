-- 0614 中心负责人布置的主线任务（培养路径第八、九条；中心负责人 2026-12-14 定）
--   一、毕业论文研究单元：研究单元（挂在课题下的 project）加一个标记「毕业论文」，每人至多一个（在办的，即申请中或进行中）。
--       本人稿件就是普通研究单元（12-08），不另设类型；状态照旧只有申请中、进行中、已结束；新单元照旧经联席会议成立。
--       负责人本人标记：已有的单元直接标记，新申请的提交后标记。负责人换人时标记随之取消；结束后重新开始、本人已另有一个的，不再带标记。
--   二、硕士的默认合作者（章程第二十九条：硕士负责的研究单元须有博士研究生或博士后）：硕士标记毕业论文研究单元时，
--       正则把所挂课题的负责人加进名单（已在名单的不再加）；课题负责人不是博士研究生或博士后的照样加，页面另行提示须有一位博士研究生或博士后加入。
--       重新提交申请（名单按申请表重排）后同样补上。
--   三、主线任务（director_task）：中心负责人布置，字段通用——布置人、对象（按 app_user.kind 筛）、标题、截止、完成条件（正则自动判定）、
--       名义币（读任务发币规则 coin_rule_amt）、逾期处理。每期一条，不设连续多期（11-24 规矩）。
--       一次性的：开关打开、截止之前，给对象中的每个在岗成员各下达一条；按期的：每期登记日给符合条件的研究单元负责人各下达一条，当天 24:00 截止。
--       完成条件由正则判定，完成时刻取证据本身的时间（标记时间、双周表提交时间），按期完成的发名义币；逾期的照旧可以做完，不再发币。
--       逾期处理为「与布置人面谈」：只是布置人跟进，不是处分——不计入考勤，不扣币，联席会议通报和停滞的规则（培养路径第二十二条）照旧。面谈预约在下一版（0615）。
--   首次使用：A「建立毕业论文研究单元」（对象为在岗的博士研究生、硕士研究生，截止为本周联席会议开始时，从会议排期读）；
--             B「本期双周表（毕业论文单元）」（12-21 登记日起每期一条）。
--   总开关 director_task_on 默认关：关着时不下达、不判定、不进任何人的待办，也不发任何消息。中心负责人审过通知稿后在「设置 › 规则参数」打开。
--   到期检查放在现有的 i_tick（每 30 分钟一轮）里，只扫在办的任务条目，不做全表扫描。
-- 指南：已同步（web/src/guide.tsx「主线任务」一条、研究单元基本项；docs/manual 的 member、unit-owner、director 三册）

-- ---------- 一、毕业论文研究单元 ----------
alter table project add column if not exists thesis boolean not null default false;
alter table project add column if not exists thesis_at timestamptz;
create unique index if not exists project_thesis_one on project (owner_id) where thesis and active and layer = 'paper';

-- 标记只跟着负责人本人：换负责人即取消；结束后重新开始时本人已另有一个的，不带标记
create or replace function trg_project_thesis() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not new.thesis then return new; end if;
  if new.layer <> 'paper' or new.owner_id is distinct from old.owner_id
     or (new.active and not old.active and exists (select 1 from project x where x.owner_id = new.owner_id and x.thesis and x.active and x.layer = 'paper' and x.id <> new.id)) then
    new.thesis := false; new.thesis_at := null;
  end if;
  return new;
end $$;
revoke execute on function trg_project_thesis() from public;
drop trigger if exists project_thesis on project;
create trigger project_thesis before update of owner_id, layer, active on project for each row execute function trg_project_thesis();

-- 硕士的毕业论文研究单元：把所挂课题的负责人加进名单（已在名单、本人即课题负责人的不加）。加不进的（不在岗等）不挡标记，页面照旧提示须有博士研究生或博士后
create or replace function thesis_add_senior(p_unit uuid) returns text language plpgsql security definer set search_path = public as $$
declare p project; par project; pid uuid;
begin
  select * into p from project where id = p_unit;
  if not found or not p.thesis or not p.active or p.layer <> 'paper' then return null; end if;
  if (select kind from app_user where id = p.owner_id) is distinct from 'master' then return null; end if;
  select * into par from project where id = p.parent_id;
  if par.owner_id is null or par.owner_id = p.owner_id then return null; end if;
  select id into pid from person where user_id = par.owner_id;
  if pid is null or exists (select 1 from project_member m where m.project_id = p.id and m.person_id = pid and m.left_on is null) then return null; end if;
  begin
    perform roster_add(p.id, pid, '硕士研究生的毕业论文研究单元，所挂课题负责人为默认合作者（章程第二十九条）');
  exception when others then return null;
  end;
  return (select name from app_user where id = par.owner_id);
end $$;
revoke execute on function thesis_add_senior(uuid) from public;

-- 重新提交申请时名单按申请表重排：提交完（事务结束前）再补上默认合作者
create or replace function trg_thesis_senior() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform thesis_add_senior(new.id);
  return null;
end $$;
revoke execute on function trg_thesis_senior() from public;
drop trigger if exists thesis_senior on project;
create constraint trigger thesis_senior after update of applied_at on project deferrable initially deferred
  for each row when (new.thesis) execute function trg_thesis_senior();

-- 名单里是否已有博士研究生或博士后（负责人为硕士时须有）
create or replace function thesis_need_senior(p_unit uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select o.kind = 'master' from project p join app_user o on o.id = p.owner_id where p.id = p_unit), false)
     and not exists (select 1 from project_member m join person pr on pr.id = m.person_id join app_user u on u.id = pr.user_id
                     where m.project_id = p_unit and m.left_on is null and u.kind in ('phd', 'postdoc'))
$$;

-- 负责人本人标记或取消。返回给页面的说明（加了谁、还缺什么）
create or replace function set_unit_thesis(p_unit uuid, p_on boolean) returns text language plpgsql security definer set search_path = public as $$
declare p project; other project; added text; msg text := '';
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' or p.parent_id is null then raise exception '研究单元不存在'; end if;
  if p.owner_id is distinct from app_uid() then raise exception '毕业论文研究单元由负责人本人标记' using errcode = '42501'; end if;
  if coalesce(p_on, true) then
    if not p.active then raise exception '研究单元已结束，不能标记为毕业论文研究单元'; end if;
    if not p.thesis then
      select * into other from project where owner_id = app_uid() and thesis and active and layer = 'paper' and id <> p.id;
      if found then raise exception '本人已将「%」标记为毕业论文研究单元，每人只标记一个；请先取消那一个的标记', other.name; end if;
      update project set thesis = true, thesis_at = app_now() where id = p.id;
    end if;
    added := thesis_add_senior(p.id);
    if added is not null then msg := format('已将所挂课题的负责人%s加入名单，作为默认合作者。', added); end if;
    if thesis_need_senior(p.id) then
      msg := msg || '按章程第二十九条，硕士研究生负责的研究单元，名单中须有一位博士研究生或博士后，请在「名单与招募」中加入。';
    end if;
    return coalesce(nullif(msg, ''), '已标记为本人的毕业论文研究单元。');
  end if;
  update project set thesis = false, thesis_at = null where id = p.id;
  return '已取消毕业论文研究单元的标记。';
end $$;
select expose('set_unit_thesis(uuid, boolean)');

-- 在办的毕业论文研究单元（申请中、进行中）；need_senior：负责人为硕士、名单里还没有博士研究生或博士后
create or replace view api.thesis_unit as
  select p.id, p.code, p.name, p.owner_id, o.name as owner_name, o.kind as owner_kind, p.parent_id, par.owner_id as topic_owner_id,
         p.unit_status, p.thesis_at, thesis_need_senior(p.id) as need_senior
  from project p join app_user o on o.id = p.owner_id left join project par on par.id = p.parent_id
  where p.layer = 'paper' and p.thesis and p.active and app_uid() is not null;
grant select on api.thesis_unit to app_api;

-- ---------- 二、主线任务 ----------
create table if not exists director_task (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  title text not null,
  detail text,
  assigner_id uuid references app_user(id),
  kinds text[] not null default '{}',
  cond text not null,
  starts_on date,
  due_at timestamptz,
  coin_code text,
  overdue text not null default 'meet' check (overdue in ('meet', 'none')),
  active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists audit on director_task;
create trigger audit after insert or update or delete on director_task for each row execute function trg_audit();

-- 每人每期一条。key：一次性的为成员，按期的为「研究单元:期」
create table if not exists director_task_item (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references director_task(id) on delete cascade,
  key text not null,
  user_id uuid not null references app_user(id),
  project_id uuid references project(id),
  period_start date,
  due_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'done', 'overdue', 'missed', 'cancelled')),
  issued_at timestamptz not null default now(),
  done_at timestamptz,
  overdue_at timestamptz,
  coins numeric,
  unique (task_id, key)
);
create index if not exists director_task_item_live on director_task_item (status) where status in ('open', 'overdue');
create index if not exists director_task_item_user on director_task_item (user_id);

-- 完成条件。cond 决定按次还是按期、怎么判定；返回完成的时刻（证据本身的时间），没做完为空
create or replace function dtask_recur(p_cond text) returns text language sql immutable as $$
  select case p_cond when 'thesis_unit' then 'once' when 'thesis_biweekly' then 'period' end
$$;
create or replace function dtask_cond_label(p_cond text) returns text language sql immutable as $$
  select case p_cond when 'thesis_unit' then '本人负责的一个申请中或进行中的研究单元标记为毕业论文研究单元'
                     when 'thesis_biweekly' then '毕业论文研究单元本期的双周表在登记日当天登记' end
$$;
create or replace function dtask_done_at(p_cond text, p_user uuid, p_project uuid, p_period date) returns timestamptz language sql stable security definer set search_path = public as $$
  select case p_cond
    when 'thesis_unit' then (select min(coalesce(p.thesis_at, p.created_at)) from project p where p.owner_id = p_user and p.layer = 'paper' and p.thesis and p.active)
    when 'thesis_biweekly' then (select min(r.submitted_at) from biweekly_report r where r.project_id = p_project and r.period_start = p_period)
  end
$$;
-- 这一条还成立吗：成员停用、按期的研究单元结束或取消了标记的，撤销（不算逾期）
create or replace function dtask_valid(p_cond text, p_user uuid, p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_user u where u.id = p_user and u.active)
     and (p_cond <> 'thesis_biweekly' or exists (select 1 from project p where p.id = p_project and p.thesis and p.active and p.owner_id = p_user))
$$;
revoke execute on function dtask_valid(text, uuid, uuid) from public;

-- 逾期以后还能做完的（一次性的）留在待办里；按期的（双周表不补登）逾期即为未完成
create or replace function dtask_keep_late(p_cond text) returns boolean language sql immutable as $$ select p_cond = 'thesis_unit' $$;

-- 下达、判定完成、到期。只扫在办的条目；总开关关着什么都不做
create or replace function director_task_tick() returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; k int; tk director_task; it record; cur date := token_period(app_today()); due timestamptz; done timestamptz; amt numeric;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if not d_param_bool('director_task_on', false) then return 0; end if;
  -- 一、下达
  for tk in select * from director_task where active and (starts_on is null or starts_on <= app_today()) loop
    if dtask_recur(tk.cond) = 'once' then
      if tk.due_at is not null and tk.due_at > app_now() then
        insert into director_task_item (task_id, key, user_id, due_at)
        select tk.id, u.id::text, u.id, tk.due_at from app_user u
        where u.active and u.kind = any(tk.kinds) and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active')
        on conflict (task_id, key) do nothing;
        get diagnostics k = row_count; n := n + k;
      end if;
    elsif dtask_recur(tk.cond) = 'period' and app_today() = cur then
      due := (cur + 1)::timestamp at time zone 'Asia/Shanghai';
      if app_now() < due then
        insert into director_task_item (task_id, key, user_id, project_id, period_start, due_at)
        select tk.id, p.id || ':' || cur, p.owner_id, p.id, cur, due from project p join app_user u on u.id = p.owner_id
        where p.layer = 'paper' and p.thesis and p.active and not p.proposed and biweekly_from(p.id) <= cur
          and u.active and u.kind = any(tk.kinds) and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active')
        on conflict (task_id, key) do nothing;
        get diagnostics k = row_count; n := n + k;
      end if;
    end if;
  end loop;
  -- 二、判定完成；不再成立的撤销；到期没做完的记逾期
  for it in select i.*, t.cond, t.coin_code, t.title from director_task_item i join director_task t on t.id = i.task_id where i.status in ('open', 'overdue') loop
    done := dtask_done_at(it.cond, it.user_id, it.project_id, it.period_start);
    if done is not null then
      amt := 0;
      if it.status = 'open' and done <= it.due_at and it.coin_code is not null then
        amt := coin_task_give(it.user_id, it.coin_code, 'dtask:' || it.id, coin_rule_amt(it.coin_code, 0), '主线任务：' || it.title);
      end if;
      update director_task_item set status = 'done', done_at = done, coins = amt where id = it.id;
      n := n + 1;
    elsif not dtask_valid(it.cond, it.user_id, it.project_id) then
      update director_task_item set status = 'cancelled' where id = it.id;
      n := n + 1;
    elsif it.status = 'open' and app_now() > it.due_at then
      update director_task_item set status = case when dtask_keep_late(it.cond) then 'overdue' else 'missed' end, overdue_at = app_now() where id = it.id;
      perform emit_event('director_task_item', it.id, 'overdue', 'open', case when dtask_keep_late(it.cond) then 'overdue' else 'missed' end,
        jsonb_build_object('task', it.task_id, 'user_id', it.user_id, 'due', it.due_at));
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function director_task_tick() from public;

-- 中心负责人布置或修改一项主线任务。完成条件只能从正则会判定的几种里选；对象按 app_user.kind（逗号分隔）
create or replace function director_task_save(p_id uuid, p_title text, p_detail text, p_kinds text, p_cond text, p_due text, p_starts date, p_coin text, p_overdue text, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare tt text := nullif(btrim(coalesce(p_title, '')), ''); ks text[]; d timestamptz; v_id uuid; old director_task;
begin
  perform need_role('director');
  if tt is null or length(tt) > 60 then raise exception '请填写任务标题（不超过 60 个字）'; end if;
  if length(coalesce(p_detail, '')) > 2000 then raise exception '说明不超过 2000 个字'; end if;
  ks := array(select distinct btrim(x) from unnest(string_to_array(coalesce(p_kinds, ''), ',')) x where btrim(x) <> '');
  if cardinality(ks) = 0 then raise exception '请选择对象'; end if;
  if exists (select 1 from unnest(ks) x where x not in ('phd', 'master', 'postdoc', 'ra', 'ri', 'teacher')) then raise exception '对象只能是博士研究生、硕士研究生、博士后、RA、RI、教师'; end if;
  if dtask_recur(p_cond) is null then raise exception '完成条件须从正则能判定的几种里选'; end if;
  begin d := nullif(btrim(coalesce(p_due, '')), '')::timestamptz; exception when others then raise exception '截止时间格式有误'; end;
  if dtask_recur(p_cond) = 'once' and d is null then raise exception '一次性的任务须填截止时间'; end if;
  if dtask_recur(p_cond) = 'period' then d := null; end if;
  if coalesce(p_overdue, 'meet') not in ('meet', 'none') then raise exception '逾期处理只能是与布置人面谈或不处理'; end if;
  if p_coin is not null and p_coin <> '' and not exists (select 1 from coin_task_rule where code = p_coin) then raise exception '任务发币规则里没有「%」', p_coin; end if;
  if p_id is null then
    insert into director_task (title, detail, assigner_id, kinds, cond, starts_on, due_at, coin_code, overdue, active)
    values (tt, nullif(btrim(coalesce(p_detail, '')), ''), app_uid(), ks, p_cond, p_starts, d, nullif(p_coin, ''), coalesce(p_overdue, 'meet'), coalesce(p_active, false)) returning id into v_id;
  else
    select * into old from director_task where id = p_id for update;
    if not found then raise exception '主线任务不存在'; end if;
    if old.cond <> p_cond and exists (select 1 from director_task_item where task_id = p_id) then raise exception '已下达的任务不能改完成条件，请另布置一项'; end if;
    update director_task set title = tt, detail = nullif(btrim(coalesce(p_detail, '')), ''), kinds = ks, cond = p_cond, starts_on = p_starts, due_at = d,
      coin_code = nullif(p_coin, ''), overdue = coalesce(p_overdue, 'meet'), active = coalesce(p_active, false), updated_at = now() where id = p_id;
    -- 一次性任务改了截止：还在办、尚未逾期的条目随之改
    if d is not null then update director_task_item set due_at = d where task_id = p_id and status = 'open'; end if;
    v_id := p_id;
  end if;
  return v_id;
end $$;
select expose('director_task_save(uuid, text, text, text, text, text, date, text, text, boolean)');

-- 页面：任务人人看得到；条目中心负责人看全部，其他人只看本人的。done_at 为空时现算（证据在而 30 分钟一轮的检查还没到）
create or replace view api.director_task as
  select t.id, t.code, t.title, t.detail, t.assigner_id, a.name as assigner_name, t.kinds, t.cond, dtask_recur(t.cond) as recur, dtask_cond_label(t.cond) as cond_label,
         t.starts_on, t.due_at, t.coin_code, coin_rule_amt(t.coin_code, 0) as coins, t.overdue, t.active, d_param_bool('director_task_on', false) as switch_on,
         (select count(*)::int from director_task_item i where i.task_id = t.id) as n_items,
         (select count(*)::int from director_task_item i where i.task_id = t.id and i.status = 'done') as n_done,
         (select count(*)::int from director_task_item i where i.task_id = t.id and i.status in ('overdue', 'missed')) as n_late
  from director_task t left join app_user a on a.id = t.assigner_id
  where app_uid() is not null and (t.active or app_role() = 'director');
create or replace view api.director_task_item as
  select i.id, i.task_id, t.title, t.cond, i.user_id, u.name as user_name, u.kind as user_kind, i.project_id, p.name as project_name, i.period_start, i.due_at,
         case when i.status in ('open', 'overdue') and dtask_done_at(t.cond, i.user_id, i.project_id, i.period_start) is not null then 'done' else i.status end as status,
         coalesce(i.done_at, case when i.status in ('open', 'overdue') then dtask_done_at(t.cond, i.user_id, i.project_id, i.period_start) end) as done_at,
         i.overdue_at, i.coins, i.issued_at
  from director_task_item i join director_task t on t.id = i.task_id join app_user u on u.id = i.user_id left join project p on p.id = i.project_id
  where app_uid() is not null and (i.user_id = app_uid() or app_role() = 'director');
grant select on api.director_task, api.director_task_item to app_api;

-- 待办：在办、证据还没有的；逾期仍可做完的写明已逾期
create or replace view todo_src_w_dtask as
  select i.user_id, case when i.status = 'overdue' then 'w_dtask_late' else 'w_dtask' end as kind, 'director_task_item'::text as obj_kind, i.id as obj_id,
         case when i.status = 'overdue' then format('主线任务已逾期：%s（%s 截止）', t.title, to_char(i.due_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))
              else format('主线任务：%s（%s 截止）', t.title, to_char(i.due_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')) end as title,
         case when t.cond = 'thesis_biweekly' and i.project_id is not null then '#/unit/' || i.project_id || '/biweekly' else '#/tasks/main' end as link,
         i.issued_at as since, (i.due_at at time zone 'Asia/Shanghai')::date as due
  from director_task_item i join director_task t on t.id = i.task_id join app_user u on u.id = i.user_id and u.active
  where i.status in ('open', 'overdue') and dtask_done_at(t.cond, i.user_id, i.project_id, i.period_start) is null;
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('w_dtask', '主线任务', 'pri', '办理', 11, '中心负责人布置的主线任务 {n} 项'),
  ('w_dtask_late', '主线任务逾期', 'bad', '办理', 12, '已逾期的主线任务 {n} 项')
on conflict (kind) do nothing;
select rebuild_my_todo();

-- ---------- 三、参数、发币规则、首次使用的两项任务 ----------
insert into path_param (key, value) values ('director_task_on', 'false') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('director_task_on', '任务', '主线任务下达（总开关）', 'bool', null, null, false, 'false',
   '打开后，中心负责人布置的主线任务按对象下达，进各人待办，正则按完成条件自动判定、按期完成的发名义币；关着时不下达、不判定', 30)
on conflict (key) do nothing;
-- 名义币：按期完成「建立毕业论文研究单元」20，与按期完成指派议题（issue_ontime）相同；按期的双周表任务另不计币，登记双周表本身已按「双周表登记」计
insert into coin_task_rule (code, label, amount, quarter_cap, sort) values
  ('dtask_thesis_unit', '主线任务：按期建立毕业论文研究单元', 20, null, 40),
  ('dtask_thesis_biweekly', '主线任务：毕业论文研究单元按期登记双周表（登记本身另按「双周表登记」计）', 0, null, 41)
on conflict (code) do nothing;

insert into director_task (code, title, detail, assigner_id, kinds, cond, starts_on, due_at, coin_code, overdue, active)
select 'thesis_unit', '建立毕业论文研究单元',
       '依据培养路径第八、九条：毕业要求对应主线，本人的主线稿件挂在一个课题之下，由该课题的负责人指导，每两周一次快照。请将本人负责的一个研究单元标记为毕业论文研究单元；还没有的，在研究目录「研究单元申请」一栏申请后标记。硕士研究生标记后，所挂课题的负责人自动加入名单，作为默认合作者。',
       (select id from app_user where role = 'director' and active order by created_at limit 1), '{phd,master}'::text[], 'thesis_unit', null,
       coalesce((select s.starts_at from meeting_session s where s.kind = 'council' and s.status <> 'cancelled' and s.starts_at is not null
                   and s.held_on between date '2026-12-14' and date '2026-12-20' order by s.starts_at limit 1),
                timestamptz '2026-12-17 15:00+08'),
       'dtask_thesis_unit', 'meet', true
union all
select 'thesis_biweekly', '本期双周表（毕业论文单元）',
       '每期登记日，毕业论文研究单元的负责人登记本期双周表，当天 24:00 截止，不补登。每期一条，各期分别计。',
       (select id from app_user where role = 'director' and active order by created_at limit 1), '{phd,master}'::text[], 'thesis_biweekly', date '2026-12-21', null,
       'dtask_thesis_biweekly', 'meet', true
on conflict (code) do nothing;

-- ---------- 四、到期检查放进现有的 i_tick（每 30 分钟一轮），在原有内容之后 ----------
create or replace function i_tick() returns integer language plpgsql security definer set search_path = public as $$
declare n int := 0; t record; d int := i_param_num('task_due_remind_days', 2)::int; da int := i_param_num('assess_task_remind_days', 3)::int;
  dg int := i_param_num('grant_expiry_notice_days', 7)::int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 任务：到期前提醒办理人，逾期提醒指派人（人事事项随人事流程提醒，不在这里）
  for t in select * from task x where x.status in ('open', 'returned', 'unclaimed') and x.assignee is not null and x.due_date is not null
             and x.due_date <= app_today() + d and not exists (select 1 from hr_work_item w where w.task_id = x.id) loop
    if t.due_date >= app_today() then
      if i_once('task_due:' || t.id || ':' || t.due_date) then
        perform emit_event('task', t.id, 'due_soon', t.status, t.status, jsonb_build_object('due', t.due_date, 'assignee', t.assignee)); n := n + 1;
      end if;
    elsif i_once('task_overdue:' || t.id || ':' || t.due_date) then
      perform emit_event('task', t.id, 'overdue', t.status, t.status, jsonb_build_object('due', t.due_date, 'assignee', t.assignee, 'by', t.created_by)); n := n + 1;
    end if;
  end loop;
  -- RA 考核小任务：到期前提醒本人，过期还没认定的提醒考核人
  for t in select * from assessment a where a.kind = 'ra' and a.status = 'examining' and a.task_due is not null and a.task_due <= app_today() + da loop
    if t.task_due >= app_today() then
      if i_once('assess_due:' || t.id || ':' || t.task_due) then
        perform emit_event('assessment', t.id, 'task_due_soon', t.status, t.status, jsonb_build_object('due', t.task_due)); n := n + 1;
      end if;
    elsif i_once('assess_overdue:' || t.id || ':' || t.task_due) then
      perform emit_event('assessment', t.id, 'task_overdue', t.status, t.status, jsonb_build_object('due', t.task_due)); n := n + 1;
    end if;
  end loop;
  -- 岗位授权：到期前提醒，到期记事件
  for t in select * from rbac_grant g where g.revoked_at is null and g.to_date is not null and g.to_date <= app_today() + dg loop
    if t.to_date >= app_today() then
      if i_once('grant_soon:' || t.id || ':' || t.to_date) then
        perform emit_event('rbac_grant', t.id, 'expiring', 'active', 'active', jsonb_build_object('to_date', t.to_date, 'user_id', t.user_id)); n := n + 1;
      end if;
    elsif i_once('grant_expired:' || t.id || ':' || t.to_date) then
      perform emit_event('rbac_grant', t.id, 'expired', 'active', 'expired', jsonb_build_object('to_date', t.to_date, 'user_id', t.user_id)); n := n + 1;
    end if;
  end loop;
  -- 主线任务（0614）：下达、判定完成、到期
  n := n + director_task_tick();
  return n;
end $$;
