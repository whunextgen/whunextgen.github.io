# 正则与 GPU 集群的同步

0808 起正则有自己的同步程序：在集群登录节点上跑，每分钟来取一次单、办完报回。正则不连集群，也不存集群的口令和私钥。「资源 › 集群」的「自动同步」一栏由中心负责人选方式。

| 方式 | 谁来办 | 外部程序 |
|---|---|---|
| 关（默认） | 外部程序，按本页后半的接口 | 照常 |
| 试看 | 外部程序；正则的程序只读集群，报回会怎么办 | 照常 |
| 开 | 正则的程序 | `report_cluster_nodes`、`report_cluster_users`、`report_cluster_usage`、`ack_cluster_quota`、`finish_cluster_request`、`finish_cluster_close`、`sync_heartbeat`（`cluster`）经访问令牌来的一律不收，返回原因。网页上人工核对、办结照常 |

## 正则自己的同步程序

程序、安装、验收、切换和退回的命令在 `deploy/cluster/`（先看 `README.md`），表和函数在 `supabase/migrations/0808_cluster_sync.sql`，接口在 `worker/src/index.ts` 的 `clusterRoute`。

- **两把锁**：正则的方式是「开」，并且集群本机配置 `local_enable_write = yes`，才改集群。少一把就只读，按试看报回。
- **令牌**：范围 `cluster`，只有中心负责人在网页上能建，只能调下面两个接口，不能读视图、不能调 MCP。停用后立即失效；持有人不再是中心负责人的也失效。
- **开通账号**：默认要有资源发放权限的人在「自动同步」一栏点「同意开通」，才进取单；中心负责人可以改成自动。不另设待办。

### 取单 `POST /api/cluster/take`

请求 `{"write": true}`，说明本机允不允许改动。返回 `{"result": …}`；方式是「关」时只有 `{"mode": "off"}`。

| 字段 | 含义 |
|---|---|
| mode | `shadow` 或 `on` |
| period、prev、period_at、now | 本期和上期的第一天，本期开始和现在的时间（秒） |
| units | 每个研究单元：`id`、`qos`、`active`、`minutes`（总额度，分钟）、`cap`（同时占用上限）、`used`（累计已用卡时）、`used_cur`、`used_prev`、`users`（应当挂上的用户名）。结束不久的也给，`active` 为假、`users` 为空 |
| keep | 要保留的用户名，`ok` 是已核对 |
| requests、closes | 同意开通的申请（用户名、公钥），停用单 |

单子里没有姓名、邮箱、研究单元的编号和名称。

### 报回 `POST /api/cluster/report`

`mode`、`write`、`full`（这一轮各步都跑过），加上 `nodes`、`users`、`usage`、`acks`、`requests`、`closes`（格式同后半的各个操作），以及给人看的 `plan`（准备做的）、`done`（做过的）、`items`（对不上的）、`errors`、`counts`。正则的方式是「开」、报回也写明动了手的，才写业务数据；试看的只存给人看的那几项。各段分开办，一段不合格不牵连别的。同样的内容再报不重复记，也不重复通知。

### 一轮的顺序

1. 节点：每小时整份报一次。
2. 开通申请：调 root 助手建 Linux 账号、写公钥，再加进 Slurm 账户。已有的账号从不改动。
3. 用户：不在 `keep` 里的移出账户，还有作业的先整个不动；已核对而不在账户里的加回来；每 5 分钟报一次清单。Linux 账号和数据从不删除。
4. 用量：每 5 分钟报一次本期累计，换期后把上一期再报一次定稿。没读到的不当作 0，比已报回的少的不覆盖。
5. 额度：总额度是换得减过期，能升也能降。只在数变了时改，从不清计数。
6. 名单：先加、再改默认、最后撤。默认 QOS 现在是 `unit_*`、`no_gpu`、`normal` 或空的才会改，别的程序设的（如临时额度）不动，列出来。只动 `unit_*` 的 QOS。

每个写操作之后回读，对上了才算办成。

### 什么时候停手

| 情况 | 停哪里 |
|---|---|
| 取单失败，单子不全，研究单元或保留名单是空的，两边时间差 5 分钟以上 | 整轮 |
| 命令出错，或该有内容却是空的 | 用到它的那一步 |
| 一次要移除的人、或要撤下的名单超过两成且超过 3 个 | 那一步，核对后加 `--allow-mass-remove` 放行一次 |
| 集群计数和正则的已用相差超过 1 卡时且超过 2%；计数是 0 而已有用量；QOS 不见了；没有 `NoDecay`；读不到计数；要降到已用以下 | 那个研究单元的额度和名单 |

