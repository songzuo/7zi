# R344-A — 编排层环境变量如实登记进 env-catalog（门禁红 → 绿）

- 执行人：R344-A worker（子代理）
- 日期：2026-12-28
- 工作副本：`/root/.openclaw/workspace`
- 任务书：`DEV_TASKS_20261228_1013_R344.md` → 一、本轮任务 → R344-A
- 性质：**P0 门禁修复** —— 靠「补齐事实」（登记 catalog + 重新生成示例）转绿，**不靠放宽规则**

---

## 一、结论速览

| 项 | 变更前（R343-A 在制品） | 变更后（R344-A 落地） |
| ---- | ---------------------- | -------------------- |
| `node scripts/check-env-example.mjs` | **exit 1**，`ENV-DEPLOY-REF-MISSING` 命中 **19** 个 | **exit 0**，`✔ 检查通过` |
| `deployRefMissing` 数量（`--json`） | 19 | **0** |
| `DEPLOY_INJECT_ONLY_WHITELIST` | 存在（`BUILD_DATE`/`GIT_COMMIT`/`VERSION` 3 条豁免） | **常量与分支彻底删除** |
| catalog 登记的编排变量 | 0 | **19**（分 5 个新分组） |
| `check-env-example.test.mjs` 用例数 | 6 | **12**（新增 6 条，含 3 条负向） |
| 全量脚本单测 | `# tests 460 / # fail 0` | **`# tests 466 / # pass 466 / # fail 0`** |

**没有靠白名单/放宽规则变绿**：白名单常量被删除，「已登记 → 不放行」现在**只**依赖 `scripts/env-catalog.mjs`。

---

## 二、验收命令与真实输出

### 2.1 `node scripts/check-env-example.mjs`（核心验收口径）

```
═══ 环境变量示例文件一致性检查 ═══
扫描源码中的环境变量: 293
.env.example 声明: 334，缺失: 0
.env.production.example 声明: 303，缺失: 0

ℹ .env.example 中有 41 个变量未被源码直接引用（其中 24 个被部署编排消费，属预期保留项）:
   ALERTMANAGER_SMTP_FROM, ALERTMANAGER_SMTP_HOST, ALERTMANAGER_SMTP_PASSWORD, ALERTMANAGER_SMTP_USERNAME, ALERTMANAGER_WEBHOOK_URL, BUILD_DATE, DASHSCOPE_API_KEY, EMAIL_ALERTING_ENABLED, ENABLE_ANALYTICS, ENABLE_SENTRY, ENCRYPTION_KEY, GF_SECURITY_ADMIN_PASSWORD, GIT_COMMIT, GRAFANA_PASSWORD, GRAFANA_PORT, GRAFANA_USER, HOSTNAME, MINIMAX_API_KEY, NEXT_PUBLIC_REACT_COMPILER_ENABLED, PGADMIN_EMAIL, PGADMIN_PASSWORD, PGADMIN_PORT, POSTGRES_DB, POSTGRES_PASSWORD, POSTGRES_PORT, POSTGRES_USER, PROMETHEUS_PORT, RATE_LIMIT_AUTH_MAX, RATE_LIMIT_GENERAL_MAX, RATE_LIMIT_REDIS_ENABLED, RATE_LIMIT_TASKS_MAX, REDIS_COMMANDER_PORT, REDIS_ENABLE_READY_CHECK, REDIS_MAX_RETRIES, REDIS_RETRY_DELAY_MS, REDIS_TLS, REDIS_TLS_CA, REDIS_TLS_CERT, REDIS_TLS_KEY, SESSION_SECRET, VERSION

ℹ .env.production.example 中有 41 个变量当前未被源码直接引用（保留项）:
   （同上列表）

ℹ 本地存在真实值文件（脚本未读取其内容，请确认已被 .gitignore 排除）:
   .env.production, .env.secrets, .env.test

✔ 检查通过。
```

**exit code = 0**（变更前为 1）。

`node scripts/check-env-example.mjs --json` 关键字段实测：
`ok: true`、`missingDeployCount: 0`、`deployRefMissing: []`、`envExample.missing: []`、`prodExample.missing: []`、`possibleSecretLeaks: []`。

### 2.2 三道相关门禁（逐道单跑）

