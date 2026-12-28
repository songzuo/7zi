# R334-B 交付报告 —— 剩余两个门禁脚本的单测补齐

- **任务 ID**：R334-B（`DEV_TASKS_20261226_2213_R334.md` §2）
- **日期**：2026-12-26
- **工作副本**：`/root/.openclaw/workspace`
- **交付物**：
  - `scripts/strip-standalone-env.test.mjs`（新建，6 例）
  - `scripts/type-check-tests.test.mjs`（新建，7 例）
  - 本报告
- **被测脚本本体改动**：**零**。两个被测脚本一行未改（见 §4「导出面改动」）。

---

## 1. 交付摘要

| 文件 | 用例数 | 负向用例数 | 结果 |
| --- | --- | --- | --- |
| `scripts/strip-standalone-env.test.mjs` | 6 | 2 | 全绿 |
| `scripts/type-check-tests.test.mjs` | 7 | 4 | 全绿 |
| **合计** | **13** | **6** | **13 pass / 0 fail** |

两个文件均满足任务书「≥4 例 / ≥1 负向」的硬性下限。

---

## 2. 用例清单（逐文件）

### 2.1 `scripts/strip-standalone-env.test.mjs`（6 例）

| # | 用例名 | 类别 | 断言要点 |
| --- | --- | --- | --- |
| 1 | CLI: 正向 —— 敏感文件（env 副本/密钥/凭据/DB）被删，.env.example 等模板保留 | 正向 | `.env` / `.env.production` / `.env.secrets` / `server.pem` / `priv.key` / `credentials.json` / `app.db` 全部被删；`.env.example` / `.env.production.example` / `package.json` 全部保留；stdout 含 `removed N entries` |
| 2 | CLI: 正向 —— 污染目录（backups/docs/vendor）被删，node_modules/public/server.js/package.json 保留 | 正向 | 三个污染目录被删；`node_modules` / `public` / `server.js` / `package.json` 保留；stdout 含 `dir  .next/standalone/backups` |
| 3 | CLI: 负向 —— 嵌套子目录中的 .env 与 *.db 副本也必须被删（防漏删） | **负向** | `pkg/nested/.env` 与 `7zi-frontend/data/feedback.db` 必须被删；同目录 `keep.js` 必须保留 |
| 4 | CLI: 负向 —— 形似敏感但安全的文件（env.ts/.envrc/env.production.json）不得被误删 | **负向** | `env.ts` / `.envrc` / `env.production.json` / `app.db.backup` 一个都不能删（防过度清理）；stdout 含 `already clean` |
| 5 | CLI: 分支 —— 不存在 .next/standalone 时 exit 0 并提示 nothing to do | 分支 | exit 0；stdout 匹配 `no .next/standalone (nothing to do)` |
| 6 | CLI: 分支 —— 清理完成后再次运行 exit 0 且提示 already clean（幂等） | 分支 | 首次 `removed N entries`，二次 `already clean (nothing to do)`；`server.js` 始终保留 |

### 2.2 `scripts/type-check-tests.test.mjs`（7 例）

| # | 用例名 | 类别 | 断言要点 |
| --- | --- | --- | --- |
| 1 | CLI: 正向 —— --list 列出分片且 exit 0（不执行 tsc、不落盘 .tsc-shards） | 正向 | exit 0；stdout 含 `共 2 个测试文件，2 个一级分片`、`src/lib (1 文件)`、`src/other (1 文件)`；`.tsc-shards` 与 `reports` 均不存在 |
| 2 | CLI: 正向 —— --only \<dir\> 只处理指定分片（其他分片的类型错误被排除在外） | 正向 | `--only src/lib --list` → exit 0、只有 1 个分片、stdout **不含** `src/other` |
| 3 | CLI: 正向 —— --check 在无类型错误的最小 fixture 上 exit 0 并写 summary.json | 正向 | exit 0；`类型错误总数: 0`；`summary.json` 中 `totalErrors=0` / `fail=0` / `checkMode=true` / `results[0].status==='pass'` |
| 4 | CLI: 负向 —— --check 遇到类型错误必须 exit 1，报告定位到出错文件（不得放行） | **负向** | exit 1；`类型错误总数: 1`；stdout 定位到 `src/other/bad.test.ts`；`summary.fail=1`、`results[0].status==='fail'`、`errorFiles` 含 `bad.test.ts` |
| 5 | CLI: 负向 —— --only 缺少目录参数 → exit 2 | **负向** | exit 2；stderr 匹配 `--only 需要一个目录参数` |
| 6 | CLI: 负向 —— --only 指向不含测试文件的目录 → exit 2 并说明未匹配 | **负向** | exit 2；stderr 匹配 `--only src/nope 没有匹配到任何测试文件` |
| 7 | CLI: 负向 —— 未知参数 → exit 2 并提示未知参数名 | **负向** | exit 2；stderr 匹配 `未知参数: --bogus` |

