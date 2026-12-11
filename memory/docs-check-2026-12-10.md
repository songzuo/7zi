# 文档完整性检查 — 2026-12-10

- 核查对象：`README.md`（2066 行）、`docs/INDEX.md`（992 行）
- 方法：只读脚本提取 Markdown 链接 `[text](path)` 与反引号内路径 token，以源文件所在目录解析（相对仓库根 / 源文件目录），逐一 `exists()` 检查，并对缺失 basename 做 `git ls-files` 全仓反查（避免 `rglob` 遍历挂起）。未修改任何源文件。
- 结果总计：引用 857 处，去重 530 个目标；**真实存在 502 个（唯一）**。

## 一、真断链：Markdown 链接 `[…](…)` — 0 条

所有形如 `](path)` 的站内链接（相对路径解析后）均真实存在，无 404、无大小写不一致（case-mismatch = 0）。外部 http/https/mailto/#锚点链接按规则跳过。

> 即：读者点 README / INDEX 中的文档链接不会断链。此项为本轮最重要的合格结论。

## 二、裸路径无前缀 / 上下文相对 — 易误读为缺失，非链接断链

下列写法解析相对仓库根时不存在，但文件在仓内其他位置存在，或本就是路由/包名，**不计断链**，仅建议补全前缀以免读者与自动化检查误报：

### A. 基名引用（文件存在，仅缺目录前缀）
| 引用处 | 写法 | 实际存在位置 |
|---|---|---|
| `docs/INDEX.md:17` | `search-filter.ts` | `src/lib/search-filter.ts`（另有 `src/types/search-filter.ts`） |
| `docs/INDEX.md:29` | `encryption.ts`、`manager.ts` | `src/lib/backup/encryption.ts`、`src/lib/backup/manager.ts` |
| `docs/INDEX.md:849` | `data-converter.test.ts`、`helpers.test.ts` | `src/lib/validation/data-converter.test.ts`、`src/lib/validation/helpers.test.ts` |
| `docs/INDEX.md:417`（另见 306） | `scripts/gen-docs-index.mjs` | 仓根 `scripts/gen-docs-index.mjs`（从 `docs/` 相对解析会误判为 `docs/scripts/...`，实为仓根路径） |
| `docs/INDEX.md:356` 等 | `ARCHITECTURE_REVIEW.md` | 仓根 `ARCHITECTURE_REVIEW.md` 存在（该行是「已删除不存在条目」的审查说明，文字表述与现状略矛盾，建议改写） |

### B. 子目录内相对写法（上下文已限定在 `7zi-backend/` 时成立）
| 引用处 | 写法 | 实际存在位置 |
|---|---|---|
| `README.md:1312-1313,1793,1845` | `websocket/`、`websocket-service/`、`workflow-service/`、`lib/` | 均在 `7zi-backend/` 下：`7zi-backend/websocket/`、`7zi-backend/websocket-service/`、`7zi-backend/workflow-service/`、`7zi-backend/websocket/lib/` |
| `README.md:1337` | `migrations/20261209000000_init_users_orders_payments/` | `prisma/migrations/20261209000000_init_users_orders_payments/`（该段标题已写 `prisma/`，属上下文相对） |

### C. 非文件路径（路由 / npm 包名 / 历史叙述中的旧路径/旧 import）
| 类别 | 处例 | 说明 |
|---|---|---|
| API/页面路由 | `README.md:32,945` `/api/email`；`:1404` `/api/metrics`；`:1038,1066-1069` `/websocket-demo` `/collaboration-demo` `/sse-demo` `/theme-demo` | Web 路由，非文件系统路径，不应作文件存在性核查 |
| npm 包名 | `README.md:1597` `@tailwindcss/postcss`；`:1671` `@testing-library/jest-dom`；`:1672` `@jest/globals` | 包名出现在依赖表/迁移说明中，非仓内路径 |
| 历史迁移叙述中的旧相对 import | `README.md:1692` `../logger` → `../../logger` | T69–T76 修复叙述，描述「原路径不存在→修正」的过程，非当前引用 |
| 历史重构叙述中的旧目录 | `README.md:648` `lib/a2a/`、`lib/agent-scheduler/`、`lib/agents/` | 描述「合并到 `lib/agents/`」的历史；现实际：`src/lib/a2a/` 与 `src/lib/agents/`（含 `a2a/`、`scheduler/` 子目录）存在，`src/lib/agent-scheduler/` 不存在——叙述与现状基本吻合 |

## 三、需人工确认（文字与磁盘不一致）— 1 处

| 处 | 问题 | 证据 |
|---|---|---|
| `docs/INDEX.md:301-310` 「📊 报告（归档）以下报告已移至 `archive/` 目录…」及 `:356`「已删除磁盘上不存在的条目（`ARCHITECTURE_REVIEW.md`、`archive/`）」，`:418`「不要新建 `docs/archive/`（该目录已不存在）」 | **互相矛盾**：301 行仍称报告已移至 `archive/`，418 行称 `docs/archive/` 已不存在且不要新建；磁盘 `docs/archive/` 确不存在（`ls` + `git ls-files docs/archive` 均为空），归档实际去向应为 `reports/archive-<YYYY>/`（见 418 行）。301 节应改指新归档位置或删除。 | `docs/archive` 不存在 |

## 四、结论

- **Markdown 链接断链：0 条（唯一目标 0，处数 0）。**
- **裸路径误报型：28 个唯一 token**（去重后），全部可在上文 A/B/C 类中找到存在位置或非文件解释，不构成真缺失；其中 C 类中 `src/lib/agent-scheduler/` 一项旧目录确已不存在，但仅存于历史叙述（README:648），非当前链接。
- **需人工修文字：1 处**（`docs/INDEX.md:301` 归档章节与 356/418 行矛盾）。
- 建议（不在本轮改动范围）：给 A 类基名引用补 `src/lib/...` 前缀、B 类加 `7zi-backend/` 或 `prisma/` 前缀，可消除自动化检查误报；301 节改指 `reports/archive-<YYYY>/`。

> 本报告为只读检查产物；除本文件外未改动任何文件，未执行 git 写操作。
