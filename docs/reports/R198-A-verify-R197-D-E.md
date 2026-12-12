# R198-A 验证报告：R197-D / R197-E 是否真正接通

日期：2026-12-13 · 范围：只读验证，不提交、不改 `.env.production`、不 push

## 总结论

| 项 | 代码接通 | 生产实际可用 | 判定 |
|---|---|---|---|
| R197-D 跨租户邀请邮件 | ✅ 已提交 `40b51036f3`，真实调用 Resend | ❌ 当前生产 env 无 `RESEND_API_KEY`，实际跳过发送 | **代码通过 / 运维未通电** |
| R197-E 7zi-frontend 性能告警通道 | ⚠️ 通道实现已真实发送，但**未提交**（仅工作区 3 文件）且默认单例只装配 dashboard | ❌ SMTP_PASS 缺失 → 邮件 503 降级；Slack/Telegram 未配置；Dashboard 事件无人监听 | **未通过（通道层通过，装配/配置层未通）** |

一句话：两处都不是「只打日志的 stub」了，发送点都是真的；卡点分别是
**R197-D 缺生产密钥** 和 **R197-E 未提交 + 未配置任何外部通道 + SMTP 密码缺失**。

## R197-D：跨租户邀请邮件（src/lib/auth/tenant/cross-tenant.ts）

### 调用链（完整、可达）

`POST /api/v1/tenants/invite`（`src/app/api/v1/tenants/invite/route.ts:38`，带
`tenantAuthMiddleware`）
→ `tenantAuthService.inviteToTenant`（`src/lib/auth/tenant/service.ts:202-207`）
→ `crossTenantAccessControl.inviteToTenant`（`cross-tenant.ts:53`）
→ 落库 `INSERT INTO tenant_invites`（含 token，:121-136）
→ `await this.sendInviteEmail(...)`（**cross-tenant.ts:140**）
→ `sendInviteEmail`（:160-207）：`emailService.initialize({apiKey, fromEmail, replyTo})`（:175）
→ `emailService.sendNotificationEmail({to, title, message, type:'info', actionText})`（:180）
→ `EmailService.sendEmail` 真实 `fetch('https://api.resend.com/emails', …)`（`src/lib/services/email.ts:120`）。

与 `src/app/api/contact/route.ts:80` 的 env 初始化口径一致。

### 配置项

`RESEND_API_KEY`（必填，缺失则跳过）、`FROM_EMAIL`、`CONTACT_EMAIL`
回退链：`FROM_EMAIL || CONTACT_EMAIL || 'noreply@7zi.studio'`（cross-tenant.ts:177）。
`.env.example:165-167` 已登记三项。

### 失败处理与日志（完整）

- 未配置 key → `logger.warn(...skipped...)` 后返回，邀请仍成功（:167-172）。
- `result.success === false` → `logger.error`（:194-198）；抛异常 → catch 后
  `logger.error` 吞掉（:200-202）。两种失败均不回滚已落库邀请、响应仍含 `inviteId`。
- token 只进邮件正文，不进日志/响应；测试断言邮件 token === 落库 token 且响应不含 token。

### 缺口

1. **【阻断·运维】当前工作副本生产 env 无 `RESEND_API_KEY` / `FROM_EMAIL` / `CONTACT_EMAIL`**
   （对 `.env.production` 等文件仅查存在性：均未设置）。即生产环境调用时只会打
   warn 并跳过——与改前行为等价。需在部署侧注入 `re_…` 密钥并验证发件域名
   （`noreply@7zi.studio` 须在 Resend 完成域名验证，否则 403）。
2. **【低】邮件 HTML 未转义**：`sendNotificationEmail` 的模板把 `message/title`
   直接插值（email.ts:259 及标题处），租户名若含 `<script>` 会进 HTML；纯文本版无碍。
   建议在模板层 escape（与 R197-E 的 escapeHtml 口径一致）。
