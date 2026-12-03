-- 0287 已分配的接口额度可以调整
--   资产盘点 › 额度台账里，分给个人的接口额度分出去之后只能回写用量或收回，要加额度只能再分一条新的。
--   新增 set_allocation_quota：在用的接口额度可以直接改额度（加或减），看 resource.grant（分发和收回资源），资源管理员、财务岗、中心负责人都能办。
--   规则：只改在用的接口额度；不能低于已回写的已用量；账号设了总配额的，所有在用额度合计不能超过总配额；已停用的资源只能调减。
--   按资源申请分发的额度（request_id 不为空）额度是项目负责人批的、按预算行核过，只能调减，并同步 resource_request.approved_amount；要增加走新的资源申请。
--   调整后通知持有人、项目负责人（按申请分发的）；已发放密钥的，另外提醒有 secret.manage 的人到服务商处同步调整。

create or replace function set_allocation_quota(p_id uuid, p_quota numeric) returns void
language plpgsql security definer set search_path = public as $$
declare a resource_allocation; r resource; out_ numeric; pid uuid; pname text; who uuid; msg text;
begin
  perform need_perm('resource.grant');
  select * into a from resource_allocation where id = p_id for update;
  if not found then raise exception '分配记录不存在'; end if;
  select * into r from resource where id = a.resource_id for update;
  if r.kind <> 'api' then raise exception '只有接口额度能调整额度；资产的数量收回后重新分配'; end if;
  if a.returned_on is not null then raise exception '这条额度已经收回，不能调整，需要的话重新分配'; end if;
  if a.to_date is not null and a.to_date < app_today() then raise exception '这条额度已经到期，不能调整，需要的话重新分配'; end if;
  if p_quota is null or p_quota <= 0 or p_quota <> round(p_quota, 2) then raise exception '额度须大于 0，最多两位小数'; end if;
  if p_quota = a.quota then raise exception '额度没有变化'; end if;
  if a.used is not null and p_quota < a.used then
    raise exception '额度不能低于已回写的已用量 %（调整前先核对服务商账单）', a.used;
  end if;
  -- 按资源申请分发的额度是负责人批的、按预算行核过的：只能调减，要加走新的资源申请
  if a.request_id is not null and p_quota > coalesce(a.quota, 0) then
    raise exception '这条额度是按资源申请分发的，经过项目负责人批示和预算行核对，只能调减；要增加额度请重新提交资源申请';
  end if;
  if not r.active and p_quota > coalesce(a.quota, 0) then raise exception '「%」已停用，只能调减，不能调增', r.name; end if;
  if r.total is not null then
    select coalesce(sum(quota), 0) into out_ from resource_allocation
      where resource_id = r.id and returned_on is null and (to_date is null or to_date >= app_today()) and id <> a.id;
    if out_ + p_quota > r.total then
      raise exception '「%」总配额 %，其他已分出 %，最多还能给这一条 %；总配额不够的先在「充值」登记，或修改总配额', r.name, r.total, out_, r.total - out_;
    end if;
  end if;
  update resource_allocation set quota = p_quota where id = p_id;
  -- 调减后同步申请的批准数量，预算行占用的额度随之释放
  if a.request_id is not null then
    update resource_request set approved_amount = p_quota, updated_at = now() where id = a.request_id;
  end if;
  select q.project_id, pr.name, pr.owner_id into pid, pname, who
    from resource_request q join project pr on pr.id = q.project_id where q.id = a.request_id;
  msg := format('接口额度「%s」已由 %s 调整为 %s %s', r.name, coalesce(trim_scale(a.quota)::text, '未设额度'), trim_scale(p_quota), coalesce(r.unit, ''));
  perform notify_user(a.user_id, '你名下的' || msg);
  if who is not null and who <> a.user_id then
    perform notify_user(who, format('项目「%s」名下的', pname) || msg);
  end if;
  if exists (select 1 from secret where owner_kind = 'allocation' and owner_id = p_id) then
    perform notify_user(u.id, format('「%s」名下的', (select name from app_user where id = a.user_id)) || msg || '，已发放密钥的服务商侧额度请同步调整')
    from app_user u where u.active and user_perm(u.id, 'secret.manage') and u.id is distinct from app_uid();
  end if;
end $$;

select expose('set_allocation_quota(uuid, numeric)');
