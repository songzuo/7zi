# 环境变量凭据轮换清单（2026-12-14 核查）

> **本文件只列变量名与位置，绝不包含任何密钥值。** 生成方式：对当前磁盘 env 文件与 git 历史中的历史版本逐变量做**值相等比对**（仅在进程内比较，不输出值）。
> 判定口径：**当前值与历史上曾入库的值完全相同** → 该值视为「已泄露且未轮换」。

## 1. 背景

本仓真实 env 文件曾在历史提交中入库，后于 `eb4e0c1a17`（2026-12-10，`chore(security): 真实 env 文件脱离 Git 跟踪`）从当前跟踪中删除。
但**历史提交仍在远端**，任何人都可以通过 `git show <旧提交>:<文件>` 读取当时的密钥内容。

已入库的历史版本：

| 提交 | 日期 | 涉及文件 | 行数 |
| --- | --- | --- | --- |
| `e47cb7c2a5` | 2026-03-07 | `.env.production` | 58 |
| `671639a62e` | 2026-04-28 | `.env.production`、`.env.test`、`7zi-frontend/.env.production` | 58 / 45 / 182 |
| `6a951c6eb9` | — | `.env.production`、`.env.test` | 64 / 45 |
| `c19a1e0dca` | 2026-03-20 | `.env.production`、`.env.test` | 58 / 45 |
| `559c9eecf2` | — | `.env.production`、`.env.test`、`7zi-frontend/.env.production` | 58 / 45 / 185 |

## 2. 必须轮换的密钥（当前值 == 历史入库值）

共 **13 项**。以下每项的当前值与历史入库值逐字符相同，**从未轮换**。

### 2.1 `7zi-frontend/.env.production`（生产环境，最高优先）

| 变量名 | 泄露提交 | 说明 |
| --- | --- | --- |
| `JWT_SECRET` | `559c9eecf2`, `671639a62e` | JWT 签名密钥，轮换需同步使现有登录态失效 |
| `SESSION_SECRET` | `559c9eecf2`, `671639a62e` | 会话签名密钥，同上 |
| `SMTP_PASSWORD` | `559c9eecf2`, `671639a62e` | 邮件账号密码 |
| `DATABASE_URL` | `559c9eecf2`, `671639a62e` | 数据库连接串（含账号密码） |
| `TEST_DATABASE_URL` | `559c9eecf2`, `671639a62e` | 测试库连接串（含账号密码） |
| `REDIS_URL` | `559c9eecf2`, `671639a62e` | Redis 连接串（含密码） |
| `SENTRY_DSN` | `559c9eecf2` | Sentry 上报 DSN（含公钥） |

### 2.2 `.env.test`（测试环境）

| 变量名 | 泄露提交 | 说明 |
| --- | --- | --- |
| `JWT_SECRET` | `c19a1e0dca`, `559c9eecf2`, `671639a62e`, `6a951c6eb9` | 与生产同名，值也相同 —— **必须与生产一并轮换** |
| `NEXTAUTH_SECRET` | 同上 | 认证密钥 |
| `GITHUB_TOKEN` | 同上 | GitHub 访问令牌 |
| `A2A_GATEWAY_TOKEN` | 同上 | A2A 网关令牌 |
| `REDIS_URL` | 同上 | 连接串 |
| `NEXTAUTH_URL` | 同上 | 认证回调地址（本身非密，但与已泄露的一组绑定，一并更新避免混用） |

## 3. 不需要轮换的项

- `.env.production`（根）：仅含 `NODE_ENV`、`PORT`、`HOSTNAME`、`NEXT_PUBLIC_GITHUB_OWNER/REPO`、`NEXT_PUBLIC_PLAUSIBLE_ID` —— 均为公开值或非敏感配置。
- `.env.secrets`：`SSH_PASSWORD`、`WINDOWS_PASSWORD` —— 从未入库（`.gitignore` 生效），无需轮换。

## 4. 建议处置顺序

1. **先轮换外部服务凭据**：`GITHUB_TOKEN`（GitHub 侧撤销并重发）、`SMTP_PASSWORD`（邮箱侧改密）、数据库与 Redis 账号密码（服务端改密并同步连接串）、`SENTRY_DSN`（Sentry 侧重置项目密钥）。
2. **再轮换应用内签名密钥**：`JWT_SECRET`、`SESSION_SECRET`、`NEXTAUTH_SECRET`、`A2A_GATEWAY_TOKEN` —— 修改后所有已签发 token/会话立即失效，属预期行为。
3. **同步各副本**：本仓在服务器 `/root/7zi-project`、本机 `E:/hong/7zi`、网络盘 `\\Desktop-qdak65n\g\v\_7zi_local` 均有一份 env，轮换需覆盖全部副本与线上容器环境变量。
4. **决定是否改写 git 历史**：彻底清除需 `git filter-repo` + 强推（破坏性、影响所有协作者与克隆），须单独审批。**注意：改写历史不等于轮换密钥**——密钥已在远端可见过，先轮换是必要步骤，历史清理是加分项。

## 5. 复核方式

```bash
# 只看变量名与是否仍相同（脚本内比较，不打印值）
# 参照本文件生成时的比对逻辑，逐项确认当前值已与历史值不同
```

## 6. 关联发现

- `monitoring/alertmanager/alertmanager.yml:12` 的 `smtp_auth_password` **不是真实密码**：其内容为 `'{{ .Env.ALERTMANAGER_SMTP_PASSWORD }}'` 模板（长度 111 是模板+注释的总长），并由 `monitoring/docker-compose.yml:81` 的 `ALERTMANAGER_SMTP_PASSWORD=${ALERTMANAGER_SMTP_PASSWORD:-}` 注入。历史各版本均为模板形态，2026-10 的两个旧版本是非模板但早已被 `6a3aa5504c` 修正。**该项无需处置。**