---

## 3. 负向用例说明（为什么这 6 条是「本应报错却放行」的场景）

### 3.1 strip-standalone-env 的两条负向

- **用例 3（漏删）**：脚本有一段「深层 env/db 副本」的递归栈扫描（源码注释标明是 R192 为修 `7zi-frontend/data/feedback.db` 嵌套 DB 漏删而加的）。若该递归被误删/被 `JUNK_DIRS` 顶层白名单逻辑吞掉，`pkg/nested/.env` 与嵌套 `*.db` 会**残留在产物里 → 生产凭据泄漏**。这条用例直接盯住该安全边界。
- **用例 4（过度清理）**：若 `isSensitiveFile()` 的正则被改宽（例如把 `.env` 前缀匹配写成 `env` 开头全匹配、或把 `*.db` 写成 `*.db*`），`env.ts` / `.envrc` / `env.production.json` / `app.db.backup` 这些**运行时需要的文件会被误删 → 产物不可用**。这条用例守住「不过度清理」的另一半。

### 3.2 type-check-tests 的四条负向

- **用例 4（核心红线）**：门禁脚本的整个存在意义就是「有类型错误时 `--check` 必须 exit 1」。若 exit 码逻辑写反（`return 1` 写成 `return 0`）或 `summary.totalErrors` 统计漏算，门禁会**放行带类型错误的测试代码**。用最小 fixture（1 个 `.ts` 文件）跑真实 `tsc`，断言 exit 1 + 报告能定位到出错文件。
- **用例 5/6/7（参数错误 → exit 2）**：CI 里 `--only` 拼错（漏值、目录写错、参数名写错）会落到「静默不检查任何东西」的分支，等价于**门禁空转放行**。脚本约定参数错误 = exit 2，这三条把 exit 2 语义钉死。

---

## 4. 导出面改动

**零改动。** 两个被测脚本一行未改：

| 被测脚本 | 现有导出面 | 本轮是否改动 |
| --- | --- | --- |
| `scripts/strip-standalone-env.mjs` | **无任何 `export`**（纯 CLI 脚本，模块级直接执行） | ❌ 未改 |
| `scripts/type-check-tests.mjs` | **无任何 `export`**（纯 CLI 脚本，`main().then(...)` 直接执行） | ❌ 未改 |

之所以不需要重构出「可注入 root 的纯函数导出」，原因如下（均已实测验证）：

1. **`strip-standalone-env.mjs` 的 root 来源是 `process.cwd()`**：
   ```js
   const root = process.cwd()
   const standaloneDir = path.join(root, '.next', 'standalone')
   ```
   它只读 `cwd/.next/standalone` 且只删该目录内的条目。测试用 `fs.mkdtempSync` 造临时目录当 `cwd`，即可让脚本在**临时 fixture** 上跑，**真实 `.next/standalone` 零接触**（已核对：真实 `.next/standalone` 内容在测试前后完全未变，且仓库内无 `.tsc-shards` 残留）。
   → 无需注入 root，直接用 `cwd` 隔离即可。

2. **`type-check-tests.mjs` 的 root 来源是脚本自身位置**：
   ```js
   const ROOT = path.resolve(__dirname, '..')
   ```
   把脚本**原样复制**到 `<tmp>/scripts/` 下，`ROOT` 就自动变成 `<tmp>`（这与仓内既有 `scripts/check-env-example.test.mjs` 的隔离手法完全一致）。脚本只 `import` node 内置模块（`node:child_process` / `node:fs` / `node:path` / `node:url`），**无仓内依赖**，因此无需复制其它文件。

   唯一外部依赖是 `ROOT/node_modules/typescript/bin/tsc`（用于确认 typescript 存在）与 `ROOT/tsconfig.json`（分片 tsconfig 通过 `extends: '../tsconfig.json'` 继承）。fixture 里用 **symlink** 指向真实 `node_modules/typescript`（保证 `tsc` 真实可执行），并造最小 `tsconfig.json` + 最小 `vitest/globals.d.ts` / `@testing-library/jest-dom/index.d.ts` 桩。

**CLI 行为**：两个脚本的 CLI 行为完全未变（本来就未改一行），无需回归比对。

---

## 5. 隔离性与 OOM 防护

### 5.1 临时目录 fixture

两个测试文件全部用 `fs.mkdtempSync(path.join(os.tmpdir(), ...))`：

- `strip-standalone-env.test.mjs` → 前缀 `r334b-strip-` / `r334b-strip-empty-`
- `type-check-tests.test.mjs` → 前缀 `r334b-tctests-`

每个用例都在 `finally` 里 `fs.rmSync(root, { recursive: true, force: true })` 清理。

