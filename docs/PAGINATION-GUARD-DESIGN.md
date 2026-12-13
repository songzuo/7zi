# 排序/枚举参数守卫设计稿（T999，2026-12-13）

> 状态：**设计稿 + 原型**。原型文件 `scripts/check-enum-param.prototype.mjs` 仅验证判定逻辑，
> **不得挂 CI、不得改造为正式检查器**；正式版等 T998 盘点回填后由主管排期落地。
> 定位：补 `scripts/check-numeric-parse.mjs`（T997，第一类规则：裸数值解析）之外的第二类规则 `enum-param`。

## 1. 背景与目标

数值参数已有守卫（T997）。T998 全量审计（129 个 route 文件）发现同类问题还有枚举/排序类：
`searchParams.get('X')` 取值后以 `as Enum` 强转直入 SQL 条件、排序拼接、权限判定或响应头，
运行时无任何校验（名单外 9 处强转读取点）。本设计稿定义 `enum-param` 规则的判定标准，
供正式版脚本实现与 T1000+ 逐单修复共用。

## 2. 规则总表（与 T998 §8 命名一致）

| 规则 ID | 检什么 | 级别 |
|---|---|---|
| `ENUM-Q01 cast-as-enum` | `searchParams.get('X') as SomeEnum…` / `as 'a'\|'b'` 强转且同文件无守卫 | warn |
| `ENUM-Q02 split-enum-cast` | `split(',').map(… as Enum)` 逗号枚举逐项强转无过滤 | warn→error |
| `ENUM-Q03 header-interp` | 未校验变量拼入 `Content-Disposition`/`Content-Type`/`filename=` | **error** |
| `ENUM-Q04 echo-raw` | 未校验 query 值原样回显进响应 message/字段 | warn |
| `ENUM-Q05 sort-sql-concat` | `ORDER BY ${…}` 拼接，变量非「路由层白名单常量」来源 | **error** |
| `ENUM-Q06 valid-cases`（反向登记） | 已有 `includes`/`Set.has`/`z.enum` 的端点登记豁免名录，防误报 | pass |

## 3. 判定条件（命中）

对每个 `searchParams.get('K')` / `params.get('K')` / `nextUrl.searchParams.get('K')` 读取点：

1. 读取变量在同语句、或后续 4 行窗口内出现 `as` 强转（类型名、字面量联合 `'a' | 'b'`、`| null`）→ 命中 Q01；
2. 读取值经 `.split(',').map(… as …)` 逐项强转 → 命中 Q02（优先于 Q01）；
3. 读取（或其派生）变量拼入响应头文件名/Content-Type → 命中 Q03；
4. 文件内出现 `ORDER BY ${…}` 拼接且变量无白名单来源 → 命中 Q05。
命中计数：同一参数多处命中只计一次（以参数名归并），文件级汇总。

## 4. 排除条件（不命中）

- 同文件存在守卫：常量数组 `.includes(x)`、`Set.has(x)`、Zod `z.enum(...)`、
  `switch` 穷举分支、严格相等回落（`=== 'a'` 多分支 + 默认值）；
- 变量来源非 query 读取（常量直用、服务端常量、env 已校验值）；
- 自由文本参数（`q/search/userId/path/owner/repo` 等值域开放字段）—— 但若进入 SQL 拼接/ORDER BY 则转 Q05；
- 布尔参数（`=== 'true'` / `!=='false'` 严格比较，非法值确定性落入真/假分支）。

## 5. 误报处置（白名单格式）

正式版脚本须支持逐项白名单，每项四字段，缺一不可：

```js
{ file: 'src/app/api/x/route.ts', param: 'status', rule: 'ENUM-Q01',
  reason: '自由文本过滤，值域开放（T998 §6.3）', review: '值域收窄时复核' }
```

- `reason` 须写具体依据（枚举调查结论/下游兜底位置），禁止泛泛 `legacy`；
- `review` 须写复核触发条件（枚举定义变更、下游改版时）；
- 白名单命中只列为 exempt，不计入退出码（与 T997 三层豁免同构）。

## 6. 退出码与输出（与 T997 一致）

| 退出码 | 含义 |
|---|---|
| 0 | 无未豁免命中 |
| 1 | 有未豁免命中 |
| 2 | 参数错误 / 根目录不存在 |

输出：默认人类可读分组（按规则 ID 分组、文件:行号:参数）；`--json`/`--check` 输出
`{ ok, exitCode, root, scannedFiles, violations, exempt }`（正式版落地时实现）。

## 7. 非法值处置口径（建议，待主管拍板）

存量两种风格并存（Zod 端点 400、audit sort 回落）。建议定调：

- **敏感端点**（审计查询/导出、权限判定、响应头拼接）：400；
- **列表过滤端点**（type/status/language 等）：白名单回落默认或忽略 + warn；
- **排序字段端点**：白名单映射（`sortFieldMap` 模式），未命中回落默认排序键，禁止拼接原值。

## 8. 原型边界与局限（本轮实测）

原型 `scripts/check-enum-param.prototype.mjs` 为词法级判定（去注释/字符串后正则），
已知局限，正式版须以 AST 或更强词法处理：

- 字符串字面量内容剥离后，字面量联合 `'a' | 'b'` 的内容为空格，需在原文窗口上判定 cast；
- `.map(…)` 回调含右括号时 `[^)]*` 会截断误判，须用跨行非贪婪匹配并注意跨语句误配；
- 动态别名（`const g = params.get; g('x')`）、跨行强转不在覆盖范围；
- 「守卫是否覆盖本参数」的绑定关系不判定（文件级粗粒度），正式版须做变量级数据流。

## 9. 落地排期建议

1. T997 守卫已入库（`scripts/check-numeric-parse.mjs`）；正式版 enum-param 脚本
   以原型判定逻辑为起点，按 §8 局限升级词法/AST 后单独一单实现 + 测试（照 T997 的 16 例风格）；
2. 先以 warn 跑全库生成台账（基数：T998 名单外 9 处 + 名单内 §5 文件），逐单转 error；
3. T1000（`auth/audit-logs`，P0）已先行代码修复，不依赖本脚本；
4. 正式版是否挂 CI 由主管决定（T997 同口径，本轮未挂）。
