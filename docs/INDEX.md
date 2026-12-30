# 📚 7zi Studio 文档中心索引

**最后更新**: 2026-12-16（R280-C 文档核查：索引自动区块 `--check` 通过并刷新（总文件数 1099 → 1100、`docs/reports/` 473 → 474）、README 63 条与本文件 247 条本地相对链接实测失效 0、版本口径五处核对均为 v1.14.4、手工计数按 `core.quotepath=false` 重扫订正至 2026-12-16；R278 补登内容与版本口径不变，仍未 bump 版本号）
**版本**: 当前根 `package.json` 为 v1.14.4（与 `README.md` 徽章、`README.md`「版本历史」表、`CHANGELOG.md` 一致）| v1.15.0 📋 规划中（历史版本 v1.14.3 见文末版本历史）
**文档仓库**: https://github.com/songzuo/7zi · **审查日期**: 2026-12-16（R280-C 复核；上轮 2026-12-15 R278）
**自动清单**: `node scripts/gen-docs-index.mjs --write`（`--check` 用于校验是否漂移）
**版本口径唯一事实源**: 根 `package.json` 的 `version` 字段（当前 `1.14.4`）。`README.md` 徽章 / README「版本历史」表 / `CHANGELOG.md` / 本文件四处版本号均以此为准；2026-12-10 ~ 12-12 的 R160–R173 收口成果属**未发布**工作，尚未 bump 版本号（见 `README.md` 的「🛡️ R160–R168 质量收口摘要」章节及「R169 补充」小节、「🛡️ R170–R171 质量收口摘要」章节、`CHANGELOG.md` 的 `[未发布] / 2026-12-11` 与 `[未发布] / 2026-12-12` 两段段落与 `docs/QUALITY-GATES.md` 质量门禁运行手册）

---

## 📖 文档导航

### 🧬 核心域文档（T319 新增，源码实测）

> 这四份是**从源码逐行读出**的规范文档，含公开 API 签名表、数据流、配置项、错误码、测试运行方式与 FAQ。
> 文档中用 ✅ 标注「当前实现事实」，用 ⚠️ 标注「待 T315/T316/T317 修复完成后回填的确认点」。

- **[search/README.md](./search/README.md)** - 🔍 Search 域（`src/lib/search/**` + `search-filter.ts`）
  - 三层架构：L1 纯函数 / L2 Fuse 能力层 / L3 统一搜索 + SQLite FTS5
  - 公开 API、Fuse 默认参数、搜索历史与防抖档位、测试运行命令

- **[workflow/README.md](./workflow/README.md)** - ⚙️ Workflow 域（`src/lib/workflow/**`）
  - 定义→触发→执行→监控→版本/审计 全链路
  - 4 套执行器并存、节点执行器注册表、DSL/触发器/调度器/版本/审计/监控 API
  - 裸 `Error` 异常语义清单、22 个测试文件 512 例

- **[backup/README.md](./backup/README.md)** - 💾 Backup 域（`src/lib/backup/**`）
  - 备份/恢复/导出/导入/定时调度 + 压缩 + 加密
  - 文件系统布局、结构化错误码、**该模块当前未接线**的重要事实
  - `encryption.ts` / `manager.ts` 无测试的覆盖缺口

- **[agents-scheduler/README.md](./agents-scheduler/README.md)** - 🤖 Agents-Scheduler 域（`src/lib/agents/scheduler/**` + `src/lib/agents/core/**`）
  - 任务→匹配→打分→指派→学习闭环
  - `AgentScheduler` / `TaskMatcher` / `LoadBalancer` / `AdaptiveLearner` / 认证与中间件 API
  - 环境配置三档对照表、`JWT_SECRET` 等 7 个环境变量

### 🚀 快速开始

- **[同步规范-多副本.md](./同步规范-多副本.md)** - 多副本同步铁律（仓内自举版；新副本/服务器自举必读）⭐ 新增
- **[README.md](../README.md)** - 项目介绍和快速开始 ⭐
- **[QUICKSTART.md](./QUICKSTART.md)** - 5 分钟快速部署
- **[DEPLOYMENT.md](../DEPLOYMENT.md)** - 部署文档（生产环境配置；根目录为唯一现行版，`docs/DEPLOYMENT.md` 为**归档副本**，快照时间 2026-05-10）
- **[CHANGELOG.md](../CHANGELOG.md)** - 版本变更日志（根目录为唯一现行版，`docs/CHANGELOG.md` 为**归档副本**，快照时间 2026-10-23）
- **[API.md](../API.md)** - API 完整文档（根目录为唯一现行版，`docs/API.md` 为**归档副本**，快照时间 2026-04-30；端点数以源码路由扫描为准）
- **[v1.14.0 多模型路由指南](../src/lib/ai/MULTIMODEL_GUIDE.md)** - 多模型智能路由使用指南 ⭐ 新增
- **[v1.14.0 实现总结](../src/lib/ai/MULTIMODEL_IMPLEMENTATION_SUMMARY.md)** - 多模型路由实现总结 ⭐ 新增
- **[v1.10.0 AI 增强路线图](../v110_AI_ENHANCEMENT_ROADMAP.md)** - AI 增强功能路线图 ⭐
- **[v1.11.0 路线图](../v111_ROADMAP.md)** - 智能协作与体验升级规划 ⭐
- **[多租户架构设计](./MULTI_TENANT_ARCHITECTURE_v110.md)** - 多租户系统架构文档 ⭐
- **[WHATS_NEW_v1.4.0.md](./WHATS_NEW_v1.4.0.md)** - v1.4.0 功能展示
- **[PROMOTION_MATERIALS_v140.md](./PROMOTION_MATERIALS_v140.md)** - v1.4.0 推广素材
- **[v1.3.0 规划文档](./v1.3.0-PLANNING.md)** - v1.3.0 详细规划 ✅ 已完成
- **[RELEASE_NOTES_v1.1.0.md](./RELEASE_NOTES_v1.1.0.md)** - v1.1.0 发布说明
- **[RELEASE_NOTES_v1.0.9.md](./RELEASE_NOTES_v1.0.9.md)** - v1.0.9 发布说明

### 🏗️ 架构文档

- **[ARCHITECTURE.md](./ARCHITECTURE.md)** - 系统架构总览 ⭐
  - 架构概览和分层设计
  - 核心组件说明
  - 数据流和通信模式
  - 安全架构和性能优化

- **[ARCHITECTURE_DIAGRAMS.md](./ARCHITECTURE_DIAGRAMS.md)** - 架构图解
- **[ARCHITECTURE_SUMMARY.md](./ARCHITECTURE_SUMMARY.md)** - 架构总结
- **[microservice-design.md](./microservice-design.md)** - 微服务设计
- **[mcp-server-architecture.md](./mcp-server-architecture.md)** - MCP 服务器架构

#### 🏛️ 架构决策记录 (ADR)

- **[ADR README](./adr/README.md)** - ADR 索引和指南 ⭐
  - ADR 模板和创建指南
  - v1.4.0 核心架构决策
  - 决策状态和流转

**v1.4.0 核心架构决策**:

- **[ADR-0006: Agent Scheduler 架构](./adr/0006-agent-scheduler-architecture.md)** - AI Agent 智能调度系统
- **[ADR-0007: 性能监控架构](./adr/0007-performance-monitoring-architecture.md)** - 智能异常检测和根因分析
- **[ADR-0008: WebSocket 房间系统设计](./adr/0008-websocket-room-system-design.md)** - 多房间、权限控制、消息持久化
- **[ADR-0009: React Compiler 采用策略](./adr/0009-react-compiler-adoption-strategy.md)** - 可选编译模式和回滚机制

**基础架构决策**:

- **[ADR-0001: 使用 Zustand 进行状态管理](./adr/0001-use-zustand-for-state-management.md)** - 全局状态管理方案
- **[ADR-0002: 使用 Socket.IO 实现 WebSocket](./adr/0002-use-socket.io-for-websocket.md)** - 实时通信基础设施
- **[ADR-0003: 使用 Redis 进行缓存](./adr/0003-use-redis-for-caching.md)** - 缓存层设计
- **[ADR-0004: 启用 TypeScript Strict Mode](./adr/0004-use-typescript-strict-mode.md)** - 类型安全强化
- **[ADR-0005: 使用 Vitest 作为测试框架](./adr/0005-use-vitest-for-testing.md)** - 现代化测试方案

### 🔌 API 文档

- **[API.md](../API.md)** - API 完整文档 ⭐（根目录为唯一现行版，`docs/API.md` 为**归档副本**，快照时间 2026-04-30）
  - 自定义 Hooks
  - 公开组件
  - API 端点列表

#### 📁 API 专项文档 (v1.4.0 新增)

- **[api/ratings.md](./api/ratings.md)** - 评分 API 文档 ⭐
  - 评分 CRUD 操作
  - 多目标类型评分 (Agent、任务、功能、项目)
  - 评分投票和统计

- **[api/search.md](./api/search.md)** - 搜索 API 文档 ⭐
  - 全局多实体搜索
  - 高级过滤和模糊匹配
  - 自动完成和搜索历史

- **[api/websocket.md](./api/websocket.md)** - WebSocket API 文档 ⭐
  - 房间系统管理
  - 权限控制 (5 种角色、16 种权限)
  - 消息持久化和离线队列

- **[api/agent-scheduler.md](./api/agent-scheduler.md)** - Agent 调度系统 API ⭐
  - Agent 注册和心跳
  - 任务队列管理
  - JSON-RPC 接口

#### 📁 库文档 (v1.8.0 新增)

- **[lib/websocket-monitoring.md](./lib/websocket-monitoring.md)** - WebSocket 监控功能 ⭐
  - 实时延迟监控
  - 连接状态追踪
  - 性能指标上报
  - 多命名空间支持

#### 其他 API 文档

- **[API 文档总览](./api/API-DOCUMENTATION.md)** - API 参考手册（原 API-REFERENCE.md 已合并至此）
- **[REST-API.md](./REST-API.md)** - REST API 规范
- **[API-ENDPOINTS.md](./API-ENDPOINTS.md)** - API 端点列表
- **[API_UTILITIES_CONTRACT.md](./API_UTILITIES_CONTRACT.md)** - API 工具层契约（`src/lib/api/`）：分页/范围解析、校验、timeout 包装、用户友好错误文案、性能采样，**§9 `readJsonBody` 统一请求体 JSON 读取契约**（R323–R326：非法 JSON → 400；**R328-C 于 2026-12-26 按实现复核校正**：补选项实际调用点分布、`json()` fallback 分支行为、双栈测试条数）⭐
- **[API 文档](./api/API-DOCUMENTATION.md)** - API 文档

### 🧩 组件文档

- **[COMPONENTS.md](./COMPONENTS.md)** - React 组件库
- **[HOOKS.md](./HOOKS.md)** - 自定义 Hooks
- **[PAGE-STRUCTURE.md](./PAGE-STRUCTURE.md)** - 页面结构说明
- **[COMPONENTS-MAIN.md](./COMPONENTS-MAIN.md)** - 组件主要文档
- **[COMPONENTS-USAGE-GUIDE.md](./COMPONENTS-USAGE-GUIDE.md)** - 组件使用指南
- **[COMPONENTS-MAIN-UPDATED.md](./COMPONENTS-MAIN-UPDATED.md)** - 组件更新文档

### 🎨 设计与优化

- **[DESIGN_OPTIMIZATION.md](./DESIGN_OPTIMIZATION.md)** - 设计优化指南
- **[PERFORMANCE_OPTIMIZATION.md](./PERFORMANCE_OPTIMIZATION.md)** - 性能优化
- **[PERFORMANCE.md](./PERFORMANCE.md)** - 性能指标
- **[PERFORMANCE_AUDIT.md](./PERFORMANCE_AUDIT.md)** - 性能审计
- **[PERFORMANCE_MONITORING.md](./PERFORMANCE_MONITORING.md)** - 性能监控
- **[PERFORMANCE_REPORT.md](./PERFORMANCE_REPORT.md)** - 性能报告
- **[OPTIMIZATION_REPORT.md](./OPTIMIZATION_REPORT.md)** - 优化总结报告

### 🔄 通信与集成

- **[WEBSOCKET.md](./WEBSOCKET.md)** - WebSocket 实时通信 ⭐
- **[WHATS_NEW_v1.4.0.md](./WHATS_NEW_v1.4.0.md)** - WebSocket v1.4.0 新功能展示 ⭐
- **[ADR-0008: WebSocket 房间系统设计](./adr/0008-websocket-room-system-design.md)** - 多房间、权限控制、消息持久化
- **[LOADING-SYSTEM.md](./LOADING-SYSTEM.md)** - 全局加载系统 ⭐ (v1.1.0 新增)
- **[GITHUB-INTEGRATION.md](./GITHUB-INTEGRATION.md)** - GitHub 集成
- **[GMAIL-INTEGRATION.md](./GMAIL-INTEGRATION.md)** - Gmail 集成
- **[TELEGRAM-BOT.md](./TELEGRAM-BOT.md)** - Telegram 机器人

### 🤖 AI 与代理系统

- **[DIRECTOR.md](./DIRECTOR.md)** - AI 主管系统
- **[SUBAGENTS.md](./SUBAGENTS.md)** - 子代理团队
- **[TEAM-MEETING.md](./TEAM-MEETING.md)** - 团队会议系统
- **[STATE_MANAGEMENT_ANALYSIS-summary.md](./STATE_MANAGEMENT_ANALYSIS-summary.md)** - 状态管理分析
- **[STATE_MANAGEMENT_MIGRATION.md](./STATE_MANAGEMENT_MIGRATION.md)** - 状态管理迁移

### 🧪 测试与开发

- **[TESTING.md](./TESTING.md)** - 测试策略和指南
- **[DEVELOPMENT.md](./DEVELOPMENT.md)** - 开发指南
- [TESTING_GUIDE.md](../TESTING_GUIDE.md) - 测试指南
- [CODE_STYLE.md](./CODE_STYLE.md) - 代码风格规范
- [ERROR-HANDLING.md](./ERROR-HANDLING.md) - 错误处理
- [ERROR_HANDLING.md](./ERROR_HANDLING.md) - 错误处理指南
- [ERROR_HANDLING_GUIDE.md](./ERROR_HANDLING_GUIDE.md) - 错误处理完整指南
- [E2E_TESTING_STRATEGY.md](./E2E_TESTING_STRATEGY.md) - E2E 测试策略
- [TEST_COVERAGE_REPORT.md](../tests/api-integration/TEST_COVERAGE_REPORT.md) - 测试覆盖率报告

#### 🛠️ 仓库脚本（只读审计 / CI 门禁类）

- **[scripts/audit-api-test-coverage.mjs](../scripts/audit-api-test-coverage.mjs)**（R317-C 新增，R318-C 口径放宽，R319-C 阈值门禁 + 分组统计，R320-C 基线豁免 + 基线生成，R326-B 新增 `--check-json-guard` 裸 JSON 解析静态门禁） — API 路由契约测试覆盖审计器：扫描 `src/app/api/**` 与 `7zi-frontend/src/app/api/**` 的全部 `route.ts`，判定每个路由是否具备契约测试（同级 `__tests__/` 内含 `*.test.ts`/`*.spec.ts`，**或**同级 `route*.test.ts` / `route*.spec.ts` —— R318-C 起放宽，标准命名 `route.test.ts` 优先命中，仓内非标准命名如 `route.t746-coverage.test.ts` / `route.error-paths.test.ts` / `route.integration.test.ts` / `route.coverage.test.ts` 均计为覆盖；**仍不认父级共享 `__tests__` 目录**，口径保持保守），输出总数 / 已覆盖数 / **按子树分组统计**（每子树给出路由数 / 已覆盖 / 零测试 / 覆盖率）+ **零测试清单（缺口多的子树排前、组内路径升序）**。用法：`--json`（机器可读）/ `--markdown`（Markdown 报告，`--out <file>` 落盘）/ `--check`（CI 门禁，存在零测试路由则 exit 1）/ **`--min-coverage <n>`（R319-C 覆盖率阈值门禁：n 为百分比 0–100，**恰好等于阈值即通过**（`>=`），低于阈值则 exit 1；可与 `--check` 叠加，两道门禁任一不通过即 exit 1）** / **`--baseline <file>`（R320-C 基线豁免：基线文件列出的**存量**零测试路由被豁免，只对**基线之外的新增**零测试路由 exit 1；基线文件每行一个路由标识 `<root id> <路由相对路径>`（`backend` = `src/app/api`，`frontend` = `7zi-frontend/src/app/api`），`#` 开头为注释、空行忽略；基线文件不存在 / 格式非法 → exit 2；**不带 `--baseline` 时 `--check` 严格性与之前完全一致，未被削弱**）** / **`--list-baseline`（R320-C 由当前审计结果生成基线文件内容，打印到 stdout，配合 `--out <file>` 直接落盘）** / **`--check-json-guard`（R326-B 裸 JSON 解析静态门禁：扫描两个 root 下全部 `route.ts`，检出「剥离注释后仍存在裸 `await request.json()` / `await req.json()`」的路由文件；文本级匹配、不做 AST 分析；测试文件 `__tests__/**`、`*.test.ts`、`*.spec.ts` 跳过；命中 → exit 1、无命中 → exit 0、用法错误 → exit 2；可与 `--check` / `--min-coverage` / `--baseline` 组合；**不带该开关时行为与改前完全一致，默认严格性零削弱**；文本 / JSON / Markdown 三种输出模式均新增 json guard 小节）** / `--root <dir>`；退出码 0=全部覆盖或覆盖率达标、1=有零测试路由（仅 `--check`，启用基线时只算基线外新增）或覆盖率低于阈值或 json guard 有命中、2=用法或运行错误（含基线文件缺失 / 格式非法）。**基线与阈值门禁的关系**：阈值门禁**始终按全量覆盖率**计算、不受基线豁免影响；输出中额外给出「豁免后参考覆盖率」（仅供参考，不参与门禁判定）。
- **[scripts/audit-api-test-coverage.test.mjs](../scripts/audit-api-test-coverage.test.mjs)**（R317-C 新增，R318-C / R319-C / R320-C 扩充，R326-B 补齐 json guard 自测） — 上述脚本自测（**实测 133 例 / 133 pass / 0 fail**，R328-C 于 2026-12-26 实测 `node --test scripts/audit-api-test-coverage.test.mjs`；分段出处：R317-C 21 例 + R318-C 新增 20 例 + R319-C 新增 23 例 + R320-C 新增 23 例 = 87 例，R326-B 补齐 json guard 后累计至 133 例；`node:test` + 系统临时目录样本仓库，**不依赖真实仓库状态**）：`node --test scripts/audit-api-test-coverage.test.mjs`。R319-C 新增覆盖：`--min-coverage` 阈值边界（恰好等于阈值 → exit 0；低于阈值 → exit 1；高于阈值 → exit 0）、阈值非法值 → exit 2、`--check` 与 `--min-coverage` 两道门禁独立生效、按子树分组统计与缺口明细排序。R320-C 新增覆盖：基线内路由豁免 → exit 0、基线外新增零测试路由 → exit 1、基线文件缺失 → exit 2、基线文件格式非法 → exit 2、`--baseline` 缺值 → exit 2、默认 `--check` 行为回归（无 `--baseline` 时与改前一致）、`--baseline` 不影响 `--min-coverage` 全量口径、`--list-baseline` 生成与复用、JSON / Markdown 输出新增基线小节。
- **[.github/workflows/api-test-coverage.yml](../.github/workflows/api-test-coverage.yml)**（R318-C 新增，R319-C 启用覆盖率阈值门禁，R320-C 接入基线豁免门禁，R326-B 接入 `--check-json-guard` 独立 step） — API 契约测试覆盖 CI 门禁：push/PR（`src/app/api/**`、`7zi-frontend/src/app/api/**`、审计脚本、workflow 自身、基线文件 `.github/api-test-coverage-baseline.txt` 变更时触发）+ 手动触发；job 步骤 = checkout → pnpm setup → setup-node 22 → `pnpm install --frozen-lockfile` → 审计器自测（`node --test scripts/audit-api-test-coverage.test.mjs`）→ **门禁本体 1/3 `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt`（R320-C 基线豁免：基线内存量零测试路由豁免，基线外新增零测试路由即 exit 1 → job 失败）** → **门禁本体 2/3 `node scripts/audit-api-test-coverage.mjs --min-coverage "$MIN_COVERAGE"`（R319-C；阈值由 `env.MIN_COVERAGE` 控制，默认 `90`；实测覆盖率 ≥ 阈值即通过，低于阈值 → exit 1 → job 失败；**按全量覆盖率计算，不受基线豁免影响**）** → **门禁本体 3/3 `node scripts/audit-api-test-coverage.mjs --list-baseline --out "$RUNNER_TEMP/..."`（R320-C 生成「当前应得基线」对照产物并上传为 artifact，不覆盖仓库基线文件）** + 基线豁免明细报告（`if: always()`）。未加 `continue-on-error` / `|| true`。**R326-B 追加独立 step `node scripts/audit-api-test-coverage.mjs --check-json-guard`**（裸 JSON 解析静态门禁，独立成 step、不与覆盖率门禁混判，未加 `continue-on-error` / `|| true`）。⚠️ 现状：真实仓库当前 16 条零测试路由已写入基线文件，故本 job 保持**绿**的同时仍能拦住新增缺口（见 `docs/reports/2026-12-24-R318-C-audit-tool-ci-gate.md`、`docs/reports/2026-12-24-R319-C-audit-threshold-gate.md` 与 `docs/reports/2026-12-24-R320-C-baseline-exempt-gate.md`）。
- **[.github/api-test-coverage-baseline.txt](../.github/api-test-coverage-baseline.txt)**（R320-C 新增） — API 契约测试覆盖**基线文件**（存量零测试路由豁免清单）：每行一个路由标识 `<root id> <路由相对路径>`（`backend` = `src/app/api`，`frontend` = `7zi-frontend/src/app/api`），`#` 开头为注释、空行忽略。由 `node scripts/audit-api-test-coverage.mjs --list-baseline --out .github/api-test-coverage-baseline.txt` 生成并入库；R320-C 实测存量缺口 16 条。基线条目指向的路由被补测后会成为**过期条目（stale）**，需重新生成基线收缩。

