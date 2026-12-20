# R292-C — 路由级包装中间件文档补齐（报告）

**日期：** 2026-12-19
**任务：** R292-C 文档更新 —— 为新中间件族补齐使用文档
**范围：** 仅 `docs/` 下的 .md 文档（未改任何 `src/**` 源码）

---

## 1. 缺口分析

### 1.1 既有文档盘点

| 既有文档 | 覆盖内容 | 状态 |
| --- | --- | --- |
| `src/lib/middleware/README.md` | 限流 / 爬虫 / 用户配额 / 幂等键 / 大小限制 / 超时的**英文**说明 + 组合示例 | ⚠️ **他人在制品（未提交改动），本任务未改动**；且其中「`withRequestSizeLimit` 未被 barrel 导出」的说明与当前源码**不符** |
| `docs/REQUEST_SIZE_LIMIT.md` | `withRequestSizeLimit` 参数表 + 用法 | ⚠️ **描述过时**：停留在 R289-B 修复之前，仍称「只读 `Content-Length`」「不缓冲 body」 |
| `docs/IDEMPOTENCY_KEY.md` | `withIdempotencyKey` 的**实现报告**（需求/实现/测试），偏开发者内部视角 | ⚠️ 缺「适用/不适用场景」「错误语义速查」「组合位置建议」 |
| `docs/CSP_CONFIGURATION_GUIDE.md` | `next.config.ts` 侧的**全站级** CSP 配置与实施阶段 | ⚠️ 完全没提路由级 `withCSP` |
| `docs/middleware-migration.md` | `withRequestId` 的**迁移指南** | ⚠️ 缺「使用边界」「错误语义」「组合位置」 |
| `docs/API-ENDPOINTS.md` / `docs/REST-API.md` | API 端点清单 / REST 约定 | 与中间件无关，未涉及 |

### 1.2 识别出的缺口

1. **缺统一入口**：五个路由级包装器分散在 4 份文档里，各自视角不同（实现报告 vs 迁移指南 vs 配置指南），
   开发者无法回答「该用哪个、怎么组合、错误语义是什么」。
2. **缺「不适用场景」**：所有既有文档都只讲「什么时候用」，不讲「什么时候**别**用」——
   而这恰恰是 `withTimeout`（不取消后端）、`withIdempotencyKey`（进程内缓存）、`withCSP`（只管 CSP）最容易被误用的地方。
3. **缺组合顺序建议**：既有文档各写各的，没有统一的「外层 → 内层」链路与理由。
4. **`docs/REQUEST_SIZE_LIMIT.md` 与源码不一致**（行为描述过时，见 §4）。
5. **`src/lib/middleware/README.md` 与源码不一致**（barrel 导出口径过时）——按硬约束**只报告不修改**。

### 1.3 决策

既有文档**不足以**覆盖「统一使用指南」这一诉求（尤其组合顺序与不适用场景），
因此**新建** `docs/MIDDLEWARE_WRAPPERS.md` 作为统一入口；
同时在 4 份既有文档**末尾追加**补充小节（补齐各自缺失的面向使用者的内容），不改动既有行。

---

## 2. 文档改动清单

| 文件 | 动作 | 内容 |
| --- | --- | --- |
| `docs/MIDDLEWARE_WRAPPERS.md` | **新建** | 统一指南：0 通用约定 / 1 `withRequestSizeLimit` / 2 `withRequestId` / 3 `withTimeout` / 4 `withIdempotencyKey` / 5 `withCSP` / 6 组合顺序 / 7 常见坑 / 8 相关文档 |
| `docs/REQUEST_SIZE_LIMIT.md` | 末尾追加 | 「勘误与补充（R292-C）」：以当前源码为准的行为表、与上文描述的差异、组合位置建议、导出面更正 |
| `docs/CSP_CONFIGURATION_GUIDE.md` | 末尾追加 | 「补充：路由级 CSP 包装器 `withCSP`」：何时用 `next.config.ts` vs `withCSP`、三个预设、常用选项、错误语义、常见坑 |
| `docs/IDEMPOTENCY_KEY.md` | 末尾追加 | 「补充：使用边界与组合建议」：一句话定位、适用/不适用场景、错误语义速查表、组合位置建议 |
| `docs/middleware-migration.md` | 末尾追加 | 「补充：使用边界与错误语义」：一句话定位、适用/不适用场景、参数表、错误语义表、组合位置建议 |
| `docs/reports/2026-12-19-R292-C-middleware-docs.md` | **新建** | 本报告 |