```
$ node scripts/run-quality-gates.mjs --only env-example-consistency
env-example-consistency  PASS  1.9s  环境变量示例一致性（check-env-example）
汇总：共 1 道，通过 1，失败 0，跳过 0

$ node scripts/run-quality-gates.mjs --only env-examples-generated
env-examples-generated   PASS  1.2s  环境变量示例生成物同步（generate-env-examples --check）
汇总：共 1 道，通过 1，失败 0，跳过 0

$ node scripts/run-quality-gates.mjs --only env-doc-table
env-doc-table            PASS  280ms 环境变量总表同步（gen-env-doc-table --check）
汇总：共 1 道，通过 1，失败 0，跳过 0
```

### 2.3 全量质量门禁（默认 17 道）

```
门禁 id                    状态    耗时        标题
env-example-consistency  PASS  594ms     环境变量示例一致性（check-env-example）
env-examples-generated   PASS  424ms     环境变量示例生成物同步（generate-env-examples --check）
env-doc-table            PASS  81ms      环境变量总表同步（gen-env-doc-table --check）
script-units-node        PASS  44.7s     脚本单测层 · node:test 子集（磁盘实测分层）
script-units-vitest      PASS  17.1s     脚本单测层 · Vitest 子集（vitest run）
...
docs-index               FAIL  188ms     文档索引一致性（gen-docs-index --check）
   ✗ docs/INDEX.md 自动区块已漂移，请运行：node scripts/gen-docs-index.mjs --write

汇总：共 17 道，通过 16，失败 1，跳过 0
```

> **唯一红门禁 `docs-index` 属 R344-C / 主管收口范围**：任务书明确写「本轮**不**让子代理手改 INDEX」，
> 且本轮新增了报告文件本身也会让 INDEX 漂移 —— 按任务书留给主管统一跑 `gen-docs-index.mjs --write`。
> **该红与 R344-A 无关**（R343-A 在制品时它就已红，主管基线表已记录）。

### 2.4 脚本单测层

```
$ node scripts/ci/run-script-tests.cjs
1..402
# tests 466
# suites 10
# pass 466
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 54160.421601
```

变更前主管基线为 `# tests 460 / # pass 460 / # fail 0` → 本轮 **+6 例**，全绿。

### 2.5 定向用例

```
$ node --test scripts/check-env-example.test.mjs
# tests 12   # pass 12   # fail 0

$ node --test scripts/env-scan.test.mjs scripts/env-catalog.test.mjs scripts/env-scan-catalog.test.mjs scripts/generate-env-examples.test.mjs
# tests 47   # pass 47   # fail 0
```

### 2.6 生成物同步自检

```
$ node scripts/generate-env-examples.mjs --check   # 无输出 = exit 0
$ node scripts/gen-env-doc-table.mjs --check
✔ docs/ENVIRONMENT-VARIABLES.md 变量总表与 env-catalog 一致（313 个变量 / 25 组）
```

---

## 三、变更文件清单

| 文件 | 类型 | 说明 |
| ---- | ---- | ---- |
| `scripts/env-catalog.mjs` | 改 | **新增 5 个分组、19 个条目**（登记真实消费点） |
| `scripts/check-env-example.mjs` | 改 | **删除 `DEPLOY_INJECT_ONLY_WHITELIST` 常量及其分支**；改为注释说明「无白名单」；`missingDeploy` 改为 `[...combinedUsed].filter(...)`（集合语义不变，仅可读性） |
| `scripts/check-env-example.test.mjs` | 改 | **新增 6 条用例**（含 3 条负向） |
| `.env.example` | 生成 | 由 `node scripts/generate-env-examples.mjs` 产出，**+101 行**（19 个新键 + 分组注释），全部空值 |
| `.env.production.example` | 生成 | 同上，**+101 行**，全部空值 |
| `docs/ENVIRONMENT-VARIABLES.md` | 生成 | 由 `node scripts/gen-env-doc-table.mjs --write` 产出，**+54 行**（5 个新分组的变量总表） |

**未改动 / 未触碰（遵守禁止改动范围）**：
- `scripts/env-scan.mjs`、`scripts/env-scan.test.mjs`（R343-A 在制品，**只读参考**，零字节改动）
- `scripts/generate-env-examples.mjs`、`scripts/gen-env-doc-table.mjs`、`scripts/run-quality-gates.mjs`
- `docs/QUALITY-GATES.md`、`docs/INDEX.md`
- `src/**`、`7zi-frontend/**`、`7zi-backend/**`
- `package.json` / lockfile（零新增依赖）
- **未执行任何 git 写操作**（无 commit / add / checkout / reset / clean）

