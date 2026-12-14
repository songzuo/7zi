# R259-D C 类契约漂移只读定性探针报告

- 日期: 2026-12-15 (Asia/Shanghai); 只读探针, 未改任何源码/测试, 无 commit/push/reset/clean。
- 范围: `7zi-frontend/` C 类 4 组共 20 例 (automation-advanced 15 + workflow cancel 1 + knowledge-rag 3 + websocket 上限 1)。探针日志/JSON 在 `/tmp/r259d/` (`base.json`, `probe.mjs`, 会话 good-bloom)。
- 复测命令: `npx vitest run tests/automation/automation-advanced-integration.test.ts tests/features/knowledge-rag.test.ts tests/integration/workflow-orchestrator.test.ts tests/integration/websocket-room-system.test.ts --reporter=json`
- 复测结果: knowledge-rag 实测失败仅 2 例而非背景报告的 3 例 (`应该记录检索时间` 单独复跑 3 次含 1 次通过, 属时序抖动型, 见 §3.1); 其余 17 例与背景报告一致。

## 总览

| 组 | 例数 | 根因层级 | 建议分档 |
|---|---|---|---|
| 1 automation-advanced | 15 | 测试桩未按现行 DI 契约接线 (14 例) + 实现真 bug (1 例 transform) | P0 测试侧快修 14; P1 小改实现 1 |
| 2 workflow cancel | 1 | 测试内 Mock 状态机无取消语义 (非产品实现) | P0 测试侧快修 (改 Mock 或预期) |
| 3 knowledge-rag | 3 (实测 2 稳定 + 1 抖动) | 空结果分支未实现 (1) + 实现长度阈值对中文失效 (1, P1) + 测试时序断言脆弱 (1, P0) | P0 2 例; P1 1 例 |
| 4 websocket 上限 | 1 | 测试期望算术错误 (owner 与 user-1 撞号), 与生产上限无关 | P0 测试侧快修; 另需 P2 产品确认上限语义 |

---

## 1. automation-advanced-integration (15 例)

### 根因层级

**14 例: 测试桩缺失 (P0)。1 例: 实现 bug (P1)。引擎本身正常执行, 错误未被静默吞没, 而是经 `allSuccess` 汇总为 `success=false` 返回。**

### 证据链

调用链: `triggerRule` (`src/lib/automation/automation-engine.ts:901`, 校验规则存在/active/含 manual trigger) → `executeRule` (`:925` 起: `checkLimits` → 条件评估 → 逐个 `executeAction`) → `executeAction` (`:1053` switch 分发) → 各动作实现。`executeRule` 中 `allSuccess` 在任一动作失败且非 retry 成功时置 false (`:985-1010`), 最终 `success: allSuccess` 返回 (`:1025`)。错误信息在 `actionResults[i].error` 中完整保留, 不存在吞错层 (探针用 vm 表达式验证了下方 transform 例的拒绝路径)。

测试文件与同仓已通过的集成测试的根本差异是构造方式:

- 失败文件: `tests/automation/automation-advanced-integration.test.ts:21` `beforeEach(() => { engine = new AutomationEngine() })` — 零依赖注入。
- 已通过参照: `src/lib/automation/__tests__/automation-integration.test.ts:22-36` 注入 `executeWorkflow`/`sendNotification` mock 与 `customHandlers: { handler1, handler2 }`, 注释明确写「注入受控依赖，集成断言验证真实调用路径而非模拟成功」。

依赖未注入时各动作必然失败 (这是引擎的显式契约, 错误字符串即设计意图):

- `executeWorkflowAction`: `automation-engine.ts:1097-1102` 无 `this.dependencies.executeWorkflow` 返回 `工作流执行器未装配...`。
- `sendNotificationAction`: `:1141-1146` 无 `sendNotification` 返回 `通知服务未装配...`。
- `executeCustomAction`: `:1272-1278` 无对应 handler 返回 `自定义处理器未注册: ...`。

