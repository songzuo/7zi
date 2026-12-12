# R197-C 监控模块计时器生命周期泄漏修复报告

> **轮次**：R197-C（代码优化 + 文档）
> **日期**：2026-12-13（Asia/Shanghai）
> **范围**：`src/lib/monitoring/**`
> **代码提交**：`8fc0a3a475` — `fix(monitoring): 修复内存轮询定时器泄漏与 destroy→init 叠加（R197-C）`
> **文档提交**：见本文件所在提交
> **版本口径**：根 `package.json` = **1.14.4**（唯一事实源），本轮**未 bump** 版本号。

---

## 1. 缺陷现象

### 1.1 主缺陷：内存轮询定时器句柄未保存（`destroy()` 清不掉）

`src/lib/monitoring/performance.monitor.ts` 与 `src/lib/monitoring/optimized-performance-monitor.ts`
的 `observeMemory()` 中：

```ts
// 定期检查内存
setInterval(checkMemory, 30000)   // ← 返回值未保存
checkMemory()
```

而 `destroy()` 只清理了批量上报定时器：

```ts
destroy() {
  if (this.batchTimer) {
    clearInterval(this.batchTimer)
  }
  ...
}
```

`setInterval` 返回的句柄没有被任何字段持有 → **`destroy()` 之后内存轮询定时器依然存活**，
每 30 秒继续调用 `recordCustomMetric()` 写入 `category: 'memory'` 的指标。

### 1.2 派生缺陷：destroy→init 序列必然叠加轮询

`init()` 有 `isInitialized` 守卫，但 `destroy()` 结尾把 `isInitialized` 置回 `false`：

```ts
destroy() {
  ...
  this.isInitialized = false
}
```

于是 `destroy()` → `init()` 序列中，`init()` 会重新执行 `observeMemory()`，
**再建立一个 30 秒轮询**。因为旧轮询从未被清除，N 次 destroy→init 之后
页面上会并存 N+1 个内存轮询，同一份堆内存指标被重复采集 N+1 次。

### 1.3 同类缺陷（destroy 后未置 null / 未解绑）

| 文件 | 问题 | 本轮处置 |
|---|---|---|
| `realtime-dashboard.ts` | `destroy()` 里 `clearInterval(this.pushTimer)` 但**未置 null**；`startPushTimer()` 也未先清旧定时器 → destroy→initialize 会叠加推送轮询 | 已修：置 null + 启动前先清旧 |
| `alert-manager-enhanced.ts` | `destroy()` 里 `clearInterval(this.notificationTimer)` 但**未置 null** | 已修：置 null |
| `enhanced-metrics-collector.ts` | `destroy()` 里 `clearInterval(this.aggregationTimer)` 但**未置 null** | 已修：置 null |
| `performance.monitor.ts` / `optimized-performance-monitor.ts` | `initBatchReporting()` 每次都 `window.addEventListener('beforeunload', flush)`，回调引用未保存 → destroy→init **重复注册** beforeunload 监听器 | 已修：保存 `batchFlushHandler` 引用，destroy 时 `removeEventListener` |

---

## 2. 影响面

1. **内存泄漏（长期运行）**：`destroy()` 后仍有一个 30 秒 interval 常驻，
   单页会话越长，累积的 `heapSize` 指标越多（`performance.monitor.ts` 侧上限 100 条后
   `shift()`，但 `optimized-performance-monitor.ts` 侧为环形缓冲 100 条，同样持续占用）。
2. **指标失真**：destroy→init 叠加后，同一时刻的堆内存指标被重复写入，
   基于 `customMetrics` 的统计/告警阈值判定会读到重复样本。
3. **beforeunload 监听器泄漏**：destroy→init 反复执行会重复注册 `beforeunload` 刷新回调，
   页面卸载时 flush 被调用多次（幂等，尚不致错，但属无谓开销与潜在重复上报）。
4. **告警链路**：内存告警阈值（`CUSTOM_METRICS_CONFIG.memory.heapSize.critical = 100MB`）
   由 `checkMemory()` 触发；轮询叠加后告警触发频率成倍放大。

---

## 3. 修法

### 3.1 `performance.monitor.ts` / `optimized-performance-monitor.ts`

新增两个实例字段：

```ts
/** 内存轮询定时器句柄（destroy 必须清理，否则 destroy→init 会叠加） */
private memoryCheckTimer: ReturnType<typeof setInterval> | null = null

/** beforeunload 刷新回调引用（destroy 时解绑） */
private batchFlushHandler: (() => void) | null = null
```

- `observeMemory()`：建立轮询前先 `clearInterval` 旧的，再赋值保存句柄。
- `initBatchReporting()`：建立批量定时器前先清旧的；保存 `flush` 引用并注册监听器。
- `destroy()`：

```ts
destroy() {
  if (this.batchTimer !== null) {
    clearInterval(this.batchTimer)
    this.batchTimer = null
  }
  if (this.memoryCheckTimer !== null) {
    clearInterval(this.memoryCheckTimer)
    this.memoryCheckTimer = null
  }
  if (this.batchFlushHandler) {
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', this.batchFlushHandler)
    }
    this.batchFlushHandler = null
  }
  this.clear()
  this.callbacks = []
  this.alertCallbacks = []
  this.isInitialized = false
}
```

> `typeof window !== 'undefined'` 防御：既有测试 `performance.monitor.test.ts` 存在把
> `global.window` 置为 `undefined` 的用例，destroy 不得因此抛错。

### 3.2 `realtime-dashboard.ts`

