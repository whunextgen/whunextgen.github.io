# 正则搬到中心 NAS：部署与切换手册

正则的数据库已经在中心的 Synology NAS（DS1825+，Container Manager）上：现有项目 **clain-db**（`/homes/clain/docker/clain-db`，Postgres 17，本机 `127.0.0.1:5433`，开了 TLS），线上数据在那里。本文写正则服务（页面、接口、定时任务）怎么也搬到 NAS 上、接到 clain-db：怎么构建、怎么把镜像送上 NAS、数据库账号怎么建、怎么切换、出了问题怎么退回，以及哪些步骤必须由中心负责人本人做。

**本文里所有口令、令牌、地址都是占位符。真实的值只写在 NAS 上的 `secrets.env`（不进仓库）、clain-db 自己的 `secrets/pg_pw`，或由中心负责人本人在 Cloudflare 控制台、wrangler 里设置。**

## 一、搬完之后的样子

```
成员（公网） → clain-finance.pages.dev（Cloudflare Pages，pages/site/_worker.js，不改）
             → finance-portal-api Worker（换成只转发的 worker/src/nas-proxy.ts）
             → Workers VPC 服务 → 隧道 → NAS 本机 8787 端口
成员（中心内网） → http://<NAS 内网 IP>:8787（直接连，不经 Cloudflare）

NAS 上：
  clain-db（现有项目，不改）  Postgres 17，127.0.0.1:5433，TLS；超级用户 postgres 的口令在 clain-db/secrets/pg_pw
  zhengze（新项目，与 clain-nas、aldine、clain-db 互不相干）
    app       正则服务（server/，Hono on Node）：接口 + 页面 + 每 5 分钟的定时任务；host 网络，8787 端口
              以 zhengze_app 连 127.0.0.1:5433（sslmode=require），连上只有 app_api 的权限
              /nas/aldine/… 直接转给本机 127.0.0.1:8090（Aldine），/nas/… 转给 8088（测试页），不再绕隧道
    backup    每晚北京时间 03:30 从 clain-db pg_dump 到单独的共享文件夹 ${ZZ_BACKUP}，留 14 天
    migrate   手动跑的迁移（docker compose --profile tools run --rm migrate），以 postgres 连 clain-db
```

- zhengze 项目**不再自带数据库**：原来 compose 里的 postgres 服务、`postgres/init/01-roles.sh`、`db.env`、从 Supabase 导数据的 `import-supabase.sh` 都撤掉了（clain-db 建库时已经导好数据、建好 anon、authenticated、service_role、app_api 等角色）。
- 业务代码没有改写：`worker/src/index.ts` 里的接口、/api/batch、/mcp、飞书登录、OIDC、定时任务原样在 Node 上跑。自建时用 `PG_POOL_URL`（进程内共用连接池，由 `ZHENGZE_DB_URL` 来）代替 Hyperdrive，用本机 HTTP 转发代替 VPC 绑定。
- 数据库角色：迁移以超级用户 `postgres` 跑（与 Supabase 上的 postgres 同一地位）；正则服务以 `zhengze_app` 登录，连上就只有 `app_api` 的权限，与 Cloudflare 上经 Hyperdrive 以 app_api 连接相同。
- 全部数据库测试在 Postgres 17 上通过（`npm run test:pg17`，CI 里也跑）。

## 二、文件在哪里

| 位置 | 内容 |
|---|---|
| `server/` | 正则服务（Node）。`npm run build` 打成 `server/dist/server.mjs`、`migrate.mjs` |
| `web/` | 前端（TanStack Router + Query，真实路径；旧的 `#/…` 链接自动换成路径） |
| `deploy/nas/Dockerfile` | 镜像（在仓库根目录构建） |
| `deploy/nas/docker-compose.yml` | NAS 上的 zhengze 项目（app、migrate、backup，可选 tunnel；没有数据库） |
| `deploy/nas/.env.example`、`secrets.env.example`、`tunnel.env.example` | 配置模板（只有占位符） |
| `deploy/nas/sql/zhengze-app-role.sql` | 在 clain-db 里建 `zhengze_app` 登录账号（中心负责人本人执行一次） |
| `deploy/nas/backup/backup.sh` | 每晚备份 clain-db |
| `worker/src/nas-proxy.ts`、`worker/wrangler.nas-proxy.toml` | 切换后的公网转发 Worker |