### 3.1 catalog 新增分组结构

```
### 数据库与中间件（容器编排注入）        4 项：POSTGRES_USER / PASSWORD / DB / PORT
### 开发运维工具（容器编排注入）          4 项：PGADMIN_PORT / EMAIL / PASSWORD、REDIS_COMMANDER_PORT
### 监控与运维（容器编排注入）            5 项：GRAFANA_USER / PASSWORD / PORT、GF_SECURITY_ADMIN_PASSWORD、PROMETHEUS_PORT
### 应用功能开关与注入密钥（容器编排注入） 3 项：ENABLE_ANALYTICS / ENABLE_SENTRY / ENCRYPTION_KEY
### CI 构建注入（docker build arg）      3 项：BUILD_DATE / GIT_COMMIT / VERSION
```

`level` 全部取自 `required` / `recommended` / `optional`（**未使用 `dev`** —— 见 §六 遗留问题 1）；
示例值一律空串（`''`）。

### 3.2 白名单收敛 diff

```diff
-// 部署编排层纯注入变量（非用户需配置）白名单。
-//
-// 这些变量由 CI/构建流水线注入，属于「纯注入」场景，用户无需在 .env.example 中配置。
-// 每一条都需写明理由，禁止加无理由的隐式白名单。
-const DEPLOY_INJECT_ONLY_WHITELIST = new Map([
-  ['BUILD_DATE', 'CI 注入：构建时间戳（docker build arg）'],
-  ['GIT_COMMIT', 'CI 注入：Git 提交 SHA（docker build arg）'],
-  ['VERSION', 'CI 注入：镜像版本号（docker build arg）'],
-]);
+// ⚠ 编排层变量**没有**白名单。
+//
+// R344-A 起，编排层引用的每一个变量都必须登记进 scripts/env-catalog.mjs
+// （含 CI 构建期注入的 BUILD_DATE / GIT_COMMIT / VERSION），
+// 「已登记 → 不再报缺失」这一判定**只**依赖 catalog，不存在任何豁免名单。
+// 若将来确有「纯注入、用户永远无需配置」的变量，也必须逐条写明理由再登记，
+// 而不是靠白名单绕过检查。
```

```diff
   const missingDeploy = [...combinedUsed].filter(
     (v) =>
       !envKeys.has(v) &&
       !prodKeys.has(v) &&
-      catalogLevel.get(v) !== 'dev' &&
-      !DEPLOY_INJECT_ONLY_WHITELIST.has(v),
+      catalogLevel.get(v) !== 'dev',
   );
```

**`ENV-UNDECLARED`（源码在用但示例缺失）语义未改** —— `missingEnv` / `missingProd` / `uncataloged` 三条判定路径逐字未动。

---

## 四、19 个变量的消费点证据（grep 实测）

命令：`grep -rn --include='*.yml' --include='*.yaml' --include='Dockerfile*' --include='*.sh' -E "\bVAR\b" deploy/ monitoring/ .github/`

### 4.1 容器编排数据库类（5 个）

| 变量 | 真实消费点（grep 原文行号） |
| ---- | ---------------------------- |
| `POSTGRES_USER` | `deploy/docker/docker-compose.prod.yml:33` `- POSTGRES_USER=${POSTGRES_USER}`<br>`deploy/docker/docker-compose.prod.yml:106` `- POSTGRES_USER=${POSTGRES_USER}`<br>`deploy/docker/docker-compose.prod.yml:117` `test: ['CMD-SHELL', 'pg_isready -U ${POSTGRES_USER}']`<br>`deploy/docker/docker-compose.dev.yml:83`、`:93`（pg_isready）<br>`deploy/kubernetes/configmap.yaml:76`、`deploy/helm/openclaw/templates/deployment.yaml:90` |
| `POSTGRES_PASSWORD` | `deploy/docker/docker-compose.prod.yml:34`、`:107`（**无默认值**）<br>`deploy/docker/docker-compose.dev.yml:84` `${POSTGRES_PASSWORD:-openclaw_dev}`<br>`deploy/deploy.sh:68` `if [ "$POSTGRES_PASSWORD" = "CHANGE_ME_IN_PRODUCTION" ]; then`（占位符拒绝）<br>`deploy/kubernetes/configmap.yaml:77` `"REPLACE_VIA_EXTERNAL_SECRETS"`、helm `deployment.yaml:92` |
| `POSTGRES_DB` | `deploy/docker/docker-compose.prod.yml:35`、`:108`；`deploy/docker/docker-compose.dev.yml:85`；`deploy/kubernetes/configmap.yaml:21`；helm `deployment.yaml:97` |
| `POSTGRES_PORT` | `deploy/docker/docker-compose.prod.yml:103` `- '${POSTGRES_PORT:-5432}:5432'`；`deploy/docker/docker-compose.dev.yml:80`；`deploy/kubernetes/configmap.yaml:20`；helm `deployment.yaml:88` |

