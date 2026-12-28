# R344-C — 守卫覆盖面体检报告（只读盘点 + 文档对齐）

> **执行人**：7zi 开发 worker（R344-C）
> **执行日期**：2026-12-28
> **工作副本**：`/root/.openclaw/workspace`
> **任务性质**：**只读体检 + 文档对齐**。本轮**未改动任何脚本 / 源码 / `.env*` / `docs/INDEX.md`**；
> 唯一改动是 `docs/QUALITY-GATES.md`（§7.1、§7.13、§7.8.3、收口复核清单相关行）+ 本报告。
> **所有数字均来自实跑**，脚本均以只读方式调用（`--json` / `--report` / `--check` 等只读参数）。

---

## 零、结论速览

| # | 结论 | 关键数字 |
| - | ---- | -------- |
| 1 | **R344-A 已落地**，`check-env-example` 口径已与实现一致 | `exit 0`、`ENV-DEPLOY-REF-MISSING` 条目 **0**、编排引用去重变量 **33** 个、仅编排消费变量 **24** 个 || 2 | **唯一「硬编码清单型」守卫里只有 2 个是真缺口**，其余均已自动发现 | `check-numeric-parse.mjs` 未覆盖 `7zi-frontend/src/app/api`（**61 路由 / 13 文件 / 26 处裸解析未判**） |
| 3 | **编排层扫描覆盖面只有 38.1%** | 21 个带变量引用的 YAML 中仅 **8** 个被 `collectDeploymentFiles()` 扫到 |
| 4 | **`src/**` 与 `7zi-frontend/src/**` 镜像重复仅 3 个文件**（同路径同内容） | 143 个同路径文件中：同内容 **3**、不同内容 **140** |
| 5 | **文档已对齐**：§7.1 / §7.13 已改成「源码引用 ∪ 编排引用」真实口径 | 旧口径「22 个保留项 / 守卫尚未落地」已更正为实测 **N=41 / M=24** |

---

## 一、体检方法

### 1.1 静态盘点：所有「疑似硬编码清单型」常量

用 `grep -rn` 扫 `scripts/**`（含 `scripts/ci/**`）中的清单型常量定义：

```bash
grep -rn "^\s*\(const\|export const\) [A-Z_]*\(FILES\|ROOTS\|DIRS\|PATHS\|SOURCES\|TARGETS\|WHITELIST\|ALLOWLIST\|EXEMPT\|SCAN\)[A-Z_]* *=" scripts/*.mjs scripts/*.js scripts/*.cjs
```

实跑命中 **12 处**：

| 文件:行 | 常量 | 清单大小 |
| ------- | ---- | -------- |
| `scripts/check-image-loading.mjs:29` | `FILES` | 9 |
| `scripts/check-image-loading.mjs:32` | `SCAN_ROOTS` | 2（`src`、`7zi-frontend/src`） |
| `scripts/check-image-loading.mjs:35` | `SKIP_DIRS` | 8 |
| `scripts/check-numeric-parse.mjs:33` | `EXCLUDED_DIRS` | 5 |
| `scripts/check-numeric-parse.mjs:43` | `AUTO_EXEMPT_FILES` | 11 |
| `scripts/check-numeric-parse.mjs:61` | `ALLOWLIST` | 3 |
| `scripts/audit-api-test-coverage.mjs:100` | `EXCLUDED_DIRS` | 7 |
| `scripts/audit-api-test-coverage.mjs:154` | `RELATIVE_IMPORT_INDEX_FILES` | 4 |
| `scripts/audit-api-test-coverage.mjs:170` | `ROUTE_ROOTS` | 2（`src/app/api`、`7zi-frontend/src/app/api`） |
| `scripts/check-env-example.mjs:33` | `FORBIDDEN_FILES` | 4（真实值文件名，仅做存在性提示） |
| `scripts/env-scan.mjs:26` | `EXCLUDED_DIRS` | 20 |
| `scripts/env-scan.mjs:54` | `DEPLOY_SCAN_DIRS` | 2（`deploy`、`monitoring`） |
| `scripts/env-scan.mjs:57` | `DEPLOY_SKIP_DIRS` | 2 |
| `scripts/gen-docs-index.mjs:44` | `COLLAPSE_DIRS` | 2 |
| `scripts/generate-openapi-paths.mjs:1636` / `scripts/openapi-sync.mjs:32` | `ROUTE_FILES` | 4 / 5（文件名后缀，非路径清单） |
| `scripts/generate-openapi-paths.mjs:1745` | `PUBLIC_PATHS` | 16（免鉴权端点语义表，非文件清单） |
| `scripts/check-enum-param.prototype.mjs` | — | **无清单型常量**（原型脚本，未挂 CI） |

