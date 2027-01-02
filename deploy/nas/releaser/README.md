# 正则上线服务（releaser）

在中心 NAS 上常驻的一个容器：看到仓库里新推的版本标签 `zhengze-vX.Y.Z`，就自动备份、迁移、构建、换上新版本，并在协助群里报告。

助理团队负责合并、定版本号、写 CHANGELOG、推标签；推标签就是「上线」。上线服务替他们做 NAS 上的事，所以他们不需要 NAS 账号、数据库地址、NAS 口令或 Cloudflare 令牌，也拿不到。

## 一、团队怎么发版

1. 开一个发版 PR 到 `nas-rewrite`：
   - `package.json` 的 `"version"` 改成新版本号 `X.Y.Z`；
   - `CHANGELOG.md` 加一节 `## X.Y.Z（日期）`，下面写这一版成员看得到的改动。这一节就是更新说明的正文。
2. 合并这个 PR。
3. 在合并后的 `nas-rewrite` 提交上打标签并推上去：

   ```sh
   git fetch origin nas-rewrite
   git tag zhengze-vX.Y.Z origin/nas-rewrite
   git push origin zhengze-vX.Y.Z
   ```

4. 最多 5 分钟后，协助群里出现「开始上线 vX.Y.Z」；顺利的话再过十来分钟出现「vX.Y.Z 已上线」和这次应用的迁移。
5. 到正则的版本页，把待发的更新说明发出去（或写明不发）。

标签推错了不要删了重推同一个名字：失败的标签不会再试，改好后发一个更新的版本号。

## 二、服务做什么

每 5 分钟一轮：

1. 有 `releaser/PAUSE` 文件就跳过这一轮。
2. 列出仓库的 `zhengze-v*` 标签，取版本号最高的那个；它必须比线上版本高（线上版本记在 `state/deployed`，第一次从正在跑的 `zhengze-app-1` 的镜像标签读），并且没有记过失败（`state/failed`）。没有就什么也不做。
3. 检查，什么都不动：
   - 标签所在提交在 `nas-rewrite` 上（GitHub compare 接口，结果为 `identical` 或 `ahead`）；
   - 按标签浅克隆到 `src.next`；
   - `package.json` 的版本等于标签的版本；
   - `CHANGELOG.md` 有 `## X.Y.Z` 这一节。
4. 依次执行，每步带时间写进 `logs/X.Y.Z.log`，任何一步失败就停：
   1. 协助群发「开始上线 vX.Y.Z」；
   2. 备份：把今天已有的备份暂时改名为 `hold-…`，重启 `zhengze-backup-1` 让它立刻做一份，等新文件出现且不再变大，再把改名的放回；新备份须大于 1 MB；
   3. 迁移：读 `ops.migration`，算出 `src.next/supabase/migrations` 里还没应用的文件；先把它们放在一个事务里演练、以 `rollback` 结束；演练通过再在一个事务里正式应用、每个文件登记进 `ops.migration`、以 `commit` 结束。序号不大于已应用最大序号的新文件照文件名顺序应用，在日志和群消息里注明。数据库只经 `clain-db-sync` 一次性容器操作（`run.sql` + `sync_mode` 锁）；
   4. `src` 换成 `src.next`，上一版留在 `src.prev`；
   5. `docker build -f deploy/nas/Dockerfile -t zhengze-app:X.Y.Z`（上下文 `src`）；
   6. `compose.yaml` 里 app 的 `image:` 改成新标签（改前的副本在 `state/compose.yaml.before-X.Y.Z`），`docker compose up -d --no-deps app`；
   7. 核对：2 分钟内 `http://127.0.0.1:8787/` 的入口 JS 或它引用的分块里出现 `X.Y.Z`。不出现就把 `compose.yaml` 写回原样、再 `up -d app`，回到上一版；
   8. 登记版本（`release_record`）和待发更新说明（正文 = CHANGELOG 那一节，发协助群），群里发「vX.Y.Z 已上线」和应用的迁移。
5. 失败时群里发「vX.Y.Z 上线失败：步骤：原因」，标签记为失败，app 留在（或回到）上一版，`src` 换回上一版（失败的留在 `src.failed`）。**迁移一旦正式应用就不回退**：构建、换镜像、核对这几步失败时，消息里会写明哪些迁移已应用。

网络（GitHub）不通时不算失败：列标签、compare、克隆各重试 8 次、间隔 10 秒，仍不通就等下一轮。

## 三、暂停、手动跑、看日志

都在 `/volume1/homes/clain/docker/zhengze/releaser/` 下：

| 做什么 | 怎么做 |
|---|---|
| 暂停自动上线 | `touch releaser/PAUSE`；恢复：删掉它 |
| 预演（只检查和算计划，含迁移演练后回滚；不改东西、不发消息） | `docker exec zhengze-releaser-1 bash /volume1/homes/clain/docker/zhengze/releaser/release.sh --dry` |
| 只跑一轮 | 同上，换成 `--once`（常驻的那个正在跑一轮时会提示稍后再试） |
| 看日志 | `releaser/logs/X.Y.Z.log`（预演是 `X.Y.Z.dry.log`）；容器输出 `docker logs zhengze-releaser-1` |
| 线上版本 / 失败的标签 | `releaser/state/deployed`、`releaser/state/failed`（删掉某一行就会重试那个版本） |
| 这次应用的迁移 | `releaser/logs/X.Y.Z.migrations` |