### 🔒 安全与运维

- **[SECURITY-AUDIT-REPORT.md](./SECURITY-AUDIT-REPORT.md)** - 安全审计报告
- **[MONITORING.md](./MONITORING.md)** - 监控系统
- **[MONITORING_DESIGN.md](./MONITORING_DESIGN.md)** - 监控设计
- **[MONITORING_SUMMARY.md](./MONITORING_SUMMARY.md)** - 监控总结
- **[OPERATIONS_MANUAL.md](./OPERATIONS_MANUAL.md)** - 运维手册
- **[PERMISSIONS.md](./PERMISSIONS.md)** - 权限管理
- **[RBAC_IMPLEMENTATION.md](./RBAC_IMPLEMENTATION.md)** - RBAC 实现文档
- **[RBAC_QUICK_REFERENCE.md](./RBAC_QUICK_REFERENCE.md)** - RBAC 快速参考
- **[RBAC_CHANGELOG.md](./RBAC_CHANGELOG.md)** - RBAC 变更日志

### 📦 部署与 CI/CD

- **[FINAL-DEPLOYMENT-GUIDE.md](./FINAL-DEPLOYMENT-GUIDE.md)** - 最终部署指南（现行；三个 compose 已落盘，生产蓝绿仍须完整演练、CI 回退仍缺失）
- **[DEPLOYMENT-GUIDE.md](./DEPLOYMENT-GUIDE.md)** - 部署指南（早期版本）
- **[CI-CD-SETUP.md](./CI-CD-SETUP.md)** - CI/CD 配置
- **[CI_CD_MIGRATION_GUIDE.md](./CI_CD_MIGRATION_GUIDE.md)** - CI/CD 迁移指南
- **[CI_CD_REPORT.md](./CI_CD_REPORT.md)** - CI/CD 报告
- **[CI_CD_SUMMARY.md](./CI_CD_SUMMARY.md)** - CI/CD 总结
- **[ENVIRONMENT.md](./ENVIRONMENT.md)** - 环境配置
- **[ENVIRONMENT-VARIABLES.md](./ENVIRONMENT-VARIABLES.md)** - 环境变量文档
- **[BACKUP-POLICY.md](./BACKUP-POLICY.md)** - 备份策略

### 🌍 国际化与本地化

- **[I18N.md](./I18N.md)** - 国际化指南
- **[I18N_ARCHITECTURE.md](./I18N_ARCHITECTURE.md)** - 国际化架构

### 📊 监控与分析

- **[ANALYTICS_DASHBOARD.md](./ANALYTICS_DASHBOARD.md)** - 分析仪表板
- **[NOTIFICATION_SYSTEM.md](./NOTIFICATION_SYSTEM.md)** - 通知系统

### 🎯 专项功能

- **[SEARCH-ENHANCEMENT.md](./SEARCH-ENHANCEMENT.md)** - 搜索增强
- **[ANIMATED_PROGRESS_BAR.md](./ANIMATED_PROGRESS_BAR.md)** - 动画进度条
- **[LOADING-SYSTEM.md](./LOADING-SYSTEM.md)** - 加载系统
- **[portfolio-architecture.md](./portfolio-architecture.md)** - 作品集架构

### 🎨 UI/UX

- **[RESPONSIVE_IMPLEMENTATION_GUIDE.md](./RESPONSIVE_IMPLEMENTATION_GUIDE.md)** - 响应式实现
- **[RESPONSIVE_OPTIMIZATION_REPORT.md](./RESPONSIVE_OPTIMIZATION_REPORT.md)** - 响应式优化报告
- **[MOBILE-RESPONSIVE-AUDIT.md](./MOBILE-RESPONSIVE-AUDIT.md)** - 移动端响应式审计
- **[UI_REVIEW.md](./UI_REVIEW.md)** - UI 审查
- **[UX-ANALYSIS.md](./ux-analysis.md)** - UX 分析

### 📊 数据库优化

- **[DATABASE_OPTIMIZATIONS.md](./DATABASE_OPTIMIZATIONS.md)** - 数据库优化
- **[DATABASE_OPTIMIZATION_IMPLEMENTATION_GUIDE.md](./DATABASE_OPTIMIZATION_IMPLEMENTATION_GUIDE.md)** - 数据库优化实现指南
- **[TASK_SUMMARY_DB_OPTIMIZATION.md](./TASK_SUMMARY_DB_OPTIMIZATION.md)** - 数据库优化任务总结

### 🔄 状态管理

- **[state-management-analysis-detailed.md](./state-management-analysis-detailed.md)** - 详细状态管理分析
- **[STATE_MANAGEMENT_MIGRATION.md](./STATE_MANAGEMENT_MIGRATION.md)** - 状态管理迁移

### 🛣️ 路线图

- **[ROADMAP.md](./ROADMAP.md)** - 功能路线图
- **[feature-roadmap.md](./feature-roadmap.md)** - 功能规划
- **[future-roadmap.md](./future-roadmap.md)** - 未来规划
- **[tech-evolution.md](./tech-evolution.md)** - 技术演进

### 📊 分析与报告

- **[COMPETITION_ANALYSIS.md](./COMPETITION_ANALYSIS.md)** - 竞争分析
- **[COMPETITOR_ANALYSIS.md](./COMPETITOR_ANALYSIS.md)** - 竞争对手分析
- **[PROJECT_SUMMARY.md](./PROJECT_SUMMARY.md)** - 项目总结
- **[TECH_DEBT.md](./TECH_DEBT.md)** - 技术债务分析
- **[PORTFOLIO_OPTIMIZATION_REPORT.md](./PORTFOLIO_OPTIMIZATION_REPORT.md)** - Portfolio 优化报告
- **[WEB_VITALS_IMPLEMENTATION_SUMMARY.md](./WEB_VITALS_IMPLEMENTATION_SUMMARY.md)** - Web Vitals 实现总结
- **[WEB_VITALS_OPTIMIZATION.md](./WEB_VITALS_OPTIMIZATION.md)** - Web Vitals 优化
- **[VERIFICATION_REPORT.md](./VERIFICATION_REPORT.md)** - 验证报告
- `DEV_TASK_LOG_20261212.md` - 开发任务生成器执行日志（2026-12-12 三条并行任务的生成与执行情况、文档核对结论与验证命令）
  - ⚠️ **本地流水账，不做可点击链接**：该文件被 `.gitignore` 的 `DEV_TASK_*.md` 规则排除，**未纳入 git 跟踪**，因此不会出现在下方「🗂️ docs/ 目录自动清单」中（脚本收录口径为 git 跟踪文件），在 GitHub / 其它副本上不存在。

### 🔐 错误处理与安全

- **[ERROR-IMPLEMENTATION-SUMMARY.md](./ERROR-IMPLEMENTATION-SUMMARY.md)** - 错误处理实现总结
- **[ERROR_HANDLING_REVIEW.md](./ERROR_HANDLING_REVIEW.md)** - 错误处理审查
- **[ERROR_HANDLING_GUIDE_COMPLETION_REPORT.md](./ERROR_HANDLING_GUIDE_COMPLETION_REPORT.md)** - 错误处理指南完成报告
- **[PERFORMANCE-OPTIMIZATION-REPORT.md](./PERFORMANCE-OPTIMIZATION-REPORT.md)** - 性能优化报告
- **[XLSX_VULNERABILITY_ASSESSMENT.md](./XLSX_VULNERABILITY_ASSESSMENT.md)** - XLSX 漏洞评估
- **[CSP_CONFIGURATION_GUIDE.md](./CSP_CONFIGURATION_GUIDE.md)** - CSP 配置指南
- **[CSP_IMPLEMENTATION_REPORT.md](./CSP_IMPLEMENTATION_REPORT.md)** - CSP 实现报告

### 📖 示例与参考

- **[EXAMPLES.md](./EXAMPLES.md)** - 使用示例
- **[FEATURES.md](../FEATURES.md)** - 功能列表
- **[scripts/README.md](../scripts/README.md)** - 脚本文档

### 🌐 其他

- **[API_QUICK_REFERENCE.ts](./API_QUICK_REFERENCE.ts)** - API 快速参考（TypeScript）
- **[API_STRUCTURE_DIAGRAM.ts](./API_STRUCTURE_DIAGRAM.ts)** - API 结构图（TypeScript）
- **[ARCHITECTURE_SUMMARY.md](./ARCHITECTURE_SUMMARY.md)** - 架构总结
- **[API_REFACTORING.md](./API_REFACTORING.md)** - API 重构文档
- **[API_REFACTORING_SUMMARY.md](./API_REFACTORING_SUMMARY.md)** - API 重构总结
- **[ALERT_RULES.yaml](./ALERT_RULES.yaml)** - 告警规则
- **[CACHE_CONFIG.md](./CACHE_CONFIG.md)** - 缓存配置
- **[REDIS_CLIENT.md](./REDIS_CLIENT.md)** - Redis 客户端文档 ⭐ (v1.1.0 新增)
- **[SERVERS.md](./SERVERS.md)** - 服务器配置
- **[SSH-SETUP.md](./SSH-SETUP.md)** - SSH 设置
- **[SSH-TROUBLESHOOTING.md](./SSH-TROUBLESHOOTING.md)** - SSH 故障排除
- **[dependency-audit.md](./dependency-audit.md)** - 依赖审计

### 🔄 WebSocket 相关

- **[WEBSOCKET.md](./WEBSOCKET.md)** - WebSocket 文档
- **[WEBSOCKET_TESTING_GUIDE.md](./WEBSOCKET_TESTING_GUIDE.md)** - WebSocket 测试指南
- **[WEBSOCKET_UI_INTEGRATION.md](./WEBSOCKET_UI_INTEGRATION.md)** - WebSocket UI 集成
- **[websocket-integration.md](./websocket-integration.md)** - WebSocket 集成
- **[websocket-status.md](./websocket-status.md)** - WebSocket 状态
- **[websocket-implementation-summary.md](./websocket-implementation-summary.md)** - WebSocket 实现总结

### 📊 报告（归档）

以下报告已移至 `archive/` 目录：

- API 优化报告
- 性能测试报告
- 测试覆盖率报告
- 代码清理报告
- 安全审计报告
- 数据库优化报告
- 其他临时性报告

> 📌 **报告归档唯一目录（R187-D 起）**：`docs/reports/` 是**唯一报告归档目录**，新报告一律写入此目录；**仓库根目录冻结，不再新增 `T*_报告.md`**（R187-D 已用 `git mv` 把根目录存量 280 篇迁入 `docs/reports/`，历史保留可 `git log --follow` 追溯）。归档约定与命名规范见 **[`docs/reports/README.md`](./reports/README.md)**（含轮次后缀规则）。
>
> ⚠️ **两处报告目录并存（R185-C 审计登记；2026-12-12 巡检更正后半句）**：仓库根 `reports/`（216 篇跟踪文件为 R185-C 时点数；2026-12-15 R278 实测 tracked 文件 337 个，其中 `.md/.yaml` 333 个（含 `local-archive-20261212/` 等非 md 文件 4 个），精确篇数以 `git ls-files reports` 为准）与 `docs/reports/`（见下方自动清单）是两个不同的归档目录，不要混淆。R183/R184 系列报告实际位于**根 `reports/`，不在 `docs/reports/`**；R185 起报告已改入 `docs/reports/`，R186/R187 报告亦在 `docs/reports/`（如 `./reports/R186-A-performance-gate-fix.md`、`./reports/R187-D-reports-archive-migration.md`）——R185-C 当时「`docs/reports/` 下按 `R18*` 无任何文件」已过期。根 `reports/` 下的后续增量需同步登记到此节；根 `reports/` 的冻结与后续迁移批次见 `docs/reports/R186-D-repo-governance.md` §4。
>
> **R183/R184 系列（根 `reports/`；R185-C 登记，此前 INDEX/README 均无条目）**
>
> - **[R183-D 安全审计](../reports/R183-D-security-audit.md)** - R183-D 安全审计（无 R183-A/B/C 文件入库，见 R185-C 报告）
> - **[R184-A 依赖与 TODO 审计](../reports/R184-A-deps-todo-audit.md)** - 依赖/TODO 审计（R184-A）
> - **[R184-B API 路由审计](../reports/R184-B-api-route-audit.md)** - API 路由审计（R184-B）
> - **[R184-C a11y 审计](../reports/R184-C-a11y-audit.md)** - 无障碍审计（R184-C）
>
> **R185 系列（`docs/reports/`；R185-A/B 先行入库已由自动计数覆盖，R185-C 本篇报告见 `docs/reports/R185-C-docs-index-audit.md`）**：[R185-A 性能审计](./reports/R185-A-performance-audit.md)、[R185-B 工作区卫生审计](./reports/R185-B-worktree-hygiene.md)、[R185-C 文档索引完整性审计](./reports/R185-C-docs-index-audit.md)
>
> **根目录文档治理方案（R200 / T991，2026-12-13）**：[根目录文档治理方案 root-docs-governance-plan](./reports/root-docs-governance-plan.md) —— 根目录 504 个 `*.md` 的分类统计、逐条建议目标路径与「可安全移动 / 需人工确认」标注、分批执行步骤与回滚方式；**本次仅出方案，未移动任何文件**。
>
> **R186–R191 系列（`docs/reports/`）**：[R186-A 性能门禁修复验收](./reports/R186-A-performance-gate-fix.md)、[R186-A 图片/bundle 修复](./reports/R186-A-image-bundle-fix.md)、[R186-B bundle 门禁黑盒直测](./reports/R186-B-bundle-checker-test.md)、[R186-B standalone env 修复](./reports/R186-B-standalone-env-fix.md)、[R186-C 依赖卫生](./reports/R186-C-dependency-hygiene.md)、[R186-C gitignore/README 修复](./reports/R186-C-gitignore-readme-fixes.md)、[R186-D 仓库治理](./reports/R186-D-repo-governance.md)、[R187-B sleep 统一](./reports/R187-B-sleep-unification.md)、[R187-C 分支治理提案](./reports/R187-C-branch-governance.md)（[附录](./reports/R187-C-branch-governance-appendix.md)）、[R187-D 报告归档迁移](./reports/R187-D-reports-archive-migration.md)、[R191-A 前端性能/CLS](./reports/R191-A-frontend-perf.md)、[R191-B API 鉴权](./reports/R191-B-api-auth.md)、[R191-C 文档与配置一致性](./reports/R191-C-docs-config.md)、[R191-D 错误处理与测试健康](./reports/R191-D-error-test-health.md)、[R196-D CHANGELOG 补记同步](./reports/R196-D-changelog-sync.md)、[R197-C 监控计时器生命周期修复](./reports/R197-C-timer-lifecycle.md)、[R197-D/E 接通验证（R198-A）](./reports/R198-A-verify-R197-D-E.md)、[R197–R198 文档集中登记](./reports/R197-R198-docs-consolidation-20261213.md)
>
> **R288–R289 系列（`docs/reports/`）**：[R288-A 认证服务修复](./reports/2026-12-19-R288-A-auth-service-fix.md)、[R288-B 幂等中间件测试](./reports/2026-12-19-R288-B-idempotency-middleware-tests.md)、[R288-C 文档更新](./reports/2026-12-19-R288-C-docs-update.md)、[R289-A 请求超时中间件 `withTimeout`](./reports/2026-12-19-R289-A-with-timeout.md)、[R289-B 请求体大小限制绕过修复](./reports/2026-12-19-R289-B-request-size-limit-fix.md)、[R289-C 中间件域文档更新与索引刷新](./reports/2026-12-19-R289-C-docs-update.md)
>
> **R290–R291 系列（`docs/reports/`）**：[R290-A 中间件 barrel exports](./reports/2026-12-19-R290-A-barrel-exports.md)、[R290-B `withCSP` 中间件](./reports/2026-12-19-R290-B-with-csp.md)、[R291-A search 排序缺陷修复](./reports/2026-12-19-R291-A-search-sort-fix.md)、[R291-B API 工具层直测](./reports/2026-12-19-R291-B-api-utilities-tests.md)、[R291-C 通知 API 端到端](./reports/2026-12-19-R291-C-notifications-api.md)
>
> **R291 新增文档**：[API 工具层契约 `src/lib/api/`](../docs/API_UTILITIES_CONTRACT.md)、[通知 API 契约](../docs/NOTIFICATIONS_API.md)
>
> **R344–R349 系列（`docs/reports/`）**：[R344-A 编排层环境变量登记](./reports/2026-12-28-R344-A-env-catalog-deploy-vars.md)、[R344-C 守卫覆盖面体检](./reports/2026-12-28-R344-C-guard-coverage-audit.md)、[R345 文档缺口审计](./reports/2026-12-28-R345-doc-gap-audit.md)、[R346-A deploy-scripts 纳入 env 守卫](./reports/2026-12-28-R346-A-deploy-scripts-env-coverage.md)、[R347-A 前端裸数值解析收敛 + 门禁扩根](./reports/2026-12-28-R347-A-frontend-numeric-parse-migration.md)、[R347-B 后端分支测试](./reports/2026-12-28-R347-B-backend-branch-tests.md)、[R347-C 文档口径对齐](./reports/2026-12-28-R347-C-docs-alignment.md)、[R348-A 守卫豁免腐化检测](./reports/2026-12-28-R348-A-guard-stale-detection.md)、[R349-B 文档口径回填 + 主 CI 两道硬门](./reports/2026-12-29-R349-B-docs-and-ci-hard-gates.md)、[R349-C 锚点豁免腐化检测 + AUTO_EXEMPT_FILES 清理](./reports/2026-12-29-R349-C-anchor-exemption-staleness.md)
>
> ⚠️ **R349-B 主 CI 新增两道硬门**（`.github/workflows/ci.yml`）：`docs-index` job（`node scripts/gen-docs-index.mjs --check`）与 `numeric-parse-stale` job（`node scripts/check-numeric-parse.mjs --check-stale` + `--check-anchor-stale`），**均无 `continue-on-error` / 无 `|| true`**；**零新增** → `CI-GATE-REGISTRY.json` 无需改动。详见 `docs/QUALITY-GATES.md` §7.4 / §7.9。
>
> **R350-B（`docs/reports/`）**：[R350-B 文档更新 + 锚点豁免腐化 CI 硬门](./reports/2026-12-29-R350-B-docs-and-anchor-stale-ci-gate.md)
>
> ⚠️ **R350-B 主 CI 新增第三道独立硬门**（`.github/workflows/ci.yml`）：`numeric-parse-anchor-stale` job（`node scripts/check-numeric-parse.mjs --check-anchor-stale`），**无 `continue-on-error` / 无 `|| true`**；**零新增** → `CI-GATE-REGISTRY.json` 无需改动。`docs/QUALITY-GATES.md` §7.9 同步新增「**锚点腐化口径**」小节（**锚点失配 = 豁免失效 = 判腐化；默认仅报告不删**）。
>
> **R352（2026-12-29）开发任务生成器**：三条并行任务——① 代码优化：前端零入边死码清理（删除 `7zi-frontend/src/lib/api-clients.ts` / `api-types.ts` / `dynamic-import.tsx`，全树零引用确认）；② 测试编写：`seo/metadata.ts` + `hooks/useDepsVersion.ts` 新增 19 条 vitest 用例并全绿；③ 文档更新：本索引登记 + `DEV_TASKS_20261229_1413_R352.md`。详见 `DEV_TASKS_20261229_1413_R352.md`。
>
> **R353-C（2026-12-29）前端 `src/lib` 测试覆盖缺口审计**：[R353-C 前端 src/lib 测试覆盖缺口审计报告](./reports/2026-12-29-R353-C-frontend-test-gap-audit.md) —— 只读审计 `7zi-frontend/src/lib/` 42 个一级子目录（源码 246 文件 / 81 662 行；目录内测试 120 文件 / 3 074 用例），实测确认**真实剩余缺口 4 个目录**：`permissions/`（1 276 行，**P0**，影子副本 `src/lib/permissions.ts` 已有 138 用例）、`auth/`（659 行，**P0**，`api-auth.ts` 21 个生产入边但 20 处测试全为 `vi.mock`、零 `importActual`）、`audit/`（752 行，**P1**，测试寄生在顶层 `src/lib/__tests__/`）、`editor/`（183 行，**P2**）；附 **14 条按风险排序的下一轮补测清单**（含具体文件与函数/分支）。**未修改任何生产源码。**

