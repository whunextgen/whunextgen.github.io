# 正则与 API 对账机器人（红皇后）的接口

中台只记账：研究单元用名义币或实际币换得多少 API 额度、哪个研究单元的 key 该建该删该改额度、平台上这个账户还剩多少钱。建 key、设额度上限、作废 key 由对账机器人在平台上办理，办完报回结果。

## 接入

- 地址：中台的 `/mcp`（MCP，HTTP），用访问令牌认证。
- 令牌由对账机器人使用人本人在中台「智能体接入」页建立，须为可写令牌。
- 使用人须被授予「保存和更换密钥」（权限 `secret.manage`）：资源管理员、财务岗、中心负责人本身都有。机器人的全部读写都按这一项判断。
- 用 `read_view` 读视图，`call_action` 调操作；`list_actions` 可查参数。
- 发出去的飞书消息一律走中台（`set_unit_key` 返回负责人的飞书编号），不要直接调飞书接口。

## 读

`read_view`，`view: "unit_key_op"`：key 操作单，`status = open` 的是待办的。

| 列 | 含义 |
|---|---|
| id | 操作单编号（UUID），办完结时用它 |
| project_id、project_code、project_name | 研究单元 |
| op | `create` 新建 key、`delete` 删除 key、`quota` 调 key 的额度上限 |
| status | `open` 待办、`done` 已办结、`failed` 没办成、`cancelled` 已撤回 |
| key_id | 平台上这把 key 的编号。删除单是删掉的那把；调额度单是登记时的那把 |
| current_key_id | 中台现在登记的这把 key 的编号。换过 key 的，以这一列为准；`create` 在建好之前为空 |
| api_quota | 这个研究单元的累计额度，就是平台上 key 的上限，按 `api_unit` 计价 |
| api_unit、resource_id、resource_name | 额度的计价单位（如 元、美元）和 key 所在的接口资源 |
| key_tail、note、created_by_name、created_at | 尾号、发起说明、发起人、时间 |
| done_at、result | 办结时间和结果 |
| paused | 这个研究单元的对账已暂停：不再登记新的 key 操作，`create`、`quota` 都不办 |
| paused_stalled | 研究单元停滞，API 暂停：这时 `api_quota` 为 0.01（见下「停滞暂停」） |
| quota_total | 这个研究单元真实的累计额度（不受停滞暂停影响），只供核对和显示 |

`read_view`，`view: "unit_api_key"`：每个研究单元的累计额度、有没有 key、是否暂停对账。

### 停滞暂停

研究单元停滞（已结束的一期没有达到「有推进」：双周表、Aldine 提交、专题会讨论三项）的，中台每小时判定一次：`unit_key_op` 里这个研究单元的 `api_quota` 返回 0.01，并登记一张 `quota` 单（已有未办的不重复登记，单子上读到的 `api_quota` 是实时值）。机器人照常办 `quota`，把 key 上限改成 0.01，低于已用，key 就用不了。研究单元恢复有推进后，中台再登记一张 `quota` 单，`api_quota` 回到真实累计额度，照常改回即可。

**办成的标准是平台上的上限真的改了（0675）。** 机器人须做到：

1. 先在平台上改 `current_key_id`（没有就用 `key_id`）这把 key 的上限，再从平台读回这把 key 现在的上限；读回的数等于 `api_quota` 才报 `ok: true`，并把读回的数填进 `applied`。
2. 找不到这把 key、没有 key 编号、对账被跳过、平台报错的，一律报 `ok: false` 写明原因。中台登记着 key（`key_tail` 或 `current_key_id` 不为空，或 `unit_api_key` 的 `has_key` 为真）而机器人自己的记录里没有的，按没办成报，不能报「没有 key，已办结」。
3. 没有 `current_key_id` 的，用 `key_tail` 在平台上找到这把 key，确认后调 `set_unit_key_id` 补登编号，再办这张单。尾号对上不止一把的，报 `ok: false`，由资源岗补登。
4. 同一个研究单元失败后，中台下一个整点会重新登记一张新单（至多 `stop_retry_max` 次，默认 3），照常办即可。

中台一侧的核对：报 `ok: true` 但 `note` 是「没有 key」而中台登记着 key 的，或停滞期间 `applied` 高于 0.01 的，按没办成记，并重试；重试用完，或单子超过 `stop_key_hours` 小时（默认 6）没人办的，提醒资源岗并进待办。

