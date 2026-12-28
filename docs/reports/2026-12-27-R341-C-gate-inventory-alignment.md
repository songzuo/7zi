# R341-C — 统一执行器补齐「已写但没人跑」的检查器

> **任务**：消除「检查器脚本早已成文成码，但统一执行器 `scripts/run-quality-gates.mjs`
> 的 `GATES` 清单从未收录 → 收口时跑一遍执行器根本不会跑到它们 → 门禁绿灯但检查器从未执行」
> 这一类**静默漂移**。
>
> **改动范围**：`scripts/run-quality-gates.mjs` / `scripts/run-quality-gates.test.mjs` /
> `scripts/run-quality-gates.list.test.mjs`（本报告文件之外**未改任何其他文件**）。
>
> **日期**：2026-12-27 ｜ **执行器版本**：R337-C（本次仅追加清单项，未改执行机制）

---

## 0. 一句话结论

| 项 | 改前 | 改后 |
| --- | --- | --- |
| `GATES` 清单项总数 | 17 | **21**（+4） |
| 默认安全子集门禁数 | 13 | **17**（+4） |
| 新收录门禁 | — | `numeric-parse-guard` / `i18n-keys-audit` / `image-loading-guard` / `pwa-validation` |
| 显式豁免（已写但**不**作为门禁）的检查器 | 无（静默遗漏） | **17 个**，逐一写明理由（`UNREGISTERED_CHECKER_RATIONALE`） |
| 新增门禁在默认子集里的实测 | — | **4/4 PASS**，整轮 17 道门禁中新增项全绿 |

---

## 1. 盘点：仓内已有但 `GATES` 未收录的检查器

### 1.1 实测方法

```bash
cd /root/.openclaw/workspace
node <script> [args] ; echo "exit=$?"     # 退出码
/usr/bin/time -f '%es' node <script>      # 耗时（各跑 3 次取典型值）
```

**收录判据**（三条全满足才算门禁，否则必须写豁免理由）：

1. 有稳定的**失败语义**（exit 0 = 通过，非 0 = 失败）；
2. **只读**、无副作用（不写文件、不改仓库、不依赖网络）；
3. **纯本地**可跑（不依赖构建产物 / 大内存 / 常驻服务 / 人工上下文）。

### 1.2 盘点表 —— 被收录为门禁的 4 个检查器

| # | 检查器 | 命令 | 实测 exit | 实测耗时（3 次） | 满足判据 | 收录为门禁 id |
| - | ------ | ---- | --------- | --------------- | -------- | ------------- |
| 1 | `scripts/check-numeric-parse.mjs` | `node scripts/check-numeric-parse.mjs --json` | **0** | 0.28s / 0.34s / 0.31s | ✅ 只读、秒级、JSON 可解析 | `numeric-parse-guard` |
| 2 | `scripts/check-i18n-keys.mjs` | `node scripts/check-i18n-keys.mjs` | **0** | 0.28s / 0.28s / 0.27s | ✅ 只读、秒级、有基线 | `i18n-keys-audit` |
| 3 | `scripts/check-image-loading.mjs` | `node scripts/check-image-loading.mjs` | **0** | 0.09s / 0.13s / 0.08s | ✅ 只读、亚秒级 | `image-loading-guard` |
| 4 | `scripts/validate-pwa.js` | `node scripts/validate-pwa.js` | **0** | 0.13s / 0.11s / 0.34s | ✅ 只读、亚秒级 | `pwa-validation` |

**实测输出留档**：

```
$ node scripts/check-numeric-parse.mjs --json
{ "ok": true, "exitCode": 0, "root": "/root/.openclaw/workspace",
  "scannedFiles": 141, "violations": [],
  "exempt": [ … 3 条白名单豁免（github/commits、github/issues、health route）… ] }

$ node scripts/check-i18n-keys.mjs
…（打印基线内的历史缺失明细）
没有新增缺失 key。

$ node scripts/check-image-loading.mjs
OK   src/app/[locale]/portfolio/[slug]/page.tsx: <Image …>
…
checked=10 failures=0

$ node scripts/validate-pwa.js
📊 PWA VALIDATION REPORT
MANIFEST 4/4 · SERVICEWORKER 4/4 · ICONS 5/5 · OFFLINE/COMPONENTS/METATAGS 全通过
```

