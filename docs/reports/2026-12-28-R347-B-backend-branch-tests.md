# R347-B 后端分支测试报告

- 日期：2026-12-28
- 路别：R347-B（测试编写）
- 范围：`7zi-backend/websocket/**`、`7zi-backend/workflow-engine/**`、`7zi-backend/websocket-service/**`、`7zi-backend/workflow-service/**`
- 状态：**完成**，全部验收命令实跑通过

---

## 零、TL;DR

| 指标 | 基线（改动前） | 本轮后 | 验收要求 | 结果 |
| --- | --- | --- | --- | --- |
| `npx jest` Tests 数 | 380 | **458** | > 380 | ✅ 458 |
| `npx jest` Test Suites | 21 | **25** | — | ✅ 全通过 |
| 覆盖率 Stmts（全局） | 95.72% | **95.72%** | 不低于基线 | ✅ 持平 |
| 覆盖率 Branch（全局） | 93.62% | **93.72%** | 不低于基线 | ✅ +0.10 |
| 覆盖率 Funcs（全局） | 89.18% | **89.18%** | 不低于基线 | ✅ 持平 |
| `websocket-service npm test` | 通过 | 通过 | 全绿 | ✅ |
| `workflow-service npm test` | 通过 | 通过 | 全绿 | ✅ |

新增用例：**jest 侧 78 条**（13 + 16 + 14 + 35），**node:test 侧 42 条**（13 + 7 + 22）。
合计 **120 条新增用例**。

---

## 一、分支覆盖清单 → 用例映射表

### 1.1 JWT 鉴权失败（websocket/lib/auth.js）

| # | 实现分支 | 位置 | 对应用例 | 所在文件 |
| --- | --- | --- | --- | --- |
| A1 | `if (!token)` → 缺 token 早返回 `Authentication token required` | auth.js:72-76 | `空字符串 token 被当作缺 token` | auth-branch-r347b.test.js |
| A2 | 同上（null 形态） | auth.js:72 | `null token 被当作缺 token` | auth-branch-r347b.test.js |
| A3 | 同上（数字 0 形态） | auth.js:72 | `数字 0 token 被当作缺 token（0 为假值）` | auth-branch-r347b.test.js |
| A4 | `jwt.verify` catch → 非 demo 模式 `Invalid token`（alg=none） | auth.js:86-94 | `alg=none 的无签名 token 被拒绝` | auth-branch-r347b.test.js |
| A5 | 同上（jwtSecret 缺失导致 verify 抛错） | auth.js:86 | `配置缺失 jwtSecret 时任何 token 都被拒绝` | auth-branch-r347b.test.js |
| A6 | `jwt.verify` catch → demo 模式兜底 | auth.js:94-100 | `demo 模式下非字符串 token 走无效 token 兜底并生成随机用户` | auth-branch-r347b.test.js |
| A7 | 同上（过期 token） | auth.js:94 | `demo 模式下过期 token 且未提供 userId 时使用随机 id 兜底` | auth-branch-r347b.test.js |
| A8 | `if (!token)` → demo 模式兜底 | auth.js:78-80 | `demo 模式下空字符串 token 走缺 token 兜底路径` | auth-branch-r347b.test.js |
| A9 | `if (!decoded \|\| !decoded.userId)` → token 类型错 | auth.js:102-106 | `payload 不是对象的 token（签名字符串）被拒绝` | auth-branch-r347b.test.js |
| A10 | 同上 | auth.js:102 | `token 本身不是字符串（数字）时被拒绝` | auth-branch-r347b.test.js |
| A11 | 同上（userId = 0 假值） | auth.js:102 | `userId 为数字 0（假值）的 token 被拒绝` | auth-branch-r347b.test.js |
| A12 | 同上（userId = ''） | auth.js:102 | `userId 为空字符串的 token 被拒绝` | auth-branch-r347b.test.js |
| A13 | 同上 + demo 模式**不**兜底（易错差异） | auth.js:102 | `demo 模式下签名有效但缺 userId 的 token 依然被拒绝（不兜底）` | auth-branch-r347b.test.js |
| A14 | 外层 catch（`jwt.verify` 之外的异常） | auth.js:124-130 | 由 A5（jwtSecret 缺失）覆盖 verify 抛错；外层 catch 由 A4/A6 覆盖 | auth-branch-r347b.test.js |
| A15 | websocket-service 独立实现 `authenticateSocket`：缺 token → `Authentication required` | websocket-service/src/index.js:189 | `缺 token 时连接被拒绝（connect_error）` | auth-fail-r347b.test.js |
| A16 | 同上：过期 token → catch → `Authentication required` | index.js:226 | `过期 token 时连接被拒绝（connect_error）` | auth-fail-r347b.test.js |
| A17 | 同上：签名错 | index.js:226 | `签名错误的 token 时连接被拒绝（connect_error）` | auth-fail-r347b.test.js |
| A18 | 同上：payload 缺 userId → `Invalid token` | index.js:210 | `token payload 缺 userId 时连接被拒绝（connect_error）` | auth-fail-r347b.test.js |
| A19 | 同上：token 类型错（非字符串） | index.js:208/226 | `token 类型错（非字符串）时连接被拒绝（connect_error）` | auth-fail-r347b.test.js |
| A20 | 同上：token 为空字符串 | index.js:189 | `token 为空字符串时连接被拒绝（connect_error）` | auth-fail-r347b.test.js |
| A21 | 同上：有效 token → 成功（反向对照） | index.js:214-223 | `有效 token 时连接成功并收到 auth:authenticated` | auth-fail-r347b.test.js |
| A22 | websocket-service demo 模式兜底（过期 token / 签名错 / 缺 token） | index.js:194-206 / 232-244 | `demo 模式下过期 token 被放行…`、`demo 模式下签名错误的 token 被放行`、`demo 模式下缺 token 时使用 handshake 传入的 userId` | branch-r347b.test.js |
| A23 | workflow-service HTTP 鉴权门控（401） | workflow-service/src/index.js | `/api/* 未带 Authorization 时返回 401`、`/api/* 带的 Authorization 密钥错误时返回 401`、`/api/* 未带 Authorization 且 body 畸形时返回 401（鉴权先于 body 解析）`、`/api/* 的 Authorization scheme 小写 bearer 也应通过` | http-branch-r347b.test.js |

