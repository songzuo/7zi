# R271-C — 工作区未提交在制品总盘点（只读审计，2026-12-15 ~06:44）

> 审计约束：未编辑/未暂存/未提交任何代码文件（`git diff --cached` 全程为空）；只写本报告。
> HEAD 基线：`71a2ed7ca7 docs(memory): 归档 R269-A 收口与并行派单撞车教训`，分支 `main`。
> ⚠️ 并行撞车提示：审计期间 R271-B 子代理已落盘 `src/lib/middleware/__tests__/` 6 文件各 -1 行、
> 新增 `.tsc-shards/tsconfig.src_lib_middleware.json`、`reports/type-check-shards/{src_lib_middleware.json,summary.json}` 被覆写——
> 本报告以 06:44 最后一次 `git status` 为准单列此组，收口时须与 R271-B 报告对齐。

## 1. 总量（真实命令输出）

| 口径 | 数字 | 来源命令 |
|---|---|---|
| `git status --porcelain -uall` 条目 | 开场 27 条 → 06:44 为 34 条（并行 R271-B 新增 7 条） | `git status --porcelain=v1 -uall \| wc -l` |
| 已跟踪改动（06:44，含 R271-B） | 13 files, **326 insertions(+), 164 deletions(-)** | `git diff --stat HEAD` |
| 已跟踪改动（开场，R271 原清单） | 7 files, 326 insertions(+), 158 deletions(-) | 同上（开场快照） |
| 未跟踪文件行数（开场） | 19 个文件共 **1625 行**（含 6 个 memory 中文名文件） | `git ls-files --others --exclude-standard -z \| xargs -0 wc -l` |
| 已暂存 | **0** | `git diff --cached --stat` 空 |

已跟踪 diff 明细（开场 7 文件，`git diff HEAD --numstat`）：

```
73  48  7zi-frontend/tests/api-integration/a2a-jsonrpc.test.ts
34   2  7zi-frontend/tests/api-integration/agents.test.ts
14   1  7zi-frontend/tests/api-integration/collab.test.ts
51  36  7zi-frontend/tests/api-integration/notifications.test.ts
123  1  HEARTBEAT.md
16   6  src/components/monitoring/PerformanceDashboard.tsx
15  64  src/test/vi-mocks.ts
```

## 2. 逐项盘点

### 2.1 R270-C — `7zi-frontend/tests/api-integration/`（4 改 + 1 新增）

| 文件 | 状态 | 归属 | 重量/验证 |
|---|---|---|---|
| `helpers.ts` | 新增 137 行 | R270-C（报告 `reports/r270-c-api-integration-contract.md`） | supertest→NextRequest 适配层 + 历史路径映射 `/api/agents`→`/api/a2a/registry`、`/api/collab`→`/api/rooms` + CSRF double-submit 测试桩；被 3 个改动测试文件引用，**必须同片提交** |
| `a2a-jsonrpc.test.ts` | +73/-48 | R270-C | 契约对齐：错误响应 200→400、`task.create`→201、缺参 -32602、键缺失断言等，无断言弱化（报告逐项说明） |
| `agents.test.ts` | +34/-2 | R270-C | 仅测试层 mock `authenticateJWT`，并加强响应形态断言 |
| `collab.test.ts` | +14/-1 | R270-C | 按真实 rooms 响应收紧断言（inviteCode 等） |
| `notifications.test.ts` | +51/-36 | R270-C | 35 处 POST 补 `validCsrfHeaders()`（Origin+cookie+header double-submit） |

- **实测（本代理 06:44 复跑）**：`cd 7zi-frontend && npx vitest run tests/api-integration --retry=0`
  → **7 passed files, 176 passed (176)**，与 R270-C 报告宣称一致（"待主管收口，未提交"成立）。
- **可直接入库**；唯一捆绑约束：5 文件同片（缺 `helpers.ts` 则 agents/collab 测试直接红）。
- 风险低：不改生产代码、不改 `7zi-frontend/src/test/setup.ts`。

### 2.2 R270-B — `src/test/vi-mocks.ts`（+15/-64）