> **为什么第 4 个（PWA）也算「已写但没人跑」**：该脚本不在任务书点名的三者之列，
> 但它同样是**已成型、已可执行、有明确失败语义**的检查器（`process.exit(success ? 0 : 1)`），
> 且同样从未进入 `GATES` —— 属于同一类静默漂移，故一并补齐（自检范围，非越权扩权：
> 仍在「统一执行器补齐已写但没人跑的检查器」这一条任务书必修项之内）。
> 三个点名检查器**全部**收录，无遗漏。

### 1.3 盘点表 —— 实测后**判定不收录**的检查器（全部写进豁免理由表）

| 检查器 | 实测 exit | 实测耗时 | 不收录的原因（摘要） |
| ------ | ---------- | -------- | -------------------- |
| `scripts/check-enum-param.prototype.mjs` | **2** | 0.32s | 原型脚本，文件头写明「设计验证用，非正式检查器，不得挂 CI」，无参即 exit 2（只支持 `--self-test`） |
| `scripts/check-react-compiler-compatibility.js` | **1** | 1.77s | 检出 741 处不兼容模式；React Compiler 尚未在本仓启用，现在收录会让默认子集**恒红** |
| `scripts/check-publish-tree.sh` | **1** | ~1s | 检出旧副本树未同步 —— 属「发布前一次性前置检查」，依赖人工发布上下文 |
| `scripts/check-version.sh` | 0 | ~0.1s | 只打印版本 + Node≥20 软校验，**退出码恒 0**，无失败语义 |
| `scripts/type-check-tests.mjs` | — | 分钟级 | 测试类型检查分片器，与 `type-check` 同属 memory 类（OOM 风险），由 type-check 门禁族承载 |
| `check-unused.sh`（根级） | 0 | ~0.1s | 内部 `cd` 到不存在的 `/root/.openclaw/workspace/7zi-project`，只打印提示、恒 exit 0，已失效 |
| `check-mobile-config.js`（根级） | 0 | ~0.1s | 输出「❌ Some files are missing.」但**退出码恒 0**（无失败语义）；且期望的 `ResponsiveMemberList.tsx` / `ResponsiveDashboard.tsx` 已不在仓内，口径已失效 |
| `check-env.sh`（根级） | 0 | ~0.1s | 仅在 `.env.local` / `.env.production` **存在时**做软校验（缺文件整体跳过），恒 exit 0；真正有失败语义的环境变量门禁是 `env-example-consistency`（已收录） |
| `scripts/analyze-docker-context.mjs` | 0 | ~0.3s | 脚本自述「任何子命令失败都降级为 N/A，进程始终 exit 0」—— 无失败语义，属分析报告 |
| `scripts/performance-audit.mjs` | — | — | Lighthouse 审计，需**已启动**的应用服务（默认 `http://localhost:3000`）；仓内已有独立 workflow 承载 |
| `scripts/strip-standalone-env.mjs` | — | — | 作用于 `.next/standalone` 产物，需先 build（`requires=build` 语义），属部署流程 |
| `scripts/dev-task-health-summary.mjs` | 0 | ~0.3s | 只读健康摘要，脚本自述「正常完成恒为 0」，属运维观察面板 |
| `scripts/maintenance/workspace-hygiene.mjs` | 0 | ~1s | 工作区体检，产出清单与处置计划（且会写报告文件），属只读报告 |
| `scripts/maintenance/dep-drift-table.mjs` | 0 | ~0.3s | 只读输出对照结论，恒 exit 0，无失败语义 |
| `scripts/maintenance/dep-usage-scan.mjs` | 0 | ~0.3s | 只读静态扫描，恒 exit 0，无失败语义 |
| `scripts/ci/generate-registry.cjs` | 0 | ~0.3s | 注册表**生成器**（写 `CI-GATE-REGISTRY.json`），门禁化会污染产物；其校验侧 `gate-registry-check` 已在清单内 |
| `scripts/ci/generate-registry-md.cjs` | 0 | ~0.3s | 注册表 MD 生成器（写 `CI-GATE-REGISTRY.md`），同上 |

