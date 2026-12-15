# MEMORY.md - 7zi.com 电商平台长期记忆

**最后更新**: 2026-10-19 07:05 UTC  
**维护者**: AI主管（OpenClaw）  
**主人**: 宋琢环球旅行

---

## 📦 项目概述

| 属性 | 值 |
|------|-----|
| **项目名称** | 7zi.com 电商平台 |
| **当前版本** | v1.14.2 |
| **部署地址** | 7zi.com (172.67.184.212 / 104.21.59.229) |
| **测试地址** | bot5.szspd.cn (182.43.36.134) |
| **本地环境** | bot6 (本机，OpenClaw 运行节点) |
| **Windows测试机** | 36.133.22.15 (RDP:3389, Administrator) |

---

## 🛠️ 技术栈

| 类别 | 技术 | 版本 |
|------|------|------|
| **框架** | Next.js | 16.2.4 |
| **UI库** | React | 19.2.4 |
| **语言** | TypeScript | 5.x |
| **状态管理** | Zustand | 5.0.12 |
| **PWA** | @ducanh2912/next-pwa | 10.2.9 |
| **测试** | Vitest | 4.1.2 |
| **包管理** | pnpm (优先) / npm (次选) | - |

### 项目结构
- `src/` - 主源码 (18个子目录)
- `7zi-frontend/` - 前端子项目 (26个子目录，有独立 node_modules)
- `tests/` - 测试文件 (27个子目录)
- `docs/` - 文档 (14个子目录)
- `memory/` - 记忆文件
- `archive/` - 归档 (12个子目录)
- `reports/` - 报告输出
- `botmem/` - Bot记忆 (34个子目录，~1.3GB)
- `backups/` - 备份 (12个子目录)
- `exports/` - 导出数据 (1185个文件)

---

## 🚨 已知的紧急问题

### 🔴 最高优先级

1. **TypeScript 测试文件类型错误** (2026-10-19 新发现)
   - 目录: `src/lib/db/__tests__/`
   - 文件: `enhanced-db.test.ts`, `index-analyzer.test.ts`, `optimization-init.test.ts`, `user-preferences.test.ts`
   - 错误类型:
     - `EnhancedDatabase` 缺少 `DatabaseConnection` 的属性: `queryRows`, `exec`, `prepare`, `pragma`, `batch`
     - `clearPerformanceMetrics` 未定义
     - `getMetrics` 不存在于 `DatabaseConnection` 类型
     - `IndexInfo.reason` 属性不存在
     - `delete` 操作符不能用于只读属性
     - `mockRejectedValueOnce` 方法不存在
   - 影响: 测试文件无法通过 TypeScript 类型检查
   - 解决方案: 修正测试文件中的类型引用，或更新 `DatabaseConnection` 接口定义

2. **双锁文件冲突**
   - 同时存在 `package-lock.json` (lockfileVersion 3) 和 `pnpm-lock.yaml` (lockfileVersion 9.0)
   - 问题: npm install vs pnpm install 可能行为不一致
   - 建议: 统一使用 pnpm，删除 package-lock.json

3. **npm audit 安全警告** (2026-10-19 确认)
   - 63 个漏洞 (3 low, 31 moderate, 26 high, 3 critical)
   - 主要高危依赖:
     - `vite 8.0.0-8.0.15`: UNC path 处理导致 NTLMv2 hash 泄露, Windows 路径绕过
     - `ws 7.0.0-7.5.10 || 8.0.0-8.20.1`: 内存泄露 + DoS 漏洞
     - `engine.io-client`, `socket.io-adapter`: 依赖有漏洞的 ws 版本
   - 建议: `npm audit fix` (非破坏性修复优先)

---

## 🔌 API提供商状态

| 提供商 | 模型 | 状态 | 备注 |
|--------|------|------|------|
| **MiniMax** | MiniMax-M2.7 | ✅ 正常 | 默认模型 |
| **glm-4.7** | 智谱GLM-4.7 | ❌ 过期 | 需要续费 |
| **deepseek-v3** | DeepSeek V3 | ❌ 过期 | 需要续费 |

> **注意**: 仅 MiniMax 可用，其他模型需续费后才能使用

---

## 👤 主人信息

| 属性 | 值 |
|------|-----|
| **名称** | 宋琢环球旅行 |
| **角色** | 人类用户，团队最高决策者 |
| **权限** | 下达任务、参加会议、一票否决、查看所有汇报 |
| **时区** | Europe/Berlin (GMT+2) |

---

## 📜 最近完成的工作

### 2026-10-19 - 心跳检查 + 文档更新 (本次)
| 任务 | 类型 | 状态 | 产出 |
|------|------|------|------|
| 心跳检查 | 系统 | ✅ 完成 | 发现 TypeScript 测试文件类型错误 |
| MEMORY.md 更新 | 文档 | ✅ 完成 | 添加新问题、清理过期项 |
| HEARTBEAT.md 更新 | 文档 | ✅ 完成 | 添加待处理 TypeScript 问题 |
| 日记更新 | 文档 | ✅ 完成 | 记录本次心跳检查 |

**本次发现**:
- ✅ **image.ts 已删除并提交**: 原紧急问题已解决
- ⚠️ **TypeScript 测试错误**: `src/lib/db/__tests__/` 目录存在类型不匹配问题
- ⚠️ **npm audit 警告**: 63 个安全漏洞待修复
- ✅ **系统状态正常**: 磁盘73%使用，内存正常，Docker/PM2/Nginx 运行正常

### 2026-05-12 - 心跳检查 + 系统清理
| 任务 | 类型 | 状态 | 产出 |
|------|------|------|------|
| 心跳检查 | 系统 | ✅ 完成 | 系统状态正常 |
| 僵尸进程清理 | 运维 | ✅ 完成 | 清理10个vitest进程，负载从15+降至5.0 |
| TypeScript 错误统计 | 开发 | ✅ 完成 | 41 errors, 579 warnings |
| Git 状态审查 | 开发 | 🔴 待处理 | 多个文件待提交 |

**关键发现**:
- ⚠️ **API阻塞持续 224+ 小时**: volcengine rate limit + glm-4.7 token过期
- ⚠️ **所有子代理任务失败**: 共10+个子代理任务因API阻塞而失败
- ✅ **MiniMax API 正常**: 主管直接执行时使用MiniMax可用
- ✅ **系统负载恢复**: 清理僵尸进程后从15+降至5.0
- ✅ **7zi.com 正常**: HTTP 301 重定向正常

### 2026-05-11 - 子代理任务批量失败 (API阻塞)
| 任务 | 类型 | 状态 | 产出 |
|------|------|------|------|
| TypeScript 修复 | 开发 | 🔴 失败 | API阻塞 |
| 测试覆盖率提升 | 测试 | 🔴 失败 | API阻塞 |
| 代码优化 | 开发 | 🔴 失败 | API阻塞 |
| 文档更新 | 文档 | 🔴 失败 | API阻塞 |
| Bug修复 (多任务) | 开发 | 🔴 失败 | API阻塞 |

### 2026-05-10 (May 10) - 子代理调度尝试
| 任务 | 类型 | 状态 | 产出 |
|------|------|------|------|
| Git健康检查 | minimax | 🟢 运行中 | - |
| 依赖健康检查 | bailian | 🟢 运行中 | - |
| 文档健康检查 | minimax | 🟢 运行中 | - |
| 内存清理 | bailian | 🟢 运行中 | - |

### 2026-05-09 (May 9) - 系统健康与深度分析
| 任务 | 类型 | 状态 | 产出 |
|------|------|------|------|
| 项目结构扫描 | 系统检查 | ✅ 完成 | dev-project-scan-20260509.md |
| 系统健康监控 | 系统检查 | ✅ 完成 | dev-health-monitor-20260509.md |
| 日志分析 | 系统检查 | ✅ 完成 | dev-log-analysis-20260509.md |
| 代码质量审查 | 开发 | ✅ 完成 | dev-code-review-20260509.md |
| 性能深度分析 | 开发 | ✅ 完成 | dev-performance-deep-20260509.md |
| Evomap 技能检查 | 系统检查 | ✅ 完成 | dev-evomap-check-20260509.md |
| API 错误调查 | 开发 | ✅ 完成 | api-error-investigation-2026-05-09.md |
| 记忆库健康审计 | 整理 | ✅ 完成 | memory-audit-2026-05-09.md |

### 2026-05-07 (May 7)
| 任务 | 类型 | 状态 | 产出 |
|------|------|------|------|
| 安全漏洞修复 | Bug修复 | ✅ 完成 | REPORT_SECURITY_FIX_0507.md |
| TypeScript any 审计 | 代码优化 | ✅ 完成 | REPORT_TS_ANY_AUDIT_0507.md |
| API 测试覆盖率 | 测试编写 | ✅ 完成 | REPORT_API_COVERAGE_0507.md |

---

## 📋 待处理事项

### 🔴 紧急 (需立即处理)
- [ ] **修复 TypeScript 测试错误**: `src/lib/db/__tests__/` 目录类型不匹配
  - 涉及文件: `enhanced-db.test.ts`, `index-analyzer.test.ts`, `optimization-init.test.ts`, `user-preferences.test.ts`
  - 错误数量: ~10 个类型错误
- [ ] **npm audit 修复**: 63 个安全漏洞 (3 critical, 26 high)
  - 可用命令: `npm audit fix`
- [ ] 更新 Evomap Gateway (deadline 已过)

### 🟡 中期 (本周内)
- [ ] 清理 coverage-*.json 临时文件 (~500MB)
- [ ] 清理 logs/archive/ 会话临时文件 (2.4MB)
- [ ] 清理 .bak 备份文件
- [ ] 添加临时文件到 .gitignore
- [ ] 配置日志轮转 (防止 evomap-heartbeat.log 无限增长)
- [ ] 监控 Volcengine API 使用量和限流情况

### 🟢 长期 (本月内)
- [ ] 解决 TypeScript 架构债务 (221 @ts-nocheck, 452 any)
- [ ] 提升 API 测试覆盖率 (当前25%)
- [ ] 清理 botmem/ 旧session数据 (1.3GB)
- [ ] 归档或清理 exports/ 旧文件
- [ ] 续费 glm-4.7 和 deepseek-v3 API
- [ ] 调查 missing_env_fingerprint 问题

---

## 🔐 SSH 服务器清单

| 服务器 | IP | 用户 | 密码 | 用途 |
|--------|-----|------|------|------|
| **7zi.com** | 198.44.179.155 (源站) / 104.21.59.229 (CF) | root | `${SSH_PASSWORD}` | 主网站部署 |
| **bot5.szspd.cn** | 182.43.36.134 | root | `${SSH_PASSWORD}` | 测试机器 |
| **bot6** (本机) | - | root | - | OpenClaw运行 |
| **Windows测试机** | 36.133.22.15 | Administrator | `${WINDOWS_PASSWORD}` | RDP:3389 |

### SSH 认证注意
密码统一存放在 `.env.secrets`（已 gitignore），使用前先加载：
```bash
source ~/.openclaw/workspace/.env.secrets
sshpass -p "$SSH_PASSWORD" ssh root@7zi.com
```
> 历史 commit 曾含明文密码，已在 HEAD 清除；如需彻底清理需重写 git 历史。

---

## 📊 项目健康评分 (2026-10-19 更新)

| 维度 | 评分 | 说明 |
|------|------|------|
| 系统资源 | 🟢 8/10 | 磁盘73%，内存正常，无僵尸进程 |
| 进程健康 | 🟢 9/10 | Docker/PM2/Nginx 正常，vitest 已清理 |
| 依赖完整性 | 🟡 6/10 | 双锁文件冲突，npm audit 63漏洞 |
| Git状态 | 🟢 9/10 | 分支正常，仅 heartbeat-state.json 待提交 |
| 记忆系统 | 🟢 8/10 | MEMORY.md已更新，记忆文件正常 |
| 配置一致性 | 🟡 6/10 | 双包管理器可能造成问题 |
| 磁盘使用 | 🟡 6/10 | botmem 1.3GB, exports 1185文件 |
| **总体** | **7.5/10** | ✅ 系统稳定，需关注代码质量 |

> ✅ **改进**: 系统资源问题已解决，vitest 僵尸进程已清理

---

## 📝 记忆文件索引

| 文件 | 日期 | 说明 |
|------|------|------|
| memory/2026-10-19.md | Oct 19 | 日志归档、架构/运维/研究报告 |
| memory/2026-05-12.md | May 12 | 心跳检查、系统清理、TypeScript统计 |
| memory/2026-05-11.md | May 11 | 子代理任务启动 |
| memory/2026-05-10.md | May 10 | 子代理调度、API阻塞 |
| memory/2026-05-09.md | May 9 | 晚间任务、系统健康分析 |
| memory/2026-05-07.md | May 7 | 开发任务执行报告 |

> 2026-05-08.md 每日记忆文件缺失 (5/9前未创建)

---

*最后更新: 2026-10-19 07:05 UTC*

---

## 📋 第23轮派发（2026-10-30 01:38）

- 上一轮 T260/T261 **从未真正执行**（文件 mtime 仍是 10-25，仓库零改动）。教训：派发后必须 `subagents list` 回验 running，不能只信任务书里的 session id。
- 本轮 6 个并行子代理（全部已回验 running）：T260R/T261R（重派去重实现）、T262（billing 零测试）、T263（config-center 4893 行仅 1 测试）、T264（OT vs CRDT 双栈审计）、T265（A2A 协议 + 鉴权漏洞）。
- 新发现的调度盲区：T240 技术债审计只扫了「未使用导出」和「重复代码」，**没扫测试覆盖率空白** —— billing/config-center 这类大面积零测试模块因此长期漏网。后续审计需补覆盖率维度。
- T260 的陷阱：`repository.ts` 比 `repository-optimized-v2.ts` 多导出 `mapRowToAgent`，直接 `export *` 会丢导出。
- T264 的关键事实：CRDT 栈 `src/lib/collab/` **全仓无生产 import**（只有自己的 5 个测试），OT 栈 `src/lib/collaboration/` 才是事实标准（websocket 生产路径在用）。两栈 `Operation` 同名但语义不同。

---

## 📋 第40轮派发（2026-11-01 16:09）—— 调度器 cron

- **上一轮（T320–T324，10:40 派发）从未真正执行**：无 T32x_报告.md、仓库对应路径零改动。原因：Token Plan 429 限额，上一轮三个 subagent session 的最后一条消息都是 `429 已达到 Token Plan 用量上限`。
- **教训固化**：派发后必须 `subagents list` 回验 status=running（本轮 5 个全部回验通过），且**不能只信任务书里写的基线数字** —— 本轮主管自己跑了 4 组 vitest 实测基线再写进任务书。
- 主管实测基线（16:09–16:15）：search 59 failed/185 passed(244)；workflow 35/712(747)；monitoring+backup+agents 69/1290(1359)；realtime+perm 3/169(172) —— 合计约 **166 条失败**。
- 本轮 5 个并行子代理（T320 search / T321 workflow / T322 backup+agents / T323 monitoring / T324 realtime+permissions-v2），**写入路径完全互斥**，任务书 `DEV_TASKS_20261101_1609.md`。
- 新增铁律 #11：子代理遇 429 立即停止并写报告，不许反复重试烧时间。

### R143 收口 + A2A 评审纠偏（2026-12-10 10:50）
- R143 四路全绿收口：T796 34/34、T797 26/26（根因：测试文件 mock 掉 useLocalStorage 导致四键合并/零落盘，移除 mock 用真 hook）、T798 26/26、T799 38/38，合计 124/124，双树 diff 干净。
- A2A 安全评审的 S1「withA2AAuth 未挂载」在 workspace 实际已全量挂载（registry/[id]/heartbeat/jsonrpc/queue 均用 `src/lib/agents/a2a/auth.ts` 的 `withA2AAuth`）；7zi-frontend 树用 `authenticateJWT` 401 先行。vendor 树的旧 route.ts 是过期副本WORK区外。
- 唯一真实代码缺陷已修：heartbeat 的 load 更新 unregister+register 竞态 → 新增 `updateLoad(agentId, load)`（InMemory + FileAgentRegistry + AgentRegistry 接口 + heartbeat 路由），新增 4 条回归测试 `t804-update-load.test.ts`，双树同步。回归验证：改前 66 failed（493 passed）→ 改后 62 failed（497 passed），净增恰等于 4 条新测试，零退步；其余 62 条均为既存失败（heartbeat 测试 18 条无凭据请求期望 404 但实际 401、jsonrpc 集成 27、task-store 7、boundary 7、route 3）。
- 文档：`A2A_PROTOCOL_V2_IMPLEMENTATION.md` 描述 `src/lib/a2a/`，但生产路由走 `src/lib/agents/a2a/`，两实现签名/语义不同；`FileAgentRegistry.flush()/load()` 仍为空占位，持久化声明与生产不一致。
- 未采纳评审其余项：Redis 后端/限流/审计/分页/指标均为大设计变更，建议 owner 定方向后另派。

### R144 收口（2026-12-10 11:0x）
- T801 performance-waterfall-enhanced：79/79 双树全绿（报告 T801_报告.md）。
- T802 useCollaboration：70/70 双树全绿（workspace 连跑 2 次稳定；报告 T802_报告.md）。本轮续做修了 9 条与源码行为不一致的断言（未改被测源码）：auth:unauthorized 后状态被 disconnect 覆盖为 disconnected；connect_error 后状态 reconnecting；T802-15/16 缺 connect()；并锁定一个真实 hook 缺陷——重连定时器进 attempting 后守卫永拒后续排程（attempts 恒 1、上限/封顶不可达），最小修复方向见报告第二节第 6 项，建议另派修复任务。
- T803 api-wrapper（单树，部署树无此文件）：tsc 该文件错误数 0，47/47 通过（报告 T803_报告.md，含 53 条错误五类根因与真实签名核实）。
- R144 合计 196/196（79+70+47），双树 diff 干净（T803 单树除外，已标注）。

### T802 useCollaboration 死锁已修（2026-12-10 11:0x 续）
- 根因：重连定时器置 reconnectionStateRef='attempting' 后从不复位（仅 connect 成功复位），connect_error 的 attempting 分支只清 isReconnectingRef 未清 ref，scheduleReconnect 守卫恒拒 ⇒ 第二轮起永不排程，attempts 恒 1、上限/封顶不可达；且 shouldReconnect=false 分支未清 isReconnectingRef。
- 修复 2 处（+6 行，双树同步）：attempting 分支转发前复位 ref='idle'；禁用重连分支落定 error 时清 isReconnectingRef。
- 验证：stash 修复后 T802-48/53/54/69 恰 4 条失败；恢复后 71/71 连跑 3 次稳定；新增 T802-71（auth_error 落定后手动 reconnect 回归）。R144 合计更新为 197/197（79+71+47），部署树 T801+T802 150/150。T802_报告.md 第六节已更新。

### A2A heartbeat 测试鉴权修复 + 剩余失败定性（2026-12-10 11:1x）
- heartbeat route.test.ts 18 failed → 22/22 passed：根因是测试从未带凭据（路由有 withA2AAuth 守门）。采用真实校验路径（beforeEach 设 A2A_API_KEYS、请求带 x-api-key、afterEach 还原），不 mock 鉴权；新增 1 条无凭据 401 回归。双树同步。
- A2A 域剩余 44 失败已定性（非鉴权套件缺口）：jsonrpc 三套件 37 条（21× 期望 200 实得 401——其 withA2AAuth mock 形态与真实签名不符，另有 500/解析错误码 -32700 vs -32600 等契约漂移）；task-store-priority-async 7 条中至少 2 类为真实源码缺陷（deleteTask 未清 priority/async-status 辅助索引、注入 clock 未被 create/markCompleted 使用）。
- 建议另派：A) task-store 两缺陷小修+测试；B) jsonrpc 三套件契约对齐（先以 route.ts 源码为准统一 mock 形态再逐条核）。
- 附带发现：部署树 `/root/7zi-project` 此前缺 `src/lib/agents/a2a/auth.ts`（heartbeat route 引用 withA2AAuth 无法解析，测试 0 用例收集失败 Failed Suites）；已同步该文件（其依赖 `@/lib/auth/service`、`@/lib/logger` 部署树均存在），部署树 heartbeat 22/22 通过。此前「双树 diff OK」结论未覆盖该文件的缺失，现已补正。

