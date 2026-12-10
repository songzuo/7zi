# Redis 缓存与性能优化设计（7zi 平台）

> 任务 T610 · 状态：设计 + 可运行示例（`src/lib/cache/cache-aside/`）
> 原则：**与现有代码对齐，不新起炉灶**。本文所有 TTL 分级、指标名均取自仓库现有常量/类型。

## 1. 现状审计（对齐依据）

仓库已有较完整的缓存体系，问题不是「没有缓存」，而是**多套实现并行、访问模式不统一**。新增能力应收敛到下表：

| 现有模块 | 位置 | 定位 | 备注 |
|---|---|---|---|
| 简单内存 CacheManager | `src/lib/cache/CacheManager.ts` | API 路由同步缓存，`getOrSet`，过期清理定时器 | `getOrSet` 无 singleflight、无空值缓存（击穿/穿透裸奔） |
| TTL 预设 | `CachePresets` / `TTL_PRESETS`（`types.ts`） | REALTIME 5s / SHORT 30s / MEDIUM 60s / LONG 5min / HOUR 1h | 本文 TTL 分级以此为准 |
| LRU 内存缓存 | `src/lib/cache/lru-cache.ts`（依赖 `lru-cache@^11.5.4`） | L1 | — |
| 多级缓存 | `src/lib/cache/MultiLevelCache.ts` | L1 内存 / L2 磁盘（默认关）/ L3 Redis（`DEFAULT_L3_CONFIG.enabled=false`，keyPrefix `cache:`，默认 TTL 24h） | 大对象/分级场景 |
| 分布式缓存 | `src/lib/cache/distributed/`（`DistributedCacheManager` 一致性哈希 + `HashRing` + `RedisClusterClient`） | 集群 | 节点为空时退化 |
| 监控 | `src/lib/cache/Monitoring.ts`（`CacheMonitor`，健康检查 + 告警 `CacheAlert`） | 指标/告警 | §8 指标对齐其 `CacheStats` |
| Redis 连接 | `src/lib/redis/client.ts`（`ioredis@^5.11.1`，另有 `redis@^4.7.1` 声明） | 单例客户端、`getRedisClient()`、`isRedisAvailable()` 探活、`redisCommand` 失败回退 | 无 `REDIS_URL`/`REDIS_HOST` 时返回 `undefined` 并 warn —— 天然适合做 fail-open 降级 |
| 环境变量 | `.env.example`：`REDIS_HOST/PORT/PASSWORD/DB/URL/TLS`、`RATE_LIMIT_REDIS_ENABLED=false` | — | 生产配置不在本文范围（勿改 `.env.production`） |

已有测试：`src/lib/cache/__tests__/`、`distributed/__tests__/`、`strategies/__tests__/`（vitest）。

**缺口（本任务补齐）**：统一的 Cache-Aside 访问模式封装——singleflight 防击穿、空值负缓存防穿透、TTL 抖动防雪崩、Redis 不可用时内存 fallback、命中率等可观测指标。

## 2. 设计原则

1. **Cache-Aside 为标准模式**（读：查缓存 → 未命中回源 DB/上游 → 回填；写：先写 DB 再删缓存，见 §6）。业务代码不直接拼 Redis 命令。
2. **Fail-open**：缓存层任何异常（Redis 断连、序列化失败、超时）不得让请求失败；最坏情况是一次普通 miss 回源。回源结果始终是最终答案。
3. **TTL 必设**：禁止无过期 key（防内存泄漏与僵尸数据）；长 TTL 必须配主动失效。
4. **有界**：内存 fallback 必须有容量上限；Redis 必须设 `maxmemory` + 淘汰策略（建议 `volatile-lru`，只淘汰带 TTL 的 key）。
5. **命名空间隔离**：所有 key 带前缀，禁止裸 key（§3）。

## 3. 键命名规范

格式：`{app}:{domain}:{entity}:{id}[:{variant}]`

```
7zi:product:detail:12345
7zi:article:list:home:v3        # variant 可为版本号，翻版本即整体失效（§6）
7zi:config:site:banner
7zi:user:perm:42:data-version=7
7zi:query:sha256:<前16位哈希>    # 参数多/长时用哈希压缩 key，禁止把原始查询串/敏感参数拼进 key
```

规则：

- 小写、连字符分隔层级，冒号分段；单 key ≤ 512 字符；ID 段保持稳定（不要放时间戳）。
- **禁止**在 key 中放密码、token、手机号、邮箱等敏感信息；用户维度数据用不可逆 ID 或哈希。
- 列表/查询条件 key：对规范化后的参数串做 sha256 取前 16–32 位，避免超长 key 与参数顺序导致的重复缓存。
- 本地内存 fallback 与 Redis 使用同一 key 空间（由 Cache-Aside 统一加 namespace），切换存储不换 key 格式。

## 4. TTL 分级（对齐现有预设）

