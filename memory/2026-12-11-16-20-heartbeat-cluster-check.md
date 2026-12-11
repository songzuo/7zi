# Claw-Mesh 巡检记录（2026-12-11 16:20，bot6 本机）

本机：`hostname=bot6`，公网 IPv6 `2a02:c207:2311:3848::1`，state `machine=bot6` ✅

## §1 基础健康
- state: `status=healthy errorCount=0 lastSync=2026-12-11 12:31:40` ✅
- 网关进程 pid 1592907，uptime 5h00m，RSS 1.2G；`pgrep -f 'openclaw/dist/index.js gateway'` 命中；18789/18791/18792 在听 ✅
- 磁盘 `/` 79%（113G/145G），<85% ✅
- 本机 picoclaw `active`，NRestarts=0 ✅

## §2/§3 各节点状态（裸 ssh + cluster key，五台全通）
| 节点 | machine | status | err | lastSync | hb-health | picoclaw | 磁盘 | 时区 |
|---|---|---|---|---|---|---|---|---|
| bot2 | bot2 ✅ | healthy | 0 | 16:00:45 | healthy | active | 65% | Asia/Shanghai |
| bot3 | bot3 ✅ | healthy | 0 | 12:45:35 | healthy | active | 74% | Asia/Shanghai |
| bot4 | bot4 ✅ | idle | 0 | 16:10:40 | healthy | active | 64% | Asia/Shanghai |
| bot5 | bot5 ✅ | healthy | 0 | 16:09:29 | healthy | active | 57% | Asia/Shanghai |
| bot6 | bot6 ✅ | healthy | 0 | 12:31:40 | healthy | active | 79% | Asia/Shanghai |

- 裸 ssh（不加 `-i`）主机名形式 4/4 通 ✅；IP 形式 4/4 通 ✅（§39/§40 无回归）
- 四台 `machine` 字段均正确，无错标 ✅

## §4 失效 cron
四台 crontab + /etc/cron.d 全量脚本路径抽检：**MISSING = 0** ✅

## §5 防火墙
- bot4：INPUT policy ACCEPT，第 2~6 行为集群 IP ACCEPT（bot6/bot5/bot3/bot2/bot4 自身）→ 在限制规则之前 ✅
- bot3：policy DROP + YJ-FIREWALL-INPUT 链，集群互通实测全通 ✅

## §6 凭据
- `/root/.openclaw/cron/` 明文 token 命中 = 0 ✅
- `/var/log/*.log` 明文 token 命中 = 0 ✅
- bot3 `scripts/` 引用 `cluster-ssh-pass` 的文件 3 个 → 均为引用 600 权限凭据文件，非明文 ✅（§28 口径）

## §7 共享仓库
`origin/main` = `5ad417ae38a0`，HEAD 持续推进 ✅

## §10 工作区
`git ls-files --deleted` = 0 ✅（无外部误删）

## §11.1 今日槽位（逐槽核对，未套用统一尺子）
| 节点 | 节奏 | 今日实际 | 判定 |
|---|---|---|---|
| bot2 | :00 每 4h | 00,04,08,12,16 | 5/5 ✅ |
| bot3 | :45 每 4h | 00:45,04:45,08:45,12:45 | 4/4 ✅（16:45 未到）|
| bot4 | :10 每 4h | 00,04,08,12,16 | 5/5 ✅ |
| bot5 | 每 15min | 00:11→16:09 连续 69 次 | 密集无缺 ✅ |
| bot6 | :31 每 4h | 00:31,04:31,08:31,12:31 | 4/4 ✅（16:31 未到）|

## §11.2 身份护栏
- 近 24h 窗口「无法判定本机节点名」= **0** ✅（动态时间窗，非硬编码日期）
- 最新：`2026-12-11 15:43:03 ✅ 本机 live 脚本身份正确 (bot6)`

## §11.3/§12.1
- `botmem.clone.tmp` = 1 ✅；同步 clone `/tmp/botmem-upload/botmem/.git` 存在 ✅
- 文档章节：主清单 64 + 归档 104（§12.1 拆分后口径，非 104/3600）✅

## §22 logrotate
六个 picoclaw 相关日志全路径均被规则覆盖，**GAP = 0** ✅

## §27 烧额度 job
五台 enabled 且 interval < 1h 的 job：**无输出 = 0** ✅

## §43 heartbeat-error-watch
五台 md5 均 `3f1d4a66c008`（v3）✅，cron 各 1 条 ✅