### A2A task-store 两缺陷已修（2026-12-10 11:2x，承接上一条）
- `src/lib/agents/a2a/task-store.ts`（+22/-3，双树同步）：① deleteTask 未清 taskWithPriority/asyncTaskStatus，删除后按优先级/异步状态仍可查到已删任务（cleanupOldTasks 经 deleteTask 连带受影响）；② 无注入时钟，create/markCompleted 用墙钟 new Date()、cleanupOldTasks 用 Date.now()，与注入时钟不一致导致边界用例全灭。修复：可选构造参数 `now: () => number = Date.now`（兼容既有 new InMemoryTaskStore() 单例与 getTaskStore），nowIso()/cleanup 全走该时钟；deleteTask 补清两索引。
- 验证：stash 修复后恰 7 failed|19 passed（即原 7 条），恢复后 26/26；tsc 该文件 0 错误；部署树任务套件 26/26（该测试文件此前仅 workspace 未跟踪，本次一并同步）。A2A 域现 37 failed|523 passed，剩余全部为 jsonrpc 三套件契约漂移（mock 形态/错误码/500），待另派对齐。

### A2A jsonrpc 契约对齐收口（2026-12-10 11:3x，承接上一条 B 派）
- 三套件 37 failed → 全绿（70/70 jsonrpc，连跑 3 次稳定）。根因分四类并逐项修：
  1) route：空/空白 body 先于 JSON.parse 拦截为 -32600/400（原 SyntaxError 落 -32700）；畸形 JSON 才 -32700；批量改逐项独立校验（混合批次不再整批塌陷）；确定状态码映射统一——仅 -32700/-32600→400、-32603→500，其余应用错误（-32601/-32602/-32001 等）留在 200 信封内（原 -32601→404、typed 错经 route catch 塌成 500）。
  2) handler：catch 保留 typed A2A 码（-32001/-32002/-32004 原样透传），Missing required field → -32602 INVALID_PARAMS；原先全部塌成 -32603 是远端 500 的根源。
  3) 集成套件鉴权：由名不副实的 validation mock 改走真实 A2A_API_KEYS + X-API-Key（36 处请求头，beforeAll/afterAll 还原环境变量）；未动 auth 层。
  4) 旧契约锁定更新：route.test 状态期望（404/400→200）、boundary T10（-32603→-32001）、handler 单测 4 处 typed 码、task-store 测试 createdAt→status.timestamp（既存 tsc 错误）；cancel 成功用例改为直接播种非终态任务（经 message/send 的任务被真实 executor 同步跑完 completed，取消正确返回 NOT_CANCELABLE）。
- 同步中发现并收敛部署树分叉：registry/queue/registry-[id] 三路由在部署树为无鉴权旧版（无 withA2AAuth、无 scoped 可见性过滤、无数组校验、无 id 回显、无覆盖守卫），且 auth.ts 此前缺失——已同步 workspace 实现。双树 A2A 域最终：workspace 560/560、部署树 447/447（部署树少 3 个 workspace-only 测试文件，测试数差异属文件缺失非失败）；tsc 触及文件 0 错误。

### R145 收口（2026-12-10 11:49，双树 190/190）
- T804 pipeline 52、T805 budget-parser 57、T806 useTaskRealtime 43、T807 useFormValidation 38；workspace 连跑 2 次稳定、部署树全绿。
- T804 发现：部署树缺整模块 `src/lib/data-pipeline`（仅剩 __tests__ 空目录）——已补拷 7 源文件收敛；且 workspace 中 pipeline.ts 本身未被 git 跟踪，待主人裁决是否纳管。
- 锁定源码缺陷（未修，待排期）：pipeline dryRun 仍真实调 sink.quarantine、resolveConfig 浅展开 undefined 覆盖默认；budget-parser NaN/Infinity 穿透校验、strict 仅影响 tolerance>1；useTaskRealtime subscribeToUser 无过滤+assignedTo 无守卫抛错、maxUpdates:0 被 || 吞成 50、无 unmount 清理；useFormValidation 初始不校验、 validateOnChange=false 时残留旧错误、异步校验不支持。

### R146 收口（2026-12-10 11:5x，双树 162/162）
- T808 event-builder 51、T809 LogParser 32、T810 prometheus 30、T811 notification-hooks 49；双树全绿。
- 部署树四源文件均为旧版（LogParser 657 行 nginx 残缺版等），已同步 workspace 实现；T810 另有编译产物 prometheus.js 遮蔽 .ts（CJS require 无法解析 @/ 别名）——主 Agent 已移出该 .js（备份 /tmp/deploy-stale-backup/），建议后续全树巡检同类 .js/.ts 双胞胎。
- 锁定怪癖（未修）：event-builder clone/peek 浅拷贝共享引用、criticalSeverity 无条件覆写 level；LogParser apache 行被 nginx detect 误判、Application 对空/垃圾仍返对象(confidence 0.6)、CustomRegex 纯位置捕获 fields 恒 {}；prometheus 无注册表/无 histogram 产出、eventloop_lag 写死 0、带标签指标 HELP/TYPE 逐样本重复。

### R147 收口（2026-12-10 12:15，双树 204/204）
- T812 analytics 47、T813 compliance 62、T814 memory-optimizer 52、T815 AnalysisEngine 43；双树全绿。
- 部署树 8 源文件旧版已收敛（audit 两件 + memory-optimizer/lru-cache + AnalysisEngine/LogStorage/types）。
- 锁定怪癖（未修）：analytics limit=0 不截断、趋势桶 [point,point+dur) 丢边界事件、未知 level 使 byLevel=NaN；compliance 安全事件无风险因子、sanitizeReport 旧版改入参；memory-optimizer **evictOneEntry 空实现+快照条件可致死循环**（非空超限 setWithSize）、覆盖双计内存；AnalysisEngine error_rate 分支双重不可达、kmeans 恒报 score=10、extends EventEmitter 却从不 emit。
- T815 覆盖率：Stmts 98.88% / Funcs 100%；T813 compliance 100%/100%/95.7% branch；T814 99.13%。

### 心跳降级根因定性（2026-12-10 12:16）
- heartbeat degraded（连续错误 3→）根因：主模型 MiniMax-M2.7-highspeed 与 OR-fallback-nemotron **同时**日配额耗尽 429（`free-models-per-day-high-balance`，1000/日 remaining=0），failover-switch 检测正常但无处可切（probes 均为 429）。日重置 **2026-12-11 08:00 CST**。对策：给主会话配不可达日配额外的付费/第三通道，或接受至明晨的降级窗口（网关心跳端点本身 200，仅心跳 LLM 路径断）。期间 R148 等直测工作不受影响（OpenClaw 主会话通道在）。

### R148 收口（2026-12-10 12:2x，双树 196/196）
- T816 SearchApi 48、T817 alert-manager 47、T818 metrics-collector 64、T819 LogAggregator 37；双树全绿。部署树 6 源文件旧版已收敛。
- T819 端到端真链路结果与锁定怪癖详见 T819_报告.md。
- 心跳仍因双通道日配额 429 降级（重置 2026-12-11 08:00 CST），与测试工作无关。

### R149 收口（2026-12-10 12:4x，双树 173/173）
- T820 LogStorage 38、T821 LogCollector 46、T822 web-vitals 37、T823 realtime-dashboard 52；workspace 与部署树总验全绿，相关源文件 SYNC-OK。
- T821 定性包含 Q1 无内容去重、Q2 Stdout stop 不还原 console 拦截、Q3 Http 硬编码 3000 且无鉴权/批量上限、Q4 tail 语义、Q5 截断后不采集；另有 1 次未留名间歇失败，主 Agent 连续多轮隔离复跑全绿，定性为端口/fs.watch 时序 flake，不应当作确定性逻辑失败。
- 既有 collector 测试复核 32/32（20+5+7）。

### R150 收口（2026-12-10 12:5x，双树 208/208）
- T824 audit query-service 63、T825 db/index-unified 48、T826 collaboration-handlers 53、T827 useRealtimeNotifications 44；workspace 与部署树总验全绿。部署树四份被测源及 db-performance 依赖已按 workspace 权威版收敛（收敛前 204/208，4 例失败均因部署树旧源码：mergeOptions、leave catch、性能日志包装×2）；原件备份 /tmp/r150-source-backup/。
- 锁定怪癖摘要：query-service 分页无校验（pageSize=0 → totalPages=Infinity、负 pageSize 尾切）、QueryBuilder.first() 永久改写分页；db prepare().get() 无行返回 undefined 与类型声明不符、batch 同步语义与 Promise 声明不符、UNIQUE 409 分支因 message 匹配错误恒不可达、prepare 编译错误原生逸出；collaboration create_session 不 join 房间、disconnect 清理循环为空、畸形 payload 零校验；useRealtimeNotifications 无去重、markAsRead 无条件 -1、部分 handler 解构畸形 payload 直接抛 TypeError。

### R151 收口（2026-12-10 13:1x，双树 199/199）
- T828 notification-provider 54、T829 sentry 46、T830 utils/dom 51、T831 use-performance 48；workspace 与部署树总验全绿（收敛前后均绿）。部署树四份源码已按 workspace 权威版收敛复核，备份 /tmp/r151-source-backup/。
- 锁定怪癖摘要：notification-provider 对 null 消息及 member 缺 payload 直接抛 TypeError、`enableBrowserNotifications` props 未被使用；sentry captureMessage 忽略 context.user、startTransaction 在 v10+ 为空壳仅 warn 返回 null；dom addClassWithDelay 的 cleanup 在触发后会移除已添加类；use-performance 的 useRenderPerformance 因 effect 顺序 duration 恒为 0、重渲染后不再记录。

### R152 收口（2026-12-10 13:3x，双树 216/216）
- T832 anomaly-detector 46、T833 monitoring-wrapper 53、T834 api-error-logging 73、T835 inp-optimization 44；workspace 与部署树总验全绿（收敛前后均绿）。部署树五份源码已按 workspace 权威版收敛复核，备份 /tmp/r152-source-backup/。
- 锁定怪癖摘要：anomaly-detector 的 checkAnomalyZScore 不可导入（仅 detectAnomalyZScore）、baseline 缓存后永不重算、常数数据 stdDev 被 ||1 强制为 1、stdDev=0 永不异常；monitoring-wrapper 慢请求阈值参数硬编码 2000、所有错误恒告警、checkErrorRate 在 try 内可升级为 handler 错误；api-error-logging 的 logApiError 未 await response.json()（context.error 为未决 Promise）、getRetryDelay 无上限无钳制、sanitizeBody 不进数组、capture 恒新建 ApiError 丢弃原 message；inp-optimization 的 runInIdle 每次 yield 重跑整个任务、initINPOptimizations 非幂等、batchDOMUpdates 单个抛错中断后续。
### R153 收口（2026-12-10 13:59，双树 194/194）
- T836 lcp-optimization 40、T837 query-analytics 47、T838 task-parser-integration 60、T839 useWorkflowDraft 47；workspace 总验 194/194。部署树初验 188/194（T837 六例红，源于部署树 query-analytics/query-builder 陈旧，缺纯列解析/JOIN 别名/空白归一化修复）；五份题目源码按 workspace 权威版收敛（备份 /tmp/r153-source-backup/）后部署树复验 194/194。
- 锁定怪癖摘要：lcp-optimization 在 jsdom 下 link.as 不反射致 dedup 选择器永不命中（重复调用增殖）、preconnect/fonts/init 无 dedup、markLCPElement 忽略入参只取最后一条 entry、loadJSWhenIdle 回退恰 2000ms；query-analytics 的 getRecommendedIndexHint 文案与 createSql 不一致（省 _join_/_order 段，指向不存在的索引名）、不可解析条件静默跳过、GROUP BY 带点列整列丢弃、withIndexHint 覆盖非累积且空串被 build 吞掉；task-parser-integration 的 parseWithCodeGeneration 全占位（忽略 input、建议恒 []、analysis 分支不可达）、WorkflowCodeGenerator 持 CodeEnhancer 从不使用、fillTemplate 对内置模板无效、generateFixes 缺 location 抛 TypeError、nodeType 大小写敏感未知回落 default；useWorkflowDraft 零 localStorage（走 IndexedDB DraftStorage 内存 fake）、autoSaveInterval=0 不禁用（直传 setInterval(fn,0)）、triggerAutoSave 仅暂存、autosave 触发 onAutoSave 不触发 onDraftChange、loadDraft 吞错返 null 而 save/delete/clear 重抛、存储不可用时 refreshDraftList 静默 no-op、init 不自动恢复 currentDraft。
### R154 收口（2026-12-10 14:05，双树 191/191）
- T840 performance-monitor 40、T841 global-error-handlers 38、T842 number-i18n 49、T843 breakpoints 64；workspace 与部署树总验均 191/191。部署树 performance-monitor 仅 catch 参数名差异（e vs _e），已按 workspace 权威版收敛（备份 /tmp/r154-source-backup/），其余三份源码双树一致。
- 锁定怪癖摘要：performance-monitor 的 getMetricRating 未知名（含 INP）恒 good 且阈值用 <=、areAllMetricsGood([])=true、getPerformanceSummary 的 CLS issue 文案误拼 ms 且 INP 计 poor 不生成 issue、observe() 抛错时 observer 不入列、FID 不注册；global-error-handlers 的 dev 下 unhandledRejection 直接 process.exit(1)（与注释意图矛盾）、uncaughtException 延迟 1000ms 退出、仅手动清标志后可重复注册（handler 累积）、无清理函数导出、浏览器 error 对跨域 "Script error." 捕获新 Error 且不 preventDefault；number-i18n 的 formatCurrency options.currency 静默覆盖参数 currency、formatFileSize 临界值显示「1,024 KB」不升位且 PB 封顶、formatNumberShort 的 999.6→「1,000」与 999950→「1,000K」取整溢出、±Infinity 落入最大档（∞ PB / ∞T）；breakpoints 无 xs 档（<640 时 getCurrentBreakpoint 返回 sm 兜底）、SSR 下 isBelow/isAtLeast 双 false 且 getCurrentBreakpoint 兜底 'md'、未知键双谓词均 false。
### R155 收口（2026-12-10 14:19，双树 194/194）
- T844 web-vitals-db 51、T845 data-import-export 47、T846 useResponsive 62、T847 useGitHubData 34；workspace 总验 194/194。部署树初验 186/194（T845 八例红：常量与参数化 LIMIT 缺失、parseCSV 空行收口差异——部署树源码陈旧）；三份源码（data-import-export/useResponsive/useGitHubData）已按 workspace 权威版收敛（备份 /tmp/r155-source-backup/）后部署树复验 194/194。web-vitals-db 双树一致。
- 锁定怪癖摘要：web-vitals-db 的 data/ 目录不存在时 init 抛错（仅打日志称自动创建）、重复 init 替换旧连接泄漏旧 handle、只传 offset 无 limit 拼出非法 SQL 抛错、getStats 的 avgValue 实为字母序末位 rating 组的均值（poor 组）、avgScore 按指标而非记录平均、非法 rating 字符串无校验原样落库；data-import-export 的 tables=undefined 记错后 for-of 抛 TypeError、batchSize=0/NaN 因 falsy 短路判合法、parseCSV 短行 undefined.startsWith 抛 TypeError、getSupportedTables 返回副本、未知表 getTableSchema 返回 {}；useResponsive 的 swipe 严格大于阈值才触发且 absX===absY 平局不触发、touchTarget 只给 minSize 时输出 'undefinedpx'、longPress 重复按下不清旧定时器致双触发、onTouchMove 只清定时器不调 onPressEnd、useIsTouchDevice 仅挂载时读一次；useGitHubData 的 refresh 内三端点各自 .catch 吞错使 error 恒 null、lastUpdated 仍设置（外层 setError 分支不可达）、token falsy 时无 Authorization 头、mergeActivities 的 issue 作者取 assignee 而非 author。
### R156 收口（2026-12-10 14:31，双树 169/169）
- T848 websocket-manager 45、T849 useBatchSelection 36、T850 query-cache 44、T851 query-executor 44；workspace 总验 169/169。部署树初验 164/169（T850 四例 + T851 一例红：query-cache 旧版 _getCacheKey 仅放值类型不放值本身、having 仅文本、同毫秒淘汰失效；query-executor 结果缓存淘汰受害者错误——淘汰最新而非最旧）；三份源码（useBatchSelection/query-cache/query-executor）已按 workspace 权威版收敛（备份 /tmp/r156-source-backup/）后部署树复验 169/169。websocket-manager 双树一致。
- 锁定怪癖摘要：websocket-manager 为 37 行存根——getState 恒 'disconnected'（状态机纯装饰）、connect/disconnect/send 全为 no-op 不发事件、url 参数完全未用、emit 中 handler 抛错中断后续且活迭代（emit 期间新注册者同次被调用）；useBatchSelection 的 toggleItem 超 max 时状态不变但仍通知、deselectAll/selectAll 重复调用每次通知、exitSelectionMode 已退出时仍清空并通知、未知 id 进入 selectedIds/count 但不进入 selectedItems、items 收缩后过期 id 留在计数中；query-cache 的 DEFAULT_TTL 从未被读取（条目永不因 TTL 过期）、满容时对已有 key 再 set 也先淘汰致 size 先 99、subqueries 不进 _getCacheKey、get/set 完全忽略 db 参数；query-executor 的 offset=0/limit=0 经 falsy 判定不拼 LIMIT/OFFSET 子句、select 空数组拼出 'SELECT FROM t'、batchUpdate/batchDelete 空 conditionColumns 拼出尾随 'WHERE '、batchInsert 列序取首行且后续行多余列被忽略、prepare 失败时 errors 每行同一错误实例、stmt.all 抛错时不写结果缓存、TTL 边界 now-ts===ttl 判过期。
### R157 收口（2026-12-10 14:47，双树 194/194）
- T852 service-unified 62、T853 bundle-optimizer 51、T854 useNotifications 37、T855 metrics-aggregator 44；workspace 总验 194/194。部署树初验 193/194（仅 T852 一例红：部署树 service-unified 缺 dummy-hash 防枚举调用且独有访客升级导出）；收敛 service-unified/useNotifications 后部署树 T852 整文件因缺 ./password 模块无法加载，补齐 password.ts（部署树原缺此文件）后复验 194/194（备份 /tmp/r157-source-backup/）。
- 锁定怪癖摘要：service-unified 的 verifyJwtToken 缺 JWT_SECRET 时 catch-all 吞为 null 不打日志、hasAll([]) 恒 true 与 hasAny([]) 恒 false（真空值）、loginUser 非 active 状态先于密码校验、refreshToken 轮换返回 null 时 UnifiedAppError 直抛不包装、authenticateToken 对 inactive 用户先 revoke 再返 null、resetPassword 的 token 校验先于密码强度；bundle-optimizer 的失败 Promise 被永久缓存不驱逐（同步抛错则相反未占槽位）、low 优先级的重复调度靠 Promise 缓存才去重、injectPreloadLink 无去重重复追加、font 不设 crossOrigin 外其余类型亦不设、failedChunks 硬编码恒 0、collectBundleMetrics 只收 .js 且路径含 /_next/static/chunks/ 的条目；useNotifications 的空 title/message 原样保留、运行时 options.type 覆盖快捷函数的 type 字面量、max 减小不立即截断下一次 add 才生效、max=0 恒为空、损坏 JSON 与非数组 JSON 均走 catch 空列表、写入错误时状态仍更新；metrics-aggregator 的 percentiles 越界 p 钳制值但保留原始键、standardDeviation 对单元素+错误预计算均值时 sample=0 而 population>0、预计算均值 0 被 honoured、负 stdDev 使 zScore 符号翻转无守卫、stdDev=0 时 zScore 恒 0 永不异常。
- 排除注记：agent-cli.ts（import 即执行 program.parse 的 CLI 入口、无导出面）与 collab-types.ts（纯类型文件零运行时代码）经核实不可直测，未派发。
### R158 收口（2026-12-10 14:59，双树 191/191）
- T856 error-enhanced 53、T857 ProjectCard 55、T858 PerformanceCharts 46、T859 CompilerDashboard 37；workspace 总验 191/191。部署树初验 188/191（T856 三例红：部署树 error-enhanced 的回首页用 window.location 而非 router.push）；三份源码（error-enhanced/PerformanceCharts/CompilerDashboard）已按 workspace 权威版收敛（备份 /tmp/r158-source-backup/）后部署树复验 191/191。ProjectCard 双树一致。
- 锁定怪癖摘要：error-enhanced 恢复成功页全为硬编码中文不走翻译（错误页走 next-intl）、error.message/digest 不泄漏进可见 DOM、空 digest 等同无 digest、恢复态按钮同样 push('/')、dev 环境才 console.error 且顺序为横幅→信息→堆栈→摘要；ProjectCard 语言严格 locale==='zh'（zh-CN 等回退英文）、slug 不经 encodeURIComponent 且 href 无 locale 前缀、未知分类徽章类名含字面量 undefined、空 viewDetails 经 || 回退、重复 tech 名双 chip 且 key 警告；PerformanceCharts 的 chartType='line'/'bar' 仅渲染 ResponsiveContainer 空壳（未实现）、Tooltip.formatter 对字符串入参产出 'NaN'（parseFloat+toFixed）、非数非串入参产出 ['0.00','Value']、gradientId 在 name 缺省时为 gradient-default；CompilerDashboard 的 mode='all' 无对应 option 但 banner 仍现、点击开关只翻转 state 不重调 getReactCompilerConfig、扫描为 2000ms 硬编码模拟延迟且扫描中按钮 disabled 仅靠属性（handler 无守卫）。
- 排除注记：agent-cli.ts、collab-types.ts 及各 example(s) 文件经核实不可直测/非生产面，未派发。
### R159 收口（2026-12-10 16:05，双树 177/177）
- T860 CategoryFilter+CategoryFilterWrapper 81、T861 PortfolioGrid 43、T862 server-init/bootstrap/SchedulerClient 68（20+48）；workspace 与部署树均全绿，源码双树一致，未同步任何源码。
- 锁定怪癖摘要：CategoryFilterWrapper 的 onCategoryChange 是死代码（未挂事件也未透传给 CategoryFilter，CategoryFilter 本身不收回调）→ startTransition 永不执行 → isPending 恒 false → 外层 opacity-50 分支不可达；locale==='zh' 为严格等号（zh-CN/zh-TW/空串全落英文）；未知 activeCategory 无兜底（5 项全为非激活样式）；labels[labelKey] 无兜底（空串渲染空链接）；CategoryFilter href：all→/portfolio 无 query，其余→/portfolio?category=<key>。PortfolioGrid：空数组且无 emptyMessage 时渲染空网格而非空态（分支条件为 length===0 && emptyMessage）；有项目时 emptyMessage 被忽略；labels 缺省时以 undefined 下发；key 取 project.id 重复即 React same key 警告；空态分支与 locale 无关。server-init：副作用发生在模块求值期（import 前计数 0），同注册表只求值一次，vi.resetModules 后再次触发。SchedulerClient：locale 参数被解构为 _locale 丢弃，不透传给 Dashboard。
- 重大源码缺陷锁定：bootstrap.ts 的 sentry 动态导入路径 '@/../../sentry.server.config' 在仓库 '@'→src 别名下解析到仓库上级目录（真实文件在仓库根），vite transform 期即报解析失败 → bootstrap.ts 在 vitest 下无法直接 import；且 bootstrap.ts 未被任何 layout 引用（死代码），故生产也不暴露。T862 以「源码契约断言 + 报告标注缺陷」方式锁定，未改源码。
### R160 收口（2026-12-10 16:05，双树 221/221）
- T863 audit-websocket 55、T864 environment 53、T865 StarRating 57（components 根目录那个，与 components/rating/StarRating.tsx 是两个不同文件）、T866 redis-client 41；workspace 与部署树均全绿。
- 部署树源码差异（已记录，未同步）：components/rating/ 下 RatingList.tsx（部署树有 useCallback 包裹 effect、fetch 带 headers、perPage 依赖）、RatingStats.tsx（多 FC import）、ReviewItem.tsx（多 Reply 接口/Input/HelpfulVote）、StarRating.tsx（`stars` vs `_stars` 变量名）——工作区为新版，部署树为旧版；本轮 T865 测的是 components/StarRating.tsx，不受影响。
- 锁定怪癖摘要：environment 的 PORT 非数值 → api.port 为 NaN（无 NaN 校验）、DATABASE_URL 被 dev/test/prod 三份配置共用；redis-client 未配置 REDIS_URL/REDIS_HOST 时 getRedisClient() 返回 undefined 且每次调用都重复 logger.warn（不缓存 undefined）、URL 分支 options 不含 host/port/password/db；audit-websocket 同 id 重复 addSubscriber 覆盖旧 send（Map.set）、removeSubscriber 不存在 id 为 no-op、60s 归零 recentLogs 但 totalLogs 不变、10s 推 stats_update、recentLogs 默认上限 100 且总队列上限 1000、shutdown 后单例可重新获取且状态干净；StarRating 恒渲染 5 个 button、aria-pressed === (rating >= starNumber)、type=button 不误触提交。
### T867 补派收口（2026-12-10 16:10，双树 64/64）
- T867 db/feedback 64 例（参数化 16），workspace 与部署树均全绿，源码双树一致（未同步源码）。
- 锁定源码现状（12 条，只锁不改）：initializeFeedbackTables 实际 db.exec 调用 24 次（6 表 + 18 索引，任务书原述 2 次有误）；getFeedbackStatistics/getRatingStatistics 对 queryRows 结果 [0].count 无空数组保护 → 空表直接抛 TypeError；AVG 为 0 与 null 走同一 falsy 分支无法区分「无数据」与「真实 0 分」；rating_distribution 出现 1..5 之外的 rating（如 6）会被原样追加，键数不再固定为 5；无 filters 时 SQL 为 'FROM ratings ' 带尾随空格，与有 filters 时的拼接方式不统一；by_target_type 无 WHERE 时用 'WHERE true' 兜底且 params 传 undefined 而非 []；只传 target_id 而不传 target_type 时 target_id 过滤被静默丢弃；helpful_ratio 分母走 helpful_votes 全表不受 filters 影响。
### R161 收口（2026-12-10 16:50，双树 451/451）
- T868 event-builder 87、T869 log-aggregator helpers 202、T870 AlertManager 78、T871 RoomList 84；workspace 与部署树均全绿。被测源码四者中仅 helpers.ts 有差异（仅类型 import 行：部署树多 LogEntry/AggregateResult/AggregateBucket，无行为差），未同步源码。
- 覆盖方法论转向：全量 coverage 扫描 1500s 超时未完成，改用 **import 图谱扫描**（解析所有测试文件的 import specifier 与源码集合求差集）→ 找出 102 个 ≥40 行的零直接 import 测试文件，按规模与双树一致性筛出本轮 4 个。
- 锁定怪癖摘要（只锁不改）：event-builder 的 setter 全部用 truthiness 守卫（null/'' 被当未提供）、withMessage('')/withId('') 抛错、无运行时枚举校验（非法值原样透传）、clone() 不拷贝 user/request/resource/error（共享引用）、只给 resourceId 时 type 落 'unknown'。helpers 22 条缺陷：formatBytes 负数→'NaN undefined'、≥1024^6 下标越界→'1 undefined'；formatDuration 边界不连续（59999→'60.00s'）与秒位进位溢出（3599999→'59m 60s'）、NaN→'NaNh NaNm'、负数不归一化；formatNumber 无千分位（123456→'123.5K'）、Infinity→'InfinityB'、负数不参与阈值分支；parseTimeRange 大小写敏感（'LAST 1 HOUR' 抛错）、单日期走本地时区与 formatTimeRange 的 UTC 口径不一致、相对时间跨月溢出（3-31 'last 1 month'→3-02）；parseLogLevel 不 trim；getLogLevelWeight 非法级别返 undefined；createAggregation 的 ...options 展开在最后可覆盖必填字段；calculatePercentile 为 ceil(p/100*n)-1 上偏无插值；retry(attempts=0) 会 throw undefined；throttle/debounce 返回值被丢弃恒 undefined 且无尾沿/取消；truncate 在 maxLength<suffix.length 时输出长度反超；deepMerge 数组整体覆盖而非合并。AlertManager：字符串字段+比较型 operator 恒不匹配、非数字阈值恒 false、非数字 value 兜底为 0 永不触发、正则带 g 标志 lastIndex 残留致重复命中漏计、同毫秒同 ruleId 重复（哈希仅 ruleId+Date.now()）、getAlertHistory 的 limit=0 被当 falsy 忽略。RoomList：遮罩点击不关闭（未绑 onClick）、房间卡片是 div+onClick 无 role/tabIndex/键盘事件（不可键盘访问）。
### R162 收口（2026-12-10 18:03，双树 352/352）
- T872 LogParser 102、T873 SearchApi 124、T874 LogCollector 66、T875 LogAggregator 60；workspace 与部署树均全绿，被测源码四者双树逐字节一致，未同步任何源码。log-aggregator 子系统六块（helpers/alerting/parser/search/collector/aggregator）至此全部有直测。
- 锁定怪癖摘要（只锁不改）：LogParser 的 extractLevelFromJson 未映射即返 undefined（与 extractLevel 的回退不一致）、detectFormat 把 nginx combined 判成 apache、工厂探测顺序 json→nginx→apache 致 apache common 行走 nginx 解析器后返回 null（对 apache common 行完全失效）、config.pattern 自定义正则字段固定绑定 match[1..9]（组数不足时 message 拼出 'undefined undefined - undefined'）、ApplicationLogParser 兜底 confidence=0.6>0.5 被 validate 判有效、CustomRegexParser 非法正则构造期不校验而 parse 时抛 SyntaxError。SearchApi 继承 EventEmitter 却从不 emit（事件只走私有 _listeners 数组，api.on 永收不到）、highlightEntry 传空搜索词使高亮完全失效、缓存命中时 took 被改写为 0、pagination.limit 不做 maxResults 上限钳制、matchFilter 未实现 notin/exists/missing/startswith/endswith/regex、评分只用 request.filters 而查询串解析出的 level 过滤不参与打分。LogCollector 的 id 不去重、listen(3000) 硬编码（httpEndpoint/bufferSize 配置未用）、文件缺失时建空文件+tail 语义、截断不采集、doStop 不还原 console.*、工厂未知类型抛错、error 事件无监听时抛错；三子类 collect() 异步生成器在 fake timers 下悬挂未覆盖（同构 Base 生成器逻辑已覆盖）。LogAggregator 的 getHealth().checks.storage 硬编码 true（故障分支不可达）、stored===0 时跳告警评估但仍派发 log_stored(count=0)、parseEntries 就地 mutate 后返回原引用、storage 的 batch 转发依赖 instanceof EventEmitter、start() 的 already-running 幂等保护在函数最前不重复注册。