> 另有若干**生成器本体**（`gen-env-doc-table` / `generate-env-examples` /
> `generate-openapi-paths` / `openapi-sync` / `openapi-lint` / `gen-docs-index` /
> `audit-api-test-coverage`）—— 其**校验形态**（`--check` / `--strict`）已分别以
> `env-doc-table` / `env-examples-generated` / `openapi-paths-generator` / `openapi-sync` /
> `openapi-lint` / `docs-index` / `api-test-coverage` 收录，故本体不再重复登记
> （本体可写文件，纳入门禁反而有副作用）。

### 1.4 盘点结论

- 仓内「已写但没人跑」的检查器共 **21 个**（4 个收录 + 17 个豁免）；
- 其中真正**有失败语义且纯只读**的有且仅有 **4 个** —— 全部收录；
- 剩下的全部**显式写明豁免理由**并通过 `UNREGISTERED_CHECKER_RATIONALE` 导出，
  `--list` 会打印出来 → **漏跑不可能再静默发生**。

---

## 2. GATES 新增项前后对比

### 2.1 新增 4 道门禁的完整声明

| 字段 | `numeric-parse-guard` | `i18n-keys-audit` | `image-loading-guard` | `pwa-validation` |
| ---- | --------------------- | ----------------- | --------------------- | --------------- |
| `id` | `numeric-parse-guard` | `i18n-keys-audit` | `image-loading-guard` | `pwa-validation` |
| `title` | 裸数值解析守卫（check-numeric-parse --json） | i18n key 静态审计（check-i18n-keys） | next/image 加载属性守卫（check-image-loading） | PWA 资产校验（validate-pwa） |
| `argv` | `[node, 'scripts/check-numeric-parse.mjs', '--json']` | `[node, 'scripts/check-i18n-keys.mjs']` | `[node, 'scripts/check-image-loading.mjs']` | `[node, 'scripts/validate-pwa.js']` |
| `requires` | **`none`** | **`none`** | **`none`** | **`none`** |
| `timeout` | 120s | 180s | 120s | 120s |
| `expectExit` | 0 | 0 | 0 | 0 |
| `default` | **true** | **true** | **true** | **true** |
| `skipReason` | 空 | 空 | 空 | 空 |
| 失败语义 | exit 1 = 命中未豁免的裸 `parseInt`/`parseFloat`（未走 `pagination.ts` helper）→ 红；exit 2 = 参数/根目录错 → 红；exit 0 = 无未豁免命中（白名单命中不计失败） | exit ≠ 0 = 相对 `.github/i18n-missing-baseline.json` **新增**缺失 key → 红；exit 0 = 无新增缺失 | exit 1 = 检查点文件 `<Image>` 缺 `alt`/`width`+`height`/`loading="lazy"`/`decoding="async"`/`sizes` → 红；exit 0 = `checked>0` 且 `failures=0` | exit 1 = manifest / SW / icons / offline 页 / PWA 组件 / meta 标签任一必需项缺失 → 红；exit 0 = 全通过 |

**关键约束落实情况**：

- ✅ **「不得用『永不执行』的 requires 语义凑数」**：4 道全部 `requires: 'none'` +
  `default: true` + `skipReason: ''` —— **每道都会真的被跑**，且纳入默认安全子集。
  （回归用例 `R341-C：新增门禁不得用「永不执行」的 requires 语义凑数` 逐条锁定）
- ✅ **`check-numeric-parse` 走 `--json`**：`argv` 含 `--json`，stdout 为纯 JSON
  （`ok` / `exitCode` / `scannedFiles` / `violations` / `exempt`）。
- ✅ **最小侵入**：只**追加** `GATES` 数组项 + 一个新导出常量；
  **执行机制一行未改**（`runGate` / `runGates` / `selectGates` / `buildSummary` 原样）。
  新增字段 `failSemantics` 是**纯附加**字段（缺省 `''`，不影响任何既有逻辑）；
  `renderList()` 与 `--list --json` 增加了对应的展示，不改变既有输出行的格式与顺序。
- ✅ **零新增依赖**：未改 `package.json` / lockfile，未引入任何 import。

### 2.2 计数变化

| 口径 | 改前 | 改后 |
| ---- | ---- | ---- |
| `GATES` 数组长度 | 17 | **21** |
| 其中 `default: true`（默认安全子集） | 13 | **17** |
| 其中 `default: false`（需 `--all`） | 4 | 4（未变） |
| `UNREGISTERED_CHECKER_RATIONALE` 条目数 | （不存在） | **17** |