## 四、手动回滚

app 回到上一版（数据库不动）：

```sh
cd /volume1/homes/clain/docker/zhengze
touch releaser/PAUSE                                   # 先停自动上线
cp releaser/state/compose.yaml.before-X.Y.Z compose.yaml   # 或手改 app 的 image: 为上一版标签
docker compose -p zhengze up -d --no-deps app
echo 上一版版本号 > releaser/state/deployed
echo X.Y.Z >> releaser/state/failed                    # 防止恢复后又自动上这一版
mv src src.failed && mv src.prev src                   # 源码也换回（可选）
rm releaser/PAUSE
```

镜像 `zhengze-app:<旧版本>` 都还在本机，不用重新构建。迁移要退回只能写新的迁移，或从 `backups/` 里上线前那份备份恢复（见 `docs/nas-deploy.md`「从备份恢复」）。

## 五、安装（NAS 管理员做一次）

1. 把仓库里的 `deploy/nas/releaser/release.sh` 和 `Dockerfile` 复制到 `/volume1/homes/clain/docker/zhengze/releaser/`，建 `state/`、`logs/` 两个目录。以后脚本有改动，由管理员审过再复制，不会随 PR 自动生效。
2. 构建运行镜像：`docker build -t zhengze-releaser:1 /volume1/homes/clain/docker/zhengze/releaser`。
3. 确认 `compose.yaml` 里 app 的 `image:` 写的是字面版本号（如 `zhengze-app:1.20.9`），不是 `${ZZ_VERSION}` 之类的变量。
4. 在 `compose.yaml` 的 `services:` 下加：

```yaml
  releaser:
    image: zhengze-releaser:1
    restart: unless-stopped
    network_mode: host
    environment:
      TZ: Asia/Shanghai
    command: ["/volume1/homes/clain/docker/zhengze/releaser/release.sh"]
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - /volume1/homes/clain/docker/zhengze:/volume1/homes/clain/docker/zhengze
      - /volume1/homes/clain/docker/zhengze/releaser/release.sh:/volume1/homes/clain/docker/zhengze/releaser/release.sh:ro
      - /volume1/homes/clain/docker/clain-db/tools:/volume1/homes/clain/docker/clain-db/tools
      - /volume1/homes/clain/docker/clain-db/logs:/volume1/homes/clain/docker/clain-db/logs:ro
```

5. 先预演：`docker compose -p zhengze run --rm releaser /volume1/homes/clain/docker/zhengze/releaser/release.sh --dry`，看输出和 `logs/*.dry.log`；没问题再 `docker compose -p zhengze up -d --no-deps releaser`。

各目录都按宿主机上的绝对路径原样挂进容器，这样脚本经 Docker socket 让宿主机 docker 做构建、`compose up` 时，路径在宿主机上也对得上。备份目录默认是 `zhengze/backups`，不同时用环境变量 `BACKUP_DIR` 改（须在挂进来的目录之内）。

## 六、安全边界

- **脚本不在 `src/` 里跑。** 运行的是管理员复制到 `releaser/` 的那一份，且只读挂载；PR 改仓库里的 `release.sh` 不会改变线上正在用的上线逻辑。仓库里的代码只被拿来 `docker build`（在构建容器里跑，没有 socket）和作为迁移 SQL 执行。
- **它有 Docker socket，等于宿主机 root。** 所以脚本只做这些：启动 / 等待 `clain-db-sync`，重启 `zhengze-backup-1`，构建 `zhengze-app:*` 镜像，`compose up -d --no-deps app`（重建 `zhengze-app-1`）。从不 `docker compose down`，不删镜像，不碰其他容器。
- **不读、不打印密钥。** 不碰 `clain-db/secrets/`；数据库操作全经 `clain-db-sync`（它在自己容器里以超级用户跑 psql），本服务不持有数据库口令。`docker compose up` 时 compose 会读 `secrets.env` 来传给 app，但脚本不读它、不输出 compose 配置。GitHub 只用公开接口，不需要令牌。
- **团队能决定的只有「上哪个版本」：** 标签必须在 `nas-rewrite` 上、版本号和 CHANGELOG 对得上、比线上新。迁移是以超级用户执行的，因此迁移文件和 `deploy/nas/` 下的改动仍须在合并前审。
- `deploy/nas/backup/backup.sh` 是从 `src/` 挂进备份容器的（那个容器能读数据库超级用户口令）；换 `src` 后它下次重启就用新版本的脚本。改这个文件的 PR 要特别审。

## 七、测试

`bash test/releaser/run.sh`：版本比较、挑标签、迁移差集、CHANGELOG 取节、改 compose 镜像行等纯函数，不需要 Docker。