### R165 收口（2026-12-11 更新）
- R165-A (T884) 已完成并已提交 HEAD 71c7bebe84 + 9b80f97ca2：5 源文件修复，src 非测试源码 tsc 错误 23→4（全仓 856→836）；主管复验 tsc（--incremental false）与 T884 一致。5 文件已同步至部署树 /root/7zi-project（备份 /tmp/r165-source-backup/，逐文件 diff SYNC-OK）。
- R165-B 已补齐（2026-12-11 11:05）：T885-repository-v2.test.ts 32 例 + T886-wallet-repository.test.ts 48 例，合跑 80/80 全绿（连跑复验）。两文件均显式 unmock 真实 better-sqlite3（全局 setup 假库不认 IS NULL/OR、通用 ORDER BY、SUM/GROUP BY）。过程中发现真缺陷并已修连接层 exec 注释拆分（src/lib/db/connection.ts：多语句按 `;` 切分时剥离语句头注释行，避免注释吞掉首条 CREATE/INDEX）。仅锁现状的怪癖：set 唯一约束含可空 tenant_id 时重复分配不去重；reward/refund 均委托 deposit（type=deposit，仅 metadata.type 区分）；getTransactions 仅传 endDate 时被忽略；generateId 用连字符（wallet-<uuid>）。T886 在真库需补 agents 父表 + 触发器自动补父行（FK 已开），属测试夹具，不改生产代码。
- R165-C 仍未完成：文档版本不一致（package.json 1.14.2 vs README v1.14.4 章节）待确认口径后再改；utils 去重未做。
- 结论：R165-A/B 收口，C 待决策。不得标记 R165 全绿。

