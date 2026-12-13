# T970 — 7zi-frontend Docker 基线对齐 Node 22（2026-12-13）

## 结论

| 项 | 结果 |
|---|---|
| 基础镜像 | 三个保留 Dockerfile 的全部 `FROM node:20-*` 已改为 `node:22-*`，与根 Dockerfile 和前端 `engines.node>=22.0.0` 一致 |
| 重复文件 | 删除 `7zi-frontend/Dockerfile.production.optimized`（与 `Dockerfile.optimized` 逐字相同）；根 CI/安全扫描引用的是 `Dockerfile.optimized`，活动 compose 引用主 `Dockerfile`，无活动配置引用被删文件 |
| Alpine 用户语法 | `Dockerfile.production-optimized` runner 原用 Debian 式 `addgroup --system/--gid`、`adduser --system/--uid/--gid`，在 Alpine/BusyBox 下失败；改为 BusyBox 语法 `addgroup -S -g 1001`、`adduser -S -u 1001 -G nodejs` |
| deps 构建 | 主 `Dockerfile --target deps` 通过（pnpm frozen-lockfile 安装成功）；`Dockerfile.optimized --target deps` 通过 |
| 完整 production 构建 | 未通过：`src/app/admin/rate-limit/page.tsx` 引用未声明的 `next-intl`（既存依赖缺口，与 Node 22 基线无关）；已在收口汇报中登记为后续项，本批不擅自新增依赖/改锁文件 |

## 验证

- `docker build --target deps -f 7zi-frontend/Dockerfile 7zi-frontend`：成功（镜像 `t970-fe-deps-node22`）。
- `docker build --target deps -f 7zi-frontend/Dockerfile.optimized 7zi-frontend`：成功（镜像 `t970-fe-opt-deps`）。
- `docker build -f 7zi-frontend/Dockerfile.production-optimized 7zi-frontend`：runner 用户创建错误已修复；后续 builder 编译暴露 `next-intl` 未声明，构建在 webpack 阶段失败（既存问题）。
