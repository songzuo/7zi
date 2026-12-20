# R289-C 报告 — 中间件域文档更新 + 文档索引刷新

- **任务书**：`DEV_TASKS_20261219_1013_R289.md` → 任务 C
- **执行路**：R289-C（文档路；与 A 路 `with-timeout.ts`、B 路 `with-request-size-limit.ts` 文件集互不重叠）
- **日期**：2026-12-19
- **提交状态**：**未执行任何 git 写操作**（不 add / commit / stash），由主管统一收口

---

## 1. 改动文件清单（本路只碰这 3 个）

| 文件 | 操作 | 说明 |
| --- | --- | --- |
| `src/lib/middleware/README.md` | 修改 | 补写 3 个中间件章节 + Features 条目 + Quick Start 示例 + 响应头 + 错误响应 |
| `docs/INDEX.md` | 修改 | **仅自动区块**由 `pnpm docs:index:write` 刷新；手工区新增 1 行 R288–R289 系列报告登记 |
| `docs/reports/2026-12-19-R289-C-docs-update.md` | 新建 | 本报告 |

**未触碰**：`src/lib/**` 任何源码文件、根 `README.md`、`HEARTBEAT.md`、`tmp/`、`7zi-frontend/**`、任何 git 写操作。

---

## 2. `src/lib/middleware/README.md` 新增章节清单

### 2.1 Features 区新增条目

| 编号 | 标题 | 行号 |
| --- | --- | --- |
| 4 | Idempotency Keys (`withIdempotencyKey`) | 32 |
| 5 | Request Body Size Limit (`withRequestSizeLimit`) | 40 |
| 6 | Request Timeout (`withTimeout`) | 48 |

### 2.2 Quick Start 区新增示例

| 标题 | 行号 |
| --- | --- |
| `### Idempotency Key` | 157 |
| `### Request Body Size Limit` | 168 |
| `### Request Timeout` | 179 |

### 2.3 新增主章节 `## Request Middleware`（第 239 行）

三个子章节，**每节均含 5 个固定小节**：Purpose / Import / Minimal runnable example / Key parameters / Status codes and error semantics。

| 子章节 | 起始行 | 覆盖要点 |
| --- | --- | --- |
| `### Idempotency Key (withIdempotencyKey)` | 241 | 用途（防重复提交）、导入（barrel + 默认导出）、可运行示例（含 curl 重放演示）、参数表（`ttlMs` / `maxEntries` / `headerName` / `keyGenerator` / `onError` / `cache`）、状态与错误语义（透传 / 回放 / TTL 过期 / LRU 淘汰 / 抛错不缓存 / 5xx 不缓存 / 回放时剥离的响应头） |
| `### Request Body Size Limit (withRequestSizeLimit)` | 322 | 用途（解析前拦截超大 body）、导入（**模块路径**，非 barrel）、可运行示例 + 自定义限额 + `onExceed` 钩子示例、参数表（`maxBytes` 默认 2 MiB / `errorMessage` / `onExceed`）、状态与错误语义（413 / `content-length` 缺失或为 0 时实测 body / 读体失败 fail-open / GET·HEAD） |
| `### Request Timeout (withTimeout)` | 396 | 用途（硬超时，返回 504 而非挂起）、导入（barrel 导出 6 个符号 + 默认导出）、可运行示例、参数表（`timeoutMs` 默认 30000 / `onTimeout`）+ 导出符号表（`DEFAULT_TIMEOUT_MS` / `TIMEOUT_HEADER` / `resolveTimeoutMs` / `RequestTimeoutError` / `TimeoutOptions`）、状态与错误语义（成功原样透传 / 504 + `X-Request-Timeout: true` / 钩子异常被吞 / handler 错误照常抛出 / 迟到 rejection 被忽略 / 非法 `timeoutMs` 回落默认值） |

### 2.4 Response Headers 区新增

- `### Idempotency Key Headers`（708 行）— `Idempotent-Replay: true`，仅出现在**回放**响应上
- `### Request Timeout Headers`（712 行）— `X-Request-Timeout: true`，仅出现在 **504** 响应上

