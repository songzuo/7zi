# R167-B 安全审计报告（只读）

- 时间：2026-12-11T12:14+08:00（Asia/Shanghai）
- 工作目录：`/root/.openclaw/workspace`
- 分支：`main...origin/main`（`git status` 干净，无未提交改动输出）
- 约束：只读审计；未打印任何密钥原文，仅记录文件:行号、键名、长度/类别。

## 结论摘要

| 项 | 结论 |
|---|---|
| 当前 HEAD 是否跟踪真实 `.env*` | ✅ 未跟踪。`git ls-files` 中 `.env*` 均为 `*.example`（共 13 个含 example 的路径）；真实文件 `.env`、`.env.production`、`.env.test`、`.env.secrets`、子目录 `.env` 均被 `.gitignore` 命中且不在 HEAD 树中。 |
| `.gitignore` 覆盖 | ✅ `.gitignore:32-52,158-160` 覆盖 `.env`、`.env.*`（放行 `*.example`）、`.env.secrets*`、`*secrets*.json`、`credentials*.json`、`*.pem/*.key`。`git check-ignore -v` 对 `.env.secrets`、`.env.production`、`.env.test`、`7zi-backend/.env`、`7zi-frontend/.env` 均命中。 |
| 本地真实 env 文件权限 | ✅ 均为 `600`：`.env.production`、`.env.secrets`、`.env.test`、`7zi-backend/.env`、`7zi-frontend/.env`（`stat` 结果）。 |
| 历史是否曾跟踪真实 env | ⚠️ 曾有。`git log --all -- .env.production .env.test …` 显示曾提交，后由 `eb4e0c1a17 chore(security): 真实 env 文件脱离 Git 跟踪（本地文件保留）` 脱离跟踪；当前 HEAD 树已不含这些路径。**风险：若旧提交已推送到远端/被克隆，历史中的密钥应视为已泄露，需轮换（见建议）。** 本次未读取历史中的密钥值。 |
| `skip-worktree` | 当前主仓 `.env.production` 未显示 skip-worktree 标记（`git ls-files -v` 无小写条目），但它本就不被跟踪、被 ignore；AGENTS.md 所述 skip-worktree 适用于服务器副本的跟踪场景，此处不适用。 |
| 硬编码密钥 | ⚠️ 1 处需优先核实 + 若干文档/示例线索（见下）。未发现私钥块、`sk_live/sk_test`、真实 Bearer。测试文件中的 `AKIA…`/`ghp_…` 为脱敏测试夹具（`src/lib/observability/__tests__/*`），非真实凭据。 |
| 高危依赖 | ⚠️ 根目录与 `7zi-backend` 存在 critical/high，`7zi-frontend` 无 lockfile 审计结果（pnpm 锁，需用 pnpm audit 复核）。 |

## 1. .env 跟踪检查（只读）

```
git ls-files | grep -E '(^|/)\.env(\..*)?$'
→ 仅 *.example（.env.docker.example / .env.example / .env.production.example /
  .env.sentry.example / 各子目录 .env.example 等）

当前 HEAD 真实 env: (none)
git check-ignore -v .env.secrets        → .gitignore:44
git check-ignore -v .env.production     → .gitignore:39 (.env.*)
git check-ignore -v .env.test           → .gitignore:39
git check-ignore -v 7zi-backend/.env    → .gitignore:32
git check-ignore -v 7zi-frontend/.env   → .gitignore:32
```

磁盘上存在但未跟踪的真实文件（仅文件名）：`.env.secrets`、`.env.production`、`.env.test`、`7zi-backend/.env`、`7zi-frontend/.env`、`7zi-frontend/.env.production`、`botmem/moltbook-gateway/.env`、`botmem/monitoring/.env`。建议确认 `botmem/**/.env` 亦被根/子 `.gitignore` 覆盖（根规则 `.env` 对任意层级生效，一般已覆盖）。

## 2. 硬编码密钥线索（脱敏）

扫描方式：`git grep`（AKIA、私钥块、Bearer、sk_live、ghp_）+ Python 全量 tracked 文件扫描 `password|secret|api_key|token|jwt_secret|private_key = '…8+字符…'`（排除 test 目录后人工分类）。以下仅键名/长度，不含原文。

### 2.1 优先核实（中风险）

- **`vendor/szspd-ecommerce/src/lib/cj-api.ts:51`** — `const apiKey = '…'`，长度 46，类别 opaque（非占位词）。属 vendor 副本代码，可能是真实 CJ 电商 API Key 硬编码，也可能是示例值；无法在只读审计中验证有效性。**建议：由负责人确认是否真实凭据；若真实，立即轮换并改为环境变量（`process.env.*`），vendor 目录同样纳入密钥扫描。**

### 2.2 示例/文档类（低风险，但需确认不是真实值复用）

