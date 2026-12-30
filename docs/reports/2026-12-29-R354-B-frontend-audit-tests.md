# R354-B — 前端 `src/lib/audit/` 单元测试补齐报告

- 生成人：R354-B 子代理（测试编写）
- 日期：2026-12-29
- 工作副本：`/root/.openclaw/workspace`（分支 `main`）
- 任务书：`DEV_TASKS_20261229_2213_R354.md` → 「R354-B — 测试编写（前端）」
- 铁律遵守：**未执行任何 git 写操作**（无 commit / add / reset --hard / clean / force push）；未触碰 `src/lib/audit/` 以外任何源码文件；生产代码零改动。

---

## 一、源码文件与函数清单

### 1. `7zi-frontend/src/lib/audit/logger.ts`（486 行）

| # | 导出 / 成员 | 签名 | 说明 |
| - | ----------- | ---- | ---- |
| 1 | `AuditLogger.log` | `static async log(entry: Omit<AuditLogEntry,'id'\|'timestamp'>): Promise<AuditLogEntry>` | 补齐 `id`(uuid) / `timestamp`，写入模块级单例 `auditStorage`，非 production 时 `console.log('[AUDIT]', entry)` |
| 2 | `AuditLogger.logAuthEvent` | `static async logAuthEvent(eventType, data): Promise<AuditLogEntry>` | 认证事件；`level` 由 `data.success` 决定（INFO/WARN）；message 走 `getAuthEventMessage` |
| 3 | `AuditLogger.logRegistration` | `static async logRegistration(data): Promise<AuditLogEntry>` | 注册事件，固定 INFO / success=true，`details.email` |
| 4 | `AuditLogger.logPasswordReset` | `static async logPasswordReset(eventType, data): Promise<AuditLogEntry>` | 密码重置三态，message 走 `getPasswordResetMessage` |
| 5 | `AuditLogger.logPermissionChange` | `static async logPermissionChange(eventType, data): Promise<AuditLogEntry>` | 授权/撤权；message 按 eventType 分「Granted/Revoked」；`resourceType='user'` |
| 6 | `AuditLogger.logRoleChange` | `static async logRoleChange(eventType, data): Promise<AuditLogEntry>` | 角色变更；固定 INFO；`details.role` 等 |
| 7 | `AuditLogger.logDataAccess` | `static async logDataAccess(eventType, data): Promise<AuditLogEntry>` | 数据访问；成功 INFO / 失败 **ERROR** |
| 8 | `AuditLogger.logApiAccess` | `static async logApiAccess(data): Promise<AuditLogEntry>` | API 访问；成功 INFO / 失败 WARN；message 含 `statusCode \|\| 'N/A'` |
| 9 | `AuditLogger.logRateLimitExceeded` | `static async logRateLimitExceeded(data): Promise<AuditLogEntry>` | 限流；固定 WARN / success=false；`details.limit / windowMs` |
| 10 | `AuditLogger.logSecurityEvent` | `static async logSecurityEvent(eventType, data): Promise<AuditLogEntry>` | 安全事件；`level` 缺省降级 WARN；success 固定 false |
| 11 | `AuditLogger.query` | `static async query(query?: AuditLogQuery): Promise<AuditLogEntry[]>` | 11 类过滤 + 排序 + 分页 |
| 12 | `AuditLogger.getStats` | `static async getStats(startDate?, endDate?): Promise<AuditLogStats>` | 总量/成功/失败 + 三维分组 + dateRange |
| 13 | `AuditLogger.cleanup` | `static async cleanup(daysToKeep = 30): Promise<number>` | 按 `timestamp <= cutoff` 删除，返回删除条数 |
| 14 | `AuditLogger.getAuthEventMessage` | `private static (eventType, success, username?)` | 4 分支 switch（LOGIN_SUCCESS / LOGIN_FAILED / LOGOUT / default） |
| 15 | `AuditLogger.getPasswordResetMessage` | `private static (eventType, success)` | 3 分支三元嵌套 |
| 16 | `auditStorage`（模块内私有） | `new InMemoryStorage<AuditLogEntry>()` | 模块级单例，TTL 30 天 |

### 2. `7zi-frontend/src/lib/audit/types.ts`（264 行）

