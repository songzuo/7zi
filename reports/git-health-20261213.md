# Git 仓库健康审计报告 — 2026-12-13

> 审计副本：`/root/.openclaw/workspace`（服务器工作副本）
> 审计性质：**只读审计**。未执行 pull / push / reset / clean / fetch（remote-tracking refs 为本地已有状态，未做新鲜度核验）。
> 遵守铁律：无 force push、无删分支、无 `reset --hard`、无 `clean -fd`；后续同步只允许 `git fetch && git merge --ff-only`。

## 1. 当前状态摘要

| 项 | 值 |
|---|---|
| 当前分支 | `main` |
| HEAD | `9dcba3246ecb529a1183c46df04a46f021b217c0` |
| 上游 | `origin/main` |
| ahead / behind（本地 refs） | **0 / 0**（`git rev-list --left-right --count main...origin/main`） |
| 工作树 | **干净**：modified 0、staged 0、untracked 0（`git status --porcelain` 为空） |
| stash | 无 |
| 浅克隆 | **是**（`git rev-parse --is-shallow-repository` = true） |
| 子模块 | `botmem` @ `364812604af…`，状态干净（无 `+`/`-` 前缀，与记录一致） |
| 本地分支总数 | 33 |

✅ 结论：本地 `main` 与 `origin/main`（已记录的 tracking ref）完全一致，工作树无未提交改动 —— **无在制品丢失风险，无需 patch 备份，可安全执行 ff-only 同步**（同步前仍须先 `git fetch` 刷新 refs）。

## 2. Remote 配置

| remote | URL | 说明 |
|---|---|---|
| `origin` | `https://github.com/songzuo/7zi.git` | 主上游（GitHub 权威源；服务器→GitHub 全通） |
| `7zi` | `https://github.com/songzuo/7zi.git` | 与 origin 同源（重复 ref `7zi/*`） |
| `ssh` | `git@github.com:songzuo/7zi.git` | 与 origin 同源的 SSH 别名（冗余） |
| `botmem` | `https://github.com/songzuo/botmem.git` | 子模块独立仓库（`botmem/main` 已追踪） |

- `origin/main`、`7zi/main`、`origin/server-local-archive-20261213` 均已推送到 GitHub。
- 提示：三份指向同一仓库的 remote 会产生重复的 remote-tracking 分支，无害，但可择一清理（本次不处理）。

## 3. 近 20 条提交（main）

全部为 2026-12-13 当日自动巡检/worker 提交，HEAD = `9dcba3246e fix(frontend): 节点执行器注入化并显式化执行历史未接线`。

```
9dcba3246e fix(frontend): 节点执行器注入化并显式化执行历史未接线
c86d63d02d fix(frontend): 工作流编辑器与自动化动作去假成功
b79b8847e9 fix(frontend): 搜索/导入桩端点去假成功并真实化搜索建议
f4623f9068 docs(changelog): 修复历史失效链接并标注主线缺失文档
5de5db1058 docs: 集中登记 R197/R198 已提交成果并同步 README/CHANGELOG/INDEX
0813f4fca9 docs(reports): 归档 R198-A 对 R197-D/E 接通验证（附 R197-E 后续收口补注）
153c7c70ea docs(reports): 归档 R198-A 对 R197-D/E 的生产通电验证报告
30be74c72e fix(monitoring): 接通性能告警真实发送并隔离通道失败（R197-E）
d9fca703bd refactor(utils/object): 提取 isMergeableObject 消除 deepMerge 重复判定（R198-A）
f335ddb301 test(utils/retry): 补齐 状态码/关键字/timeout/AbortSignal/RetryCache 分支覆盖（R198-B）
e3c4e054d8 docs: 补齐 README 常用命令缺失的测试/构建分析脚本（R198-C）
40b51036f3 fix(auth): 跨租户邀请落库后发送邀请邮件（best-effort，不回滚已创建邀请）（R197-D）
a8738c22ba test(utils): 补齐边界与回退分支覆盖（R197-B）
fe1d1f6ff7 test(workflow-engine): 补齐服务生命周期与错误响应覆盖（R197-B）
067a3a453c test(websocket): 补齐错误分支与回退行为覆盖（R197-B）
74ecced46e fix(auth): inviteToTenant 成员校验改为被邀请人邮箱（此前误查邀请者导致邀请恒失败）（R197-A）
14b3e3c81a fix(search): updateEntities 合并更新而非整体替换，避免更新单个实体清空同索引其它实体（R197-A）
7dc6aa751d fix(tests): 修复测试基础设施断裂（解析/导入/mock/未声明依赖）并订正基线归因（R197-B）
e7685d0ba9 fix(search): FTS 写操作后失效缓存并修正 createIndex 重建清理(主键前缀匹配)（R197-A）
bf5b4f4102 docs(reports): 归档 R197-C 监控计时器生命周期修复报告并同步 CHANGELOG/INDEX（R197-C）
```

