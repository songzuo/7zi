# T920 — contact / import API 测试报告

- 执行日期：2026-12-12
- 执行人：开发子代理（R175）
- 范围：`src/app/api/contact/` 与 `src/app/api/import/` 下 4 条 route.ts
- 原则：**只新增测试文件，未改动任何生产代码**

---

## 1. 新增文件

| 文件 | 说明 | 用例数 |
|---|---|---|
| `src/app/api/contact/__tests__/contact.routes.test.ts` | POST /api/contact | 19 |
| `src/app/api/import/__tests__/import.routes.test.ts` | POST/GET /api/import、POST /api/import/preview、GET/DELETE /api/import/[taskId] | 29 |

合计 **48 个用例**。

## 2. 运行结果

```
npx vitest run src/app/api/contact/__tests__/contact.routes.test.ts src/app/api/import/__tests__/import.routes.test.ts

 Test Files  2 passed (2)
      Tests  48 passed (48)
   Duration  5.83s
```

`npx tsc --noEmit -p tsconfig.test.json` → exit 0，无类型错误。

## 3. 覆盖矩阵

### POST /api/contact（无鉴权，公开表单）
- 成功：已配置 `RESEND_API_KEY` → 200 + `Message sent successfully`；未配置 → 200 + `delivered:false`（降级不投递）
- 正文构造：含/不含 `company`、有/无 `subject`、HTML 尖括号转义
- 校验：非法 JSON / null body / 缺 name / 缺 email / 缺 message / 空白串 / 非字符串类型 / 非法邮箱 / 消息 <10 / 消息 >500（均 400，且不调用邮件服务）
- 下游失败：`sendEmail` 返回 `success:false` → 502（透传 error，无 error 时用默认文案）；`sendEmail` 抛异常 → 500 `Internal server error`

### POST /api/import
- 鉴权失败 → 401，且不创建任务
- 缺 file → 400 `文件不能为空`
- 成功 → 200 + `taskId` + `task`，且触发 `executeTask(task.id)`
- 未指定 format → 走 `detectFormat(file.name)` 自动识别
- `options` 为非法 JSON → 500
- `createTask` 抛错 → 500 并透传 message
- `executeTask` 异步失败 → 不影响响应（200），验证 `.catch` 已吞异常

### GET /api/import
- 鉴权失败 → 401
- 无 taskId → 200 空任务列表
- 有 taskId 且存在 → 200 + task
- 任务不存在 → 404 `任务不存在`
- `getTask` 抛错 → 500

### POST /api/import/preview
- 鉴权失败 → 401；缺 file → 400
- 成功 → 200 + preview
- 显式 `format` 时不调用 `detectFormat`；未指定时自动检测
- `maxRows` 缺省/非法 → 回退 10；合法 → 透传
- `previewFile` 抛错 → 500

### GET /api/import/[taskId]
- 鉴权失败 → 401；任务存在 → 200 + task + progress；不存在 → 404；`getTask` 抛错 → 500

### DELETE /api/import/[taskId]
- 鉴权失败 → 401；取消成功 → 200 `任务已取消`；`cancelTask` 返回 false → 400 `无法取消任务`；抛错 → 500

## 4. 发现的疑似生产代码问题（**未修改**，仅报告）

按严重度排序：

1. **`src/app/api/import/route.ts`（POST）— `options` 字段缺失直接 500。**
   `JSON.parse(optionsJson)` 中 `optionsJson` 为 `null` 时 `JSON.parse(null)` 返回 `null`（不抛错），随后 `options.format` 抛 `TypeError: Cannot read properties of null`，被 catch 成 500。客户端只要漏传 `options` 字段就会拿到「创建导入任务失败」这类 500 而非 400。建议：`const options = optionsJson ? JSON.parse(optionsJson) : {}`，并对 `options` 做 `typeof === 'object'` 校验、非法 JSON 返回 400。

2. **同上 — `options` 字段无 schema 校验。**
   `JSON.parse` 结果直接当 `ImportOptions` 用，非法/缺失 `fieldMappings`、`validationRules` 等只有等到 service 层 `validateOptions` 才抛错，最终表现为 500 而不是 400。

