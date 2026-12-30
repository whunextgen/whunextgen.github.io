-- 设置 › 飞书里给全员群、协助群选「不选」时存不上：to_jsonb(null) 是数据库的空值，path_param.value 不收。
-- 空着就存 json 的 null（与 0383 的初值相同），group_chat_ids() 读出来是空，用部署配置。
create or replace function set_group_chat(p_which text, p_chat text) returns void language plpgsql security definer set search_path = public as $$
declare c text := nullif(btrim(coalesce(p_chat, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人选定' using errcode = '42501'; end if;
  if p_which not in ('notice','assist') then raise exception '只有全员群、协助群在这里设'; end if;
  if c is not null and not exists (select 1 from feishu_chat where id = c and gone_at is null) then raise exception '正则不在这个群里，请先把正则加进群，一小时内出现在列表里'; end if;
  update path_param set value = coalesce(to_jsonb(c), 'null'::jsonb) where key = p_which || '_chat';
end $$;
-- 指南：不涉及（指南没有写到选群这一项）
