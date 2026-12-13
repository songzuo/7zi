# T972 — 7zi-frontend 完整 Docker 构建修复（2026-12-13）

## 结论

| 项 | 结果 |
|---|---|
| 完整构建 | ✅ `docker build -f 7zi-frontend/Dockerfile 7zi-frontend` 成功（镜像 `t972-fe-full-node22`），Next.js webpack 构建完成并导出 runner 镜像 |
| `next-intl` 未声明 | ✅ 源码 `src/app/admin/rate-limit/page.tsx` 引用 `next-intl`，前端清单原未声明；已按根仓已用版本补 `"next-intl": "^4.17.0"` 并以隔离目录 `pnpm install --lockfile-only` 同步锁文件（实际解析 4.17.2） |
| `tailwindcss` 未声明 | ✅ `globals.css`/PostCSS 需要 `tailwindcss`，前端仅声明 `@tailwindcss/postcss`（其依赖中含 tailwindcss，但 pnpm 隔离链接下不可达）；已按已锁定版本补 devDependency `"tailwindcss": "^4.2.2"` 并同步锁文件 |
| builder 缺 pnpm | ✅ 主 Dockerfile builder 阶段未启用 Corepack 即运行 `pnpm install`，干净镜像报 `pnpm: not found`；补 `corepack enable && corepack prepare pnpm@10.32.1 --activate` |
| 默认构建模式 | ✅ 默认明确使用 `npx next build --webpack`；Next 16 Turbopack 在容器内处理 PostCSS 时子进程异常退出，仅显式 `TURBOPACK_ENABLED=1` 时使用 Turbopack；此口径与两个 optimized Dockerfile 一致 |

## 验证证据

- 隔离目录生成锁文件：`pnpm install --lockfile-only --ignore-scripts` 成功，仅既存 peer 警告。
- 完整 Docker 构建成功，最终镜像已命名 `docker.io/library/t972-fe-full-node22`。
- 本机旧 `node_modules` 存在历史残留链接，不能代替干净容器验证；结论以 Docker 结果为准。

## 合规

- 仅修改 `7zi-frontend/Dockerfile`、`7zi-frontend/package.json`、`7zi-frontend/pnpm-lock.yaml` 与本报告。
- 未删除或改名既有依赖；新增的两项均为源码/PostCSS 已在使用的运行时或构建依赖，版本与仓内既有锁定/根仓口径一致。
- 备份：`/tmp/t971-fe-package.json.bak`、`/tmp/t971-fe-pnpm-lock.yaml.bak`、`/tmp/t972-fe-package-before-tailwind.json`、`/tmp/t972-fe-pnpm-lock-before-tailwind.yaml`。