受影响的 14 例 (期望 success=true 实得 false, 或因首个动作失败导致后续断言连锁失败) 分布:

- 规则条件例 (`:394` send_notification 动作) 1 例;
- execute_workflow 2 例 (`:463`, `:487`);
- send_notification 2 例 (`:514`, `:539`);
- custom 1 例 (`:767`, handler 名 `myCustomHandler` 未注册);
- onError=continue 例 (`:857`, 期望第 2 个通知动作成功, 同样缺 sendNotification);
- 并行多规则例 (`:1061`, 5 条规则全为 send_notification);
- cooldown/window/maxExecutions 3 例 (`:1156`, `:1192`, `:1229` — 首触发期望 true 实得 false, 限制逻辑本身尚未被测到);
- 多动作顺序例 (`:1283`) 与混合动作例 (`:1333`, 期望 actionResults[0]/[2] 为通知成功);
- rapid successive triggers 例 (`:1415`, send_notification)。

可立即派单的桩修复与同仓参照完全一致: 在 `beforeEach` 注入 `executeWorkflow: vi.fn(async () => ({ success: true, executionId: 'exec-test' }))`、`sendNotification: vi.fn(async () => ({ success: true, notificationId: 'notif-test' }))`, 并向 `customHandlers` 注册测试用到的 handler 名 (如 `myCustomHandler` 及顺序例中用到的自定义 handler, 需逐条核对该文件内全部 handler 字符串)。此 14 例预期注入后转绿, 无需改生产代码; cooldown/maxExecutions 等限制逻辑在注入后才第一次被真正验证, 若届时仍失败再另行定性。

### 唯一的实现 bug: transform 错误例 (P1)

例: `应该...should handle transform errors gracefully` (`tests/...:737`, 期望 success=false 实得 true)。根因在 `transformDataAction` (`automation-engine.ts:1239-1244`):

```ts
const transformed = vm.runInNewContext(wrappedTransform, { sourceData, context }, { timeout: 1000 })
```

包装表达式是 async IIFE `(async (data, ctx) => { ${transform} })(...)`, 同步 `runInNewContext` 拿到的只是一个未 await 的 Promise, 函数无条件返回 `success: true`。探针 (node vm 复现, `/tmp/r259d/probe.mjs` 同批验证) 证实: 表达式 `data.nonExistent.method()` 的错误以 Promise rejection 形式产生, 既不进 try/catch, 也未被 await, 还会变成 unhandled rejection。注意跨 realm 时 `instanceof Promise` 为 false, 须用 `await` 直接等待返回值。

分界明确: **桩问题 14 例只改测试文件; transform 1 例须修引擎** —— `transformDataAction` 改为 `const transformed = await vm.runInNewContext(...)`, 使 async 拒绝进入既有 catch 返回 `success:false`。修改面单行, 风险低, 但属生产代码, 需走正常评审而非测试快修通道。

### 建议动作与分档

- **P0 (测试侧快修, 可立即派单)**: 修改 `tests/automation/automation-advanced-integration.test.ts` 的 `beforeEach`, 按 `automation-integration.test.ts:22-36` 模式注入三类依赖桩, 并注册该文件用到的全部 custom handler 名。覆盖 14 例。
- **P1 (小改实现, 独立派单)**: `automation-engine.ts:1239` 给 `vm.runInNewContext` 结果加 `await` (1 行), 覆盖 transform 例; 回归跑 `src/lib/automation/__tests__/` 全套确认无回归。

## 2. workflow-orchestrator cancel 竞态 (1 例)

### 根因层级

**测试文件内 MockWorkflowEngine 的状态机缺失取消语义 (测试侧缺陷, P0)。不是产品代码 bug: 生产 `WorkflowEngine` 在 `src/lib/workflows/types.ts:52-72` 全部方法是 `throw new Error('Not implemented')` 存根, 本就无可竞态的实现。**