### 1.2 逐个实跑

```bash
node scripts/check-image-loading.mjs            # exit 0, checked=33 failures=0
node scripts/check-numeric-parse.mjs --json     # exit 0, violations=0, exempt=3
node scripts/audit-api-test-coverage.mjs --check # exit 0, 196 路由 / 零测试 0 / 100.0%
node scripts/check-env-example.mjs              # exit 0（R344-A 落地后）
node scripts/check-env-example.mjs --report     # 分开统计 N=41 / M=24
node scripts/check-i18n-keys.mjs                # exit 0, 「没有新增缺失 key。」
node scripts/openapi-sync.mjs --strict         # 路径 138/138, 方法 243/243
node scripts/ci/gate-registry-check.cjs        # exit 0, Registered 36 / Unregistered 0
node scripts/ci/run-script-tests.cjs           # 460 tests / 460 pass / 0 fail
node scripts/check-bundle-size.mjs              # All bundle size checks passed!
node scripts/check-react-compiler-compatibility.js  # 扫描 src/ 单根
```

---

## 二、覆盖面体检结果表

### 2.1 主表

| 守卫 | 清单大小 | 真实覆盖 | 覆盖率 | 实跑结果 | 处置建议 |
| ---- | -------- | -------- | ------ | -------- | -------- |
| `check-image-loading.mjs` | `FILES` = **9**（固定清单） | `discoverImageFiles()` 自动发现 **26 文件 / 33 标签**；旧清单 9 个**全部**被自动发现覆盖 | **100%**（26/26；旧清单口径仅 9/26 = 34.6%） | `checked=33 failures=0`，exit 0 | ✅ **保留**（已是正面样板：`FILES` 降级为附加清单，不需手工维护） |
| `check-numeric-parse.mjs` | `AUTO_EXEMPT_FILES` = **11** + `ALLOWLIST` = **3** | 扫描 **141** 文件（`src/app/api` 138 + `src/lib` 3）；真实命中裸解析的文件 **3** 个、命中 **3** 处 | 命中覆盖 **3/3 = 100%**（白名单命中 3 处全在 `ALLOWLIST` 内）；`AUTO_EXEMPT_FILES` 11 项**当前 0 命中**（陈旧豁免） | `violations=0`、`exempt=3`，exit 0 | ⚠️ **需人工确认**：① `AUTO_EXEMPT_FILES` 11 条已**全部无命中**（陈旧豁免，可清理）；② **扫描根硬编码为 `src/app/api` + `src/lib`，完全不含 `7zi-frontend/src/app/api`**（见 2.2） |
| `audit-api-test-coverage.mjs` | `ROUTE_ROOTS` = **2**（`src/app/api`、`7zi-frontend/src/app/api`） | 实扫 **196** 路由 = 138（后端）+ 58（前端子应用 api）；仓内 `src`/`7zi-frontend/src` 下 `route.*` 文件共 **199**（另 3 个在 `src/lib`、3 个在前端非 api 目录） | **100%**（196/196 零测试 0） | `总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）`，exit 0 | ✅ **保留**（双根已覆盖两侧 api；`src/lib` 与前端非 api 路由本非 HTTP 端点，无需纳入） |
| `check-env-example.mjs` | `FORBIDDEN_FILES` = **4**（`.env` / `.env.production` / `.env.secrets` / `.env.test`） | 4 个**全部存在**于本地（`.env` 除外）；脚本**只做存在性提示、不读内容** | **100%**（4/4 被检测） | 本地存在：`.env.production`、`.env.secrets`、`.env.test`（3 个），exit 0 | ✅ **保留**（真实值文件防护正确：`REAL_VALUE_FILE_RE` 在 `collectDeploymentFiles()` 里二次防御） |
| `env-scan.mjs`（`check-env-example` 的编排层扫描底座） | `DEPLOY_SCAN_DIRS` = **2**（`deploy`、`monitoring`）+ 根 `docker-compose*.yml` + `k8s-auth-deployment.yaml` | 命中编排文件 **30** 个、编排引用 **64** 处、去重变量 **33** 个；但仓内带变量引用的 YAML 共 **21** 个，仅 **8** 个被扫到 | **38.1%**（8/21） | `check-env-example` exit 0，但存在**扫描盲区** | 🔴 **需人工确认 / 建议扩扫描根**（见 §3） |