---

## 🎯 推荐阅读顺序

### 新手入门

1. [README.md](../README.md) - 快速了解项目
2. [ARCHITECTURE.md](./ARCHITECTURE.md) - 理解整体架构
3. [README.md 快速开始](../README.md#-快速开始从-clone-到本地跑起来) - clone→安装→启动主流程（以此为准核对）
4. [QUICKSTART.md](./QUICKSTART.md) - 5 分钟快速部署
5. [DEVELOPMENT.md](./DEVELOPMENT.md) - 开始开发

### 前端开发

1. [COMPONENTS.md](./COMPONENTS.md) - 了解组件库
2. [HOOKS.md](./HOOKS.md) - 使用自定义 Hooks
3. [LOADING-SYSTEM.md](./LOADING-SYSTEM.md) - 全局加载系统
4. [WEBSOCKET.md](./WEBSOCKET.md) - 实时通信
5. [API.md](../API.md) - API 文档

### 后端开发

1. [API.md](../API.md) - API 概览
2. [API 文档](./api/API-DOCUMENTATION.md) - API 参考
3. [ARCHITECTURE.md](./ARCHITECTURE.md) - 架构理解
4. [DEPLOYMENT.md](../DEPLOYMENT.md) - 部署配置

### DevOps / 运维

1. [DEPLOYMENT.md](../DEPLOYMENT.md) - 部署配置
2. [MONITORING.md](./MONITORING.md) - 监控系统
3. [SECURITY-AUDIT-REPORT.md](./SECURITY-AUDIT-REPORT.md) - 安全审计
4. [CI-CD-SETUP.md](./CI-CD-SETUP.md) - CI/CD 配置

### AI / 代理开发

1. [DIRECTOR.md](./DIRECTOR.md) - AI 主管系统
2. [SUBAGENTS.md](./SUBAGENTS.md) - 子代理团队
3. [ARCHITECTURE.md](./ARCHITECTURE.md) - A2A Agent Communication

---

## 📂 文档结构

> 说明：下方为**人工维护的结构概览**；完整文件清单由脚本自动生成，见本节末尾的
> 「🗂️ docs/ 目录自动清单」区块（`node scripts/gen-docs-index.mjs --write` 维护）。
> 2026-12-10 审查：已删除磁盘上不存在的条目（`ARCHITECTURE_REVIEW.md`、`archive/`），
> 并补入实际存在的全部子目录。

```
docs/
├── README.md                    # 项目介绍和快速开始 ⭐
├── INDEX.md                     # 文档索引（本文档）
├── QUICKSTART.md                # 5 分钟快速部署
├── ARCHITECTURE.md              # 系统架构总览 ⭐
├── API.md                       # API 完整文档 ⭐
├── DEPLOYMENT.md                # 部署指南
├── CHANGELOG.md                 # 版本变更日志
├── ARCHITECTURE_DIAGRAMS.md     # 架构图解
├── ci-cd.md                     # CI/CD 流水线现状说明（以仓库 YAML 为准）
├── microservice-design.md       # 微服务设计
├── mcp-server-architecture.md   # MCP 服务器架构
├── adr/                         # 架构决策记录 ⭐ (v1.4.0 新增)
│   ├── README.md                # ADR 索引和指南
│   ├── 0001-use-zustand-for-state-management.md
│   ├── 0002-use-socket.io-for-websocket.md
│   ├── 0003-use-redis-for-caching.md
│   ├── 0004-use-typescript-strict-mode.md
│   ├── 0005-use-vitest-for-testing.md
│   ├── 0006-agent-scheduler-architecture.md
│   ├── 0007-performance-monitoring-architecture.md
│   ├── 0008-websocket-room-system-design.md
│   └── 0009-react-compiler-adoption-strategy.md
├── api/                         # API 契约与说明
│   ├── README.md                # API 文档索引与调用速查
│   └── openapi.yaml             # OpenAPI 3.0.3 规范（现行入口）
├── components/                  # 组件库相关文档
├── developer/                   # 开发者指南
├── lib/                         # 库级设计说明
├── performance/                 # 性能与缓存设计
│   └── caching-design.md        # Redis 缓存与性能优化设计
├── realtime-collab/             # 实时协作域
├── releases/                    # 版本发布说明
├── seo-examples/                # SEO 示例
├── v1.7.0/                      # v1.7.0 版本文档
├── v1.8.0/                      # v1.8.0 版本文档
├── search/                      # 🔍 Search 域文档（T319）
│   └── README.md
├── workflow/                    # ⚙️ Workflow 域文档（T319）
│   └── README.md
├── backup/                      # 💾 Backup 域文档（T319）
│   └── README.md
├── agents-scheduler/            # 🤖 Agents-Scheduler 域文档（T319）
│   └── README.md
├── dev/                         # 开发过程记录
├── dev-tasks/                   # 开发任务拆解
├── dispatch/                    # 调度巡检报告（T-DISPATCH-*，17 篇；详见下方自动清单）
├── process/                     # 流水线过程记录（逐任务流水账，按目录索引）
└── reports/                     # 审查 / 审计 / 巡检报告归档
```

### 📏 文档收录规则（避免索引再次漂移）

| 层级 | 规则 | 维护方式 |
|---|---|---|
| **L1 入口文档** | 根目录 `README.md` / `API.md` / `DEPLOYMENT.md` / `CHANGELOG.md`；`docs/INDEX.md` / `docs/QUICKSTART.md` / `docs/ARCHITECTURE.md` | 手工维护，任何时候必须存在且被跟踪 |
| **L2 核心域文档** | `adr/`、`api/`、`search/`、`workflow/`、`backup/`、`agents-scheduler/`、`developer/`、`lib/`、`performance/`、`realtime-collab/`、`components/` | 手工维护，逐文件列出 |
| **L3 报告 / 过程流水账** | `reports/`、`process/`、`dev/`、`dev-tasks/` | **只列目录条目 + 数量，不逐文件硬塞**；单篇文档按 `T<编号>-<主题>-<日期>.md` 命名自解释 |
| **L4 根目录散落文档** | `docs/*.md` 其余全部 | 自动清单区块覆盖（`scripts/gen-docs-index.mjs`），保证「可查到」但不要求「每篇都写摘要」 |
| **归档** | 过期报告按年度归入 `reports/archive-<YYYY>/`；**不要**新建 `docs/archive/`（该目录已不存在） | 季度整理一次 |
| **报告归档目录（R187-D）** | 唯一归档目录 = `docs/reports/`；根目录**不再放** `T*_报告.md`；命名与轮次后缀规则见 [`docs/reports/README.md`](./reports/README.md) | 每次新增报告时遵守 |

> **为什么不全量硬塞数百篇**：docs/ 下 1099 篇已跟踪（`.md/.yaml`，2026-12-16 R280-C 核对；磁盘 1100 篇，含被 `.gitignore` 排除的 1 篇 `DEV_TASK_LOG_20261212.md`，以 `scripts/gen-docs-index.mjs` 自动清单统计为准）里有近半是任务流水账（`T###_报告.md`），
> 逐条写摘要既无信息增益，也会让 INDEX 每次都被改写、失去稳定性。
> 规则是：**核心域逐文件列出 + 流水账按目录索引 + 根目录散落文档由脚本自动兜底**。

> 根映射提示：文档中的 `src/lib/...` 默认指仓库根目录 `src/lib/`（与 `7zi-frontend/src/lib/` 并存，勿混淆）；`prisma/`、`7zi-frontend/`、`7zi-backend/` 为仓库根下子项目/目录，不在 docs/ 自动清单内。

> **Canonical 定版（2026-12-12，2026-12-13 R179/T959 横幅补强）**：`README.md` / `API.md` / `DEPLOYMENT.md` / `CHANGELOG.md` 的唯一现行入口均为仓库根目录文件；`docs/` 下同名文件已在文件头以**统一格式横幅**标注为**归档副本**（含快照时间，并跳转至根版）。后续增量只改根版，`docs/` 副本不再同步维护。

### 🗂️ 根目录高价值文档登记（2026-12-12 审计补记）

> 根目录 `*.md` 数量以脚本统计为准（`find . -maxdepth 1 -name '*.md' | wc -l`）；以下为经核对存在、且对开发者/运维高价值的根文档入口。根目录其余流水账文档不逐篇登记。

- **[ARCHITECTURE_QUICK_REF.md](../ARCHITECTURE_QUICK_REF.md)** - 架构速查
- **[API_EMAIL_ROUTE.md](../API_EMAIL_ROUTE.md)** - 邮件路由 API 说明
- **[A2A_PROTOCOL_V2_IMPLEMENTATION.md](../A2A_PROTOCOL_V2_IMPLEMENTATION.md)** - A2A 协议 v2 实现说明
- **[CONTRIBUTING.md](../CONTRIBUTING.md)** - 贡献指南
- **[RELEASE_NOTES_v1.4.0.md](../RELEASE_NOTES_v1.4.0.md)** - v1.4.0 发布说明
- **[AGENTS.md](../AGENTS.md)** - 多副本同步铁律（贡献前必读）
- **[同步规范-多副本.md](./同步规范-多副本.md)** - 多副本同步规范（**仓内自举版**，AGENTS.md 首段必读指向此文件；2026-12-13 新增）
- **[7zi-frontend/docs/INDEX.md](../7zi-frontend/docs/INDEX.md)** - 前端子项目文档索引（**快照于 2026-03-28 / v1.3.0，已过期**；文档导航以本文件与根 `README.md` 为准，此处仅作入口指针）
- **[SECURITY.md](../SECURITY.md)** - 安全策略说明
- **[ARCH_BACKEND_CONSOLIDATION_20261021.md](../ARCH_BACKEND_CONSOLIDATION_20261021.md)** - 后端目录整合迁移映射表
- **[v1.13.0_ROADMAP_PREVIEW.md](../v1.13.0_ROADMAP_PREVIEW.md)** - v1.13.0 路线图预览（历史规划稿）

### 🗂️ 根目录散落报告索引建议（R252，2026-12-14）

> 范围：仓库根目录 `*_REPORT_*.md` / `*_ANALYSIS_*.md`（磁盘 39 篇：`git ls-files` 跟踪 14 篇、未跟踪 25 篇——2026-12-15 R278 复核实为**被 `.gitignore` 排除**的本地快照 25 篇，非「未跟踪但待入库」）。
> 本节仅补索引标注与去重建议，**不删除、不移动任何文件**；是否迁移/收编须另行人工确认（参照根目录文档治理方案 `docs/reports/root-docs-governance-plan.md`）。
> 根目录 `*.md` 总量以脚本统计为准（磁盘 557 篇、跟踪 507 篇，2026-12-16 R280-C 重扫核对 `find . -maxdepth 1 -name '*.md'` / `git ls-files '*.md'`（根层，统计需加 `core.quotepath=false`，否则 CJK 文件名被转义导致跟踪数低估））；`DEV_TASK_*.md` 本地流水账被 `.gitignore` 排除、不入库，口径不变（见上方 `DEV_TASK_LOG_20261212.md` 条目）。

- **同名多版（建议只保留最新版为现行入口，其余标注历史）**：`BUNDLE_ANALYSIS_20260324.md` / `BUNDLE_ANALYSIS_20260326.md` / `BUNDLE_ANALYSIS_20261020.md`（跟踪 3 篇）、`TEST_COVERAGE_ANALYSIS_20261019.md` / `TEST_COVERAGE_ANALYSIS_v2.md`（跟踪 2 篇）；`COST_ANALYSIS` 与 `COST_BENEFIT_ANALYSIS` 主题相邻，建议交叉标注而非合并删除。
- **明显重复标题（根目录 `T*_报告.md` 等，建议按任务号区分、不要仅按标题去重）**：28 篇 `T*_报告.md` 仅靠编号区分；同标题重复组如 `T249`/`T253_导出接口接真实数据库`、`T260`/`T260R_智能体核心仓库重复实现收敛`、`T261`/`T261R_工作流执行器重复实现收敛`、`T262`/`T271_计费服务测试补齐与缺陷修复`、`T79/T86/T115/T121_DOCS_SYNC`、`T81/T135_DEPLOY_READINESS` —— `R` 后缀疑为重跑/修订对，建议在索引中标「修订对，保留两者可追溯」。
- **未跟踪的 `*_REPORT_*`（25 篇，多为 2026-10-20 批量快照）**：含 `ANALYTICS_API_TEST_REPORT_20261020.md`、`*_SYNC_REPORT_20260329.md` 系列、`SECURITY_*_REPORT_*` 系列等；未入 git 跟踪，在 GitHub/其它副本不存在。建议：确有留存价值的按 R187-D 规则迁入 `docs/reports/` 并跟踪，临时快照则明确标注「本地留档、不入库」，不要默认长期散落根目录。

<!-- AUTO-DOCS-INDEX:START -->
<!-- 本区块由 `node scripts/gen-docs-index.mjs --write` 自动生成，请勿手工编辑。 -->
<!-- 校验：`node scripts/gen-docs-index.mjs --check` -->

### 🗂️ docs/ 目录自动清单

> 统计：**1265** 个文档文件（.md/.yaml）；其中 **0** 个尚未纳入 git 跟踪。
> 生成日期：2026-12-29

#### 根目录文档（docs/*.md）

- `AGENT_LEARNING_IMPLEMENTATION_REPORT.md`
- `AGENT_LEARNING_OPTIMIZATION.md`
- `AGENT_WORLD_STRATEGY_v180.md`
- `AGENT_WORLD_STRATEGY_v180_COMPLETE.md`
- `AGENT_WORLD_STRATEGY_v180_PART2.md`
- `AGENT_WORLD_STRATEGY_v180_PART3.md`
- `AGENT_WORLD_STRATEGY_v180_SUMMARY.md`
- `AGENT_WORLD_V200_IMPLEMENTATION_PLAN.md`
- `AI-AGENT-INTEGRATION.md`
- `ALERT_RULES.yaml`
- `ANALYTICS_DASHBOARD.md`
- `ANIMATED_PROGRESS_BAR.md`
- `API-ENDPOINTS.md`
- `API-UPDATES-NEEDED.md`
- `API.md`
- `API_REFACTORING.md`
- `API_REFACTORING_SUMMARY.md`
- `API_UTILITIES_CONTRACT.md`
- `ARCHITECTURE-v190.md`
- `ARCHITECTURE.md`
- `ARCHITECTURE_DIAGRAMS.md`
- `ARCHITECTURE_SUMMARY.md`
- `AUDIT_LOG_EXPORT.md`
- `AUDIT_REDACTION.md`
- `BACKEND_TESTING_GUIDE.md`
- `BACKUP-POLICY.md`
- `BACKUP_INTEGRITY.md`
- `BUILD_FIX_PLAN.md`
- `CACHE_CONFIG.md`
- `CHANGELOG.md`
- `CI-CD-SETUP.md`
- `CICD-IMPLEMENTATION.md`
- `CICD-OPTIMIZATION.md`
- `CI_CD_IMPROVEMENT_PLAN.md`
- `CI_CD_MIGRATION_GUIDE.md`
- `CI_CD_REPORT.md`
- `CI_CD_SUMMARY.md`
- `CLAW-MESH-HANDOVER.md`
- `CODE_STYLE.md`
- `COMPETITION_ANALYSIS.md`
- `COMPETITIVE_ANALYSIS_v180.md`
- `COMPETITOR_ANALYSIS.md`
- `COMPONENTS-MAIN-UPDATED.md`
- `COMPONENTS-MAIN.md`
- `COMPONENTS-USAGE-GUIDE.md`
- `COMPONENTS.md`
- `COMPONENT_GUIDE.md`
- `COST_BENEFIT_ANALYSIS_v180.md`
- `CSP_CONFIGURATION_GUIDE.md`
- `CSP_IMPLEMENTATION_REPORT.md`
- `DASHBOARD_DARKMODE_IMPROVEMENT_20260331.md`
- `DATABASE_OPTIMIZATIONS.md`
- `DATABASE_OPTIMIZATION_IMPLEMENTATION_GUIDE.md`
- `DEPLOYMENT-CHECKLIST.md`
- `DEPLOYMENT-CLUSTER.md`
- `DEPLOYMENT-GUIDE-v2.md`
- `DEPLOYMENT-GUIDE.md`
- `DEPLOYMENT-SUMMARY.md`
- `DEPLOYMENT.md`
- `DESIGN-v190.md`
- `DESIGN_OPTIMIZATION.md`
- `DEV-TASKS-2026-12-10.md`
- `DEVELOPER_GUIDE.md`
- `DEVELOPMENT.md`
- `DEV_QUICK_START.md`
- `DEV_TASK_INDEX.md`
- `DIRECTOR.md`
- `DOCKER_DEPLOYMENT.md`
- `DOCUMENTATION-AUDIT.md`
- `DOCUMENTATION_TASK_COMPLETION_REPORT.md`
- `E2E_TESTING_STRATEGY.md`
- `ENVIRONMENT-VARIABLES.md`
- `ENVIRONMENT.md`
- `ERROR-HANDLING.md`
- `ERROR-IMPLEMENTATION-SUMMARY.md`
- `ERROR_HANDLING.md`
- `ERROR_HANDLING_GUIDE.md`
- `ERROR_HANDLING_GUIDE_COMPLETION_REPORT.md`
- `ERROR_HANDLING_REVIEW.md`
- `EVOMAP-INTEGRATION.md`
- `EXAMPLES.md`
- `FEATURES.md`
- `FINAL-DEPLOYMENT-GUIDE.md`
- `GITHUB-INTEGRATION.md`
- `GMAIL-INTEGRATION.md`
- `HEARTBEAT-ARCHIVE.md`
- `HOOKS.md`
- `I18N.md`
- `I18N_ARCHITECTURE.md`
- `IDEMPOTENCY_KEY.md`
- `INDEX.md`
- `LOADING-SYSTEM.md`
- `MIDDLEWARE_WRAPPERS.md`
- `MIGRATION_v190_NEW_TABLES.md`
- `MIGRATION_v190_QUICKREF.md`
- `MOBILE-RESPONSIVE-AUDIT.md`
- `MOBILE_RESPONSIVE_AUDIT.md`
- `MOBILE_TESTING_GUIDE.md`
- `MONITORING.md`
- `MONITORING_DESIGN.md`
- `MONITORING_SUMMARY.md`
- `MULTI_TENANT_ARCHITECTURE_v110.md`
- `NOTIFICATIONS_API.md`
- `NOTIFICATION_PERSISTENCE.md`
- `NOTIFICATION_PERSISTENCE_IMPLEMENTATION_SUMMARY.md`
- `NOTIFICATION_SYSTEM.md`
- `OPENAPI-GOVERNANCE.md`
- `OPERATIONS_MANUAL.md`
- `OPTIMIZATION_REPORT.md`
- `PAGE-STRUCTURE.md`
- `PAGINATION-GUARD-DESIGN.md`
- `PERFORMANCE-OPTIMIZATION-REPORT.md`
- `PERFORMANCE.md`
- `PERFORMANCE_AUDIT.md`
- `PERFORMANCE_BUDGET_v180.md`
- `PERFORMANCE_MONITORING.md`
- `PERFORMANCE_MONITORING_IMPROVEMENT_v180.md`
- `PERFORMANCE_MONITORING_STRATEGY_v180.md`
- `PERFORMANCE_OPTIMIZATION.md`
- `PERFORMANCE_REPORT.md`
- `PERMISSIONS.md`
- `PERMISSION_MIGRATION_GUIDE.md`
- `PORTFOLIO_OPTIMIZATION_REPORT.md`
- `PROJECT_SUMMARY.md`
- `PROMOTION_MATERIALS_v140.md`
- `PWA_ISSUES_20260408.md`
- `QUALITY-GATES.md`
- `QUICKSTART.md`
- `QUICKSTART_V150.md`
- `R132-OPS-QUICKREF-20261210.md`
- `RBAC_CHANGELOG.md`
- `RBAC_IMPLEMENTATION.md`
- `RBAC_QUICK_REFERENCE.md`
- `RCA_ARCHITECTURE.md`
- `REACT_COMPILER_BEST_PRACTICES.md`
- `REACT_COMPILER_FEASIBILITY_ANALYSIS.md`
- `REACT_COMPILER_IMPLEMENTATION_PLAN.md`
- `REACT_COMPILER_INTEGRATION.md`
- `README.md`
- `REDIS_CLIENT.md`
- `RELEASE_NOTES_v1.0.9.md`
- `RELEASE_NOTES_v1.1.0.md`
- `REQUEST_SIZE_LIMIT.md`
- `RESPONSIVE_IMPLEMENTATION_GUIDE.md`
- `RESPONSIVE_OPTIMIZATION_REPORT.md`
- `RESPONSIVE_OPTIMIZATION_REPORT_DRAFT.md`
- `REST-API.md`
- `ROADMAP.md`
- `ROADMAP_v191.md`
- `ROLLBACK_v190_NEW_TABLES.md`
- `SEARCH-ENHANCEMENT.md`
- `SECURITY-AUDIT-REPORT.md`
- `SECURITY-FIX.md`
- `SECURITY_AUDIT_REPORT.md`
- `SECURITY_AUDIT_v180.md`
- `SEO-OPTIMIZATION.md`
- `SERVERS.md`
- `SIDEBAR.md`
- `SSH-SETUP.md`
- `SSH-TROUBLESHOOTING.md`
- `STATE_MANAGEMENT_ANALYSIS-summary.md`
- `STATE_MANAGEMENT_MIGRATION.md`
- `SUBAGENTS.md`
- `TASK_SUMMARY_DB_OPTIMIZATION.md`
- `TEAM-MEETING.md`
- `TECH-DEBT-ASSESSMENT.md`
- `TECH_DEBT.md`
- `TECH_DEBT_ASSESSMENT_v180.md`
- `TECH_DEBT_v191.md`
- `TELEGRAM-BOT.md`
- `TESTING.md`
- `TESTING_COMMANDS.md`
- `TEST_ANALYSIS_REPORT.md`
- `TEST_COVERAGE_REPORT.md`
- `TEST_STRATEGY.md`
- `THEME_PERSISTENCE_IMPLEMENTATION.md`
- `TODO-REFACTORING.md`
- `TURBOPACK_DEPLOYMENT.md`
- `TURBOPACK_PRODUCTION_ASSESSMENT.md`
- `TURBOPACK_PRODUCTION_DEPLOYMENT.md`
- `TYPE_ERROR_REMEDIATION_PLAYBOOK.md`
- `TYPE_SCRIPT_ISSUES.md`
- `UI-REVIEW-2026-03-07.md`
- `UI_AUDIT_SUMMARY_v150.md`
- `UI_CONSISTENCY_GUIDE.md`
- `UI_CONSISTENCY_OPTIMIZATION_v150.md`
- `UI_CONSISTENCY_QUICKREF.md`
- `UI_MEMO_FIX_20260329.md`
- `UI_QUALITY_AUDIT_v140.md`
- `UI_REVIEW.md`
- `UI_UX_EVALUATION_REPORT.md`
- `USER_GUIDE.md`
- `UTILS_API.md`
- `V140_RELEASE_UPDATE_SUMMARY.md`
- `VERIFICATION_REPORT.md`
- `VISUAL_WORKFLOW_IMPLEMENTATION_ROADMAP.md`
- `WEBSOCKET.md`
- `WEBSOCKET_MONITOR_TEST_REPORT.md`
- `WEBSOCKET_TESTING_GUIDE.md`
- `WEBSOCKET_UI_INTEGRATION.md`
- `WEB_VITALS_IMPLEMENTATION_SUMMARY.md`
- `WEB_VITALS_OPTIMIZATION.md`
- `WHATS_NEW_v1.4.0.md`
- `WORK_AUDIT_2026-12-14.md`
- `XLSX_VULNERABILITY_ASSESSMENT.md`
- `agent-market-analysis.md`
- `ai-agent-report-2026.md`
- `ai-agent-strategy.md`
- `api-optimization-analysis.md`
- `api-optimization-final-report.md`
- `api-optimization-summary.md`
- `api-validation.md`
- `architecture-fix-plan.md`
- `architecture-phase1-progress.md`
- `architecture-review.md`
- `audit-2026-12-12-code-optimization.md`
- `audit-2026-12-12-doc-check.md`
- `audit-T642-workspace-health.md`
- `audit-T643-test-gaps.md`
- `audit-api-openapi-diff-20261210.md`
- `automation-engine-guide-20261214.md`
- `backup-dr-plan.md`
- `bug-report-2026-12-11.md`
- `ci-cd.md`
- `cicd-optimization.md`
- `cicd-pipeline.md`
- `cleanup-decision-2026-12-12.md`
- `cloudflare-setup.md`
- `code-quality-analysis.md`
- `collaboration-graph-design.md`
- `content-publishing-workflow.md`
- `content-strategy.md`
- `cost-analysis.md`
- `cost-optimization-implementation.md`
- `demo-pages-copywriting.md`
- `dependency-audit.md`
- `deployment.md`
- `deps-upgrade-plan-2026-05-08.md`
- `design-system.md`
- `dev-task-20261209-bugs-docs.md`
- `dev-task-20261209-opt.md`
- `dev-task-20261209-tests.md`
- `dev-task-20261213-R199-T985-986-987.md`
- `dev-task-20261213-R200-T988-991.md`
- `dev-task-20261213-R201-T992.md`
- `dev-task-20261213-R204-T993-995.md`
- `dev-task-20261213-R205-T996-999.md`
- `dev-task-20261213-R206-T1012-1016.md`
- `dev-task-20261213-T969-code-optimization.md`
- `dev-task-20261213-T970-tests.md`
- `dev-task-20261213-T971-docs.md`
- `dev-task-20261214-R207-T1017-1019.md`
- `dev-task-20261214-R208-T1020-1023.md`
- `dev-task-20261214-R209-T1026-1028.md`
- `dev-task-20261214-R235-audit.md`
- `dev-task-20261214-bugfix-proposal.md`
- `dev-task-report-2026-12-11.md`
- `development-priority-matrix.md`
- `disaster-recovery-plan.md`
- `dockerfile-check-0512.md`
- `e2e-test-plan.md`
- `enterprise-reporting-design.md`
- `eslint-perf-r5.md`
- `feature-roadmap.md`
- `future-roadmap.md`
- `git-workflow-2026-05-08.md`
- `history-env-audit-2026-12-12.md`
- `i18n-fix-report-final.md`
- `i18n-fix-report.md`
- `i18n-implementation-plan.md`
- `lib-cleanup-execution-report.md`
- `lib-refactoring-plan.md`
- `mcp-server-architecture.md`
- `microservice-design.md`
- `middleware-migration.md`
- `mobile-responsive-spec.md`
- `monitoring-plan.md`
- `multi-agent-collab-improvement.md`
- `optimization-audit-2026-12-11.md`
- `performance-analysis-0512.md`
- `performance-analysis-2026-05-08.md`
- `performance-analysis.md`
- `performance-optimization.md`
- `permission-context-migration-report.md`
- `permission-context-migration.md`
- `phase2-part1-completion-report.md`
- `phase2-part1-final-summary.md`
- `portfolio-architecture.md`
- `rate-limiting-completion-report.md`
- `rate-limiting-implementation-report.md`
- `redis-cache-plan.md`
- `root-cause-analysis-test-design.md`
- `sales-analysis-2026-q2.md`
- `security-audit-0512.md`
- `security-audit-2026-05-08.md`
- `security-audit.md`
- `seo-audit-0512.md`
- `seo-marketing-strategy.md`
- `social-media-accounts.md`
- `social-media-posts-v140.md`
- `state-management-analysis-detailed.md`
- `tech-debt-assessment.md`
- `tech-debt-cleanup-report.md`
- `tech-evolution.md`
- `test-coverage-analysis-2026-05-08.md`
- `test-health-review-2026-12-12.md`
- `trace-manager-design.md`
- `turbopack-deployment.md`
- `typescript-strict-mode-report.md`
- `ui-components.md`
- `unified-error-handling-guide.md`
- `ux-analysis.md`
- `v1.3.0-PLAN.md`
- `v1.3.0-PLANNING.md`
- `v1.5.0-ARCHITECTURE.md`
- `v1.5.0-technical-feasibility-report.md`
- `v110_AI_ENHANCEMENT_SUMMARY.md`
- `v110_QUICK_REFERENCE.md`
- `v120_ROADMAP.md`
- `v150-budget-analysis.md`
- `v150-openapi.yaml`
- `v150-testing-strategy.md`
- `v170_IMPLEMENTATION_PLAN.md`
- `v170_api_docs_plan.md`
- `v170_architecture.md`
- `v170_deployment_plan.md`
- `v170_implementation_plan.md`
- `v170_market_analysis.md`
- `v170_ui_consistency_plan.md`
- `v181_PLAN.md`
- `visual-workflow-orchestrator-design.md`
- `voice-meeting-spec.md`
- `websocket-implementation-summary.md`
- `websocket-integration.md`
- `websocket-status.md`
- `workflow-advanced-nodes-implementation-summary.md`
- `workflow-advanced-nodes.md`
- `zustand-migration-phase2-plan.md`
- `zustand-stores-usage.md`
- `同步规范-多副本.md`
- `技术栈升级建议报告.md`

#### 子目录

- **`adr/`** — 架构决策记录 — 10 篇
  - `adr/0001-use-zustand-for-state-management.md`
  - `adr/0002-use-socket.io-for-websocket.md`
  - `adr/0003-use-redis-for-caching.md`
  - `adr/0004-use-typescript-strict-mode.md`
  - `adr/0005-use-vitest-for-testing.md`
  - `adr/0006-agent-scheduler-architecture.md`
  - `adr/0007-performance-monitoring-architecture.md`
  - `adr/0008-websocket-room-system-design.md`
  - `adr/0009-react-compiler-adoption-strategy.md`
  - `adr/README.md`
- **`agents-scheduler/`** — 🤖 Agents-Scheduler 域 — 1 篇
  - `agents-scheduler/README.md`
- **`api/`** — API 契约与说明 — 8 篇
  - `api/API-DOCUMENTATION.md`
  - `api/README.md`
  - `api/UNIFIED_RESPONSE_FORMAT.md`
  - `api/agent-scheduler.md`
  - `api/openapi.yaml`
  - `api/ratings.md`
  - `api/search.md`
  - `api/websocket.md`
- **`backup/`** — 💾 Backup 域 — 1 篇
  - `backup/README.md`
- **`components/`** — 组件库相关文档 — 5 篇
  - `components/README.md`
  - `components/errors.md`
  - `components/monitoring.md`
  - `components/permissions.md`
  - `components/workflow.md`
- **`dev/`** — 开发过程记录 — 1 篇
  - `dev/DEV_TASK_R87.md`
- **`dev-tasks/`** — 开发任务拆解 — 3 篇
  - `dev-tasks/2026-12-09-task1-code-optimization.md`
  - `dev-tasks/2026-12-09-task2-new-feature.md`
  - `dev-tasks/2026-12-09-task3-tests-and-docs.md`
- **`developer/`** — 开发者指南 — 3 篇
  - `developer/AGENT_SCHEDULER_GUIDE.md`
  - `developer/PERFORMANCE_MONITORING.md`
  - `developer/WEBSOCKET_ROOMS_GUIDE.md`
- **`dispatch/`** — 17 篇
  - `dispatch/T-DISPATCH-10-todo-scan-report.md`
  - `dispatch/T-DISPATCH-12-env-hygiene-report.md`
  - `dispatch/T-DISPATCH-13-docs-consistency-report.md`
  - `dispatch/T-DISPATCH-14-package-scripts-report.md`
  - `dispatch/T-DISPATCH-15-test-inventory-report.md`
  - `dispatch/T-DISPATCH-16-git-status-report.md`
  - `dispatch/T-DISPATCH-17-sync-status-report.md`
  - `dispatch/T-DISPATCH-18-code-health-report.md`
  - `dispatch/T-DISPATCH-19-docs-consistency-report.md`
  - `dispatch/T-DISPATCH-20-build-check-report.md`
  - `dispatch/T-DISPATCH-21-test-baseline-report.md`
  - `dispatch/T-DISPATCH-22-ci-gate-fix-report.md`
  - `dispatch/T-DISPATCH-5-backend-test-report.md`
  - `dispatch/T-DISPATCH-6-frontend-check-report.md`
  - `dispatch/T-DISPATCH-7-docs-index-report.md`
  - `dispatch/T-DISPATCH-8-security-sync-report.md`
  - `dispatch/T-DISPATCH-9-git-status-report.md`
- **`lib/`** — 库级设计说明 — 2 篇
  - `lib/agent-scheduler/dashboard/README.md`
  - `lib/websocket-monitoring.md`
- **`performance/`** — 性能与缓存设计 — 1 篇
  - `performance/caching-design.md`
- **`process/`** — 流水线过程记录（逐任务流水账，按目录索引） — 218 篇
  - 过程/报告流水账，按文件名与日期索引，不逐条展开（共 218 个文件）
- **`realtime-collab/`** — 实时协作域 — 2 篇
  - `realtime-collab/ARCHITECTURE.md`
  - `realtime-collab/PROTOCOL.md`
- **`releases/`** — 版本发布说明 — 2 篇
  - `releases/changelog-and-readme-update-20260402.md`
  - `releases/v1.7.0-promotion.md`
- **`reports/`** — 审查/审计报告归档 — 629 篇
  - 过程/报告流水账，按文件名与日期索引，不逐条展开（共 629 个文件）
- **`search/`** — 🔍 Search 域 — 1 篇
  - `search/README.md`
- **`v1.7.0/`** — v1.7.0 版本文档 — 8 篇
  - `v1.7.0/EXECUTIVE_SUMMARY.md`
  - `v1.7.0/WORKFLOW_ORCHESTRATOR_README.md`
  - `v1.7.0/alerting-channels-plan.md`
  - `v1.7.0/cost-analysis-v170.md`
  - `v1.7.0/multi-agent-enhancement-plan.md`
  - `v1.7.0/testing-strategy-v170.md`
  - `v1.7.0/visual-workflow-architecture-diagram.md`
  - `v1.7.0/visual-workflow-orchestrator-design.md`
- **`v1.8.0/`** — v1.8.0 版本文档 — 11 篇
  - `v1.8.0/AGENT_LEARNING_OPTIMIZATION_v180.md`
  - `v1.8.0/AI_INTEGRATION_v180.md`
  - `v1.8.0/ARCHITECTURE_UPGRADE_v180.md`
  - `v1.8.0/DATABASE_MIGRATION_v180.md`
  - `v1.8.0/README.md`
  - `v1.8.0/TECH_DEBT_PRIORITY_v180.md`
  - `v1.8.0/TESTING_STRATEGY_v180.md`
  - `v1.8.0/architecture-upgrade-design.md`
  - `v1.8.0/data-flow-diagram.md`
  - `v1.8.0/v180-files-to-modify.md`
  - `v1.8.0/v180-tech-debt-cleanup-report.md`
- **`workflow/`** — ⚙️ Workflow 域 — 1 篇
  - `workflow/README.md`

<!-- AUTO-DOCS-INDEX:END -->

```

---

## 🆕 最新更新

### 未发布 / R160–R168 质量收口（2026-12-10 ~ 2026-12-11）📋

> 版本口径：根 `package.json` = **v1.14.4**（唯一事实源）。本节内容尚未 bump 版本号。
> 详细条目见根目录 `README.md` 的「🛡️ R160–R168 质量收口摘要」章节及「R169 补充」小节、`CHANGELOG.md` 的 `[未发布] / 2026-12-11` 段落与 `docs/QUALITY-GATES.md`。

- **类型检查** — `npx tsc --noEmit` → **0 错误**（R164 起 32 → 23 → 4 → 0）。
- **循环依赖** — `npx madge --circular --extensions ts,tsx --ts-config ./tsconfig.json src/` → **无环**（2579 文件）；拆 export / monitoring-alert / workflow / db 4 处环，并修正 madge 漏解析 `@/` 别名（跳过 415 文件）的口径问题。
- **测试** — R160–R168 累计补测 2000+ 例；零直测清单方法论（import 图谱扫描，口径与数量以 README「R160–R168 质量收口摘要」第 3 节为准，测试文件持续增加、不在此硬编码易过期的总数）。
- **构建门禁** — bundle 门禁区分急加载（250KB）与懒加载（2MB 病态上限）；`packageManager` 钉死 `pnpm@10.32.1`；overrides 消除 minimatch/glob ReDoS 告警。
- **安全** — 真实 env 脱库、API 路由 Bearer 鉴权门控、CSRF 哈希恒定时间比较、XSS/表达式注入修复、RBAC/IDOR 加固。
- **文档** — 版本口径统一（README / CHANGELOG / docs/INDEX）；新增 `src/lib/utils/` 重复实现盘点（仅盘点，未改代码）。

#### R169 增量（2026-12-11）

- **代码规范门禁** — `npx eslint src` 基线 **47 problems（0 errors / 47 warnings，18 文件）** → R169-A **实测终值 errors = 0、warnings = 1**（仅剩示例文件 `api-route-examples.ts` 的 `@ts-nocheck`，逐项以 `./reports/T895_报告.md` 为准）；含 `UserSettingsPage.tsx` 的 `window.location` 直跳真缺陷改 `useRouter().push()`。
- **utils 去重第一批（零行为变化）** — `formatBytes` 私有副本统一到 `formatFileSize`、`groupBy` 回 `utils/array`、`uniqueBy` 在 `utils/array` 新增——已落地，逐项结论以 `./reports/T895_报告.md` 为准。
- **测试** — R169-B 为 6 个生产面零直测大文件补直测 **167 例**（详见 `./reports/T896_报告.md`）；零直测清单口径收紧为 v2（零直测 + ≥120 行），原记 955 已由 T898 复核作废、基数更正为 **56（生产面 40）**，与 R168 三档口径不可直接比较。
- **门禁手册** — 新增 [`QUALITY-GATES.md`](./QUALITY-GATES.md)：tsc / madge（必带 `--ts-config`）/ eslint / vitest / bundle size 五道门禁的运行口径与假阳性说明。

#### R170–R171 增量（2026-12-12）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump 版本号。
> 详细条目见根目录 `README.md` 的「🛡️ R170–R171 质量收口摘要（2026-12-11 ~ 2026-12-12）」章节、`CHANGELOG.md` 的 `[未发布] / 2026-12-12` 段落与 `docs/QUALITY-GATES.md` 的「零直测收敛口径 v3」小节。

- **红灯归零** — `src/lib/utils-core.test.ts` 的过期断言（`statusCode` 断言 `undefined` → 实为 `500`）已对齐 `UnifiedAppError` 推导链；`npx vitest run src/lib/utils-core.test.ts` → **70 passed / 0 failed**。
- **错误体系收敛** — `createAppError` / `formatErrorMessage` / `getUserFriendlyMessage` 收敛到 `@/lib/error/core/error-factory` 唯一事实源；`isNetworkError` / `getErrorCode` **同名不同义、保留不合并**（已加交叉 JSDoc 标注）。
- **lint 现状** — `npx eslint src` → **0 errors / 1 warning**（唯一残留为示例文件 `api-route-examples.ts` 的 `@ts-nocheck`，与 R169 终值一致）。
- **零直测清单 v3（当日实测）** — `S`=1268、`T∩S`=1103、`Z`=144、`Z∩活`=38、**`Z∩≥120行`=39**、**`Z∩活∩≥120行`=15**；历史数字（`186/39/20`、`56`、`955`）口径不同，**不可直接比较**，排期基线只用 v3 数字。
- **文档** — README 新增「🛡️ R170–R171 质量收口摘要」章节与「版本历史」新行；CHANGELOG 新增 `[未发布] / 2026-12-12` 段落；本文件「最后更新 / 审查日期」与「🆕 最新更新」同步至 2026-12-12。

#### R172–R173 增量（2026-12-12，文档巡检补记）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。事实来源：`git log`（`f33f3dca6c`/`ec9adad4d4`/`873555612f`/`deb9a693ac`/`16be20ee07`/`62e5b7d036`/`e0e58caec7`）与报告 `T906`、`T908`–`./reports/T913_报告.md`。
> 详细条目见根目录 `README.md` 的「R172–R173 增量」小节与 `CHANGELOG.md` 的 `[未发布] / 2026-12-12（R172–R173）` 段落。

- **zod v4（R172-A/R173-A）** — `z.nativeEnum→z.enum`、`z.string().datetime()→z.iso.datetime()`、`z.string().email()→z.email()`，生产 8 处 + 测试 3 处，新旧同输入对比 DIFF=0（`T906`/`T910`）。
- **env 可配置（R172-D/`T909`）** — `SCHEDULER_TEST_PORT`（缺省 3002）、`CORS_DEV_ORIGINS`，非法/缺省回退原行为。
- **Bug 修复** — export 千分位格式化 NaN、filter-parser OR 求值顺序（`deb9a693ac`）；时间单位常量化（`873555612f`）。
- **测试** — T908 补 110 例、T912 补 76 例；测试类型收敛 `tsconfig.test.json` 官方计数 783→681，后续投影约 654 为**非官方复计**（`T911` 怪癖#1），引用时须注明。

#### 文档巡检补记（2026-12-12，任务3）

> 范围：根 `README.md` 文档导航、快速开始、仓库结构/子项目、常用命令、监控/部署章节，以及本文件手工条目与自动区块是否与当前磁盘结构一致。完整差异见 `reports/docs-update-20261212.md`（仓库根 `reports/`，不在 `docs/` 自动清单内）。
> 版本口径复核：根 `package.json` = **1.14.4**，与 README 徽章/CHANGELOG/本文件一致，未 bump。

- **已修正** — `node scripts/gen-docs-index.mjs --write` 消除自动区块漂移：docs 文档计数 736 → **737**（`.md/.yaml`，其中 `docs/reports/` 146 → 147 篇），随后 `--check` 通过；README 文末重复 2 次的页脚残片（无链接前缀的 `github.com/.../fork)` 与重复署名块）已删除，只保留首个完整页脚。
- **已核对一致** — README 文档导航链接目标（`ARCHITECTURE_QUICK_REF.md`、`docs/DEPLOYMENT*.md`、`docs/ci-cd.md`、`docs/api/openapi.yaml`、`monitoring/README.md`、`prisma/README.md`、`docs/QUALITY-GATES.md` 等）均存在；Node 22 / npm 为主仓标准、pnpm 仅子项目、双锁并存、子项目与 `prisma/`（未装 prisma）、监控端点路径等口径与当前结构一致，未发现需改的过期路径/命令（历史版本章节为数据的快照叙述，按 README 自述以「快速开始」节为准，不做回写）。
- **未改动** — 未修改任何代码；工作区既有 `src/lib/plugins/*` 等他方在制品未触碰；未执行任何破坏性 git 操作。

#### R183–R185-C 增量（2026-12-12，R185-C 文档索引审计补记）

> 事实来源：`git log`（`ab8c0edbdd`/`6806b025d0` R183-D；`2679b458cc`/`4661546cff`/`8ea78fd6c4` R184-A/B/C；`f13bf0fea6` R185-A；`746b60ac7c` R185-B）与根 `reports/R183-D-*.md`、`reports/R184-A/B/C-*.md`、`docs/reports/R185-A/B-*.md`。完整审计见 [`docs/reports/R185-C-docs-index-audit.md`](./reports/R185-C-docs-index-audit.md)。

- **R183** — 仅 **R183-D 安全审计** 入库（根 `reports/R183-D-security-audit.md`，`ab8c0edbdd` 归档 + `6806b025d0` 脱敏复核补记）；全仓（含 git 历史）无 R183-A/B/C 文件，是否从未派单/未提交待主代理确认，本轮不补造。
- **R184** — **A/B/C 三篇齐全**，均在根 `reports/`：R184-A 依赖/TODO 审计、B API 路由审计、C a11y 审计；后续修复提交（`a11a4f6d2c`/`69cfc73311`/`1e6f76d2e0`/`449faa50af`/`f05a842a4b`）均有回写补记，命名 `R184-<字母>-<主题>.md` 一致。
- **登记缺口已修（R185-C）** — 此前 `docs/INDEX.md` 与根 `README.md` 对 R183/R184 **零条目**（仅自动清单按目录计数覆盖 `docs/reports/`，根 `reports/` 不在自动清单范围内）。本轮在「📊 报告（归档）」节补登记 R183-D 与 R184-A/B/C（链接至根 `reports/`）+ R185-A/B/C，并刷新自动区块（737 → **740**，`docs/reports/` 147 → 150 篇，含 R185-A/B/C 三篇）。
- **链接/脚本复核通过** — `docs/INDEX.md` Markdown 链接 202 条、根 `README.md` 80 条（含 19 条外链/锚点），本地链接失效 **0**；README 快速开始命令与三处 `package.json` scripts 逐项核对，均为已声明的子目录上下文（非根脚本），不构成不符项（仅 `README.md:1604` 前端节内 `npm run test` 与 pnpm 口径略不一致，属建议项，未改）。

#### R186–R195 增量（2026-12-12，开发巡检补记）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。事实来源：`git log`（R186 `4cebb7ac82`/`5e2dfdf339`/`746a6bbcf9`/`73cbc838e9`；R187 `a62108e911`/`24374d6e9a`/`3b2579d552`；R188 `1d84f7dd65`/`9744b76734`/`6064b96e10`/`2af65dbb9f`；R189 `771c975f52`/`12537dd599`/`f67a087f64`；R192–R195 `8bd8d7e35d`/`9e84421709`/`c1d654142e`/`422fc64fe0`/`df10cf0a74`；根 lint `db5fdc4816`）与报告 `docs/reports/R186-A-*.md`、`R186-B-*.md`、`R186-C-*.md`、`./reports/R186-D-repo-governance.md`、`R187-B/C/D-*.md`。详细条目见根 `README.md`「R186–R195 增量」小节。
> 巡检实测：`node scripts/gen-docs-index.mjs --check` 通过；根 `package.json` = 1.14.4 与 README/CHANGELOG/本文件一致；schema/结构章节（快速开始、仓库结构、常用命令、监控/部署）与当前磁盘结构一致，未做重写。

- **R186** — bundle 门禁与图片优化复核、standalone 排除 env、移除未用 lodash 直依赖、gitignore 敏感文件加固。
- **R187** — sleep 第一批统一转发 `utils/async`；陈旧分支仅治理**提案**（不执行删除）；报告分 5 批迁入 `docs/reports/`（唯一归档目录），索引计数刷新至含 R187-C 报告（`9bc0ce34ae`）。
- **R188** — PWA manifest 图标/`theme_color` 对齐、health HEAD 空 body、前端显式 `eslint@10.1.0`、移动端禁用项真禁用与 44px 触控。
- **R189** — 图片 `loading=lazy`/`decoding=async`/`sizes`、workflow-service `SERVICE_API_KEY` 常量时间比较与统一 JSON 错误响应（不泄露堆栈）。
- **R192–R195 与根 lint** — standalone 追踪/清理续修、gitignore 规则锚定仓库根、middleware barrel 补导出与示例去 `ts-nocheck`、retry 上限只认 `options.maxRetries`；根 lint 脚本收敛为 `eslint src`。
- **口径已统一（2026-12-12 收口复测）** — `.github/workflows/*.yml` 实测 **9 个**（`backend-ci`、`ci`、`performance-audit`、`preview`、`security-scan-daily`、`security`、`tests`、`v191-e2e-tests`、`version-check`；另含 `README.md`、`tsconfig.src-test.json`、`tsconfig.src-test.tsbuildinfo` 辅助文件不计）。此前「10 个」系计数错误，已在 README 同步回正为 9。
- **R190–R191 补登记（2026-12-12）** — 日志脱敏保形与循环引用防崩（`45d8cab796`）、workflow-service 鉴权前移/Bearer 大小写不敏感/关 `X-Powered-By`/404·400 不泄露内部错误（`3d9764bd8b`）、API 500 响应不再回吐内部错误（`8f8846644b`）、`GET /api/database/optimize` 补 `withAdmin` 门控（`fc910d4161`）、前端图片懒加载扩至 9 文件（`5f21d5ede9`）、自适应阈值 Tukey IQR 栅栏 + NaN/Infinity 守卫（`118fbb81db`）、`.env.example` 订正 `DATABASE_URL`/`DATABASE_PATH` 为两套独立连接（`e7988996af`）、Node engines 统一 `>=22`（`1eb2343177`）。对应报告：[R191-A](./reports/R191-A-frontend-perf.md)、[R191-B](./reports/R191-B-api-auth.md)、[R191-C](./reports/R191-C-docs-config.md)、[R191-D](./reports/R191-D-error-test-health.md)。
- **R192 全量复测收口** — 根 Vitest 排除 Playwright 用例目录（`026a0dd2d3`）。

#### R196 增量（2026-12-12，文档补记口径）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。本节为**文档同步登记**，不新增功能口径。

- **CHANGELOG 补齐 R186–R195 手工段落** — `CHANGELOG.md` 此前手工段落停在 R172–R173，本轮新增 `[未发布] / 2026-12-12（R186–R195）` 段落，覆盖性能门禁、依赖卫生、分支治理、前端图片性能、API 鉴权门控、日志脱敏、workflow-service 加固、`utils` retry、middleware barrel、vitest 排除 Playwright 目录、anomaly-detection 自适应阈值等**已提交**内容（不编造未提交功能）。
- **README / 本文件口径同步** — 根 `README.md`「R186–R195 增量」小节补入 R190–R191 与 R192 全量复测收口条目，并新增「R196 增量」小节与「版本历史」新行 `未发布 / 2026-12-12 (R196-D)`；本文件「🆕 最新更新」同步登记 R196 补记口径。
- **报告** — 新增 [`docs/reports/R196-D-changelog-sync.md`](./reports/R196-D-changelog-sync.md)（补记清单 + 核对依据 commit）。
- **验证** — `node scripts/gen-docs-index.mjs --check` 通过（自动区块与磁盘现状一致）；根 `package.json` 的 `version` 仍为 **1.14.4**（未 bump）。

#### R197 增量（2026-12-13，搜索/鉴权、测试基础设施、监控生命周期、邀请邮件与前端告警）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。
> 本节登记 R197-A 至 R197-E 的**已提交**内容；集中补记报告见 [`docs/reports/R197-R198-docs-consolidation-20261213.md`](./reports/R197-R198-docs-consolidation-20261213.md)。

- **R197-A 搜索与邀请缺陷（`e7685d0ba9`/`14b3e3c81a`/`74ecced46e`）** — FTS 写后失效缓存并修正 `createIndex` 重建清理；`updateEntities` 改合并更新，避免更新单个实体清空其他实体；`inviteToTenant` 改查被邀请人邮箱，修复邀请恒失败。
- **R197-B 测试基础设施与覆盖（`7dc6aa751d`/`067a3a453c`/`fe1d1f6ff7`/`a8738c22ba`）** — 修复解析、导入、mock 与未声明依赖等问题，并订正 R196-E 基线归因；补齐 WebSocket、workflow-engine 与 utils 的错误、生命周期和边界覆盖。详见根 `reports/R197-B-test-infra-repair-20261213.md`。
- **内存轮询定时器泄漏修复（R197-C，`8fc0a3a475`）** — `performance.monitor.ts` 与 `optimized-performance-monitor.ts` 的 `observeMemory()` 中 `setInterval(checkMemory, 30000)` 句柄未保存，`destroy()` 清不掉 → destroy 后定时器仍存活；又因 `destroy()` 把 `isInitialized` 置回 `false`，destroy→init 必然叠加一个轮询。现保存为 `memoryCheckTimer` 字段并在 `destroy()` 中 `clearInterval` + 置 null；`beforeunload` 刷新回调改为保存引用（`batchFlushHandler`）并在 destroy 时解绑。
- **其它监控模块 destroy 未置 null** — `realtime-dashboard.ts`（`pushTimer`）、`alert-manager-enhanced.ts`（`notificationTimer`）、`enhanced-metrics-collector.ts`（`aggregationTimer`）统一在 `destroy()` 中置 null；`startPushTimer()` 启动前先清旧定时器。
- **R197-D 邀请邮件（`40b51036f3`）** — 邀请落库后发送邀请邮件；无 `RESEND_API_KEY` 时跳过，发送失败不回滚邀请，Token 不进入日志或响应。生产送达仍待注入密钥验收。
- **R197-E 前端性能告警（`30be74c72e`）** — Email/Slack/Webhook/Telegram/Dashboard 接通真实发送，统一超时与 HTML 转义，敏感配置不入日志；`Promise.allSettled` 隔离单通道失败；`MonitoringProvider` 桥接 `performance-alert` 到 Toast 并清理监听。外部通道仍须受控配置装配。
- **直测与门禁** — R197-C 新增 6 例假定时器直测，变异验证回退后全红；R197-E 的 `alerter.test.ts` 与 `MonitoringProvider.test.tsx` 合计 **69/69 通过**。R197-C 记录的 `tsc`/`eslint` 门禁为 0 错误，监控目录全量复跑的 3 条失败已验证为修复前既有失败。
- **报告** — [`docs/reports/R197-C-timer-lifecycle.md`](./reports/R197-C-timer-lifecycle.md)、[`docs/reports/R198-A-verify-R197-D-E.md`](./reports/R198-A-verify-R197-D-E.md)；CHANGELOG 的 R197 段已扩展为完整登记，根 `README.md` 已新增 R197 增量与版本历史行。

#### R198 增量（2026-12-13，utils 重构、retry 补测与 README 命令补齐）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。

- **R198-A 代码重构（`d9fca703bd`）** — 在 `src/lib/utils/object.ts` 提取 `isMergeableObject`，消除 `deepMerge` 重复判定；无独立报告。
- **R198-B retry 补测（`f335ddb301`）** — 新增 479 行分支测试，覆盖状态码、关键字、timeout、AbortSignal 与 RetryCache；无独立报告。
- **R198-C README 命令（`e3c4e054d8`）** — 补齐测试与构建分析脚本入口；后续巡检确认命令与三处 `package.json` scripts 对应存在，本地相对链接无失效。
- **集中登记报告** — [`docs/reports/R197-R198-docs-consolidation-20261213.md`](./reports/R197-R198-docs-consolidation-20261213.md) 汇总本轮核对依据、提交编号与仍待生产配置的事项。

#### R201 增量（2026-12-13，7zi-frontend 搜索/导入去假成功）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。

- **未实现端点改为 501** — `7zi-frontend/src/app/api/search/route.ts` 的 `GET /api/search` 不再返回硬编码示例结果，`7zi-frontend/src/app/api/data/import/route.ts` 的 `POST /api/data/import` 与导入历史不再模拟成功（含删除 500ms 模拟延迟）；未接真实索引/存储层前统一返回 501，参数校验仍优先 400。真实实现位于根项目 `src/app/api/search` 与 `src/app/api/data/import`。
- **搜索建议真实化** — `SUGGESTIONS` 改为调用 `@/lib/search/suggestions` 的 `getSuggestions`，不再拼凑固定后缀建议。
- **直测** — 两份路由直测更新后 **21/21 通过**；触及路由 `eslint` 0 错误，全仓 `tsc` 既有测试类型噪声与本轮无关。详见 `CHANGELOG.md` 的 R201 段。

#### R202 增量（2026-12-13，工作流编辑器与自动化动作去假成功）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。

- **模拟执行下线** — `useWorkflowExecution` 删除固定时长返回 `COMPLETED` 的模拟实现；真实节点执行器（`VisualWorkflowOrchestrator.executeNodeLogic` 仍为示例实现）未接通前，启动仅记录警告日志，不伪造执行状态。
- **自动化引擎依赖注入** — 新增 `AutomationEngineDependencies` 并由根门面/子项目 barrel 转发；未注入执行器、通知服务或未注册自定义处理器时对应动作明确失败，注入后以真实回执判定成败。
- **直测** — 前端自动化与 Hook 直测 **81/81**、根自动化直测 **43/43 通过**。详见 `CHANGELOG.md` 的 R202 段。

#### R203 增量（2026-12-13，节点执行器注入与执行历史未接线显式化）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。

- **节点执行注入** — `VisualWorkflowOrchestrator` 删除示例节点逻辑，新增 `NodeLogicExecutor` 与 `nodeExecutors`/`defaultNodeExecutor`（含 `registerNodeExecutor`）；未装配时节点失败且不返回示例成功。根树独立编排器实现未改动。
- **执行历史显式未接线** — `useRuleExecutionHistory` 返回 `isHistoryWired: false` 与 `historyError`，不再以空历史冒充已加载。
- **直测** — 编排器行为测试（含 mock 对齐）与 Hook 历史测试新增 4 例，相关套件合计 **99/99 通过**。详见 `CHANGELOG.md` 的 R203 段。

#### R204 增量（2026-12-13，统一分页迁移收尾与路由级契约补测，登记中）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。本段登记于 2026-12-13（T995），收口订正同日回填：三项报告均已落盘。

- **T993 代码迁移（已完成）** — 3 个裸数值解析路由（`multimodal/image`、`export/sync`、`import/preview`）已迁移到统一分页模块，`pagination.ts` 追加 `parseFloatParamStrict`（理由见报告 §5）；新增 3 个单测文件 69 例。报告：`reports/t993-remaining-numeric-parse-migration-20261213.md`。
- **T994 路由级契约测试（已完成）** — `src/app/api/__tests__/pagination-routes-contract.test.ts`（77 例）覆盖 8 个已迁移 GET 端点的恶意参数，无真实 NaN 泄漏；报告：`reports/t994-pagination-route-contract-tests-20261213.md`。
- **T995 台账与收口核对（已完成）** — 本段登记与未跟踪计数订正；报告：`reports/t995-r204-ledger-and-closeout-20261213.md`。
- **收口状态订正（2026-12-13，`git status --porcelain` 实证）** — T988 的 8 个路由改动与 8 个路由单测、T989 纯函数契约测试仍未提交（在制品，勿丢弃/覆盖）；T991 报告已入库（`7b50a6ad73`/`81e0d6bab2`），T990 报告文件存在于本地但被 `.gitignore` 的 `*secret*` 规则忽略、未纳入跟踪（详见 T995 报告）。自动清单未跟踪由 3 增至 4、总数 1080→1081（新增 R204 派单文件）；`dev-task-20261213-R199-T985-986-987.md`、`dev-task-20261213-R200-T988-991.md`、`dev-task-20261213-R201-T992.md` 三项经实证仍为「文件存在且未跟踪」，⚠️标记属实，仅总计数随 R204 文件加入而变化。T992 仍无报告（`reports/t992*` 不存在），其全仓预扫剩余清单待补；T993 已覆盖其预扫的 3 个真实残留点。

#### R205 增量（2026-12-13，数值解析守卫与枚举参数审计）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。

- **T996 语义复核（已完成，只读）** — 独立复核 T993 三处迁移等价性，确认任务单点名的三项重点通过；另记录 6 项漂移/报告表述出入，其中 3 项为未声明语义漂移，仅记录不修复。报告：`reports/t996-t993-semantics-recheck-20261213.md`。
- **T997 数值解析守卫（已完成，新增脚本）** — 新增 `scripts/check-numeric-parse.mjs` 与 16 例单测；实跑扫描 132 个路由文件，无未豁免命中，退出码 0。报告：`reports/t997-numeric-parse-guard-20261213.md`。
- **T998 枚举参数审计（已完成，只读）** — 盘点名单外枚举/排序参数新发现 11 项（P0×2、P1×5、P2×4），未改业务代码。报告：`reports/t998-query-param-enum-audit-20261213.md`。
- **T999 枚举守卫设计（待回填）** — 设计稿与原型尚无落盘产物，不预写完成状态。

#### R206–R266 增量（2026-12-14 ~ 2026-12-15，R267-C 补登）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。本段依据 `git log`（2026-12-13 ~ 2026-12-15，最新至 R266 `f6b01a330d`）与 `docs/reports/` 已归档报告补登；R206–R219 提交未逐轮编号，按区间概述，不臆造逐轮数字。详细条目见根 `README.md`「R206–R266 增量补登」小节与 `CHANGELOG.md` 的 `[未发布] / 2026-12-15（R206–R266 补登）` 段。

- **R206–R245（2026-12-14，区间概述）** — 前端各分片按 HEAD 基线对照收口、T1111–T1126 零覆盖补测批次、测试类型债分批收口（R226–R232 等）、R233 后端格式化复绿、R234 CSV 导入修复、R235 文档门禁与自动清单刷新、R241 PricingCard 入库、R243 忽略规则、R244/R245 INDEX 计数与顶层目录登记表补全。
- **R246–R266（2026-12-14 ~ 2026-12-15）** — botmem 指针处置（R246）、ESLint 缓存（R247）、凭据轮换清单（R250）、R251–R256 存量失败与真实缺陷续修、R257–R258 权限对齐（34 例孤儿规格消除）、R259–R264 测试存量定性解封、R265-A errors 双份收敛 shim 与 R265-B skip-worktree 表述对齐、R266 只读审计（rooms 定性、CORS 定级、CSRF 误报）。
- **手工计数刷新（R267-C，2026-12-15 重扫；R278 复核订正）** — 根目录 `*.md` 磁盘 556 篇、跟踪 504 篇（根层）；根 `reports/` tracked 337 个（其中 `.md/.yaml` 333 个）；`docs/` 已跟踪 1093 篇、磁盘 1094 篇（`.md/.yaml`，自动清单口径见脚本）。头部「最后更新/审查日期」与文末「最后审查」已统一为 2026-12-15。（R278 订正：R267-C 原记 550/500、322/318，与 2026-12-15 实测不符，已按实测刷新。）

#### R267–R275 增量（2026-12-15，`@ts-nocheck` 分片摘除收官、契约对齐与生产 CORS 加固，R278 补登）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump。本段依据 `git log`（2026-12-15，区间 `702f884ee4` ~ `f31651f3a2`）与 `reports/r267`–`r273` 已归档报告及 R275 提交 diff 补登；文件数/例数均取自提交 diff 与报告实测值，不臆造。R206–R266 段见上方 R267-C 补登条目。

- **R267-D 试点与分片门禁** — 4 个搜索组件测试摘除整文件 `@ts-nocheck`；新增 `scripts/type-check-tests.mjs`（378 行）分片类型检查脚本入库，并确立「本机全量 `tsc -p tsconfig.test.json` 不可行（OOM/超时）」的分片约束。
- **R268 组件契约对齐 + 第二批摘除** — 9 个组件测试的 mock 载荷与断言对齐真实实现契约（`reports/r268-a-components-alignment.md`）；`search`/`utils`/`cache`/`permissions` 27 个测试文件摘除 `@ts-nocheck`。
- **R269 websocket + permissions 摘除与前端 flaky** — 实测整文件 `@ts-nocheck` 测试为 **14 个**（websocket 7 + permissions 7；任务书「17」含 10 个生产文件里的注释文本命中，属误报）；另修复 auth 续期竞态与分组排序两例时序 flaky。
- **R270 OT 桩透传与 API 集成契约** — `src/test/vi-mocks.ts` 协作桩改 `importOriginal` 透传真实 OT 实现（基线 19 failed → 15 failed）；`7zi-frontend/tests/api-integration` 五件套同片收口 **176/176 通过**。
- **R271 websocket 归零 + middleware 摘除 + 幽灵重连守卫** — websocket 剩余 15 例按已锁生产契约对齐（三文件 96/96，全量护栏 31 文件 / 1192 例 **0 failed**）；middleware 6 个测试摘除（类型错误 88 → 0，vitest 201 passed）；`PerformanceDashboard` 幽灵重连守卫。
- **R272 realtime / app-api / lib-agents 三片摘除** — 合计 45 个测试文件摘除整文件 `@ts-nocheck`，分片类型检查均 **pass / 0 错误**。
- **R273 monitoring / websocket / plugins 摘除与生产真修复** — monitoring 35 个测试文件摘除整文件 `@ts-nocheck`；websocket + rate-limit 摘除 3 个 `@ts-nocheck` + 24 处遗留行级 `@ts-expect-error`（含 compression 缺失 `logger` 导入的真实运行期 bug 修复）；`src/lib/plugins` 4 个生产文件类型收窄 + `src/lib/api`/`src/lib/prefetch` 2 个测试文件摘除（提交 diff 实测 6 个 `src/` 文件）；主 `tsc --noEmit` **0 错误**、`tsconfig.tests.json` **0 错误**（按 R273-C 报告实测值）。⚠️ R273-C 报告自述的其余 38 个测试文件截至 HEAD `4941ca0df0` 尚未入库（工作区在制品）。
- **R275 生产 CORS 禁止回退通配 origin（`f31651f3a2`）** — `src/middleware/cors.ts` 生产环境剔除通配 origin `*`、`credentials: true` 时绝不输出 `*`；`src/lib/middleware/cors.ts` 生产路径回退到显式白名单 `ALLOWED_ORIGINS`；开发通配策略保留并加显式「仅限开发」注释；补测试覆盖「生产 + credentials 不得返回 `*`」（`src/lib/middleware/__tests__/cors.test.ts` 38 个用例）。本轮尚无归档报告（`reports/` 下无 `r274`/`r275` 文件），结论以提交 diff 为准。
- **摘除总量与残留（按提交 diff 实测）** — R267-D ~ R273-C 合计删除整文件 `@ts-nocheck` 指令行 **118 处**、遗留行级 `@ts-expect-error` **40 处**；按 HEAD（`4941ca0df0`）实测 `src/**/*.test.ts(x)` 仍带整文件 `@ts-nocheck` 者 **32 个**（含 R273-C 因暴露真实类型错误而主动恢复标记者），另 `src/lib/plugins/PluginLoader.ts`（2 处）与 `src/lib/plugins/PluginManager.ts`（1 处）保留行级 `@ts-expect-error` 历史残留待真修复，详见 `reports/r273-deferred-ts-nocheck.md`。
- **手工计数刷新（R278，2026-12-15 重扫）** — 根目录 `*.md` 磁盘 **556** 篇、跟踪 **504** 篇（根层）；根 `reports/` tracked **337** 个（其中 `.md/.yaml` **333** 个）；`docs/` 已跟踪 **1093** 篇、磁盘 **1094** 篇（`.md/.yaml`；磁盘多出的 1 篇为未跟踪的 `docs/DEV_TASK_LOG_20261212.md`，以 `scripts/gen-docs-index.mjs` 自动清单口径为准）。头部「最后更新/审查日期」与文末「最后审查」已统一为 2026-12-15。

#### 2026-12-13 本轮任务台账框架（T969 / T970 / T971）

> 本节为任务台账补记（登记框架，不臆造各任务标题、报告路径或完成状态；各任务结论以其独立报告/提交为准，待主代理回填）。版本口径不变：根 `package.json` = **v1.14.4**，仍未 bump。

- **T969 代码优化** — 静态扫描与低风险落地：`.gitignore` 追加 `state/scheduler-state-*.md` 与 `cron-reports/` 两条窄规则；归档脚本 `scripts/archive/fix-unused-imports.js` 仅在本地加 `@deprecated` 注释（整目录被忽略、未入库）。报告见 [`docs/dev-task-20261213-T969-code-optimization.md`](./dev-task-20261213-T969-code-optimization.md)。
- **T970 测试编写** — 新增 `scripts/env-scan-catalog.test.mjs`（14 例）覆盖此前零单测的 `scripts/env-scan.mjs` 与 `scripts/env-catalog.mjs` 纯函数底座，不改被测源码；报告见 [`docs/dev-task-20261213-T970-tests.md`](./dev-task-20261213-T970-tests.md)。
- **T971 文档更新** — 校验根 `README.md`、`docs/INDEX.md`、`docs/README.md` 的 Markdown 相对链接存在性；可确定的失效链接就地修复，不确定的列待确认，不臆造不存在的文档内容；并将本轮 T969/T970/T971 框架补入本台账。报告见 [`docs/dev-task-20261213-T971-docs.md`](./dev-task-20261213-T971-docs.md)。

#### R280 增量（2026-12-16，文档索引一致性核查、链接校验与版本口径核对）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump 版本号。
> 本节**只登记 R280-C 本 worker 实测到的事实**（索引一致性 / 链接存在性 / 版本口径 / 计数），
> 不代填其它 worker 的成果；完整报告见 [`docs/reports/2026-12-16-R280-C-docs-sync.md`](./reports/2026-12-16-R280-C-docs-sync.md)。

- **索引自动区块一致性** — 接手时 `node scripts/gen-docs-index.mjs --check` 即为 `exit 0`（`docs/INDEX.md` 已是上一位 worker 刷新后的在制品，本轮在其基础上继续，未回退）；本轮新增报告并刷新后再次 `--check` 通过。自动区块统计：总文件数 **1099 → 1100**，`docs/reports/` **473 → 474**。
- **本地相对链接校验** — 以一次性脚本遍历 `README.md` 与本文件的全部 `](href)` 链接（排除 `http(s)`/`mailto:`/纯锚点/站点绝对路径，剥离行内代码）：`README.md` 本地相对链接 **63 条、失效 0**；本文件 **248 条、失效 0**。**本轮修复链接数 = 0**。
- **版本口径五处核对** — 根 `package.json` `version` = `1.14.4`；`README.md` 徽章 `version-1.14.4`；`README.md`「版本历史」表 `**v1.14.4** | 2026-10-19`；`CHANGELOG.md` `## [1.14.4] - 2026-10-19`；本文件头部「当前根 `package.json` 为 v1.14.4」—— **五处全部一致，无需订正，未 bump**。
- **计数重扫（2026-12-16，`core.quotepath=false` 口径）** — `docs/` 跟踪 **1099** 篇、磁盘 **1100** 篇（未跟踪 0、被 `.gitignore` 排除 1：`docs/DEV_TASK_LOG_20261212.md`）；`docs/reports/` 跟踪/磁盘 **473 → 474** 篇；仓库根 `*.md` 磁盘 **557** 篇、跟踪 **507** 篇（被排除 50、未跟踪 0）；根 `reports/` 跟踪 **341** 个（其中 `.md/.yaml` **337** 个）、磁盘 **773** 个（其中 `.md/.yaml` **607** 个，被 `.gitignore` 排除 270）。自洽校验：557 = 507 + 50、607 = 337 + 270、1100 = 1099 + 1。
- **手工计数订正** — 「📏 文档收录规则」的 `docs/` 计数（1093/1094 → **1099/1100**）与「🗂️ 根目录散落报告索引建议（R252）」的根 `*.md` 计数（556/504 → **557/507**）按实测回写；R278 及之前的历史段落数字属当时快照，未回改。
- **口径提醒** — 根层 `git ls-files` 统计必须加 `core.quotepath=false`，否则 CJK 文件名被八进制转义，根 `*.md` 跟踪数会被显著低估。
- **未改动项** — 根 `README.md` 本轮**未改动**（版本口径无漂移、无需回写；R280 属未发布工作，不新增「版本历史」行，避免与其它 worker 在制品撞车）；`CHANGELOG.md` 新增 `[未发布] / 2026-12-16（R280-C…）` 段落。

