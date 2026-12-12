# R187-C 附录 — 分支治理全表明细

- 生成时间：2026-12-12（Asia/Shanghai）
- 基线 main：`02f668585d24d6038ff367a09efb75b5425012f5`
- 方法：只读采集（`git log -1` / `merge-base --is-ancestor` / `rev-list --count` / `diff --shortstat` / `diff --name-only`）。**未执行任何删除。**
- 「相对 main 的独有改动」列的统计口径：`git diff --shortstat <merge-base> <branch>`（该分支自分叉点起的净改动）

---

## A. 本地 dependabot 分支（24）

| # | 分支 | HEAD 短 sha | 最后提交日期 | 最后提交主题 | 已并入 main | ahead | behind | 相对 main 的独有改动（自 merge-base） | 主要涉及文件 | 建议动作 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `dependabot/docker/docker-base-cddebfc9ff` | `92e3eefb32` | 2026-04-21 07:11:55 +0000 | chore(deps-docker): bump node in the docker-base group | 否 | 1 | 902 | 8 files changed, 17 insertions(+), 17 deletions(-) | Dockerfile Dockerfile.auth Dockerfile.dev Dockerfile.optimized Dockerfile.production Dockerfile.production-optimized Dockerfile.production.optimized Dockerfile.static  | 需人工审阅（Node 25 非 LTS）→ 关闭 PR，分支可删 |
| 2 | `dependabot/github_actions/actions-core-ebf2442a58` | `9bf079b99f` | 2026-04-22 07:12:02 +0000 | ci(deps): bump the actions-core group with 3 updates | 否 | 1 | 892 | 7 files changed, 59 insertions(+), 59 deletions(-) | .github/workflows/ci.yml .github/workflows/performance-audit.yml .github/workflows/preview.yml .github/workflows/security-scan.yml .github/workflows/tests.yml .github/workflows/v191-e2e-tests.yml .github/workflows/version-check.yml  | 需人工审阅（大版本跳跃）→ 重开 PR，分支可删 |
| 3 | `dependabot/github_actions/actions-docker-6534b7915f` | `d70ee1fdd8` | 2026-04-22 07:12:03 +0000 | ci(deps): bump the actions-docker group with 4 updates | 否 | 1 | 892 | 2 files changed, 5 insertions(+), 5 deletions(-) | .github/workflows/ci.yml .github/workflows/security-scan.yml  | 删除 |
| 4 | `dependabot/github_actions/actions/download-artifact-8` | `944b15e00c` | 2026-04-02 23:56:16 +0000 | ci(deps): bump actions/download-artifact from 4 to 8 | 否 | 1 | 1090 | 2 files changed, 3 insertions(+), 3 deletions(-) | .github/workflows/ci.yml .github/workflows/tests.yml  | 删除 |
| 5 | `dependabot/github_actions/actions/upload-artifact-7` | `48dd3dcf03` | 2026-04-02 23:56:24 +0000 | ci(deps): bump actions/upload-artifact from 4 to 7 | 否 | 1 | 1090 | 3 files changed, 8 insertions(+), 8 deletions(-) | .github/workflows/ci.yml .github/workflows/security-scan.yml .github/workflows/tests.yml  | 删除 |
| 6 | `dependabot/github_actions/codecov/codecov-action-5` | `4796527755` | 2026-03-21 10:15:35 +0000 | ci(deps): bump codecov/codecov-action from 4 to 5 | 否 | 1 | 1237 | 1 file changed, 1 insertion(+), 1 deletion(-) | .github/workflows/ci-pr.yml  | 删除 |
| 7 | `dependabot/github_actions/github/codeql-action-4` | `11170e6817` | 2026-03-21 02:29:31 +0000 | ci(deps): bump github/codeql-action from 3 to 4 | 否 | 1 | 1240 | 1 file changed, 1 insertion(+), 1 deletion(-) | .github/workflows/security-scan.yml  | 删除 |
| 8 | `dependabot/npm_and_yarn/csstools/css-syntax-patches-for-csstree-1.1.2` | `a2df43d42d` | 2026-03-30 07:53:59 +0000 | chore(deps)(deps): bump @csstools/css-syntax-patches-for-csstree | 否 | 1 | 1120 | 1 file changed, 3 insertions(+), 65 deletions(-) | pnpm-lock.yaml  | 删除 |
| 9 | `dependabot/npm_and_yarn/dev-tools-4a2bcddb0b` | `f7c4098901` | 2026-03-22 02:21:26 +0000 | chore(deps-dev)(deps-dev): bump eslint in the dev-tools group | 否 | 1 | 1216 | 3 files changed, 315 insertions(+), 766 deletions(-) | package-lock.json package.json pnpm-lock.yaml  | 删除 |
| 10 | `dependabot/npm_and_yarn/dev-tools-d9507c95a5` | `6f939d7465` | 2026-04-11 15:17:56 +0000 | chore(deps-dev)(deps-dev): bump the dev-tools group with 2 updates | 否 | 1 | 963 | 3 files changed, 3694 insertions(+), 1923 deletions(-) | package-lock.json package.json pnpm-lock.yaml  | 删除（但记录 eslint10/TS6 升级意图） |
| 11 | `dependabot/npm_and_yarn/lucide-react-1.7.0` | `ac12b7f5f1` | 2026-03-31 22:43:26 +0000 | chore(deps)(deps): bump lucide-react from 0.577.0 to 1.7.0 | 否 | 1 | 1107 | 3 files changed, 2413 insertions(+), 2538 deletions(-) | package-lock.json package.json pnpm-lock.yaml  | 删除 |
| 12 | `dependabot/npm_and_yarn/msw-2.12.14` | `29d69bae36` | 2026-03-21 14:48:07 +0000 | chore(deps-dev)(deps-dev): bump msw from 2.12.13 to 2.12.14 | 否 | 1 | 1233 | 3 files changed, 1399 insertions(+), 856 deletions(-) | package-lock.json package.json pnpm-lock.yaml  | 删除 |
| 13 | `dependabot/npm_and_yarn/nextjs-0f8313140b` | `6e8d2b76f6` | 2026-03-21 14:48:28 +0000 | chore(deps)(deps): bump the nextjs group across 1 directory with 10 updates | 否 | 1 | 1233 | 3 files changed, 1490 insertions(+), 947 deletions(-) | package-lock.json package.json pnpm-lock.yaml  | 删除 |
| 14 | `dependabot/npm_and_yarn/nextjs-5a7daeb66e` | `499511e4c7` | 2026-03-22 02:01:18 +0000 | chore(deps)(deps): bump the nextjs group across 1 directory with 10 updates | 否 | 1 | 1218 | 1 file changed, 1407 insertions(+), 451 deletions(-) | pnpm-lock.yaml  | 删除 |
| 15 | `dependabot/npm_and_yarn/nextjs-c17686c997` | `d2b7601e8e` | 2026-04-06 07:22:41 +0000 | chore(deps-dev)(deps-dev): bump @next/bundle-analyzer | 否 | 1 | 998 | 3 files changed, 2336 insertions(+), 256 deletions(-) | package-lock.json package.json pnpm-lock.yaml  | 删除 |
| 16 | `dependabot/npm_and_yarn/nextjs-ffa1af777e` | `e882ff3db2` | 2026-04-21 01:36:08 +0000 | chore(deps-dev)(deps-dev): bump @next/bundle-analyzer | 否 | 1 | 904 | 3 files changed, 1987 insertions(+), 238 deletions(-) | package-lock.json package.json pnpm-lock.yaml  | 删除 |
| 17 | `dependabot/npm_and_yarn/opentelemetry/sdk-trace-base-2.6.1` | `e628923d93` | 2026-04-21 01:35:17 +0000 | chore(deps)(deps): bump @opentelemetry/sdk-trace-base | 否 | 1 | 904 | 1 file changed, 1990 insertions(+), 174 deletions(-) | package-lock.json  | 删除 |
| 18 | `dependabot/npm_and_yarn/pretty-format-27.5.1` | `e7e6155ee2` | 2026-03-21 02:38:50 +0000 | chore(deps-dev)(deps-dev): bump pretty-format from 3.8.0 to 27.5.1 | 否 | 1 | 1240 | 1 file changed, 813 insertions(+), 283 deletions(-) | pnpm-lock.yaml  | 删除 |
| 19 | `dependabot/npm_and_yarn/react-core-4ec730f73f` | `6e0523dc63` | 2026-04-22 05:36:47 +0000 | chore(deps)(deps): bump the react-core group with 2 updates | 否 | 1 | 893 | 3 files changed, 2141 insertions(+), 386 deletions(-) | package-lock.json package.json pnpm-lock.yaml  | 删除 |
| 20 | `dependabot/npm_and_yarn/swc/core-1.15.24` | `e7da0e3341` | 2026-04-18 11:56:46 +0000 | chore(deps)(deps): bump @swc/core from 1.15.18 to 1.15.24 | 否 | 1 | 924 | 1 file changed, 2830 insertions(+), 326 deletions(-) | package-lock.json  | 删除 |
| 21 | `dependabot/npm_and_yarn/swc/core-1.15.30` | `a8c9985375` | 2026-04-22 05:36:07 +0000 | chore(deps)(deps): bump @swc/core from 1.15.18 to 1.15.30 | 否 | 1 | 893 | 1 file changed, 2071 insertions(+), 255 deletions(-) | package-lock.json  | 删除 |
| 22 | `dependabot/npm_and_yarn/types/socket.io-3.0.2` | `1beffe174e` | 2026-03-22 02:00:06 +0000 | chore(deps-dev)(deps-dev): bump @types/socket.io from 3.0.1 to 3.0.2 | 否 | 1 | 1218 | 3 files changed, 1478 insertions(+), 468 deletions(-) | package-lock.json package.json pnpm-lock.yaml  | 删除 |
| 23 | `dependabot/npm_and_yarn/typescript-eslint-8.57.2` | `73046234c6` | 2026-03-31 22:43:18 +0000 | chore(deps-dev)(deps-dev): bump typescript-eslint from 8.57.1 to 8.57.2 | 否 | 1 | 1107 | 2 files changed, 2423 insertions(+), 335 deletions(-) | package-lock.json pnpm-lock.yaml  | 删除 |
| 24 | `dependabot/npm_and_yarn/typescript-eslint-8.58.0` | `0db9561533` | 2026-04-21 01:35:23 +0000 | chore(deps-dev)(deps-dev): bump typescript-eslint from 8.57.1 to 8.58.0 | 否 | 1 | 904 | 1 file changed, 2058 insertions(+), 242 deletions(-) | package-lock.json  | 删除 |

