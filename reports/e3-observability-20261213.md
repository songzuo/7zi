# E3 可观测性审计报告（日志 / 健康检查 / 指标 / 告警）

- 日期：2026-12-13（补跑正式版，只读审计，未改源码，未输出凭据）
- 范围：根仓 `src/`（Next 应用）、`7zi-frontend/src/`、`server/`、`7zi-backend/`、`monitoring/`
- 方法：`rg` 静态核查 + 配置文件通读（prometheus.yml / alertmanager.yml / docker-compose.yml / grafana provisioning / rules / health-service），未运行时探测

## 结论先行

**整体评级：C+（框架齐全、链路大体对齐，但收尾缺口明显；可观测性"有骨架、尾巴未封口"）**

- ✅ 统一 logger 存在且双套实现（根仓 + 7zi-frontend），结构化 JSON、敏感字段脱敏、Sentry 通道齐备；Prometheus 指标端点（带 Bearer 鉴权、fail-closed）、健康检查端点、Prometheus→Alertmanager→邮件、Grafana→Prometheus 数据源均真实存在且基本对齐。
- ⚠️ 三个硬缺口：① 根仓 logger **不读 `LOG_LEVEL`**（只按 NODE_ENV 定级），与 7zi-frontend/后端服务不一致，运维调不动；② Loki 数据源已在 Grafana 侧删除，但 prometheus.yml 仍抓 loki、compose 仍跑 Loki+Promtail，日志链路处于"半拆"状态，应用 stdout 日志实际无聚合出口；③ Alertmanager 的 SMTP 仍指向 `smtp.example.com` 占位主机（密码已模板化是真，但发信主机是假的），告警邮件实际发不出去——这是告警链路的最后一公里断点。
- 另有：websocket / workflow-service 无 Prometheus 格式指标暴露、DB/Redis 无 exporter job、双前端各有一套 metrics 端点路径不同（`/api/metrics` vs `/api/metrics/prometheus`）易混淆、console.* 残留量大（根仓 src 非测试代码 1184 处 vs logger 1268 处，约半壁江山未走统一 logger）。

## 1. 日志

### 统一封装（好）
- 根仓：`src/lib/logger/index.ts` 自研统一 logger（debug/info/warn/error/fatal、分类 app/api/auth/db…、Console+Sentry 双输出、敏感字段脱敏、`src/lib/logger/utils.ts` 级别纯函数 + 完整单测）。
- 7zi-frontend：`7zi-frontend/src/lib/logger.ts` 另一套（JSON/text 双格式、脱敏、remote endpoint）；另有 `src/shared/lib/logger.ts` 副本——**三套 logger 并存**，是维护风险（见问题清单 M3）。
- 后端独立服务：`server/websocket-server.js`、`7zi-backend/websocket/websocket-server.js`、`7zi-backend/workflow-service/src/index.js` 各自内联 winston 风格 logger。

### LOG_LEVEL 实际读取点（不一致，核心问题）
| 位置 | 行为 |
|---|---|
| `7zi-frontend/src/lib/logger.ts:42` | ✅ 读 `process.env.LOG_LEVEL`，缺省按 NODE_ENV（prod=warn/dev=debug）；`:49` 读 `LOG_ENDPOINT` |
| `7zi-backend/workflow-service/src/index.js:39` | ✅ 读 `LOG_LEVEL`（缺省 info），`:50/:55` 控制级别 |
| `server/websocket-server.js:39`、`7zi-backend/websocket/websocket-server.js:42` | ✅ 经 `loadConfig(process.env)` 读 LOG_LEVEL |
| `src/lib/logger/index.ts:86` | ❌ **不读 LOG_LEVEL**，硬编码 `NODE_ENV===production ? 'info' : 'debug'`；`src/lib/logger/` 全目录无 `process.env.LOG_LEVEL` 读取。根仓应用层（`src/app`、`src/lib` 主链路）无法用环境变量调日志级别，`7zi-frontend/.env*` 里写 LOG_LEVEL 对根仓副本无效 |

