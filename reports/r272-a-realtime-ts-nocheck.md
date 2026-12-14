# R272-A realtime @ts-nocheck 摘除报告

## 备份
`/tmp/r272-backup/A/`（13 文件原稿 + `list.txt`/`sha256.txt`/`git-diff.txt`/`git-status.txt`）。原稿 sha256 见该 txt，如 NotificationPanel.test.tsx `be3bad59…`、T806 `223a1bf6…`、useWebSocket.test.ts `38fced31…`（全量在备份文件内）。

## 每文件（摘除均为首行 1 行）
- **零修复直接通过（5）**：read-status-coverage、realtime.edge-cases、server-backoff-coverage、store-coverage、utils-coverage。摘除后类型检查 0 错误。
- **T806**（1 处）：string 索引 `UseTaskRealtimeReturn`（TS7053）→ 键名数组加 `as const` 元组。无新增 cast。
- **T811**（6 处）：`JSON.parse(localStorage.getItem(k))` 传 `string|null`（TS2345×6）→ 新增 `readStored<T>` 助手（缺键抛错，类型守卫式解析），调用点用 `ReturnType<>`/数组具体类型。无新增 cast。
- **useWebSocket.test.ts / useWebSocket.edge-cases.test.ts**（各 1 处）：MockWebSocket 与 lib.dom 构造器签名不重叠（TS2352）→ 新增单一 `installMockWebSocket()` 助手，内含注释（引用 Mock 类定义行）并用 `as unknown as typeof WebSocket` **1 处/文件**。
- **T828**（1 处，范围外文件但在分片内）：`require('react')` 隐式 any 调用泛型（TS2347）→ 改用文件顶部已导入的 `React`。未新增行级抑制。
- **T827**（0 测试错误，1 生产错误）：生产 `useRealtimeNotifications.ts:81` 用 `webkitAudioContext`（lib.dom 无声明，TS2551）。禁改生产代码，故在 T827 与 NotificationPanel.test.tsx 测试侧加 `declare global Window.webkitAudioContext?: typeof AudioContext`（注明出处行 81）。
- **NotificationPanel.test.tsx**（3 处类）：参数隐式 any（TS7006）→ `n: string`、mock props、`Partial<RealtimeNotification>`/`Partial<UseRealtimeNotificationsReturn>`；`closest()` 可空（TS2345×2）→ `mustClosest()` 守卫；`Partial` 展开后 `error/filterNotifications/connectionState` 为 `|undefined` 不兼容必填字段 → 解构单独处理 + 补默认 `error:null, connectionState:'connected', filterNotifications:()=>[]`。无新增 `as unknown as`。
- **T793_NotificationPanel.test.tsx**（约 17 处）：同上隐式 any（5）、`state:null` 推断 null（TS2322）→ 精确类型；`querySelector` 可空（TS2531/TS18047×8）→ `?.className`/`as HTMLElement` 守卫；`position` string 不兼容字面量联合 → `Array<[NonNullable<…>,string]>`；`calls.at(-1)[1]` 可空 → `?.`。运行时非法优先级/类型（'weird'/'system' 回退分支）经单一 `rawNotif` 助手 `as unknown as Partial<RealtimeNotification>` **1 处**（注释说明）。
- **TaskUpdateFeed.test.tsx**（2 处）：`upd(type,data)` 隐式 any → `string`/`Record<string,unknown>`。

未新增 `as any`/`@ts-ignore`/`@ts-expect-error`（存量 `as any` 未动）。

## 验收（实跑）
1. `grep -rl "^// @ts-nocheck" src/lib/realtime src/components/realtime` → 无输出（exit 1）。
2. `node scripts/type-check-tests.mjs --only src/lib/realtime --check` → **pass，0 错误，exit 0**；`--only src/components/realtime --check` → **pass，0 错误，exit 0**（脚本支持该参数）。
3. `./node_modules/.bin/vitest run --retry=0 src/lib/realtime src/components/realtime` → **Test Files 2 failed | 18 passed (20)；Tests 2 failed | 634 passed (636)**。失败为 `websocket.test.ts`（stats 多出 offlineQueue* 字段，生产已演进、断言未跟，与类型修复无关；该文件未修改）与 `realtime.edge-cases.test.ts` 离线幂等（本次仅删首行注释，不影响运行时）。二者为既存失败，未放宽断言凑数。

## diff --stat（本任务目录）
14 files changed, 87 insertions(+), 51 deletions(-)（含范围内的 T828 精确类型修复 1 行）。

## 声明
未 commit/push；未改任何生产代码；未触碰 realtime 两目录以外的文件（T828 在 `src/lib/realtime/__tests__/` 内，属允许范围）。
