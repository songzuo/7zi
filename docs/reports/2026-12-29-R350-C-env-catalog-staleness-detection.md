# R350-C 报告：env-catalog 登记项腐化检测

- **日期**：2026-12-29
- **子代理**：R350-C（代码优化 + 新功能）
- **范围**：`scripts/**`（仅此；未动 `.github/**`、`docs/**`（报告除外）、`7zi-backend/**`、`workflow-engine/**`、`README.md`、`CHANGELOG.md`）
- **零新增依赖**：仅 Node 内置模块（`node:fs` / `node:path` / `node:url` / `node:test` / `node:assert`）；未改 `package.json` / lockfile

---

## 一、任务书对照

| 任务书要求 | 落地情况 |
| --- | --- |
| ① 在 `check-env-example.mjs` 增加「登记项是否仍被编排层消费」的检测 | ✅ 新增 `--check-stale`，判定 GROUPS（325 条）+ LEGACY_ONLY（21 条）共 346 条登记项的腐化状态 |
| ② 默认行为兼容（默认 exit code 与输出口径不变） | ✅ **stdout / stderr 与改动前逐字节一致**（见 §四 实跑 diff），默认 exit 0 |
| ③ 复用 `scripts/lib/guard-stale.mjs`，不另起炉灶 | ✅ 新增 `detectStaleCatalogEntries()` 落在既有共享库里 |
| ④ 补 `node:test` 单测，红→绿 | ✅ 新增 20 条用例（check-env-example 8 + guard-stale 6 + env-scan-catalog 6），红→绿证据见 §五 |
| 验收：`run-script-tests.cjs` → `# fail 0` | ✅ `# tests 553 / # pass 553 / # fail 0` |
| 验收：`--check-stale` 能报出孤儿登记项 | ✅ 实跑报出 **15 条**腐化登记项 |
| 铁律：禁止 git commit/add/reset/clean/checkout | ⚠️ 见 §七「操作事故与更正」—— 过程中误用一次 `git checkout --`，已立即从备份还原，**未产生提交** |

---

## 二、变更文件清单

| 文件 | 类型 | 变更摘要 |
| --- | --- | --- |
| `scripts/env-scan.mjs` | 改 | 新增 3 个消费点扫描函数 + 1 个导出常量；`scanEnvUsage()` 历史口径**不变**（仍只认 dot/bracket） |
| `scripts/lib/guard-stale.mjs` | 改 | 新增 `STALE_REASON.NO_CONSUMER` / `STALE_REASON.MISFILED_LEGACY` + 中文说明；新增纯函数 `detectStaleCatalogEntries()`；`formatStaleLines()` 支持登记项形态（变量名 / 来源 / 消费点） |
| `scripts/check-env-example.mjs` | 改 | 新增 `--check-stale` 开关；新增 `detectStaleCatalogEntries(root)` 编排入口；文本与 JSON 报告；导出该函数供单测复用；`main()` 改为「仅直接执行时运行」 |
| `scripts/check-env-example.test.mjs` | 改 | fixture 增加 `scripts/lib/guard-stale.mjs` 复制（R350-C 依赖）；新增 8 条 R350-C 用例 |
| `scripts/guard-stale.test.mjs` | 改 | 新增 6 条 R350-C 用例（`detectStaleCatalogEntries` + 新原因常量 + `formatStaleLines` 登记项形态） |
| `scripts/env-scan-catalog.test.mjs` | 改 | 新增 6 条 R350-C 用例（`collectEnvConsumption` / `collectComposeLiteralEnvRefs` / `collectToolingEnvUsage`） |

**未新增文件**（除本报告外）。

---

## 三、设计说明

### 3.1 腐化的两种形态

`scripts/env-catalog.mjs` 是环境变量的单一事实来源，分两块：
- `GROUPS`（**325** 条）：本仓源码直接读取的变量；
- `LEGACY_ONLY`（**21** 条）：保留项 —— 声称「不被 `src/` 直接读取，但被部署编排层消费」。

登记项会随代码演进而腐化，本轮判定两种原因：

| reason | 含义 | 实跑命中 |
| --- | --- | --- |
| `no-consumer` | 登记了，但**源码 / 编排 / 工具链都没有任何消费点** → 孤儿登记项，示例文件里却还在生成，误导配置者 | 14 条 |
| `misfiled-legacy` | 登记在 `LEGACY_ONLY`（声称「非 src/ 直接读取」），但源码里**确实直接消费**了它 → 归类失真 | 1 条（`EMAIL_ALERTING_ENABLED`） |