### console.* 分布（抽样）
非测试代码统计：`src/lib`+`src/app` 中 console.* 1184 处 vs logger.* 1268 处（大体五五开）。抽样（均为合法绕过统一 logger 的直打）：
- `src/lib/audit/audit-logger.ts:310,329,342` audit 缓冲刷新失败用 console.error（审计模块自身报错却不走 logger，排障时最需要结构化的地方裸奔）
- `src/lib/backup/encryption.ts:66,121`、`compression.ts:91,162` 备份加解密失败 console.error，无级别/无上下文
- `src/lib/offline/sync-manager.ts:205`、`src/lib/trace/TraceManager.ts:340`、`src/lib/error/client/error-handler.ts:193-195` 均直打 console
- `7zi-frontend/src/app/api/metrics/route.ts:52` metrics 生成失败 console.error（同文件其余链路正常）
- 合法例外：各 logger 实现内部的 transport 出口（`7zi-frontend/src/shared/lib/logger.ts:122,125,129`）、脚本类文件（`src/fix-i18n.js`、`server/test-sentry-apm.js`）不计入问题。
- `server/` 旧链路 console 占比高：`server/` console 51 处 vs logger 仅 5 处（sentry-ws.js:39,67,71-72 等）；`7zi-backend/` 为 77 vs 82，基本均衡。

## 2. 健康检查入口

| 端点 | 位置 | 返回结构 | 鉴权 |
|---|---|---|---|
| `GET /api/health` | `src/app/api/health/route.ts:90`（另有 `live/`、`ready/`、`detailed/` 子路由） | `{success,data:{status,timestamp,uptime,version,checks:{memory,node}}}`，内存>90%上限(512MB 硬编码,`:52`)→unhealthy | 公开（`withPublicSecurity`,`:91`）——探活场景合理，但把 version/uptime 暴露给匿名 |
| `GET /api/health` | `7zi-frontend/src/app/api/health/route.ts:142` | 更全：系统/内存/磁盘/构建信息，60s 缓存，disk>90% 告警 | 公开 |
| `GET /health/live`、`/health/ready` | 代码注释宣称（health-service 系列） | — | 见下 |
| health-service `GET /health` | `monitoring/health-service/health-service.js:43` | 逐个探 prometheus/alertmanager/grafana/loki? 等下游并汇总 | 无鉴权，本机回环端口 8085 暴露，可接受 |
| workflow-service `GET /health` | `7zi-backend/workflow-service/src/index.js:547`；详细版 `:562` `/api/v1/workflow/health` | 内存/ uptime 等 | `/health` 开放，`/api/*` 共享密钥门（`:115`） |

**docker-compose healthcheck 对齐情况**（`monitoring/docker-compose.yml`）：prometheus `/-/healthy`、alertmanager `/-/healthy`、grafana `/api/health`、loki `/ready`、node-exporter `/metrics`、cadvisor `/healthz`、pushgateway `/-/healthy`、health-service `/health`——与各服务真实端点**全部对齐** ✅。应用侧 `7zi-frontend/docker-compose*.yml` 探 `/api/health` 同样对齐。`docker-compose.dev/staging.yml` 中 nginx 探 `/health`（根路径，非 /api/health）——nginx 反代配置若无 `/health` location 会 404 误杀容器，建议核对（未运行时验证，列为低优先）。

缺口：根仓 `/api/health` 只查内存+Node 版本，**不查 DB/Redis 连接**，DB 挂了健康检查仍绿（detailed 子路由可能覆盖，未通读，列为建议项）。7zi-frontend 版同样不含 DB/Redis 探针（仅系统指标）。

## 3. 指标链路

### Prometheus 抓取目标 vs 应用暴露（基本对齐，两个真缺口）
`monitoring/prometheus/prometheus.yml` 的 job 与真实端点：
- `7zi-frontend` job → `7zi-frontend:3000/api/metrics` + Bearer（credentials_file `/etc/prometheus/secrets/metrics_token`）：与 `7zi-frontend/src/app/api/metrics/route.ts`（prom-client，`http_requests_total`/`http_request_duration_seconds`）**对齐** ✅。但注意：仓内 `secrets/` 目录只有 `metrics_token.example`，真实 token 文件需运维自备，缺文件时该 job 直接抓取失败（`FrontendMetricsEndpointDown` 规则就是给它兜底的）。
- 根仓 `src/` 暴露的是 `/api/metrics/prometheus`（`src/app/api/metrics/prometheus/route.ts:1-3`，导出走 `@/lib/monitoring/prometheus` 的 `exportPrometheusMetrics`，鉴权逻辑与 frontend 版同源但**已移除 query-token 后门**，更干净）——**prometheus.yml 没有任何 job 抓这个路径**。即根仓应用的 Prometheus 指标处于"有端点、无消费者"状态；若生产跑根仓副本而非 7zi-frontend，指标链路实际是断的（🔴 见问题清单 H2）。
- `7zi-health` job 抓 `165.99.43.61:3000/api/health`（JSON 健康检查当指标抓，轻量存活探针，可接受）；其余 docker-stack（node-exporter/cadvisor/pushgateway/health-service:8080、`/metrics`）、`loki:3100`、5 台 `servers` node-exporter(9101)、prometheus 自身——目标服务均在 compose 中真实存在 ✅。
- **无 DB/Redis exporter job**：rules 里有 `DatabaseHighConnections`/`DatabaseSlowQueries` 告警，但 prometheus.yml 无 postgres/redis exporter 目标——这两条规则永远无数据（静默失效，比不存在更危险，误以为有覆盖）。
- websocket-server / workflow-service：workflow 有自研 JSON 指标端点（`index.js:586` `/api/v1/workflow/metrics`），**非 Prometheus 格式**且无 scrape job；websocket 服务无 metrics 端点。两个后端服务对 Prometheus 基本不可见。

