#!/usr/bin/env bash
# 正则自动上线服务（中心 NAS）。说明见同目录 README.md。
#
# 每 5 分钟看一次仓库的 zhengze-v* 标签；有比当前线上更新、且通过检查的版本，就依次：
#   发「开始上线」→ 备份数据库 → 迁移（先演练再正式）→ 换源码 → 构建镜像 → 换 app 镜像 → 核对页面版本 → 登记版本、发「已上线」。
# 任何一步失败即停，app 留在旧镜像，发「上线失败」，这个标签记为失败（只有更新的标签才会再试）。
#
#   release.sh            常驻，每 5 分钟一轮
#   release.sh --once     只跑一轮
#   release.sh --dry      只做检查、算计划（哪个标签、哪些迁移、迁移演练），不改任何东西、不发消息；隐含 --once
#
# 这份脚本装在 NAS 上固定位置（zhengze/releaser/release.sh，只读挂进容器），不从 src/ 运行：
# 仓库里的改动（PR）改不了正在以 Docker socket 权限运行的上线逻辑。
# 只动这些：容器 zhengze-app-1、zhengze-backup-1、clain-db-sync，镜像 zhengze-app:*。从不 docker compose down。
set -uo pipefail

# ---------- 配置（可用环境变量改） ----------
REPO_URL="${REPO_URL:-https://github.com/whunextgen/whunextgen.github.io.git}"
GH_API_REPO="${GH_API_REPO:-whunextgen/whunextgen.github.io}"
DEPLOY_BRANCH="${DEPLOY_BRANCH:-nas-rewrite}"
TAG_PREFIX="zhengze-v"
ZZ_DIR="${ZZ_DIR:-/volume1/homes/clain/docker/zhengze}"
DB_TOOLS="${DB_TOOLS:-/volume1/homes/clain/docker/clain-db/tools}"
DB_LOGS="${DB_LOGS:-/volume1/homes/clain/docker/clain-db/logs}"
BACKUP_DIR="${BACKUP_DIR:-$ZZ_DIR/backups}"
RELEASER_DIR="${RELEASER_DIR:-$ZZ_DIR/releaser}"
STATE_DIR="$RELEASER_DIR/state"
LOG_DIR="$RELEASER_DIR/logs"
APP_URL="${APP_URL:-http://127.0.0.1:8787}"
INTERVAL="${INTERVAL:-300}"
APP_CONTAINER="zhengze-app-1"
BACKUP_CONTAINER="zhengze-backup-1"
SYNC_CONTAINER="clain-db-sync"
NET_TRIES="${NET_TRIES:-8}"
NET_WAIT="${NET_WAIT:-10}"
MIN_DUMP_BYTES=$((1024 * 1024))

MODE=loop
LOG_FILE=""

# ---------- 纯函数（test/releaser 直接测这些） ----------

# 版本号 a > b（主.次.修订，各段按数字比）
ver_gt() {
  local a="$1" b="$2" i x y
  for i in 1 2 3; do
    x=$(printf '%s' "$a" | cut -d. -f"$i"); y=$(printf '%s' "$b" | cut -d. -f"$i")
    x=${x:-0}; y=${y:-0}
    if [ "$((10#$x))" -gt "$((10#$y))" ]; then return 0; fi
    if [ "$((10#$x))" -lt "$((10#$y))" ]; then return 1; fi
  done
  return 1
}

valid_ver() { printf '%s' "$1" | grep -Eq '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,4}$'; }

