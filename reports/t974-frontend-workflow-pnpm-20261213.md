# T974 — 前端工作流与冻结安装收口（2026-12-13）

## 结论

| 项 | 结果 |
|---|---|
| 根 CI 活动口径 | `.github/workflows/ci.yml` 的 `test-nested-frontend` 已从 `pnpm install --no-frozen-lockfile` 恢复为 `--frozen-lockfile`；注释同步更新，删除“锁文件未同步”的过期说明 |
| 冻结安装验证 | 在 `/tmp/t974-fe-check` 仅复制前端 `package.json`、`pnpm-lock.yaml`、`.npmrc` 后执行 `pnpm install --frozen-lockfile --ignore-scripts` 成功；`next-intl`、`tailwindcss`、`@tailwindcss/postcss` 均可解析 |
| 嵌套副本工作流 | `7zi-frontend/.github/workflows/` 下 12 份文件没有独立 `.git`，GitHub 不会把该子目录当作独立仓库工作流运行；根仓库活动入口是上面的 `test-nested-frontend` job。本批不批量改写这些历史副本，避免制造“已在 GitHub 生效”的错误口径 |
| 剩余报告项 | 嵌套前端 lint/typecheck/test 仍是软门禁（既有失败未清零），未在本批摘除 `continue-on-error` |

## 后续建议

如需让 `7zi-frontend/` 成为独立部署仓库，应单独建立其根目录工作流并先做 pnpm 迁移；当前根仓继续以活动的 `test-nested-frontend` 为准。