这不同于 `paused`（资源岗的「暂停对账」，`unit_key_off`）：停滞暂停不删 key，也不停对账。`unit_api_key` 也有 `paused_stalled`、`quota_total` 两列，其 `api_quota` 仍是真实累计额度。

`read_view`，`view: "resource"`：接口资源。`kind = "api"` 的是接口额度，`unit_key` 那项就是研究单元 key 所在的平台账户；`unit`、`currency` 是计价单位和币种，`balance`、`balance_on` 是上一次回写的余额和日期。

`read_view`，`view: "sync_heartbeat"`：自己和集群同步程序最近一次回音的时间。

## 写

`call_action`，`action: "report_resource_balance"`，参数 `resource`（接口资源的 UUID）、`balance`（平台上这个账户的余额，不小于 0，最多两位小数）、`on`（截止日期，不填为当天，按北京时间）。

- 每天报一次；当天取不到就跳过，页面上仍是上一次回写的数。
- 只有接口资源有平台余额，资产不记。日期不能在今天以后。

`call_action`，`action: "set_unit_key"`，参数 `project`、`key`（新建出来的完整 key）、`key_id`（平台上的 key 编号）、`hint`（选填）。

- 中台用加密口令把 key 封好再存，数据库不接触明文；存回即办结这个单元待办的 `create`，并通知负责人和名单内成员。返回负责人的 `union_id` / `open_id`，用它把新 key 私下发给负责人。
- 暂停对账的研究单元不收新 key，先在中台「恢复对账」。

`call_action`，`action: "set_unit_key_id"`，参数 `project`、`key_id`：只登记平台上的 key 编号（换 key 时用）。

`call_action`，`action: "finish_unit_key_op"`，参数 `id`、`ok`（true / false）、`note`（没办成时写明原因）、`applied`（调额度单填：从平台读回的这把 key 现在的上限，数字，按 `api_unit` 计价；选填，旧程序不填照收）。

- 办成就报 `ok: true`；办不成的报 `ok: false` 写原因，中台回告发起人和负责人，并提醒资源岗、进资源岗待办。

`call_action`，`action: "sync_heartbeat"`，参数 `name`（固定 `apikey`）、`note`（选填，如「第 12 轮」）。

- 每一轮都要报，没有待办的轮次也报。超过 24 小时（参数 `sync_stale_hours`）没有回音的，中台提醒资源岗并进待办。
- 经 `/mcp` 办成的 `set_unit_key`、`finish_unit_key_op`、`report_resource_balance` 中台自己记一次心跳，不必再单独报。

## 每轮做什么

一轮按这个顺序，先办事再回写余额：

1. 读 `unit_key_op` 里 `status = open` 的单子，逐条办理：
   - `create`：按 `api_quota` 在平台上建一把 key，额度设成这个数（`api_unit` 计价），调 `set_unit_key` 存进中台并登记 `key_id`，再 `finish_unit_key_op(id, true)`；把 key 私下发给负责人。这个单元已经有 key 的，不重复建，报 `ok: false` 写明原因。
   - `quota`：把 `current_key_id`（没有就用 `key_id`）这把 key 的上限改成 `api_quota`，报办结。上报的额度就是累计额度，不是这一次加了多少。
   - `delete`：按 `key_id` 在平台上作废这把 key，报办结。中台在登记时已清掉存的 key、暂停这个单元的对账。
2. 读 `resource` 里 `kind = "api"` 的资源，逐个读平台上的账户余额，调 `report_resource_balance` 回写。
3. 报一次心跳 `sync_heartbeat("apikey", …)`。

办不成的都要报 `ok: false` 并写清原因，不要留着重试；停滞暂停、恢复的调额度单由中台每小时重新登记，其余的研究单元负责人改了再换，中台会重新登记。同一个研究单元同时只有一项未办完的新建或删除，调额度上限另算，所以一轮里这两类各至多一条。

每一轮都要能重复执行：上一次已经办好、只是没来得及报回的，再读一次操作单会发现它仍是 `open`（`set_unit_key` 已经存过的 key 会办结 `create`），按上面的办法报一次即可，不要重复建 key。
