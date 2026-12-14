# R253-T3 存量失败分诊报告（7zi-frontend，只读实测）

- 日期：2026-12-14 22:40–22:47（Asia/Shanghai）
- 基线：仓根 HEAD `b29a9022c2`（含 R251/R252 已推送）；`7zi-frontend/` vitest 5.1.2，`vitest.config.ts`（jsdom，`retry:1`，本报告全部加 `--retry=0`）
- 口径：分片实测，非全量一次跑。分片清单（每片 `timeout 150`，exit 1=有失败）：
  - `src/lib/__tests__`（libtop）
  - `src/lib/audio`、`src/lib/search`、`src/lib/alerting`、`src/lib/services`、`src/lib/i18n`、`src/lib/websocket`
  - `src/lib/storage` + `src/lib/__tests__/storage.test.ts`；auth/socket 三文件；webhook+useWebhooks
  - `src/hooks` 全量（hooksall）；hooks 三文件单跑（hooks3，与 hooksall 结果逐条一致）
  - 补齐其余未覆盖 lib 子目录：`ai/agents/analytics/api/automation/collab/db`（libB）、`error-reporting/evomap/execution/knowledge/mcp/middleware/monitoring`（libC）、`offline/performance/pwa/rate-limit/reporting/security/theme/validation/workflow/workflows`（libD）、`keyboard/performance/budget-control/lib/security/headers.test.ts/lib/monitoring/channels`（leftover）
  - JSON reporter 落盘 `/tmp/r253/*.json` 去重合并（重叠分片：storage/socket/hooks 各出现 2 次，同一用例只计 1 次）
- 覆盖范围说明：分片合起来覆盖 `7zi-frontend/src/lib/**` 与 `src/hooks/**`（R251 点名的存量范围）；`src/components/**`、`src/app/**`、`tests/**`、`src/stores/features` 等不在 R251 清单内，未在本轮分片（R248 基线称全量 `--retry=0` 为 51 例/18 文件，含 components/app/tests；本报告只对 lib+hooks 负责，其余目录的失败数见第三节口径注记）。
- 实测时工作区有一件他人未提交改动：`7zi-frontend/src/lib/security/prototype-pollution-guard.ts`（M）。libD 分片含该文件同目录测试且全绿，不影响本报告失败清单；其内容未读不评。

## 一、结论速览

| 口径 | 失败文件 | 失败用例 |
|---|---|---|
| `src/lib` + `src/hooks` 去重合计 | **16** | **20** |
| 其中 hooks（与 R251 记录完全一致） | 3 | 4 |
| 其中 lib（R251 笼统称「其余失败文件」） | 13 | 16 |
| 全绿目录（实测） | libB 7 目录 657 passed/658、libC 7 目录 709/714、libD 10 目录 1059/1062、leftover 300/305、websocket 50/50（计数含 skipped） | — |

与旧记录对比：R251 说「src/lib 其余失败文件（audio/auth/socket/storage/webhook/search/alerting/services/i18n 等）与 hooks 的 useDebounce/usePerformanceMonitoring/useWorkflowTemplate 4 例」。实测：hooks 4 例**逐条吻合**；lib 侧点名的 9 个领域**全部真实存在失败且无一例已修复**（websocket 实为全绿，R251「等」字含糊，需修正为「websocket 不在失败清单」）。另 libtop 的 `validation-schemas.test.ts` 第 3 例（R251 修的是同名 security 文件，本文件不在 R251 修复范围）。

根因分布（20 例）：测试期望过时 8｜jsdom 环境缺桩/桩失效 5｜实现 bug 4｜真实契约漂移两可 3。**无一例是「依赖构建产物找不到」**（R248 曾把 health 7 例归构建产物，R249 已证伪并修复；本轮 lib+hooks 无此类）。

## 二、hooks（4 例，与 R251 基线逐条一致）

