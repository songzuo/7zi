# R287-B 报告：中间件「死代码守卫」→「回归守卫」改造

- 任务：R287 任务 B —— 测试编写 / 回归守卫
- 日期：2026-12-18
- 执行者：B 路（测试）
- 状态：✅ 完成（未 commit，补丁见 `/tmp/R287-B.patch`）

---

## 1. 背景与问题定位

R286-A「中间件死代码清理」依据 `docs/reports/2026-12-18-R286-A-codeopt.md` 中的
`dead-code-analysis.json` 删除了若干**仍被消费**的导出。根因：该分析**只扫生产代码**，
**未把 `src/**/__tests__` 下的直接导入算作消费者**。

后果：

| 症状 | 数量 |
|---|---|
| `tsc --noEmit -p tsconfig.json` 错误（两个 barrel TS2459 + timing.ts TS18004） | 5 |
| `npx vitest run src/lib/middleware/` 失败用例 | 52 |

更严重的是：**R286-B 新增的 `T999-dead-code-guard.test.ts` 把这些误删固化成守卫** ——
它对 `ApiPerformanceCollector` 等**仍被既有测试直接 import** 的符号断言「不得导出」。
这使得任何试图恢复导出的修复都会让该守卫变红 —— 守卫本身成了回归的固化器。

---

## 2. 被修正的错误断言

文件：`src/lib/middleware/__tests__/T999-dead-code-guard.test.ts`

### 2.1 顶层 `REMOVED` 映射中的错误条目（9 条）

| # | 文件 | 断言原文 | 修正后 |
|---|---|---|---|
| 1 | api-performance.ts | `'ApiPerformanceCollector',` （列入 REMOVED） | 移入 `MUST_EXPORT`，断言 `must export ApiPerformanceCollector …` |
| 2 | api-performance.ts | `'apiPerformanceCollector',` | 移入 `MUST_EXPORT`，断言 `must export apiPerformanceCollector …` |
| 3 | api-performance.ts | `'getApiMetricsSummary',` | 移入 `MUST_EXPORT`，断言 `must export getApiMetricsSummary …` |
| 4 | api-performance.ts | `'getApiMetrics',` | 移入 `MUST_EXPORT`，断言 `must export getApiMetrics …` |
| 5 | api-performance.ts | `'getRecentMetrics',` | 移入 `MUST_EXPORT`，断言 `must export getRecentMetrics …` |
| 6 | api-performance.ts | `'clearApiMetrics',` | 移入 `MUST_EXPORT`，断言 `must export clearApiMetrics …` |
| 7 | api-performance.ts | `'trackApiCall',` | 移入 `MUST_EXPORT`，断言 `must export trackApiCall …` |

（`getApiMetricsReport` / `getApiMetricsData` 保留在 REMOVED —— 见 §2.3）

### 2.2 「Actual middleware coverage」describe 块内的错误断言（5 条）

| # | 断言原文 | 修正后 |
|---|---|---|
| 8 | `it('does not export ApiPerformanceCollector')` + `expect(c).not.toMatch(/export\s+(?:function\|const\|class\|interface\|type)\s+ApiPerformanceCollector\b/)` | `it('must export ApiPerformanceCollector (R286-A 误删 → R287-A 恢复)')` + `expect(c).toMatch(/export\s+class\s+ApiPerformanceCollector\b/)` |
| 9 | `it('does not export apiPerformanceCollector')` + `not.toMatch(...apiPerformanceCollector\b)` | `it('must export apiPerformanceCollector (R286-A 误删 → R287-A 恢复)')` + `expect(c).toMatch(/export\s+const\s+apiPerformanceCollector\b/)` |
| 10 | `it('does not export getApiMetrics')` + `not.toMatch(...getApiMetrics\b)` | `it('must export getApiMetrics (R286-A 误删 → R287-A 恢复)')` + `expect(c).toMatch(/export\s+function\s+getApiMetrics\b/)` |
| 11 | `it('does not export clearApiMetrics')` + `not.toMatch(...clearApiMetrics\b)` | `it('must export clearApiMetrics (R286-A 误删 → R287-A 恢复)')` + `expect(c).toMatch(/export\s+function\s+clearApiMetrics\b/)` |
| 12 | `it('does not export trackApiCall')` + `not.toMatch(...trackApiCall\b)` | `it('must export trackApiCall (R286-A 误删 → R287-A 恢复)')` + `expect(c).toMatch(/export\s+function\s+trackApiCall\b/)` |

