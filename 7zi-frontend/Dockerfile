# ============================================
# Stage 1: Dependencies
# ============================================
FROM node:22-alpine AS deps

# Set working directory
WORKDIR /app

# Install dependencies only when needed
COPY package.json pnpm-lock.yaml ./

# Corepack 启用 pnpm（版本由 package.json 的 packageManager 字段锁定：pnpm@10.32.1）
RUN corepack enable && corepack prepare pnpm@10.32.1 --activate

# Install dependencies（仅生产依赖，builder 阶段再全量安装）
RUN pnpm install --frozen-lockfile --prod

# ============================================
# Stage 2: Builder
# ============================================
FROM node:22-alpine AS builder

WORKDIR /app

# Copy dependencies from deps stage（含 pnpm 虚拟存储 .pnpm，随镜像层一并带走）
COPY --from=deps /app/node_modules ./node_modules
COPY package.json pnpm-lock.yaml .npmrc ./

# 补全 devDependencies（构建需要 typescript/postcss 等工具链）
RUN corepack enable && corepack prepare pnpm@10.32.1 --activate && pnpm install --frozen-lockfile

COPY . .

# Build arguments
ARG NODE_ENV=production
ARG TURBOPACK_ENABLED=0

ENV NODE_ENV=${NODE_ENV}
ENV TURBOPACK_ENABLED=${TURBOPACK_ENABLED}
ENV NEXT_TELEMETRY_DISABLED=1

# Build the application（默认 webpack：Next 16 Turbopack 在容器内处理 PostCSS 时
# 子进程异常退出；仅显式 TURBOPACK_ENABLED=1 时使用 Turbopack）
RUN if [ "$TURBOPACK_ENABLED" = "1" ]; then \
      npx next build --turbo; \
    else \
      npx next build --webpack; \
    fi

# ============================================
# Stage 3: Production Runner
# ============================================
FROM node:22-alpine AS runner

WORKDIR /app

# Create non-root user for security
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Set environment to production
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Copy necessary files from builder
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

# Change ownership to nextjs user
RUN chown -R nextjs:nodejs /app

# Switch to non-root user
USER nextjs

# Expose port
EXPOSE 3000

# Set environment variables
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 \
    CMD node -e "require('http').get('http://localhost:3000/api/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Start the application
CMD ["node", "server.js"]
