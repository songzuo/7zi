# 安全与部署配置巡检报告 — 2026-12-13

> 子代理 D（安全与部署配置巡检） · 工作目录 `/root/.openclaw/workspace`
> 方法约束：遵守 AGENTS.md 铁律；只看 `.gitignore` 覆盖与 `git check-ignore` / `git ls-files`（文件名）、文件权限元数据、`ss` 监听状态、部署/监控配置的脱敏分类（仅输出 文件:行号:字段名:分类，**不输出、不记录任何真实密钥/密码值**）；未做任何 git 写操作；未修改 `.env.production`。

## 总体结论

| 维度 | 评级 | 说明 |
|---|---|---|
| .gitignore / .dockerignore 覆盖、真实 env 是否入库 | **低风险（良好）** | 规则完整，真实 env 未被跟踪，权限 600 |
| 被跟踪部署配置中的字面量口令/密钥 | **高风险** | 多处（见 §2.1），需主人批准后轮换+外置，禁止直接 force-push 改历史 |
| 监控/调度栈端口暴露 | **高风险** | 多个管理面端口默认绑 `0.0.0.0`，且本机实测已有多个在全网卡监听（见 §2.2） |
| 容器特权/宿主挂载、脚本 SSH 习惯 | **中风险** | cAdvisor `privileged`、docker.sock 发现、sshpass+不校验主机密钥（见 §2.3） |
| **综合风险等级** | **高** | 主要由 §2.1 + §2.2 驱动；未发现已入库的真实 `.env*` 文件，此项为加分项 |

---

## 1. .gitignore 与敏感文件（只查是否忽略，未读密钥值）

### 1.1 覆盖情况（良好）

根 `.gitignore` 已覆盖（节选规则类别）：

- 环境文件：`.env`、`.env.*`（含 `.env.production`）、`*.env`、`.env.secrets` / `.env.secrets.*`，例外仅 `!.env.example`、`!.env.*.example`、`!.env.docker.example`、`!*.env.example`；
- 子模块纵深防御：`botmem/**/.env`、`botmem/**/.env.*`（已加注释说明父仓规则不自动进子模块的坑）；
- 凭据类：`*secret*`、`*credential*`、`credentials*.json`、`service-account*.json`、`.netrc`、`.kube/`、`kubeconfig` 系列变体、`*.tfstate`、`*.keystore/*.jks/*.jceks`、`*.pem/*.key/*.p12/*.pfx`、`.aws/credentials`、`.gnupg/`、`auth.json`、`token*.json`、`.envrc`、`.ssh/`；
- 监控密钥目录：`monitoring/prometheus/secrets/*`（仅留 `*.example`）。

`.dockerignore` 同步排除 `.env`、`.env.*`、`.env.secrets*`（仅留 example），可防止真实 env 被打进镜像层。

`git check-ignore -v` 实测命中（仅显示规则与路径，不含值）：

- `.env.production` → `.gitignore: .env.*`
- `.env.secrets` → `.gitignore: *secret*`（另有 `.env.secrets` 专门规则）
- `.env.local`、`.env` → `.env.*` / `*.env`

### 1.2 是否被跟踪（良好）

- `git ls-files` 中 env 类文件**仅** `*.example`（根目录、`7zi-backend/`、`7zi-frontend/`、`deploy/`、`monitoring/prometheus/secrets/metrics_token.example` 等），无真实 `.env` / `.env.production` / `.env.secrets`。
- `git status --ignored` 显示 `.env.production`、`.env.secrets` 为 `!!`（被忽略），符合 AGENTS.md 铁律第 4 条（`.env.production` 不跟上游、仅靠 `.gitignore` 排除）。
- 子模块 `botmem`（`https://github.com/songzuo/botmem.git`）：子模块内 `.gitignore` 含 `*.env` / `.env*`，实测 `projects/auth/.env`、`bot6/moltbook-gateway/.env`、`moltbook-gateway/.env`、`monitoring/.env` 均被子模块规则忽略且未被子模块跟踪，`git status` 无 env 类未跟踪文件泄漏。

### 1.3 文件权限（总体良好，2 处例外）

权限 600（root:root，良好）：根 `.env.production`、`.env.secrets`、`.env.test`，`7zi-frontend/.env`、`7zi-frontend/.env.production`、`7zi-backend/.env`、`botmem/moltbook-gateway/.env`、`botmem/monitoring/.env`。

**例外（中风险，见 §2.4）**：以下 2 个未被跟踪、已被忽略的 env 文件为 644 全局可读：

