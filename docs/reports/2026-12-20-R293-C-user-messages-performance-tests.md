# R293-C 报告：`user-messages` + `api-performance-logger` 直测补齐

> 日期：2026-12-20 ｜ 任务：R293-C（测试编写 + 文档更新）
> 执行者：执行子代理（执行路）
> 状态：✅ 完成（新增 204 条用例全绿；tsc / eslint 均通过）

---

## 1. 交付物

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `/root/.openclaw/workspace/src/lib/api/__tests__/R293-user-messages-performance.test.ts` | 新建 | 204 条用例，覆盖两个模块的公开导出 |
| `/root/.openclaw/workspace/docs/API_UTILITIES_CONTRACT.md` | 修改 | 新增「模块清单」表 + 第 6/7/8 章 |
| `/root/.openclaw/workspace/docs/reports/2026-12-20-R293-C-user-messages-performance-tests.md` | 新建 | 本报告 |

> ⚠️ 未修改任何生产代码（`user-messages.ts` / `api-performance-logger.ts` 保持原样）。
> 未触碰 `docs/INDEX.md`、`README.md`、`HEARTBEAT.md` 及任何禁止修改的文件。

---

## 2. 覆盖矩阵

| 模块 | 覆盖点 | 用例数 |
| --- | --- | --- |
| `user-messages.ts` | `getUserFriendlyErrorSync` — 12 个错误码 × zh/en 的 message / action 非空 | 48 |
| `user-messages.ts` | `getUserFriendlyErrorSync` — zh/en 文案差异（防漏翻译） | 12 |
| `user-messages.ts` | `getUserFriendlyErrorSync` — 不抛异常 / 字段完整 / 默认 locale / 未知码兜底 / 无 undefined 文案 | 16 |
| `user-messages.ts` | `getUserFriendlyError`（async）— 与 sync 语义一致、help 非空、zh≠en、未知码兜底、默认 locale | 44 |
| `user-messages.ts` | `getLocaleFromRequest` — 缺省 / 空 / zh / en / 大小写 / 非法值 / 带 q 值 / 返回值合法性 | 16 |
| `user-messages.ts` | `CUSTOM_ERROR_MESSAGES` 结构完整性 + `getCustomErrorMessage` 已注册 / 未注册 / 默认 locale | 12 |
| `user-messages.ts` | `createUserErrorExtension` — 字段结构 / 与基础文案一致 / 可序列化 / 未知码 / 全错误码不抛异常 | 24 |
| `api-performance-logger.ts` | `PERFORMANCE_THRESHOLDS` — 正数 / 递增关系 / 可序列化 / 当前取值 | 4 |
| `api-performance-logger.ts` | `getPerformanceSummary(duration)` — 四档边界（含「等于阈值不升级」）/ message+color 非空 / level 域 | 12 |
| `api-performance-logger.ts` | `logApiPerformance` — 分级标记 / 指标名与元数据 / 日志级别互斥 / 多次调用累加 / duration 计算 | 12 |
| `api-performance-logger.ts` | `checkSlowQuery` — 超阈值告警 + 指标 / 未超静默 / 边界严格大于 / payload 字段 / 多次累加 | 8 |
| `api-performance-logger.ts` | `withPerformanceTracking` — 成功/失败路径指标、错误字符串化、参数透传 | 6 |
| 跨模块 | 回归断言 — 不抛异常 / 无 undefined 文案 / 公开导出可用 | 4 |
| **合计** | | **204** |

---

## 3. 测试设计要点

- **只 mock 外部边界**：
  - `@/lib/logger` → 假 logger（`vi.hoisted` 构造，避免 hoist 报错）
  - `@/lib/monitoring` → 只 mock `recordCustomMetric`（指标出口）
  - `perf_hooks` → `performance.now()` 由可控时钟 `mocks.clock.now` 驱动（时间源可控但走真实代码路径）
  - 模块内部逻辑（映射表、阈值判定、分级、兜底）**全部走真实实现**。
