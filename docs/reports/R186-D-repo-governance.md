# R186-D — 仓库治理：.gitignore 敏感路径残余变体补强 + reports/ 双目录方案

> 派单：R185-B §3 / R-07 与 R185-C 双目录登记的后续收敛
> 工作目录：`/root/.openclaw/workspace` ｜ 日期：2026-12-12
> 边界遵守：只改 `.gitignore` 敏感段 + 新增本报告；未提交 `.env.production`/`.env.secrets` 内容；未移动/删除任何现有 `reports/` 文件；未执行 `force push`/`reset --hard`/`clean -fd`；提交只 add 自有明确路径。
> 重要前提更正：R185-B 所列 7 类缺口已由 **R186-C（`dae7a399d3`）** 落地补齐，本轮不是重复补裸名，而是**残余变体补强 + 两条过宽式收窄**（见 §1）。AGENTS.md 铁律 4 已由 **`8de60fc0c8`** 对齐现实，本轮核实一致、不改原文（见 §3）。

## 1. .gitignore 改动与 check-ignore 验证

### 1.1 改前实测（残余缺口）

R186-C 后段（L244–254）已覆盖裸名：`kubeconfig`、`terraform.tfstate(.backup)`、`*.keystore`、`*.jks`、`*keystore*`、`id_ecdsa`、`id_dsa`、`.gnupg/`、`.aws/config`、`*.ovpn`。改前用 `--no-index` 测试路径实测，下列同类变体仍 `NOT-IGNORED`：

`kubeconfig.yaml`、`my-kubeconfig`、`prod.kubeconfig`、`kubeconfig.json`、`backend.tfstate`、`prod.tfstate.backup`、`app.tfstate.20260101`、`test.jceks`、`id_ecdsa_sk`、`id_ed25519_sk`、`id_xmss`、`.aws/sso/cache/abcd.json`、`cert.pkcs12`（注：`.aws/credentials` 改前已由 `*credential*` 命中，本轮显式化；`test.ovpn`、`sub/.gnupg/config` 改前已命中）。

同时发现两条**过宽式误伤**：

- R186-C 的 `*keystore*`：`keystore-manager.ts`（正常源码名形态）改前即被忽略。
- 本轮首版 `*kubeconfig*`：`kubeconfig.example`、`src/lib/kubeconfig-loader.ts` 被忽略（已当场收窄，见 §1.3 对照组复测）。

### 1.2 最终追加规则（L244–270 段）

```gitignore
# 本地密钥物料防误入库（R186-C 补强，源 R185-B §3 实测 NOT-IGNORED；均属本地私密物料，禁止入库）
# R186-D 残余变体补强：R186-C 落地后实测同类变体仍 NOT-IGNORED（kubeconfig.yaml/*.tfstate 变体/*.jceks/id_*_sk/*.pkcs12/.aws/sso/）；
# 另收窄两条过宽式：R186-C 的 *keystore*（误伤 keystore-manager.ts）→ *keystore；
# 本轮首版 *kubeconfig*（误伤 kubeconfig.example、kubeconfig-loader.ts）→ kubeconfig + *-kubeconfig* + *.kubeconfig + kubeconfig.*（后者会盖 kubeconfig.example，故加 !kubeconfig.example 例外）。
kubeconfig
*-kubeconfig*
*.kubeconfig
kubeconfig.*
!kubeconfig.example
*.tfstate
*.tfstate.*
terraform.tfstate
terraform.tfstate.backup
*.keystore
*.jks
*.jceks
*keystore
id_ecdsa
id_dsa
id_ecdsa_sk
id_ed25519_sk
id_xmss
.gnupg/
.aws/config
.aws/credentials
.aws/sso/
*.ovpn
*.pkcs12
```

改动性质：净新增残余变体（`*-kubeconfig*`、`*.kubeconfig`、`kubeconfig.*`+例外、`*.tfstate`、`*.tfstate.*`、`*.jceks`、`id_*_sk`、`id_xmss`、`.aws/credentials` 显式行、`.aws/sso/`、`*.pkcs12`），并收窄 `*keystore*`→`*keystore`。既有 `*.key`/`*.pem`/`*.p12`/`*.pfx`/`id_rsa`/`id_ed25519` 不动（`*.key` 若有合法源码用途，当前全仓无已跟踪命中，维持私密物料口径，与 R185-B/R186-C 一致）。

### 1.3 check-ignore 验证表（`git check-ignore -v --no-index`，全临时路径名、未创建任何敏感内容文件）

敏感变体（26 条全命中，exit 0）：

