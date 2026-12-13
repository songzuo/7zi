# T982 报告 — 仓库合规入口补齐（2026-12-13）

> 任务范围：仅文档 / 元数据（LICENSE、docs/INDEX.md、README.md 局部）。
> 版本口径：根 `package.json` = **v1.14.4**（唯一事实源），本任务未 bump。

---

## 1. 结论表

| # | 事项 | 动作 | 文件 | 验证结果 |
|---|------|------|------|----------|
| 1 | 根目录缺失 MIT License | **新增** MIT License 全文，版权行 `Copyright (c) 2026 7zi (songzuo)` | `LICENSE`（新文件，1070 字节，未被 `.gitignore` 排除，`git status` 显示 `?? LICENSE`） | ✅ 文件存在、非忽略、文本为标准 MIT 全文 |
| 2 | `docs/INDEX.md` 未收录 `DEV_TASK_LOG_20261212.md` | 在「📊 分析与报告」节末尾补录 1 条（无超链接形式 + 忽略规则说明） | `docs/INDEX.md`（+2 行） | ✅ `--write` 与 `--check` 均 exit 0；`git diff --stat` 仅 +2 行，无自动区块大改 |
| 3 | README `./bin/*.sh` 相对路径歧义 | 在同一段（2234–2255 代码块）内为 3 处 `./bin/start-*.sh` 补「仓库根等价路径：`7zi-backend/bin/...`」，并加 1 行前置说明 | `README.md`（+4 / -3 行，全部落在 2239–2252 区间） | ✅ 三处脚本均实际存在于 `7zi-backend/bin/`；README 其余内容零改动 |

**总体验证**：`node scripts/gen-docs-index.mjs --write` → exit 0；`node scripts/gen-docs-index.mjs --check` → exit 0（`✓ docs/INDEX.md 自动区块与磁盘现状一致`）。

---

## 2. LICENSE 全文确认

**来源**：MIT License 标准模板（SPDX `MIT`，与 README 第 5 行徽章 `[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)` 指向的许可证一致）。

**署名依据**：

| 依据 | 内容 |
|---|---|
| README 徽章 | 第 5 行声明 MIT，并链接 `opensource.org/licenses/MIT` |
| GitHub 权威源 | `https://github.com/songzuo/7zi`（README 多处引用），故版权人主体取 `7zi (songzuo)` |
| 包元数据 | `7zi-backend/package.json` 第 76 行已声明 `"license": "MIT"`，与本文件一致 |

**版权行**：`Copyright (c) 2026 7zi (songzuo)`（年份取当前年份 2026）。

**全文**（标准 MIT 21 段文本，无删改）：

```
MIT License

Copyright (c) 2026 7zi (songzuo)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

**未改动**：`package.json` / `7zi-backend/package.json` / `7zi-frontend/package.json` 的 `author`、`license` 字段一律未动（按任务要求属他人范围）。

**Git 状态**：`git check-ignore -v LICENSE` → exit 1（未被任何 ignore 规则排除），可正常入库。

---

## 3. `docs/INDEX.md` 补录前后行级对比

插入位置：「### 📊 分析与报告」节末尾，紧接 `VERIFICATION_REPORT.md` 之后、`### 🔐 错误处理与安全` 之前（保持该节原有「一行一条 + 缩进子条目」的风格）。

**改动前（行 251–261）**：

```
251: - **[PROJECT_SUMMARY.md](./PROJECT_SUMMARY.md)** - 项目总结
252: - **[TECH_DEBT.md](./TECH_DEBT.md)** - 技术债务分析
253: - **[PORTFOLIO_OPTIMIZATION_REPORT.md](./PORTFOLIO_OPTIMIZATION_REPORT.md)** - Portfolio 优化报告
254: - **[WEB_VITALS_IMPLEMENTATION_SUMMARY.md](./WEB_VITALS_IMPLEMENTATION_SUMMARY.md)** - Web Vitals 实现总结
255: - **[WEB_VITALS_OPTIMIZATION.md](./WEB_VITALS_OPTIMIZATION.md)** - Web Vitals 优化
256: - **[VERIFICATION_REPORT.md](./VERIFICATION_REPORT.md)** - 验证报告
257: (空行)
258: ### 🔐 错误处理与安全
259: (空行)
260: - **[ERROR-IMPLEMENTATION-SUMMARY.md](./ERROR-IMPLEMENTATION-SUMMARY.md)** - 错误处理实现总结
```

