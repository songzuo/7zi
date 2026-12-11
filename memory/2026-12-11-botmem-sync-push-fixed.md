# botmem 同步推送失败根因与修复（2026-12-11）

## 症状
2026-12-08 至 2026-12-11 连续 4 天，`sync-botmem.sh --full` 日志末行恒为
「推送失败，将在下一次同步时重试」。本地 commit 照常生成，但从未上到 GitHub。

## 根因（实测，非推测）
`/root/.openclaw/workspace/botmem` 的 git 仓库**卡在一个 2026-12-10 08:40 遗留的
未完成 rebase** 里：

```
.git/rebase-merge/  存在，msgnum=1, end=7, head-name=refs/heads/main
git-rebase-todo: 6 个待重放的 commit（含 2026-05-12 起的 5 个旧 sync commit）
```

后果链条：
1. `git pull origin main --rebase` 直接 fatal：
   `fatal: It seems that there is already a rebase-merge directory` → 拉取被跳过；
2. 本地 `main` 分支停在 `4f5aaefaa0`，相对 `origin/main` **ahead 7 / behind 8444**；
3. `git push origin main` 报 `! [rejected] main -> main (fetch first)` → 推送必然失败。

**为什么卡住**：rebase 的第一步 `pick 099e2fd41e sync: 2026-05-12` 就撞上冲突，
无人 `rebase --continue/--abort`，目录就一直留在那儿。
每天的脚本「拉取失败→跳过、推送失败→记日志」形成**假绿循环**：日志每轮都写，
但内容从未真正上去。

> ⚠️ **教训**：`git pull` / `git push` 的失败被 `|| true` 吞掉，
> 于是「脚本跑完了」被当成「同步成功了」—— 与 HEARTBEAT §29
> 「心跳在产出 ≠ 心跳成功」同族。

## 本地 7 个独有 commit 的内容（已核实，不是垃圾）
| commit | 内容 |
|---|---|
| `4f5aaefaa0` | 清除 botmem 仓库明文密码残留（43 文件） |
| `41131dcbca` | 同步源站 IP（165.99.43.61 → 198.44.179.155）+ 明文口令改 `${SSH_PASSWORD}` |
| `613af78957` / `1871de8fec` / `8e834062fe` / `67d1fab5b2` / `099e2fd41e` | 2026-05~10 的常规 sync，含 workspace 独有关键文件 |

`origin/main` 当前树里**没有**这些文件（实测 MISSING）：
`v190_ROADMAP.md`、`v130_ROADMAP_DRAFT.md`、`v130_ROADMAP_COMPLETION.md`、
`route-fix-2026-05-04.md`、`seo-audit-2026-05-04.md`、`server-health-2026-05-04.md`、
`memory/market-analysis.md`、`memory/seo-tips.md`

## 处置（按 AGENTS.md 铁律：先备份、再对齐上游）
```bash
cd /root/.openclaw/workspace/botmem
git branch -f backup/botmem-local-20261211 cc4abb8c66   # ① 先备份，含全部 72369 个提交
git rebase --abort                                       # ② 清掉僵死 rebase
git reset --hard origin/main                             # ③ 对齐上游（本地独有内容在 ① 和 workspace 里）
```
- ① 备份分支 `backup/botmem-local-20261211` → `cc4abb8c66`，**72369 commits 完整保留**
- ② `rebase --abort` 成功，`.git/rebase-merge` 已移除
- ③ `main` 现与 `origin/main` 完全一致（`098e595567`）
- ④ workspace 里的独有文件**一个没丢**（实测 YES/YES/YES）
- ⑤ 未使用 force push / 未删分支 / 未做无备份的 reset --hard

## 验证（10:20 那一轮真实同步）
```
[10:20:48] 已提交: sync: 2026-12-11 10:20 - 同步常规文件
[10:20:54] 已推送到 GitHub          ← 3天来第一次成功
[10:20:54] 同步完成！已同步 6 个项目
```
- `origin/main` HEAD = `f0627901a2`，与本地 `ahead 0 / behind 0`
- `origin/main` 当前树 `ghp_*` 明文凭据扫描 = **0 命中**（脱敏成果未回退）

## 遗留（需主人定夺）
本地独有关键文件（v190_ROADMAP 等 8 个）**目前只在 backup 分支 + workspace，不在 origin/main**。
按铁律「以上游为准，本地独有内容进留档分支」，我没有把它们回灌到主线。
如需公开入库，可开新分支提 PR（走快进合并，不动主线历史）。

## 预防建议
1. `sync-botmem.sh` 里 `git pull` / `git push` 的 `|| true` 应改为**记录真实退出码**，
   并在失败时检查 `.git/rebase-merge` 是否残留；
2. 同步脚本启动时加一道前置检查：存在未完成 rebase → 先 `rebase --abort`（有备份前提下）；
3. HEARTBEAT §29 的「心跳成功」判据应加一条：**「远端 HEAD 是否真的推进」**——
   本次 4 天里本机每天都有新 commit，但远端 HEAD 纹丝不动。

---

## 巡检记录 2026-12-11 15:41 (bot6)

**结论：五节点全绿，无需处置。**

| 节点 | state | errorCount | lastSync | hb | 磁盘 |
|---|---|---|---|---|---|
| bot2 | healthy | 0 | 12:00:37 | healthy | 65% |
| bot3 | healthy | 0 | 12:45:35 | healthy | 74% |
| bot4 | healthy | 0 | 12:10:42 | healthy | 65% |
| bot5 | healthy | 0 | 15:38:52 | healthy | 57% |
| bot6 | healthy | 0 | 12:31:40 | healthy | 79% |

- 同步槽位（§11.1）全部到位：bot2 :00 / bot3 :45 / bot4 :10 / bot6 :30 / bot5 每 15min ✓
- OOM 守护（§63）：五台 state 文件均为 15:40 新鲜；基线 epoch 与网关启动时间**逐一相符**；基线值均 < V8 堆上限 ✓
- 失效 cron：0 MISSING；身份护栏近 24h 跳过数 = 0（五台）
- 凭据：cron 目录 / var/log 明文 token = 0（五台）
- 探针：五台均 `probes=[MiniMax-M2.5:200]`（单探针，§38 口径）
- 共享清单：主清单 64 章 + 归档 104 章，未缩小（§12.1 口径）

### ⚠️ 唯一需要主人知晓的事件（非新故障）
**00:43–12:13 出现 Token Plan 额度耗尽（2056）窗口**，导致五节点心跳连续失败
（近 24h 失败数：bot2=11 / bot3=16 / bot4=17 / bot5=8 / bot6=16，每 30 分钟一次）。
- 失败时段内 **fallback（openrouter 免费层）同样 429** → failover-switch 判定 `no action needed`，
  **兜底链路在额度窗口内无效**（与 §46 同族：付费池与免费层同时打满）
- 12:15 之后配额恢复，watcher / failover / cooldown-guard 三套机制按设计工作，
  五台最后一次 `Heartbeat OK` 均在 15:23–15:43
- **未做任何自动改动**（额度类故障重启无用，改配置只会污染备份 —— §38/§43 纪律）
- 建议（需主人决策）：MiniMax Token Plan 为**账户级**，五台 picoclaw + OpenClaw 主会话共用一把 key，
  根治只有「加额度」或「多 key 分摊到各节点」；单集群优化无法解决