> 覆盖计数：**JWT 鉴权失败类 23 条**（要求 ≥2）。

### 1.2 房间加入 / 离开边界（websocket/lib/handlers.js + room-manager.js）

| # | 实现分支 | 位置 | 对应用例 | 所在文件 |
| --- | --- | --- | --- | --- |
| B1 | `room:join` → `ensureRoom` 自动创建不存在的房间 | handlers.js:274-280 | `加入一个尚不存在的房间会自动创建房间并返回空文档` | room-branch-r347b.test.js |
| B2 | 同上（缺 type） | handlers.js:277 | `加入房间时未传 type 时房间 type 为 undefined 但仍可加入` | room-branch-r347b.test.js |
| B3 | `addUserToRoom` → Map 按 id 去重（重复加入） | room-manager.js | `重复加入同一房间不会重复添加用户（用户集合按 id 去重）` | room-branch-r347b.test.js |
| B4 | 重复加入仍广播 `room:user_joined`（无幂等保护） | handlers.js:296 | `重复加入同一房间每次都会广播 room:user_joined（无幂等保护）` | room-branch-r347b.test.js |
| B5 | 房间容量上限分支（实现无上限，记录契约） | room-manager.js | `房间没有容量上限：100 个不同用户可以全部加入` | room-branch-r347b.test.js |
| B6 | `room:leave` → 用户在房间中时正常移除 | handlers.js:314-320 | `离开自己加入过的房间会把自己从用户集合中移除，其他人保留` | room-branch-r347b.test.js |
| B7 | `room:leave` → 房间存在但自己不在其中（no-op 但仍 emit） | handlers.js:316-326 | `离开一个存在但自己不在其中的房间：removeUserFromRoom 是 no-op，但事件照发` | room-branch-r347b.test.js |
| B8 | `room:leave` → 房间不存在 → 早返回静默 | handlers.js:318 `if (!room) return` | `离开一个不存在的房间是完全静默的 no-op（不 emit、不广播）` | room-branch-r347b.test.js |
| B9 | 离开后重新加入：房间复用不重建 | room-manager.js `ensureRoom` | `加入后离开再加入：房间被复用而不是重建` | room-branch-r347b.test.js |
| B10 | 最后一个用户离开 → 安排空闲清理定时器 | room-manager.js | `离开最后一个用户会安排空闲清理定时器（非 project 房间）` | room-branch-r347b.test.js |
| B11 | project 类型房间不安排清理 | room-manager.js | `project 类型房间离开最后一个用户不会安排清理` | room-branch-r347b.test.js |
| B12 | `disconnect` → 房间已被销毁（forEach 内 continue） | handlers.js:308 | `disconnect 时房间已被销毁：跳过该房间，不抛异常` | room-branch-r347b.test.js |
| B13 | `disconnect` → 房间存在但用户不在其中 | handlers.js:308 | `disconnect 时房间仍在但自己不在其中：removeUserFromRoom 是 no-op` | room-branch-r347b.test.js |
| B14 | `room:get_users` → payload 为 null → 解构抛错 | handlers.js:334 | `room:get_users 传入 null 会抛错但不影响其它事件处理` | room-branch-r347b.test.js |
| B15 | `room:get_users` → 缺 roomId → 返回空用户列表 | handlers.js:334 | `room:get_users 缺少 roomId 时返回空用户列表` | room-branch-r347b.test.js |
| B16 | `removeUserFromRoom` → 用户不存在 → 不安排清理 | room-manager.js | `移除不存在的用户不会安排清理定时器` | room-branch-r347b.test.js |
| B17 | websocket-service 独立实现：加入不存在的房间自动创建 | websocket-service/src/index.js:274 | `加入一个尚不存在的房间会自动创建房间` | branch-r347b.test.js |
| B18 | 同上：重复加入按 id 去重 | index.js:290 | `重复加入同一房间：用户列表不重复（按 id 去重）` | branch-r347b.test.js |
| B19 | 同上：离开自己从未加入的房间 → 静默 | index.js:318 `if (!room) return` | `离开一个自己从未加入的房间：静默无 room:left 事件` | branch-r347b.test.js |
| B20 | 同上：离开不存在的房间 → 静默 | index.js:318 | `离开一个不存在的房间：静默无 room:left 事件` | branch-r347b.test.js |
| B21 | 同上：加入后离开 → 收到 room:left | index.js:323 | `先加入再离开：收到 room:left` | branch-r347b.test.js |

> 覆盖计数：**房间加入/离开边界类 21 条**（要求 ≥2）。

### 1.3 消息分发（无人订阅房间 / 广播体超长 / 非 JSON 消息体）

