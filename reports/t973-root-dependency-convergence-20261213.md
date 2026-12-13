# T973 — 根依赖收敛（Hono 顶层声明移除）（2026-12-13）

## 结论

| 项 | 结果 |
|---|---|
| 直接引用复核 | 应用源码、测试与脚本（维护扫描脚本除外）均无 `hono` / `@hono/node-server` 的直接 import；仅 `src/lib/mcp/server.ts` 直接引用 `@modelcontextprotocol/sdk` 的 `server/mcp.js` 与 `server/stdio.js` |
| 顶层声明 | 已从根 `package.json` 删除 `hono` 与 `@hono/node-server` 两个顶层声明；锁文件仅删除 importer 中对应两项，共 8 行 |
| SDK 传递依赖 | `@modelcontextprotocol/sdk@1.32.2` 的 package.json 声明依赖 `@hono/node-server` 与 `hono`，锁文件快照仍保留 `hono@4.13.24` 与 `@hono/node-server@2.1.11(hono@4.13.24)`，不是移除运行时能力 |
| 干净安装验证 | 在 `/tmp/t973-root-check` 以 `pnpm install --frozen-lockfile --ignore-scripts` 成功；MCP 两个入口均可被 Node 解析，SDK 内部的 `hono`、`@hono/node-server` 链接存在并可解析 |
| 类型检查 | 工作区 `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit` 退出 0 |

## 说明

此前保留 Hono 家族是因担心 MCP 部署形态未知；本次证据表明应用只直接依赖 MCP SDK 两个稳定入口，Hono 仅作为 SDK 的传递依赖存在。删除顶层声明不会把 Hono 从依赖树中删除，只消除无人直接使用的顶层重复声明，避免版本漂移与误导性依赖清单。

## 剩余登记

- 前端工作流仍为 npm 口径（T964 已登记）：与本次根依赖收敛无关，未在本批处理。
- 双份 `node_modules` 未删除：本机根目录与前端目录各有实际安装树，pnpm workspace 与独立前端构建均可能使用；贸然删除会影响当前验证环境，应在确认各入口均使用 pnpm 后另行收口。