- 改动：`vi.mock('../lib/collaboration/manager')` 改为 `importOriginal` 透传 `transform`/`composeOperations`/`applyOperationToContent` 三个纯函数，有状态桩保留。
- 归属与结论见 `reports/r270-b-websocket-collab-ot-fixes.md`（49 行，本盘点一并核对）：19 failed → 15 failed，净修 4 例，未改任何测试断言、未改生产代码。
- **重量判断：不可单独"先入后补"裸提交** —— 它是 R271-A 的前置（R271-A 剩余 15 例期望须以透传后的真实结果为准）。
  但它本身不依赖 R271-A 的后续改动，契约上可以先行入库；风险在于入库后 `src/lib/websocket` 仍有 15 红（报告已逐一定性），
  收口说明必须写清"剩余红归 R271-A"，避免被误判为回归。
- 本代理未复跑 websocket 全量（R270-B 报告数字为 15 failed | 1011 passed，距今约 15 分钟且该目录无并行改动，可信；如主管要求可复跑）。

### 2.3 `src/components/monitoring/PerformanceDashboard.tsx`（+16/-6）— 本单重点实测

**归属**：R268 优化巡检（`memory/2026-12-15-opt巡检.md`，R265-A 报告）+ R268 任务书记录
（`DEV_TASKS_20261215_0534_R268.md:10,72`：幽灵重连守卫 + 常量抽取）。巡检报告称"曾尝试 logger 收敛，
因 3 处测试断言 `console.error` 会红而已回退，仅保留常量提取"——但当前 diff 比该报告描述多出 `disposed` 守卫，
说明守卫是巡检后补入（与 R268 任务书措辞一致），报告未同步更新此细节。

**`git diff HEAD` 实际改动（逐行核对）**：

1. 新增模块常量 `RECONNECT_DELAY_MS = 5_000`、`MAX_ALERTS = 20`（第 17-18 行），
   两处魔法数字（重连延时、`slice(0, 20)`）改引用常量 — 纯重构，数值不变。
2. `reconnectTimer` 类型 `NodeJS.Timeout | null` → `ReturnType<typeof setTimeout> | null` — 类型对齐浏览器/测试环境。
3. **幽灵重连守卫（核心修复）**：`useEffect` 内新增 `let disposed = false`；cleanup 最先 `disposed = true`，
   再 `clearTimeout`+置 null、最后 `socket.close()`+置 null（顺序由"先 close 后清 timer"改为"先置位→清 timer→关 socket"）；
   `socket.onclose` 开头加 `if (disposed) return`，阻止卸载后异步 `onclose` 排定新重连。
4. 未改消息分发、渲染、日志文案、`console.*` 调用。

**覆盖审视（只读结论）**：
- 守卫只加在 `onclose`；`onerror` 只打日志不重连（重连实际由随后的 `onclose` 触发），故 onerror 路径无幽灵重连风险；
- `connect()` 同步抛错走 `catch` 直接 `setLoading(false)`，不排重连，原样未动；
- 残余小口：cleanup 后若 `onmessage` 迟到仍会 `setState`（React 18 已不警告、仅空转），属既有行为，非本次引入；
- 结论：改动正确、范围最小。

**实测（本代理 06:44，未改该文件）**：

```
npx vitest run \
  src/components/monitoring/__tests__/PerformanceDashboard.test.tsx \
  src/components/monitoring/__tests__/T791-PerformanceDashboard-gap.test.tsx \
  "src/app/[locale]/performance/__tests__/performance-dashboard.simple.test.tsx" \
  "src/app/[locale]/performance/__tests__/performance-dashboard.test.tsx" \
  --retry=0
→ Test Files 5 passed (5)（含下行 url-query-params 10 例同跑）
→ Tests 73 passed (73)，Duration 9.85s
```

细分：PerformanceDashboard.test 21、T791-gap 20、simple 5、[locale] 17（注：后两文件测的是
`@/app/[locale]/performance/page` 而非本组件，属同页面的相邻回归护栏，一并通过）。
直接引用本文件的两套测试共 41 例全绿，其中含"单条 alert 前置插入且总数裁剪到 20"用例
（验证了 `MAX_ALERTS` 常量化不改变行为）。**结论：未破坏任何相关测试，可直接入库，风险极低。**

