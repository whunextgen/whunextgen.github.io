-- 0790 通知分级别（中心负责人 2026-12-29）
--   一、四级，由发消息的系统自己定，通知系统只管每一级怎么发：
--       log 不发、只留记录；info 每天 9:00 合成一条；action 9:00–21:00 发，一件一条、不重复催；urgent 马上发。没带级别的一律按 log。时间都是北京时间。
--   二、私信和群分开：群里不发要人办的（action），也不写个人的退回、未交、金额、分数。
--   三、全员大群只收两类：置顶通知（中心负责人发布）和宣传（经组内宣传的审批；讲座的预告、改期、取消也算，不另审批）。入队拦一次，取件再拦一次，拦下的留记录。
--   四、发出去的话（payload.say）至多 120 字：超出的截到整句，不拒绝，因为拒绝会让办事的那一步跟着失败；原文留在 payload.text。发大群的由人写，超长又没附链接的当场拒绝，让人改短。
--   五、旧的每日卡片由 info 合并取代，沿用它的定时步骤名（daily_card_tick）和「不收」的设置。
--   新系统发消息用一个接口：notice(级别, 去向, 正文, 链接, 按钮字, 办理动作, 合并键)。旧的 notify_* 签名不变，另有第一个参数是级别的一套；各调用点的级别在 0791。
--   notice_paused 照旧优先于一切，本文件不动它的值，也不动排着没发的：总开关关掉以前照旧不发，满 24 小时照旧作废；关掉以后还没过时的照旧能发，发大群的要有审批过的宣传或讲座作凭据。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/member.md、director.md）

-- ---------- 一、表 ----------
alter table feishu_outbox add column if not exists level text check (level in ('log', 'info', 'action', 'urgent'));
alter table feishu_outbox add column if not exists src text;                         -- 哪个系统发的，如 finance、meeting
alter table feishu_outbox add column if not exists merged_into bigint;               -- info 并进了哪一条
alter table feishu_outbox drop constraint if exists feishu_outbox_status_check;
-- held：等 9:00 合并；merged：已经并进当天那一条；log：不发，只留记录（last_error 有字的是拦下来的原因）
alter table feishu_outbox add constraint feishu_outbox_status_check check (status in ('queued', 'sending', 'sent', 'failed', 'held', 'merged', 'log'));
create index if not exists feishu_outbox_held on feishu_outbox (next_at, id) where status = 'held';
create index if not exists feishu_outbox_level on feishu_outbox (created_at) where level is not null;

create table if not exists notice_digest (
  day       date not null,
  who       text not null,           -- 收件人编号，或群
  outbox_id bigint,
  primary key (day, who)
);
select seal('notice_digest');

-- ---------- 二、级别 ----------
-- 级别写成「系统:级别」。返回原来的，用完放回去
create or replace function notice_as(p_level text) returns text language plpgsql set search_path = public as $$
declare k text := nullif(current_setting('fp.level', true), '');
begin
  if p_level is not null and p_level !~ '^[a-z]+:(log|info|action|urgent)$' then raise exception '通知级别写成「系统:级别」，级别是 log、info、action、urgent 之一：%', p_level; end if;
  perform set_config('fp.level', coalesce(p_level, ''), true);
  return k;
end $$;
revoke all on function notice_as(text) from public;