在用的卡还没记进计数的部分，按在用卡数放宽约 10 分钟。

总额度降到计数以下、或者卡时用完时，Slurm 可能停掉这个 QOS 下在跑的作业（官方文档对 QOS 的 `GrpTRESMins` 是这样写的），不是程序取消的。

### 过期的卡时

卡时按天扣：某一天用的，只从那天还有效的各笔里按先买先扣。一笔过期后，剩下的作废，总额度随之降下来，以后再用的不会去抵已经作废的。每天的累计记在 `cluster_usage_day`。

# 外部同步程序的接口

以下用于「关」和「试看」。算法和规矩两边相同。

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
| paused | 停滞已取消，恒为 `false`，留着给旧程序用 |

`read_view`，`view: "cluster_usage"`：已报回的各期用量明细。期次两周一期，自 2026-11-23 起：2026-11-23、2026-12-07、……

`read_view`，`view: "cluster_account"`：成员登记的集群用户名。集群同步的使用人看得到全部，成员本人只看得到自己的。

| 列 | 含义 |
|---|---|
| user_id、user_name | 中台成员 |
| username | 登记的集群用户名（已转小写） |
| status | `pending` 待核对、`ok` 已核对、`bad` 未通过 |
| note | 未通过的原因 |
| set_at、checked_at | 登记时间、核对时间 |
| source | `self` 本人登记、`auto` 按用户清单自动对应、`request` 申请开通 |

`read_view`，`view: "cluster_keep"`：集群上要保留的账号，供同步用户那一步比对。只有集群同步的使用人看得到。

| 列 | 含义 |
|---|---|
| user_id、user_name | 中台成员 |
| username | 要保留的集群用户名（已转小写） |
| status | `pending` 待核对、`ok` 已核对 |
| set_at、checked_at | 登记时间、核对时间 |

`pending` 的只保留账号，不挂任何研究单元的 QOS；`bad`（核对未通过）和已停用的成员不在名单里。

`read_view`，`view: "cluster_request"`：成员申请开通的集群账号。集群同步的使用人看得到全部，成员本人只看得到自己的。

| 列 | 含义 |
|---|---|
| id | 申请编号（UUID），报回时用它 |
| user_id、user_name | 申请人 |
| username | 想用的用户名（已转小写，已查过不与集群上的用户、他人的登记重名） |
| ssh_key | SSH 公钥，只有「类型 密钥」两段（`ssh-ed25519 …` 或 `ssh-rsa …`，备注已去掉），写进新账号的 `~/.ssh/authorized_keys` |
| status | `open` 待开通、`done` 已开通、`failed` 没开通、`cancelled` 本人撤回 |
| note、created_at、done_at | 没开通的原因、申请时间、办结时间 |

`read_view`，`view: "cluster_topic"`：按课题汇总下属研究单元的 granted_hours、used_hours、left_hours、expired_hours。

`read_view`，`view: "cluster_node"`：最近一次上报的节点清单，`usable` 由 `state` 推出。

## 写

`call_action`，`action: "report_cluster_nodes"`，参数 `nodes`：全部节点的数组，每项 `{"name", "partitions", "gpu_model", "gpus", "state"}`。

- 整份覆盖：清单里没有的节点从中台删掉；有一项不合格的，整份不生效。每天报一次。
- `name` 为节点名；`partitions` 为所在分区名的数组；`gpu_model` 为卡型，如 `A800`；`gpus` 为这台节点的 GPU 卡数（0–64）；`state` 照抄 Slurm 的节点状态，如 `IDLE`、`MIXED`、`ALLOCATED`、`DOWN+DRAIN`。
- 状态里含 DOWN、DRAIN、FAIL、MAINT、UNKNOWN、NOT_RESPONDING、POWER、REBOOT、INVAL、FUTURE 的算不可用，其余算可用。

`read_view` 的 `cluster_binding_member` 返回可导入的在用成员 ID 和姓名，仅有集群同步权限的使用人可见。

`call_action` 的 `import_cluster_bindings` 接收 `bindings`（每项为 `{user_id, username}`）和 `apply`（默认 `false`）。
集群管理员核对归属，集群侧查询 Slurm 关联后，再把确认的成员 ID 和用户名交给接口。先预览，确认后以 `apply: true` 写入。
清单中重复的成员或用户名、仍有待开通申请、已经绑定给他人或与当前有效登记冲突，都会使整批失败。相同的已核对绑定可重复提交。
该操作只处理传入的绑定。登记来源为 `admin`；无需收集邮箱或上报整份用户清单。