| 级别 | TTL | 常量来源 | 适用 |
|---|---|---|---|
| 实时型 | 5s | `REALTIME` | 价格库存大促、在线状态（谨慎，优先主动失效） |
| 短 | 30s | `SHORT` | 频繁变更、低容忍延迟 |
| 中（默认） | 60s | `MEDIUM` | 常规详情页、API 聚合结果 —— 业务默认选这档 |
| 长 | 5min | `LONG` | 半静态内容、字典/配置 |
| 小时级 | 1h | `TTL_PRESETS.HOUR` | 不常变配置、低频接口 |
| 天级（上限） | ≤24h | `DEFAULT_L3_CONFIG.defaultTTL` | 仅静态资源/预热数据，必须配版本号或主动失效 |

**雪崩抖动（强制）**：回填 TTL = 基准 TTL × (1 − jitter/2 + random × jitter)，默认 jitter=0.2（±10%）。
示例实现：`src/lib/cache/cache-aside/cache-aside.ts` 的 `jitteredTtl()`，random 可注入以便单测。

负缓存（空值）TTL 独立档：默认 30s，见 §5 穿透防护。

## 5. 三击（穿透/击穿/雪崩）防护

### 5.1 缓存穿透（查不存在的数据打穿 DB）

- **空值负缓存**：回源结果为 `null` 时，以短 TTL（默认 30s）缓存哨兵值 `__7zi_null__`；再次请求直接返回空，不再回源。恶意枚举不存在 ID 的成本被钳制在「每 key 每 30s 一次回源」。
- 入口层参数校验（ID 格式/范围、分页上限）先行拦截明显非法请求。
- Bloom Filter 为 P3 增强项（适用于 ID 空间可预知枚举场景），当前不引入新依赖。

### 5.2 缓存击穿（热点 key 过期瞬间万箭齐发回源）

- **进程内 singleflight（已实现）**：同一 key 并发未命中只触发一次 loader，其余请求等待同一个 Promise（示例实现 `CacheAside.getOrLoad`，指标 `singleflightJoined` 计数）。此为单进程版；多副本部署时大部分流量仍被本地收敛。
- **跨进程分布式锁（设计，未在示例实现）**：Redis `SET lock:<key> <token> NX EX 10` 抢锁，抢到者回源回填，未抢到者短暂轮询缓存（建议 50–100ms 间隔、上限 ~2s），超时仍无值则直接回源（fail-open，宁可慢不可错）。选它而不用长等待，是为了避免锁持有者宕机时全员阻塞——锁必须带 TTL 且释放时校验 token（Lua 脚本比对后 DEL）。
- 热点 key 推荐**逻辑过期**（soft TTL）：过期后先返回旧值，由一个后台请求异步刷新，其余不等待。适用于秒杀类热点详情（§7 热点处理）。

### 5.3 缓存雪崩（大量 key 同一时刻过期 / Redis 宕机）

- TTL 抖动（§4）打散过期时刻；回填时避免整点对齐。
- 预热：发布/启动后对首页、热门详情等 Top key 预填充（`MultiLevelCache.warmup` 已有接口可复用）。
- Redis 故障时由 §2 fail-open + 内存 fallback 承接，DB 侧仍需配合限流/熔断（不在缓存层范围，但属雪崩兜底项，见 §9 路线）。
- 错峰刷新：长 TTL 数据在凌晨低峰批量重刷，而非等自然过期。

## 6. 失效策略

顺序铁律：**先写 DB，再删缓存**（删在写之后）。「先删后写」在并发下会把旧值重新填回缓存。

| 手段 | 用法 | 场景 |
|---|---|---|
| TTL 自然失效 | 所有 key 的默认兜底 | 一切数据 |
| 主动删除 | 写路径 `invalidate(key)` | 单条更新（商品详情、文章详情） |
| 版本号轮换 | key 带 `…:v{n}`，变更时递增版本（如 `data-version`） | 整组列表、配置中心全量刷新；旧 key 靠 TTL 回收 |
| 延迟双删 | 删 → 写 DB → 延迟（如 500ms）再删一次 | 强一致要求的高读接口；延迟时长按回源 P99 定 |
| Tag 索引 | 维护 `tag:{name}` = SET of keys，失效时按集合批量 DEL | 按分类失效一组 key（示例未实现，建议用 Redis SET，禁止用 `KEYS *` 扫描删除） |

禁止：`KEYS *`、`FLUSHALL/FLUSHDB` 作为业务失效手段（阻塞 Redis、波及无关数据）；批量删除走扫描游标 `SCAN` 或预维护的 tag/版本机制。

## 7. 热点 Key 处理

- 判定：以 §8 的 `hotKeys` 计数（单 key QPS/命中次数 topk）识别；先观测后治理。
- 读多写少热点：L1 本地内存短 TTL（5–30s）+ Redis 长 TTL 两级（复用 `MultiLevelCache` L1/L3 分工），单机吸收绝大部分重复读。
- 超热点只读数据（如首页配置）：允许逻辑过期返回旧值 + 后台刷新（§5.2），避免击穿；接受秒级数据陈旧窗口并在业务上明示。
- 热点写入型 key（如计数器）：业务侧用 Redis `INCR` 等原子操作而非「读-改-写回缓存」；本示例的 Cache-Aside 只面向读路径回源，计数器不要走它。
- 大对象（>1MB 序列化结果）跳过 L1（`CacheSetOptions.skipL1` 已有此语义），只进 Redis，避免内存抖动。

