# 文档完整性检查报告（2026-12-13）

> 检查对象：根 `README.md`、`docs/INDEX.md`、`docs/` 目录结构
> 工作目录：`/root/.openclaw/workspace`
> 检查方式：只读（Markdown 链接解析 + 磁盘存在性核对 + 反引号/裸路径人工上下文复核 +
> `node scripts/gen-docs-index.mjs --check` + `git ls-files` 计数对照）。
> 未修改任何源码/文档，未做任何 git 写操作；本报告仅为新增文件，修复均为建议。

## 结论速览

| 项 | 结果 |
|---|---|
| `README.md` Markdown 链接失效 | **0**（83 处引用 / 34 个唯一目标，21 处为外部 URL 未联网验证） |
| `docs/INDEX.md` Markdown 链接失效 | **0**（240 处引用 / 187 个唯一目标，全部可达） |
| 两文件锚点（`#...`）链接 | 无（0 处，无需校验锚点） |
| 反引号/裸路径疑似失效 | README 21 处、INDEX 14 处 —— 人工复核后**仅 1 处为真失效引用**（见 §2.2），其余为历史叙述已自我订正、简写/glob、子项目相对路径等误报 |
| `docs/INDEX.md` 自动清单漂移 | **无漂移**：`gen-docs-index.mjs --check` 退出码 0，统计 1043 与 git 清单一致 |
| `docs/` 结构树（INDEX §文档结构） | 与磁盘一致：19 个子目录全部存在且无遗漏子目录；树中点名的顶层/L1 文件全部存在 |
| 真正需要处理的问题 | ① README 1 处已知死引用（已自标“待补”）；② 7 个非 md/yaml 文件游离于自动清单外；③ 近名重复文档族易混淆；④ 自动清单为纯文本路径不可点击（体验项，非错误） |

**一句话：两份入口文档的可点击链接零失效、自动清单零漂移，本轮无需抢修；待办主要是 1 处死引用清理 + 若干可发现性/防混淆改进建议（§4）。**

---

## 1. Markdown 链接检查（可点击链接）

检查方法：提取 `[text](target)` 与 HTML `href/src`，剥离 `#anchor`/`?query`，
本地目标按「所在文件目录相对路径」解析后做存在性检查；重复目标按唯一值去重计数。

| 文件 | 总引用处 | 唯一目标 | 本地目标失效 | 外部 URL（未联网） | 锚点引用 |
|---|---|---|---|---|---|
| `README.md`（2449 行） | 83 | 34 | **0** | 21 处 | 0 |
| `docs/INDEX.md`（1188 行） | 240 | 187 | **0** | 0 | 0 |

> 注：唯一数随 `./` 前缀写法（`./x.md` vs `x.md`）有 ±1 的归一化差异，不影响失效结论。
> 外部 URL（徽章、GitHub、开源协议等）本次未联网抓取，仅确认格式为完整 URL；
> 如需外链存活检查，建议另开一轮带网络的检查（见建议 P3-3）。

### 1.1 与 INDEX 的覆盖关系（为什么“890 篇没链接”不是失效）

- 磁盘上 `docs/` 共 **1051** 个文件；
- INDEX 的可点击链接覆盖其中 **161** 个文件（187 个唯一目标含根目录文档等）；
- 其余 **890** 个未被做成可点击链接的文件分布：

| 类别 | 数量 | 说明 |
|---|---|---|
| 在自动清单区块中以纯文本路径登记 | 236 | `docs/*.md` 顶层散落文档 + 非折叠子目录（api/developer/components 等）——路径可查、不可点，见 §3.2 与建议 P2-1 |
| `docs/reports/**`（自动折叠，只列目录+数量） | 430 | L3 流水账，INDEX 收录规则明示不逐篇硬塞（`docs/reports/` 共 453 篇，手动链接了 R18x/R19x 近期系列约 23 篇） |
| `docs/process/**`（自动折叠） | 218 | L3 流水账（`process/task-reports/`、`dev-tasks/`、`scheduler-state/`） |
| 自动清单外（非 md/yaml 或被 ignore） | 6 | 见 §3.3（另有 2 个 `.ts` 文件被手动链接、不在此列） |