# 从标签名列表（标准输入，每行一个，如 zhengze-v1.20.9）挑出最高的合法版本；比 $1（线上版本）高才输出。
# $2 是失败标签文件（每行一个版本号）：最高的那个若记过失败，什么都不输出——只有更新的标签才会再试。
pick_tag() {
  local deployed="$1" failed_file="${2:-/dev/null}" best="" t v
  while IFS= read -r t; do
    t=$(printf '%s' "$t" | tr -d '[:space:]')
    case "$t" in "$TAG_PREFIX"*) ;; *) continue ;; esac
    v=${t#"$TAG_PREFIX"}
    valid_ver "$v" || continue
    if [ -z "$best" ] || ver_gt "$v" "$best"; then best="$v"; fi
  done
  [ -n "$best" ] || return 0
  ver_gt "$best" "$deployed" || return 0
  if [ -f "$failed_file" ] && grep -Fxq "$best" "$failed_file"; then return 0; fi
  printf '%s\n' "$best"
}

# CHANGELOG 里「## X.Y.Z」这一节的正文（不含标题行，去掉首尾空行）。没有这一节返回 1。
changelog_section() {
  local file="$1" ver="$2"
  awk -v v="$ver" '
    BEGIN { esc = v; gsub(/\./, "\\.", esc); head = "^## " esc "([^0-9.]|$)" }
    /^## / { if (inside) exit; if ($0 ~ head) { inside = 1; found = 1; next } }
    inside { buf[++n] = $0 }
    END {
      if (!found) exit 1
      s = 1; while (s <= n && buf[s] ~ /^[[:space:]]*$/) s++
      e = n; while (e >= s && buf[e] ~ /^[[:space:]]*$/) e--
      for (i = s; i <= e; i++) print buf[i]
    }' "$file"
}

# 迁移文件名的序号（开头的数字）
mig_num() { printf '%s' "$1" | sed -n 's/^\([0-9][0-9]*\).*/\1/p'; }

