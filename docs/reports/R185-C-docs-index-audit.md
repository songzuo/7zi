# R185-C 文档索引完整性审计报告

> 审计范围：根 `README.md`、`docs/INDEX.md` 与 `docs/` 实际文件列表三方对照；`docs/reports/` 及根 `reports/` 下 R183/R184 系列完整性与命名一致性。
> 审计日期：2026-12-12 | 角色：R185-C 子代理（只读核对 + 小幅索引修复）

## 结论摘要

| 检查项 | 结果 |
|---|---|
| `docs/INDEX.md` Markdown 本地链接失效 | **0**（202 条链接全部可达） |
| 根 `README.md` Markdown 本地链接失效 | **0**（80 条中 61 条本地全可达，19 条外链/锚点） |
| README 快速开始命令 vs `package.json` scripts 不符 | **0 项真实不符**（8 处表面缺口均为已声明子目录上下文；1 处建议项见 §4） |
| `docs/` 自动清单漂移 | 审计中由并发提交（R185-A/B）造成 737→740（含本报告），已刷新并 `--check` 通过 |
| R183/R184 在 `docs/reports/` | **不存在**（实际位于根 `reports/`，任务表述与磁盘不一致） |
| R183/R184 在 INDEX/README 登记 | **此前零条目** → 本轮已补登记（见 §5） |
| R183 系列齐全性 | 仅见 R183-D；R183-A/B/C 全仓（含 git 历史）无文件 |
| R184 系列齐全性 | A/B/C 三篇齐全，命名一致 |

**发现问题总数：4**（① R183/R184 登记缺口，含 4 文件；② R183-A/B/C 缺失待确认；③ 报告双目录并存易混淆；④ README 前端 pnpm 节内 `npm run test` 口径建议项）。**已修复索引条目：5**（R183-D、R184-A、R184-B、R184-C、R185-C 本篇；另 R185-A/B 链接在补记中一并登记，正文小节见 §5）。类型为「按目录索引、不逐条展开」的流水账（`docs/process/` 218 篇、`docs/reports/` 150 篇、非 md/yaml 的 7 个文件）不计为缺失，理由见 §2。

## 1. 索引指向不存在的文件（失效链接）

方法：提取 Markdown 链接并按 `docs/INDEX.md` / 根 `README.md` 所在目录解析，逐条 `exists()` 核验；另对反引号包裹的路径型引用做存在性抽查（排除 glob/通配与扩展名片段）。

- `docs/INDEX.md`：202 条 Markdown 链接，本地链接 **0 失效**。反引号路径引用中仅 3 处「失效」为误报：`docs/INDEX.md:420` `` `docs/*.md` ``（glob 通配）、`docs/INDEX.md:905` `` `.md/.yaml` ``（扩展名片段）、`docs/INDEX.md:906` `` `docs/DEPLOYMENT*.md` ``（glob，匹配 `docs/DEPLOYMENT-GUIDE.md` 等真实文件），均非失效链接。
- `README.md`：80 条 Markdown 链接，本地 **0 失效**（19 条为 `http` 外链/页内锚点）。反引号路径引用抽查的 `.github/workflows/ci.yml`（`README.md:64,1769`）、`backend-ci.yml`（`README.md:1252,2042,2058,2095`）、`security.yml`（`README.md:1769`）经核实均存在于 `.github/workflows/`（git 跟踪），属上一版脚本误用相对 `docs/` 解析的误报，不计入失效清单。
- 结论：**无「索引指向不存在文件」问题**，无需改动任何既有链接。

## 2. 索引缺失文档（实际有文件、INDEX 无链接）

表面统计：`docs/` 共 744 个文件（审计后期 746，并发新增 R185-A/B），其中仅 `.md/.yaml/.yml` 737→740 个纳入自动清单口径（含本报告）；`docs/INDEX.md` 的 Markdown 直链覆盖 160 个不同文件。

按 `docs/INDEX.md:413` 起「文档收录规则」分层判定（L3 流水账只按目录索引、L4 散落文档由自动区块兜底），**真正缺口为 0**：

| 类别 | 数量 | 判定 |
|---|---|---|
| `docs/process/` 流水账（`dev-tasks/`、scheduler-state、`T###_报告.md` 等） | 218 | 设计内：INDEX 按目录条目 + 数量索引（`docs/INDEX.md:816`），不逐条展开，不计缺失 |
| `docs/reports/` 报告归档 | 147→150 | 设计内：同上按目录索引（`docs/INDEX.md:824`，已随自动清单刷新为 150）；**但其中 R 系列专项报告的登记问题见 §3/§5** |
| 非 `.md/.yaml` 文件（`.html` 1、`.ts` 2、`.dot` 1、`.txt` 3） | 7 | 自动脚本口径（`.md/.yaml`）之外，不在索引承诺范围内，不计缺失 |
| `docs/*.md` 顶层与其余子目录（`adr/`、`api/`、`components/`、`dev/`、`developer/`、`lib/`、`performance/`、`realtime-collab/`、`releases/`、`v1.7.0/`、`v1.8.0/` 等） | 372（自动区块反引号清单内） | 自动区块已逐文件列出，经脚本与磁盘逐一比对：顶层缺失 0、非 `process/reports` 子目录缺失 0 |

