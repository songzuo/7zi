# R312-A — `src/app/api` 鉴权类假红灯清零报告

- 日期：2026-12-23
- 执行者：R312-A 子代理
- 基线：HEAD = `ebe6fc5841`
- 范围（独占）：7 个测试文件，**仅测试文件**，未改任何实现文件

---

## 1. 前后用例数对比

| # | 文件 | 前 failed | 前 passed | 后 failed | 后 passed | 净增用例 |
|---|------|-----------|-----------|-----------|-----------|----------|
| 1 | `src/app/api/__tests__/t739-misc-api.test.ts` | 28 | 7 | **0** | **43** | +8 |
| 2 | `src/app/api/analytics/__tests__/api.test.ts` | 13 | 22 | **0** | **37** | +2 |
| 3 | `src/app/api/analytics/export/route.t746-coverage.test.ts` | 11 | 0 | **0** | **13** | +2 |
| 4 | `src/app/api/performance/alerts/route.t746-coverage.test.ts` | 19 | 0 | **0** | **23** | +4 |
| 5 | `src/app/api/admin/__tests__/t742-admin-rca-coverage.test.ts` | 29 | 36 | **0** | **74** | +8 |
| 6 | `src/app/api/admin/__tests__/admin-auth.test.ts` | 1 | 14 | **0** | **15** | +0（断言加强） |
| 7 | `src/app/api/auth/permissions/__tests__/T846-auth-permissions.test.ts` | 2 | 5 | **0** | **11** | +4 |
| | **合计** | **103** | **84** | **0** | **216** | **+28** |

任务书给出的「约 103 例」与实测 failed 数（103）完全吻合，全部清零。

### 验证命令与结果

```bash
# 任务书指定范围
npx vitest run src/app/api/__tests__/t739-misc-api.test.ts src/app/api/analytics \
  src/app/api/performance/alerts src/app/api/admin/__tests__ src/app/api/auth/permissions
# → Test Files 14 passed | Tests 333 passed

# 回归检查范围（data / export / ratings / workflow / import / reports / search）
npx vitest run src/app/api/data src/app/api/export src/app/api/ratings src/app/api/workflow \
  src/app/api/import src/app/api/reports src/app/api/search
# → Test Files 64 passed | Tests 1076 passed（无回归）
```

---

## 2. 逐文件根因（具体到行）

### 文件 1 — `src/app/api/__tests__/t739-misc-api.test.ts`（28 failed → 0）

| 根因 | 位置 | 处理 |
|------|------|------|
| 未 mock `@/lib/auth/require-bearer`，`/api/import/**`、`/api/reports/**`、`/api/search/**` 已接入 `requireBearerAuth()`，请求在鉴权层被 401 拦掉 | 路由侧：`src/app/api/import/route.ts:105`（GET）/`:206`（POST）、`src/app/api/import/[taskId]/route.ts:24`、`src/app/api/reports/generate/route.ts:74`、`src/app/api/reports/custom/route.ts:44`、`src/app/api/reports/templates/route.ts:28`、`src/app/api/search/autocomplete/route.ts:24`、`src/app/api/search/history/route.ts:31`、`src/app/api/search/v2/route.ts:33` | 加 `vi.mock('@/lib/auth/require-bearer', …)`，按 R311 `src/app/api/workflow/[id]/run/__tests__/t743-coverage.test.ts` 范式 mock 成通过态；并把 `requireBearerAuth` 加入既有 `vi.hoisted` 的 `h` 对象，在 `beforeEach` 里 `mockResolvedValue({ ok: true, user: … })` |
| `TypeError: Cannot read properties of undefined (reading 'headers')` — 测试给 `GET()` 传了 `undefined`，不是合法 `NextRequest` | `src/lib/auth/require-bearer.ts:21`（`request.headers.get(...)`） | 两处 `GET()` 改为传 `getReq('/api/reports/generate')` |
| 测试文件运行在 jsdom 环境，`new File(...)` 的 `name` 被 jsdom 吞掉 → `POST` 收不到 `file.name` → import 路由 400 | `src/app/api/import/route.ts`（读 `file.name` 判扩展名） | 文件头加 `// @vitest-environment node`（与 `src/app/api/import/__tests__/import.routes.test.ts:1` 一致） |
| `dataImportService` mock 缺 `getAllTasks`（import GET 任务列表用） | `src/lib/import` service | 补 `getAllTasks: vi.fn()` |
| **过期契约**：`/api/reports/templates` 自 T1004 起对 `?type=` / `?language=` 做枚举白名单校验，fixture 用的 `'sales'` / `'hr'` 不在 `ReportTemplateType` 枚举内 → 400 | `src/app/api/reports/templates/route.ts:31-38`；枚举定义 `src/lib/ai/reports/types.ts:12-41` | fixture 与断言改用真实枚举值 `project_progress` / `team_performance`。**证据**：`src/app/api/reports/templates/route.ts` 的 `ReportTemplateType` / `ReportLanguage` 白名单判断 + `src/lib/ai/reports/types.ts` 的枚举定义（`T1004` 引入） |