**未触碰**（按硬约束）：`src/lib/middleware/README.md`、`docs/INDEX.md`、`README.md`、`HEARTBEAT.md`、
`7zi-frontend/**`、`tmp/**`、`botmem`、任何 `src/**` 源码。
**未执行**：`git checkout` / `git reset` / `git clean` / `git add` / `git commit`。

---

## 3. 覆盖矩阵（中间件 × 文档小节）

图例：✅ = 有该小节；➖ = 不适用；— = 缺失。

| 文档小节 | `withRequestSizeLimit` | `withRequestId` | `withTimeout` | `withIdempotencyKey` | `withCSP` |
| --- | :---: | :---: | :---: | :---: | :---: |
| 一句话定位 | ✅ | ✅ | ✅ | ✅ | ✅ |
| 适用场景 | ✅ | ✅ | ✅ | ✅ | ✅ |
| **不适用场景** | ✅ | ✅ | ✅ | ✅ | ✅ |
| 可运行示例（TS） | ✅ | ✅ | ✅ | ✅ | ✅ |
| 参数表（名/类型/默认值/说明） | ✅ | ✅ | ✅ | ✅ | ✅ |
| 导出类型 / 符号表 | ✅ | ✅ | ✅ | ✅ | ✅ |
| 错误语义（异常/状态码） | ✅ 413 | ✅ 500 | ✅ 504 | ✅ 重放/透传 | ✅ 500 |
| 组合顺序建议 | ✅ | ✅ | ✅ | ✅ | ✅ |
| 常见坑 | ✅ | ✅ | ✅ | ✅ | ✅ |
| 与 Next.js `middleware.ts` 边界 | ✅ | ✅ | ✅ | ✅ | ✅ |
| handler 签名要求 | ✅ | ✅ | ✅ | ✅ | ✅ |
| 运行时环境要求 | ✅ | ✅ | ✅ | ✅ | ✅ |

补充：`withTimeout` 特别记录了 `RequestTimeoutError`（内部哨兵错误，**不逃出中间件**，被翻译为 504）；
`withRequestSizeLimit` 记录了 413 + `{ error: 'Request Entity Too Large' }`。

### 组合顺序结论（写入 §6）

```
withCSP → withRequestSizeLimit → withRequestId → withTimeout → withIdempotencyKey → 业务 handler
```

理由（逐条写入文档）：CSP 头要出现在所有响应上（含 413/500）→ 放最外层；
大小限制应最早短路（不读 body、不跑业务）→ 次外层；`withRequestId` 放中层以便给内层的 504/500
补上 `x-request-id`；超时必须包住「幂等查缓存 + 业务执行」整段 → 在幂等键之外；
幂等键放最内层（先查便宜缓存，未命中才执行业务）。

同时给出权衡：413 是否带 requestId 取决于 `withRequestId` 与 `withRequestSizeLimit` 的相对位置；
`withRequestId` / `withCSP` 会**吞异常**返回 500，需要异常冒泡时应放到内层。

---

## 4. 源码符号核对表

核对方式：对每个符号在 `src/lib/middleware/` 与 `src/middleware/` 下用
`grep -rnE "export (default )?(async )?(function|const|class|interface|type) <符号>"` 逐一核对。

### 4.1 导出函数 / 类 / 常量 / 接口 / 类型