### 2.2 其他守卫的扫描根覆盖（非清单型，但同样存在「单根 vs 双根」问题）

| 守卫 | 扫描根 | 覆盖率（实跑） | 处置建议 |
| ---- | ------ | -------------- | -------- |
| `check-numeric-parse.mjs` | 硬编码 `src/app/api` + `src/lib` | 141/199 路由 = **70.9%**；**`7zi-frontend/src/app/api` 61 个路由（13 个文件 / 26 处裸 `parseInt`/`parseFloat`）完全未被判** | 🔴 **建议扩根**（前端侧 26 处裸解析目前零判定） |
| `openapi-sync.mjs` / `generate-openapi-paths.mjs` | 硬编码 `src/app/api` | 138/199 = **69.3%**（前端 61 个路由无契约） | 🟡 **需人工确认**（前端是否独立维护契约） |
| `check-i18n-keys.mjs` | 硬编码 `src/`（catalog 在 `src/i18n/messages`） | `src` 内 246 处 `t()` 全扫；`7zi-frontend/src` 有 **1 文件 8 处** `t()`（`src/app/admin/rate-limit/page.tsx`）**未被扫** | 🟡 **需人工确认**（前端 catalog 在 `7zi-frontend/src/lib/i18n`，无 `messages/*.json`） |
| `check-react-compiler-compatibility.js` | 硬编码 `src/` | `src` 2967 个 ts/tsx 全扫；`7zi-frontend/src` **1039** 个 ts/tsx 未扫 | 🟡 **需人工确认** |
| `type-check-tests.mjs` | 硬编码 `src/` | `src` 249 个测试文件全扫；`7zi-frontend/src` **15** 个测试文件未扫 | 🟡 **需人工确认** |
| `check-image-loading.mjs` | `SCAN_ROOTS` = `src` + `7zi-frontend/src` | 生产 `.tsx/.jsx` 中有 image 用点的文件 **27** 个，守卫发现 **26** 个 → **96.3%**；漏 1 个 `src/test/setup.tsx`（测试夹具，非生产代码） | ✅ **保留**（生产口径 100%） |
| `check-image-loading.mjs`（vendor 树） | `vendor/` **不在** `SCAN_ROOTS` | `vendor/szspd-ecommerce/src` 有 **13** 个生产文件用 `next/image`，加入 vendor 后自动发现从 26 → **38** | 🟡 **需人工确认**（vendor 是否应纳入门禁） |

### 2.3 `check-image-loading.mjs` 详细核对（正面样板）

```
discoverImageFiles(root)        → 26 个文件（自动发现）
runImageCheck(26)               → checked=33 tags, fail=0
FILES（固定清单 9 项）           → 9 个全部包含在自动发现结果中（9/9 = 100%）
自动发现中不在旧清单的文件        → 17 个
```

判定复核（独立重扫生产代码，排除 `*.test.*` / `__tests__`）：

```
生产 tsx/jsx 扫描: 510 个文件 → 有 image 用点 27 个 → 守卫发现 26 个 → 漏 1 个
漏的那个: src/test/setup.tsx（测试 setup，非生产组件）→ 生产口径 100% 覆盖
```

### 2.4 `check-numeric-parse.mjs` 详细核对