## 三、构建镜像、送上 NAS

DS1825+ 是 x86_64（amd64）。两种做法任选一种。

**做法甲：在开发机上构建，打包传过去**（开发机装有 Docker Desktop 或 OrbStack）

```bash
cd finance-portal                       # 仓库根目录，finance-portal 分支
V=$(node -p "require('./package.json').version")
docker buildx build --platform linux/amd64 -f deploy/nas/Dockerfile -t zhengze-app:$V -t zhengze-app:latest --load .
docker save zhengze-app:$V | gzip > zhengze-app-$V.tar.gz
# 传到 NAS（用 File Station 上传也可以）
scp zhengze-app-$V.tar.gz <NAS 管理员账号>@<NAS 内网 IP>:/volume1/docker/zhengze/images/
```

NAS 上：Container Manager → 映像 → 新增 → 从文件添加，选这个 tar.gz；或 SSH 上去 `sudo docker load -i /volume1/docker/zhengze/images/zhengze-app-$V.tar.gz`，再 `sudo docker tag zhengze-app:$V zhengze-app:latest`。

**做法乙：直接在 NAS 上构建**（SSH 到 NAS，仓库拉到 NAS 上的一个目录）

```bash
cd /volume1/docker/zhengze/src && git pull
sudo docker build -f deploy/nas/Dockerfile -t zhengze-app:$(node -p "require('./package.json').version" 2>/dev/null || echo latest) -t zhengze-app:latest .
```

镜像里只有打包后的服务、前端页面和迁移文件，没有源码、没有密钥。

## 四、第一次部署（还不切换，线上照旧）

1. **建目录和共享文件夹**（中心负责人或 NAS 管理员）
   - `/volume1/docker/zhengze/`（项目、配置），把仓库里 `deploy/nas/` 整个目录的内容复制进去；
   - 单独的共享文件夹 `zhengze-backup`（放 clain-db 的备份；建议开快照或 Hyper Backup 再备一份到别处）。
   - 确认 clain-db 在跑、端口是 5433、TLS 已开：`sudo docker exec clain-db psql -X -U postgres -Atc "show ssl"` 应输出 `on`。
2. **在 clain-db 里建正则服务的登录账号 `zhengze_app`**（**中心负责人本人**，口令本人生成，不经任何人转手）
   ```bash
   cd /volume1/docker/zhengze
   PW=$(openssl rand -hex 32)                  # 十六进制，放进连接地址不用转义
   sudo docker exec -i clain-db psql -X -U postgres -d postgres -v app_pw="$PW" < sql/zhengze-app-role.sql
   echo "$PW"                                  # 抄进下一步 secrets.env 的 ZHENGZE_DB_URL，然后 unset PW、清屏
   unset PW
   ```
   这个账号的做法（`sql/zhengze-app-role.sql`）：
   - `login noinherit`，不是超级用户、不能建库建角色、不绕过行级安全，最多 30 个连接；
   - `grant app_api to zhengze_app with inherit false, set true`：自己没有任何表权限，只能切换成 app_api；
   - `alter role zhengze_app set role = 'app_api'`：连上即是 app_api；业务代码每个事务开头也会再切一次 app_api（`worker/src/index.ts` 的 `inTx`），两道都在；
   - `statement_timeout = 60s`、`idle_in_transaction_session_timeout = 300s`；
   - 最后一句核对：应只列出 `app_api` 一行，`inherit` 为 `f`。
   可重复执行：再跑一次就是换口令（换了要同步改 secrets.env 并重启 app）。