### 证据链

该集成测试文件完全自包含: 在文件内定义了 `MockWorkflowEngine` (类定义 `tests/integration/workflow-orchestrator.test.ts:31-218`), 从不调用生产实现。竞态时序:

1. 用例 `:430-445`: `const startPromise = engine.startWorkflow(workflow.id)` (`:441` 前一行, 不 await) → 立即 `await engine.cancelWorkflow(workflow.id)` → `await startPromise.catch(...)` → 期望 state=`cancelled`。
2. `cancelWorkflow` (`:212-216`) 仅做 `workflow.state = 'cancelled'`, 无任何「已取消」标记或中断机制。
3. `startWorkflow` (`:129-135`) 设置 `state='running'` 后 `await executeSteps`; `executeSteps` (`:137-193`) 逐个 await 执行器 (slow-task 在 `:245-248` 睡 500ms), 全程**从不读取 workflow.state**, 循环结束后 `:192` 无条件 `workflow.state = allCompleted ? 'completed' : 'failed'` —— 直接覆盖 cancel 刚写入的 `cancelled`。
4. 因 slow-task 有 500ms 真实延时, startPromise 的完成回调必然晚于 cancel 的同步写入, 故状态机结果确定性地由后到者 (executeSteps 收尾) 赢, 非随机竞态。

判定: 这是 Mock 自身的设计缺陷 (cancel 只写状态、不设中断标志, executeSteps 不查状态), 不是「真实并发竞态 bug」, 也无关产品状态机。用例期望 (cancel 后停留在 cancelled) 本身合理, 只是 Mock 未实现该语义。

### 建议动作与分档

- **P0 (测试侧快修, 可立即派单)**: 二选一改 Mock 二十行内: ① 给 MockWorkflow 加 `cancelled` 布尔标志, `cancelWorkflow` 置位, `executeSteps` 在每个 step 前及收尾 `:192` 处检查并提前返回不覆盖状态; 或 ② 在 `:192` 收尾条件加 `if (workflow.state !== 'cancelled')`。推荐 ① (语义完整且可复用)。
- 备注: 该文件其余用例全部通过, 改动须回归本文件全套; 若后续要测真实引擎, 须先等 `types.ts` 的存根实现落地, 不在本单范围。

## 3. knowledge-rag (3 例, 实测 2 例稳定失败 + 1 例抖动)

### 3.1 `应该记录检索时间` — 测试时序断言脆弱 (P0)

背景报告称实现未填充 `metadata.retrievalTime`, 复测不符: 实现在 `src/lib/knowledge/rag-qa.ts:57` (空结果分支) 与 `:82` (正常分支) 均填充 `retrievalTime: Date.now() - startTime`。该用例 (`tests/features/knowledge-rag.test.ts:187`) 断言 `> 0`, 而 mock 检索器是同步返回的假数据, `Date.now()` 差值经常为 0ms。单独复跑 3 次: 失败 1、通过 2, 且全量运行时受调度抖动影响时好时坏。**根因在测试期望 (对墙钟分辨率的隐含假设), 非实现缺失。** 建议改断言为 `toBeGreaterThanOrEqual(0)` 且增加 `typeof === 'number'` 检查, 或在 mock 中注入可控延时。无需改实现。

### 3.2 流式问答无文档提示 — 空结果分支未实现 (P0 测试侧快修 或 P1 产品口径, 二选一)

用例 (`knowledge-rag.test.ts:224`): mock 空检索结果后消费 `askStream`, 期望收集到 `'[无相关文档]'`。实现 `rag-qa.ts:103-105` 在空结果时直接 `return` (不 yield 任何内容), 收集结果为 `[]`。注意非流式 `ask()` 在 `:49-59` 对空结果返回中文提示语「抱歉，我没有找到...」—— 流式路径与非流式路径行为不一致, 且测试期望的占位符是英文括号格式 `[无相关文档]` 而非任何已实现的文案。建议: 若产品认可流式空结果应有占位符, 在 `:104` 前 `yield '[无相关文档]'` (P1 小改实现, 1 行); 若认为静默结束即可, 则改测试期望为空数组 (P0)。倾向前者 (与 ask() 行为对齐), 但需产品确认文案口径, 故标 P1 附带一句确认。

