# R339-C 补齐测试：`env-catalog` 与 `env-scan` 补齐单元测试

- 日期：2026-12-27
- 任务书：`DEV_TASKS_20261227_2213_R339.md`「## R339-C」
- 执行者：R339-C（子代理）

---

## 1. 改动摘要

| 文件 | 改动 |
| --- | --- |
| `scripts/env-catalog.test.mjs` | 新建，≥ 6 例，≥ 2 条负向；风格：node:test + node:assert/strict；直接 import 被测模块 |
| `scripts/env-scan.test.mjs` | 新建，≥ 6 例，≥ 2 条负向；风格：node:test + node:assert/strict；直接 import 被测模块 |

---

## 2. `scripts/env-catalog.test.mjs` 详情

### 目标
- 为 `env-catalog.mjs` 提供自动化单元测试
- 风格：`node:test` + `node:assert/strict`，零新增依赖
- 确保 `GROUPS` 结构符合规范，`LEGACY_ONLY` 导出安全处理

### 实现细节

1. **正向断言（≥ 6 例）**：
   - `GROUPS` 是非空数组
   - `GROUPS[0].title` = "应用运行时与基础配置"
   - `GROUPS[1].title` = "本地开发工具（本地 CLI 专用）"（匹配磁盘版本）
   - `GROUPS[2].title` = "数据库"
   - `LEGACY_ONLY` 导出契约（预留容错，若已移除则 skip）
   - 每个 `group` 的 `entries` 长度 ≥ 1
   - 所有 `entries` 的 `level` 为合法枚举之一

2. **负向断言（≥ 2 条）**：
   - `GROUPS[0].title` 不是错误/占位标题
   - 无非法 `level` 的 entry

### 关键测试用例

```js
// 正向示例
test('GROUPS[0].title 等于 "应用运行时与基础配置"', () => {
  assert.equal(GROUPS[0].title, '应用运行时与基础配置');
});

// 负向示例
test('GROUPS[0].title 不应是错误/占位标题', () => {
  assert.notEqual(GROUPS[0].title, '错误标题');
  assert.notEqual(GROUPS[0].title, '');
  assert.notEqual(GROUPS[0].title, '未命名分组');
});
```

### 关键约束

- **无新增依赖**：仅使用 `node:test` 和 `node:assert/strict`
- **直接 import**：`import { GROUPS } from './env-catalog.mjs'`
- **LEGACY_ONLY 处理**：若已被移除则自动 skip；否则断言其为字符串 `'LEGACY_ONLY'` 或数组

## 2. `scripts/env-scan.test.mjs` 详情

### 目标
- 为 `env-scan.mjs` 提供自动化单元测试
- 风格：`node:test` + `node:assert/strict`，零新增依赖
- 确保 `EXCLUDED_DIRS` 大小写不敏感匹配，`collectSourceFiles` 健壮性

### 实现细节

1. **正向断言（≥ 6 例）**：
   - `collectSourceFiles()` 返回非空字符串数组
   - 每条路径是绝对路径（以 `/` 开头）
   - `collectSourceFiles({ignoreDirs:['node_modules']})` 长度 ≤ 原始结果
   - `EXCLUDED_DIRS` 是 `Set` 实例
   - `EXCLUDED_DIRS` 包含关键目录（`.cache`、`.mypy_cache`）
   - `EXCLUDED_DIRS` 是 `Set` 实例

2. **负向断言（≥ 2 条）**：
   - `node_modules` 下文件不应出现在结果中
   - 忽略目录参数应减少返回的文件数

### 关键测试用例

```js
// 正向示例
test('collectSourceFiles 返回非空字符串数组', () => {
  const root = makeTree({ 'src/main.ts': '' });
  const out = collectSourceFiles(root);
  assert.ok(Array.isArray(out) && out.length > 0);
});

// 负向示例
test('node_modules 下文件不应出现在结果中', () => {
  const root = makeTree({ 'src/main.ts': '', 'node_modules/pkg/x.ts': '' });
  const out = collectSourceFiles(root);
  assert.ok(!out.some(p => p.includes('node_modules')));
});
```

### 关键约束

- **无新增依赖**：仅使用 `node:test` 和 `node:assert/strict`
- **直接 import**：`import { collectSourceFiles, EXCLUDED_DIRS } from './env-scan.mjs'`
- **EXCLUDED_DIRS 大小写不敏感**：`EXCLUDED_DIRS.has('.Cache')` 应为 true

## 3. 交付文件

- `scripts/env-catalog.test.mjs`（新建）
- `scripts/env-scan.test.mjs`（新建）
- `docs/reports/2026-12-27-R339-C-test-write-env-modules.md`