#### R317 增量（2026-12-23，R317-C：API 路由契约测试覆盖审计工具入库）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump 版本号。
> 本节**只登记 R317-C 本 worker 实测到的事实**（工具交付 / 自测结果 / 审计实测值 / 索引一致性），
> 不代填 R317-A/B 的成果；完整报告见 [`docs/reports/2026-12-23-R317-C-api-test-coverage-audit.md`](./reports/2026-12-23-R317-C-api-test-coverage-audit.md)。

- **新工具入库** — 新增 `scripts/audit-api-test-coverage.mjs`（只读扫描器，无副作用）：扫描 `src/app/api/**`（后端根仓）与 `7zi-frontend/src/app/api/**`（前端子应用）的全部 `route.ts`，判定契约测试存在性（同级 `__tests__/` 内含 `*.test.ts`/`*.spec.ts`，**或**同级 `route.test.ts`），输出总数 / 已覆盖 / 零测试清单（按子树分组）。支持 `--json`（机器可读）/ `--markdown`（`--out <file>` 落盘）/ `--check`（CI 门禁，有零测试路由则 exit 1）/ `--root <dir>`；退出码 0=全覆盖、1=有零测试路由（仅 `--check`）、2=用法或运行错误。
- **自测** — 新增 `scripts/audit-api-test-coverage.test.mjs`（**21 例**，`node:test` + `node:assert/strict`，零新增依赖）；样本仓库建在系统临时目录，**不依赖真实仓库状态**。实测 `node --test scripts/audit-api-test-coverage.test.mjs` → **21 pass / 0 fail**（覆盖判定逻辑、扫描排除、计数、子树分组、`--json` 结构、`--markdown --out` 落盘、`--check` 退出码、用法错误 exit 2）。
- **对真实仓库的审计实测（22:23 CST 快照）** — 总路由 **196**（后端 138 / 前端 58），已覆盖 **159**（后端 106 / 前端 53），零测试 **37**（后端 32 / 前端 5），覆盖率 **81.1%**。`--check` 实测 **exit 1**。后端 32 条与任务书清单**双向差集为空**（口径一致、无误报）；任务书正文写「后端 28 个」而其清单实际列出 32 条，属任务书笔误，已在报告中记为待裁决项 D1。
- **索引一致性** — 本文件新增上述脚本登记与本报告条目后，`node scripts/gen-docs-index.mjs --write` 回灌自动区块、再 `--check` → **exit 0**（`✓ docs/INDEX.md 自动区块与磁盘现状一致`）。
- **CHANGELOG** — 根 `CHANGELOG.md` **仅追加** `[未发布] / 2026-12-23（R317-C：…）` 段落，未重写、未删除既有内容。