即：**未链接 ≠ 未登记**。INDEX §「文档收录规则」（L428–445）定义的 L1–L4 分层是现行口径：
L1 入口 + L2 核心域逐文件、L3 报告/流水账按目录索引、L4 靠自动脚本兜底。本轮复核确认该规则在执行。

## 2. 反引号 / 裸路径引用检查（非链接形态）

除可点击链接外，两文件还大量用反引号写路径（如版本快照、目录树）。脚本初筛疑似失效
README 21 处、INDEX 14 处，逐条核对上下文后分类如下。

### 2.1 README.md

| 疑似路径 | 判定 | 依据 |
|---|---|---|
| `docs/V160_P0_IMPLEMENTATION_REPORT_20260331.md`（L635） | ⚠️ **真失效（唯一一处）** | 文件不存在、全仓无同名近似文件；原文已自标「原文已失效，待补」 |
| `src/lib/workflow/versioning.ts`、`src/lib/automation/default-templates.ts`、`automation-hooks.ts`、`automation-storage.ts`、`src/lib/webhook/types.ts`、`WebhookManager.ts`、`delivery.ts`、`src/hooks/useWebhooks.ts`、`src/components/webhook/`（L264–276 目录树） | 历史快照，已订正 | L278–280 已有订正注记明示「在后续重构中已删除/合并」；实测 `src/lib/automation/` 仅剩 `automation-engine.ts`，`src/lib/webhook/` 仅剩 `index.ts`，`src/components/webhook/` 与 `useWebhooks.ts` 确不存在。问题仅在目录树本体未内联标注（建议 P2-2） |
| `src/middleware/rate-limit.ts`（L269） | 已迁移，有注记 | 同行注「原 … 已迁移」，现行文件 `src/lib/middleware/rate-limit.ts` 存在 |
| `src/middleware.ts`（L852） | 历史叙述 | 同段明示已重命名为 `src/proxy.ts`，该文件存在 |
| `lib/a2a/`、`lib/agents/`（L672） | 简写 | 同句注「均指 `src/lib/` 下」，`src/lib/a2a/`、`src/lib/agents/` 均存在 |
| `lib/agent-scheduler/`（L672） | 简写但目标不存在 | `src/lib/agent-scheduler/` 不存在；实际在 `src/lib/agents/scheduler/` 下。属历史合并叙述中的旧名（建议 P3-1 顺手订正为 `src/lib/agents/scheduler/`） |
| `lib/jwt-secret.js`（L2200） | 误报（子项目相对路径） | 在 `7zi-backend/websocket-service/` 目录树中，相对该子项目成立：实测 `7zi-backend/websocket-service/src/lib/jwt-secret.js`、`7zi-backend/websocket/lib/jwt-secret.js` 均存在 |
| `/api/email` | 误报 | 是 API 路由而非文件；契约文档 `API_EMAIL_ROUTE.md` 存在 |
| `docs/reports/R191-A/B/C/D-*`（L1249 等） | glob 简写 | 4 篇实际文件存在且 INDEX 已逐篇链接 |
| `docs/INDEX`、`src/lib/...` 等 | 省略写法 | 正文简写/前缀说明（L96 明示口径），所指文件存在 |
| `src/lib/error-reporting`（裸路径扫描命中） | 误报 | 实际上下文均为子项目路径 `7zi-frontend/src/lib/error-reporting/...`，该目录存在（另主仓为 `src/lib/error/`、`src/lib/errors/`，README L1157 已有口径说明） |

### 2.2 INDEX.md

