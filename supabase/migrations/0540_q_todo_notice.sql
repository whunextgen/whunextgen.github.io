-- 联动修补第三轮 q 线（一）：待办与通知
--   一、经费卡的四类首页待办（超支、考核节点、执行预警、临近截止）上每日卡片：todo_kind.daily 补上写法。
--   二、离开人员名下还没指定接手人的交接事项：逐条进离开办理经办人的待办（经办人已停用的进人事岗），指定接手人后随之消失。
--   三、通知没送达回到发起人：
--       入队时记下发起人（payload.sender，系统自动发的不记）；最终发送失败的、收件人账号停用又没有接手人或没有飞书身份的，
--       记进 notice_return，进发起人的待办，可在「任务 · 群通知记录」顶上看到、重发（发送失败的）或点「知道了」。
--       群通知由组内宣传发出的，另回到申请人。
--   四、收件人没有飞书身份时，通知先留着（notice_undelivered），等对方有了飞书身份、或停用账号指定了消息接手人时补发；
--       定时提醒的防重记录随之留着，送达后才算提醒过；留满 notice_hold_days 天仍送不到的，放开防重记录，下一轮重新判断。
--   五、飞书报「编号属别的应用」（99992361）的成员：进本人待办，提示重新用飞书登录一次。
--   六、登记日次日的全员群汇总：「已转为停滞 / 应予终止」直接用 unit_stall（与 unit_stall_tick 同一判定），不另算连续期数。
-- 指南：已同步（群通知记录页的「我发出的没送达的通知」一节）

-- ---------- 一、经费卡待办上每日卡片 ----------
update todo_kind set daily = v.daily from (values
  ('card_over',     '经费卡超支 {n} 张'),
  ('card_node_due', '经费卡考核节点未达标 {n} 项'),
  ('card_node',     '经费卡考核节点预计不达标 {n} 项'),
  ('card_risk',     '经费卡执行预警 {n} 张'),
  ('card_cutoff',   '经费卡临近单据截止 {n} 张')
) v(kind, daily) where todo_kind.kind = v.kind and todo_kind.daily is null;

-- ---------- 二、离开人员名下待指定接手人的交接事项 ----------
create or replace view todo_src_q_handover as
  select coalesce(case when ow.active then ow.id end, pu.user_id) as user_id,
         'handover_assign'::text as kind, 'hr_handover'::text as obj_kind, h.id as obj_id,
         left(format('%s 已离开，「%s」待指定接手人', p.name, h.title), 200) as title,
         '#/hr/exit'::text as link, x.created_at as since, x.effective_on as due
  from hr_handover h
  join hr_exit x on x.id = h.exit_id and x.state <> 'cancelled'
  join person p on p.id = x.person_id
  left join app_user ow on ow.id = x.owner_id
  left join todo_perm_user pu on not coalesce(ow.active, false) and pu.perm = 'hr.manage'
  where not h.done and h.assignee_id is null
    and (p.status = 'left' or not exists (select 1 from app_user u where u.id = p.user_id and u.active))
    and coalesce(case when ow.active then ow.id end, pu.user_id) is not null;

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('handover_assign', '待指定接手人', 'warn', '指定', 120, '离开人员的交接事项待指定接手人 {n} 项')
on conflict (kind) do nothing;

-- ---------- 三、通知没送达回到发起人 ----------
insert into path_param (key, value) values ('notice_hold_days', '14'), ('notice_return_days', '14') on conflict (key) do nothing;

alter table notice_undelivered add column if not exists sender_id uuid references app_user;
alter table notice_undelivered add column if not exists held jsonb;              -- 定时提醒的防重记录（表名和键），送达后才算提醒过
alter table notice_undelivered add column if not exists delivered_at timestamptz;
alter table notice_undelivered add column if not exists expired_at timestamptz;
alter table notice_undelivered add column if not exists last_at timestamptz;
alter table notice_undelivered add column if not exists times int not null default 1;
create index if not exists notice_undelivered_open on notice_undelivered (user_id) where delivered_at is null and expired_at is null;

