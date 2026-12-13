# T981 — 7zi-backend 包管理器口径对齐（2026-12-13）

## 背景

依赖巡检指出 `7zi-backend/` 等后端目录同时存在 `package-lock.json` 与
`pnpm-lock.yaml`（双锁漂移风险）。核查后确认：

- `backend-ci.yml` 全部 8 处安装命令已是 `pnpm install --frozen-lockfile`，
  缓存与 `cache-dependency-path` 也指向 `pnpm-lock.yaml`（T945 已统一）；
- 两份锁文件当前都未漂移：隔离目录 `npm ci --dry-run` 退出 0、
  `pnpm install --frozen-lockfile` 退出 0；
- 但 README 仍教本地开发用 `npm ci` / `npm test`，与 CI 实际口径不一致。

## 本批处理（不删除任何锁文件）

删除锁文件属不可逆操作，T945 报告已登记「待主人批准后删除」，本批不越权执行。
先消除**文档与 CI 的口径冲突**：

| 位置 | 修正 |
|---|---|
| 环境要求表 | npm 降为「个别子服务临时可用」，主仓与子项目统一 pnpm |
| 锁文件说明 | `7zi-backend/` 改为「用 pnpm + Jest」，并注明遗留 npm 锁文件待批准删除 |
| 快速开始子项目速启 | `npm ci && npm test` → `pnpm install --frozen-lockfile && pnpm test` |
| `7zi-backend/` 章节标题与命令块 | 「npm + Jest」→「pnpm + Jest」，`npm ci` → `pnpm install --frozen-lockfile` |
| 常用命令表 | 后端测试 → `cd 7zi-backend && pnpm test` |
| 技术栈表 | 后端行 → `pnpm test` |
| 后端 CI 门禁章节 | setup/security-audit/lint/audit 全部按 `backend-ci.yml` 实际命令改写；本地等价验证同步 |
| 贡献规范第 3 条 | `npm run lint` / `npm run type-check` → `pnpm run …` |
| 仓库结构树 | `7zi-backend/` 注释「独立 npm 依赖树」→「独立 pnpm 依赖树」 |

## 验证

- `7zi-backend/package.json` 实际脚本齐全：`start/start:websocket/start:workflow/dev/test/test:websocket/test:workflow/lint`；
- `backend-ci.yml` 中 `pnpm install --frozen-lockfile` 出现 8 处；
- `node scripts/gen-docs-index.mjs --check` 通过（未触自动区块）。

## 未处理（需主人批准）

- 删除 `7zi-backend/package-lock.json`（及 `websocket-service/`、`workflow-service/`、
  `workflow-engine/backend/` 下同名遗留文件）；
- 删除后同步清理 `security.yml` 触发路径中的 npm 锁文件条目。
