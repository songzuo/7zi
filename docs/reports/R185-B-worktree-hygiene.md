# R185-B — Git 工作区卫生审计

- 时间：2026-12-12T14:13:13+08:00（Asia/Shanghai）
- 工作区：`/root/.openclaw/workspace`，分支 `main`，HEAD `a11a4f6d2c`
- 方法：只审计、只记录。未执行清理 / 回滚 / 提交他人改动；敏感文件只记文件名与大小，**未读取任何密钥内容**。
- 铁律遵守：未 force push、未删分支、未 `reset --hard` / `clean -fd`、未以旧快照反向覆盖。

## 1. 状态快照

| 项目 | 结果 |
|---|---|
| `git status --short` | 空（0 行） |
| `git status --porcelain \| wc -l` | **0** |
| 已跟踪修改（`git diff --name-only HEAD`） | **0** |
| 已暂存（`git diff --cached --name-only`） | **0** |
| 未跟踪（非忽略，`git ls-files --others --exclude-standard`） | **0** |
| `git diff --stat HEAD` | 空 |
| `git stash list` | 空 |
| 上游 | `origin/main`，`rev-list --left-right --count HEAD...@{u}` = `0  0`（不多不少） |
| 子模块 | `botmem` @ `3648126`（`remotes/origin/HEAD`），无脏状态报告 |

结论：**工作树当前完全干净，与上游同点。** 本轮无他人在制品需要留档或分组，§4 仅给出「若出现未提交改动时的标准分组方案」。

### 最近提交（`git log --oneline -10`）

```
a11a4f6d2c fix(r184): 测试依赖挪 devDeps、shortcut-config TODO 收敛、补 POST /api/notifications/test 路由（F1），补 T951 直测
449faa50af fix(a11y): Card 可点击键盘语义、密码切换/ChatInput accessible name、RoomPanel 头像 alt 与主内容锚点（R184-C 第二批），补 T950 直测
f05a842a4b fix(deps): 补 typecheck 别名，统一 glob 版本口径至 >=14.0.6 并同步 npm 锁到 15.0.3
69cfc73311 fix(rooms): roomsClient 对齐后端契约（PATCH 更新房间/改角色、DELETE 踢成员、详情派生参与者），补 T949 直测
1e6f76d2e0 fix(a11y): FormField 接线 label/htmlFor/id 与 describedby（R184-C §3.3 系统性根因），补 T948 直测 6 例
8ea78fd6c4 docs(report): R184-B api route audit
4661546cff docs(report): R184-A deps and TODO audit
2679b458cc docs(report): R184-C a11y audit
315a2156fc fix(deps): npm audit fix 消除三子包 high/critical（ws/engine.io/cross-spawn 等），7zi-backend 与 workflow 测试全绿
6806b025d0 docs(security): R183-D 重点命中脱敏复核结论补记——K8s/Helm 均为 CHANGE_ME 占位、CSRF/JWT 回退已生产 fail-fast，无真实凭据
```

### 分支（`git branch -a` 摘要）

- 本地分支共 **31**：`main`（当前）、`release/2026.03.20`、`server-local-archive-20261208`、`server-local-archive-20261211`、`backup-before-rewrite`、`cleanup/dead-code-2026-03-22`、`temp-fix-secret`，及 **24 个 dependabot/\* 陈旧本地分支**。
- 远端引用共 27 条（`origin/*`、`7zi/*`、`botmem/main`）。
- 已合入 HEAD 的本地分支仅 3 个：`main`、`release/2026.03.20`、`server-local-archive-20261211`；其余 28 个未合入（24 dependabot + `backup-before-rewrite`、`cleanup/dead-code-2026-03-22`、`server-local-archive-20261208`、`temp-fix-secret`）。
- ⚠️ `temp-fix-secret` 名含 secret（HEAD `88b6929125 feat: v1.8.0 …`，未合入）：仅登记为待人工确认项，**未**检查其内容、未删除（删分支为铁律禁止项）。

