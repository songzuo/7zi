# 2026-12-15 文档核对 + 轻量 Bug 巡检报告

> 执行：开发工程师3（文档更新+Bug巡检） · 仓库：`/root/.openclaw/workspace`
> 方法：只读检查 + 小范围文档修正，未 reset/clean/force push，未提交（见文末 git 状态）。

## 1. Git 状态（巡检前）

```
$ git status --short
 M HEARTBEAT.md
 M botmem
?? reports/r275-C-lib-middleware-cors.md
?? src/api/
?? src/utils/
?? tests/__init__.py
?? tests/test_greet.py

$ git log --oneline -5
84d894f886 fix(validation): null-safety guards in validateUsername/validateUserToken
d58bce31ac test(type): real fixes T890/T937/basic-ui/ChatContext/PermissionContext
f5d1020c31 test(type): T768/T785 两个测试文件类型真修复（补必填 props 与 onSubmit 泛型）
55945b7926 test(type): 5 个测试文件摘 @ts-nocheck 并真修复（R274-C 第三批）
1796c449fb test(type): collaboration/db/export 7 个测试文件摘 @ts-nocheck 并真修复（R274-C 第二批）
```

遵守 AGENTS.md：未做 reset/clean/force；既有未提交改动（HEARTBEAT.md、botmem 及未跟踪文件）视为他人在制品，未触碰、未覆盖。本轮仅新增本报告 1 个文件（见 §2）。

## 2. 文档一致性核对（README.md / docs/INDEX.md vs package.json / 目录）

实测命令：

- `node scripts/gen-docs-index.mjs --check` / `pnpm run docs:index:check` → **通过**（`✓ docs/INDEX.md 自动区块与磁盘现状一致`）。
- 脚本扫描 README/INDEX 中 `pnpm run X` 引用并与根 `package.json` 的 53 个 scripts 对照，MD 相对链接存在性扫描（`*.md`）。
- 版本三方对照：根 `package.json` version；`7zi-frontend/package.json`；`7zi-backend/package.json`。

结果：

| 检查项 | 结果 |
|---|---|
| 版本号（根 1.14.4 vs README 徽章/正文 vs CHANGELOG 首行 vs INDEX 头部） | **一致**，均为 `1.14.4`，且均注明“未 bump、R160+ 属未发布” |
| README/INDEX 中主仓 `pnpm run …` 命令 | **均在根 scripts 中存在**（dev/build/test:run/lint/type-check/docs:index:*/ci:gate:* 等） |
| 子项目命令（`storybook`/`build-storybook`、`test:websocket`/`test:workflow`/`start:*`） | 经核对分别存在于 `7zi-frontend/package.json` / `7zi-backend/package.json`，非过期命令，**无需改** |
| README/INDEX 相对 `.md` 链接 | **缺失 0 条**（自动扫描通过） |
| INDEX 自动区块（AUTO-DOCS-INDEX） | `--check` 通过，无漂移 |
| 目录结构抽查（`src/lib/db/index.ts` 与 `index-unified.ts` 并存、`docs/{search,workflow,backup,agents-scheduler}/README.md`） | 与 README/INDEX 描述一致 |

### 文档改动清单

| 文件 | 改动 |
|---|---|
| `docs/reports/2026-12-15-docs-bug-hunt.md` | **新增**（本报告） |
| `README.md` | 无改动 — 已核对一致，无明显错误/过期命令可修 |
| `docs/INDEX.md` | 无手工改动 — 自动区块校验通过；手工区（头部日期/计数）已由同日 R278 更新至 2026-12-15，无需重复刷新 |

> 说明：README 快速开始一节头部已自带“2026-12-15 文档与 Bug 巡检复核”注记（上一轮同日巡检留痕），本轮独立复核结论与之相符，故不重复堆叠注记、不做无意义 churn。

## 3. 轻量 Bug 巡检清单（Top 5 可疑点，未盲目大改）

搜索范围：`src/**/*.{ts,tsx}` 的 TODO/FIXME（共 13 处，生产代码仅数处）、空 `catch{}` / `.catch(()=>{})`、浮动 Promise（`.then` 无 catch / `Promise.resolve().then(...)`）。
大量 `.catch(()=>{})` 位于 `__tests__/`（清理/防 unhandled 的合理用法），以下只列**生产代码**中最可疑者。