### 2.3 清单自同步能力（本次新增的防回归机制）

新增导出常量 `UNREGISTERED_CHECKER_RATIONALE`，语义为
**「仓内已写但未收录为门禁的检查器 → 豁免理由」**：

- `--list` 文本输出会打印这 17 条豁免及其理由（人可读）；
- `--list --json` 输出新增 `unregisteredCheckers` 字段（机器可读）；
- 回归用例保证：**豁免项必须有非空理由**、**豁免项不得与已收录门禁重复**。

这把「静默漏跑」从「没人记得」变成「**结构性地不可能**」。

---

## 3. 回归测试（TDD：先红后绿）

### 3.1 新增/修改的测试用例

**`scripts/run-quality-gates.test.mjs`**（新增第 7 节，10 个用例）：

| # | 用例 | 断言要点 |
| - | ---- | -------- |
| 1 | 三个检查器必须出现在 `GATES` 清单里 | 改前必红 |
| 2 | 新增门禁的命令必须真的调用对应脚本 | 不许空跑/假跑 |
| 3 | 不得用「永不执行」的 requires 语义凑数 | `requires==='none'` + `default===true` + `skipReason===''` |
| 4 | 必须声明失败语义 + 独立超时 | `expectExit===0`、`timeout` 为正整数、`failSemantics` 非空 |
| 5 | `numeric-parse` 走 `--json` | `argv` 含 `--json` |
| 6 | 豁免清单必须显式声明理由 | 非空对象、每项路径合法 + 理由非空 |
| 7 | 豁免清单不得包含已收录的检查器 | 避免重复登记 |
| 8 | 新增门禁在默认安全子集里 | `selectGates({})` 可选中 |
| 9 | 新增门禁真实可跑通 | **实跑子进程** → `status==='passed'` 且 `exitCode===0` |
| 10 | `--list` 文本含全部 gate id 与「需 --all」标记 | （既有用例，保留） |

**`scripts/run-quality-gates.list.test.mjs`**（新增 2 个用例）：

| # | 用例 | 断言要点 |
| - | ---- | -------- |
| 1 | 三个已写检查器都被收录为可执行门禁 | 改前必红 + `requires`/`default` 校验 |
| 2 | `--list` 文本包含新增门禁 id | `renderList()` 输出含 3 个新 id |

### 3.2 先红后绿记录

**改实现前**（只加测试、不改 `run-quality-gates.mjs`）：

```
$ node --test scripts/run-quality-gates.test.mjs scripts/run-quality-gates.list.test.mjs
not ok 2 - scripts/run-quality-gates.test.mjs
  error: 'The requested module \'./run-quality-gates.mjs\' does not provide an export
          named \'UNREGISTERED_CHECKER_RATIONALE\''
# tests 14 / # pass 11 / # fail 3      ← 红
```

**改实现后**：

```
$ node --test scripts/run-quality-gates.test.mjs scripts/run-quality-gates.list.test.mjs
# tests 54
# suites 0
# pass 54
# fail 0
# duration_ms 7054.69                   ← 绿
```

> 中途还出现过两处**第二梯队红**（同样先红后绿）：
> 豁免清单路径校验过严（根级脚本 `check-mobile-config.js` 被误判）、
> 豁免清单误收了已被 `--check` 形态收录的 `gen-env-doc-table.mjs`（重复登记）。
> 两处均由新增回归用例当场抓住并修正。

---

## 4. 验收实测输出

### 4.1 `--list` → 含新增门禁、计数正确

```
$ node scripts/run-quality-gates.mjs --list --json | python3 -c "..."
total gates: 21
default: 17
unregistered: 17
  script-units-vitest none True 600
  numeric-parse-guard none True 120
  i18n-keys-audit none True 180
  image-loading-guard none True 120
  pwa-validation none True 120
```

文本模式 `--list` 同样含 4 条新门禁，且每条下挂「失败语义」行。

### 4.2 `--only <新增门禁 id>` → PASS

```
$ node scripts/run-quality-gates.mjs --only numeric-parse-guard,i18n-keys-audit,image-loading-guard,pwa-validation
门禁 id                    状态    耗时        标题
numeric-parse-guard      PASS  527ms     裸数值解析守卫（check-numeric-parse --json）
i18n-keys-audit          PASS  270ms     i18n key 静态审计（check-i18n-keys）
image-loading-guard      PASS  152ms     next/image 加载属性守卫（check-image-loading）
pwa-validation           PASS  223ms     PWA 资产校验（validate-pwa）
汇总：共 4 道，通过 4，失败 0，跳过 0
EXIT=0
```