3. **【低】`from` 取值可疑**：email.ts:94 用 `notification.replyTo || config.replyTo || fromEmail`
   作发件人。本调用未传 replyTo、config.replyTo=CONTACT_EMAIL，未配置时回退 fromEmail，
   行为可接受；但与 contact 路由共用单例 `initialize` 存在并发覆写风险（先查后用的窗口极小）。
4. 无超时：Resend fetch 无 AbortController，与 R197-E 的 fetchWithTimeout 口径不一致（建议项）。

### 测试（实跑）

- `R197A-cross-tenant-invite-member.test.ts`：6/6 通过（含 R197-D 新增 4 例：
  参数/token 一致性、success=false 不回滚、抛异常不回滚、无 key 跳过）。
- `cross-tenant.test.ts` 11/11、`email-service.test.ts` 9/9 通过。
- ESLint（cross-tenant.ts）：0 错误。

## R197-E：7zi-frontend 性能告警通道（工作区未提交改动）

改动文件（`git status` 为 M，未提交）：
`7zi-frontend/src/lib/performance/alerting/channels.ts`、
`alerter.ts`、`__tests__/alerter.test.ts`。

### 通道实现（均为真实发送，无 TODO 残留）

- **Email**（channels.ts:72）：`sendEmailViaApi` → `POST /api/email` →
  服务端 nodemailer 真发信（`7zi-frontend/src/app/api/email/route.ts` 动态 import，
  503=SMTP 未配置、500=发送失败）。503/0 降级 warn 不抛，其余抛错（:80-90）。
- **Slack**（channels.ts:164）：真实 `fetch(webhookUrl, POST)`；非 2xx 抛错；
  webhook URL 不进日志/报错。
- **Webhook**（channels.ts:33,311）：`fetchWithTimeout`（10s AbortController）真实发送，
  非 2xx 抛错；headers 不进日志。
- **Telegram**（channels.ts:352）：真实 `fetch(api.telegram.org/bot<token>/sendMessage)`，
  parse_mode=HTML 且字段 escapeHtml；token 不进日志/报错。
- **Dashboard**（channels.ts:232-233）：注入 `onNotify` 回调优先；否则浏览器派发
  `CustomEvent('performance-alert')`，无人监听时仅日志（此出口仍算半截，见缺口）。
  声音播放吞 rejection 处理正确。

安全面明显优于旧实现（旧版曾把 botToken、webhook headers 打进日志，现已消除并有断言覆盖）。

### 缺口

1. **【阻断】未提交**：R197-E 三文件仍在工作区（M），不在任何 commit 里。
   若不提交，部署/同步后通道发送点不存在。建议按 R197-E 单独提交（本报告按任务只读，未提交）。
2. **【阻断·装配】默认单例只装配 dashboard**：`performanceAlerter = new PerformanceAlerter()`
   （alerter.ts:611）+ `DEFAULT_ALERTING_CONFIG` 仅含 dashboard 通道与规则；
   全仓无非测试代码调用 `updateConfig` 注入 email/slack/webhook/telegram 配置，
   亦无 `new PerformanceAlerter({...})` 的生产调用方（仅导出口）。
   唯一生产调用链是 `budgetAlertManager`（budget-alerts.ts:149,242 调
   `alerter.createAlert`，用的是默认单例）——即预算告警实际只会走 dashboard。
   外部通道「实现已接通、装配未接通」。
3. **【阻断·配置】SMTP 密码缺失**：`7zi-frontend/.env(.production)` 中
   `SMTP_HOST/SMTP_USER/SMTP_PORT` 已设置，但 `SMTP_PASS` 与 `SMTP_FROM`
   （及旧名 `EMAIL_SMTP_* / EMAIL_FROM`）均未设置 → `/api/email` 返回 503 →
   EmailChannel 降级 warn「Falling back to log only」。补 SMTP_PASS 后邮件通道即真通。
4. **【中】Dashboard 事件无人消费**：全仓 grep `performance-alert` 仅发送端，
   无监听者（toast UI 未接 `onNotify`，alerter.ts 的 `onDashboardNotify` 透传
   亦无任何注入方）。browser 侧等于只打日志，与旧行为一致但名为「已接通」不符。
