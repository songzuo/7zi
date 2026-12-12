# T946 · workflow/executors 执行器补测报告（2026-12-13）

## 背景纠偏

D2 盘点（`reports/d2-test-discovery-20261213.md`）称 `src/lib/workflow/executors` 9 文件 0 测试。
复核时发现 `__tests__/executors.test.ts`（19 用例）已被此前提交入库（security R204 批，e1e4195a80），
但其文件头自承排除 Agent / HumanInput / Loop 三只执行器（"依赖外部服务或长循环，不在本组"）。
复核源码后三者均可无外部依赖直测（Agent 为模拟调用；HumanInput 轮询+mock；Loop 纯模拟迭代），
本轮补齐这三只，并连同既有 19 例全量复跑。

## 本轮交付

| 文件 | 用例 | 状态 |
|---|---|---|
| `src/lib/workflow/executors/__tests__/agent-executor.test.ts` | 15 | 新增 |
| `src/lib/workflow/executors/__tests__/human-input-executor.test.ts` | 16 | 新增 |
| `src/lib/workflow/executors/__tests__/loop-executor.test.ts` | 34 | 新增 |
| `src/lib/workflow/executors/__tests__/executors.test.ts` | 19 | 既有，未改 |

`npx vitest run src/lib/workflow/executors` → **4 files / 84 tests 全通过**（无 skip）。

## 覆盖矩阵

### Start / End / Condition / Parallel / Wait / Registry（既有 executors.test.ts，未改）
| 执行器 | 已覆盖分支 | 未覆盖 / 理由 |
|---|---|---|
| Start | canHandle、validate 缺 id/name、execute SUCCESS + inputs 独立拷贝 | — |
| End | canHandle、validate、execute 收集 finalOutputs/finalVariables 拷贝 | — |
| Condition | canHandle、validate（缺 config/空表达式/不安全）、execute true/false/默认 label、表达式抛错回退 false、{{template}} 读取 | 非 Error 抛错（safe-expression 恒抛 Error，不可达） |
| Parallel | canHandle、validate、execute 标记 SUCCESS | — |
| Wait | canHandle、validate（缺 config/无 duration 与 event/负时长/duration=0 被拒现状）、execute duration=0、waitForEvent | execute catch→FAILED 分支（waitWithDuration/waitForEvent 内部无抛错点，需故障注入，下轮再议） |
| Registry | 内置注册全类型（SUBWORKFLOW 无内置）、unregister/clear、register 自定义、单例类型唯一性 | register 覆盖已注册类型（顺序依赖，单例场景已被 get 唯一性覆盖） |

### Agent（新增 agent-executor.test.ts，15 例）
| 分支 | 覆盖 |
|---|---|
| canHandle 仅 AGENT | ✓ |
| validate 合法（仅 id / 仅 type / 两者）、缺 id/name、缺 agentConfig（不追加 id/type 错误）、id+type 皆空 | ✓ |
| execute 成功：输出形状、model 回退 'default'、仅 type 时结果文案 | ✓ |
| 输入合并优先级 inputs < variables < node.config.inputs，且不污染 context | ✓ |
| timeout 语义：延迟截断 min(timeout,100)ms（fake timers） | ✓ |
| 哨兵 `__FORCE_FAIL__` → FAILED/code/retryable/stack、error 日志、失败即时（先于延迟） | ✓ |
| 未覆盖：非 Error 抛错的 catch 文案分支（executeAgent 只抛 Error，不可达）；真实 AgentScheduler 调用（源码为模拟实现，无外部契约） | 理由如述 |

### HumanInput（新增 human-input-executor.test.ts，16 例）
| 分支 | 覆盖 |
|---|---|
| canHandle 仅 HUMAN_INPUT | ✓ |
| validate：缺 id/name/config、fields 缺失/非数组/空、字段缺 name/type/label、非法 type、select 无 options（含空数组）、requiredApprovals<1、timeout<0 | ✓ |
| execute 成功 mock 路径：各字段类型生成规则 + defaultValue 优先、pending 清理 | ✓ |
| execute 幂等：completedInputs 命中立即 SUCCESS 不再轮询 | ✓ |
| 外部 submitInput（轮询期到达）返回真实提交（**含 D-HI2 回归钉**） | ✓ |
| execute 超时：timeout=0.05s → FAILED/HUMAN_INPUT_TIMEOUT、retryable=false、pending 清理、warn 日志 | ✓ |
| timeout 内提交到达（fake timers）→ SUCCESS | ✓ |
| submitInput 校验：必填/数字类型/min/max/pattern/select 选项/日期合法性，失败不消耗 pending；无 pending 抛错 | ✓ |
| getPendingTasks/getPendingTask（含 timeoutAt）、cancelTask、clearCompletedInputs 前缀/全清 | ✓ |
| 未覆盖：execute catch→HUMAN_INPUT_FAILED 分支（generateMockInput/validateInput 无抛错点纯函数；timeoutAt 判定后 submit 竞态窗已由 D-HI2 修复消除该路径） | 理由如述，非 Error 抛错分支同理不可达 |