| 符号 | 源码位置 | 存在 | 文档中的用法 |
| --- | --- | :---: | --- |
| `withTimeout` | `src/lib/middleware/with-timeout.ts` | ✅ | 导出函数 |
| `resolveTimeoutMs` | `src/lib/middleware/with-timeout.ts` | ✅ | 导出函数 |
| `RequestTimeoutError` | `src/lib/middleware/with-timeout.ts` | ✅ | 导出 class |
| `DEFAULT_TIMEOUT_MS` | `src/lib/middleware/with-timeout.ts` | ✅ | 导出 const（`30_000`） |
| `TIMEOUT_HEADER` | `src/lib/middleware/with-timeout.ts` | ✅ | 导出 const（`'X-Request-Timeout'`） |
| `TimeoutOptions` | `src/lib/middleware/with-timeout.ts` | ✅ | 导出 interface |
| `withRequestSizeLimit` | `src/lib/middleware/with-request-size-limit.ts` | ✅ | 导出函数 |
| `RequestSizeLimitOptions` | `src/lib/middleware/with-request-size-limit.ts` | ✅ | 导出 interface |
| `withRequestId` | `src/lib/middleware/with-request-id.ts` | ✅ | 导出函数 |
| `generateRequestId` | `src/lib/middleware/with-request-id.ts` | ✅ | 导出函数 |
| `getRequestId` | `src/lib/middleware/with-request-id.ts` | ✅ | 导出函数 |
| `createRequestLoggerForHandler` | `src/lib/middleware/with-request-id.ts` | ✅ | 导出函数 |
| `RequestContext` | `src/lib/middleware/with-request-id.ts` | ✅ | 导出 interface |
| `withIdempotencyKey` | `src/lib/middleware/with-idempotency-key.ts` | ✅ | 导出函数（**工厂**，返回的内部函数 `withIdempotencyKeyHandler` 未 export） |
| `IdempotencyKeyOptions` | `src/lib/middleware/with-idempotency-key.ts` | ✅ | 导出 interface |
| `IdempotencyKeyEntry` | `src/lib/middleware/with-idempotency-key.ts` | ✅ | 导出 interface（⚠️ **未被 barrel 导出**，文档中已注明只能用模块路径导入） |
| `withCSP` | `src/lib/middleware/with-csp.ts` | ✅ | 导出函数 |
| `cspPresets` | `src/lib/middleware/with-csp.ts` | ✅ | 导出 const（`{ api, page, default }`） |
| `CspOptions` | `src/lib/middleware/with-csp.ts` | ✅ | 导出 interface |
| `CspMiddlewareResult` | `src/lib/middleware/with-csp.ts` | ✅ | 导出 interface |
| `SecurityHeadersConfig` | `src/lib/middleware/security-headers.ts` | ✅ | 引用类型（`CspOptions.directives` 的类型） |
| `buildCSP` | `src/lib/middleware/security-headers.ts` | ✅ | 提及（`withCSP` 委托它拼装） |
| `getAPIRouteCSP` | `src/lib/middleware/security-headers.ts` | ✅ | 提及（`preset: 'api'` 的来源） |
| `validateCSPConfig` | `src/lib/middleware/security-headers.ts` | ✅ | 提及（校验告警来源） |
| `withRateLimit` | `src/lib/middleware/rate-limit.ts` | ✅ | 组合顺序讨论中引用 |
| `withCors` | `src/middleware/cors.ts` | ✅ | 仅在「两个 barrel」提示中提及 |
| `withCsrfProtection` | `src/lib/middleware/csrf.ts` | ✅ | 仅在「两个 barrel」提示中提及 |

### 4.2 参数名核对（options 字段，逐个在源码命中）