create table if not exists notice_return (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('failed', 'undelivered')),
  outbox_id     bigint,
  undelivered_id bigint,
  sender_id     uuid not null references app_user,
  recipient     text not null,
  text          text not null,
  reason        text,
  created_at    timestamptz not null default now(),
  done_at       timestamptz,
  done_how      text
);
select seal('notice_return');
create unique index if not exists notice_return_outbox on notice_return (outbox_id, sender_id) where outbox_id is not null and done_at is null;
create unique index if not exists notice_return_und on notice_return (undelivered_id, sender_id) where undelivered_id is not null and done_at is null;
create index if not exists notice_return_sender on notice_return (sender_id) where done_at is null;

-- 入队时记下发起人：登录的人办事触发的通知记本人；系统自动发的（定时任务、app.sys）不记
create or replace function trg_q_outbox_sender() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null and coalesce(current_setting('app.sys', true), '') <> 'on'
     and not (new.payload ? 'sender') and not (new.payload ? 'edit_of') and new.user_id is distinct from app_uid() then
    new.payload := new.payload || jsonb_build_object('sender', app_uid()::text);
  end if;
  return new;
end $$;
drop trigger if exists outbox_sender on feishu_outbox;
create trigger outbox_sender before insert on feishu_outbox for each row execute function trg_q_outbox_sender();

-- 收件人的写法：群写群名，个人写姓名
create or replace function notice_recipient(o feishu_outbox) returns text language sql stable security definer set search_path = public as $$
  select case when o.target = 'group' then '中心全员群' when o.target = 'assist' then '协助群'
              when o.target ~ '^oc_' then coalesce((select nullif(c.name, '') from feishu_chat c where c.id = o.target), '飞书群')
              else coalesce((select name from app_user where id = o.user_id), '成员') end
$$;

