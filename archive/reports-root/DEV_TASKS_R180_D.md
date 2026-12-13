# DEV_TASKS_R180_D — T944 LogAggregator / collab server 未提交改动审计

- 日期：2026-12-12；分支：main；范围：只审计、不修改在制品、不 push。
- 审计对象（均为 T929 分级 logger 迁移，与结构化 logger 无关）：

| 文件 | diff（vs HEAD） | 变更实质 |
|---|---|---|
| `src/lib/log-aggregator/LogAggregator.ts` | +41/−约14（净入 55 行区间内） | 裸 `console.log/error` → 模块级 `createLeveledLogger({envVar:'LOG_AGGREGATOR_LOG_LEVEL', minLevel:'debug'})`；启动/停止行 `info`，逐 collector/parser 明细降 `debug`，三处 `.catch(console.error)` 改为带上下文的 `log.error(...)`，`processQueue` catch 与 `emitEvent` listener catch 同改 |
| `src/lib/collab/server/server.ts` | +35/−约9 | 同上，env `COLLAB_SERVER_LOG_LEVEL`；启动/关闭 `info`，连接/加入/离开/空会话删除/断开降 `debug`，invalid-message 与 ws error 走 `log.error` |

- 未触碰上述两文件（`git diff --stat` 复核不变），仅新增本报告 + 独立测试文件（见 §4）。

## 1. 现有测试套件结果（全绿）

| 套件 | 结果 |
|---|---|
| `npx vitest run src/lib/log-aggregator/__tests__/` | **11 文件 / 354 测试全过** |
| `LogAggregator.facade.test.ts` + `collab/server.test.ts`（12）+ `collab/integration.test.ts`（7）+ `logger/T929-logger.test.ts`（10） | **4 文件 / 49 测试全过** |
| 新增 `T944-logger-boundaries.test.ts` | **10/10 通过**（见 §4） |

日志噪声只剩 MSW 未处理拦截警告等既有噪音；collab 测试 stderr 中可见 debug 行经 `console.debug` 落 stdout（vitest 归入 stdout 通道），无失败。

## 2. 调用方搜索

- `LogAggregator`：对外仅 `src/lib/log-aggregator/index.ts` 再导出（`LogAggregator/createLogAggregator/getDefaultConfig`），`createLogAggregator` 工厂在同文件末尾。仓内无其它生产模块 `new LogAggregator`（仅测试）。其公共面（`start/stop/processBatch/processQueue/emitEvent/getStatus/getHealth`）签名未变 → 无调用方契约破坏。
- `CollabServer`：`src/lib/collab/index.ts` 再导出，仓内仅 README 示例与测试实例化（`new CollabServer(port)`、`close()`）→ 构造/关闭签名未变。
- 迁移后各行文案原样保留（仅级别变化），依赖字符串匹配日志的下游（若独立脚本 grep `Started collector:`）文案不变、仅 sink 从 `console.log` 变 `console.debug`：stdout 管道仍可捕获（`console.debug` 默认走 stdout），但按 `console.log` 通道过滤的采集器会漏。

## 3. 潜在回归点（按严重度）

### 🔴 R1 StdoutLogCollector 自捕获 / 自反馈环（`LogAggregator.ts` 新增 `log.debug` 行之后新增的真实风险面）
- `StdoutLogCollector.doStart`（`collector/LogCollector.ts:546-576`）钩住 `console.log/info/warn/error/debug` 五通道并生成 entry、调用原始方法。原来逐 collector/parser 的明细是 `console.log` → 已在钩子内自捕获（历史既有）；本次改为 `console.debug` 后**仍在钩子内**（`console.debug = capture('debug', …)`），故默认级别下行为等价：聚合器自身日志继续回流存储（回声），非新增回环，但要注意：
  - 若只钩 `console.log` 的下游脚本/测试 mock，debug 明细从此不可见（`facade.test.ts` 只 mock 了 log/error，实测仍绿是因为它不断言明细行）。
  - 若 `LOG_AGGREGATOR_LOG_LEVEL=debug` 且存储以 stdout 为后端，存在日志→捕获→落存→再打印的回声放大（既有形态，级别迁移未引入也未消除）。
- 建议（归属在制品作者）：评估迁移时对模块自身日志走 logger 第 3 sink 分流或给 `log.debug` 行加 `[self]` 前缀过滤。

