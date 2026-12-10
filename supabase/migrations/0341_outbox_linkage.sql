-- 通知队列补全（计划 1-6，主线 g）
-- 一、每条消息挂业务对象 obj_kind / obj_id：显式写的照用；没写的按当前事件对象（0340 分发时记下的 fp.obj_*）、
--     卡片上的动作（act.unit）、站内链接（#/unit/…、#/topic/…、#/tasks/…、#/card/…、#/research/apply/…）补上
-- 二、发送失败按退避重试（1、2、4、8 分钟……），次数和间隔是参数；最终失败的定时提醒告警到协助群（群本身发不出时私信中心负责人）
-- 三、每日卡片单走一条道（lane = daily），不和其他通知挤每轮 20 条
-- 四、失败的可以重发：群通知记录页、设置页飞书通知里的「重发」
-- 五、防重：notice_dup 不再只比文字——有当前对象时比同一对象；没有时由入队触发器比文字、链接、动作和对象，四样都同才算重复
--     各定时提醒的已发表记下 outbox_id，消息最终没发出去就撤掉已发记录，下一轮再提醒（只算送达）

alter table feishu_outbox add column if not exists obj_kind text;
alter table feishu_outbox add column if not exists obj_id uuid;
alter table feishu_outbox add column if not exists lane text not null default 'normal';
alter table feishu_outbox add column if not exists next_at timestamptz;
alter table feishu_outbox add column if not exists requeued_at timestamptz;
alter table feishu_outbox add column if not exists alerted_at timestamptz;
alter table feishu_outbox add column if not exists closed_at timestamptz;
create index if not exists feishu_outbox_obj on feishu_outbox (obj_kind, obj_id) where obj_id is not null;
create index if not exists feishu_outbox_lane on feishu_outbox (lane, id) where status = 'queued';

insert into path_param (key, value) values
  ('outbox_max_attempts', '5'), ('outbox_backoff_min', '1'), ('outbox_expire_hours', '24'),
  ('outbox_alert_to', '"assist"'), ('outbox_alert_gap_min', '30'), ('outbox_dedupe_min', '10'),
  ('daily_card_resend_max', '2')
on conflict (key) do nothing;

create or replace function pp_int(p_key text, p_default int) returns int language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::int from path_param where key = p_key), p_default)
$$;
create or replace function pp_text(p_key text, p_default text) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value #>> '{}' from path_param where key = p_key), p_default)
$$;

-- 站内链接认出业务对象
create or replace function outbox_obj_of_url(p_url text) returns table(obj_kind text, obj_id uuid)
language sql stable security definer set search_path = public as $$
  with m as (select regexp_match(coalesce(p_url, ''), '^#/(unit|topic|tasks|card|research/apply|project|person|expense|requests)/([0-9a-f-]{36})') x)
  select case m.x[1] when 'unit' then 'unit' when 'research/apply' then 'unit' when 'topic' then 'topic' when 'tasks' then 'task'
                     when 'card' then 'fund_card' when 'person' then 'person' when 'expense' then 'expense' when 'requests' then 'expense'
                     when 'project' then (select case when p.layer = 'paper' then 'unit' else 'topic' end from project p where p.id = m.x[2]::uuid) end,
         m.x[2]::uuid
  from m where m.x is not null
$$;