- `botmem/projects/auth/.env`
- `botmem/bot6/moltbook-gateway/.env`

---

## 2. 部署 / 监控配置风险（脱敏分类，值一律不回显）

扫描范围：`docker-compose*.yml`、`Dockerfile`、根 `7zi-nginx.conf`、`deploy/`（docker / kubernetes / helm / scheduler / github workflows）、`monitoring/`（docker-compose、prometheus、alertmanager、grafana、loki、promtail、health-service、scripts）、`scripts/*.sh` 共 159 个候选文件。分类只区分：环境变量引用 / 占位符 / 字面量（值已隐去）。

### 2.1 【高】被跟踪文件中的字面量口令/密钥（需主人批准后处理）

以下文件均被 git 跟踪，命中的是**字面量值**（不是 `${VAR}` 引用、不是空值/占位符；行的完整值在本次巡检中未读取、未回显，请主人按字段名在本地自行核对是否为真实凭据或仅为默认示例口令——即便只是默认口令，也不应原样部署到生产）：

| 文件:行 | 字段 | 所在对象 |
|---|---|---|
| `deploy/kubernetes/configmap.yaml:77` | `POSTGRES_PASSWORD` | `kind: Secret`（`stringData`，约 67–102 行） |
| `deploy/kubernetes/configmap.yaml:80` | `REDIS_PASSWORD` | 同上 |
| `deploy/kubernetes/configmap.yaml:83` | `JWT_SECRET` | 同上 |
| `deploy/kubernetes/configmap.yaml:86` | `SESSION_SECRET` | 同上 |
| `deploy/kubernetes/configmap.yaml:89` | `ENCRYPTION_KEY` | 同上（分类为字面量，建议一并核查） |
| `monitoring/alertmanager/alertmanager.yml:7` | `smtp_auth_password` | 文件头注释自称“占位，等主人填真实凭据”，但脱敏分类为非占位字面量，建议核查 |
| `monitoring/docker-compose.yml:104` | `GF_SECURITY_ADMIN_PASSWORD`（Grafana 管理员） | 字面量 |
| `deploy/scheduler/docker-compose.scheduler.yml:124` | `GF_SECURITY_ADMIN_PASSWORD` | 字面量（与上一处不是同一值，hash 比对不同，未回显） |
| `deploy/helm/openclaw/values.yaml:273` | `postgresql.auth.postgresPassword` | 字面量 |
| `deploy/helm/openclaw/values.yaml:275` | `password`（postgresql.auth） | 字面量 |
| `deploy/helm/openclaw/values.yaml:294` | `password`（redis.auth 等块） | 字面量 |
| `deploy/helm/openclaw/values.yaml:324` | `grafana.adminPassword` | 字面量 |

对照组（良好写法，供迁移目标参考）：

- `deploy/docker/docker-compose.prod.yml:34,107,285`、`deploy/docker/docker-compose.dev.yml:84,136`、`deploy/github/workflows/ci.yml:162` 均为 `${VAR}` 环境变量引用（无字面量默认口令）；
- `deploy/kubernetes/configmap.yaml` 中 `SENTRY_DSN`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、OAuth 相关字段为占位/空值（良好）；
- `monitoring/docker-compose.yml:77` 的 `ALERTMANAGER_SMTP_PASSWORD` 为 `${VAR}` 引用、默认部分为空（良好），但上游 `alertmanager.yml:7` 又有一份字面量，形成“两处来源”，易漂移。

风险说明：`configmap.yaml` 的注释已写明“生产环境应使用 Sealed Secrets 或 External Secrets”，但该 Secret 仍以明文 `stringData` 随仓跟踪。若其中任何一项是真实/被复用的凭据，应视为已经暴露在所有能读到该仓的副本/历史中，**应先轮换、再移除明文**（顺序见 §3 第 P0 项）。历史上是否曾提交过这些字面量、是否还需处理 git 历史，须主人批准后另行审计，本子代理未做任何历史改写。

### 2.2 【高】监控/调度管理面端口默认全网卡绑定，且本机实测在监听

配置层（compose 文件中未写 `127.0.0.1:` 前缀，即默认绑 `0.0.0.0`）：

| 文件 | 服务 → 端口 |
|---|---|
| `monitoring/docker-compose.yml` | Prometheus `9090:9090`（:50）、Alertmanager `9093:9093`（:82）、Grafana `3001:3000`（:117）、Loki `3100:3100`（:145）、node-exporter `9101:9100`（:197）、cAdvisor `8080:8080`（:228）、Pushgateway `9091:9091`（:250）、health-service `8085:8085`（:271） |
| `deploy/scheduler/docker-compose.scheduler.yml` | scheduler `3001:3001`（:21）、**Redis `6379:6379`（:72）**、Prometheus `9090:9090`（:97）、Grafana `3002:3000`（:121） |

