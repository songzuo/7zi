#!/bin/bash
# claw-mesh-state-protect.sh —— 保护「运行态 state 文件」不被 git 流程回滚
#
# 背景（2026-12-12 bot5 巡检实测定位）：
#   各节点工作区 /root/.openclaw/workspace 本身是 git 仓库（botmem / 7zi），
#   而 memory/claw-mesh-state.json 是**运行态文件**——Claw-Mesh 同步脚本每轮
#   （bot2/3/4/6 每 4 小时、bot5 每 15 分钟）用 `cat >` 直接重写它。
#   同一工作区里还有开发 agent 持续提交（docs/test/chore 等），它们的
#   `git checkout -- .` / `git reset --hard` 会把**尚未提交**的运行态文件
#   还原成 HEAD 里的旧值。
#
#   症状（bot6 实测）：文件 mtime 每 5 分钟跳动（watchdog 的 sed 只改 status），
#   但 lastSync 停在 13 小时前 → 巡检 §2「lastSync 距今不超过 6 小时」**永久误报**，
#   而真实同步完全正常（仓库副本 lastSync 是新鲜的）。
#   → 这是典型的「mtime 新鲜 = 假绿」。
#
# 处置：
#   1) 给该路径打 skip-worktree 标记 → git 的 checkout/reset/clean 不再回滚它；
#      代价：该文件不再出现在 git status 里（正是我们想要的：运行态文件不进版本控制）。
#   2) 若仍发现 lastSync 陈旧（>6 小时），从**权威副本**
#      /root/.openclaw/work/botmem-upload/botmem/<本机节点名>/memory/claw-mesh-state.json
#      回填（并校验 machine 字段等于本机节点名，防止串台）。
#
# 安全边界：
#   - 只写 memory/claw-mesh-state.json 一个文件，绝不碰其它文件；
#   - 不执行任何 push / reset --hard / clean；
#   - 回填前必须校验 machine 字段 == 本机节点名，否则放弃回填。
#
# 用法：claw-mesh-state-protect.sh [节点名]
# 退出码：0 正常；1 出现异常但已记录；2 参数/环境问题

set -u

MACHINE="${1:-}"
WORKDIR="${WORKDIR:-/root/.openclaw/workspace}"
STATE_REL="memory/claw-mesh-state.json"
STATE_FILE="$WORKDIR/$STATE_REL"
CLONE_ROOT="${CLONE_ROOT:-/root/.openclaw/work/botmem-upload/botmem}"
LOG="/var/log/claw-mesh-state-protect.log"
MAX_AGE=21600   # 6 小时：与巡检 §2 的新鲜度口径一致

log() { echo "[$(date '+%F %T')] [$MACHINE] [STATE-PROTECT] $*" >>"$LOG"; }

[ -d "$WORKDIR" ] || { log "❌ 工作区不存在: $WORKDIR"; exit 2; }

# --- 节点名：优先参数，其次 state 里的 machine，最后从 /etc/hosts 反查 ---
if [ -z "$MACHINE" ]; then
    MACHINE=$(python3 -c "
import json,sys
try:
    print(json.load(open('$STATE_FILE')).get('machine',''))
except Exception:
    print('')
" 2>/dev/null)
fi
[ -z "$MACHINE" ] && { log "⚠️ 无法判定本机节点名，跳过"; exit 2; }

cd "$WORKDIR" || { log "❌ 无法进入 $WORKDIR"; exit 2; }

# --- 1) 打 skip-worktree 标记（幂等） ---
if git ls-files --error-unmatch "$STATE_REL" >/dev/null 2>&1; then
    cur=$(git ls-files -v "$STATE_REL" | awk '{print $1}')
    if [ "$cur" != "S" ]; then
        git update-index --skip-worktree "$STATE_REL" 2>/dev/null \
            && log "✅ 已为 $STATE_REL 打上 skip-worktree（防 git 回滚）" \
            || log "⚠️ skip-worktree 设置失败"
    fi
fi

# --- 2) 检查 lastSync 新鲜度，必要时从权威副本回填 ---
[ -f "$STATE_FILE" ] || { log "⚠️ state 文件不存在: $STATE_FILE"; exit 1; }

# 用 python 解析 JSON（不靠 grep —— 冒号后有没有空格都会失配）
last_sync=$(python3 -c "
import json,sys
try:
    print(json.load(open('$STATE_FILE')).get('lastSync',''))
except Exception:
    print('')
" 2>/dev/null)
if [ -z "$last_sync" ]; then
    log "⚠️ state 文件里没有 lastSync 字段"
    exit 1
fi

ts=$(date -d "$last_sync" +%s 2>/dev/null)
if [ -z "$ts" ]; then
    log "⚠️ lastSync 无法解析: $last_sync"
    exit 1
fi

age=$(( $(date +%s) - ts ))
if [ "$age" -le "$MAX_AGE" ]; then
    # 正常路径也留一行日志：巡检据此确认「守护确实在跑」，
    # 而不是靠「没有日志」来推断（无日志 = 无事发生 ≠ 没跑）。
    log "✅ state 正常（lastSync=${last_sync}，${age}s 前）"
    exit 0
fi

# 陈旧 → 从仓库权威副本回填
AUTH="$CLONE_ROOT/$MACHINE/$STATE_REL"
if [ ! -f "$AUTH" ]; then
    log "❌ lastSync 陈旧 ${age}s 且无权威副本可回填: $AUTH"
    exit 1
fi

auth_machine=$(python3 -c "
import json,sys
try:
    print(json.load(open('$AUTH')).get('machine',''))
except Exception:
    print('')
" 2>/dev/null)

if [ "$auth_machine" != "$MACHINE" ]; then
    log "❌ 权威副本 machine=$auth_machine ≠ 本机 $MACHINE，放弃回填（防串台）"
    exit 1
fi

cp "$AUTH" "$STATE_FILE" && log "🔧 已从权威副本回填 state（原 lastSync 陈旧 ${age}s）" \
    || { log "❌ 回填失败"; exit 1; }

exit 0
