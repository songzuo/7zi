# R183 安全配置只读审计报告（R183-D）

- 日期：2026-12-12（Asia/Shanghai）
- 工作区：`/root/.openclaw/workspace`，分支 `main`
- 方法：只读审计，未读取/输出任何密钥明文（所有命中仅记录文件与行号，值一律脱敏为长度/类别）。未做任何修复，未 commit/push。
- 审计范围：`.gitignore` 覆盖面、git 跟踪的 env/secret 文件、`skip-worktree` 状态、`npm audit`（有 lockfile 的包）、跟踪代码中的硬编码密码/密钥字面量模式、`.env.example` 模板的非占位赋值计数。

---

## 结论速览

| 项 | 评级 | 说明 |
|---|---|---|
| `.gitignore` 覆盖面 | ✅ 低风险 | `.env*`/`*.env`/`*secret*`/`credentials*`/`*.pem`/`id_rsa`/`**/secrets/` 等规则齐全；`git check-ignore` 验证 `.env.production`、`.env.secrets`、`.env`、`.env.test` 均被忽略 |
| 真实密钥文件是否被跟踪 | ✅ 低风险 | `git ls-files` 中无真实 `.env`（仅 `*.example` 模板与代码文件）；本地真实 env（`.env.production`、`.env.secrets`、`.env.test`、`7zi-backend/.env`、`7zi-frontend/.env(.production)`）均为 ignored 未跟踪状态 |
| `skip-worktree` | ⚠️ 中（副本相关） | 本副本仅 `memory/claw-mesh-state.json` 带 S 标记；`.env.production` 在本副本未被跟踪（已 ignore），故无需 skip-worktree。若上游副本跟踪了 `.env.production`，须按 AGENTS.md 铁律执行 skip-worktree 并核验 |
| 硬编码秘密（生产代码） | 🟠 中-高，需人工复核 | 非测试代码字面量命中 27 行，其中多为 DEV_FALLBACK / 错误码常量 / 示例（低优先级）；但有数处需人工确认是否为真实凭据（见 §4 重点清单） |
| 依赖漏洞 | 🟠 中-高（子包） | 根包：11 moderate、0 high/critical。`7zi-backend`：1 critical + 3 high；`7zi-backend/websocket-service`：4 high；`workflow-engine/backend`：1 critical + 1 high。均非直接依赖（`ws` 除外）且均有修复版本可用 |

> 总体风险等级：**中**。真实 env 文件未被跟踪、ignore 规则健全是主要亮点；主要待办为复核 §4 的若干字面量命中、升级子包依赖（`ws`/`cross-spawn` 等）、以及确认多副本 `skip-worktree`/`--ff-only` 流程。

---

## 1. `.gitignore` 覆盖面（低风险 ✅）

关键规则（`.gitignore` 行号）：

- L32-37：`.env`、`.env*.local`、`.env.local`、`.env.development.local`、`.env.test.local`、`.env.production.local`
- L39-41：`.env.*`，例外 `!.env.example`、`!.env.*.example`、`!.env.docker.example`
- L44-45：`*.env`（覆盖 `prod.env` 等裸后缀），例外 `!*.env.example`
- L49-52：`botmem/**/.env*`（含嵌套真实 env，2026-12-12 审计补充），例外仅 `*.example`
- L54-57：`.env.secrets`、`.env.secrets.*`、`*secrets*.json`、`credentials*.json`
- L61-62：`monitoring/prometheus/secrets/*`，例外 `*.example`
- L169/L173：`*.pem`、`id_rsa`；L220-231：`**/secrets/`（例外 `*.example`）、`*secret*`、`*credential*`、`.envrc`、`*-key.pem`

`git check-ignore -v` 验证：`.env.production`→L39、`.env.secrets`→L222、`.env`→L44、`.env.test`→L39，均被正确忽略。若新增密钥文件类型（如 `*.key`、`*.p12`、`service-account*.json`），建议补入 ignore（见建议）。

## 2. Git 跟踪状态与 `skip-worktree`

