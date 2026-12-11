# T665 README 死链修复 — 停手报告（未编辑 README）

- 任务：T665-readme-deadlinks
- 工作目录：/root/.openclaw/workspace
- 状态：**因约束停手，未修改 README.md**（仅新建本报告）

## 1. 停手原因：README 有他人未提交改动

按任务约束「改前 git status 确认 README 无他人未提交改动，有则停手上报」：

```
$ git status --porcelain -- README.md
 M README.md
$ git diff --numstat -- README.md
422	213	README.md
$ ls -l README.md  → 2026-12-09 10:27，106898 bytes，2065 行
$ git log -1 -- README.md → ba24addb78 2026-10-24（未提交改动非已提交版）
```

即 README 已有大批未提交在制品（422 insertions / 213 deletions，含快速开始重写、新增 docs/DEPLOYMENT-GUIDE.md、docs/ci-cd.md、docs/api/openapi.yaml 等链接、仓库结构章节等）。在此之上叠加死链编辑易冲突/覆盖他人在制品，故按纪律停手，不做任何 README 编辑，不 `git reset/clean`。

## 2. 只读复核（自写 Python 小脚本扫本地 markdown 链接）

脚本逻辑：正则 `\]\(([^)]+)\)`，跳过 http(s)/# /mailto，剥 `#anchor`，相对文件目录解析，`os.path.exists` 不存在记缺失。

### README.md：缺失 6 处（审计所称 5 文件、6 行引用；REACT_COMPILER 出现 2 次）

| 行 | 目标 | 仓内同名/近似实际文件（git ls-files） | 结论 |
|----|------|----------------------------------------|------|
| 592 | docs/AGENT_REGISTRY.md | 无同名 .md；仅代码 src/lib/a2a/agent-registry.ts 等 | 无文件 → 改纯文本+注缺失 |
| 602 | docs/A2A_PROTOCOL_V2.1.md | 有 A2A_PROTOCOL_V2_IMPLEMENTATION.md（根目录），版本不同（V2≠V2.1），非同名文档 | 不冒充等价 → 宜纯文本+注缺失，或经人工确认后改指根文件 |
| 610 | docs/V160_P0_IMPLEMENTATION_REPORT_20260331.md | 无同名/近似 | 纯文本+注缺失 |
| 618 | docs/APM_INTEGRATION.md | 有 docs/reports/APM_INTEGRATION_DEEPEN_v170.md（深化版，名异）及 src/app/api/monitoring/apm/README.md | 名异 → 宜纯文本+注，或人工确认改指 |
| 735 | REACT_COMPILER_OPTIONAL_IMPLEMENTATION.md | 无同名；近似 archive/reports-2026-10/REACT_COMPILER_*、docs/REACT_COMPILER_*、docs/adr/0009-react-compiler-adoption-strategy.md | 纯文本+注缺失 |
| 754 | REACT_COMPILER_OPTIONAL_IMPLEMENTATION.md（同上第2处） | 同上 | 纯文本+注缺失 |

对比基线：审计 5 文件 → 脚本 6 行缺失（REACT 计 2 行）。README.md 本地链接缺失数现为 **6**，本任务未改，故仍为 6（非 5→0）。

## 3. bin/start-*.sh 作用域（只读确认，待随 README 解冻一并改）

审计位置约 :1862,1866,1870，现工作区行号：

- L1837 目录树：`├── bin/start-workflow-service.sh` —— 实际在 7zi-backend/workflow-service/bin/start-workflow-service.sh，应标注其所属路径。
- L1861 `./bin/start-all.sh`、L1865 `./bin/start-websocket.sh`、L1869 `./bin/start-workflow.sh`：上下文已 `cd 7zi-backend`，相对路径本身可执行，但表述易误读为仓库根 bin/。建议统一标注为 `7zi-backend/bin/start-*.sh`（或注明「在 7zi-backend/ 下运行 ./bin/...」）。
- L1877 表头 `bin/start-*.sh`、L1887 说明 `bin/start-*.sh`、L1327 `bin/start-*.sh`：均应补 `7zi-backend/` 前缀作用域。

实际存在文件：`7zi-backend/bin/start-all.sh`、`7zi-backend/bin/start-websocket.sh`、`7zi-backend/bin/start-workflow.sh`（仓库根无 bin/start-*.sh）。

## 4. docs/INDEX.md 死链（本任务不改，仅上报）

只读脚本结果：缺失 **11** 处（审计称 10 处，口径差 1，可能含 L337 重复引用 API-REFERENCE 两次）：

L42 ../V110_CODE_GENERATION_IMPLEMENTATION_REPORT.md；L45 ../v120_ROADMAP.md；L127/L337 ./API-REFERENCE.md（同目标 2 处）；L130 ./API-COMPLETE-REFERENCE.md；L131 ./API-DOCUMENTATION.md；L132 ./API-MAIN.md；L181 ../TEST_ANALYSIS_REPORT.md；L182 ../TEST_COVERAGE_REPORT.md；L232 ../UI_IMPROVEMENT_PROPOSAL.md；L277 ../SCRIPTS.md。

建议另开任务按同一规则处理（有近似文件改指、无则纯文本+注缺失），勿在本任务顺手修改。

## 5. 解冻后待执行清单（供主代理/后续 worker）

1. 先确认 README 未提交改动（422+/213-）归属：提交或留档，工作区干净后再改，以免覆盖在制品。
2. 逐行处理上表 6 行：无真同名文件者改纯文本并加「（目标文件缺失，待补）」；A2A_PROTOCOL_V2_IMPLEMENTATION.md、APM_INTEGRATION_DEEPEN_v170.md 是否可作替代链接，须人工确认版本/内容对应后再改指，不得默认冒充。
3. bin 路径统一标注 `7zi-backend/bin/`（L1327、1837、1861、1865、1869、1877、1887）。
4. 改后重跑同一脚本，目标 README 缺失 6→0（或剩余数如实记录）。

## 6. 纪律确认

未修改 README.md；未动 docs/INDEX.md；未新建任何空文档冒充；未执行 git reset/clean/force push；仅新建本报告文件。