**改动后（行 251–263）**：

```
251: - **[PROJECT_SUMMARY.md](./PROJECT_SUMMARY.md)** - 项目总结
252: - **[TECH_DEBT.md](./TECH_DEBT.md)** - 技术债务分析
253: - **[PORTFOLIO_OPTIMIZATION_REPORT.md](./PORTFOLIO_OPTIMIZATION_REPORT.md)** - Portfolio 优化报告
254: - **[WEB_VITALS_IMPLEMENTATION_SUMMARY.md](./WEB_VITALS_IMPLEMENTATION_SUMMARY.md)** - Web Vitals 实现总结
255: - **[WEB_VITALS_OPTIMIZATION.md](./WEB_VITALS_OPTIMIZATION.md)** - Web Vitals 优化
256: - **[VERIFICATION_REPORT.md](./VERIFICATION_REPORT.md)** - 验证报告
257: + - `DEV_TASK_LOG_20261212.md` - 开发任务生成器执行日志（2026-12-12 三条并行任务的生成与执行情况、文档核对结论与验证命令）
258: +   - ⚠️ **本地流水账，不做可点击链接**：该文件被 `.gitignore` 的 `DEV_TASK_*.md` 规则排除，**未纳入 git 跟踪**，因此不会出现在下方「🗂️ docs/ 目录自动清单」中（脚本收录口径为 git 跟踪文件），在 GitHub / 其它副本上不存在。
259: (空行)
260: ### 🔐 错误处理与安全
261: (空行)
262: - **[ERROR-IMPLEMENTATION-SUMMARY.md](./ERROR-IMPLEMENTATION-SUMMARY.md)** - 错误处理实现总结
```

**为什么不用 `**[DEV_TASK_LOG_20261212.md](./DEV_TASK_LOG_20261212.md)**` 的可点击链接**：

- 实测 `git check-ignore -v docs/DEV_TASK_LOG_20261212.md` → 命中 `.gitignore:144:DEV_TASK_*.md`。
- `scripts/gen-docs-index.mjs` 的收录口径是 **git 跟踪文件**（`git ls-files --cached --others --exclude-standard docs`），忽略文件既不进自动清单，也不会随仓库分发。
- 因此写成超链接会在 GitHub / 其它副本上产生**死链**（与本仓 R185-C 巡检「本地链接失效 = 0」的基线冲突）。改为纯文本条目 + 显式说明，是唯一既「可查到」又不产生死链的形式。

**自动区块未受影响**：`--write` 重新生成后 `git diff --stat -- docs/INDEX.md` 仍为 `2 ++`（仅本文档新增的 2 行），自动区块 1047 文件计数与磁盘一致，说明该文件确实未被脚本收录，与上述判断自洽。

---

## 4. README 改动前后对照

改动严格限定在「### 启动服务」代码块内（改动前行号 2239–2251，改动后行号 2239–2252），**同一段上下文**的 3 处 `./bin/start-*.sh` 全部处理。

| 行号（改后） | 改前 | 改后 |
|---|---|---|
| 2241 | `# 以下命令均在 7zi-backend/ 目录内执行（根 package.json 无这些脚本）` | （不变） |
| 2242 | （无） | `# 若从仓库根执行，请改用等价的仓库根相对路径 7zi-backend/bin/start-*.sh`（**新增**） |
| 2243 | `# 同时启动两个服务（推荐，加载 .env 并注入 WS_PORT / WF_PORT）` | （不变） |
| **2244** | `./bin/start-all.sh` | `./bin/start-all.sh                # 仓库根等价路径：7zi-backend/bin/start-all.sh` |
| 2245 | （空行） | （不变） |
| 2246 | `# 仅 WebSocket 服务` | （不变） |
| 2247 | `npm run start:websocket          # 不加载 .env` | （不变） |
| **2248** | `./bin/start-websocket.sh         # 加载 .env，注入 WS_PORT（默认 3010）` | `./bin/start-websocket.sh         # 加载 .env，注入 WS_PORT（默认 3010）；仓库根等价路径：7zi-backend/bin/start-websocket.sh` |
| 2249 | （空行） | （不变） |
| 2250 | `# 仅工作流引擎` | （不变） |
| 2251 | `npm run start:workflow           # 不加载 .env` | （不变） |
| **2252** | `./bin/start-workflow.sh          # 加载 .env，注入 WF_PORT（默认 3011）` | `./bin/start-workflow.sh          # 加载 .env，注入 WF_PORT（默认 3011）；仓库根等价路径：7zi-backend/bin/start-workflow.sh` |