| 测试路径 | 命中规则（行号） |
|---|---|
| `kubeconfig` | L247 `kubeconfig` |
| `kubeconfig.yaml` / `.yml` / `.json`、`sub/kubeconfig.yaml`、`sub/kubeconfig.yml` | L250 `kubeconfig.*` |
| `my-kubeconfig` | L248 `*-kubeconfig*` |
| `prod.kubeconfig` | L249 `*.kubeconfig` |
| `terraform.tfstate` | L254 |
| `terraform.tfstate.backup` | L255 |
| `backend.tfstate` | L252 `*.tfstate` |
| `prod.tfstate.backup`、`app.tfstate.20260101` | L253 `*.tfstate.*` |
| `test.keystore`、`mykeystore` | L259 `*keystore`（`*.keystore` 同时命中前者，末行决胜为 L259） |
| `server.jks` | L257 `*.jks` |
| `test.jceks` | L258 `*.jceks` |
| `id_ecdsa` / `id_dsa` / `id_ecdsa_sk` / `id_ed25519_sk` / `id_xmss` | L260–264 |
| `.gnupg/config`、`sub/.gnupg/config` | L265 `.gnupg/` |
| `.aws/config` / `.aws/credentials` / `.aws/sso/cache/abcd.json` | L266 / L267 / L268 |
| `test.ovpn` | L269 `*.ovpn` |
| `cert.pkcs12` | L270 `*.pkcs12` |

对照组（不应被忽略；`check-ignore` 对负向例外会回显 `!` 行、对其余无输出，即「未忽略」成立）：

| 测试路径 | 结果 |
|---|---|
| `id_rsa.pub`、`id_ed25519.pub` | 无输出（未忽略）✓ |
| `kubeconfig.example` | L251 `!kubeconfig.example` 负向例外命中（未忽略）✓ |
| `src/lib/kubeconfig-loader.ts` | 无输出（未忽略）✓ |
| `keystore-manager.ts`、`jks-parser.ts` | 无输出（未忽略）✓（收窄后源码名不再误伤） |
| `.env.example`、`foo.env.example` | L45 `!*.env.example`（未忽略，既有例外不受影响）✓ |

## 2. 被追踪敏感文件清单（仅文件名）

`git ls-files` 按模式筛选（`kubeconfig*`、`*tfstate*`、`*.keystore`、`*.jks`、`*keystore*`、`id_*`、`*.pem`、`*.key`、`*.p12`、`*.pfx`、`*.ovpn`、`*.kdbx`、`.gnupg/`、`.kube/`、`.ssh/`、`.aws/*`、裸 `.env`、`.env.production`、`.env.secrets`、`.netrc`）：

- **命中：0**。§1 新增/收窄规则不会导致任何已跟踪文件被误伤，无需 `git rm --cached`、无需迁移。
- 含 `kube` 字样的已跟踪文件仅为 K8s 清单（`deploy/kubernetes/*.yaml`、`deploy/scheduler/kubernetes-deployment.yml`），属正常源码，不在忽略范围，实测未被新规则命中。
- 本轮只查文件名，未读取任何敏感内容。

## 3. .env.production 追踪状态与 AGENTS.md 表述缺口

核实结果（本副本实测）：

- `.env.production`、`.env.secrets` **均未被 git 追踪**（`git ls-files --error-unmatch` 报错 pathspec 未知）；`git ls-files -v` 无小写标记，**skip-worktree 文件为 0**。
- 两者均在盘上且靠 `.gitignore` 排除：`.env.production` 命中 L39 `.env.*`；`.env.secrets` 命中 L222 `*secret*`（另有 L53 `.env.secrets` 显式行）。
- AGENTS.md 铁律 4 现行文本（L16–18）已经是订正后版本：「当前工作副本中该文件未被 git 追踪、仅靠 `.gitignore` 排除（无 skip-worktree 标记；若某副本已跟踪它，则须先 `git update-index --skip-worktree` 再同步）」——由 `8de60fc0c8`（R185-B R-03 落地）改写，与本副本实测一致。

结论：**无表述缺口、无需改 AGENTS.md，本轮不执行任何 `update-index` 操作**（未追踪文件无可标记对象；强行建空追踪文件反而引入新风险）。残余提醒（仅建议、不执行）：将来若某副本已跟踪 `.env.production`，同步前须按铁律 4 先 `--skip-worktree`；`git add -f` 是唯一缺口，第二道防线仍不存在。

## 4. reports/ vs docs/reports/ 双目录治理方案（只出方案，不迁移）