| # | 导出 | 说明 |
| - | ---- | ---- |
| 1 | `enum AuditEventType` | 29 个成员（认证 8 / 权限 5 / 数据 5 / 管理员 5 / API 3 / 安全 3） |
| 2 | `enum AuditLogLevel` | 4 个成员：INFO / WARN / ERROR / CRITICAL |
| 3 | `interface AuditLogEntry` | 审计条目（`id`/`eventType`/`level`/`ipAddress`/`message`/`success`/`timestamp` 必填，其余可选） |
| 4 | `interface AuditLogQuery` | 查询参数（含 `eventType`/`level` 的单值与数组两种形态、`offset`/`limit`/`sortBy`/`sortOrder`） |
| 5 | `interface AuditLogStats` | 统计结果（含 `byEventType`/`byLevel`/`byUser`/`dateRange`） |

---

## 二、变更文件清单（新增，未跟踪）

| 文件 | 行数 | 用例数 |
| ---- | ---- | ----- |
| `7zi-frontend/src/lib/audit/__tests__/logger.test.ts` | 约 1000 | 81 |
| `7zi-frontend/src/lib/audit/__tests__/types.test.ts` | 约 105 | 11 |
| `docs/reports/2026-12-29-R354-B-frontend-audit-tests.md` | 本文件 | — |

**生产代码改动：无。** `git status --porcelain` 中本路产物仅 `7zi-frontend/src/lib/audit/__tests__/`（未跟踪新目录）与本报告文件；工作区内其他 worker 的既有未提交改动一律未触碰。

> 说明：既有的 `7zi-frontend/src/lib/__tests__/audit-logger.test.ts`（26 条）为历史寄生套件，本次**未修改**，仅新增 `src/lib/audit/__tests__/` 下的规范套件。

---

## 三、覆盖对照表

### 3.1 函数级覆盖

| 函数 | 正常路径 | 边界值 | 非法入参 | 异常/降级 | 幂等 | 用例数 |
| ---- | -------- | ------ | -------- | --------- | ---- | ------ |
| `log` | ✅ id/timestamp 补齐、字段透传 | ✅ | — | ✅ 存储 `set` 抛错 → 错误向上传播 | ✅ 重复调用生成 2 条独立条目 | 7 |
| `logAuthEvent` | ✅ LOGIN_SUCCESS / LOGIN_FAILED / LOGOUT | ✅ 缺 username、空字符串 username | ✅ 枚举外 eventType → default 分支 | — | — | 8 |
| `logRegistration` | ✅ | ✅ 无 email、超长 username(5000) | — | — | — | 3 |
| `logPasswordReset` | ✅ REQUEST/SUCCESS/FAILED 三态 | ✅ success=false 组合 | — | — | — | 4 |
| `logPermissionChange` | ✅ Granted / Revoked | ✅ 空 permission | — | — | — | 3 |
| `logRoleChange` | ✅ ROLE_CHANGE / ROLE_GRANT / ROLE_REVOKE | — | — | — | — | 2 |
| `logDataAccess` | ✅ READ/CREATED/UPDATED/DELETED | — | — | — | — | 3 |
| `logApiAccess` | ✅ 成功 / 失败 | ✅ statusCode 缺失→N/A、=0→N/A、负数 | — | — | — | 5 |
| `logRateLimitExceeded` | ✅ | ✅ limit/windowMs = 0、负数 | ✅ 负数不抛错 | — | — | 3 |
| `logSecurityEvent` | ✅ VIOLATION/ALERT/SUSPICIOUS | ✅ level 缺省→WARN | — | — | — | 4 |
| `query` | ✅ 全部 11 类过滤 + 3 种排序 + 分页 | ✅ 空结果、offset 越界、limit=0、负 limit、负 offset | ✅ 负数分页不抛错 | ✅ 存储 `get` 返回 undefined → 跳过该条目 | ✅ 重复查询结果一致 | 25 |
| `getStats` | ✅ 总量/成功/失败/三维分组 | ✅ 无 username 不入 byUser、startDate/endDate 排除、区间全排除 | — | ✅ 存储 `get` 返回 undefined → 统计为 0 | ✅ 重复调用一致 | 11 |
| `cleanup` | ✅ cleanup(0) 全删、默认 30 天保留 | ✅ 负数 daysToKeep | — | ✅ 存储 `get` 返回 undefined → 跳过不计数 | ✅ 第二次返回 0 | 7 |
| `getAuthEventMessage` | ✅ 3 分支 | ✅ username 有/无 | ✅ default 分支（枚举外） | — | — | （并入 logAuthEvent） |
| `getPasswordResetMessage` | ✅ 3 分支 | ✅ success true/false | — | — | — | （并入 logPasswordReset） |
| `types.ts` 枚举 | ✅ 值稳定性契约 | ✅ 唯一性 | ✅ 成员数量（29） | — | — | 11 |

合计 **92 条用例**（要求 ≥20）。

### 3.2 语句 / 分支覆盖率（实测）

