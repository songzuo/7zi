# R289-A 报告 — 请求超时中间件 `withTimeout`

- **任务书**：`DEV_TASKS_20261219_1013_R289.md` → 任务 A
- **执行路**：R289-A（与 B 路 `with-request-size-limit.ts`、C 路 docs 文件集互不重叠）
- **日期**：2026-12-19
- **提交状态**：**未执行任何 git 写操作**（不 add / commit / stash），由主管统一收口

---

## 1. 功能说明

新增 Node 侧路由包装器 `withTimeout(handler, options)`，为任意 Next.js API route handler
加上「硬超时」保护：

| 场景 | 行为 |
| --- | --- |
| handler 在超时窗口内返回 | **原样透传**其响应（同一个响应实例，不加任何额外响应头） |
| handler 超过超时窗口仍未 settle | 返回 **504 Gateway Timeout**，body `{ error: 'Request Timeout' }`，并带响应头 `X-Request-Timeout: true` |
| handler 抛错（同步或异步） | 错误**照常向外抛出**，绝不吞掉；计时器同样被清理 |
| 未配置 / 非法 `timeoutMs` | 回落到默认 **30000ms** |

### 关键设计点

1. **计时器必然清理**：`try / catch / finally` 结构，`finally` 分支无条件 `clearTimeout(timer)`
   （并在清理后置 `timer = undefined`）。正常完成、handler 抛错、超时三条路径全部覆盖，
   因此不会残留悬挂定时器 → 不会导致 vitest 挂起 / Node 进程不退出。
   测试用 `vi.getTimerCount()` 断言计时器数量归零。
2. **不吞错误**：`Promise.race` 的失败分支只对内部哨兵错误 `RequestTimeoutError` 做特判，
   其余任何错误原样 `throw`。
3. **迟到的 handler 结果被安全丢弃**：超时后 handler 才 settle 时，其 rejection 已被
   提前挂上的 no-op `.catch()` 吞掉，不会产生 Node 的 unhandled rejection 噪音。
4. **`onTimeout` 钩子异常不影响响应**：钩子调用包在 `try/catch` 中，
   即便钩子抛错也照常产出 504。
5. **`timeoutMs` 归一化**：`0`、负数、`NaN`、`Infinity` 一律视为「未配置」→ 使用默认值
   （`timeoutMs=0` **不会**导致立即超时）。归一化逻辑抽成公开函数 `resolveTimeoutMs`，
   便于测试直接断言。
6. **不改 handler 签名**：不使用 `AbortSignal`，不修改 `(req: NextRequest) => Promise<NextResponse>`
   的契约，仅做「计时 + 响应」，对既有 handler 零侵入。

---

## 2. API 签名

### 主入口

```ts
export function withTimeout(
  handler: (req: NextRequest) => Promise<NextResponse>,
  options?: TimeoutOptions
): (req: NextRequest) => Promise<NextResponse>
```

### 选项类型

```ts
export interface TimeoutOptions {
  /** 超时毫秒数。默认 30000。0 / 负数 / NaN / Infinity 视作未配置 → 使用默认值。 */
  timeoutMs?: number
  /** 超时钩子，收到原始请求。钩子抛错被吞掉，不影响 504 响应。 */
  onTimeout?: (req: NextRequest) => void
}
```

### 其它导出

| 导出 | 类型 | 说明 |
| --- | --- | --- |
| `withTimeout` | function | 主包装器（同时是 default 导出） |
| `TimeoutOptions` | interface | 选项类型 |
| `resolveTimeoutMs(timeoutMs?: number): number` | function | 超时归一化（`0/负数/NaN/Infinity` → `30000`） |
| `DEFAULT_TIMEOUT_MS` | `30000` | 默认超时常量 |
| `TIMEOUT_HEADER` | `'X-Request-Timeout'` | 超时标记头名称常量 |
| `RequestTimeoutError` | class | 内部哨兵错误（`timeoutMs` 字段）；不会逃逸出中间件 |

### 用法示例

```ts
import { withTimeout } from '@/lib/middleware/with-timeout'

export const POST = withTimeout(
  async (request) => {
    const data = await slowWork()
    return NextResponse.json({ data })
  },
  {
    timeoutMs: 5000,
    onTimeout: (req) => console.warn('[timeout]', req.url),
  }
)
```

### barrel 接入

`src/lib/middleware/index.ts` **仅在文件末尾追加**导出块（既有行未改动，diff 为纯追加）：

```ts
// ============================================
// Request Timeout
// ============================================
export {
  withTimeout,
  resolveTimeoutMs,
  RequestTimeoutError,
  DEFAULT_TIMEOUT_MS,
  TIMEOUT_HEADER,
  type TimeoutOptions,
} from './with-timeout'
```

---

## 3. 改动文件清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `src/lib/middleware/with-timeout.ts` | **新建** | 中间件实现 |
| `src/lib/middleware/__tests__/with-timeout.test.ts` | **新建** | 单元测试（22 条） |
| `src/lib/middleware/index.ts` | **追加** | 仅在末尾追加导出块（`diff` 验证为纯追加 12 行） |

未触碰任何其它文件（未动 `src/lib/security/**`、`src/lib/tenant/**`、`README.md`、
`docs/INDEX.md`、`HEARTBEAT.md`、`tmp`、`7zi-frontend/**`，以及 `git status` 中已有的
他人在制品文件；未修改 `with-idempotency-key.ts` / `with-request-size-limit.ts`）。

---

## 4. 测试清单与结果

文件：`src/lib/middleware/__tests__/with-timeout.test.ts`
全部使用 `vi.useFakeTimers()` 驱动超时，`vi.useRealTimers()` 收尾。

