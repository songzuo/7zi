# T667 MCP 覆盖补齐 报告

任务：T667-mcp-coverage；独占 `src/lib/mcp/**`；基线先跑、报告先建。

## 实跑数字（域内 `npx vitest run src/lib/mcp --reporter=json`）
| 阶段 | total | passed | failed | suites |
|---|---|---|---|---|
| 基线 `/tmp/t667-base.json` | 184 | 184 | 0 | 40 |
| 最终 `/tmp/t667-final.json` | **234** | **234** | **0** | 51 |

新增 50 条（目标 ≥28），全部在新文件；既有测试文件未改一字（`git status` 仅新增 `t667-mcp-coverage.test.ts`）。

## 新增文件
`src/lib/mcp/__tests__/t667-mcp-coverage.test.ts`（50 条）
- streaming B-01 回归组 :43–:174（11 条）：close 事件投递、二次 close 幂等、stop() 不重复通知、camera 等
- SSEParser :176–:196（3 条）：注释/未知行忽略、`data:` 只剥一个分隔空格、多事件同块
- SSEResponse :198–:214（1 条）：SSE 头 + send/sendText/sendJSON 可读回 + close 读尽
- StreamingToolExecutor :216–:276（3 条）：timeout→cancelled 且活跃表清空、成功路径进度（fake timers）、MCPStreamError
- registry :278–:358（6 条）：unregister 清别名、category:added 只发一次、exportMcpFormat 排除 deprecated、zodToJsonSchema 嵌套、getDangerousTools、事件/code
- resources :360–:474（8 条）：cache-first 命中、maxAge 过期回源、range 分 key、stale-while-revalidate 后台刷新、unregisterProvider→NO_PROVIDER、订阅按 session 过滤、FS provider handles、监听回调抛错隔离
- prompts :476–:537（6 条）：marketplace 导出默认值、getStats 状态计数、INVALID_TEMPLATE 三分支、marketplace 缓存、importFromMarketplace、escapeRegex
- auth :539–:591（5 条）：admin 通配 scope、`?` 单字符 glob、permission id 去重、rateLimit 窗口重置（fake timers）、ConsoleAuditLogger 时间窗、MCPAuthError
- http-transport :593–:617（4 条）：parseSSE 边界、toSSE 最简形、validateOrigin ::1/通配/畸形、createError 形状
- server :619–结束（3 条）：tools/call 可选字段放行/类型错误 -32602、未知方法 -32601 保真 id、getTools 防御性数组

## B-01 复核结论：真 bug 已在工作树修复 + 本轮补残余形态
任务书指 `streaming.ts:324` 附近「外层 catch 吞 close 事件」。核查工作树现状：
- 已提交修复 `e322653865 fix(mcp): 修 closeStream 静默丢事件…` 与未提交 diff 已把 close 事件的发送移到 `state='closed'` **之前**（原实现先置 closed 再 sendEvent，状态闸门抛 INVALID_STATE 被 `catch{}` 静默吞掉，客户端永收不到 close）。现行代码注释与逻辑一致，属实已修；本轮新增回归用例锁定该行为（:44），防止回退。
- **残余真 bug（本轮新发现并修复）**：`closeStream` 对已关闭流二次调用时，sendEvent 闸门抛错被吞（close 发不出，B-01 场景在重复调用下的残余形态），且末尾 `emit('stream:closed')` **重复通知**监听者 —— 与 `cleanupOldStreams()`「已 notified 不再通知」的假设冲突；`stop()` 遍历全表调用时必然触发重复通知。
  - 修复：`streaming.ts` closeStream 开头加幂等守卫 `if (stream.state === 'closed') return`（附注释说明根因）。
- 顺带发现的另一真 bug：`http-transport.ts` `validateOrigin` 比较 `u.hostname === '::1'`，但 Node 的 `URL.hostname` 对 IPv6 返回 `'[::1]'`（带方括号），比较永假 → IPv6 回环 Origin 被误拒。修复：剥方括号后再比（`host = u.hostname.replace(/^\[|\]$/g,'')`）。

此二处均为「真实实现 bug → 修复实现 + 新增回归用例（新文件）」，未改任何既有断言。

## 反向验证（实跑）
改坏两处实现（删幂等守卫 + 还原 `::1` 裸比较）后单跑新文件 `/tmp/t667-reverse.json`：
- `numTotalTests 50, passed 48, failed 2`
- 变红：`REGRESSION(T667): 二次 closeStream 幂等…`、`validateOrigin: ::1 放行…`
恢复后（`cp` 还原、diff 一致）全量域内 234/234 全绿（`/tmp/t667-final.json`）。说明新增用例确实咬住生产实现，非假绿。

## 遗留项 / 技术债
1. 工作树内 `src/lib/mcp/` 存在多文件未提交改动（auth/http-transport/prompts/registry/server/streaming 的 M 与 5 个未跟踪测试文件），**均为前序 worker 在制品，本轮未触碰其断言**；建议主管统一审后提交，勿覆盖。
2. `FileSystemResourceProvider.list` 的 glob pattern 分支与真实 fs IO 未在本轮用例覆盖（需临时目录 fixture），列为后续项。
3. `prompts.ts validateTemplate` 的 placeholder 未定义参数仅 `console.warn` 不抛错，属既有设计，本轮只锁现状未改。
4. `auth.ts` rate-limit 窗口语义（返回含当前请求的剩余配额）系既有契约，本轮以 fake timers 锁定，未改语义。

## 设计依据
- 门禁口径根树 `vitest.config.ts`；真实引用生产实现，外部边界（provider/fake timers/fetch 面）才 mock；时间用 fake timers，无真实 sleep（SWR 后台刷新用 `vi.waitFor` 等待真实微任务）。
- 报告双写：本文件同时复制到 `/root/7zi-project/T667_MCP覆盖补齐_报告.md`（diff 一致）。