⚠️ 因本副本为**浅克隆**，`git log` 只能看到浅边界以内的历史；如需完整历史须在完整仓或重新 clone。

## 4. `.env.production` 与敏感文件状态

| 检查项 | 结果 |
|---|---|
| 文件存在 | 是，`/root/.openclaw/workspace/.env.production`，权限 `600`（`-rw-------`）✅ |
| 被 git 追踪 | **否**（`git ls-files --error-unmatch` 报错；`git ls-files -v` 无输出）✅ |
| skip-worktree 标记 | 无（未追踪状态下不应/无需设置，符合 AGENTS.md 铁律 4）✅ |
| .gitignore 覆盖 | `.gitignore:39` `.env.*` → `git check-ignore -v` 命中 ✅ |
| git 状态 | `!! .env.production`（ignored），不出现在任何待提交列表 ✅ |
| 已追踪的 env 文件 | 仅 `*.env*.example` 模板（`.env.example`、`.env.docker.example`、`.env.production.example`、`.env.sentry.example` 及各子目录 example），**无真实 env 被追踪** ✅ |

附：`.env.secrets` 同样为 ignored 状态（`.gitignore:228` `*secret*` 规则命中；另有第 54 行 `.env.secrets` 规则）。本次审计**未读取/输出任何密钥内容**。

## 5. 未提交改动清单与风险分类

**结果：无。** `git status --porcelain`、unstaged diff、staged diff、untracked 文件数均为 **0**；stash 为空。

按要求分类登记：

| 类别 | 数量 | 风险 |
|---|---|---|
| 已暂存（staged） | 0 | 无 |
| 已修改未暂存（modified） | 0 | 无 |
| 未跟踪（untracked） | 0 | 无 |
| 子模块变更 | 0 | 无 |

## 6. 分支结构与风险登记

本地 33 个分支构成：

- `main`（当前，tracking `origin/main`，同步 ✅）
- `server-local-archive-20261213`（已推送至 `origin/` ✅）
- `server-local-archive-20261208`、`server-local-archive-20261211`（**仅本地**，无上游）
- `backup-before-rewrite`、`backup-r199-20261213`（留档分支，仅本地）
- `cleanup/dead-code-2026-03-22`、`release/2026.03.20`、`temp-fix-secret`（仅本地）
- 约 22 个 `dependabot/*` 本地分支（多数无上游 tracking；其中约 11 个在 `origin/`/`7zi/` 上有对应远程分支）

### 风险清单

| 级别 | 事项 | 说明 / 建议（仅建议，本次未执行） |
|---|---|---|
| 🟡 中 | **浅克隆**（depth 受限） | 按 AGENTS.md 已知坑：浅克隆仓 `git bundle create` 生成的 bundle 缺父提交、不可直接 clone。跨副本传输/留档请在完整仓（如 `/root/7zi-project` 若完整）打 bundle，或直连 `git clone --depth 1 ssh://root@198.44.179.155/root/7zi-project`。 |
| 🟡 中 | **tracking refs 新鲜度未知** | 本次只读审计未 fetch，`0 ahead / 0 behind` 仅反映本地记录。任何 ff-only 同步前必须先 `git fetch` 再判断at/落后；切勿用旧快照反向覆盖（AGENTS.md 铁律 5）。 |
| 🟢 低 | 本地留档分支未推送 | `server-local-archive-20261208` / `20261211`、`backup-*` 仅本地存在，服务器副本丢失即丢失留档。建议择机推送或 bundle 备份到网络盘（经本机中转，服务器→网络盘 445 不通）。 |
| 🟢 低 | dependabot 分支堆积 | 约 22 个本地 dependabot 分支无 tracking，属 CI 自动化产物。清理须遵守"不删分支"铁律，需先留档/确认无独有提交后再议。 |
| 🟢 低 | `.gitignore:228` `*secret*` 广谱规则 | 名称含 secret 的合法文件会被静默 ignore。建议确认该广谱规则意图，必要时收窄为具体文件名（本次未改）。 |
| ℹ️ 信息 | 三 remote 同源 | `origin` / `7zi` / `ssh` 指向同一 GitHub 仓库，ref 重复无害，可后续清理为一个。 |
| ℹ️ 信息 | `.env.production` 合规 | 未追踪 + `.gitignore:39` 覆盖 + 600 权限，与铁律 4 完全一致；**不要**为其设置 skip-worktree（未追踪时设置无意义且易误操作）。 |

## 7. 结论

**仓库健康。** `main` 与 `origin/main` 一致、工作树干净、无 stash、子模块同步、`.env.production` 未追踪且被忽略、已追踪文件中无真实密钥文件。当前唯一需要长期注意的是**浅克隆的 bundle 限制**与**本地留档分支未推送**两点；同步操作可放心按 `git fetch && git merge --ff-only` 流程执行，冲突时以上游为准、本地独有内容进 `server-local-archive-YYYYMMDD` 留档分支。

---
*生成：子代理 A（Git 仓库健康审计，只读）。未做任何 pull/push/reset/clean/fetch 操作。*
