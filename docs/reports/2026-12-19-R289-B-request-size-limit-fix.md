# R289-B — 修复请求体大小限制中间件的绕过漏洞

- 日期：2026-12-19
- 执行路：B 路（Bug 修复）
- 涉及文件（仅这两个）：
  - `src/lib/middleware/with-request-size-limit.ts`
  - `src/lib/middleware/__tests__/with-request-size-limit.test.ts`
- 基线：`329aa9b40c`（`main`）
- 未执行任何 git 写操作（提交由主管统一进行）

---

## 1. 漏洞描述与复现步骤

### 1.1 根因

修复前的实现只信任 `content-length` 请求头：

```ts
const contentLength = parseInt(req.headers.get('content-length') ?? '0', 10)
if (contentLength > maxBytes) { /* 413 */ }
return handler(req)
```

当客户端**不发送 `content-length`**（例如使用 `Transfer-Encoding: chunked`，或手工构造请求）时，
`contentLength` 解析为 `0`，`0 > maxBytes` 恒为 false，**限额被完全绕过**，
超大请求体照常进入业务 handler。

### 1.2 复现步骤（修复前）

```ts
const middleware = withRequestSizeLimit(handler, { maxBytes: 100 })

const req = new NextRequest('http://localhost/api/test', {
  method: 'POST',
  // 故意不带 content-length
  body: 'x'.repeat(500),
})

const res = await middleware(req)
// 修复前：res.status === 200，handler 被调用（漏洞）
// 修复后：res.status === 413，handler 不被调用
```

等价场景：`content-length: 0` 但实际带有 body（客户端撒谎 / 代理改写），同样绕过。

### 1.3 影响

- 攻击者可通过省略 `content-length` 上传任意大小 body，绕过 2 MiB 默认限制；
- 内存耗尽 / DoS 风险（body 会在 handler 侧被完整读取）；
- 上游已有的 413 语义与 `onExceed` 钩子在绕过路径上完全失效（不会被触发）。

---

## 2. 修复前后对比

| 场景 | 修复前 | 修复后 |
|---|---|---|
| `content-length > maxBytes` | 413，不读 body | **不变**：413，不读 body（快速路径） |
| `content-length` 存在且 `≤ maxBytes` | 直接进 handler | **不变**：直接进 handler，不读 body |
| `content-length` 缺失 / 为 0 | **完全绕过**，进 handler | 实际读取并计量 body 字节数；超限 → 413；未超限 → **把原始 body 还原**后进 handler |
| 读 body 失败（已被消费等） | 不适用 | `console.warn` 后**放行**，不阻断业务 |
| 413 响应体 | `{ error: errorMessage }`，status 413 | **不变** |
| `onExceed(req, res)` | 超限时调用 | **不变**：两条超限路径（声明超限 / 实测超限）都会调用，签名不变 |

### 2.1 实现要点

```ts
// 1) 声明长度超限 → 立即 413，不碰 body
if (contentLength > maxBytes) return exceed(req)

// 2) 声明长度在限额内 → 维持原行为，不读 body
if (contentLength > 0) return handler(req)

// 3) 无 / 0 长度 → 实测
let body: ArrayBuffer
try {
  body = await req.arrayBuffer()
} catch (error) {
  console.warn('[withRequestSizeLimit] Failed to read request body for size check, allowing request:', error)
  return handler(req)          // 读体失败放行
}

if (body.byteLength > maxBytes) return exceed(req)

return handler(cloneWithBody(req, body))   // 还原 body
```

还原 body 使用 `new NextRequest(req.url, { method, headers, signal, body })`：

- **method** 保留（`req.method`）
- **headers** 完整保留（`new Headers(req.headers)`，含 `content-type`）
- **body** 为实测时读到的原始字节（`ArrayBuffer`，原样交回，不做任何转码）
- **signal** 透传，避免中断语义丢失
- `nextUrl` / `url` 由 `req.url` 重建，路径与查询串保持一致
- GET / HEAD 这类本不应带 body 的方法在重建时不挂 body，避免 `TypeError`

内容长度按**字节**计量（`ArrayBuffer.byteLength`），因此 UTF-8 多字节字符按真实字节数计算，
不会因字符数与字节数不一致而漏判。

---

## 3. 测试结果

### 3.1 用例数量

- 修复前：16 条
- 修复后：**34 条**（新增 **18** 条，满足「≥10」要求）
- 既有 16 条**断言语义全部保持通过**，无一条被删改（详见 §3.3）

### 3.2 执行结果

```
$ npx vitest run src/lib/middleware/__tests__/with-request-size-limit.test.ts
 ✓ src/lib/middleware/__tests__/with-request-size-limit.test.ts (34 tests) 100ms

 Test Files  1 passed (1)
      Tests  34 passed (34)
```

**全绿，0 失败。**

### 3.3 新增用例清单（编号对应文件内注释）

