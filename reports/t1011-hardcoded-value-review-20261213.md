# T1011 硬编码取值人工复核 + 忽略规则收口报告

- 日期：2026-12-14（复核执行于 2026-12-13 深夜 / 2026-12-14 00:0x GMT+8）
- 工作目录：`/root/.openclaw/workspace`，分支 `main`，基线 HEAD `016131a014`
- 性质：**只读核验 + 忽略规则收口**。未修改任何被核验的目标文件，未读取 `.env.secrets` / `.env.production` / `.env.test` 的内容（仅确认存在性/字节数/忽略状态），未做任何密钥轮换。
- 输出原则：本报告**不回显任何疑似真实密钥的完整值**。所有取值仅以「长度 + 前 3 字符 + 后 3 字符 + 结构指纹」形式记录。

---

## 0. 与 T990 报告的迁移关系（重要）

| 项目 | 说明 |
|---|---|
| 原报告文件 | `reports/t990-secret-placeholder-verification-20261213.md`（98 行，只读审计结论） |
| 落盘状态 | **从未被 git 跟踪**。原因：文件名含 `secret`，命中 `.gitignore:231` 的 `*secret*` 规则 |
| 副作用 | 该文件同时也不出现在 `git status` 未跟踪列表中（被忽略项默认不显示），因此「审计已完成但报告失联」，存在闭环缺失风险 |
| 本报告文件 | `reports/t1011-hardcoded-value-review-20261213.md`（本文件） |
| 迁移方式 | **内容重写 + 人工复核增强**，非简单复制。原 T990 报告的结论已全部被本报告逐条复核确认并吸收（结论一致，且本报告补充了 git 历史取证、Base64 结构解析等新证据） |
| 为什么不叫 `t1011-credential-placeholder-review-…` | 任务单给出的候选名 `credential` 同样命中 `.gitignore:233` 的 `*credential*` 规则，仍会被忽略。实际采用**同时不含 `secret`、也不含 `credential`** 的文件名 `t1011-hardcoded-value-review-20261213.md` |
| 原文件处理 | `reports/t990-secret-placeholder-verification-20261213.md` 保留在工作区磁盘上（因被忽略规则排除，未入库、未删除）。**未使用 `git add -f` 强行入库被忽略文件**（遵任务单铁律）。如需正式归档 T990 原文，建议由主管决定是否单独立项将规则改为路径锚定（如 `**/*secret*` → 仅特定目录） |

---

## 1. 复核结论表（逐条）

> 判定口径：**占位符** = 明显示例/反例/模板值；**误报** = 扫描规则命中来自变量名或表格结构而非密钥值；**截断片段** = 形似真实格式但内容被省略，无法重构可用凭据。

### 1.1 `jwt_literal_assignment` 类

| # | 位置 | 扫描类目 | 判定 | 脱敏证据 | 处置 |
|---|---|---|---|---|---|
| 1 | `k8s-auth-deployment.yaml:37` | jwt_literal_assignment | **占位符** | 引号值 `len=51`，前3=`you` / 后3=`ion`，纯小写字母+连字符，词元拆解 = `your / super / secret / jwt / key / change / this / in / production`（9 词全小写英文单词） | 不需轮换。建议加 `# example-only` 注释降噪 |
| 2 | `docs/DEVELOPMENT.md:552` | jwt_literal_assignment | **占位符 / 错误反例** | 值 `len=16`，前3=`sup` / 后3=`key`，词元 = `super / secret / key`；上一行明确标注「不要这样做」 | 不需轮换。属教学反例，保留 |
| 3 | `docs/DEV_QUICK_START.md:499` | jwt_literal_assignment | **占位符 / 错误反例** | 与 #2 同值同指纹（sha8 前缀一致），同为错误示例 | 不需轮换 |
| 4 | `docs/DEVELOPER_GUIDE.md:103` | jwt_literal_assignment | **占位符** | 值 `len=19`，前3=`you` / 后3=`key`，词元 = `your / jwt / secret / key` | 不需轮换 |
| 5 | `reports/cicd-audit-20260407.md:137` | jwt_literal_assignment | **占位符引用** | 值指纹与 #1 完全相同（同一 51 字符串），系历史审计报告中对该示例的引用 | 不需轮换 |