| # | 实现分支 | 位置 | 对应用例 | 所在文件 |
| --- | --- | --- | --- | --- |
| C1 | `doc:operation` → 房间存在但无订阅者 → 广播无回显 | handlers.js:doc:operation | `向无人订阅的房间广播 doc:operation：只广播、不回显给发送者` | message-dispatch-r347b.test.js |
| C2 | `cursor:move` → 无人订阅 → 静默 | handlers.js | `向无人订阅的房间发 cursor:move：静默无广播` | message-dispatch-r347b.test.js |
| C3 | `presence:typing` → 无人订阅 → 静默 | handlers.js | `向无人订阅的房间发 presence:typing：静默无广播` | message-dispatch-r347b.test.js |
| C4 | `selection:update` → 无人订阅 → 静默 | handlers.js | `向无人订阅的房间发 selection:update：静默无广播` | message-dispatch-r347b.test.js |
| C5 | 广播体超长（1MB）不截断 | handlers.js / server.js `maxHttpBufferSize` | `广播体超长（1MB 内容）会被完整广播，内容与长度都不截断` | message-dispatch-r347b.test.js |
| C6 | 超长广播后 revision 仍只 +1 | handlers.js | `广播体超长时 revision 仍然只 +1` | message-dispatch-r347b.test.js |
| C7 | 非 JSON 消息体（字符串 payload）→ `Room not found` | handlers.js | `非 JSON 的消息体（字符串 payload）进入 doc:operation 时报 Room not found` | message-dispatch-r347b.test.js |
| C8 | 非 JSON 消息体（数组 payload）→ roomId undefined | handlers.js:275 解构 | `非 JSON 的消息体（数组 payload）进入 room:join 时 roomId 为 undefined` | message-dispatch-r347b.test.js |
| C9 | 非 JSON 消息体（null payload）→ catch 兜底 | handlers.js catch | `非 JSON 的消息体（null payload）进入 room:join 时抛错并被 catch 兜住` | message-dispatch-r347b.test.js |
| C10 | 非 JSON 消息体（数字 payload）→ `Room not found` | handlers.js | `非 JSON 的消息体（数字 payload）进入 doc:sync 时报 Room not found` | message-dispatch-r347b.test.js |
| C11 | 真实 Socket.IO 链路：无人订阅房间 → 无回显无报错 | websocket/lib/server.js | `向没有任何订阅者的房间广播消息：发送者收不到任何回显` | message-dispatch-r347b.test.js |
| C12 | 真实链路：1MB 广播体端到端长度不变 | server.js | `超长广播体（1MB）经真实 socket.io 链路传输后长度不变` | message-dispatch-r347b.test.js |
| C13 | 真实链路：engine.io 非 JSON polling 报文 → 4xx 且进程存活 | engine.io | `非 JSON 的 engine.io polling 报文被拒绝，服务进程仍然存活` | message-dispatch-r347b.test.js |
| C14 | 真实链路：非 JSON 事件 payload 不打挂连接 | server.js | `非 JSON 的消息体作为事件 payload 发送时不会打挂连接` | message-dispatch-r347b.test.js |
| C15 | websocket-service：房间存在但无其它成员 → 无回显无报错 | websocket-service/src/index.js:365 | `向无人订阅（房间存在但无其它成员）的房间发 doc:operation：不产生回显，也不报错` | branch-r347b.test.js |
| C16 | websocket-service：房间不存在 → `Room not found` | index.js:367 | `向不存在的房间发 doc:operation：返回 Room not found 且不打挂连接` | branch-r347b.test.js |
| C17 | websocket-service：1MB 广播体端到端完整 | index.js | `广播体超长（1MB）：内容完整送达接收方，不被截断` | branch-r347b.test.js |
| C18 | websocket-service：非 JSON 事件 payload 不打挂连接 | index.js | `非 JSON 的消息体作为事件 payload：不会打挂连接` | branch-r347b.test.js |
| C19 | websocket-service：engine.io 非 JSON polling 报文 → 4xx 且进程存活 | engine.io | `非 JSON 的 engine.io polling 报文被拒绝，服务进程仍然存活` | branch-r347b.test.js |

> 覆盖计数：**消息分发类 19 条**（要求 ≥2）。

### 1.4 workflow 引擎（输入校验失败 / 状态机非法转移 / 执行器抛错 / 并发或重复 resume / checkpoint 缺失）