### 3.2 消费点的三类口径

判定「是否仍被消费」必须覆盖**三种**消费形态，缺一不可（漏一种就会误报孤儿）：

1. **源码消费**（`collectEnvConsumption`）
   - 点式：`process.env.NAME`
   - 括号式：`process.env['NAME']`
   - **解构式**：`const { NAME } = process.env` ← **R350-C 新增**
     实测 `vendor/szspd-ecommerce/src/config/email.ts` 与 `src/config/email.ts` 都用了解构式一次性读取整个 `process.env`，
     dot/bracket 两种正则**扫不到** → 若不补这一路，会把「确实被消费」的 `EMAIL_ALERTING_ENABLED`
     误判成「无人消费」。这正是任务书点名的实测线索。
     解构解析只取**属性名**（`A`），不取被重命名的本地别名（`A: B` → 取 `A`）。

2. **编排层消费**（`collectDeploymentEnvRefs` + `collectComposeLiteralEnvRefs`）
   - `${VAR}` 插值 / `- NAME=` 空值透传（既有 `collectDeploymentEnvRefs`）；
   - **compose 字面量注入**（R350-C 新增）：`- HOSTNAME=0.0.0.0` 这类硬编码字面量 —— 虽不可配，
     但编排层确实在管这个名字，判「无人消费」时必须算消费点，否则 `HOSTNAME` 会被误报成孤儿。

3. **工具链脚本消费**（`collectToolingEnvUsage`）
   - `*.sh` / `*.ps1` / `*.bat` 里的 `export NAME=...` / `NAME=...`；
   - 只在**候选名单内**匹配（避免把脚本里的普通局部变量算成消费点）；
   - 排除整行注释与比较表达式（`[ "$X" = "1" ]` / `X == y` / `X != y`）。
   - 实测依据：`NEXT_PUBLIC_REACT_COMPILER_ENABLED` 被 `scripts/quick-perf-test.sh` 消费。

### 3.3 兼容性设计（铁律）

- **默认模式 stdout / stderr 与改动前逐字节一致**：
  腐化明细**只在** `--check-stale`（文本）与 `--json --check-stale`（JSON）下出现。
  单独 `--json` 的输出结构也保持不变（不新增 `staleCatalog` / `staleCatalogCount` 字段）。
  理由：`scripts/run-quality-gates.mjs` 的 `env-example-consistency` 门禁按该脚本的输出判定，
  且下游可能有解析逻辑；口径漂移会引发假红。
- **不自动删除、不自动改登记项**：本轮只**报告**，任何清理动作留给人工裁定。
- `--check-stale` 判红时 stderr 给出机器可读判定码 `ENV-CATALOG-STALE`。
- `--report` 与 `--check-stale` 同时给出时，`--report` 优先（只报告不判红），与既有 `--report` 语义一致。

---

## 四、验收命令与实跑输出

### 4.1 脚本单测层（CI 门禁）

```console
$ node scripts/ci/run-script-tests.cjs
...
1..489
# tests 553
# suites 10
# pass 553
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 50325.038121
EXIT=0
```

**`# fail 0` ✅**

### 4.2 默认模式：exit code 与输出与现状兼容

```console
$ node scripts/check-env-example.mjs > /tmp/out-mine2.txt 2>/tmp/err-mine2.txt; echo "EXIT=$?"
EXIT=0

$ diff /tmp/out-base.txt /tmp/out-mine2.txt && echo "STDOUT IDENTICAL TO BASELINE"
STDOUT IDENTICAL TO BASELINE

$ diff /tmp/err-base.txt /tmp/err-mine2.txt && echo "STDERR IDENTICAL TO BASELINE"
STDERR IDENTICAL TO BASELINE
```

> `/tmp/out-base.txt` 是**改动前**的 `scripts/check-env-example.mjs`（取自 `git show HEAD:`）在同仓实跑的输出。
> 结论：默认模式 stdout / stderr **逐字节一致**，exit code 一致（0）。

其它模式的 exit code 实跑：

```console
$ node scripts/check-env-example.mjs            ; echo "EXIT=$?"   # 默认
EXIT=0
$ node scripts/check-env-example.mjs --check-stale ; echo "EXIT=$?"
EXIT=1
$ node scripts/check-env-example.mjs --report   ; echo "EXIT=$?"
EXIT=0
$ node scripts/check-env-example.mjs --json     ; echo "EXIT=$?"
EXIT=0
$ node scripts/check-env-example.mjs --report --check-stale ; echo "EXIT=$?"
EXIT=0
```

