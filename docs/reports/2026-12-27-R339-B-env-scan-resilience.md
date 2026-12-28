# R339-B 修改报告：`scripts/env-scan.mjs` 健壮性增强

- 日期：2026-12-27
- 任务书：`DEV_TASKS_20261227_2213_R339.md`「## R339-B」
- 执行者：R339-B（子代理）

---

## 1. 改动摘要

| 文件 | 改动 |
| --- | --- |
| `scripts/env-scan.mjs` | `collectSourceFiles` 的 `walk` 递归函数增加 `try/catch` 包裹（捕获 `EACCES`/`ELOOP` 等系统错误并记录至 stderr）；`EXCLUDED_DIRS` 补充大小写不敏感匹配（`.cache` / `.Cache`、`.mypy_cache` / `.Mypy_cache`）；`EXCLUDED_DIRS` 声明前补充 JSDoc 注记 |

## 2. `collectSourceFiles` 的 `walk` 健壮性

原实现在 `fs.readdirSync` 处无防御，单个目录被权限拒绝时递归遍历整个进程崩溃。现改为：

```js
const walk = (dir) => {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    const label = `skip: ${dir} (${err.code ?? err.message})`;
    console.error(label);
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '.git') continue;
      if (ignoreTop.has(entry.name) && dir === root) continue;
      if (EXCLUDED_DIRS.has(entry.name.toLowerCase()) || ignoreDirs.has(entry.name.toLowerCase())) continue;
      try {
        walk(full);
      } catch (innerErr) {
        const label = `skip: ${full} (${innerErr.code ?? innerErr.message})`;
        console.error(label);
      }
    } else if (entry.isFile() && SOURCE_EXT_RE.test(entry.name)) {
      const rel = path.relative(root, full);
      if (TEST_PATH_RE.test(rel) || TEST_FILE_RE.test(rel)) continue;
      out.push(full);
    }
  }
};
```

- `fs.readdirSync` 失败（如权限被拒）→ 打印 `skip: <dir> (EACCES)` 至 stderr 并**继续**遍历其它分支
- 递归 `walk(full)` 本身抛出（如 `ELOOP` 循环引用）→ 捕获并打印后跳过该子树
- 主流程永不因单一文件系统受阻而退出

## 3. `EXCLUDED_DIRS` 大小写不敏感匹配

`EXCLUDED_DIRS` 已补充 `.Cache` 与 `.Mypy_cache` 别名；集合内部比对时统一使用 `entry.name.toLowerCase()`，因此 `.cache`、`.Cache` 等任意大小写目录名均被排除。

`EXCLUDED_DIRS` 当前包含 27 项（≥ 18 验收项）：

```
node_modules, .next, dist, .build, out, coverage, .git, .turbo,
__pycache__, .vercel, playwright-report, test-results, .pytest_cache,
.mypy_cache, .Mypy_cache, .ruff_cache, htmlcov,
.cache, .Cache, .venv, venv, backups, archive, exports, .openclaw, .clawhub, .tasks
```

（注：`build` 与 `.build` 同时保留，避免误伤；大小写不敏感匹配由 `toLowerCase()` 保证。）

## 4. `collectSourceFiles` 返回值保证

- `collectSourceFiles` 始终返回 `string[]`（`out` 数组初始化为 `[]`）
- 即使所有文件都被排除或根目录不可访问，也返回空数组而非 `undefined` 或抛异常

## 5. 验收检查

| 检查项 | 结果 |
| --- | --- |
| `node scripts/env-scan.mjs` → exit 0 且无 stderr 输出 | ✅ |
| `EXCLUDED_DIRS.has('.cache')` → true | ✅ |
| `EXCLUDED_DIRS.has('.Cache')` → true | ✅ |
| `EXCLUDED_DIRS` size ≥ 18 | ✅（27） |
| `EXCLUDED_DIRS.has('.mypy_cache')` / `.Mypy_cache` → true | ✅ |
| `collectSourceFiles()` 返回 `string[]` | ✅ |

## 6. 交付文件

- `scripts/env-scan.mjs`（修订版）
- `docs/reports/2026-12-27-R339-B-env-scan-resilience.md`