# R172 测试与依赖健康巡检复核报告（2026-12-12）

> 依据：`dev-test-deps-health-r4` 巡检结论（只读）逐项复核。
> 本报告区分三类：**已修复**、**已复核属既有/环境问题**、**待主人裁决的契约冲突**。
> 复核方法：全部结论经主管本地实跑复现，未采信报告的推测。

---

## 一、已修复（本轮提交 `deb9a693ac`）

### 1.1 `formatters` 千分位格式化返回 NaN ✅ 真实缺陷，已修

**复核**：实跑 `src/lib/export/utils/__tests__/formatters.test.ts`，确认 2 例失败、`expected NaN to be '1,234,567'`。

**根因**（`src/lib/export/utils/formatters.ts:172,176`）：

```ts
return thousands ? Number(num.toLocaleString('en-US')) : num
```

`toLocaleString('en-US')` 返回的是**带千分位逗号的字符串** `'1,234,567'`，而 `Number('1,234,567')` === `NaN`——数字被整个变成 NaN。

**修法**：改用 `Intl.NumberFormat` 直接产出格式化文本，不再经过 `Number()` 二次解析。契约保持不变：`thousands: true` 时返回**带分隔符的字符串**，不带 `thousands` 时仍返回 `number`。

**验证**：`formatters.test.ts` → **70/70 通过**。

### 1.2 `filter-parser` 的 OR 组合求值错误 ✅ 真实缺陷，已修

**复核**：实跑 `src/lib/export/utils/__tests__/filter-parser.test.ts`，确认 4 例失败。

**根因**（`src/lib/export/utils/filter-parser.ts` `applyFilters`）：旧实现先拆成「AND 组 / OR 组」两类，再分别作用于全量数据：

1. 未标记 `logic` 的条件被聚成一个**全局 AND 组**，先作用于全量。于是「`[{Alice, or}, {bob, or}]`」这种全 OR 组合里 `andFilters` 为空，`result` 仍是全量，OR 结果再与全量取并集 → 返回全量 `[1,2,3]` 而非并集 `[1,2]`。
2. OR 分支是在 AND 过滤**之后**的 `result` 上求的，再与 `result` 取并集，等价于「OR 只对 AND 之后的子集求并集」。

**修法**：改为**按条件出现顺序逐条求值**，首个条件为锚点；此后逐条：

- `logic === 'or'` → 该条件的命中集在**全量 `data`** 上计算（不在当前 `result` 上，否则 OR 会被前面的 AND 收窄吃掉），并入当前结果（并集）
- 未标记 → 与当前结果取交集（收窄）

**验证**：`filter-parser.test.ts` → **49/49 通过**。

### 1.3 回归验证

| 范围 | 结果 |
| ---- | ---- |
| `src/lib/export/utils/__tests__/formatters.test.ts` | 70/70 ✅ |
| `src/lib/export/utils/__tests__/filter-parser.test.ts` | 49/49 ✅ |
| `src/lib/export`（16 文件全量） | **518/519**，唯一失败与本轮改动无关（见 2.1） |
| `npx eslint`（两改动文件） | 0 error ✅ |

---

## 二、已复核：属既有问题或环境问题，本轮不处理

### 2.1 `batch-exporter` 进度回调顺序失败 —— 既有问题

`src/lib/export/batch/__tests__/batch-exporter.test.ts`「进度回调应被多次触发且最终为 completed」失败（`expected [...] to include 'preparing'`）。

**基线对拍**：用 `git stash` 暂存本轮两处改动后复跑同一文件 → **同样 1 failed / 36 passed**，与本轮改动无关，是既有失败。

### 2.2 `7zi-backend` workflow 18 例失败 —— 环境/测试隔离问题

根因单一：同一 `beforeAll` 钩子 `listen EADDRINUSE :::3002`（`test/websocket.test.js:75` 硬编码端口 3002），钩子超时后 worker 被强杀，连带 18 例失败。**不是业务断言失败**。

建议（未执行）：改用 `listen(0)` 随机端口 + 确保 `afterAll` 关闭 server。

### 2.3 两例 flaky —— 非确定性缺陷