### R220 收口（2026-12-14 06:30，任务生成器 cron de175e7e）
- 本轮 3 路并行（T1111/T1112/T1113），号段与既有 T1102–T1107 及并行 cron `2a4c61fb` 错开。任务书 `DEV_TASKS_20261214_0613_R220.md`，提交：`6fe1adb3ab`(T1111) / `82ac1ef400`(T1112) / `49550a4e1d`(T1113) / `c242ed70c5`(任务书)。**未 push**。
- 主管复验：三份新测试合跑 **270 例全绿**（T1111 65 / T1112 94 / T1113 111）；连同同目录既有测试合跑 **13 文件 450 例全绿**，无回归；`tsc --noEmit` **0 错误**（改前改后同为 0）；无 `any`/`@ts-ignore`/`@ts-expect-error`。
- **T1111 真实缺陷修复**：`src/lib/api/issues-write.ts` 403/429 分支原用 `new Date(parseInt(resetHeader,10)*1000).toISOString()`，当 `x-ratelimit-reset` 非纯数字串（经 CDN/网关改写为 HTTP-date 的真实场景）时 `parseInt`→NaN→**RangeError: Invalid time value**，被 `callGitHubIssuesApi` 外层 catch 吞掉 → **403/429 速率限制退化为通用 500**，客户端丢失 429 语义。新增导出 `parseRateLimitReset(raw)`：只接受纯数字串 + `Number.isSafeInteger` + Date 可表示范围三重校验，非法一律返回 null 走通用文案（绝不抛错、绝不把 429 变 500）。同时修掉 `parseInt('123abc')`→123 的部分解析缺陷（静默输出看似正常实则错误的重置时间，比 RangeError 更隐蔽）。主管用 tsx 实测 10 组输入确认。
- T1112：`RealtimeService.ts`（254 行）此前**无任何测试直接 import**，API 路由测试把它整个 `vi.mock` 掉 → 核心推送逻辑零覆盖。补 94 例，语句/分支/函数/行覆盖均 100%，源码改动 0 行。
- T1113：`RoomView.tsx`（608 行）此前**无任何测试直接 import**，`RoomManager.test.tsx` 把整个 RoomView mock 掉 → 房间主视图 UI 零覆盖。补 111 例，源码改动 0 行。
- 锁定怪癖摘要（只锁不改）：RealtimeService 单例事件监听不可解绑、getStats 的 workflowSubscriptions/executionSubscriptions 计的是**订阅维度数（workflowId 数）而非客户端数**（多客户端订阅同一 workflow 该值不增）、重复 registerClient 同 id 覆盖（Map.set）、send 抛错自动摘除客户端、相对 import './index' 可被别名 mock 命中；RoomView 的 `onLeaveRoom` 是**不可达死 prop**（全文件仅接口声明+解构，无调用点，RoomManager 也未传）、`formatTime` 对**未来时间返回「刚刚」**（负差值）、7 天边界为 `days < 7`（不含 7）、超 7 天走 `toLocaleDateString` **不含年份**、房间类型标签仅三档（chat→聊天/task→任务/**其余全→项目**）但图标 6 种齐全、**头部成员/设置按钮把 React 事件对象当布尔参数传给 store 的 `toggle*Panel(show?)`**（后果：面板只能开不能关）、reactions 每个 reaction 一个按钮且各自重复渲染聚合计数（同 emoji 可重复加）、回复引用不渲染被回复内容、房间缺 `lastActivity` / 消息缺 `timestamp` **render 阶段直接抛 TypeError**（无判空）、`MessageItem` 的 `currentUserName` 被解构为 `_currentUserName` 未使用。
- 部署树：未同步 —— `/root/7zi-project` 最后提交为 2026-10-19 旧快照，`7zi-frontend/src/app/api/issues/` 目录**根本不存在**，T1111 改动的 `src/lib/api/issues-write.ts` 在部署树无对应文件。

### R222-B 类型债收口（2026-12-14 15:10，T1119-B1~B6，已 push f7e5022540）
- 6 份测试文件类型债全部清零，隔离提交并已推 origin/main：`f011759e36`(B2 t681-health-a) / `6118868341`(B3 t654-keyboard-shortcuts) / `337d34e9f4`(B4 T814-memory-optimizer) / `dfea25bd13`(B5 T773ErrorBoundaryWrapper) / `50f9622218`(B6 t659-api-coverage) / `f7e5022540`(B1 mcp-registry-coverage)。基线 `9b816e1a15`。
- 主管复验：**6 files / 192 tests 全绿**（mcp 41 / t814 52 / t659 30 / T773 25 / t681 24 / t654 20）；全量 `tsc -p tsconfig.test.json` 错误 **481 → 388（-93）**，六份目标文件各自 0 错误；未新增 any / @ts-ignore / @ts-expect-error；生产源码改动 0 行。
- 四类根因与修法（可复用于后续类型债批次）：
  1. **Partial 配置字面量当完整配置用**（t681）：`RetryConfig`/`CircuitBreakerConfig` 字段全为必填，测试只写 `{enabled:false}` → 补齐全部必填字段（禁用分支下运行时无害）。
  2. **`(x as never)['privateMethod']()` 不可调用**（t654）：`never` 索引访问结果不可调用 → 改用显式签名的窄化辅助函数 `invokeHandler(mgr, ev)`，内部 `as unknown as { handleKeyDown: (e: KeyboardEvent) => void }`。
  3. **泛型类少给类型参数**（T814）：`MemoryAwareLRUCache<string>` → `<string, unknown>`（TS2558 Expected 2 type arguments）。
  4. **抛错组件被当 JSX 组件**（T773）：`function Boom(...): never` —— 显式标注返回类型 `never` 后 TS 2786 消除（`Boom` 总是抛错，可用作 JSX 组件）。
- **重要教训（编排层）**：本轮首批 6 个子代理中 **4 个因 API 限流零产出失败**、2 个跑满 26 分钟零落盘被判定卡死；主管改为「自己动手 + 精确错误清单 + 预先给出根因假设」后，4 份文件（22+17+13+13=65 处错误）在主线程一轮内全部收口。另两个子代理（T1125/T1126）报「完成」但产出为截断空话、文件未动——**子代理完成事件必须以落盘文件/提交为准，不采信叙述**。

### R225 收口（2026-12-14 15:16，T1125/T1126 补测，已 push 28e4ec8db9）
- **纠正前判**：T1125/T1126 子代理不是空报告——search-filter（94+42 例）与 escalation-policy（34 例）直测早已真实存在且全绿；此前误判源于报告被截断且我未先核文件时间戳。教训：判子代理产出先看落盘文件/行数/测试结果，报告长短不可靠。
- 既有覆盖已高：search-filter 89.11%、escalation 91.54%（语句）。补聚焦补测两份并隔离提交：`845245b032` T1125-search-filter 21 例、`28e4ec8db9` T1126-escalation-policy 11 例；五份合跑 **202 例全绿**，覆盖率升至 search-filter **97.05%**（分支 91.56%）、escalation **98%**（分支 88.8%）；生产源码改动 0 行。
- 锁定怪癖摘要（只锁不改）：① highlightSearchTerm 拼音分支用**带空格**的 toPinyin 串（'deng lu xi tong'），连续拼音查询 'denglu' 在高亮侧永不命中（searchItems 侧用 toCompactPinyin 故能命中，两侧不一致）；② EscalationPolicy 的 step.repeat 在单步策略下被守卫挡死——executeStep 末尾推进到无下一步时 isComplete=true，repeat 回调首查 !isComplete 直接返回，重复执行永不触发（多步策略下在非末步应可达，未穷尽验证）；③ 默认三策略（Critical priority=100）对 critical 告警总命中，匹配测试必须先 disableDefaults 否则断言被默认策略污染。
- 剩余未覆盖（均为防御性短路径，低价值）：search-filter 行 57（extractOptions 空数组内部调用方已挡）、359/369/392（pinyinMatch 的 !isPinyin / compact 未命中细节）、928（applySearchFilterSort 空 items）；escalation 行 501/509/635（executeStep 的 onAlertUpdate 返回 null 分支与 repeat 守卫内层）。

### R226 收口（2026-12-14 16:18，测试类型债第二批 6 份，已 push 1c8befd888）
- 6 份测试文件类型债清零，7 个隔离提交：`6d104d3a53` webhook-plugin / `d6438a3e96` utils-object / `e536b54e3e` T822-web-vitals / `a0042fb827` unified-supplement / `79b732cbb7` auditlog-lifecycle-t558 / `ef6d4e887f` t553-timeout-retry / `1c8befd888` utils-object 嵌套补收。主管复验：**本批 6 份 144 例全绿**，定向 tsc 0 错误；全量 388→339（-49，中间版本）；生产源码改动 0 行。
- 新增五类根因（可复用）：
  1. **泛型参数用 `never` 反而废掉 input**：`plugin.execute<never, T>('act', {...})` → `input?: never` 退化成 `undefined`，报 TS2345 "not assignable to parameter of type 'undefined'"。正解是传**真实输入类型**（`execute<CreateEndpointInput, WebhookEndpoint>`）。
  2. **`Partial<T>` 是浅层的**：`deepMerge(target, {cfg:{port:443}})` 里 Partial 只作用到顶层，嵌套 `cfg` 仍需完整形状 → 嵌套 source 必须按真实契约 cast（`as unknown as Partial<{cfg:{host;port;opts:{tls;retry}}}>`）。另：显式给 `T` 时 target 也必须满足 T，target 侧也要 cast。
  3. **构造参数形状错配**：`new MemoryAuditStorage(100)` 真实签名是 `options?: {maxEvents?: number}` → 改 `new MemoryAuditStorage({ maxEvents: 100 })`。
  4. **throw-only handler 推断 never**：无 return 的 async handler 推断 `Promise<never>`，包装器原样透传后调用点报 "Expected 0 arguments" + "Property 'status' does not exist on type 'never'" → 显式标注 `(): Promise<NextResponse>`。
  5. **overload 首参为 `(...args: never[])`**：`withUnifiedErrorHandling` 的泛型重载 `T extends (...args: never[]) => Promise<NextResponse>` 会让零参 handler 推出零参 wrapper，调用 `handler(req)` 报 TS2554 → handler 必须声明一个 `NextRequest` 形参以命中第二段 overload。
- **环境教训（重要）**：本机 7GB 内存 / 4 核，多个 worker 同时跑 `tsc -p tsconfig.test.json` 会 **OOM**（`Reached heap limit`）且输出文件为空 → 误读成 "total=0 全部通过"。可靠做法：① 用临时 tsconfig 只 include 目标文件做定向检查（继承主配置的 paths/types）；② 用 `setsid` 让 tsc 脱离会话独立跑，避免被工具超时 SIGTERM 杀掉；③ 任何 tsc 结果必须先看文件非空 + 退出码，再解读数字。

### R227 收口（2026-12-14 16:36，测试类型债第三批 4 份，已 push e3fb9e2179）
- 4 份清零隔离提交：`d5174362b2` t661-gateway-utils-management / `a2f0be609f` middleware-rbac-coverage / `89a4b98229` T912-translations / `e3fb9e2179` redis-adapter。复验：**107 例全绿**，定向 tsc 0 错误；生产源码 0 改动。
- 新增四类根因（可复用）：
  1. **`ConstructorParameters<typeof fn>[0]` 对普通函数是 never**：`createManagementApi` 是函数不是类，`ConstructorParameters` 取不到 → 改用真实导出类型 `Partial<ManagementApiConfig>`（或 `Parameters<typeof fn>[0]`）。
  2. **mock 返回值形状错位（dict vs getter）**：测试的 `dict()` 返回「取配置的函数」而真实契约 `getTranslations` 要返回「可调用 + raw」的字典对象 → 改测试工厂返回 `TranslationDictLike = ((key:string)=>string) & {raw}`，`vi.fn(async () => dict(...))` 才匹配 `GetTranslationsFunction`。注意：implementation 里 `as TranslationDict` 的 cast 让运行时一直能跑，类型错只在门面。
  3. **值被当类型用**：`let adapter: RedisAdapter` 其中 RedisAdapter 是导出的 class 值 → 这在 TS 里其实应可作类型，但测试文件里它被当作「值导入后用作类型」触发 TS2749（原文疑似导入方式为 `import { RedisAdapter }` 值导入却在类型位使用且与同名 interface 冲突）→ 正解 `InstanceType<typeof RedisAdapter>`；同理 `(err as StorageError)` → `(err as InstanceType<typeof StorageError>)`。
  4. **handler context 可空性双签名**：同一 okHandler 同时喂给 `withUserAuth`（context 非空）与 `withOptionalAuth`（context 可为 null），mock 参数声明 `RBACUserContext | null` 可双吃；访问 `mock.calls[0][1]` 需 `!` 收窄，`permissionContext` 为可选字段再加一层 `!`。
- 编排提醒：本轮别的 session 在并行改动 multi-agent（T1138 已自报全绿）与 worktree-audit 超时——工作区是移动靶；以 HEAD/origin 对齐 + 定向 tsc 文件计数为准，不被他人总数波动干扰。

### R228 收口（2026-12-14 17:20，测试类型债第四批 5 份，已 push 8119c66820）
- 5 份清零隔离提交：`2959b0ae29` T878-RedisClusterClient / `2fc0189c57` cross-tenant / `f9864382ae` R197A-cross-tenant / `a1974e3182` T901-ai-integration / `8119c66820` T933-settings-error。复验：**103 例全绿**，定向 tsc 0 错误，生产源码 0 改动。（注：中间有 `d0f2958778` 别人收口 T1141-T1143 的提交垫底，HEAD 仍新进 5。）
- 新增六类根因（可复用）：
  1. **`ReturnType<typeof vi.fn>` 在 vitest 4 不可调用**（TS2348）：其类型是 `Mock<Procedure | Constructable>` 联合 → 统一用 `Mock<(...args: any[]) => any>` 表达可调用假方法。
  2. **`vi.fn<T, Args>` 双参签名已失效**（TS2344/TS2635）：vitest 4 的 `vi.fn` 只收函数类型单参 → 用 `Mock<(req: RouteRequest) => RouteDecision>`；同理 `vi.fn<() => void>()` 在本仓版本下给 JSX props 时仍报不匹配，改法见第 6 条。
  3. **枚举字段用字符串字面量**（TS2322）：`TenantUserContext.role/tenantRole` 是 `TenantMemberRole` 枚举、plan/status 同理——测试里 `'owner'`/`'member'`/`'professional'` 全部不赋值 → 给测试常量显式标注 `: TenantUserContext` 并用真实枚举值；同理 `CrossTenantInviteRequest.role`、`CrossTenantTransferRequest.targetRole`。
  4. **number → 枚举无重叠**（TS2352）：`0 as ModelConfig['status']`（ModelStatus 枚举）→ 直接用 `ModelStatus.AVAILABLE`，不要 cast 数字。
  5. **`new Map()` 泛型推断选错重载**（TS2769）：期望值 `new Map([['a', 1], ['b', 'two']])` 被推断成 `Map<string, number>` 而实际值是混合类型 → 显式 `new Map<string, string | number>(...)`。
  6. **组件 props 缺 children**（TS2322 `Property 'children' does not exist`）：`ErrorBoundaryProps` 根本不声明 children，组件也不渲染子内容——测试却传 children 验证「错误态不渲染」。测试层收口：`const XWithChildren = X as ComponentType<Props & {children?: ReactNode}>`，不动生产类型；是生产类型与调用方预期不符的真实缺口，长期应给 ErrorBoundaryProps 补 `children?: ReactNode`。
- 旁路审计（别的 session，只读）：docs-audit 断链 0、命令 0 失效（4 处计数过期：INDEX 1062/216/504 与 README v1.14.1 日期冲突）；security-audit 真实 .env 未被跟踪（0600）、`.gitignore` 覆盖完整，1 处低风险（`docs/cicd-pipeline.md:1055` 私钥模板 base64 行待 gitleaks 复扫）；deps-audit 称工作区 665 个未提交改动、根/src 与 7zi-frontend/src 双树分叉——属在制品，未触碰。

### R229 收口（2026-12-14 17:22，测试类型债第五批 6 份，已 push 30ea5d6170）
- 6 份清零隔离提交：`1b3f40f3f7` t681-health-b / `a0e6d40319` rate-limit storage / `d7bf303c27` T870-AlertManager / `d277fb5360` t651b-parser-helpers / `cac9aac99c` t748-permission-dashboard / `30ea5d6170` FeedbackManagementPanel。复验：**215 例全绿**，定向 tsc 0 错误，生产源码 0 改动。
- 本批根因多为前几批已见类型的复现（再次验证可复用）：Partial 配置缺必填字段（health-b 同 health-a）；`vi.fn` 工厂参数约束（`(k:string)=>Promise<...>` 不满足 `(...a:unknown[])=>unknown`，改 `(...a:any[])=>any`）；spy 回调参数隐式 any 给显式 `(c: unknown[])`/`(t: string)`；`throttle(fn as never)` 让返回值变 never→`vi.fn<(...args: unknown[]) => unknown>()`；`find(...)[n]`、`calls.at(-1)[0]`、裸数组索引 `[0]` 需 `!` 或 `as unknown[]` 收窄。
- 进度：五批累计清掉约 190 处（481→约 290 中间估算；工作区有他人改动，全量以定向计数为准）。剩余大头在 audit-log storage（'auth' 非 AuditEventCategory）、T820-log-storage、multi-agent-resource-cleanup（T1138 未跟踪在制品，勿碰）。

### R230 收口（2026-12-14 17:42，测试类型债第六批 2 份，已 push 1f721d6020）
- 2 份清零隔离提交：`d0ef746d46` memory-storage / `1f721d6020` T820-log-storage。复验：**80 例全绿**，定向 tsc 0 错误，生产源码 0 改动。
- 本批根因：
  1. **虚构分类字符串**（TS2322/TS2339）：测试用 `'auth'` 当 `category`，但 `AuditEventCategory` 合法值是 `'user'|'system'|'business'|'security'|'compliance'|'data'|'admin'`，`byCategory.auth` 也不存在。改测试分类为 `'security'`（含 makeEvent 默认、writeBatch、filter.categories 查询、byCategory 断言四处一致）；`tags: ['auth']` 是自由字符串保持不动。教训：先查类型联合成员再写夹具，别凭语义直觉造值。
  2. **箭头表达式体回传 push 的 number**（TS2322 `Type 'number' is not assignable to type 'void | Promise<void>'`）：`addEventListener((e) => events.push(e))` 在严格模式下不满足 void 回调签名 → 改块式 body `(e) => { events.push(e); }`，与测试里其他监听器写法一致。
- 旁路审计汇总（已分别向主人同步要点）：docs 断链 0/命令失效 0（仅 4 处计数过期）；security 真实 .env 未跟踪、0600（低风险 1 处：cicd-pipeline.md:1055 私钥模板行待复扫）；deps 称根 src 与 7zi-frontend/src 双树分叉、四份同名 package.json、665 个未提交改动——归属未确认前不触碰；build 全绿（typecheck/lint/build 均 0，仅 1 lint unused-var + 14 Turbopack 动态路径警告）。

### R231 收口（2026-12-14 17:50，测试类型债第七批 5 份，已 push 7d19193f7c）
- 5 份清零隔离提交：`27a9272c52` T912-translations / `da7b86d4a5` permissions-core / `e592682fc0` middleware-rbac-coverage / `42f14adc9f` builtin-plugins-t686 / `7d19193f7c` redis-adapter（t661-gateway-utils-management 复验无错误、无 diff，未单独立提交）。复验：**232 例全绿**，定向 tsc 0 错误，生产源码 0 改动。
- 本批根因：
  1. **零参 async gt 不是 GetTranslationsFunction**（TS2345）：测试 gt 写成 `async () => makeDict(...)`，但真实签名是 `(config:{namespace,locale}) => Promise<TranslationDict>` → 全部 gt 显式标注 `: GetTranslationsFunction` / `vi.fn<GetTranslationsFunction>(...)`（注意第 90 行有一份裸 `async (): Promise<never>` 漏标，被定向 tsc 抓出后补上）。
  2. **虚构 Role 字面量**（TS2345）：`hasRole(user, 'editor')` —— `Role` 是枚举 ADMIN/MANAGER/MEMBER/GUEST/VIEWER，字符串意图是「按 name/id 比较」→ `'editor' as never` 收口（被测逻辑本就是字符串相等）。
  3. **mock.calls 元组收窄**（TS18048/TS2532）：`handler.mock.calls[0][1]` 两级都可能 undefined → `calls[0]![1]!`；okHandler 已声明 `(req, RBACUserContext | null)` 签名所以元组不空。
  4. **okFetch 的 vi.fn 元组为 []**（TS2493）：零参实现让 `mock.calls[0][1]` 无元素 → `vi.fn(async (..._args: unknown[]) => ...)`。
  5. **动态 import 后类型丢失**（TS2749）：`await import(...)` 解构出的 `RedisAdapter`/`StorageError` 只是值 → 加 `as typeof import(...)` 后 `InstanceType<typeof ...>` 才可用。
  6. **全量 tsc OOM**（exit 134）：8GB 机器跑 `tsconfig.test.json` 全量会 abort；改为每批只建定向 tsconfig 增量验证，稳定可靠。

### R231 收口（2026-12-14 17:50，测试类型债第七批 6 份，待 push 7d19193f7c 系列）
- 6 份清零：`27a9272c52` T912-translations / `da7b86d4a5` permissions-core / `e592682fc0` middleware-rbac-coverage / `42f14adc9f` builtin-plugins-t686 / `7d19193f7c` redis-adapter / t661-gateway-utils-management（定向复核 0 错误）。复验：6 份定向 tsc 0 错误、**232 例全绿**，生产源码 0 改动，工作区 699 个他人未提交改动原样保留。
- 本批根因：
  1. **零参异步 gt 不符合函数类型签名**（T912）：`GetTranslationsFunction = (config:{namespace,locale}) => Promise<TranslationDict>`，裸 `async () => dict` 零参箭头与之不兼容 → 标注 `const gt: GetTranslationsFunction = ...` / `vi.fn<GetTranslationsFunction>(...)`。
  2. **虚构枚举字面量**（permissions-core）：`hasRole(user, 'editor'/'r1')` 而 `Role` 枚举只有 ADMIN/MANAGER/MEMBER/GUEST/VIEWER；被测逻辑是 name/id 字符串比较 → 字面量 `as never` 收口（同 R230 教训：先查枚举成员）。
  3. **mock.calls 元组为 []**（builtin）：`vi.fn(async () => ...)` 零参使 `mock.calls[0][1]` 报 TS2493 → 改 `vi.fn(async (..._args: unknown[]) => ...)`。
  4. **动态 import 解构失去类型**（redis-adapter）：`const { RedisAdapter } = await import(...)` 使 `typeof RedisAdapter` 退化 → 解构后断言 `as typeof import('../storage/redis-adapter')`，同理 StorageError。
  5. **可选上下文断言**（middleware-rbac）：`ctx.permissionContext` 可能 undefined 处补 `!`；handler 签名需含 `| null` 的 context。
- 事故教训（如实记录）：中途一次定向 tsc「无输出」曾被误判为通过——实际 tsconfig 已被删、grep 空转；后用显式 include 列表重跑确认 exit 0/0 行才定案。今后定向复核必须看 exit code 与错误计数，不认静默。
- 全量 tsc（tsconfig.test.json）本机 OOM（exit 134，8GB 内存）；后续全量统计需在内存充足环境或分片跑。

### R232 收口（2026-12-14 17:55，测试类型债第八批 12 份，已 push 3e7e9b8db4）
- 12 份清零隔离提交：`59f4985d4f` SearchFilter / `3e6b449710` T773ServiceWorker / `95aa0fe7f4` t412-boundary / `4560ff3fd3` T1111-issues / `94cc0aed7d` R193B-types-schemas / `94735a40b3` t704-retention / `cf95f07528` T845-billing / `9b1893d165` T670-debug-audit / `5ec12314d0` unified-error / `c3c53f0750` logger-coverage-t709 / `9a2226b0e0` coverage-extra / `3e7e9b8db4` escalation-render-extra。复验：**415 例中 413 绿**，定向 tsc 0 错误，生产源码 0 改动。
- ⚠️ **t704 有 2 个既有功能失败**（stash 复跑未改版同样失败，非本批引入）：`t704-csv-import parses quoted fields...` 与 `header-only file imports 0 records...`（`res.success expected false to be true`，均在 importFromCSV 路径）。类型部分已清零，功能失败待另案排查。
- 本批根因：
  1. **memo() 泛型组件显式类型参**（TS2558 Expected 0 type arguments）：`<SearchFilter<Row>>` 在 JSX 里给 memo 包裹组件写类型参 → 报错；去掉 `<Row>` 又被推成约束下限 `object` 更糟。正解：测试层别名 `const SearchFilter = SearchFilterBase as <T extends object>(props: SearchFilterProps<T>) => ReactNode`，别名是泛型函数组件，显式 `<Row>` 合法。
  2. **虚构枚举字面量**（TS2322）：AlertCategory 无 'memory'/'network'、AlertStatus 无 'triggered' → 测试意图（未知值走不匹配分支）用 `'x' as never`。
  3. **可选字段 new Date()**（TS2769）：`nextRunAt: string | undefined` → `new Date(nextRunAt!)`。
  4. **Record<string,unknown> 取嵌套字段**（TS2339）：`body.error?.message` —— error 先 cast 成 `{ message?: string } | undefined`。
  5. **ZodError 结构放宽**（TS2345）：helper 入参从窄结构改为 `unknown` 再内部 cast，适配所有 schema 的 ZodError。
  6. **只抛错的 handler 返回 never**（TS2339）：`withUnifiedErrorHandling(async () => { throw })` 的 T 被推为返回 never 的函数 → res cast 成带 status/json 的结构。
  7. **mock 元组/下标收窄**（TS2493/TS18047/TS2352）：`vi.fn(async () => ...)` 改 `..._args: unknown[]`；`calls[0][1]` → `calls[0]![1] as unknown as RequestInit`；`getSubscription(...)!` 的 `!` 优先级问题要写 `(await ...)..!`；`reg.active: unknown` 给 makeRegistration 的 active 字段标 worker 返回类型。
  8. **过量字段**（TS2353）：`TranscriptionSegmentLike` 只有 `text`，测试写的 start/end 删掉（generateTranscript 只读 text）；providers.set 的 Map 值类型过窄 → 放宽为 `Record<string, unknown>`。
  9. **memoize 入参约束**（TS2345）：`Mock<(x:number)=>number>` 不满足 `(...args: unknown[]) => unknown` → `fn as (...args: unknown[]) => number` cast 后再 memoize。

### R233 旁路审计收尾（2026-12-14 18:08，已 push ecbe46e403 + 本归档）
- 后端纯格式化在制品已隔离提交：`ecbe46e403 style(backend): 提交 websocket 与 workflow-engine 格式化在制品（R233，测试复绿 162 例）`。复核：`websocket/` 11 套件 **148 例全绿**、`workflow-engine` 3 套件 **14 例全绿**；`lib/*` 仅换行/引号/参数括号风格，无语义变化。提交前已备份全工作区 diff 到 `/tmp/pre-backend-format-backup.patch`。
- `docs/WORK_AUDIT_2026-12-14.md` 为新增未跟踪只读审计报告，暂不随本次入库：纳入会改变 docs 自动索引计数，且它本身基于 `73df5e2e2d` 快照；待前端在制品与 INDEX 收口时一并处理。
- 工作区盘点（审计时点）：699 件（已修改 662、未跟踪 37、暂存 0）；`7zi-frontend/src` 627 件、仓根 `src/lib` 25 件、后端 websocket 13 + workflow-engine 3。热点：`HEARTBEAT.md` +386；根 `src/lib` 有真实逻辑（multi-agent、permissions、ReportExporter、tenant/auth、multimodal _auth），前端侧多为格式化。风险：巨型堆积易被误伤、双副本权威性需逐文件确认、未跟踪 pricing/performance 新源码若被引用不可漏提、根目录报告需归档。
- `api/ai` + `api/alerts` 抽查：12 文件全改但 TODO/FIXME/ts-ignore/eslint-disable 零命中，以重排为主；`alerts/rules/[id]/route.ts`（164 行）合并前须单独看非空白 diff。仓根无此路由，以 `7zi-frontend/src/app/api` 为准。
- 前端测试抽查：login + rate-limit 相关 7 文件 83 例全绿；`7zi-frontend/tsconfig.json` 原 36 条错误集中于未跟踪 `performance/code-splitting.ts`，旁路已最小修复（重命名 `.tsx` 并提升 imports；该文件正被并行 worker 改动，勿重复落刀）。剩余 10 条仍在 pricing/performance 在制品：PricingCard 伪导入、performance barrel 三处不可解析、optimizer 引用不存在模块/未定义符号——等归属确认再修。
- 后端观察项（未修）：`workflow-engine/server.js:resolvePort` 返回字符串/数字不一致，调用方已 `String(port)` 归一，当前无害；`collectCoverageFrom` 无阈值，覆盖率回归不拦截。`websocket/lib/handlers.js:applyOperation` 对 position 无下界/NaN 校验、未知类型也 bump revision，现有测试明确断言此行为，属设计约定。

### R234 t704 CSV 导入既有失败修复（2026-12-14 18:16，已 push c2d934f6ec）
- 2 份隔离提交：`a915e5e61a fix(backup): CSV 导入分离清单文件名与 SQL 表名（R234）`、`c2d934f6ec fix(test): 对齐 t704 CSV 导入夹具为真实导出文件名（R234，58 例复绿）`。复验：t704 + data-export 共 **58 例全绿**，定向 tsc 0 错误。
- 根因是生产契约不一致，而非仅测试问题：`exportToCSV` 的 manifest `tables` 实际写入文件名（`exportedFiles`，如 `users.csv`）；`importFromCSV` 已能按文件名打开文件，却把同一值 `users.csv` 继续用于 `INSERT INTO users.csv` / `DELETE FROM users.csv`。已有往返测试通过，是因为导出表多为空、不触发插入，属于假绿。现导入同时兼容文件名与裸表名，并将 `fileName`、`table` 分离（文件名去 `.csv` 后才作 SQL 表名）。
- t704 两份夹具已从错误的双后缀 `users.csv.csv` 对齐为真实导出的 `users.csv`；quoted-field 与 header-only 两例现均通过。
- 旁路 websocket/workflow 审计结论已在 R233 收尾中处理，不再重复登记。

### R235 文档门禁收口（2026-12-14 18:44，已随历史提交链 push 至 477b34af44）
- 核对发现本地领先 `origin/main` 7 个提交，其中包含他人/并行 worker 已落盘的格式化与测试收口；本次仅新增 `477b34af44 docs(index): 刷新自动文档清单至 1091 篇（R235）`，将已入库的 `docs/WORK_AUDIT_2026-12-14.md` 纳入自动清单。刷新后复验 `node scripts/gen-docs-index.mjs --check` 退出 0。
- 旁路快速审计结论：根 type-check 通过；安全扫描未发现可确认真实硬编码密钥，`docs/cicd-pipeline.md:1054` 的截断私钥模板建议后续改为纯省略号（低优先级）；当前工作区审计时点约 635 件（631 修改 + 4 未跟踪），且 `.local-archive/` 有 2.9MB patch 备份，`7zi-frontend/fix-jwt-secret.patch` 为 ignored 文件，提交时勿误纳入、需确认无真实密钥。
- README/CHANGELOG/INDEX 手工轮次段仍有历史快照口径（如 R202/R203、R204），与自动区块是两类问题；本次不改手工叙事，避免把审计过程文本当现状。后续如需更新轮次，应单独按提交记录补登。

### R236 同步收口（2026-12-14 18:50，已 push 至 c28d9e0f20）
- 本地在 R235 之后出现并行 worker 的前端分片收口提交；先核对 ahead/behind（4→后续 1，无 behind）与文件范围，再仅快进推送，未改动这些提交内容。最终 HEAD 与 `origin/main` 同为 `c28d9e0f20`，`node scripts/gen-docs-index.mjs --check` 退出 0。
- 本轮新增推送的提交链（均为并行收口，只同步不重写）：validation/db、error-reporting/collab/automation、search/knowledge/evomap/theme、alerting/services/pwa、audio/reporting。其提交说明分别标注基线对照无回归或存量失败数不变；本次未重复跑这些分片测试，以各提交说明与 docs 门禁为准。
- 工作区仍有并行在制品（约 452 修改 + 4 未跟踪，时点值）；`docs/WORK_AUDIT_2026-12-14.md` 已跟踪并进入 INDEX 自动清单。`7zi-frontend/fix-jwt-secret.patch` 被 `.gitignore:*secret*` 忽略，未读内容、未纳入提交；`.local-archive/` 仅为本地 patch 备份（约 2.9MB），未纳入版本库。

### R237 并行分片同步（2026-12-14 18:52，已 push 至 dd3fb1247b）
- 本地 HEAD 在核对期间继续前进 2 个并行 worker 提交：`f039c35974` monitoring/performance（提交说明标注 828 例全绿，40 文件）与 `dd3fb1247b` workflow/webhook/offline（提交说明标注基线对照无回归、3 例存量失败不变，22 文件）。已核对 ahead/behind 为 2/0、提交文件无 `.env`/`secret`/`credential`/`.patch` 路径，`docs:index:check` 退出 0，随后仅快进推送，未改动提交内容。最终 HEAD 与 `origin/main` 同为 `dd3fb1247b`。
- 工作区在同步时仍有约 416 项在制品（时点值），本次未触碰、未暂存。

### R238 并行分片同步（2026-12-14 18:57，已 push 至 ea7a6351a1）
- 本地 HEAD 新增并行 worker 提交 `ea7a6351a1`（keyboard/feedback/onboarding/navigation/webhook/hooks，58 文件，提交说明标注基线对照无回归、5 例存量失败不变）。已核对 ahead/behind 为 1/0、文件路径无 `.env`/`secret`/`credential`/`.patch`，`docs:index:check` 退出 0，随后仅快进推送，未改动提交内容。最终 HEAD 与 `origin/main` 同为 `ea7a6351a1`；工作区仍有约 336 项在制品（时点值），本次未触碰。

### R239 并行分片同步（2026-12-14 19:05，已 push 至 1a5c1ca116）
- 本地在 R238 后继续出现 5 个并行前端分片提交：features/agents/keyboard/websocket、performance/editor/mobile、notifications/pwa/rooms、monitoring/analytics/ui、api/stores/contexts/lib。已核对 ahead/behind、总量（首批 4 提交 147 文件）及后续单提交范围；敏感路径检查无 `.env`/`secret`/`credential`/`.patch`，`docs:index:check` 退出 0，仅快进推送，未改动提交内容。最终 HEAD 与 `origin/main` 同为 `1a5c1ca116`，工作区仍约 110 项在制品（时点值）。

### R240 前端页面分片同步（2026-12-14 19:10，已 push 至 2667f29210）
- 本地新增 2 个并行分片提交：`d0e78cb5ce` WorkflowEditor 与 `2667f29210` 页面/零散组件。已核对 ahead/behind 2/0、105 文件范围、无敏感路径，docs 门禁通过，仅快进推送。另在提交前对 56 个已跟踪前端文件做 Prettier 归一化语义对照，未发现语义差异（纯格式/分号/括号风格）。
- 剩余未处理（刻意保留）：`HEARTBEAT.md`、`T1112_报告.md`、`botmem` 子模块指针、`.local-archive/` 本地 patch 备份、未跟踪 `7zi-frontend/src/components/pricing/`（PricingCard 从页面导入未导出的 Translations/PricingFeatures/PricingTier，且无其它引用；需其作者意图确认后再接线或删除，不能直接提交破损组件）。

### R241 PricingCard 未跟踪组件修复（2026-12-14 19:16，已 push d4bd538844）
- 核对确认：`7zi-frontend/src/components/pricing/PricingCard.tsx` 无任何 import 引用，pricing 页面内的 `PricingCard` 为独立实现，页面中的 `PricingTier`/`PricingFeatures`/`Translations` 未导出。组件原导入 `@/app/pricing/page` 的三类必报错。
- 最小修复：不改在用页面，改为在组件内自包含定义并导出 `PricingTier`、`PricingFeatures` 与供本组件使用的最小 `Translations` 结构；定向 tsc（pricing 单文件）退出 0。已单独提交 `d4bd538844 fix(pricing): 补齐未跟踪 PricingCard 自包含类型并入库（R241）` 并推送。
- 剩余未处理仍为 `HEARTBEAT.md`、`T1112_报告.md`、`botmem` 子模块指针及 `.local-archive/` 本地备份，均非本次范围。

### R242 巡检与报告文档分开收口（2026-12-14 19:22，已 push 9643ecaa65）
- 剩余文档已按性质分开提交：`ecbc71cfaf docs(heartbeat): 追加 2026-12-14 整机 OOM 巡检记录（R242）`（HEARTBEAT.md +386 行，含 OOM 因果链与巡检判据）与 `9643ecaa65 docs(report): 更新 T1112 RealtimeService 直测报告（R242）`（同主题报告重写，结论仍为 94/94 与目录 157/157 通过）。提交前已备份全部剩余 diff 至 `/tmp/pre-r242-remaining.patch`。
- `botmem` 仍仅子模块指针由 `e8f0f30df5` 变为 `57603e507f`，该提交为同步类提交；未确认其内容归属前不自动更新指针。`.local-archive/` 仅为本地 patch 备份，不入库。
- 复验：`docs:index:check` 通过，HEAD 与 origin 同为 `9643ecaa65`，工作区仅剩 `botmem` 与 `.local-archive/`。

### R243 .local-archive 忽略与 botmem 指针核验（2026-12-14 19:26，已 push）
- `.local-archive/` 已加入 `.gitignore`（`git check-ignore -v` 命中 L312），本地 patch 备份原样保留在外，不会误 `git add .` 入库；提交 `chore(ignore): 将 .local-archive/ 备份目录加入忽略（R243）`。
- `botmem` 指针核验：当前 detached `57603e507f` 经 `ls-remote` 确认**不在远端任何分支**（远端 main 为 `6001509e`），仅为本地多机自动同步漂移（记录指针 `e8f0f30df5` 到它相距 65 提交，可快进但源头未经审查）。结论：不更新子模块指针，保留 `M botmem` 原状待人工确认那 65 个自动同步提交。
- 旁路 r3 汇总：type-check 通过、lint 180s 超时无输出（工具链慢，非代码错误）；安全扫描总体低风险，无真实硬编码密钥，`cicd-pipeline.md:1054` 截断私钥模板建议改纯省略号（低优先级）；docs 手工增量滞后 R206–R242 与 INDEX 计数 1062/216/504 过期为已知文档卫生项，未在本轮改动。

### R244 r3/r4 审计收口（2026-12-14 19:45，已 push）
- 已处理：`docs/INDEX.md` 手工句计数 1062（2026-12-13）→ 1091（2026-12-14），与自动清单对齐，不再双口径；`gen-docs-index --check` 通过。提交 `docs(index): 同步 INDEX 手工计数 1062→1091 与自动清单对齐（R244）`。
- 高优先安全项（需主人决策）：`.env.production` 等真实 env 曾在历史提交 `e47cb7c2a5`（2026-03-07）/`671639a62e`（2026-04-28）入库，2026-12-10 的 `eb4e0c1a17` 仅删除当前跟踪、历史仍可经 `git show` 恢复。其中出现过的密钥（DB/JWT/API key）应视为已泄露并轮换；`git filter-repo` 改写历史+强推为破坏性操作，未擅自执行。
- 现场待核：`monitoring/alertmanager/alertmanager.yml:12` 的 `smtp_auth_password` 为 111 字符字面量形态而非 `${ALERTMANAGER_SMTP_PASSWORD}` 变量引用（未取明文判断）。若为真实 SMTP 密码须立即轮换并改变量引用。
- r3/r4 其余结论：仓库 HEAD 与 origin 对齐，仅剩 `M botmem`（按 R243 核验不更新指针）；`tsc --noEmit` 通过、最近当日构建成功（17:14 BUILD_ID），lint 全量 90–180s 超时无输出（工具链慢，建议 `--cache` 或分目录）；文档链接零死链、版本口径一致；INDEX 顶层目录登记表未补全、`reports/` 216→228、`dispatch/` 漏列、README 增量滞后 R206–R242 为低优先文档卫生项，未在本轮展开。

### R245 INDEX 顶层目录登记与报告计数刷新（2026-12-14 19:50，已 push）
- `docs/INDEX.md` 最小修正：①根 `reports/` 计数字句改为“216 篇为 R185-C 时点；2026-12-14 实测 tracked 310 个、其中 `.md/.yaml` 304 个（以 `git ls-files reports` 为准）”，消除过期定值；②文档维护区最后审查日期 12-13→12-14（R244/R245）；③顶层目录登记表补登此前缺失目录：源码/受维护类（`7zi-frontend/`、`7zi-backend/`、`prisma/`、`scripts/`、`monitoring/`、`e2e/`、`tests/`、`__tests__/`、`test/`、`public/`、`server/`、`deploy/`、`tools/`、`.github/`）、归档/数据/运营类（`archive/`、`data/`、`state/`、`promotion/`、`project-log/`、`commander/`、`xunshi-inspector/`）、运行时/生成物类（`exports/`、`backups/`、`logs/`、`coverage/`、`dist/`、`cron-reports/`、`playwright-report/`、`test-results/`、`mem9/`、`WORKSPACE/`、`.local-archive/`、`.clawhub/`、`.openclaw/`、`.tasks/`、`.vercel/`、`.next/`、`node_modules/`）并标注“产物目录，不索引”。
- 复验：`node scripts/gen-docs-index.mjs --check` 通过；仅改 docs/INDEX.md（5+/2-），未动 AUTO 区块与 botmem。

### R246 botmem 子模块漂移处置（2026-12-14 20:12，已 push）
- 漂移点审阅结论：本地 detached `57603e507f`（12-14 08:39 同步）仅存于本地，父提交 `dccf9a4c9f` 已在远端主线；该提交含远端主线**没有**的内容（`CI-GATE-REGISTRY.json/.md`、`tsconfig.tests.json`、T957/T958/T959 与 T1111–T1118 报告、`DEV_TASKS_20261213_1014_R179`/`20261214_0613_R220`/`20261214_0704_R221`、多个 `memory/` 巡检快照，以及 AGENTS.md/CHANGELOG.md/MEMORY.md/README.md/package.json/seo 脚本修改），凭据扫描（私钥/AKIA/ghp_/sk_live）命中 0。
- 处置（按多副本铁律）：① 在 botmem 建留档分支 `server-local-archive-20261214`（空提交写明保存了什么、为什么不回灌）并推送该仓远端保存；② 本地 botmem `main` 快进至 `origin/main` 尖端 `f1fb521c02`（由原记录指针 `e8f0f30df5` 快进可达，未强推）；③ 主仓子模块指针更新为 `f1fb521c02` 并提交 `chore(botmem): 子模块指针对齐远端 main 尖端 f1fb521c02（R246）`。
- 同时并入 r5 补登的 `docs/INDEX.md` 顶层 `src/`、`reports/` 两行（此前正文引用但首列未登记）；`gen-docs-index --check` 通过。
- 至此主仓工作区干净，HEAD 与 origin 一致。

### R247 ESLint 性能诊断与缓存启用（2026-12-14 20:30，已 push 0a723b224b）
- 关键纠正：此前「lint 90s/180s 超时」是**误判**——冷跑本身约 206s（exit 0，1304 文件、0 error、1 存量 warning `ReportExporter.tsx:213` unused `safeName`），并非 lint 失败。慢因是 ESLint 默认单线程 + 较重插件栈，非 type-aware、非误扫大目录。
- 已实施低风险改动：`package.json` 的 `lint`/`lint:fix` 加 `--cache --cache-location .eslintcache`（`.eslintcache` 已被 `.gitignore` 忽略）；`eslint.config.mjs` 补忽略 `.local-archive/**`、`.openclaw/**`、`.vercel/**`、`**/.turbo/**`（防裸跑 `eslint .` 误扫，对 `eslint src` 无行为变化）；新增诊断记录 `docs/eslint-perf-r5.md`。未改业务源码。
- 本地复验：热 cache `eslint src --cache` 6.2s，exit 0，warning 与记录一致。`--concurrency auto` 可降到 162s 但 RSS 升至 1.64GB，未默认启用。
- 连带：`docs/INDEX.md` 自动清单因新增 `docs/eslint-perf-r5.md` 由 1091→1092，已 `--write` 重新生成并同步手工计数，`gen-docs-index --check` 通过。
- 巡检口径修正：长任务冷跑预算至少 240s，不得用 90s/180s 超时判定 lint 失败。

### R248 回归基线复核与口径修正（2026-12-14 20:20，尚未提交）
- 独立复核 r5 回归结论：R239–R241 四个提交 185 文件全在 `7zi-frontend/**`，与根 `src/**` 无关，核查对象为子项目 `7zi-frontend/`（vitest 5.1.2，配置自带 `retry:1`，需 `--retry=0` 暴露真实失败）。
- 实测（当前 HEAD）：`validation-schemas-security.test.ts` + `WorkflowEditor/__tests__/Toolbar.test.tsx` 共 **13 failed / 58 passed**（11 + 2），与 r5 报告逐条一致。
- **基线对照（主代理亲自复核）**：将这两个测试文件回退到 R239 父提交 `150bb4f3e7` 版本后复跑，失败数与用例**完全相同（13 failed / 58 passed）** → 证明 R239–R241 未引入新回归，既有失败为存量债。（注：临时 worktree 因 pnpm store 软链在 /tmp 下无法解析 vitest，改用原地回退方式对照，完成后已恢复并 `git worktree prune`。）
- **口径修正**：R239 提交自述「16 例存量失败」与可复现结果不符（按目录全量 `--retry=0` 实为 **51 例 / 18 文件**；WorkflowEditor「2 例」与实测吻合）。后续基线记录统一改用 51/18 + 2 的口径。存量失败集中在 `validation-schemas-security`（11 例，消毒实现与测试期望系统性不一致，需单独排期判断是实现收紧还是期望过时）、web-push-service（7，jsdom Push API）、health/server-actions（7，依赖构建产物）、AI dialogue（7）、validators（4）等。

### R249 lint warning 清理 + health 测试去依赖化（2026-12-14 21:10，已 push a3b10e96d8）
- `75a276b1dc fix(lint): 移除 ReportExporter 中未使用的 safeName 转义副本`：`safeName` 是 A3 全量转义改造（`7e92ff280f`）留下的冗余——报表名真实出口只有 `safeTitle = escapeHtml(options.title || name)`（喂 `<title>` 与 `<h1>`），删后输出字节级不变并补注释防误加回。实测 `pnpm run lint` 0 error/0 warning（13.7s，缓存生效），导出器两测试文件 80 项全绿。
- `8da8a069ea test(health): server-actions 用例改为桩接 route handler`：原用例直接 `fetch('http://localhost:3000/api/health')` 打真实 HTTP，而单测环境无运行中的 Next 服务，且 `src/test/setup.ts` 中 `global.fetch = vi.fn()` 无返回值 → `await` 得 undefined → 读 `.status/.json()` 抛 TypeError。改为本文件内把 `global.fetch` 打桩为直接调用 route handler `GET`，返回真正的 NextResponse，不再依赖外部服务/构建产物。实测该文件 **7/7 全绿**（属 51 例存量失败中的 7 例，本次消除）。仅改测试，未动业务逻辑。
- `HEARTBEAT.md` 追加 §67 巡检记录（60 行：同 cgroup 连带 oom-kill 机制、五台 `OOMScoreAdjust=-500` drop-in 落地、bot5 堆上限 800→2000MB 与 bot2→1400MB 的风暴教训），单独成提。
- 口径：子项目 `7zi-frontend` 全量 `tsc --noEmit` 存在 6 个预存错误（`src/lib/performance/index.ts` 三个 `./alerting`/`./anomaly-detection`/`./root-cause-analysis` 模块解析失败 + `optimizer.ts` 的 `initLazyImages` 与两处 `../../src/lib/performance-optimization` 解析失败），源自 `f039c35974` 分片且本次未触碰，非本轮引入；根仓 `tsc --noEmit` 通过。

### R249 补充说明（r6 复核）：health 用例根因与双套 vitest 配置（2026-12-14 21:15）
- 根因二次确认（与 `8da8a069ea` 一致）：7 例失败均为 `TypeError: Cannot read properties of undefined`，源于用例打真实 HTTP `http://localhost:3000/api/health` + `src/test/setup.ts` 中 `global.fetch = vi.fn()`（无返回值）；与 Server Action ID、`.next` 构建产物、跨版本部署兼容性**无关**——那些场景从未被真正测到。桩接 route handler 后该文件 7/7、连跑 3 次稳定，`src/app/api/health` 目录整体 14/14。
- 两套测试配置并存（本轮发现的口径差异）：影子树 `7zi-frontend/` 用 `vitest.config.ts`（include `src/**`+`tests/**`，setup 为 `src/test/setup.ts`）；根树走 `vitest.config.mts`（include 根 `src/**`，setup 为 `tests/setup.ts`）。根树 `src/app/api/health/__tests__/` 下**不存在** `server-actions.test.ts`（仅 route/T846/T958/contract-R155），故「同名双份」问题在根树已不存在，但两套 setup/vitest 配置口径仍需后续统一。
- 遗留：根仓 `tsc --noEmit` 通过；子项目 `7zi-frontend` 全量 `tsc --noEmit` 存在 6 个预存错误（`src/lib/performance/index.ts` 三处模块解析 + `optimizer.ts` 的 `initLazyImages` 与两处 `../../src/lib/performance-optimization` 路径解析），源自 `f039c35974` 分片，未处理。

### R250 凭据轮换清单与 alertmanager 误报定论（2026-12-14 21:30，已 push 013ad28b67）
- **🟡 alertmanager 误报定论（该项关闭）**：`monitoring/alertmanager/alertmanager.yml:12` 实为 `'{{ .Env.ALERTMANAGER_SMTP_PASSWORD }}'` 模板（长度 111 是模板+注释总长，非密码长度），注入链路为 `monitoring/docker-compose.yml:81` 的 `ALERTMANAGER_SMTP_PASSWORD=${ALERTMANAGER_SMTP_PASSWORD:-}`；逐版本追溯均未出现真实密码形态（2026-10 两个旧版本为非模板但早已被 `6a3aa5504c`「密码改环境注入」修正）。**无需处置**，此前挂起属形态误判。
- **🔴 凭据轮换清单已出**：`docs/reports/env-rotation-checklist-20261214.md`（仅变量名/位置/泄露提交，无任何值）。做法：当前磁盘 env 与历史入库版本逐变量做**值相等比对**（进程内比较、不输出值）。结论 **13 项当前值与历史入库值逐字符相同、从未轮换**：
  - `7zi-frontend/.env.production`（7）：`JWT_SECRET`、`SESSION_SECRET`、`SMTP_PASSWORD`、`DATABASE_URL`、`TEST_DATABASE_URL`、`REDIS_URL`、`SENTRY_DSN`
  - `.env.test`（6）：`JWT_SECRET`、`NEXTAUTH_SECRET`、`GITHUB_TOKEN`、`A2A_GATEWAY_TOKEN`、`REDIS_URL`、`NEXTAUTH_URL`
  - 根 `.env.production`（仅公开值）、`.env.secrets`（SSH/WINDOWS 密码，从未入库）**无需轮换**。
  - 处置顺序：先轮换外部服务凭据（GitHub token 撤销重发、SMTP 改密、DB/Redis 账号密码、Sentry DSN）→ 再轮换应用内签名密钥（会使现有 token/会话失效，属预期）→ 覆盖服务器/本机/网络盘三副本与线上容器 → 历史改写（`filter-repo` 强推）为破坏性操作须单独审批，且**改写历史不等于轮换密钥**，轮换是必做项。
- 文件名含 `secret`/`credential` 会被 `.gitignore:231/233` 规则拦截（该规则本意防密钥物料入库），故改用 `env-rotation-checklist-20261214.md`。

### R251 存量失败集中清理（2026-12-14 22:20，已 push ec0449fa2b）
- 本轮处理 R239 目录范围内的存量失败与子项目类型错误，主管复核后分片提交，未改动测试期望以外的业务语义之外的东西：
  - `ab48be160b` performance：新增 alerting/anomaly-detection/root-cause-analysis 三个 barrel index.ts，修复 `performance/index.ts:79/84/89` 模块解析；`optimizer.ts` 删除未定义标识符与跨仓穿仓引用，改为子项目内 `resource-hints.ts` 等价实现。子项目 `tsc --noEmit` 由 6 errors → exit 0。
  - `f6d5d20bae` validators+pwa：validators 新增收窄的 `isEmptyValue`（仅 null/undefined/空串）使 email/minLength/pattern/url 直接调用时按 skipIfEmpty 契约跳过（引擎层 `form-validator` 语义未动）；web-push 支持性判定改真值判定（`'serviceWorker' in navigator` 在非安全上下文会误判 true 后访问 `.ready` 抛错）；测试补 jsdom 桩并重置单例状态。
  - `9b720bf744` security 清理函数：`sanitizeHtml` 旧正则要求成对闭合标签致裸 `<embed>` 残存且 `on\w+=` 只去名留值，改为按标签整体移除并连值去事件属性、补 `vbscript:`；`sanitizeCommandString` 先剥元字符致 `$(whoami)`/`\${HOME}`/反引号命令内容残存，改为先整段移除命令替换；`sanitizeSqlString` 补 `=`/`*` 移除与空白合并，`sanitizeNoSqlString` 补 JSON 操作符键值对与冒号成对移除。测试侧三处期望更新均附注释（script 整段移除比留正文更安全；SQL 保留单词间空格与文件中 'normal bio' 既有预期一致；validateAndSanitizeBody 用例补齐原缺失的 password/confirmPassword）。
  - `ec0449fa2b` AI 意图识别：`includes()` 子串匹配改为英文词边界正则 + 中文按长度加权，`why/为什么` 在 how_to 子类判定中提前于 `what/什么`，消除 'hi' 命中 'this'、'为什么会出现错误？' 误判 what 两类误命中。
- 实测复验（7zi-frontend，`--retry=0`）：validation-schemas-security 48/48、validation+pwa 242 passed、performance 428 passed、ai 193 passed，合计本轮相关范围 609 passed / 0 failed；子项目 `tsc --noEmit` exit 0。
- 仍为存量未处理（不在本轮范围）：`src/lib` 其余失败文件（audio/auth/socket/storage/webhook/search/alerting/services/i18n 等）与 hooks 的 useDebounce/usePerformanceMonitoring/useWorkflowTemplate 4 例，均有先行同数记录、与本轮改动无因果。
- 任务书留档：`DEV_TASKS_20261214_2140_R251.md`。

### R252 并行在制品收口（2026-12-14 22:30，已 push fe909d6d55）
- `806fd967a2` API/性能低风险类型收紧：`performance/queries` 路由 type 按 QueryType 白名单、minDuration/limit 数值校验；`rooms` 路由 page/limit 数值校验（limit≤100）、sortBy/sortOrder 枚举白名单；`batch-request` 的 `data?: any` 改 unknown。实测相关路由 24 passed。
- `0e018bac20` 新增测试：`errors.test.ts`（40 例）与 `prototype-pollution-guard.test.ts`（34 例）；主管补最小类型修复（mockChild 参数签名、NODE_ENV 可写视图、Record<string,unknown> 泛型与 cfg 读取断言），74 passed，tsc exit 0。
- `fe909d6d55` 文档修复：清除 `README.md` 页脚后重复/截断残片与 `docs/INDEX.md` 尾部截断行（两文件尾污染为并行 worker 改动残留，保留首个完整页脚与 R252 索引建议）；归档 R252 文档/优化/测试三份报告。`gen-docs-index --check` 通过。
- 口径：R251 已归档至 90b8aaae65；子项目 tsc 保持 exit 0，根仓 tsc/lint 另行通过。

### R253 并行分片收口（2026-12-14 22:52，本地 5 提交待 push 时点）
- `480dc15cca` 安全修复：原型污染守卫保留顶层/嵌套数组语义并逐元素清理危险键，`isPolluted` 改自有属性检查消除 `{}` 误报；测试 34→35 passed，子项目 tsc exit 0。
- `fe177970e4` 权限三副本只读对账（两份报告并提）：实际生效版 A 与目录版 B 权限表零漂移（19 条/6 角色一致）；C 版缺 `project:read`/`team:read`，且开发者角色被放宽为 create/update；B/C 当前无生产流量，收敛须产品先确认开发者只读/可写，本轮未合并删除。
- `397ac79d1f` 测试补强：anomaly filters 37 例、rate-limit config 30 例、keyboard defaults 30 例；记录限流尾斜杠失配、editing 类别无默认快捷键等现状疑点。
- `47b68ae257` API 低风险收紧：feedback/notifications 查询参数由 `as any` 改枚举白名单，分页/数值参数加 finite 与上限校验，新增路由测试 86 行。
- `3131b81345` 分诊报告：`src/lib`+`src/hooks` 去重后 20 例失败/16 文件（hooks 4 例与 R251 一致），按 P0/P1/P2 排序，未在本轮修复。
- 主管复跑：相关 5 测试文件 150 passed；`7zi-frontend` `tsc --noEmit` exit 0；工作区干净，本地领先 `origin/main`（fetch 后无分叉）。

### R254 P0/P1 存量快修收口（2026-12-14 23:20，已 push 186c3ef219）
- 按 R253-T3 分诊 P0（8 项纯测试）+ P1（3 项小改生产）派三路并行子代理，主管逐文件复核 diff 后分三片入库，另亲手收口 H2 一例：
  - `e04e851cff` P1 生产：`auth.ts` 抽 PASSWORD_SPECIAL_CHARS 共享常量（生成器与强度判定共用，修复随机判弱）；`db/storage.ts` query 的 createdAt/updatedAt 改与 expiresAt 一致的包含边界方向并用 `!== undefined` 替代 truthy（修 after=0 短路），补同毫秒边界回归用例。
  - `9197434577` P0a：socket 日志断言改 logger.debug（保留文案断言）、audio/notif ID 正则改无时间戳段、validation 姊妹例与 R251 口径对齐（消毒后 'user' 合法）、perfmon 尾参改 4 参、perfmon SSR 例 H2 改验证守卫可达语义（jsdom 无法模拟无 window，桩 window 实测令 ReactDOM 崩溃，不以假环境凑绿）。
  - `186c3ef219` P0b+H1：highlighter 期望改 'hello worl...' 并锁定无匹配不减半语义、webhook beforeEach 清 localStorage 隔离、alerting mockClear 改 mockReset 与 retries:0、debounce 测试按「cancel 只阻止未派发」语义改断言（实现正确未动）。
- 实测：涉及的 10 个测试文件 301 passed 中仅剩 2 例——webhook L16「应该处理超时」（P3，需作者确认 AbortError→timeout 与 retry 优先级，未动）。
- 剩余存量（src/lib+hooks 口径）：20 例降至约 9 例：P2 桩类 3 项（STTRouter 浏览器桩、i18n client mock 链、getMetadata jsdom Blob）+ P3 待定性 3 项（workflowTemplate 加载错误上浮 H4、notification 分组键默认 L12、webhook 超时映射 L16）+ services 相关 2 例待复核；components/app/tests 目录的约 31 例仍未分片实测。

### R255 并行审计收口（2026-12-15 00:00，已 push ab0e49c443）
- `6e151a20a4` TODO 三处低风险修复：`WorkflowVersionHistoryPage` 的 rollbackBy 改取 useAuthStore 当前用户并附 Bearer token（原写死 user@example.com）；`sync-manager` 新增可选 `endpointPrefix`（默认 `/api/sync` 不变，前端仓仍无该路由、后端需另行落地）；websocket-service `.env.example` 的 demo-secret-key P0 经核实代码已修复（jwt-secret.js 生产未设置/过短退出），仅文档残留已更新占位值与生成命令。实测 offline 38 passed、前端 tsc/eslint exit 0。
- `935198ab4c` 静态审计最低风险项：`performanceMeasure` 删除无条件 console.log（measure 仍入 Performance timeline），对应测试改断言（根仓 57 passed）。审计量化（2802 文件）：console.* 1618、空 catch 164/1957、`.then` 无 catch 粗筛 53；**敏感字面量过滤后非测试 10 处全为假阳性，无真实硬编码密钥**（枚举 API_KEY、mock 模板、randomBytes 运行时生成）。建议后续加 gitleaks 防回归；空 catch 补日志与 console 迁移未批量盲修。
- `ab0e49c443` 归档三报告：`reports/r255-r254-verify.md`（R254 三提交文件集零交集、无错误迁就，303 用例 302 过、唯一失败 P3 webhook 超时；建议后续以 node env 补真实 SSR 例）、`reports/r255-todo-fixes.md`（TODO 27/FIXME 0/HACK 0）、`reports/r255-static-audit.md`。

### ⚠️ 重大口径订正：两套测试体系（R255-A 实测，2026-12-14）
- 仓库存在**两套独立 vitest 体系**，此前「存量失败 51 例 → 9 例」的口径只覆盖了子项目：
  - **根仓**（`vitest.config.mts`，`pnpm run test:run`）：include `src/**` + `tests/**` + `app/**`，测试文件约 1366（src 1194 + tests 172），setup `tests/setup.ts`，alias `@`→根 `src`。
  - **子项目** `7zi-frontend/`（`vitest.config.ts`，jsdom，setup `src/test/setup.ts`）：测试文件约 304（src 271 + tests 33）。
- **根仓基线（R255-A 实测，1200s timeout 截断，下限）**：677 个已解析文件级结果中 **552 通过 / 123 失败**，失败测试 **885 例**，已报告 21439 例。根仓体量远大于子项目，此前几轮清理（`src/lib/performance`、`src/lib/validation` 等）多在子项目，**主体存量在根仓**。
- 根仓失败主因抽样确认是**契约漂移**而非环境问题：权限模块角色名已 i18n 化（期望 `Admin` 实际 `管理员`）、`checkPermission/checkPermissions` 导出变更致 TypeError、多为 API coverage 测试整文件 mock/签名漂移。仅 2 个 0-test 的 DB 集成文件属环境问题。
- 根仓配置已知坑（`vitest.config.mts` 注释）：`retry: 0` 已去掉 CI 重试（避免 draft-storage 的 fake IDBRequest 吃满 timeout）；`fileTimeout` 是无效选项已删；Playwright 的 `*.spec.ts` 已按目录排除。
- 后续策略：根仓 123 失败文件需按目录分片跑（`vitest run <dir>`）而非全量；权限模块契约（角色名/导出签名）须先定性再改，参照 `DEV_TASKS_20261214_R253_T2_PERMISSIONS_AUDIT.md` 的三副本对账结论。
- 报告：`reports/r255-test-baseline.md`（含 123 失败文件分组清单与 Top 榜）。

### R257-E 根仓 src/lib+hooks 复测（2026-12-15 00:50）
- 口径：`npx vitest run src/lib src/hooks --retry=0`（根仓）149 文件/1617 套件/4173 用例，**4157 通过 / 7 失败** / 9 pending，单次跑完未超时无需分片。R255 口径的 9 例降至 7 例（2 例已不复现；「services 2 例」实为 1 例）。
- 分类：A 测试期望过时 0｜B 桩缺失 4｜C 实现 bug 1｜D 需决策 1。
- **5 例低风险可派单（均不改断言）**：
  - `useWorkflowTemplate` 加载错误：templateManager 为模块级单例（`template-system.ts:690` 构造即 loadTemplates），localStorage 读取早于用例 mock，getAllTemplates(:569) 只读内存 Map → hook catch 不可达；改 mock `getAllTemplates` 抛错。
  - `STTRouter` ×2：`transcribeWithBrowser`(`STTRouter.ts:208`) 依赖 `audio.onended` 才调 recognition.start()，jsdom 不派发 → Promise 永不 settle；补 Audio/onended/speech-start 桩（仅补 createObjectURL 仍 HANG）。
  - `audio-utils` getMetadata：`Vitest cannot read the bytes of a jsdom Blob`（vitest 5.1.2+jsdom 兼容层）致 `URL.createObjectURL` 抛错；stub createObjectURL/revokeObjectURL。
  - `i18n` client：**vitest v5 默认 `clearMocks:true`**（node_modules/.pnpm/vitest@5.1.2/dist/chunks/defaults.B1FCaFfh.js:57）在 beforeAll 动态 import 后清掉 mock 历史；实测 `clearMocks:false` 单跑 2/2 全绿 → 改 import 进用例体。**禁止全局改 clearMocks**（影响 149 文件 mock 隔离，须主管拍板）。
  - `webhook` 超时（C 类实现缺陷）：`delivery.ts:174` 仅认 `error.name==='AbortError'` 才映射 'timeout'，自研超时与外部超时无法区分 → 应加 timedOut 标记抛 TimeoutError 并映射 'timeout'，AbortError 路径保持不变。
- **需决策 2 项**：①通知分组排序口径——实现 `client-notification-manager.ts:294` 按 updatedAt 倒序，测试假设插入/类型序，设计文档 `REPORT_NOTIFICATION_CENTER_v1122_20260404.md §5.2` 明定「紧急>高>中>低、同优先级按时间倒序」；方向 (a) 实现改优先级序 (b) 测试改顺序无关断言；后端 `notification-manager.ts:430` 同为纯 updatedAt 倒序，两端需一起定。②是否全局关闭 clearMocks（一劳永逸 vs 影响 149 文件 mock 语义）。
- 产物在 /tmp/r257e/（triage.json、all.json、9 个探针），仓库零改动。

### R258 收口：权限测试 34 例全灭 + 桩缺失四件套（2026-12-15 01:20，已 push 0024bc2e12）
- `8940ae98bf` **根仓权限测试彻底修复**：`tests/unit/permissions/permissions.test.ts` 是 2026-03-21 新增当天即红的孤儿规格（期望 4 个从未存在的导出 + 参数顺序写反 + 角色名硬编码英文）。走 R257-B 方案 ①（只改测试对齐真实 API `canAccessResource`/`hasAllPermissions`/`createUserWithRoles`/`permissionManager.getPermissionsByRole`，不新增导出）和主管订正口径（5a3ccefe12：根仓 ROOT-DIR 36 生产引用禁止删、FE 子项目目录版可删、全仓 5 套副本）。主管 + R258-C 双重复跑 **49/49**，生产权限代码零改动。待决策实现侧四问题见 `reports/r258-c-permissions-alignment.md`：D-1 根仓权限表缺 project:read/team:read 却被 USER_ROLE/GUEST_ROLE 引用致恒拒绝；D-2 DEVELOPER_ROLE 凭空获得 project:create/update 写权限；D-3 RequirePermission 接受 checkOwnership 却静默忽略；D-4 文件版精确匹配 vs 目录版通配符双体系语义相反。
- `17845a03c8` **桩缺失四件套**（R257-E 探针 A/B/C/D，断言零改动零删除零 skip）：useWorkflowTemplate 错误用例改 spy `templateManager.getAllTemplates` 抛错；STTRouter 新增 `installMediaStubs`（createObjectURL 轻量桩 + Audio.onended 异步触发 + webkitSpeechRecognition start 异步 onresult，try/finally 还原不污染「all providers fail」用例）；audio-utils getMetadata stub createObjectURL/revokeObjectURL；i18n client 把动态 import 移进用例体内避开 vitest v5 默认 clearMocks 清历史（**未改全局 clearMocks 配置**，须主管拍板）。主管复跑 4 文件 89/89 全绿。
- `5e27477131`/`0024bc2e12` 报告归档：R258-C 权限验证、R257/R258 任务书、R258-B 子项目存量分诊（39 例/11 文件：A 期望对齐 13 零风险快修、B 桩缺失/jsdom 4，余见报告；与 R256 逐例一致无新增）。
- **存量进度（子项目侧）**：lib+hooks 7 例 → 剩 2（notification 分组排序 D 待决策 + webhook 超时 C）；components 20 例、tests 非 api-integration 31 例、api-integration 55 例待处理；根仓主体 885 例下限待 R257-A 分片口径校准。
- 已派 R259-B 修 webhook 超时映射（`delivery.ts` 只认 AbortError 致自研超时误判 retrying）。HEARTBEAT.md 有并行 worker 的编号错乱在制品（4,5,6,7,9,10,8 乱序），未提交、待其自行修。

### R259-B webhook 超时修复 + R258-B 分诊关键增量（2026-12-15 01:45，已 push 7911283905）
- `7911283905` **webhook 超时状态映射修复**：原 `fetchWithTimeout` 只 abort 不设标，忽略 AbortSignal 的 fetch 抛普通 Error 落入 shouldRetry 得 `retrying`（期望 `timeout`）。新增 `TimeoutError`（timedOut 标记）+ `Promise.race` 保证自研超时点判定；`send()` 映射扩为 `AbortError || isTimeoutError`，原分支语义不变。重试策略未改（timeout 在 WebhookManager 既定契约为终态、仅 retrying 自动重投递），新增 2 例回归（AbortError 仍 timeout、ECONNRESET 仍 retrying）。实测 19/19、tsc exit 0。
- R258-B 分诊报告（`reports/r258-b-frontend-triage-excl-components-api.md`，已于 0024bc2e12 归档）关键增量细节，派单时已用：
  - **C 类 22 例先定性勿直改期望**：automation-advanced 15 例 `triggerRule` 系统性 success=false（引擎动作疑似未执行/错误被吞，先查引擎）；knowledge-rag 3 例（retrievalTime 未填充等）；workflow-orchestrator cancel 竞态 1 例（状态停 completed 非 cancelled，疑真 bug，优先于改测试）；websocket 成员上限 1 例（期望 101 实现 maxMembers=100，room-manager.ts:156）；webhook 超时 1 例（R259-B 已修）、notification-system 分组 1 例。
  - 附带：`tests/api-integration/{agents,collab}.test.ts` 套件级加载失败（缺 `./helpers`，0 用例计入），属 R257-D 范围。
- 已派 R259-C 修 A 类 13 + B 类 4（纯测试侧、断言零弱化）；C 类 22 例待定性后再派。
- 存量进度（子项目）：lib+hooks 7→剩 1（notification 分组排序 D）；新增 R258-B 范围 39 例中 A/B 17 例在修、C 类 22 例待定性；components 20 例在 R257-C 手上。

### R259-C/D 收口与 R260 派单（2026-12-15 02:00，已 push 5f5f5a42ed）
- `5f5f5a42ed` 含两片：`test(frontend)` R259-C **A 类 13 + B 类 4 = 17 例全清零**（基线 17 failed/75 passed → 92 passed，回归 356 passed，tsc exit 0；版本钉死改语义下界比较、Dashboard/SimplePerformanceDashboard 多元素改 getAllByText、Touchable 真因是选错元素而非触发时机、PullToRefresh 实现 0.5 阻尼、audio-processor 真因是 Date.now 差 0）；`docs(test)` R259-D 报告归档（探针在 /tmp/r259d/）。
- **R259-D 定性要点（报告 reports/r259-d-c-contract-triage.md）**：automation 15 例中 14 例纯桩缺失（失败文件零 DI 注入，引擎错误未吞、经 allSuccess 汇总并保留在 actionResults[i].error；注入后 cooldown/maxExecutions 限制逻辑才第一次被真正验证）；仅 1 例真 bug——transformDataAction 对 async IIFE 同步跑 vm 未 await（探针已复现 unhandled rejection）。workflow cancel 1 例是测试内 Mock 状态机缺陷（生产 WorkflowEngine 是 Not implemented 存根，非产品 bug）。knowledge-rag：retrievalTime 实现已填充、失败是 Date.now 差 0 的时序脆弱断言；askStream 空结果不 yield 与 ask() 不一致（D-5 涉产品文案，待确认）；traceSourceChunks 阈值 >20 按英文设计致中文恒失效（真缺陷）。**websocket 101 人背景归因错误**：用例走文件内 Mock 无上限，真因是 owner 'user-1' 与循环 user-1(i=1) 撞号去重；生产 maxMembers 无默认值（透传 undefined 即不限人），建议口径「上限含 owner」与现行判据一致，默认上限待产品拍板（D-8/P2）。
- 已派 **R260-A**（P0 测试侧四单 D-1/D-3/D-4/D-7 共 17 例）与 **R260-B**（P1 实现两单 D-2 transform 加 await、D-6 rag 阈值适配中文；D-5 只确认不改）。两单文件零重叠，D-1 的 transform 例归 R260-B、自动化限制逻辑类用例注入后若仍红须另行定性、不得硬凑。
- 子项目存量进度：C 类 20 例已全部定性并拆单；components 20 例在 R257-C 手上；api-integration 55 例（a2a 23 + notifications 32）在 R257-D 手上（其报告曾被截断、已令其续跑，待其写 DEV_TASKS_20261215_R257_D_API_INTEGRATION_CONTRACT.md）；lib+hooks 仅剩 1 例通知排序待裁决。

### R260-A/B 收口：C 类 20 例全部落地（2026-12-15 02:10，已 push 612edd0d05）
- 第 1 片 `test(frontend)`（R259-D 的 P0 测试侧四单，17 例）：D-1 automation-advanced 14 例照同仓参照 `automation-integration.test.ts:22-36` 按 DI 契约注入 executeWorkflow/sendNotification/customHandlers（文件内 handler 字符串仅 myCustomHandler 一处）——注入后 cooldown/maxExecutions/window 限制逻辑首次被真正验证、全绿，无需另行定性；D-3 workflow cancel 改 Mock 加 cancelled 标志；D-4 retrievalTime 改 typeof+>=0；D-7 websocket 循环名改 member-${i} 消撞号。
- 第 2 片 `fix(frontend)`（P1 两单）：D-2 `automation-engine.ts:1239` 给 `vm.runInNewContext` 结果加 await（async IIFE 跨 realm，须直接 await；原错误变 unhandled rejection 且无条件 success）；D-6 `rag-qa.ts:369` traceSourceChunks 阈值 >20→>8（中文句 11 字符探针实测），`substring(0,30)` 未动。连带订正 T985 特征测试（原把旧阈值 >20 钉为预期，改 8 字符句验新边界并注明依据——属实现口径变更后的同步，非放宽）。
- 主管全量复跑（R260-A 四文件 + automation/knowledge 库，两目录共 9 文件/313 例）：**312 通过 / 1 失败**，唯一红为 **D-5**「应该在无文档时返回提示」`expected [] to include '[无相关文档]'`（askStream 空结果不 yield），文案口径仍停在确认门——已请主人裁决：补占位符与非流式 ask() 对齐（倾向）还是改测试期望为空。D-8 websocket 默认上限同属产品契约单（P2），与 D-7 测试修复解耦。
- 子项目存量盘点：lib+hooks 剩通知分组排序 1 例；tests 非 api-integration 段 C 类清零（D-5 除外）；components 20 例、api-integration 55 例仍在 R257-C/D 手上；根仓主体待 R257-A 分片口径校准。

### R261-A 全量复测校准（2026-12-15 02:35，已 push 79615219c3）
- 只读复测四分片（JSON 在 /tmp/r261a/）：292 文件 / 6684 例，**6588 通过 / 77 失败 / 19 跳过**，主管独立复算分片 JSON 与报告逐项一致。报告：`reports/r261-a-frontend-full-retest.md`（含主管 3 条复核订正，主要是 §5「tests 31 例全部消除」表述矛盾——notification 分组例属 shard1 的 src/lib/services，以 §1 差值表为准）。
- **R258-B 39 例口径 → 37 已消、仅 2 残留、0 新增**：残留为 D-5 流式空结果文案（knowledge-rag）与 notification 分组 count（期望 INFO=2 实得 1），均「已知待裁决」；重点核对区（webhook 19/19、automation 37/37+库四文件、knowledge T985 107/107、workflow 14/14、websocket 30/30、R259-C 六文件）全绿无回归。
- 并行范围数字未变：components 20 例、api-integration 55 例（a2a 23 + notifications 32）与上一口径完全一致（两路尚无落盘修复）；套件级加载失败 3 文件：agents/collab 缺 ./helpers（存量）、`PerformanceMonitorDashboard.test.tsx` 的 vi.mock 工厂顶层变量错误（R258-B 未单列，待 components 路对账是存量还是其在制品引入）。
- 已派 R261-B 只读探针定性 notification 分组例（含去重/排序契约与文档原文比对、选项收敛 ≤2，不得先斩后奏改实现）。
- 待主人裁决清单（更新）：D-5 流式空结果文案（倾向补占位符对齐 ask()）；权限语义 D-1~D-4 是否立项；通知分组排序口径（R261-B 探针后 options 更具体）；全局 clearMocks 默认值；websocket 默认上限 D-8/P2。

### R261-B notification 分组定性 + R262 批次（2026-12-15 02:55，已 push 8454da0ca1）
- **R261-B 探针结论（报告 reports/r261-b-notification-grouping-probe.md）**：根因不是实现丢条/去重——独立探针实测两条 INFO 同组 count=2、SUCCESS 独立成组、groups 长度 2 断言通过，`expected 1 to be 2` 纯粹是 `groups[0]` 恰为 SUCCESS 组（updatedAt 最大）的**顺序错位**，且同毫秒内排序不稳定。实现双端一致为 updatedAt 倒序（client-notification-manager.ts:292、notification-manager.ts:429-430）；文档 §5.1 只定义 GroupingConfig 未定组序，§5.2「紧急>高>中>低」语境是通知列表排序、未明示适用于分组。仓内无任何调用方/用例依赖「首组必为 INFO」。判定：契约未定、倾向测试期望有误。选项 ≤2：**A（推荐）**改测试为顺序无关断言（仅 notification-system.test.ts:325-329，零运行时影响）；B 双端改优先级序+同步文档+回归 UI。**须主人拍板后才可派单**，探针明令禁止先斩后奏。
- **R262-B 独立复测**确认 R260 四个 P0 单 + 两个 P1 单全绿（257 例 256 过，唯一红=D-5，无回归）。
- **R262-C 下一批探针（5 单建议）**：单1 components 20 例收口（须先与在途 P0 路对账；PerformanceChart tooltip 可能触实现须先定性）；单2 api-integration 先补缺失的 helpers.ts 再分三步收口 55 例（a2a 23/notifications 32 状态码口径须产品定）；单3 SEO robots 10 例 it.todo 空转改真实断言；单4 realtime-dashboard 解封（根仓，单例污染隔离，先串行验证）；单5 error-handling 10 例 it.skip 解封（副本侧，9 例测试侧+第10例状态码重试单列；base-alert-channel 4 例、batch-request 3 例同属 fake-timer 类可并入）。另：权限三副本合并（R252 P0）仍仅报告、WorkflowEditor 双版本（P1）未立项；fix-suggester 无限循环保护、feedback 中间件链类型 TODO 为低风险小单。
- 已派 **R262-D** 执行单3（SEO robots 空转转真实断言，以子项目实现为准、两份漂移只列清单不取舍）。
- 待主人裁决更新：第1项 D-5 流式空结果文案；第2项权限语义 D-1~D-4 修复立项；第3项 notification 选项 A/B（探针推荐 A）；第4项全局 clearMocks；第5项 websocket 默认上限 D-8。

### R262-D SEO 空转落地（2026-12-15 02:58，已 push ecb02b90a7）
- `7zi-frontend/src/test/seo/` 两文件改动（纯测试侧）：seo-robots 原 10 例为 it 回调内 it.todo+try/catch 吞错的静默空跑 → 落地为对真实 robots() 返回值的断言（单条 UA=*、allow='/'、disallow 逐项 14 项、sitemap URL、无 Googlebot 专属规则、crawlDelay 明确 undefined），新增清单完整性例共 11 例；seo-integration 原 13 例 {skip:!isCI}+fetch 真实服务 → 直接调用本地生成器字段断言（OG/meta 取根布局真实导出、结构化数据经 WebSiteJsonLd 渲染解析、canonical 用 generatePageMetadata 工厂），skip 归零。seo-sitemap 已核查无空转未动。主管复跑 71/71 全绿、todo/skip=0、断言均为可观察字段无恒真。
- **两份 robots 实现漂移登记（未取舍，待另单裁决）**：根仓 disallow 4 项（/api/,/admin/,/.git/,/node_modules/）且 baseUrl 去尾斜杠；子项目 14 项、不处理尾斜杠（NEXT_PUBLIC_SITE_URL 带尾斜杠时会拼出 //sitemap.xml）。其余字段一致（单条 UA=*、allow=/、sitemap 拼接、无 host/crawlDelay）。sitemap.ts 两份 84 vs 146 行亦不同。
- R262-C 的 5 单建议进度：单3（本单）已完成；单1 components 20 例、单2 api-integration helpers+55 例 须先与并行在途路对账再派；单4 realtime-dashboard 解封（根仓，先串行验证）、单5 error-handling 解封（副本侧 9+1 拆分）可后续批次。
- 待主人裁决不变：D-5 流式空结果文案、权限语义 D-1~D-4 立项、notification 选项 A（推荐）/B、全局 clearMocks、websocket 默认上限 D-8；新增待裁决：robots 双实现漂移统一口径。

### R263 批次派单（2026-12-15 03:00）
- 已派 **R263-A**：根仓 `tests/integration/monitoring/realtime-dashboard.test.ts` 解封定性（3 组 describe.skip，单例污染；先串行验证是纯并行污染还是串行也红，副本探针放 /tmp 不得残留；执行分支只改测试隔离/补既有 teardown，串行也失败则停手给证据不得凑绿）。
- 已派 **R263-B**：子项目 `tests/api/error-handling.test.ts` 9 例解封（mock 改 importActual 走真实 logApiError/ErrorStatistics；断言数值不变；第 10 例状态码重试保持 skip 单列待契约决策）。两单分属根仓/子项目、文件零重叠。
- R262-C 五单进度：单3 SEO（R262-D）已完成；单1 components 20 例、单2 api-integration helpers+55 例待与并行在途路对账后再派；单4/单5 即本批。
- 待主人裁决（不变）：D-5 流式空结果文案；权限语义 D-1~D-4 立项；notification 选项 A（推荐）/B；全局 clearMocks；websocket 默认上限 D-8；新增 robots 双实现漂移统一口径。

### R263-B 收口 + SEO tsc 修复（2026-12-15 03:05，已 push ea82760db9）
- `test(api)` R263-B：子项目 error-handling 10 skip → 9 解封（55 passed/1 skipped，主管复跑一致）。文件头 error-logger 空 stub 改 importActual 真实直通+spy，logger sink 仍 mock。断言数值未改。与真实实现不符的假设做了 4 处最小适配（均有注释）：统计映射 getStats()[type]；例2 warn 断言改为 error 恰 5 次（真实 logApiError 恒走 error，更强非弱化）；createApiContext 改传字符串 requestId；**例8 reset 例改新实例隔离——期望不变但「并发调用 reset()」未被覆盖，非等价语义，需实现层先补 reset() API 另单**。第 10 例（状态码重试）保持 skip：retryableErrors:string[] 按 error.name 匹配、状态码路径读 error.response.status+内置默认列表，属响应元数据契约决策。
- `fix(test)` SEO 类型修复：R262-D 入库漏跑 tsc，seo-robots.test.ts:44 在 rules 单条|数组联合上直接取 .length 报 TS2339；由 R263-B 复测暴露、主管收窄为 unknown[] 修复。子项目 tsc 现 exit 0、seo 11/11。
- R263-A（根仓 realtime-dashboard 解封定性）仍在跑，探针文件 tests/integration/monitoring/__probe_r263a.test.ts 尚在工作区（预授权落盘，收尾删除）。
- 待裁决清单不变：D-5 文案；notification A（推荐）/B；权限语义 D-1~D-4 立项（另含 ErrorStatistics.reset() 是否补实现）；全局 clearMocks；websocket 默认上限 D-8；robots 双实现统一口径；状态码重试契约（第 10 例）。

### R263-A 定性收口 + R264 探针汇总（2026-12-15 03:12，已归档待推）
- **R263-A 定性（报告 reports/r263-a-realtime-dashboard-probe.md）**：串行也失败，未解封、零改动、探针已删净。根因=数据源断连+事件竞态：`realtime-dashboard.ts` 只读 `performanceCollector`（L13/276/281/404/452），测试全程写 `enhancedMetricsCollector`，告警通道从未接线（broadcastAlert 只转发 performanceCollector）；多处用例「先 recordMetric 后 clientSocket.on」错过连接即发事件。超测试侧授权，需实现侧接线（a 转发/同步写入 或 b dashboard 改读 enhanced 聚合）+测试侧监听前置，二选一属设计决策，待主人/另单。
- **R264-C 复测**：R263-B（bad4f69d3b）与 R262-D（ecb02b90a7+ea82760db9）复跑全绿 66 passed/1 skipped，入库真实。
- **R264-B 全仓 skip/todo 扫描**：命中 25 文件/104 处；真可动根仓项 P0-1 base-alert-channel 4 例、P0-2 batch-request 3 例（均为 fake-timer 误判，断言已写完）、P1 conflict-resolver 零断言空壳 1 例（API 现成 autoResolveTimeout 可补真断言）、P1 webhook-alert timeout 1 例；vendor 64 处冻结副本不逐个改（应同步上游修复，待策略确认）；条件门控/真环境/e2e 运行时 skip 不动；websocket-manager 空壳需真 WS 服务不属单测解封；realtime P2 已定性见上。
- 已派 R264-D：P0 双单（base-alert-channel 4+batch-request 3）解封，纯测试侧。
- 待裁决更新：第1项 D-5 流式空结果文案；第2项权限语义 D-1~D-4 立项；第3项 notification 选项 A（推荐）/B；第4项全局 clearMocks；第5项 websocket 默认上限 D-8；第6项 robots 双实现统一口径；新增：realtime 数据源接线方案 a/b、ErrorStatistics.reset() 是否补实现、状态码重试契约（error-handling 第10例）、vendor 冻结副本处置策略。

### R264-D 收口 + P1 双单派出（2026-12-15 03:30，代码 b9ca67c787 已推）
- **R264-D**：子项目 P0 双单 7 例解封全绿（base-alert-channel 29 + batch-request 19 = 48 passed、skip 归零、连跑两轮无抖动、tsc exit 0，主管复跑一致）。断言数值零改动；4 处 rejects/resolves 为等价重挂。两点 fixture 适配已在提交说明+代码注释明示：batch-request 真实 setTimeout 等待在 fake timers 下永不触发改异步推进；base-alert-channel 根因非 timer——默认 retryableErrors 名单经构造合并保留、fixture 泛用 'Send failed' 不在名单（实测仅 1 次尝试），四例补 retryableErrors:['Send failed'] 声明意图；用例1 原 fail-once 与 rejects+4 次断言自相矛盾，改持续失败，fail-once 成功由用例3覆盖。订正：该提交信息标题前缀误写 seo（内容自洽，不回滚）。
- **R264-E**（conflict-resolver 空壳 1 例补真断言：小 autoResolveTimeout+fake timers 断言自动 resolve）与 **R264-F**（webhook-alert timeout 1 例改 fake timers 去抖、连跑 3 次；禁止引用相等比较）已派。
- R264-B 扫描剩余真可动根仓项已派完 P0+P1；余下：realtime（已定性，设计级待裁决）、vendor 64 处（待处置策略）、error-handling 第10例状态码重试（待契约）、websocket-manager 空壳 3 例（需真 WS 服务）。
- 待主人裁决（不变）：D-5 流式空结果文案；notification 选项 A（推荐）/B；权限语义 D-1~D-4 立项；全局 clearMocks；websocket 默认上限 D-8；robots 双实现统一口径；realtime 接线方案 a/b；ErrorStatistics.reset() 是否补实现；状态码重试契约；vendor 处置策略。

### R264-E/F 收口——可纯测试侧解封项已派完（2026-12-15 03:35，已 push 20fb6d8889）
- `test(collab)` R264-E：conflict-resolver 空壳 skip 补真实断言链（50ms autoResolveTimeout：49ms 未 settle→+1ms settle，断言真实形状 success:false/LWW/resolvedChanges:[]、pending 清除 resolveManually=null）。复跑 19/19 两轮。
- `test(monitoring)` R264-F：webhook-alert timeout 解封。机制=AbortSignal.timeout（webhook-alert.ts:101），fake timers 不驱动，故 mock 按规格模拟 abort→TimeoutError 同虚拟时钟调度；pin maxRetries=0；原断言 rejects.toThrow() 逐字保留。复跑 34/34 三轮、tsc exit 0（主管复跑一致）。注：R264-E 曾报该文件 tsc 错误（459 行 RetryConfig 缺属性），系并发在制品中间态，F 落盘后已无此问题、tsc exit 0。
- **全仓 skip/todo 扫描的可纯测试侧解封项至此派完**（P0 双单 7 例 R264-D + P1 双单 2 例 R264-E/F）。剩余全为需裁决类：realtime（设计级接线）、vendor 64 处冻结副本（待处置策略）、error-handling 第10例状态码重试（待契约）、ErrorStatistics.reset()（待决定是否补实现）、websocket-manager 空壳 3 例（需真 WS 服务）。
- 待主人裁决（不变）：D-5 流式空结果文案；notification 选项 A（推荐）/B；权限语义 D-1~D-4 立项；全局 clearMocks；websocket 默认上限 D-8；robots 双实现统一口径；realtime 接线方案 a/b；ErrorStatistics.reset() 是否补实现；状态码重试契约；vendor 处置策略。

### R265 四路巡检合并（2026-12-15 04:20，只读巡检已归档）
- 报告 `reports/r265-inspection-merge-20261215.md`。总评：HEAD/origin 同步；根仓/子项目 tsc exit 0、pnpm audit 0 漏洞、真实 env 未被追踪、next.config 安全头齐全、docs index check 通过、链接 0 失效。
- **P0（须主人决策）**：历史提交 `e47cb7c2a5` 含 `.env.production`，`eb4e0c1a17` 已 rm --cached 但旧 blob 经多分支/标签仍可达（GitHub 权威源）。须轮换全部密钥+gitleaks 全历史扫描；filter-repo 重写历史与禁 force-push 铁律冲突，须协调多副本单独决策，禁止擅自执行。
- P1：CORS 通配默认值（middleware/cors.ts 等）须核查生产挂载并收窄；人工审 `src/lib/middleware/csrf.ts` 硬编码命中；150 测试文件 @ts-nocheck + 主 tsconfig exclude 测试的类型盲区（建议 type-check:test 入 CI、分批摘）；生产 @ts-expect-error 集群逐簇还债；vercel npm/pnpm 不一致统一。
- 文档：README/CHANGELOG 手工段落停在 R202/R203（log 已到 R264+）、README 两处 skip-worktree 表述与 AGENTS 正本矛盾（实测无 S 标记）、INDEX 手工计数漂移（根 md 550/500、reports tracked 320）。
- 结构风险：rooms 测试三副本（`__tests__/` 不在 vitest include 永不执行、`tests/`、`src/` 并存）——巡检时点另有 worker 在制品（双份 rooms +305/+302、HEARTBEAT、PerformanceDashboard、INDEX R265 头部、url-query-params.test.ts 未跟踪），未触碰。
- **已派低风险双单**：R265-A 大小写双份收敛（PascalCase 正本+小写 re-export shim，含其专门测试适配）；R265-B README 两处 skip-worktree 表述对齐正本（仅 README 两行，不碰 INDEX——其有在制品）。

### R265-A/B 收口（2026-12-15 04:30，已 push 1128812955）
- `refactor(errors)` R265-A：`error-boundary-factory.tsx`（小写，md5 与正本相同）收敛为一行 `export * from './ErrorBoundaryFactory'` shim，正本 PascalCase 内容零改动。三测试（正本/小写路径/T933）37/37 全绿、根仓 tsc exit 0（主管复跑一致）。
- `docs(readme)` R265-B：两处 skip-worktree 旧表述按 AGENTS 正本订正（无标记、仅 .gitignore；实测 `git ls-files -v` 无 S）。**复核发现并清理**：子代理误写在 README 尾部追加了损坏的重复页脚（半行 `zuo/7zi/fork)` + 整段 Star/Made-with 重复），已按 HEAD 基线删除该尾巴；L37 的 2026-12-15 巡检复核注记一行予以保留并在提交说明注明。
- 巡检在制品（双份 rooms 测试 +305/+302、docs/INDEX R265 头部、HEARTBEAT、PerformanceDashboard、`src/lib/url-query-params.test.ts` 未跟踪、memory 未跟踪若干）仍未触碰，其归属/去重待对应 worker 收口或主人指示。
- 待主人裁决（更新）：**P0 历史 env 密钥轮换 + 是否重写历史（e47cb7c2a5 旧 blob 经多分支/标签可达，须协调多副本）**；D-5 流式空结果文案；notification 选项 A（推荐）/B；权限语义 D-1~D-4 立项；全局 clearMocks；websocket 默认上限 D-8；robots 双实现统一口径；realtime 接线方案 a/b；ErrorStatistics.reset() 是否补实现；状态码重试契约；vendor 处置策略；CORS 通配收窄；csrf 硬编码待审；rooms 三副本去重。

### R266 只读审计收口（2026-12-15 04:50，已 push 至 reports 提交）
- `reports/r266-audit-merge-20261215.md`：R266-A rooms 三副本——工作区 `__tests__/` 与 `tests/` 两份逐字相同（266 行，md5 `d5dd63ce…f1999`，他 worker 在制品未触碰），`__tests__/` 不在 vitest include 内永不执行；`src/` 版 509 行干净、47 例为超集。**建议删两留一留 src**，执行前须先备份 patch、等在制品收工、并查 CI 路径引用与 `tsconfig.test.json` 是否收录 `__tests__/`（未验）。
- R266-B CORS/CSRF——① `lib/middleware/cors.ts` 真生产挂载（health/auth 四路由经 `security.ts`，`enableCORS` 默认 true）但生产默认白名单为空数组、通配仅显式配置触发，风险低；② `src/middleware/cors.ts` 的 `*` 预设未挂载；③ `message-queue/rest-api.ts:89` 写死通配仅示例启用；④ `notification.ts:100` Socket.IO 通配在 `src/` 内零调用。CSRF 命中为误报：开发回退占位符，生产缺密钥/短密钥 fail-closed，已有专门测试。
- 待主人裁决（更新）：**P0 历史 env 密钥轮换/是否重写历史**；rooms 去重执行时机（等在制品收工）；③④ 写死通配择期清理；其余契约项不变（D-5、notification A/B、权限语义、clearMocks、websocket 上限、robots 口径、realtime a/b、reset()、重试契约、vendor、`getOriginHeader` 回退 `*` 误用面、csrf 占位符扫描豁免）。

### R266/R267 收口（2026-12-15 05:15，已 push d60f6aea08）
- `0a38304f5a` fix(security)：R266-B 定级为「未启用但写死通配」的 ③④ 两处收窄为环境白名单——`message-queue/api/rest-api.ts`（新增 getAllowedOrigins/isOriginAllowed，ALLOWED_ORIGINS 忽略 `*`，生产 fail-closed，命中回显具体 Origin + `Vary: Origin`，无 Origin 不发 ACAO）、`services/notification.ts`（Socket.IO cors.origin 由 `*` 改为同套白名单）。配套 4 个测试文件同步更新到新契约；**其中 `api-http-e2e.test.ts` 旧断言 `expect(ACAO).toBe('*')` 失败，由我改写为新契约（无 Origin 不发头 + 白名单回显 + Vary 检查）**。复核：mq+services+search 48 文件 1036 例全绿、根仓 tsc exit 0。
- `070777913a` test(collab)：删除 rooms 测试冗余双副本 `__tests__/lib/collaboration/rooms.test.ts`（39 行空壳，不在 vitest include 内、0 例永不执行）与 `tests/lib/collaboration/rooms.test.ts`（36 行空壳），规范保留 `src/lib/collaboration/rooms.test.ts`（509 行 47 例超集，47/47 全绿）。**注意**：执行期间并行 worker 曾把两份从 266 行真实断言版还原为 HEAD 空壳版、并在删除后再次落盘，出现两轮抖动；266 行版本内容已留档 `/tmp/backup-rooms-wip-20261215-050541.patch`（未回灌，因其断言被 src 版覆盖）。
- `d60f6aea08` docs：R267-C 补登 README/CHANGELOG 的 R206–R266 增量与 docs/INDEX 手工计数刷新（根 *.md 550/500、根 reports/ 322、docs/ 1093/1094，2026-12-15 实测），同步规范核对日更新；`gen-docs-index.mjs --check` 通过；R206–R219 按区间概述不臆造数字，版本口径仍 v1.14.4 未 bump。
- 未入库在制品（并行 worker）：HEARTBEAT.md（OOM cgroup 根治记录，另有条目序号 disorder 待修）、PerformanceDashboard.tsx（幽灵重连守卫 + 常量抽取）、search 四个测试（各删 1 行）、未跟踪 memory/*.md 与 `src/lib/url-query-params.test.ts`。
- 待主人裁决（更新）：**P0 历史 env 密钥轮换/是否重写历史**；rooms 去重已执行（无需再决）；③④ CORS 已收窄；其余契约项不变（D-5 文案、notification A/B、权限语义立项、全局 clearMocks、websocket 默认上限、robots 口径、realtime 接线 a/b、reset() 是否补实现、状态码重试契约、vendor 策略、lib/cors 的 `*`+credentials 直接抛错加固、getOriginHeader 回退 `*` 误用面、csrf 占位符扫描白名单）。
- R267-A 补充复核（删除安全性证据，主管独立验证）：`tsconfig.json` include 仅 `src/**`；`tsconfig.test.json` 仅 src；`tsconfig.tests.json` 仅列 src 下两文件；`tsconfig.strict.json` 虽含 `tests/**/*.ts` 通配但未显式列该文件——删除后仅少检查一个文件，无悬空引用。`.github/`、`package.json`、`vitest.config.mts`、`scripts/` 均无该路径显式引用；全仓 `git grep` 仅命中 MEMORY.md 与 T693/r265/r266 三份历史报告（叙述性提及，非配置）。在制品 patch 校验：/tmp/backup-rooms-wip-20261215-050541.patch，617 行，sha256 d3196ed7f1074b57e51dd98615fd6806cb63320c090256e95f58258794e3e280，可 `git apply` 恢复。
- R267-B 补充：并行 worker 报告 `src/lib/services/__tests__/notification-service.test.ts` 的「should filter by time since」为既有 flaky（`since = Date.now()` 与通知创建同毫秒时结果可能为 0）。主管三次复跑该文件 38/38 全绿，判为偶发时序抖动而非稳定缺陷，**暂不动**；若后续 CI 复现，再用 fake timers 固化时间基准。

### R267-D 测试类型检查基线与 @ts-nocheck 试点（2026-12-15 05:30）
- 已入库 `702f884ee4`：摘除 `src/components/search/__tests__/` 下 4 个测试文件的整文件 `// @ts-nocheck`（GlobalSearch / SearchHistory / SearchResults / T791-GlobalSearch-gap），0 类型错误、0 新增 `as any`、0 断言改动（测试助手本就是宽类型，`@ts-nocheck` 属多余）。主管独立复核：作用域 tsconfig `tsc --noEmit` exit 0、`--listFilesOnly` 确认 5 个测试文件在检查范围、vitest 5 文件 77/77 全绿。剩余 **146** 个测试文件仍带 `@ts-nocheck`（全仓 `@ts-expect-error` 129 处，非测试文件 95 处）。
- **重要约束（本机硬件）**：全量测试类型检查在本机不可行——`tsc -p tsconfig.test.json --noEmit` 两种跑法均失败（`NODE_OPTIONS=--max-old-space-size=6144` 约 142s OOM exit 134；直跑 node 900s 超时 exit 143，输出 0 行）。机器内存 7.8GiB（可用约 4.5GiB）。**后续测试类型门禁必须分片执行**（按一级目录生成临时 tsconfig 逐片跑并汇总落盘），或换更大内存机器跑全量；不要试图在本机全量跑。