- `git ls-files | grep -iE '\.env|secret|credential|\.pem$'`：仅 `*.example` 模板（根目录与 `7zi-backend/`、`7zi-frontend/`、`deploy/`、`workflow-engine/` 下共 14 个）、`jwt-secret.js` 代码文件及测试、若干文档（`docs/ENVIRONMENT*.md` 含历史审计报告）——**无真实 `.env`、无私钥、无 credentials 文件被跟踪**。
- 本地存在但被忽略的真实文件（仅文件名）：`.env.production`、`.env.secrets`、`.env.test`、`7zi-backend/.env`、`7zi-frontend/.env`、`7zi-frontend/.env.production`，`git status` 中均不出现（`!!` ignored），符合 AGENTS.md「不跟上游」要求。
- `skip-worktree`：本副本仅 `memory/claw-mesh-state.json` 带 S 标记；`.env.production` 在本副本未被跟踪（被 ignore），`git ls-files -v` 无 env 条目。由于本副本不跟踪该文件，不存在被上游覆盖风险。**注意**：其它副本（`E:/hong/7zi`、`/root/7zi-project`、网络盘）若跟踪了 `.env.production`，同步时必须先确认 `skip-worktree` 已设置（`git ls-files -v | grep '^S' `），并遵守「只允许快进、冲突以上游为准、本地独有进留档分支」铁律。

## 3. 依赖漏洞（`npm audit`，仅有 lockfile 的包）

| 包 | 路径 | info/low | moderate | high | critical | total |
|---|---|---|---|---|---|---|
| 根包 | `.`（7zi-frontend，48 deps / 34 devDeps） | 0/0 | 11 | 0 | 0 | 11 |
| backend | `7zi-backend` | 0/0 | 22 | 3 | 1 | 26 |
| websocket-service | `7zi-backend/websocket-service` | 0/0 | 0 | 4 | 0 | 4 |
| workflow-service | `7zi-backend/workflow-service` | 0/0 | 0 | 0 | 0 | 0 |
| workflow backend | `workflow-engine/backend` | 0/0 | 24 | 1 | 1 | 26 |
| workflow v111 | `workflow-engine/v111` | — | — | — | — | audit 不可用（无/损坏 lockfile，待确认） |

- 根包 11 个 moderate 均为构建期依赖（`@sentry/*`、`@ducanh2912/next-pwa`、`workbox-*`、`archiver`/`glob`/`terser`/`zip-stream` 等），且均有修复版本（`fixAvailable: true`）。
- 高危项：`cross-spawn`（critical，`7zi-backend` 与 `workflow-engine/backend`，非直接依赖）、`ws`（high，`7zi-backend` 与 `workflow-engine/backend` 为直接依赖，`websocket-service` 为传递）、`engine.io`、`engine.io-client`、`socket.io-adapter`（high，websocket-service）。
- 其余 8 个 `package.json`（`7zi-frontend`、`monitoring/health-service`、`skills/shipin-zimu-tiqu`、`src/lib/message-queue`、`vendor/szspd-ecommerce` 及子包、`websocket-manager`、`workflow-engine/frontend`）无 lockfile，未做 audit——建议补 lockfile 后复测（或在 CI 中统一 `npm audit --audit-level=high` 门禁）。

## 4. 硬编码密码/密钥模式扫描

方法：`git grep` 匹配 `(password|passwd|api_key|secret|token)\s*[:=]\s*"<8+ 字符字面量>"`（限定跟踪文件、代码/配置类型、排除 `vendor/`）。**仅记录文件:行号与脱敏类别，未回显任何值。**

- 全部命中（含测试）：1091 行，绝大多数位于 `__tests__/`、e2e、`*.test.*`、stories——属测试夹具/断言常量，优先级低（建议仍走一遍确认无真实凭据混入测试文件）。
- 非测试代码命中：27 行。经脱敏分类，低优先级占多数（DEV_FALLBACK 常量、错误码常量如 `WEAK_PASSWORD`/`MISSING_TOKEN`、example 文件中的演示 token、UI 字符串等）。以下为**需人工复核**项（不回显值）：

| 文件:行 | 键名 | 脱敏类别 |
|---|---|---|
| `deploy/kubernetes/configmap.yaml:83` | `JWT_SECRET` | 字面量 len=36 mixed —— ConfigMap 不应存放秘密，须确认是否为真实值；若是应迁至 Secret 并轮换 |
| `deploy/kubernetes/configmap.yaml:86` | `SESSION_SECRET` | 字面量 len=36 mixed —— 同上 |
| `src/lib/middleware/csrf.ts:25` | `CSRF_DEV_FALLBACK_SECRET` | 字面量 len=45 —— 确认仅开发环境 fallback 且生产强制 env 覆盖 |
| `7zi-frontend/src/app/admin/rate-limit/hooks/useRateLimitApi.ts:373` | `apiKey` | 字面量 len=10 —— 确认是否为前端公开 key；如属服务端密钥，须迁移至后端代理 |
| `7zi-frontend/src/app/register/page.tsx:77` | `password` | 字面量 len=8 —— 疑似表单默认值/测试值，确认非真实凭据 |
| `src/lib/workflow/examples.ts:316` | `token` | 字面量 len=12 —— example 文件，确认无真实 token |
| `7zi-backend/websocket-service/src/lib/jwt-secret.js:26` / `7zi-backend/websocket/lib/jwt-secret.js:22` | `DEV_FALLBACK_SECRET` | 开发回退常量 —— 确认生产环境未启用该回退（环境变量缺失时应 fail-fast） |
| `deploy/helm/openclaw/values.yaml:273,275,294,324`、`deploy/kubernetes/configmap.yaml:77,80`、`k8s-auth-deployment.yaml:37,38` | `postgresPassword`/`password`/`adminPassword`/`POSTGRES_PASSWORD`/`REDIS_PASSWORD`/`JWT_SECRET` | 大写常量/环境占位型 —— 逐项确认是否为模板占位符而非明文口令 |