本机 `ss -tln` 实测（与上表互证，当前主机确有以下进程在全网卡/通配地址监听；仅列端口与进程名，不含任何凭据）：

- `0.0.0.0:9091`（docker-proxy）、`*:9090`（prometheus）、`*:9093` / `*:9094`（prometheus-alertmanager）、`0.0.0.0:3001`（docker-proxy）、`0.0.0.0:3100`（docker-proxy）、`0.0.0.0:8080`（docker-proxy）、`0.0.0.0:8085`（docker-proxy）、`0.0.0.0:9100`（python3）、`0.0.0.0:9101`（docker-proxy）、`*:9110`（prometheus-node-exporter）。
- 相对良好：宿主机原生 Redis 实际仅 `127.0.0.1:6379`；OpenClaw gateway 仅 `127.0.0.1:18789/18791/18792`。说明 scheduler compose 里的 Redis `6379` 全网卡映射若被启用，将是明显降级（Redis 直接暴露面最大）。

注：本次未检查云安全组/防火墙规则，端口“在全网卡监听”是否可从公网直达取决于外层防火墙，主人应按 §3 P0 在防火墙与编排两层同时收敛。另注意根 `docker-compose*.yml`、`deploy/docker/docker-compose.prod.yml:200-201` 的 `80:80`、`443:443` 属对外网站/Nginx，属预期暴露；根 `7zi-nginx.conf` 为 80→443 跳转 + 443 反代前端，写法正常。

### 2.3 【中】容器特权、宿主套接字与脚本习惯

- `monitoring/docker-compose.yml:218` `privileged: true`（cAdvisor，:214-219 上下文，另有 `/dev/kmsg` 设备挂载）。cAdvisor 在某些部署确需较高权限，但 `privileged` 一旦容器逃逸即等同宿主 root，建议收敛到最小设备/能力（见 §3 P1）。
- `monitoring/promtail/promtail-config.yaml:18` 通过 `unix:///var/run/docker.sock` 做 Docker 日志发现。docker.sock 挂载/可达即近似宿主 root 权限（可通过 API 新建特权容器）；应确认实际挂载为只读、且 promtail 不对外暴露可控接口。
- `scripts/health-check.sh` 多处（115–351 行）以 `sshpass -p "${SSH_PASSWORD}"` + `ssh -o StrictHostKeyChecking=no` 巡检服务器：密码本身是环境变量引用（**未硬编码**，良好），但 `sshpass -p` 会让密码在巡检期间出现在进程列表中，且关闭主机密钥校验不防中间人。`scripts/disk-cleanup.sh:18` 的 `rm -rf` 对象为 pnpm store 路径，未见裸删根目录，风险较低；`scripts/disk-monitor.sh:28` 的 `rm -rf` 仅出现在提示文案中，非实际删除语句。
- 部署脚本 `monitoring/scripts/deploy.sh:60` 的 `SMTP_PASSWORD` 分类为占位示例（良好）。各 `*.example` env 文件中的 password 字段为模板占位，不计风险（已排除）。

### 2.4 【中】世界可读的本地 env 文件

- `botmem/projects/auth/.env`、`botmem/bot6/moltbook-gateway/.env` 均为 644 且同机其他本地用户可读。两者均未被父仓/子模块跟踪、均被忽略（不会进 git），风险限于本机多用户/备份/同步盘场景。建议 `chmod 600`（需主人批准后执行，本子代理未改动权限）。
- 其余抽查的真实 env 文件均为 600（见 §1.3），无问题。

---

## 3. 需要主人批准的修复项（按优先级；本子代理未执行任何修复）

> 以下均需主人逐项批准后再由主代理/专人执行。涉及轮换与改历史的事项尤其不得擅自操作（AGENTS.md 禁 force push / 删分支 / 未备份 reset）。

### P0 — 先止血（涉及凭据轮换 / 暴露面，须主人确认后做）

