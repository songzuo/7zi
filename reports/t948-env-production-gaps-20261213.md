# T948 · `.env.production` 变量缺口与静默降级排查（2026-12-13，只读审计）

> 范围：对照 `.env.example`（模板）/ 生产注入链 / 代码 `process.env.*`（`src/` + `7zi-backend/` 系统扫描，共 **203** 个变量被读取）。凭据一律脱敏：本文只写变量名与「已设置/未设置」，不含任何值。未改动 `.env.production`。
> 既有结论衔接：`reports/c2-deploy-check-20261213.md` §2/§3.5（.env.production 仅6变量）、`reports/security-audit-20261213.md` §2.1/§3（k8s 明文字面量→已改为 `REPLACE_VIA_EXTERNAL_SECRETS` 占位，见其 L157）、`reports/e3-observability-20261213.md`（METRICS_TOKEN fail-closed、健康检查不探 DB/Redis）。

## 0. 结论速览

- `.env.production`：存在、权限 600、**未被 git 跟踪**（`git ls-files .env.production` 为空；`.gitignore:39 .env.*` 命中）。**无需 skip-worktree**（铁律4现状已合规）。文件内变量（仅名）：`NODE_ENV, PORT, HOSTNAME, NEXT_PUBLIC_PLAUSIBLE_ID, NEXT_PUBLIC_GITHUB_OWNER, NEXT_PUBLIC_GITHUB_REPO`（6个）。
- 🔴 **主生产注入链根本不读 `.env.production`**：根 `docker-compose.yml`（dev/staging/zero-downtime 同集）**无 `env_file`**，仅 `environment:` 里以 `${VAR:-}` 插值透传 9 个变量 + 硬编码 `NODE_ENV/PORT/HOSTNAME`，插值来源是 Compose 项目 `.env`/宿主环境/`--env-file` 参数，**不是** `.env.production` 文件本身（除非运维手动 `--env-file .env.production`，仓库脚本未见此用法）。`deploy.sh` 只 `grep` 检查 `.env.production` 里是否定义了 GA/Umami 变量（`deploy.sh:139-140`，仅 warn 不阻断）并在备份时拷贝该文件——不注入。
- 🔴 **危险静默降级变量 10 个**（见 §2），其中最重：`ENCRYPTION_MASTER_KEY`（缺失→随机临时密钥，重启后已加密数据不可解）、`AUDIT_LOG_SIGNING_KEY`（硬编码 dev 兜底）、`DATABASE_PATH`（回落 `/tmp`）。
- 🔴 **命名错配 2 个**：备链注入 `ENCRYPTION_KEY`、`SESSION_SECRET`，但代码从不读取——以为注入了加密/会话密钥，实际走临时密钥/JWT_SECRET。
- ✅ 多个密钥已是 **fail-closed**（缺失抛错/401/503/exit），优于 C2 报告写时的揣测：`JWT_SECRET`、`CSRF_SECRET(_KEY)`、`SERVICE_API_KEY`、`METRICS_TOKEN`、`REVALIDATION_SECRET`、`AGENT_ENCRYPTION_SECRET`/`SIGNATURE_SECRET`（互为兜底）。

## 1. 三方对照表

列说明：`生产注入` = 根compose主链 `docker-compose.yml`（含同集的 dev/staging/zero-downtime）/ 备链 `deploy/docker/docker-compose.prod.yml`+k8s `envFrom`(configmap+secret,仅核键名) / `.env.production` 本机声明。`缺失行为` 以主代码读取处为准。

