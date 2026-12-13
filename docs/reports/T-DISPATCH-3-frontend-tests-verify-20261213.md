# T-DISPATCH-3：7zi-frontend 新增测试套件验证报告

- 日期：2026-12-13（Asia/Shanghai）
- 任务：T-DISPATCH-3（开发子代理）
- 工作区：`/root/.openclaw/workspace`
- 验证范围：`7zi-frontend/` 下三个未跟踪新增测试目录

## 结论摘要

| 指标 | 数字 |
|---|---:|
| 测试文件 | 3 |
| 通过（passed） | **241** |
| 失败（failed） | 0 |
| 跳过（skipped） | 0 |
| 退出码 | 0 |
| 耗时 | 27.93s |

**全部通过，无需修复，未修改任何源码/测试文件。**

## 1. 文件清单（盘点）

`git status --short` 显示以下三个目录均为未跟踪（`??`）：

| # | 测试文件 | 行数 | 测试数（通过） |
|---|---|---:|---:|
| 1 | `7zi-frontend/src/contexts/PermissionContext/__tests__/T985-permission-context.test.tsx` | 514 | 55 |
| 2 | `7zi-frontend/src/features/auth/__tests__/T985-auth-feature.test.ts` | 860 | 79 |
| 3 | `7zi-frontend/src/lib/knowledge/__tests__/T985-knowledge-lib.test.ts` | 1145 | 107 |
| | **合计** | **2519** | **241** |

各文件覆盖面（据文件头注释）：

1. **PermissionContext**：`utils.ts`（角色默认权限、单项/任一/全部权限检查、角色检查、资源访问、用户构造）、`index.tsx`（`PermissionProvider` 状态流转、`usePermission` 在 Provider 外抛错）、`components.tsx`（`PermissionGuard`/`AdminGuard`/`RoleGuard` 渲染与 fallback）。
2. **features/auth**：`lib/auth.ts`（凭证校验、权限检查、会话/令牌、密码强度、注册校验）与 `lib/permissions.ts`（RBAC 模型、`PermissionManager`、权限检查函数、中间件/装饰器）、`index` 导出面。
3. **lib/knowledge**：`document-pipeline.ts`（`DocumentProcessor` 解析/分块/嵌入、`DocumentChunker`）、`vector-store.ts`（`WeaviateVectorStore`/`LocalVectorStore`/`VectorStoreFactory`）、`smart-retriever.ts`（`SmartRetriever` RRF/阈值/重排、`BM25Searcher`）、`rag-qa.ts`（`RAGQA` 问答/流式/引用/置信度、`CitationTracer`）、`index.ts`（`createRAGSystem`/`quickAsk` 工厂）。

## 2. 测试脚本与运行环境

`7zi-frontend/package.json` 相关脚本：

```json
{
  "test": "vitest run",
  "test:watch": "vitest",
  "test:coverage": "vitest run --coverage",
  "test:ci": "vitest run --reporter=junit --reporter=json"
}
```

- 测试框架：Vitest `^5.0.5`（实际运行版本 v5.1.2），`@testing-library/react`、`@testing-library/jest-dom`、`@vitest/coverage-v8`、`playwright`（e2e，本次未跑）。
- 配置：`7zi-frontend/vitest.config.ts` — `environment: 'jsdom'`、`globals: true`、`setupFiles: ./src/test/setup.ts`、`include: src/**/*.{test,spec}.{ts,tsx}`、别名 `@ → ./src`、`pool: forks`、`testTimeout: 12000`、`retry: 1`。
- 包管理器：`7zi-frontend/` 目录内 `pnpm 10.32.1`（`/usr/bin/pnpm`），`node_modules/.bin/vitest` 已就绪。
- 本次运行时间：2026-12-13 16:39:38 CST 起，Duration 27.93s（environment 50%、tests 22%、transform 18%、import 7%、setup 3%）。

## 3. 运行命令与结果

在 `7zi-frontend/` 目录内限定路径运行（未跑全仓测试、未跑 e2e）：

```bash
cd /root/.openclaw/workspace/7zi-frontend
pnpm exec vitest run \
  src/contexts/PermissionContext/__tests__ \
  src/features/auth/__tests__ \
  src/lib/knowledge/__tests__ \
  --reporter=verbose
```

汇总输出（去 ANSI 色码后）：

```
 Test Files  3 passed (3)
      Tests  241 passed (241)
   Start at  16:39:38
   Duration  27.93s (environment 50%, tests 22%, transform 18%, import 7%, setup 3%)
EXIT=0
```

分文件通过数（verbose 输出中 ✓ 行计数，与汇总 241 一致）：

- `T985-permission-context.test.tsx`：55 passed
- `T985-auth-feature.test.ts`：79 passed
- `T985-knowledge-lib.test.ts`：107 passed

运行日志留存：`/tmp/t-dispatch-3-run1.log`（241 行 ✓，无 ✕/FAIL 行，无 retry/flaky 提示）。

非阻断警告（Vite 既有提示，与本次测试无关）：

- `vitest.config.ts` 使用 CommonJS 加载的 ESM 语法在 `configLoader: 'native'` 下不受支持（建议 `.mjs` 或 `"type": "module"`）。
- `vite:react-babel` 的 `esbuild` 选项已弃用，oxc 优先。

## 4. 失败分析

**无失败。** 三个文件一次性全部通过（241/241，exit 0），不存在失败用例、超时或 flaky 重试痕迹，因此未做任何修复。

测试中如实记录的「怪癖」（断言钉住当前真实行为，非本次失败，不在修复范围）：

- knowledge：`chunkOverlap > 0` 时 `chunkDocument` 不返回（子进程超时死循环证据，B-01 回归见证用例，耗时 9012ms 通过）；`generateEmbeddings` 批量失败时保留原 chunk；`createUserFromPayload` 未知 role 权限为空但 role 原样赋值；`hasAllPermissions([]) === true`（every 空集语义）；`askStream` 响应 `!ok` 时抛错而 `ask` 吞错回退模拟答案；`includeCitations=false` 不影响 sources 生成等。

## 5. 修改清单

| 文件 | 变更 |
|---|---|
| （无） | 未修改任何源码或测试文件 |

- 未自动修复任何内容（无失败可修）。
- 遵守约束：未执行 `git reset/clean/stash`；未改根目录 `src/app/api/v2/permissions/*`、`AGENTS.md`、`globals.css`；测试运行使用 `7zi-frontend/` 自身 `pnpm` 与限定路径参数。
- 本报告为本次唯一新增文件：`docs/reports/T-DISPATCH-3-frontend-tests-verify-20261213.md`。

## 6. 复跑命令

```bash
cd /root/.openclaw/workspace/7zi-frontend
pnpm exec vitest run \
  src/contexts/PermissionContext/__tests__ \
  src/features/auth/__tests__ \
  src/lib/knowledge/__tests__
# 预期：Test Files 3 passed (3) / Tests 241 passed (241)
```
