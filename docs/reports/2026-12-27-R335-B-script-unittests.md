# R335-B 报告：两个零单测门禁脚本补齐自动化测试

- 任务 ID：R335-B
- 日期：2026-12-27
- 工作副本：`/root/.openclaw/workspace`
- 交付物（新增 2 个测试文件 + 本报告，**未改动任何既有文件**）：
  - `scripts/check-bundle-size.test.mjs`（新增，10 例）
  - `scripts/check-enum-param.test.mjs`（新增，13 例）
  - `docs/reports/2026-12-27-R335-B-script-unittests.md`（本报告）

## 0. 硬约束遵守情况

| 约束 | 落实情况 |
| --- | --- |
| 禁止 git 写操作（add/commit/push/reset/checkout/restore/clean/stash） | **全程未执行任何 git 写命令**，仅用 `git status --short`（只读）取证 |
| 只 edit 精确插入，禁止整文件覆盖既有文件 | 两个测试文件均为**新建**；对 `check-bundle-size.test.mjs` 的 3 处改动均为 `edit` 精确插入（import 增 `after`、新增 FIXTURES 数组与 after 钩子、fixture 注册），未覆盖任何既有行 |
| 绝对不改被测脚本本体 | `scripts/check-bundle-size.mjs`、`scripts/check-enum-param.prototype.mjs` **零改动**（`git status` 未出现这两项） |
| 不删既有测试用例；既有 `*.test.mjs` 一行不动 | 未触碰任何既有测试文件；既有 9 个测试文件重跑 **236 pass / 0 fail**（见 §4） |
| 测试绝不允许触碰真实 `.next/` | 全部 fixture 建在 `fs.mkdtempSync(os.tmpdir())` 临时目录，`spawnSync` 显式 `cwd` 到该临时目录；用例内断言 `!dir.startsWith(REPO_ROOT)` 且 `dir.startsSync(realpath(tmpdir))`；用例结束后 `after()` 钩子清理临时目录 |
| 不得跑全量 tsc / 真实 next build | **未运行** tsc、未运行 next build；只跑 `node --test` 与 `node --check` |
| 阈值不得另写一套数字 | `check-bundle-size.test.mjs` 用正则从被测脚本源码解析 `MAX_ASSET_SIZE` / `MAX_LAZY_CHUNK_SIZE` / `MAX_ENTRYPOINT_SIZE`（`parseThresholds()`），测试文件内无常量数字 |

### 被测脚本的关键实测事实（先读实现再断言）

- `BUILD_DIR = '.next'` 相对 **cwd** 解析，脚本无导出面、`main()` 自跑 → 只能黑盒 fixture + `spawnSync` 断 `status`。
- 脚本源码实测阈值：`MAX_ENTRYPOINT_SIZE = 300000`、`MAX_ASSET_SIZE = 500000`、`MAX_LAZY_CHUNK_SIZE = 2097152`（测试不硬编码，用正则解析）。
- `collectEagerChunks()` 收集 `build-manifest.json` 的 `rootMainFiles`/`pages` + 预渲染 HTML 的 `<script src="…/static/chunks/X">`。
- `main()` 中 `eagerChunks.size === 0` 且 chunks 存在 → 打印 "Chunks exist but no eager chunks were collected …" 并 `process.exit(1)`（R186-A 拒绝放行分支）。
- 懒加载块：`> MAX_LAZY_CHUNK_SIZE` → 阻断；`> MAX_ASSET_SIZE` → 仅 informational（不阻断）。
- `check-enum-param.prototype.mjs` 已导出 `stripCommentsAndStrings` / `analyzeSource` → 直接 import 单测。
- 该原型 `--self-test` 实测 **6/6 PASS，exit 0**；无参实测 **exit 2**。断言里写的就是 `6/6 passed`（若将来原型扩充用例，需同步更新此断言并在报告标注）。
- `analyzeSource` 的一条实现细节（已据此设计断言）：`stripCommentsAndStrings` 会把字符串字面量内容抹成空格，因此 `findings[].text` 是**脱敏后**的代码片段；断言只针对「规则命中/不命中 + severity + param」，不针对被抹掉的字面量文本。

