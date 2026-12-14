-- 集群账号的保留（议题 #234）：还没有研究单元的成员也能登记集群用户名，登记的账号在集群上保留到核对。
--   问题：登记入口原来只放在研究单元页的「GPU 卡时」里，还没有研究单元的成员无从登记；本人刚登记、待核对的账号，
--         集群一侧按「已核对（ok）」清理，会在集群管理员核对之前就被移除，待核对也就没机会核对。
--   改为：登记不依赖研究单元；集群一侧按 api.cluster_keep 决定保留哪些账号——在用成员登记的（待核对或已核对）都保留。
--         待核对只说明账号还没核对，不挂任何研究单元的 QOS，不能提交 GPU 作业；核对未通过（bad）或成员停用后不再保留。
-- 指南：已同步（web/src/guide.tsx「GPU 卡时」写明「我的待办」里的集群账号一栏、没有研究单元也能先登记；docs/manual 同步）

create or replace view api.cluster_keep as
  select a.user_id, u.name as user_name, a.username, a.status, a.set_at, a.checked_at
  from cluster_account a join app_user u on u.id = a.user_id
  where u.active and a.status <> 'bad' and has_perm('cluster.sync');
grant select on api.cluster_keep to app_api;
