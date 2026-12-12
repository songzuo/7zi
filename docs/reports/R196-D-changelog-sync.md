# R196-D CHANGELOG / README / INDEX 版本历史口径补齐（2026-12-12）

- 日期：2026-12-12（GMT+8）· 分支：main · 角色：开发子代理（文档类，低风险）
- 版本口径：根 `package.json` 的 `version` = **1.14.4**（唯一事实源），**未 bump**、未改 `package.json`
- 背景：`reports/dev-doc-20261212.md` 指出 —— README 与 `docs/INDEX.md` 已补过 R186–R195，但 `CHANGELOG.md` 手工段落仍停在 R172–R173；且 `docs/reports/` 下 R186–R191 多篇报告未在 CHANGELOG/INDEX 登记。

## 1. 补了什么

### 1.1 `CHANGELOG.md`（主改动）

在 `[未发布] / 2026-12-12（R172–R173…）` 段落之后、`[未发布] / 2026-12-10（T823 Bug修复）` 之前，新增整段：

```
## [未发布] / 2026-12-12（R186–R195：性能门禁 / 依赖卫生 / 分支治理 / 前端图片性能 / API 鉴权门控 / 日志脱敏 / workflow-service 加固 / utils retry / middleware barrel）
```

保持仓库既有格式：段落头部 blockquote 声明（追加者/日期/版本口径/事实来源）、`### 🔧 Fixed` / `### 🛠️ Changed` / `### 🧪 Tests` / `### 🧹 Cleanup` / `### 📚 Docs` 分节、条目以「小标题（commit 短 hash）— 说明」形式并给出实测数字。

各分节补入的条目：

| 分节 | 条目 |
|---|---|
| 🔧 Fixed | bundle 门禁不再吞错（急加载 chunk 收集为空 → exit 1）`46f9dc0247`；生产恢复图片优化 `46f9dc0247`；急加载上限上调至 500KB + `2829/vendors` 构成结论 `afb53b5254`/`f010489340`；`HEAD /api/health` 空 body `9744b76734`；workflow-service 鉴权前移/大小写不敏感/关 `X-Powered-By`/404·400 `f67a087f64`+`3d9764bd8b`；API 500 不泄露内部错误 `8f8846644b`；`GET /api/database/optimize` 补 `withAdmin` `fc910d4161`；日志脱敏保形 + 循环引用防崩 `45d8cab796`；自适应阈值 Tukey 栅栏 + NaN 守卫 `118fbb81db`；`utils.retry` 只认 `options.maxRetries` `df10cf0a74`；standalone 清理/追踪排除 `8bd8d7e35d`/`9e84421709`；`.gitignore` 密钥加固 + 规则锚定仓库根 `73cbc838e9`/`c1d654142e` |
| 🛠️ Changed | standalone 排除 env `5e2dfdf339`；移除未用 lodash 直依赖 `746a6bbcf9`；sleep 统一转发 `utils/async` `a62108e911`；根 lint 收敛 `eslint src` `db5fdc4816`；Node engines 统一 `>=22` `1eb2343177`；middleware barrel 补导出 `422fc64fe0`；图片懒加载扩至 9 文件 `771c975f52`/`5f21d5ede9`；PWA manifest `1d84f7dd65`；移动端 a11y `2af65dbb9f` |
| 🧪 Tests | Vitest 排除 Playwright 用例目录 `026a0dd2d3`；workflow-service 鉴权回归直测 `12537dd599`；前端显式 `eslint@10.1.0` `6064b96e10`；怪癖直测 T955–T960 `a147b5f9ae`/`8e53bfbb9f`/`fc910d4161`；bundle 门禁黑盒直测 `c74fb99b30`；零依赖冒烟脚本 `05829ec6c2` |
| 🧹 Cleanup | 陈旧分支治理**仅提案不删除** `24374d6e9a`；报告归档 5 批迁入 `docs/reports/` `3b2579d552` 等 |
| 📚 Docs | `docs/UTILS_API.md` 按源码实测重写 `7c8d7b56ff`；`.env.example` 订正 `DATABASE_URL`/`DATABASE_PATH` 为两套独立连接 `e7988996af`；README/INDEX 登记 R186–R195 与 R191 报告；本段落补齐 CHANGELOG 缺口 |