## 1. `scripts/check-bundle-size.test.mjs` — 用例清单（10 例，负向 5 条）

| # | 用例名 | 类型 | 断言要点 | 实测 exit |
| --- | --- | --- | --- | --- |
| 1 | 阈值常量从被测脚本源码解析成功（不硬编码第二套数字） | 正向 | `MAX_ASSET_SIZE > 0`；`MAX_LAZY_CHUNK_SIZE > MAX_ASSET_SIZE`；`MAX_ENTRYPOINT_SIZE > 0` | —（纯断言） |
| 2 | 正向：急加载 chunk 小于阈值 → exit 0 | 正向 | `status === 0`；输出含 `All bundle size checks passed` 与 chunk 名 | **0** |
| 3 | 负向：急加载 chunk 超过 `MAX_ASSET_SIZE` → exit 1 且输出定位到该 chunk 文件名 | **负向** | `status === 1`；输出含 `main-over.js` 与 `exceeds` | **1** |
| 4 | 负向：懒加载 chunk 超过 `MAX_LAZY_CHUNK_SIZE` → exit 1 | **负向** | `status === 1`；输出含 `lazy-huge.js` 与 `Some bundles exceed size limits` | **1** |
| 5 | 分支：懒加载 chunk 介于 `MAX_ASSET_SIZE` 与 `MAX_LAZY_CHUNK_SIZE` 之间 → exit 0 且仅 informational 提示 | 分支 | `status === 0`；输出含 `informational` 与 `lazy-mid.js`；仍含 `All bundle size checks passed` | **0** |
| 6 | 分支：`.next/static/chunks` 不存在 → exit 0（无构建产物放行） | 分支 | `status === 0`；输出含 `No chunks found` | **0** |
| 7 | 负向（关键）：chunks 存在但收集不到任何急加载 chunk（build-manifest 缺失）→ exit 1 拒绝放行 | **负向（关键）** | `status === 1`；输出含 `no eager chunks were collected` | **1** |
| 8 | 负向：build-manifest.json 损坏 → 同样收集不到 eager chunk → exit 1 | **负向** | `status === 1`；输出含 `no eager chunks were collected` | **1** |
| 9 | 负向：服务端产物超过 `MAX_ENTRYPOINT_SIZE` → exit 1 | **负向** | `status === 1`；输出含 `page.js` 与 `exceeds` | **1** |
| 10 | 分支：预渲染 HTML 的 `<script src>` 引用也会被认作急加载 chunk | 分支 | `status === 0`；输出含 `eager entries` | **0** |

负向用例共 **5 条**（#3 #4 #7 #8 #9），其中 #7 是任务书点名的「关键负向」。

## 2. `scripts/check-enum-param.test.mjs` — 用例清单（13 例，负向 3 条）