---

## B. 远端 dependabot 引用（22 = origin/11 + 7zi/11）

> 说明：`origin/` 与 `7zi/` 指向同一 GitHub 仓库（https://github.com/songzuo/7zi.git），是两组本地远端跟踪引用。删除本地引用不等于删除 GitHub 分支。

| 远端引用 | HEAD 短 sha | 最后提交日期 | 主题 | 已并入 main | ahead | 备注 |
|---|---|---|---|---|---|---|
| `origin/dependabot/docker/docker-base-cddebfc9ff` | `924238bfca` | 2026-05-19 19:39:55 +0000 | chore(deps-docker): bump node | 否 | 1 | 本地存在同名旧分支（内容不同） |
| `origin/dependabot/github_actions/actions-core-ebf2442a58` | `643673bebb` | 2026-05-13 07:15:47 +0000 | ci(deps): bump the actions-core group across 1 directory with 3 updates | 否 | 1 | 本地存在同名旧分支（内容不同） |
| `origin/dependabot/github_actions/actions-docker-6534b7915f` | `2ed3ed6749` | 2026-05-13 07:15:24 +0000 | ci(deps): bump the actions-docker group across 1 directory with 4 updates | 否 | 1 | 本地存在同名旧分支（内容不同） |
| `origin/dependabot/github_actions/actions/download-artifact-8` | `8d5fcccbba` | 2026-04-02 23:56:16 +0000 | ci(deps): bump actions/download-artifact from 4 to 8 | 否 | 111 | **远端比本地新**（ahead 异常高），本地同名分支内容已被远端取代 |
| `origin/dependabot/github_actions/actions/upload-artifact-7` | `562584286e` | 2026-04-02 23:56:24 +0000 | ci(deps): bump actions/upload-artifact from 4 to 7 | 否 | 111 | **远端比本地新**（ahead 异常高），本地同名分支内容已被远端取代 |
| `origin/dependabot/github_actions/github/codeql-action-4` | `db9df7aec0` | 2026-03-21 02:29:31 +0000 | ci(deps): bump github/codeql-action from 3 to 4 | 否 | 1 | 本地存在同名旧分支（内容不同） |
| `origin/dependabot/npm_and_yarn/nextjs-200c53ca3b` | `2600158d66` | 2026-06-01 23:15:51 +0000 | chore(deps)(deps): bump the nextjs group across 1 directory with 12 updates | 否 | 1 | 本地存在同名旧分支（内容不同） |
| `origin/dependabot/npm_and_yarn/opentelemetry/sdk-trace-base-2.6.1` | `16d6d5cc0c` | 2026-04-21 01:35:17 +0000 | chore(deps)(deps): bump @opentelemetry/sdk-trace-base | 否 | 297 | **远端比本地新**（ahead 异常高），本地同名分支内容已被远端取代 |
| `origin/dependabot/npm_and_yarn/react-core-388b784d7d` | `822439b5be` | 2026-05-25 10:22:53 +0000 | chore(deps)(deps): bump the react-core group across 1 directory with 3 updates | 否 | 1 | 本地存在同名旧分支（内容不同） |
| `origin/dependabot/npm_and_yarn/swc/core-1.15.30` | `a47172effb` | 2026-04-30 06:05:02 +0000 | chore(deps)(deps): bump @swc/core from 1.15.18 to 1.15.32 | 否 | 1 | 本地存在同名旧分支（内容不同） |
| `origin/dependabot/npm_and_yarn/typescript-eslint-8.58.0` | `020b35b794` | 2026-04-30 06:04:44 +0000 | chore(deps-dev)(deps-dev): bump typescript-eslint from 8.57.1 to 8.59.1 | 否 | 1 | 本地存在同名旧分支（内容不同） |
| `7zi/dependabot/docker/docker-base-cddebfc9ff` | `924238bfca` | 2026-05-19 19:39:55 +0000 | chore(deps-docker): bump node | 否 | 1 | 与 origin 同名引用同源（同一 GitHub 仓库） |
| `7zi/dependabot/github_actions/actions-core-ebf2442a58` | `643673bebb` | 2026-05-13 07:15:47 +0000 | ci(deps): bump the actions-core group across 1 directory with 3 updates | 否 | 1 | 与 origin 同名引用同源（同一 GitHub 仓库） |
| `7zi/dependabot/github_actions/actions-docker-6534b7915f` | `2ed3ed6749` | 2026-05-13 07:15:24 +0000 | ci(deps): bump the actions-docker group across 1 directory with 4 updates | 否 | 1 | 与 origin 同名引用同源（同一 GitHub 仓库） |
| `7zi/dependabot/github_actions/actions/download-artifact-8` | `8d5fcccbba` | 2026-04-02 23:56:16 +0000 | ci(deps): bump actions/download-artifact from 4 to 8 | 否 | 111 | 与 origin 同名引用同源（同一 GitHub 仓库） |
| `7zi/dependabot/github_actions/actions/upload-artifact-7` | `562584286e` | 2026-04-02 23:56:24 +0000 | ci(deps): bump actions/upload-artifact from 4 to 7 | 否 | 111 | 与 origin 同名引用同源（同一 GitHub 仓库） |
| `7zi/dependabot/github_actions/github/codeql-action-4` | `db9df7aec0` | 2026-03-21 02:29:31 +0000 | ci(deps): bump github/codeql-action from 3 to 4 | 否 | 1 | 与 origin 同名引用同源（同一 GitHub 仓库） |
| `7zi/dependabot/npm_and_yarn/nextjs-200c53ca3b` | `2600158d66` | 2026-06-01 23:15:51 +0000 | chore(deps)(deps): bump the nextjs group across 1 directory with 12 updates | 否 | 1 | 与 origin 同名引用同源（同一 GitHub 仓库） |
| `7zi/dependabot/npm_and_yarn/opentelemetry/sdk-trace-base-2.6.1` | `16d6d5cc0c` | 2026-04-21 01:35:17 +0000 | chore(deps)(deps): bump @opentelemetry/sdk-trace-base | 否 | 297 | 与 origin 同名引用同源（同一 GitHub 仓库） |
| `7zi/dependabot/npm_and_yarn/react-core-388b784d7d` | `822439b5be` | 2026-05-25 10:22:53 +0000 | chore(deps)(deps): bump the react-core group across 1 directory with 3 updates | 否 | 1 | 与 origin 同名引用同源（同一 GitHub 仓库） |
| `7zi/dependabot/npm_and_yarn/swc/core-1.15.30` | `a47172effb` | 2026-04-30 06:05:02 +0000 | chore(deps)(deps): bump @swc/core from 1.15.18 to 1.15.32 | 否 | 1 | 与 origin 同名引用同源（同一 GitHub 仓库） |
| `7zi/dependabot/npm_and_yarn/typescript-eslint-8.58.0` | `020b35b794` | 2026-04-30 06:04:44 +0000 | chore(deps-dev)(deps-dev): bump typescript-eslint from 8.57.1 to 8.59.1 | 否 | 1 | 与 origin 同名引用同源（同一 GitHub 仓库） |