### 4.2 开发运维工具类（4 个）

| 变量 | 真实消费点 |
| ---- | ---------- |
| `PGADMIN_PORT` | `deploy/docker/docker-compose.dev.yml:132` `- '${PGADMIN_PORT:-5050}:80'` |
| `PGADMIN_EMAIL` | `deploy/docker/docker-compose.dev.yml:135` `- PGADMIN_DEFAULT_EMAIL=${PGADMIN_EMAIL:-admin@openclaw.dev}` |
| `PGADMIN_PASSWORD` | `deploy/docker/docker-compose.dev.yml:136` `- PGADMIN_DEFAULT_PASSWORD=${PGADMIN_PASSWORD:-admin}` |
| `REDIS_COMMANDER_PORT` | `deploy/docker/docker-compose.dev.yml:156` `- '${REDIS_COMMANDER_PORT:-8081}:8081'` |

> `PGADMIN_USER` 经 grep 确认**全仓无消费点**（`deploy/` + `monitoring/` 零命中）→ **未登记**，符合任务书「`PGADMIN_USER`（若被引用）」的限定。

### 4.3 监控栈类（5 个）

| 变量 | 真实消费点 |
| ---- | ---------- |
| `GRAFANA_USER` | `deploy/docker/docker-compose.prod.yml:284` `- GF_SECURITY_ADMIN_USER=${GRAFANA_USER:-admin}` |
| `GRAFANA_PASSWORD` | `deploy/docker/docker-compose.prod.yml:285` `- GF_SECURITY_ADMIN_PASSWORD=${GRAFANA_PASSWORD}`（**无默认值 → 缺失即 compose 报错**） |
| `GRAFANA_PORT` | `deploy/docker/docker-compose.prod.yml:281` `- '${GRAFANA_PORT:-3001}:3000'` |
| `GF_SECURITY_ADMIN_PASSWORD` | `monitoring/docker-compose.yml:108` `- GF_SECURITY_ADMIN_PASSWORD=${GF_SECURITY_ADMIN_PASSWORD:?GF_SECURITY_ADMIN_PASSWORD_required}`<br>`deploy/scheduler/docker-compose.scheduler.yml:122` 同上（**`?` 语法 → 缺失即 compose 直接失败**） |
| `PROMETHEUS_PORT` | `deploy/docker/docker-compose.prod.yml:248` `- '${PROMETHEUS_PORT:-9090}:9090'` |

### 4.4 功能开关类（3 个）

| 变量 | 真实消费点 |
| ---- | ---------- |
| `ENABLE_ANALYTICS` | `deploy/docker/docker-compose.prod.yml:46` `- ENABLE_ANALYTICS=${ENABLE_ANALYTICS:-true}`<br>`deploy/docker/docker-compose.dev.yml:34` `- ENABLE_ANALYTICS=false`（硬编码）<br>`deploy/kubernetes/configmap.yaml:34`、`deploy/helm/openclaw/values.yaml:164` |
| `ENABLE_SENTRY` | `deploy/docker/docker-compose.prod.yml:47` `- ENABLE_SENTRY=${ENABLE_SENTRY:-true}`<br>`deploy/docker/docker-compose.dev.yml:35` `- ENABLE_SENTRY=false`（硬编码）<br>`deploy/kubernetes/configmap.yaml:35`、`deploy/helm/openclaw/values.yaml:165` |
| `ENCRYPTION_KEY` | `deploy/docker/docker-compose.prod.yml:41` `- ENCRYPTION_KEY=${ENCRYPTION_KEY}`（**无默认值 → 缺失即 compose 报错**）<br>`deploy/kubernetes/configmap.yaml:89` `"REPLACE_VIA_EXTERNAL_SECRETS"` |

