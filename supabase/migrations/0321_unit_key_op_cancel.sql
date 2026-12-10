-- 0321：key 操作可以撤回；对账暂停时服务端不再接受保存 key
--
-- 评审（#245）提的两条：
--   1. 红皇后一直不办结，这个单元的 key 操作会一直挂在 open，唯一索引挡住新的操作。
--      补一个 cancel_unit_key_op（secret.manage），资源岗可以把待执行的操作撤回。
--   2. 对账暂停时，浏览器里的保存和 MCP 的 set_unit_key 只靠界面隐藏按钮、红皇后读 paused 跳过，
--      服务端没拦。这里在 set_secret 里拦：暂停期间只允许清除 key，不允许保存新的。
--
-- 撤回「删除 key」的操作不会自动恢复对账：删除时中台已经清掉 key，要重建得点「恢复对账」。

create or replace function cancel_unit_key_op(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o unit_key_op; p project;
begin
  perform need_perm('secret.manage');
  select * into o from unit_key_op where id = p_id and status = 'open';
  if not found then raise exception '没有这项待办的 key 操作，可能已经办结或撤回'; end if;
  select * into p from project where id = o.project_id;
  update unit_key_op set status = 'cancelled', done_by = app_uid(), done_at = now(),
    result = left(case when o.op = 'delete' then '资源岗撤回；对账仍暂停，要恢复请点「恢复对账」' else '资源岗撤回' end, 300)
  where id = p_id;
  if o.created_by is not null and o.created_by <> app_uid() then
    perform notify_user(o.created_by, format('研究单元「%s」的 key 操作（%s）已被资源岗撤回，不会再执行。',
      coalesce(p.name, '研究单元'), case when o.op = 'create' then '新建 key' else '删除 key' end));
  end if;
end $$;

-- 暂停对账期间不许保存 key（清除仍可）。MCP 的 set_unit_key 最终也走这里，一并拦住。
create or replace function public.set_secret(p_kind text, p_id uuid, p_cipher text, p_hint text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare un project; fresh boolean;
begin
  perform need_perm('secret.manage');
  if p_kind = 'resource' then
    if not exists (select 1 from resource where id = p_id) then raise exception '资源不存在'; end if;
  elsif p_kind = 'allocation' then
    if not exists (select 1 from resource_allocation where id = p_id and returned_on is null) then raise exception '分配记录不存在或已经收回'; end if;
  elsif p_kind = 'unit' then
    select * into un from project where id = p_id;
    if not found or un.layer <> 'paper' or not un.active or un.proposed then raise exception '研究单元不存在或未成立'; end if;
    if p_cipher is not null and p_cipher <> '' and exists (select 1 from unit_key_off where project_id = p_id) then
      raise exception '这个研究单元的对账已暂停（key 已删除），先点「恢复对账」再保存 key';
    end if;
  else raise exception '无效对象';
  end if;
  if p_cipher is null or p_cipher = '' then
    delete from secret where owner_kind = p_kind and owner_id = p_id;
    return;
  end if;
  if p_cipher !~ '^v1\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+$' then raise exception '密钥未经加密，拒绝保存'; end if;
  if length(p_hint) > 40 then raise exception '掩码过长'; end if;
  fresh := not exists (select 1 from secret where owner_kind = p_kind and owner_id = p_id);
  insert into secret (owner_kind, owner_id, cipher, hint, set_by) values (p_kind, p_id, p_cipher, p_hint, app_uid())
  on conflict (owner_kind, owner_id) do update set cipher = excluded.cipher, hint = excluded.hint, set_by = excluded.set_by, set_at = now();
  if p_kind = 'unit' then
    delete from unit_key_due where project_id = p_id;
    perform notify_user(x.u, format('研究单元「%s」的 API key %s，名单内成员在研究单元页「池子与成果 › 名义币」取用，每次取用均有记录', un.name, case when fresh then '已发放' else '已更换，旧 key 作废' end))
    from (select un.owner_id as u where un.owner_id is not null
          union select m.user_id from project_member m where m.project_id = p_id and m.left_on is null) x;
  end if;
end $function$;

select expose('cancel_unit_key_op(uuid)');