### B.1 其余远端引用

| 远端引用 | 最后提交 | 已并入 main | ahead | 建议 |
|---|---|---|---|---|
| `7zi/main` | 2026-12-12 00:20:36 +0800 | 是 | 0 | 保留 |
| `7zi/wabi/fix-7zi-e2e-startup` | 2026-10-26 07:27:35 +0000 | 否 | 7 | 需人工审阅（ahead 7，未并入） |
| `botmem/backup/bot2-unpushed-20261101` | 2026-10-24 00:53:04 +0800 | 否 | 64526 | 保留 |
| `botmem/main` | 2026-12-12 15:10:08 +0800 | 否 | 8069 | 保留 |
| `origin/main` | 2026-12-12 15:11:57 +0800 | 是 | 0 | 保留 |
| `origin/wabi/fix-7zi-e2e-startup` | 2026-10-26 07:27:35 +0000 | 否 | 7 | 需人工审阅（ahead 7，未并入） |

---

## C. 其他本地分支（6）

| 分支 | HEAD 短 sha | 最后提交日期 | 主题 | 已并入 main | ahead | behind | 相对 main 的独有改动（自 merge-base） | 建议动作 |
|---|---|---|---|---|---|---|---|---|
| `backup-before-rewrite` | `7b90e05ee1` | 2026-03-13 02:04:15 +0100 | feat: Claw-Mesh 协作系统部署完成 | 否 | 84 | 1360 | 6273 files changed, 1399207 insertions(+), 9405 deletions(-) | **需人工审阅** → bundle + tag 后再议 |
| `cleanup/dead-code-2026-03-22` | `d78a1d1e30` | 2026-03-22 02:37:44 +0100 | fix: auth test environment and TypeScript union type issues | 否 | 2 | 1220 | 79 files changed, 7854 insertions(+), 3803 deletions(-) | **需人工审阅** → 打 tag 后可删 |
| `main` | `fff9310df5` | 2026-12-12 15:22:02 +0800 | docs(R187-D): 刷新 docs/INDEX 并新增报告归档约定说明 | 是 | 0 | 0 | 无差异（fully merged） | 保留（当前分支） |
| `release/2026.03.20` | `34127b4ebe` | 2026-03-21 11:14:23 +0100 | chore: 同步最新优化更改到 release 分支 | 是 | 0 | 1239 | 无差异（fully merged） | **删除**（可安全，先打 tag） |
| `server-local-archive-20261208` | `8a9efa1f55` | 2026-12-08 21:29:41 +0800 | docs: 更新记忆文件 | 否 | 11 | 411 | 29 files changed, 2383 insertions(+), 25 deletions(-) | **保留**（留档分支，本地独有内容载体） |
| `server-local-archive-20261211` | `d4c2ecc2ab` | 2026-12-11 08:48:21 +0800 | docs: 更新工作区文件 | 是 | 0 | 258 | 无差异（fully merged） | **删除**（可安全，先打 tag） |
| `temp-fix-secret` | `88b6929125` | 2026-04-02 14:45:50 +0200 | feat: v1.8.0 Visual Workflow Orchestrator core implementation | 否 | 39 | 1119 | 2773 files changed, 595372 insertions(+), 279502 deletions(-) | **需人工审阅** → 见正文 §4 |

