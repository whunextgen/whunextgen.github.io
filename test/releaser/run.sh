#!/usr/bin/env bash
# 上线服务（deploy/nas/releaser/release.sh）里纯函数的测试：版本比较、挑标签、迁移差集、CHANGELOG 取节、改 compose 镜像行。
# 不需要 Docker、网络和数据库。  bash test/releaser/run.sh
set -u
here=$(cd "$(dirname "$0")" && pwd)
fx="$here/fixtures"
RELEASER_LIB=1
# shellcheck source=../../deploy/nas/releaser/release.sh
. "$here/../../deploy/nas/releaser/release.sh"

pass=0; failn=0
eq() { # 名称 期望 实际
  if [ "$2" = "$3" ]; then pass=$((pass + 1)); else failn=$((failn + 1)); printf '不通过：%s\n  期望：%s\n  实际：%s\n' "$1" "$2" "$3"; fi
}
ok() { if "${@:2}"; then pass=$((pass + 1)); else failn=$((failn + 1)); echo "不通过：$1"; fi; }
no() { if "${@:2}"; then failn=$((failn + 1)); echo "不通过：$1"; else pass=$((pass + 1)); fi; }

# 版本比较
ok '1.20.10 > 1.20.9' ver_gt 1.20.10 1.20.9
ok '2.0.0 > 1.99.99' ver_gt 2.0.0 1.99.99
ok '1.21.0 > 1.20.99' ver_gt 1.21.0 1.20.99
no '1.20.9 不大于 1.20.9' ver_gt 1.20.9 1.20.9
no '1.9.99 不大于 1.20.0' ver_gt 1.9.99 1.20.0
no '1.20.08 不大于 1.20.8（前导零按数字）' ver_gt 1.20.08 1.20.8
ok '合法版本' valid_ver 1.20.9
no '两段不合法' valid_ver 2.0
no '带 v 不合法' valid_ver v1.2.3

# 挑标签
eq '有更新的 → 最高' 1.20.10 "$(pick_tag 1.20.9 /dev/null < "$fx/tags.txt")"
eq '最高的记过失败 → 不挑' '' "$(pick_tag 1.20.9 "$fx/failed.txt" < "$fx/tags.txt")"
eq '线上已是最高 → 不挑' '' "$(pick_tag 1.20.10 /dev/null < "$fx/tags.txt")"
eq '线上更旧 → 仍挑最高而非下一个' 1.20.10 "$(pick_tag 1.20.7 /dev/null < "$fx/tags.txt")"
eq '失败后出了更新的 → 挑新的' 1.20.11 "$(printf 'zhengze-v1.20.10\nzhengze-v1.20.11\n' | pick_tag 1.20.9 "$fx/failed.txt")"
eq '其他前缀和不合法的忽略' '' "$(printf 'other-v9.9.9\nzhengze-v3.0\nzhengze-vx\n' | pick_tag 1.0.0 /dev/null)"

# 迁移差集
eq '新迁移按文件名排序' "$(printf '0004_inserted.sql\n0006_new.sql')" "$(migration_diff "$fx/migrations" "$fx/applied.txt")"
migration_diff "$fx/migrations" "$fx/applied.txt" > "${TMPDIR:-/tmp}/zz-new.$$"
eq '插在中间的（序号不大于已应用最大）' 0004_inserted.sql "$(migration_out_of_order "$fx/applied.txt" "${TMPDIR:-/tmp}/zz-new.$$")"
rm -f "${TMPDIR:-/tmp}/zz-new.$$"
ls "$fx/migrations" > "${TMPDIR:-/tmp}/zz-all.$$"
eq '全部已应用 → 空' '' "$(migration_diff "$fx/migrations" "${TMPDIR:-/tmp}/zz-all.$$")"
rm -f "${TMPDIR:-/tmp}/zz-all.$$"
eq '序号' 0042 "$(mig_num 0042_x.sql)"
ok '自带 BEGIN 的迁移不安全' migration_unsafe "$fx/unsafe.sql"
no '普通迁移安全' migration_unsafe "$fx/migrations/0001_init.sql"

# CHANGELOG
eq '取 1.20.10 一节' "$(printf -- '- 第一条。\n\n- 第二条，提到 1.20.9 不算标题。')" "$(changelog_section "$fx/CHANGELOG.md" 1.20.10)"
eq '取 1.20.9 一节（不误取 1.20.10）' '- 上一版。' "$(changelog_section "$fx/CHANGELOG.md" 1.20.9)"
eq '取最后一节' '- 很早的一版。' "$(changelog_section "$fx/CHANGELOG.md" 1.2.0)"
no '没有的版本 → 失败' changelog_section "$fx/CHANGELOG.md" 1.20.11
no '1.2 不匹配 1.2.0' changelog_section "$fx/CHANGELOG.md" 1.2

# 美元引号
eq '美元引号' "\$zz\$a'b\$zz\$" "$(dq "a'b")"
eq '正文含标记时换一个' "\$zz1\$x\$zz\$y\$zz1\$" "$(dq 'x$zz$y')"

# compose：只改 app 的 image 行
tmp=$(mktemp -d); cp "$fx/compose.yaml" "$tmp/compose.yaml"
ZZ_DIR="$tmp"
ok '改 compose' set_compose_image 1.20.10
eq 'app 改了' '    image: zhengze-app:1.20.10' "$(sed -n 4p "$tmp/compose.yaml")"
eq 'migrate 没动' '    image: zhengze-app:1.20.9' "$(sed -n 7p "$tmp/compose.yaml")"
printf 'services:\n  app:\n    image: zhengze-app:${ZZ_VERSION:-latest}\n' > "$tmp/compose.yaml"
no '没有字面版本 → 失败且不改' set_compose_image 1.20.10
eq '原文件不变' '    image: zhengze-app:${ZZ_VERSION:-latest}' "$(sed -n 3p "$tmp/compose.yaml")"
rm -rf "$tmp"

# 分块路径
eq '分块路径' "$(printf '/assets/a.js\n/assets/b.js\n/assets/c.js\n/x/d.js')" "$(printf './a.js\nb.js\nassets/c.js\n/x/d.js\n//cdn/e.js\nnode_modules/f.js\n../g.js\n' | resolve_refs /assets)"

echo "通过 $pass，不通过 $failn"
[ "$failn" -eq 0 ]