# 目录 $1 里 *.sql 中不在已应用清单 $2（每行一个文件名）里的，按文件名排序输出。
migration_diff() {
  local dir="$1" applied="$2" f
  for f in "$dir"/*.sql; do
    [ -e "$f" ] || continue
    f=$(basename "$f")
    grep -Fxq "$f" "$applied" || printf '%s\n' "$f"
  done | LC_ALL=C sort
}

# 新迁移里序号不大于已应用最大序号的（插在中间的）；每行一个文件名
migration_out_of_order() {
  local applied="$1" newlist="$2" max=0 n f
  while IFS= read -r f; do
    n=$(mig_num "$f"); [ -n "$n" ] || continue
    [ "$((10#$n))" -gt "$max" ] && max=$((10#$n))
  done < "$applied"
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    n=$(mig_num "$f"); [ -n "$n" ] || continue
    [ "$((10#$n))" -le "$max" ] && printf '%s\n' "$f"
  done < "$newlist"
  return 0
}

# 迁移文件不能自己开关事务、不能用 psql 元命令、不能 concurrently（都会破坏「一个事务、先演练后回滚」）
migration_unsafe() {
  grep -Eiq '^[[:space:]]*(begin|commit|rollback|end|start[[:space:]]+transaction)[[:space:]]*;|^[[:space:]]*\\|concurrently' "$1"
}

# 美元引号：挑一个正文里没有的标记
dq() {
  local s="$1" tag="zz" i=0
  while printf '%s' "$s" | grep -Fq "\$$tag\$"; do i=$((i + 1)); tag="zz$i"; done
  printf '$%s$%s$%s$' "$tag" "$s" "$tag"
}

# ---------- 日志与工具 ----------
ts() { date '+%F %T'; }
log() {
  local line; line="$(ts) $*"
  printf '%s\n' "$line" >&2
  [ -n "$LOG_FILE" ] && printf '%s\n' "$line" >> "$LOG_FILE"
  return 0
}
FAIL_REASON=""
fail() { FAIL_REASON="$1"; log "失败：$1"; return 1; }

# 网络命令重试：NET_TRIES 次，间隔 NET_WAIT 秒
retry() {
  local i=1
  while :; do
    "$@" && return 0
    [ "$i" -ge "$NET_TRIES" ] && return 1
    log "  第 $i 次没成功，${NET_WAIT} 秒后重试"
    i=$((i + 1)); sleep "$NET_WAIT"
  done
}
git_net() { git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=60 "$@"; }
curl_gh() { curl -fsS --connect-timeout 20 --speed-limit 1000 --speed-time 60 --max-time 120 -H 'Accept: application/vnd.github+json' -H 'User-Agent: zhengze-releaser' "$@"; }

# ---------- 状态 ----------
deployed_version() {
  local v img
  if [ -s "$STATE_DIR/deployed" ]; then v=$(tr -d '[:space:]' < "$STATE_DIR/deployed"); valid_ver "$v" && { printf '%s\n' "$v"; return 0; }; fi
  img=$(docker inspect -f '{{.Config.Image}}' "$APP_CONTAINER" 2>/dev/null) || return 1
  v=${img##*:}
  valid_ver "$v" || return 1
  printf '%s\n' "$v" > "$STATE_DIR/deployed"
  printf '%s\n' "$v"
}
mark_failed() { [ "$MODE" = dry ] && return 0; printf '%s\n' "$1" >> "$STATE_DIR/failed"; }

# ---------- 数据库：只经 clain-db-sync 一次性容器 ----------
# run_sql <sql 文件> <结果文件>：写进 run.sql，等锁、开容器、等退出、取 run.out；成功（exit 0）返回 0
run_sql() {
  local in="$1" out="$2" nonce mode waited=0 rc
  nonce="RUN-$(date +%s)-$$-$RANDOM"
  while :; do
    mode=$(tr -d '[:space:]' < "$DB_TOOLS/sync_mode" 2>/dev/null)
    [ "$mode" = none ] && break
    [ "$waited" -ge 600 ] && { fail "数据库工具忙（sync_mode=${mode:-空}），等了 10 分钟"; return 1; }
    sleep 15; waited=$((waited + 15))
  done
  { printf '\\echo %s\n\\pset format unaligned\n\\pset tuples_only on\n' "$nonce"; cat "$in"; } > "$DB_TOOLS/run.sql"
  printf 'sql\n' > "$DB_TOOLS/sync_mode"
  rc=1
  if docker start "$SYNC_CONTAINER" > /dev/null; then
    if timeout 1800 docker wait "$SYNC_CONTAINER" > /dev/null; then rc=0; else log "  $SYNC_CONTAINER 30 分钟没结束"; fi
  else
    log "  启动 $SYNC_CONTAINER 失败"
  fi
  printf 'none\n' > "$DB_TOOLS/sync_mode"
  [ "$rc" -eq 0 ] || { fail "数据库工具容器没跑完"; return 1; }
  cp "$DB_LOGS/run.out" "$out" 2>/dev/null || { fail "读不到 run.out"; return 1; }
  grep -Fq "$nonce" "$out" || { fail "run.out 不是这一次的结果"; return 1; }
  [ "$(tail -n 1 "$out" | tr -d '[:space:]')" = "exit0" ] || { fail "SQL 出错：$(grep -E 'ERROR|错误' "$out" | head -n 1 | cut -c1-200)"; return 1; }
  return 0
}

applied_migrations() { # -> 文件 $1：已应用的迁移名
  local q="$WORK/q.sql" o="$WORK/q.out"
  printf "select 'MIG:' || name from ops.migration order by name;\n" > "$q"
  run_sql "$q" "$o" || return 1
  sed -n 's/^[[:space:]]*MIG:\([^[:space:]]*\)[[:space:]]*$/\1/p' "$o" > "$1"
  [ -s "$1" ] || { fail "ops.migration 是空的或读不出"; return 1; }
}

post_group() { # 发协助群；dry 模式不发
  local text="$1" q="$WORK/post.sql" o="$WORK/post.out"
  [ "$MODE" = dry ] && { log "（dry）不发消息：$text"; return 0; }
  printf "insert into feishu_outbox (target, payload, lane) values ('assist', jsonb_build_object('at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), 'kind', 'post', 'plain', true, 'text', %s), 'normal');\n" "$(dq "$text")" > "$q"
  run_sql "$q" "$o" || { log "  消息没发出：$text"; return 1; }
  log "已发协助群：$text"
}

# ---------- 各步 ----------
step_backup() {
  local today held=() f before new="" t=0 s1 s2
  today=$(date +%Y%m%d)
  before=$(ls "$BACKUP_DIR"/zhengze-*.dump 2>/dev/null)
  for f in "$BACKUP_DIR"/zhengze-"$today"-*.dump; do
    [ -e "$f" ] || continue
    mv "$f" "$BACKUP_DIR/hold-$(basename "$f")" && held+=("$(basename "$f")")
  done
  restore_held() { local h; for h in "${held[@]+"${held[@]}"}"; do mv "$BACKUP_DIR/hold-$h" "$BACKUP_DIR/$h"; done; }
  [ "${#held[@]}" -gt 0 ] && log "  暂时改名今天已有的备份：${held[*]}"
  if ! docker restart "$BACKUP_CONTAINER" > /dev/null; then restore_held; fail "重启 $BACKUP_CONTAINER 失败"; return 1; fi
  while [ "$t" -lt 1800 ]; do
    sleep 10; t=$((t + 10))
    for f in "$BACKUP_DIR"/zhengze-"$today"-*.dump; do
      [ -e "$f" ] || continue
      printf '%s\n' "$before" | grep -Fxq "$f" && continue
      new="$f"
    done
    [ -n "$new" ] && break
  done
  if [ -z "$new" ]; then restore_held; fail "30 分钟内没出现新备份"; return 1; fi
  s1=-1; s2=$(stat -c %s "$new")
  while [ "$s1" != "$s2" ]; do sleep 10; s1=$s2; s2=$(stat -c %s "$new"); done
  restore_held
  [ "$s2" -gt "$MIN_DUMP_BYTES" ] || { fail "新备份只有 $s2 字节"; return 1; }
  log "  备份完成：$(basename "$new")（$s2 字节）"
}

# 写迁移事务：$1 新迁移清单 $2 源码目录 $3 结尾（rollback / commit）$4 输出文件
write_migration_sql() {
  local list="$1" dir="$2" end="$3" out="$4" f
  {
    printf 'begin;\n'
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      printf '\\echo MIGRATING %s\n' "$f"
      cat "$dir/supabase/migrations/$f"; printf '\n;\n'
      [ "$end" = commit ] && printf "insert into ops.migration (name) values ('%s');\n" "$f"
    done < "$list"
    printf '%s;\n\\echo MIGRATION-%s-OK\n' "$end" "$end"
  } > "$out"
}

step_migrations() { # $1 源码目录；结果：$WORK/mig.new（新迁移）、MIG_NOTE
  local dir="$1" f o
  applied_migrations "$WORK/mig.applied" || return 1
  migration_diff "$dir/supabase/migrations" "$WORK/mig.applied" > "$WORK/mig.new"
  migration_out_of_order "$WORK/mig.applied" "$WORK/mig.new" > "$WORK/mig.ooo"
  MIG_NOTE=""
  if [ -s "$WORK/mig.ooo" ]; then
    MIG_NOTE="序号不大于已应用最大序号、照文件名顺序应用：$(tr '\n' ' ' < "$WORK/mig.ooo")"
    log "  注意：$MIG_NOTE"
  fi
  if [ ! -s "$WORK/mig.new" ]; then log "  没有新迁移"; return 0; fi
  log "  新迁移：$(tr '\n' ' ' < "$WORK/mig.new")"
  while IFS= read -r f; do
    case "$f" in *"'"*|*[[:space:]]*) fail "迁移文件名不合规：$f"; return 1 ;; esac
    if migration_unsafe "$dir/supabase/migrations/$f"; then fail "迁移 $f 自带事务控制、psql 元命令或 concurrently，不能自动跑"; return 1; fi
  done < "$WORK/mig.new"
  write_migration_sql "$WORK/mig.new" "$dir" rollback "$WORK/mig.dry.sql"
  o="$WORK/mig.dry.out"
  run_sql "$WORK/mig.dry.sql" "$o" || { cat "$o" >> "$LOG_FILE" 2>/dev/null; FAIL_REASON="迁移演练：$FAIL_REASON"; return 1; }
  grep -Fq 'MIGRATION-rollback-OK' "$o" || { fail "迁移演练没跑到结尾"; return 1; }
  log "  演练通过（已回滚）"
  [ "$MODE" = dry ] && return 0
  write_migration_sql "$WORK/mig.new" "$dir" commit "$WORK/mig.apply.sql"
  o="$WORK/mig.apply.out"
  run_sql "$WORK/mig.apply.sql" "$o" || { cat "$o" >> "$LOG_FILE" 2>/dev/null; FAIL_REASON="迁移：$FAIL_REASON"; return 1; }
  grep -Fq 'MIGRATION-commit-OK' "$o" || { fail "迁移没跑到结尾（请人工核对 ops.migration）"; return 1; }
  cp "$WORK/mig.new" "$LOG_DIR/$VER.migrations"
  log "  迁移已应用"
}

swap_src() {
  local owner
  owner=$(stat -c '%u:%g' "$ZZ_DIR/src" 2>/dev/null) && chown -R "$owner" "$ZZ_DIR/src.next"
  rm -rf "$ZZ_DIR/src.prev"
  mv "$ZZ_DIR/src" "$ZZ_DIR/src.prev" || { fail "移走 src 失败"; return 1; }
  mv "$ZZ_DIR/src.next" "$ZZ_DIR/src" || { mv "$ZZ_DIR/src.prev" "$ZZ_DIR/src"; fail "换上 src.next 失败"; return 1; }
  SRC_SWAPPED=1
  log "  src 已换成 v$VER（上一版在 src.prev）"
}
unswap_src() {
  [ "${SRC_SWAPPED:-0}" = 1 ] || return 0
  rm -rf "$ZZ_DIR/src.failed"; mv "$ZZ_DIR/src" "$ZZ_DIR/src.failed" && mv "$ZZ_DIR/src.prev" "$ZZ_DIR/src" && log "  src 已换回上一版（失败的在 src.failed）"
  SRC_SWAPPED=0
}

# 只改 app 服务那一段的 image 行
set_compose_image() { # $1 新版本；compose.yaml 原地改
  local f="$ZZ_DIR/compose.yaml" tmp
  tmp="$f.releaser.tmp"
  awk -v v="$1" '
    /^[^[:space:]#]/ { insvc = ($0 ~ /^services:/); svc = "" }
    insvc && /^ +[A-Za-z0-9_.-]+:[[:space:]]*(#.*)?$/ {
      match($0, /^ +/); if (ind == "" || RLENGTH == ind) { ind = RLENGTH; svc = $1; sub(/:.*/, "", svc) }
    }
    svc == "app" && /^[[:space:]]+image:[[:space:]]*zhengze-app:[0-9.]+[[:space:]]*$/ { sub(/zhengze-app:[0-9.]+/, "zhengze-app:" v); n++ }
    { print }
    END { if (n != 1) exit 3 }' "$f" > "$tmp" || { rm -f "$tmp"; return 1; }
  cat "$tmp" > "$f"; rm -f "$tmp"   # 写回原文件（保留属主和权限）
}
compose_up_app() {
  docker compose -p zhengze --project-directory "$ZZ_DIR" -f "$ZZ_DIR/compose.yaml" up -d --no-deps app >> "$LOG_FILE" 2>&1
}