| # | 文件 | 用例 | 报错关键行 | 根因初判 | 证据 |
|---|---|---|---|---|---|
| H1 | `src/hooks/__tests__/useDebounce.test.ts` | `useDebounceWithCancel maxWait 也可以被取消` | `expected "vi.fn()" to not be called at all, but actually been called 1 times — Array ["updated"]` | **实现 bug** | 测试：advance 600ms（>delay 500）后调 `cancel()`，再 advance 400ms 断言 onChange 未被调。`useDebounce.ts:148` 的 effect 在值变化时同时排 delay(500) 与 maxWait(1000) 两个计时器，`cancel()`（225 行）确清两个计时器——但测试在 600ms 时 cancel，delay 计时器已在 500ms 触发并调 onChange('updated')，断言「从未被调」与设计语义矛盾。要么测试意图应是「cancel 后不再追加调用（断言调用次数仍为 1）」，要么语义应为 maxWait 模式抑制 delay 更新。倾向测试期望写错，但需实现者确认 maxWait 语义后二选一；不可直接改断言放行。 |
| H2 | `src/hooks/__tests__/usePerformanceMonitoring.test.ts` | `should not initialize in server-side environment` | `expected true to be false`（test:82） | **测试与环境不匹配（jsdom 缺桩的反面）** | 测试在 jsdom 里 renderHook 却断言 `isInitialized===false`（假设服务端）。源码 `usePerformanceMonitoring.ts:76` 仅 `typeof window==='undefined'` 时早退，jsdom 有 window ⇒ 必然初始化为 true。测试本身无法在 jsdom 中成立；应改断言为「jsdom 下正常初始化」或把该例隔离到 node 环境（`environment:'node'`）。低风险改测试。 |
| H3 | 同上 | `useCustomMetrics should record API metric` | 期望 `trackAPIRequest('GET','/api/test',200,200, undefined)`，实收 4 参 `[GET,/api/test,200,200]`（diff 显示 `- undefined`） | **测试期望过时** | 源码 `recordApiMetric`（163 行）明确注释其签名为 `(method, endpoint, statusCode, responseTime)` 4 参调用 `monitor.trackAPIRequest(...)`，且有意不传第 5 参。测试期望多一个 `undefined` 尾参。改测试期望为 4 参即可；先核 `monitor.trackAPIRequest` 真实签名确认第 5 参可选。 |
| H4 | `src/hooks/__tests__/useWorkflowTemplate.test.ts` | `错误处理 应该处理加载错误` | `expected null not to be null`（test:389） | **实现吞错（测试期望合理）** | 测试把 `localStorage.getItem` 打桩为抛错，期望 hook 的 `error` 非空。链路：`useWorkflowTemplate.ts:71` refreshTemplates 的 try/catch 本会 setError，但 `templateManager.getAllTemplates()`（template-system.ts:569）只是返回内存 Map 且 `loadTemplates()`（542 行）在构造期已 try/catch 把 localStorage 错误吞掉只打 console.error ⇒ getAllTemplates 永不抛 ⇒ error 恒 null。属真实吞错缺陷：加载失败不可观测。修法二选一：loadTemplates 抛错上浮/记录 lastError，或 getAllTemplates 触发时重新读并抛。涉及 `src/lib/workflow/template-system.ts`，需谨慎（reload 语义）。风险中。 |

## 三、lib（16 例 / 13 文件）