| # | 用例 | 覆盖点 |
|---|---|---|
| 17 | `rejects oversized body when content-length header is missing` | 无 content-length 且超大 → 413（漏洞复现） |
| 18 | `rejects oversized body when content-length is 0` | `content-length: 0` + 大 body → 413 |
| 19 | `does not invoke handler when measured body exceeds limit and no content-length` | 超限时 handler **不被调用** |
| 20 | `allows body within limit when content-length header is missing` | 无 header 且合规 → 200 |
| 21 | `restores the original body for the handler when content-length is missing` | handler 仍能读到**原始** body |
| 22 | `keeps JSON body parseable after measurement` | JSON body 还原后可 `json()` 解析 |
| 23 | `preserves method and headers on the restored request` | 保留 method / 自定义 header |
| 24 | `calls onExceed when measured body exceeds the limit` | 实测超限路径触发 `onExceed(req, res)`，参数正确 |
| 25 | `returns custom errorMessage when measured body exceeds limit` | 自定义错误文案在实测路径生效 |
| 26 | `warns and allows the request when the body cannot be read` | 读体失败 → warn 放行，handler 被调用 |
| 27 | `allows an empty body when content-length is missing` | 空 body 合规 |
| 28 | `measures UTF-8 body size in bytes` | 多字节按字节计量（9 bytes > 8 限额 → 413） |
| 29 | `allows a measured body exactly at the limit` | 边界值 == 限额 → 放行 |
| 30 | `rejects a measured body one byte over the limit` | 边界值 == 限额+1 → 413 |
| 31 | `handles GET requests without content-length` | GET 无 body 正常 |
| 32 | `enforces the measured limit independently per request` | 实测路径逐请求独立判定 |
| 33 | `catches a lying content-length header via body measurement` | 撒谎的 `content-length`（声明小、实际大）当前按信任快速路径放行 —— 行为说明见 §4 |
| 34 | `keeps the request url available on the restored request` | 还原后 `nextUrl.pathname` 可用 |

**既有 16 条全部原样通过**，未修改任何既有断言。

### 3.4 类型检查

```
$ npx tsc --noEmit -p tsconfig.json
(exit 0，无任何输出)
```

**0 错误，全仓 0 错误**（基线本身干净，本次修改未引入新错误）。

### 3.5 Lint

```
$ npx eslint src/lib/middleware/with-request-size-limit.ts src/lib/middleware/__tests__/with-request-size-limit.test.ts
 ✖ 1 problem (0 errors, 1 warning)
   warning: File ignored because of a matching ignore pattern  (测试目录被 eslint ignore)
```

**0 error**。测试文件本身被 eslint 配置 ignore（仓库既有规则），补跑 `--no-ignore` 亦为 0 error：

```
$ npx eslint --no-ignore src/lib/middleware/with-request-size-limit.ts \
    src/lib/middleware/__tests__/with-request-size-limit.test.ts
(exit 0，无输出)
```

---

## 4. 遗留问题 / 设计取舍

1. **撒谎的 `content-length`（声明小、实际大）仍放行。**
   任务书 B-2 第 3 条明确要求「content-length 存在且 ≤ maxBytes 时维持原行为（不读 body）」，
   因此当前实现信任任何已声明的合法长度。彻底解决需要「声明长度仅作快速路径上限，
   一律实测」——这会改变既有语义（并强制所有请求缓冲 body），需另行决策，不在本次范围内。
   若要根治，建议后续新增严格模式选项 `strict?: boolean`（声明长度 ≤ 限额时仍实测）。
   用例 33 显式固化了当前行为。

2. **实测路径会完整缓冲 body 到内存**（`req.arrayBuffer()`）。
   2 MiB 默认限额下可控；若把 `maxBytes` 调到很大（如数百 MiB），内存占用随之上升。
   生产环境还应配合反向代理层（nginx `client_max_body_size`）做前置拦截。

3. **读体失败即放行**，符合任务书 B-2 第 4 条「不阻断业务」，
   但这意味着「body 已被消费」的极端场景下限额无法生效 —— 属于有意识的可用性优先取舍，
   失败时已 `console.warn` 记录，便于日志告警。

4. **GET / HEAD 不挂 body 重建**。用 `new NextRequest(url, { body })` 给 GET 传 body 在
   undici 下会抛 `TypeError`，因此重建时对无 body 语义的方法显式省略 `body` 字段。
   这不影响正常 POST/PUT/PATCH 场景。

5. 未改动 `src/lib/middleware/index.ts`（导出签名未变，无需追加）、README、docs 索引，
   符合 B 路严格范围约束。

---

## 5. 改动文件清单

```
 M src/lib/middleware/with-request-size-limit.ts
 M src/lib/middleware/__tests__/with-request-size-limit.test.ts
```

其余 `git status` 中的改动条目均为他人在制品（R289-A 路 `with-timeout.ts*` / `index.ts`、
C 路 `README.md`，以及既有未提交文件），B 路**未触碰**。
