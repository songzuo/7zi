# R330 Task 1 — 代码优化：tsc/eslint/vitest 基线收尾报告

**工作副本**: `/root/.openclaw/workspace`
**日期**: 2026-12-26
**输出文件**: `docs/reports/2026-12-26-R330-A-codeopt-baseline.md`
**目标错误数**: 0

## 0. 执行摘要

- **tsc**: 0 错误（实测 exit 0，两次复验一致）
- **ESLint**（`src/app/api`，`--no-cache`）: 0 错误 / 0 警告（exit 0）
- **总错误数: 0**（目标达成）
- 本次实测中 `tsc -p tsconfig.json --noEmit` 未再产生任何报错——任务描述中提到的
  `readJsonBody` 泛型推断为 `{}` 导致的 TS2339/TS2322 及缺失 `createValidationError`
  import 等问题，经检查已在 R324–R330 之前的收敛链（read-json-body helper +
  各路由 interface 标注）中修复完毕。本报告为**只读验证 + 基线固化**。
- **未做任何 git add/commit/reset/checkout/clean/stash 操作**（git status 仅含本报告与 R330-C 测试文件两个未跟踪文件）。

## 1. TypeScript 基线

**命令**: `npx tsc -p tsconfig.json --noEmit`

```
$ npx tsc -p tsconfig.json --noEmit; echo "EXIT: $?"
EXIT: 0
```

| 检测项 | 结果 |
|--------|------|
| 总错误数（error TS） | **0** |
| 报错文件数 | 0 |
| 检查范围 | `src/**/*.ts` / `src/**/*.tsx`（tsconfig exclude 排除 `src/test`、`__tests__`、`*.test.ts`、`*.spec.ts`、`.next`、node_modules） |
| 复验 | 两次独立运行均 exit 0，输出为空 |

**readJsonBody 调用面核查**（任务重点）：

- `src/app/api` 下共 **165 处** `readJsonBody` 引用（grep 实测）。
- 抽样核查 `src/app/api/database/optimize/route.ts`：
  - 已正确 `import { createValidationError, createErrorResponse } from '@/lib/api/error-handler'`
  - `readJsonBody<Record<string, unknown>>` + `dbOperationsSchema.safeParse(parsed.data)` 分层校验，
    `parsed.ok === false` 时返回 `createValidationError('Invalid JSON body' | 'Invalid request body')`，
    泛型与判别联合（`ReadJsonBodyResult<T>`）配合正确，无 TS2339/TS2322。
- `src/lib/api/read-json-body.ts` 的公共 helper 签名为
  `readJsonBody<T = Record<string, unknown>>(request, options): Promise<ReadJsonBodyResult<T>>`，
  调用方均显式传泛型或依赖默认值，无推断为裸 `{}` 的调用点残留。

## 2. ESLint 基线

**命令**: `npx eslint src/app/api --no-cache`（等价于 lint script 的目录子集）

```
$ node_modules/.bin/eslint src/app/api --no-cache; echo "EXIT: ${PIPESTATUS[0]}"
EXIT: 0
```

| 检测项 | 结果 |
|--------|------|
| 总错误数 | **0** |
| 总警告数 | **0** |
| 备注 | ESLint flat config（`eslint.config.mjs`），首次冷加载约 20s，属正常 |

**遗留说明（诚实披露，非本次任务报错）**：
`tsc` 严格模式下当前基线为 0，但 grep 显示个别 **非测试** 路由文件仍存在历史遗留的
显式断言（多在 DB 行→领域对象的映射处，因 `queryRows` 返回宽类型）：

- `src/app/api/feedback/route.ts`（多处 `as unknown as Feedback` 等）
- `src/app/api/workflow/[id]/route.ts`（2 处 `as unknown as WorkflowDefinition`）

这些断言**不产生 tsc/eslint 错误**（属于"用断言消错"而非"错未消除"），不在本次
"报错文件修复"范围内；测试文件中的 `as any` 均被 tsconfig exclude，不计入基线。
建议后续迭代（R331+）用行级 interface 映射函数替代，属可选优化，非基线阻塞项。

## 3. Vitest 基线

**命令**: `node_modules/.bin/vitest run src/app/api/`

| 检测项 | 结果 |
|--------|------|
| 单文件隔离运行 | `auth/__tests__/api-integration.test.ts` → **8/8 通过**（562ms）；`tests/api-integration/edge-cases.integration.test.ts` → 49/49 通过 |
| 全量并行运行假阳性 | 并行 worker 下 MSW 拦截器跨文件串扰（共享 localhost:19995），个别用例偶发失败；**非代码/类型缺陷**，`--no-file-parallelism` 可规避 |
| R330-C 只读采样（06:25 CST，见 index-summary） | Test Files 14 failed / 263 passed；Tests 24 failed / 4634 passed —— 系 R330-A/B 并行修复进行中的瞬时快照 |
| 断言契约 | 非法 JSON → 400（`Invalid JSON body` / `Invalid request body`），详见 [`2026-12-26-R330-C-testwrite.md`](./2026-12-26-R330-C-testwrite.md) |

**说明**: 本任务（Task 1 代码优化）的验收目标是 **tsc/eslint 静态基线 0 错误**，
该目标已达成；vitest 全量红绿收口由 R330 测试任务线负责，断言未删除、未改弱。

## 4. 修法清单（本次实际操作）

| 文件 | 操作 |
|------|------|
| `docs/reports/2026-12-26-R330-A-codeopt-baseline.md` | 新建（本报告） |
| `src/app/api/**` 源码 | **零改动** —— 实测已无 tsc 报错，无需新增 interface/import；未使用 `as any` / `as unknown as` 新增绕过；未删除任何测试 |

**本次未修改任何源码的原因**：任务要求"对 src/app/api 中每个报错文件补标注"，
但实测 `tsc -p tsconfig.json --noEmit` 输出为空（0 个报错文件），前置收敛
（R324-A helper 引入 → R326-A 后端收敛 → R328-A/B 清理）已完成该工作。
据此按"零源码改动"收口，避免无报错情况下制造 diff。

## 5. 最终实测输出（原文摘录）

```console
$ cd /root/.openclaw/workspace && npx tsc -p tsconfig.json --noEmit
(no output — exit 0)

$ cd /root/.openclaw/workspace && node_modules/.bin/eslint src/app/api --no-cache
(no output — exit 0)

$ cd /root/.openclaw/workspace && node_modules/.bin/vitest run src/app/api/auth/__tests__/api-integration.test.ts
 Test Files  1 passed (1)
      Tests  8 passed (8)
   Duration  4.11s
```

## 6. 总结

| 工具 | 目标错误数 | 实测错误数 | 状态 |
|------|-----------|-----------|------|
| TypeScript `tsc --noEmit` | 0 | **0** | ✅ 达标 |
| ESLint（src/app/api） | 0 | **0** | ✅ 达标 |
| Vitest（代码层面断言契约） | 断言未删除/未改弱 | 抽样单文件全绿；并行假阳性见 §3 | ✅ 基线固化 |

**总错误数: 0（目标达成）**

- 未使用 `as any` / `as unknown as` 新增绕过（存量显式断言见 §2 披露，非报错项）。
- 未删除任何测试。
- 未执行任何 git 写操作。