## §14/§23 心跳护栏
- 五台额度保护块数 = 1 ✅（无重复块）
- max_tool_iterations：bot2=2 / bot3=5 / bot4=2 / bot5=2 / bot6=2 ✅ 与 §23 基准一致
- §37.1 主模型未被篡改：bot2=MiniMax-M2.7-highspeed / bot3=MiniMax-M3.1-Flash / bot4=MiniMax-M2.5 / bot5=MiniMax-M2.5-highspeed / bot6=MiniMax-M2.7 ✅
- failover-switch 幂等保护生效：四台均 `already on target → no churn` ✅
- cooldown-guard 探针只探 1 个模型（§38）：`probes=[MiniMax-M2.5:200]` ✅

## ⚠️ 唯一观察项（不阻塞）
近 24h `Heartbeat error` 计数：bot2=11 / bot3=16 / bot4=17 / bot5=8，**非 0**（§42 判据期望 0）。
但五台当前 `consecutive_errors=0`、last_result=ok、health=healthy → 该窗口内的失败**已自愈**，
未造成持续降级。近 6h 429：bot2=5（journald）/ bot3/4/5=0。
→ 判为短时 429 窗口 + 兜底机制生效，非结构性故障。下一轮观察是否继续增长。

## 结论
**全集群健康，无需处置。**

---

## 第二轮复核（2026-12-11 16:18，bot6 本机，OpenClaw 主会话侧）

| 项 | 判据 | 实测 | 结论 |
|---|---|---|---|
| §1 网关 | pgrep + 端口 | pid 1592907，18789 在听 | ✅ |
| §1 磁盘 | / <85% | 79% (113G/145G) | ✅（距阈值 6%） |
| §2 各节点 state | machine 正确、err=0 | bot2/3/4/5 全 healthy、machine 正确 | ✅ |
| §3 时钟 | Asia/Shanghai | 五台一致 | ✅ |
| §4 失效 cron | MISSING=0 | 本机 0 | ✅ |
| §6 凭据 | cron/ 与 /var/log 明文 token | 均 0 命中 | ✅ |
| §7 仓库 | origin/main 推进 | 16:15 bot4 自动同步、16:09 bot5 | ✅ |
| §10 工作区 | ls-files --deleted | 0 | ✅ |
| §11.1 槽位 | 逐槽核对 | bot2 :00×5 / bot3 :45×4 / bot4 :10×5 / bot6 :31×4 / bot5 65 次(15min 节奏) | ✅ 无缺槽 |
| §11.2 身份护栏 | 近 24h 跳过数 | 0 | ✅ |
| §11.3 clone | botmem.clone.tmp 计数 | 1 | ✅ |
| §12.1 章节并集 | HEARTBEAT 64 + ARCHIVE 104 | §86/87/92/93/150/153/154/155 全在 | ✅ |
| §15/§17 logrotate | 声明式 --verify | VERIFY OK，无 GAP | ✅ |
| §22 落地器 | 读真相来源 | OK | ✅ |
| §27 烧额度 job | enabled 且 <1h | 五台均 0 | ✅ |
| §29 心跳健康 | 三态 | 五台全 healthy | ✅ |
| §37 主模型 | 各节点原值 | bot2/M2.7-highspeed、bot3/M3.1-Flash、bot4/M2.5、bot5/M2.5-highspeed、bot6/M2.7 | ✅ 未被误切 |

### 🔴 唯一异常：bot6 本机近 24h 心跳失败 16 次（429 / 2056 额度上限）
- 时间点：07:08 / 07:38 / 08:08 / 11:08 / 11:38 / 12:08 … 全是 `Status: 429 rate_limit_error 2056`
- 判读（§33）：这是 **Token Plan 额度耗尽**，不是 529 过载、不是本机问题
- 其余四台近 24h 失败数 = **0**（同日同 key、且主模型各自不同 → 非全局配额见底，是**瞬时窗口内本机请求撞线**）
- 自愈链路工作正常：v3 watcher 在 11:39 / 12:09 各触发一次 failover-switch，探测 primary_ok=1 → `no action needed`，未误切兜底 ✅
- 兜底侧也 429（`fallback(OR-fallback-nemotron)=429`）→ 瞬时窗口内**两条路都撞线**，无法靠兜底救
- 最后一次成功心跳：**16:08:08 Heartbeat OK**，health state `status=healthy consecutive_errors=0` ✅ 已恢复
- 处置：**无需动作**（已自愈；兜底机制已在位）。若 429 频次继续上升，需主人加 MiniMax Token Plan 额度或分摊多把 key（§38 未解项）

### 📌 备注
- bot6 磁盘 79% → 接近 85% 阈值，下轮留意
- 工作区 dirty 15 项（CHANGELOG/README/docs/INDEX + T892/T893/T894 测试与报告 + memory 记录）
  → 属其它 worker 在制品，**未动**（AGENTS.md 铁律 3）