### R268-A/R269-B 收口（2026-12-15 06:40，已 push ad41094fe6）
- `e16a9f6acc`（并行主线提交，本线复核）：R268-A 对齐 7zi-frontend 9 个组件测试到真实实现契约（20 例失败归零），主管复跑九文件 130/130 全绿（含 PerformanceMonitorDashboard 179 行大改、TDZ/fake-timers/尺寸 mock 根因修复）。
- `a2fb5c2dd7`（并行主线提交）：R268-C 第二批摘除 search/utils/cache/permissions 共 27 个测试文件的整文件 `@ts-nocheck`；`@ts-nocheck` 剩余约 119 个（150→146→部分批次），后续继续按目录分批。
- `ad41094fe6`（本线）：R269-B auth refreshSession 毫秒竞态（假时钟钉死、delta=125min 严格断言）与 notification-system 分组排序（实现按 updatedAt 倒序、SUCCESS 居首；假时钟 0/10/20ms 消除同毫秒并列）两例时序 flaky 修复，主管复跑两文件 86/86。R268-A/R269-B 报告一并归档。子代理声称 `src/lib+src/hooks` 三轮 4175/4175，本线仅复跑改动范围（全量 4175 约 104–149s，未重复全量，记为子代理自证）。
- 未入库在制品（并行 worker 进行中）：HEARTBEAT.md、PerformanceDashboard.tsx、根仓 websocket 一批测试、7zi-frontend api-integration 测试、type-check 分片脚本（scripts/type-check-tests.mjs、reports/type-check-shards/）、DEV_TASKS R268/R269/R270 记录、未跟踪 memory 与 url-query-params 测试。有并行主线在持续提交（R268-A/C），本机 HEAD ahead 情形已统一推送至 ad41094fe6。
- R269-A 已入库 `a64ec3d695`：摘除 websocket 7 个测试文件的整文件 `@ts-nocheck`（permissions 7 个已随 R268-C 入库）。**注意并发撞车实况**：R268-C 提交（a2fb5c2dd7）卷入了本任务在 permissions 上的未提交改动，两个子代理在同一目录并行编辑、靠提交边界错开才未覆盖——后续并行派单须按目录互斥划界。主管复核：七文件 294/294，分片类型检查 websocket 27 文件 pass/0 错误。剩余 `@ts-nocheck` 测试文件 **119** 个；分片脚本 `scripts/type-check-tests.mjs` + `reports/type-check-shards/` 仍未跟踪入库（并行 worker 在制品）。另有 3 个既存失败文件（collaboration/integration/message-store.e2e）与本批无关，基线同红。

