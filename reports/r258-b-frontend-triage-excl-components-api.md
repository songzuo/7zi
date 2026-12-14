# R258-B 分诊：7zi-frontend 存量失败（排除 components P0 与 api-integration）

- 日期：2026-12-15（Asia/Shanghai），只读复测，未改任何源码/测试，无 commit/push/reset/clean。
- 命令：`cd 7zi-frontend && npx vitest run --retry=0 --reporter=json`（分片：tests/ 全量 847 例、src/{hooks,contexts,features,core} 601 例、src/lib 3975 例；JSON 在 /tmp/r258b/）。
- 排除项：`src/components/**` 20 例（R257-C/R258-A 在处理，未复测）、`tests/api-integration/{a2a-jsonrpc 23 + notifications 32}` 55 例（R257-D 已定性，本次复测数字一致：23/32，无变化）。
- **本次范围合计：39 例失败 / 11 文件**（tests 非 api-integration 31 例 + src/features·lib 8 例；后者为 R256 未覆盖段的新发现）。与 R256 清单逐例比对：tests 侧 31 例与 R256 完全一致，无新增、无消失。

## 按类分组

### A. 期望对齐（13 例，纯测试侧快修，零生产风险）

| 文件 | 例数 | 根因一句话 |
|---|---|---|
| `tests/security-upgrade-verify.test.ts` | 1 | 硬编码 `minor==2`，现 next ^16.4.2（minor=4）→ 改为 `>=16.2.3` 语义比较 |
| `tests/lib/lucide-icons.test.ts` | 1 | 期望 `^1.7`，package.json 已升 `^1.8.0` → 正则改 `1\.(7\|8)` 或 `>=1.7` |
| `src/features/monitoring/components/SimplePerformanceDashboard.test.tsx` | 5 | ①`150.00ms/200.00ms` 与实现 `ms.toFixed(0)+'ms'` 不符（2 例）；②`getByText('Errors')` 多元素（1 例）；③告警文案 'High CPU usage detected' 未渲染（mock 告警与实现过滤/字段不符，1 例）；④`container.className` 应取 firstElementChild（1 例） |
| `src/features/dashboard/__tests__/Dashboard.test.tsx` | 1 | `getByText(/CPU 使用率/i)` 多元素命中 → `getAllByText(...)[0]` |
| `tests/features/mobile-components.test.tsx` (Touchable 部分) | 5 | 实现 `MobileTouch.tsx:142-150` 确有这些类，但仅在激活态/触摸后添加，测试未触发激活且选错元素（同仓 `src/components/mobile/__tests__/MobileTouch.test.tsx` 同期望但通过）→ 补 touch 事件触发后再断言 |

### B. 桩缺失 / jsdom 环境（4 例）

| 文件 | 例数 | 根因一句话 |
|---|---|---|
| `tests/features/mobile-components.test.tsx` (PullToRefresh 2 + ScrollLock 1) | 3 | jsdom 无真实触摸坐标/`window.scrollTo`/`scrollY` 桩：ScrollLock 存取 scrollY 得 0≠100，PullToRefresh 阈值事件永不触发 |
| `tests/features/audio-processor.test.ts` | 1 | MockMediaRecorder 未 emit `dataavailable`，`AudioProcessor.stopRecording()`（`src/lib/audio/AudioProcessor.ts:163`，返回 `AudioBuffer\|null`）无 chunk 返回 null，期望 MockAudioBuffer → 桩补数据事件或断言 null 分支 |

### C. 契约漂移 / 疑似实现 bug（22 例，需先定性再改，勿直接改期望）

| 文件 | 例数 | 根因一句话 |
|---|---|---|
| `tests/automation/automation-advanced-integration.test.ts` | 15 | `triggerRule` 系统性 `success=false`（14 例期望 true 得 false；1 例 transform 报错期望 false 得 true）——引擎动作根本未执行/错误被吞，先查 `registerRule`+action handler 注册语义 |
| `tests/features/knowledge-rag.test.ts` | 3 | 实现未填充 `metadata.retrievalTime`、无文档时不产出 '[无相关文档]'、CitationTracer 匹配数为 0 —— 返回形状与测试契约漂移 |
| `tests/integration/websocket-room-system.test.ts` | 1 | 期望成员 101（100+owner），实现 `maxMembers` 默认上限 100（`room-manager.ts:156`）截断 → 产品语义定性（上限含不含 owner） |
| `tests/integration/workflow-orchestrator.test.ts` | 1 | cancel 与 start 竞态：状态停在 `completed` 非 `cancelled`（`:445`）→ 疑似真实竞态 bug，P1 |
| `src/lib/services/__tests__/notification-system.test.ts` | 1 | 分组期望 INFO=2 实得 1 —— 疑似实现按 title/userId 去重策略与测试不符，先定性 |
| `src/lib/webhook/__tests__/webhook.test.ts` | 1 | 超时交付状态实现返回 `'retrying'`，测试期望 `'timeout'` —— 状态机契约漂移，先定性 |

## 建议修复顺序

1. **P0-A 版本钉死 2 例**（security-upgrade-verify、lucide）：改语义下界断言，分钟级。
2. **P0-B 期望对齐 11 例**（SPD 5、Dashboard 1、Touchable 5）：读实现逐条改测试，与 R257-C 同批风格；SPD 告警 1 例需先核 mock 数据形状。
3. **P1 桩 4 例**（PullToRefresh/ScrollLock/Audio）：补 touch 坐标、scrollTo/scrollY、MediaRecorder dataavailable 桩，建议进 `src/test/setup.ts` 全局桩防复发。
4. **P2 契约定性 22 例**：先 automation 15（最大头，先查引擎为何不执行 action）、knowledge-rag 3（返回形状）、workflow cancel 竞态（疑似真 bug，优先于改测试）、websocket 上限语义、webhook/notif-group 各 1（状态机/去重语义定性后再对齐测试或报生产修复）。

## 附注

- `tests/api-integration/{agents,collab}.test.ts` 套件级加载失败（`Failed to resolve import "./helpers"`，0 例计入用例数）——属 api-integration 范围（R257-D），仅提示：复测 notifications/a2a 数字未变（23/32），但该目录另有 2 个文件根本跑不起来。
- src1/src2 分片中 failed suites 数（7/7）含嵌套套件重复计数，以上按失败用例去重 39 例为准。
- 复测时工作树有他人在制品改动 4 个测试文件（hooks/useWorkflowTemplate、lib/audio/STTRouter+audio-utils、lib/i18n/client），均在 src1/src2 内且通过，不影响上表计数；本分诊未触碰。
