# T-DISPATCH-13：文档一致性审计报告（README / docs/INDEX）

> 派发：T-DISPATCH-13；审计时间：2026-12-13；范围：根 `README.md`（2447 行）、`docs/INDEX.md`（1208 行）。只读审计，未修改文件，未输出密钥。
>
> **归档说明：** 原子代理回传的问题清单后半段在投递时被截断，未能完整恢复。以下仅归档已回传且可核验的通过项；主代理另行抽样复核了文件存在性与引用上下文，复核结果一并登记，不补写未恢复的原文条目。

## 已回传通过项

- 两文件均存在；Markdown 行内链接零缺失：README 内链 62 OK / 外链 19，INDEX 内链 243 OK / 外链 0（按相对文件目录解析，含 `../` 上跳）。
- `scripts/gen-docs-index.mjs` 存在，`--check` 通过（自动区块与磁盘一致）。
- 版本口径一致：根 `package.json` = `1.14.4`，与 README 徽章、INDEX 头部一致。
- 交叉引用闭环：README 提及 `docs/INDEX.md` 17 次，INDEX 提及 README 66 次，AGENTS.md 双向指向两者。

## 主代理抽样复核（归档时）

- README/INDEX 中引用的关键路径抽样存在：`playwright.tests.config.ts`、`playwright.v191.config.ts`、`src/lib/middleware/api-performance.ts`、`src/lib/middleware/security.ts`、`src/lib/backup/encryption.ts`、`src/lib/backup/manager.ts`、`src/types/search-filter.ts` 均为 OK。
- `tsconfig.src-test.json` 不在仓库根，但存在于 `.github/workflows/` 下；INDEX 第 957 行的上下文是「`.github/workflows/*.yml` 实测 9 个（…另含 `README.md`、`tsconfig.src-test.json`、`tsconfig.src-test.tsbuildinfo` 辅助文件不计）」，该处指向 workflows 目录，口径成立，并非误指根目录。
- `.github/workflows/` 实测 9 个 `.yml`（backend-ci、ci、performance-audit、preview、security-scan-daily、security、tests、v191-e2e-tests、version-check），与 INDEX 登记一致。
- README 中裸文件名引用多为命令参数口径（如 `--config=playwright.tests.config.ts`、`tsc -p tsconfig.test.json`），属根目录相对引用，未发现硬断链证据。

## 结论

文档链接、版本口径与自动索引三项一致性通过。未恢复的原文问题清单疑为路径歧义/裸文件名类提示级事项；如需逐条清零，建议重派一次定向审计（只列文件:行号与建议，不做全文回传）。
