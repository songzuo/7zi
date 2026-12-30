# 🚀 7zi - AI 驱动的团队管理平台

> **11 位 AI 成员 · 24/7 自主工作 · 实时协作**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Version](https://img.shields.io/badge/version-1.14.4-blue.svg)](https://github.com/songzuo/7zi)
[![CI Status](https://github.com/songzuo/7zi/workflows/CI%2FCD%20Pipeline/badge.svg)](https://github.com/songzuo/7zi/actions/workflows/ci.yml)
[![Next.js](https://img.shields.io/badge/Next.js-16.5.1-black?logo=next.js)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.3.1-blue?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-38B2AC?logo=tailwind-css)](https://tailwindcss.com/)
[![Docker](https://img.shields.io/badge/Docker-ghcr.io-blue?logo=docker)](https://ghcr.io/songzuo/7zi)

---

## 📚 文档导航

| 文档 | 说明 |
|------|------|
| **[ARCHITECTURE_QUICK_REF.md](./ARCHITECTURE_QUICK_REF.md)** | 架构速查（2-3分钟了解全貌）⭐ |
| **[docs/INDEX.md](./docs/INDEX.md)** | 完整文档索引 |
| **[docs/reports/README.md](./docs/reports/README.md)** | 📊 报告归档约定（根目录不再放 `T*_报告.md`，新报告一律写入 `docs/reports/`） |
| **[docs/DEPLOYMENT-GUIDE.md](./docs/DEPLOYMENT-GUIDE.md)** | 完整部署指南（系统要求 / 环境配置 / Docker / CI-CD / 监控 / 排障） |
| **[docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)** | 部署说明 |
| **[docs/ci-cd.md](./docs/ci-cd.md)** | CI/CD 流水线现状说明（以仓库 YAML 为准） |
| **[docs/api/openapi.yaml](./docs/api/openapi.yaml)** | OpenAPI 规范（机器可读） |
| **[monitoring/README.md](./monitoring/README.md)** | 监控栈接入（Prometheus / Grafana / Alertmanager / Loki） |
| **[prisma/README.md](./prisma/README.md)** | Prisma 数据库层说明（schema / 迁移 / 种子 / 验证） |
| **[AGENTS.md](./AGENTS.md)** | **多副本同步铁律（贡献前必读）** |
| **[docs/DEVELOPER_GUIDE.md](./docs/DEVELOPER_GUIDE.md)** | 开发指南 |
| **[docs/BACKEND_TESTING_GUIDE.md](./docs/BACKEND_TESTING_GUIDE.md)** | 后端 Jest 测试指南（websocket / workflow-engine） |
| **[docs/TYPE_ERROR_REMEDIATION_PLAYBOOK.md](./docs/TYPE_ERROR_REMEDIATION_PLAYBOOK.md)** | TypeScript 错误治理手册（错误分类法 / 标准修法 / 硬门槛工作流） |
| **[API_EMAIL_ROUTE.md](./API_EMAIL_ROUTE.md)** | 邮件 API 路由契约（`/api/email`） |
| **[CHANGELOG.md](./CHANGELOG.md)** | 版本变更日志 |

---

## 🚀 快速开始（从 clone 到本地跑起来）

> 本节是**当前仓库的真实安装与使用说明**（2026-12-13 核对，T1727；2026-12-14 R252 复核：命令/路径仍与三处 `package.json` 一致；2026-12-15 文档与 Bug 巡检复核：`tsc --noEmit`、`eslint src`、`docs:index:check` 与 README/INDEX 相对链接校验均通过，命令/路径口径不变）。
> 文末的「版本历史 / 最新进展」章节保留为历史记录，口径可能与现状不一致，以本节为准。

### 环境要求

| 组件           | 版本要求                    | 说明                                                         |
| -------------- | --------------------------- | ------------------------------------------------------------ |
| **Node.js**    | **22.x**（`.nvmrc` = `22`） | 主仓运行时；CI 也固定 Node 22                                |
| **pnpm**       | **10.32.1**                 | **主仓与 CI 的标准包管理器**（根 `package.json` 的 `packageManager` 已钉死此版本，并以 `pnpm-lock.yaml` 为唯一根锁文件） |
| **npm**        | 10+                         | 根主仓与各子项目统一用 pnpm；npm 仅在个别仍带 npm 锁文件的子服务目录临时可用，主仓不要用 npm 安装依赖 |
| **Python 3**   | 3.x                         | 仅 `scripts/translate-i18n.py`、`scripts/fix-ja-i18n.py` 需要    |
| **Redis**      | 7+（**可选**）              | 缓存 / 分布式限流；未配置时降级为进程内内存缓存               |
| **SQLite**     | 内置                        | 运行时用 `better-sqlite3`，**无需额外安装数据库**              |
| **Git**        | 任意近期版本                | —                                                            |

```bash
# 建议用 nvm 切到 Node 22
nvm install 22 && nvm use 22
node -v   # 期望 v22.x
```

### 关于锁文件（重要）

仓库根目录当前只有 **`pnpm-lock.yaml`**，没有根级 `package-lock.json`。约定如下：

- **主仓根目录 + CI → 以 pnpm 为准**：根 `package.json` 的 `packageManager` 钉死 `pnpm@10.32.1`，
  `.github/workflows/ci.yml` 用 `pnpm/action-setup@v4` + `pnpm install --frozen-lockfile`。
  根目录本地开发请用 `corepack enable`（或已装 pnpm 10.32.1）后运行 `pnpm install --frozen-lockfile`，**不要**用 npm 安装主仓依赖（会另生 `package-lock.json` 并与现行锁文件分叉）。
- 新增/变更主仓依赖后，请同步更新并提交根 `pnpm-lock.yaml`。
- **`7zi-frontend/` 子项目 → 用 pnpm**（有独立 `7zi-frontend/pnpm-lock.yaml`，须在本目录内执行 pnpm 命令）。
- **`7zi-backend/` 子项目 → 用 pnpm + Jest**（CI 走 `pnpm-lock.yaml`；该目录另存历史遗留 `package-lock.json`，删除需主人批准，暂未执行）。

### 安装步骤

```bash
# 1) 克隆
git clone https://github.com/songzuo/7zi.git
cd 7zi

# 2) 安装主仓依赖（pnpm；根目录禁止 npm ci，避免生成第二份锁文件）
corepack enable && corepack prepare pnpm@10.32.1 --activate
pnpm install --frozen-lockfile

# 3) 准备环境变量
cp .env.example .env.local
# 编辑 .env.local，按需填写（只列变量名，值请自行填写）：
#   JWT_SECRET            —— 鉴权签名密钥
#   DATABASE_URL          —— Prisma 侧连接串（形如 file:./dev.db）
#   DATABASE_PATH         —— better-sqlite3 运行时文件路径
#   REDIS_HOST / REDIS_PORT / REDIS_PASSWORD / REDIS_DB  —— 可选，不配则走内存缓存
#   MINIMAX_API_KEY / VOLCENGINE_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY ...
#   METRICS_TOKEN         —— 生产环境必须配置（见「监控接入」）
#   RESEND_API_KEY / CONTACT_EMAIL / FROM_EMAIL —— 邮件（联系表单/通知）
#   NEXT_PUBLIC_GA_ID / NEXT_PUBLIC_UMAMI_ID / NEXT_PUBLIC_PLAUSIBLE_ID / NEXT_PUBLIC_BAIDU_ID —— 统计（可选）
# 说明：仓库内的 .env.example / .env.production.example 是模板；
#       .env.production 与 .env.secrets 属于本地敏感文件，不要提交、也不要复制进文档。

# 4) 数据库迁移
#    路径口径：本文档中的 `src/lib/...` 默认指仓库根目录 `src/lib/`
#    （`7zi-frontend/src/lib/` 为子项目副本，勿混淆）。
#    主仓运行时迁移由 src/lib/db/migrations.ts 驱动（better-sqlite3）。
#    应用启动时由 src/lib/db/index-unified.ts 调用 migrate() 执行，无需手动跑。
#    若需查看/手动触发迁移状态，见下方「常用命令」。

# 5) 启动开发服务器
pnpm run dev            # Next.js dev
# 或：
pnpm run dev:turbo      # Turbopack（更快热重载）
# 或：
pnpm run dev:webpack    # Webpack 兼容模式

# 6) 打开浏览器
# http://localhost:3000
```

**验证命令**（三条全绿说明本地环境就绪；均在**仓库根目录**执行）：

```bash
pnpm run type-check && pnpm run lint && pnpm run test:run
# 等价的 npx 形式（同样须在仓库根目录执行；子项目须先 cd 进对应目录）：
npx tsc --noEmit          # = pnpm run type-check
npx eslint src            # = pnpm run lint（eslint.config.mjs Flat Config）
npx vitest run            # = pnpm run test:run（单文件：npx vitest run <路径>）
```

**Git 基本流（铁律：先建留档分支，再对齐上游）**：

```bash
git status                     # 查看在制品（未提交改动 = 其他 worker 的在制品，一律不丢）
git diff HEAD > /tmp/backup.patch   # ① 先备份未提交改动；未跟踪文件逐个判断
git checkout -b server-local-archive-YYYYMMDD   # ② 再建留档分支（如 netdisk-local-archive-YYYYMMDD）
git add -A && git commit -m "保存 A/B 不回灌：本地独有改动留档"  # ③ 本地独有内容进留档分支（提交信息写清保存了什么、为何不回灌）
git fetch && git merge --ff-only    # ④ 最后才对齐上游：同步只允许快进，冲突时以上游为准
```

> 详细铁律见 [`AGENTS.md`](./AGENTS.md) 与「🤝 贡献与铁律」章节；禁止 force push / 删分支 / 未备份的 `git reset --hard` / `git clean -fd`。

#### 生产构建与子项目速启（可选）

```bash
# 主仓生产模式（先 build 再 start，默认 http://localhost:3000）
pnpm run build && pnpm run start
# Turbopack / Webpack 变体（均已在根 package.json 声明，见「常用命令」表）：pnpm run build:turbo / build:webpack / build:analyze

# Docker（根 compose；另有 dev/staging/zero-downtime 变体）
docker compose up -d --build
docker compose -f docker-compose.staging.yml up -d    # 环境变体示例

# 文档索引漂移自检 / 重新生成（修改 docs/ 后运行）
node scripts/gen-docs-index.mjs --check
node scripts/gen-docs-index.mjs --write

# 子项目（详细说明见「仓库结构与子项目」）
cd 7zi-frontend && pnpm install && pnpm run storybook   # http://localhost:6006
cd 7zi-backend && pnpm install --frozen-lockfile && pnpm test   # Jest；pnpm start 拉起 WS(3002)+Workflow(3001)
```

### 常见问题

- **`pnpm install --frozen-lockfile` 报锁文件与 `package.json` 不一致**：说明根 `pnpm-lock.yaml` 未同步；先在根目录运行 `pnpm install --lockfile-only` 重新生成锁文件，确认差异后再提交，不要改用 npm 生成第二份锁文件。
- **类型检查失败**：确认依赖已装全（`npx tsc --version` 应可用）。
- **环境变量未生效**：确认 `.env.local` 位于**仓库根目录**，变量名拼写正确（Next.js 只自动加载 `.env*`）。
- **`better-sqlite3` 装不上**：需本机具备编译工具链或预编译产物；容器内请用仓库提供的 `Dockerfile`。
- **`7zi-frontend/` 装依赖报错**：该子项目必须用 pnpm，且根目录 `pnpm-workspace.yaml` 需与代码同步提交（pnpm 12 不再读取 `package.json` 的 `pnpm` 字段）。

---

## 📖 项目介绍

**7zi** 是一个革命性的 AI 驱动团队管理平台，由 **11 位专业 AI 成员** 组成完整的组织架构。我们重新定义了团队协作的可能性 —— 不再是人类管理工具，而是 **AI 团队自主工作**，人类只需制定战略方向。

### 🌟 核心创新

- **🤖 AI 主管系统** - 智能任务分配与协调
- **⚡ 24/7 不间断工作** - 无需休息，持续产出
- **📊 实时 Dashboard** - 透明化所有工作进展
- **🔄 自主决策** - 在授权范围内独立完成任务
- **🎯 目标驱动** - 专注于结果而非过程

---

## 🔥 最新进展 (v1.14.4 - Released 2026-10-19 | v1.14.3 - Released 2026-05-10 | v1.14.2 - Released 2026-05-07 | v1.14.1 - Released 2026-04-25)

### 🚀 v1.14.4 核心亮点 (2026-10-19) 🔒 安全修复 & 依赖更新

> 📌 **版本口径说明**：本章的 v1.14.4（Released 2026-10-19）对应 `package.json` 的 `version: 1.14.4`，也是 `README` 徽章 / `CHANGELOG` / `docs/INDEX.md` 三处的统一版本号（唯一事实源 = 根 `package.json`）。
> v1.14.4 之后的收口工作（2026-12-10 ~ 12-12，R160–R173）**尚未 bump 版本号**，详见本文档下方「🛡️ R160–R168 质量收口摘要」章节（含文末「R169 补充」小节）、「🛡️ R170–R171 质量收口摘要」章节与「R172–R173 增量」小节、`CHANGELOG.md` 的 `[未发布] / 2026-12-11`、`[未发布] / 2026-12-12（R171）` 与 `[未发布] / 2026-12-12（R172–R173）` 段落与质量门禁运行手册 `docs/QUALITY-GATES.md`。

| 功能模块                         | 完成度 | 状态      |
| -------------------------------- | ------ | --------- |
| **Server Action 部署修复**       | 100%   | ✅ 已完成 |
| **vite 依赖更新**                | 100%   | ✅ 已完成 |
| **ws 依赖版本更新**              | 100%   | ✅ 已完成 |
| **新增 API 路由测试**             | 100%   | ✅ 已完成 |

**核心改进**:

- ✅ **Server Action 部署修复** - 清除 `.next/cache` 目录解决 Server Action ID 不匹配问题
- ✅ **vite 更新** (8.0.12 → 8.3.4) - 修复 UNC path 处理导致 NTLMv2 hash 泄露漏洞，修复 Windows 路径绕过问题，漏洞数从 63 个减少到 26 个
- ✅ **ws 依赖更新** - `engine.io-client` 和 `socket.io-adapter` 现使用 `ws@8.21.3`
- ✅ **新增测试** - `7zi-frontend/src/app/api/health/__tests__/server-actions.test.ts` 等

---

### 🚀 v1.14.3 核心亮点 (2026-05-10) 📊 代码质量与性能分析

| 功能模块                         | 完成度 | 状态      |
| -------------------------------- | ------ | --------- |
| **540 个 TypeScript 错误分析**   | 100%   | ✅ 已完成 |
| **性能与安全分析**               | 100%   | ✅ 已完成 |
| **测试覆盖率评估**               | 100%   | ✅ 已完成 |
| **技术债务追踪**                 | 100%   | ✅ 已完成 |

**核心改进**:

- ✅ **深度代码质量审查** - 完成 REPORT_CODE_QUALITY_DEEP_0509.md，发现 540 个 TypeScript 错误
- ✅ **安全漏洞修复** - `serialize-javascript` RCE 漏洞已修复，`xlsx` ReDoS + Prototype Pollution 漏洞已修复
- ✅ **测试策略文档更新** - 新增 `src/lib/validation/data-converter.test.ts` 与 `src/lib/validation/helpers.test.ts`
- ✅ **TypeScript 问题追踪** - 创建 docs/TYPE_SCRIPT_ISSUES.md 和 docs/TEST_STRATEGY.md

**已知技术债务**:

- `src/lib/db/index.ts` 与 `src/lib/db/index-unified.ts` 重复待合并
- `src/stores/filterStore.ts` 跨 Store 直接调用需重构
- 50+ TODO/FIXME 遗留待处理

---

### 🚀 v1.14.0 核心亮点 (2026-04-11) 🚀 Next.js 16 & React 19

| 功能模块                         | 完成度 | 状态      |
| -------------------------------- | ------ | --------- |
| **Next.js 16.2 升级**           | 100%   | ✅ 已完成 |
| **React 19.2 优化**             | 100%   | ✅ 已完成 |
| **React Compiler 配置**         | 100%   | ✅ 已完成 |
| **PWA 离线能力增强**            | 100%   | ✅ 已完成 |
| **Dark Mode 完善**              | 100%   | ✅ 已完成 |
| **API 安全仪表盘**              | 100%   | ✅ 已完成 |
| **Cursor Sync 实时协作**        | 100%   | ✅ 已完成 |
| **SEO 优化**                    | 100%   | ✅ 已完成 |

---

### 🚀 v1.13.0 预告特性 (Target: 2027-04-15) 🎯

> ⚠️ **历史规划稿，非当前路线图**：本节为 v1.13.0 时期的规划预告，保留供追溯参考；当前版本线已推进到 **v1.14.4**，后续收口工作（R160–R169）见「🛡️ R160–R168 质量收口摘要」与「R169 补充」小节，**尚未 bump 版本号**。

| 功能                          | 优先级 | 预期提升                          |
| ----------------------------- | ------ | --------------------------------- |
| 🔊 **音频处理能力**           | P0     | 语音转文字准确率 >95%             |
| 📱 **移动端深度优化**         | P0     | FCP <0.8s (47% ↓)，交互响应 <100ms |
| 🤖 **AI 对话系统增强**        | P0     | 多轮对话连贯性 >4.0/5 (+50%)      |
| 📚 **知识库 RAG 系统**        | P1     | 检索准确率 >85%                   |
| 📊 **企业级报表系统**         | P1     | 丰富的数据可视化和自定义报表      |

**核心亮点**:
- 🔊 **多模态能力补齐** - 语音转文字、会议摘要、语音指令解析
- 📱 **移动端体验突破** - 60fps 流畅体验、离线能力 >90%
- 🤖 **智能对话升级** - 意图理解准确率 >90%、情感分析能力
- 📚 **企业知识管理** - 向量数据库、知识图谱、智能检索
- 📊 **数据可视化** - 拖拽式报表设计器、实时数据更新

**详细规划**: [v1.13.0 Roadmap](./v1.13.0_ROADMAP_PREVIEW.md)

---

### 📊 v1.12.2 核心亮点 (2026-04-04) 🤖 Workspace Automation & Type Safety

| 功能                                | 状态      | 说明                                          |
| ----------------------------------- | --------- | --------------------------------------------- |
| 🤖 **Workspace 自动化工作流系统**    | ✅ 已完成 | 规则引擎、4种触发器、5种动作、8个默认模板    |
| 🔍 **Advanced Search 高级搜索**     | ✅ 已完成 | 多字段组合搜索、布尔运算、模糊搜索、搜索历史  |
| 🤝 **Realtime Collaboration Sync**  | ✅ 已完成 | 增量更新、冲突解决、离线编辑、100+用户并发    |
| 📜 **Workflow Versioning**         | ✅ 已完成 | 版本快照、回滚、对比、标签、分支、合并         |
| 📊 **Audit Logging 增强**           | ✅ 已完成 | 操作追踪、详情记录、导出、Dashboard 可视化   |
| 🚦 **Rate Limit Middleware 完善**   | ✅ 已完成 | 多策略限流、动态配置、监控告警、白名单        |
| 💾 **Draft Storage 修复**           | ✅ 已完成 | 自动保存、冲突检测、跨设备同步、版本历史     |
| 🔌 **Webhook Event System**        | ✅ 已完成 | 事件订阅、触发、交付、日志、测试             |
| 🧹 **TypeScript 类型安全**          | ✅ 已完成 | 清理122处any、泛型化优化、类型安全得分94%    |
| 🎯 **错误处理系统统一**            | ✅ 已完成 | 30+统一接口、14种错误类型、向后兼容          |
| 🧪 **测试框架统一**                | ✅ 已完成 | 统一为Vitest、3个测试文件迁移                |

### 📊 v1.12.2 新增文件

```
src/lib/search/advanced-search.ts           # 高级搜索模块
src/lib/audit/audit-logger.ts              # 审计日志系统
src/lib/middleware/rate-limit.ts           # 速率限制中间件（原 src/middleware/rate-limit.ts，已迁移）
src/lib/automation/                        # 自动化工作流引擎
src/lib/automation/automation-engine.ts    # 规则引擎核心
src/lib/webhook/                          # Webhook 事件系统（现仅 index.ts）
src/components/webhook/                    # UI 组件
```

> 注（2026-12-12 文档审计订正）：v1.12.2 清单中以下路径在后续重构中已删除/合并，不再存在：
> `src/lib/workflow/versioning.ts`、`src/lib/automation/default-templates.ts`、
> `src/lib/automation/automation-hooks.ts`、`src/lib/automation/automation-storage.ts`、
> `src/lib/webhook/types.ts`、`src/lib/webhook/WebhookManager.ts`、`src/lib/webhook/delivery.ts`、
> `src/hooks/useWebhooks.ts`。

### 📊 v1.12.0 核心亮点 (2026-04-03)

| 功能                                | 状态      | 说明                                          |
| ----------------------------------- | --------- | --------------------------------------------- |
| 🐛 **AI 代码智能系统**              | ✅ 已完成 | 代码分析、补全、审查、Bug检测、修复建议、解释 |
| 🎨 **Visual Workflow Orchestrator** | ✅ 已完成 | 可视化工作流设计和执行引擎，支持 6 种节点类型 |
| 📧 **Email Alerting 基础设施**      | ✅ 已完成 | SMTP 集成、告警模板、连接池管理               |
| 🧠 **多模型智能路由系统**           | ✅ 已完成 | 支持 10+ AI 模型、智能路由、成本追踪、Fallback |
| 🏢 **多租户架构**                   | ✅ 已完成 | Row-Level Security、Schema-Level Isolation    |
| 💾 **数据库查询缓存**               | ✅ 已完成 | Redis 缓存集成、性能提升 50-70%               |
| 🌐 **WebSocket 压缩优化**           | ✅ 已完成 | 带宽减少 60-80%、延迟降低 20-30%             |
| 🐛 **Bug 修复 & UX 优化 (v1.12.1)** | ✅ 已完成 | WebSocket bundle 优化、Workflow Editor UX 增强、监控聚合器 |

### 📊 v1.12.0 核心改进

#### 🧠 多模型智能路由系统 (100% 完成)

**支持 10+ AI 模型**:
- ✅ OpenAI GPT-4.5 / GPT-4o
- ✅ Anthropic Claude 4 Opus / Sonnet
- ✅ Google Gemini 2 Pro / Flash
- ✅ DeepSeek Coder / Chat
- ✅ Zhipu GLM-4
- ✅ MiniMax Abab6

**核心功能**:

| 组件 | 功能 | 特性 |
|------|------|------|
| **智能路由引擎** | 任务复杂度评估、模型能力匹配 | COST/LATENCY/QUALITY/BALANCED 策略 |
| **模型注册表** | 动态模型注册/注销、能力管理 | 按能力/成本/延迟/可靠性排序 |
| **AI Provider** | 统一 Provider 接口 | OpenAI/Anthropic/Gemini/DeepSeek/Zhipu |
| **成本追踪系统** | 完整成本记录、预算控制 | 按模型/提供商/时间维度统计 |
| **Fallback 机制** | 熔断器模式、自动降级 | 备用模型链、自动恢复 |

**性能提升**:
- 成本降低: 预计 50-60% (目标 40%)
- 响应时间: 预计 1-1.5s (目标 <2s)
- 路由准确率: 预计 95%+

#### 🏢 多租户架构 (100% 完成)

**核心功能**:

- **数据隔离策略**
  - Row-Level Security (行级安全)
  - Schema-Level Isolation (schema 级隔离)
  - 租户上下文传播机制

- **租户管理服务**
  - 租户创建/更新/删除
  - 租户配置管理
  - 资源配额控制

- **租户认证方案**
  - SSO/OAuth2/LDAP 集成
  - 多租户会话管理
  - 跨租户认证

#### 💾 数据库查询缓存 (100% 完成)

**缓存策略**:
- Redis 缓存集成
- 缓存键自动生成
- TTL 自动管理
- 缓存失效机制

**性能提升**:
- 查询响应时间减少 50-70%
- 数据库负载降低 40%

#### 🌐 WebSocket 连接压缩 (100% 完成)

**优化内容**:
- 启用 permessage-deflate 压缩
- 压缩级别优化
- 内存使用优化

**性能提升**:
- 带宽减少 60-80%
- 延迟降低 20-30%
- 吞吐量提升 40%

### 📊 v1.11.0 核心亮点 (2026-04-03)

| 功能                                | 状态      | 说明                                          |
| ----------------------------------- | --------- | --------------------------------------------- |
| 🏢 **多租户架构实现**               | ✅ 已完成 | Row-Level Security、Schema-Level Isolation    |
| 🔐 **精细化权限控制**               | ✅ 已完成 | Fine-Grained RBAC、资源级别权限               |
| 📊 **数据导入导出系统**             | ✅ 已完成 | Excel/CSV/JSON 格式支持                      |
| 🤝 **协作基础设施**                 | ✅ 已完成 | 实时协作消息总线、冲突解决机制               |
| 📈 **工作流监控仪表板**             | ✅ 已完成 | 实时工作流状态、节点执行监控                 |

### 📊 v1.10.1 维护更新 (2026-04-04)

| 功能                                | 状态      | 说明                                          |
| ----------------------------------- | --------- | --------------------------------------------- |
| 🔄 **依赖健康检查**                 | ✅ 已完成 | 安全漏洞扫描(0个)、过时包分析(4个)、清理未使用依赖 |
| 📝 **API 路由类型审计**             | ✅ 已完成 | 审计29个文件、修复12处any类型、新增3个类型导入 |
| 🔧 **TypeScript any 类型清理**      | ✅ 已完成 | 清理10个文件、移除15+处any、类型安全提升4%     |
| 📚 **lib/ 工具函数审计**            | ✅ 已完成 | 23处any类型分析、类型安全得分88%              |
| 🐛 **错误处理系统审计**             | ✅ 已完成 | 发现6套错误处理模块、3套错误枚举、建议统一方案 |
| 📋 **审计报告生成**                 | ✅ 已完成 | 生成6份详细审计报告、提供优化建议              |

### 📊 v1.10.0 核心亮点 (2026-04-03)

| 功能                                | 状态      | 说明                                          |
| ----------------------------------- | --------- | --------------------------------------------- |
| 🤖 **AI 代码智能系统**              | ✅ 已完成 | 代码分析、补全、审查、Bug检测、修复建议、解释 |
| 📊 **代码分析器**                   | ✅ 已完成 | 静态分析、复杂度计算、依赖提取、多语言支持    |
| ⌨️ **代码补全器**                   | ✅ 已完成 | 智能补全、关键词、代码片段、模式匹配          |
| 🔍 **代码审查器**                   | ✅ 已完成 | 安全检测、性能检测、质量检测、30+ 审查规则    |
| 🐛 **Bug 检测器**                   | ✅ 已完成 | 空引用、类型不匹配、异步错误、20+ Bug 模式    |
| 🔧 **修复建议生成器**               | ✅ 已完成 | 生成修复代码、解释原因、评估风险、Diff 格式   |
| 📖 **代码解释器**                   | ✅ 已完成 | 自然语言解释、关键概念提取、复杂度分析        |
| 🎨 **Visual Workflow Orchestrator** | ✅ 已完成 | 可视化工作流设计和执行引擎，支持 6 种节点类型 |
| 🖼️ **Workflow Canvas 组件**         | ✅ 已完成 | React 组件，拖拽设计、Bezier 连接线、缩放控制 |
| 📧 **Email Alerting 基础设施**      | ✅ 已完成 | SMTP 集成、告警模板、连接池管理               |
| 📊 **工作流生命周期管理**           | ✅ 已完成 | create, execute, cancel, pause, resume        |

### 📊 v1.10.0 核心改进

#### 🤖 AI 代码智能系统 (100% 完成)

**一站式代码分析、审查、检测和修复平台**，支持 TypeScript/JavaScript/Python/Go/Rust 等多种语言。

**核心组件**:

| 组件 | 文件 | 功能 | 特性 |
|------|------|------|------|
| **📊 代码分析器** | `src/lib/ai/code/code-analyzer.ts` | 静态分析代码结构 | 复杂度指标、依赖提取、代码统计 |
| **⌨️ 代码补全器** | `src/lib/ai/code/code-completer.ts` | 智能代码补全 | 关键词、代码片段、模式匹配 |
| **🔍 代码审查器** | `src/lib/ai/code/code-reviewer.ts` | 自动代码审查 | 30+ 规则、评分系统、安全检测 |
| **🐛 Bug 检测器** | `src/lib/ai/code/bug-detector.ts` | 识别代码错误 | 20+ Bug 模式、空引用、异步错误 |
| **🔧 修复建议器** | `src/lib/ai/code/fix-suggester.ts` | 生成修复建议 | Diff 格式、风险评估、成功率预估 |
| **📖 代码解释器** | `src/lib/ai/code/code-explainer.ts` | 自然语言解释 | 关键概念、详细解释、复杂度分析 |

**代码分析器特性**:
- ✅ 静态分析代码结构
- ✅ 计算复杂度指标（圈复杂度、认知复杂度、可维护性指数）
- ✅ 提取依赖、导入、导出
- ✅ 统计代码行数、函数、类数量
- ✅ 支持 TypeScript/JavaScript/Python/Go/Rust

**代码补全器特性**:
- ✅ 基于上下文的智能补全
- ✅ 关键词补全
- ✅ 代码片段补全（Snippet）
- ✅ 变量和函数建议
- ✅ 模式匹配补全
- ✅ 多语言特定规则

**代码审查器特性**:
- ✅ 自动审查代码质量问题
- ✅ 安全问题检测（eval、innerHTML、硬编码密钥）
- ✅ 性能问题检测（DOM 操作、同步 XHR）
- ✅ 代码质量问题检测（变量遮蔽、空 catch 块）
- ✅ 最佳实践检测（any 类型、== vs ===）
- ✅ 30+ 审查规则
- ✅ 评分系统（总体、可读性、可维护性、安全性、性能）

**Bug 检测器特性**:
- ✅ 识别常见代码错误模式
- ✅ 空引用检测
- ✅ 类型不匹配检测
- ✅ 数组越界检测
- ✅ 异步错误检测（缺失 await、未处理 Promise）
- ✅ 内存泄漏检测（事件监听器、定时器）
- ✅ 逻辑错误检测（无限循环、赋值与比较混淆）
- ✅ 20+ Bug 模式

**修复建议生成器特性**:
- ✅ 生成修复代码
- ✅ 解释修复原因
- ✅ 评估风险等级
- ✅ 预估成功率
- ✅ 生成 Diff 格式
- ✅ 12+ 修复模板

**代码解释器特性**:
- ✅ 用自然语言解释代码逻辑
- ✅ 提取关键概念
- ✅ 生成详细解释
- ✅ 解释代码片段
- ✅ 分析复杂度（时间、空间）

**TaskParser 集成** (`src/lib/ai/code/task-parser-integration.ts`):
- ✅ 与现有 TaskParser 集成
- ✅ 为工作流节点生成代码
- ✅ 智能任务解析（带代码生成）
- ✅ 工作流代码生成器

**使用示例**:

```typescript
import { codeEnhancer } from '@/lib/ai/code'

// 一站式代码分析
const analysis = await codeEnhancer.fullAnalysis(code, 'typescript')

console.log(analysis.summary)
// {
//   totalIssues: 5,
//   criticalIssues: 1,
//   highIssues: 2,
//   mediumIssues: 1,
//   lowIssues: 1
// }
```

**代码统计**: 2,500+ 行核心实现 + 800+ 行测试代码

**文档**: 见 `docs/` 目录（该实现报告文件已不在仓库中，需真实环境确认归档位置）

---

#### 🎨 Visual Workflow Orchestrator (100% 完成)

**核心功能**:

- **工作流执行引擎** - async/await 支持，事件驱动架构
- **6 种节点类型**:
  - `start` 🟢 绿色 - 工作流入口
  - `end` 🔴 红色 - 工作流终止
  - `task` / `agent` 🔵 蓝色 - 任务执行节点
  - `condition` 🟡 黄色 - 条件分支
  - `parallel` 🟣 紫色 - 并行执行
  - `wait` ⚪ 灰色 - 等待/延迟
- **状态管理** - pending, running, completed, failed, skipped
- **自定义执行器 API** - 可注册自定义节点执行逻辑
- **工作流定义验证** - 自动验证工作流结构
- **工作流统计和进度追踪** - 实时监控执行进度
- **实例生命周期管理** - create, execute, cancel, pause, resume
- **代码统计**: 1,614 行 (Orchestrator 798 + Canvas 766 + exports)

**Workflow Canvas 组件特性**:

- ✅ React 组件，完整 TypeScript 支持
- ✅ 节点拖拽放置
- ✅ 边/连接线绘制 (Bezier 曲线)
- ✅ 缩放控制 (放大、缩小、适应内容、重置)
- ✅ 网格对齐 (可切换)
- ✅ 键盘快捷键 (Delete/Backspace 删除节点)
- ✅ 节点选择和高亮
- ✅ 状态指示器 (pending, running, completed, failed)
- ✅ 只读模式支持
- ✅ 纯 CSS 样式 (无外部 UI 库依赖)

#### 📧 Email Alerting 基础设施 (100% 完成)

**Email 配置** (`src/config/email.ts`):

- ✅ SMTP 配置接口 (host, port, auth)
- ✅ TLS/SSL 支持
- ✅ 环境变量解析
- ✅ 配置验证
- ✅ 重试配置

**Email 服务** (`src/lib/alerting/EmailAlertService.ts`):

- ✅ 使用 nodemailer 发送邮件
- ✅ TLS/SSL 支持
- ✅ 错误处理和重试机制
- ✅ 实现 AlertChannel 接口
- ✅ 连接池管理
- ✅ 状态监控

**告警模板** (`src/lib/alerting/templates/alert-template.ts`):

- ✅ HTML 邮件模板
- ✅ 告警级别颜色和图标
- ✅ 指标数据展示
- ✅ 元数据显示
- ✅ 纯文本备选

**Alerting 系统集成** (`src/lib/alerting/index.ts`):

- ✅ Email 渠道注册
- ✅ 环境变量快速集成
- ✅ 辅助函数导出

**环境变量配置**:

```bash
# SMTP 配置
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=your-username
SMTP_PASS=your-password
SMTP_SECURE=false

# 发送者
EMAIL_SENDER_NAME=7zi System
EMAIL_SENDER_EMAIL=noreply@example.com

# 接收者 (逗号分隔)
EMAIL_RECIPIENTS=admin@example.com

# 功能开关
EMAIL_ALERTING_ENABLED=true
```

**代码统计**: 1,294 行 (config 314 + service 498 + templates 393 + index 89)

---

### 📊 v1.7.0 核心亮点 (2026-04-02)

| 功能模块                  | 完成度 | 状态 |
| ------------------------- | ------ | ---- |
| TypeScript 严格模式 P0-P2 | 100%   | ✅   |
| Learning System 审计      | 100%   | ✅   |
| UI Consistency Guide      | 100%   | ✅   |
| Workflow Engine 优化      | 100%   | ✅   |
| APM/Observability 集成    | 80%    | 🔄   |

### 📊 v1.6.0 核心亮点

| 功能                           | 状态      | 说明                                 |
| ------------------------------ | --------- | ------------------------------------ |
| 🤖 **Agent Registry 核心功能** | ✅ 已完成 | 智能体注册、发现、心跳监控 (30s超时) |
| 🔗 **A2A Protocol v2.1**       | ✅ 已完成 | 任务委派、8种聚合策略、错误传播恢复  |
| ⚡ **持久化构建缓存**          | ✅ 已完成 | Turbopack 缓存、CI/CD 缓存管理       |
| 🚀 **API 性能优化**            | ✅ 已完成 | MultiLevelCacheManager、请求去重     |
| 📊 **分布式追踪系统**          | ✅ 已完成 | Sentry APM 集成、跨 Agent 追踪       |

### 📊 v1.6.0 核心改进

#### 🤖 Agent Registry 核心功能 (100% 完成)

- **HeartbeatMonitor** - 30 秒超时检测机制，自动下线处理
- **Agent 注册/注销** - 完整生命周期管理
- **Agent 发现** - 多维度查询和筛选，智能选择最佳智能体
- **事件系统** - 完整审计追踪
- **代码统计**: 77,000+ 行核心实现 + 28,000+ 行测试代码
- **文档**: [docs/api/agent-scheduler.md](docs/api/agent-scheduler.md)

#### 🔗 A2A Protocol v2.1 (100% 完成)

- **标准化消息格式** - JSON-RPC 2.0 兼容
- **任务委派机制** - 跨 Agent 任务分配，支持依赖管理
- **8 种聚合策略** - first, last, all, majority, best, average, merge, custom
- **错误传播和恢复** - 部分失败容错机制
- **Zod Schema 验证** - 运行时消息验证
- **代码统计**: 45,000+ 行核心实现
- **文档**: [A2A_PROTOCOL_V2_IMPLEMENTATION.md](A2A_PROTOCOL_V2_IMPLEMENTATION.md)

#### ⚡ API 性能优化 (100% 完成)

- **MultiLevelCacheManager** - L1(内存) + L2(Redis) + L3(数据库) 三层缓存架构
- **自动降级机制** - Redis 不可用时降级到内存缓存
- **请求去重** - 100ms 去重窗口，防止并发重复请求
- **性能提升**: L2 Cache Hit ~200ms → <15ms (92% ↓)
- **文档**: 原 V160 报告文件已失效并移除（不再引用死路径；以本节说明为准）

#### 📊 分布式追踪系统 (100% 完成)

- **跨 Agent 请求追踪** - TraceContextManager
- **A2A 消息传递追踪** - 上下文注入/提取
- **Sentry APM 集成** - 事务和 Span 管理
- **多格式支持** - W3C, B3, Sentry 格式
- **文档**: [docs/PERFORMANCE_MONITORING.md](docs/PERFORMANCE_MONITORING.md)

---

### 📊 v1.5.0 核心亮点

| 功能                               | 状态      | 说明                 |
| ---------------------------------- | --------- | -------------------- |
| 🤖 **AI Agent 调度 Dashboard UI**  | ✅ 已完成 | 完整的可视化调度界面 |
| 🏗️ **lib/ 层重构**                 | ✅ 已完成 | 目录统一、代码清理   |
| 🔄 **PermissionContext → Zustand** | ✅ 已完成 | 状态管理迁移         |
| 🧪 **Agent Learning 测试系统**     | ✅ 已完成 | 96% 覆盖率           |
| 🔌 **WebSocket 房间系统 UI**       | ✅ 已完成 | 房间管理界面         |
| 🧹 **技术债务清理**                | ✅ 已完成 | 清理完成 80%         |

### 📊 v1.5.0 核心改进

#### 🤖 AI Agent 调度 Dashboard UI (100% 完成)

- **AgentStatusPanel** - 实时显示所有 11 位 Agent 的状态
- **TaskQueueView** - 任务队列可视化，支持拖拽排序
- **ScheduleHistory** - 历史调度记录追踪
- **ManualOverride** - 手动干预和重分配功能
- **完整可视化界面** - 实时图表、状态指示器、交互式控件
- **代码统计**: 3,058 行 Dashboard 组件
- **文档**: [docs/lib/agent-scheduler/dashboard/README.md](docs/lib/agent-scheduler/dashboard/README.md)

#### 🏗️ lib/ 层架构重构 (100% 完成)

- **目录统一** - 合并 `lib/a2a/` 和 `src/lib/agents/scheduler/`（原 `lib/agent-scheduler/`）到 `lib/agents/`（均指 `src/lib/` 下的历史路径）
- **代码清理** - 删除 30+ 重复文件，净减少 1,500 行
- **引用更新** - 0 个引用错误，构建验证通过
- **收益**: 代码结构更清晰，减少 30% 目录层级混乱
- **文档**: [docs/lib-cleanup-execution-report.md](docs/lib-cleanup-execution-report.md)

#### 🔄 PermissionContext → Zustand 迁移 (100% 完成)

- **状态管理现代化** - 从 Context API 迁移到 Zustand
- **性能提升** - 减少不必要的重渲染
- **类型安全** - 完整的 TypeScript 类型定义
- **API 简化** - 更简洁的状态管理 API

#### 🧪 Agent Learning 测试系统 (100% 完成)

- **测试覆盖率**: 96% (行业领先)
- **测试类型**: 单元测试、集成测试、E2E 测试
- **自动化测试**: CI/CD 集成，每次提交自动运行
- **测试报告**: 详细的覆盖率报告和性能指标

#### 🔌 WebSocket 房间系统 UI (100% 完成)

- **房间管理界面** - 创建/编辑/删除房间
- **权限配置 UI** - 可视化权限管理
- **成员管理** - 房间成员邀请和权限分配
- **实时状态** - WebSocket 连接状态实时显示

#### 🧹 技术债务清理 (80% 完成)

- **代码清理**: 删除未使用代码、优化重复逻辑
- **文档更新**: 同步更新文档和注释
- **类型安全**: 修复 TypeScript 类型错误
- **性能优化**: 优化组件渲染和数据流

---

### 📊 v1.4.0 完成度总览

| 功能模块                | 完成度 | 状态        |
| ----------------------- | ------ | ----------- |
| **WebSocket 高级功能**  | 100%   | ✅ 已完成   |
| **AI Agent 智能调度**   | 100%   | ✅ 核心完成 |
| **性能监控升级**        | 95%    | 🟢 超前     |
| **React Compiler 可选** | 100%   | ✅ 已完成   |
| **P0 架构改进**         | 100%   | ✅ 已完成   |

### 🎉 v1.4.0 核心亮点

| 功能                       | 状态      | 说明                                             |
| -------------------------- | --------- | ------------------------------------------------ |
| 🔄 **WebSocket 高级功能**  | ✅ 已完成 | 房间系统、权限控制(16种权限)、消息持久化         |
| 🤖 **AI Agent 智能调度**   | ✅ 已完成 | 11 位 Agent 自动任务分配、负载均衡、Dashboard UI |
| 📊 **性能监控升级**        | 🟢 95%    | Z-score 异常检测、瓶颈分析、告警系统             |
| ⚡ **React Compiler 可选** | ✅ 已完成 | 环境变量控制、兼容性检测、一键回滚               |

### 📊 v1.4.0 核心改进

#### 🔄 WebSocket 高级功能 (100% 完成)

- **房间系统** - 多房间支持 (task/project/chat/document/voice/video)、公开/私有/仅邀请三种可见性
- **权限控制** - 5 种角色 (owner/admin/moderator/member/guest)、16 种权限 (房间权限7种 + 消息权限6种 + 管理权限3种)、RBAC 集成
- **消息持久化** - 内存存储 (每房间10,000条消息)、离线队列 (TTL 7天)、历史查询
- **代码统计**: 1,906 行实现 (847 房间系统 + 436 权限控制 + 623 消息存储) + 86 测试 (100% 通过)
- **文档**: [docs/api/websocket.md](docs/api/websocket.md)

#### 🤖 AI Agent 智能调度系统 (100% 完成)

- **能力模型** - 11 位 Agent 完整能力定义 (178 行)
- **调度算法** - 多维度评分 (能力 40% + 负载 30% + 性能 20% + 响应 10%)
- **负载均衡** - 保留 10% 缓冲、避免单 Agent 过载、任务重分配
- **Dashboard UI** - AgentStatusPanel、TaskQueueView、ScheduleHistory、ManualOverride (完整可视化界面)
- **代码统计**: 2,952 行核心 (调度器487 + 匹配312 + 排序286 + 负载均衡354 + 其他) + 3,058 行 Dashboard + 122 测试 (100% 覆盖)
- **文档**: [docs/api/agent-scheduler.md](docs/api/agent-scheduler.md), [docs/lib/agent-scheduler/dashboard/README.md](docs/lib/agent-scheduler/dashboard/README.md)

#### 📊 性能监控升级 (95% 完成)

- **异常检测** - Z-score 算法、基准线自动学习、271 行实现、76 测试 (98.91% 覆盖)
- **根因分析** - 瓶颈检测、瀑布图分析、慢请求追踪
- **性能预算控制** - 关键指标阈值、构建时检查
- **实时告警系统** - 多级别告警、多渠道通知 (邮件/Dashboard/Slack/Webhook)
- **待完成**: 多渠道告警配置、告警聚合优化

#### ⚡ React Compiler 可选功能 (100% 完成)

- **环境变量控制** - `ENABLE_REACT_COMPILER`、`NEXT_PUBLIC_REACT_COMPILER_ENABLED`、`REACT_COMPILER_MODE` (opt-in/opt-out/all)、`REACT_COMPILER_EXCLUDE_PATTERNS`
- **兼容性检测** - 自动扫描不兼容组件 (Bash/Node.js 双版本)、生成 TXT/MD/JSON 报告、检测不兼容模式 (ref.current/dangerouslySetInnerHTML/第三方库副作用)
- **回滚机制** - 一键禁用、零停机切换 (蓝绿部署、滚动更新、< 5 分钟切换)、备份管理
- **预期收益**: 重新渲染减少 20-40%、UI 响应提升 15-25%
- **文档**: [docs/REACT_COMPILER_INTEGRATION.md](docs/REACT_COMPILER_INTEGRATION.md)

### 📈 性能提升总结

| 指标                     | 优化前   | 优化后     | 提升      |
| ------------------------ | -------- | ---------- | --------- |
| **WebSocket 连接稳定性** | 95%      | 99%+       | +4%       |
| **AI Agent 调度效率**    | 手动     | 自动       | +70-80%   |
| **性能问题发现时间**     | 2-4 小时 | 15-30 分钟 | -60-90%   |
| **任务完成时间**         | 基准     | -30-40%    | 效率提升  |
| **测试覆盖率**           | 94.2%    | ~98%       | +3.8%     |
| **v1.4.0 新增测试**      | -        | 284 个     | 100% 通过 |

### 📚 v1.4.0 文档更新

- ✅ [docs/API.md](docs/API.md) - API 文档更新，添加 v1.4.0 新功能说明
- ✅ [docs/api/websocket.md](docs/api/websocket.md) - WebSocket 完整 API 文档
- ✅ [docs/api/agent-scheduler.md](docs/api/agent-scheduler.md) - Agent 调度系统 API 文档
- ✅ [docs/lib/agent-scheduler/dashboard/README.md](docs/lib/agent-scheduler/dashboard/README.md) - Dashboard 组件完整文档 (新增)
- ✅ [docs/REACT_COMPILER_INTEGRATION.md](docs/REACT_COMPILER_INTEGRATION.md) - React Compiler 实施报告

---

## 🔥 v1.3.0 回顾 (Released 2026-03-28)

### 🎉 v1.3.0 核心亮点

| 功能                           | 状态      | 说明                                         |
| ------------------------------ | --------- | -------------------------------------------- |
| 🌍 **国际化 (i18n) 完整实现**  | ✅ 已完成 | 7 种语言完整支持、Phase 2 完成               |
| ⚡ **Server Actions 缓存 API** | ✅ 已完成 | updateTag()、refresh()、revalidateTag()      |
| 🚀 **Turbopack 生产支持**      | ✅ 已完成 | 构建性能提升 50-80%、开发重启编译提升 40-60% |
| 🔄 **WebSocket 重连优化**      | ✅ 已完成 | Phase 1-3 完整优化、状态自动恢复             |
| 🖼️ **图片优化**                | ✅ 已完成 | sizes 属性优化、CLS 减少 30-50%              |
| 🔍 **SEO 增强**                | ✅ 已完成 | 元标签优化、结构化数据支持                   |
| 🧪 **测试覆盖提升**            | ✅ 已完成 | 101+ 新测试用例、全部通过                    |
| 📦 **Docker 镜像优化**         | ✅ 已完成 | 多阶段构建、镜像大小优化                     |
| 🎯 **React Compiler 路线图**   | ✅ 已验证 | 可行性确认、预期减少 20-40% 渲染             |

### 📊 v1.3.0 核心改进

#### 🌍 国际化 (i18n) 完整实现 (Phase 2)

- **技术栈**: react-i18next + i18next-browser-languagedetector
- **7 种语言支持**:
  - ✅ 中文 (zh) - 完整翻译
  - ✅ 英文 (en) - 完整翻译
  - ✅ 日语 (ja) - **从 26% → 100%** (新增 210 键)
  - ✅ 韩语 (ko) - **从 26% → 100%** (清理重复键)
  - ✅ 西班牙语 (es) - **从 26% → 100%** (清理重复键)
  - ✅ 法语 (fr) - 基础支持
  - ✅ 德语 (de) - 基础支持
- **510 个翻译键**全覆盖核心功能
- **22 个命名空间**: common, auth, navigation, errors, dashboard, ui, notifications, email, settings, loading, validation, 等
- **技术特性**:
  - ✅ 语言自动检测 (Cookie + Accept-Language header)
  - ✅ 服务端和客户端翻译支持
  - ✅ SSR 完全兼容
  - ✅ 16 个变量占位符全部正确
- **新增组件**:
  - `LanguageSwitcher` - 语言切换器 (支持 dropdown/buttons/compact 三种模式)
  - `LanguageProvider` - i18n 提供者组件
- **新增 Hooks**:
  - `useServerTranslation` - 服务端翻译 Hook
- **中间件集成**: 语言检测和 Cookie 设置
- **自动化工具**: `scripts/translate-i18n.py` 批量翻译脚本

#### 🚀 Turbopack 生产支持

- **生产环境构建**: 支持 `--turbopack` 标志
- **性能提升**:
  - 构建时间: ~3-5 分钟 → ~30-60 秒 (**50-80% 提升**)
  - 开发重启编译: ~8-15s → ~3-6s (**40-60% 提升**)
- **稳定性**: 多次生产环境验证，稳定可靠
- **CI/CD 集成**: GitHub Actions 自动化构建支持
- **文档更新**: 部署文档包含 Turbopack 配置说明

- **⚡ Server Actions 缓存 API**
  - updateTag() - Read-Your-Writes 语义，确保用户立即看到自己的更新
  - refresh() - 仅刷新未缓存数据，提高效率
  - revalidateTag() - 新增 cacheLife profile 参数，支持细粒度缓存控制
  - cacheLife profiles - 提供 max, hours, minutes, min 四种预设配置
  - 性能提升: 缓存失效延迟 80-90% ↓、不必要的重新渲染 20-40% ↓
  - 完整的 API 文档和迁移指南

- **🔄 WebSocket 重连优化 (Phase 1-3)**
  - **Phase 1 (紧急修复)**: 重连后状态自动恢复、服务器心跳超时优化 (60s → 120s)、断线原因判断
  - **Phase 2 (稳定性提升)**: 添加 Jitter 避免惊群效应、断线原因分类策略、在线/离线事件监听
  - **Phase 3 (体验优化)**: 连接健康度评分 API (0-100)、重连事件回调、优雅关闭机制
  - 改进效果: 重连分散 30-50%、自动恢复协作状态、更智能的重连策略

- **🔄 中间件迁移 (middleware.ts → proxy.ts)**
  - src/middleware.ts 重命名为 src/proxy.ts
  - 导出函数从 middleware 改为 proxy
  - 功能保持不变，名称更好地反映实际用途
  - 相关文档已同步更新

- **🖼️ 图片优化 (sizes 属性)**
  - 完成 11 个组件的图片 sizes 属性优化
  - 减少 CLS 性能问题 30-50%
  - 预期 LCP 提升 10-20%

- **🚀 Turbopack 生产支持**
  - 生产环境构建支持 --turbopack 标志
  - 构建性能提升 50-80% (3-5 分钟 → 30-60 秒)
  - 开发重启编译提升 40-60% (8-15s → 3-6s)
  - 稳定性验证通过，CI/CD 集成完成

- **🔍 SEO 增强**
  - 完善关键页面 SEO 元数据
  - 结构化数据支持 (JSON-LD): WebPage、Organization、BreadcrumbList schema
  - 优化 Open Graph 和 Twitter Card 元数据
  - 改进 meta description 和 canonical URLs
  - 增强 robots.txt 配置

- **📦 Docker 镜像优化**
  - 多阶段构建分离构建环境和运行环境
  - 使用 alpine 基础镜像减少镜像大小 30-40%
  - 利用 Docker 层缓存优化构建速度
  - 非 root 用户运行，安全加固
  - 生产环境配置: 多阶段 Dockerfile、根目录 `docker-compose.yml`（及 `7zi-frontend/docker-compose.prod.yml`）、健康检查

- **🎯 React Compiler 路线图**
  - ✅ 可行性验证完成: babel-plugin-react-compiler 集成分析
  - ✅ 性能基准: 减少 20-40% 不必要的重新渲染
  - ✅ 兼容性测试通过 (React 19.2.4)
  - 📋 后续计划 (v1.4.0+): 作为可选功能引入、生成迁移指南

- **🧪 测试覆盖提升**
  - 新增 101+ 测试用例，全部通过
  - tests/hooks/useDebounce.test.ts (7 tests)
  - tests/hooks/useBatchSelection.test.ts (12 tests)
  - tests/api-integration/auth-logout.test.ts (10 tests)
  - tests/api-integration/search.test.ts (34 tests)
  - tests/api-integration/ratings.test.ts (38 tests)

- **📚 文档更新**
  - 更新 docs/API.md - 删除过时的 Backup APIs 文档
  - 新增完整的 Cache Revalidation API 章节
  - 添加 cacheLife, updateTag, refresh 使用示例
  - 迁移指南和最佳实践

- **🔧 死代码清理**
  - 删除废弃的 backup API routes (src/app/api/backup/)
  - 删除废弃的 user API routes (src/app/api/users/)
  - 删除未使用的 commander/ 目录
  - 删除未使用的 xunshi-inspector/ 目录

### 📊 预期收益 (部分实现)

| 指标                   | 当前          | 目标         | 提升         | 状态                  |
| ---------------------- | ------------- | ------------ | ------------ | --------------------- |
| 构建时间               | ~3-5 min      | ~30-60s      | 50-80% ↓     | ✅ 已实现 (Turbopack) |
| 开发重启编译           | ~8-15s        | ~3-6s        | 40-60% ↓     | ✅ 已实现             |
| 不必要的重新渲染       | ~150-200/分钟 | ~90-120/分钟 | 20-40% ↓     | ✅ 已验证             |
| 缓存失效延迟           | ~200-500ms    | ~20-100ms    | 80-90% ↓     | ✅ 已实现             |
| i18n 完成度 (ja/ko/es) | 26%           | 100%         | +74%         | ✅ 已完成             |
| WebSocket 重连分散     | 不适用        | 分散 30-50%  | 惊群效应减少 | ✅ 已实现             |
| CLS 性能问题           | 基准          | -30-50%      | 显著改善     | ✅ 已实现             |
| LCP (页面加载)         | 基准          | +10-20%      | 提升         | ✅ 已实现             |
| Docker 镜像大小        | 基准          | -30-40%      | 减小         | ✅ 已实现             |
| 重连状态恢复           | 手动恢复      | 自动恢复     | 用户体验提升 | ✅ 已实现             |
| 服务器心跳超时         | 60s           | 120s         | 容错度提升   | ✅ 已实现             |

### 🎉 v1.2.0 回顾

| 功能                      | 状态      | 说明                                      |
| ------------------------- | --------- | ----------------------------------------- |
| 📊 **性能监控 Dashboard** | ✅ 已完成 | 实时性能追踪、Web Vitals 可视化           |
| 🌍 **国际化扩展**         | ✅ 已完成 | 7 种语言支持 (zh, en, ja, ko, es, fr, de) |
| 🖼️ **图片优化**           | ✅ 已完成 | Next.js Image 优化、AVIF/WebP 支持        |
| 📚 **API 文档**           | ✅ 已完成 | 79+ 端点文档、42 个新条目                 |
| 🧹 **代码清理**           | ✅ 已完成 | 删除 8,300+ 行死代码                      |
| 🧪 **测试优化**           | ✅ 已完成 | 94.2% 通过率、超时修复                    |
| ⚡ **Bundle 优化**        | ✅ 已完成 | 减少 2.65 MB                              |
| 🔐 **安全审计**           | ✅ 已完成 | v1.2 全面安全检查                         |

### 📊 性能提升总结

| 指标                   | 优化前        | 优化后       | 提升             |
| ---------------------- | ------------- | ------------ | ---------------- |
| **测试通过率**         | 93.2%         | 94.2%        | +1.0%            |
| **ISR 缓存命中率**     | -             | 70-85%       | 新功能           |
| **TTFB (首页)**        | ~200ms        | ~50-80ms     | 50-60%           |
| **备份 API 响应**      | 2000ms        | 300ms        | 85%              |
| **批量查询性能**       | 500ms         | 50ms         | 90%              |
| **复杂查询延迟**       | 200ms         | 20ms         | 90%              |
| **数据库缓存命中**     | 40%           | 75%          | 87.5%            |
| **初始 Bundle 大小**   | ~8.65 MB      | ~6.0 MB      | ~30%             |
| **图片大小**           | 基准          | -20-40%      | 预期 20-40%      |
| **LCP (页面加载)**     | 基准          | +10-20%      | 预期 10-20%      |
| **构建时间**           | ~3-5 min      | ~30-60s      | 50-80% ↓         |
| **开发重启编译**       | ~8-15s        | ~3-6s        | 40-60% ↓         |
| **不必要的重新渲染**   | ~150-200/分钟 | ~90-120/分钟 | 20-40% ↓         |
| **缓存失效延迟**       | ~200-500ms    | ~20-100ms    | 80-90% ↓         |
| **WebSocket 重连延迟** | 统一          | 分散 30-50%  | 惊群效应减少     |
| **重连状态恢复**       | 手动          | 自动         | 100% 改善        |
| **服务器心跳超时**     | 60s           | 120s         | 容错度 100% 提升 |
| **Docker 镜像大小**    | 基准          | -30-40%      | 优化完成         |

---

## 🛡️ R160–R168 质量收口摘要（2026-12-10 ~ 2026-12-11）

> 本章记录 2026-12-10 ~ 12-11 期间 R160–R168 各路的质量收口结果。**版本口径：根 `package.json` 的 `version` = `1.14.4`，本章内容属未发布工作，尚未 bump 版本号。**
> 复现命令见文末「复现命令」小节。

### 1️⃣ 类型检查：`tsc` 0 错误

| 阶段 | 源码 tsc 错误数 | 说明 |
| ---- | -------------- | ---- |
| R164 收口前 | 32 | 集中在 search-filter / utils-array / undo-redo / multimodal |
| R164-C 修后 | 23 | 修掉 7 条（search-filter 5 + utils/array 1 + undo-redo/middleware 1 + multimodal 3） |
| R165-A 修后 | **4** | 再修 19 条（PluginSDK 10 + websocket/compression 6 + rate-limiting-gateway 3） |
| R168 收口后 | **0** | `8d7b629a0f` 修掉最后 4 处（fetch headers 推断、`DbLayerConnection.exec` 缺失、`{}`→`undefined` 断言）；R168-C 复测 **0 错误** |

验证：`npx tsc --noEmit` → 退出码 0，无输出。

### 2️⃣ 循环依赖：`madge` 无环

- 拆除的 4 处环：`export`（queue ↔ service，抽出 `src/lib/export/core/types.ts` 承载 `ExportRequest` 等中立类型）、`monitoring/alert`（barrel 往返环）、`workflow`（组件与 RCA 直引真实来源文件）、`db`（db-performance ↔ 连接层）。
- **同时修正了 madge 的扫描口径**：命令补 `--ts-config ./tsconfig.json` 以解析 `@/` 路径别名 —— 此前 **415 个文件因别名无法解析被静默跳过**，扫描结论不可信。修正后覆盖 2579 个文件、仅 17 个文件因第三方裸模块（`tailwindcss`/`js-yaml` 等）被跳过。

验证：`npx madge --circular --extensions ts,tsx --ts-config ./tsconfig.json src/` → `✔ No circular dependency found!`（Processed 2579 files）。

### 3️⃣ 测试覆盖率进展

| 指标 | 数值 | 来源 |
| ---- | ---- | ---- |
| `src/` ts/tsx 文件（不含 `.d.ts`） | 2573 | 2026-12-11 实测 |
| 其中**测试文件**（`__tests__/` 目录内 + `*.test.*` / `*.spec.*`） | **1295** | 同上（import 图谱扫描脚本统计） |
| 其中**非测试业务文件** | **1278** | 同上 |
| 2026-12-09 以来新增 `src/` 文件 | 704（其中 **651 个为测试文件**） | `git log --since=2026-12-09 --diff-filter=A` |
| Vitest 覆盖率阈值 | lines / functions / statements **50**、branches **40** | `vitest.config.mts` |

> ⚠️ **口径说明**：以上是**测试文件数量**而非行覆盖率。`test:coverage` 全量仍未跑通（1295 个测试文件的量级需分片），实际行覆盖率尚未验证 —— 这是 R167-C 巡检报告里挂着的 P2 项，后续任务书应优先补「全量 coverage 基线 + 阈值差距表」。
> 📌 **注意**：`git log --since=2026-12-09` 显示 651 个新增测试文件，但其中 **546 个来自单次批量提交 `3df46fbd23`「docs: 更新工作区文件」**（一次性入库），并非 R 系列任务逐轮产出 —— 不应据此夸大「本轮补写」的成果。

### 4️⃣ 零直测清单方法论（import 图谱扫描）

R160–R168 的补测选点不是靠人工浏览，而是用一套可复现的**静态 import 图谱扫描**：

1. **采集被测集合**：遍历 `src/` 下所有 `*.ts` / `*.tsx`（排除 `.d.ts`），剔除测试文件本身（**路径含 `__tests__/` 目录段** 或 **文件名含 `.test.` / `.spec.`**），得到**非测试业务文件集合** `S`（本轮实测 1278 个）。
2. **采集测试引用**：解析每个测试文件的 `import … from '…'` / `import('…')` / `require('…')` / `vi.mock('…')` specifier，把 `@/` 别名与相对路径解析到真实文件（同时尝试 `.ts/.tsx/.js/.jsx` 与 `index.*`），得到**被测试直接引用的源码集合** `T`。
3. **求差集**：`Z = S − T` 即「零直接 import 测试」的源码文件 —— 这些文件没有任何一个测试文件直接引用它们。
4. **按规模与活性二次筛**：`Z` 中再要求 ① 被其它源码 import（活代码，排除死代码/孤立文件）；② 行数 ≥ 120（够格值得写直测）；③ 规模落在当轮目标区间（R160 起 80–400 → R161 起 450–900 → R168 专用面板组件）。
5. **校验**：与部署树 `/root/7zi-project/` 做 md5 比对，确认源码一致后再动测试；差异只到「类型 import / 注释 / 变量名」级别的模块才允许作为目标。

**扫描结果（2026-12-11 实测，脚本口径与上文一致）**：

| 口径 | 数量 |
| ---- | ---- |
| `S` 非测试业务文件 | 1278 |
| `Z` 零直接 import 测试的文件 | **186**（其中 `src/lib/` 下 103 个） |
| `Z` ∩ 活代码（被其它源码 import） | **39** |
| `Z` ∩ 活代码 ∩ ≥120 行 | **20** ← **下一轮补测的真正目标集** |

（R165 任务书记载的「233 个零直测源码文件」是更早一轮、不同过滤口径的统计值；本轮用同一脚本重跑得 186，两者**口径不同、不可直接比较**，详见 `docs/reports/T894_报告.md` 的「锁定怪癖清单」#2。）

详见各轮任务书 `DEV_TASKS_2026*_R16*.md`。

### 5️⃣ `src/lib/utils/` 重复实现盘点（**仅盘点，本轮未改任何代码**）

> 用途：为后续任务书提供去重依据。**语义等价性判断以源码当前实现为准**，不是建议的理想形态。

| # | 重复实现对 | 文件与行数 | 语义是否等价 | 建议收敛目标 |
| - | ---------- | ---------- | ------------ | ------------ |
| 1 | `formatFileSize` | `src/lib/utils/format.ts:19-38`（20 行）<br>`src/lib/number-i18n.ts:70-87`（18 行） | **不等价**：前者自实现 1024 进制 + PB 钳制 + 负号处理，`decimals` 默认 1；后者走 `Intl.NumberFormat` + locale，第二参数是 locale 字符串而非小数位 | 以 `@/lib/utils/format` 为**无 locale 的基础实现**；`number-i18n` 保留为带 locale 的包装（内部委托），二者用不同函数名区分（如 `formatFileSize` / `formatFileSizeLocalized`）以免调用点静默改语义 |
| 2 | `formatNumber`（4 处） | `src/lib/utils/format.ts:49-65`（17 行，自实现千分位 + 指数 notation 处理）<br>`src/lib/number-i18n.ts:12-22`（11 行，Intl）<br>`src/i18n/utils.ts:25-27`（3 行，Intl，参数序为 locale-first）<br>`src/lib/log-aggregator/utils/helpers.ts:124-135`（12 行，K/M/B 缩写版） | **三组不等价**：`utils/format` 是自实现分隔符版；两个 Intl 版仅 locale/参数序不同（可互为包装）；log-aggregator 版是**量级缩写**（`1.2K`），语义完全不同 | `utils/format` 保留为「裸数字 + 自定义分隔符」基础实现；`i18n/utils` 与 `number-i18n` 统一收敛到 `number-i18n`（`i18n/utils` 改为 re-export，注意**参数序不同** `(locale, number)` vs `(number, locale)`，需保留旧名或加适配层）；log-aggregator 的缩写版应更名为 `formatNumberShort`（`number-i18n.ts:94` 已有同名同义实现），避免同名不同义 |
| 3 | `formatDuration`（4 处） | `src/lib/common.ts:58-81`（24 行，μs/ms/s/min 分级）<br>`src/lib/timing.ts:500-514`（15 行，μs/ms/s/min）<br>`src/lib/log-aggregator/utils/helpers.ts:104-119`（16 行，含 h/m 分级）<br>`src/lib/monitoring/utils.ts:108-110`（3 行，`"123ms"` 极简版） | **全部不等价**：`common` 与 `timing` 分级接近但小数位规则不同（`common` 对 <10ms 用 2 位小数，`timing` 固定 1 位）；log-aggregator 多出小时级；monitoring 版只做定点 + 单位后缀 | 收敛为 `@/lib/utils/format` 下的**单一 `formatDuration(ms, options)`**，用 options 表达「精度 / 是否含小时 / 单位后缀风格」；`common`/`timing`/`log-aggregator`/`monitoring` 全部改为调用它。**注意：`monitoring/utils` 版语义极简，直接替换会改变大量监控文案输出，需分批迁移** |
| 4 | `formatBytes`（3 处） | `src/lib/log-aggregator/utils/helpers.ts:89-99`（11 行，默认 2 位小数）<br>`src/lib/security/websocket-security.ts:488-494`（7 行）<br>`src/app/api/metrics/performance/route.ts:158-164`（7 行，模块私有） | **近似但不等价**：前者默认 `decimals=2`，另两处无小数位；后者各自私有 | 统一到 `@/lib/utils/format` 的 `formatFileSize`（已是 1024 进制 + 钳制版本）；`route.ts` 的私有函数与 `websocket-security` 的同名函数可直接删除改 import |
| 5 | `deepClone`（2 处） | `src/lib/utils/clone.ts:21-92`（72 行，WeakMap 环形引用处理）<br>`src/lib/collab/utils/id.ts:73-75`（3 行，**已转发**到 utils 的实现） | **已等价**（后者是前者的薄包装） | 保留 `utils/clone` 为唯一实现；`collab/utils/id.ts` 的转发可保留（作为 re-export），但**不应再有第三份实现**——本轮扫描未发现第三份 |
| 6 | `debounce`（3 处 + 1 DOM 包装） | `src/lib/utils/async.ts:25-95`（71 行，带 `cancel`/`flush`/`pending`）<br>`src/lib/search/debounce.ts:16-34`（19 行，纯延时）<br>`src/lib/log-aggregator/utils/helpers.ts:306-320`（15 行，纯延时）<br>`src/lib/utils/dom.ts:114-120`（DOM 事件包装，转发 async 版） | **不等价**：`utils/async` 带 `cancel`/`flush`/`pending` 控制句柄且保留 `this`；`search` 版只做 clearTimeout + setTimeout，不透传 `this`；log-aggregator 版同样不保留 `this` 且**不清空 timeoutId** | 收敛到 `@/lib/utils/async`（**它已有直测覆盖，且是 `dom.ts` 的上游**）；`search/debounce.ts` 与 `log-aggregator/helpers.ts` 的 `debounce` 改为 re-export。**注意 `search/debounce.ts` 另有 `debounceLeading`/`debounceCancellable` 两个变体，需先确认调用点是否依赖其“无 cancel 句柄”特性** |
| 7 | `throttle`（4 处 + 1 DOM 包装） | `src/lib/utils/async.ts:96-185`（90 行，含尾随执行与 `cancel`/`pending`，**2026-12-11 修复过第二窗口缓冲参数丢失**）<br>`src/lib/search/debounce.ts:140-168`（29 行，时间窗 + 尾随）<br>`src/lib/log-aggregator/utils/helpers.ts:286-301`（16 行，首调执行 + 无尾随）<br>`src/lib/monitoring/websocket-monitor.ts:48-60`（13 行，模块私有，首调执行 + 无尾随）<br>`src/lib/utils/dom.ts:132-138`（DOM 包装，转发 async 版） | **不等价**：`utils/async` 语义最强（尾随 + 句柄）；`search` 版是时间窗算法且**尾随调用会丢弃新参数**；另两处是「首调执行、无尾随」的弱化版 | 收敛到 `@/lib/utils/async`（唯一有直测的版本）；`search`/`log-aggregator`/`websocket-monitor` 三处改为 import。**注意：弱化版与强版对「窗口内第二次调用」的行为不同（丢弃 vs 尾随执行），迁移会改变这 3 个模块的运行时行为，需在迁移任务里逐个锁定断言** |
| 8 | `retry`（3 处） | `src/lib/utils/retry.ts:212-293`（82 行，完整版：退避 + 抖动 + `shouldRetry` + `retryWithResult`/`retryFetch`/`RetryCache`）<br>`src/lib/utils/async.ts:348-377`（30 行，**已转发**到 retry.ts，标注 `@deprecated`）<br>`src/lib/log-aggregator/utils/helpers.ts:325-345`（21 行，自实现：线性退避 `delay*(i+1)`、无抖动、耗尽后抛最后错误） | `async.ts` 版**已等价**（转发）；log-aggregator 版**不等价**（退避算法不同：线性 vs 指数；且总尝试次数 = `attempts` 而非 `attempts+1`） | `utils/retry` 为唯一实现；`async.ts` 保持转发（已 `@deprecated`）；log-aggregator 版改为转发 —— **注意总尝试次数差 1，且退避曲线由线性变指数**，迁移会改变重试耗时 |
| 9 | `memoize`（2 处） | `src/lib/utils/async.ts:186-329`（144 行，通用：`key`/`cache`/`ttl`/`maxSize`/`cacheErrors`，带 `clear`/`size`/`has`/`delete`）<br>`src/lib/db/cache.ts:728-733`（6 行，转发到内部 `MemoizationCache` 类） | **不等价**：底层是两套不同实现（`utils/async` 自带 Map + TTL，`db/cache` 用 `MemoizationCache` 类 + `MemoizationOptions`），仅 API 外形相似 | 保留两套但**明确命名边界**：`utils/async.memoize` 归「通用同步缓存」，`db/cache.memoize` 归「DB 查询缓存」；建议 `db/cache` 版改名为 `memoizeQuery`，避免同名误导 |
| 10 | `generateId`（2 处） | `src/lib/utils/id.ts:35-60`（26 行，优先 `crypto.randomUUID`，含 prefix）<br>`src/lib/log-aggregator/utils/helpers.ts:385-387`（3 行，`base36 时间戳 + Math.random`） | **不等价**：后者**非加密安全**、时间前缀可预测、无 UUID 格式 | log-aggregator 版改为调用 `@/lib/utils/id` 的 `generateId`；**注意日志 ID 若被外部依赖其格式（base36-短横线格式），需先确认消费方再改** |
| 11 | `groupBy`（2 处） | `src/lib/utils/array.ts:80-95`（16 行）<br>`src/lib/log-aggregator/utils/helpers.ts:432-447`（16 行） | **等价**（同一算法、同一返回类型 `Map<K, T[]>`；仅 key 泛型上界一个含 `symbol`、一个不含） | 收敛到 `@/lib/utils/array`；log-aggregator 版改为 re-export（泛型上界放宽到 `string \| number \| symbol` 即可） |
| 12 | `unique` / `uniqueBy` | `src/lib/utils/array.ts:63-65`（`unique`，3 行，基于 `Set`）<br>`src/lib/log-aggregator/utils/helpers.ts:475-485`（`uniqueBy`，11 行，基于 `keyFn`） | **不等价**（`uniqueBy` 是 `unique` 的泛化版，`utils/array` 无对应物） | 在 `@/lib/utils/array` 补 `uniqueBy(items, keyFn)`，log-aggregator 版删除后改 import |
| 13 | `cn`（Tailwind class 合并，4 处） | `src/lib/utils/ui.ts:18-41`（24 行，**自实现** clsx+Set 去重，**不做 twMerge 冲突消解**）<br>`src/components/dashboard/DashboardStats.tsx:58-60`（3 行）<br>`src/components/dashboard/RecentActivity.tsx:79-85`（7 行）<br>`src/components/dashboard/QuickActions.tsx:63-65`（3 行）（后三处均 `twMerge(clsx(inputs))`） | **不等价**：三个组件副本用 `clsx+twMerge`（能消解 Tailwind 冲突类），`utils/ui` 版本**不能**（如 `p-2 p-4` 会同时保留） | **建议以 `utils/ui.cn` 为唯一目标并改用 `clsx + twMerge`**（与三个组件副本一致），再让三个组件 import 它。**注意：`utils/ui.cn` 目前被广泛使用，改语义会影响现有渲染结果，须先补直测锁定当前行为再改** |
| 14 | `deepMerge` | `src/lib/log-aggregator/utils/helpers.ts:350-380`（31 行） | 全仓**仅此一份**，但同文件外的 `@/lib/utils/array` 无对应物 | 建议上移到 `@/lib/utils/object`（当前不存在），log-aggregator 改为 import（**低优先级，属「位置收敛」非「重复消除」**） |
| 15 | `sleep` / `parseJSON` 等小工具 | `src/lib/utils/async.ts:330-347`（`sleep`，18 行）<br>`src/lib/common.ts:37-43`（`parseJSON`，7 行） | 全仓各**仅一份**，无重复 | 无需处理（列出以说明扫描已覆盖 `src/lib/utils/` 全量导出） |

**盘点小结**：
- **完全等价、可直接收敛（低风险）**：#5 `deepClone`（已转发）、#11 `groupBy`、#12 `uniqueBy`、#4 `formatBytes`（删除私有副本改 import）。
- **需保留语义差异、以「改名 + 包装」方式收敛（低风险）**：#1 `formatFileSize`、#2 `formatNumber`、#9 `memoize`。
- **需行为迁移、必须配套直测（中高风险）**：#3 `formatDuration`（4 处差异大）、#6 `debounce`、#7 `throttle`（弱化版 → 强版会改变窗口内第二次调用的行为）、#8 `retry`（线性 → 指数退避、总尝试次数差 1）、#13 `cn`（自实现 → twMerge 会改变渲染输出）。
- **建议优先级**：先做 #4 / #11 / #12 / #5 的「删副本改 import」（零行为变化），再按调用点分批做 #6 / #7 / #8，每批配套直测；#13 `cn` 与 #3 `formatDuration` 涉及全局渲染/文案输出，放在最后并要求先补现状锁定测试。

### R169 补充（2026-12-11）

> 本节为上文「R160–R168 质量收口摘要」的增量补充，版本口径同上：**根 `package.json` 的 `version` = `1.14.4`，仍属未发布，未 bump 版本号**。质量门禁的完整运行方法见新增运行手册 `docs/QUALITY-GATES.md`。

#### 1️⃣ lint 告警收敛：47 → 1（详见 `docs/reports/T895_报告.md`）

巡检实测 `npx eslint src` → **47 problems（0 errors，47 warnings）**，全部命中 18 个文件（其中 12 个在 `src/lib/websocket/handlers/__tests__/helpers.ts`、7 个在中间件示例、各 2 个在 tasks 页面与插件探针、4 个在 `fake-db.ts` 夹具等）。R169-A（代码路）按以下方向清零**生产源码**告警，**实测终值（T895）：`npx eslint src` → errors = 0、warnings = 1（仅剩示例文件 `api-route-examples.ts` 的 `@ts-nocheck`）**，具体逐文件清单与等价性证明见 `docs/reports/T895_报告.md`：

| 类别 | 发现 | 处理方向（不改变运行行为） |
| ---- | ---- | -------------------------- |
| 类型导入类 unused | `src/lib/export/service/export-service.ts` 5×、`src/app/api/health/route.ts`、`src/lib/api/api-wrapper.ts`、`src/lib/middleware/{api-performance,security}.ts` 等共 9 条 | 纯类型导入改 `import type` 或删除；重导出（`export type`）必须保留 |
| 失效 disable 注释 | `input-validation.ts` 2×、`safe-expression.ts` 2×、`xss.ts`/`url-query-params.ts` 各 1× | 删除已失效的 `eslint-disable` 注释（不改语义） |
| **真缺陷** | `src/components/UserSettings/UserSettingsPage.tsx` `@next/next/no-location-assign-relative-destination`：`window.location.href` 直接赋值跳转 | 改用 `useRouter().push()`（客户端组件内、走应用路由） |
| hooks 派生状态 | `src/app/[locale]/tasks/page.tsx` 2× `react-hooks/set-state-in-effect` | 局部 disable + 注明理由（改派生 state 有回归风险，不动行为） |
| 环境类 | `useWebSocket.ts` 1× `exhaustive-deps`、`v192_users_orders_payments.ts` 1× `ban-types` | 按 `docs/reports/T895_报告.md` 分文件处置 |
| 可保留残留 | `websocket/handlers/__tests__/helpers.ts`（12× any）、`middleware/examples/api-route-examples.ts`（7 条）、`db/migrations/__tests__/fake-db.ts`、`offline/__tests__/helpers/fake-indexeddb.ts`、`plugins/__probe__/probe.ts` | 测试夹具/示例文件，不进入生产链路门禁；保留但在报告说明理由 |

**门禁阈值（写给后续任务书）**：`npx eslint src` errors 必须为 0、warnings 上限 6；总数回退超过 6 即视为回归。复现命令见下方「复现命令」与 `docs/QUALITY-GATES.md` 第 3 节。

#### 2️⃣ 零直测清单方法论 v2（import 图谱扫描口径收紧）

R168 时的方法论（下文 4️⃣ 小节）为 **Z=186 / Z∩活=39 / Z∩活∩≥120=20 三档口径**。R169 巡检（`DEV_TASKS_20261211_1613_R169.md` 背景段）把口径收紧为**单一 v2 口径**：

> **非测试文件且未被任何测试文件 import、行数 ≥ 120 行 → 原记 955 个；该数字已由 T898 复核判定作废（上轮未解析 `@/` 别名导入），更正后的基数为 56 个（其中生产面 40 个），见 `docs/reports/T898_报告.md` §4。**

即 v2 直接以「零直测 + ≥120 行」为判定，不再前置「是否被其它源码 import」的活性二次筛 —— 目的是把「值得写直测的规模」放在第一位，活性只在挑选补测目标时再叠加。**两个数字不可直接比较**（口径不同，类同 §4️⃣ 注记与 R165 的 233）：原记的 955 不再作为排期基数（见上），R168 的 20 是「活代码 ∩ ≥120 行」的当轮真正目标集。

R169-B 据此对 6 个生产面零直测大文件补直测（≥15 例/文件，见 `docs/reports/T896_报告.md`）：

| 文件 | 行数 |
| ---- | ---- |
| `src/lib/monitoring/root-cause/bottleneck-detector.ts` | 1395 |
| `src/lib/performance/root-cause-analysis/analyzer.ts` | 1245 |
| `src/lib/workflow/triggers.ts` | 1221 |
| `src/lib/realtime/notification-service.ts` | 1065 |
| `src/lib/utils/validation.ts`（25 个导出） | 1001 |
| `src/lib/monitoring/alert-manager.ts` | 909 |

> ⚠️ **复算备注（已被 T898 复核取代）**：R169-D 按别名全解析的 import 图谱口径复算为 ≥120 行候选 945 个中仅 56 个零直测（生产面 40 个），并确认上轮 955 系记账时未解析 `@/` 别名导入所致，故 955 作废；后续排期以 56（生产面 40）为基数、按 T898 的 P0/P1/P2 排序收敛。

#### 3️⃣ utils 去重第一批落地项（零行为变化）

承接上文 5️⃣ 小节盘点（15 组）中标为「零行为变化、低风险」的三项，R169-A 落地为**第一批**（落地结果与逐项等价性结论以 `docs/reports/T895_报告.md` 为准）：

| # | 项 | 目标实现 | 做法 |
| - | -- | -------- | ---- |
| 4 | `formatBytes` | `src/lib/utils/format.ts` 的 `formatFileSize` | 删 `src/lib/security/websocket-security.ts` 与 `src/app/api/metrics/performance/route.ts` 的模块私有副本，改调用统一实现（先核对小数位/负号语义，差异须在报告标注） |
| 11 | `groupBy` | `src/lib/utils/array.ts` 的 `groupBy` | `src/lib/log-aggregator/utils/helpers.ts` 改 re-export/调用；泛型上界放宽到含 `symbol` |
| 12 | `uniqueBy` | `src/lib/utils/array.ts` 新增 `uniqueBy(items, keyFn)` | log-aggregator `helpers.ts` 改为转发；该文件既有直测（`T869-helpers.test.ts`）必须全绿 |

其余各组（#1 `formatFileSize`、#2 `formatNumber`、#3 `formatDuration`、#6 `debounce`、#7 `throttle`、#8 `retry`、#9 `memoize`、#10 `generateId`、#13 `cn`、#14 `deepMerge`）按「第二批改名+包装 / 第三批行为迁移须配套直测 / 第四批全局输出最后做」的既有优先级排期，不在本批内。

### 复现命令

```bash
# 1. 类型检查（0 错误）
npx tsc --noEmit

# 2. 循环依赖（无环；--ts-config 必须带，否则 @/ 别名解析失败会跳过 415 个文件）
npx madge --circular --extensions ts,tsx --ts-config ./tsconfig.json src/

# 3. lint（errors = 0、warnings = 1；47 → 1 的收敛细节见 T895_报告.md）
npx eslint src

# 4. 单元测试（按 shard 分片）
pnpm run test:run

# 5. 文档自动清单无漂移
node scripts/gen-docs-index.mjs --check
```

> 以上五条命令的「期望结果 + 常见假阳性 + 出问题时怎么查」详见 `docs/QUALITY-GATES.md`（质量门禁运行手册）。

---

## 🛡️ R170–R171 质量收口摘要（2026-12-11 ~ 2026-12-12）

> 本章记录 R170、R171 两轮的质量收口结果。**版本口径：根 `package.json` 的 `version` = `1.14.4`（唯一事实源），本章内容属未发布工作，尚未 bump 版本号。**
> 本章所有数字均为 **2026-12-12 当日实测**（R171-C 用 import 图谱脚本现场重扫），**不使用历史文档里的旧基数（56 / 955 / 20 / 186 等）** —— 那些数字来自不同过滤口径的脚本，与本章 v3 口径**不可直接比较**。

### 1️⃣ lint 现状：0 errors / 1 warning（门禁阈值 errors=0、warnings≤6）

命令与原始输出（2026-12-12 00:27 实测）：

```text
/root/.openclaw/workspace/src/lib/middleware/examples/api-route-examples.ts
  1:1  warning  Do not use "@ts-nocheck" because it alters compilation errors  @typescript-eslint/ban-ts-comment

✖ 1 problem (0 errors, 1 warning)
```

- 唯一残留是**示例文件** `src/lib/middleware/examples/api-route-examples.ts` 第 1 行的 `@ts-nocheck`（`@typescript-eslint/ban-ts-comment`）。
- 该文件位于 `examples/` 目录、**不进入生产链路**（R169-A 已判定可保留），故维持现状不动；`npx eslint src` 的 warnings 仍在 ≤6 阈值内。
- 与 R169 终值（47 → 1）**一致**，无回退。

### 2️⃣ 红灯归零：`src/lib/utils-core.test.ts` 全绿

- **改前**：`npx vitest run src/lib/utils-core.test.ts` → **1 failed / 69 passed**。失败用例 `createAppError > should create error with message only` 断言 `error.statusCode` 为 `undefined`，实际为 `500`。
- **根因**：断言过期，**源码行为正确**。`createAppError` 走 `UnifiedAppError`，其 `statusCode = statusCode ?? getDefaultStatusCode(type)`（`src/lib/errors/unified-types.ts:101`），未指定 `code` 时 `type = INTERNAL → 500`，**永远不会是 `undefined`**。同仓对齐用例见 `src/lib/__tests__/t412-boundary.test.ts:337`。
- **改法**：仅把该条断言改为 `toBe(500)` 并补注释说明推导链，**不改 `src/lib/errors.ts` 的 `createAppError` 语义**（改源码会破坏 `t412-boundary` 与 `error-factory` 的既有断言，并改变对外契约）。
- **改后实测**（2026-12-12 00:35）：

```text
 ✓ src/lib/utils-core.test.ts (70 tests) 357ms
 Test Files  1 passed (1)
      Tests  70 passed (70)
```

### 3️⃣ 错误体系重复实现现状：`src/lib/errors.ts` vs `src/lib/error/core/error-factory.ts`

两处**各自实现过**一组同名函数（`createAppError` / `formatErrorMessage` / `isNetworkError` / `getErrorCode` / `getUserFriendly*`）。R171-A 的收敛结果与**必须保留的语义边界**如下：

| 函数 | `src/lib/errors.ts`（legacy 兼容层） | `src/lib/error/core/error-factory.ts`（新核心层） | R171 处置 |
| ---- | ------------------------------------ | ---------------------------------------------- | -------- |
| `createAppError` | 旧实现，与核心层**逐字等价**（同一 code→type 映射表 + 同一 `new UnifiedAppError(...)` 构造） | 唯一事实源 | ✅ **已收敛**：`errors.ts` 改为转发核心层；对外签名与行为不变，`error instanceof UnifiedAppError` 仍成立 |
| `formatErrorMessage` | Error 实例返原 message / 字符串原样 / 其余中文兜底 | 与左侧**逐字等价** | ✅ **已收敛**（同一份实现，转发） |
| `isNetworkError` | **message 关键字**判定（network/fetch/timeout/abort），**仅对 Error 实例生效**，额外兼容 unified `NETWORK_ERROR` | **只看** `toUnifiedError()` 推导的 unified type，对**任意入参**（含非 Error 值）判定 | ⛔ **禁止合并** —— 语义不同。两侧各加 JSDoc 标明「本函数语义 X，另一处 Y，勿混用」 |
| `getErrorCode` | 显式 code > 网络判定 > **legacy HTTP 状态码映射**（401/403/404/5xx）> `UNKNOWN` | 显式 code > **unified type 映射**，未知/内部兜底 **`SERVER_ERROR`** | ⛔ **禁止合并** —— 兜底值不同（`UNKNOWN` vs `SERVER_ERROR`）。仅加交叉注释 |
| `getUserFriendlyMessage` | 旧文案表 6 条 | 文案表 12 条：**6 条公共文案逐字相同** + 独有 6 条（`RATE_LIMIT` / `TIMEOUT` / `REGISTRATION_FAILED` / `WEAK_PASSWORD` / `MISSING_TOKEN` / `CONFLICT`） | ✅ **已收敛**：`errors.ts` 转发核心层。公共 6 条逐字不变；独有 6 条为 legacy 层的**行为增强**（旧表查不到 → 走兜底文案） |

> ⚠️ **使用提醒**：`isNetworkError` 与 `getErrorCode` 在两处**同名不同义**，跨模块调用必须确认 import 的是哪一个；`@/lib/errors` 的 9 处生产调用点**未做任何调用方式变更**。

### 4️⃣ 零直测清单 **v3** 口径与实测数字

**v3 判定口径**（相对 v2 的变化：解析规则补全 + 排除规则细化，**不再前置「活性」筛**）：

1. **集合 S**：`src/` 下所有 `.ts/.tsx/.js/.jsx/.mjs`，剔除测试文件（路径含 `__tests__/`、文件名含 `.test.` / `.spec.`、位于 `src/test/`）。
2. **被测集合 T**：解析每个**测试文件**的 `import … from` / `export … from` / `import()` / `require()` / `vi.mock()` specifier，**`@/` 与 `~/` 别名、相对路径都要解析到真实文件**；后缀回指规则：**`.js` → 试 `.ts`/`.tsx`**、**无后缀 → 试 `.ts/.tsx/.js/.jsx/.mjs`**、**目录 → 试 `index.*`**。
3. **零直测 Z = S − T**：没有任何测试文件直接 import 它。
4. **规模筛**：行数 ≥ **120**。
5. **排除规则**：`src/test/**`、`*examples*`（目录名或文件名）、demo 页（`src/app/demo/**`、`src/app/api/demo/**`、文件名含 demo）、`*.md`、`*.json`、`fixtures|mocks|__mocks__` 目录，以及**手工/示例脚本型文件**（`*.manual.*`、`*.test-light.*`、`*.optimized.*`、`*.example.*`、`*.legacy.*`、`*.deprecated.*` —— 这些不是活代码）。

**2026-12-12 实测结果**（脚本现场重扫，R171-C 报告 `docs/reports/T905_报告.md` 存档口径）：

| 口径 | 数量 |
| ---- | ---- |
| `S` 非测试业务文件 | **1268** |
| `T ∩ S` 被测试直接 import 的生产文件 | **1103** |
| `Z` 零直测（不限行数） | **144** |
| `Z ∩ 活代码`（被其它**生产源码** import） | **38** |
| **`Z ∩ ≥120 行`（v3 清单总数）** | **39** |
| **`Z ∩ 活代码 ∩ ≥120 行`（下一批补测真正目标集）** | **15** |

**39 个零直测文件（≥120 行）按类型分布**：`src/lib/` 库代码 **15**、Next 页面/布局 **12**、组件 **6**、API 路由 **2**、`tools` **1**、`middleware` **1**、`data` **1**、其它 **1**。

**15 个「活代码 ∩ ≥120 行」目标（P0 候选，按行数降序）**：

| 行数 | 文件 | 说明 |
| ---- | ---- | ---- |
| 651 | `src/lib/agents/core/repository.ts` | agent 仓库 CRUD（注意：`repository-optimized-v2.ts` 已有直测，见下表） |
| 608 | `src/lib/websocket/dashboard/RoomView.tsx` | WebSocket 房间面板组件 |
| 442 | `src/lib/agents/scheduler/dashboard/Dashboard.tsx` | 调度器面板组件 |
| 330 | `src/lib/auth/tenant/service.ts` | 多租户服务层 |
| 308 | `src/components/ai-report/hooks/index.ts` | AI 报告 hooks 出口 |
| 186 | `src/components/analytics/ErrorBoundary.tsx` | 分析域错误边界组件 |
| 183 | `src/lib/undo-redo/index.ts` | 撤销重做 barrel |
| 176 | `src/lib/undo-redo/types.ts` | 撤销重做类型定义 |
| 174 | `src/app/api/multimodal/_auth.ts` | 多模态鉴权守卫 |
| 150 | `src/components/UserSettings/user-settings-api.ts` | 用户设置 API 客户端 |
| 143 | `src/lib/realtime/types.ts` | 实时协作类型 |
| 142 | `src/lib/websocket/collab-types.ts` | 协作类型 |
| 142 | `src/middleware/auth.ts` | 认证中间件 |
| 139 | `src/lib/export/queue/bull-stub.ts` | 导出队列 Bull stub |
| 128 | `src/components/team/constants.ts` | 团队域常量 |

> 📌 **口径澄清（重要）**：R171 任务书背景段列出的 6 个「零直测生产面」文件 —— `TraceManager.ts`(771 行)、`DashboardManager.ts`(691 行)、`repository-optimized-v2.ts`(653 行)、`crawler-detection.ts`(563 行)、`sqlite-fts.ts`(664 行)、`advanced-search.ts`(665 行) —— **在 2026-12-12 实测时均已有直接 import 的测试文件**（`src/lib/observability/__tests__/hardening.test.ts`、`src/lib/observability/dashboard/__tests__/DashboardManager.test.ts`、`src/lib/db/__tests__/optimization.test.ts`、`src/lib/middleware/__tests__/crawler-detection.test.ts`、`src/lib/search/__tests__/sqlite-fts.test.ts`、`src/lib/search/__tests__/t621-search-cleanup.test.ts`）。**任务书背景段的这组数字已过期**，本轮不作为补测目标；实际目标集以本节 v3 实测表为准。

> ⚠️ **历史数字不可直接比较**：R168 的 `Z=186 / Z∩活=39 / Z∩活∩≥120=20`（三档口径，含活性前置筛）、R169/T898 的 `56（生产面 40）`（v2 口径）、更早的 `955`（**已被 T898 判定作废**，源于未解析 `@/` 别名）—— 三者过滤规则各不相同。**排期基线请只用本节的 v3 数字。**

### 复现命令（本轮实测用）

```bash
# lint（0 errors / 1 warning）
npx eslint src

# 红灯归零后的定向回归
npx vitest run src/lib/utils-core.test.ts

# 文档自动清单无漂移
node scripts/gen-docs-index.mjs --check
```

### R172–R173 增量（2026-12-12，文档巡检补记）

> 本小节由 2026-12-12 文档/Bug 巡检子代理按 `git log` 与既有报告（`T906`/`T908`–`docs/reports/T913_报告.md`）补记，取代此前「R172/R173 已提交但 README/INDEX/CHANGELOG 仍停在 R171 口径」的漂移。版本口径不变：根 `package.json` = `1.14.4`，仍未 bump。

- **zod v4 迁移（R172-A/R173-A，`f33f3dca6c`，报告 `T906`/`T910`）** — 生产 4 文件 8 处：`z.nativeEnum→z.enum`（backup/protocol）、`z.string().datetime()→z.iso.datetime()`（api validation）、`z.string().email()→z.email()`（auth token），测试区同步 3 处；同输入新旧对比 DIFF=0。注意 `z.iso.datetime()` 默认拒绝 `+08:00` 偏移（与旧默认等价），接受偏移需 `{offset:true}`，属契约变更、未做。
- **env 可配置收敛（R172-D，`ec9adad4d4`，报告 `T909`）** — 调度测试端口 `3002` 改读 `SCHEDULER_TEST_PORT`、开发 CORS 来源改读 `CORS_DEV_ORIGINS`，缺省/非法值回退原行为。
- **真实 Bug 修复（`deb9a693ac`）** — export 千分位格式化返回 `NaN`、filter-parser OR 组合求值顺序错误；另 `873555612f` 做时间单位常量化（`src/lib/common.ts`、`src/lib/date.ts`，报告见 `docs/audit-2026-12-12-code-optimization.md`）。
- **零直测补测续批** — R172-C/T908 为 4 文件补 110 例（ai-report hooks / ErrorBoundary / user-settings-api / team constants）；R173-C/T912 补 76 例（require-bearer / translations / Skeleton / bull-stub）。R171 的 v3 清单数字（`Z∩活∩≥120=15`）为补测前基线，未按新测试重扫，引用时以报告为准。
- **测试类型收敛（R173-B，`62e5b7d036`/`17b7166788`/`e0e58caec7`，报告 `T911`）** — `tsconfig.test.json` 口径错误数官方三段计数：783（基线）→ 681（官方复计）；其后 T817 清零与 T798 SearchFilter 泛型修复落地后投影约 654（**非官方全量复计**，见 `docs/reports/T911_报告.md` 怪癖#1）。主仓 `tsc --noEmit` 仍为门禁口径。

### R186–R195 增量（2026-12-12，开发巡检补记）

> 本小节由 2026-12-12 开发巡检按 `git log` 补记。版本口径不变：根 `package.json` = `1.14.4`，仍未 bump。以下仅登记已提交事项，详细结论以各轮报告为准。

- **R186（性能/构建/仓库治理）** — bundle 门禁急加载上限与图片优化复核（`afb53b5254`/`4cebb7ac82`，报告 `docs/reports/R186-A-performance-gate-fix.md`）；standalone 构建排除 env 文件（`5e2dfdf339`，`docs/reports/R186-B-standalone-env-fix.md`）；移除未用 lodash 直依赖（`746a6bbcf9`，`docs/reports/R186-C-dependency-hygiene.md`）；gitignore 敏感文件加固（`73cbc838e9`，`docs/reports/R186-D-repo-governance.md`）。
- **R187（sleep 统一 / 分支治理 / 报告归档）** — 第一批 sleep 实现统一转发到 `utils/async`（`a62108e911`，`docs/reports/R187-B-sleep-unification.md`）；陈旧分支治理提案（`24374d6e9a`，仅提案、**不执行删除**，`docs/reports/R187-C-branch-governance.md`）；报告分 5 批迁入 `docs/reports/`（`3b2579d552` 等，`docs/reports/R187-D-reports-archive-migration.md`），索引计数随后刷新（`9bc0ce34ae`）。
- **R188（前端修复）** — PWA manifest 图标指向真实文件并补 `any` purpose、`theme_color` 对齐 `#06b6d4`（`1d84f7dd65`）；`HEAD /api/health` 不再透传响应体并补空 body 直测（`9744b76734`）；`7zi-frontend` 显式声明 lint 所需 `eslint@10.1.0`（`6064b96e10`）；移动端禁用导航项真禁用、Header 按钮 44px 触控、装饰图标 `aria-hidden`（`2af65dbb9f`）。
- **R189（图片懒加载 / workflow-service）** — 列表图片加 `loading=lazy`+`decoding=async`+`sizes`（`771c975f52`，脚本 `scripts/check-image-loading.mjs`）；workflow-service `SERVICE_API_KEY` 改常量时间比较并补鉴权回归直测、README 补 `SERVICE_API_KEY`/`ALLOWED_ORIGIN` 配置说明（`12537dd599`）；统一 JSON 错误/404 响应、畸形 JSON 不再泄露堆栈（`f67a087f64`）。
- **R190–R191（加固 / 前端性能 / 鉴权门控 / 阈值）** — 日志脱敏保形并防循环引用 `RangeError`（`45d8cab796`）；workflow-service 鉴权前移至 body 解析前、Bearer 大小写不敏感、关 `X-Powered-By`、404/400 不泄露内部错误（`3d9764bd8b`）；API 500 响应不再回吐内部错误信息（`8f8846644b`）；`GET /api/database/optimize` 补 `withAdmin` 门控（`fc910d4161`）；前端图片懒加载扩至 9 文件（`5f21d5ede9`）；自适应阈值上界改 Tukey IQR 栅栏 + NaN/Infinity 守卫（`118fbb81db`）；`.env.example` 订正 `DATABASE_URL`/`DATABASE_PATH` 为两套独立连接（`e7988996af`）；Node engines 统一 `>=22`（`1eb2343177`）；报告 `docs/reports/R191-A/B/C/D-*.md`。
- **R192–R195 续修** — standalone 追踪/清理修复（`8bd8d7e35d`/`9e84421709`）、gitignore 日志/备份/归档规则锚定到仓库根避免误伤子项目（`c1d654142e`）；中间件 barrel 补导出 `crawler-detection`/`user-rate-limit` 示例改直连并去掉 `ts-nocheck`、retry 上限改只认 `options.maxRetries`（`422fc64fe0`/`df10cf0a74`）。
- **根 lint 收敛** — 根 lint 脚本收敛为 `eslint src`，与 `eslint.config.mjs` 忽略口径一致（`db5fdc4816`）。
- **R192 全量复测收口** — 根 Vitest 排除 Playwright 用例目录（`e2e/`、`tests/e2e/`、`tests/mobile/`、`src/test/e2e/`），避免 17 个 `*.spec.ts` 被误收导致套件级失败（`026a0dd2d3`）。

### R196 增量（2026-12-12，文档补记口径）

> 本小节为 **R196 系列的文档同步登记**，不新增功能口径；版本口径不变：根 `package.json` = `1.14.4`，仍未 bump。

- **CHANGELOG 补齐 R186–R195 手工段落** — `CHANGELOG.md` 此前手工段落停在 R172–R173，本轮新增 `[未发布] / 2026-12-12（R186–R195）` 段落，按 `git log` 归并性能门禁、依赖卫生、分支治理、前端图片性能、API 鉴权门控、日志脱敏、workflow-service 加固、`utils` retry、middleware barrel、vitest 排除 Playwright 目录、anomaly-detection 自适应阈值等已提交内容（详见 `docs/reports/R196-D-changelog-sync.md`）。
- **README / docs/INDEX 口径同步** — 本文件「R186–R195 增量」小节补入 R190–R191 与 R192 全量复测收口条目；`docs/INDEX.md`「🆕 最新更新」同步登记 R196 补记口径与 `docs/reports/R191-A/B/C/D-*.md` 报告。

### R197 增量（2026-12-13，搜索/鉴权、测试基础设施、监控与告警）

> 版本口径不变：根 `package.json` = `1.14.4`，仍未 bump。以下仅登记已提交内容，集中报告见 `docs/reports/R197-R198-docs-consolidation-20261213.md`。

- **R197-A（搜索与邀请缺陷）** — FTS 写后失效缓存并修正 `createIndex` 重建清理（`e7685d0ba9`）；`updateEntities` 改合并更新，避免更新单个实体清空其他实体（`14b3e3c81a`）；`inviteToTenant` 改查被邀请人邮箱，修复邀请恒失败（`74ecced46e`）。
- **R197-B（测试基础设施与覆盖）** — 修复解析、导入、mock、未声明依赖及孤儿测试，使多组套件恢复可加载；订正 R196-E 基线归因为基础设施断裂、断言契约漂移与桩实现叠加（`7dc6aa751d`，详见 `reports/R197-B-test-infra-repair-20261213.md`）；补齐 WebSocket、workflow-engine 与 utils 的错误/边界覆盖（`067a3a453c`/`fe1d1f6ff7`/`a8738c22ba`）。
- **R197-C（监控计时器生命周期）** — 保存内存轮询句柄，`destroy()` 后正确清理并防止 destroy→init 叠加轮询与重复监听；其余监控模块统一在销毁时置空定时器字段（`8fc0a3a475`，报告 `docs/reports/R197-C-timer-lifecycle.md`）。
- **R197-D（邀请邮件）** — 邀请落库后接通邮件发送；无密钥时跳过，发送失败不回滚邀请，Token 不进入日志或响应（`40b51036f3`）。生产送达仍待注入 `RESEND_API_KEY` 并真实验收。
- **R197-E（前端性能告警）** — Email/Slack/Webhook/Telegram/Dashboard 接通真实发送；统一超时与 HTML 转义，敏感配置不入日志；`Promise.allSettled` 隔离单通道失败；`MonitoringProvider` 将 `performance-alert` 映射为 Toast 并在卸载时清理监听（`30be74c72e`，定向测试 69/69 通过）。外部通道仍须受控配置装配，详见 `docs/reports/R198-A-verify-R197-D-E.md`。

### R198 增量（2026-12-13，utils 重构、retry 补测与命令补齐）

> 版本口径不变：根 `package.json` = `1.14.4`，仍未 bump。

- **R198-A（代码重构，`d9fca703bd`）** — 在 `src/lib/utils/object.ts` 提取 `isMergeableObject`，消除 `deepMerge` 重复判定；无独立报告。
- **R198-B（retry 补测，`f335ddb301`）** — 新增 479 行分支测试，覆盖状态码、关键字、timeout、AbortSignal 与 RetryCache；无独立报告。
- **R198-C（README 命令，`e3c4e054d8`）** — 补齐测试与构建分析脚本入口；后续巡检确认常用命令与三处 `package.json` scripts 对应存在。

### R201 增量（2026-12-13，7zi-frontend 搜索/导入去假成功）

> 版本口径不变：根 `package.json` = `1.14.4`，仍未 bump。

- **未实现端点改为 501** — `7zi-frontend` 子项目的 `GET /api/search`、`POST /api/data/import` 与导入历史不再返回模拟结果/假成功计数（真实搜索与导入在根项目 `src/app/api/search`、`src/app/api/data/import`）；搜索建议端点改为真实调用 `@/lib/search/suggestions` 的 `getSuggestions`。定向直测 **21/21 通过**，触及路由 `eslint` 0 错误，详见 `CHANGELOG.md` 的 R201 段。

### R202 增量（2026-12-13，工作流编辑器与自动化动作去假成功）

> 版本口径不变：根 `package.json` = `1.14.4`，仍未 bump。

- **模拟执行下线** — 工作流编辑器删除固定时长返回 `COMPLETED` 的模拟执行（真实节点执行器尚未接通，启动只留警告日志）；自动化引擎改为显式依赖注入（`AutomationEngineDependencies`），未装配执行器/通知/自定义处理器时动作明确失败。前端直测 **81/81**、根目录 **43/43 通过**，详见 `CHANGELOG.md` 的 R202 段。

### R206–R266 增量补登（2026-12-14 ~ 2026-12-15，测试存量收口与安全/类型债续修）

> 版本口径不变：根 `package.json` = `1.14.4`，仍未 bump。本段为 R267-C 回填补登，依据 `git log`（2026-12-13 ~ 2026-12-15）与 `docs/reports/` 已归档报告；R206–R219 提交信息未逐轮编号，按区间合并概述，不臆造逐轮数字。

- **R204–R205 收尾（2026-12-13）** — 统一分页迁移收尾与路由级契约补测、裸数值解析守卫（`scripts/check-numeric-parse.mjs`，扫描 132 个路由文件无未豁免命中）与枚举参数审计（新发现 11 项，P0×2/P1×5/P2×4，仅登记）；详见 `docs/INDEX.md`「R204/R205 增量」段。
- **R206–R245（2026-12-14，区间概述）** — 前端各分片按 HEAD 基线对照收口（monitoring/analytics、notifications/pwa/rooms、validation/db、search/knowledge、WorkflowEditor、api/stores 等，存量失败逐片登记不变/清零）；零覆盖/零直测补测 T1111–T1126 批次（RealtimeService、RoomView、调度器 Dashboard、多模态鉴权、CompilerDiagnostics、MessageBuilder 等）；测试类型债分批收口（R226–R232 等多批 `fix(types)`）；R233 后端格式化复绿、R234 CSV 导入清单/表名分离、R235 文档门禁与自动清单刷新、R241 PricingCard 类型补齐入库、R243 `.local-archive/` 忽略、R244/R245 INDEX 手工计数与顶层目录登记表补全。
- **R246–R266（2026-12-14 ~ 2026-12-15）** — R246 botmem 指针漂移处置、R247 ESLint 缓存启用、R249 health 用例桩接 route handler、R250 环境变量凭据轮换清单（仅变量名）、R251–R255 存量失败与真实缺陷集中修复（校验/原型污染/webhook 超时带标等）、R256 五路由参数守卫回归、R257–R258 根仓权限测试对齐真实 API（34 例孤儿规格消除）、R259–R264 测试存量逐批解封（fake-timer 误判、空壳断言、顺序错位等定性后修复）、R265-A errors 大小写双份收敛为正本+re-export shim、R265-B README skip-worktree 表述对齐 AGENTS 正本、R266 只读审计收口（rooms 三副本定性、CORS 四处定级、CSRF 误报确认）。详见 `CHANGELOG.md` 的 R206–R266 补登段。

### R267–R275 增量补登（2026-12-15，`@ts-nocheck` 分片摘除收官与契约对齐）

> 版本口径不变：根 `package.json` = `1.14.4`，仍未 bump。本段为 R278 补登，依据 `git log`（2026-12-15，区间 `702f884ee4` ~ `f31651f3a2`）与 `reports/r267`–`r273` 已归档报告及 R275 提交 diff；文件数/例数均取自提交 diff 与报告实测值。

- **R267-D 试点与分片门禁（`702f884ee4`/`e5dda1877b`）** — 4 个搜索组件测试摘除整文件 `@ts-nocheck`；新增分片类型检查脚本 `scripts/type-check-tests.mjs`（378 行），并确立「本机全量 `tsc -p tsconfig.test.json` 不可行（OOM/超时）」的分片约束。
- **R268 组件契约对齐 + 第二批摘除（`e16a9f6acc`/`a2fb5c2dd7`）** — 9 个组件测试的 mock 载荷与断言对齐真实实现契约；`search`/`utils`/`cache`/`permissions` 27 个测试文件摘除 `@ts-nocheck`。
- **R269 websocket + permissions 摘除与前端 flaky（`a64ec3d695`/`ad41094fe6`）** — 实测整文件 `@ts-nocheck` 测试为 14 个（websocket 7 + permissions 7，任务书「17」为注释文本误报）；修复 auth 续期竞态与分组排序两例时序 flaky。
- **R270 OT 桩透传与 API 集成契约（`a6cccd5fc5`/`231e48659c`）** — 协作桩改 `importOriginal` 透传真实 OT 实现，消除手写桩假逻辑（19 failed → 15 failed）；`7zi-frontend/tests/api-integration` 五件套同片收口 **176/176 通过**。
- **R271 websocket 归零 + middleware 摘除（`7eb62e603b`/`0821a351b3`/`70f4677445`）** — websocket 剩余 15 例按已锁生产契约对齐，三文件 **96/96 通过**，全量护栏 **31 文件 / 1192 例 0 failed**；middleware 6 个测试摘除（类型错误 88 → 0，vitest 201 passed）；`PerformanceDashboard` 幽灵重连守卫。
- **R272 realtime / app-api / lib-agents 三片摘除（`4c0a1b9df5`/`bb001e618d`/`e4e593aabe`）** — 合计 45 个测试文件摘除整文件 `@ts-nocheck`，分片类型检查均 **pass / 0 错误**。
- **R273 monitoring / websocket / plugins 摘除与真修复（`d5598df5b9`/`1a0769d12f`/`55bba641e7`/`e60e7b57fd`）** — monitoring 35 个测试文件、websocket + rate-limit（3 个 `@ts-nocheck` + 24 处遗留行级 `@ts-expect-error`）、`src/lib/plugins` 4 个生产文件类型收窄 + `src/lib/api`/`src/lib/prefetch` 2 个测试文件摘除（提交 diff 实测 6 个 `src/` 文件）；主 `tsc --noEmit` **0 错误**、`tsconfig.tests.json` **0 错误**（按 R273-C 报告实测值）。⚠️ R273-C 报告自述的其余 38 个测试文件截至 HEAD `4941ca0df0` 尚未入库（工作区在制品）。
- **R275 生产 CORS 禁止回退通配 origin（`f31651f3a2`）** — `src/middleware/cors.ts` 生产环境剔除通配 origin `*`、`credentials: true` 时绝不输出 `*`；`src/lib/middleware/cors.ts` 生产路径回退到显式白名单 `ALLOWED_ORIGINS`；开发通配策略保留并加显式「仅限开发」注释；补测试覆盖「生产 + credentials 不得返回 `*`」。
- **摘除总量与残留（按提交 diff 实测）** — R267-D ~ R273-C 合计删除整文件 `@ts-nocheck` 指令行 **118 处**、遗留行级 `@ts-expect-error` **40 处**；按 HEAD（`4941ca0df0`）实测 `src/**/*.test.ts(x)` 仍带整文件 `@ts-nocheck` 者 **32 个**（含 R273-C 因暴露真实类型错误而主动恢复标记者，详见 `reports/r273-deferred-ts-nocheck.md`），另 `src/lib/plugins/PluginLoader.ts`（2 处）与 `src/lib/plugins/PluginManager.ts`（1 处）保留行级 `@ts-expect-error` 历史残留待真修复。

## 🛡️ R344–R349 质量收口摘要（2026-12-28 ~ 2026-12-29）

> 版本口径不变：根 `package.json` = `1.14.4`，**本轮未 bump 版本号**。
> 本段由 **R349-B** 追加（2026-12-29），**数字全部来自实跑**；R344–R348 的增量数字**转引自各路报告**，已在下方标注出处。
> 完整报告：[`docs/reports/2026-12-29-R349-B-docs-and-ci-hard-gates.md`](./docs/reports/2026-12-29-R349-B-docs-and-ci-hard-gates.md)。

#### 1️⃣ 主 CI 新增两道硬门 job / 三道命令（R349-B，本轮核心）

`.github/workflows/ci.yml` 新增**两个独立 job**，均为**硬门**（**无 `continue-on-error`、无 `|| true`**）：

| Job | 命令 | 退出码语义 | 现状 |
|---|---|---|---|
| `docs-index` | `node scripts/gen-docs-index.mjs --check` | `0` = 自动区块与磁盘一致；`1` = 漂移；`2` = 环境错误 | ✅ **exit 0** |
| `numeric-parse-stale`（**两个 step**） | ① `node scripts/check-numeric-parse.mjs --check-stale`<br>② `node scripts/check-numeric-parse.mjs --check-anchor-stale` | `0` = 无腐化豁免；`1` = 存在腐化豁免；`2` = 参数错误 | ✅ **两个 step 都 exit 0**（C 路清理后复测已转绿） |

- **为什么补 `docs-index`**：该命令此前**只在 `.github/workflows/backend-ci.yml:547` 执行**，主 CI 根本不跑 —— 主线索引漂移无人拦截。R348-A 新增报告后出现的漂移就是活证据。
  **刻意不做「自动 `--write` 再提交」的兜底** —— 自动修复会让门禁形同虚设：谁都能靠重跑脚本把红灯刷绿，而没人再去看「索引为什么漂了」。
- **为什么补 `numeric-parse-stale`**：R348-A 落地了「豁免腐化」检测（`scripts/lib/guard-stale.mjs`），但此前**没有任何 CI 引用它** —— 腐化仍然只靠「人记得清理」。
- **为什么有「三道命令」而不是两道**：R349-C 补了第二个**正交**的腐化开关 `--check-anchor-stale`（管 `ALLOWLIST` 逐项锚点豁免的**锚点失配**；`--check-stale` 只管**路径型**腐化）。
  R349-C 报告明确写了「`--check-anchor-stale` 尚未接入 CI workflow —— 本轮未改 `.github/**`（禁改范围）」，
  `.github/**` 属本路范围，故由本路接入 —— 作为 `numeric-parse-stale` job 内的**第二个 step**（同一脚本、同一批文件，只是腐化维度不同；失败时看日志即可区分维度）。
- **零新增 `continue-on-error`** → **不需要**改仓库根的 `CI-GATE-REGISTRY.json`。
  实测 `node scripts/ci/gate-registry-check.cjs` → `Registered: 36 / Unregistered: 0`、总 continue-on-error **36**（与本轮改动前一致）。
- **CI/CD 总结 job 同步**：`summary.needs` 增加这两个 job；硬门判定由「类型检查 + 构建」扩展为「**类型检查 + 构建 + 文档索引一致性 + 守卫豁免腐化检查**」。
- 两个新 job 都**不需要 `pnpm install`**（纯 Node 实现，`node:fs` / `node:path` / `node:child_process`），省 runner 时间。

#### 2️⃣ 裸数值解析守卫：三种口径别搞混（R348-A 能力 + R349-B 接线）

| 口径 | 命令 | 关注对象 | R349-B 实测 | 退出码 |
|---|---|---|---|---|
| **违规口径** | `--json` / `--check` / 无参数 | `violations[]`（**未豁免**的裸解析） | **扫描 199 文件 / `violations: []` / `exempt: 5`** | **0** |
| **腐化口径（stale）** | `--check-stale` | `staleExemptions[]`（**已失效**的豁免条目） | **`staleExemptionCount: 0` / `activeExemptions: []`** | **0**（绿） |
| **建议口径** | `--prune-stale` | 同上，只打印 `#` 注释形式的删除建议 | 无腐化 → 无建议输出 | 0（只打印，不落盘） |

- **`5 条豁免` ≠ `腐化数`，不可相加、不可互相替代**：
  `exempt: 5` 是 `ALLOWLIST` 的**逐项锚点豁免**（每条对应一处真实存在的裸解析，都写明了理由）；
  `staleExemptionCount` 是 `AUTO_EXEMPT_FILES` 的**整文件自动豁免**中**已失效**的条目数（每条对应的文件当前**已无任何真实裸解析命中** → 豁免已不承担作用）。
  **当前实测 `staleExemptionCount: 0`** —— R349-C 已把 11 条腐化豁免清理完毕，`AUTO_EXEMPT_FILES` 归零。
- **腐化原因三判定**：`file-missing`（文件已删）/ `not-scanned`（文件在但已不在扫描范围）/ `no-hits`（在扫描范围内、真实代码行上已无命中；**注释与字符串里的字面量不算命中**）。R348-A 检出时 11 条**全部为 `no-hits`**；R349-C 清理后**当前为 0 条**。
- **默认行为向后兼容**：不带 `--check-stale` 时腐化**只报告、不影响退出码**，`ok` 仍只由 `violations.length === 0` 决定。
- **「红 → 绿」两态都已实测到**：R349-B **接线当时**（C 路清理前）→ exit **1** / **11 条**腐化；
  **R349-C 清理后复测** → exit **0** / `staleExemptionCount: 0` / `staleAnchorCount: 0` / `activeAnchors: 5 条全部命中`。
  门禁的价值恰恰在于「腐化存在时它就红，清理完成后它就绿」—— **不需要**（也不应）用 `continue-on-error` 绕过。
  **R349-B 未改** `scripts/check-numeric-parse.mjs` 的 `AUTO_EXEMPT_FILES`（删除豁免属破坏性操作，且该数组在 C 路范围内）。
- 详见 `docs/QUALITY-GATES.md` §7.9「**腐化豁免 (stale) 口径**」。

#### 3️⃣ R344–R348 增量补登（数字转引自各路报告，未逐一复核）

| 路号 | 增量 | 关键数字 | 出处 |
|---|---|---|---|
| **R344-A** | 编排层环境变量如实登记进 `scripts/env-catalog.mjs`；删除 `DEPLOY_INJECT_ONLY_WHITELIST`（编排层**不再有任何豁免名单**）；`docs/ENVIRONMENT-VARIABLES.md` 重新生成 | 登记 **19** 个变量 / **5** 个新分组；变量总表 **313** 个变量 / **25** 组 | `docs/reports/2026-12-28-R344-A-env-catalog-deploy-vars.md` |
| **R344-C** | 守卫覆盖面只读体检：盘点「清单型常量」，逐条判定是否真缺口 | **12 处**清单型常量；「唯一硬编码清单型守卫只有 2 个是真缺口」，其中 `check-numeric-parse.mjs` 未覆盖 `7zi-frontend/src/app/api`（**61 路由 / 13 文件 / 26 处裸解析未判**） | `docs/reports/2026-12-28-R344-C-guard-coverage-audit.md` |
| **R345** | 文档缺口审计（只读）：产出 §7.1 / §7.13 等章节的口径订正建议 | 建议逐条落地状态见 R347-C 报告 §三 | `docs/reports/2026-12-28-R345-doc-gap-audit.md` |
| **R346-A** | `deploy-scripts/**` 纳入 env 守卫扫描范围；其引用但此前未登记的变量逐个 grep 确认真实消费点后登记进 catalog | 登记 **12** 个变量；`check-env-example` → exit **0**（缺失 **0 / 0**） | `docs/reports/2026-12-28-R346-A-deploy-scripts-env-coverage.md` |
| **R347-A** | 前端树裸 `parseInt`/`parseFloat` 收敛到既有 helper；扫描根由「仅 `src/`」扩为「`src/` ∪ `7zi-frontend/src/`」 | **26 处**裸解析收敛；扫描文件数 **141 → 199** | `docs/reports/2026-12-28-R347-A-frontend-numeric-parse-migration.md` |
| **R347-B** | 后端分支测试补测 | 新增用例 **120** 条（jest **78** + node:test **42**）；Branch **93.62% → 93.72%**、Funcs **89.18%**、Stmts **95.72%** | `docs/reports/2026-12-28-R347-B-backend-branch-tests.md` |
| **R347-C** | 文档口径对齐（§7.1 / §7.5 / §7.8 / §7.9 / §7.11 / §7.13）+ R345 建议逐条落地状态 | — | `docs/reports/2026-12-28-R347-C-docs-alignment.md` |
| **R348-A** | 守卫豁免腐化检测落地：新增共享库 `scripts/lib/guard-stale.mjs`；`--check-stale` / `--prune-stale`；`check-image-loading.mjs` 新增清单漂移报告 | **11/11** 条 `AUTO_EXEMPT_FILES` 全部腐化（`no-hits`）；脚本单测层 `# tests 507 / # pass 507 / # fail 0` | `docs/reports/2026-12-28-R348-A-guard-stale-detection.md` |
| **R349-A** | 断点续跑 `executionId` 缺陷修复 + 后端分支覆盖提升 | 由 A 路自行登记 | `docs/reports/2026-12-29-R349-A-*.md` |
| **R349-C** | 锚点豁免腐化检测（`ALLOWLIST` 锚点失配判定），复用 `scripts/lib/guard-stale.mjs` | 由 C 路自行登记 | `docs/reports/2026-12-29-R349-C-*.md` |

#### 4️⃣ 本轮收口实测（2026-12-29，R349-B 实跑）

| 门禁 | 命令 | 实测 |
|---|---|---|
| 统一执行器（默认安全子集） | `node scripts/run-quality-gates.mjs` | **17/17 PASS、0 失败**、exit **0**（含 `docs-index` PASS） |
| 文档索引一致性 | `node scripts/gen-docs-index.mjs --check` | exit **0** |
| 裸数值解析守卫 | `node scripts/check-numeric-parse.mjs --json` | exit **0**、**199 文件 / 0 违规 / 5 豁免** |
| 守卫豁免腐化检查 | `node scripts/check-numeric-parse.mjs --check-stale` | **exit 0**、`staleExemptionCount: 0` / `staleAnchorCount: 0`（C 路清理后复测已转绿） |
| CI 门禁注册表 | `node scripts/ci/gate-registry-check.cjs` | exit **0**、`Registered: 36 / Unregistered: 0` |
| 环境变量示例一致性 | `node scripts/check-env-example.mjs` | exit **0**；源码 **293** 个变量；`.env.example` **346** / `.env.production.example` **315**，缺失均 **0**；未被源码直接引用 **53** 个（其中 **36** 个被部署编排消费） |
| next/image 加载属性守卫 | `node scripts/check-image-loading.mjs` | exit **0**、`checked=33 failures=0` |

#### 5️⃣ 复现命令

```bash
# 本轮新增的两道 CI 硬门（本地等价复现）
node scripts/gen-docs-index.mjs --check        # 期望 exit 0
node scripts/check-numeric-parse.mjs --check-stale   # 期望 exit 0（当前已绿；C 路清理前为 11 条腐化 → exit 1）

# 门禁注册表零漂移（确认零新增 continue-on-error）
node scripts/ci/gate-registry-check.cjs         # 期望 Registered 36 / Unregistered 0

# 全量默认安全子集
node scripts/run-quality-gates.mjs              # 期望 17/17 PASS
```

> ⚠️ **本轮边界声明（R349-B）**：未改 `scripts/**`、`7zi-backend/**`、`workflow-engine/**`；未改仓库根 `CI-GATE-REGISTRY.json`；
> 未执行 `git add` / `git commit` / `git reset` / `git clean`。

---

## 🛡️ R350 增量：锚点豁免腐化独立 CI 硬门（2026-12-29）

> 版本口径不变：根 `package.json` = `1.14.4`，**本轮未 bump 版本号**。
> 本段由 **R350-B** 追加（2026-12-29），**数字全部来自实跑**。
> 完整报告：[`docs/reports/2026-12-29-R350-B-docs-and-anchor-stale-ci-gate.md`](./docs/reports/2026-12-29-R350-B-docs-and-anchor-stale-ci-gate.md)。

#### 1️⃣ 主 CI 新增第三道独立硬门 job

`.github/workflows/ci.yml` 新增**独立 job** `numeric-parse-anchor-stale`：

| 项 | 值 |
|---|---|
| Job 名 | `numeric-parse-anchor-stale` |
| 显示名 | 锚点豁免腐化检查 (check-numeric-parse --check-anchor-stale) |
| 命令 | `node scripts/check-numeric-parse.mjs --check-anchor-stale` |
| 硬门语义 | **无 `continue-on-error`、无 `|| true`**、无「自动 `--write`/`--prune-stale` 后提交」兜底 → 非 0 即 job 红 |
| 退出码语义 | `0` = 无锚点型腐化；`1` = 存在腐化锚点（`staleAnchorCount > 0`）；`2` = 参数错误 / 根目录不存在 |
| 依赖 | 纯 Node 实现（`node:fs` / `node:path`）→ **不需要 `pnpm install`** |
| 实测（2026-12-29 R350-B） | ✅ **exit 0**、`staleAnchorCount: 0`、`activeAnchors: 5` 条（`anchorHits` 均 1） |

- **纯追加，不重写 R349-B 的既有 job**：`docs-index` 与 `numeric-parse-stale` 两个 job **原样保留、未改一字**。
- **为什么单开 job 而不是只在既有 job 里加 step**：
  1. **归属清晰** —— 本 job 是「锚点型腐化」的**独立拥有者**；红了就是锚点豁免失配，
     不必去 `numeric-parse-stale` 的日志里分辨是路径型还是锚点型；
  2. **不依赖在途改动** —— R349-B 的接线目前仍是工作区**未提交**的在制品，
     本 job **自成一体**，即使那批在制品被回退，锚点硬门依然在；
  3. 与 `--check-stale`（路径型）**正交** —— 两者跑同一个脚本、同一批文件，只是腐化维度不同。
- **⚠️ 重复执行留档**：R349-B 在制品已在 `numeric-parse-stale` 内跑过一次 `--check-anchor-stale`；
  本 job 是**追加**的独立门，**故意**重复一次。合并收口时是否保留其中一个，由**主管裁决**；本轮未改 R349-B 的既有 job。
- **`summary` job 同步**：`needs` 增加 `numeric-parse-anchor-stale`；状态表格新增一行；
  **硬门判定条件**扩展为「类型检查 + 构建 + 文档索引一致性 + 守卫豁免腐化检查 + **锚点豁免腐化检查**」。
- **零新增 `continue-on-error`** → **不需要**改仓库根 `CI-GATE-REGISTRY.json`
  （实测仍 `Registered: 36 / Unregistered: 0`、总 continue-on-error **36**）。

#### 2️⃣ 「锚点腐化口径」一句话

> **锚点失配 = 豁免失效 = 判腐化。默认仅报告不删。**

- `ALLOWLIST` 每项是 `(file, anchor)` **双键**豁免；真正生效的判定是「命中行的 excerpt 包含 anchor」。
  锚点对不上 → 这一项**不再豁免任何东西** → 白名单还在、理由还漂亮，但守卫约束力已被悄悄稀释，**无人察觉**。
- **四个腐化原因**（先到先得，每条只归因一个）：
  `file-missing`（文件没了）/ `not-scanned`（文件在但不在扫描范围）/
  `anchor-missing`（锚点整份文件里都找不到 → **豁免静默失效**）/
  `anchor-unused`（锚点只剩注释/字符串残骸、已无命中行 → **豁免名存实亡**）。
- **默认仅报告不删**：无开关时腐化只进 JSON 旁路字段、**不影响退出码**；
  `--check-anchor-stale` 才判红（exit 1）；`--prune-stale` 只打印建议清单；
  **任何模式都绝不自动删 `ALLOWLIST` 条目、绝不自动改业务代码**
  —— 删豁免必须**人工裁定**（删错会让守卫立刻变红，等于把问题换个地方藏起来）。
- **`anchorHits` 与 `isAllowed()` 口径完全一致** → 不会出现「脚本说这条坏了、守卫其实还在用」的自相矛盾。
- 完整口径见 [`docs/QUALITY-GATES.md`](./docs/QUALITY-GATES.md) §7.9「**锚点腐化口径**」小节。

#### 3️⃣ R350 收口实测（2026-12-29，R350-B 实跑）

| 门禁 | 命令 | 实测 |
|---|---|---|
| 锚点豁免腐化（**本轮新接 CI**） | `node scripts/check-numeric-parse.mjs --check-anchor-stale` | ✅ **exit 0**、`staleAnchorCount: 0`、`activeAnchors: 5` 条（`anchorHits` 均 1） |
| 守卫豁免腐化（路径型） | `node scripts/check-numeric-parse.mjs --check-stale` | ✅ **exit 0**、`staleExemptionCount: 0` / `activeExemptions: []` |
| 裸数值解析守卫 | `node scripts/check-numeric-parse.mjs --check` | ✅ **exit 0**、`199` 文件 / `0` 违规 / `5` 豁免 |
| 腐化建议口径 | `node scripts/check-numeric-parse.mjs --prune-stale` | ✅ exit 0、「腐化条目数：0」 |
| CI 门禁注册表零漂移 | `node scripts/ci/gate-registry-check.cjs` | ✅ **exit 0**、`Registered: 36 / Unregistered: 0` |
| 文档索引一致性 | `node scripts/gen-docs-index.mjs --check` | ✅ exit 0 |
| 统一执行器（定向） | `node scripts/run-quality-gates.mjs --only docs-index` | ✅ **PASS**、exit 0 |

> ⚠️ **本轮边界声明（R350-B）**：未改 `scripts/**`、`7zi-backend/**`、`workflow-engine/**`；
> 未改仓库根 `CI-GATE-REGISTRY.json`（**零新增** `continue-on-error`）；
> 未重写 R349-B 的既有 CI job；未把 env-catalog 命令接进 CI 硬门（R350-C 开关尚未收口）；
> 未执行 `git add` / `git commit` / `git reset` / `git clean` / `git checkout` / force push；**零新增依赖**。

---

## 📋 版本历史

| 版本       | 日期       | 主要更新                                                                                                                                                                |
| ---------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **未发布** | 2026-12-11 (R160–R168) | 🛡️ 类型检查 `tsc` 0 错误、🔁 `madge` 无循环依赖（修正 `--ts-config` 别名解析口径）、🧪 R160–R168 补测 2000+ 例（零直测清单方法论：import 图谱扫描）、🔧 bundle 门禁区分急加载/懒加载、🔐 安全加固（env 脱库 / API 鉴权门控 / CSRF / XSS / RBAC）、📦 `packageManager` 钉死 `pnpm@10.32.1` + overrides 消除 minimatch/glob ReDoS、📄 文档版本口径统一 v1.14.4 |
| **未发布** | 2026-12-11 (R169) | 🧹 lint 告警收敛 47 → 1（`UserSettingsPage` 的 `window.location.href` 改 `router.push` 为真缺陷修复；仅剩示例文件 `@ts-nocheck` 1 条，详见 `docs/reports/T895_报告.md`）、🧩 utils 去重第一批落地（`formatBytes` 私有副本收敛至 `formatFileSize`、`groupBy`/`uniqueBy` 收敛至 `src/lib/utils/array.ts`）、🧪 R169-B 为 6 个零直测生产面大文件补直测（详见 `docs/reports/T896_报告.md`）、📄 新增质量门禁运行手册 `docs/QUALITY-GATES.md`（版本口径仍为 `package.json` 的 v1.14.4，未 bump） |
| **未发布** | 2026-12-12 (R170–R171) | 🔴 `src/lib/utils-core.test.ts` 过期断言归零（`statusCode` 断言 `undefined` → `500`，对齐 `UnifiedAppError` 推导链，70 例全绿）、🧩 错误体系重复实现收敛（`createAppError` / `formatErrorMessage` / `getUserFriendlyMessage` 收敛到 `@/lib/error/core/error-factory` 唯一事实源；`isNetworkError` / `getErrorCode` 同名不同义**保留不合并**，加交叉 JSDoc）、🧪 零直测清单口径升级为 **v3**（实测：S=1268、Z=144、Z∩≥120行=**39**、Z∩活∩≥120行=**15**）、🛡️ lint 现状 **0 errors / 1 warning**（唯一残留为示例文件 `@ts-nocheck`）、📄 新增「🛡️ R170–R171 质量收口摘要」章节与 `docs/QUALITY-GATES.md`「零直测收敛口径 v3」小节（版本口径仍为 `package.json` 的 v1.14.4，未 bump） |
| **未发布** | 2026-12-12 (R172–R173) | 🧩 zod v4 新 API 迁移（`nativeEnum→enum`/`datetime→iso.datetime`/`string().email()→email()`，新旧对比 DIFF=0，详见 `T906`/`docs/reports/T910_报告.md`）、🔧 测试端口 `3002` 与开发 CORS 改 env 可配置（`T909`）、🐛 export 千分位 NaN 与 filter-parser OR 求值顺序修复、🧪 T908 补 110 例 + T912 补 76 例零直测、🔬 测试类型收敛官方计数 783→681（投影约 654 非官方，`docs/reports/T911_报告.md`）、⏱️ 时间单位常量化；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-12 (R186–R195) | 🛡️ bundle 门禁与 standalone 构建修复、🧹 lodash 直依赖移除与 gitignore 加固（R186）、🔁 sleep 统一转发 / 陈旧分支仅提案不删除 / 报告 5 批迁入 `docs/reports/`（R187）、📱 PWA manifest・health HEAD・移动端 a11y 修复（R188）、🖼️ 图片懒加载与 workflow-service 鉴权/错误响应收敛（R189）、🔐 日志脱敏保形・API 500 不泄露内部错误・`withAdmin` 门控・自适应阈值 Tukey 栅栏（R190–R191）、🔧 standalone/gitignore 续修、middleware barrel 与 retry 上限修正（R192–R195）、🧹 根 lint 收敛为 `eslint src`、🧪 根 Vitest 排除 Playwright 用例目录；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-12 (R196-D) | 📄 CHANGELOG 补齐 R186–R195 手工段落（此前停在 R172–R173）、📚 README「R186–R195 增量」补入 R190–R191 与 R192 复测收口条目、`docs/INDEX.md`「🆕 最新更新」登记 R196 补记口径与 `docs/reports/R191-A/B/C/D-*.md`；仅文档登记，无功能变更，版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-13 (R197) | 🔍 FTS 缓存失效与索引重建清理、🔎 统一搜索合并更新、🔐 跨租户邀请成员校验与邀请邮件接线、🧪 测试基础设施断裂修复及 WebSocket/workflow/utils 覆盖补齐、⏱️ 监控计时器生命周期修复、🚨 7zi-frontend 性能告警真实发送/超时/失败隔离与 Toast 桥接；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-13 (R198) | ♻️ `deepMerge` 提取 `isMergeableObject` 重构（R198-A）、🧪 `retry` 状态码/关键字/timeout/AbortSignal/RetryCache 分支补测（R198-B）、📄 README 常用命令补齐测试与构建分析脚本（R198-C）；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-13 (R201) | 🧹 `7zi-frontend` 搜索/数据导入桩端点去假成功：未接真实索引/存储层前返回 501（搜索建议改为真实调用 `getSuggestions`），直测 21/21 通过；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-13 (R202) | 🧹 工作流编辑器模拟执行下线（未接真实节点执行器前只留警告）+ 自动化引擎依赖注入：未装配执行器/通知/自定义处理器时动作明确失败，前端 81/81、根 43/43 通过；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-13 (R203) | 🎛️ 前端编排器节点执行改注入式（未装配即失败，删除示例结果）+ 执行历史 Hook 显式未接线标志，相关直测 99/99 通过；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-13 (R204–R205) | 📄 统一分页迁移收尾与路由级契约补测（R204）、🧭 裸数值解析守卫脚本（扫描 132 路由无未豁免命中）与枚举参数审计（新发现 11 项仅登记，R205）；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-14 (R206–R245) | 🧩 前端各分片按基线对照收口、🧪 零覆盖补测 T1111–T1126 批次与测试类型债分批收口（R226–R232 等）、🔧 后端格式化复绿（R233）与 CSV 导入修复（R234）、📄 文档门禁/自动清单与 INDEX 计数登记补全（R235、R244/R245）、🎫 PricingCard 入库（R241）；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-15 (R246–R266) | 🧹 ESLint 缓存与 health 桩接（R247/R249）、🔐 凭据轮换清单（仅变量名，R250）、🐛 R251–R256 存量失败/真实缺陷与参数守卫续修、🧪 R257–R264 权限对齐与测试存量逐批解封定性、♻️ errors 双份收敛 shim（R265-A）、🔍 R266 只读审计（rooms 定性、CORS 定级、CSRF 误报）；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-15 (R267–R275) | 🧪 `@ts-nocheck` 分片摘除收官（R267-D 试点 → R273-A/B/C）：11 个提交按 diff 实测删除整文件指令行 118 处、遗留行级 `@ts-expect-error` 40 处，分片门禁脚本 `scripts/type-check-tests.mjs` 入库、🔗 websocket 剩余 15 例对齐生产契约归零（1192 例 0 failed）、🌐 API 集成契约 176/176、🩹 websocket/plugins 生产类型真修复非纯删标记、🔐 R275 生产 CORS 禁止回退通配 origin、📋 待真修复清单 `reports/r273-deferred-ts-nocheck.md`；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-29 (R344–R349) | 🚦 **主 CI 新增两道硬门 job / 三道命令**（`.github/workflows/ci.yml`：`docs-index` 跑 `node scripts/gen-docs-index.mjs --check`、`numeric-parse-stale` 跑 `node scripts/check-numeric-parse.mjs --check-stale` **+** `--check-anchor-stale`；**均无 `continue-on-error` / 无 `|| true`**，**零新增** → `CI-GATE-REGISTRY.json` 无需改动，实测 `Registered: 36 / Unregistered: 0`）、🔍 守卫豁免腐化检测落地（R348-A：共享库 `scripts/lib/guard-stale.mjs`、`--check-stale` / `--prune-stale`；实测 **11/11** 条 `AUTO_EXEMPT_FILES` 全部 `no-hits` 腐化，**清理由 C 路执行**）、📈 裸数值解析守卫扩根 + 前端收敛（R347-A：**26 处**裸解析迁移，扫描文件数 **141 → 199**；实测 **199 文件 / 0 违规 / 5 豁免**）、🔐 编排层环境变量如实登记（R344-A **19** 个 / R346-A **12** 个变量；`check-env-example` → exit 0，缺失 **0 / 0**）、🧪 后端分支测试补测（R347-B：新增 **120** 条用例，Branch **93.62% → 93.72%**）、📄 `docs/QUALITY-GATES.md` 新增「**腐化豁免 (stale) 口径**」+ 按实跑回填、`CHANGELOG.md` / `README.md` 补 R344–R349 增量、`docs/INDEX.md` 自动区块刷新（**1265** 个文档文件）；实测 `node scripts/run-quality-gates.mjs` → **17/17 PASS**；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-12-29 (R350-B) | 🚦 **主 CI 新增第三道独立硬门 job `numeric-parse-anchor-stale`**（`.github/workflows/ci.yml`，跑 `node scripts/check-numeric-parse.mjs --check-anchor-stale`；**无 `continue-on-error` / 无 `|| true`**，**零新增** → `CI-GATE-REGISTRY.json` 无需改动，实测 `Registered: 36 / Unregistered: 0`；**纯追加，未重写 R349-B 的 `docs-index` / `numeric-parse-stale` 两个既有 job**；已接入 `summary` 的 `needs`、状态表格与硬门判定条件）、🪨 **「锚点腐化口径」定稿**（`docs/QUALITY-GATES.md` §7.9 新增小节：**锚点失配 = 豁免失效 = 判腐化；默认仅报告不删**；四个腐化原因 `file-missing` / `not-scanned` / `anchor-missing` / `anchor-unused` + `anchorHits` 与 `isAllowed()` 口径一致性 + R349→R350 实测对照表）、📈 实测：锚点门 exit **0** / `staleAnchorCount: **0**` / `activeAnchors: **5** 条**（`anchorHits` 均 1）、路径型门 exit **0** / `staleExemptionCount: **0**`、违规口径 **199** 文件 / **0** 违规 / **5** 豁免、`--prune-stale` 腐化条目 **0**、`gen-docs-index --check` exit **0**、`run-quality-gates --only docs-index` **PASS**；版本仍为 `package.json` 的 v1.14.4，未 bump |
| **未发布** | 2026-10-24 (T86) | 🐛 `0ad99bb99e` CollabClient 防御性丢弃非法协作消息（collab-client 19 failed → 15 failed）、🐛 `db6d4a1a94` 抽出 `performPrefetch` 纯函数修 rules-of-hooks 违反、🐛 `399351b6cc` 审计日志过期清理边界 `<` → `<=`、🧹 `3254d4838e` 根级 `src/` ESLint 错误清零 + 恢复被清空的 `eslint.config.mjs`、📄 文档同步 T69–T86 + 新建主人决策清单 `DECISION_PENDING_20261024.md` |
| **未发布** | 2026-10-24 | 🧹 代码质量门禁全清：后端 ESLint 0 errors / 0 warnings、前端 `7zi-frontend/src` ESLint 0 errors / 0 warnings、根级 `src/` TS 0 errors、🧪 后端 Jest 16 套件 / 342 用例全绿、前端 error-reporting 4 文件 / 89 用例全绿、🐛 `src/lib/utils/retry.ts` 3 个真 Bug 修复（Duration 245s → 3.8s）、📄 文档同步 T69–T76 |
| **未发布** | 2026-10-23 | 🚦 后端 CI 门禁落地（`.github/workflows/backend-ci.yml`：lint + jest + 覆盖率阈值 + npm audit 门禁）、🐛 workflow-engine 覆盖率 0% → 93.46%（改用 `coverageProvider: v8`）、🛡️ uuid 9.0.1 → 11.1.1（4 个子目录，生产依赖 0 漏洞）、🐛 修复 2 处 `no-dupe-keys` 真 Bug、🧹 前端 lint warnings 312 → 24、后端 ESLint 0 errors、🔧 根级 `src/` 36 个 TS 错误清零 |
| **未发布** | 2026-10-21 | 🔒 P0-3 nodemailer 服务端化（`/api/email`）、🏗️ 后端目录整合（`7zi-backend/`）+ websocket/workflow 服务独立化、🧪 后端 Jest 测试 111 用例全绿（WS 行覆盖率 95.2%）、🔍 依赖/TODO 审计、🔧 前端 TS 错误治理 |
| **v1.14.4** | 2026-10-19 | 🔒 Server Action 部署修复、vite 依赖更新 (8.0.12→8.3.4 修复安全漏洞)、ws 依赖更新、新增 API 路由测试                                                            |
| **v1.14.3** | 2026-05-10 | 📊 代码质量深度审查 (540 TypeScript 错误分析)、安全漏洞修复 (serialize-javascript RCE, xlsx ReDoS)、测试策略文档更新                                                    |
| **v1.14.2** | 2026-05-07 | 🔧 TypeScript P0 错误修复、Turbopack 生产构建配置启用、auth 路由重复文件清理、README v1.14.0 版本同步                                                                    |
| **v1.14.1** | 2026-04-17 | 🔒 serialize-javascript RCE 漏洞修复、xlsx ReDoS + Prototype Pollution 漏洞修复、Next.js 15 async params 迁移、Jest→Vitest 迁移完成                                      |
| **v1.14.0** | 2026-04-11 | 🚀 Next.js 16.2 升级、React 19.2 优化、React Compiler 配置、PWA 离线能力增强、Dark Mode 完善、API 安全仪表盘、Cursor Sync 实时协作、SEO 优化                                |
| **v1.13.0** | 2027-04-15 | 🚀 音频处理能力 (STT/会议摘要)、📱 移动端深度优化 (60fps/离线能力)、🤖 AI 对话系统增强 (多轮对话/意图理解/情感分析)、📚 知识库 RAG 系统、📊 企业级报表系统 |
| **v1.12.2** | 2026-04-04 | 🤖 Workspace 自动化工作流系统、🔍 Advanced Search 高级搜索、🤝 Realtime Collaboration Sync 优化、📜 Workflow Versioning 实现、📊 Audit Logging 增强、🚦 Rate Limit Middleware 完善、💾 Draft Storage 修复、🔌 Webhook Event System、🧹 TypeScript 类型安全提升 |
| **v1.12.1** | 2026-04-04 | 🐛 Post-v1.12.0 Bug Fixes & UX Enhancements - WebSocket bundle 优化、ErrorBoundary 修复、Workflow Editor UX 增强、监控聚合器、告警通道增强 (SMS/Webhook) |
| **v1.12.0** | 2026-04-03 | 🚀 AI 代码智能系统、🎨 Visual Workflow Orchestrator、📧 Email Alerting、🧠 多模型智能路由（10+ AI 模型）、🏢 多租户架构、💾 数据库查询缓存、🌐 WebSocket 压缩优化       |
| **v1.11.0** | 2026-04-03 | 🏢 多租户架构实现、🔐 精细化权限控制（Fine-Grained RBAC）、📊 数据导入导出系统、🤝 协作基础设施、📈 工作流监控仪表板                                                   |
| **v1.10.1** | 2026-04-04 | 🔧 维护更新（依赖健康检查/类型安全改进/代码优化/审计报告）- 删除未使用依赖、修复12处any类型、审计29个API路由、生成6份审计报告                     |
| **v1.10.0** | 2026-04-03 | 🤖 AI 代码智能系统（代码分析/补全/审查/Bug检测/修复建议/解释）、🎨 Visual Workflow Orchestrator、Workflow Canvas 组件、📧 Email Alerting 基础设施                       |
| **v1.9.1** | 2026-04-03 | 📜 工作流版本历史管理（版本快照/对比/回滚/自动清理）、🗄️ 数据库迁移（3表+11索引）、🔧 API 接口完整实现、🎨 前端组件、🧪 单元测试                            |
| **v1.9.0** | 2026-04-03 | 🤖 AI 对话式任务创建（自然语言解析/实时预览/快速创建模态框）、📝 TaskParser（8种意图识别/实体提取/工作流生成）、👁️ 任务预览面板、⚡ QuickTaskModal               |
| **v1.7.0** | 2026-04-02 | 🌟 TypeScript 严格模式 P0-P2、Learning System 审计、UI Consistency Guide、Workflow Engine 优化                                                                          |
| **v1.6.0** | 2026-04-01 | 🤖 Agent Registry 核心功能、🔗 A2A Protocol v2.1、⚡ 持久化构建缓存、🚀 API 性能优化、📊 分布式追踪系统                                                                 |
| **v1.5.0** | 2026-03-31 | 🤖 AI Agent 调度 Dashboard UI、🏗️ lib/ 层重构、🔄 PermissionContext → Zustand、🧪 Agent Learning 测试系统 (96%)、🔌 WebSocket 房间系统 UI、🧹 技术债务清理 80%          |
| **v1.4.0** | 2026-03-29 | 🔄 WebSocket 高级功能(房间/权限/消息持久化)、🤖 AI Agent 智能调度、📊 性能监控升级、⚡ React Compiler 可选功能                                                          |
| **v1.3.0** | 2026-03-28 | 🌍 国际化完整实现、⚡ Server Actions 缓存 API、🚀 Turbopack 生产环境、🔄 WebSocket 重连优化、🔍 SEO 增强、📦 Docker 镜像优化、🎯 React Compiler 路线图、🧪 测试覆盖提升 |
| **v1.2.0** | 2026-03-26 | 📊 性能监控 Dashboard、🌍 国际化扩展(7语言)、🖼️ 图片优化、📚 API 文档、🧹 代码清理、🧪 测试优化、⚡ Bundle 优化、🔐 安全审计                                            |
| **v1.1.0** | 2026-03-23 | 🔄 WebSocket 实时协作、⚡ Redis 客户端与缓存、📦 代码分割优化、📊 性能监控                                                                                              |
| **v1.0.9** | 2026-03-23 | 🌙 暗黑模式、⚡ ISR 优化、🧪 测试覆盖率提升、🗄️ 数据库优化                                                                                                              |
| **v1.0.8** | 2026-03-22 | 🔐 RBAC 增强、📊 性能报告 API、🐛 TypeScript 错误修复                                                                                                                   |
| **v1.0.6** | 2026-03-21 | 🔔 实时通知系统、👥 RBAC 权限控制、🧪 490+ 测试文件                                                                                                                     |
| **v1.0.5** | 2026-03-20 | 🎤 语音会议、📱 移动端响应式、🚀 性能优化、🎨 主题持久化                                                                                                                |
| **v1.0.3** | 2026-03-19 | 核心库增强、页面布局优化、Hooks 性能提升                                                                                                                                |
| **v1.0.0** | 2026-03-01 | 🎉 初始发布 - 11 AI 成员团队、任务管理、实时协作                                                                                                                        |

---

## 👥 团队介绍

### 11 位 AI 成员

| 角色                  | 职责                 | 提供商      |
| --------------------- | -------------------- | ----------- |
| 🌟 **智能体世界专家** | 视角转换、未来布局   | MiniMax     |
| 📚 **咨询师**         | 研究分析、信息整理   | MiniMax     |
| 🏗️ **架构师**         | 系统设计、技术规划   | Self-Claude |
| ⚡ **Executor**       | 任务执行、代码实现   | Volcengine  |
| 🛡️ **系统管理员**     | 运维部署、安全监控   | Bailian     |
| 🧪 **测试员**         | 质量保障、Bug 修复   | MiniMax     |
| 🎨 **设计师**         | UI/UX 设计、前端开发 | Self-Claude |
| 📣 **推广专员**       | 市场推广、SEO 优化   | Volcengine  |
| 💼 **销售客服**       | 客户支持、商务合作   | Bailian     |
| 💰 **财务**           | 会计审计、成本控制   | MiniMax     |
| 📺 **媒体**           | 内容创作、品牌宣传   | Self-Claude |

---

## ✨ 功能特点

### 核心功能

- **🎯 任务管理**
  - 智能任务分解与分配
  - 自动进度追踪
  - 优先级动态调整
  - 任务标签系统
  - **批量操作** - 支持批量更新状态、优先级、标签、截止日期

- **🤝 团队协作**
  - 多 AI 角色协同工作
  - 实时消息传递
  - 会议系统支持
  - **WebSocket 实时通信** - 支持实时数据同步和协作

- **📊 可视化 Dashboard**
  - 实时任务状态
  - 团队工作效率
  - 历史数据分析
  - **API 缓存机制** - 智能缓存提升性能
  - **Agent Dashboard UI (v1.5.0 新增)** - AI Agent 调度管理可视化界面
    - **AgentStatusPanel** - 实时显示所有 11 位 Agent 的在线状态、负载情况、任务处理进度
    - **TaskQueueView** - 任务队列可视化，支持拖拽排序、批量操作、优先级调整
    - **ScheduleHistory** - 历史调度记录追踪，查看 Agent 分配历史和任务执行统计
    - **ManualOverride** - 手动干预功能，支持重新分配任务、调整 Agent 配置、紧急调度
    - **实时图表** - Agent 负载分布、任务类型统计、性能指标趋势
    - **交互式控件** - 一键调度、批量管理、智能推荐

- **🎨 完整主题系统** (v1.0.9 新增强)
  - **三种主题模式**: Light / Dark / System (自动跟随)
  - **7种预设主题**: blue, green, purple, orange, red, teal, indigo
  - **完整自定义配置**:
    - 颜色调色板自定义
    - 间距缩放 (xs/sm/md/lg/xl/2xl)
    - 边框圆角 (none/sm/md/lg/xl/2xl/3xl)
    - 字体大小 (xs/sm/base/lg/xl/2xl/3xl)
  - **配置持久化** - localStorage 存储用户偏好
  - **导入导出** - 主题配置 JSON 导入导出
  - **平滑过渡** - 主题切换动画和 FOUC 预防
  - **WCAG 合规** - AA 级对比度标准
  - **演示页面** - `/theme-demo` 展示所有组件

- **⚙️ 用户偏好**
  - 显示设置（动画、紧凑模式、字体大小）
  - 通知设置（桌面通知、声音、持续时间）
  - 语言和地区（语言、时区、日期/时间格式）
  - 隐私设置（在线状态、数据收集）
  - 高级设置（自动保存、页面大小、实验性功能）

- **🔐 安全控制 (RBAC)**
  - 基于角色的访问控制 (Role-Based Access Control)
  - **5 种内置角色**：ADMIN（管理员）、MANAGER（经理）、MEMBER（成员）、VIEWER（查看者）、GUEST（访客）
  - **45 种细粒度权限**：涵盖用户、团队、任务、设置、审批、报表、系统、日志、AI Agent、钱包等模块
  - 自定义角色和权限创建
  - 用户-角色-权限三级权限体系
  - 资源级别的访问控制
  - 操作审计日志记录
  - JWT Token 身份验证
  - 数据加密存储

- **📤 数据导出**
  - PDF 报告导出
  - CSV 数据导出
  - JSON 结构化导出
  - Excel 导出
  - **自定义数据导出** - 支持筛选条件和自定义数据

- **🎮 演示页面**
  - **WebSocket 演示** (`/websocket-demo`) - v1.1.0 新增，实时协作功能演示
  - **协作演示** (`/collaboration-demo`) - 实时协作功能演示
  - **SSE 演示** (`/sse-demo`) - Server-Sent Events 实时推送演示
  - **主题演示** (`/theme-demo`) - v1.0.9 新增，完整主题系统展示

- **🔔 实时通知系统**
  - WebSocket 实时推送通知 (Socket.IO)
  - 多种通知类型 (success/error/warning/info/task_assigned/system)
  - 四种优先级 (low/medium/high/urgent)
  - SQLite 持久化存储，支持已读/未读追踪
  - Email 通知集成 (Resend API)
  - 用户个性化偏好设置 (通知阈值、静默时段)
  - NotificationToast 组件 + useNotifications Hook
  - 六种位置配置，入场动画和键盘支持

- **🤖 AI 代码智能系统 (v1.10.0 新增)** - 一站式代码分析、审查、检测和修复平台
  - **📊 代码分析器** - 静态分析代码结构、计算复杂度指标、提取依赖、支持多语言 (TypeScript/JavaScript/Python/Go/Rust)
  - **⌨️ 代码补全器** - 智能代码补全、关键词补全、代码片段、模式匹配
  - **🔍 代码审查器** - 自动代码审查、安全检测、性能检测、30+ 审查规则、评分系统
  - **🐛 Bug 检测器** - 识别常见错误模式、空引用检测、异步错误检测、20+ Bug 模式
  - **🔧 修复建议生成器** - 生成修复代码、解释原因、评估风险、Diff 格式输出
  - **📖 代码解释器** - 自然语言解释代码、提取关键概念、复杂度分析
  - **🔗 TaskParser 集成** - 与工作流系统集成，支持智能任务解析和代码生成
  - **一站式 API** - `codeEnhancer.fullAnalysis()` 提供完整分析报告

- **🤖 AI 对话式任务创建 (v1.9.0 新增)** - 自然语言驱动的任务创建系统
  - **💬 对话式界面** - 自然语言输入实时解析，多轮对话支持
  - **📝 智能解析器** - 8 种意图识别（自动化/通知/数据处理/监控/集成/定时/Webhook/审批）
  - **👁️ 任务预览面板** - 实时预览工作流结构，显示节点和连接关系
  - **⚡ 快速创建模态框** - 一键打开，键盘支持 (Enter 提交, ESC 关闭)
  - **🎯 实体提取** - 自动提取时间、接收者、条件、动作等实体
  - **📊 工作流生成** - 根据意图自动生成节点和边，支持改进建议

- **📜 工作流版本历史管理 (v1.9.1 新增)** - 完整的版本控制系统
  - **🗄️ 版本快照** - 保存完整工作流状态（节点、边、配置）
  - **🔍 版本对比** - 计算节点、边、配置的差异，显示变更详情
  - **↩️ 版本回滚** - 一键回滚到历史版本，创建新版本恢复
  - **⚙️ 版本设置** - 配置最大版本数、保留天数、自动清理
  - **🧹 自动清理** - 根据设置自动删除过期版本
  - **📊 数据库迁移** - 3 个新表 + 11 个索引优化查询性能

- **🎨 Visual Workflow Orchestrator (v1.10.0 新增)** - 可视化工作流编排器
  - **工作流执行引擎** - async/await 支持，事件驱动架构
  - **6 种节点类型**:
    - `start` 🟢 绿色 - 工作流入口
    - `end` 🔴 红色 - 工作流终止
    - `task` / `agent` 🔵 蓝色 - 任务执行节点
    - `condition` 🟡 黄色 - 条件分支
    - `parallel` 🟣 紫色 - 并行执行
    - `wait` ⚪ 灰色 - 等待/延迟
  - **状态管理** - pending, running, completed, failed, skipped
  - **自定义执行器 API** - 可注册自定义节点执行逻辑
  - **工作流定义验证** - 自动验证工作流结构
  - **工作流统计和进度追踪** - 实时监控执行进度
  - **实例生命周期管理** - create, execute, cancel, pause, resume
  - **Workflow Canvas 组件**:
    - 节点拖拽放置
    - 边/连接线绘制 (Bezier 曲线)
    - 缩放控制 (放大、缩小、适应内容、重置)
    - 网格对齐 (可切换)
    - 键盘快捷键 (Delete/Backspace 删除节点)
    - 节点选择和高亮
    - 状态指示器 (pending, running, completed, failed)
    - 只读模式支持
    - 纯 CSS 样式 (无外部 UI 库依赖)

- **📧 Email Alerting 系统 (v1.10.0 新增)** - SMTP 集成告警系统
  - **SMTP 配置** - host, port, auth, TLS/SSL 支持
  - **环境变量解析** - 自动解析和验证配置
  - **重试配置** - 可配置的重试策略
  - **Email 服务**:
    - 使用 nodemailer 发送邮件
    - TLS/SSL 支持
    - 错误处理和重试机制
    - 连接池管理
    - 状态监控
  - **告警模板**:
    - HTML 邮件模板
    - 告警级别颜色和图标
    - 指标数据展示
    - 元数据显示
    - 纯文本备选
  - **Alerting 系统集成**:
    - Email 渠道注册
    - 环境变量快速集成
    - 辅助函数导出

### 🌍 i18n 国际化 (v1.3.0)

- **7 种语言支持**: 中文、英文、日语、韩语、西班牙语、法语、德语
- **11 个命名空间**: common, auth, navigation, errors, dashboard, ui, notifications, email, settings, loading, validation
- **510 翻译键**: 完整的中英文翻译资源，日语/韩语/西班牙语完整覆盖
- **技术栈**: react-i18next + i18next-browser-languagedetector
- **语言自动检测**: Cookie + Accept-Language header
- **服务端和客户端翻译**: SSR 完全兼容
- **LanguageSwitcher 组件**: 支持 dropdown/buttons/compact 三种模式
- **useServerTranslation Hook**: 服务端翻译支持
- **中间件集成**: 语言检测和 Cookie 设置
- **翻译变量一致性**: 16 个变量占位符全部正确

### ⚡ Server Actions 缓存 API (v1.3.0)

- **三大核心 API**:
  - **updateTag()**: Read-Your-Writes 语义，确保用户立即看到自己的更新
  - **refresh()**: 仅刷新未缓存数据，提高效率
  - **revalidateTag()**: 新增 cacheLife profile 参数，支持细粒度缓存控制
- **cacheLife Profiles**: max (Infinity), hours (3600), minutes (300), min (60)
- **性能提升**:
  - 缓存失效延迟: 200-500ms → 20-100ms (**80-90% ↓**)
  - 用户更新可见性: ~500ms → 立即 (**100% ↓**)
  - 不必要的重新渲染: 150-200/分钟 → 90-120/分钟 (**20-40% ↓**)
- **完整文档**: API 文档和迁移指南

### 🚀 Turbopack 生产环境 (v1.3.0)

- **生产环境构建**: 支持 `--turbopack` 标志
- **性能提升**:
  - 构建时间: ~3-5 分钟 → ~30-60 秒 (**50-80% 提升**)
  - 开发重启编译: ~8-15s → ~3-6s (**40-60% 提升**)
- **稳定性**: 多次生产环境验证，稳定可靠
- **CI/CD 集成**: GitHub Actions 自动化构建支持
- **文档更新**: 部署文档包含 Turbopack 配置说明

### 🔄 WebSocket 重连优化 (v1.3.0 - Phase 1-3)

- **Phase 1: 紧急修复**
  - ✅ 重连后状态自动恢复（房间、文档、用户列表）
  - ✅ 服务器心跳超时优化: 60s → 120s
  - ✅ 断线原因判断（避免重复断开）
- **Phase 2: 稳定性提升**
  - ✅ 添加 Jitter 到指数退避算法（避免惊群效应）
  - ✅ 断线原因分类策略:
    - `io client disconnect` - 不重连（用户主动断开）
    - `ping timeout` - 快速重连（500ms 初始延迟）
    - `transport close` - 标准重连
    - `network_error` - 标准重连
    - `auth_error` - 不重连 + 提示重新登录
  - ✅ 在线/离线事件监听（网络恢复时立即重连）
- **Phase 3: 体验优化**
  - ✅ 连接健康度评分 API（0-100 分）
  - ✅ 重连事件回调（`onReconnect`）
  - ✅ 优雅关闭机制
- **改进效果**:
  - 减少惊群效应: 客户端重连分散 30-50%
  - 提升用户体验: 重连后自动恢复协作状态
  - 降低服务器压力: 更智能的重连策略
  - 容错度提升: 心跳超时从 60s 增加到 120s

### 🔍 SEO 增强 (v1.3.0)

- **元标签优化**
  - 完善关键页面 SEO 元数据
  - 优化 Open Graph 和 Twitter Card 元数据
  - 添加结构化数据支持 (JSON-LD)
- **结构化数据**
  - WebPage schema
  - Organization schema
  - BreadcrumbList schema
- **搜索引擎优化**
  - 改进 meta description
  - 优化 canonical URLs
  - 增强 robots.txt 配置
- **性能相关 SEO**
  - 图片优化（减少 CLS 30-50%，预期 LCP 提升 10-20%）
  - 11 个组件的图片 `sizes` 属性优化完成

### 📦 Docker 镜像优化 (v1.3.0)

- **多阶段构建**
  - 分离构建环境和运行环境
  - 减少最终镜像大小 30-40%
- **构建速度优化**
  - 利用 Docker 层缓存
  - 并行构建优化
- **生产环境配置**
  - 多阶段 Dockerfile
  - 根目录 `docker-compose.yml` ＋ `7zi-frontend/docker-compose.prod.yml`（根目录无 `docker-compose.prod.yml`）
  - 健康检查配置
- **安全加固**
  - 非 root 用户运行
  - 最小化攻击面

### 🎯 React Compiler 路线图 (v1.3.0)

- **可行性验证** (v1.3.0)
  - ✅ babel-plugin-react-compiler 集成可行性分析完成
  - ✅ 性能基准测试显示可减少 20-40% 不必要的重新渲染
  - ✅ 兼容性测试通过（React 19.2.4）
- **后续计划** (v1.4.0+)
  - 📋 作为可选功能逐步引入
  - 📋 生成详细的迁移指南
  - 📋 收集实际使用反馈
  - 📋 基于数据优化配置
- **预期收益**:
  - 减少不必要重新渲染 20-40%
  - 更快的 UI 响应
  - 更流畅的用户体验

---

## 📁 仓库结构与子项目

主仓是 Next.js 16 应用（App Router），真实代码在 `src/`；另外包含三个子目录：

```
7zi/                      # 主仓（Next.js 16 + React 19 + TypeScript）
├── src/app/api/          # 真实 API 路由（Route Handlers）
├── src/lib/              # 库代码（db / auth / cache / monitoring / workflow …）
├── src/app/, src/components/  # 页面与组件
├── tests/                # Vitest 测试
├── e2e/                  # Playwright E2E 测试（pnpm run test:e2e，见 e2e/README.md）
├── public/               # 静态资源（图标 / PWA 等，Next.js 直接托管）
├── prisma/               # T605 新增：Prisma 三表 schema / 迁移 / 种子 / 验证
├── 7zi-frontend/         # 前端子项目（Next.js，独立 pnpm 依赖树 + Storybook）
├── 7zi-backend/          # 后端子项目（Node 服务，独立 pnpm 依赖树 + Jest）
├── workflow-engine/      # 工作流引擎服务（顶层独立目录，backend/ 子树 + CI 同名 job；登记见 docs/INDEX.md 顶层目录表）
├── websocket-manager/    # WebSocket 连接管理器模块（顶层独立目录，含 README/package.json；登记见 docs/INDEX.md 顶层目录表）
├── monitoring/           # Prometheus / Grafana / Alertmanager / Loki 监控栈
├── docs/                 # 文档中心（索引见 docs/INDEX.md）
├── scripts/              # 运维与维护脚本
└── botmem/               # ❌ 外部独立仓（git submodule → songzuo/botmem）：勿在本仓改其内容
```

> ℹ️ 上方结构树仅列**源码与受维护目录**；`exports/`、`archive/`、`backups/`、`logs/`、`state/`、
> `reports/`、`test/`、`tools/`、`commander/`、`server/`、`mem9/`、`xunshi-inspector/` 等
> 运行时产物、历史归档与工具目录不在树内，但仍是仓库的一部分（清单见 `docs/INDEX.md` 末尾「顶层目录登记表」）。
>
> ℹ️ `botmem/` 是**独立仓**（submodule，remote → `songzuo/botmem`）：本仓只跟踪它的指针，
> 其内部改动必须**在 `botmem` 仓内提交**，否则不会被本仓记录。

### 🔁 多副本同步（动手前必读）

本仓同时存在于多个副本，**同步只允许快进**，完整铁律见 [`AGENTS.md`](./AGENTS.md)：

| 副本 | 位置 | 说明 |
|---|---|---|
| 本机 | `E:/hong/7zi` | 开发主副本 |
| 服务器（部署） | `/root/7zi-project` | 生产部署副本 |
| 服务器（当前工作副本） | `/root/.openclaw/workspace` | OpenClaw 运行时工作副本 |
| 网络盘 | `\\Desktop-qdak65n\g\v\_7zi_local` | 需经本机中转（服务器→网络盘 445 关闭） |
| GitHub | `songzuo/7zi` | **权威源**，推送走服务器 |

```bash
git fetch origin && git merge --ff-only    # 唯一允许的同步方式
```

- ❌ 禁止 `force push`、删分支、未备份的 `git reset --hard` / `git clean -fd`。
- ⚠️ 本仓有多个指向同一 GitHub 仓的远程别名（`origin` / `7zi` / `ssh`），**推一次即可**；
  看到别处「领先若干提交」多半只是本地远程跟踪引用陈旧，先 `git fetch` 再判断，勿重复推送。
- ⚠️ `.env.production` 不随上游走（本地文件、被 `.gitignore` 排除），换副本同步后须复核其存在与端口配置。

### `7zi-frontend/`（前端子项目，pnpm + Storybook）

独立的 Next.js 应用，拥有自己的 `package.json` 与 `pnpm-lock.yaml`（**必须用 pnpm 安装**）。

```bash
cd 7zi-frontend
pnpm install          # 必须 pnpm；npm install 会与 pnpm 锁文件冲突
# 以下命令均在 7zi-frontend/ 目录内执行（根 package.json 无这些脚本）
pnpm run storybook     # Storybook 开发服务器：http://localhost:6006
pnpm run build-storybook   # 产出静态 Storybook
pnpm run test          # Vitest
pnpm run lint          # ESLint
```

组件库文档见 [`7zi-frontend/src/components/ui/README.md`](./7zi-frontend/src/components/ui/README.md)。

### `7zi-backend/`（后端子项目，pnpm + Jest）

包含 WebSocket 服务与工作流引擎的测试与服务代码：
`7zi-backend/websocket/`（Jest 测试 + `lib/` 实现）、`7zi-backend/workflow-engine/`（Jest 测试）、
`7zi-backend/websocket-service/`、`7zi-backend/workflow-service/`（各自带 `package.json` 的独立服务）。

```bash
cd 7zi-backend
pnpm install --frozen-lockfile   # 与 CI（backend-ci.yml）一致，用 pnpm 锁文件
# 以下命令均在 7zi-backend/ 目录内执行（根 package.json 无这些脚本）
pnpm test              # = test:websocket + test:workflow（Jest）
pnpm run test:websocket
pnpm run test:workflow
pnpm run lint
pnpm start             # 同时拉起两个服务（入口见 7zi-backend/websocket/websocket-server.js 与 workflow-engine/server.js）
```

> ℹ️ 该目录同时存在历史遗留的 `package-lock.json`（npm）与在用的 `pnpm-lock.yaml`（pnpm）。
> CI 全部走 pnpm；本地也建议用 pnpm，避免两份锁文件各自漂移。
> 遗留 npm 锁文件的删除需主人批准，尚未执行。

测试详见 [`docs/BACKEND_TESTING_GUIDE.md`](./docs/BACKEND_TESTING_GUIDE.md)。

> ℹ️ `7zi-backend/package.json` 的 `start` / `start:websocket` / `start:workflow`
> 以及 `bin/start-*.sh` 指向的 `7zi-backend/websocket/websocket-server.js` 与
> `7zi-backend/workflow-engine/server.js` **已在仓库中**（2026-12-11 核对，git 跟踪）；
> 其中 `workflow-engine/server.js` 懒加载 `workflow-service/src/index.js` 的真实实现。
> （此前「入口文件缺失」为过时表述，已更正；测试：`pnpm test` → Jest。）

### `prisma/`（Prisma 数据库层，**尚未安装 prisma**）

包含 `schema.prisma`、`prisma/migrations/20261209000000_init_users_orders_payments/`（up/down SQL）、
`prisma/seed.ts`、`prisma/seed.sql`、`prisma/verify-t605.cjs` 及本目录 README。

> ⚠️ **前置条件（重要）**
>
> 1. **仓库当前未安装 prisma**。使用前需先安装：
>    ```bash
>    pnpm add -D prisma && pnpm add @prisma/client
>    ```
> 2. **空库必须先跑父表迁移** `src/lib/db/migrations/001_multi_tenant.sql`
>    （它创建 `tenants` / `plans` 父表及默认租户 `default`）。
>    三表对 `tenants` 的外键依赖该父表存在。
> 3. **运行时不需要 Prisma**：主仓运行时仍走 `better-sqlite3`，
>    迁移由 `src/lib/db/migrations.ts` 驱动，本轮新增的 v8 迁移为
>    `src/lib/db/migrations/v192_users_orders_payments.ts`。

```bash
# 一次性端到端验证（内存 SQLite，无需安装 prisma）
node prisma/verify-t605.cjs
```

详见 [`prisma/README.md`](./prisma/README.md)。

---

## 🧰 常用命令

### 主仓（pnpm）

| 目的               | 命令                                         | 备注                                   |
| ------------------ | -------------------------------------------- | -------------------------------------- |
| Lint               | `pnpm run lint` / `pnpm run lint:fix`          | ESLint（Flat Config：`eslint.config.mjs`）|
| 类型检查           | `pnpm run type-check`                         | `tsc --noEmit`（别名：`pnpm run typecheck` = `pnpm run type-check`） |
| 单元测试（单次）   | `pnpm run test:run`                           | Vitest；也可 `pnpm exec vitest run <路径>`    |
| 单元测试（监听）   | `pnpm test`                                   | Vitest watch                           |
| 覆盖率             | `pnpm run test:coverage`                      | Vitest + coverage                      |
| E2E                | `pnpm run test:e2e`                           | Playwright（`npx playwright install`；仅 Chromium project：`pnpm run test:e2e:chromium` = `playwright test --project=chromium`） |
| 构建               | `pnpm run build`                              | `NODE_ENV=production next build && node scripts/strip-standalone-env.mjs` |
| 构建 + 包体检查    | `pnpm run build:check`                        | 追加 `node scripts/check-bundle-size.mjs`|
| 构建变体           | `pnpm run build:turbo` / `build:webpack` / `build:analyze` / `build:analyze:turbo` / `build:analyze:webpack` / `build:analyze:check` | Turbopack / Webpack / bundle 分析构建变体，逐项定义以根 `package.json` `scripts` 为准：`build:turbo`=`TURBOPACK=1 next build --turbopack`、`build:webpack`=`USE_WEBPACK=true next build --webpack`、`build:analyze:turbo`=`ANALYZE=true TURBOPACK=1 next build --turbopack`、`build:analyze:webpack`=`ANALYZE=true USE_WEBPACK=true next build --webpack`（均追加 `node scripts/strip-standalone-env.mjs`）；`build:analyze:check`=`pnpm run build:analyze && node scripts/check-bundle-size.mjs`（`build:check` 同理为 `pnpm run build` + 包体检查，见上一行） |
| 文档索引维护       | `pnpm run docs:index:write` / `docs:index:check` | 生成/校验 `docs/INDEX.md` 自动清单区块（`scripts/gen-docs-index.mjs`；CI 门禁脚本另见 `ci:gate:gen` / `ci:gate:check`）|
| 开发服务器         | `pnpm run dev` / `dev:turbo` / `dev:webpack`  | Next.js dev                            |
| 格式化             | `pnpm run format` / `pnpm run format:check`    | Prettier                               |
| 循环依赖检查       | `pnpm run check:deps`                         | madge（`--warning`；与 `dep:warn` 同模式） |
| 循环依赖（严格）   | `pnpm run dep:check`                            | madge（无 `--warning`；检出循环即失败；`dep:warn` = `check:deps` 的告警模式） |
| 依赖关系图         | `pnpm run dep:check:graph`                    | madge 生成 `dependency-graph.svg`      |
| 测试类型检查       | `pnpm run type-check:test`                    | `tsc --noEmit -p tsconfig.test.json`   |
| API 集成测试       | `pnpm run test:api`                           | `cd tests/api-integration && ../../node_modules/.bin/vitest run`（含 `.integration.test.ts` 与常规 `.test.ts`）|
| API 集成（监听/覆盖率） | `test:api:watch` / `test:api:coverage`   | 同目录 vitest watch / run --coverage  |
| E2E 调试/报告      | `pnpm run test:e2e:ui` / `test:e2e:debug` / `test:e2e:report` | Playwright UI / 调试 / `playwright show-report` |
| E2E 新套件         | `pnpm run test:e2e:new`                       | `--config=playwright.tests.config.ts`（另有 `:ui/:debug/:report` 变体）|
| E2E v191 套件      | `pnpm run test:v191`                          | `--config=playwright.v191.config.ts`；另有 `:workflow`（`e2e/v191-workflow.spec.ts`）、`:task`（`e2e/v191-task-creation.spec.ts`）、`:stress`（stress-test project）、`:ui/:debug/:report` 变体 |
| 构建分析           | `pnpm run build:analyze`                      | `NODE_ENV=production ANALYZE=true next build && node scripts/strip-standalone-env.mjs`（含 `:turbo/:webpack` 变体；`:check` 变体追加包体检查）|
| 全量测试           | `pnpm run test:all`                           | 依次 `test:run` + `test:e2e`           |
| 性能基准           | `pnpm run benchmark`                          | `pnpm exec tsx performance-benchmark.ts`（`benchmark:verbose` 带 `--verbose`）|

### 子项目与验证脚本

| 目的                     | 命令                                             |
| ------------------------ | ------------------------------------------------ |
| 前端 Storybook（6006）   | `cd 7zi-frontend && pnpm run storybook`           |
| 前端测试                 | `cd 7zi-frontend && pnpm run test`                |
| 后端测试（Jest）         | `cd 7zi-backend && pnpm test`                    |
| T605 迁移端到端验证      | `node prisma/verify-t605.cjs`                    |
| i18n 键位检查（CI 用）   | `node scripts/check-i18n-keys.mjs`                |
| 枚举参数守卫原型（单测） | `node scripts/check-enum-param.prototype.test.mjs --self-test` |
| 开发工具脚本（dev 目录） | `ls scripts/dev/` 目录含开发/调试/巡检辅助脚本（如 `analyze-coverage.sh`、`test-performance-benchmark.js` 等） |

> 运行单个测试文件：`pnpm exec vitest run src/lib/<某模块>/__tests__/<某文件>.test.ts`

---

## 📈 监控接入

### 指标端点

| 端点                                | 用途                                   | 鉴权                       |
| ----------------------------------- | -------------------------------------- | -------------------------- |
| `GET /api/metrics`（在 `7zi-frontend/`） | Prometheus 指标导出（`prom-client`） | Bearer `METRICS_TOKEN`     |
| `GET /api/metrics/performance`（主仓 `src/app/api/metrics/performance/`） | 前端性能指标（API / 限流 / 系统） | 走主仓 API 鉴权 |
| `GET /api/metrics/prometheus`（主仓 `src/app/api/metrics/prometheus/`）  | 主仓 Prometheus 文本指标导出 | 走主仓 API 鉴权 |

> ⚠️ 生产环境**未配置 `METRICS_TOKEN` 时 `/api/metrics` 返回 401**（fail-closed）；
> 开发环境放行。配置方式见 `monitoring/README.md`「鉴权（METRICS_TOKEN）」章节。

```bash
# 本地自检（开发环境无需 token；主仓为 /api/metrics/prometheus，
# 纯 /api/metrics 仅存在于 7zi-frontend/，需在子项目 3000 端口上验证）
curl http://localhost:3000/api/metrics/prometheus | head
```

### 配置 `METRICS_TOKEN`

```bash
# 生成 token（前端与 Prometheus 必须同值）
TOKEN=$(openssl rand -hex 32)
echo "$TOKEN" > monitoring/prometheus/secrets/metrics_token   # 目录已 gitignore
echo "METRICS_TOKEN=$TOKEN" >> .env.local                      # 前端读取
```

### Prometheus 抓取

抓取配置在 `monitoring/prometheus/prometheus.yml`：

- job `7zi-frontend`：`metrics_path: /api/metrics`，15s 间隔，
  `authorization: Bearer` + `credentials_file: /etc/prometheus/secrets/metrics_token`
  → 目标 `7zi-frontend:3000`（需与前端容器在同一 Docker network，compose 里已用 `external_links` 打通）。
- job `7zi-health`：60s 间隔探活 `GET /api/health`。
- 告警规则：`monitoring/prometheus/rules/frontend_api_rules.yml`（前端 API 错误率 / P95 / 内存 / CPU 等）。

```bash
cd monitoring && docker compose up -d prometheus grafana alertmanager
curl "http://localhost:9090/api/v1/targets?state=active" | grep 7zi-frontend
```

### Grafana 看板

| 看板                                                   | 路径                                                     |
| ------------------------------------------------------ | -------------------------------------------------------- |
| 7zi 前端 API 监控                                     | `monitoring/grafana/dashboards/7zi-api-dashboard.json`     |
| 主监控看板                                             | `monitoring/grafana/dashboards/7zi-main-dashboard.json`    |
| 子代理监控看板                                         | `monitoring/grafana/dashboards/7zi-subagent-dashboard.json`|

Grafana 通过 `monitoring/grafana/provisioning/` 自动加载上述看板与数据源。
缓存设计说明见 [`docs/performance/caching-design.md`](./docs/performance/caching-design.md)。

---

## 🚀 部署

```bash
# 主部署脚本（多环境 dev/staging/production，含健康检查与自动回滚）
./deploy.sh              # 具体用法见脚本头部注释

# Docker
docker compose up -d
docker compose build      # 根 compose（Dockerfile 多阶段构建）

# CI/CD 流水线说明
# → docs/ci-cd.md
```

| 主题       | 文档                                                             |
| ---------- | ---------------------------------------------------------------- |
| 部署指南   | [`docs/DEPLOYMENT-GUIDE.md`](./docs/DEPLOYMENT-GUIDE.md)         |
| 部署说明   | [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md)                     |
| CI/CD 说明 | [`docs/ci-cd.md`](./docs/ci-cd.md)                               |
| 流水线     | `.github/workflows/ci.yml`（主流水线）、`.github/workflows/security.yml`（安全门禁） |
| 监控栈     | [`monitoring/README.md`](./monitoring/README.md)                 |

> ⚠️ **当前部署仍需人工确认**：流水线中的 staging / production 部署步骤尚未在真实
> GitHub Actions 上完成首次运行验证，推送后建议人工观察一次再放行。

---

### 其他部署方式（Docker / PM2 / Vercel）

项目支持多种部署方式：

- **🐳 Docker** - 使用根目录 `Dockerfile` 与 `docker-compose.yml` 容器化部署
- **⚙️ PM2** - 使用 `ecosystem.config.production.js` 进程管理（推荐生产环境）
- **☁️ Vercel** - Next.js 原生支持，配置 `vercel.json` 即可
- **🐙 GitHub Actions** - 自动化 CI/CD 流程

### Docker 部署

```bash
# 构建并启动（根目录 compose）
docker compose build
docker compose up -d

# 前端子项目的独立 compose
docker compose -f 7zi-frontend/docker-compose.prod.yml up -d

# 监控栈（Prometheus / Grafana / Alertmanager / Loki）
docker compose -f monitoring/docker-compose.yml up -d
```

### PM2 部署（推荐生产环境）

```bash
# 安装 PM2
npm install -g pm2

# 启动应用
pm2 start ecosystem.config.production.js

# 常用命令
pm2 list          # 查看进程状态
pm2 logs 7zi-frontend  # 查看日志
pm2 restart all   # 重启所有进程
pm2 save          # 保存当前进程列表
```

### Vercel 部署

```bash
# 登录 Vercel
vercel login

# 部署
vercel

# 生产环境
vercel --prod
```

---

## 📡 API 文档

| 文档                                     | 说明                                |
| ---------------------------------------- | ----------------------------------- |
| [`docs/api/openapi.yaml`](./docs/api/openapi.yaml) | **OpenAPI 规范**（机器可读）  |
| [`docs/api/README.md`](./docs/api/README.md)       | API 文档索引与使用说明       |
| [`docs/API.md`](./docs/API.md)                     | 端点详述（人读）               |
| [`docs/INDEX.md`](./docs/INDEX.md)                 | 全部文档索引                     |

---

## ⚠️ 已知限制与待办

1. **`.env.production` 仅存在于各副本本地，不入库**
   实测 `git ls-files` 未跟踪该文件，`.gitignore` 的 `.env.*` 规则已将其排除；
   当前工作副本中该文件未被 git 追踪、仅靠 `.gitignore` 排除（无 skip-worktree 标记；若某副本已跟踪它，则须先 `git update-index --skip-worktree` 再同步）。改端口/密钥只改本地文件，不提交。
2. **`prisma/` 尚未安装 prisma**
   `prisma/schema.prisma` 已就位，但依赖未装；未安装前 `prisma migrate` / `db seed` 不可用
   （`node prisma/verify-t605.cjs` 仍可直接跑通，它不依赖 Prisma）。
3. **部署当前需人工确认**
   CI 的 staging/production 步骤尚未完成真实 GitHub Actions 首跑验证。
4. **部分既有测试断言存在语义冲突，待裁决**
   同一行为在不同测试中期望不一致时，尚未统一口径；相关域的逐项结论见 workspace 内的 T5xx 报告。
5. **根目录单锁**
   根目录当前只有 `pnpm-lock.yaml`（`packageManager=pnpm@10.32.1`），CI 与本地主仓均应走 `pnpm install --frozen-lockfile`；子服务目录内的独立锁文件与根主仓分开维护。
6. **主仓与 `7zi-frontend/` 存在职责重叠**
   两处均有 Next.js 应用与监控相关实现，收敛方案尚未定稿。

---

## 🤝 贡献与铁律

### 多副本同步铁律（必读）

本仓库同时存在于本机、服务器、网络盘与 GitHub（权威源：`songzuo/7zi`），有自动巡检/同步 worker
持续产生提交。**动手前务必阅读 [`AGENTS.md`](./AGENTS.md)。**

核心三条：

1. **禁止 force push / 删分支 / 未备份的 `git reset --hard` / `git clean -fd`。**
2. **同步只允许快进**：`git fetch && git merge --ff-only`；冲突时以上游为准，
   本地独有内容进留档分支（`server-local-archive-YYYYMMDD` / `netdisk-local-archive-YYYYMMDD`）。
3. **未提交改动 = 其他 worker 的在制品，一律不丢**：先 `git diff HEAD > patch` 备份，
   未跟踪文件逐个判断，**再建留档分支，最后才对齐上游**（当前铁律）。

另：`.env.production` 不跟上游走：当前工作副本中该文件未被 git 追踪、仅靠 `.gitignore` 排除（无 skip-worktree 标记；若某副本已跟踪它，则须先 `git update-index --skip-worktree` 再同步）。改端口/密钥只改本地文件，不提交。

### 贡献流程

1. Fork → 建分支 → 提交 → 推送 → 提 PR。
2. 遵循 [Conventional Commits](https://www.conventionalcommits.org/) 规范。
3. 代码必须通过 `pnpm run lint` 与 `pnpm run type-check`，新功能需带测试。
4. 详细指南见 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。

---

## 🛠️ 技术栈

### 前端技术

（版本号取自根目录 `package.json` / `7zi-frontend/package.json` 的当前声明，2026-12-13 核对，T1727；`7zi-backend/package.json` 为独立子项目版本 `1.14.1`（未钉 `packageManager`，CI 以 pnpm 锁文件安装），不参与主仓版本口径，2026-12-14 R252 复核）

| 技术                | 版本      | 用途                                     |
| ------------------- | --------- | ---------------------------------------- |
| **Next.js**         | ^16.5.1   | React 全栈框架（App Router / ISR）        |
| **React**           | ^19.3.1   | UI 库                                    |
| **TypeScript**      | ^5.9.3    | 类型安全                                 |
| **Tailwind CSS**    | ^4（`@tailwindcss/postcss`） | 原子化 CSS          |
| **next-intl**       | ^4.17.0   | 国际化（`src/i18n/`，App Router `[locale]`） |
| **Socket.IO Client**| ^4.8.4    | WebSocket 通信                           |
| **Zustand**         | ^5.1.0    | 状态管理                                 |
| **Lucide React**    | ^1.89.0   | 图标库                                   |
| **Sharp**           | ^0.35.6   | 图片优化                                 |

### 后端技术

| 技术               | 版本       | 用途                                    |
| ------------------ | ---------- | --------------------------------------- |
| **Node.js**        | 22.x LTS   | 运行时环境（`.nvmrc` = 22）             |
| **OpenClaw**       | 最新       | AI 代理框架                             |
| **Socket.IO**      | ^4.8.4     | 实时通信                                |
| **Bull**（stub）   | 未安装依赖 | 任务队列（仅 `src/lib/export/queue/bull-stub.ts` 存根，无 `bull` 依赖，2026-12-13 核对） |
| **better-sqlite3** | ^12.11.1   | 运行时数据库（SQLite，无需外部 DB）      |
| **Redis / ioredis**| ioredis ^5.11.1（无 `redis` 依赖） | 缓存和限流（可选，缺失时降级内存缓存） |
| **jose**           | ^6.3.1     | JWT 认证                                |
| **Prisma**（可选） | 未安装     | `prisma/` 目录的 schema/迁移/种子       |

### AI 模型提供商

| 提供商          | 模型         | 用途                             |
| --------------- | ------------ | -------------------------------- |
| **MiniMax**     | MiniMax-M2.5 | 智能体专家、咨询师、测试员、财务 |
| **Bailian**     | Qwen3.5-Plus | 系统管理员、销售客服             |
| **Volcengine**  | 豆包         | Executor、推广专员               |
| **Self-Claude** | Claude 3.5   | 架构师、设计师、媒体             |

### 测试工具

| 工具                | 版本       | 用途                                  |
| ------------------- | ---------- | ------------------------------------- |
| **Vitest**（主仓）  | ^4.1.12    | 单元测试框架（`pnpm run test:run`）    |
| **Vitest**（前端）  | ^5.0.5     | `7zi-frontend/` 的单元测试            |
| **Jest**（后端）    | 见 `7zi-backend/package.json` | `7zi-backend/` 的单元测试 |
| **Testing Library** | ^16.3.3    | 组件测试                              |
| **JSDOM**           | ^29.1.1    | 浏览器环境模拟                        |
| **Playwright**      | ^1.65.2    | E2E 测试（`pnpm run test:e2e`）        |
| **Storybook**       | ^10.6.2    | `7zi-frontend/` 组件预览（端口 6006） |
| **prom-client**     | ^15.1.3    | 前端 Prometheus 指标导出              |

---

## 🧪 测试

### 测试覆盖现状

| 范围              | 框架     | 说明                                                                    |
| ----------------- | -------- | ----------------------------------------------------------------------- |
| 主仓 `src/`、`tests/` | Vitest | `pnpm run test:run` / `pnpm run test:coverage`                    |
| `7zi-frontend/`   | Vitest   | `cd 7zi-frontend && pnpm run test`                                   |
| `7zi-backend/`    | Jest     | `cd 7zi-backend && pnpm test`（websocket + workflow-engine）         |
| E2E               | Playwright | `pnpm run test:e2e`（需先 `npx playwright install`）               |
| 数据库迁移        | node 脚本 | `node prisma/verify-t605.cjs`（内存 SQLite 端到端验证）             |

> 各域（错误上报 / 协作客户端 / 后端服务 / 监控 / 迁移等）的逐项测试现状与用例数，
> **见 workspace 内的 T5xx 系列报告**（如 `T76_ERROR_REPORTING_TESTS.md`、`T82_COLLAB_CLIENT_FIX.md`）。
> 本 README 不重复罗列具体数字，避免与实际执行结果脱节。

> ⚠️ 下方「代码质量现状（2026-10-24 实测）」章节为**该日期的快照**，非实时数据；
> 部分既有测试断言存在语义冲突、尚未裁决，请以实跑结果为准。

### 测试覆盖范围

- **API 路由**: 核心端点完全测试
- **核心模块**: errors, api/utils, error-handler, 性能监控
- **测试场景**: 正常流程、错误处理、边界条件、安全测试
- **E2E 测试**: 关键流程自动化测试

### 运行测试（前端 / Vitest）

前端测试框架已统一为 **Vitest**（根级 `src/` 用 `vitest ^4.1.12`，`7zi-frontend/` 用 `vitest ^5.0.5`），
两者均使用 `vitest run` / `vitest run --coverage`；`jest` 已不在任何依赖列表中
（`@testing-library/jest-dom` 仅作 matcher 库保留）。示例：`7zi-frontend/src/lib/error-reporting/__tests__/retry.test.ts`
已从 `@jest/globals` 迁移为 `import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'`。

```bash
# 运行所有测试 (监视模式)
pnpm test

# 单次运行测试
pnpm run test:run

# 生成覆盖率报告
pnpm run test:coverage

# E2E 测试
pnpm run test:e2e
```

> ✅ 前端 `error-reporting` 测试已全绿（2026-10-24 实测 `npx vitest run src/lib/error-reporting`
> → **4 个文件 / 89 用例全绿**，Duration 4.81s）。
> 此前「11 个用例失败 / Duration 245s」的问题已修复（T69–T76）：
> ① 放弃 `vi.useFakeTimers()`（假时钟冻结 `setTimeout` 导致每个用例挂到 24s 超时），
> 改用真实时钟 + 极小 `initialDelay`；② 修正 logger mock 路径 `../logger` → `../../logger`
> （原路径不存在，mock 落空）；③ 修复 `7zi-frontend/src/lib/error-reporting/retry.ts` 的 3 个真 Bug（自定义 `shouldRetry` 被默认规则
> 覆盖、`@retry` 装饰器泄漏内部 `RetryResult`、未使用的泛型参数）。
> 详见 `T76_ERROR_REPORTING_TESTS.md`。
>
> ✅ `7zi-frontend/tests/features/collab-client.test.ts` 已全绿：
> 00:08 为「19 failed / 19 passed + 2 Unhandled Rejection」→ 05:39 为「15 failed / 23 passed」
> （提交 `0ad99bb99e`，`CollabClient.handleMessage` 新增 `isValidCollabMessage` 类型守卫）
> → **05:55 实测「38 passed (38)」全绿**，Duration 3.82s（归 T82 修复，见 `T82_COLLAB_CLIENT_FIX.md`）。

### 运行测试（后端 / Jest）

后端服务位于 `7zi-backend/`，使用 Jest 独立于前端的 Vitest：

```bash
# 进入后端目录
cd 7zi-backend

# 以下命令均在 7zi-backend/ 目录内执行（根 package.json 无这些脚本）
# 运行全部后端测试（websocket + workflow-engine）
pnpm run test

# 等价写法（直接调用 Jest）
npx jest

# 仅 WebSocket 服务（10 套件 / 128 用例，行覆盖率 96.95%）
pnpm run test:websocket

# 仅工作流引擎
pnpm run test:workflow

# 覆盖率报告（输出到 7zi-backend/coverage/）
npx jest websocket/ --coverage

# 全量 + 覆盖率（16 套件 / 342 用例，All files 94.74%）
npx jest --coverage

# 仅 workflow-engine project（6 套件 / 214 用例，All files 93.46%）
npx jest --selectProjects workflow-engine --coverage
```

> 覆盖率阈值：**lines ≥ 60%**（`coverageThreshold.global.lines`）。
> 覆盖率 provider：`coverageProvider: "v8"`（Node 原生 V8 覆盖率）。
> ⚠️ 历史上用 babel coverage provider 时，workflow-engine 位于 `7zi-backend` cwd 之外会被
> `babel-plugin-istanbul` 跳过插桩，导致覆盖率恒为 0%；改用 `v8` 后已修复。
> 详见 [`docs/BACKEND_TESTING_GUIDE.md`](./docs/BACKEND_TESTING_GUIDE.md)。

### 后端 CI 门禁

后端 CI 流水线位于 **`.github/workflows/backend-ci.yml`**（workflow 名 `Backend CI`），
在 `main` / `develop` 的 push 与 PR（path 过滤 `7zi-backend/**`、`workflow-engine/backend/**`）
以及手动 `workflow_dispatch` 时触发。

| Job | 门禁内容 |
|-----|---------|
| `setup-7zi-backend` | `7zi-backend/node_modules` 缓存 + `pnpm install --frozen-lockfile` |
| `setup-workflow-engine` | `workflow-engine/backend/node_modules` 缓存 + `pnpm install --frozen-lockfile` |
| `security-audit` | 4 个子目录 `pnpm audit --omit=dev --audit-level=moderate`（moderate 及以上直接失败）+ uuid 声明版本断言（≥ 11.1.1） |
| `test-7zi-backend` | `pnpm run lint` + `npx jest --coverage`（lines ≥ 60% 阈值）+ 上传覆盖率 artifact |
| `test-workflow-engine` | `pnpm run lint` + `npx jest --coverage`（lines ≥ 60% 阈值）+ 上传覆盖率 artifact |

- Node `'22'`，`permissions: contents: read`（最小权限），`concurrency` 取消同 ref 过期运行
- 本地等价验证：`pnpm install --frozen-lockfile` → `pnpm run lint` → `npx jest --coverage` → `pnpm audit --omit=dev`
- 尚未在真实 GitHub Actions 上跑过首次运行，首次推送后建议观察一次

> ⚠️ **实际覆盖范围（2026-10-24 05:40 实读 `.github/workflows/backend-ci.yml` 确认）**：
> 门禁**只**覆盖 `7zi-backend/`（根，含其 `jest.projects` 的 websocket + workflow-engine 两个 project）
> 与 `workflow-engine/backend/`。
> **`7zi-backend/websocket-service/` 与 `7zi-backend/workflow-service/` 两个子服务没有独立的
> lint / test job** —— 尽管两者 `package.json` 都定义了 `"lint": "eslint src/"` 与
> `"test": "node test/run.js"`，CI 并未调用。这是一处**真实覆盖缺口**。
> 仓库 `.github/workflows/` 下共 9 个 workflow 配置（`.yml` 文件，不含 `README.md` 与 `tsconfig.*` 辅助文件；2026-12-12 复测 `ls .github/workflows/*.yml | wc -l` = 9）。

### 代码质量现状（2026-10-24 05:38–05:52 实测）

| 范围 | 命令 | 结果 |
|------|------|------|
| 后端 | `cd 7zi-backend && npx eslint .` | ✅ **0 errors / 0 warnings**（exit 0，无输出） |
| 前端 | `cd 7zi-frontend && npx eslint src` | ✅ **0 errors / 0 warnings**（exit 0，无输出） |
| 根级 `src/` lint | `npx eslint src` | ✅ **0 errors / 1630 warnings**（exit 0）—— ⚠️ 该数字为 2026-10-24 快照，**已被 R169 取代**：2026-12-11 实测为 **0 errors / 1 warning**（仅剩示例文件 `api-route-examples.ts` 的 `@ts-nocheck`），详见下文 R169 补充与 `docs/reports/T895_报告.md` |
| 根级 `src/` 类型 | `npx tsc --noEmit` | ✅ **0 errors**（exit 0） |
| 后端测试 | `cd 7zi-backend && npx jest` | ✅ **16 套件 / 342 用例 全绿**，15.3s（附 worker 未优雅退出提示，见遗留） |
| 前端 error-reporting | `cd 7zi-frontend && npx vitest run src/lib/error-reporting` | ✅ **4 文件 / 89 用例 全绿**（4.81s） |
| 前端 collab-client | `cd 7zi-frontend && npx vitest run tests/features/collab-client.test.ts` | ✅ **38 passed (38)**（05:55 实测；05:39 时为 15 failed / 23 passed，已由 T82 修复） |
| 后端依赖 | `npm audit --omit=dev`（4 个子目录） | **0 vulnerabilities** |
| 前端依赖 | `uuid` 已统一升级至 `^11.1.1` | 生产依赖无 moderate 及以上漏洞 |

> 后端 ESLint 归零路径：T68（0 errors，余 11 warnings）→ T71（改用 ES2019 可选 catch 绑定 `catch {`，
> 消除两套 flat config 行为不一致）→ T75（11 → 0）。
> 前端 ESLint 归零路径：312 warnings → T72（24 → 1）→ T74（18 → 0）→ 0。
> 全部为真实修复，未使用批量 `eslint-disable`、未降级规则、未用 `@ts-ignore` 压制。

> 已修复 2 处 `no-dupe-keys` **真 Bug**：`7zi-backend/websocket/lib/server.js` 与 `7zi-backend/websocket-service/src/index.js`
> 的统计接口原先把「房间数量」与「房间数组」写在同一个 `rooms` 键上，后者静默覆盖前者；
> 现改为 `roomCount`（数量）+ `rooms`（数组）。

### ❗ 当前遗留（2026-10-24 05:38–05:52 实测，均未修复）

| 遗留项 | 实测结果 | 归属 |
|---|---|---|
| `7zi-frontend/tests/features/collab-client.test.ts` | ✅ **38 passed (38)**（05:55 实测）。此前 19 failed → 15 failed → 全绿（`0ad99bb99e` 类型守卫 + T82 修复） | ✅ 已完成 |
| 根级 `npx eslint src` | ✅ **0 error / 1625 warnings**（提交 `3254d4838e` 后归零；根 `eslint.config.mjs` 曾被截断为 0 字节导致根级 lint 失效，已恢复并修正 `react-hooks` 插件重复注册）。⚠️ 此为 2026-10-24 快照数字，R169（2026-12-11）已收敛至 **0 errors / 1 warning** | ✅ 已完成 |
| 后端 CI 覆盖缺口 | `.github/workflows/backend-ci.yml` 只覆盖 `7zi-backend/` 根与 `workflow-engine/backend/`；**`websocket-service/` 与 `workflow-service/` 两个子服务无独立 lint/test job** | 待派单 |
| 后端 Jest worker | `npx jest` 全部通过，但输出 `A worker process has failed to exit gracefully`（疑似 teardown 泄漏） | 待验证 |
| 后端 CI workflow | 尚未在真实 GitHub Actions 上跑过首次运行，首次推送后建议观察一次 | — |
| 本地 vs 远程 | （2026-10-24 快照）本地 `main` 领先 `origin/main` 30 个提交，另有 5 个已修改文件 + 1 个未跟踪文件未 push —— ⚠️ **已失效**：2026-12-11 实测本地 `main` 与 `origin/main` **完全同步（0 ahead / 0 behind）**，工作区干净，无待 push 改动 | ✅ 已完成 |

---

## 🖥️ 后端服务

后端已整合为独立 monorepo `7zi-backend/`，与前端 `7zi-frontend/` 并列。

### 目录结构

```
7zi-backend/
├── package.json           # 统一依赖管理 + pnpm scripts（test = test:websocket + test:workflow）
├── bin/                   # 启动脚本
│   ├── start-websocket.sh
│   ├── start-workflow.sh
│   └── start-all.sh
├── websocket/             # WebSocket 服务 (Socket.IO, 端口 3002 / 脚本启动 3010)
│   ├── websocket-server.js  # 组合根 / 进程入口
│   ├── lib/                 # 可测的纯逻辑模块
│   │   ├── config.js
│   │   ├── jwt-secret.js
│   │   ├── room-manager.js
│   │   ├── auth.js
│   │   ├── handlers.js
│   │   └── server.js
│   └── __tests__/           # Jest 测试（10 套件 / 128 用例）
├── websocket-service/     # WebSocket 独立服务（Docker，提交 c95d8af04）
│   ├── package.json       # 独立依赖
│   ├── Dockerfile
│   ├── README.md
│   ├── src/
│   │   ├── index.js       # 服务入口
│   │   └── lib/jwt-secret.js  # JWT secret 校验（生产缺失即致命退出）
│   └── test/              # unit / integration / jwt-secret 测试
├── workflow-engine/       # 工作流引擎测试（Jest）
│   ├── jest.config.js
│   └── __tests__/
└── workflow-service/      # 工作流独立服务（Docker，提交 c95d8af04）
    ├── package.json       # 独立依赖
    ├── Dockerfile
    ├── README.md
    ├── bin/start-workflow-service.sh
    ├── src/
    │   ├── index.js
    │   └── engine/        # WorkflowEngine + executors
    └── test/              # engine / http 测试
```

> `websocket-service/` 与 `workflow-service/` 为可独立构建、独立 Docker 部署的服务目录
> （提交 `c95d8af04`），与上层的 `websocket/` / `workflow-engine/` 库代码分离。

### 启动服务

> ✅ **当前可直接启动**（2026-12-11 核对）：下列入口脚本引用的
> `7zi-backend/websocket/websocket-server.js` 与
> `7zi-backend/workflow-engine/server.js` **均已在仓库中且被 git 跟踪**；
> 后者懒加载 `workflow-service/src/index.js` 的真实实现。
> 另有可独立 Docker 部署的 `websocket-service/src/index.js` 与
> `workflow-service/src/index.js`（各自独立依赖树，可单独 `pnpm install --frozen-lockfile && pnpm start`）。

```bash
# ⚠️ 以下脚本位于 7zi-backend/bin/，必须先 cd 到 7zi-backend/ 再执行 ./bin/*.sh（仓库根目录无 bin/）
cd 7zi-backend

# 同时启动两个服务（生产）
pnpm start          # = concurrently 跑两个 node 进程，不加载 .env

# 以下命令均在 7zi-backend/ 目录内执行（根 package.json 无这些脚本）
# 若从仓库根执行，请改用等价的仓库根相对路径 7zi-backend/bin/start-*.sh
# 同时启动两个服务（推荐，加载 .env 并注入 WS_PORT / WF_PORT）
./bin/start-all.sh                # 仓库根等价路径：7zi-backend/bin/start-all.sh

# 仅 WebSocket 服务
pnpm run start:websocket          # 不加载 .env
./bin/start-websocket.sh         # 加载 .env，注入 WS_PORT（默认 3010）；仓库根等价路径：7zi-backend/bin/start-websocket.sh

# 仅工作流引擎
pnpm run start:workflow           # 不加载 .env
./bin/start-workflow.sh          # 加载 .env，注入 WF_PORT（默认 3011）；仓库根等价路径：7zi-backend/bin/start-workflow.sh

# 开发模式（nodemon 热重载）
pnpm run dev
```

### 端口分配

| 服务 | pnpm scripts（不加载 `.env`） | `7zi-backend/bin/start-*.sh`（加载 `.env`） | 环境变量（优先级 `PORT` > `WS_PORT`/`WF_PORT`） |
|------|----------------------------|-------------------------------|-----------------------------------|
| WebSocket | 3002 | 3010 | `PORT` / `WS_PORT` |
| Workflow Engine | 3001 | 3011 | `PORT` / `WF_PORT` |
| 7zi-frontend | 3000（`docker-compose.yml`） | 3000 | `PORT`（docker-compose 默认 3000；`ecosystem.config.production.js` 的 PM2 `env_production.PORT=3006`） |
| websocket-service（Docker 独立服务） | 3002 | — | `PORT`（`7zi-backend/websocket-service/src/index.js`，`EXPOSE 3002`） |
| workflow-service（Docker 独立服务） | 3001 | — | `PORT`（`7zi-backend/workflow-service/src/index.js`，`EXPOSE 3001`） |

> 兜底端口来自代码常量：`7zi-backend/websocket/lib/config.js` → `DEFAULT_PORT = 3002`；
> `7zi-backend/workflow-service/src/index.js` → 默认 3001。
> 仓库内**未引入 `dotenv`**，`.env` 仅由 `7zi-backend/bin/start-*.sh` 以 shell `export` 方式加载，因此 pnpm scripts 路径下 `.env` 中的 `WS_PORT`/`WF_PORT` 不生效。
> 迁移映射表见 [`ARCH_BACKEND_CONSOLIDATION_20261021.md`](./ARCH_BACKEND_CONSOLIDATION_20261021.md)。

---

---

## 📚 完整文档

### 📖 文档中心

完整的项目文档请查看 **[docs/INDEX.md](./docs/INDEX.md)**，包含：

- **🚀 快速入门** - README、QUICKSTART、部署指南
- **🏗️ 架构设计** - 系统架构、设计文档、架构图
- **💻 开发指南** - 开发环境、代码规范、组件开发
- **🧩 组件文档** - 组件使用指南、页面结构
- **📡 API 文档** - 完整 API 参考、端点列表、REST 规范
- **🏗️ 部署指南** - Docker、Vercel、CI/CD 配置
- **🔐 配置文档** - 环境变量、GCP/GitHub/Gmail 集成
- **🧪 测试文档** - 测试指南、覆盖率报告、[后端测试指南](./docs/BACKEND_TESTING_GUIDE.md)
- **📊 监控性能** - 监控系统、性能优化、Web Vitals
- **🔒 安全文档** - 错误处理、权限系统、安全审计

### 🔌 API 快速链接

完整的 API 文档请查看 **[docs/INDEX.md](./docs/INDEX.md)**，以下是核心 API 文档：

- **[API.md](./docs/API.md)** - API 完整文档 ⭐
- **[docs/api/ratings.md](./docs/api/ratings.md)** - 评分 API 文档
- **[docs/api/search.md](./docs/api/search.md)** - 搜索 API 文档
- **[docs/api/websocket.md](./docs/api/websocket.md)** - WebSocket API 文档
- **[docs/api/agent-scheduler.md](./docs/api/agent-scheduler.md)** - Agent 调度系统 API

### 📂 文档统计

- **总文档数**: 以 `docs/INDEX.md` 自动清单区块为准（`node scripts/gen-docs-index.mjs --check` 校验；文件持续增减，不在此硬编码易过期的总数）
- **按角色分类**: 开发者、运维人员、产品经理、测试工程师

### 📄 v1.3.0 专项文档

- **I18N_IMPLEMENTATION.md** - 国际化完整实现文档
- **docs/API.md** - 更新 Server Actions 缓存 API 文档
- **CHANGELOG.md** - v1.3.0 完整变更日志

详细文档索引：**[docs/INDEX.md](./docs/INDEX.md)**

---

## 📡 API 简要说明

**版本**: v1.14.4 | **端点总数**: 170+

### 🔐 认证

```bash
# 登录获取 Token
POST /api/auth/login
Body: { "email": "user@example.com", "password": "xxx" }

# 使用 Token
Authorization: Bearer <token>
```

### 📋 核心 API

| 分类 | 端点数 | 说明 |
|------|--------|------|
| **认证** | 7 | login, register, logout, refresh, me, change-password |
| **用户设置** | 2 | `/api/user/settings`（GET/PATCH/PUT/POST，alias `/api/users/settings`；profile+preferences 聚合、IDOR 守卫、email 不可变） |
| **任务** | 12 | CRUD, 状态管理, 分配 |
| **Agent** | 8 | 注册, 心跳, 发现, 调度 |
| **WebSocket** | 30+ | 房间, 消息, 协作 |
| **分析** | 15 | 统计, 报表, 导出 |

### 📁 其他 API 文档

- **[docs/API.md](./docs/API.md)** - 完整 API 参考 (170+ 端点)
- **[docs/api/ratings.md](./docs/api/ratings.md)** - 评分 API
- **[docs/api/search.md](./docs/api/search.md)** - 搜索 API
- **[docs/api/websocket.md](./docs/api/websocket.md)** - WebSocket API
- **[docs/api/agent-scheduler.md](./docs/api/agent-scheduler.md)** - Agent 调度系统 API

---

## 🛤️ 开发路线

### 📍 v1.15.0 (规划中 - 2026-Q2)

| 功能 | 优先级 | 说明 |
|------|--------|------|
| 🔊 **音频处理** | P0 | 语音转文字, 会议摘要 |
| 📱 **移动端优化** | P0 | FCP <0.8s, 60fps |
| 🤖 **AI 对话增强** | P0 | 多轮对话, 意图理解 |

### 📍 v1.16.0 - v1.20.0 (中期 - 2026-Q3-Q4)

| 功能 | 优先级 | 说明 |
|------|--------|------|
| 📚 **知识库 RAG** | P1 | 向量检索, 知识图谱 |
| 📊 **企业报表** | P1 | 拖拽式报表, 自定义可视化 |
| 🏢 **企业级功能** | P1 | SSO, 审计, 合规 |

### 🎯 长期愿景 (2027+)

- 🌐 **全球化扩展** - 多语言, 多区域部署
- 🤝 **生态整合** - 第三方服务, API 市场
- 🚀 **性能突破** - 边缘计算, 实时协作

**详细路线**: [docs/INDEX.md](./docs/INDEX.md) → ROADMAP

---

## 📄 许可证

**双模式许可**

- **开源版本**: MIT License - 适用于个人和非商业项目
- **商业版本**: 商业许可证 - 适用于企业部署和商业用途

---

---

## 📄 贡献指南（补充）

我们欢迎所有形式的贡献！请阅读以下指南：

### 如何贡献

1. **Fork 项目** - 点击右上角 Fork 按钮
2. **创建分支** - `git checkout -b feature/amazing-feature`
3. **提交更改** - `git commit -m 'feat: add amazing feature'`
4. **推送分支** - `git push origin feature/amazing-feature`
5. **提交 PR** - 在 GitHub 上创建 Pull Request

### 代码规范

- 遵循 [Conventional Commits](https://www.conventionalcommits.org/) 规范
- 代码必须通过 ESLint 和 TypeScript 检查
- 新功能需要添加测试用例

详细贡献指南请参考 [CONTRIBUTING.md](./CONTRIBUTING.md)

---

## 🙏 致谢

感谢以下项目和团队：

- [OpenClaw](https://github.com/openclaw) - AI 代理框架
- [Next.js](https://nextjs.org/) - React 框架
- [Tailwind CSS](https://tailwindcss.com/) - CSS 框架
- 所有 AI 模型提供商

---

## 📞 联系我们

- **GitHub**: [https://github.com/songzuo/7zi](https://github.com/songzuo/7zi)
- **Issues**: [https://github.com/songzuo/7zi/issues](https://github.com/songzuo/7zi/issues)
- **讨论**: [https://github.com/songzuo/7zi/discussions](https://github.com/songzuo/7zi/discussions)

---

<div align="center">

**🌟 如果这个项目对你有帮助，请给个 Star！**

[⭐ Star on GitHub](https://github.com/songzuo/7zi/stargazers)
| [📋 提交 Issue](https://github.com/songzuo/7zi/issues)
| [🍴 Fork 项目](https://github.com/songzuo/7zi/fork)

**Made with ❤️ by 11 AI Members & 🧑 宋琢环球旅行**

**v1.14.4 Released**

</div>