# GPU 集群同步程序

在集群登录节点上跑的一个小程序：每分钟来正则取一次单，办完报回。正则不连集群，也不存集群的口令和私钥。接口和规矩见 `docs/cluster-sync.md`。

| 文件 | 装到哪里 | 作用 |
|---|---|---|
| `clain_cluster_sync.py` | `/opt/clain-cluster-sync/` | 同步程序，以 clainsync 运行，只用 Python 3.10 标准库 |
| `clain-cluster-adduser` | `/usr/local/sbin/` | 唯一要 root 的一步：建 Linux 账号、写公钥 |
| `sudoers.clain-cluster-sync` | `/etc/sudoers.d/clain-cluster-sync` | 只放行上面那一个脚本 |
| `config.ini.example` | `/etc/clain-cluster-sync/config.ini` | 配置，不含密钥 |
| `clain-cluster-sync.service`、`.timer` | `/etc/systemd/system/` | 每分钟一轮 |

两把锁都开了才会改集群：正则「资源 › 集群 › 自动同步」选「开」，并且本机 `local_enable_write = yes`。少一把就只读。

下面的命令由有 sudo 的人在登录节点上逐行执行。`登录名@登录节点`、`正则的公网域名` 换成实际的；需要 systemd、`/usr/bin/python3` 3.10 以上，Slurm 命令在 `/usr/bin`。

## 一、系统用户（已经建好的跳过）

```bash
sudo useradd --system --user-group --create-home --home-dir /var/lib/clainsync --shell /usr/sbin/nologin clainsync
sudo sacctmgr -i add user name=clainsync account=root adminlevel=Operator
```

核对：第一行要看到 `/var/lib/clainsync` 和 `nologin`，第二行要看到 `Operator`。

```bash
getent passwd clainsync
sacctmgr -n -P show user name=clainsync format=User,AdminLevel
```

Operator 能增删改 Slurm 的任何用户、账户和 QOS，也能看被 PrivateData 挡住的信息；不能改 slurmctld 的配置。

## 二、把文件拷过去

在自己电脑上，仓库的 `deploy/cluster` 目录里：

```bash
ssh 登录名@登录节点 'mkdir -p ~/clain-cluster-sync && chmod 700 ~/clain-cluster-sync'
scp SHA256SUMS clain_cluster_sync.py clain-cluster-adduser sudoers.clain-cluster-sync config.ini.example clain-cluster-sync.service clain-cluster-sync.timer 登录名@登录节点:clain-cluster-sync/
shasum -a 256 SHA256SUMS
```

在登录节点上核对：第一行的数要和自己电脑上最后一行的一样，第二行要全是 OK。

```bash
cd ~/clain-cluster-sync && sha256sum SHA256SUMS
sha256sum -c SHA256SUMS
```

## 三、安装

```bash
sudo install -d -o root -g root -m 755 /opt/clain-cluster-sync
sudo install -d -o root -g clainsync -m 750 /etc/clain-cluster-sync
sudo install -o root -g root -m 755 clain_cluster_sync.py /opt/clain-cluster-sync/clain_cluster_sync.py
sudo install -o root -g root -m 755 clain-cluster-adduser /usr/local/sbin/clain-cluster-adduser
sudo install -o root -g clainsync -m 640 config.ini.example /etc/clain-cluster-sync/config.ini
sudo sed -i 's|^portal_url = .*|portal_url = https://正则的公网域名|' /etc/clain-cluster-sync/config.ini
sudo visudo -cf sudoers.clain-cluster-sync && sudo install -o root -g root -m 440 sudoers.clain-cluster-sync /etc/sudoers.d/clain-cluster-sync
sudo install -o root -g root -m 644 clain-cluster-sync.service clain-cluster-sync.timer /etc/systemd/system/
sudo systemctl daemon-reload
```

`config.ini` 里的 `account` 是归正则管的 Slurm 账户，默认 `clain`。这个账户里有不归正则管的用户，写进 `protect_users`，否则会被当成名单外的移除。

## 四、令牌

中心负责人在正则「资源 › 集群 › 自动同步」点「新建令牌」，只显示一次。在登录节点上逐行执行，第三行回车后再粘贴，屏幕上不显示，也不进命令历史：

```bash
sudo -v
sudo install -o root -g clainsync -m 640 /dev/null /etc/clain-cluster-sync/token
read -rs CLAIN_T
printf '%s\n' "$CLAIN_T" | sudo tee /etc/clain-cluster-sync/token >/dev/null; unset CLAIN_T
```