## 2. 未提交改动分类

### 2.1 已跟踪修改 / 已暂存 / 未跟踪（非忽略）

| 类别 | 数量 |
|---|---|
| 已跟踪修改（` M`） | 0 |
| 已暂存（`M ` / `A `） | 0 |
| 未跟踪文件（`??`） | 0 |
| 删除 / 重命名未提交 | 0 |

### 2.2 被忽略（ignored）文件 — 总数 491,494

`git ls-files --others --ignored --exclude-standard` 共 491,494 个，主体为依赖与构建产物（top 目录：`node_modules/` 根 215,323、`7zi-frontend/` 199,589、`workflow-engine/` 27,763、`7zi-backend/` 21,982、`.next/` 根 10,686、`bot6/` 6,460、`backups/` 2,818、`exports/` 1,248、`archive/` 742、`.git.backup/` 81）。此量级本身异常膨胀（见 §3 R-04），但**均已被 .gitignore 正确排除，不会误提交**。

### 2.3 疑似敏感文件（仅文件名，未读内容）

真实 env 文件（已忽略，未被追踪 — 正确状态）：

| 文件 | 大小（字节，仅元数据） |
|---|---|
| `.env.production` | 1,600 |
| `.env.secrets` | 152 |
| `.env.test` | 913 |
| `7zi-backend/.env` | 122 |
| `7zi-frontend/.env` | 3,806 |
| `7zi-frontend/.env.production` | 4,742 |

构建产物内的 env 副本（`.next/standalone/` 打包时会把 env 拷入产物目录，部署/分发 standalone 目录时有泄漏面）：

- `.next/standalone/.env.production`
- `7zi-frontend/.next/standalone/7zi-frontend/.env`
- `7zi-frontend/.next/standalone/7zi-frontend/.env.production`

其他敏感线索（文件名级，未读内容）：

- `7zi-frontend/fix-jwt-secret.patch`（4,769 B，被 `*secret*` 规则忽略）— 含 jwt-secret 字样，建议维护者人工确认其是否为历史补丁、是否应移出工作区。
- `.git.backup/`（81 个文件被忽略；内含整套旧 `.git` 的 config/logs/packed-refs/objects）：`.gitignore:155:*.backup/` 命中使其不入库，但其 `config` 可能含 remote URL/凭据配置，且整仓备份长期驻留工作区会放大误拷风险。

追踪中的 env 文件仅 `*.example` 模板（13 个，如 `.env.example`、`.env.production.example`、各子包 `.env.example`），**未发现真实凭据被追踪**。`git ls-files | grep -E '\.env\.secrets|\.pem$|\.key$|credentials|id_rsa|id_ed25519'` 为空。

### 2.4 skip-worktree 核查（与 AGENTS.md 描述不符 ⚠️）

- `git ls-files -v` 无小写字母标记：**当前无任何 skip-worktree 文件**。
- `.env.production` 与 `.env.secrets` **均未被 git 追踪**（`git ls-files --error-unmatch` 报错 pathspec 未知），因此所谓「服务器已 skip-worktree」在当前工作副本不成立——它们实际是靠 `.gitignore` 排除的普通未跟踪忽略文件。
- 风险含义：当前安全水位靠 ignore 规则维持（有效）；但若将来有人 `git add -f .env.production`，skip-worktree 的第二道防线并不存在。建议：要么补建空追踪文件并 `update-index --skip-worktree` 使 AGENTS.md 描述成真，要么修正文档改为「仅 ignore、无 skip-worktree」。**本审计未执行任何变更。**

## 3. .gitignore 覆盖检查

对下列路径实测 `git check-ignore -v`：