| 疑似路径 | 判定 | 依据 |
|---|---|---|
| `docs/archive/`（L436、L1186） | 已自我声明不存在 | 原文即写「该目录已不存在」「不要新建」，非失效引用；现行归档口径为根 `reports/archive-<YYYY>/` 与 `docs/reports/`（`reports/archive`、`reports/archive-2026` 均存在） |
| `docs/DEPLOYMENT`、裸文件名 `R186-A-performance-gate-fix.md`、`R187-D-reports-archive-migration.md`、`reports/R183-D-*`、`R184-A/B/C-*`、`docs/reports/R185-A/B-*` 等 | 简写/glob | 对应完整路径文件均存在，且多已在 L315/L326/L927 等处以可点击链接形式给出 |
| `encryption.ts`、`manager.ts`（L18、L30）、`search-filter.ts`（L18） | 裸文件名简写 | 实测存在于 `src/lib/backup/`、`src/lib/security/`、`src/lib/collaboration/`、`src/lib/undo-redo/`、`src/lib/search-filter.ts` 等域目录；上下文（Search 域、备份覆盖缺口）可定位，非死链 |
| `src/lib/...`、`reports/archive-` 等 | 前缀/简写 | 同 README |

**小结：反引号层面没有隐藏的批量死链；唯一真失效是 README L635 的 V160 报告引用，且文档本身已承认失效。**

## 3. `docs/` 目录结构与索引一致性

### 3.1 一致的部分（已验证）

1. **自动清单零漂移**：`node scripts/gen-docs-index.mjs --check` 通过（退出码 0）。
   自动区块内统计「1043 个文档文件（.md/.yaml），0 个未跟踪」与 `git ls-files --cached --others --exclude-standard` 口径一致。
2. **子目录全量对齐**：INDEX §文档结构树列出的 19 个子目录（adr/api/components/developer/lib/
   performance/realtime-collab/releases/seo-examples/v1.7.0/v1.8.0/search/workflow/backup/
   agents-scheduler/dev/dev-tasks/process/reports）与磁盘 `docs/` 一级子目录集合**完全一致**，无幽灵条目、无遗漏目录。
3. **结构树点名文件全部存在**：`docs/README.md`、`INDEX.md`、`QUICKSTART.md`、`ARCHITECTURE.md`、
   `API.md`、`DEPLOYMENT.md`、`CHANGELOG.md`、`ARCHITECTURE_DIAGRAMS.md`、`ci-cd.md`、
   `microservice-design.md`、`mcp-server-architecture.md`，以及 `adr/`（README + 0001–0009 共 10 篇，
   与树中列举一致）、`api/README.md`、`api/openapi.yaml` 等抽查点全部命中。
4. **canonical 副本标注到位**：`docs/README.md`、`docs/API.md`、`docs/DEPLOYMENT.md`、`docs/CHANGELOG.md`
   文件头均有 2026-12-12 定版注记，指向根目录现行版，INDEX 亦有「现行入口」说明，不会误导读者（抽读确认）。
5. **规模分布**：`docs/*.md` 顶层 317 篇、`docs/reports/` 453 篇、`docs/process/` 218 篇，
   与 INDEX 正文「700+ 篇、近半流水账」的叙述口径相符（实际总量以自动区块 1043 为准）。

### 3.2 索引形态的已知取舍（非缺陷，但影响可发现性）

1. **自动清单为纯文本路径**：脚本生成的条目是 `` `path/file.md` `` 纯文本而非 `[text](path)` 链接，
   GitHub/IDE 阅读时不能点击直达（236 篇顶层及核心域文件受影响）。功能上「可查到」，体验上「要点很多次」。
2. **reports/process 折叠**：430 + 218 篇只在自动区块显示目录与总数，逐篇检索要靠
   GitHub 文件浏览器或全仓搜索。INDEX 手动区只链接了近期 R18x–R198 系列，早期 `T###_报告.md` 无系列入口页
   （`docs/reports/README.md`、`docs/process/README.md` 存在，但 INDEX 未在导航区为其设显眼的可点击入口——见建议 P2-3）。
3. **L2 核心域部分文件仅在自动区块以文本登记、手动导航无可点击项**，例如
   `api/README.md`、`api/UNIFIED_RESPONSE_FORMAT.md`、`api/openapi.yaml`（结构树称其为「现行入口」，
   但 API 手动节链接的是 `api/API-DOCUMENTATION.md`、`api/ratings.md` 等）、
   `developer/*`（3 篇）、`components/*`（5 篇）、`realtime-collab/*`（2 篇）、`v1.7.0/`、`v1.8.0/` 版本目录。
   文件都在、自动区块也列了，只是手动导航没有给它们点击入口。