**改动思路**：该代码块原本已含前置行 `cd 7zi-backend`（第 2236 行）+ 顶部 ⚠️ 警告（第 2235 行），因此 `./bin/start-all.sh` 在**该上下文内执行是正确的**；真正的问题是读者容易脱离上下文、从仓库根照抄。改法同时满足两点：

1. 保留可执行路径原样（不破坏 `cd 7zi-backend` 后的正确语义，也不动 `7zi-backend/README.md` 的同款写法）；
2. 每条命令旁显式给出**仓库根相对路径** `7zi-backend/bin/...`，从仓库根执行时不会 `No such file or directory`。

**实测**：`ls 7zi-backend/bin/` → `start-all.sh`、`start-websocket.sh`、`start-workflow.sh`（三个文件均存在、均带可执行位 `-rwxr-xr-x`）；仓库根 `ls bin` → `No such file or directory`。

**未扩散**：`git diff --stat -- README.md` 仅显示上述 1 个 hunk（`@@ -2239,16 +2239,17 @@`），README 全文其余 2400+ 行零改动。

---

## 5. `--check` / `--write` 前后输出

**改前（基线）**：

```
$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
（exit 0）
```

**改 INDEX 后、手工补录条目之前（先跑一次 `--write` 确认脚本不会产生漂移）**：

```
$ node scripts/gen-docs-index.mjs --write
✓ 已更新 docs/INDEX.md（1047 个文件）
（exit 0）

$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
（exit 0）
```

**最终态（补录条目落地后再 `--write` + `--check`）**：

```
$ node scripts/gen-docs-index.mjs --write
✓ 已更新 docs/INDEX.md（1047 个文件）
（exit 0）

$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
（exit 0）

$ git diff --stat -- docs/INDEX.md
 docs/INDEX.md | 2 ++
 1 file changed, 2 insertions(+)
```

**判读**：`--write` 前后自动区块均为 1047 个文件、无结构性改写（diff 仅 +2 行），证明格式理解正确；若 `--write` 曾大改文件则说明补录格式与脚本口径冲突 —— 实测未发生。

---

## 6. 遗留项登记

### 6.1 全仓其它 `./bin/` 根相对引用（**本次未改，仅登记**）

全仓 `grep -rn --include=*.md -e '\./bin/start'`（排除 `node_modules/`、`archive/`、`botmem/`）结果：

| 文件:行 | 内容 | 是否在本次范围 | 说明 / 建议 |
|---|---|---|---|
| `docs/R132-OPS-QUICKREF-20261210.md:10` | `cd 7zi-backend && npm run start:websocket` 或 `./bin/start-websocket.sh` | ❌ 不在 | 同段已含 `cd 7zi-backend`，语义正确；属**任务日志类**文档，按「不在本次改动范围内修」登记 |
| `docs/R132-OPS-QUICKREF-20261210.md:11` | `./bin/start-workflow.sh` | ❌ 不在 | 同上 |
| `docs/R132-OPS-QUICKREF-20261210.md:40` | `./bin/start-all.sh          # WS 3010 + WF 3011` | ❌ 不在 | 同上（该节上下文含 `cd 7zi-backend`） |
| `ARCH_BACKEND_CONSOLIDATION_20261021.md:97/102/110` | `./bin/start-websocket.sh` / `start-workflow.sh` / `start-all.sh` | ❌ 不在 | 根目录架构整合文档；建议下一轮统一补 `7zi-backend/` 前缀 |
| `7zi-backend/README.md:50/53/59/66/100` | `./bin/start-all.sh` 等 | ❌ 不在 | **该文件位于 `7zi-backend/` 内，相对路径天然正确**，无需修改 |
| `DEV_TASKS_20261210_0629_R132_DOCS.md:122/126` | `./bin/start-websocket.sh` 等 | ❌ 不在 | 任务台账流水账，且该文件本身已把此问题登记为待办（与本任务同源） |
| `docs/dev-task-20261209-bugs-docs.md:106` | 描述性引用 | ❌ 不在 | 历史审计报告，仅文字描述 |
| `docs/reports/T665_README死链修复_报告.md:44`、`docs/reports/T878-docs-link-audit-20261211.md:50` | 描述性引用 | ❌ 不在 | 历史审计报告 |
| `reports/t978-readme-paths-jest-globals-20261213.md:5` | 描述性引用 | ❌ 不在 | 历史报告 |