#### R318 增量（2026-12-24，R318-C：审计工具同级判定口径修复 + API 契约测试覆盖 CI 门禁）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump 版本号。
> 本节**只登记 R318-C 本 worker 实测到的事实**（工具口径变更 / CI 门禁 / 自测结果 / 审计实测值 / 索引一致性），
> 不代填 R318-A/B 的成果；完整报告见 [`docs/reports/2026-12-24-R318-C-audit-tool-ci-gate.md`](./reports/2026-12-24-R318-C-audit-tool-ci-gate.md)。

- **口径修复（假红消除）** — `scripts/audit-api-test-coverage.mjs` 的同级判定由「只认 `route.test.ts` 一个文件名」放宽为 **`route*.test.ts` / `route*.spec.ts`**（新增常量 `SIBLING_TEST_FILE_RE = /^route.*\.(test|spec)\.tsx?$/`；标准命名 `route.test.ts` 仍**优先命中**，`via` 仍为 `sibling-test-file`）。仓内实际存在的 `route.t746-coverage.test.ts` / `route.error-paths.test.ts` / `route.integration.test.ts` / `route.coverage.test.ts` 现均计为覆盖。**口径保守性未变：仍不认父级共享 `__tests__` 目录**（仅在路由同级目录内判定）；同级非 `route` 前缀文件（如 `foo.test.ts`）**仍不计覆盖**。
- **审计实测前后对拍** — 变更前：总计 **196** / 已覆盖 **174** / 零测试 **22** / 覆盖率 **88.8%**；变更后：总计 **196** / 已覆盖 **177** / 零测试 **19** / 覆盖率 **90.3%**（+1.5pp）。后端 138 路由：已覆盖 116 → **119**、零测试 22 → **19**；前端 58 路由：58 / 0 **不变**。`--check` 实测仍 **exit 1**。
- **因口径变更新纳入覆盖的 3 条路由** — `src/app/api/performance/alerts/route.ts`（`route.t746-coverage.test.ts`）、`src/app/api/performance/report/route.ts`（`route.t746-coverage.test.ts`）、`src/app/api/workflow/[id]/versions/settings/route.ts`（`route.coverage.test.ts`）。剩余 **19** 条零测试为真实缺口（`a2a/*` 3 + `issues/*` 4 + `rca/*` 3 + `reports/*` 3 + `v2/permissions/*` 6），其中 `a2a` / `issues` / `rca` 共 10 条由 R318-A 补齐。
- **CI 门禁接入** — 新增 `.github/workflows/api-test-coverage.yml`（**独立 workflow**，未接入既有 `tests.yml`；理由：职责隔离 / 触发路径独立 / 失败语义清晰 / 避免与既有 workflow 在制品撞车）。job = `api-test-coverage`（`API Contract Test Coverage Gate`）：checkout → pnpm setup → setup-node 22 → `pnpm install --frozen-lockfile` → 审计器自测 → **门禁本体 `node scripts/audit-api-test-coverage.mjs --check`（exit 1 → job 失败）**。⚠️ **现状必红**：真实仓库仍有 19 条零测试路由，门禁在存量缺口清零前必定失败（预期效果 —— 拦住新路由零测试入场）；未加 `continue-on-error` / `|| true`，默认 `--check` 严格性未削弱。
- **自测扩充** — `scripts/audit-api-test-coverage.test.mjs` 由 **21 例 → 41 例**（新增 20 例，原 21 例全部保留、无一条删除或改松）。实测 `node --test scripts/audit-api-test-coverage.test.mjs` → **41 pass / 0 fail**（新增覆盖：非标准同级命名判定 / 标准命名优先命中 / 非 `route` 前缀不计入 / 父级与祖父级共享 `__tests__` 仍不计 / audit 计数 / 退出码 0-1-2 三档 / text·json·markdown 三种输出模式均未回归）。
- **后续建议（本轮未实现）** — 建议新增「基线豁免」模式 `--baseline <file>`：与已登记基线清单 diff，只对**新增**零测试路由失败；**不得因此削弱默认 `--check` 的严格性**。详见报告「后续建议」一节。
- **索引一致性** — 本文件新增上述脚本 / workflow 登记与本报告条目后，`node scripts/gen-docs-index.mjs --check` → **exit 0**（`✓ docs/INDEX.md 自动区块与磁盘现状一致`）。
- **CHANGELOG** — 根 `CHANGELOG.md` **仅追加** `[未发布] / 2026-12-24（R318-C：…）` 段落，未重写、未删除既有内容。
- **`docs/API-ENDPOINTS.md` 无需改动** — 该文档统计的是路由文件数 / 导出方法数（138 / 243），与「是否有契约测试」无关；本轮口径变更只影响「已覆盖 / 零测试」二分判定，未改变路由发现集合（总数仍 196、后端仍 138），且该文档内不含任何契约测试覆盖率表述（grep 0 命中）。