1. **核查并轮换 §2.1 全部字面量**（`configmap.yaml` 的 POSTGRES/REDIS 口令、JWT/SESSION/ENCRYPTION 密钥、Alertmanager SMTP 口令、两处 Grafana 管理员口令、Helm postgresql/redis/grafana 口令）：先在本地核对是“真实凭据”还是“默认示例”；真实者一律轮换；随后把跟踪文件中的明文改为 `${VAR}` 引用或 `*.example` 占位，并接入 Sealed Secrets / External Secrets / 部署环境变量注入。是否进一步处理 git 历史（已提交过的旧值）须主人单独批准并先建留档分支——默认只走“轮换 + 去明文 + 快进同步”，不改写历史。
2. **收敛监控/调度端口暴露**：将 `monitoring/docker-compose.yml` 与 `deploy/scheduler/docker-compose.scheduler.yml` 的管理面映射改为 `127.0.0.1:<port>:<port>` 或仅加入内部 docker network、经带鉴权的反代访问；**Redis `6379` 必须取消对外映射**（仅内网/仅回环）。同时核查云安全组/主机防火墙，逐个放行或封禁 `9090/9091/9093/9100/9101/9110/3001/3100/8080/8085`（以 §2.2 实测清单为准）。改 compose 属部署变更，须批准后在维护窗口执行并回归健康检查。

### P1 — 加固（建议本轮排期）

3. **cAdvisor 与 Promtail 最小权限**：评估去掉 `privileged: true`（改用必要的 capabilities 与只读设备挂载）；确认 docker.sock 挂载为只读、promtail 仅做日志发现不暴露管理 API。
4. **脚本 SSH 改造**：`scripts/health-check.sh` 等巡检脚本由 `sshpass -p` 改为密钥登录（专用只读巡检密钥），并把 `StrictHostKeyChecking=no` 改为校验 `known_hosts`（先固定指纹再开启）。
5. **本地 env 权限修正**：对 §2.4 的两个 644 文件 `chmod 600`，并顺手复查其余副本（网络盘/本机副本）的同名文件权限。

### P2 — 长效（防复发）

6. 在 CI 增加 secret 扫描（如 gitleaks 类）拦截“被跟踪文件中出现字面量口令/密钥”，并把“新增真实 env 必须被忽略 + 权限 600”写入部署检查清单；`*.example` 继续保留为唯一可入库的 env 模板。
7. 统一口径：Grafana/Postgres/Redis/SMTP 等口令只允许通过单个环境变量源注入，禁止 compose、Helm values、Alertmanager 配置、K8s Secret 模板四处各填一份（§2.1 的多源正是风险所在）。

---

## 4. 本次巡检未覆盖 / 边界

- 未读取任何 `.env*` 真实文件的值，未回显任何口令/密钥（含 Helm values、Alertmanager、K8s Secret 中的值）；§2.1 的“字面量”结论来自脱敏分类，主人须在本地按字段名复核其真实性。
- 未检查云厂商安全组、主机防火墙（iptables/nft）规则，未验证上述全网卡监听端口是否能从公网直达；未做远程端口扫描或渗透测试。
- 未检查 git 历史中是否曾出现过真实密钥（需另开专项审计并经主人批准）。
- 未执行任何修复（不改 `.env.production`、不改权限、不做 git 写操作），P0/P1/P2 均待主人批准。

---
*报告文件：`reports/security-audit-20261213.md`*

---

## 附录：整改回执（主代理回填 2026-12-13 04:xx，脱敏版）

> 本附录为整改完成后的回填记录：只写「改了哪个文件的哪几个字段、验证方式与结果」，不含任何凭据值、连接串或密钥片段。已被替换的旧字面量一律视为已暴露，须在部署侧轮换（见下「待主人批准」）。

### 已落地的代码/配置整改（本次提交）