| # | 文件 | 用例 | 报错关键行 | 根因初判 | 证据与涉及文件 |
|---|---|---|---|---|---|
| L1 | `src/lib/__tests__/auth-advanced.test.ts:615` | `generateSecurePassword should be strong` | `expected 'medium' to be 'strong'` | **实现 bug（评分不可达）** | `src/lib/auth.ts:234` `getPasswordStrength`：满分点数 = 长度≥8(+1)、≥12(+1)、大小写(+1)、数字(+1)、特殊(+1)，共 5；`strong` 要求 `score>=5`（286 行）。`generateSecurePassword`（406 行）默认长 16 且保证四类字符各≥1，理论满分 5——但特殊字符集含 `!@#$%^&*()_+-=[]{}|;:,.<>?`，而强度判定 `hasSpecial` 正则 `/[!@#$%^&*(),.?":{}|<>]/` 不含 `;`、`=`、`[`、`]`、`-`、`_`……生成器选出的特殊字符约有相当概率落在判定集外 ⇒ 每代约三成概率只有 4 分落 medium。测试每次必挂（除非恰中）。修法：统一两处特殊字符集（生成与判定共用常量），或判定正则与生成器对齐。只改一处字符集即可，风险低。 |
| L2 | `src/lib/__tests__/socket.test.ts:89` | `initializeSocketIO should log initialization success` | `expected "log" to be called … Number of calls: 0`；期望 `consoleSpy` 收到 `'[Socket.IO] Server initialized and ready'` | **测试期望过时** | `src/lib/socket.ts:36` 实际调用 `logger.debug('[Socket.IO] Server initialized and ready')`，非 `console.log`。测试 spy 的是 console。改测试 spy logger.debug（并断言文案一致）或删此例。纯测试改动，风险最低档。 |
| L3 | `src/lib/__tests__/storage.test.ts:220` | `Storage 模块 查询功能 应该能够按创建时间查询` | `expected 0 to be greater than 0` | **真实实现 bug** | `src/lib/db/storage.ts:220-222` createdAt 过滤：`if (condition.createdAt.after && item.createdAt <= condition.createdAt.after) continue`——`after` 为严格大于语义。测试 `before=Date.now()` 后立刻 `set()`，同毫秒内 createdAt===before ⇒ 被 `<=` 滤掉。且 `after=0` 时 falsy 短路使条件失效（潜在 bug）。相邻 expiresAt 分支（206-213）用的是反向比较（before 时 `>` 跳过、after 时 `<` 跳过），与 createdAt 分支方向不一致，疑似写反。修 createdAt 分支为与 expiresAt 一致的方向并处理 0 值。风险低（局部条件）。 |
| L4 | `src/lib/__tests__/validation-schemas.test.ts:407` | `validateAndSanitizeBody should sanitize input before validation` | `expected true to be false`（期望 success=false） | **测试期望与 R251 已落地的消毒语义不一致（期望过时）** | `src/lib/validation-schemas.ts:331` validateAndSanitizeBody 先 sanitizeObject 再 safeParse。`username:'user<script>'` 经 html 消毒后 `<script>` 被剥净剩 `user`——`usernameSchema`（33 行，仅字母数字下划线）对纯 `user` 合法 ⇒ success=true。R251 修复 security 文件时已用注释确立「消毒后合法即放行」口径，本文件是同函数的姊妹用例但未同步更新。且用例内 `if(!result.success){expect(errors).toBeDefined()}` 的守卫使期望本身自相矛盾。改测试期望（success=true 且 data.username==='user' 并锁定该语义）。注：R251 已把 security 版 48/48 修绿，此例是漏网的同类。 |
| L5 | `src/lib/alerting/__tests__/MultiChannelNotifications.test.ts:539` | `alert - 单渠道失败不影响其他` | `expected "vi.fn()" to be called 2 times, but got 5 times` | **测试隔离缺陷（mock 未清）** | 用例内 `mockFetch.mockResolvedValueOnce(...).mockRejectedValueOnce(...)` 后 `expect(mockFetch).toHaveBeenCalledTimes(2)`，实收 5。文件内各 describe 的 beforeEach 只 `mockFetch.mockClear()`（37 行等）但本文件该 describe（126/194 行的 beforeEach）未覆盖到此用例的 describe 块，历史调用累加。改测试：该用例前 `mockFetch.mockClear()` 或给 Once 链补余量。纯测试，低风险。 |
| L6 | `src/lib/audio/__tests__/audio-utils.test.ts` | `AudioUtils getMetadata should get audio metadata` | `TypeError: Vitest cannot read the bytes of a jsdom Blob. This is a Vitest bug…` | **jsdom 环境限制** | 被测 `getMetadata`（audio-utils.ts:643）走 `new Audio()` + `URL.createObjectURL(blob)` + onloadedmetadata；jsdom 的 Blob 与 Node Blob 不是同一实现，vitest 内部 `makeCompatBlob` 读不到字节直接抛错，连业务代码都进不去。无合理源码修法空间（生产浏览器正常）；测试应 stub `URL.createObjectURL/revokeObjectURL` 与 Audio 元素，或整体 skip 并注明。风险低但收益仅是绿灯。 |
| L7 | `src/lib/audio/__tests__/utils.test.ts:190` | `Audio Utils generateId should generate unique IDs` | `expected 'audio_6m100v6t0' to match /^audio_\d+_[a-z0-9]+$/` | **测试期望过时（同类 L13）** | `src/lib/audio/utils.ts:199` generateId 委托 `generateSecureId('audio')`，而 `src/lib/utils.ts:20` 的实现为 `` `${prefix}_${randomPart}` ``（无时间戳段），产出 `audio_<9 位随机串>`。测试期望的 `_\d+_` 段是旧实现形态。改测试正则为 `^audio_[a-z0-9]+$`，并保留唯一性断言。与 L13 同根。 |
| L8 | `src/lib/audio/__tests__/STTRouter.test.ts` | `STTRouter transcribe should use fallback provider on error` | `Error: All STT providers failed`（STTRouter.ts:127） | **jsdom 桩未生效** | 用例把 whisper 打成 reject，再把 `window.webkitSpeechRecognition` 替换为工厂返回带 onresult 的假实例。源码 `transcribeWithBrowser`（169 行）先判 `'webkitSpeechRecognition' in window`。问题：setup.ts 的全局 mock 与 jsdom 的 window 对象上 `in` 检查的对象可能是测试替换对象之外的引用（测试里 `Object.defineProperty(window, …)` 时机/描述符问题），或假实例的 `start()` 从未被源码调用触发 onresult（源码 180 行后应有 `recognition.start()`，假实例 start 是 vi.fn 空实现 ⇒ Promise 永不 resolve 也不会 reject……但实测是抛 All providers failed，说明走到了 reject 分支，即 `in` 检查为 false 或构造抛错被 catch）。需在测试里确认桩确实落在源码读取的 window 上。修法限测试文件，提高桩可靠性（如测试内直接对 router 的 transcribeWithBrowser 私有方法注桩）。风险中（不确定点多）。 |
| L9 | `src/lib/audio/__tests__/STTRouter.test.ts` | `STTRouter language mapping should map language codes` | 同上 `All STT providers failed` | **同 L8 同根** | 语言映射例直接以 browser 为 defaultProvider，同样依赖 webkitSpeechRecognition 桩；桩失效即全灭。与 L8 同批修，别拆开。 |
| L10 | `src/lib/i18n/__tests__/client.test.ts` | `should call initReactI18next.use() during initialization` | `expected "vi.fn()" to be called … Number of calls: 0` | **mock 失效（桩与被测模块的引用对不上）** | 隔离单跑同样失败（已验，非并行污染）。测试：`vi.mock('i18next', () => ({ default: { use: mockUse, …} }))`、`vi.mock('react-i18next', …)`，beforeAll 里 `await import('../client')`。`src/lib/i18n/client.ts:81` 确有 `.use(initReactI18next)`。`mockUse` 为 `mockReturnThis`。调用 0 次的可能原因：①链式 `.use(LanguageDetector).use(initReactI18next)` 若 LanguageDetector 的 mock（`default: vi.fn()`）返回 undefined ⇒ 链在第一步断裂抛错，但模块可能被 setup 的其它 import 提前求值过（client 被别处 import 时真实 i18next 已加载，vi.mock  hoisting 只对本文件首次 import 生效，而本文件 import 在 mock 注册后……）。需实测定位：属「mockReturnThis 的对象不是同一引用」类经典坑。修法限测试：让 LanguageDetector mock 返回含 use 的对象、或断言改为经由 init 函数触发。风险低-中。 |
| L11 | `src/lib/search/__tests__/highlighter.spec.ts:132` | `getHighlightedPreview 无匹配时应该返回普通预览` | `expected 'hello worl...' to be 'hello wo'` | **测试期望过时** | `src/lib/search/highlighter.tsx:341` 无匹配分支：`text.slice(0, maxLength)` + 超长时加 `'...'`。maxLength=10、文本 'hello world'（11 字）⇒ 'hello worl...'（10 字+省略号）。测试期望 'hello wo'（8 字）无依据。被匹配分支（350 行）才用 `maxLength/2`。改测试期望为源码语义（'hello worl...'）并锁定「无匹配不减半」行为。纯测试，低风险。 |
| L12 | `src/lib/services/__tests__/notification-system.test.ts:326` | `ClientNotificationManager should group notifications by type` | `expected 1 to be 2`（`groups[0].count` 期望 2 实收 1） | **契约漂移，待定性（倾向实现分组键多于预期）** | 测试连加 2 条 INFO + 1 条 SUCCESS，期望 groups 长度 2 且首组 count=2。实际首组 count=1（组数仍是 2，仅计数错位——分组把两条 INFO 拆开了）。`notification-manager.ts:97` generateGroupId 在 grouping 启用时拼 type/priority/user 等段；若默认配置还拼 title 或某唯一段，组永远不合并。用例走的是 ClientNotificationManager（client-notification-manager.ts:228 getGroups），其默认分组配置需核对。若实现本就按 (type,priority,user,title) 分组则测试期望错；若默认仅按 type 则实现 bug（分组键里混入了唯一量）。需先读 client 版默认 grouping 配置再定性，不可盲改断言。风险中。 |
| L13 | `src/lib/services/__tests__/notification-service.edge-cases.test.ts:993` | `ID Generation should generate IDs with expected format` | `expected 'notif_3d22041t5' to match /^notif_\d+_[a-z0-9]+$/` | **测试期望过时（同 L7）** | `notification.ts:80` 与 `notification-manager.ts:140` 均用 `generateSecureId('notif')` ⇒ `notif_<9 位>`，无时间戳段。与 L7 同批改测试正则一并收口。 |
| L14 | `src/lib/webhook/__tests__/webhook.test.ts` | `WebhookManager 事件触发 应该能够触发事件` | `expected […] to have a length of 1 but got 2` | **测试隔离缺陷（持久化带入旧订阅）** | `WebhookManager` 构造时 `loadFromStorage()`（WebhookManager.ts:54）从 localStorage 读 `webhook-subscriptions`。测试 beforeEach 只 `new WebhookManager()`（19 行），不清 localStorage；顺序执行的其它用例 createSubscription 落盘的订阅被新实例加载 ⇒ triggerEvent 向旧订阅（上一条用例的 '测试订阅'）也发送。src/test/setup.ts 的 localStorage 是模块级单例 Map，跨用例不自动清。修测试：beforeEach 里 `localStorage.removeItem('webhook-subscriptions')`（或 clear）。纯测试，低风险。 |
| L15 | 同文件 | `WebhookManager 事件触发 应该只触发订阅了该事件的订阅` | `expected […×3] to have a length of 1 but got 3` | **同 L14 根** | 同上，累积的持久化订阅达 3 条。与 L14 同批，修一个 beforeEach 两条同绿。 |
| L16 | 同文件 | `WebhookDeliveryService 交付发送 应该处理超时` | `expected 'retrying' to be 'timeout'`（test:325） | **实现状态映射与测试期望不一致（两可）** | 测试 mock fetch 在 100ms reject `Error('Timeout')`，send 的 timeout 参数 50ms，期望最终 status='timeout'。`src/lib/webhook/delivery.ts:176` 仅当 `error.name==='AbortError'` 才置 'timeout'；mock 抛的是普通 Error('Timeout')，走 else 分支调用 `shouldRetry(undefined, attempt=1, maxAttempts=3)` ⇒ true ⇒ 'retrying'。两个层面：①若期望 abort 真的触发，mock 应等 AbortSignal 后 reject AbortError（测试问题）；②若设计意图是「任何超时即终态 timeout 不重试」，则实现应在超时路径优先于 retry 判断。倾向测试桩写法错误（没接 signal），但 retry 策略需 delivery.ts 作者确认。风险中。 |

