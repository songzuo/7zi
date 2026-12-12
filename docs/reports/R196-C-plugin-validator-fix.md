# R196-C — PluginValidator / PluginSandbox 两处真实缺陷修复报告

- 日期：2026-12-12
- 任务：任务C（修复类，后端插件校验）
- 来源：R180-B / T942 插件审计报告
- 范围：`src/lib/plugins/`

## 1. 缺陷与修复

### 缺陷 1：PluginSandbox.validate 的 `==` 警告正则对 `===` 误报

**原实现**（`src/lib/plugins/PluginSandbox.ts`）

```ts
{ pattern: /==(?!=)/, message: 'Consider using === instead of ==' },
```

**问题**：`/==(?!=)/` 只排除「后随 `=`」的匹配。字符串 `a === b` 中，正则引擎可以从第 2 个 `=` 起匹配到 `==`（第 2、3 个 `=`），后随字符为空 → 命中。于是严格等号 `===` 被误报成「应使用 `===` 而不是 `==`」，纯属噪声告警。同源缺陷也存在于 `src/lib/plugins/marketplace/PluginValidator.ts` 的 `validateCode()`（同一份 `/==(?!=)/`），且其 `!=` 规则用 `exclude: /!==/` 匹配 `matches[0]`（`matches[0]` 恒为 `!=` 两个字符，`exclude` 永远不成立），实际上 `!==` 也会被误报。

**修复**：改为负向前瞻 + 负向后顾的精确模式

```ts
// PluginSandbox.ts
{ pattern: /(?<![=!])==(?!=)/, message: 'Consider using === instead of ==' }

// PluginValidator.ts（validateCode）
{ pattern: /(?<![=!])==(?!=)/, message: 'Consider using === instead of ==' },
{ pattern: /(?<!!)!=(?!=)/, message: 'Consider using !== instead of !=' },
```

判定语义：

| 表达式 | 是否报 `==` 警告 | 原因 |
|---|---|---|
| `a == b` | ✅ 报 | 无前随 `=`/`!`，无后随 `=` |
| `a === b` | ❌ 不报 | 第 2、3 个 `=` 组成的 `==` 前随 `=`，且第 1、2 个组成的 `==` 后随 `=` |
| `a !== b` | ❌ 不报 | `==` 前随 `!` |
| `a != b` | ❌ 不报（但报 `!=` 警告） | 串中不含 `==` |
| `a >= b` / `a <= b` | ❌ 不报 | 串中不含 `==` |

行为保持：「同一模式多处出现只报首处」不变（`PluginSandbox` 用 `code.match(pattern)` 只取首个匹配；`PluginValidator` 的 `validateCode` 逐模式 `test()` 只推一条 warning）。

### 缺陷 2：PluginValidator.validateConfig 的 limits 用 truthy 短路，与 config.ts 口径不一致

**原实现**（`src/lib/plugins/marketplace/PluginValidator.ts`）

```ts
if (limits.maxMemory && typeof limits.maxMemory !== 'number') { ... }
if (limits.maxCpuTime && typeof limits.maxCpuTime !== 'number') { ... }
```

**问题**：`limits.maxMemory &&` 用 truthy 判定，导致 `0` / `''` / `false` 被短路放行——`maxMemory: ''`（明显非法）反而「通过」；同时 `typeof` 检查只覆盖真值，`limits.maxMemory: true` 才会报错；**负数**（`-1`）因 `typeof === 'number'` 直接放行，与 `src/lib/plugins/config.ts` 的 `validatePluginConfig`（明确拒绝负数）口径冲突。

**修复**：新增单一事实源 `src/lib/plugins/limits.ts`（`collectLimitIssues`），两处共用：

