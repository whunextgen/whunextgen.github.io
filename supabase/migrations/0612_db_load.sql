-- 减轻数据库负担（2026-12-14 中心负责人同意）：数据库是 Supabase 免费档（0.5 GB 内存、0.5 GB 库容量），12-12 停了约两天。
-- 指南：不涉及（只减少数据库的写入和扫描，成员看到的页面、按钮、步骤都不变）
--   一、审计记录去掉空转：
--       1. trg_audit 遇到「改了等于没改」的 UPDATE 不再记。触发器可以带参数，列出只记心跳、不算改动的列（如中心日历同步
--          每轮写的 cal_seen_at），只动了这些列的 UPDATE 也不记。12-11 至 12-12 审计表 237 MB 里，会议排期的 UPDATE 就占 133 MB，
--          几乎都是日历同步每轮重写同一行。
--       2. 访问令牌每用一次就改 last_used_at、calls，审计照记整行（12-10 起 2 万多条）。只改这两列的不再记。
--       3. 中心日历同步每轮给日历上的每一场写 cal_seen_at：一小时内写过、别的都没变的，这一轮不写（cal_seen_at 没有地方读）。
--       已有的审计记录不删（删除另行批准）。
--   二、令牌认人：接口层把认出的令牌缓存几分钟，缓存期间的调用次数攒着，下次到库里认人时一并记上（api_token_login_n）。
--   三、定时任务查飞书通知队列不再整表扫描：发送失败提醒、待办卡片改「已办」各加一个部分索引。
--       outbox_card_done_tick 第二段补上 obj_id is not null（todo_seen 只在有 obj_id 的行上写，结果不变），才能用上索引。
--   四、本人待办 my_todo_mine 改 plpgsql，复用执行计划。
--   五、智能体读取留痕（api_read_day）由接口层一分钟内攒着一次记（log_api_read_n）。磁盘 IO 额度是眼下的瓶颈，以上都以少写为先。

-- ---------- 一、审计 ----------
create or replace function trg_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare j jsonb := to_jsonb(coalesce(new, old)); o jsonb; n jsonb; quiet text[] := coalesce(tg_argv, '{}'::text[]);
begin
  if tg_op = 'UPDATE' then
    o := to_jsonb(old); n := to_jsonb(new);
    -- 改了等于没改，或者只动了心跳列：不记
    if (o - quiet) = (n - quiet) then return null; end if;
  end if;
  insert into audit_log (actor, action, entity, entity_id, detail, via)
  values (app_uid(), tg_op, tg_table_name, nullif(j->>'id', '')::uuid,
          case tg_op when 'UPDATE' then jsonb_build_object('old', o, 'new', n) else j end,
          nullif(current_setting('app.via', true), ''));
  return null;
end $$;

-- 心跳列：只记同步、上报、读到的时间，不是业务上的改动
drop trigger if exists audit on meeting_session;
create trigger audit after insert or update or delete on meeting_session for each row execute function trg_audit('cal_seen_at');
drop trigger if exists audit on attend_event;
create trigger audit after insert or update or delete on attend_event for each row execute function trg_audit('synced_at', 'sync_note');
drop trigger if exists audit on cluster_usage;
create trigger audit after insert or update or delete on cluster_usage for each row execute function trg_audit('reported_at');
drop trigger if exists audit on person;
create trigger audit after insert or update or delete on person for each row execute function trg_audit('aldine_seen_at');
drop trigger if exists audit on query;
create trigger audit after insert or update or delete on query for each row execute function trg_audit('aldine_synced_at');

create or replace function trg_audit_token() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := to_jsonb(old) - 'hash'; n jsonb := to_jsonb(new) - 'hash';
begin
  -- 只是用了一次（最近使用时间、调用次数）：不记
  if tg_op = 'UPDATE' and (o - '{last_used_at,calls}'::text[]) = (n - '{last_used_at,calls}'::text[]) then return null; end if;
  insert into audit_log (actor, action, entity, entity_id, detail)
  values (app_uid(), tg_op, tg_table_name, coalesce(new.id, old.id),
          case tg_op when 'UPDATE' then jsonb_build_object('old', o, 'new', n) when 'DELETE' then o else n end);
  return null;
end $$;