### P1 — WebSocket 协作 handler 的 Promise 链无 catch（最可疑）
- `src/lib/websocket/collaboration-handlers.ts:41-62`（`collab:create`）、`:88-121`（`collab:join`）
- 风险：`collabManager.joinCollaboration(...).then(...)` 外层虽有 `try/catch`，但 **try/catch 无法捕获 Promise 链内的异步 reject**，且 `.then` 后无 `.catch`。若 `joinCollaboration` reject（而非 resolve `{success:false}`），将成为 unhandled rejection，客户端也收不到 `system:error`。同文件 `:139` 的 `leaveCollaboration(...).then(...)` 同理（`:154` 的另一 handler 已正确补 `.catch`，形成对比）。
- 建议：给三处 `.then(...)` 补 `.catch(error => { logger.error(...); socket.emit('system:error', ...) })`，与 `:154` / `:655` 既有范式对齐。**优先处理，建议单开小任务改+补测。**

### P2 — 离线同步的静默吞错 `.catch(()=>{})`（生产）
- `src/lib/offline/sync-manager.ts:210, 358, 425, 479, 485`
- `src/lib/offline/useOfflineSync.ts:85, 175, 279`
- 风险：自动同步/刷新待同步数/就绪检查失败被完全静默——用户离线队列可能积压却无任何日志/提示，排障困难。同文件 `sync-manager.ts:204` 已有“失败必须 `console.warn` 可见”的正确范式，与这些静默点不一致。
- 建议：统一改为至少 `console.warn('[offline-sync] …', error)`（或接入既有 logger），不改变控制流。**优先级 P1 次之，可一并修。**

### P2 — `useWebSocket` 初始化浮动 Promise
- `src/lib/realtime/useWebSocket.ts:375`：`Promise.resolve().then(() => createConnection())`
- 风险：若 `createConnection` 抛错/ reject，无 catch → unhandled rejection；且 effect 卸载后微任务仍可能建连（已有 cleanup 依赖 disconnectConnection 的竞态窗口）。
- 建议：`.then(() => createConnection()).catch(...)` 记录错误，并考虑用 cancelled 标志守卫。**中优先。**

### P3 — MCP streaming 关闭路径的空 catch（已有长注释交代，残余风险可接受但值得记）
- `src/lib/mcp/streaming.ts:337` `catch { // Stream might already be closed }`，以及 `:649` 类似空 catch
- 风险：已在注释中说明 B-01 修复逻辑（先发 close 事件再置 closed），当前空 catch 仅兜底“已关闭”场景。残余风险是其他 sendEvent 错误（如序列化失败）也会被吞。非紧急。
- 建议：catch 内按错误码区分（`INVALID_STATE` 静默、其余 warn）。**低优先，有空再收。**

### P3 — Dashboard 未实现入口（TODO，产品级而非缺陷）
- `src/components/dashboard/QuickActions.tsx:176`（通知中心，`disabled:true`，badge:3）、`:199`（帮助中心）
- 风险：无功能风险（已禁用、自带“待实现”注释），但通知 badge 长期挂着不跳转可能误导用户预期。
- 建议：待通知中心落地后启用；短期可去掉 badge 或加 tooltip 说明“即将上线”。**低优先，仅产品决策。**

> 其余观察（不入 Top5）：`src/lib/ai/code/fix-suggester.ts:244,344` 的 TODO 位于模板字符串/生成代码内，属被检代码样本，非本仓真实待办；`src/lib/search/unified-search.ts:468` 为已删除 TODO 的说明注释。均无风险。

## 4. 建议优先级汇总

| 优先级 | 事项 | 类型 |
|---|---|---|
| P1 | `collaboration-handlers.ts` 三处 `.then` 补 `.catch`（:41/:88/:139） | 代码修复（小） |
| P1 | offline 同步静默 catch 加 warn 日志（sync-manager / useOfflineSync 共 8 处） | 代码修复（小） |
| P2 | `useWebSocket.ts:375` 浮动 Promise 补 catch + 卸载守卫 | 代码修复（小） |
| P3 | `mcp/streaming.ts` 空 catch 按错误码区分 | 代码优化 |
| P3 | QuickActions 通知/帮助入口 badge 与启用时机 | 产品决策 |
| — | README / INDEX 文档 | 本轮核对无误，无改动 |

## 5. 验证记录

- `pnpm run docs:index:check` → 通过（EXIT 0）。
- README/INDEX 相对 md 链接扫描 → 缺失 0。
- `git diff --stat` 于报告写入前仅含他人在制品（HEARTBEAT.md、botmem），本轮未触碰；未执行任何提交/推送。

