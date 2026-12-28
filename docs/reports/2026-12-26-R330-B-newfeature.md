# R330-B 新功能开发 — export/* 契约语义与 routing

## 任务概览

- **任务 ID**: R330 Task 2（R330-B / newfeature）
- **工作副本**: `/root/.openclaw/workspace`
- **范围**: `src/app/api/export/*` 路由 body 解析层与 `docs/API-ENDPOINTS.md` 契约条目
- **日期**: 2026-12-26
- **输出文件**: 本文件 `docs/reports/2026-12-26-R330-B-newfeature.md`
- **约束**: 不删测试；禁止 `git add/commit/reset/checkout/clean/stash`

## 新契约（R329-C §1.2）

| 场景 | 状态码 | 错误文案 | 优先级 |
|------|--------|----------|--------|
| body 不是合法 JSON（空 body / 语法错误 / 纯文本） | 400 | `请求体不是合法 JSON`（即 Appendix B "Invalid JSON body" 分支） | 高 |
| JSON 合法但非对象（`null` / 数组 / 标量） | 400 | `缺少必填字段: format, filename`（即 Appendix B "Invalid request body" 分支） | 高 |
| missing user_id / 鉴权令牌 | 401 | 依路由定义（authMiddleware 透传） | 最高（先于 body 解析） |

## 实现状态核查（逐路由）

`src/app/api/export/*` 共 5 个 `route.ts`，其中接收 JSON body 的仅 2 个，均已具备 `readJsonBody` 解析层（历史上已由 `86a4f9e6ec`（fix(export): 分页上限收口、下载路径穿越防护与空请求体 400）与 `993421b935`（T993）等提交实现并入库，本轮**无新增代码改动**）：

| 路由 | 方法 | body 解析层 | invalid-json 分流 | invalid-body 分流 |
|------|------|-------------|-------------------|--------------------|
| `export/sync/route.ts` | POST | `readJsonBody<ExportRequestBody>`（line 319） | 400 `请求体不是合法 JSON`（line 326） | 400 `缺少必填字段: format, filename`（line 331，与必填字段校验 line 340 同文案） |
| `export/async/route.ts` | POST | `readJsonBody<AsyncExportRequestBody>`（line 141） | 400 `请求体不是合法 JSON`（line 148） | 400 `缺少必填字段: format, filename`（line 153，与必填字段校验 line 162 同文案） |
| `export/jobs/route.ts` | GET | —（无 body） | — | — |
| `export/jobs/[jobId]/route.ts` | GET/DELETE | —（无 body） | — | — |
| `export/jobs/[jobId]/download/route.ts` | GET | —（无 body） | — | — |

两条 POST 路由的分流实现（以 sync 为例，async 同构）：

```ts
const json = await readJsonBody<ExportRequestBody>(request)
if (!json.ok) {
  // R326-A（export 族）：invalid-json（语法错误 / 空 body）沿用既有中文文案
  // 「请求体不是合法 JSON」；invalid-body（null / 数组 / 标量）不是「JSON 语法」
  // 问题，交由下方 T857 必填字段校验统一给出「缺少必填字段」。
  if (json.reason === 'invalid-json') {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 })
  }
  return NextResponse.json({ error: '缺少必填字段: format, filename' }, { status: 400 })
}
```

仓库内 `src/app/api/export/**` 无任何裸 `request.json()` 调用（`grep -rn "request.json()" src/app/api/export/ | grep -v __tests__` 零命中），裸 JSON 门禁（`--check-json-guard`）命中 0 条。

## boundary-t856 端点的数组 / null 裁决

**裁决结论：body 为 JSON 数组或 `null` 时，以「缺少必填字段」为准，而非「不是合法 JSON」。**

理由（以实现实际行为为准，测试为锚）：

1. `boundary-t856.test.ts`（line 286 / 295）与 `async/__tests__/route.test.ts`（line 203+）已锁定：`[1,2,3]` / `"hello"` / `{}` / `null` 体 → 400 且错误信息含「缺少必填字段」。任务约束「不删测试」→ 实际行为即契约。
2. 语义上数组 / `null` 是**合法 JSON**，不是「JSON 语法」问题（`readJsonBody` 的 `reason` 也因此落在 `invalid-body` 而非 `invalid-json`），归入「缺少必填字段」（invalid-body 分支）与 Appendix B 的 "Invalid request body" 分支语义一致，仅错误文案沿用该路由族既有的中文文案。
3. 纯文本 / 非法 JSON 语法 / 空 body → `invalid-json` 分支 → 400「请求体不是合法 JSON」（Appendix B "Invalid JSON body" 分支）。
4. 路由不校验 `Content-Type` 头（`boundary-t856.test.ts:259` 钉死该行为）：text/plain 纯文本体靠解析失败兜底 → 400。

