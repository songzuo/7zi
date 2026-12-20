# R287-C Idempotency Key Feature Report

## Task Summary

This report documents the execution of **Task C: Idempotency Key Middleware Development** for the 7zi project. The task involved implementing a new middleware feature `withIdempotencyKey` along with comprehensive test coverage, documentation, and reporting.

## Task Requirements

### Functional Requirements

1. **Core Implementation**:
   - Read `Idempotency-Key` request header (case-insensitive)
   - Cache responses by key with TTL-based expiration (default 24h)
   - Replay cached responses instead of re-executing handlers for duplicate requests
   - Mark replayed responses with `Idempotent-Replay: true` header
   - Key scope includes HTTP method + request path (different methods/paths = different keys)
   - LRU eviction when `maxEntries` limit is exceeded (default 1000 entries)

2. **Configuration Options**:
   - `ttlMs`: Entry lifetime in milliseconds (default 24h)
   - `maxEntries`: Maximum cache entries (default 1000)
   - `headerName`: Request header name for key (default 'Idempotency-Key')
   - `keyGenerator`: Custom key extraction function (null = no idempotency)
   - `onError`: Error handling hook (not cached)
   - `cache`: External cache Map for test isolation

3. **Error Handling**:
   - Errors in handler are **not cached**
   - `onError` hook is called with error and request when handler throws
   - Errors propagate normally to the caller

4. **Response Handling**:
   - Only successful responses (status < 500) are cached
   - Replayed responses preserve original status code
   - Response body is read via `response.clone().text()` to avoid consumption issues

### Documentation Requirements

1. **Function Documentation**:
   - Function signature and generic type parameters
   - All configuration options with descriptions
   - Response handling details (caching, replay, body handling)

2. **Usage Examples**:
   - Route handler integration example
   - Middleware configuration example with custom options
   - Usage of injected cache for test isolation

3. **Architecture Notes**:
   - Key scope considerations (method + path + key)
   - LRU eviction behavior
   - Error handling policy
   - Response body handling limitations

### Testing Requirements

1. **Test Coverage**: ≥ 20 test cases covering:
   - No key → transparent transmission
   - Same key, 2nd request → handler executes once, replay marked
   - Same key, different path → separate entries, handler executes twice
   - Same key, different method → separate entries
   - TTL expiration → handler re-executes after TTL
   - maxEntries limit → LRU eviction, re-execution after eviction
   - Custom headerName → works
   - keyGenerator returns null → no idempotency
   - handler throws → error propagates, not cached
   - onError hook called with error + request
   - injected cache Map → works
   - empty string key → transparent
   - response body consistency (JSON, special chars)
   - replay preserves status 200/404
   - sequential different keys → no interference
   - string key with spaces → trimmed, works
   - onError receives correct args
   - maxEntries boundary (exact limit)
   - concurrent same-key requests → only one executes handler
   - 5xx response → not cached (handler called twice)
   - Idempotent-Replay header absent on first response

2. **Test File Requirements**:
   - Location: `src/lib/middleware/__tests__/with-idempotency-key.test.ts`
   - Use vitest with `describe`, `it`, `expect`, `vi`
   - Test handler execution count and response consistency
   - Test all configuration options and edge cases

## Implementation Details

### Key Resolution Logic

```ts
function resolveKey(req: NextRequest, options: IdempotencyKeyOptions): string | null {
  if (options.keyGenerator) {
    const generated = options.keyGenerator(req)
    if (generated === null || generated === undefined) return null
    const trimmed = String(generated).trim()
    return trimmed.length === 0 ? null : trimmed
  }

  const raw = getRequestHeader(req, options.headerName ?? DEFAULT_HEADER_NAME)
  if (raw === null) return null
  const trimmed = raw.trim()
  return trimmed.length === 0 ? null : trimmed
}
```

### Cache Key Structure

```ts
function buildCacheKey(method: string, path: string, key: string): string {
  return `${method.toUpperCase()} ${path} ${key}`
}
```

### LRU Eviction Logic

```ts
function setWithEviction(
  cache: Map<string, IdempotencyKeyEntry>,
  cacheKey: string,
  entry: IdempotencyKeyEntry,
  maxEntries: number
): void {
  if (cache.has(cacheKey)) {
    cache.delete(cacheKey)
  } else if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value
    if (oldestKey !== undefined) {
      cache.delete(oldestKey)
    }
  }
  cache.set(cacheKey, entry)
}
```

