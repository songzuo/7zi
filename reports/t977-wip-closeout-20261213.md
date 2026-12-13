# T977 — 在制品收口：双服务 logger 抽取 / 前端 utils 测试 / 文档审计（2026-12-13）

## 背景

上一轮巡检发现工作区有 5 改 + 6 未跟踪的在制品（两服务内联 logger 抽到
`src/lib/logger.js` 并补 `logger.test.js`、前端 `utils.test.ts`、文档审计报告
与 `docs/INDEX.md` 自动清单刷新）。按 AGENTS.md 铁律 3 先备份再判断：
`git diff HEAD > /tmp/t977-backup/wip-20261213.patch`（223 行）。

## 验证与修正

| 项 | 结果 |
|---|---|
| 双服务一致性 | `websocket-service` 与 `workflow-service` 的 `logger.js`/`logger.test.js` 修改前 md5 完全一致，同一实现复制两份（保持各自独立部署边界） |
| logger 单元测试（初跑） | 两服务均为 5/6：`info` 输出尾随空格，测试正则 `/^\[INFO\] … hello$/` 不匹配 |
| logger 修正 | `createLogger` 的 `emit` 改为仅在 `formatData(data)` 非空时传第二参数，消除尾随空格与多余空参数；两份副本同步修改，md5 仍一致 |
| logger 单元测试（修正后） | 两服务均 6/6 通过 |
| websocket-service 全量 runner | ✅ RoomManager / jwt-secret / logger / Integration 全 PASSED |
| workflow-service 全量 runner | ✅ Engine / logger / HTTP integration（53 tests）全 PASSED |
| 前端 utils 单测 | ✅ `src/lib/__tests__/utils.test.ts` 26/26 通过（generateSecureId/cn/formatNumber/formatRelativeTime/truncateText/debounce/throttle） |
| 文档审计 | `docs/reports/2026-12-13-docs-audit.md`：README 62、INDEX 243 相对链接 0 失效；结论与本轮复核一致 |
| docs 索引 | 重新运行 `node scripts/gen-docs-index.mjs --write` 并 `--check` 通过，纳入审计报告 |

## 残余登记

- workflow-service `test/run.js` 顺带把失败退出码从细分码（3/1/2）统一为 1：
  属在制品自带改动，runner 行为已验证全绿，保留但单独在此登记。
- 双服务 exit-code 语义仍不一致（websocket runner 保留细分语义），后续如需统一另行处理。