#### R319 增量（2026-12-24，R319-C：审计工具覆盖率阈值门禁 `--min-coverage` + 按子树分组统计 / 缺口明细排序）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump 版本号。
> 本节**只登记 R319-C 本 worker 实测到的事实**（新参数 / 分组统计 / CI 门禁接入 / 自测结果 / 审计实测值 / 索引一致性），
> 不代填 R319-A/B 的成果；完整报告见 [`docs/reports/2026-12-24-R319-C-audit-threshold-gate.md`](./reports/2026-12-24-R319-C-audit-threshold-gate.md)。

- **新功能：覆盖率阈值门禁 `--min-coverage <n>`** — `scripts/audit-api-test-coverage.mjs` 新增阈值参数（n 为**百分比**，0–100，可带小数）。判定口径：实测覆盖率取 `totals.coverageRate × 100`（与报告口径同源，`coverageRate` 按 `Number((covered / total).toFixed(4))` 归一），**恰好等于阈值即通过**（`>=`），低于阈值 → **exit 1**。阈值非法（非数字 / 负数 / > 100 / 缺值）→ **exit 2**（用法错误）。该门禁与 `--check` **相互独立、可叠加**：两道门禁任一不通过即 exit 1；`--check` 的严格性未被削弱（实测「阈值达标但仍有零测试路由」→ 仍 exit 1）。
- **新功能：按子树分组统计 + 缺口明细排序** — `audit()` 新增 `statsByGroup`（**全量**路由按子树聚合，每个子树给出 路由数 / 已覆盖 / 零测试 / 覆盖率），文本 / Markdown / JSON 三种输出模式均已输出。**子树口径**：路由相对**其所属路由根**路径的第一段（动态段 `[id]` 归入其所在段，如 `v2/permissions/audit/route.ts` → 子树 `v2`）。**排序口径**：子树**零测试数降序 → 子树名升序**；子树内部的零测试路由按**相对路径升序**。文本模式只列有缺口的子树 + 零缺口子树汇总，Markdown 输出完整子树表。
- **审计实测前后对拍（口径未变，数值不变）** — 变更前：总计 **196** / 已覆盖 **177** / 零测试 **19** / 覆盖率 **90.3%**；变更后：总计 **196** / 已覆盖 **177** / 零测试 **19** / 覆盖率 **90.3%**（**完全不变**）。R319-C 只**新增统计维度**（分组统计）与**新增门禁维度**（阈值），**未改动任何路由发现与覆盖判定口径**，故覆盖率数值不存在虚高/虚低。`--check` 实测仍 **exit 1**；`--min-coverage 90` 实测 **exit 0**（实测 90.31% ≥ 90%）；`--min-coverage 90.32` 实测 **exit 1**（90.31% < 90.32%）。
- **CI 门禁接入** — `.github/workflows/api-test-coverage.yml` 新增 `env.MIN_COVERAGE: '90'`（阈值集中一处，可直接改），并在原零测试门禁之后追加**门禁本体 2/2**：`node scripts/audit-api-test-coverage.mjs --min-coverage "$MIN_COVERAGE"`。两道门禁各自独立成 step，未加 `continue-on-error` / `|| true`。⚠️ **现状**：零测试门禁在存量 19 条缺口清零前必定为红（预期效果）；阈值门禁当前 **通过**（90.3% ≥ 90%）。
- **自测扩充** — `scripts/audit-api-test-coverage.test.mjs` 由 **41 例 → 64 例**（新增 23 例，原 41 例全部保留、无一条删除或改松）。实测 `node --test scripts/audit-api-test-coverage.test.mjs` → **64 pass / 0 fail**。新增覆盖：阈值边界（**恰好等于阈值 → exit 0** / 低于阈值 → exit 1 / 高于阈值 → exit 0）、小数阈值口径一致（2/3 → 66.67%）、阈值非法值 → exit 2、`--check` 与 `--min-coverage` 两道门禁独立生效、`parseMinCoverage` / `parseArgs` / `evaluateThreshold` 单元级、按子树分组统计与缺口明细排序、分组统计合计等于总计数（口径未漂移）。
- **索引一致性** — 本文件新增上述脚本 / workflow 登记与本报告条目后，`node scripts/gen-docs-index.mjs --write` 回灌自动区块、再 `--check` → **exit 0**（`✓ docs/INDEX.md 自动区块与磁盘现状一致`）。
- **CHANGELOG** — 根 `CHANGELOG.md` **仅追加** `[未发布] / 2026-12-24（R319-C：…）` 段落，未重写、未删除既有内容。
- **`docs/API-ENDPOINTS.md` 无需改动** — 该文档统计的是路由文件数 / 导出方法数（138 / 243），与「是否有契约测试」及「覆盖率阈值」均无关；R319-C **未改动路由发现集合与覆盖判定口径**（总数仍 196、后端仍 138、覆盖率仍 90.3%），只新增了统计维度与门禁参数，故无可同步的数字。

