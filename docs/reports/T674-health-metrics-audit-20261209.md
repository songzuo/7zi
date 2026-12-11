# T674 — health / metrics 审计报告（2026-12-09）

> 范围：`src/app/api/health/`（`route.ts`、`live/`、`ready/`、`detailed/`）、
> `src/app/api/metrics/performance/`（含其鉴权测试 `metrics/__tests__/auth.test.ts` 与
> 同源端点 `metrics/prometheus/route.ts`、底层 `src/lib/monitoring/health.ts`）、
> 及 `monitoring/` 配置一致性。仅审计，未改业务代码、未 commit。

## 0. 测试运行结果（vitest，2026-12-09 本地实跑）

命令：
```
npx vitest run \
  src/app/api/health/route.test.ts \
  src/app/api/health/route.integration.test.ts \
  src/app/api/health/live/__tests__/route.test.ts \
  src/app/api/health/ready/__tests__/route.test.ts \
  src/app/api/health/detailed/__tests__/route.test.ts \
  src/app/api/metrics/performance/__tests__/route.test.ts \
  src/app/api/metrics/__tests__/auth.test.ts \
  src/lib/monitoring/__tests__/health.test.ts
```

结果：**8 文件中 6 通过、2 失败；93 例中 73 通过、20 失败**（exit 1，27.6s）。

| 文件 | 用例 | 结果 |
|---|---|---|
| `health/live/__tests__/route.test.ts` | 3 | ✅ 全过 |
| `health/ready/__tests__/route.test.ts` | 5 | ✅ 全过 |
| `health/detailed/__tests__/route.test.ts` | 9 | ✅ 全过 |
| `metrics/performance/__tests__/route.test.ts` | 20 | ✅ 全过 |
| `metrics/__tests__/auth.test.ts`（prometheus+performance 鉴权） | 11 | ✅ 全过 |
| `lib/monitoring/__tests__/health.test.ts` | 18 | ✅ 全过 |
| `health/route.test.ts`（GET /api/health 单测） | 13 | ❌ 11 失败 / 2 过 |
| `health/route.integration.test.ts`（GET /api/health 集成） | 14 | ❌ 9 失败 / 5 过 |

`/api/health` 两份测试的 20 例失败根因一致——**响应形状契约漂移**：
路由现返回包装体 `{ success:true, data:{ status, timestamp, uptime, version, checks:{memory,node} } }`（`route.ts` 的 `ApiResponse<HealthCheckData>`），
而测试断言的是扁平形状 `data.status` / `data.checks.memory` 等（集成测试甚至直接对顶层断言 `data.status`）。
另有一例缓存契约过时：测试期望 `getOrSet(key, fn, { ttl:30000 })`，实现传的是第三参裸数字 `30000`。
即：这两份测试自路由改包装体以来从未同步，**红着但无人处理**，等于该端点实际无回归保护（仅状态码/Content-Type/失败 503 等 7 例偶然仍成立）。

## 1. 端点与语义清单

| 端点 | 实现 | 状态码语义 | 鉴权 |
|---|---|---|---|
| `GET /api/health` | 自有 `collectHealthMetrics()`（仅内存+Node 版本），30s 缓存 | 200 healthy / 503 unhealthy（堆 >90%×512MB） | 公开（`withPublicSecurity`） |
| `HEAD /api/health` | 内部调 GET 原样返回 | 同 GET | 公开 |
| `GET /api/health/live` | `probes.liveness`（恒 200 `{success,status:'alive'}`，无任何依赖检查） | 恒 200 | 公开 |
| `GET /api/health/ready` | 自有实现：调 `detailedHealthCheck()`，只回 `{ready,status,timestamp}` 最小信号（T636 收口，原直出全量字段） | 200 仅 `status==='ok'`，degraded/error → 503 | 公开（探针需要） |
| `GET /api/health/detailed` | JWT Bearer 校验后回 `detailedHealthCheck()` 全量（githubApi、emailService 子检查） | 200 ok/degraded，503 error（`healthResponse`） | Bearer JWT，失败/异常一律 401 |
| `GET /api/metrics/performance` | 聚合 API 性能报告 + 限流统计 + 系统信息（内存/uptime/版本/平台），`category` 过滤 | 200 / 401 / 500 | `METRICS_TOKEN` Bearer；未配置时非生产放行、生产 fail-closed 401 |
| `GET /api/metrics/prometheus`（同源参照） | prom-client 文本导出，`force-dynamic` | 200 / 401 / 500（500 不回显异常详情） | 同上、逐字一致的 `isAuthorized` 实现（两处复制） |