# 分块里引用的 .js 换成站内绝对路径：./x.js、x.js 按当前文件所在目录；assets/x.js 按站点根；外站和 node_modules 式路径丢掉
resolve_refs() {
  local base="$1" r
  while IFS= read -r r; do
    case "$r" in
      //*|*..*) ;;
      /*) printf '%s\n' "$r" ;;
      ./*) printf '%s/%s\n' "$base" "${r#./}" ;;
      assets/*) printf '/%s\n' "$r" ;;
      */*) ;;
      *) printf '%s/%s\n' "$base" "$r" ;;
    esac
  done
}

# 页面入口 JS（或它引用的分块）里有没有版本号
page_has_version() {
  local ver="$1" re html queue seen=" " u body n=0 refs
  re="(^|[^0-9.])$(printf '%s' "$ver" | sed 's/\./\\./g')([^0-9]|$)"
  html=$(curl -fsS --max-time 10 "$APP_URL/") || return 1
  queue=$(printf '%s' "$html" | grep -Eo '(src|href)="[^"]+\.js"' | sed -E 's/^(src|href)="//; s/"$//')
  while [ -n "$queue" ] && [ "$n" -lt 400 ]; do
    u=$(printf '%s\n' "$queue" | head -n 1); queue=$(printf '%s\n' "$queue" | sed '1d')
    case "$u" in http*|//*) continue ;; /*) ;; *) u="/$u" ;; esac
    case "$seen" in *" $u "*) continue ;; esac
    seen="$seen$u "; n=$((n + 1))
    body=$(curl -fsS --max-time 10 "$APP_URL$u") || continue
    printf '%s' "$body" | grep -Eq "$re" && return 0
    refs=$(printf '%s' "$body" | grep -Eo '[A-Za-z0-9_./-]+\.js' | sort -u | resolve_refs "$(dirname "$u")")
    [ -n "$refs" ] && queue=$(printf '%s\n%s' "$queue" "$refs" | sed '/^$/d')
  done
  return 1
}

