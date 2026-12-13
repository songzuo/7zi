# AGENTS.md — 7zi（公司站 / SaaS 主仓）

> **动手前必读**：[`docs/同步规范-多副本.md`](./docs/同步规范-多副本.md)（多副本同步铁律的**仓内自举版**；当前服务器工作副本为 `/root/.openclaw/workspace`）。
> 本仓库同时存在于：本机 `E:/hong/7zi`、服务器 `/root/7zi-project`（及当前工作副本 `/root/.openclaw/workspace`）、
> 网络盘 `\\Desktop-qdak65n\g\v\_7zi_local`、GitHub `songzuo/7zi`（权威源，remote `origin`/`7zi`）。
> 文档入口见根目录 `README.md`（快速开始/仓库结构/常用命令/监控/部署），完整索引见 `docs/INDEX.md`。

## 铁律（违反即事故）

1. **禁止 force push / 删分支 / 未备份的 `git reset --hard` / `git clean -fd`。**
2. **同步只允许快进**：`git fetch && git merge --ff-only`；冲突时**以上游为准**，
   本地独有内容进留档分支（`server-local-archive-YYYYMMDD` / `netdisk-local-archive-YYYYMMDD`），
   提交信息写清「保存了什么、为什么不回灌」。
3. **未提交改动 = 其他 worker 的在制品**，一律不丢：先 `git diff HEAD > patch` 备份，
   未跟踪文件逐个判断，再建留档分支，最后才对齐上游。
4. **`.env.production` 不跟上游走**：当前工作副本中该文件未被 git 追踪、仅靠
   `.gitignore` 排除（无 skip-worktree 标记；若某副本已跟踪它，则须先
   `git update-index --skip-worktree` 再同步）。改端口/密钥只改本地文件，不提交。
5. 本仓库有自动巡检/同步 worker，会持续产生提交 —— 看到新提交属正常，
   **不要**用旧快照反向覆盖。

## 通道现实

- 服务器 → GitHub 全通（推送走服务器）；本机 → GitHub 大 pack 会被代理掐断。
- 本机/网络盘 → 服务器 git over SSH 正常；服务器 → 网络盘 445 关闭，必须经本机中转。
- 拉大仓用 `git clone --depth 1 ssh://root@198.44.179.155/root/7zi-project`；
  或服务器侧 `git bundle create` 后分片（`split`）传输 + `md5sum` 校验（通用做法，
  不依赖任何特定脚本；仓内自举版全文见 [`docs/同步规范-多副本.md`](./docs/同步规范-多副本.md)）。

## 已知坑

- 浅克隆（depth 1）仓用 `git bundle create` 生成的 bundle **不可直接 clone**：
  「Failed to traverse parents」—— bundle 缺父提交。要么 `git clone --depth 1` 直连服务器，
  要么在完整仓上打 bundle。
- 网络盘那台机器的 git 缺 `git-remote-http`，临时用 `GIT_EXEC_PATH=/mingw64/bin`。
- 网络盘路径直接 `cd` 进 UNC 后 git 无法 spawn ssh（CreateProcess 失败）：
  先 `net use Y: \\Desktop-qdak65n\g`，用盘符路径操作。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
