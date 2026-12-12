-- 待办卡片随状态更新（计划 1-6，主线 g）：私信里要人办的卡片（带卡片动作的，如研究单元申请待同意；标题是「待…」的），
-- 事情在别处办完后（正则网页、别人办了、撤回了），原卡片原地改成「已办」，按钮换成一句话，不再能点
-- 判断依据是统一待办：卡片发出后先看它对应的对象在不在收件人的待办里（在，记 todo_seen）；之后不在了，就改卡片
-- 在卡片上直接办完的（/feishu/card 回调）由 worker 调 outbox_card_closed 记下，不再改第二次

alter table feishu_outbox add column if not exists todo_seen boolean;

-- 要人办的私信卡片：带动作的，或标题（冒号前）以「待」开头、含待同意 / 待核对 / 待审 / 待确认 / 待办 / 待答复 / 待接收 / 待决定的
create or replace function outbox_is_action(o feishu_outbox) returns boolean language sql immutable as $$
  select o.user_id is not null and o.target not in ('group', 'assist') and o.target !~ '^oc_' and not (o.payload ? 'edit_of')
     and not (o.payload ? 'card')
     and (o.payload ? 'act' or o.payload->>'kind' = 'todo'
          or split_part(coalesce(o.payload->>'text', ''), '：', 1) ~ '(^待|待(同意|核对|审|确认|办|答复|接收|决定))')
$$;

-- 把某个对象的、还没改过的要人办卡片改成已办（可由事件处理函数或定时任务调用）
create or replace function outbox_card_close(p_kind text, p_id uuid, p_user uuid default null, p_note text default null) returns int
language plpgsql security definer set search_path = public as $$
declare o feishu_outbox; n int := 0; note text := coalesce(p_note, '已在正则办理') || ' · ' || to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI');
begin
  for o in select * from feishu_outbox x
           where x.obj_kind = p_kind and x.obj_id = p_id and (p_user is null or x.user_id = p_user)
             and x.status = 'sent' and x.message_id is not null and x.closed_at is null and outbox_is_action(x)
           for update loop
    update feishu_outbox set closed_at = now() where id = o.id;
    insert into feishu_outbox (target, payload, user_id, obj_kind, obj_id)
    values (o.target, (o.payload - 'act') || jsonb_build_object('edit_of', o.id, 'done', note, 'done_tag', '已办'), o.user_id, o.obj_kind, o.obj_id);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function outbox_card_close(text, uuid, uuid, text) from public;

-- 事件处理函数：登记在 event_rule 上，对象到了办结的状态就改卡片（各条线按需登记，例如
--   insert into event_rule (obj_kind, event, handler, mode) values ('unit', 'approved', 'outbox_close_on_event', 'async')）
create or replace function outbox_close_on_event(e object_event) returns void language plpgsql security definer set search_path = public as $$
begin
  if e.obj_id is not null then perform outbox_card_close(e.obj_kind, e.obj_id, null, null); end if;
end $$;

-- 卡片上直接办完的：worker 回调后记下
create or replace function outbox_card_closed(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set closed_at = coalesce(closed_at, now()) where id = p_id;
end $$;
revoke all on function outbox_card_closed(bigint) from public;

insert into path_param (key, value) values ('card_done_days', '14'), ('card_done_batch', '50') on conflict (key) do nothing;

-- 定时任务：先给新发出的要人办卡片记下「当时在不在待办里」，再把已经不在待办里的改成已办
create or replace function outbox_card_done_tick() returns int language plpgsql security definer set search_path = public as $$
declare o record; n int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for o in select x.id, x.user_id, x.obj_kind, x.obj_id from feishu_outbox x
           where x.status = 'sent' and x.todo_seen is null and x.obj_id is not null and x.closed_at is null
             and x.created_at > now() - make_interval(days => pp_int('card_done_days', 14)) and outbox_is_action(x)
           order by x.id limit pp_int('card_done_batch', 50) loop
    update feishu_outbox set todo_seen = exists (select 1 from my_todo_all t where t.user_id = o.user_id and t.obj_kind = o.obj_kind and t.obj_id = o.obj_id)
    where id = o.id;
  end loop;
  for o in select x.id, x.user_id, x.obj_kind, x.obj_id from feishu_outbox x
           where x.status = 'sent' and x.todo_seen and x.closed_at is null and x.message_id is not null
             and x.created_at > now() - make_interval(days => pp_int('card_done_days', 14))
           order by x.id limit pp_int('card_done_batch', 50) loop
    if not exists (select 1 from my_todo_all t where t.user_id = o.user_id and t.obj_kind = o.obj_kind and t.obj_id = o.obj_id) then
      n := n + outbox_card_close(o.obj_kind, o.obj_id, o.user_id, null);
    end if;
  end loop;
  return n;
end $$;
revoke all on function outbox_card_done_tick() from public;