### 3.3 CitationTracer 段落追溯匹配 0 — 实现阈值对中文失效 (P1)

用例 (`knowledge-rag.test.ts:523`): answer 与 chunk.content 完全一致的中文文本, 期望 `traceSourceChunks` 返回 ≥1。用例文本「这是一个测试文档的内容。它包含了一些有用的信息。」, 按句号切分后两句各 11 字符。实现 `rag-qa.ts:369`: `if (sentence.length > 20 && answer.includes(sentence.substring(0, 30)))` —— 阈值 20 按英文字符数设计, 中文自然句普遍 <20 字符, 全部被滤除, 返回 0。探针验证切分结果长度为 `[11, 11, 0]`。此为真实的实现缺陷 (中文场景下引用追溯恒失效), 而非格式漂移。建议 P1: 阈值降至 8-10 或改按「句长且占比」判据, 同时注意 `substring(0,30)` 在短句下越界无害。改测试为长句只能绕过, 不建议。

### 建议动作分档

- **P0**: §3.1 改断言 (`>=0` + 类型检查)。
- **P1**: §3.2 流式空结果 yield 占位符 (需产品确认文案); §3.3 阈值调整。

## 4. websocket 成员上限期望 101 (1 例)

### 根因层级

**测试期望算术错误 (P0), 与生产上限配置无关。** 背景报告归因于生产 `room-manager.ts:156` 的 `maxMembers=100` 截断, 经核查该用例根本不经过生产代码。

### 证据链

- 用例在 `tests/integration/websocket-room-system.test.ts:755-761`: 创建房间后循环 `joinRoom(room.id, 'user-'+i)` i=0..99 (100 人), 期望 `members.size` 为 101 (注释「100 + owner」)。
- 该文件内的 `MockRoomManager.createRoom` (`:187-209`) 以 `new Map([[ownerId, ...]])` 为成员表初始值, owner id 为 `testUser1.id = 'user-1'` (`:442`)。循环里 `i=1` 时加入的 `user-1` 与 owner **撞号**, `joinRoom` (`:226-248`) 用 `if (!room.members.has(userId))` 去重, 故实际成员 = owner(1) + 100 次加入中 1 次撞号 = **100**, 与实测 `expected 100 to be 101` 完全吻合 (复跑 3 次稳定一致)。
- Mock 的 `joinRoom` 无任何人数上限逻辑; 且该文件未 import 生产 `src/features/websocket/room/room-manager.ts`。背景报告引用的 `room-manager.ts:156` (`if (room.maxMembers && room.members.length >= room.maxMembers)`) 在本用例的调用链上不存在。
- 生产侧上限现状: `RoomConfig.maxMembers` 与 `Room.maxMembers` 均为可选字段 (`room-model.ts:31,44`); `createRoom` 直接透传 `config.maxMembers` (`room-manager.ts:111`), **无 100 默认值常量**; 未传时 (`RoomPanel.tsx:99` 传 `undefined`) 检查被短路, 即不限人数。代码库中不存在「默认 100」的权威定义。

### 建议动作与分档

- **P0 (测试侧快修, 可立即派单)**: 将循环用户名改为不与 owner 撞号的前缀 (如 `member-${i}`), 期望 101 即可成立; 或保持循环并改期望为 100。前者能保留用例的性能语义。
- **P2 (产品契约定性, 与本例解耦)**: 生产语义 `maxMembers` 是否含 owner、默认上限取何值, 代码与文档均未定义, 需产品拍板后在 `room-model.ts` 补常量并同步测试。详见下节独立口径。