| 文件 | 字段/行 | 整改 | 验证（脱敏） |
|---|---|---|---|
| `deploy/kubernetes/configmap.yaml` | `DATABASE_URL` / `REDIS_URL` / `POSTGRES_PASSWORD` / `REDIS_PASSWORD` / `JWT_SECRET` / `SESSION_SECRET` / `ENCRYPTION_KEY` | 字面量 → `REPLACE_VIA_EXTERNAL_SECRETS` 占位（部署须经 External Secrets/Sealed Secrets 注入，禁止回填字面量入库） | 定向扫描 clean=true；YAML 4 文档解析通过 |
| `deploy/helm/openclaw/values.yaml` | `postgresPassword` / `password`（×2 处）/ `adminPassword` | 默认空值 + 注释「经未跟踪的 secrets values 文件提供，禁止提交真实值」 | 定向扫描 clean=true；YAML 解析通过 |
| `monitoring/docker-compose.yml` | `GF_SECURITY_ADMIN_PASSWORD` | 字面量 → `${GF_SECURITY_ADMIN_PASSWORD:?...}` 必填环境引用（fail-closed） | 解析为 envref；`docker compose config` 通过（dummy 环境） |
| `deploy/scheduler/docker-compose.scheduler.yml` | `GF_SECURITY_ADMIN_PASSWORD` | 同上必填 envref | 同上通过 |
| `monitoring/alertmanager/alertmanager.yml` | `smtp_auth_password` | 已是 Alertmanager Env 模板（`${...}` 形式），字面量扫描判定 clean，未改动 | 环境注入链已确认 |
| `monitoring/docker-compose.yml` | 8 处 host 端口（9090/9093/3001/3100/9101/8080/9091/8085） | 全网卡 → `127.0.0.1:` 仅本机绑定 | 端口清单复核全为 127.0.0.1 前缀 |
| `deploy/scheduler/docker-compose.scheduler.yml` | 3001/9090/3002 端口 → loopback；Redis `6379` | 应用/监控端口改 loopback；Redis 容器仅在 `scheduler-network` 内互通，取消宿主机发布 | `docker compose config` 通过；6379 宿主机绑定已无 |
| `deploy/scheduler/docker-compose.scheduler.yml` | `REDIS_PREFIX` 环境值 | 引号包裹（值尾冒号会被 YAML 解析为映射，致 `config` 退出码 15；HEAD 基线同样失败，本次一并修复） | 修复后 `config` 退出码 0 |
| `botmem/projects/auth/.env`、`botmem/bot6/moltbook-gateway/.env` | 文件权限 | 644 → 600（未跟踪文件，仅收紧本地权限） | `stat` 复核为 600 |
| `src/lib/utils/object.ts` | `deepMerge` 递归调用（全仓唯一 TS2345） | 一行类型断言修复，逻辑/签名不变 | `tsc --noEmit` 退出码 0（全量通过） |

### 附带修掉的既存问题

- 调度器 compose 的 `REDIS_PREFIX=scheduler:` 未引号导致 `docker compose config` 无法解析（环境项被误读为映射）——HEAD 版本同样复现，故非本次端口收敛引入；本次已修复并验证通过。

### 待主人批准（不可在代码侧完成）

1. **口令轮换**：所有曾以字面量入库的口令/密钥（PG/Redis/Grafana/Alertmanager SMTP/JWT/SESSION/ENCRYPTION_KEY 等）一律视为已暴露，须在各服务侧轮换并经外部 Secret 注入；代码里已无法找回旧值（这正是期望结果）。
2. **部署注入**：K8s 侧需接管 External Secrets/Sealed Secrets；Helm 侧需提供未跟踪的 secrets values 文件；Compose 侧需提供本地 `.env`（已在 `.gitignore` 内）。
3. **网络收敛的运维影响**：monitoring/scheduler 的宿主机端口已绑 `127.0.0.1`，外部访问须走反代/隧道（与生产 80/443 拓扑一致，见 C2 报告）。
4. **git 历史**：已入库的旧字面量仍在历史版本中。经评估不做历史重写（遵循 AGENTS 铁律：只快进）；如需彻底清除需专项决策（force-push 被铁律禁止）。

### 本轮审计全景（同批报告，已随本次提交入库）

- `reports/runability-20261213.md`（C）：主链路可运行，唯一类型错误已于本次修复，`tsc` 全量通过。
- `reports/c2-deploy-check-20261213.md`（C2）：主部署链路一致；三份 nginx 配置并存、3001 端口语义冲突、探活脚本与生产拓扑不符等风险已记录，待后续收敛。
- `reports/d2-test-discovery-20261213.md`（D2）：测试资产盘点；CI 门禁软化（多处 `continue-on-error`）为最大风险；`src/lib/workflow/executors` 无测试为最优先补位项（本次已新增 `__tests__/executors.test.ts`，见代码提交）。
- `reports/a2-perf-deps-20261213.md`（A2）：四份同名清单与根目录双锁文件致依赖漂移，待定 SSOT 后批处理；未做任何安装/修复。
- `reports/b2-code-quality-20261213.md`（B2）：空 barrel 文件已补齐导出（`src/components/workflow/hooks/index.ts` 及 vendor 镜像）；重复副本/超大文件清单已记录。
- `reports/docs-integrity-20261213.md`（A）、`reports/git-health-20261213.md`（B）：README 两处死路径引用已修正；git 快进同步约束维持。
- `reports/code-opt-20261213.md`：代码优化批次记录，详见正文。