## 2. ready vs live 探针语义缺口（核心问题）

1. **三套语义并存、互不一致。**
   - `/api/health`（基础）：内存 >90% 阈值 → 503。它同时被当 liveness 和 readiness 用（见 §4），内存高时会把「不健康」误报成「不存活」触发重启风暴；且 30s 缓存使探针读到最过期至 30s 的状态。
   - `healthResponse`（lib）：`degraded → 200`；而 `/api/health/ready` 路由：`degraded → 503`。同一 `detailedHealthCheck()` 结果，两条路径结论相反。
   - `probes.readiness`（lib）：把 `...health` 全量展开直出——这正是 T636 在 ready 路由里已修复的泄漏形态，但 lib 里的旧 `probes.readiness` 仍在且 `docs/api/openapi.yaml:405` 仍标注 ready 端点「来源：probes.readiness」，**文档与实现不符**，后来人若按文档把 ready 改回 `probes.readiness` 即复现泄漏。
   `probes.startup` 同理只有 lib 函数、**无 `/api/health/startup` 路由**。
2. **ready 探针过重、易超时。** `detailedHealthCheck()` 串行打外部真实服务：GitHub `api.github.com/zen`（5s 超时）+ Resend API（5s 超时），无整体预算、无并发、无缓存。任一慢 → ready 响应可达 ~10s，而 k8s readiness `timeoutSeconds` 多配 3s（`deploy/kubernetes/deployment.yaml`）必然超时误判 not-ready；第三方抖动（GitHub 限流/故障）也直接令本站被摘流量——把外部 SaaS 可用性耦合进本站就绪信号，语义上 ready 应只看**自身关键依赖**（DB/缓存），不应看 GitHub zen 这类无关外网端点。现有 ready 测试恰好 1 例耗时 ~1s（真实 fetch），无超时/降级用例掩盖了这一点（见 §3）。
3. **ready 路由无异常兜底。** `GET` 无 try/catch：`detailedHealthCheck` 若抛错（当前内部 fetch 都吞了，但契约上未保证），框架直接 500 而非探针期望的 503，k8s 视为失败重试、语义尚可但响应体不可控、无日志（对比 detailed 有完整的日志+401 兜底、performance 有 500+log）。且其测试文件 `@ts-nocheck` 的 live 测试、ready 测试均只测 happy path（见 §3）。
4. **live 语义本身合格但过薄。** `probes.liveness` 恒 200、不查任何东西——符合 k8s liveness 最佳实践，可接受；缺的是事件循环卡死检测（恒 200 在主线程阻塞时其实也不响应，探针超时即能发现，可接受）。真问题不在 live，在于**部署配置根本没用 live/ready**（§4）。
5. **`/api/health` 公开暴露聚合信息。** 未鉴权返回 version、uptime、精确内存使用量——侦察面虽小，但与 T636 对 ready/detailed/metrics 的收口标准不一致（detailed 需 JWT 却只多出 environment/github/resend 子状态；基础端点已泄漏 version）。`withPublicSecurity` 是否加限流/响应头在现有测试中无断言。

## 3. 测试覆盖：已有与未覆盖分支

### 已覆盖较好
- detailed：无头/格式错/过短/无效 token → 401、合法 → 200、失败与成功审计日志、异常 → 401，共 9 例全过，是 health 家族里测得最完整的一个。
- metrics 鉴权：两端点 ×「未配 token 非生产放行 / 无 Bearer 401 / 错 token 401 / 对 token 200 / 生产未配 fail-closed 401」10 例 + performance 非法 category 回退 all 1 例，`auth.test.ts` 设计干净（保存/恢复 env、重定义 NODE_ENV）。
- performance 业务：structure、4 类 category 过滤（含非法值回退）、三类指标字段形状、内存单位正则、时间戳 ISO、uptime 单调性、单点抛错 → 500+日志，20 例全过。
- lib health：basic/detailed（ok/degraded/latency/timeout）、healthResponse 三档、probes 三探针，18 例。