### 2.3 新增（原先缺失）的「必须导出」断言（6 条）

R286-B 的 `REMOVED` 映射**根本没有列出** compression 侧被误删的 6 个符号，
导致它们被删后无任何守卫：

| # | 文件 | 断言 |
|---|---|---|
| 13 | compression.ts | `must export decompressData (R286-A 误删 → R287-A 恢复)` |
| 14 | compression.ts | `must export getCompressionStats (R286-A 误删 → R287-A 恢复)` |
| 15 | compression.ts | `must export getCompressionRatio (R286-A 误删 → R287-A 恢复)` |
| 16 | compression.ts | `must export resetCompressionStats (R286-A 误删 → R287-A 恢复)` |
| 17 | compression.ts | `must export formatCompressionStats (R286-A 误删 → R287-A 恢复)` |
| 18 | api-performance.ts | `must export getRecentMetrics (R286-A 误删 → R287-A 恢复)` |

> 注意：`getCompressionRatio` 在任务书中被列为「既有测试消费的符号」，但原 T999 的
> REMOVED 列表里**没有**它 —— 说明原守卫连清单都不完整。

### 2.4 修正的断言总数

| 类别 | 条数 |
|---|---|
| 断言方向翻转（不得导出 → 必须导出） | **12** |
| 新增「必须导出」断言（原先缺失） | **6** |
| **合计修正/新增断言** | **18** |

### 2.5 保留的真正死代码守卫（逐条核对过消费者）

保留前逐条用 `grep -rn '\b<sym>\b' src/ tests/` 核对：

| 文件 | 符号 | 核对结论 |
|---|---|---|
| api-performance.ts | `getApiMetricsReport` | `src/` 内无任何消费（`src/lib/performance/api-response-tracker.ts` 里的同名函数是**另一个模块的独立定义**，非本文件导出）→ 保留「不得导出」 |
| api-performance.ts | `getApiMetricsData` | 从未存在 → 保留 |
| compression.ts | `CompressionConfigSchema` | 仅本文件内部使用，无外部消费者 → 保留 |
| compression.ts | `CompressionStatsCollector` | 仅本文件内部使用 → 保留 |
| compression.ts | `CompressionStats` | 仅本文件内部使用（类型）→ 保留 |
| security.ts | `withSecurityHeaders` | 同名符号在 `security-headers.ts` 导出，但**security.ts 自身**不导出 → 保留（文件级断言） |
| security.ts | `applySecurityHeaders` | 同上 → 保留 |
| security.ts | `withBruteForceProtection` | 同名符号在 `brute-force-protection.ts` 导出，security.ts 自身不导出 → 保留 |
| security.ts | `withRateLimit` | 同名符号在 `rate-limit.ts` 导出，security.ts 自身不导出 → 保留 |
| security.ts | `withCORS` | 同名符号在 `cors.ts` 导出，security.ts 自身不导出 → 保留 |
| security.ts | `DEFAULT_CONFIG` | 仅本文件内部使用 → 保留 |

**核对结论：保留的 11 条均无 `src/`（含 `__tests__`）消费者**，符合「有消费者就不得断言不可导出」原则。

---

## 3. 新增文件：`src/lib/middleware/__tests__/T1000-middleware-public-api-guard.test.ts`

**新增用例数：167 条**（要求 ≥30）。

### 3.1 barrel 具名导出完整性守卫（静态解析，两个 barrel）

- 静态解析 `src/lib/middleware/index.ts` 与 `src/middleware/index.ts` 的
  `export { ... } from '...'` 块，取出每个具名导出及其**来源模块**。
- 递归解析来源模块的「导出面」（含多级再导出），逐一断言
  **来源模块确实 export 该符号** —— 这正是 TS2459 的静态等价物。
- 逐符号生成独立 `it()`，两个 barrel 合计 **90 条**。
- 之所以用**静态解析**而非运行时枚举：`tests/setup` → `src/test/vi-mocks.ts` 全局
  `vi.mock('@/lib/auth/middleware-rbac')` 会把 `withAnyPermission` 等 9 个 RBAC 符号
  从模块表面抹掉，运行时枚举会误报。静态解析不受 mock 影响。

### 3.2 运行时 barrel 关键导出存在性（12 条）