| # | 实现分支 | 位置 | 对应用例 | 所在文件 |
| --- | --- | --- | --- | --- |
| D1 | `execute(undefined)` → `Workflow not found` | WorkflowEngine.js | `execute 传入 undefined 的 workflowId 抛出 Workflow not found` | engine-branch-r347b.test.js |
| D2 | `execute('')` → `Workflow not found: ` | WorkflowEngine.js | `execute 传入空字符串的 workflowId 抛出 Workflow not found` | engine-branch-r347b.test.js |
| D3 | `validateWorkflow(null)` → TypeError | WorkflowEngine.js | `validateWorkflow 收到 null 会抛 TypeError（而不是自定义错误）` | engine-branch-r347b.test.js |
| D4 | `validateWorkflow(undefined)` → TypeError | WorkflowEngine.js | `validateWorkflow 收到 undefined 会抛 TypeError` | engine-branch-r347b.test.js |
| D5 | `nodes` 不是数组 → TypeError | WorkflowEngine.js | `validateWorkflow 的 nodes 为对象（不是数组）时抛 TypeError` | engine-branch-r347b.test.js |
| D6 | `nodes` 为 null → `no nodes defined` | WorkflowEngine.js | `validateWorkflow 的 nodes 为 null 时抛 no nodes defined` | engine-branch-r347b.test.js |
| D7 | `registerWorkflow(undefined)` → TypeError | WorkflowEngine.js | `registerWorkflow 的 workflow 为 undefined 时抛 TypeError` | engine-branch-r347b.test.js |
| D8 | 已完成的执行被 pause（**非法状态转移，无守卫**） | WorkflowEngine.js `pauseExecution` | `已完成的执行被 pause 后状态被强行改成 paused（无状态机守卫）` | engine-branch-r347b.test.js |
| D9 | 已取消的执行被 pause（**非法状态转移**） | 同上 | `已取消的执行被 pause 后状态被改成 paused（无状态机守卫）` | engine-branch-r347b.test.js |
| D10 | 重复 cancel 同一执行（幂等性） | `cancelExecution` | `对已完成的执行重复 cancel 会刷新 endTime（无幂等保护）` | engine-branch-r347b.test.js |
| D11 | cancel 不存在的执行 → `Execution not found` | `cancelExecution` | `对不存在的执行 cancel 抛 Execution not found` | engine-branch-r347b.test.js |
| D12 | 执行器返回非 Promise 值 | `executeNode` | `执行器返回一个非 Promise 的值时，输出被原样接受` | engine-branch-r347b.test.js |
| D13 | 执行器抛非 Error 值（字符串） | `executeNode` catch | `执行器抛出非 Error 值（字符串）时，execution.error.message 为 undefined` | engine-branch-r347b.test.js |
| D14 | 节点超时 → `Execution timeout` | `executeNode` timeout | `节点超时（node.timeout）触发 Execution timeout 并使执行失败` | engine-branch-r347b.test.js |
| D15 | `retry.maxAttempts = 0` → 不重试直接失败 | `executeNode` retry | `retry.maxAttempts 为 0 时不重试，直接失败` | engine-branch-r347b.test.js |
| D16 | 无对应 executor → node 记录 failed | `executeNode` | `执行器不存在时 nodeExecution 记录 failed 状态` | engine-branch-r347b.test.js |
| D17 | 重试后成功 → `retryCount` 记录 | `executeNode` retry | `重试后成功时 nodeExecution 记录 retryCount` | engine-branch-r347b.test.js |
| D18 | resume 不存在的 checkpoint → `Checkpoint not found` | `resumeFromCheckpoint` | `resume 一个不存在的 checkpoint 抛 Checkpoint not found` | engine-branch-r347b.test.js |
| D19 | checkpoint 缺 `state` → TypeError | `resumeFromCheckpoint` | `checkpoint 存在但 state 缺失时 resume 抛 TypeError` | engine-branch-r347b.test.js |
| D20 | checkpoint 指向已删除的执行 → `Execution not found` | `resumeFromCheckpoint` | `checkpoint 的 executionId 指向已被删除的执行时抛 Execution not found` | engine-branch-r347b.test.js |
| D21 | `createCheckpoint` 在无节点执行时 `nodeId` undefined | `createCheckpoint` | `createCheckpoint 在没有任何节点执行时 nodeId 为 undefined` | engine-branch-r347b.test.js |
| D22 | `createCheckpoint` **不写 executionId** → resume 必然失败 | `createCheckpoint` vs `resumeFromCheckpoint` | `createCheckpoint 生成的 checkpoint 没有 executionId，导致 resume 必然失败` | engine-branch-r347b.test.js |
| D23 | **重复** resume 同一 checkpoint → 触发两次 | `resumeFromCheckpoint` | `重复 resume 同一个 checkpoint 会重复触发执行并再次 emit execution:resumed` | engine-branch-r347b.test.js |
| D24 | **并发** resume 同一 checkpoint | `resumeFromCheckpoint` | `并发 resume 同一个 checkpoint：两个 resume 都会跑，节点执行数增加` | engine-branch-r347b.test.js |
| D25 | resume 后执行状态置 running 并重跑 | `resumeFromCheckpoint` | `resume 后 execution 状态被置为 running 并重新跑节点` | engine-branch-r347b.test.js |
| D26 | 检查点定时器周期性创建 checkpoint | `startCheckpointTimer` | `运行中的执行会被检查点定时器周期性创建 checkpoint` | engine-branch-r347b.test.js |
| D27 | `safeEval` 非字符串 → false | `safeEval` | `safeEval 传入非字符串表达式返回 false` | engine-branch-r347b.test.js |
| D28 | `safeEval` 空白串 → false | `safeEval` | `safeEval 传入空白字符串返回 false` | engine-branch-r347b.test.js |
| D29 | `safeEval` `${true}` / `${false}` | `safeEval` | `safeEval 支持 ${true} / ${false} 字面量` | engine-branch-r347b.test.js |
| D30 | `safeEval` 数组下标路径 | `safeEval` / `resolvePath` | `safeEval 支持数组下标路径 a[0].b` | engine-branch-r347b.test.js |
| D31 | `resolvePath` 中间节点 null | `resolvePath` | `resolvePath 遇到 null 中间节点返回 undefined` | engine-branch-r347b.test.js |
| D32 | `evaluateCondition` 空串 → `!condition` 早返回 true | `evaluateCondition` | `evaluateCondition 对空字符串条件走 !condition 早返回（true）` | engine-branch-r347b.test.js |
| D33 | `evaluateCondition` null → 早返回 true | 同上 | `evaluateCondition 对 null 条件走 !condition 早返回（true）` | engine-branch-r347b.test.js |
| D34 | `evaluateCondition` 非法路径 → `condition:error` + false | `evaluateCondition` catch | `evaluateCondition 对非法占位符路径 a..b 触发 condition:error 并返回 false` | engine-branch-r347b.test.js |
| D35 | 入参变量覆盖 workflow 变量 | `execute` | `execute 的入参变量覆盖 workflow.variables 中的同名键` | engine-branch-r347b.test.js |
| D36 | HTTP：POST /api/workflows 缺 version → 400 | workflow-service/src/index.js | `POST /api/workflows 缺 version 返回 400` | http-branch-r347b.test.js |
| D37 | HTTP：缺 name → 400 | 同上 | `POST /api/workflows 缺 name 返回 400` | http-branch-r347b.test.js |
| D38 | HTTP：缺 id → 自动生成，201 | 同上 | `POST /api/workflows 缺 id 时自动生成 id 并返回 201` | http-branch-r347b.test.js |
| D39 | HTTP：body 是数组 → 400 | 同上 | `POST /api/workflows 的 body 是数组时返回 400` | http-branch-r347b.test.js |
| D40 | HTTP：畸形 JSON → 400（非 500） | 同上 | `POST /api/workflows 的 body 是畸形 JSON 时返回 400（不是 500）` | http-branch-r347b.test.js |
| D41 | HTTP：空 body → 400 | 同上 | `POST /api/workflows 的 body 为空时返回 400` | http-branch-r347b.test.js |
| D42 | HTTP：pause 不存在的执行 → 400 | 同上 | `POST /api/executions/:id/pause 对不存在的执行返回 400` | http-branch-r347b.test.js |
| D43 | HTTP：cancel 不存在的执行 → 400 | 同上 | `POST /api/executions/:id/cancel 对不存在的执行返回 400` | http-branch-r347b.test.js |
| D44 | HTTP：pause 已完成的执行（**无状态机守卫**） | 同上 | `pause 一个已完成的执行：HTTP 层不校验状态机，执行被改成 paused` | http-branch-r347b.test.js |
| D45 | HTTP：PUT 不存在的 id → 404 | 同上 | `PUT /api/workflows/:id 对不存在的 id 返回 404` | http-branch-r347b.test.js |
| D46 | HTTP：DELETE 不存在的 id → 404 | 同上 | `DELETE /api/workflows/:id 对不存在的 id 返回 404` | http-branch-r347b.test.js |
| D47 | HTTP：execute 不存在的 workflow → 404 | 同上 | `POST /api/workflows/:id/execute 对不存在的工作流返回 404` | http-branch-r347b.test.js |
| D48 | HTTP：execute 不带 body → 200 | 同上 | `POST /api/workflows/:id/execute 不带 body 时仍返回 200（variables 缺省为 undefined）` | http-branch-r347b.test.js |
| D49 | HTTP：resume 不存在的 checkpointId → 400 | 同上 | `POST /api/executions/:id/resume 传不存在的 checkpointId 返回 400` | http-branch-r347b.test.js |
| D50 | HTTP：resume 不带 checkpointId → 400 | 同上 | `POST /api/executions/:id/resume 不带 checkpointId 返回 400（Checkpoint not found: undefined）` | http-branch-r347b.test.js |
| D51 | HTTP：resume 不带 body → 400 | 同上 | `POST /api/executions/:id/resume 不带 body 返回 400` | http-branch-r347b.test.js |
| D52 | HTTP：GET 不存在的执行 → 404 | 同上 | `GET /api/executions/:id 对不存在的执行返回 404` | http-branch-r347b.test.js |
| D53 | HTTP：/health 免鉴权 | 同上 | `/health 不需要鉴权即可访问` | http-branch-r347b.test.js |