### 2.4 `HEARTBEAT.md`（+123/-1）

- 内容：§66 元教训 4→拆为 4-10 条 + 新增 5.6（OOM cgroup 机制/OOMPolicy drop-in）、5.7（oom-guard 三盲区修复）、
  5.8（DRY_RUN 无效实测）、5.9（LAST_OOM_TS 落盘）、5.10（cron spool 路径判据）。
- 归属：无对应任务报告文件（`memory/2026-12-15*` 与 `reports/r26*` 中未检出 5.6/LAST_OOM_TS 的来源记录，
  仅 5.6 的 systemd 239 表格与 §66 旧编号顺延自洽）——系巡检/运维向 worker 直写，**需主管确认作者意图后再入**。
- 重量：纯文档、零代码风险；唯一需人工瞄一眼的是 §66 编号由 4 条扩为 10 条是否与文内交叉引用（§66 5.2 等）冲突。

### 2.5 `src/lib/url-query-params.test.ts`（新增 78 行）

- 归属：R268（任务书 `DEV_TASKS_20261215_0534_R268.md:11,73` 记"10 例，已复跑全绿"）。
- 内容：`parseQueryParams`/`buildQueryParams` 契约测试（重复键策略、原型污染防护、RangeError 限额）。
- **实测**：随 §2.3 同跑，10/10 通过。纯新增测试文件，无生产代码改动，**可直接入库**（建议与 2.3 同片或紧随其后）。

### 2.6 `scripts/type-check-tests.mjs`（新增 378 行）+ `reports/type-check-shards/`（5 个 JSON）

- 脚本归属：R268-C（任务书 `DEV_TASKS_20261215_0534_R268.md:60` 定义；R269/R270/R271-B 均在依赖它）。
  本代理实测 `node scripts/type-check-tests.mjs --list` → exit 0，"共 1472 个测试文件，14 个一级分片"，可运行。
- JSON 为脚本产物：`src_lib.json`（30 行）、`src_lib_search.json`（28 行）、`src_lib_websocket.json`（39 行）、
  `summary.json`（开场为 websocket 分片 pass；06:44 已被 R271-B 的 middleware 分片运行覆写——**summary 是"最近一次运行"快照，不是累加档案**）。
- **建议**：脚本本体应独立成片先行入库（R271-B 验收命令已依赖它）；shards JSON 是否入库请主管裁决——
  若入库，须在提交信息注明"生成快照、会被后续运行覆写"，且 4 个分片文件与 summary 不是同一时点产物，直接提交会自相矛盾。
  更稳妥的方案：脚本入库、JSON 加入 `.gitignore`（需主管批准改 .gitignore）或仅提交 `summary.json`。
- ⚠️ `.tsc-shards/tsconfig.src_lib_middleware.json`（06:44 新增）：脚本注释自称"跑完即删"，但残留在工作区，
  说明 R271-B 那次运行被中断或未清理——收口时应删除该临时文件，不要入库。

### 2.7 并行新增（R271-B，审计期间落盘）

`src/lib/middleware/__tests__/` 6 文件各 -1 行（`T833-monitoring-wrapper`、`api-performance`、`db-performance`、
`performance`、`rate-limit`、`security`）+ `reports/type-check-shards/src_lib_middleware.json`。
`summary.json` 现为 middleware 分片：20 文件 pass、0 errors、8723ms、`--check` 模式（generatedAt 2026-12-14T22:44:32Z）。
此组归 R271-B 报告收口，本单只登记、不判定。

### 2.8 文档类未跟踪（可直接入库，零风险）