### Grafana
- 数据源 `monitoring/grafana/provisioning/datasources/datasources.yml`：仅 Prometheus（`http://prometheus:9090`，默认，真实存在 ✅）；注释明示 **Loki 数据源已于 2026-09-21 移除**。
- 面板（`monitoring/grafana/dashboards/` 3 个：主站/API/subagent）：全部引用 `${datasource}` 变量的 prometheus 型，未发现引用已删 Loki 的悬空面板 ✅，但 Grafana 内将**无任何日志查询能力**（见下 H3）。

## 4. 告警链路

`monitoring/alertmanager/alertmanager.yml`：
- route 树完整：根 `email-default`，`severity=critical` 子路由 → `email-critical`（group_wait 10s、repeat 1h）✅；receivers 两个均定义且路由引用的名字都存在 ✅；inhibit_rules critical 抑制同名 warning ✅；模板用 `.CommonAnnotations` 等标准字段（正文模板里 `{{ .CommonAnnotations.startsAt }}` 非标准字段名，渲染时只会是空字符串，不阻断投递，低优先瑕疵）。
- **🔴 SMTP 主机是占位符**：`smtp_smarthost: 'smtp.example.com:587'`（:5）+ `smtp_from/auth_username: alertmanager@szspd.cn`。任务单已确认密码为环境模板注入（`:7` `{{ .Env.ALERTMANAGER_SMTP_PASSWORD }}`，且 compose 以 environment 注入，✅ 无凭据入库）；但主机若不改，**所有告警邮件发不出去**，整条告警链路最后一公里是断的。
- 无 webhook/IM 备用 receiver：邮件单点，SMTP 或邮箱故障则告警静默丢失（建议加 webhook 兜底）。
- Prometheus `alerting.alertmanagers → alertmanager:9093` 与 compose 网络对齐 ✅；rules 共 40+ 条 alert（system/container/api/frontend/health 五文件），覆盖面广，但含上述无数据源的 DB 规则与依赖 `7zi-frontend` job 的规则（job 若抓不到则全静默）。

## 5. 缺口汇总（无日志 / 无健康检查 / 无指标覆盖的区域）

| 区域 | 日志 | 健康检查 | 指标 |
|---|---|---|---|
| 根仓 `src/` 应用 | logger 不读 LOG_LEVEL；console 残留约半 | /api/health 不查 DB/Redis | /api/metrics/prometheus 无人抓 |
| 7zi-frontend | ✅ 读 LOG_LEVEL；console 742<logger 472（仍偏高） | /api/health 不查 DB/Redis | ✅ /api/metrics 被抓 |
| websocket 服务 | 内联 logger 基本覆盖 | 仅启动 banner 提 /health（无实际路由迹象，未见 app.get('/health')，存疑） | ❌ 无端点 |
| workflow-service | ✅ logger 覆盖好 | ✅ /health + 详细版 | JSON 自研端点，非 Prometheus 格式、无人抓 |
| DB / Redis | — | 探针缺失 | ❌ 无 exporter job（规则却存在） |
| 日志聚合全局 | Loki+Promtail 在跑但 Grafana 无 Loki 数据源、prometheus 仍抓 loki:3100 | loki /ready 对齐 | 应用 stdout 无集中查询出口（除 Sentry 错误通道外） |

## 问题清单（按严重度）

### 🔴 High
- **H1 Alertmanager SMTP 主机为占位符**：`monitoring/alertmanager/alertmanager.yml:5` `smtp.example.com:587`——告警邮件全部投递失败。密码模板（:7）做对了，主机没做对。
- **H2 根仓 Prometheus 端点无抓取方**：`src/app/api/metrics/prometheus/route.ts` 已实现且鉴权良好，但 `monitoring/prometheus/prometheus.yml` 37 个 job 目标里无 `/api/metrics/prometheus`。生产若部署根仓副本（WORKSPACE_ROOT 即根仓），`7zi-frontend` job（指 `7zi-frontend:3000/api/metrics`）抓空。
- **H3 日志链路半拆**：Grafana 侧 Loki 数据源已删（datasources.yml:22-24 注释），但 `docker-compose.yml` 的 loki/promtail 服务与 prometheus.yml `loki` job 仍在跑，应用日志无可查询出口——栈在耗资源做无人看的采集；二选一收口（恢复数据源或下线服务，别留中间态）。