> 覆盖计数：**workflow 引擎类 53 条**（要求 ≥2）。

---

## 二、新增用例清单

### 2.1 `7zi-backend/websocket/__tests__/auth-branch-r347b.test.js`（13 条）

1. 空字符串 token 被当作缺 token（Authentication token required）
2. null token 被当作缺 token
3. 数字 0 token 被当作缺 token（0 为假值）
4. alg=none 的无签名 token 被拒绝
5. 配置缺失 jwtSecret 时任何 token 都被拒绝
6. payload 不是对象的 token（签名字符串）被拒绝
7. token 本身不是字符串（数字）时被拒绝
8. userId 为数字 0（假值）的 token 被拒绝
9. userId 为空字符串的 token 被拒绝
10. demo 模式下签名有效但缺 userId 的 token 依然被拒绝（不兜底）
11. demo 模式下非字符串 token 走无效 token 兜底并生成随机用户
12. demo 模式下过期 token 且未提供 userId 时使用随机 id 兜底
13. demo 模式下空字符串 token 走缺 token 兜底路径

### 2.2 `7zi-backend/websocket/__tests__/room-branch-r347b.test.js`（16 条）

1. 加入一个尚不存在的房间会自动创建房间并返回空文档
2. 加入房间时未传 type 时房间 type 为 undefined 但仍可加入
3. 重复加入同一房间不会重复添加用户（用户集合按 id 去重）
4. 重复加入同一房间每次都会广播 room:user_joined（无幂等保护）
5. 房间没有容量上限：100 个不同用户可以全部加入
6. 离开自己加入过的房间会把自己从用户集合中移除，其他人保留
7. 离开一个存在但自己不在其中的房间：removeUserFromRoom 是 no-op，但事件照发
8. 离开一个不存在的房间是完全静默的 no-op（不 emit、不广播）
9. 加入后离开再加入：房间被复用而不是重建
10. 离开最后一个用户会安排空闲清理定时器（非 project 房间）
11. project 类型房间离开最后一个用户不会安排清理
12. disconnect 时房间已被销毁：跳过该房间，不抛异常
13. disconnect 时房间仍在但自己不在其中：removeUserFromRoom 是 no-op
14. room:get_users 传入 null 会抛错但不影响其它事件处理
15. room:get_users 缺少 roomId 时返回空用户列表
16. 移除不存在的用户不会安排清理定时器