| 变量 | .env.example | 生产注入 | 代码读取处 | 缺失行为 |
|---|---|---|---|---|
| `A2A_AGENT_ID` | ✅ | — | src/lib/agents/a2a/auth.ts:85 | 未设置该项功能不可用/空值 |
| `A2A_API_KEY` | ✅ | — | src/lib/agents/a2a/auth.ts:83 | 未设置该项功能不可用/空值 |
| `A2A_API_KEYS` | ✅ | — | src/lib/agents/a2a/auth.ts:88 | 未设置该项功能不可用/空值 |
| `A2A_BASE_URL` | ✅ | — | src/lib/agents/a2a/agent-card.ts:146 | 默认值降级 |
| `AGENT_ENCRYPTION_SECRET` | ✅ | — | src/lib/crypto/index.ts:46-48 | fail-closed(与JWT_SECRET互为兜底,二者皆缺才抛错) |
| `ALERTMANAGER_SMTP_FROM` | ✅ | — | — | 模板声明,代码未读取 |
| `ALERTMANAGER_SMTP_HOST` | ✅ | — | — | 模板声明,代码未读取 |
| `ALERTMANAGER_SMTP_PASSWORD` | ✅ | — | — | 模板声明,代码未读取 |
| `ALERTMANAGER_SMTP_USERNAME` | ✅ | — | — | 模板声明,代码未读取 |
| `ALERTMANAGER_WEBHOOK_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `ALERT_EMAIL_RECIPIENTS` | ✅ | — | src/lib/monitoring/alerts.ts:786 | 未设置该项功能不可用/空值 |
| `ALLOWED_MCP_ORIGINS` | ✅ | — | — | 模板声明,代码未读取 |
| `ALLOWED_ORIGIN` | ✅ | — | 7zi-backend/websocket-service/src/index.js:33 | ⚠️静默降级:WS缺失→http://localhost:3000 |
| `ALLOWED_ORIGINS` | ✅ | — | src/lib/middleware/cors.ts:68 | 未设置该项功能不可用/空值 |
| `ANALYZE` | ✅ | — | — | 模板声明,代码未读取 |
| `ANTHROPIC_API_KEY` | ✅ | — | src/lib/ai/providers/AnthropicProvider.ts:34 | 默认值降级 |
| `API_KEY` | ❌ | — | src/lib/ai/code/__tests__/code-reviewer.edge-cases.test.ts:269 | 未设置该项功能不可用/空值 |
| `API_TOKEN` | ✅ | — | — | 模板声明,代码未读取 |
| `APP_VERSION` | ✅ | — | src/lib/trace/StructuredLogger.ts:556 | 默认值降级 |
| `AUDIT_LOG_ASYNC_WRITE` | ✅ | — | src/lib/audit/audit-logger.ts:32 | 未设置该项功能不可用/空值 |
| `AUDIT_LOG_BATCH_INTERVAL` | ✅ | — | src/lib/audit/audit-logger.ts:34 | 默认值降级 |
| `AUDIT_LOG_BATCH_SIZE` | ✅ | — | src/lib/audit/audit-logger.ts:33 | 默认值降级 |
| `AUDIT_LOG_COMPRESSION_ENABLED` | ✅ | — | src/lib/audit-log/storage/storage-factory.ts:101 | 未设置该项功能不可用/空值 |
| `AUDIT_LOG_ENABLED` | ✅ | — | src/lib/audit/middleware.ts:48 | 未设置该项功能不可用/空值 |
| `AUDIT_LOG_FILE_PATH` | ✅ | — | src/lib/audit-log/storage/storage-factory.ts:95 | 默认值降级 |
| `AUDIT_LOG_MAX_FILE_SIZE` | ✅ | — | src/lib/audit-log/storage/storage-factory.ts:97 | 默认值降级 |
| `AUDIT_LOG_MAX_LOGS` | ✅ | — | src/lib/audit/audit-logger.ts:35 | 默认值降级 |
| `AUDIT_LOG_MEMORY_MAX_EVENTS` | ✅ | — | src/lib/audit-log/storage/storage-factory.ts:104 | 默认值降级 |
| `AUDIT_LOG_RETENTION_DAYS` | ✅ | — | src/lib/audit/audit-logger.ts:31 | 默认值降级 |
| `AUDIT_LOG_SIGNING_KEY` | ✅ | — | src/lib/audit-log/config.ts:99-101 | ⚠️静默降级:硬编码dev兜底签名密钥(生产亦然) |
| `AUDIT_LOG_STORAGE_TYPE` | ✅ | — | src/lib/audit-log/storage/storage-factory.ts:90 | 默认值降级 |
| `AUTO_INIT_CACHE` | ✅ | — | src/lib/db/query-cache-init.ts:153 | 未设置该项功能不可用/空值 |
| `AVATAR_MAX_FILE_SIZE` | ✅ | — | src/lib/storage/avatar.ts:20 | 未设置该项功能不可用/空值 |
| `AVATAR_UPLOAD_DIR` | ✅ | — | src/lib/storage/avatar.ts:18 | 默认值降级 |
| `BACKUP_DIR` | ✅ | — | src/lib/backup/paths.ts:28 | 未设置该项功能不可用/空值 |
| `BAILIAN_API_KEY` | ✅ | — | src/lib/multimodal/multimodal-service.ts:53 | 未设置该项功能不可用/空值 |
| `BAILIAN_ENDPOINT` | ✅ | — | src/lib/multimodal/multimodal-service.ts:59 | 未设置该项功能不可用/空值 |
| `BASE_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `BENCHMARK_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `BRAND` | ✅ | — | — | 模板声明,代码未读取 |
| `CAELARA_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `CATALOG_DB_FILE` | ✅ | — | — | 模板声明,代码未读取 |
| `CHECKPOINT_INTERVAL` | ✅ | — | 7zi-backend/workflow-service/src/index.js:124 | 默认值降级 |
| `CI` | ✅ | — | src/test/seo/seo-integration.test.ts:10 | 缺失=功能关闭 |
| `CJ_API_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `CJ_FULFILL_MODE` | ✅ | — | — | 模板声明,代码未读取 |
| `CJ_LOW_BALANCE_USD` | ✅ | — | — | 模板声明,代码未读取 |
| `CJ_SANDBOX` | ✅ | — | — | 模板声明,代码未读取 |
| `CJ_SYNC_TOKEN` | ✅ | — | — | 模板声明,代码未读取 |
| `COLLAB_SERVER_LOG_LEVEL` | ❌ | — | src/lib/log-aggregator/__tests__/T944-logger-boundaries.test.ts:149 | 未设置该项功能不可用/空值 |
| `CONTACT_EMAIL` | ✅ | 根compose(stage/prod同集) | src/lib/services/notification-enhanced.ts:71 | 默认值降级 |
| `CORS_ALLOWED_ORIGINS` | ✅ | — | src/middleware/cors.ts:330 | 未设置该项功能不可用/空值 |
| `CORS_DEV_ORIGINS` | ✅ | — | src/middleware/cors.ts:340 | 未设置该项功能不可用/空值 |
| `CORS_ORIGIN` | ✅ | — | 7zi-backend/workflow-service/src/index.js:40 | ⚠️静默降级:workflow缺失→origin * |
| `CORS_ORIGINS` | ✅ | — | src/lib/agents/scheduler/config/environment.ts:144 | 未设置该项功能不可用/空值 |
| `CSP_NONCE` | ✅ | — | src/lib/middleware/security-headers.ts:450 | 未设置该项功能不可用/空值 |
| `CSRF_SECRET` | ✅ | — | src/lib/security/csrf.ts:260-264 | fail-closed抛错 |
| `CSRF_SECRET_KEY` | ✅ | — | src/lib/middleware/csrf.ts:30-39 | 生产fail-closed;非生产dev兜底密钥 |
| `DAILY_BUDGET_LIMIT` | ✅ | — | src/lib/ai/routing/model-router.ts:767 | 未设置该项功能不可用/空值 |
| `DASHSCOPE_API_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `DATABASE_PATH` | ✅ | — | src/lib/db/index-unified.ts:95 | ⚠️静默降级:/tmp/7zi-database.sqlite |
| `DATABASE_URL` | ✅ | 备链:deploy/docker-prod-compose/k8s | src/lib/agents/scheduler/config/environment.ts:78,134 | ⚠️静默降级:仅scheduler子系统读,缺失回落localhost默认串 |
| `DATADOG_API_KEY` | ✅ | — | src/lib/api/error-logger.ts:355 | 未设置该项功能不可用/空值 |
| `DEEPSEEK_API_KEY` | ✅ | — | src/lib/ai/providers/DeepSeekProvider.ts:41 | 默认值降级 |
| `DEFAULT_MODEL_ID` | ✅ | — | src/lib/ai/routing/model-router.ts:759 | 未设置该项功能不可用/空值 |
| `DEFAULT_PAGE_SIZE` | ✅ | — | src/lib/db/pagination.ts:304 | 默认值降级 |
| `DEFAULT_STRATEGY` | ✅ | — | src/lib/ai/routing/model-router.ts:763 | 未设置该项功能不可用/空值 |
| `DEFAULT_TIMEOUT` | ✅ | — | 7zi-backend/workflow-service/src/index.js:125 | 默认值降级 |
| `DINGTALK_ENABLED` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:450 | 缺失=功能关闭 |
| `DINGTALK_MSG_TYPE` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:458 | 未设置该项功能不可用/空值 |
| `DINGTALK_SECRET` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:456 | 未设置该项功能不可用/空值 |
| `DINGTALK_WEBHOOK_URL` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:455 | 默认值降级 |
| `DISABLE_REACT_COMPILER` | ✅ | — | — | 模板声明,代码未读取 |
| `E2E_BASE_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `EMAIL_ALERTING_ENABLED` | ✅ | — | src/lib/alerting/__tests__/alerting-channels.coverage.test.ts:259 | 未设置该项功能不可用/空值 |
| `EMAIL_API_KEY` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:381 | 默认值降级 |
| `EMAIL_BCC` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:385 | 未设置该项功能不可用/空值 |
| `EMAIL_CC` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:384 | 未设置该项功能不可用/空值 |
| `EMAIL_ENABLED` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:373 | 缺失=功能关闭 |
| `EMAIL_FROM` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:382 | 默认值降级 |
| `EMAIL_PROVIDER` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:379 | 未设置该项功能不可用/空值 |
| `EMAIL_RECIPIENTS` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:383 | 未设置该项功能不可用/空值 |
| `EMAIL_RECIPIENTS_ALL` | ✅ | — | — | 模板声明,代码未读取 |
| `EMAIL_RECIPIENTS_P0` | ✅ | — | — | 模板声明,代码未读取 |
| `EMAIL_RECIPIENTS_P1` | ✅ | — | — | 模板声明,代码未读取 |
| `EMAIL_RECIPIENTS_P2` | ✅ | — | — | 模板声明,代码未读取 |
| `EMAIL_RECIPIENTS_P3` | ✅ | — | — | 模板声明,代码未读取 |
| `EMAIL_RETRY_BACKOFF_MULTIPLIER` | ❌ | — | src/config/__tests__/T934-email.test.ts:197 | 未设置该项功能不可用/空值 |
| `EMAIL_RETRY_DELAY_MS` | ❌ | — | src/config/__tests__/T934-email.test.ts:196 | 未设置该项功能不可用/空值 |
| `EMAIL_RETRY_MAX_ATTEMPTS` | ❌ | — | src/config/__tests__/T934-email.test.ts:195 | 未设置该项功能不可用/空值 |
| `EMAIL_SENDER_EMAIL` | ✅ | — | src/config/email.ts:223 | 默认值降级 |
| `EMAIL_SENDER_NAME` | ✅ | — | src/config/email.ts:222 | 默认值降级 |
| `EMAIL_SMTP_HOST` | ✅ | — | — | 模板声明,代码未读取 |
| `EMAIL_SMTP_PASS` | ✅ | — | — | 模板声明,代码未读取 |
| `EMAIL_SMTP_PORT` | ✅ | — | — | 模板声明,代码未读取 |
| `EMAIL_SMTP_USER` | ✅ | — | — | 模板声明,代码未读取 |
| `EMAIL_SUBJECT_PREFIX` | ✅ | — | src/config/email.ts:226 | 默认值降级 |
| `ENABLE_CACHE` | ✅ | — | src/lib/ai/routing/model-router.ts:782 | 未设置该项功能不可用/空值 |
| `ENABLE_COST_OPTIMIZATION` | ✅ | — | src/lib/ai/routing/model-router.ts:778 | 未设置该项功能不可用/空值 |
| `ENABLE_DB_PERFORMANCE_LOGGING` | ✅ | — | src/lib/db/index-unified.ts:385 | 缺失=功能关闭 |
| `ENABLE_FALLBACK` | ✅ | — | src/lib/ai/routing/model-router.ts:786 | 未设置该项功能不可用/空值 |
| `ENABLE_HSTS` | ✅ | — | src/lib/middleware/security-headers.ts:325 | 缺失=功能关闭 |
| `ENABLE_REACT_COMPILER` | ✅ | — | src/lib/react-compiler/config/compiler.config.ts:47 | 缺失=功能关闭 |
| `ENABLE_REDIS_RATE_LIMIT` | ✅ | — | src/lib/rate-limit/storage-factory.ts:85-88 | ⚠️静默降级:非true→内存限流(多实例不共享) |
| `ENABLE_SENTRY_TEST` | ✅ | — | src/app/api/sentry-test/route.ts:13 | 未设置该项功能不可用/空值 |
| `ENCRYPTION_MASTER_KEY` | ✅ | — | src/lib/security/encryption.ts:82,90 | ⚠️静默降级:随机生成临时主密钥,重启数据不可解 |
| `EXPORT_DIR` | ✅ | — | src/lib/backup/paths.ts:36 | 未设置该项功能不可用/空值 |
| `FEEDBACK_MAX_FILE_SIZE` | ✅ | — | src/lib/feedback/storage.ts:12 | 未设置该项功能不可用/空值 |
| `FEEDBACK_UPLOAD_DIR` | ✅ | — | src/lib/feedback/storage.ts:11 | 默认值降级 |
| `FEISHU_ENABLED` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:437 | 缺失=功能关闭 |
| `FEISHU_MSG_TYPE` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:443 | 默认值降级 |
| `FEISHU_WEBHOOK_URL` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:442 | 默认值降级 |
| `FLUTTERWAVE_SECRET_HASH` | ✅ | — | — | 模板声明,代码未读取 |
| `FLUTTERWAVE_SECRET_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `FLUTTERWAVE_SUBACCOUNTS` | ✅ | — | — | 模板声明,代码未读取 |
| `FROM_EMAIL` | ✅ | 根compose(stage/prod同集) | src/lib/services/notification-enhanced.ts:71 | 默认值降级 |
| `GEOIP_CITY` | ✅ | — | — | 模板声明,代码未读取 |
| `GEOIP_CITY6` | ✅ | — | — | 模板声明,代码未读取 |
| `GEOIP_COUNTRY` | ✅ | — | — | 模板声明,代码未读取 |
| `GEOIP_DATA_DIR` | ✅ | — | — | 模板声明,代码未读取 |
| `GITHUB_ACTIONS` | ✅ | — | — | 模板声明,代码未读取 |
| `GITHUB_TOKEN` | ✅ | — | src/lib/api/github-helper.ts:81 | 未设置该项功能不可用/空值 |
| `GOOGLE_API_KEY` | ✅ | — | src/lib/ai/providers/GeminiProvider.ts:38 | 默认值降级 |
| `GUAIKEI_API_TOKEN` | ✅ | — | — | 模板声明,代码未读取 |
| `HOME` | ❌ | — | 7zi-backend/websocket/__tests__/server.integration.test.js:46 | 未设置该项功能不可用/空值 |
| `HOSTNAME` | ✅ | .env.production本机文件(仅声明)；根compose(stage/prod同集) | — | 模板声明,代码未读取 |
| `IMPORT_MAX_CONCURRENT` | ✅ | — | src/lib/import/import-service.ts:38 | 未设置该项功能不可用/空值 |
| `JWT_AUDIENCE` | ✅ | — | src/lib/middleware/user-rate-limit.ts:78 | 默认值降级 |
| `JWT_ISSUER` | ✅ | — | src/lib/middleware/user-rate-limit.ts:74 | 默认值降级 |
| `JWT_SECRET` | ✅ | 备链:deploy/docker-prod-compose/k8s | src/lib/auth/jwt.ts:83-88 抛错 | fail-closed(主鉴权抛错; WS生产exit; 限流验签降级匿名) |
| `KEY` | ❌ | — | src/lib/ai/code/__tests__/code-reviewer.edge-cases.test.ts:106 | 未设置该项功能不可用/空值 |
| `LOG_AGGREGATOR_LOG_LEVEL` | ❌ | — | src/lib/log-aggregator/__tests__/T944-logger-boundaries.test.ts:75 | 未设置该项功能不可用/空值 |
| `LOG_ENDPOINT` | ✅ | — | — | 模板声明,代码未读取 |
| `LOG_LEVEL` | ✅ | 备链:deploy/docker-prod-compose/k8s | src/lib/logger/index.ts:94 | 未设置该项功能不可用/空值 |
| `MAX_CONCURRENT_REQUESTS` | ✅ | — | src/lib/ai/routing/model-router.ts:771 | 未设置该项功能不可用/空值 |
| `MAX_PAGE_SIZE` | ✅ | — | src/lib/db/pagination.ts:305 | 默认值降级 |
| `MAX_PARALLEL_TASKS` | ✅ | — | 7zi-backend/workflow-service/src/index.js:123 | 默认值降级 |
| `MAX_PARTICIPANTS_PER_ROOM` | ✅ | — | src/lib/voice-meeting/signaling.ts:187 | 默认值降级 |
| `MCP_API_KEYS` | ✅ | — | — | 模板声明,代码未读取 |
| `MCP_DEBUG` | ✅ | — | src/lib/mcp/cli.ts:22 | 缺失=功能关闭 |
| `METRICS_TOKEN` | ✅ | 根compose(stage/prod同集) | src/app/api/metrics/prometheus/route.ts:28-31 | 生产fail-closed 401;非生产放行 |
| `MIDDLEWARE_SIGNATURE_SECRET` | ✅ | — | — | 模板声明,代码未读取 |
| `MINIMAX_API_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `MIN_MARGIN_USD` | ✅ | — | — | 模板声明,代码未读取 |
| `MIN_PROFIT_USD` | ✅ | — | — | 模板声明,代码未读取 |
| `MULTIMODAL_PREFERRED_PROVIDER` | ✅ | — | src/lib/multimodal/multimodal-service.ts:70 | 未设置该项功能不可用/空值 |
| `NEXT_PHASE` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_API_URL` | ✅ | — | src/proxy.ts:177 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_APP_URL` | ✅ | — | src/proxy.ts:176 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_APP_VERSION` | ✅ | — | src/lib/monitoring/index.ts:328 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_BAIDU_ID` | ✅ | 根compose(stage/prod同集) | src/components/Analytics.tsx:58 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_BRAND` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_EMAILJS_PUBLIC_KEY` | ✅ | — | src/lib/emailjs.ts:23 | 默认值降级 |
| `NEXT_PUBLIC_EMAILJS_SERVICE_ID` | ✅ | — | src/lib/emailjs.ts:26 | 默认值降级 |
| `NEXT_PUBLIC_EMAILJS_TEMPLATE_ID` | ✅ | — | src/lib/emailjs.ts:29 | 默认值降级 |
| `NEXT_PUBLIC_GA_ID` | ✅ | 根compose(stage/prod同集) | src/components/Analytics.tsx:48 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_GITHUB_OWNER` | ✅ | .env.production本机文件(仅声明) | src/lib/api/github-helper.ts:77 | 默认值降级 |
| `NEXT_PUBLIC_GITHUB_REPO` | ✅ | .env.production本机文件(仅声明) | src/lib/api/github-helper.ts:78 | 默认值降级 |
| `NEXT_PUBLIC_MONITORING_API_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_MONITORING_API_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_NOTIFICATION_SOCKET_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_OPENAI_API_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_PLAUSIBLE_ID` | ✅ | .env.production本机文件(仅声明)；根compose(stage/prod同集) | src/components/Analytics.tsx:55 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_REACT_COMPILER_ENABLED` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_REALTIME_WS_URL` | ✅ | — | src/lib/hooks/useRealtimeAnalytics.ts:25 | 默认值降级 |
| `NEXT_PUBLIC_SENTRY_DEBUG` | ✅ | — | src/lib/monitoring/sentry-test.ts:13 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_SENTRY_DSN` | ✅ | — | src/lib/__tests__/T862-server-init-bootstrap.test.ts:129 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | ✅ | — | src/lib/monitoring/sentry-test.ts:53 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_SENTRY_RELEASE` | ✅ | — | src/lib/monitoring/health.ts:37 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_SITE_URL` | ✅ | — | src/lib/seo-metadata.ts:8 | 默认值降级 |
| `NEXT_PUBLIC_STT_API_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_STT_WEBSOCKET_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_TOKEN_ENCRYPTION` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_UMAMI_ID` | ✅ | 根compose(stage/prod同集) | src/components/Analytics.tsx:51 | 未设置该项功能不可用/空值 |
| `NEXT_PUBLIC_UMAMI_URL` | ✅ | 根compose(stage/prod同集) | src/components/Analytics.tsx:52 | 默认值降级 |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_WEBSOCKET_URL` | ✅ | — | src/lib/realtime/useTaskRealtime.ts:55 | 默认值降级 |
| `NEXT_PUBLIC_WEB_VITALS_API_URL` | ✅ | — | src/lib/monitoring/web-vitals.ts:265 | 默认值降级 |
| `NEXT_PUBLIC_WHISPER_ENDPOINT` | ✅ | — | — | 模板声明,代码未读取 |
| `NEXT_PUBLIC_WS_URL` | ✅ | — | src/hooks/useWebSocket.ts:70 | 未设置该项功能不可用/空值 |
| `NODE_ENV` | ✅ | .env.production本机文件(仅声明)；根compose(stage/prod同集) | src/proxy.ts:335 | 未设置该项功能不可用/空值 |
| `NOTIFICATION_SOCKET_PORT` | ✅ | — | — | 模板声明,代码未读取 |
| `NO_COLOR` | ✅ | — | — | 模板声明,代码未读取 |
| `OEN_INGEST_TOKEN` | ✅ | — | — | 模板声明,代码未读取 |
| `OPENAI_API_KEY` | ✅ | — | src/lib/ai/providers/OpenAIProvider.ts:41 | 默认值降级 |
| `PASSWORD` | ❌ | — | src/lib/ai/code/__tests__/code-reviewer.edge-cases.test.ts:270 | 未设置该项功能不可用/空值 |
| `PATH` | ❌ | — | 7zi-backend/websocket/__tests__/server.integration.test.js:45 | 未设置该项功能不可用/空值 |
| `PAYSTACK_PUBLIC_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `PAYSTACK_SECRET_HASH` | ✅ | — | — | 模板声明,代码未读取 |
| `PAYSTACK_SECRET_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `PAYSTACK_SPLIT_CODE` | ✅ | — | — | 模板声明,代码未读取 |
| `PAY_CONFIG_FILE` | ✅ | — | — | 模板声明,代码未读取 |
| `PAY_CURRENCY` | ✅ | — | — | 模板声明,代码未读取 |
| `PAY_FEE_PCT` | ✅ | — | — | 模板声明,代码未读取 |
| `PAY_FX_GHS` | ✅ | — | — | 模板声明,代码未读取 |
| `PAY_FX_NGN` | ✅ | — | — | 模板声明,代码未读取 |
| `PAY_PROVIDER` | ✅ | — | — | 模板声明,代码未读取 |
| `PERF_AUDIT_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `PORT` | ✅ | .env.production本机文件(仅声明)；根compose(stage/prod同集) | src/lib/agents/scheduler/config/environment.ts:143 | 默认值降级 |
| `PRICE_MARKUP_PCT` | ✅ | — | — | 模板声明,代码未读取 |
| `PRICE_MIN_ADD_USD` | ✅ | — | — | 模板声明,代码未读取 |
| `PROFIT_RETAIN_PCT` | ✅ | — | — | 模板声明,代码未读取 |
| `PUBLIC_BASE_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `PWD` | ✅ | — | — | 模板声明,代码未读取 |
| `QUERY_CACHE_WARMUP_BATCH_SIZE` | ✅ | — | src/lib/db/query-cache-config.ts:234 | 默认值降级 |
| `QUERY_CACHE_WARMUP_CONCURRENCY` | ✅ | — | src/lib/db/query-cache-config.ts:235 | 默认值降级 |
| `QUERY_CACHE_WARMUP_ENABLED` | ✅ | — | src/lib/db/query-cache-config.ts:29 | 未设置该项功能不可用/空值 |
| `QUERY_CACHE_WARMUP_ON_STARTUP` | ✅ | — | src/lib/db/query-cache-config.ts:30 | 缺失=功能关闭 |
| `RATE_LIMIT_AUTH_MAX` | ✅ | — | — | 模板声明,代码未读取 |
| `RATE_LIMIT_BY` | ✅ | — | src/lib/rate-limit/config.ts:60 | 默认值降级 |
| `RATE_LIMIT_CACHE_TTL` | ✅ | — | src/lib/rate-limit/config.ts:62 | 默认值降级 |
| `RATE_LIMIT_DB_DIR` | ✅ | — | src/lib/rate-limit-dashboard/database.ts:31 | 未设置该项功能不可用/空值 |
| `RATE_LIMIT_DB_PATH` | ✅ | — | src/lib/rate-limit-dashboard/database.ts:32 | 未设置该项功能不可用/空值 |
| `RATE_LIMIT_FAIL_OPEN` | ✅ | — | src/lib/rate-limit/config.ts:61 | ⚠️静默降级:缺失默认fail-open(Redis故障放行) |
| `RATE_LIMIT_GENERAL_MAX` | ✅ | — | — | 模板声明,代码未读取 |
| `RATE_LIMIT_KEY_PREFIX` | ✅ | — | src/lib/rate-limiting-gateway/__tests__/redis-adapter.test.ts:483 | 未设置该项功能不可用/空值 |
| `RATE_LIMIT_MAX_REQUESTS` | ✅ | — | src/lib/rate-limit/config.ts:58 | 默认值降级 |
| `RATE_LIMIT_REDIS_ENABLED` | ✅ | — | — | 模板声明,代码未读取 |
| `RATE_LIMIT_TASKS_MAX` | ✅ | — | — | 模板声明,代码未读取 |
| `RATE_LIMIT_WINDOW_MS` | ✅ | — | src/lib/rate-limit/config.ts:57 | 默认值降级 |
| `REACT_COMPILER_EXCLUDE_PATTERNS` | ✅ | — | — | 模板声明,代码未读取 |
| `REACT_COMPILER_MODE` | ✅ | — | src/lib/react-compiler/config/compiler.config.ts:48 | 未设置该项功能不可用/空值 |
| `REDIS_CLUSTER_NODES` | ✅ | — | src/lib/rate-limiting-gateway/__tests__/redis-adapter.test.ts:484 | 未设置该项功能不可用/空值 |
| `REDIS_CLUSTER_URL` | ✅ | — | src/app/api/rate-limit/route.ts:21 | 未设置该项功能不可用/空值 |
| `REDIS_DB` | ✅ | — | src/lib/redis/client.ts:39 | 默认值降级 |
| `REDIS_ENABLE_READY_CHECK` | ✅ | — | — | 模板声明,代码未读取 |
| `REDIS_HOST` | ✅ | 备链:deploy/docker-prod-compose/k8s | src/lib/redis/client.ts:24-36 | ⚠️静默降级:同上(与REDIS_URL二选一) |
| `REDIS_MAX_RETRIES` | ✅ | — | — | 模板声明,代码未读取 |
| `REDIS_PASSWORD` | ✅ | 备链:deploy/docker-prod-compose/k8s | src/lib/redis/client.ts:38 | 未设置该项功能不可用/空值 |
| `REDIS_PORT` | ✅ | 备链:deploy/docker-prod-compose/k8s | src/lib/redis/client.ts:37 | 默认值降级 |
| `REDIS_RETRY_DELAY_MS` | ✅ | — | — | 模板声明,代码未读取 |
| `REDIS_TLS` | ✅ | — | — | 模板声明,代码未读取 |
| `REDIS_TLS_CA` | ✅ | — | — | 模板声明,代码未读取 |
| `REDIS_TLS_CERT` | ✅ | — | — | 模板声明,代码未读取 |
| `REDIS_TLS_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `REDIS_URL` | ✅ | 备链:deploy/docker-prod-compose/k8s | src/lib/redis/client.ts:24-26 | ⚠️静默降级:无Redis→限流/缓存走内存态 |
| `RESEND_API_KEY` | ✅ | 根compose(stage/prod同集) | src/lib/services/notification-enhanced.ts:70 | 未设置该项功能不可用/空值 |
| `REVALIDATION_SECRET` | ✅ | — | src/app/api/revalidate/route.ts:22 | fail-closed 401 |
| `SCHEDULER_TEST_PORT` | ✅ | — | src/lib/agents/scheduler/config/environment.ts:114 | 未设置该项功能不可用/空值 |
| `SECRET` | ❌ | — | src/lib/plugins/marketplace/__tests__/PluginSecurity.test.ts:121 | 未设置该项功能不可用/空值 |
| `SEED_SECRET` | ✅ | — | — | 模板声明,代码未读取 |
| `SENTRY_DSN` | ✅ | 备链:deploy/docker-prod-compose/k8s | src/lib/api/error-logger.ts:336 | 未设置该项功能不可用/空值 |
| `SENTRY_PROFILES_SAMPLE_RATE` | ✅ | — | — | 模板声明,代码未读取 |
| `SENTRY_RELEASE` | ✅ | — | — | 模板声明,代码未读取 |
| `SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE` | ✅ | — | src/lib/monitoring/sentry-test.ts:58 | 未设置该项功能不可用/空值 |
| `SENTRY_REPLAYS_SESSION_SAMPLE_RATE` | ✅ | — | src/lib/monitoring/sentry-test.ts:57 | 未设置该项功能不可用/空值 |
| `SENTRY_TRACES_SAMPLE_RATE` | ✅ | — | src/lib/monitoring/sentry-test.ts:56 | 未设置该项功能不可用/空值 |
| `SERVICE_API_KEY` | ✅ | — | 7zi-backend/workflow-service/src/index.js:42,83-88 | 生产fail-closed 503;非生产401 |
| `SESSION_SECRET` | ✅ | 备链:deploy/docker-prod-compose/k8s | — | 模板声明,代码未读取 |
| `SHOP_DB_FILE` | ✅ | — | — | 模板声明,代码未读取 |
| `SIGNATURE_SECRET` | ✅ | — | src/lib/security/signature.ts:368-370 | fail-closed(JWT_SECRET兜底,皆缺抛错) |
| `SILICONFLOW_API_KEY` | ✅ | — | src/lib/ai/providers/SiliconFlowProvider.ts:75 | 默认值降级 |
| `SKIP_DB_INIT` | ✅ | — | — | 模板声明,代码未读取 |
| `SLACK_` | ❌ | — | src/lib/monitoring/alert/channels/__tests__/T879-slack.test.ts:9 | 未设置该项功能不可用/空值 |
| `SLACK_ALERTING_ENABLED` | ✅ | — | src/lib/alerting/SlackAlertService.ts:553 | 未设置该项功能不可用/空值 |
| `SLACK_ALERT_MIN_LEVEL` | ✅ | — | src/lib/alerting/SlackAlertService.ts:565 | 默认值降级 |
| `SLACK_BOT_TOKEN` | ✅ | — | — | 模板声明,代码未读取 |
| `SLACK_CHANNEL` | ✅ | — | src/lib/alerting/SlackAlertService.ts:566 | 未设置该项功能不可用/空值 |
| `SLACK_CHANNEL_DEFAULT` | ✅ | — | — | 模板声明,代码未读取 |
| `SLACK_CHANNEL_P0` | ✅ | — | — | 模板声明,代码未读取 |
| `SLACK_CHANNEL_P1` | ✅ | — | — | 模板声明,代码未读取 |
| `SLACK_CHANNEL_P2` | ✅ | — | — | 模板声明,代码未读取 |
| `SLACK_CHANNEL_P3` | ✅ | — | — | 模板声明,代码未读取 |
| `SLACK_ENABLED` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:392 | 缺失=功能关闭 |
| `SLACK_ICON` | ✅ | — | — | 模板声明,代码未读取 |
| `SLACK_ICON_EMOJI` | ✅ | — | src/lib/alerting/SlackAlertService.ts:568 | 默认值降级 |
| `SLACK_MENTION_CRITICAL` | ✅ | — | src/lib/monitoring/alert/channels/slack.ts:148 | 未设置该项功能不可用/空值 |
| `SLACK_RETRY_BACKOFF` | ✅ | — | src/lib/alerting/SlackAlertService.ts:572 | 默认值降级 |
| `SLACK_RETRY_DELAY_MS` | ✅ | — | src/lib/alerting/SlackAlertService.ts:571 | 默认值降级 |
| `SLACK_RETRY_MAX_ATTEMPTS` | ✅ | — | src/lib/alerting/SlackAlertService.ts:570 | 默认值降级 |
| `SLACK_USERNAME` | ✅ | — | src/lib/alerting/SlackAlertService.ts:567 | 默认值降级 |
| `SLACK_WEBHOOK_URL` | ✅ | — | src/lib/alerting/SlackAlertService.ts:552 | 默认值降级 |
| `SMS_API_KEY` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:473 | 未设置该项功能不可用/空值 |
| `SMS_API_SECRET` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:474 | 未设置该项功能不可用/空值 |
| `SMS_ENABLED` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:466 | 缺失=功能关闭 |
| `SMS_GATEWAY_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `SMS_PHONES` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:477 | 未设置该项功能不可用/空值 |
| `SMS_PROVIDER` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:472 | 默认值降级 |
| `SMS_RECIPIENTS_ALL` | ✅ | — | — | 模板声明,代码未读取 |
| `SMS_RECIPIENTS_P0` | ✅ | — | — | 模板声明,代码未读取 |
| `SMS_RECIPIENTS_P1` | ✅ | — | — | 模板声明,代码未读取 |
| `SMS_RECIPIENTS_P2` | ✅ | — | — | 模板声明,代码未读取 |
| `SMS_RECIPIENTS_P3` | ✅ | — | — | 模板声明,代码未读取 |
| `SMS_SENDER_ID` | ✅ | — | — | 模板声明,代码未读取 |
| `SMS_SIGN_NAME` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:475 | 默认值降级 |
| `SMS_TEMPLATE_CODE` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:476 | 未设置该项功能不可用/空值 |
| `SMTP_FROM` | ✅ | — | — | 模板声明,代码未读取 |
| `SMTP_HOST` | ✅ | — | src/config/email.ts:210 | 默认值降级 |
| `SMTP_PASS` | ✅ | — | src/config/email.ts:214 | 默认值降级 |
| `SMTP_PORT` | ✅ | — | src/config/email.ts:211 | 默认值降级 |
| `SMTP_REJECT_UNAUTHORIZED` | ❌ | — | src/config/__tests__/T934-email.test.ts:117 | 未设置该项功能不可用/空值 |
| `SMTP_SECURE` | ❌ | — | src/config/__tests__/T928-email.test.ts:67 | 未设置该项功能不可用/空值 |
| `SMTP_USER` | ✅ | — | src/config/email.ts:213 | 默认值降级 |
| `SPLIT_ENABLED` | ✅ | — | — | 模板声明,代码未读取 |
| `STRIPE_SECRET_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `TELEGRAM_BOT_TOKEN` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:412 | 默认值降级 |
| `TELEGRAM_CHAT_ID` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:413 | 默认值降级 |
| `TELEGRAM_ENABLED` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:407 | 缺失=功能关闭 |
| `TELEGRAM_PARSE_MODE` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:414 | 默认值降级 |
| `TRUST_PROXY_IDENTITY_HEADERS` | ✅ | — | src/lib/tenant/identity.ts:30 | 缺失=功能关闭 |
| `VAPID_EMAIL` | ✅ | — | — | 模板声明,代码未读取 |
| `VAPID_PRIVATE_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `VERBOSE` | ✅ | — | — | 模板声明,代码未读取 |
| `VOLCENGINE_API_KEY` | ✅ | — | src/lib/multimodal/multimodal-service.ts:40 | 未设置该项功能不可用/空值 |
| `VOLCENGINE_REGION` | ✅ | — | src/lib/multimodal/multimodal-service.ts:46 | 默认值降级 |
| `WARM_BUDGET_MS` | ✅ | — | — | 模板声明,代码未读取 |
| `WARM_LIMIT` | ✅ | — | — | 模板声明,代码未读取 |
| `WEAVIATE_API_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `WEAVIATE_ENDPOINT` | ✅ | — | — | 模板声明,代码未读取 |
| `WEBHOOK_ENABLED` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:422 | 缺失=功能关闭 |
| `WEBHOOK_FORMAT` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:429 | 默认值降级 |
| `WEBHOOK_HEADERS` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:430 | 未设置该项功能不可用/空值 |
| `WEBHOOK_METHOD` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:428 | 默认值降级 |
| `WEBHOOK_SECRET` | ✅ | — | — | 模板声明,代码未读取 |
| `WEBHOOK_URL` | ✅ | — | src/lib/monitoring/alert/channels/channels.ts:427 | 默认值降级 |
| `WF_PORT` | ❌ | — | 7zi-backend/workflow-engine/__tests__/port.test.js:40 | 未设置该项功能不可用/空值 |
| `WORKFLOW_TEST_PORT` | ❌ | — | 7zi-backend/workflow-service/test/http.test.js:9 | 默认值降级 |
| `WS_ALLOW_DEMO` | ✅ | — | 7zi-backend/websocket-service/src/index.js:36 | 缺失=功能关闭 |
| `WS_PORT` | ❌ | — | 7zi-backend/websocket/__tests__/config.test.js:77 | 未设置该项功能不可用/空值 |
| `WS_STRICT_AUTH` | ✅ | — | 7zi-backend/websocket/websocket-server.js:81 | 默认值降级 |
| `WS_URL` | ✅ | — | — | 模板声明,代码未读取 |
| `X` | ❌ | — | src/lib/plugins/marketplace/__tests__/PluginSecurity.test.ts:237 | 未设置该项功能不可用/空值 |
| `X_ACCESS_TOKEN` | ✅ | — | — | 模板声明,代码未读取 |
| `X_ACCESS_TOKEN_SECRET` | ✅ | — | — | 模板声明,代码未读取 |
| `X_API_KEY` | ✅ | — | — | 模板声明,代码未读取 |
| `X_API_SECRET` | ✅ | — | — | 模板声明,代码未读取 |
| `ZHIPU_API_KEY` | ✅ | — | src/lib/ai/providers/ZhipuProvider.ts:41 | 默认值降级 |
| `ZI_TOKEN` | ✅ | — | — | 模板声明,代码未读取 |
| `npm_package_version` | ❌ | — | src/app/api/health/route.ts:62 | 默认值降级 |

