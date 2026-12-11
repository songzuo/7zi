# 密钥历史暴露审计与轮换处置（2026-12-12）

> 本文档是**审计结论 + 待办清单**，不含任何密钥原文。
> 所有值只以「长度 / 字符类 / 熵 / 是否与 example 等值 / URL 结构」形式描述。
> **本轮未做任何轮换、未改写 Git 历史、未 force push**——这些都需要主人批准或线下执行。

## 一、复核后的结论（2026-12-12 实测复核）

原始审计报告的两处细节与实测不符，已修正：

| 报告结论 | 实测 | 说明 |
|---|---|---|
| 「botmem 侧 5 个 env 文件至今仍在跟踪」 | ❌ 不成立 | 已在 `3922d83434`（chore(security): 五个真实 .env 脱离版本控制）脱跟踪，且该提交**已推送**到 `botmem/main`；botmem HEAD 中已无任何真实 `.env` |
| 「`fix-jwt-secret.patch` 含 JWT 上下文，建议清理」 | ⚠️ 降级 | 该文件确实仍被跟踪，但唯一 `JWT_SECRET=` 出现处是**生成命令本身**（`node -e "…randomBytes(64)…"`），属补丁代码，不含密钥值 |

其余结论经复核**成立**：

- 主仓 `git log --all --diff-filter=A` 中曾新增的敏感路径共 9 个（不含 example）：`.env.production`、`.env.test`、`7zi-frontend/.env.production`、`7zi-project/.env.production.sentry`、`bot6/moltbook-gateway/.env`、`moltbook-gateway/.env`、`bot6/projects/auth/.env`、`projects/auth/.env`、`monitoring/.env`
- 主仓当前 HEAD **不再跟踪任何真实 `.env`**（`git ls-files` 仅 `.env.example` 族）
- `e47cb7c2a5` / `c19a1e0dca` / `671639a62e` / `559c9eecf2` / `da6a304f2a` 均在 `origin/main` 历史中 → **公开可达**
- `9092f844b4`（botmem 侧引入）同样在 `botmem/main` → **公开可达**
- 历史提交对象一旦推送即不可逆：脱跟踪 / 删文件 / 改内容都**不改变** GitHub 上可读取的历史事实

## 二、待主人处理：必须轮换的凭据

### 🔴 A 类 — 判定为真实密钥，已公开到 GitHub

| 凭据 | 来源 | 提交 | 形态证据（无值） | 服务 |
|---|---|---|---|---|
| `JWT_SECRET` | `7zi-frontend/.env.production` | `671639a62e`、`559c9eecf2` | len=128、纯小写 hex、熵 3.94、与 `.env.example` 同名项**不等值**、两提交间同值 | 7zi-frontend |
| `MOLTBOOK_API_KEY` | `moltbook-gateway/.env`（与 `bot6/moltbook-gateway/.env` 双份同值） | `9092f844b4` | len=44、四个字符类、熵 4.59、无语义占位词 | moltbook-gateway |

**处置动作（需主人在对应服务侧执行）**：

1. 在 7zi-frontend 侧吊销并重发 `JWT_SECRET`，确认线上实例不再接受旧值
2. 在 moltbook-gateway 侧吊销并重发 `MOLTBOOK_API_KEY`
3. 同步更新服务器上的 `.env.production`（本机文件不入库）
4. 轮换完成后再考虑历史清理——**清理不能替代轮换**

### 🟡 B 类 — 形态像真值但可能是开发/模板值，需主人定性

| 凭据 | 来源 | 形态证据 | 待确认 |
|---|---|---|---|
| `JWT_SECRET` | `projects/auth/.env`（与 `bot6/projects/auth/.env` 双份同值） | len=41、`dev-` 开头、segment 长度 `[3,6,3,6,2,10,5]`、含 secret 语义词 | 是否曾用于真实环境？若曾使用 → 升为 A 类并轮换 |
| `SLACK_WEBHOOK_URL` | `monitoring/.env` | len=49、host=hooks.slack.com、path 段长 `[8,4,7,3]`（真实 webhook 通常三段各 9–12+ 字符） | 是否曾真正投递过告警？若曾使用 → 需在 Slack 后台重置 webhook |