### R271 全量在制品收口（2026-12-15 07:00）
- 按 R271-C 只读盘点结论分片入库，**工作区已干净**：
  - `7eb62e603b` R271-A websocket 剩余 15 例对齐已锁定生产契约（composeActualOps 语义、integration harness 自组真实组合、message-store newest-first）→ websocket+collaboration 1192/1192；附 R271-C 盘点报告。
  - `e95d834a25` 文档归档：DEV_TASKS R268–R271 四份任务书 + 6 份 bot6 巡检 memory。
  - `e5dda1877b` 分片门禁脚本 `scripts/type-check-tests.mjs` 入库（JSON 快照另行，见 gitignore 片）。
  - `231e48659c` R270-C api-integration 五件套（helpers 被引用须同片）176/176。
  - `70f4677445` PerformanceDashboard 幽灵重连守卫（disposed）+ 常量抽取 + url-query-params 测试 73/73；**教训：提交信息以 diff 实况为准，巡检记录漏记守卫**。
  - `a6cccd5fc5` R270-B vi-mocks 三 OT 纯函数透传真实实现（依赖的 15 例已由 R271-A 转绿后单独入库）1192/1192。
  - `0821a351b3` R271-B middleware 6 文件摘 @ts-nocheck（88→0 类型错误，无新增兜底，1 处 wrapDb 单点转换），201/201 + 分片类型检查 0 错误。
  - `10fb7b6b87` HEARTBEAT §66 OOM cgroup 连带根治沉淀（元教训编号 1–10 连续无乱序，已当面复核更正此前 disorder 误判）。
  - `88d597f0b6` .gitignore 忽略分片运行产物（reports/type-check-shards/、.tsc-shards/）。