| 输入 | 判定 | 说明 |
|---|---|---|
| `undefined` / `null` / 字段缺省 | 视为缺省，不报错 | 显式 undefined/null 检查，替代 truthy 短路 |
| `0` | ✅ 合法 | 与 `config.ts` 一致（0 是有效限额） |
| 负数（`-1`） | ❌ `xxx must be a positive number` | 与 `config.ts` 一致 |
| 非数字（`''` / `false` / `true` / `'512mb'`） | ❌ `xxx must be a number` | 补齐原先被短路放行的漏洞 |

改动文件：

- 新增 `src/lib/plugins/limits.ts`
- `src/lib/plugins/config.ts`：`validatePluginConfig` 改用 `collectLimitIssues`
- `src/lib/plugins/marketplace/PluginValidator.ts`：`validateConfig` 改用 `collectLimitIssues`（错误字段仍为 `limits.maxMemory` / `limits.maxCpuTime`，与既有测试断言兼容）；`validateCode` 的 `==` / `!=` 正则修复
- `src/lib/plugins/PluginSandbox.ts`：`==` 警告正则修复

## 2. 测试

新增 `src/lib/plugins/__tests__/T962-plugin-validator-fix.test.ts`（14 例），覆盖：

- `===` 不再误报（PluginSandbox + PluginValidator.validateCode）
- `!==` 不再误报（`==` 与 `!=` 两条规则都验）
- `!=` / `>=` / `<=` 不误报；`!=` 仍正确报 `!=` 警告
- 真实 `==` 仍被报出，且只报首处；`===` 与 `==` 混用时只报真正那处
- `limits.maxMemory` 为 `0` / 负数 / `undefined` / 缺省时，PluginValidator 与 `config.ts` 行为完全一致
- `maxMemory` 非数字（`''` / `false` / `true` / `'512mb'`）两处都被拒
- `maxCpuTime` 口径与 `maxMemory` 相同

同时更新两处「刻画缺陷现状」的既有断言（它们断言的正是本次修掉的假阳性/短路行为）：

- `src/lib/plugins/__tests__/T942-plugins-boundaries.test.ts`：`===` 不再产生 == 警告；`limits` falsy 边界改为「0 合法、非数字被拒」
- `src/lib/plugins/marketplace/__tests__/PluginValidator.test.ts`：`===` 不再命中 == 警告（原用例标题为「实现假阳性，刻画测试」）

### 执行结果

```
npx vitest run src/lib/plugins
Test Files  15 passed (15)
Tests       415 passed (415)
Duration    53.85s
```

`npx eslint` 对改动源文件 0 error。`tsc --noEmit` 结果见下节。

## 3. 提交

- commit：`fix(plugins): 修正 PluginSandbox === 误报与 PluginValidator limits 短路判定，口径对齐 config.ts（R196-C）`
- 未 push（按要求）
- 只 `git add` 本任务改动文件，未触碰工作区其他在制品（`scripts/analyze-docker-context.mjs`、`scripts/fix-ja-i18n.py` 保持未提交）

## 4. 遗留问题 / 备注

1. `PluginSandbox.validate` 的 `import\s+` 危险模式带 `/gm` 标志，与 `code.match` 的「只报首处」语义组合下 `matches.index` 取的是全局匹配数组首项索引——属既有问题，不在本次范围。
2. `PluginValidator.validateCode` 的 `__proto__` / `constructor[...]` 危险模式仅做字符串匹配，静态扫描可被变量拼接绕过，属更深层的沙箱策略问题，建议后续单独立项（不属 T942 报告的两处缺陷）。
3. `config.ts` 的 `validatePluginConfig` 现在也会拒绝非数字的 `limits`（原先只拒负数），这是与 PluginValidator 对齐的有意收紧；`PluginConfig.limits` 类型本身已是 `number`，运行时非数字只会来自未校验的外部输入。
4. `collectLimitIssues` 目前只覆盖 `maxMemory` / `maxCpuTime` 两个字段，与两处原有校验范围一致；`PluginResourceLimits` 中的其他字段（`maxExecutionTime` / `maxConnections` / `maxRequestSize`）两处原本就未校验，未在本次扩大范围。
