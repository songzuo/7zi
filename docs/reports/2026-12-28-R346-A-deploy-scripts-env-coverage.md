# R346-A — deploy-scripts/** 纳入 env 守卫视野（编排扫描覆盖补齐）

- 日期：2026-12-28
- 路号：R346-A（Bug 修复 · 守卫盲区）
- 仓库：`/root/.openclaw/workspace`
- 结论：**已完成**。`deploy-scripts/**` 下的真实生产编排（v170 单机 + cluster 集群）已进入 env 守卫扫描范围；
  其引用但此前未登记的 **12 个变量**已逐个 grep 确认真实消费点后登记进 `scripts/env-catalog.mjs`，
  并由生成器重新产出 `.env.example` / `.env.production.example` / `docs/ENVIRONMENT-VARIABLES.md`。
  **未改动任何编排文件本身，未放宽任何规则，未新增豁免名单。**

---

## 一、根因与修复口径

### 1.1 根因（主管基线「根因 1」）

`scripts/env-scan.mjs` 的 `DEPLOY_SCAN_DIRS = ['deploy', 'monitoring']` 之外，
`deploy-scripts/` 整个目录不在编排扫描视野内：

- `deploy-scripts/docker/docker-compose.v170.yml` —— 真实生产编排（单机）
- `deploy-scripts/cluster/docker-compose.cluster.yml` —— 真实集群编排（三实例 + Redis 主从）

这意味着：**这两个文件里引用的变量，即使从未出现在 `.env.example` 里，也不会有任何门禁报红**。
守卫对该目录完全失明。

### 1.2 修复口径（只补事实，不改规则）

| 动作 | 说明 |
| ---- | ---- |
| 扩扫描根 | `DEPLOY_SCAN_DIRS` 增加 `'deploy-scripts'`。收集逻辑仍是「递归收 `.yml/.yaml`」，Dockerfile / `.sh` / `.template` **不收** |
| 逐个 grep 确认 | 12 个新变量全部用 `git grep` 定位到**具体文件 + 行号**，确认是真的消费点后才登记 |
| 登记 catalog | 新建分组「deploy-scripts 生产编排注入（v170 单机 / cluster 集群）」，示例值**一律空串** |
| 重新生成示例 | `node scripts/generate-env-examples.mjs` + `node scripts/gen-env-doc-table.mjs --write`（**只用生成器，未手改**） |
| 补单测 | `env-scan.test.mjs` +5 条、`check-env-example.test.mjs` +3 条（合计 8 条 ≥ 要求的 4 条） |

---

## 二、实测输出（逐条命令 + 原始结果）

### 2.1 扩扫描根后的编排引用全景

```
$ node -e "import('./scripts/env-scan.mjs').then(m=>{ ... collectDeploymentEnvRefs(process.cwd()) ... })"
files:
deploy-scripts/cluster/docker-compose.cluster.yml
deploy-scripts/docker/docker-compose.v170.yml
deploy/docker/docker-compose.dev.yml
deploy/docker/docker-compose.prod.yml
deploy/scheduler/docker-compose.scheduler.yml
docker-compose.dev.yml
docker-compose.staging.yml
docker-compose.yml
docker-compose.zero-downtime.yml
monitoring/alertmanager/alertmanager.yml
monitoring/docker-compose.yml
```

→ 根级 `docker-compose*.yml` 三层收集**未被打断**（`docker-compose.yml` / `.dev` / `.staging` / `.zero-downtime` 仍在集合内）。

### 2.2 扩扫描后、登记 catalog **之前**的缺失清单（这正是「正确的红」）

```
MISSING: ALERT_EMAIL_ENABLED ALERT_SLACK_ENABLED ALERT_SLACK_WEBHOOK
         APP1_PORT APP2_PORT APP3_PORT APP_PORT HTTPS_PORT HTTP_PORT
         REDIS_MASTER_PORT REDIS_REPLICA1_PORT REDIS_REPLICA2_PORT
```

对照主管基线预测（「`SMTP_HOST` / `APP_PORT` / `HTTP_PORT` / `HTTPS_PORT` / `REDIS_MASTER_PORT` /
`REDIS_REPLICA1_PORT` / `REDIS_REPLICA2_PORT` / `ALERT_SLACK_ENABLED` 等大概率未登记」）——
**预测全部命中，且恰好 12 个**，无多无少。

### 2.3 逐个 grep 确认真实消费点

