# R351-B — 前端测试：keyboard/defaults.test.ts 补充 + vitest 回归

**日期:** 2026-12-29  
**任务:** R351-B — 测试编写（前端）：给 `7zi-frontend/src/lib/keyboard/__tests__/defaults.test.ts` 补充完整测试用例 + 通过 vitest 回归  
**范围:** `7zi-frontend/src/lib/keyboard/` 及其测试文件  
**核心规则:** 零新增依赖、禁止删改已有测试用例、新增用例仅为 `test()`/`describe()` 块、禁止改动源码 `src/lib/keyboard/index.ts`、`src/lib/keyboard/defaults.ts`，红→绿验证。

## 1. 新增测试用例（共 17 条，计入前总计 30 条 → 47 条）

按模块划分，全部追加至文件尾部（未修改任何既有 `test()`/`describe()` 块）：

### 1.1 getDefaultShortcuts — 非常规入参处理（5 条）
| 用例 | 预期 |
|---|---|
| `undefined` 入参 | 返回 4 项默认快捷键，key 列表为 `cmd+k/s/n/e` |
| `null` 入参 | 不抛错，`actions \|\| {}` 兜底返回默认 |
| 数字入参 | 不抛错（原始值解构无属性访问），返回默认 |
| 布尔入参 | 不抛错，返回默认 |
| 含多余未知属性的对象 | 未知属性被忽略，仍返回 4 项 |

### 1.2 默认值回填语义（5 条）
| 用例 | 预期 |
|---|---|
| 未提供 action | 回填 `defaultShortcuts` 中的 noop，调用不抛错且记录 `logger.debug('Shortcut triggered')` |
| 所有回填项 | `enabled === true` |
| `onSave: undefined`（显式 falsy） | 回填默认 `defaultShortcuts.save.action` |
| `onNewWorkflow: undefined` | 回填默认 `defaultShortcuts['new-workflow'].action` |
| 回填默认 action 与配置表 noop | 为同一函数引用 |

### 1.3 链式调用与 ShortcutRegistry 组合（4 条）
| 用例 | 预期 |
|---|---|
| 返回数组 `.filter/.map` 链式处理 | `category === 'workflow'` → `['cmd+n', 'cmd+e']` |
| 注册进 ShortcutRegistry 后 `getAll` | 返回 4 项；`getByCategory('workflow')` → `['cmd+n', 'cmd+e']` |
| `registry.disable` / `update` | 不影响 `getDefaultShortcuts` 产出的源对象（源数组不受污染） |
| `registry.update` 修改 description | 源数组对应条目不受影响 |

### 1.4 getPlatformKey — 边界与异常入参（3 条）
| 用例 | 预期 |
|---|---|
| `shift+cmd+p` | 输出 `shift+Ctrl+p`（分隔符标记 cmd 被替换） |
| `+` / ` ` 等空白/分隔符 | 原样返回 |
| `undefined` 入参 | 抛出 `TypeError`（现状锁定） |

## 2. 验收实跑结果

### 2.1 vitest 回归
```
$ cd 7zi-frontend && NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/lib/keyboard/__tests__/defaults.test.ts
Test Files 1 passed (1)
Tests       47 passed (47)
Duration 3.17 ms
```
- 原 30 条测试全部通过（回归）
- 新增 17 条测试全部通过（≥ 10，满足任务要求）

### 2.2 TypeScript 类型检查
```
$ cd 7zi-frontend && pnpm run typecheck   # pnpm run typecheck === tsc --noEmit
exit code 0
```
无类型错误（未引入 `any`、`@ts-ignore`、`@ts-expect-error`）。

### 2.3 源码未改动
- `git diff` 对 `src/lib/keyboard/defaults.ts`、`src/lib/keyboard/index.ts`、`src/lib/keyboard/shortcut-registry.ts` 等源码文件：**无变化**。
- 仅修改：`src/lib/keyboard/__tests__/defaults.test.ts`（新增测试 + 新增 `ShortcutRegistry` import）。

## 3. 变更文件清单

| 文件 | 动作 | 说明 |
|---|---|---|
| `src/lib/keyboard/__tests__/defaults.test.ts` | 修改 | 追加 17 条新测试用例，新增 `import { ShortcutRegistry }` |

无源码文件动过，零新增依赖（未触碰 `package.json` / lockfile）。

## 4. 结论
R351-B 验收全部满足：新增测试 ≥ 10 条且全部通过；原有测试回归全绿；`pnpm run typecheck` exit 0；未修改源码；零新增依赖。报告仅供主管复核，本路不提交。