`ApiPerformanceCollector` / `apiPerformanceCollector` / `withCors` / `withRateLimit` /
`withCsrfProtection` / `getApiPerformanceReport` / `withApiPerformanceTracking`
在两个 barrel 上都存在，且**指向同一实现**（`toBe` 同一性断言）。

### 3.3 参数化「既有测试消费的符号不得消失」（21 条）

- api-performance：`getApiMetricsSummary` / `getApiMetrics` / `getRecentMetrics` /
  `clearApiMetrics` / `trackApiCall` → `typeof mod[sym] === 'function'`（5 条）
- compression：`decompressData` / `getCompressionStats` / `getCompressionRatio` /
  `resetCompressionStats` / `formatCompressionStats` → `typeof mod[sym] === 'function'`（5 条）
- 另有 `ApiPerformanceCollector`(class) / `apiPerformanceCollector`(instance) /
  `withApiPerformanceTracking` / `getApiPerformanceReport` / `clearApiPerformanceData` /
  `detectEncoding` / `withCompression` / `DEFAULT_COMPRESSION_CONFIG`（11 条）

### 3.4 类型符号存在性（9 条）

`ApiPerformanceData` / `ApiPerformanceMetrics` / `RoutePerformanceStats` /
`ApiMetricsSummary` / `CompressionConfig` 通过 `import(...)` 类型注解验证（编译期）+
3 个运行时返回值形状断言。

### 3.5 反例守卫（10 条）—— 防止守卫退化成「什么都断言存在」

| 断言 | 目的 |
|---|---|
| `compression` 不导出 `CompressionConfigSchema` | 内部 zod schema 不外泄 |
| `compression` 不导出 `CompressionStatsCollector` | 内部类不外泄 |
| `compression` 不导出 `statsCollector` | 内部单例不外泄 |
| `@/lib/middleware` 不导出 `CompressionConfigSchema` | barrel 覆盖面锁定 |
| `@/middleware` 不导出 `CompressionConfigSchema` | barrel 覆盖面锁定 |
| `@/lib/middleware` 不导出 `getApiMetricsSummary` | 该符号属模块级 API 但**未**接入 barrel；锁定 barrel 覆盖面不被悄悄改动 |
| `@/middleware` 不导出 `getApiMetricsSummary` | 同上 |
| `api-performance` 不导出 `getApiMetricsData` | 历史死符号 |
| `@/lib/middleware` 不导出 `getApiMetricsData` | 历史死符号 |
| `@/middleware` 不导出 `getApiMetricsData` | 历史死符号 |

### 3.6 守卫机制自检（负例 fixture，4 条）

在 `os.tmpdir()` 下造 fixture（**不污染仓库 `tmp/` 他人在制品区**）：
证明静态守卫在「源模块不再 export 某符号」时**确实会丢失该符号**，
即守卫不是恒真的空壳。

### 3.7 行为冒烟：`detectEncoding`（11 条）

- `null` / `''` / `undefined` → `null`
- **br 优先于 gzip**：`'gzip, br'` → `'br'`、`'br, gzip'` → `'br'`
- `'br'` → `'br'`、`'gzip'` → `'gzip'`
- `'deflate, zstd'` → `null`
- 大小写不敏感：`'BR'` → `'br'`
- q 参数：`'br;q=1'` → `'br'`、`'gzip;q=1'` → `'gzip'`

> 该组用例锁定 R287-A 恢复的 br 分支 —— R286-A 之前 `detectEncoding` 的返回类型是
> `'br' | 'gzip' | null`，被误改成 `'gzip' | null` 并删掉了 br 判断。

---

## 4. 覆盖符号清单

### 4.1 「必须导出」（18 个符号）

| 模块 | 符号 |
|---|---|
| `src/lib/middleware/api-performance.ts` | `ApiPerformanceCollector`、`apiPerformanceCollector`、`getApiMetricsSummary`、`getApiMetrics`、`getRecentMetrics`、`clearApiMetrics`、`trackApiCall` |
| `src/lib/middleware/compression.ts` | `decompressData`、`getCompressionStats`、`getCompressionRatio`、`resetCompressionStats`、`formatCompressionStats` |

### 4.2 「不得导出」（11 个符号，保留）