`call_action`，`action: "report_cluster_users"`，参数 `users`：集群上全部用户的数组，每项 `{"username", "assoc", "name", "email"}`。

- 整份覆盖，集群一侧每 5 分钟报一次。清单只含集群默认 Slurm 账户（`clain`）下有关联的用户：中台的名单要和这个账户下的用户一一对应，账户外的用户不归中台管，不用报。
- `username` 为登录用户名；`assoc` 为这个用户在 Slurm 里有没有账户关联（`sacctmgr show assoc` 查得到）；`email` 为这个用户登记的邮箱，中台只用来对应、不存；`name` 不用于对应（姓名会重名，也不可靠），不必报。
- 对应只认邮箱：与中台成员的飞书企业邮箱（不分大小写）一致才算。
  - **邮箱要取集群管理员维护的登记，不要取用户自己能改的字段**（如 `chfn` 可改的 GECOS）：否则任何用户改个邮箱就能把别人的额度挂到自己账号上。取不到可靠邮箱的用户不报 `email`，由本人登记、集群管理员核对。
  - 清单里两个用户登记了同一个邮箱的，两个都不对应。
- 中台据此自动办三件事：
  1. 待核对的（本人登记的）登记：用户名在清单里、有关联、邮箱就是本人的，自动通过；邮箱属于另一位成员的，改为未通过并通知本人；没有邮箱可对的，留着待 `check_cluster_account` 逐个核对；
  2. 已通过的，用户名不在清单里或没了关联的，改为未通过并通知本人；
  3. 还没被认领、有关联的集群用户，邮箱对上一位还没有有效登记的成员的，记为自动对应（`source = auto`）并通知本人；该成员待开通的申请随即作废。
- 对错了怎么办：成员本人改走或撤销、或管理员用 `check_cluster_account` 按未通过退回自动对应的登记，中台记下这一对（成员、用户名），以后不再自动对回，用户名随即让出；本人明确登记同一个用户名不受影响。邮箱本身错了的，要集群管理员在集群上改正。
- 一次要让一半以上（且超过 5 个）已核对的用户失效的，视为读漏，整份不生效。
- 返回各类人数：`users`、`verified`、`revoked`、`matched`。
- 用户名出现在清单里**不**视同申请已开通，申请只由 `finish_cluster_request` 办结。

`call_action`，`action: "finish_cluster_request"`，参数 `id`、`ok`（true / false）、`note`（没开通时必填）。建好账号后报 `ok: true`，中台把用户名登记为已核对并通知本人；建不了的报 `ok: false` 写明原因，本人可改正后重新申请。

`call_action`，`action: "check_cluster_account"`，参数 `user`（UUID）、`username`（读到的用户名）、`ok`（true / false）、`note`（未通过时必填）。

- 核对 `cluster_account` 里 `pending` 的登记：在 Slurm 里有这个用户的账户关联才算通过。`username` 要和读到的一致，本人在这之间改过的，这次核对不算，重新读取再核对。
- 结果有变化时，中台在飞书通知本人；每天复核结果不变的，不重复通知。
- 被别人误登的：按未通过核对、写明原因，用户名随即让出，真正的本人可以再登记。

`call_action`，`action: "report_cluster_usage"`，参数 `project`（UUID）、`period`（该期第一天，如 2026-11-23）、`hours`（该期已用卡时）。同一研究单元同一期再报即覆盖；集群一侧每 5 分钟报一次本期累计。

`call_action`，`action: "ack_cluster_quota"`，参数 `project`、`hours`（集群上这个 QOS 的总额度卡时，即 `GrpTRESMins` ÷ 60）、`ok`（true / false）、`note`（失败原因等，选填）。每次在 Slurm 上改了额度后报一次。

成员本人登记用户名用的是 `set_cluster_account`（参数 `username`，留空即撤销），申请账号用的是 `request_cluster_account`（参数 `username`、`ssh_key`），撤回用 `cancel_cluster_request`，在「我的待办」的「集群账号」一栏和研究单元页「GPU 卡时」里都能办理，集群一侧不用调。还没有研究单元的成员也能登记，登记的账号按 `cluster_keep` 保留到研究单元成立。用户清单上报过之后，本人登记集群上没有的用户名不收；集群上登记的邮箱属于另一位成员的不收；集群上有、有关联且邮箱就是本人的当即通过，其余待核对。