| # | 用例 | 覆盖点 | 结果 |
| --- | --- | --- | --- |
| 1 | passes through the handler response unchanged | 正常透传（状态码/body 一致） | ✅ |
| 2 | does not add the timeout header to a successful response | 成功响应不附加 `X-Request-Timeout` | ✅ |
| 3 | returns 504 when the handler does not settle in time | 超时 → 504 | ✅ |
| 4 | returns the Request Timeout body on timeout | body = `{ error: 'Request Timeout' }` | ✅ |
| 5 | adds the X-Request-Timeout header on timeout | 超时头存在且为 `'true'` | ✅ |
| 6 | calls the onTimeout hook with the request | 钩子被调用且收到原始 request | ✅ |
| 7 | does not call the onTimeout hook for a fast request | 未超时不调钩子 | ✅ |
| 8 | rethrows handler errors instead of swallowing them | 异步错误不被吞 | ✅ |
| 9 | rethrows synchronous handler errors | 同步错误不被吞 | ✅ |
| 10 | clears the timer when the handler throws | 抛错时计时器清理（`getTimerCount()===0`） | ✅ |
| 11 | clears the timer when the handler completes normally | 正常完成时计时器清理 | ✅ |
| 12 | clears the timer after a timeout response | 超时后计时器清理 | ✅ |
| 13 | honours a custom timeoutMs | 自定义 timeoutMs 生效 | ✅ |
| 14 | uses a 30s default timeout | 默认 30000ms | ✅ |
| 15 | treats timeoutMs=0 as the default timeout | `0/负数/NaN/Infinity` → 默认 | ✅ |
| 16 | does not time out immediately when timeoutMs is 0 | `timeoutMs=0` 运行时行为 | ✅ |
| 17 | keeps concurrent requests isolated from each other | 并发互不影响（快 200 / 慢 504） | ✅ |
| 18 | lets a delayed handler complete within the timeout window | 窗口内延迟完成 → 正常透传 | ✅ |
| 19 | ignores a late handler settlement after a timeout | 超时后迟到结果被丢弃 | ✅ |
| 20 | still returns 504 when the onTimeout hook throws | 钩子抛错不影响 504 | ✅ |
| 21 | exposes a RequestTimeoutError with the elapsed timeout | 哨兵错误形状 | ✅ |
| 22 | supports different timeoutMs per wrapper | 不同包装器不同超时互不干扰 | ✅ |

### 测试执行结果

```
$ npx vitest run src/lib/middleware/__tests__/with-timeout.test.ts

 ✓ src/lib/middleware/__tests__/with-timeout.test.ts (22 tests) 155ms
 Test Files  1 passed (1)
      Tests  22 passed (22)
```

**用例数：22 条（要求 ≥ 12），全部通过。**

### 回归（中间件域全量）

```
$ npx vitest run src/lib/middleware/__tests__

 Test Files  25 passed (25)
      Tests  968 passed (968)
```

中间件域无回归。

---

## 5. 类型检查（tsc）

```
$ npx tsc --noEmit -p tsconfig.json
（无输出）
TSC_EXIT=0
```

**整个项目 0 错误**（含新增的 `with-timeout.ts` 及其测试文件），基线保持干净。

---

## 6. Lint（eslint）

```
$ npx eslint src/lib/middleware/with-timeout.ts src/lib/middleware/__tests__/with-timeout.test.ts
/root/.openclaw/workspace/src/lib/middleware/__tests__/with-timeout.test.ts
  0:0  warning  File ignored because of a matching ignore pattern.

✖ 1 problem (0 errors, 1 warning)
ESLINT_EXIT=0
```

**0 error。** 唯一那条 warning 来自仓库 eslint 配置把 `**/*.test.ts` / `__tests__/**`
列入 ignore（`eslint.config.mjs` 内的既有规则，非本次改动引入）。
为确保测试文件本身也干净，额外用 `--no-ignore` 单独跑了一遍：

```
$ npx eslint --no-ignore src/lib/middleware/__tests__/with-timeout.test.ts
（无输出）
EXIT=0
```

即：**两个文件均 0 error、0 warning（`--no-ignore` 下测试文件也完全干净）。**

---

## 7. 遗留问题 / 注意事项

1. **未提交 git**：按任务书要求，三路并行不各自 `git commit`，本路**未执行任何 git 写操作**，
   请主管收口时把以下三个文件并入 `feat(middleware): ... (R289-A)` 提交：
   - `src/lib/middleware/with-timeout.ts`
   - `src/lib/middleware/__tests__/with-timeout.test.ts`
   - `src/lib/middleware/index.ts`（追加块）
2. **barrel 只接了 `@/lib/middleware`**：`src/middleware/index.ts`（全局 barrel）**未改动**
   —— 任务书给 A 路的可改文件清单里只有 `src/lib/middleware/index.ts`。
   若 C 路文档希望 `@/middleware` 也能直接 import `withTimeout`，需要主管另行授权
   （`src/middleware/index.ts` 属于全局 barrel，R289 三路任务书均未列入可改范围，
   且 T1000 守卫对该 barrel 有导出面断言，改动需谨慎）。
3. **不覆盖 `AbortSignal` 取消**：按任务书 A-1 的保守口径实现 —— 只做「计时 + 返回 504」，
   **不**向 handler 注入 signal，**不**中断 handler 正在进行的 I/O。
   超时后 handler 若继续跑完，其结果被丢弃（不产生 unhandled rejection）。
   若后续需要「真正的取消」，需扩展 handler 签名（如 `(req, signal)`），属于破坏性变更，
   建议单独立项。
4. **文档**：`src/lib/middleware/README.md` 的「请求超时」章节由 **C 路**撰写，
   本路未触碰该文件（避免文件集冲突）。