| # | 用例名 | 类型 | 断言要点 | 实测 exit |
| --- | --- | --- | --- | --- |
| 1 | `stripCommentsAndStrings` 抹掉行注释内容（保留换行与行数） | 正向 | 输出不含 `secret comment`；保留 `const a = 1;` / `const b = 2;`；行数不变 | —（纯函数） |
| 2 | `stripCommentsAndStrings` 抹掉块注释内容 | 正向 | 输出不含 `secret words`；保留两侧代码 | — |
| 3 | `stripCommentsAndStrings` 抹掉字符串字面量内容（保留引号） | 正向 | 输出不含 `super secret value`；仍含 `"`；保留 `const b = 2;` | — |
| 4 | `stripCommentsAndStrings` 抹掉模板字符串字面量内容但保留 `${}` 插值 | 正向 | 输出不含 `tpl secret`；仍含 `${value}` | — |
| 5 | `analyzeSource`：无守卫的 `as 'a'\|'b'` 强转 → ENUM-Q01 | **负向** | findings 长度 1；rule 以 `ENUM-Q01` 开头；param === `export` | — |
| 6 | `analyzeSource`：`split(',').map(x => x as Enum)` → ENUM-Q02（优先级高于 Q01） | **负向** | findings 长度 1；rule 以 `ENUM-Q02` 开头；非 Q01；param === `severity` | — |
| 7 | `analyzeSource`：同一窗口内 Q02 与 Q01 同时可判时仍取 Q02 | **负向** | findings[0].rule 以 `ENUM-Q02` 开头 | — |
| 8 | `analyzeSource`：有 `includes` 守卫 → 空 findings | 正向 | `deepEqual(findings, [])` | — |
| 9 | `analyzeSource`：注释里的强转 → 空 findings | 正向 | `deepEqual(findings, [])` | — |
| 10 | `analyzeSource`：`ORDER BY ${...}` 无守卫 → ENUM-Q05 且 severity = error | **负向** | 命中 `ENUM-Q05`；severity === `error`；param === `(order-by)` | — |
| 11 | `analyzeSource`：`ORDER BY ${...}` 但存在守卫 → 不命中 | 正向 | `deepEqual(findings, [])` | — |
| 12 | CLI：无参运行 → exit 2 并打印用法 | **负向（CLI 契约）** | `status === 2`；输出含 `--self-test` | **2** |
| 13 | CLI：`--self-test` → exit 0 且输出含当前 self-test 通过数 `6/6 passed` | 正向 | `status === 0`；输出匹配 `self-test: 6/6 passed`；输出不含 `FAIL` | **0** |

负向用例共 **3 条**（#5 #6 #7 #10 属"规则命中"负向语义，#12 属 CLI 非零退出；其中 #12 明确断言了非零退出码，#5/#6/#7/#10 是命中型负向断言）。

## 3. 验收命令实测

```bash
cd /root/.openclaw/workspace
node --check scripts/check-bundle-size.test.mjs && node --check scripts/check-enum-param.test.mjs
# → exit 0（语法合法）

node --test scripts/check-bundle-size.test.mjs scripts/check-enum-param.test.mjs
# → tests 23 / pass 23 / fail 0   (exit 0)
```

逐文件用例数：`check-bundle-size.test.mjs` = **10**，`check-enum-param.test.mjs` = **13**，合计 **23 例**（要求 ≥ 12 ✅）。
两个文件均 **≥ 1 条负向用例且断言了非零退出码**（bundle-size 5 条全断 `status === 1`；enum-param CLI 无参断 `status === 2`）。

单文件运行结果（`--test-reporter=spec`）摘要：

```
✔ 阈值常量从被测脚本源码解析成功（不硬编码第二套数字）
✔ 正向：急加载 chunk 小于阈值 → exit 0
✔ 负向：急加载 chunk 超过 MAX_ASSET_SIZE → exit 1 且输出定位到该 chunk 文件名
✔ 负向：懒加载 chunk 超过 MAX_LAZY_CHUNK_SIZE → exit 1
✔ 分支：懒加载 chunk 介于 MAX_ASSET_SIZE 与 MAX_LAZY_CHUNK_SIZE 之间 → exit 0 且仅 informational 提示
✔ 分支：.next/static/chunks 不存在 → exit 0（无构建产物放行）
✔ 负向（关键）：chunks 存在但收集不到任何急加载 chunk（build-manifest 缺失）→ exit 1 拒绝放行
✔ 负向：build-manifest.json 损坏 → 同样收集不到 eager chunk → exit 1
✔ 负向：服务端产物超过 MAX_ENTRYPOINT_SIZE → exit 1
✔ 分支：预渲染 HTML 的 <script src> 引用也会被认作急加载 chunk
ℹ pass 10  ℹ fail 0
```