## 四、全绿记录（与 R251 口径对齐）

以下目录实测 0 failed（非跳过冒充：passed 数为主体，差额为各分片内 skipped/todo）：

| 分片 | passed/total（json） |
|---|---|
| libB：ai/agents/analytics/api/automation/collab/db | 657/658 |
| libC：error-reporting/evomap/execution/knowledge/mcp/middleware/monitoring | 709/714 |
| libD：offline/performance/pwa/rate-limit/reporting/security/theme/validation/workflow/workflows | 1059/1062 |
| leftover：keyboard、performance/budget-control、security/headers、monitoring/channels | 300/305 |
| lib/websocket | 50/50 |
| lib/audio 其余 8 文件、lib/services 其余 5 文件、lib/i18n 其余 2 文件、lib/search 其余 2 文件、lib/__tests__ 其余 17 文件、lib/storage 唯一文件、hooks 其余 7 文件 | 见分片汇总（失败已在第二节/三节逐条列） |

⚠️ 口径注记：R248 记录的全量口径（`--retry=0` 全目录）为 **51 例失败 / 18 文件**（含 WorkflowEditor 2 例另计）。本报告覆盖 lib+hooks = 20 例/16 文件（去重）。剩余约 31 例位于 components/app/tests 等未分片目录，本报告不背书其数字，修复排期时应按 R248 的 51/18 基线复测分片，不要把 20 当全量。

