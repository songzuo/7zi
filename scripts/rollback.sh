#!/bin/bash
# ============================================
# 7zi 应用回滚脚本
# 用途: 在部署失败时快速回滚到上一版本
# ============================================

set -e

PROJECT_NAME="7zi"
BACKUP_DIR="/var/backups/7zi"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

echo "=========================================="
echo "7zi 回滚工具"
echo "=========================================="

# 检查参数
if [ $# -eq 0 ]; then
  echo "用法: $0 <version|tag|commit>"
  echo "示例: $0 v1.2.3"
  echo "      $0 HEAD~1"
  echo "      $0 abc1234"
  exit 1
fi

TARGET_VERSION=$1

echo "目标回滚版本: $TARGET_VERSION"
echo ""

# 创建备份目录
mkdir -p "$BACKUP_DIR"

# 备份当前状态
echo "正在备份当前状态..."
if [ -d "/var/www/7zi" ]; then
  tar -czf "$BACKUP_DIR/backup_${TIMESTAMP}.tar.gz" -C /var/www/7zi . 2>/dev/null && echo "备份完成: $BACKUP_DIR/backup_${TIMESTAMP}.tar.gz" || echo "备份失败（继续回滚）"
fi

# Docker 回滚
if docker compose ps 2>/dev/null | grep -q "7zi-frontend"; then
  echo ""
  echo "检测到 Docker Compose，执行 Docker 回滚..."
  cd /var/www/7zi
  
  # 停止当前服务
  docker compose down
  
  # 拉取目标版本镜像（如果支持标签）
  if docker images | grep -q "7zi-frontend:${TARGET_VERSION}"; then
    echo "使用本地镜像: 7zi-frontend:${TARGET_VERSION}"
    docker tag "7zi-frontend:${TARGET_VERSION}" "7zi-frontend:latest"
  else
    echo "拉取镜像: 7zi-frontend:${TARGET_VERSION}"
    docker pull "7zi-frontend:${TARGET_VERSION}" 2>/dev/null || echo "镜像拉取失败，继续使用 latest"
  fi
  
  # 启动服务
  docker compose up -d
  
  # 等待健康检查
  echo "等待服务启动..."
  for i in {1..30}; do
    if curl -f http://localhost:3006/api/health >/dev/null 2>&1; then
      echo "服务健康检查通过"
      break
    fi
    sleep 2
  done
fi

# PM2 回滚
if command -v pm2 >/dev/null 2>&1; then
  echo ""
  echo "检测到 PM2，执行 PM2 回滚..."
  
  # 切回指定版本（在代码仓库中）
  if [ -d "/var/www/7zi/.git" ]; then
    cd /var/www/7zi
    git fetch origin
    git checkout "$TARGET_VERSION" || echo "Git checkout 失败，尝试使用现有代码"
  fi
  
  # 重新构建
  npm ci --production 2>/dev/null || npm install --production
  
  # 重启 PM2
  pm2 reload ecosystem.config.production.js --env production --update-env
  pm2 save
  
  echo "PM2 回滚完成"
fi

# 数据库迁移回滚（如果存在）
if [ -f "/var/www/7zi/package.json" ]; then
  echo ""
  echo "检查数据库迁移回滚..."
  cd /var/www/7zi
  if grep -q "db:migrate:down" package.json 2>/dev/null; then
    npm run db:migrate:down 2>/dev/null || echo "数据库回滚跳过（无 down 命令）"
  fi
fi

echo ""
echo "=========================================="
echo "回滚完成！"
echo "版本: $TARGET_VERSION"
echo "备份位置: $BACKUP_DIR/backup_${TIMESTAMP}.tar.gz"
echo "=========================================="

# 验证服务
echo ""
echo "服务状态验证:"
if curl -f http://localhost:3006/api/health >/dev/null 2>&1; then
  echo "✓ 健康检查通过"
else
  echo "✗ 健康检查失败，请手动检查"
fi

exit 0