step_verify() {
  local t=0 img
  while [ "$t" -lt 120 ]; do
    img=$(docker inspect -f '{{.Config.Image}}' "$APP_CONTAINER" 2>/dev/null)
    if [ "$img" = "zhengze-app:$VER" ] && page_has_version "$VER"; then log "  页面已是 v$VER"; return 0; fi
    sleep 10; t=$((t + 10))
  done
  fail "2 分钟内页面没出现 v$VER（容器镜像 ${img:-未知}）"
}

step_record() { # 登记版本 + 待发更新说明（正文 = CHANGELOG 这一节）
  local q="$WORK/rec.sql" o="$WORK/rec.out" body
  body=$(changelog_section "$ZZ_DIR/src/CHANGELOG.md" "$VER")
  {
    printf 'begin;\n'
    printf "select release_record(%s, null, nullif(%s, ''), null, null);\n" "$(dq "$VER")" "$(dq "$SHA")"
    printf "update release_note n set body = left(%s, 8000), target = 'assist' from release r where r.id = n.release_id and r.version = %s and n.status = 'pending';\n" "$(dq "$body")" "$(dq "$VER")"
    printf 'commit;\n'
  } > "$q"
  run_sql "$q" "$o" || { FAIL_REASON="登记版本：$FAIL_REASON"; return 1; }
  log "  已登记 v$VER，更新说明待发"
}