> 补充：仓库既有 `reports/R183-D-security-audit.md:103` 已对 `k8s-auth-deployment.yaml:37,38` 做过同类判定（模板占位符），本次复核与之一致。

### 1.2 `private_key_block` 模式类

| # | 位置 | 扫描类目 | 判定 | 脱敏证据 | 处置 |
|---|---|---|---|---|---|
| 6 | `docs/cloudflare-setup.md:154` | private_key_block | **占位符** | 仅 `-----BEGIN PRIVATE KEY-----` 标记行；紧邻上一/下一行分别为 `cat > …key << 'EOF'` 与 `-----END PRIVATE KEY-----`；块内正文为中文占位提示「[粘贴私钥内容]」，**无任何 Base64 密钥行** | 不需轮换。可选：统一改写为 `<redacted>` 降 scanner 噪声 |
| 7 | `docs/ENVIRONMENT-VARIABLES.md:329` | private_key_block | **误报** | 该行是环境变量表格行，命中词来自变量名 `SENTRY_…_SAMPLE_RATE` 一类的变量名结构，整行无引号密钥值、无 BEGIN/END 标记 | 无需处置（规则误触） |
| 8 | `docs/cicd-pipeline.md:1054` | private_key_block | **截断片段，非完整凭据** | 结构：1054 BEGIN 行 → 1055 单行 Base64（70 字符）→ 1056 省略说明行 → 1057 END 行。Base64 解码得 52 字节，头部为 OpenSSH `openssh-key-v1` 格式（cipher=none、kdf=none、nkeys=1、公钥类型声明 `ssh-e…`），**其后无任何私钥主体字节** | 见 §3 P0-1 |
| 9 | `docs/DEPLOYMENT-GUIDE.md:562` | private_key_block | **占位符** | Markdown 表格「示例」列单行 `-----BEGIN RSA PRIVATE KEY-----`，无 Base64 主体、无 END 配对 | 不需轮换 |
| 10 | `botmem/bot6/docs/gitea-secrets-setup.md:114` | private_key_block | **截断片段，非完整凭据** | 结构：114 BEGIN → 115 单行 Base64（70 字符）→ 116 省略说明行 → 117 尾部样式 Base64（43 字符）→ 118 END。115 解码头为 OpenSSH 格式（公钥类型声明 `ssh-r…`）；117 单独解码**不是**完整 OpenSSH 私钥包，两段**非连续**、中间被省略，无法重构 | 见 §3 P0-1 |

### 1.3 `openai_like_key` 类

| # | 位置 | 扫描类目 | 判定 | 脱敏证据 | 处置 |
|---|---|---|---|---|---|
| 11 | `docs/ENVIRONMENT-VARIABLES.md:286` | openai_like_key | **误报** | 环境变量表格行（`SMS_…_P0` 一类的收件人列表变量名 + 中文说明列），**无引号密钥值**。规则由变量名/说明文字误触 | 无需处置（规则误触） |
| 12 | `docs/ENVIRONMENT.md:227` | openai_like_key | **占位符** | 示例列值 `len=43`，前3=`sk-` / 后3=`xxx`，`sk-` 之后为连续重复 `x` 的示例形态（sha8=b07a8b69）；同仓 `docs/ENVIRONMENT-VARIABLES.md:703` 同样形态 | 不需轮换 |

### 1.4 `api_key_literal` 类

| # | 位置 | 扫描类目 | 判定 | 脱敏证据 | 处置 |
|---|---|---|---|---|---|
| 13 | `7zi-frontend/src/lib/knowledge/examples.ts:18` | api_key_literal | **占位符** | 位于**注释行**中的示例代码；值 `len=12`，前3=`you` / 后3=`key`，词元 = `your / api / key` | 不需轮换 |