### 文件 2 — `src/app/api/analytics/__tests__/api.test.ts`（13 failed → 0）

- **根因**：`/api/analytics/export` 路由已接入 `requireBearerAuth()`，测试未 mock → 401。
  位置：`src/app/api/analytics/export/route.ts:153`（GET）、`:252`（POST）。
- **处理**：加 `vi.mock('@/lib/auth/require-bearer', …)`，与仓内既有绿测 `src/app/api/analytics/export/route.test.ts:17` 完全一致。

### 文件 3 — `src/app/api/analytics/export/route.t746-coverage.test.ts`（11 failed → 0）

- **根因**：同文件 2（`requireBearerAuth` 未 mock）；外加 `GET()` 传 `undefined` → `require-bearer.ts:21` 读 `headers` 抛错。
- **处理**：加 mock；`GET()` 改传 `new NextRequest('http://localhost/api/analytics/export')`。

### 文件 4 — `src/app/api/performance/alerts/route.t746-coverage.test.ts`（19 failed → 0）

- **根因**：`/api/performance/alerts` 四个 handler 全部接入 `requireBearerAuth()`，测试未 mock → 401。
  位置：`src/app/api/performance/alerts/route.ts:154`（GET）、`:218`（POST）、`:290`（PUT）、`:331`（DELETE）。
- **处理**：加 `vi.mock('@/lib/auth/require-bearer', …)`，范式照抄 `src/app/api/import/__tests__/import.routes.test.ts:29`。

### 文件 5 — `src/app/api/admin/__tests__/t742-admin-rca-coverage.test.ts`（29 failed → 0）

| 根因 | 位置 | 处理 |
|------|------|------|
| `rca/knowledge`、`rca/propagation`、`rca/analyze` 三组路由已接入 `requireBearerAuth()`，测试未 mock → 全部 401 | `src/app/api/rca/knowledge/route.ts:83,136,184,236`；`src/app/api/rca/propagation/[incidentId]/route.ts:30,70`；`src/app/api/rca/analyze/[incidentId]/route.ts:32,65` | 加 `vi.mock('@/lib/auth/require-bearer', …)`，`beforeEach` 里置通过态 |
| **过期契约**：`/api/admin/rate-limit/statistics` 自 R306-C 起不再跑裸 db SQL，改为 `repositories.rateLimitEvents.getStatistics(timeRange)`；测试 mock 的是旧的 `rateLimitEvents.db.prepare()` 形态 → mock 失效 → 500 | 路由：`src/app/api/admin/rate-limit/statistics/route.ts:85`；repo：`src/lib/rate-limit-dashboard/database.ts:1024` | 改为 mock `getStatistics` 单方法。**证据**：`docs/reports/2026-12-22-R306-C-stats-repository-and-docs.md:36,50,168-170`（明确要求「按 `getStatistics` 单方法形态 mock，不要按旧的裸 db `prepare()` 形态 mock」）；范式抄 `src/app/api/admin/rate-limit/statistics/__tests__/route.test.ts` |
| **过期契约**：`/api/rca/knowledge` 的 `DELETE?id=` 已从「501 not implemented」落地为真实删除；知识库 mock 缺 `removeById` → 500 | 路由：`src/app/api/rca/knowledge/route.ts:234-258`；实现：`src/lib/performance/root-cause-analysis/IntelligentRCA.ts:266` | mock 补 `removeById`；断言由 501 改为 200 + 404（见第 4 节证据链） |
| 用例名 `GET db prepare throws -> 500` 已与新契约不符 | — | 改名 `GET repository throws -> 500`，mock 改为 `getStatistics.mockRejectedValue` |