# ---------- 一轮 ----------
one_pass() {
  local deployed tags sha_tag status prev step migs msg
  SRC_SWAPPED=0; FAIL_REASON=""; LOG_FILE=""; MIG_NOTE=""; : > "$WORK/mig.new"
  if [ -e "$RELEASER_DIR/PAUSE" ]; then log "有 PAUSE，跳过"; return 0; fi
  deployed=$(deployed_version) || { log "读不出线上版本（state/deployed 和 $APP_CONTAINER 的镜像标签都没有）"; return 0; }
  tags=$(retry git_net ls-remote --tags "$REPO_URL" "refs/tags/${TAG_PREFIX}*") || { log "列标签失败（网络），下一轮再试"; return 0; }
  VER=$(printf '%s\n' "$tags" | awk '{print $2}' | sed 's#^refs/tags/##; s#\^{}$##' | sort -u | pick_tag "$deployed" "$STATE_DIR/failed")
  if [ -z "$VER" ]; then [ "$MODE" = dry ] && log "没有要上线的新标签（线上 v$deployed）"; return 0; fi
  TAG="$TAG_PREFIX$VER"
  # 标签指向的提交（附注标签取 ^{} 那一行）
  SHA=$(printf '%s\n' "$tags" | awk -v t="refs/tags/$TAG^{}" '$2 == t {print $1}')
  [ -n "$SHA" ] || SHA=$(printf '%s\n' "$tags" | awk -v t="refs/tags/$TAG" '$2 == t {print $1}')
  if [ "$MODE" = dry ]; then LOG_FILE="$LOG_DIR/$VER.dry.log"; else LOG_FILE="$LOG_DIR/$VER.log"; fi
  log "===== v$VER（线上 v$deployed，标签 $TAG，提交 ${SHA:0:12}）模式 $MODE ====="

  # --- 检查（什么都不动）---
  status=$(retry curl_gh "https://api.github.com/repos/$GH_API_REPO/compare/$TAG...$DEPLOY_BRANCH" | jq -r '.status // empty') || status=""
  [ -n "$status" ] || { log "查不到标签与 $DEPLOY_BRANCH 的关系（网络），下一轮再试"; return 0; }
  step="检查"
  case "$status" in identical|ahead) ;; *) fail "标签不在 $DEPLOY_BRANCH 上（compare 为 $status）"; finish_fail "$step"; return 1 ;; esac
  ver_gt "$VER" "$deployed" || { fail "版本不比线上新"; finish_fail "$step"; return 1; }
  local dest="$ZZ_DIR/src.next"
  [ "$MODE" = dry ] && dest="$WORK/src.dry"
  rm -rf "$dest"
  clone_tag() { rm -rf "$dest"; git_net -c advice.detachedHead=false clone -q --depth 1 --branch "$TAG" "$REPO_URL" "$dest"; }
  retry clone_tag || { rm -rf "$dest"; log "克隆 $TAG 失败（网络），下一轮再试"; return 0; }
  local pv; pv=$(jq -r '.version // empty' "$dest/package.json" 2>/dev/null)
  [ "$pv" = "$VER" ] || { fail "package.json 的版本是 ${pv:-空}，与标签不符"; finish_fail "$step"; return 1; }
  changelog_section "$dest/CHANGELOG.md" "$VER" > /dev/null || { fail "CHANGELOG.md 没有「## $VER」"; finish_fail "$step"; return 1; }
  log "检查通过"

  if [ "$MODE" = dry ]; then
    step_migrations "$dest" || { log "（dry）迁移演练失败：$FAIL_REASON"; return 1; }
    log "（dry）计划：上线 v$VER；新迁移：$(tr '\n' ' ' < "$WORK/mig.new")${MIG_NOTE:+；$MIG_NOTE}；更新说明："
    changelog_section "$dest/CHANGELOG.md" "$VER" | tee -a "$LOG_FILE" >&2
    return 0
  fi

  post_group "开始上线 v$VER" || true
  step="备份";   log "--- $step"; step_backup                  || { finish_fail "$step"; return 1; }
  step="迁移";   log "--- $step"; step_migrations "$ZZ_DIR/src.next" || { finish_fail "$step"; return 1; }
  step="换源码"; log "--- $step"; swap_src                     || { finish_fail "$step"; return 1; }
  step="构建";   log "--- $step"
  docker build -f "$ZZ_DIR/src/deploy/nas/Dockerfile" -t "zhengze-app:$VER" "$ZZ_DIR/src" >> "$LOG_FILE" 2>&1 \
    || { fail "docker build 失败"; unswap_src; finish_fail "$step"; return 1; }
  step="换镜像"; log "--- $step"
  prev="$deployed"
  COMPOSE_BAK="$STATE_DIR/compose.yaml.before-$VER"
  cp "$ZZ_DIR/compose.yaml" "$COMPOSE_BAK" || { fail "备份 compose.yaml 失败"; unswap_src; finish_fail "$step"; return 1; }
  set_compose_image "$VER" || { fail "compose.yaml 里找不到 app 的 image: zhengze-app:<版本> 行"; unswap_src; finish_fail "$step"; return 1; }
  if ! compose_up_app; then
    fail "compose up 失败"; rollback_app "$prev"; unswap_src; finish_fail "$step"; return 1
  fi
  step="核对";   log "--- $step"
  if ! step_verify; then rollback_app "$prev"; unswap_src; finish_fail "$step"; return 1; fi

  printf '%s\n' "$VER" > "$STATE_DIR/deployed"
  step="登记";   log "--- $step"
  step_record || log "  登记失败（应用已上线，不回滚）：$FAIL_REASON；请人工登记"
  migs="无"
  [ -s "$WORK/mig.new" ] && migs=$(tr '\n' ' ' < "$WORK/mig.new" | sed 's/ $//')
  msg="v$VER 已上线。迁移：$migs"
  [ -n "${MIG_NOTE:-}" ] && msg="$msg。$MIG_NOTE"
  post_group "$msg" || true
  log "===== v$VER 完成 ====="
}