### 4.5 CI 构建注入类（3 个）

| 变量 | 真实消费点 |
| ---- | ---------- |
| `BUILD_DATE` | `deploy/github/workflows/ci.yml:191` `BUILD_DATE=${{ github.event.head_commit.timestamp }}`（build-arg）<br>`deploy/deploy.sh:94` `--build-arg BUILD_DATE=$(date -u +'%Y-%m-%dT%H:%M:%SZ')`<br>`deploy/docker/Dockerfile:84` `ARG BUILD_DATE`、`:91` `LABEL org.opencontainers.image.created="${BUILD_DATE}"`<br>`deploy/docker/docker-compose.prod.yml:16` `- BUILD_DATE=${BUILD_DATE:-}`（build.args） |
| `GIT_COMMIT` | `deploy/github/workflows/ci.yml:192` `GIT_COMMIT=${{ github.sha }}`<br>`deploy/deploy.sh:95` `--build-arg GIT_COMMIT=$(git rev-parse --short HEAD ...)`<br>`deploy/docker/Dockerfile:85` `ARG GIT_COMMIT`、`:92` `LABEL org.opencontainers.image.revision="${GIT_COMMIT}"`<br>`deploy/docker/docker-compose.prod.yml:17`（build.args） |
| `VERSION` | `deploy/github/workflows/ci.yml:190` `VERSION=${{ github.ref_name }}`<br>`deploy/deploy.sh:92` `-t openclaw:${VERSION:-v1.11.0}`、`:93` `--build-arg VERSION=${VERSION:-v1.11.0}`、`:156` `--set image.tag=${VERSION:-v1.11.0}`（helm）<br>`deploy/docker/Dockerfile:83` `ARG VERSION=v1.11.0`、`:90` `LABEL org.opencontainers.image.version="${VERSION}"`、`:101` `ENV VERSION=${VERSION}`<br>`deploy/docker/docker-compose.prod.yml:15`（build.args 默认值）、`:18` `image: openclaw:${VERSION:-latest}` |

### 4.6 生成物落地校验（19/19 全中，取值全空）

```
$ for v in POSTGRES_USER ... VERSION; do grep -c "^$v=" .env.example; done
POSTGRES_USER env=1 prod=1 val=''
POSTGRES_PASSWORD env=1 prod=1 val=''
POSTGRES_DB env=1 prod=1 val=''
POSTGRES_PORT env=1 prod=1 val=''
PGADMIN_PORT env=1 prod=1 val=''
PGADMIN_EMAIL env=1 prod=1 val=''
PGADMIN_PASSWORD env=1 prod=1 val=''
REDIS_COMMANDER_PORT env=1 prod=1 val=''
GRAFANA_USER env=1 prod=1 val=''
GRAFANA_PASSWORD env=1 prod=1 val=''
GRAFANA_PORT env=1 prod=1 val=''
GF_SECURITY_ADMIN_PASSWORD env=1 prod=1 val=''
PROMETHEUS_PORT env=1 prod=1 val=''
ENABLE_ANALYTICS env=1 prod=1 val=''
ENABLE_SENTRY env=1 prod=1 val=''
ENCRYPTION_KEY env=1 prod=1 val=''
BUILD_DATE env=1 prod=1 val=''
GIT_COMMIT env=1 prod=1 val=''
VERSION env=1 prod=1 val=''
```

**19 个变量在 `.env.example` 与 `.env.production.example` 中各出现一次，取值全部为空串**（无真实口令、无占位符）。
`git diff .env.example | grep '^+'` 人工过目结果：新增行除分组标题注释外，全部为 `VAR=` 空值形态。

---

## 五、单元测试新增（6 条，含 3 条负向）

文件：`scripts/check-env-example.test.mjs`（沿用文件现成的 tmpdir + 脚本复制夹具方案，`DEPS` 已含 `env-scan.mjs` / `env-catalog.mjs`）。

