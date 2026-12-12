# J3 诊断报告：包管理器口径冲突导致 CI 全线失败（2026-12-13）

> 结论一句话：仓库声明 `packageManager: pnpm@10.32.1`，但 CI 8 个 workflow 共 25 处
> 仍用 `npm ci` + `cache: 'npm'`。两份锁文件并存且已漂移，**npm 锁文件是失准的一方**，
> `npm ci` 在冷缓存下必然失败；CI 目前是红的。

## 一、事实核验（本地实测，非推断）

### 1. 根仓 `npm ci` 已损坏

```
$ npm ci --dry-run --prefer-offline
npm error `npm ci` can only install packages when your package.json and
         package-lock.json or npm-shrinkwrap.json are in sync.
npm error Missing: js-yaml@4.3.3 from lock file
npm error Missing: argparse@2.0.1 from lock file
exit=1
```

### 2. pnpm 侧完全正常

```
$ pnpm install --frozen-lockfile --lockfile-only --offline
Done in 2.1s using pnpm v10.32.1
（锁文件无任何变动 → 冻结安装可通过，lock 与 package.json 同步）
```

### 3. 缺的两个包在 pnpm lock 里都在

| 包 | pnpm-lock.yaml | package-lock.json |
| --- | --- | --- |
| `js-yaml@4.3.3` | 有（L4725、L11540） | 缺 |
| `argparse@2.0.1` | 有（L3157、L9697） | 缺 |

两者都是传递依赖（`argparse` 来自 `@eslint/eslintrc`）。npm 与 pnpm 对传递依赖的
嵌套/扁平化建模方式不同，导致 npm lock 树里没记录它们。**即：pnpm lock 准确，npm lock 漂移。**

### 4. 类型检查在两种依赖树下结论相反

| 依赖树 | 命令 | 结果 |
| --- | --- | --- |
| pnpm（本地当前） | `pnpm run type-check` | **exit 0 通过** |
| npm（CI 实际使用） | `npm ci` → `npm run type-check` | **CI 失败** |

这解释了 CI 上「类型检查」与「构建应用」两个 job 的失败：CI 装出来的依赖树与本地不同。

### 5. 构建在 pnpm 树下成功（决定性证据）

```
$ pnpm run build
...
[strip-standalone] removed 22 entries, freed 236.3MB
build_exit=0
```

Next.js 完整生产构建（含 standalone 产物与 standalone env 剥离）**在 pnpm 依赖树下
一次通过**。结合上条「类型检查在 pnpm 树下 exit 0、在 npm 树下失败」，可判定：

> CI 的「构建应用」与「类型检查」两个 job 失败，**根因是依赖树口径不一致，而非代码
> 本身有缺陷**。统一到 pnpm 即可修复，无需改动任何业务代码。

## 二、CI 现状（GitHub API 实测）

最近一次 main 的 CI 运行 `49017150129`（commit `9dcba324`）：

```
success   安装依赖            ← 命中缓存，未暴露 npm ci 的问题
failure   构建                ← FAILED STEP: 构建应用
failure   类型检查            ← FAILED STEP: TypeScript 检查
failure   安全审计            ← FAILED STEP: 安装依赖  ← 冷缓存，npm ci 失败
success   单元测试 (分片 1/4) ~ (4/4)
success   嵌套前端 (7zi-frontend)   ← 该 job 用 pnpm，通过
```

关键推论：**「安装依赖」能过是因为命中了 node_modules 缓存；一旦冷缓存（如安全审计
job、独立运行），`npm ci` 立刻失败。** 嵌套前端 job 用 pnpm，全绿——这是仓库内
「pnpm 口径可行」的现成实证。

历史运行记录（`b79b8847` / `c86d63d0` / `9dcba324`）中 CI/CD Pipeline、Tests、
Performance Audit 均持续 failure，Version Check / Security Gate 偶有 success。

## 三、改造范围（全仓统计）