```
✔ stripCommentsAndStrings 抹掉行注释内容（保留换行与行数）
✔ stripCommentsAndStrings 抹掉块注释内容
✔ stripCommentsAndStrings 抹掉字符串字面量内容（保留引号）
✔ stripCommentsAndStrings 抹掉模板字符串字面量内容但保留 ${} 插值
✔ analyzeSource：无守卫的 as 'a'|'b' 强转 → ENUM-Q01
✔ analyzeSource：split(',').map(x => x as Enum) → ENUM-Q02（优先级高于 Q01）
✔ analyzeSource：同一窗口内 Q02 与 Q01 同时可判时仍取 Q02
✔ analyzeSource：有 includes 守卫 → 空 findings
✔ analyzeSource：注释里的强转 → 空 findings
✔ analyzeSource：ORDER BY ${...} 无守卫 → ENUM-Q05 且 severity = error
✔ analyzeSource：ORDER BY ${...} 但存在守卫 → 不命中
✔ CLI：无参运行 → exit 2 并打印用法
✔ CLI：--self-test → exit 0 且输出含当前 self-test 通过数 6/6 passed
ℹ pass 13  ℹ fail 0
```

## 4. 既有测试不回归

```bash
node --test scripts/audit-api-test-coverage.test.mjs scripts/openapi-lint.test.mjs \
  scripts/generate-openapi-paths.test.mjs scripts/strip-standalone-env.test.mjs \
  scripts/type-check-tests.test.mjs scripts/check-env-example.test.mjs \
  scripts/check-i18n-keys.test.mjs scripts/check-numeric-parse.test.mjs \
  scripts/check-image-loading.test.mjs
# → tests 236 / pass 236 / fail 0   (exit 0)
```

## 5. 真实 `.next/` 未被测试改动的证据

| 指标 | 测试前 | 测试后 | 结论 |
| --- | --- | --- | --- |
| `.next` 目录 mtime | `1797239744` | `1797239744` | **未变** |
| `.next` 下文件总数 | `11702` | `11702` | **未变** |
| `.next` 中 2026-12-27 00:18 之后被修改的文件数 | — | `0` | **零改动** |
| `git status --short .next` 输出行数 | — | `0` | **无版本库可见变更** |

补充证据：所有 fixture 均在 `/tmp/r335b-bundlesize-*` 下（用例 `after()` 钩子自动清理，实测跑完 `/tmp/r335b-bundlesize-*` 数量为 `0`）；测试全程未对仓库根目录下的 `.next` 执行任何写操作。

## 6. 备注与后续建议

1. **`--self-test` 数字耦合**：`check-enum-param.test.mjs` 断言 `6/6 passed`。这是原型内联 fixture 的当前值（实测确认）。若后续给原型扩充自测用例，**必须同步更新这条断言**（否则会红）。建议届时改为「解析 `self-test: N/N passed` 且 N>0 且无 FAIL」的宽松断言。
2. **`check-bundle-size.mjs` 无导出面**：目前只能黑盒 spawn 测。若将来愿意给该脚本加 `export { main, collectEagerChunks, MAX_ASSET_SIZE }`（本次**未改**，属被测脚本本体），可把阈值解析改为直接 import，测试可读性更好。本次按约束采用源码正则解析，已满足"阈值随脚本变化"的硬要求。
3. **未覆盖的分支（有意）**：`walkDirectory` 读目录失败（权限类）、`checkFile` 读不到文件（`Could not read … treating as failure`）这两条分支依赖真实 IO 故障，制造成本高且不稳定，本次未纳入自动化测试。
4. **门禁注册表**：`scripts/ci/gate-registry-check.cjs` 未包含这两个新测试文件（本次为 R335-B，未获授权改注册表/CI 配置）。若希望 CI 跑这两个新单测，需要在后续任务里把 `node --test scripts/check-bundle-size.test.mjs scripts/check-enum-param.test.mjs` 接入 CI 并同步注册表。