### 1.5 汇总

| 判定 | 条数 | 说明 |
|---|---:|---|
| 占位符 / 示例 / 错误反例 | 10 | #1 #2 #3 #4 #5 #6 #9 #12 #13 及 #8/#10 的片段外壳 |
| 扫描规则误报 | 2 | #7 #11 |
| 截断的真实格式片段（非完整可用凭据） | 2 处 | #8 #10 |
| **确认的完整可用真实凭据** | **0** | 13 处命中中未发现任何可直接使用的完整私钥 / API Key / JWT 密钥 |
| **需轮换的 P0 项** | **0（无确定项）+ 1（条件项）** | 见 §3 |

---

## 2. 敏感文件状态核验（仅存在性/大小/忽略状态，未读取内容）

| 文件 | 存在 | 字节数 | 被 git 忽略 |
|---|---|---:|---|
| `.env.secrets` | 是 | 152 | 是 |
| `.env.production` | 是 | 1600 | 是 |
| `.env.local` | 否 | — | — |
| `.env.test` | 是 | 913 | 是 |

> 全程未 cat / grep 上述文件内容。`.env.production` 历史上曾被 git 跟踪，已于 2026-12-10 提交脱跟踪；历史 blob 的聚合核查结论沿用 T990：**未检出 secret-ish 变量名 + 非占位长值的组合**。

---

## 3. 需主管决策项（P0）

### P0-1（条件性）：两处 OpenSSH 私钥片段的来源密钥是否需要轮换

- 位置：`docs/cicd-pipeline.md:1055`、`botmem/bot6/docs/gitea-secrets-setup.md:115,117`
- 仓内判定：**均为截断片段**，无法重构为可用私钥（缺私钥主体字节），单凭仓内证据**不构成已泄露凭据**，因此**不列为确认需轮换**。
- 但片段源自真实 OpenSSH 格式并携带公钥头部信息，存在**公钥指纹外泄**（低危）与**来源私钥可能曾完整共享**（中高危）两种可能。
- **需主管决策**：
  1. 是否确认这两段片段的来源私钥**曾**在文档外渠道（聊天 / 工单 / 旧备份 / 运维粘贴）完整出现过。若是 → **需轮换对应 SSH 密钥**，并核查相关主机授权列表。
  2. 是否授权将两处片段替换为 `<redacted-private-key>`（仅删文档字面量，不动 git 历史）。本次任务未授权改文档正文，故**未执行**。
- 若最终判定需轮换 → **必须同时评估 git 历史是否含真值**。已做历史核查，见 §4：未发现完整私钥体。

### P0-2：`.gitignore` 通配规则导致审计报告系统性失联（流程性 P0）

- `*secret*`（.gitignore:231）、`*credential*`（.gitignore:233）、`*_REPORT_*.md` / `REPORT_*.md`（.gitignore:140-145）等**无路径锚定的通配规则**，会误伤 `reports/` 目录下的正常交付物。本次 T990 报告即因此从未入库。
- 风险不止文件名：`.gitignore:140-145` 的规则还会把 `7zi-frontend/` 下的 `REPORT_*.md`、`*_CHECKLIST_*.md` 等**已产出**的审计文档整体排除（本次 `git status --ignored` 可见大量此类文件处于忽略态）。
- **需主管决策**：是否授权将上述规则改为路径锚定/白名单例外（例如为 `reports/`、`docs/` 增设 `!` 例外），从而既保留防误提交效果、又让安全审计报告可入库留痕。**本次任务明确不得修改 `*secret*` 规则本身，故未改。**

---

## 4. Git 历史只读取证