-- 旧的 notify_* 各配一个第一参数是级别的同名函数，里面调旧的那一个。级别用 name 类型、不用 text：有的旧函数带默认参数，都是 text 会分不清调的是哪一个
do $$
declare f record;
begin
  for f in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, array_to_string(p.proargnames, ', ') as names from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proargnames[1] <> 'p_level'
             and p.proname in ('notify_user', 'notify_user_link', 'notify_user_act', 'notify_sys', 'notify_sys_link', 'notify_role', 'notify_perm', 'notify_directors', 'notify_people_admin',
               'notify_obj', 'notify_seminar', 'd_notify', 'f_tell', 'i_tell', 'e_tell', 'e_tell_perm', 'session_post', 'session_host_dm', 'council_notify', 'parallel_report_tell_acceptors',
               'site_change_tell', 'promotion_dm', 'paper_post_dm') loop
    execute format('create or replace function public.%1$I(p_level name, %2$s) returns void language plpgsql security definer set search_path = public as $w$
declare k text := notice_as(p_level::text);
begin perform public.%1$I(%3$s); perform notice_as(k); end $w$', f.proname, f.args, f.names);
  end loop;
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proargnames[1] = 'p_level' loop
    execute format('revoke all on function %s from public', f.oid::regprocedure);
  end loop;
end $$;

-- ---------- 三、正文 ----------
-- 第一句直接说事：去掉「某某通知：」「某某提醒：」这种开头；换行并成一段；超过字数的截到整句
-- 时间都是北京时间，正则自己写的话不注明；人写的（宣传、置顶）一字不动
create or replace function notice_plain(p jsonb, p_text text) returns text language sql immutable as $$
  select case when p ? 'promotion' then p_text else replace(p_text, '（北京时间）', '') end $$;
create or replace function notice_say(p_text text, p_max int default 120) returns text language plpgsql immutable as $$
declare t text := btrim(coalesce(p_text, '')); s text;
begin
  t := regexp_replace(regexp_replace(t, '([。；：，！？])\s*\n\s*', '\1', 'g'), '\s*\n\s*', '；', 'g');
  s := regexp_replace(t, '^[^：「」，。；]{0,14}(通知|提醒|预告)(（[^）]*）)?：', '');
  if s <> '' then t := s; end if;
  if length(t) <= p_max then return t; end if;
  s := substring(left(t, p_max) from '^(.*[。；])');
  if length(s) >= p_max / 3 then return regexp_replace(s, '；$', '。'); end if;
  return left(t, p_max - 1) || '…';
end $$;

-- 群里不能写的：个人的退回、未交、金额、分数
create or replace function notice_private(p_text text) returns boolean language sql immutable as $$
  select coalesce(p_text, '') ~ '退回|驳回|未交|没交|缺交|欠交|未登记|未提交|工资|奖金|津贴|名义币|实际币|得分|分数|[¥￥]|[0-9]\s*万?元|[0-9]\s*分($|[^钟0-9])'
$$;

-- ---------- 四、全员大群 ----------
create or replace function notice_is_big(p_target text) returns boolean language sql stable security definer set search_path = public as $$
  select p_target = 'group' or p_target is not distinct from (select nullif(notice_chat, '') from group_chat_ids())
$$;
-- 放行的凭据是「组内宣传」里的那一条：宣传须已通过并选了发通知；置顶通知须由中心负责人直接发布
-- 讲座算宣传，由中心排期，不另审批：凭据是排期里的那一场，只放行预告（还没开、没取消的）和改期、取消
create or replace function notice_lecture_ok(p jsonb) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from meeting_session m where m.id::text = p #>> '{ref,session}' and m.kind = 'lecture'
    and case p #>> '{ref,kind}' when 'preview' then m.status = 'scheduled' and m.starts_at > app_now() and p->>'text' like '讲座预告：%'
                                when 'time' then p->>'text' ~ '^(讲座(时间更改|取消)：|周日讲座(「.*」)?(改到|取消，))' else false end)
$$;
create or replace function notice_big_ok(p jsonb) returns boolean language sql stable security definer set search_path = public as $$
  select notice_lecture_ok(p) or exists (select 1 from promotion x where x.id::text = p->>'promotion' and x.status = 'approved' and 'feishu' = any(x.channels)
    and case p->>'big' when 'promo' then true when 'pin' then x.direct and exists (select 1 from app_user u where u.id = x.decided_by and u.role = 'director') else false end)
$$;
revoke all on function notice_is_big(text), notice_lecture_ok(jsonb), notice_big_ok(jsonb) from public;

