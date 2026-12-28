# 🔐 环境变量配置指南

> 7zi Platform 环境变量完整配置说明

最后更新：2026-03-18

---

## 📋 目录

- [概述](#概述)
- [环境变量类型](#环境变量类型)
- [变量总表（自动生成）](#-变量总表由-scriptsgen-env-doc-tablemjs-生成勿手改)
- [开发环境配置](#开发环境配置)
- [生产环境配置](#生产环境配置)
- [CI/CD 配置](#cicd-配置)
- [安全最佳实践](#安全最佳实践)
- [常见问题](#常见问题)

---

## 📖 概述

### 环境变量文件

7zi Platform 使用以下环境变量文件：

| 文件              | 用途                      | 提交到 Git |
| ----------------- | ------------------------- | ---------- |
| `.env.example`    | 环境变量示例模板          | ✅ 是      |
| `.env.local`      | 本地开发环境 (优先级最高) | ❌ 否      |
| `.env.production` | 生产环境配置              | ❌ 否      |
| `.env.test`       | 测试环境配置              | ❌ 否      |

### 加载顺序

Next.js 按以下顺序加载环境变量（后加载的会覆盖前面的）：

1. `.env` (所有环境)
2. `.env.local` (所有环境，不提交到 Git)
3. `.env.[environment]` (特定环境，如 `.env.production`)
4. `.env.[environment].local` (特定环境 + 本地，如 `.env.production.local`)

**优先级**：`.local` 文件 > 特定环境文件 > 默认 `.env` 文件

---

## 🔧 环境变量类型

### 公开变量 (NEXT*PUBLIC*)

前缀为 `NEXT_PUBLIC_` 的变量会在浏览器端暴露。

**使用场景**：

- 前端直接使用的配置
- API 端点
- 第三方服务的公开密钥
- 应用元信息

**示例**：

```typescript
// 在组件中使用
const apiUrl = process.env.NEXT_PUBLIC_API_URL
```

### 私有变量

不使用 `NEXT_PUBLIC_` 前缀的变量只在服务端可用。

**使用场景**：

- API 密钥和密钥
- 数据库连接字符串
- 第三方服务私钥
- 敏感配置信息

**示例**：

```typescript
// 在 API 路由中使用
export async function GET() {
  const apiKey = process.env.API_KEY
  // ...
}
```

---

## 📚 变量总表（由 scripts/gen-env-doc-table.mjs 生成，勿手改）

> 本区块由 `node scripts/gen-env-doc-table.mjs --write` 自动生成，请勿手工编辑。
> 校验：`node scripts/gen-env-doc-table.mjs --check`
> 单一事实来源：`scripts/env-catalog.mjs`（GROUPS）。
> 如需新增/修改环境变量，请先改 `scripts/env-catalog.mjs`，再重跑生成脚本。
> 「默认值」列取自 catalog 的示例值字段（占位符，非真实密钥）。

<!-- ENV_CATALOG_TABLE_START -->

#### 应用运行时与基础配置

> 所有服务通用。NODE_ENV 决定代码路径（生产下多项校验会 fail-closed）。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `NODE_ENV` | 运行环境：development \| test \| production。生产下 JWT/安全头校验走严格分支 | required（必填） | production |
| `PORT` | HTTP 服务监听端口（主应用 / workflow-service / websocket-service） | required（必填） | 3000 |
| `HOSTNAME` | 容器/进程绑定地址（docker-compose 注入 0.0.0.0） | optional（可选） | 0.0.0.0 |
| `APP_VERSION` | 服务版本号，写入结构化日志与 /api/health 响应 | optional（可选） | 1.14.4 |
| `NEXT_PUBLIC_APP_VERSION` | 前端展示用版本号（构建期内联到浏览器） | optional（可选） | 1.14.4 |
| `npm_package_version` | npm 注入的版本号（npm 脚本运行时存在），/api/health 优先读取此项 | dev（仅开发） |  |
| `NEXT_PUBLIC_APP_URL` | 应用对外可访问的根 URL（前端绝对链接、OAuth 回调基准） | required（必填） | https://7zi.com |
| `NEXT_PUBLIC_SITE_URL` | 站点根 URL（后端生成绝对链接使用） | required（必填） | https://7zi.com |
| `NEXT_PUBLIC_API_URL` | 前端调用后端 API 的基地址 | optional（可选） | https://7zi.com/api |
| `PUBLIC_BASE_URL` | 服务端对外可访问根地址（电商子系统回调/发票链接） | optional（可选） | https://7zi.com |
| `BASE_URL` | 端到端/脚本使用的站点基地址 | dev（仅开发） | http://localhost:3000 |
| `NEXT_PHASE` | 反馈库迁移阶段标记（feedback-storage 迁移用） | dev（仅开发） |  |
| `SKIP_DB_INIT` | 跳过反馈库初始化（测试/只读环境用） | dev（仅开发） |  |
| `VERBOSE` | 维护脚本输出详细日志 | dev（仅开发） |  |
| `ANALYZE` | Next.js 构建产物分析开关（next.config.ts） | dev（仅开发） |  |
| `CI` | CI 环境标记（playwright/vitest 配置读取） | dev（仅开发） |  |
| `GITHUB_ACTIONS` | GitHub Actions 环境标记（playwright 配置读取） | dev（仅开发） |  |

#### 本地开发工具（本地 CLI 专用）

> 仅本地命令行工具使用；生产服务不读取，故不收录进 .env.production.example。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `TODO_STATE_FILE` | scripts/todo.js 的本地待办快照文件路径（用于跨进程共享状态），默认 scripts/todo-state.json | dev（仅开发） |  |

#### 数据库

> DATABASE_URL（Prisma/调度器）与 DATABASE_PATH（better-sqlite3）指向不同文件，属预期行为。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `DATABASE_URL` | Prisma 数据源 / agents-scheduler 数据库连接串（生产调度器启动校验必填） | required（必填） | postgresql://user:password@localhost:5432/agent_scheduler_prod |
| `DATABASE_PATH` | better-sqlite3 运行时数据库文件路径（src/lib/db/* 实际读取） | recommended（推荐） | /data/7zi-database.sqlite |

#### 缓存与限流

> Redis 同时服务于限流、缓存与分布式协调；启用 Redis 限流时 REDIS_* 必填。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `REDIS_URL` | Redis 完整连接串（生产调度器启动校验必填；缺失时使用 REDIS_HOST 兜底） | required（必填） | redis://:password@localhost:6379/0 |
| `REDIS_HOST` | Redis 主机名 | recommended（推荐） | localhost |
| `REDIS_PORT` | Redis 端口 | recommended（推荐） | 6379 |
| `REDIS_PASSWORD` | Redis 认证密码 | recommended（推荐） |  |
| `REDIS_DB` | Redis 逻辑库编号 | optional（可选） | 0 |
| `REDIS_CLUSTER_URL` | Redis 集群连接串（集群模式部署时使用） | optional（可选） |  |
| `REDIS_CLUSTER_NODES` | Redis 集群节点列表（逗号分隔 host:port） | optional（可选） |  |
| `ENABLE_REDIS_RATE_LIMIT` | 启用 Redis 分布式限流（true/false）。关闭时退回内存限流 | optional（可选） | true |
| `RATE_LIMIT_WINDOW_MS` | 限流窗口（毫秒） | optional（可选） | 60000 |
| `RATE_LIMIT_MAX_REQUESTS` | 窗口内最大请求数 | optional（可选） | 100 |
| `RATE_LIMIT_BY` | 限流维度：ip \| userId \| both | optional（可选） | ip |
| `RATE_LIMIT_FAIL_OPEN` | 限流存储故障时是否放行（true=放行，可用性优先） | optional（可选） | true |
| `RATE_LIMIT_CACHE_TTL` | 限流计数缓存 TTL（秒） | optional（可选） | 3600 |
| `RATE_LIMIT_KEY_PREFIX` | Redis 限流键前缀（多环境共用实例时用于隔离） | optional（可选） | 7zi:rl: |
| `RATE_LIMIT_DB_PATH` | 限流仪表盘 SQLite 数据库文件路径 | optional（可选） | /var/lib/7zi/rate-limit.sqlite |
| `RATE_LIMIT_DB_DIR` | 限流仪表盘数据库目录 | optional（可选） | /var/lib/7zi |
| `QUERY_CACHE_WARMUP_ENABLED` | 启动时预热查询缓存 | optional（可选） | false |
| `QUERY_CACHE_WARMUP_ON_STARTUP` | 服务启动时触发预热 | optional（可选） | false |
| `QUERY_CACHE_WARMUP_BATCH_SIZE` | 预热批大小 | optional（可选） | 100 |
| `QUERY_CACHE_WARMUP_CONCURRENCY` | 预热并发度 | optional（可选） | 5 |
| `AUTO_INIT_CACHE` | 首次访问时自动初始化缓存表 | optional（可选） | true |
| `ENABLE_CACHE` | AI 路由层缓存开关（false 关闭） | optional（可选） | true |

#### 队列、调度与工作流

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `SERVICE_API_KEY` | 服务间调用密钥（workflow-service 对内接口鉴权），生产必填 | required（必填） |  |
| `MAX_PARALLEL_TASKS` | 工作流并行任务上限 | optional（可选） | 5 |
| `CHECKPOINT_INTERVAL` | 工作流检查点间隔（毫秒） | optional（可选） | 30000 |
| `DEFAULT_TIMEOUT` | 工作流默认超时（毫秒） | optional（可选） | 300000 |
| `WORKFLOW_API_URL` | workflow-engine 前端开发代理目标（Vite 将 /api 代理到工作流服务；未设置时默认 http://localhost:3001） | dev（仅开发） | http://localhost:3001 |
| `SCHEDULER_TEST_PORT` | agents-scheduler 测试环境端口（仅测试用） | dev（仅开发） |  |

#### 认证、加密与安全（生产必填区）

> 缺失将导致鉴权失败、签名校验失败或服务直接抛错拒绝启动。生成方式：openssl rand -hex 32

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `JWT_SECRET` | JWT 签名密钥（≥64 字符）。生产缺失直接 FATAL 退出；≥32 字符用于加密派生 | required（必填） |  |
| `JWT_ISSUER` | JWT 签发者（iss），按需校验 | optional（可选） | 7zi |
| `JWT_AUDIENCE` | JWT 受众（aud），按需校验 | optional（可选） | 7zi |
| `CSRF_SECRET` | CSRF 令牌签名密钥（src/lib/security/csrf.ts 缺失即抛错） | required（必填） |  |
| `CSRF_SECRET_KEY` | CSRF 中间件使用的独立密钥（可与 CSRF_SECRET 不同） | recommended（推荐） |  |
| `SIGNATURE_SECRET` | Webhook/请求签名密钥（缺失时回退 JWT_SECRET，两者都无则抛错） | required（必填） |  |
| `MIDDLEWARE_SIGNATURE_SECRET` | 鉴权中间件专用签名密钥 | recommended（推荐） |  |
| `AGENT_ENCRYPTION_SECRET` | Agent 凭据加密密钥（缺失时回退 JWT_SECRET） | required（必填） |  |
| `ENCRYPTION_MASTER_KEY` | 敏感数据加密主密钥。缺失会临时生成并告警，导致历史密文不可解——生产必须固定 | required（必填） |  |
| `REVALIDATION_SECRET` | on-demand revalidate 接口密钥（防止未授权刷新缓存） | required（必填） |  |
| `SEED_SECRET` | 数据 seed 接口保护密钥（电商子系统） | required（必填） |  |
| `ALLOWED_ORIGINS` | 允许的跨域来源列表（逗号分隔）。生产必须显式列出真实域名 | required（必填） | https://7zi.com |
| `CORS_ORIGINS` | 调度器服务允许的来源列表（生产调度器启动校验必填） | required（必填） | https://7zi.com |
| `CORS_ALLOWED_ORIGINS` | Next.js 中间件层允许的来源列表（逗号分隔） | recommended（推荐） | https://7zi.com |
| `CORS_DEV_ORIGINS` | 开发环境额外放行的来源（生产留空） | dev（仅开发） | http://localhost:3000 |
| `CORS_ORIGIN` | 单一来源（工作流/WS 服务使用） | optional（可选） | https://7zi.com |
| `ALLOWED_ORIGIN` | 单一来源（websocket/workflow 服务使用） | optional（可选） | https://7zi.com |
| `ENABLE_HSTS` | 强制 HSTS 响应头（生产自动开启） | optional（可选） | true |
| `CSP_NONCE` | CSP 随机 nonce（用于 script-src 内联白名单；每次请求需动态生成） | optional（可选） |  |
| `TRUST_PROXY_IDENTITY_HEADERS` | 信任上游代理注入的身份头（true 时仅在受信代理后启用） | optional（可选） | false |
| `MCP_API_KEYS` | MCP 客户端 API Key 白名单（逗号分隔） | recommended（推荐） |  |
| `ALLOWED_MCP_ORIGINS` | MCP 允许的来源（逗号分隔） | recommended（推荐） | https://7zi.com |
| `MCP_DEBUG` | MCP CLI 调试输出 | dev（仅开发） |  |

#### 第三方 API — AI 模型

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `OPENAI_API_KEY` | OpenAI API Key | optional（可选） |  |
| `ANTHROPIC_API_KEY` | Anthropic（Claude）API Key | optional（可选） |  |
| `GOOGLE_API_KEY` | Google（Gemini）API Key | optional（可选） |  |
| `DEEPSEEK_API_KEY` | DeepSeek API Key | optional（可选） |  |
| `ZHIPU_API_KEY` | 智谱 GLM API Key | optional（可选） |  |
| `SILICONFLOW_API_KEY` | SiliconFlow 聚合 API Key | optional（可选） |  |
| `VOLCENGINE_API_KEY` | 火山引擎（豆包）API Key——多模态 provider | optional（可选） |  |
| `VOLCENGINE_REGION` | 火山引擎区域 | optional（可选） | cn-north-1 |
| `BAILIAN_API_KEY` | 阿里云百炼 API Key——多模态 provider | optional（可选） |  |
| `BAILIAN_ENDPOINT` | 百炼 OpenAI 兼容端点 | optional（可选） | https://dashscope.aliyuncs.com/compatible-mode/v1 |
| `MULTIMODAL_PREFERRED_PROVIDER` | 多模态首选 provider：volcengine \| bailian \| ... | optional（可选） | volcengine |
| `DEFAULT_MODEL_ID` | 默认模型 ID（模型路由缺省选择） | optional（可选） |  |
| `DEFAULT_STRATEGY` | 默认路由策略：cost_optimized \| balanced \| performance 等 | optional（可选） | balanced |
| `DAILY_BUDGET_LIMIT` | AI 调用日预算上限（美元） | optional（可选） | 10 |
| `MAX_CONCURRENT_REQUESTS` | AI 请求并发上限 | optional（可选） | 10 |
| `ENABLE_COST_OPTIMIZATION` | 启用成本优化路由（false 关闭） | optional（可选） | true |
| `ENABLE_FALLBACK` | 模型调用失败时允许降级到备用模型 | optional（可选） | true |
| `NEXT_PUBLIC_OPENAI_API_KEY` | 前端直连 OpenAI 的 Key（⚠ 仅限可信场景，会暴露给浏览器） | optional（可选） |  |

#### 第三方 API — 通知与告警通道

> 告警通道（Slack/SMS/Telegram/飞书/钉钉/Webhook）由 src/lib/monitoring/alert/channels 统一读取。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `SLACK_WEBHOOK_URL` | Slack Incoming Webhook URL | recommended（推荐） |  |
| `SLACK_BOT_TOKEN` | Slack Bot Token（走 Slack API 发送时需要） | optional（可选） |  |
| `SLACK_CHANNEL` | Slack 频道覆盖（留空用 webhook 默认频道） | optional（可选） |  |
| `SLACK_CHANNEL_DEFAULT` | Slack 默认告警频道 | optional（可选） |  |
| `SLACK_CHANNEL_P0` | Slack P0 级告警频道 | optional（可选） |  |
| `SLACK_CHANNEL_P1` | Slack P1 级告警频道 | optional（可选） |  |
| `SLACK_CHANNEL_P2` | Slack P2 级告警频道 | optional（可选） |  |
| `SLACK_CHANNEL_P3` | Slack P3 级告警频道 | optional（可选） |  |
| `SLACK_USERNAME` | Slack 消息显示用户名 | optional（可选） | 7zi Monitoring |
| `SLACK_ICON` | Slack 消息图标（emoji 或图片 URL） | optional（可选） | :bell: |
| `SLACK_ICON_EMOJI` | Slack emoji 图标 | optional（可选） | :bell: |
| `SLACK_MENTION_CRITICAL` | critical 级别是否 @提醒（true/false） | optional（可选） | false |
| `SLACK_ALERTING_ENABLED` | Slack 告警总开关 | optional（可选） | true |
| `SLACK_ALERT_MIN_LEVEL` | Slack 告警最低级别：info \| warning \| error \| critical | optional（可选） | warning |
| `SLACK_ENABLED` | 告警通道注册开关：Slack | optional（可选） | false |
| `SLACK_RETRY_MAX_ATTEMPTS` | Slack 发送最大重试次数 | optional（可选） | 3 |
| `SLACK_RETRY_DELAY_MS` | Slack 重试基础延迟（毫秒） | optional（可选） | 1000 |
| `SLACK_RETRY_BACKOFF` | Slack 重试退避倍数 | optional（可选） | 2 |
| `EMAIL_ENABLED` | 告警通道注册开关：邮件 | optional（可选） | false |
| `EMAIL_PROVIDER` | 邮件服务商：resend \| smtp | optional（可选） | resend |
| `EMAIL_API_KEY` | 邮件服务商 API Key（resend 等） | optional（可选） |  |
| `EMAIL_FROM` | 告警邮件发件地址 | optional（可选） | noreply@7zi.studio |
| `EMAIL_RECIPIENTS` | 邮件告警收件人（逗号分隔） | optional（可选） |  |
| `EMAIL_CC` | 邮件抄送（逗号分隔） | optional（可选） |  |
| `EMAIL_BCC` | 邮件密送（逗号分隔） | optional（可选） |  |
| `EMAIL_RECIPIENTS_ALL` | 全部级别统一收件人（逗号分隔） | optional（可选） |  |
| `EMAIL_RECIPIENTS_P0` | P0 收件人（逗号分隔） | optional（可选） |  |
| `EMAIL_RECIPIENTS_P1` | P1 收件人（逗号分隔） | optional（可选） |  |
| `EMAIL_RECIPIENTS_P2` | P2 收件人（逗号分隔） | optional（可选） |  |
| `EMAIL_RECIPIENTS_P3` | P3 收件人（逗号分隔） | optional（可选） |  |
| `EMAIL_SENDER_NAME` | 邮件发件人显示名（src/config/email.ts） | optional（可选） | 7zi System |
| `EMAIL_SENDER_EMAIL` | 邮件发件人地址（src/config/email.ts） | optional（可选） | noreply@7zi.studio |
| `EMAIL_SUBJECT_PREFIX` | 邮件主题前缀（src/config/email.ts） | optional（可选） | [7zi Alert] |
| `EMAIL_SMTP_HOST` | 告警邮件 SMTP 主机 | optional（可选） |  |
| `EMAIL_SMTP_PORT` | 告警邮件 SMTP 端口 | optional（可选） | 587 |
| `EMAIL_SMTP_USER` | 告警邮件 SMTP 用户名 | optional（可选） |  |
| `EMAIL_SMTP_PASS` | 告警邮件 SMTP 密码 | optional（可选） |  |
| `SMTP_HOST` | 通用 SMTP 主机（src/config/email.ts 读取） | optional（可选） |  |
| `SMTP_PORT` | 通用 SMTP 端口 | optional（可选） | 587 |
| `SMTP_USER` | 通用 SMTP 用户名 | optional（可选） |  |
| `SMTP_PASS` | 通用 SMTP 密码 | optional（可选） |  |
| `SMTP_FROM` | 通用 SMTP 发件地址 | optional（可选） |  |
| `ALERT_EMAIL_RECIPIENTS` | 监控告警邮件收件人（逗号分隔，对应 Alertmanager email receiver） | recommended（推荐） | admin@7zi.studio |
| `SMS_ENABLED` | 告警通道注册开关：短信 | optional（可选） | false |
| `SMS_PROVIDER` | 短信服务商标识 | optional（可选） |  |
| `SMS_API_KEY` | 短信服务商 API Key | optional（可选） |  |
| `SMS_API_SECRET` | 短信服务商 API Secret | optional（可选） |  |
| `SMS_GATEWAY_URL` | 短信网关地址（自建网关用） | optional（可选） |  |
| `SMS_SENDER_ID` | 短信发送方 ID | optional（可选） |  |
| `SMS_SIGN_NAME` | 短信签名 | optional（可选） |  |
| `SMS_TEMPLATE_CODE` | 短信模板编号 | optional（可选） |  |
| `SMS_PHONES` | 短信接收号码列表（逗号分隔） | optional（可选） |  |
| `SMS_RECIPIENTS_ALL` | 短信全部级别收件人 | optional（可选） |  |
| `SMS_RECIPIENTS_P0` | 短信 P0 收件人 | optional（可选） |  |
| `SMS_RECIPIENTS_P1` | 短信 P1 收件人 | optional（可选） |  |
| `SMS_RECIPIENTS_P2` | 短信 P2 收件人 | optional（可选） |  |
| `SMS_RECIPIENTS_P3` | 短信 P3 收件人 | optional（可选） |  |
| `TELEGRAM_ENABLED` | 告警通道注册开关：Telegram | optional（可选） | false |
| `TELEGRAM_BOT_TOKEN` | Telegram Bot Token | optional（可选） |  |
| `TELEGRAM_CHAT_ID` | Telegram 目标 Chat ID | optional（可选） |  |
| `TELEGRAM_PARSE_MODE` | Telegram 消息解析模式：HTML \| Markdown \| MarkdownV2 | optional（可选） | HTML |
| `FEISHU_ENABLED` | 告警通道注册开关：飞书 | optional（可选） | false |
| `FEISHU_WEBHOOK_URL` | 飞书自定义机器人 Webhook URL | optional（可选） |  |
| `FEISHU_MSG_TYPE` | 飞书消息类型：text \| post \| interactive | optional（可选） | text |
| `DINGTALK_ENABLED` | 告警通道注册开关：钉钉 | optional（可选） | false |
| `DINGTALK_WEBHOOK_URL` | 钉钉机器人 Webhook URL | optional（可选） |  |
| `DINGTALK_SECRET` | 钉钉加签密钥 | optional（可选） |  |
| `DINGTALK_MSG_TYPE` | 钉钉消息类型 | optional（可选） | text |
| `WEBHOOK_ENABLED` | 告警通道注册开关：通用 Webhook | optional（可选） | false |
| `WEBHOOK_URL` | 通用 Webhook 目标地址 | optional（可选） |  |
| `WEBHOOK_METHOD` | Webhook 请求方法：POST \| PUT \| GET | optional（可选） | POST |
| `WEBHOOK_FORMAT` | Webhook 载荷格式：json \| form | optional（可选） | json |
| `WEBHOOK_HEADERS` | Webhook 附加请求头（JSON 字符串） | optional（可选） |  |
| `WEBHOOK_SECRET` | Webhook 签名密钥（发送端签名校验） | optional（可选） |  |

#### 联系表单与站内通知邮件

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `RESEND_API_KEY` | Resend API Key（联系表单发送） | recommended（推荐） |  |
| `CONTACT_EMAIL` | 联系表单收件地址 | recommended（推荐） | business@7zi.studio |
| `FROM_EMAIL` | 站内通知发件地址 | recommended（推荐） | noreply@7zi.studio |

#### 可观测性（监控 / 日志 / 错误上报）

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `METRICS_TOKEN` | Prometheus 指标端点共享密钥。生产缺失时 /api/metrics* fail-closed 返回 401 | required（必填） |  |
| `LOG_LEVEL` | 统一 logger 最低级别：debug \| info \| warn \| error \| fatal（未设置时按 NODE_ENV 推导） | optional（可选） | info |
| `LOG_ENDPOINT` | 前端日志上报端点（7zi-frontend logger） | optional（可选） |  |
| `HEALTH_MEMORY_LIMIT_MB` | /api/health 内存上限（MB，正整数；0 表示不判定上限，缺省或非法时回退 512） | optional（可选） | 512 |
| `HEALTH_PROBE_TIMEOUT_MS` | 健康检查依赖探测超时（毫秒；默认 2000，非法时回退默认，最大夹到 10000） | optional（可选） | 2000 |
| `SENTRY_DSN` | Sentry 服务端 DSN | optional（可选） |  |
| `SENTRY_RELEASE` | Sentry 服务端 release 版本号 | optional（可选） |  |
| `SENTRY_TRACES_SAMPLE_RATE` | Sentry 性能采样率（0~1） | optional（可选） | 0.1 |
| `SENTRY_PROFILES_SAMPLE_RATE` | Sentry 性能剖析采样率（0~1） | optional（可选） | 0.1 |
| `SENTRY_REPLAYS_SESSION_SAMPLE_RATE` | Sentry 会话回放采样率（0~1） | optional（可选） | 0.1 |
| `SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE` | Sentry 错误回放采样率（0~1） | optional（可选） | 1.0 |
| `DATADOG_API_KEY` | Datadog API Key（错误日志转发） | optional（可选） |  |
| `ENABLE_SENTRY_TEST` | 启用 /api/sentry-test 调试端点（生产务必关闭） | optional（可选） | false |
| `ENABLE_DB_PERFORMANCE_LOGGING` | 输出数据库性能日志 | dev（仅开发） |  |

#### 审计日志

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `AUDIT_LOG_ENABLED` | 审计日志总开关 | recommended（推荐） | true |
| `AUDIT_LOG_ASYNC_WRITE` | 异步写入审计日志（true 推荐） | optional（可选） | true |
| `AUDIT_LOG_BATCH_SIZE` | 异步批量写入条数 | optional（可选） | 100 |
| `AUDIT_LOG_BATCH_INTERVAL` | 批量写入间隔（毫秒） | optional（可选） | 5000 |
| `AUDIT_LOG_MAX_LOGS` | 内存中保留的最大日志条数 | optional（可选） | 10000 |
| `AUDIT_LOG_RETENTION_DAYS` | 审计日志保留天数 | optional（可选） | 90 |
| `AUDIT_LOG_SIGNING_KEY` | 审计日志签名密钥（防篡改校验） | recommended（推荐） |  |
| `AUDIT_LOG_STORAGE_TYPE` | 存储后端：memory \| file \| database | optional（可选） | file |
| `AUDIT_LOG_FILE_PATH` | 文件存储路径 | optional（可选） | /var/log/7zi/audit.log |
| `AUDIT_LOG_MAX_FILE_SIZE` | 单个审计日志文件最大字节数（超出轮转） | optional（可选） | 104857600 |
| `AUDIT_LOG_COMPRESSION_ENABLED` | 轮转后压缩归档 | optional（可选） | true |
| `AUDIT_LOG_MEMORY_MAX_EVENTS` | 内存存储最大事件数 | optional（可选） | 1000 |

#### 实时通信 / 协作 / PWA 推送

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `WS_STRICT_AUTH` | WebSocket 强制鉴权（生产务必 true） | required（必填） | true |
| `WS_ALLOW_DEMO` | 允许演示账号连接（仅开发环境） | dev（仅开发） | false |
| `WS_URL` | WebSocket 服务地址（示例/客户端使用） | optional（可选） | wss://7zi.com/ws |
| `API_TOKEN` | WebSocket 管理器示例中的访问令牌（示例用途） | dev（仅开发） |  |
| `NEXT_PUBLIC_WS_URL` | 前端 WebSocket 地址（构建期内联） | required（必填） | wss://7zi.com/ws |
| `NEXT_PUBLIC_WEBSOCKET_URL` | 前端通用 WebSocket 地址 | optional（可选） | wss://7zi.com/ws |
| `NEXT_PUBLIC_REALTIME_WS_URL` | 实时用量统计 WebSocket 地址 | optional（可选） | wss://7zi.com/api/realtime |
| `NEXT_PUBLIC_NOTIFICATION_SOCKET_URL` | 站内通知 WebSocket 地址 | optional（可选） | wss://7zi.com/api/notifications/socket |
| `NOTIFICATION_SOCKET_PORT` | 通知 Socket 服务监听端口 | optional（可选） | 3001 |
| `MAX_PARTICIPANTS_PER_ROOM` | 语音会议房间最大人数 | optional（可选） | 10 |
| `VAPID_PRIVATE_KEY` | Web Push VAPID 私钥（生产固定，轮换会使旧订阅失效） | required（必填） |  |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Web Push VAPID 公钥（构建期内联） | required（必填） |  |
| `VAPID_EMAIL` | VAPID 联系邮箱（用于推送失效通知） | required（必填） | admin@7zi.studio |

#### 存储与上传

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `AVATAR_UPLOAD_DIR` | 头像文件存储目录（需可写） | required（必填） | /var/lib/7zi/uploads/avatars |
| `AVATAR_MAX_FILE_SIZE` | 头像文件大小上限（字节） | optional（可选） | 5242880 |
| `FEEDBACK_UPLOAD_DIR` | 反馈附件存储目录 | optional（可选） | /var/lib/7zi/uploads/feedback |
| `FEEDBACK_MAX_FILE_SIZE` | 反馈附件大小上限（字节） | optional（可选） | 10485760 |
| `BACKUP_DIR` | 备份输出目录 | optional（可选） | /var/backups/7zi |
| `EXPORT_DIR` | 数据导出输出目录 | optional（可选） | /var/exports/7zi |
| `DEFAULT_PAGE_SIZE` | 分页默认每页条数 | optional（可选） | 20 |
| `MAX_PAGE_SIZE` | 分页每页最大条数 | optional（可选） | 100 |
| `IMPORT_MAX_CONCURRENT` | 数据导入任务最大并发数 | optional（可选） | 3 |

#### 第三方集成（GitHub / 搜索 / 邮件表单 / 统计）

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `GITHUB_TOKEN` | GitHub API Token（任务看板 issue 写操作依赖；缺失则写操作不可用） | recommended（推荐） |  |
| `NEXT_PUBLIC_GITHUB_OWNER` | 任务看板目标仓库 owner | optional（可选） | songzuo |
| `NEXT_PUBLIC_GITHUB_REPO` | 任务看板目标仓库名 | optional（可选） | 7zi |
| `WEAVIATE_ENDPOINT` | Weaviate 向量库地址（知识库检索） | optional（可选） |  |
| `WEAVIATE_API_KEY` | Weaviate API Key | optional（可选） |  |
| `NEXT_PUBLIC_EMAILJS_PUBLIC_KEY` | EmailJS 公钥（前端联系表单） | optional（可选） |  |
| `NEXT_PUBLIC_EMAILJS_SERVICE_ID` | EmailJS Service ID | optional（可选） |  |
| `NEXT_PUBLIC_EMAILJS_TEMPLATE_ID` | EmailJS Template ID | optional（可选） |  |
| `NEXT_PUBLIC_GA_ID` | Google Analytics 4 测量 ID | optional（可选） |  |
| `NEXT_PUBLIC_UMAMI_ID` | Umami Analytics 网站 ID | optional（可选） |  |
| `NEXT_PUBLIC_UMAMI_URL` | Umami Analytics 服务地址 | optional（可选） | https://analytics.umami.is |
| `NEXT_PUBLIC_PLAUSIBLE_ID` | Plausible Analytics 站点 ID | optional（可选） |  |
| `NEXT_PUBLIC_BAIDU_ID` | 百度统计站点 ID | optional（可选） |  |
| `NEXT_PUBLIC_MONITORING_API_URL` | 前端监控看板 API 地址 | optional（可选） |  |
| `NEXT_PUBLIC_MONITORING_API_KEY` | 前端监控看板 API Key（会暴露给浏览器，请使用受限只读 Key） | optional（可选） |  |
| `NEXT_PUBLIC_WEB_VITALS_API_URL` | Web Vitals 上报地址 | optional（可选） |  |
| `NEXT_PUBLIC_TOKEN_ENCRYPTION` | 前端令牌加密开关（true/false） | optional（可选） | true |
| `NEXT_PUBLIC_SENTRY_DSN` | Sentry 浏览器端 DSN（公开值，可安全暴露） | optional（可选） |  |
| `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | Sentry 浏览器端环境标识 | optional（可选） | production |
| `NEXT_PUBLIC_SENTRY_RELEASE` | Sentry 浏览器端 release 版本号 | optional（可选） |  |
| `NEXT_PUBLIC_SENTRY_DEBUG` | Sentry 浏览器端调试开关（生产关闭） | optional（可选） | false |

#### Agent-to-Agent (A2A) 协议

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `A2A_BASE_URL` | A2A 对端服务基地址（Agent Card / 调用端点） | optional（可选） |  |
| `A2A_API_KEY` | A2A 调用 API Key（单 Key 模式） | optional（可选） |  |
| `A2A_API_KEYS` | A2A 调用 API Key 多值列表（逗号分隔，用于 Key 轮换期并存） | optional（可选） |  |
| `A2A_AGENT_ID` | 本 Agent 的 A2A 标识（多 Key 映射到不同 Agent） | optional（可选） | 7zi-main |

#### 语音与多模态（前端直连）

> ⚠ NEXT_PUBLIC_* 变量会被打进浏览器产物，任何放在这里的服务端密钥等同于公开。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_WHISPER_ENDPOINT` | 语音转写服务地址（前端直连） | optional（可选） |  |
| `NEXT_PUBLIC_STT_WEBSOCKET_URL` | 实时语音转写 WebSocket 地址 | optional（可选） |  |
| `NEXT_PUBLIC_STT_API_KEY` | 语音转写服务 Key（前端直连，⚠ 公开） | optional（可选） |  |

#### React Compiler（构建期）

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `ENABLE_REACT_COMPILER` | 启用 React Compiler 减少重渲染（构建期配置） | optional（可选） | false |
| `REACT_COMPILER_MODE` | 编译模式：opt-in \| opt-out \| all | optional（可选） | opt-out |
| `REACT_COMPILER_EXCLUDE_PATTERNS` | 排除目录的 glob 模式（逗号分隔） | optional（可选） |  |
| `DISABLE_REACT_COMPILER` | 关闭 React Compiler（电商子系统 next.config 读取） | optional（可选） | false |

#### 第三方技能脚本（skills/ 子目录，独立于主应用）

> 仅在启用对应 skill 时才需要；与主应用启动校验无关。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `CAELARA_KEY` | open-edge-network skill 的 Edgenet API Key | dev（仅开发） |  |
| `OEN_INGEST_TOKEN` | open-edge-network skill 的 OSINT 摄取令牌 | dev（仅开发） |  |
| `X_API_KEY` | open-edge-network skill 的 X 平台 API Key | dev（仅开发） |  |
| `X_API_SECRET` | open-edge-network skill 的 X 平台 API Secret | dev（仅开发） |  |
| `X_ACCESS_TOKEN` | open-edge-network skill 的 X 平台访问令牌 | dev（仅开发） |  |
| `X_ACCESS_TOKEN_SECRET` | open-edge-network skill 的 X 平台访问令牌密钥 | dev（仅开发） |  |
| `GUAIKEI_API_TOKEN` | shipin-zimu-tiqu skill 的转写服务令牌 | dev（仅开发） |  |
| `NO_COLOR` | shipin-zimu-tiqu skill 禁用彩色输出 | dev（仅开发） |  |

#### 性能与压测脚本（开发/CI 工具链）

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `E2E_BASE_URL` | Playwright E2E 目标站点地址 | dev（仅开发） | http://localhost:3000 |
| `BENCHMARK_URL` | 延迟压测脚本目标地址 | dev（仅开发） | http://localhost:3000 |
| `PERF_AUDIT_URL` | 性能审计脚本目标地址 | dev（仅开发） | http://localhost:3000 |

#### 电商子系统（vendor/szspd-ecommerce）

> 该子系统独立于主应用，其支付/物流配置不参与主站启动校验，但同仓部署时需一并注入。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `PAY_PROVIDER` | 支付服务商：paystack \| flutterwave \| stripe | optional（可选） |  |
| `PAY_CONFIG_FILE` | 支付配置文件路径 | optional（可选） |  |
| `PAY_CURRENCY` | 结算币种 | optional（可选） | USD |
| `PAY_FX_GHS` | 加纳塞地兑美元汇率 | optional（可选） |  |
| `PAY_FX_NGN` | 尼日利亚奈拉兑美元汇率 | optional（可选） |  |
| `PAY_FEE_PCT` | 支付手续费百分比 | optional（可选） |  |
| `PRICE_MARKUP_PCT` | 价格加价百分比 | optional（可选） |  |
| `PRICE_MIN_ADD_USD` | 最小加价金额（美元） | optional（可选） |  |
| `MIN_MARGIN_USD` | 最小利润（美元） | optional（可选） |  |
| `MIN_PROFIT_USD` | 最小利润（美元，支付配置侧） | optional（可选） |  |
| `PROFIT_RETAIN_PCT` | 利润留存比例 | optional（可选） |  |
| `SPLIT_ENABLED` | 支付分账开关 | optional（可选） | false |
| `PAYSTACK_SECRET_KEY` | Paystack 私钥 | optional（可选） |  |
| `PAYSTACK_PUBLIC_KEY` | Paystack 公钥 | optional（可选） |  |
| `PAYSTACK_SECRET_HASH` | Paystack Webhook 签名哈希 | optional（可选） |  |
| `PAYSTACK_SPLIT_CODE` | Paystack 分账代码 | optional（可选） |  |
| `FLUTTERWAVE_SECRET_KEY` | Flutterwave 私钥 | optional（可选） |  |
| `FLUTTERWAVE_SECRET_HASH` | Flutterwave Webhook 签名哈希 | optional（可选） |  |
| `FLUTTERWAVE_SUBACCOUNTS` | Flutterwave 子账户列表 | optional（可选） |  |
| `STRIPE_SECRET_KEY` | Stripe 私钥 | optional（可选） |  |
| `CJ_API_KEY` | CJ Dropshipping API Key | optional（可选） |  |
| `CJ_SYNC_TOKEN` | CJ 目录同步接口令牌 | optional（可选） |  |
| `CJ_FULFILL_MODE` | CJ 履约模式 | optional（可选） |  |
| `CJ_SANDBOX` | CJ 沙箱环境（true/false） | optional（可选） | true |
| `CJ_LOW_BALANCE_USD` | CJ 余额低于该值（美元）时告警 | optional（可选） | 20 |
| `CATALOG_DB_FILE` | 商品目录 SQLite 文件 | optional（可选） | /var/lib/7zi/catalog.db |
| `SHOP_DB_FILE` | 店铺 SQLite 文件 | optional（可选） | /var/lib/7zi/shop.db |
| `GEOIP_DATA_DIR` | geoip-lite 数据目录 | optional（可选） |  |
| `GEOIP_COUNTRY` | GeoIP 默认国家代码 | optional（可选） |  |
| `GEOIP_CITY` | GeoIP 默认城市 | optional（可选） |  |
| `GEOIP_CITY6` | GeoIP 默认城市（6 级） | optional（可选） |  |
| `PWD` | 进程工作目录（geoip 数据路径回退用，通常由 shell 自动提供） | dev（仅开发） |  |
| `NEXT_PUBLIC_BRAND` | 前端品牌标识 | optional（可选） | 7zi |
| `BRAND` | 服务端品牌标识 | optional（可选） | 7zi |
| `ZI_TOKEN` | 发布脚本令牌 | dev（仅开发） |  |
| `WARM_BUDGET_MS` | CJ 目录预热预算（毫秒） | dev（仅开发） |  |
| `WARM_LIMIT` | CJ 目录预热条数上限 | dev（仅开发） |  |

#### 数据库与中间件（容器编排注入）

> 以下变量由 deploy/docker/docker-compose*.yml 注入到容器；src/ 源码不直接读取。示例值一律留空，真实口令只放部署机的密钥管理系统或宿主机 env 文件。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `POSTGRES_USER` | PostgreSQL 容器用户名。消费点：deploy/docker/docker-compose.prod.yml:33、106（注入 app 与 postgres 容器）、:117（pg_isready 健康检查）、deploy/docker/docker-compose.dev.yml:83、93（pg_isready）、deploy/kubernetes/configmap.yaml:76、deploy/helm/openclaw/templates/deployment.yaml:90 | required（必填） |  |
| `POSTGRES_PASSWORD` | PostgreSQL 容器口令。消费点：deploy/docker/docker-compose.prod.yml:34、107、deploy/docker/docker-compose.dev.yml:84、deploy/deploy.sh:68（拒绝 CHANGE_ME_IN_PRODUCTION 占位符）、deploy/kubernetes/configmap.yaml:77（占位待外部密钥注入）、deploy/helm/openclaw/templates/deployment.yaml:92 | required（必填） |  |
| `POSTGRES_DB` | PostgreSQL 初始库名。消费点：deploy/docker/docker-compose.prod.yml:35、108、deploy/docker/docker-compose.dev.yml:85、deploy/kubernetes/configmap.yaml:21、deploy/helm/openclaw/templates/deployment.yaml:97 | required（必填） |  |
| `POSTGRES_PORT` | PostgreSQL 对宿主机发布的端口（容器内固定 5432）。消费点：deploy/docker/docker-compose.prod.yml:103（${POSTGRES_PORT:-5432}:5432 宿主端口映射）、deploy/docker/docker-compose.dev.yml:80、deploy/kubernetes/configmap.yaml:20、deploy/helm/openclaw/templates/deployment.yaml:88 | recommended（推荐） |  |

#### 开发运维工具（容器编排注入）

> 仅出现在 deploy/docker/docker-compose.dev.yml 的开发环境管理界面容器，生产编排不使用；src/ 源码不直接读取。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `PGADMIN_PORT` | pgAdmin 宿主机发布端口。消费点：deploy/docker/docker-compose.dev.yml:132（${PGADMIN_PORT:-5050}:80） | optional（可选） |  |
| `PGADMIN_EMAIL` | pgAdmin 登录邮箱。消费点：deploy/docker/docker-compose.dev.yml:135（注入 PGADMIN_DEFAULT_EMAIL=${PGADMIN_EMAIL:-admin@openclaw.dev}） | optional（可选） |  |
| `PGADMIN_PASSWORD` | pgAdmin 登录口令。消费点：deploy/docker/docker-compose.dev.yml:136（注入 PGADMIN_DEFAULT_PASSWORD=${PGADMIN_PASSWORD:-admin}） | optional（可选） |  |
| `REDIS_COMMANDER_PORT` | Redis Commander 宿主机发布端口。消费点：deploy/docker/docker-compose.dev.yml:156（${REDIS_COMMANDER_PORT:-8081}:8081） | optional（可选） |  |

#### 监控与运维（容器编排注入）

> 由 deploy/ 与 monitoring/ 的 compose 注入给 Grafana / Prometheus；src/ 源码不直接读取。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `GRAFANA_USER` | Grafana 管理员用户名。消费点：deploy/docker/docker-compose.prod.yml:284（注入 GF_SECURITY_ADMIN_USER=${GRAFANA_USER:-admin}） | recommended（推荐） |  |
| `GRAFANA_PASSWORD` | Grafana 管理员口令。消费点：deploy/docker/docker-compose.prod.yml:285（注入 GF_SECURITY_ADMIN_PASSWORD=${GRAFANA_PASSWORD}，无默认值 → 缺失即 compose 报错） | required（必填） |  |
| `GRAFANA_PORT` | Grafana 对宿主机发布的端口。消费点：deploy/docker/docker-compose.prod.yml:281（${GRAFANA_PORT:-3001}:3000） | optional（可选） |  |
| `GF_SECURITY_ADMIN_PASSWORD` | Grafana 管理员口令的编排层直供变量（区别于 GRAFANA_PASSWORD：后者是 prod compose 的注入源，本变量是 monitoring/scheduler compose 的直供变量）。消费点：monitoring/docker-compose.yml:108、deploy/scheduler/docker-compose.scheduler.yml:122（${GF_SECURITY_ADMIN_PASSWORD:?...} → 缺失即 compose 直接失败） | required（必填） |  |
| `PROMETHEUS_PORT` | Prometheus 对宿主机发布的端口。消费点：deploy/docker/docker-compose.prod.yml:248（${PROMETHEUS_PORT:-9090}:9090） | optional（可选） |  |

#### 应用功能开关与注入密钥（容器编排注入）

> 由 deploy/docker/docker-compose.prod.yml 注入进应用容器；src/ 源码不直接读取这些变量名。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `ENABLE_ANALYTICS` | 数据统计开关。消费点：deploy/docker/docker-compose.prod.yml:46（注入 app 容器，${ENABLE_ANALYTICS:-true}）、deploy/docker/docker-compose.dev.yml:34（硬编码 false）、deploy/kubernetes/configmap.yaml:34、deploy/helm/openclaw/values.yaml:164 | optional（可选） |  |
| `ENABLE_SENTRY` | Sentry 错误上报开关。消费点：deploy/docker/docker-compose.prod.yml:47（注入 app 容器，${ENABLE_SENTRY:-true}）、deploy/docker/docker-compose.dev.yml:35（硬编码 false）、deploy/kubernetes/configmap.yaml:35、deploy/helm/openclaw/values.yaml:165 | optional（可选） |  |
| `ENCRYPTION_KEY` | 容器级加密密钥（编排层注入，与源码侧的 ENCRYPTION_MASTER_KEY 是两套变量，勿混用）。消费点：deploy/docker/docker-compose.prod.yml:41（${ENCRYPTION_KEY} 无默认值 → 缺失即 compose 报错）、deploy/kubernetes/configmap.yaml:89（占位待外部密钥注入） | required（必填） |  |

#### deploy-scripts 生产编排注入（v170 单机 / cluster 集群）

> 以下变量由 deploy-scripts/docker/docker-compose.v170.yml（单机生产编排）与 deploy-scripts/cluster/docker-compose.cluster.yml（集群编排）引用；src/ 源码不直接读取这些变量名。示例值一律留空，端口类的默认值见各条说明。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `APP_PORT` | 应用容器对宿主机发布的端口。消费点：deploy-scripts/docker/docker-compose.v170.yml:29（${APP_PORT:-3000}:3000，compose 默认值 3000） | recommended（推荐） |  |
| `APP1_PORT` | 集群 app1 实例对宿主机发布的端口。消费点：deploy-scripts/cluster/docker-compose.cluster.yml:28（${APP1_PORT:-3001}:3000，compose 默认值 3001）、:331（注入监控容器的 APP_PORTS） | recommended（推荐） |  |
| `APP2_PORT` | 集群 app2 实例对宿主机发布的端口。消费点：deploy-scripts/cluster/docker-compose.cluster.yml:85（${APP2_PORT:-3002}:3000，compose 默认值 3002）、:331（注入监控容器的 APP_PORTS） | recommended（推荐） |  |
| `APP3_PORT` | 集群 app3 实例对宿主机发布的端口。消费点：deploy-scripts/cluster/docker-compose.cluster.yml:142（${APP3_PORT:-3003}:3000，compose 默认值 3003）、:331（注入监控容器的 APP_PORTS） | recommended（推荐） |  |
| `HTTP_PORT` | Nginx 对宿主机发布的 HTTP 端口。消费点：deploy-scripts/docker/docker-compose.v170.yml:147（${HTTP_PORT:-80}:80）、deploy-scripts/cluster/docker-compose.cluster.yml:281（同前，compose 默认值 80） | recommended（推荐） |  |
| `HTTPS_PORT` | Nginx 对宿主机发布的 HTTPS 端口。消费点：deploy-scripts/docker/docker-compose.v170.yml:148（${HTTPS_PORT:-443}:443）、deploy-scripts/cluster/docker-compose.cluster.yml:282（同前，compose 默认值 443） | recommended（推荐） |  |
| `REDIS_MASTER_PORT` | 集群 Redis 主节点对宿主机发布的端口。消费点：deploy-scripts/cluster/docker-compose.cluster.yml:194（${REDIS_MASTER_PORT:-6379}:6379，compose 默认值 6379） | recommended（推荐） |  |
| `REDIS_REPLICA1_PORT` | 集群 Redis 副本 1 对宿主机发布的端口。消费点：deploy-scripts/cluster/docker-compose.cluster.yml:221（${REDIS_REPLICA1_PORT:-6380}:6379，compose 默认值 6380） | recommended（推荐） |  |
| `REDIS_REPLICA2_PORT` | 集群 Redis 副本 2 对宿主机发布的端口。消费点：deploy-scripts/cluster/docker-compose.cluster.yml:251（${REDIS_REPLICA2_PORT:-6381}:6379，compose 默认值 6381） | recommended（推荐） |  |
| `ALERT_EMAIL_ENABLED` | 告警服务邮件通道开关（compose 注入 alert-service 容器）。消费点：deploy-scripts/docker/docker-compose.v170.yml:50（${ALERT_EMAIL_ENABLED:-true}）、deploy-scripts/scripts/health-check-v170.sh:223（健康检查读取该变量判断告警是否已配置） | optional（可选） |  |
| `ALERT_SLACK_ENABLED` | 告警服务 Slack 通道开关（compose 注入 alert-service 容器）。消费点：deploy-scripts/docker/docker-compose.v170.yml:51（${ALERT_SLACK_ENABLED:-false}）、deploy-scripts/scripts/health-check-v170.sh:223（同上） | optional（可选） |  |
| `ALERT_SLACK_WEBHOOK` | 告警服务使用的 Slack Webhook（compose 注入 alert-service 容器；与源码侧 SLACK_WEBHOOK_URL 是两套变量，勿混用）。消费点：deploy-scripts/docker/docker-compose.v170.yml:52（${ALERT_SLACK_WEBHOOK:-}）、:195（注入 alert-service 的 ALERT_SLACK_WEBHOOK） | optional（可选） |  |

#### CI 构建注入（docker build arg）

> 由 CI / deploy.sh 在镜像构建期注入，不是运行期用户配置项；src/ 源码不直接读取（镜像内由 Dockerfile ARG/ENV 落地为 VERSION）。

| 变量名 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| `BUILD_DATE` | 构建时间戳。消费点：deploy/github/workflows/ci.yml:191（docker build-arg）、deploy/deploy.sh:94（--build-arg）、deploy/docker/Dockerfile:84（ARG）、:91（org.opencontainers.image.created 标签）、deploy/docker/docker-compose.prod.yml:16（build.args） | optional（可选） |  |
| `GIT_COMMIT` | Git 提交 SHA。消费点：deploy/github/workflows/ci.yml:192（docker build-arg）、deploy/deploy.sh:95（--build-arg）、deploy/docker/Dockerfile:85（ARG）、:92（org.opencontainers.image.revision 标签）、deploy/docker/docker-compose.prod.yml:17（build.args） | optional（可选） |  |
| `VERSION` | 镜像版本号（同时是镜像 tag 的来源）。消费点：deploy/github/workflows/ci.yml:190（docker build-arg）、deploy/deploy.sh:92-93（-t openclaw:${VERSION:-v1.11.0} 与 --build-arg）、:156（helm --set image.tag）、deploy/docker/Dockerfile:83（ARG）、:90（image.version 标签）、:101（ENV VERSION）、deploy/docker/docker-compose.prod.yml:15（build.args 默认值）、:18（image: openclaw:${VERSION:-latest}） | recommended（推荐） |  |

<!-- ENV_CATALOG_TABLE_END -->

> 🔎 **关于「未被 `src/` 直接引用」的保留项（`LEGACY_ONLY`）**：此类变量**不是无用项** —— 它们不被 `src/` 直接读取，但被 `deploy/`、`monitoring/` 的 compose / k8s 编排（如 `docker-compose.prod.yml`、`monitoring/docker-compose.yml`）以 `${VAR}` 形式消费（例如 `SESSION_SECRET`、`ALERTMANAGER_SMTP_HOST` 等），**禁止删除**。早期 `check-env-example` 只扫 `src/` 而看不见编排层引用，会造成此类变量被误判为「无用」而删除，导致示例文件缺项、门禁 `ENV-DEPLOY-REF-MISSING` 报红；新口径以 `usedBySource ∪ usedByDeployment` 判定「已使用」。语义详见 `docs/QUALITY-GATES.md` §7.8「环境变量保留项与部署编排引用」。

## 💻 开发环境配置

### 完整配置 (.env.local)

```bash
# ========================================
# 应用基础配置
# ========================================
NODE_ENV=development
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_APP_NAME=7zi AI Platform (Dev)

# ========================================
# 网站统计配置 (可选)
# ========================================

# Google Analytics 4
# 格式：G-XXXXXXXXXX
# 获取地址：https://analytics.google.com/
NEXT_PUBLIC_GA_ID=

# Umami Analytics
# 网站 ID (在 Umami 后台获取)
NEXT_PUBLIC_UMAMI_ID=
# Umami 服务器地址
NEXT_PUBLIC_UMAMI_URL=https://analytics.umami.is

# Plausible Analytics
# 您的域名
NEXT_PUBLIC_PLAUSIBLE_ID=7zi.studio

# 百度统计
# 百度统计 ID (在百度统计后台获取)
NEXT_PUBLIC_BAIDU_ID=

# ========================================
# GitHub API 配置
# ========================================

# GitHub Personal Access Token (服务端)
# ⚠️ 不要使用 NEXT_PUBLIC_ 前缀
# 获取地址：https://github.com/settings/tokens
# 需要权限：repo, user, read:org
GITHUB_TOKEN=[已移除]

# GitHub 仓库信息 (公开，可使用 NEXT_PUBLIC_)
NEXT_PUBLIC_GITHUB_OWNER=songzuo
NEXT_PUBLIC_GITHUB_REPO=7zi

# ========================================
# 邮件服务配置 (Resend)
# ========================================

# Resend API Key
# 获取地址：https://resend.com/api-keys
RESEND_API_KEY=re_xxxxxxxxxxxxxxxxxxxxxxxx

# 邮件接收地址 (接收联系表单的邮箱)
CONTACT_EMAIL=business@7zi.studio

# 发件人地址
# 开发环境：onboarding@resend.dev (免费)
# 生产环境：noreply@yourdomain.com (需要验证域名)
FROM_EMAIL=onboarding@resend.dev

# ========================================
# Sentry 错误监控 (可选)
# ========================================

# Sentry DSN (公开)
NEXT_PUBLIC_SENTRY_DSN=https://xxxx@sentry.io/xxxx

# Sentry Auth Token (私有)
SENTRY_AUTH_TOKEN=your-sentry-auth-token

# Sentry 环境
SENTRY_ENVIRONMENT=development

# ========================================
# Next.js 配置
# ========================================

# 图片优化域名
NEXT_PUBLIC_IMAGE_DOMAINS=images.unsplash.com,images.unsplash.com

# ========================================
# 国际化配置 (i18n)
# ========================================

# 默认语言
NEXT_PUBLIC_DEFAULT_LOCALE=zh

# 支持的语言列表
NEXT_PUBLIC_LOCALES=zh,en,ja,ko

# ========================================
# WebSocket 配置 (开发环境)
# ========================================
NEXT_PUBLIC_WS_URL=ws://localhost:3001
```

### 最小配置

如果只是本地测试，可以使用最小配置：

```bash
# 必需配置
NODE_ENV=development
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_APP_NAME=7zi Dev
NEXT_PUBLIC_GITHUB_OWNER=songzuo
NEXT_PUBLIC_GITHUB_REPO=7zi
FROM_EMAIL=onboarding@resend.dev

# 可选配置 (如果不需要相关功能)
# GITHUB_TOKEN=
# RESEND_API_KEY=
# CONTACT_EMAIL=
# NEXT_PUBLIC_GA_ID=
```

---

## 🏗️ 生产环境配置

### 完整配置 (.env.production)

```bash
# ========================================
# 应用基础配置
# ========================================
NODE_ENV=production
PORT=3000
HOSTNAME=0.0.0.0

NEXT_PUBLIC_APP_URL=https://7zi.com
NEXT_PUBLIC_APP_NAME=7zi AI Platform

# ========================================
# 网站统计 (生产环境)
# ========================================
NEXT_PUBLIC_GA_ID=G-XXXXXXXXXX
NEXT_PUBLIC_UMAMI_ID=your-production-umami-id
NEXT_PUBLIC_PLAUSIBLE_ID=7zi.studio
NEXT_PUBLIC_BAIDU_ID=your-baidu-id

# ========================================
# GitHub API (生产环境)
# ========================================
GITHUB_TOKEN=[已移除]_token_xxxxxxxxxxxxxxxxxxxx
NEXT_PUBLIC_GITHUB_OWNER=songzuo
NEXT_PUBLIC_GITHUB_REPO=7zi

# ========================================
# 邮件服务 (Resend - 生产环境)
# ========================================
RESEND_API_KEY=re_production_key_xxxxxxxxxxxxxxxxxxxxxxxx
CONTACT_EMAIL=business@7zi.studio
FROM_EMAIL=noreply@7zi.studio

# ========================================
# Sentry 错误监控 (生产环境)
# ========================================
NEXT_PUBLIC_SENTRY_DSN=https://production@sentry.io/xxxx
SENTRY_AUTH_TOKEN=production-auth-token
SENTRY_ENVIRONMENT=production

# ========================================
# 图片优化域名
# ========================================
NEXT_PUBLIC_IMAGE_DOMAINS=7zi.com,cdn.7zi.com,images.unsplash.com

# ========================================
# 国际化配置
# ========================================
NEXT_PUBLIC_DEFAULT_LOCALE=zh
NEXT_PUBLIC_LOCALES=zh,en,ja,ko

# ========================================
# WebSocket 配置 (生产环境)
# ========================================
NEXT_PUBLIC_WS_URL=wss://api.7zi.com

# ========================================
# 数据库配置 (如果使用)
# ========================================
DATABASE_URL=postgresql://user:password@host:5432/database

# ========================================
# Redis 配置 (如果使用)
# ========================================
REDIS_URL=redis://localhost:6379

# ========================================
# OpenAI 配置 (如果使用)
# ========================================
OPENAI_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# ========================================
# 其他第三方服务
# ========================================
# Stripe (支付)
STRIPE_SECRET_KEY=[已移除]_xxxxxxxxxxxxxx
STRIPE_WEBHOOK_SECRET=whsec_xxxxxxxxxxxxxx

# Cloudflare (CDN/图片)
CLOUDFLARE_ACCOUNT_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
CLOUDFLARE_API_TOKEN=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

### 配置检查清单

部署生产环境前，确保以下配置正确：

- [ ] `NODE_ENV=production`
- [ ] `NEXT_PUBLIC_APP_URL` 设置为生产域名
- [ ] 所有 API 密钥使用生产环境的密钥
- [ ] `FROM_EMAIL` 使用已验证的域名
- [ ] Sentry 配置正确（如果使用）
- [ ] 图片域名已配置
- [ ] 数据库连接字符串正确（如果使用）
- [ ] WebSocket URL 使用 WSS 协议
- [ ] 所有必需的环境变量都已设置
- [ ] 没有使用默认的测试密钥

---

## 🔄 CI/CD 配置

### GitHub Secrets 配置

在 GitHub 仓库设置 (Settings → Secrets and variables → Actions) 中添加以下 Secrets：

#### 必需的 Secrets

| Secret        | 说明       | 示例                                   |
| ------------- | ---------- | -------------------------------------- |
| `DEPLOY_HOST` | 服务器地址 | 165.99.43.61                           |
| `DEPLOY_USER` | SSH 用户   | root                                   |
| `DEPLOY_KEY`  | SSH 私钥   | `-----BEGIN RSA PRIVATE KEY-----\n...` |
| `DEPLOY_PORT` | SSH 端口   | 22                                     |

#### 可选的 Secrets

| Secret              | 说明                      | 示例                          |
| ------------------- | ------------------------- | ----------------------------- |
| `GITHUB_TOKEN`      | GitHub Token (用于自动化) | `[已移除]`                  |
| `SENTRY_AUTH_TOKEN` | Sentry 认证令牌           | `your-token`                  |
| `SLACK_WEBHOOK_URL` | Slack 通知 Webhook        | `https://hooks.slack.com/...` |

### 在工作流中使用环境变量

```yaml
# .github/workflows/deploy.yml
name: Deploy to Production

on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - name: Deploy
        env:
          DEPLOY_HOST: ${{ secrets.DEPLOY_HOST }}
          DEPLOY_USER: ${{ secrets.DEPLOY_USER }}
          DEPLOY_KEY: ${{ secrets.DEPLOY_KEY }}
        run: |
          # 部署脚本
```

---

## 🔒 安全最佳实践

### 1. 永远不要提交 .env 文件

确保 `.gitignore` 包含：

```gitignore
# Environment variables
.env
.env.local
.env.development.local
.env.test.local
.env.production.local
```

### 2. 使用不同的密钥

为不同环境使用不同的 API 密钥：

```bash
# 开发环境
GITHUB_TOKEN=[已移除]_xxxxxxxxxxxx

# 生产环境
GITHUB_TOKEN=[已移除]_xxxxxxxxxxxx
```

### 3. 限制密钥权限

只授予密钥所需的最小权限：

- **只读权限**：如果只需要读取数据
- **特定资源**：限制只能访问特定的仓库/数据库
- **时间限制**：为临时密钥设置过期时间

### 4. 定期轮换密钥

建议每 3-6 个月更换一次密钥：

- GitHub Personal Access Tokens
- API 密钥
- 数据库密码
- JWT 密钥

### 5. 使用密钥管理服务

对于生产环境，考虑使用：

- **AWS Secrets Manager**
- **Google Secret Manager**
- **Azure Key Vault**
- **HashiCorp Vault**

### 6. 审计环境变量

定期检查：

```bash
# 查看当前环境变量
printenv | grep NEXT_PUBLIC_
printenv | grep -E "(API_KEY|SECRET|TOKEN|PASSWORD)"

# 检查是否有敏感变量意外暴露为 NEXT_PUBLIC_
grep -r "NEXT_PUBLIC_.*\(KEY\|SECRET\|TOKEN\)" src/
```

### 7. 使用 .env.example 作为模板

`.env.example` 应该包含所有需要的环境变量，但不包含实际值：

```bash
# ✅ 正确的 .env.example
GITHUB_TOKEN=
RESEND_API_KEY=
DATABASE_URL=

# ❌ 不要包含实际值
GITHUB_TOKEN=[已移除]
```

---

## ❓ 常见问题

### Q1: 修改环境变量后需要重启吗？

**开发环境**：

- `NEXT_PUBLIC_*` 变量需要重启 `pnpm dev`
- 其他变量在下次请求时生效

**生产环境**：

- 所有变量都需要重新构建和重启

### Q2: 为什么有些变量在浏览器中是 undefined？

可能的原因：

1. 变量名拼写错误
2. 变量没有前缀 `NEXT_PUBLIC_`（如果是客户端需要）
3. `.env.local` 文件不存在或配置错误
4. 需要重启开发服务器

### Q3: 如何在 Docker 中使用环境变量？

使用 Docker Compose：

```yaml
version: '3.8'
services:
  app:
    env_file:
      - .env.production
    environment:
      - NODE_ENV=production
      - NEXT_PUBLIC_APP_URL=https://7zi.com
```

### Q4: 如何在 Vercel 中配置环境变量？

在 Vercel Dashboard：

1. 进入项目设置 (Settings)
2. 选择 "Environment Variables"
3. 添加每个环境变量
4. 选择环境 (Production/Preview/Development)

### Q5: 环境变量有长度限制吗？

- **系统限制**：通常 32KB 左右
- **Next.js 限制**：每个变量最大 32KB
- **建议**：如果需要存储大量数据，考虑使用数据库或文件

### Q6: 如何在测试中模拟环境变量？

使用 Vitest：

```typescript
import { describe, it, expect, vi } from 'vitest'

describe('API', () => {
  it('should use environment variable', () => {
    const originalEnv = process.env.API_KEY
    process.env.API_KEY = 'test-key'

    // 测试代码...

    process.env.API_KEY = originalEnv // 恢复
  })
})
```

或使用 `.env.test` 文件。

---

## 📚 相关文档

- [部署指南](./DEPLOYMENT-GUIDE.md)
- [开发指南](./DEVELOPMENT.md)
- [API 文档](./API.md)
- [安全文档](../SECURITY.md)

---

**Made with ❤️ by 7zi AI Team**