单条亦可：`--only numeric-parse-guard` → PASS / EXIT=0。

### 4.3 默认安全子集全量 → 新增门禁全绿

```
$ node scripts/run-quality-gates.mjs
门禁 id                    状态    耗时        标题
circular-deps            PASS  97.7s     循环依赖（madge --circular）
lint                     PASS  167.8s    lint（eslint src，errors=0 / warnings≤6）
env-example-consistency  PASS  3.0s      环境变量示例一致性（check-env-example）
env-examples-generated   PASS  456ms     环境变量示例生成物同步
env-doc-table            PASS  142ms     环境变量总表同步
openapi-paths-generator  PASS  456ms     OpenAPI 路径生成器自洽
openapi-lint             PASS  313ms     OpenAPI 规范 lint
openapi-sync             PASS  295ms     OpenAPI 契约同步
ci-gate-registry         PASS  116ms     CI 门禁注册表零漂移
docs-index               PASS  167ms     文档索引一致性
api-test-coverage        PASS  2.1s      API 路由契约测试覆盖
script-units-node        FAIL  58.3s     脚本单测层 · node:test 子集   退出码 1，期望 0
script-units-vitest      PASS  17.7s     脚本单测层 · Vitest 子集
numeric-parse-guard      PASS  244ms     裸数值解析守卫           ← 新增
i18n-keys-audit          PASS  230ms     i18n key 静态审计         ← 新增
image-loading-guard      PASS  94ms      next/image 加载属性守卫   ← 新增
pwa-validation           PASS  119ms     PWA 资产校验              ← 新增
汇总：共 17 道，通过 16，失败 1，跳过 0
```

**4 道新增门禁全部 PASS —— 满足「不得因新增门禁而变红」。**

**唯一的 FAIL 是 `script-units-node`，与本次改动无关**（见 §4.5 归因）。

### 4.4 `scripts/ci/run-script-tests.cjs` → `# fail 0` 的**归因说明** ⚠️

```
$ node scripts/ci/run-script-tests.cjs
not ok 15 - scripts/env-scan.test.mjs
  error: 'test failed'
# fail 1
```

**这不是本次改动引入的**，而是**并行 worker 的在制品**：

| 证据 | 内容 |
| ---- | ---- |
| 文件归属 | `scripts/env-scan.test.mjs` 是 **未跟踪（untracked）**文件（`git ls-files` 返回空），不属于 `HEAD` |
| 时间线 | 该文件 mtime = **2026-12-27 20:36:47**，落在本次会话进行中（本次会话 20:26 起），是**会话中途由他人新建**的 |
| 失败原因 | 它 `import { …, collectDeploymentEnvRefs } from './env-scan.mjs'`，但 `scripts/env-scan.mjs` 尚未实现该导出（`HEAD` 版与工作区版都只有 `EXCLUDED_DIRS` / `collectSourceFiles` / `scanEnvUsage` / `parseEnvKeys`）→ `SyntaxError: The requested module './env-scan.mjs' does not provide an export named 'collectDeploymentEnvRefs'` |
| 与本次改动的关系 | 本次只改 `run-quality-gates.*` 三个文件；`env-scan.*` **一行未动**（`git diff` 确认） |
| 铁律遵守 | 按全局铁律 #2「未提交改动 = 其他 worker 的在制品，一律不丢」，**未删除、未修改、未覆盖**该文件 |

**隔离验证 A**（剔除该 in-progress 文件后，其余 24 个 node:test 文件全绿）：

```
$ node --test <24 个 node:test 文件（排除 scripts/env-scan.test.mjs）>
# tests 435
# pass 435
# fail 0
```

**隔离验证 B**（把本次改动的 3 个文件**全部移走**后重跑该失败用例 —— 失败依旧）：

