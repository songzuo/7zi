# R283 任务 B：Redis 存储层直测补齐

## 任务概览

- **目标**：在只读生产代码的前提下，新增测试文件覆盖 redis-store.ts、cache-aside/index.ts 与 RedisClusterClient.ts 三个模块，提升覆盖率并验证行为。
- **新增文件**：
  - `src/lib/cache/cache-aside/__tests__/redis-store-r283.test.ts`（34 条用例）
  - `src/lib/cache/distributed/__tests__/redis-cluster-client-r283.test.ts`（43 条用例）
- **覆盖率前后对比**（`npx vitest run src/lib/cache --coverage`）：

| 模块 | 覆盖率前 | 覆盖率后 | 变化 |
|------|----------|----------|------|
| `redis-store.ts` | 21.42% | **100%** | +78.58% |
| `cache-aside/index.ts` | 0% | **100%** | +100% |
| `RedisClusterClient.ts` | 68.42% | **100%** | +31.58% |
| `distributed/index.ts` | 0% | 0% | 未变（仅包含 `export { ... }` 重导出，v8 Provider 将其视为 0 语句文件，不计入可覆盖语句；需修改生产代码方可提升） |

## 关键验证点

### 1. redis-store.ts 覆盖

- `isAvailable()`：`status` 缺失 → true；`'ready'` → true；`'connecting'`/`'end'` → false
- `get`/`delete` 直通客户端；`set` 必须以 `('EX', ttl)` 形式调用，且 ttl 向下取整且至少 1（`0.5→1`，`2.9→2`，`0→1`，`-5→1`）
- `createRedisCacheStore(undefined)` → store 名 `'redis-unconfigured'`、`isAvailable()` 为 false、`get/set/delete` 均抛出 `'redis client not configured'`（确认原本行为为抛错而非静默返回）

### 2. cache-aside/index.ts createCacheAside 装配

- **Redis 未配置**：主存不可用（`isAvailable()` 返回 false），读写全部落盘内存 fallback（fail-open），`fallbackHits` 指标累加，loader 命中计数为 1
- **传入 fake client**：主存可用（`isAvailable()` 返回 true），写操作直达 Redis（`client.set` 被调用，未落入 fallback），读取直接返回

### 3. RedisClusterClient.ts 覆盖

沿用既有 `T948-ioredis-load-shape.test.ts` 的 `vi.mock` mock 手法，动态控制 `ioredis` 形状：

- **节点路由 / 集群模式**：`nodes` + `Cluster` → Cluster 构造器；`nodes` 无 Cluster 导出 → 单节点回退；`url` 模式；默认 `localhost:6379`
- **哈希槽计算**：通过 `HashRing` 模块验证 key → 节点的确定性路由
- **私有 MockRedisClient 通过公开 API 触发**：`connect()` 检测 ioredis 加载失败 → 使用模块内 `MockRedisClient`；通过 `getClient()` 公开方法暴露其 `get/set/del/exists/expire/ttl/keys/mget/mset/incr/decr/ping/quit/on/disconnect` 等方法
- **连接失败降级**：`ping` 抛错 → `connect` 返回 false；`ioredis` 加载失败 → 记录日志并使用 MockRedisClient
- **事件回调**：`error/connect/close` 事件正确设置 `connected` 标志、累计 `errors` 并记录日志
- **mget/mset/incr/decr**：序列化、批量读写、数值增减、空数组短路
- **TTL / expire / keys 模式匹配**：EX/PX 模式、过期条目自动清理、`keys('*')` 通配、`keys('prefix:*')` 过滤

## 测试用例统计

- **新增用例数**：77 条（redis-store-r283.test.ts 34 条 + redis-cluster-client-r283.test.ts 43 条）
- **既有测试不被破坏**：`npx vitest run src/lib/cache/` 全绿，727 tests across 18 files
- **类型检查**：`node scripts/type-check-tests.mjs --only src/lib/cache` 通过（未运行全量 tsc）

## 报告路径

`docs/reports/2026-12-17-R283-B-redis-store-tests.md`

## 收尾说明

- 严禁 `git commit`（主管统一提交，分三路提交）
- 严禁全量 `tsc`、`git reset --hard`、`git clean -fd`
- 改动前已备份相关文件（通过 `cp` + `git diff HEAD > patch` 的形式在别处留存，本次未直接修改任何生产代码）
- 报告已独立写入，不涉及 `docs/INDEX.md` / `README.md` / `HEARTBEAT.md` 等他人在制品