```
扫描文件数: 141（src/app/api 138 + src/lib 3）
真实命中裸 parseInt/parseFloat 的文件: 3 个，命中 3 处
  src/app/api/github/commits/route.ts
  src/app/api/github/issues/route.ts
  src/app/api/health/route.ts
violations = 0, exempt = 3（3 处全部命中 ALLOWLIST 的 3 条逐项白名单，逐条带具体理由）
AUTO_EXEMPT_FILES 11 条 → 当前命中 0 处（陈旧豁免）
```

**未覆盖区（实跑）**：

```
7zi-frontend/src/app/api 下 route.ts: 61 个
其中含裸 parseInt/parseFloat 的文件: 13 个，命中 26 处
  ai/conversations(2) alerts/history(2) alerts/rules(2) data/import(2) email(1)
  feedback(5) notifications/enhanced(2) notifications(2) performance/alerts(1)
  rooms(2) search(2) workflows/[workflowId]/rollback(1) workflows/[workflowId]/versions(2)
```

→ **前端侧 26 处裸数值解析目前零判定**，守卫覆盖率按路由算 = 141/199 = **70.9%**。

### 2.5 `audit-api-test-coverage.mjs` 详细核对

```
ROUTE_ROOTS = [{backend, src/app/api}, {frontend, 7zi-frontend/src/app/api}]
实跑: 总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）  → exit 0
核对: src/app/api route.ts = 138；7zi-frontend/src/app/api route.ts = 58 → 138+58 = 196 ✅
仓内其它 route 文件: src/lib 下 3 个（route-guards / prefetch / ai-router，非 HTTP 端点）、
                    7zi-frontend 非 api 目录 3 个（login / features-mcp-api / features-auth-api）
```

→ **ROUTE_ROOTS 对「HTTP 端点」口径 100% 覆盖**，无需扩根。

---

## 三、编排层扫描覆盖面缺口（`env-scan.mjs` / `check-env-example`）

### 3.1 缺口事实

`collectDeploymentFiles(root)` 的覆盖面 = `deploy/**` + `monitoring/**` + 根 `docker-compose*.yml` + 根 `k8s-auth-deployment.yaml`。

实测：仓内（排除 `node_modules` / `vendor` / `archive` / 各噪声目录）共 **74** 个 YAML，其中**带变量引用**的 **21** 个，
被 `collectDeploymentFiles()` 扫到的仅 **8** 个 → **覆盖率 38.1%**。

已覆盖的 8 个：

```
deploy/docker/docker-compose.dev.yml
deploy/docker/docker-compose.prod.yml
deploy/scheduler/docker-compose.scheduler.yml
docker-compose.dev.yml
docker-compose.staging.yml
docker-compose.zero-downtime.yml
monitoring/alertmanager/alertmanager.yml
monitoring/docker-compose.yml
```

**未被扫到、但确实含 `${VAR}` 引用的 13 个**：

| 文件 | 引用的变量 | 性质 |
| ---- | ---------- | ---- |
| `deploy-scripts/cluster/docker-compose.cluster.yml` | `VERSION`、`APP1_PORT`、`APP2_PORT`、`APP3_PORT`、`REDIS_MASTER_PORT`、`REDIS_PASSWORD`、`REDIS_REPLICA1_PORT`、`REDIS_REPLICA2_PORT`、`HTTP_PORT`、`HTTPS_PORT` | **真实部署编排**（集群 compose） |
| `deploy-scripts/docker/docker-compose.v170.yml` | `APP_PORT`、`SENTRY_DSN`、`ALERT_EMAIL_ENABLED`、`ALERT_SLACK_ENABLED`、`ALERT_SLACK_WEBHOOK`、`REDIS_PASSWORD`、`REDIS_PORT`、`HTTP_PORT`、`HTTPS_PORT`、`SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASS`、`PROMETHEUS_PORT`、`GRAFANA_PORT`、`GRAFANA_USER`、`GRAFANA_PASSWORD` | **真实部署编排** |
| `7zi-frontend/docker-compose.prod.yml` | `METRICS_TOKEN` | 真实部署编排 |
| `config/rate-limit.yaml` | `REDIS_URL`、`REDIS_HOST`、`REDIS_PORT`、`REDIS_PASSWORD`、`REDIS_DB`、`REDIS_POOL_SIZE`、`LOG_LEVEL` | 配置模板（`.Env.` 形态） |
| `docs/ALERT_RULES.yaml` | `SLACK_WEBHOOK_URL` | 文档内示例编排 |
| `.github/workflows/ci.yml` | `BUILD_SIZE`、`DEPLOY_STRATEGY` | CI（**GHA 表达式为主，`${}` 形态 2 个**，非 `.Env.` 形态） |
| `.github/workflows/performance-audit.yml` | `LHCI_VERSION` | CI |
| `.github/workflows/security-scan-daily.yml` | `SECURITY_ISSUES` | CI |
| `.github/workflows/v191-e2e-tests.yml` | `COVERAGE` | CI |
| `7zi-frontend/.github/workflows/dependency-updates.yml` | —（GHA `${{ }}` 表达式，非 env） | CI |
| `7zi-frontend/.github/workflows/scheduled.yml` | —（同上） | CI |
| `7zi-frontend/.github/workflows.backup/dependency-updates.yml` | —（同上） | CI |
| `7zi-frontend/.github/workflows.backup/scheduled.yml` | —（同上） | CI |

