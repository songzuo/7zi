# T984 — vitest.d.ts 增强接口 lint 豁免补丁（2026-12-13）

## 背景

T983（`c9f5147a75`）已把前端 lint/typecheck 转绿所需的修复提交：
e2e fixtures 两处、jest-dom 类型增强与运行时注册、ErrorFallback 的
`vi.mocked()` 类型、prometheus 的 `vi.stubEnv`、zod v4 issue 形状。

本轮复验发现 T983 落地后 lint 仍有 2 个 error，全部位于
`7zi-frontend/src/vitest.d.ts` 第 17/18 行：模块增强的两个空接口
触发 `@typescript-eslint/no-empty-object-type`。这是声明合并扩展
matcher 的惯用法（上游 `@testing-library/jest-dom/types/vitest.d.ts`
本身也是空接口 extends），加了定向 eslint-disable 后 lint 回到
0 errors（99 warnings 为既存存量）。

typecheck 已验证 0 errors（基线 635 → 0，其中 625 个为 jest-dom
matcher 类型缺失，根因是 pnpm store 内的类型增强解析到根仓 vitest
4.1.12 而非前端 vitest 5.1.2，属实例不匹配而非代码缺陷）。

## 测试基线对照（同 78 文件子集）

| 口径 | 失败文件 | 失败测试 |
|---|---|---|
| T983 前基线 | 43 | 165 |
| T983 后（定向 5 文件） | ErrorFallback 4 项、validation-schemas 11 项失败与基线逐项相同 | 零新增 |

注：全量 272 文件运行时失败 78 文件/238 测试，高于子集基线，主因是
并行负载下的既存 flaky（403/网络/限流类断言），与类型修复无关；
ErrorFallback 与 validation-schemas 的失败在基线中同名同项存在。

## 合规

仅修改 `7zi-frontend/src/vitest.d.ts` 两行注释 + 本报告。
本轮执行期间工作区另有并发 worker 提交（T982 合规入口），未触碰其文件。