### 5.2 绝不触碰真实 `.next/standalone`

`strip-standalone-env.mjs` 是通过 `execFileSync(..., { cwd: <tmp> })` 跑的，脚本的 `process.cwd()` = tmp，`standaloneDir` = `<tmp>/.next/standalone`。
**真实 `/root/.openclaw/workspace/.next/standalone` 全程零读写。**

### 5.3 不跑全量 tsc（OOM 防护）

- 绝不跑真实仓库的 `tsc -p tsconfig.test.json --noEmit`。
- 每个 fixture 只有 **1–2 个 `.ts` 文件**，`tsconfig.json` 极简（`target ES2020` / `module esnext` / `moduleResolution bundler` / `strict` / `noEmit` / `skipLibCheck`）。
- 每个用例都显式传 `--timeout 60`（单分片超时 60s），远小于默认 600s。
- `--list` 类用例完全不启动 `tsc` 子进程。
- 实测单次 tsc 分片耗时 **~2–3s**（整文件 `node --test` 13 例总耗时 **6.7s**），远低于任何 OOM 阈值。
- `--heap` 未覆盖，走脚本默认 3072MB（相对真实仓库全量 tsc 已属极小上限）。

---

## 6. 自验输出（原文）

### 6.1 新测试全绿

```
$ node --test scripts/strip-standalone-env.test.mjs scripts/type-check-tests.test.mjs
ok 1 - CLI: 正向 —— 敏感文件（env 副本/密钥/凭据/DB）被删，.env.example 等模板保留
ok 2 - CLI: 正向 —— 污染目录（backups/docs/vendor）被删，node_modules/public/server.js/package.json 保留
ok 3 - CLI: 负向 —— 嵌套子目录中的 .env 与 *.db 副本也必须被删（防漏删）
ok 4 - CLI: 负向 —— 形似敏感但安全的文件（env.ts/.envrc/env.production.json）不得被误删
ok 5 - CLI: 分支 —— 不存在 .next/standalone 时 exit 0 并提示 nothing to do
ok 6 - CLI: 分支 —— 清理完成后再次运行 exit 0 且提示 already clean（幂等）
ok 7 - CLI: 正向 —— --list 列出分片且 exit 0（不执行 tsc、不落盘 .tsc-shards）
ok 8 - CLI: 正向 —— --only <dir> 只处理指定分片（其他分片的类型错误被排除在外）
ok 9 - CLI: 正向 —— --check 在无类型错误的最小 fixture 上 exit 0 并写 summary.json
ok 10 - CLI: 负向 —— --check 遇到类型错误必须 exit 1，报告定位到出错文件（不得放行）
ok 11 - CLI: 负向 —— --only 缺少目录参数 → exit 2
ok 12 - CLI: 负向 —— --only 指向不含测试文件的目录 → exit 2 并说明未匹配
ok 13 - CLI: 负向 —— 未知参数 → exit 2 并提示未知参数名
1..13
# tests 13
# suites 0
# pass 13
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 6743.091454
```

**13 pass / 0 fail。**

### 6.2 既有门禁单测回归

```
$ node --test scripts/audit-api-test-coverage.test.mjs scripts/openapi-sync.test.mjs \
         scripts/gen-docs-index.test.mjs scripts/openapi-lint.test.mjs \
         scripts/check-i18n-keys.test.mjs scripts/check-env-example.test.mjs \
         scripts/check-numeric-parse.test.mjs scripts/check-image-loading.test.mjs
not ok 194 - R332-C: RULES 常量覆盖 R1–R6 六条规则且各有说明
not ok 210 - R332-C: summarize 对 R1–R6 六条规则都给出判定（零违规也必须有键）
not ok 211 - R332-C: formatHuman / formatJson 输出含六条规则判定与违规明细
not ok 212 - R332-C: CLI 合法样本 → exit 0，--json 可解析且 R1–R6 均有判定
1..226
# tests 226
# suites 0
# pass 222
# fail 4
# cancelled 0
# skipped 0
# todo 0
# duration_ms 62625.891627
```

**226 例：222 pass / 4 fail。**