3. **写配置**（**中心负责人本人**）
   - `cp .env.example .env`：`CLAIN_DB_DIR` 填 clain-db 项目目录在卷上的实际路径（`/homes/clain/docker/clain-db` 一般是 `/volume1/homes/clain/docker/clain-db`）、`CLAIN_DB_PORT=5433`、`CLAIN_DB_NAME`（clain-db 导入时数据放在 `postgres` 库，按实际填）、备份目录和端口；
   - `cp secrets.env.example secrets.env`：
     - `ZHENGZE_DB_URL=postgres://zhengze_app:<上一步的口令>@127.0.0.1:5433/postgres?sslmode=require`；
     - `LAN_ORIGINS` 填 `http://<NAS 内网 IP>:8787`（建议在路由器上给 NAS 固定内网 IP）；
     - `PROXY_SECRET` 填一个新的随机长串（第六节第 1 步在 Worker 上设同一个）；
     - `SESSION_SECRET`、`VAULT_KEY`、`HR_PRIVATE_KEY`、飞书、GitHub、Zoom 等：**与线上 Worker 的同名密钥一模一样**（wrangler secret 里的值，只有中心负责人手里有）。SESSION_SECRET 不同则所有人要重新登录、OIDC 签名换掉；VAULT_KEY、HR_PRIVATE_KEY 不同则库里加密存的密钥和私密资料解不开；
     - `CRON=off`、`FEISHU_NOTIFY=off`：**切换之前一直关着**。clain-db 是线上正在用的库，线上 Worker 的定时任务也在对它跑，两边同时开会重复发通知、重复发币。
   - `chmod 600 secrets.env`。
   - 迁移和备份需要超级用户口令：compose 直接只读挂载 `${CLAIN_DB_DIR}/secrets/pg_pw`，不用抄写，也不进本项目的任何文件。
4. **建项目**：Container Manager → 项目 → 新增，名称 `zhengze`，路径选 `/volume1/docker/zhengze`，用现有的 `docker-compose.yml`。**先不要跑迁移**（clain-db 是线上库，见第六节）。
5. **演练**（不影响线上，只读为主）：`sudo docker compose up -d app backup`，在中心内网打开 `http://<NAS 内网 IP>:8787`，用飞书登录（需先做第七节的飞书回调白名单），看首页、研究单元、账号、几个旧页面是否正常。`CRON=off` 时 app 不跑定时任务；但页面上的操作（提交、审批等）会真实写进线上库，演练时只看不改。
   - 若线上库的迁移比镜像里的旧（镜像带了新迁移还没应用），新页面可能报错；先看 `sudo docker compose --profile tools run --rm migrate` 会应用哪些（第六节），这一步留到切换窗口。
6. **备份**：`sudo docker compose logs backup` 应看到「备份完成」，`zhengze-backup` 里有 `zhengze-<日期>.dump`。clain-db 项目本身没有定时备份，以后由这里做。

### 数据库连接的 TLS

- clain-db 用的是自签证书（CN=clain-db，SAN 含 127.0.0.1、localhost、clain-db）。连的是本机 127.0.0.1，`sslmode=require` 表示加密、但不核对证书，这是默认做法。
- 要核对证书（防同机其他进程冒充 5433）：把 clain-db 的 CA 证书（只是公钥证书，不是密钥）复制到 `/volume1/docker/zhengze/clain-db-ca.pem`，在 app 服务上加挂载 `./clain-db-ca.pem:/run/clain-db-ca.pem:ro` 和环境变量 `NODE_EXTRA_CA_CERTS=/run/clain-db-ca.pem`，再把 `ZHENGZE_DB_URL` 末尾改成 `sslmode=verify-full`。证书里有 127.0.0.1，按 IP 核对能通过。备份容器对应设 `PGSSLMODE=verify-full`、`PGSSLROOTCERT=/run/clain-db-ca.pem`。

## 五、数据

线上数据已经在 clain-db 里（clain-db 第一次启动时从 Supabase 导出 `api`、`legacy`、`ops`、`public` 四个模式导入，逐表核对过行数）。zhengze 项目不再导数据，原来的 `import-supabase.sh` 撤掉了。

