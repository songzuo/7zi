# 2026-12-08 15:52-15:57 — Claw-Mesh 巡检记录（bot6）

## 结论
各节点同步正常；bot6 网关健康；无 V8 堆 OOM；磁盘/内存正常。

## 实测数据
| 项 | 结果 |
|---|---|
| 本机 | hostname=bot6，ip 109.123.246.140（独立机器） |
| 网关 | pid 2451388，uptime 2m59s，RSS 552MB，18789/18791/18792 在听 |
| V8 堆 OOM（近 2h） | 0 |
| 会话目录 | 348MB（jsonl 63MB + gz 213MB + reset/deleted 7.3MB）→ <200MB 判据已过线 |
| 归档 cron | `17,47 * * * * /usr/local/bin/openclaw-session-archive.sh` ✅ |
| 大 jsonl（>2MB） | 0 个 ✅（归档脚本生效中） |
| 磁盘 | 75%（<85%）✅ |
| 内存 | 7941MB 总 / 3247MB 已用 / 4693MB available ✅ |
| picoclaw | active，NRestarts=0 ✅ |
| 凭据明文 | /root/.openclaw/cron/ 内 0 处 ✅ |
| 失效 cron（bot6 本机） | MISSING = 0 ✅ |
| 失效 cron（bot2/3/4/5） | MISSING = 0（四台均通过）✅ |
| 身份护栏 | 近 24h「无法判定本机节点名」= 0；15:43 ✅ 身份正确 (bot6) |
| 时区 | bot2/3/4/5 全 CST / Asia/Shanghai ✅ |
| 磁盘（远端） | bot2 64% / bot3 73% / bot4 64% / bot5 56% ✅ |
| 归档 cron（远端） | bot2/3/4/5 各 1 条 ✅ |

## 各节点 state（直接 SSH 实测）
bot2 healthy 12:00:31 / bot3 healthy 12:45:33 / bot4 healthy 12:10:21 / bot5 preparing 15:53:04（正在同步中）
仓库副本：bot2/3/4/5/6 全 healthy，lastSync 12:00~12:30；ecm-cd59 为 2026-03 旧副本（历史遗留目录）

## 发现
1. **15:49:46 网关收到 SIGTERM 被重启**（配置热重载 `agents.defaults.model.primary/fallbacks` 后触发），
   watchdog 15:50:01 判定「openclaw-gateway 已停止」→ 连续 3 次 `openclaw gateway start` 重启失败
   （实际 15:49:51 已由 systemd 拉起，属**竞态假警报**）→ state 被写 degraded。
   15:55:02 watchdog 自愈 → state 回到 healthy（已确认）。
   → 建议：watchdog 的进程检查应加「systemd ActiveEnterTimestamp 距今 < N 分钟则视为刚重启、跳过判定」，
     否则每次正常重启都会刷一次 degraded 假警 + 3 次无效重启。
2. **sms-gateway webhook 注册 0/4**（bot6 与 bot5 均是）：
   `publicUrl` 配的是 `http://bot6.szspd.cn:18789`（明文 HTTP），sms-gate.app 侧要求 `https://`
   → 400 `url must start with https://`。自 2026-11-05 起持续失败（bot5 12-08 15:50 仍 0/4）。
   → 影响：短信网关的收/发/送达回调均未注册成功；本机 nginx 已有 443 + `*.szspd.cn` 证书，
     可改为 `https://bot6.szspd.cn` 并加 `location /plugins/sms-gateway/webhook` 反代到 18789。
   → 未擅自改动配置（涉及外部回调地址，需主人确认）。
3. coze 通道 15:09 连续 4 次 `500 status code (no body)`（grok-4.1 超时 → glm-4.7 → gpt-4 全失败），
   与 §56 记录的 coze 通道不稳一致；本次有 minimax 兜底，未阻塞。

## 待主人决策
- sms-gateway publicUrl 改 https + nginx 反代（修复 0/4 webhook）
- watchdog 刚重启误判修复（canonical 脚本改动需先备份 + 走快进同步）
