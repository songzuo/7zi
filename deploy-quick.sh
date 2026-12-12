#!/bin/bash

# ============================================
# 7zi-frontend 快速部署脚本（简化版）
# 用于开发和小型部署场景
# ============================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_HOST="7zi.com"
SERVER_USER="root"
SERVER_PASS="${SSH_PASSWORD:-}"
DEPLOY_PATH="/opt/7zi-frontend"

# 颜色输出
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }
log_step() { echo -e "${BLUE}[STEP]${NC} $1"; }

ssh_cmd() {
    sshpass -p "$SERVER_PASS" ssh -o StrictHostKeyChecking=no "$SERVER_USER@$SERVER_HOST" "$1"
}

# 快速部署（仅同步代码和重启）
quick_deploy() {
    log_info "⚡ 快速部署..."

    # 同步代码
    log_step "同步代码..."
    rsync -avz --delete \
        --exclude '.git' \
        --exclude 'node_modules' \
        --exclude '.next' \
        --exclude 'coverage' \
        --exclude '*.log' \
        -e "sshpass -p "$SERVER_PASS" ssh -o StrictHostKeyChecking=no" \
        "$SCRIPT_DIR/" "$SERVER_USER@$SERVER_HOST:$DEPLOY_PATH/"

    # 重启服务
    log_step "重启服务..."
    ssh_cmd "cd $DEPLOY_PATH && docker-compose -f docker-compose.prod.yml restart"

    # 健康检查（与 deploy.sh 对齐，T947）:
    #   生产拓扑下宿主机 localhost:3000 不可达（源站实测 -> 000），应用只在容器内
    #   监听 3000，对外仅 nginx 80/443。旧口径 `curl http://localhost:3000/` 会误判失败。
    #   改为三层判定：容器运行 -> 容器内 exec 探活 127.0.0.1:3000/api/health（权威依据）
    #   -> 经 nginx 公开入口 /api/health（仅告警；须带浏览器 UA，Cloudflare/WAF 拦截默认 curl UA）
    log_step "健康检查..."
    local max_attempts=10
    local attempt=1
    local healthy=0
    local BROWSER_UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    while [ $attempt -le $max_attempts ]; do
        # 1) 定位运行中的 7zi-frontend 容器（蓝绿槽位名 7zi-frontend-blue/-green 亦匹配前缀）
        local container
        container=$(ssh_cmd "docker ps --filter 'name=7zi-frontend' --filter 'status=running' --format '{{.Names}}' | head -1" 2>/dev/null | tr -d '\r\n' || true)
        # 2) 容器内自检（权威依据）
        if [ -n "$container" ] && ssh_cmd "docker exec $container node -e \"require('http').get('http://127.0.0.1:3000/api/health', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))\"" >/dev/null 2>&1; then
            log_info "✅ 容器内健康检查通过 ($container: 127.0.0.1:3000/api/health)"
            # 3) 公开入口探活（经 nginx；仅告警，蓝绿切换前新槽位未挂 upstream 时可能尚未通）
            if ssh_cmd "curl -sf --max-time 15 -A '$BROWSER_UA' -H 'Host: 7zi.com' http://127.0.0.1/api/health > /dev/null 2>&1"; then
                log_info "✅ 公开入口健康检查通过 (nginx /api/health)"
            else
                echo "⚠️  公开入口探活未通过（容器内已通过）；若刚切换流量请稍后复核"
            fi
            healthy=1
            break
        fi
        echo "尝试 $attempt/$max_attempts..."
        sleep 3
        attempt=$((attempt + 1))
    done

    if [ "$healthy" -ne 1 ]; then
        log_error "❌ 健康检查失败"
        exit 1
    fi

    log_info "快速部署完成"
}

case "${1:-}" in
    deploy)
        quick_deploy
        ;;
    *)
        echo "用法: $0 deploy"
        exit 1
        ;;
esac
