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
| gpu_cap | 这个 QOS 同时最多占用的 GPU 卡数（名单内各人合计），代币参数 `gpu_cap`，默认 16 |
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

- 核对 `cluster_account` 里 `pending` 的登记：在 Slurm 里有这个用户的账户关联才算通过。`username` 要和读到的一致，本人在这之间改过的，这次核对不算，重新读取再核对。
- 结果有变化时，中台在飞书通知本人；每天复核结果不变的，不重复通知。
- 被别人误登的：按未通过核对、写明原因，用户名随即让出，真正的本人可以再登记。

`call_action`，`action: "report_cluster_usage"`，参数 `project`（UUID）、`period`（该期第一天，如 2026-11-23）、`hours`（该期已用卡时）。同一研究单元同一期再报即覆盖，可每天报一次本期累计。

`call_action`，`action: "ack_cluster_quota"`，参数 `project`、`hours`（集群上当前执行的额度卡时）、`ok`（true / false）、`note`（失败原因等，选填）。每次在 Slurm 上更新额度后报一次。

成员本人登记用户名用的是 `set_cluster_account`（参数 `username`，留空即撤销），在研究单元页「GPU 卡时」里办理，集群一侧不用调。

## 集群一侧每天做什么

按这个顺序，先报用量再设额度，中台算出的剩余才扣得准：

1. 上报节点：读 Slurm 的节点清单，整份调 `report_cluster_nodes`。
2. 核对账号：读 `cluster_account` 里 `pending` 的，在 Slurm 里有账户关联（`sacctmgr show assoc` 查得到这个用户）的算通过，调 `check_cluster_account`。读不到关联清单时整步跳过，免得误判。
3. 报用量：每个研究单元按 QOS 算本期已用的 GPU 卡时，调 `report_cluster_usage`（同期覆盖，报的是本期累计）。
   - 算法：`sacct -a -X -n -P --qos=<qos> -S <本期第一天> -E now --truncate -o JobID,AllocTRES,ElapsedRaw`，每个作业取 `AllocTRES` 里的 `gres/gpu=N`，卡时 = N × ElapsedRaw ÷ 3600，求和。`--truncate` 把跨期的作业截在期内，在跑的作业算到此刻为止。
   - 跨期后的第一次同步，把上一期再报一次定稿（`-S <上期第一天> -E <本期第一天>`），补上上一期最后一天的用量。
4. 设额度：再读一次 `cluster_quota`（这时的 `left_hours` 已经扣掉刚报的用量），每个研究单元一个共享 QOS（名称取 `qos` 列），做法和集群现有的临时额度（burst）一致，只是按研究单元、不按人：
   - 总卡时：`GrpTRESMins=gres/gpu=<left_hours × 60>`，`Flags=NoDecay`（用量不随优先级衰减）；
   - 并发上限：`GrpTRES=gres/gpu=<gpu_cap>`，名单内各人合计同时最多占用这么多张卡，超出的作业排队；
   - 设好上限后，再把这个 QOS 的历史用量清零（`RawUsage=0`）。先设上限、后清零，两步之间隔得再久也只会少给、不会多给；
   - 把这个 QOS 加进 `cluster_users` 里各账号在其所用账户下的允许 QOS（`QOS+=`），不在名单里的撤下（`QOS-=`）；不改默认 QOS，作业用 `--qos=<qos>` 指定；
   - 改完调 `ack_cluster_quota` 报回执行的额度和成败。额度没变、名单没变的研究单元不用改，也不用报回执。

### 用量和剩余怎么对上

- 中台记账：`used_hours` 是各期报回的用量之和；`left_hours` 是换得的卡时按先买先扣减去用量、再去掉过期的部分。中台不看 Slurm 里的计数。
- Slurm 执行：每次设额度时把 QOS 的计数清零、上限设成中台的剩余。到下一次同步之前，集群上最多再用掉这么多；用完了作业就排队。
- 下一次同步先把这段时间的用量报回中台，中台的剩余随之减少，再按新的剩余设上限、清零。两边每天对齐一次，误差只在一天之内。
- 清零前如果离报用量已经隔了一段时间（比如在等审批），先重报一次用量、按新的剩余重设上限，再清零，否则这段时间的用量会被清掉、不计入中台。
- 研究单元新换了卡时、有卡时过期、名单有人进出，都在下一次同步时生效。要更快，可以在两次日常同步之间加查：`granted_hours`、`cluster_users` 和上次执行的不一样时，按第 3、4 步提前同步这个研究单元。

## 约定

- 卡时按 GPU 计：一张卡用一小时为一卡时，不分卡型、不折算，和 QOS 的 `GrpTRESMins=gres/gpu` 同一口径。
- 额度是固定卡时；同时占用的卡数不超过 `gpu_cap`（默认 16）。用研究单元 QOS 的作业按这个 QOS 计，账户默认 QOS 的并发上限不作用于这类作业，所以要在研究单元的 QOS 上另设。
- 集群开了按额度预检查（`AccountingStorageEnforce` 含 `safe`）：作业申请的卡数 × 时长超过 QOS 剩余的卡时，作业不会启动。成员提交时要按实际估 `--time`。
- 中台不存集群的地址、主机名以外的配置，也不存任何集群密码或密钥；集群一侧的命令由集群管理员审批后执行。
- 集群一侧先只读核对一个周期（只做 1、2、3 步，第 4 步只比对不修改），确认无误后再启用自动修改额度。