## 2. 🔴 危险降级清单（10）

| # | 变量 | 证据 file:line | 缺失时实际行为 | 风险 |
|---|---|---|---|---|
| 1 | `ENCRYPTION_MASTER_KEY` | `src/lib/security/encryption.ts:82,90` | `|| this.generateMasterKey()` 随机生成并 warn（生产亦然） | 重启/多实例密钥不一致，已加密数据不可解；且 e2e 不报错难察觉 |
| 2 | `AUDIT_LOG_SIGNING_KEY` | `src/lib/audit-log/config.ts:99-101` | 回落硬编码 `dev-audit-log-signing-key-…`（源码公开常量） | 审计日志签名可伪造，取证链失效 |
| 3 | `DATABASE_PATH` | `src/lib/db/index-unified.ts:95`、`src/lib/db/connection-pool.ts:96` | 回落 `/tmp/7zi-database.sqlite` | 生产数据写临时目录，重启/容器重建丢库 |
| 4 | `DATABASE_URL` | `src/lib/agents/scheduler/config/environment.ts:78,134` | 回落 `postgresql://localhost:5432/…` 默认串 | scheduler 连错库/连不上仍按 dev 配置跑（仅 scheduler 子系统读此变量，主库走 DATABASE_PATH） |
| 5 | `REDIS_URL` / `REDIS_HOST` | `src/lib/redis/client.ts:24-26` | 未配置→warn 后返回 undefined，限流/缓存走内存 | 多实例限流计数不共享、重启清零 |
| 6 | `ENABLE_REDIS_RATE_LIMIT` | `src/lib/rate-limit/storage-factory.ts:85-88`、`src/lib/rate-limit/config.ts:59` | 非 `'true'` → `shouldUseRedis=false` → 内存存储 | 同上；与 #5 叠加：配了 Redis 也可能没开 |
| 7 | `RATE_LIMIT_FAIL_OPEN` | `src/lib/rate-limit/config.ts:61` | 缺失默认 fail-open（`!== 'false'`） | Redis 故障时限流放行，攻击窗口 |
| 8 | `CORS_ORIGIN` | `7zi-backend/workflow-service/src/index.js:40` | 缺失 → `origin: '*'` | 跨域全放行（该服务 /api 有 SERVICE_API_KEY 门，部分缓解） |
| 9 | `ALLOWED_ORIGIN` | `7zi-backend/websocket-service/src/index.js:33` | 缺失 → `http://localhost:3000` | 生产 WS 跨域拒绝/误配排查困难（可用性） |