- `deploy/kubernetes/configmap.yaml:80,83,86` — `REDIS_PASSWORD` / `JWT_SECRET` / `SESSION_SECRET` 为字面量（JWT/SESSION 长 36）。ConfigMap 明文放密钥本身不合规，应改 Secret / 外部注入；本处值被粗分类为 placeholder-like，但仍建议确认是否为开发默认口令并禁止用于生产。
- `deploy/.env.example:29,34,42,49,52,66,71` — `POSTGRES_PASSWORD`、`PGADMIN_PASSWORD`、`REDIS_PASSWORD`、`GRAFANA_PASSWORD` 同值（长 23，共用一组）；`JWT_SECRET`、`SESSION_SECRET` 同值（长 34）；`ENCRYPTION_KEY` 长 27。问题不在值本身（示例文件），而在**多角色共用同一示例口令**——若有人直接复制部署即成默认口令。建议示例改为 `change-me-…` 占位并注释「禁止直接用于生产」。
- 其余示例文件（根 `.env.example`、`.env.docker.example`、`.env.production.example`、`7zi-frontend/.env.example`、`7zi-backend/**/.env.example` 等）的 `JWT_SECRET`/`SESSION_SECRET`/`SMTP_PASSWORD`/`VAPID_PRIVATE_KEY`/`*_API_KEY`/`*_CLIENT_SECRET` 等均为 empty 或 placeholder，✅ 无真实-looking 长值。
- 文档/测试中的 `password = '…'` 约 30 处（`docs/**`、`e2e/rooms-booking.spec.ts`、`*README.md`、`deploy/helm/openclaw/values.yaml:275,294` 等），长度 8–19，多为测试口令/示例，逐一分类为 placeholder-like。建议保持「测试口令与生产无关」的约定，不要复用真实口令写进文档。
- 测试夹具：`src/lib/observability/__tests__/hardening.test.ts`、`.../logging/__tests__/redaction.test.ts` 中的 `AKIA[0-9A-Z]{16}`、`ghp_…` 均为脱敏断言用的假字符串，✅ 非真实凭据。

### 2.3 未命中

私钥块（`-----BEGIN … PRIVATE KEY-----`）、`sk_live/sk_test`、Bearer 长令牌：tracked 文件中 0 命中。

## 3. 高危依赖（npm audit，只读）

`npm audit --json`（未执行任何 fix/install）：

### 根目录 `.` — total 30（moderate 21 / high 8 / critical 1）

| 包 | 严重度 | 受影响范围 | fixAvailable |
|---|---|---|---|
| `cross-spawn` | **critical** | 7.0.0–7.1.0 | 有（同区间外版本） |
| `dompurify` | high | ≤3.4.18 | 有 |
| `engine.io` | high | ≤6.6.12 | 有 |
| `engine.io-client` | high | 多区间 | 需 socket.io-client 4.2.0（major，谨慎） |
| `socket.io-client` | high | ≥4.3.0 | 4.2.0（major） |
| `ws` | high | 7.0.0–7.5.13 ‖ 8.0.0–8.22.2 | 同上链路 |
| `socket.io-adapter` | high | 2.5.2–2.5.8 | 有 |
| `exceljs` / `unzipper` | high | ≥0.1.10 / ≤0.12.3 | exceljs 3.4.0（major） |

另有 moderate：`@hono/node-server`（GHSA-jpvv-r467-5p4w，反向代理路径绕过，CVSS 5.3）、`@ducanh2912/next-pwa`（无 fix）。完整清单见审计原始 JSON，本文仅摘 high/critical。

### `7zi-backend` — total 26（moderate 22 / high 3 / critical 1）

`cross-spawn` critical；`engine.io`、`socket.io-adapter`、`ws` high，均有可用 fix。

### `7zi-frontend` — 未得结果

仅有 `pnpm-lock.yaml` 无 `package-lock.json`，`npm audit` 返回空 metadata。需用 `pnpm audit` 复核（本次只读未扩范围执行）。

> 注：`cross-spawn` critical 为命令注入类（ReDoS/注入，Windows 场景尤甚），在构建/脚本执行链上风险较高，建议优先处理，但升级需走正常变更流程并回归测试，本报告不自动执行 `npm audit fix`。

依赖清单位置（供复核）：根 `package-lock.json`/`pnpm-lock.yaml`、`7zi-backend/**`、`7zi-frontend/pnpm-lock.yaml`、`workflow-engine/**`、`monitoring/health-service`、`websocket-manager`、`vendor/szspd-ecommerce` 及若干 Python（`requirements.txt`/`pyproject.toml`）——Python 侧未做漏洞审计，建议后续用 pip-audit 补充。

## 4. 建议（按优先级）

1. **【高】历史轮换**：`eb4e0c1a17` 之前曾入仓的 `.env.production` 等内容（本次未读取其值）若曾推送远端，应按已泄露处理轮换生产密钥；如仓库为私有且从未外发，可降级但仍建议轮换。
2. **【高】核实 `vendor/szspd-ecommerce/src/lib/cj-api.ts:51` 的 apiKey**：真实则轮换+改环境变量；示例则改占位并注明。
3. **【中】依赖升级**：优先 `cross-spawn`（root+backend），其次 socket.io 链（`engine.io/ws/socket.io-client`，注意 major 变更需回归）、`dompurify`。升级前跑测试，禁止在服务器副本上直接 `audit fix --force` 大版本跳转（遵守 AGENTS.md 同步铁律）。
4. **【中】`deploy/.env.example` 示例口令去共用化**，统一改为显式占位；`deploy/kubernetes/configmap.yaml` 密钥改 Secret 注入。
5. **【低】补 `pnpm audit`（7zi-frontend）与 Python pip-audit**，将密钥扫描（gitleaks 类）纳入 CI，对 tracked 文件持续拦截 `AKIA/sk_live/私钥块/硬编码赋值`。

## 边界

- 本次为只读：未读 `.env*` 真实值、未读历史提交中的密钥、未运行 `npm audit fix`/安装、未改代码。所有 grep 命中均脱敏输出。
- `7zi-frontend` 的 pnpm 依赖风险与 Python 依赖风险未覆盖，结论以 npm audit（根 + backend）为准。