`getApiMetricsReport`、`getApiMetricsData`（api-performance.ts）；
`CompressionConfigSchema`、`CompressionStatsCollector`、`CompressionStats`（compression.ts）；
`withSecurityHeaders`、`applySecurityHeaders`、`withBruteForceProtection`、
`withRateLimit`、`withCORS`、`DEFAULT_CONFIG`（security.ts）

### 4.3 barrel 覆盖

`@/lib/middleware` 与 `@/middleware` 两个 barrel 的**全部**具名导出逐条守卫，
外加运行时同一性断言（两个 barrel 必须指向同一实现）。

---

## 5. 覆盖率前后对比

| 指标 | R287 前（R286-B 状态） | R287 后 | 变化 |
|---|---|---|---|
| T999 用例数 | 41 | **62** | +21 |
| T1000 用例数 | —（不存在） | **167** | +167 |
| B 路合计用例数 | 41 | **229** | **+188** |
| 「必须导出」守卫覆盖的公开 API 符号 | **0** | **18** | +18 |
| 被误固化的错误断言 | **12** | **0** | −12 |
| barrel 完整性守卫（逐符号） | 0 | **90** | +90 |
| 反例守卫（防止守卫退化） | 0 | **10** | +10 |
| 负例自检（守卫非空壳） | 0 | **4** | +4 |
| 行为冒烟（detectEncoding br 优先） | 0 | **11** | +11 |
| 类型符号存在性守卫 | 0 | **9** | +9 |
| `src/lib/middleware/` 整体用例数 | 733 | **901** | +168 |

### 5.1 测试结果

```
npx vitest run src/lib/middleware/
  Test Files  23 passed (23)
       Tests  901 passed (901)
```

```
npx vitest run src/lib/middleware/__tests__/T999-dead-code-guard.test.ts
       Tests  62 passed (62)

npx vitest run src/lib/middleware/__tests__/T1000-middleware-public-api-guard.test.ts
       Tests  167 passed (167)
```

### 5.2 类型检查

```
node scripts/type-check-tests.mjs --only src/lib/middleware/__tests__
  结果: fail (20 错误) · 13.8s
```

20 个错误**全部为存量**，分布在 `T833-monitoring-wrapper.test.ts`（14）与
`user-rate-limit.test.ts`（6），**与 B 路改动的两个文件无关**（B 路两个文件零类型错误）。
未运行全量 `tsc -p tsconfig.test.json`（避免 OOM）。

---

## 6. 约束遵守情况

| 约束 | 状态 |
|---|---|
| 不修改任何源码（`src/lib/middleware/*.ts`、`src/lib/timing.ts`） | ✅ 未改（A 路在制品区保持原样） |
| 不修改 4 个既有测试（api-performance / performance / compression / t553-cors-headers-compat） | ✅ 未改 |
| 不碰 `src/lib/hooks/**`、R286 报告、`tmp`、`src/lib/security/**`、`src/lib/tenant/**`、`docs/INDEX.md`、`README.md`、`HEARTBEAT.md` | ✅ 未碰（fixture 写在 `os.tmpdir()`） |
| 不 commit | ✅ 未 commit，主管统一提交 |
| 备份 | ✅ `/tmp/R287-B-backup/`（T999 原件 + T1000 新件） |
| 导出 patch | ✅ `/tmp/R287-B.patch`（808 行） |
| 禁 force push / reset --hard / clean -fd | ✅ 未执行 |
| 禁全量 `tsc -p tsconfig.test.json` | ✅ 用分片脚本 |

### 6.1 B 路改动文件清单

```
M src/lib/middleware/__tests__/T999-dead-code-guard.test.ts
?? src/lib/middleware/__tests__/T1000-middleware-public-api-guard.test.ts
```

---

## 7. 后续建议

1. **根因修复建议（供 A 路 / 主管参考，B 路未越界修改）**：死代码分析工具应把
   `src/**/__tests__/**` 下的 import 计入消费者图谱；否则任何「清理死代码」任务
   都会重演 R286-A 的误删。
2. 建议把 `T1000` 纳入 CI 必跑分片（`src/lib/middleware/__tests__` 已在
   `scripts/type-check-tests.mjs` 分片内）。
3. 若未来 barrel 覆盖面变化（例如把 `getApiMetricsSummary` 接入 barrel），
   需**同步**更新 T1000 的反例守卫（§3.5）—— 这是刻意设计：反例守卫会主动
   把这类变化变成一次显式的、可审查的改动，而不是静默漂移。