| # | 用例 | 类别 | 断言要点 |
| - | ---- | ---- | -------- |
| 1 | 编排引用 `${VAR}` 但示例文件缺失 | **负向** | exit **1**；stdout 含 `ENV-DEPLOY-REF-MISSING`；含变量名 `DEPLOY_ONLY_MISSING_VAR` |
| 2 | 编排引用 `${VAR:-default}` | **负向** | exit **1**；含 `ENV-DEPLOY-REF-MISSING`；含主变量 `DEPLOY_PRIMARY_VAR`；**断言 stdout 中不出现 `DEPLOY_DEFAULT_VAR`**（default 内的名字不算第二个引用） |
| 3 | 注释里的 `${VAR}` 不计入引用 | 正向 | exit **0**；**断言 stdout 中不出现** `DEPLOY_FULL_COMMENT_VAR`（整行 `#`）与 `DEPLOY_INLINE_COMMENT_VAR`（行内 ` #`）；含 `检查通过` |
| 4 | 编排与示例都存在 | 正向 | exit **0**；stdout 不含 `ENV-DEPLOY-REF-MISSING`；含 `检查通过` |
| 5 | CI 构建注入变量**无白名单豁免** | **负向** | exit **1**；含 `ENV-DEPLOY-REF-MISSING`；含 `VERSION` 与 `GIT_COMMIT`（证明白名单已删除） |
| 6 | 被测脚本不含白名单常量 | 正向 | 读 `scripts/check-env-example.mjs` 源码，断言**不含** `DEPLOY_INJECT_ONLY_WHITELIST` 字符串 |

> 负向 3 条（#1 / #2 / #5），满足「≥ 2 例负向」。
> **所有用例都在 tmpdir 内跑**，不触碰仓库里的真实 `.env.example`（`finally` 里 `fs.rmSync(root, {recursive:true, force:true})`）。
> 用例 #5 是本轮「白名单收敛」的行为级回归保护 —— 若将来有人把白名单加回来，该用例立即变红。

---

## 六、遗留问题（如实记录，未在本轮擅自处理）

### 遗留 1 —— `level: 'dev'` 与 `optional` 的取舍（已选 `optional`，留待主管裁定）

`PGADMIN_PORT` / `PGADMIN_EMAIL` / `PGADMIN_PASSWORD` / `REDIS_COMMANDER_PORT` **只**出现在
`deploy/docker/docker-compose.dev.yml`，生产编排不使用。初稿曾标 `'dev'`（语义上更准：catalog 既有 `dev` 语义，
表示「不要求出现在 `.env.production.example`」），但**改成了 `'optional'`**，理由：

- 任务书「必修项 1」明确要求这批条目的 `level` 按语义给 `required` / `recommended` / `optional`；
- `dev` 级别会让这 4 个变量**不进入 `.env.production.example`**，与「19 个变量两个示例文件都要落地登记」的登记口径不一致；
- 保留 `optional` 语义的同时，靠**分组标题 + note** 写明「仅开发环境」这一事实（信息不丢失）。

**影响**：`.env.production.example` 现有 4 个 dev-only 工具变量（pgAdmin / Redis Commander）。若主管认为
「生产示例文件不该出现 dev-only 工具」，请指示改为 `'dev'` —— **一行改动 + 重跑两个生成器**即可，不影响门禁结论。

### 遗留 2 —— `docs-index` 门禁仍红（属 R344-C / 主管收口，非本路）

`docs/INDEX.md` 自动区块已漂移。任务书写明「本轮**不**让子代理手改 INDEX」，且本轮新增报告文件本身也会加剧漂移。
留给主管统一 `node scripts/gen-docs-index.mjs --write`。

### 遗留 3 —— `ENCRYPTION_KEY` 与 `ENCRYPTION_MASTER_KEY` 是两套变量（**命名易踩坑，已在 catalog 说明中标注**）

grep 实测：`ENCRYPTION_KEY` 只被 `deploy/docker/docker-compose.prod.yml:41` 与
`deploy/kubernetes/configmap.yaml:89` 消费；源码侧用的是 `ENCRYPTION_MASTER_KEY`。
两者**语义不同、不可互换**，已在 catalog 说明里写「（编排层注入，与源码侧的 `ENCRYPTION_MASTER_KEY` 是两套变量，勿混用）」。
**未合并、未改名** —— 改名会破坏既有编排契约，超出本轮授权范围。

### 遗留 4 —— `GRAFANA_PASSWORD` 与 `GF_SECURITY_ADMIN_PASSWORD` 并存（编排层历史遗留，非本轮引入）

