-- 0293 研究单元的 API key 可以由后台接口登记
--   换完 API 额度，研究单元的 key 现在要财务岗到「资产盘点 › 研究单元 API key」手工粘贴保存。
--   中转平台（GreatRouter）已经开放了建 key、设额度的官方接口，这一步也能自动做。保存本身仍走 set_secret：
--   密文由 worker 用加密口令封好再写，数据库这边只认 v1. 开头的密文，不接触明文。
--   这里只补一个只读函数，给「登记完 key 之后私聊负责人」用：返回研究单元负责人的飞书编号。
--   私信要用 union_id——open_id 按应用各不相同，登录中台时记下的 open_id 属于登录用的那个应用；
--   两个都返回，没有 union_id 的由调用方退回 open_id。
--   和 set_secret 一样按 secret.manage 校验：没有这项权限的人，连负责人的飞书编号也拿不到。

create or replace function unit_key_owner(p_project uuid) returns table(owner_name text, union_id text, open_id text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform need_perm('secret.manage');
  return query
    select u.name, u.feishu_union_id, u.feishu_open_id
    from project p join app_user u on u.id = p.owner_id
    where p.id = p_project;
end $$;