> ⚠️ **关于这 4 条红灯的责任归属（与 R334-B 无关）**
>
> 4 条全部落在 **`scripts/openapi-lint.test.mjs`**（既有的 R332-C 用例），根因是**并行任务 R334-A 已在本工作副本落地 R7 规则**：
> `scripts/openapi-lint.mjs` 的 `RULES` 常量现在含 `R7`（`scripts/openapi-lint.mjs:48`），而 R332-C 的旧断言仍写死 `['R1'..'R6']`。
>
> 失败详情（原文）：
> ```
> not ok 1 - R332-C: RULES 常量覆盖 R1–R6 六条规则且各有说明
>   error: |-
>     Expected values to be strictly deep-equal:
>     + actual - expected
>       [
>         'R1','R2','R3','R4','R5','R6',
>     +   'R7'
>       ]
> ```
> 这正是 R334-A 任务书「R1–R6 语义一字不改 + 新增 R7」与 R332-C 旧断言之间的**预期中间态**；按任务书分工，`scripts/openapi-lint.test.mjs` 属 **R334-A 的地盘**（R334-A 需「扩充该文件、既有 23 例一条不删」并把断言从 R1–R6 更新到 R1–R7）。
>
> **本任务（R334-B）未触碰 `scripts/openapi-lint.mjs` 与 `scripts/openapi-lint.test.mjs` 任何一行**（`git diff --stat` 对这两个文件为空输出），因此这 4 条红灯与本任务无关，也**不是回归**——它在 R334-A 落地前后都存在（落地前是 R334-A 未交付，落地后是旧断言待 R334-A 同步更新）。
>
> 与本任务相关的 6 个文件（`audit-api-test-coverage` / `openapi-sync` / `gen-docs-index` / `check-i18n-keys` / `check-env-example` / `check-numeric-parse` / `check-image-loading`）**全部 pass，零回归**。

### 6.3 语法检查

```
$ node --check scripts/strip-standalone-env.test.mjs
OK (exit 0)

$ node --check scripts/type-check-tests.test.mjs
OK (exit 0)
```

### 6.4 ESLint

```
$ npx eslint scripts --ext .mjs,.js --max-warnings=0

Oops! Something went wrong! :(
ESLint: 9.39.5
You are linting "scripts", but all of the files matching the glob pattern "scripts" are ignored.
...
EXIT=2
```

→ 仓内 `eslint.config.mjs` 的 global ignores 里含 `'scripts/**'`（第 ~120 行，与 `tests/**`、`7zi-frontend/**`、`vendor/**` 等同列），**eslint 根本未覆盖 `scripts/` 目录**。这与任务书「**若** eslint 覆盖 scripts/」的前提不符，故该命令不适用。

补一条强制纳入 lint 的等价校验：

```
$ npx eslint scripts/strip-standalone-env.test.mjs scripts/type-check-tests.test.mjs --no-ignore --max-warnings=0
EXIT=0
```

→ **0 error / 0 warning**，两个新文件在 ESLint 9 + eslint-config-next 规则集下完全干净。

---

## 7. 副作用核查

- 仓库内**无** `.tsc-shards/` 残留（脚本用完即删，fixture 目录亦在 finally 中整体删除）。
- 真实 `/root/.openclaw/workspace/.next/standalone` 内容**测试前后完全未变**（只读核对，测试从不以真实仓库为 cwd 跑 strip 脚本）。
- 真实 `reports/type-check-shards/` 未被创建（所有 `--out` 均指向 fixture 内路径；`--list` 用例不落盘）。
- `git status` 确认本任务新增文件仅 2 个：
  - `?? scripts/strip-standalone-env.test.mjs`
  - `?? scripts/type-check-tests.test.mjs`
  以及本报告 `?? docs/reports/2026-12-26-R334-B-remaining-script-unittests.md`
- 未执行任何 `git add/commit/push/reset/checkout/clean/stash`。
- 未修改 `scripts/generate-openapi-paths.mjs`、`scripts/openapi-lint.mjs`、`scripts/audit-api-test-coverage.*`、`docs/api/openapi.yaml`、`docs/OPENAPI-GOVERNANCE.md`、`.github/**`、`src/**`、`7zi-frontend/**`、`docs/INDEX.md`、`CHANGELOG.md`。
- 未删改任何既有测试用例（既有 4 个 `check-*.test.mjs` 一行未动；`audit-api-test-coverage.test.mjs` / `openapi-sync.test.mjs` / `gen-docs-index.test.mjs` / `openapi-lint.test.mjs` / `generate-openapi-paths.test.mjs` / `dev-task-health-summary.test.mjs` / `env-scan-catalog.test.mjs` / `gen-env-doc-table.test.mjs` 亦未触碰）。

---

## 8. 结论

两个仍零单测的门禁脚本 `scripts/strip-standalone-env.mjs` 与 `scripts/type-check-tests.mjs` 现已具备自动化测试覆盖，共 **13 条用例**（其中 **6 条负向**），全部通过（13 pass / 0 fail，总耗时 6.7s）。测试全程使用 `fs.mkdtempSync` 临时目录 fixture，真实 `.next/standalone` 与真实 `tsconfig` 零接触，未触发全量 tsc（单分片 tsc ~2–3s），被测脚本本体零改动、导出面零变化。既有门禁单测除 `scripts/openapi-lint.test.mjs` 的 4 条 R332-C 旧断言（R334-A 落地 R7 后的待同步中间态，归属 R334-A）外全部保持绿灯，无回归。
