# 2026-12-12 10:30 集群巡检（bot6 会话，逐台 SSH 核对）

执行节点：**bot6**（hostname=bot6，公网 IPv6 2a02:c207:2311:3848::1）

## 1. 总体结论

五台节点**同步链路全绿**，无停摆、无缺槽、无凭据泄露、无失效 cron。
本轮发现 **2 项需主人定夺的存量问题**（非本轮新增故障），另有 1 项已确认为**设计内正常行为**。

## 2. 逐台状态

| 节点 | state | err | lastSync | 槽位(§11.1) | 时区 | 磁盘 | 网关 | picoclaw |
|---|---|---|---|---|---|---|---|---|
| bot2 | healthy | 0 | 08:00:34 | :00 ✅ | Asia/Shanghai | 65% | up 17h, NR=0, listen=2 | active NR=0 |
| bot3 | healthy | 0 | 08:45:35 | :45 ✅ | Asia/Shanghai | 74% | up 2d19h, NR=0, listen=2 | active NR=0 |
| bot4 | healthy | 0 | 08:10:37 | :10 ✅ | Asia/Shanghai | 64% | up 3d18h, NR=0, listen=2 | active NR=0 |
| bot5 | healthy | 0 | 09:56:56 | 每15min ✅ | Asia/Shanghai | 58% | up 3d18h, NR=0, listen=2 | active NR=0 |
| bot6 | healthy | 0 | 08:32:29 | :30 ✅ | Asia/Shanghai | 78% | up 1h29m, NR=0, listen=2 | active NR=0 |

- 磁盘五台均 < 85%（§8）✅
- §11.1 槽位逐一核对，**无一缺槽**；bot5 每 15min 节奏正常（09:38/09:23/09:11…）
- §11.2 身份护栏近 24h「无法判定本机节点名」= **0**（五台）✅
- §11.3 clone tmp 保护 = 1（五台），botmem 独立 clone 存在 ✅
- §4 失效 cron = 0（五台，含 /etc/cron.d/）✅
- §10 `git ls-files --deleted` = 0（五台）✅
- §6.1 凭据：cron 0 / /var/log 0；git 历史仅占位符（ghp_abcdef… / ghp_xxxxxx…）✅
- §42 巡检 watcher v3 md5 五台一致 `3f1d4a66c008`；§38 探针各只探 1 个模型 ✅
- §50 四处清单节数一致：repo static=65 / repo root=65 / 归档=105；
  **bot2 工作区 HEARTBEAT.md 与 static/ 均 md5=ba9ada55… 与仓库权威副本字节一致** ✅
- §64 state 保护：五台 skip-worktree 已打 + `claw-mesh-state-protect.sh` 每 10min 正常出日志 ✅
- §22 logrotate：bot3/4/5/6 无缺口；bot2 两个「缺口」是 10-29/11-04 的一次性标记文件（50B/168B，已停止增长）→ 按 §17 不需补规则

## 3. 需主人定夺的存量问题

### 3.1 🔴 bot6 会话目录 554MB（> §58 的 200MB 阈值）— 根因是归档规则有盲区

```
/root/.openclaw/agents/main/sessions/  554M
  *.jsonl        4025 个  128M   ← 3854 个 <50KB，**任何分支都不匹配**
  *.gz           4590 个  237M   ← 只压缩不删除，无保留期
  *.deleted.*     679 个  130M   ← **只匹配 *.jsonl* 通配，>2MB 才会走 A 分支**
  *.reset.*        98 个  7.2M
```
- §58 归档脚本四分支实测：`>2MB 且 idle>120min` 命中 **0** 个
  → bot6 侧 4002 个 idle>120min 的 .jsonl **全部 <2MB**，A 分支不匹配；
  → B 分支要 `>50KB 且 age>30d`，而 3875 个 <50KB → 也不匹配；
  → `.deleted.*`（`*.jsonl*` 通配能匹配）同理，卡在 2MB 以下（最大仅 1.98MB）。
- bot3 同类：262MB（trajectory 77M + jsonl 108M + gz 102M），亦 > 200MB。
- **影响**：§58 的病根（会话文件膨胀压垮网关）**尚未根治**；
  bot6 反复重启后 RSS 仍爬到 1600~1985MB（见 3.2），
  大概率与网关加载历史会话进内存有关。
- **建议**（待主人拍板，未擅自改）：
  ① 归档脚本补一条「<50KB 但 age>N 天」的小文件分支，或按总量阈值触发；
  ② `.deleted.*` 单独设保留期（如 7 天后删/压），别只靠 2MB 门槛；
  ③ `*.gz` 设保留期（如 30 天），否则只压不删，体积单调增长。

### 3.2 🟡 bot6 网关被 oom-guard 每 ~2h 重启一次（**已确认是设计内行为，不是故障**）