### 2.5 Error Responses 区新增

- `### Payload Too Large (413)`（750 行）— `{"error": "Request Entity Too Large"}`
- `### Request Timeout (504)`（761 行）— `{"error": "Request Timeout"}`

---

## 3. 逐条核对的 API 签名来源文件清单

README 中每一条函数签名、默认值、常量、响应头名、错误体均按下列源文件**逐行读出**后书写，未采信 `docs/IDEMPOTENCY_KEY.md`（R287-C 报告）的叙述作为签名来源。

| README 中声称的事实 | 来源文件 | 核对方式 |
| --- | --- | --- |
| `withIdempotencyKey(options?)` → `withIdempotencyKeyHandler<T>(handler)` → `(req: NextRequest) => Promise<NextResponse<T>>` | `src/lib/middleware/with-idempotency-key.ts:216` | 读 `export function withIdempotencyKey(` 签名块 |
| `ttlMs` 默认 `86400000`（24 h）、`maxEntries` 默认 `1000`、`headerName` 默认 `'Idempotency-Key'` | 同上（`IdempotencyKeyOptions` 接口 + 内部 defaults） | 读接口默认值与归一化逻辑 |
| `keyGenerator` / `onError` / `cache` 三个选项及其类型 | 同上（`IdempotencyKeyOptions`） | 读接口声明 |
| 只缓存 `status < 500`；抛错不缓存；`onError(err, req)`；`Idempotent-Replay: true`；回放时剥离 `content-encoding` / `content-length` / `transfer-encoding` / `connection` | 同上（handler 主体 + 回放分支） | 读响应缓存与回放代码路径 |
| 键作用域 = `METHOD + path + key` | 同上（cache key 拼接） | 读 cache key 生成逻辑 |
| `IdempotencyKeyOptions` 由 barrel 再导出；`IdempotencyKeyEntry` **未**被 barrel 再导出 | `src/lib/middleware/index.ts:113` | `grep` barrel 的 `export { ... } from './with-idempotency-key'` 块 |
| `withRequestSizeLimit(handler, options?)` → `(req: NextRequest) => Promise<NextResponse>` | `src/lib/middleware/with-request-size-limit.ts:77` | 读 `export function withRequestSizeLimit(` 签名块 |
| `maxBytes` 默认 `2 * 1024 * 1024`（2 MiB）、`errorMessage` 默认 `'Request Entity Too Large'`、`onExceed(req, res)` | 同上（`RequestSizeLimitOptions` 接口 + 默认值） | 读接口与默认值 |
| 413 语义；`content-length` 缺失或为 0 时实测 body；读体失败 fail-open；GET/HEAD 无 body | 同上（R289-B 修复后的实现） | 读修复后的测量与重建 request 分支 |
| 413 响应体为 `{ error: <errorMessage> }` | 同上（`buildErrorResponse` / JSON 构造） | 读响应构造代码 |
| `withRequestSizeLimit` **未**被 barrel 再导出 | `src/lib/middleware/index.ts`（全文 grep 无命中） | `grep -rn "withRequestSizeLimit" src/lib/middleware/index.ts src/middleware/index.ts` → 无匹配 |
| `withTimeout(handler, options?)` → `(req: NextRequest) => Promise<NextResponse>` | `src/lib/middleware/with-timeout.ts:104` | 读 `export function withTimeout(` 签名块 |
| `timeoutMs` 默认 `30000`；`0` / 负数 / `NaN` / `Infinity` 回落默认 | 同上（`DEFAULT_TIMEOUT_MS` + `resolveTimeoutMs`） | 读常量与归一化函数 |
| `onTimeout(req)`；钩子抛错被吞，仍产出 504 | 同上（timeout 分支的 `try/catch`） | 读超时分支代码 |
| 504 语义 + body `{ error: 'Request Timeout' }` + `X-Request-Timeout: true` | 同上（`buildTimeoutResponse`） | 读响应构造代码 |
| `DEFAULT_TIMEOUT_MS` / `TIMEOUT_HEADER` / `resolveTimeoutMs` / `RequestTimeoutError` / `TimeoutOptions` 五个导出符号 | 同上（文件头 `export` 声明）+ `src/lib/middleware/index.ts:118` | `grep "^export"` + 读 barrel 的 `from './with-timeout'` 块 |
| 成功响应**原样透传**（同实例、不加额外响应头）；handler 错误照常抛出；迟到 rejection 被忽略；计时器在 `finally` 中清理 | 同上（`Promise.race` + `try/catch/finally` 主体） | 读 handler 主体代码 |
| `withTimeout` 由 `@/lib/middleware` barrel 再导出 | `src/lib/middleware/index.ts:116-124` | 读 barrel 的 `export { withTimeout, ... } from './with-timeout'` 块 |