### Loop（新增 loop-executor.test.ts，34 例）
| 分支 | 覆盖 |
|---|---|
| normalizeLoopType：conditional→while、fixed→for、undefined/null/''→while、透传 | ✓ |
| canHandle 仅 LOOP | ✓ |
| validate：合法各型（含 SSOT 词汇）、缺 id/name、缺 loopConfig 提前返回、非法 loopType、while/doWhile 缺条件/不安全、for 缺 forConfig/start/end 非数字/step=0、foreach 缺 config/array 缺失或不安全/variableName 缺失、maxIterations<1、timeout<0 | ✓ |
| while：恒假 0 次、预置初值条件计数（3 次）、恒真跑满 maxIterations、SSOT conditional、timeout 超时、collectResults 有/无两侧（D-L2 钉现状） | ✓ |
| doWhile：恒假至少 1 次、条件计数、maxIterations | ✓ |
| for：正/负步长、step 缺省、空区间 0 次、变量名/__loop_current__/__loop_index__ 回写、maxIterations 截断、SSOT fixed 输出规范名 | ✓ |
| foreach：元素/索引/__loop_element__ 回写、非数组归一 []（D-L3 钉现状）、maxIterations 截断 | ✓ |
| 未知 loopType execute 直通（D-L1 钉现状）、缺 loopConfig execute 二选一状态、getLoopState 可见性/归一化、clearLoopState 前缀/全清、开始/完成日志 | ✓ |
| 未覆盖：迭代失败分支（executeIteration 恒 SUCCESS 且 catch 仅在 Object.assign 抛错时——context.variables 为普通对象不可达；continueOnError 的"失败继续/中断"两路因此无触发手段）。failedIterations>0 → FAILED 的外层映射亦随之未覆盖。建议：下轮经故障注入（如 variables 用 Proxy 抛错）或给 executeIteration 加可注入钩子再补 | 理由如述 |

## 发现的缺陷

### D-HI2（已修 · 确定性数据丢失，单独 fix commit）
HumanInput execute：`waitForInput` 轮询期 `submitInput` 成功后，旧代码无条件
`generateMockInput` 并 `completedInputs.set` 覆盖，返回 mock 值——外部真实提交被静默丢弃。
本轮 3 个 submit 用例复现（改坏前红、改后绿）。修复：轮询返回后优先取 `completedInputs`
已存真实输入（与轮询退出条件一致），无人提交才生成 mock 并落库；
`human-input-executor.ts` diff 仅此一处（+7/−4）。fix commit 与测试 commit 分离。

### D-HI1（仅登记，未修）
`waitForInput(taskKey, config.timeout || 300)` 把秒级 timeout 当毫秒传：
timeout=1 只轮询 1ms 即判超时，等待时长与 `timeoutAt`（秒级）脱节。
不修原因：涉及 timeout 语义变更（秒→毫秒口径统一）会影响线上等待行为，需连同
前端 timeout 配置口径一起评审；测试已钉住现状（timeout=0.05s → FAILED）。

### D-L1（仅登记）未知 loopType：validate 拒、`execute` 不复检 → switch 无匹配 0 次 SUCCESS 直通，输出 loopType 原样回显。调用方若跳过 validate 会静默空转成功。

### D-L2（仅登记）while 读 `__loop_index__` 作条件时，首轮回写尚未发生 → 未预置初值条件恒假 0 次（doWhile 至少 1 次）。文档/模板若示范该写法会踩坑。

### D-L3（仅登记）foreach 无效数组分支不可达：`getArray` 非数组/抛错归一为 `[]`，
`executeForEachLoop` 的"forEach 数组无效或不是数组" earlyExit 永不触发，静默 0 次 SUCCESS。

另注（非缺陷）：Condition/Wait/HumanInput 的"

## 风格与合规
- 文件名 `*.test.ts` 入 `__tests__/`，符合 vitest.config.mts 的 `src/**/*.test.*` include；未使用 `*.spec.ts`（避开 Playwright 口径）。
- mock 约定：无 vi.mock 全局装；只用 fake timers 与真实公开 API（submitInput/getPendingTask 等），`createExecutionContext` 工厂与既有测试一致。
- 未修改 executors 源码（fix commit 除外）、未碰其他目录测试、未 push。

## 运行结果
```
npx vitest run src/lib/workflow/executors
Test Files  4 passed (4)
     Tests  84 passed (84)
```