### 文件 6 — `src/app/api/admin/__tests__/admin-auth.test.ts`（1 failed → 0）

- **根因**：同文件 5 的 statistics 契约变更 —— mock 仍是旧的 `rateLimitEvents.db.prepare()` 形态。
  该文件里 `mockGetStats` 原本挂在 `rateLimitRules.getStatistics` 下（路由根本不调），真实入口 `rateLimitEvents.getStatistics` 没有 mock → `repositories.rateLimitEvents.getStatistics is not a function` → 500 → 断言 `expected 500 to be 200`（`admin-auth.test.ts:243`）。
- **处理**：把 `mockGetStats` 接到 `rateLimitEvents.getStatistics`，返回值改为与 `RateLimitStatistics` 一致的完整结构。
  **证据**：同 R306-C 报告 + `src/app/api/admin/rate-limit/statistics/__tests__/route.test.ts` 的 `STATISTICS_FIXTURE`。

### 文件 7 — `src/app/api/auth/permissions/__tests__/T846-auth-permissions.test.ts`（2 failed → 0）

- **根因**：mock 了 `@/lib/auth/enhanced-permissions` 但**漏了 `PermissionResource` / `PermissionAction` 两个枚举导出** → 路由访问 `PermissionResource[...]`（`Object.values(PermissionResource)`）时 `PermissionResource` 为 `undefined` → 抛错 → 500。
  位置：`src/app/api/auth/permissions/route.ts:83-85`（`Object.values(PermissionResource).includes(...)`）。
- **处理**：改用 `importOriginal` 部分 mock —— 函数仍桩掉，枚举走真实值（`src/lib/auth/enhanced-permissions.ts:12-20` 的 `PermissionAction`、`:25-38` 的 `PermissionResource`），**不瞎编值**。

---

## 3. 新增的「鉴权拒绝分支」断言（28 个新用例中 26 个属此类）

统一手法：把鉴权 mock 成 `{ ok: false, response: Response.json({...}, { status: 401 }) }`，断言 **响应 401** **且下游 service/repository/engine 完全未被调用**。这些分支在改动前不可达（永远被 401/500 短路），现在有机器校验。

