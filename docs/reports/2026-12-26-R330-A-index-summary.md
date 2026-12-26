# R330-A 索引 / 摘要页（API 测试失败修复）

> **本文件仅为索引 / 摘要页（≤30 行）。**
> **详细报告由对应子代理（R330-A）产出**，文件名见下方「详细报告」一节；
> 若下表链接在阅读时 404，属**预期**——并行子代理的落盘尚未完成。

## 任务范围

- 修复 `src/app/api` 下 **24 个失败用例**（非法 JSON → 400 语义收敛后，既有测试断言与新行为冲突）。
- 可能微调少量 `route.ts` 源码与测试断言；**不删既有断言**。

## R330-C 于 2026-12-26 06:25–06:35 CST 的只读实测（采样时刻）

| 项 | 实测命令 | 值 |
| --- | --- | --- |
| 后端 API 测试套件 | `npx vitest run src/app/api --reporter=dot` | **Test Files 14 failed / 263 passed（277）**；**Tests 24 failed / 4634 passed（4658）** |
| 类型检查 | `npx tsc --noEmit 2>&1 \| grep -c "error TS"` | **0** |
| ESLint | `npx eslint src --ext .ts,.tsx` | **exit 0** |
| 契约测试覆盖率 | `node scripts/audit-api-test-coverage.mjs --baseline .github/api-test-coverage-baseline.txt` | **196 路由 / 100.0%**（后端 138 + 前端 58，零测试 0，基线豁免 0） |
| 裸 JSON 门禁 | `node scripts/audit-api-test-coverage.mjs --check-json-guard` | **命中 0 条**（exit 0） |

> ⚠️ 上表为 **R330-A 并行修复进行中** 的瞬时快照；最终数字以 R330-A 自身收口报告为准。

## 详细报告

- 详细报告由 **R330-A 子代理** 产出（文件名以 `2026-12-26-R330-A-*.md` 开头），落盘后请在本页追加链接。

## 相关文档

- 总报告：[`2026-12-26-R330-C-docs-sync.md`](./2026-12-26-R330-C-docs-sync.md)
- API 端点文档：[`../API-ENDPOINTS.md`](../API-ENDPOINTS.md)
- 索引：[`../INDEX.md`](../INDEX.md)