### 3.3 与自动清单口径不一致的边缘项（磁盘 1051 vs 清单 1043，差 8）

| 文件 | 原因 | 影响 |
|---|---|---|
| `docs/DEV_TASK_LOG_20261212.md` | 被 `.gitignore:141` 的 `DEV_TASK_*.md` 规则排除，脚本的 git 清单口径不收录 | 这是 8 个差额中唯一成因明确的 `.md`：若按本地流水账ignore处理则合理；若本意为共享文档，应改名使其被跟踪 |
| `docs/API_QUICK_REFERENCE.ts`、`docs/API_STRUCTURE_DIAGRAM.ts` | `.ts` 不在脚本收录扩展名（.md/.yaml/.yml）内，但被 INDEX 手动链接（链接本身有效） | 文档区混放可执行 `.ts`，定位尴尬，详见建议 P1-2 |
| `docs/ARCHITECTURE_DIAGRAM.html`、`docs/lib-dependencies.dot` | 同上，非 md/yaml 不收录 | 低影响，建议补一行目录登记或改名收录 |
| `docs/seo-examples/blog-article-schema.txt`、`blog-breadcrumb-schema.txt`、`google-search-console-setup.txt` | 同上 | 低影响，seo 素材类，可接受 |

> 注：磁盘 1044 个 md/yaml 文件 − 1 个被 ignore 者 = 清单 1043，账目闭合；其余 7 个为非 md/yaml 文件。

### 3.4 近名重复文档族（易混淆，非失效）

顶层散落文档中存在多组近名文件，INDEX 手动导航只选了现行版，但读者在文件浏览器/搜索时极易打开旧版：

- **部署类**：`DEPLOYMENT.md`（历史副本）/ `deployment.md` / `DEPLOYMENT-GUIDE.md` / `DEPLOYMENT-GUIDE-v2.md` /
  `DEPLOYMENT-CLUSTER.md` / `DEPLOYMENT-CHECKLIST.md` / `DEPLOYMENT-SUMMARY.md` / `FINAL-DEPLOYMENT-GUIDE.md` /
  `DOCKER_DEPLOYMENT.md` / `TURBOPACK_DEPLOYMENT.md` / `TURBOPACK_PRODUCTION_DEPLOYMENT.md` / `turbopack-deployment.md` 等，
  现行入口为根 `DEPLOYMENT.md`（INDEX 已声明）；
- **错误处理类**：`ERROR-HANDLING.md` / `ERROR_HANDLING.md` / `ERROR_HANDLING_GUIDE.md` /
  `ERROR_HANDLING_GUIDE_COMPLETION_REPORT.md` / `ERROR_HANDLING_REVIEW.md` / `ERROR-IMPLEMENTATION-SUMMARY.md`；
- **安全审计类**：`SECURITY_AUDIT_REPORT.md` / `SECURITY_AUDIT_v180.md` / `security-audit.md` /
  `security-audit-0512.md` / `security-audit-2026-05-08.md` 等。

这类问题不是“链接失效”，但属于可发现性风险：建议加一张 canonical 映射表（建议 P1-3），而不是批量删除（删除涉及 git 历史与多副本同步，需单独决策）。

## 4. 修复建议（仅建议，未执行）

### P1 — 值得处理

1. **清掉 README 唯一的真死引用**：`README.md:635`「文档: docs/V160_P0_IMPLEMENTATION_REPORT_20260331.md
   （原文已失效，待补）」。三选一：补写该报告、改为指向现行替代文档的链接、或直接删该括注。
   这是全仓两份入口文档中唯一对不上的路径，改动面极小。
2. **`docs/` 里的 2 个 `.ts` 文件**（`API_QUICK_REFERENCE.ts`、`API_STRUCTURE_DIAGRAM.ts`）：
   若为文档示例代码，建议改以 `.md` 承载或移入示例目录并在索引注明；若为可运行脚本，建议移出 `docs/`。
   现状下它们在自动清单的统计口径外，只靠手动链接被发现，容易在后续整理时漏掉。
