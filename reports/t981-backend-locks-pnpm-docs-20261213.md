# T981 — 后端锁文件口径核对与文档对齐（2026-12-13）

## 结论

| 项 | 结果 |
|---|---|
| 权威锁文件 | `backend-ci.yml` 全部 job 用 pnpm（`pnpm/action-setup` + `cache: pnpm` + `cache-dependency-path` 指向各子项目 `pnpm-lock.yaml`），故 `7zi-backend/pnpm-lock.yaml` 及其子服务 pnpm 锁为权威 |
| npm 锁文件状态 | `7zi-backend/package-lock.json`、`websocket-service/package-lock.json`、`workflow-service/package-lock.json`、`workflow-engine/backend/package-lock.json`、`workflow-engine/v111/package-lock.json` 仍被 git 跟踪；**本轮不删除**——T945 已记录「待主人批准后删除」，属未获批准事项 |
| 漂移核查 | 隔离目录实测：npm 锁 `npm ci --dry-run` 成功（620 包）、pnpm 锁 `--frozen-lockfile` 成功（479 包），两份锁当前都能装；漂移风险来自「双份各自演化」，非当前已损坏 |
| 文档修正 | `docs/BACKEND_TESTING_GUIDE.md` 的 CI 门禁表、本地等价验证、命令速查表由 `npm ci`/`npm run`/`npm audit` 改为 pnpm 口径，与 `backend-ci.yml` 实况一致（10 处）；README 2228 行子服务安装命令改为 pnpm |

## 保留说明

- 子服务脚本在 CI 中写作 `npm test`，但其内容是 `node test/run.js`（Node 原生测试），
  与包管理器无关，不改。
- `docs/BACKEND_TESTING_GUIDE.md` 中子服务 `npm test` 的端口冲突提示保留原样。

## 待主人决定

各子目录遗留 `package-lock.json` 是否删除。删除后本地必须统一用 pnpm（README 与
`BACKEND_TESTING_GUIDE.md` 已按 pnpm 写），但 `scripts/install-deps.sh` 的
`[ ! -f package-lock.json ]` 分支逻辑与 `.github/workflows/security.yml` 的触发路径
需要同步调整，故未擅自执行。