| 参数 | 所属中间件 | 源码命中 | 文档中的默认值 |
| --- | --- | :---: | --- |
| `timeoutMs` | `withTimeout` | ✅ | `30000`（`DEFAULT_TIMEOUT_MS = 30_000`） |
| `onTimeout` | `withTimeout` | ✅ | —（无默认） |
| `maxBytes` | `withRequestSizeLimit` | ✅ | `2 * 1024 * 1024` |
| `errorMessage` | `withRequestSizeLimit` | ✅ | `'Request Entity Too Large'` |
| `onExceed` | `withRequestSizeLimit` | ✅ | —（无默认） |
| `skipLogging` | `withRequestId` | ✅ | `false` |
| `logLevel` | `withRequestId` | ✅ | `'info'`（⚠️ 源码中该字段**未被使用**，仅类型声明存在） |
| `ttlMs` | `withIdempotencyKey` | ✅ | `86400000`（`DEFAULT_TTL_MS = 24 * 60 * 60 * 1000`） |
| `maxEntries` | `withIdempotencyKey` | ✅ | `1000`（`DEFAULT_MAX_ENTRIES = 1000`） |
| `headerName` | `withIdempotencyKey` | ✅ | `'Idempotency-Key'` |
| `keyGenerator` | `withIdempotencyKey` | ✅ | 从 `headerName` 读 |
| `onError` | `withIdempotencyKey` | ✅ | —（无默认） |
| `cache` | `withIdempotencyKey` | ✅ | 模块级共享 `Map` |
| `directives` | `withCSP` | ✅ | —（无默认） |
| `preset` | `withCSP` | ✅ | `'default'` |
| `reportOnly` | `withCSP` | ✅ | `false` |
| `nonce` | `withCSP` | ✅ | `false` |
| `nonceValue` | `withCSP` | ✅ | 自动生成（16 位） |
| `reportUri` | `withCSP` | ✅ | —（无默认） |
| `onViolation` | `withCSP` | ✅ | —（无默认） |

`RequestContext` 字段：`requestId` / `startTime` / `method` / `path` / `userAgent?` / `ip?` —— 全部在源码中存在 ✅。
`IdempotencyKeyEntry` 字段：`key` / `method` / `path` / `status` / `body` / `headers` / `createdAt` / `expiresAt` —— 全部存在 ✅。
`CspMiddlewareResult` 字段：`nonce?` / `csp` / `reportOnly` —— 全部存在 ✅。

### 4.3 响应头名核对

| 响应头 | 出处 | 源码存在 |
| --- | --- | :---: |
| `x-request-id` | `with-request-id.ts` | ✅ |
| `X-Request-Timeout` | `with-timeout.ts`（`TIMEOUT_HEADER`） | ✅ |
| `Idempotent-Replay` | `with-idempotency-key.ts`（`REPLAY_HEADER`） | ✅ |
| `Content-Security-Policy` / `Content-Security-Policy-Report-Only` | `with-csp.ts` | ✅ |
| `x-csp-nonce` | `with-csp.ts` | ✅ |
| `x-forwarded-for` / `x-real-ip` / `cf-connecting-ip` | `with-request-id.ts` | ✅ |

### 4.4 结论

**文档中出现的每一个导出函数名、导出类型名、导出常量名、参数名、响应头名，均在 `src/lib/middleware/`（或 `src/middleware/`）中真实存在。**
核对脚本与输出已在本报告中列明，结论：**0 处臆造**。

---

## 5. 校验结果

### 5.1 文档索引检查

```bash
node scripts/gen-docs-index.mjs --check
→ ✓ docs/INDEX.md 自动区块与磁盘现状一致   (exit 0)
```

> 说明：该脚本只收 **Git 已跟踪** 的 `docs/` 文件（`git ls-files --cached`）。
> 本次新增的 `docs/MIDDLEWARE_WRAPPERS.md` 尚未 `git add`（按硬约束不做提交操作），
> 因此不在自动区块内，**不会**造成漂移；`docs/INDEX.md` 也未被改动。

### 5.2 源码符号核对

见 §4 —— 全部命中，无臆造。

### 5.3 文档自检

- 五个中间件各自具备：一句话定位 / 适用场景 / **不适用场景** / 可运行 TS 示例 / 参数表 /
  导出符号表 / 错误语义表 / 组合位置 / 常见坑。