## 集群一侧做什么

各项的频率：

| 事项 | 频率 |
|---|---|
| 1 上报节点 | 至少每天一次 |
| 2 开通申请 | 沿用原做法，本次不变 |
| 3 同步用户 | 每 5 分钟整份报一次 |
| 4 报用量 | 每 5 分钟报一次本期累计（也可在作业结束时再报一次） |
| 5 设额度和名单 | 每分钟读一次 `cluster_quota`，有变化立即改并回执 |
| 6 新单通知 | 白皇后每 30 秒读一次 `cluster_wakeup`，时间变了就立刻快查、读停用单和账号申请 |

一轮里按这个顺序，先报用量再比对额度，两边的已用量才对得上：

1. 上报节点：读 Slurm 的节点清单，整份调 `report_cluster_nodes`。
2. 开通申请：读 `cluster_request` 里 `open` 的，逐个建账号：
   - 建 Linux 用户（不设密码，`passwd -l` 锁住口令登录），把 `ssh_key` 写进 `~/.ssh/authorized_keys`（权限 600，目录 700）。`username`、`ssh_key` 是申请人填的内容，已按格式校验，但仍要当作不可信输入：用参数传递、不要拼进 shell 命令字符串；
   - 在 Slurm 里加用户（`sacctmgr -i add user <username> account=<集群的默认账户>`），研究单元的 QOS 由第 5 步挂上；默认账户按集群现有做法定，写在集群一侧的脚本配置里，中台不存；
   - 建好调 `finish_cluster_request`（`ok: true`）；建不了（如用户名与系统用户冲突）报 `ok: false` 写明原因；
   - 要能重复执行：上一次建好了但没报回的，用户已存在且 `authorized_keys` 里就是这把公钥的，直接报 `ok: true`；用户已存在但不是这把公钥的，报 `ok: false`（用户名被占用），不要覆盖已有账号。
3. 同步用户：读集群默认账户（`clain`）下有关联的用户（`sacctmgr -n -P show assoc where account=clain format=user`）及其登记的邮箱，整份调 `report_cluster_users`。读不到关联清单、读空、或比上次骤减一半以上时整步跳过，免得误判。这一步取代原来逐个调 `check_cluster_account` 的核对；没有邮箱可对的待核对登记，仍由集群管理员用 `check_cluster_account` 逐个人工核对（核对账号确属本人）。
   - **以中台为准**：`clain` 账户下要保留的用户，以中台 `cluster_keep` 为准（见上）。用 `read_view` 读 `cluster_keep`，`username` 在这个名单里的（在用成员登记了，待核对或已核对）都保留，其余从 `clain` 账户下移除关联。其他账户下的用户不归中台管，不要动。
   - 待核对（`pending`）的只是账号还没核对，先保留账号、不挂任何研究单元的 QOS，也就不能提交 GPU 作业；集群管理员用 `check_cluster_account` 核对，没通过的（`bad`）下一次同步就移除。成员还没加入研究单元时登记的账号也在这个名单里。
   - 对不上的，从 `clain` 账户下移除关联（`sacctmgr remove user <name> account=clain`），Linux 账号和家目录数据先不动。第一次移除的名单已由中心负责人审阅；之后对不上的直接移除，不再逐个报名单。中台里停用的成员，下一次同步就移除。
   - 中台里已核对、还不在 `clain` 账户下的，加进来，再挂上所在研究单元的 QOS。
   - 新账号只走中台的「申请开通」，集群一侧不再单独开。
   - 有作业在跑或排队的账号，等作业结束再摘关联，不取消作业。
4. 报用量：每个研究单元按 QOS 算本期已用的 GPU 卡时，调 `report_cluster_usage`（同期覆盖，报的是本期累计）。
   - 算法：`sacct -a -X -n -P --qos=<qos> -S <本期第一天> -E now --truncate -o JobID,AllocTRES,ElapsedRaw`，每个作业取 `AllocTRES` 里的 `gres/gpu=N`，卡时 = N × ElapsedRaw ÷ 3600，求和。`--truncate` 把跨期的作业截在期内，在跑的作业算到此刻为止。
   - 跨期后的第一次同步，把上一期再报一次定稿（`-S <上期第一天> -E <本期第一天>`），补上上一期最后一天的用量。