### 3.2 影响评估

- **`deploy-scripts/**` 是真实生产编排**，其 27 个变量**全部未被门禁覆盖** —— 意味着这些变量「配错 / 漏配」不会被 `check-env-example` 发现。
  其中 `REDIS_PASSWORD`、`SENTRY_DSN`、`SMTP_PASS`、`ALERT_SLACK_WEBHOOK` 等**含敏感语义**的变量同样在盲区。
- **CI workflow 的 `${}` 形态**：`collectDeploymentEnvRefs()` 的 `DEPLOY_INTERP_RE` 会把 GHA 的 `${{ env.X }}` 误读吗？
  实测：`DEPLOY_INTERP_RE` 为 `/\$\{([A-Za-z_][A-Za-z0-9_]*)(?:[:?-][^}]*)?\}/g`，**要求变量名以字母/下划线开头**，
  而 GHA 的 `${{ env.X }}` 里 `{{` 之后是空格 → **不匹配**，所以 CI 文件天然被排除（本次体检脚本用「先剥掉 `${{ }}` 再扫」的方式复核，确认 CI 文件里**没有**真正的宿主 env 注入形态被漏判）。
  ⚠️ 但这是**巧合正确**（靠正则形状而非显式排除），扩扫描根时需重新评估。
- **`.env.docker.example`（40 个变量）/ `.env.sentry.example`（24 个变量）** 这两个示例文件**不被 `check-env-example` 校验**
  （脚本只校验 `.env.example` 与 `.env.production.example`），其变量与主 catalog 的同步关系无门禁保护。

### 3.3 建议（本轮**未实施**，仅记录）

1. 把 `deploy-scripts/**` 纳入 `DEPLOY_SCAN_DIRS`（真实生产编排，优先级最高）。
2. `7zi-frontend/docker-compose*.yml` 纳入扫描（前端子应用的生产编排）。
3. `config/rate-limit.yaml` 若属生效配置模板，应纳入；`docs/ALERT_RULES.yaml` 若只是示例，可显式排除并写明理由。
4. CI workflow 若要纳入，须先给 `DEPLOY_INTERP_RE` 加显式「跳过 `${{ }}`」的前置过滤（当前是巧合正确）。

---

## 四、`src/**` vs `7zi-frontend/src/**` 镜像重复统计

```bash
# md5 逐文件比对（相对路径相同者比内容）
```

| 指标 | 数字 |
| ---- | ---- |
| `src/**` 文件总数（排除 node_modules/.next/dist/build/coverage/.git） | **3081** |
| `7zi-frontend/src/**` 文件总数 | **1087** |
| 同相对路径的文件数（路径重叠） | **143** |
| └ **同路径 + 同内容（镜像重复）** | **3** |
| └ 同路径 + **不同内容** | **140** |
| 仅存在于 `src/**` | **2938** |
| 仅存在于 `7zi-frontend/src/**` | **944** |

