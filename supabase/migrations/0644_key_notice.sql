-- 0644 关键通知（中心负责人 2026-12-17 定，概念稿 zhengze-key-notice）
--   一、关键通知是一类新对象：标题、正文、发给谁（全中心在职成员，或指定的几个人）。由中心负责人发。
--       发出即定下收件人名单（key_notice_to），之后新来的人不补发；每人点「我已知晓」记一条 key_notice_ack。
--   二、飞书：重要通知一律早上 9 点（北京时间）发出。发的时候登记一条全员群消息（@所有人）和每人一条私信，next_at 都是下一个 9 点：
--       现在不到 9 点的是今天 9 点，否则明天 9 点。网页上也从这个时刻起弹出。
--       没知晓的，发出满 24 小时后的那个 9 点再私信一次，之后每天 9 点一次，直到点了「我已知晓」。
--       提醒挂在日任务里（cron_slot，北京时间 9 点那一轮），只在 9 点到 12 点之间发，误了就等第二天 9 点。
--   三、网页：本人有没知晓的关键通知，每页先弹出全文，只有「我已知晓」一个按钮，一次一条，先发的在前（api.my_key_notice）。
--   四、网页：每页顶部一条深色状态条，列本人所在研究单元的状态（api.my_unit_alert）：已停滞 / 今天是登记日没登双周表 / 本期还差几项。
--   五、研究单元停滞、恢复的私信（unit_pause_sync）：原来只发负责人，改为负责人和名单上的成员每人一条。
--   六、中心负责人看每条的「已知晓 x / y」和还没知晓的人（api.key_notice、api.key_notice_unacked）。
-- 迁移里不发通知、不写任何人；第一条由中心负责人在页面上发。

-- ---------- 表 ----------
create table if not exists key_notice (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(btrim(title)) between 1 and 60),
  body        text not null check (length(btrim(body)) between 1 and 4000),
  audience    text not null default 'all' check (audience in ('all', 'users')),   -- all：全中心在职成员；users：指定的人
  created_by  uuid references app_user(id),
  created_at  timestamptz not null default now(),
  publish_at  timestamptz not null                                              -- 飞书发出、网页弹出的时刻（北京时间 9 点）
);
select seal('key_notice');

-- 收件人：发出时定下；dms 是已私信的次数（含第一次），last_dm_at 是最近一次私信的发送时刻
create table if not exists key_notice_to (
  notice_id   uuid not null references key_notice(id) on delete cascade,
  user_id     uuid not null references app_user(id),
  dms         int not null default 0,
  last_dm_at  timestamptz,
  primary key (notice_id, user_id)
);
create index if not exists key_notice_to_user on key_notice_to (user_id);
select seal('key_notice_to');

create table if not exists key_notice_ack (
  notice_id   uuid not null references key_notice(id) on delete cascade,
  user_id     uuid not null references app_user(id),
  acked_at    timestamptz not null default now(),
  primary key (notice_id, user_id)
);
select seal('key_notice_ack');

drop trigger if exists audit on key_notice;
create trigger audit after insert or update or delete on key_notice for each row execute function trg_audit();
drop trigger if exists audit on key_notice_ack;
create trigger audit after insert or update or delete on key_notice_ack for each row execute function trg_audit();

-- 下一个北京时间 9 点：不到 9 点的是当天 9 点，否则第二天 9 点
create or replace function key_notice_slot(p_at timestamptz) returns timestamptz
language sql immutable as $$
  select (((p_at at time zone 'Asia/Shanghai')::date
           + case when (p_at at time zone 'Asia/Shanghai')::time < time '09:00' then 0 else 1 end) + time '09:00') at time zone 'Asia/Shanghai'
$$;

