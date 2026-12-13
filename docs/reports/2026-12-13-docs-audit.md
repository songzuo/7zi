# 2026-12-13 文档更新核查审计报告

> 范围：根 `README.md`、`docs/INDEX.md`；只改文档，未改代码，未触碰 `.env.production`/密钥文件。

## 核查方法

- Markdown 相对链接存在性：正则提取 `[text](target)`，跳过 `http(s)://`、`mailto:`、纯锚点，剥离 `#anchor` 后以文件所在目录解析并 `os.path.exists`。
- 反引号路径：提取 `src/`、`docs/`、`scripts/`、`lib/`、`components/` 等路径引用，剥离 `:line` 行号后缀后核对存在性；人工复核误报（历史已删路径的订正说明、`docs/archive/` 不存在声明、自动清单相对 `docs/` 的路径、通配/占位符）。
- 命令核对：`README.md`「🧰 常用命令」及快速开始中的 `pnpm run *` 与根 `package.json` scripts 对照；`storybook`/`start:websocket` 等子项目脚本与 `7zi-frontend/package.json`、`7zi-backend/package.json` 对照（均已注明在子目录执行、根无此脚本，非错误）。
- 自动索引：`node scripts/gen-docs-index.mjs --check`。

## 结果

| 项 | 结果 |
|---|---|
| `README.md` 相对链接 | 62 个可达，0 失效 |
| `docs/INDEX.md` 相对链接 | 243 个可达，0 失效（修复后复查见文末） |
| 根 `package.json` 版本 | `1.14.4`，与 README 徽章/INDEX/CHANGELOG 一致 |
| `.github/workflows/*.yml` | 9 个，与两文档表述一致 |
| `docs/process/` 文件数 | 218，与 INDEX 表述一致 |
| 常用命令脚本 | 引用的根脚本均存在；子项目脚本归属标注正确 |

## 发现并修复的确定性错误

1. **自动清单漂移（`docs/INDEX.md` AUTO 区块）**：`--check` 报错漂移。原因是统计行仍写「3 个尚未纳入 git 跟踪」且 T969/T970/T971 三条仍带 `⚠️未跟踪`，但三文件已被 git 跟踪。已运行 `node scripts/gen-docs-index.mjs --write` 刷新（统计：1046 个文件、0 未跟踪）。此修复由仓库官方脚本生成，未手工改自动区块。
2. **过期总数表述（`docs/INDEX.md` 手工说明节）**：原文「docs/ 下 700+ 篇（以自动清单为准）」与自动清单实测 1046 篇（`.md/.yaml`）不符。已改为「1046 篇（以 `scripts/gen-docs-index.mjs` 自动清单统计为准，2026-12-13）」。

## 复核确认非错误（避免误改）

- README v1.12.2 清单旁已注「以下路径已删除/合并」：`src/lib/workflow/versioning.ts`、`src/lib/automation/default-templates.ts`、`automation-hooks.ts`、`automation-storage.ts`、`src/lib/webhook/{types,WebhookManager,delivery}`、`src/hooks/useWebhooks.ts` —— 均为历史订正说明，保留。
- INDEX 自动清单中的 `components/*.md`、`lib/websocket-monitoring.md` 等是相对 `docs/` 的路径，`docs/components/`、`docs/lib/...` 均存在。
- `docs/archive/` 两处均明确写「不存在/不要新建」，保留。
- INDEX 924/934 行的 736→737、737→740 为历史变更日志口径，非当前总数，保留。
- 根目录无 `docker-compose.prod.yml`，README 已正确写为 `7zi-frontend/docker-compose.prod.yml`；`.env`/`.env.local` 为示例/本地文件引用，非仓库文件却被 `.gitignore` 排除，属预期。

## 验证（修复后）

- `node scripts/gen-docs-index.mjs --check` 通过（本报告加入后重新 `--write` 刷新计数）。
- 相对链接复检：README 与 INDEX 失效数仍为 0（新增报告链接由自动清单覆盖并经 `--check` 确认）。
- `git diff --stat` 仅文档文件（README 未改动则不在内； INDEX 与本报告）。