| 文件 | 新增用例 | 断言的「下游未调用」对象 |
|------|----------|--------------------------|
| 1. t739-misc-api | `import POST 无鉴权 → 401` | `dataImportService.createTask` / `executeTask` 未调用 |
| | `import GET 无鉴权 → 401` | `dataImportService.getTask` 未调用 |
| | `import/[taskId] GET 无鉴权 → 401` | `getTask` / `getProgress` 未调用 |
| | `reports/generate GET 无鉴权 → 401` | `getTemplates` / `getSupportedTemplateTypes` 未调用 |
| | `reports/custom POST 无鉴权 → 401` | `generateCustom` 未调用 |
| | `search/autocomplete GET 无鉴权 → 401` | `getAutocompleteSuggestions` 未调用 |
| | `search/history GET 无鉴权 → 401` | `getRecent` 未调用 |
| | `search/v2 GET 无鉴权 → 401` | `unifiedSearch` 未调用 |
| 2. analytics/api.test | `鉴权拒绝 → POST 401 且不导出任何内容` | 无 `Content-Disposition` 头、body 无 `data` |
| | `鉴权拒绝 → GET 401 且不返回导出选项` | body 无 `data` |
| 3. analytics/export/t746 | `鉴权拒绝 → POST 401，不产出任何导出内容` | 无 `content-disposition`、content-type 为 json |
| | `鉴权拒绝 → GET 401，不返回导出选项信封` | body 无 `data` |
| 4. performance/alerts | `GET 401：不返回 alerts/rules/summary` | body 无 `data` |
| | `POST 401：不创建任何规则、内存状态不变` | `alertRules.length` 不变 |
| | `PUT 401：不更新任何规则` | 目标规则 `threshold` 不变 |
| | `DELETE 401：不删除任何规则/告警` | `alertRules.length` 不变 |
| 5. t742-admin-rca | `rca knowledge GET 401：不读知识库` | `kb.getAll` 未调用 |
| | `rca knowledge POST 401：不写入知识库` | `kb.addKnownIssue` 未调用 |
| | `rca knowledge PUT 401：不学习新知识` | `kb.learnFromIncident` 未调用 |
| | `rca knowledge DELETE 401：不删除任何知识条目` | `kb.removeById` / `kb.clear` 未调用 |
| | `rca propagation GET 401：不调用传播引擎` | `rca.analyzePropagationChain` 未调用 |
| | `rca propagation POST 401：不调用传播引擎` | `rca.analyzePropagationChain` 未调用 |
| | `rca analyze GET 401：不调用分析引擎` | `rca.analyze` 未调用 |
| | `rca analyze POST 401：不调用分析引擎` | `rca.analyze` 未调用 |
| 6. admin-auth.test | （加强既有 3 条 401/403 断言） | `mockGetStats` / `mockBlacklistFindAll` 未调用 |
| 7. T846-auth-permissions | `401：缺少 Authorization 头 → 不触达下游权限服务` | `getEntityPermissions` / `getPermissionSummary` / `checkPermission` 均未调用 |
| | `401：Authorization 格式错误 → 不触达下游权限服务` | 同上 |
| | `401：token 验签失败 → 不触达下游权限服务` | 同上 |
| | `401：resource+action 查询模式下验签失败 → 不调用 checkPermission` | `checkPermission` 未调用 |

> 文件 6 的 401 拒绝分支本来就存在（`missing / malformed Authorization header → 401` 等），本轮只**补齐了「下游 repository 未被调用」的断言**，没有删改任何既有用例。

---

## 4. 改过的断言（过期契约，逐条证据）

本轮共改了 **3 处**断言（未删任何用例，未把 `toBe(200)` 放宽成更宽松形式）：

### 4.1 文件 5 — `rca knowledge DELETE by id`：501 → 200 / 新增 404 用例

- **旧断言**：`expect(res.status).toBe(501)`（用例名 `DELETE by id -> 501 not implemented`）
- **新断言**：200 + `{ success: true, id: 'k1' }`，并新增一条未知 id → 404 的用例
- **证据**：
  - 提交 `d8ef0bab5a`「fix(rca): 知识库按 ID 删除落地真实能力，清理 core 通信模块死注释」——该提交在 `src/app/api/rca/knowledge/route.ts` 中把 DELETE 的 501 分支替换为真实删除实现。
  - 路由实现：`src/app/api/rca/knowledge/route.ts:247-253`（未命中 → `404` + `{ error: 'Knowledge base entry not found: <id>' }`）、`:254-258`（命中 → `200` + `{ success, message, id }`）。
  - 底层实现：`src/lib/performance/root-cause-analysis/IntelligentRCA.ts:266` — `removeById(id): boolean { return this.issues.delete(id) }`。