-- 飞书私信的收件身份
create or replace function key_notice_oid(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(feishu_union_id, feishu_open_id) from app_user where id = p_user and active
$$;

-- ---------- 发 ----------
-- p_users 为空：发给全中心在职成员（账号在用、人员档案在职）；否则只发给这几个人。p_by 是署名（如「联席会议」），空的写「正则」
create or replace function create_key_notice(p_title text, p_body text, p_users uuid[] default null, p_by text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_at timestamptz := key_notice_slot(app_now()); tt text := btrim(coalesce(p_title, '')); bb text := btrim(coalesce(p_body, ''));
  aud text := case when coalesce(cardinality(p_users), 0) = 0 then 'all' else 'users' end; r record; n int; oid text; at_txt text; ob bigint;
  who text := coalesce(nullif(btrim(coalesce(p_by, '')), ''), '正则');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if app_role() is distinct from 'director' then raise exception '关键通知由中心负责人发' using errcode = '42501'; end if;
  if tt = '' then raise exception '请写标题'; end if;
  if length(tt) > 60 then raise exception '标题不超过 60 字'; end if;
  if bb = '' then raise exception '请写正文'; end if;
  if length(bb) > 4000 then raise exception '正文不超过 4000 字'; end if;
  if aud = 'users' and exists (select 1 from unnest(p_users) x where not exists (select 1 from app_user u where u.id = x and u.active)) then
    raise exception '收件人里有账号不存在或已停用';
  end if;
  insert into key_notice (title, body, audience, created_by, publish_at) values (tt, bb, aud, app_uid(), v_at) returning id into v_id;
  if aud = 'all' then
    insert into key_notice_to (notice_id, user_id)
    select v_id, u.id from app_user u
    where u.active and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active');
  else
    insert into key_notice_to (notice_id, user_id) select distinct v_id, x from unnest(p_users) x;
  end if;
  get diagnostics n = row_count;
  if n = 0 then raise exception '没有收件人'; end if;
  at_txt := to_char(v_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI');
  -- 群里一条 @所有人（只发给全中心的才发群）
  if aud = 'all' then
    insert into feishu_outbox (target, lane, next_at, obj_kind, obj_id, payload)
    values ('group', 'normal', v_at, 'key_notice', v_id, jsonb_build_object(
      'text', format(E'【关键通知】%s\n%s\n\n打开正则看全文，点「我已知晓」。', tt, bb),
      'kind', 'post', 'by', who, 'all', true, 'btn', '前往正则', 'url', '#/', 'at', at_txt));
  end if;
  -- 每人一条私信
  for r in select t.user_id from key_notice_to t where t.notice_id = v_id loop
    oid := key_notice_oid(r.user_id);
    if oid is null then continue; end if;
    insert into feishu_outbox (target, user_id, lane, next_at, obj_kind, obj_id, payload)
    values (oid, r.user_id, 'normal', v_at, 'key_notice', v_id, jsonb_build_object(
      'text', format(E'【关键通知】%s\n%s\n\n打开正则看全文，点「我已知晓」。', tt, bb),
      'kind', 'post', 'by', who, 'btn', '前往正则', 'url', '#/', 'at', at_txt))
    returning id into ob;
    if ob is not null then update key_notice_to set dms = 1, last_dm_at = v_at where notice_id = v_id and user_id = r.user_id; end if;
  end loop;
  return v_id;
end $$;
select expose('create_key_notice(text, text, uuid[], text)');

-- ---------- 我已知晓 ----------
create or replace function ack_key_notice(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not exists (select 1 from key_notice_to t join key_notice n on n.id = t.notice_id
                 where t.notice_id = p_id and t.user_id = app_uid() and n.publish_at <= app_now()) then
    raise exception '没有发给你的这条关键通知';
  end if;
  insert into key_notice_ack (notice_id, user_id) values (p_id, app_uid()) on conflict do nothing;
end $$;
select expose('ack_key_notice(uuid)');

-- ---------- 提醒：每天北京时间 9 点那一轮 ----------
-- 发出满 24 小时（9 点发、第二天 9 点那一轮起）还没知晓的，每天私信一次；同一天不重复
create or replace function key_notice_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; k int := 0; slot timestamptz := (app_today() + time '09:00') at time zone 'Asia/Shanghai'; oid text; v bigint;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if (app_now() at time zone 'Asia/Shanghai')::time < time '09:00' or (app_now() at time zone 'Asia/Shanghai')::time >= time '12:00' then return 0; end if;
  for r in select t.notice_id, t.user_id, n.title from key_notice_to t join key_notice n on n.id = t.notice_id
           where n.publish_at <= app_now() - interval '23 hours'
             and not exists (select 1 from key_notice_ack a where a.notice_id = t.notice_id and a.user_id = t.user_id)
             and (t.last_dm_at is null or (t.last_dm_at at time zone 'Asia/Shanghai')::date < app_today())
           order by n.publish_at, t.user_id loop
    oid := key_notice_oid(r.user_id);
    if oid is null then continue; end if;
    insert into feishu_outbox (target, user_id, lane, next_at, obj_kind, obj_id, payload)
    values (oid, r.user_id, 'normal', slot, 'key_notice', r.notice_id, jsonb_build_object(
      'text', format('【关键通知】「%s」你还没点「我已知晓」。打开正则看全文，点了就不再提醒。', r.title),
      'kind', 'post', 'by', '正则', 'btn', '前往正则', 'url', '#/', 'at', to_char(slot at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')))
    returning id into v;
    if v is null then continue; end if;   -- 发件箱去重挡下的不算
    update key_notice_to set dms = dms + 1, last_dm_at = app_now() where notice_id = r.notice_id and user_id = r.user_id;
    k := k + 1;
  end loop;
  return k;
end $$;

insert into cron_slot (name, bj_hour) values ('key_notice_tick', 9) on conflict (name) do nothing;
create or replace function cron_sql_steps() returns text[] language sql immutable as $$
  select cron_hourly_sql() || array['event_queue_tick', 'group_digest_tick', 'unit_stall_tick', 'finance_tick', 'assist_tick', 'trial_tick', 'join_tick',
    'daily_card_tick', 'q_notice_tick', 'githubHealth', 'due_job_purge', 'key_notice_tick']
$$;

-- ---------- 视图：本人没知晓的 ----------
create or replace view api.my_key_notice as
select n.id, n.title, n.body, n.audience, n.publish_at, n.created_at,
       (select name from app_user where id = n.created_by) as created_by_name
from key_notice n join key_notice_to t on t.notice_id = n.id and t.user_id = app_uid()
where n.publish_at <= app_now()
  and not exists (select 1 from key_notice_ack a where a.notice_id = n.id and a.user_id = t.user_id)
order by n.publish_at, n.created_at;
grant select on api.my_key_notice to app_api;

-- ---------- 视图：中心负责人看已知晓几人、谁还没知晓 ----------
create or replace view api.key_notice as
select n.id, n.title, n.body, n.audience, n.created_at, n.publish_at,
       (select name from app_user where id = n.created_by) as created_by_name,
       n.publish_at <= app_now() as published,
       (select count(*) from key_notice_to t where t.notice_id = n.id)::int as total,
       (select count(*) from key_notice_ack a where a.notice_id = n.id)::int as acked
from key_notice n
where app_role() = 'director'
order by n.publish_at desc, n.created_at desc;
grant select on api.key_notice to app_api;

-- units：本人所在（负责或名单上）、进行中的研究单元，[{id, code, name, stalled}]
create or replace view api.key_notice_unacked as
select t.notice_id, t.user_id, u.name,
       (select rank_label(pr.rank) from person pr where pr.user_id = u.id order by (pr.status = 'active') desc limit 1) as rank_label,
       coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'stalled', exists (select 1 from unit_pause z where z.project_id = p.id)) order by p.code)
                 from project p where p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') <> 'ended'
                   and on_unit_roster(p.id, u.id)), '[]'::jsonb) as units,
       t.dms, t.last_dm_at
from key_notice_to t join app_user u on u.id = t.user_id
where app_role() = 'director'
  and not exists (select 1 from key_notice_ack a where a.notice_id = t.notice_id and a.user_id = t.user_id)
order by t.notice_id, t.dms desc, u.name;
grant select on api.key_notice_unacked to app_api;

-- ---------- 视图：本人研究单元的状态条 ----------
-- 每个本人负责或在名单上的进行中研究单元，至多一行：
--   stalled  unit_stall 不是 active
--   register 今天是登记日、本期双周表没登
--   missing  本期三项还没做齐（列出缺的几项、本期还剩几天）
-- 都没有的不出行。sort 越小越靠前。
create or replace function unit_alert_row(p_unit uuid)
returns table (kind text, title text, hint text, missing text[], days_left int, btn text, href text, sort int)
language plpgsql stable security definer set search_path = public as $$
declare p project; st text; today date := app_today(); cur date := token_period(app_today()); x record; miss text[] := '{}';
  reg boolean := register_window(app_today()); bw boolean; nxt date := token_period(app_today()) + 14;
begin
  select * into p from project where id = p_unit;
  if not found then return; end if;
  select * into x from unit_period_parts(p_unit, cur);
  bw := x.biweekly;
  if x.dual then
    if not x.biweekly then miss := miss || '双周表'::text; end if;
    if x.commits = 0 then miss := miss || 'Aldine 提交'::text; end if;
    if x.seminars > 0 and not x.discussed then miss := miss || '专题会讨论'::text; end if;
  elsif not x.ok then
    miss := array['双周表或 Aldine 提交'];
  end if;
  days_left := cur + 14 - today;
  href := '#/unit/' || p.id;
  st := unit_stall(p_unit);
  if st <> 'active' then
    kind := 'stalled'; sort := 0; btn := '去研究单元'; missing := miss;
    title := format('%s 已停滞：兑换、GPU、API 暂停', p.code);
    hint := case
      when reg and not bw then '今天是登记日：登双周表，并在本期做齐 Aldine 提交、专题会讨论即恢复'
      when not bw then format('%s 登记日登双周表，并在那一期做齐 Aldine 提交、专题会讨论即恢复', to_char(nxt, 'MM-DD'))
      when cardinality(miss) > 0 then format('本期还差%s，做齐即恢复', array_to_string(miss, '、'))
      else '本期三项做齐即恢复' end;
    if reg and not bw then href := href || '/biweekly'; end if;
    return next; return;
  end if;
  if reg and not bw then
    kind := 'register'; sort := 1; btn := '现在去登'; missing := miss; href := href || '/biweekly';
    title := format('今天是登记日，%s 双周表只今天能登', p.code);
    hint := '今天 24:00（北京时间）前不登，明天起停滞：兑换、GPU、API 暂停';
    return next; return;
  end if;
  if not x.ok and cardinality(miss) > 0 then
    kind := 'missing'; sort := 2; btn := '去研究单元'; missing := miss;
    title := format('%s 本期还差 %s 项 · 剩 %s 天', p.code, cardinality(miss), days_left);
    hint := format('还差：%s。本期结束三项不齐即停滞', array_to_string(miss, '、'));
    return next;
  end if;
end $$;

create or replace view api.my_unit_alert as
select p.id as project_id, p.code, p.name, a.kind, a.title, a.hint, a.missing, a.days_left, a.btn, a.href
from project p cross join lateral unit_alert_row(p.id) a
where app_uid() is not null and p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') <> 'ended'
  and (p.owner_id = app_uid() or exists (select 1 from project_member m left join person pr on pr.id = m.person_id
                                         where m.project_id = p.id and m.left_on is null and coalesce(m.user_id, pr.user_id) = app_uid()))
order by a.sort, p.code;
grant select on api.my_unit_alert to app_api;

-- ---------- 停滞、恢复的私信：负责人和名单上的成员每人一条（原来只发负责人） ----------
create or replace function unit_roster_users(p_project uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct x from (
    select owner_id as x from project where id = p_project
    union all
    select coalesce(m.user_id, pr.user_id) from project_member m left join person pr on pr.id = m.person_id
    where m.project_id = p_project and m.left_on is null) s
  where x is not null
$$;

create or replace function unit_pause_sync() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare r record; st text; was text; n int := 0; paused boolean; who uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 已结束、撤销的研究单元：key 和卡时由单元结束的流程收回，这里只清掉记录，不发消息
  delete from unit_pause u where not exists (select 1 from project p where p.id = u.project_id and p.layer = 'paper' and p.active and not p.proposed);
  for r in select id, name, owner_id from project where layer = 'paper' and active and not proposed loop
    st := unit_stall(r.id);
    select reason into was from unit_pause where project_id = r.id;
    if st <> 'active' then
      if was is not null then
        if was <> st then update unit_pause set reason = st where project_id = r.id; end if;
        continue;
      end if;
      insert into unit_pause (project_id, reason) values (r.id, st);
      paused := true;
    else
      if was is null then continue; end if;
      delete from unit_pause where project_id = r.id;
      paused := false;
    end if;
    -- API：有 key 的登记一张调额度单（已有未办的不重复登记，机器人读到的 api_quota 是实时值）；暂停对账的由 e_api_provision 跳过
    if exists (select 1 from secret where owner_kind = 'unit' and owner_id = r.id) then
      perform e_api_provision(r.id, case when paused then '研究单元停滞，暂停 API：key 上限压到 0.01' else '研究单元恢复有推进，key 上限改回累计额度' end);
    end if;
    -- 负责人和名单上的成员每人一条（0644）
    for who in select unit_roster_users(r.id) loop
      perform e_tell(who, case when paused
        then format('研究单元「%s」已停滞：GPU 卡时和 API 额度暂停使用（集群作业交不了，key 用不了），也不能再兑换；已换得的卡时和额度不扣。本期三项推进（双周表、Aldine 提交、专题会讨论）做齐即自动恢复。', r.name)
        else format('研究单元「%s」已恢复有推进：GPU 卡时和 API 额度恢复使用（集群一分钟内重新挂上 QOS，key 的上限由对账机器人改回），兑换也已恢复。', r.name) end,
        '#/unit/' || r.id);
    end loop;
    n := n + 1;
  end loop;
  return n;
end $$;