- 现象：今日 02:31 / 04:10 / 06:31 / 08:31 各重启一次；近 3 天共 12 次。
- 日志原文：`已重启网关（触发：OOM=0 预防阈值=1 RSS=1878MB）` → **OOM=0**，纯预防性回收。
- 逐次追踪基线：重启后启动基线约 **518~660MB** → 约 2~4 小时爬到 **1600~1985MB** → 触发阈值 1600 → 重启。
  → **是一条真实的、约 500MB/2h 的 RSS 爬升曲线**，不是阈值配置错误：
  - 阈值 1600 > 启动基线 520~660 → **不满足 §59「阈值 ≤ 基线」的假故障特征**；
  - 阈值 1600 < 堆上限 2400 → **满足 §62「守护对 heap OOM 有效」**；
  - 近 24h JS heap OOM 计数 = **0** → 守护按设计工作。
- 判定：**不是故障**。但这条爬升曲线本身（500MB/2h）大概率源自 3.1 的会话文件膨胀，
  即：归档盲区 → 网关加载历史会话进 V8 堆 → RSS 爬升 → 守护回收 → 循环。
  → **先解 3.1（会话归档盲区），3.2 大概率随之缓解**；不建议单独上调阈值掩盖。
- 备注：bot6 `oom-guard` 旧记录里的「阈值不合理」告警集中在 12-10 13:50~15:17
  （当时阈值 2200 vs 基线 2711），**属已修复历史**，12-11 起无新增。

### 3.3 🟡 bot4 工作区是一个**与上游无共同祖先的孤儿 clone**（不影响同步，但需知晓）

```
/root/.openclaw/workspace  (remote = songzuo/botmem.git)
  HEAD=24a165fc61 (2026-12-10 03:48)  origin/main=42eeadd566
  ahead_behind = 3269 / 72664
  merge-base = （空 → 与上游完全无共同祖先）
  docs=305（上游 1195）  tracked_total=74663（其中 node_modules 73173 个）
```
- 这正是 §7 / §59 记录的「仓库里混有 7.5 万个 node_modules 文件」历史遗留，
  在 bot4 上以**孤儿分支**形态存在（含 2026-10-22 那次 docs/ 被删 305 个文件的痕迹）。
- **不影响同步**：bot4 的 Claw-Mesh 同步走独立 clone `/tmp/botmem-upload/botmem`，
  lastSync 08:10、origin/main 上 bot4 提交正常推进（12-12 08:15 等）✅
- **不会污染上游**：实测 `git push --dry-run origin main` 被 GitHub 拒绝
  （`! [rejected] main -> main (fetch first)`，非快进）→ 孤儿历史推不上去 ✅
- 风险点：**任何人若在 bot4 工作区执行 `git push --force` 或 `git reset --hard origin/main`**
  就会把这份 7.3 万 node_modules + 305 docs 的历史推上去/或本地大改写。
  → 建议：把 bot4 工作区 `.git` 备份一份，或直接重建成浅 clone（**需主人批准后执行**）。
  → 同时建议在 bot4 工作区加一条 AGENTS.md 式的「禁止 force push」护栏
  （当前该文件里 force push 相关字样计数 = 0）。

## 4. 其他记录

- **429 额度耗尽（已知，共性）**：今日 02:08~08:08 全集群心跳失败
  （bot2=5 bot3=9 bot4=10 bot5=6 bot6=10），错误码 `2056 用量上限` / `2062 速率限制`，
  根因是 §47 的账户级共享 MiniMax key（五台 + OpenClaw 主会话共用）。
  **兜底链路零失误**：watcher 触发 → failover 切 `OR-fallback-nemotron` → 心跳恢复 →
  10:00:07 探针转 200 → 自动切回主模型（bot6 现为 `MiniMax-M2.7`，与 primary 记录一致）。
  → **根治仍需主人定夺：多申请几把 MiniMax key 分摊到各节点**（§46/§47 未决项）。
- **§45 cooldown-guard**：`uptime=7~17min < 20min grace` 在 bot3/4/5/6 均不成立，
  `stale tracker lock` 全 0 → 结构性不满足，**属已知待决项**，非本轮新增。
- **§11.5 picoclaw 心跳**：本轮未调用工具、只回状态，未触发整点 429 ✅

## 5. 本轮未做的事（按 §50/§59 纪律）

- 未改 `oom-guard` 阈值（避免用调阈值掩盖 3.2 的真实爬升）
- 未删/未压缩 bot6、bot3 的会话文件（3.1 涉及数据，**待主人批准**）
- 未动 bot4 孤儿工作区（3.3，**待主人批准**）
- 未改共享清单（§50 权威副本在 `static/`，需用独立 clone 提交推送；本轮无新增章节）
