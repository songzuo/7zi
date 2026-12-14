# 2026-12-15 00:0x bot6 心跳巡检

## 结论
集群整体健康；**唯一异常是上游 MiniMax 速率限制（2062）**，非本机问题，00:00 探针已恢复 200。
→ 判定为「degraded（上游）」，不需要本地抢修。

## 实测
- 本机 bot6：gateway up（18789 监听）、picoclaw active NRestarts=0、磁盘 76%、identity-guard 近 24h 跳过 0、cron 目录明文凭据 0。
- state（bot6）：healthy / errorCount=0 / lastSync 2026-12-14 20:31:45（bot6 槽位 :30，下次 00:30）。
- 各节点 state：bot2 healthy(00:00:49) / bot3 healthy(20:45:39) / bot4 healthy(20:10:36) / bot5 healthy(23:53:30) —— 槽位不缺。
- picoclaw 心跳健康：bot2 healthy、bot3 healthy、**bot4 degraded**、**bot5 degraded**、**bot6 degraded**。
- 429 形态：body 明确写 `已达到 Token Plan 速率限制 … (2062)` = **速率限制**，非 2056「用量上限」；
  属 §33 同族（别把速率限制误报成额度耗尽 → 不要催主人充值）。
- failover 探测：23:30/23:39/23:45 主模型 429、openrouter 兜底也 429 → `no action needed`；
  **00:00:07 主模型探针已回 200** → 自行恢复中。
- 身份护栏 24h 窗口计数 0（用动态时间窗，非硬编码日期）。

## 教训提示
- 五台 picoclaw + OpenClaw 主会话共用一把 MiniMax key（§35/§38 账户级）→ 速率限制会全网同时出现；
  巡检侧只能少读少贴（§32），不能让"确认得更彻底"变成新的消耗源。

## 未做
- 未改任何配置（无可本地修复项）；未 commit/push。

## 00:19 复查
- bot6 自愈：heartbeat-health status=degraded → **healthy**（探针 00:00:07 已回 200）。
- bot4 → healthy；bot5 仍 degraded（last_result 23:23，interval=60min，下次心跳约 00:23），
  其 failover 探测 00:15:04 主模型 **200** → 上游已通，等下一轮心跳自然恢复。
- 结论：无需本地抢修，继续观察 bot5 下一轮心跳。

## 00:22 复核（速率限制已自愈）
- bot6 self=healthy（last_result 00:08:06，consecutive_errors=0）、bot2 healthy、bot3 healthy、bot4 healthy。
- bot5：00:23 心跳已 OK（status=healthy, consecutive_errors=0）——首次读取时状态文件尚未回写，稍后即恢复。
- failover 探测 00:15：bot5/bot6 主模型探针均回 200 → 速率限制窗口结束，未做任何切换/重启。
- 结论：无异常，无需动作。

## 00:24 巡检（bot6）

- 身份：hostname=bot6，state.machine=bot6 ✅（state: healthy / errorCount 0）
- 本机网关：pid 561814 uptime 1h03m，4 端口监听 ✅；磁盘 76%（<85%）✅
- 节点状态（cluster key 直连 SSH，四台均通）：
  | 节点 | machine | status | err | lastSync | 时区 | 心跳健康 | 磁盘 | picoclaw |
  |---|---|---|---|---|---|---|---|---|
  | bot2 | bot2 ✅ | healthy | 0 | 12-15 00:00:49 | Asia/Shanghai | healthy | 66% | active/0 |
  | bot3 | bot3 ✅ | healthy | 0 | 12-14 20:45:39 | Asia/Shanghai | healthy | 74% | active/0 |
  | bot4 | bot4 ✅ | healthy | 0 | 12-15 00:10:47 | Asia/Shanghai | healthy | 65% | active/0 |
  | bot5 | ecm-cd59 ✅ | healthy | 0 | 12-15 00:24:37 | Asia/Shanghai | healthy | 57% | active/0 |
  - bot3 lastSync 20:45 → 下一槽位 00:45（§11.1 节奏表 :45），未停摆。
- 失效 cron：五台 MISSING 均 0；clone 超时标记 botmem.clone.tmp=1 ✅（五台一致）
- 身份护栏：近 24h「无法判定本机节点名」五台均 0 ✅
- 防火墙：bot4 INPUT 链集群 IP ACCEPT 在第 2~6 行，SSHLIMIT DROP 在第 11 行 → 顺序正确 ✅
- 凭据：cron 目录 0 命中；/var/log/*.log 0 命中 ✅
- 共享仓库：origin/main=de2dce295e 持续推进 ✅；同步副本工作树 0 脏文件 ✅
- logrotate：picoclaw 相关日志无 GAP ✅
- 工作区：docs 1101 文件、无 deleted 记录 ✅
- ⚠️ 注意：本机内存 7.9G，一轮根仓 `vitest run src/lib` 基线采集被 OOM Kill（exit 137），
  同时另有并行 vitest 分片与 3 个 R258 子代理在跑 → 高并发下测试易被杀；
  已记录，不影响集群健康，后续分片应错峰或降并发。