### 2.3 `7zi-backend/websocket/__tests__/message-dispatch-r347b.test.js`（14 条）

单元（fake socket，10 条）：

1. 向无人订阅的房间广播 doc:operation：只广播、不回显给发送者
2. 向无人订阅的房间发 cursor:move：静默无广播
3. 向无人订阅的房间发 presence:typing：静默无广播
4. 向无人订阅的房间发 selection:update：静默无广播
5. 广播体超长（1MB 内容）会被完整广播，内容与长度都不截断
6. 广播体超长时 revision 仍然只 +1
7. 非 JSON 的消息体（字符串 payload）进入 doc:operation 时报 Room not found
8. 非 JSON 的消息体（数组 payload）进入 room:join 时 roomId 为 undefined
9. 非 JSON 的消息体（null payload）进入 room:join 时抛错并被 catch 兜住
10. 非 JSON 的消息体（数字 payload）进入 doc:sync 时报 Room not found

真实 Socket.IO 链路（4 条）：

11. 向没有任何订阅者的房间广播消息：发送者收不到任何回显
12. 超长广播体（1MB）经真实 socket.io 链路传输后长度不变
13. 非 JSON 的 engine.io polling 报文被拒绝，服务进程仍然存活
14. 非 JSON 的消息体作为事件 payload 发送时不会打挂连接

### 2.4 `7zi-backend/workflow-engine/__tests__/engine-branch-r347b.test.js`（35 条）

- 输入校验失败（7 条）：execute(undefined) / execute('') / validateWorkflow(null) / validateWorkflow(undefined) / nodes 非数组 / nodes 为 null / registerWorkflow(undefined)
- 状态机非法转移（4 条）：已完成被 pause / 已取消被 pause / 重复 cancel / cancel 不存在的执行
- 执行器抛错（6 条）：非 Promise 返回值 / 抛非 Error / 节点超时 / maxAttempts=0 / 无 executor / 重试后成功
- checkpoint 缺失与并发/重复 resume（9 条）：checkpoint 不存在 / state 缺失 / executionId 悬空 / createCheckpoint 无节点 / createCheckpoint 缺 executionId / 重复 resume / 并发 resume / resume 后状态 running / 检查点定时器
- 条件与变量边界（9 条）：safeEval 非字符串 / 空白串 / `${true}`/`${false}` / 数组下标路径 / resolvePath null 中间节点 / evaluateCondition 空串 / null / 非法路径 / 入参变量覆盖

### 2.5 `7zi-backend/websocket-service/test/branch-r347b.test.js`（13 条）

demo 模式开启下的房间 / 消息分发分支：

1. demo 模式下过期 token 被放行，用户 id 为随机生成的 demo id
2. demo 模式下签名错误的 token 被放行
3. demo 模式下缺 token 时使用 handshake 传入的 userId
4. 加入一个尚不存在的房间会自动创建房间
5. 重复加入同一房间：用户列表不重复（按 id 去重）
6. 离开一个自己从未加入的房间：静默无 room:left 事件
7. 离开一个不存在的房间：静默无 room:left 事件
8. 先加入再离开：收到 room:left
9. 向无人订阅（房间存在但无其它成员）的房间发 doc:operation：不产生回显，也不报错
10. 向不存在的房间发 doc:operation：返回 Room not found 且不打挂连接
11. 广播体超长（1MB）：内容完整送达接收方，不被截断
12. 非 JSON 的消息体作为事件 payload：不会打挂连接
13. 非 JSON 的 engine.io polling 报文被拒绝，服务进程仍然存活

### 2.6 `7zi-backend/websocket-service/test/auth-fail-r347b.test.js`（7 条）

独立子进程（`WS_ALLOW_DEMO=false`，因为 `ALLOW_DEMO_MODE` 在模块加载时只读一次）：

1. 缺 token 时连接被拒绝（connect_error）
2. 过期 token 时连接被拒绝（connect_error）
3. 签名错误的 token 时连接被拒绝（connect_error）
4. token payload 缺 userId 时连接被拒绝（connect_error）
5. token 类型错（非字符串）时连接被拒绝（connect_error）
6. token 为空字符串时连接被拒绝（connect_error）
7. 有效 token 时连接成功并收到 auth:authenticated

### 2.7 `7zi-backend/workflow-service/test/http-branch-r347b.test.js`（22 条）