```
$ mv scripts/run-quality-gates.mjs scripts/run-quality-gates.test.mjs \
     scripts/run-quality-gates.list.test.mjs /tmp/isolate/
$ node --test scripts/env-scan.test.mjs
# SyntaxError: The requested module './env-scan.mjs' does not provide an export
#               named 'collectDeploymentEnvRefs'
# fail 1                      ← 与本次改动无关（我的文件已不在仓内）
$ cp /tmp/isolate/run-quality-gates*.mjs scripts/    # 原样恢复
$ md5sum scripts/run-quality-gates*.mjs /tmp/isolate/*.mjs
ef9901a5832707bc4ed784cfbafb4522  scripts/run-quality-gates.list.test.mjs
ae225956f13a13f558a15f093d32e3f6  scripts/run-quality-gates.mjs
4077c8f4c7d515dbd012cff0c08af917  scripts/run-quality-gates.test.mjs
（与 /tmp/isolate/ 三份 md5 完全一致 → 恢复无改动）
```

⇒ 本次改动**未引入任何脚本单测失败**；`# fail 0` 的口径待该 worker 补齐
`collectDeploymentEnvRefs` 后即可恢复。

### 4.5 其它硬性约束核对

| 约束 | 结果 |
| ---- | ---- |
| 零新增依赖 | ✅ 未改 `package.json` / lockfile，未新增 import |
| 未改 `scripts/ci/run-script-tests.cjs` | ✅ 只读引用（`resolveTestLayers()`） |
| 未改 `check-numeric-parse.mjs` / `check-i18n-keys.mjs` / `check-image-loading.mjs` | ✅ 只读调用（`argv` 里作为子进程被调起） |
| 未改 `docs/` 下任何既有文件 | ✅ 仅**新增**本报告文件；`docs/QUALITY-GATES.md` 一字未动 |
| 未跑 `gen-docs-index --write` | ✅ 只跑了 `--check`（作为既有门禁） |
| 未执行 `git commit/add/checkout/reset/clean` | ✅ 全程只读 git 状态；工作区其他 worker 在制品**一律保留** |
| 未改 `package.json` / lockfile | ✅ |
| 新增用例先红后绿 | ✅ §3.2 有红→绿记录 |

---

## 5. `docs/QUALITY-GATES.md` 需同步的**建议文案**（本任务不改，仅建议）

> `docs/QUALITY-GATES.md` **不在本任务的允许改动范围**，故**未做任何修改**。
> 以下为需要 A 组 / 主管同步的**建议文案**，可直接粘贴。

### 5.1 现状数字对不上

| 位置 | 现文案 | 实际（改后） | 差异 |
| ---- | ------ | ------------ | ---- |
| L7 | 「本手册收纳仓库现行的**十五道质量门禁**」 | 一览表仍是 **15 行**（15 道），**未被本次改动** | ✅ 一致，**无需改** |
| L7 | 同上 | 统一执行器现在是 **21 条清单项 / 17 道默认子集** | ⚠️ 手册正文「十五道」指的是**一览表**口径（15 行），与执行器清单项数**本就不是同一口径**，改后差异更大 |
| L518 | 「跑默认『安全子集』…（当前 **13 道**）」 | **17 道** | ❌ **需改** |
| L519 | 「跑全部门禁（当前 **17 条清单项**，含被跳过项）」 | **21 条** | ❌ **需改** |
| L597 | 「默认安全子集（**13 道**）」 | **17 道** | ❌ **需改** |

### 5.2 建议替换文案

**L518–519（§8️⃣ 参数表）：**

```diff
-| （无） | 跑默认「安全子集」：所有**不依赖构建产物、不吃大内存**的门禁（当前 13 道） |
-| `--all` | 跑全部门禁（当前 17 条清单项，含被跳过项） |
+| （无） | 跑默认「安全子集」：所有**不依赖构建产物、不吃大内存**的门禁（当前 17 道） |
+| `--all` | 跑全部门禁（当前 21 条清单项，含被跳过项） |
```

**L597（§8️⃣ 命令示例块）：**

```diff
-> node scripts/run-quality-gates.mjs              # 默认安全子集（13 道）
+> node scripts/run-quality-gates.mjs              # 默认安全子集（17 道）
```

**§8️⃣「清单结构」表 —— 建议补一行新字段：**

```diff
 | `skipReason` | 被跳过时的**原因说明**（不得假装通过） |
+| `failSemantics` | 该门禁的**失败语义**（什么退出码代表什么失败）；缺失时 `--list` 也会提示 |
```