-- 发送失败（已重试仍未发出）：回到发起人；群通知是组内宣传发出的，另回到申请人
create or replace function trg_q_outbox_return() returns trigger language plpgsql security definer set search_path = public as $$
declare s uuid; who text; txt text;
begin
  if new.status = 'failed' and old.status is distinct from 'failed' then
    who := notice_recipient(new);
    txt := left(coalesce(nullif(new.payload #>> '{card,title}', ''), new.payload->>'text', ''), 300);
    for s in
      select distinct x from (
        select case when new.payload->>'sender' ~ '^[0-9a-f-]{36}$' then (new.payload->>'sender')::uuid end x
        union all
        select p.user_id from promotion p where p.published #>> '{feishu,outbox_id}' = new.id::text
      ) a where x is not null and x is distinct from new.user_id
    loop
      if exists (select 1 from app_user where id = s and active) then
        insert into notice_return (kind, outbox_id, sender_id, recipient, text, reason)
        values ('failed', new.id, s, who, txt, left(new.last_error, 300))
        on conflict do nothing;
      end if;
    end loop;
  elsif old.status = 'failed' and new.status in ('queued', 'sending', 'sent') then
    update notice_return set done_at = now(), done_how = case when new.status = 'sent' then 'sent' else 'resent' end
    where outbox_id = new.id and done_at is null;
  end if;
  return null;
end $$;
drop trigger if exists outbox_return on feishu_outbox;
create trigger outbox_return after update of status on feishu_outbox for each row execute function trg_q_outbox_return();

-- 能重发：原来的几类人，加上发起人和组内宣传的申请人
create or replace function outbox_can_resend(o feishu_outbox) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(o.status = 'failed' and app_uid() is not null and (
    app_role() is not distinct from 'director' or has_perm('read.admin')
    or ((o.target in ('group', 'assist') or o.target ~ '^oc_') and promotion_can_notice(app_uid()))
    or o.payload->>'sender' = app_uid()::text
    or exists (select 1 from promotion p where p.published #>> '{feishu,outbox_id}' = o.id::text and p.user_id = app_uid())), false)
$$;

-- 发起人点「知道了」
create or replace function notice_return_ack(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  update notice_return set done_at = now(), done_how = 'ack' where id = p_id and sender_id = app_uid() and done_at is null;
  if not found then raise exception '没有这条记录，或已处理'; end if;
end $$;
select expose('notice_return_ack(bigint)');

-- 本人发出的、没送达的通知
create or replace view api.notice_return as
  select r.id, r.kind, r.recipient, r.text, r.reason, r.created_at, r.outbox_id,
         case when r.outbox_id is not null then (select outbox_can_resend(o) from feishu_outbox o where o.id = r.outbox_id) else false end as can_resend
  from notice_return r
  where r.sender_id = app_uid() and r.done_at is null and r.created_at > now() - interval '30 days'
  order by r.id desc;
grant select on api.notice_return to app_api;

create or replace view todo_src_q_notice_return as
  select r.sender_id as user_id, 'notice_return'::text as kind, 'notice_return'::text as obj_kind, null::uuid as obj_id,
         left(case r.kind when 'failed' then format('发给%s的通知没有发出：%s', r.recipient, r.text)
                          else format('%s收不到飞书消息（%s）：%s', r.recipient, coalesce(r.reason, '没有飞书身份'), r.text) end, 200) as title,
         '#/tasks/notice'::text as link, r.created_at as since, null::date as due
  from notice_return r join app_user u on u.id = r.sender_id and u.active
  where r.done_at is null and r.created_at > now() - make_interval(days => pp_int('notice_return_days', 14));

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('notice_return', '通知没送达', 'bad', '查看', 121, '你发出的通知有 {n} 条没送达'),
  ('feishu_relogin', '收不到通知', 'bad', '重新登录', 5, '飞书通知发不到你，请重新用飞书登录一次正则')
on conflict (kind) do nothing;

-- ---------- 四、收件人没有飞书身份：先留着，有了再补发；送达后防重记录才算数 ----------
create or replace function notice_send(p_user uuid, p_payload jsonb, p_skip_self boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare oid text; to_u uuid := p_user; pl jsonb := jsonb_strip_nulls(coalesce(p_payload, '{}'::jsonb)); nm text; on_ boolean; why text;
  sys boolean := coalesce(current_setting('app.sys', true), '') = 'on';
  snd uuid := case when not (coalesce(current_setting('app.sys', true), '') = 'on') then app_uid() end;
  dd jsonb; nid bigint;
begin
  if p_user is null or coalesce(pl->>'text', '') = '' then return; end if;
  if sys then p_skip_self := false; pl := pl || jsonb_build_object('by', '正则'); end if;
  if p_skip_self and app_uid() is not null and p_user = app_uid() then return; end if;
  select coalesce(u.feishu_union_id, u.feishu_open_id), u.active, u.name into oid, on_, nm from app_user u where u.id = p_user;
  if not found then return; end if;
  if not on_ then
    oid := null;
    select r.id, coalesce(r.feishu_union_id, r.feishu_open_id) into to_u, oid
    from person p join person_receiver pr on pr.person_id = p.id join app_user r on r.id = pr.user_id and r.active where p.user_id = p_user limit 1;
    if oid is not null then
      pl := (pl - 'act') || jsonb_build_object('text', format('（原发给 %s，账号已停用，转给接手人）%s', nm, pl->>'text'), 'forwarded_from', p_user);
    end if;
  end if;
  if oid is null then
    why := case when not on_ then '账号已停用，没有指定消息接手人' else '账号没有对应的飞书身份' end;
    -- 定时提醒刚写的防重记录跟着这条留下：送达（补发）后才算提醒过；不让它挂到这个事务里下一条通知上
    dd := nullif(current_setting('fp.dedupe', true), '')::jsonb;
    if dd is not null then perform set_config('fp.dedupe', '', true); end if;
    select id into nid from notice_undelivered
    where user_id = p_user and payload->>'text' = pl->>'text' and delivered_at is null and expired_at is null order by id desc limit 1 for update;
    if found then
      update notice_undelivered set last_at = now(), times = times + 1, held = coalesce(held, dd), sender_id = coalesce(sender_id, snd), reason = why where id = nid;
    else
      insert into notice_undelivered (user_id, payload, reason, sender_id, held, last_at) values (p_user, pl, why, snd, dd, now()) returning id into nid;
    end if;
    if snd is not null and snd <> p_user then
      insert into notice_return (kind, undelivered_id, sender_id, recipient, text, reason)
      values ('undelivered', nid, snd, coalesce(nm, '成员'), left(pl->>'text', 300), why)
      on conflict do nothing;
    end if;
    return;
  end if;
  if p_skip_self and app_uid() is not null and to_u = app_uid() then return; end if;
  if notice_dup(to_u, pl->>'text') then return; end if;
  insert into feishu_outbox (target, payload, user_id)
  values (oid, pl || jsonb_build_object('by', coalesce(pl->>'by', '正则'), 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), to_u);
end $$;

-- 补发：这个人现在收得到了（有了飞书身份、重新启用、或停用账号指定了消息接手人）
create or replace function notice_release(p_user uuid) returns int language plpgsql security definer set search_path = public as $$
declare r notice_undelivered; n int := 0; reach boolean; prior text := current_setting('app.uid', true); sys text := current_setting('app.sys', true);
begin
  if p_user is null then return 0; end if;
  select (u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null)
      or (not u.active and exists (select 1 from person p join person_receiver pr on pr.person_id = p.id join app_user x on x.id = pr.user_id and x.active
                                   where p.user_id = u.id and coalesce(x.feishu_union_id, x.feishu_open_id) is not null))
    into reach from app_user u where u.id = p_user;
  if not coalesce(reach, false) then return 0; end if;
  perform set_config('app.sys', 'on', true);
  for r in select * from notice_undelivered where user_id = p_user and delivered_at is null and expired_at is null
             and created_at > now() - make_interval(days => pp_int('notice_hold_days', 14)) order by id for update loop
    perform notice_send(p_user, (r.payload - 'act') || jsonb_build_object('text', format('（%s 时没送达，现补发）%s', to_char(r.created_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), r.payload->>'text')), false);
    update notice_undelivered set delivered_at = now() where id = r.id;
    update notice_return set done_at = now(), done_how = 'delivered' where undelivered_id = r.id and done_at is null;
    n := n + 1;
  end loop;
  perform set_config('app.sys', coalesce(sys, ''), true);
  perform set_config('app.uid', coalesce(prior, ''), true);
  return n;
end $$;
revoke all on function notice_release(uuid) from public;

create or replace function trg_q_user_reachable() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'app_user' then
    if (new.feishu_union_id is distinct from old.feishu_union_id or new.feishu_open_id is distinct from old.feishu_open_id or new.active is distinct from old.active)
       and exists (select 1 from notice_undelivered where user_id = new.id and delivered_at is null and expired_at is null) then
      perform notice_release(new.id);
    end if;
  else
    perform notice_release(p.user_id) from person p where p.id = new.person_id and p.user_id is not null;
  end if;
  return null;
end $$;
drop trigger if exists q_user_reachable on app_user;
create trigger q_user_reachable after update of feishu_union_id, feishu_open_id, active on app_user for each row execute function trg_q_user_reachable();
drop trigger if exists q_receiver_reachable on person_receiver;
create trigger q_receiver_reachable after insert or update of user_id on person_receiver for each row execute function trg_q_user_reachable();

-- 每轮：留满期限仍没送达的作罢，放开跟着的防重记录（下一轮定时提醒重新判断）
create or replace function q_notice_tick() returns int language plpgsql security definer set search_path = public as $$
declare r notice_undelivered; n int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for r in select * from notice_undelivered where delivered_at is null and expired_at is null
             and created_at <= now() - make_interval(days => pp_int('notice_hold_days', 14)) order by id limit 200 for update loop
    update notice_undelivered set expired_at = now() where id = r.id;
    if r.held ? 't' and r.held->>'t' in ('join_notice', 'term_notice', 'trial_notice', 'stall_notice', 'snapshot_pdf_remind') then
      execute format('delete from %I x where to_jsonb(x) @> $1', r.held->>'t') using r.held->'k';
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function q_notice_tick() from public;
grant execute on function q_notice_tick() to app_api;

create or replace view api.notice_undelivered as
  select n.id, n.user_id, u.name as user_name, n.payload->>'text' as text, n.payload->>'url' as url, n.reason, n.created_at,
         case when n.delivered_at is not null then 'delivered' when n.expired_at is not null then 'expired' else 'held' end as state,
         n.times, n.delivered_at
  from notice_undelivered n join app_user u on u.id = n.user_id
  where has_perm('read.admin');
grant select on api.notice_undelivered to app_api;

-- ---------- 五、飞书编号属别的应用：提示本人重新登录 ----------
create or replace view todo_src_q_relogin as
  select u.id as user_id, 'feishu_relogin'::text as kind, 'app_user'::text as obj_kind, u.id as obj_id,
         '飞书通知发不到你（你的飞书编号来自别的应用），请点这里重新用飞书登录一次正则'::text as title,
         '/auth/feishu/login'::text as link, max(o.updated_at) as since, null::date as due
  from app_user u join feishu_outbox o on o.user_id = u.id and o.status = 'failed'
    and (o.last_error like '%99992361%' or o.last_error like '%须重新登录一次正则%') and o.updated_at > now() - interval '14 days'
  where u.active and u.feishu_union_id is null
  group by u.id;

-- ---------- 六、登记日次日的群汇总：停滞与应予终止用 unit_stall ----------
create or replace function group_digest_tick() returns text language plpgsql security definer set search_path = public as $$
declare cur date := token_period(app_today()); d int := app_today() - token_period(app_today());
        k text; ps date; span text; total int; n_ok int; n_no int; l_no text; l_stall text; l_end text; msg text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if d = 13 then k := 'eve'; ps := cur + 14;
  elsif d = 0 and cur > date '2026-11-23' then k := 'open'; ps := cur;
  elsif d = 1 and cur > date '2026-11-23' then k := 'final'; ps := cur;
  else return null; end if;
  insert into group_digest (kind, period_start) values (k, ps) on conflict do nothing;
  if not found then return null; end if;
  span := to_char(ps, 'MM-DD') || ' 至 ' || to_char(ps + 13, 'MM-DD');
  if k = 'eve' then
    perform notify_group(format('登记日提醒：明天（%s）是 %s 一期的登记日。双周表只在当天登记，交上一期的结果和这一期的计划；研究单元申请的同意和核对也只在当天办理。当天 24:00 截止，不补登。', to_char(ps, 'MM-DD'), span), null, null, true);
    return k;
  elsif k = 'open' then
    perform notify_group(format('登记日：今天（%s）是 %s 一期的登记日。请各研究单元在今天 24:00 前登记双周表；课题负责人和助理请在今天办完研究单元申请。', to_char(ps, 'MM-DD'), span));
    return k;
  end if;
  with due as (
    select p.code, p.name || '（' || coalesce((select name from app_user where id = p.owner_id), '—') || '）' as label,
           exists (select 1 from biweekly_report r where r.project_id = p.id and r.period_start = ps) as filled,
           unit_stall(p.id) as st
    from project p where p.layer = 'paper' and p.active and not p.proposed and biweekly_from(p.id) <= ps
  )
  select count(*), count(*) filter (where filled), count(*) filter (where not filled),
         string_agg('· ' || label, E'\n' order by code) filter (where not filled),
         string_agg('· ' || label, E'\n' order by code) filter (where st = 'stalled'),
         string_agg('· ' || label, E'\n' order by code) filter (where st = 'terminate')
    into total, n_ok, n_no, l_no, l_stall, l_end from due;
  if total = 0 then return null; end if;
  msg := format('双周表本期结果：%s 一期的登记已于 %s 24:00 截止，应登记 %s 个研究单元，已登记 %s 个，未登记 %s 个。', span, to_char(ps, 'MM-DD'), total, n_ok, n_no)
    || coalesce(E'\n未登记\n' || l_no, '') || coalesce(E'\n已转为停滞（连续两期未登记）\n' || l_stall, '')
    || coalesce(E'\n应予终止（停滞满两期仍未恢复）\n' || l_end, '')
    || case when l_stall is not null or l_end is not null then E'\n说明\n停滞的研究单元负责人须到联席会议说明；应予终止的由联席会议办理。' else '' end;
  perform notify_group(msg);
  return k;
end $$;

select rebuild_my_todo();