-- ---------- 五、入队：定级别、去向、时间 ----------
create or replace function trg_outbox_level() returns trigger language plpgsql security definer set search_path = public as $$
declare tag text; why text; o feishu_outbox; bj timestamp := app_now() at time zone 'Asia/Shanghai';
  grp boolean := new.target in ('group', 'assist') or new.target ~ '^oc_'; big boolean := notice_is_big(new.target);
begin
  if tg_op = 'UPDATE' then
    -- 排着的又改了正文：发出去的话跟着重算
    if not (new.payload ? 'digest') and (not (new.payload ? 'say') or new.payload->>'text' is distinct from old.payload->>'text' and new.payload->>'say' is not distinct from old.payload->>'say') then
      new.payload := new.payload || jsonb_build_object('say', notice_say(notice_plain(new.payload, new.payload->>'text'))); end if;
    return new;
  end if;
  tag := coalesce(new.payload->>'level', nullif(current_setting('fp.level', true), ''));
  new.payload := new.payload - 'level';
  new.level := coalesce(substring(tag from '(log|info|action|urgent)$'), 'log');
  new.src := coalesce(new.src, substring(tag from '^([a-z]+):'));
  if not (new.payload ? 'digest') then new.payload := new.payload || jsonb_build_object('say', notice_say(notice_plain(new.payload, coalesce(new.payload->>'say', new.payload->>'text')))); end if;
  if grp then new.payload := new.payload - 'act'; end if;
  if new.status <> 'queued' then return new; end if;     -- 不是要发的（补记的旧消息）：只记级别
  -- 改、撤已经发出的那一条：跟着原来那条，不受时间限制
  if new.payload ? 'edit_of' or new.payload ? 'recall_of' then
    select * into o from feishu_outbox where id::text = coalesce(new.payload->>'edit_of', new.payload->>'recall_of');
    new.level := coalesce(o.level, 'info'); new.src := coalesce(o.src, new.src);
    if o.id is null or o.status in ('log', 'held', 'merged') or (o.target is distinct from new.target and (new.user_id is null or o.user_id is distinct from new.user_id)) then
      new.status := 'log'; new.last_error := '原来那一条没有发出，不用改'; end if;
    return new;
  end if;
  if big then
    if notice_lecture_ok(new.payload) then
      -- 不并进合并的那一条，单独在下一个 9:00 发；24 小时内的改期、取消马上发
      new.payload := new.payload || jsonb_build_object('big', 'lecture');
      if new.level <> 'urgent' then new.level := 'info';
        new.next_at := (bj::date + case when bj::time < time '09:00' then 0 else 1 end + time '09:00') at time zone 'Asia/Shanghai'; end if;
      return new;
    end if;
    if notice_big_ok(new.payload) then
      new.level := case new.payload->>'big' when 'pin' then 'urgent' else 'info' end; new.src := 'promo';
      return new;
    end if;
    new.payload := new.payload - 'big';
    new.status := 'log'; new.last_error := '全员大群只发置顶通知和宣传，这一条没有发'; return new;
  end if;
  new.payload := new.payload - 'big';
  if new.payload ? 'live' then new.level := 'urgent'; new.src := 'meeting'; return new; end if;     -- 会议现场的签到卡片，照旧
  if new.payload ? 'digest' then return new; end if;
  if grp and new.level <> 'log' then
    why := case when new.level = 'action' then '群里不发要人办的事' when notice_private(new.payload->>'text') then '群消息不写个人的退回、未交、金额、分数' end;
    if why is not null then new.status := 'log'; new.last_error := why; return new; end if;
  end if;
  if new.level not in ('action', 'urgent') then new.payload := new.payload - 'act'; end if;
  if new.level = 'log' then new.status := 'log'; return new; end if;
  if new.level = 'info' then
    new.status := 'held';
    new.next_at := (bj::date + case when bj::time < time '09:00' then 0 else 1 end + time '09:00') at time zone 'Asia/Shanghai';
    -- 带合并键的只留最新一条
    if new.payload ? 'key' then
      update feishu_outbox set status = 'log', last_error = '后面有更新的一条', updated_at = now()
      where status = 'held' and target = new.target and user_id is not distinct from new.user_id and payload->>'key' = new.payload->>'key'; end if;
    return new;
  end if;
  if new.level = 'action' then
    -- 不重复催：同一件事、同样的话已经发过、还没办的，不再发
    if new.obj_id is not null and exists (select 1 from feishu_outbox x where x.user_id = new.user_id and x.obj_kind = new.obj_kind and x.obj_id = new.obj_id and x.level = 'action'
         and x.status in ('queued', 'sending', 'sent') and x.closed_at is null and not (x.payload ? 'edit_of') and x.payload->>'text' = new.payload->>'text' and x.created_at > now() - interval '7 days') then
      new.status := 'log'; new.last_error := '已经发过，不重复催'; return new; end if;
    if bj::time < time '09:00' or bj::time >= time '21:00' then
      new.next_at := (bj::date + case when bj::time < time '09:00' then 0 else 1 end + time '09:00') at time zone 'Asia/Shanghai'; end if;
  end if;
  return new;
