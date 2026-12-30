# R353-B 修复报告：HotDataCache 缓存键失效正则错误 / 正则注入 / 定时器泄漏

- 任务：R353-B（仅修复 `7zi-frontend/src/lib/cache/hot-data-cache.ts` 的 3 个已确认缺陷）
- 日期：2026-12-29
- 未执行任何 git add / commit / reset / checkout / clean

## 变更文件清单

| 文件 | 变更 |
| --- | --- |
| `7zi-frontend/src/lib/cache/hot-data-cache.ts` | 修改（缺陷 1/2/3 修复） |
| `7zi-frontend/src/lib/cache/__tests__/hot-data-cache.test.ts` | 新增（vitest 单测，24 例） |
| `7zi-frontend/src/lib/cache/__tests__/R353-B-REPORT.md` | 新增（本报告） |

未改动任何其它生产文件；`src/app/api/rooms/**`、`src/app/api/notifications/**` 中 `vi.mock('@/lib/cache')` 的 mock 形状未受影响（`createHotDataCache` 仍返回同一对象）。

---

## 缺陷 1：缓存键失效正则错误（deleteByUser / deleteByEndpoint 恒失效）

### 根因

`generateKey()` 生成的键固定为段序列：

```
tenant:T|user:U|endpoint:E|params:k=v|v:1
```

即 `user` / `endpoint` 段的后面**必定还跟着别的段**（`params` / `v` / 或段尾），因此原实现：

```ts
deleteByUser(userId)     => new RegExp(`\\|user:${userId}\\|`)
deleteByEndpoint(endpoint)=> new RegExp(`\\|endpoint:${endpoint}\\|`)
```

要求的模式是 `|user:U|`，但真实键里 `user:U` 后面跟的是 `|endpoint:...` 而非 `|`（当 user 段位于倒数第二段且后面是 `params:`/`v:` 时同样匹配不上），**任何真实生成的键都匹配不到**。两个方法恒返回 0，属于「静默失效的死方法」——调用方（如 `/api/performance/cache` 的 DELETE）会收到 `deletedCount: 0` 却毫无报错。

只有 `deleteByTenant()` 的 `^tenant:T\|` 是正确的（`tenant` 段固定在首位）。

### 修复方式

改为**按段解析、逐段精确比较**，不再依赖「段值两侧都有分隔符」这一脆弱假设：

- 新增模块级常量 `CACHE_KEY_SEGMENT_NAMES = ['tenant','user','endpoint','params','v']`（与 `generateKey()` 的固定段序一致）。
- 新增 `findNextSegmentStart(key, fromIndex, allowedNames)`：从当前位置向后扫描 `|`，仅当 `|` 之后紧跟**白名单段名 + ':'** 时才认定为段边界；`allowedNames` 只包含「当前段之后」可能出现的段名，因此 params 的 JSON 值里出现的 `|`、`user:` 等文本不会破坏段边界判定。
- 新增 `parseCacheKeySegments(key)`：返回 `Partial<Record<'tenant'|'user'|'endpoint'|'params'|'v', string>>`。
- 新增私有方法 `deleteBySegment(segmentName, segmentValue)`：遍历 `storage.keys()`，逐段比较，相等则 `storage.delete(key)` + `stats.delete(key)` 并计数。
- `deleteByTenant` / `deleteByUser` / `deleteByEndpoint` 三个公开方法统一改为调用 `deleteBySegment`。

结果：`deleteByUser('U1')` / `deleteByEndpoint('/api/rooms')` 现在对真实生成的键真正生效（删除数 > 0），`deleteByTenant` 行为不回退（仍只影响目标租户）。

## 缺陷 2：正则注入 / 转义缺失

### 根因

原实现把 `tenantId` / `userId` / `endpoint` **原样拼进 `new RegExp(...)`**：

```ts
new RegExp(`^tenant:${tenantId}\\|`)
```

- `tenantId = "a.b"` 会被当作「任意字符」，导致 `axb` 等无关租户被误删；
- `userId = "x+y"`、`"p(q)"` 等含 `+ ( )` 的值会让正则语义完全跑偏，甚至在非法模式下直接抛 `SyntaxError`；
- 含 `|` 的值还会直接破坏模式本身。

### 修复方式

1. 段匹配整体改为**按段解析 + 字符串全等比较**（见缺陷 1），从根上不再有「拼进正则」的行为 → 元字符天然免疫，不会误匹配、不会抛错。
2. 仍然**保留并导出** `escapeRegExp(input)`（`export function escapeRegExp`），作为工具函数供需要自行拼接 `RegExp` 的调用方（例如 `/api/performance/cache` 的 `pattern` 查询参数）安全转义使用，避免仓内其它地方重复造轮子或再犯同类问题。

注：`src/lib/cache/index.ts` 用的是 `export * from './hot-data-cache'`，故 `escapeRegExp` 自动从 `@/lib/cache` 导出。