## 五、优先级清单（先易后难，建议派发顺序）

### P0 — 纯改测试期望/隔离，零生产风险（可一个任务四连修，目标文件互不重叠）
1. **L2 socket 日志断言**：改 spy 对象为 logger.debug（`src/lib/__tests__/socket.test.ts:89`），或删例。最简单。
2. **L7+L13 ID 正则**：两处测试正则改 `^audio_[a-z0-9]+$` / `^notif_[a-z0-9]+$`（含唯一性断言保留）。与 L2 可同批。
3. **L11 highlighter**：期望改 'hello worl...'，并在注释里锁定「无匹配分支不减半 maxLength」。`src/lib/search/__tests__/highlighter.spec.ts:132`。
4. **H3 perfmon 尾参**：期望 4 参（先核 monitor.trackAPIRequest 签名第 5 参可选再改）。`src/hooks/__tests__/usePerformanceMonitoring.test.ts:161`。
5. **L14+L15 webhook localStorage 隔离**：测试 beforeEach 清 `webhook-subscriptions`。`src/lib/webhook/__tests__/webhook.test.ts:19`。
6. **L5 alerting mockClear**：在目标用例 describe 的 beforeEach 补 `mockFetch.mockReset()`（注意 Reset 会清掉 module 级默认实现，需核该文件其它用例依赖）。`src/lib/alerting/__tests__/MultiChannelNotifications.test.ts:539` 所在 describe。
7. **H2 perfmon SSR 例**：改用 `@vitest-environment node` 隔离或改断言。文件级环境注释一行，风险最低但会改变该文件其它用例环境，需单跑验证（建议独立提交）。
8. **L4 validation-schemas 姊妹例**：与 R251 security 版口径对齐（success=true、username 消毒后为 'user'）。`src/lib/__tests__/validation-schemas.test.ts:397`。与 P0 其它项同批即可。