1. POST /api/workflows 缺 version 返回 400
2. POST /api/workflows 缺 name 返回 400
3. POST /api/workflows 缺 id 时自动生成 id 并返回 201
4. POST /api/workflows 的 body 是数组时返回 400
5. POST /api/workflows 的 body 是畸形 JSON 时返回 400（不是 500）
6. POST /api/workflows 的 body 为空时返回 400
7. POST /api/executions/:id/pause 对不存在的执行返回 400
8. POST /api/executions/:id/cancel 对不存在的执行返回 400
9. pause 一个已完成的执行：HTTP 层不校验状态机，执行被改成 paused
10. PUT /api/workflows/:id 对不存在的 id 返回 404
11. DELETE /api/workflows/:id 对不存在的 id 返回 404
12. POST /api/workflows/:id/execute 对不存在的工作流返回 404
13. POST /api/workflows/:id/execute 不带 body 时仍返回 200
14. POST /api/executions/:id/resume 传不存在的 checkpointId 返回 400
15. POST /api/executions/:id/resume 不带 checkpointId 返回 400
16. POST /api/executions/:id/resume 不带 body 返回 400
17. GET /api/executions/:id 对不存在的执行返回 404
18. /api/* 未带 Authorization 时返回 401（即使 body 合法）
19. /api/* 带的 Authorization 密钥错误时返回 401
20. /api/* 的 Authorization scheme 小写 bearer 也应通过（大小写不敏感）
21. /api/* 未带 Authorization 且 body 畸形时返回 401（鉴权先于 body 解析）
22. /health 不需要鉴权即可访问

---

## 三、jest 完整统计

### 3.1 `cd 7zi-backend && npx jest`

```
PASS workflow-engine-local workflow-engine/__tests__/engine-branch-r347b.test.js
PASS websocket websocket/__tests__/auth-branch-r347b.test.js
PASS websocket websocket/__tests__/room-manager.test.js
PASS workflow-engine-local workflow-engine/__tests__/server-lifecycle-r197b.test.js
PASS websocket websocket/__tests__/error-branches-r197b.test.js
PASS websocket websocket/__tests__/jwt-secret.test.js
...

Test Suites: 25 passed, 25 total
Tests:       458 passed, 458 total
Snapshots:   0 total
Time:        28.728 s
Ran all test suites in 3 projects.
```

**Tests = 458（基线 380，新增 78）**，全部通过，0 failed / 0 skipped / 0 todo。

### 3.2 `cd 7zi-backend && npx jest --coverage`

```
Test Suites: 25 passed, 25 total
Tests:       458 passed, 458 total
Snapshots:   0 total
Time:        33.514 s
```

覆盖率表（本轮后）：

```
File                                          | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
----------------------------------------------|---------|----------|---------|---------|------------------
All files                                     |   95.72 |    93.72 |   89.18 |   95.72 |
 7zi-backend/websocket/__tests__              |   96.73 |    94.28 |     100 |   96.73 |
  helpers.js                                  |   96.73 |    94.28 |     100 |   96.73 | 59-62,100-101
 7zi-backend/websocket/lib                    |     100 |    98.69 |      96 |     100 |
  auth.js                                     |     100 |      100 |   83.33 |     100 |
  config.js                                   |     100 |      100 |     100 |     100 |
  handlers.js                                 |     100 |    98.21 |     100 |     100 | 46
  jwt-secret.js                               |     100 |      100 |     100 |     100 |
  room-manager.js                             |     100 |    96.77 |     100 |     100 | 38
  server.js                                   |     100 |      100 |     100 |     100 |
 7zi-backend/workflow-engine                  |   96.82 |    88.88 |     100 |   96.82 |
  server.js                                   |   96.82 |    88.88 |     100 |   96.82 | 62-63
 workflow-engine/backend                       |   97.37 |    95.16 |     100 |   97.37 |
  server.js                                   |   97.37 |    95.16 |     100 |   97.37 | 237-240,379-383,527-531
 workflow-engine/backend/src/engine           |   92.43 |    88.03 |      96 |   92.43 |
  WorkflowEngine.js                           |   92.43 |    88.03 |      96 |   92.43 | 103-104,125-126,182-183,218,246-248,288-289,325-329,331,414-426,484-489,522-525
 workflow-engine/backend/src/engine/executors |   91.35 |    95.65 |   88.57 |   91.35 |
  index.js                                    |   91.35 |    95.65 |   88.57 |   91.35 | 293-295,298-317,320-323,326-335
 workflow-engine/backend/test/api             |   93.47 |      100 |   30.76 |   93.47 |
  setup.js                                    |   93.47 |      100 |   30.76 |   93.47 | 40-41,45
 workflow-engine/backend/websocket            |    92.3 |    86.36 |   93.75 |    92.3 |
  WebSocketManager.js                         |    92.3 |    86.36 |   93.75 |    92.3 | 67-69,80-81,86,100,126-131,134-135,192-193,250-252,297-307
```

---

## 四、覆盖率前后对比

对比方法：把本轮 4 个新增 jest 文件临时移出仓库，跑 `npx jest --coverage` 取得基线，再放回。

| 指标 | 基线（380 tests） | 本轮后（458 tests） | 变化 |
| --- | --- | --- | --- |
| All files — Stmts | 95.72% | 95.72% | 持平（已达 100% 上限的绝大多数文件） |
| All files — Branch | 93.62% | **93.72%** | **+0.10** |
| All files — Funcs | 89.18% | 89.18% | 持平 |
| All files — Lines | 95.72% | 95.72% | 持平 |
| `websocket/lib/handlers.js` Branch | 97.95% | **98.21%** | **+0.26** |
| `websocket/lib/room-manager.js` Branch | 96.77% | 96.77% | 持平 |
| `websocket/lib/auth.js` Branch | 100% | 100% | 持平（已满） |
| `websocket/lib/server.js` Branch | 100% | 100% | 持平（已满） |

结论：**覆盖率不低于基线**（Branch 提升 0.10 个百分点，其余持平）。

> 说明：`workflow-engine/backend/**` 的覆盖率数字不受本轮影响 —— 本仓
> `7zi-backend/workflow-engine/` 只有 `server.js`（没有 `src/engine/executors/`，
> 那是另一个仓库）。引擎实现在 `7zi-backend/workflow-service/src/engine/`，
> 该目录不在 jest 的 `collectCoverageFrom` 范围内，因此本轮针对引擎写的
> 35 条用例**不计入覆盖率统计**，但确实执行并覆盖了引擎的分支。

---

## 五、验收命令实跑输出

### 5.1 `cd 7zi-backend && npx jest`

```
Test Suites: 25 passed, 25 total
Tests:       458 passed, 458 total
Snapshots:   0 total
Time:        28.728 s
Ran all test suites in 3 projects.
```
✅ 全绿，Tests = **458 > 380**。

### 5.2 `cd 7zi-backend && npx jest --coverage`

```
Test Suites: 25 passed, 25 total
Tests:       458 passed, 458 total
Snapshots:   0 total
Time:        33.514 s
```
✅ 全绿，覆盖率见第四节。

### 5.3 `cd 7zi-backend/websocket-service && npm test`

```
────────────────────────────────────────────────────────────
 Final Results
────────────────────────────────────────────────────────────
 Unit tests (RoomManager) : PASSED
 Unit tests (jwt-secret)  : PASSED
 Unit tests (logger)      : PASSED
 Integration tests        : PASSED
 Branch tests (rooms)    : PASSED
 Branch tests (auth)     : PASSED
✅ All tests passed
```
✅ 全绿。退出码 0。

### 5.4 `cd 7zi-backend/workflow-service && npm test`

```
------------------------------------------------------------
 Final Results
------------------------------------------------------------
 Engine unit tests : PASSED
 Logger unit tests : PASSED
 HTTP integration  : PASSED
 HTTP branch tests : PASSED
ALL TESTS PASSED
```
✅ 全绿。退出码 0。

---

## 六、改动文件清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `7zi-backend/websocket/__tests__/auth-branch-r347b.test.js` | 新增 | 13 条 JWT 鉴权失败分支用例 |
| `7zi-backend/websocket/__tests__/room-branch-r347b.test.js` | 新增 | 16 条房间加入/离开边界用例 |
| `7zi-backend/websocket/__tests__/message-dispatch-r347b.test.js` | 新增 | 14 条消息分发边界用例（10 单元 + 4 真实链路） |
| `7zi-backend/workflow-engine/__tests__/engine-branch-r347b.test.js` | 新增 | 35 条 workflow 引擎分支用例 |
| `7zi-backend/websocket-service/test/branch-r347b.test.js` | 新增 | 13 条房间/消息分发分支用例（demo 模式） |
| `7zi-backend/websocket-service/test/auth-fail-r347b.test.js` | 新增 | 7 条 JWT 鉴权失败用例（demo 关闭，独立进程） |
| `7zi-backend/workflow-service/test/http-branch-r347b.test.js` | 新增 | 22 条 workflow-service HTTP 分支用例 |
| `7zi-backend/websocket-service/test/run.js` | 修改 | 把两个新文件接入既有 node:test runner |
| `7zi-backend/workflow-service/test/run.js` | 修改 | 把新文件接入既有 node:test runner |

**未改动任何生产实现文件**（`7zi-backend/websocket/lib/*`、`7zi-backend/workflow-engine/server.js`、`7zi-backend/workflow-service/src/*`、`7zi-backend/websocket-service/src/*` 全部零改动）。
**未改动 package.json / lockfile，零新增依赖**（socket.io-client 与 jsonwebtoken 均为各服务已安装的依赖）。
**未执行任何 git add / commit / reset / clean。**

---

## 七、实现修复

**（空）** —— 本轮没有遇到「无法用测试表达」的分支，所有发现的问题都能用用例固化当前行为。

不过以下几条是**用例记录下来的实现现状**（不是本轮引入的问题，仅作后续参考）：

1. `websocket/lib/auth.js`：`allowDemoMode=true` 时，**签名有效但缺 userId** 的 token 会被拒绝（不兜底），而**签名无效**的 token 会被兜底放行。这个不对称容易被误解，已由 `demo 模式下签名有效但缺 userId 的 token 依然被拒绝（不兜底）` 固化。
2. `workflow-service/src/engine/WorkflowEngine.js`：`createCheckpoint()` 生成的 checkpoint **不写 `executionId`**，而 `resumeFromCheckpoint()` 依赖 `checkpoint.executionId` 定位执行 ⇒ 用 `createCheckpoint()` 产出的 checkpoint 调 `resumeFromCheckpoint()` 必然抛 `Execution not found: undefined`。已由 `createCheckpoint 生成的 checkpoint 没有 executionId，导致 resume 必然失败` 固化。
3. `WorkflowEngine.pauseExecution()` / `cancelExecution()` **没有状态机守卫**：已 completed / 已 cancelled 的执行可以被强行改成 paused。
4. `resumeFromCheckpoint()` **没有幂等/并发保护**：同一 checkpoint 可以被重复 resume，也可以被并发 resume，节点会重复执行。
5. `websocket/lib/handlers.js`：`room:leave` 在「房间存在但用户不在其中」时，`removeUserFromRoom` 是 no-op，但依然 `emit('room:left')` 并广播 `room:user_left`（用户会收到一条自己「离开」了别人房间的事件）。
6. `websocket/lib/handlers.js`：`room:join` **没有重复加入的幂等保护**，同一用户重复 join 会重复广播 `room:user_joined`。
7. `websocket-service/src/index.js`：`ALLOW_DEMO_MODE` 在模块加载时读取一次，无法在同一进程内切换 —— 这是本轮把鉴权失败用例拆成独立子进程的原因。