**结论**：除 README 本次改动段外，其余命中项全部位于**子目录内文档**（相对基准正确）或**历史任务/审计流水账**（归档性质，不应回写）。根目录 `ARCH_BACKEND_CONSOLIDATION_20261021.md` 的 3 处是唯一真正处于「仓库根上下文」的潜在遗留，建议登记给下一轮。

### 6.2 其它未收录的 docs 文件

- 实测 `for f in docs/*.md; do grep -q "$(basename $f)" docs/INDEX.md; done` → **零命中**，即除本次补录的 `DEV_TASK_LOG_20261212.md` 外，`docs/` 根下所有 `.md` 均已在 `docs/INDEX.md` 中被提及。
- 唯一的未跟踪 docs 文件：`git ls-files --others --ignored --exclude-standard docs` → 仅 `docs/DEV_TASK_LOG_20261212.md` 一个。即 **docs/ 目录已不存在其它「有文件但索引零提及」的缺口**。

### 6.3 其它历史结论（避免后续重复劳动）

- `reports/t978-readme-paths-jest-globals-20261213.md` §2 与 `reports/docs-integrity-20261213.md`（第 122/158 行）此前已把「INDEX 未收录 `DEV_TASK_LOG_20261212.md`」判为**忽略规则导致、属本地流水账**。本任务的处理方式与之一致（登记 + 说明，不强行改 `.gitignore`、不制造死链），但补齐了「用户可查到」的索引条目。
- 若后续希望该日志随仓库分发，可选方案：改名为 `DEV_TASK_LOG_20261212` 之外的非 `DEV_TASK_*` 名称以脱离 `.gitignore:144` 规则，或在 `.gitignore` 中为其加 `!` 例外 —— 二者均超出本任务范围，未执行。

---

## 7. 合规声明

- **未执行任何 git 写操作**：全程仅使用 `git status` / `git diff` / `git ls-files` / `git check-ignore` 等只读命令；**未执行** `git add` / `commit` / `push` / `reset` / `clean` / `stash` / `revert`。提交由主管统一收口。
- **未触碰他人在制品**：工作区中 `7zi-frontend/` 下 6 个已改文件（`e2e/fixtures/test.fixtures.ts`、`src/components/ui/feedback/__tests__/ErrorFallback.test.tsx`、`src/lib/__tests__/validation-schemas-security.test.ts`、`src/lib/monitoring/__tests__/prometheus-server.test.ts`、`src/test/setup.ts`、`src/vitest.d.ts`）**一字未动**，本任务前后 `git status` 中它们的状态完全一致。
- **禁改目录零改动**：`.github/workflows/*`、`.env*`、`botmem/`、`vendor/`、`archive/`、`7zi-frontend/`、`7zi-backend/` 源码树均未修改。
- **未新增 `any` / `@ts-ignore` / `@ts-expect-error`**（本任务不含代码改动）。
- **未跑全量 vitest**（本任务为纯文档/元数据任务）。
- **改动文件清单**：
  - 新增：`LICENSE`、`T982_报告.md`（本文件）
  - 修改：`docs/INDEX.md`（+2 行）、`README.md`（+4 / -3 行，全部落在 2239–2252）
  - 其余：零。
- **根目录报告归属提示**：按 `docs/INDEX.md`「文档收录规则」L3/R187-D 约定，报告唯一归档目录为 `docs/reports/`，根目录**不再新增** `T*_报告.md`。本文件 `T982_报告.md` 按任务书要求写入仓库根，**建议主管收口时 `git mv` 至 `docs/reports/T982-repo-compliance-entries-20261213.md`** 并按 `docs/reports/README.md` 的轮次后缀规范命名。