### 🟡 R2 级别动态解析：运行时可变、模块加载后仍生效（正面为主，一处注意）
- `T929-logger` 的 `resolveMinLevel` 每次 `emit` 都重读 env/setMinLevel（动态），非加载时缓存：运维改 env 后**重启进程**才在子进程里生效（env 是进程级），但同进程 `setGlobalMinLevel`/`process.env` 变更（测试常见）会即时改变已创建 logger 的行为——T944 用例已验证（off/info/error 切换对已构造 CollabServer 生效）。生产风险低；测试污染面：任一用例设 `setGlobalMinLevel` 未还原会静默整仓同模块日志（本文件已 afterEach 还原）。

### 🟡 R3 `emit` 的 `sink(prefix+String(args[0]))` 对非字符串首参的兼容性
- T929 `emit` 把第一参 `String()` 化，对象/Error 首参会变 `[object Object]`/`Error: msg` 文本；本次两处调用首参均为字符串字面量/模板串，错误对象走第二参 `error` → `console.error(msg, err)` 透传，安全。未来若有人 `log.error(errorObj)` 则丢结构化字段（与本次无关，记为使用约束）。

### 🟡 R4 并发 / 丢失窗口（均为在制品原有逻辑，本次 diff 未改变、但审计应点名）
- `processBatch → processQueue`：`processQueue` 先快照 `[...queue]` 再清空、await 存储期间新批次只进新队列（安全不丢）；但同一时刻 timer（1s）与 batchSize 阈值可能**并发跑两个 processQueue**，快照互斥故不双存，但 `evaluate` 告警可能乱序/重叠——既有问题，本次 `.catch` 包装未引入。
- `stop()`：顺序 `collector.stop → timer clear → processQueue(drain) → searchApi.stop`，drain 失败走 catch → emit error 事件 + `log.error`（本次改后仍保留）；但 `stop` 不 await 在飞的 batch 回调（collectors 已停，仅在飞一拍可能丢尾）——既有边界。
- collab `close()`：仅 `wss.close()`，不强制断开存量连接、不清 sessions map；既有行为。本次仅换日志行。

### 🟢 R5 无新增错误吞噬
- 两处原 `.catch(console.error)`（裸打印异常对象）改为 `log.error('上下文', error)`：信息量不减反增（多了失败阶段）。
- `processQueue` catch 仍 `emitEvent(error)`；`emitEvent` 仍逐 listener try/catch 隔离（改后走 `log.error`）。`start()` 早抛 `already running` 未变。

### 🟢 R6 `LOG_LEVEL=off/error` 生产静默是明示设计
- 默认 `debug` 与迁移前可见度等价（logger 注释与 T944 测试锁定）；仅运维显式设高级别时丢 debug/info——属预期开关，非回归。

## 4. 新增独立测试（不在改在制品）

`src/lib/log-aggregator/__tests__/T944-logger-boundaries.test.ts`（10 用例，实测全过，不修改 `LogAggregator.ts`/`server.ts`）：

1. `parseLogLevel`：大小写/空白、off 类名、空/非法回落；
2. 默认级别：`info→console.log`（启动/停止行）、明细→`console.debug`（parser 行）；
3. `LOG_AGGREGATOR_LOG_LEVEL=info` 抑制 debug；`=off` 全静默但 `started/stopped` 事件与状态机照常；非法值回落 debug；
4. 抛错 listener 被隔离（start/stop 不 reject）；
5. CollabServer：构造/close 的 info 行落点；`COLLAB_SERVER_LOG_LEVEL=off/error` 动态抑制（锁定「动态重读 env」行为）。

> 残余缺口（如实标注）：`storage.store` 失败 → `emitEvent(error)` 路径需触达私有 `processQueue`，在制品不改前提下无法干净触发（facade/collab 既有套件 + 本文件 4 间接覆盖 `log.error` 透传与隔离语义）；建议在制品作者在自身文件之外补一条走 stdout-collector 端到端抛错用例。

## 5. 结论

- 改动性质：纯输出通道替换（级别分级 + 可关开关），公共 API/文案/错误语义不变；现有 354+49 测试与新增 10 测试全绿。
- 唯一需上层知晓的行为偏移：逐 collector/parser 与 collab 连接明细的 sink 由 `console.log` → `console.debug`（默认仍 stdout 可见；按 log 通道过滤的脚本/mock/StdoutLogCollector 的 info 分流需留意 R1）。
- 未 push，未提交在制品；本文件与测试文件为独立新增。
