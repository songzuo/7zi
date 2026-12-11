# 仓库清理决策清单（2026-12-12）

> 用途：把「本地分支堆积 / 重复 remote」的盘点结论交给主人裁决。
> **本文档只是清单，本轮未删除任何分支、未改任何 remote、未做 force push。**
> 依据 AGENTS.md 铁律：禁删分支、禁 force push、禁 `reset --hard` / `clean -fd`；留档分支需核对回灌后再清。

## 复核基线

- 工作副本：`/root/.openclaw/workspace`，`main @ 419622e665`，与 `origin/main` 同步（0/0），工作区干净
- 已执行：`git fetch --prune origin` / `git fetch --prune 7zi`（仅刷新引用，未删引用）
- 复核命令：`for-each-ref`、`merge-base --is-ancestor`、`rev-list --count main..<branch>`、`git cherry`、`rev-parse` 比对
- 本地分支 31 个 → 实测 31 个（含 `main`）；`origin` / `7zi` / `ssh` 三个 remote 指向同一仓库，`botmem` 为子模块仓

## 一、对原盘点的三处修正（实测与原报告不一致）

1. **「与远端同一 SHA」不成立**：原报告称 6 个 dependabot 分支与远端同 SHA。实测本地与 `origin` / `7zi` 同名分支 **全部 SHA 不同**（已分叉），例如：
   - `download-artifact-8`：本地 `944b15e0` vs origin `8d5fcccb`
   - `upload-artifact-7`：本地 `48dd3dcf` vs origin `56258428`
   - `codeql-action-4`：本地 `11170e68` vs origin `db9df7ae`
   - `sdk-trace-base-2.6.1`：本地 `e628923d` vs origin `16d6d5cc`
   - `swc/core-1.15.30`：本地 `a8c99853` vs origin `a47172ef`
   - `typescript-eslint-8.58.0`：本地 `0db95615` vs origin `020b35b7`
2. **原报告漏列 1 个分支**：`dependabot/npm_and_yarn/typescript-eslint-8.57.2`（本地独有，1 个未合入提交）。
3. **`git fetch --prune` 后远端副本已减少**：多个分支的 `origin/*`、`7zi/*` 引用已不存在（如 `lucide-react-1.7.0`、`nextjs-c17686c997`、`nextjs-ffa1af777e`、`react-core-4ec730f73f`、`dev-tools-d9507c95a5` 等共 15 个），因此原报告的 A/B 分级需按 prune 后实况重算——本清单已按实况重列。

**共同事实（复核确认）**：全部 dependabot 分支各含 1 个独有提交，`git cherry main <branch>` 均为 `+`（该补丁**未**进入 main），最后提交时间在 2026-03 ~ 2026-04（距今约 8 个月）。其内容为依赖版本跳变，已被 main 后续版本超越（main 实际：next `^16.5.1`、react `^19.3.1`、msw `^2.15.0`）。

## 二、待主人裁决清单

### A. 可安全删除（已并入 main，`git branch -d` 即可，无任何内容损失）

| 分支 | 依据 |
|---|---|
| `release/2026.03.20` | tip `34127b4ebe` 已是 main 祖先，独有提交 0 |
| `server-local-archive-20261211` | 独有提交 0，内容已在 main（**注**：属留档分支系列，铁律要求「核对后再清」，请确认已核对） |

### B. 仅本地存在、删则永久放弃（各含 1 个未合入提交）

> 实测共 **15** 个（下表列出全部）。

| 分支 | 说明 |
|---|---|
| `dependabot/github_actions/codecov/codecov-action-5` | 仅本地，无远端副本 |
| `dependabot/npm_and_yarn/csstools/css-syntax-patches-for-csstree-1.1.2` | 同上 |
| `dependabot/npm_and_yarn/dev-tools-4a2bcddb0b` | 同上 |
| `dependabot/npm_and_yarn/dev-tools-d9507c95a5` | 同上 |
| `dependabot/npm_and_yarn/lucide-react-1.7.0` | 同上（版本 1.7.0 已被 main 的 ^1.89.0 超越） |
| `dependabot/npm_and_yarn/msw-2.12.14` | 同上（已被 main 的 ^2.15.0 超越） |
| `dependabot/npm_and_yarn/nextjs-0f8313140b` | 同上 |
| `dependabot/npm_and_yarn/nextjs-5a7daeb66e` | 同上 |
| `dependabot/npm_and_yarn/nextjs-c17686c997` | 同上 |
| `dependabot/npm_and_yarn/nextjs-ffa1af777e` | 同上（**复核修正**：prune 后其 `origin/*`、`7zi/*` 引用已不存在，实为仅本地） |
| `dependabot/npm_and_yarn/pretty-format-27.5.1` | 同上 |
| `dependabot/npm_and_yarn/react-core-4ec730f73f` | 同上（**复核修正**：prune 后无远端副本，实为仅本地） |
| `dependabot/npm_and_yarn/swc/core-1.15.24` | 同上 |
| `dependabot/npm_and_yarn/types/socket.io-3.0.2` | 同上 |
| `dependabot/npm_and_yarn/typescript-eslint-8.57.2` | 同上（原报告漏列） |