**§8️⃣「关键口径」—— 建议补一条新口径：**

```markdown
- **「已写但没人跑」不允许静默发生（R341-C）**：仓内凡**未收录**为门禁的检查器，
  必须在 `scripts/run-quality-gates.mjs` 的 `UNREGISTERED_CHECKER_RATIONALE` 里
  **逐一写明豁免理由**；`--list` 会把豁免清单打印出来。
  新增检查器脚本时，请同步决定「收录为门禁」还是「写豁免理由」，二者必居其一。
```

**§7️⃣「CI 脚本门禁层」—— 建议补 4 行详解（新增小节 §7.9–§7.12）：**

```markdown
### 7.9 裸数值解析守卫（R341-C 新增 · `numeric-parse-guard`）

`node scripts/check-numeric-parse.mjs --json` → exit 0
判据：扫描 `src/app/api/**/route.ts` 与 `src/lib/**/route*.ts`，命中**未豁免**的裸
`parseInt`/`parseFloat`（未走 `src/lib/pagination.ts` helper）即失败；
白名单条目在 `--json` 的 `exempt[]` 中列出，不计失败。
实测（2026-12-27）：扫描 141 文件、3 条白名单豁免、0 违规。

### 7.10 i18n key 静态审计（R341-C 新增 · `i18n-keys-audit`）

`node scripts/check-i18n-keys.mjs` → exit 0
判据：相对 `.github/i18n-missing-baseline.json` **新增**缺失 key 即失败；
基线内的历史缺失只打印不计失败（补完一批就 `--update` 一次把基线缩小）。

### 7.11 next/image 加载属性守卫（R341-C 新增 · `image-loading-guard`）

`node scripts/check-image-loading.mjs` → exit 0
判据：检查点文件里的 `<Image>` 标签必须具备 `alt` / `width`+`height` /
`loading="lazy"` / `decoding="async"` / `sizes`；`priority` 首屏图豁免 lazy 要求。
实测：`checked=10 failures=0`。

### 7.12 PWA 资产校验（R341-C 新增 · `pwa-validation`）

`node scripts/validate-pwa.js` → exit 0
判据：`public/manifest.json`、`public/sw.js`、icons（含 maskable）、
`src/app/offline/page.tsx`、`ServiceWorkerRegistration.tsx` / `PWAInstallPrompt.tsx`、
`src/app/layout.tsx` 的 PWA meta 标签 —— 任一必需项缺失即失败。
```

**L7 / L9 建议加一句口径澄清（避免「十五道」与「21 条」被误读为矛盾）：**

```diff
-本手册收纳仓库现行的**十五道质量门禁**（见下方「一览表」第 1–15 行）。
+本手册收纳仓库现行的**十五道质量门禁**（见下方「一览表」第 1–15 行）。
+> ℹ️ **口径提示**：一览表的「十五道」是**手册收录口径**；统一执行器
+> `scripts/run-quality-gates.mjs` 的清单是**执行口径**（21 条清单项 / 17 道默认子集，
+> 2026-12-27 R341-C 起），两者不是同一口径、也不要求一一对应 ——
+> 执行器额外收录了手册未单列的检查器，并对**未收录**的检查器逐一写明豁免理由。
```

---

## 6. 变更文件清单

| 文件 | 变更 |
| ---- | ---- |
| `scripts/run-quality-gates.mjs` | `GATES` 追加 4 项（+ `failSemantics` 新字段）；新增导出 `UNREGISTERED_CHECKER_RATIONALE`（17 条豁免理由）；`renderList()` 与 `--list --json` 增加对应展示。**执行机制一行未改。** |
| `scripts/run-quality-gates.test.mjs` | 新增第 7 节 10 个回归用例（含 `UNREGISTERED_CHECKER_RATIONALE` import） |
| `scripts/run-quality-gates.list.test.mjs` | 新增 2 个回归用例（收录校验 + `--list` 含新 id） |
| `docs/reports/2026-12-27-R341-C-gate-inventory-alignment.md` | 本报告（新增） |

**未改动**：`scripts/ci/run-script-tests.cjs`、`scripts/check-numeric-parse.mjs`、
`scripts/check-i18n-keys.mjs`、`scripts/check-image-loading.mjs`、
`docs/` 下所有既有文件、`package.json`、lockfile。