`npx vitest run src/lib/audit --coverage`：

```
 File         | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
-------------|---------|----------|---------|---------|-------------------------
 audit       |   100   |   100   |   100   |   100   |
  logger.ts  |   100   |   100   |   100   |   100   |
  types.ts   |   100   |   100   |   100   |   100   |
```

**`src/lib/audit/` 下两个文件均为 100%（stmts / branch / funcs / lines）**，本轮把该目录从「零测试」补到满覆盖。

---

## 四、验收命令实测输出

### 4.1 `cd 7zi-frontend && npx vitest run src/lib/audit`

```
 RUN  v5.0.5 /root/.openclaw/workspace/7zi-frontend

 ✓ src/lib/audit/__tests__/types.test.ts  (11 tests) 53ms
 ✓ src/lib/audit/__tests__/logger.test.ts (81 tests) 135ms

 Test Files  2 passed (2)
      Tests  92 passed (92)
   Start at  22:24:29
   Duration  3.55s (environment 64%, setup 18%, transform 7%, tests 5%, import 3%, worker 2%)
```
→ **exit 0，全绿，92 条用例（≥20 ✅）**

### 4.2 `cd 7zi-frontend && pnpm run typecheck`

```
> 7zi-frontend@1.14.4 typecheck /root/.openclaw/workspace/7zi-frontend
> tsc --noEmit
```
→ **exit 0，无输出（无类型错误）**

### 4.3 回归：`npx vitest run src/lib`（确认未破坏既有寄生套件）

```
 ✓ src/lib/audit/__tests__/logger.test.ts (81 tests) 109ms
 ✓ src/lib/__tests__/audit-logger.test.ts (26 tests) 65ms
 ✓ src/lib/audit/__tests__/types.test.ts  (11 tests) 15ms

 Test Files  147 passed (147)
      Tests  4166 passed (4166)
```
→ **exit 0，`src/lib` 全量 147 个套件 / 4166 条用例全绿。**

---

## 五、发现的疑似生产 Bug（**未自行修改**，交主管裁决）

> 均为「代码行为可解释但语义可疑」的点。测试已按**当前真实行为**断言（不迁就、不弱化），因此若主管决定修生产代码，需同步更新对应用例。

### Bug 1 — `query()` 的 `limit=0` 被静默回退为 100（中风险）

- **文件/行**：`7zi-frontend/src/lib/audit/logger.ts` L359-L360
  ```ts
  const offset = query.offset || 0
  const limit = query.limit || 100
  ```
- **现象**：调用方显式传 `limit: 0`（语义为「一条都不要」）时，因 `0` 是 falsy，实际按 `limit=100` 处理，**返回全部（最多 100 条）**，而不是空数组。分页参数与「0」语义冲突，属典型 falsy 短路坑（`src/lib/db/storage.ts` 中已有同类问题的修复先例，见其 `createdAt.before !== undefined` 注释）。
- **建议修法**：改用 `query.limit !== undefined ? query.limit : 100`，并对负数显式归一为 0 或直接 `Math.max(0, limit)`；`offset` 同理改 `!== undefined` 判定。
- **对应用例**：`logger.test.ts` → `query > limit=0 被回退为默认 100（0 为 falsy 边界，见报告疑似 Bug）`

### Bug 2 — `query()` 对负数 `limit` / `offset` 产生「静默截断」语义（中风险）

- **文件/行**：同上 L361 `return entries.slice(offset, offset + limit)`
- **现象**：
  - `limit: -1` → `slice(0, -1)`，返回「除最后一条外」的全部条目（实测 3 条种子数据返回 2 条）——**返回条数多于请求值**，违反分页契约。
  - `offset: -1` → `slice(-1, 99)`，只返回**最后一条**（实测返回 1 条）——语义完全反直觉。
- **建议修法**：入参校验，`offset = Math.max(0, offset|0)`、`limit = Math.max(0, limit|0)`，或对非法值抛 `TypeError`（当前 API 无运行时校验层）。
- **对应用例**：`query > 负数 limit 会截掉尾部元素（非法入参，不抛错）`、`query > 负数 offset 按 JS slice 语义处理（非法入参，不抛错）`

### Bug 3 — `logApiAccess()` 的 `statusCode=0` 显示为 `N/A`（低风险）