-- 让调用方在发通知前指明对象（同一事务内有效，发完用 notice_obj(null, null) 复原）
create or replace function notice_obj(p_kind text, p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('fp.obj_kind', coalesce(p_kind, ''), true);
  perform set_config('fp.obj_id', coalesce(p_id::text, ''), true);
end $$;

-- 带对象的个人通知（新代码用这个；旧的 notify_* 照用，对象由触发器补）
create or replace function notify_obj(p_user uuid, p_text text, p_kind text, p_id uuid, p_url text default null, p_btn text default null) returns void
language plpgsql security definer set search_path = public as $$
declare ok text := current_setting('fp.obj_kind', true); oi text := current_setting('fp.obj_id', true);
begin
  perform notice_obj(p_kind, p_id);
  if app_uid() is null then perform notify_sys_link(p_user, p_text, p_url, p_btn);
  else perform notify_user_link(p_user, p_text, p_url, p_btn); end if;
  perform set_config('fp.obj_kind', coalesce(ok, ''), true);
  perform set_config('fp.obj_id', coalesce(oi, ''), true);
end $$;
revoke all on function notify_obj(uuid, text, text, uuid, text, text), notice_obj(text, uuid) from public;

-- 同一人 N 分钟内同样的话：有当前对象时只和同一对象的比；没有对象的留给入队触发器按文字、链接、动作一起比
create or replace function notice_dup(p_user uuid, p_text text) returns boolean language sql stable security definer set search_path = public as $$
  select nullif(current_setting('fp.obj_id', true), '') is not null and exists (
    select 1 from feishu_outbox where user_id = p_user and payload->>'text' = p_text and status in ('queued', 'sending', 'sent')
      and created_at > now() - make_interval(mins => pp_int('outbox_dedupe_min', 10))
      and obj_kind = nullif(current_setting('fp.obj_kind', true), '')
      and obj_id = nullif(current_setting('fp.obj_id', true), '')::uuid)
$$;

create or replace function trg_outbox_before() returns trigger language plpgsql security definer set search_path = public as $$
declare k text; i uuid;
begin
  if new.obj_kind is null then
    k := nullif(coalesce(new.payload->>'obj_kind', current_setting('fp.obj_kind', true)), '');
    i := nullif(coalesce(new.payload->>'obj_id', current_setting('fp.obj_id', true)), '')::uuid;
    if k is null and new.payload->'act'->>'unit' ~ '^[0-9a-f-]{36}$' then k := 'unit'; i := (new.payload->'act'->>'unit')::uuid; end if;
    if k is null then select o.obj_kind, o.obj_id into k, i from outbox_obj_of_url(new.payload->>'url') o; end if;
    new.obj_kind := k; new.obj_id := i;
  end if;
  -- 文字通知（不是卡片、不是原地修改、不是合并类）：同一人、同样的文字、链接、动作和对象，N 分钟内已排队或已发出的不再入队
  if new.user_id is not null and not (new.payload ? 'card') and not (new.payload ? 'edit_of') and not (new.payload ? 'merge')
     and exists (select 1 from feishu_outbox o where o.user_id = new.user_id and o.status in ('queued', 'sending', 'sent')
                   and o.created_at > now() - make_interval(mins => pp_int('outbox_dedupe_min', 10))
                   and o.payload->>'text' = new.payload->>'text'
                   and o.payload->>'url' is not distinct from new.payload->>'url'
                   and o.payload->'act' is not distinct from new.payload->'act'
                   and o.obj_kind is not distinct from new.obj_kind and o.obj_id is not distinct from new.obj_id) then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists outbox_before on feishu_outbox;
create trigger outbox_before before insert on feishu_outbox for each row execute function trg_outbox_before();

-- ---------- 定时提醒的已发表：记下 outbox_id，最终没发出去就撤掉 ----------
alter table join_notice add column if not exists outbox_id bigint;
alter table term_notice add column if not exists outbox_id bigint;
alter table trial_notice add column if not exists outbox_id bigint;
alter table stall_notice add column if not exists outbox_id bigint;
alter table snapshot_pdf_remind add column if not exists outbox_id bigint;

-- 各 tick 先写已发表、紧接着发通知：已发表写入时记下这一行，同一事务里下一条入队的消息就是它的
create or replace function trg_dedupe_pending() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform set_config('fp.dedupe', jsonb_build_object('t', tg_table_name, 'k', to_jsonb(new) - 'outbox_id' - 'at' - 'sent_at')::text, true);
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['join_notice', 'term_notice', 'trial_notice', 'stall_notice', 'snapshot_pdf_remind'] loop
    execute format('drop trigger if exists dedupe_pending on %I', t);
    execute format('create trigger dedupe_pending after insert on %I for each row execute function trg_dedupe_pending()', t);
  end loop;
end $$;

create or replace function trg_outbox_after() returns trigger language plpgsql security definer set search_path = public as $$
declare d jsonb := nullif(current_setting('fp.dedupe', true), '')::jsonb;
begin
  if d is not null then
    perform set_config('fp.dedupe', '', true);
    execute format('update %I x set outbox_id = $1 where x.outbox_id is null and to_jsonb(x) @> $2', d->>'t') using new.id, d->'k';
  end if;
  return null;
end $$;
drop trigger if exists outbox_after on feishu_outbox;
create trigger outbox_after after insert on feishu_outbox for each row execute function trg_outbox_after();

-- 消息最终失败：撤掉已发记录（下一轮再提醒）；每日卡片当天最多重发 daily_card_resend_max 次
create or replace function trg_outbox_failed() returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from join_notice where outbox_id = new.id;
  delete from term_notice where outbox_id = new.id;
  delete from trial_notice where outbox_id = new.id;
  delete from stall_notice where outbox_id = new.id;
  delete from snapshot_pdf_remind where outbox_id = new.id;
  delete from assist_remind_sent where outbox_id = new.id;
  delete from council_vote_daily_sent where outbox_id = new.id;
  delete from daily_card_sent d where d.outbox_id = new.id and d.day = app_today()
    and (select count(*) from feishu_outbox o where o.user_id = d.user_id and o.lane = 'daily' and o.status = 'failed'
           and (o.created_at at time zone 'Asia/Shanghai')::date = app_today()) <= pp_int('daily_card_resend_max', 2);
  return null;
end $$;
drop trigger if exists outbox_failed on feishu_outbox;
create trigger outbox_failed after update of status on feishu_outbox for each row
  when (new.status = 'failed' and old.status is distinct from 'failed') execute function trg_outbox_failed();

-- ---------- 取件、回写：退避重试、分道 ----------
create or replace function outbox_take_lane(p_lane text, p_limit integer default 20) returns table(msg_id bigint, target_id text, body jsonb)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色无权执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set status = 'failed', last_error = coalesce(last_error || '；', '') || format('超过 %s 小时未发送，已作废', pp_int('outbox_expire_hours', 24))
  where status = 'queued' and coalesce(requeued_at, created_at) < now() - make_interval(hours => pp_int('outbox_expire_hours', 24));
  update feishu_outbox set status = 'queued', last_error = coalesce(last_error, '发送中断，已重新排队')
  where status = 'sending' and updated_at < now() - interval '30 minutes';
  update feishu_outbox o set target = coalesce(u.feishu_union_id, u.feishu_open_id)
  from app_user u
  where o.status = 'queued' and o.user_id = u.id and coalesce(u.feishu_union_id, u.feishu_open_id) is not null
    and o.target is distinct from coalesce(u.feishu_union_id, u.feishu_open_id)
    and o.target not in ('group', 'assist') and o.target !~ '^oc_';
  return query
    with t as (
      update feishu_outbox o set attempts = o.attempts + 1, status = 'sending', updated_at = now()
      where o.id in (select q.id from feishu_outbox q where q.status = 'queued' and q.lane = coalesce(p_lane, 'normal')
                       and (q.next_at is null or q.next_at <= now())
                     order by q.id limit greatest(1, least(coalesce(p_limit, 20), 50)) for update skip locked)
      returning o.id, o.target, o.payload)
    select * from t order by t.id;
end $$;

create or replace function outbox_take(p_limit integer default 20) returns table(msg_id bigint, target_id text, body jsonb)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色无权执行此操作' using errcode = '42501'; end if;
  return query select * from outbox_take_lane('normal', p_limit);
end $$;

create or replace function outbox_done(p_id bigint, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set
    status = case when p_ok then 'sent' when attempts >= pp_int('outbox_max_attempts', 5) then 'failed' else 'queued' end,
    sent_at = case when p_ok then now() end,
    next_at = case when p_ok then null else now() + make_interval(mins => pp_int('outbox_backoff_min', 1) * (2 ^ least(greatest(attempts - 1, 0), 10))::int) end,
    last_error = case when p_ok then left(p_error, 300) else left(coalesce(p_error, '发送失败'), 300) end,
    updated_at = now()
  where id = p_id and status in ('queued', 'sending');
end $$;

revoke all on function outbox_take_lane(text, integer), outbox_obj_of_url(text) from public;

-- ---------- 重发 ----------
create or replace function outbox_can_resend(o feishu_outbox) returns boolean language sql stable security definer set search_path = public as $$
  select o.status = 'failed' and app_uid() is not null and (
    app_role() = 'director' or has_perm('read.admin')
    or ((o.target in ('group', 'assist') or o.target ~ '^oc_') and promotion_can_notice(app_uid())))
$$;

create or replace function outbox_resend(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
declare o feishu_outbox;
begin
  select * into o from feishu_outbox where id = p_id for update;
  if not found then raise exception '没有这条消息'; end if;
  if o.status <> 'failed' then raise exception '这条消息不是发送失败的，不用重发'; end if;
  if not outbox_can_resend(o) then raise exception '只有中心负责人、群通知的审批人或能看通知记录的人可以重发' using errcode = '42501'; end if;
  update feishu_outbox set status = 'queued', attempts = 0, next_at = null, requeued_at = now(), alerted_at = null,
    last_error = '已重新排队（' || coalesce((select name from app_user where id = app_uid()), '') || '）', updated_at = now()
  where id = p_id;
  insert into audit_log (actor, action, entity, entity_id, detail)
  values (app_uid(), 'UPDATE', 'feishu_outbox', null, jsonb_build_object('id', p_id, 'op', 'resend', 'target', o.target, 'last_error', o.last_error));
end $$;
select expose('outbox_resend(bigint)');

-- ---------- 失败告警：定时任务调用；同一批失败只告一次，两次告警至少隔 outbox_alert_gap_min 分钟 ----------
create or replace function outbox_alert_tick() returns int language plpgsql security definer set search_path = public as $$
declare n int; lines text; to_ text := pp_text('outbox_alert_to', 'assist'); grp_bad boolean; d record;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if exists (select 1 from feishu_outbox where payload->>'kind_alert' = 'outbox' and created_at > now() - make_interval(mins => pp_int('outbox_alert_gap_min', 30))) then return 0; end if;
  select count(*), string_agg(format('#%s %s：%s', x.id, x.who, left(coalesce(x.last_error, ''), 60)), E'\n' order by x.id),
         bool_or(x.target in ('group', 'assist') or x.target ~ '^oc_')
    into n, lines, grp_bad
  from (select o.id, o.target, o.last_error,
               case when o.target = 'group' then '全员群' when o.target = 'assist' then '协助群' when o.target ~ '^oc_' then '群'
                    else coalesce((select name from app_user where id = o.user_id), '成员') end as who
        from feishu_outbox o where o.status = 'failed' and o.alerted_at is null and o.payload->>'kind_alert' is null
          and o.updated_at > now() - interval '2 days' order by o.id limit 20) x;
  if coalesce(n, 0) = 0 then return 0; end if;
  update feishu_outbox set alerted_at = now() where status = 'failed' and alerted_at is null and payload->>'kind_alert' is null and updated_at > now() - interval '2 days';
  insert into feishu_outbox (target, payload)
  values (to_, jsonb_build_object('text', format(E'飞书通知发送失败 %s 条（已重试仍未发出），请在群通知记录或设置页的飞书通知里查看原因并重发：\n%s', n, lines),
                                  'kind_alert', 'outbox', 'kind', 'remind', 'by', '正则', 'url', '#/tasks/notice', 'btn', '群通知记录'));
  -- 群消息本身发不出去时，协助群可能也收不到：私信中心负责人
  if grp_bad then
    for d in select id from app_user where active and role = 'director' loop
      perform notify_sys_link(d.id, format('飞书通知发送失败 %s 条，其中有群消息，请到群通知记录查看并重发', n), '#/tasks/notice', '查看');
    end loop;
  end if;
  return n;
end $$;
revoke all on function outbox_alert_tick() from public;

-- ---------- 每日卡片走自己的道 ----------
create or replace function daily_card_tick() returns int language plpgsql security definer set search_path = public as $$
declare u record; c jsonb; v_id bigint; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if (select value #>> '{}' from path_param where key = 'daily_card') is distinct from 'on' then return 0; end if;
  if (app_now() at time zone 'Asia/Shanghai')::time < time '09:00' then return 0; end if;
  for u in select a.id, coalesce(a.feishu_union_id, a.feishu_open_id) as oid from app_user a
           where a.active and coalesce(a.feishu_union_id, a.feishu_open_id) is not null
             and not exists (select 1 from daily_card_optout o where o.user_id = a.id)
             and not exists (select 1 from daily_card_sent d where d.user_id = a.id and d.day = app_today())
           order by a.id limit 200 loop
    c := daily_card_json(u.id, app_today());
    insert into feishu_outbox (target, payload, user_id, lane)
    values (u.oid, jsonb_build_object('text', daily_card_text(c), 'card', session_card_clean(c), 'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), u.id, 'daily')
    returning id into v_id;
    insert into daily_card_sent (user_id, day, outbox_id) values (u.id, app_today(), v_id)
      on conflict (user_id, day) do update set outbox_id = excluded.outbox_id;
    k := k + 1;
  end loop;
  return k;
end $$;

-- ---------- 查看：群通知记录、设置页飞书通知加「能否重发」和业务对象；设置页按时间倒序 ----------
create or replace view api.group_notice_log as
 SELECT o.id,
    o.target,
        CASE o.target
            WHEN 'group'::text THEN '中心全员群'::text
            WHEN 'assist'::text THEN '协助群'::text
            ELSE COALESCE(NULLIF(c.name, ''::text), o.target)
        END AS chat_name,
    COALESCE(NULLIF(o.payload #>> '{card,title}'::text[], ''::text), NULLIF("left"(split_part(btrim(COALESCE(o.payload ->> 'text'::text, ''::text)), '
'::text, 1), 40), ''::text), '（无标题）'::text) AS title,
    "left"(COALESCE(o.payload #>> '{card,body}'::text[], o.payload ->> 'text'::text, ''::text), 300) AS preview,
    COALESCE((o.payload ->> 'all'::text) = 'true'::text, false) AS at_all,
    o.created_at,
    o.sent_at,
    o.status,
    o.last_error,
    o.attempts,
    p.id IS NOT NULL AS manual,
    p.seq AS promotion_seq,
    COALESCE(p.direct, false) AS direct,
    u.name AS user_name,
    d.name AS decided_by_name,
    e.status AS edit_state,
    e.last_error AS edit_error,
    e.created_at AS edited_at,
    outbox_can_resend(o.*) AS can_resend,
    e.id AS edit_id,
    e.status = 'failed' AND outbox_can_resend(e.*) AS can_resend_edit
   FROM feishu_outbox o
     LEFT JOIN feishu_chat c ON c.id = o.target
     LEFT JOIN promotion p ON (p.published #>> '{feishu,outbox_id}'::text[]) = o.id::text
     LEFT JOIN app_user u ON u.id = p.user_id
     LEFT JOIN app_user d ON d.id = p.decided_by
     LEFT JOIN LATERAL ( SELECT x.*
           FROM feishu_outbox x
          WHERE x.payload ? 'edit_of'::text AND (x.payload ->> 'edit_of'::text) = o.id::text
          ORDER BY x.id DESC
         LIMIT 1) e ON true
  WHERE ((o.target = ANY (ARRAY['group'::text, 'assist'::text])) OR o.target ~ '^oc_'::text) AND NOT o.payload ? 'edit_of'::text AND promotion_can_notice(app_uid())
  ORDER BY o.id DESC;

create or replace view api.outbox as
 SELECT o.id,
    o.created_at,
    o.user_id,
    u.name AS user_name,
    o.payload ->> 'text'::text AS text,
        CASE
            WHEN o.status = 'queued'::text AND coalesce(o.requeued_at, o.created_at) < (now() - make_interval(hours => pp_int('outbox_expire_hours', 24))) THEN 'expired'::text
            ELSE o.status
        END AS status,
    o.attempts,
    o.last_error,
    o.sent_at,
    o.obj_kind,
    o.obj_id,
    o.lane,
    o.next_at,
    outbox_can_resend(o.*) AS can_resend
   FROM feishu_outbox o
     LEFT JOIN app_user u ON u.id = o.user_id
  WHERE has_perm('read.admin'::text) AND o.created_at > (now() - '30 days'::interval)
  ORDER BY o.id DESC;