已覆盖 ✅：`node_modules/`、`dist/`、`.next/`、`*.log`、`.env.*`（含 `.env.production`、`.env.test`）、`*.env`、`.env.secrets`、`*.pem`、`*.key`、`*.p12/*.pfx`、`id_rsa`、`id_ed25519`、`credentials*.json`、`*credential*`、`.netrc`、`.kube/`、`*.kdbx`、`*.age`、`**/secrets/`、`.git.backup/`（经 `*.backup/`）。并有针对子模块 `botmem/**/.env*` 的纵深规则。

缺口 ⚠️（实测 NOT-IGNORED，建议补，但本轮不改）：

| 路径示例 | 缺口 |
|---|---|
| `kubeconfig`、`my-kubeconfig`（裸名 kubeconfig）| 仅覆盖 `.kube/` 目录，裸文件未覆盖 |
| `terraform.tfstate` / `terraform.tfstate.backup` | 未覆盖（tfstate 常含明文 secrets/state） |
| `*.keystore`、`*.jks`、`*keystore*` | 未覆盖（Java 密钥库） |
| `id_ecdsa`、`id_dsa` | 仅有 `id_rsa`/`id_ed25519`，ECDSA/DSA 私钥名未覆盖 |
| `.gnupg/` | 未覆盖 |
| `.aws/config` | `.aws/credentials` 经 `*credential*` 命中，但 `config` 未覆盖 |
| `*.ovpn`（VPN 配置，常内嵌证书/私钥）| 未覆盖 |

> 对比 §2：上述缺口当前**无实际文件命中**（未跟踪文件为 0），属预防性补强项，非现行泄漏。

## 4. 风险清单

| 编号 | 级别 | 风险 | 证据 |
|---|---|---|---|
| R-01 | **高** | `.next/standalone/` 构建产物内含真实 `.env` / `.env.production` 副本（根 `.next` 与 `7zi-frontend/.next` 各一份链路）。若 standalone 目录被打包分发、上传或整目录拷走，等于泄漏生产配置。 | §2.3 文件名清单 |
| R-02 | **中** | 多处真实 env 散落工作区：根 `.env.production`、`.env.secrets`、`.env.test`，`7zi-backend/.env`，`7zi-frontend/.env{,.production}`。当前均被 ignore 且未追踪（安全），但数量多、分布散，`git add -A` 之外的整目录操作（zip/rsync/网盘同步）可绕过 git 防线。 | §2.3 |
| R-03 | **中** | AGENTS.md 声称 `.env.production` 已 skip-worktree，实际未追踪且无 skip-worktree 文件；文档与现实不一致，第二道防线名存实亡。 | §2.4 |
| R-04 | **中** | ignored 文件总量 491,494（根 `node_modules` 215k + `7zi-frontend` 199k …）。依赖以 pnpm 多副本形式重复驻留，磁盘与巡检噪声大；且 `.git.backup/` 整套旧仓（含 pack 与 config）驻留工作区，误打包风险。 | §2.2 |
| R-05 | **低** | `7zi-frontend/fix-jwt-secret.patch` 文件名含 secret 且被忽略驻留工作区，内容未审计，建议人工确认去留。 | §2.3 |
| R-06 | **低** | 本地分支膨胀：24 个 dependabot 陈旧分支 + `temp-fix-secret` 等未合入分支长期存在。删除受铁律限制（须人工批准），但继续堆积会稀释 `git branch` 可读性并增加误切换概率。 | §1 |
| R-07 | **低** | .gitignore 缺口（kubeconfig 裸名、tfstate、keystore/jks、id_ecdsa/id_dsa、.gnupg、.aws/config、*.ovpn）当前无命中文件，属潜伏风险。 | §3 |
| R-08 | **信息** | 工作树干净、与上游零分歧、无暂存无 stash：当前无在制品丢失风险，本审计未触碰他人改动。 | §1 |

**最高风险项：R-01** —— `.next/standalone` 产物内的真实 env 副本。建议优先排查构建脚本是否在产物的 env 复制环节做了排除；部署链路只分发代码产物、禁止把含 env 的 standalone 目录整包外发。处置须由维护者执行，本报告不做清理。