（`REDIS_URL`/`REDIS_HOST` 按 2 变量计入总数 10。）

### 命名错配（注入了但代码不读）

| 变量 | 注入处 | 代码读取 | 后果 |
|---|---|---|---|
| `ENCRYPTION_KEY` | `deploy/docker/docker-compose.prod.yml:41`、k8s Secret(键名) | `src/`+`7zi-backend/` 非测试 **0 命中**；代码读的是 `ENCRYPTION_MASTER_KEY`（`src/lib/security/encryption.ts:82`） | 运维以为设了加密主密钥，实际每次启动随机生成 |
| `SESSION_SECRET` | `deploy/docker/docker-compose.prod.yml:40`、k8s Secret(键名) | 非测试 **0 命中** | 会话完整性实际依赖其他密钥，误判安全边界 |

### 已 fail-closed（缺失不静默降级，✅ 但注意可用性）

| 变量 | 行为 | 证据 |
|---|---|---|
| `JWT_SECRET` | 主鉴权抛错；WS 服务生产 `exit(1)`、短密钥(<64)亦 exit；限流验签路径降级为匿名（warn+null） | `src/lib/auth/jwt.ts:83-88`；`7zi-backend/websocket-service/src/lib/jwt-secret.js:38-55`；`src/lib/middleware/user-rate-limit.ts:66-70` |
| `CSRF_SECRET` / `CSRF_SECRET_KEY` | 抛错（后者生产缺失/过短抛错，非生产才用 dev 兜底） | `src/lib/security/csrf.ts:260-264`；`src/lib/middleware/csrf.ts:30-47` |
| `SERVICE_API_KEY` | 生产 503、非生产 401（不再有默认放行） | `7zi-backend/workflow-service/src/index.js:42,83-88` |
| `METRICS_TOKEN` | 生产 401 fail-closed | `src/app/api/metrics/prometheus/route.ts:28-31`（与 e3 报告一致） |
| `AGENT_ENCRYPTION_SECRET`、`SIGNATURE_SECRET` | 与 `JWT_SECRET` 互为兜底，皆缺才抛错 | `src/lib/crypto/index.ts:46-48`；`src/lib/security/signature.ts:368-370` |
| `REVALIDATION_SECRET` | 401 | `src/app/api/revalidate/route.ts:22` |