只需核对迁移清单：clain-db 的 `ops.migration` 是导入时线上的版本；镜像里多出来的迁移在切换窗口里应用（第六节第 3 步）。

```bash
sudo docker exec clain-db psql -X -U postgres -d postgres -Atc "select count(*), max(name) from ops.migration"
ls /volume1/docker/zhengze/src/supabase/migrations | tail -3      # 或看镜像版本对应的仓库
```

## 六、切换（停写窗口，约 20 分钟，建议晚上）

事先：在大群预告停写窗口。

1. **建公网通道**（**中心负责人本人**，Cloudflare 控制台）
   - Workers VPC → 新建服务：隧道选现有的 `clain-nas` 隧道（**只是在它上面多登记一个服务，不改隧道配置、不换令牌**），主机填与现有 `clain-nas-aldine` 服务相同的主机，端口 `8787`，协议 http。记下服务编号；
   - 填进 `worker/wrangler.nas-proxy.toml` 的 `service_id`；
   - 设转发口令：`cd worker && npx wrangler secret put PROXY_SECRET -c wrangler.nas-proxy.toml`（与 NAS 上 secrets.env 的 `PROXY_SECRET` 相同）。
   - 若决定不在 clain-nas 隧道上加服务：另建一条隧道，令牌写进 `tunnel.env`，`sudo docker compose --profile own-tunnel up -d tunnel`，VPC 服务指向这条新隧道的 127.0.0.1:8787。
2. **停掉线上的写入**：`cd worker && npx wrangler deploy -c wrangler.nas-proxy.toml`。从这一刻起 finance-portal-api 只转发，原来的定时任务也随之停止，clain-db 上只剩 NAS 这一边会写。
3. **应用新迁移**：`sudo docker compose --profile tools run --rm migrate`，应看到若干「应用」（没有新迁移则为 0），最后没有「失败」。迁移以 postgres 连 clain-db，口令读自 clain-db 的 `secrets/pg_pw`。
4. **打开定时任务和通知**：secrets.env 里 `CRON=on`，`FEISHU_NOTIFY` 改成与线上 Worker 相同（线上是 on 就写 on）。
5. **启动**：`sudo docker compose up -d app backup`（已在跑的用 `up -d --force-recreate app` 让新配置生效）。
6. **核对**（中心内网和手机 4G 各开一次）：
   - `https://clain-finance.pages.dev/health` 返回 `"db":true`，`aldine` 为通；
   - 飞书登录、首页任务面板、研究单元主页、账号页、经费卡、年度预算、迭代、联席会议等打开正常；旧的 `#/…` 链接（群通知里的）自动换成新地址；
   - Aldine 经正则登录正常（`/nas/aldine/`）；`/mcp` 用访问令牌调一次；
   - 5 分钟后 `docker compose logs app` 里有「定时任务一轮用时 … ms」，`/health` 的 cron `fresh` 为 true；
   - 飞书通知队列（outbox）开始发出。
7. 在大群发 release note。

## 七、内网直连与登录

- 中心内网直接开 `http://<NAS 内网 IP>:8787`：不经 Cloudflare，快。登录 Cookie 按地址各自独立：公网地址和内网地址分别登录一次。内网是 http，服务会把 Cookie 的 Secure 标记去掉（公网照旧带）。
- **飞书登录回调白名单**（**中心负责人本人**，飞书开放平台 → 正则应用 → 安全设置 → 重定向 URL）：加上 `http://<NAS 内网 IP>:8787/auth/feishu/callback`。不加则内网地址不能飞书登录（公网不受影响）。
- **OIDC（Aldine 经正则登录）**：issuer 仍是 `https://clain-finance.pages.dev/oidc`（Aldine 那边的配置不用改）。正则也接受内网地址的 Aldine 回调（`http://<NAS 内网 IP>:8787/nas/aldine/api/auth/oauth/oidc/callback`）。Aldine 发起登录时跳到哪个授权地址、回调写哪个地址由 Aldine 自己的配置决定：按现在的配置，内网打开 Aldine 时登录会经公网地址完成，回到公网地址。要让内网全程不出 NAS，需要改 Aldine 项目的配置（本次不碰 aldine 项目）。
- 不在 `LAN_ORIGINS` 里的地址（比如用别的主机名访问）一律回 421，防止伪造 Host 骗出登录回调。

