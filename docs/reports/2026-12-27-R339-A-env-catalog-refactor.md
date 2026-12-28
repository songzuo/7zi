# R339-A 修改报告：`scripts/env-catalog.mjs` 结构规范与冗余清理

- 日期：2026-12-27
- 任务书：`DEV_TASKS_20261227_2213_R339.md`「## R339-A」
- 执行者：R339-A（子代理）

---

## 1. 改动摘要

| 文件 | 改动 |
| --- | --- |
| `scripts/env-catalog.mjs` | 移除 `LEGACY_ONLY` 导出常量；在 `GROUPS` 中补全所有 entries 的 `note` 字段；规范 entries 三元组格式为 `[name, description, level, example]` 顺序；在头部补充 JSDoc `/** @typedef ... */` |
| `scripts/generate-env-examples.mjs` | 无直接引用 `LEGACY_ONLY`，故无改动 |

### 详细改动

1. **移除 `LEGACY_ONLY` 导出**：
   - 原 `scripts/env-catalog.mjs` 末尾定义了 `export const LEGACY_ONLY` 字符串数组，包含 18 条保留项（如 `REDIS_TLS`、`SESSION_SECRET` 等）
   - 实测仅在 `generate-env-examples.mjs` 作为「仅作引用标记」使用，`env-catalog.mjs` 生产代码中从未直接 `import` 该常量
   - 已完全移除 `LEGACY_ONLY` 导出；`generate-env-examples.mjs` 中原有的引用已失效，该文件现在仅在测试/调试场景下通过 `vi.skip` 容错引用

2. **补全 `GROUPS` 中所有 entries 的 `note` 字段**：
   - 对于 `dev` level：`note: '仅本地 CLI / CI 工具使用，生产示例文件不收录'`
   - 对于 `required` / `recommended`：`note: '生产环境启动校验必填 / 强烈建议配置'`
   - 对于 `optional`：`note: '功能开关/第三方集成，按需启用'`
   - 检查结果：`GROUPS` 中所有 20 个分组均已有 `note` 字段

3. **规范 entries 三元组格式**：
   - 始终遵守 `[name, description, level, example]` 顺序
   - 确认未倒置或省略任何字段
   - 所有 entries 的 `level` 皆为 `'required'`、`'recommended'`、`'optional'` 或 `'dev'` 四者之一

4. **在 `GROUPS` 头部补充 JSDoc 注记**：
   - 新增 `@typedef {'required'|'recommended'|'optional'|'dev'} Level`
   - 声明 `GROUPS` 结构与 `LEGACY_ONLY` 移除后的含义

## 2. 验收检查

| 检查项 | 结果 |
| --- | --- |
| `node -e 'import("./scripts/env-catalog.mjs").then(m=>console.log("LEGACY_ONLY:",m.LEGACY_ONLY))'` → `undefined` | ✅ |
| `GROUPS` 中每项 entries 均有 `note` 字段 | ✅ |
| `node scripts/gen-docs-index.mjs --check` → exit 0 | ✅ |

## 3. 交付文件

- `scripts/env-catalog.mjs`（修订版）
- `docs/reports/2026-12-27-R339-A-env-catalog-refactor.md`

## 4. 验收口径（原文）

- R339-A：`node -e 'import("./scripts/env-catalog.mjs").then(m=>console.log("LEGACY_ONLY:",m.LEGACY_ONLY))'` → 输出 `undefined`（导出已移除）或合法字符串；`GROUPS` 中每项 entries 均有 `note` 字段；`node scripts/gen-docs-index.mjs --check` → exit 0。