```
$ git grep -n -- ALERT_EMAIL_ENABLED -- ':!botmem'
deploy-scripts/docker/docker-compose.v170.yml:50:      - ALERT_EMAIL_ENABLED=${ALERT_EMAIL_ENABLED:-true}
deploy-scripts/scripts/health-check-v170.sh:223:if [[ -n "$ALERT_EMAIL_ENABLED" ]] || ...

$ git grep -n -- ALERT_SLACK_ENABLED -- ':!botmem'
deploy-scripts/docker/docker-compose.v170.yml:51:      - ALERT_SLACK_ENABLED=${ALERT_SLACK_ENABLED:-false}
deploy-scripts/scripts/health-check-v170.sh:223:if [[ -n "$ALERT_EMAIL_ENABLED" ]] || ...

$ git grep -n -w -- ALERT_SLACK_WEBHOOK -- ':!botmem'
deploy-scripts/docker/docker-compose.v170.yml:52:      - ALERT_SLACK_WEBHOOK=${ALERT_SLACK_WEBHOOK:-}
deploy-scripts/docker/docker-compose.v170.yml:195:      - ALERT_SLACK_WEBHOOK=${ALERT_SLACK_WEBHOOK:-}

$ git grep -n -- '\bAPP_PORT\b' -- ':!botmem'
deploy-scripts/docker/docker-compose.v170.yml:29:      - '${APP_PORT:-3000}:3000'

$ git grep -n -- APP1_PORT -- ':!botmem'
deploy-scripts/cluster/docker-compose.cluster.yml:28:      - '${APP1_PORT:-3001}:3000'
deploy-scripts/cluster/docker-compose.cluster.yml:331:      - APP_PORTS=${APP1_PORT:-3001},${APP2_PORT:-3002},${APP3_PORT:-3003}

$ git grep -n -- HTTP_PORT -- ':!botmem'
deploy-scripts/docker/docker-compose.v170.yml:147:      - '${HTTP_PORT:-80}:80'
deploy-scripts/cluster/docker-compose.cluster.yml:281:      - '${HTTP_PORT:-80}:80'

$ git grep -n -- HTTPS_PORT -- ':!botmem'
deploy-scripts/docker/docker-compose.v170.yml:148:      - '${HTTPS_PORT:-443}:443'
deploy-scripts/cluster/docker-compose.cluster.yml:282:      - '${HTTPS_PORT:-443}:443'

$ git grep -n -- REDIS_MASTER_PORT -- ':!botmem'
deploy-scripts/cluster/docker-compose.cluster.yml:194:      - '${REDIS_MASTER_PORT:-6379}:6379'

$ git grep -n -- REDIS_REPLICA1_PORT -- ':!botmem'
deploy-scripts/cluster/docker-compose.cluster.yml:221:      - '${REDIS_REPLICA1_PORT:-6380}:6379'

$ git grep -n -- REDIS_REPLICA2_PORT -- ':!botmem'
deploy-scripts/cluster/docker-compose.cluster.yml:251:      - '${REDIS_REPLICA2_PORT:-6381}:6379'
```

**关键佐证**：这 12 个变量**全部**在 `deploy-scripts/**` 里有真实消费点，没有一个是「凭名字猜」登记的。
其中 `ALERT_EMAIL_ENABLED` / `ALERT_SLACK_ENABLED` 还被 `deploy-scripts/scripts/health-check-v170.sh:223`
的健康检查读取 —— 说明它们确实是**用户需要配置**的开关，不是脚本局部变量。

### 2.4 已在 catalog 的变量：**只确认、不改说明**

主管点名的这些变量本来就在 catalog 里，扩扫描后只是**被扫描到了**（此前扫描不到）：