唯一例外：自动区块（`<!-- AUTO-DOCS-INDEX:START/END -->`，由 `node scripts/gen-docs-index.mjs` 生成）只覆盖 `docs/`，**根 `reports/`（216 篇跟踪文件）不在其范围内**。R183/R184 即因此从未进入任何索引——此为本轮 §5 修复的对象，非自动区块覆盖内缺失。

### 审计中出现的自动区块漂移（已处理）

审计开始时 `node scripts/gen-docs-index.mjs --check` 通过（737）；其间并发提交 `f13bf0fea6`（R185-A）与 `746b60ac7c`（R185-B）使 `docs/reports/` 147→149、`docs/` 总数 737→739，`--check` 转为漂移失败。本轮已运行 `--write` 刷新（`docs/INDEX.md:451` 统计 737→740、`docs/INDEX.md:824` 一带 147→150，含本报告），`--check` 恢复通过。指引：后续任何 `docs/reports/` 新增报告入库后应重跑 `--write`。

## 3. R183/R184 系列完整性与命名一致性

任务表述为检查 `docs/reports/` 下 R183/R184，但实测：**`docs/reports/` 下按 `R18*` 无任何文件**；两系列实际位于仓库根 `reports/`。全仓（`git ls-files`）命中 4 个文件，且 `git log` 可追溯提交链完整。

| 报告 | 实际路径 | 入库提交 | 后续回写 | 判定 |
|---|---|---|---|---|
| R183-D 安全审计 | `reports/R183-D-security-audit.md` | `ab8c0edbdd`（归档） | `6806b025d0`（脱敏复核补记） | ✅ 存在；命名符合 `R183-<字母>-<主题>.md` |
| R183-A / B / C | — | — | — | ❓ **全仓（含 git 历史）无文件**：是未派单、未提交还是命名漂移，单凭磁盘无法判定，**只报告不补造** |
| R184-A 依赖/TODO 审计 | `reports/R184-A-deps-todo-audit.md` | `4661546cff` | `f05a842a4b`、`a11a4f6d2c` | ✅ 齐全，有回写 |
| R184-B API 路由审计 | `reports/R184-B-api-route-audit.md` | `8ea78fd6c4` | `a11a4f6d2c`、`69cfc73311` | ✅ 齐全，有回写 |
| R184-C a11y 审计 | `reports/R184-C-a11y-audit.md` | `2679b458cc` | `1e6f76d2e0`、`449faa50af`、`a11a4f6d2c` | ✅ 齐全，有回写 |

- **齐全性**：R184 A/B/C 三篇齐全且均有后续修复回写；R183 仅 D 一篇，A/B/C 缺失成因待主代理对照派单记录确认（可能本轮次仅派了 D 子任务，则属预期）。
- **命名一致性**：四文件均为 `R18<轮次>-<字母大写>-<kebab主题>.md`，与已入库的 R166 系列（`docs/reports/R166-A-health-2026-12-11.md` 等）及 R185-A/B（`R185-A-performance-audit.md`、`R185-B-worktree-hygiene.md`）同构，✅ 一致。唯一不一致在**存放目录**：R166 在 `docs/reports/`，R183/R184 在根 `reports/`，R185-A/B 又回到 `docs/reports/`——双目录并存问题见 §5 第 3 条。
- **索引登记**：修复前 `docs/INDEX.md` 与根 `README.md` 对 `R183|R184` 检索**零命中**（对照：INDEX 有 R160–R173 增量小节且止步于 R173）。此为本次唯一实质登记缺口。

## 4. README 快速开始命令 vs `package.json` scripts

核对三处脚本表：根 `package.json`（`dev`、`dev:turbo`、`dev:webpack`、`type-check`、`lint`、`test:run`、`build`、`start`、`test:e2e`、`test:coverage`、`format`、`check:deps`、`build:check` 等）、`7zi-frontend/package.json`（`storybook`、`build-storybook`、`test`、`lint` 等）、`7zi-backend/package.json`（`test:websocket`、`test:workflow`、`start:websocket`、`start:workflow`、`dev` 等）。

逐行扫描 README 中全部 `npm run`/`pnpm run` 命令并按行所在子目录上下文归属后，**真实不符为 0**，依据如下：

