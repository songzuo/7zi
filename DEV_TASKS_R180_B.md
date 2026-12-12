# R180-B / T942 — plugins 审计与补测报告

## 在制品（未触碰）
`git status` 显示以下文件有他人改动，本次一行未改：
`PluginSDK.ts`, `types.ts`, `builtin/plugins/AuthPlugin.ts`, `builtin/plugins/WebhookPlugin.ts`

## 审计清单（src/lib/plugins/ 未改动文件 × 既有测试覆盖）
| 文件 | 既有测试 | 结论 |
|---|---|---|
| PluginManager/PluginLoader/PluginRegistry/PluginHooks/config | PluginSystem、plugin-hooks/plugin-config-t558、PluginRegistry.test | 已覆盖 |
| builtin/CachePlugin、AuthPlugin(在制品)、LoggingPlugin 类 | builtin-plugins-t686 (222 用例) | 已覆盖（但 LoggingPlugin 两个守卫函数零引用） |
| marketplace/PluginValidator/PluginSecurity/PluginMarket/PluginInstaller | 各自专属 test (47/36/53/37) | 大部分覆盖，少数边界未测 |
| PluginSandbox | PluginSystem.test 仅 validate 冒烟 + destroy | getActiveSandboxes/getStatus 未知项/重复 create/validate 多模式定位未覆盖 |

## 本次新增（独立文件，可单独提交）
`src/lib/plugins/__tests__/T942-plugins-boundaries.test.ts` — **20 用例全绿**
- `LoggingPlugin.isLogHookInput/isErrorHookInput`：全 level 枚举、显式 undefined、null≠undefined、各字段类型错误、数组是 object 的现状判定、error 仅校验 message/stack。
- `PluginSandbox`：未知插件 getStatus 占位、destroy 幂等、getActiveSandboxes 增删、重复 create 抛错保留原沙箱、clear 幂等、execute 未建沙箱抛错；validate 空串、多行行列定位、五类危险模式各一次、同模式多处只报首处、警告不影响 valid。
- `PluginValidator`：validateDependencies 无字段/空列表、大小写敏感、混合装缺只报缺失；validateConfig falsy limits 短路、priority 0/NaN 通过。

## 审计中发现的小缺陷（未修，属未改动文件但非本次范围，建议另派）
1. `PluginSandbox.validate` 警告正则 `/==(?!=)/` 对 `===` 误报一条 == 警告（从第2个 `=` 起匹配；`>=` 不误报）。
2. `PluginValidator.validateConfig` 用 `limits.maxMemory &&` 判定，0/''/false 被短路放行；负数也不被拒（与 config.ts 的 validatePluginConfig 不一致）。
3. `isLogHookInput([])` 为 true（数组 typeof object）——现状记录，非必修。

## 提交方式
`git add src/lib/plugins/__tests__/T942-plugins-boundaries.test.ts DEV_TASKS_R180_B.md`（未 push；未提交任何在制品文件）
