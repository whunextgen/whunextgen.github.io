-- 0705 停滞不再暂停兑换、GPU 和 API（中心负责人 2026-12-23 定，取代 0637）
--   新开关 stall_pause_on（规则参数，默认关）。关着时：四个兑换函数不再因停滞拦下；unit_pause_sync 视各研究单元为不需暂停，
--   已暂停的下一轮（本迁移末尾先跑一次）解除：集群名单重新挂上 QOS，登记调额度单把 key 上限改回累计额度。
--   停滞的判定、记录和终止不受影响。
-- 指南：已同步（web/src/guide.tsx、docs/manual/unit-owner.md、docs/cluster-sync.md、docs/api-key-sync.md）
insert into path_param (key, value) values ('stall_pause_on', 'false') on conflict (key) do update set value = excluded.value;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('stall_pause_on', '研究单元', '停滞时暂停资源', 'bool', null, null, false, 'false',
   '打开后，停滞的研究单元不能兑换，GPU 和 API 暂停使用；关着时停滞不影响兑换和资源使用', 41)
on conflict (key) do nothing;

create or replace function stall_pause_on() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::boolean from path_param where key = 'stall_pause_on'), false)
$$;
revoke execute on function stall_pause_on() from public;

do $$
declare f text; d text; x text;
begin
  foreach f in array array['public.buy_compute(uuid,numeric)', 'public.buy_compute_real(uuid,numeric)', 'public.buy_api_quota(uuid,numeric)', 'public.buy_api_quota_real(uuid,numeric)'] loop
    d := pg_get_functiondef(f::regprocedure);
    x := replace(d, $q$if unit_stall(p_project) <> 'active' then$q$, $q$if stall_pause_on() and unit_stall(p_project) <> 'active' then$q$);
    if x = d then raise exception '% 里找不到停滞的拦截', f; end if;
    execute x;
  end loop;
  d := pg_get_functiondef('public.unit_pause_sync()'::regprocedure);
  x := replace(d, 'st := unit_stall(r.id);', $q$st := case when stall_pause_on() then unit_stall(r.id) else 'active' end;$q$);
  if x = d then raise exception 'unit_pause_sync 里找不到停滞的判定'; end if;
  d := x;
  x := replace(d, '研究单元恢复有推进，key 上限改回累计额度', '解除暂停，key 上限改回累计额度');
  if x = d then raise exception 'unit_pause_sync 里调额度单的说法没有改上'; end if;
  d := x;
  x := replace(d, '」不再停滞：GPU', '」的资源暂停已解除：GPU');
  if x = d then raise exception 'unit_pause_sync 里私信的说法没有改上'; end if;
  execute x;
end $$;

select unit_pause_sync();