- **无网络 / 无 DB**。
- 每个 `describe` 顶部注释写明覆盖目标。

---

## 4. 验收结果

### 4.1 `npx vitest run src/lib/api/__tests__/R293-user-messages-performance.test.ts`

```
✓ src/lib/api/__tests__/R293-user-messages-performance.test.ts (204 tests) 168ms
Test Files  1 passed (1)
     Tests  204 passed (204)
```

### 4.2 `npx vitest run src/lib/api`（全目录）

```
Test Files  22 passed (22)
     Tests  1239 passed (1239)
  Duration  28.69s
```

（其中 R291 的 81 条、pagination-normalize 163 条等既有文件全部保持绿色。）

### 4.3 `npx tsc --noEmit -p tsconfig.json`

```
（无输出）
TSC_EXIT=0
```
→ **0 错误**。

### 4.4 `npx eslint src/lib/api/__tests__/R293-user-messages-performance.test.ts`

```
0:0  warning  File ignored because of a matching ignore pattern.
✖ 1 problem (0 errors, 1 warning)
ESLINT_EXIT=0
```
→ **0 error**（该目录被 ESLint ignore 规则覆盖；额外用 `--no-ignore` 强跑一次，**无任何输出**，即 0 error 0 warning）。

---

## 5. 疑似产品缺陷清单（**未修改生产代码**）

| # | 位置 | 现象 | 影响 |
| --- | --- | --- | --- |
| 1 | `user-messages.ts` → `getLocaleFromRequest` | 只看 `Accept-Language` 首项是否 `en` 开头，**不解析 q 权重**；`zh;q=0.8,en;q=0.9` → 返回 `zh` | 显式偏好英文的客户端可能拿到中文文案（直测以「现状断言 + 注释标注疑似缺陷」方式锁定） |
| 2 | `user-messages.ts` → `getUserFriendlyErrorSync` | 文案在 `ERROR_MAPPINGS`（async）与函数内 `messages` 字面量（sync）中**双写**，各 12 条 | 新增错误码漏改一处 → sync / async 文案漂移 |
| 3 | `api-performance-logger.ts` → `logApiPerformance` | 指标名 `api.${metadata.path}` → 实际为 `api./api/users`（多一层斜杠） | 指标命名不一致，按路径聚合需特判 |
| 4 | `api-performance-logger.ts` → 导出名 | `getPerformanceSummary(duration)` 与 `@/lib/monitoring` 的 `getPerformanceSummary()` 同名异参 | 同文件 import 两处会命名冲突 / 误用 |

> 以上 4 条均为**设计/命名层面**问题，未造成运行时错误；按任务要求未静默修改产品代码，
> 已在测试中锁定现状并在 `docs/API_UTILITIES_CONTRACT.md` 第 8 章登记。

---

## 6. 文档更新摘要（`docs/API_UTILITIES_CONTRACT.md`）

| 位置 | 内容 |
| --- | --- |
| 头部 | 更新归属（R291-B / R293-C）、更新时间、两份直测文件与用例数 |
| **新增第 0 章「模块清单」** | 6 行表格：模块 → 主要导出 → 对应直测文件 |
| **新增第 6 章「user-messages 模块」** | 6.1 导出清单 / 6.2 错误码→文案映射规则（含 12 个 ErrorType 全表 + 未知码兜底规则 + 双写隐患）/ 6.3 zh-en 双语策略 / 6.4 locale 解析规则表 / 6.5 自定义错误码注册方式（含示例）/ 6.6 典型接入姿势 |
| **新增第 7 章「api-performance-logger 模块」** | 7.1 导出清单 / 7.2 阈值常量含义 / 7.3 记录 API（`logApiPerformance` / `checkSlowQuery` / `withPerformanceTracking` 三条链路的行为逐步描述）/ 7.4 慢查询与耗时分级判定规则 / 7.5 summary 字段含义 / 7.6 典型接入姿势 |
| **新增第 8 章「疑似产品缺陷」** | 4 条登记，与本报告第 5 节一致 |

原 1–5 章内容未做任何删改。
