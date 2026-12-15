#!/bin/bash
# 每晚备份：到 BACKUP_AT（北京时间，默认 03:30）做一次 pg_dump -Fc，存成 /backup/zhengze-<日期时间>.dump，删掉超过 KEEP_DAYS 天的。
# 容器常驻，自己算下一次的时间；启动时若今天还没有备份，先补一份。恢复见 docs/nas-deploy.md「从备份恢复」。
set -uo pipefail
export PGPASSWORD="${POSTGRES_PASSWORD:?缺 POSTGRES_PASSWORD}"
AT="${BACKUP_AT:-03:30}"; KEEP="${KEEP_DAYS:-14}"
dump() {
  local f="/backup/zhengze-$(date +%Y%m%d-%H%M%S).dump"
  if pg_dump -Fc --no-password -f "$f.part" && pg_restore --list "$f.part" > /dev/null; then
    mv "$f.part" "$f"; echo "$(date '+%F %T') 备份完成 $f $(du -h "$f" | cut -f1)"
  else
    rm -f "$f.part"; echo "$(date '+%F %T') 备份失败" >&2
  fi
  find /backup -maxdepth 1 -name 'zhengze-*.dump' -mtime +"$((KEEP - 1))" -print -delete
}
until pg_isready -q; do sleep 5; done
ls /backup/zhengze-"$(date +%Y%m%d)"-*.dump > /dev/null 2>&1 || dump
while true; do
  now=$(date +%s); next=$(date -d "today $AT" +%s)
  [ "$next" -le "$now" ] && next=$(date -d "tomorrow $AT" +%s)
  sleep $((next - now))
  dump
done