### 4.1 现状盘点（2026-12-12 实测）

| 目录 | 已跟踪文件 | 磁盘文件（递归） | 备注 |
|---|---|---|---|
| 根 `reports/` | 216 | 488 | 顶层 127 篇 + `archive-2026/` 86 篇 + `local-archive-20261212/` 3 篇；磁盘多出的 272 篇为被 `.gitignore` 规则忽略的未跟踪报告（如 `REPORT_*.md`/`*_REPORT_*.md` 命名类，`git ls-files --others --ignored` 可见） |
| `docs/reports/` | 153 | 153 | R185 起新报告（R185-A/B/C、R186-A/B/C 等）已改入此处；含 `2026/`、`2026-10/` 子目录 |

- `scripts/gen-docs-index.mjs` 只扫描 `docs/`（`DOCS` 常量指向 `docs/`，`COLLAPSE_DIRS={process,reports}` 仅折叠 `docs/reports` 计数，不展开），根 `reports/` **不在自动清单范围内**——INDEX 漂移监控看不见根 `reports/`。
- `docs/INDEX.md` 已有手工登记与警示（L313–322「两处报告目录并存」、L421/L835 目录树与计数），但计数滞后：INDEX 写 `docs/reports/` 150 篇，实测已跟踪 153 篇（新增 R186-A/B/C 三篇未刷新；自动区块 `--write` 归属见 §4.3）。

### 4.2 统一方向

**目标态：`docs/reports/` 为唯一报告归档目录；根 `reports/` 冻结（只进不出地保留存量，不再新增跟踪文件），最终在无引用后整目录迁入 `docs/reports/archive-root-reports/` 或按批次并入。**

理由：① 新报告自 R185 起已实际写入 `docs/reports/`，根目录继续新增只会扩大双目录混乱；② 自动索引只认 `docs/`，统一后 INDEX 计数/链接可自动校验；③ 根 `reports/` 与 `docs/` 相邻的历史引用（INDEX/README 链接）须分批改写，一次性整迁风险大。

### 4.3 迁移批次（每批独立提交、只快进；本轮不执行）

- **批次 0（索引对齐，先行）**：运行 `node scripts/gen-docs-index.mjs --write` 刷新自动区块（153 篇口径），并手工订正 INDEX L313/L835 计数注记；同步检查根 `README.md` 报告链接。注：INDEX 自动区块刷新历史上归属文档轮次（R185-C/R186-C 均声明「未 add/commit docs/INDEX.md」），执行批次 0 时须单独派单或与 INDEX 轮次合流，避免并发冲突。
- **批次 1（冻结新增）**：在 INDEX 与两目录 README 中明文「根 `reports/` 冻结，新增报告一律入 `docs/reports/`」；不改 `.gitignore`（根 `reports/` 已跟踪文件靠 `git mv` 保历史，忽略规则不拦已跟踪路径；未跟踪的 272 篇忽略文件不在任何批次内，逐篇判断去留，不随迁）。
- **批次 2（近批次先迁）**：按 `git mv` 分批迁入命名规范的近期报告（如 `R183-*`、`R184-*` 系列及顶层审计类），每批后跑 `gen-docs-index --check` + 链接抽查；保留原路径的历史链接由 INDEX 手工条目同步改写。
- **批次 3（归档收尾）**：剩余存量（`archive-2026/` 86 篇等）整批迁入 `docs/reports/archive-root-reports-2026/`；根 `reports/` 只留一页 `README.md`（跳转说明+历史批次清单）后删除目录，双 INDEX 计数合并为一。

### 4.4INDEX 生成影响

- 批次 2/3 每迁一批，`docs/reports/` 自动计数随之增长，须同批 `--write` 刷新（当前实测 150→153 的差值即是未刷新证据，勿攒到最后）。
- `COLLAPSE_DIRS` 仅按目录名 `reports` 折叠，迁移后根 `reports/` 的自动条目自然消失，无需改脚本；若将来根 `reports/` 留跳转 README，该文件在 `docs/` 扫描范围外，不进自动清单，属预期。

## 5. 提交范围

- `.gitignore`（敏感段残余变体补强 + 两条过宽式收窄）、本报告 `docs/reports/R186-D-repo-governance.md`。
- 未改 `AGENTS.md`（表述已对齐，见 §3）；未提交 `docs/INDEX.md`（自动区块刷新留待 §4.3 批次 0/INDEX 轮次）；工作区内他人在制品（`scripts/strip-standalone-env.mjs`、R186-A 报告未跟踪文件等）不碰、不 add。