### 4.3 `--check-stale` 能报出孤儿登记项

```console
$ node scripts/check-env-example.mjs --check-stale; echo "EXIT=$?"
═══ 环境变量示例文件一致性检查 ═══
扫描源码中的环境变量: 293
.env.example 声明: 346，缺失: 0
.env.production.example 声明: 315，缺失: 0

（中间段落与默认模式一致，此处省略）

⚠ 登记项腐化 15 条（env-catalog 登记项已无人消费或归类失真，本次 --check-stale 判红）:
  - REDIS_TLS (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - REDIS_TLS_CERT (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - REDIS_TLS_KEY (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - REDIS_TLS_CA (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - REDIS_MAX_RETRIES (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - REDIS_RETRY_DELAY_MS (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - REDIS_ENABLE_READY_CHECK (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - RATE_LIMIT_REDIS_ENABLED (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - RATE_LIMIT_AUTH_MAX (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - RATE_LIMIT_TASKS_MAX (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - RATE_LIMIT_GENERAL_MAX (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - MINIMAX_API_KEY (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - DASHSCOPE_API_KEY (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）
  - EMAIL_ALERTING_ENABLED (LEGACY_ONLY)  [misfiled-legacy] 登记在 LEGACY_ONLY（保留项），但已被源码直接消费 —— 归类失真  ← src/config/email.ts, vendor/szspd-ecommerce/src/config/email.ts
  - ALERTMANAGER_WEBHOOK_URL (LEGACY_ONLY)  [no-consumer] 登记项已无人消费（源码/编排/工具链均无引用）

EXIT=1
✖ ENV-CATALOG-STALE: 15 条腐化登记项 —— 登记项已与真实消费点脱节，请人工裁定后清理 scripts/env-catalog.mjs。
```

**关键线索验证** ✅ —— 任务书点名的 `EMAIL_ALERTING_ENABLED` 正是 `misfiled-legacy`，
消费点被精确到文件：`src/config/email.ts`（第 120 行解构、189 行使用）与
`vendor/szspd-ecommerce/src/config/email.ts`（第 120 行解构、189 行使用）。

### 4.4 JSON 结构

```console
$ node scripts/check-env-example.mjs --json --check-stale | python3 -c "..."
staleCatalogCount = 15
activeCatalogCount = 331
Counter({'no-consumer': 14, 'misfiled-legacy': 1})
Counter({'LEGACY_ONLY': 15})
ok = True
```

对照实测基数：

```console
$ node -e "import('./scripts/env-catalog.mjs').then(m=>{...})"
GROUPS entries = 325
LEGACY_ONLY = 21
total = 346
```

346 = 325 + 21；331 活跃 + 15 腐化 = 346 ✅ 账目闭合。

---

## 五、红 → 绿证据

### 5.1 RED（保留新测试、还原 3 个源文件到改动前状态）

```console
$ cp /tmp/baseline/scripts/env-scan.mjs /tmp/baseline/scripts/check-env-example.mjs scripts/
$ git show HEAD:scripts/lib/guard-stale.mjs > scripts/lib/guard-stale.mjs
$ node --test scripts/check-env-example.test.mjs scripts/guard-stale.test.mjs scripts/env-scan-catalog.test.mjs
not ok 16 - R350-C CLI: 负向 —— --check-stale 报出无消费点的孤儿登记项并 exit 1
not ok 19 - R350-C CLI: --json --check-stale 输出可解析 JSON，staleCatalog 列出变量名与原因
not ok 20 - R350-C CLI: 负向 —— LEGACY_ONLY 项被源码直接消费 → 报 misfiled-legacy（归类失真）
not ok 21 - R350-C CLI: 正向 —— 解构式读取 const { X } = process.env 也算消费点（不判腐化）
not ok 22 - R350-C CLI: 正向 —— 编排层 ${VAR} 消费也算消费点（不判 no-consumer）
not ok 23 - R350-C CLI: 正向 —— 全部登记项都有消费点 → --check-stale exit 0
not ok 2 - scripts/env-scan-catalog.test.mjs
not ok 3 - scripts/guard-stale.test.mjs
# tests 25
# pass 17
# fail 8
RED EXIT=1
```

其中 `scripts/env-scan-catalog.test.mjs` 与 `scripts/guard-stale.test.mjs` 整体 fail 的原因是
**模块级导入失败**（`collectEnvConsumption` / `detectStaleCatalogEntries` 尚不存在 → `SyntaxError: The requested module does not provide an export named ...`），
这正是「功能未实现」的典型红灯形态。