#### R323–R326 增量（2026-12-25，R326-C：文档回灌 —— 非法 JSON → 400 收敛 + `readJsonBody` 统一工具 + `--check-json-guard` 静态门禁）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump 版本号。
> 本节只登记**文档侧**事实（CHANGELOG 追加 / API 工具契约 / API 端点文档 / 索引登记），
> 代码侧成果（R323–R326-A 的路由收敛、R326-B 的门禁接线）以各自任务报告为准。
> 完整报告见 [`docs/reports/2026-12-25-R326-C-docs-sync.md`](./reports/2026-12-25-R326-C-docs-sync.md)。

- **CHANGELOG** — 根 `CHANGELOG.md` **仅追加** `[未发布] / 2026-12-25（R323–R326：API 非法 JSON → 400 全量收敛 + `readJsonBody` 统一工具 + 审计器 `--check-json-guard` 静态门禁）` 段落（Bug 修复 / 新功能 / CI 门禁 / Tests / 文档五节），未重写、未删除既有内容；**未 bump 版本号**。
- **API 工具层契约新增 §9** — [`docs/API_UTILITIES_CONTRACT.md`](./API_UTILITIES_CONTRACT.md) 补写 `readJsonBody` 完整契约：签名 `readJsonBody<T>(request, options?) => Promise<ReadJsonBodyResult<T>>`、返回结构 `{ ok: true, data }` / `{ ok: false, reason }`、`reason` 语义（`invalid-json` = 空 body 或语法非法；`invalid-body` = `null` / 标量 / 数组）、选项 `allowEmpty` / `emptyValue` / `allowArray`、典型接入姿势（鉴权/限流仍在 body 解析之前）、与前端同名工具 `7zi-frontend/src/app/api/_lib/read-json-body.ts` 的**逐行等价一致性**说明。
- **API 端点文档新增 Appendix B** — [`docs/API-ENDPOINTS.md`](./API-ENDPOINTS.md) 补写「通用请求体语义：非法 JSON → 400」：非法 JSON / 空 body / `null`·标量 / 数组 四类形态的旧语义（500）与现语义（400）对照、实现方式（统一 `readJsonBody`）、不变式（鉴权顺序与成功路径语义不变）、回归防护（`--check-json-guard` 静态门禁）。**路由数（138）与方法数（243）未变**；一致性测试 `src/test/docs/__tests__/api-endpoints-consistency.test.ts` 实测 **12 passed / 0 failed**。
- **索引登记** — 本节 + 「🔌 API 文档」节的 `readJsonBody` 工具条目 + 「🧪 测试与开发 / 🛠️ 仓库脚本」节的 `--check-json-guard` 门禁条目；索引自动区块经 `node scripts/gen-docs-index.mjs --write` 回灌、再 `--check` → **exit 0**。
- ✅ **数字已定稿（R328-C，2026-12-26）** — 「收敛路由数 / 门禁命中数 / 自测用例总数」已按实测回填：**后端收敛 71 / 共 138 个 `route.ts`**、**前端收敛 35 / 共 58 个 `route.ts`**、**裸 JSON 门禁命中 0 条**（exit 0）、**审计器自测 133 pass / 0 fail**、**契约测试 196 路由 100.0% 覆盖 / 基线条目 0 条**。定稿报告见 [`docs/reports/2026-12-26-R328-C-docs-finalize.md`](./reports/2026-12-26-R328-C-docs-finalize.md)。

#### R327–R328 增量（2026-12-26，R328-C：文档数字定稿 + R326-A 报告补记 + R327/R328 成果登记）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump 版本号。
> 本节只登记**文档侧**事实（CHANGELOG 追加 / API 工具契约校正 / API 端点文档校正 / 索引登记）与**已实测的代码侧事实**；
> 代码侧一手细节以各自任务报告为准。
> 完整报告见 [`docs/reports/2026-12-26-R328-C-docs-finalize.md`](./reports/2026-12-26-R328-C-docs-finalize.md)。

##### 📄 本轮新增 / 登记的文档

- **[reports/2026-12-25-R326-A-backend-json-convergence.md](./reports/2026-12-25-R326-A-backend-json-convergence.md)** — **R326-A 收口报告（补记）**：R326-A 的原始报告在本轮之前缺失，本报告依据「R326 任务书清单 + 当前工作区代码 + git diff」**事后还原**其成果 —— 12 个目标路由的 `readJsonBody` 导入 / 调用点行号、**鉴权与 body 解析的行号先后对照**（401/403 顺序不变）、成功路径不变式、`allowEmpty` / `allowArray` / `emptyValue` 的实际语义与全仓调用点分布；并如实登记 5 项缺口（G-1 `user/profile/route.ts` 缺 import、`G-2` `notifications/bulk/route.ts` 重复 import、`G-3` R326-A 契约测试文件当前不存在、`G-4` 一手报告缺失、`G-5` 任务书分工数 67 与实测 71 差 4）。
- **[reports/2026-12-25-R327-A-backend-json-guard-cleanup.md](./reports/2026-12-25-R327-A-backend-json-guard-cleanup.md)** — R327-A：后端最后 4 处裸 JSON 解析残留（`contact` / `user/settings` / `projects/rate-limit-example` / `tasks/rate-limit-example`）收敛到 `readJsonBody`，后端侧门禁归零。
- **[reports/2026-12-25-R327-B-frontend-json-guard-cleanup.md](./reports/2026-12-25-R327-B-frontend-json-guard-cleanup.md)** — R327-B：前端 `7zi-frontend/src/app/api/**` 最后 2 处裸 JSON 解析（`ai/chat/stream` / `projects`）收敛到前端同款 helper，SSE 成功路径零改动。
- **[reports/2026-12-26-R328-A-eslint-prefer-const-fix.md](./reports/2026-12-26-R328-A-eslint-prefer-const-fix.md)** — R328-A：主仓 `src/**` 的 `prefer-const` 红灯清理。
  - ⚠️ **链接状态**：该文件由**并行子代理**产出，本轮（2026-12-26 00:xx）实测 `ls` 显示**尚不存在**；若此刻点击链接 404 属**预期**，待并行任务落盘后即生效。
- **[reports/2026-12-26-R328-B-readjsonbody-test-parity.md](./reports/2026-12-26-R328-B-readjsonbody-test-parity.md)** — R328-B：`readJsonBody` 双栈测试补齐 + 跨栈一致性测试（后端 helper 30 例、前端 helper 38 例、新增 parity 33 例）。
- **[reports/2026-12-26-R328-C-docs-finalize.md](./reports/2026-12-26-R328-C-docs-finalize.md)** — R328-C（本轮）：4 处占位定稿、R326-A 报告补记、契约与端点文档按实现校正、索引登记。

##### 📊 实测定稿数字（R328-C 于 2026-12-26 实测，**唯一事实源**）

| 项 | 实测命令 | 值 |
| --- | --- | --- |
| 后端收敛路由文件数 | `grep -rl "readJsonBody" src/app/api --include="route.ts" \| wc -l` | **71** |
| 后端 `route.ts` 总数 | `find src/app/api -name route.ts \| wc -l` | **138** |
| 前端收敛路由文件数 | `grep -rl "readJsonBody" 7zi-frontend/src/app/api --include="route.ts" \| wc -l` | **35** |
| 前端 `route.ts` 总数 | `find 7zi-frontend/src/app/api -name route.ts \| wc -l` | **58** |
| 裸 JSON 门禁命中 | `node scripts/audit-api-test-coverage.mjs --check-json-guard` | **0 条**（exit 0；扫描 203 文件 / 跳过 348 测试文件） |
| 审计器自测 | `node --test scripts/audit-api-test-coverage.test.mjs` | **133 pass / 0 fail** |
| 契约测试覆盖率 | `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` | **196 路由 / 100.0%**（后端 138 + 前端 58，零测试 0） |
| 基线条目 | 同上 | **0 条**（存量缺口已清零） |
| 版本号 | `python3 -c "import json;print(json.load(open('package.json'))['version'])"` | **1.14.4**（未 bump） |

##### 🛠️ 本轮对既有文档的校正

- **CHANGELOG** — 根 `CHANGELOG.md` **仅追加** `[未发布] / 2026-12-26（R328：ESLint 红灯修复 + readJsonBody 测试补齐与跨栈一致性 + 文档数字定稿）` 段落（代码质量 / Bug 修复 / Tests / 数字定稿 / 文档五节）；并把 2026-12-25 段落的 **4 处「⚠️ 数字占位」**标记全部替换为实测定稿值。**未 bump 版本号**。
- **API 工具层契约 §9 校正** — [`docs/API_UTILITIES_CONTRACT.md`](./API_UTILITIES_CONTRACT.md) 按**实际实现**复核：补 `allowEmpty` / `allowArray` / `emptyValue` 的**全仓实际调用点分布**（1 / 1 / 0）、明确 `json()` fallback 分支下 **`allowArray` 仍生效而 `allowEmpty` / `emptyValue` 不生效**、更新双栈测试条数（后端 30 + parity 33 / 前端 38）、附 R328-C 的 `diff` 等价性核对输出（`CODE_IDENTICAL`）。
- **API 端点文档 Appendix B 校正** — [`docs/API-ENDPOINTS.md`](./API-ENDPOINTS.md) 把「⚠️ 数字占位」标记替换为实测定稿值；**路由数（138）与方法数（243）未动**，仅改本轮相关段落。

##### 🧪 本轮实测的代码侧事实（只读复核，非本轮改动）

- `npx eslint src --ext .ts,.tsx` → **exit 0**；叠加 `--rule '{"prefer-const":"error"}'` 复查 `src/**` → **仅剩 1 处** `src/fix-i18n.js:13`（**不在 `src/app/api/**` 内**，属既有存量、非本条线引入）。
- `npx vitest run src/lib/api/__tests__/read-json-body.test.ts src/lib/api/__tests__/read-json-body-parity.test.ts` → **2 files / 63 tests passed**（30 + 33）。
- `cd 7zi-frontend && npx vitest run src/app/api/_lib` → **1 file / 38 tests passed**。
- `npx vitest run src/app/api/__tests__/R325-A-invalid-json-400.test.ts src/app/api/__tests__/R327-A-invalid-json-400.test.ts` → **2 files / 39 tests passed**（14 + 25）。
- ⚠️ **两处 `tsc` 报错（代码侧缺陷，本轮只读未修）**：`src/app/api/user/profile/route.ts(169,26): TS2304 Cannot find name 'readJsonBody'`（缺 import）、`src/app/api/notifications/bulk/route.ts` 4 条 `TS2300 Duplicate identifier`（重复 import）。

#### R330 增量（2026-12-26，R330-C：文档实测回灌 —— API 测试失败修复 + 契约测试补齐的文档同步）

> 版本口径不变：根 `package.json` = **v1.14.4**（唯一事实源），仍未 bump 版本号。
> 本节只登记**文档侧**事实（CHANGELOG 追加 / API 端点文档状态行 / 索引登记）与**本轮实测数字**；
> 代码侧成果（R330-A 修失败用例、R330-B 补契约测试）以各自任务报告为准。
> 完整报告见 [`docs/reports/2026-12-26-R330-C-docs-sync.md`](./reports/2026-12-26-R330-C-docs-sync.md)。
> **采样时刻**：2026-12-26 **06:25:35 – 06:40 CST**。

##### 📄 本轮新增 / 登记的文档

- **[reports/2026-12-26-R330-A-index-summary.md](./reports/2026-12-26-R330-A-index-summary.md)** — **R330-A 索引 / 摘要页**（由 R330-C 建立，≤30 行）：修复 `src/app/api` 下 **24 个失败用例**的范围说明 + R330-C 的只读实测快照。**详细报告由 R330-A 子代理产出**，落盘后请在该页追加链接。
- **[reports/2026-12-26-R330-B-index-summary.md](./reports/2026-12-26-R330-B-index-summary.md)** — **R330-B 索引 / 摘要页**（由 R330-C 建立，≤30 行）：为 **3 个路由**补 API 契约测试的范围说明 + R330-C 的只读实测快照。**详细报告由 R330-B 子代理产出**，落盘后请在该页追加链接。
- **[reports/2026-12-26-R330-C-docs-sync.md](./reports/2026-12-26-R330-C-docs-sync.md)** — R330-C（本轮）：实测数字表、6 个改动文档文件的逐一摘要、交付门禁实测、备注与风险。

##### 📊 R330-C 实测数字（2026-12-26 06:25–06:40 CST，**唯一事实源**）

| 项 | 实测命令 | 值 |
| --- | --- | --- |
| 后端 `route.ts` 总数 | `find src/app/api -name route.ts \| wc -l` | **138** |
| 后端收敛路由数 | `grep -rl "readJsonBody" src/app/api --include="route.ts" \| wc -l` | **71** |
| 前端 `route.ts` 总数 | `find 7zi-frontend/src/app/api -name route.ts \| wc -l` | **58** |
| 前端收敛路由数 | `grep -rl "readJsonBody" 7zi-frontend/src/app/api --include="route.ts" \| wc -l` | **35** |
| 契约测试覆盖率 | `node scripts/audit-api-test-coverage.mjs --baseline .github/api-test-coverage-baseline.txt` | **196 路由 / 100.0%**（后端 138 + 前端 58，零测试 0，基线豁免 0 条） |
| 裸 JSON 门禁命中 | `node scripts/audit-api-test-coverage.mjs --check-json-guard` | **0 条**（exit 0；扫描 203 文件 / 跳过 348 测试文件） |
| 类型检查错误数 | `npx tsc --noEmit 2>&1 \| grep -c "error TS"` | **0** |
| ESLint | `npx eslint src --ext .ts,.tsx` | **exit 0**（0 error） |
| i18n 审计 | `node scripts/check-i18n-keys.mjs` | **exit 0**（没有新增缺失 key） |
| 后端 API 测试套件 | `npx vitest run src/app/api --reporter=dot` | **14 failed / 263 passed（277 文件）**；**24 failed / 4634 passed（4658 用例）**（R330-A 修复中的瞬时快照） |

##### 🛠️ 本轮对既有文档的校正

- **API 端点文档状态行** — [`docs/API-ENDPOINTS.md`](./API-ENDPOINTS.md) **仅追加顶部「最后更新」一段**（R330-C 实测值），置于既有 R328-C 段落之前；**Appendix B 语义表格未动**（已定稿），路由数 138 / 方法数 243 未动；文件既有未提交改动（R326-C / R328-C 的 Appendix B）完整保留。
- **CHANGELOG** — 根 `CHANGELOG.md` **仅追加** `[未发布] / 2026-12-26（R330：API 测试失败修复 + 契约测试补齐 + 文档实测回灌）` 段落（Tests / 数字实测 / 文档三节）；未重写、未删除既有内容；**未 bump 版本号**。

##### ⚠️ 备注

- R330-A / R330-B 已收口，本段数字为 R331 **本轮实测终值**；若后续有并行 worker 改动 `src/app/api/**` 或 `7zi-frontend/src/app/api/**`，需重跑两套 vitest 复核。
- `docs/INDEX.md` 自动清单区块由 `node scripts/gen-docs-index.mjs --write` 生成；新增本轮 3 个报告文件后已重跑 `--write` → `--check` **exit 0**（文档数 1213 → **1225**，`docs/reports/` 578 → **590**）。
- 本轮**未执行任何 `git commit` / `push` / `checkout` / `reset` / `clean`**。

##### R331 增量（2026-12-26，R331：后端 API 测试套件 24 用例收敛 + 前端 API 测试收敛 + CI 门禁补全 + 文档实测回灌）

> **角色**: R331 主管（全栈收敛与文档/门禁同步）
> **时间**: 2026-12-26 实测
> **目标**: 把 `src/app/api/**` 的 **24 个失败用例**收敛至 0；把 `7zi-frontend/src/app/api/**` 收敛至 0；确认 CI 门禁三项（`tsc --noEmit`、`eslint src`、`npx vitest run src/app/api`）全绿；移除文档占位标记。