---

## 附: websocket 第 101 人到底进还是不进 — 建议口径

**结论: 口径应定为「上限含 owner 在内, 第 `maxMembers` 人之后拒绝」; 但当前代码无默认上限, 第 101 人默认可以进。本例失败与口径无关, 是测试用户名撞号, 应按 P0 快修测试而非改生产默认。**

依据:

1. **实现现状就是权威事实**: `room-manager.ts:156` 的判据是 `room.members.length >= room.maxMembers` 且成员数组从创建起即含 owner (`:111` 同文件 createRoom 时 `members: [member]`), 因此只要将来设了 `maxMembers=N`, 语义天然是「含 owner 的总人数上限 N」。改口径需同时改 createRoom 的占位与判据, 成本与风险都不小, 且无任何文档支持「owner 不占额」。
2. **无默认上限**: `maxMembers` 在类型、API (`src/app/api/rooms/[id]/route.ts:96`)、前端 (`RoomPanel.tsx:99`) 三处均为可选且默认不传, 不存在可仲裁的「默认 100」; 背景报告所述「实现默认上限 100 截断」与代码不符 —— 不传 maxMembers 时第几人都能进。
3. **测试期望的来源是算术假设而非契约**: 用例作者写「100 + owner」时假设了 owner 不占额且加入者与 owner 不撞号, 两条假设都未在任何文档/配置中出现。

建议的产品拍板单 (P2, 可与 P0 快修并行): 明确 ① 是否给公共房间设默认上限 (建议 100, 在 `room-model.ts` 落常量, createRoom 时经 `config.maxMembers ?? DEFAULT_MAX_MEMBERS` 写入), ② 上限含 owner (与现行判据一致, 零改动), ③ 满员时拒绝文案与前端提示。拍板后生产 `room-manager.ts` 可能仅需 1 行默认填充; 测试侧无论口径如何都应先修撞号 (改 `user-${i}` 为 `member-${i}`)。

---

## 可立即派单清单 (汇总)

| 单号 | 范围 | 动作 | 分档 |
|---|---|---|---|
| D-1 | `tests/automation/automation-advanced-integration.test.ts` beforeEach | 注入 executeWorkflow/sendNotification/customHandlers 桩 (照抄 `src/lib/automation/__tests__/automation-integration.test.ts:22-36`, 注册该文件全部 handler 名) | P0, 14 例 |
| D-2 | `src/lib/automation/automation-engine.ts:1239` | `vm.runInNewContext` 结果加 await | P1, 1 例 |
| D-3 | `tests/integration/workflow-orchestrator.test.ts` MockWorkflowEngine | cancel 加中断标志, executeSteps 收尾不覆盖 cancelled | P0, 1 例 |
| D-4 | `tests/features/knowledge-rag.test.ts:187` | retrievalTime 断言改 `>=0` + 类型检查 | P0, 1 例 |
| D-5 | `src/lib/knowledge/rag-qa.ts:104` 前 | askStream 空结果 yield 占位符 (文案需产品确认) | P1, 1 例 |
| D-6 | `src/lib/knowledge/rag-qa.ts:369` | traceSourceChunks 长度阈值适配中文 (20 → 8~10 或占比判据) | P1, 1 例 |
| D-7 | `tests/integration/websocket-room-system.test.ts:757` | 加入循环用户名改 `member-${i}` 消除与 owner `user-1` 撞号 | P0, 1 例 |
| D-8 | 产品契约 | websocket maxMembers 默认值与含 owner 口径拍板; 可选给 `room-model.ts` 补默认值常量 | P2, 解耦 |

验证建议: 每单合并后跑对应文件全套 + `src/lib/automation/__tests__/` 与 `src/lib/knowledge/__tests__/` 回归; D-2/D-5/D-6 属生产小改, 需人工 review 后合入。