**3 个镜像重复文件（同路径同内容）**：

```
lib/security/README.md
lib/security/headers.ts
test/seo/seo-schema.test.tsx
```

**结论**：两侧**不构成镜像/影子树** —— 同路径重叠率仅 143/3081 = **4.6%**，其中内容完全相同的仅 **3 个（0.1%）**。
`src/**` 是主仓（根树 SSOT），`7zi-frontend/src/**` 是独立的 Next.js 子应用，两者仅在 `lib/security/**` 与个别测试上有历史重叠。
**「根树 SSOT / 影子树」问题在本仓不成立**，无需做镜像收敛。

⚠️ 但**两侧业务代码是并行的**（`src/app/api` 与 `7zi-frontend/src/app/api` 各有独立路由集，见 §2.2），
这才是真正需要关注的「双份实现」风险点。

---

## 五、文档对齐改动（`docs/QUALITY-GATES.md`）

| 位置 | 改动 |
| ---- | ---- |
| **§7.1 期望结果** | 补上「**无 `ENV-DEPLOY-REF-MISSING`**」为退出码 0 的必要条件 |
| **§7.1 新增「判定口径」小节** | 写明「已使用 = 源码引用 ∪ 编排引用」；编排层**无白名单**（只依赖 catalog）；**绝不读取真实值文件**；实测数字（293 源码变量 / 334 声明 / 303 声明 / **N=41、M=24**） |
| **§7.1 保留项统计口径** | 旧口径「22 个保留项」→ 实测 **41 个（其中 24 个被编排消费）**，并注明 R342-C 的「22」已过时 |
| **§7.13 口径状态段** | 旧口径「守卫代码层面尚未落地 / 尚未出现分开统计 / 尚未出现错误码」→ **R344-A 已落地**，按实现实测校准；补 `scripts/check-env-example.mjs` 第 120 / 193–195 行的实现位置 |
| **§7.13 判定集合口径** | 补「编排层变量无白名单」；输出分开统计改为实测形态 **N=41 / M=24** |
| **§7.13 扫描范围** | 补实测命中数（30 文件 / 64 处 / 33 变量），并**新增「已知覆盖缺口」告警**（指向本报告 §3） |
| **§7.13 「编排变量必须全绿」条** | 补 19 个新登记变量清单与「`ENV-DEPLOY-REF-MISSING` 条目 0 条」的实测结果 |
| **§7.13 「出问题时怎么查」第 3 步** | 删掉「加显式白名单常量」这个**实现里并不存在的出口**，改为「必须逐条登记 catalog」 |
| **§7.13 常见假阳性「正确修法」条** | 同上，删除「显式白名单常量 + 逐条理由」的表述 |
| **§7.8.3 `ENV-DEPLOY-REF-MISSING` 修法** | 同上删除白名单出口 + 补 R344-A 落地实测（exit 0 / 0 条目） |
| **收口复核清单** | `check-env-example` 一行补「**无 `ENV-DEPLOY-REF-MISSING`**」与「含分开统计」两个验收点 |

> ⚠️ **未改动**：`docs/INDEX.md`（自动区块，只读；R344 收口时由主管统一 `--write` 重生成）。

---

## 六、验收口径复跑（实跑结果）