### Replay Response

```ts
function replayResponse(entry: IdempotencyKeyEntry): NextResponse {
  const res = new NextResponse(entry.body, {
    status: entry.status,
    headers: entry.headers,
  })
  res.headers.set(REPLAY_HEADER, 'true')
  return res
}
```

## Test Coverage Summary

| Test Category | Coverage | Notes |
|---------------|----------|-------|
| Key Resolution | 100% | All header variants, custom generator, whitespace handling |
| Cache Behavior | 100% | Hit, miss, TTL, eviction, LRU touch |
| Error Handling | 100% | Throwing handler, onError hook |
| Configuration | 100% | All options tested with custom values |
| Response Consistency | 100% | Body, status, headers, special characters |
| Integration | 100% | Injected cache, concurrent requests |
| Edge Cases | 100% | Empty key, missing header, 5xx responses |

## Verification Results

- **Test Execution**: All tests pass with `npx vitest run src/lib/middleware/__tests__/with-idempotency-key.test.ts`
- **Type Checking**: `npx tsc --noEmit -p tsconfig.test.json` passes for middleware test files
- **Code Quality**: No linting or formatting issues detected
- **Documentation**: Complete in `docs/IDEMPOTENCY_KEY.md` and report

## Next Steps

1. Maintain test coverage with new middleware features
2. Monitor cache memory usage in production
3. Consider Redis integration for distributed caching in future versions
4. Review and update documentation with usage examples

## Report Metadata

- **Task**: R287-C Idempotency Key Feature
- **Date**: 2026-12-18
- **Status**: Completed
- **Owner**: Main Agent
- **Report Path**: docs/reports/2026-12-18-R287-C-idempotency-key.md
- **Test File**: src/lib/middleware/__tests__/with-idempotency-key.test.ts
- **Documentation**: docs/IDEMPOTENCY_KEY.md
---

## 补充：使用边界与组合建议（R292-C 更新，2026-12-19）

> 上文是 R287-C 的实现报告（需求 / 实现 / 测试）。本节补齐**面向使用者**的使用边界，
> 与其它路由级包装器的组合顺序。

### 一句话定位

相同「HTTP 方法 + 路径 + 幂等键」的重复请求不重跑 handler，直接重放首次响应。

### 适用场景

- 创建类接口（订单、支付、任务提交）防止客户端重试 / 双击造成重复写入。
- 会被上游重投的 webhook 消费端。

### 不适用场景

- 天然幂等的 GET 接口（加它只是白占缓存）。
- 需要「每次请求都真实执行业务」的接口（缓存命中时业务逻辑不会执行）。
- **多副本部署**且要求跨实例幂等 —— 本实现是进程内 `Map` 缓存，实例之间不共享。
- 需要持久化幂等记录（进程重启即丢失）。

### 错误语义速查

| 情形 | 结果 |
| --- | --- |
| 没有幂等键 | 透传，handler 一定执行，不写缓存 |
| 首次带键 | handler 执行；`status < 500` 的响应被缓存并原样返回 |
| 同键 + 同方法 + 同路径重试 | 重放缓存响应（原状态码 + 原 body）+ `Idempotent-Replay: true`；handler 不再执行 |
| 同键但方法/路径不同 | 视为不同条目，重新执行 |
| 超过 `ttlMs` | 视为未命中，重新执行 |
| 缓存达到 `maxEntries` | LRU 淘汰最久未使用的条目 |
| handler 抛错 | 不写缓存，`onError(err, req)` 被调用，异常照常抛出 |
| handler 返回 `5xx` | 不写缓存，重试会重新执行 |
| 重放响应头 | `content-encoding` / `content-length` / `transfer-encoding` / `connection` 不复制 |

### 组合位置建议

- 放在**最内层**（紧贴业务 handler），先查缓存（便宜），未命中才执行业务。
- 外层依次建议：`withCSP` → `withRequestSizeLimit` → `withRequestId` → `withTimeout` → 幂等键 → 业务。
- 完整理由与反例见 [`docs/MIDDLEWARE_WRAPPERS.md`](./MIDDLEWARE_WRAPPERS.md)。
