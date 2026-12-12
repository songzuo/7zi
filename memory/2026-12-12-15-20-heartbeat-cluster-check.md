# 2026-12-12 15:20 集群巡检（bot6 会话，逐台 SSH 核对）

执行节点：**bot6**（hostname=bot6，公网 IPv6 2a02:c207:2311:3848::1）

## 1. 总体结论

五台节点**同步链路全绿**（无停摆、无缺槽、无失效 cron、无凭据泄露、无防火墙误伤）。
**唯一异常：bot5 的 picoclaw 心跳 degraded**，根因是**上游 MiniMax Token Plan 额度耗尽（429/2056）**，
**不是本机故障**，属需主人定夺的存量问题（无自助手段）。

## 2. 逐台状态

| 节点 | state | err | lastSync | 槽位(§11.1) | 时区 | 磁盘 | picoclaw | 心跳健康(§29) |
|---|---|---|---|---|---|---|---|---|
| bot2 | healthy | 0 | 12:00:36 | :00 ✅（00/04/08/12） | Asia/Shanghai | 65% | active NR=0 | healthy |
| bot3 | healthy | 0 | 12:45:36 | :45 ✅（00/04/08/12） | Asia/Shanghai | 74% | active NR=0 | healthy |
| bot4 | healthy | 0 | 12:10:35 | :10 ✅（00/04/08/12） | Asia/Shanghai | 65% | active NR=0 | healthy |
| bot5 | idle | 0 | 15:13:42 | 每15min ✅（今日 61 次） | Asia/Shanghai | 58% | active NR=0 | ⚠️ **degraded** |
| bot6 | healthy | 0 | 12:31:47 | :30 ✅（00:32/04:31/08:32/12:31） | Asia/Shanghai | 80% | active NR=0 | healthy |

- 槽位按 §11.1 节奏表逐槽核对，**无一缺槽**；bot6 的 12:31 属 :30 槽（±1min 正常）
- §11.2 身份护栏近 24h「无法判定本机节点名」= **0**（五台含本机）
- §11.3 `botmem.clone.tmp` 保护 = 1（五台）
- §4 失效 cron = **0**（五台，含 /etc/cron.d/）
- §5 bot4 防火墙：集群 IP ACCEPT 在限制规则**之前**（第 2~6 行）✅；四台裸 ssh 全通 ✅
- §6.1 凭据：cron 0 / /var/log 0 命中
- §29 心跳健康：bot2/3/4/6 = healthy，**bot5 = degraded**
- §42 watcher v3 md5 五台一致 `3f1d4a66c008` ✅（v3 未退化，§43 判据成立）
- §12.1 章节口径：repo static=65 节 / 归档=105 节，归档关键章节 §86/87/92/93/150/153/154/155 齐全 ✅
- §10 `git ls-files --deleted` = 0 ✅
- §7 共享仓库 botmem/main HEAD 推进正常（`eef023e27a`）✅

## 3. bot5 degraded 定位（实测，非推测）

`/var/lib/picoclaw-heartbeat-health.state`：
```
status=degraded reason=last_heartbeat_failed last_result=2026-12-12 14:23:04
consecutive_errors=5 recent=ok,ok,ok,err,err,err,err,err interval_min=60
```
- 心跳日志：**11:23 / 12:23 / 13:23 / 14:23 每整点一次失败**，错误体为
  `Status: 429` + `已达到 Token Plan 用量上限 … (2056)` → **账户级额度耗尽**（§33/§35）
- `picoclaw.log` 24h 内 `Status: 429` 计数 **2240**（探针 + 心跳共同消耗，§38）
- 兜底也不可用：`failover-switch` 15:00/15:15 探测 `OR-fallback-nemotron = 429`，
  直连 openrouter 返回 `free-models-per-day-high-balance`（`X-RateLimit-Remaining: 0`，
  日配额耗尽，重置时间 ≈ 2026-12-13 08:00 CST）
- 守护行为**正确**：failover-switch 判定 `primary_ok=1` → `no action needed`，未乱改配置；
  cooldown-guard 15:00/15:15 探针 200 → `no action`；err-watch 每次失败只触发一次（无连发）✅
- 心跳间隔 60min（bot5），最近一次失败 14:23 → 下一次 15:23

**结论**：bot5 的 degraded 是**上游额度问题**（MiniMax Token Plan + openrouter 免费层双限），
按 §29「degraded = 上游配额/业务故障，不是本机问题」→ **不重启 picoclaw、不改配置**。

## 4. 需主人定夺（存量，非本轮新增）

1. **MiniMax Token Plan 额度**：账户级上限，五台 picoclaw + OpenClaw 主会话共用一把 key
   （md5 `97500833d678`）→ 建议加额度或**分摊多把 key**（§38 结论）。
2. **openrouter 免费层日配额**：1000 次/日已耗尽，`X-RateLimit-Remaining: 0`，
   每日 08:00 CST 重置 → 免费兜底在用量高峰不可靠（§31/§46/§47 同族）。
3. **bot6 磁盘 80%**（10:30 巡检时 78%，上升 2%）：`<85%` 阈值内但呈上升趋势。
   占用大头：`/root/.openclaw` 19G（其中 agents/main/sessions **580M / 4039 个文件**，
   3741 个 >30 天）、`/tmp` 3.6G、7zi 仓 `.next` 产物。
   会话归档 cron（`openclaw-session-archive.sh`，每小时 17/47 分）**在正常跑**
   （12:47 有归档记录），但只压缩不删除 → 建议后续评估老会话清理阈值。

## 5. ✅ 后续复核：bot5 已于 15:23 自行恢复 healthy（15:24 巡检窗口内确认）

- `15:23:04 [INFO] Heartbeat OK - silent` → health 状态回到
  `status=healthy reason=last_heartbeat_ok consecutive_errors=0`（`recent=ok,ok,err,err,err,err,err,ok`）
- 说明 11:23~14:23 的整点失败是**额度窗口内的暂时耗尽**，配额释放后即自愈；
  **本次不需要任何人工干预**（未重启、未改配置）。
- 结论不变：根因是账户级 MiniMax 额度 + openrouter 免费层日配额双限，
  **下一次额度紧张时仍会复现** → 第 4 节第 1/2 条仍需主人定夺。

## 6. 本轮未做的事

- 未改任何配置、未重启任何服务（degraded 属上游问题，改动只会制造副作用）
- 未动工作区他人在制品（7zi 仓 `src/lib/alerting/*.ts` 等并发改动）
