#!/usr/bin/env bash
# T614 防复发机制：根目录过程/临时产物自动归档清理
# 用法:
#   bash tools/cleanup-root-junk.sh          # 干跑（只打印动作，默认）
#   bash tools/cleanup-root-junk.sh --apply  # 真执行（先备份到 archive/<日期>-root-hygiene/）
# 铁律: 只操作「未跟踪」文件（git ls-files --others）；已跟踪文件一律不碰。
#       绝不用 git clean；删除走 tar 备份 + 逐文件 rm。
# 策略:
#   - DEV_TASKS_*.md       未跟踪的保留根目录最近 10 个，其余移 docs/process/dev-tasks/
#   - SCHEDULER_STATE_*.md 未跟踪的保留最近 5 个，其余移 docs/process/scheduler-state/
#   - T<数字>* 过程文档     未跟踪的全部移 docs/process/task-reports/
#   - 临时脚本/日志/.baseline/FAIL 快照/.bak 快照/__pycache__ → 打包备份后删除
APPLY=0; [ "${1:-}" = "--apply" ] && APPLY=1
cd "$(git rev-parse --show-toplevel)" || exit 1
TS=$(date +%Y%m%d)
BK="archive/${TS}-root-hygiene"
echo "[cleanup-root-junk] apply=$APPLY backup=$BK (只处理未跟踪文件)"
mkdir -p docs/process/dev-tasks docs/process/scheduler-state docs/process/task-reports

# 根目录未跟踪文件（仅根级，含中文文件名用 -z）
ROOT_UNTRACKED=$(mktemp)
trap 'rm -f "$ROOT_UNTRACKED"' EXIT
git ls-files --others --exclude-standard -z -- ':!*/' | tr '\0' '\n' > "$ROOT_UNTRACKED"

# keep_recent_newest <pattern> <keep_n> <dest>
keep_recent_newest () {
  local pat=$1 keep=$2 dest=$3
  local -a files=()
  while IFS= read -r f; do case "$f" in $pat) files+=("$f");; esac; done < "$ROOT_UNTRACKED"
  local total=${#files[@]} i=0
  for f in "${files[@]}"; do
    i=$((i+1))
    if [ "$i" -gt "$(( total - keep ))" ]; then echo "KEEP    $f"
    else
      echo "ARCHIVE $f -> $dest/"
      [ $APPLY -eq 1 ] && mv -n -- "$f" "$dest/$(basename -- "$f")"
    fi
  done
}
keep_recent_newest 'DEV_TASKS_*.md'      10 docs/process/dev-tasks
keep_recent_newest 'SCHEDULER_STATE_*.md' 5 docs/process/scheduler-state

# T 系列过程文档（未跟踪）全部归档
while IFS= read -r f; do
  case "$f" in T[0-9]*)
    echo "ARCHIVE $f -> docs/process/task-reports/"
    [ $APPLY -eq 1 ] && mv -n -- "$f" "docs/process/task-reports/$(basename -- "$f")"
    ;;
  esac
done < "$ROOT_UNTRACKED"

# 临时/垃圾（未跟踪）：打包备份 → 逐文件 rm
JUNK=$(mktemp); trap 'rm -f "$ROOT_UNTRACKED" "$JUNK"' EXIT
while IFS= read -r f; do
  case "$f" in
    .scratch-*|.t*_fail.txt|.t*_fails.md|.t*_notes.md|*_fail.txt|*_fail_base.txt|t*_f.txt|T*_fails.md|T*_notes.md|HEARTBEAT.md.bak-*|*.bak.*|*.corrupt.*.bak|zz-*.test.ts|tmp-*.test.ts|__dbg.test.ts|*_dbg*.test.ts|*.pyc)
      printf '%s\n' "$f" >> "$JUNK" ;;
  esac
done < "$ROOT_UNTRACKED"
# .baseline/ 目录（未跟踪）整体入包
if [ -d .baseline ]; then find .baseline -type f >> "$JUNK"; fi
git ls-files --others --exclude-standard | grep -E '\.bak(\.|$)' | grep -vE '^(vendor|node_modules)/' >> "$JUNK" || true
sort -u "$JUNK" -o "$JUNK"
if [ -s "$JUNK" ]; then
  if [ $APPLY -eq 1 ]; then
    mkdir -p "$BK"
    tar -czf "$BK/temp-junk-$TS.tar.gz" -T "$JUNK" && echo "[backup] $BK/temp-junk-$TS.tar.gz"
    cp "$JUNK" "$BK/DELETED-MANIFEST.txt"
    while read -r f; do [ -f "$f" ] && rm -f -- "$f"; done < "$JUNK"
    rmdir .baseline 2>/dev/null
    find . tools -name __pycache__ -type d -not -path './vendor/*' -not -path './node_modules/*' -empty -delete 2>/dev/null
  else
    echo "[dry-run] 会删除(备份后):"; cat "$JUNK"
  fi
else
  echo "[dry-run] 无临时垃圾待清理"
fi
echo "[cleanup-root-junk] done. apply=$APPLY"
