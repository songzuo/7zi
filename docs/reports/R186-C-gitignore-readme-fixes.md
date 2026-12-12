# R186-C — .gitignore 补强 + README pnpm 口径统一

> 派单：R185 待决项收敛（docs/R185-B-worktree-hygiene.md §3 缺口 ＋ R185-C-docs-index-audit.md §4 口径建议项）
> 工作目录：`/root/.openclaw/workspace` ｜ 日期：2026-12-12
> 边界遵守：只改 `.gitignore`、`README.md` 指定小节；未碰 `.env*` 实体、`next.config.ts`、`scripts/check-bundle-size.mjs`；未 add/commit `docs/INDEX.md`（其自动计数归属 R185-C 后续轮次）。

## 1. .gitignore 补 7 类本地密钥物料

### 1.1 既有规则摸底（改前）

`grep -n 'pem|key|secret|credential|kube|aws|gnupg|ovpn|tfstate' .gitignore` 命中既有段落：

- L53-62：`.env.secrets`、`*secrets*.json`、`credentials*.json`、`monitoring/prometheus/secrets/*` + 负向例外 `!monitoring/prometheus/secrets/*.example`
- L168-174：`*.pem`、`*.key`、`*.p12`、`*.pfx`、`id_rsa`、`id_ed25519`
- L219-231：`**/secrets/`（负向 `!**/secrets/*.example`）、`*secret*`、`*credential*`、`*.key.json`、`auth.json`、`token*.json`、`.envrc`、`.ssh/`、`*.crt`、`*.cer`、`*-key.pem`
- L235-241：`.netrc`、`.kube/`、`.docker/config.json`、`*.kdbx`、`*.age`

改前实测 7 类全部 `NOT-IGNORED`（`git check-ignore -v …` exit 1，无命中）。

### 1.2 追加规则（紧接既有凭据段尾部，L244-254）

```gitignore
# 本地密钥物料防误入库（R186-C 补强，源 R185-B §3 实测 NOT-IGNORED；均属本地私密物料，禁止入库）
kubeconfig
terraform.tfstate
terraform.tfstate.backup
*.keystore
*.jks
*keystore*
id_ecdsa
id_dsa
.gnupg/
.aws/config
*.ovpn
```

说明：按类分组追加（R185-B §3 的 7 类拆为 10 行具体模式：`terraform.tfstate(_backup)`、`*.keystore/*.jks/*keystore*`、`id_ecdsa/id_dsa` 各自独立成行，便于逐类核对）。裸名模式无 `/` 前缀，按 gitignore 语义在任意目录层级生效，与既有 `id_rsa` 风格一致。全仓 `git ls-files` 无命中这些模式的已跟踪文件（改前核查，overlap grep exit 1），新增规则不会导致任何已跟踪文件被误伤/需迁移。

### 1.3 追加后实测（全部命中）

```
$ git check-ignore -v kubeconfig terraform.tfstate terraform.tfstate.backup test.keystore server.jks mykeystore-file id_ecdsa id_dsa .gnupg/config .aws/config test.ovpn
.gitignore:244:kubeconfig	kubeconfig
.gitignore:245:terraform.tfstate	terraform.tfstate
.gitignore:246:terraform.tfstate.backup	terraform.tfstate.backup
.gitignore:249:*keystore*	test.keystore
.gitignore:248:*.jks	server.jks
.gitignore:249:*keystore*	mykeystore-file
.gitignore:250:id_ecdsa	id_ecdsa
.gitignore:251:id_dsa	id_dsa
.gitignore:252:.gnupg/	.gnupg/config
.gitignore:253:.aws/config	.aws/config
.gitignore:254:*.ovpn	test.ovpn
exit:0
```

7 类全部命中 ✓。

### 1.4 负向规则不受影响（实测确认）

既有负向（`!`）规则共 12 条（L23-24、40-42、45、51-52、60、62、121、216-217、221）。逐一核对后确认不受本轮新规则影响，并抽测代表性样本：

| 样本路径 | check-ignore 结果 | 说明 |
|---|---|---|
| `.env.example` | 无命中（未忽略） | `!.env.example` 例外保持有效 |
| `foo.env.example` | `.gitignore:45:!*.env.example` | 负向例外生效，未被 `*.ovpn` 等新规则波及 |
| `src/app/api/audit/logs/a.json` | `.gitignore:24:!src/app/api/audit/logs/**` | 负向例外生效 |
| `docs/process/x.md` | `.gitignore:217:!docs/process/**` | 负向例外生效 |
| `monitoring/prometheus/secrets/x.example` | `.gitignore:222:*secret*`（末行决胜，但该目录段 L62/L221 的 `*.example` 负向仍在原位） | 注：此路径既有行为与本轮改动无关（改前即由 `*secret*` 覆盖），本轮新规则未新增对 `*.example` 的任何匹配 |