## 缺陷 3：定时器泄漏

### 根因

构造函数里：

```ts
setInterval(() => this.cleanup(), 60000) // 每分钟清理一次
```

- 句柄未被保存 → 无法清理；
- 未 `unref()` → 在 Node / Next 服务端下该 interval 会**阻止进程自然退出**；
- 无 `destroy()` → 测试用例无法回收，vitest 进程会挂起。

### 修复方式

- 新增私有字段 `private cleanupTimer: ReturnType<typeof setInterval> | null = null`；
- 构造时保存句柄，并做**安全降级**的 `unref()`：

  ```ts
  this.cleanupTimer = setInterval(() => this.cleanup(), 60000)
  const timer = this.cleanupTimer as unknown as { unref?: () => void }
  if (typeof timer?.unref === 'function') timer.unref()
  ```

  浏览器 / jsdom 环境没有 `unref`，通过 `typeof` 判断跳过，不会抛错。
- 新增公开方法 `destroy(): void`：`clearInterval` 清理定时器 + `clear()` 清空缓存与统计；可重复调用（幂等，不抛错）。未删除任何既有公开 API。

## 附带修复：deleteByPattern 的状态化正则

`deleteByPattern(pattern)` 直接复用调用方传入的 `RegExp` 实例。若该正则带 `g` / `y` 标志，`lastIndex` 会在多次 `test()` 之间残留，导致**漏删或重复计数**。现改为用同一 `source`/`flags`（剔除 `g`/`y`）重建一个无状态 RegExp 用于匹配，行为对无标志正则完全不变。

---

## 测试覆盖（`src/lib/cache/__tests__/hot-data-cache.test.ts`，24 例全绿）

- **generateKey 顺序稳定**：params 键序不同 → 同键；`tenant:` / `|user:` / `|endpoint:` / `|params:` / `|v:` 段前缀与顺序断言；无 tenant/user 时不产生空段。
- **按段删除**（对应缺陷 1）：`deleteByTenant` / `deleteByUser` / `deleteByEndpoint` 均先断言**删除数 > 0**，再断言 `has() === false`；并断言只影响目标租户/用户/端点，其它条目保留；无匹配时返回 0 且不抛错。
- **正则元字符安全**（对应缺陷 2）：`a.b` / `x+y` / `p(q)` / params 值里的 `|` → 不误匹配 `axb`/`xxy`/`pq`，不抛错；含元字符端点可被精确删除。
- **读写与统计**：set/get/has/delete；`getStats()` 的 hits / misses / hitRate / size / keys / topHitKeys；`clear()`；`getMany` / `setMany` / `deleteMany` / `warmup`。
- **TTL 过期**：`vi.useFakeTimers()` + 短 TTL，过期后 `get()` 返回 `undefined`、`has()` 为 false；`cleanup()` 能清掉过期条目。
- **maxSize / LRU**：超过 `maxSize` 淘汰最久未访问条目，被访问过的条目保留。
- **export / import**：快照导出 → 目标实例导入 → 值与条目数一致。
- **定时器生命周期**：`vi.getTimerCount()` 断言 `destroy()` 后定时器被清理（归零）；`destroy()` 可重复调用不抛错。
- **隔离性**：`beforeEach` 新建实例、`afterEach` `cache.destroy()` + `vi.useRealTimers()`，用例之间不残留状态。

### 测试实测输出

```
$ npx vitest run src/lib/cache/__tests__/hot-data-cache.test.ts

 ✓ src/lib/cache/__tests__/hot-data-cache.test.ts [24 tests] 30ms

 Test Files  1 passed (1)
      Tests  24 passed (24)
```

### 回归验证（依赖 `vi.mock('@/lib/cache')` 的路由测试）

```
$ npx vitest run src/app/api/rooms src/app/api/notifications src/app/api/performance

 Test Files  18 passed (18)
      Tests  302 passed (302)
```

## typecheck / lint 结果

```
$ pnpm run typecheck
> tsc --noEmit
（无输出，exit 0）

$ npx eslint src/lib/cache --ext .ts
（无输出，exit 0，0 error / 0 warning）
```

## 兼容性说明

- 全部既有公开 API 保留：`get` / `set` / `delete` / `has` / `clear` / `deleteByPattern` / `deleteByTenant` / `deleteByUser` / `deleteByEndpoint` / `cleanup` / `getStats` / `getKeys` / `warmup` / `getMany` / `setMany` / `deleteMany` / `export` / `import` / `createHotDataCache` / `CachePresets` / `HotDataCache` 类。
- 新增（纯增量，无破坏）：`destroy()` 方法、`escapeRegExp()` 导出函数。
- `deleteByTenant` / `deleteByUser` / `deleteByEndpoint` 的**返回值语义不变**（删除条数），只是从「恒 0」变成「真实删除数」——这正是修复目的；调用方 `/api/performance/cache` 的 DELETE 分支无需改动。
