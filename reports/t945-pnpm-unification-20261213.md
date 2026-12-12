# T945 报告：依赖与 CI 口径统一到 pnpm（2026-12-13）

> 任务来源：J3 诊断（`reports/j3-lockfile-pm-mismatch-20261213.md`）+
> F3 审计（`reports/f3-deps-security-20261213.md`）。
> 结论：9 个 workflow 的执行命令已全部统一为 pnpm 口径；根 `package.json`
> scripts 自引用已改为 `pnpm run`；后端子项目补齐 pnpm 锁文件。
> **`package-lock.json`（根仓及后端子项目）仍保留，待主人批准后删除，本次未动。**

## 一、逐文件改动

### 1. `.github/workflows/ci.yml`（主流水线）
- 7 个 job 在 `setup-node` 之前新增 `pnpm/action-setup@v4`
  （`package_json_file: package.json`，版本从根 `packageManager: pnpm@10.32.1` 读取）。
- `cache: 'npm'` → `cache: 'pnpm'`，并补 `cache-dependency-path: pnpm-lock.yaml`
  （原先无此行，setup-node 默认找 package-lock.json）。
- `npm ci --prefer-offline` → `pnpm install --frozen-lockfile`（共 7 处）。
- `npm run lint/format:check/type-check/test:run/build/test:e2e` → `pnpm run ...`。
- `npm audit --audit-level=moderate` → `pnpm audit --audit-level=moderate`
  （security job，`|| true` 保留）。
- node_modules 缓存 key 的 `hashFiles('package-lock.json')` → `hashFiles('pnpm-lock.yaml')`，
  并移除 `~/.npm` 缓存路径（pnpm store 由 setup-node 的 pnpm cache 接管）。
- `test-nested-frontend`（7zi-frontend）job 原已是 pnpm，**未动**（按约束不动 7zi-frontend/）。

### 2. `.github/workflows/backend-ci.yml`
- 7 处新增 pnpm setup；`cache: 'npm'` → `'pnpm'`，`cache-dependency-path` 指向各子项目
  `pnpm-lock.yaml`（含 security-audit 的多行路径）。
- `npm ci --prefer-offline` → `pnpm install --frozen-lockfile`（7 处，含子服务）。
- `npm run lint` → `pnpm run lint`（2 处）。
- `npm audit --omit=dev --audit-level=moderate` → `pnpm audit ...`（3 处；
  `--prefix "$dir"` 改为 pnpm 的 `--dir "$dir"`）。
- 缓存 key 中 `hashFiles('.../package-lock.json')` → `pnpm-lock.yaml`。
- **新增 4 个 pnpm 锁文件**（见下「后端子项目锁文件」）。

### 3. `.github/workflows/tests.yml` / `v191-e2e-tests.yml` / `preview.yml`
- 各 job 补 pnpm setup（2/3/1 处），`cache: 'npm'` → `'pnpm'` +
  `cache-dependency-path: pnpm-lock.yaml`。
- `npm ci` → `pnpm install --frozen-lockfile`，`npm run ...` → `pnpm run ...`。

### 4. `.github/workflows/security.yml` / `security-scan-daily.yml`
- dependency-audit / dependencies job 补 pnpm setup，`cache: 'pnpm'`。
- `npm audit` → `pnpm audit`（含 `--json` 报告与 `--audit-level=high` 的每日扫描）；
  步骤名、summary 文案同步改 pnpm。artifact 名 `npm-audit` / `npm-audit-results`
  保留原名（仅为标识符，改名无收益且可能破坏下游引用）。
- `security.yml` 触发路径新增 `7zi-backend/pnpm-lock.yaml`（保留 `package-lock.json`
  条目，因文件待批准后删除）。

### 5. `.github/workflows/performance-audit.yml`
- `setup-and-build` job 补 pnpm setup，`cache: 'pnpm'` + dependency path，
  `npm ci`/`npm run build` 改 pnpm。