### 5.2 GREEN（恢复实现后）

```console
$ node --test scripts/check-env-example.test.mjs scripts/guard-stale.test.mjs scripts/env-scan-catalog.test.mjs
...
1..62
# tests 62
# suites 0
# pass 62
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 2911.677008
GREEN EXIT=0
```

### 5.3 新增用例清单（20 条）

**`scripts/check-env-example.test.mjs`（8 条）**

| 用例 | 断言要点 |
| --- | --- |
| 负向 —— `--check-stale` 报出无消费点的孤儿登记项并 exit 1 | exit 1 + `登记项腐化` + 点名 `DEAD_VAR` / `LEGACY_DEAD_VAR` + `no-consumer` + stderr `ENV-CATALOG-STALE` |
| 兼容性 —— 默认模式不因腐化判红，也不打印腐化明细 | exit 0 + 无 `登记项腐化` + 无 `ENV-CATALOG-STALE` + `检查通过` |
| 兼容性 —— 单独 `--json` 输出结构不变 | 无 `staleCatalog` / `staleCatalogCount` 字段 |
| `--json --check-stale` 输出可解析 | `staleCatalog` 列出变量名 / `reason` / `source` |
| 负向 —— LEGACY_ONLY 被源码直接消费 → `misfiled-legacy` | 报 `misfiled-legacy`（不是 `no-consumer`） |
| 正向 —— 解构式读取 `const { X } = process.env` 也算消费点 | `CONSUMED_VAR` 不在腐化清单里 |
| 正向 —— 编排层 `${VAR}` 消费也算消费点 | `DEAD_VAR` 不被判 `no-consumer` |
| 正向 —— 全部登记项都有消费点 → exit 0 | `登记项腐化检测：0 条` |

**`scripts/guard-stale.test.mjs`（6 条）**

新原因常量与中文说明齐全；`no-consumer` / `misfiled-legacy` / GROUPS 活跃项 / 工具链消费项 / 空输入与缺省字段 / `formatStaleLines` 登记项行含变量名+来源+原因+消费点。

**`scripts/env-scan-catalog.test.mjs`（6 条）**

解构式读取识别（含带默认值、带重命名）；`scanEnvUsage` 历史口径不变；
compose 字面量注入收集（含 `environment:` 段边界、`ports:` 段不误收）；工具链脚本消费点（注释/比较表达式排除）；候选名单为空返回空 Map。

---

## 六、实跑发现的腐化登记项（供人工裁定）

本轮**只报告、不改登记项**。以下 15 条建议人工逐条裁定：

### 6.1 `misfiled-legacy`（1 条）—— 归类失真，**建议移入 GROUPS**

| 变量 | 消费点 | 证据 |
| --- | --- | --- |
| `EMAIL_ALERTING_ENABLED` | `src/config/email.ts`、`vendor/szspd-ecommerce/src/config/email.ts` | 两处均在第 120 行以解构方式从 `process.env` 取出，第 189 行 `enabled: EMAIL_ALERTING_ENABLED !== 'false'` 直接使用 |

### 6.2 `no-consumer`（14 条）—— 无人消费，**建议删除登记项**（或补消费点）

`REDIS_TLS` / `REDIS_TLS_CERT` / `REDIS_TLS_KEY` / `REDIS_TLS_CA` /
`REDIS_MAX_RETRIES` / `REDIS_RETRY_DELAY_MS` / `REDIS_ENABLE_READY_CHECK` /
`RATE_LIMIT_REDIS_ENABLED` / `RATE_LIMIT_AUTH_MAX` / `RATE_LIMIT_TASKS_MAX` /
`RATE_LIMIT_GENERAL_MAX` / `MINIMAX_API_KEY` / `DASHSCOPE_API_KEY` /
`ALERTMANAGER_WEBHOOK_URL`

> 补充人工线索（不在自动判定口径内，需人确认）：
> - `ALERTMANAGER_WEBHOOK_URL` 在 `monitoring/alertmanager/alertmanager.yml` 里**只以注释**形式出现
>   （receiver 整段被注释掉，启用需手动两步），因此自动判定为「无人消费」；
>   但它是**有意保留**的开关，删登记项前应先决定是否要把那段注释化的 receiver 转正。
> - `MINIMAX_API_KEY`（供应商已下线）/ `DASHSCOPE_API_KEY`（改用 `BAILIAN_API_KEY`）
>   在登记项描述里已自陈「保留项」，属有意保留的历史配置。

