# T949 · R180 未提交在制品审计收口（2026-12-13）

分支 main；核实时间 2026-12-13 06:07 GMT+8。工作区除无关未跟踪文件 `state/scheduler-state-20261213-0604.md` 外干净，目标文件 `git status` 无改动（无其他 worker 在制品冲突）。

## 1. T942 / T943 / T944 是否已入库

| 任务 | 提交 | 结论 |
|---|---|---|
| T943 (SEO) | `f2237273eb` fix(seo): 动态 baseUrl 统一去尾斜杠并回退 7zi.com，sitemap locale 段改用真实 zh 路由，补 T943 一致性回归 | 已入库，无需重复 |
| T942 (plugins) | `24fd7139e6` test(T942): plugins 边界补测 20 例 | 已入库，无需重复 |
| T944 (logger) | `2beca4a72f` refactor(logger): collab 与 LogAggregator 接入分级 logger，补 T929/T944 边界测试 | 已入库，无需重复 |

任务书 `DEV_TASKS_R180_B/C/D.md` 已随上三提交 / `e057b9852e` 入库。

## 2. R180 报告列出的遗留缺陷逐项核实

任务点名的 4 项（plugins ×2、SEO ×2）经查**均已在后续 R196 提交中修复并补回归测试**，本次不重复改动源码（重复改会与现行实现冲突）。证据：

| # | 缺陷（R180 原文） | 是否已入库 | 修复提交 | 本次是否修复 | 当前实现证据 |
|---|---|---|---|---|---|
| 1 | plugins: `PluginSandbox.validate` 正则 `/==(?!=)/` 对 `===` 误报 | 是 | `a04e0c0eb8` fix(plugins): PluginValidator/Sandbox 两处真实缺陷修复…（R196-C） | 否（已修，无需重复） | `src/lib/plugins/PluginSandbox.ts:185` 已为 `/(?<![=!])==(?!=)/`，含注释说明 |
| 2 | plugins: `PluginValidator.validateConfig` 用 `limits.maxMemory &&`，0/''/false 放行、负数不拒 | 是 | 同上 `a04e0c0eb8`（R196-C），新增 `src/lib/plugins/limits.ts` 单一事实源 + `T962-plugin-validator-fix.test.ts` 14 例 | 否（已修） | `collectLimitIssues`：undefined/null 缺省，0 合法，非 number 报 must be a number，<0 报 must be a positive number；Validator 与 config.ts 共用 |
| 3 | SEO: robots 回退域名与 sitemap 回退域名不一致（`7zi.com` vs `7zi.studio`) | 是 | `f2237273eb`（T943）+ `f4be1aaa2e`（R196-B）；`src/lib/seo-metadata.ts` 回退亦已统一为 `https://7zi.com`、baseUrl 已去尾斜杠 | 否（已修，无需重复） | `src/app/robots.ts:9`、`src/app/sitemap.ts:48`、`src/lib/seo-metadata.ts:8` 三处均为 `(NEXT_PUBLIC_SITE_URL \|\| 'https://7zi.com').replace(/\/+$/,'')` |
| 4 | SEO: sitemap locale 段 `zh-CN` 与 i18n 的 `zh` 不一致 | 是 | `f2237273eb` + `f4be1aaa2e`（R196-B） | 否（已修） | `sitemap.ts` 路由段取自 `i18n/config.ts` locales（zh/en/ja/ko/es/fr/de），`zh-CN` 仅作 hreflang 标签值（`HREFLANG_BY_LOCALE`），主页面补 locale 前缀 |

### R180-B 附带第 3 项（非任务点名）
`LoggingPlugin.isLogHookInput([])===true`（数组 typeof object）——R180-B 自述「现状记录，非必修」，且 `T942-plugins-boundaries.test.ts` 已将该现状行为锁定为测试。**不修**：守卫仅做字段类型校验，数组输入在 `LoggingPlugin.ts:344` 被当作 payload 读取字段，无实际危害；改之需同步 T942 用例，风险收益不成立。

### R180-D logger 边界建议（R1–R6）
均为行为记录/既有问题（StdoutLogCollector 自捕获、级别动态解析、并发窗口等），R180-D 明示「本次 diff 未改变」「非回归」。无明确小范围 bug 可修，T944 测试已覆盖动态级别/抑制/隔离语义。**不修**，维持 R180-D 结论。

## 3. 本次测试证据（2026-12-13 实跑）

```
npx vitest run \
  src/lib/plugins/__tests__/T942-plugins-boundaries.test.ts \
  src/lib/plugins/__tests__/T962-plugin-validator-fix.test.ts \
  src/lib/plugins/marketplace/__tests__/PluginValidator.test.ts \
  src/test/seo/T943-consistency.test.ts \
  src/test/seo/seo-robots.test.ts \
  src/test/seo/seo-sitemap.test.ts \
  src/lib/seo/__tests__/metadata.test.ts \
  src/lib/log-aggregator/__tests__/T944-logger-boundaries.test.ts
→ Test Files 8 passed (8) | Tests 154 passed (154)
   T942:20  T962:14  PluginValidator:46  T943:6  robots:10  sitemap:19  metadata:29  T944:10
```

即 plugins 套件（80 例）+ seo 套件（64 例）+ T944（10 例）全绿，含上述 4 项缺陷的回归用例（T962、T943-consistency、seo-robots/sitemap）。

## 4. 结论

- R180 三路在制品成果（T942/T943/T944）**已全部入库**，任务点名的 4 项遗留缺陷**已在 R196-B/R196-C 修复且有回归测试**，本次无源码重复修改，仅落本收口报告。
- 未 push；未触碰 plugins/SEO/log-aggregator 三块之外文件；无关未跟踪文件 `state/scheduler-state-20261213-0604.md` 未动。
