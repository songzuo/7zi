# 纯函数测试补齐续跑报告 — 2026-12-12（dev-test-pure-continue）

## 扫描方法与证据
- 先 `git status --short`：仅 README.md/docs/INDEX.md 修改与 public/uploads/feedback/* 未跟踪（他人在制品），全程未触碰，未改生产代码。
- 脚本扫描 `src/lib/utils/**`、`src/lib/date/**`、formatting/metrics 及 `src/lib/*.ts` 全部导出，用 `rg -w <name>` 在 `*.test.*`/`*.spec.*` 中查直接提及：
  - utils 全模块导出均已被既有测试提及（array.uniqueBy 已有 tests/lib/utils/array-uniqueBy.test.ts，object.deepMerge 已有 utils/__tests__/object.test.ts），无缺口，不硬造重复。
  - 唯一无任何测试提及的纯函数：`src/lib/emailjs.ts:getLocalizedSubject`（既有两份 emailjs 测试只测 isEmailJSConfigured/getSubjectLabel/SUBJECT_MAP）。
  - `src/lib/monitoring/optimized-metrics-aggregator.ts:createOptimizedAggregator` 无测试，但为有状态工厂（LRU/Worker/采样），按要求排除；permissions 的 createPermissionMiddleware/Require* 组件需渲染/中间件上下文，亦排除。

## 新增
- `src/lib/__tests__/emailjs-localized-subject.test.ts`（8 用例，无 any、无 sleep）：zh 默认/显式、en、ja/ko/de 回退 zh、未知 key 原样返回、空字符串、大小写敏感、SUBJECT_MAP 不变性、与映射表逐项一致。

## 运行结果
- `npx vitest run src/lib/__tests__/emailjs-localized-subject.test.ts` → 1 文件 / 8 用例全过。
- 相邻回归 `npx vitest run src/lib/utils/__tests__/ src/lib/__tests__/url-query-params.test.ts` → 22 文件 / 523 用例全过。
- 既有失败（非本次回归）：`src/lib/__tests__/emailjs.test.ts` 2/9 失败（SUBJECT_MAP.project 期望扁平结构，实际为按 locale 嵌套——存量测试与实现不一致）。已用「移走新文件单独运行」证明失败在无新文件时同样出现。

## 未覆盖/后续
- createOptimizedAggregator（有状态，需 fake timer/worker mock）、permissions 中间件/组件、monitoring 其余有状态模块留待专项。
- 未 commit/push，未触碰禁区文件。
