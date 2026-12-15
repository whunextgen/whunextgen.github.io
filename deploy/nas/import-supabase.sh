#!/bin/bash
# 把 Supabase 上的数据搬进 NAS 上的 Postgres（只搬数据；表、函数、视图、权限由迁移建好）。
# 在 postgres 容器里跑（那里有 pg_dump 17）：
#   docker compose exec -e SOURCE_URL='<Supabase 直连地址，带口令>' postgres bash /import/import-supabase.sh
# SOURCE_URL 只在这一条命令里出现，不写进任何文件；用 Supabase 控制台给的「直连」地址（5432 端口，不是 6543 连接池），带 ?sslmode=require。
# 目标库默认是本容器里的 zhengze（TARGET_URL 可改）。目标库须先跑完迁移（docker compose run --rm migrate），且迁移清单与 Supabase 上一致。
# 目标库里已有的数据会被清空（迁移种下的参考数据也一样，随后由 Supabase 的数据覆盖）。
set -euo pipefail
: "${SOURCE_URL:?请设置 SOURCE_URL（Supabase 直连地址）}"
TARGET_URL="${TARGET_URL:-postgres://postgres@/zhengze?host=/var/run/postgresql}"
SCHEMAS=(public legacy ops)
WORK="${WORK:-/tmp/zz-import}"; mkdir -p "$WORK"
q() { psql -X -v ON_ERROR_STOP=1 -At "$@"; }

echo "== 1. 核对迁移清单"
q "$SOURCE_URL" -c "select name from ops.migration order by 1" > "$WORK/src-mig.txt"
q "$TARGET_URL" -c "select name from ops.migration order by 1" > "$WORK/dst-mig.txt"
if ! diff -q "$WORK/src-mig.txt" "$WORK/dst-mig.txt" > /dev/null; then
  echo "迁移清单不一致（< Supabase，> NAS），先让两边到同一个版本再导：" >&2
  diff "$WORK/src-mig.txt" "$WORK/dst-mig.txt" | head -20 >&2
  exit 1
fi
echo "   一致：$(wc -l < "$WORK/src-mig.txt") 个迁移"

echo "== 2. 从 Supabase 导出数据（只导 ${SCHEMAS[*]} 三个模式的数据，不导结构、属主和权限）"
pg_dump "$SOURCE_URL" --data-only --format=custom --no-owner --no-privileges \
  $(printf -- '--schema=%s ' "${SCHEMAS[@]}") --exclude-table-data=ops.migration -f "$WORK/data.dump"
ls -lh "$WORK/data.dump"

echo "== 3. 清空 NAS 上这三个模式的表（ops.migration 除外）"
q "$TARGET_URL" <<'SQL'
do $$ declare t text; begin
  select string_agg(format('%I.%I', n.nspname, c.relname), ', ') into t
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r', 'p') and not c.relispartition and n.nspname in ('public', 'legacy', 'ops')
     and not (n.nspname = 'ops' and c.relname = 'migration');
  if t is not null then execute 'truncate ' || t || ' cascade'; end if;
end $$;
SQL

echo "== 4. 导入（一个事务；导入时不触发触发器、不查外键，与 Supabase 上已经成立的数据一致）"
pg_restore --data-only --disable-triggers --single-transaction --no-owner --exit-on-error -d "$TARGET_URL" "$WORK/data.dump"
q "$TARGET_URL" -c "analyze" > /dev/null

echo "== 5. 逐表核对行数"
COUNT_SQL="select format('%s.%s', n.nspname, c.relname), (xpath('/row/n/text()', query_to_xml(format('select count(*) n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind in ('r','p') and not c.relispartition and n.nspname in ('public','legacy','ops') and not (n.nspname = 'ops' and c.relname = 'migration') order by 1"
q "$SOURCE_URL" -F ' ' -c "$COUNT_SQL" > "$WORK/src-count.txt"
q "$TARGET_URL" -F ' ' -c "$COUNT_SQL" > "$WORK/dst-count.txt"
if diff "$WORK/src-count.txt" "$WORK/dst-count.txt"; then
  echo "   全部一致：$(wc -l < "$WORK/src-count.txt") 张表，共 $(awk '{s+=$2} END {print s}' "$WORK/dst-count.txt") 行"
else
  echo "行数不一致（见上面的差异），不要切换" >&2; exit 1
fi
rm -f "$WORK/data.dump"
echo "完成。"
