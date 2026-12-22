-- 联席会议的飞书群选回「不选」（#409）：set_council_chat 一直没有登记到接口白名单，这次登记；
-- 原来的写法在不选时把 value 写成空值，违反非空约束，改为写 JSON 的 null（council_chat() 读出来仍是空）
-- 指南：不涉及（办法不变，只修复选回「不选」）
create or replace function set_council_chat(p_chat text) returns void language plpgsql security definer set search_path = public as $$
declare c text := nullif(btrim(coalesce(p_chat, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人选定' using errcode = '42501'; end if;
  if c is not null and not exists (select 1 from feishu_chat where id = c) then raise exception '正则不在这个群里，请先把正则加进群，一小时内出现在列表里'; end if;
  update path_param set value = coalesce(to_jsonb(c), 'null'::jsonb) where key = 'council_chat';
end $$;