### 未覆盖 / 脆弱
| # | 缺口 | 位置 |
|---|---|---|
| 1 | **`/api/health` 形状契约漂移，20 例红**（§0）。修复方向二选一：测试改按 `data.*` 断言，或路由去掉包装。另需修缓存断言（`{ttl}` 对象 vs 数字参） | `health/route.test.ts`、`route.integration.test.ts` |
| 2 | `HEAD /api/health` 零测试：其「新建 NextRequest 无 header 再调 GET」在 `withPublicSecurity` 下的行为、失败 → 503 分支、body 是否被剥离均无断言 | `health/route.ts HEAD` |
| 3 | ready 只有 ok→200 一条路径：**degraded/error→503、detailedHealthCheck 抛错、超时** 均未测；且测试打真实外网（1s/例，CI 无网即 flake） | `ready/__tests__/route.test.ts` |
| 4 | live 测试带 `// @ts-nocheck`，仅 3 例 happy path；无「依赖全挂仍 200」显式断言（语义核心） | `live/__tests__/route.test.ts` |
| 5 | detailed 在鉴权成功后 `detailedHealthCheck()` 抛错的分支未测（catch 统一回 401 的语义本身也存疑：探针类故障应 503 而非 401） | `detailed/route.ts` catch |
| 6 | performance 的 `period` 参数：**文档字符串写支持 `1h/24h/7d/30d`，代码完全未实现**（未读该参数），无测试——文档/实现不一致 | performance `route.ts` |
| 7 | performance 未覆盖：`formatBytes(0)` 的 `'0 Bytes'` 分支、`formatUptime` 的 d/h 分支（需 mock `process.uptime`）、`getRateLimitStats` 抛错 → 500（现只测 `getApiPerformanceReport` 抛错）、topSlowRequests >10 截断；其测试文件自身不设 `METRICS_TOKEN`，**若 CI 环境注入了该变量或 NODE_ENV=production，whole file 会 401 全红**（鉴权靠隔壁 auth.test 的 env 隔离，本体无防护） | performance 测试 |
| 8 | `isAuthorized` 在 prometheus 与 performance 两处复制粘贴——auth.test 已双测保形状一致，但改一处易漏另一处；且用 `===` 明文比较非常量时间（共享密钥场景风险低，可记录） | 两 metrics 路由 |
| 9 | lib `probes.readiness` 全量直出与 ready 路由最小信号的矛盾无测试锁定（lib 侧 health.test 只断言 ready 字段存在，不断言不泄漏） | `src/lib/monitoring/health.ts:181` |
| 10 | 基础健康：version 三级回退（`npm_package_version`→`APP_VERSION`→`'1.0.6'`）仅靠 mock 数据间接覆盖；内存 90% 边界值（恰等号）未测；缓存命中第二次调用不重算未测（只测了 getOrSet 被调） | `health/route.ts collectHealthMetrics` |

## 4. monitoring/ 与部署配置一致性

1. **🔴 k8s readiness 探针路径不存在（最严重）。**
   `deploy/kubernetes/deployment.yaml:110-111` 与 `deploy/helm/openclaw/values.yaml:98` 的 readinessProbe 指向 **`/api/ready`**——根树 `src/app/api/` 下无此路由（只有 `/api/health/ready`），必然 404 → Pod 永不就绪。同文件 liveness/startup 都用 `/api/health`，`k8s-auth-deployment.yaml` 则 liveness/readiness **双双用 `/api/health`**、完全不用语义正确的 `/api/health/live|ready`。
   结果：分层探针形同虚设——既不会在依赖故障时摘流量（ready 指向不存在/只看内存的端点），又会在内存高时误杀重启（liveness 读 503）。
2. **🔴 Prometheus `7zi-health` job 抓 JSON 端点。**
   `monitoring/prometheus/prometheus.yml:59-70` 把 `metrics_path: /api/health` 当 Prometheus 文本指标抓——返回的是 JSON，解析必然失败，该 job 的 `up` 应恒为 0/抓取错误。若目的是健康探测，应改抓 `/api/health/live` 并用 `metrics_relabeled` 或独立 blackbox exporter；当前写法注释自称「lightweight liveness probe」但配置形态不对版。目标还是硬编码单 IP `165.99.43.61:3000`，与同文件 7zi-frontend job 的服务名 `7zi-frontend:3000` 不是一个寻址体系。
