-- 指南：已同步（集群同步新单铃声，不涉及指南参数）
-- 集群同步程序的新单通知（#268）：中台留一行「铃声」，白皇后每 30 秒读一次；
-- 时间一变就立刻快查、读停用单和账号申请，不必只等 5 分钟轮询。
-- 只在新东西进来时响：停用单办结（status 变成 done/failed）、同步程序自己上报用量和用户清单都不触发。

create table if not exists cluster_wakeup (
  id   int primary key default 1 check (id = 1),
  at   timestamptz not null default now(),
  note text not null default ''
);
insert into cluster_wakeup (id) values (1) on conflict (id) do nothing;
select seal('cluster_wakeup');

create or replace function cluster_wakeup_touch() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  update cluster_wakeup
     set at = now(),
         note = left(coalesce(tg_table_name, '') || ':' || coalesce(tg_op, ''), 60)
   where id = 1;
  return null;
end $$;

-- 停用单：新单进来时响；办结（done/failed）不响，免得同步程序自己叫醒自己
drop trigger if exists cluster_wakeup on cluster_close;
create trigger cluster_wakeup after insert or update on cluster_close
  for each row when (new.status = 'open') execute function cluster_wakeup_touch();

-- 开通账号申请：新申请时响
drop trigger if exists cluster_wakeup on cluster_request;
create trigger cluster_wakeup after insert on cluster_request
  for each row execute function cluster_wakeup_touch();

-- 研究单元名单进出、换得的卡时：都会改变集群上要设的名单和额度
drop trigger if exists cluster_wakeup on project_member;
create trigger cluster_wakeup after insert or update or delete on project_member
  for each row execute function cluster_wakeup_touch();

drop trigger if exists cluster_wakeup on compute_grant;
create trigger cluster_wakeup after insert or update or delete on compute_grant
  for each row execute function cluster_wakeup_touch();

create or replace view api.cluster_wakeup as
  select id, at, note from cluster_wakeup
  where has_perm('cluster.sync') or has_perm('read.resource');
grant select on api.cluster_wakeup to app_api;
