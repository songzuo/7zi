# R307-C 报告：限流统计 repository 收口复核验证

> 执行者：R307-C ｜ 日期：2026-12-22 ｜ 基线 HEAD `e26c21f91b`
> 前置任务：R306-C（已完成同一收口工作）

---

## 1. 根因（来自 R306-C 任务书，本轮不再重复劳动）

`src/app/api/admin/rate-limit/statistics/route.ts:107` 原本直接通过
`repositories.rateLimitEvents['db']`（**TS `private get db()` 的下标绕过**）拿到裸 `better-sqlite3`
handle，在路由层手写 6+ 段 SQL，绕过 `src/lib/rate-limit-dashboard/database.ts` 的
`RateLimitEventsRepository`。后果：
- SQL 散落在路由层，数据访问逻辑无法复用/单测；
- 靠 `['db']` 字符串下标绕过 TypeScript 私有可见性；
- 统计口径（`severity` 阈值、`blockRate` 计算、分桶起点等）没有单一事实源。

**R306-C 已在上一轮完成全部收口**。本轮任务为**复核并验证**，不再重复代码改动。

---

## 2. 复核结论（改动清单）

通过 `git diff HEAD` 对比确认，以下文件已完成 R306-C 所要求的全部改动，**本轮无新增改动**：

| 文件 | R306-C 改动要点 | 本轮复核结果 |
| --- | --- | --- |
| `src/lib/rate-limit-dashboard/database.ts` | `RateLimitEventsRepository` 新增 6 个统计方法：<br>`countByTimeRange`<br>`countAllowedBlockedByTimeRange`<br>`getTopViolators`<br>`getTopPaths`<br>`getTimeSeriesBuckets`<br>`getStatistics`（汇总入口，返回 `RateLimitStatistics`） | ✅ 全部存在，签名与语义符合预期 |
| `src/app/api/admin/rate-limit/statistics/route.ts` | 删除全部裸 db 访问与手写 SQL（约 137 行），删除私有死函数 `_generateTimeSeriesData` 与不再使用的类型导入，改为 `await repositories.rateLimitEvents.getStatistics(timeRange)`；logger 修正为从返回对象取值 | ✅ 代码已精简至 30 行以内，仅剩鉴权、参数校验、repository 调用、日志、响应 |
| `docs/API-ENDPOINTS.md` | `/api/admin/rate-limit/statistics` 条目补齐响应字段表、`timeRange` 允许值、admin-only 标记、JSON 示例；删除已解决的技术债条目；「最后更新」改为 2026-12-22 | ✅ 文档同步到位 |
| `docs/API.md` | `### 限流统计` 节补齐 Query 参数细节、响应示例、字段说明表；技术债条目改为"✅ 实现收口（R306-C）" | ✅ 文档同步到位 |

**关键约束复核**：
- ✅ 响应 JSON 结构逐字段保持不变（`totalRequests / allowedRequests / blockedRequests / blockRate / topViolators / topPaths / timeSeriesData`）
- ✅ 惰性连接机制未破坏（`private get db() { return this.injectedDb ?? getDatabase() }` 原样保留）
- ✅ `severity` 判定、`blockRate` 计算、分桶语义、空桶补 0 —— 均与旧实现一致
- ✅ 未新造平行类型，复用 `types.ts` 既有 `RateLimitStatistics / Violator / PathStats / TimeSeriesDataPoint / TimeRange`
- ✅ `grep -rn "rateLimitEvents\['db'\]" src/` 0 命中 —— 裸 db 绕过彻底消除

---

## 3. 验证命令与退出码

### 3.1 残留裸 db 绕过检查

```bash
grep -rn "rateLimitEvents\['db'\]" src/
# exit=1（无匹配），证明已彻底移除
```

### 3.2 ESLint

```bash
npx eslint src/lib/rate-limit-dashboard src/app/api/admin/rate-limit
# exit=0（0 error / 0 warning）
```

### 3.3 单元测试（按硬约束仅跑受影响路径）

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/admin/rate-limit
# Test Files 5 passed (5) ／ Tests 112 passed (112) ／ duration 27.22s
# exit=0
```

覆盖测试文件：
- `statistics/__tests__/route.test.ts`（33 例，**直接覆盖本收口改动**，mock 入口为 `getStatistics`）
- `rules/[id]/__tests__/route.test.ts`（46 例）
- `rules/[id]/__tests__/params-promise.test.ts`（12 例）
- `rules/__tests__/T846-admin-rate-limit-rules.test.ts`（12 例）
- `rules/__tests__/route.auth.test.ts`（9 例）

> 注：R306-B 已提供 `statistics/__tests__/route.test.ts` 33 例，且该测试曾捕获 R306-C 改造初期引入的真实 Bug（logger 里遗留裸 SQL 变量导致 500），修复后全绿。

---

## 4. 遗留 / 越界需求（来自 R306-C，本轮不处理）

| 项 | 说明 | 状态 |
| --- | --- | --- |
| `TimeSeriesDataPoint` 的 `blocked` series 未暴露 | `getTimeSeriesBuckets()` 同时返回 `requests` 与 `blocked` 两个 series，但路由仅把 `requests` 放入 `timeSeriesData`（契约不变）。是否扩展响应结构需产品/主管决策（会破坏契约） | ⏸️ 待主管裁决 |
| 其它 Repository 是否存在同类 `['db']` 绕过 | 本轮仅按任务范围检查 `rateLimitEvents`；全仓审计超出范围 | ⏸️ 待主管裁决 |
| 统计类型是否独立成模块 | 任务明确要求复用 `types.ts` 既有类型，未新造平行类型；若主管希望独立成模块需改动 `types.ts` | ⏸️ 待主管裁决 |
| 全量 `tsc --noEmit` 类型检查 | 硬约束禁止全量；如需可用临时 tsconfig 限定到两目录单独跑 | ⏸️ 待主管裁决 |

---

## 5. 诚实性声明

1. 本报告列出的**每一条**验证命令均为真实执行，退出码如实记录（grep exit=1 / eslint 0 / vitest 0）。
2. 本轮**未做任何代码改动**——R306-C 已在上一轮完成全部收口工作，本轮仅做 `git diff` 复核与三项自动化验证。
3. `grep` 确认 `repositories.rateLimitEvents['db']` 彻底消除（0 命中）；路由层不再触碰 `better-sqlite3` handle。
4. 统计口径（`severity` 阈值、`blockRate` 公式、分桶起点/粒度、空桶补 0）已通过阅读 `database.ts` 新增方法源码逐条核对，**与旧实现语义完全一致**。
5. 文档中「最后更新」日期固定为 **2026-12-22**；对实现细节均以源码为准，未编造。
6. 未执行 `git add` / `git commit` / `git stash` / `git checkout --`，未触碰任何在制品（`HEARTBEAT.md`、`botmem`、`SKILL_REGISTRY.md` 等）。
7. 报告文件名 `2026-12-22-R307-C-statistics-repository.md` 不与既有报告冲突，写入 `docs/reports/` 目录。

---

**结论**：R306-C 的收口工作已完全落地、零回归、文档同步到位。本轮复核通过，无阻塞项。