| 用例 | 现象 |
| ---- | ---- |
| `bug-detector.edge-cases` › `should handle extremely long single line` | 全量并行 36s 失败，隔离 29.17s 通过 → 性能临界 |
| collab 域 › `应该正确应用offset和limit` | 全量出现，隔离复跑 `src/lib/collab/__tests__` **79/79 通过** → 并行污染/时序 |

### 2.4 `7zi-frontend` 的 645 个 typecheck 错误 —— 配置缺陷为主

- **约 628 例**为测试文件 jest-dom 匹配器类型缺失：`src/test/setup.ts` 只 `import '@testing-library/jest-dom'`，未用 `/vitest` 子路径，与 vitest5 + jest-dom6 的类型不匹配 → **配置缺陷**，非业务代码问题。
- **17 例**在非测试源码 `src/lib/validation/zod-adapter.ts`：`ZodEffects` / `$ZodTypeDef.schema` / `$ZodCheck.kind|value|regex` 在 zod v4.6.7 已不存在 → zod 大版本升级未完成适配，属**真实类型缺陷**，需专项处理。
- 另有 `validation-schemas-security.test.ts` 仍用 zod v3 的 `invalid_string`（v4 已改名 `invalid_format`）。
- `tests/api-integration/collab.test.ts` 引用不存在的 `./helpers` → 全量 vitest 收集被阻断。

---

## 三、待主人裁决：两个模块的**契约冲突**（非单纯实现 bug）

巡检把 `middleware-boundary` 的失败列为「P1 真实缺陷：空权限要求被拒（鉴权逻辑）」。**经复核，这实际是两个模块对同一语义给出相反断言**，改任一方都是在改契约，不应由执行层擅自裁决。

| 模块 | 实现 | 空参行为 | 锁定它的测试 |
| ---- | ---- | -------- | ------------ |
| `src/lib/permissions/middleware.ts` | `hasAnyPermission(ctx, [])` = `[].some()` = false → **403** | 拒绝 | `src/lib/permissions/__tests__/t680-permissions-coverage.test.ts:88`「`withAnyPermission()` 空参恒 403 且 message 列出要求」——**同时断言了错误文案** |
| `src/lib/agents/core/middleware.ts` | 同为 `[].some()` = false → **403** | 拒绝 | `src/lib/agents/core/__tests__/middleware-boundary.test.ts:219`「无任何权限要求时放行」→ 期望 **200** |

补充事实：

- 底层纯函数 `hasAnyPermission(ctx, [])` 在 `src/lib/permissions/__tests__/t660-permissions-coverage.test.ts:103` 被明文断言为 **false**——即「空权限列表 = 不满足任何权限」是既定契约。
- **生产代码中没有任何 `withAnyPermission()` 无参调用**（已全仓检索确认），该分歧目前不影响线上行为，只影响两个测试能否同时为绿。

**两种可选契约，请主人择一**：

| 方案 | 含义 | 影响面 |
| ---- | ---- | -------- |
| **A. 统一为「空要求 = 放行」** | 语义直觉更强：未声明任何权限要求不应导致 403 | 需改 `src/lib/permissions/middleware.ts` 的 `withAnyPermission` 空参分支 + `t680` 的 403 断言；底层 `hasAnyPermission` 纯函数语义可保留不变（只在中间件层短路） |
| **B. 统一为「空要求 = 拒绝」** | 与底层 `hasAnyPermission([]) === false` 及 `t680` 一致，语义更保守 | 需改 `src/lib/agents/core/middleware.ts` + `middleware-boundary` 的 200 断言 |

主管倾向 **A**（中间件层短路，不动底层纯函数；理由：调用方漏传参数时 403 会掩盖真正的调用错误），但这属于**对外契约变更**，故不擅自实施，等主人拍板。

---

## 四、本轮明确未做

- 未修改 `withAnyPermission` 的任何契约（第三节待裁决）
- 未处理 `7zi-frontend` 的 zod v4 适配与 jest-dom 类型挂载（需专项改造，超出本轮范围）
- 未处理 `7zi-backend` 的端口 3002 硬编码（涉及 `7zi-backend/` 子项目测试基建）
- 未升级任何依赖（`npm audit fix`、大版本升级均未执行）
- 未触碰 `.env*`、未做 force push / `reset --hard` / `clean -fd`