---

## D. `temp-fix-secret` 敏感文件清单（仅路径与性质，无内容）

| 路径 | main | temp-fix-secret | 性质 |
|---|---|---|---|
| `.env.production` | 无 | 有 | 生产环境变量文件（被 git 追踪，违反 AGENTS.md 铁律 4） |
| `.env.test` | 无 | 有 | 测试环境变量文件（被 git 追踪） |
| `.env.example` | 有 | 有 | 模板文件（无害） |
| `7zi-frontend/.env.production` | 无 | 无 | 嵌套前端生产环境变量文件 |
| `7zi-frontend/fix-jwt-secret.patch` | 无 | 有 | JWT 密钥相关补丁（历史遗留） |
| `7zi-frontend/jwt-secret.test.ts` | 有 | 有 | JWT 相关测试文件（与 main 有 +87/−81 差异） |
| `docs/reports/JWT_SECRET_FIX_REPORT.md` | 有 | 无 | 密钥修复报告文档（main 已落地于 docs/reports/） |

> 结构化统计（不含任何值）：temp-fix-secret 的 `.env.production` 共 7 个赋值项，4 个值长度 ≥8 字符，经形态判定全部为非机密类（站点 URL / GitHub 仓库标识 / Plausible 站点 id / NODE_ENV / PORT / HOSTNAME）；**未发现长随机串或 base64 形态的凭据**。`.env.test` 20 项中 11 项非平凡（以测试桩为主）。

---

## E. 判定口径

- **已并入 main = 是** ⇔ `git merge-base --is-ancestor <branch> main` 返回 0（拓扑上 main 包含该分支全部提交）→ 删除不丢任何提交。
- **已并入 main = 否** ⇔ 该分支含有 main 未包含的提交 → 删除会**丢弃未合并提案**，属不可逆内容决策，必须由人判断其内容价值。
- **ahead** = `git rev-list --count main..<branch>`（该分支独有的提交数）。
- **behind** = `git rev-list --count <branch>..main`（该分支落后 main 的提交数）。
- **相对 main 的独有改动** = `git diff --shortstat <merge-base> <branch>`，反映该分支自分叉点起的净改动规模。