## 5. `.env.example` 模板审查（计数脱敏）

14 个被跟踪的 `*.example` 模板中，存在若干「非占位型」赋值（不符合 `example/placeholder/your-/xxx/changeme/${...}/localhost/纯数字` 等模式）。**计数仅为启发式，含端点、端口、公开 key 等正常项，不回显任何值**——需人工逐项确认为非真实秘密：`deploy/.env.example` 21/40 最高，`7zi-frontend/.env.example` 11/40，`.env.example` 9/29，`deploy/scheduler/.env.example` 7/17，`.env.sentry.example` 7/10（总 10，占比高，建议重点看），`.env.docker.example` 6/22，`.env.production.example` 5/11，`workflow-engine/v111/.env.example` 5/18，其余各 1-4。`monitoring/prometheus/secrets/metrics_token.example` 为 0，合规。

---

## 风险等级汇总

- **ignore/跟踪面：低**——规则健全、真实 env 未被跟踪、check-ignore 验证通过。
- **副本 skip-worktree：中**——本副本无问题，但多副本同步是主要事故面（含 `.env.production` 不跟上游、ff-only、留档分支）。
- **硬编码字面量：中-高（待复核）**——k8s ConfigMap 中两个 36 字符字面量（§4）若为真实秘密则定位为高风险；其余多为 fallback/示例。
- **依赖漏洞：中-高**——`cross-spawn` critical ×2、`ws` high（含直接依赖）需优先升级；无 lockfile 的 8 个包为盲区。

## 建议（仅建议，未执行任何修复）

1. **立即人工复核 §4 重点清单**，尤其是 `deploy/kubernetes/configmap.yaml:83,86`；若含真实秘密，移至 K8s Secret/`envFrom`、轮换该秘密，并用 `git check-ignore`/CI 门禁防再犯，必要时在主代理授权下做历史清理（`filter-repo` 需备份，禁止 force push 前须全员协调）。
2. **升级依赖**：优先处理 `7zi-backend` 与 `workflow-engine/backend` 的 `ws`（直接依赖）与 `cross-spawn`，及 websocket-service 的 `engine.io*`/`socket.io-adapter`；根包 11 个 moderate 可在常规发版窗口一并 `npm audit fix`（升级后跑测试）。为 8 个无 lockfile 包生成 lockfile 并纳入审计。
3. **加 CI 门禁**：s
...[truncated 1109 chars]
---

## 6. 主代理复核结论（2026-12-12 补记）

对 §4 重点清单逐项脱敏复核（只输出类别/长度/占位标记，未回显值）：

- `deploy/kubernetes/configmap.yaml:77,80,83,86,89`：`POSTGRES_PASSWORD`/`REDIS_PASSWORD`/`JWT_SECRET`/`SESSION_SECRET`/`ENCRYPTION_KEY` 均为含 `CHANGE_ME` 的占位符，且位于同一文件 `kind: Secret` 的 `stringData` 中，不是 ConfigMap 明文秘密。部署前须替换为真实随机值并经 Secret 管理注入；若从未以占位值部署，则无需轮换，仅禁止把真实值写回仓库。
- `deploy/helm/openclaw/values.yaml:273,275,294,324`、`k8s-auth-deployment.yaml:37,38`：`CHANGE_ME` 类模板占位符，同上处理。
- `src/lib/middleware/csrf.ts:25`、`7zi-backend/**/jwt-secret.js`：开发回退已确认生产 fail-fast（生产缺失/过短即抛错或退出），无需改动。
- `useRateLimitApi.ts:373`：演示记录中的 `apiKey` 字段值，非真实凭据；`register/page.tsx:77`：翻译标签键 `password` 的文案值；`src/lib/workflow/examples.ts:316`：示例 bearer token。均无需轮换，建议示例值统一改用显式 `example-token` 命名以便后续扫描区分（非必须）。

结论：§4 重点清单未发现真实凭据，历史轮换事项仍以 `docs/history-env-audit-2026-12-12.md` 的 A/B 类清单为准，与本节无关。