> 另核对：两个 barrel（`src/lib/middleware/index.ts` 与 `src/middleware/index.ts`）中，
> `withTimeout` **只在 lib barrel** 中导出（global barrel 无 `with-timeout` 引用）；
> `withRequestSizeLimit` **两个 barrel 都未**导出。README 已按此口径书写导入路径。

---

## 4. 文档索引刷新（`docs/INDEX.md`）

### 4.1 刷新前后文件数

| 指标 | 刷新前 | 刷新后 |
| --- | --- | --- |
| `docs/` 文档总数（`.md`/`.yaml`） | **1100** | **1128** |
| `docs/reports/` 篇数 | **474** | **497** |
| 根目录文档数 | 336 | 336 |
| 自动区块生成日期 | 2026-12-16 | 2026-12-19 |

刷新前 `--check` 为 **exit 1（漂移）**；刷新后 `--check` 为 **exit 0**。

### 4.2 自动区块变化明细（`git diff` 仅 13 行变更）

新增进根目录清单的 5 篇文档（此前未入库）：
`AUDIT_LOG_EXPORT.md`、`AUDIT_REDACTION.md`、`BACKUP_INTEGRITY.md`、`IDEMPOTENCY_KEY.md`、`REQUEST_SIZE_LIMIT.md`；
`docs/reports/` 计数 474 → 497。

### 4.3 手工区改动（自动区块之外，仅 1 处）

在「📊 报告（归档）」节「R186–R191 系列」之后新增一行 **R288–R289 系列** 登记，
链接指向本轮 A/B/C 三篇报告及上一轮 R288 三篇，格式与既有系列行一致：

```
> **R288–R289 系列（`docs/reports/`）**：[R288-A 认证服务修复](./reports/2026-12-19-R288-A-auth-service-fix.md)、[R288-B 幂等中间件测试](./reports/2026-12-19-R288-B-idempotency-middleware-tests.md)、[R288-C 文档更新](./reports/2026-12-19-R288-C-docs-update.md)、[R289-A 请求超时中间件 `withTimeout`](./reports/2026-12-19-R289-A-with-timeout.md)、[R289-B 请求体大小限制绕过修复](./reports/2026-12-19-R289-B-request-size-limit-fix.md)、[R289-C 中间件域文档更新与索引刷新](./reports/2026-12-19-R289-C-docs-update.md)
```

**自动区块未被手工编辑**（严格遵守「只允许通过 `pnpm docs:index:write` 刷新」的约束）。

---

## 5. 校验结果

| 命令 | 结果 |
| --- | --- |
| `node scripts/gen-docs-index.mjs --check`（刷新前） | ❌ exit 1 —— `docs/INDEX.md 自动区块已漂移` |
| `pnpm docs:index:write` | ✅ `✓ 已更新 docs/INDEX.md（1128 个文件）` |
| `pnpm docs:index:check`（刷新后） | ✅ **exit 0** |

### 5.1 A 路文件等待情况