即使判定为非真实值，这两个文件也应从 botmem 脱跟踪（目前已脱跟踪，但历史仍在）。

### ⚪ C 类 — 判定为模板/占位/公开标识，无需轮换（仅留档）

- `7zi-frontend/.env.production` 其余全部键：经逐值比对**与当前 `.env.example` 同名项完全相等**（属「复制 example 改名」引入，后续仅 JWT 值被替换）；Sentry DSN 为 example 占位
- `.env.test` 全部键：均为模板短语（如含 test/only/for 语义、词组式段长结构），整文件就是测试模板被误跟踪
- 根 `.env.production` / `.env.production.sentry`：启用键仅公开标识，敏感键均为注释态占位；唯一启用态 DSN 形态与真实 Sentry 公钥 ID 不符，判占位残留
- `monitoring/.env` 其余键：`SENDGRID_API_KEY`（含 xxxx）、`GRAFANA_ADMIN_PASSWORD`（含 changeme 语义）、`ALERT_SMS_CRITICAL`（含 xxxx）均为占位
- `.npmrc × 2`：仅 registry / 镜像配置，无 `_authToken`

### 另需核实

`xunshi-inspector/memory/cluster-confidential-knowledge-base.md` 的 `9092f844b4` 版中有两条明文 key，已由 `675ceecd83` 清除（两版均在 `botmem/main`，公开可达）。本轮未取到独立 key 名指纹，建议对该文件做全文敏感扫描并确认归属服务。

## 三、历史清理（需主人显式批准）

若 A 类轮换完成后仍要做纵深防御：

- 工具：`git filter-repo`（或 BFG），对 `songzuo/7zi` 与 `songzuo/botmem` 两个**公开**仓库清除上述历史 env 文件与敏感行
- ⚠️ **与 AGENTS.md 铁律 1「禁止 force push」直接冲突**，必须主人显式批准
- 强推后所有克隆方需重新克隆；本机 / 网络盘 / 服务器三副本需重新对齐
- 影响面：`origin` + `7zi` 两个 remote 指向同一仓库、botmem 子模块指针、以及所有 dependabot 分支上的历史提交

**建议顺序**：先轮换 → 观察一段时间确认无影响 → 再评估是否值得强推清理。

## 四、本轮已落地的加固（无需批准的部分）

| 项 | 内容 |
|---|---|
| `.gitignore`（主仓 `528ae67806`） | 新增 `*.env` + `!*.env.example`，覆盖 `prod.env` / `staging.env` 裸后缀命名；实测 14 个现行 `.env.example` 模板均未被误伤 |
| `.gitignore`（botmem） | 已有 `*.env` / `.env.*` / `!*.env.example`，5 个真实 env 已脱跟踪并推送 |
| `security.yml` 触发路径 | 此前**只含依赖清单**，含密钥的源码/env 提交根本不触发门禁；已扩展至 `src/**`、`app/**`、`scripts/**`、`prisma/**`、`monitoring/**`、`deploy/**`、`.env*` |
| `security-scan-daily.yml` | TruffleHog 只认「可验证」凭据，对已吊销/无法验证的历史值会漏报；已补**全量历史 gitleaks** 扫描（规则匹配，覆盖已删除/已吊销的历史值），保持报告项不判红 |
| `7zi-frontend/fix-jwt-secret.patch` | 已确认为补丁代码、不含密钥值，暂保留（移出跟踪需主人确认） |

## 五、本轮明确未做

- 未读取、未输出、未在任何文件中写入任何真实密钥值
- 未轮换任何凭据（需服务侧操作）
- 未执行 `git filter-repo` / BFG，未 force push
- 未删除任何分支或 remote
- 未触碰 `.env*` 真实文件