- **附带**：测试的 knowledge mock 原本没有 `removeById`，导致 500；本轮补上。

### 4.2 文件 5 — `admin statistics GET aggregates violators/paths/timeSeries`：改 mock 形态（断言值不变）

- **旧**：mock 裸 db `prepare()/get()/all()` 的返回值序列
- **新**：mock `repositories.rateLimitEvents.getStatistics()` 返回完整 `RateLimitStatistics`
- **断言值全部保留**：`totalRequests=10 / allowedRequests=7 / blockedRequests=3 / blockRate≈0.3 / topViolators[0].severity='high' / topPaths[0].path='/api/a' / timeSeriesData 是数组`
- **证据**：`docs/reports/2026-12-22-R306-C-stats-repository-and-docs.md:36`（路由改用 `getStatistics`）、`:50`（方法签名）、`:168-170`（**明确要求按 `getStatistics` 单方法形态 mock，不要按旧的裸 db `prepare()` 形态 mock**）。

### 4.3 文件 6 — `admin-auth.test.ts` 的 statistics mock（`mockGetStats` 挂载点 + 返回值结构）

- **旧**：`rateLimitRules.getStatistics`（路由不调这个）+ `rateLimitEvents.db.prepare()`
- **新**：`rateLimitEvents.getStatistics` + 完整 `RateLimitStatistics` 结构
- **断言未改**（`expect(res.status).toBe(200)` 保持）
- **证据**：同 4.2。

### 4.4 文件 1 — `reports/templates` 的 `type` fixture 值（`'sales'`/`'hr'` → 真实枚举）

- **旧**：fixture `type: 'sales'` / `'hr'`，断言 `?type=hr`
- **新**：fixture `type: 'project_progress'` / `'team_performance'`，断言 `?type=team_performance`
- **证据**：`src/app/api/reports/templates/route.ts:31-38` 对 `type` / `language` 做枚举白名单校验（非白名单值 → 400）；真实枚举定义在 `src/lib/ai/reports/types.ts:12-41`（`ReportTemplateType` / `ReportLanguage`，T1004 引入）。

---

## 5. 真实业务缺陷登记

**本轮未发现需要改实现的真实业务缺陷。** 所有 103 例红灯均可归因于「测试未跟上已变更的鉴权/契约」，无实现侧逻辑错误。

一点观察（仅登记，不改实现）：`src/app/api/rca/knowledge/route.ts:236` 的 DELETE（清空知识库）只做 Bearer 鉴权、**没有 admin 角色校验**，与 `src/lib/api/admin-auth.ts` 的 admin 口径不一致。但这是既有设计选择（该路由本就未标为 admin-only），不属于本轮红灯范畴，**未做任何改动**，请主管判断是否需要单独立项。

---

## 6. 是否改动了独占范围以外的文件

**没有。** `git status --porcelain` 显示我这次只改了任务书列出的 7 个测试文件：

```
M src/app/api/__tests__/t739-misc-api.test.ts
M src/app/api/admin/__tests__/admin-auth.test.ts
M src/app/api/admin/__tests__/t742-admin-rca-coverage.test.ts
M src/app/api/analytics/__tests__/api.test.ts
M src/app/api/analytics/export/route.t746-coverage.test.ts
M src/app/api/auth/permissions/__tests__/T846-auth-permissions.test.ts
M src/app/api/performance/alerts/route.t746-coverage.test.ts
```

> 工作副本里另有 `HEARTBEAT.md`、`botmem`、`src/app/api/revalidate/__tests__/route.test.ts` 处于 modified 状态，以及若干 untracked 文件 —— 这些**不是本轮改动**（是其他 worker / 主管的在制品），我没有触碰它们。

**未执行** `git add` / `git commit` / `git stash` / `git checkout --`，未跑全量 vitest，未跑全量 `tsc --noEmit`。