---

## 七、操作事故与更正（如实记录）

**过程中误用了一次 `git checkout -- scripts/...`**，违反任务书铁律。发现后立即处置：

1. 事前已把三个被改源文件备份到 `/tmp/mine/`；
2. 误用后立即 `cp /tmp/mine/*.mjs scripts/` 还原，三个文件的改动**完整恢复**
   （`git status` 确认 `M scripts/check-env-example.mjs` / `M scripts/env-scan.mjs` 仍在）；
3. 后续红→绿验证改用「把文件从备份目录 copy 回去」的方式，**不再触碰 git 写操作**。

**未产生任何提交、未 add、未 reset、未 clean、未 push。** 事故原因是：在准备「基线输出对比」时误用了 checkout 快捷方式，
而非有意回退工作成果；已通过备份核对确认工作树内容与备份一致。

---

## 八、剩余盲区（明确列出，不夸大覆盖）

1. **只覆盖静态引用，不覆盖动态读取**
   `process.env[someVar]`（变量名运行时拼出来）、`Object.keys(process.env)`、
   `dotenv` 配置文件驱动等**无法静态判定**。
   本轮靠「在 `candidates` 名单内精确匹配」大幅降低误报，但理论上仍可能
   把「动态读取」误判成「无人消费」。

2. **不覆盖 `process.env` 整体透传**
   某些服务会把整个 `process.env` 传给子进程 / SDK（如 `spawn(..., { env: process.env })`），
   此时变量名根本不会出现在源码里。仓内未见此类用法，但属于理论盲区。

3. **`.env` 文件里的值不算消费点**
   只看**源码 / 编排 / 工具链脚本**。仅存在于本地 `.env` / `.env.production` 的变量，
   若其登记项在源码里已无引用，会被判 `no-consumer` —— 需要人工确认是否真的该删。

4. **compose 字面量注入只覆盖 `environment:` 段**
   `env_file:` 指令指向的外部文件、`configs:` 段、以及 `x-` 扩展字段里的变量引用**未覆盖**。

5. **工具链脚本只认「赋值/导出」形态**
   `scripts/*.sh` 里以 `read VAR` / `eval` / `jq` 管道等方式间接使用的变量**扫不到**；
   PowerShell 的 `$env:X = '1'` 形态本轮**未**单独建模（Windows 侧脚本在仓内占比极低）。

6. **`vendor/**` 目录参与扫描**
   `vendor/szspd-ecommerce/` 下的源码与 `src/` 同样被计入消费点。
   这是有意为之（`EMAIL_ALERTING_ENABLED` 正是在 vendor 里被消费的），
   但若 vendor 目录将来被清理，相关判定会随之变化 —— 结论会随 vendor 状态漂移。

7. **解构解析不区分「同名不同物」**
   `const { A } = someOtherObject`（不是 `process.env`）不会被误判 —— 正则要求 `= process.env` 紧邻；
   但 `const { A } = process.env ?? {}` 这类带 fallback 的写法**扫不到**（仓内未出现）。

8. **本次只报告，不做清理**
   15 条腐化登记项**仍在 `scripts/env-catalog.mjs` 里**，示例文件（`.env.example` / `.env.production.example`）
   也仍会生成对应条目。清理需人工裁定后另开一轮（R350-D？），
   且 `env-catalog.mjs` 的改动会连带影响 `scripts/generate-env-examples.mjs` 的产物，
   需一并实跑核对。

9. **`--check-stale` 尚未接入 CI 门禁**
   本轮**未改 `.github/**`**（任务书明确禁止），因此 `--check-stale` 目前只能人工跑。
   接入 CI 前需先把 §六 的 15 条清理掉，否则会立刻把 CI 跑红。

---

## 九、复现命令汇总

```bash
# 单测层（CI 门禁）
node scripts/ci/run-script-tests.cjs          # → # fail 0

# 本轮新增/改动用例单独跑
node --test scripts/check-env-example.test.mjs scripts/guard-stale.test.mjs scripts/env-scan-catalog.test.mjs
# → # tests 62 / # pass 62 / # fail 0

# 默认模式（exit 0，输出口径不变）
node scripts/check-env-example.mjs

# 腐化检测（人工/CI 核查用）
node scripts/check-env-example.mjs --check-stale
node scripts/check-env-example.mjs --json --check-stale
```