5. 设额度：再读一次 `cluster_quota`，每个研究单元一个共享 QOS（名称取 `qos` 列）。做法和集群现有的临时额度（burst）一致，只是按研究单元、不按人：
   - 总额度：`GrpTRESMins=gres/gpu=<(granted_hours − expired_hours) × 60>`，即累计换得减去已过期作废的卡时。
     - 设 `Flags=NoDecay`，这个 QOS 的用量计数从建立起一直累加，不随优先级衰减，也不清零。
     - 新换了卡时就把总额度往上加，有一笔过期就往下减，其余时候不用动。
   - 并发上限：`GrpTRES=gres/gpu=<gpu_cap>`。名单内各人合计同时最多占用这么多张卡，超出的作业排队。
   - 名单：
     - 把这个 QOS 加进 `cluster_users` 里各账号的允许 QOS（`QOS+=`），加在他们所用的账户下；
     - 不在名单里的撤下（`QOS-=`）；
     - 默认 QOS：只属于一个研究单元的账号，把这个 QOS 设为它在 `clain` 账户下的默认 QOS（`DefaultQOS`）；属于多个研究单元的账号默认 QOS 留空，提交时必须用 `--qos=<qos>` 指定。
     - 没有可用研究单元 QOS 的账号不能提交作业：`clain` 账户自己的 QOS 列表和默认 QOS 都设为 `no_gpu`（每用户可提交作业数为 0、`Flags=DenyOnLimit` 的占位 QOS），账号自己的 QOS 列表为空时继承它，所以提交会被拒；账号一旦有了研究单元 QOS，就以自己的列表为准。账户的 QOS 列表里不再放 `normal`。
   - 改完调 `ack_cluster_quota` 报回总额度和成败。总额度没变、名单没变的研究单元不用改，也不用报回执。

### 用量和剩余怎么对上

- **中台记账**
  - `used_hours` 是各期报回的用量之和。
  - `left_hours` 是换得的卡时按先买先扣减去用量、再去掉过期的部分。
  - 所以 `granted_hours − expired_hours = used_hours + left_hours`。
- **Slurm 执行**
  - QOS 的总额度是累计换得减已过期，用量计数一直累加。
  - 集群上还能用的 = 总额度 − 计数，和中台的 `left_hours` 是同一个数。用完了作业就排队。
- **两边互不等待**：报用量晚了，只影响中台上显示的已用和剩余。集群照样按自己的计数卡住，不会多用。
- **对账**（随每轮同步做）
  - 报完用量后，QOS 的计数 ÷ 60 应当和中台的 `used_hours` 基本一致，只差最近一次报用量之后新用的部分。计数是 `scontrol -o show assoc_mgr flags=qos` 输出里 `GrpTRESMins` 的 `gres/gpu` 括号内的分钟数。
  - 差得多就说明出了问题，比如有人手动清了计数，或者 QOS 被删掉重建了。要人工查明后再调额度。
- **什么时候生效**
  - 研究单元新换了卡时、有卡时过期、名单有人进出，都在下一次读 `cluster_quota` 时生效，也就是一分钟内。
  - 判断有没有变：`granted_hours`、`expired_hours`、`cluster_users` 和上次执行的不一样，就立即同步这个研究单元。

## 约定

- 卡时按 GPU 计：一张卡用一小时为一卡时，不分卡型、不折算，和 QOS 的 `GrpTRESMins=gres/gpu` 同一口径。
- 额度是固定卡时；同时占用的卡数不超过 `gpu_cap`（默认 16）。用研究单元 QOS 的作业按这个 QOS 计，账户原来的默认 QOS（`normal` 等）的并发上限不作用于这类作业，所以要在研究单元的 QOS 上另设。
- 集群开了按额度预检查（`AccountingStorageEnforce` 含 `safe`）：作业申请的卡数 × 时长超过 QOS 剩余的卡时，作业不会启动。成员提交时要按实际估 `--time`。
- 中台不存集群的地址、主机名以外的配置，也不存任何集群密码或密钥；集群一侧的命令由集群管理员审批后执行。
- 集群一侧先只读核对一个周期（做 1、3、4 步，第 2 步只列出待开通的、不建账号，第 5 步只比对不修改），确认无误后再启用自动开通账号和自动修改额度。
- 中台只存成员的 SSH 公钥，不存也不传任何集群密码；建账号、改 Slurm 的命令由集群管理员审批后执行。