- **文件/行**：`7zi-frontend/src/lib/audit/logger.ts` L250 `message: \`API ${data.method} ${data.path} - ${data.statusCode || 'N/A'}\``
- **现象**：`statusCode: 0`（非法但可能由下游默认值产生）因 falsy 被渲染成 `N/A`，而 `details.statusCode` 仍为 `0` —— message 与 details **自相矛盾**，审计溯源时消息失真。负数 `-1` 则能正确显示，说明只有 `0` 这一边界出问题。
- **建议修法**：改用 `data.statusCode !== undefined ? data.statusCode : 'N/A'`。
- **对应用例**：`logApiAccess > statusCode=0 视为缺失，显示 N/A（0 为 falsy 边界）`

### Bug 4 — `logPermissionChange()` / `logRoleChange()` 失败时仍记为 `INFO`（中风险，安全审计口径）

- **文件/行**：`7zi-frontend/src/lib/audit/logger.ts` L139（`logPermissionChange`）与 L174（`logRoleChange`）——两者均为**硬编码** `level: AuditLogLevel.INFO`，无视 `data.success`。
- **现象**：一次**失败**的撤权操作（`success: false`）会以 `INFO` 级别落库。对比 `logDataAccess` 失败记 `ERROR`、`logApiAccess` 失败记 `WARN` —— 同类失败事件在本模块内**级别口径不一致**。权限/角色是安全审计最需要被 `level=WARN/ERROR` 检索的类别，低级别记录易在告警侧被漏检。
- **建议修法**：与 `logDataAccess` 对齐——`level: data.success ? AuditLogLevel.INFO : AuditLogLevel.WARN`（撤权失败可考虑 `ERROR`）。
- **对应用例**：`logPermissionChange > 撤权 → 消息 "Revoked permission ... from user ..."`（断言 `entry.level === INFO`，若修生产代码需同步改为 WARN）

### Bug 5 — `logSecurityEvent()` 强制 `success: false`，信息类安全事件被误标为失败（低风险）

- **文件/行**：`7zi-frontend/src/lib/audit/logger.ts` L309 `success: false`
- **现象**：该方法**没有** `success` 入参，所有安全事件一律记为失败。对 `SECURITY_ALERT`（告警已处置完成）这类事件，会让 `getStats()` 的 `failureCount` 虚高、成功率失真。
- **建议修法**：为 `data` 增加可选 `success?: boolean`（缺省保持 `false` 以兼容现有调用方），或至少在类型/文档中显式声明「本方法只记录失败态事件」。
- **对应用例**：`logSecurityEvent > 未指定 level 时降级为 WARN，success 固定为 false`

### Bug 6（低风险 / 需主管确认是否算 Bug）— `query(sortBy:'level')` 按**字符串字典序**排序而非严重度序

- **文件/行**：`7zi-frontend/src/lib/audit/logger.ts` L354 `const comparison = a[sortBy] > b[sortBy] ? 1 : -1`
- **现象**：`level` 排序按字面量比较，得到 `critical < error < info < warn`（字典序），与「严重度由高到低」的直觉相反。若 UI 默认按 `level` 升序展示，最严重的 `critical` 会排在最前面。
- **建议修法**：对 `sortBy === 'level'` 单独用 `AuditLogLevel` 严重度权重表排序；或在 `AuditLogQuery.sortBy` 文档中明示按字典序。
- **对应用例**：`query > sortBy 支持 level / eventType`

### 附：非 Bug 但值得留意的设计约束

- `log()` 的 `id` 来自 `uuid.v4()`；在 vitest 全局 `setup.ts` 中 `crypto.randomUUID` 被 mock 成 `'mock-uuid-xxx'`，故测试断言「非空字符串 + 唯一性」而非 UUID 正则（真实运行时为标准 v4）。
- `AuditLogger` 使用**模块级单例存储**，跨测试文件共享。本轮两个新套件各自在 `beforeEach`/`afterEach` 调用 `AuditLogger.cleanup(0)` 复位，避免与既有 `src/lib/__tests__/audit-logger.test.ts` 相互干扰（实测 `src/lib` 全量 4166 条全绿）。
- `cleanup(daysToKeep)` 使用 `timestamp <= cutoff`（源码注释已说明为规避同毫秒时钟精度问题），故 `cleanup(0)` 会删除**刚写入**的日志——这是有意设计，非 Bug。

---

## 六、结论

- ✅ `npx vitest run src/lib/audit` → **2 套件 / 92 条用例全绿**（要求 ≥20）
- ✅ `pnpm run typecheck` → **exit 0**
- ✅ `src/lib/audit/` 覆盖率 **100% / 100% / 100% / 100%**（stmt/branch/func/line）
- ✅ 生产代码 **零改动**；疑似 Bug 6 项已列表上报，未自行修复
- ✅ 无任何 git 写操作；其他 worker 在制品未被触碰