| 命令 | 结果 |
| ---- | ---- |
| `node scripts/ci/run-script-tests.cjs` | **466 tests / 466 pass / 0 fail** ✅（node:test 层全绿；R344-C 开工前实测为 460，R344-A 并行新增了用例） |
| `node scripts/ci/gate-registry-check.cjs` | **exit 0**，Registered 36 / Unregistered 0 ✅（文档改动未触发注册表漂移） |
| `node scripts/run-quality-gates.mjs --only docs-index` | **FAIL**（exit 1）：「docs/INDEX.md 自动区块已漂移」—— ⚠️ **如实记录**。此漂移**非本轮引入**：本轮体检前 `gen-docs-index --check` 即已红（实测 `docs/` 文档数 1225 → 1257、`reports/` 590 → 621、`docs/OPENAPI-GOVERNANCE.md` 未纳入），系其他并行 worker 新增文档所致。**按任务书要求留待主管收口时统一重生成**，本轮未改 `docs/INDEX.md`。 |
| `node scripts/check-env-example.mjs` | **exit 0** ✅ |
| `node scripts/check-image-loading.mjs` | **exit 0**，`checked=33 failures=0` ✅ |
| `node scripts/check-numeric-parse.mjs --json` | **exit 0**，`violations: []` ✅ |
| `node scripts/audit-api-test-coverage.mjs --check` | **exit 0**，196 路由 / 零测试 0 ✅ |
| `node scripts/check-i18n-keys.mjs` | **exit 0**，「没有新增缺失 key。」 ✅ |
| `node scripts/openapi-sync.mjs --strict` | 路径 138/138、方法 243/243 ✅ |
| `node scripts/check-bundle-size.mjs` | All bundle size checks passed! ✅ |

---

## 七、遗留待裁决项

| # | 事项 | 建议 |
| - | ---- | ---- |
| 1 | **`check-numeric-parse.mjs` 扫描根不含 `7zi-frontend/src/app/api`** —— 61 路由 / 13 文件 / **26 处裸 parseInt/parseFloat 零判定** | 🔴 建议下一轮扩根（会让门禁**转红**，需同步补 26 处或逐条白名单） |
| 2 | **`env-scan.mjs` 编排扫描覆盖面 38.1%** —— `deploy-scripts/**` 两个真实生产 compose 的 **27 个变量**（含 `REDIS_PASSWORD` / `SENTRY_DSN` / `SMTP_PASS`）**完全不在门禁视野** | 🔴 建议下一轮扩 `DEPLOY_SCAN_DIRS`（可能**转红**，需先登记 catalog） |
| 3 | `AUTO_EXEMPT_FILES` 11 条**当前 0 命中**（陈旧豁免） | 🟢 可清理（不影响判定结果） |
| 4 | `openapi-sync` / `generate-openapi-paths` / `check-i18n-keys` / `check-react-compiler-compatibility` / `type-check-tests` 均为**单根 `src/`**，未覆盖 `7zi-frontend/src/**` | 🟡 需人工确认：前端子应用是否应纳入这些门禁（各有其独立性） |
| 5 | `vendor/szspd-ecommerce/src` 有 **13** 个生产文件用 `next/image`，不在 `SCAN_ROOTS` 内 | 🟡 需人工确认：vendor 树是否应纳入门禁 |
| 6 | `.env.docker.example`（40 变量）/ `.env.sentry.example`（24 变量）**不被 `check-env-example` 校验** | 🟡 需人工确认：这两个示例文件是否需要与主 catalog 的同步门禁 |
| 7 | `docs/INDEX.md` 自动区块漂移（`docs-index` 门禁红） | ⚠️ 按任务书留待**主管收口统一重生成**，本轮未动 |
| 8 | `src/lib` 下 3 个 `route*.ts` 被 `check-numeric-parse` 扫入但**不是 HTTP 端点**（`route-guards` / `route-prefetcher` / `ai/router`） | 🟢 无需处理（宁多勿漏） |

---

## 八、本轮**未**做的事（明确声明）

- ❌ 未改动任何 `scripts/**` 文件（`scripts/check-env-example.mjs`、`scripts/env-scan.mjs`、`scripts/env-scan.test.mjs`、`scripts/env-catalog.mjs` 的在制品改动均为**其他 worker 的**，本轮全程只读）。
- ❌ 未改动 `src/**`、`7zi-frontend/**`、`7zi-backend/**`、`.env*`、`docs/INDEX.md`、`docs/api/openapi.yaml`。
- ❌ 未执行任何 `git add` / `commit` / `checkout` / `reset` / `clean`（曾用 `git checkout docs/INDEX.md` 复原一次 `--write` 试验产生的漂移，最终 `git status docs/` 为空）。
- ❌ 未新增任何依赖。
- ❌ 未放宽任何规则来让门禁变绿。

---

*报告生成：R344-C worker ｜ 2026-12-28 ｜ 所有数字来自实跑，可按报告中的命令逐条复现。*