| 变量 | catalog 原状态 | 扩扫描后 |
| ---- | -------------- | -------- |
| `REDIS_PASSWORD` | 已在「缓存与限流」组 | 被 `docker-compose.v170.yml:56,115,117` + `cluster.yml:198,225,255` 引用，**说明未改** |
| `SENTRY_DSN` | 已在「可观测性」组 | 被 `docker-compose.v170.yml:45` 引用，**说明未改** |
| `SMTP_PASS` | 已在「第三方 API — 通知与告警通道」组 | 被 `docker-compose.v170.yml:194` 引用，**说明未改** |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` | 同上 | 被 `docker-compose.v170.yml:191-193` 引用，**说明未改** |
| `GRAFANA_USER` / `GRAFANA_PASSWORD` / `GRAFANA_PORT` | 已在「监控与运维（容器编排注入）」组 | 被 `docker-compose.v170.yml:250,251,245` 引用，**说明未改** |
| `PROMETHEUS_PORT` | 同上 | 被 `docker-compose.v170.yml:225` 引用，**说明未改** |
| `REDIS_PORT` | 已在「缓存与限流」组 | 被 `docker-compose.v170.yml:106` 引用，**说明未改** |
| `VERSION` | 已在「CI 构建注入」组 | 被 `cluster.yml:23,80,137,321` 引用，**说明未改** |

### 2.5 重新生成示例（只用生成器）

```
$ node scripts/generate-env-examples.mjs
✔ 已生成 .env.example（346 个变量）
✔ 已生成 .env.production.example（315 个变量）