### P1 — 小改生产代码，有明确修法
9. **L1 密码强度字符集对齐**（`src/lib/auth.ts`）：生成器与判定的特殊字符集共用一份常量。改后该用例从随机失败变为必绿（建议连跑 20 次验证）。风险低。
10. **L3 storage createdAt 条件方向对齐 expiresAt**（`src/lib/db/storage.ts:220`），并修 `after=0` falsy。风险低，但触及查询语义，须补一条同毫秒边界回归断言（现有时间断言恰好覆盖）。
11. **H1 debounce maxWait/cancel 语义二选一**：先由实现者定语义再改测试或实现（`src/hooks/useDebounce.ts`）。建议语义：cancel 只阻止「尚未派发」的更新——则测试应断言调用次数=1。风险中（语义决定后改动小）。

### P2 — 桩可靠性/环境类（只改测试，工作量在定位）
12. **L8+L9 STTRouter 浏览器桩**：先在测试内打印 `'webkitSpeechRecognition' in window` 的实测值再定修法（大概率是 defineProperty 描述符/`configurable` 或 setup.ts 覆盖时机问题）。`src/lib/audio/__tests__/STTRouter.test.ts`。
13. **L10 i18n client mock 链**：明确是 LanguageDetector mock 返回值断链还是模块预加载问题后修桩。`src/lib/i18n/__tests__/client.test.ts`。
14. **L6 getMetadata jsdom Blob**：stub URL.createObjectURL/Audio 或 skip 注明环境限制；不建议改生产代码迎合 jsdom。`src/lib/audio/__tests__/audio-utils.test.ts`。

