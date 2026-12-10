-- 0332 定时任务发的私信不再丢（联动计划第 0 阶段 0-6）
--   一、notify_user / notify_user_link / notify_user_act 原来在没有办事人（定时任务、app_uid() 为空）时直接不发，
--       现在改为以「正则」的身份发。发给本人的照旧不发。
--   二、发给已停用账号的：人员档案上指定了消息接手人（person_receiver，见 0331）的，转给接手人，正文前写明原收件人；
--       带办理按钮的卡片转过去只留文字。没有接手人、或账号没有飞书身份的，记进 notice_undelivered，不再悄悄丢掉。
--   三、notify_sys 同样按这条路走。所有私信经 notice_send 一处入队。
--   四、定时任务里借办事人身份办事的（如 hr_process_due 把 app.uid 设为经办人）：接口层在没有登录身份的事务里设 app.sys = on，
--       这时私信一律以「正则」的身份发，发给那位经办人的也照发。

create table if not exists notice_undelivered (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references app_user,
  payload    jsonb not null,
  reason     text not null,
  created_at timestamptz not null default now()
);
create index if not exists notice_undelivered_user on notice_undelivered (user_id, created_at desc);
select seal('notice_undelivered');

-- 私信入队：p_payload 至少有 text，可带 by、url、btn、act 等；p_skip_self：办事人发给自己的不发（notify_sys 照发）
create or replace function notice_send(p_user uuid, p_payload jsonb, p_skip_self boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare oid text; to_u uuid := p_user; pl jsonb := jsonb_strip_nulls(coalesce(p_payload, '{}'::jsonb)); nm text; on_ boolean; why text;
  sys boolean := coalesce(current_setting('app.sys', true), '') = 'on';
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
    if not exists (select 1 from notice_undelivered where user_id = p_user and payload->>'text' = pl->>'text' and created_at > now() - interval '10 minutes') then
      insert into notice_undelivered (user_id, payload, reason) values (p_user, pl, why);
    end if;
    return;
  end if;
  if p_skip_self and app_uid() is not null and to_u = app_uid() then return; end if;
  if notice_dup(to_u, pl->>'text') then return; end if;
  insert into feishu_outbox (target, payload, user_id)
  values (oid, pl || jsonb_build_object('by', coalesce(pl->>'by', '正则'), 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), to_u);
end $$;

-- 办事人的名字；没有办事人（定时任务）或系统身份的事务记「正则」
create or replace function notice_by() returns text language sql stable security definer set search_path = public as $$
  select case when coalesce(current_setting('app.sys', true), '') = 'on' then '正则' else coalesce((select name from app_user where id = app_uid()), '正则') end
$$;

create or replace function notify_user_link(p_user uuid, p_text text, p_url text, p_btn text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform notice_send(p_user, jsonb_build_object('text', p_text, 'by', notice_by(), 'url', p_url, 'btn', p_btn));
end $$;

create or replace function notify_user_act(p_act jsonb, p_user uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform notice_send(p_user, jsonb_build_object('text', p_text, 'by', notice_by(), 'act', p_act));
end $$;

create or replace function notify_sys(p_user uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform notice_send(p_user, jsonb_build_object('text', p_text, 'by', '正则'), false);
end $$;

-- 通知发送记录（查看通知发送记录的人）：没发出去的私信
create or replace view api.notice_undelivered as
  select n.id, n.user_id, u.name as user_name, n.payload->>'text' as text, n.payload->>'url' as url, n.reason, n.created_at
  from notice_undelivered n join app_user u on u.id = n.user_id
  where has_perm('read.admin');
grant select on api.notice_undelivered to app_api;

-- 入队只经 notify_user / notify_sys 这些函数，不开放给接口角色
revoke execute on function notice_send(uuid, jsonb, boolean) from public;
