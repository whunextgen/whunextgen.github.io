-- 0639 每日卡片 12-14 起一张都没发出去：daily_card_tick 一次给所有人生成卡片，线上一张约 1.1 秒、69 人要 75 秒以上，
--   超过接口账号 60 秒的语句时限，整轮回滚，每 5 分钟重来一次照样超时。
--   改为每轮最多做 daily_card_batch 人（默认 25，约 30 秒），没做到的下一轮（5 分钟后）接着做；
--   中午 12 点以后不再补发当天的卡片，免得修好或积压后在下午、晚上发出「早上的卡片」。
-- 指南：不涉及（成员看到的规则不变：每天 9 点起一人一张）
create or replace function daily_card_tick() returns int language plpgsql security definer set search_path = public as $$
declare u record; c jsonb; v_id bigint; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if (select value #>> '{}' from path_param where key = 'daily_card') is distinct from 'on' then return 0; end if;
  if (app_now() at time zone 'Asia/Shanghai')::time < time '09:00' then return 0; end if;
  if (app_now() at time zone 'Asia/Shanghai')::time >= time '12:00' then return 0; end if;
  for u in select a.id, coalesce(a.feishu_union_id, a.feishu_open_id) as oid from app_user a
           where a.active and coalesce(a.feishu_union_id, a.feishu_open_id) is not null
             and not exists (select 1 from daily_card_optout o where o.user_id = a.id)
             and not exists (select 1 from daily_card_sent d where d.user_id = a.id and d.day = app_today())
           order by a.id limit greatest(1, pp_int('daily_card_batch', 25)) loop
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