## 八、退回

数据库不动（两边用的都是 clain-db），退回只是把服务换回原来的 Worker：

```bash
sudo docker compose stop app             # NAS 上停掉，免得两边都跑定时任务
cd worker && npx wrangler deploy          # 用原来的 wrangler.toml：接口、页面、定时任务回到 Cloudflare 上原来的 Worker
```

- 不用搬数据：切换后 NAS 上写的数据就在 clain-db 里，原来的 Worker 照样读得到。
- 第六节第 3 步应用过的新迁移不会撤回。迁移都是加表、加列、改函数，旧代码一般不受影响；若某个迁移改了旧代码依赖的视图或函数，退回后对应页面可能报错，须在发版说明里事先标出。
- Cloudflare 上用的是旧前端（hash 路由），重新部署前要先在旧版本上构建 `web/dist`（`git checkout` 切换前的版本，`cd web && npm run build`）。
- 是否退回**须中心负责人决定并亲自执行**。

## 九、Supabase 专有的东西，以及在这里怎么处理

| Supabase 上的 | 正则里在哪里用 | clain-db 上的处理 |
|---|---|---|
| `anon`、`authenticated`、`service_role` 角色 | 0004、0011、0307、0623 按「有就收回权限」写；0307 给 service_role 留 public 模式用法 | clain-db 建库时已建成无登录的空角色，迁移效果与 Supabase 一致 |
| `storage.buckets`（Supabase Storage） | 0266 有就建一个桶，没有就跳过；0267 起文件改存飞书云空间 | 没有 storage 模式，跳过（文件本来就不在 Supabase Storage 里） |
| Hyperdrive / 连接池（6543） | Worker 的 `pgClient` | 进程内共用连接池 `PG_POOL_URL`（`ZHENGZE_DB_URL`），每个事务开头照旧切到 app_api |
| 扩展（pgcrypto、pg_cron、pg_net、Vault/pgsodium） | **没有用**：迁移里没有 `create extension`；`gen_random_uuid()` 是 Postgres 13 起自带的；定时任务由服务的 cron 调 `cron_run`，不是 pg_cron；`VAULT_KEY` 是服务自己的 AES-GCM 口令，不是 Supabase Vault | 不需要（clain-db 另装了 pg_stat_statements，供查慢查询） |
| 时区（库是 UTC） | `app_today()` 等按北京时间自己换算 | clain-db 以 `timezone=UTC` 启动，与 Supabase 一致 |
| 数据库口令、连接地址 | `DATABASE_URL` / Hyperdrive 配置 | `zhengze_app` 的口令只在 NAS 的 secrets.env；超级用户口令只在 clain-db 的 `secrets/pg_pw` |

## 十、日常

- **发新版本**：按第三节构建新镜像 → 有新迁移的：`sudo docker compose --profile tools run --rm migrate`（clain-db 是线上库，迁移即生效，跑之前先有备份：`sudo docker compose restart backup` 会在当天没有备份时补一份，或看 `zhengze-backup` 里当天的文件）→ `.env` 里 `ZZ_VERSION=<新版本>` → `sudo docker compose up -d app`。容器重启约几秒，期间公网显示「正则暂时打不开」。
- **看日志**：`sudo docker compose logs -f --tail 200 app`（日志保留 5×20 MB）。
- **从备份恢复**（会覆盖当前库，正则全站受影响，**须中心负责人决定并亲自执行**）：
  ```bash
  sudo docker compose stop app
  # 先把备份文件放进 clain-db 容器能读到的目录（clain-db 的 ./import 挂在 /import，只读）
  sudo docker exec clain-db pg_restore -U postgres -d postgres --clean --if-exists --exit-on-error -n api -n legacy -n ops -n public /import/<文件名>.dump
  sudo docker compose up -d app
  ```
  单表恢复用 `pg_restore -t <表名> --data-only`。恢复前先 `pg_restore --list` 看一眼备份内容。