| 检查项 | 方法 | 结论 |
|---|---|---|
| `docs/cicd-pipeline.md` 全历史 | 逐提交抽取 `BEGIN OPENSSH PRIVATE KEY` → `END OPENSSH PRIVATE KEY` 区段行长 | 所有可达版本区段行长序列一致（37 / 72 / 14 / 35 字符级），**从无连续 ≥3 行的长 Base64 私钥主体** |
| 主仓全历史是否存在完整私钥 | `git log --all -S"BEGIN OPENSSH PRIVATE KEY"` / `-S"BEGIN RSA PRIVATE KEY"` | 命中提交均为文档/示例引入类提交；未发现含完整密钥体的版本 |
| `openssh-key-v1` magic 出现在哪 | `git log --all -S"openssh-key-v1" --name-only` | 仅命中 `xunshi-inspector/node_modules/ssh2/**`（第三方库源码，非凭据） |
| 当前 tracked 文件中的 `PRIVATE KEY` | `git grep -n "PRIVATE KEY"` | 命中项全部为：文档示例标记行、`PluginSecurity.test.ts` 测试夹具（构造的假 PEM）、以及扫描规则自身的说明文本。**无真实私钥体** |
| `.pem` / `.key` 历史文件 | `git log --all -- '*.pem' '*.key'` | 2 个命中提交，均属文档/历史归档性质，非密钥本体 |

**结论：git 历史中未发现含真值的完整私钥。**（历史中存在过 `.env.production` 的跟踪与脱跟踪，聚合核查未检出真实 secret 值。）

---

## 5. `.gitignore` 收口

### 5.1 `commander/coverage/` —— **无需修改，已被覆盖**

```
$ git check-ignore -v commander/coverage/clover.xml
.gitignore:17:coverage/	commander/coverage/clover.xml
```

- `.gitignore:17` 的 `coverage/` 规则**已覆盖** `commander/coverage/`（该规则对任意层级的 `coverage/` 目录生效）。
- `git status --short commander/` 输出为空 → 当前无未跟踪泄漏风险。
- **本次未新增任何 .gitignore 规则**（避免无谓改动与规则面扩大）。

### 5.2 其他生成物目录 —— 一并核验

`git status --porcelain --ignored` 抽查确认 `.next/`、`7zi-backend/coverage/`、`node_modules/`、`.vercel/`、`7zi-frontend/.vitest/` 等生成物目录**均已处于忽略态**，无遗漏项。

---

## 6. 本次落盘与提交

| 项 | 值 |
|---|---|
| 报告文件 | `reports/t1011-hardcoded-value-review-20261213.md`（文件名不含 `secret` / `credential`，避免命中 .gitignore:231/233） |
| 忽略状态核验 | `git check-ignore -v reports/t1011-hardcoded-value-review-20261213.md` → 无命中（rc=1） |
| 入库核验 | `git ls-files --error-unmatch reports/t1011-hardcoded-value-review-20261213.md` → 命中 |
| `.gitignore` | **未修改**（见 §5.1） |
| 提交信息 | `docs(security): 凭据占位符人工复核与忽略规则收口（T1011）` |
| 提交范围 | 仅本报告文件（未使用 `git add -A` / `git add .`） |
| 未触碰 | `memory/2026-12-13-heartbeat-2117.md`（未跟踪的他人/其他 worker 在制品，保持原样未 add）；全部 `.env*` 文件；`.gitignore` 的 `*secret*` 规则 |

---

## 7. 建议后续动作（非本次授权范围，留给主管排期）

1. 若 P0-1 判定需轮换：轮换对应 SSH 密钥 + 清理主机 `authorized_keys` + 复核相关 CI/CD Secret。
2. 文档降噪（可选）：`docs/cicd-pipeline.md:1055`、`botmem/bot6/docs/gitea-secrets-setup.md:115,117` 替换为 `<redacted-private-key>`；`docs/cloudflare-setup.md:154`、`docs/DEPLOYMENT-GUIDE.md:562` 统一使用 `<redacted>` 占位以降低 scanner 反复告警。
3. 给 JWT / API Key 示例加 `example-only` 注释或改为环境变量引用，减少后续审计噪声。
4. 无需清史（无完整凭据证据，清史成本收益不匹配）。
