# 正则与 GPU 集群的同步接口

中台只记账：集群有多少卡、研究单元用名义币换得多少 GPU 卡时、名单内谁的集群账号可以用、集群报回用了多少。QOS 怎么建、怎么限额，由集群一侧在 Slurm 里设置，设好后报回执行结果。

## 接入

- 地址：中台的 `/mcp`（MCP，HTTP），用访问令牌认证。
- 令牌由集群同步脚本的使用人本人在中台「智能体接入」页建立，须为可写令牌。
- 使用人须被授予「集群同步」角色（权限 `cluster.sync`），由中心负责人在「权限管理」授予。中心负责人本身也有这项权限。
- 用 `read_view` 读视图，`call_action` 调操作；`list_actions` 可查参数。

## 读

`read_view`，`view: "cluster_quota"`：每个已成立的研究单元一行。

| 列 | 含义 |
|---|---|
| project_id | 研究单元编号（UUID），报回时用它 |
| project_code、project_name | 研究单元的编号和名称，如 P-10-03 |
| granted_hours | 累计换得的 GPU 卡时 |
| used_hours | 集群已报回的用量合计 |
| left_hours | 剩余：用量按先买先扣，扣掉已过期的部分（每笔买后 8 周内有效，参数 `hours_days`） |
| members | 名单内的人（含负责人）：user_id、name、owner、cluster_user（已核对的集群用户名，没有为 null） |
| last_ack | 最近一次执行回执：hours、ok、note、at |
| expired_hours | 到期没用完、已作废的卡时 |
| next_expiry | 尚未到期的各笔里最早的到期日 |
| qos | 这个研究单元在集群上用的 QOS 名称，由编号推出：P-10-03 → `unit_p_10_03` |
| cluster_users | 名单内已核对的集群用户名（数组），就是应当挂上这个 QOS 的账号 |
| topic_id | 所属课题 |

`read_view`，`view: "cluster_usage"`：已报回的各期用量明细。期次两周一期，自 2026-11-23 起：2026-11-23、2026-12-07、……

`read_view`，`view: "cluster_account"`：成员登记的集群用户名。集群同步的使用人看得到全部，成员本人只看得到自己的。

| 列 | 含义 |
|---|---|
| user_id、user_name | 中台成员 |
| username | 登记的集群用户名（已转小写） |
| status | `pending` 待核对、`ok` 已核对、`bad` 未通过 |
| note | 未通过的原因 |
| set_at、checked_at | 登记时间、核对时间 |

`read_view`，`view: "cluster_topic"`：按课题汇总下属研究单元的 granted_hours、used_hours、left_hours、expired_hours。

`read_view`，`view: "cluster_node"`：最近一次上报的节点清单，`usable` 由 `state` 推出。

## 写

`call_action`，`action: "report_cluster_nodes"`，参数 `nodes`：全部节点的数组，每项 `{"name", "partitions", "gpu_model", "gpus", "state"}`。

- 整份覆盖：清单里没有的节点从中台删掉；有一项不合格的，整份不生效。每天报一次。
- `name` 为节点名；`partitions` 为所在分区名的数组；`gpu_model` 为卡型，如 `A800`；`gpus` 为这台节点的 GPU 卡数（0–64）；`state` 照抄 Slurm 的节点状态，如 `IDLE`、`MIXED`、`ALLOCATED`、`DOWN+DRAIN`。
- 状态里含 DOWN、DRAIN、FAIL、MAINT、UNKNOWN、NOT_RESPONDING、POWER、REBOOT、INVAL、FUTURE 的算不可用，其余算可用。

`call_action`，`action: "check_cluster_account"`，参数 `user`（UUID）、`username`（读到的用户名）、`ok`（true / false）、`note`（未通过时必填）。

- 核对 `cluster_account` 里 `pending` 的登记：账号在集群上存在才算通过。`username` 要和读到的一致，本人在这之间改过的，这次核对不算，重新读取再核对。
- 结果有变化时，中台在飞书通知本人；每天复核结果不变的，不重复通知。
- 被别人误登的：按未通过核对、写明原因，用户名随即让出，真正的本人可以再登记。

`call_action`，`action: "report_cluster_usage"`，参数 `project`（UUID）、`period`（该期第一天，如 2026-11-23）、`hours`（该期已用卡时）。同一研究单元同一期再报即覆盖，可每天报一次本期累计。

`call_action`，`action: "ack_cluster_quota"`，参数 `project`、`hours`（集群上当前执行的额度卡时）、`ok`（true / false）、`note`（失败原因等，选填）。每次在 Slurm 上更新额度后报一次。

成员本人登记用户名用的是 `set_cluster_account`（参数 `username`，留空即撤销），在研究单元页「GPU 卡时」里办理，集群一侧不用调。

## 集群一侧每天做什么

1. 上报节点：读 Slurm 的节点清单，整份调 `report_cluster_nodes`。
2. 核对账号：读 `cluster_account` 里 `pending` 的，逐个查集群上有没有这个用户，调 `check_cluster_account`。
3. 设额度：读 `cluster_quota`，每个研究单元一个 QOS（名称取 `qos` 列）：
   - 额度只限总卡时、不限并发卡数：按 `left_hours` 设 GPU 卡时的硬上限（Slurm 里按分钟计，`Flags=NoDecay`，已用量不随时间衰减）；
   - 把 `cluster_users` 里的账号挂上这个 QOS，不在名单里的撤下；
   - 改完调 `ack_cluster_quota` 报回执行的额度和成败。
4. 报用量：按 QOS 汇总本期已用的 GPU 卡时，调 `report_cluster_usage`。

## 约定

- 卡时按 GPU 计：一张卡用一小时为一卡时。卡型是否折算，由集群一侧在 Slurm 的计费权重里定，报回的是折算后的数。
- 额度是固定卡时，不限并发卡数。
- 中台不存集群的地址、主机名以外的配置，也不存任何集群密码或密钥；集群一侧的命令由集群管理员审批后执行。
- 集群一侧先只读核对一个周期（只做 1、2、4 步，第 3 步只比对不修改），确认无误后再启用自动修改额度。