$ node scripts/gen-env-doc-table.mjs --write
✓ 已更新 docs/ENVIRONMENT-VARIABLES.md（325 个变量 / 26 组）
```

人工过目 `git diff .env.example .env.production.example docs/ENVIRONMENT-VARIABLES.md`：
- 新增条目**示例值一律为空串**（`APP_PORT=` / `APP1_PORT=` / `HTTP_PORT=` / `REDIS_MASTER_PORT=` / `ALERT_SLACK_WEBHOOK=` …），
  **无任何真实口令**；
- 端口类的 compose 默认值（3000/3001/3002/3003/80/443/6379/6380/6381）写在**说明文字**里，不落在值位；
- UTF-8 中文正常（`cat -A` 校验过，表格单元格转义正常，管道符无破格）。

### 2.6 验收命令实测结果

| 命令 | 实测结果 |
| ---- | -------- |
| `node scripts/check-env-example.mjs` | **exit 0**，`✔ 检查通过。`（`.env.example` 声明 346 缺失 0；`.env.production.example` 声明 315 缺失 0） |
| `node --test scripts/env-scan.test.mjs scripts/env-scan-catalog.test.mjs scripts/check-env-example.test.mjs` | **# tests 50 / # pass 50 / # fail 0** |
| `node scripts/ci/run-script-tests.cjs` | **# tests 474 / # pass 474 / # fail 0**（exit 0） |
| `node scripts/run-quality-gates.mjs --only env-example-consistency` | **PASS**（924ms） |
| `node scripts/run-quality-gates.mjs --only env-examples-generated` | **PASS**（934ms） |
| `node scripts/run-quality-gates.mjs --only env-doc-table` | **PASS**（160ms） |

---

## 三、变更文件清单

### 3.1 本任务实际改动（7 个）

| 文件 | 改动 | 性质 |
| ---- | ---- | ---- |
| `scripts/env-scan.mjs` | `DEPLOY_SCAN_DIRS` 增加 `'deploy-scripts'` + 注释说明为何不收 `.sh` / Dockerfile | 扩扫描根 |
| `scripts/env-catalog.mjs` | 新增分组「deploy-scripts 生产编排注入（v170 单机 / cluster 集群）」+ 12 条条目 | 补事实 |
| `scripts/env-scan.test.mjs` | +5 条 R346-A 单测（含真实仓库断言 + tmpdir 夹具） | 补单测 |
| `scripts/check-env-example.test.mjs` | +3 条 R346-A 单测（deploy-scripts / cluster 缺失报红 + `.sh` 不误报） | 补单测 |
| `.env.example` | 生成器产出（+154 行）：新增 5 个分组条目块 | **生成器产出** |
| `.env.production.example` | 生成器产出（+154 行）：同上 | **生成器产出** |
| `docs/ENVIRONMENT-VARIABLES.md` | 生成器产出（+73 行）：新增 2 个分组小节 | **生成器产出** |
| `docs/reports/2026-12-28-R346-A-deploy-scripts-env-coverage.md` | 本报告（新增） | 交付物 |

### 3.2 未改动（明确核对）

- `deploy-scripts/**` —— **零改动**（编排文件本身一个字未动，`git status` 中无 deploy-scripts 条目）
- `src/**`、`7zi-backend/**`、`7zi-frontend/**`、`deploy/**`、`monitoring/**`
- `scripts/run-quality-gates.mjs`、`scripts/generate-env-examples.mjs`、`scripts/gen-env-doc-table.mjs`
- `docs/INDEX.md`、`docs/QUALITY-GATES.md`
- `scripts/check-env-example.mjs` —— 本轮**无需改动**（编排引用判定逻辑与目录无关，改扫描根即生效）。
  该文件在 `git status` 中显示为 M，是 **R343-A/R344-A 前序在制品**，本任务未触碰。
- 工作区原有的 9 个 modified 文件 + 8 个未跟踪文件**全部保留**，未覆盖、未清理。

### 3.3 未提交

按全局铁律，本任务**未执行** `git commit` / `git add` / `git checkout --` / `git reset` / `git clean`。

---

## 四、规则有效性反证（证明不是「把示例塞满」蒙混过关）

### 4.1 反证方法

在 **`/tmp` 的隔离副本**里做（**绝不真改仓库里的 `.env.example`**）：
1. 复制 `check-env-example.mjs` / `env-scan.mjs` / `env-catalog.mjs` / `generate-env-examples.mjs` 到 tmp 的 `scripts/`；
2. 复制 `deploy-scripts/docker/docker-compose.v170.yml` 与 `deploy-scripts/cluster/docker-compose.cluster.yml` 到 tmp；
3. 基线：生成 + 检查 → **exit 0**，`APP_PORT=` 在示例中；
4. 把 catalog 里的 `APP_PORT` **改名**为 `APP_PORT_RENAMED`；
5. 重跑生成器 → 检查 → 必须报红；
6. 删除 tmp 副本。

### 4.2 反证实测输出

```
# 基线
$ node scripts/generate-env-examples.mjs
✔ 已生成 .env.example（346 个变量）
✔ 已生成 .env.production.example（315 个变量）
$ node scripts/check-env-example.mjs; echo "baseline exit=$?"
baseline exit=0
$ grep -c '^APP_PORT=' .env.example
1

# 改名后
$ sed -i "s/\['APP_PORT', /['APP_PORT_RENAMED', /" scripts/env-catalog.mjs
$ grep -n "APP_PORT_RENAMED" scripts/env-catalog.mjs
472:      ['APP_PORT_RENAMED', '应用容器对宿主机发布的端口。消费点：…（${APP_PORT:-3000}:3000，compose 默认值 3000）', 'recommended', ''],

$ node scripts/generate-env-examples.mjs >/dev/null
$ grep -c '^APP_PORT=' .env.example
0            ← 改名后该键从示例中消失
$ grep -c '^APP_PORT_RENAMED=' .env.example
1

$ node scripts/check-env-example.mjs 2>&1 | grep -E 'ENV-DEPLOY-REF-MISSING|APP_PORT'
✖ ENV-DEPLOY-REF-MISSING: 1 个变量在示例文件中未声明（已在源码或编排中引用）:
   - APP_PORT   (引用: )
exit=1
```

### 4.3 反证结论

- catalog 里**没有**该键 → 示例文件里**立刻**消失（`grep -c` 从 1 → 0）；
- 但编排文件里**仍然引用** `${APP_PORT}` → `check-env-example` **立刻报红**（`ENV-DEPLOY-REF-MISSING`，exit 1）。

**这证明门禁是「按编排实际引用」判定的，不是「示例文件里有就放行」。**
反证全程只在 tmp 副本进行；仓库侧复核：

```
$ grep -c "'APP_PORT'" scripts/env-catalog.mjs
1
$ grep -c '^APP_PORT=' .env.example
1
$ node scripts/check-env-example.mjs >/dev/null 2>&1; echo "repo check exit=$?"
repo check exit=0
```

### 4.4 第二重反证：编排引用 → 示例缺失必然报红（单测固化）

`scripts/check-env-example.test.mjs` 新增 3 条把这条因果关系**固化成回归护栏**：

| 用例 | 断言 |
| ---- | ---- |
| `deploy-scripts` 编排引用 `${DEPLOY_SCRIPTS_ONLY_VAR}`，示例缺失 | exit **1** + 输出含 `ENV-DEPLOY-REF-MISSING` + 点名变量 |
| `deploy-scripts/cluster` 编排引用 `${CLUSTER_ONLY_PORT:-3001}`，示例缺失 | exit **1** + `ENV-DEPLOY-REF-MISSING` + 点名变量 |
| `deploy-scripts/scripts/*.sh` 里 `${SH_LOCAL_VAR:-myapp}` | exit **0**，输出**不含** `SH_LOCAL_VAR`（shell 局部变量不误报） |

### 4.5 第三重反证：新增单测在修复前必须失败（回归有效性）

在 tmp 副本里把 `DEPLOY_SCAN_DIRS` 还原为 `['deploy', 'monitoring']`（即**修复前**的状态），
再跑新增用例 —— 实测**必须失败**：

```
# env-scan.test.mjs（DEPLOY_SCAN_DIRS 还原为 ['deploy','monitoring']）
not ok 16 - env-scan: R346-A —— deploy-scripts 下的编排 YAML 被收集（真实仓库）
not ok 17 - env-scan: R346-A —— deploy-scripts/docker/docker-compose.v170.yml 里的 ${SMTP_HOST} 能被扫到（真实仓库）
not ok 18 - env-scan: R346-A —— deploy-scripts 临时目录里的 ${FOO_BAR} 被识别为编排引用
not ok 19 - env-scan: R346-A —— deploy-scripts/scripts/*.sh 里的 ${APP_NAME:-myapp} 不被算作编排引用
not ok 20 - env-scan: R346-A —— 扩目录后仓库根的 docker-compose.yml 仍被扫到（三层收集不回归）
# tests 20 / # pass 15 / # fail 5

# check-env-example.test.mjs（同上）
not ok 13 - CLI: 负向 —— deploy-scripts 编排引用 ${VAR} 但示例文件缺失 → exit 1 且输出含 ENV-DEPLOY-REF-MISSING
not ok 14 - CLI: 负向 —— deploy-scripts/cluster 编排引用 ${VAR} 但示例文件缺失 → exit 1 且输出含 ENV-DEPLOY-REF-MISSING
# tests 15 / # pass 13 / # fail 2
```

（第三条 `check-env-example` 用例——「`.sh` 局部变量不误报」——在修复前**也通过**，
因为它断言的是「**不得**出现」，属于回归护栏而非失效检测用例，符合预期。）

恢复 `DEPLOY_SCAN_DIRS = ['deploy', 'monitoring', 'deploy-scripts']` 后全部转绿（50/50）。

---

## 五、新增单测清单

### `scripts/env-scan.test.mjs`（+5）

1. `deploy-scripts` 下的编排 YAML 被收集（真实仓库断言 `collectDeploymentFiles(REPO_ROOT)`）
2. `deploy-scripts/docker/docker-compose.v170.yml` 里的 `${SMTP_HOST}` 能被扫到（真实仓库，断言行号 191）
3. tmpdir 负向对照：`deploy-scripts/x.yml` 里的 `${FOO_BAR}` 被识别为编排引用
4. `deploy-scripts/scripts/*.sh` 里的 `${APP_NAME:-myapp}` **不被**算作编排引用
5. 扩目录后根级 `docker-compose.yml` **仍被**扫到（三层收集不回归）

### `scripts/check-env-example.test.mjs`（+3）

1. `deploy-scripts` 编排引用 `${VAR}` 且示例缺失 → exit 1 + `ENV-DEPLOY-REF-MISSING`
2. `deploy-scripts/cluster` 编排引用 `${VAR}` 且示例缺失 → exit 1 + `ENV-DEPLOY-REF-MISSING`
3. `deploy-scripts/scripts/*.sh` 里的 `${SH_LOCAL_VAR:-default}` 不算引用 → exit 0

合计 **8 条**（要求 ≥ 4）。

---

## 六、仍未覆盖的盲区（诚实登记）

### 盲区 1：`.github/workflows/**` 未纳入（**本轮按任务书原则不扩**）

任务书明确要求本轮原则上不扩 CI 目录。本轮**未扩**，理由如下（供后续决策）：

- CI workflow 里大量 `${BUILD_SIZE}` / `${PERF_SCORE}` / `${{ matrix.node }}` 之类**是脚本局部变量 / GitHub Actions 表达式**，
  纳入会立刻制造几十条误报，且需要逐条豁免 → 违背「不靠豁免换绿灯」的原则；
- 且 CI 里的变量绝大多数**不是用户要配置的环境变量**，与「生产配置漏配」这一风险模型不同源。

> 若将来要扩，正确做法**不是**加目录，而是加一层「CI 表达式解析器」：识别 `${{ ... }}` 为 Actions 表达式、
> 区分 `env:` 块与 `run:` 块内的 shell 局部变量，只取真正的 workflow 级 `env:` 键。

### 盲区 2：`deploy-scripts/` 下的非 YAML 编排载体未覆盖

- `deploy-scripts/docker-compose.yml.template` —— 扩展名 `.template`，**不是** `.yml/.yaml`，当前收集器不收。
  实测该文件内容为**通用模板**（`myapp:latest`、`myapp-app`、端口硬编码 `3000:3000`），
  **无任何 `${VAR}` 插值** → 纳入也无新事实可补；但**若将来有人往模板里加 `${VAR}`，守卫会看不见**。
- `deploy-scripts/scripts/*.sh`（health-check / rollback / verify-deployment 等）—— 按任务书要求**有意不纳入**。
  这些脚本里的 `${VAR:-default}` 是**脚本局部变量**；但它们也会**读取**宿主环境变量（如 `ALERT_EMAIL_ENABLED`），
  这类「脚本读取宿主 env」目前**没有**被守卫覆盖（守卫只看「编排定义变量」，不看「脚本消费变量」）。
- `deploy-scripts/Dockerfile.templates/**`、`deploy-scripts/docker/Dockerfile.v170`、`Dockerfile.production` —— **有意不纳入**
  （Dockerfile 的 `ARG`/`ENV` 是镜像内变量，不是宿主需要配置的 env）。同理 `deploy/docker/Dockerfile` 里的
  `ARG BUILD_DATE/GIT_COMMIT/VERSION` 也不在扫描范围（它们是靠 compose `build.args` 间接进入的，已在 catalog 登记）。

### 盲区 3：`deploy-scripts/docker/docker-compose.prod.yml` 零引用但有**硬编码口令风险面**

该文件**不含任何 `${VAR}`**，故扫描零命中。它同时**不含任何真实口令**（`NODE_ENV=production` / `PORT=3000` 是字面量），
故当前无缺口。但它用的是**另一个** compose 文件名（`docker-compose.prod.yml`），与 `deploy/docker/docker-compose.prod.yml`
同名不同目录 —— **两个文件语义容易混淆**，属于**文档/命名层面的隐患**，非 env 守卫盲区，未处理。

### 盲区 4：`env_file:` 指向的外部文件内容不可见

`docker-compose.v170.yml:60-61` 与 `cluster.yml:36-37,93-94,150-151` 都有：

```yaml
env_file:
  - ../../.env.production
```

`env_file` 引入的是**整份文件**，扫描器无法（也不应）解析其内容 —— `.env.production` 是真实值文件，
守卫铁律「绝不读取真实值文件」不允许打开它。因此**通过 env_file 隐式注入、但从未在任何 YAML 里出现 `${VAR}` 的变量**，
对守卫是不可见的（例如 `.env.production` 里若有一个 `FOO` 而 YAML 里没人引用它，守卫不会知道它被容器消费了）。
这是**有意保留的盲区**，需靠「人工维护 catalog + 部署清单」补齐，不是本轮能机械解决的。

### 盲区 5：compose 的 `environment:` **字面量**赋值不计入引用（**设计如此，不改**）

`- PORT=3000`（字面量）不算编排引用（容器侧常量，不是用户要配的变量）。这条规则在 R339 起就有对应单测
（`负向测试 - compose - NAME=value 不计入`），本轮**未改动**。

---

## 七、对主管基线的偏差声明

- 主管基线预测「扩扫描后**会转红**」→ **实测确实转红**（12 个缺失），
  本轮按任务书要求**通过补齐事实转绿**，而非放宽规则。
- 主管基线列出 24 个变量，其中 `REDIS_PASSWORD` / `SENTRY_DSN` / `SMTP_PASS` 已在 catalog —— **与实测一致**，
  本轮**只确认、不改说明**。
- 主管基线未提及 `ALERT_EMAIL_ENABLED`（只点名了 `ALERT_SLACK_ENABLED`）——
  实测它**同样未登记**，且同样来自 `docker-compose.v170.yml:50`，
  已一并登记（否则门禁仍然红）。

---

## 八、验收复现清单（主管可直接实跑）

```bash
cd /root/.openclaw/workspace
node scripts/check-env-example.mjs                                   # exit 0
node --test scripts/env-scan.test.mjs scripts/env-scan-catalog.test.mjs scripts/check-env-example.test.mjs
                                                                       # # tests 50 / # fail 0
node scripts/ci/run-script-tests.cjs                                 # # tests 474 / # fail 0
node scripts/run-quality-gates.mjs --only env-example-consistency   # PASS
node scripts/run-quality-gates.mjs --only env-examples-generated     # PASS
node scripts/run-quality-gates.mjs --only env-doc-table              # PASS
```

**未提交**：按铁律留给主管统一入库。
