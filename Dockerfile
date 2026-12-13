# ============================================
# 7zi-frontend Dockerfile (优化版)
# 多阶段构建 + Alpine + 生产优化
# ============================================

# ============================================
# Stage 1: Dependencies (依赖安装阶段)
# 统一使用 pnpm（根 packageManager + pnpm-lock.yaml 为准；npm lock 已漂移损坏）。
# pnpm-workspace.yaml 必须随依赖描述一起复制：它承载 overrides 与构建脚本白名单，
# 缺失时 pnpm install 会忽略安全覆盖或报 ERR_PNPM_IGNORED_BUILDS。
# ============================================
FROM node:22-alpine AS deps

WORKDIR /app

# 安装构建依赖（Alpine 兼容性）
# 包含 sharp 和 better-sqlite3 所需的构建工具
RUN apk add --no-cache libc6-compat python3 make g++ vips-dev sqlite-dev \
 && corepack enable

# 先复制依赖描述文件（利用 Docker 缓存层）
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# 仅安装生产依赖。Next standalone 只需要运行时依赖。
RUN pnpm install --frozen-lockfile --prod

# ============================================
# Stage 2: Builder (构建阶段)
# ============================================
FROM node:22-alpine AS builder

WORKDIR /app

# 安装构建工具和依赖
RUN apk add --no-cache libc6-compat python3 make g++ vips-dev sqlite-dev \
 && corepack enable

# 从 deps 阶段复制依赖描述与 pnpm 虚拟存储；
# builder 随后安装完整依赖（含 devDependencies），满足 Next 构建需求。
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./

# 安装全部依赖（构建需要）。--frozen-lockfile 保证与 CI/本地口径一致。
RUN pnpm install --frozen-lockfile

# 复制源代码
COPY . .

# 环境变量
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Turbopack 生产构建配置
# Next.js 16+ 支持 Turbopack 生产构建
# 如需回退到 webpack，设置环境变量: TURBOPACK=0
RUN pnpm run build

# ============================================
# Stage 3: Runner (运行阶段 - 最小化镜像)
# 使用 node:22-alpine + 非 root 用户
# ============================================
FROM node:22-alpine AS runner

WORKDIR /app

# 环境变量
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV TURBOPACK=0
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# 安全：创建非 root 用户
# GID 和 UID 应与构建阶段一致
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# 安装运行时依赖（SQLite 和 sharp 需要的库）
RUN apk add --no-cache sqlite vips

# 复制构建产物（standalone 模式）
# standalone 模式会生成自包含的服务器，包含所有必需的 node_modules
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# 创建数据目录（SQLite 数据库）
RUN mkdir -p /app/data && chown nextjs:nodejs /app/data

# 切换到非 root 用户
USER nextjs

# 暴露端口
EXPOSE 3000

# 优雅停机: 显式声明 SIGTERM (standalone server.js 为 PID 1, 依赖信号转发;
# compose 侧 stop_grace_period: 30s 给在途请求/清理留出窗口)
STOPSIGNAL SIGTERM

# 健康检查（使用 /api/health 端点而不是根路径; 需处理 error/timeout 防挂死,
# 逻辑与 scripts/docker-healthcheck.sh、docker-compose.yml 保持一致）
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD node -e "try{const r=require('http').get('http://localhost:3000/api/health', (res)=>{res.resume();process.exit(res.statusCode===200?0:1)}); r.on('error',()=>process.exit(1)); r.setTimeout(5000, ()=>{r.destroy();process.exit(1)});}catch(e){process.exit(1)}"

# 启动应用
CMD ["node", "server.js"]