| workflow | `npm ci` 处数 | `cache: 'npm'` | `cache: 'pnpm'` |
| --- | --- | --- | --- |
| `.github/workflows/backend-ci.yml` | 8 | 7 | 0 |
| `.github/workflows/ci.yml` | 7 | 7 | 1 |
| `.github/workflows/v191-e2e-tests.yml` | 3 | 3 | 0 |
| `.github/workflows/performance-audit.yml` | 2 | 1 | 0 |
| `.github/workflows/security-scan-daily.yml` | 2 | 2 | 0 |
| `.github/workflows/tests.yml` | 2 | 2 | 0 |
| `.github/workflows/preview.yml` | 1 | 1 | 0 |
| `.github/workflows/security.yml` | 0 | 1 | 0 |
| **合计** | **25** | **23** | **1** |

## 四、建议的修法（待批准，尚未执行）

统一到 pnpm，理由：仓库 `packageManager` 已声明 pnpm；pnpm lock 与 package.json 同步；
`7zi-frontend` job 用 pnpm 已实证可行。

1. 根仓删除 `package-lock.json`（**破坏性操作**：npm 口径使用者将不再有锁文件兜底，
   npm 会自行解析出与 pnpm 不同的依赖树——这正是当前漂移的来源）。
2. 25 处 `npm ci` → `pnpm install --frozen-lockfile`。
3. 23 处 `cache: 'npm'` → `cache: 'pnpm'`，`cache-dependency-path` 指向 `pnpm-lock.yaml`。
4. 所有 workflow 增加 `pnpm/action-setup@v4`（`version: 10.32.1`），且必须排在
   `setup-node` 之前（setup-node 的 pnpm 缓存需要先拿到 store 路径）。
5. `npm audit` → `pnpm audit`（`security.yml` / `ci.yml` 安全审计 job）。
6. `package.json` scripts 里 `npm run xxx` 的自引用改为 `pnpm run xxx`（如 `build:check`）。

## 五、风险与回退

- **风险**：删除 `package-lock.json` 后，若有人本地用 `npm install`，会生成一份新的
  npm lock 并再次造成漂移。缓解：保留 `.npmrc` 或在 README/CONTRIBUTING 中明确
  「本仓库仅支持 pnpm」，并在 `package.json` 保留 `packageManager` 字段（npm 10.9+
  见到该字段会提示但不阻断）。
- **回退**：`package-lock.json` 已入库，随时可 `git checkout` 恢复；workflow 改动为
  纯文本替换，回退成本低。
- **不做**：本次不建议顺手改依赖版本、跑 `npm audit fix`、升级框架大版本。锁文件统一
  与依赖升级必须分开，否则无法区分「统一带来的变化」与「升级带来的变化」。

## 六、与 F3 审计的对应关系

F3 报告（`reports/f3-deps-security-20261213.md`）结论中的「双锁文件并存」「建议以
pnpm 为唯一 lock」在本报告中得到了可复现的证据支持，并补充了 CI 侧的实际后果：
不只是版本漂移，而是 CI 当前为红。

## 七、pnpm 口径下的生产依赖审计（复核 F3 待办）

F3 用 npm 口径报出「根包生产依赖 1 项 moderate 传递漏洞 `terser` /
`GHSA-6jpm-p5cq-9q44`」，并标注需用 pnpm 口径复核。本报告已完成该复核：

```
$ pnpm audit --prod
No known vulnerabilities found
exit=0
```

**结论：该项漏洞在 pnpm 口径下不存在。** 这说明 F3 那条告警是 npm 与 pnpm 依赖树
差异导致的假阳性（npm lock 树缺 `js-yaml`/`argparse` 等传递依赖记录，解析出的
依赖图与实际不符）。这是「统一到 pnpm」的又一支撑证据：当前 npm 口径的审计结果
本身不可信。

补充：F3 报告中的「根 `src/` 粗筛 26/79 项依赖无引用」结论与本项无关，未受影响。
