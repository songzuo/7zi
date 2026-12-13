# 2026-12-13 15:45 集群巡检（bot6 会话，全量清单复核 + 兜底链实测）

执行节点：**bot6**（hostname=bot6，公网 IPv6 2a02:c207:2311:3848::1）

## 1. 结论速览

**集群整体健康**，但**兜底链当前处于失效状态**（唯一剩下的免费兜底撞了每日限额），
叠加 MiniMax 账户级配额不稳 → 当前**没有可用的自动回退**。需主人定夺（见 §5）。

## 2. 五台基础项（全绿）

| 节点 | state / err | lastSync | 心跳健康 | 时区 | 磁盘 | picoclaw |
|---|---|---|---|---|---|---|
| bot2 | healthy / 0 | 12:00:36 | healthy | CST/Shanghai | 65% | active |
| bot3 | healthy / 0 | 12:45:36 | healthy | CST/Shanghai | 74% | active |
| bot4 | healthy / 0 | 12:10:36 | healthy | CST/Shanghai | 64% | active |
| bot5 | idle / 0 | 15:41:57 | healthy | CST/Shanghai | 57% | active |
| **bot6** | healthy / 0 | 12:32:08 | healthy | CST/Shanghai | 75% | active |

- `machine` 字段全部与实际主机名一致（§2 反例未复现）
- 五台 `NRestarts=0`（§9 无崩溃重启循环）
- 网关：`pgrep -f 'openclaw/dist/index.js gateway'` 有进程，18789 在听（§11.9 用进程名匹配）

## 3. §11.1/§11.8 槽位逐槽核对（今日）

| 节点 | 节奏 | 实际槽位 | 判定 |
|---|---|---|---|
| bot2 | :00 | 00:00 04:00 08:00 12:00 | ✅ 16:00 未到 |
| bot3 | :45 | 00:45 04:45 08:45 12:45 | ✅ 16:45 未到 |
| bot4 | :10 | 00:10 04:10 08:10 12:10 | ✅ 16:10 未到 |
| bot6 | :30 | 00:31 04:31 08:31 12:32 | ✅ 16:30 未到 |
| bot5 | 每 15 分钟 | 15:38 / 15:23 / 15:08 … | ✅ 连续 |

今日 Claw-Mesh 同步提交 79 笔，**无漏槽**。共享仓库 `origin/main` 持续推进。

## 4. 其余清单项（全绿）

- **§11.2** 身份护栏近 24h「无法判定本机节点名」= **0**（动态 24h 窗口，非全历史计数）
- **§4** 失效 cron：bot2/3/4/5 `MISSING` 计数均 **0**（crontab + /etc/cron.d 都查）
- **§6** 凭据明文：`/root/.openclaw/cron/` 扫描 **0 命中**；`origin/main` 工作树命中 3 处均为
  **占位符**（`sk-xxxx…` / `sk-1234…`），非真实密钥
- **§7** 共享仓库 HEAD 持续推进（bot6 15:38）
- **§8** 五台根分区 57~75%，**均 <85%**
- **§10** `git ls-files --deleted` 为空；`find docs -type f | wc -l` = 1056
- **§13/§40** SSH **两种寻址都通**：主机名 4/4 通、IP 4/4 通（裸 ssh 不加 `-i`，
  以免掩盖 offer 策略问题）
- **§15/§17** logrotate 覆盖无 GAP；`apply-logrotate-rules.sh --verify` → `VERIFY OK`
- **§22/§30** `apply-picoclaw-watchdog.sh --verify` 五台全 `VERIFY OK`
- **§27** 烧额度 job 扫描：五台 **NONE**（无 `*/5`、无 <1h 的 enabled job）
- **§38** 探针数 = **1 个 MiniMax 模型**（`probes=[MiniMax-M2.5:200]`），未失控

## 5. 🔴 唯一异常项：兜底链当前失效

**现象**（15:45 实测）：
```
bot2: primary_ok=0 probes=[MiniMax-M2.7-highspeed:429] fallback(OR-fallback-nemotron)=429
bot3: primary_ok=0 probes=[MiniMax-M3.1-Flash:429]    fallback=429
bot4: primary_ok=0 probes=[MiniMax-M2.5:429]           fallback=429
bot5: primary_ok=0 probes=[MiniMax-M2.5-highspeed:429] fallback=429
bot6: primary_ok=1 probes=[MiniMax-M2.7:200]            fallback=429
```
- 兜底模型直连返回 **429 `free-models-per-day-high-balance`** → **openrouter 免费层每日限额耗尽**
- 其它 provider 逐个实测**全部失效**（§20/§26/§31 记载复核仍然成立）：
  volcengine 404、alibaba 404、newcli 403、volcengine-3 401、siliconflow 401、qiniu 401、
  mistral 401、grok 400、bailian2 404、minimax(abab6.5s-chat) 404 已下线
- 五台 openrouter key 已统一为**同一把真 key**（尾号 `5bf1b17f`）—— §31 记的
  「bot3~6 是占位符」已过时，现已由守护脚本自愈补齐

**近 24h 心跳失败**（heartbeat.log 动态窗口）：bot2=13、bot3=17、bot4=19、bot5=9。
**失败归因**：bot2 journald 近 24h `Status: 429` = **35 次、`Status: 529` = 0 次**
→ 全部是**额度型**失败，不是上游临时抖动（§33 口径：不要混为一谈）。

**守护行为正确**（不是 bug）：`failover-switch` 判 `no action needed`（主 429 + 兜底 429
→ 没有更好的目标可切）、`heartbeat-error-watch` v3 只在失败跳变时触发一次、
`cooldown-guard` 未误重启。**配置零损坏、无备份churn**。

**风险**：MiniMax 一旦耗尽，**当前没有任何自动回退**，心跳会直接失败。

**处置选项（需主人定夺，本轮只记录不执行）**：
1. 给 openrouter 充值 → 付费模型不受免费层每日限额约束（最直接）；
2. 申请第二把 MiniMax key 分摊到各节点（治 §38 的账户级共享根因）；
3. 维持现状，等免费层每日限额自行重置（免费层重置时间未知，且重置后仍不稳定）。

> ⚠️ 补记：openrouter 免费层限额是**每日**维度，故本项风险是**窗口性**而非永久性；
> 但 §31 已记载免费层在密集探测后即 429 → 不能当可靠兜底。

## 6. 本轮未改动任何配置

巡检为只读；未改配置、未重启服务、未写任何节点文件。
（7zi 仓库侧本轮亦无改动：`main` 与 `origin/main` 同步，工作区仅余其他 worker 的未跟踪在制品。）