-- 中心日历同步：一小时内写过 cal_seen_at、这一轮别的都没变的，不写这一行
create or replace function trg_meeting_seen_skip() returns trigger
language plpgsql as $$
begin
  if new.cal_seen_at is distinct from old.cal_seen_at and old.cal_seen_at > now() - interval '1 hour'
     and (to_jsonb(new) - 'cal_seen_at') = (to_jsonb(old) - 'cal_seen_at') then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists seen_skip on meeting_session;
create trigger seen_skip before update of cal_seen_at on meeting_session for each row execute function trg_meeting_seen_skip();

-- ---------- 二、令牌认人 ----------
-- p_calls：接口层缓存期间用这把令牌的次数（含这一次）。最近使用时间照写，调用次数一次加上
create or replace function api_token_login_n(p_hash text, p_calls int default 1)
returns table (token_id uuid, user_id uuid, can_write boolean, scope text)
language sql security definer set search_path = public as $$
  update api_token t set last_used_at = now(), calls = calls + greatest(1, least(coalesce(p_calls, 1), 100000))
   where t.hash = p_hash and t.revoked_at is null and t.expires_at > now()
     and exists (select 1 from app_user u where u.id = t.user_id and u.active and u.session_version = coalesce(t.user_version, u.session_version))
  returning t.id, t.user_id, t.can_write, t.scope
$$;

-- ---------- 三、飞书通知队列的索引 ----------
create index if not exists feishu_outbox_kind_alert on feishu_outbox ((payload->>'kind_alert'), created_at) where payload->>'kind_alert' is not null;
create index if not exists feishu_outbox_failed_open on feishu_outbox (id) where status = 'failed' and alerted_at is null;
create index if not exists feishu_outbox_card_open on feishu_outbox (id) where status = 'sent' and closed_at is null and obj_id is not null;

create or replace function public.outbox_card_done_tick()
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
           where x.status = 'sent' and x.todo_seen and x.closed_at is null and x.message_id is not null and x.obj_id is not null
             and x.created_at > now() - make_interval(days => pp_int('card_done_days', 14))
           order by x.id limit pp_int('card_done_batch', 50) loop
    if not exists (select 1 from my_todo_all t where t.user_id = o.user_id and t.obj_kind = o.obj_kind and t.obj_id = o.obj_id) then
      n := n + outbox_card_close(o.obj_kind, o.obj_id, o.user_id, null);
    end if;
  end loop;
  return n;
end $function$;

-- ---------- 四、本人待办 ----------
-- api.my_todo 经 my_todo_mine() 取本人的一份。原来是 SQL 函数，每次调用都把七十来张待办来源视图的合并查询重新规划一遍
-- （线上规划就要几十到上百毫秒，库忙时几秒）。改成 plpgsql：同一条数据库连接上第二次起沿用已有的执行计划，结果不变
create or replace function my_todo_mine() returns setof my_todo_all
language plpgsql stable security definer set search_path = public as $$
begin
  if app_uid() is null then return; end if;
  return query select * from my_todo_all where user_id = app_uid();
end $$;

-- ---------- 五、智能体读取留痕 ----------
-- 接口层把一分钟内同一令牌、同一读取攒起来一次记（p_calls 次、共 p_rows 行），api_read_day 少写；api_call 照旧 10 分钟内只记一条
create or replace function log_api_read_n(p_token uuid, p_action text, p_rows integer default null, p_calls integer default 1)
returns void language plpgsql security definer set search_path = public as $$
declare a text := left(coalesce(p_action, '?'), 80); c int := greatest(1, least(coalesce(p_calls, 1), 100000));
begin
  if not exists (select 1 from api_token where id = p_token and user_id = app_uid()) then raise exception '令牌与身份不符' using errcode = '42501'; end if;
  insert into api_read_day (token_id, user_id, day, action, calls, rows) values (p_token, app_uid(), app_today(), a, c, coalesce(p_rows, 0))
  on conflict (token_id, day, action) do update set calls = api_read_day.calls + c, rows = api_read_day.rows + coalesce(p_rows, 0), last_at = now();
  if not exists (select 1 from api_call where token_id = p_token and action = a and at > now() - interval '10 minutes') then
    insert into api_call (token_id, user_id, action, ok, error, via)
    values (p_token, app_uid(), a, true, null, coalesce(nullif(current_setting('app.channel', true), ''), 'mcp'));
  end if;
end $$;