### 1.2 `README.md`

- 「R186–R195 增量（2026-12-12，开发巡检补记）」小节：**新增 R190–R191 一条**（日志脱敏、workflow-service 加固、API 500、`withAdmin` 门控、图片懒加载扩面、自适应阈值、`.env.example` 订正、engines `>=22`）与 **R192 全量复测收口一条**（Vitest 排除 Playwright 目录）。
- **新增「R196 增量（2026-12-12，文档补记口径）」小节** —— 只写文档补记口径，**不臆造 R196 的功能细节**（明确标注「不新增功能口径」）。
- 「📋 版本历史」表：**新增一行** `未发布 / 2026-12-12 (R196-D)`；并把 R186–R195 行的摘要补入 R190–R191 与 vitest 排除条目。

### 1.3 `docs/INDEX.md`

- 「🆕 最新更新」新增 **R190–R191 补登记** 与 **R192 全量复测收口** 两条（此前缺口）。
- 「🆕 最新更新」新增 **「R196 增量（2026-12-12，文档补记口径）」** 子节（登记 CHANGELOG 补齐 + README/INDEX 同步 + 本报告 + `--check` 验证）。
- 「📊 报告（归档）」节：新增 **R186–R191 系列报告链接行**（含 R191-A/B/C/D 与本篇 R196-D），把此前仅由自动计数覆盖、未被手工登记的报告显式列出。
- 文档头「**最后更新**」行：同步为 R196-D 口径。

## 2. 核对依据（commit）

全部条目以 `git log` 实测提交为准，未编造未提交功能：

| 轮次 | 依据 commit |
|---|---|
| R186 | `46f9dc0247` `afb53b5254` `f010489340` `4cebb7ac82` `5e2dfdf339` `746a6bbcf9` `73cbc838e9` `c74fb99b30` |
| R187 | `a62108e911` `24374d6e9a` `3b2579d552` `94fde8167e` `b362166009` `ef6a378126` `6ed050f020` `fff9310df5` `9bc0ce34ae` `8e53bfbb9f` |
| R188 | `1d84f7dd65` `9744b76734` `6064b96e10` `2af65dbb9f` |
| R189 | `771c975f52` `12537dd599` `f67a087f64` |
| R190–R191 | `45d8cab796` `3d9764bd8b` `8f8846644b` `5f21d5ede9` `118fbb81db` `fc910d4161` `9c1d91f486` `e7988996af` `1eb2343177` `05829ec6c2` |
| R192–R195 | `8bd8d7e35d` `9e84421709` `c1d654142e` `422fc64fe0` `df10cf0a74` `026a0dd2d3` |
| 其它 | `db5fdc4816`（根 lint 收敛）、`7c8d7b56ff`（UTILS_API 文档重写）、`a147b5f9ae`（T955–T958 直测） |

报告依据：`docs/reports/R186-A-*.md`、`R186-B-*.md`、`R186-C-*.md`、`R186-D-repo-governance.md`、`R187-B/C/D-*.md`、`R191-A/B/C/D-*.md`。

## 3. 验证结果

- `node scripts/gen-docs-index.mjs --check` → `✓ docs/INDEX.md 自动区块与磁盘现状一致`（新增 1 个 docs 文件后复跑同样通过，故未使用 `--write`）。
- 根 `package.json` 的 `version` = **1.14.4**，未改版本号、未改 `.env.production`、未删任何历史文档。
- 工作区他人在制品（`scripts/analyze-docker-context.mjs`、`scripts/fix-ja-i18n.py`）未触碰、未提交。

## 4. 改动文件

- `CHANGELOG.md` — 新增 R186–R195 段落
- `README.md` — 增量小节补 R190–R191 / R192 收口；新增 R196 增量小节与版本历史新行
- `docs/INDEX.md` — 「最新更新」新增 R190–R191、R192 收口、R196 补记口径；报告归档节登记 R186–R191 报告；文档头「最后更新」同步
- `docs/reports/R196-D-changelog-sync.md` — 本报告（新建）

提交信息：`docs(changelog): 补齐 R186–R195 变更记录并同步 README/INDEX 口径（R196-D）`（不 push）。