- `startPushTimer()` 启动前先清旧定时器（防 destroy→initialize 叠加）。
- `destroy()` 中 `clearInterval` 后置 `this.pushTimer = null`。

### 3.3 `alert-manager-enhanced.ts` / `enhanced-metrics-collector.ts`

- `destroy()` 中 `clearInterval` 后置 `null`（`notificationTimer` / `aggregationTimer`）。

---

## 4. 直测

新增：`src/lib/monitoring/__tests__/R197C-timer-lifecycle.test.ts`（**6 个用例**）。

断言口径（对齐真实实现，非恒真断言）：

- `observeMemory()` 建立 interval 后会**立即同步**调用一次 `checkMemory()`
  → `init()` 之后内存指标数 = **1**；
- 之后每推进 30000ms 假定时器，恰好新增 **1** 条内存指标；
- `destroy()` 会 `clear()` 清空 `customMetrics` → 销毁后内存指标数 = **0**。

| 用例 | 断言 |
|---|---|
| `performance.monitor` init→destroy | `spy(recordCustomMetric)` 调用数停在 1；推进 3 个周期后内存指标仍为 0 |
| `performance.monitor` destroy→init | 推进 1 个周期，内存指标**新增恰好 1** 条，spy 新增调用数 = 1（叠加则应为 2） |
| `performance.monitor` 重复 destroy | 不抛错；`memoryCheckTimer === null`、`batchTimer === null` |
| `optimized-performance-monitor` init→destroy | 同上 |
| `optimized-performance-monitor` destroy→init | 同上 |
| `optimized-performance-monitor` 重复 destroy | 同上 |

### 变异验证（证明断言有效）

把两个 monitor 文件回退到修复前版本后重跑：

```
Test Files  1 failed (1)
     Tests  6 failed (6)
```

即 6 个用例**全部红**；修复后 6 个全绿 —— 断言不是恒真断言。

---

## 5. 验证结果

```
$ npx vitest run src/lib/monitoring/__tests__/R197C-timer-lifecycle.test.ts
 ✓ src/lib/monitoring/__tests__/R197C-timer-lifecycle.test.ts (6 tests) 40ms
 Test Files  1 passed (1)
      Tests  6 passed (6)
```
退出码 **0**。

```
$ npx tsc --noEmit
```
退出码 **0**（0 错误）。

```
$ npx eslint src
```
退出码 **0**（0 error）。

### 相关既有测试回归

```
$ npx vitest run src/lib/monitoring/__tests__/
 Test Files  3 failed | 29 passed (32)
      Tests  3 failed | 1159 passed (1162)
```

3 条失败均为**修复前既有失败**，与本轮改动无关（用 `git stash` 回退本轮改动后复跑验证一致）：

| 失败文件 | 失败用例 | 性质 |
|---|---|---|
| `performance.monitor.test.ts` | 套件级 `SyntaxError: Invalid or unexpected token` | 既有（文件解析失败，非本轮引入） |
| `performance.config.test.ts` | `shouldReport > should handle boundary cases` | 既有（`Math.random` 边界断言与实现不符） |
| `performance.config.test.ts` | `should have valid sample rates` | 既有（`REPORTING_CONFIG.sentry` 字段名与断言不符） |

本轮涉及模块的其余既有用例全绿：
`T818-metrics-collector` 64 例、`T896-alert-manager` 31 例、
`T823-realtime-dashboard` 52 例、`T817-alert-manager` 47 例（合计 **194 例全绿**）。

---

## 6. 未修项与原因

| 项 | 原因 |
|---|---|
| `README.md` 未同步 R197 增量 | 本轮派单明确要求**不改 README**（避免与其它并行任务冲突），留待文档批次统一收口 |
| `performance.monitor.test.ts` 套件级 SyntaxError | **既有问题**，不在 R197-C 派单范围；需单独修复该测试文件自身的语法/编码问题 |
| `performance.config.test.ts` 两条失败 | **既有问题**，属配置断言与实现口径不符，与计时器生命周期无关 |
| `PerformanceObserver` 实例未保存 / 未 `disconnect()` | `observeLongTasks()` / `observeResourceTiming()` / `observeNavigation()` 创建的 observer 未保存句柄，理论上应 `disconnect()`；但这些 observer 随页面生命周期存在、无定时器叠加语义，且改动面涉及 6 个方法，本轮**不做**，留作后续独立批次评估 |
| `alert-manager.ts` 的 `escalationInterval` | **已复核，无此问题**：`destroy()` 已 `clearInterval` 并置 `null`，`startEscalationCheck()` 由构造函数调用且不重复进入 |
| `memory-optimizer.ts` 的 `intervalId` / `cleanupInterval` | **已复核，无此问题**：`stop()` / `stopCleanup()` 均已 `clearInterval` 并置 `null`，且启动前有 `if (this.intervalId) return` 幂等守卫 |
| `enhanced-metrics-collector.ts` 的 `startAggregation()` | **已复核，无叠加问题**：启动前已 `clearInterval` 旧的；本轮仅补 `destroy()` 的置 null |

---

## 7. 提交

| 类型 | Commit | 说明 |
|---|---|---|
| 代码 | `8fc0a3a475` | `fix(monitoring): 修复内存轮询定时器泄漏与 destroy→init 叠加（R197-C）` |

---

## 8. 复现与自检命令

```bash
# 直测
npx vitest run src/lib/monitoring/__tests__/R197C-timer-lifecycle.test.ts

# 门禁
npx tsc --noEmit
npx eslint src

# 文档索引一致性（新增 docs/reports 文件后必跑）
node scripts/gen-docs-index.mjs --write
node scripts/gen-docs-index.mjs --check
```