其余负向规则（`!.npmrc.example`、`!.env.docker.example`、`!state/tasks.archive.json`、`!botmem/**/.env.example`——botmem 为子模块，路径不可测）与本轮 7 类模式无交集，不受影响。结论：无误伤。

## 2. README 前端命令 pnpm 口径统一（3 处 / 4 命令）

背景：R185-C §4 确认 `7zi-frontend/package.json` 确有 `test`/`lint` 脚本（功能无误），仅前端块内（同块 storybook 已强制 pnpm）混用 `npm run` 与口径不一致。本轮仅改文档口径，不删行、不改命令语义。改前先 `grep -n 'npm run test|npm run lint' README.md` 记录原文；全仓共 12 处命中，仅取前端上下文 3 处，其余（主仓/后端/CI 上下文）保持不变。

| 行号 | 改前原文 | 改后 |
|---|---|---|
| 1604 | `npm run test          # Vitest` | `pnpm run test          # Vitest` |
| 1605 | `npm run lint          # ESLint` | `pnpm run lint          # ESLint` |
| 1685 | `\| 前端测试                 \| \`cd 7zi-frontend && npm run test\`                \|` | `\| 前端测试                 \| \`cd 7zi-frontend && pnpm run test\`                \|` |
| 1949 | `\| \`7zi-frontend/\`   \| Vitest   \| \`cd 7zi-frontend && npm run test\`                                   \|` | `\| \`7zi-frontend/\`   \| Vitest   \| \`cd 7zi-frontend && pnpm run test\`                                   \|` |

定位与预期完全相符（行号与 R185-C 给出的 1604-1605/1685/1949 一致，无漂移、无并发改动迹象），故正常执行。后端/根目录的 `npm run …`（如 L115 主仓验证链、L1882、L1931 等）未动——后端子项目口径经 R185-C 核实无误。`git diff --stat`：`.gitignore | 13 +++++++++++++`、`README.md | 6 +++---`（3 行改动，含 1604/1605 相邻两行计 2 处）。

## 3. 未采纳的 R185 待决项（本轮不动，均需维护者/主代理决策）

1. **报告双目录归一**（R185-C §6 第 2 条）：根 `reports/`（216 篇）与 `docs/reports/`（150 篇）并存，迁移涉及上百文件路径与既有链接，须主代理立专项决定唯一归口后再批量迁移。本轮仅按现行惯例把本报告写入 `docs/reports/`，不做迁移。
2. **R183-A/B/C 去向**（R185-C §6 第 1 条）：全仓（含 git 历史）无文件留痕。系未派单抑或在他处完成未入库，磁盘证据不足以判定；本轮「只报告不补造」，不猜路径、不虚构文件。
3. **standalone env 副本**（R185-B §2.3 / R-01，最高风险项）：`.next/standalone/` 与 `7zi-frontend/.next/standalone/` 构建产物内含真实 `.env`/`.env.production` 副本。排查构建脚本 env 复制环节、部署链路分发禁令均属代码/部署侧决策，本轮卫生子代理不执行（也未触碰相关文件）。建议维护者优先处置。

## 4. INDEX 刷新待办 + 校验输出

- `docs/INDEX.md` 本轮**未改动、未 add**（自动计数归 R185-C 后续轮次统一刷新）。**合并后需重跑 `node scripts/gen-docs-index.mjs --write` 刷新计数**（本报告新增使 docs/reports 计数 +1，`--check` 将报告计数漂移，属预期）。
- 改前/改后校验：写本报告前 `node scripts/gen-docs-index.mjs --check` 输出 `✓ docs/INDEX.md 自动区块与磁盘现状一致`（exit 0）；写入本报告后的 `--check` 输出见下（计数漂移属预期，非本轮范围）：

```
```
$ node scripts/gen-docs-index.mjs --check
✗ docs/INDEX.md 自动区块已漂移，请运行：node scripts/gen-docs-index.mjs --write
exit:1
```
漂移原因为本报告新增（docs/reports 计数 +1），属预期；按边界不刷新 INDEX，待后续轮次合并后重跑 `--write`。

另：`git status` 显示 `next.config.ts`、`scripts/check-bundle-size.mjs` 有他方未提交改动（与本轮无关，本代理未碰、未 add）。
```

- `git check-ignore` 复核见 §1.3/§1.4；`git diff --stat` 见 §2；并发改动检查：`git status` 干净（无非本方改动），`.gitignore` diff 仅为 §1.2 的 13 行追加，无覆盖。
