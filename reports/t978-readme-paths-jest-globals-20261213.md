# T978 — README 路径歧义修正 + 根 @jest/globals 清理（2026-12-13）

## 1. README `bin/*.sh` 路径歧义

巡检指出 README 中 `./bin/start-all.sh` 等相对路径会被误认为从仓库根执行，
但实际脚本在 `7zi-backend/bin/`，根目录无 `bin/`。

核查后确认：示例命令块原已有 `cd 7zi-backend` 前置行，执行路径本身正确；
歧义只在端口分配表的列标题 `` `bin/start-*.sh` ``。已改为
`` `7zi-backend/bin/start-*.sh` ``，并在命令块前加一行显式警告。

## 2. 「INDEX 未收录 DEV_TASK_LOG_20261212.md」是误报

该文件存在于磁盘，但被 `.gitignore:144 DEV_TASK_*.md` 忽略（本地任务日志，不入库）。
`scripts/gen-docs-index.mjs` 的收录口径为 git 跟踪文件（见脚本头注释），
`--check` 通过即口径一致。补录会与自动生成区块冲突，故不补。

## 3. 根依赖 `@jest/globals` 清理

| 项 | 结果 |
|---|---|
| 引用复核 | 根 `src/`、`tests/`、`scripts/`、`e2e/` 全部无 `@jest/globals` 或 `jest` 的 import；根测试体系是 Vitest |
| 保留项 | `@testing-library/jest-dom` 不动（与 Vitest 兼容层，非 jest 包本体） |
| 删除 | 根 `package.json` 删除 `@jest/globals ^27.5.1`；锁文件同步删除其 11 个传递包（`@jest/*@27.5.1`、`expect@27.5.1`、`jest-diff` 等），共 215 行 |
| 验证 | 隔离目录 `--frozen-lockfile` 安装成功；`tsc --noEmit` exit 0；Vitest 抽样 `T835-inp-optimization.test.ts` 44/44 通过 |
| 备份 | `/tmp/t978-root-package.before-jestglobals.json`、`/tmp/t978-root-pnpm-lock.before-jestglobals.yaml` |

## 合规

仅改 `README.md` 两处说明、根 `package.json`/`pnpm-lock.yaml` 删除无引用声明，新增本报告。