## 5. 建议的留档 / 提交分组方案（不执行）

当前无未提交改动，以下为**出现未提交改动时的标准流程模板**（依 AGENTS.md 铁律）：

1. **先备份再动手**：`git diff HEAD > docs/reports/R185-B-backup-<日期>.patch`（patch 本身不入库或单独登记），未跟踪文件逐个判断归属，确认前不删、不覆盖。
2. **分组提交**（按主题拆分，禁止一把梭 `git add -A`）：
   - G1 代码修复：`fix(scope): …` — 仅源码 + 对应测试；
   - G2 依赖：`fix(deps): …` — `package.json` 与锁文件成对；
   - G3 文档/报告：`docs(report): …` — 如本报告；
   - G4 配置模板：仅 `*.example` 入库，真实 `.env*` 永不入组（提交前 `git status` 人工核对 + `git ls-files --cached | grep -i env` 复查）。
3. **留档分支**：本地独有且不上游的内容进 `server-local-archive-YYYYMMDD`，提交信息写清「保存了什么、为什么不回灌」。
4. **同步纪律**：只允许 `git fetch && git merge --ff-only`；冲突以上游为准，本地内容转留档分支，禁止旧快照反向覆盖。
5. **提交前敏感复查**：`git diff --cached --stat` + 文件名扫 `.env|secret|credential|\.pem$|\.key$`，命中即停。

建议维护者后续动作（均待人工批准，本审计不执行）：补 §3 的 .gitignore 缺口（kubeconfig/tfstate/*.keystore/*.jks/id_ecdsa/id_dsa/.gnupg/*.ovpn）；对齐 §2.4 的 skip-worktree 文档与现实；排查 R-01 standalone 产物 env 复制；决定 24 个 dependabot 陈旧分支与 `temp-fix-secret` 的去留。

## 6. 统计汇总

- 未提交文件总数：**0**（已跟踪修改 0 / 已暂存 0 / 未跟踪非忽略 0）
- ignored 文件：491,494（不计入未提交）
- 真实 env 文件（ignored，含 standalone 副本）：9 处
- 被追踪的真实凭据：0
- skip-worktree 文件：0（与 AGENTS.md 描述不符）
- 本地分支：31（dependabot 陈旧 24）；已合入 HEAD：3
- .gitignore 实测缺口：7 类路径模式

## 9. 进展补记（2026-12-12，R187）

- R-01 已加固：Next standalone 构建会把已加载的 `.env`/`.env.production` 原样拷入 `.next/standalone/`（`writeStandaloneDirectory` 显式行为）。新增 `scripts/strip-standalone-env.mjs`（根与 `7zi-frontend/scripts/` 各一份），根/前端 `npm run build` 末尾自动清理 standalone 内 env 副本；运行时配置由部署环境变量注入，不受影响。黑盒直测 `tests/unit/scripts/strip-standalone-env.test.ts` 3 例通过；已对现存两处 standalone 产物实测清理（副本删除、源 env 完好）。注意 `build:analyze`/`build:turbo` 等变体脚本未挂清理，产出后分发前需手动跑一次该脚本。

## 10. 进展补记（2026-12-12，R189）

- R-03 已对齐文档：`AGENTS.md` 铁律 4 已改写为「当前副本未追踪、仅 ignore；在已跟踪该文件的副本上同步前先 `--skip-worktree`」，与本副本实测状态一致（`git ls-files -v` 无 env 条目、`.env.production` 未被跟踪）。
- R-01 的 standalone env 加固已随 R187 落地（见 §9）；R-07 的 .gitignore 7 类缺口已随 R186-C 提交 `dae7a399d3` 补齐。本节剩余待办：24 个 dependabot 陈旧分支与 `temp-fix-secret` 分支去留（受删分支铁律约束，须人工批准，本批不动）。