### P3 — 需产品/作者定性后再动（契约两可，勿盲改）
15. **H4 workflowTemplate 加载错误上浮**（`src/lib/workflow/template-system.ts:538` loadTemplates 吞错）：涉及是否暴露 storage 失败的 API 设计，改 hook 或改 manager 都要回归模板加载路径，排期靠后。
16. **L12 notification 分组键默认配置**：先读 `client-notification-manager.ts` 的 grouping 默认值再判实现/测试谁错；若改默认分组键会影响 UI 分组展示行为，需产品确认。
17. **L16 webhook 超时状态映射**（`src/lib/webhook/delivery.ts:176`）：AbortError→timeout 的判定与 retry 策略的优先级关系需作者确认；测试桩接 signal 是最小修法，建议先问作者再动。

## 六、分片原始汇总（json 存 /tmp/r253/*.json）

| 分片 | passed | failed | total |
|---|---|---|---|
| hooks3（单跑3文件） | 39 | 4 | 43 |
| hooksall（全 hooks） | 194 | 4 | 198 |
| libtop（src/lib/__tests__） | 669 | 3 | 672 |
| audio | 248 | 4 | 252 |
| authsocket（auth/auth-advanced/socket） | 131 | 2 | 133 |
| storage（storage目录+storage.test） | 72 | 1 | 73 |
| webhook（+useWebhooks） | 39 | 3 | 42 |
| search | 92 | 1 | 93 |
| alerting | 65 | 1 | 66 |
| services | 223 | 2 | 225 |
| i18n | 121 | 1 | 122 |
| websocket | 50 | 0 | 50 |
| libB | 657 | 0 | 658 |
| libC | 709 | 0 | 714 |
| libD | 1059 | 0 | 1062 |
| leftover | 300 | 0 | 305 |

（注：passed+failed 与 total 的差额为 skipped/todo，不逐项拆。去重后失败 20 例/16 文件；分片 failed 合计大于 20 的部分是 storage/socket/hooks 的重叠复测，均已去重。）

---

*本报告为只读分诊，未修改任何源码/测试，未 commit/push。JSON 原件在 /tmp/r253/（9 份核心分片 + hooks3/libB/libC/libD/leftover）。*