| 文件 | 行数 | 说明 |
|---|---|---|
| `DEV_TASKS_20261215_0534_R268.md` | 91 | R268 任务书 |
| `DEV_TASKS_20261215_0610_R269.md` | 85 | R269 任务书 |
| `DEV_TASKS_20261215_0613_R270.md` | 131 | R270 任务书 |
| `DEV_TASKS_20261215_0638_R271.md` | 22 | 本轮任务书（R271-A/B/C） |
| `reports/r270-b-websocket-collab-ot-fixes.md` | 49 | R270-B 报告（与 2.2 同片） |
| `reports/r270-c-api-integration-contract.md` | 186 | R270-C 报告（与 2.1 同片） |
| `memory/2026-12-15-bot6-heartbeat.md` | 58 | 巡检机器产出 |
| `memory/2026-12-15-bot6-heartbeat-0012.md` | 39 | 同上 |
| `memory/2026-12-15-bot6-heartbeat-0028.md` | 15 | 同上 |
| `memory/2026-12-15-docs更新.md` | 42 | R265 文档报告 |
| `memory/2026-12-15-opt巡检.md` | 42 | §2.3 来源报告（建议与 2.3 文档说明呼应） |
| `memory/2026-12-15-test补强.md` | 57 | 测试补强报告 |
| `reports/r271-c-wip-inventory.md` | — | 本报告 |

另核：`.env.production` 被 `.gitignore:39 (.env.*)` 排除、未被 git 追踪，不在本清单内，符合铁律 4。

## 3. 建议分片提交顺序（供主管收口裁决，本代理未执行任何 git 写操作）

| 序 | 片 | 文件 | 前置/理由 |
|---|---|---|---|
| 1 | 文档归档 | `DEV_TASKS_*_R268/R269/R270/R271.md` + `memory/2026-12-15*`（6） | 零依赖、零风险，先行清场 |
| 2 | 类型分片脚本 | `scripts/type-check-tests.mjs` | R271-B 验收已依赖它，先入避免后续片无法复现验证；shards JSON 按 §2.6 裁决二选一处理，`.tsc-shards/` 残留文件删除不入 |
| 3 | R270-C | `7zi-frontend/tests/api-integration/` 4 改 + `helpers.ts` 新增 + `reports/r270-c-*.md`（6 文件捆绑） | 本代理已复跑 176/176 全绿，自包含（子项目独立 vitest/tsc） |
| 4 | R268 小修 | `PerformanceDashboard.tsx` + `src/lib/url-query-params.test.ts` + `memory/2026-12-15-opt巡检.md` | 本代理已复跑 73/73（本组件 41 例直接相关）；三件同源（R268），同片便于回溯 |
| 5 | R270-B | `src/test/vi-mocks.ts` + `reports/r270-b-*.md` | 建议在 R271-A 之前入并在 message 中注明"websocket 仍有 15 红、归 R271-A"；若主管偏好原子收口也可与 R271-A 同片，二选一、勿裸提一半 |
| 6 | HEARTBEAT | `HEARTBEAT.md` | 等作者/主管确认 §66 编号扩展无误后单独成片（纯文档） |
| 7 | R271-B | middleware 6 文件 + 其分片 JSON | 等 R271-B 报告到齐后与第 2 片呼应收口；`summary.json` 以入库时点的最新运行为准 |

排序原则：先零风险文档清场 → 基础设施脚本 → 已复跑全绿的自包含片（R270-C、R268）→
带已知剩余红的片（R270-B）压后并写清归属 → 待确认项（HEARTBEAT、shards JSON 处置）最后。

## 4. 收口前提醒（均有据）

1. **不要用 `git add -A`**：34 条条目含 `.tsc-shards/` 临时残留与并行 R271-B 在制品，须按片逐个 `git add` 限定文件。
2. `reports/type-check-shards/summary.json` 已被 R271-B 运行覆写（06:44），若第 2 片要提交 shards，
   须先重跑获得同一时点的一组产物再提交。
3. R270-B 的 `vi-mocks.ts` 若先于 R271-A 入库，CI 上 `src/lib/websocket` 将呈 15 红 1011 绿，属于已知状态而非新回归。
4. `PerformanceDashboard.tsx` 的 `disposed` 守卫与巡检报告口径有出入（报告称仅常量提取），
   第 4 片提交信息请以本报告 §2.3 的 diff 实况为准。
