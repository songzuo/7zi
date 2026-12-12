# T950 · Docker 镜像构建口径与环境注入链收口（2026-12-13）

> 范围：根 `Dockerfile`、`deploy/docker/Dockerfile`、`.dockerignore` 及为验证构建暴露的依赖声明问题。本文只记录构建口径修复与验证证据，不包含任何凭据值；未改 `.env.production`。

## 1. 已修复

| 事项 | 修复 | 证据 |
|---|---|---|
| 生产构建仍用损坏的 npm 锁 | 两份生产 Dockerfile 统一改为 `corepack enable` + `pnpm install --frozen-lockfile [--prod]`，并复制 `pnpm-workspace.yaml`（承载 overrides 与构建脚本白名单） | 隔离冒烟：pnpm 10.32.1 冻结安装 exit 0，`better-sqlite3`/`sharp` 原生模块可加载 |
| `compose` 环境注入失效 | 删除 `environment: KEY=${KEY:-}` 空透传——实测它会覆盖 `env_file`；`DATABASE_PATH` 默认改为容器内 `/data/7zi-database.sqlite` 并在根 compose 补 `./data:/data` 卷 | Compose v1/v2 实际渲染已验证；`tests/unit/scripts/compose-env-injection.test.ts` 6/6 绿 |
| `deploy.sh` 静默降级 | 生产/预检测从“警告”改为阻断 5 类高风险变量：`CSRF_SECRET_KEY`、`ENCRYPTION_MASTER_KEY`、`AUDIT_LOG_SIGNING_KEY`、`(JWT_SECRET ∨ AGENT_ENCRYPTION_SECRET)`、`DATABASE_PATH` 有效性；只报变量名，不输出值 | `bash -n deploy.sh` 通过；冲突处理见 `deploy.sh:118-210` |
| `clsx` 未声明依赖 | 3 个 dashboard 组件直接引用 `clsx`，但 `package.json`/`pnpm-lock.yaml` 未声明；本地旧 `node_modules` 残留顶层副本掩盖了问题，pnpm 严格布局下构建失败。已将 `clsx@2.1.1` 声明为直接依赖并同步 pnpm 锁（`package.json` 仅 +1 行） | 干净目录 `pnpm install --frozen-lockfile --prod` exit 0，`node_modules/clsx` 存在，`require('clsx')` 输出正常 |

## 2. 构建上下文更正

曾试验把 `7zi-frontend/` 加入 `.dockerignore` 以加速上下文传输，随后发现根 `src/lib/automation/automation-engine.ts` 通过相对路径 `../../../7zi-frontend/src/lib/automation/automation-engine` 转导出实现，排除该目录会直接造成 TS2307。该试验已回退，`.dockerignore` 与改动前一致。代价是构建上下文约 5.7MB（5.4G 子应用不进上下文则更慢），但正确性优先；后续若要提速，应修相对导出后在独立任务中处理。

## 3. 未修复：干净构建仍会失败的三处既有问题

完整 Docker 构建（`docker build -t 7zi-root-pnpm:smoke3`，/tmp/docker-build3.log）已能通过依赖安装与编译阶段（`✓ Compiled successfully`），最终在 TypeScript 检查阶段因以下既有问题失败。三者与本次 pnpm/环境注入修复无关，但说明当前主干在干净环境下本就无法完成镜像构建（本地通过依赖残留的 `node_modules` 掩盖）：

1. **`ws` 未声明直接依赖** — `src/lib/collab/server/server.ts`、`src/lib/message-queue/api/websocket-api.ts` 直接 `import 'ws'`，但根 `package.json` 仅在 `pnpm.overrides` 里限制 `ws>=8.23.0`，未声明为直接依赖。本地顶层存在 `ws@8.21.3` 残留副本（与 overrides 下限冲突）。建议：声明 `ws`（并视需要补 `@types/ws`）为直接依赖，或改走既有 socket.io 中间层。
2. **`three/src/math/Vector3.js` 深路径类型缺失** — `KnowledgeLatticeScene.tsx` 引用 three 的内部路径，`@types/three@0.183.1` 未给该子路径提供声明（TS7016）。建议：改从 `three` 根导出 `Vector3`（`import { Vector3 } from 'three'`），three 0.183 已在根导出类型。
3. **相对路径跨应用转导出** — `src/lib/automation/automation-engine.ts` 转导出 `7zi-frontend/` 实现。生产镜像必须保留该子应用源码，或将实现迁回根 `src/`。当前 `.dockerignore` 保持原状以维持这一依赖。

另：构建中的 Turbopack “Overly broad patterns” 警告（`avatar.ts` 动态路径）只是警告，不是本次失败原因。

## 4. 下一步建议（独立任务）

- T951（建议）：补齐 `ws` 直接依赖声明与 three 根导出修复，跑一遍干净目录 `pnpm install --frozen-lockfile + pnpm build`，再重跑完整 Docker 构建至镜像生成。
- 在此之前，不要宣称生产镜像可构建；现有 T948 注入链修复的 compose 渲染与回归测试已独立验证。