end $$;
revoke all on function trg_outbox_level() from public;
-- 触发器按名字先后执行，这一个放在最后：办理动作、业务对象都已经填好
drop trigger if exists outbox_zz_level on feishu_outbox;
create trigger outbox_zz_level before insert or update of payload on feishu_outbox for each row execute function trg_outbox_level();

-- ---------- 六、9:00 合并 ----------
-- 每人（每个群）每天一条，只有一件的就是那一件。9:00 到 12:00 之间补得上，过了就不发；暂停时不合并。
-- 防重复靠 notice_digest 的主键：两次并发触发，后到的那次等前一次落定以后占不到，跳过
create or replace function notice_digest_tick() returns int language plpgsql security definer set search_path = public as $$
declare bj timestamp := app_now() at time zone 'Asia/Shanghai'; t0 timestamptz := (bj::date + time '09:00') at time zone 'Asia/Shanghai';
  g record; r feishu_outbox; ids bigint[]; items jsonb; s text; oid bigint; k int := 0; m meeting_session; n int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set status = 'log', last_error = '过了合并的时间，没有发', updated_at = now() where status = 'held' and next_at < t0;
  if notice_paused() or bj::time < time '09:00' or bj::time >= time '12:00' then return 0; end if;
  -- 今天那一条已经合好、又晚到的：挪到明天
  update feishu_outbox o set next_at = o.next_at + interval '1 day', updated_at = now()
  where o.status = 'held' and o.next_at = t0 and exists (select 1 from notice_digest d where d.day = bj::date and d.who = coalesce(o.user_id::text, o.target));
  for g in select coalesce(user_id::text, target) as who, max(target) as target, user_id from feishu_outbox where status = 'held' and next_at = t0 group by 1, 3 order by 1 limit 200 loop
    insert into notice_digest (day, who) values (bj::date, g.who) on conflict do nothing;
    if not found then continue; end if;
    ids := '{}'; items := '[]';
    for r in select * from feishu_outbox where status = 'held' and next_at = t0 and coalesce(user_id::text, target) = g.who order by id for update loop
      if r.user_id is not null and exists (select 1 from daily_card_optout d where d.user_id = r.user_id) then
        update feishu_outbox set status = 'log', last_error = '本人选了不收每天的合并消息', updated_at = now() where id = r.id; continue; end if;
      s := r.payload->>'say';
      -- 会议的通知按现在的排期写；会已经取消、开过的不发
      if r.payload #>> '{ref,session}' is not null and r.payload #>> '{ref,kind}' in ('cfp', 'remind') then
        select * into m from meeting_session where id::text = r.payload #>> '{ref,session}';
        if m.id is null or m.status <> 'scheduled' or m.starts_at <= app_now() or (r.payload #>> '{ref,kind}' = 'remind' and m.cfp_until <= app_now()) then
          update feishu_outbox set status = 'log', last_error = '会议已取消或时间已过', updated_at = now() where id = r.id; continue; end if;
        s := notice_say(notice_plain('{}', session_card_text(m.id, r.payload #>> '{ref,kind}')));
      end if;
      ids := ids || r.id;
      if not exists (select 1 from jsonb_array_elements(items) i where i->>'say' = s) then
        items := items || jsonb_strip_nulls(jsonb_build_object('say', s, 'text', r.payload->>'text', 'url', r.payload->>'url')); end if;
    end loop;
    n := jsonb_array_length(items);
    if n = 0 then continue; end if;
    if n > 1 then
      items := (select jsonb_agg(i || jsonb_build_object('say', notice_say(i->>'say', 60)) order by o) from jsonb_array_elements(items) with ordinality x(i, o) where o <= 8);
      s := (select string_agg(i->>'say', E'\n' order by o) from jsonb_array_elements(items) with ordinality x(i, o)) || case when n > 8 then format(E'\n另有 %s 条，在正则里看', n - 8) else '' end;
    else s := items->0->>'say'; end if;
    insert into feishu_outbox (target, user_id, src, lane, payload)
    values (g.target, g.user_id, 'digest', 'daily', jsonb_strip_nulls(jsonb_build_object('level', 'digest:info', 'digest', n, 'text', s, 'say', s, 'items', case when n > 1 then items end,
      'url', case when n = 1 then items->0->>'url' else '#/' end, 'by', '正则')))
    returning id into oid;
    update feishu_outbox set status = 'merged', merged_into = oid, updated_at = now() where id = any(ids);
    k := k + 1;
    update notice_digest set outbox_id = oid where day = bj::date and who = g.who;
  end loop;
  return k;
end $$;
revoke all on function notice_digest_tick() from public;
create or replace function daily_card_tick() returns int language sql security definer set search_path = public as $$ select notice_digest_tick() $$;

-- ---------- 七、取件：大群再拦一次；21:00 到 9:00 不取 action ----------
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.outbox_take_lane(text, integer)'::regprocedure);
  if position('notice_big_ok' in d) = 0 then
    n := replace(d, '  -- 发给个人的：按收件人现在的飞书编号重新定目标', E'  -- 上线以前排的（没有级别）没带凭据：对得上审批过的宣传、排着的讲座的，补上凭据照发\n'
      || E'  update feishu_outbox o set payload = o.payload || jsonb_build_object(''big'', ''promo'', ''promotion'', x.id) from promotion x\n'
      || E'  where o.status = ''queued'' and o.level is null and not (o.payload ? ''big'') and notice_is_big(o.target) and x.status = ''approved'' and ''feishu'' = any(x.channels) and x.published #>> ''{feishu,outbox_id}'' = o.id::text;\n'
      || E'  update feishu_outbox o set payload = o.payload || ''{"big":"lecture"}'' where o.status = ''queued'' and o.level is null and not (o.payload ? ''big'') and notice_is_big(o.target) and notice_lecture_ok(o.payload);\n'
      || E'  update feishu_outbox o set status = ''log'', last_error = ''全员大群只发置顶通知和宣传，这一条没有发'', updated_at = now()\n'
      || E'  where o.status = ''queued'' and notice_is_big(o.target) and not (o.payload ? ''edit_of'') and not (o.payload ? ''recall_of'') and not notice_big_ok(o.payload);\n  -- 发给个人的：按收件人现在的飞书编号重新定目标');
    if n = d then raise exception 'outbox_take_lane 里没有找到要改的地方（大群）'; end if;
    d := replace(n, '(q.next_at is null or q.next_at <= now())', E'(q.next_at is null or q.next_at <= now())\n                       and (q.level is distinct from ''action'' or q.payload ? ''edit_of'' or extract(hour from app_now() at time zone ''Asia/Shanghai'') between 9 and 20)');
    if n = d then raise exception 'outbox_take_lane 里没有找到要改的地方（时间）'; end if;
    execute d;
  end if;

  -- 送不到的人：log 只留记录，不进「没送达」；其余的把级别一起存下，补发时照原来的级别
  d := pg_get_functiondef('public.notice_send(uuid, jsonb, boolean)'::regprocedure);
  if position('fp.level' in d) = 0 then
    n := replace(d, '  if sys then p_skip_self := false;', E'  pl := pl || jsonb_build_object(''level'', coalesce(pl->>''level'', nullif(current_setting(''fp.level'', true), ''''), ''log''));\n  if sys then p_skip_self := false;');
    if n = d then raise exception 'notice_send 里没有找到要改的地方（级别）'; end if;
    d := regexp_replace(n, '  if oid is null then\s+why :=', E'  if oid is null and pl->>''level'' ~ ''log$'' then oid := ''-''; end if;\n  if oid is null then\n    why :=');
    if n = d then raise exception 'notice_send 里没有找到要改的地方（送不到）'; end if;
    execute d;
  end if;
end $$;

-- 发送程序按级别定样式：取件时把级别一起给它
create or replace function outbox_take(p_limit integer default 20) returns table(msg_id bigint, target_id text, body jsonb)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色无权执行此操作' using errcode = '42501'; end if;
  return query select t.msg_id, t.target_id, t.body || jsonb_strip_nulls(jsonb_build_object('level', (select o.level from feishu_outbox o where o.id = t.msg_id)))
    from outbox_take_lane('normal', p_limit) t;
end $$;

-- 夜里排着、还没发就已经办了的：不再发。办好的认法沿用原来的两处（事件一到就关、定时核对待办）
do $$
declare r record; d text; n text;
begin
  for r in select * from (values
    ('outbox_card_close(text, uuid, uuid, text)', '  for o in select * from feishu_outbox x', E'  update feishu_outbox x set status = ''log'', last_error = ''还没发就已经办了'', closed_at = now(), updated_at = now()\n  where x.obj_kind = p_kind and x.obj_id = p_id and (p_user is null or x.user_id = p_user) and x.status = ''queued'' and x.level = ''action'' and not (x.payload ? ''edit_of'');\n  for o in select * from feishu_outbox x'),
    ('outbox_card_done_tick()', 'where x.status = ''sent'' and x.todo_seen is null', 'where (x.status = ''sent'' or x.status = ''queued'' and x.level = ''action'') and x.todo_seen is null'),
    ('outbox_card_done_tick()', 'where x.status = ''sent'' and x.todo_seen and x.closed_at is null and x.message_id is not null', 'where (x.status = ''sent'' and x.message_id is not null or x.status = ''queued'' and x.level = ''action'') and x.todo_seen and x.closed_at is null'),
    -- 10 分钟内同样的话只记一条：等着合并的、只留记录的也算
    ('notice_dup', 'status in (''queued'', ''sending'', ''sent'')', 'status in (''queued'', ''sending'', ''sent'', ''held'', ''log'')'),
    ('trg_outbox_before', 'not (new.payload ? ''merge'')', 'not (new.payload ? ''merge'') and not (new.payload ? ''digest'')'),
    ('trg_outbox_before', 'o.status in (''queued'', ''sending'', ''sent'')', 'o.status in (''queued'', ''sending'', ''sent'', ''held'', ''log'')'),
    -- 同一条反馈的几次进展并成一条：现在排在 9:00 的合并里
    ('feedback_issue_save', 'status = ''queued'' and payload->>''merge'' = ''feedback''', 'status in (''queued'', ''held'') and payload->>''merge'' = ''feedback'''),
    ('feedback_answer_dm', 'o.status = ''queued'' and o.payload->>''merge''', 'o.status in (''queued'', ''held'') and o.payload->>''merge''')) t(fn, a, b) loop
    select pg_get_functiondef(p.oid) into strict d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = split_part(r.fn, '(', 1);
    if position(r.b in d) > 0 then continue; end if;
    n := replace(d, r.a, r.b);
    if n = d then raise exception '% 里没有找到要改的地方', r.fn; end if;
    execute n;
  end loop;
end $$;

-- 发送程序的那一道：它才知道部署配置里的大群编号，发现来源不对的，用这个转成只留记录
create or replace function outbox_refuse(p_id bigint, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set status = 'log', last_error = left(p_reason, 300), updated_at = now() where id = p_id and status in ('queued', 'sending');
end $$;
select expose('outbox_refuse(bigint, text)');

-- 要人办的：有了级别以后看级别，以前发的照旧按句式认
create or replace function outbox_is_action(o feishu_outbox) returns boolean language sql immutable as $$
  select o.user_id is not null and o.target not in ('group', 'assist') and o.target !~ '^oc_' and not (o.payload ? 'edit_of')
     and case when o.level is not null then o.level = 'action' or o.payload ? 'act'
         else not (o.payload ? 'card') and (o.payload ? 'act' or o.payload->>'kind' = 'todo'
          or split_part(coalesce(o.payload->>'text', ''), '：', 1) ~ '(^待|待(同意|核对|审|确认|办|答复|接收|决定))') end
$$;

-- ---------- 八、给各系统用的一个接口 ----------
-- 去向：某个人的编号（uuid）、assist（协助群）、seminar:代号（那个研讨会自己的群）、oc_…（正则在里面的群）
create or replace function notice(p_level text, p_to text, p_text text, p_url text default null, p_btn text default null, p_act jsonb default null, p_key text default null) returns void
language plpgsql security definer set search_path = public as $$
declare t text := p_to; pl jsonb := jsonb_strip_nulls(jsonb_build_object('level', p_level, 'text', p_text, 'url', p_url, 'btn', p_btn, 'act', p_act, 'key', p_key));
begin
  if p_level is null or p_level !~ '^[a-z]+:(log|info|action|urgent)$' then raise exception '通知级别写成「系统:级别」，级别是 log、info、action、urgent 之一'; end if;
  if coalesce(btrim(p_text), '') = '' or p_to is null then return; end if;
  if p_to ~ '^[0-9a-f]{8}-[0-9a-f-]{27}$' then perform notice_send(p_to::uuid, pl || jsonb_build_object('by', notice_by())); return; end if;
  if p_to like 'seminar:%' then t := (select chat_id from seminar where code = substr(p_to, 9)); if t is null then return; end if; end if;
  if t <> 'assist' and t !~ '^oc_[0-9a-zA-Z]+$' then raise exception '不认识的去向：%', p_to; end if;
  insert into feishu_outbox (target, payload) values (t, pl || jsonb_build_object('by', '正则'));
end $$;
revoke all on function notice(text, text, text, text, text, jsonb, text) from public;

-- ---------- 九、查看：各系统每一级近期发了多少条 ----------
create or replace view api.notice_level_stat as
  select o.src, o.level, count(*) filter (where o.created_at > now() - interval '7 days')::int as n7, count(*)::int as n30,
         count(*) filter (where o.status in ('sent', 'merged'))::int as sent, count(*) filter (where o.status = 'log' and o.last_error is not null)::int as stopped
  from feishu_outbox o
  where o.level is not null and o.src is distinct from 'digest' and not (o.payload ? 'edit_of') and not (o.payload ? 'live') and o.created_at > now() - interval '30 days'
    and (app_role() = 'director' or has_perm('read.admin'))
  group by 1, 2;
grant select on api.notice_level_stat to app_api;

-- 群通知记录：只留记录的不列，拦下来的照列（看得到原因）
do $$
declare d text := pg_get_viewdef('api.group_notice_log'::regclass); n text;
begin
  if position('''log''' in d) = 0 then
    n := replace(d, 'promotion_can_notice(app_uid())', 'promotion_can_notice(app_uid()) AND (o.status <> ''log''::text OR o.last_error IS NOT NULL)');
    if n = d then raise exception 'group_notice_log 里没有找到要改的地方'; end if;
    execute 'create or replace view api.group_notice_log as ' || n;
  end if;
end $$;
