-- 开投稿池就通知，不用每次手写。
--   一、开池：下一个 9:00 告诉全体成员一声（知会级别，和当天别的消息并成一条）。同一天开了几个，写在一条里；当天又改了日期、名称的，跟着改。
--   二、截止申请那天：9:00 再告诉全体成员一次「今晚 24:00 截止」，同一天截止的几个写在一条里。
--   上线以前已经开着的，不补发开池的那一条；截止那天的照发。通知暂停、本人选了不收合并消息的，照原来的规矩不发。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/director.md）
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'arr_cycle' and column_name = 'open_told') then
    alter table arr_cycle add column open_told date, add column close_told date;
    update arr_cycle set open_told = '2000-01-01';
  end if;
end $$;
comment on column arr_cycle.open_told is '哪一天 9:00 告诉全体成员开池；2000-01-01 是这项功能上线以前就开着的';
comment on column arr_cycle.close_told is '哪一天告诉全体成员今晚截止';

-- 一条最多 110 个字，超过的写个数
create or replace function arr_open_text(p_day date) returns text language sql stable security definer set search_path = public as $$
  with g as (select closes_on, string_agg(arr_title(name), '、' order by opened_at, name) as t, count(*) as n from arr_cycle where open_told = p_day and arr_live(name) and closes_on >= p_day group by closes_on),
    s as (select sum(n) as n, min(closes_on) as d, '投稿通道开放：' || string_agg(t || ' ' || to_char(closes_on, 'FMMM" 月 "FMDD" 日截止"'), '，' order by closes_on) || '。先在正则申请。' as t from g)
  select case when n is null then null when length(t) <= 110 then t else format('投稿通道开放：新开 %s 个投稿池，最早%s。先在正则申请。', n, to_char(d, ' FMMM" 月 "FMDD" 日截止"')) end from s $$;
create or replace function arr_tell_all(p_text text, p_key text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid; me text := current_setting('app.uid', true); rc text := current_setting('app.role_cache', true);
begin
  if p_text is null then return; end if;
  -- 由正则发，开池的本人也收一份
  perform set_config('app.uid', '', true), set_config('app.role_cache', '', true);
  for u in select id from app_user where active and feishu_open_id is not null loop
    perform notice('submission:info', u::text, p_text, '#/outcome/arr', null, null, p_key);
  end loop;
  perform set_config('app.uid', coalesce(me, ''), true), set_config('app.role_cache', coalesce(rc, ''), true);
end $$;
create or replace function trg_arr_open_notice() returns trigger language plpgsql security definer set search_path = public as $$
declare bj timestamp := app_now() at time zone 'Asia/Shanghai'; d date := bj::date + case when bj::time < time '09:00' then 0 else 1 end; t text;
begin
  if tg_op = 'UPDATE' and new.open_told is distinct from d then return null; end if;
  if new.open_told is null then update arr_cycle set open_told = d where name = new.name; end if;
  t := arr_open_text(d);
  -- 已经排着的改字，没排的排上
  if exists (select 1 from feishu_outbox where status = 'held' and payload->>'key' = 'arr_open:' || d) then
    if t is not null then update feishu_outbox set payload = payload || jsonb_build_object('text', t) where status = 'held' and payload->>'key' = 'arr_open:' || d and payload->>'text' is distinct from t; end if;
  else perform arr_tell_all(t, 'arr_open:' || d); end if;
  return null;
end $$;
-- 开池时先插一行再写规则，等这一次办完再写通知
drop trigger if exists arr_open_notice on arr_cycle;
create constraint trigger arr_open_notice after insert or update of title, closes_on on arr_cycle deferrable initially deferred for each row execute function trg_arr_open_notice();

create or replace function arr_close_tick() returns int language plpgsql security definer set search_path = public as $$
declare bj timestamp := app_now() at time zone 'Asia/Shanghai'; t text; n int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 和当天的合并消息同一趟办；过了中午不再合并，也就不发
  if notice_paused() or bj::time < time '09:00' or bj::time >= time '12:00' then return 0; end if;
  with x as (update arr_cycle set close_told = bj::date where closes_on = bj::date and close_told is distinct from bj::date and arr_live(name) returning name, opened_at)
    select string_agg(arr_title(name), '、' order by opened_at, name), count(*) into t, n from x;
  if n = 0 then return 0; end if;
  t := t || ' 今晚 24:00 截止投稿申请，过时不再收。';
  if length(t) > 110 then t := format('有 %s 个投稿池今晚 24:00 截止投稿申请，过时不再收。', n); end if;
  perform arr_tell_all(t, 'arr_close:' || bj::date);
  -- 9:00 以后排的本来归到明天，这一条要赶今天的合并
  update feishu_outbox set next_at = (bj::date + time '09:00') at time zone 'Asia/Shanghai' where status = 'held' and payload->>'key' = 'arr_close:' || bj::date;
  return n;
end $$;
-- 几件事合成一条时，每件原来只留 60 个字，常常断在半句；放宽到 110
do $$
declare d text := pg_get_functiondef('notice_digest_tick()'::regprocedure); x text := replace(d, $x$notice_say(i->>'say', 60)$x$, $x$notice_say(i->>'say', 110)$x$);
begin
  if position($x$notice_say(i->>'say', 110)$x$ in d) = 0 then
    if x = d then raise exception '0799：notice_digest_tick 里没有找到每件最多几个字'; end if;
    execute x;
  end if;
end $$;
create or replace function daily_card_tick() returns int language plpgsql security definer set search_path = public as $$ begin perform arr_close_tick(); return notice_digest_tick(); end $$;
revoke all on function arr_open_text(date), arr_tell_all(text, text), trg_arr_open_notice(), arr_close_tick(), daily_card_tick() from public;
