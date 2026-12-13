# T983 — 嵌套前端 lint/typecheck 转绿（实验编号 T982 与在途合规任务冲突，故改 T983）（2026-12-13）

## 根因（同一问题、两个层面）

`7zi-frontend` 的 jest-dom 类型增强指错了入口：

- `src/vitest.d.ts` 原为 `/// <reference types="@testing-library/jest-dom" />`，
  该根入口增强的是 **Jest** 的 `expect` 全局类型，对 Vitest 的 `Assertion` 无效
  → typecheck 报 625 个 `toBeInTheDocument` 类错误（总 635）。
- 官方 `/vitest` 入口位于 pnpm store 内，其内部 `import/require('vitest')`
  从 store 向上解析命中**根仓 vitest 4.1.12**，而本子应用用的是自己的
  **vitest 5.1.2**——两个不同模块实例，增强/注册都落不到实际使用的 expect 上。

## 修复（以本子应用的 vitest 实例为准）

| 文件 | 改动 |
|---|---|
| `src/vitest.d.ts` | 删除错误的 types 引用，改为前端目录内本地模块增强（`import 'vitest'` 从本目录解析，命中本子应用的 vitest 5.1.2） |
| `src/test/setup.ts` | 不再 `import '@testing-library/jest-dom'`（根入口）/`/vitest` 入口；改为 `import { expect } from 'vitest'` + `expect.extend(matchers)`，在正确实例上注册 |
| `e2e/fixtures/test.fixtures.ts` | 2 个 lint error：空 catch 加说明注释、空解构 `async ({}, use)` 改具名未用参 `_fixtures` |
| `ErrorFallback.test.tsx` | 4 处 mock 调用经 `vi.mocked()` 取 mock 类型；deferred promise 补 `RetryResult<unknown>` 泛型；mock 实现改为返回合法 `RetryResult`（先 await 操作，保持原来抛错传播行为） |
| `prometheus-server.test.ts` | `process.env.NODE_ENV = ...`（`@types/node` 下只读）改为 `vi.stubEnv` |
| `validation-schemas-security.test.ts` | zod v4 迁移残留：`invalid_string` → `invalid_format` + `format: 'email'`，删去 v4 不存在的 `validation` 字段 |

## 验证证据

- `pnpm run lint`（7zi-frontend）：0 errors（99 warnings 存量保留），exit 0。
- `npx tsc --noEmit`（7zi-frontend）：**0 错误**（修复前 635）。
- 定向测试（ErrorFallback / prometheus-server / validation-schemas-security /
  LanguageSwitcher / Input 共 5 文件）：失败项与**改动前基线逐项相同**
  （ErrorFallback 4 项、validation-schemas-security 11 项均为基线既存失败），零新增失败；
  其余 3 文件全过。
- 注意：基线对照轮次中曾误用 `/vitest` 入口 import，导致 78/78 文件失败——
  已定位为同一根因（注册到根仓 vitest 的 expect），本次正式写法规避之。

## 残余登记

- 前端全量单测仍有基线既存失败（基线子集 43/78 文件失败：业务断言类，如 403/400、网络/限流模拟），
  与本批类型/lint 修复无关，嵌套前端 test 步继续保留报告项。
- lint/typecheck 两步现本地全绿，但 CI 干净安装尚未实证；先以报告项观察一轮 CI，
  确认全绿后再摘 `continue-on-error` 转硬门（步骤在 `.github/workflows/ci.yml` 的
  `test-nested-frontend` job，摘除时需同步重生成 CI-GATE-REGISTRY 台账）。