换令牌时重做这四行，再到网页上停用旧的那把。

## 五、验收（全是只读）

```bash
sudo stat -c '%U:%G %a %n' /etc/clain-cluster-sync /etc/clain-cluster-sync/token /etc/clain-cluster-sync/config.ini /usr/local/sbin/clain-cluster-adduser /opt/clain-cluster-sync/clain_cluster_sync.py
sudo -u clainsync scontrol -o show node | wc -l
sudo -u clainsync squeue -h -a | wc -l
sudo -u clainsync sacct -a -X -n -P -S now-1days -o User | sort -u | wc -l
sudo -u clainsync scontrol -o show assoc_mgr flags=qos | grep -c 'QOS=unit_'
sudo -u clainsync sudo -n -l
sudo -u clainsync sudo -n /usr/bin/id
sudo -u clainsync sudo -n /usr/local/sbin/clain-cluster-adduser root </dev/null; echo "退回码 $?"
```

依次应当是：令牌和配置 `root:clainsync 640`，脚本 `root:root 755`；节点数；全部人的作业数，不只是自己的；一天内用过集群的人数；研究单元 QOS 的个数；只列出那一个脚本；被拒绝；`退回码 11`。哪一项是 0 或不对，先别往下走。

## 六、试看

1. 网页上「方式」选「试看」。原来的同步程序照常跑，不用停。
2. 打印一遍准备做什么，不改集群，也不报回：

```bash
sudo -u clainsync /usr/bin/python3 -I /opt/clain-cluster-sync/clain_cluster_sync.py --dry-run
```

3. 打开定时器，过几分钟网页上就能看到「准备做的」和「对不上的」：

```bash
sudo systemctl enable --now clain-cluster-sync.timer
systemctl list-timers clain-cluster-sync.timer --no-pager
sudo journalctl -u clain-cluster-sync -n 30 --no-pager
```

至少看一天。原来的程序刚办完的时候，「准备做的」应当是空的；不空就说明两边算法不一样，先查清楚。

## 七、切换

1. 停掉原来的同步程序（只停正则名单和额度这一支；临时额度的程序不用停，本程序不动 `unit_` 以外的 QOS）。
2. 打开本机的开关：

```bash
sudo sed -i 's|^local_enable_write = .*|local_enable_write = yes|' /etc/clain-cluster-sync/config.ini
```

3. 网页上「方式」选「开」。从这时起，原来的程序回写一律不收。
4. 看三五轮：

```bash
sudo journalctl -u clain-cluster-sync -f
```

5. 都正常后，在「智能体 › 令牌」停用原来那个程序用的令牌。

要留意：总额度降到已用以下、或者卡时用完时，Slurm 可能直接停掉这个研究单元在跑的作业，这是 `GrpTRESMins` 的规矩，不是本程序取消的。第一批卡时到期那几天多看一眼。

一次要撤掉两成以上（且超过 3 个）的名单时，程序整步停手，并报到网页上。核对名单无误后放行一次：

```bash
sudo -u clainsync /usr/bin/python3 -I /opt/clain-cluster-sync/clain_cluster_sync.py --once --allow-mass-remove
```

## 八、退回

先退到只读，一分钟内生效，网页上再选「关」：

```bash
sudo sed -i 's|^local_enable_write = .*|local_enable_write = no|' /etc/clain-cluster-sync/config.ini
```

停掉程序，再启动原来的同步程序：

```bash
sudo systemctl disable --now clain-cluster-sync.timer
sudo systemctl stop clain-cluster-sync.service
```

完全卸掉（先在网页上停用令牌）。已经设好的额度、名单和开好的账号都留着，原来的程序接着用：

```bash
sudo rm -f /etc/systemd/system/clain-cluster-sync.service /etc/systemd/system/clain-cluster-sync.timer
sudo systemctl daemon-reload
sudo rm -f /etc/sudoers.d/clain-cluster-sync /usr/local/sbin/clain-cluster-adduser
sudo rm -f /etc/clain-cluster-sync/token /etc/clain-cluster-sync/config.ini /opt/clain-cluster-sync/clain_cluster_sync.py
sudo rmdir /etc/clain-cluster-sync /opt/clain-cluster-sync
sudo sacctmgr -i remove user where name=clainsync
sudo userdel clainsync
```

`/var/lib/clainsync`（只有上次各步的时间）和 `/var/lib/clain-cluster-adduser`（空目录）可以留着。

## 升级

重做第二步，再执行第三步里拷贝两个脚本的那两行。下一轮就用新的，不用重启。