3. **同上 — 未做文件类型/大小校验。** import 域是恶意文件的高风险面，但路由层没有 extension 白名单、大小上限、`Content-Type` 校验，仅依赖 service 内部 `detectFormat`（对未知扩展名抛错→500 而非 400）。建议路由层加 `file.size` 上限与扩展名白名单。

4. **`src/app/api/import/preview/route.ts` — `format` 未做枚举白名单。**
   `format` 直接从 formData 取值后传给 `previewFile`，非法值会走到 service 的 `switch` 默认分支（`previewFile` 内部 switch 无 default，可能返回 `undefined`）。建议用 `['csv','xlsx','json'].includes(format)` 校验，非法值返回 400。

5. **`src/app/api/import/preview/route.ts` — `maxRows` 无上限。**
   `parseInt(maxRows) || 10` 允许 `maxRows=1000000`，可被用于放大攻击。建议 clamp 到 1–1000。

6. **`src/app/api/contact/route.ts` — 无频率限制/验证码。**
   该端点公开且无任何限流，配合 `RESEND_API_KEY` 缺失时的「静默接受」行为，可被用作邮件轰炸或存储放大。建议加基于 IP 的限流（仓内已有 `@/lib/rate-limit-dashboard` 能力）。

7. **`src/app/api/contact/route.ts` — HTML 转义不完整。**
   仅 `replace(/</g, '&lt;')`，不转义 `>`、`&`、`"`。当前 `<pre>` 包裹下不足以产生标签注入（`>` 未被转义不影响，因为 `<` 已转义），但建议改用完整实体转义（`&` → `&amp;`、`<`、`>`、`"`）。

8. **`src/app/api/contact/route.ts` — `csrfToken` 字段声明了但从未校验**（`ContactBody` 里有 `csrfToken`，代码完全忽略）。前端若已下发 CSRF token，服务端等于没防 CSRF。

9. **`src/app/api/import/route.ts`（GET）— 任务列表恒为空。** GET 无 `taskId` 时返回 `{ success: true, tasks: [] }`，而 service 内部已有 `tasks` Map，属于未完成实现（不是 bug，但功能不完整）。

10. **`src/app/api/import/route.ts`（POST）— `executeTask` 未 await 且未做并发/资源回收。** 任务执行完全脱离请求生命周期，进程重启会丢任务，且无队列/并发上限。

## 5. 未覆盖项与残余风险

- **service 真实逻辑未覆盖**：`dataImportService` 与 `emailService` 全部被 mock，解析器（CSV/Excel/JSON）真实行为不在本次范围（`src/lib/import/__tests__/` 已有部分覆盖）。路由层的「文件 → 任务」端到端链路仍需集成测试。
- **真实鉴权未覆盖**：`requireBearerAuth` 被 mock，`authenticateToken` 的真实 JWT 校验逻辑未在本文件内验证（由 `@/lib/auth` 既有测试负责）。
- **`NextRequest.formData()` 边界**：未测试超大 multipart、非 ASCII 文件名、`filename` 路径穿越（`../../etc/passwd`）等；`file.name` 直接传给 `detectFormat`/`createTask`，路径穿越风险在 service 层未验证。
- **真实 `File` 与 `Buffer` 分支**：service 支持 `File | Buffer | ArrayBuffer`，路由只走 `File` 分支。
- **并发/竞态**：`executeTask` 的异步失败、任务状态机（pending→processing→completed/cancelled）未做端到端时序验证。
- **超时与体积**：未设置请求体大小上限，超大上传行为未知。

## 6. 合规声明

- 未执行任何 `git commit` / `push` / `reset --hard` / `clean` / `stash` / `revert`。
- 未修改、未删除、未覆盖任何生产代码或他人文件。
- 工作区既有改动（`src/lib/redis/__tests__/dbg.test.ts`、`src/lib/search/__tests__/_scratch.test.ts` 的删除状态，以及 3 份 `DEV_TASKS_*.md` 未跟踪文件）保持原样未动。
- 本次仅新增 2 个测试文件与本报告文件。