rollback_app() { # $1 上一版
  log "  回滚 app 到 v$1"
  # 按上线前留的副本原样写回 compose.yaml（cat 写回，保留属主和权限）
  if cat "$COMPOSE_BAK" > "$ZZ_DIR/compose.yaml" && compose_up_app; then
    log "  已回到 v$1"
    ROLLED_BACK=1
  else
    log "  回滚失败：请人工用 $COMPOSE_BAK 恢复 compose.yaml 后 up -d app"
    ROLLED_BACK=0
  fi
}

finish_fail() { # $1 步骤
  local reason msg
  reason=$(printf '%s' "$FAIL_REASON" | tr '\n' ' ' | cut -c1-200)
  [ "$MODE" = dry ] && { log "（dry）会失败于 $1：$reason"; return 0; }
  mark_failed "$VER"
  rm -rf "$ZZ_DIR/src.next"
  msg="v$VER 上线失败：$1：$reason"
  case "$1" in 换镜像|核对)
    msg="$msg。app 已回到上一版"
    [ -s "$WORK/mig.new" ] && msg="$msg；本次迁移已应用、未回退：$(tr '\n' ' ' < "$WORK/mig.new" | sed 's/ $//')" ;;
  构建)
    [ -s "$WORK/mig.new" ] && msg="$msg；本次迁移已应用、未回退：$(tr '\n' ' ' < "$WORK/mig.new" | sed 's/ $//')" ;;
  esac
  post_group "$msg" || true
  log "===== v$VER 失败于 $1 ====="
}

main() {
  for a in "$@"; do
    case "$a" in
      --once) [ "$MODE" = dry ] || MODE=once ;;
      --dry) MODE=dry ;;
      *) echo "用法：release.sh [--once] [--dry]" >&2; exit 2 ;;
    esac
  done
  mkdir -p "$STATE_DIR" "$LOG_DIR"
  # 同一时间只跑一轮：锁只在一轮之内持有，两轮之间可以手动 --dry / --once
  exec 9> "$STATE_DIR/lock"
  if [ "$MODE" = loop ]; then
    while :; do
      if flock -n 9; then WORK=$(mktemp -d); one_pass; rm -rf "$WORK"; flock -u 9; fi
      sleep "$INTERVAL"
    done
  else
    flock -n 9 || { echo "常驻的那个正在跑一轮，稍后再试" >&2; exit 1; }
    WORK=$(mktemp -d); one_pass; rc=$?; rm -rf "$WORK"; exit "$rc"
  fi
}

[ "${RELEASER_LIB:-0}" = 1 ] || main "$@"