- 首次检查 `src/lib/middleware/with-timeout.ts`：**不存在**（10:15 前后）。
- 按任务书要求以 **60 秒**间隔轮询，最长等 15 分钟。
- **10:17:31** 轮询命中，文件已由 A 路创建 → **等到了 A 路文件**，README 的超时章节按**真实源码签名**书写，
  **未**使用占位小节。
- A 路报告 `docs/reports/2026-12-19-R289-A-with-timeout.md` 同样在 10:2x 落盘（轮询命中），
  B 路报告 `docs/reports/2026-12-19-R289-B-request-size-limit-fix.md` 已在 10:18 前存在。

---

## 6. 与 A / B 路的协作与边界

| 路 | 文件 | 本路关系 |
| --- | --- | --- |
| A | `src/lib/middleware/with-timeout.ts`（新建） | **只读**。本路读取其源码后按真实签名写 README，未修改 |
| A | `docs/reports/2026-12-19-R289-A-with-timeout.md` | **只引用**，在 `docs/INDEX.md` 登记链接，未修改内容 |
| B | `src/lib/middleware/with-request-size-limit.ts`（修改） | **只读**。本路读取其修复后的实现写 README，未修改 |
| B | `src/lib/middleware/__tests__/with-request-size-limit.test.ts`（修改） | 未触碰 |
| B | `docs/reports/2026-12-19-R289-B-request-size-limit-fix.md` | **只引用**，在 `docs/INDEX.md` 登记链接，未修改内容 |

---

## 7. 遗留问题 / 待办

1. **索引计数的 git 跟踪口径**：自动区块只统计 **git 已跟踪**的 `docs/` 文件（`scripts/gen-docs-index.mjs` 的 T1010 修正口径）。
   本轮新增的 `docs/reports/2026-12-19-R289-C-docs-update.md` 目前**尚未纳入 git 跟踪**，
   因此 `--check` 仍为 exit 0、计数仍为 1128。**主管提交后**该文件入库，计数会变为 1129、
   `docs/reports/` 变为 498，届时需**再跑一次** `pnpm docs:index:write` + `pnpm docs:index:check`，
   否则 CI 的 `--check` 会判漂移。
2. **`withRequestSizeLimit` 未进 barrel**：两个 barrel 均未再导出该中间件，README 已按模块路径书写导入方式。
   若后续希望统一从 `@/lib/middleware` 导入，需由源码路（不在 C 路范围）补 barrel 导出，本路不做。
3. **`withTimeout` 只在 lib barrel**：全局 barrel `src/middleware/index.ts` 未再导出 `withTimeout`，
   与 `withRequestSizeLimit` 情况相同，README 未宣称可从 `@/middleware` 导入。
4. **`IdempotencyKeyEntry` 类型未由 barrel 再导出**：需要该类型时须从
   `@/lib/middleware/with-idempotency-key` 深路径导入，README 已注明。
5. **版本号未 bump**：本路未改动 `package.json`，根 `package.json` 仍为 **v1.14.4**；
   `docs/INDEX.md` 头部「最后更新」行的版本口径未改（该行属手工区，本轮仅按需新增报告登记行）。

---

## 8. 交付确认（自检）

| 检查项 | 结果 |
| --- | --- |
| `pnpm docs:index:check` | ✅ exit 0 |
| `docs/INDEX.md` 自动区块是否被手工编辑 | ✅ 否 —— 仅由 `pnpm docs:index:write` 生成；`git diff` 中自动区块的变更全部是计数/条目/日期的机器生成结果 |
| README 中所有函数签名是否与源码一致 | ✅ 逐条核对（见 §3），无杜撰签名 |
| 是否修改 `src/lib/**` 源码 | ✅ 否 —— `git diff --name-only src/lib/middleware/` 中除 `README.md` 外的条目均为 A/B 路在制品，非本路改动 |
| 是否执行 git 写操作 | ✅ 否 —— `git log -1` 仍为 `329aa9b40c`（R288-C 提交），`git stash list` 为空 |
| 报告内引用的行号是否仍准确 | ✅ 逐行 `sed -n` 复核（README §2.1–§2.5 表中全部行号） |