- `@ts-nocheck` 残存继续下降：150 → 119（R267-D）→ 本轮 middleware 6 个后 **约 113**（以最终 grep 为准的原因：R271-B 摘 6，R268-C 已含 permissions 7）。
- 协作教训（重申）：并行派单须按目录互斥；先备份 patch 再删文件（rooms 266 行版、R269-A/R271-A/R271-B 均有 /tmp 备份）；提交信息须以 diff 为准逐项核。

### R272/R273 收口（2026-12-15 08:00）
- R272-A realtime 13（4c0a1b9df5，2 例失败经核为既存漂移）、R272-B app/api 13（bb001e618d，workflow 38 败经 HEAD 工作树实证既存）、R272-C lib/__tests__+lib/agents 13（e4e593aabe，本批 645/645）。
- R273-C 0 错区 plugins 真修复（PluginLoader/Manager/Sandbox/CachePlugin）+ api/prefetch（55bba641e7）；R273-B websocket 类型真修复 StoredCursor/StoredSelection + compression logger 补导入 + rate-limit 测试改 NextResponse（1a0769d12f，1659/1659）；R273-A monitoring 35 摘标记 + 4 文件真修 14→0（d5598df5b9，t1020 既存 1 错未动）。
- **教训：子代理报告的"0 错误"不可裸信**——R273-A 报告称 tsc 0 错，实测分片 14 错；C 区 42 文件中 23 个摘标记后有 5–289 错。入库存流程不变：逐区分片实测 + vitest + HEAD 基线对比。
- 待真修复清单见 reports/r273-deferred-ts-nocheck.md；@ts-nocheck 残存 32（undo-redo 3 + RoomCard + 小量区 23 + 从未触碰 components 5）。