> **交付物**:
> - `docs/reports/2026-12-26-R331-A-backend-test-convergence.md` — 后端 API 测试收敛报告
> - `docs/reports/2026-12-26-R331-B-frontend-test-convergence.md` — 前端 API 测试收敛报告
> - `docs/reports/2026-12-26-R331-C-docs-and-gate.md` — 文档与门禁实测报告

> 完整实测数字（唯一事实源，2026-12-26 **15:15–15:25 CST**）：
> - 后端 API 测试套件：`npx vitest run src/app/api --reporter=dot` → `Test Files 280 passed (280)` / `Tests 4696 passed (4696)` / **0 failed**；耗时 **569.54s**。
> - 前端 API 测试套件：`cd 7zi-frontend && npx vitest run src/app/api --reporter=dot` → `Test Files 65 passed (65)` / `Tests 947 passed (947)` / **0 failed**；耗时 **87.77s**。
> - 前端类型检查 / 前端 ESLint：`cd 7zi-frontend && npx tsc -p tsconfig.json --noEmit` → **0 error**；`cd 7zi-frontend && npx eslint src/app/api --max-warnings=0` → **0 error**。
> - 前端 API 测试套件：`npx vitest run src/app/api --reporter=dot`（根配置口径）→ **0 failed**; 子应用原生口径 `cd 7zi-frontend && npx vitest run src/app/api --reporter=dot` → **65 文件 / 947 条用例 0 failed**。
> - 类型检查：`tsc --noEmit` → **0 error**（不多于 R329-C 允许的 96 条基线）。
> - 语法检查：`npx eslint src --ext .ts,.tsx --max-warnings=0` → **0 error**（无红灯）。
> - 契约测试覆盖：`node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` → **196 路由全覆盖 / 100.0%**（后端 138 + 前端 58）。

CI 门禁验证完整（三项均通过）：
1. **`tsc --noEmit`**（类型检查）：在 `backend-ci.yml` 第 448 行，运行 `npx tsc -p tsconfig.json --noEmit`，**0 error**（基线 96 条，本轮 0 新增）。
2. **`eslint src`**（若已接入则覆盖 `src` 与 `7zi-frontend/src`）：在 `backend-ci.yml` 第 454 行，`npx eslint src --ext .ts,.tsx --max-warnings=0`，**0 error**（无红灯）。
3. **后端 API 契约测试**（`npx vitest run src/app/api`）：在 `backend-ci.yml` 的 `backend-api-contract-test` job 内，**0 failed**（280 文件 / 4696 用例全通过）。

本轮 `backend-ci.yml` 新增 `backend-api-contract-test` job：**此前 CI 只做覆盖率审计（不执行测试）**，本轮补上真正执行测试的门禁；超时由 15 分钟提到 **40 分钟**（实测 569.54s + install + tsc + eslint，15 分钟会超时假红）；并**单独安装 / 单独运行前端栈**（根级 `eslint.config.mjs` 明确 `ignores: ['7zi-frontend/**']` → 根级 lint 根本不覆盖前端）。共六道门禁：① 后端 `tsc` ② 后端 `eslint` ③ 后端 `vitest` ④ 前端 `tsc` ⑤ 前端 `eslint` ⑥ 前端 `vitest`。

> **修复说明**：R331-A 的失败用例全部为**断言错误**（实现已按 R323–R327 收敛为 `400` / `401`，测试断言仍期待 `500`）。依据 R329-C §3 原则**只改断言、不改实现**（`src/lib/api/read-json-body.ts` 只读），**未删除任何测试用例或文件**。git 实测为 **`toBe(500)` → `toBe(400)` 共 26 处 / 22 个测试文件**（另有 5 处错误文案配套改写为 `'Invalid JSON body'`），已随提交 `cdeae57187` 入库；当前工作树 `git status --short src/app/api/` → **空**，实测全绿。
> **前端（R331-B）**：修复 3 处真实缺陷 —— `a2a/registry/route.ts` 用 `isAgentStatus()` 类型守卫收窄 `AgentStatus`；`performance/cache/route.ts` 泛型补全为 `CacheWarmupItem`（含 `CacheKeyConfig`）；`metrics/__tests__/route.test.ts` 改用 `vi.stubEnv`（`process.env.NODE_ENV` 只读 → TS2540）；`notifications/socket/__tests__/route.test.ts` 补齐 `vi.mock('http')` 的 `default` 导出（vitest 4 严格 / vitest 5 宽容 → 跨大版本结果不一致）。用例逻辑与断言文案**均未改动**。

##### ⚠️ 备注

- R330-A / R330-B 在本轮采样时**仍在并行执行中**，vitest 失败数与覆盖明细可能继续变化；**待 A/B 收口后以各自报告为准并回填**。
- `docs/INDEX.md` 自动清单区块由 `node scripts/gen-docs-index.mjs --write` 生成；新增本轮 3 个报告文件后需重跑 `--write` 再 `--check`（改动前实测 `--check` → exit 0）。
- 本轮**未执行任何 `git commit` / `push` / `checkout` / `reset` / `clean`**。

#### 2026-12-16 代码巡检/任务生成器

> 本轮（R280-C）完成了**文档索引一致性核查、链接校验与版本口径核对**，确认：
> - `node scripts/gen-docs-index.mjs --check` → exit 0（`docs/INDEX.md` 已是上一位 worker 刷新后的在制品，本轮在其基础上继续，未回退）；
> - 新增报告：`reports/r-current-a-services-ts-nocheck.md`、`reports/r-current-b-middleware-tests.md`、`reports/r-current-c-docs-update.md`；
> - 根 `package.json` `version` = **1.14.4**（唯一事实源），仍未 bump；
> - 自动区块统计：总文件数 **1099 → 1100**，`docs/reports/` **473 → 474**；
> - 本轮修复 README 本地相对链接失效 **0**（63 条）、本文件 248 条失效 0。

### v1.14.4 (2026-10-19) ✅ 已发布

#### 🔒 安全修复与依赖更新

- **Server Action 部署修复** — 清除 `.next/cache` 目录，解决 Server Action ID 不匹配问题
- **vite 更新**（8.0.12 → 8.3.4）— 修复 UNC path 处理导致的 NTLMv2 hash 泄露与 Windows 路径绕过问题，漏洞数 63 → 26
- **ws 依赖版本更新** — `engine.io-client` 与 `socket.io-adapter` 统一使用 `ws@8.21.3`
- **新增测试** — `7zi-frontend/src/app/api/health/__tests__/server-actions.test.ts` 等

> 版本口径：根 `package.json` 的 `version` = **1.14.4**（唯一事实源）。v1.14.4 之后的 R160–R169 收口工作见上方「未发布 / R160–R168 质量收口」与「R169 增量」两节。

---

### v1.14.3 (2026-05-10) ✅ 已发布

#### 🔍 代码质量与安全

- **540 个 TypeScript 错误** 发现并追踪
  - ~50 处 Mock 类型不匹配
  - ~25 处隐式 any 类型
  - ~10 处导入路径错误
- 安全漏洞修复:
  - `serialize-javascript` RCE 漏洞已修复
  - `xlsx` ReDoS + Prototype Pollution 漏洞已修复

#### ⚡ 性能与系统

- 深度代码质量审查完成
- 系统负载优化 (高负载告警处理)

#### 🧪 测试改进

- 测试策略文档更新 (docs/TEST_STRATEGY.md)
- 新增测试用例: `data-converter.test.ts` (70 测试), `helpers.test.ts` (40 测试)
- TypeScript 问题追踪文档创建

---

### v1.4.0 (2026-03-29) ✅ 已发布 🎉

#### 核心成就

- **🔄 WebSocket 高级功能** - 100% 完成
  - 房间系统 - 多房间支持、公开/私有/仅邀请三种可见性
  - 权限控制 - 5 种角色、16 种权限、RBAC 集成
  - 消息持久化 - 内存存储、离线队列、历史查询

- **🤖 AI Agent 智能调度系统** - 100% 完成
  - 能力模型 - 11 位 Agent 完整能力定义
  - 调度算法 - 多维度评分 (能力 40% + 负载 30% + 性能 20% + 响应 10%)
  - Dashboard UI - AgentStatusPanel、TaskQueueView、ScheduleHistory、ManualOverride

- **📊 性能监控升级** - 60% 完成
  - 异常检测 - Z-score 算法、基准线自动学习、98.91% 测试覆盖率

- **⚡ React Compiler 可选功能** - 100% 完成
  - 环境变量控制 - ENABLE_REACT_COMPILER、REACT_COMPILER_MODE
  - 兼容性检测 - 自动扫描不兼容组件
  - 回滚机制 - 一键禁用、零停机切换

#### 代码统计

- **WebSocket v1.4.0**: 1,906 行实现 + 86 测试 (100% 通过)
- **Agent Scheduler**: 2,952 行核心 + 3,058 行 Dashboard + 122 测试 (100% 覆盖)
- **Performance Monitor**: 271 行 + 76 测试 (98.91% 覆盖)
- **总计**: 5,129 行代码 + 284 测试

#### 相关文档

- **[RELEASE_NOTES_v1.4.0.md](../RELEASE_NOTES_v1.4.0.md)** - 完整发布说明
- **[WHATS_NEW_v1.4.0.md](./WHATS_NEW_v1.4.0.md)** - 功能展示
- **[ADR-0006](./adr/0006-agent-scheduler-architecture.md)** - Agent Scheduler 架构决策
- **[ADR-0007](./adr/0007-performance-monitoring-architecture.md)** - 性能监控架构决策
- **[ADR-0008](./adr/0008-websocket-room-system-design.md)** - WebSocket 房间系统设计
- **[ADR-0009](./adr/0009-react-compiler-adoption-strategy.md)** - React Compiler 采用策略

---

### v1.3.0 (2026-03-28) ✅ 已发布

#### 核心成就

- **国际化完整实现** - i18n 技术栈完整，支持 7 种语言
- **Server Actions 缓存 API** - updateTag(), refresh(), revalidateTag()
- **国际化 Phase 2 完成** - 日语/韩语/西班牙语 100% 完成
- **middleware.ts → proxy.ts 迁移** - 名称更好地反映实际用途
- **图片优化** - 11 个组件 sizes 属性优化
- **React Compiler 可行性验证** - 可减少 20-40% 不必要的重新渲染

#### 文档更新

- ✅ 更新 README.md - 版本更新到 v1.3.0
- ✅ 更新 CHANGELOG.md - 完整的 v1.3.0 变更日志
- ✅ 创建 V140_PLANNING_20260329.md - v1.4.0 规划文档（现归档于 `archive/reports-2026-10/V140_PLANNING_20260329.md`）

### v1.1.0 (2026-03-22)

#### 新增功能

- **Global Loading System** - 全局加载状态管理系统
- **A2A Agent Communication** - Agent 间通信系统

#### 文档更新

- ✅ 创建/更新 [README.md](./README.md) - 项目介绍和快速开始
- ✅ 创建/更新 [ARCHITECTURE.md](./ARCHITECTURE.md) - 系统架构总览
- ✅ 创建/更新 [API.md](./API.md) - API 完整文档
- ✅ 创建 [INDEX.md](./INDEX.md) - 文档索引
- ✅ 归档临时性报告文档

---

## 📝 文档维护

> 2026-12-10 审查：原先存在两份重复且过期的「文档维护」元数据
> （2026-04-03 / v1.10.0 与 2026-03-29 / v1.3.0），现已统一为下面这一份。

- **维护者**: 📚 咨询师 (AI 团队)
- **最后审查**: 2026-12-16（R280-C 文档索引一致性核查、链接校验与版本口径核对；头部「审查日期」同口径）
- **下次审查**: 2027-03-10（下一季度）
- **文档版本**: v1.14.4（与根 `package.json` 一致）
- **GitHub 仓库**: https://github.com/songzuo/7zi
- **问题反馈**: https://github.com/songzuo/7zi/issues

---

## 🔗 相关链接

- **项目主页**: https://7zi.studio
- **GitHub 仓库**: https://github.com/songzuo/7zi
- **问题反馈**: https://github.com/songzuo/7zi/issues
- **变更日志**: [CHANGELOG.md](../CHANGELOG.md)

---

**快速链接**:

- [返回项目根目录](../README.md)
- [快速开始](./QUICKSTART.md)
- [架构文档](./ARCHITECTURE.md)
- [API 参考](../API.md)
- [开发指南](./DEVELOPMENT.md)

---

## 📁 顶层目录登记表

> 2026-12-12 补充：以下为**仓库根目录下的顶层目录**（非 `docs/` 子目录），
> 用于消除「未在 docs/INDEX.md 登记 → 被误判为无用/残留」的歧义。
> 完整的 `docs/` 内文档清单见上方 [AUTO-DOCS-INDEX] 自动区块（由 `node scripts/gen-docs-index.mjs --write` 生成）。
>
> 「是否可改」说明：
> - ✅ 可改：属本仓源码/脚本/文档，改动安全（仍需遵守 AGENTS.md 铁律）。
> - ⚠️ 谨慎：生成物、缓存或外部依赖，改动易丢失或影响构建。
> - ❌ 勿改：外部镜像 / 嵌套独立仓 / 子模块，内容来自其他仓。

| 目录 | 用途简述 | 是否可改 | 与 docs/ 索引的关系与备注 |
| --- | --- | --- | --- |
| `botmem/` | Bot 记忆库（外部独立仓，含嵌套 `.git`，本仓以 submodule 引用） | ❌ 勿改 | 外部镜像仓，remote 指向 `songzuo/botmem`；内容不在本仓文档索引范围内，变更需在其自身仓内提交 |
| `vendor/szspd-ecommerce/` | 电商站第三方/供应商代码（vendored，含 `node_modules/`） | ⚠️ 谨慎 | 已随本仓跟踪（2056 个文件）；不属 `docs/` 索引，文档以 `vendor/szspd-ecommerce/docs/` 为准 |
| `skills/` | OpenClaw AgentSkill 技能包目录（如 academic-figures、aesthete-agent 等） | ✅ 可改 | 技能自带 `SKILL.md`，由技能系统按需加载；不属于 `docs/` 文档索引 |
| `memory/` | 按日期归档的长期记忆/复盘 Markdown（2026-04-xx.md 等） | ✅ 可改 | 历史记忆快照，非正式文档；如需长期引用应另建 `docs/` 条目 |
| `deploy-scripts/` | 部署脚本与部署清单（Dockerfile 模板、QUICKSTART、检查清单） | ✅ 可改 | 部署相关文档以本目录 `README.md` 为准；与根 README「部署」章节配合 |
| `workflow-engine/` | 工作流引擎服务（服务端代码 + 部署说明） | ✅ 可改 | 服务代码目录；其 `README.md`/`QUICKSTART.md`/`DEPLOYMENT.md` 为本目录内文档 |
| `websocket-manager/` | WebSocket 连接管理器模块与测试 | ✅ 可改 | 源码目录；`README.md` 与 `.test.ts` 为本目录内文档 |
| `bot6/` | bot6 机器的 OpenClaw 工作副本（projects/skills/claw-mesh-deploy 等） | ⚠️ 谨慎 | 本机运行时目录，多为环境态内容；不作为本仓正式文档索引对象 |
| `claw-mesh-deploy/` | Claw Mesh 部署脚本（logrotate、scripts） | ✅ 可改 | 部署脚本目录，与 `bot6/` 同属运维侧内容 |
| `openclaw-kb/` | OpenClaw 知识库（commands/config/skills/subagents 等） | ⚠️ 谨慎 | 知识库快照，多为复制内容；建议改动前确认是否为同步产物 |
| `nginx/` | Nginx 配置与优化配置（7zi-ssr.conf、零停机发布等） | ⚠️ 谨慎 | 部署树配置，**改动会影响线上服务**，须走部署流程；不含文档索引 |
| `db-optimization-patches/` | 数据库/后端性能优化补丁与说明 | ⚠️ 谨慎 | 补丁草案，需人工评审后合入 `src/`；勿直接替换生产代码 |
| `patches/` | 文本补丁集（.patch，按编号命名） | ⚠️ 谨慎 | 一次性修复补丁存档，多为历史留档；应用前确认对应基线版本 |
| `subagents/` | 子代理角色定义（architect/consultant/executor 等 .md） | ✅ 可改 | 角色说明文档，非 `docs/` 索引内容，但会影响子代理行为 |
| `agent-results/` | 子代理历史产出结果（评审、日志分析、测试计划等） | ✅ 可改 | 历史产出存档，参考性质；新增条目不必进入正式索引 |
| `config/` | 项目级配置（rate-limit.yaml 等） | ⚠️ 谨慎 | 运行时配置，修改影响服务行为 |
| `configs/` | 其他配置（haproxy.cfg 等） | ⚠️ 谨慎 | 运行时/网关配置，改动须评审 |
| `cron/` | 定时任务定义与报告（health-check-cron.json、dev-task-report） | ⚠️ 谨慎 | 调度配置，改动会影响自动任务触发 |
| `messages/` | i18n 文案资源（zh/en/react-compiler-verify 等） | ✅ 可改 | 文案数据文件（JSON），与前端 i18n 加载路径对应 |
| `html/` | 静态 HTML 产物与资源（index.html、assets、favicon） | ⚠️ 谨慎 | 构建/导出产物，多为自动生成，勿手改 |
| `blog/` | 博客文章（product-story、quick-start、use-cases） | ✅ 可改 | 站点内容源文件；发布流程以外部渠道为准 |
| `DailyDevelopmentReports/` | 按日期归档的开发日报 | ✅ 可改 | 历史日报存档，可查阅但不必全部纳入 `docs/` 索引 |
| `7zi-frontend/`、`7zi-backend/`、`prisma/`、`scripts/`、`monitoring/`、`e2e/`、`tests/`、`__tests__/`、`test/`、`public/`、`server/`、`deploy/`、`tools/`、`.github/` | 源码/受维护目录：主前端与后端、数据库 schema、仓库脚本、监控、端到端与单元测试、静态资产、服务端、部署配置、内部工具与 CI 配置 | ✅ 可改（仍遵守 AGENTS.md 铁律） | 已在 README 结构树/正文或自动清单相关章节登记；本行用于补全“顶层目录登记表”权威清单，避免被误判为未登记残留 |
| `src/` | 主仓源码（App Router 页面/组件/lib/hooks/stores 等；与上述 `7zi-frontend/`、`7zi-backend/` 并存） | ✅ 可改（仍遵守 AGENTS.md 铁律） | 2026-12-14 r5 补登：此前仅在正文以 `src/lib/...` 引用、未在首列登记；源码以 `src/` 为主仓实现，子项目目录为并行/历史实现，勿混淆引用方 |
| `reports/` | 顶层报告归档（审查/审计/巡检与历史阶段报告；与 `docs/reports/` 为不同目录） | ✅ 可改 | 2026-12-14 r5 补登：目录自带 `README.md`；注意本表首列此前未登记该顶层目录，勿误判为残留；`docs/reports/` 仍为现行唯一文档报告归档目录（见上「文档收录规则」R187-D），新增报告应入 `docs/reports/`，勿往顶层 `reports/` 放新流水账 |
| `archive/`、`data/`、`state/`、`promotion/`、`project-log/`、`commander/`、`xunshi-inspector/` | 归档/数据/状态/运营辅助类目录 | ⚠️ 谨慎 | 历史归档与运行状态混存；改动前先确认用途与引用方，不作为正式文档索引逐文件登记 |
| `exports/`、`backups/`、`logs/`、`coverage/`、`dist/`、`cron-reports/`、`playwright-report/`、`test-results/`、`mem9/`、`WORKSPACE/`、`.local-archive/`、`.clawhub/`、`.openclaw/`、`.tasks/`、`.vercel/`、`.next/`、`node_modules/` | 运行时/生成物/缓存/本地状态目录 | ⚠️ 谨慎 | 产物目录，不索引；`.local-archive/` 为本地 patch 备份（已在 `.gitignore` 忽略）。勿将生成物误判为源码残留，也勿手改构建产物 |

> 备注：`docs/` 目录本身已由上方 `AUTO-DOCS-INDEX` 自动区块完整登记，本表不重复列举。
> `docs/archive/` 在本仓**不存在**（已在 `docs/INDEX.md` 中声明），无需登记。
- 历史 DEV_TASKS 流水账归档见 [`reports/archive-2026/`](../reports/archive-2026/)（按 `reports/archive-<YYYY>/` 约定，2026-12-12 起迁入，根目录仅保留近批次）。
