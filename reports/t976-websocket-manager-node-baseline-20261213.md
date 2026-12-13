# T976 — websocket-manager Node 基线对齐（2026-12-13）

## 结论

| 项 | 结果 |
|---|---|
| 修改 | 仅将 `websocket-manager/package.json` 的 `engines.node` 从 `>=16.0.0` 对齐为 `>=22.0.0`，与根仓、`7zi-frontend/`、`7zi-backend/`、`botmem/` 及 `.nvmrc=22` 一致 |
| 隔离验证 | 在 `/tmp/t976-wsm-check` 复制该包文件后，`npm install --ignore-scripts --no-audit --no-fund` 成功（296 packages）；未在仓库目录生成 `node_modules` 或锁文件 |
| 既有构建问题（未处理） | `tsc --noEmit` 仍失败：`WebSocketConnectionManager.ts:732` 重复导出类型；`examples.ts` 将 `require('ws')` 的返回值与浏览器 `WebSocket` 类型混用。本批未修改源码，避免把基线对齐与功能修复混杂 |
| 既有测试问题（未处理） | 该包未声明 Jest 的 ts-jest 转换链，`jest` 默认走 Babel 时无法解析 TS 测试，0 tests 失败；需单独补 Jest/ts-jest 配置后另行收口 |
| 引用关系 | 主仓实际 WebSocket 实现在 `src/lib/websocket-manager.ts` 等路径；未发现主仓代码引用 `websocket-manager/` 独立包，`websocket-manager/WebSocketConnectionManager.ts` 为独立孤包实现 |

## 合规

- 仅修改 `websocket-manager/package.json` 的 `engines.node`，并新增本报告。
- 未安装、升级或删除依赖，未触碰 `websocket-manager/` 源码；隔离目录验证不进入仓库。