- lighthouse job 只下载 artifact + 全局 `@lhci/cli`，不装项目依赖，
  **未加 pnpm setup**（最小改动；`npm install -g` 改为 `pnpm add -g`）。

### 6. `.github/workflows/version-check.yml`
- 新增 pnpm setup（其 `pnpm add -g semver` 需要 pnpm 在 PATH），
  `npm install -g semver` → `pnpm add -g semver`。

### 7. 根 `package.json` scripts（3 处）
- `build:check`、`build:analyze:check`、`test:all` 内的 `npm run ...` → `pnpm run ...`。

## 二、后端子项目锁文件（本次新增）

backend-ci 覆盖 4 个独立子项目，此前只有 `package-lock.json`、无 `packageManager`、
无 pnpm 锁。若直接把 `npm ci` 改成 `pnpm install --frozen-lockfile` 会必红
（`ERR_PNPM_OUTDATED_LOCKFILE` / 无锁文件）。处理：用本机 pnpm 10.32.1 在各子项目
执行 `pnpm install --lockfile-only --ignore-workspace` 生成锁文件：

| 子项目 | 新增文件 |
| --- | --- |
| `7zi-backend/` | `pnpm-lock.yaml` |
| `workflow-engine/backend/` | `pnpm-lock.yaml` |
| `7zi-backend/workflow-service/` | `pnpm-lock.yaml` |
| `7zi-backend/websocket-service/` | `pnpm-lock.yaml` |

抽样核对关键包版本与原 npm 锁一致（express 4.22.3、jest 29.7.0、uuid 11.1.1 等一致），
无明显漂移。注意：这些子项目不在根 `pnpm-workspace.yaml` 的 `packages:` 内
（该文件无 packages 字段），故 workflow 中以 `working-directory` 逐个安装，与改造前一致。

## 三、校验结果

环境无 `actionlint`，改用 Python yaml + node 复核：

```
$ python3 -c "import yaml,glob; [yaml.safe_load(open(f)) for f in sorted(glob.glob('.github/workflows/*.yml'))]"
OK backend-ci.yml / ci.yml / performance-audit.yml / preview.yml /
   security-scan-daily.yml / security.yml / tests.yml / v191-e2e-tests.yml / version-check.yml
   （9 个全部解析通过，job 列表与改造前一致）

$ node 复核脚本：每个 workflow 检查
  - 无残留执行口径（npm ci / npm run / npm audit / cache: 'npm' 均为 0）
  - performance-audit 的 lighthouse job 与 version-check 除外项已单独说明
    （version-check 已补 pnpm setup；lighthouse job 不安装项目依赖、刻意不加）
```

另：改后 `grep -rn "package-lock.json" .github/workflows/` 仅剩注释与
`security.yml` 触发路径（刻意保留，待删锁批准后一并清理）。

## 四、遗留事项（待主人批准 / 后续）

1. **根 `package-lock.json` 仍待主人批准后删除**（本次按约束未删）。删除时还需同步：
   - `.github/workflows/security.yml` 触发路径里的 `package-lock.json`、
     `7zi-backend/package-lock.json` 两行；
   - 后端 4 个子项目的 `package-lock.json` 与 pnpm 并存期间，本地若用 npm install
     会再次生成漂移锁——建议在 README/.npmrc 明确「仅支持 pnpm」。
2. 后端子项目 `package.json` 未声明 `packageManager`，workflow 的 pnpm setup
   统一读根 `package.json` 的版本（10.32.1）。可选：给子项目补 `packageManager`。
3. `pnpm audit` 的 `--dir` 参数依赖 pnpm ≥ 8（10.32.1 满足）；backend-ci 的
   子服务审计已改用 `--dir`。
4. 本地未跑完整 CI（无 GitHub runner 环境）；建议 push 后观察第一轮
   Backend CI 与主流水线，重点确认 frozen-lockfile 在 4 个后端子项目均通过
   （本地已验锁文件生成，但 CI 冷缓存安装仍是最终验证）。
5. 未改任何 `src/` 源码，未动 `7zi-frontend/`（含其 workflow job）。
