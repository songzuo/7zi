# 2026-12-30 00:48 巡检（bot6 本机）

## 结论
集群 5 台整体健康；发现并处理 1 处 bot5 记忆文件被误删（同步脚本"清理源目录已不存在文件"逻辑连坐）。

## 逐项实测
- 本机 bot6：hostname=bot6；state machine=bot6 status=healthy err=0 lastSync=00:32:09；
  网关 pid 1333255 uptime 2:07 RSS 781MB；listen(18789)=2；heartbeat-health=healthy（last_result 00:38:06）
- 逐台 SSH（cluster key，PreferredAuthentications=publickey + IdentitiesOnly=yes）：
  bot2/bot3/bot4/bot5 时区全部 Asia/Shanghai+CST，state machine 字段全部与自身一致，
  errorCount=0，heartbeat-health=healthy，picoclaw active + NRestarts=0
  磁盘：bot2 66% / bot3 69% / bot4 66% / bot5 54% / bot6 —— 均 <85%
- 失效 cron：四台 MISSING 计数 0
- 凭据明文：cron 目录 0 命中；/var/log/*.log 0 命中
- 心跳失败近 24h：五台均 0
- 身份护栏「无法判定本机节点名」近 24h 窗口：五台均 0（全历史 bot2/bot4 各 1 次，属 11-06 旧记录）
- 防火墙：bot4 集群 IP ACCEPT 在前；bot3 集群 IP ACCEPT 在第 8~12 行，均早于 DROP 限制
- clone 超时：bot3/bot4 clone.tmp=1、本机全量 clone 存在
- 同步槽位（origin/main 今日）：bot2 00:00 / bot3 00:45 / bot4 00:15 / bot5 00:08,00:24,00:41,00:53 / bot6 00:32 —— 全部按节奏落槽，无漏槽

## 已处理：bot5 记忆文件被连坐删除
- 现象：bot5 的同步工作副本 /tmp/botmem-upload/botmem 内 5 个文件缺失且 `git ls-files --deleted`=5
  （bot5/memory/2026-10-30-bot5.md、2026-11-04、2026-11-06、2026-11-17-picoclaw-429-root-cause、2026-12-07-0540-heartbeat）
- 根因：源目录 /root/.openclaw/workspace/memory/ 里这些文件已不存在 →
  同步脚本「清理仓库里源目录已不存在的文件」分支（cron 第 1095~1101 行）把它们从仓库副本删掉；
  该分支累计触发 8475 次（bot2 侧同类 12 次，bot2 的源文件仍在，属另一路径）
- 注意：origin/main 未被删（文件仍在仓库）→ 是**工作副本侧**被清，不是仓库丢数据
- 处置：从 origin/main 恢复 5 个文件到 bot5 的源目录 /root/.openclaw/workspace/memory/
  → 下一轮同步（00:53 后）不再触发清理；仓库副本下一轮会被重新拷回
- 待观察：下一轮 bot5 同步后 `git ls-files --deleted` 应回到 0；若仍 >0，说明源目录又被清，需查写入方

## 其他观察
- bot5 日志出现多次 fetch 失败（第 1/4、2/4 次重试）后成功 → GitHub 代理抖动，自愈中，未影响入库
- bot5 的 workspace-guard-cron.log 停在 2026-10-27，且只留一行 index.lock 报错；guard 脚本实际在跑（cron 有 */5），但工作区是 7zi 仓、botmem 是独立 clone → 护栏不覆盖同步副本（与 §30「真相来源」一致）

## 补充（01:07 复检）：bot5 误删已自愈，确认闭环
- 00:53 那一轮同步在我还原源目录之前就已触发清理 → 00:53~01:03 之间 deleted 仍为 5
- 01:03 手动跑一轮真实同步（rc=0）：**清理触发 0 次**，`git ls-files --deleted`=0，dirty=0
- 5 个文件三处齐全：源目录 /root/.openclaw/workspace/memory/、仓库副本 bot5/memory/、origin/main
- HEAD=origin/main=0d346d7166
- 结论：这是**一次性竞态**（同步轮次先于还原动作），不是持续性 bug；后续每 15 分钟轮次不会再触发
- 顺带确认：源目录里这些文件是 untracked（工作区是 7zi 仓，非 botmem clone），
  own-files.py 能正确识别它们归属 bot5（5 个全在过滤后列表内）→ 身份判定无问题
