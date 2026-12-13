# T1030 — query-builder 四项数据正确性缺陷修复（承接 T1020 待决项）

- 承接：`reports/t1020-main-triggers-query-builder-tests-20261214.md` 第六节待决项 1–5
- 执行时间：2026-12-14（Asia/Shanghai）
- 仓库：`/root/.openclaw/workspace`（主仓 `main`）

## 一、背景：仓内存在两套并行实现

`src/lib/db/query-builder.ts`（单体，1300 行）与
`src/lib/db/query-builder/`（拆分：core / cache / analytics / executor）是两套并行实现，
并非一层引用。提交 `97fffa603b` 已在拆分版修复了部分问题并补了测试套件，
但单体版仍保留旧行为；两套实现的预编译缓存与 GROUP BY 前缀逻辑当时均未修复。
本批按“同一逻辑在两套实现保持一致”的原则处理。

## 二、修复内容

| # | 缺陷（T1020 待决） | 修复 |
|---|---|---|
| 1 | 子查询参数顺序错位（单体版） | 参数改为按占位符出现顺序绑定：FROM(子查询) → WHERE → HAVING → LIMIT/OFFSET。原实现把子查询参数追加在 WHERE 参数之后，子查询会拿到外层值。拆分版已修，本批对齐单体版。 |
| 2 | 结果缓存键不含参数值（单体版） | `_getCacheKey` 的 conditions/having 改为包含 `value`（拆分版已修并锁定）。原实现只放 `typeof value`，`status='active'` 与 `'inactive'` 同键串数据。 |
| 3 | 预编译语句缓存不分 db 实例（两套） | `PreparedStatementCache` 改为 `Map<db, Map<sql, entry>>` 按 db 对象身份隔离；容量仍按 100 条总数计并全局淘汰最久未用者。同一 SQL 在不同 db 上不再复用别的 db 的语句。 |
| 4 | ORDER BY 索引建议不可达（单体版） | `parseColumnName` 增加纯列名形态（`created_at`、`agents.created_at`，可带 ASC/DESC），75 优先级建议现可产出。拆分版已修，本批对齐单体版。 |
| 5 | GROUP BY 带前缀列被整条丢弃（两套） | 按前缀表分组产出建议：同表列合成为一条复合建议，不同表分别产出。 |
| 附带 | JOIN 别名收集（单体版） | 别名存在时同时收集原表名与别名两种写法的 ON 列（拆分版已修，本批对齐单体版）。 |
| 附带 | 同毫秒淘汰选错受害者（两套，BUG-T724-3） | `evictOldest` 初值 Infinity + 严格 `<`：平局时保留最先遇到的条目，淘汰插入序最旧者。旧实现 `<=` 会把最后插入者误判为最旧。 |
| 附带 | 满容覆盖已有 key 的误淘汰 | 仅“新增 key”触发淘汰；覆盖已有 key 不再凭空淘汰一条无关条目（旧行为 size 100→99）。 |

说明：预编译缓存以普通 `Map<db, …>` 按对象身份做键（`db` 是稳定连接对象）。
`null`/`undefined` db 沿用旧无守卫语义：共用一个哨兵桶、不抛错、`prepare` 从不被调用。

## 三、修改文件

生产（3）：

- `src/lib/db/query-builder.ts`
- `src/lib/db/query-builder/query-cache.ts`
- `src/lib/db/query-builder/query-analytics.ts`

测试（4，仅更新锁定旧缺陷的断言并补回归用例，不放宽覆盖）：

- `src/lib/db/__tests__/t1020-query-builder.test.ts`
- `src/lib/db/query-builder/__tests__/T837-query-analytics.test.ts`
- `src/lib/db/query-builder/__tests__/T850-query-cache.test.ts`
- `src/lib/db/query-builder/__tests__/query-analytics-cache-executor-t724.test.ts`
- `src/lib/db/query-builder/__tests__/query-executor-cache.test.ts`

（说明：T850 原测试每次新建 `mkDb()` 对象却期待命中，新隔离语义下改用同一 db 实例；
跨 db 用例改为断言不命中。容量与 TTL 用例保持原覆盖意图。）

工作区内 `monitoring`、`.gitignore`、`scripts/gen-docs-index.mjs` 等其余改动属其他
worker 在制品，本批不纳入、不触碰。

## 四、实跑结果

核心六套（修复后）：

```
npx vitest run src/lib/db/__tests__/t1020-query-builder.test.ts \
  src/lib/db/query-builder/__tests__/query-builder-core.test.ts \
  src/lib/db/query-builder/__tests__/T837-query-analytics.test.ts \
  src/lib/db/query-builder/__tests__/T850-query-cache.test.ts \
  src/lib/db/query-builder/__tests__/T851-query-executor.test.ts \
  src/lib/db/query-builder/__tests__/query-analytics-cache-executor-t724.test.ts

 Test Files  6 passed (6)
      Tests  272 passed (272)
```

`src/lib/db` 全目录：

```
npx vitest run src/lib/db --reporter=dot

 Test Files  38 passed (38)
      Tests  1169 passed (1169)
```

类型检查（筛选本批目录）：全仓 `tsconfig.test.json` 仍有既有测试夹具的类型错误
（集中在 `query-executor-cache.test.ts` 的假 db 形状等），为既存问题、非本批引入；
本批生产文件无新增类型错误。

## 五、未在本批处理（承接 T1020 待决 6–9）

- `triggers.ts` 的 `errorCount` 从不自增、`DISABLED` 枚举从未写入、`EventTrigger` 未导出；
- SQL 拼接多余空格（单体版仍保留字面空格，因为大量既有测试用 `toContain` 断言；
  拆分版已归一化，单体版若要统一需整批改文本断言，另行派单）。