5. **【中】`sendAlert` 用 `Promise.all`（alerter.ts:214）**：任一通道抛错会使
   `createAlert` 整体 reject 并跳过 `this.alerts.push`（:219）。`budget-alerts.ts:149,242`
   两处 `await createAlert` 无 try/catch——将来装配外部通道后，一次 Slack 5xx
   会打断预算检查调用方并产生未捕获 rejection。建议 `Promise.allSettled` + 逐通道 error 日志。
6. **【低】Telegram/Slack 无超时**：仅 WebhookChannel 有 fetchWithTimeout，
   Slack(:164)/Telegram(:352) 为裸 fetch，慢响应会拖住 Promise.all。

### 测试（实跑）

- `alerter.test.ts`：61/61 通过（含新增真实发送断言：fetch URL/method/body、
  sendEmailViaApi 参数与转义、503 降级、非 2xx 抛错、token/URL/headers 不进日志、
  onNotify/CustomEvent/声音吞 rejection）。
- 关联回归：`budget.test.ts` + `email-alert.test.ts` + `api/email route.test.ts`：96/96 通过。
- ESLint（channels.ts / alerter.ts）：0 错误。

## 建议修复方向（按优先级）

1. **R197-E 提交**：将 3 个工作区文件按 R197-E 提交（勿与他人在制品混提，
   按 AGENTS.md 铁律先备份 diff）。
2. **R197-D 通电**：生产注入 `RESEND_API_KEY`（及建议 `FROM_EMAIL`，域名先完成
   Resend 验证），用测试邮箱实发一封邀请邮件验收。
3. **R197-E 通电**：补 `SMTP_PASS`（SMTP_FROM 可选，有默认）；在应用入口
   （如 MonitoringProvider 或 budget 初始化处）调用
   `performanceAlerter.updateConfig({ channels: [...email/slack…], onDashboardNotify })`
   完成装配；Slack/Telegram 的 webhook/token 若启用再注入配置，勿硬编码。
4. **可靠性**：`sendAlert` 改 allSettled；Slack/Telegram 补超时；Dashboard
   在 UI 层注册 `performance-alert` 监听或 onNotify 真正弹 toast。
5. **一致性**：email.ts 模板做 escapeHtml（title/message/metadata），
   Resend fetch 补超时。

## 后续收口（2026-12-13，本报告归档时补注）

上文为验证时点的只读快照，其中「未提交 / 未通过」的 R197-E 状态已变化：

- **已提交**：R197-E 以 `30be74c72e`（*fix(monitoring): 接通性能告警真实发送并隔离通道失败（R197-E）*）落库并推送，包含通道真实发送、`sendAlert` 的 `Promise.allSettled` 容错、Slack/Telegram/Webhook 统一 10s 超时，以及 `MonitoringProvider` 内 `performance-alert` → Toast 的监听桥接；定向测试 `alerter.test.ts` + `MonitoringProvider.test.tsx` 69/69 通过，目标文件 TS 检查无新增报错。
- **仍未通电**：默认单例外部通道装配与生产密钥（`RESEND_API_KEY`、`SMTP_PASS`、Slack/Telegram 凭据）仍缺失，未在本轮改动；上文第 2/3 条建议继续有效，须以受控配置注入，禁止硬编码。

## 验证方法记录

- 只读 grep/VIEW 调用链与 env 仅查存在性（未读取/回显任何密钥值，未改
  `.env.production`，未 commit/push）。
- 实跑：根目录 vitest（R197A 6/6、cross-tenant 11/11、email-service 9/9）；
  7zi-frontend vitest（alerter 61/61、关联 96/96，合计 3 文件 exit 0）；
  两仓 ESLint 相关文件 0 错误。
- 未跑全量套件与 tsc（仓库基线有存量失败，见 R196-E/R197-B 档案；
  本次仅跑相关项，符合任务约束）。
