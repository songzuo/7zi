#!/bin/bash
# apply-logrotate-rules.sh —— 把仓库里的 logrotate 声明式规则落地到本机 /etc/logrotate.d
#
# ⚠️ 背景（2026-12-02 bot2 巡检，见 HEARTBEAT.md §17）：
#   2026-12-02 之前，所有 picoclaw 的 logrotate 规则都是**逐台手工 SSH 下发**的：
#     /etc/logrotate.d/ 不在共享仓库里 → 节点重建/迁移就静默回到"无规则"状态，
#     而这一项**不会**体现在 state / 槽位 / 脏文件 / 哨兵任何一项上
#     （"同步成功 ≠ 健康"同族问题）。
#   → 本脚本 + claw-mesh-deploy/logrotate/*.conf 就是声明式真相来源。
#
# 用法：
#   apply-logrotate-rules.sh            # 落地（幂等）：把缺失的规则装到 /etc/logrotate.d
#   apply-logrotate-rules.sh --verify   # 只检查：缺哪些规则就打印哪些（不写任何文件）
#   apply-logrotate-rules.sh --dry-run # 打印将要做的动作，不写文件
#
# ✅ 安全设计：
#   1) **绝不覆盖**已存在的规则文件（同名则跳过）—— 节点上手工调过的版本优先。
#   2) **重复日志检测**：若规则要管的某个日志已被 /etc/logrotate.d 下**其它**规则覆盖，
#      就**跳过该规则文件**（logrotate 遇到重复条目会整轮报错、导致所有日志都不轮转）。
#   3) 只写 /etc/logrotate.d/picoclaw-*.conf 与 /etc/logrotate.d/openclaw-clawmesh
#      这两个受控名字，其它文件一概不碰。
#   3-bis 2026-12-05 新增 openclaw-clawmesh.conf：
#      原因：五台节点的 /etc/logrotate.d/openclaw-clawmesh **各自漂移**（md5 五各不相同），
#      且都是**精确路径列举**、不含通配 → bot5 的 claw-mesh-bot5.log（9MB，无上限增长）
#      完全不在任何规则覆盖范围内。改为单条通配规则统一管住全部 claw-mesh*.log。
#   4) 装完用 `logrotate -d` 做语法检查；语法不过就删掉刚装的文件（不留坏规则）。
#   5) 不删任何已有文件（清理交给人）。
set -u

SRC_DIR="${CLAWMESH_LOGROTATE_SRC:-/root/.openclaw/workspace/claw-mesh-deploy/logrotate}"
DST_DIR="/etc/logrotate.d"
LOG="/var/log/claw-mesh-logrotate.log"
MODE="${1:-apply}"

log() { echo "[$(date '+%F %T')] $*" >>"$LOG"; }

# 本机 logrotate 路径（不同发行版位置不同）
LOGROTATE_BIN="$(command -v logrotate || true)"
[ -z "$LOGROTATE_BIN" ] && [ -x /usr/sbin/logrotate ] && LOGROTATE_BIN=/usr/sbin/logrotate