## 8. 监控指标（对齐 `CacheStats` / `CacheMonitor`）

现有 `CacheStats`：`hits / misses / hitRate / entries / memoryUsage / avgAccessTime / evictions / expired / errors`。
示例实现在此基础上补：`negativeHits`（穿透防护生效量）、`loads / loadErrors`（回源量与回源失败）、`storeErrors`（存储层异常）、`fallbackHits`（Redis 不可用走内存的量）、`singleflightJoined`（击穿防护合并的请求量）。

建议告警阈值（初始值，上线后按基线调）：

| 指标 | 告警 | 说明 |
|---|---|---|
| 命中率 hitRate（按 key 类分组） | < 0.8 持续 10min（大促/预热期放宽） | 低命中 = 回源压力或 key 设计问题 |
| `storeErrors` | > 0 持续增长 | Redis 连接/超时异常，看 `isRedisAvailable()` 与 fallbackHits 是否同步升高 |
| `fallbackHits` 占比 | > 5% | Redis 在降级中，查连接池/网络 |
| `loadErrors` | 突增 | 回源 DB 异常（缓存无责，但需联动查 DB） |
| Redis `evicted_keys` / `used_memory_rss` | evicted 持续 >0 或内存 > 85% maxmemory | 淘汰策略/容量问题；key 数量与 TTL 配置复盘 |
| Redis `keyspace_hits/(hits+misses)`、`blocked_clients`、连接数 | 命中率骤降、blocked >0 | 慢查询/大 key/连接打满（查大对象 key 与慢命令） |

健康检查复用 `CacheMonitor.healthCheck()`（connectivity/memory/performance/errors 四项）。日志统一走现有 logger，`category: 'cache'`。

## 9. 选型对照：什么时候用哪一套

| 场景 | 用 |
|---|---|
| API 路由里同步读内存、简单 KV | `CacheManager`（现有，注意 §1 缺口） |
| **async 回源_loader 模式（新接口的默认选择）** | **`CacheAside`（本文示例）**：singleflight+负缓存+抖动+fallback 齐全 |
| 需要 L1/L2/L3 分级、大对象 | `MultiLevelCache` |
| 多节点一致性哈希分片 | `DistributedCacheManager` |

示例接线（不改任何生产配置，仅示意）：

```ts
import { CacheAside, MemoryCacheStore, createRedisCacheStore } from '@/lib/cache/cache-aside'
import { getRedisClient } from '@/lib/redis/client'

const cache = new CacheAside({
  store: createRedisCacheStore(getRedisClient()), // 未配 REDIS_URL 时为 undefined → 自动不可用
  fallback: new MemoryCacheStore({ maxEntries: 10_000 }),
  namespace: '7zi',
  defaultTtlSeconds: 60,
})

const product = await cache.getOrLoad(
  `product:detail:${id}`,
  () => db.product.findById(id),     // 回源只允许读
  { ttlSeconds: 300 },
)
// 写路径：await db.product.update(...); await cache.invalidate(`product:detail:${id}`)
```

无 Redis 环境下把 `store` 换成 `MemoryCacheStore` 即可在本地/测试直接跑通（示例测试即如此）。

## 10. 落地路线

- **P0**：热点只读接口（商品/文章详情、首页聚合）接入 `CacheAside`；补齐命中率基线观测。
- **P1**：写路径统一「先写 DB 后删缓存」；列表类 key 版本化。
- **P2**：跨进程分布式锁（§5.2）、tag 失效（§6）、预热脚本、逻辑过期（热点详情）。
- **P3**：Bloom Filter（穿透高发接口）、热点 key 自动探测告警、Redis Cluster 评估（现有 `RedisClusterClient` 已有雏形）。

## 11. 验证方式

```bash
npx vitest run src/lib/cache/cache-aside/__tests__/cache-aside.test.ts
```

覆盖：命中/未命中回源、并发 singleflight 只回源一次、空值负缓存开关、TTL 过期、主存故障走 fallback、双存故障 fail-open 不抛错、TTL 抖动范围、命名空间 key、主动失效。

**未验证点**：①未连接真实 Redis 验证 `ioredis` 客户端与 `RedisLikeClient` 结构兼容性（以现有 `getRedisClient()` 返回类型推断，测试用 fake 客户端）；②分布式锁/逻辑过期/tag 失效仅有设计、未写代码；③未做压测，命中率阈值与抖动比例为经验值，需按真实流量回调；④未触碰 `.env.production` / `.env.secrets`，生产 Redis 容量与淘汰策略需运维侧确认。