`deploy/docker/docker-compose.prod.yml:285` 用 `GF_SECURITY_ADMIN_PASSWORD=${GRAFANA_PASSWORD}`，
而 `monitoring/docker-compose.yml:108` 与 `deploy/scheduler/docker-compose.scheduler.yml:122` 用
`GF_SECURITY_ADMIN_PASSWORD=${GF_SECURITY_ADMIN_PASSWORD:?...}`（**直供、缺失即 compose 失败**）。
两者都要登记成 catalog 条目，但**生产上需要同时配两个变量**，存在重复配置的运维负担。
**本轮未做统一**（统一会改 compose 行为，超出授权范围），已在 catalog 说明中写明两者的区别。

### 遗留 5 —— 编排引用扫描目录仍是硬编码白名单（R343-A 在制品口径，未改）

`scripts/env-scan.mjs` 的 `DEPLOY_SCAN_DIRS` 是硬编码目录列表，`config/rate-limit.yaml`、
`.github/workflows/**` 等不在其内。**该文件是 R343-A 在制品，本轮禁止修改**，故只作为遗留记录。
影响面：`deploy/github/workflows/ci.yml` 里的 `VERSION` / `BUILD_DATE` / `GIT_COMMIT` 虽能被
`deploy/docker/docker-compose.prod.yml` 间接命中，但若将来只有 `.github/workflows/**` 引用某个变量，
`env-scan` 将**看不到**它 → 该变量不会进 `deployRefMissing`，守卫存在盲区。建议 R344-C 或后续轮次评估。

### 遗留 6 —— `check-env-example.mjs` 的「未被源码直接引用」提示不区分「编排消费」与「真未消费」

输出 41 个「未被 `src/` 直接引用」的变量，其中 **24 个被部署编排消费**（属预期保留项），
其余 17 个（`REDIS_TLS*` / `RATE_LIMIT_*` / `DASHSCOPE_API_KEY` / `MINIMAX_API_KEY` 等）是 `LEGACY_ONLY` 保留项。
两者混在同一句提示里，需要人工二次判读。R343-A 已加了「其中 N 个被部署编排消费」的计数提示，
本轮**未改**该文案（属 R343-A 在制品口径），仅在报告如实记录。

---

## 七、规则有效性反向验证（证明不是靠「放宽规则」变绿）

为排除「只是把示例文件塞满所以变绿」的假象，做了一次**破坏性反证**：

1. 把 catalog 里的 `POSTGRES_USER` 条目名改成 `POSTGRES_USER_REMOVED_FOR_PROBE`（模拟漏登记）；
2. 重跑两个生成器 → 该键从示例文件中消失；
3. 重跑 `node scripts/check-env-example.mjs`：

```
✖ ENV-DEPLOY-REF-MISSING: 1 个变量在示例文件中未声明（已在源码或编排中引用）:
   - POSTGRES_USER   (引用: )
exit 1
```

4. 立即还原 catalog 与三个生成物，`--check` 全部一致，门禁恢复 **exit 0**。

**结论**：catalog 登记确实是让门禁变绿的唯一原因，守卫的断言强度**未被削弱**。

---

## 八、纪律自检

- ✅ 未执行 `git commit` / `git add` / `git checkout` / `git reset` / `git clean`（全程只读 git 命令 + `git diff --stat`）
- ✅ 未修改 `scripts/env-scan.mjs` / `scripts/env-scan.test.mjs`（R343-A 在制品，只读参考）
- ✅ 未修改 `scripts/generate-env-examples.mjs` / `scripts/gen-env-doc-table.mjs` / `scripts/run-quality-gates.mjs`
- ✅ 未修改 `docs/QUALITY-GATES.md` / `docs/INDEX.md`
- ✅ 未触碰 `src/**` / `7zi-frontend/**` / `7zi-backend/**`
- ✅ 零新增依赖；未改 `package.json` / lockfile
- ✅ `.env.example` / `.env.production.example` / `docs/ENVIRONMENT-VARIABLES.md` **全部由生成器产出**，无手改
- ✅ 未新增任何白名单 / 豁免；`DEPLOY_INJECT_ONLY_WHITELIST` 被删除而非扩大
- ✅ `ENV-UNDECLARED` 语义未变