- 快速开始主段（`README.md:102-122`）：`dev`/`dev:turbo`/`dev:webpack`/`type-check`/`lint`/`test:run`/`build`/`start` 全部存在于根脚本 ✅。
- 子项目段均已显式声明「在子目录内执行（根 package.json 无这些脚本）」：前端 `README.md:1601,1684-1686`（`storybook`/`build-storybook`/`test` 在 `7zi-frontend` ✅）；后端 `README.md:134-135`、`1619-1624`、`2009-2022`、`2163-2178`（`test:websocket`/`test:workflow`/`start:websocket`/`start:workflow` 在 `7zi-backend` ✅）。先前脚本扫描报的 8 处「MISSING」均为忽略 `cd`/代码块标题上下文后的误报。
- 建议项（**不计真实不符，未改**）：`README.md:1604-1605` 前端代码块内混用 `npm run test`/`npm run lint`，而同块 `README.md:1600-1603` 强调该子项目必须用 pnpm（`pnpm install`，根 `pnpm-workspace.yaml`）。功能上 `7zi-frontend` 亦存在 `test`/`lint` 脚本，故不算命令错误，仅口径微瑕；是否统一改为 `pnpm run test/lint` 留主代理定夺（另 `README.md:1685,1949` 的表格亦写 `npm run test`，与其 pnpm 依赖树叙述并存）。
- 历史版本章节中的旧命令数字为快照叙述，README 已自述以「快速开始」节为准，不回写（`docs/INDEX.md` 文档巡检补记口径一致）。

## 5. 本轮已做的索引修复（逐条）

仅修改 `docs/INDEX.md`（手工区，未动自动区块标记内任何行；自动计数由脚本另行刷新）：

1. **「📊 报告（归档）」节补登记**（原 `docs/INDEX.md:301-313` 一带，纯文字列表无链接）：新增双目录混淆提示（含根 `reports/` 216 篇 / `docs/reports/` 150 篇口径）+ R183/R184 四篇直链至**已存在**的根 `reports/` 文件 + R185-A/B/C 三篇链接至 `docs/reports/`。共新增 7 条链接，全部经存在性核验。
2. **「🆕 最新更新」新增「R183–R185-C 增量」小节**（紧随「文档巡检补记」之后、`v1.14.4` 之前）：记录 R183-D 入库链（`ab8c0edbdd`/`6806b025d0`）、R183-A/B/C 缺失待确认、R184-A/B/C 齐全及回写链（`2679b458cc`/`4661546cff`/`8ea78fd6c4` + `a11a4f6d2c`/`69cfc73311`/`1e6f76d2e0`/`449faa50af`/`f05a842a4b`）、R185-A/B 入库与计数变化，并链回本报告。
3. **自动区块刷新**：运行 `node scripts/gen-docs-index.mjs --write`（737→740、`docs/reports/` 147→150，含本报告），`--check` 通过。

**注（计数时点）**：计数已含本报告（740/150），提交后 `--check` 应直接通过；若其间再有并发入库使计数变动，重跑一次 `--write` 即可。

## 6. 只报告不改的待决项（ 选择依据：不确定即不改 ）

1. **R183-A/B/C 去向**：全仓无痕迹。若系从未派单则无事；若曾在别处完成未入库，需主代理按派单记录定位后再登记（本轮不补造文件、不猜路径）。
2. **报告双目录归一**：根 `reports/`（216 篇）与 `docs/reports/`（150 篇）长期并存，R166 在后者、R183/R184 在前者、R185-A/B 在后者。迁移/归一涉及上百文件路径与既有链接，远超「小幅索引修复」范围；建议主代理立专项决定唯一归口后再批量迁移，本轮仅在 INDEX 手工区加警示与双目录登记。
3. **`docs/INDEX.md:301` 附近「以下报告已移至 `archive/` 目录」**：根 `archive/` 目录确实存在（898 个文件），该句本身不算错误链接，但与上列双目录事实叠加容易误导，已由本轮补记注脚澄清，未删原句。
4. **`README.md:1604-1605,1685,1949` 前端 `npm run test/lint`**：脚本真实存在，仅与 pnpm 口径略不一致，列为建议项，主代理可一并改为 `pnpm run`（本轮未改 README，避免扩大改动面）。

## 7. 复核命令（可复现）

```bash
# 自动区块漂移校验
node scripts/gen-docs-index.mjs --check
# 计数
find docs -type f | wc -l                       # 审计后期 747（含并发新增与本报告）
find docs/reports -type f | wc -l               # 150（含本报告）
git ls-files reports/ | wc -l                   # 根 reports/ 跟踪 216
# R183/R184 定位
git ls-files | grep -E 'R183|R184'              # 仅 reports/R183-D-*、reports/R184-A/B/C-*
grep -n "R183\|R184" docs/INDEX.md README.md     # 修复前零命中，修复后见手工区与增量小节
```

## 8. 改动与提交范围

- 新增：`docs/reports/R185-C-docs-index-audit.md`（本报告）
- 修改：`docs/INDEX.md`（自动区块计数刷新至 740/150 + 手工区 R183–R185-C 登记与增量小节）
- 未触碰任何代码、`README.md`、`.env.production`（遵守铁律：无 force push/删分支/reset/clean；未跟踪与他方在制品未动，工作区 `git status` 审计期间干净，并发提交 `f13bf0fea6`/`746b60ac7c` 为他方正常入库）。