## 3. 数量对账

- 代码实际读取变量：**203**；`.env.example` 声明：**310**；`.env.production.example` 声明：**283**（已跟踪存在，本任务不另造模板）。
- 代码读取但 `.env.example` 未声明（19）：`API_KEY`, `COLLAB_SERVER_LOG_LEVEL`, `EMAIL_RETRY_BACKOFF_MULTIPLIER`, `EMAIL_RETRY_DELAY_MS`, `EMAIL_RETRY_MAX_ATTEMPTS`, `HOME`, `KEY`, `LOG_AGGREGATOR_LOG_LEVEL`, `PASSWORD`, `PATH`, `SECRET`, `SLACK_`, `SMTP_REJECT_UNAUTHORIZED`, `SMTP_SECURE`, `WF_PORT`, `WORKFLOW_TEST_PORT`, `WS_PORT`, `X`, `npm_package_version`
- `.env.example` 声明但代码未读取（126，多为子项目/脚本/历史预留，节选前20）：`ALERTMANAGER_SMTP_FROM`, `ALERTMANAGER_SMTP_HOST`, `ALERTMANAGER_SMTP_PASSWORD`, `ALERTMANAGER_SMTP_USERNAME`, `ALERTMANAGER_WEBHOOK_URL`, `ALLOWED_MCP_ORIGINS`, `ANALYZE`, `API_TOKEN`, `BASE_URL`, `BENCHMARK_URL`, `BRAND`, `CAELARA_KEY`, `CATALOG_DB_FILE`, `CJ_API_KEY`, `CJ_FULFILL_MODE`, `CJ_LOW_BALANCE_USD`, `CJ_SANDBOX`, `CJ_SYNC_TOKEN`, `DASHSCOPE_API_KEY`, `DISABLE_REACT_COMPILER` …
- `.env.production` 已声明 6 个；代码读取且在模板中、但既不在 `.env.production` 也不在任一生产注入链的变量共 163 个（见 §1 表「生产注入=—」行）。