内容层面均只是 lockfile / package.json 的版本跳变，删后 Dependabot 可按周自动重开新 PR；但**「删掉后 GitHub 上对应旧 PR 不会再更新」**这一点请知悉。

### C. 本地与远端同名但已分叉（删本地不丢远端，但本地那份独有提交将消失）

> 实测共 **9** 个：docker-base-cddebfc9ff、actions-core-ebf2442a58、actions-docker-6534b7915f、download-artifact-8、upload-artifact-7、codeql-action-4、sdk-trace-base-2.6.1、swc/core-1.15.30、typescript-eslint-8.58.0

| 分支 | 本地 / 远端 SHA | 远端是否更新 |
|---|---|---|
| `dependabot/docker/docker-base-cddebfc9ff` | `92e3eefb` / `924238bf` | 是 |
| `dependabot/github_actions/actions-core-ebf2442a58` | `9bf079b9` / `643673be` | 是 |
| `dependabot/github_actions/actions-docker-6534b7915f` | `d70ee1fd` / `2ed3ed67` | 是 |
| `dependabot/github_actions/actions/download-artifact-8` | `944b15e0` / `8d5fcccb` | 否（同内容不同 SHA） |
| `dependabot/github_actions/actions/upload-artifact-7` | `48dd3dcf` / `56258428` | 否 |
| `dependabot/github_actions/github/codeql-action-4` | `11170e68` / `db9df7ae` | 否 |
| `dependabot/npm_and_yarn/opentelemetry/sdk-trace-base-2.6.1` | `e628923d` / `16d6d5cc` | 否 |
| `dependabot/npm_and_yarn/swc/core-1.15.30` | `a8c99853` / `a47172ef` | 否 |
| `dependabot/npm_and_yarn/typescript-eslint-8.58.0` | `0db95615` / `020b35b7` | 否 |

其中 GitHub Actions 的升级（upload/download-artifact、codeql、codecov）**从未合入 main**，main 上仍是 v4/v3 —— 若想升级，应由 Dependabot 重开新 PR，而不是保留这些 3 月分支。

### D. 必须保留（不建议动）

| 分支 | 理由 |
|---|---|
| `main` | 唯一跟踪 `origin/main` 的分支 |
| `server-local-archive-20261208` | 铁律留档分支，含 11 个未合入提交（第 48–76 轮派发记录），须逐条核对是否已回灌 |
| `temp-fix-secret` | 39 个独有提交，含 v1.8.0 Visual Workflow Orchestrator 等真实功能；**名称含 secret**，删除或外推前建议先扫描是否含敏感信息 |
| `backup-before-rewrite` | 84 个独有提交，重写前备份，基本全是不可再生内容 |
| `cleanup/dead-code-2026-03-22` | 2 个独有提交（auth 测试修复 + 死代码清理），人工 `git log` 一眼可裁决 |

### E. 远端独有分支（本地无副本，清理需在 GitHub 侧操作）

| 分支 | 说明 |
|---|---|
| `origin/wabi/fix-7zi-e2e-startup` | 2026-10-26，7 个独有提交（E2E 启动 / SEO / locale 修复），**未合并，建议保留** |
| `origin/dependabot/npm_and_yarn/nextjs-200c53ca3b` | 2026-06-01，origin 独有，未合入 |
| `origin/dependabot/npm_and_yarn/react-core-388b784d7d` | 未合入 |

另有 `7zi/master`（2026-03-07，已是 main 祖先）——遗留默认分支，删除前需确认无脚本或部署引用。

### F. 重复 remote

| remote | URL | 状态 | 建议 |
|---|---|---|---|
| `origin` | `github.com/songzuo/7zi.git` (https) | 权威源，`main` 跟踪它 | **保留** |
| `7zi` | 同上 (https) | 同一仓库第二套引用；`7zi/main` 落后 `origin/main` 258 个提交 | 待主人确认后删除 |
| `ssh` | `git@github.com:songzuo/7zi.git` | 0 引用，纯闲置定义 | 待主人确认后删除 |
| `botmem` | `github.com/songzuo/botmem.git` | 子模块仓 | **保留** |

已检索 `.github/`、`scripts/`、`deploy-scripts/`：未发现任何脚本向 `7zi` 或 `ssh` 推送（`scripts/rollback.sh` 中的 `"7zi"` 是项目名，非 remote 名）。

## 三、建议执行顺序（待批准后另行执行）

1. 主人先在 GitHub 侧关闭这批过期 Dependabot PR（避免删分支后 PR 变成无头状态），让 Dependabot 按 `open-pull-requests-limit: 5` 自然重开新版；
2. 执行 A 类 2 个分支（`git branch -d`，无需 force）；
3. 主人点头后处理 B 类 13 个分支（C 类 10 个可同批，但建议逐类确认）；
4. `server-local-archive-*` 系列严格按「留档 → 核对回灌 → 再删」流程，不与上面混批；
5. 最后处理 remote 收敛：确认巡检脚本未引用后，再摘除 `7zi` 与 `ssh`。

## 四、本轮未做（明确声明）

- 未删除任何本地或远端分支
- 未删除或改名任何 remote
- 未执行 force push / `reset --hard` / `clean -fd`
- 未触碰 `.env*` 与任何真实密钥文件
- 未改动 `temp-fix-secret` / `backup-before-rewrite` 等含独有内容的分支