3. **加「近名文档 canonical 映射」小节**（放 INDEX 手动区或 `docs/reports/README.md`）：
   对部署类、错误处理类、安全审计类等重复族各定一行「现行版 = X，其余为历史快照」，
   并考虑给历史副本文件头补跳转注记（复用已有的 canonical 注记做法）。
   只加注记、不删文件，风险最低。
4. **明确 `docs/DEV_TASK_LOG_20261212.md` 的定位**：若为本地流水账，维持 ignore 并在注释里写明；
   若为共享文档，改名（如 `docs/dev/TASK_LOG_20261212.md` 已有 `dev/` 目录）并纳入 git 跟踪，
   避免它永久游离在自动清单之外造成“差 1 篇”的反复疑问。

### P2 — 体验改进（可选）

1. **让自动清单顶层条目可点击**：修改 `scripts/gen-docs-index.mjs` 的 `renderBlock`
   （顶层 `docs/*.md` 与非折叠子目录改为 `[path](./path)` 链接；reports/process 维持折叠文本）。
   这是脚本侧小改，需连同 `--check` 口径一起验证；收益是 236 篇文档在 GitHub 上可直接跳转。
2. **给 README v1.12.2 目录树（L264–276）内联标注已删除项**：在已删条目行尾加「（已删除，见下方订正注）」
   或直接划线，避免只读到树、读不到下方注记的读者误判现状。
3. **手动导航补齐 L2 可点击入口**：在 API 节补 `api/README.md`、`api/openapi.yaml`（正文称其为现行入口却无链接）；
   为 `docs/reports/README.md`、`docs/process/README.md` 在导航区各加一行可点击入口，
   使 648 篇折叠流水账至少有一个系列级跳板。
4. **非 md/yaml 的 4 个文件**（`ARCHITECTURE_DIAGRAM.html`、`lib-dependencies.dot`、3 个 seo `.txt`）
   在 INDEX 手动区补一行登记即可，无需改脚本口径。

### P3 — 顺手项

1. README L672 历史合并叙述中的 `lib/agent-scheduler/` 订正为 `src/lib/agents/scheduler/`。
2. INDEX 中 `encryption.ts`/`manager.ts`/`search-filter.ts` 等裸文件名建议补全为域路径（如 `src/lib/backup/encryption.ts`），减少定位成本。
3. 外链存活（本轮未覆盖）：README 的 21 处外部 URL 如需校验，可加一条 CI 检查或季度人工抽查，不必常态化联网扫描。
4. CI 侧建议：把 `node scripts/gen-docs-index.mjs --check` 固化为文档变更的必过门禁（目前靠自觉运行）；
   并可附加一条链接检查（仅本地链接，零失效基线已建立，后续可用同脚本复跑本报告的解析逻辑）。

## 5. 复跑方法

在仓库根执行以下只读命令即可复现本报告主要结论：

```bash
node scripts/gen-docs-index.mjs --check        # 自动清单漂移检查（本轮通过）
find docs -type f | wc -l                      # 1051（含非 md/yaml 与被 ignore 者）
git -c core.quotepath=false ls-files --cached --others --exclude-standard -- docs | wc -l  # 1043（去扩展名过滤 ≈ 清单数）
git check-ignore -v docs/DEV_TASK_LOG_20261212.md   # 确认差额成因
```

Markdown 链接失效检查逻辑：解析 `[..](target)` → 剥离 `#anchor`/`?query` → 相对所在文件解析 →
不存在即记失效并按唯一目标去重（本轮 README 83 处/INDEX 240 处，失效均为 0）。
反引号路径需人工看上下文（历史快照、glob、子项目相对路径误报较多），不建议全自动判死。

---
*检查日期：2026-12-13（Asia/Shanghai）。本报告为子代理 B 交付物，仅新增本文件，未修改 README/INDEX/docs 任何既有文件，未执行 git 写操作。*