## 4. `.env.production` 的 git 状态（铁律4核查）

- `git ls-files .env.production` → 空（未跟踪）；`git check-ignore` 命中 `.gitignore:39 .env.*`；权限 600。
- 结论：**合规现状，无需 `git update-index --skip-worktree`**。若将来误跟踪，须先 skip-worktree 再同步（AGENTS.md 铁律4）。本报告不含任何密钥值。

## 5. 建议注入清单（生产最小集，运维在宿主/compose `--env-file`/Secret 注入，禁止回填字面量入库）

**必注入（🔴/fail-closed 类）**：`JWT_SECRET`(≥64字符)、`ENCRYPTION_MASTER_KEY`、`AGENT_ENCRYPTION_SECRET`、`CSRF_SECRET_KEY`(≥32)、`CSRF_SECRET`、`SIGNATURE_SECRET`、`SESSION_SECRET`→改名对齐后再注入、`AUDIT_LOG_SIGNING_KEY`、`SERVICE_API_KEY`(workflow)、`METRICS_TOKEN`、`DATABASE_PATH`(持久卷路径)、`REDIS_URL`+`ENABLE_REDIS_RATE_LIMIT=true`+`RATE_LIMIT_FAIL_OPEN=false`、`NEXT_PUBLIC_SITE_URL`。
**按启用功能注入**：`RESEND_API_KEY/CONTACT_EMAIL/FROM_EMAIL`（根compose已透传）、各 AI/API Key、SMTP/Webhook/Sentry（见 §1 表）。
**注入方式三选一并写死**：①根 compose 各服务加 `env_file: [.env.production]`；②`docker compose --env-file .env.production up` 写进 deploy.sh；③k8s 用 External Secrets（已在备链预留）。三者择一，避免「文件存在但无人加载」。
**顺手修正**：备链 `ENCRYPTION_KEY`→`ENCRYPTION_MASTER_KEY`；`deploy.sh:139-140` 的 warn 应升级为对必注入清单的阻断校验；`.env.example` 中 `PWD` 等误入变量删除。
