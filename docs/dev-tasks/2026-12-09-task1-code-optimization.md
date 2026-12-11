# 任务1【代码优化】— 2026-12-09

## 前置确认（避免碰其他 worker 在制品）

- 先运行 `git status --short`：共 581 条改动/未跟踪（含大量 `M` 文件），名单保存于 `/tmp/modified.txt`。
- 目标目录 `src/lib/utils/` 经核查**完全未被修改**（仅有其他 worker 新增的未跟踪测试 `__tests__/t555-coverage.test.ts`、`metrics/__tests__/`，未触碰）。
- 仅修改以下 3 个此前未修改的文件；未做任何 discard/reset/revert，未 commit、未 push。

## 改动文件

| 文件 | 变更 |
|---|---|
| `src/lib/utils/format.ts` | 优化 `formatFileSize` / `formatNumber` |
| `src/lib/utils/array.ts` | 优化 `batch` / `groupBy` / `omit`，修正 `shuffle` 文档 |
| `src/lib/utils/__tests__/format.test.ts` | 修正 1 个把旧 bug 固化为期望的过期断言；新增 PB 钳制用例 |

## 改动理由

### `src/lib/utils/format.ts`
1. **单位数组外提为模块常量** `FILE_SIZE_UNITS`（`as const`）：避免每次调用都重新分配数组。
2. **用 `Math.log2(abs)/10` 替代 `Math.log(abs)/Math.log(1024)`**：少一次除法与 `Math.log(k)` 计算；`1024 ** i` 替代 `Math.pow(k, i)`，可读性更好。
3. **修复越界 bug**：原实现当字节数 ≥ 1024^6 时 `units[i]` 为 `undefined`（输出 `"1024.0 undefined"`）；现用 `Math.min(..., FILE_SIZE_UNITS.length - 1)` 钳制到 PB。
4. **`formatNumber` 健壮性**：
   - 用函数式 replacer，使分隔符含 `$` 模式（如 `$&`）时按字面量插入（原字符串替换会解释 `$` 模式）；
   - 对指数记数法（`1e+21`，JS 对大数 `toString()` 的输出）直接返回原样，避免把分隔符插进指数部分；
   - 用 `indexOf('.')` + `slice` 替代 `split('.')` 数组分配。

### `src/lib/utils/array.ts`
1. **`batch` 防死循环**：原实现 `size <= 0` 时 `i += size` 永不前进 → 无限循环/OOM；现 `Math.max(1, Math.floor(size))` 归一化（整数与正数场景行为不变）。
2. **`groupBy` 减少重复查找**：原实现每次迭代 `get` 后又无条件 `set`；改为仅在分组不存在时 `set` 一次（少一次 Map 写入/迭代）。
3. **`omit` 改为单趟构建**：原实现先 `{...obj}` 全量浅拷贝再逐个 `delete`；现遍历 `Object.keys` 一次、用 `Set` 判定排除键，键数多时更快更省内存（空 `keys` 时仍返回浅拷贝，保持原契约）。
4. **`shuffle` 文档修正**：原注释写 "Shuffle array in place" 但实现是拷贝后洗牌（`[...array]`）；改为准确描述，避免调用方误判副作用。

### 测试修正（`format.test.ts`）
- 原断言 `expect(formatFileSize(-1024)).toBe('NaN undefined')` 把旧实现 `Math.log(负数)` 的 bug 固化为期望；该测试在改动前即失败（实现早已改为绝对值格式化返回 `'-1.0 KB'`，测试未同步）。现修正为期望正确行为 `'-1.0 KB'`，并增加 `'-512.0 B'` 与超 PB 钳制（`1024**6 → '1024.0 PB'`）用例。

## 验证结果

| 检查 | 结果 |
|---|---|
| 改动前基线 `vitest run format.test.ts array.test.ts` | 50 passed / **1 failed**（上述过期断言，改动前已存在） |
| 改动后 `vitest run format.test.ts array.test.ts math.test.ts id.test.ts clone.test.ts` | **110 passed（5 文件全绿）** |
| 改动后复跑 `vitest run format.test.ts array.test.ts` | **52 passed** |
| `tsc --noEmit --skipLibCheck`（两目标文件） | 通过（EXIT 0；中途发现并修复 `omit` 的 `Set<keyof T>.has(string)` 类型错误，改为 `Set<PropertyKey>`） |
| ESLint | **环境故障，未能运行**：`eslint 9.39.5` 在加载配置时崩溃于 `minimatch … expand is not a function`（`node_modules/.pnpm/minimatch@3.1.5`），与本次改动无关，建议另行修复依赖后补跑 |

## 风险与备注

- 改动均为行为兼容优化：正常输入下输出不变；仅新增了此前会产生错误输出/死循环的边界保护（超 PB、指数记数、`batch` 非正 size）。
- 未修改任何已有未提交文件；`docs/dev-tasks/` 为新增目录。
- 未执行 `git commit` / `push`，合并时机由主代理决定。