## 改动文件清单

### `docs/API-ENDPOINTS.md`（本轮唯一新增改动）

**改动要点**：在端点表 `/api/demo/task-status` 行之后、`/api/feedback/[id]` 行之前新增小节「**请求体语义（R329-C §1.2）**」，内容为：

- 声明 `/api/export/async`、`/api/export/sync` 两个 POST 端点统一使用 `readJsonBody` 解析，契约语义遵循 R329-C §1.2 / Appendix B；
- **invalid-json**：空 body / JSON 语法错误 → 400，错误信息 `请求体不是合法 JSON`（Appendix B "Invalid JSON body" 分支）；
- **invalid-body**：`null` / 数组 / 标量 → 400，错误信息 `缺少必填字段: format, filename`（Appendix B "Invalid request body" 分支）；
- **boundary-t856 等端点**：数组 / `null` 以「缺少必填字段」为准（附实测依据 `[1,2,3]` / `"hello"` / `{}` / `null` 均命中 400）；纯文本 body → 400「请求体不是合法 JSON」；
- **POST Content-Type 不校验**：仅做 JSON 解析，失败即 400。

**未改动**：Appendix B 语义表格（已定稿）、既有端点行、其他小节。

### 生产代码（无改动）

`src/app/api/export/sync/route.ts`、`src/app/api/export/async/route.ts` 的 `readJsonBody` 解析层与 reason 分流已在前轮入库（见上文核查表），本轮经逐行核查确认已满足任务要求，**无需修改**。

### 未做 git 操作

未执行 `git add/commit/reset/checkout/clean/stash`；改动保留在工作区由主管统一入库。

## 实测命令与输出

### 1. export 族测试基线（全绿）

```
$ npx vitest run src/app/api/export --reporter=dot

 Test Files  14 passed (14)
      Tests  258 passed (258)
   Duration  22.72s
```

### 2. 契约测试覆盖审计

```
$ node scripts/audit-api-test-coverage.mjs --baseline .github/api-test-coverage-baseline.txt

API 路由契约测试覆盖审计：/root/.openclaw/workspace
总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 138，零测试 0
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
基线豁免（R320-C）：0 条｜基线外新增零测试 0 条
OK：所有 API 路由均具备契约测试。
```

### 3. 裸 JSON 门禁（audit 工具 --check-json-guard）

```
$ node scripts/audit-api-test-coverage.mjs --check-json-guard
JSON 解析门禁（R325-B）：扫描 203 个文件（跳过测试文件 351 个）｜裸 json 解析命中 0 条 → 通过
（exit 0）
```

### 4. 裸 request.json() 扫描（export 子树）

```
$ grep -rn "request.json()" src/app/api/export/ | grep -v __tests__
（零命中 —— export 族全部经 readJsonBody 解析）
```

## 与并行任务的边界

- **R330-A**（修 24 个失败用例）：失败集中在 `user/preferences` 等处（断言期望 500 vs 实现已收敛 400/401），与 export 族无关；export 族 258 用例全绿，二者无交集。
- **R330-C**（文档同步）：其报告（`2026-12-26-R330-C-docs-sync.md`）已在 API-ENDPOINTS.md 顶部状态行记录契约覆盖率 196/196；本报告的「请求体语义」小节为 R330-B 的独立交付，二者互补、无冲突。
- **`.github/api-test-coverage-baseline.txt`**：基线条目 0 条，export 族全部路由已有同级契约测试，**无需微调基线**。

## 执行摘要

1. **裁决**：export 族 POST 端点 body 为数组 / `null` → 400「缺少必填字段」（invalid-body 分支，以实际行为为准，测试为锚）；非合法 JSON → 400「请求体不是合法 JSON」（invalid-json 分支）。
2. **代码**：sync / async POST 已具备 `readJsonBody` 解析层与 reason 分流，逐行核查确认达标，无新增改动。
3. **文档**：`docs/API-ENDPOINTS.md` 新增「请求体语义（R329-C §1.2）」小节，记录统一口径、boundary-t856 裁决理由与 Content-Type 行为。
4. **门禁**：export 族 258 用例全绿；契约覆盖 196/196 = 100.0%；裸 JSON 门禁 0 命中；基线豁免 0 条，无需调整。

---

*生成者：R330-B 新功能开发子代理 · 2026-12-26 CST*