3. **🟠 Prometheus 抓的 `/api/metrics` 在本仓根树不存在。** `prometheus.yml:79` 与 grafana 仪表盘注释指向根级 `src/app/api/metrics/route.ts`（prom-client），但根树只有 `metrics/prometheus/route.ts` 与 `metrics/performance/route.ts`，**无根 `metrics/route.ts`**（该文件在 `7zi-frontend/` 子树，注释引用亦写的是 7zi-frontend 路径）。若 prometheus 跑在本仓的 monitoring 栈里对着根树应用，7zi-frontend job 将 404。正/负事实取决于实际部署的是哪棵树——SSOT 角度应明确：要么补根路由，要么在 `monitoring/README` 注明该 job 仅适用 7zi-frontend 部署。
4. **🟠 `/api/metrics/performance` 无任何采集方。** monitoring/ 全仓（prometheus.yml、rules、grafana dashboards、health-service、scripts）零引用该端点——API 性能报告/限流/系统指标只有人手 curl（还需 token）才看得到，路由计数、慢请求 TOP10 等数据没有进任何告警或看板。`frontend_api_rules.yml` 盯的是 `/api/metrics` 的 prom 指标，与 performance 端点无关。
5. **🟠 monitoring/health-service 不监控前端本体。** `monitoring/health-service/health-service.js` 的 `/ready` 与 `/health/detailed` 只查 prometheus/alertmanager/loki/grafana 四件套自家组件，**从不查 7zi 前端 `3000` 端口**；其 `/ready` 要求四件套全健康才 200（全或无），且自身 `/health/live`、`/ready`、`/health/detailed` 三端点命名与前端的 `/api/health/live` 等只差前缀，跨服务看日志/探针时极易混淆。它被 docker-stack job 抓 `:8085/metrics`，但前端挂了它不会报警。
6. **🟡 docker-compose 族健康检查语义（普遍）。** 根 `docker-compose.yml:51`、`monitoring/docker-compose.yml:123`、`deploy*/docker-compose*.yml`、`7zi-frontend/docker-compose*.yml` 全部用 `/api/health` + 状态码 200 判定——作为容器 healthcheck 可用，但继承了 §2.1 的问题：30s 缓存延迟 + 内存 503 即判 unhealthy（`curl -f` 模式下容器被标记 unhealthy 应答迟钝）。
7. **🟡 文档过期。** `docs/api/openapi.yaml:405` 称 ready 来自 `probes.readiness`（实际已内联最小信号）；`:28` 称「`/api/health*` 无需鉴权」与 detailed 需 JWT 的实现冲突；`docs/v150-openapi.yaml` 的 `/health/live|ready` 路径亦为旧形态。后续以代码为准刷新三处。

## 5. 结论与建议（按优先级，不在本次改动范围）

1. **P0** 修 k8s/helm readinessProbe 路径：`/api/ready` → `/api/health/ready`（或同时补根 `/api/ready` 别名路由——更推荐前者，单一事实源）；liveness 改 `/api/health/live`、startup 改 `/api/health` 保留或指向 live。同步更新 `k8s-auth-deployment.yaml`。
2. **P0** 修复 `/api/health` 两份测试的形状契约（20 例红），统一「包装体 vs 扁平」二选一并落到路由+全部调用方（prometheus job、compose healthcheck 只看状态码不受影响）；修缓存参数断言。
3. **P1** ready 语义瘦身：`detailedHealthCheck` 拆分「自身关键依赖检查（DB/缓存）」与「外部服务检查（GitHub/Resend）」，ready 只看前者并加整体超时预算（如 2s）+短缓存；degraded 归属（200 还是 503）在 lib 与路由间统一；ready 路由加 try/catch→503+log。
4. **P1** 清除 lib 中矛盾的 `probes.readiness` 全量直出（删除或改为最小信号并注明与路由共用），消除后来人按文档复现泄漏的路径；`probes.startup` 要么补路由要么删。
5. **P1** prometheus：`7zi-health` 改探 live 端点（或 blackbox），7zi-frontend job 的目标树归属在配置注释/README 中说清；决定 performance 端点是接采集（新 job 抓 JSON 需 json-is-positive 之类特殊处理，通常不走 prometheus——更适合被 health-service 或脚本轮询进其 gauge）还是明确标注「仅人工诊断」。
6. **P2** 补测试：HEAD、ready 三态+抛错+mock 掉 `detailedHealthCheck`（去掉真实外网依赖）、live「依赖全挂仍 200」、performance 的 period 文档对齐（实现或删文档）、formatBytes/uptime 边界、performance 测试文件自带 env 隔离。
7. **P2** health-service 增查前端本体 `/api/health/live`（与自家四件套同级），避免前端宕机而监控栈显示全绿。

---
*审计方法：通读 5 个路由 + `src/lib/monitoring/health.ts`，grep 全仓探针/采集引用（根树，排除 `vendor/`、`.next/`），实跑 8 个相关测试文件共 93 例。仅新增本报告一文件。*
