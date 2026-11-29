-- 会议通知卡片（0252）去掉空行：主题、说明、题目等没有内容的分项不放；议程为空时，联席会议写「暂无已附议的议题」，
-- 研讨会的征稿、签到卡片不放议程这一块。在入队时统一整理，各处拼卡片的函数不动。

create function session_card_clean(p_card jsonb) returns jsonb language plpgsql immutable as $$
declare c jsonb := p_card; f jsonb;
begin
  if c is null or jsonb_typeof(c) <> 'object' then return c; end if;
  -- 分项：值为空（含只有空白）的不放
  if jsonb_typeof(c->'fields') = 'array' then
    select coalesce(jsonb_agg(x order by i), '[]') into f
    from jsonb_array_elements(c->'fields') with ordinality as t(x, i)
    where jsonb_typeof(x) = 'array' and nullif(btrim(coalesce(x->>1, '')), '') is not null;
    c := jsonb_set(c, '{fields}', f);
  end if;
  -- 议程：空的，联席会议写一行「暂无已附议的议题」（淡色），其余不放
  if jsonb_typeof(c->'list') = 'object' and coalesce(jsonb_array_length(case when jsonb_typeof(c->'list'->'items') = 'array' then c->'list'->'items' end), 0) = 0 then
    if c->>'title' like '联席会议%' then
      c := jsonb_set(c, '{list}', (c->'list') || jsonb_build_object('items', jsonb_build_array('暂无已附议的议题'), 'muted', true));
    else
      c := c - 'list';
    end if;
  end if;
  return c;
end $$;

create or replace function session_post(p_targets text[], p_text text, p_url text default null, p_btn text default null, p_card jsonb default null) returns void language plpgsql security definer set search_path = public as $$
declare t text;
begin
  foreach t in array coalesce(p_targets, '{}') loop
    insert into feishu_outbox (target, payload)
    values (t, jsonb_strip_nulls(jsonb_build_object('text', p_text, 'url', p_url, 'btn', p_btn, 'card', session_card_clean(p_card), 'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))));
  end loop;
end $$;
revoke all on function session_card_clean(jsonb) from public;