- **数据库只在本机**：clain-db 只绑 127.0.0.1，内网其他机器连不到。要查库请 SSH 到 NAS，`sudo docker exec -it clain-db psql -U postgres`。

## 十之二、外部探测（NAS 断了谁来报）

正则和数据库都在 NAS 上，NAS 断电断网、隧道断开或库连不上时，正则自己发不出告警。另有一个小 worker `finance-portal-probe`（`worker/src/probe.ts`、`worker/probe.toml`）跑在 Cloudflare 上，每 2 分钟从外网访问 `https://clain-finance.pages.dev/health`：连续两次失败就在协助群发一条，一直不通时 6 小时提醒一次，恢复后再发一条。正则取不到自己的飞书应用凭证时（`/health` 的 `feishu` 为 false）也由它通知。

它不随正则发版，由中心负责人配置一次：

1. 在协助群「设置 → 群机器人」加一个自定义机器人，记下 webhook 地址（建议打开「签名校验」，记下密钥）。
2. `cd worker && npx wrangler kv namespace create PROBE_STATE`，把返回的 id 填进 `worker/probe.toml`（现在是全 0 的占位，填之前部署不了）。
3. `npm run deploy:probe`。
4. `npx wrangler secret put FEISHU_WEBHOOK --config probe.toml`，粘贴 webhook 地址；开了签名校验的再设 `FEISHU_WEBHOOK_SECRET`。

核对：打开 `finance-portal-probe` 的地址能看到最近一次探测的结果（`state.lastHealthy`）。要试告警，在控制台给它加变量 `PROBE_URL`，填一个会返回 503 的地址，约 4 分钟后协助群应收到一条；试完删掉变量，收到「已恢复」。

## 十一、中心负责人本人要做的事（汇总）

1. NAS 上建 `/volume1/docker/zhengze` 目录和 `zhengze-backup` 共享文件夹，给 NAS 固定内网 IP。
2. 在 clain-db 里建 `zhengze_app`（第四节第 2 步，口令本人生成）。
3. 填写 `.env`（clain-db 目录、端口、库名）、`secrets.env`（`ZHENGZE_DB_URL` 里的口令；`PROXY_SECRET` 新生成；`SESSION_SECRET`、`VAULT_KEY`、`HR_PRIVATE_KEY`、飞书、GitHub、Zoom 等从线上 Worker 原样搬过来）。
4. Cloudflare 控制台建 VPC 服务（或单独的隧道），填 `service_id`，`wrangler secret put PROXY_SECRET`，`wrangler deploy -c wrangler.nas-proxy.toml`（第六节）。
5. 切换窗口里跑迁移、打开 `CRON`（第六节）。
6. 飞书开放平台加内网回调地址（第七节）。
7. 决定是否退回、是否从备份恢复（第八、十节）。
8. 配置外部探测（十之二）。

## 十二、已知限制（第一阶段）

- 前端还有一部分页面经兼容层沿用原来的组件（功能照旧，地址已是真实路径），后续逐页改写。
- 本地没有 Docker，镜像构建和 docker-compose 没有实际跑过（服务、迁移、备份脚本都在本机的 Postgres 17 上单独跑过；`sslmode=require` 由驱动 postgres.js 从连接地址读出，等同加密不核对证书）。第一次在 NAS 上构建、连 clain-db 时注意看输出。
- 演练（第四节第 5 步）连的是线上库：页面上的写操作是真实的，只看不改；`CRON` 切换前一直 off。
- Cloudflare 的边缘缓存（文件预览、参考数据包）在 Node 上没有，改为进程内缓存；NAS 重启后第一次打开会慢一点。