### R274 子代理执行状态（2026-12-15 09:25）
- **R274-A (components 11 文件)**: 已修改，移除 @ts-nocheck 标记。**问题**: NetworkErrorBoundary 仍有 13 个类型错误（分片 src/components/__tests__ 失败）。子代理仅删除标记，未真修复剩余错误。
- **R274-B (contexts+hooks 4 文件)**: 已修改，移除 @ts-nocheck 标记（ChatContext/PermissionContext/useThemeEnhanced/useWebRTCMeeting）。需验证类型检查。
- **R274-D (undo-redo 3 文件)**: 已修改。需验证类型错误清除情况（原 middleware 110 错）。
- **R274-C (lib 14 文件)**: **从未运行** — 未出现在 subagents 列表，文件未动。需重新派单或主代亲自处理：collaboration/manager.test.ts, data-import-export(.smoke).test.ts, db/index.test.ts, export 2 件, logger/activity-types.test.ts, multimodal/multimodal-service.test.ts, performance-optimization.test.ts, performance/.../t385-regression.test.ts, search-filter-enhanced.test.ts, services/notification-*.test.ts (2), timing.test.ts。
- **Unauthorized changes 已回滚**: HEARTBEAT.md (item 8 位置重排 2 行)、tests/api-integration/a2a-jsonrpc.test.ts (33+/22- JSON-RPC 契约期望)、botmem submodule commit。`git checkout --` 三文件已恢复。
- **当前状态**: 18 文件修改待复核入库；14 文件 (R274-C) 未启动；@ts-nocheck 残存 = 32 - 18 = **14**（lib 杂项）+ 潜在类型错误未清文件。

### R274 复核待办
1. 对 R274-A/B/D 各组跑分片 typecheck + vitest，确认真 0 错；不达标退回补修。
2. R274-C 重新派单（lib 14 文件）或主代亲修。
3. 入库后更新 MEMORY 残存计数，同步 reports/r273-deferred-ts-nocheck.md。

### R274 收口（2026-12-15 10:25）— 四路子代理交付不可信，主代理逐区实测复核
- **R274-A/B/C/D 交付多为「纯删标记、未做真修复」**：32 文件摘标记后，HEAD 基线 `src/components` 从 **0 错变 145 错**（裸摘即回退）。主代理 `git stash` 回 HEAD 同口径复跑做基线对比后重新定性。
- **入库（8 文件）**：agent-dashboard、knowledge-lattice、data-import-export(.smoke)、multimodal-service、performance-optimization、search-filter-enhanced、timing —— 分片 0 错 + vitest **247/247** 全绿（`4999f4caec`）。
- **恢复 @ts-nocheck（24 文件）**：摘标记后暴露真实类型错误（undo-redo/middleware 110、room/T793_RoomCard 66、useThemeEnhanced 13、NetworkErrorBoundary 9 等），恢复标记 + 登记待真修复单，禁止裸摘留红。**@ts-nocheck 残存 24**。
- **新教训（重要）**：`scripts/type-check-tests.mjs` 输出的 **`output` 字段会截断**，逐文件错误计数必须读每分片 JSON 的 **`errorFiles` 字段**；本轮曾据 `output` 误判 13 个含错文件为干净并差点入库。另一教训：摘标记必须同时给出 **HEAD 基线**，否则分不清「既存红」与「本批暴露」。
- 报告：`reports/r274-ts-nocheck-verified.md`（含 24 文件错误数清单与错误类型分类）。

### R275/R277/R278（他人子代理，已入库本地未推）
- `f31651f3a2` R275 生产 CORS 禁止回退通配 origin（credentials:true 绝不输出 `*`，两套 CORS 实现各自加固，未合并）。
- `9775097afb` R277 关闭 `poweredByHeader` + vercel.json 统一 pnpm（仓库唯一 lockfile 为 pnpm-lock.yaml，`packageManager: pnpm@10.32.1`）。
  核实 vercel.json 删除的 3 个安全头**非回退**：HEAD 的 `next.config.ts headers()` 已含 `source: '/(.*)'` 的 X-Frame-Options/X-Content-Type-Options/Referrer-Policy 及另外 5 个头，vercel.json 那份是更弱的重复副本。
- R275 遗留风险（待主人确认）：生产 `ALLOWED_ORIGINS`/`CORS_ALLOWED_ORIGINS` 若未配置，收紧后会变成 CORS 全拒（fail-closed 安全但会断跨域）；`src/app/api/database/health/route.ts:133` 用 `withCors` 未传 origin，生产拿到 localhost 白名单 → 该健康接口实际 403，建议单独开单改用 `corsPolicies.strict(getEnvironmentOrigins())`。
