# R315-C 版本一致性检查报告

**日期**: 2026-12-23  
**任务**: R315-C — 检查 gen-docs-index --check 与版本一致性（文档更新）  
**范围**: docs/INDEX.md（自动区块回写）、CHANGELOG.md（[未发布]段落核对）、README.md（徽章/版本历史表）、package.json（version 字段核对）、docs/reports/

## 1. gen-docs-index --check 结果

- `node scripts/gen-docs-index.mjs --check`: **通过 (EXIT=0)**
- 自动区块与磁盘现状一致，无需 `--write` 修复

## 2. 版本五处一致性核对

| 位置 | 版本号 | 状态 |
|------|--------|------|
| `package.json` (根 `version` 字段) | **1.14.4** | ✅ 一致 |
| `README.md` 徽章 | **v1.14.4** | ✅ 一致 |
| `README.md` 「版本历史」表 | **v1.14.4** | ✅ 一致 |
| `CHANGELOG.md` [未发布] 顶部 | **1.14.4** | ✅ 一致 |
| `docs/INDEX.md` 头部版本标注 | **v1.14.4** | ✅ 一致 |

**结论**: 五处版本号全部一致，**不需要 bump 版本号**。

## 3. CHANGELOG [未发布] 段落状态

- [已完成] 已核实并添加 `R312–R314 成果摘要（R315-C 补录）` 到 `## [未发布] / 2026-12-23` 段落
- 摘要内容覆盖 R312-A、R312-C、R313-A、R313-B、R314-A、R314-B、R314-C 七个子任务
- 版本口径确认：根 `package.json` = **1.14.4**（唯一事实源），本轮未 bump 版本号，`package.json` 与锁文件未改动

## 4. 关键发现

- **R312-A**: `src/app/api` 7 个测试文件鉴权类假红灯清零（103 failed → 0 failed / 216 passed，净增 28 例）
- **R312-C**: `/api/revalidate` 响应契约收口为仓内标准 `{success,data}` 信封（改测试不改实现，22→24 例全绿）+ `pagination-routes-contract.test.ts` 跨文件 mock 竞态修复（77 例）
- **R313-A**: `src/app/[locale]/` 5 文件未使用导入核查（结论：全部在用，静态分析报告属误报）
- **R313-B**: `src/app/api/projects/route.ts` GET/POST JSDoc 文档补全（权限、请求头、响应格式、错误码）
- **R314-A**: `src/lib/notifications/store.ts` TS2588 修复（const delta 二次赋值拆为 addedUnread/truncatedUnread）+ 新增 `store-truncation.test.ts` 11 条截断边界用例（106→117 例全绿）
- **R314-B**: 8 个零测试路由契约测试文件补齐（auth/login、auth/logout、csrf/token、performance/stats、performance/cache、performance/queries、notifications/preferences、feedback/stats）
- **R314-C**: CHANGELOG R281–R313 收口补登 + 文档索引复核

## 5. 约束检查

- [✅] 不得 bump 版本号
- [✅] 不得 `git add/commit`
- [✅] 仅读/写文档文件
