# R197–R198 文档集中登记报告（2026-12-13）

## 范围

本报告补齐以下已提交工作的文档登记缺口：

- R197-A：搜索与租户邀请缺陷修复
- R197-B：测试基础设施修复与覆盖补齐
- R197-C：监控计时器生命周期修复（已有专门报告）
- R197-D：跨租户邀请邮件接线
- R197-E：7zi-frontend 性能告警通道真实发送与可靠性收口
- R198-A：`src/lib/utils/object.ts` 的 `isMergeableObject` 重构
- R198-B：`retry` 分支覆盖补测
- R198-C：README 常用命令补齐

版本口径不变：根 `package.json` 为 **1.14.4**，本轮仅登记未发布工作，未 bump 版本号。

## R197-A：搜索与鉴权缺陷修复

| 提交 | 修复 | 直测 |
|---|---|---|
| `e7685d0ba9` | SQLite FTS 写操作后失效缓存；`createIndex` 重建清理改为按主键前缀匹配 | `sqlite-fts-cache-invalidation.test.ts`（102 行新增） |
| `14b3e3c81a` | `updateEntities` 改为合并更新，避免更新单个实体时清空同索引其他实体 | `R197A-update-entities-merge.test.ts` |
| `74ecced46e` | `inviteToTenant` 成员校验改查被邀请人邮箱；此前误查邀请者导致邀请恒失败 | `R197A-cross-tenant-invite-member.test.ts` |

## R197-B：测试基础设施与覆盖

提交 `7dc6aa751d` 修复解析、导入、mock 与未声明依赖等导致整套件无法加载的问题，并订正 R196-E 基线根因归类：失败并非单一 401 问题，而是基础设施断裂、断言契约漂移与桩实现多类问题叠加。详细清单见根目录报告 `reports/R197-B-test-infra-repair-20261213.md`。

覆盖补测提交：

- `067a3a453c`：WebSocket 错误分支与回退行为
- `fe1d1f6ff7`：workflow-engine 服务生命周期、校验与错误响应
- `a8738c22ba`：utils 边界与回退分支

## R197-C：监控计时器生命周期

提交 `8fc0a3a475` 修复内存轮询句柄未保存、`destroy()` 后轮询仍存活、destroy→init 叠加轮询及监听器重复注册问题。专门报告见 `docs/reports/R197-C-timer-lifecycle.md`。

## R197-D：跨租户邀请邮件

提交 `40b51036f3` 在邀请落库后接通邮件发送：

- 无 `RESEND_API_KEY` 时安全跳过；
- 邮件发送失败或抛错时不回滚已经创建的邀请；
- Token 只进入邮件正文，不进入接口响应和日志。

代码已经接通，但 R198-A 验证时生产环境尚未配置 `RESEND_API_KEY`，因此实际生产送达仍待运维注入密钥并完成一次真实邮箱验收。

## R197-E：前端性能告警通道

提交 `30be74c72e` 接通 7zi-frontend 的 Email、Slack、Webhook、Telegram 与 Dashboard 通道：

- Email 通过服务端 `/api/email` 发送，不在前端模块中接触 SMTP 凭据；
- Slack、Webhook、Telegram 使用真实请求并统一 10 秒超时；
- HTML 类字段在进入邮件或 Telegram HTML 前转义；
- Webhook URL、Token、请求头等敏感配置不写入日志；
- `sendAlert` 使用 `Promise.allSettled`，单个通道失败不再中断其他通道和告警记录；
- `MonitoringProvider` 监听 `performance-alert` 事件并映射为 Toast，组件卸载时移除监听。

定向验证：`alerter.test.ts` 与 `MonitoringProvider.test.tsx` 合计 **69/69 通过**，目标文件 TypeScript 检查无新增报错。

仍待生产装配：默认单例当前主要启用 Dashboard。SMTP、Slack、Telegram、Webhook 外部通道仍需通过受控配置注入后才会实际发送；禁止把凭据硬编码进代码。

已有验证细节见 `docs/reports/R198-A-verify-R197-D-E.md`。

## R198-A / B / C

- **R198-A（`d9fca703bd`）**：在 `src/lib/utils/object.ts` 提取 `isMergeableObject`，消除 `deepMerge` 的重复判定；无独立报告。
- **R198-B（`f335ddb301`）**：新增 `r198b-retry-branches.test.ts`（479 行），覆盖状态码、关键字、timeout、AbortSignal 与 RetryCache 分支；无独立报告。
- **R198-C（`e3c4e054d8`）**：补齐 README 常用命令中缺失的测试与构建分析脚本入口；后续巡检已确认命令与三处 `package.json` scripts 对应存在。

## 同步结果

本轮同步修改：

- `CHANGELOG.md`：扩展现有 R197 段为 R197-A 至 R197-E，并新增 R198 段；
- `README.md`：新增 R197、R198 增量小节与版本历史行；
- `docs/INDEX.md`：更新页眉最后更新说明、R197 小节、报告登记和自动清单。

## 验证

- `node scripts/gen-docs-index.mjs --write` 后再次 `--check` 应通过；
- README 与 INDEX 的本地 Markdown 链接无失效；
- 根 `package.json` 版本仍为 `1.14.4`；
- 不修改任何生产代码、`.env` 或凭据配置。