### 🟠 Medium
- **M1 根仓 logger 不读 LOG_LEVEL**：`src/lib/logger/index.ts:86` 只按 NODE_ENV 定级。与 frontend（`logger.ts:42`）/后端服务行为不一致，同一 `.env` 在两副本下效果不同，排障时误导。
- **M2 DB/Redis 无 exporter 但有告警规则**：`monitoring/prometheus/rules/` 的 `DatabaseHighConnections`/`DatabaseSlowQueries` 无数据源，静默失效制造虚假安全感。
- **M3 三套 logger 并存**：`src/lib/logger/`、`7zi-frontend/src/lib/logger.ts`、`7zi-frontend/src/shared/lib/logger.ts`（+ `src/lib/trace/StructuredLogger.ts` 第四套）——脱敏规则/级别语义漂移时难以同步，建议收敛到一套（或至少共享 utils 的脱敏+级别部分）。`src/lib/logger/utils.ts` 已有纯函数实现可作底座。
- **M4 console.* 残留**：根仓 `src/lib`+`src/app` 非测试 console 1184 处 ≈ logger 1268 处（audit/backup/trace/offline 等关键模块的失败路径全走裸 console，如 `src/lib/audit/audit-logger.ts:310`）；`server/` 目录 console 51 vs logger 5。建议 lint 规则禁直打（logger transport 与 scripts 豁免）。

### 🟡 Low
- **L1 双 metrics 端点路径不一致**：`/api/metrics`（frontend，容忍 query-token）vs `/api/metrics/prometheus`（根仓，已禁 query）。`7zi-frontend/src/app/api/metrics/route.ts:20` 保留 queryToken 后门，与根仓已明确"不再支持 query"（`src/app/api/metrics/prometheus/route.ts:18-20`）口径冲突，建议 frontend 跟随收严。
- **L2 metrics_token 真实文件缺失**：仓内只有 `metrics_token.example`，`7zi-frontend` job 靠它鉴权——上线 checklist 必须含"写入真实 token"，否则 job 起不来（`FrontendMetricsEndpointDown` 会告警，算有兜底）。
- **L3 健康检查不探 DB/Redis**：根仓 `/api/health`（`src/app/api/health/route.ts:52` 内存上限还是硬编码 512MB）与 frontend 版均不查依赖连接，建议 detailed 子路由补 DB/Redis ping。
- **L4 nginx healthcheck 路径存疑**：`docker-compose.dev.yml:92`/`staging:148` 探 `http://localhost/health`（非 /api/health），未运行时验证。其余 compose 的探针路径已确认对齐。
- **L5 Alertmanager 模板非标准字段**：正文 `{{ .CommonAnnotations.startsAt }}`（alertmanager.yml:41 附近）为非标准字段，渲染为空；且仅邮件单 receiver，建议补 webhook 兜底。
- **L6 websocket 服务健康端点存疑**：启动 banner 宣称 `/health`（`server/websocket-server.js:119`），静态核查未见显式路由（未通读其 http server 部分，建议人工确认一次）。

## 做得好的（维持）
- 指标端点鉴权范式统一（Bearer + fail-closed），根仓版还主动取消了 query-token，安全意识好。
- monitoring compose 8 个服务的 healthcheck 与真实端点全对齐，少见。
- Prometheus rules 40+ 条、inhibit_rules、critical 快路径（10s）配置专业。
- logger 敏感字段脱敏清单齐全，且根仓 logger 有完整单测（`src/lib/logger/__tests__/`）。
- 凭据纪律：SMTP 密码、Grafana admin（`:?` 必填）、METRICS_TOKEN 均环境注入，无明文入库。

## 建议修复顺序
1. H1 改真实 SMTP 主机（运维动作，5 分钟，上线前必做）→ 同时加一个 webhook receiver 兜底。
2. H2 在 prometheus.yml 增加根仓 job（或确认生产只跑 7zi-frontend 副本并删根仓端点的悬空预期，二选一并落字）。
3. H3 Loki 二选一收口。
4. M1 根仓 logger 读 LOG_LEVEL（3 行改动）；M2 DB/Redis exporter 或删无源规则；M4 lint 禁 console 后批量收敛。