- 统一指南含「与 Next.js `middleware.ts` 边界」「handler 签名要求」「运行时环境要求」三个通用小节。
- 文档语言：正文中文，代码块与类型名英文（与仓库其它 docs 一致）。
- 未改动任何 `src/**` 源码；未改动 `src/lib/middleware/README.md`。

---

## 6. 发现的源码 / 文档不一致（**只报告，未擅自改源码**）

| # | 位置 | 不一致内容 | 处理 |
| --- | --- | --- | --- |
| 1 | `src/lib/middleware/README.md`（Installation 段） | 声称「`withRequestSizeLimit` is **not** re-exported by the `@/lib/middleware` barrel」——但 `src/lib/middleware/index.ts:129-130` 明确 `export { withRequestSizeLimit } from './with-request-size-limit'` 与 `export type { RequestSizeLimitOptions }`。README 的说法**已过时** | 他人在制品（未提交改动），按硬约束**未修改**；已在 `docs/REQUEST_SIZE_LIMIT.md` 的追加小节中注明该差异 |
| 2 | `src/lib/middleware/README.md`（Features 第 5/6 节） | 大小限制与超时的描述整体**已过时**：仍称大小限制「只信任 content-length」；`docs/REQUEST_SIZE_LIMIT.md` 原「Behavior」「Notes」两节同样过时（与 R289-B 修复后的源码冲突） | 已在 `docs/REQUEST_SIZE_LIMIT.md` 末尾追加勘误小节（不改动既有行） |
| 3 | `src/lib/middleware/with-request-id.ts` | `options.logLevel` 在类型中声明但**实现未读取**（`const { skipLogging = false } = options \|\| {}`），文档中如实标注为「当前实现未使用该值」 | 仅文档标注，**未改源码** |
| 4 | `src/lib/middleware/with-request-id.ts` | 该中间件**吞掉 handler 异常**并返回 500，与 `withTimeout`（异常原样抛出）语义不同；组合顺序对二者有依赖 | 已在统一指南 §6.2「需要权衡的地方」中显式说明 |
| 5 | `src/lib/middleware/with-csp.ts` | `CspMiddlewareResult` 类型已导出，但 `withCSP` 实际返回 `NextResponse`（nonce 通过 `x-csp-nonce` 头 / `_cspNonce` 属性暴露），类型与运行时返回值**不对齐** | 已在统一指南 §5.2 用「注」说明；**未改源码** |
| 6 | `src/lib/middleware/with-csp.ts` | nonce 生成依赖 `Buffer`（`Buffer.from(crypto.randomUUID())`），Edge 运行时不可用；`withCSP` 未做运行时检查 | 已在统一指南「运行时环境要求」与「常见坑」中标注需 `export const runtime = 'nodejs'`；**未改源码** |
| 7 | `src/lib/middleware/with-idempotency-key.ts` | 幂等缓存是**进程内 `Map`**，多副本部署下不共享，与「幂等」语义存在部署前提 | 已在「不适用场景」中明确写出 |
| 8 | `src/lib/middleware/with-idempotency-key.ts` | `IdempotencyKeyEntry` 类型**未**被 `src/lib/middleware/index.ts` barrel 导出（barrel 只导出 `withIdempotencyKey` 与 `IdempotencyKeyOptions`） | 已在统一指南 §0.4 加注说明（未改源码） |

---

## 7. 校验清单

- [x] 只改 `docs/` 下 .md（+ 新建报告）
- [x] 未改任何 `src/**` 源码
- [x] 未改 `src/lib/middleware/README.md`
- [x] 未触碰 `docs/INDEX.md` / `README.md` / `HEARTBEAT.md` / `7zi-frontend/**` / `tmp/**` / `botmem`
- [x] 未执行 `git checkout --` / `git reset` / `git clean` / `git add` / `git commit`
- [x] 每个导出符号 / 参数名 / 类型名均已 grep 核对（§4）
- [x] `node scripts/gen-docs-index.mjs --check` 通过