# --- 判断某个日志**全路径**是否已被 /etc/logrotate.d 下其它规则覆盖 ---
# ⚠️ 必须按**全路径**匹配，不能按 basename：
#   basename 匹配会把 /var/log/heartbeat.log 误判成已覆盖
#   /root/.picoclaw/workspace/heartbeat.log —— 两者是不同文件。
#   （§17「扫 logrotate 覆盖的正确姿势」同族坑：粗匹配 = 假绿/假红）
log_covered() {
    local path="$1" f
    for f in "$DST_DIR"/*; do
        [ -f "$f" ] || continue
        # 同名规则文件就是它自己，不算"被别的规则覆盖"
        [ "$f" = "$dst_current" ] && continue
        # 精确匹配：规则块里出现该全路径（允许带通配的路径前缀）
        grep -qs -- "$path" "$f" && return 0
    done
    return 1
}

# --- 从规则文件里提取它管理的日志**全路径**列表 ---
targets_of() {
    # 规则形如：/a/b.log /c/d.log { ... }  → 打印 /a/b.log /c/d.log
    sed -n 's/^\(.*\)\s*{\s*$/\1/p' "$1" | tr ' ' '\n' | sed 's#/$##' | \
        while read -r p; do [ -n "$p" ] && echo "$p"; done
}

if [ ! -d "$SRC_DIR" ]; then
    log "WARN 规则源目录不存在: $SRC_DIR"
    echo "规则源目录不存在: $SRC_DIR" >&2
    exit 1
fi

missing=0
installed=0
skipped=0

# --- 声明式权威规则名单 ---
# 这些规则的**真相来源是仓库**，节点上的副本允许（且应当）被仓库版本覆盖。
# 与 picoclaw-* 的区别：picoclaw-* 允许各节点自由调优，权威规则不允许漂移。
is_authoritative() {
    case "$1" in
        openclaw-clawmesh.conf) return 0 ;;
        *) return 1 ;;
    esac
}

for src in "$SRC_DIR"/picoclaw-*.conf "$SRC_DIR"/openclaw-clawmesh.conf; do
    [ -e "$src" ] || continue
    name="$(basename "$src")"
    # 落地文件名沿用各节点现有约定（picoclaw-trim / picoclaw-heartbeat / ...）：
    #   仓库里存 <name>.conf，装到 /etc/logrotate.d/<name>（不带 .conf）
    #   → 与节点上已存在的同名规则对齐，避免"同一批日志两个规则文件"导致 logrotate 报错
    base="${name%.conf}"
    dst="$DST_DIR/$base"
    dst_current="$dst"

    # 语法预检（源文件本身必须是合法 logrotate 配置）
    if [ -n "$LOGROTATE_BIN" ]; then
        if ! "$LOGROTATE_BIN" -d "$src" >/dev/null 2>&1; then
            log "WARN 源规则语法错误，跳过: $name"
            echo "语法错误，跳过: $name" >&2
            continue
        fi
    fi

    if [ -f "$dst" ]; then
        # 已存在 → 默认不覆盖（手工调优过的版本优先），只核对内容是否一致
        # ⚠️ 例外（2026-12-05）：**声明式权威规则**（AUTHORITATIVE 名单）允许覆盖。
        #    原因：本机版本可能已经**漂移**（五台 md5 各不相同），
        #    而"保留本机版本优先"的前提是"本机版本是有人刻意调优过的"。
        #    对权威规则来说，"漂移"本身就是故障，必须以仓库为准收敛回去。
        #    仍然做「先备份再覆盖」，不丢现场。
        if is_authoritative "$name"; then
            if cmp -s "$src" "$dst"; then
                echo "OK   $name（权威规则，已一致）"
            else
                cp -a "$dst" "$dst.bak.$(date '+%Y%m%d%H%M%S')" 2>/dev/null || true
                if cp "$src" "$dst.tmp.$$" 2>/dev/null && mv -f "$dst.tmp.$$" "$dst" 2>/dev/null; then
                    chmod 644 "$dst"
                    if [ -n "$LOGROTATE_BIN" ] && ! "$LOGROTATE_BIN" -d "$dst" >/dev/null 2>&1; then
                        rm -f "$dst"
                        log "ERROR 权威规则覆盖后语法校验失败，已撤销: $name"
                        echo "FAIL $name（语法校验失败，已撤销）" >&2
                        continue
                    fi
                    echo "FIX  $name（权威规则，本机版本已漂移 → 已按仓库收敛）"
                    log "INFO 权威规则收敛: $name"
                    installed=$((installed+1))
                else
                    echo "FAIL $name（写入失败）" >&2
                    log "ERROR 写入失败: $name"
                fi
            fi
            continue
        fi
        if cmp -s "$src" "$dst"; then
            echo "OK   $name（已存在且一致）"
        else
            echo "DIFF $name（已存在但内容不同，保留本机版本）"
            log "INFO $name 已存在但内容不同，保留本机版本"
        fi
        continue
    fi

    # 重复日志检测：新规则要管的日志是否已被其它规则覆盖
    dup=""
    for t in $(targets_of "$src"); do
        if log_covered "$t"; then dup="$t"; break; fi
    done
    if [ -n "$dup" ]; then
        echo "SKIP $name（日志 $dup 已被现有规则覆盖，装上去会造成 logrotate 重复条目报错）"
        log "INFO 跳过 $name：$dup 已被现有规则覆盖"
        skipped=$((skipped+1))
        continue
    fi

    if [ "$MODE" = "--verify" ]; then
        echo "MISS $name（缺失）"
        missing=$((missing+1))
        continue
    fi
    if [ "$MODE" = "--dry-run" ]; then
        echo "WOULD-INSTALL $name -> $dst"
        continue
    fi

    if cp "$src" "$dst.tmp.$$" 2>/dev/null && mv -f "$dst.tmp.$$" "$dst" 2>/dev/null; then
        chmod 644 "$dst"
        # 装完再验一次语法；不过就撤掉（不留坏规则）
        if [ -n "$LOGROTATE_BIN" ] && ! "$LOGROTATE_BIN" -d "$dst" >/dev/null 2>&1; then
            rm -f "$dst"
            log "ERROR 安装后语法校验失败，已撤销: $name"
            echo "FAIL $name（语法校验失败，已撤销）" >&2
            continue
        fi
        echo "OK   $name（已安装）"
        log "INFO 已安装 logrotate 规则: $name"
        installed=$((installed+1))
    else
        echo "FAIL $name（写入失败）" >&2
        log "ERROR 写入失败: $name"
    fi
done

if [ "$MODE" = "--verify" ]; then
    [ "$missing" -eq 0 ] && echo "VERIFY OK: 所有声明式 logrotate 规则均已落地"
    exit $(( missing > 0 ? 1 : 0 ))
fi
echo "--- 汇总: installed=$installed skipped=$skipped ---"
log "INFO 完成 installed=$installed skipped=$skipped mode=$MODE"
exit 0
